import { forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EditorState, TextSelection } from 'prosemirror-state';
import { DocumentHistory, type Cursor } from './document-history';
import { resolveDocumentLink, richLinkClick, sourceLinkClick } from './document-links';
import { editorShortcut } from './shortcuts';
import { richListKind, type ListKind } from './lists';
import { sourceListKind, sourceListPlan } from './source-lists';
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
export interface EditorFormatState extends FormatState {
  listKind: ListKind | null;
  canUndo: boolean;
  canRedo: boolean;
}
export interface EditorProps {
  docKey: string;
  value: string;
  onChange(text: string): void;
  source: boolean;
  onSelection(text: string): void;
  onFormatState?(state: EditorFormatState): void;
  onImage(file: File): Promise<string>;
  onOpenDocument(path: string, fragment: string): void;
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
  function followLink(href: string) {
    const target = resolveDocumentLink(href, current.current.docKey);
    if (!target) {
      current.current.onError('无法打开此链接。支持网页、邮件和工作区内的 Markdown 文档。');
      return;
    }
    if (target.kind === 'external') window.open(target.url, '_blank', 'noopener,noreferrer');
    else current.current.onOpenDocument(target.path, target.fragment);
  }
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
  const lastFormat = useRef<EditorFormatState | null>(null);
  const histories = useRef(new Map<string, DocumentHistory>());
  const journal = useRef<DocumentHistory | null>(null);
  const previousSource = useRef(props.source);
  const sourceCaret = useRef<Cursor>({ source: true, anchor: 0, head: 0 });
  const lastSourceGroup = useRef('');
  const nextInput = useRef<{ before: Cursor; group: string } | null>(null);
  const ime = useRef(''),
    tick = useRef(0),
    pendingSelection = useRef<Cursor | null>(null);
  const actions = useRef<(action: string) => void>(() => {});
  const toolbarChange = useRef(false);
  function readSourceCaret(field: HTMLTextAreaElement): Cursor {
    return {
      source: true,
      anchor: field.selectionDirection === 'backward' ? field.selectionEnd : field.selectionStart,
      head: field.selectionDirection === 'backward' ? field.selectionStart : field.selectionEnd,
    };
  }
  function richCursor(state: EditorState): Cursor {
    return { source: false, anchor: state.selection.anchor, head: state.selection.head };
  }
  function notifyFormat(marks: FormatState, listKind: ListKind | null) {
    const state = {
      ...marks,
      listKind,
      canUndo: journal.current?.canUndo ?? false,
      canRedo: journal.current?.canRedo ?? false,
    };
    const last = lastFormat.current;
    if (
      last &&
      last.bold === state.bold &&
      last.italic === state.italic &&
      last.listKind === state.listKind &&
      last.canUndo === state.canUndo &&
      last.canRedo === state.canRedo
    )
      return;
    lastFormat.current = state;
    current.current.onFormatState?.(state);
  }
  function updateRichToolbar(state: EditorState) {
    notifyFormat(richFormatState(state), richListKind(state));
  }
  function changeSource(raw: string, before: Cursor, after: Cursor, group = '') {
    lastSourceGroup.current = group;
    journal.current?.record(raw, before, after, group);
    sourceCaret.current = after;
    current.current.onChange(raw);
  }
  function restoreSourceCaret(field: HTMLTextAreaElement, cursor: Cursor) {
    if (!cursor.source) return;
    field.setSelectionRange(
      Math.min(cursor.anchor, cursor.head),
      Math.max(cursor.anchor, cursor.head),
      cursor.head < cursor.anchor ? 'backward' : 'forward',
    );
    sourceCaret.current = readSourceCaret(field);
  }
  function historyAction(back: boolean) {
    const step = journal.current?.move(back);
    if (!step) return;
    pending.current = null;
    nextInput.current = null;
    if (current.current.source && textarea.current) {
      const field = textarea.current;
      field.focus();
      field.value = new SourceText(step.raw).display;
      restoreSourceCaret(field, step.cursor);
      pendingSelection.current = step.cursor;
    } else if (editor.current) {
      const view = editor.current,
        parsed = readMarkdown(step.raw);
      const tr = view.state.tr.replaceWith(0, view.state.doc.content.size, parsed.doc.content);
      if (!step.cursor.source) {
        const max = tr.doc.content.size;
        tr.setSelection(
          TextSelection.between(
            tr.doc.resolve(Math.min(max, step.cursor.anchor)),
            tr.doc.resolve(Math.min(max, step.cursor.head)),
          ),
        );
      }
      view.updateState(view.state.apply(tr));
      saved.current = { ...parsed, doc: view.state.doc };
      view.focus();
      updateRichToolbar(view.state);
    }
    current.current.onSelection('');
    current.current.onChange(step.raw);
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
    sourceCaret.current = readSourceCaret(field);
    notifyFormat(state, sourceListKind(lines, field.selectionStart, field.selectionEnd));
  }
  function applySourcePlan(nextRaw: string, start: number, end: number, group = '') {
    const field = textarea.current;
    if (!field) return;
    const before = readSourceCaret(field),
      after = { source: true, anchor: start, head: end };
    field.focus();
    field.value = new SourceText(nextRaw).display;
    restoreSourceCaret(field, after);
    changeSource(nextRaw, before, after, group);
    pendingSelection.current = after;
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
    applySourcePlan(raw, caret, caret, lastSourceGroup.current);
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
    const before = readSourceCaret(field);
    field.setRangeText(value, field.selectionStart, field.selectionEnd, 'end');
    const after = readSourceCaret(field);
    changeSource(sourceText.edit(field.value, field.selectionEnd), before, after);
    pendingSelection.current = after;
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
    const key = props.docKey;
    let history = histories.current.get(key);
    if (!history || history.value !== current.current.value)
      history = new DocumentHistory(current.current.value);
    histories.current.delete(key);
    histories.current.set(key, history);
    if (histories.current.size > 12)
      histories.current.delete(histories.current.keys().next().value!);
    journal.current = history;
    pendingSelection.current = null;
    nextInput.current = null;
    ime.current = '';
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
        const oldState = view.state;
        const next = oldState.apply(tr);
        view.updateState(next);
        if (tr.docChanged) {
          saved.current = writeMarkdown(saved.current!, next.doc);
          const composition = tr.getMeta('composition');
          const step = tr.steps.length === 1 ? tr.steps[0].toJSON() : null;
          const inline =
            step?.stepType === 'replace' &&
            !step.slice?.openStart &&
            !step.slice?.openEnd &&
            (!step.slice?.content ||
              step.slice.content.every((n: { type: string }) => n.type === 'text'));
          const group =
            toolbarChange.current || tr.getMeta('uiEvent')
              ? ''
              : composition != null
                ? 'ime:rich:' + composition
                : inline
                  ? step.slice
                    ? 'rich-insert'
                    : 'rich-delete'
                  : '';
          journal.current?.record(
            saved.current.source,
            richCursor(oldState),
            richCursor(next),
            group,
          );
          current.current.onChange(saved.current.source);
        }
        if (tr.selectionSet || tr.docChanged) current.current.onSelection(selected());
        if (!current.current.source) updateRichToolbar(next);
      },
      handleKeyDown(_view, event) {
        const action = editorShortcut(event);
        if (!action) return false;
        event.preventDefault();
        actions.current(action);
        return true;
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
        beforeinput(_view, event) {
          const type = (event as InputEvent).inputType;
          if (type !== 'historyUndo' && type !== 'historyRedo') return false;
          event.preventDefault();
          actions.current(type === 'historyUndo' ? 'undo' : 'redo');
          return true;
        },
        click(view, event) {
          return richLinkClick(event, view, followLink);
        },
      },
    });
    editor.current = view;
    lastFormat.current = null;
    pending.current = null;
    if (!current.current.source) updateRichToolbar(view.state);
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
    if (journal.current && journal.current.value !== props.value) {
      const cursor = props.source ? sourceCaret.current : richCursor(view.state);
      journal.current.record(props.value, cursor, cursor);
    }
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
      if (pendingSelection.current && textarea.current)
        restoreSourceCaret(textarea.current, pendingSelection.current);
      pendingSelection.current = null;
      refreshSource();
      return;
    }
    pending.current = null;
    if (props.value === saved.current.source) {
      updateRichToolbar(view.state);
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
    updateRichToolbar(view.state);
    current.current.onSelection('');
  }, [props.value, props.source, props.docKey]);

  useLayoutEffect(() => {
    const field = textarea.current;
    if (!props.source || !field) return;
    const before = (event: InputEvent) => {
      if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
        event.preventDefault();
        actions.current(event.inputType === 'historyUndo' ? 'undo' : 'redo');
        return;
      }
      const group =
        ime.current ||
        (['insertText', 'deleteContentBackward', 'deleteContentForward'].includes(event.inputType)
          ? 'source:' + event.inputType
          : '');
      nextInput.current = { before: readSourceCaret(field), group };
    };
    field.addEventListener('beforeinput', before);
    return () => field.removeEventListener('beforeinput', before);
  }, [props.source, props.docKey]);
  function format(action: string) {
    if (action === 'undo' || action === 'redo') {
      historyAction(action === 'undo');
      return;
    }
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
      if (isBlockAction(action) && textarea.current) {
        const field = textarea.current;
        const plan =
          action === 'bullet' || action === 'ordered'
            ? sourceListPlan(lines, field.selectionStart, field.selectionEnd, action)
            : sourceBlockPlan(lines, field.selectionStart, field.selectionEnd, action);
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
    toolbarChange.current = true;
    try {
      commands[action]?.(view.state, view.dispatch, view);
    } finally {
      toolbarChange.current = false;
    }
    view.focus();
  }
  actions.current = format;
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
            onClick={(event) => sourceLinkClick(event.nativeEvent, event.currentTarget, followLink)}
            onChange={(e) => {
              const field = e.target,
                input = nextInput.current;
              changeSource(
                sourceText!.edit(field.value, field.selectionEnd),
                input?.before ?? sourceCaret.current,
                readSourceCaret(field),
                input?.group ?? ime.current,
              );
              nextInput.current = null;
              if (!(e.nativeEvent as InputEvent).isComposing && pending.current)
                requestAnimationFrame(applyPending);
            }}
            onSelect={() => {
              props.onSelection(selected());
              refreshSource();
            }}
            onCompositionStart={() => {
              ime.current = 'ime:source:' + ++tick.current;
            }}
            onCompositionEnd={() => {
              const id = ime.current;
              queueMicrotask(() => {
                if (ime.current === id) ime.current = '';
              });
              if (pending.current) requestAnimationFrame(applyPending);
            }}
            onKeyDown={(e) => {
              const action = editorShortcut(e.nativeEvent);
              if (action) {
                e.preventDefault();
                format(action);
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
              const href = link.url.trim();
              if (!resolveDocumentLink(href, props.docKey)) {
                props.onError('请输入网页、邮件、标题或工作区内的 Markdown 文档地址。');
                return;
              }
              insert(
                '[' +
                  cleanLabel(link.label || link.url) +
                  '](<' +
                  href.replace(/[<>\s]/g, (char) => encodeURIComponent(char)) +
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
