// run-suites.mjs —— 桌面端套件串行入口（本地一条命令 / CI 一条命令）
//
// 为什么要一个入口：
//   · 各套自己起 electron、自己占端口，所以【必须串行】。并行会互相抢端口，
//     表现是随机一套超时，而你会以为是它自己坏了。
//   · 以前四套是四条命令，谁跑全凭记性。少跑一套不会报错 —— 只会让「验过了」变成印象。
//
// ⚠️ 这里分两档，别把不可靠的塞进 CI：
//   ci 档（逻辑/布局/事件，不需要屏幕合成）—— e2e-seam / e2e-rail-narrow / e2e-sync-ui
//   local 档（要真实屏幕合成或打包产物）    —— shot-seam（capturePage 取帧）/ verify-package（要 asar）
//
// 用法：
//   node desktop/tools/run-suites.mjs              跑 ci 档
//   node desktop/tools/run-suites.mjs --all        连 local 档一起跑（verify-package 只查 dist，不投交付）
//   node desktop/tools/run-suites.mjs --only=seam  只跑一套（调试用）
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const HERE = import.meta.dirname
const arg = (name) => { const a = process.argv.find((x) => x.startsWith('--' + name + '=')); return a ? a.slice(name.length + 3) : '' }
const ALL = process.argv.includes('--all')
const ONLY = arg('only')

// 全量输出落盘：首红现场要留得下来（0.0.10-46 脑：第一次 rail 红没留输出，查不了）。
// tmp/ 在 .gitignore 里，不提交。
const OUTDIR = path.join(HERE, '..', '..', 'tmp', 'suite-out')
mkdirSync(OUTDIR, { recursive: true })
const STAMP = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)

// tier: 'ci' 能在 GitHub windows runner 上跑；'local' 需要真屏幕合成或打包产物
const SUITES = [
  { key: 'seam', file: 'e2e-seam.mjs', tier: 'ci', what: '分栏线 / 三条顶栏 / 拖动 / 视图切换' },
  { key: 'rail', file: 'e2e-rail-narrow.mjs', tier: 'ci', what: '右栏 166 下四个面板的排版' },
  { key: 'syncui', file: 'e2e-sync-ui.mjs', tier: 'ci', what: 'Q1 配对状态实时推送 + P0 入口过滤' },
  { key: 'hit', file: 'e2e-hit-test.mjs', tier: 'ci', what: '全屏页返回键能不能点中（elementFromPoint）' },
  { key: 'read', file: 'e2e-read.mjs', tier: 'ci', what: '版心跟不跟着中栏走 + 输入框与正文同线' },
  { key: 'align', file: 'e2e-align.mjs', tier: 'ci', what: '0.0.10-46 T2=B：正文左对齐 24 + 上限 1100 + 输入框同线' },
  { key: 'setnav', file: 'e2e-setnav.mjs', tier: 'ci', what: '0.0.10-47 T3：设置页左导航 + scrollspy（200+20+880=1100）' },
  { key: 'leaving', file: 'e2e-view-leaving.mjs', tier: 'ci', what: '0.0.10-48 T6：全屏页退场 0.34s 内 .mxj-h/.mxj-tg 继续藏' },
  { key: 'bottom', file: 'e2e-time-bottom.mjs', tier: 'ci', what: '0.0.10-51 T10：时间回气泡内右下（.bub .t 流内）；名字带留上方（ai 18 / me 0）' },
  { key: 'bpsnap', file: 'e2e-bp-snap.mjs', tier: 'ci', what: '0.0.10-49 T8：跨 900 不滑栏、不弹手机设置（mxj-bp-snap）' },
  { key: 'narrow', file: 'e2e-time-narrow.mjs', tier: 'ci', what: '0.0.10-51 T10：窄窗（<900）与宽屏同形 —— 时间都在气泡内右下（.bub .t 流内）' },
  { key: 'usage', file: 'e2e-usage-limit.mjs', tier: 'ci', what: '0.0.10-45：限额框回填 / 新用量出数 / 旧用量行删除' },
  { key: 'shot', file: 'shot-seam.mjs', tier: 'local', what: '真窗口截图 + 悬停（需要屏幕合成）' },
  { key: 'pkg', file: 'verify-package.mjs', tier: 'local', what: '交货核对（需要 dist 里的 asar）' }
]

const chosen = SUITES.filter((s) => (ONLY ? s.key === ONLY : (ALL || s.tier === 'ci')))
if (!chosen.length) { console.error('没有匹配的套件：--only=' + ONLY); process.exit(2) }

let okCount = 0, badCount = 0
const rows = []
for (const s of chosen) {
  console.log('\n══ ' + s.key + '  ' + s.file + '  ' + s.what)
  const t0 = Date.now()
  const r = spawnSync(process.execPath, [path.join(HERE, s.file)], { encoding: 'utf8', timeout: 420000 })
  const ms = Date.now() - t0
  const out = (r.stdout || '') + (r.stderr || '')
  const logPath = path.join(OUTDIR, STAMP + '-' + s.key + '.log')
  try { writeFileSync(logPath, 'exit=' + r.status + ' ms=' + ms + '\n' + out, 'utf8') } catch (e) {}
  // 两套汇总格式并存（'N passed, M failed' 和 '汇总：N 通过 / M 失败'），两个都认
  const m1 = /(\d+)\s+passed,\s*(\d+)\s+failed/.exec(out)
  const m2 = /汇总：\s*(\d+)\s*通过\s*\/\s*(\d+)\s*失败/.exec(out)
  const passed = m1 ? Number(m1[1]) : (m2 ? Number(m2[1]) : 0)
  const failed = m1 ? Number(m1[2]) : (m2 ? Number(m2[2]) : -1)
  // 认不出汇总行 = 这套没跑完（崩了 / 超时），不能当 0 失败
  const good = r.status === 0 && failed === 0 && (m1 || m2)
  const tail = out.trim().split(/\r?\n/).slice(-6).join('\n')
  console.log(tail)
  console.log('  全量输出：' + logPath)
  rows.push({ key: s.key, passed, failed, ms, good })
  if (good) okCount++
  else {
    badCount++
    if (!(m1 || m2)) console.log('  ⚠️ 没找到汇总行 —— 这套没跑完（退出码 ' + r.status + '）')
  }
}

console.log('\n── 逐套')
for (const r of rows) {
  console.log('  ' + (r.good ? 'PASS' : 'FAIL') + '  ' + r.key.padEnd(7) + r.passed + ' 过 / ' + (r.failed < 0 ? '?' : r.failed) + ' 失败  ' + (r.ms / 1000).toFixed(1) + 's')
}
console.log('\n汇总：' + okCount + ' 套通过 / ' + badCount + ' 套失败')
console.log('全量输出已落盘：' + path.join(OUTDIR, STAMP + '-<key>.log'))
if (badCount) process.exitCode = 1
