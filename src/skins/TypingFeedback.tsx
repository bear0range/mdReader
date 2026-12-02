import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { editorShortcut } from '../editor/shortcuts';
import { useAppearance } from './appearance';
import { InsertionCaret } from './InsertionCaret';
import { caretRect, editorAt } from './caretGeometry';
import './typing.css';

export default function TypingFeedback() {
  const { active, library } = useAppearance();
  const typing = active.details?.controls?.typing ?? 'none';
  const press = active.details?.controls?.press ?? 'none';
  const layer = useRef<HTMLSpanElement>(null);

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
  return (
    <>
      {active.scene && <InsertionCaret scene={active.scene} />}
      {createPortal(
        <span ref={layer} className="skin-typing-layer" aria-hidden="true" />,
        document.body,
      )}
    </>
  );
}
