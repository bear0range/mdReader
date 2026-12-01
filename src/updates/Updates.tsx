import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Download,
  KeyRound,
  LoaderCircle,
  RefreshCw,
} from 'lucide-react';
import { useUpdates } from './UpdateProvider';
import type { ReleaseStatus } from './UpdateProvider';

const channelLabels = {
  github: 'GitHub Releases',
  https: 'HTTPS 发布服务',
  file: '本机离线目录',
  none: '',
};
const accessErrors = new Set([
  'auth_required',
  'auth_invalid',
  'access_denied',
  'release_not_found',
  'rate_limited',
]);

function Credentials({ status, busy }: { status: ReleaseStatus; busy: boolean }) {
  const { act } = useUpdates();
  const details = useRef<HTMLDetailsElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (status.state === 'error' && accessErrors.has(status.errorCode ?? '') && details.current)
      details.current.open = true;
  }, [status.state, status.errorCode]);

  async function save(event: FormEvent) {
    event.preventDefault();
    const input = field.current;
    if (!input?.value.trim() || busy) return;
    setFeedback('');
    const saved = act('token', input.value.trim());
    input.value = '';
    if (await saved) {
      setFeedback('已为本次运行设置访问令牌。');
      await act('check');
    }
  }
  async function clear() {
    setFeedback('');
    if (field.current) field.current.value = '';
    const next = await act('token', '');
    if (next)
      setFeedback(
        next.authenticated ? '会话令牌已清除，正在使用启动环境的令牌。' : '已清除会话令牌。',
      );
  }
  return (
    <details className="update-credentials" ref={details}>
      <summary>
        <KeyRound size={14} />
        <span>GitHub 访问令牌</span>
        <small>
          {status.tokenSource === 'environment'
            ? '来自启动环境'
            : status.authenticated
              ? '本次已配置'
              : '可选'}
        </small>
        <ChevronRight className="details-chevron" size={14} />
      </summary>
      <p>
        公开版本可以直接检查。遇到访问限制时，可填写仅对 bear0range/mdReader 开放 Contents
        读取权限的令牌。此处输入的令牌仅供本次运行使用。
      </p>
      <form onSubmit={save} autoComplete="off">
        <label className="field-label">
          更新专用只读令牌
          <input
            ref={field}
            type="password"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            required
            disabled={busy}
          />
        </label>
        <div className="update-buttons">
          <button type="submit" className="btn" disabled={busy}>
            使用令牌并检查
          </button>
          {status.tokenSource === 'session' && (
            <button className="btn" type="button" onClick={() => void clear()} disabled={busy}>
              清除会话令牌
            </button>
          )}
        </div>
      </form>
      {feedback && <p role="status">{feedback}</p>}
    </details>
  );
}

function Transfer({ status }: { status: ReleaseStatus }) {
  const total = status.total ?? 0,
    downloaded = status.downloaded ?? 0;
  const mb = (bytes: number) =>
    (bytes / (1024 * 1024)).toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + ' MiB';
  return (
    <div className="update-transfer">
      <progress
        aria-label="安装包下载进度"
        max={total || 1}
        value={total > 0 ? Math.min(total, Math.max(0, downloaded)) : undefined}
      />
      {total > 0 && (
        <small>
          {mb(downloaded)} / {mb(total)}
        </small>
      )}
    </div>
  );
}

export default function Updates({ focusOnOpen }: { focusOnOpen?: boolean }) {
  const { status, pending, error, act, refresh } = useUpdates();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusOnOpen) {
      panel.current?.scrollIntoView({ block: 'nearest' });
      panel.current?.focus({ preventScroll: true });
    }
  }, [focusOnOpen]);
  const state = status?.state;
  const checking = state === 'checking' || pending === 'check';
  const downloading = state === 'downloading' || pending === 'install';
  const busy = checking || downloading || pending === 'token';
  const source = status && channelLabels[status.activeChannel ?? status.channel];
  const actionMessage = checking
    ? '正在检查更新…'
    : pending === 'install' && state === 'available'
      ? '正在准备安装…'
      : undefined;
  return (
    <div className="update-settings" ref={panel} tabIndex={-1} aria-label="应用更新设置">
      {status && (
        <div className="update-meta">
          <strong>当前版本 {status.version}</strong>
          {source && <span>{source}</span>}
        </div>
      )}
      <p role="status" className={state === 'error' && !checking ? 'form-error' : 'dialog-note'}>
        {actionMessage ?? status?.message ?? (error ? '' : '正在读取更新状态…')}
      </p>
      {state === 'downloading' && status && <Transfer status={status} />}
      {state === 'ready' && (
        <div className="update-ready">
          <CheckCircle2 size={16} />
          <span>可以继续写作。保存完成后，关闭所有墨页窗口并重新打开。</span>
        </div>
      )}
      {status?.channel === 'github' && status.activeChannel === 'file' && (
        <p className="dialog-note">
          本机保留了签名发布目录，此次从该目录检查。其他电脑默认从 GitHub 检查公开版本。
        </p>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <div className="update-buttons">
        {state === 'available' && (
          <button
            type="button"
            className="btn primary"
            onClick={() => void act('install')}
            disabled={busy}
          >
            <Download />
            {downloading
              ? '正在安装…'
              : '下载并安装' + (status?.availableVersion ? ' ' + status.availableVersion : '')}
          </button>
        )}
        {state !== 'ready' && (
          <button
            type="button"
            className="btn"
            onClick={() => (status ? void act('check') : refresh())}
            disabled={busy || state === 'unconfigured' || (!status && !error)}
          >
            {checking || downloading ? <LoaderCircle className="spin" /> : <RefreshCw />}
            {checking
              ? '正在检查…'
              : downloading
                ? '正在更新…'
                : !status && error
                  ? '重新连接'
                  : state === 'error' || state === 'rollback'
                    ? '重新检查'
                    : '检查更新'}
          </button>
        )}
      </div>
      {status?.channel === 'github' && <Credentials status={status} busy={busy} />}
    </div>
  );
}
