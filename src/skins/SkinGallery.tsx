import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import { scenes } from './scenes';
import { Engraving } from './Scene';
import { Bold, Check, ChevronDown, Download, Italic, Quote, Trash2, Upload } from 'lucide-react';
import { sceneArtwork, useAppearance } from './appearance';
import { builtInSkins } from './catalog';
import { downloadSkin, importSkin, removeSkin, selectSkin, setMotion } from './client';
import type { Skin } from './types';

const filters = ['全部', '经典', '二次元', '游戏', '风景', '我的'] as const;
const motionNames = { none: '静态', drift: '浮游', twinkle: '星闪', rain: '细雨', pulse: '呼吸' };

function coverStyle(skin: Skin): CSSProperties {
  return {
    '--cover-paper': skin.colors.light.paper,
    '--cover-ink': skin.colors.light.ink,
    '--cover-accent': skin.colors.light.accent,
    '--cover-detail': skin.colors.light.decoration,
  } as CSSProperties;
}

function Cover({
  skin,
  eager = false,
  workspace = false,
}: {
  skin: Skin;
  eager?: boolean;
  workspace?: boolean;
}) {
  const preview = workspace && skin.scene === skin.id;
  return (
    <div className="skin-cover" aria-hidden="true" style={coverStyle(skin)}>
      {skin.art ? (
        <img
          src={preview ? '/skins/previews/' + skin.id + '.jpg' : skin.art}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          draggable={false}
        />
      ) : (
        <div className="skin-type-cover">
          <span>{skin.name.slice(0, 1)}</span>
          <i />
          <i />
        </div>
      )}
    </div>
  );
}

const previewTools = [
  { key: 'bold', icon: Bold, name: '粗体' },
  { key: 'italic', icon: Italic, name: '斜体' },
  { key: 'quote', icon: Quote, name: '引用' },
] as const;

function PaperSample({ skin }: { skin: Skin }) {
  const [marks, setMarks] = useState({ bold: false, italic: false, quote: true });
  const [expanded, setExpanded] = useState(() => innerWidth > 560);
  useEffect(() => {
    const wide = matchMedia('(min-width: 561px)');
    const resize = () => setExpanded(wide.matches);
    wide.addEventListener('change', resize);
    return () => wide.removeEventListener('change', resize);
  }, []);

  return (
    <div className="skin-sample">
      <button
        type="button"
        className="skin-sample-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        试用按钮与排版
        <ChevronDown size={13} />
      </button>
      {expanded && (
        <div className="skin-sample-pages">
          <div className="skin-demo-tools" role="group" aria-label="预览工具栏">
            {previewTools.map(({ key, icon: Icon, name }) => {
              const tool = skin.details?.controls?.tools?.[key];
              return (
                <button
                  type="button"
                  key={key}
                  className="icon-button"
                  data-skin-tool={key}
                  data-skin-tone={tool?.tone ?? 'ink'}
                  aria-label={'预览' + name}
                  aria-pressed={marks[key]}
                  title={tool ? name + ' · ' + tool.label : name}
                  onClick={() => setMarks((previous) => ({ ...previous, [key]: !previous[key] }))}
                >
                  <Icon size={15} />
                  <span>{tool?.label ?? name}</span>
                </button>
              );
            })}
          </div>
          <div className="skin-demo-sheet">
            <h4 className="skin-demo-title">写在扉页</h4>
            <p
              className={marks.quote ? 'skin-demo-quote' : undefined}
              style={{
                fontWeight: marks.bold ? 700 : undefined,
                fontStyle: marks.italic ? 'italic' : undefined,
              }}
            >
              书页间，落下一束光。
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export default function SkinGallery() {
  const { library, active, loading, loadError, refresh, adopt } = useAppearance();
  const [filter, setFilter] = useState<(typeof filters)[number]>('全部');
  const [busy, setBusy] = useState(false);
  const [workspacePreview, setWorkspacePreview] = useState(false);
  const operation = useRef(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmDelete, setConfirmDelete] = useState('');
  const upload = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const custom = library.custom.some((s) => s.id === active.id);
  const all = [...builtInSkins, ...library.custom];
  const visible =
    filter === '全部'
      ? all
      : filter === '我的'
        ? library.custom
        : all.filter((skin) => skin.category === filter);
  const disabled = busy || loading;

  async function applySkin(skin: Skin) {
    if (skin.id === active.id) return;
    const picture = new Image();
    const artwork = sceneArtwork(skin);
    if (artwork) picture.src = artwork;
    const [next] = await Promise.all([
      selectSkin(skin.id),
      artwork && picture.decode().catch(() => undefined),
    ]);
    if (document.startViewTransition && document.documentElement.dataset.skinAnimate === 'true') {
      const change = document.startViewTransition(() => flushSync(() => adopt(next)));
      await change.updateCallbackDone;
    } else adopt(next);
  }

  async function perform(action: () => Promise<void>) {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    setConfirmDelete('');
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作未完成，请重试。');
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  function importFile(file?: File) {
    if (!file) return;
    void perform(async () => {
      if (file.size > 1.5 * 1024 * 1024) throw Error('皮肤包超出 1.5 MiB，请缩小封面后再导入。');
      let skin: unknown;
      try {
        skin = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
      } catch {
        throw Error('无法读取 JSON，请检查皮肤包的格式。');
      }
      const next = await importSkin(skin);
      adopt(next);
      setFilter('我的');
      list.current?.scrollTo({ top: 0 });
      setNotice('皮肤已导入并应用。');
    });
  }

  return (
    <div className="skin-gallery-root" aria-busy={loading || busy}>
      <div className="skin-gallery-body">
        <section className="skin-current" aria-label="当前皮肤">
          <div className="skin-jacket">
            <Cover skin={active} eager workspace={workspacePreview} />
            <div className="skin-jacket-label">
              <span className="skin-current-label">
                <Check size={13} />
                正在使用
              </span>
              <h3>{active.name}</h3>
              <p>{active.scene ? scenes[active.scene].concept : active.author}</p>
              <div className="skin-palette" aria-label="皮肤配色">
                {(['paper', 'side', 'decoration', 'accent', 'ink'] as const).map((key) => (
                  <i key={key} style={{ backgroundColor: 'var(--skin-' + key + ')' }} />
                ))}
              </div>
            </div>
          </div>
          <PaperSample skin={active} />
          <div className="skin-motion-row">
            {active.scene && <Engraving scene={active.scene} />}
            <span>
              皮肤动效
              <small>
                {active.scene ? scenes[active.scene].movement : motionNames[active.motion]}
              </small>
            </span>
            <button
              type="button"
              className="skin-switch"
              role="switch"
              aria-label="皮肤动效"
              aria-checked={library.motionEnabled}
              disabled={disabled}
              onClick={() =>
                void perform(async () => adopt(await setMotion(!library.motionEnabled)))
              }
            >
              <i />
            </button>
          </div>
          <div className="skin-current-actions">
            <button
              type="button"
              className="btn"
              disabled={disabled}
              onClick={() =>
                void perform(async () => {
                  await downloadSkin(active);
                  setNotice('皮肤包已导出，可分享给其他用户。');
                })
              }
            >
              <Download size={15} />
              导出皮肤
            </button>
            {custom && (
              <button
                type="button"
                aria-label="删除皮肤"
                title="删除皮肤"
                className="icon-button"
                disabled={disabled}
                onClick={() => setConfirmDelete(active.id)}
              >
                <Trash2 size={16} />
              </button>
            )}
          </div>
          {confirmDelete === active.id && (
            <div className="skin-confirm">
              <p>从我的皮肤中删除「{active.name}」？</p>
              <button type="button" className="btn" onClick={() => setConfirmDelete('')}>
                取消
              </button>
              <button
                type="button"
                className="btn danger"
                onClick={() =>
                  void perform(async () => {
                    adopt(await removeSkin(active.id));
                    setFilter('全部');
                    list.current?.scrollTo({ top: 0 });
                    setNotice('已删除皮肤。');
                  })
                }
              >
                确认删除
              </button>
            </div>
          )}
        </section>
        <section className="skin-shelf" aria-label="皮肤库">
          <div className="skin-shelf-heading">
            <strong>
              {filter === '全部' ? '全部皮肤' : filter} <small>{visible.length}</small>
            </strong>
            <div role="group" aria-label="展示方式">
              <button
                type="button"
                aria-pressed={!workspacePreview}
                onClick={() => setWorkspacePreview(false)}
              >
                封面
              </button>
              <button
                type="button"
                aria-pressed={workspacePreview}
                onClick={() => setWorkspacePreview(true)}
              >
                浅色实景
              </button>
            </div>
          </div>
          <div className="skin-filter" role="group" aria-label="皮肤分类">
            {filters.map((item) => (
              <button
                type="button"
                key={item}
                aria-pressed={item === filter}
                onClick={() => {
                  setFilter(item);
                  list.current?.scrollTo({ top: 0 });
                }}
              >
                {item}
              </button>
            ))}
          </div>
          <div className="skin-scroll" ref={list}>
            <div className="skin-tiles" data-collection={filter !== '全部' && visible.length <= 6}>
              {visible.map((skin, index) => (
                <button
                  className="skin-tile"
                  key={skin.id}
                  type="button"
                  aria-label={'应用皮肤 ' + skin.name}
                  data-skin-id={skin.id}
                  aria-pressed={active.id === skin.id}
                  disabled={disabled}
                  onClick={() => void perform(() => applySkin(skin))}
                >
                  <Cover skin={skin} eager={index < 4} workspace={workspacePreview} />
                  <span className="skin-tile-name">
                    {skin.name}
                    {active.id === skin.id && <Check size={14} aria-hidden="true" />}
                  </span>
                  {skin.scene && (
                    <span className="skin-tile-concept">{scenes[skin.scene].concept}</span>
                  )}
                </button>
              ))}
            </div>
            {!visible.length && (
              <p className="skin-empty">还没有导入皮肤。选择下方的「导入皮肤」添加你的第一套。</p>
            )}
          </div>
        </section>
      </div>
      {(error || loadError) && (
        <div className="skin-feedback" role="alert">
          {error || loadError}
          {loadError && (
            <button type="button" onClick={() => void refresh()}>
              重新读取
            </button>
          )}
        </div>
      )}
      {notice && !error && (
        <div className="skin-feedback" role="status">
          {notice}
        </div>
      )}
      <div className="skin-file-tools">
        <div>
          <button
            type="button"
            className="btn primary"
            disabled={disabled}
            onClick={() => upload.current?.click()}
          >
            <Upload size={15} />
            导入皮肤
          </button>
          <span>.moye-skin.json · 最大 1.5 MiB</span>
        </div>
        <input
          type="file"
          hidden
          ref={upload}
          aria-label="选择皮肤包"
          accept=".json,application/json"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            importFile(file);
          }}
        />
        <nav aria-label="皮肤制作工具">
          <a tabIndex={0} href="/skins/example.moye-skin.json" download>
            下载模板
          </a>
          <a tabIndex={0} href="/skins/schema-v1.json" download>
            接口规范
          </a>
        </nav>
      </div>
    </div>
  );
}
