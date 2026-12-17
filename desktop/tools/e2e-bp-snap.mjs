// e2e-bp-snap.mjs —— 0.0.10-49 T8：缩窗跨 900 断点不滑栏、不弹手机设置
//
// 用户原话：「直接拖整个应用程序的窗口…拖到…宽度变窄…人物列表会整个窗口界面从右往左收直到消失，
//           并且『设置』弹出来了。视觉上就是拖着拖着，莫名其妙发生的」
// 根因：≥900 的 transform:none!important 一失效 → www 的 .view translateX + .34s 过渡接管；
//       且宽屏 .view.active 是 view-drawer（右栏设置的常态）→ <900 变成手机抽屉弹出来。
// 修：跨 900 双向给 html 挂 mxj-bp-snap（.view transition:none，2 rAF 后摘）；
//     缩到 <900 且 active=view-drawer → 走 #btn-drawer-close.click() 回 view-chat。
//
// 判据 T8-1..7：
//   T8-1 1500 点 ⚙ 后 active === view-drawer
//   T8-2 1500→899 立刻：active=chat、chars tx=−899（无中间值）、drawer 屏外、pose none
//   T8-3 无 .view 过渡；50ms 后 tx 仍 −899；mxj-bp-snap 已摘
//   T8-4 899→1500：三栏立刻回位、active=chat、body 无 mxj-rail-settings
//   T8-5 负向：把 snap 保护的过渡「放回去」→ 出现 0→…→−899 的中间值（T8-2 必红）
//   T8-6 正常页内转场仍 0.34s
//   T8-7 900 三栏 / 899 手机布局（边界语义不改）
//
// 用法：node desktop/tools/e2e-bp-snap.mjs   （MXJ_PACKAGED=<win-unpacked> 打打包版）
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PACKAGED = process.env.MXJ_PACKAGED || ''
const EXE = PACKAGED ? path.join(PACKAGED, '梦弦居.exe') : path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const LAUNCH = PACKAGED ? [] : [ROOT]
const PORT = 9507
const work = mkdtempSync(path.join(tmpdir(), 'mxj-bpsnap-'))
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

const SNAP = [
  "JSON.stringify((function(){",
  "function q(id){var e=document.getElementById(id);if(!e)return null;var c=getComputedStyle(e);var m=new DOMMatrix(c.transform);var r=e.getBoundingClientRect();return {d:c.display,tx:Math.round(m.m41*10)/10,l:Math.round(r.left*10)/10,w:Math.round(r.width*10)/10,pe:c.pointerEvents}}",
  "var a=document.querySelector('.view.active');",
  "var an=document.getAnimations().filter(function(x){var t=x.effect&&x.effect.target;return t&&t.classList&&t.classList.contains('view')}).length;",
  "var hl=document.getElementById('mxj-h-left');",
  "return {vw:innerWidth,act:a?a.id:'',snap:document.documentElement.classList.contains('mxj-bp-snap'),bodyCls:document.body.className,mq:matchMedia('(min-width:900px)').matches,anims:an,hl:hl?getComputedStyle(hl).display:'',chat:q('view-chat'),chars:q('view-chars'),drawer:q('view-drawer'),pose:q('mxj-pose'),rail:(window.__mxjPose&&window.__mxjPose.rail)?window.__mxjPose.rail().view:null};",
  "})())"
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
  const snap = async () => JSON.parse(await ev(SNAP))

  await setW(1500); await sleep(600)
  let s = await snap()
  console.log('  DIAG 1500 start ' + JSON.stringify({act:s.act,vw:s.vw,mq:s.mq,hl:s.hl,rail:s.rail,chars:s.chars.w,chat:s.chat.w}))
  t('前提：1500 是三栏（mq=true）', s.mq === true && s.vw === 1500, 'mq=' + s.mq + ' vw=' + s.vw)

  // ── T8-7 边界：900 三栏 / 899 手机 ──
  await setW(900); await sleep(200)
  const b900 = await snap()
  t('T8-7a 900 仍是三栏（mq=true、左栏手柄 display=block）', b900.mq === true && b900.vw === 900 && b900.hl === 'block', JSON.stringify({vw:b900.vw,mq:b900.mq,hl:b900.hl}))
  await setW(899); await sleep(200)
  const b899 = await snap()
  // ⚠️ 只看 matchMedia 的边界（跟 R51「900 仍三栏 / 899 才手机」同义）。
  //    不能用 .mxj-h 的 display 当信号：Emulation 899 的布局视口实测 899.333
  //    （visualViewport.width=899.333, dpr≈1.00000003）→ 既 <900 又不 ≤899，
  //    desktop.css 那条 @media (max-width:899px) 的隐藏规则本来就不命中（旧行为，非本单）。
  t('T8-7b 899 才手机布局（min-width:900 的 mq=false）', b899.mq === false && b899.vw === 899, JSON.stringify({vw:b899.vw,mq:b899.mq,hl:b899.hl}))
  await setW(1500); await sleep(600)
  await waitExpr("!document.documentElement.classList.contains('mxj-bp-snap')", 2000)

  // ── T8-1 前提：1500 点 ⚙ → active=view-drawer ──
  await ev("document.getElementById('btn-settings').click()")
  await sleep(400)
  s = await snap()
  console.log('  DIAG after gear ' + JSON.stringify({act:s.act,rail:s.rail,bodyCls:s.bodyCls.slice(0,80)}))
  t('T8-1 1500 点 ⚙ 后 active === view-drawer', s.act === 'view-drawer', 'act=' + s.act)

  // ── T8-2 / T8-3：1500 → 899 同一帧量 ──
  await setW(899)
  const a = await snap()
  console.log('  DIAG shrink-now ' + JSON.stringify({act:a.act,tx:a.chars.tx,cl:a.chars.l,an:a.anims,snap:a.snap,drL:a.drawer.l,drTx:a.drawer.tx,drD:a.drawer.d,pose:a.pose.d,bodyCls:a.bodyCls.slice(0,80)}))
  t('T8-2a 缩到 899 立刻：active === view-chat', a.act === 'view-chat', 'act=' + a.act)
  t('T8-2b chars tx === −899（无中间值）', Math.abs(a.chars.tx + 899) <= 0.5, 'tx=' + a.chars.tx + ' left=' + a.chars.l)
  t('T8-2c drawer 在屏外（rect.left ≥ innerWidth 或 tx ≥ innerWidth）', (a.drawer.l >= a.vw - 0.5) || (a.drawer.tx >= a.vw - 0.5), JSON.stringify({l:a.drawer.l,tx:a.drawer.tx,vw:a.vw}))
  t('T8-2d pose display none', a.pose.d === 'none', 'pose=' + a.pose.d)
  t('T8-3a 这一刻没有 .view 的过渡动画', a.anims === 0, 'anims=' + a.anims)
  await sleep(50)
  const a50 = await snap()
  t('T8-3b 50ms 后 chars tx 仍 −899', Math.abs(a50.chars.tx + 899) <= 0.5, 'tx=' + a50.chars.tx)
  const cleared = await waitExpr("!document.documentElement.classList.contains('mxj-bp-snap')", 3000)
  t('T8-3c 跨完 mxj-bp-snap 类已摘', cleared === true)
  const aAfter = await snap()
  t('T8-3d 摘类后 tx 仍是 −899（没有延迟起过渡）', Math.abs(aAfter.chars.tx + 899) <= 0.5, 'tx=' + aAfter.chars.tx)

  // ── T8-4：899 → 1500 ──
  await setW(1500)
  const up = await snap()
  console.log('  DIAG grow-now ' + JSON.stringify({act:up.act,tx:up.chars.tx,chT:up.chat.tx,an:up.anims,snap:up.snap,bodyCls:up.bodyCls.slice(0,120),rail:up.rail,charsW:up.chars.w}))
  t('T8-4a 回到 1500：三栏立刻回位（chars tx=0、宽>0）', Math.abs(up.chars.tx) <= 0.5 && up.chars.w > 100, 'tx=' + up.chars.tx + ' w=' + up.chars.w)
  t('T8-4b active === view-chat', up.act === 'view-chat', 'act=' + up.act)
  t('T8-4c body 无 mxj-rail-settings', up.bodyCls.indexOf('mxj-rail-settings') < 0, 'body=' + up.bodyCls.slice(0,80))
  t('T8-4d 回来那一下也没有过渡动画', up.anims === 0, 'anims=' + up.anims)
  await sleep(50)
  const up50 = await snap()
  t('T8-4e 50ms 后仍是 tx=0（没有滑入）', Math.abs(up50.chars.tx) <= 0.5, 'tx=' + up50.chars.tx)

  // ── T8-5 负向：把 snap 保护关掉 → 0→…→−899 的中间值重现 ──
  await sleep(300)
  await ev("document.getElementById('btn-settings').click()")
  await sleep(300)
  const preNeg = await snap()
  t('T8-5 前提：再点 ⚙ 又回到 active=view-drawer', preNeg.act === 'view-drawer', 'act=' + preNeg.act)
  await ev("(function(){var s=document.createElement('style');s.id='__bpsnap-undef';s.textContent='html.mxj-bp-snap .view{transition:transform .34s !important}';document.head.appendChild(s);return 1})()")
  await setW(899)
  await sleep(60)
  const neg = await snap()
  console.log('  DIAG negative +60ms ' + JSON.stringify({act:neg.act,tx:neg.chars.tx,an:neg.anims,snap:neg.snap}))
  t('T8-5 负向：去掉新类保护 → 出现中间值（T8-2 必红）', neg.chars.tx < -1 && neg.chars.tx > -898, 'tx=' + neg.chars.tx)
  await ev("document.getElementById('__bpsnap-undef').remove()")
  await sleep(700)
  await waitExpr("!document.documentElement.classList.contains('mxj-bp-snap')", 2000)
  const negEnd = await snap()
  t('T8-5 负向收尾：过渡走完后 tx=−899', Math.abs(negEnd.chars.tx + 899) <= 0.5, 'tx=' + negEnd.chars.tx)

  // ── T8-6 正常页内转场仍 0.34s ──
  await setW(1500); await sleep(500)
  await waitExpr("!document.documentElement.classList.contains('mxj-bp-snap')", 2000)
  const td = await ev("getComputedStyle(document.getElementById('view-chat')).transitionDuration")
  t('T8-6a 摘类后 .view 的 transitionDuration 回到 0.34s', td === '0.34s', 'td=' + td)
  await ev("document.getElementById('btn-settings').click()"); await sleep(300)
  const hasItem = await waitExpr("document.querySelectorAll('[data-wb-drawer]').length>=3", 5000)
  await ev("(function(){var it=[...document.querySelectorAll('[data-wb-drawer]')].find(function(e){return e.dataset.wbDrawer==='settings'});if(it) it.click();return !!it})()")
  const sliding = await waitExpr("document.getAnimations().filter(function(x){var t=x.effect&&x.effect.target;return t&&t.classList&&t.classList.contains('view')}).length>0", 2000)
  t('T8-6b 正常翻到设置页时仍有 .view 过渡在走（0.34s）', hasItem && sliding, 'item=' + hasItem + ' anim=' + sliding)
  await sleep(600)

  console.log('\n' + pass + ' passed, ' + fail + ' failed')
  if (fail) process.exitCode = 1
}

main()
  .then(() => { try { ws && ws.close() } catch (e) {} try { proc.kill() } catch (e) {} try { rmSync(work, { recursive: true, force: true }) } catch (e) {} process.exit(fail ? 1 : 0) })
  .catch((e) => { console.error('\nERR ' + ((e && e.stack) || e)); try { proc.kill() } catch (q) {} try { rmSync(work, { recursive: true, force: true }) } catch (q) {} process.exit(1) })