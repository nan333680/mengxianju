// e2e-hit-test.mjs —— 全屏页的返回键到底能不能点（elementFromPoint 命中测试）
//
// 为什么要有这一套：41 交付过一版「进全屏页退不出来」——
//   #view-chars 是 grid item，position:relative + z-index:auto ⇒ 不创建层叠上下文
//   ⇒ 它内部 .topbar 的 z-index:10 逃到根层 ⇒ 盖住全屏页(z-index:2)左上角的返回键。
//   用户点返回没反应，等于卡死。肉眼看不出来：按钮画着，就是点不到。
// 这类回归【只有命中测试能咬住】：截图看不出，computed style 也看不出。
//
// 每条判据都配了反例：把 z-index 注入回 auto，同一条必须红。
//
// 用法：node desktop/tools/e2e-hit-test.mjs          （MXJ_PACKAGED=<exe 目录> 打打包版）
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PACKAGED = process.env.MXJ_PACKAGED || ''
const EXE = PACKAGED ? path.join(PACKAGED, '梦弦居.exe') : path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const LAUNCH = PACKAGED ? [] : [ROOT]
const PORT = 9471
const work = mkdtempSync(path.join(tmpdir(), 'mxj-hit-'))
const DD = path.join(work, 'dd'), UD = path.join(work, 'ud')
mkdirSync(DD, { recursive: true }); mkdirSync(UD, { recursive: true })
writeFileSync(path.join(UD, 'window-state.json'), JSON.stringify({ x: 0, y: 0, width: 1722, height: 1040, maximized: false }))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let pass = 0, fail = 0
const t = (name, cond, detail) => { if (cond) { pass++; console.log('  OK   ' + name) } else { fail++; console.log('  FAIL ' + name + (detail ? '  ← ' + detail : '')) } }
const env = Object.assign({}, process.env); delete env.ELECTRON_RUN_AS_NODE
const proc = spawn(EXE, LAUNCH.concat(['--debug-port=' + PORT, '--data-dir=' + DD, '--user-data-dir=' + UD]), { env, stdio: 'ignore' })
let ws = null, msgId = 0
function raw(m, p) { return new Promise((res, rej) => { const id = ++msgId
  const on = (e) => { let x = null; try { x = JSON.parse(e.data) } catch (q) { return }
    if (x.id !== id) return; ws.removeEventListener("message", on)
    if (x.error) return rej(new Error(JSON.stringify(x.error))); res(x.result) }
  ws.addEventListener('message', on); ws.send(JSON.stringify({ id, method: m, params: p || {} })) }) }
const ev = (e) => raw('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })
  .then((r) => { if (r && r.exceptionDetails) throw new Error(String(r.exceptionDetails.text || 'eval threw')); return r && r.result ? r.result.value : undefined })
const click = async (x, y) => {
  await raw('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await raw('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
}

// 命中探针。拼成一行 —— CDP 传的是表达式字符串，带换行容易踩到转义。
const PROBE = [
  "JSON.stringify((function(){",
  "var act=(document.querySelector('.view.active')||{}).id;",
  "var host=document.querySelector('.view.active');",
  "if(!host) return {err:'no-active-view'};",
  "var bar=host.querySelector('.topbar')||host;",
  "var btn=bar.querySelector('[id*=back]')||bar.querySelector('.back-btn')||bar.querySelector('button');",
  "if(!btn) return {act:act, err:'no-back-btn'};",
  "var r=btn.getBoundingClientRect();",
  "if(r.width<1||r.height<1) return {act:act, err:'back-btn-invisible'};",
  "var cx=Math.round(r.left+r.width/2), cy=Math.round(r.top+r.height/2);",
  "var hit=document.elementFromPoint(cx,cy);",
  "function d(e){ if(!e) return 'null'; var c2=(e.className&&e.className.toString)?e.className.toString():''; return e.tagName+(e.id?'#'+e.id:'')+(c2?'.'+c2.split(' ')[0]:'') }",
  "var inVp = cx>=0&&cy>=0&&cx<window.innerWidth&&cy<window.innerHeight;",
  "return {act:act, rect:[Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)], pt:[cx,cy], hit:d(hit), inViewport:inVp, ok: !!(hit && (hit===btn || btn.contains(hit)))};",
  "})())"
].join('')

async function openDrawer() {
  await ev("(function(){var b=document.getElementById('btn-settings');if(b){b.click();return 'clicked'}return 'no-btn'})()")
  for (let i = 0; i < 40; i++) { if (await ev("document.querySelectorAll('[data-wb-drawer]').length >= 5")) return true; await sleep(100) }
  return false
}
async function openPage(key) {
  const expr = "JSON.stringify((function(){var it=[...document.querySelectorAll('[data-wb-drawer]')].find(function(e){return e.dataset.wbDrawer==='" + key + "'});if(!it) return {err:'no-item'};it.click();return {ok:1}})())"
  return await ev(expr)
}
async function settled() {
  const railW = async () => await ev("(function(){var r=document.getElementById('mxj-pose');return r?Math.round(r.getBoundingClientRect().width*10)/10:-1})()")
  let last = -2, same = 0
  for (let i = 0; i < 120; i++) { const w = await railW(); if (w > 100 && w === last) same++; else same = 0; last = w; if (same >= 3) return; await sleep(250) }
}
async function reloadAndWait() {
  await raw('Page.reload', {})
  await sleep(400)
  for (let i = 0; i < 80; i++) { if (await ev('!!document.getElementById("mxj-h-left")')) break; await sleep(150) }
  await settled()
}

// 只列【桌面端真的会整页盖住主界面】的那些。connect / read / scene 在 ≥900 下走右栏，
// 打开后 active 不变 —— 把它们当全屏页测，红了也是用例的错，不是产品的错。
const KEYMAP = { settings: 'view-settings', mine: 'view-mine', about: 'view-about', worldbook: 'view-worldbook', shelf: 'view-shelf' }

async function main() {
  let list = null
  for (let i = 0; i < 150; i++) { try { const j = await (await fetch('http://127.0.0.1:' + PORT + '/json')).json(); if (j && j.length) { list = j; break } } catch (e) {} await sleep(300) }
  if (!list) throw new Error('debug port 没起来')
  const page = list.find((x) => x.type === 'page' && /index\.html/.test(x.url)) || list.filter((x) => x.type === 'page').pop()
  ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  for (let i = 0; i < 120; i++) { if (await ev('!!document.getElementById("mxj-h-left")')) break; await sleep(300) }
  await settled()
  const iw = await ev('window.innerWidth')
  t('前提：窗口够宽（三栏布局）', iw >= 900, 'innerWidth=' + iw)

  let covered = 0
  for (const key of Object.keys(KEYMAP)) {
    await reloadAndWait()
    if (!(await openDrawer())) { t('前提：抽屉菜单渲染出来了（' + key + '）', false); continue }
    const res = JSON.parse(await openPage(key))
    if (res.err) { console.log('  跳过 ' + key + '（抽屉里没有这一项）'); continue }
    await sleep(700)
    // 前提：这一页真的被打开了。没打开就跳过 —— 别把"页面没切过去"算成"返回键坏了"。
    const act = await ev("(document.querySelector('.view.active')||{}).id")
    if (act !== KEYMAP[key]) { console.log('  跳过 ' + key + '（桌面端不是全屏页，active=' + act + '）'); continue }
    const p = JSON.parse(await ev(PROBE))
    if (p.err) { console.log('  跳过 ' + key + '（这一页没有返回键：' + p.err + '）'); continue }
    covered++
    t(key + ' 返回键在视口内', p.inViewport === true, 'pt=' + JSON.stringify(p.pt))
    t(key + ' 返回键能点中', p.ok === true, 'hit=' + p.hit + ' rect=' + JSON.stringify(p.rect))
    if (p.pt) {
      await click(p.pt[0], p.pt[1])
      await sleep(700)
      const after = await ev("(document.querySelector('.view.active')||{}).id")
      t(key + ' 点返回键真的退出了', after !== p.act, 'before=' + p.act + ' after=' + after)
    }
  }
  t('覆盖到至少 4 个全屏页（少了说明用例在空转）', covered >= 4, 'covered=' + covered)

  // 反例：注入 z-index:auto，命中必须变为失败
  await reloadAndWait()
  await openDrawer()
  await openPage('settings')
  await sleep(700)
  const good = JSON.parse(await ev(PROBE))
  await ev("(function(){var s=document.createElement('style');s.id='e2e-break';s.textContent='#view-chat,#view-chars,#view-drawer{z-index:auto !important}';document.head.appendChild(s);return 1})()")
  await sleep(400)
  const bad = JSON.parse(await ev(PROBE))
  t('反例基线：修好时能点中', good.ok === true, 'hit=' + good.hit)
  t('反例：z-index 改回 auto 之后同一条必须点不到', bad.ok === false, 'hit=' + bad.hit)

  console.log('\n' + pass + ' passed, ' + fail + ' failed')
  if (fail) process.exitCode = 1
}

main()
  .then(() => { try { ws && ws.close() } catch (e) {} try { proc.kill() } catch (e) {} try { rmSync(work, { recursive: true, force: true }) } catch (e) {} process.exit(fail ? 1 : 0) })
  .catch((e) => { console.error('\nERR ' + ((e && e.message) || e)); try { proc.kill() } catch (q) {} try { rmSync(work, { recursive: true, force: true }) } catch (q) {} process.exit(1) })
