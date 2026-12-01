import { type Command, type EditorState } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { schema } from './markdown';

export const markNames = { bold: 'strong', italic: 'em', code: 'code', strike: 'strike' } as const;
export type MarkAction = keyof typeof markNames;
export const isMarkAction = (action: string): action is MarkAction =>
  Object.hasOwn(markNames, action);
export interface FormatState {
  bold: boolean;
  italic: boolean;
}
export function lineBounds(state: EditorState) {
  const { $head } = state.selection;
  const base = $head.start();
  let from = base,
    to = $head.end();
  $head.parent.forEach((n, offset) => {
    if (n.type === schema.nodes.soft_break || n.type === schema.nodes.hard_break) {
      if (offset < $head.parentOffset) from = base + offset + n.nodeSize;
      else to = Math.min(to, base + offset);
    }
  });
  return { from, to };
}
function markTarget(state: EditorState, action: MarkAction, lineOnly = false) {
  const { from, to } = state.selection.empty || lineOnly ? lineBounds(state) : state.selection;
  const type = schema.marks[markNames[action]];
  const ranges: { from: number; to: number }[] = [];
  let active = true;
  state.doc.nodesBetween(from, to, (n, pos, parent) => {
    if (!n.isText || !parent?.type.allowsMarkType(type)) return;
    if (action !== 'code' && schema.marks.code.isInSet(n.marks)) return;
    const start = Math.max(from, pos),
      end = Math.min(to, pos + n.nodeSize);
    if (start >= end) return;
    active &&= !!type.isInSet(n.marks);
    ranges.push({ from: start, to: end });
  });
  if (!ranges.length) active = !!type.isInSet(state.storedMarks ?? state.selection.$head.marks());
  return { type, ranges, active, from, to };
}
export function richFormatState(state: EditorState, lineOnly = false): FormatState {
  return {
    bold: markTarget(state, 'bold', lineOnly).active,
    italic: markTarget(state, 'italic', lineOnly).active,
  };
}
export const toggleLineMark =
  (action: MarkAction): Command =>
  (state, dispatch) => {
    const { type, ranges, active, from, to } = markTarget(state, action);
    if (!ranges.length && (from !== to || !state.selection.$head.parent.type.allowsMarkType(type)))
      return false;
    if (!dispatch) return true;
    const tr = state.tr;
    if (!ranges.length) {
      if (active) tr.removeStoredMark(type);
      else tr.addStoredMark(type.create());
    } else {
      for (const range of ranges) {
        if (active) tr.removeMark(range.from, range.to, type);
        else tr.addMark(range.from, range.to, type.create());
      }
    }
    dispatch(tr.scrollIntoView());
    return true;
  };
export function activeLine(state: EditorState) {
  const pos = state.selection.$head;
  if (!pos.depth || !pos.parent.isTextblock) return DecorationSet.empty;
  const { bold, italic } = richFormatState(state, true);
  const attrs = {
    class: 'md-active-line',
    'data-bold': String(bold),
    'data-italic': String(italic),
  };
  const { from, to } = lineBounds(state);
  const items = [
    Decoration.node(pos.before(), pos.after(), {
      ...attrs,
      class: 'md-active-block',
      'data-first-line-active': String(from === pos.start()),
    }),
  ];
  if (from < to && !pos.parent.type.spec.code) items.push(Decoration.inline(from, to, attrs));
  const marker = Decoration.widget(
    from,
    () => {
      const el = document.createElement('span');
      el.className = 'md-line-anchor';
      el.setAttribute('aria-hidden', 'true');
      el.contentEditable = 'false';
      el.dataset.bold = String(bold);
      el.dataset.italic = String(italic);
      return el;
    },
    { key: 'line-' + bold + '-' + italic, side: -1, ignoreSelection: true },
  );
  if (!pos.parent.type.spec.code) items.push(marker);
  return DecorationSet.create(state.doc, items);
}
