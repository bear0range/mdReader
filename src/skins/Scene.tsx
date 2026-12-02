import { ArrowUpRight, Palette } from 'lucide-react';
import { useEffect, type CSSProperties } from 'react';
import { useAppearance } from './appearance';
import { scenes, type SceneId } from './scenes';

export function Engraving({ scene }: { scene: SceneId }) {
  const { outline, detail } = scenes[scene];
  return (
    <svg
      className="scene-engraving"
      viewBox="0 0 160 76"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={outline} />
      <path className="scene-moving" d={detail} />
    </svg>
  );
}

// File selection moves the file glyph. Toolbar feedback moves only its tool.
const gestures = {
  scroll: { file: 'translateX(3px) rotate(-8deg)', tool: 'scale(.86,1.12)' },
  folio: { file: 'perspective(90px) rotateY(-48deg)', tool: 'rotate(-9deg)' },
  press: { file: 'scale(.76,1.08)', tool: 'translateY(2px) scale(.88)' },
  console: { file: 'translateX(4px) skewX(-13deg)', tool: 'scaleX(.65)' },
  stage: { file: 'rotate(-18deg) translateY(-2px)', tool: 'scaleY(.62) scaleX(1.18)' },
  postcard: { file: 'translateY(-3px) rotate(8deg)', tool: 'rotate(15deg)' },
  portal: { file: 'perspective(100px) rotateX(35deg)', tool: 'scale(1.23)' },
  landscape: { file: 'translate(2px,-3px) rotate(7deg)', tool: 'translateY(-2px) scale(1.1)' },
};

export function chromeArtwork(scene: SceneId) {
  return {
    '--ribbon-art': `url("/skins/chrome/${scene}-band.svg")`,
    '--cabinet-art': `url("/skins/chrome/${scene}-side.svg")`,
  } as CSSProperties;
}

export function SceneGestures() {
  const { active } = useAppearance();
  useEffect(() => {
    if (!active.scene) return;
    const feedback = gestures[scenes[active.scene].binding];
    const root = document.documentElement;
    let last: Animation | undefined;
    function strike(event: MouseEvent) {
      if (root.dataset.skinAnimate !== 'true' || !(event.target instanceof Element)) return;
      const button = event.target.closest<HTMLButtonElement>(
        '.file-hit, .icon-button, .style-picker',
      );
      if (!button || button.disabled || button.closest('[aria-modal="true"]')) return;
      const glyph = button.querySelector('svg:last-of-type');
      if (!glyph) return;
      const file = button.classList.contains('file-hit');
      const gesture = file ? feedback.file : feedback.tool;
      last?.cancel();
      last = glyph.animate(
        [{ transform: 'none' }, { transform: gesture, offset: 0.32 }, { transform: 'none' }],
        { duration: file ? 380 : 265, easing: 'cubic-bezier(.22,.66,.32,1)' },
      );
    }
    document.addEventListener('click', strike, true);
    return () => {
      document.removeEventListener('click', strike, true);
      last?.cancel();
    };
  }, [active.scene]);
  return null;
}

export function ScenePainting() {
  const { active } = useAppearance();
  if (!active.scene) return null;
  return <div key={active.id} className="scene-paint" aria-hidden="true" />;
}

export function SceneShelfButton({ open }: { open(): void }) {
  const { active } = useAppearance();
  if (!active.scene) return null;
  return (
    <button className="scene-shelf-button" onClick={open} aria-label="浏览视觉皮肤">
      <span className="scene-shelf-art">
        <Engraving scene={active.scene} />
        <strong>{active.name}</strong>
      </span>
      <span className="scene-shelf-label">
        <Palette size={15} />
        皮肤馆
        <ArrowUpRight size={15} />
      </span>
    </button>
  );
}
