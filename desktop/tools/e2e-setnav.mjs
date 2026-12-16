// e2e-setnav.mjs —— 0.0.10-47 T3：设置页左侧分类导航 + scrollspy
//
// 守的（0.0.10-47 施工单 §四）：
//   E1  ≥1200 nav 在，10 条，文字/顺序 = 10 个 group 标题
//   E2  窗口 1200：nav 200 + gap 20 + main 880 = 1100 居中（左右留白相等），topbar 横跨整窗
//   E3  点第 n 条：main.scrollTop 变；目标顶边离 main 顶 16px（±2）；该条 aria-current=true，其余没有
//   E4  滚到底 → 最后一条；回顶 → 第一条；手动滚到中段 → 对的那条
//   E5  1199：nav 不显示，main 回到 76% = 911 的旧版心；1200 一到就变 880 + 1100
//   E6  切英文：10 条文案变英文（nav 小标题 On this page）；切回中文
//   E7  DOM：nav 在 main 前面；10 个 href 指向存在的唯一 id；目标 tabindex=-1
//   E8  负向：grid 盖回旧的居中 → 宽度断言必红；清掉 aria-current → 高亮断言必红
//
// 用法：node desktop/tools/e2e-setnav.mjs   （MXJ_PACKAGED=<win-unpacked> 打打包版）
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PACKAGED = process.env.MXJ_PACKAGED || ''
const EXE = PACKAGED ? path.join(PACKAGED, '梦弦居.exe') : path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const LAUNCH = PACKAGED ? [] : [ROOT]
const PORT = 9505
const work = mkdtempSync(path.join(tmpdir(), 'mxj-setnav-'))
const DD = process.env.MXJ_DATA || path.join(work, 'dd')
const UD = path.join(work, 'ud')
mkdirSync(DD, { recursive: true }); mkdirSync(UD, { recursive: true })
let pass = 0, fail = 0
const t = (name, cond, detail) => { if (cond) { pass++; console.log('  OK   ' + name) } else { fail++; console.log('  FAIL ' + name + (detail ? '  ← ' + detail : '')) } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const ZH = ['描写与表达', '角色怎么想', '角色自己的生活', '记住东西在哪', '写字台', '记忆管理', '联网搜索', '已记住的事', '时间设置', '诊断']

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
  while (Date.now() - t0 < (ms || 10000)) { try { if (await ev(expr)) return true } catch (e) {} await sleep(200) }
  return false
}

// 一次量齐：宽度/边距/topbar/文字/aria/滚动
const MEAS = [
  "JSON.stringify((function(){",
  "var v=document.getElementById('view-settings'), nav=document.getElementById('mxj-set-nav');",
  "var main=v.querySelector(':scope > main'), tb=v.querySelector(':scope > .topbar');",
  "var links=nav?Array.prototype.slice.call(nav.querySelectorAll('a.mxj-set-link')):[];",
  "var vc=v.getBoundingClientRect(), nr=nav?nav.getBoundingClientRect():null, mr=main.getBoundingClientRect(), tr=tb.getBoundingClientRect();",
  "var bb=document.getElementById('btn-set-back'), br=bb?bb.getBoundingClientRect():null;",
  "var ds=nav?getComputedStyle(nav).display:null;",
  "return {vw:innerWidth, viewW:Math.round(vc.width*10)/10, navDisplay:ds,",
  "  navW:nr?Math.round(nr.width*10)/10:0, navL:nr?Math.round(nr.left*10)/10:0,",
  "  mainW:Math.round(mr.width*10)/10, mainL:Math.round(mr.left*10)/10, mainR:Math.round(mr.right*10)/10,",
  "  gap:(ds==='none')?null:Math.round((mr.left-nr.right)*10)/10,",
  "  total:(ds==='none')?null:Math.round((mr.right-nr.left)*10)/10,",
  "  leftGap:(ds==='none')?null:Math.round((nr.left-vc.left)*10)/10,",
  "  rightGap:Math.round((vc.right-mr.right)*10)/10,",
  "  centerDiff:Math.round(Math.abs((mr.left+mr.right)/2-(vc.left+vc.right)/2)*10)/10,",
  "  tbW:Math.round(tr.width*10)/10, tbL:Math.round(tr.left*10)/10,",
  "  backL:br?Math.round(br.left*10)/10:null,",
  "  viewDisplay:getComputedStyle(v).display,",
  "  links:links.map(function(a){return a.textContent.trim()}),",
  "  aria:links.map(function(a){return a.getAttribute('aria-current')||''}),",
  "  scrollTop:Math.round(main.scrollTop*10)/10,",
  "  scrollMax:Math.round((main.scrollHeight-main.clientHeight)*10)/10};",
  "})())"
].join('')

const layoutGood = (m) => m.navDisplay !== 'none' && Math.abs(m.navW - 200) <= 1 && Math.abs(m.mainW - 880) <= 1 &&
  Math.abs(m.gap - 20) <= 1 && Math.abs(m.total - 1100) <= 1 && Math.abs(m.leftGap - m.rightGap) <= 2

async function main() {
  let list = null
  for (let i = 0; i < 150; i++) { try { const j = await (await fetch('http://127.0.0.1:' + PORT + '/json')).json(); if (j && j.length) { list = j; break } } catch (e) {} await sleep(300) }
  if (!list) throw new Error('debug port 没起来')
  const page = list.find((x) => x.type === 'page' && /index\.html/.test(x.url)) || list.filter((x) => x.type === 'page').pop()
  ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  for (let i = 0; i < 120; i++) { if (await ev('!!document.getElementById("mxj-h-left")')) break; await sleep(300) }
  await sleep(2000)

  const setVp = async (w) => { await raw('Emulation.setDeviceMetricsOverride', { width: w, height: 1000, deviceScaleFactor: 1, mobile: false }); await sleep(600) }
  const meas = async () => JSON.parse(await ev(MEAS))

  t('前提：mountSettingsNav 建了 #mxj-set-nav', await waitExpr('!!document.getElementById("mxj-set-nav")', 5000))

  // 开设置页（抽屉菜单里的 settings）
  await setVp(1200)
  await ev("(function(){var b=document.getElementById('btn-settings');if(b) b.click();return !!b})()")
  await waitExpr("document.querySelectorAll('[data-wb-drawer]').length>=5", 8000)
  await ev("(function(){var it=[...document.querySelectorAll('[data-wb-drawer]')].find(function(e){return e.dataset.wbDrawer==='settings'});if(it) it.click();return !!it})()")
  const opened = await waitExpr("(document.querySelector('.view.active')||{}).id==='view-settings'", 8000)
  t('前提：进了 view-settings', opened)
  // 页面有 .34s 的 transform 转场：getBoundingClientRect 会把 translateX(100%) 算进去。
  // 必须等它真的滑完（left=0）再量 —— 第一次跑就量到了 tbL=1200、scrollTop 0。
  await waitExpr("(function(){var r=document.getElementById('view-settings').getBoundingClientRect();return Math.abs(r.left)<1&&Math.abs(r.width-innerWidth)<1})()", 5000)
  await sleep(300)
  // 窗口可能被前面几套的残留窗口挡在后面：页面隐藏/失焦时 smooth 滚动可能不走。
  await raw('Page.bringToFront', {}).catch(() => {})
  await raw('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {})

  let m = await meas()
  console.log('  DIAG 1200 ' + JSON.stringify({vw:m.vw,viewW:m.viewW,navDisplay:m.navDisplay,navW:m.navW,mainW:m.mainW,gap:m.gap,total:m.total,leftGap:m.leftGap,rightGap:m.rightGap,tbW:m.tbW,tbL:m.tbL}))
  const extra = JSON.parse(await ev("JSON.stringify((function(){var v=document.getElementById('view-settings'),mm=v.querySelector(':scope > main'),tb=v.querySelector(':scope > .topbar');var cs=getComputedStyle(mm),ts=getComputedStyle(tb),vs=getComputedStyle(v);return {mmTop:Math.round(mm.getBoundingClientRect().top),mmH:Math.round(mm.getBoundingClientRect().height),sh:mm.scrollHeight,ch:mm.clientHeight,ov:cs.overflowY,gcs:ts.gridColumnStart,gce:ts.gridColumnEnd,js:ts.justifySelf,tsW:ts.width,tsLeft:ts.left,tsRight:ts.right,tbOffsetLeft:tb.offsetLeft,gtr:vs.gridTemplateRows,gtc:vs.gridTemplateColumns,kids:[...v.children].map(function(e){return (e.id||e.className||e.tagName)}).slice(0,5)};})())"))
  console.log('  DIAG extra ' + JSON.stringify(extra))

  // ── E1 文字 / 顺序 ──
  t('E1a 10 条导航', m.links.length === 10, 'n=' + m.links.length)
  t('E1b 文字/顺序 = 10 个 group 标题', JSON.stringify(m.links) === JSON.stringify(ZH), JSON.stringify(m.links))
  const navTitle = await ev("(document.querySelector('#mxj-set-nav .mxj-set-title')||{}).textContent||''")
  t('E1c nav 第一行可见小标题「本页目录」', navTitle.trim() === '本页目录', JSON.stringify(navTitle))

  // ── E7 DOM ──
  const dom = JSON.parse(await ev("JSON.stringify((function(){var v=document.getElementById('view-settings'),nav=document.getElementById('mxj-set-nav'),main=v.querySelector(':scope > main');var links=[...nav.querySelectorAll('a.mxj-set-link')];var ids=links.map(function(a){return a.getAttribute('href').replace('#','')});var ts=ids.map(function(id){return document.getElementById(id)});return {next:nav.nextElementSibling===main,targetNav:nav.id,dups:new Set(ids).size===ids.length,exist:ts.every(function(x){return !!x}),tab:ts.every(function(x){return x&&x.getAttribute('tabindex')==='-1'}),ids:ids}})())"))
  t('E7a nav 紧挨着 main 前面（DOM 序）', dom.next === true)
  t('E7b 10 个 href 指向唯一 id', dom.dups === true && dom.exist === true && dom.ids.length === 10, JSON.stringify(dom.ids).slice(0, 120))
  t('E7c 10 个目标都 tabindex=-1', dom.tab === true)

  // ── E2 layout 1200 ──
  t('E2a nav 200', Math.abs(m.navW - 200) <= 1, 'navW=' + m.navW)
  t('E2b main 880', Math.abs(m.mainW - 880) <= 1, 'mainW=' + m.mainW)
  t('E2c gap 20', Math.abs(m.gap - 20) <= 1, 'gap=' + m.gap)
  t('E2d 总宽 1100', Math.abs(m.total - 1100) <= 1, 'total=' + m.total)
  t('E2e 左右留白相等（±2）', Math.abs(m.leftGap - m.rightGap) <= 2, 'L=' + m.leftGap + ' R=' + m.rightGap)
  t('E2f topbar 横跨整窗（1200）', Math.abs(m.tbW - 1200) <= 1 && Math.abs(m.tbL) <= 1, 'tbW=' + m.tbW + ' tbL=' + m.tbL)
  t('E2g layoutGood', layoutGood(m))
  const back1200 = m.backL

  // ── E3 点第 5 条（写字台） ──
  const before = m.scrollTop
  await ev("document.querySelectorAll('#mxj-set-nav a.mxj-set-link')[4].click()")
  await sleep(200)
  const clk = await ev("JSON.stringify({hash:location.hash,ae:document.activeElement&&(document.activeElement.id||document.activeElement.tagName),dt:document.documentElement.scrollTop,bt:document.body.scrollTop,vt:document.getElementById('view-settings').scrollTop,mt:document.getElementById('view-settings').querySelector(':scope > main').scrollTop})")
  console.log('  DIAG clicknow ' + clk)
  let st = null
  for (let i = 0; i < 60; i++) {
    st = JSON.parse(await ev("JSON.stringify((function(){var v=document.getElementById('view-settings'),mm=v.querySelector(':scope > main');var l=[...document.querySelectorAll('#mxj-set-nav a.mxj-set-link')][4];var g=document.getElementById(l.getAttribute('href').slice(1));return {st:Math.round(mm.scrollTop*10)/10,top:Math.round((g.getBoundingClientRect().top-mm.getBoundingClientRect().top)*10)/10,aria:l.getAttribute('aria-current')||''}})())"))
    if (st.st > before + 10) break
    await sleep(150)
  }
  await sleep(300)
  st = JSON.parse(await ev("JSON.stringify((function(){var v=document.getElementById('view-settings'),mm=v.querySelector(':scope > main');var l=[...document.querySelectorAll('#mxj-set-nav a.mxj-set-link')][4];var g=document.getElementById(l.getAttribute('href').slice(1));return {st:Math.round(mm.scrollTop*10)/10,top:Math.round((g.getBoundingClientRect().top-mm.getBoundingClientRect().top)*10)/10,aria:l.getAttribute('aria-current')||''}})())"))
  console.log('  DIAG click ' + JSON.stringify(st) + ' hash=' + await ev('location.hash'))
  {
    let lastSt = st.st, same = 0
    for (let i = 0; i < 80; i++) {
      await sleep(120)
      st = JSON.parse(await ev("JSON.stringify((function(){var v=document.getElementById('view-settings'),mm=v.querySelector(':scope > main');var l=[...document.querySelectorAll('#mxj-set-nav a.mxj-set-link')][4];var g=document.getElementById(l.getAttribute('href').slice(1));return {st:Math.round(mm.scrollTop*10)/10,top:Math.round((g.getBoundingClientRect().top-mm.getBoundingClientRect().top)*10)/10,aria:l.getAttribute('aria-current')||''}})())"))
      if (st.st === lastSt) same++; else { same = 0; lastSt = st.st }
      if (same >= 3) break
    }
    await sleep(200)
  }
  st = JSON.parse(await ev("JSON.stringify((function(){var v=document.getElementById('view-settings'),mm=v.querySelector(':scope > main');var l=[...document.querySelectorAll('#mxj-set-nav a.mxj-set-link')][4];var g=document.getElementById(l.getAttribute('href').slice(1));return {st:Math.round(mm.scrollTop*10)/10,top:Math.round((g.getBoundingClientRect().top-mm.getBoundingClientRect().top)*10)/10,aria:l.getAttribute('aria-current')||''}})())"))
  t('E3a 点第 5 条后 main.scrollTop 变了', st.st > before + 10, 'before=' + before + ' after=' + st.st)
  t('E3b 目标顶边离 main 顶 16px（±2）', Math.abs(st.top - 16) <= 2, 'top=' + st.top)
  const mAfterClick = await meas()
  t('E3c 该链接 aria-current=true，其余没有', mAfterClick.aria[4] === 'true' && mAfterClick.aria.filter((x) => x === 'true').length === 1, JSON.stringify(mAfterClick.aria))

  // ── E4 底 / 顶 / 中段 ──
  const readIdx = async () => (await meas()).aria.findIndex((x) => x === 'true')
  const settleScroll = async () => { let l = -1, same = 0; for (let i = 0; i < 80; i++) { const x = (await meas()).scrollTop; if (x === l) same++; else same = 0; l = x; if (same >= 3) break; await sleep(120) } await sleep(200) }
  await ev("(function(){var mm=document.getElementById('view-settings').querySelector(':scope > main'); mm.scrollTop = mm.scrollHeight; return 1})()")
  await sleep(100); await settleScroll()
  t('E4a 滚到最底 → 最后一条 active', (await readIdx()) === 9, 'idx=' + (await readIdx()))
  await ev("(function(){document.getElementById('view-settings').querySelector(':scope > main').scrollTop = 0; return 1})()")
  await sleep(100); await settleScroll()
  t('E4b 回顶 → 第一条 active', (await readIdx()) === 0, 'idx=' + (await readIdx()))
  const mid = JSON.parse(await ev("(function(){var mm=document.getElementById('view-settings').querySelector(':scope > main');var gs=[...mm.querySelectorAll(':scope > section.group')];var arr=gs.map(function(g){return Math.round(g.getBoundingClientRect().top-mm.getBoundingClientRect().top+mm.scrollTop)});var max=mm.scrollHeight-mm.clientHeight;var i=-1;for(var k=1;k<arr.length-1;k++){if(arr[k]<max-30&&arr[k]>max*0.25){i=k;break}}if(i<0)i=Math.min(3,arr.length-2);mm.scrollTop=arr[i];return JSON.stringify({i:i,arr:arr,max:max})})()"))
  console.log('  DIAG mid ' + JSON.stringify(mid))
  await sleep(100); await settleScroll()
  const idxMid = await readIdx()
  t('E4c 手动滚到中段（第 ' + (mid.i + 1) + ' 个 group 顶到顶）→ 第 ' + (mid.i + 1) + ' 条 active', idxMid === mid.i, 'idx=' + idxMid)

  // ── E5 1199 → 1200 ──
  await setVp(1199)
  const m1199 = await meas()
  console.log('  DIAG 1199 ' + JSON.stringify({navDisplay:m1199.navDisplay,mainW:m1199.mainW,centerDiff:m1199.centerDiff,tbW:m1199.tbW,viewDisplay:m1199.viewDisplay,backL:m1199.backL}))
  t('E5a 1199：nav 不显示', m1199.navDisplay === 'none' && m1199.navW === 0, 'display=' + m1199.navDisplay)
  t('E5b 1199：main 回到旧版心 76% = 911', Math.abs(m1199.mainW - 911) <= 2, 'mainW=' + m1199.mainW)
  t('E5c 1199：main 仍居中', m1199.centerDiff <= 2, 'centerDiff=' + m1199.centerDiff)
  t('E5d 1199：view 不是 grid（仍 flex）', m1199.viewDisplay !== 'grid', 'display=' + m1199.viewDisplay)
  t('E5e 返回键位置 1200 与 1199 相同', Math.abs(m1199.backL - back1200) <= 1, '1199=' + m1199.backL + ' 1200=' + back1200)
  await setVp(1200)
  const m1200b = await meas()
  t('E5f 1200 一到就变 880 + 1100', layoutGood(m1200b), JSON.stringify({navW:m1200b.navW,mainW:m1200b.mainW,gap:m1200b.gap,total:m1200b.total}))

  // ── E6 切英文 / 切回 ──
  const en = JSON.parse(await ev("JSON.stringify([...document.querySelectorAll('#view-settings > main > section.group')].map(function(g){var h=g.querySelector(':scope > h3')||g.querySelector(':scope > .fold-head > span');return h?h.getAttribute('data-i18n-en'):null}).filter(Boolean))"))
  await ev("(function(){var s=document.getElementById('s-lang');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}));return 1})()")
  await sleep(500)
  for (let i = 0; i < 40; i++) { if ((await meas()).links[0] === en[0]) break; await sleep(200) }
  const mEn = await meas()
  t('E6a 切英文：10 条文案变英文', JSON.stringify(mEn.links) === JSON.stringify(en), JSON.stringify(mEn.links).slice(0, 200))
  const titleEn = await ev("(document.querySelector('#mxj-set-nav .mxj-set-title')||{}).textContent||''")
  t('E6b 切英文：nav 小标题变 On this page', titleEn.trim() === 'On this page', JSON.stringify(titleEn))
  await ev("(function(){var s=document.getElementById('s-lang');s.value='zh';s.dispatchEvent(new Event('change',{bubbles:true}));return 1})()")
  await sleep(500)
  for (let i = 0; i < 40; i++) { if ((await meas()).links[0] === ZH[0]) break; await sleep(200) }
  const mZh = await meas()
  t('E6c 切回中文：10 条文案回到中文', JSON.stringify(mZh.links) === JSON.stringify(ZH), JSON.stringify(mZh.links).slice(0, 200))

  // ── E8 负向 ──
  await ev("(function(){var mm=document.getElementById('view-settings').querySelector(':scope > main'); mm.scrollTop=0; return 1})()")
  await sleep(200); await settleScroll()
  await ev("(function(){var s=document.createElement('style');s.id='e2e-setnav-bad';s.textContent='#view-settings{display:flex !important} #view-settings>#mxj-set-nav{display:none !important} #view-settings>main{max-width:var(--mxj-read) !important;width:100% !important;margin-inline:auto !important;grid-column:auto !important;grid-row:auto !important}';document.head.appendChild(s);return 1})()")
  await sleep(400)
  const mBad = await meas()
  t('N1 负向：grid 盖回旧的居中 → 宽度断言必红', !layoutGood(mBad), JSON.stringify({navDisplay:mBad.navDisplay,mainW:mBad.mainW}))
  await ev("(function(){var s=document.getElementById('e2e-setnav-bad');if(s)s.remove();return 1})()")
  await sleep(400)
  const mBack = await meas()
  t('N1b 撤掉反例样式 → 恢复 200/20/880/1100', layoutGood(mBack))

  await ev("document.querySelectorAll('#mxj-set-nav a.mxj-set-link').forEach(function(a){a.removeAttribute('aria-current')})")
  t('N2 负向：清掉 aria-current → 高亮断言必红（找不到当前条）', (await readIdx()) === -1)
  await ev("(function(){var mm=document.getElementById('view-settings').querySelector(':scope > main'); mm.dispatchEvent(new Event('scroll')); return 1})()")
  await sleep(400)
  t('N2b 触发一次 scroll → scrollspy 写回第一条', (await readIdx()) === 0, 'idx=' + (await readIdx()))

  console.log('\n' + pass + ' passed, ' + fail + ' failed')
  if (fail) process.exitCode = 1
}

main()
  .then(() => { try { ws && ws.close() } catch (e) {} try { proc.kill() } catch (e) {} try { rmSync(work, { recursive: true, force: true }) } catch (e) {} process.exit(fail ? 1 : 0) })
  .catch((e) => { console.error('\nERR ' + ((e && e.stack) || e)); try { proc.kill() } catch (q) {} try { rmSync(work, { recursive: true, force: true }) } catch (q) {} process.exit(1) })
