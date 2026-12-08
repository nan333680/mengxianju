// dpr-check.mjs —— 不同 DPR 下紫条长什么样（R15 / 「未验」清单的最后一条）
//
// 为什么用真窗口：--hidden 的实例里 CDP 注入的 mouseMoved 推不动 :hover，
// 截图还会干扰指针状态（细节见 desktop/tools/e2e-seam.mjs 的注释）。
// 所以这个脚本会弹一个窗口十几秒。
//
// 用法：node desktop/tools/dpr-check.mjs
//   产出 tmp/dpr-<值>.png 和 tmp/dpr-verify.json
//   像素判定用 Python（Node 里解 PNG 不值得）：
//
//   python - <<'PY'
//   import json
//   from PIL import Image
//   for it in json.load(open('tmp/dpr-verify.json', encoding='utf-8')):
//       im = Image.open('tmp/' + it['file']).convert('RGB')
//       W, H = im.size; y = H // 2; x0 = int(round(it['seam'] * it['real']))
//       L = im.getpixel((x0 - 20, y)); R = im.getpixel((x0 + 20, y))
//       run = best = []
//       for x in range(x0 - 30, x0 + 30):
//           p = im.getpixel((x, y))
//           if p != L and p != R: run.append(x)
//           else:
//               if len(run) > len(best): best = run
//               run = []
//       if len(run) > len(best): best = run
//       print(it['want'], '紫条物理宽', best[-1] - best[0] + 1, '期望', 9 * it['real'])
//   PY
//
// 实测（0.0.10-33，窗口 1280×860）：
//   DPR 1     -> 10 物理（期望 9.0）
//   DPR 1.25  -> 12 物理（期望 11.2）
//   DPR 1.5   -> 14 物理（期望 13.5）
//   DPR 2     -> 18 物理（期望 18.0）
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const SHOT_DIR = path.resolve(ROOT, '..', 'tmp')
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const PORT = 9342
const rootDir = mkdtempSync(path.join(tmpdir(), 'mxj-dpr-'))
const env = Object.assign({}, process.env)
delete env.ELECTRON_RUN_AS_NODE
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let proc = null, ws = null, msgId = 0

function raw(m, p) {
  return new Promise((res, rej) => {
    const id = ++msgId
    const on = (e) => {
      let x = null
      try { x = JSON.parse(e.data) } catch (err) { return }
      if (x.id !== id) return
      ws.removeEventListener('message', on)
      if (x.error) return rej(new Error(JSON.stringify(x.error)))
      res(x.result)
    }
    ws.addEventListener('message', on)
    ws.send(JSON.stringify({ id, method: m, params: p || {} }))
  })
}
const ev = (e) => raw('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })
  .then((r) => { if (r && r.exceptionDetails) throw new Error(r.exceptionDetails.text); return r && r.result ? r.result.value : undefined })
const move = (x, y) => raw('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0, clickCount: 0 })

async function shot(n) {
  await raw('Page.bringToFront', {}).catch(() => {})
  const r = await Promise.race([
    raw('Page.captureScreenshot', { format: 'png' }),
    new Promise((x) => setTimeout(() => x(null), 15000)),
  ])
  if (!r || !r.data) { console.log('  FAIL ' + n); return false }
  writeFileSync(path.join(SHOT_DIR, n), Buffer.from(r.data, 'base64'))
  console.log('  OK   ' + n)
  return true
}

async function main() {
  proc = spawn(ELECTRON, [ROOT, '--debug-port=' + PORT, '--size=1280x860',
    '--user-data-dir=' + path.join(rootDir, 'ud'), '--data-dir=' + path.join(rootDir, 'dd')], { env, stdio: 'ignore' })
  let list = null
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch('http://127.0.0.1:' + PORT + '/json'); list = await r.json(); if (list && list.length) break } catch (e) {}
    await sleep(300)
  }
  const page = list.find((x) => x.type === 'page' && /index\.html/.test(x.url)) || list.find((x) => x.type === 'page')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  for (let i = 0; i < 80; i++) { if (await ev("!!document.getElementById('mxj-h-left')")) break; await sleep(300) }
  await sleep(2200)

  const out = []
  for (const dpr of [1, 1.25, 1.5, 2]) {
    await raw('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: dpr, mobile: false })
    await sleep(900)
    const g = JSON.parse(await ev("JSON.stringify((()=>{" +
      "const l=document.getElementById('mxj-h-left');const rb=l.getBoundingClientRect();" +
      "return {seam:rb.left+rb.width/2, dpr:devicePixelRatio, iw:innerWidth, ih:innerHeight}})())"))
    await move(g.seam - 25, 400); await sleep(180)
    await move(g.seam, 400); await sleep(520)
    const st = JSON.parse(await ev("JSON.stringify((()=>{" +
      "const l=document.getElementById('mxj-h-left');const ca=getComputedStyle(l,'::after'), cb=getComputedStyle(l,'::before');" +
      "return {op:ca.opacity, beforeW:cb.width, afterW:ca.width, elW:getComputedStyle(l).width}})())"))
    const name = 'dpr-' + String(dpr).replace('.', '_') + '.png'
    const ok = await shot(name)
    const rec = { want: dpr, real: g.dpr, seam: g.seam, iw: g.iw, ih: g.ih, op: st.op, beforeW: st.beforeW, afterW: st.afterW, elW: st.elW, file: name, ok }
    out.push(rec)
    console.log('  dpr=' + dpr + ' 实际=' + g.dpr.toFixed(3) + ' seam=' + g.seam.toFixed(1) + ' 元素=' + st.elW + ' 紫条=' + st.beforeW + ' 线=' + st.afterW + ' op=' + st.op)
    await move(10, 400); await sleep(200)
  }
  writeFileSync(path.join(SHOT_DIR, 'dpr-verify.json'), JSON.stringify(out, null, 1))
  await raw('Emulation.clearDeviceMetricsOverride', {})
}

main().then(() => { try { ws.close() } catch (e) {} try { proc.kill() } catch (e) {} try { rmSync(rootDir, { recursive: true, force: true }) } catch (e) {}
  console.log('done'); process.exit(0) })
  .catch((e) => { console.error('ERR ' + e.message); try { proc.kill() } catch (x) {} process.exit(1) })
