import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, screen, Tray } from 'electron';
import { autoUpdater } from 'electron-updater';
import { TimerEngine, type EngineStatus, type ReminderPayload } from './engine';
import { CloudbaseAuth, type CloudSettings } from './cloudbase-auth';
import { DailyInfoService } from './daily-info';
import { DEFAULT_SETTINGS, loadSettings, type Settings } from './settings';
import { WindowMonitor } from './window-monitor';
import { discoverVisibleWindows } from './window-picker';

function trace(message: string): void {
  const traceFile = process.env.REMINDER_TRACE_FILE;
  if (!traceFile) return;
  try {
    fs.appendFileSync(traceFile, `[${new Date().toISOString()}] ${message}\n`, 'utf8');
  } catch {
    // ignore
  }
}

trace(`main module loaded pid=${process.pid} argv=${JSON.stringify(process.argv)}`);
process.on('uncaughtException', (error) => {
  trace(`uncaughtException: ${error.stack ?? error.message}`);
});
process.on('unhandledRejection', (reason) => {
  trace(`unhandledRejection: ${reason instanceof Error ? reason.stack : String(reason)}`);
});

const dataDirArg = process.argv.find((arg) => arg.startsWith('--data-dir='))?.slice('--data-dir='.length);
const dataDirOverride = process.env.REMINDER_TOOL_DATA_DIR || dataDirArg;
if (dataDirOverride) {
  const dir = path.resolve(dataDirOverride);
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.disableHardwareAcceleration();

const gotLock = app.requestSingleInstanceLock();
trace(`single instance lock=${gotLock}`);
if (!gotLock) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let engine: TimerEngine | null = null;
let monitor: WindowMonitor | null = null;
let isQuitting = false;
let activeOverlay: BrowserWindow | null = null;
let activeOverlayTimer: NodeJS.Timeout | null = null;
let logFile = '';
let authClient: CloudbaseAuth | null = null;
let currentSettings: Settings | null = null;
let settingsPollTimer: NodeJS.Timeout | null = null;
let syncingSettings = false;
let lastCloudSettingsJson = '';
let presenceTimer: NodeJS.Timeout | null = null;
let updateCheckTimer: NodeJS.Timeout | null = null;
let updateReadyVersion = '';
let updateDialogShowing = false;
let updatePromptDeferred = false;
let updateCheckInProgress = false;
let updaterReady = false;
let updateCheckTrigger = '';
let syncingPresence = false;
let lastPresenceSignature = '';
let viewerIsAdmin = false;
let dailyInfoService: DailyInfoService | null = null;
const overlayPayloads = new Map<number, ReminderPayload>();

function statusForViewer(status: EngineStatus): EngineStatus {
  if (viewerIsAdmin) return status;
  return { ...status, watchedApps: [], activeApp: null };
}

function configureAutoStart(): void {
  if (process.env.REMINDER_TOOL_DISABLE_AUTOSTART === '1') {
    log('auto-start skipped by REMINDER_TOOL_DISABLE_AUTOSTART');
    return;
  }
  const dataDir = app.getPath('userData');
  const args = app.isPackaged
    ? [`--data-dir=${dataDir}`]
    : [app.getAppPath(), '--no-sandbox', '--disable-gpu', `--data-dir=${dataDir}`];
  try {
    app.setLoginItemSettings({ openAtLogin: true, name: 'ReminderTool', path: process.execPath, args });
    const state = app.getLoginItemSettings({ path: process.execPath, args });
    let registryPresent = false;
    if (process.platform === 'win32') {
      const queryRegistry = () =>
        spawnSync(
          'reg.exe',
          ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'ReminderTool'],
          { windowsHide: true, encoding: 'utf8' },
        );
      const isOurEntry = (query: ReturnType<typeof queryRegistry>) =>
        query.status === 0 && query.stdout.includes(process.execPath) && query.stdout.includes(dataDir);
      registryPresent = isOurEntry(queryRegistry());
      if (state.openAtLogin) registryPresent = true;
      if (!registryPresent) {
      const quoted = (value: string) => (/\s/.test(value) ? `"${value}"` : value);
      const command = [quoted(process.execPath), ...args.map(quoted)].join(' ');
      const fallback = spawnSync(
        'reg.exe',
        [
          'add',
          'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
          '/v',
          'ReminderTool',
          '/t',
          'REG_SZ',
          '/d',
          command,
          '/f',
        ],
        { windowsHide: true, encoding: 'utf8' },
      );
        registryPresent = isOurEntry(queryRegistry());
        if (fallback.status !== 0 && !registryPresent) {
          log(`auto-start registry fallback failed status=${fallback.status} command=${command}`);
        }
      }
    }
    log(
      `auto-start registered=${state.openAtLogin || registryPresent} openAtLogin=${state.openAtLogin} registryEntry=${registryPresent} path=${process.execPath} args=${JSON.stringify(args)}`,
    );
  } catch (error) {
    log(`auto-start setup failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function checkForUpdatesNow(trigger: string): void {
  if (!updaterReady) {
    log(`auto-update check skipped trigger=${trigger}: not initialized`);
    return;
  }
  if (updateCheckInProgress) {
    log(`auto-update check skipped trigger=${trigger}: already in progress`);
    return;
  }
  updateCheckInProgress = true;
  updateCheckTrigger = trigger;
  log(`auto-update check requested trigger=${trigger}`);
  void autoUpdater
    .checkForUpdates()
    .catch((error: unknown) =>
      log(`auto-update check failed: ${error instanceof Error ? error.message : String(error)}`),
    )
    .finally(() => {
      updateCheckInProgress = false;
    });
}

function setupAutoUpdater(): void {
  if (!app.isPackaged || process.platform !== 'win32') {
    log('auto-update skipped: not a packaged Windows build');
    return;
  }
  if (process.env.REMINDER_TOOL_DISABLE_UPDATER === '1') {
    log('auto-update skipped by REMINDER_TOOL_DISABLE_UPDATER');
    return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => log('auto-update checking'));
  autoUpdater.on('update-available', (info) => {
    log(`auto-update available version=${info.version}`);
    if (updateCheckTrigger === 'menu') {
      tray?.displayBalloon({
        title: '墙钟发现新版本',
        content: `新版本 ${info.version} 正在后台下载…`,
        iconType: 'info',
      });
    }
  });
  autoUpdater.on('update-not-available', (info) => {
    log(`auto-update not available version=${info.version}`);
    if (updateCheckTrigger === 'menu') {
      tray?.displayBalloon({
        title: '墙钟已是新版本',
        content: `当前已是最新版本 ${info.version}。`,
        iconType: 'info',
      });
    }
  });
  autoUpdater.on('update-downloaded', (info) => {
    log(`auto-update downloaded version=${info.version}`);
    if (updateReadyVersion === info.version) return;
    updateReadyVersion = info.version;
    updatePromptDeferred = false;
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()) {
      void promptForUpdate(info.version);
    } else {
      tray?.displayBalloon({
        title: '墙钟有新版本',
        content: `新版本 ${info.version} 已下载，下次退出时自动安装。`,
        iconType: 'info',
      });
    }
  });
  autoUpdater.on('error', (error) => {
    log(`auto-update error: ${error.message}`);
    if (updateCheckTrigger === 'menu') {
      tray?.displayBalloon({
        title: '墙钟更新检查失败',
        content: '网络连接异常，请稍后重试。',
        iconType: 'warning',
      });
    }
  });
  updaterReady = true;
  setTimeout(() => checkForUpdatesNow('startup'), 8000);
  updateCheckTimer = setInterval(() => checkForUpdatesNow('interval'), 4 * 60 * 60 * 1000);
}

async function promptForUpdate(version: string): Promise<void> {
  if (updateDialogShowing || updatePromptDeferred) return;
  updateDialogShowing = true;
  try {
    const options = {
      type: 'info' as const,
      buttons: ['立即重启更新', '稍后'],
      defaultId: 0,
      cancelId: 1,
      title: '墙钟更新',
      message: `新版本 ${version} 已下载`,
      detail: '重启墙钟后会安装新版本。选择“稍后”则在下次退出时自动安装。',
      noLink: true,
    };
    const result =
      mainWindow && !mainWindow.isDestroyed()
        ? await dialog.showMessageBox(mainWindow, options)
        : await dialog.showMessageBox(options);
    if (result.response === 0) {
      log(`auto-update installing version=${version}`);
      autoUpdater.quitAndInstall();
    } else {
      updatePromptDeferred = true;
    }
  } catch (error) {
    log(`auto-update prompt failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    updateDialogShowing = false;
  }
}

function log(message: string): void {
  const line = `[${new Date().toISOString()}] ${message}`;
  process.stdout.write(`${line}\n`);
  try {
    if (logFile) fs.appendFileSync(logFile, `${line}\n`, 'utf8');
  } catch {
    // logging must never break the app
  }
}

function readConfigPath(): string | undefined {
  const index = process.argv.indexOf('--config');
  if (index >= 0) return process.argv[index + 1];
  const fromEnv = process.env.REMINDER_TOOL_CONFIG?.trim();
  if (fromEnv) return fromEnv;
  return undefined;
}

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${hours} 小时 ${String(minutes).padStart(2, '0')} 分 ${String(seconds).padStart(2, '0')} 秒`;
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 980,
    height: 700,
    minWidth: 780,
    minHeight: 560,
    title: '墙钟',
    backgroundColor: '#f4efe6',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });
  mainWindow.on('focus', () => {
    if (updateReadyVersion) void promptForUpdate(updateReadyVersion);
  });
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
  void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), { query: { view: 'main' } });
}

function createTray(): void {
  const iconPath = path.join(app.getAppPath(), 'assets', 'tray.png');
  const icon = nativeImage.createFromPath(iconPath);
  tray = new Tray(icon);
  tray.setToolTip('墙钟');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示状态窗口', click: () => showMainWindow() },
      { label: '立即检查更新', click: () => checkForUpdatesNow('menu') },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]),
  );
  tray.on('click', () => showMainWindow());
}

function closeOverlay(): void {
  if (activeOverlayTimer) {
    clearTimeout(activeOverlayTimer);
    activeOverlayTimer = null;
  }
  if (activeOverlay && !activeOverlay.isDestroyed()) {
    activeOverlay.destroy();
  }
  activeOverlay = null;
}

function showOverlay(payload: ReminderPayload): void {
  closeOverlay();
  const display = screen.getPrimaryDisplay();
  const { x, y, width, height } = display.workArea;
  const margin = 10;
  const overlayWidth = Math.min(520, Math.max(90, width - margin * 2));
  const overlayHeight = Math.min(300, Math.max(48, height - margin * 2));
  const win = new BrowserWindow({
    width: overlayWidth,
    height: overlayHeight,
    x: x + width - overlayWidth - margin,
    y: y + height - overlayHeight - margin,
    frame: false,
    transparent: true,
    focusable: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    closable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  activeOverlay = win;
  const overlayWebContentsId = win.webContents.id;
  overlayPayloads.set(overlayWebContentsId, payload);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true);
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    win.showInactive();
    log(`overlay shown kind=${payload.kind} bounds=${JSON.stringify(win.getBounds())}`);
    activeOverlayTimer = setTimeout(() => {
      if (!win.isDestroyed()) win.destroy();
    }, payload.durationMs);
  });
  win.on('closed', () => {
    overlayPayloads.delete(overlayWebContentsId);
    if (activeOverlay === win) {
      activeOverlay = null;
      activeOverlayTimer = null;
    }
  });
  void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), { query: { view: 'overlay' } });
}

function startRuntime(): void {
  const loaded = loadSettings(readConfigPath());
  const settings: Settings = loaded.settings;
  currentSettings = settings;
  log(`config source=${loaded.source} path=${loaded.configPath ?? '(defaults)'}`);
  log(`settings=${JSON.stringify(settings)}`);

  const stateFile = path.join(app.getPath('userData'), 'engine-state.json');
  logFile = path.join(app.getPath('userData'), 'app.log');
  log(`data dir=${app.getPath('userData')} state file=${stateFile}`);
  dailyInfoService = new DailyInfoService(path.join(app.getPath('userData'), 'daily-quote.json'), log);

  engine = new TimerEngine(settings, stateFile, {
    onReminder: (payload) => showOverlay(payload),
    onStatus: (status) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('engine:status', statusForViewer(status));
      }
      if (tray) tray.setToolTip(`墙钟 · 今日已累计 ${formatDuration(status.accumulatedMs)}`);
    },
    log,
  });
  engine.start();

  startWindowMonitor(settings);
}

function startWindowMonitor(settings: Settings): void {
  monitor?.stop();
  monitor = new WindowMonitor(
    settings.watchedApps,
    [process.pid],
    settings.pollIntervalMs,
    path.join(app.getAppPath(), 'native', 'window-monitor.ps1'),
    path.join(app.getPath('userData'), 'monitor-tmp'),
    {
      onUpdate: (active, activeApp) => engine?.setWindowActivity(active, activeApp),
      log,
    },
  );
  monitor.start();
}

function cloudToSettings(cloud: CloudSettings, base: Settings): Settings {
  return {
    ...base,
    windowStart: cloud.windowStart,
    windowEnd: cloud.windowEnd,
    promptIntervalSeconds: cloud.promptIntervalMinutes * 60,
    popupThresholdSeconds: cloud.popupThresholdMinutes * 60,
    watchedApps: cloud.watchedApps,
    lightTips: cloud.lightTips,
    strongTips: cloud.strongTips,
    lightSound: cloud.lightSound,
    strongSound: cloud.strongSound,
  };
}

function applyRuntimeSettings(next: Settings, trigger: string): void {
  const previous = currentSettings;
  currentSettings = next;
  engine?.updateSettings(next);
  const appsChanged =
    !previous ||
    previous.watchedApps.join(',') !== next.watchedApps.join(',') ||
    previous.pollIntervalMs !== next.pollIntervalMs;
  if (appsChanged) startWindowMonitor(next);
  log(`settings applied from cloud trigger=${trigger}`);
}

async function syncCloudSettings(trigger: string): Promise<void> {
  if (!authClient || syncingSettings) return;
  syncingSettings = true;
  try {
    const result = await authClient.loadCloudSettings();
    if (!result.ok) {
      log(`cloud settings sync failed trigger=${trigger} error=${result.error}`);
      return;
    }
    if (!result.settings) {
      log(`cloud settings absent trigger=${trigger}; keeping current settings`);
      return;
    }
    const nextJson = JSON.stringify(result.settings);
    if (nextJson === lastCloudSettingsJson) return;
    lastCloudSettingsJson = nextJson;
    applyRuntimeSettings(cloudToSettings(result.settings, currentSettings ?? DEFAULT_SETTINGS), trigger);
  } finally {
    syncingSettings = false;
  }
}

async function publishPresenceNow(trigger: string): Promise<void> {
  if (!authClient || syncingPresence) return;
  const state = await authClient.getState();
  if (!state.authenticated) return;
  const status = engine?.getStatus();
  if (!status) return;
  syncingPresence = true;
  try {
    const thresholdReached = status.accumulatedMs >= status.popupThresholdSeconds * 1000;
    const reminded = status.lastTriggeredAtMs > 0;
    const result = await authClient.publishMemberStatus({
      dateKey: status.dateKey,
      accumulatedMs: status.accumulatedMs,
      activeApp: status.activeApp,
      counting: status.counting,
      thresholdReached,
      reminded,
    });
    if (!result.ok) {
      log(`presence publish failed trigger=${trigger}`);
      return;
    }
    const signature = `${status.dateKey}|${status.activeApp ?? '-'}|${status.counting}|${thresholdReached}|${reminded}`;
    if (signature !== lastPresenceSignature) {
      lastPresenceSignature = signature;
      log(
        `presence updated trigger=${trigger} active=${status.activeApp ?? '-'} counting=${status.counting} accumulatedMs=${Math.round(status.accumulatedMs)} thresholdReached=${thresholdReached} reminded=${reminded}`,
      );
    }
  } finally {
    syncingPresence = false;
  }
}

ipcMain.handle('engine:status', () => {
  const status = engine?.getStatus() ?? null;
  return status ? statusForViewer(status) : null;
});
ipcMain.handle('auth:get-state', async () => {
  if (!authClient) return { authenticated: false, user: null };
  return authClient.getState();
});
ipcMain.handle('auth:sign-in', async (_event, payload: { username?: unknown; password?: unknown }) => {
  if (!authClient) return { ok: false, error: '登录服务尚未就绪，请稍后再试' };
  const username = typeof payload?.username === 'string' ? payload.username : '';
  const password = typeof payload?.password === 'string' ? payload.password : '';
  const result = await authClient.signIn(username, password);
  if (result.ok) {
    viewerIsAdmin = Boolean(result.user.isAdmin);
    lastPresenceSignature = '';
    await syncCloudSettings('sign-in');
    await publishPresenceNow('sign-in');
  }
  return result;
});
ipcMain.handle('auth:phone-bind-request', async (_event, phone: unknown) => {
  if (!authClient) return { ok: false, error: '登录服务尚未就绪，请稍后再试' };
  return authClient.requestPhoneBindCode(phone);
});
ipcMain.handle('auth:phone-bind-verify', async (_event, code: unknown) => {
  if (!authClient) return { ok: false, error: '登录服务尚未就绪，请稍后再试' };
  return authClient.verifyPhoneBindCode(code);
});
ipcMain.handle('auth:sign-out', async () => {
  await authClient?.markMemberOffline();
  await authClient?.signOut();
  viewerIsAdmin = false;
  lastCloudSettingsJson = '';
  lastPresenceSignature = '';
});
ipcMain.handle('settings:get', async () => {
  const state = await authClient?.getState();
  if (!state?.authenticated || !state.user?.isAdmin) return null;
  return currentSettings;
});
ipcMain.handle('settings:save', async (_event, payload: CloudSettings) => {
  if (!authClient) return { ok: false, error: '云端服务尚未就绪' };
  const result = await authClient.saveCloudSettings(payload);
  if (!result.ok) return result;
  const next = cloudToSettings(result.settings, currentSettings ?? DEFAULT_SETTINGS);
  lastCloudSettingsJson = JSON.stringify(result.settings);
  applyRuntimeSettings(next, 'admin-save');
  return { ok: true, settings: next };
});
ipcMain.handle('windows:list-visible', async () => {
  const state = await authClient?.getState();
  if (!state?.authenticated || !state.user?.isAdmin) {
    return { ok: false, error: '只有管理员可以选择受监控窗口' };
  }
  try {
    const windows = discoverVisibleWindows(
      path.join(app.getAppPath(), 'native', 'list-visible-windows.ps1'),
    ).filter((item) => item.pid !== process.pid);
    return { ok: true, windows };
  } catch (error) {
    log(`window list failed: ${error instanceof Error ? error.message : String(error)}`);
    return { ok: false, error: '读取当前窗口失败，请稍后重试' };
  }
});
ipcMain.handle('chat:list', async () => {
  if (!authClient) return { ok: false, error: '聊天室尚未就绪' };
  return authClient.listMessages();
});
ipcMain.handle('chat:send', async (_event, text: unknown) => {
  if (!authClient) return { ok: false, error: '聊天室尚未就绪' };
  return authClient.sendMessage(text);
});
ipcMain.handle('chat:mark-read', async (_event, upTo: unknown) => {
  if (!authClient) return { ok: false, error: '聊天室尚未就绪' };
  return authClient.markChatRead(upTo);
});
ipcMain.handle('presence:list', async () => {
  if (!authClient) return { ok: false, error: '成员状态尚未就绪' };
  return authClient.listMemberStatuses();
});
ipcMain.handle('quote:get', async () => dailyInfoService?.getQuote() ?? null);
ipcMain.handle('weather:get', async () => dailyInfoService?.getWeather() ?? null);
ipcMain.on('overlay:resize', (event, rawSize: unknown) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed() || win !== activeOverlay) return;
  const size = (rawSize ?? {}) as { width?: unknown; height?: unknown };
  const width = Math.ceil(Number(size.width));
  const height = Math.ceil(Number(size.height));
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 40 || height < 30) return;
  const display = screen.getPrimaryDisplay();
  const { x, y, width: displayWidth, height: displayHeight } = display.workArea;
  const margin = 10;
  const nextWidth = Math.min(Math.max(width, 90), Math.max(90, Math.min(520, displayWidth - margin * 2)));
  const nextHeight = Math.min(Math.max(height, 48), Math.max(48, displayHeight - margin * 2));
  const current = win.getBounds();
  if (current.width === nextWidth && current.height === nextHeight) return;
  const bounds = {
    x: x + displayWidth - nextWidth - margin,
    y: y + displayHeight - nextHeight - margin,
    width: nextWidth,
    height: nextHeight,
  };
  win.setBounds(bounds);
  log(`overlay resized bounds=${JSON.stringify(bounds)}`);
});
ipcMain.handle('overlay:payload', (event) => overlayPayloads.get(event.sender.id) ?? null);
ipcMain.on('overlay:event', (_event, data: { type?: string; detail?: string }) => {
  log(`overlay event: ${JSON.stringify(data)}`);
});

app.whenReady().then(() => {
  trace('app ready');
  Menu.setApplicationMenu(null);
  authClient = new CloudbaseAuth(log);
  createMainWindow();
  createTray();
  startRuntime();
  configureAutoStart();
  setupAutoUpdater();
  const overlayPreviewKind = process.env.REMINDER_TOOL_OVERLAY_PREVIEW;
  if (overlayPreviewKind === 'light' || overlayPreviewKind === 'strong') {
    setTimeout(() => {
      const tipFile = process.env.REMINDER_TOOL_OVERLAY_TIP_FILE;
      const fileTip = tipFile ? fs.readFileSync(tipFile, 'utf8') : '';
      showOverlay({
        kind: overlayPreviewKind,
        title: overlayPreviewKind === 'light' ? '轻轻提醒' : '休息提醒',
        tip: fileTip || process.env.REMINDER_TOOL_OVERLAY_TIP || '该休息一下啦。',
        soundUrl: process.env.REMINDER_TOOL_OVERLAY_PREVIEW_SOUND_URL || '',
        durationMs: 60000,
      });
    }, 1500);
  }
  void authClient.getState().then((state) => {
    viewerIsAdmin = Boolean(state.authenticated && state.user?.isAdmin);
    if (state.authenticated) {
      return syncCloudSettings('restore').then(() => publishPresenceNow('restore'));
    }
    return undefined;
  });
  presenceTimer = setInterval(() => {
    void publishPresenceNow('poll');
  }, 5000);
  settingsPollTimer = setInterval(() => {
    void authClient?.getState().then((state) => {
      if (state.authenticated) return syncCloudSettings('poll');
      return undefined;
    });
  }, 15000);
  trace('runtime started');
});

app.on('before-quit', () => {
  trace('before-quit');
  isQuitting = true;
  if (settingsPollTimer) {
    clearInterval(settingsPollTimer);
    settingsPollTimer = null;
  }
  if (presenceTimer) {
    clearInterval(presenceTimer);
    presenceTimer = null;
  }
  if (updateCheckTimer) {
    clearInterval(updateCheckTimer);
    updateCheckTimer = null;
  }
  void authClient?.markMemberOffline();
  closeOverlay();
  monitor?.stop();
  engine?.stop();
});

app.on('activate', () => {
  showMainWindow();
});

app.on('window-all-closed', () => {
  // Keep running in the tray until the user chooses "退出".
});

app.on('second-instance', () => {
  showMainWindow();
});
