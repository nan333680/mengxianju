// cdp-probe.mjs —— 外部进程通过 CDP 访问 window.mxj
//
// 这就是「agent 入口」的验证：不依赖 main 进程里的 executeJavaScript，
// 也不依赖任何本项目代码，只用标准协议（/json + WebSocket + Runtime.evaluate）。
//
// 用法：
//   node tools/cdp-probe.mjs [port] [expression]
//   node tools/cdp-probe.mjs 9222 "JSON.stringify(window.mxj.help())"
//   node tools/cdp-probe.mjs 9222 "(async()=>JSON.stringify(await window.mxj.state()))()"
//
// ⚠️ Runtime.evaluate 是 eval 语义，不支持顶层 await。
//    mxj.* 全是 async，必须包成 async IIFE，靠 awaitPromise 等结果。
//
// 前提：应用以 --debug-port=9222 启动。

const port = Number(process.argv[2] || 9222)
// 表达式支持 @文件：写进文件的表达式不用过 shell 的引号/重定向解析。
// 复杂测法（含 > < | $ # 或双层引号）用命令行传必被 PowerShell 吃掉 ——
// 症状是页面里抛 "SyntaxError: Invalid or unexpected token"，很难看出是 shell 干的。
const rawExpr = process.argv[3] || 'JSON.stringify(window.mxj.help())'
const expr = rawExpr.startsWith('@')
  ? (await import('node:fs')).readFileSync(rawExpr.slice(1), 'utf8')
  : rawExpr
// 第四个参数：截图存到哪（可选）。走 Page.captureScreenshot，不依赖 --once 的 capturePage。
const shotPath = process.argv[4] || null

let list
try {
  const res = await fetch('http://127.0.0.1:' + port + '/json')
  list = await res.json()
} catch (e) {
  console.error('连不上 127.0.0.1:' + port + ' —— 应用是不是没带 --debug-port 启动？')
  console.error((e && e.message) || e)
  process.exit(1)
}

const page = list.find((t) => t.type === 'page' && /index\.html/.test(t.url)) || list.find((t) => t.type === 'page')
if (!page) {
  console.error('没有 page target，现有：' + list.map((t) => t.type + ' ' + t.url).join(' | '))
  process.exit(1)
}

const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = (e) => rej(new Error('ws open failed')) })

let seq = 0
function send(method, params) {
  const id = ++seq
  return new Promise((res, rej) => {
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
}

try {
  const r = await send('Runtime.evaluate', {
    expression: expr,
    awaitPromise: true,     // mxj.* 全是 async
    returnByValue: true,
    userGesture: false
  })
  if (r.exceptionDetails) {
    console.error('页面内抛异常：' + JSON.stringify(r.exceptionDetails, null, 2))
    process.exit(2)
  }
  console.log(typeof r.result.value === 'string' ? r.result.value : JSON.stringify(r.result.value, null, 2))
  if (shotPath) {
    const fs = await import('node:fs')
    await send('Page.enable', {})
    const s = await send('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(shotPath, Buffer.from(s.data, 'base64'))
    console.error('[shot] ' + shotPath + ' (' + fs.statSync(shotPath).size + ' bytes)')
  }
} finally {
  ws.close()
}
