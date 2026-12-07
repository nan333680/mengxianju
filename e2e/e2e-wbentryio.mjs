import puppeteer from 'puppeteer-core';
import { seedChar, seedChars } from './e2e-helper.mjs';
import http from 'http'; import fs from 'fs'; import path from 'path';
// 工作目录自适应（原来写死 C:/A-DSH-Tool/ai-companion）
const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = `${R}/www`;
const FIX = `${R}/_fixtures`;
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8' };
fs.mkdirSync(FIX, { recursive: true });
const entryFile = path.join(FIX, 'entries-传进来.json');
fs.writeFileSync(entryFile, JSON.stringify({ version:1, kind:'worldbook-entries', name:'别人写的',
  entries:[{ id:'x1', title:'隙间', keys:['隙间','空间裂隙'], content:'隙间是紫开的空间裂隙。', on:true },
           { id:'x2', title:'蓝', keys:['蓝','式神'], content:'蓝是紫的式神，九尾妖狐。', on:true }] }), 'utf8');
const server = http.createServer((req,res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p==='/') p='/index.html';
  const f = path.join(WWW, p);
  if (!fs.existsSync(f)) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
});
await new Promise(r => server.listen(0,'127.0.0.1',r));
const port = server.address().port;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, timeout: 60000, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
// CI runner 是 en-US：这套读了界面文案（「还没有条目」那条提示），不钉语言会本地绿、线上红。
await page.evaluateOnNewDocument(() => { Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true }); });
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = []; page.on('pageerror', e => errs.push(e.message));
const sleep = ms => new Promise(r=>setTimeout(r,ms));
let pass=0, fail=0;
const t=(n,ok,ex='')=>{if(ok){pass++;console.log('  OK   '+n);}else{fail++;console.log('  FAIL '+n+(ex?'  -> '+ex:''));}};
const goWb = async () => {
  await page.evaluate(() => document.getElementById('btn-settings').click()); await sleep(800);
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('#drawer-menu [data-wb-drawer]')].find(x => x.dataset.wbDrawer === 'worldbook');
    if (b) b.click();
  }); await sleep(900);
};
await page.goto('http://127.0.0.1:'+port+'/', { waitUntil:'networkidle0', timeout:40000 });
await sleep(1500);
await page.evaluate(() => indexedDB.deleteDatabase('ai-companion'));
await page.reload({ waitUntil:'networkidle0' }); await sleep(400)   // [提速] 原 1800：探针实测 reload 后 app 就绪只要 ~1ms;
await seedChars(page, [{name:'阿紫'},{name:'阿姬'}]);
await page.reload({ waitUntil:'networkidle0' }); await sleep(400)   // [提速] 原 2000：探针实测 reload 后 app 就绪只要 ~1ms;
await page.evaluate(async () => {
  const { kv } = await import('./js/db.js');
  await kv.set('settings', Object.assign({}, await kv.get('settings', {}), { worldbookOn: true }));
});
await page.reload({ waitUntil:'networkidle0' }); await sleep(400)   // [提速] 原 2000：探针实测 reload 后 app 就绪只要 ~1ms;
await goWb();

console.log('=== 1. 单独角色页有两个小按钮，且同一行 ===');
await page.evaluate(() => document.getElementById('btn-wb-solo').click()); await sleep(800);
await page.evaluate(() => {
  const r = [...document.querySelectorAll('#pk-list .pick-row')].find(x => x.textContent.includes('阿紫'));
  r.click();
});
await sleep(1000);
const btns = await page.evaluate(() => {
  const i = document.getElementById('btn-wbs-import'), e = document.getElementById('btn-wbs-export');
  if (!i || !e) return null;
  const ri = i.getBoundingClientRect(), re = e.getBoundingClientRect();
  const row = i.closest('.top-actions');
  return {
    both: true, sameRow: ri.top === re.top,
    small: ri.width <= 36 && ri.height <= 36,
    inHeader: !!row,
    w: Math.round(ri.width), h: Math.round(ri.height),
  };
});
console.log('   ' + JSON.stringify(btns));
t('两个按钮都在', btns && btns.both);
t('在同一行（top 相同）', btns && btns.sameRow);
t('尺寸小（<=36px）', btns && btns.small, btns ? btns.w + 'x' + btns.h : '');
t('在标题栏里，不占整行', btns && btns.inHeader);

console.log('=== 2. 导入条目 ===');
const inp = await page.$('#wbs-import-file');
await inp.uploadFile(entryFile);
await sleep(2000);
const after = await page.evaluate(async () => {
  const { wb, chars } = await import('./js/db.js');
  const cs = await chars.all();
  const zi = cs.find(c => c.name === '阿紫');
  const s = await wb.solo(zi.id);
  return s ? s.entries.map(e => e.title) : [];
});
console.log('   ' + JSON.stringify(after));
t('导入了 2 条', after.length === 2, JSON.stringify(after));
t('标题正确', after.includes('隙间') && after.includes('蓝'));
const listTxt = await page.evaluate(() => document.querySelector('#wbs-list').textContent);
t('列表渲染出来了', listTxt.includes('隙间'), listTxt.slice(0,40));

console.log('=== 2.5 导出 → 导入往返：15 个字段一个不少 ===');
// 判据只靠数据，不靠界面：直接调 buildCardV2 拿导出产物，再喂回 entriesFromList。
// 这样测的是真正的「导出→导入」双向链路，也不依赖浏览器里能不能拿到下载文件。
const rt = await page.evaluate(async () => {
  const { buildCardV2, entriesFromList } = await import('/js/charcard.js');
  const before = [{
    id: 'rt1', title: '隙间', keys: ['隙间', '空间裂隙'], content: '隙间是紫开的空间裂隙。', on: true,
    pos: 'atdepth', depth: 2, secondary: ['紫'], logic: 3, selective: true,
    prob: 60, caseSensitive: true, wholeWords: true, order: 55, useRegex: true, excludeKeys: ['境界'],
  }];
  const card = buildCardV2({ name: '往返测试' }, before);
  const exported = card.data.character_book.entries[0];
  const back = entriesFromList(card.data.character_book.entries)[0] || {};
  return { exported, back, exportKeys: Object.keys(exported) };
});
console.log('   导出后的条目键: ' + JSON.stringify(rt.exportKeys));
console.log('   导回来的条目:   ' + JSON.stringify(rt.back));
const B = {
  title: '隙间', keys: ['隙间', '空间裂隙'], content: '隙间是紫开的空间裂隙。', on: true,
  pos: 'atdepth', depth: 2, secondary: ['紫'], logic: 3, selective: true,
  prob: 60, caseSensitive: true, wholeWords: true, order: 55, useRegex: true, excludeKeys: ['境界'],
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
for (const k of Object.keys(B)) {
  const got = rt.back[k];
  t('往返保住 ' + k, eq(got, B[k]), '来 ' + JSON.stringify(B[k]) + ' / 回 ' + JSON.stringify(got));
}
// 机制 B：样本覆盖度。上面那轮只证明「样本里的键都回来了」，
// 证明不了「样本本身是全的」—— 样本少写一个键，那轮照样全绿。
// out.push 是条件写入（wholeWords/prob/order 等不满足条件就不写），
// 所以拿【产出键数】和【样本键数】对一遍，少一个就红。
t('样本覆盖全部业务键（角色卡路径）', Object.keys(rt.back).length === Object.keys(B).length,
  '产出 ' + Object.keys(rt.back).length + ' / 样本 ' + Object.keys(B).length);

console.log('=== 2.6 条目导出 → 导入往返：15 个字段一个不少 ===');
// ⚠️ 这条路和上面 2.5【不是同一条】：角色卡导出走 buildCardV2（写外部名 + extensions），
//    条目导出（app.js:7583）写的是【内部形状】—— JSON.stringify 出来的就是库里的条目，
//    字段名是 secondary / logic / prob / wholeWords / excludeKeys 这一套。
//    只测角色卡那条路，条目这条路就会在零覆盖下烂掉。
const rtE = await page.evaluate(async () => {
  const { entriesFromList } = await import('/js/charcard.js');
  const inner = [{
    title: '条目甲', keys: ['甲'], content: '内容甲', on: true,
    pos: 'atdepth', depth: 3, secondary: ['乙'], logic: 2, selective: true,
    prob: 40, caseSensitive: true, wholeWords: true, order: 77, useRegex: true, excludeKeys: ['丙'],
    // ST 的 8 档里 2/3/5/6/7（AN 前后 / EM 前后 / outlet）我们执行不了，
    // 导入时把原值记在 origPos —— 往返不能丢，否则「曾经是什么档」这条信息就没了。
    origPos: 2,
  }];
  // 与 app.js:7583 同一个形状
  const payload = JSON.parse(JSON.stringify({ version: 1, kind: 'worldbook-entries', exportedAt: 1, name: 'x', entries: inner }));
  const back = entriesFromList(payload.entries)[0] || {};
  return { back, exportedKeys: Object.keys(payload.entries[0]) };
});
console.log('   条目导出的键: ' + JSON.stringify(rtE.exportedKeys));
console.log('   导进来的条目: ' + JSON.stringify(rtE.back));
const BE = {
  title: '条目甲', keys: ['甲'], content: '内容甲', on: true,
  pos: 'atdepth', depth: 3, secondary: ['乙'], logic: 2, selective: true,
  prob: 40, caseSensitive: true, wholeWords: true, order: 77, useRegex: true, excludeKeys: ['丙'],
  origPos: 2,
};
for (const k of Object.keys(BE)) {
  t('条目往返保住 ' + k, eq(rtE.back[k], BE[k]), '来 ' + JSON.stringify(BE[k]) + ' / 回 ' + JSON.stringify(rtE.back[k]));
}
t('样本覆盖全部业务键（条目路径）', Object.keys(rtE.back).length === Object.keys(BE).length,
  '产出 ' + Object.keys(rtE.back).length + ' / 样本 ' + Object.keys(BE).length);

console.log('=== 3. 重复导入会跳过，不灌副本 ===');
const inp2 = await page.$('#wbs-import-file');
await inp2.uploadFile(entryFile);
await sleep(2000);
const after2 = await page.evaluate(async () => {
  const { wb, chars } = await import('./js/db.js');
  const cs = await chars.all();
  const zi = cs.find(c => c.name === '阿紫');
  return ((await wb.solo(zi.id)) || {entries:[]}).entries.length;
});
t('还是 2 条（没重复灌）', after2 === 2, 'n='+after2);

console.log('=== 4. 条目页也有这两个按钮 ===');
await page.evaluate(() => document.getElementById('btn-wbs-back').click()); await sleep(700);
await page.evaluate(() => document.getElementById('btn-wb-global').click()); await sleep(900);
await page.evaluate(() => document.getElementById('btn-wb-newgroup').click()); await sleep(800);
await page.evaluate(() => {
  document.querySelector('#pk-list .pick-row').click();
  document.querySelector('#pk-name').value = '测试组';
});
await page.evaluate(() => document.getElementById('modal-ok').click()); await sleep(1500);
await page.evaluate(() => document.querySelector('#wb-group-list .wb-group .wg-body').click());
await sleep(1000);
const eBtns = await page.evaluate(() => ({
  imp: !!document.getElementById('btn-wbe-import'),
  exp: !!document.getElementById('btn-wbe-export'),
  cust: !!document.getElementById('btn-wbe-custom'),
  sameRow: (() => {
    const i = document.getElementById('btn-wbe-import'), c = document.getElementById('btn-wbe-custom');
    return i && c ? Math.abs(i.getBoundingClientRect().top - c.getBoundingClientRect().top) < 4 : false;
  })(),
}));
console.log('   ' + JSON.stringify(eBtns));
t('条目页也有导入导出', eBtns.imp && eBtns.exp);
t('和「组列自定义」同一行', eBtns.sameRow);
t('组列自定义按钮还在', eBtns.cust);

console.log('=== 5. 完全没条目时导出给提示，不崩 ===');
await page.evaluate(() => document.getElementById('btn-wbe-export').click());
await sleep(900);
const toast = await page.evaluate(() => { const el = document.getElementById('toast'); return el && !el.classList.contains('hidden') ? el.textContent : ''; });
t('提示还没有条目', /还没有条目/.test(toast), toast);

console.log('\nJS 错误: ' + (errs.length ? errs.join(' | ') : '无'));
t('无 JS 报错', errs.length === 0, errs.join(' | '));
console.log('\n结果: pass='+pass+' fail='+fail);
await browser.close(); server.close();
process.exit(fail?1:0);
