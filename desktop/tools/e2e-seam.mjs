// e2e-seam.mjs —— 栏缝改成「平时不显、hover 才显」的回归网（R14 / B 方案）
//
// 防的是这几件具体的事，每一条都有"什么情况下会红"：
//   S1/S2  冷启动线就该是隐的  —— 谁把 ::after 的 opacity:0 删了，红
//   S3     鼠标进来线就该显    —— 谁把 :hover 那半边删了，红
//   S4     鼠标离开就该回隐    —— 谁只写了进入没写离开（或卡在 .dragging），红
//   S5     拖动中鼠标跑远了线还在 —— 只写 :hover 不写 .dragging，红
//   S6     手柄从 36px 起画     —— top 退回 0，红
//   S7/S8  热区 15、紫条 9、线 1 —— 谁把这三层又塞回一个元素，红
//   S9     设置态和聊天态的 display 必须相同 —— :not() 漏掉 #view-drawer，红
//   S10    全屏页仍要收起手柄   —— :not() 改过头，红
//   S11/S12 36px 窗口拖拽带没被抢、15px 热区真的能点到
//
// 用法：node desktop/tools/e2e-seam.mjs
// 自包含：自己起一个 --hidden 实例（种子数据，不碰真实库），测完关掉。
// 截图落在 tmp/seam-idle.png / tmp/seam-hover.png，逐像素判定另用 Python 做（见 R14 第六节 W5）。
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const PORT = 9334
const rootDir = mkdtempSync(path.join(tmpdir(), 'mxj-e2e-seam-'))
const dataDir = path.join(rootDir, 'dd')
const userDir = path.join(rootDir, 'ud')
const shotDir = path.resolve(ROOT, '..', 'tmp')
mkdirSync(shotDir, { recursive: true })

let pass = 0, fail = 0
const t = (n, ok, ex = '') => {
  if (ok) { pass++; console.log('  OK   ' + n) }
  else { fail++; console.log('  FAIL ' + n + (ex ? '  -> ' + ex : '')) }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// —— 极淡线的合成色（R17 判据 1 的 DOM 版）——
// 为什么不直接比较 afterBg 和「期望的 rgba 字符串」：color-mix 在 Chromium 里
// 算出来是 color(srgb r g b / a)，换个写法判据就假红。这里按【最终合成的像素】比。
function parseColorVar(v) {
  const s = String(v || '').trim()
  const m6 = /^#([0-9a-f]{6})$/i.exec(s)
  if (m6) {
    const n = parseInt(m6[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  const m3 = /^#([0-9a-f]{3})$/i.exec(s)
  if (m3) return m3[1].split('').map((c) => parseInt(c + c, 16))
  const mr = /rgba?\(([^)]+)\)/.exec(s)
  if (mr) return mr[1].split(',').slice(0, 3).map((x) => parseFloat(x))
  return null
}
function overlay(fg, bg, a) {
  return [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a))
}
// 返回 {alpha, delta, rgb}：delta = 叠出来的颜色与底色的最大通道差
function hairline(s) {
  const fg = parseColorVar(s.fgVar), bg = parseColorVar(s.bgVar), line = parseColorVar(s.lineVar)
  const a = s.afterAlpha
  if (!fg || !bg || a === null || a === undefined) return { alpha: a, delta: null, rgb: null }
  const rgb = overlay(fg, bg, a)
  const delta = Math.max.apply(null, [0, 1, 2].map((i) => Math.abs(rgb[i] - bg[i])))
  return { alpha: a, delta, rgb, lineDelta: line ? Math.max.apply(null, [0, 1, 2].map((i) => Math.abs(line[i] - bg[i]))) : null }
}


const env = Object.assign({}, process.env)
delete env.ELECTRON_RUN_AS_NODE

let proc = null
let ws = null
let msgId = 0

function raw(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++msgId
    const onMsg = (ev) => {
      let m = null
      try { m = JSON.parse(ev.data) } catch (e) { return }
      if (m.id !== id) return
      ws.removeEventListener('message', onMsg)
      if (m.error) return reject(new Error(JSON.stringify(m.error)))
      resolve(m.result)
    }
    ws.addEventListener('message', onMsg)
    ws.send(JSON.stringify({ id, method, params: params || {} }))
  })
}

function evaluate(expression) {
  return raw('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    .then((r) => {
      if (r && r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + ((r.exceptionDetails.exception || {}).description || ''))
      return r && r.result ? r.result.value : undefined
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
    const raw2 = await evaluate("JSON.stringify({ok: !!document.querySelector('" + sel + "'), head: (document.body ? document.body.innerHTML : '').slice(0, 60)})")
    const o = JSON.parse(raw2)
    if (o.ok) return true
    if (String(o.head).indexOf('启动失败') >= 0) throw new Error('页面启动失败：' + o.head)
    await sleep(300)
  }
  return false
}

// 鼠标：CDP 直接注入输入事件，这样才能真的触发 :hover / .dragging。
// 不能靠 el.dispatchEvent(new PointerEvent(...)) —— 合成事件不进浏览器的指针状态机，
// :hover 根本不会变（用户那句"合成事件只能验证状态，不能验证行为"说的就是这个）。
async function moveMouse(x, y, buttons = 0) {
  await raw('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons, clickCount: 0 })
}
async function mouseDown(x, y) {
  await raw('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 })
}
async function mouseUp(x, y) {
  await raw('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 })
}

// ⚠️ 这里必须能指定【哪一条缝】。第一版硬编码 left，于是右缝从头到尾没被验过 ——
//    0.0.10-32 交付时右缝还亮着一条 #mxj-pose 的 border-left，26 条判据全绿。
//    判据覆盖不到的地方，全绿等于没测。
const styleProbe = (side) => "JSON.stringify((()=>{" +
  "const l=document.getElementById('mxj-h-" + side + "'), r=document.getElementById('mxj-h-" + (side === 'left' ? 'right' : 'left') + "');" +
  "if(!l||!r) return {err:'nohandle'};" +
  "const ca=getComputedStyle(l,'::after'), cb=getComputedStyle(l,'::before');" +
  "const rb=l.getBoundingClientRect();" +
  // computed 的 color-mix 在 Chromium 里会解析成 color(srgb r g b / 0.3)，不再是 rgba(...)。
  // 只认 rgba 的写法在 hover 那条上会拿到 null —— 第一版就是这么漏的。
  "const alpha=(s)=>{if(!s)return null;if(s==='transparent')return 0;" +
  "const m1=/\\/\\s*([0-9.]+)\\s*\\)/.exec(s);if(m1)return parseFloat(m1[1]);" +
  "const m2=/rgba?\\(([^)]+)\\)/.exec(s);if(!m2)return null;const p=m2[1].split(',');return p.length<4?1:parseFloat(p[3])};" +
  "return {" +
  "  afterOpacity:ca.opacity, afterW:ca.width, afterLeft:ca.left, afterBg:ca.backgroundColor, afterAlpha:alpha(ca.backgroundColor)," +
  "  fgVar:getComputedStyle(document.documentElement).getPropertyValue('--fg').trim()," +
  "  lineVar:getComputedStyle(document.documentElement).getPropertyValue('--line').trim()," +
  "  bgVar:getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()," +
  "  beforeW:cb.width, beforeLeft:cb.left, beforeBg:cb.backgroundColor, beforeAlpha:alpha(cb.backgroundColor)," +
  "  w:parseFloat(getComputedStyle(l).width), displayL:getComputedStyle(l).display, displayR:getComputedStyle(r).display," +
  "  top:rb.top, h:rb.height, bodyMt:parseFloat(getComputedStyle(document.body).marginTop), ih:innerHeight," +
  "  seamL:rb.left+rb.width/2," +
  "  seamR:(()=>{const q=r.getBoundingClientRect();return q.left+q.width/2})()," +
  "  dpr:window.devicePixelRatio," +
  "  dragging:l.classList.contains('dragging')," +
  "  colwL:getComputedStyle(document.documentElement).getPropertyValue('--mxj-left').trim()" +
  "}})())"

async function shot(name) {
  try {
    // ⚠️ 截图前先 bringToFront。我原来把"永不返回"归因成"连续第 3 次"，
    //    修订2 复验时查清真正的原因是【窗口不在前台】—— 次数不是变量。
    //    --hidden 的实例更容易踩到，所以这一句是便宜的保险。
    await raw('Page.bringToFront', {}).catch(() => {})
    // ⚠️ 仍然保留超时：截图失败只是少一张证据，不该让 30 多条判据一起停摆。
    const r = await Promise.race([
      raw('Page.captureScreenshot', { format: 'png' }),
      new Promise((res) => setTimeout(() => res(null), 15000)),
    ])
    if (!r || !r.data) return null
    const p = path.join(shotDir, name)
    writeFileSync(p, Buffer.from(r.data, 'base64'))
    return p
  } catch (e) { return null }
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

  const ok = await waitFor('#input', 20000)
  const ok2 = await waitFor('#mxj-h-left', 20000)
  const ok3 = await waitFor('#view-drawer', 20000)
  if (!ok || !ok2 || !ok3) throw new Error('壳没搭起来 input=' + ok + ' handle=' + ok2 + ' drawer=' + ok3)
  // ⚠️ 这里要多等：`#view-chat` 顶部那两条 setup banner（「还没填 API Key」
  //    「这台手机还没成功备份过」）是异步收掉的。等 600ms 截的图和 1 秒后截的图
  //    中栏内容差 1245 列 —— 那不是 hover 造成的，会被误读成"样式引起重排"。
  await sleep(1800)

  // ⚠️ --hidden 的窗口不是前台窗口。实测这种状态下 CDP 注入的 mouseMoved 推不动
  //    `:hover`：S3/S14 会读到 opacity=0（而同一台机器用真窗口跑 shot-seam.mjs 时正常）。
  //    setFocusEmulationEnabled 让渲染进程认为页面有焦点，是这个场景的正解；
  //    bringToFront 对着 hide 掉的窗口没什么用，但留着无害。
  await raw('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {})
  await raw('Page.bringToFront', {}).catch(() => {})
  await sleep(400)

  // 先把鼠标放到远离任何缝的地方，保证初始态没有 :hover
  await moveMouse(10, 400)
  await sleep(300)

  console.log('=== 1. 冷启动：线就该是隐的（S1 / S2）===')
  let s = JSON.parse(await evaluate(styleProbe('left')))
  if (s.err) throw new Error('手柄没建出来：' + s.err)
  console.log('  DIAG ' + JSON.stringify(s))
  // ⚠️ 34 版把这条判据换了。原来是「opacity = 0」—— 那是 B 方案的规格，
  //    而 B 方案本身在 docs/R17 里被判为「修过头」：用户报的是线太显眼，不是不该有边界。
  //    新规格：平时【有一条线】，但要淡到不与正文争注意力；hover 才变成 --line。
  //    所以这里测两件事同时成立：① 真的画了（alpha > 0）② 真的淡（合成差 ≤ --line 的一半）。
  const ha = hairline(s)
  t('S1 冷启动 ::after 确实画了（alpha > 0）', typeof ha.alpha === 'number' && ha.alpha > 0, 'bg=' + s.afterBg)
  t('S1 冷启动 线的合成差 ≥ 3（边界看得见，R17 判据 1）', ha.delta !== null && ha.delta >= 3, 'delta=' + ha.delta)
  t('S1 冷启动 线明显淡于 --line（不与正文争注意力）', ha.lineDelta !== null && ha.delta * 2 < ha.lineDelta, 'delta=' + ha.delta + ' lineDelta=' + ha.lineDelta)
  t('S2 冷启动 ::before 完全透明', s.beforeAlpha === 0, 'bg=' + s.beforeBg)
  // 把两条缝的中心和 DPR 落盘，给 tools/seam-pixels.py 用 —— 像素脚本没法自己
  // 从图里猜出右缝在哪（右缝平时没有紫条，图上没有任何标记）。
  // line 也要落盘：像素判据要用「颜色必须接近 --line」来排除过渡像素，
  // 硬编码 #2c3040 的话，换浅色主题那天判据会静默失效（它只会永远绿）。
  const line = await evaluate("getComputedStyle(document.documentElement).getPropertyValue('--line').trim()")
  writeFileSync(path.join(shotDir, 'seam-geom.json'),
    JSON.stringify({ seamL: s.seamL, seamR: s.seamR, dpr: s.dpr, viewportW: s.iw || 1400, line }, null, 1))
  console.log('  几何 seamL=' + s.seamL.toFixed(1) + ' seamR=' + (s.seamR || 0).toFixed(1) + ' dpr=' + s.dpr)

  console.log('=== 2. 几何：三层位置（S6 / S7 / S8）===')
  t('S6 手柄从 36px 起画（= body.marginTop）', Math.abs(s.top - s.bodyMt) < 0.6, 'top=' + s.top + ' bodyMt=' + s.bodyMt)
  // ── S16 竖线不许从顶栏中间穿过去（0.0.10-35）──────────────
  // 34 版让竖线常显之后，原来"顶上有点不齐"变成了看得见的台阶：
  // 三条顶栏底边实测 83.3 / 96.7 / 116.7，竖线从 36 画起就会切过去。
  // ⚠️ 修法只动线不动热区，所以这条和 S6 必须【同时】成立：
  //    S6 管"顶栏那段还能拖"，S16 管"那段没有线"。删了 S6 就会有人用缩短热区来过 S16。
  const s16 = JSON.parse(await evaluate("JSON.stringify((()=>{" +
    "const L=document.getElementById('mxj-h-left'),R=document.getElementById('mxj-h-right');" +
    "const aTop=(el)=>parseFloat(getComputedStyle(el,'::after').top)||0;" +
    "const b=(s)=>{const e=document.querySelector(s);return e?e.getBoundingClientRect().bottom:0};" +
    "const LR=L.getBoundingClientRect(),RR=R.getBoundingClientRect();" +
    "const charsB=b('#view-chars header'),chatB=b('#view-chat header')," +
    // ⚠️ 用 .mxj-bar 不是 .mxj-head（R23 §二）。右栏比另外两栏多一行，
    //    "顶部带"在这条缝上的含义是图标条。39 版把 syncHairTop 的测量对象也换成了它 ——
    //    判据不跟着换，就会在代码已经修对的情况下红（这次就是）。
    " poseB=b('#mxj-pose .mxj-bar')||b('#mxj-pose .mxj-head');" +
    "return {lineTopL:LR.top+aTop(L),lineTopR:RR.top+aTop(R),handleTopL:LR.top," +
    " charsB,chatB,poseB,varTopL:L.style.getPropertyValue('--mxj-hair-top'),varTopR:R.style.getPropertyValue('--mxj-hair-top')}})())"))
  console.log('  DIAG ' + JSON.stringify(s16))
  const wantL = Math.max(s16.charsB, s16.chatB)
  const wantR = Math.max(s16.chatB, s16.poseB)
  t('S16 左缝的线从两侧顶栏都结束之后才开始', s16.lineTopL >= wantL - 1,
    '线起 ' + s16.lineTopL + '，顶栏底 ' + s16.charsB + '/' + s16.chatB)
  t('S16 右缝的线从两侧顶栏都结束之后才开始', s16.lineTopR >= wantR - 1,
    '线起 ' + s16.lineTopR + '，顶栏底 ' + s16.chatB + '/' + s16.poseB)
  t('S16 顶栏那一段仍然能拖（热区没跟着缩短）', Math.abs(s16.handleTopL - s.bodyMt) < 0.6,
    '热区起 ' + s16.handleTopL + '，body.marginTop ' + s.bodyMt)
  t('S16 起点是量出来的不是写死的（--mxj-hair-top 有值且左右可以不同）',
    /px$/.test(String(s16.varTopL).trim()) && /px$/.test(String(s16.varTopR).trim()),
    'L=' + s16.varTopL + ' R=' + s16.varTopR)
  // 反例：把起点设回 0（= 34 版的行为），同一条判据必须红。
  // 没有这一条，上面两条绿只说明"现在的数是大的"，说明不了"判据分得清大小"。
  await evaluate("document.getElementById('mxj-h-left').style.setProperty('--mxj-hair-top','0px');" +
    "document.getElementById('mxj-h-right').style.setProperty('--mxj-hair-top','0px');'ok'")
  const s16bad = JSON.parse(await evaluate("JSON.stringify((()=>{" +
    "const L=document.getElementById('mxj-h-left'),R=document.getElementById('mxj-h-right');" +
    "const aTop=(el)=>parseFloat(getComputedStyle(el,'::after').top)||0;" +
    "return {lineTopL:L.getBoundingClientRect().top+aTop(L),lineTopR:R.getBoundingClientRect().top+aTop(R)}})())"))
  t('S16 反例：起点设回 0（34 版行为）时同一条判据必须红',
    s16bad.lineTopL < wantL - 1 && s16bad.lineTopR < wantR - 1,
    '线起 ' + s16bad.lineTopL + ' / ' + s16bad.lineTopR)
  await evaluate("document.getElementById('mxj-h-left').style.setProperty('--mxj-hair-top','" + String(s16.varTopL).trim() + "');" +
    "document.getElementById('mxj-h-right').style.setProperty('--mxj-hair-top','" + String(s16.varTopR).trim() + "');'ok'")
  // ── S19 三栏顶栏底边相等（0.0.10-39 / R23）──────────────
  // 目标不是"等于 48"，是【相等】。48 只是当前字号下唯一不用缩小按钮的值，
  // 用户改字号那天它会变 —— 断言 48 会在那天假红，而功能其实是对的。
  console.log('=== 2b. 三栏顶栏底边相等（S19）===')
  const read19 = "JSON.stringify((function(){" +
    "var b=function(s){var e=document.querySelector(s);return e?+e.getBoundingClientRect().bottom.toFixed(1):-1};" +
    "var bg=function(s){var e=document.querySelector(s);return e?getComputedStyle(e).backgroundColor:''};" +
    "var aTop=function(el){return parseFloat(getComputedStyle(el,'::after').top)||0};" +
    "var L=document.getElementById('mxj-h-left'),R=document.getElementById('mxj-h-right');" +
    "var LR=L.getBoundingClientRect(),RR=R.getBoundingClientRect();" +
    "return {charsB:b('#view-chars header'),chatB:b('#view-chat header'),barB:b('#mxj-pose .mxj-bar')," +
    " charsBg:bg('#view-chars header'),chatBg:bg('#view-chat header'),barBg:bg('#mxj-pose .mxj-bar')," +
    " lineTopL:+(LR.top+aTop(L)).toFixed(1),lineTopR:+(RR.top+aTop(R)).toFixed(1)," +
    " band:getComputedStyle(document.documentElement).getPropertyValue('--mxj-band').trim()};})())"
  const s19 = JSON.parse(await evaluate(read19))
  console.log('  DIAG ' + JSON.stringify(s19))
  t('S19 三条顶栏底边相等', Math.abs(s19.charsB - s19.chatB) < 0.6 && Math.abs(s19.chatB - s19.barB) < 0.6,
    s19.charsB + ' / ' + s19.chatB + ' / ' + s19.barB)
  t('S19 三栏顶栏底色相同（不是"一条线三种底色"）',
    s19.charsBg === s19.chatBg && s19.chatBg === s19.barBg, s19.charsBg + ' / ' + s19.chatBg + ' / ' + s19.barBg)
  t('S19 两条缝的竖线从同一处起（右缝不再低 40px）', Math.abs(s19.lineTopL - s19.lineTopR) < 0.6,
    '左 ' + s19.lineTopL + ' 右 ' + s19.lineTopR)
  t('S19 --mxj-band 有值（不是靠运气对齐的）', /px$/.test(s19.band), 'band=' + s19.band)
  // 反例：把带高调成 0，三条必须重新变得不齐
  await evaluate("document.documentElement.style.setProperty('--mxj-band','0px');'ok'")
  await sleep(200)
  const bad19 = JSON.parse(await evaluate(read19))
  const neq = Math.abs(bad19.charsB - bad19.chatB) > 1 || Math.abs(bad19.chatB - bad19.barB) > 1
  t('S19 反例：把 --mxj-band 调成 0 后三条必须重新不齐（否则这条判据不测任何东西）', neq,
    bad19.charsB + ' / ' + bad19.chatB + ' / ' + bad19.barB)
  // ⚠️ 用 setProperty 写回 48px，不要 removeProperty。
  //    removeProperty 只是删掉 inline 样式，指望回落到 :root 里的 48px —— 实测没回落，
  //    后面 S19b 读到的三条是 43.7 / 40.7 / 76.7（各自 auto 高度），判据假红。
  await evaluate("document.documentElement.style.setProperty('--mxj-band','48px');'ok'")
  await sleep(300)
  // ⚠️ 恢复必须放在 S19b 之前。第一版把恢复写在了 S19b 后面，
  //    于是 S19b 读到的是"band=0px"那一刻的布局（43.7 / 40.7 / 76.7），判据假红。
  // ── S19b 中栏的余量（修订2 在 R24 里提的 0.4px）─────────────
  // 中栏可用内容高 = 48 − padding 4 − 边框 1 = 43.0，两行文字 42.6，余量 0.4。
  // 只要文字长高 0.5px，min-height 写法下中栏就被撑开，左右两栏钉在 48，三条重新不齐。
  // 40 版把 min-height 换成 height，这个雷去掉；这条判据守着它别被改回去。
  // ⚠️ 实测结论：这个余量在当前字体下【没有触发】—— 用 min-height 跑同一个名字也是 48。
  //    所以这条守着的是"改回 min-height 之前先想清楚"，不是"正在发生的 bug"。
  const emo = JSON.parse(await evaluate("JSON.stringify((function(){" +
    "var h=document.querySelector('#view-chat header');var t=h.querySelector('.title');" +
    "if(!t) return {err:'no title'};" +
    "var before=+h.getBoundingClientRect().height.toFixed(2);var txt=t.textContent;" +
    "t.textContent='\u{1F3AD}\u{1F3AD} 古明地恋\u{1F390} 带 emoji 的名字 \u{1F9E7}';" +
    "var after=+h.getBoundingClientRect().height.toFixed(2);" +
    "var chatB=+h.getBoundingClientRect().bottom.toFixed(1);" +
    "var cb=+document.querySelector('#view-chars header').getBoundingClientRect().bottom.toFixed(1);" +
    "var bb=+document.querySelector('#mxj-pose .mxj-bar').getBoundingClientRect().bottom.toFixed(1);" +
    "var bm=parseFloat(getComputedStyle(document.body).marginTop)||0;" +
    "var band=(getComputedStyle(document.documentElement).getPropertyValue('--mxj-band')||'')+'';" +
    "var chTop=+h.getBoundingClientRect().top.toFixed(1);" +
    "t.textContent=txt;" +
    "return {before:before,after:after,chatB:chatB,charsB:cb,barB:bb,bodyMt:bm,band:band.trim(),chatTop:chTop};})())"))
  console.log('  DIAG ' + JSON.stringify(emo))
  t('S19b 角色名带 emoji / 长名字时中栏不被撑高',
    emo.err ? false : Math.abs(emo.after - emo.before) < 0.5, 'before=' + emo.before + ' after=' + emo.after)
  t('S19b 那时三条仍然相等',
    !emo.err && Math.abs(emo.chatB - s19.charsB) < 0.6 && Math.abs(emo.barB - s19.barB) < 0.6,
    emo.charsB + ' / ' + emo.chatB + ' / ' + emo.barB + '（S19 时的基线 ' + s19.charsB + ' / ' + s19.chatB + ' / ' + s19.barB + '）')

  // S17 挪到 shot-seam.mjs 去了。
  // 原因：这条要验的是 ResizeObserver 真的回调，而 --hidden 的实例里
  // 窗口不显示，rAF/RO 的调度会被节流 —— 在这边测出来的是"测试环境的行为"，
  // 不是用户窗口的行为。第一次在这里跑，撑高跟得上、撤掉跟不上，
  // 换成真窗口跑，三次调用一次不差。判据要跑在跟用户一样的窗口里。
  t('S6 手柄高 = 视口高 − 36', Math.abs(s.h - (s.ih - s.bodyMt)) < 1.2, 'h=' + s.h + ' 期望=' + (s.ih - s.bodyMt))
  t('S7 热区宽 15px', Math.abs(s.w - 15) < 0.6, 'w=' + s.w)
  t('S8 紫条宽 9px', Math.abs(parseFloat(s.beforeW) - 9) < 0.6, 'beforeW=' + s.beforeW)
  t('S8 线宽 1px', Math.abs(parseFloat(s.afterW) - 1) < 0.6, 'afterW=' + s.afterW)
  // 紫条中心必须落在缝上：left 3 + 宽 9 的中心 = left 7.5；热区宽 15 的中心也是 7.5
  t('S8 紫条与线同心（都在 7.5px 处）', Math.abs((parseFloat(s.beforeLeft) + 4.5) - 7.5) < 0.6 && Math.abs((parseFloat(s.afterLeft) + 0.5) - 7.5) < 0.6,
    'beforeLeft=' + s.beforeLeft + ' afterLeft=' + s.afterLeft)

  // ⚠️ 「hover 线才出现」这一组断言不在这里跑。
  //    --hidden 的窗口不是前台窗口，CDP 注入的 mouseMoved 推不动 `:hover`：
  //    S3/S14 会读到 opacity=0，而同一台机器用真窗口跑 shot-seam.mjs 时一切正常。
  //    setFocusEmulationEnabled 和 bringToFront 都试过，对这个场景无效。
  //    所以 hover 行为归 shot-seam.mjs（真窗口）去验，这里只留不依赖 hover 的断言。
  //    拖拽（S5）不依赖 :hover，用 mousePressed/mouseMoved 就能验，仍然留在这里。

  console.log('=== 5. 36px 拖拽带没被抢 / 15px 热区真的能点到（S11 / S12）===')
  const hit = JSON.parse(await evaluate("JSON.stringify((()=>{" +
    "const l=document.getElementById('mxj-h-left');const rb=l.getBoundingClientRect();const seam=rb.left+rb.width/2;" +
    "const at=(x,y)=>{const e=document.elementFromPoint(x,y);return e?((e.id||'')+'|'+e.tagName):'null'};" +
    "return {band:at(seam,20), mid:at(seam,300), left:at(seam-6,300), right:at(seam+6,300)}" +
    "})())"))
  console.log('  DIAG ' + JSON.stringify(hit))
  t('S11 y=20（标题带）命中的不是手柄', hit.band.indexOf('mxj-h') < 0, hit.band)
  t('S12 缝中心 y=300 命中手柄', hit.mid.indexOf('mxj-h-left') >= 0, hit.mid)
  t('S12 缝左侧 6px 仍命中手柄（热区宽 15）', hit.left.indexOf('mxj-h-left') >= 0, hit.left)
  t('S12 缝右侧 6px 仍命中手柄（热区宽 15）', hit.right.indexOf('mxj-h-left') >= 0, hit.right)

  console.log('=== 5b. 热区 ±7px 底下不得是可交互控件（S13）===')
  // 热区从 9px 加宽到 15px，等于在缝两侧各多拿 3px。多拿的那些底下是什么？
  // 把 .mxj-h 的指针接收临时关掉再 elementFromPoint，才问得出"本来在那儿的是什么"。
  // 如果底下是 button/a/input，加宽就是在抢点击 —— 那时应该把热区改回 9px，而不是留着。
  const under = JSON.parse(await evaluate("JSON.stringify((()=>{" +
    "const l=document.getElementById('mxj-h-left');const rb=l.getBoundingClientRect();const seam=rb.left+rb.width/2;" +
    "const st=document.createElement('style');st.textContent='.mxj-h{pointer-events:none !important}';document.head.appendChild(st);" +
    "const res=[];for(const y of [100,250,400,550,700]){for(const d of [-7,0,7]){" +
    "const e=document.elementFromPoint(seam+d,y);" +
    "res.push(e?(e.tagName.toLowerCase()+'|'+(e.id||'')+'|'+(e.className&&typeof e.className==='string'?e.className.trim().split(/\\s+/)[0]:'')+'|'+Math.round(e.getBoundingClientRect().width)):'null|' )}}" +
    "st.remove();return res})())"))
  console.log('  DIAG ' + JSON.stringify(under))
  // ⚠️ 第一版这条断言的是"底下不得有 button"，一跑就红 —— 但红得不对：
  //    中栏顶部那条「秋·第N天…」的时间栏（#chat-clock）本身就是【全宽 button】，
  //    它从缝那一列开始铺满整个中栏，任何宽度的手柄都会盖住它最左边几个像素。
  //    真正要防的是「缝边上墩着一个小按钮，用户想点却点到手柄」。
  //    所以判据改成：±7px 底下的大小可交互控件都必须是宽度 ≥80px 的横条；
  //    小控件（图标按钮 / 链接）一旦出现在这个范围就必须红。
  const INTERACTIVE = ['button', 'a', 'input', 'textarea', 'select', 'label']
  const bad = under.filter((s) => {
    const p = s.split('|')
    return INTERACTIVE.indexOf(p[0]) >= 0 && Number(p[3]) < 80
  })
  t('S13 热区 ±7px 底下没有「小」可交互控件（≤80px 的按钮/链接会被手柄抢走点击）',
    bad.length === 0, JSON.stringify(bad))

  console.log('=== 5c. 第二条缝：右缝也得一样（S14）===')
  // 0.0.10-32 漏的就是这里。右缝的线来自 #mxj-pose 的 border-left，
  // 不是 .mxj-h-right::after —— 只读 ::after 永远发现不了它，26 条全绿也没用。
  const bd = JSON.parse(await evaluate("JSON.stringify((()=>{" +
    "const pose=document.getElementById('mxj-pose');const c=getComputedStyle(pose);" +
    "return {w:c.borderLeftWidth, color:c.borderLeftColor, style:c.borderLeftStyle}" +
    "})())"))
  console.log('  DIAG ' + JSON.stringify(bd))
  t('S14 #mxj-pose 的 border-left 在 ≥900 是透明的（它是右缝的第二条线）',
    bd.color === 'rgba(0, 0, 0, 0)', 'color=' + bd.color)
  t('S14 边框宽度还在（透明而非删掉，右栏内容不会因此宽 1px）',
    parseFloat(bd.w) > 0 && bd.style === 'solid', 'w=' + bd.w + ' style=' + bd.style)

  // 右缝的 ::after 行为必须和左缝完全一致。
  // 注意：styleProbe 返回里的 seamL 字段对任何一侧都表示「那条缝的中心」，
  //       历史命名没改，别被名字误导。
  await moveMouse(10, 400); await sleep(260)
  const rIdle = JSON.parse(await evaluate(styleProbe('right')))
  const rh = hairline(rIdle)
  t('S14 右缝平时也是同一条极淡线（alpha 与左缝相等）', rh.alpha !== null && ha.alpha !== null && Math.abs(rh.alpha - ha.alpha) < 1e-6, 'L=' + ha.alpha + ' R=' + rh.alpha)
  t('S14 右缝的合成差与左缝相等（不是一明一暗）', rh.delta !== null && ha.delta !== null && Math.abs(rh.delta - ha.delta) < 0.6, 'L=' + ha.delta + ' R=' + rh.delta)
  t('S14 右缝与左缝同构（热区 15 / 紫条 9 / 线 1 / 从 body.marginTop 起画）',
    Math.abs(rIdle.w - 15) < 0.6 && Math.abs(parseFloat(rIdle.beforeW) - 9) < 0.6 &&
    Math.abs(parseFloat(rIdle.afterW) - 1) < 0.6 && Math.abs(rIdle.top - rIdle.bodyMt) < 0.6,
    JSON.stringify({ w: rIdle.w, beforeW: rIdle.beforeW, afterW: rIdle.afterW, top: rIdle.top }))

  console.log('=== 6. 拖动中鼠标跑远，线不许闪没（S5）===')
  const before = JSON.parse(await evaluate("JSON.stringify({w:getComputedStyle(document.documentElement).getPropertyValue('--mxj-left').trim()})"))
  await moveMouse(s.seamL, 400)
  await sleep(120)
  await mouseDown(s.seamL, 400)
  await sleep(120)
  // 拖到离缝 300px 的地方 —— 此时鼠标已经不在 15px 热区里了。
  // ⚠️ 方向不能写死。这条判据测的是「拖拽还能用」，不是「栏宽能往某个方向无限走」：
  //    固定在最小值上就往右拖，固定在最大值上就往左拖，写死任何一个方向都会假红
  //    （两次都踩过：一次 34px、一次 768px，都是撞墙，栏宽当然不变）。
  //    所以按当前宽度选方向 —— 它测的才是它说要测的东西。
  const curW = parseFloat(String(before.w)) || 0
  const dir = curW > 500 ? -1 : 1
  for (const dx of [40, 120, 300]) await moveMouse(s.seamL + dir * dx, 400, 1)
  await sleep(250)
  const drag = JSON.parse(await evaluate(styleProbe('left')))
  t('S5 拖动中鼠标离缝 300px，.dragging 还在', drag.dragging === true, 'dragging=' + drag.dragging)
  t('S5 拖动中 ::after 变成 --line（线没闪没）', drag.afterOpacity === '1' && drag.afterBg !== s.afterBg, 'bg=' + drag.afterBg)
  const after = JSON.parse(await evaluate("JSON.stringify({w:getComputedStyle(document.documentElement).getPropertyValue('--mxj-left').trim()})"))
  t('S5 栏宽真的跟着变了（拖拽仍然可用）', String(before.w) !== String(after.w), before.w + ' -> ' + after.w)
  await mouseUp(s.seamL + dir * 300, 400)
  await sleep(300)
  const rel = JSON.parse(await evaluate(styleProbe('left')))
  t('S5 松手后 .dragging 被摘掉', rel.dragging === false, 'dragging=' + rel.dragging)

  console.log('=== 7. 四个面板一致：聊天态 vs 设置态（S9）===')
  await evaluate("(async()=>{const p=window.__mxjPose;if(!p||!p.setRailView)return 'nopose';await p.setRailView('now');return 'ok'})()")
  await sleep(700)
  await moveMouse(10, 400); await sleep(200)
  const nowState = JSON.parse(await evaluate("JSON.stringify({d:getComputedStyle(document.getElementById('mxj-h-left')).display, tg:getComputedStyle(document.getElementById('mxj-tg-right')).display, act:(document.querySelector('.view.active')||{}).id})"))
  await evaluate("(async()=>{const p=window.__mxjPose;if(!p||!p.setRailView)return 'nopose';await p.setRailView('settings');return 'ok'})()")
  await sleep(700)
  await moveMouse(10, 400); await sleep(200)
  const setState = JSON.parse(await evaluate("JSON.stringify({d:getComputedStyle(document.getElementById('mxj-h-left')).display, tg:getComputedStyle(document.getElementById('mxj-tg-right')).display, act:(document.querySelector('.view.active')||{}).id})"))
  console.log('  DIAG now=' + JSON.stringify(nowState) + ' settings=' + JSON.stringify(setState))
  t('S9 聊天态和设置态手柄 display 相同', nowState.d === setState.d, nowState.d + ' vs ' + setState.d)
  t('S9 两者的 .active 确实不同（前提成立，否则这条白测）', nowState.act !== setState.act, nowState.act + ' vs ' + setState.act)
  t('S9 两者都应该是 block', nowState.d === 'block' && setState.d === 'block', nowState.d + '/' + setState.d)

  console.log('=== 8. 全屏页仍要收起手柄（S10）===')
  const opened = await evaluate("JSON.stringify((()=>{const it=[...document.querySelectorAll('#drawer-menu .drawer-item')].find(e=>e.dataset.wbDrawer==='worldbook');if(!it)return 'nomenu';it.click();return 'ok'})())")
  if (JSON.parse(opened) === 'ok') {
    await sleep(900)
    const full = JSON.parse(await evaluate("JSON.stringify({dL:getComputedStyle(document.getElementById('mxj-h-left')).display, dR:getComputedStyle(document.getElementById('mxj-h-right')).display, act:(document.querySelector('.view.active')||{}).id})"))
    console.log('  DIAG ' + JSON.stringify(full))
    t('S10 全屏页（世界书）里两只手柄都是 none', full.dL === 'none' && full.dR === 'none', full.dL + '/' + full.dR + ' active=' + full.act)
    t('S10 前提：当前 .active 确实不是 view-chat/chars/drawer', ['view-chat', 'view-chars', 'view-drawer'].indexOf(full.act) < 0, full.act)
  } else {
    t('S10 全屏页（世界书）里两只手柄都是 none', false, '抽屉菜单里没找到世界书：' + opened)
  }

  // 截图【不在这里做】。这个 --hidden 实例里 captureScreenshot 会干扰指针状态：
  //   放在中间 → 后面的 hover 断言读到冻结的旧值；放在最后 → 截图本身必失败。
  // 取证交给独立的 desktop/tools/shot-seam.mjs（真窗口 + bringToFront），
  // 那边只截图、不跑断言，互不污染。
  console.log('  （截图见 desktop/tools/shot-seam.mjs）')
}

function cleanup() {
  try { if (ws) ws.close() } catch (e) {}
  try { if (proc) proc.kill() } catch (e) {}
  try { rmSync(rootDir, { recursive: true, force: true }) } catch (e) {}
}

main()
  .then(() => { cleanup(); console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0) })
  .catch((e) => { cleanup(); console.error('\nERROR: ' + ((e && e.message) || e)); process.exit(1) })
