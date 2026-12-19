// 中性化守卫：钉【渲染出来的字】，不是源码。
//
// 起因：v0.5.8.4 把「她本来在做」改成「角色本来在做」，但同一个面板里
// 「这一轮她心里」「她没说出口的」「她脑子里」没跟着改 —— 一屏之内两种写法。
// 静态 lint 证明不了「这几个字会不会同屏出现」，只有跑起来才知道。
//
// 断言三处：
//   ① 长按二级菜单（她心里的账 → 角色心里的账）
//   ② 「这一轮用了什么」面板所有 h4 标题
//   ③ 「角色心里的账」面板所有 h4 标题
// 任一处出现「她」即红。
import puppeteer from 'puppeteer-core';
import http from 'http'; import fs from 'fs'; import path from 'path';
import { seedChars } from './e2e-helper.mjs';

const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = `${R}/www`;
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  const f = path.join(WWW, p);
  if (!fs.existsSync(f)) { res.writeHead(404); res.end('nf'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
const page = await browser.newPage();
// CI 的 runner 是 en-US，界面语言默认「跟随系统」→ 钉成中文（R59）。
await page.evaluateOnNewDocument(() => {
  Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true });
  Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh'], configurable: true });
});
await page.setViewport({ width: 393, height: 851, isMobile: true, hasTouch: true });
const errs = []; page.on('pageerror', e => errs.push(e.message));
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
function t(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail !== undefined ? '   → ' + detail : '')); }
}

await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'networkidle0', timeout: 40000 });
await sleep(1200);
await page.evaluate(() => indexedDB.deleteDatabase('ai-companion'));
await page.reload({ waitUntil: 'networkidle0' }); await sleep(600);
await seedChars(page, [{ id: 'nt1', name: '中性测试' }]);
// 一条带 inj 的回复 + 一份 psyche 数据（两者都只在有数据时才渲染）
await page.evaluate(async () => {
  const o = indexedDB.open('ai-companion'); const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const tx = db.transaction('messages', 'readwrite');
  tx.objectStore('messages').put({ id: 'n1', charId: 'nt1', role: 'assistant', content: '（笑了笑）嗯。', ts: Date.now() - 1000,
    inj: { psy: { rd: '她在敷衍', gl: '多说几句', mv: 'complain', wd: ['有点难过'] }, inner: '他话很少。', life: '在煮面' } });
  const kt = db.transaction('kv', 'readwrite');
  kt.objectStore('kv').put({ k: 'psyche:nt1', v: { beliefs: [{ t: '他怕黑' }], secrets: [{ t: '瞒着一件事' }],
    boundaries: [{ t: '不提前任' }], grudges: [{ t: '被放鸽子' }], openLoops: [{ t: '想问没说' }] } });
  await new Promise(r => { tx.oncomplete = r; });
  await new Promise(r => { kt.oncomplete = r; });
  db.close();
});
await page.reload({ waitUntil: 'networkidle0' }); await sleep(1000);
await page.evaluate(async () => { const m = await import('/js/i18n.js'); m.setLang('zh'); m.applyI18n(); });
await sleep(500);
await page.evaluate(() => document.getElementById('btn-chars').click()); await sleep(600);
await page.evaluate(() => { const c = document.querySelector('#char-list .char-card'); if (c) c.click(); }); await sleep(1300);

const longPress = async () => {
  await page.evaluate(() => {
    const ai = [...document.querySelectorAll('#messages .msg')].filter(m => !m.classList.contains('me')).pop();
    ai.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  });
  await sleep(900);
  await page.evaluate(() => { const b = document.querySelector('.msg-menu [data-more]'); if (b) b.click(); });
  await sleep(800);
};
const closeModal = async () => {
  await page.evaluate(() => { const b = document.querySelector('#modal .modal-ok, #modal [data-k="cancel"]'); if (b) b.click(); });
  await sleep(500);
};

console.log('=== 1. 长按二级菜单 ===');
await longPress();
const menuText = await page.evaluate(() => (document.querySelector('.msg-menu') || {}).innerText || '');
t('二级菜单里不含「她」', !menuText.includes('她'), JSON.stringify(menuText));
t('菜单里有「角色心里的账」', menuText.includes('角色心里的账'), JSON.stringify(menuText.slice(0, 60)));

console.log('');
console.log('=== 2. 「这一轮用了什么」面板 ===');
await page.evaluate(() => {
  const b = [...document.querySelectorAll('.msg-menu button')].find(x => x.textContent.includes('这一轮用了什么'));
  if (!b) throw new Error('没有这一轮用了什么');
  b.click();
});
await sleep(1300);
const injH = await page.evaluate(() => [...document.querySelectorAll('#modal h4.inj-h')].map(e => e.textContent.trim()));
console.log('   h4: ' + JSON.stringify(injH));
t('h4 标题至少 3 个（说明面板真的渲染了）', injH.length >= 3, String(injH.length));
t('★ 拼接结果里不含「她」', !injH.join('|').includes('她'), injH.join(' | '));
await closeModal();

console.log('');
console.log('=== 3. 「角色心里的账」面板 ===');
await longPress();
await page.evaluate(() => {
  const b = [...document.querySelectorAll('.msg-menu button')].find(x => x.textContent.includes('角色心里的账'));
  if (!b) throw new Error('没有角色心里的账');
  b.click();
});
await sleep(1300);
const ledH = await page.evaluate(() => [...document.querySelectorAll('#modal h4.inj-h')].map(e => e.textContent.trim()));
console.log('   h4: ' + JSON.stringify(ledH));
t('台账面板有 5 组标题', ledH.length >= 5, String(ledH.length));
t('★ 拼接结果里不含「她」', !ledH.join('|').includes('她'), ledH.join(' | '));

console.log('');
t('全程无 JS 错误', errs.length === 0, errs.slice(0, 3).join(' | '));
console.log('');
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
await browser.close(); server.close();
process.exit(fail > 0 ? 1 : 0);
