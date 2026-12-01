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

// ── 右栏：姿态五槽 ───────────────────────────────────────
// ⚠️ 渲染顺序必须跟 text 里出现的顺序走，绝不能按标签下标对齐。
//    判据 C2 的样本刻意缺【中间】两槽：按下标对齐会把「手里」的值画到「姿势」行。
const RAIL_ID = 'mxj-pose'

function injectStyle() {
  if (document.getElementById(RAIL_ID + '-css')) return
  const s = document.createElement('style')
  s.id = RAIL_ID + '-css'
  s.textContent = `
    #${RAIL_ID}{
      grid-column: 3; grid-row: 1;
      display: flex; flex-direction: column;
      min-height: 0; overflow: hidden;
      border-left: 1px solid var(--line, #2a2a33);
      font-size: 13px;
    }
    #${RAIL_ID} .mxj-head{
      flex: 0 0 auto; padding: 14px 16px 10px;
      font-size: 11px; letter-spacing: .12em;
      color: var(--fg3, #7a7a8c);
    }
    #${RAIL_ID} .mxj-body{ flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 0 16px; }
    #${RAIL_ID} .mxj-row{
      display: flex; gap: 10px; align-items: baseline;
      padding: 8px 0;
      border-bottom: 1px solid rgba(255,255,255,.05);
    }
    #${RAIL_ID} .mxj-row:last-child{ border-bottom: 0; }
    /* 标签两字固定宽，值再长也只在自己那一列里换行，不挤标签 */
    #${RAIL_ID} .mxj-k{ flex: 0 0 40px; font-size: 12px; color: var(--fg3, #7a7a8c); }
    #${RAIL_ID} .mxj-v{
      flex: 1 1 auto; min-width: 0;
      line-height: 1.55;
      word-break: break-word; overflow-wrap: anywhere;
    }
    #${RAIL_ID} .mxj-foot{ flex: 0 0 auto; padding: 10px 16px 16px; font-size: 11px; color: var(--fg3, #7a7a8c); }
    #${RAIL_ID} .mxj-empty{ padding: 28px 0; text-align: center; color: var(--fg3, #7a7a8c); }
  `
  document.head.appendChild(s)
}

/** '刚刚 / N 分钟前 / N 小时前 / N 天前'（判据 C5） */
export function fmtAgo(at) {
  if (!at) return ''
  const ms = Date.now() - Number(at)
  if (!Number.isFinite(ms) || ms < 0) return '刚刚'
  const min = Math.floor(ms / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return min + ' 分钟前'
  const hr = Math.floor(min / 60)
  if (hr < 24) return hr + ' 小时前'
  return Math.floor(hr / 24) + ' 天前'
}

export function render(slots, at) {
  const rail = document.getElementById(RAIL_ID)
  if (!rail) return
  const body = rail.querySelector('.mxj-body')
  const foot = rail.querySelector('.mxj-foot')
  // 空态（判据 C4）：清干净再画，不留残影
  body.textContent = ''
  if (!slots || !slots.length) {
    const e = document.createElement('div')
    e.className = 'mxj-empty'
    e.textContent = '还没记下'
    body.appendChild(e)
    foot.textContent = ''
    return
  }
  for (const [k, v] of slots) {
    const row = document.createElement('div')
    row.className = 'mxj-row'
    const kk = document.createElement('span')
    kk.className = 'mxj-k'
    kk.textContent = k
    const vv = document.createElement('span')
    vv.className = 'mxj-v'
    vv.textContent = v
    row.append(kk, vv)
    body.appendChild(row)
  }
  foot.textContent = fmtAgo(at)
}

/** 读某个角色的姿态并渲染。cid 为空 = 空态。 */
export async function renderFor(cid) {
  let pose = null
  try { pose = cid ? await kv.get('pose:' + cid, null) : null } catch (e) { console.log(TAG + ' read FAIL ' + ((e && e.message) || e)) }
  render(parsePose(pose && pose.text), pose && pose.at)
  return pose
}

// C9：窗口窄于 900 时 desktop.css 的 @media 失效、回到手机布局，
// 但 #mxj-pose 是我们自己建的，不在那段 @media 里 —— 不判的话会浮在手机上。
// 断点必须和 desktop.css 的 @media (min-width: 900px) 保持一致。
const RAIL_MIN_W = 900

function syncRailVisible() {
  const rail = document.getElementById(RAIL_ID)
  if (!rail) return
  rail.style.display = window.innerWidth >= RAIL_MIN_W ? '' : 'none'
}

function mount() {
  if (document.getElementById(RAIL_ID)) return
  injectStyle()
  const el = document.createElement('aside')
  el.id = RAIL_ID
  el.innerHTML = '<div class="mxj-head">此刻</div><div class="mxj-body"></div><div class="mxj-foot"></div>'
  document.body.appendChild(el)
  syncRailVisible()
  window.addEventListener('resize', syncRailVisible)
  console.log(TAG + ' rail mounted')
}

// ── 轮询（判据 C3 跟随 / C8 性能）──────────────────────────
// lastCharId 是唯一的角色来源：curCharId 是 app.js 私有的（:430），拿不到。
// 500ms 读两次的代价可忽略，但重绘必须只在【变了】的时候做。
const POLL_MS = 500
let _cid = null      // 上一次看到的角色
let _text = null     // 上一次画过的 pose.text（null = 强制重画一次）
let _timer = 0

async function tick() {
  // C8：页面隐藏时完全跳过 —— 不读 kv、不重绘。
  // 恢复靠下面的 visibilitychange 立刻补一次，不是干等下一个周期。
  // 隐藏 或 窗口太窄（右栏不可见）都跳过读取
  if (document.hidden || window.innerWidth < RAIL_MIN_W) { schedule(); return }
  try {
    const cid = await kv.get('lastCharId', null)
    if (cid !== _cid) {
      _cid = cid
      _text = null
      // 先清空再读：不加这句，切到「没有姿态的角色」时会留着上一角色的五槽（C4 残影）
      render([], null)
    }
    if (cid) {
      const pose = await kv.get('pose:' + cid, null)
      const t = String((pose && pose.text) || '')
      if (t !== _text) {
        _text = t
        render(parsePose(t), pose && pose.at)
      }
    }
  } catch (e) {
    console.log(TAG + ' poll FAIL ' + ((e && e.message) || e))
  }
  schedule()
}

function schedule() {
  clearTimeout(_timer)
  _timer = setTimeout(tick, POLL_MS)
}

// C8 的「恢复瞬间」：这是最常见的遗漏点 —— 恢复后要立刻读一次，
// 而不是等下一个 500ms 周期之外再多等一轮。
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { clearTimeout(_timer); tick() }
})

// 测试入口。render / fmtAgo / parsePose 都是生产函数本身，不是测试复制品 ——
// 直接喂 at 测出来的结论才算数。
window.__mxjPose = { renderFor, render, parsePose, fmtAgo, mount, RAIL_ID, tick }

// ── 左栏：右键编辑（判据 D5）──────────────────────────────
// 卡片里的「编辑」徽章和 ✎ 都被 CSS 收掉了，编辑入口搬到右键。
// ⚠️ 只有 ✎ 带 data-edit；.badge 不带，它点下去走的是 selectChar（切角色）。
// 这里靠两个事实：el.onclick 绑在【卡片】上（不是父容器），所以子元素的事件照样冒泡；
// HTMLElement.click() 是合成事件、不做命中测试，所以 display:none 的 ✎ 也能派发。
// 每次右键都【现场查】[data-edit]，不在记忆里存节点引用 ——
// 卡片列表是 innerHTML 重建的，存引用第二天就指向已废弃的节点了。
document.addEventListener('contextmenu', (e) => {
  const card = e.target && e.target.closest ? e.target.closest('#char-list .char-card') : null
  if (!card) return
  const src = card.querySelector('[data-edit]')
  if (!src) return
  e.preventDefault()
  src.click()
})

mount()
tick()
console.log(TAG + ' loaded')
