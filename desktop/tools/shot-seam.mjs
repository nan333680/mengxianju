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
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const PORT = 9339
const rootDir = mkdtempSync(path.join(tmpdir(), 'mxj-shot-'))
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
  writeFileSync(path.join('tmp', name), Buffer.from(r.data, 'base64'))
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

  // 1) 抽掉 --line 的参照图
  const bg = await ev("getComputedStyle(document.body).backgroundColor")
  await ev("(function(){document.documentElement.style.setProperty('--line','" + bg + "');return 'ok'})()")
  await sleep(500)
  const ok1 = await shot('seam-lineoff.png')
  await ev("(function(){document.documentElement.style.removeProperty('--line');return 'ok'})()")
  await sleep(500)

  // 2) 正常态（鼠标不在缝上）
  await move(10, 400); await sleep(450)
  const ok2 = await shot('seam-idle.png')

  // 3) hover 左缝
  await move(g.seamL - 20, 400); await sleep(150)
  await move(g.seamL, 400); await sleep(500)
  const st = JSON.parse(await ev("JSON.stringify((()=>{const l=document.getElementById('mxj-h-left');" +
    "const ca=getComputedStyle(l,'::after'), cb=getComputedStyle(l,'::before');" +
    "const A=(s)=>{const m=/\\/\\s*([0-9.]+)\\s*\\)/.exec(s||'');if(m)return parseFloat(m[1]);" +
    "const m2=/rgba?\\(([^)]+)\\)/.exec(s||'');if(!m2)return null;const p=m2[1].split(',');return p.length<4?1:parseFloat(p[3])};" +
    "return {op:ca.opacity, bg:cb.backgroundColor, alpha:A(cb.backgroundColor)}})())"))
  console.log('  hover 读数 ' + JSON.stringify(st))
  t('H1 hover 左缝：::after opacity = 1', st.op === '1', 'opacity=' + st.op)
  t('H2 hover 左缝：紫条 alpha ≈ 0.3', st.alpha !== null && st.alpha > 0.24 && st.alpha < 0.36, 'alpha=' + st.alpha)
  const ok3 = await shot('seam-hover.png')

  // 移开后必须回隐 —— 这条只能在真窗口里验（--hidden 下 :hover 根本推不动）
  await move(300, 400); await sleep(450)
  const back = JSON.parse(await ev("JSON.stringify((()=>{const l=document.getElementById('mxj-h-left');" +
    "const ca=getComputedStyle(l,'::after'), cb=getComputedStyle(l,'::before');" +
    "return {op:ca.opacity, bg:cb.backgroundColor}})())"))
  t('H3 鼠标移开后 ::after opacity 回到 0', back.op === '0', 'opacity=' + back.op)
  t('H4 鼠标移开后紫条回到透明', back.bg === 'rgba(0, 0, 0, 0)', back.bg)

  writeFileSync('tmp/seam-geom.json', JSON.stringify(g, null, 1))
  console.log('  几何已落盘 tmp/seam-geom.json')
  if (!ok1 || !ok2 || !ok3) throw new Error('有截图没截到')
}

main().then(() => { try { ws.close() } catch {} try { proc.kill() } catch {} try { rmSync(rootDir, { recursive: true, force: true }) } catch {}
  console.log('\n' + pass + ' passed, ' + fail + ' failed')
  process.exit(fail ? 1 : 0) })
  .catch((e) => { console.error('\nERR ' + e.message); try { proc.kill() } catch {} try { rmSync(rootDir, { recursive: true, force: true }) } catch {} process.exit(1) })
