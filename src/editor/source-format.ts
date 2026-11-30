import { diffChars } from 'diff';
import {
  parser,
  readMarkdown,
  selectionRange,
  serializer,
  schema,
  type Snapshot,
} from './markdown';
import { EditorState } from 'prosemirror-state';
import { Fragment, type Node as PMNode } from 'prosemirror-model';
import type { MarkAction, FormatState } from './line-format';

export interface SourceLine {
  text: string;
  start: number;
  protected: boolean;
  ending: string;
}
export function sourceLines(raw: string): SourceLine[] {
  const lines: SourceLine[] = [];
  let start = 0,
    fence = '',
    math = false;
  for (const match of raw.matchAll(/([^\r\n]*)(\r\n|\r|\n|$)/g)) {
    const text = match[1],
      ending = match[2];
    const marker = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(text);
    const delimiter = /^\s*\$\$\s*$/.test(text);
    const protectedLine =
      !!fence || !!marker || math || delimiter || /^ {4}|^\t|^\s*\|?\s*:?-{2,}[:| -]*$/.test(text);
    lines.push({ text, start, protected: protectedLine, ending });
    if (!math && marker && !fence) fence = marker[1];
    else if (
      fence &&
      marker &&
      marker[1][0] === fence[0] &&
      marker[1].length >= fence.length &&
      !marker[2].trim()
    )
      fence = '';
    else if (!fence && delimiter) math = !math;
    start += text.length + 1;
    if (!ending) break;
  }
  return lines;
}
export function lineIndex(lines: SourceLine[], offset: number) {
  let lo = 0,
    hi = lines.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (lines[mid].start <= offset) lo = mid;
    else hi = mid;
  }
  return lo;
}
function target(line: SourceLine, start: number, end: number) {
  const prefix = /^\s*(?:(?:>\s*|#{1,6}\s+|(?:[-*+]\s+|\d+[.)]\s+)(?:\[[ xX]\]\s+)?))*/.exec(
    line.text,
  )![0];
  const from = Math.max(prefix.length, start - line.start, 0);
  const to = Math.min(line.text.trimEnd().length, end - line.start);
  return { from, to };
}
function ranges(lines: SourceLine[], start: number, end: number) {
  const first = lineIndex(lines, start),
    last = lineIndex(lines, end === start ? end : Math.max(start, end - 1));
  return lines
    .slice(first, last + 1)
    .map((line, i) => {
      const range = target(line, start === end ? -Infinity : start, start === end ? Infinity : end);
      return { index: first + i, line, ...range };
    })
    .filter((r) => !r.line.protected && r.from < r.to);
}
const models = new WeakMap<SourceLine[], Snapshot>();
const markType = {
  bold: schema.marks.strong,
  italic: schema.marks.em,
  code: schema.marks.code,
  strike: schema.marks.strike,
};
interface TextRun {
  from: number;
  to: number;
  node: PMNode;
}
interface Bounds {
  start: number;
  end: number;
}
const indexedBlocks = new WeakMap<PMNode, { raw: string; ranges: Bounds[] | null }>();
// Index large blocks in one serialization. Serializing a 1,000-item list for
// each individual text run would make moving the source caret quadratic.
function indexBlock(node: PMNode, raw: string): Bounds[] | null {
  const cached = indexedBlocks.get(node);
  if (cached?.raw === raw) return cached.ranges;
  let marker = '\uE000';
  while (raw.includes(marker) || node.textContent.includes(marker)) marker += '\uE001';
  function annotate(n: PMNode): PMNode {
    if (n.isText) return schema.text(marker + n.text + marker, n.marks);
    if (n.isLeaf || n.type.spec.code) return n;
    const children: PMNode[] = [];
    n.forEach((c) => children.push(annotate(c)));
    return n.copy(Fragment.fromArray(children));
  }
  const parts = blockMarkdown(annotate(node)).split(marker);
  const plain = parts.join('');
  const rows = plain.split('\n'),
    rawRows = raw.split('\n');
  const starts = [0];
  for (const line of rawRows) starts.push(starts[starts.length - 1] + line.length + 1);
  let offset = 0,
    row = 0,
    rowAt = 0;
  const bounds: Bounds[] = [];
  // Alternate Markdown spellings are localized by physical line whenever possible.
  const diffs = new Map<number, ReturnType<typeof diffChars> | undefined>();
  function translate(pos: number, end: boolean): number | null {
    if (plain === raw) return pos;
    const aligned = rows.length === rawRows.length;
    if (aligned)
      while (row + 1 < rows.length && pos > rowAt + rows[row].length) {
        rowAt += rows[row].length + 1;
        row++;
      }
    const a = aligned ? rows[row] : plain,
      b = aligned ? rawRows[row] : raw;
    const local = pos - (aligned ? rowAt : 0),
      base = aligned ? starts[row] : 0;
    if (a === b) return base + local;
    const key = aligned ? row : -1;
    if (!diffs.has(key)) diffs.set(key, diffChars(a, b, { timeout: 80 }));
    const changes = diffs.get(key);
    if (!changes) return null;
    return base + translateChanges(changes, local, end);
  }
  let valid = true;
  for (let i = 0; i + 2 < parts.length; i += 2) {
    offset += parts[i].length;
    const start = translate(offset, false);
    offset += parts[i + 1].length;
    const end = translate(offset, true);
    if (start === null || end === null) {
      valid = false;
      break;
    }
    bounds.push({ start, end });
  }
  const ranges = valid ? bounds : null;
  indexedBlocks.set(node, { raw, ranges });
  return ranges;
}
function selectedRuns(lines: SourceLine[], start: number, end: number) {
  let snapshot = models.get(lines);
  if (!snapshot) {
    snapshot = readMarkdown(lines.map((l) => l.text).join('\n'));
    models.set(lines, snapshot);
  }
  const result: TextRun[] = [];
  const areas = ranges(lines, start, end);
  if (!areas.length) return { snapshot, runs: result };
  const first = areas[0],
    last = areas[areas.length - 1];
  const min = first.line.start + first.from,
    max = last.line.start + last.to;
  let base = 0,
    areaAt = 0;
  for (const block of snapshot.blocks) {
    const docStart = base;
    base += block.node.nodeSize;
    if (block.end <= min) continue;
    if (block.start >= max) break;
    const index =
      block.node.nodeSize > 1500
        ? indexBlock(block.node, snapshot.source.slice(block.start, block.end))
        : null;
    let ordinal = 0;
    block.node.descendants((node, relative, parent) => {
      if (!node.isText || parent?.type.spec.code) return;
      const pos = docStart + 1 + relative;
      const indexed = index?.[ordinal++];
      const range = indexed
        ? { start: block.start + indexed.start, end: block.start + indexed.end }
        : selectionRange(snapshot!, pos, pos + node.nodeSize);
      if (!range) return;
      while (areaAt < areas.length && areas[areaAt].line.start + areas[areaAt].to <= range.start)
        areaAt++;
      for (let i = areaAt; i < areas.length; i++) {
        const area = areas[i];
        const a = area.line.start + area.from,
          b = area.line.start + area.to;
        if (a >= range.end) break;
        const raw = snapshot!.source.slice(range.start, range.end);
        const lo = Math.max(a, range.start) - range.start,
          hi = Math.min(b, range.end) - range.start;
        if (hi <= lo) continue;
        const from = pos + mapOffset(raw, node.text!, lo, false);
        const to = pos + mapOffset(raw, node.text!, hi, true);
        if (from < to) result.push({ from, to, node });
      }
    });
  }
  return { snapshot, runs: result };
}
export function sourceFormatState(lines: SourceLine[], start: number, end: number): FormatState {
  const { runs } = selectedRuns(lines, start, end);
  const relevant = runs.filter((r) => !schema.marks.code.isInSet(r.node.marks));
  return {
    bold: !!relevant.length && relevant.every((r) => !!markType.bold.isInSet(r.node.marks)),
    italic: !!relevant.length && relevant.every((r) => !!markType.italic.isInSet(r.node.marks)),
  };
}
function mapOffset(oldText: string, next: string, offset: number, end: boolean) {
  if (oldText === next) return offset;
  const diff = diffChars(oldText, next, { timeout: 80 });
  if (!diff) return Math.min(offset, next.length);
  return translateChanges(diff, offset, end);
}
function translateChanges(
  diff: NonNullable<ReturnType<typeof diffChars>>,
  offset: number,
  end: boolean,
) {
  let a = 0,
    b = 0;
  for (const part of diff) {
    if (part.added) {
      b += part.value.length;
      continue;
    }
    if (offset < a + part.value.length || (end && offset === a + part.value.length))
      return b + (part.removed ? 0 : offset - a);
    a += part.value.length;
    if (!part.removed) b += part.value.length;
  }
  return b;
}
function blockMarkdown(node: PMNode) {
  return serializer.serialize(schema.nodes.doc.create(null, node)).replace(/\n$/, '');
}
// Transfer only the serializer's mark changes to the existing spelling of a block.
// Reparse before accepting the transfer (alternate delimiters and links can be ambiguous).
function patchSpelling(raw: string, before: string, after: string) {
  if (raw === before) return after;
  const changes = diffChars(before, after, { timeout: 100 });
  if (!changes) return after;
  let pos = 0,
    cursor = 0,
    out = '';
  for (let i = 0; i < changes.length; i++) {
    const part = changes[i];
    if (!part.added && !part.removed) {
      pos += part.value.length;
      continue;
    }
    const start = pos;
    let insert = '';
    for (; i < changes.length && (changes[i].added || changes[i].removed); i++) {
      if (changes[i].added) insert += changes[i].value;
      else pos += changes[i].value.length;
    }
    i--;
    const a = mapOffset(before, raw, start, false),
      b = mapOffset(before, raw, pos, true);
    out += raw.slice(cursor, a) + insert;
    cursor = Math.max(a, b);
  }
  out += raw.slice(cursor);
  return parser.parse(out).eq(parser.parse(after)) ? out : after;
}
export function sourceMarkPlan(lines: SourceLine[], start: number, end: number, kind: MarkAction) {
  const { snapshot, runs } = selectedRuns(lines, start, end);
  const type = markType[kind];
  const targets = runs.filter((r) => kind === 'code' || !schema.marks.code.isInSet(r.node.marks));
  if (!targets.length) return null;
  const remove = targets.every((r) => !!type.isInSet(r.node.marks));
  const tr = EditorState.create({ doc: snapshot.doc }).tr;
  for (const run of targets) {
    if (remove) tr.removeMark(run.from, run.to, type);
    else tr.addMark(run.from, run.to, type.create());
  }
  let cursor = 0,
    next = '';
  snapshot.blocks.forEach((block, i) => {
    const changed = tr.doc.child(i);
    if (changed === block.node) return;
    const oldText = snapshot.source.slice(block.start, block.end);
    next +=
      snapshot.source.slice(cursor, block.start) +
      patchSpelling(oldText, blockMarkdown(block.node), blockMarkdown(changed));
    cursor = block.end;
  });
  next += snapshot.source.slice(cursor);
  const parts = next.split('\n');
  const raw = parts
    .map((text, i) => text + (i === parts.length - 1 ? '' : lines[i]?.ending || '\n'))
    .join('');
  const row = lines[lineIndex(lines, start)];
  const from = mapOffset(
    snapshot.source,
    next,
    start,
    start === end && start >= row.start + row.text.trimEnd().length,
  );
  const to = start === end ? from : Math.max(from, mapOffset(snapshot.source, next, end, true));
  return { raw, start: from, end: to };
}
export const isBlockAction = (action: string) =>
  ['h1', 'h2', 'h3', 'quote', 'bullet', 'ordered'].includes(action);
export function sourceBlockPlan(lines: SourceLine[], start: number, end: number, action: string) {
  const first = lineIndex(lines, start),
    last = lineIndex(lines, start === end ? end : Math.max(start, end - 1));
  let mappedStart = start,
    mappedEnd = end,
    delta = 0,
    count = 0;
  const raw = lines
    .map((line, index) => {
      if (index < first || index > last || line.protected) return line.text + line.ending;
      const before = line.text;
      const indent = /^\s*/.exec(before)![0];
      const quote = /^(?:> ?)+/.exec(before.slice(indent.length))?.[0] ?? '';
      const lead = indent + quote,
        rest = before.slice(lead.length);
      const list = /^(?:[-+*]|\d+[.)])[ \t]+/.exec(rest)?.[0] ?? '';
      let after = before;
      if (action === 'quote') {
        if (!quote) after = indent + '> ' + before.slice(indent.length);
      } else if (action === 'bullet' || action === 'ordered') {
        const prefix = action === 'ordered' ? ++count + '. ' : '- ';
        after = lead + prefix + rest.slice(list.length);
      } else {
        const content = rest.slice(list.length);
        const heading = /^#{1,6}(?:[ \t]+|$)/.exec(content)?.[0] ?? '';
        after =
          lead + list + '#'.repeat(Number(action.slice(1))) + ' ' + content.slice(heading.length);
      }
      if (index === first)
        mappedStart = line.start + delta + mapOffset(before, after, start - line.start, false);
      if (index === last)
        mappedEnd = line.start + delta + mapOffset(before, after, end - line.start, true);
      delta += after.length - before.length;
      return after + line.ending;
    })
    .join('');
  return {
    raw,
    start: mappedStart,
    end: start === end ? mappedStart : Math.max(mappedStart, mappedEnd),
  };
}
