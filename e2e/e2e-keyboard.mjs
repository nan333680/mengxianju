// e2e-keyboard.mjs —— 键盘视口（0.5.9.30 / R50）
//
// 背景：键盘弹起时 Capacitor 的 SystemBars 给 DecorView 加底部 padding
//   （@capacitor/android SystemBars.java:202 / :222）→ WebView 变矮 → innerHeight 变小。
//   这台 Chrome 144 实测：innerH 792→492（-300）、--sab 40→0（自动，不用管）、
//   resize 每次开/关各 1 次（seq 只有 792 / 492 两个值，没有中间帧）。
//   布局本来就是对的（.view 跟着缩），坏的是 #chat-bg 也跟着缩 → cover 重算 → 壁纸跳。
//
// 0.5.9.30 的修法（两个文件）：
//   app.js  syncKeyboardViewport(): --keyboard = baseH - h（vv.height 带小数）、kb-open 类（>60）
//   style.css #chat-bg 的 inset-bottom 补回 var(--keyboard)
//   审美：kb-open 时 .input-meta / .back-bottom 隐藏；inputMaxPx() → min(80, 原值)；本来在底部就 scrollBottom()
//
// 0.5.9.31（修过渡抽搐）：0.5.9.30 的 #chat-bg 逐帧吃 --keyboard，而 --keyboard 比 layout 晚一帧
//   → 键盘动画期间每帧都差一截 → 0.2s 抽搐。改成固定高度：
//   app.js  _kbBaseH 变时写 --view-h（toFixed(1)，变了才写）
//   style.css #chat-bg{ inset:0 0 auto 0; height:var(--view-h, 100%) }（不再吃 --keyboard）
//
// ⚠️ headless 不会弹真键盘 —— 这里模拟的是【等价条件】：page.setViewport 改高度 →
//    真的触发 window resize → syncKeyboardViewport 跑。钉的是「代码对这一条件的反应」，
//    真机那一步（键盘 → DecorView padding → innerHeight 变）由 18:59 的截图实测确认。
import puppeteer from 'puppeteer-core';
import { readCode } from './e2e-src.mjs';
import http from 'http'; import fs from 'fs'; import path from 'path';
const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = `${R}/www`;
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8' };
const server = http.createServer((req,res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  const f = path.join(WWW, p);
  if (!fs.existsSync(f)) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
});
await new Promise(r => server.listen(0,'127.0.0.1',r));
const port = server.address().port;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox','--disable-gpu'] });
const page = await browser.newPage();
// CI 的 runner 是 en-US（界面语言默认「跟随系统」）→ 钉成中文，照 e2e-menu.mjs 那份写
await page.evaluateOnNewDocument(() => {
  Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true });
  Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh'], configurable: true });
});
const errs = []; page.on('pageerror', e => errs.push(e.message));
let pass = 0, fail = 0;
const t = (n, ok, ex = '') => { if (ok) { pass++; console.log('  OK   ' + n); } else { fail++; console.log('  FAIL ' + n + (ex ? '  -> ' + ex : '')); } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

console.log('=== 1. 源码：几处改动都在 ===');
const css = readCode(`${WWW}/css/style.css`);
const js = readCode(`${WWW}/js/app.js`);
const bgRule = (css.match(/#chat-bg\{[^}]*\}/) || [''])[0];
t('#chat-bg 的 height 是 var(--view-h, 100%)', /height:\s*var\(--view-h,\s*100%\)/.test(bgRule), bgRule.slice(0,140));
t('#chat-bg 的 inset 不再吃 --keyboard（0.5.9.31）', !/--keyboard/.test(bgRule), bgRule);
t('app.js 写 --view-h（在 _kbBaseH 更新之后）', js.includes("setProperty('--view-h'") && js.indexOf("setProperty('--view-h'") > js.indexOf('else if (h > _kbBaseH) _kbBaseH = h'));
t('--view-h 只在变了才写（_kbViewH 缓存）', /_kbViewH/.test(js));
t('kb-open 时 .input-meta 隐藏', /html\.kb-open\s+\.input-meta\{[^}]*display:none/.test(css));
t('kb-open 时 .back-bottom 隐藏', /html\.kb-open\s+\.back-bottom\{[^}]*display:none/.test(css));
t('app.js 有 syncKeyboardViewport / bindKeyboardViewport', /function syncKeyboardViewport/.test(js) && /function bindKeyboardViewport/.test(js));
t('init 里调了 bindKeyboardViewport()', /bindKeyboardViewport\(\);/.test(js));
t('--keyboard 写在 documentElement 上', /setProperty\('--keyboard'/.test(js));
t('阈值 60 只管 kb-open（--keyboard 本身没有阈值）', /const open = kb > 60/.test(js));
t('inputMaxPx 在 kb-open 时压到 min(80, 原值)', js.includes("classList.contains('kb-open')) return Math.min(max, 80)"));
t('旋转 / 分屏：宽度变了重记基准', /w !== _kbBaseW\)\s*\{ _kbBaseW = w; _kbBaseH = h/.test(js));
t('高度变大（键盘收起）才更新基准', /else if \(h > _kbBaseH\) _kbBaseH = h/.test(js));
t('kb-open 时调 syncInput() （重算输入框上限）', /try \{ syncInput\(\); \}/.test(js));
const syncFn = js.slice(js.indexOf('function syncKeyboardViewport'), js.indexOf('function bindKeyboardViewport'));
t('resize 那条路改成 pinBottomNow（同帧），不再调 scrollBottom()', syncFn.includes('if (open && _autoFollow) pinBottomNow();') && !syncFn.includes('scrollBottom()'));
t('pinBottomNow 同步写 scrollTop（_progAt + scrollTop = scrollHeight）', /function pinBottomNow\(\) \{[\s\S]*?_progAt = performance\.now\(\);[\s\S]*?box\.scrollTop = box\.scrollHeight/.test(js));
t('flip 帧：先 toggle + syncInput 再 pin', syncFn.indexOf("root.classList.toggle('kb-open'") < syncFn.indexOf('pinBottomNow()') && syncFn.indexOf('try { syncInput(); } catch') < syncFn.indexOf('if (open && _autoFollow) pinBottomNow();'));
t('scrollBottom() 本体没动（还是 rAF）', /function scrollBottom\(\) \{[\s\S]*?requestAnimationFrame/.test(js));

await page.setViewport({ width: 400, height: 800, deviceScaleFactor: 1 });
await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'load' });
await sleep(900);
const snap = () => page.evaluate(() => {
  const de = document.documentElement;
  const bg = document.getElementById('chat-bg');
  const input = document.getElementById('input');
  return {
    kb: getComputedStyle(de).getPropertyValue('--keyboard').trim(),
    viewH: getComputedStyle(de).getPropertyValue('--view-h').trim(),
    open: de.classList.contains('kb-open'),
    innerH: innerHeight,
    vvH: window.visualViewport ? window.visualViewport.height : null,
    bgH: bg ? bg.offsetHeight : null,
    bgHeight: bg ? getComputedStyle(bg).height : null,
    bgBottom: bg ? getComputedStyle(bg).bottom : null,
    meta: getComputedStyle(document.getElementById('input-meta')).display,
    back: getComputedStyle(document.getElementById('btn-back-bottom')).display,
    inputMax: getComputedStyle(input).maxHeight,
  };
});
// 把这两个原本带 hidden 的元素摊开，才量得出「kb-open 把它们藏了」
// ⚠️ syncInput() 会在每次切换时重新把 hidden 加回去（空框没有字数/没有挂命令）——
//    所以每次 setViewport 之后都要再摘一次 hidden，才量得到 CSS 那条规则。
const unHide = () => page.evaluate(() => {
  document.getElementById('input-meta').classList.remove('hidden');
  document.getElementById('btn-back-bottom').classList.remove('hidden');
});
await unHide();
const base = await snap();
console.log('');
console.log('=== 2. 起点（等效键盘收起）===');
t('起始 --keyboard 是 0px', parseFloat(base.kb) === 0, base.kb);
t('起始 --view-h = 800.0px', base.viewH === '800.0px', base.viewH);
t('起始没有 kb-open', base.open === false);
t('起始 .input-meta 看得见', base.meta !== 'none', base.meta);
t('起始 .back-bottom 看得见', base.back !== 'none', base.back);
t('起始 input max-height 是 120px（默认 3 行）', base.inputMax === '120px', base.inputMax);

// ---- 3. 模拟键盘弹起：高度 800 → 500（= 实测那台的 -300）----
await page.setViewport({ width: 400, height: 500, deviceScaleFactor: 1 });
await sleep(250);
await unHide();
const down = await snap();
console.log('');
console.log('=== 3. 高度 800 → 500（等效键盘弹起 -300）===');
t('innerHeight 真的变了（-300）', down.innerH === 500, String(down.innerH));
t('--keyboard = 300px', parseFloat(down.kb) === 300, down.kb);
t('kb-open 加上', down.open === true);
t('#chat-bg 的 height 固定 800（不再跟着缩）', down.bgH === base.bgH, `base=${base.bgH} down=${down.bgH}`);
t('--view-h 在键盘弹起时不变（还是 800.0px）', down.viewH === '800.0px', down.viewH);
t('#chat-bg 的 computed height 是 800px（不再是 inset-bottom 补出来的）', down.bgHeight === '800px', down.bgHeight);
t('kb-open 时 .input-meta 隐藏', down.meta === 'none', down.meta);
t('kb-open 时 .back-bottom 隐藏', down.back === 'none', down.back);
t('kb-open 时 input max-height 压到 80px', down.inputMax === '80px', down.inputMax);

console.log('');
console.log('=== 4. 阈值：<=60 不算 kb-open，--keyboard 照样写 ===');
await page.setViewport({ width: 400, height: 750, deviceScaleFactor: 1 });
await sleep(250);
await unHide();
const th50 = await snap();
t('50px 收缩：--keyboard 照写 50px', parseFloat(th50.kb) === 50, th50.kb);
t('50px 收缩：--view-h 也还是 800.0px', th50.viewH === '800.0px', th50.viewH);
t('50px 收缩：不到 60 → 没有 kb-open', th50.open === false);
t('50px 收缩：.input-meta 没藏', th50.meta !== 'none', th50.meta);
t('50px 收缩：input max-height 没压', th50.inputMax === '120px', th50.inputMax);
await page.setViewport({ width: 400, height: 739, deviceScaleFactor: 1 });
await sleep(250);
await unHide();
const th61 = await snap();
t('61px 收缩：--keyboard 61px 且 kb-open 加上', parseFloat(th61.kb) === 61 && th61.open === true, th61.kb + ' / ' + th61.open);

console.log('');
console.log('=== 5. 收起：全部复原 ===');
await page.setViewport({ width: 400, height: 800, deviceScaleFactor: 1 });
await sleep(250);
await unHide();
const up = await snap();
t('收起后 --keyboard 回到 0px', parseFloat(up.kb) === 0, up.kb);
t('收起后 kb-open 摘掉', up.open === false);
t('收起后 #chat-bg 回到 800', up.bgH === base.bgH, String(up.bgH));
t('收起后 .input-meta 回来', up.meta !== 'none', up.meta);
t('收起后 .back-bottom 回来', up.back !== 'none', up.back);
t('收起后 input max-height 回到 120px', up.inputMax === '120px', up.inputMax);

console.log('');
console.log('=== 6. 旋转 / 分屏：宽度变了要重记基准（不然横屏会算成巨大假键盘）===');
await page.setViewport({ width: 800, height: 400, deviceScaleFactor: 1 });
await sleep(250);
const rot = await snap();
t('转横屏（宽变了）→ 基准重记，--keyboard 归 0', parseFloat(rot.kb) === 0, rot.kb);
t('转横屏后没有 kb-open', rot.open === false);
t('转横屏后 --view-h 重记成 400.0px', rot.viewH === '400.0px', rot.viewH);
await page.setViewport({ width: 800, height: 300, deviceScaleFactor: 1 });
await sleep(250);
const rotKb = await snap();
t('横屏下再缩 100 → --keyboard 100px', parseFloat(rotKb.kb) === 100, rotKb.kb);
t('横屏下再缩 100 → kb-open 加上', rotKb.open === true);
t('横屏再缩 100 → --view-h 仍是 400.0px', rotKb.viewH === '400.0px', rotKb.viewH);
await page.setViewport({ width: 800, height: 400, deviceScaleFactor: 1 });
await sleep(250);
const rotBack = await snap();
t('横屏收起 → 0px', parseFloat(rotBack.kb) === 0, rotBack.kb);
t('横屏收起 → --view-h 仍是 400.0px', rotBack.viewH === '400.0px', rotBack.viewH);
await page.setViewport({ width: 400, height: 800, deviceScaleFactor: 1 });
await sleep(250);
const rotBack2 = await snap();
t('转回竖屏 → --view-h 回到 800.0px', rotBack2.viewH === '800.0px', rotBack2.viewH);

console.log('');
console.log('=== 7. 在最底下：键盘逐帧缩小时每帧贴底（0.5.9.32）===');
// 造一屏能滚的消息 → 滚到底（_autoFollow 变 true）
await page.evaluate(() => {
  const box = document.getElementById('messages');
  for (let i = 0; i < 40; i++) { const d = document.createElement('div'); d.textContent = '第' + i + '条 ' + '字'.repeat(80); box.appendChild(d); }
  box.scrollTop = box.scrollHeight;
});
await sleep(150);
const gapOf = () => page.evaluate(() => { const b = document.getElementById('messages'); return b.scrollHeight - b.scrollTop - b.clientHeight; });
const gap0 = await gapOf();
t('造完内容滚到最底（gap < 40）', gap0 < 40, String(gap0));
// 模拟键盘动画：逐帧缩（800 → 770 → 740 → … → 500）
for (let hh = 770; hh >= 500; hh -= 30) {
  await page.setViewport({ width: 400, height: hh, deviceScaleFactor: 1 });
  await sleep(60);
}
const gap1 = await gapOf();
t('逐帧缩到 500 后仍在最底（gap < 40）', gap1 < 40, String(gap1));
const afterSteps = await snap();
t('逐帧缩到 500 后 kb-open 已开、--keyboard 300px', afterSteps.open === true && parseFloat(afterSteps.kb) === 300, afterSteps.kb + ' / ' + afterSteps.open);

console.log('');
console.log('=== 8. 同帧贴底：innerHeight 变小的第一帧 gap 就应是 0（0.5.9.33）===');
// ⚠️ 「后注册的 resize listener」量不了这条：实测它读到的都是 0（分不出 rAF / 同步）。
//    用 rAF 循环逐帧采样 → 看 innerHeight 变了的那一帧 gap 是多少（rAF 版是 300）。
// ⚠️ 必须在【重新载入后的干净状态】量：走完第 7 节那串视口变化之后，rAF 版也量不到 300 那帧了（原因未明）。
await page.setViewport({ width: 400, height: 800, deviceScaleFactor: 1 });
await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'load' });
await sleep(900);
await page.evaluate(() => { const box = document.getElementById('messages'); for (let i = 0; i < 40; i++) { const d = document.createElement('div'); d.textContent = '第' + i + '条 ' + '字'.repeat(80); box.appendChild(d); } box.scrollTop = box.scrollHeight; });
await sleep(200);
await page.evaluate(() => {
  window.__frames = [];
  const tick = () => {
    const b = document.getElementById('messages');
    window.__frames.push({ h: innerHeight, gap: Math.round(b.scrollHeight - b.scrollTop - b.clientHeight) });
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
await sleep(200);
const n0 = await page.evaluate(() => window.__frames.length);
await page.setViewport({ width: 400, height: 500, deviceScaleFactor: 1 });
await sleep(250);
const f1 = await page.evaluate((n) => window.__frames.slice(n), n0);
const first500 = f1.find(f => f.h === 500);
t('flip 帧：innerHeight 到 500 的第一帧 gap 就是 0', !!first500 && first500.gap < 40, JSON.stringify(first500));
// ⚠️ 试过再加一条「非 flip 的 open 帧（500→470）」同帧 gap —— 负向时它照样绿（rAF 旧版下那一步也及时了），
//    不是门 → 撤掉，别留假绿。非 flip 帧的同步靠源码断言（pinBottomNow 在 flipped 块之外，每个 open 帧都调）。

console.log('');
if (errs.length) { fail++; console.log('  FAIL 页面报错: ' + errs.slice(0,3).join(' | ')); }
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
await browser.close();
server.close();
process.exit(fail ? 1 : 0);