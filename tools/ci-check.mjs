// tools/ci-check.mjs —— CI 的第一步：Web 资源必须"能解析"。
//
// 为什么不直接拿 tsc 的退出码卡：
//   这是 JS 项目，app.js 有三百多处 DOM 相关的类型推断噪音（见 app.js 里 $ 的说明），
//   目前稳定在 30 条上下、全部是 Element/动态键那一类，不是真错误。
//   拿它当闸门 = CI 永远红，等于没有 CI。
//
// 所以这里只认【语法错】（TS1xxx：括号没配平、字符串没闭合这种）。
// 语法错一条都不许有；类型噪音只报数、不拦，并和基线比一比 ——
// 数量突然涨了会打一行警告出来，让人看得见。
//
// 用法：node tools/ci-check.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
// 已知的类型噪音条数。涨了就提醒，但不拦。
//
// 28 → 33（v0.5.9.1，连接页 + 手机侧同步落地那一轮）。多的 5 条逐条记在这儿，
// 免得下次有人以为又冒出来一批新的：
//   app.js(1734|1736|1738) 三个背景滑杆回写 .value —— getElementById 返回 HTMLElement，没有 .value
//   app.js(5675)           window.Capacitor —— 扫码插件不在 TS 类型里
//   sync-core.js(19)       TS2307 import '/js/db.js' —— 绝对路径浏览器里对，tsc 从磁盘根找找不到
// 前 4 条和原来那 28 条同类（.value / .dataset / .onclick / 动态键那一堆）。
// 第 5 条是另一类，但已核实两端运行时都对（手机 https://localhost/js/db.js；
// 桌面走 app:// 协议，/js/ 不命中 VIEW_FILES 白名单时拼 ROOT → www/js/db.js）。
// 改成 './db.js' 能消掉它，但那样 www/js 与 desktop/renderer 两份 sync-core.js
// 就不再字节一致（当前 SHA256 同为 7B6490…），裁定不改。
//
// ⚠️ 曾经短暂写成 37，又降回来了 —— 记一笔，因为这次差点把噪音合法化。
//    右栏多面板（4aff6e0，桌面端那侧提的）往 app.js 加了 116 行，带进来 4 条噪音：
//      app.js(3671|13394)   showPsycheLedger(m) 少传 host —— 签名是 (m, host)
//      app.js(13408|13423)  (e && e.detail) —— Event 上没有 detail
//    当时的默认反应是「抬基线」。桌面端那边说「先让我看一眼是不是我引的」——
//    是对的：那 4 条加 JSDoc（@param {any} [host] 和 /** @type {CustomEvent} */）
//    就全消了，一条不剩，运行时行为一个字没变。
//    教训：噪音涨了先分清「它引的、能修」和「历史包袱、修不动」，别直接抬基线 ——
//    抬一次，下一次再涨 4 条就没人看得出哪 4 条是新的了。
const BASELINE = 33;

function run(cmd, args, opts) {
  try {
    return { code: 0, out: execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts }) };
  } catch (e) {
    return { code: e.status == null ? 1 : e.status, out: String(e.stdout || '') + String(e.stderr || '') };
  }
}

console.log('== 1. tsc（只看语法错）==');
// Windows 上 .cmd 必须经 cmd /c 起（execFile 直接起 .cmd 会 EINVAL）；
// 用 cmd /c 而不是 shell:true，是为了避开 Node 那条「参数不转义」的弃用警告。
const r = process.platform === 'win32'
  ? run('cmd', ['/c', 'npx.cmd', 'tsc'], { cwd: ROOT })
  : run('npx', ['tsc'], { cwd: ROOT });
const lines = r.out.split(/\r?\n/).filter(l => l.includes('error TS'));
const syntax = lines.filter(l => /error TS1\d\d\d:/.test(l));
const other = lines.length - syntax.length;
console.log('   错误总数 ' + lines.length + '（语法 ' + syntax.length + ' / 其余 ' + other + '）');
if (syntax.length) {
  console.log('   ✗ 有语法错，必须修：');
  for (const l of syntax.slice(0, 20)) console.log('     ' + l);
  process.exit(1);
}
console.log('   ✓ 没有语法错');
if (other > BASELINE) {
  console.log('   ⚠ 类型噪音 ' + other + ' 条，比基线 ' + BASELINE + ' 多了 ' + (other - BASELINE) + ' 条 —— 看一眼是不是新引入的');
}

console.log('== 2. www 里的 js 都得在（app 少一个文件就整个白屏）==');
const need = ['app.js', 'api.js', 'db.js', 'persona.js', 'presets.js', 'charcard.js', 'ccv3.js',
  'stchat.js', 'stregex.js', 'autobackup.js', 'exportmd.js', 'i18n.js', 'storyarc.js', 'memory.js',
  'cliche.js', 'deflavor.js', 'psyche.js', 'director.js',
  // ⚠️ 新模块必须进这个清单（v0.5.6）：少了它 ci-check 不会报，
  //    App 白屏了才知道 —— 这份列表是硬编码的，加文件的人得自己记得补。
  'memaudit.js', 'mempick.js', 'innerthought.js', 'cadence.js', 'scenectx.js', 'reflect.js', 'theme.js',
  // v0.5.9.1：app.js 的同步段 import 它（连接页要用）。少了照样白屏，所以也得进这份清单。
  'sync-core.js',
  // v0.5.9.19：app.js 顶层 import 它（备份/同步共用的白名单），sync-core 也 import 它。
  // 少了 app.js 第一行就炸 —— 比白屏还彻底，直接什么都不出。
  'kvscope.js'];
const miss = need.filter(f => !fs.existsSync(path.join(ROOT, 'www/js', f)));
if (miss.length) { console.log('   ✗ 少了：' + miss.join(', ')); process.exit(1); }
console.log('   ✓ ' + need.length + ' 个都在');

console.log('== 3. 版本号三方一致（web 兜底 / android 名 / package.json）==');
const appSrc = fs.readFileSync(path.join(ROOT, 'www/js/app.js'), 'utf8');
const webV = (appSrc.match(/WEB_VERSION_FALLBACK\s*=\s*'([^']+)'/) || [])[1];
const gradle = fs.readFileSync(path.join(ROOT, 'android/app/build.gradle'), 'utf8');
const gradleV = (gradle.match(/versionName\s+"([^"]+)"/) || [])[1];
const pkgV = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
console.log('   web=' + webV + '  android=' + gradleV + '  package=' + pkgV);
if (!webV || webV !== gradleV) { console.log('   ✗ web 兜底版本号和 android versionName 对不上'); process.exit(1); }
if (pkgV !== webV) console.log('   ⚠ package.json 的版本号和上面两个不一样（它只被打包脚本抄一次，不影响 App）');
console.log('   ✓ 一致');

console.log('');

console.log('== 4. i18n 里没有重复 key（JS 对象重复 key 不报错，后者静默覆盖前者）==');
// ⚠️ 加这条的原因（v0.5.6）：这一版自己在 BY_ZH 里撞了一次 '先选一个角色'，
//    而 tsc 只查语法、ci-check 其余三步也不看这个 —— 重复 key 在 JS 里是
//    【合法】的，后者静默覆盖前者，中文界面永远看不出问题，等有人翻英文才发现某句是错的。
{
  const src = fs.readFileSync(path.join(ROOT, 'www/js/i18n.js'), 'utf8');
  const lines = src.split('\n');
  const dups = [];
  // 按「顶层 const X = {」到「^};」切段。不用括号深度计数 ——
  // 第一版就是栽在这上面：把整个文件算成一个对象，于是跨对象的同名 key 全报成重复。
  let cur = null;
  let startLine = 0;
  let seen = null;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (!cur) {
      const open = ln.match(/^const\s+([A-Za-z_$][\w$]*)\s*=\s*\{/);
      if (open) {
        cur = open[1]; startLine = i + 1; seen = new Map();
        // ⚠️ 单行对象（i18n.js:72 的 `const MAP = { en: EN };`）在这一行就闭合了，
        //    没有单独的 `^};` 结尾 —— 不认这个的话，下一个对象（EXTRA_ZH，82-538 行）
        //    整段都会被算成 MAP 的块：重复还能抓到，但报错会写「MAP 里的 X」，
        //    照着名字去找会找错地方。
        if (/\}\s*;?\s*$/.test(ln)) {
          for (const mm of ln.matchAll(/(['"])((?:\\.|(?!\1).)*)\1\s*:/g)) {
            const kk = mm[2];
            if (seen.has(kk)) dups.push(open[1] + ' 里的「' + kk + '」（同一行内重复）');
            else seen.set(kk, i + 1);
          }
          cur = null;
        }
      }
      continue;
    }
    if (/^\};/.test(ln)) { cur = null; continue; }         // 这一块结束
    // 只认「缩进 + 引号 key + 冒号」这种行首键
    const m = ln.match(/^\s*(['"])((?:\\.|(?!\1).)*)\1\s*:/);
    if (!m) continue;
    const k = m[2];
    if (seen.has(k)) dups.push(cur + ' 里的「' + k + '」（第 ' + seen.get(k) + ' 行和第 ' + (i + 1) + ' 行）');
    else seen.set(k, i + 1);
  }
  if (dups.length) {
    console.log('   ✗ 有重复 key（后一条会静默覆盖前一条）：');
    for (const d of dups.slice(0, 20)) console.log('     ' + d);
    process.exit(1);
  }
  console.log('   ✓ 没有重复');
}

console.log('== 5. CHANGELOG 的更新说明块不越界（发版脚本按节切片，切错了会静默拿上一版的说明）==');
{
  // ⚠️ 加这条的原因（0.5.8.1 轮）：publish-version.ps1 / build-apk.ps1 原来从本节标题
  //    一直截到【文件末尾】再找 <!-- release-notes -->，于是本节没写标记时，
  //    会抓到后面某一节的块 —— 弹窗里显示成上一版的说明，而且不报任何错。
  //    这里用同一套切法复刻一遍，锁住「哪个版本拿到哪份说明」。
  //    ⚠️ 以后改那两个 ps1 的提取逻辑，这一段要同步改。
  const escapeRe = s => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
  const cl = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
  const vers = [...cl.matchAll(/^###\s*([0-9][0-9.]*)\s*（/gm)].map(m => m[1]);
  const notesOf = ver => {
    const head = new RegExp('###\\s*' + escapeRe(ver) + '\\s*（').exec(cl);
    if (!head) return null;
    const after = cl.slice(head.index + head[0].length);
    const next = /^###\s/m.exec(after);
    const rest = next ? after.slice(0, next.index) : after;
    const rn = /<!--\s*release-notes\s*-->\s*([\s\S]*?)\s*<!--\s*\/release-notes\s*-->/.exec(rest);
    if (rn) return { text: rn[1].replace(/<!--[\s\S]*?-->/g, '').trim(), block: true };
    const hm = new RegExp('###\\s*' + escapeRe(ver) + '\\s*（([^）]*)）').exec(cl);
    return { text: hm ? hm[1].replace(/^versionCode\s+\d+\s*·\s*/, '').trim() : '', block: false };
  };
  const problems = [];
  if (vers.length < 2) problems.push('CHANGELOG 里能认出来的版本节少于两个，这条检查没意义了');
  const v0 = vers[0];
  const v1 = vers[1];
  const n0 = v0 ? notesOf(v0) : null;
  const n1 = v1 ? notesOf(v1) : null;
  if (!n0 || !n0.text) problems.push('最新一节 v' + v0 + ' 抓不到任何说明（块和标题括号都是空的？）');
  if (!n1 || !n1.text) problems.push('上一节 v' + v1 + ' 抓不到任何说明');
  // ⚠️ 只有「本节没写块 + 上一节写了块 + 两者文本一模一样」才是越界。
  //    两节都没写块时会一起回退到标题括号，剥掉 versionCode 后只剩「测试版，未进 version.json」
  //    这一句，两节当然相同 —— 那不是越界，是四位数测试版的正常形态（0.5.8.1 / 0.5.8.2 都这样）。
  //    这一条是 0.5.8.2 轮补的：原来的 n0 === n1 会把「都没写块」判成越界，假红。
  if (n0 && n1 && n0.text === n1.text && !n0.block && n1.block) {
    problems.push('v' + v0 + ' 和 v' + v1 + ' 抓到同一份说明 —— v' + v0 + ' 自己没有块，脚本越界抓了 v' + v1 + ' 的');
  }
  if (problems.length) {
    console.log('   ✗ ' + problems.join('；'));
    process.exit(1);
  }
  const tag = n => (n.block ? '块' : '回退标题括号');
  console.log('   ✓ v' + v0 + ' → ' + tag(n0) + ' ' + n0.text.length + ' 字；v' + v1 + ' → ' + tag(n1) + ' ' + n1.text.length + ' 字（各自独立，没串到隔壁）');

  // ── 纯文本检查（T2，2026-12-12）──────────────────────────
  // 规矩原本只在 docs/发版清单.md:36-44 里写着，靠人记必然漏 —— 0.5.9.23 的草稿
  // 就漏了（写成了五段带空行的）。这一块会被原样塞进更新弹窗，而弹窗是 esc() 纯文本、
  // 没有 pre-wrap，于是：** 露出星号、行首 - 露出连字符、空行折叠成一个空格（几段连成一坨）。
  // 只查【最新一节】，不追溯历史：历史节改它不值当，也容易把块大小算乱。
  if (n0 && n0.block) {
    const head0 = new RegExp('###\\s*' + escapeRe(v0) + '\\s*（').exec(cl);
    const after0 = cl.slice(head0.index + head0[0].length);
    const next0 = /^###\s/m.exec(after0);
    const rest0 = next0 ? after0.slice(0, next0.index) : after0;
    const rn0 = /<!--\s*release-notes\s*-->([\s\S]*?)<!--\s*\/release-notes\s*-->/.exec(rest0);
    const raw0 = rn0 ? rn0[1] : '';
    const bad0 = [];
    if (/\*\*/.test(raw0)) bad0.push('出现 **（弹窗里露出星号）');
    if (/^\s*[-*]\s/m.test(raw0)) bad0.push('出现行首 - 或 *（弹窗里露出连字符）');
    if (/\n\s*\n/.test(raw0.trim())) bad0.push('块内有空行（HTML 折叠成空格，几段连成一坨）');
    if (bad0.length) {
      console.log('   ✗ 最新一节 v' + v0 + ' 的 release-notes：' + bad0.join('；'));
      process.exit(1);
    }
    console.log('   ✓ v' + v0 + ' 的 release-notes 是纯文本（无 ** / 无行首 - / 无空行）');
  }
}

console.log('');
console.log('== 6. 每套的汇总行都得能被判定正则认出来（认不出 = 白重试一次 + 计数漏掉）==');
// 起因（0.5.8.3）：e2e-viewmode 的 `===== ... 38 通过 / 1 失败 =====` 不在原来那三种
// 格式里。后果不是「少了个数字」—— 它的【真断言失败】被当成 puppeteer 崩溃、
// 白重试了一次（违反「断言失败绝不重试」），那 38 项也从总数里消失了。
// e2e-channel（54 项）、e2e-writer（31 项）一直在漏，只是它们一直绿，没人发现。
//
// 这里不跑套件：把每个 console.log 的字符串字面量按顺序拼起来，中间的表达式
// 一律当成数字 1，模拟出「它会打印的那一行」，再用同一组分正则对号。
// 格式爱怎么写怎么写，能对上号就行 —— 这比要求 173 套统一格式便宜得多。
// ⚠️ 三个已知边界（现在没有套件这么写；将来谁这么写，会【误报】成「汇总行对不上」）：
//   · 模板字符串：console.log(`通过 ${pass} / 失败 ${fail}`) —— 整段被当字面量，
//     ${pass} 原样留着，正则找不到数字；
//   · process.stdout.write(...) —— 不是 console.log，logExprs 根本抓不到；
//   · 汇总行里出现转义引号（'他说\'好\''）：/'[^']*'/ 会切错边界，
//     lits.shift() 按出现顺序塞回占位符的假设就不成立了。
//   真遇到这三条报错，先看它是不是没走 console.log，而不是去改正则。
const SUM_RE = [
  /pass=(\d+)\s+fail=(\d+)/,
  /通过\s+(\d+)\s*项[^0-9]*失败\s+(\d+)/,
  /通过\s+(\d+)\s*\/\s*失败\s+(\d+)/,
  /(\d+)\s*项?\s*通过\s*[\/／]\s*(\d+)\s*项?\s*失败/,
  /通过\s+(\d+)\s*项\s*[\/／]\s*失败\s+(\d+)\s*项?/,
];
// ⚠️ 上面这五条 @ 三处必须一起改（加第六种汇总格式 = 改三个地方，不是两个）：
//    ① 这个 SUM_RE —— 扫全仓库，找「有断言计数却认不出来的汇总行」
//    ② tools/run-regression.ps1:74 起那几行 —— 本地全量回归取项数
//    ③ .github/workflows/ci.yml 的 Get-SummaryFail —— CI 取失败数
//    三处的「主人」不一样：① 是静态校验（加格式时同步一下，否则第 6 项会误报），
//    ② 和 ③ 才是必须同时改的那一对 —— 它们各自独立取数。只改 ①② 忘了 ③，
//    CI 那边会把新格式当成「没有汇总行」，红的时候只报退出码、不说哪条断言。
//    连「什么算失败」也要一致：「退出码非 0 或 汇总 fail>0」。
function logExprs(src) {
  const out = []; const re = /console\.log\(/g; let m;
  while ((m = re.exec(src))) {
    let i = m.index + m[0].length, depth = 1;
    while (i < src.length && depth > 0) {
      const c = src[i];
      if (c === '(') depth++;
      else if (c === ')') depth--;
      else if (c === "'" || c === '"' || c === '`') {
        const q = c; i++;
        while (i < src.length && src[i] !== q) { if (src[i] === '\\') i++; i++; }
      }
      i++;
    }
    out.push(src.slice(m.index + m[0].length, i - 1));
  }
  return out;
}
function simOf(expr) {
  const lits = [];
  let s = expr.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, m => { lits.push(m.slice(1, -1)); return '\u0001'; });
  // 占位符以外：空白丢掉（表达式里的空格不进输出），其余（变量、运算符）一律当数字
  s = s.split('').map(c => (c === '\u0001' ? c : (/\s/.test(c) ? '' : '#'))).join('');
  s = s.replace(/\u0001/g, () => (lits.length ? lits.shift() : ''));
  return s.replace(/#+/g, '1').replace(/\s+/g, ' ').trim();
}
{
  const e2eDir = path.join(ROOT, 'e2e');
  const files = fs.readdirSync(e2eDir).filter(n => n.startsWith('e2e-') && n.endsWith('.mjs'));
  const missing = [];
  let counted = 0;
  for (const f of files) {
    const src = fs.readFileSync(path.join(e2eDir, f), 'utf8');
    // 实况型（没有 pass++ / fail++，只打印过程）：本来就不该有汇总行，跳过
    if (!/fail\+\+|pass\+\+/.test(src)) continue;
    counted++;
    if (!logExprs(src).map(simOf).some(s => SUM_RE.some(r => r.test(s)))) missing.push(f);
  }
  if (missing.length) {
    console.log('   ✗ 这些套件有断言计数，但汇总行对不上任何一条判定规则：');
    missing.forEach(f => console.log('     - ' + f));
    console.log('   后果：它们的通过数不进总数，而且失败会被当成崩溃、白重试一次。');
    console.log('   改法：照现有五种格式之一写汇总行，或者给上面五条正则 + 两个 PowerShell 实现同时加规则。');
    process.exit(1);
  }
  console.log('   ✓ ' + counted + ' 套（另有 ' + (files.length - counted) + ' 套实况型/工具文件不要求汇总）都能对上号');
}

console.log('');
console.log('== 7. 新写的 e2e 必须登记（进 CI 清单，或者进 e2e/ci-baseline.txt）==');
// 为什么要有这一项（v0.5.8.10 补）：
//   ci.yml 里那段注释本身就是一份病历 ——「e2e-v58fix 从 0.5.8.1 起就只在本地跑，
//   e2e-v59beat 是 0.5.8.2 新写的……e2e-v587merge 是 0.5.8.7 新写的」。
//   每个版本新写一套、忘了登记、过一阵子有人翻注释才发现，然后再漏一套。
//   0.5.8.9 的 e2e-outline、0.5.8.10 的 e2e-posecard 又各漏了一次 —— 正是这个模式。
//   所以不再靠「记得补两行」，改成让机器记：
//     e2e/e2e-*.mjs 的文件名集合  ==  ci.yml 的 $suites  ∪  e2e/ci-baseline.txt
//   两边都没有 → 红。想让它过只有两条路：加进 CI，或者进基线并写清为什么。
//   ⚠️ 基线是【欠账清单】，不是许可状。还账 = 从基线删掉、加进 $suites。
{
  const ciPath = path.join(ROOT, '.github', 'workflows', 'ci.yml');
  const ciSrc = fs.readFileSync(ciPath, 'utf8');
  // 只解析 $suites = @( ... ) 那一块：整文件扫会把注释里提到的套件名也算进来。
  const blockM = ciSrc.match(/\$suites\s*=\s*@\(([\s\S]*?)\n\s*\)/);
  if (!blockM) {
    console.log('   ✗ ci.yml 里找不到 $suites = @( ... ) 块，这一项没法校验');
    process.exit(1);
  }
  // ⚠️ 名字放宽到 [A-Za-z0-9_-]：只认小写+连字符的话，以后写个 e2e-v2_1
  //    提取不到，会误报"三处都缺"。误报是往红的方面错，但白折腾一轮。
  const suites = new Set([...blockM[1].matchAll(/'(e2e-[A-Za-z0-9_-]+)'/g)].map(m => m[1]));

  const basePath = path.join(ROOT, 'e2e', 'ci-baseline.txt');
  const baseSet = new Set();
  const noReason = [];      // 有名字但没写理由
  if (fs.existsSync(basePath)) {
    for (const raw of fs.readFileSync(basePath, 'utf8').split(/\r?\n/)) {
      const s = raw.trim();
      if (!s || s.startsWith('#')) continue;
      const hash = s.indexOf('#');
      const name = (hash < 0 ? s : s.slice(0, hash)).trim().split(/\s+/)[0];
      if (!name) continue;
      // ⚠️ 每行必须带理由。不卡这一下，baseline 就会变成后门：
      //    遇到红最省事的动作是往这里加一行裸文件名，校验照样通过。
      if (hash < 0 || !s.slice(hash + 1).trim()) { noReason.push(name); continue; }
      baseSet.add(name);
    }
  }

  const e2eDir = path.join(ROOT, 'e2e');
  const allFiles = fs.readdirSync(e2eDir)
    .filter(n => /^e2e-.*\.mjs$/.test(n))
    .map(n => n.replace(/\.mjs$/, ''))
    .sort();

  if (noReason.length) {
    console.log('   ✗ e2e/ci-baseline.txt 里这些行没写理由（行尾要带 # ...）：');
    noReason.forEach(f => console.log('     - ' + f));
    console.log('   为什么卡这个：不写理由，这个文件就成后门了 —— 遇到红加一行裸名字就能过。');
    process.exit(1);
  }

  const known = new Set([...suites, ...baseSet]);
  const unregistered = allFiles.filter(f => !known.has(f));
  const ghosts = [...known].filter(f => !allFiles.includes(f)).sort();

  if (unregistered.length) {
    console.log('   ✗ 这些 e2e 既不在 ci.yml 的 $suites，也不在 e2e/ci-baseline.txt：');
    unregistered.forEach(f => console.log('     - ' + f + '.mjs'));
    console.log('   后果：它只在本地全量里跑，CI 永远不知道它坏没坏。');
    console.log('   改法：① 加进 ci.yml 的 $suites（推荐 —— 实测一套十几秒，不是"多跑一轮全量"）；');
    console.log('         ② 或者写进 e2e/ci-baseline.txt，并注明为什么进不了 CI。');
    process.exit(1);
  }
  if (ghosts.length) {
    console.log('   ✗ 这些名字在清单/基线里，但 e2e/ 下没有对应的 .mjs（改名或删套件时忘了清）：');
    ghosts.forEach(f => console.log('     - ' + f + '.mjs'));
    process.exit(1);
  }
  console.log('   ✓ ' + allFiles.length + ' 套 = CI 清单 ' + suites.size + ' + 基线欠账 ' + baseSet.size +
    '（新写一套忘了登记，这一项会当场红）');
}

console.log('');
console.log('== 8. 上一次提交里三方版本号也一致（只改 CSS 的发布最容易漏 app.js 那一行）==');
// 为什么要有这一项（0.5.9.18 补）：
//   0.5.9.18 只改了 CSS。bump-version 顺手把 app.js 里的 WEB_VERSION_FALLBACK
//   从 17 改成 18 —— 但那次 git add 只列了 CSS 和三个版本文件，把 app.js 漏在外面。
//   打包是对着【工作区】打的，所以那个 APK 没问题；坏的是 git 历史：
//   别人 checkout 那个提交重新打包，版本兜底会退回 0.5.9.17，
//   而 build-apk 里「常量必须和 build.gradle 一致」那条断言读的也是工作区 —— 拦不住。
//   上面第 3 项读工作区（提交前用），这一项读 HEAD 的树（提交后核实），两者互补。
{
  const showFile = (p) => {
    // ⚠️ maxBuffer 必须放大：app.js 有 1.4 MB，execFileSync 默认只收 1 MB，
    //    超了会抛错 —— 于是这里读不到版本号，报出来的是"没有 git"，方向全错。
    try { return execFileSync('git', ['show', 'HEAD:' + p], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); }
    catch { return ''; }
  };
  const pkgSrc = showFile('package.json');
  const gradleSrc = showFile('android/app/build.gradle');
  const appSrc = showFile('www/js/app.js');
  const pkgV2 = pkgSrc ? (JSON.parse(pkgSrc).version || '') : '';
  const gradleV2 = (gradleSrc.match(/versionName\s+"([^"]+)"/) || [])[1] || '';
  const webV2 = (appSrc.match(/WEB_VERSION_FALLBACK\s*=\s*'([^']+)'/) || [])[1] || '';
  console.log('   HEAD 提交里：web=' + webV2 + '  android=' + gradleV2 + '  package=' + pkgV2);
  if (!pkgV2 || !gradleV2 || !webV2) {
    console.log('   ✗ HEAD 提交里读不到版本号（仓库没有 git？还没提交过？）');
    process.exit(1);
  }
  if (pkgV2 !== gradleV2 || gradleV2 !== webV2) {
    console.log('   ✗ HEAD 提交里三方对不上 —— 版本号改了，但漏提交了其中一个文件');
    console.log('     补一次提交把它加进来（别 amend 已经推出去的提交）');
    process.exit(1);
  }
  console.log('   ✓ HEAD 提交里三方一致');
}

console.log('');
console.log('== 9. CSS 的基础输入规则必须是排除式（不许再写 type 白名单）==');
// 为什么要有这一项（0.5.9.25 补）：
//   style.css 的基础输入规则一直写成 input[type=text],input[type=password] 的白名单，
//   number / url / search / 根本没写 type 的输入框全靠零散补丁撑着（.field.row / .clock-range）。
//   R31 §四 已经踩过一次（三个没写 type 的输入框是白的），当时选了「补 type=text」的局部修法；
//   0.5.9.25 用户又报 s-ctx-budget（type=number）白底 —— 同一个坑换个 type 又来一次。
//   所以这里卡死两件事：基础规则必须含 :not([type=checkbox]) 和 :not([type=radio])，
//   并且不许再退回 input[type=text] 那种白名单写法。
//   （0.5.9.29 起检查方式改了，见下面那段 —— 这两句是 0.5.9.25 当时写的，保留作历史。）
//   ⚠️ 必须用「那条规则自己的选择器」当锚点，而不是扫整个文件 ——
//      否则注释里提一句 input[type=text] 也会红（本文件自己就先撞上了）。
{
  const cssPath = path.join(ROOT, 'www/css/style.css');
  const css = fs.readFileSync(cssPath, 'utf8');
  // 先剥注释：注释里会引用旧写法，不剥就分不清「规则里写了」还是「注释里提到」
  const cssNoC = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
  // 基础规则 = 那条 width:100% + background:var(--bg2) + border:1px solid var(--line) 的
  const m = cssNoC.match(/([^{}\n][^{}]*)\{\s*width:100%;\s*background:var\(--bg2\);\s*border:1px solid var\(--line\);/);
  if (!m) {
    console.log('   ✗ style.css 里找不到那条基础输入规则（width:100% + background:var(--bg2)）');
    console.log('     要么它被改名 / 挪走，要么颜色换了 —— 这一项失去锚点，先修它');
    process.exit(1);
  }
  const sel = m[1].trim();
  // ⚠️ 0.5.9.29 更新（债）。这一项的【目的】没变：不许再退回 input[type=text] 那种白名单。
  //    但检查方式必须跟着改，原因写在这里（免得后来人以为是谁为了让红灯变绿而改的）：
  //    · 旧写法（0.5.9.25 起）：九层 `:not([type=…])`，特异性 (0,9,1)。
  //      —— 代价是全仓 11 条局部 input 规则全被压死（写 68px 算出来 100%），
  //         0.5.9.28 的 Q3 时间弹窗就是它咬的。
  //    · 新写法（0.5.9.29 起）：一层 `:not([type=radio])` → (0,1,1)。
  //      checkbox / range 靠它们自己的规则（同特异性 + 写在后面），
  //      radio 由基础规则的 `:not([type=radio])` 直接排除 —— **不需要**自己的规则
//            （0.5.9.24 也是这样，浏览器默认 13×13）；file 补一条。
//      所以「四种控件各有着落」= 一个排除式 + 三条自有规则（checkbox / range / file）。
  //    所以这里改成查两件事：① 基础规则不许是白名单、必须是不限 type 的排除式；
  //    ② checkbox / radio / range / file 四种，各自要么在排除列表里、要么有自己的规则。
  //    负向验证两条（都验过）：
//      ① 删掉 input[type=file] 那条规则 → 必须红（file 只能靠自己的规则）；
//      ② 把基础规则里的 :not([type=radio]) 去掉 → 必须红（radio 失去着落，退成白名单输入框）。
//    ⚠️ 删「radio 的补规则」**不会红** —— radio 本来就没有补规则，走的是排除式那支。
//       0.5.9.29 第一版注释写成「删 input[type=radio] 必须红」，那是错的（脑 17:52 指出）。
  if (/^input\[type=[^\]]+\]/.test(sel) || /input\[type=(text|password)[^\]]*\]/.test(sel)) {
    console.log('   ✗ 基础输入规则里又出现了 type 白名单写法：' + sel.replace(/\s+/g, ' ').slice(0, 80));
    console.log('     白名单的毛病是漏 type（number / url / search / 没写 type 的都会退回浏览器默认白底）');
    process.exit(1);
  }
  if (!/input:not\(/.test(sel)) {
    console.log('   ✗ 基础输入规则不是排除式（选择器里没有 input:not(…)）：' + sel.replace(/\s+/g, ' ').slice(0, 80));
    process.exit(1);
  }
  // 四种特殊控件各自有没有着落：在排除列表里，或者有自己的规则
  const owned = (tp) => sel.includes(':not([type=' + tp + '])') ||
                      new RegExp('input\\[type=' + tp + '\\]\\s*\\{').test(cssNoC);
  const lack = ['checkbox', 'radio', 'range', 'file'].filter(tp => !owned(tp));
  if (lack.length) {
    console.log('   ✗ 这些控件既没被排除、也没有自己的规则：' + lack.join(' '));
    console.log('     当前选择器：' + sel.replace(/\s+/g, ' '));
    console.log('     后果：它们会被套上 width:100% / padding:11px 13px，圆点被撑成方块、勾选框被撑成 46×70');
    process.exit(1);
  }
  const covered = ['checkbox', 'radio', 'range', 'file']
    .map(tp => tp + (sel.includes(':not([type=' + tp + '])') ? '(排除式)' : '(自己规则)')).join(' / ');
  console.log('   ✓ 基础输入规则是排除式，四种特殊控件各有着落：' + covered);
}

console.log('CI 静态检查通过');
