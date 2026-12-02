import type { ReactNode } from 'react';
import type { SceneId } from './scenes';
import './caret-glyph.css';

// Each miniature is drawn in a 20-unit square. A dark outline and a paper
// infill keep its silhouette intact over both the artwork and the text.
const miniatures: Record<SceneId, ReactNode> = {
  'moye-classic': (
    <>
      <path d="m6.4 13.8 7.4-11.3 2.5 1.6-7.5 11.2z" />
      <path className="caret-solid" d="M6.5 12.7c-3 .2-1.5 3.7-4.4 5.6 4.5.1 7.1-1.9 6.7-4.2z" />
      <circle className="caret-detail caret-ink" cx="4" cy="17.5" r="1.4" />
    </>
  ),
  'reading-room': (
    <>
      <path d="M7 6.7c0-5.4 6-5.4 6 0m-7.8.6h9.6l-1.3 9.1H6.5zM5.2 17.5h9.4" />
      <path
        className="caret-detail caret-flame"
        d="M10 14.9c-3 .1-2.2-2.6.4-6.1.1 2.3 3.4 5.8-.4 6.1z"
      />
    </>
  ),
  letterpress: (
    <>
      <path d="M4.2 7.5V4h3.6m5.1 0h3.3v3.5m0 5.5v3.5h-3.3m-5.1 0H4.2V13" />
      <path className="caret-detail caret-register" d="M6.4 10h7.4M10 6.3v7.4" />
    </>
  ),
  'green-terminal': (
    <>
      <path d="M2.2 4.7h15.6v10.5H2.2zM7 17h6" />
      <path className="caret-detail caret-scope" d="M4.1 10.9h2.8l1.7-4.1 2.2 5.7 1.8-3.5h3.2" />
    </>
  ),
  'piano-noir': (
    <>
      <path d="M3.5 16.4h13m-10-1.7 2-11h3l2 11z" />
      <g className="caret-detail caret-pendulum">
        <path d="m10 14.4 4.1-10.6" />
        <path className="caret-solid" d="m11.1 7.1 2.4.9-.7 1.8-2.4-.9z" />
      </g>
    </>
  ),
  'bocchi-live': (
    <>
      <path d="m9.8 10.8 5.3-6.7-.2-1.4L18 1.5l.3 3-1.6.8-5.1 7c1.4 2.2 1.1 4-1.1 5.4-2.5 1.7-6.5.7-7.8-2-1-2.5.2-4.9 2.4-5.4 1.8-.4 1.7-1.1 2.1-2.6.9-.2 2 .7 2.6 3.1z" />
      <path d="m4.8 14.8 3.6 2m6.8-12 1.3 1.1" />
      <path className="caret-guitar-string" d="M6.5 15.6Q11.2 10.2 16.2 4" />
    </>
  ),
  'eva-twilight': (
    <>
      <path d="M2.8 8V3.6H7m6 0h4.2V8m0 4.1v4.4H13m-6 0H2.8v-4.4" />
      <path className="caret-detail caret-lock" d="m10 6.1 3.9 3.9-3.9 3.9L6.1 10z" />
    </>
  ),
  'chiikawa-picnic': (
    <>
      <path d="M8.1 17.4c1-3.4 1.5-5.4 1-8m.1 5.7c2.6-3.4 4.7-3.3 5.8-3.4-1.5 2.4-3.3 3.6-5.8 3.4z" />
      <path
        className="caret-detail caret-blossom"
        d="M8.7 4.8C6.5.3 3.6 3.1 5.8 6 1 5.5 2.5 10 6 9c-1.5 4.2 3.2 3.8 3.9.6 2.9 3.1 5.4-.4 2-2.1 4.5-2 1.3-5.5-1.5-2.8z"
      />
    </>
  ),
  'star-post': (
    <>
      <path d="M2.5 7.5h13v9h-13zm.7.6 5.8 4.2 5.8-4.2" />
      <path
        className="caret-detail caret-glint"
        d="m14.8 1 .7 2.5 2.4.8-2.4.7-.7 2.6-.8-2.6-2.4-.7 2.4-.8z"
      />
    </>
  ),
  'melon-soda': (
    <>
      <path d="m3.5 8.5 1.8 8.6h6.5l1.9-8.6zm3.4.2L9 3l3-1" />
      <g className="caret-detail caret-bubbles">
        <circle cx="14.8" cy="6.8" r="1.3" />
        <circle cx="16.5" cy="3.1" r=".75" />
      </g>
    </>
  ),
  'genshin-windrise': (
    <>
      <path d="m8.5 8.4-2 9h6.2l-2.2-9z" />
      <path
        className="caret-detail caret-windmill"
        d="M9.6 8.2 5 4.6l-.8-2 5.4 2.9zm0 0 3.7-4.6 2-.7-2.9 5.3zm0 0 4.6 3.7.7 2-5.3-2.9zm0 0-3.7 4.6-2 .7 2.9-5.3z"
      />
    </>
  ),
  'astral-express': (
    <>
      <path d="M3 14.9h12.2l2.1-2-1.4-4.1H4.7zM3 17h13m-5.7-7.8-.5 2.4h4.6l-.8-2.4" />
      <path className="caret-detail caret-comet" d="m3.4 6.1 6.5-3.3m-.4 1.1 2.4-1.2" />
    </>
  ),
  'honkai-valkyrie': (
    <>
      <path d="m3 16 5.2-8.5 2.4-.8-2.3 6.8z" />
      <path
        className="caret-detail caret-wing"
        d="m7.6 12.3 3.1-7.1L18 2.4l-3.2 5.3-3.6 1.7 4.2-.8-2 2.2z"
      />
    </>
  ),
  'kirby-dreamland': (
    <>
      <path d="M3.4 16.3c0-2.5 2.1-3.8 4-2.5 1.6-3.7 5-2.9 6.1.3 2-.9 3.2.3 3.1 2.2z" />
      <path
        className="caret-detail caret-hop"
        d="m10 2.4 1.5 2.7 3 .6-2.2 2.2.2 3-2.6-1.4L7 11l.4-3.1-2.2-2 3-.6z"
      />
    </>
  ),
  'pumpkin-farm': (
    <>
      <path d="M4 11h2V9h8v2h2v4h-2v2H6v-2H4zm4.3-.6v4.7m3.5-4.7v4.7" />
      <path className="caret-detail caret-sprout" d="M9 8V4H6V2h4v3h2V3h4v3h-3v2z" />
    </>
  ),
  'tuscan-evening': (
    <>
      <path d="M2.8 16.8q5.4-3 14.4-.7" />
      <path
        className="caret-detail caret-cypress"
        d="M10.2 2c-1 2.3-4.1 8.3-2.8 10.5.5.9 1.2 1.3 2.3 1.5v2l1-.2v-1.9c1.4-.5 2.3-1.5 2.2-3.3 0-2.8-1.4-6.7-2.7-8.6z"
      />
    </>
  ),
  'misty-li-river': (
    <>
      <path d="M1.7 15.8q3.4-1.1 6.6 0t6.6 0" />
      <g className="caret-detail caret-raft">
        <path d="M2.8 12.2h14l-3 2H5.4zM10.7 11.6V3.2l-5 7.9z" />
      </g>
    </>
  ),
  'cedar-rain': (
    <>
      <path d="m2.4 12.9 11-9.5M6 9.9l-.8-4.8m3.5 2.5-.4-4.2m3.2 2.1.4-3.6m-7.5 9.7 5.6.5m-2.8-2.5 5.4-.3" />
      <path
        className="caret-detail caret-drop"
        d="M14.2 10.8c-.2 2.1-2.7 3.7-2 5.1.7 1.5 3 1.3 3.4-.2.3-1.1-.6-3.1-1.4-4.9z"
      />
    </>
  ),
  'arctic-aurora': (
    <>
      <path d="m2 16 4.2-4.4 2.3 1.4 3.9-4.2 5.5 7.2z" />
      <path
        className="caret-detail caret-ribbon"
        d="M2.2 8.8Q6.4 1 10.4 4.9t7.4-2.1M2.8 10.3q3.4-5.5 7.7-3.4t6.9-2"
      />
    </>
  ),
  'dune-sunset': (
    <>
      <path d="M2 14.7q6-5.6 10-2.7t6.2 1.2M2.4 17q6.6-4.5 14.9-.7" />
      <circle className="caret-detail caret-sun" cx="12" cy="6.3" r="3.2" />
    </>
  ),
};

export function CaretGlyph({ scene }: { scene: SceneId }) {
  return (
    <svg className="skin-caret-glyph" data-caret-scene={scene} aria-hidden="true" focusable="false">
      <line className="caret-stem" x1="0" x2="0" y1="0" y2="100%" />
      <svg className="caret-miniature" x="-7" y="-9" width="15" height="15" viewBox="0 0 20 20">
        {miniatures[scene]}
      </svg>
    </svg>
  );
}
