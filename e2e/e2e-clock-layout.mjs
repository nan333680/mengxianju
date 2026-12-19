// e2e-clock-layout.mjs —— 剧情时间弹窗的布局（0.5.9.28 / Q3）
//
// 现象（用户报的）：点开时间条设置之后整屏装不下、能滑动；「− 第 N 年 N 天 ＋」被拆成三行，
//   「用当前时段」五个字竖排；标题「剧情时间」和系统状态栏时钟落在同一行。
//
// 根因（2026-12-14 手查证）：0.5.9.25（d2155f7 / R47 项 1）把全局输入框改成排除式，
//   style.css:442 `input:not([type=checkbox]):not([type=radio])…{ width:100% }`
//   九层 :not 拿到特异性 (0,9,1)，而 .day-input input / .clock-time input 只有 (0,1,1)——
//   于是 width / padding / font-size / border-radius 四条从 .25 起【一条都没生效】：
//   年框 50→102、天数框 68→102、时/分框 74→95。
//   连带：.clock-day 要 351px 而可用只有 270 → 三行；.clock-time 里两个框各吃 95，
//   按钮只剩 52 宽 → 五字竖排、整行高 105；弹窗总高 872 > 视口 792，取消/确定跑到屏外。
//
// ⚠️ 两条铁律（踩过）：
//   1. 必须走【真入口】：seed 角色 → 点 #chat-clock → 真 openClockEditor()。
//      直接给 #clock-modal 摘 hidden 是不行的 —— 那样时段/季节/天气三组 seg 是空的，
//      弹窗比真实矮 180px，溢出量不出来（脑 13:08 就是这么漏掉「确定在屏外」的）。
//   2. 判据钉【计算样式】而不是像素：量 130 / 37 这种高度受字号和 seg 满不满影响，
//      钉 getComputedStyle(width) 直接钉根因，改错了立刻红。
import puppeteer from 'puppeteer-core';
import { seedChar } from './e2e-helper.mjs';
import { readCode } from './e2e-src.mjs';
import http from 'http'; import fs from 'fs'; import path from 'path';
const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = `${R}/www`;
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8' };
const server = http.createServer((req,res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p==='/') p='/index.html';
  const f = path.join(WWW, p);
  if (!fs.existsSync(f)) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
});
await new Promise(r => server.listen(0,'127.0.0.1',r));
const port = server.address().port;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 120000, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
// CI 的 runner 是 en-US，界面语言默认「跟随系统」→ 钉成中文（R59）。
await page.evaluateOnNewDocument(() => {
  Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true });
  Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh'], configurable: true });
});
const errs = []; page.on('pageerror', e => errs.push(e.message));
page.on('dialog', async d => { await d.accept(); });
const sleep = ms => new Promise(r=>setTimeout(r,ms));
let pass=0, fail=0;
const t=(n,ok,ex='')=>{if(ok){pass++;console.log('  OK   '+n);}else{fail++;console.log('  FAIL '+n+(ex?'  -> '+ex:''));}};

// 现实模式下时间条是只读的（点了只弹 toast），要手动设时间必须先关掉它。
const setKv = async (patch) => page.evaluate(async (p) => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => o.onsuccess = () => r(o.result));
  const tx = db.transaction('kv','readwrite'); const st = tx.objectStore('kv');
  const g = await new Promise(r => { const q = st.get('settings'); q.onsuccess = () => r(q.result); });
  st.put({ k:'settings', v: Object.assign({}, (g && g.v) || {}, p) });
  await new Promise(r => tx.oncomplete = r);
  db.close();
}, patch);

const ensureChat = async () => {
  for (let i = 0; i < 6; i++) {
    const cur = await page.evaluate(() => (document.querySelector('.view.active') || {}).id);
    if (cur === 'view-chat') return;
    await page.evaluate(() => {
      const b = document.getElementById('btn-edit-back')
             || document.getElementById('btn-chars-back')
             || document.getElementById('btn-set-back')
             || document.getElementById('btn-drawer-close')
             || document.getElementById('btn-wb-back');
      if (b) b.click();
    });
    await sleep(400);
  }
};

// 真入口：新库 → seed 角色 → 关现实模式 → 点时间条 → openClockEditor()
const openReal = async (w, h, detail) => {
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto('http://127.0.0.1:'+port+'/', { waitUntil:'networkidle0', timeout:40000 });
  await sleep(1200);
  await page.evaluate(() => indexedDB.deleteDatabase('ai-companion'));
  await page.reload({ waitUntil:'networkidle0' }); await sleep(500);
  await seedChar(page, '测试角色', { greeting: '' });
  await page.reload({ waitUntil:'networkidle0' }); await sleep(600);
  await setKv({ clockMode: false, clockDetail: !!detail });
  await page.reload({ waitUntil:'networkidle0' }); await sleep(900);
  await ensureChat();
  await page.evaluate(() => document.getElementById('chat-clock').click());
  await sleep(700);
};

const measure = () => page.evaluate(() => {
  const cs = (sel, prop) => { const e = document.querySelector(sel); return e ? getComputedStyle(e)[prop] : null; };
  const rc = sel => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { t: Math.round(b.top), b: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) }; };
  const tr = document.getElementById('clock-time-row');
  const ct = document.querySelector('.clock-time');
  return {
    opened: !document.getElementById('clock-modal').classList.contains('hidden'),
    yearW: cs('#clock-year','width'), dayW: cs('#clock-day','width'),
    hourW: cs('#clock-hour','width'), minW: cs('#clock-min','width'),
    dayPad: cs('#clock-day','padding'), hourPad: cs('#clock-hour','padding'),
    dayH: rc('.clock-day').h,
    timeRowShown: tr ? getComputedStyle(tr).display !== 'none' : null,
    timeH: ct ? rc('.clock-time').h : null,
    timeOverflow: ct ? ct.scrollWidth - ct.clientWidth : null,
    btn: rc('#clock-now-set'),
    box: rc('#clock-modal .modal-box'),
    cancel: rc('#clock-cancel'), ok: rc('#clock-ok'),
    vp: { w: innerWidth, h: innerHeight },
  };
});

// ============ 360×792（最窄的主流机型，用户那台就是这个量级）============
console.log('=== 1. 360×792：计算样式钉住根因（50 / 68 / 74）===');
await openReal(360, 792, true);
let m = await measure();
t('弹窗真的打开了（真入口）', m.opened);
t('#clock-year 宽 50px', m.yearW === '50px', m.yearW);
t('#clock-day 宽 68px', m.dayW === '68px', m.dayW);
t('#clock-hour 宽 74px', m.hourW === '74px', m.hourW);
t('#clock-min 宽 74px', m.minW === '74px', m.minW);
t('#clock-day 内距 7px 4px', m.dayPad === '7px 4px', m.dayPad);
t('#clock-hour 内距 9px 10px', m.hourPad === '9px 10px', m.hourPad);

console.log('');
console.log('=== 2. 360×792：一行 / 横排 / 不溢出 ===');
t('「− 第 N 年 N 天 ＋」是一行（高 ≤ 50）', m.dayH <= 50, 'h=' + m.dayH);
t('时分那一行是一行（高 ≤ 50）', m.timeH !== null && m.timeH <= 50, 'h=' + m.timeH);
t('「用当前时段」横排（宽 > 高）', !!m.btn && m.btn.w > m.btn.h, m.btn ? m.btn.w + 'x' + m.btn.h : 'null');
t('时分那一行内部不溢出（gap 收窄到位）', m.timeOverflow !== null && m.timeOverflow <= 0, 'overflow=' + m.timeOverflow);
t('弹窗不超出视口（底部）', !!m.box && m.box.b <= m.vp.h, m.box ? m.box.b + ' vs ' + m.vp.h : 'null');
t('弹窗没被裁在视口上面', !!m.box && m.box.t >= 0, m.box ? String(m.box.t) : 'null');
t('「取消」在视口内', !!m.cancel && m.cancel.b <= m.vp.h, m.cancel ? m.cancel.b + ' vs ' + m.vp.h : 'null');
t('「确定」在视口内', !!m.ok && m.ok.b <= m.vp.h, m.ok ? m.ok.b + ' vs ' + m.vp.h : 'null');

console.log('');
console.log('=== 3. 393×851：同一套判据（不是窄屏专属）===');
await openReal(393, 851, true);
m = await measure();
t('弹窗真的打开了（真入口）', m.opened);
t('#clock-day 宽 68px', m.dayW === '68px', m.dayW);
t('「− 第 N 年 N 天 ＋」是一行（高 ≤ 50）', m.dayH <= 50, 'h=' + m.dayH);
t('时分那一行是一行（高 ≤ 50）', m.timeH !== null && m.timeH <= 50, 'h=' + m.timeH);
t('「用当前时段」横排（宽 > 高）', !!m.btn && m.btn.w > m.btn.h, m.btn ? m.btn.w + 'x' + m.btn.h : 'null');
t('弹窗不超出视口（底部）', !!m.box && m.box.b <= m.vp.h, m.box ? m.box.b + ' vs ' + m.vp.h : 'null');

console.log('');
console.log('=== 4. 没开「时间细化」时，时分那一行仍然隐藏（别把开关改坏）===');
await openReal(360, 792, false);
m = await measure();
t('弹窗打开了', m.opened);
t('具体时间那一行隐藏', m.timeRowShown === false);
t('日期行照样是一行', m.dayH <= 50, 'h=' + m.dayH);
await page.evaluate(() => document.getElementById('clock-cancel').click());
await sleep(300);

console.log('');
console.log('=== 5. 安全区：.modal 的 padding 必须读 --sat / --sab（钉源码）===');
// ⚠️ 只能钉源码：headless 里 env(safe-area-inset-top) 恒为 0px，
//    任何「量到 32px 内距」的断言都会永远绿。删掉 var(--sat) 这条必须红。
const css = readCode(`${WWW}/css/style.css`);
const mModal = css.match(/(^|\n)\.modal\{([\s\S]*?)\}/);
const modalBlock = mModal ? mModal[2] : '';
t('.modal 规则里有 padding', /padding/.test(modalBlock));
t('.modal 的 padding 含 var(--sat)', /var\(--sat\)/.test(modalBlock));
t('.modal 的 padding 含 var(--sab)', /var\(--sab\)/.test(modalBlock));
// ⚠️ 上面两条只断「有没有引用变量」，断不到【变量自己有没有兜底】——
//    脑 14:03 提醒过：--sat 的定义是 env(safe-area-inset-top, 0px)，那个 0px 不能删。
//    删了之后 calc(24px + var(--sat)) 在环境变量解析失败时整条无效，
//    浏览器直接丢弃这条 padding —— 界面上是 0 内距，代码看着却完全正常。
//    只断 var(--sat) 在不在的话，删兜底照样绿（假绿），所以这里单独钉定义本身。
const mSat = css.match(/--sat\s*:\s*([^;]+);/);
const mSab = css.match(/--sab\s*:\s*([^;]+);/);
t('--sat 的定义带 0px 兜底', !!mSat && /,\s*0px\s*\)/.test(mSat[1]), mSat ? mSat[1].trim() : 'null');
t('--sab 的定义带 0px 兜底', !!mSab && /,\s*0px\s*\)/.test(mSab[1]), mSab ? mSab[1].trim() : 'null');

console.log('');
if (errs.length) { fail++; console.log('  FAIL 页面报错: ' + errs.slice(0,3).join(' | ')); }
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
await browser.close();
server.close();
process.exit(fail ? 1 : 0);
