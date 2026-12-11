// e2e-sync-ui.mjs —— Q1：配对成功后，连接页的状态行【自己】变，面板不重建
//
// 为什么要有这一套：R35 §四 把「面板不关，状态行自己变成已配对」列为真机验收，
// 而它其实是能自动化的 —— 桌面端的同步端点就是一个真的 HTTP 端口，
// 测试进程可以扮演手机：拿一次性配对码 → POST 一个快照 → 主进程签发 syncKey
// → 推 sync:changed → 渲染层状态行变。全程不重启、不重建面板。
//
// 咬的是真因，不是现象：把 main.js 里那两处 pushSyncChanged() 去掉，A5/A7 必红。
// （负向验证做过，见 docs/R39。别只留一条"面板重建后能看到已配对"的断言 ——
//   那条在修之前就是绿的，等于什么都没守。）
//
// 用法：node desktop/tools/e2e-sync-ui.mjs
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
// 默认打 checkout 里的 electron；设 MXJ_PACKAGED=<win-unpacked 或已安装目录> 就打那个包里的 exe。
// 打包版和 checkout 版的差别不是"同一份代码换个壳"：
//   · 页面从 app.asar 里的 main.js 起，www 来自 resources/www（extraResources）
//   · /js/desktop-view.js 走自定义协议，/js/sync-core.js 落到 resources/www
// 所以「checkout 里绿」不能代替「包里绿」—— 交货前必须用 MXJ_PACKAGED 再跑一遍。
const PACKAGED = process.env.MXJ_PACKAGED || ''
const EXE = PACKAGED ? path.join(PACKAGED, '梦弦居.exe') : path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const LAUNCH = PACKAGED ? [] : [ROOT]
const PORT = 9441
const work = mkdtempSync(path.join(tmpdir(), 'mxj-syncui-'))
// 默认用一个空的临时库（只验界面/Q1）。
// 设 MXJ_DATA=<真实库的副本> 就换成那份库 —— 那份里有 branch: / memRolling: / settings，
// 才能验「P0 的入口过滤真的挡住了、又没滤过头」。⚠️ 必须是副本，别指向真库。
const DD = process.env.MXJ_DATA || path.join(work, 'dd')
const UD = path.join(work, 'ud')
mkdirSync(DD, { recursive: true })
mkdirSync(UD, { recursive: true })

let pass = 0, fail = 0
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log('  PASS ' + name) }
  else { fail++; console.log('  FAIL ' + name + (detail ? '  ← ' + detail : '')) }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const env = Object.assign({}, process.env)
delete env.ELECTRON_RUN_AS_NODE
const proc = spawn(EXE, LAUNCH.concat(['--debug-port=' + PORT, '--data-dir=' + DD, '--user-data-dir=' + UD]), { env, stdio: 'ignore' })

let ws = null, msgId = 0
function raw(m, p) {
  return new Promise((res, rej) => {
    const id = ++msgId
    const on = (e) => {
      let x = null
      try { x = JSON.parse(e.data) } catch (q) { return }
      if (x.id !== id) return
      ws.removeEventListener('message', on)
      if (x.error) return rej(new Error(JSON.stringify(x.error)))
      res(x.result)
    }
    ws.addEventListener('message', on)
    ws.send(JSON.stringify({ id, method: m, params: p || {} }))
  })
}
const ev = (expr) => raw('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
  .then((r) => {
    if (r && r.exceptionDetails) throw new Error(String(r.exceptionDetails.text || 'eval threw'))
    return r && r.result ? r.result.value : undefined
  })

async function main() {
  let list = null
  for (let i = 0; i < 150; i++) {
    try { const j = await (await fetch('http://127.0.0.1:' + PORT + '/json')).json(); if (j && j.length) { list = j; break } } catch (e) {}
    await sleep(300)
  }
  if (!list) throw new Error('CDP 没起来')
  const page = list.find((x) => x.type === 'page' && /index\.html/.test(x.url)) || list.filter((x) => x.type === 'page').pop()
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })

  for (let i = 0; i < 120; i++) {
    if (await ev('!!(window.__mxjSync && window.mxjBridge && window.mxjBridge.sync)')) break
    await sleep(300)
  }
  await sleep(1200)

  // A1 —— 桥上有 onChanged。没有它，Q1 就没法修（handler 有、桥没挂 = 事件到不了页面）。
  const hasOn = await ev('typeof (window.mxjBridge.sync.onChanged)')
  ok('A1 preload 桥上有 sync.onChanged', hasOn === 'function', 'got ' + hasOn)

  // A2 —— 桌面端跑的是 www 那份 sync-core（H 删掉桌面副本后仍然可用）
  const sync = await ev('typeof (window.__mxjSync && window.__mxjSync.merge)')
  ok('A2 /js/sync-core.js 落到 www（__mxjSync 可用）', sync === 'function', 'got ' + sync)

  // 开本地接口 → 进连接页
  const st = JSON.parse(await ev('(async()=>{try{return JSON.stringify(await window.mxjBridge.http.enable())}catch(e){return JSON.stringify({error:String(e&&e.message||e)})}})()'))
  ok('A3 本地接口启用、同步端口在', !!(st && st.syncPort), JSON.stringify(st).slice(0, 120))
  if (!st || !st.syncPort) throw new Error('没有同步端口，后面的用例全部无意义')

  await ev("(function(){try{window.dispatchEvent(new Event('mxj:open-bridge',{cancelable:true}))}catch(e){}return 1})()")
  let hasStatus = false
  for (let i = 0; i < 60; i++) { if (await ev("!!document.getElementById('mxj-sync-status')")) { hasStatus = true; break } await sleep(150) }
  ok('A4 连接页里有配对状态行', hasStatus)

  // ⚠️ 面板一建出来写的是「读取中…」，refreshSyncStatus 是异步的 ——
  //    直接读会抓到中间态，那是一条会随机红的假失败（实测碰到过一次）。
  //    所以先等它落定，再判内容。
  let t0 = ''
  for (let i = 0; i < 30; i++) {
    t0 = await ev("(document.getElementById('mxj-sync-status')||{}).textContent||''")
    if (t0 && !/读取中/.test(t0)) break
    await sleep(150)
  }
  ok('A5 配对前显示「未配对」', /未配对/.test(t0), JSON.stringify(t0))

  // 打个记号：面板一旦被重建，记号会跟着消失。这是"没有重建"的判据。
  await ev("(function(){var b=document.getElementById('mxj-http-panel'); if(b) b.setAttribute('data-e2e-mark','1'); return 1})()")

  const pr = JSON.parse(await ev('(async()=>{try{return JSON.stringify(await window.mxjBridge.sync.pair())}catch(e){return JSON.stringify({error:String(e&&e.message||e)})}})()'))
  ok('A6 生成了一次性配对码', !!(pr && pr.ok && pr.token), JSON.stringify(pr && (pr.error || pr.hint || 'ok')))

  // 扮演手机：把快照 POST 到同步端口。空快照 = 什么都不合并，不会污染这个临时库。
  const body = JSON.stringify({ snapshot: { v: 1, at: Date.now(), chars: [], msgs: {}, kv: [] } })
  const resp = await fetch('http://127.0.0.1:' + st.syncPort + '/mxj/sync?t=' + pr.token, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
  const rd = await resp.json().catch(() => ({}))
  ok('A7 手机那一发配对成功并拿到 syncKey', resp.status === 200 && !!(rd && rd.syncKey), 'status=' + resp.status + ' ' + JSON.stringify(rd).slice(0, 120))

  // ★ Q1 本体：不重建面板，状态行自己变
  let t1 = '', waited = 0
  for (let i = 0; i < 40; i++) {
    t1 = await ev("(document.getElementById('mxj-sync-status')||{}).textContent||''")
    if (/已配对/.test(t1)) break
    await sleep(150); waited += 150
  }
  ok('A8 面板不重建，状态行自己变成「已配对」（Q1）', /已配对/.test(t1), JSON.stringify(t1) + ' waited=' + waited + 'ms')

  const mark = await ev("(function(){var b=document.getElementById('mxj-http-panel'); return b?b.getAttribute('data-e2e-mark'):null})()")
  ok('A9 面板确实是同一个 DOM（没重建过）', mark === '1', 'mark=' + mark)

  // 解除配对也走事件：状态行必须自己退回「未配对」
  await ev('(async()=>{try{await window.mxjBridge.sync.unpair()}catch(e){}return 1})()')
  let t2 = ''
  for (let i = 0; i < 40; i++) {
    t2 = await ev("(document.getElementById('mxj-sync-status')||{}).textContent||''")
    if (/未配对/.test(t2)) break
    await sleep(150)
  }
  // ⚠️ 这条必须【两头都咬住】：退回之前它得确实是「已配对」。
  //    只判"最后是未配对"是假绿 —— 配对那一推坏了它从来没变过已配对，
  //    轮询"等到未配对"一上来就满足，照样绿。负向验证抓到过这个。
  ok('A10 解除配对后状态行自己退回「未配对」（退回前须是已配对）',
    /已配对/.test(t1) && /未配对/.test(t2), 'before=' + JSON.stringify(t1) + ' after=' + JSON.stringify(t2))

  // ── P0：跨端外流（只在 MXJ_DATA 指向真实库副本时跑）───────────
  if (process.env.MXJ_DATA) {
    // 本地库里有 settings（含 apiKey）、branch:、memRolling: 等等。
    // 这一发假装是旧版手机推上来的"脏快照"：带 settings，还带一个金丝雀。
    const dirty = JSON.stringify({
      snapshot: {
        v: 1, at: Date.now(), chars: [], msgs: {},
        kv: [{ k: 'settings', v: { apiKey: 'LEAKCANARY', searchKey: 'LEAKCANARY' } }, { k: 'stRegex', v: { canary: 1 } }]
      }
    })
    const pr2 = JSON.parse(await ev('(async()=>{try{return JSON.stringify(await window.mxjBridge.sync.pair())}catch(e){return JSON.stringify({error:String(e)})}})()'))
    const resp2 = await fetch('http://127.0.0.1:' + st.syncPort + '/mxj/sync?t=' + (pr2 && pr2.token), { method: 'POST', headers: { 'content-type': 'application/json' }, body: dirty })
    const raw2 = await resp2.text()
    let rd2 = {}
    try { rd2 = JSON.parse(raw2) } catch (e) {}
    const kv2 = (rd2 && rd2.merged && rd2.merged.kv) || []
    const keys2 = kv2.map((e) => e && e.k)
    ok('A11 P0：远端推上来的 settings 没有进合并结果', keys2.indexOf('settings') < 0, 'keys=' + kv2.length)
    ok('A12 只滤 R 不滤 L：本地自己的 branch:/memRolling: 仍在', keys2.some((k) => String(k).startsWith('branch:')) && keys2.some((k) => String(k).startsWith('memRolling:')), 'keys=' + kv2.length)
    ok('A13 P0：响应里没有远端凭证的金丝雀', raw2.indexOf('LEAKCANARY') < 0, 'body=' + raw2.length + 'B')
    ok('A14 白名单放行的键没有被滤过头（stRegex 还在）', keys2.indexOf('stRegex') >= 0, 'keys=' + kv2.length)
  }

  console.log('\n汇总：' + pass + ' 通过 / ' + fail + ' 失败')
  if (fail) process.exitCode = 1
}

main()
  .catch((e) => { console.error('ERR ' + ((e && e.message) || e)); process.exitCode = 1 })
  .finally(() => {
    try { ws && ws.close() } catch (e) {}
    try { proc.kill() } catch (e) {}
    try { rmSync(work, { recursive: true, force: true }) } catch (e) {}
  })
