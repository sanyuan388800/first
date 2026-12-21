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

export interface OverlayPayload {
  kind: 'light' | 'strong';
  title: string;
  tip: string;
  soundUrl: string;
  durationMs: number;
}

export interface AuthUser {
  uid: string;
  username: string;
  displayName: string;
  isAdmin: boolean;
}

export interface AuthState {
  authenticated: boolean;
  user: AuthUser | null;
}

export type SignInResult = { ok: true; user: AuthUser } | { ok: false; error: string };

export type PhoneBindResult = { ok: true } | { ok: false; error: string };

export interface EngineSettings {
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

export interface CloudSettingsInput {
  windowStart: string;
  windowEnd: string;
  promptIntervalMinutes: number;
  popupThresholdMinutes: number;
  watchedApps: string[];
  lightTips: string[];
  strongTips: string[];
  lightSound: string;
  strongSound: string;
}

export type SaveSettingsResult =
  | { ok: true; settings: EngineSettings }
  | { ok: false; error: string };

export interface DiscoveredWindow {
  pid: number;
  processName: string;
  title: string;
}

export type DiscoveredWindowListResult =
  | { ok: true; windows: DiscoveredWindow[] }
  | { ok: false; error: string };

export interface ChatMessage {
  id: string;
  senderUid: string;
  senderName: string;
  senderUsername: string;
  text: string;
  createdAt: string;
}

export type ChatListResult =
  | { ok: true; messages: ChatMessage[]; lastReadAt: string | null }
  | { ok: false; error: string };

export type ChatSendResult =
  | { ok: true; messageId: string }
  | { ok: false; error: string };

export type ChatMarkReadResult =
  | { ok: true }
  | { ok: false; error: string };

export interface MemberStatus {
  uid: string;
  username: string;
  displayName: string;
  online: boolean;
  lastSeenAt: string;
  dateKey: string;
  accumulatedMs: number;
  activeApp: string | null;
  counting: boolean;
  thresholdReached: boolean;
  reminded: boolean;
  updatedAt: string;
  platform: 'windows' | 'android' | 'other';
  deviceId: string;
  deviceName: string;
  devices: MemberStatus[];
}

export type MemberStatusListResult =
  | { ok: true; members: MemberStatus[] }
  | { ok: false; error: string };

export interface DailyQuote {
  dateKey: string;
  text: string;
  source: string;
}

export interface LocalWeather {
  city: string;
  temperatureC: number;
  weatherCode: number;
  condition: string;
  highC: number;
  lowC: number;
  precipitationProbability: number;
  tip: string;
  fetchedAt: string;
}
