import MarkdownIt from 'markdown-it';
import { Schema, Slice, Fragment, type Node as PMNode, type NodeSpec } from 'prosemirror-model';
import {
  MarkdownParser,
  MarkdownSerializer,
  defaultMarkdownParser,
  defaultMarkdownSerializer,
  schema as baseSchema,
} from 'prosemirror-markdown';
import { diffChars } from 'diff';

const md = MarkdownIt('commonmark', { html: false }).enable(['table', 'strikethrough']);
md.block.ruler.before('fence', 'display_math', (state, start, end, silent) => {
  const line = (n: number) => state.src.slice(state.bMarks[n] + state.tShift[n], state.eMarks[n]);
  const first = line(start).trim();
  if (!first.startsWith('$$')) return false;
  let last = start;
  let source: string;
  if (first.length > 3 && first.endsWith('$$')) source = first.slice(2, -2).trim();
  else {
    if (first !== '$$') return false;
    while (++last < end && line(last).trim() !== '$$') {
      /* Find the closing delimiter. */
    }
    if (last >= end) return false;
    source = state.getLines(start + 1, last, state.blkIndent, false);
  }
  if (silent) return true;
  const token = state.push('display_math', '', 0);
  token.content = source;
  token.map = [start, last + 1];
  state.line = last + 1;
  return true;
});
md.inline.ruler.before('escape', 'inline_math', (state, silent) => {
  const start = state.pos;
  if (state.src[start] !== '$' || /[\s$]/.test(state.src[start + 1] ?? ' ')) return false;
  let end = start;
  while ((end = state.src.indexOf('$', end + 1)) >= 0) {
    if (state.src[end - 1] !== '\\') break;
  }
  if (
    end < 0 ||
    /\s/.test(state.src[end - 1]) ||
    /\d/.test(state.src[end + 1] ?? '') ||
    state.src.slice(start, end).includes('\n')
  )
    return false;
  if (!silent) {
    const token = state.push('inline_math', '', 0);
    token.content = state.src.slice(start + 1, end);
  }
  state.pos = end + 1;
  return true;
});
md.core.ruler.after('inline', 'task_items', (state) => {
  for (let i = 0; i < state.tokens.length - 2; i++) {
    const item = state.tokens[i];
    const first = state.tokens[i + 2];
    if (
      item.type !== 'list_item_open' ||
      state.tokens[i + 1].type !== 'paragraph_open' ||
      first.type !== 'inline'
    )
      continue;
    const text = first.children?.[0];
    const match = text?.type === 'text' && /^\[([ xX])\]\s+/.exec(text.content);
    if (!text || !match) continue;
    item.meta = { checked: match[1] !== ' ' };
    text.content = text.content.slice(match[0].length);
  }
});

const cell = (tag: 'td' | 'th'): NodeSpec => ({
  content: 'inline*',
  isolating: true,
  attrs: { align: { default: '' } },
  parseDOM: [{ tag, getAttrs: (el) => ({ align: el.style.textAlign }) }],
  toDOM: (node) => [tag, node.attrs.align ? { style: 'text-align:' + node.attrs.align } : {}, 0],
});
export const schema = new Schema({
  nodes: baseSchema.spec.nodes
    .update('list_item', {
      ...baseSchema.spec.nodes.get('list_item'),
      attrs: { checked: { default: null } },
      toDOM: (node) => [
        'li',
        node.attrs.checked === null ? {} : { 'data-checked': String(node.attrs.checked) },
        0,
      ],
    })
    .append({
      soft_break: {
        inline: true,
        group: 'inline',
        selectable: false,
        toDOM: () => ['br', { 'data-soft-break': '' }],
      },
      table: {
        group: 'block',
        content: 'table_row+',
        isolating: true,
        parseDOM: [{ tag: 'table' }],
        toDOM: () => ['table', ['tbody', 0]],
      },
      table_row: {
        content: '(table_cell | table_header)+',
        parseDOM: [{ tag: 'tr' }],
        toDOM: () => ['tr', 0],
      },
      table_header: cell('th'),
      table_cell: cell('td'),
      display_math: {
        group: 'block',
        content: 'text*',
        marks: '',
        code: true,
        defining: true,
        parseDOM: [{ tag: 'pre[data-math]', preserveWhitespace: 'full' }],
        toDOM: () => ['pre', { 'data-math': '' }, 0],
      },
      inline_math: {
        inline: true,
        group: 'inline',
        atom: true,
        attrs: { tex: {} },
        parseDOM: [
          { tag: 'span[data-tex]', getAttrs: (el) => ({ tex: el.getAttribute('data-tex') }) },
        ],
        toDOM: (n) => ['span', { 'data-tex': n.attrs.tex }, n.attrs.tex],
      },
    }),
  marks: baseSchema.spec.marks.addToEnd('strike', {
    parseDOM: [{ tag: 'del' }, { tag: 's' }],
    toDOM: () => ['s', 0],
  }),
});
const cellAttrs = (token: ReturnType<typeof md.parse>[number]) => ({
  align: /text-align:(left|center|right)/.exec(token.attrGet('style') || '')?.[1] || '',
});
export const parser = new MarkdownParser(schema, md, {
  ...defaultMarkdownParser.tokens,
  softbreak: { node: 'soft_break' },
  table: { block: 'table' },
  tr: { block: 'table_row' },
  th: { block: 'table_header', getAttrs: cellAttrs },
  td: { block: 'table_cell', getAttrs: cellAttrs },
  thead: { ignore: true },
  tbody: { ignore: true },
  s: { mark: 'strike' },
  list_item: {
    block: 'list_item',
    getAttrs: (token) => ({ checked: token.meta?.checked ?? null }),
  },
  display_math: { block: 'display_math', noCloseToken: true },
  inline_math: { node: 'inline_math', getAttrs: (token) => ({ tex: token.content }) },
});
export const serializer: MarkdownSerializer = new MarkdownSerializer(
  {
    ...defaultMarkdownSerializer.nodes,
    soft_break(state) {
      state.write('\n');
    },
    list_item(state, node) {
      if (node.attrs.checked !== null) state.write(node.attrs.checked ? '[x] ' : '[ ] ');
      state.renderContent(node);
    },
    display_math(state, node) {
      state.write('$$\n' + node.textContent + '\n$$');
      state.closeBlock(node);
    },
    inline_math(state, node) {
      state.write('$' + node.attrs.tex + '$');
    },
    table(state, node) {
      node.forEach((row, _, index) => {
        const cells: string[] = [],
          rules: string[] = [];
        row.forEach((c) => {
          const wrap = schema.nodes.doc.create(
            null,
            schema.nodes.paragraph.create(null, c.content),
          );
          cells.push(
            serializer
              .serialize(wrap)
              .replace(/(?<!\\)\|/g, '\\|')
              .replace(/\n/g, ' '),
          );
          const align = c.attrs.align;
          rules.push(
            align === 'center'
              ? ':---:'
              : align === 'left'
                ? ':---'
                : align === 'right'
                  ? '---:'
                  : '---',
          );
        });
        state.write('| ' + cells.join(' | ') + ' |\n');
        if (!index) state.write('| ' + rules.join(' | ') + ' |\n');
      });
      state.closeBlock(node);
    },
  },
  {
    ...defaultMarkdownSerializer.marks,
    strike: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true },
  },
);

interface Block {
  node: PMNode;
  start: number;
  end: number;
}
export interface Snapshot {
  doc: PMNode;
  source: string;
  blocks: Block[];
}
function canonical(node: PMNode) {
  return serializer.serialize(schema.nodes.doc.create(null, node)).replace(/\n$/, '');
}
let lastRead: Snapshot | undefined;
let lastEdit: Snapshot | undefined;
export function readMarkdown(source: string): Snapshot {
  if (lastEdit?.source === source) return lastEdit;
  if (lastRead?.source === source) return lastRead;
  const doc = parser.parse(source);
  const lines = [0];
  for (const match of source.matchAll(/\r\n|\r|\n/g)) lines.push(match.index! + match[0].length);
  const ranges = md.parse(source, {}).filter((t) => t.level === 0 && t.map && t.nesting >= 0);
  const blocks: Block[] = [];
  doc.forEach((node, _, index) => {
    const map = ranges[index]?.map;
    const start = map ? lines[map[0]] : source.length;
    const endLine = map ? (lines[map[1]] ?? source.length) : start;
    let end = endLine;
    while (end > start && /[\r\n]/.test(source[end - 1])) end--;
    blocks.push({ node, start, end });
  });
  // One blank line separates ordinary Markdown blocks. Each additional blank
  // paragraph and each blank line at the beginning stays directly editable.
  const expanded: Block[] = [];
  const empty = (offset: number) =>
    expanded.push({ node: schema.nodes.paragraph.create(), start: offset, end: offset });
  const blankGap = (start: number, end: number, skip: number) => {
    const gap = source.slice(start, end);
    if (!/^[\t \r\n]*$/.test(gap)) return;
    const breaks = [...gap.matchAll(/\r\n|\r|\n/g)];
    for (const match of breaks.slice(skip)) empty(start + match.index + match[0].length);
  };
  if (!ranges.length && !source.trim()) {
    empty(0);
    blankGap(0, source.length, 0);
  } else {
    blocks.forEach((block, i) => {
      if (!i) {
        const prefix = source.slice(0, block.start);
        if (!prefix.trim()) {
          let at = 0;
          for (const m of prefix.matchAll(/\r\n|\r|\n/g)) {
            empty(at);
            at = m.index + m[0].length;
          }
        }
      } else {
        const gap = source.slice(blocks[i - 1].end, block.start);
        if (/^[\t \r\n]*$/.test(gap)) {
          const breaks = [...gap.matchAll(/\r\n|\r|\n/g)];
          for (const match of breaks.slice(1, -1))
            empty(blocks[i - 1].end + match.index + match[0].length);
        }
      }
      expanded.push(block);
    });
    blankGap(blocks.at(-1)?.end ?? 0, source.length, 1);
  }
  const next =
    expanded.length === blocks.length && expanded.every((b, i) => b.node === blocks[i].node)
      ? doc
      : schema.nodes.doc.create(
          null,
          expanded.map((b) => b.node),
        );
  return (lastRead = { source, doc: next, blocks: expanded });
}

// Keep original bytes for unmodified blocks, including reference definitions, blank lines
// and line endings surrounding an edit. Most transactions replace exactly one top-level block.
export function writeMarkdown(prev: Snapshot, doc: PMNode): Snapshot {
  const nodes = Array.from({ length: doc.childCount }, (_, i) => doc.child(i));
  const old = prev.blocks;
  let left = 0,
    right = 0;
  while (left < old.length && left < nodes.length && old[left].node === nodes[left]) left++;
  while (
    right < old.length - left &&
    right < nodes.length - left &&
    old[old.length - right - 1].node === nodes[nodes.length - right - 1]
  )
    right++;
  if (left === old.length && left === nodes.length) return prev;
  const eol = prev.source.includes('\r\n') ? '\r\n' : '\n';
  const blank = (node: PMNode) => node.type === schema.nodes.paragraph && !node.content.size;
  const oldAt = (i: number) => {
    if (i < left) return i;
    if (i >= nodes.length - right) return i - nodes.length + old.length;
    if (old.length - left - right === nodes.length - left - right) return i;
    if (i === left && old.length > left + right) return left;
    if (i === nodes.length - right - 1 && old.length > left + right) return old.length - right - 1;
    return -1;
  };
  const blocks: Block[] = [];
  let source = prev.source.slice(0, old[0]?.start ?? 0);
  // When splitting a block, retain original gaps on its outside edges (e.g.
  // hidden link definitions). Adjacent empty paragraphs require just one LF.
  nodes.forEach((node, i) => {
    const oldIndex = oldAt(i);
    if (i) {
      const before = nodes[i - 1];
      const oldBefore =
        i === nodes.length - right && old.length > left + right
          ? old.length - right - 1
          : oldAt(i - 1);
      const neighboring = oldBefore >= 0 && oldIndex === oldBefore + 1;
      const oldGap = neighboring ? prev.source.slice(old[oldBefore].end, old[oldIndex].start) : '';
      const reusable =
        neighboring &&
        blank(old[oldBefore].node) === blank(before) &&
        blank(old[oldIndex].node) === blank(node);
      source += reusable || /\S/.test(oldGap) ? oldGap : blank(before) ? eol : eol + eol;
    }
    const start = source.length;
    source +=
      oldIndex >= 0 && old[oldIndex].node === node
        ? prev.source.slice(old[oldIndex].start, old[oldIndex].end)
        : canonical(node).replace(/\n/g, eol);
    blocks.push({ node, start, end: source.length });
  });
  const tail = prev.source.slice(old.at(-1)?.end ?? 0);
  if (!blank(nodes[nodes.length - 1]) || /\S/.test(tail)) source += tail;
  return (lastEdit = { doc, source, blocks });
}

export function getDocumentHeadings(source: string) {
  const snapshot = readMarkdown(source);
  return snapshot.blocks
    .filter((block) => block.node.type === schema.nodes.heading)
    .map((block) => ({
      level: Number(block.node.attrs.level),
      text: block.node.textBetween(
        0,
        block.node.content.size,
        '',
        (leaf) => leaf.attrs.tex ?? leaf.attrs.alt ?? '',
      ),
    }));
}

// Resolve a Markdown heading fragment against the same headings the outline can scroll to.
export function headingIndexForFragment(source: string, fragment: string) {
  const target = fragment.normalize('NFC').toLowerCase();
  const used = new Set<string>();
  const headings = getDocumentHeadings(source);
  return headings.findIndex(({ text }) => {
    const title = text.trim().normalize('NFC').toLowerCase();
    const base = title.replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
    let slug = base;
    for (let suffix = 1; used.has(slug); suffix++) slug = base + '-' + suffix;
    used.add(slug);
    return slug === target || title === target;
  });
}

export function selectionRange(snapshot: Snapshot, from: number, to: number) {
  if (from === to) return null;
  // Insert an invisible-to-Markdown marker into a temporary copy of each boundary
  // block. Map its serialized offset back to the user's original punctuation.
  const locate = (pos: number, end: boolean) => {
    const at = snapshot.doc.resolve(pos);
    const block = snapshot.blocks[at.index(0)];
    if (!block) return snapshot.source.length;
    if (!at.depth) return block.start;
    const marker = '\uE000';
    const local = pos - at.before(1) - 1;
    if (block.node.isLeaf || !at.parent.inlineContent) return end ? block.end : block.start;
    const tmp = schema.nodes.doc.create(null, block.node);
    const index = local + 1;
    const insert = tmp.replace(
      index,
      index,
      new Slice(
        Fragment.from(
          schema.text(marker, (end ? at.nodeBefore : at.nodeAfter)?.marks ?? at.marks()),
        ),
        0,
        0,
      ),
    );
    const marked = serializer.serialize(insert);
    const offset = marked.indexOf(marker);
    if (offset < 0) return null;
    const clean = marked.replace(marker, '');
    const original = snapshot.source.slice(block.start, block.end);
    if (clean === original) return block.start + offset;
    const changes = diffChars(clean, original, { timeout: 60 });
    if (!changes) return null;
    let a = 0,
      b = 0;
    for (const d of changes) {
      if (d.added) {
        b += d.value.length;
        continue;
      }
      if (a + d.value.length > offset || (end && a + d.value.length === offset))
        return block.start + b + (d.removed ? 0 : offset - a);
      a += d.value.length;
      if (!d.removed) b += d.value.length;
    }
    return block.start + b;
  };
  const start = locate(from, false),
    end = locate(to, true);
  return start === null || end === null || start >= end ? null : { start, end };
}

export function assetURL(path: string, docKey: string) {
  if (!path || /^(?:[a-z][a-z\d+.-]*:|[\\/]|#)/i.test(path)) return null;
  try {
    const parts = docKey.split('/').slice(0, -1);
    for (const part of decodeURIComponent(path).replace(/\\/g, '/').split('/')) {
      if (part === '..') {
        if (!parts.length) return null;
        parts.pop();
      } else if (part && part !== '.') parts.push(part);
    }
    return '/api/asset?path=' + encodeURIComponent(parts.join('/'));
  } catch {
    return null;
  }
}
