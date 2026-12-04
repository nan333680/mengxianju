# desktop —— Windows 桌面端

这个目录是桌面端（Electron 壳）的落点。**`www/` 不动**，两端共用同一份前端代码。

## 目录现状

```
desktop/
├─ main.js          ← 主进程壳：app:// 协议、CSP、单实例锁、窗口状态、数据落点
├─ launch.mjs       ← 启动器：绕开 ELECTRON_RUN_AS_NODE
├─ package.json     ← Electron 45.5.0 + electron-builder 26.18.0，version = 0.0.10-12
├─ version.mjs      ← 四段显示号 → semver 转换
├─ probe/           ← 0b-1 探针页（index.html + test.mjs）
├─ dist/            ← 打包产物（gitignore）
└─ node_modules/    ← 依赖（gitignore）
```

## 命令

```
npm start          正式运行：显示窗口，数据落 文档\梦弦居\数据
npm run probe      探针页，3 秒后退出
npm run once       加载真实 www，打印渲染结果后退出（打包验证用，无窗口）
npm run pack       electron-builder --win --dir   → dist/win-unpacked
npm run dist       electron-builder --win nsis   → dist/梦弦居 Setup <ver>.exe
```

`launch.mjs` 会清掉子进程的 `ELECTRON_RUN_AS_NODE`，所以上面这些**直接跑**，不用手动清环境变量。

---

## 🔒 三条冻结项：发布后改任意一条 = 用户数据消失

| # | 冻结的东西 | 证据 | 改了的后果 |
|---|---|---|---|
| 1 | `app` + `mxj`（origin = `app://mxj`） | IndexedDB 目录名 `app_mxj_0.indexeddb.leveldb` 由 origin 派生 | 换库，聊天记录全没 |
| 2 | `文档\梦弦居\数据`（`sessionData`） | 实测 IndexedDB 落在它下面 | 换库，同上 |
| 3 | `package.json` 的 `name: mengxianju-desktop` | `userData = %APPDATA%\mengxianju-desktop` 由它决定 | `main.log` / `window-state.json` 当场失联 |
| 4 | `%APPDATA%\mengxianju-desktop\数据`（降级落点） | 用户降级过一次后，它就是真实的库地址 | 换路径 = 再丢一次 |

**第 3 条最容易误改**：哪天有人觉得「exe 叫梦弦居、userData 也该叫梦弦居」，在 `package.json` 里加一行 `productName: "梦弦居"` —— 看起来像修正不一致，实际是把 `userData` 换成 `%APPDATA%\梦弦居`。**不要加。**

## 数据目录：**第一次选完就记住**

首次启动探测 `文档\梦弦居\数据`（真的写一个探针文件再删，只 mkdir 成功不算数），结果写进 `%APPDATA%\mengxianju-desktop\data-dir.json`。

**之后只读它，不再重新探测。** 每次启动重判会造成「双库」：OneDrive 锁住目录那天回落到空库，用户看到「角色全没了」，第二天又切回来 —— 中间在新库聊的内容再也找不回。

显式指定（便携版将来用同一个开关）：

```
梦弦居.exe --data-dir=D:\梦弦居\数据
MXJ_DATA_DIR=D:\梦弦居\数据 梦弦居.exe

# 便携版：把这个位置记成长期选择（之后双击 exe 也用它）
梦弦居.exe --data-dir=D:\梦弦居\数据 --data-dir-persist
```

**记住的目录打不开时（目录不存在了 / 不可写）**：弹框写明三件事 —— 完整路径、常见原因（云盘同步 / 权限被改 / 盘符没接）、**「不要删除这个目录，也不要重装」** —— 然后退出。

不偷偷换库，也不重建空目录。理由：用户的下一步如果是「重装试试」，`%APPDATA%` 里的 `data-dir.json` 会被一起清掉，那才真的找不回来。

指定的目录（`--data-dir`）不可写时**同样明确退出**并弹框，不带着坏路径往下跑（那会得到一个「能开但数据层坏」的应用）。

### 启动哨兵

```js
if (app.getPath('sessionData') === app.getPath('userData')) { /* fatal + exit */ }
```

`sessionData` 掉回默认值 = `setPath` 那行没生效（改代码时被吃掉、或 API 行为变了）。这种错最要命的地方是「应用照常能跑」，所以显式停。

## 三个目录的边界

| 目录 | 归属 | 规则 |
|---|---|---|
| `www/` | 两端共用前端 | 桌面端**只读不写**，除非是两端都需要的改动 |
| `android/` | 安卓端 | 桌面端不碰 |
| `desktop/` | 桌面端 | 桌面端独占 |

## 硬约束

来自 `docs/桌面版-发布约定.md`，违反任何一条都会污染手机端：

- **不写 `version.json`**，一个字节都不写
- Release tag 必须 `desktop-v<显示号>` —— 用 **`desktop-v0.0.9.1`**，不是 semver 的 `desktop-v0.0.10-1`
- `package.json` 的 `version` 由 `version.mjs` 生成，**不手写四段**
- 测试期（0.0.x）**不发 Release**

## 版本号

```
node version.mjs 0.0.9.1            # display 0.0.9.1 / version 0.0.10-1
node version.mjs 0.0.9.1 --write    # 写进 package.json
node version.mjs --show             # 从 package.json 反推显示号
```

四段只活在显示名和文件名里；进 `package.json` 之前必须转成 semver。

---

## 环境（已配好）

```
node        v24.20.0          系统 Node（不是 Electron 内置的那个）
npm         11.19.0
electron    45.5.0            devDependency，装在 desktop/node_modules
  Chromium  156.0.8078.109   ← 桌面端的渲染引擎，和 WebView2 无关
  Node      24.22.3          ← Electron 内置
  V8        15.6.75.63
```

**Electron 不碰系统的 WebView2**，它自带 Chromium。

装法：`cd desktop && npm install`。依赖全在 `desktop/node_modules`，不进 git，不碰工作区根的 `node_modules`（那是安卓的 Capacitor）。

## ⚠️ 坑 1：ELECTRON_RUN_AS_NODE

DSH 会话会给子进程设 `ELECTRON_RUN_AS_NODE=1`（**只是 Process 级**，User/Machine 都为空）。它让 `electron.exe` 以纯 Node 模式启动，不加载 Electron API：

```
TypeError: Cannot read properties of undefined (reading 'registerSchemesAsPrivileged')
```

看着像代码错，其实是环境变量。`launch.mjs` 已经处理；手动调 `electron.exe` 时要先：

```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
```

`$env:ELECTRON_RUN_AS_NODE=''` **不管用** —— Electron 判断的是变量「存在与否」，空字符串也算存在。

### 打包版也中招，症状完全不同

上面那个 `TypeError` 是**开发版**（`electron.exe` + 目录参数）的表现。直接启动**打包出来的** `梦弦居.exe` 时：

```
进程立刻退出，exit code 0
没有窗口
%APPDATA%\mengxianju-desktop\main.log 一个字节都没有新增
```

纯 Node 模式跑 `main.js` 在第一行就崩，而 `try { fs.writeFileSync(LOG, '') } catch {}` 把日志也吞了 —— 于是整个启动过程**零输出**。

**这个症状会把人引去完全错的方向**：没窗口没日志 → 就会去查 asar 完整性、exe 哈希、单实例锁、Defender。全都不是。2026-12-01 那次排查就是这么浪费掉的。

判别方法只有一条 —— **先看环境变量**：

```powershell
Write-Output $env:ELECTRON_RUN_AS_NODE         # 有输出就是它
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
Start-Process "C:\...\梦弦居-免安装版\梦弦居.exe"
```

**用户双击快捷方式不受影响**（他的进程环境里没有这个变量）。只有从 DSH 会话里 `Start-Process` 才会踩到。

## ⚠️ 坑 2：EPIPE 弹窗

`electron.exe` 是 GUI 程序。父进程没接管道时写 `process.stdout` 会 EPIPE，而 EPIPE 是**异步 emit 的 error 事件**，`try/catch` 抓不住 —— 弹「A JavaScript error occurred in the main process」。

`log()` 因此**只写文件**（`%APPDATA%\mengxianju-desktop\main.log`），不碰 stdout，并加了 `uncaughtException` 兜底。

打包后 `__dirname` 在 asar 里是只读的，所以日志**必须**放 userData 下，不能放 `desktop/`。

## CSP

`protocol.handle` 会给每个 `app://` 响应加 CSP 头（自己写壳默认没有，这是 B 方案相对 capawesome 的真实代价）：

```
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:;
connect-src 'self' https: wss: http:; object-src 'none'; frame-src 'none';
base-uri 'self'; form-action 'self'
```

**`connect-src` 必须含 `http:`** —— `api.js:78` 内置的 Ollama 预设就是 `http://localhost:11434/v1`，`:82` 还教用户填局域网 IP。只放 `https:` 会把本地模型端点挡死。

实测：`evalBlocked: true`，`nodes` 仍是 1517（没拦到正常资源）。

**CORS 也解决了，不靠用户配置。**

自建本地服务（Ollama / LM Studio / vLLM / one-api / 反代）的白名单里不会有 `app://mxj`；而安卓端是 `https://localhost`，本来就在白名单里 —— 同一个服务手机上能连、桌面上连不上。

桌面端在 `session.defaultSession.webRequest.onHeadersReceived` 里**只给明文 http** 补三个头：

- `access-control-allow-origin: *`
- `access-control-allow-methods: GET, POST, OPTIONS`
- `access-control-allow-headers: authorization, content-type, x-api-key, x-stainless-lang, x-stainless-arch`

（`allow-headers` 不支持通配，必须逐项列。）

实测 —— 服务端故意**不回任何 CORS 头**，靠上面的监听补：

```
POST http://127.0.0.1:11434/v1/chat/completions
  headers: Authorization: Bearer test, Content-Type: application/json
  → httpProbe: status 200
```

**必须用 POST + Authorization 测。** GET 是简单请求、不发预检，只测 GET 会得到假绿 —— 预检 OPTIONS 不是 2xx 时补头也救不了。

**⚠️ 这个 `'*'` 和 CSP 的 `frame-src 'none'` 是一对。** 哪天要嵌任何外部内容（Markdown 外链预览 / 图床直链 / 内嵌网页），两条必须**同时**重新评估 —— 只放开一个等于把 CORS 保护交给一个 `<img>`。

## 实测记录（2026-12-01，Electron 45.5.0）

```
0b-1 探针:      origin=app://mxj / esm=ok / indexeddb=ok
真实 www:       nodes=1517  bodyLen=164249  mods=app://mxj/js/app.js
打包 --dir:     root=...\win-unpacked\resources\www  nodes=1517  [renderer] 零行
NSIS 装完:      root=...\Programs\mengxianju-desktop\resources\www  nodes=1517
默认模式:       alive=True  window_title=[梦弦居]
单实例锁:       p1_alive=True  p2_alive=False
窗口状态:       写 {x:80,y:60,w:900,h:640} → 读 {x:80,y:60,w:904,h:640}，连测三次都是 904（不漂移）
数据落点:       文档\梦弦居\数据\IndexedDB\app_mxj_0.indexeddb.leveldb\  ← 正式模式，非 tmpdir
```

数据目录不可写时（OneDrive 占用 / 权限 / 只读卷）会回落到 `%APPDATA%\mengxianju-desktop\数据`，并弹窗告诉用户。

## 还没做的

- `preload.js` + Filesystem 桥（读写，Share 不做）—— 决定备份导出在桌面上能不能用
- 应用内更新（第一版不做，点「检查更新」明说「请重新下载安装包」）
- 0b-2（Tauri 侧）没做，`[未核实]`

（应用图标已做：`build/icon.ico` ← `assets/icon.png` 512×512 月亮图标，通过
`build.win.icon` 配进 electron-builder。⚠️ 直接把 PNG 交给 electron-builder 会在
转换阶段卡死，必须先手动转成 `.ico`。）
