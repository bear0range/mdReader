import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Bold,
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  History,
  Italic,
  List,
  ListOrdered,
  LoaderCircle,
  Monitor,
  PanelLeftOpen,
  PanelRight,
  Palette,
  Quote,
  Redo2,
  Save,
  ScanLine,
  Sparkles,
  Sun,
  Moon,
  Table2,
  Undo2,
  X,
} from 'lucide-react';
import Editor, { type EditorFormatState } from './editor/Editor';
import { headingIndexForFragment } from './editor/markdown';
import { editorShortcuts } from './editor/shortcuts';
import {
  ActionDialog,
  IconButton,
  Modal,
  Popover,
  shortcutHint,
  shortcutText,
} from './app/Controls';
import { Outline, HistoryDialog } from './app/Inspector';
import { Sidebar } from './app/Sidebar';
import { directory, fileName, joinPath, readStored, request, storeValue } from './app/api';
import type { FileData } from './app/api';
import { useWorkspace } from './app/useWorkspace';
import { UpdateProvider } from './updates/UpdateProvider';
import UpdateNotice from './updates/UpdateNotice';
import { SkinProvider, SkinBackdrop, useAppearance } from './skins/appearance';
import { ScenePainting, SceneGestures, chromeArtwork } from './skins/Scene';
import type { SkinTool } from './skins/types';
import TypingFeedback from './skins/TypingFeedback';
import './app/workspace.css';

const Assistant = lazy(() => import('./assistant/Assistant'));
const Updates = lazy(() => import('./updates/Updates'));
const SkinGallery = lazy(() => import('./skins/SkinGallery'));
type Theme = 'light' | 'dark' | 'system';
type Dialog = {
  type:
    | 'file'
    | 'folder'
    | 'rename'
    | 'delete'
    | 'workspace'
    | 'settings'
    | 'skins'
    | 'history'
    | 'copy'
    | 'reload';
  path?: string;
  fromWorkspace?: boolean;
};
type EditorRef = React.ComponentRef<typeof Editor>;
const themeChoices = [
  { id: 'light' as const, name: '明亮', icon: Sun },
  { id: 'dark' as const, name: '深色', icon: Moon },
  { id: 'system' as const, name: '跟随系统', icon: Monitor },
];
const fmtActions = [
  { key: 'bold', title: '粗体', Icon: Bold },
  { key: 'italic', title: '斜体', Icon: Italic },
  { key: 'quote', title: '引用', Icon: Quote },
  { key: 'bullet', title: '无序列表', Icon: List },
  { key: 'ordered', title: '有序列表', Icon: ListOrdered },
  { key: 'code', title: '行内代码', Icon: Code2 },
  { key: 'table', title: '插入表格', Icon: Table2 },
] as const;

export default function App() {
  return (
    <UpdateProvider>
      <SkinProvider>
        <WorkspaceApp />
      </SkinProvider>
    </UpdateProvider>
  );
}

function WorkspaceApp() {
  const { active: skin } = useAppearance();
  function toolStyle(key: SkinTool, title: string) {
    const tool = skin.details?.controls?.tools?.[key];
    return {
      'data-skin-tool': key,
      'data-skin-tone': tool?.tone,
      title: tool ? title + ' · ' + tool.label : title,
    };
  }
  const [notice, setNotice] = useState('');
  const w = useWorkspace(setNotice),
    space = w.workspace,
    d = w.documents.find((doc) => doc.path === w.active);
  const [dialog, setDialog] = useState<Dialog | null>(null),
    [menu, setMenu] = useState('');
  const [headingLink, setHeadingLink] = useState<{ path: string; fragment: string } | null>(null);
  const [source, setSource] = useState<boolean>(() => readStored('source', false)),
    [focused, setFocused] = useState(false),
    [sidebar, setSidebar] = useState(() => innerWidth >= 820);
  const [panel, setPanel] = useState<'outline' | 'ai' | ''>(() =>
    innerWidth >= 1280 ? 'outline' : '',
  );
  const [theme, setTheme] = useState<Theme>(() => readStored('theme', 'system'));
  const [exporting, setExporting] = useState(false);
  const [selection, setSelection] = useState(''),
    [range, setRange] = useState<{ start: number; end: number } | null>(null);
  const [formatState, setFormatState] = useState<EditorFormatState>({
    bold: false,
    italic: false,
    listKind: null,
    canUndo: false,
    canRedo: false,
  });
  const editor = useRef<EditorRef>(null),
    search = useRef<HTMLInputElement>(null),
    tabs = useRef<HTMLDivElement>(null);
  const deferredText = useDeferredValue(d?.content ?? '');
  const chars = useMemo(() => Array.from(deferredText.replace(/\s/g, '')).length, [deferredText]);
  const toggleMenu = (name: string) => setMenu((prev) => (prev === name ? '' : name));
  const fail = (error: unknown) =>
    setNotice(error instanceof Error ? error.message : String(error));
  const run = (operation: Promise<unknown>) => {
    void operation.catch(fail);
  };
  useEffect(() => {
    storeValue('source', source);
  }, [source]);
  useEffect(() => {
    const listen = (e: Event) =>
      setNotice('工作台偏好未同步到本地服务：' + (e as CustomEvent<string>).detail);
    window.addEventListener('moye-preference-error', listen);
    return () => window.removeEventListener('moye-preference-error', listen);
  }, []);
  const select = (value: string) => {
    setSelection(value);
    setRange(value ? (editor.current?.getSelectionRange() ?? null) : null);
  };
  function showDialog(type: Dialog['type'], path = '') {
    setMenu('');
    setDialog({ type, path });
  }
  function focusMode() {
    setFocused((v) => !v);
    setMenu('');
  }
  useEffect(() => {
    const m = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      document.documentElement.dataset.theme =
        theme === 'system' ? (m.matches ? 'dark' : 'light') : theme;
    };
    apply();
    storeValue('theme', theme);
    m.addEventListener('change', apply);
    return () => m.removeEventListener('change', apply);
  }, [theme]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 9000);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    setSelection('');
    setRange(null);
    setMenu('');
  }, [w.active, space?.root]);
  useEffect(() => {
    const strip = tabs.current;
    if (!strip || !w.active) return;
    const reveal = () =>
      strip.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    reveal();
    const resize = new ResizeObserver(reveal);
    resize.observe(strip);
    return () => resize.disconnect();
  }, [w.active]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || document.querySelector('[aria-modal="true"]'))
        return;
      if (e.key === 'Escape') {
        setMenu('');
        if (focused) setFocused(false);
        else if (innerWidth < 820) {
          setSidebar(false);
          setPanel('');
        }
        return;
      }
      if ((!e.ctrlKey && !e.metaKey) || e.altKey || e.shiftKey) return;
      switch (e.key.toLowerCase()) {
        case 's':
          e.preventDefault();
          if (d) run(w.save(d.path));
          break;
        case 'k':
          e.preventDefault();
          setFocused(false);
          setSidebar(true);
          setTimeout(() => search.current?.focus(), 0);
          break;
        case 'n':
          e.preventDefault();
          showDialog('file');
          break;
        case 'e':
          e.preventDefault();
          setSource((v) => !v);
          break;
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [focused, d, w]);
  const closeDialog = () => setDialog(null);
  const open = (p: string) => {
    run(w.open(p));
    if (innerWidth < 820) setSidebar(false);
  };
  function openLinkedDocument(path: string, fragment: string) {
    run(
      w.open(path).then((opened) => {
        if (opened && fragment) setHeadingLink({ path, fragment });
      }),
    );
  }
  useEffect(() => {
    if (!headingLink) return;
    if (d?.path === headingLink.path) {
      const index = headingIndexForFragment(d.content, headingLink.fragment);
      if (index >= 0) editor.current?.scrollToHeading(index);
      else setNotice('文中未找到标题「' + headingLink.fragment + '」。');
    }
    setHeadingLink(null);
  }, [headingLink, d]);
  const format = (action: Parameters<NonNullable<EditorRef['format']>>[0]) => {
    editor.current?.format(action);
    setMenu('');
  };
  function pressedFormat(key: (typeof fmtActions)[number]['key']) {
    if (key === 'bold' || key === 'italic') return formatState[key];
    if (key === 'bullet' || key === 'ordered') return formatState.listKind === key;
    return undefined;
  }
  async function addImage(file: File) {
    if (!d || !space) throw new Error('请先打开文档。');
    if (file.size > 12 * 1024 * 1024) throw new Error('请选择小于 12 MB 的图片。');
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = () => reject(Error('读取图片失败'));
      reader.readAsDataURL(file);
    });
    const result = await request<{ url: string }>('asset', {
      method: 'POST',
      root: space.root,
      body: { path: d.path, name: file.name, data },
    });
    return result.url;
  }
  async function exportDoc(format: 'docx' | 'pdf' | 'html') {
    if (!d || !space) return;
    setMenu('');
    setExporting(true);
    try {
      const response = await fetch('/api/export?root=' + encodeURIComponent(space.root), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format,
          name: fileName(d.path),
          path: d.path,
          markdown: d.content,
          html: (await editor.current?.getHTML()) ?? '',
        }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw Error(data.error ?? '导出失败，请重试。');
      }
      const url = URL.createObjectURL(await response.blob()),
        a = document.createElement('a');
      a.href = url;
      a.download = fileName(d.path).replace(/\.(md|markdown)$/i, '') + '.' + format;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setNotice('已生成 ' + format.toUpperCase() + ' 文件');
    } finally {
      setExporting(false);
    }
  }
  const available = !!d && !d.draft;
  const statusText = d
    ? {
        saved: '已保存到本地',
        saving: '正在保存…',
        dirty: '等待保存',
        conflict: '磁盘版本冲突',
        error: '保存失败',
      }[d.status]
    : '';
  function openAI() {
    setFocused(false);
    setPanel((p) => (p === 'ai' ? '' : 'ai'));
    if (innerWidth < 820) setSidebar(false);
  }
  function formDialog() {
    if (!dialog) return null;
    const { type, path = '' } = dialog;
    if (type === 'skins')
      return (
        <Modal
          key="skins"
          title="皮肤馆"
          onClose={dialog?.fromWorkspace ? closeDialog : () => showDialog('settings')}
        >
          <Suspense fallback={<p role="status">正在打开皮肤库…</p>}>
            <SkinGallery />
          </Suspense>
        </Modal>
      );
    if (type === 'settings')
      return (
        <Modal key="settings" title="设置" onClose={closeDialog}>
          <section className="setting-section">
            <h3>外观</h3>
            <div className="theme-choices">
              {themeChoices.map((t) => (
                <button
                  key={t.id}
                  className={theme === t.id ? 'selected' : ''}
                  aria-pressed={theme === t.id}
                  onClick={() => setTheme(t.id)}
                >
                  <t.icon />
                  {t.name}
                  {theme === t.id && <Check size={13} />}
                </button>
              ))}
            </div>
            <button
              className="skin-entry"
              aria-label="打开皮肤库"
              onClick={() => showDialog('skins')}
            >
              <Palette size={17} aria-hidden="true" />
              <span>皮肤库</span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </section>
          <section className="setting-section">
            <h3>应用更新</h3>
            <Suspense fallback="读取更新设置…">
              <Updates focusOnOpen={path === 'updates'} />
            </Suspense>
          </section>
        </Modal>
      );
    if (!space) return null;
    if (type === 'workspace')
      return (
        <ActionDialog
          title="打开工作区"
          label="本地文件夹的完整路径"
          initial={space.root}
          options={space.recentRoots}
          onBrowse={async () =>
            (
              await request<{ root: string | null }>('workspace/choose', {
                method: 'POST',
                body: {},
              })
            ).root
          }
          note="工作区内的 Markdown 文件会显示在文件栏中。"
          submitText="打开文件夹"
          onSubmit={w.switchTo}
          onClose={closeDialog}
        />
      );
    if (type === 'history' && d)
      return (
        <HistoryDialog
          root={space.root}
          path={d.path}
          onClose={closeDialog}
          onRestore={async (id) => {
            await w.save(d.path);
            const current = w.get(d.path);
            const restored = await request<FileData>('history/restore', {
              root: space.root,
              method: 'POST',
              body: { id, path: d.path, revision: current?.revision ?? d.revision },
            });
            w.patch(d.path, { ...restored, saved: restored.content, status: 'saved', draft: null });
            storeValue('draft:' + space.root + ':' + d.path, null);
            setNotice('已恢复所选版本');
          }}
        />
      );
    if (type === 'delete')
      return (
        <ActionDialog
          title="删除工作区条目"
          note={'「' + path + '」将被移入工作区的 .mdreader-trash 回收目录。'}
          submitText="删除"
          danger
          onClose={closeDialog}
          onSubmit={() => w.mutate('entry', 'DELETE', { path })}
        />
      );
    if (type === 'reload')
      return (
        <ActionDialog
          title="重新载入磁盘版本"
          note="此操作将用磁盘内容替换当前编辑器中的草稿。"
          submitText="重新载入"
          onClose={closeDialog}
          onSubmit={() => w.reload(path)}
        />
      );
    if (type === 'rename')
      return (
        <ActionDialog
          title="重命名或移动"
          label="工作区内的新路径"
          note="移到其他文件夹时，导入的图片会随文稿复制；手写的相对链接请在移动后检查。"
          initial={path}
          onClose={closeDialog}
          onSubmit={(newPath) => w.mutate('entry', 'PATCH', { path, newPath })}
        />
      );
    if (type === 'copy')
      return (
        <ActionDialog
          title="另存草稿副本"
          label="新文档路径"
          initial={path.replace(/\.(md|markdown)$/i, ' - 副本.md')}
          onClose={closeDialog}
          onSubmit={(name) => w.saveCopy(path, name)}
        />
      );
    if (type === 'file' || type === 'folder')
      return (
        <ActionDialog
          title={type === 'file' ? '新建文档' : '新建文件夹'}
          label={type === 'file' ? '文件名' : '文件夹名'}
          initial={type === 'file' ? '未命名.md' : ''}
          note={'位置　' + (path || space.name)}
          submitText="创建"
          onClose={closeDialog}
          onSubmit={async (name) => {
            if (/[\\/]/.test(name)) throw Error('名称中不能包含路径分隔符。');
            const file = type === 'file' && !/\.(md|markdown)$/i.test(name) ? name + '.md' : name;
            await w.mutate('entry', 'POST', { path: joinPath(path, file), type });
            if (innerWidth < 820) setSidebar(false);
          }}
        />
      );
    return null;
  }
  return (
    <div
      style={skin.scene ? chromeArtwork(skin.scene) : undefined}
      className={
        'app ' +
        (focused ? 'is-focused ' : '') +
        (sidebar ? 'has-sidebar ' : '') +
        (panel ? 'has-panel' : '')
      }
    >
      <SceneGestures />
      {!focused && (
        <>
          <div
            className={'sidebar-scrim ' + (sidebar ? 'visible' : '')}
            onClick={() => setSidebar(false)}
          />
          <Sidebar
            key={space?.root}
            show={sidebar}
            space={space}
            active={w.active}
            open={open}
            searchRef={search}
            onAction={showDialog}
            switcher={() => showDialog('workspace')}
            settings={() => showDialog('settings')}
            skins={() => {
              setMenu('');
              setDialog({ type: 'skins', fromWorkspace: true });
            }}
            onClose={() => setSidebar(false)}
            refresh={() => run(w.refresh())}
          />
        </>
      )}
      <main className="main">
        <header className="tabbar">
          {(!sidebar || focused) && (
            <IconButton
              label={focused ? '退出专注模式' : '展开文件栏'}
              shortcut={focused ? 'Escape' : undefined}
              onClick={() => (focused ? setFocused(false) : setSidebar(true))}
            >
              <PanelLeftOpen />
            </IconButton>
          )}
          <div ref={tabs} className="tabs" role="tablist" aria-label="已打开的文档">
            {w.documents.map((doc) => (
              <div className={'tab ' + (doc.path === w.active ? 'active' : '')} key={doc.path}>
                <button
                  role="tab"
                  aria-selected={doc.path === w.active}
                  title={doc.path}
                  onClick={() => w.setActive(doc.path)}
                >
                  <FileText />
                  {fileName(doc.path)}
                  {doc.content !== doc.saved && (
                    <span className="unsaved" aria-label="有未保存的更改" />
                  )}
                </button>
                <IconButton
                  label={'关闭 ' + fileName(doc.path)}
                  onClick={() => run(w.close(doc.path))}
                >
                  <X />
                </IconButton>
              </div>
            ))}
            <IconButton
              label="新增 Markdown 文档"
              shortcut="Mod+N"
              onClick={() => showDialog('file')}
              disabled={!space}
            >
              <FilePlus2 />
            </IconButton>
          </div>
          <div className="header-actions">
            <IconButton
              label={focused ? '退出专注模式' : '进入专注模式'}
              shortcut={focused ? 'Escape' : undefined}
              aria-pressed={focused}
              onClick={focusMode}
            >
              <ScanLine />
            </IconButton>
            <button
              className={'assistant-trigger ' + (panel === 'ai' ? 'selected' : '')}
              disabled={!available}
              aria-label="AI 助手"
              title="AI 助手"
              onClick={openAI}
            >
              <Sparkles />
              <span>AI 助手</span>
            </button>
          </div>
        </header>
        {w.loading ? (
          <div className="empty-main">
            <LoaderCircle className="spin" />
            <p>正在打开工作区…</p>
          </div>
        ) : w.bootError ? (
          <div className="empty-main">
            <FolderOpen />
            <h2>工作区读取失败</h2>
            <p>{w.bootError}</p>
            <button className="btn primary" onClick={() => run(w.boot())}>
              重试
            </button>
          </div>
        ) : !d ? (
          <div className="empty-main">
            <BookOpen />
            <h2>打开一篇文档</h2>
            <p>从文件栏选择 Markdown 文件，或在此工作区新建一篇。</p>
            <div>
              <button className="btn" onClick={() => setSidebar(true)}>
                浏览文件
              </button>
              <button
                className="btn primary"
                {...shortcutHint('新建文档', 'Mod+N')}
                onClick={() => showDialog('file')}
              >
                新建文档
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="document-bar">
              <div className="breadcrumb" title={space?.root + ' / ' + d.path}>
                <Folder />
                <span>{space?.name}</span>
                <ChevronRight />
                {directory(d.path) && (
                  <>
                    <span>{directory(d.path)}</span>
                    <ChevronRight />
                  </>
                )}
                <strong>{fileName(d.path)}</strong>
              </div>
              <div className="doc-actions">
                <button
                  className={'text-button ' + (source ? 'active' : '')}
                  aria-pressed={source}
                  aria-label="切换源码模式"
                  {...shortcutHint(source ? '返回编辑' : '切换源码模式', 'Mod+E')}
                  onClick={() => setSource((v) => !v)}
                >
                  <Braces />
                  <span>{source ? '返回编辑' : '源码'}</span>
                </button>
                <div className="anchor">
                  <button
                    className="text-button"
                    title="导出文档"
                    aria-label="导出"
                    aria-expanded={menu === 'export'}
                    disabled={exporting}
                    onClick={() => toggleMenu('export')}
                  >
                    <Download />
                    <span>{exporting ? '导出中…' : '导出'}</span>
                    <ChevronDown size={12} />
                  </button>
                  {menu === 'export' && (
                    <Popover close={() => setMenu('')}>
                      <button onClick={() => run(exportDoc('pdf'))}>PDF 文档 (.pdf)</button>
                      <button onClick={() => run(exportDoc('docx'))}>Word 文档 (.docx)</button>
                      <button onClick={() => run(exportDoc('html'))}>网页 (.html)</button>
                    </Popover>
                  )}
                </div>
                <IconButton
                  label="切换文档大纲"
                  aria-pressed={panel === 'outline' && !focused}
                  onClick={() => {
                    setFocused(false);
                    setPanel((p) => (p === 'outline' ? '' : 'outline'));
                  }}
                >
                  <PanelRight />
                </IconButton>
              </div>
            </div>
            <div className="work-row">
              <div className="paper-area">
                <div className="format-bar" role="toolbar" aria-label="文档排版">
                  <div className="anchor">
                    <button
                      disabled={!available}
                      className="style-picker"
                      title={'选择标题级别（' + shortcutText(editorShortcuts.h1) + ' / 2 / 3）'}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => toggleMenu('style')}
                    >
                      标题
                      <ChevronDown />
                    </button>
                    {menu === 'style' && (
                      <Popover close={() => setMenu('')} className="align-start">
                        {(['h1', 'h2', 'h3'] as const).map((s, i) => (
                          <button
                            key={s}
                            className="heading-command"
                            {...shortcutHint(`${i + 1} 级标题`, editorShortcuts[s])}
                            aria-label={`${i + 1} 级标题`}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => format(s)}
                          >
                            {i + 1} 级标题
                            <kbd>{shortcutText(editorShortcuts[s])}</kbd>
                          </button>
                        ))}
                      </Popover>
                    )}
                  </div>
                  <i />
                  {fmtActions.map(({ key, title, Icon }) => (
                    <IconButton
                      key={key}
                      label={title}
                      shortcut={editorShortcuts[key]}
                      {...toolStyle(
                        key,
                        key === 'bold' || key === 'italic'
                          ? `${title}（选中文字或光标所在行）`
                          : title,
                      )}
                      data-format={key}
                      aria-pressed={pressedFormat(key)}
                      disabled={!available}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => format(key)}
                    >
                      <Icon />
                    </IconButton>
                  ))}
                  <i />
                  <IconButton
                    label="撤销"
                    {...toolStyle('undo', '撤销')}
                    shortcut={editorShortcuts.undo}
                    disabled={!available || !formatState.canUndo}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => format('undo')}
                  >
                    <Undo2 />
                  </IconButton>
                  <IconButton
                    label="重做"
                    {...toolStyle('redo', '重做')}
                    shortcut={
                      editorShortcuts.redo + (shortcutText('Mod') === 'Ctrl' ? ' Mod+Y' : '')
                    }
                    disabled={!available || !formatState.canRedo}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => format('redo')}
                  >
                    <Redo2 />
                  </IconButton>
                </div>
                {!!d.draft && (
                  <div className="document-alert">
                    <div>
                      <strong>发现未保存的草稿</strong>
                      <span>可恢复上次中断时的编辑内容。</span>
                    </div>
                    <button className="btn" onClick={() => run(w.recover(d.path, false))}>
                      忽略
                    </button>
                    <button className="btn primary" onClick={() => run(w.recover(d.path, true))}>
                      恢复草稿
                    </button>
                  </div>
                )}
                {(d.status === 'conflict' || d.status === 'error') && (
                  <div className="document-alert">
                    <div>
                      <strong>{statusText}</strong>
                      <span>{d.message}</span>
                    </div>
                    <button className="btn" onClick={() => showDialog('copy', d.path)}>
                      另存副本
                    </button>
                    <button
                      className="btn"
                      onClick={() =>
                        d.status === 'conflict' ? showDialog('reload', d.path) : run(w.save(d.path))
                      }
                    >
                      {d.status === 'conflict' ? '载入磁盘版本' : '重试保存'}
                    </button>
                  </div>
                )}
                <SkinBackdrop />
                <TypingFeedback />
                <div className="scene-desk">
                  <ScenePainting />
                  <section
                    className={'canvas ' + (source ? 'source-mode' : '')}
                    aria-label={source ? 'Markdown 源码' : '文档编辑区'}
                    inert={!!d.draft}
                  >
                    <div className="manuscript">
                      <Editor
                        key={space?.root}
                        ref={editor}
                        docKey={d.path}
                        value={d.content}
                        source={source}
                        onChange={(text) => w.edit(d.path, text)}
                        onImage={addImage}
                        onOpenDocument={openLinkedDocument}
                        onSelection={select}
                        onFormatState={setFormatState}
                        onError={setNotice}
                      />
                    </div>
                  </section>
                </div>
              </div>
              {panel && !focused && (
                <>
                  <div className="panel-scrim" onClick={() => setPanel('')} />
                  {panel === 'outline' ? (
                    <Outline
                      key={d.path}
                      content={deferredText}
                      jump={(index) => {
                        editor.current?.scrollToHeading(index);
                        if (innerWidth < 1120) setPanel('');
                      }}
                      onClose={() => setPanel('')}
                    />
                  ) : (
                    <div className="assistant-slot">
                      <Suspense fallback={<p className="tiny-note">打开 AI 助手…</p>}>
                        <Assistant
                          key={space?.root + ':' + d.path}
                          text={d.content}
                          selection={selection}
                          selectionRange={range}
                          docKey={d.path}
                          onApply={(text: string) => w.edit(d.path, text)}
                          onClose={() => setPanel('')}
                        />
                      </Suspense>
                    </div>
                  )}
                </>
              )}
            </div>
            <footer className="statusbar">
              <div>
                <button
                  className="save-state"
                  onClick={() => run(w.save(d.path))}
                  {...shortcutHint('立即保存', 'Mod+S')}
                >
                  {d.status === 'saved' ? (
                    <Check />
                  ) : d.status === 'saving' ? (
                    <LoaderCircle className="spin" />
                  ) : (
                    <Save />
                  )}
                  {statusText}
                </button>
                <span className="status-divider" />
                <button onClick={() => showDialog('history')}>
                  <History />
                  <span>历史版本</span>
                </button>
              </div>
              <div>
                <span>{chars.toLocaleString()} 字符</span>
                <span className="status-divider" />
                <span>Markdown</span>
                <span className="status-divider" />
                <span>UTF-8</span>
              </div>
            </footer>
          </>
        )}
      </main>
      {formDialog()}
      <UpdateNotice
        dialogOpen={Boolean(dialog || notice)}
        settingsOpen={dialog?.type === 'settings'}
        onView={() => showDialog('settings', 'updates')}
      />
      {notice && (
        <div className="toast" role="status">
          <span>{notice}</span>
          <IconButton label="关闭提示" onClick={() => setNotice('')}>
            <X />
          </IconButton>
        </div>
      )}
    </div>
  );
}
