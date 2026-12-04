// bg3.mjs —— 判据 BG3：描边【参数】上界检查
//
// 管的是「参数漂移」，不是「字看不看得清」。
// 可读性没有自动判据（BG1/BG2 都因为采样位置绕开了描边本身而作废），
// 这条只保证没有人偷偷把 blur 或透明度调到设计意图之外。
//
// 规则：
//   text-shadow 首个阴影的模糊半径 ≤ 0.2 × font-size
//   首个阴影的不透明度 ≤ 0.85
// 当前值：15px 字号 → 上限 3px，实写 3px；不透明度 .85 —— 两项都正好卡在边界。
//
// 用法：先带 --debug-port 启动，然后
//   node tools/bg3.mjs [port]

const port = Number(process.argv[2] || 9333)

let list
try {
  const res = await fetch('http://127.0.0.1:' + port + '/json')
  list = await res.json()
} catch {
  console.error('连不上 127.0.0.1:' + port + ' —— 应用是不是没带 --debug-port 启动？')
  process.exit(1)
}
const page = list.find((t) => t.type === 'page' && /index\.html/.test(t.url)) || list.find((t) => t.type === 'page')
if (!page) { console.error('没有 page target'); process.exit(1) }

const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws open failed')) })

let seq = 0
const send = (method, params) => new Promise((res, rej) => {
  const id = ++seq
  const onMsg = (ev) => {
    let m
    try { m = JSON.parse(ev.data) } catch { return }
    if (m.id !== id) return
    ws.removeEventListener('message', onMsg)
    if (m.error) rej(new Error(JSON.stringify(m.error)))
    else res(m.result)
  }
  ws.addEventListener('message', onMsg)
  ws.send(JSON.stringify({ id, method, params }))
})

const expr = `(() => {
  const bub = document.querySelector('#view-chat #messages .msg .bub');
  if (!bub) return JSON.stringify({ error: 'no .bub' });
  const cs = getComputedStyle(bub);
  return JSON.stringify({ shadow: cs.textShadow, fontSize: parseFloat(cs.fontSize) });
})()`

try {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) { console.error('页面内抛异常', JSON.stringify(r.exceptionDetails)); process.exit(2) }
  const { shadow, fontSize, error } = JSON.parse(r.result.value)
  if (error) { console.error(error); process.exit(2) }

  // getComputedStyle 返回形如：
  //   "rgba(0, 0, 0, 0.85) 0px 0px 3px, rgba(0, 0, 0, 0.7) 0px 1px 2px"
  // 取第一个（逗号在 rgb()/rgba() 里也出现，所以按 "), " 之外的顶层逗号切）
  const parts = []
  let depth = 0, cur = ''
  for (const ch of shadow) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; continue }
    cur += ch
  }
  if (cur.trim()) parts.push(cur.trim())

  const first = parts[0] || ''
  const alphaM = first.match(/rgba?\([^)]*,\s*([\d.]+)\s*\)/)
  const alpha = alphaM ? Number(alphaM[1]) : 1
  // blur 是第三个长度值（x y blur）
  const lens = [...first.matchAll(/(-?[\d.]+)px/g)].map((m) => Number(m[1]))
  const blur = lens.length >= 3 ? lens[2] : 0

  const blurMax = Number((fontSize * 0.2).toFixed(3))
  const passBlur = blur <= blurMax + 1e-6
  const passAlpha = alpha <= 0.85 + 1e-6

  console.log(JSON.stringify({
    fontSize, shadow, layers: parts.length,
    firstBlurPx: blur, blurMaxPx: blurMax, passBlur,
    firstAlpha: alpha, alphaMax: 0.85, passAlpha,
    pass: passBlur && passAlpha,
  }, null, 2))
  process.exit(passBlur && passAlpha ? 0 : 3)
} finally {
  ws.close()
}
