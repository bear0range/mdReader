import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { builtInSkins } from './catalog';
import { scenes } from './scenes';
import { loadLibrary } from './client';
import type { Skin, SkinLibrary } from './types';
import './skins.css';
import './skin-details.css';
import './scenes.css';
import './scene-plates.css';
import './scene-motion.css';
import './scene-gallery.css';

const initialLibrary: SkinLibrary = { selected: 'moye-classic', motionEnabled: true, custom: [] };

type Appearance = {
  library: SkinLibrary;
  active: Skin;
  loading: boolean;
  loadError: string;
  refresh(): Promise<void>;
  adopt(library: SkinLibrary): void;
};
const Context = createContext<Appearance | null>(null);

// A binding can change line wrapping. Anchor the first visible block even when
// the gallery covers it. Binary search avoids walking a long manuscript.
function readingAnchor() {
  const canvas = document.querySelector<HTMLElement>('.canvas');
  if (!canvas || canvas.scrollTop < 1) return;
  const blocks = canvas.querySelector(
    '.md-source-lines, .moye-rich-host:not([hidden]) .ProseMirror',
  )?.children;
  if (!blocks?.length) return;
  const top = canvas.getBoundingClientRect().top;
  let lo = 0,
    hi = blocks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (blocks[mid].getBoundingClientRect().bottom < top) lo = mid + 1;
    else hi = mid;
  }
  const block = blocks[lo],
    offset = block.getBoundingClientRect().top;
  return () => {
    if (block.isConnected) canvas.scrollTop += block.getBoundingClientRect().top - offset;
  };
}

export function sceneArtwork(skin: Skin) {
  return skin.scene && skin.scene === skin.id ? '/skins/scenes/' + skin.scene + '.webp' : skin.art;
}

export function useAppearance() {
  const state = useContext(Context);
  if (!state) throw Error('皮肤库尚未初始化。');
  return state;
}

export function SkinProvider({ children }: { children: ReactNode }) {
  const [library, setLibrary] = useState(initialLibrary);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const generation = useRef(0);
  const restoreReading = useRef<ReturnType<typeof readingAnchor>>(undefined);

  const adopt = useCallback((updated: SkinLibrary) => {
    generation.current++;
    if (document.documentElement.dataset.skin !== updated.selected)
      restoreReading.current = readingAnchor();
    setLibrary(updated);
    setLoadError('');
    setLoading(false);
  }, []);

  const refresh = useCallback(async () => {
    const attempt = ++generation.current;
    try {
      const result = await loadLibrary();
      if (attempt === generation.current) adopt(result);
    } catch (error) {
      if (attempt === generation.current) {
        setLoadError(error instanceof Error ? error.message : '未能读取皮肤库。');
        setLoading(false);
      }
    }
  }, [adopt]);

  useEffect(() => {
    void refresh();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      generation.current++;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [refresh]);

  const active =
    library.custom.find((s) => s.id === library.selected) ??
    builtInSkins.find((s) => s.id === library.selected) ??
    builtInSkins[0];

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.skin = active.id;
    root.dataset.skinFont = active.font;
    root.dataset.skinArt = active.art ? 'true' : 'false';
    const controls = active.details?.controls;
    const page = active.details?.page;
    const attributes = {
      scene: active.scene ?? '',
      binding: active.scene ? scenes[active.scene].binding : '',
      skinShape: controls?.shape ?? 'soft',
      skinPress: controls?.press ?? 'none',
      skinHeading: page?.heading ?? 'plain',
      skinQuote: page?.quote ?? 'bar',
      skinTexture: page?.texture ?? 'plain',
      skinCaret: page?.caret ?? 'accent',
      skinSelection: page?.selection ?? 'accent',
    };
    Object.assign(root.dataset, attributes);
    if (!active.scene) {
      delete root.dataset.scene;
      delete root.dataset.binding;
    }
    const scheme = () => {
      const dark = root.dataset.theme === 'dark';
      const colors = dark ? active.colors.dark : active.colors.light;
      for (const [name, color] of Object.entries(colors)) {
        root.style.setProperty('--skin-' + name, color);
      }
    };
    scheme();
    // The workbench already applies light, dark and OS scheme changes here.
    const observer = new MutationObserver(scheme);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    const painting = sceneArtwork(active);
    if (painting) root.style.setProperty('--scene-art', 'url(' + JSON.stringify(painting) + ')');
    if (active.art) root.style.setProperty('--skin-art', 'url(' + JSON.stringify(active.art) + ')');
    else root.style.removeProperty('--skin-art');
    restoreReading.current?.();
    restoreReading.current = undefined;
    return () => {
      observer.disconnect();
      for (const key of Object.keys(active.colors.light))
        root.style.removeProperty('--skin-' + key);
      root.style.removeProperty('--skin-art');
      root.style.removeProperty('--scene-art');
      delete root.dataset.skin;
      delete root.dataset.skinFont;
      delete root.dataset.skinArt;
      for (const key of Object.keys(attributes)) delete root.dataset[key];
    };
  }, [active]);

  useLayoutEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => {
      const animate = library.motionEnabled && !reduced.matches && !document.hidden;
      document.documentElement.dataset.skinAnimate = String(animate);
      document.documentElement.dataset.skinMotion = animate ? active.motion : 'none';
    };
    apply();
    reduced.addEventListener('change', apply);
    document.addEventListener('visibilitychange', apply);
    return () => {
      reduced.removeEventListener('change', apply);
      document.removeEventListener('visibilitychange', apply);
      delete document.documentElement.dataset.skinAnimate;
      delete document.documentElement.dataset.skinMotion;
    };
  }, [active.motion, library.motionEnabled]);

  return (
    <Context.Provider value={{ library, active, loading, loadError, refresh, adopt }}>
      {children}
    </Context.Provider>
  );
}

/** A fixed illustration in the paper's lower margin; it never joins the document or its export. */
export function SkinBackdrop() {
  const { active } = useAppearance();
  if (active.scene) return null;
  return (
    <div className="skin-backdrop" aria-hidden="true">
      <div className="skin-watermark" />
      <div className="skin-motes">
        {Array.from({ length: 7 }, (_, i) => (
          <i key={i} />
        ))}
      </div>
    </div>
  );
}
