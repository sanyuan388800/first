import fs from 'node:fs';
import path from 'node:path';
import { normalizeWatchedApps } from './app-names';

export interface Settings {
  watchedApps: string[];
  windowStart: string;
  windowEnd: string;
  promptIntervalSeconds: number;
  popupThresholdSeconds: number;
  lightTips: string[];
  strongTips: string[];
  lightSound: string;
  strongSound: string;
  lightDurationMs: number;
  strongDurationMs: number;
  pollIntervalMs: number;
}

export const DEFAULT_SETTINGS: Settings = {
  watchedApps: [],
  windowStart: '14:00',
  windowEnd: '18:00',
  promptIntervalSeconds: 30 * 60,
  popupThresholdSeconds: 2 * 60 * 60,
  lightTips: ['（30 分钟小贴士文案待填写）'],
  strongTips: ['（2 小时强提醒文案待填写）'],
  lightSound: 'C:\\Windows\\Media\\notify.wav',
  strongSound: 'C:\\Windows\\Media\\Windows Exclamation.wav',
  lightDurationMs: 6000,
  strongDurationMs: 9000,
  pollIntervalMs: 500,
};

function asPositiveNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function asClock(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : fallback;
}

function asTips(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback;
  const cleaned = value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  return cleaned.length ? cleaned : fallback;
}

function asSound(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() && fs.existsSync(value) ? value : fallback;
}

export interface LoadedSettings {
  settings: Settings;
  source: 'default' | 'file';
  configPath: string | null;
}

export function loadSettings(explicitPath?: string): LoadedSettings {
  const configPath = explicitPath ?? process.env.REMINDER_TOOL_CONFIG ?? null;
  if (!configPath) {
    return { settings: { ...DEFAULT_SETTINGS }, source: 'default', configPath: null };
  }

  const resolved = path.resolve(configPath);
  if (!fs.existsSync(resolved)) {
    return { settings: { ...DEFAULT_SETTINGS }, source: 'default', configPath: resolved };
  }

  const raw = JSON.parse(fs.readFileSync(resolved, 'utf8')) as Partial<Settings>;
  const merged: Settings = {
    ...DEFAULT_SETTINGS,
    ...raw,
    watchedApps: Array.isArray(raw.watchedApps)
      ? normalizeWatchedApps(raw.watchedApps.filter((item): item is string => typeof item === 'string' && item.trim().length > 0))
      : DEFAULT_SETTINGS.watchedApps,
    windowStart: asClock(raw.windowStart, DEFAULT_SETTINGS.windowStart),
    windowEnd: asClock(raw.windowEnd, DEFAULT_SETTINGS.windowEnd),
    promptIntervalSeconds: asPositiveNumber(raw.promptIntervalSeconds, DEFAULT_SETTINGS.promptIntervalSeconds),
    popupThresholdSeconds: asPositiveNumber(raw.popupThresholdSeconds, DEFAULT_SETTINGS.popupThresholdSeconds),
    lightTips: asTips(raw.lightTips, DEFAULT_SETTINGS.lightTips),
    strongTips: asTips(raw.strongTips, DEFAULT_SETTINGS.strongTips),
    lightSound: asSound(raw.lightSound, DEFAULT_SETTINGS.lightSound),
    strongSound: asSound(raw.strongSound, DEFAULT_SETTINGS.strongSound),
    lightDurationMs: asPositiveNumber(raw.lightDurationMs, DEFAULT_SETTINGS.lightDurationMs),
    strongDurationMs: asPositiveNumber(raw.strongDurationMs, DEFAULT_SETTINGS.strongDurationMs),
    pollIntervalMs: Math.min(5000, Math.max(150, asPositiveNumber(raw.pollIntervalMs, DEFAULT_SETTINGS.pollIntervalMs))),
  };

  return { settings: merged, source: 'file', configPath: resolved };
}
