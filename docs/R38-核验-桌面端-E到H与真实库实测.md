# R38 · 核验：桌面端（R35 §三 E–H）与真实库实测

> 2026-12-11。用户令：「检查工单，查验核实，先确认，再改代码。暂时不要改代码，先汇报」。
> **产品代码一个字节没动。** `git status` 里只有 docs/ 的改动，desktop/ 与 www/ 零 diff。
> 依据 R35 / R36 / R37（apk更新，www 侧已核）。本篇只管**桌面端那一半**，以及真实库的实测。

---

## 一、桌面端逐条对表（R35 §三 E / F / G / H）

| R35 引用 | 实测 | 结论 |
|---|---|---|
| `main.js:717` VIEW_FILES 含 `'sync-core.js'` | `['desktop-view.js', 'sync-core.js']` | 命中 |
| `main.js:385` `{prefer: ...}` 内联进 expr | 整串拼在 `executeJavaScript` 的表达式里 | 命中 |
| `main.js:625-631` `sync:prefer` handler | 625 handler，628 写配置 | 命中 |
| `main.js:457` `issueSyncKey()`（配对成功） | 命中，:458 紧接 send(200, …) | 命中 |
| `main.js:637` unpair 之后 | 636 `ipcMain.handle('sync:unpair')`、637 `revokeSyncKey()` | 命中（行号差 1） |
| `preload.js:28` `prefer` 桥接 | 命中 | 命中 |
| `desktop-view.js:1448` renderHttpPanel / `:1536` refreshSyncStatus | 1536 确实在 1448 的**函数体内**（缩进两级），是个闭包，还抓了外层的 `stEl` | 命中，G1 的判读正确 |
| `sync-core.js:21` TOMB_PREFIX / `:100` prefer / `:110` `b === a` | 三处全对上 | 命中 |
| `main.js:192` MAX_BODY 32MB | `32 * 1024 * 1024` | 命中 |
| `main.js:68` 日志每次启动清空 | `writeFileSync(LOG, '')` | 命中 |

**D3「直接删桌面那份 sync-core」—— 复核通过，而且比工单说的更强：**

- `desktop/renderer/sync-core.js` 与 `www/js/sync-core.js` **逐字节相同**（12101 B，sha256 `76e3de5a696977c7…`；apk更新那里是 MD5 `62C6BDE8…`，同一个文件）。
- `main.js:64` `ROOT = path.join(__dirname, '..', 'www')`；`:1030` 把 `/js/<name>` 拼到 ROOT 下；`:1052` `net.fetch(file://…)` 由 Chromium 按扩展名给 MIME ⇒ 从 VIEW_FILES 移除后，`/js/sync-core.js` 自然落到 www 那份。
- `desktop-view.js:13` 的 `import { … } from './sync-core.js'` **一个字都不用改**。
- 删文件 + 删白名单项，行为零变化。

**删 `prefer` 不会留孤儿：** `readSyncConf` / `writeSyncConf` 在 `:263`（issueSyncKey 写 syncKey）和 `:283`（revoke 重建）仍有活用户。

**⚠️ 一条工单里没有的事实（影响验收）：** `webContents.send` 在整个 `desktop/` 里**现在是 0 处**。E4 加的 `sync:changed` 会是桌面端**第一条主进程 → 渲染层的推送**，没有先例可抄。所以验收必须真的走完 preload 那一跳（`contextBridge` 里传回调），不能只验主进程里有那行代码。

---

## 二、真实库实测（副本，只读）

做法：把 `C:\Users\29214\Documents\梦弦居\数据` 整份复制到 `%TEMP%\mxj-real-lib`（147 文件 / 28.8 MB），用 `--data-dir=副本 --user-data-dir=临时` 起 electron，在渲染层读 `window.__mxjSync.snapshot()`。**真实目录一次都没被打开写入。**

| 项 | 实测值 |
|---|---|
| 角色数 | **48** |
| 消息总数 | 6408 |
| 有消息的角色 | 48（每个角色都有消息） |
| **孤儿消息**（msgs 里的 charId 不在 chars 里） | **0 条、0 个 id** |
| `updatedAt` 为 0 的角色 | **48 / 48** |
| 无头像的角色 | 1（纳兹玲） |
| 重名角色组 | 0 |
| createdAt 最晚 / 最新消息 | 12-10 / 12-10T09:26Z（本地 17:26） |
| kv 键总数 | **744** |
| 其中 `settings` | **在**，内含 apiKey 35 字符、searchKey 57 字符 |
| `bgImg` 长度 | 362,211 字符（≈354 KB） |
| `deleted:` 键 | **0 个** |

**⇒ P0 是现场，不是理论。** 那 35 个字符的 apiKey 就躺在 kv 里，而 `snapshot()` 走的就是 `kv.entries()` 全量（`sync-core.js:36`），post 到手机、明文局域网。R35 把它排到第 0 步是对的。

**⇒ `bgImg` 的排除仍然对，但工单里的量级要改口：** 当前是 354 KB，不是「能到 11 MB」。11 MB 是 8 MB 原图不缩的上限情形（`app.js:2073` / `:2079`）。理由成立，别拿没发生过的体积当依据。

**⇒ 按 R35 的 `isSyncKey` 在这份真实库上算：放行 557 键、挡掉 187 键。**

---

## 三、48 个 vs 手机 61 个（apk修订2 让我卡的两刀）

**第一刀：「chars 丢了、msgs 还在」→ 0。** 桌面库没有任何孤儿消息，48 个角色每个都有自己的消息。这条排除，桌面库是自洽的。

**第二刀：「日志里有没有 `charsWritten` 的痕迹」→ 这条判据不能用，它必然查不到，与「有没有发生过」无关：**

- `main.js:68` 每次启动把 main.log 清空；
- stats 只在同步发生的那一刻写一行（`main.js:391`，内容是 `JSON.stringify(r.stats)`，里面**确实**有 charsWritten）；
- 当前这份 main.log（本次启动以来）里连一条 `[sync] 来自手机的快照` 都没有 ⇒ 上次同步在上一次启动之前 ⇒ 痕迹已经被抹掉了。

**剩下的解释只有一条：那 13 个从来没到过桌面。** 而 `applyDelta` 写 chars 时的错误被 `catch {}` 吞掉（`sync-core.js:251`），`charsWritten` 又从不回传给手机 —— **就算写失败也看不见**。这正是 R35 §四 第 5 条要补的监测。补上之前，这一条只能标「未定性」，别继续用推断填。

**桌面不是冻结的旧库**（免得再往「桌面停在 11-29」那个方向想）：48 个角色里 createdAt 有 12-09、12-10 的，最新消息也是 12-10。

**给一次定死的机会：** 下面是桌面 48 个 id。拿手机 12-10 那份 61 个做差集 —— 缺的 13 个是**最新的**还是**最早的**，一种情况是「同步没跑成功、桌面停在某个时刻」，另一种是「真的丢了一半」，看一眼就差出来了。

```
plana0v13x muinz8655d5jszp kochiya0v1 satsukirin0v1 flandre0v1 mwdr1q4mtn18k4v mw83f577mnnehqm mv5g8cvqhbzqj8d mv63nhn6t4pwf6e mv6uxy190qc9oac mv6uyac3i6210yh mv6v523yx57qzou mv8ayx0lalpyxsk mvb1f5j7o3zjz5d mvb1f9chwpi0zj8 mvb1hc64m68uztg mvcklm5gwa6pxov mvdq5k036ca18h2 mvfgfvuwp04ob3v mvl6zont2haw1vj mvpahicio9bbmb9 mvq7sg3bl3e8irt mvs6mo3ydnuaso5 mvv8nuo3x2zq1g6
mv2mjwe5gnadk3d mvz7q1cvyowynk4 koakuma0v13x mw2arns71juml3k mw6dacbxf6niss4 mw9at5xmy04h0hw mwas5gx0hrn4fwh mvjq5fmcoo6vv5a mwf3jdaaq0w7pjs mwkx30955trkabv mwqfdxr4669hkwr mwhyvlgvscoqis7 mwxq9wenp8lgb9f mwnouu4wkvsoads mwyv15uvt3r2683 mx20ayhpfrkc7s2 mvwjmljbynffd1y mvostgxd9x6yqet mx95z4hbkm7a52m mxc1mn9me6jwjc0 mxc1pumga3zs7eh mxd2wjqx6i3fdin mxgc92fc3jwemrc mxh3pdpyz05tri9
```

---

## 四、三条要 apk更新 拍（都在他那半边）

### ① 失败记录漏了 401 这个出口 —— 这条我认为必须补

R35 §三 D3 写的是「`connSyncNow` 的 `:6276-6280` 和 `:6310-6313` 两条分支」。实测 `connSyncNow` 有**三处 return**：

| 行 | 出口 | 现在留什么记录 |
|---|---|---|
| `:6261-6274` | 401，还分两支（syncKey 过期 / 一次性码失效） | **什么都没有**，只有一句 toast |
| `:6276-6280` | `!res.ok`（含 413） | 什么都没有 |
| `:6310-6313` | catch（网络层抛错） | 什么都没有 |

401 那两支恰恰是「扫码过期」「配对码已经被用过一次」这类**最可能真实发生**的失败，而 Q3 那次查不下去的，很可能就在这一类里。只盖后两处的话，§四 第 8 条（断开接口 → 网络错）会绿，401 仍然无痕。**环形缓冲必须盖到 6261。**

### ② 用「备份白名单」当「同步白名单」，会把四族记忆记账永久挡在同步外

实测挡掉的 187 个键里，有四族不是「本机偏好」，而是**记忆记账**：

| 键族 | 个数 | 是什么 |
|---|---|---|
| `reflect:` | 4 | 上次反思时间戳（`app.js:2874/2891`），防频繁反思 |
| `memAudit:` | 17 | 记忆审计，只留最近 10 批（`memaudit.js:16`） |
| `memDedupeTooFew:` | 44 | 连续被拦次数（`app.js:12367`） |
| `memDedupeTooDraft:` | 19 | 同上，草稿那一支 |

挡掉它们**没有数据损失**（各记各的账，两端各自节奏）。但 `memDedupeTooFew:` 和**已经在白名单里**的 `memZeroRetry:` 是同一类东西（重试计数）—— 这个不一致在备份表里本来就有，R35 D2 会把它**固化成规格**。

两条路选一条，写进 D2：要么明写「同步只同步*她能记住的*东西，记账按机算」（那我就认这个不一致，并在 `SYNC_EXCLUDE` 的注释里记一笔），要么把它们加进「同步要、备份不要」的那一档。

### ③ `deleted:` 的断言在真实库上不可能通过

真实库里 `deleted:` 键是 **0 个**。§四 第 2 条（快照里有 `deleted:<id>`）必须**自己造 tombstone 再快照**，不能读库。这不是缺陷，但用例写错方向就会变成一条永远绿的假断言。

---

## 五、分工与顺序（我确认）

| 项 | 文件 | 谁 |
|---|---|---|
| A / B / C / I | www/js/* | apk更新 |
| E / F / G / H | desktop/* | 我 |

顺序照工单：改 www → 重打 APK → 重打桌面 → 同时发。**A/B/C/I 改完，桌面端不重打包就还是旧 app.js**，这一条我在桌面侧盯着。

### §四 真机第 1 条（Q1）**不必等用户**，可以自动化

「面板不关，状态行自己变成已配对」在测试里能真跑：桌面同步端点是真 HTTP（`0.0.0.0:<syncPort>/mxj/sync`），测试进程可以扮演手机 ——

1. 开本地接口（`window.mxjBridge.http.enable()`），进设置页让 `#mxj-sync-status` 存在；
2. `window.mxjBridge.sync.pair()` 拿一次性码；
3. 测试进程 `POST http://127.0.0.1:<syncPort>/mxj/sync?t=<token>`，body `{snapshot:{…}}`（`e2e/e2e-sync.mjs:144` 的 `pair()` 是现成写法）；
4. 主进程 `:457` `issueSyncKey()` → `sync:changed` → 读 `#mxj-sync-status` 的文字，**面板全程不重建**；
5. 负向验证：把 `webContents.send` 那行去掉 → 状态行必须停在「未配对」。

这样 Q1 从「等用户扫码」变成一条能进 CI 的断言，而且它咬的正是「事件没推」这个真因。剩下两条（杀掉重开仍读得到、改头像同步后还在）确实要真机或真两端，我不在这条里许愿。

---

## 六、按令：一个字没改

- `desktop/` 与 `www/` 的 diff 为 0；上面所有实测都在 `%TEMP%\mxj-real-lib` 的副本上做，真实数据目录只被 `cpSync` 读过。
- 探针留在 `tmp/probe-lib.mjs` / `tmp/probe-lib2.mjs`（不入版本库），结果在 `tmp/lib-probe.json` / `tmp/lib-probe2.json`。
- 等 apk更新 把第四节三条拍完、用户点头，再动 desktop 那四个文件。
