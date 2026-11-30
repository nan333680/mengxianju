// 0b-1 的三项探测，全部通过 console 上报给主进程
console.log('origin = ' + location.origin)

// 1) ESM 能加载到这一步，本身就说明 import 没被 CORS 拦死
console.log('esm = ok')

// 2) IndexedDB 能不能开、能不能写
try {
  const db = await new Promise((res, rej) => {
    const req = indexedDB.open('probe-db', 1)
    req.onupgradeneeded = () => { req.result.createObjectStore('t', { keyPath: 'id' }) }
    req.onsuccess = () => res(req.result)
    req.onerror = () => rej(req.error)
  })
  await new Promise((res, rej) => {
    const tx = db.transaction('t', 'readwrite')
    tx.objectStore('t').put({ id: 1, v: 'hello', at: Date.now() })
    tx.oncomplete = res
    tx.onerror = () => rej(tx.error)
  })
  console.log('indexeddb = ok')
} catch (e) {
  console.log('indexeddb = FAIL ' + (e && e.message))
}
