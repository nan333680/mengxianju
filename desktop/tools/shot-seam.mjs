// shot-seam.mjs —— 只截栏缝的取证图，不跑任何断言
//
// 为什么不跟 e2e-seam.mjs 放一起：在 --hidden 实例里 captureScreenshot 会干扰指针状态 ——
// 夹在中间会让后面的 hover 断言读到冻结的旧值（S4 读到 opacity=1、右缝 hover 读不到）；
// 放到最后则截图本身必失败。两件事分开，各自稳定。
//
// 这个脚本用【真窗口】+ bringToFront（--hidden 的窗口没法被激活）。
// ⚠️ 会弹一个窗口几秒钟，这是取证的代价。
//
// 产出（交给 tools/seam-pixels.py）：
//   tmp/seam-lineoff.png  把 --line 抽成背景色（所有 --line 的线一起消失）
//   tmp/seam-idle.png     正常态、鼠标不在缝上
//   tmp/seam-hover.png    鼠标停在左缝上
//   tmp/seam-geom.json    两条缝的中心 / dpr / --line
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const PORT = 9339
const rootDir = mkdtempSync(path.join(tmpdir(), 'mxj-shot-'))
// ⚠️ 输出目录必须是【仓库根】的 tmp/，不能用相对路径 'tmp'。
//    相对路径跟着 cwd 走：在 desktop/ 下跑就落进 desktop/tmp/，
//    而 tools/seam-pixels.py 读的是根目录的 tmp/ —— 于是判据验的是上一次的旧图，
//    几何对不上（图 1920 宽、geom 却是 1400 宽那次的），还不会报错。
const OUT = path.resolve(ROOT, '..', 'tmp')
mkdirSync(OUT, { recursive: true })
const env = Object.assign({}, process.env); delete env.ELECTRON_RUN_AS_NODE
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let proc = null, ws = null, msgId = 0
let pass = 0, fail = 0
const t = (n, ok, ex = '') => { if (ok) { pass++; console.log('  OK   ' + n) } else { fail++; console.log('  FAIL ' + n + (ex ? '  -> ' + ex : '')) } }

function raw(method, params) { return new Promise((res, rej) => { const id = ++msgId
  const on = (ev) => { let m = null; try { m = JSON.parse(ev.data) } catch (e) { return }
    if (m.id !== id) return; ws.removeEventListener('message', on)
    if (m.error) return rej(new Error(JSON.stringify(m.error))); res(m.result) }
  ws.addEventListener('message', on); ws.send(JSON.stringify({ id, method, params: params || {} })) }) }
const ev = (e) => raw('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })
  .then((r) => { if (r && r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r && r.result ? r.result.value : undefined })
const move = (x, y) => raw('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0, clickCount: 0 })

async function shot(name) {
  await raw('Page.bringToFront', {}).catch(() => {})
  const r = await Promise.race([raw('Page.captureScreenshot', { format: 'png' }),
    new Promise((res) => setTimeout(() => res(null), 15000))])
  if (!r || !r.data) { console.log('  FAIL ' + name + '（截图超时）'); return null }
  writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'))
  console.log('  OK   ' + name)
  return true
}

async function main() {
  // 不带 --hidden：窗口要能被真正激活，bringToFront 才有意义
  proc = spawn(ELECTRON, [ROOT, '--debug-port=' + PORT, '--size=1400x900',
    '--user-data-dir=' + path.join(rootDir, 'ud'), '--data-dir=' + path.join(rootDir, 'dd')], { env, stdio: 'ignore' })
  let list = null
  for (let i = 0; i < 100; i++) { try { const r = await fetch('http://127.0.0.1:' + PORT + '/json'); list = await r.json(); if (list && list.length) break } catch {} await sleep(300) }
  const page = list.find((x) => x.type === 'page' && /index\.html/.test(x.url)) || list.find((x) => x.type === 'page')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  for (let i = 0; i < 80; i++) { if (await ev("!!document.getElementById('mxj-h-left')")) break; await sleep(300) }
  await sleep(2500)
  await move(10, 400); await sleep(500)

  const g = JSON.parse(await ev("JSON.stringify((()=>{" +
    "const P=(id)=>{const l=document.getElementById(id);const rb=l.getBoundingClientRect();return rb.left+rb.width/2};" +
    "return {seamL:P('mxj-h-left'), seamR:P('mxj-h-right'), dpr:devicePixelRatio," +
    " line:getComputedStyle(document.documentElement).getPropertyValue('--line').trim()}})())"))
  console.log('  几何 ' + JSON.stringify(g))

  // 0) 平时的读数（34 版起平时就有线，所以"参照"必须单独取）
  const readAfter = () => ev("JSON.stringify((()=>{const l=document.getElementById('mxj-h-left');" +
    "const ca=getComputedStyle(l,'::after'), cb=getComputedStyle(l,'::before');" +
    "const A=(s)=>{const m=/\\/\\s*([0-9.]+)\\s*\\)/.exec(s||'');if(m)return parseFloat(m[1]);" +
    "const m2=/rgba?\\(([^)]+)\\)/.exec(s||'');if(!m2)return null;const p=m2[1].split(',');return p.length<4?1:parseFloat(p[3])};" +
    "return {op:ca.opacity, afterBg:ca.backgroundColor, afterAlpha:A(ca.backgroundColor), bg:cb.backgroundColor, alpha:A(cb.backgroundColor)}})())")
  await move(10, 400); await sleep(450)
  const idleSt = JSON.parse(await readAfter())

  // 1) 负样本：只把 .mxj-h::after 铺成透明，其余一切不动。
  //    为什么不用抽 --line：34 版起线的颜色是 color-mix(--fg 6%)，跟 --line 无关了。
  //    为什么不抽 --fg：那会把所有文字一起抽掉，图就不是"同一张图少一条线"了。
  await ev("(function(){var s=document.createElement('style');s.id='mxj-seam-off';" +
    "s.textContent='.mxj-h::after{background:transparent!important}';document.head.appendChild(s);return 'ok'})()")
  await sleep(500)
  const ok1 = await shot('seam-lineoff.png')
  await ev("(function(){var e=document.getElementById('mxj-seam-off');if(e)e.remove();return 'ok'})()")
  await sleep(500)

  // 2) 正常态（鼠标不在缝上）
  await move(10, 400); await sleep(450)
  const ok2 = await shot('seam-idle.png')

  // 3) hover 左缝
  await move(g.seamL - 20, 400); await sleep(150)
  await move(g.seamL, 400); await sleep(500)
  const st = JSON.parse(await readAfter())
  console.log('  hover 读数 ' + JSON.stringify(st))
  t('H1 hover 左缝：线的颜色换成 --line（与平时不同）', st.afterBg !== idleSt.afterBg, 'idle=' + idleSt.afterBg + ' hover=' + st.afterBg)
  t('H2 hover 左缝：紫条 alpha ≈ 0.3', st.alpha !== null && st.alpha > 0.24 && st.alpha < 0.36, 'alpha=' + st.alpha)
  const ok3 = await shot('seam-hover.png')

  // 移开后必须回隐 —— 这条只能在真窗口里验（--hidden 下 :hover 根本推不动）
  await move(300, 400); await sleep(450)
  const back = JSON.parse(await readAfter())
  t('H3 鼠标移开后线的颜色回到平时的极淡', back.afterBg === idleSt.afterBg, 'idle=' + idleSt.afterBg + ' back=' + back.afterBg)
  t('H4 鼠标移开后紫条回到透明', back.bg === 'rgba(0, 0, 0, 0)', back.bg)

  // ── S17 顶栏自己变高时，线起点要跟着走（真窗口里测）──────────
  // 0.0.10-35 只有 window resize 才重算：把顶栏撑高 30px，起点纹丝不动，
  // 要等一次 resize 才跳。用户改字号、顶栏里展开东西都不会触发 resize。
  const readTop = () => ev("JSON.stringify((()=>{const L=document.getElementById('mxj-h-left');" +
    "const aTop=parseFloat(getComputedStyle(L,'::after').top)||0;" +
    "const h=document.querySelector('#view-chat header');" +
    "return {lineTop:+(L.getBoundingClientRect().top+aTop).toFixed(1)," +
    " chatB:+h.getBoundingClientRect().bottom.toFixed(1),calls:window.__mxjHairCalls||0}})())")
  const before17 = JSON.parse(await readTop())
  await ev("(function(){var s=document.createElement('style');s.id='mxj-tall';" +
    // ⚠️ 必须带 !important。39 版给三栏顶栏加了 min-height:var(--mxj-band) !important，
    //    不带 !important 的注入会被它压住 —— 顶栏根本没被撑高，判据读到 84 不变，
    //    看起来像"ResizeObserver 失效了"，其实是测试样式没生效。
    "s.textContent='#view-chat header.topbar{min-height:130px !important}';document.head.appendChild(s);return 'ok'})()")
  await sleep(800)
  const tall = JSON.parse(await readTop())
  t('S17 顶栏被撑高后，线起点跟着下移（不靠窗口 resize）',
    tall.lineTop >= tall.chatB - 1 && tall.calls > before17.calls,
    '基线 ' + before17.lineTop + ' -> ' + tall.lineTop + '，顶栏底 ' + tall.chatB + '，调用 ' + before17.calls + '->' + tall.calls)
  await ev("(function(){var e=document.getElementById('mxj-tall');if(e)e.remove();return 'ok'})()")
  await sleep(800)
  const back17 = JSON.parse(await readTop())
  t('S17 样式撤掉后起点回到原位', Math.abs(back17.lineTop - before17.lineTop) <= 2,
    '回到 ' + back17.lineTop + '，基线 ' + before17.lineTop)

  writeFileSync(path.join(OUT, 'seam-geom.json'), JSON.stringify(g, null, 1))
  console.log('  几何已落盘 tmp/seam-geom.json')
  if (!ok1 || !ok2 || !ok3) throw new Error('有截图没截到')
}

main().then(() => { try { ws.close() } catch {} try { proc.kill() } catch {} try { rmSync(rootDir, { recursive: true, force: true }) } catch {}
  console.log('\n' + pass + ' passed, ' + fail + ' failed')
  process.exit(fail ? 1 : 0) })
  .catch((e) => { console.error('\nERR ' + e.message); try { proc.kill() } catch {} try { rmSync(rootDir, { recursive: true, force: true }) } catch {} process.exit(1) })
