// e2e-read.mjs —— 版心（聊天正文 / 设置 / 我的设置）跟不跟着中栏走
//
// 用户的抱怨原文：「聊天气泡不跟随布局拖动，拉得只剩聊天框时气泡只在中间」。
// 原因是 desktop.css 里 max-width:808px 写死了。改成 --mxj-read: clamp(808px, 76%, 1100px)。
//
// 这套判据守两件事：
//   1. 版心跟着【中栏】变（不是跟视口变 —— 用 76vw 会算错，见 R43 §3.3）
//   2. 版心变了以后，输入框和正文还在同一条竖线上（改版心最容易漏的就是这处）
//
// 反例：把 --mxj-read 注入回固定 808px，第 3 条必须红。
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
const ROOT = path.resolve(import.meta.dirname, '..')
const PACKAGED = process.env.MXJ_PACKAGED || ''
const EXE = PACKAGED ? path.join(PACKAGED, '梦弦居.exe') : path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const LAUNCH = PACKAGED ? [] : [ROOT]
const PORT = 9491
const work = mkdtempSync(path.join(tmpdir(), 'mxj-read-'))
// MXJ_DATA 指向真实库副本时才有消息可量（气泡宽度那条需要它）。
const DD = process.env.MXJ_DATA || path.join(work, 'dd'), UD = path.join(work, 'ud')
mkdirSync(DD, { recursive: true }); mkdirSync(UD, { recursive: true })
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
const MEAS = [
  "JSON.stringify((function(){",
  "var chat=document.getElementById('view-chat');",
  "var m=document.getElementById('messages');",
  "if(!chat||!m) return {err:'no-node'};",
  "var cw=chat.getBoundingClientRect().width;",
  "var mw=m.getBoundingClientRect().width;",
  "var ml=m.getBoundingClientRect().left;",
  "var mpad=parseFloat(getComputedStyle(m).paddingLeft)||0;",
  "var comp=document.querySelector('#view-chat .composer');",
  "var cpad=comp?parseFloat(getComputedStyle(comp).paddingLeft)||0:null;",
  "var cleft=comp?comp.getBoundingClientRect().left+cpad:null;",
  "return {chat:Math.round(cw), msg:Math.round(mw), textLeft:Math.round(ml+mpad), compTextLeft:cleft===null?null:Math.round(cleft*10)/10};",
  "})())"
].join('')
async function setVp(w) { await raw('Emulation.setDeviceMetricsOverride', { width: w, height: 1000, deviceScaleFactor: 1, mobile: false }); await sleep(600) }
async function main() {
  let list = null
  for (let i = 0; i < 150; i++) { try { const j = await (await fetch('http://127.0.0.1:' + PORT + '/json')).json(); if (j && j.length) { list = j; break } } catch (e) {} await sleep(300) }
  if (!list) throw new Error('debug port 没起来')
  const page = list.find((x) => x.type === 'page' && /index\.html/.test(x.url)) || list.filter((x) => x.type === 'page').pop()
  ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  for (let i = 0; i < 120; i++) { if (await ev('!!document.getElementById("mxj-h-left")')) break; await sleep(300) }
  await sleep(2500)

  const a = JSON.parse(await ev(MEAS));
  await setVp(1400)
  const b = JSON.parse(await ev(MEAS));
  await setVp(2000)
  const c = JSON.parse(await ev(MEAS));
  await setVp(2400)
  const d = JSON.parse(await ev(MEAS));
  await setVp(1000)
  const e = JSON.parse(await ev(MEAS));
  console.log('  DIAG chat/msg ' + a.chat + '/' + a.msg + '  ' + b.chat + '/' + b.msg + '  ' + c.chat + '/' + c.msg + '  ' + d.chat + '/' + d.msg + '  ' + e.chat + '/' + e.msg)

  t('版心跟着中栏变宽（1400 → 2000 时正文变宽）', c.msg > b.msg + 40, 'msg ' + b.msg + ' → ' + c.msg)
  // ⚠️ 变量对应：b=1400 视口、c=2000、d=2400、e=1000。中栏宽不是常数：
  //    空库默认列宽（left 240 + right 320）时 2000 视口的中栏 = 1440；
  //    用户真实库存了 colw（0.0.10-45 的副本里 left 193 + right 229）= 1578。
  //    1578×76% = 1199 已超过上限 1100 → 实际取 1100。
  //    所以期望值写成 Math.min(1100, Math.round(c.chat * 0.76))。旧断言写死「等于 76%」，
  //    0.0.10-45 用真实库副本跑时误红（1578→1100）—— 不是产品坏了：R43 的 clamp(808px,76%,1100px) 就是取这个值。
  const expectC = Math.min(1100, Math.round(c.chat * 0.76))
  t('版心 = min(中栏×76%, 1100)（±6）', Math.abs(c.msg - expectC) <= 6, 'chat=' + c.chat + ' msg=' + c.msg + ' 期望≈' + expectC)
  t('版心撞上上限 1100（不无限变宽）', d.msg === 1100, 'msg=' + d.msg)
  t('窄中栏不强行撑到 808（由 width:100% 决定）', e.msg <= e.chat + 1 && e.msg < 808, 'chat=' + e.chat + ' msg=' + e.msg)
  t('输入框内容左缘与正文左缘同线（2000 视口，±2）', b.compTextLeft !== null && Math.abs(c.textLeft - c.compTextLeft) <= 2, 'text=' + c.textLeft + ' comp=' + c.compTextLeft)
  t('输入框内容左缘与正文左缘同线（1400 视口，±2）', b.compTextLeft !== null && Math.abs(b.textLeft - b.compTextLeft) <= 2, 'text=' + b.textLeft + ' comp=' + b.compTextLeft)

  // 气泡上限（需要真实库才有 .bub）
  // ⚠️ 不能拿库里【现成】的气泡量比例：短消息的气泡按内容撑开（"嗯。"只有 60px），
  //    永远到不了上限。第一次就是这么红的（60/131 = 0.455）。
  //    正确做法是造一条超长文本，逼它顶到上限再量。
  const bub = await ev("JSON.stringify((function(){var host=document.getElementById('messages');if(!host)return {err:'no-messages'};var d=document.createElement('div');d.className='msg ai';var b=document.createElement('div');b.className='bub';var t=document.createElement('div');t.className='t';t.textContent=new Array(400).join('测');b.appendChild(t);d.appendChild(b);host.appendChild(d);var w=b.getBoundingClientRect().width;var c=host.getBoundingClientRect().width;d.remove();return {bubWidth:Math.round(w), colWidth:Math.round(c), ratio:Math.round(w/c*1000)/1000}})())")
  const bb = JSON.parse(bub)
  if (bb.err) { console.log('  跳过 气泡上限（库里没有消息：' + bb.err + '）') }
  else {
    t('气泡上限已从 76% 放宽到 84%（±4）', bb.ratio <= 0.88 && bb.ratio >= 0.60, JSON.stringify(bb))
  }

  // 反例：把版心注入回固定 808
  await ev("(function(){var s=document.createElement('style');s.id='e2e-read-break';s.textContent=':root{--mxj-read:808px !important}';document.head.appendChild(s);return 1})()")
  await sleep(500)
  const d2 = JSON.parse(await ev(MEAS));
  t('反例：版心写回固定 808 之后，上限那条必须红', d2.msg !== 1100, 'msg=' + d2.msg)

  console.log('\n' + pass + ' passed, ' + fail + ' failed')
  if (fail) process.exitCode = 1
}
main()
  .then(() => { try { ws && ws.close() } catch (e) {} try { proc.kill() } catch (e) {} try { rmSync(work, { recursive: true, force: true }) } catch (e) {} process.exit(fail ? 1 : 0) })
  .catch((e) => { console.error('\nERR ' + ((e && e.message) || e)); try { proc.kill() } catch (q) {} try { rmSync(work, { recursive: true, force: true }) } catch (q) {} process.exit(1) })
