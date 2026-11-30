export const editorShortcuts = {
  bold: 'Mod+B',
  italic: 'Mod+I',
  strike: 'Mod+Shift+X',
  code: 'Mod+`',
  bullet: 'Mod+Shift+8',
  ordered: 'Mod+Shift+7',
  quote: 'Mod+Shift+9',
  h1: 'Mod+Alt+1',
  h2: 'Mod+Alt+2',
  h3: 'Mod+Alt+3',
  table: 'Mod+Alt+T',
  link: 'Mod+Alt+K',
  undo: 'Mod+Z',
  redo: 'Mod+Shift+Z',
} as const;
export function editorShortcut(event: KeyboardEvent): keyof typeof editorShortcuts | undefined {
  if (event.isComposing || event.keyCode === 229 || event.getModifierState('AltGraph')) return;
  if (!(event.metaKey || event.ctrlKey)) return;
  const key = /^Digit[0-9]$/.test(event.code)
    ? event.code.slice(5)
    : /^Key[A-Z]$/.test(event.code)
      ? event.code.slice(3)
      : event.code === 'Backquote'
        ? '`'
        : event.key.toUpperCase();
  const chord = ['Mod', event.shiftKey && 'Shift', event.altKey && 'Alt', key]
    .filter(Boolean)
    .join('+');
  if (chord === 'Mod+Y') return 'redo';
  return (Object.keys(editorShortcuts) as (keyof typeof editorShortcuts)[]).find(
    (action) => editorShortcuts[action] === chord,
  );
}
