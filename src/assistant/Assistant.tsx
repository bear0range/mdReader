import { useCallback, useEffect, useRef, useState } from 'react';
import { diffWordsWithSpace } from 'diff';
import {
  ArrowUp,
  Check,
  ChevronLeft,
  Plus,
  RefreshCw,
  Settings2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import './assistant.css';

type Provider = {
  id: string;
  name: string;
  endpoint: string;
  models: string[];
  editableEndpoint: boolean;
  requiresKey: boolean;
  supportsModelList: boolean;
};
type Skill = { id: string; name: string; prompt: string };
type Settings = {
  provider: string;
  providers: Provider[];
  endpoints: Record<string, string>;
  models: Record<string, string>;
  keyedProviders: string[];
  keyStorage: 'windows-dpapi' | 'session';
  hasKey: boolean;
  skills: Skill[];
};
type Props = {
  text: string;
  selection: string;
  selectionRange?: { start: number; end: number } | null;
  docKey: string;
  onApply: (s: string) => void;
  onClose: () => void;
};
type Proposal = { original: string; start: number; end: number; replacement: string };
type ConnectionDraft = { provider: string; endpoint?: string; key?: string };
async function api<T>(
  route: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch('/api/ai/' + route, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || '助手请求失败'), { status: res.status });
  return data;
}
const intents = [
  { id: 'rewrite', name: '润色选区', prompt: '润色选区，使表达清楚自然，保留原意与段落结构。' },
  {
    id: 'format',
    name: '全文排版',
    prompt: '优化整篇文稿的 Markdown 标题层级、段落、列表和空行。保留所有事实与信息。',
  },
];
const message = (e: unknown) => (e instanceof Error ? e.message : '操作失败');

function ModelConnection({
  config,
  onSaved,
}: {
  config: Settings;
  onSaved: (next: Settings) => void;
}) {
  const [providerId, setProviderId] = useState(config.provider);
  const provider = config.providers.find((p) => p.id === providerId)!;
  const [endpoint, setEndpoint] = useState(config.endpoints[providerId] ?? provider.endpoint);
  const [model, setModel] = useState(config.models[providerId] || provider.models[0] || '');
  const [manual, setManual] = useState(false);
  const [key, setKey] = useState('');
  const [forgetKey, setForgetKey] = useState(false);
  const [fetched, setFetched] = useState<string[] | null>(null);
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState<'models' | 'save' | null>(null);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const accountModels = fetched ?? [];
  const accountIds = new Set(accountModels);
  const presets = provider.models.filter((id) => !accountIds.has(id));
  const hasChoices = presets.length > 0 || accountModels.length > 0;
  const showSearch = accountModels.length + presets.length > 20;
  const search = showSearch ? query.trim().toLowerCase() : '';
  const matches = (id: string) => id.toLowerCase().includes(search);
  const accountOptions = search ? accountModels.filter(matches) : accountModels;
  const presetOptions = search ? presets.filter(matches) : presets;
  const matchCount = accountOptions.length + presetOptions.length;
  const keepSelection =
    model && !manual && !accountOptions.includes(model) && !presetOptions.includes(model);
  const sameEndpoint = !provider.editableEndpoint || endpoint === config.endpoints[providerId];
  const hasKey = sameEndpoint && config.keyedProviders.includes(providerId);
  const missingKey = provider.requiresKey && !key.trim() && (!hasKey || forgetKey);
  const canRead =
    (!missingKey || providerId === 'openrouter') &&
    (!provider.editableEndpoint || !!endpoint.trim());
  const saving = pending === 'save';
  const persistent = config.keyStorage === 'windows-dpapi';
  const autoRead =
    provider.supportsModelList &&
    !provider.editableEndpoint &&
    !key &&
    !forgetKey &&
    (hasKey || providerId === 'openrouter');

  const readModels = useCallback(async (draft: ConnectionDraft, ac: AbortController) => {
    request.current?.abort();
    request.current = ac;
    setPending('models');
    setError('');
    try {
      const result = await api<{ models: string[] }>('models', 'POST', draft, ac.signal);
      if (ac.signal.aborted) return;
      setFetched(result.models);
      setModel((current) => current || result.models[0] || '');
    } catch (e) {
      if (!ac.signal.aborted) setError(message(e) + ' 可继续选择已有型号或输入模型 ID。');
    } finally {
      if (!ac.signal.aborted) setPending(null);
    }
  }, []);

  useEffect(() => {
    if (!autoRead) return;
    const ac = new AbortController();
    void readModels({ provider: providerId }, ac);
    return () => ac.abort();
  }, [autoRead, providerId, readModels]);

  function resetDiscovery() {
    request.current?.abort();
    setPending(null);
    setError('');
    setFetched(null);
    setQuery('');
    setForgetKey(false);
  }

  function choose(id: string) {
    const next = config.providers.find((p) => p.id === id)!;
    resetDiscovery();
    setProviderId(id);
    setEndpoint(config.endpoints[id] ?? next.endpoint);
    setModel(config.models[id] || next.models[0] || '');
    setManual(false);
    setKey('');
  }

  function draft(): ConnectionDraft {
    return {
      provider: providerId,
      ...(provider.editableEndpoint ? { endpoint: endpoint.trim() } : {}),
      ...(forgetKey ? { key: '' } : key.trim() ? { key: key.trim() } : {}),
    };
  }

  async function save() {
    request.current?.abort();
    const ac = new AbortController();
    request.current = ac;
    setPending('save');
    setError('');
    try {
      const next = await api<Settings>(
        'settings',
        'PUT',
        { ...draft(), model: model.trim() },
        ac.signal,
      );
      if (!ac.signal.aborted) onSaved(next);
    } catch (e) {
      if (!ac.signal.aborted) setError(message(e));
    } finally {
      if (!ac.signal.aborted) setPending(null);
    }
  }

  return (
    <form
      className="ai-connection"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label>
        服务商
        <select
          aria-label="服务"
          value={providerId}
          disabled={saving}
          onChange={(e) => choose(e.target.value)}
        >
          {config.providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {provider.editableEndpoint && (
        <label>
          服务地址
          <input
            type="url"
            value={endpoint}
            required
            disabled={saving}
            placeholder={provider.endpoint || 'https://example.com/v1'}
            onChange={(e) => {
              resetDiscovery();
              setKey('');
              setEndpoint(e.target.value);
            }}
          />
        </label>
      )}
      {showSearch && (
        <label>
          筛选模型
          <input
            type="search"
            aria-label="筛选模型"
            placeholder="输入模型名称或 ID 片段"
            value={query}
            disabled={saving}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault();
            }}
            onChange={(e) => setQuery(e.target.value)}
          />
          {search && (
            <small role="status">
              {matchCount ? matchCount + ' 个匹配型号' : '没有匹配的模型'}
            </small>
          )}
        </label>
      )}
      {hasChoices && (
        <label>
          模型
          <select
            aria-label="模型"
            value={manual ? '' : model}
            disabled={saving}
            onChange={(e) => {
              setModel(e.target.value);
              setManual(!e.target.value);
            }}
          >
            {accountOptions.length > 0 && (
              <optgroup label="服务返回的模型">
                {accountOptions.map((id) => (
                  <option key={id}>{id}</option>
                ))}
              </optgroup>
            )}
            {presetOptions.length > 0 && (
              <optgroup label="内置型号">
                {presetOptions.map((id) => (
                  <option key={id}>{id}</option>
                ))}
              </optgroup>
            )}
            {keepSelection && (
              <optgroup label="当前选择">
                <option>{model}</option>
              </optgroup>
            )}
            <option value="">输入其他模型 ID…</option>
          </select>
        </label>
      )}
      {(!hasChoices || manual) && (
        <label>
          {hasChoices ? '模型 ID' : '模型'}
          <input
            aria-label={hasChoices ? '模型 ID' : '模型'}
            value={model}
            maxLength={200}
            required
            disabled={saving}
            placeholder={providerId === 'ollama' ? '已在本机安装的模型名称' : '服务商提供的模型 ID'}
            onChange={(e) => setModel(e.target.value)}
          />
        </label>
      )}
      {(provider.requiresKey || providerId === 'custom') && (
        <div className="ai-key-field">
          <div className="ai-key-label">
            <label htmlFor="ai-provider-key">
              <span>
                API 密钥{!provider.requiresKey && <span className="ai-optional">选填</span>}
              </span>
            </label>
            {hasKey && (
              <button
                type="button"
                className="ai-link"
                disabled={saving}
                onClick={() => {
                  resetDiscovery();
                  setForgetKey(!forgetKey);
                  setKey('');
                }}
              >
                {forgetKey ? '撤销删除' : '删除密钥'}
              </button>
            )}
          </div>
          <input
            id="ai-provider-key"
            type="password"
            aria-label="API 密钥"
            aria-describedby="ai-key-state"
            autoComplete="off"
            spellCheck={false}
            placeholder={hasKey ? '输入新密钥以替换' : '输入该服务的 API 密钥'}
            disabled={saving}
            value={key}
            maxLength={4096}
            onChange={(e) => {
              resetDiscovery();
              setKey(e.target.value);
            }}
          />
          <small id="ai-key-state" role="status">
            {forgetKey
              ? '保存连接后将删除此密钥。'
              : key.trim()
                ? hasKey
                  ? '新密钥待保存，将替换原密钥。'
                  : '新密钥待保存。'
                : hasKey
                  ? persistent
                    ? '已保存到本机'
                    : '本次运行已配置'
                  : persistent
                    ? '保存连接时，Windows 将为当前用户加密保存密钥。'
                    : '密钥仅在本次运行期间有效。'}
          </small>
        </div>
      )}
      {provider.supportsModelList && (
        <div className="ai-discovery">
          <button
            type="button"
            className="ai-link"
            disabled={!!pending || !canRead}
            title={
              canRead
                ? '从所选服务读取可用模型'
                : missingKey
                  ? '请先填写该服务的 API 密钥'
                  : '请先填写服务地址'
            }
            onClick={() => void readModels(draft(), new AbortController())}
          >
            <RefreshCw size={13} />
            {pending === 'models' ? '正在读取模型…' : '读取模型列表'}
          </button>
          {fetched && (
            <small role="status">
              {fetched.length
                ? '已读取 ' + fetched.length + ' 个模型'
                : '服务未返回模型，可手动输入模型 ID。'}
            </small>
          )}
        </div>
      )}
      {error && (
        <p className="ai-error" role="alert">
          {error}
        </p>
      )}
      <button className="ai-primary" disabled={saving || !model.trim()}>
        {saving ? '正在保存…' : '保存连接'}
      </button>
    </form>
  );
}

export default function Assistant({ text, selectionRange, docKey, onApply, onClose }: Props) {
  const [config, setConfig] = useState<Settings | null>(null),
    [page, setPage] = useState<'edit' | 'settings' | 'skills'>('edit');
  const [intent, setIntent] = useState('rewrite'),
    [instruction, setInstruction] = useState(''),
    [skill, setSkill] = useState<Skill>({ id: '', name: '', prompt: '' });
  const [proposal, setProposal] = useState<Proposal | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [working, setWorking] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    api<Settings>('settings', 'GET', undefined, ac.signal)
      .then((c) => {
        if (!ac.signal.aborted) setConfig(c);
      })
      .catch((e) => {
        if (!ac.signal.aborted) setError(message(e));
      });
    return () => {
      ac.abort();
      controller.current?.abort();
    };
  }, []);
  async function run(action: () => Promise<void>) {
    setWorking(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(message(e));
    } finally {
      setWorking(false);
    }
  }
  const activeProvider = config?.providers.find((p) => p.id === config.provider);
  const needsKey = activeProvider?.requiresKey && !config?.hasKey;
  const skills = config?.skills ?? [];
  const selectedIntent = [...intents, ...skills].find((s) => s.id === intent) ?? intents[0];
  const range = intent === 'format' ? { start: 0, end: text.length } : selectionRange;
  async function generate() {
    if (!config || !range || range.start === range.end) return;
    const original = text,
      { start, end } = range,
      ac = new AbortController();
    controller.current = ac;
    setBusy(true);
    setError('');
    setProposal(null);
    try {
      const data = await api<{ replacement: string }>(
        'generate',
        'POST',
        {
          target: original.slice(start, end),
          context:
            intent === 'format'
              ? ''
              : original.slice(Math.max(0, start - 1800), start) +
                '〔选区〕' +
                original.slice(end, end + 1800),
          instruction: selectedIntent.prompt + (instruction ? '\n' + instruction : ''),
          connection: {
            provider: config.provider,
            model: config.models[config.provider],
            endpoint: config.endpoints[config.provider],
          },
        },
        ac.signal,
      );
      setProposal({ original, start, end, replacement: data.replacement });
    } catch (e) {
      if (!ac.signal.aborted) {
        setError(message(e));
        if (e instanceof Error && 'status' in e && e.status === 409) {
          try {
            setConfig(await api<Settings>('settings', 'GET', undefined, ac.signal));
          } catch (refreshError) {
            if (!ac.signal.aborted) setError(message(refreshError));
          }
        }
      }
    } finally {
      setBusy(false);
    }
  }
  async function saveSkill() {
    setConfig(await api<Settings>('skills', 'POST', { ...skill, id: skill.id || undefined }));
    setSkill({ id: '', name: '', prompt: '' });
  }
  const titled = page === 'settings' ? '模型连接' : page === 'skills' ? '自定义 Skill' : '写作助手';
  const stale = proposal?.original !== text;
  return (
    <aside className="ai-pane" aria-label="写作助手">
      <header>
        <div>
          {page === 'edit' ? (
            <Sparkles size={17} />
          ) : (
            <button
              title="返回助手"
              onClick={() => {
                setPage('edit');
                setError('');
              }}
            >
              <ChevronLeft />
            </button>
          )}
          <strong>{titled}</strong>
        </div>
        <div>
          {page === 'edit' && (
            <button
              title="模型设置"
              aria-label="模型设置"
              disabled={busy}
              onClick={() => {
                setPage('settings');
                setError('');
              }}
            >
              <Settings2 />
            </button>
          )}
          <button title="关闭助手" onClick={onClose}>
            <X />
          </button>
        </div>
      </header>
      <div className="ai-scroll">
        {page === 'settings' ? (
          config ? (
            <ModelConnection
              config={config}
              onSaved={(next) => {
                setConfig(next);
                setPage('edit');
              }}
            />
          ) : (
            !error && <small role="status">正在读取模型设置…</small>
          )
        ) : page === 'skills' ? (
          <>
            <div className="ai-skills">
              {skills.map((s) => (
                <div key={s.id}>
                  <button onClick={() => setSkill(s)}>{s.name}</button>
                  <button
                    title={'删除 ' + s.name}
                    onClick={() =>
                      void run(async () => {
                        setConfig(await api<Settings>('skills', 'DELETE', { id: s.id }));
                        setSkill({ id: '', name: '', prompt: '' });
                        if (intent === s.id) setIntent('rewrite');
                      })
                    }
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(saveSkill);
              }}
            >
              <label>
                技能名称
                <input
                  required
                  maxLength={64}
                  value={skill.name}
                  onChange={(e) => setSkill({ ...skill, name: e.target.value })}
                />
              </label>
              <label>
                编辑指令
                <textarea
                  required
                  maxLength={4000}
                  value={skill.prompt}
                  rows={5}
                  onChange={(e) => setSkill({ ...skill, prompt: e.target.value })}
                />
              </label>
              <button className="ai-primary" disabled={working}>
                {skill.id ? '保存修改' : '添加技能'}
              </button>
              {skill.id && (
                <button type="button" onClick={() => setSkill({ id: '', name: '', prompt: '' })}>
                  <Plus size={14} />
                  新技能
                </button>
              )}
            </form>
          </>
        ) : (
          <>
            <button
              className="ai-model"
              disabled={busy}
              onClick={() => {
                setPage('settings');
                setError('');
              }}
            >
              <span className="ai-dot" />
              {config?.models[config.provider] || '连接模型'}
              <Settings2 size={13} />
            </button>
            {needsKey && (
              <button
                className="ai-key-prompt ai-link"
                onClick={() => {
                  setPage('settings');
                  setError('');
                }}
              >
                填写 {activeProvider?.name} 的 API 密钥
              </button>
            )}
            <label>
              编辑任务
              <select
                aria-label="编辑任务"
                value={intent}
                disabled={busy}
                onChange={(e) => {
                  setIntent(e.target.value);
                  setProposal(null);
                }}
              >
                {[...intents, ...skills].map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <button className="ai-link" onClick={() => setPage('skills')}>
              管理自定义 Skill
            </button>
            <div className="ai-scope">
              <span>{intent === 'format' ? '整篇文稿' : '当前选区'}</span>
              <strong>
                {range
                  ? text.slice(range.start, range.end).slice(0, 160) || '请先输入内容'
                  : '在正文中选择需要修改的文字'}
              </strong>
            </div>
            <label>
              补充要求
              <textarea
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                placeholder="例如，保留术语并精简长句"
                maxLength={1800}
                rows={3}
              />
            </label>
            <small>
              生成时将{intent === 'format' ? '全文' : '选区及相邻上下文'}发送至{' '}
              {config?.endpoints[config.provider] || '已配置的服务'}。
            </small>
            {busy ? (
              <button onClick={() => controller.current?.abort()}>取消生成</button>
            ) : (
              <button
                className="ai-primary"
                disabled={
                  needsKey ||
                  !config?.models[config.provider] ||
                  !range ||
                  range.start === range.end
                }
                onClick={() => void generate()}
              >
                <ArrowUp size={15} />
                生成修改建议
              </button>
            )}
            {proposal && (
              <section className="ai-proposal">
                <h3>修改预览</h3>
                <div className="ai-diff">
                  {diffWordsWithSpace(
                    proposal.original.slice(proposal.start, proposal.end),
                    proposal.replacement,
                    { timeout: 300 },
                  )?.map((p, i) =>
                    p.added ? (
                      <ins key={i}>{p.value}</ins>
                    ) : p.removed ? (
                      <del key={i}>{p.value}</del>
                    ) : (
                      <span key={i}>{p.value}</span>
                    ),
                  ) ?? (
                    <>
                      <del>{proposal.original.slice(proposal.start, proposal.end)}</del>
                      <ins>{proposal.replacement}</ins>
                    </>
                  )}
                </div>
                {stale && <small>文稿已经变更，请重新生成建议。</small>}
                <div className="ai-actions">
                  <button
                    disabled={stale}
                    className="ai-primary"
                    onClick={() => {
                      if (stale) return;
                      onApply(
                        text.slice(0, proposal.start) +
                          proposal.replacement +
                          text.slice(proposal.end),
                      );
                      setProposal(null);
                    }}
                  >
                    <Check size={14} />
                    采纳
                  </button>
                  <button onClick={() => setProposal(null)}>放弃</button>
                </div>
              </section>
            )}
          </>
        )}
        {error && (
          <p className="ai-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <footer>{docKey}</footer>
    </aside>
  );
}
