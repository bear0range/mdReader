import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  MoreHorizontal,
  PanelLeftClose,
  RefreshCw,
  Search,
  Settings,
  X,
} from 'lucide-react';
import type { Entry, Workspace } from './api';
import { SceneShelfButton } from '../skins/Scene';
import { Brand, IconButton, Popover, shortcutHint, shortcutText } from './Controls';
export type FileAction = (type: 'file' | 'folder' | 'rename' | 'delete', path?: string) => void;
type Props = {
  space: Workspace | null;
  active: string;
  open: (p: string) => void;
  onAction: FileAction;
  switcher: () => void;
  settings: () => void;
  skins: () => void;
  onClose: () => void;
  refresh: () => void;
  show: boolean;
  searchRef: React.RefObject<HTMLInputElement | null>;
};
export function Sidebar({
  space,
  active,
  open,
  onAction,
  switcher,
  settings,
  skins,
  onClose,
  refresh,
  show,
  searchRef,
}: Props) {
  const [query, setQuery] = useState(''),
    [folded, setFolded] = useState<Set<string>>(new Set()),
    [menu, setMenu] = useState('');
  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    function filter(nodes: Entry[]): Entry[] {
      return nodes.flatMap((node) => {
        if (node.name.toLocaleLowerCase().includes(q)) return [node];
        if (node.type === 'folder') {
          const children = filter(node.children ?? []);
          if (children.length) return [{ ...node, children }];
        }
        return [];
      });
    }
    return q ? filter(space?.tree ?? []) : (space?.tree ?? []);
  }, [query, space?.tree]);
  function toggle(path: string) {
    setFolded((before) => {
      const next = new Set(before);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }
  const action = (type: Parameters<FileAction>[0], path: string) => {
    setMenu('');
    onAction(type, path);
  };
  function rows(nodes: Entry[], depth = 0): React.ReactNode {
    return nodes.map((n) => {
      const folder = n.type === 'folder',
        expanded = !folded.has(n.path) || !!query;
      return (
        <li key={n.path}>
          <div
            className={'file-row ' + (active === n.path ? 'current' : '')}
            style={{ paddingLeft: 6 + depth * 14 }}
          >
            <button
              className="file-hit"
              onClick={() => (folder ? toggle(n.path) : open(n.path))}
              title={n.path}
              aria-current={active === n.path ? 'page' : undefined}
              aria-expanded={folder ? expanded : undefined}
            >
              {folder ? (
                expanded ? (
                  <ChevronDown className="twisty" />
                ) : (
                  <ChevronRight className="twisty" />
                )
              ) : (
                <span className="file-spacer" />
              )}
              {folder ? expanded ? <FolderOpen /> : <Folder /> : <FileText />}
              <span>{n.name}</span>
            </button>
            <span className="file-options">
              <IconButton
                label={n.name + ' 的操作'}
                className={menu === n.path ? 'shown' : ''}
                onClick={() => setMenu(menu === n.path ? '' : n.path)}
              >
                <MoreHorizontal />
              </IconButton>
              {menu === n.path && (
                <Popover close={() => setMenu('')} className="tree-pop">
                  {folder && (
                    <>
                      <button onClick={() => action('file', n.path)}>新建文档</button>
                      <button onClick={() => action('folder', n.path)}>新建文件夹</button>
                    </>
                  )}
                  <button onClick={() => action('rename', n.path)}>重命名或移动</button>
                  <button className="danger-text" onClick={() => action('delete', n.path)}>
                    删除
                  </button>
                </Popover>
              )}
            </span>
          </div>
          {folder && expanded && <ul>{rows(n.children ?? [], depth + 1)}</ul>}
        </li>
      );
    });
  }
  return (
    <aside className={'sidebar ' + (show ? 'visible' : '')} aria-label="工作区">
      <header className="brand-row">
        <Brand />
        <IconButton label="收起文件栏" onClick={onClose}>
          <PanelLeftClose />
        </IconButton>
      </header>
      <div className="sidebar-controls">
        <button className="workspace-switch" onClick={switcher}>
          <span className="workspace-glyph">
            <FolderOpen />
          </span>
          <span>
            <small>本地工作区</small>
            <b title={space?.root}>{space?.name ?? '载入中…'}</b>
          </span>
          <ChevronsUpDown />
        </button>
        <label className="file-search">
          <Search />
          <input
            aria-label="搜索文件"
            {...shortcutHint('搜索文件', 'Mod+K')}
            placeholder="搜索文件"
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query ? (
            <IconButton label="清除搜索" onClick={() => setQuery('')}>
              <X />
            </IconButton>
          ) : (
            <kbd>{shortcutText('Mod+K')}</kbd>
          )}
        </label>
      </div>
      <div className="tree-heading">
        <span>文件</span>
        <div>
          <IconButton label="刷新文件树" onClick={refresh}>
            <RefreshCw />
          </IconButton>
          <IconButton label="新建文件夹" onClick={() => onAction('folder')}>
            <FolderPlus />
          </IconButton>
          <IconButton label="新建文档" shortcut="Mod+N" onClick={() => onAction('file')}>
            <FilePlus2 />
          </IconButton>
        </div>
      </div>
      <nav className="tree" aria-label="工作区文件">
        <ul>{rows(filtered)}</ul>
        {!filtered.length && space && (
          <p className="tiny-note">{query ? '没有匹配的文件' : '这里还没有 Markdown 文件。'}</p>
        )}
      </nav>
      <SceneShelfButton open={skins} />
      <div className="sidebar-foot">
        <button className="settings-btn" onClick={settings}>
          <Settings />
          设置
        </button>
        <span title={space?.root}>
          <HardDrive />
          本地
        </span>
      </div>
    </aside>
  );
}
