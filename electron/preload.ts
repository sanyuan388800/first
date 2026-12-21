import { contextBridge, ipcRenderer } from 'electron';
import type { EngineStatus } from './engine';
import type {
  AuthState,
  ChatListResult,
  ChatMarkReadResult,
  ChatSendResult,
  CloudSettings,
  MemberStatusListResult,
  SignInResult,
} from './cloudbase-auth';
import type { DailyQuote, LocalWeather } from './daily-info';
import type { Settings } from './settings';
import type { DiscoveredWindow } from './window-picker';

type SaveSettingsResult = { ok: true; settings: Settings } | { ok: false; error: string };

const api = {
  getStatus: (): Promise<EngineStatus | null> => ipcRenderer.invoke('engine:status'),
  onStatus: (callback: (status: EngineStatus) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: EngineStatus) => callback(status);
    ipcRenderer.on('engine:status', listener);
    return () => ipcRenderer.removeListener('engine:status', listener);
  },
  getOverlayPayload: (): Promise<unknown> => ipcRenderer.invoke('overlay:payload'),
  resizeOverlay: (width: number, height: number): void => {
    ipcRenderer.send('overlay:resize', { width, height });
  },
  reportOverlayEvent: (event: { type: string; detail?: string }): void => {
    ipcRenderer.send('overlay:event', event);
  },
  authGetState: (): Promise<AuthState> => ipcRenderer.invoke('auth:get-state'),
  authSignIn: (username: string, password: string): Promise<SignInResult> =>
    ipcRenderer.invoke('auth:sign-in', { username, password }),
  requestPhoneBindCode: (phone: string): Promise<{ ok: true } | { ok: false; error: string }> =>
    ipcRenderer.invoke('auth:phone-bind-request', phone),
  verifyPhoneBindCode: (code: string): Promise<{ ok: true } | { ok: false; error: string }> =>
    ipcRenderer.invoke('auth:phone-bind-verify', code),
  authSignOut: (): Promise<void> => ipcRenderer.invoke('auth:sign-out'),
  getSettings: (): Promise<Settings | null> => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings: CloudSettings): Promise<SaveSettingsResult> =>
    ipcRenderer.invoke('settings:save', settings),
  listVisibleWindows: (): Promise<{ ok: true; windows: DiscoveredWindow[] } | { ok: false; error: string }> =>
    ipcRenderer.invoke('windows:list-visible'),
  listMessages: (): Promise<ChatListResult> => ipcRenderer.invoke('chat:list'),
  sendMessage: (text: string): Promise<ChatSendResult> => ipcRenderer.invoke('chat:send', text),
  markChatRead: (upTo: string): Promise<ChatMarkReadResult> =>
    ipcRenderer.invoke('chat:mark-read', upTo),
  listMemberStatuses: (): Promise<MemberStatusListResult> => ipcRenderer.invoke('presence:list'),
  getDailyQuote: (): Promise<DailyQuote | null> => ipcRenderer.invoke('quote:get'),
  getWeather: (): Promise<LocalWeather | null> => ipcRenderer.invoke('weather:get'),
};

contextBridge.exposeInMainWorld('reminder', api);
