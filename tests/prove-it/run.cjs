const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const http = require('node:http');
const { _electron: electron } = require('playwright-core');

const projectRoot = path.resolve(__dirname, '..', '..');
const electronExe = path.join(projectRoot, 'node_modules', 'electron', 'dist', 'electron.exe');
const dataDir = process.env.REMINDER_TOOL_E2E_DATA_DIR || path.join(projectRoot, 'artifacts', 'login-test-data');
const screenshotDir = path.join(__dirname, 'screenshots');
const checks = [];
const consoleErrors = [];
let electronApp = null;
let page = null;
let adminSettings = null;
let entranceResult = null;

function check(name, run) {
  checks.push({ name, run });
}

function localDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getTipClauses() {
  const { splitTipClauses } = require(path.join(projectRoot, 'dist-electron', 'tip-clauses.js'));
  return {
    light: splitTipClauses(adminSettings.lightTips),
    strong: splitTipClauses(adminSettings.strongTips),
  };
}

async function waitForDailyInfo() {
  await page.waitForSelector('.daily-quote', { timeout: 20000 });
  await page.waitForFunction(
    () => {
      const quote = document.querySelector('.daily-quote')?.textContent ?? '';
      const weather = document.querySelector('.daily-weather')?.textContent ?? '';
      return !quote.includes('正在获取') && !weather.includes('正在获取') && weather.includes('°C');
    },
    null,
    { timeout: 30000 },
  );
  await page.waitForSelector('.member-card.mine.online', { timeout: 20000 });
}

async function captureLoginEntrance() {
  await page.waitForSelector('.entrance-layer', { timeout: 5000 });
  const title = (await page.locator('.entrance-title').innerText()).replace(/\s+/g, '');
  const characters = await page.locator('.entrance-char').count();
  assert.equal(title, '堂堂登场');
  assert.equal(characters, 4);
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(screenshotDir, '08-entrance-mid.png') });
  await page.waitForFunction(
    () => {
      const layerElement = document.querySelector('.entrance-layer');
      if (!layerElement) return false;
      const charElements = [...document.querySelectorAll('.entrance-char')];
      return (
        parseFloat(getComputedStyle(layerElement).opacity) > 0.8 &&
        charElements.length === 4 &&
        charElements.every((element) => parseFloat(getComputedStyle(element).opacity) > 0.9)
      );
    },
    null,
    { timeout: 8000 },
  );
  await page.screenshot({ path: path.join(screenshotDir, '09-entrance-title.png') });
  entranceResult = { title, characters, cleared: false };
  await page.waitForSelector('.entrance-layer', { state: 'detached', timeout: 12000 });
  entranceResult.cleared = true;
}

async function captureOverlay(kind, tip, filename, options = {}) {
  const previewDataDir = path.join(projectRoot, 'artifacts', 'prove-it-overlay-data');
  fs.mkdirSync(previewDataDir, { recursive: true });
  const tipFile = path.join(previewDataDir, `${kind}-tip.txt`);
  fs.writeFileSync(tipFile, tip, 'utf8');
  const logFile = path.join(previewDataDir, 'app.log');
  const logStart = fs.existsSync(logFile) ? fs.statSync(logFile).size : 0;
  const previewEnv = { ...process.env };
  delete previewEnv.ELECTRON_RUN_AS_NODE;
  delete previewEnv.REMINDER_TOOL_CONFIG;
  delete previewEnv.REMINDER_TOOL_SETTINGS_DOC_ID;
  delete previewEnv.REMINDER_TOOL_SETTINGS_MIGRATE_FROM;
  delete previewEnv.REMINDER_TOOL_ADMIN_UIDS;
  previewEnv.REMINDER_TOOL_DATA_DIR = previewDataDir;
  previewEnv.REMINDER_TOOL_DISABLE_AUTOSTART = '1';
  previewEnv.REMINDER_TOOL_OVERLAY_PREVIEW = kind;
  delete previewEnv.REMINDER_TOOL_OVERLAY_TIP;
  previewEnv.REMINDER_TOOL_OVERLAY_TIP_FILE = tipFile;
  if (options.soundUrl) previewEnv.REMINDER_TOOL_OVERLAY_PREVIEW_SOUND_URL = options.soundUrl;
  else delete previewEnv.REMINDER_TOOL_OVERLAY_PREVIEW_SOUND_URL;
  const previewApp = await electron.launch({
    executablePath: electronExe,
    args: [projectRoot, '--no-sandbox', '--disable-gpu'],
    cwd: projectRoot,
    env: previewEnv,
    timeout: 30000,
  });
  previewApp.on('window', (previewPage) => {
    previewPage.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(`overlay console: ${message.text()}`);
    });
    previewPage.on('pageerror', (error) => consoleErrors.push(`overlay pageerror: ${error.message}`));
  });
  try {
    let overlayPage = null;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline && !overlayPage) {
      overlayPage = previewApp.windows().find((candidate) => candidate.url().includes('view=overlay')) ?? null;
      if (!overlayPage) await new Promise((resolve) => setTimeout(resolve, 200));
    }
    assert.ok(overlayPage, `没有出现 ${kind} 提醒浮窗`);
    await overlayPage.waitForSelector('.overlay-card', { timeout: 10000 });
    await overlayPage.waitForTimeout(kind === 'strong' ? 2400 : 1600);
    const shownTip = await overlayPage.locator('.overlay-tip').textContent();
    assert.equal(shownTip, tip, '提醒浮窗没有逐字显示完整文案');
    const metrics = await overlayPage.evaluate(() => {
      const rect = (selector) => {
        const element = document.querySelector(selector);
        if (!element) throw new Error(`missing ${selector}`);
        const box = element.getBoundingClientRect();
        return {
          left: box.left,
          top: box.top,
          right: box.right,
          bottom: box.bottom,
          width: box.width,
          height: box.height,
        };
      };
      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        card: rect('.overlay-card'),
        kicker: rect('.overlay-kicker'),
        tip: rect('.overlay-tip'),
      };
    });
    const widestText = Math.max(metrics.kicker.width, metrics.tip.width);
    const horizontalExtra = metrics.card.width - widestText;
    const textTop = Math.min(metrics.kicker.top, metrics.tip.top);
    const textBottom = Math.max(metrics.kicker.bottom, metrics.tip.bottom);
    const verticalExtra = metrics.card.height - (textBottom - textTop);
    console.log(
      `  ${kind} overlay: 文本${tip.length}字/${tip.split('\n').length}行, window=${metrics.innerWidth}x${metrics.innerHeight}px, ` +
        `card=${metrics.card.width.toFixed(1)}x${metrics.card.height.toFixed(1)}px, ` +
        `文字宽=${widestText.toFixed(1)}px, 背景横向多出=${horizontalExtra.toFixed(1)}px, 纵向多出=${verticalExtra.toFixed(1)}px`,
    );
    assert.ok(horizontalExtra >= 0 && horizontalExtra <= 24, `背景横向多出 ${horizontalExtra.toFixed(1)}px，未贴合文字`);
    assert.ok(verticalExtra >= 0 && verticalExtra <= 18, `背景纵向多出 ${verticalExtra.toFixed(1)}px，未贴合文字`);
    assert.ok(Math.abs(metrics.innerWidth - metrics.card.width - 24) <= 3, '浮窗宽度没有收缩到文字背景');
    assert.ok(Math.abs(metrics.innerHeight - metrics.card.height - 24) <= 3, '浮窗高度没有收缩到文字背景');
    await overlayPage.screenshot({ path: path.join(screenshotDir, filename), omitBackground: true });
    if (options.expectAudio) {
      let logText = '';
      const logDeadline = Date.now() + 8000;
      while (Date.now() < logDeadline) {
        if (fs.existsSync(logFile)) {
          const currentSize = fs.statSync(logFile).size;
          if (currentSize > logStart) {
            const fd = fs.openSync(logFile, 'r');
            const buffer = Buffer.alloc(currentSize - logStart);
            fs.readSync(fd, buffer, 0, buffer.length, logStart);
            fs.closeSync(fd);
            logText = buffer.toString('utf8');
            if (logText.includes('overlay event: {"type":"audio","detail":"playing"}')) break;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      assert.ok(
        logText.includes('overlay event: {"type":"audio","detail":"playing"}'),
        `没有收到音效播放成功日志：${logText.slice(-800)}`,
      );
    }
  } finally {
    await previewApp.close().catch(() => {});
  }
}

async function main() {
  fs.mkdirSync(screenshotDir, { recursive: true });
  assert.ok(fs.existsSync(path.join(dataDir, 'cloudbase-session.bin')), `缺少已登录的数据目录：${dataDir}`);
  assert.ok(fs.existsSync(electronExe), `缺少 Electron 可执行文件：${electronExe}`);

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.REMINDER_TOOL_CONFIG;
  delete env.REMINDER_TOOL_SETTINGS_DOC_ID;
  delete env.REMINDER_TOOL_SETTINGS_MIGRATE_FROM;
  delete env.REMINDER_TOOL_ADMIN_UIDS;
  env.REMINDER_TOOL_DATA_DIR = dataDir;
  env.REMINDER_TOOL_DISABLE_AUTOSTART = '1';

  try {
    electronApp = await electron.launch({
      executablePath: electronExe,
      args: [projectRoot, '--no-sandbox', '--disable-gpu'],
      cwd: projectRoot,
      env,
      timeout: 30000,
    });
    page = await electronApp.firstWindow({ timeout: 30000 });
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(`console: ${message.text()}`);
    });
    page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));
    await page.waitForSelector('.hero', { timeout: 30000 });
    await captureLoginEntrance();
    await waitForDailyInfo();
  } catch (error) {
    console.error(`FAIL 启动客户端：${error instanceof Error ? error.message : String(error)}`);
    if (page) {
      try {
        fs.mkdirSync(screenshotDir, { recursive: true });
        await page.screenshot({ path: path.join(screenshotDir, 'failure.png') });
      } catch {
        // Keep the original launch error.
      }
    }
    if (electronApp) await electronApp.close().catch(() => {});
    process.exit(1);
  }

  check('启动后界面显示每日名言，且不是占位/失败文案', async () => {
    const text = (await page.locator('.daily-quote').innerText()).trim();
    assert.ok(text.startsWith('每日名言'), text);
    assert.ok(text.slice('每日名言'.length).trim().length >= 6, text);
    assert.ok(!text.includes('正在获取'), text);
    assert.ok(!text.includes('暂时没取到') && !text.includes('暂时没有取到'), text);
    const source = (await page.locator('.daily-quote-source').innerText()).trim();
    assert.match(source, /^—\s+\S/);
    assert.ok(source.length >= 3, source);
    await page.screenshot({ path: path.join(screenshotDir, '01-dashboard-daily-info.png') });
  });

  check('软件名称为墙钟（窗口标题、主界面标题、应用名）', async () => {
    assert.equal(await page.title(), '墙钟');
    assert.equal((await page.locator('.app-header h1').innerText()).trim(), '墙钟');
    const appName = await electronApp.evaluate(({ app }) => app.getName());
    assert.equal(appName, '墙钟');
  });

  check('登录后播放透明「堂堂登场」入场动画并自动退场', async () => {
    assert.ok(entranceResult, '未捕获到入场动画');
    assert.equal(entranceResult.title, '堂堂登场');
    assert.equal(entranceResult.characters, 4);
    assert.equal(entranceResult.cleared, true, '入场动画没有自动退场');
  });

  check('可读取管理员设置里的轻/强提醒文案', async () => {
    adminSettings = await page.evaluate(() => window.reminder.getSettings());
    assert.ok(adminSettings, '需要管理员登录态才能读取文案和音效设置');
    assert.ok(Array.isArray(adminSettings.lightTips) && adminSettings.lightTips.length >= 1);
    assert.ok(Array.isArray(adminSettings.strongTips) && adminSettings.strongTips.length >= 1);
  });

  check('提醒引擎按逗号拆句、每句去掉结尾逗号并随机轮换，同时保留在线音效链接', async () => {
    assert.ok(adminSettings, '缺少管理员设置');
    const { TimerEngine } = require(path.join(projectRoot, 'dist-electron', 'engine.js'));
    const { splitTipClauses } = require(path.join(projectRoot, 'dist-electron', 'tip-clauses.js'));
    const { isSupportedSoundSource } = require(path.join(projectRoot, 'dist-electron', 'sound-source.js'));
    const { normalizeWatchedApps } = require(path.join(projectRoot, 'dist-electron', 'app-names.js'));
    assert.deepEqual(
      normalizeWatchedApps(['LimbusCompany', 'STEAM.EXE', ' limbuscompany ']),
      ['LimbusCompany.exe', 'STEAM.EXE'],
      '受监控应用名没有保留原始大小写 / 自动补 .exe / 忽略大小写去重',
    );
    const { discoverVisibleWindows } = require(path.join(projectRoot, 'dist-electron', 'window-picker.js'));
    const visibleWindows = discoverVisibleWindows(
      path.join(projectRoot, 'native', 'list-visible-windows.ps1'),
    );
    assert.ok(visibleWindows.length > 0, '窗口选择列表没有返回当前可见窗口');
    assert.ok(
      visibleWindows.every((item) => item.title && item.processName && item.pid > 0),
      '窗口选择列表缺少标题、进程名或 PID',
    );
    assert.equal(isSupportedSoundSource('https://example.com/sound.mp3'), true);
    assert.equal(isSupportedSoundSource('http://127.0.0.1:4567/sound.wav'), true);
    assert.equal(isSupportedSoundSource(adminSettings.lightSound), true);
    assert.equal(isSupportedSoundSource('not-a-sound'), false);
    assert.equal(isSupportedSoundSource('javascript:alert(1)'), false);

    const settings = {
      ...adminSettings,
      lightSound: 'https://example.com/light-test.mp3',
      strongSound: 'http://127.0.0.1:4567/strong.wav',
    };
    const payloads = [];
    const engine = new TimerEngine(
      settings,
      path.join(projectRoot, 'artifacts', 'prove-it-engine-state.json'),
      { onReminder: (payload) => payloads.push(payload), onStatus: () => {}, log: () => {} },
    );
    const lightClauses = splitTipClauses(adminSettings.lightTips);
    const strongClauses = splitTipClauses(adminSettings.strongTips);
    assert.ok(lightClauses.length > 3, '轻提示应当拆出多句');
    assert.ok(strongClauses.length > 3, '强提醒应当拆出多句');
    assert.ok(lightClauses.every((clause) => !/[，,]/.test(clause)), '轻提示分句里仍然显示了逗号');
    assert.ok(strongClauses.every((clause) => !/[，,]/.test(clause)), '强提醒分句里仍然显示了逗号');
    for (const kind of ['light', 'strong']) {
      const expected = kind === 'light' ? lightClauses : strongClauses;
      const seen = [];
      for (let i = 0; i < 80; i += 1) {
        payloads.length = 0;
        engine.emitReminder(kind);
        assert.equal(payloads.length, 1);
        const tip = payloads[0].tip;
        assert.ok(expected.includes(tip), `${kind} 提示不是逗号分句池中的一句：${tip}`);
        assert.ok(!/[，,]/.test(tip), `${kind} 提示仍然显示逗号：${tip}`);
        if (seen.length > 0) assert.notEqual(tip, seen[seen.length - 1], `${kind} 连续两次显示了同一句`);
        seen.push(tip);
        if (kind === 'light') assert.equal(payloads[0].soundUrl, settings.lightSound);
        else assert.equal(payloads[0].soundUrl, settings.strongSound);
      }
      assert.ok(new Set(seen).size > 1, `${kind} 提示没有随机轮换`);
    }
  });

  check('每日名言按本地日期写入缓存，刷新后当天仍是同一条', async () => {
    const before = (await page.locator('.daily-quote').innerText()).trim();
    const cacheFile = path.join(dataDir, 'daily-quote.json');
    assert.ok(fs.existsSync(cacheFile), `缺少名言缓存：${cacheFile}`);
    const cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    assert.equal(cache.dateKey, localDateKey(new Date()));
    assert.ok(cache.text.length >= 2, '名言缓存正文为空');
    assert.ok(before.includes(cache.text), '界面没有显示缓存里的名言');
    if (cache.source) assert.ok(before.includes(cache.source), '界面没有显示缓存里的出处');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.hero', { timeout: 30000 });
    await page.waitForSelector('.entrance-layer', { state: 'visible', timeout: 5000 });
    await page.waitForSelector('.entrance-layer', { state: 'detached', timeout: 12000 });
    await waitForDailyInfo();
    const after = (await page.locator('.daily-quote').innerText()).trim();
    assert.equal(after, before, '同一天刷新后名言发生了变化');
    await page.screenshot({ path: path.join(screenshotDir, '02-quote-after-reload.png') });
  });

  check('本地天气提醒与当前天气数据一致并包含防护建议', async () => {
    const weather = await page.evaluate(() => window.reminder.getWeather());
    assert.ok(weather, '天气接口没有返回数据');
    assert.ok(typeof weather.city === 'string' && weather.city.length > 0, '城市名为空');
    assert.ok(Number.isFinite(weather.temperatureC) && weather.temperatureC > -60 && weather.temperatureC < 70);
    assert.ok(Number.isFinite(weather.highC) && Number.isFinite(weather.lowC), '最高/最低温不是数字');
    assert.ok(weather.highC >= weather.lowC, '最高温低于最低温');
    assert.ok(Number.isFinite(weather.precipitationProbability), '降水概率不是数字');
    assert.ok(typeof weather.tip === 'string' && weather.tip.endsWith('。'), `天气建议为空：${weather.tip}`);
    const text = (await page.locator('.daily-weather').innerText()).trim();
    assert.ok(text.startsWith('本地天气'), text);
    assert.ok(!text.includes('暂时没有取到') && !text.includes('正在获取'), text);
    assert.ok(text.includes(weather.city), text);
    assert.ok(text.includes(weather.condition), text);
    assert.ok(text.includes(`${Math.round(weather.temperatureC)}°C`), text);
    assert.ok(text.includes(`降水 ${Math.round(weather.precipitationProbability)}%`), text);
    assert.ok(text.includes(weather.tip), text);
    await page.screenshot({ path: path.join(screenshotDir, '03-weather-reminder.png') });
  });

  check('Windows 自启动项已注册，并指向当前 Electron、项目目录和数据目录', async () => {
    const result = spawnSync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'ReminderTool'],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 0, `未找到 ReminderTool 启动项：${result.stderr}`);
    assert.ok(result.stdout.includes(electronExe), result.stdout);
    assert.ok(result.stdout.includes(projectRoot), result.stdout);
    assert.ok(result.stdout.includes(`--data-dir=${dataDir}`), result.stdout);
    assert.ok(!result.stdout.includes('--disable-autostart'), result.stdout);
  });

  check('轻提醒只随机显示一句用户文案，句尾逗号不显示，背景紧贴文字', async () => {
    assert.ok(adminSettings, '缺少管理员设置');
    const clauses = getTipClauses().light;
    const tip = clauses.find((clause) => clause.length >= 8) ?? clauses[0];
    assert.ok(tip && !/[，,]/.test(tip));
    await captureOverlay('light', tip, '04-overlay-tight-light.png');
  });

  check('强提醒只随机显示一句用户文案，句尾逗号不显示，背景紧贴文字', async () => {
    assert.ok(adminSettings, '缺少管理员设置');
    const clauses = getTipClauses().strong;
    const tip = clauses.reduce((longest, clause) => (clause.length > longest.length ? clause : longest), '');
    assert.ok(tip && !/[，,]/.test(tip));
    await captureOverlay('strong', tip, '05-overlay-tight-strong.png');
  });

  check('管理员设置界面可以提供自定义在线音效链接', async () => {
    assert.ok(adminSettings, '缺少管理员设置');
    await page.getByRole('button', { name: '管理员设置' }).click();
    await page.waitForSelector('.settings-panel', { timeout: 10000 });
    try {
      const windowList = await page.evaluate(() => window.reminder.listVisibleWindows());
      assert.equal(windowList.ok, true, JSON.stringify(windowList));
      assert.ok(Array.isArray(windowList.windows), '当前窗口列表格式错误');
      assert.ok(
        windowList.windows.every((item) => item.title && item.processName.endsWith('.exe') && item.pid > 0),
        '当前窗口列表缺少标题、.exe 进程名或 PID',
      );
      await page.getByRole('button', { name: /从当前打开的窗口选择/ }).click();
      await page.waitForSelector('.watched-picker', { timeout: 10000 });
      const windowOptions = page.locator('.watched-window-option');
      if ((await windowOptions.count()) > 0) {
        const firstProcess = (await windowOptions.first().locator('strong').innerText()).trim();
        await windowOptions.first().click();
        assert.ok(
          (await page.locator('.settings-form textarea').first().inputValue()).includes(firstProcess),
          '点选窗口后没有把真实进程名加入受监控应用',
        );
      }
      await page.screenshot({ path: path.join(screenshotDir, '10-window-picker.png') });
      await page.locator('.watched-picker-close').click();
      await page.waitForSelector('.watched-picker', { state: 'detached', timeout: 5000 });
      const selects = page.locator('.settings-panel select');
      assert.equal(await selects.count(), 2, '应当有轻/强两个音效选择框');
      const lightOptions = await selects.nth(0).locator('option').allTextContents();
      assert.ok(
        lightOptions.some((text) => text.includes('自定义在线音效链接')),
        `轻提示音效缺少自定义链接选项：${lightOptions.join('|')}`,
      );
      await selects.nth(0).selectOption('__custom__');
      const urlInput = page.locator('.settings-panel input[type="url"]');
      await urlInput.waitFor({ timeout: 5000 });
      assert.equal(await urlInput.count(), 1);
      await urlInput.fill('https://example.com/custom-sound.mp3');
      assert.equal(await urlInput.inputValue(), 'https://example.com/custom-sound.mp3');
      await page.screenshot({ path: path.join(screenshotDir, '06-sound-custom-url-ui.png') });
    } finally {
      await page.locator('.settings-cancel').click();
      await page.waitForSelector('.settings-panel', { state: 'detached', timeout: 5000 });
    }
  });

  check('自定义在线音效链接能在真实提醒浮窗中播放', async () => {
    assert.ok(adminSettings, '缺少管理员设置');
    const wav = fs.readFileSync(path.join(process.env.WINDIR || 'C:\\Windows', 'Media', 'notify.wav'));
    const requests = [];
    const server = http.createServer((request, response) => {
      requests.push(request.url);
      response.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Content-Length': wav.length,
        'Accept-Ranges': 'bytes',
      });
      response.end(wav);
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    try {
      const address = server.address();
      const soundUrl = `http://127.0.0.1:${address.port}/admin-custom-sound.wav`;
      const lightTip = getTipClauses().light.find((clause) => clause.length >= 8) ?? getTipClauses().light[0];
      await captureOverlay('light', lightTip, '07-overlay-online-sound.png', {
        soundUrl,
        expectAudio: true,
      });
      assert.ok(requests.length > 0, '提醒浮窗没有请求管理员设置的在线音效');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  check('整个界面流程没有控制台/page 错误', async () => {
    assert.deepEqual(consoleErrors, [], `发现页面错误：\n${consoleErrors.join('\n')}`);
  });

  let passed = 0;
  let failed = 0;
  for (const item of checks) {
    try {
      await item.run();
      passed += 1;
      console.log(`PASS ${item.name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL ${item.name}\n  ${error instanceof Error ? error.message : String(error)}`);
      try {
        await page.screenshot({ path: path.join(screenshotDir, `failure-${failed}.png`) });
      } catch {
        // Best-effort failure screenshot.
      }
    }
  }

  await electronApp.close().catch(() => {});
  console.log(`PROVE_IT passed=${passed} failed=${failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch(async (error) => {
  console.error(error);
  if (electronApp) await electronApp.close().catch(() => {});
  process.exit(1);
});
