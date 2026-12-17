// e2e-time-narrow.mjs —— 0.0.10-50 T9：窄窗（<900）也和宽屏同一套时间行
//
// 用户 21:43 贴 2 图：「不同界面大小的时间的位置不一样」。
// 根因：T7 的「名字 + 时间行」band 六组规则都在 desktop.css 的 @media (min-width:900px) 里 →
//   <900 整块失效 → .msg static、.bub 没 margin-top、.story-time static 回到 .t 行内一项。
// 修（0.0.10-50 / T9）：把这六组从 @media 挪出来、写成全局（单一来源）。别的不搬
//   （84% 气泡宽 / 24 padding / --mxj-read / 三栏 / 手柄 / 密度 仍在 ≥900 里）。
//
// 判据 T9-1..6：
//   T9-1 899 / 800：每条 story-time absolute、position-anchor --mxj-bub、|time.right−bub.right|≤2
//   T9-2 同宽度：time.bottom ≤ bub.top（在上方），不与 .av / 名字相交
//   T9-3 同一条消息在 1500 与 899 相对气泡同形（右缘对齐 + 在上方）
//   T9-4 边界 900 / 899 都是 absolute + 锚定右缘
//   T9-5 短气泡：<900 也挂 mxj-time-wrap（band 50 / top 32），不撞名字 / 头像
//   T9-6 负向：注入旧 <900 行为（static）→ T9-1 必红
//
// 用法：node desktop/tools/e2e-time-narrow.mjs   （MXJ_DATA=<真库副本> 时跑 60 条真库那半）
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PACKAGED = process.env.MXJ_PACKAGED || ''
const EXE = PACKAGED ? path.join(PACKAGED, '梦弦居.exe') : path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const LAUNCH = PACKAGED ? [] : [ROOT]
const PORT = 9509
const work = mkdtempSync(path.join(tmpdir(), 'mxj-timenarrow-'))
const DD = process.env.MXJ_DATA || path.join(work, 'dd')
const UD = path.join(work, 'ud')
mkdirSync(DD, { recursive: true }); mkdirSync(UD, { recursive: true })
let pass = 0, fail = 0
const t = (name, cond, detail) => { if (cond) { pass++; console.log('  OK   ' + name) } else { fail++; console.log('  FAIL ' + name + (detail ? '  ← ' + detail : '')) } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const env = Object.assign({}, process.env); delete env.ELECTRON_RUN_AS_NODE
const proc = spawn(EXE, LAUNCH.concat(['--debug-port=' + PORT, '--data-dir=' + DD, '--user-data-dir=' + UD]), { env, stdio: 'ignore' })
let ws = null, msgId = 0
function raw(m, p) { return new Promise((res, rej) => { const id = ++msgId
  const on = (e) => { let x = null; try { x = JSON.parse(e.data) } catch (q) { return }
    if (x.id !== id) return; ws.removeEventListener('message', on)
    if (x.error) return rej(new Error(JSON.stringify(x.error))); res(x.result) }
  ws.addEventListener('message', on); ws.send(JSON.stringify({ id, method: m, params: p || {} })) }) }
const ev = (e) => raw('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })
  .then((r) => { if (r && r.exceptionDetails) throw new Error(String(r.exceptionDetails.text || 'eval threw')); return r && r.result ? r.result.value : undefined })
async function waitExpr(expr, ms) {
  const t0 = Date.now()
  while (Date.now() - t0 < (ms || 8000)) { try { if (await ev(expr)) return true } catch (e) {} await sleep(120) }
  return false
}

const MEAS = [
  "JSON.stringify((function(){",
  "var out=[];var ms=[...document.querySelectorAll('#messages .msg:not(.narr)')];",
  "ms.forEach(function(m,i){",
  " var b=m.querySelector('.bub'); if(!b) return;",
  " var st=b.querySelector('.t .story-time'); if(!st) return;",
  " var br=b.getBoundingClientRect(), tr=st.getBoundingClientRect(), mr=m.getBoundingClientRect();",
  " var av=m.querySelector('.av'), ar=av?av.getBoundingClientRect():null;",
  " var who=b.querySelector('.who'), nr=null;",
  " if(who) nr=who.getBoundingClientRect();",
  " else { var p=getComputedStyle(b,'::before'); if(p.content && p.content!=='none'){ var pl=parseFloat(p.left)||0, pw=parseFloat(p.width)||0, pt=parseFloat(p.top)||0; nr={left:mr.left+pl,right:mr.left+pl+pw,top:mr.top+pt,bottom:mr.top+pt+18,width:pw}; } }",
  " function ov(a,q){ if(!q) return false; return a.left<q.right-0.5 && a.right>q.left+0.5 && a.top<q.bottom-0.5 && a.bottom>q.top+0.5 }",
  " var cs=getComputedStyle(st), bc=getComputedStyle(b), mc=getComputedStyle(m);",
  " out.push({i:i,id:m.id||'',me:m.classList.contains('me'),wrap:m.classList.contains('mxj-time-wrap'),",
  "  bw:Math.round(br.width*10)/10,bL:Math.round(br.left*10)/10,bR:Math.round(br.right*10)/10,bT:Math.round(br.top*10)/10,",
  "  tw:Math.round(tr.width*10)/10,tL:Math.round(tr.left*10)/10,tR:Math.round(tr.right*10)/10,tT:Math.round(tr.top*10)/10,tB:Math.round(tr.bottom*10)/10,",
  "  msgL:Math.round(mr.left*10)/10,msgT:Math.round(mr.top*10)/10,msgW:Math.round(mr.width*10)/10,",
  "  nmW:nr&&nr.width?Math.round(nr.width):null,",
  "  ovName:ov(tr,nr),ovAv:ov(tr,ar?ar:null),",
  "  rightHit:Math.abs(tr.right-br.right)<=2,leftHit:Math.abs(tr.left-br.left)<=2,",
  "  pos:cs.position,pa:cs.positionAnchor,banchor:bc.anchorName,mpos:mc.position});",
  "});",
  "return {n:out.length, rows:out};",
  "})())"
].join('')

const SEED_HTML = [
  "<div class='msg ai' id='t9-ai-long'><span class='av'>甲</span><div class='bub'>" + '这是一条用来测时间锚点的长消息。'.repeat(24) + "<div class='t'><span class='story-time'>第 1 天 下午 15:18</span></div></div></div>",
  "<div class='msg ai' id='t9-ai-short'><span class='av'>甲</span><div class='bub'>嗯。<div class='t'><span class='story-time'>第 1 天 下午 15:18</span></div></div></div>",
  "<div class='msg me' id='t9-me-long'><span class='av'>乙</span><div class='bub'>" + '我也来一条比较长的消息，用来看看窄窗 me 这边的时间贴得对不对。'.repeat(12) + "<div class='t'><span class='story-time'>第 1 天 下午 15:18</span></div></div></div>",
  "<div class='msg me' id='t9-me-short'><span class='av'>乙</span><div class='bub'>好<div class='t'><span class='story-time'>第 1 天 下午 15:18</span></div></div></div>"
].join('')

const nAbs = (rows) => rows.filter((r) => r.pos === 'absolute' && r.pa === '--mxj-bub' && r.banchor === '--mxj-bub').length
const nHit = (rows) => rows.filter((r) => r.rightHit).length
const nAbove = (rows) => rows.filter((r) => r.tB <= r.bT + 0.5).length
const nClean = (rows) => rows.filter((r) => !r.ovAv && !r.ovName).length

async function main() {
  let list = null
  for (let i = 0; i < 150; i++) { try { const j = await (await fetch('http://127.0.0.1:' + PORT + '/json')).json(); if (j && j.length) { list = j; break } } catch (e) {} await sleep(300) }
  if (!list) throw new Error('debug port 没起来')
  const page = list.find((x) => x.type === 'page' && /index\.html/.test(x.url)) || list.filter((x) => x.type === 'page').pop()
  ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  for (let i = 0; i < 120; i++) { if (await ev('!!document.getElementById("mxj-h-left")')) break; await sleep(300) }
  await sleep(2000)
  await raw('Page.bringToFront', {}).catch(() => {})
  await raw('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {})
  const setW = (w) => raw('Emulation.setDeviceMetricsOverride', { width: w, height: 1000, deviceScaleFactor: 1, mobile: false })
  const meas = async () => JSON.parse(await ev(MEAS))
  await setW(1500); await sleep(700)
  if (await ev("(document.querySelector('.view.active')||{}).id||''") === 'view-drawer') { await ev("document.getElementById('btn-drawer-close').click()"); await sleep(500) }

  if (process.env.MXJ_DATA) {
    const m0 = await meas()
    console.log('  DIAG real1500 n=' + m0.n + ' abs=' + nAbs(m0.rows) + ' hit=' + nHit(m0.rows))
    t('前提：真库整表（≥50 条）', m0.n >= 50, 'n=' + m0.n)
    t('T9-3 前：1500 已是 absolute + anchor + rightHit', nAbs(m0.rows) === m0.n && nHit(m0.rows) === m0.n)
    await setW(899); await sleep(400)
    const a = await meas()
    console.log('  DIAG real899 n=' + a.n + ' abs=' + nAbs(a.rows) + ' hit=' + nHit(a.rows) + ' above=' + nAbove(a.rows) + ' clean=' + nClean(a.rows))
    t('T9-1a 899：每条 story-time absolute + anchor 是 --mxj-bub', nAbs(a.rows) === a.n, nAbs(a.rows) + '/' + a.n)
    t('T9-1b 899：每条 |time.right − bub.right| ≤ 2', nHit(a.rows) === a.n, nHit(a.rows) + '/' + a.n)
    t('T9-2a 899：time.bottom ≤ bub.top（在上方 band）', nAbove(a.rows) === a.n, nAbove(a.rows) + '/' + a.n)
    t('T9-2b 899：不与 .av / 名字相交', nClean(a.rows) === a.n, nClean(a.rows) + '/' + a.n)
    await setW(800); await sleep(400)
    const b = await meas()
    console.log('  DIAG real800 n=' + b.n + ' abs=' + nAbs(b.rows) + ' hit=' + nHit(b.rows) + ' above=' + nAbove(b.rows) + ' clean=' + nClean(b.rows))
    t('T9-1c 800：absolute + anchor + rightHit 全中', nAbs(b.rows) === b.n && nHit(b.rows) === b.n, JSON.stringify({abs:nAbs(b.rows),hit:nHit(b.rows),n:b.n}))
    t('T9-2c 800：tB≤bT、不碰 av/名字', nAbove(b.rows) === b.n && nClean(b.rows) === b.n)
    await setW(900); await sleep(400)
    const c = await meas()
    t('T9-4a 900：也是 absolute + anchor + rightHit（和 899 同套）', nAbs(c.rows) === c.n && nHit(c.rows) === c.n, JSON.stringify({abs:nAbs(c.rows),hit:nHit(c.rows)}))
    await setW(899); await sleep(400)
    const d = await meas()
    t('T9-4b 899：同套（absolute + anchor + rightHit）', nAbs(d.rows) === d.n && nHit(d.rows) === d.n)
    await setW(900); const e = await meas();
    console.log('  DIAG boundary 900 pos=' + (e.rows[0]&&e.rows[0].pos) + ' 899 pos=' + (d.rows[0]&&d.rows[0].pos));
  }

  // ── 合成 4 条（ai 长 / ai 短「嗯。」/ me 长 / me 短）—— 在 <900 验 T9-1..5 ──
  await setW(899); await sleep(300)
  await ev("(function(){var e=document.getElementById('chat-name'); if(e){e.textContent='沈青梧'; return 1} return 0})()")
  await waitExpr("!!document.querySelector('#messages .msg.ai:not(.narr) .bub') && getComputedStyle(document.querySelector('#messages .msg.ai:not(.narr) .bub'),'::before').content.indexOf('沈青梧')>=0", 4000).catch(() => {})
  await ev("(function(){var box=document.getElementById('messages'); box.innerHTML=" + JSON.stringify(SEED_HTML) + "; return box.querySelectorAll('.msg').length})()")
  await sleep(500)
  const syn = await meas()
  console.log('  DIAG syn899 ' + JSON.stringify(syn.rows.map(r=>({id:r.id,me:r.me,wrap:r.wrap,bw:r.bw,tw:r.tw,pos:r.pos,pa:r.pa,rightHit:r.rightHit,above:r.tB<=r.bT+0.5,ovName:r.ovName,ovAv:r.ovAv,nmW:r.nmW}))))
  t('合成：4 条都量到 story-time', syn.n === 4, 'n=' + syn.n)
  t('T9-1d 899 合成：absolute + anchor + rightHit 全中', nAbs(syn.rows) === syn.n && nHit(syn.rows) === syn.n, JSON.stringify({abs:nAbs(syn.rows),hit:nHit(syn.rows)}))
  t('T9-2d 899 合成：tB≤bT、不碰 av/名字', nAbove(syn.rows) === syn.n && nClean(syn.rows) === syn.n, JSON.stringify({above:nAbove(syn.rows),clean:nClean(syn.rows)}))
  const short = syn.rows.find((r) => r.id === 't9-ai-short')
  console.log('  DIAG short ' + JSON.stringify(short))
  t('T9-5a 短气泡：<900 也挂 mxj-time-wrap', short && short.wrap === true, 'wrap=' + (short && short.wrap))
  t('T9-5b 短气泡：band 50（bub.top − msg.top = 50）', short && Math.abs((short.bT - short.msgT) - 50) <= 1, short && ('bT−mT=' + (short.bT - short.msgT)))
  t('T9-5c 短气泡：时间 top 32（tB − msgT = 50，与 bub.top 相接）', short && Math.abs((short.tB - short.msgT) - 50) <= 1, short && ('tB−mT=' + (short.tB - short.msgT)))
  t('T9-5d 短气泡：仍贴自己气泡右缘且不叠名字/头像', short && short.rightHit === true && short.ovName === false && short.ovAv === false, JSON.stringify(short&&{hit:short.rightHit,ovName:short.ovName,ovAv:short.ovAv}))
  t('T9-5e 短气泡：名字 33px 还在（同名规则在窄窗也生效）', short && short.nmW === 33, 'nmW=' + (short && short.nmW))

  // ── T9-3：同一条消息在 1500 与 899 相对气泡同形 ──
  await setW(1500); await sleep(400)
  const syn1500 = await meas()
  t('T9-3a 1500 合成：同样 absolute + rightHit + 在上方', nAbs(syn1500.rows) === syn1500.n && nHit(syn1500.rows) === syn1500.n && nAbove(syn1500.rows) === syn1500.n)
  const sameShape = syn1500.n === syn.n && syn1500.rows.every((r, i) => r.id === syn.rows[i].id && r.rightHit === syn.rows[i].rightHit && (r.tB <= r.bT + 0.5) === (syn.rows[i].tB <= syn.rows[i].bT + 0.5))
  t('T9-3b 同一条消息：1500 与 899 的「相对气泡位置」同形', sameShape === true)

  // ── T9-4 合成边界：900 / 899 ──
  await setW(900); await sleep(300)
  const s900 = await meas()
  t('T9-4c 900 合成：absolute + anchor + rightHit', nAbs(s900.rows) === s900.n && nHit(s900.rows) === s900.n, JSON.stringify({abs:nAbs(s900.rows),hit:nHit(s900.rows)}))
  await setW(899); await sleep(300)
  const s899 = await meas()
  t('T9-4d 899 合成：与 900 同套（absolute / rightHit 计数相同）', nAbs(s899.rows) === nAbs(s900.rows) && nHit(s899.rows) === nHit(s900.rows), JSON.stringify({a899:nAbs(s899.rows),a900:nAbs(s900.rows)}))

  // ── T9-6 负向：注入旧 <900 行为（static 回退）→ T9-1 必红 ──
  await ev("(function(){var s=document.createElement('style');s.id='__t9old';s.textContent='#view-chat #messages:not(.reading) .msg{position:static !important} #view-chat #messages:not(.reading) .msg:not(.narr) .bub{margin-top:0 !important} #view-chat #messages:not(.reading) .msg:not(.narr) .bub .t .story-time{position:static !important;left:auto !important;right:auto !important}';document.head.appendChild(s);return 1})()")
  await sleep(200)
  const neg = await meas()
  console.log('  DIAG neg pos=' + (neg.rows[0]&&neg.rows[0].pos) + ' abs=' + nAbs(neg.rows) + ' hit=' + nHit(neg.rows));
  t('T9-6 负向：注入旧 <900 行为 → static 回来，T9-1 必红', nAbs(neg.rows) === 0 && nHit(neg.rows) < neg.n, JSON.stringify({abs:nAbs(neg.rows),hit:nHit(neg.rows),n:neg.n}))
  await ev("document.getElementById('__t9old').remove()"); await sleep(200)
  const back = await meas()
  t('T9-6b 摘掉负向 style → 回到全绿', nAbs(back.rows) === back.n && nHit(back.rows) === back.n)

  console.log('\n' + pass + ' passed, ' + fail + ' failed')
  if (fail) process.exitCode = 1
}

main()
  .then(() => { try { ws && ws.close() } catch (e) {} try { proc.kill() } catch (e) {} try { rmSync(work, { recursive: true, force: true }) } catch (e) {} process.exit(fail ? 1 : 0) })
  .catch((e) => { console.error('\nERR ' + ((e && e.stack) || e)); try { proc.kill() } catch (q) {} try { rmSync(work, { recursive: true, force: true }) } catch (q) {} process.exit(1) })