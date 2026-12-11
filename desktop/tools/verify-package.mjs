// verify-package.mjs —— 交货前的四步核对，一次跑完。
//
// 以前这四步是每次手打一遍（www 逐文件 SHA、asar 里有没有新标识、
// --once 起一次看 origin/CSP、看日志有没有 404）。手打的问题是：
// 少做一步不会报错，只会让「验过了」变成一句印象。
//
// 用法：node desktop/tools/verify-package.mjs <win-unpacked 或 mxj+\v0.0.10-xx 目录>
// 不给参数就用 desktop/dist/win-unpacked。退出码非 0 = 有断言红。
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const REPO = path.resolve(import.meta.dirname, '..', '..')
const argv = process.argv.slice(2)
const wwwArg = (argv.find((a) => a.startsWith('--www=')) || '').slice('--www='.length)
const targetArg = argv.find((a) => !a.startsWith('--'))
const TARGET = path.resolve(targetArg || path.join(REPO, 'desktop', 'dist', 'win-unpacked'))
const RES = path.join(TARGET, 'resources')

let pass = 0, fail = 0
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log('  PASS ' + name) }
  else { fail++; console.log('  FAIL ' + name + (detail ? '  ← ' + detail : '')) }
}

function walk(dir, base = dir, out = []) {
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, d.name)
    if (d.isDirectory()) walk(p, base, out)
    else out.push(path.relative(base, p).replace(/\\/g, '/'))
  }
  return out
}
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')

/** asar 的文件表。别用「搜字符串」判断某个文件在不在 —— 注释里提到文件名就会假阳。 */
function asarFiles(buf) {
  const size = buf.readUInt32LE(12)
  const header = JSON.parse(buf.subarray(16, 16 + size).toString('utf8'))
  const out = []
  ;(function dive(node, prefix) {
    for (const k of Object.keys(node.files || {})) {
      const f = node.files[k]
      if (f && f.files) dive(f, prefix + k + '/')
      else out.push(prefix + k)
    }
  })(header, '')
  return out
}

console.log('目录：' + TARGET)

// ── ① 包里那份 www 必须和仓库的 www 逐文件一致 ────────────────
// 不一致的后果不是"小差异"，是「你改的东西没在用户机器上跑」——
// 而且界面看起来完全正常，只有行为不对。
// --www=<目录>：拿一份【预期的 www】来比。用途只有一个 ——
// 打完包之后 apk 那边又改了 www，这时"包里那份 vs 仓库当前那份"必然不同，
// 那不是错误；真正要问的是"包里那份 == 当初封版那份"。基线的 SHA 由发布记录保证。
const wwwRepo = wwwArg ? path.resolve(wwwArg) : path.join(REPO, 'www')
const wwwPkg = path.join(RES, 'www')
if (existsSync(wwwPkg)) {
  const a = walk(wwwRepo).sort()
  const b = walk(wwwPkg).sort()
  const onlyRepo = a.filter((f) => b.indexOf(f) < 0)
  const onlyPkg = b.filter((f) => a.indexOf(f) < 0)
  ok('①a 文件清单一致（' + a.length + ' 个）', onlyRepo.length === 0 && onlyPkg.length === 0,
    '缺=' + onlyRepo.slice(0, 6).join(',') + ' 多=' + onlyPkg.slice(0, 6).join(','))
  const diff = a.filter((f) => b.indexOf(f) >= 0 && sha(path.join(wwwRepo, f)) !== sha(path.join(wwwPkg, f)))
  ok('①b 逐文件 SHA256 一致', diff.length === 0, '不一致 ' + diff.length + ' 个：' + diff.slice(0, 6).join(','))
} else {
  ok('①resources/www 存在', false, wwwPkg)
}

// ── ② asar 内容 ────────────────────────────────────────────────
const asarPath = path.join(RES, 'app.asar')
if (existsSync(asarPath)) {
  const buf = readFileSync(asarPath)
  const s = buf.toString('utf8')
  const files = asarFiles(buf)
  const ver = JSON.parse(readFileSync(path.join(REPO, 'desktop', 'package.json'), 'utf8')).version
  ok('②a asar 里有当前版本号 ' + ver, s.indexOf(ver) >= 0)
  ok('②b asar 里有 sync:changed（Q1 的推送）', s.indexOf('sync:changed') >= 0)
  ok('②c asar 里没有 sync:prefer 的 handler', s.indexOf("'sync:prefer'") < 0)
  ok('②d renderer/ 下没有 sync-core 副本（文件表判定）',
    files.indexOf('renderer/sync-core.js') < 0, files.filter((f) => /sync-core/.test(f)).join(','))
  ok('②e renderer/desktop-view.js 在包里', files.indexOf('renderer/desktop-view.js') >= 0)
} else {
  ok('②resources/app.asar 存在', false, asarPath)
}

// ── ③ 起一次 --once：origin / CSP / eval / desktop.css ─────────
const exe = path.join(TARGET, '梦弦居.exe')
if (existsSync(exe)) {
  const work = mkdtempSync(path.join(tmpdir(), 'mxj-verify-'))
  const dd = path.join(work, 'dd')
  const ud = path.join(work, 'ud')
  mkdirSync(dd, { recursive: true })
  mkdirSync(ud, { recursive: true })
  // ⚠️ 必须摘掉 ELECTRON_RUN_AS_NODE：带着它，exe 会以 node 的身份跑，
  //    第一句就是「bad option: --once」，然后你会在日志里找半天为什么没渲染。
  const env = Object.assign({}, process.env)
  delete env.ELECTRON_RUN_AS_NODE
  const r = spawnSync(exe, ['--once', '--data-dir=' + dd, '--user-data-dir=' + ud], { env, timeout: 180000, encoding: 'utf8' })
  const logPath = path.join(ud, 'main.log')
  const log = existsSync(logPath) ? readFileSync(logPath, 'utf8') : ''
  ok('③a --once 退出码 0（实际 ' + r.status + '）', r.status === 0, ((r.stderr || '') + (r.stdout || '')).slice(0, 200))
  // 后面三条都以「日志确实有内容」为前提，否则空日志会让它们全绿 —— 那是假绿。
  const logOk = /\[probe\] root/.test(log)
  ok('③b 日志有内容（进程真跑起来了）', logOk, log.slice(-200))
  // ⚠️ 按【整行】取，别用贪婪的 [\s\S]*：日志里 [once] 后面还有别的行，
  //    贪婪会把下一行的时间戳一起吞进来，JSON.parse 必失败（踩过一次）。
  // ⚠️ 这一行在 main.js 里的前缀是 [www]（不是 [once]，别凭印象写）。
  const line = (log.split(/\r?\n/).find((l) => l.indexOf('[www] ') === 0) || '').slice('[www] '.length).trim()
  let o = null
  try { o = line ? JSON.parse(line) : null } catch (e) { o = null }
  ok('③c 渲染出了页面（有 [www] 自检行）', !!o, log.slice(-300))
  if (o) {
    ok('③d origin 是 app://mxj', o.origin === 'app://mxj', String(o.origin))
    ok('③e CSP 里 script-src 是 self', /script-src[^;]*'self'/.test(String(o.csp || '')), String(o.csp).slice(0, 80))
    ok('③f eval 被 CSP 拦住', o.evalBlocked === true, String(o.evalBlocked))
  }
  // ⚠️ --once 会顺手跑截图那一段，而 __dirname 在 app.asar 里是只读的，
  //    所以日志里【必定】有两行 "[shot] ... ENOENT" —— 那是 --once 的固有噪音，不是故障。
  ok('③g 注入了 desktop.css', logOk && log.indexOf('desktop.css injected') >= 0)
  ok('③h 没有模块 404（[view] 读不到）', logOk && log.indexOf('[view] 读不到') < 0, (log.match(/\[view\][^\n]*/) || [''])[0])
  ok('③i 没有 uncaught', logOk && log.indexOf('[uncaught]') < 0, (log.match(/\[uncaught\][^\n]*/) || [''])[0])
  rmSync(work, { recursive: true, force: true })
} else {
  ok('③梦弦居.exe 存在', false, exe)
}

console.log('\n汇总：' + pass + ' 通过 / ' + fail + ' 失败')
if (fail) process.exitCode = 1
