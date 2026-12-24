// www/js/linestate.js —— 0.6.0.3 线级状态快照（「平行宇宙」的本体）
//
// 约定（R62 v1）：跟线的 charId 状态快照在「消息锚点」上：anchor = fork 那条消息的 parentId。
//   · lineStateNow(cid)  从现行存处（kv / memories / scenes）读出完整 LS
//   · lsRecordAt(cid,a)  把当前状态记到锚点 a：无 prev → 全量 base；有 → 只记条目级 diff
//   · lsLoad(cid,a)      沿 prev 链回放 → 当时的状态
//   · lsRestore(cid,a)   把当时的状态写回现行存处（切支 / fork 时用）
// 没记过快照的旧点 lsLoad 返回 null（不冒充当时，旧行为照旧）。
//
// ⚠️ diff 必须能表示「删除」：kv del / 数组 del / mem del / scene del 都在。
// ⚠️ 不拿整块 unit 的完整新值当 diff 的只有 memSummed 这类 id 数组；
//    memories / scenes 按 id 条目级 set/del。
import { kv, mem, msgs, scenes } from './db.js';

const LINE_KV_PREFIXES = ['threads:', 'arc:', 'reflect:', 'histWin:', 'greeted:', 'hard:', 'proactive:', 'wbSnap:',
  'memRolling:', 'memSummed:', 'memSumAt:', 'memDedupeAt:', 'memNeedTidy:', 'memDeleted:',
  'memArchiveAt:', 'memArchiveLastAt:', 'memTidyBackup:', 'memZeroRetry:', 'memDedupeTooFew:', 'memDedupeTooDraft:'];

/** 这个 kv 键算不算「替身（cid）的跟线状态」。 */
export function isLineKvKey(k, cid) {
  if (!k || !cid) return false;
  if (k === 'clock:' + cid || k === 'clock:' + cid + ':real') return true;
  if (k.startsWith('psyche:' + cid)) return true;   // 含群聊 psyche:<gid>:<speaker>
  if (!LINE_KV_PREFIXES.some(p => k.startsWith(p))) return false;
  return k.endsWith(':' + cid) || k.includes(':' + cid + ':');
}

const recKey = (cid, anchor) => 'lsRec:' + cid + ':' + anchor;

// v0.6.0.3：世界书支内快照（wbSnap:<cid>）由 app.js 提供；每次 lineStateNow 先确保它在。
let _wbProvider = null;
export function setLineStateWorldbookProvider(fn) { _wbProvider = fn; }

/** 现在的线级状态（完整 LS）。 */
export async function lineStateNow(cid) {
  // 先确保 wbSnap 在（没有就按当下生效条目建一份）——否则 LS 里没有它、切支也没得恢复。
  if (_wbProvider) { try { await _wbProvider(cid); } catch { /* 建不出 → 老路 */ } }
  const kvv = {};
  try { for (const e of await kv.entries()) if (e && isLineKvKey(e.k, cid)) kvv[e.k] = e.v; } catch { /* 空 */ }
  const memm = {};
  try { for (const m of await mem.list(cid)) if (m && m.id) memm[m.id] = m; } catch { /* 空 */ }
  const scc = {};
  try { for (const s of await scenes.byChar(cid)) if (s && s.id) scc[s.id] = s; } catch { /* 空 */ }
  return { kv: kvv, mem: memm, sc: scc };
}

const jj = (x) => JSON.stringify(x);

/** 条目级 diff。prev/cur 都是 lineStateNow 的返回。 */
export function lsDiff(prev, cur) {
  const d = { kv: { set: {}, del: [], arrAdd: {}, arrDel: {} }, mem: { set: {}, del: [] }, sc: { set: {}, del: [] } };
  const pvk = (prev && prev.kv) || {}, cvk = (cur && cur.kv) || {};
  for (const k of new Set([...Object.keys(pvk), ...Object.keys(cvk)])) {
    if (!Object.prototype.hasOwnProperty.call(cvk, k)) { d.kv.del.push(k); continue; }
    if (!Object.prototype.hasOwnProperty.call(pvk, k)) { d.kv.set[k] = cvk[k]; continue; }
    const a = pvk[k], b = cvk[k];
    if (jj(a) === jj(b)) continue;
    // memSummed 这种「字符串 id 数组」：按元素 add/del，不整块重写。
    if (Array.isArray(a) && Array.isArray(b) && a.every(x => typeof x === 'string') && b.every(x => typeof x === 'string')) {
      const aset = new Set(a), bset = new Set(b);
      const add = b.filter(x => !aset.has(x)), del = a.filter(x => !bset.has(x));
      if (add.length) d.kv.arrAdd[k] = add;
      if (del.length) d.kv.arrDel[k] = del;
      continue;   // 顺序不同但集合一样 = 不算变
    }
    d.kv.set[k] = b;
  }
  const pm = (prev && prev.mem) || {}, cm = (cur && cur.mem) || {};
  for (const id of new Set([...Object.keys(pm), ...Object.keys(cm)])) {
    if (!Object.prototype.hasOwnProperty.call(cm, id)) d.mem.del.push(id);
    else if (jj(pm[id]) !== jj(cm[id])) d.mem.set[id] = cm[id];
  }
  const ps = (prev && prev.sc) || {}, cs = (cur && cur.sc) || {};
  for (const id of new Set([...Object.keys(ps), ...Object.keys(cs)])) {
    if (!Object.prototype.hasOwnProperty.call(cs, id)) d.sc.del.push(id);
    else if (jj(ps[id]) !== jj(cs[id])) d.sc.set[id] = cs[id];
  }
  return d;
}

/** 把 diff 应用到一份 LS 上（就地改一份 clone）。 */
export function lsApply(st, d) {
  if (!d) return st;
  st.kv = st.kv || {}; st.mem = st.mem || {}; st.sc = st.sc || {};
  for (const k of d.kv.del || []) delete st.kv[k];
  for (const k of Object.keys(d.kv.arrDel || {})) {
    const del = new Set(d.kv.arrDel[k]);
    st.kv[k] = (st.kv[k] || []).filter(x => !del.has(x));
  }
  for (const k of Object.keys(d.kv.arrAdd || {})) {
    const cur = st.kv[k] || []; const has = new Set(cur);
    st.kv[k] = cur.concat(d.kv.arrAdd[k].filter(x => !has.has(x)));
  }
  for (const k of Object.keys(d.kv.set || {})) st.kv[k] = d.kv.set[k];
  for (const id of d.mem.del || []) delete st.mem[id];
  for (const id of Object.keys(d.mem.set || {})) st.mem[id] = d.mem.set[id];
  for (const id of d.sc.del || []) delete st.sc[id];
  for (const id of Object.keys(d.sc.set || {})) st.sc[id] = d.sc.set[id];
  return st;
}

const cloneLS = (x) => JSON.parse(JSON.stringify(x));

/** 某个锚点的「当时状态」；没快照 → null。 */
export async function lsLoad(cid, anchor) {
  if (!cid || !anchor) return null;
  const chain = [];
  let a = anchor, guard = 0;
  while (a && guard++ < 10000) {
    let rec = null;
    try { rec = await kv.get(recKey(cid, a), null); } catch { rec = null; }
    if (!rec) return null;
    chain.push(rec);
    if (rec.base) break;
    a = rec.prev || '';
  }
  const last = chain[chain.length - 1];
  if (!last || !last.base) return null;
  const st = cloneLS(last.base);
  for (let i = chain.length - 2; i >= 0; i--) lsApply(st, chain[i].d || {});
  return st;
}

/** 把「当前状态」记到锚点 anchor 上。已存在则更新（以自身 prev 为准，没有就看消息的 parentId）。 */
export async function lsRecordAt(cid, anchor) {
  if (!cid || !anchor) return false;
  const key = recKey(cid, anchor);
  let old = null;
  try { old = await kv.get(key, null); } catch { old = null; }
  let prevId = (old && old.prev) || '';
  if (!prevId) {
    try { const m = await msgs.get(anchor); if (m && typeof m.parentId === 'string') prevId = m.parentId; } catch { /* 空 */ }
  }
  let prevState = null;
  if (prevId) { try { prevState = await lsLoad(cid, prevId); } catch { prevState = null; } }
  const cur = await lineStateNow(cid);
  const rec = (!prevState)
    ? { base: cur, at: Date.now() }
    : { prev: prevId, d: lsDiff(prevState, cur), at: Date.now() };
  await kv.set(key, rec);
  return true;
}

/** 把当时状态写回现行存处。成功=true；没快照=false（不动）。 */
export async function lsRestore(cid, anchor) {
  const st = await lsLoad(cid, anchor);
  if (!st) return false;
  // kv
  let curKv = [];
  try { curKv = await kv.entries(); } catch { curKv = []; }
  for (const e of curKv) {
    if (e && isLineKvKey(e.k, cid) && !Object.prototype.hasOwnProperty.call(st.kv, e.k)) await kv.del(e.k);
  }
  for (const k of Object.keys(st.kv)) await kv.set(k, st.kv[k]);
  // memories（原样写回，不走 normalize / 冲突计划）
  try {
    const curMem = await mem.list(cid);
    const delIds = curMem.filter(m => m && m.id && !st.mem[m.id]).map(m => m.id);
    if (delIds.length && mem.rawDelMany) await mem.rawDelMany(delIds);
    const put = [];
    for (const id of Object.keys(st.mem)) {
      const now = curMem.find(x => x && x.id === id);
      if (!now || jj(now) !== jj(st.mem[id])) put.push(st.mem[id]);
    }
    if (put.length && mem.rawPutMany) await mem.rawPutMany(put);
  } catch (e) { console.warn('[linestate] 记忆恢复失败', e); }
  // scenes
  try {
    const curSc = await scenes.byChar(cid);
    const delSc = curSc.filter(s => s && s.id && !st.sc[s.id]).map(s => s.id);
    for (const id of delSc) { try { await scenes.del(id); } catch { /* 单条失败不挡 */ } }
    const putSc = [];
    for (const id of Object.keys(st.sc)) {
      const now = curSc.find(x => x && x.id === id);
      if (!now || jj(now) !== jj(st.sc[id])) putSc.push(st.sc[id]);
    }
    if (putSc.length) await scenes.putMany(putSc);
  } catch (e) { console.warn('[linestate] 场景恢复失败', e); }
  return true;
}

/** 有快照就恢复；没有 → false（旧点：什么都不动，旧行为）。 */
export async function lsRestoreIfAny(cid, anchor) {
  try { return await lsRestore(cid, anchor); } catch (e) { console.warn('[linestate] restore', e); return false; }
}

/** 没有快照的锚点记一份 base（旧支第一次继续 / 0.6.0.3 第一轮基线）。 */
export async function lsBaselineIfMissing(cid, anchor) {
  if (!cid || !anchor) return false;
  try {
    if (await kv.get(recKey(cid, anchor), null)) return false;
    await kv.set(recKey(cid, anchor), { base: await lineStateNow(cid), at: Date.now() });
    return true;
  } catch { return false; }
}

/** 给当前活动叶记一次快照（send 收尾 / 切走前用）。 */
export async function lsRecordLeaf(cid) {
  try {
    const leaf = await kv.get('branch:' + cid, '');
    if (!leaf) return false;
    return await lsRecordAt(cid, leaf);
  } catch { return false; }
}