import { useEffect, useMemo, useState } from 'react';
import ChatPanel from './ChatPanel';
import DailyInfo from './DailyInfo';
import LoginEntrance from './LoginEntrance';
import MemberStatusPanel from './MemberStatusPanel';
import PhoneBinding from './PhoneBinding';
import SettingsPanel from './SettingsPanel';
import type { AuthUser, EngineStatus } from './types';

function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function phaseText(status: EngineStatus): string {
  switch (status.phase) {
    case 'counting':
      return '计时中';
    case 'waiting':
      return '等待受监控应用出现';
    case 'before':
      return '还没到今天的时段';
    case 'after':
      return '不在今天的时段内';
    case 'ended':
      return '今日时段已结束，未到阈值的累计已作废';
    default:
      return '等待开始';
  }
}

function phaseClass(status: EngineStatus): string {
  return status.phase === 'counting' ? 'badge badge-counting' : 'badge badge-idle';
}

function formatSpan(seconds: number): string {
  return seconds < 60
    ? `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)} 秒`
    : seconds % 60 === 0
      ? `${Math.round(seconds / 60)} 分钟`
      : `${Number((seconds / 60).toFixed(2))} 分钟`;
}

interface DashboardProps {
  user: AuthUser;
  onSignedOut: () => void;
}

export default function Dashboard({ user, onSignedOut }: DashboardProps) {
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showPhoneBind, setShowPhoneBind] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    let mounted = true;
    window.reminder.getStatus().then((initial) => {
      if (mounted && initial) setStatus(initial);
    });
    const unsubscribe = window.reminder.onStatus((next) => {
      if (mounted) setStatus(next);
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const tipsSummary = useMemo(() => {
    if (!status) return '读取中…';
    return `每 ${formatSpan(status.promptIntervalSeconds)} 一次轻轻提示；累计 ${formatSpan(
      status.popupThresholdSeconds,
    )} 后转为强提醒`;
  }, [status]);

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await window.reminder.authSignOut();
      onSignedOut();
    } finally {
      setSigningOut(false);
    }
  }

  if (!status) {
    return <main className="app-shell loading">正在读取本地计时…</main>;
  }

  const inCounting = status.phase === 'counting';
  const avatar = (user.displayName || user.username || '友').trim().slice(0, 1);

  return (
    <main className="app-shell">
      <div className="app-frame">
        <header className="app-header">
          <div>
            <h1>墙钟</h1>
            <p className="sub">关闭窗口会缩到系统托盘，计时不中断。</p>
          </div>
          <div className="header-side">
            <div className="user-chip">
              <span className="user-avatar" aria-hidden="true">{avatar}</span>
              <span className="user-meta">
                <span className="user-name">{user.displayName || user.username}</span>
                <span className="user-account">@{user.username}</span>
              </span>
              <button className="chat-button" type="button" onClick={() => setChatOpen(true)}>
                聊天室
                {unreadCount > 0 ? <span className="unread-badge">{unreadCount > 99 ? '99+' : unreadCount}</span> : null}
              </button>
              <button className="chat-button" type="button" onClick={() => setShowPhoneBind(true)}>
                绑定手机号
              </button>
              {user.isAdmin ? (
                <button className="admin-button" type="button" onClick={() => setShowSettings(true)}>
                  管理员设置
                </button>
              ) : null}
              <button className="logout-button" type="button" onClick={handleSignOut} disabled={signingOut}>
                {signingOut ? '退出中…' : '退出登录'}
              </button>
            </div>
          </div>
        </header>

        <section className={`hero ${inCounting ? 'hero-counting' : ''}`}>
          <div className="hero-top">
            <span className="hero-label">今日累计运行时长 · {status.dateKey}</span>
            <span className={phaseClass(status)}>
              <span className="dot" />
              {phaseText(status)}
            </span>
          </div>
          <div className="clock">{formatClock(status.accumulatedMs)}</div>
          <div className="hero-meta">
            <span>时段 {status.windowStart} – {status.windowEnd}</span>
          </div>
          <DailyInfo />
        </section>

        <MemberStatusPanel user={user} />

        <section className={`grid ${user.isAdmin ? '' : 'grid--single'}`}>
          <article className="panel">
            <h2>计时规则</h2>
            <p className="rule-line">
              {status.watchedApps.length || !user.isAdmin ? tipsSummary : '先在配置里添加受监控应用，才会开始累计。'}
            </p>
            <p className="hint">只累计时段内真正可见、未被遮挡的运行时间。</p>
          </article>

          {user.isAdmin ? (
            <article className="panel">
              <h2>受监控应用</h2>
              {status.watchedApps.length ? (
                <div className="chips">
                  {status.watchedApps.map((app) => (
                    <span className="chip" key={app}>{app}</span>
                  ))}
                </div>
              ) : (
                <p className="empty">（空）</p>
              )}
            </article>
          ) : null}
        </section>
      </div>
      <LoginEntrance />
      <ChatPanel user={user} open={chatOpen} onClose={() => setChatOpen(false)} onUnreadChange={setUnreadCount} />
      {showSettings ? <SettingsPanel onClose={() => setShowSettings(false)} /> : null}
      {showPhoneBind ? <PhoneBinding onClose={() => setShowPhoneBind(false)} /> : null}
    </main>
  );
}
