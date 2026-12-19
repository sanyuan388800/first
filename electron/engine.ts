import fs from 'node:fs';
import path from 'node:path';
import type { Settings } from './settings';
import { toSoundUrl } from './sound-source';
import { splitTipClauses } from './tip-clauses';

export type EnginePhase = 'counting' | 'waiting' | 'before' | 'after' | 'ended' | 'idle';

export interface EngineStatus {
  dateKey: string;
  accumulatedMs: number;
  windowStart: string;
  windowEnd: string;
  promptIntervalSeconds: number;
  popupThresholdSeconds: number;
  watchedApps: string[];
  counting: boolean;
  activeApp: string | null;
  withinWindow: boolean;
  phase: EnginePhase;
  lastTriggeredAtMs: number;
}

export interface ReminderPayload {
  kind: 'light' | 'strong';
  title: string;
  tip: string;
  soundUrl: string;
  durationMs: number;
}

interface PersistedState {
  dateKey: string;
  accumulatedMs: number;
  lastTriggeredAtMs: number;
  invalidated: boolean;
}

export interface EngineCallbacks {
  onReminder: (payload: ReminderPayload) => void;
  onStatus: (status: EngineStatus) => void;
  log: (message: string) => void;
}

export function localDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function minutesOfDay(date: Date): number {
  return date.getHours() * 60 + date.getMinutes() + date.getSeconds() / 60 + date.getMilliseconds() / 60000;
}

export function parseClockToMinutes(clock: string): number {
  const [hours, minutes] = clock.split(':').map(Number);
  return hours * 60 + minutes;
}

function isWithinWindow(date: Date, startMin: number, endMin: number): boolean {
  const now = minutesOfDay(date);
  if (startMin === endMin) return false;
  if (startMin < endMin) return now >= startMin && now < endMin;
  return now >= startMin || now < endMin;
}

function isPastWindowEnd(date: Date, startMin: number, endMin: number): boolean {
  const now = minutesOfDay(date);
  if (startMin < endMin) return now >= endMin;
  return now >= endMin && now < startMin;
}

export class TimerEngine {
  private state: PersistedState;
  private interval: NodeJS.Timeout | null = null;
  private lastTickAt = Date.now();
  private lastSavedAt = 0;
  private active = false;
  private activeApp: string | null = null;
  private withinWindow = false;
  private startMin: number;
  private endMin: number;
  private lastLightTip = '';
  private lastStrongTip = '';
  private dirty = false;

  constructor(
    private settings: Settings,
    private readonly stateFile: string,
    private readonly callbacks: EngineCallbacks,
  ) {
    this.startMin = parseClockToMinutes(settings.windowStart);
    this.endMin = parseClockToMinutes(settings.windowEnd);
    this.state = this.loadState();
  }

  start(): void {
    this.lastTickAt = Date.now();
    const now = new Date();
    if (this.state.dateKey !== localDateKey(now)) {
      this.resetForDate(localDateKey(now));
    }
    this.callbacks.log(
      `engine start date=${this.state.dateKey} accumulatedMs=${Math.round(this.state.accumulatedMs)} lastTriggeredAtMs=${this.state.lastTriggeredAtMs} invalidated=${this.state.invalidated} active=${this.active}`,
    );
    this.interval = setInterval(() => this.tick(), this.settings.pollIntervalMs);
    this.emitStatus();
  }

  stop(): void {
    if (this.interval) clearInterval(this.interval);
    this.interval = null;
    this.saveState(true);
  }

  setWindowActivity(active: boolean, activeApp: string | null): void {
    if (this.active === active && this.activeApp === activeApp) return;
    const previous = this.active;
    this.active = active;
    this.activeApp = activeApp;
    this.callbacks.log(
      active
        ? `window-monitor: visible monitored app = ${activeApp ?? 'unknown'}`
        : `window-monitor: no visible monitored app (was ${previous ? 'visible' : 'hidden'})`,
    );
    this.emitStatus();
  }

  updateSettings(next: Settings): void {
    this.settings = next;
    this.startMin = parseClockToMinutes(next.windowStart);
    this.endMin = parseClockToMinutes(next.windowEnd);
    this.callbacks.log(
      `settings applied window=${next.windowStart}-${next.windowEnd} prompt=${next.promptIntervalSeconds}s popup=${next.popupThresholdSeconds}s apps=${next.watchedApps.join(',') || '(none)'}`,
    );
    this.emitStatus();
  }

  getStatus(): EngineStatus {
    const now = new Date();
    const within = isWithinWindow(now, this.startMin, this.endMin);
    let phase: EnginePhase;
    if (within && this.active) phase = 'counting';
    else if (within) phase = 'waiting';
    else if (this.state.invalidated) phase = 'ended';
    else if (this.startMin < this.endMin && minutesOfDay(now) < this.startMin) phase = 'before';
    else if (this.startMin > this.endMin && isWithinWindow(now, this.startMin, this.endMin)) phase = 'counting';
    else phase = 'after';

    return {
      dateKey: this.state.dateKey,
      accumulatedMs: this.state.accumulatedMs,
      windowStart: this.settings.windowStart,
      windowEnd: this.settings.windowEnd,
      promptIntervalSeconds: this.settings.promptIntervalSeconds,
      popupThresholdSeconds: this.settings.popupThresholdSeconds,
      watchedApps: this.settings.watchedApps,
      counting: within && this.active,
      activeApp: this.active ? this.activeApp : null,
      withinWindow: within,
      phase,
      lastTriggeredAtMs: this.state.lastTriggeredAtMs,
    };
  }

  private tick(): void {
    const nowMs = Date.now();
    const now = new Date(nowMs);
    const dateKey = localDateKey(now);
    let changed = false;

    if (this.state.dateKey !== dateKey) {
      this.resetForDate(dateKey);
      changed = true;
    }

    const within = isWithinWindow(now, this.startMin, this.endMin);
    this.withinWindow = within;
    const elapsed = Math.max(0, Math.min(nowMs - this.lastTickAt, this.settings.pollIntervalMs * 3));
    this.lastTickAt = nowMs;

    if (within) {
      if (this.state.invalidated) {
        this.state.invalidated = false;
        changed = true;
      }
      if (this.active) {
        this.state.accumulatedMs += elapsed;
        changed = true;

        const due = this.findDueReminder(this.state.accumulatedMs, this.state.lastTriggeredAtMs);
        if (due) {
          this.state.lastTriggeredAtMs = due.atMs;
          this.callbacks.log(
            `REMINDER ${due.kind} at accumulated=${Math.round(this.state.accumulatedMs)}ms scheduled=${due.atMs}ms`,
          );
          this.emitReminder(due.kind);
          this.saveState(true);
        }
      }
    } else if (
      isPastWindowEnd(now, this.startMin, this.endMin) &&
      !this.state.invalidated &&
      this.state.accumulatedMs > 0 &&
      this.state.accumulatedMs < this.settings.popupThresholdSeconds * 1000
    ) {
      this.callbacks.log(
        `window ended before popup threshold; invalidating today's accumulated ${Math.round(this.state.accumulatedMs)}ms`,
      );
      this.state.accumulatedMs = 0;
      this.state.lastTriggeredAtMs = 0;
      this.state.invalidated = true;
      changed = true;
      this.saveState(true);
    }

    if (changed) this.dirty = true;
    this.emitStatus();
    if (nowMs - this.lastSavedAt >= 1000) this.saveState(false);
  }

  private resetForDate(dateKey: string): void {
    this.callbacks.log(`new local day ${dateKey}; resetting accumulated time`);
    this.state = { dateKey, accumulatedMs: 0, lastTriggeredAtMs: 0, invalidated: false };
  }

  private findDueReminder(accumulatedMs: number, lastTriggeredAtMs: number): { kind: 'light' | 'strong'; atMs: number } | null {
    const promptMs = this.settings.promptIntervalSeconds * 1000;
    const strongAtMs = this.settings.popupThresholdSeconds * 1000;
    let dueAt: number | null = null;
    let dueKind: 'light' | 'strong' | null = null;
    const consider = (atMs: number, kind: 'light' | 'strong') => {
      if (atMs > lastTriggeredAtMs && atMs <= accumulatedMs && (dueAt === null || atMs > dueAt)) {
        dueAt = atMs;
        dueKind = kind;
      }
    };

    const lightCount = Math.ceil(strongAtMs / promptMs) - 1;
    for (let k = 1; k <= lightCount; k += 1) {
      consider(k * promptMs, 'light');
    }
    consider(strongAtMs, 'strong');
    for (let at = strongAtMs + promptMs; at <= accumulatedMs; at += promptMs) {
      consider(at, 'strong');
    }
    if (dueAt === null || dueKind === null) return null;
    return { kind: dueKind, atMs: dueAt };
  }

  private emitReminder(kind: 'light' | 'strong'): void {
    const tips = kind === 'light' ? this.settings.lightTips : this.settings.strongTips;
    const clauses = splitTipClauses(tips);
    const last = kind === 'light' ? this.lastLightTip : this.lastStrongTip;
    const available = clauses.length > 1 ? clauses.filter((clause) => clause !== last) : clauses;
    const tip = available[Math.floor(Math.random() * available.length)] ?? clauses[0] ?? '';
    if (kind === 'light') this.lastLightTip = tip;
    else this.lastStrongTip = tip;
    const soundPath = kind === 'light' ? this.settings.lightSound : this.settings.strongSound;
    this.callbacks.onReminder({
      kind,
      title: kind === 'light' ? '轻轻提醒' : '休息提醒',
      tip,
      soundUrl: toSoundUrl(soundPath),
      durationMs: kind === 'light' ? this.settings.lightDurationMs : this.settings.strongDurationMs,
    });
  }

  private emitStatus(): void {
    this.callbacks.onStatus(this.getStatus());
  }

  private loadState(): PersistedState {
    const fallback: PersistedState = {
      dateKey: localDateKey(new Date()),
      accumulatedMs: 0,
      lastTriggeredAtMs: 0,
      invalidated: false,
    };
    try {
      if (!fs.existsSync(this.stateFile)) return fallback;
      const raw = JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) as Partial<PersistedState>;
      if (typeof raw.dateKey !== 'string') return fallback;
      return {
        dateKey: raw.dateKey,
        accumulatedMs: typeof raw.accumulatedMs === 'number' ? Math.max(0, raw.accumulatedMs) : 0,
        lastTriggeredAtMs: typeof raw.lastTriggeredAtMs === 'number' ? Math.max(0, raw.lastTriggeredAtMs) : 0,
        invalidated: Boolean(raw.invalidated),
      };
    } catch {
      return fallback;
    }
  }

  private saveState(force: boolean): void {
    const now = Date.now();
    if (!force && !this.dirty) return;
    if (!force && now - this.lastSavedAt < 1000) return;
    try {
      const dir = path.dirname(this.stateFile);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.stateFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
      fs.renameSync(tmp, this.stateFile);
      this.lastSavedAt = now;
      this.dirty = false;
    } catch (error) {
      this.callbacks.log(`failed to save state: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
