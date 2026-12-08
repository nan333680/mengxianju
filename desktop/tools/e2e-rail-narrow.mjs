
// e2e-rail-narrow.mjs —— 右栏窄到 166 时，设置菜单还能不能读（0.0.10-38）
//
// 为什么单独一套：这条要动 localStorage 的栏宽并重新加载页面，
// 塞进 e2e-seam.mjs 会把那 34 条的状态搞乱（它们是同一份页面状态连续验的）。
// 而且它验的东西跟"栏缝那条线"无关 —— 是右栏里的排版。
//
// 起因：用户真实配置里右栏是 166，而设置面板以前会被强制抬到 320
// （因为 166 宽下"世界书"会被挤成竖排单字：实测宽 15px、高 58px）。
// 抬到 320 能读，代价是中间内容每开一次设置就缩 154px。
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const PORT = 9411
const OUT = path.resolve(ROOT, '..', 'tmp')
const rootDir = mkdtempSync(path.join(tmpdir(), 'mxj-rail-'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
mkdirSync(OUT, { recursive: true })

let pass = 0, fail = 0
const t = (n, ok, ex = '') => { if (ok) { pass++; console.log('  OK   ' + n) } else { fail++; console.log('  FAIL ' + n + (ex ? '  -> ' + ex : '')) } }

const env = Object.assign({}, process.env); delete env.ELECTRON_RUN_AS_NODE
let proc = null, ws = null, msgId = 0
function raw(method, params) {
  return new Promise((res, rej) => { const id = ++msgId
    const on = (ev) => { let m = null; try { m = JSON.parse(ev.data) } catch (e) { return }
      if (m.id !== id) return; ws.removeEventListener('message', on)
      if (m.error) return rej(new Error(JSON.stringify(m.error))); res(m.result) }
    ws.addEventListener('message', on); ws.send(JSON.stringify({ id, method, params: params || {} })) })
}
const ev = (e) => raw('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })
  .then((r) => { if (r && r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + ((r.exceptionDetails.exception || {}).description || '')); return r && r.result ? r.result.value : undefined })

const READ = "JSON.stringify((function(){" +
  "var cs=getComputedStyle(document.documentElement);" +
  "var items=Array.prototype.slice.call(document.querySelectorAll('#mxj-pose .drawer-item'));" +
  "var head=items.map(function(e){" +
  "  var lab=Array.prototype.slice.call(e.children).filter(function(c){return !c.classList.contains('di-ico') && !c.classList.contains('di-sub')})[0];" +
  "  if(!lab) return null;" +
  "  var b=lab.getBoundingClientRect();" +
  "  var sub=e.querySelector('.di-sub');" +
  "  return {txt:lab.textContent.trim().slice(0,6),w:Math.round(b.width),h:Math.round(b.height)," +
  "          hasSub: !!sub, subShown: sub ? getComputedStyle(sub).display !== 'none' : false};" +
  "}).filter(Boolean);" +
  "var chat=document.querySelector('#view-chat');" +
  "return {railVar:parseFloat(cs.getPropertyValue('--mxj-right'))," +
  " chatW:chat?Math.round(chat.getBoundingClientRect().width):-1," +
  " narrow:document.body.className.indexOf('mxj-rail-narrow')>=0, winW:innerWidth, heads:head};" +
  "})())"

const mouse = (type, x, y, extra) => raw('Input.dispatchMouseEvent', Object.assign(
  { type: type, x: x, y: y, button: type === 'mouseMoved' ? 'none' : 'left',
    buttons: type === 'mouseReleased' ? 0 : (type === 'mousePressed' ? 1 : 0), clickCount: type === 'mouseMoved' ? 0 : 1 }, extra || {}))

// 用【真的拖】来改右栏宽度，不用 localStorage.setItem + reload。
// 为什么：写 localStorage 之后 reload，页面卸载时有一处会把内存里的旧值写回去，
// 结果重载完读到的还是旧宽度（实测：写入 320、重载后变回 166）。
// 拖拽是用户真会做的动作，也绕开这个竞争。
async function dragRightTo(targetRight) {
  const info = JSON.parse(await ev("JSON.stringify((function(){var r=document.getElementById('mxj-h-right');" +
    "var b=r.getBoundingClientRect();return {seam:b.left+b.width/2, winW:innerWidth}})())"))
  const x0 = info.seam
  const x1 = info.winW - targetRight
  await mouse('mouseMoved', x0, 500)
  await sleep(150)
  await mouse('mousePressed', x0, 500)
  await sleep(150)
  for (let i = 1; i <= 5; i++) {
    await mouse('mouseMoved', x0 + (x1 - x0) * i / 5, 500, { buttons: 1 })
    await sleep(90)
  }
  await mouse('mouseReleased', x1, 500)
  await sleep(500)
}

async function main() {
  writeFileSync(path.join(rootDir, 'window-state.json'), '')
  const ud = path.join(rootDir, 'ud')
  // ⚠️ 数据目录用真实库的副本：localStorage（栏宽偏好）在 sessionData 里，
  //    空目录里没有这份偏好，setItem 之后 reload 会被初始化覆盖回默认，
  //    判据就永远测的是 320（第一版这么失败过，7 条红里有 5 条是这个原因）。
  const dd = path.join(tmpdir(), 'mxj-real-lib')
  mkdirSync(ud, { recursive: true })
  writeFileSync(path.join(ud, 'window-state.json'), JSON.stringify({ x: 0, y: 0, width: 1722, height: 1040, maximized: false }))

  proc = spawn(ELECTRON, [ROOT, '--debug-port=' + PORT, '--data-dir=' + dd, '--user-data-dir=' + ud], { env, stdio: 'ignore' })
  let list = null
  for (let i = 0; i < 120; i++) { try { const r = await fetch('http://127.0.0.1:' + PORT + '/json'); const j = await r.json(); if (j && j.length) { list = j; break } } catch (e) {} await sleep(300) }
  if (!list) throw new Error('debug port 没起来')
  const page = list.find((x) => x.type === 'page' && /index\.html/.test(x.url)) || list.find((x) => x.type === 'page')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  for (let i = 0; i < 100; i++) { if (await ev("!!document.getElementById('mxj-h-left')")) break; await sleep(300) }
  await sleep(2600)

  console.log('=== 1. 右栏 166：设置菜单要能读 ===')
  await dragRightTo(166)
  const n = JSON.parse(await ev(READ))
  console.log('  DIAG ' + JSON.stringify(n))
  t('前提：菜单项渲染出来了', n.heads.length >= 5, 'count=' + n.heads.length)
  // 横排/竖排用【宽 > 高】判，不写死像素。竖排时实测宽 15、高 58；横排是 44x19。
  t('R1 标题没有竖排（每个都是宽 > 高）',
    n.heads.every((h) => h.w > h.h), JSON.stringify(n.heads.map((h) => h.t + ':' + h.w + 'x' + h.h)))
  t('R2 说明文字在窄栏里不显示', n.heads.filter((h) => h.hasSub).every((h) => h.subShown === false),
    JSON.stringify(n.heads.map((h) => h.t + ':' + h.hasSub + '/' + h.subShown)))
  t('R3 右栏宽度就是用户设的 166，没有被抬到 320', Math.abs(n.railVar - 166) < 1, '--mxj-right=' + n.railVar)
  t('R4 聊天区没被挤（窗口 − 455 − 166）', Math.abs(n.chatW - (n.winW - 455 - 166)) <= 2,
    'chatW=' + n.chatW + ' 期望 ' + (n.winW - 455 - 166))
  t('R5 窄栏标记挂上了', n.narrow === true, 'narrow=' + n.narrow)

  console.log('=== 2. 反例：把窄栏标记摘掉，同一条判据必须红 ===')
  await ev("document.body.classList.remove('mxj-rail-narrow');'ok'")
  await sleep(400)
  const bad = JSON.parse(await ev(READ))
  console.log('  DIAG ' + JSON.stringify(bad.heads.map((h) => h.t + ':' + h.w + 'x' + h.h)))
  t('R6 反例：没有窄栏标记时，标题必须变成竖排（否则 R1 不测任何东西）',
    bad.heads.some((h) => h.h > h.w), JSON.stringify(bad.heads.map((h) => h.w + 'x' + h.h)))
  await ev("document.body.classList.add('mxj-rail-narrow');'ok'")
  await sleep(300)

  console.log('=== 3. 右栏 320：说明文字要回来 ===')
  await dragRightTo(320)
  const w = JSON.parse(await ev(READ))
  console.log('  DIAG ' + JSON.stringify(w.heads))
  // ⚠️ 只对【本来就有说明文字】的项断言。"角色列表"这类本来就没有 .di-sub，
  //    拿它当"应该显示"会假红（第一次就是这么红的）。
  t('R7 宽栏里说明文字重新显示', w.heads.filter((h) => h.hasSub).every((h) => h.subShown === true),
    JSON.stringify(w.heads.map((h) => h.t + ':' + h.hasSub + '/' + h.subShown)))
  t('R8 宽栏里标题仍然横排', w.heads.every((h) => h.h < 30), JSON.stringify(w.heads.map((h) => h.h)))
  t('R9 宽栏不加窄栏标记', w.narrow === false, 'narrow=' + w.narrow)
}

main().then(() => { try { ws.close() } catch {} try { proc.kill() } catch {} try { rmSync(rootDir, { recursive: true, force: true }) } catch {}
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0) })
  .catch((e) => { console.error('\nERR ' + e.message); try { proc.kill() } catch {} try { rmSync(rootDir, { recursive: true, force: true }) } catch {} process.exit(1) })
