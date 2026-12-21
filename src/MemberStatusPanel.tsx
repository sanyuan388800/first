import { useEffect, useState } from 'react';
import type { AuthUser, MemberStatus } from './types';

const OFFLINE_AFTER_MS = 15000;

function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function localDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isMemberOnline(member: MemberStatus, now: number): boolean {
  if (!member.online) return false;
  const seen = Date.parse(member.lastSeenAt);
  return Number.isFinite(seen) && now - seen < OFFLINE_AFTER_MS;
}

function reminderText(member: MemberStatus, online: boolean): string {
  if (!online) return member.reminded ? '上次已提醒' : '上次未达阈值';
  if (member.reminded && member.thresholdReached) return '已达阈值 · 已提醒';
  if (member.reminded) return '已提醒';
  if (member.thresholdReached) return '已达阈值';
  return '未达阈值';
}

export default function MemberStatusPanel({ user }: { user: AuthUser }) {
  const [members, setMembers] = useState<MemberStatus[]>([]);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function poll() {
      try {
        const result = await window.reminder.listMemberStatuses();
        if (cancelled) return;
        if (result.ok) {
          setMembers(result.members);
          setError('');
        } else {
          setError(result.error);
        }
      } catch {
        if (!cancelled) setError('读取成员状态失败');
      } finally {
        if (!cancelled) setLoaded(true);
      }
    }
    void poll();
    const timer = setInterval(() => void poll(), 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [user.uid]);

  const now = Date.now();
  const today = localDateKey(new Date());
  const ordered = [...members].sort((a, b) => a.username.localeCompare(b.username));

  return (
    <section className="members-section" aria-label="成员状态">
      <div className="members-head">
        <h2>成员状态</h2>
      </div>
      {!loaded ? (
        <p className="members-empty">正在读取成员状态…</p>
      ) : error && ordered.length === 0 ? (
        <p className="members-empty">{error}，稍后自动重试</p>
      ) : ordered.length === 0 ? (
        <p className="members-empty">正在等待成员上线…</p>
      ) : (
        <div className="members-grid">
          {ordered.map((member) => {
            const devices = member.devices?.length ? member.devices : [member];
            const online = devices.some((device) => isMemberOnline(device, now));
            const mine = member.uid === user.uid;
            return (
              <article
                key={member.uid}
                className={`member-card ${online ? 'online' : 'offline'} ${mine ? 'mine' : ''}`}
              >
                <div className="member-head">
                  <span className="member-dot" aria-hidden="true" />
                  <strong className="member-name">{member.displayName || member.username || '成员'}</strong>
                  {mine ? <span className="member-you">我</span> : null}
                  <span className="member-presence">{online ? '在线' : '离线'}</span>
                </div>
                {devices.map((device) => {
                  const deviceOnline = isMemberOnline(device, now);
                  const accumulated = device.dateKey === today ? device.accumulatedMs : 0;
                  const deviceLabel = device.platform === 'android' ? device.deviceName || '手机' : '电脑';
                  const activity = deviceOnline
                    ? device.activeApp
                      ? `正在运行 ${device.activeApp}${device.counting ? '' : '（未计时）'}`
                      : '当前没有受监控应用在前台'
                    : '暂无实时状态';
                  return (
                    <div className="member-device" key={`${device.deviceId}-${device.platform}`}>
                      <div className="member-device-head">
                        <span className="member-device-name">{deviceLabel}</span>
                        {user.isAdmin ? <div className="member-activity">{activity}</div> : null}
                      </div>
                      <div className="member-stats">
                        <span>
                          {deviceOnline ? '今日累计' : '上次累计'} <b>{formatClock(accumulated)}</b>
                        </span>
                        <span
                          className={`member-reminder ${
                            device.reminded || device.thresholdReached ? 'warm' : ''
                          }`}
                        >
                          {reminderText(device, deviceOnline)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </article>
            );
          })}
        </div>
      )}
      {error && ordered.length > 0 ? <p className="members-error">{error}，自动重试中…</p> : null}
    </section>
  );
}
