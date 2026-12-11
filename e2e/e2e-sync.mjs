import puppeteer from 'puppeteer-core';
import http from 'http';
import fs from 'fs';
import path from 'path';

// 门2 契约的手机端验证：双凭证（配对码 / syncKey）、401 分两种、413 减量且不沉默。
// 假桌面端按 docs/跨端约定.md 第八节实现，会记录每一次请求的形状。
//
// ⚠️ 验不了的：真扫码插件、真桌面端、真网络栈下的 32MB 峰值（单独用 node 压）。

const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = R + '/www';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.png':'image/png' };

const PAIR1 = 'PAIRTOKEN1', PAIR2 = 'PAIRTOKEN2', PAIR3 = 'PAIRTOKEN3';
const KEYS = { [PAIR1]: 'a'.repeat(64), [PAIR2]: 'b'.repeat(64), [PAIR3]: 'c'.repeat(64) };

// 假桌面端的状态机
const desk = { hits: [], usedPairs: new Set(), revoked: false, maxBytes: 0, keyOfPair: KEYS };
const merged = {
  v: 1, at: Date.now(),
  chars: [{ id: 'c1', name: '测试角色', updatedAt: 1000 }],
  msgs: { c1: [
    { id: 'm1', charId: 'c1', role: 'user', content: '你好', parentId: '', ts: 1000 },
    { id: 'm2', charId: 'c1', role: 'bot', content: '在', parentId: 'm1', ts: 2000 },
  ]},
  kv: [{ k: 'branch:c1', v: 'm2' }],
};

const dsrv = http.createServer((req, res) => {
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type, x-mxj-sync-key',
    'access-control-allow-methods': 'POST, OPTIONS',
  };
  const send = (code, obj) => {
    res.writeHead(code, Object.assign({ 'content-type': 'application/json; charset=utf-8' }, cors));
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  // 模拟「桌面端本地接口断了 / 网线掉了」：直接掐 socket，让 fetch 在【网络层】抛错，
  // 而不是返回一个 4xx/5xx。这两条在 connSyncNow 里走的是完全不同的分支
  // （catch 而不是 !res.ok），Q3 最可能就是这一类 —— 必须单独验。
  if (desk.dead) { req.destroy(); return; }
  const u = new URL(req.url, 'http://x');
  if (req.method !== 'POST' || u.pathname !== '/mxj/sync') return send(404, { ok: false, error: 'unknown-route' });

  const pairTok = u.searchParams.get('t') || '';
  const hdrKey = req.headers['x-mxj-sync-key'] || '';
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    desk.hits.push({ pairTok: pairTok || null, hdrKey: hdrKey || null, bytes: body.length });
    let parsed = null;
    try { parsed = JSON.parse(body); } catch (e) { return send(400, { ok: false, error: 'bad-json' }); }
    if (!parsed || !parsed.snapshot) return send(400, { ok: false, error: 'missing-snapshot' });

    // header 优先；两个都给时 ?t= 不消耗
    if (hdrKey) {
      const live = Object.values(KEYS);
      if (desk.revoked || !live.includes(hdrKey)) {
        return send(401, { ok: false, error: 'bad-or-expired-syncKey' });
      }
    } else {
      if (!pairTok || desk.usedPairs.has(pairTok) || !KEYS[pairTok]) {
        return send(401, { ok: false, error: 'bad-or-used-token' });
      }
    }
    if (desk.maxBytes && body.length > desk.maxBytes) {
      // 门3：413 不消耗凭证，可以减量重发
      return send(413, { ok: false, error: 'payload-too-large', capMB: 8, hint: '用 snapshot({limit}) 减量' });
    }
    if (pairTok && !hdrKey) {
      desk.usedPairs.add(pairTok);      // 配对那一发才消耗
      return send(200, { ok: true, stats: { msgsAdded: 2, kvWritten: 1 }, merged, syncKey: KEYS[pairTok], syncKeyExpiresAt: Date.now() + 30 * 864e5 });
    }
    send(200, { ok: true, stats: { msgsAdded: 0, kvWritten: 0 }, merged });
  });
});
await new Promise((r) => dsrv.listen(0, '127.0.0.1', r));
const dport = dsrv.address().port;

const ssrv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(WWW, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('404'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
  res.end(fs.readFileSync(f));
});
await new Promise((r) => ssrv.listen(0, '127.0.0.1', r));
const sport = ssrv.address().port;

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'] });
const page = await browser.newPage();
await page.evaluateOnNewDocument(() => { Object.defineProperty(navigator, 'language', { get: () => 'zh-CN', configurable: true }); });
await page.setViewport({ width: 393, height: 851, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));

let pass = 0, fail = 0;
const t = (n, ok, ex) => { if (ok) { pass++; console.log('  OK   ' + n + (ex ? '  [' + ex + ']' : '')); } else { fail++; console.log('  FAIL ' + n + (ex ? '  [' + ex + ']' : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const st = () => page.evaluate(() => {
  const b = document.querySelector('#btn-conn-sync');
  const w = document.querySelector('#conn-sync-why');
  const s = document.querySelector('#conn-sync-status');
  const cs = document.querySelector('#conn-status');
  return {
    disabled: b ? b.disabled : null,
    why: w ? (w.textContent || '').trim() : null,
    whyHidden: w ? w.classList.contains('hidden') : null,
    status: s ? (s.textContent || '').trim() : null,
    statusHidden: s ? s.classList.contains('hidden') : null,
    connStatus: cs ? (cs.textContent || '').trim() : null,
  };
});
const keys = () => page.evaluate(() => ({
  key: localStorage.getItem('mxj.sync.key'),
  host: localStorage.getItem('mxj.sync.host'),
  partial: localStorage.getItem('mxj.sync.partial'),
}));
const pair = async (link) => {
  await page.evaluate(() => { const i = document.querySelector('#conn-url'); if (i) i.value = ''; });
  await page.type('#conn-url', link);
  await page.click('#btn-conn-save'); await sleep(500);
};
const enterConnect = async () => {
  await page.click('#btn-settings'); await sleep(350);
  await page.click('#drawer-menu [data-wb-drawer="connect"]'); await sleep(500);
};

await page.goto('http://127.0.0.1:' + sport + '/index.html', { waitUntil: 'networkidle0' });
await page.waitForSelector('#btn-settings');
await page.evaluate(() => { localStorage.removeItem('mxj.sync.host'); localStorage.removeItem('mxj.sync.key'); localStorage.removeItem('mxj.sync.partial'); });
await enterConnect();

// ===== A 初始 =====
console.log('\n--- A 没配对 ---');
const a = await st();
t('A 同步按钮 disabled', a.disabled === true, String(a.disabled));
t('A 状态行是「未连接」', /未连接/.test(a.connStatus || ''), a.connStatus);

// ===== B 配对 + 第一次同步 =====
console.log('\n--- B 配对那一发 ---');
await pair('http://127.0.0.1:' + dport + '/mxj/sync?t=' + PAIR1);
const b0 = await st();
t('B 配对后按钮可点', b0.disabled === false, String(b0.disabled));
t('B 状态行是「还没配对」', /还没配对/.test(b0.connStatus || ''), b0.connStatus);
await page.click('#btn-conn-sync'); await sleep(1400);
const hit1 = desk.hits[0] || {};
t('B 第一发用 ?t= 配对码', hit1.pairTok === PAIR1, String(hit1.pairTok));
t('B 第一发不带 header', !hit1.hdrKey, String(hit1.hdrKey));
const k1 = await keys();
t('B syncKey 存进 localStorage', !!k1.key, String(k1.key && k1.key.slice(0, 12) + '…'));
t('B syncKey 是 64 hex', !!k1.key && /^[0-9a-f]{64}$/i.test(JSON.parse(k1.key).key), k1.key && JSON.parse(k1.key).key.slice(0, 16));
t('B token 不再留在本地', !JSON.stringify(k1).includes(PAIR1), 'ok');
const b1 = await st();
t('B 状态行变「已连接」', /已连接/.test(b1.connStatus || ''), b1.connStatus);

// ===== C 第二次同步走 header =====
console.log('\n--- C 后续同步走 header ---');
const before = desk.hits.length;
await page.click('#btn-conn-sync'); await sleep(1200);
const hit2 = desk.hits[before] || {};
t('C 第二发不带 ?t=', !hit2.pairTok, String(hit2.pairTok));
t('C 第二发带 X-MXJ-Sync-Key', !!hit2.hdrKey, hit2.hdrKey && hit2.hdrKey.slice(0, 12) + '…');
const k2 = await keys();
t('C 响应不带 syncKey 也不影响本地', JSON.parse(k2.key).key === JSON.parse(k1.key).key, 'unchanged');

// ===== D 撤销 → 401 =====
console.log('\n--- D 撤销后 401 ---');
desk.revoked = true;
const beforeD = desk.hits.length;
await page.click('#btn-conn-sync'); await sleep(1200);
const d = await st();
t('D 本地 syncKey 被真删', (await keys()).key === null, String((await keys()).key));
t('D 状态行说配对已失效', /失效|撤销/.test(d.status || ''), d.status);
t('D 不自动重试（只发了一次）', desk.hits.length - beforeD === 1, 'hits+' + (desk.hits.length - beforeD));
t('D 状态行回「还没配对」', /还没配对/.test(d.connStatus || ''), d.connStatus);
desk.revoked = false;

// ===== E 413 减量 =====
console.log('\n--- E 413 减量 ---');
await page.evaluate(async () => {
  const db = await import('/js/db.js');
  const list = [];
  for (let i = 0; i < 500; i++) {
    list.push({ id: 'x' + i, charId: 'c9', role: i % 2 ? 'bot' : 'user', parentId: i ? 'x' + (i - 1) : '', ts: 1000 + i, content: '压测内容压测内容压测内容压测内容压测内容' + i });
  }
  await db.msgs.addMany(list);
  await db.chars.put({ id: 'c9', name: '压测角色', updatedAt: 1 });
});
desk.maxBytes = 20000;
await pair('http://127.0.0.1:' + dport + '/mxj/sync?t=' + PAIR2);
const beforeE = desk.hits.length;
await page.click('#btn-conn-sync'); await sleep(2500);
const e = await st();
t('E 减量后同步成功', /只同步了最近/.test(e.status || ''), e.status);
t('E 说清了共多少条', /共 \d+ 条/.test(e.status || ''), e.status);
const mE = (e.status || '').match(/最近 (\d+) 条（共 (\d+) 条/);
t('E 发出条数小于总数', !!mE && Number(mE[1]) < Number(mE[2]), mE ? mE[1] + ' < ' + mE[2] : 'no match');
const hitsE = desk.hits.slice(beforeE);
t('E 真的重试了（多于一发）', hitsE.length > 1, hitsE.length + ' 发');
const kE = await keys();
t('E 减量后拿到了 syncKey', !!kE.key, kE.key && kE.key.slice(0, 12) + '…');
t('E 截断状态记进了 localStorage', !!kE.partial, kE.partial);

// ===== F 刷新后截断提示还在 =====
console.log('\n--- F 截断提示持久 ---');
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForSelector('#btn-settings');
await enterConnect();
const f = await st();
t('F 刷新后仍显示截断提示', /只同步了最近/.test(f.status || '') && !f.statusHidden, f.status);

// ===== G 完整同步后清掉 =====
console.log('\n--- G 完整同步清掉截断 ---');
desk.maxBytes = 0;
await page.click('#btn-conn-sync'); await sleep(2500);
const g = await st();
t('G 完整同步后状态行变成「同步完成」', /同步完成/.test(g.status || ''), g.status);
t('G 截断记录被清掉', (await keys()).partial === null, String((await keys()).partial));

// ===== H 全量太大：不 stringify 全量，直接减量 =====
console.log('\n--- H 超大库不 OOM、直接减量 ---');
await page.evaluate(async () => {
  const db = await import('/js/db.js');
  const big = '她低头看着杯子里晃动的茶光，很久没有说话。'.repeat(300).slice(0, 8000);
  const list = [];
  for (let i = 0; i < 3000; i++) list.push({ id: 'y' + i, charId: 'cH', role: 'user', parentId: '', ts: 1000 + i, content: big + i });
  await db.msgs.addMany(list);
  await db.chars.put({ id: 'cH', name: '巨大角色', updatedAt: 1 });
});
desk.maxBytes = 0;
await pair('http://127.0.0.1:' + dport + '/mxj/sync?t=' + PAIR3);
const beforeH = desk.hits.length;
await page.click('#btn-conn-sync'); await sleep(3000);
const h = await st();
t('H 超大库没有把浏览器搞崩', errs.length === 0, errs.slice(0, 2).join(' | '));
t('H 走了减量而不是硬发全量', /只同步了最近/.test(h.status || ''), h.status);
const hitsH = desk.hits.slice(beforeH);
t('H 发出去的包都远小于全量', hitsH.every((x) => x.bytes < 20 * 1048576), hitsH.map((x) => (x.bytes / 1048576).toFixed(1) + 'MB').join(' '));

// ===== I 减量同步时，被删掉的老消息必须真的从库里消失 =====
// ⚠️ 这一节和下面 J 是【读回 IndexedDB】验数据，不是看界面文案 ——
//    上一版 30 项全是「界面说了什么 + 拦到了什么请求」，正好绕开了这两个 bug。
console.log('\n--- I 减量时老消息删得掉（读回库）---');
const iRes = await page.evaluate(async () => {
  const db = await import('/js/db.js');
  const core = await import('/js/sync-core.js');
  const CID = 'cI';
  await db.chars.put({ id: CID, name: '减量角色', updatedAt: 1 });
  const list = [];
  for (let i = 0; i < 100; i++) list.push({ id: 'im' + i, charId: CID, role: i % 2 ? 'bot' : 'user', parentId: '', ts: 1000 + i, content: '老消息' + i });
  await db.msgs.addMany(list);

  // 本地快照只带最近 5 条 —— 就是 413 减量之后给 applyDelta 的那一份
  const local = await core.snapshot({ limit: 5 });
  // 对面说第 0 条删了
  const remote = {
    v: 1, at: Date.now(),
    chars: [{ id: CID, name: '减量角色', updatedAt: 1 }],
    msgs: { [CID]: list.slice(-5) },
    kv: [{ k: 'deleted:' + CID, v: { im0: 9999 } }],
  };
  const merged = core.merge(local, remote);
  const stats = await core.applyDelta(local, merged);
  const left = await db.msgs.list(CID, 0, true);
  return { stats, total: left.length, hasIm0: left.some((m) => m.id === 'im0'), snapCount: (local.msgs[CID] || []).length };
});
t('I 本地快照确实只带了 5 条（前提成立）', iRes.snapCount === 5, String(iRes.snapCount));
t('I 被 tombstone 点名的老消息真从库里删掉了', !iRes.hasIm0, '库里 ' + iRes.total + ' 条，im0 ' + (iRes.hasIm0 ? '还在' : '没了'));

// ===== J 已存在的消息不该被重写、msgsAdded 不该虚高 =====
console.log('\n--- J msgsAdded 不虚高（读回库）---');
const jRes = await page.evaluate(async () => {
  const db = await import('/js/db.js');
  const core = await import('/js/sync-core.js');
  const CID = 'cJ';
  await db.chars.put({ id: CID, name: '重写角色', updatedAt: 1 });
  const list = [];
  for (let i = 0; i < 100; i++) list.push({ id: 'jm' + i, charId: CID, role: i % 2 ? 'bot' : 'user', parentId: '', ts: 1000 + i, content: '消息' + i });
  list[50].archived = true;   // 只有本地知道的标记：对面没归档过这一条
  await db.msgs.addMany(list);

  const local = await core.snapshot({ limit: 5 });
  const remote = {
    v: 1, at: Date.now(),
    chars: [{ id: CID, name: '重写角色', updatedAt: 1 }],
    msgs: { [CID]: list.map((m) => { const c = Object.assign({}, m); delete c.archived; return c; }) },
    kv: [],
  };
  const merged = core.merge(local, remote);
  const stats = await core.applyDelta(local, merged);
  const after = await db.msgs.list(CID, 0, true);
  const jm50 = after.find((m) => m.id === 'jm50');
  return { stats, total: after.length, archivedKept: !!(jm50 && jm50.archived) };
});
t('J msgsAdded 不虚高（库里本来就是这 100 条，没有一条是新的）', jRes.stats.msgsAdded === 0, String(jRes.stats.msgsAdded));
t('J 本地归档标记没被对面那份覆盖掉', jRes.archivedKept, jRes.archivedKept ? '保住了' : '被覆盖了');
t('J 条数不变（100 进 100 出）', jRes.total === 100, String(jRes.total));

// ===== K 同步留痕：失败和成功都落盘，杀掉重开还看得到 =====
// 起因（R35 §三 D3 / R38 §四①）：2026-12-11 用户报过一次「同步失败」，
// 然后什么记录都没有 —— 桌面端日志每次启动清空，手机端那句 3 秒就没了。
// 所以这一节验的不是文案，是「下次失败能不能查到」。
// ⚠️ 三处出口都要盖：401（两支）、!res.ok、catch。只盖后两处的话 401 仍然无痕。
// 先制造一次【网络层】失败（catch 分支），这是 Q3 最可能的那一类
console.log('\n--- K0 网络层直接断 ---');
desk.dead = true;
await page.click('#btn-conn-sync'); await sleep(2000);
desk.dead = false;
const k0log = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('mxj.sync.log') || '[]'); } catch { return []; } });
// ⚠️ 要【按特征找】那一条，不能取"最后一条"：撤掉 catch 的留痕之后，
//    localStorage 里仍然躺着上一次成功/401 的记录，取最后一条的话这条断言照样绿 ——
//    负向验证时就是这么发现的（第一版写成 k0last，撤掉 logSync 它没红）。
const k0net = k0log.find((x) => Number(x.status) === 0);
t('K0 网络层抛错也留了记录（catch 分支）', !!k0net, '共 ' + k0log.length + ' 条');
t('K0 网络层抛错记 status 0，不是 401/500', !!k0net, k0net ? ('status=' + k0net.status) : '没有 status 0 的记录');
t('K0 记录里带着错误原文（不然还是查不下去）', !!k0net && String(k0net.why || '').length > 0, String((k0net || {}).why || '').slice(0, 70));

console.log('\n--- K 同步留痕 ---');
const kLog = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('mxj.sync.log') || '[]'); } catch { return []; } });
t('K 有同步记录', kLog.length >= 1, kLog.length + ' 条');
// 按 status 精确找 401 那条（理由同 K0：localStorage 里还有别的记录）
const k401 = kLog.find((x) => Number(x.status) === 401);
t('K 前面那次 401 留下了记录', !!k401, k401 ? ('at=' + k401.at) : '没有 401 记录，共 ' + kLog.length + ' 条');
t('K 401 那条标成了失败', !!k401 && k401.ok === false, k401 && String(k401.ok));
t('K 失败记录说清了是哪一种 401', !!k401 && /401/.test(String(k401.why || '')), k401 && String(k401.why || '').slice(0, 40));
const kOk = kLog.find((x) => x.ok && x.charsMerged != null);
t('K 成功那次也记了，且带合并后的角色数', !!kOk, kOk ? ('本地 ' + kOk.charsLocal + ' / 合并后 ' + kOk.charsMerged) : '没有成功记录');
// 凭证绝不能进这份记录：它是给用户复制出来贴群的
const kRaw = JSON.stringify(kLog);
t('K 记录里没有配对码', !kRaw.includes('PAIRTOKEN'), '');
t('K 记录里没有 syncKey 的值', !kRaw.includes(KEYS[PAIR1]) && !kRaw.includes(KEYS[PAIR2]), '');
t('K url 只记固定路径 /mxj/sync', kLog.every((x) => x.url === '/mxj/sync'), [...new Set(kLog.map((x) => x.url))].join(','));

// §四 第 8 条：杀掉 App 重开仍读得到。localStorage 是落盘的，
// 这里用 reload 等价模拟（同进程，但整页 JS 状态全丢，和新开一次是同一件事）。
await page.reload({ waitUntil: 'networkidle0' });
await page.waitForSelector('#btn-settings');
const kLog2 = await page.evaluate(() => { try { return JSON.parse(localStorage.getItem('mxj.sync.log') || '[]'); } catch { return []; } });
t('K reload 之后记录还在（§四 第 8 条）', kLog2.length === kLog.length, kLog.length + ' → ' + kLog2.length);

// 诊断页里看得到 —— 用户不用截图，下次自己打开就行
await page.click('#btn-settings'); await sleep(400);
await page.evaluate(() => { const b = document.querySelector('#btn-diag-open'); if (b) b.click(); });
await sleep(700);
const kDiag = await page.evaluate(() => {
  const ta = document.querySelector('#diag-log');
  const meta = document.querySelector('#diag-meta');
  return { log: ta ? ta.value : '', meta: meta ? meta.textContent : '' };
});
t('K 诊断页里能看到「同步记录」', /同步记录/.test(kDiag.log), (kDiag.log.split('\n')[0] || '').slice(0, 40));
t('K 诊断页里那条 401 标成了失败', /【失败】/.test(kDiag.log), '');
t('K 诊断页的元信息里报了同步条数', /同步：/.test(kDiag.meta), (kDiag.meta.match(/同步：[^\n]*/) || [''])[0]);

t('全程没有 JS 错误', errs.length === 0, errs.slice(0, 3).join(' | '));

await page.evaluate(() => { localStorage.removeItem('mxj.sync.host'); localStorage.removeItem('mxj.sync.key'); localStorage.removeItem('mxj.sync.partial'); });
console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
await browser.close(); dsrv.close(); ssrv.close();
process.exit(fail ? 1 : 0);
