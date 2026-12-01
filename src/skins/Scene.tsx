import { ArrowUpRight, Palette } from 'lucide-react';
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

export function Frontispiece() {
  const { active } = useAppearance();
  if (!active.scene) return null;
  return (
    <figure key={active.id} className="scene-front" aria-label={active.name + '主题插画'}>
      <div className="scene-picture">
        <div className="scene-art" />
      </div>
      <figcaption>
        <Engraving scene={active.scene} />
        <span>{active.name}</span>
      </figcaption>
      <div className="scene-trim" aria-hidden="true" />
    </figure>
  );
}

export function SceneShelfButton({ open }: { open(): void }) {
  const { active } = useAppearance();
  if (!active.scene) return null;
  return (
    <button className="scene-shelf-button" onClick={open} aria-label="浏览视觉皮肤">
      <span className="scene-shelf-art">
        <Engraving scene={active.scene} />
      </span>
      <span className="scene-shelf-label">
        <Palette size={15} />
        皮肤馆
        <ArrowUpRight size={15} />
      </span>
    </button>
  );
}
