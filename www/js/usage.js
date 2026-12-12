// usage.js —— 用量流水账（R45，2026-12-12）
//
// 为什么要有这个文件：
//   面板上的「今天用了多少」以前只算正文一轮，六处后台调用（姿态 / 内心 / 大纲 /
//   导演 / 场景 / 反思）全没接用量；而且只算当前角色、只算今天，次数与 tokens 的
//   日界还不是同一个（UTC vs 本地）。这里做一本真账。
//
// 四条硬约定（R45 §十一 拍板）：
//   1. 一行 = 一次【逻辑调用】，不是一次 fetch。400/422 降级重发、429/5xx 退避重试
//      都发生在首字之前、不产生费用，算同一次；重了几次记在 attempts 里。
//   2. 次数在调用开始就落行，金额（usage）到了再回填。没回填的记进 K，
//      面板要能数出来 —— 它是「账本还准不准」的唯一信号。
//   3. 裁剪不许用 kv.entries()：它 getAll() 读整个 kv 库，会把 settings（含 apiKey）
//      和 bgImg（实测 354 KB base64）一起拖进内存。改用索引键 usage:index。
//   4. 记账不许 await 在请求路径上：先进内存，1 秒防抖批量落库，失败只 console.warn。
//
// 不进备份、不进同步 —— 按机算，和 reflect: / memAudit: 同类。

import { kv } from './db.js';

export const USAGE_PREFIX = 'usage:';
export const USAGE_INDEX_KEY = 'usage:index';
export const USAGE_KEEP_DAYS = 30;
export const USAGE_UNKNOWN = 'unknown';
export const USAGE_FLUSH_MS = 1000;

// 已知的 kind。没传的落 unknown —— 面板单列一格，长期不为零就说明又漏接了调用点。
export const USAGE_KINDS = [
  'main', 'proactive', 'inner', 'director', 'pose', 'vision',
  'clock', 'reflect', 'mem', 'outline', 'scene',
  // 'test' —— 测试连接那一次（api.js 的 testConnection 走 postChat，不经过两条主链路）。
  // 它也是真请求，单列出来，否则 unknown 永远清不零、那条判据就废了。
  'test',
];

/** 本地日键。⚠️ 不用 toISOString()：那是 UTC 日，北京早上 8 点就换天了。 */
export function usageDayKey(ts) {
  const d = new Date(Number.isFinite(ts) ? ts : Date.now());
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return USAGE_PREFIX + d.getFullYear() + '-' + m + '-' + day;
}

// ── 未落库缓冲 ─────────────────────────────────────────
// 每行都写一次 kv 等于每轮重写整天的数组（约 30KB × 5 次），而且是 O(n²)。
// 攒 1 秒一次写；进程被杀最多丢最后几行，账本可以接受。
let _buf = [];
let _timer = null;
let _seq = 0;
const _warned = new Set();

function _flushSoon() {
  if (_timer) return;
  _timer = setTimeout(() => {
    _timer = null;
    flushUsage().catch(() => { /* 记账失败不影响任何业务流程 */ });
  }, USAGE_FLUSH_MS);
}

/** 把缓冲写进当天那个键。返回写入行数。 */
export async function flushUsage() {
  if (_timer) { clearTimeout(_timer); _timer = null; }
  if (!_buf.length) return 0;
  const rows = _buf;
  _buf = [];
  const byDay = new Map();
  for (const r of rows) {
    const k = usageDayKey(r.t);
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(r);
  }
  for (const pair of byDay) {
    const key = pair[0], add = pair[1];
    let old = [];
    try { old = await kv.get(key, []); } catch (e) { old = []; }
    if (!Array.isArray(old)) old = [];
    await kv.set(key, old.concat(add));
  }
  // 索引登记 + 裁剪：只在出现【新的一天】时做一次（R45 §十一 Q6）
  for (const pair of byDay) {
    try { await touchIndex(pair[0]); } catch (e) { /* 索引丢了下次再补 */ }
  }
  // 上一批没回填成功的金额，现在库里已经有行了，再试一次
  try { await _resolvePending(); } catch (e) { /* 补不上已经 warn 过了 */ }
  return rows.length;
}

/**
 * 登记一天并裁掉超出 30 天的日键。
 * ⚠️ 只读 usage:index，不读整个 kv 库。索引本身丢了也不致命：下次写这一天会重新登记。
 */
export async function touchIndex(dayKey) {
  let idx = [];
  try { idx = await kv.get(USAGE_INDEX_KEY, []); } catch (e) { idx = []; }
  if (!Array.isArray(idx)) idx = [];
  idx = idx.filter(k => typeof k === 'string' && k.startsWith(USAGE_PREFIX));
  const isNew = !idx.includes(dayKey);
  if (isNew) { idx.push(dayKey); idx.sort(); }
  const drop = idx.slice(0, Math.max(0, idx.length - USAGE_KEEP_DAYS));
  const keep = idx.slice(Math.max(0, idx.length - USAGE_KEEP_DAYS));
  for (const k of drop) {
    try { await kv.del(k); } catch (e) { /* 删不掉就留着，下次再说 */ }
  }
  if (isNew || drop.length) await kv.set(USAGE_INDEX_KEY, keep);
  return { isNew: isNew, dropped: drop.length };
}

// ── 记账 API（api.js 通过 setUsageSink 注入调用）────────────

/**
 * 调用开始：先占一行。
 * @returns {string} 行 id，结束时用它回填金额
 */
export function beginCall(kind, charId, ts) {
  const id = 'r' + (++_seq) + '_' + Date.now().toString(36);
  const known = USAGE_KINDS.includes(kind);
  if (!known && !_warned.has(String(kind))) {
    _warned.add(String(kind));
    try { console.warn('[usage] 调用点没传 kind，记成 unknown:', kind); } catch (e) { /* 无所谓 */ }
  }
  // ⚠️ test 不归到任何角色（D2）：app.js 的 sink 会把空 charId 兜成当前角色，
  //    于是用户点一次「测试连接」，面板上就多一次「山女 · 0 tokens」——
  //    次数虚增、token 为 0，而 K 又因为 kind==='test' 被排除，连异常都不报。
  _buf.push({
    id: id, t: Number.isFinite(ts) ? ts : Date.now(),
    c: kind === 'test' ? '#test' : (charId || ''),
    k: known ? kind : USAGE_UNKNOWN,
    i: 0, o: 0, h: 0, ok: 0, attempts: 1,
  });
  _flushSoon();
  return id;
}

/** 第几次才成功（429/5xx 退避）。只更新计数，不新增行。 */
export function setAttempts(id, n) {
  if (!id) return;
  const v = Number(n);
  if (!Number.isFinite(v) || v < 1) return;
  for (let i = _buf.length - 1; i >= 0; i--) {
    if (_buf[i].id === id) { _buf[i].attempts = v; return; }
  }
  _patchStored(id, null, v).catch(() => { /* 补写失败无所谓 */ });
}

/** 金额到了：回填到同一行。 */
export function endCall(id, usage) {
  if (!id || !usage) return;
  for (let i = _buf.length - 1; i >= 0; i--) {
    if (_buf[i].id === id) {
      _buf[i].i = Number(usage.prompt_tokens) || 0;
      _buf[i].o = Number(usage.completion_tokens) || 0;
      _buf[i].h = Number(usage.prompt_cache_hit_tokens) || 0;
      _buf[i].ok = 1;
      return;
    }
  }
  // 已经在落库那一批里，或者正卡在一次 flush 的 get/set 之间。
  // ⚠️ 只试一次补写会静默丢：那一行会停在 ok:0，被算进 missing ——
  //    而 missing 是「账本还准不准」的唯一信号，被自己的竞态污染比少一个数更糟。
  //    所以先排队，下一次 flush 之后再补一次；仍找不到就明确 warn。
  _pending.set(id, usage);
  _flushSoon();
}

// 没回填成功的金额，等下一批落库后再试
const _pending = new Map();

async function _resolvePending() {
  if (!_pending.size) return 0;
  let done = 0;
  for (const pair of Array.from(_pending)) {
    const id = pair[0], usage = pair[1];
    const ok = await _patchStored(id, usage, 0);
    if (ok) { _pending.delete(id); done++; }
  }
  // ⚠️ 这里一遇补不上就【清空整张 _pending】，等于这一轮全部放弃。
  //    现在不会误伤，因为本函数只在 flushUsage 写完本批之后被调用，而 flushUsage
  //    在缓冲为空时会在函数开头早退、根本走不到这儿 —— 这是【隐式前提】，不是并发保护。
  //    真要做并发安全，得改成「只清超过 2 天窗口的 id」（脑 13:13 指出的残留）。
  for (const id of Array.from(_pending.keys())) {
    _pending.delete(id);
    try { console.warn('[usage] 金额无处回填，这一行只能留成没有金额:', id); } catch (e) { /* 无所谓 */ }
  }
  return done;
}

async function _patchStored(id, usage, attempts) {
  // 只回填最近两天的键（跨日那一次：23:59 开始、00:00 之后回包），够用且便宜
  const now = Date.now();
  for (const ts of [now, now - 86400000]) {
    const key = usageDayKey(ts);
    let rows = [];
    try { rows = await kv.get(key, []); } catch (e) { return false; }
    if (!Array.isArray(rows)) return false;
    const row = rows.find(r => r && r.id === id);
    if (!row) continue;
    if (usage) {
      row.i = Number(usage.prompt_tokens) || 0;
      row.o = Number(usage.completion_tokens) || 0;
      row.h = Number(usage.prompt_cache_hit_tokens) || 0;
      row.ok = 1;
    }
    if (attempts) row.attempts = attempts;
    await kv.set(key, rows);
    return true;
  }
  return false;
}

/** 读最近 N 天原始流水（含未落库缓冲）。 */
export async function readUsage(days) {
  const n = Number.isFinite(days) ? Math.max(1, days) : 7;
  const now = Date.now();
  const keys = [];
  for (let i = 0; i < n; i++) keys.push(usageDayKey(now - i * 86400000));
  const out = [];
  for (const k of keys) {
    let rows = [];
    try { rows = await kv.get(k, []); } catch (e) { rows = []; }
    if (Array.isArray(rows)) out.push.apply(out, rows);
  }
  for (const r of _buf) out.push(r);
  return out;
}

/** 只取缓冲里还没落库的行（测试用）。 */
export function pendingUsage() { return _buf.slice(); }

/**
 * 按角色 × kind 聚合。
 * 返回 { byChar, byKind, total, missing }；missing = 没拿到金额的行数（面板的 K）。
 * ⚠️ kind === 'test' 不进 missing 统计：测试连接本来就不读响应体，
 *    把它算进 K 会让健康提示常年不零。
 */
export function aggregateUsage(rows) {
  const byChar = new Map();
  const byKind = new Map();
  const total = { n: 0, i: 0, o: 0, h: 0, missing: 0 };
  const bump = (m, key, r) => {
    if (!m.has(key)) m.set(key, { n: 0, i: 0, o: 0, h: 0, missing: 0 });
    const box = m.get(key);
    box.n += 1;
    box.i += Number(r.i) || 0;
    box.o += Number(r.o) || 0;
    box.h += Number(r.h) || 0;
    if (!r.ok && r.k !== 'test') box.missing += 1;
  };
  for (const r of rows) {
    if (!r) continue;
    total.n += 1;
    total.i += Number(r.i) || 0;
    total.o += Number(r.o) || 0;
    total.h += Number(r.h) || 0;
    if (!r.ok && r.k !== 'test') total.missing += 1;
    bump(byChar, r.c || '', r);
    bump(byKind, r.k || USAGE_UNKNOWN, r);
  }
  return { byChar: byChar, byKind: byKind, total: total };
}
