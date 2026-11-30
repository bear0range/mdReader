import { baseKeymap, chainCommands, exitCode, setBlockType, wrapIn } from 'prosemirror-commands';
import { history, undo, redo } from 'prosemirror-history';
import {
  InputRule,
  inputRules,
  textblockTypeInputRule,
  wrappingInputRule,
  undoInputRule,
} from 'prosemirror-inputrules';
import { keymap } from 'prosemirror-keymap';
import { wrapInList, sinkListItem, liftListItem, splitListItem } from 'prosemirror-schema-list';
import { Plugin, PluginKey, type Command } from 'prosemirror-state';
import { schema } from './markdown';
import { activeLine, toggleLineMark } from './line-format';

const { nodes, marks } = schema;
const inlineMark = (pattern: RegExp, name: string) =>
  new InputRule(pattern, (state, match, start, end) => {
    const text = match[1];
    const tr = state.tr.replaceWith(start, end, schema.text(text, [marks[name].create()]));
    return tr.removeStoredMark(marks[name]);
  });
export const commands: Record<string, Command> = {
  bold: toggleLineMark('bold'),
  italic: toggleLineMark('italic'),
  strike: toggleLineMark('strike'),
  code: toggleLineMark('code'),
  h1: setBlockType(nodes.heading, { level: 1 }),
  h2: setBlockType(nodes.heading, { level: 2 }),
  h3: setBlockType(nodes.heading, { level: 3 }),
  bullet: wrapInList(nodes.bullet_list),
  ordered: wrapInList(nodes.ordered_list),
  quote: wrapIn(nodes.blockquote),
  undo,
  redo,
  paragraph: setBlockType(nodes.paragraph),
};
export const uploadAnchors = new PluginKey<Map<number, number>>('image-anchors');
export function plugins() {
  const rules = [
    wrappingInputRule(/^\s*>\s$/, nodes.blockquote),
    wrappingInputRule(/^\s*([-+*])\s$/, nodes.bullet_list),
    wrappingInputRule(/^(\d+)\.\s$/, nodes.ordered_list, (match) => ({ order: Number(match[1]) })),
    textblockTypeInputRule(/^(#{1,6})\s$/, nodes.heading, (match) => ({ level: match[1].length })),
    textblockTypeInputRule(/^```([\w-]*)\s$/, nodes.code_block, (match) => ({ params: match[1] })),
    new InputRule(/^\[([ xX])\]\s$/, (state, match, start, end) => {
      const pos = state.doc.resolve(start);
      for (let d = pos.depth; d >= 1; d--) {
        if (pos.node(d).type === nodes.list_item)
          return state.tr
            .delete(start, end)
            .setNodeMarkup(pos.before(d), undefined, { checked: match[1] !== ' ' });
      }
      return null;
    }),
    inlineMark(/\*\*([^*]+)\*\*$/, 'strong'),
    inlineMark(/~~([^~]+)~~$/, 'strike'),
    inlineMark(/`([^`]+)`$/, 'code'),
    inlineMark(/_([^_]+)_$/, 'em'),
    new InputRule(/\$([^$\s](?:[^$\n]*?[^$\s])?)\$$/, (state, m, start, end) =>
      state.tr.replaceWith(start, end, nodes.inline_math.create({ tex: m[1] })),
    ),
  ];
  return [
    history(),
    new Plugin({ props: { decorations: activeLine } }),
    inputRules({ rules }),
    keymap({
      'Mod-z': undo,
      'Shift-Mod-z': redo,
      'Mod-y': redo,
      'Mod-b': commands.bold,
      'Mod-i': commands.italic,
      'Mod-`': commands.code,
      Backspace: chainCommands(undoInputRule, baseKeymap.Backspace),
      Enter: splitListItem(nodes.list_item),
      'Mod-Enter': exitCode,
      Tab: sinkListItem(nodes.list_item),
      'Shift-Tab': liftListItem(nodes.list_item),
    }),
    keymap(baseKeymap),
    new Plugin({
      key: uploadAnchors,
      state: {
        init: (): Map<number, number> => new Map(),
        apply(tr, prior) {
          const op = tr.getMeta(uploadAnchors);
          if (!op && !prior.size) return prior;
          const result = new Map<number, number>();
          for (const [id, pos] of prior) {
            const mapped = tr.mapping.mapResult(pos);
            if (!mapped.deleted && op?.remove !== id) result.set(id, mapped.pos);
          }
          if (op?.add != null) result.set(op.add, op.pos);
          return result;
        },
      },
    }),
  ];
}
