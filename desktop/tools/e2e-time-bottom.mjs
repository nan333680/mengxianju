// e2e-time-bottom.mjs —— 0.0.10-51 T10：时间回气泡内右下（www 的 .bub .t 流内）；名字带留上方
//
// 旧名 e2e-time-anchor.mjs（0.0.10-49 T7 的「时间贴自己气泡右缘、在上方」）。
// b 类三件事：
//   ① 旧断言（0.0.10-49 / T7，0.0.10-50 / T9）：story-time 是 absolute、position-anchor 到 .bub、在上方贴右缘。
//   ② 从 0.0.10-51（T10）起不成立：用户 22:59 看过统一效果说「有点别扭…名字放上面那感觉没问题，
//      但我觉得时间都放在气泡下面，像手机那样的？」→ 时间回 www 的 .bub .t 流内（气泡内右下）。
//   ③ 新需求更对：每条剧情时间不同，气泡内右下是聊天惯例、和手机一致；气泡包住时间，归属不会再看错。
//   旧 T7-1…T7-5（rightHit / 在上方 / anchor）整段重写；不是静默删。
//
// 判据（R53 的 T10-1 / 2 / 3 / 5 / 6 / 7；T10-4 见 e2e-time-narrow）：
//   T10-1 1500：story-time 是 .bub .t 流内子项（position static、无 position-anchor、bub 无 anchor-name）
//   T10-2 时间在气泡内、下部：bub.top < time.top、time.bottom ≤ bub.bottom +1
//   T10-3 名字仍在上方（::before / .who）、不和时间相交
//   T10-5 ai bub.top−msg.top=18（名字带）；me = 0
//   T10-6 源码里 mxj-time-wrap / anchor 属性 / markTimeWrap 全删（grep=0）
//   T10-7 负向：把 T9 的 absolute+anchor 段注回去 → T10-1 必红
//
// 用法：node desktop/tools/e2e-time-bottom.mjs   （MXJ_DATA=<真库副本> 时跑 60 条真库）
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PACKAGED = process.env.MXJ_PACKAGED || ''
const EXE = PACKAGED ? path.join(PACKAGED, '梦弦居.exe') : path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const LAUNCH = PACKAGED ? [] : [ROOT]
const PORT = 9508
const work = mkdtempSync(path.join(tmpdir(), 'mxj-timebottom-'))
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
  " out.push({i:i,id:m.id||'',me:m.classList.contains('me'),",
  "  bw:Math.round(br.width*10)/10,bL:Math.round(br.left*10)/10,bR:Math.round(br.right*10)/10,bT:Math.round(br.top*10)/10,bB:Math.round(br.bottom*10)/10,",
  "  tw:Math.round(tr.width*10)/10,tL:Math.round(tr.left*10)/10,tR:Math.round(tr.right*10)/10,tT:Math.round(tr.top*10)/10,tB:Math.round(tr.bottom*10)/10,",
  "  msgL:Math.round(mr.left*10)/10,msgT:Math.round(mr.top*10)/10,msgW:Math.round(mr.width*10)/10,",
  "  nmW:nr&&nr.width?Math.round(nr.width):null,nmT:nr?Math.round(nr.top*10)/10:null,nmB:nr?Math.round(nr.bottom*10)/10:null,",
  "  ovName:ov(tr,nr),ovAv:ov(tr,ar?ar:null),",
  "  pos:cs.position,pa:cs.positionAnchor,banchor:bc.anchorName,mpos:mc.position});",
  "});",
  "return {n:out.length, rows:out};",
  "})())"
].join('')

const SEED_HTML = [
  "<div class='msg ai' id='t10-ai-long'><span class='av'>甲</span><div class='bub'>" + '这是一条用来测时间位置的实在的长消息。'.repeat(24) + "<div class='t'><span class='story-time'>第 1 天 下午 15:18</span></div></div></div>",
  "<div class='msg ai' id='t10-ai-short'><span class='av'>甲</span><div class='bub'>嗯。<div class='t'><span class='story-time'>第 1 天 下午 15:18</span></div></div></div>",
  "<div class='msg me' id='t10-me-long'><span class='av'>乙</span><div class='bub'>" + '我也来一条比较长的消息，看看 me 这边时间在气泡里的位置对不对。'.repeat(12) + "<div class='t'><span class='story-time'>第 1 天 下午 15:18</span></div></div></div>",
  "<div class='msg me' id='t10-me-short'><span class='av'>乙</span><div class='bub'>好<div class='t'><span class='story-time'>第 1 天 下午 15:18</span></div></div></div>"
].join('')

const isStatic = (r) => r.pos === 'static' && (r.pa === 'auto' || r.pa === 'normal' || r.pa === '') && (r.banchor === 'none' || r.banchor === '')
const inBottom = (r) => r.bT < r.tT && r.tB <= r.bB + 1;
const bandGap = (r) => Math.round((r.bT - r.msgT) * 10) / 10;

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

  // ── T10-6 源码：旧 anchor / wrap 的标记全删净 ──
  const cssSrc = readFileSync(path.join(ROOT, 'renderer', 'desktop.css'), 'utf8')
  const jsSrc = readFileSync(path.join(ROOT, 'renderer', 'desktop-view.js'), 'utf8')
  const terms = ['mxj-time-wrap', 'position-anchor', 'anchor-name', 'anchor-scope', 'markTimeWrap', 'mountTimeAnchor']
  const residual = terms.filter((x) => cssSrc.indexOf(x) >= 0 || jsSrc.indexOf(x) >= 0)
  t('T10-6 源码无 mxj-time-wrap / anchor 属性 / markTimeWrap 残留（grep=0）', residual.length === 0, residual.join(','))

  if (process.env.MXJ_DATA) {
    const real = await meas()
    console.log('  DIAG real1500 n=' + real.n + ' static=' + real.rows.filter(isStatic).length + ' bottom=' + real.rows.filter(inBottom).length + ' band=' + JSON.stringify([...new Set(real.rows.map(bandGap))]))
    t('前提：真库整表（≥50 条）', real.n >= 50, 'n=' + real.n)
    t('T10-1a 1500 真库：story-time 全是 static（.t 流内）', real.rows.filter(isStatic).length === real.n, real.rows.filter(isStatic).length + '/' + real.n)
    t('T10-2a 1500 真库：在气泡内、下部（bT<tT、tB≤bB+1）', real.rows.filter(inBottom).length === real.n, real.rows.filter(inBottom).length + '/' + real.n)
    t('T10-3a 1500 真库：名字不与时间相交', real.rows.every((r) => !r.ovName), 'ov=' + real.rows.filter(r=>r.ovName).length)
    const named = real.rows.filter((r) => r.nmB !== null);
    t('T10-3b 1500 真库：名字仍在气泡上方（nmB≤bT，有名字 ' + named.length + ' 条）', named.length > 0 && named.every((r) => r.nmB <= r.bT + 0.5), 'bad=' + named.filter(r=>r.nmB > r.bT + 0.5).length)
    const aiGap = real.rows.filter((r) => !r.me).filter((r) => Math.abs(bandGap(r) - 18) <= 0.5).length
    const meGap = real.rows.filter((r) => r.me).filter((r) => Math.abs(bandGap(r)) <= 0.5).length
    t('T10-5a 1500 真库：ai 的 bub.top−msg.top=18（名字带）', aiGap === real.rows.filter(r=>!r.me).length, aiGap + '/' + real.rows.filter(r=>!r.me).length)
    t('T10-5b 1500 真库：me 的 bub.top−msg.top=0（无空带）', meGap === real.rows.filter(r=>r.me).length, meGap + '/' + real.rows.filter(r=>r.me).length)
    t('T10-2b 1500 真库：没有时间跑到气泡外（tB≤bB+1 且 tT≥bT）', real.rows.every((r) => r.tT >= r.bT - 0.5 && r.tB <= r.bB + 1))
  }

  // ── 合成 4 条：ai 长 / ai 短「嗯。」/ me 长 / me 短「好」──
  await ev("(function(){var e=document.getElementById('chat-name'); if(e){e.textContent='沈青梧'; return 1} return 0})()")
  await waitExpr("!!document.querySelector('#messages .msg.ai:not(.narr) .bub') && getComputedStyle(document.querySelector('#messages .msg.ai:not(.narr) .bub'),'::before').content.indexOf('沈青梧')>=0", 4000).catch(() => {})
  await ev("(function(){var box=document.getElementById('messages'); box.innerHTML=" + JSON.stringify(SEED_HTML) + "; return box.querySelectorAll('.msg').length})()")
  await sleep(500)
  const syn = await meas()
  console.log('  DIAG syn ' + JSON.stringify(syn.rows.map(r=>({id:r.id,me:r.me,pos:r.pos,pa:r.pa,band:bandGap(r),bT:r.bT,bB:r.bB,tT:r.tT,tB:r.tB,nmW:r.nmW,nameBottom:r.nmB,ovName:r.ovName,ovAv:r.ovAv}))));
  t('合成：4 条都量到 story-time', syn.n === 4, 'n=' + syn.n)
  t('T10-1b 合成 1500：全 static + 无 position-anchor / anchor-name', syn.rows.filter(isStatic).length === syn.n, JSON.stringify(syn.rows.map(r=>({pos:r.pos,pa:r.pa,banchor:r.banchor}))))
  t('T10-2c 合成 1500：在气泡内、下部', syn.rows.filter(inBottom).length === syn.n, JSON.stringify(syn.rows.map(r=>({bT:r.bT,tT:r.tT,bB:r.bB,tB:r.tB}))))
  t('T10-3c 合成 1500：名字不与时间相交', syn.rows.every((r) => !r.ovName))
  t('T10-3d 合成 1500：名字仍在气泡上方', syn.rows.filter((r) => r.nmB !== null).every((r) => r.nmB <= r.bT + 0.5))
  t('T10-5c 合成 1500：ai 18 / me 0', syn.rows.filter((r) => !r.me).every((r) => Math.abs(bandGap(r) - 18) <= 0.5) && syn.rows.filter((r) => r.me).every((r) => Math.abs(bandGap(r)) <= 0.5), JSON.stringify(syn.rows.map(r=>[r.id,bandGap(r)])))
  const short = syn.rows.find((r) => r.id === 't10-ai-short')
  console.log('  DIAG short ' + JSON.stringify(short));
  t('T10-3e 短气泡：名字 33px 还在（::before 生效）', short && short.nmW === 33, 'nmW=' + (short && short.nmW))
  t('T10-3f 短气泡：名字与时间不相交、时间在气泡内', short && short.ovName === false && inBottom(short) && isStatic(short), JSON.stringify(short&&{ov:short.ovName,bT:short.bT,tT:short.tT,bB:short.bB,tB:short.tB}))

  // ── T10-7 负向：把 T9 的 absolute + anchor 段注回去 → T10-1 必红 ──
  const oldCss = '#view-chat #messages:not(.reading) .msg:not(.narr){anchor-scope:--mxj-bub} #view-chat #messages:not(.reading) .msg:not(.narr) .bub{anchor-name:--mxj-bub} #view-chat #messages:not(.reading) .msg:not(.narr) .bub .t .story-time{position:absolute;top:0;right:0;margin:0;font-size:11px;line-height:18px;position-anchor:--mxj-bub;right:anchor(right);left:auto}'
  await ev('(function(){var s=document.createElement("style");s.id="__t10old";s.textContent=' + JSON.stringify(oldCss) + ';document.head.appendChild(s);return 1})()')
  await sleep(200)
  const neg = await meas()
  const negAbs = neg.rows.filter((r) => r.pos === 'absolute').length
  console.log('  DIAG neg abs=' + negAbs + ' static=' + neg.rows.filter(isStatic).length)
  t('T10-7 负向：注回 T9 absolute+anchor → T10-1 必红（不再是 static）', negAbs > 0 && neg.rows.filter(isStatic).length < neg.n, 'abs=' + negAbs + '/' + neg.n)
  await ev("document.getElementById('__t10old').remove()"); await sleep(200)
  const back = await meas()
  t('T10-7b 摘掉负向 style → 回到全绿（全 static）', back.rows.filter(isStatic).length === back.n, back.rows.filter(isStatic).length + '/' + back.n)

  console.log('\n' + pass + ' passed, ' + fail + ' failed')
  if (fail) process.exitCode = 1
}

main()
  .then(() => { try { ws && ws.close() } catch (e) {} try { proc.kill() } catch (e) {} try { rmSync(work, { recursive: true, force: true }) } catch (e) {} process.exit(fail ? 1 : 0) })
  .catch((e) => { console.error('\nERR ' + ((e && e.stack) || e)); try { proc.kill() } catch (q) {} try { rmSync(work, { recursive: true, force: true }) } catch (q) {} process.exit(1) })