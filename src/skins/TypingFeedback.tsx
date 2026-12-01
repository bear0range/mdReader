import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { editorShortcut } from '../editor/shortcuts';
import { useAppearance } from './appearance';
import './typing.css';

function editorAt(target: EventTarget | null) {
  if (!(target instanceof Element)) return null;
  const editor = target.closest<HTMLElement>(
    '.moye-editor[contenteditable="true"], textarea.moye-source',
  );
  if (!editor?.closest('.canvas') || editor.closest('[inert]')) return null;
  return editor;
}

function caretRect(editor: HTMLElement) {
  if (editor instanceof HTMLTextAreaElement) {
    if (editor.selectionStart !== editor.selectionEnd) return;
    // The source editor already mirrors the textarea's font, wrapping and active row.
    const text = editor.parentElement?.querySelector('.md-source-active')?.firstChild;
    if (!(text instanceof Text)) return;
    const end = editor.selectionEnd;
    const start = end ? editor.value.lastIndexOf('\n', end - 1) + 1 : 0;
    if (end - start > text.length) return;
    const range = document.createRange();
    range.setStart(text, end - start);
    range.collapse(true);
    return range.getBoundingClientRect();
  }
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed || !editor.contains(selection.focusNode))
    return;
  return selection.getRangeAt(0).getBoundingClientRect();
}

export default function TypingFeedback() {
  const { active, library } = useAppearance();
  const typing = active.details?.controls?.typing ?? 'none';
  const press = active.details?.controls?.press ?? 'none';
  const layer = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (active.scene !== 'bocchi-live' || !library.motionEnabled) return;
    const cursor = document.createElement('i');
    cursor.className = 'guitar-pointer';
    cursor.setAttribute('aria-hidden', 'true');
    let frame = 0;
    let x = 0,
      y = 0;
    let strings: Animation | undefined;
    function hide() {
      cancelAnimationFrame(frame);
      frame = 0;
      strings?.cancel();
      cursor.remove();
    }
    function move(event: PointerEvent) {
      if (
        event.pointerType !== 'mouse' ||
        document.documentElement.dataset.skinAnimate !== 'true' ||
        !(event.target instanceof Element) ||
        !event.target.closest('.moye-editor, textarea.moye-source') ||
        event.target.closest('a, button, [contenteditable="false"]')
      )
        return hide();
      x = event.clientX - 2;
      y = event.clientY - 15;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!cursor.isConnected) document.body.append(cursor);
        cursor.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
        if (strings?.playState !== 'running') {
          strings = cursor.animate(
            [
              { transform: 'rotate(-51deg) scaleY(1)' },
              { transform: 'rotate(-51deg) scaleY(2.8)' },
            ],
            { duration: 65, iterations: 4, direction: 'alternate', pseudoElement: '::after' },
          );
        }
      });
    }
    document.addEventListener('pointermove', move, { passive: true });
    document.documentElement.addEventListener('pointerleave', hide);
    document.addEventListener('keydown', hide);
    window.addEventListener('blur', hide);
    return () => {
      document.removeEventListener('pointermove', move);
      document.documentElement.removeEventListener('pointerleave', hide);
      document.removeEventListener('keydown', hide);
      window.removeEventListener('blur', hide);
      hide();
    };
  }, [active.scene, library.motionEnabled]);

  useEffect(() => {
    const host = layer.current;
    if (!host || !library.motionEnabled || (typing === 'none' && press === 'none')) return;
    const root = document.documentElement;
    const enabled = () =>
      root.dataset.skinAnimate === 'true' &&
      !document.querySelector('[aria-modal="true"], dialog[open]');
    let drawFrame = 0,
      shortcutFrame = 0,
      removeEffect = 0,
      releaseButton = 0;
    let lastDraw = -Infinity;
    let composing: HTMLElement | null = null;
    let pressed: HTMLButtonElement | null = null;

    function draw(editor: HTMLElement) {
      if (typing === 'none' || !enabled() || drawFrame || performance.now() - lastDraw < 90) return;
      // Measure after ProseMirror/React has installed the new caret and source mirror.
      drawFrame = requestAnimationFrame(() => {
        drawFrame = 0;
        if (!enabled() || !editor.contains(document.activeElement)) return;
        const rect = caretRect(editor);
        const viewport = editor.closest('.canvas')?.getBoundingClientRect();
        if (
          !rect?.height ||
          !viewport ||
          rect.top < viewport.top ||
          rect.top >= viewport.bottom ||
          rect.left < viewport.left ||
          rect.left >= viewport.right
        )
          return;
        const particle = document.createElement('i');
        particle.className = 'skin-typing-fx';
        particle.dataset.effect = typing;
        particle.style.left = rect.left + 'px';
        particle.style.top = rect.top + 'px';
        host!.replaceChildren(particle);
        lastDraw = performance.now();
        clearTimeout(removeEffect);
        removeEffect = window.setTimeout(() => particle.remove(), 390);
      });
    }

    function input(event: Event) {
      if (
        !(event instanceof InputEvent) ||
        event.isComposing ||
        composing ||
        event.inputType !== 'insertText' ||
        !event.data
      )
        return;
      const editor = editorAt(event.target);
      if (editor) draw(editor);
    }
    function compositionStart(event: CompositionEvent) {
      composing = editorAt(event.target);
    }
    function compositionEnd(event: CompositionEvent) {
      const editor = editorAt(event.target);
      composing = null;
      if (editor && event.data) draw(editor);
    }
    function clearPressed() {
      if (pressed) delete pressed.dataset.skinKeydown;
      pressed = null;
    }
    function keydown(event: KeyboardEvent) {
      if (press === 'none' || !enabled() || !editorAt(event.target)) return;
      const action = editorShortcut(event);
      if (!action) return;
      const button = document.querySelector<HTMLButtonElement>(
        '.format-bar button[data-skin-tool="' + action + '"]:not(:disabled)',
      );
      if (!button) return;
      cancelAnimationFrame(shortcutFrame);
      shortcutFrame = requestAnimationFrame(() => {
        // The editor marks handled shortcuts with preventDefault. Capture the enabled state
        // before the command, since an undo can consume the final undo record.
        if (!event.defaultPrevented || !button.isConnected || !enabled()) return;
        clearTimeout(releaseButton);
        clearPressed();
        pressed = button;
        button.dataset.skinKeydown = 'true';
        releaseButton = window.setTimeout(clearPressed, 170);
      });
    }
    document.addEventListener('input', input, true);
    document.addEventListener('compositionstart', compositionStart, true);
    document.addEventListener('compositionend', compositionEnd, true);
    document.addEventListener('keydown', keydown, true);
    return () => {
      document.removeEventListener('input', input, true);
      document.removeEventListener('compositionstart', compositionStart, true);
      document.removeEventListener('compositionend', compositionEnd, true);
      document.removeEventListener('keydown', keydown, true);
      cancelAnimationFrame(drawFrame);
      cancelAnimationFrame(shortcutFrame);
      clearTimeout(removeEffect);
      clearTimeout(releaseButton);
      clearPressed();
      host.replaceChildren();
    };
  }, [typing, press, library.motionEnabled]);

  // Keep effects outside contenteditable, its mutation observer, and the export subtree.
  return createPortal(
    <span ref={layer} className="skin-typing-layer" aria-hidden="true" />,
    document.body,
  );
}
