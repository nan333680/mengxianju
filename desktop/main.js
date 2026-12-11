// 梦弦居桌面端 —— Electron 壳
//
// 三种模式：
//   默认      正式运行：显示窗口，不退出
//   --probe   探针页（probe/index.html），3 秒后退出
//   --once    加载真实 www，打印渲染结果后退出（打包验证用，无窗口）
//
// 顺序不能错：registerSchemesAsPrivileged 与 setPath 必须在 ready 之前，
// protocol.handle 必须在 ready 之后。

const { app, protocol, net, BrowserWindow, screen, dialog, session, ipcMain, Menu } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const http = require('node:http')
const crypto = require('node:crypto')
const dgram = require('node:dgram')
// 二维码引库不手写：编码器要处理纠错级别、掩码模式、版本选择、RS 纠错码，
// 几百行里错一处就扫不出来，而测试手段只有「拿手机试」。这个包几十 KB。
let QRCode = null
try { QRCode = require('qrcode') } catch (e) { log('[sync] qrcode 未安装（配对链接仍可用，只是没有二维码）') }
const { pathToFileURL } = require('node:url')

// --bub=<百分比>：只覆盖气泡宽度，用于出「76% vs 88%」对比图。
// 不写进 desktop.css —— 那是等用户看过图之后再定的事。
const BUB = (() => {
  const a = process.argv.find((x) => x.startsWith('--bub='))
  if (!a) return null
  const n = Number(a.slice('--bub='.length))
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : null
})()

// --debug-port=<n>：开 CDP（Chrome DevTools Protocol），给 agent 的入口。
// ⚠️ 开着端口 = 把整个应用交出去：Runtime.evaluate 能执行任意 JS，
//    包括读全部聊天记录、发消息、删角色。所以：
//    - 只在显式传参时开，默认没有
//    - 只绑 127.0.0.1
//    - 启动日志明确打印，不让它悄悄存在
//    - 不是常驻能力：关掉应用就没了
const DEBUG_PORT = (() => {
  const a = process.argv.find((x) => x.startsWith('--debug-port='))
  if (!a) return null
  const n = Number(a.slice('--debug-port='.length))
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : null
})()

const PROBE = process.argv.includes('--probe')
const ONCE = process.argv.includes('--once')
// --hidden：长期运行但不弹窗口。测 CDP 时用 —— --once 跑完就退出，没法连着调几次。
const HIDDEN = process.argv.includes('--hidden')
// --show：测试模式也把窗口显示出来。
// 目的只有一个 —— CDP 的 Page.captureScreenshot 对隐藏窗口拿不到新帧（抓的是旧画面或黑屏），
// 而要看界面就必须截图。它只影响「显不显示」，不影响 --hidden 的「不自动退出」。
const SHOW = process.argv.includes('--show')
// ⚠️ 默认安全，不是默认危险。
// 以前是白名单（HEADLESS = PROBE || ONCE || HIDDEN），每加一个模式都得记得补进来。
// --hidden 就是这么漏的：它拿正式库跑 seed，Electron 往用户的「文档」数据目录里
// 写了 Preferences / Local State / DIPS-wal（IndexedDB 没写是运气）。
// 现在反过来：只有【完全不带模式参数】的启动才算正式，新增任何模式自动进临时目录。
const MODE = PROBE ? 'probe' : ONCE ? 'once' : HIDDEN ? 'hidden' : 'default'
const IS_TEST = MODE !== 'default'
const HEADLESS = IS_TEST

const ROOT = PROBE ? path.join(__dirname, 'probe') : path.join(__dirname, '..', 'www')

// 日志必须可写 —— 打包后 __dirname 在 app.asar 里，是只读的。
const LOG = path.join(app.getPath('userData'), 'main.log')
try { fs.writeFileSync(LOG, '') } catch {}
function log(...args) {
  const line = args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')
  // 只写文件。不要写 stdout：electron.exe 是 GUI 程序，父进程没接管道时会 EPIPE，
  // 而 EPIPE 是异步 emit 的 error 事件，try/catch 抓不住，会弹「A JavaScript error occurred」。
  try { fs.appendFileSync(LOG, line + '\n') } catch {}
}

process.on('uncaughtException', (e) => {
  try { fs.appendFileSync(LOG, '[uncaught] ' + ((e && e.stack) || e) + '\n') } catch {}
})
process.stdout.on('error', () => {})

// CSP：自写壳默认没有，这个头必须自己加。策略抄 capawesome 的那套，
// 已核对 www/ 满足前提：单个 type="module" 脚本、0 处 eval、0 个 inline handler、0 个 iframe、0 个 Worker。
// connect-src 的 https: 是协议级通配，15 个外部域 + 用户自配的 LLM endpoint 全通。
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' blob:",
  // 必须含 http:。api.js:78 内置 Ollama 预设就是 http://localhost:11434/v1，
  // api.js:82 还教用户填局域网 IP。只放 https: 等于把本地模型端点挡死。
  "connect-src 'self' https: wss: http:",
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'self'",
  "form-action 'self'"
].join('; ')

// --- ready 之前 -----------------------------------------------------------
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
  }
])

// 必须在 ready 之前
if (DEBUG_PORT) app.commandLine.appendSwitch('remote-debugging-port', String(DEBUG_PORT))

// ── 本地 HTTP 接口 ───────────────────────────────────────
// 位置：%APPDATA%\mengxianju-desktop\http.json（和 data-dir.json 同目录，有先例）
// 结构：{ enabled, port, key, running, updatedAt }
//   - enabled 保留（下次启动还想起）
//   - running 是「当前有没有在跑」，退出时置 false
// agent 读这个文件就知道该连哪个端口、用什么 key —— 这就是「把自己暴露成可发现的服务」。
// 测试模式写临时文件，不碰正式配置 —— 否则跑一次测试就永久把 HTTP 打开
const HTTP_CONF = IS_TEST
  ? path.join(os.tmpdir(), 'mengxianju-desktop-probe-http.json')
  : path.join(app.getPath('userData'), 'http.json')
const HTTP_DEFAULT_PORT = 9223
// 两个独立的监听（判据：门1 = B 方案，两个 server 物理隔离）
//   主服务  127.0.0.1:P1  跑全部 /mxj/*，X-MXJ-Key 保护 —— agent 控制面，能触发模型调用花钱
//   同步服务 0.0.0.0:P2   只放行 /mxj/sync，配对 token 保护 —— 手机必须从局域网连得进来
//
// 为什么不是「一个端口绑 0.0.0.0 + handler 里判断来源」：
// 那种写法每加一个路由都要记得补判断，而这个库已经实证会忘 ——
// 上面 httpHandler 里就写着「只绑 127.0.0.1：外部网络连不上」，
// 配对链接却照样给局域网 IP。物理隔离不会忘。
let httpServer = null
let syncServer = null
let httpInfo = null   // { enabled, port, syncPort, key, running }

function genKey() { return crypto.randomBytes(16).toString('hex') }

function readHttpConf() {
  try {
    const j = JSON.parse(fs.readFileSync(HTTP_CONF, 'utf8'))
    if (j && typeof j.port === 'number' && typeof j.key === 'string') return j
  } catch {}
  return null
}

function writeHttpConf(o) {
  try {
    fs.mkdirSync(path.dirname(HTTP_CONF), { recursive: true })
    fs.writeFileSync(HTTP_CONF, JSON.stringify(Object.assign({}, o, { updatedAt: Date.now() }), null, 2))
  } catch (e) { log('[http] 写配置失败：' + e.message) }
}

/** 调 window.mxj 的某个方法。能力层在页面里，HTTP 只是转发 —— 入口无关。 */
async function callMxj(method, args) {
  if (!mainWin) return { ok: false, error: 'no-window' }
  // ⚠️ undefined 会被 JSON.stringify 变成 undefined（不是字符串），join 后就是 f(a,) ——
  //    语法错误。统一转成 null，能力层那边用 falsy 判断。
  const a = (args || []).map((x) => JSON.stringify(x === undefined ? null : x)).join(',')
  const expr = '(async()=>{try{return JSON.stringify({ok:true,data:await window.mxj.' + method + '(' + a + ')})}catch(e){return JSON.stringify({ok:false,error:String((e&&e.message)||e)})}})()'
  try {
    return JSON.parse(await mainWin.webContents.executeJavaScript(expr))
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) }
  }
}

const HTTP_ROUTES = {
  help: () => callMxj('help', []),
  state: () => callMxj('state', []),
  chars: () => callMxj('chars', []),
  messages: (q) => callMxj('messages', [{
    limit: q.get('limit') ? Number(q.get('limit')) : undefined,
    before: q.get('before') || undefined,
    charId: q.get('charId') || undefined
  }]),
  pose: (q) => callMxj('pose', [q.get('charId') || undefined]),
  setchar: (q) => callMxj('setChar', [q.get('id')]),
  setview: (q) => callMxj('setView', [q.get('view')])
}

// body 上限：全量快照可能到几 MB。不给上限的话它会慢慢把内存吃完，
// 而且失败时不会有人知道原因。超限要回明确错误，别静默 truncate。
//
// 单位是【字节】，不是字符 —— 这个区别曾经错过一次（见下面 readBody）。
// 32MB 字节 ≈ 10.7M 字符（中文 3 字节/字），原来是 8M 字符 ≈ 24MB 字节，所以这是放宽。
//
// ⚠️ 别在这里写「≈ N 条消息」。任何 N 都是拿平均长度换算出来的，没实测过；
//    写进注释就会被下一个人当成依据。（上一版写的「7300 条」就是这么来的，
//    那个数既按字节算错了单位，也没人量过真实消息平均多长。）
//    要写就写观测到的真实 body 大小，那也是同步日志该留的数。
//
// 提上限的理由：每次同步传的都是【全量】snapshot —— 超过上限就永远 413，
// 不是重试一下能过去的。只对 /mxj/* 有影响，其他路由 body 都很小。
const MAX_BODY = 32 * 1024 * 1024

function readBody(req, limit) {
  const cap = limit || MAX_BODY
  return new Promise((res) => {
    // ⚠️ 必须按【Buffer 片段】累积，不能 `b += c`。
    // 原来的写法每次都把 chunk 隐式 toString('utf8')，而 chunk 边界是按 64KB 切的 ——
    // 一个三字节汉字被切在中间时，前半个 chunk 会解出 U+FFFD 替换字符，
    // 后半个再解一次又是 U+FFFD。结果是**聊天正文被静默损坏**：
    // 不报错、不 4xx、JSON 依然合法，用户只会发现记录里多了几个「�」。
    // 只有几 MB 的同步请求会跨 chunk，发一条小消息是单 chunk 不会中招 ——
    // 所以这是同步路径的 bug，不是全路由的。
    //
    // 判上限用 c.length：Buffer 的 length 就是字节数，O(1)。
    // 别写 Buffer.byteLength(buf) —— 那是 O(n)，几十 MB 时整体变 O(n²)。
    const chunks = []
    let total = 0
    let over = false
    req.on('data', (c) => {
      if (over) return
      chunks.push(c)
      total += c.length
      // ⚠️ 这里【不能】req.destroy()：socket 一断，413 就发不出去，
      // 客户端看到的是网络错误（curl 报 HTTP 000），用户永远读不到「减量重传」那句提示。
      if (total > cap) { over = true; chunks.length = 0; res({ __tooLarge: true, cap }) }
    })
    req.on('end', () => {
      if (over) return
      // 一次解码：跨 chunk 被切断的字节在这里由 Buffer.concat 重新拼好
      const text = Buffer.concat(chunks).toString('utf8')
      try { res(JSON.parse(text || '{}')) } catch (e) { res({ __badJson: true }) }
    })
    req.on('error', () => { if (!over) res({}) })
  })
}

// 同步的设备级配置（syncKey 等）。和 http.json 同目录、同样不进 kv ——
// 凭证进 kv 会被同步走，两端互相把对方的凭证推来推去（P0 就是这么发生的）。
// ⚠️ 文件里可能还留着老版本写的一个偏好字段：没人读，故意不清理（R35 §五）。
const SYNC_CONF = IS_TEST
  ? path.join(os.tmpdir(), 'mengxianju-desktop-probe-sync.json')
  : path.join(app.getPath('userData'), 'sync.json')

function readSyncConf() {
  try {
    const j = JSON.parse(fs.readFileSync(SYNC_CONF, 'utf8'))
    if (j && typeof j === 'object') return j
  } catch (e) {}
  return {}
}

function writeSyncConf(patch) {
  try {
    const cur = readSyncConf()
    fs.mkdirSync(path.dirname(SYNC_CONF), { recursive: true })
    fs.writeFileSync(SYNC_CONF, JSON.stringify(Object.assign({}, cur, patch, { updatedAt: Date.now() }), null, 2))
  } catch (e) { log('[sync] 写配置失败：' + e.message) }
}

// ── 持久 syncKey（门2）──────────────────────────────────────
// 配对是一次性 token 的事；配对成功之后，手机要能【反复】同步，
// 否则每同步一次都得回电脑重新扫码，等于不能用。
//
// ⚠️ 存【签发时间 syncKeyAt】而不是过期时间：改 TTL 时老 key 跟着变，
//    不用写迁移，也不会出现「文件里写着 2027 过期但代码改成 7 天」的错位。
// ⚠️ 明文在 URL 里传（?k=）：同 WiFi 抓到就是长期可用。
//    这是用可用性换来的代价，连接页必须写明「只在你自己的 WiFi 下用」。
const SYNC_KEY_TTL = 30 * 24 * 3600 * 1000

function issueSyncKey() {
  const key = crypto.randomBytes(32).toString('hex')
  const at = Date.now()
  writeSyncConf({ syncKey: key, syncKeyAt: at })
  log('[sync] 已签发 syncKey（30 天）')
  return { key, at, expiresAt: at + SYNC_KEY_TTL }
}

function readSyncKey() {
  const c = readSyncConf()
  if (!c.syncKey || typeof c.syncKey !== 'string') return null
  const at = Number(c.syncKeyAt) || 0
  if (!at || Date.now() - at >= SYNC_KEY_TTL) return null
  return { key: c.syncKey, at, expiresAt: at + SYNC_KEY_TTL }
}

// 撤销必须【真删字段】（判据 D5b）：只置空的话，下次读到空串还得额外判空，
// 而且 sync.json 里躺着一个 "" 会让人以为「配过但坏了」。
function revokeSyncKey() {
  // ⚠️ 这里【不能】writeSyncConf —— 它是合并语义（Object.assign({}, cur, patch)），
  // 而「删掉一个键」在合并语义里表达不出来：patch 里没有这个键，cur 里的旧值原样留下。
  // 实测踩过：unpair 返回 ok 但 paired 仍是 true，旧 key 照样能同步（D5b/D7 就是抓这个的）。
  // 「不传」不等于「删掉」。
  const next = Object.assign({}, readSyncConf())
  delete next.syncKey
  delete next.syncKeyAt
  next.updatedAt = Date.now()
  try {
    fs.mkdirSync(path.dirname(SYNC_CONF), { recursive: true })
    fs.writeFileSync(SYNC_CONF, JSON.stringify(next, null, 2))
  } catch (e) { log('[sync] 撤销写盘失败：' + e.message) }
  log('[sync] syncKey 已撤销')
}

function syncPairStatus() {
  const rec = readSyncKey()
  return {
    paired: !!rec,
    expiresAt: rec ? rec.expiresAt : null,
    daysLeft: rec ? Math.max(0, Math.ceil((rec.expiresAt - Date.now()) / 86400000)) : null,
    path: SYNC_CONF
  }
}

/**
 * 配对状态变了就推一次，别让渲染层去轮询（R35 §三 G）。
 *
 * ⚠️ 为什么需要它（Q1 的真因）：状态行原来只由 renderHttpPanel 内部那个闭包刷新，
 *    而那个闭包只在【面板重建】时重跑一次 —— 于是手机扫码配对成功之后，
 *    桌面端的状态行一直停在"未配对"，用户要关掉连接页再进才看得到。
 *    配对成功发生在 HTTP 请求里（手机那一发），主进程知道，渲染层不知道，所以只能推。
 *
 * ⚠️ 这是桌面端【第一条】主进程 → 渲染层的推送（这之前 webContents.send 在这个文件里是 0 处），
 *    所以验收必须真走 preload 那一跳（preload.js 的 sync.onChanged），
 *    在渲染层直接调 paintPairStatus 冒充事件是不算的（R35 §九 #5）。
 */
function pushSyncChanged() {
  try {
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('sync:changed', syncPairStatus())
  } catch (e) { log('[sync] 推状态失败：' + e.message) }
}

// ── 同步配对：一次性 token ────────────────────────────────
// ⚠️ 二维码里【绝不能】放 httpKey —— 那是长期凭证，被拍照/截屏就等于永久接口权限。
// 放一次性 token：5 分钟过期、用一次就作废、只存在内存里。
const PAIR_TTL = 5 * 60 * 1000
const pairTokens = new Map()

function makePairToken() {
  const now = Date.now()
  for (const [k, v] of pairTokens) if (v.expires < now) pairTokens.delete(k)
  const t = crypto.randomBytes(16).toString('hex')
  pairTokens.set(t, { expires: now + PAIR_TTL, at: now })
  return t
}

/** 只读校验，不作废（门3：先验一次，等 body 处理完再作废）。 */
function peekPairToken(t) {
  if (!t || typeof t !== 'string') return null
  const v = pairTokens.get(t)
  if (!v) return null
  if (v.expires < Date.now()) { pairTokens.delete(t); return null }
  return v
}

/** 验证即作废。第二次访问同一条链接直接 401。 */
function takePairToken(t) {
  if (!t || typeof t !== 'string') return false
  const v = pairTokens.get(t)
  if (!v) return false
  pairTokens.delete(t)
  return v.expires >= Date.now()
}

/**
 * 手机最可能路由到的那个 IPv4 —— 取【默认路由】的出口地址。
 * 多网卡（VPN / WSL / Hyper-V / 虚拟网卡）是常见坑：
 * 只按网卡名猜会把 vgate0 这种排第一，而真正的局域网是「以太网 2」。
 * UDP connect 到 8.8.8.8 不会真的发包，只是让系统选一次路由 —— 拿到的就是出口地址。
 */
function defaultRouteIp() {
  return new Promise((resolve) => {
    let done = false
    const fin = (v) => { if (!done) { done = true; resolve(v) } }
    try {
      const s = dgram.createSocket('udp4')
      s.on('error', () => { try { s.close() } catch (e) {} ; fin(null) })
      const timer = setTimeout(() => { try { s.close() } catch (e) {} ; fin(null) }, 1500)
      s.connect(53, '8.8.8.8', () => {
        clearTimeout(timer)
        let ip = null
        try { ip = s.address().address } catch (e) {}
        try { s.close() } catch (e) {}
        fin(ip)
      })
    } catch (e) { fin(null) }
  })
}

/** 手机能路由到的那个 IPv4。多网卡（VPN / WSL / Hyper-V / 虚拟网卡）是常见坑。 */
function lanCandidates() {
  const out = []
  try {
    const ifs = os.networkInterfaces()
    for (const name of Object.keys(ifs)) {
      for (const a of ifs[name] || []) {
        if (a.family !== 'IPv4' || a.internal) continue
        const virt = /vEthernet|VMware|VirtualBox|Loopback|Tailscale|ZeroTier|Hyper-V|WSL/i.test(name)
        out.push({ name, address: a.address, virt })
      }
    }
  } catch (e) {}
  return out
}

async function callSync(remoteSnap) {
  if (!mainWin) return { ok: false, error: 'no-window' }
  const json = JSON.stringify(remoteSnap)
  // 传字符串而不是对象：executeJavaScript 的参数要能序列化成 JS 字面量
  const expr = '(async()=>{' +
    'const S=window.__mxjSync;if(!S)return JSON.stringify({ok:false,error:"no-sync-core"});' +
    'const local=await S.snapshot();' +
    'const remote=JSON.parse(' + JSON.stringify(json) + ');' +
    // 不再传 prefer：.merge 的三参是合并策略，而"没判据时倒向哪边"这个开关
    // 2026-12-11 连同那个 IPC 一起删了（R35 §三 B4 / §七 J）。
    // 现在同 id 冲突按 updatedAt 判（第 1 步），两端都没戳时保留本地那份。
    'const merged=S.merge(local,remote);' +
    'const stats=await S.applyDelta(local,merged);' +
    'return JSON.stringify({ok:true,merged,stats})' +
    '})()'
  try {
    const r = JSON.parse(await mainWin.webContents.executeJavaScript(expr))
    log('[sync] 来自手机的快照：' + JSON.stringify(r.stats || r.error))
    return r
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) }
  }
}

async function httpHandler(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1')
  const cors = {
    'access-control-allow-origin': '*',
    // x-mxj-sync-key 必须在这里列出来，否则浏览器在预检阶段就把带这个头的请求挡掉 ——
    // 服务端收不到任何东西，表现是「同步永远失败但没有一个 4xx」。
    'access-control-allow-headers': 'x-mxj-key, x-mxj-sync-key, content-type',
    'access-control-allow-methods': 'GET, POST, OPTIONS'
  }
  const send = (code, obj) => {
    res.writeHead(code, Object.assign({ 'content-type': 'application/json; charset=utf-8' }, cors))
    res.end(JSON.stringify(obj))
  }
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end() }
  if (req.method !== 'GET' && req.method !== 'POST') return send(405, { ok: false, error: 'method-not-allowed' })

  // ── /mxj/sync：配对同步，用一次性 token 而不是 httpKey ──
  // 放在 key 检查之前：手机那次 POST 只有 token，没有长期凭证。
  const route0 = url.pathname.replace(/^\/mxj\/?/, '').replace(/\/$/, '').toLowerCase()
  if (route0 === 'sync') {
    if (req.method !== 'POST') return send(405, { ok: false, error: 'use-post' })
    // 两种凭证走同一个路由，靠【位置】区分（跨端契约，四方确认过）：
    //   header X-MXJ-Sync-Key: <持久 syncKey>   配过对的手机反复同步用
    //   ?t=<一次性 pairToken>                    第一次扫码配对用，成功后换一个 syncKey
    // header 优先且 ?t= 不消耗（否则一次手滑就把配对码烧了）。
    //
    // ⚠️ 持久凭证【不放在 URL 里】。URL 会进 req.url —— 任何一层调试日志、反代、
    //    抓包工具都会把它完整打出来。凭证不该待在默认会被记录的位置。
    const k = req.headers['x-mxj-sync-key']
    const t = url.searchParams.get('t')
    const byKey = !!(k && String(k).trim())
    if (byKey) {
      const rec = readSyncKey()
      if (!rec || rec.key !== k) {
        return send(401, { ok: false, error: 'bad-or-expired-syncKey', hint: '配对已失效或超过 30 天，回桌面重新扫一次码' })
      }
    } else if (!peekPairToken(t)) {
      // ⚠️ 顺序是这个路由的另一个重点（门3）：
      //    peek（只读校验）→ readBody → 413 判断 → take（作废）
      // 原来 take 在最前面，于是「超限 413 → 用户按提示减量重试 → token 已经烧掉了 → 401」。
      return send(401, { ok: false, error: 'bad-or-used-token', hint: '配对链接一次性、5 分钟过期，重新生成一个' })
    }
    const body = await readBody(req)
    // ⚠️ 413 必须说清「这次一条都没同步」。减量重发是客户端的事，
    // 而减量意味着【只同步最近 N 条】—— 服务端没拿到的那部分它根本不知道存在，
    // 合并结果就是不完整的。不说这一句，用户会以为同步完了。
    if (body && body.__tooLarge) return send(413, {
      ok: false, error: 'payload-too-large',
      processed: false,
      capMB: Math.round(MAX_BODY / 1048576),
      hint: '这次一条都没同步（服务端没收到完整快照）。用 snapshot({limit}) 减量后重发 —— 这个 token 还能用；但减量意味着【只同步最近 N 条】，更早的还在手机上，界面上要说明，别让它看起来像全同步完了'
    })
    if (body && body.__badJson) return send(400, { ok: false, error: 'bad-json' })
    if (!body || !body.snapshot) return send(400, { ok: false, error: 'missing-snapshot', want: '{snapshot:{...}}' })
    if (!byKey && !takePairToken(t)) return send(401, { ok: false, error: 'bad-or-used-token' })
    const r = await callSync(body.snapshot)
    if (r.ok && !byKey) {
      // 配对成功 → 顺带签发持久 syncKey。之后手机带 X-MXJ-Sync-Key 头同步，不用再扫码。
      // 重新配一次会覆盖旧的：单设备模型，手机丢了就重配，比多设备管理简单也安全。
      const issued = issueSyncKey()
      // 推了之后，桌面端那个连接页的状态行会【当场】变成「已配对 · 还有 N 天」，
      // 不用关掉再进（Q1）。必须在 send() 之前推：send 之后就 return 了。
      pushSyncChanged()
      return send(200, Object.assign({}, r, { syncKey: issued.key, syncKeyExpiresAt: issued.expiresAt }))
    }
    // ⚠️ 带 header 同步的响应里【不回】syncKey —— 每次同步都回传一次凭证，
    //    等于把它撒进抓包、日志、手机前端的每一个角落。
    return send(r.ok ? 200 : 500, r)
  }

  // 认证：这就是工业软件里那个「key」。CDP 给不了这个 —— 连上就能执行任意 JS。
  const key = req.headers['x-mxj-key'] || url.searchParams.get('key')
  if (!key || !httpInfo || key !== httpInfo.key) return send(401, { ok: false, error: 'bad-key' })

  const name = url.pathname.replace(/^\/mxj\/?/, '').replace(/\/$/, '').toLowerCase()
  if (!name) {
    return send(200, {
      ok: true,
      data: {
        routes: Object.keys(HTTP_ROUTES),
        post: ['send', 'say', 'sayas', 'sys', 'gen'],
        hint: 'GET /mxj/<route>?key=<key>；POST /mxj/send {text, force?}'
      }
    })
  }

  // 写消息走 POST：文本放 URL 有长度上限，而且这些是唯一会改库/花 token 的路由
  if (req.method === 'POST') {
    const POST_ROUTES = {
      // send = say + gen（兼容旧调用方）
      send: (b) => callMxj('send', [b.text, { force: !!b.force }]),
      // 纯写库，不花 token，不做前置检查
      say: (b) => callMxj('say', [b.text]),
      sayas: (b) => callMxj('sayas', [b.text, b.charId]),
      sys: (b) => callMxj('sys', [b.text, b.charId]),
      // 唯一花用户 token 的
      gen: (b) => callMxj('gen', [{ force: !!b.force }])
    }
    const fn = POST_ROUTES[name]
    if (!fn) return send(404, { ok: false, error: 'post-not-supported', post: Object.keys(POST_ROUTES) })
    const body = await readBody(req)
    if (body && body.__tooLarge) return send(413, { ok: false, error: 'payload-too-large' })
    if (body && body.__badJson) return send(400, { ok: false, error: 'bad-json' })
    const r = await fn(body || {})
    return send(r.ok ? 200 : 502, r)
  }

  const fn = HTTP_ROUTES[name]
  if (!fn) return send(404, { ok: false, error: 'unknown-route', routes: Object.keys(HTTP_ROUTES) })
  Promise.resolve(fn(url.searchParams)).then((r) => send(r.ok ? 200 : 502, r), (e) => send(500, { ok: false, error: String((e && e.message) || e) }))
}

async function stopHttp() {
  const closes = []
  if (httpServer) { const s = httpServer; httpServer = null; closes.push(new Promise((r) => s.close(() => r()))) }
  if (syncServer) { const s = syncServer; syncServer = null; closes.push(new Promise((r) => s.close(() => r()))) }
  if (!closes.length) return
  await Promise.all(closes)
  if (httpInfo) writeHttpConf(Object.assign({}, httpInfo, { running: false }))
  log('[http] 已停止')
}

// 同步端口的入口：只放行 /mxj/sync，其余一律 403。
// 刻意【不复用】httpHandler 的路由表 —— 复用的话哪天有人加路由，这个端口就跟着暴露了。
function syncOnlyHandler(req, res) {
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'x-mxj-key, x-mxj-sync-key, content-type',
    'access-control-allow-methods': 'GET, POST, OPTIONS'
  }
  const url = new URL(req.url, 'http://127.0.0.1')
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end() }
  const route0 = url.pathname.replace(/^\/mxj\/?/, '').replace(/\/$/, '').toLowerCase()
  if (route0 !== 'sync') {
    res.writeHead(403, Object.assign({ 'content-type': 'application/json; charset=utf-8' }, cors))
    return res.end(JSON.stringify({
      ok: false, error: 'sync-only',
      hint: '这个端口只接配对同步；agent 接口在 127.0.0.1 那个端口上，不对外'
    }))
  }
  return httpHandler(req, res)
}

async function startHttp(port) {
  await stopHttp()
  const prev = httpInfo || readHttpConf() || {}
  const p = Number.isInteger(port) && port > 0 && port < 65536 ? port : (prev.port || HTTP_DEFAULT_PORT)
  // 老配置没有 syncPort —— 读的时候回落 port+1，不写迁移脚本。
  // 已经配好接口的人升级后直接能用，下次保存时这个键自动补上。
  const wantPort = (Number.isInteger(prev.syncPort) && prev.syncPort > 0 && prev.syncPort < 65536)
    ? prev.syncPort
    : (p + 1)
  const key = prev.key || genKey()

  // ① agent 控制面：只绑本机。这把 key 能调 /mxj/send 触发真实模型调用、花用户的钱。
  const mainSrv = http.createServer(httpHandler)
  await new Promise((res, rej) => {
    mainSrv.once('error', rej)
    mainSrv.listen(p, '127.0.0.1', res)
  })

  // ② 配对同步：绑所有网卡（手机要从局域网连进来），但只放行 /mxj/sync。
  //    端口被占就往后再试（最多 10 个）。全部被占不是致命错误 ——
  //    降级成「没有同步端口，/mxj/* 照常」，设置页会显示不可用。
  //    ⚠️ 只有【非端口占用】的绑定失败才回滚主服务（判据 D8）：
  //       那种情况再试也没用，留着 P1 只会让用户看到「接口已启用」却永远同步失败。
  let sySrv = null
  let sp = null
  let lastErr = null
  for (let i = 0; i < 10; i++) {
    const cand = wantPort + i
    if (!(cand > 0 && cand < 65536) || cand === p) continue
    const s = http.createServer(syncOnlyHandler)
    try {
      await new Promise((res, rej) => {
        s.once('error', rej)
        s.listen(cand, '0.0.0.0', res)
      })
      sySrv = s
      sp = cand
      break
    } catch (e) {
      lastErr = e
      try { s.close(() => {}) } catch (e2) {}
      if (e && e.code !== 'EADDRINUSE') {
        await new Promise((r) => mainSrv.close(() => r()))
        throw new Error('同步端口绑不上（不是被占）：' + ((e && e.message) || e))
      }
    }
  }

  httpServer = mainSrv
  syncServer = sySrv
  httpInfo = { enabled: true, port: p, syncPort: sp, key: key, running: true }
  writeHttpConf(httpInfo)
  log('[http] 主服务   http://127.0.0.1:' + p + '/mxj/   key=' + key)
  if (sp) {
    log('[http] 同步服务 http://0.0.0.0:' + sp + '/mxj/sync   （局域网可达，凭证是一次性配对 token）')
  } else {
    log('[http] ⚠️ 同步端口不可用：' + wantPort + ' 往后 10 个都被占（' + ((lastErr && lastErr.code) || '?') + '）。/mxj/* 照常')
  }
  return httpInfo
}

function httpStatus() {
  return {
    enabled: !!(httpInfo && httpInfo.enabled),
    port: httpInfo ? httpInfo.port : null,
    syncPort: httpInfo ? httpInfo.syncPort : null,
    key: httpInfo ? httpInfo.key : null,
    running: !!httpServer,
    syncRunning: !!syncServer,
    routes: Object.keys(HTTP_ROUTES),
    confPath: HTTP_CONF
  }
}

function initHttp() {
  ipcMain.handle('http:status', () => httpStatus())
  ipcMain.handle('http:enable', async (_e, port) => { try { await startHttp(port) } catch (e) { log('[http] 启动失败：' + ((e && e.message) || e)) } return httpStatus() })
  ipcMain.handle('http:disable', async () => { await stopHttp(); if (httpInfo) { httpInfo.enabled = false; writeHttpConf(httpInfo) } return httpStatus() })
  ipcMain.handle('http:regen', async () => {
    const key = genKey()
    httpInfo = Object.assign({}, httpInfo || { enabled: !!httpServer, port: HTTP_DEFAULT_PORT, running: !!httpServer }, { key })
    writeHttpConf(httpInfo)
    log('[http] key 已重新生成')
    return httpStatus()
  })
  ipcMain.handle('app:info', () => ({ version: app.getVersion(), dataDir: DATA_DIR, platform: process.platform, mode: MODE }))

  // ⚠️ 这里原来有一个 prefer 的 handler（首次同步以哪边为主）。2026-12-11 连根删了
  //    （R35 §三 B4 / §七 J）：补了 updatedAt 之后，「两端都没戳」不再是"没有判据"，
  //    留着它等于给一条死路留入口。sync.json 里残留的那个键不清理 ——
  //    没人读它，写迁移的风险比留一个无害的键大（R35 §五）。

  // 门2：配对状态查询 + 解除配对。
  // 「解除配对」必须一击生效且立刻可见 —— 状态行不能等下次同步才发现已撤销。
  ipcMain.handle('sync:status', () => syncPairStatus())
  ipcMain.handle('sync:unpair', () => {
    revokeSyncKey()
    pushSyncChanged()
    return Object.assign({ ok: true }, syncPairStatus())
  })

  ipcMain.handle('sync:pair', async () => {
    if (!httpServer || !httpInfo) {
      return { ok: false, error: 'http-not-running', hint: '先在上面的「启用」里打开本地接口' }
    }
    // ⚠️ 配对链接必须走【同步端口 P2】。主端口 P1 只绑 127.0.0.1、只服务 /mxj/*，
    // 手机从局域网连过去是「积极拒绝」—— 门1 修之前这里给的就是 P1，实测连不上。
    const port = httpInfo.syncPort
    if (!port) {
      return {
        ok: false, error: 'sync-port-unavailable',
        hint: '同步端口没起来（' + httpInfo.port + ' 往后 10 个端口都被占用）。改 http.json 的 syncPort 换一个再启用'
      }
    }
    const t = makePairToken()
    const cands = lanCandidates()
    const all = cands.map((c) => ({
      ip: c.address, name: c.name, virt: c.virt,
      url: 'http://' + c.address + ':' + port + '/mxj/sync?t=' + t
    }))
    // 首选顺序：默认路由的出口 IP > 非虚拟网卡 > 第一个候选
    const routeIp = await defaultRouteIp()  // eslint-disable-line no-unused-vars
    const best = cands.find((c) => c.address === routeIp) ||
                 cands.find((c) => !c.virt) ||
                 cands[0] || null
    const primary = best ? 'http://' + best.address + ':' + port + '/mxj/sync?t=' + t : null
    log('[sync] 默认路由出口 IP：' + (routeIp || '(取不到)'))
    log('[sync] 配对链接已生成（' + Math.round(PAIR_TTL / 60000) + ' 分钟有效，用一次作废）')
    log('[sync] 首选：' + (primary || '没有局域网地址'))
    log('[sync] 全部候选：' + (all.map((u) => u.ip + ' (' + u.name + (u.virt ? ' 虚拟' : '') + ')').join(' | ') || '无'))
    log('[sync] ⚠️ 第一次开这个功能 Windows 会弹「允许访问网络」，必须选允许；拦过的话去「Windows 安全中心 → 防火墙 → 允许应用通过防火墙」里勾上。本地 curl 通不代表手机通。')
    // 二维码：50 多个字符含 IP/端口/16 位 hex，还要 5 分钟内完成 —— 手输不现实
    let qr = null
    if (QRCode && primary) {
      try { qr = await QRCode.toDataURL(primary, { margin: 1, width: 240, errorCorrectionLevel: 'M' }) }
      catch (e) { log('[sync] 生成二维码失败：' + e.message) }
    }
    return {
      ok: true, token: t, port, ttlSec: Math.round(PAIR_TTL / 1000),
      primary, all, qr,
      // 第一次绑 0.0.0.0 会触发 Windows 防火墙弹窗（以前只绑 127.0.0.1，防火墙从来不介入）。
      // 这一步不写清楚，用户会以为是软件坏了 —— 本地 curl 通、手机死活连不上。
      firewallHint: '第一次开这个功能时 Windows 会弹「允许访问网络」，必须选【允许】，否则手机连得上地址也进不来。以前被拦过的话：Windows 安全中心 → 防火墙 → 允许应用通过防火墙 → 勾上 Node.js / 梦弦居。注意「本地 curl 能通」不代表「手机能通」。'
    }
  })

  // 上次开着就自动起（默认关闭：http.json 不存在 = 不开）
  const conf = readHttpConf()
  if (conf && conf.enabled) {
    httpInfo = { enabled: true, port: conf.port, key: conf.key }
    // 要等页面加载完才能 executeJavaScript
    if (mainWin) {
      mainWin.webContents.once('did-finish-load', () => {
        setTimeout(() => { startHttp(conf.port).catch((e) => log('[http] 自动启动失败：' + ((e && e.message) || e))) }, 1500)
      })
    }
  } else {
    log('[http] 未启用（http.json 不存在或 enabled=false）')
  }
}

function headlessSize() {
  const arg = process.argv.find((a) => a.startsWith('--size='))
  if (arg) {
    const m = /^(\d+)x(\d+)$/.exec(arg.slice('--size='.length))
    if (m) return { width: Number(m[1]), height: Number(m[2]) }
  }
  return { width: 1280, height: 800 }
}

// desktop 自己的 renderer 模块。www/ 只读，所以这个 URL 不进 www/，
// 由下面的 protocol.handle 直接从 desktop/renderer/ 提供。
// 一个 URL，所有以后的栏（左/中/右）共用这一个入口。
const VIEW_DIR = path.join(__dirname, 'renderer')
const VIEW_FILE = 'desktop-view.js'
const VIEW_URL = '/js/' + VIEW_FILE
// renderer/ 下可以被页面 import 的模块白名单。只认这几个文件名，不做目录遍历。
//
// ⚠️ 'sync-core.js' 故意【不在】这个白名单里（2026-12-11，R35 §三 H）。
//    desktop/renderer/sync-core.js 曾经是 www/js/sync-core.js 的逐字节副本，
//    靠人工核对维持"两份一样"—— 那是静默分叉的温床（R34 §四.2）。
//    现在只留 www 那一份：desktop-view.js 的 './sync-core.js' 会解析成 /js/sync-core.js，
//    不在白名单里就落到下面的 ROOT（= www），请求一个字节都不用改。
//    ⚠️ 别把它加回来：加回来会让 www 的改动对桌面端静默失效。
const VIEW_FILES = ['desktop-view.js']

/**
 * 给 <html> 打一个 class="mxj-desktop"。
 *
 * www/ 是手机和桌面共用的源码树，而有些改动必须只落在桌面（例：输入框「N 行」
 * 的像素算式，手机端一个像素都不能动）。嗅探 UA 不行 —— 安卓 WebView 和桌面
 * Chromium 的 UA 几乎一样。这句话是我们自己在服务端改写时写进去的，最可靠。
 * ⚠️ 不能注入内联 <script>：CSP 是 script-src 'self'，内联脚本会被直接拦掉。
 */
function injectDesktopFlag(html) {
  if (html.indexOf('mxj-desktop') >= 0) return html
  return html.replace(/<html([^>]*)>/i, (m, attrs) => {
    if (/class\s*=/i.test(attrs)) return m.replace(/class\s*=\s*"([^"]*)"/i, 'class="$1 mxj-desktop"')
    return '<html' + attrs + ' class="mxj-desktop">'
  })
}

/** 在 index.html 的 </body> 前插一个模块脚本。幂等：已经有了就不重复插。 */
function injectViewScript(html) {
  if (html.indexOf(VIEW_URL) >= 0) return html
  const tag = '<script type="module" src="' + VIEW_URL + '"></script>'
  return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, tag + '\n</body>') : html + '\n' + tag
}

// 判据 A 的长篇样本（L1 300字 / L2 500字 / L3 500字 / L4 800字 / L5 120字）
//
// ⚠️ 懒加载：experiments/ 不进打包产物（那是测试数据）。
// 原来在顶层 readFileSync —— 开发环境文件一直在所以没暴露，打包后第一行就抛异常，
// 应用直接起不来。--seed 是开发参数，打包版读到不文件就报清楚然后跳过。
let _seedMsgs = null
function loadSeedMsgs() {
  if (_seedMsgs) return _seedMsgs
  try {
    _seedMsgs = JSON.parse(fs.readFileSync(path.join(__dirname, 'experiments', 'seed-data.json'), 'utf8'))
  } catch (e) {
    log('[seed] 读不到 experiments/seed-data.json（打包版没有这个文件）：' + e.message)
    _seedMsgs = []
  }
  return _seedMsgs
}

// 数据落点（D7 已定）：文档\梦弦居\数据
//
// ⚠️ 关键：**第一次选完就记住，之后不再重新探测**。
// 每次启动重判会产生「双库」——OneDrive 锁住目录那天回落到 AppData 空库，
// 用户看到的是「角色全没了」；第二天恢复又切回来。数据没丢，但用户经历两次惊吓，
// 中间在新库聊的内容也再也找不回来。
const DATA_PREF = path.join(app.getPath('userData'), 'data-dir.json')

function dataDirArg() {
  const eq = process.argv.find((a) => a.startsWith('--data-dir='))
  if (eq) return eq.slice('--data-dir='.length)
  const i = process.argv.indexOf('--data-dir')
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1]
  return process.env.MXJ_DATA_DIR || null
}

function readDataPref() {
  try {
    const j = JSON.parse(fs.readFileSync(DATA_PREF, 'utf8'))
    if (j && typeof j.dir === 'string' && j.dir) return j.dir
  } catch {}
  return null
}

function writeDataPref(dir) {
  try {
    fs.mkdirSync(path.dirname(DATA_PREF), { recursive: true })
    fs.writeFileSync(DATA_PREF, JSON.stringify({ dir }, null, 2))
  } catch (e) {
    log('[warn] 写 data-dir.json 失败：' + e.message)
  }
}

/** 真的写一次才算数。unlink 失败不算「不可写」—— 杀软/索引器恰好锁住文件而已。 */
function isWritable(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true })
    const probe = path.join(dir, '.write-test')
    fs.writeFileSync(probe, '')
    try { fs.unlinkSync(probe) } catch (e) { log('[warn] 探针文件删不掉（目录仍可用）：' + e.message) }
    return true
  } catch (e) {
    log('[warn] 目录不可写 ' + dir + ' ：' + e.message)
    return false
  }
}

/** 记住的目录为什么打不开。返回 null = 可用。 */
function checkSavedDir(dir) {
  if (!fs.existsSync(dir)) return '目录不存在了'
  try {
    fs.accessSync(dir, fs.constants.W_OK)
  } catch {
    return '目录不可写'
  }
  return null
}

function pickDataDir() {
  // 任何测试模式（含以后新增的）：临时目录，且**不写 pref**，免得污染正式选择。
  //
  // ⚠️ 这一条排在下面的 --data-dir【之前】——也就是说 --hidden / --once / --probe
  //    会把 --data-dir 盖掉。想拿【真实库】做只读检查时不能带测试模式，否则读到的是
  //    os.tmpdir 下那个 probe 目录，而它的内容很可能是上一次 --seed 灌进去的假数据
  //    （有角色、有消息、看起来完全正常），看着像真的。
  //    2026-12 就这么误判过两次：--hidden + --data-dir 指向真实数据目录，读出来是
  //    seed 的「沈青梧 10 条」，差点当成用户的库去下结论。识别方法是看
  //    window.mxjBridge.app.info() 的 dataDir ——它才是这次真正用的那个目录。
  // ⚠️ 0.0.10-37：--debug-port 也必须走这一条。
  //    CDP 端口等于把整个应用交出去（Runtime.evaluate 能读全部聊天记录、发消息、删角色），
  //    而它以前【不算测试模式】：只传 --debug-port 时 MODE 还是 default，于是拿真实库跑。
  //    证据就在用户的数据目录里：Documents\梦弦居\数据\DevToolsActivePort 写着 9222，
  //    日期 2026-12-07 22:14 —— 那次就是端口开在真实数据上。
  //    现在：带了 --debug-port 又没显式给 --data-dir，一律进临时目录。
  //    ⚠️ 注意顺序：这条仍然排在 --data-dir 之前，所以带了 --data-dir 的照旧用那一个
  //       （截图脚本就是这么用的：--debug-port + --data-dir=真实库副本）。
  //       不能简单地写成 DEBUG_PORT 就 IS_TEST —— 那会让 --data-dir 失效，
  //       读到的变成 tmp 里 seed 的假数据（下面那段注释记的就是这个坑）。
  if (IS_TEST || (DEBUG_PORT && !dataDirArg())) {
    const dir = path.join(os.tmpdir(), 'mengxianju-desktop-probe')
    try { fs.mkdirSync(dir, { recursive: true }) } catch {}
    if (DEBUG_PORT && !IS_TEST) log('[safe] 带了 --debug-port 但没给 --data-dir → 强制临时目录，不碰真实库')
    return { dir, fallback: null, source: 'headless' }
  }

  // 显式指定（--data-dir / MXJ_DATA_DIR）：尊重，不回落。便携版将来用同一个开关。
  const forced = dataDirArg()
  if (forced) {
    const dir = path.resolve(forced)
    if (!isWritable(dir)) {
      log('[error] 指定的数据目录不可用：' + dir)
      // 静默跳过会得到一个「能开但数据层坏」的应用（renderer 抛 DOMException），
      // 比直接退出更糟。这里明确失败。
      if (!HEADLESS) {
        dialog.showErrorBox(
          '数据目录不可用',
          '写不进这个目录：\n' + dir + '\n\n换一个可写的目录，或去掉 --data-dir / MXJ_DATA_DIR。'
        )
      }
      app.exit(1)
      return { dir, fallback: null, source: 'arg', unusable: true }
    }
    // 便携版：把这次指定的位置记成长期选择。
    // 不加这个开关，用户双击 exe（而不是快捷方式）时参数就丢了，会掉回文档目录 —— 等于换库。
    if (process.argv.includes('--data-dir-persist') || process.env.MXJ_DATA_DIR_PERSIST === '1') {
      writeDataPref(dir)
      log('[data] 已记为长期数据目录：' + dir)
    }
    return { dir, fallback: null, source: 'arg' }
  }

  // 已记住：直接用，**不重新探测**，也**不偷偷换库**。
  // 打不开就停下来 —— 但必须给出路，否则用户的下一步一定是「重装试试」，
  // 而重装会清掉 %APPDATA% 里的 data-dir.json，那才是真的找不回来。
  const saved = readDataPref()
  if (saved) {
    const why = checkSavedDir(saved)
    if (why) {
      log('[fatal] 已记住的数据目录不可用（' + why + '）：' + saved)
      if (!HEADLESS) {
        dialog.showErrorBox(
          '数据目录打不开',
          '原来的数据目录：\n' + saved + '\n\n' +
          '原因：' + why + '\n\n' +
          '常见是这三种：OneDrive 等云盘正在同步 / 目录权限被改 / 盘符（移动硬盘）没接上。\n\n' +
          '修好它再打开这个应用，数据会原样回来。\n' +
          '⚠️ 不要删除这个目录，也不要重装 —— 重装会清掉记录这个位置的配置。'
        )
      }
      app.exit(1)
      return { dir: saved, fallback: null, source: 'pref', unusable: true }
    }
    return { dir: saved, fallback: null, source: 'pref' }
  }

  // 首次：探测文档目录，结果写进 pref，之后就不再改
  const wanted = path.join(app.getPath('documents'), '梦弦居', '数据')
  if (isWritable(wanted)) {
    writeDataPref(wanted)
    return { dir: wanted, fallback: null, source: 'first' }
  }
  const fallback = path.join(app.getPath('userData'), '数据')
  try { fs.mkdirSync(fallback, { recursive: true }) } catch {}
  writeDataPref(fallback)
  log('[warn] 文档目录不可用，首次落点改为 ' + fallback)
  return { dir: fallback, fallback, source: 'first-fallback' }
}

const picked = pickDataDir()
const DATA_DIR = picked.dir
app.setPath('sessionData', DATA_DIR)

// 哨兵：sessionData 掉回默认值 = 上面那行没生效（改代码时被吃掉、或 API 行为变了）。
// 这种错最要命的地方是「应用照常能跑」，所以必须显式停。
if (!HEADLESS && !picked.unusable && app.getPath('sessionData') === app.getPath('userData')) {
  log('[fatal] sessionData 没生效，仍是 userData')
  dialog.showErrorBox('数据落点异常', '数据目录设置没有生效，为避免写进错误的位置，应用已停止。\n\n请看 main.log。')
  app.exit(1)
}

// 哨兵二：测试模式的落点必须在临时目录里。
// 上面那条只防「掉回默认」（sessionData === userData），防不住「掉进正式目录」——
// 两种都危险，各防一条。--hidden 那次掉进了正式数据目录，就是这套断言漏掉的。
// 而且 pickDataDir 还能往 %APPDATA% 的 data-dir.json 写「记住的选择」：
// 测试模式有能力改正式配置，这本身不该被允许。
if (IS_TEST) {
  const sd = app.getPath('sessionData')
  if (!sd.startsWith(os.tmpdir())) {
    log('[fatal] 测试模式（' + MODE + '）的 sessionData 不在临时目录：' + sd)
    dialog.showErrorBox('测试模式必须在临时目录', MODE + ' 模式的落点：\n' + sd + '\n\n不是临时目录，已停止，避免污染正式数据。')
    app.exit(1)
  }
  log('[safe] 测试模式 ' + MODE + ' → ' + sd)
}

// --fresh：启动前清空临时数据目录。
// 为什么需要它：判据的数字对不上时，第一步都得先排除「是不是上次的残留」——
//   F6 那次 kv 13→15 是草稿键、I7 被上一次的 finally 恢复成 20、
//   J 段的 before:32 是历史孤立分支。这个动作每次都要做一次，纯浪费。
//
// ⚠️ 硬约束：只能删 os.tmpdir() 下的目录。
// 一个能删数据目录的参数，哪天判断条件写错，就是用户聊天记录的一次性消失 ——
// 和「测试模式必须在临时目录」是同一条理由。
if (process.argv.includes('--fresh')) {
  const sd = app.getPath('sessionData')
  if (!sd.startsWith(os.tmpdir())) {
    log('[fatal] --fresh 拒绝：落点不在临时目录 ' + sd)
    dialog.showErrorBox('--fresh 只能用于临时目录', '落点：\n' + sd + '\n\n不在临时目录，已停止。')
    process.exit(1)
  }
  try {
    fs.rmSync(sd, { recursive: true, force: true })
    log('[fresh] 已清空 ' + sd)
  } catch (e) {
    log('[fresh] 清理失败：' + e.message)
  }
}

// 单实例锁：两个进程同时写同一个 LevelDB 会锁冲突 / 数据损坏
// ⚠️ 测试模式的窗口状态必须落到临时目录。
// 原来固定用 userData，于是每次测试都会读走并写回【正式版】的窗口尺寸和最大化标记：
// --size=1280x900 被上次的 maximized:true 覆盖，量出来的窗口是全屏宽，
// 而正式版下次启动又继承了测试时随手拖出来的尺寸。两头都不是用户干的。
const STATE_FILE = IS_TEST
  ? path.join(os.tmpdir(), 'mengxianju-desktop-window-state.json')
  : path.join(app.getPath('userData'), 'window-state.json')
let mainWin = null

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWin) return
    if (mainWin.isMinimized()) mainWin.restore()
    mainWin.show()
    mainWin.focus()
  })

  // --- ready 之后 ---------------------------------------------------------
  app.whenReady().then(async () => {
    // 只给明文 http 补 CORS 头 —— 要救的只有「自建本地服务白名单里没有 app://mxj」这一种场景。
    // 官方 API（DeepSeek / OpenAI / OpenRouter）本来就回正确的 ACAO，不补。
    //
    // ⚠️ 这个 ['*'] 和 CSP 的 frame-src 'none' 是一对：哪天要嵌任何外部内容
    //    （Markdown 外链预览 / 图床直链 / 内嵌网页），两条必须同时重新评估。
    session.defaultSession.webRequest.onHeadersReceived(
      { urls: ['http://*/*'] },
      (details, cb) => cb({
        responseHeaders: {
          ...details.responseHeaders,
          'access-control-allow-origin': ['*'],
          'access-control-allow-methods': ['GET, POST, OPTIONS'],
          // allow-headers 不支持通配，必须逐项列。各家 SDK 还会带 x-stainless-* 之类。
          'access-control-allow-headers': ['authorization, content-type, x-api-key, x-stainless-lang, x-stainless-arch']
        }
      })
    )

    protocol.handle('app', async (req) => {
      const url = new URL(req.url)
      let rel = decodeURIComponent(url.pathname)
      // app://mxj/ 要映射到 index.html，否则 net.fetch 拿到的是目录
      if (rel === '/' || rel === '') rel = '/index.html'

      // ① 桌面自己的模块：只认这一个固定文件名，不做目录遍历。
      //    拼 ROOT 之前就要拦下来，否则会被下面的前缀校验当越界挡掉。
      const viewName = rel.startsWith('/js/') ? rel.slice(4) : null
      if (!PROBE && viewName && VIEW_FILES.indexOf(viewName) >= 0) {
        try {
          const code = fs.readFileSync(path.join(VIEW_DIR, viewName))
          return new Response(code, {
            status: 200,
            headers: {
              'Content-Type': 'application/javascript; charset=utf-8',
              'Content-Security-Policy': CSP,
              // 这两个响应本来就是每次现读磁盘的（下面 index.html 还要现改写），
              // 缓存它们没有任何意义，只会让「改完代码 reload 没反应」——
              // 症状是改了 renderer 却看到旧行为，很容易怀疑到自己写的逻辑上。
              'Cache-Control': 'no-store'
            }
          })
        } catch (e) {
          log('[view] 读不到 ' + path.join(VIEW_DIR, viewName) + '：' + e.message)
          // 回 404 而不是 500：页面照常跑，只是那一块不出现
          return new Response('// ' + viewName + ' missing', {
            status: 404,
            headers: { 'Content-Type': 'application/javascript; charset=utf-8' }
          })
        }
      }

      const filePath = path.normalize(path.join(ROOT, rel))
      // 前缀匹配必须带分隔符，否则 C:\...\www-evil 也能过
      if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
        return new Response('forbidden', { status: 403 })
      }
      // ② index.html：服务端改写，把 desktop-view.js 挂上去。
      //    不用 executeJavaScript —— 那是主进程单次执行，reload 就没了，
      //    只适合做测试探针；这里是页面自带的，reload / 重进角色都还在。
      if (!PROBE && rel === '/index.html') {
        try {
          const html = injectViewScript(injectDesktopFlag(fs.readFileSync(filePath, 'utf8')))
          return new Response(html, {
            status: 200,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Content-Security-Policy': CSP,
              'Cache-Control': 'no-store'
            }
          })
        } catch (e) { log('[view] 改写 index.html 失败：' + e.message) }
      }

      const res = await net.fetch(pathToFileURL(filePath).toString())
      const headers = new Headers(res.headers)
      headers.set('Content-Security-Policy', CSP)
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
    })

    // 去掉 Electron 默认菜单栏（File / Edit / View / Window）。
    // 那行东西是「这是个网页套壳」最明显的标志 —— 它跟梦弦居的功能一点关系都没有，
    // 只是 Chromium 自带的。桌面端该有自己的菜单（如果将来需要），不该是这个。
    Menu.setApplicationMenu(null)

    log('[probe] mode        =', MODE)
    log('[probe] userData    =', app.getPath('userData'))
    log('[probe] sessionData =', app.getPath('sessionData'))
    log('[probe] root        =', ROOT)
    if (DEBUG_PORT) {
      log('[debug] ⚠️ CDP 已开：127.0.0.1:' + DEBUG_PORT + ' —— agent 入口，可执行任意 JS')
      log('[debug] http://127.0.0.1:' + DEBUG_PORT + '/json')
    }

    const win = new BrowserWindow({
      show: false,
      // 顶上那条白：Windows 原生标题栏，Electron 默认画的，应用的深色主题管不到它。
      // titleBarStyle:'hidden' + titleBarOverlay 打开 Window Controls Overlay：
      // 最小化/最大化/关闭仍然【由系统画】（不自己实现、也不用维护一套按钮），
      // 只是把底色和符号色换成深色。
      // ⚠️ 只写 titleBarStyle:'hidden' 而不写 overlay，那三个按钮会直接消失。
      // 顶栏高度必须和 desktop.css 里的 --mxj-titlebar 一致（36px），
      // 否则内容会被系统按钮压住，或者白留一条空。
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#12121a', symbolColor: '#e6e6ee', height: 36 },
      // 默认尺寸要放得下三栏（desktop.css 的断点是 900px 的 innerWidth，
      // 窗口宽还要减掉约 14px 边框）。1000x700 是手机布局时代的默认值，
      // 桌面端第一次启动如果用它，用户看到的是单列。
      width: 1280,
      height: 860,
      ...(HEADLESS ? headlessSize() : restoreBounds()),
      webPreferences: {
        contextIsolation: true,
        // 渲染进程 ↔ 主进程唯一通道。HTTP 的开关/端口/key 必须走它 ——
        // 主进程读不到 localStorage（那是渲染进程存储）。
        preload: path.join(__dirname, 'preload.js')
      }
    })
    mainWin = win

    // ── 本地 HTTP 接口（agent 入口，带 key）─────────────────
    // 必须在这里初始化：自动启动要挂 did-finish-load，那需要窗口已经存在。
    // 为什么不用 localStorage 存开关：主进程读不到它。而 server 跑在主进程，
    // 启动时就必须知道「开没开 / 哪个端口 / 什么 key」。
    // 配置落在 %APPDATA%mengxianju-desktophttp.json —— 同时是 agent 的发现入口。
    initHttp()

    win.webContents.on('console-message', (event) => {
      // level 记进去：将来 renderer 报错时，日志里能分出 console.log 和 console.error
      log('[renderer:' + (event && event.level != null ? event.level : '?') + ']', event.message)
    })
    win.webContents.on('render-process-gone', (_e, d) => log('[gone] ' + JSON.stringify(d)))
    win.webContents.on('unresponsive', () => log('[unresponsive]'))
    win.on('closed', () => { mainWin = null; log('[win-closed]') })
    app.on('before-quit', () => {
    log('[before-quit]')
    // 保留 enabled（下次启动还想起），只把 running 置 false
    if (httpInfo) {
      try { writeHttpConf(Object.assign({}, httpInfo, { running: false })) } catch (e) {}
    }
    if (httpServer) { try { httpServer.close() } catch (e) {} }
  })
    app.on('will-quit', () => log('[will-quit]'))
    win.webContents.on('did-fail-load', (_e, code, desc, url) => {
      log('[fail] ' + code + ' ' + desc + ' ' + url)
    })

    // 正式模式才显示窗口（--show 是测试期的例外）
    if (!HEADLESS || SHOW) {
      win.once('ready-to-show', () => {
        // 测试模式用 headlessSize() 定尺寸，不能再被「上次最大化了」覆盖 ——
        // 否则 --size=1280x900 静默失效，量出来的是全屏宽度，判据全按错的窗口算。
        if (!HEADLESS && restoreState() && restoreState().maximized) win.maximize()
        win.show()
        log('[win] shown at ' + JSON.stringify(win.getBounds()))
        if (picked.fallback) {
          // 放 setTimeout 0：模态框会在 show() 里卡住首帧
          setTimeout(() => dialog.showMessageBox(win, {
            type: 'warning',
            title: '数据目录',
            message: '「文档\梦弦居\数据」不可写，数据已改存到：',
            detail: picked.fallback + '\n\n原因附近的日志在 main.log。把文档目录的权限或云盘同步关掉后，重开即可回到原位置。',
            buttons: ['知道了']
          }), 0)
        }
      })
      win.on('close', () => saveWindowState(win))
    }

    try {
      log('[stage] before loadURL')
      await win.loadURL('app://mxj/index.html')
      log('[probe] loadURL ok')
    } catch (e) {
      log('[probe] loadURL FAIL ' + (e && e.message))
    }

    await injectDesktopCss(win)
    // 挂在这个事件上而不是只在 loadURL 后调一次：页面 reload 会把注入的样式清掉，
    // 而 www 里有两条真实的 reload 路径（恢复备份 / 清空数据）。
    win.webContents.on('did-finish-load', () => { injectDesktopCss(win) })

  if (!HEADLESS) return   // 正式模式：交给窗口，用户关窗才退

    if (process.argv.includes('--seed')) {
      try {
        const ret = await win.webContents.executeJavaScript(`
          (async () => {
            const db = await import('/js/db.js')
            const id = 'seed-char-1'
            await db.chars.put({
              id, name: '沈青梧', greeting: '第一句话。',
              persona: '一个用来量布局的测试角色，设定随便写。',
              desc: '', avatar: '', createdAt: Date.now()
            })
            // 姿态样本：seed 环境没有 API key，runPose 一次都不会跑
            // （app.js:8690 是 S.poseCard !== false && !!S.apiKey）。
            // 所以五槽内容必须由 seed 自己写进 kv —— 这不是权宜之计：
            // runPose 是运行时生产数据，seed 是测试期造数据，两条路本来就不该混。
            // 格式同 posecard.js:197 的 normalizePose：'标签：值' + 全角竖线。
            try {
              await db.kv.set('pose:' + id, {
                text: '在哪：客厅的沙发｜姿势：蜷着看手机｜手里：手机｜身上：灰色睡裙｜身边：一条毯子',
                at: Date.now() - 3 * 60 * 1000
              })
            } catch (e) {}
            const SEEDS = ${JSON.stringify(loadSeedMsgs())}
            let prev = ''
            for (let i = 0; i < SEEDS.length; i++) {
              const mid = 'seed-m' + i
              await db.msgs.add({
                id: mid, charId: id,
                role: SEEDS[i].role,
                content: SEEDS[i].text,
                ts: Date.now() + i, parentId: prev
              })
              prev = mid
            }
            await db.chars.put({
              id: 'seed-char-2', name: '另一个角色', greeting: '第二个人。',
              persona: '用来验证控制桥的第二个角色。',
              desc: '', avatar: '', createdAt: Date.now() + 1
            })
            // 3 槽样本（判据 C2）：刻意缺【中间】的姿势、身上两槽，不是缺末尾。
            // 按下标对齐的实现（slots[2] 当「手里」）会让「手里」的值落到「姿势」行上，
            // 整体错位；按 text 顺序渲染则不会。缺末尾两槽抓不到这个错误。
            // at 设 2 小时前，顺带验 C5 的「N 小时前」档 —— 一个样本两个用途。
            try {
              await db.kv.set('pose:seed-char-2', {
                text: '在哪：厨房的操作台前｜手里：一把木勺｜身边：灶上咕嘟着的汤',
                at: Date.now() - 2 * 3600 * 1000
              })
            } catch (e) {}
            await db.msgs.add({ id: 'seed-c2-m0', charId: 'seed-char-2', role: 'assistant', content: '我是另一个角色，如果你能看到这句，说明切换成功了。', ts: Date.now(), parentId: '' })
            // 6 个汉字的名字：3 字的「沈青梧」测不出 D2 的上限，
            // 和 C6 那次 18 字一样，测不到边界等于没测。
            await db.chars.put({
              id: 'seed-char-3', name: '林深时见鹿鸣声', greeting: '第三个人。',
              persona: '用来测左栏长名字的角色。',
              desc: '', avatar: '', createdAt: Date.now() + 2
            })
            await db.msgs.add({ id: 'seed-c3-m0', charId: 'seed-char-3', role: 'assistant', content: '名字六个字。', ts: Date.now(), parentId: '' })
            try { await db.kv.set('branch:seed-char-3', 'seed-c3-m0') } catch (e) {}
            // branch: 键必须钉到最后一条。
            // pickLeaf 优先用 kv 里存的 leaf（分支功能的正常语义：用户切到旧分支后
            // 后面的不该显示）。但 seed 跑第二次时上一轮的 leaf 还在，若那条 id
            // 这轮仍然存在，activePath 就从它回溯 —— 库里 10 条、屏幕 8 条。
            try { await db.kv.set('branch:' + id, 'seed-m' + (SEEDS.length - 1)) } catch (e) {}
            try { await db.kv.set('branch:seed-char-2', 'seed-c2-m0') } catch (e) {}
            return 'seeded'
          })()
        `)
        log('[seed] ' + ret)
        await win.webContents.reload()
        await new Promise((r2) => setTimeout(r2, 1500))
        await injectDesktopCss(win)   // reload 会把注入的样式清掉
        await new Promise((r2) => setTimeout(r2, 1200))
        const clk = await win.webContents.executeJavaScript(`
          (() => {
            const cards = document.querySelectorAll('#char-list .char-card')
            if (cards[0]) cards[0].click()
            return 'cards=' + cards.length
          })()
        `)
        log('[seed] ' + clk)
        await new Promise((r2) => setTimeout(r2, 2500))
      } catch (e) { log('[seed] FAIL ' + ((e && e.message) || e)) }

      // 诊断：seed 写 10 条，DOM 只渲染 8 条。分清是「库里就少」还是「渲染侧过滤」
      try {
        const diag = await win.webContents.executeJavaScript(`
          (async () => {
            const db = await import('/js/db.js')
            const br = await import('/js/branch.js')
            const all = await db.msgs.list('seed-char-1', 0, true)
            let leaf = '(skip)'
            try { leaf = await db.kv.get('branch:seed-char-1', '(none)') } catch (e) { leaf = 'ERR ' + e.message }
            let pathIds = []
            try { pathIds = (await br.activePath('seed-char-1', all)).map(function (m) { return m.id }) } catch (e) { pathIds = ['ERR ' + e.message] }
            return JSON.stringify({
              dbCount: all.length,
              domCount: document.querySelectorAll('#messages .msg').length,
              leaf, pathIds,
              domKids: Array.from(document.querySelectorAll('#messages > *')).map(function (c) {
                return c.tagName + '.' + (typeof c.className === 'string' ? c.className : '?') + ':' + (c.textContent || '').length
              }),
              rows: all.map(function (m) {
                return [m.id, m.role, (m.content || '').length, m.ts, !!m.archived, String(m.parentId || '')]
              })
            })
          })()
        `)
        log('[diag] ' + diag)
      } catch (e) { log('[diag] FAIL ' + ((e && e.message) || e)) }

      // 判据 B：控制桥 —— 点隐藏的 #view-chars 里的角色卡，中栏会不会跟着切
      try {
        // #chat-name 才是写名字的那个（app.js:2129 写内容、:2051 写空态）。
        // 之前用的 #chat-title 是凭印象写的，虽然靠父容器 textContent 侥幸有值。
        const q = `(function(){var e=document.getElementById('chat-name');return e?e.textContent.trim().replace(/\s+/g,' '):'(none)'})()`
        const railQ = `(() => {
          var rows = [].slice.call(document.querySelectorAll('#mxj-pose .mxj-row')).map(function (r) {
            return r.querySelector('.mxj-k').textContent + '=' + r.querySelector('.mxj-v').textContent
          })
          var e = document.querySelector('#mxj-pose .mxj-empty')
          var f = document.querySelector('#mxj-pose .mxj-foot')
          return JSON.stringify({ rows: rows, empty: e ? e.textContent : null, foot: f ? f.textContent : null })
        })()`
        const before = await win.webContents.executeJavaScript(q)
        const railBefore = JSON.parse(await win.webContents.executeJavaScript(railQ))

        // C3 走完整链路：点角色卡 → app.js:2110 写 lastCharId → 右栏轮询读到。
        // 直接改 kv 不行 —— app.js 只在启动时读一次，那样右栏变了、中栏不变，看着像 bug。
        const t0 = Date.now()
        const clk = await win.webContents.executeJavaScript(`(function(){var c=document.querySelector("[data-id='seed-char-2']");if(!c)return 'no-card';c.click();return 'clicked'})()`)
        let railAfter = null, lag = null
        for (let i = 0; i < 20; i++) {
          await new Promise((r2) => setTimeout(r2, 100))
          const o = JSON.parse(await win.webContents.executeJavaScript(railQ))
          if (o.rows.length === 3) { railAfter = o; lag = Date.now() - t0; break }
        }
        const left = 1800 - (Date.now() - t0)
        if (left > 0) await new Promise((r2) => setTimeout(r2, left))
        const after = await win.webContents.executeJavaScript(q)
        log('[bridge] before=' + before + ' | ' + clk + ' | after=' + after)
        log('[bridge] ' + (before !== after ? 'PASS 切换生效' : 'FAIL 没有切换'))
        log('[c3] before=' + JSON.stringify(railBefore) + ' | lag=' + (lag === null ? 'TIMEOUT' : lag + 'ms') + ' | after=' + JSON.stringify(railAfter))
        log('[c3] ' + (lag !== null && lag <= 1000 ? 'PASS 跟随 ≤1s' : 'FAIL lag=' + lag))
      } catch (e) { log('[bridge] FAIL ' + ((e && e.message) || e)) }

      // bridge 把视图切到了 seed-char-2（只有 1 条短消息），量布局前必须切回长消息角色，
      // 否则量到的是那条短消息。上一轮「只有 1 条 msg」就是这么来的。
      try {
        const back = await win.webContents.executeJavaScript(`(function(){var c=document.querySelector("[data-id='seed-char-1']");if(!c)return 'no-card';c.click();return 'clicked'})()`)
        await new Promise((r2) => setTimeout(r2, 1800))
        log('[bridge] 切回 seed-char-1: ' + back)
      } catch (e) { log('[bridge] 切回 FAIL ' + ((e && e.message) || e)) }
    }

    // 判据 C1/C2/C4：右栏纯渲染，不依赖轮询（轮询是 C3 起的事）
    if (!PROBE) {
      try {
        const pose = await win.webContents.executeJavaScript(`
          (async () => {
            const P = window.__mxjPose
            if (!P) return JSON.stringify({ error: 'window.__mxjPose 不存在' })
            const rail = document.getElementById(P.RAIL_ID)
            const rr = rail ? rail.getBoundingClientRect() : null
            const read = () => [...document.querySelectorAll('#' + P.RAIL_ID + ' .mxj-row')].map(function (r) {
              return { k: r.querySelector('.mxj-k').textContent, v: r.querySelector('.mxj-v').textContent }
            })
            const foot = () => { const f = document.querySelector('#' + P.RAIL_ID + ' .mxj-foot'); return f ? f.textContent : null }
            const empty = () => { const e = document.querySelector('#' + P.RAIL_ID + ' .mxj-empty'); return e ? e.textContent : null }
            const out = { rail: rr ? { x: Math.round(rr.x), w: Math.round(rr.width), h: Math.round(rr.height) } : null }
            await P.renderFor('seed-char-1')
            out.c1 = { rows: read(), foot: foot(), empty: empty() }
            await P.renderFor('seed-char-2')
            out.c2 = { rows: read(), foot: foot(), empty: empty() }
            await P.renderFor(null)
            out.c4 = { rows: read(), foot: foot(), empty: empty() }

            // C5：fmtAgo 分档边界。用生产 render 直接喂 at —— 不是测试复制品，
            // 所以测出来的结论才算数。必须用【有内容】的 slots：
            // 空态那条分支会把 foot 清成空串，测不到时间。
            const now = Date.now()
            const cases = [
              ['now', now, '刚刚'],
              ['-59s', now - 59000, '刚刚'],
              ['-60s', now - 60000, '1 分钟前'],
              ['-3599s', now - 3599000, '59 分钟前'],
              ['-3600s', now - 3600000, '1 小时前'],
              ['-86399s', now - 86399000, '23 小时前'],
              ['-86400s', now - 86400000, '1 天前'],
              ['+120s', now + 120000, '刚刚'],       // 手机/PC 时钟差一上线就会遇到
              ['undefined', undefined, ''],           // 旧备份没 at，不能显示 NaN 天前
              ['null', null, '']
            ]
            out.c5 = cases.map(function (c) {
              P.render([['在哪', '测试']], c[1])
              const got = foot()
              return [c[0], c[2], got, got === c[2]]
            })
            out.c5pass = out.c5.every(function (r) { return r[3] })

            // C6：24 字上限的值要完整显示。断言的不是滚动宽度而是
            // 「值没被截成半句」—— 换省略号截断的话至少 title 得能看到全文。
            // ⚠️ posecard.js:40 那个例子只有 18 字，320px 下（可用 288 / 15.5 ≈ 18.6 字）
            //    刚好一行，测不到换行。真正的上限是 24 字，必须测满。
            const railEl = document.getElementById(P.RAIL_ID)
            const probe = (v) => {
              P.render([['身边', v]], now)
              const el = document.querySelector('#' + P.RAIL_ID + ' .mxj-v')
              const rect = el ? el.getBoundingClientRect() : null
              const lh = el ? parseFloat(getComputedStyle(el).lineHeight) : 0
              return {
                chars: v.length,
                got: el ? el.textContent : null,
                complete: !!el && el.textContent === v,
                vH: rect ? Math.round(rect.height) : null,
                lineH: +lh.toFixed(2),
                vLines: rect && lh ? Math.round(rect.height / lh) : null
              }
            }
            out.c6 = {
              at18: probe('门口台阶上搁着咲夜送来的两叠换洗衣裳'),          // posecard.js:40 的例子
              at24: probe('门口台阶上搁着咲夜送来的两叠换洗衣裳和一个小包裹'), // 24 字上限
              scrollW: railEl.scrollWidth,
              clientW: railEl.clientWidth,
              noHOverflow: railEl.scrollWidth <= railEl.clientWidth
            }
            return JSON.stringify(out)
          })()
        `)
        log('[pose] ' + pose)
      } catch (e) { log('[pose] FAIL ' + ((e && e.message) || e)) }
      // 判据 C8：可见性 —— 隐藏时停轮询、恢复时立刻读到最新值
      // 用真实事件（伪装 document.hidden + dispatch visibilitychange）而不是调 tick()：
      // tick() 只验函数体，验不出「addEventListener 绑错大小写 / 绑到 window / 读的是
      // visibilityState 而实现读 hidden」——而这些正是 C8 最可能的失败模式。
      try {
        const c8 = await win.webContents.executeJavaScript(`
          (async () => {
            const db = await import('/js/db.js')
            const P = window.__mxjPose
            const rail = document.getElementById(P.RAIL_ID)
            const rowsNow = () => [].slice.call(rail.querySelectorAll('.mxj-row')).map(function (r) {
              return r.querySelector('.mxj-k').textContent + '=' + r.querySelector('.mxj-v').textContent
            })
            const setHidden = (v) => {
              Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return v } })
              Object.defineProperty(document, 'visibilityState', { configurable: true, get: function () { return v ? 'hidden' : 'visible' } })
              document.dispatchEvent(new Event('visibilitychange'))
            }
            // 计数：hook kv.get。desktop-view.js import 的是同一个 kv 对象，
            // ESM named export 是 live binding，改方法会影响到它的调用点。
            let n = 0
            const origGet = db.kv.get
            db.kv.get = function (k, d) { n++; return origGet.call(db.kv, k, d) }
            const sleep = (ms) => new Promise(function (r) { setTimeout(r, ms) })

            const out = {}
            out.start = rowsNow()
            await sleep(600)
            const n0 = n
            await sleep(1200)
            out.pollingAlive = n > n0          // 正常时应每 500ms 读两次（cid + pose）

            // ---- 隐藏 ----
            setHidden(true)
            await sleep(50)
            const n1 = n
            // 隐藏期间改库：恢复后必须读到这个【新值】，不是缓存里的旧值
            await db.kv.set('pose:seed-char-1', { text: '在哪：书房｜姿势：站着｜手里：一本书', at: Date.now() })
            await sleep(2000)
            out.readsWhileHidden = n - n1      // 期望 0
            out.rowsWhileHidden = rowsNow()

            // ---- 恢复 ----
            const t0 = performance.now()
            setHidden(false)
            let firstRead = null
            for (let i = 0; i < 50; i++) {
              await sleep(5)
              if (n > n1) { firstRead = performance.now() - t0; break }
            }
            out.restoreMs = firstRead === null ? 'TIMEOUT' : Math.round(firstRead)
            await sleep(80)
            out.rowsAfterRestore = rowsNow()

            // 复原
            db.kv.get = origGet
            delete document.hidden
            delete document.visibilityState
            await db.kv.set('pose:seed-char-1', { text: '在哪：客厅的沙发｜姿势：蜷着看手机｜手里：手机｜身上：灰色睡裙｜身边：一条毯子', at: Date.now() - 3 * 60 * 1000 })
            return JSON.stringify(out)
          })()
        `)
        log('[c8] ' + c8)
      } catch (e) { log('[c8] FAIL ' + ((e && e.message) || e)) }

      try { await win.webContents.executeJavaScript("(async()=>{const c=await (await import('/js/db.js')).kv.get('lastCharId',null);if(window.__mxjPose)await window.__mxjPose.renderFor(c)})()") } catch (e) {}
    }

    if (!PROBE) {
      log('[stage] waiting 2500ms')
      await new Promise((r) => setTimeout(r, 2500))
      try {
        const info = await win.webContents.executeJavaScript(`
          (async () => {
            const o = {
              origin: location.origin,
              nodes: document.querySelectorAll('*').length,
              bodyLen: document.body.innerHTML.length,
              mods: [...document.querySelectorAll('script[type=module]')].map(s => s.src),
              imgs: document.images.length
            }
            try {
              const r = await fetch(location.href)
              o.csp = r.headers.get('content-security-policy') || '(空)'
            } catch (e) { o.csp = 'ERR ' + e.message }
            try { eval('1'); o.evalBlocked = false } catch (e) { o.evalBlocked = true }
            // 必须用「非简单请求」测：GET 不发预检，会得到假绿。
            // 带上 Authorization + JSON body 才会走 OPTIONS 预检。
            try {
              const r = await fetch('http://127.0.0.1:11434/v1/chat/completions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer test' },
                body: JSON.stringify({ model: 'x', messages: [] })
              })
              o.httpProbe = 'status ' + r.status
            } catch (e) { o.httpProbe = 'rejected: ' + e.message }
            return JSON.stringify(o)
          })()
        `)
        log('[www] ' + info)

        // 判据 C9：窄窗口回到手机布局时，右栏必须自己消失、无横向滚动
        try {
          const c9 = await win.webContents.executeJavaScript(`
            (() => {
              const rail = document.getElementById('mxj-pose')
              const rr = rail ? rail.getBoundingClientRect() : null
              const chat = document.getElementById('view-chat')
              const cr = chat ? chat.getBoundingClientRect() : null
              const doc = document.documentElement
              return JSON.stringify({
                win: [innerWidth, innerHeight],
                railDisplay: rail ? getComputedStyle(rail).display : null,
                railVisible: !!rr && rr.width > 0 && rr.height > 0,
                railRect: rr ? { x: Math.round(rr.x), w: Math.round(rr.width) } : null,
                chatRect: cr ? { x: Math.round(cr.x), w: Math.round(cr.width) } : null,
                hScroll: doc.scrollWidth > innerWidth,
                scrollW: doc.scrollWidth, innerW: innerWidth
              })
            })()
          `)
          log('[c9] ' + c9)
        } catch (e) { log('[c9] FAIL ' + ((e && e.message) || e)) }

        // 发现性：右键提示（localStorage 只出现一次）
        try {
          const hint = await win.webContents.executeJavaScript(`
            (async () => {
              const sleep = (ms) => new Promise(function (r) { setTimeout(r, ms) })
              const P = window.__mxjPose
              const out = {}
              // 前提：app://mxj 是 standard scheme，localStorage 应该可用
              out.localStorageOK = (function () {
                try {
                  localStorage.setItem('__probe__', '1')
                  const v = localStorage.getItem('__probe__')
                  localStorage.removeItem('__probe__')
                  return v === '1'
                } catch (e) { return 'ERR ' + ((e && e.message) || e) }
              })()
              out.keyAtLoad = localStorage.getItem('hint:rightclick')
              out.elAtLoad = !!document.getElementById('mxj-hint')
              // 有键 -> 不显示
              localStorage.setItem('hint:rightclick', '1')
              Array.prototype.forEach.call(document.querySelectorAll('#mxj-hint'), function (e) { e.remove() })
              const shown1 = P.maybeHint()
              await sleep(50)
              out.withKey = { returned: shown1, el: !!document.getElementById('mxj-hint') }
              // 没键 -> 显示，并落键
              localStorage.removeItem('hint:rightclick')
              const shown2 = P.maybeHint()
              await sleep(50)
              const el = document.getElementById('mxj-hint')
              out.withoutKey = {
                returned: shown2, el: !!el,
                text: el ? el.textContent : null,
                key: localStorage.getItem('hint:rightclick'),
                rect: el ? { w: Math.round(el.getBoundingClientRect().width), bottom: Math.round(el.getBoundingClientRect().bottom) } : null
              }
              return JSON.stringify(out)
            })()
          `)
          log('[hint] ' + hint)
        } catch (e) { log('[hint] FAIL ' + ((e && e.message) || e)) }

        // 判据 D：左栏 240px
        try {
          const d = await win.webContents.executeJavaScript(`
            (async () => {
              const sleep = (ms) => new Promise(function (r) { setTimeout(r, ms) })
              const out = {}
              const cards = [].slice.call(document.querySelectorAll('#char-list .char-card'))
              const cardOf = (id) => document.querySelector('#char-list .char-card[data-id="' + id + '"]')
              const trunc = (el) => el.scrollWidth > el.clientWidth + 1
              const c1 = cardOf('seed-char-1')
              const c3 = cardOf('seed-char-3')
              const b1 = c1.querySelector('.info b'), s1 = c1.querySelector('.info small')
              const b3 = c3 ? c3.querySelector('.info b') : null

              // D4：两个控件不可见且不占位
              const badge = c1.querySelector('.badge'), btn = c1.querySelector('.icon-btn')
              out.d4 = {
                badgeDisplay: getComputedStyle(badge).display,
                btnDisplay: getComputedStyle(btn).display,
                badgeW: Math.round(badge.getBoundingClientRect().width),
                btnW: Math.round(btn.getBoundingClientRect().width),
                infoW: Math.round(c1.querySelector('.info').getBoundingClientRect().width)
              }
              // D1：3 字名
              out.d1 = { name: b1.textContent, trunc: trunc(b1), w: Math.round(b1.getBoundingClientRect().width) }
              // D2：7 字名
              out.d2 = b3 ? {
                name: b3.textContent, chars: b3.textContent.length,
                trunc: trunc(b3), w: Math.round(b3.getBoundingClientRect().width),
                h: Math.round(b3.getBoundingClientRect().height),
                lines: Math.round(b3.getBoundingClientRect().height / parseFloat(getComputedStyle(b3).lineHeight))
              } : { error: '没有 seed-char-3 卡片' }
              // D3：副标题
              out.d3 = { trunc: trunc(s1), to: getComputedStyle(s1).textOverflow, ws: getComputedStyle(s1).whiteSpace }
              // D7：卡片高
              out.d7 = { h: Math.round(c1.getBoundingClientRect().height) }
              // D8：选中态
              const on = document.querySelector('#char-list .char-card.on')
              const other = cards.find(function (c) { return c !== on })
              // ⚠️ 选中态是 border-color:var(--pri)（style.css:449），不是背景色 ——
              // 只比 backgroundColor 会误判成「没有可见差异」。
              const pick = (el) => {
                if (!el) return null
                const s = getComputedStyle(el)
                return { bg: s.backgroundColor, border: s.borderTopColor, bw: s.borderTopWidth, shadow: s.boxShadow }
              }
              const a = pick(on), b = pick(other)
              out.d8 = {
                onId: on ? on.dataset.id : null,
                on: a, other: b,
                diff: a && b ? Object.keys(a).filter(function (k) { return a[k] !== b[k] }) : [],
                differs: !!(a && b && Object.keys(a).some(function (k) { return a[k] !== b[k] }))
              }
              // 地基：display:none 的 .click() 到底派不派发（整个方案靠这个）
              let hit = false
              const spy = function (e) { if (e.target === btn) hit = true }
              document.addEventListener('click', spy, true)
              btn.click()
              document.removeEventListener('click', spy, true)
              out.groundwork = { dispatched: hit }

              // D5：右键【非当前选中】的卡片，编辑的必须是那张
              const target = cards.find(function (c) { return !c.classList.contains('on') })
              if (target) {
                out.d5 = { targetId: target.dataset.id }
                target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
                await sleep(400)
                out.d5.title = (document.getElementById('edit-title') || {}).textContent || null
                out.d5.nameInField = (document.getElementById('e-name') || {}).value || null
                out.d5.editViewActive = document.getElementById('view-edit').classList.contains('active')
                const back = document.getElementById('btn-edit-back')
                if (back) back.click()
                await sleep(400)
                out.d5.closed = !document.getElementById('view-edit').classList.contains('active')
              } else out.d5 = { error: '没有非选中卡片' }
              return JSON.stringify(out)
            })()
          `)
          log('[d] ' + d)
        } catch (e) { log('[d] FAIL ' + ((e && e.message) || e)) }

        // 左栏实测（判据 D 的依据）：240px 里到底什么在挤
        try {
          const dims = await win.webContents.executeJavaScript(`
            (() => {
              const card = document.querySelector('#char-list .char-card')
              if (!card) return JSON.stringify({ error: 'no .char-card' })
              const cr = card.getBoundingClientRect()
              const cs = getComputedStyle(card)
              const list = document.getElementById('char-list')
              const ls = list ? getComputedStyle(list) : null
              const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
              const kids = [].slice.call(card.querySelectorAll('*')).filter(vis).map(function (el) {
                const r = el.getBoundingClientRect()
                const s = getComputedStyle(el)
                return {
                  tag: el.tagName.toLowerCase(),
                  cls: typeof el.className === 'string' ? el.className : '',
                  w: Math.round(r.width), h: Math.round(r.height),
                  left: Math.round(r.left - cr.left),
                  txt: (el.textContent || '').trim().slice(0, 12),
                  ws: s.whiteSpace, ov: s.overflow,
                  fs: s.fontSize, flex: s.flex
                }
              })
              // 「沈青梧」在卡片字体下的自然宽度 —— 判断截断临界用
              const probe = document.createElement('span')
              probe.textContent = '沈青梧'
              probe.style.cssText = 'position:absolute;left:-9999px;white-space:nowrap;font:inherit;font-size:' + cs.fontSize
              document.body.appendChild(probe)
              const nameW = Math.round(probe.getBoundingClientRect().width)
              probe.remove()
              return JSON.stringify({
                card: { w: Math.round(cr.width), h: Math.round(cr.height), display: cs.display, gap: cs.gap, padding: cs.padding },
                list: list ? { w: Math.round(list.getBoundingClientRect().width), padding: ls.padding } : null,
                nameNaturalW: nameW, kids: kids
              })
            })()
          `)
          log('[chardims] ' + dims)
        } catch (e) { log('[chardims] FAIL ' + ((e && e.message) || e)) }

        // 三栏布局度量（判据 1~4 的机器可测部分）
        const layout = await win.webContents.executeJavaScript(`
          (() => {
            const g = (id) => {
              const e = document.getElementById(id)
              if (!e) return null
              const r = e.getBoundingClientRect()
              return { x: Math.round(r.x), w: Math.round(r.width), h: Math.round(r.height) }
            }
            const mbox = document.getElementById('messages')
            // 判据 A 是「打开对话能不能连续读到 2 条」，所以必须从顶部算。
            // 不清零的话 app.js 渲染完会停在底部，量到的是最后几条。
            mbox.scrollTop = 0
            void mbox.offsetHeight
            const rawBoxH = Math.round(mbox.getBoundingClientRect().height)

            // A1 的前提是「两条 banner 均消失」（未配 API Key / 未备份）。
            // 直接 hide 掉，让 flex:1 的 #messages 实际长高，比算术 +92 可靠 ——
            // 两者差 16px，正是 #view-chat 自己的 padding/gap，算术推不出来。
            const hiddenBanners = []
            Array.from(document.getElementById('view-chat').children).forEach(function (c) {
              const name = ((c.id || '') + ' ' + (typeof c.className === 'string' ? c.className : '')).trim()
              if (/banner/i.test(name) && c.getBoundingClientRect().height > 0) {
                c.style.display = 'none'
                hiddenBanners.push(name)
              }
            })
            void mbox.offsetHeight
            const box = mbox.getBoundingClientRect()
            const mcs = getComputedStyle(mbox)

            // 每行字符数：逐字符取 top，数到第一行换行为止。
            // 不能用 box.width / fontSize —— 那是整栏宽度，气泡只有 76%。
            function charsOnFirstLine(el) {
              const nodes = []
              const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
              while (tw.nextNode()) if (tw.currentNode.length) nodes.push(tw.currentNode)
              if (!nodes.length) return null
              let baseTop = null, cnt = 0
              for (const n of nodes) {
                for (let i = 0; i < n.length; i++) {
                  const rr = document.createRange()
                  rr.setStart(n, i); rr.setEnd(n, i + 1)
                  const rc = rr.getBoundingClientRect()
                  if (!rc.width && !rc.height) continue
                  const top = Math.round(rc.top)
                  if (baseTop === null) { baseTop = top; cnt = 1 }
                  else if (top === baseTop) cnt++
                  else return cnt
                }
              }
              return cnt
            }

            const rows = [...mbox.querySelectorAll('.msg')].map((m) => {
              const r = m.getBoundingClientRect()
              const h = Math.round(r.height)
              const b = m.querySelector('.bub')
              const bcs = b ? getComputedStyle(b) : null
              const bubW = b ? Math.round(b.getBoundingClientRect().width) : null
              const padX = bcs ? Math.round(parseFloat(bcs.paddingLeft) + parseFloat(bcs.paddingRight)) : null
              return {
                h, full: r.top >= box.top - 1 && r.bottom <= box.bottom + 1,
                chars: (m.textContent || '').length,
                msgW: Math.round(r.width),
                bubW, bubMaxW: bcs ? bcs.maxWidth : null, padX,
                textW: bubW !== null && padX !== null ? bubW - padX : null,
                perLine: b ? charsOnFirstLine(b) : null
              }
            })
            // 中栏被谁吃掉了：顶栏 + composer 是否还有 banner 之外的东西在占高
            const hOf = (sel) => { const e = document.querySelector(sel); return e ? Math.round(e.getBoundingClientRect().height) : null }
            const topbarH = hOf('#view-chat .topbar')
            const composerH = hOf('#view-chat .composer')
            const chatCS = getComputedStyle(document.getElementById('view-chat'))
            const chatPad = { pt: chatCS.paddingTop, pb: chatCS.paddingBottom, gap: chatCS.rowGap, display: chatCS.display }
            const hOfAll = [...document.getElementById('view-chat').children].map(function (c) {
              return Math.round(c.getBoundingClientRect().height)
            })
            const sumKids = hOfAll.reduce(function (a, b) { return a + b }, 0)
            const chatH = Math.round(document.getElementById('view-chat').getBoundingClientRect().height)
            const bubLH = (function () {
              var b = document.querySelector('#messages .msg .bub')
              if (!b) return null
              var s = getComputedStyle(b)
              return { lh: s.lineHeight, fs: s.fontSize, lhNum: Math.round(b.getBoundingClientRect().height) }
            })()
            const inp = document.getElementById('input')
            const inpR = inp ? inp.getBoundingClientRect() : null
            const ics = inp ? getComputedStyle(inp) : null
            const ifs = ics ? parseFloat(ics.fontSize) : 15
            const ilh = ics ? (parseFloat(ics.lineHeight) || ifs * 1.5) : 22.5
            // height 是 border-box：必须减 padding 和 border 才是文字区，
            // 否则 42/21=2 行、85/21=4 行，两头都算错。
            const iPadY = ics ? parseFloat(ics.paddingTop) + parseFloat(ics.paddingBottom) : 20
            const iBdY = ics ? parseFloat(ics.borderTopWidth) + parseFloat(ics.borderBottomWidth) : 2
            const fs = parseFloat(getComputedStyle(document.body).fontSize) || 15
            // 用内容宽反推每行字数上限，和实测 perLine 对照
            const widest = rows.filter(x => x.bubW && x.textW)
            const tW = widest.length ? Math.max.apply(null, widest.map(x => x.textW)) : 0
            return JSON.stringify({
              win: [innerWidth, innerHeight],
              chars: g('view-chars'),
              chat: g('view-chat'),
              drawer: g('view-drawer'),
              boxW: Math.round(box.width),
              boxContentW: Math.round(box.width - parseFloat(mcs.paddingLeft) - parseFloat(mcs.paddingRight)),
              boxH: Math.round(box.height),
              boxPad: mcs.padding,
              boxPadB: mcs.paddingBottom,
              rawBoxH, hiddenBanners,
              topbarH, composerH,
              chromeH: (topbarH || 0) + (composerH || 0),
              chatH, sumKids, chatPad, bubLH,
              fontSize: fs,
              textW: tW,
              calcPerLine: tW ? Math.round(tW / fs) : null,
              inputH: inpR ? Math.round(inpR.height) : null,
              inputFont: ifs,
              inputLineH: +ilh.toFixed(1),
              inputPadY: iPadY, inputBdY: iBdY,
              inputLines: inpR ? +((inpR.height - iPadY - iBdY) / ilh).toFixed(2) : null,
              msgCount: mbox.querySelectorAll('.msg').length,
              firstChars: (function () { var a = mbox.querySelectorAll('.msg'); return a.length ? (a[0].textContent || '').slice(0, 10) : null })(),
              lastChars: (function () { var a = mbox.querySelectorAll('.msg'); return a.length ? (a[a.length - 1].textContent || '').slice(0, 10) : null })(),
              fullCount: rows.filter(x => x.full).length,
              // A1 要的是「长消息」完整可见，短消息（11 字）凑数不算
              longFullCount: rows.filter(x => x.full && x.chars >= 400).length,
              // A1 样本：最后一条是精确 500 字 8 段。滚到顶，看整条能否放进可视区。
              a1: (function () {
                const all = mbox.querySelectorAll('.msg')
                // 按开头文字定位 A1 样本（精确 500 字 8 段），别靠「最后一条」——
                // 实测 10 条 seed 只渲染 8 条，最后一条会被吞。
                const lm = Array.prototype.find.call(all, function (m) {
                  // textContent 开头有头像 emoji，不能用 === 0
                  return (m.textContent || '').indexOf('她推开门，外面的雪已经积到脚踝') >= 0
                }) || all[all.length - 1]
                if (!lm) return null
                const prev = mbox.scrollTop
                lm.scrollIntoView({ block: 'start' })
                void lm.offsetHeight
                const r = lm.getBoundingClientRect()
                const out = {
                  chars: (lm.textContent || '').length,
                  h: Math.round(r.height),
                  boxH: Math.round(box.height),
                  fits: r.top >= box.top - 1 && r.bottom <= box.bottom + 1,
                  // 余量用两个【取整后】的整数相减，别用未取整的坐标差 —— 会多出 1px
                  spare: Math.round(box.height) - Math.round(r.height)
                }
                const b = lm.querySelector('.bub')
                if (b) {
                  const bs = getComputedStyle(b)
                  const inner = b.querySelector('.t') || b
                  const is = getComputedStyle(inner)
                  // 逐字符取顶边，顶边变化即换行 —— 这样数出来的才是真行数，
                  // 不受 padding / border / 行高估算的影响
                  const nodelist = []
                  const tw2 = document.createTreeWalker(b, NodeFilter.SHOW_TEXT)
                  while (tw2.nextNode()) if (tw2.currentNode.length) nodelist.push(tw2.currentNode)
                  const tops = []
                  for (const n of nodelist) {
                    for (let i = 0; i < n.length; i++) {
                      const rr = document.createRange()
                      rr.setStart(n, i); rr.setEnd(n, i + 1)
                      const rc = rr.getBoundingClientRect()
                      if (!rc.width && !rc.height) continue
                      const tp = Math.round(rc.top * 10) / 10
                      if (!tops.length || Math.abs(tops[tops.length - 1] - tp) > 2) tops.push(tp)
                    }
                  }
                  const padT = parseFloat(bs.paddingTop), padB = parseFloat(bs.paddingBottom)
                  const bd = parseFloat(bs.borderTopWidth) + parseFloat(bs.borderBottomWidth)
                  out.bub = {
                    offsetH: b.offsetHeight, clientH: b.clientHeight, scrollH: b.scrollHeight,
                    rectH: +b.getBoundingClientRect().height.toFixed(1),
                    padT, padB, border: bd,
                    contentH: +(b.clientHeight - padT - padB).toFixed(1),
                    lineH: parseFloat(bs.lineHeight),
                    innerPad: is.padding, innerMargin: is.margin, innerTag: inner.className || inner.tagName,
                    lines: tops.length,
                    span: tops.length > 1 ? +(tops[tops.length - 1] - tops[0]).toFixed(1) : 0
                  }
                }
                mbox.scrollTop = prev
                return out
              })(),
              // A4：中栏内部滚动隔离。原判据「三栏滚动独立」随 a-route 作废，
              // 改成测「#messages 滚到底时 topbar / composer / 消息区框本身都不动」。
              // 这是结构性质，b-route 重写中栏后要再测一遍，现在先立基线。
              a4: (function () {
                const tb = document.querySelector('#view-chat .topbar')
                const cp = document.querySelector('#view-chat .composer')
                const r0 = mbox.getBoundingClientRect()
                const t0 = tb.getBoundingClientRect()
                const c0 = cp.getBoundingClientRect()
                mbox.scrollTop = mbox.scrollHeight
                void mbox.offsetHeight
                const r1 = mbox.getBoundingClientRect()
                const t1 = tb.getBoundingClientRect()
                const c1 = cp.getBoundingClientRect()
                const atBottom = Math.abs(mbox.scrollTop + mbox.clientHeight - mbox.scrollHeight) < 2
                const out = {
                  scrollTop: Math.round(mbox.scrollTop),
                  atBottom,
                  topbar: [Math.round(t0.top), Math.round(t1.top)],
                  composer: [Math.round(c0.top), Math.round(c1.top)],
                  boxTop: [Math.round(r0.top), Math.round(r1.top)],
                  boxH: [Math.round(r0.height), Math.round(r1.height)],
                  scrollH: mbox.scrollHeight,
                  clientH: mbox.clientHeight
                }
                out.pass = out.scrollTop > 0 && atBottom &&
                  out.topbar[0] === out.topbar[1] &&
                  out.composer[0] === out.composer[1] &&
                  out.boxTop[0] === out.boxTop[1] &&
                  out.boxH[0] === out.boxH[1]
                mbox.scrollTop = 0
                return out
              })(),
              chatKids: (function () {
                var v = document.getElementById('view-chat')
                if (!v) return null
                return [...v.children].map(function (c) {
                  var r = c.getBoundingClientRect()
                  return [c.id || (typeof c.className === 'string' ? c.className : c.tagName), Math.round(r.height)]
                })
              })(),
              scrolls: mbox.scrollHeight > mbox.clientHeight,
              scrollH: mbox.scrollHeight,
              msgs: rows
            })
          })()
        `)
        log('[layout] ' + layout)

        // 截图前把右键提示清掉，免得污染对比图。
        // 需要看提示时用 --shot-hint 强制现造一个。
        try {
          const hs = await win.webContents.executeJavaScript(
            "(function(){var e=document.getElementById('mxj-hint');if(e)e.remove();" +
            "if(!window.__mxjPose.__wantHint)return 'cleared';" +
            "try{localStorage.removeItem('hint:rightclick')}catch(x){}" +
            "var P=window.__mxjPose;var r=P&&P.maybeHint?P.maybeHint():'no-maybeHint';" +
            "var n=document.getElementById('mxj-hint');" +
            "return JSON.stringify({ret:r,el:!!n})})()"
          )
          log('[shot] hint=' + hs)
        } catch (e) { log('[shot] hint FAIL ' + ((e && e.message) || e)) }
        // --shot-view=settings：截图前先打开设置页（CDP 的 Page.captureScreenshot
        // 在隐藏窗口上会挂住，只能用 --once 的 capturePage）
        try {
          const sv = (process.argv.find((a) => a.startsWith('--shot-view=')) || '').slice('--shot-view='.length)
          if (sv === 'settings') {
            await win.webContents.executeJavaScript(
              "(async()=>{const s=ms=>new Promise(r=>setTimeout(r,ms));" +
              "document.getElementById('btn-settings').click();await s(600);" +
              "var items=document.querySelectorAll('#view-drawer .drawer-item');" +
              "if(items[2])items[2].click();await s(2200);" +
              // 顺手把配对二维码点出来（截图要看的就是它）
              "var pb=document.getElementById('mxj-sync-pair');" +
              "if(pb){pb.click();await s(1500)}" +
              "return 1})()"
            )
            log('[shot] 已切到设置页')
          }
        } catch (e) { log('[shot] shot-view FAIL ' + ((e && e.message) || e)) }

        // capturePage 抓的是最后一次合成的帧。DOM 变了以后要逼它重合成，
        // 否则截出来还是旧图（实测：提示已在 DOM 里、rect 也可见，图却一点没变）。
        try {
          await win.webContents.executeJavaScript(
            "new Promise(function(res){requestAnimationFrame(function(){requestAnimationFrame(function(){res(1)})})})"
          )
        } catch (e) {}
        win.webContents.invalidate()
        await new Promise((r2) => setTimeout(r2, 400))

        // 第二张：滚到底，验证「最新 ↓」浮标落在底部留白的空白处
        try {
          await win.webContents.executeJavaScript(
            "(function(){var b=document.getElementById('messages');b.scrollTop=b.scrollHeight;" +
            "var f=document.querySelector('.back-bottom');" +
            "var r=f?f.getBoundingClientRect():null;" +
            "var last=document.querySelector('#messages .msg:last-of-type');" +
            "var lr=last?last.getBoundingClientRect():null;" +
            "return JSON.stringify({scrollTop:Math.round(b.scrollTop)," +
            "float:f?(r.top>0):null,floatTop:r?Math.round(r.top):null,floatBottom:r?Math.round(r.bottom):null," +
            "lastTop:lr?Math.round(lr.top):null,lastBottom:lr?Math.round(lr.bottom):null," +
            "overlap:(r&&lr)?(Math.min(r.bottom,lr.bottom)-Math.max(r.top,lr.top)):null})})()"
          ).then((s) => log('[float] ' + s))
          await win.webContents.executeJavaScript(
            "new Promise(function(res){requestAnimationFrame(function(){requestAnimationFrame(function(){res(1)})})})"
          )
          win.webContents.invalidate()
          await new Promise((r2) => setTimeout(r2, 300))
          const img2 = await win.webContents.capturePage()
          fs.writeFileSync(path.join(__dirname, '.shot-bottom.png'), img2.toPNG())
          log('[shot] saved .shot-bottom.png')
          await win.webContents.executeJavaScript("document.getElementById('messages').scrollTop=0")
          await win.webContents.executeJavaScript(
            "new Promise(function(res){requestAnimationFrame(function(){requestAnimationFrame(function(){res(1)})})})"
          )
          win.webContents.invalidate()
          await new Promise((r2) => setTimeout(r2, 200))
        } catch (e) { log('[shot] bottom FAIL ' + ((e && e.message) || e)) }

        try {
          const img = await win.webContents.capturePage()
          const shotName = BUB ? '.shot-bub' + BUB + '.png' : '.shot.png'
          const buf = img.toPNG()
          fs.writeFileSync(path.join(__dirname, shotName), buf)
          log('[shot] saved ' + shotName + ' (' + buf.length + ' bytes)')
        } catch (e) { log('[shot] FAIL ' + e.message) }
      } catch (e) {
        log('[www] executeJavaScript FAIL ' + (e && e.message))
      }
    }

    // --hidden 是长期运行模式（给 CDP 探针连着调），不能自己退
    if (!HIDDEN) {
      setTimeout(() => {
        log('[probe] done, quitting')
        app.quit()
      }, PROBE ? 3000 : 500)
    } else {
      log('[hidden] 保持运行，CDP 端口 ' + (DEBUG_PORT || '未开'))
    }
  })

  app.on('window-all-closed', () => {
    app.quit()
  })
}

// --- 桌面样式 -------------------------------------------------------------
// 不改 www/，运行时注入。reload 之后注入会丢，所以每次加载完都要重来一遍。
// ⚠️ 路径一改必须重跑完整回归：注入时序（排在 style.css 之前）可能变，
// 那个 !important 的必要性也要重验。改错了不会报错，只会「样式没生效」。
const CSS_PATH = path.join(__dirname, 'renderer', 'desktop.css')
// insertCSS 的结果【跟着页面走】：页面一 reload，注入的样式表就没了。
// 而 www/js/app.js 里有两处真实的 location.reload() —— 恢复备份（:22065）和
// 清空数据（:23089）。用户在那两个地方点完，桌面三栏布局会当场退回手机版，
// 而且看起来像"软件坏了"，因为窗口没变、东西全挤到一列里。
// 所以注入必须挂在 did-finish-load 上，每次加载都重新来一遍。
let _cssKeys = []

async function injectDesktopCss(win) {
  try {
    if (!fs.existsSync(CSS_PATH)) { log('[ui] renderer/desktop.css 不存在：' + CSS_PATH); return }
    // 先摘掉上一次注入的 —— 页面没换时重复 insertCSS 会叠第二份同样规则，
    // 值虽然一样，但每 reload 一次就多攒一份，最后谁也说不清哪条在生效。
    for (const k of _cssKeys) { try { await win.webContents.removeInsertedCSS(k) } catch (e) {} }
    _cssKeys = []
    _cssKeys.push(await win.webContents.insertCSS(fs.readFileSync(CSS_PATH, 'utf8')))
    // 气泡宽度实验（--bub=76|88）：style.css:145 是 76%，这里用更高特异性 + !important 压过它
    if (BUB) {
      _cssKeys.push(await win.webContents.insertCSS('#messages .msg .bub{ max-width:' + BUB + '% !important; }'))
      log('[ui] bub override = ' + BUB + '%')
    }
    log('[ui] desktop.css injected')
  } catch (e) { log('[ui] insertCSS FAIL ' + ((e && e.message) || e)) }
}

// --- 窗口状态持久化 -------------------------------------------------------
function restoreState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) } catch { return null }
}

function restoreBounds() {
  const s = restoreState()
  if (!s || typeof s.x !== 'number' || typeof s.width !== 'number') return {}
  // 存的尺寸太小时不恢复。saveWindowState 用的是 getNormalBounds() ——
  // 用户「先缩成小窗口、再最大化、然后关闭」时，记下来的是那个小窗口的尺寸，
  // 下次启动就是一个 468x495 的小窗，连三栏的 900px 断点都够不着，
  // 看到的是单列手机布局，而用户上一次明明是全屏用的。
  // 阈值给 800x560：再小就当没存过，回落默认 1280x860。
  if (s.width < 800 || s.height < 560) return {}
  // 校验：存的位置在当前屏幕之外（拔了显示器）就回落默认居中
  try {
    const ok = screen.getAllDisplays().some((d) => {
      const a = d.workArea
      return s.x < a.x + a.width && s.x + s.width > a.x && s.y < a.y + a.height && s.y + s.height > a.y
    })
    if (!ok) return {}
  } catch { return {} }
  return { x: s.x, y: s.y, width: s.width, height: s.height }
}

function saveWindowState(win) {
  try {
    const b = win.getNormalBounds ? win.getNormalBounds() : win.getBounds()
    fs.writeFileSync(STATE_FILE, JSON.stringify({ ...b, maximized: win.isMaximized() }))
  } catch {}
}