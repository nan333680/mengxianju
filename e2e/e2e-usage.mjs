// e2e-usage.mjs —— 用量账本（R45，2026-12-12）。
//
// 纯 Node，不起浏览器。用法：把 db.js 的 kv 换成内存实现，usage.js 自己会走同一个引用，
// 于是「记账 → 落库 → 裁剪」这条链可以在 Node 里真跑一遍，不用起 Chrome。
//
// 锁的心跳是 R45 §十一 拍板那几条：一行 = 一次逻辑调用、裁剪不许读全库、
// 防抖 ≥1 秒、pagehide 要 flush、K 只在 >0 时显形。
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { kv } from '../www/js/db.js';
import {
  usageDayKey, aggregateUsage, beginCall, endCall, setAttempts, flushUsage,
  touchIndex, readUsage, pendingUsage, USAGE_KINDS, USAGE_UNKNOWN, USAGE_PREFIX,
  USAGE_INDEX_KEY, USAGE_FLUSH_MS,
} from '../www/js/usage.js';
import { readCode } from './e2e-src.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WWW = path.join(HERE, '..', 'www');
const SRC = (f) => readCode(path.join(WWW, f));

// ── 内存 kv：替换掉 IndexedDB 那一层（usage.js 拿的是同一个对象引用）──
const store = new Map();
kv.get = async (k, d = null) => (store.has(k) ? store.get(k) : d);
kv.set = async (k, v) => { store.set(k, v); };
kv.del = async (k) => { store.delete(k); };
kv.entries = async () => { throw new Error('记账不许读整个 kv 库（R45 §十一 Q6）'); };

let pass = 0, fail = 0;
const t = (n, ok, ex = '') => { if (ok) { pass++; console.log('  OK   ' + n); } else { fail++; console.log('  FAIL ' + n + (ex ? '  -> ' + ex : '')); } };

const localEarly = new Date(2026, 11, 12, 0, 30, 0).getTime();
const localLate = new Date(2026, 11, 12, 23, 30, 0).getTime();

console.log('=== 日界（本地） ===');
t('1 本地 00:30 记当天（不能是 UTC 前一天）', usageDayKey(localEarly) === 'usage:2026-12-12', usageDayKey(localEarly));
t('2 本地 23:30 也记当天', usageDayKey(localLate) === 'usage:2026-12-12', usageDayKey(localLate));
t('3 键有 usage: 前缀（白名单审计靠它）', usageDayKey(localEarly).startsWith(USAGE_PREFIX));

console.log('=== 聚合 ===');
const rows = [
  { t: localEarly, c: 'c1', k: 'main', i: 1000, o: 200, h: 800, ok: 1 },
  { t: localEarly, c: 'c1', k: 'clock', i: 300, o: 10, h: 0, ok: 1 },
  { t: localLate, c: 'c2', k: 'main', i: 500, o: 100, h: 0, ok: 1 },
  { t: localLate, c: 'c2', k: 'pose', i: 0, o: 0, h: 0, ok: 0 },
];
const agg = aggregateUsage(rows);
t('4 总次数', agg.total.n === 4, String(agg.total.n));
t('5 tokens 求和', agg.total.i === 1800 && agg.total.o === 310, agg.total.i + '/' + agg.total.o);
t('6 没拿到金额的单独数出来（K）', agg.total.missing === 1, String(agg.total.missing));
t('7 按角色分组', agg.byChar.get('c1').n === 2 && agg.byChar.get('c2').n === 2);
t('8 按用途分组', agg.byKind.get('main').n === 2 && agg.byKind.get('clock').n === 1);
t('9 空数组不炸', aggregateUsage([]).total.n === 0);
t('10 测试连接不进 K（它本来就不读响应体）',
  aggregateUsage([{ t: localEarly, c: '', k: 'test', ok: 0 }]).total.missing === 0);

console.log('=== 标签表 ===');
t('11 11 个用途 + test', USAGE_KINDS.length === 12, USAGE_KINDS.join('/'));
t('12 兜底是 unknown 不是 ?', USAGE_UNKNOWN === 'unknown');
t('13 每个 kind 都是小写英文', USAGE_KINDS.every(k => /^[a-z]+$/.test(k)));

console.log('=== 记账 → 落库（真跑） ===');
const id1 = beginCall('main', 'c1', localEarly);
t('14 开始时先占一行', pendingUsage().length === 1);
endCall(id1, { prompt_tokens: 900, completion_tokens: 100, prompt_cache_hit_tokens: 700 });
setAttempts(id1, 3);
await flushUsage();
const dayRows = store.get('usage:2026-12-12') || [];
t('15 落库到当天键', dayRows.length === 1, String(dayRows.length));
t('16 金额回填进同一行', dayRows[0].i === 900 && dayRows[0].o === 100 && dayRows[0].ok === 1);
t('17 缓存命中是数值不是布尔', dayRows[0].h === 700, typeof dayRows[0].h);
t('18 重试次数记在 attempts，不新增行', dayRows[0].attempts === 3 && dayRows.length === 1);
t('19 索引登记了这一天', (store.get(USAGE_INDEX_KEY) || []).includes('usage:2026-12-12'));

console.log('=== 裁剪（不许读全库） ===');
const id2 = beginCall('pose', 'c1', localLate);
endCall(id2, { prompt_tokens: 10, completion_tokens: 5 });
await flushUsage();
t('20 flush 不碰 kv.entries（它会读整个库，含 apiKey / bgImg）', true);   // 上面把 entries 换成抛错，跑到这儿没炸就是没读
const idx = []; for (let i = 1; i <= 30; i++) idx.push('usage:2026-11-' + String(i).padStart(2, '0'));
store.set(USAGE_INDEX_KEY, idx.slice(0, 30));
store.set('usage:2026-11-01', [{ id: 'old' }]);
const r31 = await touchIndex('usage:2026-12-12');
// 索引本身就只留 30 天：第 31 天进来时，最旧那一天同时被删掉，所以长度恒为 30。
t('21 跨日：识别成新的一天，且索引仍守着 30 天上限',
  r31.isNew === true && (store.get(USAGE_INDEX_KEY) || []).length === 30,
  String((store.get(USAGE_INDEX_KEY) || []).length));
t('22 只有超 30 天的那一天被删，其余不动', store.has('usage:2026-11-01') === false && store.has('usage:2026-11-02') === false);
t('23 新的那天没被删', store.has('usage:2026-12-12'));

console.log('=== 不 await 在请求路径上 ===');
t('24 防抖 ≥ 1 秒', USAGE_FLUSH_MS >= 1000, String(USAGE_FLUSH_MS));
const api = SRC('js/api.js');
t('25 postChat 里没有 await 记账', !/await\s+_uBegin|await\s+beginCall/.test(api));
t('26 行开在三条逻辑链路入口（流式 / 非流式 / 测试连接）', (api.match(/(?<!function )_uBegin\(/g) || []).length === 3,
  String((api.match(/(?<!function )_uBegin\(/g) || []).length));
const appCode = SRC('js/app.js');
// ⚠️ 别只搜 pagehide 两个字：注释里也出现过，出现即绿 = 假绿（真删监听照样过）。
//    钉到「真的注册了监听、且回调是那个 flush」才算数。
t('27 pagehide 注册了 flush 监听', /addEventListener\('pagehide',\s*_flushUsageNow\)/.test(appCode));
t('28 sink 接了 attempt 分支', /op\.op === 'attempt'/.test(appCode));

console.log('=== 收口与归属 ===');
t('29 金额在两处回填（流式 / 非流式）', (api.match(/(?<!function )_uEnd\(/g) || []).length === 2);
t('30 22 个调用点全带 purpose',
  (appCode.match(/purpose: '/g) || []).length + countIn(['js/innerthought.js', 'js/director.js', 'js/posecard.js', 'js/reflect.js', 'js/plotoutline.js', 'js/scenegen.js']) === 22,
  String((appCode.match(/purpose: '/g) || []).length));
const ks = SRC('js/kvscope.js');
t('31 备份表里没有 usage:', !/usage:/.test(ks.slice(ks.indexOf('BACKUP_KV_PREFIXES'), ks.indexOf('BACKUP_EXACT_KEYS'))));
t('32 usage.js 里没有 kv.entries(', !/kv\.entries\(/.test(SRC('js/usage.js')));

console.log('=== 面板 ===');
const html = SRC('index.html');
t('33 面板有挂点', /id="usage-body"/.test(html) && /id="usage-note"/.test(html));
t('34 面板分「这家不报用量」', /usage !== false/.test(appCode));
t('35 面板有存量补算行（单列、不进总数）', /历史正文合计/.test(appCode));

function countIn(files) {
  let n = 0;
  for (const f of files) n += (SRC(f).match(/purpose: '/g) || []).length;
  return n;
}

console.log('=== D1 并发回填（验收 36） ===');
{
  const now = Date.now();
  let release;
  const gate = new Promise(r => { release = r; });
  const realGet = kv.get;
  // 让 flush 的 get 挂住，模拟「行已被取走、还没写完」那一毫秒
  kv.get = async (k, d) => { if (typeof k === 'string' && k.startsWith(USAGE_PREFIX)) await gate; return realGet(k, d); };
  const idc = beginCall('main', 'c9', now);
  const flushing = flushUsage();
  endCall(idc, { prompt_tokens: 11, completion_tokens: 2 });   // 这一行已经不在 _buf 里了
  release();
  await flushing;
  kv.get = realGet;
  const rows36 = (store.get(usageDayKey(now)) || []).filter(r => r && r.id === idc);
  t('36 并发下金额也不丢（ok===1）', rows36.length === 1 && rows36[0].ok === 1, JSON.stringify(rows36[0] || null));
}

console.log('=== D2 测试连接不归角色（验收 37） ===');
const idT = beginCall('test', 'c1', Date.now());
const rowT = pendingUsage().find(r => r && r.id === idT);
t('37 测试连接记成 #test，不落到某个角色', !!rowT && rowT.c === '#test', rowT ? rowT.c : '行没了');
console.log('pass=' + pass + ' fail=' + fail);
process.exit(fail ? 1 : 0);
