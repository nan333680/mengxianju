// e2e-r62.mjs —— 0.6.0.3（R62）：线级状态快照（linestate）的 diff / load / restore 语义
//
// 锁的是「平行宇宙」的本体：
//   · lsDiff / lsApply：条目级 add / remove / patch，能表删除；memSummed 这类 id 数组按元素增删（不整块）
//   · lsRecordAt / lsLoad / lsRestore：base + 逐条 diff 的回放；删除后不能复活
//   · 跟线 / 不跟线的键白名单（clock / psyche / wbSnap 跟线；lastPick / unarch / draft 不跟）
//   · app 接入源码断言（快照钩子、世界书三处读取用 wbSnap）
import puppeteer from 'puppeteer-core';
import http from 'http'; import fs from 'fs'; import path from 'path';
const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = R + '/www';
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8' };
let pass = 0, fail = 0;
const t = (n, ok, ex) => { if (ok) { pass++; console.log('  OK   ' + n); } else { fail++; console.log('  FAIL ' + n + (ex !== undefined ? '  -> ' + JSON.stringify(ex) : '')); } };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  const f = path.join(WWW, p);
  if (!fs.existsSync(f)) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 120000,
  args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = []; page.on('pageerror', e => errs.push(e.message));
// CI 是 en-US：钉住 zh-CN，避免界面语言漂移影响断言。
await page.evaluateOnNewDocument(() => {
  Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true });
  Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh'], configurable: true });
});
await page.goto('http://127.0.0.1:' + port + '/', { waitUntil: 'networkidle0', timeout: 40000 });
await new Promise(r => setTimeout(r, 800));

console.log('=== 1. lsDiff / lsApply 纯函数：条目级 diff（能表删除） ===');
const r1 = await page.evaluate(async () => {
  const LS = await import('/js/linestate.js');
  const prev = { kv: { a: 1, arr: ['1', '2'], same: 'x' }, mem: { m1: { id: 'm1', text: 'a' }, m2: { id: 'm2', text: 'b' } }, sc: {} };
  const cur  = { kv: { a: 2, arr: ['2', '3'], same: 'x' }, mem: { m1: { id: 'm1', text: 'A' }, m3: { id: 'm3', text: 'c' } }, sc: { s1: { id: 's1' } } };
  const d = LS.lsDiff(prev, cur);
  const st = JSON.parse(JSON.stringify(prev)); LS.lsApply(st, d);
  const canon = (v) => Array.isArray(v) ? v.map(canon) : (v && typeof v === 'object' ? (() => { const o = {}; for (const k of Object.keys(v).sort()) o[k] = canon(v[k]); return o; })() : v);
  const d0 = LS.lsDiff(cur, JSON.parse(JSON.stringify(cur)));
  return {
    setA: d.kv.set.a, arrAdd: d.kv.arrAdd.arr, arrDel: d.kv.arrDel.arr,
    arrWhole: Object.prototype.hasOwnProperty.call(d.kv.set, 'arr'), sameWhole: Object.prototype.hasOwnProperty.call(d.kv.set, 'same'),
    memSetM1: d.mem.set.m1 && d.mem.set.m1.text, memSetM3: !!(d.mem.set.m3), memDel: d.mem.del,
    scSet: !!d.sc.set.s1, eq: JSON.stringify(canon(st)) === JSON.stringify(canon(cur)),
    empty: Object.keys(d0.kv.set).length + d0.kv.del.length + Object.keys(d0.kv.arrAdd).length + Object.keys(d0.kv.arrDel).length + Object.keys(d0.mem.set).length + d0.mem.del.length + Object.keys(d0.sc.set).length + d0.sc.del.length
  };
});
t('kv 标量改了 → set.a = 2', r1.setA === 2, r1.setA);
t('id 数组按元素 add（arrAdd.arr = [3]）', JSON.stringify(r1.arrAdd) === JSON.stringify(['3']), r1.arrAdd);
t('id 数组按元素 del（arrDel.arr = [1]）', JSON.stringify(r1.arrDel) === JSON.stringify(['1']), r1.arrDel);
t('★ 不拿 arr 整块值当 diff', r1.arrWhole === false, r1.arrWhole);
t('没变的 kv 不进 diff（same 不设）', r1.sameWhole === false);
t('memories 条目级 set（m1 改成 text A）', r1.memSetM1 === 'A');
t('memories 新增 m3 进 set', r1.memSetM3 === true);
t('★ memories 删除进 del（m2）', Array.isArray(r1.memDel) && r1.memDel.includes('m2'), r1.memDel);
t('scenes 新增进 set', r1.scSet === true);
t('★ lsApply 后 === 新状态（含删除）', r1.eq === true);
t('完全相同 → 空 diff', r1.empty === 0, r1.empty);

console.log('=== 2. 跟线 / 不跟线的键 ===');
const r2 = await page.evaluate(async () => {
  const LS = await import('/js/linestate.js');
  const c = 'cid-x';
  return {
    clock: LS.isLineKvKey('clock:' + c, c), clockReal: LS.isLineKvKey('clock:' + c + ':real', c),
    psyche: LS.isLineKvKey('psyche:' + c + ':sp1', c), wb: LS.isLineKvKey('wbSnap:' + c, c),
    threads: LS.isLineKvKey('threads:' + c, c), hist: LS.isLineKvKey('histWin:' + c, c),
    lastPick: LS.isLineKvKey('lastPick:' + c, c), unarch: LS.isLineKvKey('unarch:' + c, c),
    draft: LS.isLineKvKey('draft:' + c, c), branch: LS.isLineKvKey('branch:' + c, c),
    otherChar: LS.isLineKvKey('clock:other', c)
  };
});
t('clock 跟线', r2.clock === true && r2.clockReal === true);
t('psyche（含群聊三段键）跟线', r2.psyche === true);
t('★ wbSnap（世界书支内快照）跟线', r2.wb === true);
t('threads / histWin 跟线', r2.threads === true && r2.hist === true);
t('lastPick / unarch / draft / branch 不跟线', r2.lastPick === false && r2.unarch === false && r2.draft === false && r2.branch === false, r2);
t('别的角色的键不算我的', r2.otherChar === false);

console.log('=== 3. IDB 真家伙：base + diff 回放 / 删除不复活 / restore ===');
const r3 = await page.evaluate(async () => {
  const LS = await import('/js/linestate.js');
  const DB = await import('/js/db.js');
  const c = 'lsr62', now = Date.now();
  await DB.msgs.add({ id: 'lsnode1', charId: c, role: 'user', content: 'node1', ts: now, parentId: '' });
  await DB.msgs.add({ id: 'lsnode2', charId: c, role: 'user', content: 'node2', ts: now + 1, parentId: 'lsnode1' });
  await DB.kv.set('clock:' + c, { day: 1, phase: 'morning', season: 'spring', weather: 'clear', locked: false });
  await DB.kv.set('wbSnap:' + c, [{ title: 'T', entries: [{ id: 'e1', content: 'x', keys: ['k'] }] }]);
  await DB.mem.add({ id: 'lsm1', charId: c, text: '记忆一', kind: 'fact', status: 'active', ts: now, createdAt: now });
  await LS.lsRecordAt(c, 'lsnode1');
  const r1 = await DB.kv.get('lsRec:' + c + ':lsnode1', null);
  const s1 = await LS.lsLoad(c, 'lsnode1');
  // 改：clock 2、删 lsm1、加 lsm2、worldbook 加 e2、threads 加一条
  await DB.kv.set('clock:' + c, { day: 2, phase: 'morning', season: 'spring', weather: 'clear', locked: false });
  await DB.mem.rawDelMany(['lsm1']);
  await DB.mem.add({ id: 'lsm2', charId: c, text: '记忆二', kind: 'fact', status: 'active', ts: now + 2, createdAt: now + 2 });
  await DB.kv.set('wbSnap:' + c, [{ title: 'T', entries: [{ id: 'e1', content: 'x' }, { id: 'e2', content: 'y' }] }]);
  await DB.kv.set('threads:' + c, [{ id: 't1', text: '伏笔' }]);
  await LS.lsRecordAt(c, 'lsnode2');
  const r2 = await DB.kv.get('lsRec:' + c + ':lsnode2', null);
  const s2 = await LS.lsLoad(c, 'lsnode2');
  const c2 = s2 && s2.kv['clock:' + c];
  const mem2 = s2 ? Object.keys(s2.mem) : [];
  const wb2 = s2 && s2.kv['wbSnap:' + c];
  const wbCount = (a) => (Array.isArray(a) ? a.reduce((n, b) => n + ((b && b.entries) || []).length, 0) : -1);
  await LS.lsRestore(c, 'lsnode1');
  const c3 = await DB.kv.get('clock:' + c, null);
  const mem3 = (await DB.mem.list(c)).map(m => m.id);
  const wb3 = await DB.kv.get('wbSnap:' + c, null);
  const th3 = await DB.kv.get('threads:' + c, null);
  return { base: !!(r1 && r1.base), r1hasPrev: !!(r1 && r1.prev), r2prev: r2 && r2.prev,
    r2setClock: r2 && r2.d && r2.d.kv.set && r2.d.kv.set['clock:' + c] && r2.d.kv.set['clock:' + c].day,
    r2hasThreads: !!(r2 && r2.d && r2.d.kv.set && r2.d.kv.set['threads:' + c]),
    r2memdel: r2 && r2.d && r2.d.mem.del, r2memset: r2 && r2.d && Object.keys(r2.d.mem.set || {}),
    s2clock: c2 && c2.day, s2mem: mem2, s2wb: wbCount(wb2), s1clock: s1 && s1.kv['clock:' + c].day,
    afterClock: c3 && c3.day, afterMem: mem3, afterWb: wbCount(wb3), afterThreads: th3,
  };
});
t('节点1 是全量 base（没有 prev）', r3.base === true && r3.r1hasPrev === false, r3);
t('节点2 是 diff：prev = 节点1', r3.r2prev === 'lsnode1');
t('★ diff 里有 clock day=2', r3.r2setClock === 2, r3.r2setClock);
t('★ 新加的 threads 进 diff', r3.r2hasThreads === true);
t('★ memories 删除在 diff 的 del 里（lsm1）', Array.isArray(r3.r2memdel) && r3.r2memdel.includes('lsm1'), r3.r2memdel);
t('★ memories 新增在 diff 的 set 里（lsm2）', Array.isArray(r3.r2memset) && r3.r2memset.includes('lsm2'), r3.r2memset);
t('回放后 clock day=2', r3.s2clock === 2, r3.s2clock);
t('★ 回放后 lsm1 已删除、lsm2 在（删除不复活）', !r3.s2mem.includes('lsm1') && r3.s2mem.includes('lsm2'), r3.s2mem);
t('回放后 worldbook 快照有 2 条', r3.s2wb === 2, r3.s2wb);
t('节点1 的当时 clock 是 day=1', r3.s1clock === 1, r3.s1clock);
t('★ lsRestore 回节点1：clock 回到 day=1', r3.afterClock === 1, r3.afterClock);
t('★ lsRestore 回节点1：lsm1 回来了、lsm2 没了', r3.afterMem.includes('lsm1') && !r3.afterMem.includes('lsm2'), r3.afterMem);
t('★ lsRestore 回节点1：worldbook 快照回到 1 条', r3.afterWb === 1, r3.afterWb);
t('★ lsRestore 回节点1：threads 也退回去了', r3.afterThreads === null || r3.afterThreads === undefined, r3.afterThreads);

console.log('=== 4. 源码接入：快照钩子 / 世界书三处读用 wbSnap / wbLoad-save 走快照 ===');
const appSrc = fs.readFileSync(path.join(WWW, 'js', 'app.js'), 'utf8');
t('send 里 um 后 lsRecordAt', appSrc.indexOf('lsRecordAt(myCharId, um.id)') >= 0);
t('tail setLeaf 后 lsRecordAt', appSrc.indexOf('lsRecordAt(myCharId, _tail)') >= 0);
t('runMemTasks 收尾 lsRecordLeaf', appSrc.indexOf('finally(() => { lsRecordLeaf(myCharId)') >= 0);
t('gotoBranch 有 lsRestoreIfAny + lsBaselineIfMissing', appSrc.indexOf('lsRestoreIfAny(curCharId, leaf)') >= 0 && appSrc.indexOf('lsBaselineIfMissing(curCharId, leaf)') >= 0);
t('记叶后 loadClock（恢复 clockState）', appSrc.indexOf('if (await lsRestoreIfAny(curCharId, leaf)) await loadClock(curCharId)') >= 0);
t('worldbookHits / const / sceneHits 三处都读 wbSnapGet', (appSrc.match(/const _wbSnap = await wbSnapGet\(charId\);/g) || []).length >= 3, (appSrc.match(/wbSnapGet\(/g) || []).length);
t('wbLoadEntries 的 solo 走 wbSnapGet', /async function wbLoadEntries[\s\S]{0,500}wbSnapGet\(ctx\.id\)/.test(appSrc));
t('wbSaveEntries 的 solo 写 wbSnap', /async function wbSaveEntries[\s\S]{0,700}wbSnap:' \+ ctx\.id/.test(appSrc));
t('lineStateNow 前有 wbSnap provider 的钩子', appSrc.indexOf('setLineStateWorldbookProvider(wbSnapEnsure)') >= 0);
t('★ 组里有人有 wbSnap 时组书编辑被挡（wbSnapMembersOfGroup 两处：保存 + 横幅）', (appSrc.match(/wbSnapMembersOfGroup/g) || []).length >= 3, (appSrc.match(/wbSnapMembersOfGroup/g) || []).length);
t('★ 挡掉时给说明（只读基底 → 去「世界书 → 单独角色」改）', appSrc.indexOf('组书现在只是原组书（只读基底）') >= 0 && appSrc.indexOf('世界书 → 单独角色 → 那个角色') >= 0);

t('无 pageerror', errs.length === 0, errs.slice(0, 3));
console.log('');
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
await browser.close(); server.close();
process.exit(fail ? 1 : 0);