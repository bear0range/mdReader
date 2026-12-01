import { request } from '../app/api';
import { builtInSkins } from './catalog';
import type { Skin, SkinLibrary } from './types';

export const loadLibrary = () => request<SkinLibrary>('skins');
export const selectSkin = (selected: string) =>
  request<SkinLibrary>('skins', { method: 'PATCH', body: { selected } });
export const setMotion = (motionEnabled: boolean) =>
  request<SkinLibrary>('skins', { method: 'PATCH', body: { motionEnabled } });
export async function importSkin(skin: unknown) {
  if (skin && typeof skin === 'object' && 'art' in skin && typeof skin.art === 'string') {
    if (!/^data:image\/(png|jpeg|webp);base64,/i.test(skin.art) || skin.art.length > 1400000)
      throw new Error('请使用不超过 1 MiB 的内嵌 PNG、JPEG 或 WebP 封面。');
    const image = new Image();
    image.src = skin.art;
    try {
      await image.decode();
    } catch {
      throw new Error('封面图像无法解码，请替换后重新导入。');
    }
  }
  return request<SkinLibrary>('skins', { method: 'POST', body: skin });
}
export const removeSkin = (id: string) =>
  request<SkinLibrary>('skins', { method: 'DELETE', body: { id } });

function embedImage(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('读取封面失败，请重新导出。'));
    reader.readAsDataURL(blob);
  });
}

export async function downloadSkin(skin: Skin) {
  const builtIn = builtInSkins.find((item) => item.id === skin.id);
  const portable = { ...skin };
  if (builtIn) {
    portable.id = 'copy-' + builtIn.id;
    if (builtIn.art) {
      const response = await fetch(builtIn.art, { mode: 'same-origin' });
      if (!response.ok) throw new Error('无法读取内置封面，请重新导出。');
      portable.art = await embedImage(await response.blob());
    }
  }
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(portable, null, 2) + '\n'], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = portable.id + '.moye-skin.json';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
