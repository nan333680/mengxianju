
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
  // 0.0.10-47 脑：窗口被前一套的残留窗口挡在后面时，CDP 的 mouse 拖拽不走。和 setnav 同两行。
  await raw('Page.bringToFront', {}).catch(() => {})
  await raw('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {})
  // ⚠️ 这里原来是固定 await sleep(2600)。冷启动（首次跑、以及 CI 上【每次】都是首次）
  //    会超过它 —— 后续测量读到还没落定的布局，第 1 段五条一起红。
  //    实测：改文件后第一次跑 17/22，之后连跑 7 次全绿 —— 就是这类 flaky。
  //    改成等「右栏宽度连续 3 次采样不变」，既盖冷启动也盖首屏动画。
  {
    const railW = async () => await ev("(function(){var r=document.getElementById('mxj-pose');return r?Math.round(r.getBoundingClientRect().width*10)/10:-1})()")
    const t0 = Date.now()
    let last = -2, same = 0, waited = 0
    while (Date.now() - t0 < 30000) {
      const w = await railW()
      if (w > 100 && w === last) same++
      else same = 0
      last = w
      if (same >= 3) break
      await sleep(250)
      waited += 250
    }
    console.log('  等首屏落定 ' + waited + 'ms（右栏宽 ' + last + '）')
  }

  console.log('=== 1. 右栏 166：设置菜单要能读 ===')
  await dragRightTo(166)
  // ⚠️ 拖完要【打开设置面板】。原来这步藏在 setColw 里，改成拖拽之后丢了 ——
  //    面板停在"此刻"，菜单项一条都没有，第 1 段五条一起假红（count=0）。
  await ev("(function(){var b=document.getElementById('btn-settings');if(b){b.click();return 'ok'}return 'no'})()")
  // 同理：等菜单项真的渲染出来，不赌固定 1.2 秒（冷启动下设置页要重绘一整栏）
  {
    let count = 0, waited = 0
    for (let i = 0; i < 120; i++) {
      try { count = JSON.parse(await ev(READ)).heads.length } catch (e) { count = 0 }
      if (count >= 5) break
      await sleep(100); waited += 100
    }
    console.log('  等设置菜单 ' + waited + 'ms（' + count + ' 项）')
  }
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

  console.log('=== 2b. 166 宽下右栏图标条不溢出 / 焦点环不被裁（R10 / R11）===')
  {
    // R10：修订2 提的未核实项 —— .mxj-bar 改 height 之后 4 个图标在 166 宽行不行。
    //      理论上是 2 + 4×28 + padding 18 = 132 < 166，但要实测。
    const bar = JSON.parse(await ev("JSON.stringify((function(){var b=document.querySelector('#mxj-pose .mxj-bar');" +
      "if(!b) return {err:'no bar'};var r=b.getBoundingClientRect();" +
      "return {w:Math.round(r.width),h:Math.round(r.height),scrollW:b.scrollWidth,clientW:b.clientWidth," +
      " btns:b.querySelectorAll('.mxj-bar-btn').length};})())"))
    console.log('  DIAG ' + JSON.stringify(bar))
    t('R10 166 宽下右栏图标条不横向溢出', !bar.err && bar.scrollW <= bar.clientW + 1,
      'scrollW=' + bar.scrollW + ' clientW=' + bar.clientW)
    t('R10 图标条高度仍然是 48', !bar.err && Math.abs(bar.h - 48) < 1, 'h=' + bar.h)
    t('R10 四个图标都在', !bar.err && bar.btns === 4, 'btns=' + bar.btns)

    // R11：overflow:hidden 会不会裁焦点环（修订2 提的另一条未核实项）。
    //      用几何算：按钮矩形向外扩 outline 的宽度，扩完还在 header 里面 = 不裁。
    //      ⚠️ 必须先滤掉 0 尺寸的按钮：左栏 header 里有一个隐藏按钮，位置在 (0,0)，
    //         不滤的话算出来的 gapTop 是 -38（假红）。
    const ring = JSON.parse(await ev("JSON.stringify((function(){" +
      "var out=[];" +
      "['#view-chars header','#view-chat header','#mxj-pose .mxj-bar'].forEach(function(sel){" +
      " var h=document.querySelector(sel); if(!h) return;" +
      " var hr=h.getBoundingClientRect(); var cs=getComputedStyle(h);" +
      " var btns=Array.prototype.slice.call(h.querySelectorAll('button,.icon-btn,.mxj-bar-btn')).filter(function(b){" +
      "   var k=b.getBoundingClientRect(); return k.width>0&&k.height>0;});" +
      " if(!btns.length) return;" +
      " var gT=999,gB=999,gL=999,gR=999;" +
      " btns.forEach(function(b){var r=b.getBoundingClientRect();var bc=getComputedStyle(b);" +
      "   var ow=parseFloat(bc.outlineWidth)||0, oo=parseFloat(bc.outlineOffset)||0;" +
      "   var ext=ow+Math.max(0,-oo);" +
      "   gT=Math.min(gT,r.top-hr.top-ext); gB=Math.min(gB,hr.bottom-r.bottom-ext);" +
      "   gL=Math.min(gL,r.left-hr.left-ext); gR=Math.min(gR,hr.right-r.right-ext);});" +
      " out.push({sel:sel, overflow:cs.overflow, gT:Math.round(gT*100)/100, gB:Math.round(gB*100)/100," +
      "   gL:Math.round(gL*100)/100, gR:Math.round(gR*100)/100, n:btns.length});" +
      "});" +
      "return out;})())"))
    console.log('  DIAG ' + JSON.stringify(ring))
    const clipped = ring.filter((r) => r.gT < 0 || r.gB < 0 || r.gL < 0 || r.gR < 0)
    t('R11 三栏顶栏的按钮焦点环都不会被 overflow:hidden 裁掉', ring.length > 0 && clipped.length === 0,
      clipped.length ? JSON.stringify(clipped) : ring.map((r) => r.sel.replace(/^#/, '') + ':' + Math.min(r.gT, r.gB, r.gL, r.gR)).join(' '))
  }

  console.log('=== 2c. 四个面板在 166 宽下都不许竖排 / 溢出（R12）===')
  {
    // 38 版只修了"设置"菜单。右栏还有三个面板（此刻 / 这一轮用了什么 / 她心里的账），
    // 用户的右栏就是 166 —— 如果它们也竖排，那 38 只修了四分之一。
    const M = "JSON.stringify((function(){" +
      "var body=document.querySelector('#mxj-pose .mxj-body'); if(!body) return {err:'no body'};" +
      "var texts=Array.prototype.slice.call(body.querySelectorAll('*')).filter(function(e){" +
      "  return e.children.length===0 && e.textContent.trim().length>1 && e.getBoundingClientRect().width>0;" +
      "}).map(function(e){var b=e.getBoundingClientRect();" +
      "  return {t:e.textContent.trim().slice(0,8),w:Math.round(b.width),h:Math.round(b.height)};});" +
      "var vert=texts.filter(function(x){return x.h>x.w;});" +
      "return {n:texts.length, vert:vert.length, vertSample:vert.slice(0,3)," +
      " scrollW:body.scrollWidth, clientW:body.clientWidth};})())"
    const names = ['此刻', '设置', '这一轮用了什么', '她心里的账']
    for (let i = 0; i < 4; i++) {
      await ev("(function(){var bs=document.querySelectorAll('#mxj-pose .mxj-bar-btn');if(bs[" + i + "])bs[" + i + "].click();return 'ok'})()")
      await sleep(900)
      const m = JSON.parse(await ev(M))
      console.log('  DIAG ' + names[i] + ' ' + JSON.stringify(m))
      t('R12 ' + names[i] + '：166 宽下没有竖排文字', !m.err && m.vert === 0,
        '竖排 ' + m.vert + '/' + m.n + ' ' + JSON.stringify(m.vertSample || []))
      t('R12 ' + names[i] + '：166 宽下没有横向溢出', !m.err && m.scrollW <= m.clientW + 1,
        'scrollW=' + m.scrollW + ' clientW=' + m.clientW)
    }
    // 切回设置，后面 R7/R8/R9 要用
    await ev("(function(){var bs=document.querySelectorAll('#mxj-pose .mxj-bar-btn');if(bs[1])bs[1].click();return 'ok'})()")
    await sleep(900)
  }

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

  console.log('=== 4. 拖分栏时的提示条：不显示数值，只在触底时说一句人话 ===')
  // 拖到 320（不触底）→ 拖动【结束】后提示条必须消失
  {
    const gone = await ev("(function(){var t=document.getElementById('mxj-colw-tip');return t?{on:t.classList.contains('on'),txt:(t.textContent||'').trim()}:null})()")
    t('R13 拖动结束后提示条不留在屏幕上', !gone || gone.on === false, JSON.stringify(gone))
  }
  // 拖到极限：中栏顶到 MID_MIN，提示条要说人话
  {
    const tip = await dragRightToMinAndRead()
    t('R14 触底时提示条出现', !!(tip && tip.on), JSON.stringify(tip))
    t('R15 提示条不含数字（内部布局参数不给用户看）', !!(tip && !/[0-9]/.test(tip.txt || '')), JSON.stringify(tip))
    t('R16 提示条说的是人话', !!(tip && /最窄/.test(tip.txt || '')), JSON.stringify(tip))
  }
}

/** 把右栏一路拖到中栏触底，读拖动【过程中】的提示条。 */
async function dragRightToMinAndRead() {
  const start = JSON.parse(await ev("(function(){var h=document.getElementById('mxj-h-right');var r=h.getBoundingClientRect();return JSON.stringify({x:Math.round(r.left+7),y:Math.round(window.innerHeight/2)})})()"))
  await raw('Input.dispatchMouseEvent', { type: 'mousePressed', x: start.x, y: start.y, button: 'left', clickCount: 1 })
  let last = null
  for (let i = 0; i < 60; i++) {
    await raw('Input.dispatchMouseEvent', { type: 'mouseMoved', x: start.x - i * 40, y: start.y, button: 'left', buttons: 1 })
    await sleep(40)
    last = await ev("(function(){var t=document.getElementById('mxj-colw-tip');return t?{on:t.classList.contains('on'),txt:(t.textContent||'').trim()}:null})()")
    if (last && last.on) break
  }
  await raw('Input.dispatchMouseEvent', { type: 'mouseReleased', x: start.x - 60 * 40, y: start.y, button: 'left', clickCount: 1 })
  await sleep(300)
  return last
}

main().then(() => { try { ws.close() } catch {} try { proc.kill() } catch {} try { rmSync(rootDir, { recursive: true, force: true }) } catch {}
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0) })
  .catch((e) => { console.error('\nERR ' + e.message); try { proc.kill() } catch {} try { rmSync(rootDir, { recursive: true, force: true }) } catch {} process.exit(1) })
