import { useEffect, useState, type FormEvent } from 'react';
import type { EngineSettings } from './types';

const SOUND_OPTIONS = [
  { label: '系统通知（notify）', value: 'C:\\Windows\\Media\\notify.wav' },
  { label: '提示音（chimes）', value: 'C:\\Windows\\Media\\chimes.wav' },
  { label: '叮（ding）', value: 'C:\\Windows\\Media\\ding.wav' },
  { label: '系统通用通知', value: 'C:\\Windows\\Media\\Windows Notify System Generic.wav' },
  { label: '提醒（Exclamation）', value: 'C:\\Windows\\Media\\Windows Exclamation.wav' },
  { label: '消息轻推（Message Nudge）', value: 'C:\\Windows\\Media\\Windows Message Nudge.wav' },
  { label: '闹钟 01', value: 'C:\\Windows\\Media\\Alarm01.wav' },
];
const CUSTOM_SOUND = '__custom__';

function isPresetSound(value: string): boolean {
  return SOUND_OPTIONS.some((option) => option.value === value);
}

function minutesText(seconds: number): string {
  const minutes = seconds / 60;
  return Number.isInteger(minutes) ? String(minutes) : String(Number(minutes.toFixed(2)));
}

function splitLines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function splitApps(value: string): string[] {
  return value
    .split(/[\r\n,，]+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

interface SettingsPanelProps {
  onClose: () => void;
}

export default function SettingsPanel({ onClose }: SettingsPanelProps) {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [windowStart, setWindowStart] = useState('14:00');
  const [windowEnd, setWindowEnd] = useState('18:00');
  const [promptMinutes, setPromptMinutes] = useState('30');
  const [popupMinutes, setPopupMinutes] = useState('120');
  const [watchedAppsText, setWatchedAppsText] = useState('');
  const [lightTipsText, setLightTipsText] = useState('');
  const [strongTipsText, setStrongTipsText] = useState('');
  const [lightSound, setLightSound] = useState(SOUND_OPTIONS[0].value);
  const [strongSound, setStrongSound] = useState(SOUND_OPTIONS[4].value);

  function applySettings(settings: EngineSettings) {
    setWindowStart(settings.windowStart);
    setWindowEnd(settings.windowEnd);
    setPromptMinutes(minutesText(settings.promptIntervalSeconds));
    setPopupMinutes(minutesText(settings.popupThresholdSeconds));
    setWatchedAppsText(settings.watchedApps.join('\n'));
    setLightTipsText(settings.lightTips.join('\n'));
    setStrongTipsText(settings.strongTips.join('\n'));
    setLightSound(settings.lightSound);
    setStrongSound(settings.strongSound);
  }

  useEffect(() => {
    let mounted = true;
    window.reminder
      .getSettings()
      .then((settings) => {
        if (!mounted) return;
        if (settings) {
          applySettings(settings);
        } else {
          setError('没有读取到当前设置');
        }
        setLoading(false);
      })
      .catch(() => {
        if (mounted) {
          setError('读取当前设置失败');
          setLoading(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError('');
    setSaved(false);

    const promptIntervalMinutes = Number(promptMinutes);
    const popupThresholdMinutes = Number(popupMinutes);
    if (!Number.isInteger(promptIntervalMinutes) || promptIntervalMinutes <= 0) {
      setError('轻提醒间隔必须填写大于 0 的整数分钟');
      return;
    }
    if (!Number.isInteger(popupThresholdMinutes) || popupThresholdMinutes <= 0) {
      setError('强提醒阈值必须填写大于 0 的整数分钟');
      return;
    }
    if (popupThresholdMinutes < promptIntervalMinutes) {
      setError('强提醒阈值不能小于轻提醒间隔');
      return;
    }

    setBusy(true);
    try {
      const result = await window.reminder.saveSettings({
        windowStart,
        windowEnd,
        promptIntervalMinutes,
        popupThresholdMinutes,
        watchedApps: splitApps(watchedAppsText),
        lightTips: splitLines(lightTipsText),
        strongTips: splitLines(strongTipsText),
        lightSound,
        strongSound,
      });
      if (result.ok) {
        applySettings(result.settings);
        setSaved(true);
      } else {
        setError(result.error);
      }
    } catch {
      setError('保存到云端失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-backdrop" role="presentation" onClick={onClose}>
      <section
        className="settings-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="settings-head">
          <div>
            <h2 id="settings-title">全局提醒设置</h2>
          </div>
          <button className="settings-close" type="button" onClick={onClose} aria-label="关闭设置">
            ×
          </button>
        </header>

        {loading ? (
          <p className="settings-loading">正在读取当前设置…</p>
        ) : (
          <form className="settings-form" onSubmit={handleSubmit}>
            <div className="settings-grid two">
              <label>
                开始时间
                <input type="time" value={windowStart} onChange={(e) => setWindowStart(e.target.value)} disabled={busy} />
              </label>
              <label>
                结束时间
                <input type="time" value={windowEnd} onChange={(e) => setWindowEnd(e.target.value)} disabled={busy} />
              </label>
              <label>
                轻提醒间隔（分钟）
                <input type="number" min="1" step="1" inputMode="numeric" value={promptMinutes} onChange={(e) => setPromptMinutes(e.target.value)} disabled={busy} />
              </label>
              <label>
                强提醒阈值（累计分钟）
                <input type="number" min="1" step="1" inputMode="numeric" value={popupMinutes} onChange={(e) => setPopupMinutes(e.target.value)} disabled={busy} />
              </label>
            </div>

            <label>
                受监控应用（每行或逗号分隔，可不写 .exe，会自动补全）
              <textarea rows={2} value={watchedAppsText} onChange={(e) => setWatchedAppsText(e.target.value)} disabled={busy} placeholder="不填写则不监控任何应用" />
            </label>

            <div className="settings-grid two">
              <label>
                轻提示文案库（每行一条，按逗号拆句随机显示，不显示逗号）
                <textarea rows={4} value={lightTipsText} onChange={(e) => setLightTipsText(e.target.value)} disabled={busy} />
              </label>
              <label>
                强提醒文案库（每行一条，按逗号拆句随机显示，不显示逗号）
                <textarea rows={4} value={strongTipsText} onChange={(e) => setStrongTipsText(e.target.value)} disabled={busy} />
              </label>
            </div>

            <div className="settings-grid two">
              <label>
                轻提示音效
                <select
                  value={isPresetSound(lightSound) ? lightSound : CUSTOM_SOUND}
                  onChange={(e) => setLightSound(e.target.value === CUSTOM_SOUND ? '' : e.target.value)}
                  disabled={busy}
                >
                  {SOUND_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  <option value={CUSTOM_SOUND}>自定义在线音效链接…</option>
                </select>
                {!isPresetSound(lightSound) ? (
                  <input
                    type="url"
                    value={lightSound}
                    onChange={(e) => setLightSound(e.target.value)}
                    placeholder="https://example.com/light.mp3"
                    disabled={busy}
                  />
                ) : null}
              </label>
              <label>
                强提醒音效
                <select
                  value={isPresetSound(strongSound) ? strongSound : CUSTOM_SOUND}
                  onChange={(e) => setStrongSound(e.target.value === CUSTOM_SOUND ? '' : e.target.value)}
                  disabled={busy}
                >
                  {SOUND_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  <option value={CUSTOM_SOUND}>自定义在线音效链接…</option>
                </select>
                {!isPresetSound(strongSound) ? (
                  <input
                    type="url"
                    value={strongSound}
                    onChange={(e) => setStrongSound(e.target.value)}
                    placeholder="https://example.com/strong.mp3"
                    disabled={busy}
                  />
                ) : null}
              </label>
            </div>

            {error ? <div className="login-error" role="alert">{error}</div> : null}
            {saved ? <div className="settings-saved" role="status">已保存到云端，所有成员会在下次同步时读到新设置。</div> : null}

            <div className="settings-actions">
              <button type="button" className="settings-cancel" onClick={onClose} disabled={busy}>取消</button>
              <button type="submit" className="login-submit settings-save" disabled={busy}>
                {busy ? '正在保存…' : '保存到云端'}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
