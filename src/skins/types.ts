import type { SceneId } from './scenes';

export interface Palette {
  paper: string;
  side: string;
  ink: string;
  muted: string;
  accent: string;
  decoration: string;
}

export type SkinTool =
  | 'bold'
  | 'italic'
  | 'quote'
  | 'bullet'
  | 'ordered'
  | 'code'
  | 'table'
  | 'undo'
  | 'redo';
export interface SkinDetails {
  controls?: {
    shape?: 'square' | 'soft' | 'pill';
    press?: 'none' | 'lift' | 'sink' | 'ring' | 'spring';
    typing?: 'none' | 'ink' | 'spark' | 'pixel' | 'petal';
    tools?: Partial<Record<SkinTool, { label: string; tone: 'accent' | 'decoration' | 'ink' }>>;
  };
  page?: {
    heading?: 'plain' | 'rule' | 'underline';
    quote?: 'bar' | 'frame' | 'tint';
    texture?: 'plain' | 'grain' | 'grid' | 'ruled';
    caret?: 'accent' | 'decoration';
    selection?: 'accent' | 'decoration';
  };
}

export interface Skin {
  schemaVersion: 1;
  id: string;
  name: string;
  author: string;
  category: '经典' | '二次元' | '游戏' | '风景' | '自定义';
  colors: { light: Palette; dark: Palette };
  font: 'sans' | 'serif' | 'mono';
  motion: 'none' | 'drift' | 'twinkle' | 'rain' | 'pulse';
  scene?: SceneId;
  art?: string;
  details?: SkinDetails;
}

export interface SkinLibrary {
  selected: string;
  motionEnabled: boolean;
  custom: Skin[];
}
