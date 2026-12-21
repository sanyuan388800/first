import fs from 'node:fs';
import path from 'node:path';
import { app, safeStorage } from 'electron';
import cloudbase from '@cloudbase/js-sdk';
import { isSupportedSoundSource } from './sound-source';
import { normalizeWatchedApps } from './app-names';

const ENV_ID = process.env.REMINDER_TOOL_CLOUDBASE_ENV || 'frequent-ox-d2gx43z5le8575d23';
const REGION = 'ap-shanghai';
const SESSION_FILE = 'cloudbase-session.bin';
const SETTINGS_DOC_ID = process.env.REMINDER_TOOL_SETTINGS_DOC_ID || 'global';
const ADMIN_UIDS = new Set(
  (process.env.REMINDER_TOOL_ADMIN_UIDS || '2133968439545466880')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
);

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

export type SignInResult =
  | { ok: true; user: AuthUser }
  | { ok: false; error: string };

export type PhoneCodeResult = { ok: true } | { ok: false; error: string };

export interface CloudSettings {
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

export type SettingsLoadResult =
  | { ok: true; settings: CloudSettings | null }
  | { ok: false; error: string };

export type SettingsSaveResult =
  | { ok: true; settings: CloudSettings }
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

export interface MemberStatusInput {
  dateKey: string;
  accumulatedMs: number;
  activeApp: string | null;
  counting: boolean;
  thresholdReached: boolean;
  reminded: boolean;
}

export type MemberStatusResult = { ok: true } | { ok: false; error: string };

export type MemberStatusListResult =
  | { ok: true; members: MemberStatus[] }
  | { ok: false; error: string };

interface RawSession {
  access_token?: string;
  refresh_token?: string;
  user?: unknown;
}

interface RawAuthResponse {
  data?: {
    user?: unknown;
    session?: RawSession | null;
  };
  error?: {
    code?: string;
    message?: string;
  } | null;
}

function mapUser(raw: unknown): AuthUser {
  const user = (raw ?? {}) as {
    id?: string;
    uid?: string;
    email?: string;
    username?: string;
    name?: string;
    nickName?: string;
    user_metadata?: Record<string, unknown>;
  };
  const metadata = user.user_metadata ?? {};
  const uid = String(user.id ?? user.uid ?? metadata.uid ?? '');
  const username = String(
    metadata.username ?? user.username ?? metadata.name ?? user.name ?? user.email ?? uid,
  );
  const displayName = String(
    metadata.nickName ?? metadata.nickname ?? user.nickName ?? metadata.name ?? user.name ?? username,
  );
  return { uid, username, displayName, isAdmin: ADMIN_UIDS.has(uid) };
}

function userFromResponse(response: RawAuthResponse): unknown {
  return response.data?.user ?? response.data?.session?.user ?? null;
}

function readableAuthError(error: RawAuthResponse['error']): string {
  switch (error?.code) {
    case 'invalid_username_or_password':
    case 'invalid_password':
    case 'invalid_credentials':
      return '账号或密码不正确';
    case 'password_not_set':
      return '这个账号还没有设置登录密码，请管理员先在 CloudBase 控制台为它设置密码';
    case 'unauthenticated':
      return '登录已过期，请重新登录';
    case 'user_not_found':
      return '账号不存在';
    case 'captcha_invalid':
      return '需要完成验证码校验，请稍后再试';
    case 'rate_limit_exceeded':
    case 'too_many_requests':
      return '尝试次数过多，请稍后再试';
    case 'captcha_required':
      return '需要完成验证码校验，请稍后再试';
    default:
      return '登录失败，请检查网络后重试';
  }
}

function normalizePhoneNumber(value: unknown): string {
  if (typeof value !== 'string') return '';
  const compact = value.trim().replace(/[\s-]/g, '');
  if (/^1[3-9]\d{9}$/.test(compact)) return `+86${compact}`;
  if (/^\+\d{8,15}$/.test(compact)) return compact;
  return '';
}

function readablePhoneError(error?: { code?: string; message?: string }): string {
  const code = error?.code ?? '';
  if (/already|exist|bound/i.test(code)) return '该手机号已绑定其他账号';
  if (/invalid.*(code|otp)|(code|otp).*(invalid|expired)|verification/i.test(code)) {
    return '验证码不正确或已过期，请重试';
  }
  if (/rate|too.?many|frequent/i.test(code)) return '操作太频繁，请稍后再试';
  if (/not.?found/i.test(code)) return '该手机号还没有绑定账号';
  return '手机号操作失败，请检查网络后重试';
}

export class CloudbaseAuth {
  private readonly client = cloudbase.init({ env: ENV_ID, region: REGION });
  private readonly auth = this.client.auth();
  private readonly sessionFile: string;
  private state: Promise<AuthState> | null = null;
  private pendingPhoneBind: ((params: { phone: string; token: string }) => Promise<any>) | null = null;
  private pendingBindPhone = '';

  constructor(private readonly writeLog: (message: string) => void) {
    this.sessionFile = path.join(app.getPath('userData'), SESSION_FILE);
  }

  getState(): Promise<AuthState> {
    if (!this.state) this.state = this.restore();
    return this.state;
  }

  private async restore(): Promise<AuthState> {
    if (!fs.existsSync(this.sessionFile)) {
      return { authenticated: false, user: null };
    }
    if (!safeStorage.isEncryptionAvailable()) {
      this.writeLog('auth restore skipped: system encryption is unavailable');
      return { authenticated: false, user: null };
    }
    let raw: string;
    try {
      raw = safeStorage.decryptString(fs.readFileSync(this.sessionFile));
    } catch (error) {
      this.writeLog(`auth restore decrypt failed: ${error instanceof Error ? error.message : String(error)}`);
      this.clearSession();
      return { authenticated: false, user: null };
    }
    try {
      const stored = JSON.parse(raw) as { access_token?: string; refresh_token?: string };
      if (!stored.access_token || !stored.refresh_token) {
        this.clearSession();
        return { authenticated: false, user: null };
      }
      const response = (await this.auth.setSession({
        access_token: stored.access_token,
        refresh_token: stored.refresh_token,
      })) as RawAuthResponse;
      let user: unknown = null;
      try {
        user = await this.auth.getCurrentUser();
      } catch {
        user = null;
      }
      if (!user) {
        const refreshed = (await this.auth.refreshSession(stored.refresh_token)) as RawAuthResponse;
        if (refreshed.error || !userFromResponse(refreshed)) {
          this.writeLog(`auth restore failed code=${refreshed.error?.code ?? 'unknown'}`);
          this.clearSession();
          return { authenticated: false, user: null };
        }
        user = userFromResponse(refreshed);
        const refreshedSession = refreshed.data?.session;
        if (refreshedSession?.access_token && refreshedSession?.refresh_token) {
          this.persistSession(refreshedSession);
        }
      }
      const session = response.data?.session;
      if (session?.access_token && session?.refresh_token) {
        this.persistSession(session);
      }
      const mapped = mapUser(user);
      this.writeLog(`auth restore ok uid=${mapped.uid}`);
      return { authenticated: true, user: mapped };
    } catch (error) {
      this.writeLog(`auth restore error: ${error instanceof Error ? error.message : String(error)}`);
      return { authenticated: false, user: null };
    }
  }

  async signIn(username: string, password: string): Promise<SignInResult> {
    const name = username.trim();
    if (!name) return { ok: false, error: '请输入账号' };
    if (!password) return { ok: false, error: '请输入密码' };
    try {
      const response = (await this.auth.signInWithPassword({ username: name, password })) as RawAuthResponse;
      if (response.error || !response.data?.session) {
        this.writeLog(`auth sign-in failed code=${response.error?.code ?? 'unknown'}`);
        return { ok: false, error: readableAuthError(response.error) };
      }
      const user = userFromResponse(response);
      if (!user) {
        return { ok: false, error: '登录失败，请稍后重试' };
      }
      this.persistSession(response.data.session);
      const mapped = mapUser(user);
      this.state = Promise.resolve({ authenticated: true, user: mapped });
      this.writeLog(`auth sign-in ok uid=${mapped.uid}`);
      return { ok: true, user: mapped };
    } catch (error) {
      const maybeResponse = error as { code?: string; message?: string };
      this.writeLog(`auth sign-in error code=${maybeResponse.code ?? 'unknown'}`);
      return { ok: false, error: readableAuthError(maybeResponse) };
    }
  }

  async requestPhoneBindCode(input: unknown): Promise<PhoneCodeResult> {
    const state = await this.getState();
    if (!state.authenticated) return { ok: false, error: '请先登录电脑端账号' };
    const phone = normalizePhoneNumber(input);
    if (!phone) return { ok: false, error: '请输入有效的手机号（如 13800138000）' };
    try {
      const result = (await this.auth.updateUser({ phone })) as {
        data?: { verifyOtp?: (params: { phone: string; token: string }) => Promise<any> };
        error?: { code?: string; message?: string };
      };
      if (result.error || !result.data?.verifyOtp) {
        this.writeLog(`phone bind code failed code=${result.error?.code ?? 'unknown'}`);
        return { ok: false, error: readablePhoneError(result.error) };
      }
      this.pendingPhoneBind = result.data.verifyOtp;
      this.pendingBindPhone = phone;
      this.writeLog('phone bind code requested');
      return { ok: true };
    } catch (error) {
      const maybe = error as { code?: string; message?: string };
      this.writeLog(`phone bind code error code=${maybe?.code ?? 'unknown'}`);
      return { ok: false, error: readablePhoneError(maybe) };
    }
  }

  async verifyPhoneBindCode(input: unknown): Promise<PhoneCodeResult> {
    const code = typeof input === 'string' ? input.trim() : '';
    if (!/^\d{4,8}$/.test(code)) return { ok: false, error: '请输入收到的验证码' };
    const verify = this.pendingPhoneBind;
    const phone = this.pendingBindPhone;
    if (!verify || !phone) return { ok: false, error: '请先获取验证码' };
    try {
      const result = (await verify({ phone, token: code })) as {
        data?: { user?: unknown };
        error?: { code?: string; message?: string };
      };
      if (result.error || !result.data?.user) {
        this.writeLog(`phone bind verify failed code=${result.error?.code ?? 'unknown'}`);
        return { ok: false, error: readablePhoneError(result.error) };
      }
      this.pendingPhoneBind = null;
      this.pendingBindPhone = '';
      this.writeLog(`phone bind ok uid=${(await this.getState()).user?.uid ?? ''}`);
      return { ok: true };
    } catch (error) {
      const maybe = error as { code?: string; message?: string };
      this.writeLog(`phone bind verify error code=${maybe?.code ?? 'unknown'}`);
      return { ok: false, error: readablePhoneError(maybe) };
    }
  }

  async signOut(): Promise<void> {
    try {
      await this.auth.signOut();
    } catch (error) {
      this.writeLog(`auth sign-out network error: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.clearSession();
    this.state = Promise.resolve({ authenticated: false, user: null });
    this.writeLog('auth sign-out ok');
  }

  async loadCloudSettings(): Promise<SettingsLoadResult> {
    const state = await this.getState();
    if (!state.authenticated) return { ok: false, error: '未登录' };
    try {
      const db = (this.client as unknown as { database: () => any }).database();
      const result = await db.collection('settings').doc(SETTINGS_DOC_ID).get();
      if (result.code) {
        this.writeLog(`cloud settings read failed code=${result.code} message=${result.message ?? ''}`);
        return { ok: false, error: `读取云端设置失败（${result.code}）` };
      }
      const raw = Array.isArray(result.data) ? result.data[0] : result.data;
      if (!raw) return { ok: true, settings: null };
      const settings = parseCloudSettings(raw);
      if (!settings) {
        this.writeLog('cloud settings read failed: invalid document shape');
        return { ok: false, error: '云端设置格式无法识别' };
      }
      return { ok: true, settings };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (/document not found/i.test(message)) return { ok: true, settings: null };
      this.writeLog(`cloud settings read error: ${message}`);
      return { ok: false, error: '读取云端设置失败' };
    }
  }

  async saveCloudSettings(input: CloudSettings): Promise<SettingsSaveResult> {
    const state = await this.getState();
    if (!state.authenticated || !state.user) return { ok: false, error: '未登录' };
    if (!state.user.isAdmin) return { ok: false, error: '只有管理员可以修改全局设置' };
    const validation = validateSettingsInput(input);
    if (!validation.ok) return validation;
    try {
      const db = (this.client as unknown as { database: () => any }).database();
      const result = await db.collection('settings').doc(SETTINGS_DOC_ID).set({
        ...validation.settings,
        updatedAt: new Date().toISOString(),
        updatedBy: state.user.uid,
      });
      if (result.code) {
        this.writeLog(`cloud settings save failed code=${result.code} message=${result.message ?? ''}`);
        return { ok: false, error: readableDbError(result.code) };
      }
      this.writeLog(`cloud settings save ok doc=${SETTINGS_DOC_ID} uid=${state.user.uid}`);
      return { ok: true, settings: validation.settings };
    } catch (error) {
      this.writeLog(`cloud settings save error: ${error instanceof Error ? error.message : String(error)}`);
      return { ok: false, error: '保存到云端失败' };
    }
  }

  async listMessages(limit = 100): Promise<ChatListResult> {
    const state = await this.getState();
    if (!state.authenticated) return { ok: false, error: '未登录' };
    try {
      const db = (this.client as unknown as { database: () => any }).database();
      const result = await db.collection('messages').orderBy('createdAt', 'desc').limit(limit).get();
      if (result.code) {
        this.writeLog(`chat list failed code=${result.code} message=${result.message ?? ''}`);
        return { ok: false, error: readableChatError(result.code, result.message) };
      }
      const rows = Array.isArray(result.data) ? result.data : [];
      const messages: ChatMessage[] = rows
        .map((row: Record<string, unknown>) => ({
          id: String(row._id ?? ''),
          senderUid: String(row.senderUid ?? ''),
          senderName: String(row.senderName ?? row.senderUsername ?? '成员'),
          senderUsername: String(row.senderUsername ?? ''),
          text: String(row.text ?? ''),
          createdAt: String(row.createdAt ?? ''),
        }))
        .filter((message: ChatMessage) => message.id && message.text)
        .reverse();
      let lastReadAt: string | null = null;
      try {
        const readDoc = await db.collection('chat_reads').doc(state.user!.uid).get();
        const readRow = Array.isArray(readDoc.data) ? readDoc.data[0] : readDoc.data;
        if (readRow?.lastReadAt) lastReadAt = String(readRow.lastReadAt);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!/document not found/i.test(message)) {
          this.writeLog(`chat read-state read error: ${message}`);
        }
      }
      return { ok: true, messages, lastReadAt };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.writeLog(`chat list error: ${message}`);
      return { ok: false, error: readableChatError(undefined, message) };
    }
  }

  async markChatRead(value: unknown): Promise<ChatMarkReadResult> {
    const state = await this.getState();
    if (!state.authenticated || !state.user) return { ok: false, error: '未登录' };
    const lastReadAt = typeof value === 'string' ? value.trim() : '';
    if (!lastReadAt || Number.isNaN(Date.parse(lastReadAt))) {
      return { ok: false, error: '已读位置无效' };
    }
    try {
      const db = (this.client as unknown as { database: () => any }).database();
      const result = await db.collection('chat_reads').doc(state.user.uid).set({
        lastReadAt,
        updatedAt: new Date().toISOString(),
      });
      if (result.code) {
        this.writeLog(`chat mark-read failed code=${result.code} message=${result.message ?? ''}`);
        return { ok: false, error: readableChatError(result.code, result.message) };
      }
      this.writeLog(`chat mark-read ok uid=${state.user.uid} upTo=${lastReadAt}`);
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.writeLog(`chat mark-read error: ${message}`);
      return { ok: false, error: readableChatError(undefined, message) };
    }
  }

  async publishMemberStatus(input: MemberStatusInput): Promise<MemberStatusResult> {
    const state = await this.getState();
    if (!state.authenticated || !state.user) return { ok: false, error: '未登录' };
    const now = new Date().toISOString();
    const accumulatedMs =
      typeof input.accumulatedMs === 'number' && Number.isFinite(input.accumulatedMs)
        ? Math.max(0, Math.round(input.accumulatedMs))
        : 0;
    try {
      const db = (this.client as unknown as { database: () => any }).database();
      const result = await db.collection('member_status').doc(state.user.uid).set({
        uid: state.user.uid,
        username: state.user.username,
        displayName: state.user.displayName,
        online: true,
        lastSeenAt: now,
        updatedAt: now,
        dateKey: typeof input.dateKey === 'string' ? input.dateKey : '',
        accumulatedMs,
        activeApp: typeof input.activeApp === 'string' && input.activeApp ? input.activeApp : null,
        counting: Boolean(input.counting),
        thresholdReached: Boolean(input.thresholdReached),
        reminded: Boolean(input.reminded),
        platform: 'windows',
        deviceId: 'desktop',
        deviceName: '电脑',
      });
      if (result.code) {
        this.writeLog(`presence publish failed code=${result.code} message=${result.message ?? ''}`);
        return { ok: false, error: '成员状态同步失败' };
      }
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.writeLog(`presence publish error: ${message}`);
      return { ok: false, error: '成员状态同步失败' };
    }
  }

  async markMemberOffline(): Promise<void> {
    const state = await this.getState();
    if (!state.authenticated || !state.user) return;
    try {
      const db = (this.client as unknown as { database: () => any }).database();
      const now = new Date().toISOString();
      const result = await db.collection('member_status').doc(state.user.uid).update({
        online: false,
        lastSeenAt: now,
        updatedAt: now,
        activeApp: null,
        counting: false,
      });
      if (result.code) {
        this.writeLog(`presence offline update failed code=${result.code} message=${result.message ?? ''}`);
      } else {
        this.writeLog(`presence offline uid=${state.user.uid}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/document not found/i.test(message)) {
        this.writeLog(`presence offline error: ${message}`);
      }
    }
  }

  async listMemberStatuses(): Promise<MemberStatusListResult> {
    const state = await this.getState();
    if (!state.authenticated) return { ok: false, error: '未登录' };
    const viewerIsAdmin = Boolean(state.user?.isAdmin);
    try {
      const db = (this.client as unknown as { database: () => any }).database();
      const result = await db.collection('member_status').limit(200).get();
      if (result.code) {
        this.writeLog(`presence list failed code=${result.code} message=${result.message ?? ''}`);
        return { ok: false, error: '读取成员状态失败' };
      }
      const rows = Array.isArray(result.data) ? result.data : [];
      const devices: MemberStatus[] = rows
        .map((row: Record<string, unknown>) => {
          const platform = row.platform === 'android' ? 'android' : 'windows';
          const deviceId = String(
            row.deviceId ?? (platform === 'android' ? row._id ?? '' : 'desktop'),
          );
          return {
          uid: String(row.uid ?? row._id ?? ''),
          username: String(row.username ?? ''),
          displayName: String(row.displayName ?? row.username ?? '成员'),
          online: Boolean(row.online),
          lastSeenAt: String(row.lastSeenAt ?? ''),
          dateKey: String(row.dateKey ?? ''),
          accumulatedMs:
            typeof row.accumulatedMs === 'number' && Number.isFinite(row.accumulatedMs)
              ? Math.max(0, row.accumulatedMs)
              : 0,
          activeApp:
            viewerIsAdmin && typeof row.activeApp === 'string' && row.activeApp
              ? row.activeApp
              : null,
          counting: Boolean(row.counting),
          thresholdReached: Boolean(row.thresholdReached),
          reminded: Boolean(row.reminded),
          updatedAt: String(row.updatedAt ?? ''),
            platform,
            deviceId: deviceId || 'device',
            deviceName: String(row.deviceName ?? (platform === 'android' ? 'Android 手机' : '电脑')),
            devices: [] as MemberStatus[],
          };
        })
        .filter((member: MemberStatus) => member.uid);
      const grouped = new Map<string, MemberStatus[]>();
      for (const device of devices) {
        const list = grouped.get(device.uid) ?? [];
        list.push(device);
        grouped.set(device.uid, list);
      }
      const members: MemberStatus[] = [...grouped.values()].map((list) => {
        list.sort((a, b) => (a.platform === b.platform ? 0 : a.platform === 'windows' ? -1 : 1));
        const primary = list.find((device) => device.platform === 'windows') ?? list[0];
        const lastSeenAt = list
          .map((device) => device.lastSeenAt)
          .sort()
          .at(-1) ?? primary.lastSeenAt;
        return {
          ...primary,
          online: list.some((device) => device.online),
          lastSeenAt,
          devices: list,
        };
      });
      return { ok: true, members };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.writeLog(`presence list error: ${message}`);
      return { ok: false, error: '读取成员状态失败' };
    }
  }

  async sendMessage(input: unknown): Promise<ChatSendResult> {
    const state = await this.getState();
    if (!state.authenticated || !state.user) return { ok: false, error: '未登录' };
    const text = typeof input === 'string' ? input.trim() : '';
    if (!text) return { ok: false, error: '消息不能为空' };
    if (text.length > 1000) return { ok: false, error: '消息不能超过 1000 字' };
    try {
      const db = (this.client as unknown as { database: () => any }).database();
      const result = await db.collection('messages').add({
        senderUid: state.user.uid,
        senderName: state.user.displayName,
        senderUsername: state.user.username,
        text,
        createdAt: new Date().toISOString(),
      });
      if (result.code) {
        this.writeLog(`chat send failed code=${result.code} message=${result.message ?? ''}`);
        return { ok: false, error: readableChatError(result.code, result.message) };
      }
      const messageId = String(result.id ?? result._id ?? '');
      this.writeLog(`chat message sent id=${messageId} uid=${state.user.uid}`);
      return { ok: true, messageId };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.writeLog(`chat send error: ${message}`);
      return { ok: false, error: readableChatError(undefined, message) };
    }
  }

  private persistSession(session: RawSession): void {
    if (!session.access_token || !session.refresh_token) {
      this.writeLog('auth session not persisted: missing tokens');
      return;
    }
    if (!safeStorage.isEncryptionAvailable()) {
      this.writeLog('auth session not persisted: system encryption is unavailable');
      return;
    }
    try {
      const encrypted = safeStorage.encryptString(
        JSON.stringify({ access_token: session.access_token, refresh_token: session.refresh_token }),
      );
      fs.writeFileSync(this.sessionFile, encrypted);
    } catch (error) {
      this.writeLog(`auth session persist error: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private clearSession(): void {
    try {
      if (fs.existsSync(this.sessionFile)) fs.rmSync(this.sessionFile, { force: true });
    } catch {
      // ignore
    }
  }
}

const DEFAULT_LIGHT_SOUND = 'C:\\Windows\\Media\\notify.wav';
const DEFAULT_STRONG_SOUND = 'C:\\Windows\\Media\\Windows Exclamation.wav';

function asClock(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : fallback;
}

function asPositiveMinutes(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function asSound(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const normalized = value.trim();
  if (!normalized) return fallback;
  return isSupportedSoundSource(normalized) ? normalized : fallback;
}

function parseStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function parseCloudSettings(raw: unknown): CloudSettings | null {
  const doc = raw as Record<string, unknown>;
  const watchedApps = normalizeWatchedApps(parseStringList(doc.watchedApps));
  const lightTips = parseStringList(doc.lightTips);
  const strongTips = parseStringList(doc.strongTips);
  if (!lightTips.length || !strongTips.length) return null;
  return {
    windowStart: asClock(doc.windowStart, '14:00'),
    windowEnd: asClock(doc.windowEnd, '18:00'),
    promptIntervalMinutes: asPositiveMinutes(doc.promptIntervalMinutes, 30),
    popupThresholdMinutes: asPositiveMinutes(doc.popupThresholdMinutes, 120),
    watchedApps,
    lightTips,
    strongTips,
    lightSound: asSound(doc.lightSound, DEFAULT_LIGHT_SOUND),
    strongSound: asSound(doc.strongSound, DEFAULT_STRONG_SOUND),
  };
}

function validateSettingsInput(input: CloudSettings): { ok: true; settings: CloudSettings } | { ok: false; error: string } {
  if (!input || typeof input !== 'object') return { ok: false, error: '设置内容无效' };
  const windowStart = asClock(input.windowStart, '');
  const windowEnd = asClock(input.windowEnd, '');
  if (!windowStart || !windowEnd) return { ok: false, error: '请填写有效的开始和结束时间' };
  if (windowStart === windowEnd) return { ok: false, error: '开始时间和结束时间不能相同' };
  const promptIntervalMinutes = input.promptIntervalMinutes;
  const popupThresholdMinutes = input.popupThresholdMinutes;
  if (!Number.isInteger(promptIntervalMinutes) || promptIntervalMinutes <= 0) {
    return { ok: false, error: '轻提醒间隔必须填写大于 0 的整数分钟' };
  }
  if (!Number.isInteger(popupThresholdMinutes) || popupThresholdMinutes <= 0) {
    return { ok: false, error: '强提醒阈值必须填写大于 0 的整数分钟' };
  }
  if (popupThresholdMinutes < promptIntervalMinutes) {
    return { ok: false, error: '强提醒阈值不能小于轻提醒间隔' };
  }
  const watchedApps = normalizeWatchedApps(parseStringList(input.watchedApps));
  const lightTips = parseStringList(input.lightTips);
  const strongTips = parseStringList(input.strongTips);
  const lightSound = asSound(input.lightSound, '');
  const strongSound = asSound(input.strongSound, '');
  if (!lightTips.length) return { ok: false, error: '请至少填写一条轻提示文案' };
  if (!strongTips.length) return { ok: false, error: '请至少填写一条强提醒文案' };
  if (!lightSound) return { ok: false, error: '请填写有效的轻提示音效链接，或选择系统音效' };
  if (!strongSound) return { ok: false, error: '请填写有效的强提醒音效链接，或选择系统音效' };
  return {
    ok: true,
    settings: {
      windowStart,
      windowEnd,
      promptIntervalMinutes,
      popupThresholdMinutes,
      watchedApps,
      lightTips,
      strongTips,
      lightSound,
      strongSound,
    },
  };
}

function readableDbError(code?: string): string {
  switch (code) {
    case 'PERMISSION_DENIED':
      return '没有权限保存云端设置，请检查集合权限';
    case 'DATABASE_NOT_FOUND':
    case 'COLLECTION_NOT_FOUND':
      return '云端设置集合不存在，请先创建 settings 集合';
    default:
      return '保存到云端失败，请稍后重试';
  }
}

function readableChatError(code?: string, message?: string): string {
  if (code === 'PERMISSION_DENIED') return '聊天室权限不足，请检查集合权限';
  if (code === 'DATABASE_NOT_FOUND' || code === 'COLLECTION_NOT_FOUND') return '聊天室尚未创建，请先创建 messages 集合';
  if (message && /collection.*not.*found|not exist|document.*not.*found/i.test(message)) {
    return '聊天室尚未创建，请先创建 messages 集合';
  }
  return '聊天室连接失败，请稍后重试';
}
