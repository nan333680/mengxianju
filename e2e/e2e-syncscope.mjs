// e2e-syncscope.mjs —— 同步的「哪些键能出去 / 哪些能进来」。
//
// 起因（R35 §三 A–C / §四）：P0 的判据是「apiKey 不出本机」。
// 这不是理论风险：2026-12-12 在用户真实库里量到 settings 就在 kv 里，
// 里面躺着 35 个字符的 apiKey 和 57 个字符的 searchKey，而 snapshot() 走
// kv.entries() 全量，post 到对端走【明文局域网】。
//
// 这套测的是纯逻辑层（sync-core + kvscope），不起浏览器：
//   把 www/js/sync-core.js 的 `import … from '/js/db.js'` 换成桩，写进临时目录再 import。
//   ⚠️ 用的是 www 里那份【真文件】，不是复制出来的另一份 —— 复制一份就测不到真实改动了。
//
// 每条断言都能红，逐条做过负向验证（撤掉对应的那行 → 必须红）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { readCode } from './e2e-src.mjs';

const R = path.resolve(import.meta.dirname, '..').split(path.sep).join('/');
const WWW = R + '/www';

let pass = 0, fail = 0;
const t = (n, ok, ex = '') => {
  if (ok) { pass++; console.log('  OK   ' + n + (ex ? '  [' + ex + ']' : '')); }
  else { fail++; console.log('  FAIL ' + n + (ex ? '  [' + ex + ']' : '')); }
};

// ── 造一份「可 import 的」sync-core ──
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'mxj-syncscope-'));
const srcCore = fs.readFileSync(WWW + '/js/sync-core.js', 'utf8');
const patched = srcCore.replace(
  /^import \{ chars, msgs, kv \} from '\/js\/db\.js'\s*$/m,
  [
    // ⚠️ 用 Proxy 而不是 `const { chars } = globalThis.__store`：
    //    后者在【模块顶层】求值，那时下面的用例还没把 __store 装上去，直接崩。
    //    Proxy 每次访问现取，用例之间换一套桩也能生效。
    'const chars = new Proxy({}, { get: (_, k) => globalThis.__store.chars[k] });',
    'const msgs = new Proxy({}, { get: (_, k) => globalThis.__store.msgs[k] });',
    'const kv = new Proxy({}, { get: (_, k) => globalThis.__store.kv[k] });',
  ].join('\n')
);
if (patched === srcCore) {
  console.log('  FAIL 找不到 db.js 的 import 行 —— 桩没换上，后面的断言全部无意义');
  console.log('\n汇总: 通过 ' + pass + ' / 失败 ' + (fail + 1) + ' / 共 ' + (pass + fail + 1) + ' 条');
  process.exit(1);
}
// ⚠️ 临时目录里放一个 package.json 定成 ESM，否则 node 会按 CJS 解析这些 .js
//    （它认得 `export` 语法会自己重解析，但每次都打一行警告，日志里很难看）。
fs.writeFileSync(TMP + '/package.json', '{"type":"module"}');
// sync-core 里 import 的是 './kvscope.js'，所以【同名】拷过来，别改成 .mjs。
fs.writeFileSync(TMP + '/sync-core.js', patched);
fs.copyFileSync(WWW + '/js/kvscope.js', TMP + '/kvscope.js');
const core = await import(pathToFileURL(TMP + '/sync-core.js').href);

// ── 桩：一张「像真实库那样脏」的 kv ──
const mkStore = () => {
  const writes = [];
  const charWrites = [];
  return {
    kvStore: [
      { k: 'settings', v: { apiKey: 'sk-leak-12345678', searchKey: 'tvly-leak-abcdefgh', model: 'x' } },
      { k: 'branch:c1', v: 'm1' },
      { k: 'deleted:c1', v: { m2: 1700000000000 } },
      { k: 'draft:c1', v: '打了一半的话' },
      { k: 'lastCharId', v: 'c1' },
      { k: 'bgImg', v: 'data:image/png;base64,' + 'A'.repeat(64) },
      { k: 'stRegex', v: '[{"name":"x"}]' },
      { k: 'memRolling:c1', v: '滚动摘要' },
      { k: 'pose:c1', v: '衣着：白裙' },
      { k: 'sendCount', v: 42 },
      { k: 'memTidyBackup:x', v: '临时快照' },
    ],
    charsList: [{ id: 'c1', name: '手机版', avatar: 'data:image/png;base64,AAAA' }],
    writes, charWrites,
  };
};

let st = mkStore();
globalThis.__store = {
  chars: { all: async () => st.charsList.slice(), put: async (c) => { st.charWrites.push(c); }, get: async (id) => st.charsList.find(x => x.id === id) || null },
  msgs: { list: async () => [], allIds: async () => ['m1'], del: async () => {}, addMany: async () => {} },
  kv: {
    entries: async () => st.kvStore.slice(),
    set: async (k, v) => { st.writes.push([k, v]); },
    get: async (k, d) => { const e = st.kvStore.find(x => x.k === k); return e ? e.v : d; },
  },
};

// ══════════════════════════════════════════════════════════════
console.log('== A. snapshot() 的出口（§四 1 / 2）==');
const snap = await core.snapshot();
const keys = snap.kv.map((e) => e.k);
const has = (k) => keys.includes(k);

t('A1 出口里没有 settings（P0：apiKey 不出本机）', !has('settings'));
t('A2 出口里没有 draft:（打了一半的字，本机事）', !has('draft:c1'));
t('A3 出口里没有 lastCharId（本机打开哪个角色）', !has('lastCharId'));
t('A4 出口里没有 bgImg（dataURL，明文传私人背景图）', !has('bgImg'));
t('A5 出口里没有 memTidyBackup（"撤销上次整理"的临时快照，跨设备没意义）', !has('memTidyBackup:x'));
t('A6 出口里【有】branch:<id>（守"滤过头"：漏了它屏幕上的对话会变）', has('branch:c1'));
t('A7 出口里【有】deleted:<id>（tombstone 必须放行，否则删了又回来）', has('deleted:c1'));
t('A8 出口里【有】stRegex（体积小、用户逐条开过的设置）', has('stRegex'));
t('A9 出口里【有】memRolling:<id>（滚动摘要就是她的记忆）', has('memRolling:c1'));
t('A10 出口里【有】pose:<id>（她此刻的样子）', has('pose:c1'));
// 这一条守的是「别只挡 apiKey 那个字符串」：settings 整个键都不许出去，
// 将来它里面多了别的凭证也一起挡掉了。
t('A11 出口里没有任何键的值带 sk-（逐值扫一遍，不只看键名）', !JSON.stringify(snap.kv).includes('sk-'));

// ══════════════════════════════════════════════════════════════
console.log('== B. merge() 的入口（§四 6 / 7）==');
// 旧版手机（版本错配期）推上来的快照里 kv 仍是全量
const R_dirty = {
  chars: [], msgs: {}, kv: [
    { k: 'settings', v: { apiKey: 'sk-leak-12345678' } },
    { k: 'draft:c1', v: 'x' },
    { k: 'deleted:c1', v: { m2: 1700000000000 } },
    { k: 'branch:c1', v: 'm1' },
  ],
};
const L_clean = { chars: [], msgs: {}, kv: [{ k: 'branch:c1', v: 'm1' }] };
const m1 = core.merge(L_clean, R_dirty);
const mk1 = m1.kv.map((e) => e.k);
t('B1 脏快照进来后，结果里没有 settings（入口挡住了）', !mk1.includes('settings'));
t('B2 脏快照进来后，结果里没有 draft:', !mk1.includes('draft:c1'));
t('B3 结果里【还有】deleted:（入口过滤没把 tombstone 一起滤掉）', mk1.includes('deleted:c1'));
t('B4 结果里【还有】branch:（入口过滤没滤过头）', mk1.includes('branch:c1'));

// §四 7：本机库在旧版里已经被污染过 —— merge 不许顺手把它删掉
const L_dirty = { chars: [], msgs: {}, kv: [{ k: 'settings', v: { apiKey: 'LOCAL-ONLY' } }, { k: 'sendCount', v: 42 }] };
const m2 = core.merge(L_dirty, { chars: [], msgs: {}, kv: [] });
const mk2 = m2.kv.map((e) => e.k);
t('B5 merge 不删本地已有的 settings（守"只滤 R 不滤 L"）', mk2.includes('settings'));
t('B6 merge 不删本地已有的 sendCount（同上）', mk2.includes('sendCount'));
t('B7 本地那份 settings 的值没被改写', JSON.stringify((m2.kv.find(e => e.k === 'settings') || {}).v || {}).includes('LOCAL-ONLY'));

// ══════════════════════════════════════════════════════════════
console.log('== C. applyDelta() 的写入（§四 3 / 6b）==');
// §四 3：空 avatar 不许抹掉本机已有的
st = mkStore(); globalThis.__store.chars.put = async (c) => { st.charWrites.push(c); };
await core.applyDelta(
  { chars: [{ id: 'c1', name: '桌面版', avatar: 'A.png' }], msgs: {}, kv: [] },
  { chars: [{ id: 'c1', name: '手机版', avatar: '' }], msgs: {}, kv: [] }
);
const cw = st.charWrites[0] || {};
t('C1 传入空 avatar 时，本机头像没被抹掉', cw.avatar === 'A.png', JSON.stringify(cw));
t('C2 其余字段照常更新（不是整条不写）', cw.name === '手机版', 'name = ' + cw.name);
// 两端【都有】头像时用传来的那个。⚠️ 这条守的是「别把 keepAvatar 写成本机永远赢」：
//   只测「本机没头像」那种场景的话，第一分支（incoming.avatar 有值）永远先命中，
//   后面两条分支写错了也测不出来 —— 实测过，第一版这里就是个假绿。
st = mkStore();
await core.applyDelta(
  { chars: [{ id: 'c1', name: '桌面版', avatar: 'A.png' }], msgs: {}, kv: [] },
  { chars: [{ id: 'c1', name: '手机版', avatar: 'B.png' }], msgs: {}, kv: [] }
);
t('C2b 两端都有头像 → 用【传来的】（本机不是永远赢）', (st.charWrites[0] || {}).avatar === 'B.png', 'avatar = ' + (st.charWrites[0] || {}).avatar);
// 本机没有头像、传来有 → 用传来的
st = mkStore();
await core.applyDelta(
  { chars: [{ id: 'c1', name: '桌面版' }], msgs: {}, kv: [] },
  { chars: [{ id: 'c1', name: '手机版', avatar: 'B.png' }], msgs: {}, kv: [] }
);
t('C3 本机没头像、传来有 → 用传来的', (st.charWrites[0] || {}).avatar === 'B.png', 'avatar = ' + (st.charWrites[0] || {}).avatar);
// 两端都没有头像 → 不许凭空造一个
st = mkStore();
await core.applyDelta(
  { chars: [{ id: 'c1', name: '桌面版' }], msgs: {}, kv: [] },
  { chars: [{ id: 'c1', name: '手机版' }], msgs: {}, kv: [] }
);
t('C3b 两端都没有头像 → 照常写，且没有凭空造出 avatar', (st.charWrites[0] || {}).avatar === undefined, 'avatar = ' + JSON.stringify((st.charWrites[0] || {}).avatar));

// §四 6b：第二道闸 —— 绕过 merge 直接喂 applyDelta
// ⚠️ 这一条是【故意绕过 merge】的：入口修好之后，路径测试永远走不到这里，
//    撤掉第二道闸也照样全绿 —— 那就是假绿。
st = mkStore();
await core.applyDelta(
  { chars: [], msgs: {}, kv: [] },
  { chars: [], msgs: {}, kv: [{ k: 'settings', v: { apiKey: 'sk-leak' } }, { k: 'branch:c1', v: 'm1' }] }
);
const kw = st.writes.map((x) => x[0]);
t('C4 6b：绕过 merge 喂 settings，kv.set 不写它（第二道闸）', !kw.includes('settings'), 'kv.set 写了 = ' + (kw.join(',') || '(空)'));
t('C5 6b：第二道闸没误伤 branch:', kw.includes('branch:c1'));

// ══════════════════════════════════════════════════════════════
console.log('== D. 第 1 步的回归（§七 2 / 3）==');
const L_new = { chars: [{ id: 'c1', name: '桌面版', avatar: 'A.png', updatedAt: 200 }], msgs: {}, kv: [] };
const R_old = { chars: [{ id: 'c1', name: '手机版', avatar: 'B.png', updatedAt: 100 }], msgs: {}, kv: [] };
t('D1 本地 updatedAt 更新 → 取本地那份（Q2 的回归测试）', core.merge(L_new, R_old).chars[0].name === '桌面版');
// ⚠️ 这一条自己写错过一次：merge(local, remote) 的第一个参数才是 local。
//    断言写成 '手机版' 时红了 —— 那正好说明 D1 不是「反正都取 local」的假绿。
t('D2 反过来（local 更旧、remote 更新）→ 取远端', core.merge(R_old, L_new).chars[0].name === '桌面版');
const L0 = { chars: [{ id: 'c1', name: '桌面版', updatedAt: 0 }], msgs: {}, kv: [] };
const R5 = { chars: [{ id: 'c1', name: '手机版', updatedAt: 0 }], msgs: {}, kv: [] };
t('D3 两端都没有时间戳 → 不选边，保留 local（不是"恒为远端赢"）', core.merge(L0, R5).chars[0].name === '桌面版');

// ══════════════════════════════════════════════════════════════
console.log('== E. 源码级（readCode 已剥注释）==');
const codeSync = readCode(WWW + '/js/sync-core.js');
t('E1 sync-core.js 里 prefer 零命中（死回退连根删了）', !/prefer/.test(codeSync));
t('E2 sync-core.js 里有 isSyncKey 的入口过滤（R.kv）', /isSyncKey/.test(codeSync));
t('E3 sync-core.js 的 chars.put 套了 keepAvatar', /chars\.put\(keepAvatar\(/.test(codeSync));
const codeScope = readCode(WWW + '/js/kvscope.js');
t('E4 kvscope.js 里 SYNC_EXCLUDE 含 bgImg', /SYNC_EXCLUDE\s*=\s*\['bgImg'\]/.test(codeScope));
t('E5 isSyncKey 放行 deleted:（tombstone）', /startsWith\('deleted:'\)/.test(codeScope));
const codeApp = readCode(WWW + '/js/app.js');
t('E6 app.js 的 isBackupKey 是 import 来的，没有第二份定义', !/function isBackupKey/.test(codeApp));
t('E7 app.js 里没有局部 keepAvatar 定义（只有一个实现）', !/const keepAvatar\s*=/.test(codeApp));

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 临时目录删不掉不影响结论 */ }

console.log('\n汇总: 通过 ' + pass + ' / 失败 ' + fail + ' / 共 ' + (pass + fail) + ' 条');
process.exit(fail ? 1 : 0);
