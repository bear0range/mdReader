import { parser } from './markdown';
import { lineIndex, type SourceLine } from './source-format';
import type { ListKind } from './lists';
interface Item {
  line: number;
  end: number;
  bodyEnd: number;
  kind: ListKind;
  ordinal: number;
  nextSibling?: Item;
  lead: string;
  marker: string;
}
const cache = new WeakMap<SourceLine[], Map<number, Item>>();
function items(lines: SourceLine[]) {
  let result = cache.get(lines);
  if (result) return result;
  result = new Map();
  const stack: { kind: ListKind; next: number; previous?: Item }[] = [];
  const tokens = parser.tokenizer.parse(lines.map((l) => l.text).join('\n'), {});
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'ordered_list_open')
      stack.push({ kind: 'ordered', next: Number(t.attrGet('start') ?? 1) });
    if (t.type === 'bullet_list_open') stack.push({ kind: 'bullet', next: 1 });
    if (t.type === 'ordered_list_close' || t.type === 'bullet_list_close') stack.pop();
    if (t.type !== 'list_item_open' || !t.map) continue;
    const line = t.map[0];
    const match = /^((?:[ \t]*>[ \t]?)*[ \t]*)((?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$))/.exec(
      lines[line].text,
    );
    if (!match) continue;
    const para = tokens[i + 1];
    const bodyEnd = para?.type === 'paragraph_open' && para.map ? para.map[1] : line + 1;
    const group = stack.at(-1)!;
    const item: Item = {
      line,
      end: t.map[1],
      bodyEnd,
      kind: group.kind,
      ordinal: group.next++,
      lead: match[1],
      marker: match[2],
    };
    if (group.previous) group.previous.nextSibling = item;
    group.previous = item;
    for (let row = line; row < bodyEnd; row++) result.set(row, item);
  }
  cache.set(lines, result);
  return result;
}
export function sourceListKind(lines: SourceLine[], start: number, end: number) {
  const listing = items(lines),
    a = lineIndex(lines, start),
    b = lineIndex(lines, Math.max(start, end - 1));
  const kind = listing.get(a)?.kind ?? null;
  for (let i = a + 1; i <= b; i++) if (listing.get(i)?.kind !== kind) return null;
  return kind;
}
export function sourceListPlan(lines: SourceLine[], start: number, end: number, kind: ListKind) {
  const a = lineIndex(lines, start),
    b = lineIndex(lines, Math.max(start, end - 1));
  const listing = items(lines),
    targets = new Map<number, Item | null>();
  for (let i = a; i <= b; i++) {
    const context = listing.get(i);
    if (context) targets.set(context.line, context);
    else if (!lines[i].protected) targets.set(i, null);
  }
  const remove = !!targets.size && [...targets.values()].every((item) => item?.kind === kind);
  const texts = lines.map((l) => l.text),
    gapBefore = new Set<number>(),
    indentChange = new Map<number, number>();
  const ends = lines.map((l) => l.ending);
  function indentChildren(item: Item, delta: number) {
    if (!delta) return;
    for (let i = item.line + 1; i < item.end; i++)
      if (texts[i].trim()) indentChange.set(i, (indentChange.get(i) ?? 0) + delta);
  }
  let number = 0;
  for (const [index, item] of targets) {
    number++;
    if (!remove && item?.kind === kind) continue;
    const old = lines[index].text,
      lead = item?.lead ?? /^(?:[ \t]*>[ \t]?)*[ \t]*/.exec(old)![0];
    const preceding = listing.get(index - 1);
    const following = listing.get(item?.end ?? index + 1);
    if (kind === 'ordered' && preceding?.kind === 'ordered' && preceding.lead === lead)
      number = preceding.ordinal + 1;
    else if (kind === 'ordered' && following?.kind === 'ordered' && following.lead === lead)
      number = Math.max(1, following.ordinal - 1);
    const marker = remove ? '' : kind === 'bullet' ? '- ' : number + '. ';
    const prior = item?.marker ?? '';
    texts[index] = lead + marker + old.slice(lead.length + prior.length);
    if (item) {
      indentChildren(item, marker.length - prior.length);
      // Markdown often spells every ordinal as "1.". Only the first marker
      // of the remaining ordered run determines its rendered start.
      const next = item.nextSibling;
      if (item.kind === 'ordered' && next && !targets.has(next.line)) {
        const nextMarker = next.marker.replace(/^\d+/, String(next.ordinal));
        texts[next.line] =
          next.lead +
          nextMarker +
          lines[next.line].text.slice(next.lead.length + next.marker.length);
        indentChildren(next, nextMarker.length - next.marker.length);
      }
    }
    if (remove) {
      if (index > 0 && lines[index - 1].text.trim()) gapBefore.add(index);
      const next = item!.bodyEnd;
      if (next < lines.length && lines[next].text.trim()) gapBefore.add(next);
    } else if (
      !item &&
      index + 1 < lines.length &&
      !targets.has(index + 1) &&
      !listing.has(index + 1) &&
      lines[index + 1].text.trim()
    )
      gapBefore.add(index + 1);
  }
  for (const [i, delta] of indentChange) {
    const match = /^((?:[ \t]*>[ \t]?)*)([ \t]*)/.exec(texts[i])!;
    texts[i] =
      match[1] +
      ' '.repeat(Math.max(0, match[2].replace(/\t/g, '    ').length + delta)) +
      texts[i].slice(match[0].length);
  }
  const offsets: number[] = [];
  let raw = '',
    display = 0;
  for (let i = 0; i < lines.length; i++) {
    if (gapBefore.has(i)) {
      const quote = /^(?:[ \t]*>[ \t]?)+/.exec(lines[i].text)?.[0].trimEnd() ?? '';
      raw += quote + (ends[i - 1] || ends[i] || '\n');
      display += quote.length + 1;
    }
    offsets.push(display);
    raw += texts[i] + ends[i];
    display += texts[i].length + (ends[i] ? 1 : 0);
  }
  function mapped(pos: number) {
    const i = lineIndex(lines, pos),
      old = lines[i].text,
      next = texts[i];
    const col = pos - lines[i].start;
    let tail = 0;
    while (
      tail < old.length &&
      tail < next.length &&
      old[old.length - 1 - tail] === next[next.length - 1 - tail]
    )
      tail++;
    return (
      offsets[i] +
      (col >= old.length - tail
        ? Math.max(0, col + next.length - old.length)
        : Math.min(col, next.length - tail))
    );
  }
  return { raw, start: mapped(start), end: mapped(end) };
}
