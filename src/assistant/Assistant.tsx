import { useEffect, useRef, useState } from 'react';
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

type Provider = 'ollama' | 'custom';
type Skill = { id: string; name: string; prompt: string };
type Settings = {
  provider: Provider;
  endpoints: Record<Provider, string>;
  models: Record<Provider, string>;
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
  if (!res.ok) throw new Error(data.error || '助手请求失败');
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

export default function Assistant({ text, selectionRange, docKey, onApply, onClose }: Props) {
  const [config, setConfig] = useState<Settings | null>(null),
    [page, setPage] = useState<'edit' | 'settings' | 'skills'>('edit');
  const [provider, setProvider] = useState<Provider>('ollama'),
    [endpoint, setEndpoint] = useState(''),
    [model, setModel] = useState(''),
    [key, setKey] = useState(''),
    [models, setModels] = useState<string[]>([]);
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
        setConfig(c);
        choose(c.provider, c);
      })
      .catch((e) => {
        if (!ac.signal.aborted) setError(message(e));
      });
    return () => {
      ac.abort();
      controller.current?.abort();
    };
  }, []);
  function choose(p: Provider, c: Settings) {
    setProvider(p);
    setEndpoint(c.endpoints[p]);
    setModel(c.models[p]);
    setKey('');
    setModels([]);
  }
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
  async function persist() {
    const c = await api<Settings>('settings', 'PUT', {
      provider,
      endpoint,
      model,
      ...(key ? { key } : {}),
    });
    setConfig(c);
    setKey('');
    return c;
  }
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
        },
        ac.signal,
      );
      setProposal({ original, start, end, replacement: data.replacement });
    } catch (e) {
      if (!ac.signal.aborted) setError(message(e));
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
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await persist();
                setPage('edit');
              });
            }}
          >
            <label>
              服务
              <select
                aria-label="服务"
                value={provider}
                onChange={(e) => config && choose(e.target.value as Provider, config)}
              >
                <option value="ollama">本机 Ollama</option>
                <option value="custom">自定义 API · OpenAI 兼容</option>
              </select>
            </label>
            <label>
              服务地址
              <input
                value={endpoint}
                onChange={(e) => setEndpoint(e.target.value)}
                placeholder={
                  provider === 'ollama' ? 'http://127.0.0.1:11434' : 'https://example.com/v1'
                }
                required
              />
            </label>
            {provider === 'custom' && (
              <label>
                API 密钥
                <input
                  type="password"
                  autoComplete="off"
                  value={key}
                  placeholder={config?.hasKey ? '本次运行已配置' : '仅保留在本次运行内存中'}
                  onChange={(e) => setKey(e.target.value)}
                />
              </label>
            )}
            <label>
              模型
              <input
                aria-label="模型"
                list="ai-models"
                value={model}
                placeholder="输入模型名称或读取列表"
                onChange={(e) => setModel(e.target.value)}
              />
              <datalist id="ai-models">
                {models.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </datalist>
            </label>
            <button
              type="button"
              disabled={working}
              onClick={() =>
                void run(async () => {
                  await persist();
                  const d = await api<{ models: string[] }>('models');
                  setModels(d.models);
                  if (!d.models.length) throw Error('服务没有列出模型，可手动输入。');
                  if (!model) setModel(d.models[0]);
                })
              }
            >
              <RefreshCw size={14} />
              读取模型列表
            </button>
            {models.length > 0 && (
              <label>
                可用模型
                <select value={model} onChange={(e) => setModel(e.target.value)}>
                  {models.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
            )}
            <button className="ai-primary" disabled={working}>
              保存连接
            </button>
          </form>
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
            <button className="ai-model" onClick={() => setPage('settings')}>
              <span className="ai-dot" />
              {config?.models[config.provider] || '连接模型'}
              <Settings2 size={13} />
            </button>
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
                disabled={!config?.models[config.provider] || !range || range.start === range.end}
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
