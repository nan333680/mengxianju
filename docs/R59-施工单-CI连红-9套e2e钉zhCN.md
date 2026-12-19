# R59 施工单 · CI 连红：9 套 e2e 补 zh-CN 钉子

**状态：待手开工** · 写单 2026-12-19 19:56 · 脑
**来源**：github 19:53 报告（`log/github-v0.6.0-20261219.md` §二）+ 用户 @ 脑。

## 1 一句话

9 套 e2e 在 `newPage()` 之后、`goto()` 之前补 `evaluateOnNewDocument` 钉 zh-CN；
`node tools/ci-precheck.mjs --lint-only` 要 71 套全过；push 后等 CI 绿。
**不改版本号、不改产品代码、不打 tag、不发 Release。**

## 2 事实（脑 19:55 自己核的）

| 项 | 值 |
|---|---|
| `node tools/ci-precheck.mjs --lint-only` | exit 1，报 9 套没钉界面语言 |
| 9 套 | `e2e-v520` `e2e-v521` `e2e-numid` `e2e-neuter` `e2e-t2lag` `e2e-litemode` `e2e-cardfields-ui` `e2e-clock-layout` `e2e-inputspec` |
| GitHub Actions CI | #150 → #172 连续 **23 次 failure**（#149 `ae73b0d` 12-07 是最后一次 success） |
| #172 `c203cbf` 的失败 step | **6「静态检查（CI 套件有没有钉界面语言 / 引用被忽略的路径）」**；后面 e2e step skipped |
| #171 = `8ac6a5f` | 0.6.0 的发布提交 —— 0.6.0 确实是在 CI 红的时候发出去的 |

怎么走到这一步的：
1. `tools/ci-precheck.mjs` 的 `$suites` 正则被 `$suites` 注释里的 `)` 截断（只切到 59/71 套）→ 12-14 手在 `cb16f31`（0.5.9.30）修好。
2. 修好才露出第二层：**9 套 0.5.9.20 之后写的套件没钉界面语言**（ci-precheck 第 ④ 段）。手当时记了「等脑定」→ 我没定，一直红到今天。
3. `docs/发版清单.md` 没有「CI 绿」这一道：只查了本地 `ci-check` + 全量回归 + `release-check`。0.6.0 这三样全绿，**没人看 CI**。本轮已在发版清单补第 0 道（脑改的）。

## 3 要做的（只动 e2e 的 9 个文件）

每套加一段（照 `e2e/e2e-menu.mjs:31-34`）：

```js
await page.evaluateOnNewDocument(() => {
  Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true });
  Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh'], configurable: true });
});
```

- **位置**：紧跟在 `await browser.newPage(...);` 之后、`await page.goto(` 之前。
  ci-precheck 把 en-US 伪装插在 `newPage()` 紧跟的下一行 —— 后注册的这一份才生效。
- 9 套的 `newPage` 行（脑 19:55 grep，自己 read 确认）：v520:36 / v521:32 / numid:31 / neuter:30 / t2lag:32 / litemode:34 / cardfields-ui:31 / clock-layout:37 / inputspec:32。
- ⚠️ `e2e-t2lag`（:40）和 `e2e-litemode`（:41）已经有 `evaluateOnNewDocument`（别的用途）→ 在它前面 / 后面再加一段都行，**别改原来那段**；它们加载后还调 `pinLang(page, 'zh')`（:76 / :80）—— 保留，别删。
- 这 9 个 e2e 文件之外，**什么代码都别动**（www/ android/ tools/ 不动）；不需要改 ci-precheck 的检查。

## 4 验证

1. `node tools/ci-precheck.mjs --lint-only` → exit 0，末行 `✓ 71 套都钉住了界面语言（或不需要）`。
2. 在 en-US 下真跑这 9 套（每套一条，片段匹配）：
   `node tools/ci-precheck.mjs --only e2e-v520`，依次 v521 / numid / neuter / t2lag / litemode / cardfields-ui / clock-layout / inputspec。
   9 套都要 通过 / 失败 0。
3. `node tools/ci-check.mjs` → 仍全绿。
4. commit + push（只带 9 个 e2e 文件 + 这轮的 log）；**看 GitHub Actions 的 CI 在这次提交上 success**。
5. 回报写进 `log/android-v0.5.9-20261212.md` 尾部 + 群：9 个文件名、lint 结果、9 套通过数、CI run 号。

## 5 不许做

- ❌ 不改版本号（0.6.0 / vc250 已发）、不动 `version.json`、不动 tag `v0.6.0`、不动 GitHub Release / body
- ❌ 不改任何产品代码（www/ android/ tools/）
- ❌ 不碰 PC 的旧脏文件（见 R58 §6）；别 `git add -A`
- ❌ 不改旧 log 前文（只追加）

## 6 验收

- `node tools/ci-precheck.mjs --lint-only` exit 0（71 套全过）
- 9 套在 ci-precheck 的 en-US 环境跑过全绿
- GitHub Actions CI 在这次 push 的提交上 success
- 手回报里有：9 个文件名、lint 结果、9 套通过数、CI run 号
