import { Fragment, type Node as PMNode, type ResolvedPos } from 'prosemirror-model';
import { TextSelection, type Command, type EditorState, type Transaction } from 'prosemirror-state';
import { wrapInList } from 'prosemirror-schema-list';
import { schema } from './markdown';
import { lineBounds } from './line-format';

export type ListKind = 'ordered' | 'bullet';
function itemContext(pos: ResolvedPos) {
  for (let d = pos.depth; d > 1; d--) {
    if (pos.node(d).type !== schema.nodes.list_item) continue;
    // A later paragraph inside an item has no list glyph of its own.
    if (pos.index(d) > 0) return null;
    const list = pos.node(d - 1);
    return {
      list,
      pos: pos.before(d - 1),
      index: pos.index(d - 1),
      kind: (list.type === schema.nodes.ordered_list ? 'ordered' : 'bullet') as ListKind,
    };
  }
  return null;
}
export function richListKind(state: EditorState) {
  const a = itemContext(state.selection.$from),
    b = itemContext(state.selection.$to);
  return a && b && a.pos === b.pos ? a.kind : null;
}
const children = (node: PMNode) => Array.from({ length: node.childCount }, (_, i) => node.child(i));
const size = (nodes: PMNode[]) => nodes.reduce((sum, n) => sum + n.nodeSize, 0);
function unwrapped(item: PMNode) {
  const nodes = children(item);
  if (item.attrs.checked !== null) {
    const prefix = schema.text(item.attrs.checked ? '[x] ' : '[ ] ');
    nodes[0] = nodes[0].copy(Fragment.from(prefix).append(nodes[0].content));
  }
  return nodes;
}
// CommonMark merges adjacent lists with matching markers. Join them in the
// live model too so numbering is identical immediately and after reopening.
function joinAdjacent(tr: Transaction) {
  const current = itemContext(tr.selection.$head);
  if (!current) return tr;
  const left = tr.doc.resolve(current.pos).nodeBefore;
  const end = current.pos + current.list.nodeSize;
  const right = tr.doc.resolve(end).nodeAfter;
  if (right?.type === current.list.type) {
    if (current.kind === 'ordered' && left?.type !== current.list.type && right.attrs.order > 1) {
      tr.setNodeMarkup(current.pos, undefined, {
        ...current.list.attrs,
        order: Math.max(1, right.attrs.order - current.list.childCount),
      });
    }
    tr.join(end);
  }
  if (left?.type === current.list.type) tr.join(current.pos);
  return tr;
}
export const toggleList =
  (kind: ListKind): Command =>
  (state, dispatch) => {
    const a = itemContext(state.selection.$from),
      b = itemContext(state.selection.$to);
    const type = schema.nodes[kind === 'ordered' ? 'ordered_list' : 'bullet_list'];
    if (!a || !b || a.pos !== b.pos) {
      const sel = state.selection,
        p = sel.$head.parent;
      if (p.type.spec.code) return false;
      // A plain paragraph may contain several source lines separated by soft breaks.
      if (sel.empty && p.type === schema.nodes.paragraph) {
        const { from, to } = lineBounds(state);
        const begin = sel.$head.start();
        if (from !== begin || to !== sel.$head.end()) {
          if (!dispatch) return true;
          const left = from - begin,
            right = to - begin,
            nodes: PMNode[] = [];
          if (left) nodes.push(p.copy(p.content.cut(0, left - 1)));
          const start = sel.$head.before(),
            itemPos = start + size(nodes) + 3;
          nodes.push(
            type.create(
              null,
              schema.nodes.list_item.create(null, p.copy(p.content.cut(left, right))),
            ),
          );
          if (right < p.content.size) nodes.push(p.copy(p.content.cut(right + 1)));
          const tr = state.tr.replaceWith(start, sel.$head.after(), nodes);
          dispatch(
            tr
              .setSelection(TextSelection.create(tr.doc, itemPos + sel.head - from))
              .scrollIntoView(),
          );
          return true;
        }
      }
      return wrapInList(type)(state, dispatch && ((tr) => dispatch(joinAdjacent(tr))));
    }
    if (!dispatch) return true;
    const all = children(a.list),
      before = all.slice(0, a.index),
      chosen = all.slice(a.index, b.index + 1),
      after = all.slice(b.index + 1);
    const remove = a.kind === kind,
      blocks: PMNode[] = [];
    if (before.length) blocks.push(a.list.copy(Fragment.fromArray(before)));
    const start = a.pos + size(blocks),
      previous = a.pos + 1 + size(before);
    if (remove) for (const item of chosen) blocks.push(...unwrapped(item));
    else blocks.push(type.create({ tight: a.list.attrs.tight }, chosen));
    if (after.length)
      blocks.push(
        a.list.type.create(
          {
            ...a.list.attrs,
            ...(a.kind === 'ordered' ? { order: a.list.attrs.order + b.index + 1 } : {}),
          },
          after,
        ),
      );
    const tr = state.tr.replaceWith(a.pos, a.pos + a.list.nodeSize, blocks);
    function position(old: number) {
      let origin = previous,
        dest = start + (remove ? 0 : 1);
      for (const item of chosen) {
        if (old <= origin + item.nodeSize) {
          const label = remove && item.attrs.checked !== null ? 4 : 0;
          return dest + old - origin - (remove ? 1 : 0) + label;
        }
        origin += item.nodeSize;
        dest += remove ? size(unwrapped(item)) : item.nodeSize;
      }
      return dest;
    }
    tr.setSelection(
      TextSelection.create(
        tr.doc,
        position(state.selection.anchor),
        position(state.selection.head),
      ),
    );
    dispatch((remove ? tr : joinAdjacent(tr)).scrollIntoView());
    return true;
  };
