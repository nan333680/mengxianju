// e2e-time-narrow.mjs —— 0.0.10-51 T10：窄窗（<900）与宽屏同形 —— 时间都在气泡内右下（.bub .t 流内）
//
// 本文件 0.0.10-50 时验 T9「<900 也 anchor 在上方」—— 那是旧需求。
// b 类三件事：
//   ① 旧断言（0.0.10-50 / T9）：899/800 的 story-time 是 absolute、position-anchor 到 .bub、在上方贴右缘。
//   ② 从 0.0.10-51（T10）起不成立：用户 22:59 看过统一效果 →「时间都放在气泡下面，像手机那样的」。
//   ③ 新需求更对：时间和手机一样在 .bub .t 流内（气泡内右下），且 <900 与 ≥900 同形（T10-4）。
//
// 判据：T10-1 / 2 / 3 / 4 / 5（窄窗侧）+ T10-7 负向
//   899 / 800 真库 60 条：static、在气泡内下部、名字仍在上方不交、ai 18 / me 0
//   900 与 899 同套；1500 与 899 同形
//   合成 4 条在 899 也过；负向注回 T9 anchor → T10-1 必红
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
  "<div class='msg ai' id='t10n-ai-long'><span class='av'>甲</span><div class='bub'>" + '这是一条用来测窄窗时间位置的实在的长消息。'.repeat(24) + "<div class='t'><span class='story-time'>第 1 天 下午 15:18</span></div></div></div>",
  "<div class='msg ai' id='t10n-ai-short'><span class='av'>甲</span><div class='bub'>嗯。<div class='t'><span class='story-time'>第 1 天 下午 15:18</span></div></div></div>",
  "<div class='msg me' id='t10n-me-long'><span class='av'>乙</span><div class='bub'>" + '我也来一条比较长的消息，看看窄窗 me 这边时间在气泡里的位置对不对。'.repeat(12) + "<div class='t'><span class='story-time'>第 1 天 下午 15:18</span></div></div></div>",
  "<div class='msg me' id='t10n-me-short'><span class='av'>乙</span><div class='bub'>好<div class='t'><span class='story-time'>第 1 天 下午 15:18</span></div></div></div>"
].join('')

const isStatic = (r) => r.pos === 'static' && (r.pa === 'auto' || r.pa === 'normal' || r.pa === '') && (r.banchor === 'none' || r.banchor === '');
const inBottom = (r) => r.bT < r.tT && r.tB <= r.bB + 1;
const bandGap = (r) => Math.round((r.bT - r.msgT) * 10) / 10;
const nStatic = (rows) => rows.filter(isStatic).length;
const nBottom = (rows) => rows.filter(inBottom).length;
const shape = (rows) => rows.map((r) => r.id + ':' + isStatic(r) + ':' + inBottom(r) + ':' + bandGap(r)).join('|');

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
    const m1500 = await meas()
    console.log('  DIAG real1500 n=' + m1500.n + ' static=' + nStatic(m1500.rows) + ' bottom=' + nBottom(m1500.rows));
    await setW(899); await sleep(400)
    const a = await meas()
    console.log('  DIAG real899 n=' + a.n + ' static=' + nStatic(a.rows) + ' bottom=' + nBottom(a.rows) + ' band=' + JSON.stringify([...new Set(a.rows.map(bandGap))]));
    t('T10-4a 899 真库：全 static + 气泡内下部（同宽屏）', nStatic(a.rows) === a.n && nBottom(a.rows) === a.n, JSON.stringify({s:nStatic(a.rows),bt:nBottom(a.rows),n:a.n}))
    t('T10-3c 899 真库：名字不和时间相交', a.rows.every((r) => !r.ovName), 'ov=' + a.rows.filter(r=>r.ovName).length)
        const nmd = a.rows.filter((r) => r.nmB !== null);
    t('T10-3d 899 真库：名字仍在上方（nmB≤bT，有名字 ' + nmd.length + ' 条）', nmd.length > 0 && nmd.every((r) => r.nmB <= r.bT + 0.5), 'bad=' + nmd.filter(r=>r.nmB>r.bT+0.5).length)
    t('T10-5c 899 真库：ai 18 / me 0', a.rows.filter((r) => !r.me).every((r) => Math.abs(bandGap(r) - 18) <= 0.5) && a.rows.filter((r) => r.me).every((r) => Math.abs(bandGap(r)) <= 0.5), JSON.stringify([...new Set(a.rows.map(r=>r.me?'me:'+bandGap(r):'ai:'+bandGap(r)))]))
    await setW(800); await sleep(400)
    const b = await meas()
    console.log('  DIAG real800 static=' + nStatic(b.rows) + ' bottom=' + nBottom(b.rows));
    t('T10-4b 800 真库：全 static + 气泡内下部', nStatic(b.rows) === b.n && nBottom(b.rows) === b.n, JSON.stringify({s:nStatic(b.rows),bt:nBottom(b.rows)}))
    t('T10-4c 899 与 800 同形', shape(a.rows) === shape(b.rows), 'diff=' + (shape(a.rows) === shape(b.rows) ? 0 : 1))
    await setW(900); await sleep(400)
    const c = await meas()
    t('T10-4d 900 也是同形（static + inBottom）', nStatic(c.rows) === c.n && nBottom(c.rows) === c.n)
    t('T10-4e 900 与 899 同形', shape(c.rows) === shape(a.rows), JSON.stringify({s900:nStatic(c.rows),s899:nStatic(a.rows)}))
    await setW(900); await sleep(300);
  }

  // ── 合成 4 条（899 造），窄窗验 T10-1/2/3/5 ──
  await setW(899); await sleep(300)
  await ev("(function(){var e=document.getElementById('chat-name'); if(e){e.textContent='沈青梧'; return 1} return 0})()")
  await waitExpr("!!document.querySelector('#messages .msg.ai:not(.narr) .bub') && getComputedStyle(document.querySelector('#messages .msg.ai:not(.narr) .bub'),'::before').content.indexOf('沈青梧')>=0", 4000).catch(() => {})
  await ev("(function(){var box=document.getElementById('messages'); box.innerHTML=" + JSON.stringify(SEED_HTML) + "; return box.querySelectorAll('.msg').length})()")
  await sleep(500)
  const syn = await meas()
  console.log('  DIAG syn899 ' + JSON.stringify(syn.rows.map(r=>({id:r.id,me:r.me,pos:r.pos,pa:r.pa,band:bandGap(r),bT:r.bT,tT:r.tT,bB:r.bB,tB:r.tB,nmW:r.nmW,ovName:r.ovName}))));
  t('合成：4 条都量到 story-time', syn.n === 4, 'n=' + syn.n)
  t('T10-1c 899 合成：全 static（.t 流内，无 position-anchor）', nStatic(syn.rows) === syn.n)
  t('T10-2c 899 合成：在气泡内、下部', nBottom(syn.rows) === syn.n)
  t('T10-3e 899 合成：名字不与时间相交', syn.rows.every((r) => !r.ovName))
  t('T10-5d 899 合成：ai 18 / me 0', syn.rows.filter((r) => !r.me).every((r) => Math.abs(bandGap(r) - 18) <= 0.5) && syn.rows.filter((r) => r.me).every((r) => Math.abs(bandGap(r)) <= 0.5), JSON.stringify(syn.rows.map(r=>[r.id,bandGap(r)])))
  const short = syn.rows.find((r) => r.id === 't10n-ai-short')
  t('T10-3f 短气泡 899：名字 33px 还在、不叠时间、时间在气泡内', short && short.nmW === 33 && short.ovName === false && inBottom(short) && isStatic(short), JSON.stringify(short&&{nmW:short.nmW,ov:short.ovName,bT:short.bT,tT:short.tT,bB:short.bB,tB:short.tB}))

  // ── T10-4：1500 与 899 同形 ──
  await setW(1500); await sleep(400)
  const syn1500 = await meas()
  t('T10-4f 1500 合成：同形（static + inBottom）', nStatic(syn1500.rows) === syn1500.n && nBottom(syn1500.rows) === syn1500.n)
  t('T10-4g 1500 与 899 同形（逐条）', shape(syn1500.rows) === shape(syn.rows), shape(syn1500.rows).slice(0,80) + ' vs ' + shape(syn.rows).slice(0,80))

  // ── T10-7 负向：注回 T9 anchor 段 → T10-1 必红 ──
  await setW(899); await sleep(300)
  const oldCss = '#view-chat #messages:not(.reading) .msg:not(.narr){anchor-scope:--mxj-bub} #view-chat #messages:not(.reading) .msg:not(.narr) .bub{anchor-name:--mxj-bub} #view-chat #messages:not(.reading) .msg:not(.narr) .bub .t .story-time{position:absolute;top:0;right:0;margin:0;font-size:11px;line-height:18px;position-anchor:--mxj-bub;right:anchor(right);left:auto}'
  await ev('(function(){var s=document.createElement("style");s.id="__t10nold";s.textContent=' + JSON.stringify(oldCss) + ';document.head.appendChild(s);return 1})()')
  await sleep(200)
  const neg = await meas()
  const negAbs = neg.rows.filter((r) => r.pos === 'absolute').length
  t('T10-7 负向：注回 T9 anchor → 899 的 T10-1 必红（absolute 回来）', negAbs > 0 && nStatic(neg.rows) < neg.n, 'abs=' + negAbs + '/' + neg.n)
  await ev("document.getElementById('__t10nold').remove()"); await sleep(200)
  const back = await meas()
  t('T10-7b 摘掉负向 style → 回到全绿', nStatic(back.rows) === back.n && nBottom(back.rows) === back.n)

  console.log('\n' + pass + ' passed, ' + fail + ' failed')
  if (fail) process.exitCode = 1
}

main()
  .then(() => { try { ws && ws.close() } catch (e) {} try { proc.kill() } catch (e) {} try { rmSync(work, { recursive: true, force: true }) } catch (e) {} process.exit(fail ? 1 : 0) })
  .catch((e) => { console.error('\nERR ' + ((e && e.stack) || e)); try { proc.kill() } catch (q) {} try { rmSync(work, { recursive: true, force: true }) } catch (q) {} process.exit(1) })