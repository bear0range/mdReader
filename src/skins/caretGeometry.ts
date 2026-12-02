export function editorAt(target: EventTarget | null) {
  if (!(target instanceof Element)) return null;
  const editor = target.closest<HTMLElement>(
    '.moye-editor[contenteditable="true"], textarea.moye-source:not([readonly]):not(:disabled)',
  );
  return editor?.closest('.canvas') && !editor.closest('[inert], [hidden]') ? editor : null;
}

export function caretRect(editor: HTMLElement) {
  if (editor instanceof HTMLTextAreaElement) {
    if (editor.selectionStart !== editor.selectionEnd) return;
    // The source mirror uses the textarea's exact text, line height, whitespace
    // and wrapping. The empty line contains a zero-width space for measurement.
    const text = editor.parentElement?.querySelector('.md-source-active')?.firstChild;
    if (!(text instanceof Text)) return;
    const end = editor.selectionEnd;
    const start = end ? editor.value.lastIndexOf('\n', end - 1) + 1 : 0;
    if (end - start > text.length) return;
    const range = document.createRange();
    range.setStart(text, end - start);
    range.collapse(true);
    const rect = range.getBoundingClientRect();
    return new DOMRect(rect.x - editor.scrollLeft, rect.y - editor.scrollTop, 0, rect.height);
  }
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed || !editor.contains(selection.focusNode))
    return;
  const range = selection.getRangeAt(0);
  const rect = range.getBoundingClientRect();
  if (rect.height) return rect;

  // Chromium gives an empty collapsed range at the start of an empty
  // ProseMirror paragraph. Its trailing BR supplies the text baseline.
  const container = range.startContainer;
  if (!(container instanceof Element)) return;
  const next = container.childNodes[range.startOffset];
  if (next instanceof HTMLBRElement) return next.getBoundingClientRect();
}
