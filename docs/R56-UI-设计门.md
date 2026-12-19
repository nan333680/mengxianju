# R56 · UI 设计门（0.5.9.35）

> 用户 14:40 原话大意：「后续对于软件的 UI、布局那些，我想去留一个门，方便去更新、优化布局、UI，
> 把界面弄得更好看些。现在视觉上像个简约小工具，想接近主流工具的那种审美。」
> 本轮（0.5.9.35）**只留口子、不重排视觉**。

## 1. 门在哪

- 变量层：[ui-tokens.css](ui-tokens.css)（`www/css/ui-tokens.css`），在 [index.html](../index.html) 里 `<link>` 一条。
- 交付时 **没有任何规则引用 `--ui-*`** → 0.5.9.35 的视觉零变化（老样式全部继续用 style.css 的 `--bg/--fg/...`）。
- 以后改外观：**先改 token → 再改组件 class → 最后才改逻辑**。能只动前两层就别动第三层。

## 2. Token 表

### 颜色（别名，指向 style.css 的原变量 → 主题切换自动跟着走）

| 语义 | token | 现在指向 |
|---|---|---|
| 页面底 | `--ui-bg` | `var(--bg)` |
| 次级底 | `--ui-bg2` | `var(--bg2)` |
| 三级底 / 控件底 | `--ui-bg3` | `var(--bg3)` |
| 正文 | `--ui-fg` | `var(--fg)` |
| 次要字 | `--ui-fg2` | `var(--fg2)` |
| 提示 / 弱字 | `--ui-fg3` | `var(--fg3)` |
| 分隔线 | `--ui-line` | `var(--line)` |
| 主色 | `--ui-pri` | `var(--pri)` |
| 危险 | `--ui-danger` | `var(--danger)` |

⚠️ 不要在这里重定义 `--bg/--fg/--bubble-alpha` 等原变量；只写 `--ui-*` 别名。

### 字号 / 行高（4 档，成对用）

| 档 | size | line |
|---|---|---|
| `--ui-type-1-*` | 11.5px | 1.40 |
| `--ui-type-2-*` | 13px | 1.50 |
| `--ui-type-3-*` | 15px | 1.55 |
| `--ui-type-4-*` | 18px | 1.35 |

### 间距（4px 步进）

`--ui-space-1`=4 · `--ui-space-2`=8 · `--ui-space-3`=12 · `--ui-space-4`=16 · `--ui-space-5`=24

### 圆角（3 档）

`--ui-radius-1`=6px · `--ui-radius-2`=12px · `--ui-radius-3`=18px

其它：`--ui-tap-min` = 32px（触控最小高度）。

## 3. 五张基准屏（改 UI 前先看这五张）

| # | 屏 | DOM 根 | 关键 class / id | 现在的问题（记一笔，不要求本轮修） |
|---|---|---|---|---|
| 1 | 聊天页 | `#view-chat` | `.msg` `.bub` `.t` `.story-time` `.dt-chip` `.msg.narr .bub.narr-line` `.inner-thought` | 旁白太暗已修（§7）；控件尺寸散落着写死 px |
| 2 | 这一轮用了什么 | `#modal` / `#modal-text`（宿主是桌面右栏） | `.inj-h` `.inj-row` `.inj-why` `.inj-more` `.pose-cell` `.pose-h` `.pose-acts` `.pose-act` | pose 按钮 0.5.9.34 漏 CSS（§2 已补）；记忆 / 世界书平铺（§3 已折） |
| 3 | 群设置 | `#view-group` | `.g-head` `.fold-head` `.fold-wrap` `.fold-inner` `.group` `.pick-row` `.field` `.hint-text` | 全部是一层 `<section class=group>`，留白/层级可以统一 |
| 4 | 角色设置（含编辑页） | `#view-edit`（角色页）/ `#view-gmember`（群内成员页） | `.field` `.look-switch` `.seg` `.pick-row` `.ghost-btn` | 和群设置几乎同构、抄了两遍 |
| 5 | 设置页 | `#view-settings` | `.group` `.field` `.hint-text` `.fold-head` `.seg` | 最长的页，字号 / 间距最不统一 |

（改完对一眼：**同样的元素在 5 张屏里字号 / 颜色 / padding 是否同一套**；截图存 `tmp/` 不提交。）

## 4. 能改 / 不能碰

### 可以直接改（纯外观，不动行为）

- 颜色、字号、行高、padding / margin / gap、圆角、阴影、边框。
- `style.css` 里的纯展示 class：`.inj-h .inj-row .inj-why .inj-more`、`.pose-cell .pose-h .pose-acts .pose-act`、`.hint-text`、`.ghost-btn`、`.fold-head` 等。
- `:active`、hover / focus 的视觉反馈（别删 focus 轮廓，只能美化）。

### 不能碰（和行为耦合；动之前先读 app.js 的对应用法）

- `--bubble-alpha`（JS setProperty 写入：背景图 / 不透明度）、`--fs`、`--bubble-*-rgb`、`--bg3-rgb` 这些运行时写的变量。
- `--fg3` 的语义（弱提示 / 次要字）—— 别把它改成「禁用」或别的含义；很多地方按语义用了它。
- 交互钩子：`data-pose-act`（showInj 的 bindPoseActs）、`data-src`（看原话）、`data-gm`、`data-gr`、`.pick-row` 的按钮结构、`.hidden` / `.view.active` 的显隐、`.fold-*` 的 open 类切换。
- class 名本身是 JS 契约：app.js 里 `document.querySelector('.pose-cell…')`、`.story-time`、`.t`、`.dt-chip` 等有直接查询。**改名 = 改逻辑**，不属于「只改外观」。
- `.inner-thought`、`.msg.narr .bub.narr-line` 的显示语义（心里话 / 旁白）—— 它们是用户认知的一部分，不是随便的装饰。
- 不给 `#messages` / `.scroll` 加会拦滚动、改 `white-space:pre-wrap` 的规则。

## 5. 以后改 UI 的流程

1. 挑一张基准屏 → 截手机 + 桌面两张（存 `tmp/`，不提交）。
2. 先只动 token / 纯展示 CSS → 看对比。
3. `node tools/ci-check.mjs` + 相关 e2e（至少 `e2e-cssusage.mjs` 与改到的那屏的 e2e）。
4. 改完把「为什么这么改」写进本文件或施工单。

### 本轮新增的 token 检验（e2e-cssusage）

`e2e-cssusage.mjs` 末尾加一段：读 `www/css/ui-tokens.css`，查 token 定义在、没重定义原变量。
（旧断言一条没动。）

## 6. 以后可做（本轮不做）

- 主题 / 密度 / 字号缩放 → 只换 token。
- 逐屏把 style.css 的字面 px 换成 `--ui-*`。
- 移动端与桌面的基准屏截图对照。
