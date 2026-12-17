// e2e-usage-limit.mjs —— 0.0.10-45（T5）验收网：删旧用量显示 / 限额框回填 / 新用量面板出数
//
// 守的东西：
//   U0  desktop-view.js 里旧用量函数名归零
//   U1  旧的「今天已用」行没了（#mxj-gen-usage 不存在）
//   U2  删掉旧 IIFE 后限额框不是空的 —— readLimit() 填回（默认 20 / 100）
//   U3  改数 → settings.genLimit 写回；重开连接页、整页刷新后还在
//   U4  新 www 的「用量」段真的出数（库副本里种 1 行 → 按角色/按用途/150 tokens/20%）
//   U5  打开设置页不抛异常（R45 验收 #9）
//   U6  todayKey 用本地日（不用 toISOString 的 UTC 日）
//
// 用法：node desktop/tools/e2e-usage-limit.mjs
// 设 MXJ_PACKAGED=<win-unpacked 目录> 打打包版；默认打 checkout。
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PACKAGED = process.env.MXJ_PACKAGED || ''
const EXE = PACKAGED ? path.join(PACKAGED, '梦弦居.exe') : path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const LAUNCH = PACKAGED ? [] : [ROOT]
const PORT = 9501
const work = mkdtempSync(path.join(tmpdir(), 'mxj-usage-'))
const DD = process.env.MXJ_DATA || path.join(work, 'dd')
const UD = path.join(work, 'ud')
mkdirSync(DD, { recursive: true }); mkdirSync(UD, { recursive: true })
let pass = 0, fail = 0
const t = (name, cond, detail) => { if (cond) { pass++; console.log('  OK   ' + name) } else { fail++; console.log('  FAIL ' + name + (detail ? '  ← ' + detail : '')) } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const env = Object.assign({}, process.env); delete env.ELECTRON_RUN_AS_NODE
const proc = spawn(EXE, LAUNCH.concat(['--debug-port=' + PORT, '--data-dir=' + DD, '--user-data-dir=' + UD]), { env, stdio: 'ignore' })
let ws = null, msgId = 0
const xErrors = []
function raw(m, p) { return new Promise((res, rej) => { const id = ++msgId
  const on = (e) => { let x = null; try { x = JSON.parse(e.data) } catch (q) { return }
    if (x.id !== id) return; ws.removeEventListener('message', on)
    if (x.error) return rej(new Error(JSON.stringify(x.error))); res(x.result) }
  ws.addEventListener('message', on); ws.send(JSON.stringify({ id, method: m, params: p || {} })) }) }
const ev = (e) => raw('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })
  .then((r) => { if (r && r.exceptionDetails) throw new Error(String(r.exceptionDetails.text || 'eval threw') + ' ' + String((r.exceptionDetails.exception || {}).description || '')); return r && r.result ? r.result.value : undefined })

async function main() {
  // ── 源码两条（不用等窗口）──
  const src = readFileSync(path.join(ROOT, 'renderer', 'desktop-view.js'), 'utf8')
  const oldName = ['gen', 'Usage'].join('')
  t('U0 desktop-view.js 里旧用量函数名 = 0 处', src.indexOf(oldName) < 0)
  const tstart = src.indexOf('const todayKey = ')
  let chunk = ''
  if (tstart >= 0) { const rest = src.slice(tstart).split('\n'); const out = []; for (const line of rest) { if (!line.trim() && out.length) break; out.push(line) } chunk = out.join('\n') }
  t('U6a todayKey 用本地 getFullYear/getMonth/getDate，不拿 UTC toISOString 当日期', chunk.indexOf('getFullYear') >= 0 && chunk.indexOf('toISOString') < 0, chunk.slice(0, 120))

  let list = null
  for (let i = 0; i < 150; i++) { try { const j = await (await fetch('http://127.0.0.1:' + PORT + '/json')).json(); if (j && j.length) { list = j; break } } catch (e) {} await sleep(300) }
  if (!list) throw new Error('debug port 没起来')
  const page = list.find((x) => x.type === 'page' && /index\.html/.test(x.url)) || list.filter((x) => x.type === 'page').pop()
  ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  ws.addEventListener('message', (e) => { try { const x = JSON.parse(e.data); if (x.method === 'Runtime.exceptionThrown') { const d = (x.params && x.params.exceptionDetails) || {}; xErrors.push(String(d.text || '') + ' ' + String((d.exception || {}).description || '')) } } catch (q) {} })
  await raw('Runtime.enable', {}).catch(() => {})
  for (let i = 0; i < 120; i++) { if (await ev('!!document.getElementById("mxj-h-left")')) break; await sleep(300) }
  await sleep(1500)
  await ev("(function(){window.__e2eErrs=[];window.addEventListener('error',function(e){window.__e2eErrs.push(String(e.message||e))});window.addEventListener('unhandledrejection',function(e){window.__e2eErrs.push(String(e.reason&&e.reason.message||e.reason))});return 1})()")

  // ── 开本地接口 → 打开连接页（限额框在 #view-bridge 的 #mxj-http-panel 里）──
  const st = JSON.parse(await ev("(async()=>{try{return JSON.stringify(await window.mxjBridge.http.enable())}catch(e){return JSON.stringify({error:String(e&&e.message||e)})}})()"))
  t('前提：本机接口启用、有 syncPort', !!(st && st.syncPort), JSON.stringify(st).slice(0, 120))
  if (!st || !st.syncPort) throw new Error('本地接口没启用，后面没法开连接页')
  await ev("(function(){try{window.dispatchEvent(new Event('mxj:open-bridge',{cancelable:true}))}catch(e){}return 1})()")

  const limits = async () => JSON.parse(await ev("JSON.stringify({h:(document.getElementById('mxj-limit-hour')||{}).value||'',d:(document.getElementById('mxj-limit-day')||{}).value||''})"))
  let lim = { h: '', d: '' }
  for (let i = 0; i < 80; i++) { lim = await limits(); if (lim.h) break; await sleep(200) }
  console.log('  DIAG 默认限额 ' + JSON.stringify(lim))
  t('U2a 删了旧用量 IIFE 之后，每小时限额框还被 readLimit() 填着（20）', lim.h === '20', JSON.stringify(lim))
  t('U2b 每天限额框 = 100', lim.d === '100', JSON.stringify(lim))

  const ghost = JSON.parse(await ev("JSON.stringify({old:!!document.getElementById('mxj-gen-usage'),txt:(document.body.innerText||'').indexOf('今天已用')>=0})"))
  t('U1 旧「今天已用」行已删（#mxj-gen-usage 不存在 / 文案没有）', !ghost.old && !ghost.txt, JSON.stringify(ghost))

  const genLimit = async () => JSON.parse(await ev("(async()=>{try{const m=await import('/js/db.js');const s=await m.kv.get('settings',null);return JSON.stringify((s&&s.genLimit)||null)}catch(e){return JSON.stringify({err:String(e)})}})()"))

  await ev("(function(){var i=document.getElementById('mxj-limit-hour');i.value='33';i.dispatchEvent(new Event('change',{bubbles:true}));return 1})()")
  let gl = null
  for (let i = 0; i < 40; i++) { gl = await genLimit(); if (gl && Number(gl.perHour) === 33) break; await sleep(200) }
  t('U3a 改每小时 → 写回 settings.genLimit.perHour = 33', !!(gl && Number(gl.perHour) === 33), JSON.stringify(gl))
  t('U3b 没改的 perDay 还是 100', !!(gl && Number(gl.perDay) === 100), JSON.stringify(gl))
  for (let i = 0; i < 40; i++) { lim = await limits(); if (lim.h === '33') break; await sleep(200) }
  t('U3c 改完重画后小时框显示 33', lim.h === '33', JSON.stringify(lim))

  await ev("(function(){var i=document.getElementById('mxj-limit-day');i.value='77';i.dispatchEvent(new Event('change',{bubbles:true}));return 1})()")
  for (let i = 0; i < 40; i++) { gl = await genLimit(); if (gl && Number(gl.perDay) === 77) break; await sleep(200) }
  t('U3d 改每天 → 写回 settings.genLimit.perDay = 77，perHour 仍 33', !!(gl && Number(gl.perDay) === 77 && Number(gl.perHour) === 33), JSON.stringify(gl))
  for (let i = 0; i < 40; i++) { lim = await limits(); if (lim.h === '33' && lim.d === '77') break; await sleep(200) }
  t('U3e 重画后两框 33 / 77', lim.h === '33' && lim.d === '77', JSON.stringify(lim))

  // 关掉连接页再开：面板重建，仍要读回已存数
  await ev("(function(){var b=document.getElementById('mxj-bridge-back');if(b){b.click();return 1}return 0})()")
  await sleep(400)
  await ev("(function(){window.dispatchEvent(new Event('mxj:open-bridge',{cancelable:true}));return 1})()")
  lim = { h: '', d: '' }
  for (let i = 0; i < 80; i++) { lim = await limits(); if (lim.h) break; await sleep(200) }
  t('U3f 关掉再开连接页，两个框仍然是 33 / 77', lim.h === '33' && lim.d === '77', JSON.stringify(lim))

  // 整页刷新
  await raw('Page.reload', {})
  await sleep(500)
  for (let i = 0; i < 120; i++) { try { if (await ev('!!document.getElementById("mxj-h-left")')) break } catch (e) {} await sleep(300) }
  await sleep(1200)
  await ev("(function(){window.__e2eErrs=[];window.addEventListener('error',function(e){window.__e2eErrs.push(String(e.message||e))});window.addEventListener('unhandledrejection',function(e){window.__e2eErrs.push(String(e.reason&&e.reason.message||e.reason))});return 1})()")
  await ev("(function(){window.dispatchEvent(new Event('mxj:open-bridge',{cancelable:true}));return 1})()")
  lim = { h: '', d: '' }
  for (let i = 0; i < 80; i++) { lim = await limits(); if (lim.h) break; await sleep(200) }
  t('U3g 整页刷新后两个框还在 33 / 77', lim.h === '33' && lim.d === '77', JSON.stringify(lim))

  // ── 新用量面板：库副本里种 1 行（不花 key、不碰真库）──
  await ev("(function(){var b=document.getElementById('mxj-bridge-back');if(b)b.click();return 1})()")
  await sleep(300)
  const sd = JSON.parse(await ev("(async()=>{try{const u=await import('/js/usage.js');const m=await import('/js/db.js');const k=u.usageDayKey(Date.now());const row={id:'seed1',t:Date.now(),c:'',k:'main',i:100,o:50,h:20,ok:1,attempts:1};await m.kv.set(k,[row]);return JSON.stringify({ok:1,k:k})}catch(e){return JSON.stringify({err:String(e&&e.stack||e)})}})()"))
  t('前提：库副本里种了 1 行 usage:<本地日>', sd.ok === 1, JSON.stringify(sd).slice(0, 160))

  await ev("(function(){var b=document.getElementById('btn-settings');if(b){b.click();return 1}return 0})()")
  let menu = false
  for (let i = 0; i < 60; i++) { if (await ev("document.querySelectorAll('[data-wb-drawer]').length>=5")) { menu = true; break } await sleep(150) }
  t('前提：抽屉菜单出来了', menu)
  await ev("(function(){var it=[...document.querySelectorAll('[data-wb-drawer]')].find(function(e){return e.dataset.wbDrawer==='settings'});if(it){it.click();return 1}return 0})()")
  let active = ''
  for (let i = 0; i < 60; i++) { active = await ev("(document.querySelector('.view.active')||{}).id||''"); if (active === 'view-settings') break; await sleep(200) }
  t('前提：进了设置页 view-settings', active === 'view-settings', active)

  let note = ''
  for (let i = 0; i < 60; i++) { note = await ev("(document.getElementById('usage-note')||{}).textContent||''"); if (note.indexOf('最近 7 天') >= 0) break; await sleep(200) }
  t('U4a 设置页新用量面板出数：note 写「最近 7 天 · 1 次调用 …」', note.indexOf('最近 7 天 · 1 次调用') >= 0, String(note).slice(0, 120))
  const ub = await ev("(document.getElementById('usage-body')||{}).innerText||''")
  console.log('  DIAG usage-body ' + String(ub).slice(0, 300).replace(/\n/g, ' / '))
  t('U4b 「按角色」出现', String(ub).indexOf('按角色') >= 0)
  t('U4c 「按用途」出现', String(ub).indexOf('按用途') >= 0)
  t('U4d tokens=150、缓存命中 20%', String(ub).indexOf('150 tokens') >= 0 && String(ub).indexOf('缓存命中 20%') >= 0)
  t('U4e 按用途里 kind=main 显示「正文」', String(ub).indexOf('正文') >= 0)

  const stxt = await ev("document.body.innerText||''")
  t('U5a 设置页里没有旧「今天已用」字样（不重复）', String(stxt).indexOf('今天已用') < 0)
  const errs = JSON.parse(await ev("JSON.stringify(window.__e2eErrs||[])"))
  t('U5b 打开设置页全程没有未捕获异常（R45 #9）', errs.length === 0, JSON.stringify(errs).slice(0, 200))
  t('U5c CDP 没有 exceptionThrown', xErrors.length === 0, JSON.stringify(xErrors).slice(0, 200))

  // ── 本地日：把时区挪到一个「此刻本地日 ≠ UTC 日」的时区 ──
  // ⚠️ 原来写死 UTC+14（Pacific/Kiritimati）：只有 UTC 10:00 之后它才跨日。
  //    下午 13:00 (+08) = UTC 05:00 时，UTC+14 还是同一天（k 和 utc 都 2026-12-17）→
  //    断言恒红。这是测试挑时区的 bug（c 类），改测试不改产品。
  //    UTC≥10 用 UTC+14（Kiritimati）；UTC<10 用 UTC−11（Pago_Pago，前一日）。
  if (!chunk) t('U6b 找不到 todayKey 的定义', false)
  else {
    const tzId = new Date().getUTCHours() >= 10 ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago'
    await raw('Emulation.setTimezoneOverride', { timezoneId: tzId })
    await sleep(200)
    const tz = JSON.parse(await ev("(function(){" + chunk + ";var u=new Date().toISOString().slice(0,10);return JSON.stringify({k:todayKey(),utc:u,tz:Intl.DateTimeFormat().resolvedOptions().timeZone})})()"))
    t('U6b 此刻本地日 ≠ UTC 日的时区（' + tzId + '）下 todayKey 取本地日', tz.k !== tz.utc, JSON.stringify(tz))
    await raw('Emulation.setTimezoneOverride', { timezoneId: '' }).catch(() => {})
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed')
  if (fail) process.exitCode = 1
}

main()
  .then(() => { try { ws && ws.close() } catch (e) {} try { proc.kill() } catch (e) {} try { rmSync(work, { recursive: true, force: true }) } catch (e) {} process.exit(fail ? 1 : 0) })
  .catch((e) => { console.error('\nERR ' + ((e && e.stack) || e)); try { proc.kill() } catch (q) {} try { rmSync(work, { recursive: true, force: true }) } catch (q) {} process.exit(1) })
