// e2e-inputspec.mjs —— 输入框默认规则的特异性（0.5.9.29 / 债）
//
// 背景：0.5.9.25（d2155f7 / R47 项 1）把全局输入框规则改成九层 :not() 排除式，
//   特异性 (0,9,1) —— 全仓 11 条局部 input 规则谁也压不过，于是【全部静默失效】：
//   写了 width:68px 算出来还是 100%，不报错、不警告，界面上看着又像「本来就这样」。
//   0.5.9.28 的 Q3（时间弹窗）就是它咬的第一口。
//
// 0.5.9.29 的修法：九层 :not() 降到一层 `:not([type=radio])` → (0,1,1)，
//   11 条局部规则靠「同特异性 + 写在其后」重新赢回来；被删掉的八层排除各自用规则补。
//   没走 :where()：那个要 Chrome 88，minSdk 24 的系统 WebView 不能保证。
//
// ⚠️ 这套钉的是「规则里写的值」而不是像素高度 —— 高度受字号/行高影响，
//    而这些值是 CSS 里一行一行写的，改坏了立刻红。
// ⚠️ 构造 DOM 而不是打开真实界面：11 处分布在设置页 / 世界书 / 群聊 / 剧情卡 / 只读层，
//    一个个点进去要几分钟；而这些断言只依赖【选择器匹配】，构造最小结构即可。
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
// CI 的 runner 是 en-US，界面语言默认「跟随系统」→ 钉成中文（R59）。
await page.evaluateOnNewDocument(() => {
  Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true });
  Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh'], configurable: true });
});
const errs = []; page.on('pageerror', e => errs.push(e.message));
await page.setViewport({ width: 400, height: 800, deviceScaleFactor: 1 });
let pass = 0, fail = 0;
const t = (n, ok, ex = '') => { if (ok) { pass++; console.log('  OK   ' + n); } else { fail++; console.log('  FAIL ' + n + (ex ? '  -> ' + ex : '')); } };

// ---- 1. 源码层：根因还压不压得住 ----
console.log('=== 1. 源码：默认规则只剩一层 :not，Q3 三处不再靠 !important ===');
const css = readCode(`${WWW}/css/style.css`);
// 取 `textarea,select{` 的上一行 —— 那就是默认规则的选择器行。
const _lines = css.split('\n');
const _i = _lines.findIndex(l => l.trim() === 'textarea,select{');
const baseRule = _i > 0 ? _lines[_i - 1].trim() : '';
t('默认规则的选择器里只有一层 :not', (baseRule.match(/:not\(/g) || []).length === 1, baseRule.slice(0, 80));
t('默认规则的首项是 input:not([type=radio]),', baseRule === 'input:not([type=radio]),', baseRule);
const q3 = css.match(/\.day-input input\.yr\{[^}]*\}/)?.[0] || '';
const q3b = css.match(/\.day-input input\{[^}]*\}/)?.[0] || '';
const q3c = css.match(/\.clock-time input\{[^}]*\}/)?.[0] || '';
t('Q3 三处都不带 !important（加了就是新的债）',
  q3 && q3b && q3c && !/!important/.test(q3 + q3b + q3c),
  [q3, q3b, q3c].map(s => (/!important/.test(s) ? '有' : '无')).join('/'));
// radio 不需要自己的规则：基础规则里 `:not([type=radio])` 已经把它排除了（0.5.9.24 也是这样，
// 浏览器默认 13×13）。所以这里断的是「排除式还在」，不是「有没有补规则」。
t('radio 在排除式里（不需要自己的规则）', /input:not\(\[type=radio\]\)/.test(css));
t('file 有补规则', /input\[type=file\]\{/.test(css));
// b 类（0.6.0.1 · R60 §7.1.3）：旧断言说「checkbox 显式清了 padding/border/background」——
//    那是 0.5.9.29 为防 11px 13px 内距把 24px 勾选框撑成 46×70 写的。0.6.0.1 起
//    checkbox 主题化自绘：appearance:none + 用主题变量的底色/边框（不再是 border:none /
//    background:none —— 不然白底又回来了）；padding:0 仍要留着（否则尺寸又会被撑大）。
t('checkbox 自绘（appearance:none + 主题变量底/边），padding:0 仍留着', (() => { const m = css.match(/input\[type=checkbox\]\{[^}]*\}/)?.[0] || ''; return /appearance:\s*none/.test(m) && /background:\s*var\(--bg3\)/.test(m) && /border:[^;]*var\(--line\)/.test(m) && /padding:\s*0/.test(m); })());
t('checkbox 选中底=var(--pri)、勾=var(--btn-fg)（CSS 源码）', /input\[type=checkbox\]:checked\{[^}]*background:\s*var\(--pri\)/.test(css) && /input\[type=checkbox\]:checked::after\{[^}]*border:solid var\(--btn-fg\)/.test(css));
t('checkbox 没有写死 #fff / #000', (() => { const i = css.indexOf('input[type=checkbox]'); const seg = css.slice(i, i + 1800); return i >= 0 && !/#fff|#000/i.test(seg); })());

// ---- 2. 计算样式：11 条局部规则逐条钉 ----
await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'load' });
await new Promise(r => setTimeout(r, 800));
const CASES = [
  ['search-box',      '<div class="modal-box search-box"><input type="search"></div>'],
  ['key-box',         '<div class="key-box"><input type="text"></div>'],
  ['field.row num',   '<div class="field row"><span>x</span><input type="number"></div>'],
  ['clock-range num', '<div class="clock-range"><span>早上</span><input type="number"><i>—</i><input type="number"></div>'],
  ['gp-row',          '<div class="gp-item"><div class="gp-row"><input type="text"></div></div>'],
  ['g-head-txt',      '<div class="g-head-txt"><input type="text"></div>'],
  ['arc-field',       '<label class="arc-field"><span>x</span><input type="text"></label>'],
  ['arc-beat-head',   '<div class="arc-beat-head"><input></div>'],
  ['arc-beat-row',    '<div class="arc-beat-row"><label>x</label><input></div>'],
  ['arc-aga-row',     '<div class="arc-aga-row"><input></div>'],
  ['rv-say',          '<div class="rv-say"><input><button>说</button></div>'],
  ['checkbox',        '<input type="checkbox">'],
  ['radio',           '<input type="radio">'],
  ['range',           '<input type="range">'],
  ['file',            '<input type="file">'],
  ['plain',           '<input type="text">'],
];
const m = await page.evaluate((cases) => {
  const stage = document.createElement('div');
  stage.style.cssText = 'position:fixed;left:0;top:0;width:320px;visibility:hidden;';
  document.body.appendChild(stage);
  const out = {};
  for (const [name, html] of cases) {
    stage.innerHTML = html;
    const el = stage.querySelector('input');
    const cs = getComputedStyle(el);
    const b = el.getBoundingClientRect();
    out[name] = { w: Math.round(b.width), h: Math.round(b.height), cssW: cs.width, pad: cs.padding, fs: cs.fontSize, rad: cs.borderRadius, bw: cs.borderTopWidth, bg: cs.backgroundColor };
  }
  stage.remove();
  return out;
}, CASES);
console.log('');
console.log('=== 2. 11 条局部规则的写值全部生效 ===');
t('.search-box input 内距 10px 12px',      m['search-box'].pad === '10px 12px', m['search-box'].pad);
t('.key-box input 内距 4px 2px',           m['key-box'].pad === '4px 2px', m['key-box'].pad);
t('.key-box input 无边框（本来是无框行内框）', m['key-box'].bw === '0px', m['key-box'].bw);
t('.key-box input 背景透明',               m['key-box'].bg === 'rgba(0, 0, 0, 0)', m['key-box'].bg);
t('.field.row input[number] 宽 78px',      m['field.row num'].cssW === '78px', m['field.row num'].cssW);
t('.clock-range input[number] 宽 62px',    m['clock-range num'].cssW === '62px', m['clock-range num'].cssW);
t('.gp-row input 内距 7px 9px',            m['gp-row'].pad === '7px 9px', m['gp-row'].pad);
t('.g-head-txt input 字号 17px（群名）',    m['g-head-txt'].fs === '17px', m['g-head-txt'].fs);
t('.arc-field input 内距 9px 11px',        m['arc-field'].pad === '9px 11px', m['arc-field'].pad);
t('.arc-beat-head input 内距 6px 9px',     m['arc-beat-head'].pad === '6px 9px', m['arc-beat-head'].pad);
t('.arc-beat-row > input 内距 6px 9px',    m['arc-beat-row'].pad === '6px 9px', m['arc-beat-row'].pad);
t('.arc-aga-row > input 内距 6px 9px',     m['arc-aga-row'].pad === '6px 9px', m['arc-aga-row'].pad);
t('.rv-say input 内距 9px 12px',           m['rv-say'].pad === '9px 12px', m['rv-say'].pad);

console.log('');
console.log('=== 3. 特殊控件没被默认规则撑坏 ===');
t('checkbox 仍是 24×24', m['checkbox'].w === 24 && m['checkbox'].h === 24, m['checkbox'].w + 'x' + m['checkbox'].h);
t('checkbox 内距 0（不然 24 会变 46 高）', m['checkbox'].pad === '0px', m['checkbox'].pad);
t('radio 被默认规则排除（13×13 且内距 0）', m['radio'].w === 13 && m['radio'].h === 13 && m['radio'].pad === '0px', m['radio'].w + 'x' + m['radio'].h + ' pad=' + m['radio'].pad);
// radio 靠【排除式】就够了（基础规则 :not([type=radio])），不需要自己的规则 ——
// 0.5.9.24 也是这样。所以这条的负向验证是「去掉 :not([type=radio])」，不是「删一条 radio 规则」。
t('file 有自己的规则（没被撑满）', m['file'].pad === '0px' && m['file'].w !== 320, m['file'].w + 'x' + m['file'].h + ' pad=' + m['file'].pad);
t('range 高度 4px', m['range'].pad === '0px' && m['range'].h === 4, m['range'].pad + ' / h=' + m['range'].h);
t('普通 input 仍走默认（100% 宽 / 11px 13px）',
  m['plain'].cssW === '320px' && m['plain'].pad === '11px 13px',
  m['plain'].cssW + ' / ' + m['plain'].pad);

console.log('');
console.log('=== 4. checkbox 主题化（0.6.0.1 / R60 §7.1.3）===');
{
  const cbBefore = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  const cbTheme = await page.evaluate(() => {
    const stage = document.createElement('div');
    stage.style.cssText = 'position:fixed;left:0;top:0;width:320px;visibility:hidden;';
    document.body.appendChild(stage);
    const probe = document.createElement('span');
    probe.style.background = 'var(--bg3)';
    const probePri = document.createElement('span');
    probePri.style.background = 'var(--pri)';
    stage.appendChild(probe); stage.appendChild(probePri);
    stage.insertAdjacentHTML('beforeend', '<input type="checkbox" id="__cb"><label class="look-switch"><input type="checkbox" id="__cb2"></label>');
    const el = stage.querySelector('#__cb');
    const el2 = stage.querySelector('#__cb2');
    el.style.transition = 'none';   // 量状态切换后的目标色；有 .12s transition 时当场读会读到起始色
    const out = {};
    out.uncheckedBg = getComputedStyle(el).backgroundColor;
    out.bg3 = getComputedStyle(probe).backgroundColor;
    el.checked = true;
    out.checkedBg = getComputedStyle(el).backgroundColor;
    out.pri = getComputedStyle(probePri).backgroundColor;
    out.w = getComputedStyle(el).width; out.h = getComputedStyle(el).height;
    out.lookW = getComputedStyle(el2).width; out.lookH = getComputedStyle(el2).height;
    out.appearance = getComputedStyle(el).appearance;
    document.documentElement.setAttribute('data-theme', 'light');
    el.checked = false;
    out.lightBg = getComputedStyle(el).backgroundColor;
    out.lightBg3 = getComputedStyle(probe).backgroundColor;
    stage.remove();
    return out;
  });
  await page.evaluate((v) => { if (v) document.documentElement.setAttribute('data-theme', v); else document.documentElement.removeAttribute('data-theme'); }, cbBefore);
  t('checkbox 未选中的底色 = var(--bg3)，不是纯白', cbTheme.uncheckedBg === cbTheme.bg3 && cbTheme.uncheckedBg !== 'rgb(255, 255, 255)', cbTheme);
  t('checkbox 选中底色 = var(--pri)', cbTheme.checkedBg === cbTheme.pri, cbTheme);
  t('checkbox 自绘（appearance:none）', cbTheme.appearance === 'none', cbTheme.appearance);
  t('checkbox 24×24、look-switch 18×18', cbTheme.w === '24px' && cbTheme.h === '24px' && cbTheme.lookW === '18px' && cbTheme.lookH === '18px', cbTheme);
  t('浅色主题的未选中底也跟着变(--bg3)', cbTheme.lightBg === cbTheme.lightBg3 && cbTheme.lightBg !== cbTheme.bg3, cbTheme);
}

console.log('');
if (errs.length) { fail++; console.log('  FAIL 页面报错: ' + errs.slice(0,3).join(' | ')); }
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
await browser.close();
server.close();
process.exit(fail ? 1 : 0);
