import { useEffect, useState } from 'react';
import { request } from '../app/api';

type ReleaseStatus = { version: string; state: string; message: string };

export default function Updates() {
  const [status, setStatus] = useState<ReleaseStatus>();
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let mounted = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const result = await request<ReleaseStatus>('updates');
        if (!mounted) return;
        setStatus(result);
        if (
          result.state === 'checking' ||
          result.state === 'downloading' ||
          result.state === 'idle'
        ) {
          timer = setTimeout(refresh, result.state === 'idle' ? 4000 : 1000);
        }
      } catch (err) {
        if (mounted) setError(err instanceof Error ? err.message : '版本读取失败');
      }
    }
    void refresh();
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, []);

  async function check() {
    setChecking(true);
    setError('');
    try {
      setStatus(await request<ReleaseStatus>('updates/check', { method: 'POST', body: {} }));
    } catch (err) {
      setError(err instanceof Error ? err.message : '更新检查失败');
    } finally {
      setChecking(false);
    }
  }

  return (
    <div>
      {status && <strong>墨页 {status.version}</strong>}
      <p className="dialog-note" role="status">
        {checking ? '正在检查版本与签名…' : (status?.message ?? (error ? '' : '正在读取版本…'))}
      </p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {status?.state !== 'unconfigured' && (
        <button
          type="button"
          className="btn"
          onClick={check}
          disabled={checking || status?.state === 'ready'}
        >
          检查更新
        </button>
      )}
    </div>
  );
}
