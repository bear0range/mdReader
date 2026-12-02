import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { CaretGlyph } from './CaretGlyph';
import { caretRect, editorAt } from './caretGeometry';
import type { SceneId } from './scenes';

export function InsertionCaret({ scene }: { scene: SceneId }) {
  const caret = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const marker = caret.current!;
    const clip = marker.parentElement!;
    const forcedColors = window.matchMedia('(forced-colors: active)');
    const events = new AbortController();
    const capture = { capture: true, passive: true, signal: events.signal };
    let current: HTMLElement | null = null;
    let composing: HTMLElement | null = null;
    let frame = 0;
    const resize = new ResizeObserver(schedule);

    function hide() {
      marker.hidden = true;
      if (current) delete current.dataset.sceneCaret;
    }
    function paint() {
      frame = 0;
      const editor = editorAt(document.activeElement);
      if (current !== editor) {
        hide();
        resize.disconnect();
        current = editor;
        if (editor) {
          resize.observe(editor);
          resize.observe(editor.closest('.canvas')!);
        }
      }
      if (
        !editor ||
        document.activeElement !== editor ||
        !document.hasFocus() ||
        document.hidden ||
        forcedColors.matches ||
        composing === editor
      )
        return hide();
      const rect = caretRect(editor);
      if (!rect?.height) return hide();
      const bounds = editor.closest('.canvas')!.getBoundingClientRect();
      if (
        rect.top >= bounds.bottom ||
        rect.bottom <= bounds.top ||
        rect.left < bounds.left ||
        rect.left > bounds.right
      )
        return hide();
      // An overlaid file pane or menu can cover the focused editor without
      // moving focus. Keep the decoration under that surface as well.
      const hit = document.elementFromPoint(
        rect.left,
        Math.max(bounds.top, rect.top + rect.height / 2),
      );
      if (!editor.contains(hit)) return hide();
      const right = innerWidth - bounds.right;
      const bottom = innerHeight - bounds.bottom;
      clip.style.clipPath = `inset(${bounds.top}px ${right}px ${bottom}px ${bounds.left}px)`;
      marker.style.transform = `translate3d(${rect.left}px,${rect.top}px,0)`;
      marker.style.height = rect.height + 'px';
      marker.hidden = false;
      if (!editor.dataset.sceneCaret) editor.dataset.sceneCaret = 'true';
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(paint);
    }
    for (const event of [
      'selectionchange',
      'select',
      'input',
      'focusin',
      'click',
      'keyup',
      'scroll',
      'load',
    ])
      document.addEventListener(event, schedule, capture);
    document.addEventListener(
      'focusout',
      () => {
        hide();
        composing = null;
        schedule();
      },
      capture,
    );
    document.addEventListener(
      'compositionstart',
      (event) => {
        composing = editorAt(event.target);
        if (composing) hide();
      },
      capture,
    );
    document.addEventListener(
      'compositionend',
      () => {
        composing = null;
        schedule();
      },
      capture,
    );
    document.addEventListener('visibilitychange', schedule, capture);
    window.addEventListener('resize', schedule, capture);
    window.addEventListener('focus', schedule, { signal: events.signal });
    window.addEventListener('blur', hide, { signal: events.signal });
    forcedColors.addEventListener('change', schedule, { signal: events.signal });
    schedule();
    return () => {
      events.abort();
      cancelAnimationFrame(frame);
      resize.disconnect();
      hide();
    };
  }, [scene]);

  return createPortal(
    <span className="scene-caret-clip" aria-hidden="true">
      <span className="scene-caret" ref={caret} data-scene={scene} hidden>
        <CaretGlyph scene={scene} />
      </span>
    </span>,
    document.body,
  );
}
