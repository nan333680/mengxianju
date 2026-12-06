// e2e-input-height.mjs —— 输入框高度的回归网（R13 ①）
//
// 防的是这个：一条把【用户可调参数】钉死的 CSS 下限。
// 0.0.10-20 之前 desktop.css 里有一句 #input{ min-height:85px !important }，
// 把「写字台 → 输入框行数」整个设置压死了 —— 设 1 行还是 85px。
// 空框 scrollHeight 只有约 43，永远小于 85，所以任何档位都是 85。
// 删掉之后如果谁再把它加回来，这条会红。
//
// 用法：node desktop/tools/e2e-input-height.mjs
// 自包含：自己起一个 --hidden 实例（种子数据，不碰真实库），测完关掉。
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const PORT = 9333
const rootDir = mkdtempSync(path.join(tmpdir(), 'mxj-e2e-h-'))
// ⚠️ user-data-dir 和 data-dir 【必须分开】：放同一个目录时实测 Chromium 会报
//    "Unable to move the cache: 拒绝访问"，然后页面根本加载不出来（body 里只剩
//    desktop-view.js 注入的东西，#view-drawer / #input 全没有）。
const dataDir = path.join(rootDir, 'dd')
const userDir = path.join(rootDir, 'ud')

let pass = 0, fail = 0
const t = (n, ok, ex = '') => {
  if (ok) { pass++; console.log('  OK   ' + n) }
  else { fail++; console.log('  FAIL ' + n + (ex ? '  -> ' + ex : '')) }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const env = Object.assign({}, process.env)
delete env.ELECTRON_RUN_AS_NODE   // 否则 electron.exe 会当纯 node 跑，窗口根本不开

let proc = null
let ws = null
let msgId = 0

function evaluate(expression) {
  return new Promise((resolve, reject) => {
    const id = ++msgId
    const onMsg = (ev) => {
      let m = null
      try { m = JSON.parse(ev.data) } catch (e) { return }
      if (m.id !== id) return
      ws.removeEventListener('message', onMsg)
      if (m.error) return reject(new Error(JSON.stringify(m.error)))
      const r = m.result || {}
      if (r.exceptionDetails) return reject(new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception || {}).description || ''))
      resolve(r.result ? r.result.value : undefined)
    }
    ws.addEventListener('message', onMsg)
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }))
  })
}

async function waitPort() {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch('http://127.0.0.1:' + PORT + '/json')
      const list = await res.json()
      if (Array.isArray(list) && list.length) return list
    } catch (e) { /* 还没起来 */ }
    await sleep(300)
  }
  throw new Error('debug port ' + PORT + ' 没起来')
}

async function waitFor(sel, ms) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    const raw = await evaluate("JSON.stringify({ok: !!document.querySelector('" + sel + "'), head: document.body.innerHTML.slice(0, 60)})")
    const o = JSON.parse(raw)
    if (o.ok) return true
    // 启动失败页（app.js 的 boot 挂了）时，body 会被换成一句红字，
    // 这时再等下去只会超时并报「壳没搭起来」—— 那是个误导人的错误信息。
    // 实测最常见的原因是【同时开了第二个实例】：两个进程抢 IndexedDB / 磁盘缓存，
    // 第二个会在 boot 阶段 UnknownError: Internal error. 即使 user-data-dir 已分开。
    if (String(o.head).indexOf('启动失败') >= 0) {
      throw new Error('页面启动失败（多半是同时开了另一个实例，先把它们关掉）：' + o.head)
    }
    await sleep(300)
  }
  return false
}

async function main() {
  proc = spawn(ELECTRON, [
    ROOT, '--debug-port=' + PORT, '--hidden', '--size=1400x900',
    '--user-data-dir=' + userDir, '--data-dir=' + dataDir,
  ], { env, stdio: 'ignore' })

  const list = await waitPort()
  const page = list.find((x) => x.type === 'page' && /index\.html/.test(x.url)) || list.find((x) => x.type === 'page')
  if (!page) throw new Error('没有 page target')

  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws open failed')) })

  // 等桌面端把壳搭完再动手。固定 sleep 不可靠：首次启动要建 IndexedDB，
  // 实测偶尔 2.5 秒时 #view-drawer 还没进 DOM，setRailView 直接 null.classList。
  const ok1 = await waitFor('#input', 20000)
  const ok2 = await waitFor('#view-drawer', 20000)
  const ok3 = await waitFor('#mxj-pose', 20000)
  if (!ok1 || !ok2 || !ok3) throw new Error('壳没搭起来 input=' + ok1 + ' drawer=' + ok2 + ' pose=' + ok3)
  await sleep(400)

  console.log('=== 1. 那句 85 不在了（默认 3 行档）===')
  const base = await evaluate("JSON.stringify((()=>{const e=document.getElementById('input');const c=getComputedStyle(e);return {minH:c.minHeight,h:c.height,clientH:e.clientHeight}})())")
  const b = JSON.parse(base)
  t('getComputedStyle(#input).minHeight !== 85px', b.minH !== '85px', b.minH)
  // style.css 的 min-height 仍是 42（手机端用）；桌面端 JS 不再依赖它 ——
  // 现在写在 style.height 上（1 行 43），min-height 42 只是个不会触发的兜底。
  t('style.css 的 min-height 仍是 42（桌面端已改由 style.height 精确控制）', b.minH === '42px', b.minH)

  console.log('=== 2. 切到 1 行档：框真的变矮 ===')
  // 先清空：--hidden 的测试库是跨运行复用的，上一轮 §4 打进去的 8 行字会留在草稿里，
  // 被启动时的 restoreDraft 填回来 —— 不清的话「空框不出滚动条」那条量的是有字的框。
  await evaluate("JSON.stringify((()=>{const e=document.getElementById('input');e.value='';e.dispatchEvent(new Event('input',{bubbles:true}));return 'ok'})())")
  await sleep(400)
  // 用右栏的公开入口展开设置面板（#btn-settings 在 --hidden 下不一定挂得上，
  // setRailView 是桌面端自己的唯一入口，等价于用户点 ⚙）。
  const opened = await evaluate("(async()=>{const p=window.__mxjPose;if(!p||!p.setRailView)return 'nopose';await p.setRailView('settings');return 'ok'})()")
  if (opened !== 'ok') throw new Error('右栏没展开：' + opened)
  // 菜单是 app.js 的 renderDrawerMenu 画的，bindEvents 没跑完时 ⚙ 上还没有 onclick。
  // setRailView 内部有一次 300ms 重试，所以这里等它画出来即可。
  const menuOk = await waitFor('#drawer-menu .drawer-item', 12000)
  if (!menuOk) throw new Error('抽屉菜单没画出来')
  const clicked = await evaluate("JSON.stringify((()=>{const it=[...document.querySelectorAll('#drawer-menu .drawer-item')].find(e=>e.dataset.wbDrawer==='settings');if(!it)return 'nomenu';it.click();return 'ok'})())")
  if (JSON.parse(clicked) !== 'ok') throw new Error('设置菜单项没找到：' + clicked)
  await sleep(1200)
  const setOne = await evaluate("JSON.stringify((()=>{const s=document.getElementById('s-input-h');if(!s)return 'nosseg';const b=[...s.querySelectorAll('button')].find(x=>x.textContent.trim().replace(/\\s/g,'')==='1行');if(!b)return 'nobtn';b.click();return 'ok'})())")
  if (JSON.parse(setOne) !== 'ok') throw new Error('1 行档按钮没找到：' + setOne)
  await sleep(800)

  const one = await evaluate("JSON.stringify((()=>{const e=document.getElementById('input');const c=getComputedStyle(e);const before=e.scrollTop;e.scrollTop=e.scrollHeight;const at=e.scrollTop;e.scrollTop=before;return {clientH:e.clientHeight,cssH:c.height,minH:c.minHeight,scrollH:e.scrollHeight,oy:c.overflowY,overflow:e.scrollHeight>e.clientHeight+1,canScroll:at>0}})())")
  const o = JSON.parse(one)
  t('I1：1 行档空框 clientHeight < 50', o.clientH < 50, 'clientH=' + o.clientH)
  // 这条是用户报的那条：「没打字的情况下，设为一行，输入框右边不该有那条进度条」。
  // 以前 min-height 42 比一行文字(43)矮 1px，空框也溢出 → 滚动条常驻。
  t('I1：1 行档空框不出滚动条', !o.overflow, 'scrollH=' + o.scrollH + ' clientH=' + o.clientH)

  console.log('=== 3. I2：1 行档打 5 行字，框不长大且能滚 ===')
  const typed = await evaluate("JSON.stringify((()=>{const e=document.getElementById('input');e.focus();e.value=['一','二','三','四','五'].join('\\n');e.dispatchEvent(new Event('input',{bubbles:true}));return 'ok'})())")
  if (JSON.parse(typed) !== 'ok') throw new Error('打字失败')
  await sleep(600)
  const o2 = JSON.parse(await evaluate("JSON.stringify((()=>{const e=document.getElementById('input');const c=getComputedStyle(e);const before=e.scrollTop;e.scrollTop=e.scrollHeight;const at=e.scrollTop;e.scrollTop=before;return {clientH:e.clientHeight,scrollH:e.scrollHeight,oy:c.overflowY,overflow:e.scrollHeight>e.clientHeight+1,canScroll:at>0}})())"))
  t('I2：打 5 行后 clientHeight 仍 < 50（没被下限顶回去）', o2.clientH < 50, 'clientH=' + o2.clientH)
  t('I2：内容超出并且能滚到底', o2.overflow && o2.canScroll, 'overflow=' + o2.overflow + ' canScroll=' + o2.canScroll)

  console.log('=== 4. I3：切回 3 行档，打满应为 85（回归，防删过头）===')
  await evaluate("JSON.stringify((()=>{const s=document.getElementById('s-input-h');const b=[...s.querySelectorAll('button')].find(x=>x.textContent.trim().replace(/\\s/g,'')==='3行');if(!b)return 'nobtn';b.click();return 'ok'})())")
  await sleep(700)
  await evaluate("JSON.stringify((()=>{const e=document.getElementById('input');e.value=Array.from({length:8},(_,i)=>'第'+(i+1)+'行').join('\\n');e.dispatchEvent(new Event('input',{bubbles:true}));return 'ok'})())")
  await sleep(600)
  const o3 = JSON.parse(await evaluate("JSON.stringify((()=>{const e=document.getElementById('input');return {clientH:e.clientHeight,scrollH:e.scrollHeight,cssH:e.style.height}})())"))
  // 85 = 3×21 + 22（行高 21、padding 20、border 2）—— 这是【推出来的目标值】。
  // 上一版这里写 120，那只是「删掉 min-height:85 之后量到的现状」，
  // 拿它当验收标准等于把 bug 合法化（见 docs/判据三问.md 第四问）。
  const diag = JSON.parse(await evaluate("JSON.stringify((()=>{const e=document.getElementById('input');const c=getComputedStyle(e);return {lh:c.lineHeight,fs:c.fontSize,pt:c.paddingTop,pb:c.paddingBottom,bt:c.borderTopWidth,bb:c.borderBottomWidth,sh:e.scrollHeight,maxpx:getComputedStyle(e.parentElement).getPropertyValue('--input-max')}})())"))
  console.log('  DIAG', JSON.stringify(diag))
  t('I3：3 行档打满 = 85（style.height）', Math.round(parseFloat(o3.cssH)) === 85, 'style.height=' + o3.cssH)
  t('I3：3 行档 clientHeight ≈ 83（85 减两条 1px 边框）', o3.clientH >= 81 && o3.clientH <= 85, 'clientH=' + o3.clientH)
}

function cleanup() {
  try { if (ws) ws.close() } catch (e) {}
  try { if (proc) proc.kill() } catch (e) {}
  try { rmSync(rootDir, { recursive: true, force: true }) } catch (e) {}
}

main()
  .then(() => {
    cleanup()
    console.log('\n' + pass + ' passed, ' + fail + ' failed')
    process.exit(fail ? 1 : 0)
  })
  .catch((e) => {
    cleanup()
    console.error('\nERROR: ' + ((e && e.message) || e))
    process.exit(1)
  })
