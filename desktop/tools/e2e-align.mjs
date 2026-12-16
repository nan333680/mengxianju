// e2e-align.mjs —— 0.0.10-46 T2=B：正文改左对齐（上限 1100 不动），输入框跟着同线
//
// 守的：
//   A1  中栏 1665：正文左缘 = 24px（改前居中是 306.5），上限仍 1100（内容宽 1052）
//   A2  中栏 2000 视口：同上（正文左缘 24、宽 1100）
//   A3  composer 的输入框内容左缘与正文左缘同线（±2）—— 只改 messages 不改 composer 会红
//   A4  中栏 <808 时保持旧行为：width:100% 填满，不强行撑到 808
//   A5  顶栏不动：padding-left 仍是 20，顶栏仍从聊天列左缘起
//   N1  负向：把 margin-inline:auto 灌回去 → 左对齐断言必须红
//   N2  负向：composer 的 padding 改回居中公式 → 同线断言必须红
//
// 用法：node desktop/tools/e2e-align.mjs
// （设 MXJ_PACKAGED=<win-unpacked 目录> 打打包版）
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const PACKAGED = process.env.MXJ_PACKAGED || ''
const EXE = PACKAGED ? path.join(PACKAGED, '梦弦居.exe') : path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const LAUNCH = PACKAGED ? [] : [ROOT]
const PORT = 9504
const work = mkdtempSync(path.join(tmpdir(), 'mxj-align-'))
const DD = process.env.MXJ_DATA || path.join(work, 'dd')
const UD = path.join(work, 'ud')
mkdirSync(DD, { recursive: true }); mkdirSync(UD, { recursive: true })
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

const MEAS = [
  "JSON.stringify((function(){",
  "var chat=document.getElementById('view-chat');",
  "var m=document.getElementById('messages');",
  "if(!chat||!m) return {err:'no-node'};",
  "var cr=chat.getBoundingClientRect(), mr=m.getBoundingClientRect();",
  "var mc=getComputedStyle(m);",
  "var comp=document.querySelector('#view-chat .composer');",
  "var tb=document.querySelector('#view-chat .topbar');",
  "var cc=comp?getComputedStyle(comp):null, tc=tb?getComputedStyle(tb):null;",
  "var mlp=parseFloat(mc.paddingLeft)||0, mrp=parseFloat(mc.paddingRight)||0;",
  "var tl=mr.left+mlp;",
  "return {vw:innerWidth, chat:Math.round(cr.width), chatLeft:Math.round(cr.left), msg:Math.round(mr.width),",
  "  msgLeft:Math.round(mr.left), msgPadL:mlp, msgPadR:mrp,",
  "  textLeft:Math.round((tl-cr.left)*10)/10,",
  "  compTextLeft:comp?Math.round((comp.getBoundingClientRect().left+parseFloat(cc.paddingLeft)-cr.left)*10)/10:null,",
  "  topPadL:tc?parseFloat(tc.paddingLeft):null, topLeft:tb?Math.round(tb.getBoundingClientRect().left):null};",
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

  const setVp = async (w) => { await raw('Emulation.setDeviceMetricsOverride', { width: w, height: 1000, deviceScaleFactor: 1, mobile: false }); await sleep(600) }
  const meas = async () => JSON.parse(await ev(MEAS))
  // 中栏宽 = 视口 − 列宽。别写死（用户可能存了 colw）：量出来再补差，直到恰好目标。
  async function setChat(target) {
    let vw = 2000, last = null
    for (let i = 0; i < 6; i++) {
      await setVp(vw)
      last = await meas()
      if (last.err) throw new Error('测量失败 ' + last.err)
      if (last.chat === target) return last
      vw += target - last.chat
    }
    return last
  }

  let m = await setChat(1665)
  console.log('  DIAG 1665 ' + JSON.stringify(m))
  t('前提：中栏恰为 1665', m.chat === 1665, 'chat=' + m.chat)
  t('A1a 中栏 1665：正文左缘 = 24px（改前居中是 306.5）', Math.abs(m.textLeft - 24) <= 1, 'textLeft=' + m.textLeft)
  t('A1b 中栏 1665：正文列宽仍是上限 1100', m.msg === 1100, 'msg=' + m.msg)
  t('A1c 中栏 1665：内容宽 1052（1100 − 24×2，行宽没变）', Math.round(m.msg - m.msgPadL - m.msgPadR) === 1052, JSON.stringify([m.msg, m.msgPadL, m.msgPadR]))
  t('A3a 中栏 1665：输入框内容左缘与正文左缘同线（±2）', m.compTextLeft !== null && Math.abs(m.compTextLeft - m.textLeft) <= 2, 'text=' + m.textLeft + ' comp=' + m.compTextLeft)
  t('A5a 顶栏不动：padding-left 仍是 20', m.topPadL === 20, 'topPadL=' + m.topPadL)
  t('A5b 顶栏仍从聊天列左缘起', m.topLeft === m.chatLeft, 'topLeft=' + m.topLeft + ' chatLeft=' + m.chatLeft)

  m = await setChat(2000)
  console.log('  DIAG 2000 ' + JSON.stringify(m))
  t('前提：中栏恰为 2000', m.chat === 2000, 'chat=' + m.chat)
  t('A2a 中栏 2000 视口：正文左缘 = 24px', Math.abs(m.textLeft - 24) <= 1, 'textLeft=' + m.textLeft)
  t('A2b 中栏 2000 视口：正文列宽仍是 1100', m.msg === 1100, 'msg=' + m.msg)
  t('A3b 中栏 2000 视口：输入框内容左缘与正文左缘同线（±2）', m.compTextLeft !== null && Math.abs(m.compTextLeft - m.textLeft) <= 2, 'text=' + m.textLeft + ' comp=' + m.compTextLeft)

  // 中栏 < 808：旧行为不变 —— width:100% 填满，24px 左缘
  m = await setChat(740)
  console.log('  DIAG 740 ' + JSON.stringify(m))
  t('前提：中栏恰为 740（<808）', m.chat === 740, 'chat=' + m.chat)
  t('A4a 中栏 <808 时 width:100% 填满（不强行撑到 808）', m.msg === m.chat && m.msg < 808, 'msg=' + m.msg + ' chat=' + m.chat)
  t('A4b 中栏 <808 时正文左缘仍是 24', Math.abs(m.textLeft - 24) <= 1, 'textLeft=' + m.textLeft)
  t('A4c 中栏 <808 时输入框仍同线', m.compTextLeft !== null && Math.abs(m.compTextLeft - m.textLeft) <= 2, 'text=' + m.textLeft + ' comp=' + m.compTextLeft)

  // 负向 1：把居中灌回去 → 左对齐断言必须红
  m = await setChat(1665)
  await ev("(function(){var s=document.createElement('style');s.id='e2e-align-bad1';s.textContent='#view-chat #messages{margin-inline:auto !important}';document.head.appendChild(s);return 1})()")
  await sleep(400)
  const b1 = await meas()
  t('N1 负向：margin-inline:auto 灌回去 → 左缘不再是 24（左对齐断言必红）', Math.abs(b1.textLeft - 24) > 2, 'textLeft=' + b1.textLeft)
  await ev("(function(){var s=document.getElementById('e2e-align-bad1');if(s)s.remove();return 1})()")
  await sleep(400)
  const back1 = await meas()
  t('N1b 撤掉反例样式后回到 24', Math.abs(back1.textLeft - 24) <= 1, 'textLeft=' + back1.textLeft)

  // 负向 2：composer 的 padding 改回居中公式 → 同线断言必须红
  await ev("(function(){var s=document.createElement('style');s.id='e2e-align-bad2';s.textContent='#view-chat .composer{padding-left:max(24px, calc((100% - var(--mxj-read)) / 2 + 24px)) !important}';document.head.appendChild(s);return 1})()")
  await sleep(400)
  const b2 = await meas()
  t('N2 负向：composer padding 改回居中公式 → 与正文不再同线（同线断言必红）', b2.compTextLeft !== null && Math.abs(b2.compTextLeft - b2.textLeft) > 2, 'text=' + b2.textLeft + ' comp=' + b2.compTextLeft)
  await ev("(function(){var s=document.getElementById('e2e-align-bad2');if(s)s.remove();return 1})()")
  await sleep(400)
  const back2 = await meas()
  t('N2b 撤掉反例样式后恢复同线', back2.compTextLeft !== null && Math.abs(back2.compTextLeft - back2.textLeft) <= 2, 'text=' + back2.textLeft + ' comp=' + back2.compTextLeft)

  console.log('\n' + pass + ' passed, ' + fail + ' failed')
  if (fail) process.exitCode = 1
}

main()
  .then(() => { try { ws && ws.close() } catch (e) {} try { proc.kill() } catch (e) {} try { rmSync(work, { recursive: true, force: true }) } catch (e) {} process.exit(fail ? 1 : 0) })
  .catch((e) => { console.error('\nERR ' + ((e && e.stack) || e)); try { proc.kill() } catch (q) {} try { rmSync(work, { recursive: true, force: true }) } catch (q) {} process.exit(1) })
