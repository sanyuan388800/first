# 墙钟

墙钟是给三个人各自一台 Windows 电脑使用的休闲应用运行时长提醒小工具：到设定时段后记录受监控休闲应用真正可见的运行时间，按节奏在右下角轻轻提醒，并把管理员设置、聊天和成员状态同步到云端。

它是 **Electron 桌面客户端**，不是网页；三台电脑各自运行客户端，共用同一个腾讯云开发 CloudBase 环境。

## 功能

- **本地计时**：只累计管理员设定的墙钟时段内、真正运行、可见且未被遮挡的受监控应用时间；同一天重启累计保留，本地跨日清零。
- **右下角轻/强提醒**：轻提醒带抖动与音效，达到强提醒阈值后使用更强抖动与独立音效；弹窗不抢焦点、不接收鼠标。独占全屏时的降级逻辑尚未实现。
- **CloudBase 登录**：用户名密码登录，登录态使用 Electron `safeStorage` 加密保存在本机；退出登录会清除会话。
- **管理员设置上云**：管理员可配置时段、提醒间隔、强提醒阈值、受监控应用、两套文案库和音效，保存到 `settings/global` 并同步给所有成员。
- **提醒短句随机轮换**：文案库按逗号拆句，显示时去掉分隔逗号；每次只随机显示一句、不连续重复，原文里的其他文字和标点不改。
- **自定义音效**：轻提示/强提醒可选系统音效，或填写 `http`/`https` 在线音频链接。
- **三人聊天室**：共享群聊、最近 100 条历史、2 秒轮询、Enter 持续输入、按账号保存已读位置和应用内未读标记；关闭应用时不发系统级通知。
- **成员状态**：在线/离线、今日累计、提醒阶段每 3 秒同步；普通成员看不到受监控应用清单和当前应用名称，管理员可见。
- **每日名言与本地天气**：主界面显示每日一条名言和本地天气提醒（带伞/添衣等建议）。
- **开机自启**：每次启动自动注册当前 Windows 用户的 `ReminderTool` 启动项，并携带数据目录参数。
- **登录入场动画**：登录成功或恢复登录进入主界面时播放约 5 秒的透明「堂堂登场」动画。
- **自动更新**：Windows 安装版会自动检查 GitHub Release，在后台下载新版本，并提示重启安装；也可以选择稍后，在下次退出时自动安装。
- **手动检查更新**：托盘图标右键菜单提供「立即检查更新」，点击后马上检查并下载，手动检查的结果会通过托盘气泡提示。
- **受监控应用选择**：管理员可从当前打开的可见窗口里点选要监控的软件，自动抓取真实进程名；云端只保存可移植的进程名规则，不保存本机路径。
- **Android 手机端**：手机号短信登录、单独累计手机使用时长、在手机上选择受监控 App、本地轻/强提醒通知，并按设备向成员状态上报。

## 技术栈

- Electron 45 + React 19 + TypeScript 5.9 + Vite 7
- `@cloudbase/js-sdk`（主进程调用登录、文档数据库）
- 原生 Windows PowerShell 窗口可见性检测
- Playwright Electron 驱动用于本地验收测试

## 环境要求

- Windows 10/11（本版本只支持 Windows）
- Node.js 24.x（已验证 24.22.3）
- pnpm
- 一个开通了**文档型数据库**（`pgdoc_data` schema）并启用**用户名密码登录**的 CloudBase 环境

## 下载安装（推荐给普通使用者）

不需要 Node.js、pnpm 或 Git，直接下载 Windows 安装包即可：

1. 打开 [GitHub Releases](https://github.com/sanyuan388800/first/releases)，下载最新版的 `Qiangzhong-0.2.0-setup.exe`。
2. 双击运行安装包，按提示选择安装目录；安装器会创建桌面和开始菜单快捷方式。
3. 启动「墙钟」，使用管理员在 CloudBase 中创建的账号登录。

说明：

- 安装包是当前用户的 NSIS 安装版，不需要单独安装 Node.js；卸载后不会自动删除本机登录态和计时数据。
- 安装包没有购买代码签名证书，Windows SmartScreen 可能显示「未知发布者」；需要选择「更多信息 → 仍要运行」。
- 仓库如果是私有的，对方还必须先被加入协作者，或你把仓库设为 Public，否则下载 Release 也会被拒绝。
- 当前提供的是 x64 安装包；首次启动会注册当前用户的开机自启项。
- v0.1.1 及更早版本没有自动更新代码，需要手动安装一次当前最新版（v0.2.0 或之后）；从 v0.1.2 起会自动检查更新。

## 快速开始

```powershell
pnpm install
pnpm build
pnpm start
```

`pnpm start` 会以 `--no-sandbox --disable-gpu` 启动 Electron，适合受控桌面环境。源码运行和重新打包需要 Node.js 24 + pnpm。

首次启动会进入登录页。账号需在 CloudBase 身份认证中由管理员创建并设置密码，客户端不提供自助注册。

重新生成安装包：

```powershell
pnpm install
pnpm dist
```

生成文件在 `release/Qiangzhong-0.2.0-setup.exe`。`pnpm dist` 会先构建再调用 electron-builder（NSIS x64）；构建需要网络下载 Electron 与 NSIS 工具链，GitHub 下载超时时可设置：

```powershell
$env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://registry.npmmirror.com/-/binary/electron-builder-binaries/"
pnpm dist
```

`release/`、`dist/`、`dist-electron/` 和 `node_modules/` 均为本地产物，已在 `.gitignore` 中忽略。构建产物不要直接提交到 Git，应上传到 GitHub Releases。

### 自动更新

从 v0.1.2 开始，Windows 安装版启动约 8 秒后会检查 GitHub Release，之后每 4 小时检查一次；发现更高版本会在后台自动下载。下载完成后：

- 主窗口在前台时会弹出「立即重启更新 / 稍后」；选「稍后」会在下次退出时自动安装。
- 主窗口不在前台时会显示托盘气泡通知，下次打开主窗口时再提示；也可以直接退出软件完成安装。

托盘右键菜单里有「立即检查更新」，点击后不等待 4 小时周期马上检查。手动检查发现已是最新版本、发现新版本正在下载、或网络失败时都会通过托盘气泡提示；结果同时写入本机 `app.log`。

自动更新使用 `electron-updater`，更新源是公开仓库 `https://github.com/sanyuan388800/first` 的 Releases。每次发布新版本时必须：

1. 递增 `package.json` 的 `version` 并推送代码；
2. 在 GitHub 创建**已发布**的 Release（不能是草稿或预发布）；
3. 同时上传 `Qiangzhong-<version>-setup.exe`、`Qiangzhong-<version>-setup.exe.blockmap` 和 `latest.yml` 三个文件。只上传 exe 不会触发自动更新。

测试时可设置 `REMINDER_TOOL_DISABLE_UPDATER=1` 跳过更新检查。当前安装包没有代码签名，Windows SmartScreen 仍可能显示「未知发布者」。

## Android 手机端

Android 首版用于「手机单独计时 + 本地提醒 + 状态上报」：

1. 先把电脑端升级到 v0.2.0，登录后在右上角点「绑定手机号」，按短信验证码绑定当前账号。
2. 在 Android 手机上安装 GitHub Release 里的 `Qiangzhong-Android-0.1.0.apk`。
3. 打开墙钟 Android，用**刚绑定手机号 + 短信验证码**登录同一个账号。
4. 按页面提示授权「使用情况访问」和通知权限，点「选择受监控 App」勾选本机要统计的应用，再点「开始手机计时」。
5. 手机累计和电脑累计是分开的两条设备记录，不会相加；手机会按管理员设置的时段和轻/强阈值发本地通知。

注意：

- 手机端必须保持墙钟的通知栏常驻「记录服务」；部分手机还需要在系统电池设置里允许墙钟后台运行 / 关闭电池优化，否则系统可能停止统计。
- Android 只统计用户勾选 App 在前台使用的时间；锁屏、息屏或其他 App 在前台时不计入。
- 云端成员状态现在按设备显示（电脑、手机各自累计）；旧版电脑记录会自动视为电脑设备，不需要迁移。
- 管理员设置、`settings/global`、聊天和账号 UID 不变；手机与电脑共用同一个账号。

Android 源工程位于 `android/`，使用 Gradle 8.7、Android SDK 34、Java 17；构建命令：

```powershell
cd android
gradle assembleDebug
```

APK 生成在 `android/app/build/outputs/apk/debug/app-debug.apk`。`android/local.properties`、Gradle 缓存和构建产物不提交。手机端首版暂不包含聊天室和手机端设置界面。

## CloudBase 配置

### 1. 身份认证

在 CloudBase 控制台启用用户名密码登录，创建管理员账号和普通成员账号，并记录管理员账号的 UID。

### 2. 文档数据库集合

在文档型数据库中创建以下集合（权限预设名称对应 CloudBase 控制台）：

| 集合 | 权限预设 | 用途 |
| --- | --- | --- |
| `settings` | 读取全部数据，修改本人数据 `[READONLY]` | `global` 文档保存管理员全局设置 |
| `messages` | 读取全部数据，修改本人数据 `[READONLY]` | 共享聊天室消息 |
| `chat_reads` | 读取和修改本人数据 `[PRIVATE]` | 每个账号的聊天已读位置，文档 ID 为 UID |
| `member_status` | 读取全部数据，修改本人数据 `[READONLY]` | 每个账号的成员状态，文档 ID 为 UID |

管理员在设置面板保存后自动写入 `settings/global`；登录、保存和每 15 秒轮询会应用云端设置。

### 3. 环境变量

客户端主进程从进程环境变量读取配置（不是 `.env` 自动加载；需要时在启动前设置）：

| 变量 | 说明 |
| --- | --- |
| `REMINDER_TOOL_CLOUDBASE_ENV` | CloudBase 环境 ID；不设置时使用 `electron/cloudbase-auth.ts` 当前部署的默认值 |
| `REMINDER_TOOL_ADMIN_UIDS` | 管理员 UID 白名单，多个用逗号分隔；不设置时使用源码中当前部署的默认值 |
| `REMINDER_TOOL_DATA_DIR` | 指定本机数据目录（不设置时用 Electron 默认 userData） |
| `REMINDER_TOOL_SETTINGS_DOC_ID` | 设置文档 ID，默认 `global` |
| `REMINDER_TOOL_CONFIG` | 本地 JSON 配置路径；用于加速测试计时，不设置时使用内置默认值 |
| `REMINDER_TOOL_DISABLE_AUTOSTART` | 设为 `1` 时跳过此次自启动注册（用于测试） |
| `REMINDER_TOOL_DISABLE_UPDATER` | 设为 `1` 时跳过自动更新检查（用于测试） |

命令行 `--data-dir=<路径>` 也可以指定数据目录；开机自启项会自动带上当前数据目录。环境 ID 和管理员 UID 是部署标识，不是密钥；不要将腾讯云 SecretId/SecretKey 等真正密钥写入客户端或仓库。

### 4. 运行配置

默认值是：时段 14:00–18:00，每累计 30 分钟轻提醒，累计 2 小时后转强提醒，受监控应用为空。管理员可在「管理员设置」中修改。

本地验证可用 `tests/fixtures/short-config.json`（秒级阈值），例如：

```powershell
$env:REMINDER_TOOL_CONFIG = "C:\path\to\short-config.json"
$env:REMINDER_TOOL_DATA_DIR = "C:\path\to\data"
pnpm start
```

## 使用说明

### 管理员设置

管理员登录后右上角有「管理员设置」。可改：开始/结束时间、轻提醒间隔（正整数分钟）、强提醒阈值（正整数分钟）、受监控应用（每行或逗号分隔）、轻/强文案库、轻/强音效。

- 受监控应用保存的是各电脑都能共用的进程名，不是管理员电脑上的完整路径，例如 `LimbusCompany.exe`。显示和保存保留原始大小写，后台匹配不区分大小写；缺少 `.exe` 会自动补全。窗口标题不是进程名。
- 点击「从当前打开的窗口选择…」会列出当前可见窗口的进程名和标题，点选窗口即可加入受监控列表，不用猜真实 exe 名。这个列表只读取管理员电脑上的当前窗口来生成进程名规则，不会把本机路径写入云端；其他成员电脑按同一进程名在本机匹配。如果某位成员安装的 exe 名不同，可以再手动添加一个别名。

- 文案库每行一条；触发时按中文 `，`/英文 `,` 拆句，分隔逗号不显示，其他文字和标点原样保留。
- 轻提示只从轻提示分句池随机抽一句，强提醒只从强提醒分句池随机抽一句；超过一句时不会连续两次重复同一句。
- 浮窗正文为 14px，背景紧贴文字。
- 音效可选系统自带声音，也可选「自定义在线音效链接…」并填写 `http`/`https` 音频地址；在线链接随云端设置同步，所有成员共用。
- 音效校验接受 http/https 地址或本机绝对音频路径（wav/mp3/m4a/aac/ogg/oga/flac/opus/webm）；本机路径只在存在该文件的那台电脑上有效，跨电脑请用在线链接。

### 聊天室与成员状态

- 聊天消息保存在 `messages`；已读位置按账号保存在 `chat_reads`。应用每 2 秒轮询；聊天面板关闭时收到他人新消息会显示未读数，打开后清零。
- 成员状态每 5 秒由主进程上报一次心跳：在线状态、今日累计、当前应用、是否达阈值/已提醒。退出登录会立即标记离线；异常退出超过 15 秒无心跳显示离线。
- 受监控应用清单、成员当前应用名称和「管理员设置」入口只对管理员可见；普通成员仍能看到在线/离线、今日累计和提醒阶段。
- 当前管理员权限通过客户端 UID 白名单判断；面向更多人的正式场景建议把权限收紧到 CloudBase 自定义安全规则或云函数。

### 每日名言与本地天气

- 每日名言来自 `https://v1.hitokoto.cn/?c=d`，按本机日期缓存到用户数据目录的 `daily-quote.json`；同一天内不变。网络失败时保留旧缓存或提示稍后再试。
- 本地天气通过 IP 定位（`ipwho.is`）→ Open-Meteo（当前温度/天气/最高最低温/最大降水概率）→ BigDataCloud 中文城市反查；主进程缓存 30 分钟，界面每 15 分钟刷新一次。
- 两项都只显示在界面内，不弹系统通知；属于第三方公开接口，网络不可用时不影响计时和提醒。

### 登录入场

登录成功或恢复登录进入主界面时播放透明「堂堂登场」动画：红黑渐变宋体四字逐个从不同方向落位，菱形/三角/双横线装饰从中心散开，约 5 秒后淡出；透明底、无水印、不拦截鼠标，不影响计时。

### 开机自启

每次启动会写入当前用户 Windows Run 启动项 `ReminderTool`（Electron `setLoginItemSettings`，不可用时回退注册表命令），参数包含当前程序/项目路径和 `--data-dir=`。项目文件夹移动后重新打开一次应用即可重新注册。当前源码运行方式指向 `node_modules\electron\dist\electron.exe` 与项目目录，**请保留项目路径**；打包成安装版后可改为安装后的 exe。

## 测试

先退出正在运行的客户端，然后运行：

```powershell
pnpm build
pnpm test
```

`pnpm test` 运行 `tests/prove-it/run.cjs`，通过 Playwright 的 Electron 驱动真实启动客户端，覆盖软件名称、透明入场动画、管理员文案读取、按逗号拆句去逗号随机轮换、每日名言缓存、本地天气数据、自启动项、提醒浮窗尺寸、自定义在线音效界面与播放、页面控制台错误等 13 项检查。

这个验收脚本需要本机 `artifacts/login-test-data` 中已登录的管理员会话（可用 `REMINDER_TOOL_E2E_DATA_DIR` 指定其他数据目录），并访问真实 CloudBase 与天气/名言网络，不适用于无登录态、无网络环境或纯 CI。测试启动时设置 `REMINDER_TOOL_DISABLE_AUTOSTART=1`，不会改动已注册的启动项。截图输出在 `tests/prove-it/screenshots/`（发布仓库中已排除，避免包含账号名称和私人文案）。

## 项目结构

```text
.
├─ electron/              Electron 主进程：窗口、计时引擎、CloudBase、每日信息、自启动
│  ├─ engine.ts           本地计时与提醒节奏
│  ├─ cloudbase-auth.ts   登录、设置、聊天、成员状态
│  ├─ main.ts             主进程入口与 IPC
│  ├─ daily-info.ts       每日名言、本地天气
│  ├─ sound-source.ts     音效来源校验与 URL 转换
│  ├─ tip-clauses.ts      文案拆句
│  └─ window-monitor.ts   窗口可见性监控
├─ native/                Windows 窗口检测 PowerShell
├─ src/                   React 渲染层（主界面、聊天、设置、提醒浮层、入场动画）
├─ assets/                托盘图标
├─ tests/                 本地证明测试（fixtures + Playwright Electron）
├─ README.md
└─ DESIGN.md              界面设计约定
```

## 已知限制

- 仅 Windows；独占全屏时只保留音效、退出全屏后补弹窗的降级逻辑尚未实现。
- 没有配置正式安装包（installer）生成；按源码运行或自行接入打包。
- 管理员判定是客户端 UID 白名单，未做云端管理员角色/更多分组；手机端、多群组未实现。
- 每日名言、本地天气依赖第三方公开接口；IP 城市名和天气是自动推断，非实时预警。
- 测试是本地验收脚本，依赖真实账号和网络，不作为 CI 测试。

## 安全提醒

- 仓库不包含 CloudBase 密钥、账号密码、访问令牌、私钥或本机会话文件；`artifacts/`（含加密登录态 `cloudbase-session.bin` 和本地测试数据）不提交。
- 登录会话由 Electron `safeStorage` 加密保存在用户本机，不要手动拷贝或上传数据目录。
- 请不要把旧的 AstrBot/个人配置、登录二维码或私聊导入这个仓库。

## 许可证

本项目采用 [MIT License](LICENSE)。
