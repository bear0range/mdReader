import { forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { Slice } from 'prosemirror-model';
import { SourceText } from './source';
import { commands, plugins, uploadAnchors } from './commands';
import { isMarkAction, richFormatState, type FormatState, type MarkAction } from './line-format';
import {
  lineIndex,
  sourceLines,
  sourceFormatState,
  sourceMarkPlan,
  isBlockAction,
  sourceBlockPlan,
} from './source-format';
import {
  parser,
  readMarkdown,
  schema,
  selectionRange,
  writeMarkdown,
  type Snapshot,
} from './markdown';
import { editorNodeViews, htmlForExport } from './views';
import 'prosemirror-view/style/prosemirror.css';
import 'katex/dist/katex.min.css';
import './editor.css';

export interface EditorHandle {
  getSelection(): string;
  getSelectionRange(): { start: number; end: number } | null;
  replaceSelection(text: string): void;
  scrollToHeading(index: number): void;
  focus(): void;
  getHTML(): Promise<string>;
  format(action: string): void;
}
export interface EditorProps {
  docKey: string;
  value: string;
  onChange(text: string): void;
  source: boolean;
  onSelection(text: string): void;
  onFormatState?(state: FormatState): void;
  onImage(file: File): Promise<string>;
  onError(message: string): void;
}

const sampleTable = '| 列名 | 列名 |\n| --- | --- |\n| 内容 | 内容 |';
let nextUpload = 0;
const imageFiles = (list?: FileList | null) =>
  Array.from(list ?? []).filter((f) => f.type.startsWith('image/'));
const cleanLabel = (s: string) => s.replace(/[\[\]\\\r\n]/g, '');

const Editor = forwardRef<EditorHandle, EditorProps>(function Editor(props, ref) {
  const current = useRef(props);
  current.current = props;
  const host = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const editor = useRef<EditorView | null>(null);
  const saved = useRef<Snapshot | null>(null);
  const sourceText = useMemo(
    () => (props.source ? new SourceText(props.value) : null),
    [props.source, props.value],
  );
  const lines = useMemo(
    () => (props.source ? sourceLines(props.value) : []),
    [props.source, props.value],
  );
  const [sourceVisual, setSourceVisual] = useState({ row: 0, bold: false, italic: false });
  const pending = useRef<{ doc: string; row: number; marks: Set<MarkAction> } | null>(null);
  const sourceOverride = useRef<string | null>(null);
  const lastFormat = useRef<FormatState | null>(null);
  const previousSource = useRef(props.source);
  function notifyFormat(state: FormatState) {
    if (lastFormat.current?.bold === state.bold && lastFormat.current.italic === state.italic)
      return;
    lastFormat.current = state;
    current.current.onFormatState?.(state);
  }
  function refreshSource() {
    const field = textarea.current;
    if (!field || !lines.length) return;
    const row = lineIndex(
      lines,
      field.selectionDirection === 'backward' ? field.selectionStart : field.selectionEnd,
    );
    if (
      pending.current &&
      (pending.current.doc !== current.current.docKey ||
        pending.current.row !== row ||
        field.selectionStart !== field.selectionEnd)
    )
      pending.current = null;
    const state = sourceFormatState(lines, field.selectionStart, field.selectionEnd);
    if (pending.current) {
      state.bold = pending.current.marks.has('bold');
      state.italic = pending.current.marks.has('italic');
    }
    const caret =
      field.selectionDirection === 'backward' ? field.selectionStart : field.selectionEnd;
    const lineState =
      field.selectionStart === field.selectionEnd ? state : sourceFormatState(lines, caret, caret);
    setSourceVisual((last) =>
      last.row === row && last.bold === lineState.bold && last.italic === lineState.italic
        ? last
        : { row, ...lineState },
    );
    notifyFormat(state);
  }
  function applySourcePlan(nextRaw: string, start: number, end: number) {
    const field = textarea.current;
    if (!field) return;
    const before = field.value,
      after = new SourceText(nextRaw).display;
    let prefix = 0,
      suffix = 0;
    while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix])
      prefix++;
    while (
      suffix < before.length - prefix &&
      suffix < after.length - prefix &&
      before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
    )
      suffix++;
    if (before !== after) {
      sourceOverride.current = nextRaw;
      field.setSelectionRange(prefix, before.length - suffix);
      insertSource(after.slice(prefix, after.length - suffix));
      sourceOverride.current = null;
    }
    field.setSelectionRange(start, end);
  }
  function applyPending() {
    const field = textarea.current,
      p = pending.current;
    if (!p || !field || p.doc !== current.current.docKey) return;
    const currentLines = sourceLines(current.current.value);
    if (!currentLines[p.row]?.text.trim()) return;
    pending.current = null;
    let raw = current.current.value,
      caret = field.selectionEnd;
    for (const kind of p.marks) {
      const plan = sourceMarkPlan(sourceLines(raw), caret, caret, kind);
      if (plan) {
        raw = plan.raw;
        caret = plan.start;
      }
    }
    applySourcePlan(raw, caret, caret);
  }
  const rangeCache = useRef<{
    snapshot: Snapshot;
    from: number;
    to: number;
    range: ReturnType<typeof selectionRange>;
  } | null>(null);
  const [link, setLink] = useState<{ label: string; url: string; doc: string } | null>(null);

  function getRange() {
    if (current.current.source) {
      const field = textarea.current;
      return field && sourceText && field.selectionEnd > field.selectionStart
        ? {
            start: sourceText.toRaw(field.selectionStart),
            end: sourceText.toRaw(field.selectionEnd),
          }
        : null;
    }
    const view = editor.current,
      snapshot = saved.current;
    if (!view || !snapshot) return null;
    const { from, to } = view.state.selection;
    if (from === to) return null;
    const cache = rangeCache.current;
    if (cache?.snapshot === snapshot && cache.from === from && cache.to === to) return cache.range;
    const range = selectionRange(snapshot, from, to);
    rangeCache.current = { snapshot, from, to, range };
    return range;
  }
  function selected() {
    const range = getRange();
    const text = current.current.source ? current.current.value : (saved.current?.source ?? '');
    return range ? text.slice(range.start, range.end) : '';
  }
  function insertSource(value: string) {
    const field = textarea.current;
    if (!field || !sourceText) return;
    value = value.replace(/\r\n?/g, '\n');
    field.focus();
    if (!document.execCommand('insertText', false, value)) {
      field.setRangeText(value, field.selectionStart, field.selectionEnd, 'end');
      current.current.onChange(
        sourceOverride.current ?? sourceText.edit(field.value, field.selectionEnd),
      );
    }
  }
  function insertRich(text: string) {
    const view = editor.current;
    if (!view) return;
    const doc = parser.parse(text);
    if (doc.childCount === 1 && doc.firstChild?.type === schema.nodes.paragraph) {
      view.dispatch(
        view.state.tr.replaceSelection(new Slice(doc.firstChild.content, 0, 0)).scrollIntoView(),
      );
    } else
      view.dispatch(view.state.tr.replaceSelection(new Slice(doc.content, 0, 0)).scrollIntoView());
    view.focus();
  }
  function insert(text: string) {
    if (current.current.source) insertSource(text);
    else insertRich(text);
  }
  async function uploadRich(files: File[], view: EditorView, pos: number) {
    const id = ++nextUpload;
    view.dispatch(view.state.tr.setMeta(uploadAnchors, { add: id, pos }));
    try {
      for (const file of files) {
        if (view.isDestroyed || current.current.source) return;
        const src = await current.current.onImage(file);
        if (view.isDestroyed || current.current.source) return;
        const anchor = uploadAnchors.getState(view.state)?.get(id);
        if (anchor == null) return;
        view.dispatch(
          view.state.tr.insert(
            anchor,
            schema.nodes.image.create({ src, alt: file.name || '图片' }),
          ),
        );
      }
    } catch (e) {
      current.current.onError(e instanceof Error ? e.message : '图片未能保存');
    } finally {
      if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(uploadAnchors, { remove: id }));
    }
  }
  async function uploadSource(files: File[]) {
    const { docKey, value, onImage } = current.current;
    const field = textarea.current;
    if (!field) return;
    const start = field.selectionStart,
      end = field.selectionEnd;
    try {
      const images: string[] = [];
      for (const file of files)
        images.push('![' + cleanLabel(file.name || '图片') + '](<' + (await onImage(file)) + '>)');
      if (
        docKey !== current.current.docKey ||
        value !== current.current.value ||
        !current.current.source
      ) {
        current.current.onError('文档已改变，图片已保存，可重新插入。');
        return;
      }
      field.setSelectionRange(start, end);
      insertSource(images.join('\n'));
    } catch (e) {
      current.current.onError(e instanceof Error ? e.message : '图片未能保存');
    }
  }
  useLayoutEffect(() => {
    const snapshot = readMarkdown(current.current.value);
    saved.current = snapshot;
    const state = EditorState.create({ schema, doc: snapshot.doc, plugins: plugins() });
    const view = new EditorView(host.current!, {
      state,
      nodeViews: editorNodeViews(props.docKey),
      attributes: {
        class: 'moye-editor',
        role: 'textbox',
        'aria-label': 'Markdown 编辑器',
        'aria-multiline': 'true',
        spellcheck: 'false',
        lang: 'zh-CN',
      },
      dispatchTransaction(tr) {
        const next = view.state.apply(tr);
        view.updateState(next);
        if (tr.docChanged) {
          saved.current = writeMarkdown(saved.current!, next.doc);
          current.current.onChange(saved.current.source);
        }
        if (tr.selectionSet || tr.docChanged) current.current.onSelection(selected());
        if (!current.current.source) notifyFormat(richFormatState(next));
      },
      handlePaste(view, event) {
        const files = imageFiles(event.clipboardData?.files);
        if (files.length) {
          void uploadRich(files, view, view.state.selection.from);
          return true;
        }
        const clip = event.clipboardData;
        const text = clip?.getData('text/plain');
        if (
          text &&
          !clip?.getData('text/html') &&
          /(^|\n)(?:#{1,6} |\s*[-*] |```|\||> |\$\$)|\*\*[^*]+\*\*/.test(text)
        ) {
          insertRich(text);
          return true;
        }
        return false;
      },
      handleDrop(view, event) {
        const files = imageFiles(event.dataTransfer?.files);
        if (!files.length) return false;
        const pos =
          view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ??
          view.state.selection.from;
        void uploadRich(files, view, pos);
        return true;
      },
      handleDOMEvents: {
        click(_view, event) {
          const target = event.target as HTMLElement;
          if (target.closest('a')) {
            event.preventDefault();
            return true;
          }
          return false;
        },
      },
    });
    editor.current = view;
    lastFormat.current = null;
    pending.current = null;
    if (!current.current.source) notifyFormat(richFormatState(view.state));
    previousSource.current = current.current.source;
    current.current.onSelection('');
    return () => {
      view.destroy();
      editor.current = null;
      saved.current = null;
      rangeCache.current = null;
    };
  }, [props.docKey]);

  useLayoutEffect(() => {
    const view = editor.current;
    if (!view || !saved.current) return;
    if (props.source && !previousSource.current) {
      const { from, to } = view.state.selection;
      const range = selectionRange(saved.current, from, to);
      if (range && sourceText)
        textarea.current?.setSelectionRange(
          sourceText.toDisplay(range.start),
          sourceText.toDisplay(range.end),
        );
    }
    previousSource.current = props.source;
    if (props.source) {
      refreshSource();
      return;
    }
    pending.current = null;
    if (props.value === saved.current.source) {
      notifyFormat(richFormatState(view.state));
      return;
    }
    const parsed = readMarkdown(props.value);
    saved.current = parsed;
    // A source edit, AI replacement or restore participates in the normal undo history.
    view.updateState(
      view.state.apply(
        view.state.tr.replaceWith(0, view.state.doc.content.size, parsed.doc.content),
      ),
    );
    saved.current = { ...parsed, doc: view.state.doc };
    notifyFormat(richFormatState(view.state));
    current.current.onSelection('');
  }, [props.value, props.source, props.docKey]);

  function format(action: string) {
    if (action === 'link') {
      setLink({ label: selected(), url: '', doc: current.current.docKey });
      return;
    }
    if (current.current.source) {
      if (isMarkAction(action) && textarea.current) {
        const field = textarea.current;
        const row = lineIndex(lines, field.selectionStart);
        if (
          !lines[row].protected &&
          !lines[row].text.trim() &&
          field.selectionStart === field.selectionEnd
        ) {
          const prior =
            pending.current?.doc === current.current.docKey && pending.current.row === row
              ? pending.current.marks
              : new Set<MarkAction>();
          if (prior.has(action)) prior.delete(action);
          else prior.add(action);
          pending.current = prior.size ? { doc: current.current.docKey, row, marks: prior } : null;
          field.focus();
          refreshSource();
          return;
        }
        const plan = sourceMarkPlan(lines, field.selectionStart, field.selectionEnd, action);
        if (plan) applySourcePlan(plan.raw, plan.start, plan.end);
        field.focus();
        return;
      }
      if (action === 'undo' || action === 'redo') {
        textarea.current?.focus();
        document.execCommand(action);
      } else if (isBlockAction(action) && textarea.current) {
        const field = textarea.current;
        const plan = sourceBlockPlan(lines, field.selectionStart, field.selectionEnd, action);
        applySourcePlan(plan.raw, plan.start, plan.end);
        field.focus();
      } else if (action === 'table') insertSource('\n\n' + sampleTable + '\n\n');
      return;
    }
    const view = editor.current;
    if (!view) return;
    if (action === 'table') {
      insertRich(sampleTable);
      return;
    }
    commands[action]?.(view.state, view.dispatch, view);
    view.focus();
  }
  useImperativeHandle(ref, () => ({
    getSelection: selected,
    getSelectionRange: getRange,
    replaceSelection: insert,
    format,
    focus() {
      if (current.current.source) textarea.current?.focus();
      else editor.current?.focus();
    },
    getHTML() {
      const snapshot = saved.current;
      const doc =
        snapshot?.source === current.current.value
          ? snapshot.doc
          : readMarkdown(current.current.value).doc;
      return htmlForExport(
        doc,
        current.current.docKey,
        snapshot?.doc === doc ? editor.current : null,
      );
    },
    scrollToHeading(index) {
      if (!current.current.source) {
        const headings = editor.current?.dom.querySelectorAll(':scope > :is(h1,h2,h3,h4,h5,h6)');
        headings?.[index]?.scrollIntoView({ block: 'start', behavior: 'instant' });
      } else {
        const field = textarea.current;
        const heading = readMarkdown(current.current.value).blocks.filter(
          (b) => b.node.type.name === 'heading',
        )[index];
        if (field && heading && sourceText) {
          const offset = sourceText.toDisplay(heading.start);
          field.focus();
          field.setSelectionRange(offset, offset);
          const row = lineIndex(lines, offset);
          field.parentElement
            ?.querySelectorAll('.md-source-line')
            [row]?.scrollIntoView({ block: 'start', behavior: 'instant' });
        }
      }
    },
  }));
  return (
    <>
      <div className="moye-rich-host" ref={host} hidden={props.source} />
      {props.source && (
        <div className="moye-source-frame">
          <div className="md-source-lines" aria-hidden="true">
            {lines.map((line, index) => (
              <div
                key={index}
                className={
                  'md-source-line' + (index === sourceVisual.row ? ' md-source-active' : '')
                }
                data-bold={index === sourceVisual.row && sourceVisual.bold}
                data-italic={index === sourceVisual.row && sourceVisual.italic}
              >
                {line.text || '\u200b'}
              </div>
            ))}
          </div>
          <textarea
            ref={textarea}
            className="moye-source"
            aria-label="Markdown 源码"
            value={sourceText?.display ?? ''}
            spellCheck={false}
            onChange={(e) => {
              props.onChange(
                sourceOverride.current ?? sourceText!.edit(e.target.value, e.target.selectionEnd),
              );
              if (!(e.nativeEvent as InputEvent).isComposing && pending.current)
                requestAnimationFrame(applyPending);
            }}
            onSelect={() => {
              props.onSelection(selected());
              refreshSource();
            }}
            onCompositionEnd={() => {
              if (pending.current) requestAnimationFrame(applyPending);
            }}
            onKeyDown={(e) => {
              if (
                (e.ctrlKey || e.metaKey) &&
                !e.altKey &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                ['b', 'i'].includes(e.key.toLowerCase())
              ) {
                e.preventDefault();
                format(e.key.toLowerCase() === 'b' ? 'bold' : 'italic');
              }
            }}
            onPaste={(e) => {
              const files = imageFiles(e.clipboardData.files);
              if (files.length) {
                e.preventDefault();
                void uploadSource(files);
              }
            }}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) e.preventDefault();
            }}
            onDrop={(e) => {
              const files = imageFiles(e.dataTransfer.files);
              if (files.length) {
                e.preventDefault();
                void uploadSource(files);
              }
            }}
          />
        </div>
      )}
      {link?.doc === props.docKey && (
        <dialog
          className="md-link-dialog"
          ref={(dialog) => {
            if (dialog && !dialog.open) dialog.showModal();
          }}
          onCancel={() => setLink(null)}
          aria-label="插入链接"
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!/^(https?:\/\/|mailto:|#)/i.test(link.url.trim())) return;
              insert(
                '[' +
                  cleanLabel(link.label || link.url) +
                  '](<' +
                  encodeURI(link.url.trim()).replace(/>/g, '%3E') +
                  '>)',
              );
              setLink(null);
            }}
          >
            <h3>插入链接</h3>
            <label>
              显示文字
              <input
                autoFocus
                value={link.label}
                onChange={(e) => setLink({ ...link, label: e.target.value })}
              />
            </label>
            <label>
              链接地址
              <input
                required
                placeholder="https://"
                pattern="(https?://|mailto:|#).+"
                value={link.url}
                onChange={(e) => setLink({ ...link, url: e.target.value })}
              />
            </label>
            <footer>
              <button type="button" onClick={() => setLink(null)}>
                取消
              </button>
              <button type="submit">插入</button>
            </footer>
          </form>
        </dialog>
      )}
    </>
  );
});
export default Editor;
