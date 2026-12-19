// 数字 id 的角色卡 —— 导入备份里 id 不一定是本机 uid() 生成的字符串。
//
// IndexedDB 的主键比较是【严格类型】的：存 {id:123} 时 get(123) 取得到、get("123") 返回 null。
// 而点角色卡传的是 el.dataset.id（恒为字符串）。
//
// 没有兜底（afd3471）时：点那张卡 → chars.get("123") 取不到 → 掉进 ensureChar()
// → 落到 lastCharId 或第一个角色，而且把 lastCharId 写成那个人。
// 用户以为点了 A，数据变成 B —— 这比「高亮不跟着走」严重得多。
//
// 这套只钉一件事：数字 id 的卡能点开，且落库的 lastCharId 类型是 number。
// 反向验证：临时摘掉 selectChar 里那段兜底，这套必须红。
import puppeteer from 'puppeteer-core';
import http from 'http'; import fs from 'fs'; import path from 'path';
import { seedChars } from './e2e-helper.mjs';

const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
// 反向验证用：允许指向一份复制出来的 www（见 tools 里的说明），默认还是真源码。
const WWW = process.env.NUMID_WWW || `${R}/www`;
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
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = []; page.on('pageerror', e => errs.push(e.message));
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
function t(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail !== undefined ? '   → ' + detail : '')); }
}
const lastId = () => page.evaluate(async () => {
  const o = indexedDB.open('ai-companion');
  const db = await new Promise(r => { o.onsuccess = () => r(o.result); });
  const v = await new Promise(r => { const q = db.transaction('kv').objectStore('kv').get('lastCharId'); q.onsuccess = () => r(q.result && q.result.v); });
  db.close(); return v;
});
const chatName = () => page.evaluate(() => (document.getElementById('chat-name') || {}).textContent.trim());
const ons = () => page.evaluate(() => [...document.querySelectorAll('#char-list .char-card')]
  .filter(c => c.classList.contains('on')).map(c => c.dataset.id));

await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'networkidle0', timeout: 40000 });
await sleep(1200);
await page.evaluate(() => indexedDB.deleteDatabase('ai-companion'));
await page.reload({ waitUntil: 'networkidle0' }); await sleep(600);

console.log('=== 1. 种两张卡：一张数字 id、一张字符串 id ===');
const seeded = await seedChars(page, [
  { id: 123, name: '数字ID角色' },
  { id: 'str-1', name: '字符串角色' },
]);
t('数字 id 原样写进库（没被转成字符串）', seeded[0].id === 123, typeof seeded[0].id + ' / ' + JSON.stringify(seeded[0].id));
t('字符串 id 也原样', seeded[1].id === 'str-1', JSON.stringify(seeded[1].id));

await page.reload({ waitUntil: 'networkidle0' }); await sleep(600);
await page.click('#btn-chars'); await sleep(700);

console.log('');
console.log('=== 2. 数字 id 的卡渲染出来了吗 ===');
const ids = await page.evaluate(() => [...document.querySelectorAll('#char-list .char-card')].map(c => c.dataset.id));
t('两张卡都在', ids.length === 2, JSON.stringify(ids));
t('数字卡的 data-id 是 "123"', ids.includes('123'), JSON.stringify(ids));

console.log('');
console.log('=== 3. 先点字符串卡（把当前人挪开）===');
await page.evaluate(() => { const c = [...document.querySelectorAll('#char-list .char-card')].find(x => x.dataset.id === 'str-1'); if (c) c.click(); });
await sleep(1300);
t('顶栏是字符串角色', (await chatName()) === '字符串角色', await chatName());
t('lastCharId 是 "str-1"', (await lastId()) === 'str-1', JSON.stringify(await lastId()));

console.log('');
console.log('=== 4. 再点数字 id 的卡（关键：没兜底这里会跳到别人）===');
await page.click('#btn-chars'); await sleep(600);
await page.evaluate(() => { const c = [...document.querySelectorAll('#char-list .char-card')].find(x => x.dataset.id === '123'); if (c) c.click(); });
await sleep(1300);
const nm = await chatName();
t('顶栏是「数字ID角色」', nm === '数字ID角色', JSON.stringify(nm));
const lid = await lastId();
t('lastCharId 是 number 123（不是字符串、不是别人）', lid === 123 && typeof lid === 'number', typeof lid + ' / ' + JSON.stringify(lid));
const on = await ons();
t('高亮恰好 1 个', on.length === 1, JSON.stringify(on));
t('高亮的是数字卡', on[0] === '123', JSON.stringify(on));

console.log('');
console.log('=== 5. 再切回字符串卡：高亮要跟着走 ===');
await page.click('#btn-chars'); await sleep(600);
await page.evaluate(() => { const c = [...document.querySelectorAll('#char-list .char-card')].find(x => x.dataset.id === 'str-1'); if (c) c.click(); });
await sleep(1300);
t('顶栏是字符串角色', (await chatName()) === '字符串角色', await chatName());
const on2 = await ons();
t('高亮只剩字符串卡', on2.length === 1 && on2[0] === 'str-1', JSON.stringify(on2));
t('lastCharId 回到 "str-1"', (await lastId()) === 'str-1', JSON.stringify(await lastId()));

console.log('');
t('全程无 JS 错误', errs.length === 0, errs.slice(0, 3).join(' | '));
console.log('');
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
await browser.close(); server.close();
process.exit(fail > 0 ? 1 : 0);
