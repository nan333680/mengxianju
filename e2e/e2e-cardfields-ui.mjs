// 卡里带来的五项设定：入口行 + 只读清单（0.5.9.26 / R48 项 C）
//
// 起因：用户说「我记得写卡的时候写过山女是病娇，但软件的人物设定里找不到」。
// 记忆是对的、结论是错的 —— 卡里那五项（personality / scenario / mesExample /
// systemPrompt / postHistory）在导入时存进 char.cardFields，persona.js:1192 每轮都会带给模型，
// 但编辑页只绑了 persona（= description），这五项在界面上【没有任何入口】：
// 设定一直在生效，用户既看不到也确认不了。
//
// 这一套要证明五件事：
//   1. 有卡字段的角色，编辑页上多出一行入口，角标写「N 项 · M 字」（只算非空的项）
//   2. 点开是【只读】清单：五项的标题和正文都在，正文里带原卡的换行
//   3. 弹窗里一个输入控件都没有（改了再导出就和原卡对不上，所以不给改）
//   4. 没有 cardFields 的老角色，这一行整行隐藏（不多出一行空入口）
//   5. 只有部分项非空时，空的那几项不列，角标的项数跟着变
import puppeteer from 'puppeteer-core';
import http from 'http'; import fs from 'fs'; import path from 'path';

const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = `${R}/www`;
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
// CI 的 runner 是 en-US，界面语言默认「跟随系统」→ 钉成中文（R59）。
await page.evaluateOnNewDocument(() => {
  Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true });
  Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh'], configurable: true });
});
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = [];
page.on('pageerror', e => errs.push(e.message));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const t = (n, ok, ex = '') => {
  if (ok) { pass++; console.log('  OK   ' + n); }
  else { fail++; console.log('  FAIL ' + n + (ex ? '  -> ' + ex : '')); }
};
const txt = sel => page.evaluate(s => { const e = document.querySelector(s); return e ? e.textContent.trim() : null; }, sel);

// 五项填满的卡。systemPrompt 里放「病娇专项」当锚点（就是用户找不见的那一段）。
const CF5 = {
  personality: '病娇，黏人，怕被丢下',
  scenario: '深夜的旧屋，只有一盏灯',
  mesExample: '「你回来了。」\n「我以为你不回来了。」',
  systemPrompt: '# 病娇专项\n- 她永远在等你\n- 不要在句尾解释自己',
  postHistory: '每轮都要记着：她数着你不回消息的分钟数。',
};
// 只有两项非空的卡（第三项是空白字符串，不能算「有」）
const CF2 = { personality: '话少', scenario: '', mesExample: '  ', systemPrompt: '只在夜里活动', postHistory: '' };

const openCharEdit = async (name) => {
  await page.evaluate(async (nm) => {
    const cards = [...document.querySelectorAll('#char-list .char-card')];
    const c = cards.find(x => x.textContent.includes(nm));
    if (!c) throw new Error('没找到角色卡：' + nm);
    c.querySelector('button[data-edit]').click();
  }, name);
  await sleep(700);
};
const backToChars = async () => {
  await page.evaluate(() => { const b = document.getElementById('btn-edit-back'); if (b) b.click(); });
  await sleep(600);
};

await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'networkidle0', timeout: 40000 });
await sleep(1200);
await page.evaluate(() => indexedDB.deleteDatabase('ai-companion'));
await page.reload({ waitUntil: 'networkidle0' }); await sleep(600);
await page.evaluate(async (cf5, cf2) => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const tx = db.transaction('characters', 'readwrite');
  const os = tx.objectStore('characters');
  os.put({ id: 'cf1', name: '带卡字段', greeting: '（她抬头）你回来了。', persona: '她是旧书店的店主。', avatar: null, createdAt: Date.now(), cardFields: cf5 });
  os.put({ id: 'cf2', name: '两项卡字段', greeting: '（在）', persona: '她话少。', avatar: null, createdAt: Date.now(), cardFields: cf2 });
  os.put({ id: 'cf3', name: '老角色', greeting: '（在）', persona: '她是老角色，没有 cardFields。', avatar: null, createdAt: Date.now() });
  await new Promise(r => { tx.oncomplete = r; });
  db.close();
}, CF5, CF2);
await page.reload({ waitUntil: 'networkidle0' }); await sleep(700);
await page.evaluate(() => document.getElementById('btn-chars').click()); await sleep(600);

console.log('=== 1. 有卡字段的角色：编辑页多一行入口 ===');
await openCharEdit('带卡字段');
const row5 = await page.evaluate(() => {
  const f = document.getElementById('e-cardf-field');
  if (!f) return null;
  return { hidden: f.classList.contains('hidden'), h: Math.round(f.getBoundingClientRect().height), brief: (document.getElementById('e-cardf-brief') || {}).textContent || '' };
});
const sum5 = Object.values(CF5).reduce((n, v) => n + String(v).length, 0);
t('入口行在（#e-cardf-field 没有被 hidden）', !!row5 && !row5.hidden, JSON.stringify(row5));
t('入口行真的占位（高度 > 0）', !!row5 && row5.h > 0, JSON.stringify(row5));
t('角标是「5 项 · ' + sum5 + ' 字」', !!row5 && row5.brief === '5 项 · ' + sum5 + ' 字', row5 && row5.brief);

console.log('');
console.log('=== 2. 点开：只读清单，五项都在 ===');
await page.click('#e-cardf-open'); await sleep(500);
t('弹窗打开了', await page.evaluate(() => !document.getElementById('cardf-modal').classList.contains('hidden')));
t('标题是「卡里带来的设定」', (await txt('#cardf-modal h4')) === '卡里带来的设定');
const list5 = await page.evaluate(() => {
  const box = document.getElementById('cardf-list');
  return {
    n: box.querySelectorAll('.cardf-item').length,
    heads: [...box.querySelectorAll('.cardf-item h5')].map(e => e.textContent.trim()),
    body: box.textContent,
    // 只读：弹窗里不许出现任何输入控件
    inputs: document.getElementById('cardf-modal').querySelectorAll('input,textarea,select').length,
    // 原卡里的换行要还在（white-space:pre-wrap 才留得住）
    ws: (() => { const p = box.querySelector('.cardf-body'); return p ? getComputedStyle(p).whiteSpace : ''; })(),
  };
});
t('列了 5 项', list5.n === 5, 'n=' + list5.n);
// 标题节点是「标签 + 字数」，字数会变，比较前先把尾部的「N 字」摘掉
const labels5 = list5.heads.map(x => x.replace(/\d+ 字$/, '').trim());
t('五项标题按注入顺序排', labels5.join('|') === '性格|场景|对话范例|卡里给的角色说明|对话之后要一直记着的', JSON.stringify(labels5));
t('有「卡里给的角色说明」这一项', list5.heads.some(x => x.startsWith('卡里给的角色说明')), JSON.stringify(list5.heads));
t('正文里带着卡里的原句（病娇专项）', list5.body.includes('病娇专项'), list5.body.slice(0, 80));
t('正文里带着 postHistory 那句', list5.body.includes('数着你不回消息的分钟数'), '');
t('弹窗里一个输入控件都没有', list5.inputs === 0, 'inputs=' + list5.inputs);
t('正文按原样保留换行（pre-wrap）', list5.ws === 'pre-wrap', list5.ws);

console.log('');
console.log('=== 3. 关闭 ===');
await page.click('#cardf-close'); await sleep(400);
t('点「关闭」弹窗收起', await page.evaluate(() => document.getElementById('cardf-modal').classList.contains('hidden')));
t('入口行还在', await page.evaluate(() => !document.getElementById('e-cardf-field').classList.contains('hidden')));

console.log('');
console.log('=== 4. 对照：老角色（没有 cardFields）不该有这一行 ===');
await backToChars();
await openCharEdit('老角色');
const row3 = await page.evaluate(() => {
  const f = document.getElementById('e-cardf-field');
  return { hidden: f.classList.contains('hidden'), h: Math.round(f.getBoundingClientRect().height) };
});
t('老角色这一行整行隐藏', row3.hidden === true && row3.h === 0, JSON.stringify(row3));

console.log('');
console.log('=== 5. 只有两项非空：空的不列，项数跟着变 ===');
await backToChars();
await openCharEdit('两项卡字段');
const row2 = await page.evaluate(() => (document.getElementById('e-cardf-brief') || {}).textContent || '');
const sum2 = CF2.personality.length + CF2.systemPrompt.length;
t('角标是「2 项 · ' + sum2 + ' 字」', row2 === '2 项 · ' + sum2 + ' 字', row2);
await page.click('#e-cardf-open'); await sleep(500);
const list2 = await page.evaluate(() => [...document.querySelectorAll('#cardf-list .cardf-item h5')].map(e => e.textContent.trim()));
t('只列了 2 项', list2.length === 2, JSON.stringify(list2));
t('列的是「性格」和「卡里给的角色说明」', list2[0].startsWith('性格') && list2[1].startsWith('卡里给的角色说明'), JSON.stringify(list2));
t('空的那三项（场景 / 对话范例 / postHistory）没列', !list2.some(x => x.startsWith('场景') || x.startsWith('对话范例') || x.startsWith('对话之后')), JSON.stringify(list2));
await page.click('#cardf-close'); await sleep(300);

console.log('');
console.log('=== 6. 无 JS 报错 ===');
t('全程无页面报错', errs.length === 0, errs.slice(0, 2).join(' | '));

console.log('');
console.log('pass=' + pass + ' fail=' + fail);
await browser.close();
server.close();
process.exit(fail ? 1 : 0);
