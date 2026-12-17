// desktop-view.js —— 桌面端自己的视图模块
//
// 加载方式：main.js 的 protocol.handle 在返回 index.html 时注入
//   <script type="module" src="/js/desktop-view.js"></script>
// 这个 URL 由 protocol 层从 desktop/renderer/ 提供，www/ 一个字节都不动。
//
// 为什么不用 executeJavaScript：reload 就丢，只能测试用。
// 这里随页面加载，reload 后依然是活的；而且是个真 ESM 模块，能和 www
// 共享同一份 IndexedDB（同一个 origin app://mxj，同一套 db.js）。

import { kv, msgs, uid } from '/js/db.js'
import { activePath } from '/js/branch.js'
import { snapshot, merge, applyDelta, findCycles } from './sync-core.js'
import { applyI18n } from '/js/i18n.js'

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
    /* ── 面板条（R4）────────────────────────────────────────
       右栏是一个槽位，同一时刻只显示一个面板，靠这一排切换。
       查了四家都是这个结构（Figma 顶部 tab / VS Code Secondary Side Bar
       / macOS Inspector 从右侧滑入 / molibot「共用同一槽位，最多打开一个」），
       没有一家是多个面板竖向堆叠 —— 320px 堆两个没法看。
       ⚠️ 用图标不写字：算过，「这一轮用了什么」6 个字 72px + padding 88px，
          四个面板光 tab 就 300px+，标题栏一点不剩。图标 24×4 = 108px。
       ⚠️ 每个按钮必须有 title + 可读文本，纯图标新用户认不出来。 */
    #${RAIL_ID} .mxj-bar{
      flex: 0 0 auto; display: flex; align-items: center; gap: 2px;
      padding: 6px 8px 6px 10px;
      /* 0.0.10-39：三栏顶栏统一高度（R23）。min-height 撑到 48，内容自己居中。
         底色和横线也一起对齐：左/中两栏顶栏都是 --bg2 底 + --line 线，
         右栏原来是"透明底 + 5% 白线"，三条横线摆在一起时只有它不同色。 */
      min-height: var(--mxj-band, 48px);
      background: var(--bg2);
      border-bottom: 1px solid var(--line);
    }
    #${RAIL_ID} .mxj-bar-btn{
      width: 28px; height: 28px; padding: 0; flex: 0 0 auto;
      display: flex; align-items: center; justify-content: center;
      border: 0; border-radius: 8px; background: transparent; cursor: pointer;
      color: var(--fg3, #7a7a8c); font-size: 15px; line-height: 1;
      transition: color .12s, background .12s;
    }
    #${RAIL_ID} .mxj-bar-btn:hover{ color: var(--fg, #e6e6ee); background: rgba(255,255,255,.07); }
    #${RAIL_ID} .mxj-bar-btn.on{ color: var(--fg, #e6e6ee); background: rgba(255,255,255,.1); }
    #${RAIL_ID} .mxj-bar-sp{ flex: 1 1 auto; }
    /* 标题栏：左边标题（检查器面板还会带来源），右边折叠箭头 */
    #${RAIL_ID} .mxj-head{
      flex: 0 0 auto; padding: 8px 8px 6px 16px;
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      font-size: 11px; letter-spacing: .12em;
      color: var(--fg3, #7a7a8c);
    }
    #${RAIL_ID} .mxj-head-t{
      min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    #${RAIL_ID} .mxj-head-slot{ display: flex; align-items: center; gap: 4px; flex: 0 0 auto; }
    #${RAIL_ID} .mxj-body{ flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 0 16px; }
    #${RAIL_ID} .mxj-panel{ min-height: 0; }
    /* 设置面板装的是 app.js 的 #drawer-menu，它自带内边距，这里别再叠一层 */
    #${RAIL_ID} .mxj-panel[data-panel="settings"]{ padding-right: 4px; }
    /* 停靠用的隐藏容器：#drawer-menu 不显示时要留在 DOM 里（app.js 用 id 找它），
       不能直接 remove —— 否则 renderDrawerMenu 会早退，菜单再也画不出来。 */
    #mxj-menu-park{ display: none; }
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
    /* ── 本机桥（R13）───────────────────────────────────
       全屏浮层，不参与 .view 的页面栈（.view 的显隐归 app.js 的 _renderView）。
       定宽 560：二维码 160 放得下、Key 24 字符不折、网卡地址两三个也够。
       它原来在满宽设置页里被拉成 1318px 一条横幅 —— 那才是它难看的原因，
       不是「埋得深」（代码一直在最上面，main.insertBefore(…, firstChild)）。
       ⚠️ 下面那条 width:100% 不能省：margin auto 在 flex 子项上会覆盖 stretch，
          只写 max-width 会缩到内容宽（设置页那边实测过 808/960 都变 684）。 */
    #view-bridge{
      /* ⚠️ 顶上的 36px 是系统标题栏（desktop.css 末段），这一页不能盖住它 */
      position: fixed; inset: 36px 0 0 0; z-index: 300;
      display: none; flex-direction: column;
      background: var(--bg, #12121a);
    }
    #view-bridge.on{ display: flex; }
    /* 对齐：标题和下面的内容必须落在同一条左缘。
       原来 head 直接 padding:10px 14px —— 2000 多宽的窗口里标题在 x=14、
       内容在 (窗口−560)/2 = 736，视线要横跨 700 多 px 才把两者连起来，
       这就是「丑」里唯一不需要审美判断的那条。现在 head 里再套一层 560 定宽。 */
    #view-bridge .mxj-bridge-head{
      flex: 0 0 auto;
      border-bottom: 1px solid rgba(255,255,255,.07);
    }
    #view-bridge .mxj-bridge-head-in{
      width: 100%; max-width: 560px; margin: 0 auto; box-sizing: border-box;
      display: flex; align-items: center; gap: 10px;
      padding: 10px 20px;   /* 左右 20 = 内容列的 padding，两条左缘才对得上 */
    }
    #view-bridge .mxj-bridge-back{
      width: 32px; height: 32px; padding: 0; flex: 0 0 auto;
      display: flex; align-items: center; justify-content: center;
      border: 0; border-radius: 8px; background: transparent; cursor: pointer;
      color: var(--fg, #e6e6ee); font-size: 17px; line-height: 1;
    }
    #view-bridge .mxj-bridge-back:hover{ background: rgba(255,255,255,.07); }
    #view-bridge .mxj-bridge-t{ font-size: 14px; font-weight: 600; color: var(--fg, #e6e6ee); }
    /* 整页内容：不再是一张卡片，所以没有边框也没有卡片底色 */
    #mxj-http-panel.mxj-bridge-body{
      flex: 1 1 auto; min-height: 0; overflow-y: auto;
      width: 100%; max-width: 560px; margin: 0 auto; box-sizing: border-box;
      padding: 20px 20px 40px;
      font-size: 13px; line-height: 1.5;   /* 1.7 → 1.5：三块加起来才 4 屏，不用那么松 */
    }
    /* 卡片化：三块原来只有 22px 空白隔开，读起来是一坨连续文字。
       层级靠「每块一个标题」建立，不靠字号堆叠 —— 一个区域只有一件事最显眼。 */
    #mxj-http-panel .mxj-hp-block{
      margin-bottom: 16px;   /* 8 的倍数 */
      padding: 16px 16px 8px;
      border: 1px solid rgba(255,255,255,.07);
      border-radius: 10px;
      background: rgba(255,255,255,.035);
    }
    #mxj-http-panel .mxj-hp-block:last-child{ margin-bottom: 0; }
    #mxj-http-panel .mxj-hp-h{
      font-weight: 600; font-size: 13.5px; margin-bottom: 8px;
      color: var(--fg, #e6e6ee);
    }
    #mxj-http-panel .mxj-hp-h i{ font-style: normal; color: var(--fg3, #7a7a8c); margin-right: 8px; }
    #mxj-http-panel .mxj-hp-row{ display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 8px 0; }
    #mxj-http-panel code{
      background: rgba(0,0,0,.35); padding: 2px 6px; border-radius: 5px;
      font-size: 12px; word-break: break-all;
    }
    #mxj-http-panel .mxj-hp-btn{
      padding: 6px 12px; border-radius: 8px; cursor: pointer;
      border: 1px solid var(--line, #2a2a33); background: var(--bg3, #23232c);
      color: var(--fg, #e6e6ee); font: inherit; font-size: 12.5px;
    }
    #mxj-http-panel .mxj-hp-btn:active{ opacity: .7; }
    #mxj-http-panel .mxj-hp-hint{ margin-top: 8px; font-size: 11.5px; line-height: 1.45; color: var(--fg3, #7a7a8c); }
    #mxj-http-panel .mxj-num{
      width: 64px; padding: 3px 6px; border-radius: 6px; text-align: center;
      border: 1px solid var(--line, #2a2a33); background: var(--bg3, #23232c);
      color: var(--fg, #e6e6ee); font: inherit; font-size: 12.5px;
    }
    /* 二维码是黑白的，深色背景下要给它一块白底，否则扫码器读不出对比度 */
    #mxj-http-panel #mxj-sync-qr{
      width: 160px; height: 160px; padding: 8px; border-radius: 8px; background: #fff;
    }
    /* 右键提示：只浮在左栏底部，不做全屏 toast —— 夸父式提示会被当成广告关掉 */
    #mxj-hint{
      position: absolute; left: 12px; bottom: 12px; z-index: 5;
      max-width: 200px; padding: 8px 12px; border-radius: 8px;
      background: rgba(30,32,44,.97); border: 1px solid var(--line, #2a2a33);
      font-size: 12px; line-height: 1.5; color: var(--fg2, #b9b9c9);
      pointer-events: none;
      box-shadow: 0 6px 20px rgba(0,0,0,.35);
    }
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

/** 画姿态五槽。host 不给时画进右栏 .mxj-body（测试与老调用方走这条）。 */
export function render(slots, at, host) {
  // ⚠️ 默认宿主是【当前面板】，不是 .mxj-body。
  //    写 .mxj-body 会让 el.textContent='' 连 .mxj-panel 一起删掉 ——
  //    面板没了，下一次 tick 就再也找不到它，界面停在空白上（这个 bug 犯过一次）。
  const el = host
    || document.querySelector('#' + RAIL_ID + ' .mxj-panel')
    || document.querySelector('#' + RAIL_ID + ' .mxj-body')
  if (!el) return
  // 空态（判据 C4）：清干净再画，不留残影
  el.textContent = ''
  if (!slots || !slots.length) {
    const e = document.createElement('div')
    e.className = 'mxj-empty'
    e.textContent = '还没记下'
    el.appendChild(e)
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
    el.appendChild(row)
  }
  // 「N 分钟前」原来是独立的 .mxj-foot（贴在栏底）。面板条之后栏底不再固定，
  // 时间跟着内容走更像一句注脚，也不会在只显示两槽时浮在中间。
  if (at) {
    const f = document.createElement('div')
    f.className = 'mxj-foot'
    f.textContent = fmtAgo(at)
    el.appendChild(f)
  }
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
  el.innerHTML =
    '<div class="mxj-bar"></div>' +
    '<div class="mxj-head"><span class="mxj-head-t">此刻</span><span class="mxj-head-slot"></span></div>' +
    '<div class="mxj-body"></div>'
  document.body.appendChild(el)
  // #drawer-menu 的停靠位：设置面板显示时把它搬进 .mxj-body，
  // 切走时搬回这里。app.js 用 $('drawer-menu') 按 id 找它，位置在哪都行。
  if (!document.getElementById('mxj-menu-park')) {
    const park = document.createElement('div')
    park.id = 'mxj-menu-park'
    document.body.appendChild(park)
  }
  mountBar()
  syncRailVisible()
  window.addEventListener('resize', syncRailVisible)
  console.log(TAG + ' rail mounted')
}

// ── 栏宽拖拽（判据 K5 / K6 / K7）────────────────────────────
// 规矩（施工单）：门敞开，只守一个技术底 —— 中栏 ≥ 320px。
//
// 左栏、右栏【不设上限也不设下限】。侧栏已经有 min-width:0 + overflow:hidden
// （desktop.css），所以拖到 0 只是"看不见"，不是"布局坏了"。
// 拖到 400 字少点读起来累 —— 那是审美问题，用户自己承担；拖到 200 按钮组
// 溢出、气泡横向撑破 —— 那才是坏掉。这条分界线就是 MID_MIN。
//
// 三条约束必须一起守，少一条 K7 就会漏：
//   1) 拖动中：cap = 窗口宽 − 另一栏 − 320
//   2) 窗口缩小时：colwFit() 等比例让位（保存在左栏 800 + 缩窗口时中栏会掉到 160）
//   3) 启动恢复时：从 localStorage 读出来的值【也要过一遍 fit】
//      —— 存盘时窗口是 1920，下次在 1280 的屏上打开，直接 apply 就是坏的
const COLW_KEY = 'mxj:colw'
const COLW_DEF = { left: 240, right: 320 }
const MID_MIN = 320        // ⚠️ 必须和 desktop.css 的「中栏底线」概念一致

// left/right 永远是【展开时】的宽度；收起只是不让它占格子。
// 这样展开时直接读 _colw.left 就恢复了，不需要另存一份"收起前是多少"。
let _colw = {
  left: COLW_DEF.left,
  right: COLW_DEF.right,
  leftCollapsed: false,
  rightCollapsed: false,
}

// 某一侧实际占的宽度（收起 = 0）。所有算术都必须走它，
// 少一处（比如直接读 _colw.left）就会把收起的栏算成 240 宽，中栏凭空少 240。
function colwEff(side) {
  return side === 'left'
    ? (_colw.leftCollapsed ? 0 : _colw.left)
    : (_colw.rightCollapsed ? 0 : _colw.right)
}

// 设置抽屉打开时右栏的临时下限（判据 P1/P2）。
// 右栏本身【不设下限】（用户说过"后果自负"），但设置是系统界面：
// 那时候他不是在看自己的布局，是在操作软件本身。40px 宽的抽屉里
// 每一项菜单都被挤成竖排单字，他连"这能滚"都看不出来。
// ⚠️ 0.0.10-38：从 320 降到 140。
//    320 是为了防"40px 宽的抽屉里每项被挤成竖排单字"，那个理由是真的：
//    实测 166 宽时 "世界书" 只有 15px 宽、58px 高（一个字一行）。
//    但 320 的代价是【跳变】：用户真实配置里右栏是 166，一开设置就跳到 320，
//    中间内容同时缩 154px，关掉又弹回来。
//    现在改成：窄栏也能用（见下面 mxj-rail-narrow + desktop.css 里藏掉说明文字），
//    下限只留一个"再窄就真没法读"的兜底。用户说过右栏宽度后果自负，那就不该替他决定。 
const MID_DRAWER = 140

// 只影响 --mxj-right 的计算结果，【不写 _colw、不写 localStorage】——
// 这是一次临时的显示修正，不是对用户布局设置的修改。
let _drawerForceWide = false

function colwApply() {
  const de = document.documentElement.style
  de.setProperty('--mxj-left', colwEff('left') + 'px')
  const base = colwEff('right')
  // ⚠️ 收起的优先级高于「设置面板要够宽」。
  //
  // 原来这里只判 _drawerForceWide：设置态它恒为 true，于是收起时
  //   --mxj-right = max(0, 320) = 320
  // 栏宽纹丝不动，但 colwToggle 已经把 collapsed 翻了、箭头被 railTgHome 搬走、
  // 手柄被 .mxj-r-collapsed 藏掉、图标也翻了 —— 用户点一下，四个视觉反馈全变，
  // 唯独最该变的宽度没变。那不是「没生效」，是【假反馈】，比没反应更糟。
  //
  // 修法不写成「在 colwToggle 里清 _drawerForceWide」：那样只堵住折叠按钮这一条路，
  // colwToggleBoth(Ctrl+Alt+B) 和将来任何新入口都会再漏一次。这里是所有路径的汇合点。
  // 也不能直接把 _drawerForceWide 清掉：那样展开回来右栏停在用户值（可能 200），
  // 设置面板又被挤成竖排单字 —— 正是 MID_DRAWER 要防的。所以要的是
  // 「收起时压掉下限、展开时下限回来」，不是清状态位。
  const wide = _drawerForceWide && !_colw.rightCollapsed
  de.setProperty('--mxj-right', (wide ? Math.max(base, MID_DRAWER) : base) + 'px')
  // 收起状态的 class 给 CSS 用：手柄要藏、折叠按钮要换位置和图标方向
  document.body.classList.toggle('mxj-l-collapsed', !!_colw.leftCollapsed)
  document.body.classList.toggle('mxj-r-collapsed', !!_colw.rightCollapsed)
  // 右栏窄到放不下"标题 + 右侧说明"两列时，让 CSS 把说明那一列去掉（见 desktop.css）。
  // 阈值 240：低于它，"按关键词注入设定"会把标题挤成竖排单字。
  // 收起状态不算窄 —— 那时整栏不占格子，判断宽窄没有意义。
  document.body.classList.toggle('mxj-rail-narrow', !_colw.rightCollapsed && colwEff('right') < 240)
  // 收起后栏宽是 0，住在栏里的箭头会被裁没 —— 位置要跟着收起状态搬家
  railTgHome(document.body.classList.contains(RAIL_SETTINGS))
}

// 抽屉打开 → 右栏至少 MID_DRAWER（39 版起是 140，原来是 320）；
// 关闭 → 回到用户自己的值（重算一遍就是原值）
function ensureDrawerWidth() {
  if (colwEff('right') >= MID_DRAWER) { _drawerForceWide = false; return }
  _drawerForceWide = true
  colwApply()
}

function restoreAfterDrawer() {
  if (!_drawerForceWide) return
  _drawerForceWide = false
  colwApply()
}

// 返回 true = 值被改动了（调用方据此决定要不要重画）
function colwFit() {
  const W = window.innerWidth
  const avail = Math.max(0, W - MID_MIN)
  const l = colwEff('left'), r = colwEff('right')
  if (l + r <= avail) return false
  // 等比例让位：一次性把某一栏砍到 0 会让用户以为拖坏了，
  // 两边各让一点，他松手时看到的是"窗口太窄"，不是"我的手柄失效了"。
  const k = avail / Math.max(1, l + r)
  // 只缩【展开中】的那一侧：收起的本来就是 0，缩它没有意义
  if (!_colw.leftCollapsed) _colw.left = Math.max(0, Math.round(_colw.left * k))
  if (!_colw.rightCollapsed) _colw.right = Math.max(0, Math.round(_colw.right * k))
  return true
}

function colwSave() {
  try { localStorage.setItem(COLW_KEY, JSON.stringify(_colw)) } catch (e) {}
}

function colwLoad() {
  try {
    const v = JSON.parse(localStorage.getItem(COLW_KEY) || 'null')
    // 只认数字，不认 "240px" —— 存进来的是 {left:240,right:320,leftCollapsed,rightCollapsed}
    if (v && Number.isFinite(v.left) && Number.isFinite(v.right) && v.left >= 0 && v.right >= 0) {
      _colw = {
        left: v.left,
        right: v.right,
        leftCollapsed: v.leftCollapsed === true,
        rightCollapsed: v.rightCollapsed === true,
      }
    }
  } catch (e) { /* 存坏了就回默认，不是致命问题 */ }
  colwFit()
  colwApply()
}

// 拖分栏时的提示条。
//
// ⚠️ 2026-12-11 改：**不再显示数值**（原来打「左 41 · 中 1665 · 右 1」）。
//    那是内部布局参数，用户拿它没有任何用，反而抢注意力 —— VS Code / Figma / DevTools
//    拖分栏都是零数值、只把分隔线高亮。唯一需要解释的状态是「到底了」，
//    因为那时拖动没反应，不说明白会以为卡住。
//    ⚠️ 别再把它改回数值显示。
function colwTip(tip, ev, atMin) {
  if (!atMin) { tip.classList.remove('on'); return }   // 没触底就不显示
  const W = window.innerWidth
  tip.textContent = '中栏最窄了'
  tip.classList.add('on')
  // 贴着手柄、但不能顶出右边缘
  tip.style.left = Math.min(ev.clientX + 16, W - 120) + 'px'
  tip.style.top = Math.min(ev.clientY + 18, window.innerHeight - 40) + 'px'
}

// ⚠️ 这里曾经是整轮最严重的 bug，写清楚免得改回去。
//
// 原来 pointermove / pointerup 都绑在【9px 宽的手柄元素】上，靠 setPointerCapture
// 保证鼠标移出后还能收到事件。代码里那句 try/catch 就是在吞 capture 失败的异常 ——
// 作者知道它会失败，却把正确性押在它身上。一旦捕获没生效：
//   鼠标移出热区 → pointerup 不在 el 上触发 → end() 永远不跑
//   → pointermove 监听残留，之后【只是划过】分界线栏宽就跟着动
//   → body.style.cursor 不恢复，而 cursor 是继承属性，整个界面都是拖拉图标
// 两个症状是同一个 end 没跑。现在监听绑在 document 上，不再依赖 capture。
function onResizerDown(e, side, el) {
  if (e.button !== 0) return
  // 收起的一侧没有手柄（CSS 也藏了），但保险起见这里再挡一次：
  // 拖一个 0 宽的栏没有意义，反而会把 left 从 0 起步算错
  if (side === 'left' ? _colw.leftCollapsed : _colw.rightCollapsed) return
  e.preventDefault()
  // 用户亲手拖了栏宽 = 他要自己定宽度，抽屉那个临时下限让位给他。
  // 不让的话，拖完松手会被 colwApply 重新顶回 320，看起来像"拖不动"。
  _drawerForceWide = false
  const tip = document.getElementById('mxj-colw-tip')
  el.classList.add('dragging')
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'

  // function 声明而不是 const：move 里要调 end，end 里要摘 move，
  // 用 const 会有 TDZ 问题（其中一个总在另一个之前求值）
  function end() {
    el.classList.remove('dragging')
    document.removeEventListener('pointermove', move)
    document.removeEventListener('pointerup', end)
    document.removeEventListener('pointercancel', end)
    window.removeEventListener('blur', end)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    if (tip) tip.classList.remove('on')
    colwSave()
    console.log(TAG + ' colw ' + JSON.stringify(_colw))
  }

  function move(ev) {
    // 兜底（拖拽实现的标准防御）：按键已经松开、但 end 没跑到 ——
    // 比如鼠标在窗口外松开、或者系统的 pointerup 丢了。
    // 这时候继续跟手是错的，先收尾。少了这条就退回上一版的 bug。
    if (ev.buttons === 0) { end(); return }
    const W = window.innerWidth
    const other = colwEff(side === 'left' ? 'right' : 'left')
    const raw = side === 'left' ? ev.clientX : W - ev.clientX
    const cap = Math.max(0, W - MID_MIN - other)
    const v = Math.max(0, Math.min(Math.round(raw), cap))
    if (side === 'left') _colw.left = v; else _colw.right = v
    colwApply()
    if (tip) colwTip(tip, ev, W - colwEff('left') - colwEff('right') <= MID_MIN)
  }

  document.addEventListener('pointermove', move)
  document.addEventListener('pointerup', end)
  document.addEventListener('pointercancel', end)
  // 拖动中切走窗口（Alt+Tab）：blur 之后收不到 pointerup，同样会泄漏
  window.addEventListener('blur', end)
  move(e)
}

// ── 折叠（判据 L6-L8）──────────────────────────────────────
// 用户原话：「可以加一个类似侧边栏相关的按钮方便一键啥啥啥的，界面的左右都可以」
function colwSyncTg() {
  const bl = document.getElementById('mxj-tg-left')
  const br = document.getElementById('mxj-tg-right')
  if (bl) bl.title = (_colw.leftCollapsed ? '展开左栏' : '收起左栏') + '（Ctrl+Alt+B 同时收起两侧）'
  if (br) br.title = (_colw.rightCollapsed ? '展开右栏' : '收起右栏') + '（Ctrl+Alt+B 同时收起两侧）'
}

function colwToggle(side) {
  const k = side === 'left' ? 'leftCollapsed' : 'rightCollapsed'
  _colw[k] = !_colw[k]
  colwApply()
  colwSyncTg()
  colwSave()
  console.log(TAG + ' toggle ' + side + ' collapsed=' + _colw[k])
}

// Ctrl+Alt+B：任意一侧还开着就全收起，全收起时全展开。
// 用 e.code 不用 e.key —— Alt 按住时 key 在不同键盘布局下会变成别的字符。
function colwToggleBoth() {
  const anyOpen = !_colw.leftCollapsed || !_colw.rightCollapsed
  _colw.leftCollapsed = anyOpen
  _colw.rightCollapsed = anyOpen
  colwApply()
  colwSyncTg()
  colwSave()
  console.log(TAG + ' toggle both collapsed=' + anyOpen)
}

// ── 右栏常驻：此刻 ↔ 设置（R12）────────────────────────────
// 用户原话：「设置和其他放右边的拓展里，比现在那个小箭头好」。
//
// 状态只有一个真源：#view-drawer 有没有 .active。
// body.mxj-rail-settings 是它的【镜像】，只给 CSS 用。
// 不设第二个真源，是因为那一定会分叉：点了菜单跳到全屏页、drawer 失活、
// 镜像类却还留着，回到抽屉时右栏是空的 —— 而那条路径不会有人手动去点。
const RAIL_SETTINGS = 'mxj-rail-settings'

// ── 右栏槽位：多面板（R4）────────────────────────────────
// 右栏是一个【槽位】，同一时刻只显示一个面板。加面板 = 往 PANELS 加一行。
//
// ⚠️ 真源只有一个：_railView。下面这两样都只是【被写方】，任何地方都不许
//    根据它们反推 _railView：
//      · #view-drawer.active   —— app.js 的 .view 栈机制在写，我们跟着调整栏宽/镜像类
//      · body.mxj-rail-settings —— 只给 CSS 用
//    唯一例外是下面 observer 里那一条反向通道，它只写一个值，理由见那儿。
let _railView = 'now'
let _railContext = null      // 检查器面板在看哪一条：{ msgId, charId, label }
let _railBusy = false        // setRailView 自己引起的 DOM 变化不要被 observer 当成外部变化
let _railRetried = false     // 启动恢复「停在设置」时只重试一次的闸
let _paintToken = 0

const RAIL_STORE = 'mxj:rail'

// 折叠箭头只有一个 DOM。展开时住在标题栏里；
// 收起时栏宽变 0，住在栏里就等于消失 —— 搬回 body 浮到窗口右上角，才点得回来。
// 面板条之后设置面板也住同一个槽位，所以不再有「搬到抽屉 topbar」那一态。
function railTgHome() {
  const b = document.getElementById('mxj-tg-right')
  if (!b) return
  const host = _colw.rightCollapsed
    ? document.body
    : document.querySelector('#' + RAIL_ID + ' .mxj-head-slot')
  if (host && b.parentNode !== host) host.appendChild(b)
}

// ── 面板 ────────────────────────────────────────────────
async function paintNow(host, token) {
  let cid = null
  try { cid = await kv.get('lastCharId', null) } catch (e) { console.log(TAG + ' read FAIL ' + ((e && e.message) || e)) }
  if (token !== _paintToken) return
  let pose = null
  try { pose = cid ? await kv.get('pose:' + cid, null) : null } catch (e) { console.log(TAG + ' read FAIL ' + ((e && e.message) || e)) }
  if (token !== _paintToken) return
  render(parsePose(pose && pose.text), pose && pose.at, host)
}

// 设置面板不重画：把 app.js 那个 #drawer-menu 搬进来。
// 重画等于复制一份菜单，绑定、文案、connect 过滤全要再来一遍，迟早漂移。
function paintSettings(host) {
  let menu = document.getElementById('drawer-menu')
  if (!menu) {
    // ── 兜底（修的是 0.0.10-20 就有的旧 bug，不是 R13 引入的）──────────
    // 启动时如果右栏恢复的是「设置」，#drawer-menu 会被搬进这个面板；
    // 之后 #view-drawer 失活的那条路径把面板整个清掉，菜单就跟着没了 ——
    // 而且再也不会回来，这里永远停在「设置还没准备好」。实测：新起一个实例
    // （localStorage 空、右栏默认回设置）就必现；旧代码同样必现。
    // 重建一个空壳，让 app.js 按 id 找得到它并重新填内容。
    const park = document.getElementById('mxj-menu-park')
    if (park) {
      menu = document.createElement('div')
      menu.id = 'drawer-menu'
      menu.className = 'drawer-menu'
      park.appendChild(menu)
    }
  }
  if (!menu) {
    host.innerHTML = '<div class="mxj-empty">设置还没准备好</div>'
    return
  }
  host.appendChild(menu)
  // 空壳要补一次渲染 —— app.js 的 renderDrawerMenu 按 id 找，谁调都行。
  if (!menu.children.length) window.dispatchEvent(new CustomEvent('mxj:render-menu'))
}

// 检查器面板：内容和取数都在 app.js（turnInjOf 是纯函数，只吃完整消息对象，
// 而桌面端从 mxj.messages() 只拿得到 {id,role,text,ts}）。所以这里只发事件，
// 由 app.js 自己 curMsgs → find → turnInjOf → 渲染进 host。
function paintInspector(evtName) {
  return function (host) {
    if (!_railContext || !_railContext.msgId) {
      host.innerHTML = '<div class="mxj-empty">在一条消息上右键，选「这一轮用了什么」</div>'
      return
    }
    window.dispatchEvent(new CustomEvent(evtName, {
      detail: { msgId: _railContext.msgId, charId: _railContext.charId, host: host },
    }))
  }
}

const PANELS = [
  { key: 'now', icon: '◐', title: '此刻', paint: paintNow },
  { key: 'settings', icon: '⚙', title: '设置', paint: paintSettings },
  { key: 'inj', icon: '🧾', title: '这一轮用了什么', paint: paintInspector('mxj:rail-inj') },
  { key: 'ledger', icon: '💭', title: '她心里的账', paint: paintInspector('mxj:rail-ledger') },
]

function railSave() {
  // 只存 now/settings：inj/ledger 绑在「某一条消息」上，重启后上下文没了，
  // 存下来只会得到一个空白面板；而自动重建出来又是「软件替你决定看什么」。
  try { localStorage.setItem(RAIL_STORE, _railView === 'settings' ? 'settings' : 'now') } catch (e) {}
}

function railLoad() {
  try { return localStorage.getItem(RAIL_STORE) === 'settings' ? 'settings' : 'now' } catch (e) { return 'now' }
}

// ── 长按消息菜单 → 右栏面板（R4 联动）──────────────────
// app.js 在菜单里点「这一轮用了什么 / 她心里的账」时发一个【可取消】事件；
// 我们接了就把右栏切过去并 preventDefault，app.js 于是不再弹 #modal。
// 手机端没有监听者，事件发出去没人接，走原来那条路 —— 这就是 P6 的实现基础。
window.addEventListener('mxj:open-panel', (e) => {
  const d = (e && e.detail) || {};
  if (!d.panel || !d.msgId) return
  if (window.innerWidth < RAIL_MIN_W) return          // 窄屏不接管，交给手机那套
  e.preventDefault()
  // 收起态里触发：先把栏展开，再切面板 —— 和 ⚙ 同一条规则（判据 P5）
  if (_colw.rightCollapsed) colwToggle('right')
  setRailView(d.panel, { msgId: d.msgId, charId: d.charId, label: d.label })
})

function mountBar() {
  const bar = document.querySelector('#' + RAIL_ID + ' .mxj-bar')
  if (!bar || bar.dataset.built) return
  bar.dataset.built = '1'
  for (const pan of PANELS) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'mxj-bar-btn'
    b.dataset.rail = pan.key
    b.title = pan.title
    // 纯图标新用户认不出来 —— title 之外再给一个可读标签
    b.setAttribute('aria-label', pan.title)
    b.textContent = pan.icon
    b.addEventListener('click', () => setRailView(pan.key))
    bar.appendChild(b)
  }
  const sp = document.createElement('span')
  sp.className = 'mxj-bar-sp'
  bar.appendChild(sp)
}

function paintRail() {
  const body = document.querySelector('#' + RAIL_ID + ' .mxj-body')
  if (!body) return

  const token = ++_paintToken
  const pan = PANELS.find((x) => x.key === _railView) || PANELS[0]

  // 先把停在 body 里的 #drawer-menu 收回停靠区，再清我们自己画的内容 ——
  // body.textContent = '' 会连它一起删掉，而 app.js 之后要靠 id 找它。
  const menu = document.getElementById('drawer-menu')
  if (menu && body.contains(menu)) {
    const park = document.getElementById('mxj-menu-park')
    if (park) park.appendChild(menu)
  }
  body.textContent = ''

  const box = document.createElement('div')
  box.className = 'mxj-panel'
  box.dataset.panel = pan.key
  body.appendChild(box)

  const t = document.querySelector('#' + RAIL_ID + ' .mxj-head-t')
  if (t) {
    let label = pan.title
    if (_railContext && _railContext.label && (pan.key === 'inj' || pan.key === 'ledger')) label += ' · ' + _railContext.label
    t.textContent = label
  }
  document.querySelectorAll('#' + RAIL_ID + ' .mxj-bar-btn').forEach((b) => {
    const on = b.dataset.rail === pan.key
    b.classList.toggle('on', on)
    if (on) b.setAttribute('aria-current', 'page')
    else b.removeAttribute('aria-current')
  })
  try {
    const r = pan.paint(box, token)
    if (r && typeof r.catch === 'function') r.catch((e) => console.log(TAG + ' panel ' + pan.key + ' FAIL ' + ((e && e.message) || e)))
  } catch (e) {
    console.log(TAG + ' panel ' + pan.key + ' FAIL ' + ((e && e.message) || e))
  }
}

/** 切面板。这是唯一入口 —— 别处不许直接改 _railView。 */
function setRailView(key, ctx) {
  if (!PANELS.some((x) => x.key === key)) key = 'now'
  if (_railBusy) return
  _railBusy = true
  try {
    _railView = key
    if (ctx !== undefined) _railContext = ctx || null

    const dw = document.getElementById('view-drawer')
    const isActive = !!(dw && dw.classList.contains('active'))

    if (key === 'settings') {
      // 进设置 = 走 app.js 自己的入口（它会 renderDrawerMenu，菜单才不会是空的）
      if (!isActive) {
        if (_colw.rightCollapsed) colwToggle('right')
        const gear = document.getElementById('btn-settings')
        if (gear) gear.click()
        // 冷启动恢复「上次停在设置」时会走到这儿，而那一刻 app.js 的 bindEvents
        // 可能还没跑完 —— ⚙ 上没有 onclick，点了等于没点。重试一次就够：
        // 再失败说明是别的路径坏了，无限重试只会把真正的错误埋进日志里。
        if (!dw.classList.contains('active') && !_railRetried) {
          _railRetried = true
          setTimeout(function () { if (_railView === 'settings') setRailView('settings') }, 300)
        }
      }
      ensureDrawerWidth()
    } else if (isActive) {
      // 出设置必须真的让 #view-drawer 失活：它和 #mxj-pose 同占 grid-column:3，
      // 两个都显示就叠在一起。走 ✕ 那条路 = goBack 弹栈，栈也干净。
      const close = document.getElementById('btn-drawer-close')
      if (close && typeof close.onclick === 'function') close.click()
      else dw.classList.remove('active')
      restoreAfterDrawer()
    } else {
      restoreAfterDrawer()
    }

    document.body.classList.toggle(RAIL_SETTINGS, key === 'settings')
    railTgHome()
    paintRail()
    railSave()
    console.log(TAG + ' rail → ' + key + (ctx && ctx.msgId ? ' (' + ctx.msgId + ')' : ''))
  } finally {
    _railBusy = false
  }
}

// ── 本机桥（R13）────────────────────────────────────────
// connect 那项不再隐藏了（原先这里叫 observeDrawerMenu，给菜单项打 .mxj-drop 藏掉它）。
// 藏起来的理由是「在电脑上点进去是一座孤岛」；现在它通向本机桥，孤岛变成了目的地。
// 接力点在 app.js 的那次点击：发一个可取消的 mxj:open-bridge 事件，
// 桌面端接了就把手机那页拦下来 —— 手机上没人接，照原样进 #view-connect。
//
// ⚠️ 不做成 .view：.view 的显隐归 app.js 的 _renderView 管（它会 toggle 所有 .view），
//    插进去会被下一次页面切换顺手清掉。这一页自己管开关。
// ⚠️ 也不放进右栏：二维码要 160px、Key 24 字符、网卡地址两三个 —— 320px 放不下。
//    实测它在满宽的设置页里会被拉成 1318px 一条横幅。这一页给它 560 的定宽列。
let _bridgeOpen = false

function mountBridge() {
  if (document.getElementById('view-bridge')) return
  const el = document.createElement('div')
  el.id = 'view-bridge'
  el.innerHTML =
    '<div class="mxj-bridge-head"><div class="mxj-bridge-head-in">' +
    '<button class="mxj-bridge-back" id="mxj-bridge-back" title="返回">←</button>' +
    '<div class="mxj-bridge-t">本机桥</div>' +
    '</div></div>'
  document.body.appendChild(el)
  const back = document.getElementById('mxj-bridge-back')
  if (back) back.onclick = () => closeBridge()
}

// Esc 只在开着的时候监听。
// 常驻会带来两个问题：关着的时候也吃掉 Esc；和 app.js 里自己管 Esc 的弹层抢
// （worldbook 条目编辑 app.js:7231、分段选择器 app.js:4224）。
function onBridgeKey(e) {
  if (!_bridgeOpen) return
  if (e.key !== 'Escape') return
  e.preventDefault()
  e.stopPropagation()
  closeBridge()
}

async function openBridge() {
  const el = document.getElementById('view-bridge')
  if (!el) return
  _bridgeOpen = true
  el.classList.add('on')
  document.body.classList.add('mxj-bridge-on')
  document.addEventListener('keydown', onBridgeKey, true)
  await ensureHttpPanel()
  // 每次打开都重取一次状态：端口可能变过、配对可能过期。
  if (document.getElementById('mxj-http-panel') && window.mxjBridge) {
    try { renderHttpPanel(await window.mxjBridge.http.status()) } catch (e) {}
  }
}

function closeBridge() {
  const el = document.getElementById('view-bridge')
  if (!el) return
  _bridgeOpen = false
  el.classList.remove('on')
  document.body.classList.remove('mxj-bridge-on')
  document.removeEventListener('keydown', onBridgeKey, true)
}

// ── 右栏菜单的「连接」项改名（R13 ④）────────────────────
/**
 * 用户原话：「我提到过的，这个『本地接口』单独做一个设置入口」。
 * 功能早就在了 —— 一项单独入口，点开就是本机桥；差的是名字：
 * 菜单上写着「连接与电脑配对」，扫一眼认不出这就是本地接口。
 *
 * 文案在 www/js/i18n 里（手机端共用同一份），所以只在桌面端【渲染之后】改 DOM，
 * 不碰 i18n 表：手机端一个字都不能变。
 * ⚠️ app.js 的 renderDrawerMenu 每次都重建 innerHTML，所以必须跟着重画走。
 *    用 childList 观察，改文本【用 nodeValue】—— 赋 textContent 会换掉文本节点，
 *    那是 childList 变化，观察器会自己触发自己。nodeValue 只是 characterData。
 */
let _menuObs = null

function setNodeText(el, txt) {
  if (!el) return
  const t = el.firstChild
  if (t && t.nodeType === 3) { if (t.nodeValue !== txt) t.nodeValue = txt }
  else if (el.textContent !== txt) el.textContent = txt
}

function patchDrawerConnect() {
  const it = document.querySelector('#drawer-menu [data-wb-drawer="connect"]')
  if (!it) return
  const spans = it.querySelectorAll(':scope > span')
  setNodeText(spans[1], '本地接口')
  setNodeText(it.querySelector('.di-sub'), '给 agent 用 · 与手机配对')
}

function watchDrawerMenu() {
  if (_menuObs) return
  const box = document.getElementById('drawer-menu')
  if (!box) return
  // 菜单可能在 paintSettings 里被重建（新启动丢菜单那个 bug 的兜底），
  // 重建会换掉 #drawer-menu 本身 —— 那时 id 还在，但这个节点已经不归我们观察了。
  _menuObs = new MutationObserver(() => patchDrawerConnect())
  _menuObs.observe(box, { childList: true })
  patchDrawerConnect()
}

// ── Esc 逐级返回（R1 ⑤）────────────────────────────────
/**
 * 从最上面一层往回退：关弹层 → 关本机桥 → 全屏页返回 → 右栏回「此刻」→ 什么都不做。
 *
 * 前两层已经有了，各自管各自：app.js:4235 分段选择器、app.js:7273 世界书条目编辑、
 * 本机桥 onBridgeKey（:778）。它们互不知道对方存在 —— 再加第三、四层时一定会撞，
 * 所以这里补的是「后面的层」，并且明确让出前两层。
 *
 * ⚠️ 捕获阶段 + 后注册先执行：onBridgeKey 也是捕获、比我先注册，所以它先跑；
 *    它跑完桥已经关了，我这边 _bridgeOpen 是 false —— 不会重复关一次。
 * ⚠️ 输入框里按 Esc 不退页面：打一半字手滑就退回上一级，字还在但页面没了。
 * ⚠️ 有可见弹层时一律让出去：.modal 的关闭是各调用点自己的事（有的要写回状态）。
 * ⚠️ 全屏页的返回键统一以 "-back" 结尾（btn-mine-back / btn-set-back / btn-wb-back…），
 *    所以这里走用户路径（点那个按钮）而不是直接调 app.js 私有的 goBack() ——
 *    后者不同的页面收尾逻辑不一样（回写、清状态）。
 */
function onEscStack(e) {
  if (e.key !== 'Escape' || e.defaultPrevented) return
  const ae = document.activeElement
  if (ae && (ae.id === 'input' || ae.tagName === 'TEXTAREA' || ae.isContentEditable)) return
  if (document.querySelector('.modal:not(.hidden)')) return
  if (_bridgeOpen) return
  const act = document.querySelector('.view.active')
  if (act && act.id !== 'view-chat' && act.id !== 'view-chars' && act.id !== 'view-drawer') {
    // ⚠️ 只在【自己那一页的顶栏】里找返回键。
    //    第一版写的是 act.querySelector('[id$="-back"]')，实测从「我的设置」按 Esc
    //    跳进了 view-edit —— 因为 #view-mine 的子树里还住着别的页的返回键，
    //    querySelector 按文档序取第一个，拿到的不是这一页的。
    const bar = act.querySelector(':scope > .topbar')
    const back = bar ? bar.querySelector('[id$="-back"]') : null
    if (back) { e.preventDefault(); back.click(); return }
  }
  // 右栏不是「此刻」→ 回此刻。窄窗口下右栏是浮层、没有「此刻」这个概念，不碰。
  if (window.innerWidth >= RAIL_MIN_W && _railView && _railView !== 'now') {
    e.preventDefault()
    setRailView('now')
  }
}

// ── 关于页的「检查更新」换成诚实占位（R1 补充）──────────────
/**
 * 桌面端没有接 electron-updater，而 www 的「检查更新」查的是 GitHub Releases 上的
 * 安卓包（updater.js:99 的 isAndroidVersion 还会主动拒掉 desktop- 前缀的 release）。
 * 结果是：桌面用户点它会被告知「有新版本」，下下来的是个装不上的 apk。
 *
 * 现在 preload 注入了 App.getInfo，版本号显示是对的（0.0.10-xx），
 * 但 checkUpdate 拿它去和 apk 的 0.5.9.x 比 —— semver 上 0.0.10-24 < 0.5.9.4，
 * 照样会报「有新版」。所以这条链路整个换成占位说明，不修一半。
 *
 * ⚠️ 为什么不用 MutationObserver：renderAbout()（app.js:23834）只改 #about-repo 的
 *    textContent 再调 bindCheckUpdate()，不重写 #view-about；而 bindCheckUpdate()
 *    第一句就是 if (!btn || btn.dataset.bound) return，只绑一次。所以设一次就够。
 * ⚠️ 但必须删掉 data-i18n-en：index.html:1281 那个按钮带 data-i18n-en="Check for updates"，
 *    用户切界面语言时 applyI18n() 会扫 [data-i18n-en] 把文案换回去。删了这个属性，
 *    applyI18n 的两条扫法都不命中它。
 */
function patchAboutCheck() {
  const btn = document.getElementById('btn-about-check')
  if (!btn || btn.dataset.mxjPatched) return
  btn.dataset.mxjPatched = '1'
  btn.removeAttribute('data-i18n-en')
  btn.disabled = true
  btn.textContent = '桌面版请手动下载新版'
  btn.title = '桌面端没有接更新器：这里的检查更新只会比对安卓版发布包'
}

function mountResizers() {
  if (document.getElementById('mxj-h-left')) return
  for (const side of ['left', 'right']) {
    const el = document.createElement('div')
    el.className = 'mxj-h'
    el.id = 'mxj-h-' + side
    el.title = side === 'left' ? '拖动调整左栏宽度（中栏保底 320px）' : '拖动调整右栏宽度（中栏保底 320px）'
    el.addEventListener('pointerdown', (e) => onResizerDown(e, side, el))
    document.body.appendChild(el)
  }
  // 折叠按钮：只剩右栏这一个。
  // 左栏的入口改成了顶栏的 ☰ —— 它本来就在最左边，用户对它的直觉就是「控制左边」，
  // 比底部一个无背景的裸箭头合理。两个入口同时存在只会让人分不清哪个管哪边。
  // ⚠️ 右栏那个【不能删】：右栏没有对应的顶栏按钮（⚙ 是设置抽屉），
  //    删了它就只剩 Ctrl+Alt+B 一个入口，用户没法单独收右栏。
  {
    const b = document.createElement('button')
    b.id = 'mxj-tg-right'
    b.className = 'mxj-tg'
    b.type = 'button'
    b.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.7 3.6 5.6 8l4.1 4.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    b.addEventListener('click', () => colwToggle('right'))
    // R12：归位到标题栏。mount() 比这里先跑，槽位一定在。
    const host = document.querySelector('#mxj-pose .mxj-head-slot') || document.body
    host.appendChild(b)
  }

  const tip = document.createElement('div')
  tip.id = 'mxj-colw-tip'
  document.body.appendChild(tip)
  colwLoad()
  colwSyncTg()
  // 窗口缩放时中栏可能掉到 320 以下 —— 那时必须让位，否则 K7 只在"拖动时"成立
  window.addEventListener('resize', () => { if (colwFit()) colwApply() })
  document.addEventListener('keydown', (e) => {
    if (!e.ctrlKey || !e.altKey || e.code !== 'KeyB') return
    e.preventDefault()
    colwToggleBoth()
  })

  // ── 设置抽屉：打开时保证右栏可用（判据 P1 / P2）──────────────
  // 用 MutationObserver 盯 #view-drawer 的 class，而不是只挂在 ⚙ 按钮上：
  // 抽屉还有别的打开路径，关闭路径也不止一个（✕ / 返回 / showView 别处）。
  // 挂按钮只能覆盖其中一条，漏掉的路径就表现为"有时能滚有时不能"，最难查。
  const _dw = document.getElementById('view-drawer')
  if (_dw) {
    let _wasActive = _dw.classList.contains('active')
    new MutationObserver(() => {
      const on = _dw.classList.contains('active')
      if (on === _wasActive) return
      _wasActive = on
      if (_railBusy) return          // setRailView 自己引起的，别再反过来调它
      // ── 唯一的反向通道：DOM → _railView ──
      // 会走到这里的都是【外部】变化：用户点 ⚙（openDrawer → showView('drawer')）、
      // 在设置里点菜单跳到全屏页（_renderView 把 drawer 的 .active 摘掉）、关窗。
      // 少了这条，右栏会卡在一个「DOM 已经不在那个状态」的面板上 —— P4 就是抓它。
      // 它只写一个值，且别处一律不许根据 DOM 反推 _railView。
      if (on) setRailView('settings')
      else if (_railView === 'settings') setRailView('now')
    }).observe(_dw, { attributes: true, attributeFilter: ['class'] })
  }
  mountBridge()
  // app.js 点「连接」时发这个（可取消）。preventDefault 必须在同步段里调，
  // 所以这里先取消、后面再 await —— 顺序反了 app.js 就已经走过去弹手机那页了。
  window.addEventListener('mxj:open-bridge', (e) => {
    // 窄窗口 = 回到手机布局，本机桥是桌面端自建的页，不接管 ——
    // 让 app.js 走原来的 #view-connect（和上面 :594「窄屏不接管」同一条规矩）。
    if (window.innerWidth < RAIL_MIN_W) return
    if (e && e.cancelable) e.preventDefault()
    openBridge()
  })

  // 关窗前补写一次。Chromium 的 localStorage 提交有延迟（实测拖完 7 秒后强杀仍然会丢），
  // 而用户拖完栏宽经常是【立刻】关窗口 —— 那条路径必须是安全的。
  window.addEventListener('pagehide', colwSave)
  window.addEventListener('beforeunload', colwSave)
  // ── ⚙ 在收起态下要先展开右栏（判据见下方的回归注释）──────────
  // 为什么不能只靠 #view-drawer 的 observer：
  //   收起 ≠ 失去 .active。收起时抽屉仍然是 .active（我们只关了栏宽），所以再点 ⚙
  //   走 openDrawer → showView('drawer') 时栈顶已经是它、_renderView 设的 class 一模一样
  //   → MutationObserver 根本不触发 → setRailView 一次都不跑 → 栏还是 0 宽。
  //   这就是"点了没反应"：菜单渲染了 8 项，全在 0 宽的格子里。
  // 所以要在入口拦一次，而且【不阻止原逻辑】—— ⚙ 的语义是「打开设置」不是「开关」，
  // 关栏的三个入口（折叠箭头 / Ctrl+Alt+B / 拖到 0）跟它没关系。
  document.addEventListener('click', (e) => {
    if (window.innerWidth < RAIL_MIN_W) return
    const btn = e.target && e.target.closest ? e.target.closest('#btn-settings') : null
    if (!btn) return
    if (!_colw.rightCollapsed) return
    colwToggle('right')
  }, true)

  // ── ☰ 重映射（判据 N1 / N2）────────────────────────────
  // 三栏模式下 #btn-chars 的语义失效：它的 onclick 是 showView('chars')，
  // 而左栏本来就一直显示 —— 点了零视觉变化，还把 active 卡在 #view-chars 上。
  // 从那一刻起没有任何按钮能把 active 切回 #view-chat（← 的 goBack 栈是空的），
  // 一旦缩回 <900px 就变成"卡在角色列表页出不来"。
  //
  // 所以 ≥900px 时把它改成「收起/展开左栏」。窗口模式一个字都不碰。
  document.addEventListener('click', (e) => {
    if (window.innerWidth < RAIL_MIN_W) return
    const btn = e.target && e.target.closest ? e.target.closest('#btn-chars') : null
    if (!btn) return
    // setView('chars') 是【程序】在点这个按钮，必须走原逻辑 ——
    // 否则控制桥的「切到角色列表」会变成「把左栏收起来」。
    if (_mxjProgrammatic) return
    e.preventDefault()
    e.stopPropagation()          // 捕获阶段拦下，目标上的 onclick 收不到
    colwToggle('left')
  }, true)

  // ── 跨 900px 时对齐 active（判据 N5）──────────────────
  // 即使改了 ☰，active 仍可能被别的路径带到 #view-chars：
  // 设置抽屉里的「角色列表」菜单项就是一条（上一轮 G2 验过它能切过去）。
  // 跨过边界那一下如果 active 停在别的视图上，就点当前角色的卡切回来 ——
  // 那张卡绑的是 selectChar + resetTo('chat')（app.js:15412），等于「回聊天」。
  //
  // ⚠️ 只在【跨越】那一下跑，不是每次 resize 都跑：
  //    否则拖动窗口边缘会在每一帧重新渲染整个消息区。
  let _lastW = window.innerWidth
  let _bpSnapTimer = 0
  window.addEventListener('resize', () => {
    const w = window.innerWidth
    const crossed = (_lastW < RAIL_MIN_W) !== (w < RAIL_MIN_W)
    _lastW = w
    if (!crossed) return
    // ── T8（0.0.10-49）：跨 900 的同一帧先掐掉 .view 的过渡 ──────────
    // 两种方向同因：媒体查询一换，desktop.css 的 transform:none !important 没了，
    // www 的 translateX + .34s 过渡就把整栏滑走（0→−24→−353→−899）。
    // 先挂类再改状态 → 同一帧直接到位；2 rAF 后摘 → 平时的 0.34s 翻页过渡照旧。
    // 兜底定时器：隐藏窗口里 rAF 可能不跑（mountViewLeaving 记过同坑）。
    const deck = document.documentElement
    deck.classList.add('mxj-bp-snap')
    clearTimeout(_bpSnapTimer)
    requestAnimationFrame(() => requestAnimationFrame(() => deck.classList.remove('mxj-bp-snap')))
    _bpSnapTimer = setTimeout(() => deck.classList.remove('mxj-bp-snap'), 120)
    if (w < RAIL_MIN_W) {
      // 缩到 <900：宽屏右栏的「设置」只是桌面布局态（active 是 view-drawer），
      // 不是用户真的翻到了设置页。不关 → 手机那套 340 抽屉弹出来（还是空的：
      // #drawer-menu 一直在 display:none 的 #mxj-pose 里）。走关按钮 → goBack → chat。
      // 其它全屏页（view-settings / view-mine…）是真页面，不动。
      const a = document.querySelector('.view.active')
      if (a && a.id === 'view-drawer') {
        const close = document.getElementById('btn-drawer-close')
        if (close) close.click()
      }
      return
    }
    // ⚠️ 收窄：只认 view-chars。
    //    原来写的是「active 不是 view-chat 就动手」，而右栏设置面板的 active 是
    //    view-drawer —— 桌面端常驻右栏时这是常态，于是「开着设置 + 切过角色 + 窗口
    //    跨 900」会走到这里，用错的高亮点错卡，把 lastCharId 改回启动时那个人。
    //    实测（0.0.10-24）：点海涅 → 开设置 → 缩 800 → 拉 1400 → 聊天从海涅跳回古明地恋。
    //    这条逻辑存在的理由只有一个：<900 时角色列表是全屏页，拉宽回三栏要退出它。
    //    view-drawer 在窄窗口下是浮层、拉宽就是右栏，没有「切回去」的需求 —— 碰它
    //    等于抢用户的操作（点完卡 resetTo('chat')，人被从设置面板踢回聊天页）。
    const act = document.querySelector('.view.active')
    if (!act || act.id !== 'view-chars') return
    // ⚠️ 读真源（kv 的 lastCharId），不读 .char-card.on：
    //    .on 是 renderCharList 算出来的渲染产物，selectChar 从不更新它。
    //    拿渲染产物当查询依据 = 赌「进这个视图前一定重渲染过」——今天靠三条入口
    //    都先 renderCharList 撑着，将来谁加一条不重渲染的 showView('chars') 就会咬。
    currentCid().then((cid) => {
      const cur = cid ? document.querySelector('#view-chars .char-card[data-id="' + cid + '"]') : null
      console.log(TAG + ' 跨边界：active=' + act.id + ' cid=' + cid + ' 卡=' + (cur ? 'yes' : 'none'))
      if (cur) cur.click()
    }).catch(() => { /* 读不到 kv 就什么也不做，比点错人好 */ })
  })

  // ── 竖线的起点（0.0.10-35）─────────────────────────────────
  // 34 版让竖线常显之后，一个原本看不见的问题变明显了：三条顶栏的高度不等
  // （实测底边 83.3 / 96.7 / 116.7，量法见下），竖线从 36 一直画到底，
  // 会从三栏顶栏中间穿过去，在缝上和三条横线接成错位的台阶。
  // 修法只动【线】，不动热区：.mxj-h 仍是 top:36，顶栏那段照样能拖。
  // 为什么不写死一个数：三条底边各不相同，写死任何一条都会在另外两条上留台阶。
  function syncHairTop() {
    window.__mxjHairCalls = (window.__mxjHairCalls || 0) + 1
    const bottomOf = (sel) => {
      const e = document.querySelector(sel)
      if (!e) return 0
      // 用 rect 不用 offsetTop：这几个顶栏的 offsetParent 链不在同一层，
      // 累加 offsetTop 会把右栏那条算成相对 #mxj-pose 的局部坐标。
      // body 本身不滚动（三栏各自滚），所以 rect.bottom 是稳的。
      return e.getBoundingClientRect().bottom
    }
    const bodyTop = parseFloat(getComputedStyle(document.body).marginTop) || 0
    const charsB = bottomOf('#view-chars header')
    const chatB = bottomOf('#view-chat header')
    // ⚠️ 右栏量的是【图标条】，不是标题行（R23 第二节）。
    //    右栏比另外两栏多一行：.mxj-bar（图标）+ .mxj-head（标题+箭头）。
    //    以前用 .mxj-head，于是右缝的起点总比左缝低 40px ——
    //    三栏顶栏统一高度也救不了，因为它量的是标题行的底边。
    const poseB = bottomOf('#mxj-pose .mxj-bar') || bottomOf('#mxj-pose .mxj-head')
    // 一条缝两侧各有一段顶栏，线要等【两边都结束】才敢开始，否则切到高的那一边。
    const L = Math.max(charsB, chatB) - bodyTop
    const R = Math.max(chatB, poseB) - bodyTop
    const lh = document.getElementById('mxj-h-left')
    const rh = document.getElementById('mxj-h-right')
    if (lh) lh.style.setProperty('--mxj-hair-top', Math.max(0, Math.round(L)) + 'px')
    if (rh) rh.style.setProperty('--mxj-hair-top', Math.max(0, Math.round(R)) + 'px')
  }
  syncHairTop()
  // 顶栏高度由内容撑开（字号、窗口宽度都会改它），首帧不一定量得到，
  // 所以再补两次；resize 时也重算。
  setTimeout(syncHairTop, 300)
  setTimeout(syncHairTop, 1200)
  window.addEventListener('resize', syncHairTop)
  window.addEventListener('load', syncHairTop)
  // ⚠️ 光有 resize 不够。实测（0.0.10-35）：把聊天顶栏撑高 30px 之后，
  //    起点纹丝不动（还是 97/117），要等一次窗口 resize 才跳到 166。
  //    用户改字号、顶栏里展开什么，都【不触发 window resize】——
  //    那时竖线就会重新切进顶栏，而这正是这一版要修的东西。
  //    所以直接盯住那三个元素自己的尺寸。
  // ⚠️ 必须挂在 window 上，不能只在局部 const。
  //    第一版写成局部变量，撑高顶栏能触发（那时还在调用栈附近），
  //    样式撤掉后就不触发了 —— 表现是"变高跟得上、变矮跟不上"。
  //    这是 ResizeObserver 被回收的典型症状：observe 之后如果没有任何强引用，
  //    规范允许它被 GC，回调就再也不来。
  if (window.ResizeObserver) {
    // ⚠️ 回调里【直接】量，不要套 requestAnimationFrame。
    //    我一开始套了 rAF（担心同帧半新半旧），结果 --hidden 的测试实例里 rAF 不跑，
    //    整个重算在那边彻底失效 —— 而真窗口里一切正常。判据会告诉你哪边对，
    //    前提是判据跑在跟用户一样的窗口里。
    window.__mxjHairRO = window.__mxjHairRO || new ResizeObserver(() => { try { syncHairTop() } catch (e) {} })
    const ro = window.__mxjHairRO
    const watch = () => {
      for (const sel of ['#view-chars header', '#view-chat header', '#mxj-pose .mxj-head', '#mxj-pose .mxj-bar']) {
        const el = document.querySelector(sel)
        if (el && !el.__mxjRo) { el.__mxjRo = 1; ro.observe(el) }
      }
    }
    watch()
    setTimeout(watch, 300)
    setTimeout(watch, 1200)
  }
  console.log(TAG + ' hair-top ' + JSON.stringify({
    left: document.getElementById('mxj-h-left').style.getPropertyValue('--mxj-hair-top'),
    right: document.getElementById('mxj-h-right').style.getPropertyValue('--mxj-hair-top')
  }))

  console.log(TAG + ' resizers mounted ' + JSON.stringify(_colw))
  // 窗口太窄的时候三栏会显得挤 —— 这是窗口问题不是排版问题，所以只提示不干预。
  // 绝不自动改用户窗口大小：那是替他做决定，而且他可能是有意的。
  // ⚠️ 这里不报中栏宽度：本函数跑在 insertCSS【之前】，那时三栏还没生效，
  //    量出来的"中栏"其实是整个窗口宽（实测窗口 932 时它报 932，真实中栏 372）。
  //    宁可不报，也不要在日志里留一个会误导下一个读日志的人的数字。
  if (window.innerWidth < 1100) {
    console.log(TAG + ' 提示：当前 ' + window.innerWidth + 'px，行式排版建议把窗口拉到 1280 以上' +
      '（三栏布局下中栏 = 窗口宽 − 左栏 − 右栏）')
  }
}


// ── 设置页左导航（0.0.10-47 / T3）──────────────────────────
// ≥1200 才显示；<1200 时 nav display:none，旧版心一像素不动（desktop.css）。
// 条目 = 每个 section.group 的标题；点击走原生锚点（不 preventDefault），
// 目标有 tabindex="-1"，CSS 有 scroll-margin-top:16px。
let _setNavTimer = 0

function updateSettingsNav() {
  const view = document.getElementById('view-settings')
  const nav = document.getElementById('mxj-set-nav')
  if (!view || !nav) return
  const main = view.querySelector(':scope > main')
  if (!main) return
  const links = nav.querySelectorAll('a.mxj-set-link')
  if (!links.length) return
  const max = main.scrollHeight - main.clientHeight
  const st = main.scrollTop
  let cur = 0
  if (max > 0 && st >= max - 2) cur = links.length - 1
  else {
    const mt = main.getBoundingClientRect().top
    for (let i = 0; i < links.length; i++) {
      const g = document.getElementById(links[i].getAttribute('href').slice(1))
      if (g && g.getBoundingClientRect().top - mt <= 24) cur = i
    }
  }
  for (let i = 0; i < links.length; i++) {
    if (i === cur) links[i].setAttribute('aria-current', 'true')
    else links[i].removeAttribute('aria-current')
  }
}

function mountSettingsNav() {
  const view = document.getElementById('view-settings')
  if (!view || document.getElementById('mxj-set-nav')) return
  const main = view.querySelector(':scope > main')
  if (!main) return
  const groups = [...main.querySelectorAll(':scope > section.group')]
  if (!groups.length) return
  const nav = document.createElement('nav')
  nav.id = 'mxj-set-nav'
  nav.setAttribute('aria-label', '本页目录')
  const title = document.createElement('div')
  title.className = 'mxj-set-title'
  title.setAttribute('data-i18n-en', 'On this page')
  title.textContent = '本页目录'
  nav.appendChild(title)
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]
    if (!g.id) g.id = 'mxj-set-' + (i + 1)
    g.tabIndex = -1
    const head = g.querySelector(':scope > h3') || g.querySelector(':scope > .fold-head > span')
    const label = head ? String(head.dataset.i18nZh || head.textContent).trim() : ('第 ' + (i + 1) + ' 节')
    const a = document.createElement('a')
    a.className = 'mxj-set-link'
    a.href = '#' + g.id
    a.textContent = label
    const en = head && head.getAttribute('data-i18n-en')
    if (en) a.setAttribute('data-i18n-en', en)
    nav.appendChild(a)
  }
  // nav 必须在 main 前面：Tab 先到导航（USWDS / 施工单）。
  view.insertBefore(nav, main)
  applyI18n(nav)
  // scrollspy：滚动 / 改窗口大小都要重算（手动滚也要换；底部 = 最后一条）。
  // 不用 rAF：--hidden 的测试窗口里 rAF 不跑（本文件 :1130 记过这个坑）。
  const bump = () => {
    if (_setNavTimer) return
    _setNavTimer = setTimeout(() => { _setNavTimer = 0; updateSettingsNav() }, 0)
  }
  main.addEventListener('scroll', bump, { passive: true })
  window.addEventListener('resize', bump)
  updateSettingsNav()
  console.log(TAG + ' settings-nav ' + groups.length)
}
// ── 轮询（判据 C3 跟随 / C8 性能）──────────────────────────

// ── 全屏页退场时，手柄先别回来（0.0.10-48 / T6）────────────
// 回退第一帧 active 已从全屏页变成 view-drawer（或 chat / chars）→
// desktop.css 的 body:has(.view.active:not(...)) 隐藏规则立刻不成立。
// 可退场那页还在 .34s 的 translateX 里滑 —— 那条 1px 线就画在设置卡片上。
// 记 previous active：previous 是全屏页、新 active 回到三栏页之一 → 给 body 挂
// mxj-view-leaving；等 previous 的 transitionend（500ms 兜底）再摘。
let _lastActiveView = ''
let _viewLeavingTimer = 0

function mountViewLeaving() {
  const views = [...document.querySelectorAll('.view')]
  if (!views.length || window.__mxjViewLeaving) return
  window.__mxjViewLeaving = true
  _lastActiveView = (document.querySelector('.view.active') || {}).id || ''
  const CHROME = ['view-chat', 'view-chars', 'view-drawer']
  const obs = new MutationObserver(() => {
    const cur = (document.querySelector('.view.active') || {}).id || ''
    if (cur === _lastActiveView) return
    const prev = _lastActiveView
    _lastActiveView = cur
    // 只认「全屏页 → 三栏页」的回退。进全屏页的 :has 规则照旧生效。
    if (!cur || CHROME.indexOf(prev) >= 0 || CHROME.indexOf(cur) < 0) return
    document.body.classList.add('mxj-view-leaving')
    const pv = document.getElementById(prev)
    clearTimeout(_viewLeavingTimer)
    let done = false
    const finish = () => {
      if (done) return
      done = true
      document.body.classList.remove('mxj-view-leaving')
      clearTimeout(_viewLeavingTimer)
      if (pv) pv.removeEventListener('transitionend', finish)
    }
    if (pv) pv.addEventListener('transitionend', finish)
    _viewLeavingTimer = setTimeout(finish, 500)
  })
  for (const v of views) obs.observe(v, { attributes: true, attributeFilter: ['class'] })
}

// ── T7（0.0.10-49）短气泡兜底：时间让到第二行 ─────────────────
// 时间改贴自己气泡右缘后，正常宽度的气泡都放得下（真库 60 条：名字 44 + 时间 88
// 远小于气泡 628）。但「嗯。」这种 30px 短气泡，名字 33px 比气泡还宽（0.0.10-10
// 的既知事实：名字允许溢出气泡），同一行硬贴右缘就和名字叠上了 → T7-3 不许。
// 给这类 .msg 挂 mxj-time-wrap：CSS 把顶部 band 18→50，时间 top:32（头像下沿，仍贴气泡右缘）。
// ⚠️ 判据用宽度算（名字右缘 + gap + 时间宽 > 气泡右缘），不读「现在有没有叠」——
//    wrap 之后几何已经变了，用 rect 判断会自己把自己摘掉。
// ⚠️ 单聊没有 .who，名字是 .bub::before 的 content（上面的 applyNameRule），
//    它的 used width 能从 getComputedStyle(b,'::before').width 读到（实测 44px）。
function markTimeWrap() {
  const msgs = document.querySelectorAll('#messages .msg:not(.narr)')
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i]
    const b = m.querySelector('.bub')
    const st = b && b.querySelector('.t .story-time')
    if (!st) { m.classList.remove('mxj-time-wrap'); continue }
    const br = b.getBoundingClientRect()
    const tw = st.getBoundingClientRect().width
    let nameRight = 0
    const who = b.querySelector('.who')
    if (who) nameRight = who.getBoundingClientRect().right
    else {
      const p = getComputedStyle(b, '::before')
      if (p.content && p.content !== 'none' && p.content !== 'normal') {
        nameRight = br.left + (parseFloat(p.left) || 0) + (parseFloat(p.width) || 0)
      }
    }
    if (!nameRight || !tw) { m.classList.remove('mxj-time-wrap'); continue }
    m.classList.toggle('mxj-time-wrap', nameRight + 6 + tw > br.right)
  }
}

function mountTimeAnchor() {
  const box = document.getElementById('messages')
  if (!box || window.__mxjTimeAnchor) return
  window.__mxjTimeAnchor = true
  let t = 0
  const bump = () => {
    if (t) return
    t = setTimeout(() => { t = 0; markTimeWrap() }, 0)
  }
  new MutationObserver(bump).observe(box, { childList: true, subtree: true })
  window.addEventListener('resize', bump)
  bump()
}
// lastCharId 是唯一的角色来源：curCharId 是 app.js 私有的（:430），拿不到。
// 500ms 读两次的代价可忽略，但重绘必须只在【变了】的时候做。
// ── 单聊名字：动态 <style> 规则（判据 Z1/Z2/R5）──────────────
// 群聊的名字在 .who 里（app.js:2726），单聊没有（:2724 的注释：单聊不显示）。
// 不插 DOM 的原因见 desktop.css 里那段（renderMessages 会清空 #messages）。
//
// :has(.who) 用来区分群聊/单聊 —— 群聊每条都有 .who，单聊没有。
// Electron 45 的 Chromium 156 支持 :has（desktop.css 里已经在用 body:has(...)）。
let _nameRule = null

function applyNameRule(name) {
  _nameRule = name
  let el = document.getElementById('mxj-name-rule')
  if (!el) {
    el = document.createElement('style')
    el.id = 'mxj-name-rule'
    document.head.appendChild(el)
  }
  // CSS 字符串转义和 JSON.stringify 不是一套规则（R5）：反斜杠要先加倍，
  // 双引号要反斜杠转义，换行会把 content 拆成两段。
  const esc = String(name || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, ' ')
  el.textContent = esc
    ? '#view-chat #messages:not(.reading) .msg.ai:not(.narr):not(:has(.who)) .bub::before{' +
      'content:"' + esc + '";position:absolute;top:0;left:40px;' +
      'font-size:11px;line-height:18px;color:var(--fg3,#7a7a8c);pointer-events:none}'
    : ''
}

const POLL_MS = 500
let _cid = null      // 上一次看到的角色
let _text = null     // 上一次画过的 pose.text（null = 强制重画一次）
let _timer = 0

let _msgCount = -1

async function tick() {
  // C8：页面隐藏时完全跳过 —— 不读 kv、不重绘。
  // 恢复靠下面的 visibilitychange 立刻补一次，不是干等下一个周期。
  if (document.hidden) { schedule(); return }
  // 菜单是 app.js 画的、还可能被 paintSettings 重建 —— 每次轮询都试一次挂观察，
  // 有观察器了就是空转（watchDrawerMenu 第一行 return）。
  watchDrawerMenu()
  patchAboutCheck()
  try {
    const cid = await kv.get('lastCharId', null)
    const wide = window.innerWidth >= RAIL_MIN_W
    if (cid !== _cid) {
      _cid = cid
      _text = null
      // 换角色：检查器面板盯着的那条消息属于上一个角色，回此刻（判据 P7）。
      // 不这么做的结果是面板停在那儿，标题还写着上一个角色的第 N 条。
      if (_railView === 'inj' || _railView === 'ledger') {
        setRailView('now')
      } else if (wide && _railView === 'now') {
        // 先清空再读：不加这句，切到「没有姿态的角色」时会留着上一角色的五槽（C4 残影）
        render([], null)
      }
      // ⚠️ 事件不受窗口宽度影响 —— 窄窗口下右栏不画，但 agent 仍该收到 char-changed
      emit('char-changed', { charId: cid })
    }
    // 姿态只在「此刻」面板可见时画。别的面板占着槽位时重画它等于往一个
    // 已经 detach 的节点里写字 —— 白白触发一轮 layout，还给下一步埋竞态。
    if (cid && wide && _railView === 'now') {
      const pose = await kv.get('pose:' + cid, null)
      const t = String((pose && pose.text) || '')
      if (t !== _text) {
        _text = t
        render(parsePose(t), pose && pose.at)
        emit('pose-changed', { charId: cid, text: t })
      }
    }
    // R13：本地接口面板不再挂在设置页里（搬去 #view-bridge），这里不再触发。
    // 它的挂载点由 openBridge() 主动调 ensureHttpPanel() 负责。

    // 单聊名字规则：对比 #chat-name，变了才重写那条 <style>。
    // 不需要额外挂事件 —— 切角色、改名、切回来都走这一条路。
    const nm = (document.getElementById('chat-name') || {}).textContent || ''
    if (nm !== _nameRule) applyNameRule(nm)

    // message-added：数 DOM 里的 .msg。比 MutationObserver 简单，
    // 也避开「全量重绘时每个节点各触发一次」的问题（数量不变就不算新增）。
    const n = document.querySelectorAll('#messages .msg').length
    if (n !== _msgCount) {
      if (_msgCount >= 0) emit('message-added', { count: n })
      _msgCount = n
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

// Esc 统一栈：只在桌面端注册（手机端根本不加载这个文件）。
// 捕获阶段，注册晚于本机桥那个捕获监听 → 后注册先执行 → 我先看到 _bridgeOpen，
// 桥开着时我直接让出去（见 onEscStack 的注释）。
document.addEventListener('keydown', onEscStack, true)

// 测试入口。render / fmtAgo / parsePose 都是生产函数本身，不是测试复制品 ——
// 直接喂 at 测出来的结论才算数。
window.__mxjPose = {
  renderFor, render, parsePose, fmtAgo, mount, RAIL_ID, tick,
  // 栏宽：测试要用【生产函数本身】，不能另写一份 clamp 去测自己
  mountResizers, colwApply, colwFit, COLW_KEY, MID_MIN, colwToggle, colwToggleBoth, colwEff,
  colw: () => ({ ..._colw }),
  // setColw 只给测试用：造一个「超限存盘值」看 colwFit 会不会救回来。
  // 正常路径永远是拖拽 + localStorage，页面里没有别的地方调它。
  setColw: (v) => { _colw = { left: v.left, right: v.right }; colwApply() },
  resetColw: () => { _colw = { left: COLW_DEF.left, right: COLW_DEF.right }; colwApply() },
  // R4 面板：测试要用【生产函数本身】，不能另写一份去测自己
  setRailView, paintRail, PANELS,
  // R13 ④：入口改名。测试要验「渲染之后菜单上确实是这四个字」
  patchDrawerConnect, watchDrawerMenu, patchAboutCheck,
  rail: () => ({ view: _railView, ctx: _railContext }),
}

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

// ── 控制桥 window.mxj（判据 E）──────────────────────────
// 给 agent 的 API 面。三条硬约束：
//   1. 入口无关：只依赖 db/kv/branch 和 DOM，不依赖「调用从哪来」。
//      将来接 HTTP 时每个路由三行，能力层一行不改。
//   2. 始终可用：窄窗口隐藏的是【右栏 DOM】，不是 mxj ——
//      agent 在小窗口下更应该能调。
//   3. 第一版只读。写入要处理失败、并发、以及「agent 正在操作时用户也在操作」
//      的冲突，是另一个量级。E7 的护栏：mxj.* 一个字节都不写库。
const META = { version: '0.1', readonly: true }
const _listeners = new Map()

function emit(evt, payload) {
  const arr = _listeners.get(evt)
  if (!arr || !arr.length) return
  for (const cb of arr) { try { cb(payload) } catch (e) { console.log(TAG + ' listener FAIL ' + ((e && e.message) || e)) } }
}

async function currentCid() {
  try { return await kv.get('lastCharId', null) } catch (e) { return null }
}

/** 活动分支的消息。⚠️ 必须走 activePath —— 直接扫 msgs 全表会和界面不一致
 *  （就是「库里 10 条、屏幕 8 条」那个坑，E2/E4 会直接挂）。 */
async function messages(opts) {
  const o = opts || {}
  const cid = o.charId || (await currentCid())
  if (!cid) return []
  let all = []
  try { all = await msgs.list(cid, 0, true) } catch (e) { return [] }
  let path = []
  try { path = await activePath(cid, all.filter((m) => !m.archived)) } catch (e) { path = [] }
  let out = path.map((m) => ({ id: m.id, role: m.role, text: m.content || '', ts: m.ts }))
  if (o.before) {
    const i = out.findIndex((m) => m.id === o.before)
    if (i > 0) out = out.slice(0, i)
  }
  if (o.limit > 0) out = out.slice(-o.limit)
  return out
}

async function state() {
  const cid = await currentCid()
  // view 不新造状态：_renderView（app.js:1514）只切 active/stay/behind 三个 class
  const active = document.querySelector('.view.active')
  const rail = document.getElementById(RAIL_ID)
  const cols = ['view-chars', 'view-chat', 'view-drawer'].map((id) => {
    const el = document.getElementById(id)
    return el ? Math.round(el.getBoundingClientRect().width) : 0
  })
  const bub = document.querySelector('#messages .msg .bub')
  // apiConfigured 直接读库，不看 banner ——
  // banner 是渲染聊天页时决定的，saveSettings 之后要等重绘才消失，有延迟。
  // 靠它判断会得出「配了 key 仍显示未配置」的假阴性。
  let hasKey = false
  try {
    const s = await kv.get('settings', null)
    hasKey = !!(s && String(s.apiKey || '').trim())
  } catch (e) {}
  return {
    charId: cid,
    charName: ((document.getElementById('chat-name') || {}).textContent || '').trim(),
    view: active ? active.id : null,
    msgCount: (await messages()).length,
    apiConfigured: hasKey,
    layout: {
      window: [innerWidth, innerHeight],
      cols: cols,
      railVisible: rail ? getComputedStyle(rail).display !== 'none' : false,
      bubblePct: bub ? getComputedStyle(bub).maxWidth : null
    },
    readonly: META.readonly,
    version: META.version
  }
}

async function chars() {
  const cid = await currentCid()
  return Array.from(document.querySelectorAll('#char-list .char-card')).map((c) => ({
    id: c.dataset.id,
    name: ((c.querySelector('.info b') || {}).textContent || '').trim(),
    sub: ((c.querySelector('.info small') || {}).textContent || '').trim(),
    isCurrent: c.classList.contains('on') || c.dataset.id === cid
  }))
}

async function pose(charId) {
  const cid = charId || (await currentCid())
  if (!cid) return { charId: null, slots: [], text: '', at: null }
  let p = null
  try { p = await kv.get('pose:' + cid, null) } catch (e) {}
  const text = String((p && p.text) || '')
  return { charId: cid, slots: parsePose(text), text: text, age: fmtAgo(p && p.at), at: (p && p.at) || null }
}

/** 订阅。返回退订函数。cb 只在【页面内】执行 ——
 *  外部 agent 收不到回调，那侧走轮询（reload/崩溃后回调会丢，轮询不会）。 */
function on(evt, cb) {
  if (typeof cb !== 'function') return function () {}
  if (!_listeners.has(evt)) _listeners.set(evt, [])
  _listeners.get(evt).push(cb)
  return function () {
    const arr = _listeners.get(evt) || []
    const i = arr.indexOf(cb)
    if (i >= 0) arr.splice(i, 1)
  }
}

/** 自描述。加方法时只改这里和下面的对象，agent 自己就能发现 —— 这才是「工业软件」。 */
function help() {
  return {
    version: META.version,
    readonly: META.readonly,
    desc: '梦弦居桌面端控制桥',
    note: '除 help/on 外全部返回 Promise。能力层与入口无关，将来 HTTP 路由调用的是同一个对象。',
    methods: [
      // ⚠️ http 字段必须写：JS 侧是 setChar（驼峰），路由是全小写 /mxj/setchar。
      // agent 照 help() 里的名字拼 URL 会撞 404，所以把对应路由直接给它。
      { name: 'help', args: [], returns: 'object', desc: '列出全部方法签名', http: '/mxj/help' },
      { name: 'state', args: [], returns: 'Promise<object>', desc: 'charId/charName/view/msgCount/apiConfigured/layout', http: '/mxj/state' },
      { name: 'chars', args: [], returns: 'Promise<array>', desc: '全部角色 [{id,name,sub,isCurrent}]，顺序同左栏', http: '/mxj/chars' },
      { name: 'messages', args: ['{limit?,before?,charId?}'], returns: 'Promise<array>', desc: '活动分支消息 [{id,role,text,ts}]，不是全表', http: '/mxj/messages?limit=&before=&charId=' },
      { name: 'pose', args: ['charId?'], returns: 'Promise<object>', desc: '姿态 {slots:[[k,v]],text,age,at,charId}', http: '/mxj/pose?charId=' },
      { name: 'on', args: ['evt','cb'], returns: 'function(unsubscribe)', desc: '订阅 char-changed/message-added/pose-changed（只在页面内，外部 agent 请轮询 state/messages）', http: null },
      { name: 'setChar', args: ['id'], returns: 'Promise<{ok,reason?,charId}>', desc: '切角色。幂等；输入框有未发送内容时返回 input-dirty 且不切', http: '/mxj/setchar?id=' },
      { name: 'setView', args: ["'chat'|'chars'"], returns: 'Promise<{ok,view?,reason?}>', desc: '切视图，走 app.js 自己的入口，不直接改 class', http: '/mxj/setview?view=' },
      { name: 'say', args: ['text'], returns: 'Promise<{ok,id}>', desc: '以【用户】的身份往记录里写一句。不触发生成、不花 token、不做前置检查', http: 'POST /mxj/say {"text":"..."}' },
      { name: 'sayas', args: ['text', 'charId?'], returns: 'Promise<{ok,id}>', desc: '以【角色】的身份写一句。不触发生成', http: 'POST /mxj/sayas {"text":"...","charId":"?"}' },
      { name: 'sys', args: ['text', 'charId?'], returns: 'Promise<{ok,id}>', desc: '系统旁白（narration:true）。不触发生成', http: 'POST /mxj/sys {"text":"..."}' },
      { name: 'gen', args: ['{force?}'], returns: 'Promise<{ok,submitted?,reason?}>', desc: '让她现在回一句 —— 【唯一会花用户 token 的】。走 #btn-continue（send({cont:true})），不加用户消息、不读输入框。前置：no-api-key / busy / pending-images / input-dirty / rate-limited', http: 'POST /mxj/gen {"force":false}' },
      {
        name: 'send',
        args: ['text', '{force?}'],
        returns: 'Promise<{ok,submitted?,reason?,replaced?}>',
        desc: '= say(text) + gen()。兼容旧调用方。' +
              '⚠️ 会触发一次真实的模型调用，消耗用户的 token。' +
              '更好的用法是分开调：say 只写库不花钱，gen 才花钱，中间可以先看效果。',
        http: 'POST /mxj/send {"text":"...","force":false}'
      }
    ]
  }
}

// ── 配对状态行：模块级（Q1）─────────────────────────────
//
// ⚠️ 这两个原来【定义在 renderHttpPanel 里面】，是局部闭包 ——
//    所以它们只在面板重建时重跑一次。手机扫码配对成功的那一发发生在主进程的
//    HTTP 请求里，渲染层收不到任何通知，状态行就一直停在「未配对」，
//    用户要关掉连接页再进（重建面板）才看得到。这就是 Q1。
//
//    修法不是"多刷几次"，是让状态行有一个【不依赖面板重建】的入口：
//      · paintPairStatus(s)  拿到主进程刚推来的状态，直接写 DOM
//      · refreshSyncStatus() 主动读一次，然后走同一条写路径
//    两个都必须自己按 id 找元素，不能抓闭包里的 stEl —— 面板重建后那个引用是死的。

/** 把一份 sync status 写进状态行。元素不在（没进连接页）就什么都不做。 */
function paintPairStatus(s) {
  const el = document.getElementById('mxj-sync-status')
  if (!el) return
  el.innerHTML = s && s.paired
    ? '配对状态：<b style="color:#7ed957">已配对</b> · 还有 ' + s.daysLeft + ' 天到期（过期后要重新扫码）'
    : '配对状态：未配对'
}

/** 主动读一次状态再画。读失败只影响这一行，不往上抛。 */
async function refreshSyncStatus() {
  const el = document.getElementById('mxj-sync-status')
  if (!el) return
  try {
    paintPairStatus(await window.mxjBridge.sync.status())
  } catch (e) { el.textContent = '配对状态读取失败' }
}

// 注册【一次】。⚠️ 不要放进 renderHttpPanel —— 那里每重建一次就多注册一个，
// 同步两次之后同一件事会响应两遍（监听器泄漏，而且看不出来）。
// onChanged 不重放历史，所以注册之后立刻自己读一次当前状态。
try {
  if (window.mxjBridge && window.mxjBridge.sync && window.mxjBridge.sync.onChanged) {
    window.mxjBridge.sync.onChanged((s) => paintPairStatus(s))
  }
} catch (e) { /* 桥没挂上就是手机壳那边的场景，桌面端不该因为这个整页停摆 */ }

// ── 设置页：本地接口开关（需要 preload 桥）──────────────
// 为什么这个必须走 preload：开关和端口主进程要读，而主进程读不到 localStorage。
// 面板每次都重建（设置页可能被 app.js 重绘），所以 tick 里检查一次存在性。
function renderHttpPanel(st) {
  const box = document.getElementById('mxj-http-panel')
  if (!box) return
  const on = !!(st && st.running)
  const key = (st && st.key) || ''
  // R13：三块按【谁连谁】排，不按功能排 ——
  // ① 让 agent 连我（本机回环）② 让手机连我（局域网）③ 连不上时怎么查。
  // 原来这三样是一张卡片里横着排的，在满宽设置页里被拉成 1318px 一条横幅。
  box.innerHTML =
    '<div class="mxj-hp-block">' +
      '<div class="mxj-hp-h"><i>①</i>给 AI agent 用</div>' +
      '<div class="mxj-hp-row">状态：' + (on ? '<b style="color:#7ed957">已启用</b>' : '未启用') + '</div>' +
      (on ? '<div class="mxj-hp-row">地址：<code>http://127.0.0.1:' + st.port + '/mxj/</code></div>' : '') +
      (on ? '<div class="mxj-hp-row">Key：<code id="mxj-hp-key">' + key + '</code></div>' : '') +
      '<div class="mxj-hp-row"><button class="mxj-hp-btn" id="mxj-hp-toggle">' + (on ? '停用' : '启用') + '</button>' +
      (on ? '<button class="mxj-hp-btn" id="mxj-hp-regen">重新生成 Key</button><button class="mxj-hp-btn" id="mxj-hp-copy">复制 Key</button>' : '') +
      '</div>' +
      '<div class="mxj-hp-hint">配置写在 http.json，agent 读它就能发现端口和 key。只绑 127.0.0.1，必须带 X-MXJ-Key。</div>' +
      '<div class="mxj-hp-row" id="mxj-gen-limit">每小时 <input class="mxj-num" id="mxj-limit-hour" type="number" min="1" max="999"> 次 · 每天 <input class="mxj-num" id="mxj-limit-day" type="number" min="1" max="9999"> 次</div>' +
    '</div>' +
    '<div class="mxj-hp-block">' +
      '<div class="mxj-hp-h"><i>②</i>给手机用</div>' +
      (on
        ? '<div class="mxj-hp-row">' +
          '<button class="mxj-hp-btn" id="mxj-sync-pair">生成同步配对链接</button>' +
          '<button class="mxj-hp-btn" id="mxj-sync-unpair">解除配对</button>' +
          '</div>' +
          '<div class="mxj-hp-row" id="mxj-sync-status">配对状态：读取中…</div>' +
          '<div id="mxj-sync-out"></div>'
        : '<div class="mxj-hp-hint">先在上面启用本地接口 —— 手机是从这个端口过来的，没它连不上。</div>') +
    '</div>' +
    '<div class="mxj-hp-block">' +
      '<div class="mxj-hp-h"><i>③</i>连不上时</div>' +
      '<div class="mxj-hp-hint" id="mxj-bridge-trouble">生成配对链接后，这里会列出这台机器的其他网卡地址和防火墙提示。</div>' +
    '</div>';

  const tog = document.getElementById('mxj-hp-toggle')
  if (tog) tog.onclick = async () => {
    tog.disabled = true
    try { renderHttpPanel(on ? await window.mxjBridge.http.disable() : await window.mxjBridge.http.enable()) } catch (e) { tog.disabled = false }
  }
  const rg = document.getElementById('mxj-hp-regen')
  if (rg) rg.onclick = async () => { rg.disabled = true; try { renderHttpPanel(await window.mxjBridge.http.regen()) } catch (e) { rg.disabled = false } }
  // 限额输入框：不做 UI 的话这个设置项等于不存在 ——
  // 用户改不了，只有 agent 能写 kv，而用户不知道上限是多少、有没有被触发。
  const hInp = document.getElementById('mxj-limit-hour')
  const dInp = document.getElementById('mxj-limit-day')
  const bindLimit = (el, field) => {
    if (!el) return
    el.onchange = async () => {
      const v = Math.max(1, Math.floor(Number(el.value) || 0))
      el.value = v
      try {
        const s = (await kv.get('settings', null)) || {}
        const cur = s.genLimit || {}
        const next = Object.assign({ perHour: 20, perDay: 100 }, cur)
        next[field] = v
        await kv.set('settings', Object.assign({}, s, { genLimit: next }))
      } catch (e) {}
      renderHttpPanel(await window.mxjBridge.http.status())   // 重画用量行
    }
  }
  bindLimit(hInp, 'perHour')
  bindLimit(dInp, 'perDay')

  // 旧用量行删掉后，顺手填限额框的那段也一起走了 ——
  // 两个 input 没有 value，用 readLimit() 填回。守卫照旧：用户正在改的框不覆盖。
  readLimit().then((lim) => {
    const hi = document.getElementById('mxj-limit-hour')
    const di = document.getElementById('mxj-limit-day')
    if (hi && document.activeElement !== hi) hi.value = lim.perHour
    if (di && document.activeElement !== di) di.value = lim.perDay
  }).catch(() => {})

  // ── 门2：配对状态 + 解除配对 ──────────────────────────
  // 「解除配对」必须一击生效且状态行立刻变「未配对」——
  // 不能等下次同步才发现已撤销，那中间可能已经同步过一轮了。
  // 面板刚建出来：读一次当前状态（事件只管"变化"，不重放历史）
  refreshSyncStatus()
  const unp = document.getElementById('mxj-sync-unpair')
  if (unp) unp.onclick = async () => {
    unp.disabled = true
    try {
      await window.mxjBridge.sync.unpair()
      await refreshSyncStatus()
    } finally { unp.disabled = false }
  }

  const sp = document.getElementById('mxj-sync-pair')
  if (sp) sp.onclick = async () => {
    sp.disabled = true
    const out = document.getElementById('mxj-sync-out')
    try {
      const r = await window.mxjBridge.sync.pair()
      if (!r || !r.ok) {
        out.innerHTML = '<div class="mxj-hp-hint">生成失败：' + ((r && (r.hint || r.error)) || '未知') + '</div>'
      } else {
        const others = (r.all || []).filter((u) => u.url !== r.primary)
        out.innerHTML =
          '<div class="mxj-hp-row" style="margin-top:10px">手机扫码（' + Math.round(r.ttlSec / 60) + ' 分钟内有效，用一次作废）：</div>' +
          (r.qr ? '<div class="mxj-hp-row"><img id="mxj-sync-qr" alt="配对二维码" src="' + r.qr + '"></div>' : '') +
          '<div class="mxj-hp-row"><code id="mxj-sync-url">' + (r.primary || '(没有局域网地址)') + '</code>' +
          '<button class="mxj-hp-btn" id="mxj-sync-copy">复制链接</button></div>'
        // R13：网卡列表和防火墙提示挪到 ③「连不上时」那一块 ——
        // 它们不是配对流程的一部分，是「扫码也连不上」时才要看的排查信息。
        const tr = document.getElementById('mxj-bridge-trouble')
        if (tr) tr.innerHTML =
          (others.length
            ? '其他网卡（首选地址连不上时换这个）：' +
              others.map((u) => '<code>' + u.ip + '</code>' + (u.virt ? '(虚拟)' : '')).join('、') + '<br>'
            : '') +
          '⚠️ ' + r.firewallHint
        const c2 = document.getElementById('mxj-sync-copy')
        if (c2) c2.onclick = async () => {
          try { await navigator.clipboard.writeText(r.primary) } catch (e) {
            const ta = document.createElement('textarea'); ta.value = r.primary
            ta.style.cssText = 'position:fixed;left:-9999px'; document.body.appendChild(ta)
            ta.select(); try { document.execCommand('copy') } catch (e2) {} ta.remove()
          }
          c2.textContent = '已复制'
        }
      }
    } catch (e) {
      out.innerHTML = '<div class="mxj-hp-hint">生成失败：' + ((e && e.message) || e) + '</div>'
    }
    sp.disabled = false
  }

  const cp = document.getElementById('mxj-hp-copy')
  if (cp) cp.onclick = async () => {
    // navigator.clipboard 需要 secure context（app://mxj 设了 secure:true，已实测可用）
    // + 用户手势。脚本 .click() 没有手势会 NotAllowedError，所以要 fallback：
    // execCommand 已废弃但对「有手势的复制」宽容得多。
    try {
      await navigator.clipboard.writeText(key)
      cp.textContent = '已复制'
      return
    } catch (e) {}
    try {
      const ta = document.createElement('textarea')
      ta.value = key
      ta.style.cssText = 'position:fixed;left:-9999px;top:0'
      document.body.appendChild(ta)
      ta.select()
      const ok = document.execCommand('copy')
      ta.remove()
      cp.textContent = ok ? '已复制' : '复制失败，手动选中'
    } catch (e) { cp.textContent = '复制失败，手动选中' }
  }
}

// R13：挂载点从 #view-settings 换成 #view-bridge。
// ⚠️ 不要指望「切到某一页就自动挂」—— #view-bridge 不是 .view（见 mountBridge 的注释），
//    viewName() 永远返回不了它，所以由 openBridge() 主动调，不靠页面切换。
async function ensureHttpPanel() {
  const host = document.getElementById('view-bridge')
  if (!host || !window.mxjBridge) return
  if (document.getElementById('mxj-http-panel')) return
  const box = document.createElement('section')
  box.id = 'mxj-http-panel'
  box.className = 'mxj-bridge-body'
  // 放在顶栏之后、整页的最上面：它是这一页的全部内容。
  host.appendChild(box)
  renderHttpPanel(await window.mxjBridge.http.status())
}

// ── 写入段 L1：切角色 / 切视图 ─────────────────────────
// 只做 L1（幂等、用户随手就做的操作）。理由不是「简单」，是边界：
// 切角色没有超出用户预期；发消息要触发真实 API 调用、花用户的 token，那需要知情。
//
// 三个原则：
//   1. 暴露意图不模拟点击。setChar(id) 是「切到这个角色」，
//      内部用 card.click() 只是因为 selectChar 是 app.js 私有的 ——
//      合成事件直接调 handler，不做命中测试，所以「动画期间无效 / 滚动影响命中」都不存在。
//   2. 显式失败，不静默覆盖。用户正在打字时拒绝，而不是打断他。
//   3. 幂等。连续两次同 id 等于一次，事件只触发一次。
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const viewName = () => { const a = document.querySelector('.view.active'); return a ? a.id : null }

async function setChar(id) {
  if (typeof id !== 'string' || !id) return { ok: false, reason: 'bad-arg', charId: id }
  const card = Array.prototype.find.call(
    document.querySelectorAll('#char-list .char-card'),
    (c) => c.dataset.id === id
  )
  if (!card) return { ok: false, reason: 'not-found', charId: id }
  // 幂等：已经是这个角色 → 什么都不做，也就不该再发 char-changed
  if ((await currentCid()) === id) return { ok: true, charId: id, noop: true }
  // 显式失败，不静默覆盖：用户正在打字就先不动。
  // app.js 有草稿机制（draft:<charId>）不会真丢字，但打断同样是丢体验。
  const inp = document.getElementById('input')
  if (inp && String(inp.value || '').trim()) {
    return { ok: false, reason: 'input-dirty', charId: id, hint: '输入框里有未发送的内容，先让用户处理' }
  }
  card.click()
  for (let i = 0; i < 40; i++) {
    await sleep(100)
    if ((await currentCid()) === id) {
      return { ok: true, charId: id, charName: ((document.getElementById('chat-name') || {}).textContent || '').trim(), view: viewName() }
    }
  }
  return { ok: false, reason: 'timeout', charId: id }
}

// 程序点 vs 用户点。setView() 也用 btn.click()，而 #btn-chars 在 ≥900px 时
// 被上下文里那个捕获监听改成了「折叠左栏」—— 不打标记的话，
// 控制桥的 setView('chars') 会变成把左栏收起来。
//
// 为什么不用 e.isTrusted 区分：合成事件的 isTrusted 恒为 false，
// 而测试也全是合成事件 —— 用它做判据等于让这条路径永远测不到。
let _mxjProgrammatic = 0

async function setView(name) {
  const target = name === 'chars' ? 'view-chars' : name === 'chat' ? 'view-chat' : null
  if (!target) return { ok: false, reason: 'unsupported-view', asked: name, supported: ['chat', 'chars'] }
  if (viewName() === target) return { ok: true, view: target, noop: true }
  // 用 app.js 自己的入口（#btn-chars → showView('chars')；#btn-chars-back → goBack()），
  // 不直接改 class —— 改了会和 app.js 的内部状态不同步。
  const btn = document.getElementById(target === 'view-chars' ? 'btn-chars' : 'btn-chars-back')
  if (!btn) return { ok: false, reason: 'no-entry', asked: name }
  _mxjProgrammatic++
  try { btn.click() } finally { _mxjProgrammatic-- }
  for (let i = 0; i < 30; i++) {
    await sleep(100)
    if (viewName() === target) return { ok: true, view: target }
  }
  return { ok: false, reason: 'timeout', asked: name, actual: viewName() }
}

// ── 写入段 L3：say / sayas / sys（纯写库，不花 token）────────
// 这三个是 /mxj/send 拆出来的。原来的 send 把「往记录里塞一句话」和
// 「让她真的回一句」焊在一起，外部 AI 想只改记录不花钱就做不到。
// SillyTavern 也是拆开的：/send 和 /sendas 都不触发生成，生成是 /gen。
//
// ⚠️ 三个函数都【不重渲界面】。renderMessages() 开头是无条件 box.innerHTML=''，
// 整块重建 → 滚动位置必然重置 → 用户读到一半会被弹走。
// 写库 + 推 leaf 就结束，用户下次切回聊天时自然会看到。

/** 当前角色的活动叶子（parentId 就从这来）。绝不能用空串 —— 那会变成孤儿。 */
async function leafOf(cid) {
  try { return (await kv.get('branch:' + cid, '')) || '' } catch (e) { return '' }
}

async function appendMsg(cid, role, text, extra) {
  const parentId = await leafOf(cid)
  const id = uid()
  const rec = Object.assign({
    id: id, charId: cid, role: role, content: text,
    ts: Date.now(), parentId: parentId
  }, extra || {})
  await msgs.add(rec)
  // 推 leaf：不推的话这条会挂在一条回溯不到的链上 ——
  // 库里有、snapshot() 也有，只有界面看不见（同步那次 parentId:'' 就是这个失败）
  await kv.set('branch:' + cid, id)
  return id
}

/** 以【用户】的身份说一句。不做任何前置检查 —— 不花钱，最坏是多一句话，用户能删。 */
async function say(text) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'bad-arg', want: 'text' }
  const cid = await currentCid()
  if (!cid) return { ok: false, reason: 'no-char' }
  const id = await appendMsg(cid, 'user', text, null)
  return { ok: true, id: id, charId: cid }
}

/** 以【角色】的身份说一句。narration:false —— 和 app.js:8297 那条同结构。 */
async function sayas(text, charId) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'bad-arg', want: 'text' }
  const cid = charId || (await currentCid())
  if (!cid) return { ok: false, reason: 'no-char' }
  const id = await appendMsg(cid, 'assistant', text, { narration: false })
  return { ok: true, id: id, charId: cid }
}

/** 系统旁白。narration:true。
 *  ⚠️ 旁白样式（🎬）的显示条件是 isGroup(curChar)（app.js:2708/2714），
 *  单人聊天里它可能和普通回复长得一样。第一版只保证写进去。 */
async function sysLine(text, charId) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'bad-arg', want: 'text' }
  const cid = charId || (await currentCid())
  if (!cid) return { ok: false, reason: 'no-char' }
  const id = await appendMsg(cid, 'assistant', text, { narration: true })
  return { ok: true, id: id, charId: cid }
}

// ── 写入段 L2：gen（唯一花 token 的那个）────────────────
// 入口是 #btn-continue（app.js:22275）：onclick = () => send({cont: true})。
// 注释写得很清楚：「必须传 {cont:true}，不能直接 send —— 不带参数的 send 会去读输入框」。
// 这正好是「让她现在回一句」的语义：不加用户消息、不读输入框、直接生成。
const LIMIT_DEF = { perHour: 20, perDay: 100 }
// 本地日 —— 不用 toISOString()：那是 UTC 日，北京早上 8 点就换天了（和 usage.js 同一条）。
const todayKey = () => {
  const d = new Date()
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}

async function readLimit() {
  try {
    const s = await kv.get('settings', null)
    const l = (s && s.genLimit) || {}
    return {
      perHour: Number(l.perHour) > 0 ? Math.floor(Number(l.perHour)) : LIMIT_DEF.perHour,
      perDay: Number(l.perDay) > 0 ? Math.floor(Number(l.perDay)) : LIMIT_DEF.perDay
    }
  } catch (e) { return { perHour: LIMIT_DEF.perHour, perDay: LIMIT_DEF.perDay } }
}

async function gen(opts) {
  const o = opts || {}

  // ── 四个前置检查（从旧 send 搬过来的）──
  let hasKey = false
  try {
    const s = await kv.get('settings', null)
    hasKey = !!(s && String(s.apiKey || '').trim())
  } catch (e) {}
  if (!hasKey) return { ok: false, reason: 'no-api-key', hint: '用户还没配 API Key' }

  const stopBtn = document.getElementById('btn-stop')
  if (stopBtn && !stopBtn.classList.contains('hidden')) {
    return { ok: false, reason: 'busy', hint: '这一轮还在生成' }
  }

  const thumbs = document.querySelectorAll('#attach-preview .thumb').length
  if (thumbs > 0) return { ok: false, reason: 'pending-images', count: thumbs, hint: '用户挂了图，会连图一起发' }

  // gen 走 cont 路径，自身不读输入框；但 send() 结束时会 input.value=''（app.js:8170），
  // 所以用户打的字照样会被清掉 —— 这个检查不能省。
  const inp = document.getElementById('input')
  const cur = String((inp && inp.value) || '').trim()
  if (cur && !o.force) {
    return { ok: false, reason: 'input-dirty', currentText: cur, hint: '输入框里有未发送内容；force:true 覆盖' }
  }

  // ── 限额 ──
  const lim = await readLimit()
  const key = 'genLog:' + todayKey()
  let log = []
  try { log = await kv.get(key, []) } catch (e) { log = [] }
  if (!Array.isArray(log)) log = []
  const now = Date.now()
  const hourUsed = log.filter((x) => now - (Number(x && x.ts) || 0) < 3600e3).length
  if (hourUsed >= lim.perHour || log.length >= lim.perDay) {
    return {
      ok: false, reason: 'rate-limited',
      usedHour: hourUsed, limitHour: lim.perHour,
      usedDay: log.length, limitDay: lim.perDay,
      hint: '每小时/每天的次数上限，在设置里改'
    }
  }

  const btn = document.getElementById('btn-continue')
  if (!btn) return { ok: false, reason: 'no-continue-button' }
  btn.click()

  // 记账：只记次数，usage 由 app.js:9537 写在 assistant 消息上，读消息求和即可
  log.push({ ts: now, usage: 0 })
  log = log.filter((x) => now - (Number(x && x.ts) || 0) < 2 * 86400e3)   // 留 2 天
  try { await kv.set(key, log) } catch (e) {}
  return {
    ok: true, submitted: true,
    usedHour: hourUsed + 1, limitHour: lim.perHour,
    usedDay: log.length, limitDay: lim.perDay,
    note: '只保证已提交，不保证回复成功'
  }
}

// ── 写入段 L2：发消息 ──────────────────────────────────
// 入口只有一个：填 #input.value → 派发 input → 点 #btn-send。
// send()（app.js:8056）直接读 DOM 的 input.value，所以这是唯一路径。
//
// ⚠️ 但 .click() 会【穿过 UI 的守卫】：那些守卫是靠隐藏按钮实现的
//（busy 时 btn-send 加 hidden），而 hidden 不影响 .click() 派发。
// 所以必须自己在前面补四项检查 —— 把这当成「调用一个没有参数校验的私有函数」，
// 而不是「模拟用户点击」。
async function send(text, opts) {
  const o = opts || {}
  if (typeof text !== 'string' || !text.trim()) {
    return { ok: false, reason: 'bad-arg', hint: 'text 不能为空' }
  }
  const inp = document.getElementById('input')
  if (!inp) return { ok: false, reason: 'no-input' }

  // ── 四个前置检查：全部在动输入框【之前】────────────────
  // 理由：send() 只在进入 try 之后才 input.value=''（app.js:8170）；
  // 如果它在 8060 就 return，我们写进去的文字会【留在输入框里】，
  // 用户回来会看到一句不是他打的话。

  // 1) API Key。没有 key 时 send() 弹个 toast 就 return，按钮照样响应点击 ——
  //    agent 侧看起来「成功」，实际什么都没发生，这是最安静的一个坑。
  let hasKey = false
  try {
    const s = await kv.get('settings', null)
    hasKey = !!(s && String(s.apiKey || '').trim())
  } catch (e) {}
  if (!hasKey) return { ok: false, reason: 'no-api-key', hint: '用户还没配 API Key' }

  // 2) busy。send() 里没有 busy 守卫，busy 只体现在 #btn-stop 去掉了 hidden。
  const stopBtn = document.getElementById('btn-stop')
  if (stopBtn && !stopBtn.classList.contains('hidden')) {
    return { ok: false, reason: 'busy', hint: '这一轮还在生成，等它结束' }
  }

  // 3) 待发图片。send() 会把 pendingImages 一起发出去（app.js:8067）。
  const thumbs = document.querySelectorAll('#attach-preview .thumb').length
  if (thumbs > 0) {
    return { ok: false, reason: 'pending-images', count: thumbs, hint: '用户挂了图，发出去会连图一起发' }
  }

  // 4) 输入框已有内容。这里和 setChar 的方向相反：setChar 怕【打断】用户，
  //    send 怕【覆盖】。所以给 force 显式覆盖，并把原文原样还回去。
  const cur = String(inp.value || '').trim()
  if (cur && !o.force) {
    return { ok: false, reason: 'input-dirty', currentText: cur, hint: '输入框里有未发送内容；force:true 覆盖，原文会在返回值里' }
  }

  // ── 检查全过：写库 + 触发生成 ────────────────────────────
  // 拆开之后 send 就是 say + gen（兼容旧调用方）。
  // 两步分开的好处是失败语义清楚：say 成功、gen 失败时，消息在库里但没有回复 ——
  // 那是真实存在的中间状态，调用方看 saidId 就知道写进去了。
  const s = await say(text)
  if (!s.ok) return s
  const g = await gen({ force: true })   // input-dirty 上面已经查过
  const out = {
    ok: g.ok,
    submitted: g.ok,
    saidId: s.id,
    replaced: cur || null,
    note: '消息已写入（saidId），生成是否成功看 messages()：40 秒内没有新的 assistant 消息即为失败'
  }
  if (!g.ok) { out.reason = g.reason; out.hint = g.hint; out.saidButGenFailed = true }
  return out
}

window.mxj = {
  get version() { return META.version },
  help: help, state: state, chars: chars, messages: messages, pose: pose, on: on,
  setChar: setChar, setView: setView, send: send,
  say: say, sayas: sayas, sys: sysLine, gen: gen
}
// 同步核心暴露给测试/调试用。⚠️ 现在【不进 mxj】——
// 同步还没接传输层，先单机验 merge/applyDelta 的语义。
window.__mxjSync = { snapshot, merge, applyDelta, findCycles }

console.log(TAG + ' mxj ready (readonly v' + META.version + ')')

// ── 发现性：右键编辑的提示 ──────────────────────────────
// 存在 localStorage，不进 kv。
// 理由：kv 是业务数据（lastCharId / pose: / branch:），而且任务 3 的配对同步会把它
// 推到手机上 —— 手机没有右键，那会变成跨端垃圾数据。
// localStorage 落在 sessionData 目录下（数据目录里的 Local Storage），
// 跟着数据目录走：用户搬目录不会重弹。换台机器弹一次是对的（那台确实没看过）。
const HINT_KEY = 'hint:rightclick'

export function maybeHint() {
  try {
    if (localStorage.getItem(HINT_KEY)) return false
    localStorage.setItem(HINT_KEY, '1')
  } catch (e) {
    return false            // localStorage 不可用就不提示，不是致命问题
  }
  const tip = document.createElement('div')
  tip.id = 'mxj-hint'
  tip.textContent = '右键角色卡可以编辑'
  // 挂进左栏容器而不是 body：三栏布局下 18 个 .view 互相层叠，
  // 挂 body 会被别的 view 盖住（截图里就看不到）。#view-chars 是 grid 第 1 列、常显。
  const host = document.getElementById('view-chars') || document.body
  host.appendChild(tip)
  setTimeout(function () { if (tip.isConnected) tip.remove() }, 6000)
  return true
}

window.__mxjPose.maybeHint = maybeHint
window.__mxjPose.markTimeWrap = markTimeWrap

mount()
mountResizers()
mountSettingsNav()
mountViewLeaving()
mountTimeAnchor()
// 启动恢复面板放在 mountResizers 【之后】：setRailView 会调 railTgHome，
// 而它要读 _colw —— 那个值是在 mountResizers 里的 colwLoad() 才从 localStorage 读进来的。
setRailView(railLoad())
tick()
// 等 app.js 把角色列表渲染完再浮提示
setTimeout(function () { if (window.innerWidth >= RAIL_MIN_W) maybeHint() }, 2500)
console.log(TAG + ' loaded')
