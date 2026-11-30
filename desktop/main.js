// 梦弦居桌面端 —— 最小壳（0b-1 探测用）
//
// 这个文件同时承担两件事：
//   1) 验证 D2（app:// 自定义协议）：origin 恒定、ESM 能加载
//   2) 验证 D7（sessionData）：IndexedDB 到底落在哪个目录
//
// 顺序不能错：registerSchemesAsPrivileged 与 setPath 必须在 ready 之前，
// protocol.handle 必须在 ready 之后。

const { app, protocol, net, BrowserWindow } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')

const PROBE = process.argv.includes('--probe')
const ROOT = PROBE ? path.join(__dirname, 'probe') : path.join(__dirname, '..', 'www')

// --- ready 之前 -----------------------------------------------------------
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true }
  }
])

if (PROBE) {
  // 临时目录：绝不碰 文档\梦弦居\数据（D7 只是倾向，还没拍板）
  const dir = path.join(__dirname, '.probe-session')
  fs.mkdirSync(dir, { recursive: true })
  app.setPath('sessionData', dir)
}

// --- ready 之后 -----------------------------------------------------------
app.whenReady().then(async () => {
  protocol.handle('app', (req) => {
    const url = new URL(req.url)
    const rel = decodeURIComponent(url.pathname)
    const filePath = path.normalize(path.join(ROOT, rel))
    if (!filePath.startsWith(ROOT)) {
      return new Response('forbidden', { status: 403 })
    }
    return net.fetch(pathToFileURL(filePath).toString())
  })

  console.log('[probe] userData    =', app.getPath('userData'))
  console.log('[probe] sessionData =', app.getPath('sessionData'))
  console.log('[probe] root        =', ROOT)

  const win = new BrowserWindow({
    show: false,
    width: 1000,
    height: 700,
    webPreferences: { contextIsolation: true }
  })

  win.webContents.on('console-message', (event) => {
    console.log('[renderer]', event.message)
  })

  await win.loadURL('app://mxj/index.html')
  console.log('[probe] loadURL ok')

  // 给渲染进程 3 秒把 origin / ESM / IndexedDB 都跑完
  setTimeout(() => {
    console.log('[probe] done, quitting')
    app.quit()
  }, 3000)
})

app.on('window-all-closed', () => {
  /* probe 模式自己退 */
})
