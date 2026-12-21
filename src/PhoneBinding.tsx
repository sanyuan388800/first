import { useState, type FormEvent } from 'react';

interface PhoneBindingProps {
  onClose: () => void;
}

export default function PhoneBinding({ onClose }: PhoneBindingProps) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  async function sendCode() {
    if (sending || busy) return;
    setError('');
    setSending(true);
    try {
      const result = await window.reminder.requestPhoneBindCode(phone);
      if (result.ok) setSent(true);
      else setError(result.error);
    } catch {
      setError('发送验证码失败，请检查网络后重试');
    } finally {
      setSending(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !sent) return;
    setError('');
    setBusy(true);
    try {
      const result = await window.reminder.verifyPhoneBindCode(code);
      if (result.ok) setDone(true);
      else setError(result.error);
    } catch {
      setError('验证码验证失败，请检查网络后重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-backdrop" role="presentation" onClick={onClose}>
      <section
        className="settings-panel phone-bind-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="phone-bind-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="settings-head">
          <div>
            <h2 id="phone-bind-title">绑定手机号</h2>
          </div>
          <button className="settings-close" type="button" onClick={onClose} aria-label="关闭手机号绑定">
            ×
          </button>
        </header>
        {done ? (
          <div className="phone-bind-done">
            <p className="settings-saved" role="status">手机号绑定成功，Android 手机可以用该手机号的短信验证码登录同一个账号。</p>
            <div className="settings-actions">
              <button className="settings-cancel" type="button" onClick={onClose}>关闭</button>
            </div>
          </div>
        ) : (
          <>
            <p className="phone-bind-note">
              绑定后，Android 手机用该手机号接收短信验证码即可登录同一个账号；电脑端仍可用原来的账号密码登录。
            </p>
            <form className="settings-form" onSubmit={handleSubmit}>
              <label>
                手机号
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="请输入手机号，如 13800138000"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  disabled={busy || sending}
                />
              </label>
              <label>
                短信验证码
                <div className="phone-code-row">
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="请输入验证码"
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                    disabled={busy || sending}
                  />
                  <button
                    type="button"
                    className="settings-pick"
                    onClick={sendCode}
                    disabled={busy || sending || !phone.trim()}
                  >
                    {sending ? '发送中…' : sent ? '重新发送' : '获取验证码'}
                  </button>
                </div>
              </label>
              {error ? <div className="login-error" role="alert">{error}</div> : null}
              <div className="settings-actions">
                <button type="button" className="settings-cancel" onClick={onClose} disabled={busy}>取消</button>
                <button type="submit" className="login-submit settings-save" disabled={busy || sending || !sent}>
                  {busy ? '正在验证…' : '验证并绑定'}
                </button>
              </div>
            </form>
          </>
        )}
      </section>
    </div>
  );
}
