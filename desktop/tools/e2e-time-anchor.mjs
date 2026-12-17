// e2e-time-anchor.mjs —— 0.0.10-49 T7：剧情时间贴【自己气泡】的右缘
//
// 用户原话：「聊天内容气泡的时间的位置不对吧？好比图1，我分不清哪个气泡对应哪个时间发的」
// 根因：.story-time 的绝对定位包含块是 .msg（整行 748），不是 .bub ——
//   AI right:0 贴行右缘（离自己气泡 80），me left:0 贴行左缘（离 358）。
// 修：.bub 当 CSS anchor（anchor-name）；时间 position-anchor 到它 + right:anchor(right)，
//   anchor-scope 按 .msg 限域（60 条同名各找各的）。短气泡（名字比气泡宽）另外：
//   markTimeWrap 挂 mxj-time-wrap → 顶部 band 18→50、时间 top:32（头像下沿）另起一行，仍贴气泡右缘。
//   ⚠️ 第一版写 top:18 —— 会压 32px 头像的下沿（实测 T7-2c 红），已改 32；数字以 desktop.css 为准。
//
// 判据 T7-1..5：
//   T7-1 1500 真库 60 条：每条 time 与自己 bub 水平相接（统一贴右缘，±2）
//   T7-2 时间不与 .av 相交，也不与名字相交（单聊 ::before / 群聊 .who）
//   T7-3 30px 短气泡 + 33px 名字 + 88px 时间：T7-1、T7-2 都要过（wrap 另起一行）
//   T7-4 负向：把新规则改回 0.0.10-48 的老规则 → T7-1 必红
//   T7-5 0.0.10-50 起按 T9 改语义：<900 也同一套时间行（旧「<900 不变」是旧需求，见下方 b 类注释）
//
// 用法：node desktop/tools/e2e-time-anchor.mjs   （MXJ_DATA=<真库副本> 时跑 60 条真库那半）
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PACKAGED = process.env.MXJ_PACKAGED || ''
const EXE = PACKAGED ? path.join(PACKAGED, '梦弦居.exe') : path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const LAUNCH = PACKAGED ? [] : [ROOT]
const PORT = 9508
const work = mkdtempSync(path.join(tmpdir(), 'mxj-timeanchor-'))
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
  " out.push({i:i,id:m.id||'',me:m.classList.contains('me'),wrap:m.classList.contains('mxj-time-wrap'),",
  "  bw:Math.round(br.width*10)/10,bL:Math.round(br.left*10)/10,bR:Math.round(br.right*10)/10,",
  "  tw:Math.round(tr.width*10)/10,tL:Math.round(tr.left*10)/10,tR:Math.round(tr.right*10)/10,tT:Math.round(tr.top*10)/10,tB:Math.round(tr.bottom*10)/10,",
  "  msgL:Math.round(mr.left*10)/10,msgT:Math.round(mr.top*10)/10,",
  "  avL:ar?Math.round(ar.left*10)/10:null,avT:ar?Math.round(ar.top*10)/10:null,avR:ar?Math.round(ar.right*10)/10:null,avB:ar?Math.round(ar.bottom*10)/10:null,",
  "  nmL:nr?Math.round(nr.left*10)/10:null,nmR:nr?Math.round(nr.right*10)/10:null,nmT:nr?Math.round(nr.top*10)/10:null,nmB:nr?Math.round(nr.bottom*10)/10:null,nmW:nr&&nr.width?Math.round(nr.width):null,",
  "  ovName:ov(tr,nr),ovAv:ov(tr,ar?ar:null),",
  "  rightHit:Math.abs(tr.right-br.right)<=2,leftHit:Math.abs(tr.left-br.left)<=2});",
  "});",
  "return {n:out.length, rows:out};",
  "})())"
].join('')

const SEED_HTML = [
  "<div class='msg ai' id='t7-ai-long'><span class='av'>甲</span><div class='bub'>" + '这是一条用来测时间锚点的长消息。'.repeat(24) + "<div class='t'><span class='story-time'>第 1 天 下午 15:18</span></div></div></div>",
  "<div class='msg ai' id='t7-ai-short'><span class='av'>甲</span><div class='bub'>嗯。<div class='t'><span class='story-time'>第 1 天 下午 15:18</span></div></div></div>",
  "<div class='msg me' id='t7-me-long'><span class='av'>乙</span><div class='bub'>" + '我也来一条比较长的消息，用来看看 me 这边的时间贴得对不对。'.repeat(12) + "<div class='t'><span class='story-time'>第 1 天 下午 15:18</span></div></div></div>",
  "<div class='msg me' id='t7-me-short'><span class='av'>乙</span><div class='bub'>好<div class='t'><span class='story-time'>第 1 天 下午 15:18</span></div></div></div>"
].join('')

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
  // 开着的 view-drawer 关掉，看到聊天正文
  if (await ev("(document.querySelector('.view.active')||{}).id||''") === 'view-drawer') { await ev("document.getElementById('btn-drawer-close').click()"); await sleep(500) }

  // ── 真库 60 条（MXJ_DATA 时）──
  if (process.env.MXJ_DATA) {
    const real = await meas()
    console.log('  DIAG real n=' + real.n + ' first=' + JSON.stringify(real.rows[0]||null).slice(0,240))
    // ⚠️ 不写死 ===60：真库快照 60 条，但另一个副本（mxj-ship-lib-45）是 59 条 ——
    //    断言「真库整表在」（≥50），条数只记日志（R51 的 60 条是 12:45 那份快照的实测）。
    t('T7-1 真库整表（读到 ' + real.n + ' 条，≥50）', real.n >= 50, 'n=' + real.n)
    const r1 = real.rows.filter((r) => r.rightHit).length
    t('T7-1a 真库：每条 time.right ≈ bub.right（±2）', r1 === real.n, r1 + '/' + real.n)
    t('T7-1b 真库：全表统一一种（都贴右缘）', real.rows.every((r) => r.rightHit && !r.leftHit), 'leftHit=' + real.rows.filter(r=>r.leftHit).length)
    t('T7-2a 真库：没有一条时间与 .av 相交', real.rows.every((r) => !r.ovAv), 'ov=' + real.rows.filter(r=>r.ovAv).length)
    t('T7-2b 真库：没有一条时间与名字相交', real.rows.every((r) => !r.ovName), 'ov=' + real.rows.filter(r=>r.ovName).length)
  }

  // ── 造 4 条合成消息：ai 长 / ai 短「嗯。」/ me 长 / me 短「好」──
  // 先把单聊名字改成 3 个字（33px）：T7-3 要的「33px 名字」
  await ev("(function(){var e=document.getElementById('chat-name'); if(e){e.textContent='沈青梧'; return 1} return 0})()")
  await waitExpr("(function(){var b=document.querySelector('#messages .msg.ai:not(.narr) .bub'); return !!b && getComputedStyle(b,'::before').content.indexOf('沈青梧')>=0})()", 4000).catch(() => {})
  await ev("(function(){var box=document.getElementById('messages'); box.innerHTML=" + JSON.stringify(SEED_HTML) + "; return box.querySelectorAll('.msg').length})()")
  await sleep(500)
  const syn = await meas()
  console.log('  DIAG syn ' + JSON.stringify(syn.rows.map(r=>({id:r.id,me:r.me,wrap:r.wrap,bw:r.bw,tw:r.tw,rightHit:r.rightHit,leftHit:r.leftHit,ovName:r.ovName,nmW:r.nmW}))))
  t('合成：4 条都量到 story-time', syn.n === 4, 'n=' + syn.n)
  const sr = syn.rows.filter((r) => r.rightHit).length
  t('T7-1c 合成：每条 time.right ≈ 自己 bub.right（±2）', sr === syn.n, sr + '/' + syn.n)
  t('T7-1d 合成：没有时间跑到另一条气泡旁（全表都 rightHit）', syn.rows.every((r) => r.rightHit), 'bad=' + syn.rows.filter(r=>!r.rightHit).map(r=>r.id).join(','))
  t('T7-2c 合成：时间不与 .av 相交', syn.rows.every((r) => !r.ovAv))
  t('T7-2d 合成：时间不与名字相交', syn.rows.every((r) => !r.ovName), 'ov=' + syn.rows.filter(r=>r.ovName).map(r=>r.id).join(','))
  const short = syn.rows.find((r) => r.id === 't7-ai-short')
  console.log('  DIAG short ' + JSON.stringify(short))
  t('T7-3a 短气泡：气泡确实很小（< 100px）', short && short.bw < 100, 'bw=' + (short && short.bw))
  t('T7-3b 短气泡：名字 33px', short && short.nmW === 33, 'nmW=' + (short && short.nmW))
  t('T7-3c 短气泡：时间 88px（89±1）', short && Math.abs(short.tw - 88) <= 1, 'tw=' + (short && short.tw))
  t('T7-3d 短气泡：挂上了 mxj-time-wrap，另起一行', short && short.wrap === true, 'wrap=' + (short && short.wrap))
  t('T7-3e 短气泡：仍贴自己气泡右缘（T7-1）', short && short.rightHit === true, 'tR=' + (short&&short.tR) + ' bR=' + (short&&short.bR))
  t('T7-3f 短气泡：时间不与名字叠（T7-2）', short && short.ovName === false, 'ovName=' + (short && short.ovName))
  // 证明 wrap 不是白挂的：把类摘掉 → 时间会撞名字；再 markTimeWrap() 回来。
  await ev("document.getElementById('t7-ai-short').classList.remove('mxj-time-wrap')"); await sleep(100)
  const nowrap = (await meas()).rows.find((r) => r.id === 't7-ai-short')
  t('T7-3g 反证：摘掉 wrap 类 → 时间与名字相交（所以要另起一行）', nowrap && nowrap.ovName === true, JSON.stringify(nowrap&&{nmR:nowrap.nmR,tL:nowrap.tL}))
  await ev("window.__mxjPose.markTimeWrap()"); await sleep(100)
  const rew = (await meas()).rows.find((r) => r.id === 't7-ai-short')
  t('T7-3h 重新 markTimeWrap() → wrap 回来、又不叠了', rew && rew.wrap === true && rew.ovName === false, JSON.stringify(rew&&{wrap:rew.wrap,ovName:rew.ovName}))

  // ── T7-4 负向：注回 0.0.10-48 老规则 → T7-1 必红 ──
  await ev("(function(){var s=document.createElement('style');s.id='__t7old';s.textContent='#view-chat #messages:not(.reading) .msg:not(.narr) .bub .t .story-time{position-anchor:auto !important;right:0 !important;left:auto !important} #view-chat #messages:not(.reading) .msg.me .bub .t .story-time{right:auto !important;left:0 !important}';document.head.appendChild(s);return 1})()")
  await sleep(150)
  const oldm = await meas()
  const oldGood = oldm.rows.filter((r) => r.rightHit).length
  console.log('  DIAG old rule: rightHit ' + oldGood + '/' + oldm.n)
  t('T7-4 负向：改回 0.0.10-48 老规则 → T7-1 必红（rightHit 不再全中）', oldGood < oldm.n, oldGood + '/' + oldm.n)
  await ev("document.getElementById('__t7old').remove()"); await sleep(100)
  const back = await meas()
  t('T7-4b 摘掉负向 style → 回到全绿', back.rows.every((r) => r.rightHit), back.rows.filter(r=>!r.rightHit).length + ' bad')

  // ── T7-5、0.0.10-50 起按 T9-7 改了期望 —— b 类：旧断言描述的是旧需求 ──
  //  b 类三件事：
  //   ① 旧断言（0.0.10-49）说的是：<900 的 .story-time 是 static、anchor-name 是 none
  //      （「手机布局（<900）不变：desktop.css 只在 ≥900 生效」）。
  //   ② 从 0.0.10-50（T9）起不成立：用户 21:43「不同界面大小的时间的位置不一样」
  //      → 要求窄窗同一套 → band 六组从 @media(min-width:900) 挪到全局，<900 也 absolute+anchor。
  //   ③ 新需求更对：宽屏时间贴气泡右缘、在上方；窄窗以前退回 .t 流内一项，正是用户报的。
  //      断言不删，改成新语义（下面的 T9 套件再细验 899/800 全表）。
  await setW(899); await sleep(400)
  const mob = JSON.parse(await ev("JSON.stringify((function(){var st=document.querySelector('#messages .msg.ai:not(.narr) .bub .t .story-time');if(!st)return null;var c=getComputedStyle(st),bc=getComputedStyle(st.closest('.bub'));return {pos:c.position,anchor:c.anchorName,pa:c.positionAnchor,banchor:bc.anchorName,tB:Math.round(st.getBoundingClientRect().top),bT:Math.round(st.closest('.bub').getBoundingClientRect().top),wrap:st.closest('.msg').classList.contains('mxj-time-wrap')};})())"))
  console.log('  DIAG narrow ' + JSON.stringify(mob))
  t('T7-5a 窄窗（899）：.story-time 也是 absolute（不再回 static）', mob && mob.pos === 'absolute', JSON.stringify(mob))
  t('T7-5b 窄窗（899）：.bub 的 anchor-name 与 .story-time 的 position-anchor 都是 --mxj-bub', mob && mob.banchor === '--mxj-bub' && mob.pa === '--mxj-bub', mob && (mob.banchor + ' / ' + mob.pa))
  await setW(1500); await sleep(400)
  const fin = await meas()
  t('T7-5c 回 1500：锚定仍成立（rightHit）', fin.rows.every((r) => r.rightHit))

  console.log('\n' + pass + ' passed, ' + fail + ' failed')
  if (fail) process.exitCode = 1
}

main()
  .then(() => { try { ws && ws.close() } catch (e) {} try { proc.kill() } catch (e) {} try { rmSync(work, { recursive: true, force: true }) } catch (e) {} process.exit(fail ? 1 : 0) })
  .catch((e) => { console.error('\nERR ' + ((e && e.stack) || e)); try { proc.kill() } catch (q) {} try { rmSync(work, { recursive: true, force: true }) } catch (q) {} process.exit(1) })