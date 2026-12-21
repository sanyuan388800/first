import type {
  AuthState,
  ChatListResult,
  ChatMarkReadResult,
  ChatSendResult,
  CloudSettingsInput,
  DailyQuote,
  DiscoveredWindowListResult,
  LocalWeather,
  MemberStatusListResult,
  EngineSettings,
  EngineStatus,
  OverlayPayload,
  PhoneBindResult,
  SaveSettingsResult,
  SignInResult,
} from './types';

declare global {
  interface Window {
    reminder: {
      getStatus: () => Promise<EngineStatus | null>;
      onStatus: (callback: (status: EngineStatus) => void) => () => void;
      getOverlayPayload: () => Promise<OverlayPayload | null>;
      resizeOverlay: (width: number, height: number) => void;
      reportOverlayEvent: (event: { type: string; detail?: string }) => void;
      authGetState: () => Promise<AuthState>;
      authSignIn: (username: string, password: string) => Promise<SignInResult>;
      requestPhoneBindCode: (phone: string) => Promise<PhoneBindResult>;
      verifyPhoneBindCode: (code: string) => Promise<PhoneBindResult>;
      authSignOut: () => Promise<void>;
      getSettings: () => Promise<EngineSettings | null>;
      saveSettings: (settings: CloudSettingsInput) => Promise<SaveSettingsResult>;
      listVisibleWindows: () => Promise<DiscoveredWindowListResult>;
      listMessages: () => Promise<ChatListResult>;
      sendMessage: (text: string) => Promise<ChatSendResult>;
      markChatRead: (upTo: string) => Promise<ChatMarkReadResult>;
      listMemberStatuses: () => Promise<MemberStatusListResult>;
      getDailyQuote: () => Promise<DailyQuote | null>;
      getWeather: () => Promise<LocalWeather | null>;
    };
  }
}

export {};
