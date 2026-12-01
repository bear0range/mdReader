import type { EditorView } from 'prosemirror-view';
import { parser } from './markdown';

type LinkTarget =
  | { kind: 'external'; url: string }
  | { kind: 'document'; path: string; fragment: string };

export function resolveDocumentLink(href: string, docKey: string): LinkTarget | null {
  if (!href || /[\\\u0000-\u001f\u007f]/.test(href)) return null;
  try {
    if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) {
      const url = new URL(href.startsWith('//') ? 'https:' + href : href);
      if (!['https:', 'http:', 'mailto:'].includes(url.protocol) || url.username || url.password)
        return null;
      return { kind: 'external', url: url.href };
    }
    const hash = href.indexOf('#');
    const file = hash < 0 ? href : href.slice(0, hash);
    const fragment = hash < 0 ? '' : decodeURIComponent(href.slice(hash + 1));
    if (!file) return { kind: 'document', path: docKey, fragment };
    if (file.includes('?')) return null;
    const parts = file.startsWith('/') ? [] : docKey.split('/').slice(0, -1);
    for (const encoded of file.split('/')) {
      const part = decodeURIComponent(encoded);
      if (!part || part === '.') continue;
      if (part === '..') {
        if (!parts.length) return null;
        parts.pop();
      } else {
        if (/[/\\:\u0000-\u001f\u007f]/.test(part)) return null;
        parts.push(part);
      }
    }
    const path = parts.join('/');
    return /\.(md|markdown|mdown|mkd)$/i.test(path) ? { kind: 'document', path, fragment } : null;
  } catch {
    return null;
  }
}

interface Span {
  start: number;
  end: number;
  href: string;
}

const markdown = parser.tokenizer;

function bareLinks(text: string, offset = 0): Span[] {
  return (markdown.linkify.match(text) ?? [])
    .filter((match) => /^(https?:|mailto:)$/i.test(match.schema))
    .map((match) => ({
      start: offset + match.index,
      end: offset + match.lastIndex,
      href: match.url,
    }));
}

// Use the editor's actual inline rules, including reference links, escaped labels,
// balanced destinations, code and math. Only do this work on an Alt-click.
function inlineLinks(content: string, env: object) {
  const spans: Span[] = [];
  const state = new markdown.inline.State(content, markdown, env, []);
  const rules = markdown.inline.ruler.getRules('');
  let plainStart = 0;
  while (state.pos < state.posMax) {
    const start = state.pos;
    const previousCount = state.tokens.length;
    if (!rules.some((rule) => rule(state, false))) {
      state.pending += content[state.pos++];
      continue;
    }
    const tokens = state.tokens.slice(previousCount);
    const link = tokens.find((token) => token.type === 'link_open');
    if (
      !link &&
      !tokens.some((token) => ['code_inline', 'image', 'inline_math'].includes(token.type))
    )
      continue;
    spans.push(...bareLinks(content.slice(plainStart, start), plainStart));
    const href = link?.attrGet('href');
    if (href) spans.push({ start, end: state.pos, href });
    plainStart = state.pos;
  }
  return spans.concat(bareLinks(content.slice(plainStart), plainStart));
}

// Markdown block tokens retain source line numbers. Inline content omits list
// prefixes, quote markers and table delimiters, which precede the clickable text.
export function sourceRowLinks(source: string, row: number, line: string): Span[] {
  const env = {};
  const blocks: ReturnType<typeof markdown.parse> = [];
  markdown.block.parse(source, markdown, env, blocks);
  const links: Span[] = [];
  let tableRow = -1;
  let cellFrom = 0;
  let tableText = line;
  const escapedPipes: number[] = [];
  for (const token of blocks) {
    if (token.type === 'tr_open') {
      tableRow = token.map?.[0] ?? -1;
      cellFrom = 0;
      if (tableRow === row) {
        // The table block rule removes each backslash immediately before a pipe.
        tableText = line.replace(/\\(?=\|)/g, (_, index: number) => {
          escapedPipes.push(index - escapedPipes.length);
          return '';
        });
      }
    } else if (token.type === 'tr_close') tableRow = -1;
    if (token.type !== 'inline') continue;
    const map = token.map ?? [tableRow, tableRow + 1];
    if (row < map[0] || row >= map[1]) continue;
    const pieces = token.content.split('\n');
    const which = row - map[0];
    const piece = pieces[which];
    if (!piece) continue;
    const start = tableRow === row ? tableText.indexOf(piece, cellFrom) : line.indexOf(piece);
    if (start < 0) continue;
    let offset = 0;
    for (let index = 0; index < which; index++) offset += pieces[index].length + 1;
    for (const span of inlineLinks(token.content, env)) {
      const a = Math.max(0, span.start - offset);
      const b = Math.min(piece.length, span.end - offset);
      if (a < b) {
        const from = start + a;
        const to = start + b;
        links.push({
          start: from + escapedPipes.filter((at) => at < from).length,
          end: to + escapedPipes.filter((at) => at < to).length,
          href: span.href,
        });
      }
    }
    cellFrom = start + piece.length;
  }
  return links;
}

function hit(text: Text, spans: Span[], event: MouseEvent) {
  const range = document.createRange();
  return spans.find((span) => {
    range.setStart(text, span.start);
    range.setEnd(text, span.end);
    return Array.from(range.getClientRects()).some(
      (rect) =>
        event.clientX >= rect.left &&
        event.clientX < rect.right &&
        event.clientY >= rect.top &&
        event.clientY < rect.bottom,
    );
  });
}

function altClick(event: MouseEvent) {
  return event.button === 0 && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
}

export function richLinkClick(event: MouseEvent, view: EditorView, open: (href: string) => void) {
  if (!(event.target instanceof Element) || !view.dom.contains(event.target)) return false;
  const anchor = event.target.closest('a[href]');
  // Suppress browser link navigation/download within the editable surface.
  // Caret placement and selection already happened on pointer down.
  if (anchor) event.preventDefault();
  if (!altClick(event) || event.target.closest('.md-block-preview, .md-inline-math')) return false;
  let href = anchor?.getAttribute('href');
  if (!href && !event.target.closest('code, pre, [contenteditable="false"]')) {
    const text =
      document.caretPositionFromPoint?.(event.clientX, event.clientY)?.offsetNode ??
      document.caretRangeFromPoint?.(event.clientX, event.clientY)?.startContainer;
    if (
      text instanceof Text &&
      view.dom.contains(text) &&
      !text.parentElement?.closest('code, pre')
    ) {
      href = hit(text, bareLinks(text.data), event)?.href;
    }
  }
  if (!href) return false;
  event.preventDefault();
  open(href);
  return true;
}

export function sourceLinkClick(
  event: MouseEvent,
  field: HTMLTextAreaElement,
  open: (href: string) => void,
) {
  if (!altClick(event)) return false;
  const rows = field.parentElement?.querySelector('.md-source-lines')?.children;
  if (!rows?.length) return false;
  let low = 0,
    high = rows.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (rows[mid].getBoundingClientRect().bottom <= event.clientY) low = mid + 1;
    else high = mid;
  }
  const row = rows[low];
  const text = row?.firstChild;
  if (!(text instanceof Text)) return false;
  const link = hit(text, sourceRowLinks(field.value, low, text.data), event);
  if (!link) return false;
  event.preventDefault();
  open(link.href);
  return true;
}
