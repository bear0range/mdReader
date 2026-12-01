import { useEffect, useState } from 'react';
import { ArrowDownToLine, CheckCircle2, KeyRound, X } from 'lucide-react';
import { IconButton } from '../app/Controls';
import { useUpdates } from './UpdateProvider';
import type { ReleaseStatus } from './UpdateProvider';
import './updates.css';

const storageKey = 'moye.update.receipts.v1';
function announcement(status?: ReleaseStatus) {
  if (!status) return null;
  const version = status.availableVersion;
  if (status.state === 'available') {
    return {
      key: 'available:' + version,
      icon: ArrowDownToLine,
      title: version ? '发现新版本 ' + version : '发现新版本',
      detail: '可在设置中下载并安装，当前文稿可以继续编辑。',
    };
  }
  if (status.state === 'ready') {
    return {
      key: 'ready:' + version,
      icon: CheckCircle2,
      title: version ? '墨页 ' + version + ' 已就绪' : '墨页更新已就绪',
      detail: '完成手头的编辑后，关闭所有墨页窗口并重新打开即可使用新版。',
    };
  }
  if (
    status.state === 'error' &&
    ['auth_required', 'auth_invalid', 'access_denied', 'release_not_found'].includes(
      status.errorCode ?? '',
    )
  ) {
    return {
      key: 'github-access:' + status.errorCode,
      icon: KeyRound,
      title: '更新渠道需要确认',
      detail: status.message,
    };
  }
  return null;
}
function readReceipts(): string[] {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(value)
      ? value.filter((key): key is string => typeof key === 'string').slice(-16)
      : [];
  } catch {
    return [];
  }
}

export default function UpdateNotice({
  dialogOpen,
  settingsOpen,
  onView,
}: {
  dialogOpen: boolean;
  settingsOpen: boolean;
  onView: () => void;
}) {
  const { status } = useUpdates();
  const notice = announcement(status);
  const key = notice?.key;
  const [seen, setSeen] = useState(readReceipts);

  function acknowledge(key: string) {
    setSeen((previous) => (previous.includes(key) ? previous : [...previous.slice(-15), key]));
  }
  useEffect(() => {
    // Store only the notification type and version for this window's lifetime.
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(seen));
    } catch {
      /* Memory still deduplicates. */
    }
  }, [seen]);
  useEffect(() => {
    if (settingsOpen && key) acknowledge(key);
  }, [settingsOpen, key]);

  if (dialogOpen || !notice || seen.includes(notice.key)) return null;
  const Icon = notice.icon;
  return (
    <aside className="update-notice" aria-label="应用更新通知">
      <Icon aria-hidden="true" size={19} />
      <div>
        <div role="status">
          <strong>{notice.title}</strong>
          <p>{notice.detail}</p>
        </div>
        <button
          className="btn"
          type="button"
          onClick={() => {
            acknowledge(notice.key);
            onView();
          }}
        >
          查看更新
        </button>
      </div>
      <IconButton
        label="关闭更新通知"
        title="关闭此次更新提示"
        onClick={() => acknowledge(notice.key)}
      >
        <X />
      </IconButton>
    </aside>
  );
}
