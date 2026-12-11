// sync-core.js —— 同步的核心：快照 / 合并 / 应用差异
//
// 三个函数，故意的职责分离：
//   snapshot()            读全量（支持 limit，将来 1 万条消息不至于每次传全库）
//   merge(local, remote)  纯函数，出【并集】后的新快照。没有 IO，可以单机造对象测
//   applyDelta(local, ...) 只写差异。⚠️ 绝不是 clear + write
//
// ⚠️ 为什么叫 merge 不叫 diff：
//   diff(a,b) 的语义是「把 a 变成 b」，会丢掉 a 独有、b 没有的东西。
//   双向同步要的是相反的行为：
//     A: msg1,msg2   B: msg1,msg3
//     diff  → 删 msg2、加 msg3      ← msg2 没了
//     merge → msg1,msg2,msg3        ← 两边都保留
//
// ⚠️ applyDelta 绝不能写成 clear + write。
//   autobackup.js:188 记着一次真实事故：「wipe:true 先清空再导入 →
//   最近几天的聊天记录被换成更旧的数据」。同步如果也 wipe，会重复同一个错。

import { chars, msgs, kv } from '/js/db.js'
// 白名单和头像保护的唯一源头（v0.5.9.19，R35 §三 A/C）。
// ⚠️ 别在这里再写一份 —— 备份与同步两张表各写一份，正是 R34 §四.2 的静默分叉。
import { isSyncKey, keepAvatar } from './kvscope.js'

const TOMB_PREFIX = 'deleted:'   // kv: deleted:<charId> = { <msgId>: <ts>, ... }

/** 全量快照。limit > 0 时每个角色只取最近 N 条消息。 */
export async function snapshot(opts) {
  const o = opts || {}
  const limit = Number(o.limit) > 0 ? Number(o.limit) : 0
  const allChars = await chars.all()
  const msgMap = {}
  for (const c of allChars) {
    let list = []
    try { list = await msgs.list(c.id, 0, true) } catch (e) { list = [] }
    if (limit) list = list.slice(-limit)
    msgMap[c.id] = list
  }
  // ⚠️ 出口必须过滤（v0.5.9.19，P0）：原来是 kv.entries() 全量，
  //    连 settings（里面是 apiKey / searchKey）一起 post 到对端 —— 明文局域网。
  let kvArr = []
  try { kvArr = (await kv.entries()).filter((e) => e && isSyncKey(e.k)) } catch (e) { kvArr = [] }
  return { v: 1, at: Date.now(), chars: allChars, msgs: msgMap, kv: kvArr }
}

function tombMap(snap) {
  const out = new Map()
  for (const e of (snap && snap.kv) || []) {
    if (!e || typeof e.k !== 'string' || !e.k.startsWith(TOMB_PREFIX)) continue
    const charId = e.k.slice(TOMB_PREFIX.length)
    const cur = out.get(charId) || {}
    for (const id of Object.keys(e.v || {})) {
      cur[id] = Math.max(Number(cur[id]) || 0, Number(e.v[id]) || 0)
    }
    out.set(charId, cur)
  }
  return out
}

/** 检测 parentId 环，返回 [环上的 id]。只报不修 —— 修法由 merge 决定。 */
export function findCycles(list) {
  const byId = new Map()
  for (const m of list || []) if (m && m.id) byId.set(m.id, m)
  const bad = []
  for (const m of list || []) {
    if (!m || !m.id) continue
    const seen = new Set([m.id])
    let cur = typeof m.parentId === 'string' ? m.parentId : ''
    while (cur) {
      if (seen.has(cur)) { bad.push(m.id); break }
      seen.add(cur)
      const p = byId.get(cur)
      if (!p) break
      cur = typeof p.parentId === 'string' ? p.parentId : ''
    }
  }
  return bad
}

/**
 * 合并两端的快照，返回新快照（并集）。
 * 不写库 —— 这是纯函数，可以拿两个造出来的对象直接测。
 *
 * 合并顺序【必须先删后加】：
 * 反过来的话，A 删了 msg1、B 新增了 msg2(parentId=msg1)，
 * 先并 msg2 再删 msg1 → msg2 变孤儿被 branch.js 接到链尾，对话结构直接变形。
 */
export function merge(local, remote) {
  const L = local || { chars: [], msgs: {}, kv: [] }
  const R = remote || { chars: [], msgs: {}, kv: [] }
  const tombstones = tombMap(L)
  for (const [cid, map] of tombMap(R)) {
    const cur = tombstones.get(cid) || {}
    for (const id of Object.keys(map)) cur[id] = Math.max(Number(cur[id]) || 0, Number(map[id]) || 0)
    tombstones.set(cid, cur)
  }

  // ── 角色：同 id 按 updatedAt 取新 ──
  // v0.5.9.19 起【没有 prefer 了】（R35 §三 B4 / R34 §十二）：
  //   prefer 原本是「首次同步以哪边为主」的设备级开关，用来兜「两端 updatedAt 都是 0、
  //   按时间戳没有判断力」那一段。第 1 步给每个写点都盖了 updatedAt 之后，
  //   b === a 的含义从「没有判据」变成「真的同时改过」—— 那时该留副本（第 3 步），
  //   不该朝一个【没有 UI 的开关】倒。所以连根删掉，不留死回退：
  //   留着它，将来谁把 prefer 塞进快照，这段死代码就活了。
  // ⚠️ 老库里可能还躺着 updatedAt: 0 的记录（48/48 都是）。那种情况下这一条
  //   仍然「保留 local」—— 那不是判据，是没数据可判。补齐戳要跑第 1 步的写点。
  const charById = new Map()
  for (const c of L.chars || []) if (c && c.id) charById.set(c.id, c)
  for (const c of R.chars || []) {
    if (!c || !c.id) continue
    const cur = charById.get(c.id)
    if (!cur) { charById.set(c.id, c); continue }
    const a = Number(cur.updatedAt) || 0
    const b = Number(c.updatedAt) || 0
    if (b > a) charById.set(c.id, c)
    // b === a（含两端都是 0）时保留 local —— 不选边，也不许改写。
  }

  // ── 消息：先应用 tombstone，再做并集 ──
  const msgMap = {}
  const charIds = new Set([...Object.keys(L.msgs || {}), ...Object.keys(R.msgs || {})])
  for (const cid of charIds) {
    const dead = tombstones.get(cid) || {}
    const byId = new Map()
    for (const m of (L.msgs || {})[cid] || []) if (m && m.id && !(m.id in dead)) byId.set(m.id, m)
    for (const m of (R.msgs || {})[cid] || []) if (m && m.id && !(m.id in dead)) {
      if (!byId.has(m.id)) byId.set(m.id, m)   // 同 id 两边都有 = 同一条，保留本地那份
    }
    let list = [...byId.values()].sort((x, y) => (Number(x.ts) || 0) - (Number(y.ts) || 0))
    // 环：在 merge 里【主动断开】，不靠 branch.js:154 兜。
    // 那行 while(!seen) 会兜住不崩，但它是静默截断 —— 用户只看到"少了几条"。
    const cycles = findCycles(list)
    if (cycles.length) {
      const bad = new Set(cycles)
      list = list.map((m) => (bad.has(m.id) ? Object.assign({}, m, { parentId: '', _cycleBroken: 1 }) : m))
    }
    // 悬空 parentId：指向一条不在结果里的消息（被 tombstone 删了、或根本没同步过来）。
    // 必须【置空】，让 merge 的产物自洽。
    // 不置的话，branch.js 的 seedParents 会把这条接到链尾 —— 对话结构变形，
    // 用户看到的是「她怎么突然说了这句」。宁可让它成为一条独立的根。
    const ids = new Set(list.map((m) => m.id))
    list = list.map((m) => {
      const pid = typeof m.parentId === 'string' ? m.parentId : ''
      if (!pid || ids.has(pid)) return m
      return Object.assign({}, m, { parentId: '', _parentDangling: 1 })
    })
    msgMap[cid] = list
  }

  // ── kv：tombstone 并集 + 其余以 remote 为准 ──
  // ⚠️ 入口也要过滤（v0.5.9.19，P0 的另一半）：只修出口只保证「我不发射」，
  //    不保证「我不接收」—— 版本错配期（只升了一端）旧版推上来的快照里 kv 仍是全量，
  //    带 settings、带 apiKey，这里会无条件并进 merged，再被 applyDelta 写进库。
  // ⚠️ 但【只能滤 R，绝对不能滤 L】。merged 是要写回本地库的，滤掉 L 等于
  //    「本机已有、但不在白名单里的键」在合并结果里消失 —— 同步顺手删了本地数据。
  //    这条规则见 applyDelta 顶部 ① 那段注释，同一个道理。
  const kvMap = new Map()
  for (const e of L.kv || []) if (e && e.k) kvMap.set(e.k, e.v)
  for (const e of R.kv || []) {
    if (!e || !e.k) continue
    if (!isSyncKey(e.k)) continue                       // 只挡"进来的"
    if (e.k.startsWith(TOMB_PREFIX)) continue          // tombstone 单独处理
    kvMap.set(e.k, e.v)                                 // remote 覆盖 local
  }
  for (const [cid, map] of tombstones) kvMap.set(TOMB_PREFIX + cid, map)

  // ⚠️ branch:<charId> 如果指向一条【被 tombstone 删掉】的消息，要回退。
  // 不回退的话 activePath 从一条不存在的叶子回溯 = 空路径 → 整段对话消失。
  // 这又是「库里有、快照有、只有界面没有」那种失败，而且在删除场景里非常容易发生
  // （用户删掉最后一条消息就是删 leaf）。
  // 回退目标：该角色最后一条存活的消息；一条都不剩就置空（空路径 = 显示空对话）。
  for (const [cid, map] of tombstones) {
    const lk = 'branch:' + cid
    const cur = kvMap.get(lk)
    if (typeof cur !== 'string' || !cur) continue
    if (!(cur in map)) continue
    const list = msgMap[cid] || []
    const back = list.length ? list[list.length - 1].id : ''
    kvMap.set(lk, back)
  }

  return {
    v: 1,
    at: Date.now(),
    chars: [...charById.values()],
    msgs: msgMap,
    kv: [...kvMap.entries()].map(([k, v]) => ({ k, v })),
    _merged: { cyclesBroken: Object.values(msgMap).reduce((n, l) => n + l.filter((m) => m._cycleBroken).length, 0) }
  }
}

/**
 * 把 merged 的差异写进本地库。
 * ⚠️ 只写差异 —— 不是 clear + write。autobackup.js:188 的 wipe 事故就是这么来的。
 */
export async function applyDelta(local, merged) {
  const stats = { charsWritten: 0, msgsAdded: 0, msgsDeleted: 0, kvWritten: 0 }

  // ⚠️ 「本地有哪些消息」必须查【全库】，不能用 local 快照推。
  //    snapshot({limit}) 只带每个角色最近 N 条，而 local 传进来的正是那一份。
  //    拿它当 localIds 会漏掉全部老消息，连带两个 bug：
  //      · tombstone 点名的老消息不在 localIds 里 → 永远删不掉
  //        （用户以为删了，重开又回来；而且每次重试走同一条死路）
  //      · 本地已存在的老消息也不在 localIds 里 → 被当成「新的」用 addMany 重写一遍，
  //        覆盖掉只有本机才知道的字段 —— archived 就是最要命的一个：覆盖后那条消息
  //        又回到上下文里，用户看到的是「归档失效了」。stats.msgsAdded 还会报成新增 N 条。
  //    正常同步（没有 limit）时两者等价；只有减量同步才暴露出差异，所以之前的用例没抓到。
  const localIds = new Set()
  try {
    for (const id of (await msgs.allIds()) || []) localIds.add(id)
  } catch (e) {
    // 拿不到全库 key 就退回快照推导：老消息删不掉（回到旧行为），但绝不会误删。
    for (const cid of Object.keys((local && local.msgs) || {})) {
      for (const m of local.msgs[cid] || []) if (m && m.id) localIds.add(m.id)
    }
  }

  // ① 删：只删【tombstone 点名的】，一条都不多删。
  //    ⚠️ 绝不能因为「merged 里没有」就删。merged 是某一时刻算出来的：
  //       t1 A 快照 A1   t2 B 快照 B1   t3 merge = M
  //       t4 A 的用户发了 m_new（A2 = A1 + m_new）
  //       t5 applyDelta(A2, M)
  //       用「差集删除」的话 m_new 会被删掉 —— 用户刚发的消息凭空消失，
  //       而且库里没有任何痕迹能看出是谁干的。
  //    这条也直接推出「合并结果过时不要紧」：删除不依赖 merged 的内容，
  //    写入一份过时的 merged 不会破坏任何东西，下次再合一次就收敛 —— 最终一致，不需要锁。
  const tombs = tombMap(merged)
  for (const map of tombs.values()) {
    for (const id of Object.keys(map)) {
      if (!localIds.has(id)) continue
      try { await msgs.del(id); stats.msgsDeleted++ } catch (e) {}
    }
  }

  // ② 加：merged 有、本地没有的。用 addMany —— 一个事务，要么全进要么全不进。
  //    逐条 add 的话中途失败会留下「合了一半」的库，那比不合更糟。
  const toAdd = []
  for (const cid of Object.keys((merged && merged.msgs) || {})) {
    for (const m of merged.msgs[cid] || []) {
      if (!m || !m.id || localIds.has(m.id)) continue
      const rec = Object.assign({}, m)
      // 这两个标记只在 merge 产物里有意义，写进 messages 表就是脏数据
      delete rec._cycleBroken
      delete rec._parentDangling
      toAdd.push(rec)
    }
  }
  if (toAdd.length) {
    try {
      await msgs.addMany(toAdd)
      stats.msgsAdded = toAdd.length
    } catch (e) {
      // 事务失败 = 一条都没写进去，不会留下半份
      stats.msgsAddFailed = String((e && e.message) || e)
    }
  }

  // 角色：内容不同才写
  const localChar = new Map(((local && local.chars) || []).map((c) => [c.id, c]))
  for (const c of (merged && merged.chars) || []) {
    if (!c || !c.id) continue
    const cur = localChar.get(c.id)
    if (cur && JSON.stringify(cur) === JSON.stringify(c)) continue
    // ⚠️ 空 avatar 不许覆盖本机已有的（v0.5.9.19，Q2-a）。
    //    put 是整条覆盖，而远端那份可能是不带头像的旧记录 —— 空值一进来就把本机设好的抹掉。
    //    和导入那条路用【同一个实现】，别在这儿再写一份。
    try { await chars.put(keepAvatar(c, cur)); stats.charsWritten++ } catch (e) {}
  }

  // kv：值不同才写
  const localKv = new Map(((local && local.kv) || []).map((e) => [e.k, e.v]))
  for (const e of (merged && merged.kv) || []) {
    if (!e || !e.k) continue
    // 第二道闸（v0.5.9.19）：主修在 merge 的入口，这里是防线 ——
    // 它是【所有】kv 写入的唯一出口，挡在这里能拦住「将来谁又新增一条写 kv 的路」。
    // ⚠️ 两道闸有主次：只做这一道的话，脏键会先进 merged（进而进日志、进统计）。
    if (!isSyncKey(e.k)) continue
    if (JSON.stringify(localKv.get(e.k)) === JSON.stringify(e.v)) continue
    try { await kv.set(e.k, e.v); stats.kvWritten++ } catch (e2) {}
  }

  return stats
}
