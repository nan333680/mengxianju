// preload.js —— 渲染进程 ↔ 主进程的桥
//
// 为什么必须有它：渲染进程写的东西（localStorage）主进程读不到。
// 而 HTTP server 跑在主进程，它启动时就必须知道「开没开、哪个端口、什么 key」。
// 没有这条通道，设置页的开关就永远传不到主进程。
//
// 它同时是两件事的共同前置：
//   ├─ HTTP 开关 / key 显示（这一轮）
//   └─ 备份导出 Filesystem 桥（还没做）
//
// contextIsolation 保持 true：暴露的是一个白名单对象，不是整个 ipcRenderer。
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('mxjBridge', {
  http: {
    /** { enabled, port, key, running } */
    status: () => ipcRenderer.invoke('http:status'),
    /** 开在指定端口（不传就用上次的/默认 9223） */
    enable: (port) => ipcRenderer.invoke('http:enable', port),
    disable: () => ipcRenderer.invoke('http:disable'),
    /** 重新生成 key，旧 key 立即失效 */
    regen: () => ipcRenderer.invoke('http:regen')
  },
  sync: {
    /** 生成一次性配对链接：{ok, primary, all:[{ip,name,virt,url}], token, port, ttlSec, firewallHint} */
    pair: () => ipcRenderer.invoke('sync:pair'),
    /** 读/写「首次同步以哪边为主」。设备级，不进 kv。v 省略 = 读 */
    prefer: (v) => ipcRenderer.invoke('sync:prefer', v),
    /** { paired, expiresAt, daysLeft, path } —— 已经配对过没有、还有几天 */
    status: () => ipcRenderer.invoke('sync:status'),
    /** 解除配对：真删 sync.json 里的 syncKey，手机下次同步立即 401 */
    unpair: () => ipcRenderer.invoke('sync:unpair')
  },
  app: {
    /** { version, dataDir, platform } —— agent 和设置页都要 */
    info: () => ipcRenderer.invoke('app:info')
  }
})
