import cloudbase from '@cloudbase/js-sdk';

const ENV_ID = 'frequent-ox-d2gx43z5le8575d23';
const app = cloudbase.init({ env: ENV_ID, region: 'ap-shanghai' });
const auth = app.auth();
const db = app.database();
const bridge = window.AndroidBridge;

const $ = (id) => document.getElementById(id);
let pendingVerify = null;
let currentUser = null;
let config = null;
let deviceId = localStorage.getItem('qz_device_id') || '';
if (!deviceId) {
  deviceId = `android-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  localStorage.setItem('qz_device_id', deviceId);
}
let pollTimer = null;
let statusTimer = null;
let syncingStatus = false;
let installedApps = [];
let selectedApps = new Set();

function message(elementId, text, kind = '') {
  const element = $(elementId);
  element.textContent = text;
  element.className = `message${kind ? ` ${kind}` : ''}`;
}

function setLoginMessage(text, kind = '') {
  message('loginMsg', text, kind);
}

function setMainMessage(text, kind = '') {
  message('mainMsg', text, kind);
}

function normalizePhone(value) {
  const compact = String(value || '').trim().replace(/[\s-]/g, '');
  if (/^1[3-9]\d{9}$/.test(compact)) return `+86${compact}`;
  if (/^\+\d{8,15}$/.test(compact)) return compact;
  return '';
}

function userProfile(user) {
  const metadata = user?.user_metadata || {};
  const uid = String(user?.id ?? user?.uid ?? metadata.uid ?? '');
  const phone = String(user?.phone_number ?? metadata.phone_number ?? '');
  const username = String(metadata.username ?? user?.username ?? phone ?? uid);
  const displayName = String(
    metadata.nickName ?? metadata.nickname ?? user?.nickName ?? user?.name ?? metadata.name ?? user?.username ?? phone ?? '成员',
  );
  return { uid, username, displayName, phone };
}

function formatClock(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function localDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseJson(value, fallback) {
  try {
    return JSON.parse(value) || fallback;
  } catch {
    return fallback;
  }
}

async function fetchSettings() {
  const response = await db.collection('settings').doc('global').get();
  if (response?.error) throw response.error;
  let raw = Array.isArray(response?.data) ? response.data[0] : response?.data;
  if (raw && raw.data && typeof raw.data === 'object') raw = raw.data;
  if (!raw) throw new Error('云端还没有管理员设置');
  const lightTips = Array.isArray(raw.lightTips) ? raw.lightTips.map(String) : [];
  const strongTips = Array.isArray(raw.strongTips) ? raw.strongTips.map(String) : [];
  return {
    windowStart: String(raw.windowStart ?? '14:00'),
    windowEnd: String(raw.windowEnd ?? '18:00'),
    promptIntervalMinutes: Number(raw.promptIntervalMinutes ?? 30),
    popupThresholdMinutes: Number(raw.popupThresholdMinutes ?? 120),
    lightTips,
    strongTips,
  };
}

function showLogin() {
  $('loginView').hidden = false;
  $('mainView').hidden = true;
  $('logoutBtn').hidden = true;
  if (pollTimer) clearInterval(pollTimer);
  if (statusTimer) clearInterval(statusTimer);
  pollTimer = null;
  statusTimer = null;
  currentUser = null;
  config = null;
  setLoginMessage('');
}

async function onLoggedIn(rawUser) {
  currentUser = rawUser;
  $('loginView').hidden = true;
  $('mainView').hidden = false;
  $('logoutBtn').hidden = false;
  $('accountName').textContent = rawUser.displayName;
  $('accountDetail').textContent = rawUser.phone || rawUser.username;
  try {
    config = await fetchSettings();
    setMainMessage(`已读取管理员设置：${config.windowStart}–${config.windowEnd}，手机单独累计。`, 'ok');
  } catch (error) {
    setMainMessage(`读取管理员设置失败：${error?.message || '请检查网络'}`, 'error');
  }
  selectedApps = new Set(parseJson(bridge.getSelectedApps(), []));
  if (pollTimer) clearInterval(pollTimer);
  if (statusTimer) clearInterval(statusTimer);
  pollTimer = setInterval(refreshState, 1000);
  statusTimer = setInterval(syncStatus, 3000);
  await refreshState();
  await syncStatus();
}

async function sendCode() {
  const phone = normalizePhone($('phoneInput').value);
  if (!phone) {
    setLoginMessage('请输入有效的手机号', 'error');
    return;
  }
  $('sendCodeBtn').disabled = true;
  setLoginMessage('正在发送短信验证码…');
  try {
    const result = await auth.signInWithOtp({ phone, options: { shouldCreateUser: false } });
    if (result?.error || !result?.data?.verifyOtp) {
      setLoginMessage(`发送失败：${result?.error?.message || '请确认该手机号已在电脑端绑定账号'}`, 'error');
      return;
    }
    pendingVerify = result.data.verifyOtp;
    setLoginMessage('验证码已发送，请查看短信。', 'ok');
  } catch (error) {
    setLoginMessage(`发送失败：${error?.message || '请检查网络后重试'}`, 'error');
  } finally {
    $('sendCodeBtn').disabled = false;
  }
}

async function loginWithCode() {
  const code = $('codeInput').value.trim();
  if (!pendingVerify) {
    setLoginMessage('请先获取短信验证码', 'error');
    return;
  }
  if (!/^\d{4,8}$/.test(code)) {
    setLoginMessage('请输入收到的验证码', 'error');
    return;
  }
  $('loginBtn').disabled = true;
  setLoginMessage('正在验证…');
  try {
    const result = await pendingVerify({ token: code });
    if (result?.error || !result?.data?.session) {
      setLoginMessage(`登录失败：${result?.error?.message || '验证码不正确或已过期'}`, 'error');
      return;
    }
    const session = result.data.session;
    localStorage.setItem('qz_session', JSON.stringify(session));
    pendingVerify = null;
    const rawUser = result.data.user ?? result.data.session?.user;
    await onLoggedIn(userProfile(rawUser));
  } catch (error) {
    setLoginMessage(`登录失败：${error?.message || '请检查网络后重试'}`, 'error');
  } finally {
    $('loginBtn').disabled = false;
  }
}

async function restoreLogin() {
  const saved = parseJson(localStorage.getItem('qz_session') || '', null);
  if (!saved?.access_token || !saved?.refresh_token) return false;
  try {
    await auth.setSession({ access_token: saved.access_token, refresh_token: saved.refresh_token });
    let rawUser = await auth.getCurrentUser();
    if (!rawUser) {
      const result = await auth.getSession();
      rawUser = result?.data?.user ?? result?.data?.session?.user;
    }
    if (!rawUser) return false;
    await onLoggedIn(userProfile(rawUser));
    return true;
  } catch {
    localStorage.removeItem('qz_session');
    return false;
  }
}

async function logout() {
  try {
    await auth.signOut();
  } catch {
    // Network sign-out failure must not prevent local logout.
  }
  localStorage.removeItem('qz_session');
  if (bridge) bridge.stopMonitoring();
  showLogin();
}

function info() {
  return parseJson(bridge?.getInfo() || '{}', {});
}

function nativeState() {
  return parseJson(bridge?.getState() || '{}', {});
}

async function refreshState() {
  const state = nativeState();
  const deviceInfo = info();
  $('clock').textContent = formatClock(state.accumulatedMs || 0);
  $('selectedSummary').textContent = selectedApps.size
    ? `已选择 ${selectedApps.size} 个 App；只统计这些 App 在前台的使用时间。`
    : '还没有选择受监控 App。';
  const counting = Boolean(state.counting);
  $('monitorDot').className = `monitor-dot${counting ? ' is-on' : ''}`;
  let stateText = '等待开始手机计时';
  if (state.error) stateText = String(state.error);
  else if (state.dateKey) {
    if (counting) stateText = `正在计时 · ${state.activeApp || '受监控 App'}`;
    else if (state.withinWindow) stateText = '计时时段内 · 当前没有受监控 App 在前台';
    else stateText = '当前不在管理员设定的时段内';
  }
  $('stateText').textContent = stateText;
  $('usageBtn').textContent = deviceInfo.hasUsageAccess ? '已授权「使用情况访问」' : '去授权「使用情况访问」';
  $('usageBtn').className = `action${deviceInfo.hasUsageAccess ? '' : ' primary'}`;
  $('notifyBtn').hidden = Boolean(deviceInfo.hasNotificationPermission);
  $('startBtn').disabled = Boolean(state.counting);
  $('stopBtn').disabled = false;
}

function buildNativeConfig() {
  return JSON.stringify({
    windowStart: config.windowStart,
    windowEnd: config.windowEnd,
    promptIntervalMinutes: config.promptIntervalMinutes,
    popupThresholdMinutes: config.popupThresholdMinutes,
    lightTips: config.lightTips,
    strongTips: config.strongTips,
    lightDurationMs: 6000,
    strongDurationMs: 9000,
  });
}

async function startMonitoring() {
  const deviceInfo = info();
  if (!deviceInfo.hasUsageAccess) {
    setMainMessage('请先授权「使用情况访问」，系统设置里找到墙钟并允许。', 'error');
    bridge.openUsageAccessSettings();
    return;
  }
  if (!deviceInfo.hasNotificationPermission) {
    bridge.requestNotificationPermission();
    setMainMessage('请允许墙钟发送通知，然后再次点击开始。', 'error');
    return;
  }
  if (!selectedApps.size) {
    setMainMessage('请先点击「选择受监控 App」勾选要统计的应用。', 'error');
    return;
  }
  if (!config) {
    setMainMessage('还没有读到管理员设置，请检查网络后重启墙钟。', 'error');
    return;
  }
  try {
    bridge.startMonitoring(buildNativeConfig());
    setMainMessage('已开始手机计时，墙钟会保持一个常驻通知。', 'ok');
  } catch {
    setMainMessage('启动手机计时失败，请重试。', 'error');
  }
  await refreshState();
}

async function syncStatus() {
  if (!currentUser || !config || !bridge || syncingStatus) return;
  const state = nativeState();
  if (!state.dateKey) return;
  syncingStatus = true;
  try {
    const now = new Date().toISOString();
    const accumulated = Number(state.accumulatedMs) || 0;
    const strongMs = Math.round(config.popupThresholdMinutes * 60000);
    const docId = `${currentUser.uid}__android__${deviceId}`;
    await db.collection('member_status').doc(docId).set({
      uid: currentUser.uid,
      username: currentUser.username,
      displayName: currentUser.displayName,
      online: true,
      lastSeenAt: now,
      updatedAt: now,
      dateKey: state.dateKey,
      accumulatedMs: accumulated,
      activeApp: state.activeApp || null,
      counting: Boolean(state.counting),
      thresholdReached: accumulated >= strongMs,
      reminded: Number(state.lastTriggeredAtMs) > 0,
      platform: 'android',
      deviceId,
      deviceName: bridge.getDeviceName(),
    });
  } catch {
    // Network failures are retried on the next 3-second heartbeat.
  } finally {
    syncingStatus = false;
  }
}

async function openPicker() {
  installedApps = parseJson(bridge?.getInstalledApps() || '[]', []);
  selectedApps = new Set(parseJson(bridge?.getSelectedApps() || '[]', []));
  renderAppList();
  $('pickerView').hidden = false;
  $('pickerView').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderAppList() {
  const list = $('appList');
  list.textContent = '';
  if (!installedApps.length) {
    const empty = document.createElement('div');
    empty.className = 'app-option';
    empty.textContent = '没有读取到可选择的 App。';
    list.appendChild(empty);
    return;
  }
  for (const item of installedApps) {
    const label = document.createElement('label');
    label.className = 'app-option';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = selectedApps.has(item.packageName);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) selectedApps.add(item.packageName);
      else selectedApps.delete(item.packageName);
    });
    const text = document.createElement('span');
    text.textContent = item.label || item.packageName;
    const packageName = document.createElement('small');
    packageName.textContent = item.packageName;
    text.appendChild(packageName);
    label.appendChild(checkbox);
    label.appendChild(text);
    list.appendChild(label);
  }
}

function bindEvents() {
  $('sendCodeBtn').addEventListener('click', sendCode);
  $('loginBtn').addEventListener('click', loginWithCode);
  $('logoutBtn').addEventListener('click', logout);
  $('usageBtn').addEventListener('click', () => {
    bridge.openUsageAccessSettings();
    setMainMessage('授权后返回墙钟，会自动显示授权状态。');
  });
  $('notifyBtn').addEventListener('click', () => {
    bridge.requestNotificationPermission();
    setMainMessage('请允许墙钟发送通知。');
  });
  $('pickBtn').addEventListener('click', openPicker);
  $('closePickerBtn').addEventListener('click', () => { $('pickerView').hidden = true; });
  $('saveAppsBtn').addEventListener('click', async () => {
    bridge.setSelectedApps(JSON.stringify([...selectedApps]));
    $('pickerView').hidden = true;
    setMainMessage(`已保存 ${selectedApps.size} 个受监控 App。`, 'ok');
    await refreshState();
  });
  $('startBtn').addEventListener('click', startMonitoring);
  $('stopBtn').addEventListener('click', async () => {
    bridge.stopMonitoring();
    setMainMessage('已停止手机计时。');
    await refreshState();
  });
}

async function main() {
  if (!bridge) {
    setLoginMessage('请在墙钟 Android App 中打开这个页面。', 'error');
    return;
  }
  bindEvents();
  const restored = await restoreLogin();
  if (!restored) showLogin();
  setInterval(() => { if (currentUser) void refreshState(); }, 1500);
}

void main();
