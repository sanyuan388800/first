import { useState, type FormEvent } from 'react';
import type { AuthUser } from './types';

interface LoginProps {
  onAuthenticated: (user: AuthUser) => void;
}

export default function Login({ onAuthenticated }: LoginProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      const result = await window.reminder.authSignIn(username, password);
      if (result.ok) {
        setPassword('');
        onAuthenticated(result.user);
      } else {
        setError(result.error);
      }
    } catch {
      setError('登录失败，请检查网络后重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login-shell">
      <section className="login-card">
        <aside className="login-brand">
          <div className="login-brand-top">
            <span className="login-brand-mark">休</span>
            <span className="login-brand-name">墙钟</span>
          </div>
          <p className="login-brand-copy">记录休闲应用的运行时间，到点轻轻提醒。</p>
        </aside>

        <section className="login-panel">
          <div className="login-heading">
            <h2>欢迎回来</h2>
            <p>用管理员为你创建的账号登录</p>
          </div>

          <form className="login-form" onSubmit={handleSubmit}>
            <label htmlFor="login-username">账号</label>
            <input
              id="login-username"
              name="username"
              type="text"
              autoComplete="username"
              placeholder="请输入账号"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              disabled={busy}
            />

            <label htmlFor="login-password">密码</label>
            <input
              id="login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="请输入密码"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={busy}
            />

            {error ? (
              <div className="login-error" role="alert">
                {error}
              </div>
            ) : null}

            <button className="login-submit" type="submit" disabled={busy}>
              {busy ? '正在登录…' : '登录'}
            </button>
          </form>

          <p className="login-note">账号由管理员创建，忘记密码请联系管理员。</p>
        </section>
      </section>
    </main>
  );
}
