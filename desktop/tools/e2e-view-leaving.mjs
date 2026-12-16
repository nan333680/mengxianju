// e2e-view-leaving.mjs —— 0.0.10-48 T6：全屏页退场那 0.34s，右栏分界线不能先回来
//
// 用户原话：「打开『我的设置』然后退出，在界面回退的期间，右栏的分界线会特别明显，
//            回退完了后就正常了」。
// 根因：点返回那一刻 active 已是 view-drawer → desktop.css 的
//   body:has(.view.active:not(#view-chat):not(#view-chars):not(#view-drawer)) .mxj-h 不再成立
//   → 手柄立刻显示；可退场的 #view-mine 还在 .34s 的 translateX 里滑。
// 修：desktop-view.js 的 mountViewLeaving() 在「全屏页 → 三栏页」时给 body 挂 mxj-view-leaving，
//     transitionend（500ms 兜底）后摘；CSS 隐藏 .mxj-h 和 .mxj-tg。
//
// 判据（T6 验收 5 条）：
//   V1 点 #btn-mine-back 后下一帧：active 已是 view-drawer、view-mine 还在滑（rect.left 在 0..winW 之间）
//      → .mxj-h computed display = none（修之前是 block，红）
//   V2 过渡完（~400ms）：.mxj-h 回 block；右缝 ::after 颜色与 top 和进全屏前一致（6% / 48）
//   V3 进全屏页时隐藏（现有 :has 规则）；chat 常态两根线都在
//   V4 负向：摘掉 mxj-view-leaving → V1 的 display 断言必红
//   V5 .mxj-tg 同源，一并藏
//
// 用法：node desktop/tools/e2e-view-leaving.mjs （MXJ_PACKAGED=<win-unpacked> 打打包版）
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PACKAGED = process.env.MXJ_PACKAGED || ''
const EXE = PACKAGED ? path.join(PACKAGED, '梦弦居.exe') : path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const LAUNCH = PACKAGED ? [] : [ROOT]
const PORT = 9506
const work = mkdtempSync(path.join(tmpdir(), 'mxj-leaving-'))
const DD = process.env.MXJ_DATA || path.join(work, 'dd')
const UD = path.join(work, 'ud')
mkdirSync(DD, { recursive: true }); mkdirSync(UD, { recursive: true })
writeFileSync(path.join(UD, 'window-state.json'), JSON.stringify({ x: 0, y: 0, width: 1722, height: 1040, maximized: false }))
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
  "var a=document.querySelector('.view.active');",
  "var v=document.getElementById('view-mine'), vr=v.getBoundingClientRect();",
  "var hl=document.getElementById('mxj-h-left'), hr=document.getElementById('mxj-h-right'), tg=document.getElementById('mxj-tg-right');",
  "var af=hr?getComputedStyle(hr,'::after'):null;",
  "return {act:a?a.id:'', mineLeft:Math.round(vr.left*10)/10, winW:innerWidth,",
  "  hL:hl?getComputedStyle(hl).display:'', hR:hr?getComputedStyle(hr).display:'',",
  "  tg:tg?getComputedStyle(tg).display:'', cls:document.body.className.indexOf('mxj-view-leaving')>=0,",
  "  afterTop:af?af.top:'', afterBg:af?af.backgroundColor:''};",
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
  // 窗口不在前台时 rAF 不跑（setnav 同坑）：测验的「下一帧」要等 rAF，先把它叫到前面。
  await raw('Page.bringToFront', {}).catch(() => {})
  await raw('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {})

  // chat 常态：两根线和折叠箭头都在（V3）
  const s0 = JSON.parse(await ev(SNAP))
  console.log('  DIAG chat ' + JSON.stringify({hL:s0.hL,hR:s0.hR,tg:s0.tg,afterTop:s0.afterTop,afterBg:s0.afterBg}))
  t('V3a chat 常态：两根 .mxj-h 都在（display block）', s0.hL === 'block' && s0.hR === 'block', JSON.stringify({hL:s0.hL,hR:s0.hR}))
  t('V3b chat 常态：.mxj-tg 也在', s0.tg !== 'none' && s0.tg !== '', 'tg=' + s0.tg)

  // ⚙ 开 drawer 菜单 → 我的设置
  await ev("document.getElementById('btn-settings').click()")
  const menu = await waitExpr("document.querySelectorAll('[data-wb-drawer]').length>=5", 8000)
  t('前提：抽屉菜单出来', menu)
  await ev("(function(){var it=[...document.querySelectorAll('[data-wb-drawer]')].find(function(e){return e.dataset.wbDrawer==='mine'});if(it) it.click();return !!it})()")
  const toMine = await waitExpr("(document.querySelector('.view.active')||{}).id==='view-mine'", 5000)
  t('前提：进了 view-mine', toMine)
  await waitExpr("(function(){var r=document.getElementById('view-mine').getBoundingClientRect();return Math.abs(r.left)<1&&Math.abs(r.width-innerWidth)<1})()", 5000)
  await sleep(200)
  const sm = JSON.parse(await ev(SNAP))
  t('V3c 进全屏页（我的设置）时 .mxj-h 隐藏（现有 :has 规则）', sm.hL === 'none' && sm.hR === 'none', JSON.stringify({hL:sm.hL,hR:sm.hR}))
  t('V3d 进全屏页时 .mxj-tg 也隐藏', sm.tg === 'none', 'tg=' + sm.tg)

  // 点 #btn-mine-back → 等两帧（下一帧语义）再量
  const early = JSON.parse(await ev("(async()=>{document.getElementById('btn-mine-back').click();await new Promise(function(r){setTimeout(r,0)});var a=document.querySelector('.view.active');var hl=document.getElementById('mxj-h-left'),hr=document.getElementById('mxj-h-right'),tg=document.getElementById('mxj-tg-right');var s={act:a?a.id:'',hL:getComputedStyle(hl).display,hR:getComputedStyle(hr).display,tg:getComputedStyle(tg).display,cls:document.body.className.indexOf('mxj-view-leaving')>=0};var v=document.getElementById('view-mine');var t0=Date.now();while(Date.now()-t0<200 && !(v.getBoundingClientRect().left>0)){await new Promise(function(r){setTimeout(r,20)})};s.mineLeft=Math.round(v.getBoundingClientRect().left*10)/10;s.winW=innerWidth;return JSON.stringify(s)})()"))
  console.log('  DIAG early ' + JSON.stringify(early))
  t('V1a 点返回后下一帧：active 已是 view-drawer', early.act === 'view-drawer', 'act=' + early.act)
  t('V1b 同一帧：#view-mine 还在滑（rect.left 在 0..winW 之间）', early.mineLeft > 0 && early.mineLeft < early.winW, 'left=' + early.mineLeft + ' winW=' + early.winW)
  t('V1c 同一帧：.mxj-h computed display = none（修之前是 block → 红）', early.hL === 'none' && early.hR === 'none', JSON.stringify({hL:early.hL,hR:early.hR}))
  t('V5 同一帧：.mxj-tg 也是 none', early.tg === 'none', 'tg=' + early.tg)
  t('V1d 同一帧：body 挂着 mxj-view-leaving', early.cls === true)

  // V4 负向：把新隐藏规则（body 上的类）摘掉 → 同一条 display 断言必须红
  await ev("document.body.classList.remove('mxj-view-leaving')")
  const bad = JSON.parse(await ev(SNAP))
  t('V4 负向：摘掉 mxj-view-leaving → .mxj-h 变回 block（V1c 必红）', bad.hL === 'block' && bad.hR === 'block', JSON.stringify({hL:bad.hL,hR:bad.hR}))
  await ev("document.body.classList.add('mxj-view-leaving')")

  // 等过渡完（transitionend / 500ms 兜底）
  await waitExpr("document.body.className.indexOf('mxj-view-leaving')<0", 2500)
  await sleep(250)
  const s1 = JSON.parse(await ev(SNAP))
  console.log('  DIAG after ' + JSON.stringify({act:s1.act,mineLeft:s1.mineLeft,hL:s1.hL,hR:s1.hR,tg:s1.tg,cls:s1.cls,afterTop:s1.afterTop,afterBg:s1.afterBg}))
  t('V2a 过渡完：.mxj-h 回 block', s1.hL === 'block' && s1.hR === 'block', JSON.stringify({hL:s1.hL,hR:s1.hR}))
  t('V2b 过渡完：.mxj-tg 回来', s1.tg !== 'none' && s1.tg !== '', 'tg=' + s1.tg)
  t('V2c 过渡完：mxj-view-leaving 已摘', s1.cls === false)
  t('V2d 过渡完：右缝 ::after 颜色与进全屏前一致（6%）', s1.afterBg === s0.afterBg, s1.afterBg + ' vs ' + s0.afterBg)
  t('V2e 过渡完：右缝 ::after top 与进全屏前一致（48px）', s1.afterTop === s0.afterTop && s0.afterTop === '48px', s1.afterTop + ' / ' + s0.afterTop)
  t('V2f 过渡完：#view-mine 已滑出窗外（left >= winW-1）', s1.mineLeft >= s1.winW - 1, 'left=' + s1.mineLeft + ' winW=' + s1.winW)

  console.log('\n' + pass + ' passed, ' + fail + ' failed')
  if (fail) process.exitCode = 1
}

main()
  .then(() => { try { ws && ws.close() } catch (e) {} try { proc.kill() } catch (e) {} try { rmSync(work, { recursive: true, force: true }) } catch (e) {} process.exit(fail ? 1 : 0) })
  .catch((e) => { console.error('\nERR ' + ((e && e.stack) || e)); try { proc.kill() } catch (q) {} try { rmSync(work, { recursive: true, force: true }) } catch (q) {} process.exit(1) })
