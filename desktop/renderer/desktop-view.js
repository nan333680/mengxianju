// desktop-view.js —— 桌面端自己的视图模块
//
// 加载方式：main.js 的 protocol.handle 在返回 index.html 时注入
//   <script type="module" src="/js/desktop-view.js"></script>
// 这个 URL 由 protocol 层从 desktop/renderer/ 提供，www/ 一个字节都不动。
//
// 为什么不用 executeJavaScript：reload 就丢，只能测试用。
// 这里随页面加载，reload 后依然是活的；而且是个真 ESM 模块，能和 www
// 共享同一份 IndexedDB（同一个 origin app://mxj，同一套 db.js）。

import { kv } from '/js/db.js'

const TAG = '[desktop-view]'

// ── 姿态解析 ─────────────────────────────────────────────
// 格式来自 posecard.js:197-204 的 normalizePose：'标签：值' + 全角竖线分隔。
// 刻意不 import posecard.js —— 它静态 import 了 api.js，为了解析一行字符串
// 把整条网络依赖链拉进视图层不划算。标签也不硬编码，跟着 text 走，
// 将来 POSE_LABEL 改了右栏自动跟上。
const SEP = '｜'

export function parsePose(text) {
  return String(text || '')
    .split(SEP)
    .map((s) => {
      const i = s.indexOf('：')
      return i < 0 ? ['', s.trim()] : [s.slice(0, i).trim(), s.slice(i + 1).trim()]
    })
    .filter((p) => p[0] && p[1])
}

// ── 启动 ─────────────────────────────────────────────────
// 现在只做「加载成功 + 数据通路可用」的自检。
// 三件事留给下一步（右栏五槽）：
//   1. 轮询 kv：lastCharId（app.js:2110 写）+ pose:<cid>
//   2. 竖排 5 行「标签 + 值」，宽度吃右栏 320，不折行
//   3. 空态「还没记下」+ 过期提示（kv 里带 at）
console.log(TAG + ' loaded')

async function selfcheck() {
  try {
    const cid = await kv.get('lastCharId', null)
    const pose = cid ? await kv.get('pose:' + cid, null) : null
    const slots = parsePose(pose && pose.text)
    console.log(
      TAG + ' selfcheck cid=' + JSON.stringify(cid) +
      ' slots=' + slots.length +
      ' [' + slots.map((p) => p[0] + '=' + p[1]).join(', ') + ']' +
      (pose && pose.at ? ' at=' + new Date(pose.at).toISOString() : '')
    )
  } catch (e) {
    console.log(TAG + ' selfcheck FAIL ' + ((e && e.message) || e))
  }
}

// ⚠️ 这个延迟是给 seed 留的：页面加载时 seed 可能还没跑完。
//    轮询实现之后这段自检就删掉。
setTimeout(selfcheck, 5000)
