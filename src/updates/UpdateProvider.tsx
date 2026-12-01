import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { request } from '../app/api';

type Channel = 'github' | 'file' | 'https' | 'none';
export type ReleaseStatus = {
  version: string;
  state:
    | 'unconfigured'
    | 'idle'
    | 'checking'
    | 'available'
    | 'downloading'
    | 'current'
    | 'ready'
    | 'rollback'
    | 'error';
  message: string;
  channel: Channel;
  activeChannel?: Channel;
  authenticated: boolean;
  tokenSource?: 'session' | 'environment' | 'none';
  availableVersion?: string;
  downloaded?: number;
  total?: number;
  errorCode?: string;
};
type Action = 'check' | 'install' | 'token';
type UpdatesContext = {
  status?: ReleaseStatus;
  pending: Action | null;
  error: string;
  refresh: () => void;
  act: (action: Action, token?: string) => Promise<ReleaseStatus | undefined>;
};

const Context = createContext<UpdatesContext | null>(null);
export function useUpdates() {
  const updates = useContext(Context);
  if (!updates) throw new Error('缺少更新服务');
  return updates;
}

const busyState = (status?: ReleaseStatus) =>
  status?.state === 'checking' || status?.state === 'downloading';
export function UpdateProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<ReleaseStatus>();
  const [connectionError, setConnectionError] = useState('');
  const [actionError, setActionError] = useState('');
  const [pending, setPending] = useState<Action | null>(null);
  const activeAction = useRef(false);
  const revision = useRef(0);
  const pull = useRef<() => void>(() => {});
  const refresh = useCallback(() => pull.current(), []);

  const publish = useCallback((next: ReleaseStatus) => {
    revision.current++;
    setStatus(next);
    setConnectionError('');
  }, []);

  useEffect(() => {
    let alive = true;
    let stream: EventSource | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let reading = false;
    let healthyStream = false;
    let last: ReleaseStatus | undefined;
    const snapshot = (next: ReleaseStatus) => {
      last = next;
      publish(next);
    };

    function connect() {
      if (stream || typeof EventSource === 'undefined') return;
      stream = new EventSource('/api/updates/events');
      stream.onmessage = (event) => {
        if (!alive) return;
        try {
          const next: ReleaseStatus = JSON.parse(event.data);
          if (!next.version || !next.state) throw new Error('状态无效');
          healthyStream = true;
          clearTimeout(timer);
          snapshot(next);
        } catch {
          healthyStream = false;
          void read();
        }
      };
      stream.onerror = () => {
        if (!alive) return;
        healthyStream = false;
        void read();
      };
    }

    async function read() {
      if (!alive || reading) return;
      clearTimeout(timer);
      reading = true;
      const atRequest = revision.current;
      try {
        const next = await request<ReleaseStatus>('updates');
        if (!alive) return;
        if (atRequest === revision.current) snapshot(next);
        if (next.state !== 'unconfigured') connect();
      } catch {
        if (alive && !healthyStream) setConnectionError('无法连接本机更新服务，请重试。');
      } finally {
        reading = false;
        if (alive && !healthyStream && last?.state !== 'unconfigured') {
          timer = setTimeout(read, busyState(last) ? 1000 : last ? 12000 : 4000);
        }
      }
    }

    pull.current = () => void read();
    const resume = () => {
      if (document.visibilityState === 'visible') void read();
    };
    void read();
    document.addEventListener('visibilitychange', resume);
    return () => {
      alive = false;
      pull.current = () => {};
      clearTimeout(timer);
      stream?.close();
      document.removeEventListener('visibilitychange', resume);
    };
  }, [publish]);

  async function act(action: Action, token?: string) {
    if (activeAction.current) return;
    activeAction.current = true;
    setPending(action);
    setActionError('');
    try {
      const next = await request<ReleaseStatus>('updates/' + action, {
        method: action === 'token' ? 'PUT' : 'POST',
        body: action === 'token' ? { token: token ?? '' } : {},
      });
      publish(next);
      return next;
    } catch (err) {
      setActionError(
        err instanceof TypeError
          ? '无法连接本机更新服务，请重试。'
          : err instanceof Error
            ? err.message
            : '更新操作失败，请重试。',
      );
      refresh();
    } finally {
      activeAction.current = false;
      setPending(null);
    }
  }

  return (
    <Context.Provider
      value={{ status, pending, error: actionError || connectionError, refresh, act }}
    >
      {children}
    </Context.Provider>
  );
}
