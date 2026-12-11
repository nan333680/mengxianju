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
    // ⚠️ 这里原来有一条 prefer(v) 的桥接（"首次同步以哪边为主"）。对应的 handler
    //    2026-12-11 删了（R35 §三 F1），桥接必须跟着删：handler 没了桥接还在的话，
    //    调用会 reject「No handler registered」，那是一个只在真点下去时才炸的悬空引用。
    /** { paired, expiresAt, daysLeft, path } —— 已经配对过没有、还有几天 */
    status: () => ipcRenderer.invoke('sync:status'),
    /** 解除配对：真删 sync.json 里的 syncKey，手机下次同步立即 401 */
    unpair: () => ipcRenderer.invoke('sync:unpair'),
    /**
     * 配对状态变化推送（主进程 → 渲染层，Q1）。
     * 手机扫码配对成功、或本机解除配对之后，主进程会推一次；cb 拿到的是 status 的同一个对象。
     *
     * ⚠️ 只推、不重放：注册晚了不会补一次当前状态，所以调用方要在注册之后
     *    自己再读一次 status（desktop-view.js 的 paintPairStatus 就是这么用的）。
     * ⚠️ cb 里抛异常不能把事件通道带崩，所以包了 try —— 一个界面的错不该让同步停摆。
     */
    onChanged: (cb) => {
      if (typeof cb !== 'function') return () => {}
      const h = (_e, s) => { try { cb(s) } catch (e) {} }
      ipcRenderer.on('sync:changed', h)
      return () => { try { ipcRenderer.removeListener('sync:changed', h) } catch (e) {} }
    }
  },
  app: {
    /** { version, dataDir, platform } —— agent 和设置页都要 */
    info: () => ipcRenderer.invoke('app:info')
  }
})

// ── 冒充 Capacitor 的 App 插件（R1 补充）────────────────────────
//
// 为什么需要：www/js/app.js 的 capPlugin() 只认 window.Capacitor.Plugins[name]。
// 桌面端没有 Capacitor，于是 renderAppVersion() / currentAppVersion() / diagAppInfo()
// 三处全都落到 WEB_VERSION_FALLBACK（那是安卓的版本号），关于页和诊断页显示的
// 是「0.5.9.x」，而桌面端实际是 0.0.10-xx —— 两个版本号系统混在一起。
//
// ⚠️ 只提供 App.getInfo，其它插件一律不给。
//    www 里有三处【不经过 isNative()、直接探测插件名】的地方：
//      embedding.js:33  Plugins.LocalEmbed
//      nativeproactive.js:14  Plugins.LocalProactive
//      app.js:5707  Plugins.BarcodeScanner
//    我们的 Plugins 里没有这三个名字 → 它们拿到 null，行为和「Capacitor 不存在」完全一致。
//
// ⚠️ isNativePlatform 必须返回 false。
//    返回 true 会让 isNative() 变真，7 处 isNative() && FS && SH 会去调不存在的原生插件。
//    返回 false 时这些分支照旧走网页回退，和现在一模一样。
contextBridge.exposeInMainWorld('Capacitor', {
  isNativePlatform: () => false,
  getPlatform: () => 'web',
  Plugins: {
    App: {
      getInfo: async () => {
        try {
          const i = await ipcRenderer.invoke('app:info')
          return { version: String((i && i.version) || ''), build: '', appId: 'com.aicompanion.desktop', name: '梦弦居' }
        } catch {
          return { version: '', build: '', appId: 'com.aicompanion.desktop', name: '梦弦居' }
        }
      }
      // 故意不给 addListener：app.js:23618 的 bindBackButton 有 !App.addListener 守卫，
      // 没有就静默跳过 —— 桌面端本来就不该响应「安卓物理返回键」。
    }
  }
})
