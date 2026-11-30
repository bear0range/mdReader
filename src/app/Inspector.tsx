import { useEffect, useMemo, useState } from 'react';
import { AlignLeft, CornerDownRight, History, RotateCcw, X } from 'lucide-react';
import { extractHeadings, request } from './api';
import { IconButton, Modal, shortcutHint } from './Controls';

export function Outline({
  content,
  jump,
  onClose,
}: {
  content: string;
  jump: (n: number) => void;
  onClose: () => void;
}) {
  const items = useMemo(() => extractHeadings(content), [content]),
    [selected, setSelected] = useState(-1);
  return (
    <aside className="outline">
      <header>
        <span>
          <AlignLeft />
          文档大纲
        </span>
        <IconButton label="关闭大纲" onClick={onClose}>
          <X />
        </IconButton>
      </header>
      {items.length ? (
        <nav aria-label="标题导航">
          {items.map((h, i) => (
            <button
              key={i}
              className={i === selected ? 'selected' : ''}
              style={{ paddingLeft: 10 + Math.max(0, h.level - 1) * 11 }}
              onClick={() => {
                setSelected(i);
                jump(i);
              }}
            >
              <span className="outline-level">H{h.level}</span>
              {h.text || '无标题'}
            </button>
          ))}
        </nav>
      ) : (
        <p className="tiny-note">
          <CornerDownRight />
          添加标题后可在此跳转。
        </p>
      )}
    </aside>
  );
}

type Version = { id: string; createdAt: string | number };
export function HistoryDialog({
  path,
  root,
  onRestore,
  onClose,
}: {
  path: string;
  root: string;
  onRestore: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const [versions, setVersions] = useState<Version[]>([]),
    [selected, setSelected] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    request<{ versions: Version[] }>('history', { root, path })
      .then((result) => {
        if (alive) setVersions(result.versions);
      })
      .catch((reason) => {
        if (alive) setError(reason.message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [root, path]);
  async function restore() {
    setBusy(true);
    try {
      await onRestore(selected);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }
  return (
    <Modal
      title="文档历史"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <p className="dialog-note">{path}</p>
      {loading ? (
        <p>读取历史版本…</p>
      ) : !versions.length ? (
        <div className="history-empty">
          <History />
          <p>尚无历史版本</p>
          <small>文档保存后，可在这里找到上一次的内容。</small>
        </div>
      ) : (
        <div className="versions">
          {versions.map((v) => (
            <label key={v.id}>
              <input
                type="radio"
                name="version"
                checked={v.id === selected}
                onChange={() => setSelected(v.id)}
              />
              <span>{new Date(v.createdAt).toLocaleString('zh-CN', { hour12: false })}</span>
            </label>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <footer>
        <button
          className="btn"
          {...shortcutHint('关闭', 'Escape')}
          onClick={onClose}
          disabled={busy}
        >
          关闭
        </button>
        <button className="btn primary" onClick={() => void restore()} disabled={busy || !selected}>
          <RotateCcw />
          {busy ? '正在恢复…' : '恢复所选版本'}
        </button>
      </footer>
    </Modal>
  );
}
