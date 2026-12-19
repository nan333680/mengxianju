// e2e-cssusage.mjs —— 0.5.9.25 的两件界面事（R47 项 1 / 项 2）
//
// 一、输入框白底：基础规则从 type 白名单改成排除式之后，
//     【所有】input 的背景都不能再是浏览器默认白底（用户报的是 s-ctx-budget，同病的有 s-search-count）。
//     量法：读 computed backgroundColor，按 0.2126R+0.7152G+0.0722B 算亮度，>0.55 就算白。
//     ⚠️ 别用肉眼扫 CSS 代替这一步 —— R31 就是这么漏的。
//
// 二、用量面板：.field（表单行）换成 .usage-row（数据行），前 5 名常显、其余折叠。
//     验收：高度 ≤400px（393×851）、排序仍按 i+o 降序、折叠点得开。
//
// 白底那半边还额外插一个【探针容器】：每种 type 各一个 input。
// 理由：真实页面上同时存在的 input 只有 82 个（静态 116 个，另外 34 个在弹窗里），
// 只扫那 82 个会漏掉「这次没打开的那些 type」—— 探针把每种 type 都摆出来，一个都不漏。
import puppeteer from 'puppeteer-core';
import { tap } from './e2e-helper.mjs';
import http from 'http';
import fs from 'fs';
import path from 'path';

const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = R + '/www';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  const f = path.join(WWW, p);
  if (!fs.existsSync(f)) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = [];
page.on('pageerror', e => errs.push(e.message));
const sleep = ms => new Promise(r => setTimeout(r, ms));
// ⚠️ 这里不用 e2e-helper 的 pinLang：它在 goto 之前就碰 IndexedDB，
//    那时页面还是 about:blank，IDB 直接被 SecurityError 拒掉（实测）。
//    照 e2e-litemode.mjs:26-29 的做法，用 evaluateOnNewDocument 只钉语言。
await page.evaluateOnNewDocument(() => {
  Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true });
  Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh'], configurable: true });
});

let pass = 0, fail = 0;
const t = (n, ok, ex = '') => {
  if (ok) { pass++; console.log('  OK   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (ex ? '  -> ' + ex : '')); }
};

await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'networkidle0', timeout: 40000 });
await sleep(1200);

// 亮度探针：在页面里注入一个「每种 type 一个 input」的容器，再量所有 input
await page.evaluate(() => {
  const box = document.createElement('div');
  box.id = '__cssprobe';
  box.style.cssText = 'position:absolute;left:-9999px;top:0';
  const types = ['text','number','url','search','password','email','tel','date','time','checkbox','radio','range','file'];
  box.innerHTML = types.map(tp => '<input type="' + tp + '">').join('')
    + '<input>'                                                 // 不写 type（浏览器按 text）
    + '<textarea></textarea><select><option>a</option></select>';
  document.body.appendChild(box);
});
const lum = (css) => {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(css || '');
  if (!m) return 0;
  const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
};

console.log('=== 1. 白底：探针容器（每种 type 各一个）===');
const probe = await page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('#__cssprobe input, #__cssprobe textarea, #__cssprobe select')) {
    const cs = getComputedStyle(el);
    out.push({ type: el.getAttribute('type') || '(无)', bg: cs.backgroundColor, pad: cs.paddingTop, w: cs.width });
  }
  return out;
});
const texty = probe.filter(x => ['text','number','url','search','password','email','tel','date','time','(无)','textarea','select'].includes(x.type) || x.type === 'textarea' || x.type === 'select');
const badBg = texty.filter(x => lum(x.bg) > 0.55);
t('文本类输入框（15 种）没有一个是白底', badBg.length === 0,
  badBg.map(x => x.type + '=' + x.bg).join(' | '));
const ctrl = probe.filter(x => ['checkbox','radio','range','file'].includes(x.type));
t('checkbox / radio / range / file 没有被基础规则套上 padding:11px',
  ctrl.every(x => x.pad !== '11px'), ctrl.map(x => x.type + ':' + x.pad).join(' | '));
t('radio 没有被拉成整行宽（width:100% 是基础规则的招牌）',
  probe.filter(x => x.type === 'radio').every(x => !/^39[0-9]\.?/.test(x.w) && x.w !== '100%'),
  probe.filter(x => x.type === 'radio').map(x => x.w).join(','));

console.log('=== 2. 白底：设置页 + 我的设置页里真实的 input ===');
const scanReal = () => page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('input')) {
    if (el.id === '__cssprobe' || el.closest('#__cssprobe')) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    out.push({ id: el.id || '(无id)', type: el.getAttribute('type') || '(无)', bg: cs.backgroundColor });
  }
  return out;
});
const before = await scanReal();
t('设置页里没有白底 input', before.every(x => lum(x.bg) <= 0.55),
  before.filter(x => lum(x.bg) > 0.55).map(x => x.id + ' ' + x.bg).join(' | '));

await tap(page, '#btn-settings'); await sleep(600);
await tap(page, '[data-wb-drawer="mine"]'); await sleep(1400);
const mine = await scanReal();
t('我的设置页里没有白底 input', mine.every(x => lum(x.bg) <= 0.55),
  mine.filter(x => lum(x.bg) > 0.55).map(x => x.id + ' ' + x.bg).join(' | '));
const ctxBudget = mine.find(x => x.id === 's-ctx-budget');
t('用户报的那个 s-ctx-budget 已经不是白底', !!ctxBudget && lum(ctxBudget.bg) <= 0.55, ctxBudget ? ctxBudget.bg : '不在 DOM');

// ── 灌用量：3 个角色 × 10 类 ────────────────────────────────────────────
await page.evaluate(async () => {
  const kinds = ['main','proactive','inner','director','pose','vision','clock','reflect','mem','outline'];
  const w = { main:6000, proactive:2500, inner:800, director:1100, pose:260, vision:900, clock:300, reflect:1200, mem:1500, outline:2000 };
  const now = Date.now();
  const d = new Date();
  const dayKey = 'usage:' + d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  const rows = [];
  for (const c of ['c-a','c-b','c-c']) for (const k of kinds) {
    rows.push({ k, c, i: w[k], o: 40, h: Math.round(w[k] * 0.7), ok: true, t: now - 1000 });
  }
  // ⚠️ 造一个反例，否则「按 token 降序」这条断言测不出东西：
  //    上面 10 类每类都只有 3 次（3 个角色各一次），按次数排和按 token 排结果一样。
  //    这里让【状态卡】多跑 3 次（共 6 次）但 token 仍然最小 ——
  //    按次数它该排第一，按 token 它该垫底。正文那个断言于是才有鉴别力。
  for (const c of ['c-a','c-b','c-c']) {
    rows.push({ k: 'pose', c, i: 200, o: 60, h: 140, ok: true, t: now - 1000 });
  }
  // 一条【没拿到用量】的（ok:false → aggregateUsage 里 missing +1）。
  // 0.5.9.26 / R48 项 E 要断开「健康信号默认可见、说明默认收起」这两半 ——
  // 没有这一行，那条断言就没有被测对象。
  rows.push({ k: 'main', c: 'c-a', i: 0, o: 0, h: 0, ok: false, t: now - 1000 });
  const db = await new Promise((res, rej) => { const o = indexedDB.open('ai-companion'); o.onsuccess = () => res(o.result); o.onerror = () => rej(o.error); });
  await new Promise((res, rej) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put({ k: dayKey, v: rows });
    tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
  });
  db.close();
});

// 重进一次，让 renderUsagePanel 读到刚灌的数
await tap(page, '#btn-close-drawer').catch(() => {});
await sleep(300);
await tap(page, '#btn-settings'); await sleep(500);
await tap(page, '[data-wb-drawer="mine"]'); await sleep(1500);

console.log('=== 3. 用量面板：数据行 / 折叠 / 排序 / 高度 ===');
const panel = await page.evaluate(() => {
  const body = document.getElementById('usage-body');
  // ⚠️ 只取直接子级：折叠区 #usage-rest 里那 5 行也在 body 里，一起数会把「常显 5 行」数成 10 行。
  const rows = [...body.querySelectorAll(':scope > .usage-row')].map(e => e.textContent);
  const secs = [...body.querySelectorAll('.usage-sec')].map(e => e.textContent);
  const more = document.getElementById('usage-more');
  const rest = document.getElementById('usage-rest');
  return {
    rows, secs,
    h: body.getBoundingClientRect().height,
    more: more ? more.textContent : '',
    restHidden: rest ? rest.hidden : null,
    restRows: rest ? rest.querySelectorAll('.usage-row').length : -1,
  };
});
t('两个段标题都在（按角色 / 按用途）', panel.secs.includes('按角色') && panel.secs.includes('按用途'), JSON.stringify(panel.secs));
t('按角色 3 行', panel.rows.filter(x => /^c-|测试连接|未知角色|已删除/.test(x)).length === 3, JSON.stringify(panel.rows));
t('按用途只常显前 5 名（第 6 类收进折叠里）', panel.rows.filter(x => /^(正文|主动消息|内心|判断|状态卡|识图|时间推进|反思|记忆|大纲)/.test(x) && !x.includes('其余')).length === 5,
  JSON.stringify(panel.rows));
t('折叠行写着「其余 5 类」', /其余 5 类/.test(panel.more), panel.more);
t('折叠默认收起', panel.restHidden === true);
t('折叠区里正好 5 行', panel.restRows === 5, 'restRows=' + panel.restRows);
// ⚠️ 只比【按用途段内】的顺序：面板上半是按角色，正文不可能排在那 3 行前面。
//    所以先把 kind 行挑出来（常显 5 行），再断言正文在第一个、且在内心/状态卡之前。
const kindRows = panel.rows.filter(x => /^(正文|主动消息|内心|判断|状态卡|识图|时间推进|反思|记忆|大纲)/.test(x));
console.log('  （面板高度实测 ' + Math.round(panel.h) + 'px，常显 kind 行 ' + kindRows.length + ' 行）');
t('按用途段第一行是正文（按 i+o 降序，不按次数）', kindRows.length > 0 && kindRows[0].startsWith('正文'),
  JSON.stringify(kindRows));
t('正文排在内心 / 状态卡之前', (() => {
  const iMain = kindRows.map(x => x.slice(0, 2)).indexOf('正文');
  const iInner = kindRows.findIndex(x => x.startsWith('内心'));
  const iPose = kindRows.findIndex(x => x.startsWith('状态卡'));
  return iMain >= 0 && (iInner < 0 || iMain < iInner) && (iPose < 0 || iMain < iPose);
})(), JSON.stringify(kindRows));
t('折叠态下面板高度 ≤400px', panel.h <= 400, 'h=' + Math.round(panel.h));

const opened = await page.evaluate(() => {
  const m = document.getElementById('usage-more');
  if (!m) return null;
  m.click();
  const rest = document.getElementById('usage-rest');
  return { hidden: rest ? rest.hidden : null, rows: rest ? rest.querySelectorAll('.usage-row').length : -1 };
});
t('点一下折叠行就展开', !!opened && opened.hidden === false, JSON.stringify(opened));
t('展开后能看见剩下那 5 类', !!opened && opened.rows === 5, JSON.stringify(opened));

const texts = await page.evaluate(() => (document.getElementById('usage-body') || {}).textContent || '');
t('提示段还在（缓存命中）', texts.includes('缓存命中'), texts.slice(-100));

console.log('--- 3b. 说明默认收起（0.5.9.26 / R48 项 E）---');
// 用户报的是「用量这一块太长太大」。改法：数据一行都不砍，只把【说明】收进折叠。
// 但「其中 N 次没拿到用量」是账本准不准的唯一信号，必须默认可见 —— 这两条要分开断。
// 上面为了验证「展开能看见剩下 5 类」，把 #usage-more 点开了 —— 量高度前先折回去，
// 否则量到的是「其余 5 类」也展开的状态，和用户看到的那一屏不是一回事。
await page.evaluate(() => {
  const m = document.getElementById('usage-more'), r = document.getElementById('usage-rest');
  if (m && r && !r.hidden) m.click();
});
const e1 = await page.evaluate(() => {
  const body = document.getElementById('usage-body');
  const rest = document.getElementById('usage-tips-rest');
  const warn = body.querySelector('.usage-warn');
  return {
    hasTip: !!document.getElementById('usage-tips'),
    tipHidden: rest ? rest.hidden : null,
    warnText: warn ? warn.textContent.trim() : '',
    warnVisible: !!warn && warn.getBoundingClientRect().height > 0,
    h: Math.round(body.getBoundingClientRect().height),
  };
});
t('有一个「这些数怎么算的」折叠入口', e1.hasTip === true);
t('说明默认收起', e1.tipHidden === true);
t('「N 次没拿到用量」默认可见（没被一起折掉）', e1.warnVisible && /1 次没拿到用量/.test(e1.warnText), e1.warnText);
// 上界怎么定的（脑 01:19 留档说「余量偏小」，这里写清为什么仍然是 420）：
//   实测 391px（393×851、这套种子、同一台机器）—— 29px 的余量约等于【一行数据行】。
//   它要抓的不是像素级漂移，是「说明没折进去」（那会多出 60px 以上）和「凭空多一行数据」。
//   再放宽就抓不住前者了；而像素级回归在这个环境里本来就不可靠（字体/行高换一版就动几像素），
//   那种断言只会变成天天误报然后被人调大 —— 正是 AGENTS.md §三 说的假绿。
//   「说明真的折着东西」由下面那条「展开必须比折叠高 30px 以上」守，两道一起才算守住。
t('折叠态整块高度有上界（≤420px，实测 391）', e1.h <= 420, 'h=' + e1.h);
const e2 = await page.evaluate(() => {
  document.getElementById('usage-tips').click();
  const rest = document.getElementById('usage-tips-rest');
  const h = Math.round(document.getElementById('usage-body').getBoundingClientRect().height);
  return { hidden: rest.hidden, txt: rest.textContent, h };
});
t('点开能看到说明明细（缓存命中）', e2.hidden === false && /缓存命中/.test(e2.txt), e2.txt.slice(0, 60));
t('说明里还带着 missing 的口径（金额偏小）', /金额偏小/.test(e2.txt), e2.txt.slice(0, 80));
// 这一条防「假折叠」：说明要是根本没占地方，展开前后高度就不会变。
t('展开说明之后整块明显变高（不是假折叠）', e2.h > e1.h + 30, e1.h + ' → ' + e2.h);
await page.evaluate(() => { document.getElementById('usage-tips').click(); });
t('没有多余的 .field 数据行（标志：面板里不再有 .field）',
  await page.evaluate(() => document.querySelectorAll('#usage-body .field').length === 0));


// ===== 4. 内心层在中文下要看得见（0.5.9.26 / R48 项 A）=====
// 起因：原来只有 font-style:italic + opacity，中文字体没有斜体字形，肉眼分不出来。
// 而 pairBlockStars 把 *…* 换成 <em>、星号本身不显示 —— 用户看到的是正文里凭空冒出一个「我」。
// 量两样：①源码里那条规则真的加了底色（剥注释后再找，免得被注释里的字样骗过）；
//        ②真渲染出来的 computed backgroundColor 不是全透明（源码写了但选择器写错，①测不出来）。
console.log('=== 4. 内心层：灰底是否真的生效 ===');
const cssSrc = fs.readFileSync(path.join(WWW, 'css', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
// ⚠️ 精确匹配 `.inner-thought{`，不要用 /inner-thought\{/ —— 下面还有一条 .msg.me .bub .inner-thought{，
//    那条只改 opacity，匹配到它就等于没测这一条。
const ithBlock = (cssSrc.match(/(^|[\s;}])\.inner-thought\{([\s\S]*?)\}/) || [])[2] || '';
t('源码里 .inner-thought 加了底色', /background\s*:/.test(ithBlock), ithBlock.replace(/\s+/g, ' ').slice(0, 120));
t('跨行不断：box-decoration-break:clone 带 -webkit- 前缀',
  /box-decoration-break\s*:\s*clone/.test(ithBlock) && /-webkit-box-decoration-break\s*:\s*clone/.test(ithBlock),
  ithBlock.replace(/\s+/g, ' ').slice(0, 120));
const ith = await page.evaluate(() => {
  const host = document.createElement('div');
  host.id = '__ithprobe';
  host.innerHTML = '<div class="msg ai"><div class="bub"><span class="t">她把手收回来，<em class="inner-thought">我这儿还烫着。</em>又添了一句。</span></div></div>';
  document.body.appendChild(host);
  const em = host.querySelector('.inner-thought');
  const cs = getComputedStyle(em);
  return { bg: cs.backgroundColor, radius: cs.borderRadius, op: cs.opacity };
});
const bgA = (() => {
  const m2 = /rgba?\(([^)]+)\)/.exec(ith.bg || '');
  if (!m2) return -1;
  const parts = m2[1].split(',').map(x => x.trim());
  return parts.length === 4 ? Number(parts[3]) : 1;
})();
t('渲染出来的内心层不是透明底', ith.bg !== 'rgba(0, 0, 0, 0)' && bgA > 0.05, ith.bg);
// ⚠️ 上限也要守：α 一高就从「标记」变成「引用块」，压过正文（施工单 §1.3 的判据是 .20，别超 .30）。
t('灰底够淡（α ≤ .30，不变成引用块）', bgA > 0 && bgA <= 0.30, 'alpha=' + bgA);
await page.evaluate(() => { const h = document.getElementById('__ithprobe'); if (h) h.remove(); });
// === 4b. v0.5.9.35（R56 §12）：ui-tokens.css 的口子 =====
// 只留口子：token 定义在、index 引了它、而且没有重定义 style.css 的原变量（那会改外观）。
const tokSrc = fs.readFileSync(path.join(WWW, 'css', 'ui-tokens.css'), 'utf8');
const tokBare = tokSrc.replace(/\/\*[\s\S]*?\*\//g, '');
t('ui-tokens.css 在（间距 / 字号 / 圆角 / 语义色）',
  tokSrc.includes('--ui-space-1:4px') && tokSrc.includes('--ui-type-1-size') && tokSrc.includes('--ui-radius-1:6px') && tokSrc.includes('--ui-bg:var(--bg)'));
t('index.html 引了 ui-tokens.css（一条 link）', /<link[^>]+href="css\/ui-tokens\.css"/.test(fs.readFileSync(path.join(WWW, 'index.html'), 'utf8')));
t('ui-tokens.css 只写 --ui-*，没有重定义原变量（否则会改外观）', !/^\s*--(?!ui-)[a-z0-9-]+\s*:/mi.test(tokBare), (tokBare.match(/^\s*--[a-z0-9-]+\s*:/mi) || [''])[0]);
console.log('=== 5. 无 JS 报错 ===');
t('全程无页面报错', errs.length === 0, errs.slice(0, 2).join(' | '));

console.log('');
console.log('pass=' + pass + ' fail=' + fail);
await browser.close();
server.close();
process.exit(fail ? 1 : 0);
