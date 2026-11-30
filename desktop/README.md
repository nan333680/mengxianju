# desktop —— Windows 桌面端

这个目录是桌面端（Electron 壳）的落点。**`www/` 不动**，两端共用同一份前端代码。

## 现在有什么

```
desktop/
├─ README.md       ← 你正在看的这个
└─ version.mjs     ← 版本号转换（四段显示号 → semver 提交号）
```

**Electron 代码还没落地。** 0b-1（空壳、测 origin / ESM / IndexedDB 落点）尚未跑，见桌面那份决策简报的第九节。

## 将来放什么

```
desktop/
├─ package.json       ← Electron 工程，version 必须是 semver 三段
├─ main.js            ← 主进程：registerSchemesAsPrivileged / setPath / protocol.handle
├─ preload.js
├─ build/             ← electron-builder 配置、图标、安装器脚本
└─ version.mjs
```

## 三个目录的边界

| 目录 | 归属 | 规则 |
|---|---|---|
| `www/` | 两端共用前端 | 桌面端**只读不写**，除非是两端都需要的改动 |
| `android/` | 安卓端 | 桌面端不碰 |
| `desktop/` | 桌面端 | 桌面端独占 |

## 硬约束

来自 `docs/桌面版-发布约定.md`，违反任何一条都会污染手机端：

- **不写 `version.json`**，一个字节都不写
- Release tag 必须 `desktop-v<版本>`，且全部标 pre-release
- `package.json` 的 `version` 由 `version.mjs` 生成，**不手写四段**

## 版本号

```
node version.mjs 0.0.9.1        # 看转换：display 0.0.9.1 / version 0.0.10-1
node version.mjs 0.0.9.1 --write  # 写进 package.json
node version.mjs --show           # 从 package.json 反推显示号
```

四段只活在显示名和文件名里；进 `package.json` 之前必须转成 semver。

---

## 环境（已配好）

```
node      v24.20.0
npm       11.19.0
electron  45.5.0        devDependency，装在 desktop/node_modules
WebView2  158.0.4370.45 系统已有
```

装法：`cd desktop && npm install`

**依赖全在 `desktop/node_modules`，不进 git，不碰工作区根的 `node_modules`（那是安卓的 Capacitor）。**

## ⚠️ 坑：ELECTRON_RUN_AS_NODE

这台机器环境里有 `ELECTRON_RUN_AS_NODE=1`。它会让 `electron.exe` **以纯 Node 模式启动**，不加载任何 Electron API —— 报错长这样：

```
TypeError: Cannot read properties of undefined (reading 'registerSchemesAsPrivileged')
    at main.js:19
Node.js v24.22.3
```

看着像代码写错，其实是环境变量。**跑之前必须**：

```powershell
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
```

注意 `$env:ELECTRON_RUN_AS_NODE=''` **不管用** —— Electron 判断的是变量「存在与否」，空字符串也算存在。必须 `Remove-Item`。

## 0b-1 实测结果（2026-12-01，Electron 45.5.0）

```
ran: Remove-Item Env:ELECTRON_RUN_AS_NODE; .\node_modules\electron\dist\electron.exe . --probe
result:
  [probe] userData    = C:\Users\29214\AppData\Roaming\mengxianju-desktop
  [probe] sessionData = C:\AAA-DSH\A-Apk\desktop\.probe-session
  [probe] root        = C:\AAA-DSH\A-Apk\desktop\probe
  [renderer] origin = app://mxj
  [renderer] esm = ok
  [renderer] indexeddb = ok
```

| 问题 | 结果 |
|---|---|
| `location.origin` 是什么 | **`app://mxj`**，恒定，不带端口 |
| ESM `import` 能不能加载 | **能**，`type="module"` 正常执行 |
| IndexedDB 落在哪 | **`sessionData` 下** |

落点实测：

```
desktop\.probe-session\IndexedDB\app_mxj_0.indexeddb.leveldb\
    000003.log  CURRENT  LOCK  LOG  MANIFEST-000001
```

`app_mxj_0` 这个名字来自 origin。而 `%APPDATA%\mengxianju-desktop`（userData）**是空的**。

→ **D7 的 `sessionData` 方案成立**：设了 sessionData，IndexedDB 就跟着走，不用搬整个 userData。

## 还没做的

- `npm start` / `npm run probe` 走 npx 也会撞 `ELECTRON_RUN_AS_NODE`，脚本里没兜底
- 0b-2（Tauri 侧）没做，`[未核实]`
- 正式路径 `文档\梦弦居\数据` 没设，probe 只写 `.probe-session`
