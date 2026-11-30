import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, flatFiles, readStored, request, storeValue } from './api';
import type { Draft, FileData, OpenDocument, Workspace } from './api';

const draftKey = (root: string, path: string) => 'draft:' + root + ':' + path;
type OpenRequests = { requests: { id: string; path: string }[] };
const desktopInbox = 'desktop/open-requests';

export function useWorkspace(onOpenError?: (message: string) => void) {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const workspaceRef = useRef<Workspace | null>(null);
  const [documents, renderDocs] = useState<OpenDocument[]>([]);
  const docs = useRef<OpenDocument[]>([]);
  const [active, setActiveState] = useState('');
  const [bootError, setBootError] = useState('');
  const [loading, setLoading] = useState(true);
  const pending = useRef(new Map<string, Promise<void>>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const draftTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const epoch = useRef(0);
  const openSequence = useRef(0);
  const update = (next: OpenDocument[], remember = true) => {
    const previous = docs.current;
    docs.current = next;
    renderDocs(next);
    if (
      remember &&
      workspaceRef.current &&
      (next.length !== previous.length || next.some((d, i) => previous[i].path !== d.path))
    ) {
      storeValue(
        'tabs:' + workspaceRef.current.root,
        next.map((d) => d.path),
      );
    }
  };
  const patch = (path: string, change: Partial<OpenDocument>) =>
    update(docs.current.map((d) => (d.path === path ? { ...d, ...change } : d)));
  const get = (path: string) => docs.current.find((d) => d.path === path);
  const setActive = (path: string) => {
    setActiveState(path);
    if (workspaceRef.current) storeValue('last:' + workspaceRef.current.root, path);
  };
  const setSpace = (space: Workspace) => {
    workspaceRef.current = space;
    setWorkspace(space);
  };

  async function readOpen(root: string, path: string): Promise<OpenDocument> {
    const file = await request<FileData>('file', { root, path });
    const local = readStored<Draft | null>(draftKey(root, path), null);
    const timestamp = (candidate?: Draft | null) =>
      candidate?.updatedAt ? new Date(candidate.updatedAt).getTime() : 0;
    const draft = timestamp(local) > timestamp(file.draft) ? local : (file.draft ?? local);
    return {
      ...file,
      saved: file.content,
      status: 'saved',
      draft: draft?.content !== file.content ? draft : null,
    };
  }
  async function open(path: string) {
    const sequence = ++openSequence.current,
      generation = epoch.current;
    if (get(path)) {
      setActive(path);
      return true;
    }
    const root = workspaceRef.current?.root;
    if (!root) return false;
    const file = await readOpen(root, path);
    if (generation !== epoch.current || sequence !== openSequence.current) return false;
    if (!get(path)) update([...docs.current, file]);
    setActive(path);
    return true;
  }
  async function install(space: Workspace, launchFile?: string) {
    const generation = ++epoch.current;
    ++openSequence.current;
    for (const timer of timers.current.values()) clearTimeout(timer);
    for (const timer of draftTimers.current.values()) clearTimeout(timer);
    draftTimers.current.clear();
    timers.current.clear();
    setSpace(space);
    update([], false);
    setActiveState('');
    const files = flatFiles(space.tree),
      last = readStored<string>('last:' + space.root, '');
    const existing = new Set(files.map((f) => f.path));
    const tabs = readStored<string[] | null>('tabs:' + space.root, null);
    if (Array.isArray(tabs)) {
      const restored = await Promise.allSettled(
        tabs
          .filter((p) => space.desktopRoot === space.root || existing.has(p))
          .map((p) => readOpen(space.root, p)),
      );
      if (generation !== epoch.current) return;
      const reopened = restored.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      update(reopened);
      setActive(
        reopened.find((d) => d.path === launchFile)?.path ??
          reopened.find((d) => d.path === last)?.path ??
          reopened[0]?.path ??
          '',
      );
      return;
    }
    // The desktop inbox handles read errors and activates the named file. Avoid briefly
    // opening an unrelated neighbour (which may be invalid or very large) on first launch.
    if (launchFile) return;
    const path =
      files.find((f) => f.path === last)?.path ??
      files.find((f) => /欢迎|开始|指南/.test(f.name))?.path ??
      files[0]?.path;
    if (path) await open(path);
  }
  const boot = useCallback(async () => {
    const generation = ++epoch.current;
    setLoading(true);
    setBootError('');
    try {
      const space = await request<Workspace>('workspace?startup=1');
      const launches = space.desktopRoot ? await request<OpenRequests>(desktopInbox) : null;
      if (generation === epoch.current) await install(space, launches?.requests[0]?.path);
    } catch (error) {
      if (generation === epoch.current || workspaceRef.current)
        setBootError(error instanceof Error ? error.message : String(error));
    } finally {
      if (generation === epoch.current || workspaceRef.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void boot();
    return () => {
      epoch.current++;
      for (const timer of timers.current.values()) clearTimeout(timer);
      for (const timer of draftTimers.current.values()) clearTimeout(timer);
    };
  }, [boot]);

  async function save(path: string): Promise<void> {
    const root = workspaceRef.current?.root;
    if (!root) return;
    const taskKey = draftKey(root, path);
    const running = pending.current.get(taskKey);
    if (running) {
      await running;
      return save(path);
    }
    const item = get(path);
    if (!item) return;
    if (item.status === 'conflict') throw new Error(item.message);
    if (item.content === item.saved) {
      if (item.status !== 'saved') {
        await request('draft', { method: 'DELETE', root, body: { path } });
        if (get(path)?.content === item.saved) {
          storeValue(taskKey, null);
          patch(path, { status: 'saved' });
        }
      }
      return;
    }
    const generation = epoch.current;
    const promise = (async () => {
      patch(path, { status: 'saving', message: undefined });
      try {
        await request('draft', {
          method: 'PUT',
          root,
          body: { path, content: item.content, baseRevision: item.revision },
        });
        const saved = await request<{ revision: string }>('file', {
          method: 'PUT',
          root,
          body: { path, content: item.content, revision: item.revision },
        });
        if (generation !== epoch.current) return;
        const latest = get(path);
        if (!latest) return;
        const clean = latest.content === item.content;
        patch(path, {
          saved: item.content,
          revision: saved.revision,
          status: clean ? 'saved' : 'dirty',
        });
        storeValue(
          taskKey,
          clean
            ? null
            : { content: latest.content, baseRevision: saved.revision, updatedAt: Date.now() },
        );
      } catch (error) {
        if (generation === epoch.current)
          patch(path, {
            status: error instanceof ApiError && error.status === 409 ? 'conflict' : 'error',
            message: error instanceof Error ? error.message : String(error),
          });
        throw error;
      }
    })();
    pending.current.set(taskKey, promise);
    try {
      await promise;
    } finally {
      pending.current.delete(taskKey);
    }
    if (get(path)?.status === 'dirty') return save(path);
  }
  function edit(path: string, content: string) {
    const d = get(path),
      root = workspaceRef.current?.root;
    if (!d || !root || content === d.content) return;
    patch(path, { content, status: d.status === 'conflict' ? 'conflict' : 'dirty' });
    storeValue(draftKey(root, path), { content, baseRevision: d.revision, updatedAt: Date.now() });
    clearTimeout(draftTimers.current.get(path));
    draftTimers.current.set(
      path,
      setTimeout(() => {
        draftTimers.current.delete(path);
        const latest = get(path);
        if (latest && latest.content !== latest.saved && workspaceRef.current?.root === root) {
          void request('draft', {
            method: 'PUT',
            root,
            body: { path, content: latest.content, baseRevision: latest.revision },
          }).catch((e) => {
            if (get(path)?.status === 'dirty') patch(path, { message: e.message });
          });
        }
      }, 120),
    );
    clearTimeout(timers.current.get(path));
    timers.current.set(
      path,
      setTimeout(() => {
        timers.current.delete(path);
        void save(path).catch(() => {});
      }, 750),
    );
  }
  async function flush() {
    await Promise.all(docs.current.map((d) => save(d.path)));
  }
  async function refresh() {
    const generation = epoch.current;
    const next = await request<Workspace>('workspace');
    if (generation !== epoch.current) return;
    if (next.root !== workspaceRef.current?.root)
      throw new Error('工作区已在其他窗口切换，请先保存当前草稿副本后重新打开。');
    setSpace(next);
  }
  async function switchTo(root: string) {
    await flush();
    const next = await request<Workspace>('workspace', { method: 'POST', body: { root } });
    await install(next);
  }
  const desktopRoot = workspace?.desktopRoot;
  useEffect(() => {
    if (!desktopRoot || loading) return;
    let cancelled = false,
      busy = false,
      reported = '',
      loadedTree = false;
    const report = (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      if (reported !== message) onOpenError?.(message);
      reported = message;
    };
    async function receive() {
      if (busy || cancelled) return;
      busy = true;
      try {
        const { requests } = await request<OpenRequests>(desktopInbox);
        for (const item of requests) {
          if (cancelled) return;
          if (workspaceRef.current?.root !== desktopRoot) await switchTo(desktopRoot!);
          if (cancelled) return;
          try {
            if (!(await open(item.path))) return;
          } catch (error) {
            // A moved or unreadable document should not block subsequent Explorer requests.
            if (!(error instanceof ApiError) || ![400, 403, 404, 413, 415].includes(error.status))
              throw error;
            report('无法打开「' + item.path + '」：' + error.message);
          }
          if (cancelled) return;
          await request(desktopInbox, { method: 'DELETE', body: { id: item.id } });
        }
        // The initial response only enumerates sibling documents, so the requested file
        // becomes editable before we populate a project containing nested directories.
        if (!loadedTree && !cancelled) {
          loadedTree = true;
          await refresh();
        }
      } catch (error) {
        if (!cancelled) report(error);
      } finally {
        busy = false;
      }
    }
    void receive();
    const timer = window.setInterval(receive, 1200);
    window.addEventListener('focus', receive);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', receive);
    };
  }, [desktopRoot, loading, onOpenError]);
  async function close(path: string) {
    await save(path);
    const index = docs.current.findIndex((d) => d.path === path),
      next = docs.current.filter((d) => d.path !== path);
    update(next);
    if (active === path) setActive(next[Math.max(0, index - 1)]?.path ?? '');
  }
  async function recover(path: string, accept: boolean) {
    const d = get(path),
      root = workspaceRef.current?.root;
    if (!d?.draft || !root) return;
    if (accept && d.draft.baseRevision !== d.revision) {
      patch(path, {
        content: d.draft.content,
        draft: null,
        status: 'conflict',
        message: '草稿保存后磁盘文件已有变动。请另存副本，或重新载入磁盘版本。',
      });
      return;
    }
    if (accept) edit(path, d.draft.content);
    else {
      await request('draft', { root, method: 'DELETE', body: { path } });
      storeValue(draftKey(root, path), null);
    }
    patch(path, { draft: null });
  }
  async function reload(path: string) {
    const root = workspaceRef.current!.root;
    const d = await request<FileData>('file', { root, path });
    await request('draft', { method: 'DELETE', root, body: { path } });
    storeValue(draftKey(root, path), null);
    patch(path, { ...d, saved: d.content, status: 'saved', draft: null, message: undefined });
  }
  async function mutate(
    route: 'entry',
    method: string,
    body: { path: string; newPath?: string; type?: string; content?: string },
  ) {
    const root = workspaceRef.current!.root;
    await flush();
    await request(route, { method, root, body });
    if (method === 'PATCH' || method === 'DELETE') {
      const affected = (path: string) => path === body.path || path.startsWith(body.path + '/');
      const remap = (path: string) => body.newPath + path.slice(body.path.length);
      const next =
        method === 'PATCH'
          ? docs.current.map((d) => (affected(d.path) ? { ...d, path: remap(d.path) } : d))
          : docs.current.filter((d) => !affected(d.path));
      update(next);
      if (affected(active)) setActive(method === 'PATCH' ? remap(active) : (next[0]?.path ?? ''));
    }
    await refresh();
    if (method === 'POST' && body.type === 'file') await open(body.path);
  }
  async function saveCopy(path: string, newPath: string) {
    const root = workspaceRef.current!.root,
      d = get(path);
    if (!d) return;
    await request('entry', {
      root,
      method: 'POST',
      body: { path: newPath, type: 'file', content: d.content },
    });
    await refresh();
    await reload(path);
    await open(newPath);
  }
  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => {
      if (docs.current.some((d) => d.content !== d.saved)) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', leave);
    return () => window.removeEventListener('beforeunload', leave);
  }, []);
  return {
    workspace,
    documents,
    active,
    setActive,
    open,
    boot,
    bootError,
    loading,
    edit,
    save,
    flush,
    refresh,
    switchTo,
    close,
    recover,
    reload,
    mutate,
    saveCopy,
    patch,
    get,
  };
}
