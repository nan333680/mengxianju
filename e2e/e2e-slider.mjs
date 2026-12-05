import puppeteer from 'puppeteer-core';
import http from 'http';
import fs from 'fs';
import path from 'path';

// 三个背景滑杆的手柄位置回写（app.js applyChatBg / 设置页初始化）。
//
// 为什么值得一套 e2e：applyChatBg 原来只把数字写进旁边的 <b>，从来没写过
// <input type=range> 的 .value。于是拖到 60、关掉 App、重开 —— 数字显示 60、
// CSS 变量也是 0.6，但手柄还停在 index.html 写死的 50 上，手一碰就跳回去。
// 数字那条路一直是对的，所以只验数字的套件（e2e-appearance 验识图）
// 抓不到这个 bug。判据必须是【手柄的 .value】。
//
// 判据：拖到非默认值 → 重开（reload）→ 进设置页，手柄必须停在上次拖到的地方，
// 不是 index.html 里写死的 50 / 0 / 100。

const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = R + '/www';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.png':'image/png' };
const server = http.createServer((req,res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(WWW, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
  res.end(fs.readFileSync(f));
});
await new Promise(r => server.listen(0,'127.0.0.1',r));
const port = server.address().port;

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
// CI runner 是 en-US，不钉语言的话界面会切到英文。这套本身只读 .value 和数字，
// 但钉住是规矩（tools/ci-precheck.mjs:108 那条 lint 也要求）：以后谁往这儿加一条
// 读中文文案的断言，不必再去查为什么本地绿、CI 红。
await page.evaluateOnNewDocument(() => { Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true }); });
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = [];
page.on('pageerror', e => errs.push(e.message));

let pass = 0, fail = 0;
const t = (n, ok, ex) => { if (ok) { pass++; console.log('  OK   ' + n + (ex?'  ['+ex+']':'')); } else { fail++; console.log('  FAIL ' + n + (ex?'  ['+ex+']':'')); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const openSettings = async () => {
  await page.click('#btn-settings'); await sleep(400);
  await page.click('#drawer-menu [data-wb-drawer="settings"]'); await sleep(700);
};
// 三个滑杆的「手柄位置」和「旁边那个数字」
const snap = () => page.evaluate(() => {
  const g = (id) => { const el = document.getElementById(id); return el ? el.value : null; };
  const b = (id) => { const el = document.getElementById(id); return el ? (el.textContent || '').trim() : null; };
  return {
    sliderDim: g('s-bgdim'), sliderBlur: g('s-bgblur'), sliderAlpha: g('s-bubblealpha'),
    numDim: b('v-bgdim'), numBlur: b('v-bgblur'), numAlpha: b('v-bubblealpha'),
  };
});
// 走真实路径：改 value + 触发 input（就是手指拖动做的事）
const dragTo = async (id, v) => {
  await page.evaluate((id, v) => {
    const el = document.getElementById(id);
    el.value = String(v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, id, v);
  await sleep(250);
};
// 只走「重开 + 进设置」这一条路，别去直接改 kv —— 见下面第 4 节的说明。
const reopen = async () => {
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('#btn-settings');
  await openSettings();
};

await page.goto('http://127.0.0.1:' + port + '/index.html', { waitUntil: 'networkidle0' });
await page.waitForSelector('#btn-settings');
await reopen();

// ===== 1 拖到非默认值 =====
console.log('\n--- 拖到非默认值 ---');
await dragTo('s-bgdim', 60);
await dragTo('s-bgblur', 12);
await dragTo('s-bubblealpha', 35);
const a = await snap();
t('1 拖动后手柄在 60', a.sliderDim === '60', a.sliderDim);
t('1 拖动后手柄在 12', a.sliderBlur === '12', a.sliderBlur);
t('1 拖动后手柄在 35', a.sliderAlpha === '35', a.sliderAlpha);

// ===== 2 重开 App（reload）后 =====
console.log('\n--- 重开后再进设置 ---');
await reopen();
const b = await snap();
t('2 重开后手柄仍在 60（不是 html 的 50）', b.sliderDim === '60', b.sliderDim);
t('2 重开后手柄仍在 12（不是 html 的 0）', b.sliderBlur === '12', b.sliderBlur);
t('2 重开后手柄仍在 35（不是 html 的 100）', b.sliderAlpha === '35', b.sliderAlpha);
t('2 数字也一致（60）', b.numDim === '60', b.numDim);
t('2 数字也一致（12）', b.numBlur === '12', b.numBlur);
t('2 数字也一致（35）', b.numAlpha === '35', b.numAlpha);

// ===== 3 手柄一动不会跳回 =====
console.log('\n--- 再拖一下，确认不会跳回初始值 ---');
await dragTo('s-bgdim', 70);
const c = await snap();
t('3 拖到 70 后停在 70', c.sliderDim === '70', c.sliderDim);
await reopen();
const d = await snap();
t('3 再重开仍停在 70', d.sliderDim === '70', d.sliderDim);

// ===== 4 默认值没被写坏 =====
// ⚠️ 别为了造数据去直接改 kv：saveSettings 存的是【整个】settings 对象（kv 键 'settings'），
//    不是 bgDim/bgBlur/bubbleAlpha 三个散键。第一版测试就是踩了这个 ——
//    写了三个没人读的键，重开后自然还是上次的值，看起来像「默认值坏了」，其实是我测错了。
//    所以这里只能走真实界面把它拖回默认值。
console.log('\n--- 默认值路径 ---');
await dragTo('s-bgdim', 50);
await dragTo('s-bgblur', 0);
await dragTo('s-bubblealpha', 100);
await reopen();
const e = await snap();
t('4 默认值 50/0/100 照旧', e.sliderDim === '50' && e.sliderBlur === '0' && e.sliderAlpha === '100', [e.sliderDim, e.sliderBlur, e.sliderAlpha].join('/'));

t('无 JS 错误', errs.length === 0, errs.slice(0, 3).join(' | '));

console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
await browser.close(); server.close();
process.exit(fail ? 1 : 0);
