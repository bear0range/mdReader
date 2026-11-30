import { useEffect, useId, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, FormEvent, ReactNode } from 'react';
import { X } from 'lucide-react';

const macKeyboard = /Mac|iPad|iPhone/.test(navigator.platform);

export function shortcutText(keys: string) {
  return keys.replaceAll('Mod', macKeyboard ? '⌘' : 'Ctrl').replaceAll('Escape', 'Esc');
}

export function shortcutHint(name: string, keys: string) {
  return {
    title: name + ' (' + keys.split(' ').map(shortcutText).join(' / ') + ')',
    'aria-keyshortcuts': keys.replaceAll('Mod', macKeyboard ? 'Meta' : 'Control'),
  };
}

export function IconButton({
  label,
  shortcut,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  shortcut?: string;
  children: ReactNode;
}) {
  const hint = shortcut
    ? shortcutHint(props.title ?? label, shortcut)
    : { title: props.title ?? label };
  const button = (
    <button
      type="button"
      {...props}
      className={['icon-button', props.className].filter(Boolean).join(' ')}
      aria-label={label}
      {...hint}
    >
      {children}
    </button>
  );
  if (props.disabled && shortcut) {
    return (
      <span className="disabled-shortcut" title={hint.title}>
        {button}
      </span>
    );
  }
  return button;
}
export function Brand() {
  return (
    <div className="brand">
      <svg viewBox="0 0 36 36" width="34" height="34" aria-hidden="true" fill="currentColor">
        <path d="M5 7.5c4.8-.7 9.1.8 13 4.1v17.3c-4-3.3-8.4-4.7-13-4.1z" />
        <path d="M20.4 11.8c3.2-3.4 6.8-5.6 10.6-6.5v17.4c-3.7 1.1-7.2 3.2-10.6 6.3z" />
        <path d="M8.8 4.6c3.2.1 6.3 1.3 9.2 3.4v1.8c-3.2-2.2-6.2-3.5-9.2-3.8z" />
      </svg>
      <span>墨页</span>
      <em>Mòyè</em>
    </div>
  );
}

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const holder = useRef<HTMLDivElement>(null),
    close = useRef(onClose),
    id = useId();
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const element = holder.current!;
    const focusable = () =>
      Array.from(
        element.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]',
        ),
      ).filter((el) => el.offsetParent !== null);
    (element.querySelector<HTMLElement>('[data-autofocus]') ?? focusable()[0])?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = focusable(),
        first = items[0],
        last = items.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    element.addEventListener('keydown', key);
    return () => {
      element.removeEventListener('keydown', key);
      previous?.focus();
    };
  }, []);
  return (
    <div
      className="overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={holder} role="dialog" aria-modal="true" aria-labelledby={id} className="modal">
        <header>
          <h2 id={id}>{title}</h2>
          <IconButton label="关闭对话框" shortcut="Escape" onClick={onClose}>
            <X />
          </IconButton>
        </header>
        {children}
      </div>
    </div>
  );
}
export function ActionDialog({
  title,
  onClose,
  label,
  initial = '',
  note,
  submitText = '确定',
  danger = false,
  onSubmit,
  options,
  onBrowse,
}: {
  title: string;
  onClose: () => void;
  label?: string;
  initial?: string;
  note?: string;
  submitText?: string;
  danger?: boolean;
  onSubmit: (value: string) => Promise<void>;
  options?: string[];
  onBrowse?: () => Promise<string | null>;
}) {
  const [value, setValue] = useState(initial),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null),
    id = useId();
  useEffect(() => {
    if (input.current) {
      input.current.focus();
      const end = initial.lastIndexOf('.');
      input.current.setSelectionRange(0, end > 0 ? end : initial.length);
    }
  }, [initial]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit(value.trim());
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  async function browse() {
    if (!onBrowse) return;
    setBusy(true);
    setError('');
    try {
      const selected = await onBrowse();
      if (selected) setValue(selected);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={title}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form onSubmit={submit}>
        {note && <p className="dialog-note">{note}</p>}
        {label && (
          <label className="field-label">
            {label}
            <input
              required
              ref={input}
              data-autofocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
              list={options?.length ? id : undefined}
              disabled={busy}
            />
            {!!options?.length && (
              <datalist id={id}>
                {options.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            )}
          </label>
        )}
        {onBrowse && (
          <button type="button" className="btn" onClick={() => void browse()} disabled={busy}>
            浏览文件夹…
          </button>
        )}
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <footer>
          <button
            type="button"
            className="btn"
            {...shortcutHint('取消', 'Escape')}
            onClick={onClose}
            disabled={busy}
          >
            取消
          </button>
          <button
            className={'btn ' + (danger ? 'danger' : 'primary')}
            disabled={busy || (!!label && !value.trim())}
          >
            {busy ? '处理中…' : submitText}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
export function Popover({
  children,
  close,
  className = '',
}: {
  children: ReactNode;
  close: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null),
    callback = useRef(close);
  callback.current = close;
  useEffect(() => {
    const blur = (event: PointerEvent) => {
      if (!ref.current?.parentElement?.contains(event.target as Node)) callback.current();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') callback.current();
    };
    document.addEventListener('pointerdown', blur);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', blur);
      document.removeEventListener('keydown', key);
    };
  }, []);
  return (
    <div className={'popover ' + className} ref={ref}>
      {children}
    </div>
  );
}
