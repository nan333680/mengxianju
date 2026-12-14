import { kv, chars, msgs, mem, wb, scenes, uid, wipeAll, dbAdmin, DB_VERSION } from './db.js';
import { streamChat, onceChat, needsVision, fileToDataUrl, compressImage, fetchBalance, testConnection, webSearch, formatSearch, providerSpec, providerList, estimateTokens, estimateMsgTokens, isContextOverflow, fitHistoryByBudget, SEARCH_BACKENDS, addUsage, setUsageSink } from './api.js';
import { buildStablePrompt, buildTurnNote, askHits, decideKaomoji, decideEmoji, stripKaomoji, splitMessages, FREQ_PRESETS, detectKaomoji, dayLabel, DAYS_PER_YEAR, userSideLines, POV_STYLE_PRESETS } from './persona.js';
import { assembleSceneContext, cleanExample, cutAtSentence } from './scenectx.js';
import { PRESETS, getPreset, PARAM_DEFAULTS } from './presets.js';
import { t, tt, applyI18n, watchI18n, setLang, getLang, getActiveLang, refreshLang, LANGS } from './i18n.js';
import { THEME_COLORS, colorVars } from './theme.js';
// 角色卡（实验，v1.21.40）：解析与 PNG 打包都在这个独立文件里，
// 主文件只负责"选文件 / 落库 / 写出去"。
// ⚠️ 只 import 真用到的（v0.4.0 复查）：卡片现在是 parseCardAuto 一把抓
//    （PNG / CHARX / JSON 三种容器都认，PNG 里还优先读 ccv3 块），
//    parseCardJson / extractCardFromPng 在 app.js 里已经没人调了。
//    ⚠️ v0.5.8.7：isPng 又被用起来了 —— 合并后的导入入口要【先看文件头】再决定
//    走二进制还是文本分支。这条注释原来写着「isPng 没人调了」，别照着它删。
import { parseCardAuto, buildCardV2, makeCardPng, bytesToB64, readMkParams, entriesFromList, parseJsonSafe, normalizeCard, isPng, pickImportKind } from './charcard.js';
// v0.5.8.7：合并后的入口要判 CHARX（zip 容器）。ccv3 本来就在 charcard 的静态
// import 链上，这条不新增网络/体积开销，只是把已有的边显式化。
import { isZip } from './ccv3.js';
// 自动备份（v1.21.40）：纯逻辑，依赖全部注入，见该文件头部说明。
import { autoBackupIfDue, verifyLatestBackup, readLatestBackup, BACKUP_DIRS, KEEP as BACKUP_KEEP, DAY_MS as BACKUP_DAY_MS } from './autobackup.js';
// 导出 Markdown（v1.21.48）：纯函数，接一组消息吐一个字符串
import { buildChatMarkdown, markdownFileName } from './exportmd.js';
import { activePath, pathTo, setLeaf, pickLeaf, seedParents, siblings, deepestIn, leafKey } from './branch.js';
// 反复读检测（v0.5.5）：4-gram 重合率，阈值从真实备份量出来的，见该文件头。
import { worstRepeat, REPEAT_WARN, REPEAT_LOOKBACK } from './prose.js';
// 惯性动作检测（0.5.3.4）：她的动作模板（「捏后颈」「顿了一下」）每轮都被自己的旧消息强化。
// 抽象禁令没用，得给她一份【这一轮不许出现】的具体清单，见该文件头。
import { findCliches, templateHits } from './cliche.js';
// 去 AI 味（0.5.3.4）：发给模型的【历史副本】和她新写的东西都要洗一遍套话。
// 只改副本/新消息，库里已有的原文一个字不动 —— 见该文件头。
import { deflavorFor } from './deflavor.js';
// 错误翻译（v0.5.3.2，清单 §3.1）：一句话原因 / 下一步 / 按钮 / 该不该重试。
import { explain, diagText, shouldRetry } from './errorkit.js';
// 运行日志（0.5.3.5）：全局异常 + 最近 200 条上下文。这个应用此前一个 window.onerror 都没有，
// 出问题只能靠肉眼复现猜根因 —— 用户方向文档 P0-1 说的就是这个。
import { dlog, installDiag, setDiagCtx, diagEntries, diagClear, diagText as diagLogText } from './diag.js';
// 提示词检查器（0.5.3.5）：把「实际发出去的那份」切段标注来源，纯变换，见该文件头。
import { summarizePrompt, promptSummary } from './promptpeek.js';
import { normalizeArc, arcActive, arcFinished, atLastBeat, beatTurns, emptyArc, ARC_BEATS_MAX, ARC_CONSTRAINTS_MAX } from './storyarc.js';
// 内置示例卡（v0.5.3.2，清单 §3.2 L1）：一个角色都没有时，让人【立刻能试】
import { STARTER_CARD, STARTER_HOOK } from './starter.js';
import { normalizeStyleCard } from './stylecard.js';
// Psyche v1（0.5.3.6）：跨轮的心理状态 + 每轮的判断层。
// 两处都只在 send() 里用；任何一个坏了都必须能退回老路径（见 send 里那段注释）。
import { normalizePsyche, emptyPsyche, decayPsyche, applyPsycheDelta, psycheActive, psychePrompt, deriveLife, relationLine, applyRelation, lifeLine, LIFE_SLOT_DEFS } from './psyche.js';
// ⚠️ MOVE_NAME 不能删：评审撤了，但「这一轮用了什么」那个面板还在用它把 move 翻成中文
//    （app.js 的 inj 面板）。上一版按「评审撤了它就没用了」删过一次，tsc 当场报
//    TS2304 Cannot find name 'MOVE_NAME' —— 那是条会真炸的 ReferenceError，不是类型噪音。
import { runDirector, directorDelta, normalizeDirector, MOVE_NAME } from './director.js';
// 检查更新（v0.5.7）：多源竞速 + 取最大版本 + 失败静默，纯逻辑全在 updater.js 里。
import { checkUpdate, markChecked } from './updater.js';
// 活人感 v2（0.5.3.6）：独白 / 拟真节奏。
// v0.5.5.3：三条候选和评审撤了（理由见下面生成那段的注释），独白仍是独立一次请求。
// 失败一律退回老路径 —— 这一步坏掉不能挡住聊天（文档 §3 第 2 条）。
import { runInner } from './innerthought.js';
// 剧情小纲（0.5.8.9）：独立一次规划请求，见 plotoutline.js 头上那两段。
import { runOutline } from './plotoutline.js';
// 状态卡片（0.5.8.10）：每轮一条「她现在什么样」。
// 为什么单独一条通道、不并进判断层：见 posecard.js 头上那三条理由。
// 它【不挂 liveV2】—— 判断层关着的时候正是它最该在的时候。
import { runPose } from './posecard.js';
// 周期性反思（0.5.4.1，借 Generative Agents 的 reflection）：
// 把攒了几天的几件事合成一条更稳的看法，写回 beliefs。
// 一天最多一次，失败返回 null，不挡聊天。
import { runReflect, shouldReflect, applyReflect } from './reflect.js';
import { planCadence } from './cadence.js';
// 本地向量（0.5.3.6 辅助层）：模型在 APK 里，用 ONNX Runtime 跑，只做重复检测。
// ⚠️ 拿不到就返回 null（浏览器 / e2e / 老壳），上层必须当场退回关键词路径。
import { embedTexts, bestMatch } from './embedding.js';
// 主动消息通知（0.5.3.6 §6 方案 C）：原生到点弹一条预写好的话。
// ⚠️ 和上面一样，绝不在 www 里 import '@capacitor/xxx' —— 这个模块自己用 window.Capacitor 取。
import { proactiveAvailable, proactiveSetQueue, proactiveTakePending, proactiveStatus, proactiveSchedule, proactiveRequestPermission, proactiveStop, proactiveClear } from './nativeproactive.js';
// 记忆时间锚（0.5.2）：把「明天/昨天」换算成绝对剧情天数，并保留来源消息。
import { memoryLine, absolutizeMemoryText, memoryTimeRule, provenanceFor, sameMemory, memoryDay, memoryGrams, hasRelativeDay, MEMORY_KEYS, activeOnly, MEMORY_STATUS,
  MEMORY_KINDS, MEMORY_KIND_NAME, MEMORY_SCOPES, MEMORY_SCOPE_NAME, MEMORY_STATUS_NAME, normalizeMemory,
  memoryKey, keyWasDropped, MEMORY_SUBJECTS, shouldAutoCommit, isActiveMemory,
  // v0.5.5.5：整理后人称翻转检测 + subject 兜底（纯本地判定，见 memory.js 里那两段长注释）
  memPronounFlip, guessSubject } from './memory.js';
// 记忆写入审计（v0.5.6）：把「哪条路把哪条记忆改成了什么」记下来。
// 只在三条写入主路上挂，用户手动编辑不记（那是他自己干的）。见 memaudit.js 头上那段。
import { auditStart, auditPush, auditCommit, auditList, auditClear, auditToText } from './memaudit.js';
// 记忆检索（记忆 OS）：active 过滤 / 分支 / 优先级 / 预算 / dropped 全在 mempick.js，
// 这个文件只负责拿数据、按群聊视角过一遍、把结果存一份给「这一轮用了什么」。
import { pickMemories, memoryBlockText, MEMORY_BUDGET_SHARE } from './mempick.js';
// 酒馆正则（v0.4.0）：解析 + 应用都在 stregex.js 里，不碰 DOM 也不碰数据库。
// ⚠️ 红线写在那文件头上：正则只作用于【副本】（提示词 / 屏幕），永不回写存档。
import { parseStRegexList, applyStRegex, previewOne } from './stregex.js';
// 酒馆聊天记录（v0.4.0）：.jsonl / .json 的解析是纯函数，见 stchat.js 头部说明。
import { parseStChat, toMessages } from './stchat.js';
// 小说层（v0.5.2）：场景卡的数据形状与纯逻辑全在 scene.js，
// 出正文 / 出分镜 / 出场记在 scenegen.js，两边都不碰 DOM 也不碰数据库。
import { SCENE_LENGTHS, USER_MODES, USER_MODE_NAME, SCENE_STATUS, GUARDRAILS_MAX, TEMP_CAST_MAX, TRASH_DAYS, PREV_CTX_MAX, emptyScene, emptyBeat, beatCountFor, clampBeats, normalizeScene, sceneNames, countChars, checkQuality, sceneWordCount, sceneFilled, textToBlocks, dialogueToNarration, newSceneId } from './scene.js';
import { genProse, genBeatPlan, genLog, genTempCast } from './scenegen.js';
// 备份 / 同步共用的 kv 白名单，以及「空头像不覆盖」的唯一实现（v0.5.9.19，R35 §三 A/C/D2）。
// ⚠️ BACKUP_KV_PREFIXES 是【import 来的】，下面 WIPE_CHAT_PREFIXES 从它派生；别在本文件重新定义一份。
import { BACKUP_KV_PREFIXES, isBackupKey, keepAvatar } from './kvscope.js';
// 用量账本（R45）：流水在 IndexedDB 的 usage:<本地日>，不进备份、不进同步。
// api.js 不 import 业务模块，这里把记账函数注入进去（见 api.js 的 setUsageSink）。
import { beginCall, endCall, setAttempts, readUsage, aggregateUsage, flushUsage, usageDayKey, USAGE_KINDS, USAGE_KEEP_DAYS, USAGE_UNKNOWN, USAGE_PREFIX } from './usage.js';

// 语义复读判定线（0.5.3.6）：bge-small 余弦 >= 0.92 基本等于「同一件事又说一遍」。
// 和 prose.js 里按字数重合的 REPEAT_WARN 是两套阈值，两个角标可以同时出现在一条消息上。
// 定 0.92 而不是 0.85：0.85 会把「同一场景里正常承接」也算进去，角标会满天飞。
const REPEAT_VEC_WARN = 0.92;

// ⚠️ 这里绝对不能 import '@capacitor/xxx'！
// www/ 会被原样复制进 APK，WebView 里没有 node_modules，
// 裸模块名解析失败会导致整个 app.js 加载失败、界面卡死。
// 插件改为运行时从 Capacitor 注入的全局对象取，取不到就安全回退。

/** 是否跑在安卓原生壳里 */
function isNative() {
  try {
    const C = /** @type {any} */ (window).Capacitor;
    return !!(C && C.isNativePlatform && C.isNativePlatform());
  } catch { return false; }
}

/** 取原生插件（取不到返回 null，绝不抛错） */
function capPlugin(name) {
  try {
    const C = /** @type {any} */ (window).Capacitor;
    if (C && C.Plugins && C.Plugins[name]) return C.Plugins[name];
  } catch { /* ignore */ }
  return null;
}

// ================= 全局状态 =================
// 同一批总结最多重试几次（v1.21.35 新增）。
//
// 背景：0 产出时【不记账】（否则那批消息被标记"看过"却一条没留下，永久丢失），
// 但也不能无限重试 —— 有些批次内容确实重复，模型永远回 0。
// 试满这个次数就认为"确实没有可记的"，记账放行。
//
// ⚠️ 必须放模块级：runArchiveNow 和 summarizeIfNeeded 两条路都要用
//    （第一版写在 runArchiveNow 里，第二处引用直接 ReferenceError）。
const ZERO_RETRY_MAX = 3;

// ⚠️ 批签名与重试键（v1.21.38 修 P0-1/P0-2/P0-3）。
// 同样【必须放模块级】—— 归档（runArchiveNow）和总结（summarizeIfNeeded）两条路都用。
// 我这次第一版就是又写进了 runArchiveNow 内部，总结路径立刻 ReferenceError（上面那条注释白写了）。
//
// 签名：原来只用「长度 + 排序后首 id + 尾 id」，两个批次长度相同且首尾相同时会撞
// （中间 id 不同不影响）→ 同一段对话被重新切分、或导入数据 id 有规律重复时串批计数。
// 现在把全量 id 拼起来取哈希。
//
// 键：两条链路必须用不同 kv 键，否则互相清零 ——
// 归档成功时 kv.set(retryKey, {}) 会把总结路径攒的重试次数一并清空（退化成无限重试），
// 反之总结路径放行后 delete 也可能清掉归档的计数。
function zeroRetryKey(scope, charId) { return 'memZeroRetry:' + scope + ':' + charId; }
function batchSig(list) {
  const ids = list.map(m => m.id).sort();
  if (!ids.length) return '0:empty';
  const s = ids.join(',');
  let h = 0;
  for (let i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) | 0; }
  return ids.length + ':' + (h >>> 0).toString(36);
}

const DEFAULTS = {
  // ⚠️ v1.21.40：默认留空，改成让用户自己填。
  //
  // 以前这里写死了一把真 Key，"装完即用"是真的 —— 但 APK 一反编译就能拿走，
  // 一旦把包发给别人，就是你在替全世界的用量付费。
  //
  // 老用户不受影响，不用重填：loadSettings 里是 { ...DEFAULTS, ...saved }，
  // 他们库里存的 apiKey 会盖掉这个空串，自动继承。
  apiKey: '',
  baseUrl: 'https://api.deepseek.com',
  // v1.21.47：服务商档案（能力差异全在 api.js 的 PROVIDERS 里，这里只记选了哪家）
  provider: 'deepseek',
  model: 'deepseek-flash', visionModel: 'deepseek-flash',
  temperature: 1.0, maxTokens: 2048, topP: 1.0, reasoningEffort: 'low', contextRounds: 20,
  // 上下文预算（v1.21.54）：整个请求（人设 + 世界书 + 历史 + 本轮段）的输入上限，
  // 单位是估算的 token。48000 是折中：常见 64K 窗口下留得下回复，
  // 128K 窗口的用户可以往大调。撞爆窗口时还有自动降级兜底（见 send 的重试循环）。
  contextBudget: 48000,
  // ⚠️ emojiFreq 原来的默认值写的是 0.1，而档位表里没有这一档（0 / 0.15 / 0.35 / 0.6 / 0.95）——
  //    界面上就多出一个印着「0.1」的按钮（用户实测提过）。现在默认值也走档位表。
  kaomojiFreq: 0.15, emojiFreq: 0.15,
  verbosity: 'medium', splitMessages: false, splitMax: 3,
  // 长篇自动串联（v0.5.5）：只在「回复长度 = 长篇」这一档下生效。
  // 0 = 写完一段就停（默认）。2–4 = 这一段落完之后，接着自己再往下写几段。
  // ⚠️ 每一段都是一次完整请求、都是 6K 起的 max_tokens —— 默认必须是 0。
  epicChain: 0,
  // —— 剧情时间小步推进（0.5.9.8）——
  // 每轮回复后问一次模型「这一个回复在剧情里属于哪种节奏」，把结果累加进时间条。
  // 要解决的是用户报的「时间推进没用」：旧实现只认「第二天」这种跨天词，
  // 而真实对话每轮只走几十秒到几分钟，永远够不到那个阈值 —— 于是时间条整天不动。
  //
  // ⚠️ 默认【开】，但它有三道前置门，全都过了才跑：
  //    ① 现实模式（clockMode=true）—— 时间归手机管，不能再叠一层推进
  //    ② 当前角色 locked=true（时钟弹窗里那个「以我设定的时间为准」）
  //    ③ 没有 apiKey
  //    用户 61 个角色里 37 个锁着，所以开了这个开关也只有未锁的角色会动。
  // ⚠️ 它会花钱：每轮多一次几百 token 的小请求。关掉就完全回到旧行为。
  clockFlow: true,
  // 流速倍率。模型只给节奏档位（moment / short / scene），秒数由下表换算 ——
  // 也就是说「每轮走多久」是这里定的，不是模型算的。用户觉得快/慢就拧这一个数。
  clockFlowRate: 1,
  // 每条消息右下角那个 ⏱ 角标要不要显示（0.5.9.9 用户要的）。
  // 关掉只影响显示，时间条照常推进 —— 两件事分开，免得「嫌挤」的人只能整个功能都关。
  clockFlowChip: true,
  // —— 活人感 v2 总开关（0.5.3.6）——
  // 开：独白 + 判断各一次（并行），然后一条流式正文。回复里会有「没说出口的那一层」。
  // 关：完全回到 0.5.3.5 那条老路 —— 一次请求、一条流式、350ms 逐条上屏；
  //     独白 / 判断 / 拟真节奏 / 主动开场，一起停。
  //
  // ⚠️ v0.5.5.3：原来这里还有「三条候选 → 评审 → 条件重写」三步，撤了。
  //    不是因为慢才撤，是因为它【不成立】：官方 thinking_mode 文档写明思考模式下
  //    temperature 不支持（设了不报错、也没有任何效果），而 deepseek-flash 默认
  //    就开着思考。三条候选的 0.85/1.00/1.15 发出去是三个同样的请求，
  //    唯一的区别只剩末尾那句收/放提示 —— 付三份上下文 + 三份思考，买了两句话。
  //    用户实测「质量跟单条 high 差不多」，与该结论一致。
  // ⚠️ 只有两档（用户 m02892 第 2 条：开/关，直接管理全部），没有「只开一半」。
  // ⚠️ 判空一律写 `S.liveV2 !== false`：老库里没有这个键，undefined 必须当成【开】。
  liveV2: true,
  // —— 「角色自己的生活」（0.5.8.4）——
  // 它原本是 psyche.js 里一张写死的作息表，每轮无条件拼进「你本来在做这件事：X」，
  // 不受 liveV2 管（那个开关关着也照样给，见下面 lifeLine 那段注释）。
  // 用户的实际遭遇：聊着袋子里有什么，回复写「我头发还湿着」—— 查卡、查世界书、查备份
  // 全查不到，因为它是代码里的一行。所以这一版把它挖出来：能看、能改、能关。
  //
  // ⚠️ 默认【开】：它原本就是无条件生效的，默认关等于静默改掉所有老角色的行为。
  //    判空一律写 S.lifeSelf !== false（和 liveV2 同惯例，老库里没这个键）。
  // ⚠️ 关掉只关【那句话】，不关 busy / energy —— 那两个决定回车速度和语气（planCadence
  //    直接吃这两个数），和「要不要说出她在做什么」是两件事。见 deriveLife 的注释。
  lifeSelf: true,
  // —— 「记住东西在哪」（0.5.8.10）——
  // 每轮一个小请求：她现在在哪｜什么姿势｜手里｜身上｜身边搁着什么。
  // 治的是「眼镜放桌上了，五轮之后只剩『摘下』」这类细节丢。
  //
  // ⚠️ 默认【开】，而且【不挂 liveV2】：它答的是「东西在哪」，不是「她怎么想」。
  //    判断层关着的机器（实测用户就是关着的）恰恰是它最该在的时候 ——
  //    那种机器上一轮状态通道都没有，全靠注意力，十几轮之后就断。
  // ⚠️ 判空一律写 S.poseCard !== false（和 liveV2 / lifeSelf 同惯例）。
  poseCard: true,
  // —— 精简模式（0.5.9.24 / R44 P1-4 / T3）——
  // 一个开关同时关掉【状态卡】和【剧情时间小步推进】这两路「每轮多一次」的辅助请求，
  // 独白和判断【不动】：它们是活人感的地基，关掉是撤功能不是省钱。
  //
  // ⚠️ 默认【关】，判空写 S.liteMode !== true —— 和上面 liveV2 / poseCard 的「!== false」
  //    方向相反。老库里没有这个键，undefined 必须当成【关】：它是省钱开关，
  //    不能因为读不到就替用户省钱（那等于静默改掉所有老用户的回复细节）。
  // ⚠️ 它只是【门】，不改 poseCard / clockFlow 存的值。用户原来把状态卡关着、
  //    开了精简模式再关掉，状态卡必须还是关着的 —— 所以这里不许写 saveSettings({ poseCard: false })。
  // ⚠️ 门一共【两处】：poseOn（app.js:9604）和 clockFlow 那个 else-if（app.js:10713）。
  //    以后再加「每轮都发」的辅助调用，也要过这一道，不然这个开关会漏。
  liteMode: false,
  // 作息表的【稀疏覆盖】：key = 档位的起始小时（'0' / '7' / '10' / '13' / '15' / '19' / '23'），
  // value = 候选词数组（一行一个）。空数组 = 这一段不写。
  // ⚠️ 只存用户在设置页改过的段 —— 没改过的段落在库里没有这个键，继续用内置表。
  //    存成整份副本的话，以后内置表改词，这些人的表就永远冻在改动那一天。
  lifeSlots: {},
  typingDelay: 1.0, showTyping: true, hesitation: true,
  longMemory: false, theme: 'dark', themeColor: 'violet', fontSize: 15, showUsage: false,
  // 聊天背景（v0.5.7.4）：暗化默认 50 —— 给 0 的话第一次选完背景会被自己的照片晃到眼。
  bgDim: 50, bgBlur: 0,
  // 气泡不透明度（v0.5.7.5）：只有在设了背景图时才生效 —— 没图时 applyChatBg 强制写回 1，
  // 所以不设图的人看到的气泡和以前一模一样。
  bubbleAlpha: 100,
  // 朗读（v1.21.56）：她说完自动读出来。默认关 —— 不是所有人任何时候都想被念出声。
  ttsOn: false,
  // 默认【关】：你手动加的记忆，整理时原样保留，她不许改也不许删
  allowEditMine: false,
  // 剧情时间是否细化到「几点几分」（全局开关，默认关 = 保持只有"第几天+时段"）
  // 「我的设定」：角色级字段 char.myProfile 才是生效值（v1.21.47 起）。
  //
  // v0.5.5.2：默认值改成【空】。原来这里是一段 570 字的通用模板 ——
  //   它会原样编译进 APK（反编译不用运行就能逐字读到），所以只能写不含个人信息的东西，
  //   而一份「通用的我」对谁都不像。真正那份在 settings.myProfile，由用户在设置页自己填。
  //   默认空 = 没设就没有「# 关于对方」这一段，比她读一份假自述好。
  // 它每轮都注入 system、是稳定前缀（命中 prefix 缓存），改一次会整体失效一次。
  myProfile: '',
  // 「世界书」总开关（v1.15.2 起）：关掉就完全不注入任何世界书条目。
  // 三套库（角色组 / 单独角色）都受它控制。
  //
  // ⚠️ 默认改成【开】（v0.4.1.3）。起因（用户实测原话：「导入没用…提示导入成功了但没显示」）：
  //    默认关着时，导入世界书文件会报「已导入 1 个角色组」却【一条都不注入】；
  //    而且世界书页那两个入口当时是灰的、点了没反应 —— 他连内容都看不到。
  //    空库注入的是空字符串，所以开着对没建过条目的人零成本；
  //    真手动关过它的人（kv 里存了 false）不受这次改动影响。
  worldbookOn: true,
  // —— 称谓层（v0.5.2，小说模式的前置）——
  // 目的：正文里「她怎么叫你」这件事以前只能散落在我的设定那段散文里，
  // 模型于是自由发挥（一会儿叫名字、一会儿叫「用户」、一会儿旁白写「他」）。
  // 下面四项是【结构化】的那一份，只影响措辞，不影响任何行为。
  // ⚠️ 默认值刻意全是「等于现状」：userName 空 = 就叫「你」、
  //    userPronoun 'you' = 旁白也用「你」（老版本的行为），所以老用户不受影响。
  userName: '',
  // 'you' | 'he' | 'she' | 'ta'（TA）| 'it'（它）| 'name'（只用名字，不用代词）
  userPronoun: 'you',
  // 'lead'（主角）| 'side'（在场配角）| 'off'（不在场）
  userIdentity: 'lead',
  userAddressDefault: '',
  // 「我的居住环境」：全局一份。对方住的地方长什么样。
  // 加它的原因：模型没有环境设定时会自由发挥——凭空编窗外、编房间、编天气，
  // 跟用户实际的情况打架（长期记忆也拦不住，记忆记的是"事件"不是"环境"）。
  myEnv: '',
  // 非对话描写档位（角色级）：控制括号里的内容写多详细，和「回复长度」是两个独立的上限
  descLevel: 'mid',
  // 描写驱动力（v1.21.31 新增）：管【括号里必须写成什么样】，和 descLevel 并列。
  //   descLevel   管上限（最多写多长）
  //   detailDrive 管结构（必须写成什么形状）
  // 默认 off = 不额外约束，保持所有老角色的现状。
  detailDrive: 'off',
  // 视角开关（角色级，v1.21.47 及以前）：开着时强制她只从自己的视角写。
  // ⚠️ v1.21.48 起被 povStyle 取代 —— 这个键【只留给老数据读】，不再写、不再读进 prompt。
  //    不删它：老备份导回来还得认。
  povLock: false,
  // 叙事视角档位（角色级，v1.21.48）：'' / L1 / L2 / L3 / L4，见 persona.js 的 POV_STYLES。
  // 空串 = 不注入任何视角段落 = 老版本 povLock=false 的行为。
  povStyle: '',
  // 强制聊天模式（角色级）：开着后，他会"听不见"对方括号里的心理活动，
  // 只从观察里推 —— 治"像读心"的毛病。默认关（有读心设定的角色不需要）。
  thinkMode: false,
  // 「外貌」（角色级）：她此刻的穿着和状态。二十来字就够，随时改。
  // 和人物设定分开存 —— 人物设定是"她是谁"（基本不变），这里是"她此刻什么样"（随时会变）。
  appearance: '',       // 长期基线：右上角 ✓ 保存的
  appearanceLive: '',   // 临时覆盖：「立即生效」写的，优先于上面那条
  appearanceOn: true,   // 开关：关掉后内容留着但不再注入 prompt
  clockDetail: false,
  // 自动备份频率（v0.4.3.2，全局）：每几天写一份。0 = 关掉自动备份（仍然会自检旧备份）。
  // 默认 1（一天一份），和 v1.21.40 引入它时的行为一致 —— 老设置没这个键，按 1 算。
  backupEveryDays: 1,
  // 「写字台」（v1.21.48，全局）：输入框最多长到几行。默认 3 —— 比现在的 120px 长，
  // 又不会一打字就把聊天记录顶掉。想写长段的人自己在设置里往上调。
  inputMaxH: 3,
  // 回车键做什么：true = 回车即发（老行为，默认）；false = 回车换行、按按钮发。
  // ⚠️ 安卓上没有 Ctrl，所以「回车换行」这一档必须靠【发送】按钮，不能学桌面那套 Ctrl+Enter。
  enterSend: true,
  // 「时间跟现实走」（全局开关，v1.20.21 新增）。
  // 开着时：时间不再由你手动调，而是按手机真实时钟走 —— 第几天从开启那刻算起，
  // 时段和季节读系统时间。手动时间条会缩成只读的一行。
  //
  // ⚠️ 默认值是 true，但【升级安装会被迁移成 false】（见 loadSettings）。
  //    约定：新装默认全局开，更新安装继承旧行为（别把他手动设的时间顶掉）。
  clockMode: true,
  globalOverride: false,
  // —— 联网搜索（默认关，纯本地）——
  // 只在用户明确打「/搜 xxx」时才联网。不自动触发。
  // ⚠️ v1.21.40：同样改成留空（理由见上面 apiKey 那条）。
  //    searchOn 仍是 true —— 这个开关只管"允不允许联网"，
  //    真要用还得自己在设置里填 Key，没填时状态栏会写「缺 key」。
  searchOn: true,
  searchKey: '',
  // 搜索后端（v0.4.0）：原来只有 Tavily 一条路，等于逼用户再注册一家。
  // 'zhipu' 时 searchKey 留空就复用主 API key —— 能省一步就省一步。
  searchProvider: 'tavily',
  searchCount: 5,          // 每次取几条结果
  // 记忆管理（可在设置里调）
  archiveKeep: 30,         // 归档时「保留最近多少条」不归档（独立于记忆节奏）
  autoArchive: true,       // 自动滚动归档：超过保留数就把最早的收起来（不用手点）
  // ⚠️ v1.14.0 调过：默认值原为 30 / 10 / 20，反馈"记忆太频繁、太杂"。
  //    30 条就总结一次 = 十几轮就来一轮，模型每次还倾向于凑满 5 条，
  //    很快就顶到上限，然后开始丢掉早先更重要的记忆。
  //    放宽到 50 / 20：总结更少、整理更少，单次质量比数量重要。
  memSummarizeEvery: 50,   // 攒够多少条消息，总结一次新记忆
  // ⚠️ 这里【没有】memDedupeEvery（2026-10-15 删）。它原来写着「每隔多少轮查重整理一次」，
  //    但查重门槛从 v1.21.28 起就改成看【新增记忆条数】了（见 dedupeIfNeeded 的 grownEnough），
  //    这个键只剩界面自己在读写 —— 用户在设置页改它，行为不会有任何变化。
  //    整理节奏现在由 memLimit 唯一决定：新增到上限的一半（至少 3 条），或总数 ≥ 80% 上限。
  memLimit: 20,            // 记忆条数上限
  // 历史消息带时间标记（C-B，2026-09-28 新增）。默认开。
  // 只在"时间变了"的接缝上标一条（换时段/换天），不是每条都标 —— 见 markHistoryTime。
  historyTime: true,
  // 界面语言（v1.21.61）。只影响界面文字，不影响模型输出。
  // 默认「跟随系统」：手机换语言，App 跟着变。
  lang: 'system',
  // 主动消息通知的间隔（小时，§6 方案 C）。
  // 2~12 之外会被原生侧夹回来（ProactiveScheduler.clampHours），这里给个默认 6 小时：
  // 一天最多弹三四次，够了 —— 再勤就是推送轰炸，不是"她想起你"。
  proactiveHours: 6,
  // 时段对应的小时范围（她按这个理解"早上""傍晚"具体几点）
  clockRanges: {
    dawn: [0, 5], morning: [5, 9], forenoon: [9, 11], noon: [11, 13],
    afternoon: [13, 17], evening: [17, 19], night: [19, 23], lateNight: [23, 24],
  }
};

// 可被角色单独设置的参数（其余如 API Key / 主题仍是全局的）
const CHAR_KEYS = [
  'temperature', 'maxTokens', 'topP', 'reasoningEffort', 'contextRounds',
  'kaomojiFreq', 'emojiFreq', 'verbosity', 'epicChain',
  'splitMessages', 'typingDelay', 'hesitation', 'showTyping', 'longMemory',
  // 非对话描写档位（控制括号里写多详细）—— 上限
  'descLevel',
  // 描写驱动力（控制括号里必须写成什么形状）—— 结构，与 descLevel 并列、互不覆盖
  'detailDrive',
  // 视角锁定（老字段，只读不写，见 DEFAULTS 里的说明）
  'povLock',
  // 叙事视角档位（v1.21.48）：'' / L1 / L2 / L3 / L4
  'povStyle',
  // 外貌：她此刻的样子（每轮注入，位置固定在角色设定之后）
  'appearance', 'appearanceOn', 'appearanceLive',
  // 强制聊天模式：把"括号"的语义掰正（他括号里的心理活动她听不见）
  'thinkMode',
  // 允许她整理记忆时改动"我自己加的那几条"。放角色页 = 每个角色各设各的。
  'allowEditMine',
  // 联网搜索（角色级三态）：'' / undefined = 跟随全局，'on' = 强制开，'off' = 强制关。
  // 单独一个键，不复用全局的 searchOn（那个是布尔，语义不同，混在一起会互相覆盖）。
  'searchPolicy',
  // 时间是否跟现实走（角色级三态，v1.20.21）：'' / undefined = 跟随全局，
  // 'on' = 这个角色强制跟现实走，'off' = 这个角色强制保持手动。
  // 和 searchPolicy 完全同构 —— 优先级：角色级 > 全局。
  'clockPolicy',
  // 风格卡（v0.5.3.2 · 清单 §7.3）：{ sample, ban[] }。角色级 ——
  // 每个角色的腔调不一样，全局一份没法用。只在填过的时候进提示词。
  'styleCard'
  // 注意：记忆的节奏参数（总结间隔 / 条数上限）**不在这里** ——
  // 它们是全局统一的，改在「设置 → 记忆管理 → 记忆节奏」。查重整理没有单独旋钮，
  // 门槛由条数上限决定（见 app.js 里 dedupeIfNeeded 的注释）。
  // 记忆的内容则完全按角色走（memories 表里按 charId 分）。
];

/**
 * 「三态键」：不写这个键 = 跟随全局（v0.3.1 归纳）。
 *
 * 起因：descLevel(v1.21.31) / detailDrive(v1.21.32) 引入时，编辑页保存会把当时生效的值
 * 写进角色，而 effSettings 是【角色值优先】—— 于是设置页改这两个档位，对那批角色
 * 【零效果】，toast 却承诺"下一条回复生效"。作者为这两项补过三态（编辑页选「跟随全局」
 * 就不写这个键），但【没有任何一条路径能把已经写进去的值清掉】：
 *   1) 编辑页选「跟随全局」保存 —— chars.put({...c, ...data}) 会把 c 上的旧值留下
 *   2) 勾「覆盖全局设定」广播   —— params 里没这个键，其他角色的旧值原样保留
 *   3) 导入角色卡               —— pickCharParams(S) 把全局值复制进新角色
 *   4) 已存在的角色             —— 快照还躺在库里（实测 19 个角色全带 descLevel）
 * v0.3.1 四条一起修，并做一次性迁移（migrateFollowKeysToGlobal）。
 */
const FOLLOW_KEYS = ['descLevel', 'detailDrive', 'verbosity'];

/** 回复长度的中文名（只在 toast / 弹窗里用；控件本身的文案在 index.html 的 option 里） */
const LEN_LABEL = { veryShort: '很短', short: '短', medium: '中等', long: '长', epic: '长篇' };  // 必须和 index.html 三个 select（s-/e-/g-）的 option 文案逐字一致

/** 从一份参数里摘掉三态键 —— 用于"继承全局"的场合（新建角色/导入卡） */
function omitFollowKeys(o) {
  const c = { ...o };
  for (const k of FOLLOW_KEYS) delete c[k];
  return c;
}

/** 从全局设置里抽一份角色参数（新建角色时作为初始值） */
function pickCharParams(s) {
  const o = {};
  // 跳过 undefined：编辑页的 data 里没有 topP（界面上也没这个控件），
  // 照抄会把全局设置里的 topP 抹成 undefined 并持久化。
  for (const k of CHAR_KEYS) if (s[k] !== undefined) o[k] = s[k];
  return o;
}

/**
 * 计算某角色实际生效的参数
 * - globalOverride = true  → 全部用全局设置
 * - globalOverride = false → 角色自己设过的用角色的，没设的回退到全局
 */
function effSettings(char, s) {
  const out = { ...s };
  if (s.globalOverride || !char) return out;
  for (const k of CHAR_KEYS) {
    const v = char[k];
    if (v !== undefined && v !== null) out[k] = v;
  }
  return out;
}

let S = { ...DEFAULTS };
let curCharId = null;
// 操作序号（T2 P0-2）：只在「这次操作还在同一现场」时才允许它去动光标/重绘。
// 用户点了编辑重发，在等记忆整理的那几百毫秒里又去改了输入框、或又发了消息 ——
// 旧操作回来时不能把新现场盖掉。发新消息也算「现场变了」，所以 send() 也 ++。
let _opSeq = 0;
let curChar = null;
let allChars = [];
// 续写指令（v1.21.54 提到模块级）：以前这串字面量写死在 apiMsgs 里，
// 现在拼装前要先估它的 token，两处必须用同一份，不能再各写一遍。
const CONT_NUDGE = '（继续往下写，接着上一段，不要重复已经写过的内容）';
// 上一轮请求的估算用量（含固定段），设置页拿它显示「现在占了多少」。
let lastPromptTokens = 0;
// 上一轮「实际发出去的请求」快照（0.5.3.5 提示词检查器）：只在内存里，
// 覆盖式保存，不含图片二进制。发一条就能在设置 → 诊断里看它长什么样。
let lastPromptSnap = null;
// 去味记录（0.5.3.5，方向文档 P0-3）：最近 50 条「洗之前 → 洗之后」。
// 只记【她新写出来的那一条】—— 历史清洗每轮十几条，全记的话真东西立刻被挤掉。
// 存内存不落库：这是排错用的现场，不是用户数据；重开应用清空是合理的。
const DEFLOG_MAX = 50;
const defLog = [];

let pendingImages = [];
let pendingNotes = [];   // 和 pendingImages 一一对应，每张图自己的说明
// 这一轮挂在输入框上的附加功能（v0.4.4）：[{k:'search'|'direct', arg}]。
// 发出去、或从消息回填时被重写；按发送键之后清空（不继承到下一轮）。
//
// ⚠️ 审计 F9（查过，有意不改）：这里【不记 charId】—— 切角色时挂着的功能留着，
//    和输入框里的草稿同一待遇（切角色本来就保留草稿，见 selectChar）。
//    chip 画在输入行上、肉眼可见，不是「隐形开关」，所以不必跟着角色清。
//    真要改就得连正文一起清（「输入行状态跟着角色走」），那是另一套交互。
let pendingCmds = [];
// 「绝对指令」（0.5.3.7）：用户 m03812/m03848 要的那个「比软件层面优先级还高的绝对最高」。
//
// 和「本轮更改」的区别：
//   · 本轮更改（direct）只活一轮，发出去就清空，优先级只是「高于固定写法规则」；
//   · 绝对指令（hard）【一直存在】，跨轮跨重启，只有手动点 ✕ 才撤，
//     并且明写「和上面任何一条冲突，让位的是那一条」。
// 存放：角色级（用户明确「单独角色使用，不要全局」），kv 键 'hard:' + charId，
//   值 { arg, at }。null = 没挂；挂上但没写内容时 arg 是空串（不注入，只占着槽）。
// 为什么走 kv 而不是 char 字段：它是「临时挂着的指令」，不是角色设定的一部分 ——
//   写进 char 会被角色导出/角色卡带走，也会被「恢复默认」之类的地方当成性格。
let hardCmd = null;
// 正在打字（绝对指令的槽改了要存盘，但不必每个按键都写一次库）
let hardSaveT = null;
// 0.5.3.7 修：防抖期间那一份还没落盘的内容 { id, on, arg, at }。
// 为什么必须有它：定时器到点才去读【全局】curCharId / hardCmd —— 而 400ms 里
// 用户完全可能已经切了角色（selectChar 会 loadHardCmd 把 hardCmd 换成新角色的），
// 那时写进去的是新角色的键，旧角色最后那几个字就永远没了。
let hardSaveP = null;
/** 绝对指令的字数上限（0.5.3.7）：它原样进提示词，几千字会把上下文整段吃掉 */
const HARD_MAX = 2000;
let hardLongWarned = false;
// ⚠️ 0.5.9.21：原来这里有一套「缺星号那一层就自动重写一次」的计数（innerMiss）。
//    整体关掉了 —— 理由见重写条件那段注释（app.js 的 _needInner）。
//    计数条件没了，这套持久化也就是死代码，一并删掉，不留着占地方。
// 「本轮更改」的余温（v0.4.2.2）：上一轮他提的要求，这一轮还作数一次。
// null = 没有；{ arg, msgId } = 上一轮那一条（msgId 用来点 ✕ 取消时回写落库消息）。
// ⚠️ 只延续【一轮】：每轮发完就重算 —— 本轮没再提，这个变量当场清空。
let carryOver = null;
let abortCtl = null;
let busy = false;
let _pickingImages = false;   // 正在读文件/压缩图片，这期间不要再叠一批，也别让发送抢跑
let editingId = null;
let editingAvatar = null;
let editPresetKey = null;

/**
 * 取元素（按 id）。
 *
 * ⚠️ 返回类型【故意是 any】，不是疏忽：
 *    这是 JS 项目，元素类型全靠 HTML 里的 id 约定，没有地方能把
 *    "s-apikey 是 input、messages 是 div" 这一层告诉 tsc。写成 HTMLElement
 *    会产生三百多条 .value / .checked / .dataset 的假报错，把真正的问题淹掉 ——
 *    实测：写成 HTMLElement 时 tsc 报 348 条，其中 327 条是这一类。
 *    改成 any 之后剩下的才是能看的（v0.4.0 就是靠它抓到 clockState 被整段冲掉
 *    和 _renderView 那个被丢掉的参数）。
 *    代价：元素上写错字段名 tsc 不再拦 —— 这个代价换来的信噪比是值的。
 * @type {(id: string) => any}
 */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * 正文渲染：先转义，再把【成对的单星号】变成心里话。
 *
 * 0.5.8.6（引号格式）：她的消息里，引号里是说出口的台词，引号外是叙述
 * （动作 / 神态 / 环境），一对星号是心里没说出口的那句。
 * 心里话要用另一个样子显示（斜体 + 稍淡），否则和台词混在一起。
 *
 * ⚠️ 引号在这里【不做任何处理】，原样显示 —— 这一步只管星号。
 *    0.5.3.4 的三通道定义里台词和叙述是反的（括号=外面、括号外=台词），
 *    现在反过来了；但【渲染】不需要知道这件事，所以这里没有跟着改逻辑。
 *
 * ⚠️ 四条约束，改之前先看：
 *  1. 必须先 esc 再替换。反过来的话，<img src=x onerror=...> 里夹一对星号
 *     就能把内容送进 HTML。
 *  2. 单个星号不算 —— 必须是【一对】。模型偶尔会漏写后半，那种就原样显示
 *     （宁可露出一个星号，也不要把后面半条消息吞进斜体里）。
 *  3. 不能用 lookbehind（(?<=...)）：Android WebView 在旧系统上会直接抛
 *     SyntaxError，整个脚本加载失败。所以用 (^|[^*]) 捕获前缀再拼回去。
 *  4. **两个星号**是 markdown 加粗，别把它当心里话：body 不允许出现 *，
 *     末尾再用 (?!\*) 挡住第三颗星。
 */
const INNER_RE = /(^|[^*])\*([^*\n]{1,300})\*(?!\*)/g;
const INNER_OPEN = '<em class="inner-thought">';

/**
 * 流式阶段的渲染（0.5.9.15，Q3）。
 *
 * 为什么需要它：流式阶段原来写的是「acc 去掉所有星号之后的纯文本」。
 * 落库后走 renderBody 变成 <em> 斜体 + 完整排版，
 * 于是每次回复收尾都「刷新」一下。用户说的「输出分两段、中间刷新」里，
 * 这一层跳变【每一轮都会发生】；重写回路只是叠在上面的第二层。
 *
 * 这里只做「成对的星号 → 内心层」这一步：
 *   · 不做括号挖走 / 块级星号 / 行首孤星 —— 那要跑完整 renderBody，每帧太贵。
 *     代价是落库重绘时这几样仍会有一次【小】跳变，确认可接受。
 *   · 末尾没配上的星号【直接不显示】。不能让它漏在屏幕上 ——
 *     用户定过规矩：要么渲染成心里话，要么干脆不显示，不能露出裸星号。
 *     下一个 chunk 一到它就会闭合，所以是「晚半秒出现」，不是丢内容。
 */
function streamInnerHtml(s) {
  const raw = String(s || '');
  INNER_RE.lastIndex = 0;
  let out = '', last = 0, m;
  while ((m = INNER_RE.exec(raw))) {
    // ⚠️ 三段（前缀 / 内容）都要 esc：模型完全可能在内心层里写 < 和 &。
    out += esc(raw.slice(last, m.index)) + esc(m[1]) + INNER_OPEN + esc(m[2]) + '</em>';
    last = m.index + m[0].length;
  }
  out += esc(raw.slice(last).replace(/\*/g, ''));
  return out;
}

/**
 * 第 1 步（v0.5.4.5，v0.5.5 放宽）：块级强调。
 * 模型会把一对星号写成【独占一行】，那是 markdown 的块级写法，不是行内强调 ——
 * 行内规则要求星号在同一行，所以它一直没被接住：
 * 两个孤星号原样露在屏幕上，中间那段也没有变暗淡。
 * v0.5.5：行判定从「恰好一颗」放宽到 1~3 颗 —— `**` 单独一行不再是漏网的。
 */
function pairBlockStars(html) {
  const lines = html.split('\n');
  /** @type {string[]} */
  const out = [];
  /** @type {string[]|null} */
  let buf = null;
  for (const ln of lines) {
    // 独占一行的星号是块级定界符（v0.5.5：从「恰好一颗」放宽到 1~3 颗）。
    //
    // ⚠️ 不校验开闭星数是否配对：`**` 开、`*` 闭也认。
    //    模型写得随便（实测它会把心里话写成 **…**），宽松是有意的。
    //    别在这里加配对校验 —— 加了就把模型正常的写法挡回去。
    if (/^[ \t]*\*{1,3}[ \t]*$/.test(ln)) {
      if (buf === null) buf = [];
      else { out.push(INNER_OPEN + buf.join('\n') + '</em>'); buf = null; }
      continue;
    }
    if (buf !== null) buf.push(ln); else out.push(ln);
  }
  // 只有一个、没配上：它本来就是该被清掉的残留，内容原样放回
  if (buf !== null) out.push(...buf);
  return out.join('\n');
}

/**
 * 第 3 步（v0.5.4.5）：行首孤星（模型漏写右边那个星号）。
 * 只在这一行后面【再没有别的星号】时才成立 —— 还有的话那是正常成对，第 2 步已经收走了。
 * 渲染到【行尾】不是消息尾：就算真的判错，也只吞一行，不会把后面半条消息吞进斜体。
 */
function headStarAt(lines, i) {
  const line = lines[i];
  const m = line.match(/^[ \t]*\*(?!\*)/);
  if (!m) return null;
  // 本行后面还有星号：那是正常成对，第 2 步已经收走了
  if (line.slice(m[0].length).indexOf('*') >= 0) return null;
  // ⚠️ 后面几行还有星号：那多半是【跨行的一对】的开头（*我\n其实不想说*），
  //    在这里删掉它会把整段拆坏 —— 跨行成对由 ttsClean 那条宽松规则负责。
  if (lines.slice(i + 1).join('\n').indexOf('*') >= 0) return null;
  return m;
}

function renderHeadStar(line, i, lines) {
  const m = headStarAt(lines, i);
  if (!m) return line;
  return line.slice(0, m[0].length - 1) + INNER_OPEN + line.slice(m[0].length) + '</em>';
}

/**
 * 正文渲染（v0.5.5 起五步，顺序不能乱）。
 *
 * 0.5.3.4 那版的取舍是「宁可露出一个星号，也不要把后面半条消息吞进斜体」。
 * 用户已经明确要求改成另一头：**要么渲染成心里话，要么干脆不显示，不能露出裸星号**。
 * 吞错了只吞一行，这个代价可以接受；露一个星号在屏幕上，每次看到都出戏。
 *
 * ⚠️ 顺序：挖括号 → 块级 → 双星号 → 行内成对 → 行首孤星 → 清残留 → 填回括号。
 *    反过来的话，形态 A 的行首 * 会先被「行首孤星」吃掉，块级那两行就配不上了。
 *
 * 两个 v0.5.5 的修复，用同一段用户实测支撑：
 *
 * 1) **`**…**` 按心里话渲染，不是加粗。** 用户看到的是「屏幕上露出字面两颗星、
 *    星号之间那段也不变暗」—— 也就是说她写下 `**` 的地方，内容本来就是她的内心独白，
 *    她只是以为心里话要用两颗星包起来。所以按意图渲染成 `inner-thought`，而不是删记号：
 *    删了那段就变成台词，语义正好反了。
 *    也刻意**不**渲染成粗体 —— 提示词早就明令禁止（persona.js:518「不要用两个星号」），
 *    渲染成粗体等于奖励她不听话。
 *
 * 2) **括号里不解析星号。** `(*^ω^*)` 里恰好成对的两颗星会被 INNER_RE 当成心里话的
 *    定界符，整条变成暗色斜体的「^ω^」—— 不是显示问题，是内容被改掉了。
 *    三通道里括号只放动作，本来就不该在括号里解析星号，所以整段先挖出来、最后填回。
 *    ⚠️ 由此带来的行为变化：括号里的心里话（（*我其实不想去*））不再变暗，按动作处理。
 *
 * ⚠️ 「清残留」只清【行首/行尾】的星号。中间的别动 —— 那是颜文字（星号夹斜杠那个）
 *    和 `**加粗**` 里的记号；括号已经先挖走了，这里再删就把人家正常的表情弄坏了。
 */
function renderBody(s) {
  let html = esc(s);
  // —— 第 0 步：把括号整段挖出来 ——
  //
  // ⚠️ 0.5.8.6（引号格式）：这一步【必须保留】，别因为「括号不再是通道了」就删掉。
  //    三条理由（删过一版，被拦下来了）：
  //    ① e2e-star 有五条断言守的就是「括号里有成对星号 → 不解析」；
  //    ② 老消息里 `（*我其实不想去*）` 这种显示会变 —— 验收要求「老对话显示不变」；
  //    ③ 群聊旁白仍然是整行括号（§4.6 延后），同一份 renderBody 要伺候两套约定。
  //    代价只是一次正则；新格式下她不写括号，这一步对她是空操作。
  //
  // ⚠️ 引号在这里【不解析】，原样显示，这是有意的。
  //    中文弯引号（U+201C/U+201D）不会被 esc 转义；半角 " 会变成 &quot; ——
  //    将来要加「引号调淡」那种样式，得按 esc 之后的实际字符去找，别按裸 " 找。
  // 用私用区字符占位，正文里不会出现（用户内容在这里已经过 esc，不会被转义成别的）。
  // 不匹配嵌套括号：`（她（笑）着说）` 挖不出来，里面若有星号仍会被当心里话 ——
  // 那是既有行为，不在这次的范围里。
  const holes = [];
  html = html.replace(/[（(][^（）()]{0,300}[）)]/g, (m) => {
    holes.push(m);
    return '\ue000' + (holes.length - 1) + '\ue001';
  });
  html = pairBlockStars(html);
  // —— 第 2 步：双星号 = 心里话（见函数头 1)）——
  // 允许 2~3 颗：模型有时写成 `***…***`。内层不含星号，嵌套形态会降级（只内层变暗）。
  html = html.replace(/\*{2,3}([^*\n]{1,300})\*{2,3}/g, INNER_OPEN + '$1' + '</em>');
  html = html.replace(INNER_RE, (m, pre, body) => pre + INNER_OPEN + body + '</em>');
  html = html.split('\n').map((ln, i, arr) => renderHeadStar(ln, i, arr)).join('\n');
  html = html.split('\n').map(ln => ln.replace(/^[ \t]*\*+/, '').replace(/\*+[ \t]*$/, '')).join('\n');
  // —— 最后一步：把括号填回去 ——
  html = html.replace(/\ue000(\d+)\ue001/g, (m, i) => holes[Number(i)] || '');
  return html;
}

/**
 * 把一条回复按空行切成几块（v0.5.4.6「从这段起重写」）。
 * 实测 973 条她的消息里 690 条用空行分段，切段很稳。
 * ⚠️ 只给【分段模式】用。日常渲染不走这条路 ——
 *    正文是 white-space:pre-wrap 的整块文本，段落不是独立 DOM 元素；
 *    而 pairBlockStars 会把块级星号跨段包进一个 <em>，
 *    在日常生活中按段包 <span> 会拆出非法嵌套（</span></em>）。
 */
function splitParas(text) {
  return String(text || '').split(/\n{2,}/).map(x => x.trim()).filter(Boolean);
}

/**
 * 模型输出和保留段的接缝去重（v0.5.4.6）。
 *
 * 提示词里已经写了「不要重复、不要改写、不要总结」，但模型习惯写完整回复，
 * 所以这里再兜一层：输出开头如果是保留段结尾的重复，切掉。
 * ⚠️ 最短 12 字才认 —— 太短（比如「他」）会把正常句子的开头误切掉。
 */
function stripRepeatedHead(keep, out) {
  const k = String(keep || '').trimEnd();
  const o = String(out || '');
  if (!k || !o) return o;
  const max = Math.min(k.length, o.length, 400);
  for (let n = max; n >= 12; n--) {
    if (k.slice(k.length - n) === o.slice(0, n)) return o.slice(n).replace(/^\s+/, '');
  }
  return o;
}

function toast(msg, ms = 2200) {
  const t = $('toast');
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), ms);
}

/** 自定义确认弹窗（比原生 confirm 好看，也能带点排版） */
function confirmBox(title, html, okLabel = '确定') {
  return new Promise(resolve => {
    const m = $('modal');
    $('modal-title').textContent = title;
    $('modal-text').innerHTML = html;
    $('modal-ok').textContent = okLabel;
    m.classList.remove('hidden');
    const done = (v) => {
      m.classList.add('hidden');
      $('modal-ok').onclick = null;
      $('modal-cancel').onclick = null;
      resolve(v);
    };
    $('modal-ok').onclick = () => done(true);
    $('modal-cancel').onclick = () => done(false);
  });
}

// ================= 剧情时间 =================
// 真实世界的时间对聊天没用（用户是在演剧情）。所以这里维护一条"剧情时间线"，
// 由用户写的内容自动推进、也可以点时间条手动改，然后作为 system 注入给模型。

/**
 * 剧情天数的上限（v1.21.42）。
 *
 * 原来硬编码 9999（≈27 年）—— 想做"千百年"尺度的故事会被顶住，
 * 而且顶住的方式很糟：输入框照样接受更大的数，但 setDay 会把它【悄悄夹回 9999】，
 * 界面上完全看不出发生过截断。
 *
 * 现在放宽到 9999999（≈27,397 年）。配套一共四处，少改一处就出问题：
 *   · setDay / oninput 两处钳制（这里）
 *   · index.html 输入框的 max 属性
 *   · CSS 输入框宽度 —— 62px 只装得下 5 位数，7 位会显示不全
 *   · 记忆的「N 天之后不再记着」上限 —— ⚠️ 这个最隐蔽：
 *     不改的话它的最大值仍是 9999，而剧情时间一旦超过 9999，
 *     新建记忆的到期日【最大只能填 9999 < 当前天数】→ 一建就判过期。
 */
const DAY_MAX = 9999999;

const CLOCK_PHASES = [
  { k: 'dawn', label: '凌晨' },
  { k: 'morning', label: '早上' },
  { k: 'forenoon', label: '上午' },
  { k: 'noon', label: '中午' },
  { k: 'afternoon', label: '下午' },
  { k: 'evening', label: '傍晚' },
  { k: 'night', label: '晚上' },
  { k: 'lateNight', label: '深夜' },
];

const SEASONS = [
  { k: 'spring', label: '春' }, { k: 'summer', label: '夏' },
  { k: 'autumn', label: '秋' }, { k: 'winter', label: '冬' },
];

const WEATHERS = [
  { k: 'clear', label: '晴' }, { k: 'cloudy', label: '多云' },
  { k: 'overcast', label: '阴' }, { k: 'rain', label: '雨' },
  { k: 'storm', label: '雷雨' }, { k: 'snow', label: '雪' },
  { k: 'wind', label: '风' }, { k: 'fog', label: '雾' },
];

// hour / minute：精度到具体几点。只有开了「时间细化」才有意义，
// 关着的时候它们不显示、也不参与任何判断。
let clockState = { day: 1, phase: 'morning', season: 'spring', weather: 'clear', locked: false, hour: null, minute: 0 };
let clockDraft = null;

/** 带小时范围的完整写法，只用在注入给模型的文本里 */
/**
 * 把当前的剧情时间拍一张快照，存进消息里。
 * 消息显示的就是这个（不是真实时钟）—— 翻记录时看到的是"故事里的时间"。
 * 老消息没有这个字段，就什么都不显示。
 */
function storyStamp(c = clockState) {
  // ⚠️ 现实模式下【忽略传入的 c】，永远用算出来的真实时间（v1.20.21）。
  //
  // 这一条就把「重新思考 / 编辑重发 / 从这里重聊」三个操作全解决了：
  // 它们本来会拿旧的 m.story 当时间戳退回（clockState = {...clockState, ...m.story}），
  // 而这里不再认那个值 —— 角标一律变现实时间（约定的 A）。
  const src2 = isRealClock() ? realNow() : c;
  // ⚠️ sec 也要带上（0.5.9.13 修）。不带的话有两个后果：
  //    ① 推进的零头（每轮几十秒）根本进不了快照，删除时回退拿到的 minute 和推进后的
  //       一模一样 —— 用户看到的就是「删了时间不退」；
  //    ② 跨分钟那一刻的边界会丢（17:33:45 存成 17:33，回退回去少了 45 秒）。
  //    老消息没有这个字段，回退时 spread 不会动它，兼容。
  return { day: src2.day, phase: src2.phase, season: src2.season, weather: src2.weather,
           hour: typeof src2.hour === 'number' ? src2.hour : null,
           minute: typeof src2.minute === 'number' ? src2.minute : 0,
           sec: typeof src2.sec === 'number' ? src2.sec : 0 };
}

// ⚠️ DAYS_PER_YEAR 和 dayLabel 现在住在 persona.js（v1.21.43）。
//
// 起因：锚点表（也在 persona.js）用的是原始天数，而"现在的时间"那段用的是 dayLabel，
// 同一个日子在【同一份 prompt 里】出现两种写法。要让它俩对得上，
// 换算函数必须两边都能拿到 —— 放 persona.js 导出最自然（那里本来就是管提示词文案的），
// app.js 这边 import 进来给界面用。
//
// 不这么做的后果我在自查时看到了：prompt 一边说「第 1001 年 250 天」、
// 一边说「现在是第 365250 天」，模型得自己猜这是不是同一天。

/**
 * 年 + 年内的第几天 → 绝对天数（v1.21.45）。
 *
 * 编辑器的「第 __ 年 __ 天」两个框合起来就是这一个公式，没有分支：
 *   第 3 年 100 天 → 830 天   （日 ≤ 365，直接落在该年内）
 *   第 1 年 400 天 → 400 天   （日 > 365，多出来的折进年 → 回显「第 2 年 35 天」）
 *
 * 上限仍是 DAY_MAX（日填满 7 位数时会顶到它）。
 */
function dayFromParts(year, dayOfYear) {
  const y = Math.max(1, Math.floor(Number(year) || 1));
  const d = Math.max(1, Math.floor(Number(dayOfYear) || 1));
  return Math.min(DAY_MAX, (y - 1) * DAYS_PER_YEAR + d);
}

/** 绝对天数 → { year, day } 两个分量。dayLabel 的逆运算，用来回填编辑器的两个框。 */
function partsFromDay(n) {
  const v = Math.min(DAY_MAX, Math.max(1, Math.floor(Number(n) || 1)));
  return {
    year: Math.floor((v - 1) / DAYS_PER_YEAR) + 1,
    day: ((v - 1) % DAYS_PER_YEAR) + 1
  };
}

/**
 * 把 clockDraft.day 写回编辑器的两个输入框。
 *
 * 每个改 day 的入口都必须调它 —— 两个框永远指向同一个 draft.day。
 * 漏掉一处就是"两套数并存"，那正是这次要修掉的东西。
 */
function syncClockInputs() {
  if (!clockDraft) return;
  const p = partsFromDay(clockDraft.day);
  const ye = $('clock-year'); if (ye) ye.value = p.year;
  const de = $('clock-day');  if (de) de.value = p.day;
}

/** 消息右下角显示什么：第 x 天 时段 [时:分] */
function fmtStory(s) {
  if (!s) return '';
  const ph = (CLOCK_PHASES.find(p => p.k === s.phase) || {}).label || '';
  const t = (S.clockDetail && typeof s.hour === 'number')
    ? ' ' + String(s.hour).padStart(2, '0') + ':' + String(s.minute || 0).padStart(2, '0')
    : '';
  // ⚠️ 这里是【显示】路径，英文界面下要翻（v0.4.2）；提示词那侧用的是 clockGap/clockFull 的
  //    原文，一个字都没动 —— 界面语言不该改变她读到的东西。
  return tt(dayLabel(s.day)) + (ph ? ' ' + tt(ph) : '') + t;
}

/** 把 hour/minute 格式化成 "14:05"；没设小时就返回空 */
function hhmm(c) {
  if (typeof c?.hour !== 'number') return '';
  return String(c.hour).padStart(2, '0') + ':' + String(c.minute || 0).padStart(2, '0');
}

function clockFull(c) {
  const ph = (CLOCK_PHASES.find(p => p.k === c.phase) || CLOCK_PHASES[1]).label;
  const [a, b] = rangeOf(c.phase);
  const t = hhmm(c);
  // 开了细化就用具体时刻，否则还是"时段（几点到几点）"
  const phFull = (S.clockDetail && t)
    ? `${ph} ${t}`
    : `${ph}（${a}:00-${b === 24 ? 24 : b}:00）`;
  const se = (SEASONS.find(s => s.k === c.season) || {}).label;
  const we = (WEATHERS.find(w => w.k === c.weather) || {}).label;
  return [tt(se), tt(dayLabel(c.day)), tt(phFull), tt(we)].filter(Boolean).join(' · ');
}

function clockLabel(c) {
  const ph = (CLOCK_PHASES.find(p => p.k === c.phase) || CLOCK_PHASES[1]).label;
  const se = (SEASONS.find(s => s.k === c.season) || {}).label;
  const we = (WEATHERS.find(w => w.k === c.weather) || {}).label;
  const t = S.clockDetail ? hhmm(c) : '';
  const phShow = t ? ph + ' ' + t : ph;
  // 从大到小：季节 → 天 → 时段（+时刻）→ 天气
  // ⚠️ 按【部件】翻：整串（"秋 · 第 1 天 · 下午 · 晴"）查表是查不到的（v0.4.2）
  return [tt(se), tt(dayLabel(c.day)), tt(phShow), tt(we)].filter(Boolean).join(' · ');
}

/** 没有任何记录时，拿真实钟点猜个起始时段，比一律"早上"自然些 */
function phaseFromNow() {
  const h = new Date().getHours();
  if (h < 5) return 'dawn';
  if (h < 9) return 'morning';
  if (h < 11) return 'forenoon';
  if (h < 13) return 'noon';
  if (h < 17) return 'afternoon';
  if (h < 19) return 'evening';
  if (h < 23) return 'night';
  return 'lateNight';
}

function seasonFromNow() {
  const m = new Date().getMonth() + 1;
  if (m >= 3 && m <= 5) return 'spring';
  if (m >= 6 && m <= 8) return 'summer';
  if (m >= 9 && m <= 11) return 'autumn';
  return 'winter';
}

/**
 * 时间是否跟现实走（v1.20.21）。
 *
 * 三层判定，优先级从高到低：
 *   1. 角色的 clockPolicy（'on' / 'off'）—— 单独角色强制
 *   2. 全局 S.clockMode
 * 全局或角色级任一开着就走现实时间。
 *
 * ⚠️ 老数据里这两个键都不存在 → 判定为 false → 行为和以前一字不差。
 */
function isRealClock() {
  const pol = curChar && curChar.clockPolicy;
  if (pol === 'on') return true;
  if (pol === 'off') return false;
  return S.clockMode === true;
}

/** 按真实钟点算时段（原来叫 phaseFromNow，现在允许传时间戳） */
function phaseFromDate(d) {
  const h = d.getHours();
  if (h < 5) return 'dawn';
  if (h < 9) return 'morning';
  if (h < 11) return 'forenoon';
  if (h < 13) return 'noon';
  if (h < 17) return 'afternoon';
  if (h < 19) return 'evening';
  if (h < 23) return 'night';
  return 'lateNight';
}

/** 按真实月份算季节 */
function seasonFromDate(d) {
  const m = d.getMonth() + 1;
  if (m >= 3 && m <= 5) return 'spring';
  if (m >= 6 && m <= 8) return 'summer';
  if (m >= 9 && m <= 11) return 'autumn';
  return 'winter';
}

/**
 * 现实时间模式下的「现在」。纯计算，不写库。
 *
 * 第几天怎么来（v1.20.21，按约定的规则）：
 *   · 开启的那一刻把 (day=1, ts=当时) 存进 kv: clock:<charId>:real
 *   · 之后每次只算「经过了多少个自然日」→ day = 1 + 天数差
 *   · 【不补关闭期】—— 关掉期间不累计，再开时从冻结的 day 原地继续
 *   · 首次开启（没有存档）→ 第 1 天
 *
 * 时段 / 时:分 / 季节直接读手机当前时间。
 */
function realNow() {
  const now = new Date();
  const base = clockReal || { day: 1, ts: now.getTime() };
  const elapsedDays = Math.floor((now.getTime() - base.ts) / 86400000);
  return {
    day: Math.max(1, (base.day || 1) + Math.max(0, elapsedDays)),
    phase: phaseFromDate(now),
    season: seasonFromDate(now),
    // ⚠️ 天气【不能用 clockState.weather】（v1.21.24 修，审计第 9 条）。
    //
    // 那是手动模式残留的值。现实模式下季节/时段/钟点都读手机真实时间，
    // 唯独天气读残留值 → 会出现「秋 · 第 3 天 · 晚上 · 雪」这种自相矛盾的时间条，
    // 而且会原样注入提示词。实测证据就是这一行输出。
    //
    // 现实模式本来就无法得知天气，写死 clear 最诚实（UI 那边也不显示天气）。
    weather: 'clear',
    locked: false,
    hour: now.getHours(),
    minute: now.getMinutes(),
  };
}

// 现实模式的存档位：{ day, ts }。跟 clockState 分开存 ——
// 关掉再开时要接着走，就不能让手动调整污染它。
let clockReal = null;

async function loadClock(charId) {
  const saved = await kv.get('clock:' + charId, null);
  // 现实模式的存档位（v1.20.21）。和 clockState 分开放：
  // 手动调整绝不能污染它，否则关掉再开就接不上了。
  clockReal = await kv.get('clock:' + charId + ':real', null);
  // 旧数据里没有季节/天气，靠展开顺序兜底，不会把已有的值冲掉
  clockState = {
    day: 1, phase: phaseFromNow(), season: seasonFromNow(), weather: 'clear', locked: false,
    ...(saved || {}),
  };
  // 首次进这个角色、且是现实模式 → 现在就开一个存档位（第 1 天）
  if (isRealClock() && !clockReal) await startRealClock();
  if (isRealClock()) clockState = { ...clockState, ...realNow() };
  renderClock();
}

/**
 * 开启现实模式：开一个新存档位（第 1 天 = 此刻）。
 *
 * 约定的规则：从关到开，时间【从第一天默认时间重新开始】——
 * 第一次开、以及每次从时钟模式切回现实模式时都会走这里。
 */
/**
 * 开启现实模式：给指定角色开一个全新的存档位（第 1 天 = 此刻）。
 *
 * 约定的规则：从关到开，时间从第一天默认时间重新开始。
 *
 * @param only 只重置这一个角色；不传 = 当前角色
 * @param all  重置【所有跟随全局的角色】
 *
 * ⚠️ 「跟随全局」是重点（2026-09-29 自查发现）：全局开关是给所有角色的，
 *    只重置当前那个的话，切到别的角色会接上很久以前的旧存档位 ——
 *    第几天不是从 1 开始，直接违反规则。
 *    而 clockPolicy 显式设了 'on' / 'off' 的角色【不受全局开关影响】，
 *    不能动它们的存档位。
 */
async function startRealClock(only = undefined, all = false) {
  const now = Date.now();
  const fresh = { day: 1, ts: now };
  if (all) {
    for (const c of await chars.all()) {
      // 只处理「跟着全局走」的角色 —— 显式 'off' 的根本不在现实模式，
      // 显式 'on' 的本来就一直开着，全局开关不该重置它的进度。
      if (c.clockPolicy === 'on' || c.clockPolicy === 'off') continue;
      await kv.set('clock:' + c.id + ':real', fresh);
      if (c.id === curCharId) clockReal = fresh;
    }
    return fresh;
  }
  const id = only || curCharId;
  if (id) await kv.set('clock:' + id + ':real', fresh);
  if (id === curCharId) clockReal = fresh;
  return fresh;
}

async function saveClock() {
  // ⚠️ 现实模式下【不写 clockState】—— 那是个算出来的值，写回去等于把手动时间
  // 偷偷改成真实时间的快照；以后关掉现实模式，用户手动设的时间就没了。
  if (curCharId && !isRealClock()) await kv.set('clock:' + curCharId, clockState);
  renderClock();
}

function renderClock() {
  const el = $('chat-clock');
  if (!el) return;
  // 没有角色时留空（v1.21.60）。以前这里无条件写 clockState ——
  // 而空状态下 clockState 是上一个角色残留的，于是"空聊天页显示着别人的时间"。
  // （showEmptyChat 里那句 el.textContent = '' 也因此是死代码，被这句覆盖掉。）
  if (!curCharId) { el.textContent = ''; el.classList.remove('readonly'); return; }
  const real = isRealClock();
  el.textContent = tt(clockLabel(clockState)) + (real ? '　· ' + tt('跟随手机时间') : '');
  // 现实模式下缩成一行只读小字（v1.20.21，需求「像抽屉那样缩进」）。
  // 保留位置让人看得见现在几点，但不再是可点的大按钮 —— 点了也调不了。
  el.classList.toggle('readonly', real);
  el.title = tt(real ? '正在跟随手机时间，改不了（想手动调就去设置里关掉）' : '点这里调整剧情时间');
  renderSceneBar();   // 场景条和时间条共用这一行，一起刷新（v1.21.47）
}

/**
 * 从他写的内容里判断时间有没有往前走。
 * 只认明确的场景切换（「第二天」「傍晚」这种），拿不准就不动——
 * 宁可让他手动点一下，也别自作主张把日子推错。
 */
/**
 * 剧情时间小步推进（0.5.9.8）。
 *
 * 起因（用户 2026-12-10 报）：时间条整天不动。查下来是三层的叠加 ——
 *   ① 37/61 个角色勾着「以我设定的时间为准」，detectClock 第一行就 return null；
 *   ② 未锁的角色（如黑谷山女）回复里 0 条括号，而 0.5.9.5 那段「只扫括号」扫不到；
 *   ③ 就算放开括号也没用：19 条跨天词里有 14 条是台词里的约定/假设/回忆。
 * 但最根本的是【尺子错了】：用户要的不是「跨天」，而是「每轮走几十秒到几分钟」。
 *
 * 实测（46 条真实对话 + 30 条无线索对白）：
 *   · 语义档位方案同一条跑两遍 20/20 一致，秒数方案只有 23/30；
 *   · prompt 里一旦出现数字，输出就被锚死（写「30~60 秒」就全给 45/90）——
 *     所以这里一个数字都不出现，档位→秒数的映射全在客户端。
 */
const CLOCK_BEAT_SEC = { moment: 30, short: 90, scene: 150 };

const CLOCK_BEAT_PROMPT = [
  '你在给角色扮演对话的节奏分类。下面是一段对话。',
  '',
  '任务：判断【最后一个回复】属于哪一档节奏。',
  '',
  '{"beat":"moment"}  一个眼神、一句极短的应答、一个单独的小动作',
  '{"beat":"short"}   一两句对白，或者一句话加一个动作，说完就完',
  '{"beat":"scene"}   几个连续的动作、换了个地方、做了一件完整的事',
  '',
  '只输出 JSON，不要解释。',
].join('\n');

/**
 * 问一次模型：这一轮属于哪档节奏。拿不到就返回 null（调用方静默跳过）。
 * ⚠️ noThink:true —— 这是个「给一段文本、只吐一个 JSON」的活，
 *    开着思考模式会把 JSON 写进 reasoning_content、content 留空（api.js 里有同样的坑）。
 */
async function estimateClockBeat(ctx) {
  if (!S.apiKey || !ctx) return null;
  const out = await onceChat({
    purpose: 'clock', charId: curCharId,   // R45 用量账本
    apiKey: S.apiKey, baseUrl: S.baseUrl, provider: S.provider, model: S.model,
    messages: [
      { role: 'system', content: CLOCK_BEAT_PROMPT },
      { role: 'user', content: ctx },
    ],
    temperature: 0, maxTokens: 24, noThink: true, timeoutMs: 20000,
  });
  const m = String(out || '').match(/"beat"\s*:\s*"(moment|short|scene)"/);
  return m ? m[1] : null;
}

/**
 * 把一段秒数累加进剧情时间，返回实际推进了多少秒（被门挡住就是 0）。
 *
 * 秒数先进 clockState.sec 缓冲，满 60 才进一位到 minute —— 时间条本身只显示到分钟，
 * 每轮几十秒的零头要是直接丢掉，聊十几轮就会少掉好几分钟。
 */
async function applyClockFlow(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return 0;
  // 两道门都记一行 —— 用户问「为什么时间没动」时，诊断页里直接能看出来是哪道门挡的。
  if (isRealClock()) { dlog('clock', '推进跳过：当前跟现实走，时间归手机管'); return 0; }
  if (clockState.locked) { dlog('clock', '推进跳过：这个角色勾着「以我设定的时间为准」'); return 0; }
  const buf = (Number(clockState.sec) || 0) + n;
  const addMin = Math.floor(buf / 60);
  const day0 = Number(clockState.day) || 1;
  let day = day0;
  let min = (Number(clockState.minute) || 0) + addMin;
  let hour = typeof clockState.hour === 'number' ? clockState.hour : null;
  if (hour !== null) {
    hour += Math.floor(min / 60);
    min = min % 60;
    if (hour >= 24) { day += Math.floor(hour / 24); hour = hour % 24; }
  } else {
    min = min % 60;
  }
  // 时段跟着钟点走（只在有具体时刻时才推）。没有 hour 的角色只动 day/min，
  // 不动 phase —— 没有刻度就没法说「现在是傍晚」，硬推只会推错。
  const phase = (hour !== null) ? phaseFromHour(hour) : clockState.phase;
  clockState = { ...clockState, day, phase, hour, minute: min, sec: buf % 60 };
  await saveClock();
  dlog('clock', '推进 +' + n + ' 秒', { day, hour, minute: min, phase });
  return n;
}

/** 那一轮推进了多少秒的角标（挂在消息右下角，和用量角标同一行）*/
function clockFlowChip(sec) {
  if (S.clockFlowChip === false) return '';
  const n = Math.round(Number(sec) || 0);
  if (!n) return '';
  const txt = n >= 60 ? '+' + (n / 60).toFixed(n % 60 ? 1 : 0) + 'm' : '+' + n + 's';
  return '<span class="dt-chip" title="' + esc(tt('这一轮剧情时间往前走了') + ' ' + n + tt('秒')) + '">⏱' + txt + '</span>';
}

/**
 * 回忆词：出现它，这个分句从它往后就不再算「现在的场景」。
 *
 * ⚠️ 剔除的粒度是【分句 + 截断】，不是【整句丢掉】。
 *    场景：「（晚上）他想起早上的事」——「早上」是回忆，但「晚上」就是现在。
 *    整句剔的话连「晚上」一起没了，一次真跳变就白丢。
 */
const RECALL_RE = /想起|记得|那年|上次|以前|曾经|那时候/;
/** 分句：句号、叹号、问号、省略号、换行、逗号、分号都算。 */
const CLAUSE_RE = /[。！？…\n，,；;]+/;

/**
 * 取「叙述」：0.5.8.6 起，她说出口的话在【引号里】，引号外才是叙述。
 *
 * ⚠️ 0.5.9.25 改了两件事（R47 项 6 / 项 7），下面分开记：
 *
 * 【项 6】先剥星号。心里话既不是台词也不是叙述。不剥的话，星号里带引号时
 *   这一行会按引号切错（*“……”* 被整段挖走或整段留下，两头都错）。
 *
 * 【项 7】判据从「有没有引号」换成「有没有括号」：
 *   有括号 → 老格式：叙述在括号里（括号外是台词，不能当叙述）；
 *   无括号 → 新格式：叙述在括号外（挖掉引号就是叙述）。
 *   原来「一个引号都没有 → 原样返回」是保守选择（宁可多推一次，也别漏掉
 *   「夜里的竹林比来的时候冷」这种纯叙述的跳变，R32 的例子）。但它被新格式角色踩中：
 *   她们 9% 的回复没有引号，原样返回会把括号外的台词也当成叙述一起推时间。
 *
 * ⚠️ 仍然【不复用】cliche.js 的 narOf：那个是给「动作惯性统计」用的，
 *    取的是能被复用的动作片段；这里的用途是推剧情时间，两者判据一样、取舍不同，
 *    合在一起以后改一处会误伤另一处。两个函数都不长，各自留着。
 */
function narrationOf(text) {
  const s0 = String(text || '');
  const s = s0.replace(/\*[^*]+\*/g, ' ');
  if (/[（(]/.test(s0)) {
    const out = [];
    const re = /[（(]([^）)]*)[）)]/g;
    let m;
    while ((m = re.exec(s))) out.push(m[1]);
    return out.join(' ');
  }
  return /[“”]/.test(s) ? s.replace(/[“”][^“”]*[“”]/g, ' ') : s;
}

/** 只留下「现在的场景」那部分文本；剔光了返回空串（调用方据此整轮不推）。*/
function stripRecall(text) {
  const out = [];
  for (const part of String(text || '').split(CLAUSE_RE)) {
    if (!part.trim()) continue;
    const m = part.match(RECALL_RE);
    if (!m) { out.push(part); continue; }
    // 回忆词在分句开头 = 整个分句都是回忆，一个字不留
    const head = part.slice(0, m.index || 0).trim();
    if (head) out.push(head);
  }
  return out.join(' ');
}

/**
 * 某个时段的钟点区间。
 * ⚠️ 必须兜底：[9, 11] 是 3161 行开场白补时间用的同一套兜底。
 *    clockRanges 有 8 个键（含 dawn），但 detectClock 只产出 7 个 ——
 *    永远不会有 dawn，取到 undefined 后面会算出一个 NaN 钟点。
 */
function clockRangeOf(phase) {
  return (S.clockRanges && S.clockRanges[phase]) || DEFAULTS.clockRanges[phase] || [9, 11];
}

/** 钟点 h（小数，含分钟）是不是已经落在这个时段里。*/
function clockInRange(h, phase) {
  const rg = clockRangeOf(phase);
  return h >= rg[0] && h < rg[1];
}

/**
 * 这一轮的时间跳是不是【跨了天】。
 * send() 里用它决定还要不要再叠一次 beat 推进（跳天本身就是「一大段时间过去了」，
 * 再叠 30~150 秒只会造出「第 3 天 19:00:30」这种零头）。
 * ⚠️ 必须是模块级临时量、由 detectClock 每次重置 —— 挂进 clockState 会污染落库数据。
 */
let _clockJumped = false;

/**
 * 从文本里读剧情时间跳变。
 *
 * 返回的对象【只含有变化的字段】，调用方用 { ...clockState, ...tick } 展开即可 ——
 * 没出现的字段（比如 locked）原样保留。这一点是 v0.4.0 修过的：
 * 以前是 clockState = tick 整个替换，把 locked / hour / minute 一起冲掉。
 *
 * 2026-12-10 重写，起因是用户报「时间条全是我手动调的」——自动推进一次都没生效过。
 * 老实现有三个独立缺陷，任一个单独存在都足以让它无效：
 *   ① 调用点只把括号内容传进来，而她不写括号 → 扫描串恒为空；
 *   ② 调用点只取 day，phase / season / weather 全丢；
 *   ③ 时段词按规则数组顺序取第一个命中，同一段里「早上…晚上…」永远判 morning。
 */
function detectClock(text) {
  _clockJumped = false;
  if (!text) return null;
  // 现实模式下不自动推时间（v1.20.21）：时间归手机管，
  // 她写一句「第二天」不该把真实时钟顶掉。
  if (isRealClock()) return null;
  if (clockState.locked) return null;   // 开了「以我设定的为准」就别自动跟了

  // —— 第 1 步：取叙述 + 切句 + 剔回忆 ——
  //
  // ⚠️ 先剔台词（narOf）：0.5.8.6 起他的格式是「引号里说出口的话，引号外才是叙述」。
  //    台词里的时间词绝大多数是约定和引用 ——「今晚你就在这儿待一宿…明天一早…」
  //    那是她【提议】明早，不是明早已经到了。实测 63 条回复里 5 处时间词，
  //    其中 4 处都在引号里，全部不该推。放进来的话，误推会比漏推更常发生。
  //    老消息（没引号）narOf 会退回「只取括号内容」，行为和老版本一致。
  //
  // ⚠️ 这里原来是「括号内容 + 全文」拼起来扫，两个问题：
  //    ① 括号内容被扫了两遍，下面「取最后出现」的位置判断会被它带偏；
  //    ② 调用点只传括号，等于把 v1.21.37 修过的「扫描范围别收窄」又收窄回去了。
  const scan = stripRecall(narrationOf(text));
  if (!scan) return null;   // 闸 1：剔完一个字不剩（整条都是回忆/台词）→ 整轮不推

  /** @type {[RegExp, number][]} */
  const dayRules = [
    [/第二天|次日|隔天|翌日/, 1],
    [/第三天|两天后/, 2],
    [/几天后|数日后|过了几天/, 3],
    [/一周后|一个星期后|七天/, 7],
    [/一个月后|下个月/, 30],
  ];
  /** @type {[RegExp, string][]} */
  const phRules = [
    [/凌晨|深夜|半夜/, 'lateNight'],
    [/清晨|早上|早晨|一早/, 'morning'],
    [/上午/, 'forenoon'],
    [/中午|正午/, 'noon'],
    [/下午|午后/, 'afternoon'],
    [/傍晚|黄昏|日落/, 'evening'],
    [/晚上|夜里|夜晚|入夜/, 'night'],
  ];
  /** @type {[RegExp, string][]} */
  const seasonRules = [
    [/开春|初春|春天|春日|入春|春季/, 'spring'],
    [/入夏|初夏|夏天|夏日|盛夏|夏季/, 'summer'],
    [/入秋|初秋|秋天|秋日|深秋|秋季|秋风/, 'autumn'],
    [/入冬|初冬|冬天|冬日|严冬|冬季|下雪|飘雪/, 'winter'],
  ];
  // 天气规则。两条教训：
  // 1) 不能留单字（雪/雨/雾/晴）—— 实测「我买了双雪地靴」会被判成下雪，
  //    然后立刻落库、注入给模型，用户还看不出是哪来的。
  // 2) 顺序要按"信息量大的在前"排，同一条里出现多个词时取更具体的那个；
  //    原来「雨」排在「晴」前面，于是「雨停了，放晴」永远判成 rain。
  /** @type {[RegExp, string][]} */
  const weatherRules = [
    [/冰雹/, 'hail'],
    [/暴雨|大雨|雷阵雨|雷雨|打雷|雷声|闪电|电闪/, 'storm'],
    [/雨夹雪|雨雪/, 'sleet'],
    // 只认"天气"词，不收「雪地/雪景」这类名词 —— 它们会被"我买了双雪地靴"这种
    // 普通句子命中。宁可漏判，也别把天气改错。
    [/下雪|飘雪|落雪|大雪|小雪|雪花|积雪|雪天|雪中|雪里/, 'snow'],
    [/起雾|大雾|晨雾|浓雾|雾气|雾蒙蒙|有雾|薄雾/, 'fog'],
    // 「雨停了 / 雨过 / 转晴 / 放晴」这类"后面已转好"的说法，要先于「下雨」判定
    [/雨停|雨过|雨住|放晴|转晴|天晴|晴天|阳光|大太阳|艳阳|晴朗|万里无云/, 'clear'],
    [/小雨|细雨|下雨|雨点|雨声|落雨|阵雨|雨丝|雨里|雨中/, 'rain'],
    [/多云/, 'cloudy'],
    [/阴天|阴沉|乌云|天色发暗|灰蒙蒙/, 'overcast'],
    [/大风|起风|刮风|狂风|风很[大小]|风好大/, 'wind'],
  ];

  // —— 第 2 步：day 和 phase 各取【最后出现】的那一个 ——
  //
  // ⚠️ 不能按规则数组顺序取第一个命中：那样「早上她做了A，晚上她做了B」永远判 morning。
  // ⚠️ 也不能取「最靠前」：换成「晚上，他想起早上的事」又会判错（这条靠剔回忆解决，
  //    但即便剔干净了，「她一直待到深夜，然后天亮了」这种仍是靠"最后"才对）。
  // 叙事推进到结尾时的时间才是「现在」 —— 所以取最后出现的。
  /**
   * @param {[RegExp, any][]} rules
   * @returns {any} 最后出现的那个值；一个都没命中返回 null
   */
  const lastOf = (rules) => {
    let bestPos = -1, bestVal = null;
    for (const [re, val] of rules) {
      // 规则本身没带 g，这里临时造一个带 g 的 — 不加 g 的 exec 会永远停在第一个匹配
      const g = new RegExp(re.source, 'g');
      let m, last = -1;
      while ((m = g.exec(scan))) last = m.index;
      if (last > bestPos) { bestPos = last; bestVal = val; }
    }
    return bestVal;
  };

  const dayAdd = lastOf(dayRules);
  const phHit = lastOf(phRules);
  // 季节 / 天气保持「规则数组顺序取第一个」—— 它们没有"一句话里出现好几个时段"那种歧义，
  // 而数组顺序本身就编码了具体度（冰雹 > 暴雨 > 雨），改了反而会退步。
  let season = clockState.season, weather = clockState.weather;
  for (const [re, s] of seasonRules) if (re.test(scan)) { season = s; break; }
  for (const [re, w] of weatherRules) if (re.test(scan)) { weather = w; break; }

  // —— 第 3、4 步：跨天判定 + 钟点对齐 ——
  //
  // ⚠️ 判定顺序不能反：dayRules 命中过就【不再】用 phase 起点比大小。
  //    否则「（第二天清晨）」→ dayRules +1，phase=morning 又比出一次倒退 → +1 → 第 4 天。
  let day = Number(clockState.day) || 1;
  let phase = clockState.phase;
  let hour = typeof clockState.hour === 'number' ? clockState.hour : null;
  let minute = Number(clockState.minute) || 0;
  let clockChanged = false;

  if (dayAdd != null) {
    day += dayAdd;
    _clockJumped = true;
    // 闸 4：钟点按【最终 phase】映射，不是固定 08:00。
    // 否则「（第二天晚上）」→ day+1 + phase=night + hour=08 → 「第 3 天 晚上 08:00」，
    // 而且这个错【每次 day 跳变都会发生】。
    phase = phHit || 'morning';
    hour = clockRangeOf(phase)[0];
    minute = 0;
    clockChanged = true;
  } else if (phHit && phHit !== phase) {
    phase = phHit;
    clockChanged = true;
    if (hour === null) {
      // 闸 6：没有钟点就没法比大小 —— 不猜跨天，只把钟点补成时段起点
      //    （从这一轮起开始有精确时间，和 3161 行开场白的处理一致）
      hour = clockRangeOf(phase)[0];
      minute = 0;
    } else {
      const cur = hour + minute / 60;
      if (clockInRange(cur, phase)) {
        // 已经在这个时段里了：她说「傍晚」而现在已经 17:33 → 只记 phase，钟点原地不动。
        // ⚠️ 闸：不判这个的话，起点 17 < 17.55 会被当成"倒退"→ 无端跨一天。
        clockChanged = false;
      } else {
        const start = clockRangeOf(phase)[0];
        // 钟点在同一天里不可能倒退 → 起点比当前还早，只能是第二天
        if (start <= cur) { day += 1; _clockJumped = true; }
        hour = start;
        minute = 0;
      }
    }
  }
  // 闸 6 后半：season / weather 变了但 day、phase 都没变时不进上面任何一个分支
  // → 钟点一个字不动。别为了省事写成「任一变就归零」。

  // —— 第 5 步：只把真正变了的字段交出去 ——
  const out = {};
  if (day !== (Number(clockState.day) || 1)) out.day = day;
  if (phase !== clockState.phase) out.phase = phase;
  if (season !== clockState.season) out.season = season;
  if (weather !== clockState.weather) out.weather = weather;
  // 钟点只在真要改时出现，且秒必须一起清（0.5.9.13 起 story 快照带秒，
  // 不清就会留个「第 2 天 08:00:37」的零头）
  if (clockChanged) { out.hour = hour; out.minute = minute; out.sec = 0; }
  return Object.keys(out).length ? out : null;
}

/**
 * 判断某条消息是不是【开场白】（v1.21.25 新增，复审 ★6）。
 *
 * 起因：rewind 分支的判据是「是不是第一条」（allNow[0].id === id），
 * 而 regen 分支用的是「只有一条」（allNow.length === 1）—— 两套判据不一致，
 * 同族操作本该一致（那边的注释自己就这么写的）。
 *
 * 只按位置判的话：开场白被归档过、或被删过（老数据）时首位会是别的正常消息，
 * 对它点「从这里重聊」会被误拦。
 *
 * 正确的判据是【身份】：它是第一条 assistant，且它前面没有任何 user 消息。
 */
async function isGreetingMsg(id) {
  // ⚠️ 第三版（v1.21.27 修，复审 新6）。前两版都错，记录在此免得再犯：
  //
  //   v1：`!all.some(x => x.role === 'user')` —— 查【整个列表】，
  //       只要聊过一句就恒 false，护卫完全失效（开场白清空聊天复活）。
  //   v2：`!all.slice(0, idx).some(...)` —— 方向对了，但上一行 `if (idx !== 0) return false`
  //       已经保证能走到这里的 idx 恒为 0，于是 slice 恒为空数组 → **恒真式**，
  //       判据彻底没有信息量。
  //
  // v2 的实测后果（复审复现，走真实 UI）：真开场白被归档后，可见首条变成一条【普通 assistant】；
  //   · 对那条点「重新生成」→ 被当成开场白 → 只走"补时间标签"那条路 → **模型请求 0 次**，
  //     而 toast 还说"开场白的时间已更新"，用户以为重想了其实什么都没发生
  //   · 那条普通消息的 story 被静默改写（数据被悄悄改了，看不出来）
  //   · 对普通消息点「从这里重聊」被"这是开场白"拦死
  //
  // 根因：判据不该依赖【可见列表里的位置】—— 归档会让位置整体前移。
  // 现在用 msgs.list 的第三个参数把归档也取进来，按【消息自身身份】判：
  // 它是 assistant，且它前面没有任何 user 消息。（db.js 的 list 早就支持这个参数。）
  const all = await msgs.list(curCharId, 0, true);   // 含归档
  const idx = all.findIndex(x => x.id === id);
  if (idx < 0) return false;
  if (all[idx].role !== 'assistant') return false;
  return !all.slice(0, idx).some(x => x.role === 'user');
}

function openClockEditor() {
  // 没有角色时时间条不该能点（v1.21.60）：开了也是改空气，
  // 保存那一步会被 saveClock 的守卫挡掉，用户只会觉得"改了没用"。
  if (!curCharId) { toast('还没有角色，先去建一个'); return; }
  // 现实模式下时间条是只读的（需求：关了后手动调的时间条不生效）。
  if (isRealClock()) {
    toast('现在跟随手机时间，手动调不了。想自己定时间先去设置里关掉「时间跟现实走」', 4200);
    return;
  }
  clockDraft = { ...clockState };
  // 两个框都是 draft.day 的显示（v1.21.45）：年 = 落在第几年，日 = 那一年的第几天
  syncClockInputs();
  const segs = (id, list, key) => renderSeg(id, list.map(x => ({ label: x.label, value: x.k })), clockDraft[key], v => { clockDraft[key] = v; });
  $('clock-lock').checked = !!clockDraft.locked;
  $('clock-lock').onchange = e => { clockDraft.locked = e.target.checked; };
  segs('clock-phase', CLOCK_PHASES, 'phase');
  segs('clock-season', SEASONS, 'season');
  segs('clock-weather', WEATHERS, 'weather');
  // 具体时刻那一行只在开了细化时出现
  $('clock-time-row').style.display = S.clockDetail ? '' : 'none';
  $('clock-hour').value = typeof clockDraft.hour === 'number' ? clockDraft.hour : '';
  $('clock-min').value = typeof clockDraft.minute === 'number' ? clockDraft.minute : 0;
  $('clock-modal').classList.remove('hidden');
}

// ⚠️ v1.21.46：原来这两个框下面还有一行「= 第 N 天」的换算提示，需求删掉 ——
//    年+日已经把话说完了，那行是多余的（而且它一占位，加减号就被挤得换行）。
//    连带的代价：日填 400 时框会自己变成「第 2 年 35 天」，没有文字点破。
//    归一化本身仍然发生（那是 day 的唯一来源），只是不再用文字解释。
//    函数本体、DOM 节点、以及下面 4 处调用点（openClockEditor / setDay /
//    clock-day 的 oninput / clock-year 的 oninput）已一并删除，
//    所以 clock-year 框现在没有 oninput —— 中途本来也没什么事要做。

// ===================== 临时场景（v1.21.47）=====================
// 一段「这一段对话发生在哪」的临时说明。刻意【不进人设、不进稳定前缀】：
// 它改得很勤，而稳定前缀一变，它后面所有内容都要重新计费（persona.js 里记着这笔账）。
// 所以它只走 buildTurnNote 的本轮段。
function sceneOf(c) {
  return (c && typeof c.scene === 'string') ? c.scene : '';
}

// 场景快照（v0.4.3 新增）。
//
// 起因（用户 m00744 第 6 点）：他问"那一段我临时场景放的是洞穴，她为什么写平原"，
//   而库里 146 条消息只有 id/charId/role/content/story/ts/archived ——
//   【一个字的场景记录都没有】，连备份也回溯不出当时设的是什么，只能靠人回忆。
// 存下来之后：① 长按这条消息能看到当时的场景；② 导出/备份自带（整条消息序列化）。
// ⚠️ 它【不进提示词】、不进稳定前缀，纯记录 —— 对 token 和前缀缓存零影响。
//
// ⚠️ 返回类型必须写死成 any：这个 helper 的返回值要 spread 进六处消息对象字面量，
//    而 tsc 会把 `v ? {scene: v} : {}` 推成 {scene:string} | {} 的联合，
//    spread 之后整条消息变成联合类型 → 后面 am.speakerId / narration / usage 三处赋值
//    全部报 TS2339（实测基线 28 → 32）。消息对象本来就是松散的动态结构，这里给 any 正是本意。
/** @returns {any} */
function sceneSnap(c) {
  const v = sceneOf(c).trim();
  return v ? { scene: v } : {};
}

function renderSceneBar() {
  const el = $('chat-scene');
  if (!el) return;
  const st = sceneOf(curChar).trim();
  el.textContent = st ? (tt('场景') + ' · ' + (st.length > 8 ? st.slice(0, 8) + '…' : st)) : tt('场景');
  el.classList.toggle('on', !!st);
  el.title = st ? (tt('当前场景：') + st) : tt('点这里给这一段对话设一个场景');
}

/** 弹窗里那行小字：当前环境到底是什么（用户要的"小字提醒当前的环境是什么"） */
function renderSceneCur(st) {
  const el = $('scene-cur');
  if (!el) return;
  const t = String(st || '').trim();
  // 走 tt()（施工单第 4 条）：原来这行是硬编码中文，英文用户一直看中文。
  // 「她按人设…」→「角色按人设…」：角色可能是男性，写死「她」等于替角色认了性别。
  el.textContent = t ? (tt('当前场景：') + t) : tt('当前场景：无（角色按人设和上下文自己判断）');
}

function openSceneEditor() {
  const box = $('scene-text');
  if (!box) return;
  if (!curCharId) { toast('还没有角色，先去建一个'); return; }
  const st = sceneOf(curChar);
  box.value = st;
  renderSceneCur(st);
  $('scene-modal').classList.remove('hidden');
  setTimeout(() => box.focus(), 30);
}

/** 存进角色自己身上：换角色各有一套，关掉 App 再回来还在 */
async function saveScene(v) {
  if (!curCharId) { toast('先选一个角色'); return false; }
  const c = await chars.get(curCharId);
  if (!c) return false;
  const t = String(v || '').trim();
  if (t) c.scene = t; else delete c.scene;
  await chars.put({ ...c, updatedAt: Date.now() });
  if (curChar) { if (t) curChar.scene = t; else delete curChar.scene; }
  renderSceneBar();
  return true;
}

// ============ 「他的设定 / 他的居处」：角色级 + 覆盖给别人（v1.21.47）============
/**
 * 这两项原来在 ⚙ 里、全局共用一份（键名 myProfile / myEnv，
 * 现在只剩"新角色的初始值"这一个身份）。搬进角色后每个角色一份，
 * 于是就有了"把这一份推给别人"的需求 —— 见 openPickChars。
 */
function refreshEditMineBrief() {
  const pv = ($('e-mine') ? $('e-mine').value : '') || '';
  const hv = ($('e-home') ? $('e-home').value : '') || '';
  const p = pv.trim(), h = hv.trim();
  const mc = $('e-mine-count'); if (mc) mc.textContent = p ? tt('共 ' + pv.length + ' 字') : tt('（空的）');
  const hc = $('e-home-count'); if (hc) hc.textContent = h ? tt('共 ' + hv.length + ' 字') : tt('（空的）');
  const mb = $('e-mine-brief');
  if (mb) mb.textContent = p ? (p.split('\n').filter(x => x.trim()).length + ' 行') : '未填';
  const hb = $('e-home-brief');
  if (hb) hb.textContent = h ? '已填' : '未填';
  // 「后来补的设定」（v0.5.3）：角标只报行数，字数放右边计数
  const cv = ($('e-canon') ? $('e-canon').value : '') || '';
  const cvt = cv.trim();
  const cc = $('e-canon-count');
  if (cc) cc.textContent = cvt ? tt('共 ' + cv.length + ' / 1200 字') : tt('（空的）');
  const cb = $('e-canon-brief');
  if (cb) cb.textContent = cvt ? (cvt.split('\n').filter(x => x.trim()).length + ' 行') : '未填';
  refreshEditAddrBrief();
}

/**
 * 「她怎么看你」那四行的角标（v0.5.2）。
 *
 * 为什么单独一个函数：saveCharEdit 之后不会走 refreshEditMineBrief 的其它分支，
 * 而且这四行是"填了几项"这个语义 —— 全空时角标写「未填」，
 * 因为空在这里的含义是【她不知道】，不是【没有】。
 */
/** 「称呼」折叠块的角标（v0.5.2）：一眼看出她现在怎么叫你 */
function refreshNameHint() {
  const b = $('name-hint');
  if (!b) return;
  const ad = String((S && S.userAddressDefault) || '').trim();
  const nm = String((S && S.userName) || '').trim();
  b.textContent = ad || nm || '就叫「你」';
}

/** 「我的设定」折叠块的角标（v0.5.5.2）：一眼看出填没填、多长 */
function refreshMineHint() {
  const b = $('mine-hint');
  if (!b) return;
  const a = String((S && S.myProfile) || '').trim().length;
  const e = String((S && S.myEnv) || '').trim().length;
  const parts = [];
  if (a) parts.push('设定 ' + a + ' 字');
  if (e) parts.push('环境 ' + e + ' 字');
  b.textContent = parts.length ? parts.join(' · ') : '空';
}

function refreshEditAddrBrief() {
  const ids = ['e-useraddr', 'e-userperc', 'e-userknow', 'e-useratt'];
  const n = ids.filter(id => $(id) && $(id).value.trim()).length;
  const b = $('e-addr-brief');
  if (b) b.textContent = n ? (n + ' / 4') : '未填';
}

// ============ 长文本编辑弹窗（v1.21.58）============
/**
 * 人设 / 开场白这类"一写就是几百字"的字段，原来直接把 textarea 铺在角色编辑页上
 * （一个 14 行、一个 3 行），想看下面的参数得先划过它们。现在页面上只剩一行入口。
 *
 * ⚠️ 值最终写回【页面上那个隐藏的原 textarea】（o.srcId），不是存在弹窗里 ——
 * saveCharEdit() 读的还是 $('e-persona').value，那条链路一行都没改。
 * 「取消」= 不写回，所以天然就是"改了不算数"。
 */
let _txtSrcId = null;

function openTextEditor(o) {
  const src = $(o.srcId);
  if (!src) return;
  _txtSrcId = o.srcId;
  $('txt-title').textContent = o.title || '编辑';
  const hint = $('txt-hint');
  if (hint) {
    hint.textContent = o.hint || '';
    hint.style.display = o.hint ? '' : 'none';
  }
  const box = $('txt-input');
  box.value = src.value || '';
  box.placeholder = o.placeholder || src.placeholder || '';
  updateTxtCount();
  $('txt-modal').classList.remove('hidden');
  // 光标放到末尾：这类框十有八九是接着上次往下写
  setTimeout(() => { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }, 60);
}

function closeTextEditor() {
  _txtSrcId = null;
  $('txt-modal').classList.add('hidden');
}

function updateTxtCount() {
  const b = $('txt-input'), c = $('txt-count');
  if (b && c) c.textContent = b.value.trim() ? tt('共 ' + b.value.length + ' 字') : tt('（空的）');
}

/** 卡里带来的五项（0.5.9.26 / R48 项 C）。
 *  顺序【就是注入顺序】，和 persona.js:1192-1200 的 push 顺序一致 —— 别按字数或字母重排。
 *  这五项在导入卡时存进 char.cardFields（见下面 readCardFields 的调用点），每轮都会带给模型，
 *  但界面上一直没有入口：用户「我记得卡里写过她是病娇，可软件里找不到」就是这个原因。 */
const CF_FIELDS = [
  { key: 'personality',  label: '性格' },
  { key: 'scenario',     label: '场景' },
  { key: 'mesExample',   label: '对话范例' },
  { key: 'systemPrompt', label: '卡里给的角色说明' },
  { key: 'postHistory',  label: '对话之后要一直记着的' },
];

/** 当前（或指定）角色带着的卡字段：只算【非空】的项。
 *
 *  ⚠️ 同步取，不用 await chars.get：editingId 在打开编辑页时就设好了（见 loadCharIntoEdit
 *     那一带的 editingId = id），refreshCharTextBriefs 是同步函数、两个调用点都是直接调用；
 *     改成异步就变成 fire-and-forget，角标会慢一拍才能对上。
 *     allChars 是 chars.all() 的全量钩子，cardFields 就在里面。
 *  ⚠️ 老角色没有 cardFields（v0.4.2 之前导的卡）→ 返回空 items，整行隐藏。 */
function cardFieldsOf(id) {
  const cid = (id === undefined) ? editingId : id;
  const c = cid ? allChars.find(x => x.id === cid) : null;
  const cf = (c && c.cardFields && typeof c.cardFields === 'object') ? c.cardFields : {};
  const items = CF_FIELDS.filter(f => String(cf[f.key] || '').trim());
  const total = items.reduce((n, f) => n + String(cf[f.key] || '').trim().length, 0);
  return { items, total, raw: cf };
}

/** 入口行右边那个角标：不点开也知道里面写了多少 */
function refreshCharTextBriefs() {
  const g = $('e-greeting'), p = $('e-persona');
  const gb = $('e-greeting-brief'), pb = $('e-persona-brief');
  if (gb) gb.textContent = (g && g.value.trim()) ? tt(g.value.length + ' 字') : tt('未填');
  if (pb) pb.textContent = (p && p.value.trim()) ? tt(p.value.length + ' 字') : tt('未填');
  // 卡里带来的设定（0.5.9.26 / R48 项 C）：全空时整行隐藏 —— 老角色没有 cardFields，
  // 不该在编辑页多出一行空入口。
  const cfField = $('e-cardf-field'), cfBrief = $('e-cardf-brief');
  if (cfField) {
    const cf = cardFieldsOf();
    cfField.classList.toggle('hidden', cf.items.length === 0);
    if (cfBrief) {
      cfBrief.textContent = cf.items.length
        ? tt(cf.items.length + ' 项 · ' + cf.total + ' 字')
        : tt('未带');
    }
  }
}

/** 点开「卡里带来的设定」：一个【只读】清单（0.5.9.26 / R48 项 C）。
 *
 *  为什么只读：这五项属于导入的原卡，改了下次导出就和原卡对不上。
 *  为什么用弹窗而不是平铺：SillyTavern 的官方编辑器就是五项 textarea 平铺 ——
 *  那正是用户说的「又臭又长」；本仓库已有先例（人设 / 开场白改成入口行 + 弹窗，
 *  见 index.html 那一带的注释），沿用它。
 *  空的项不列；全空时这一行根本不会出现（见 refreshCharTextBriefs）。 */
function openCardFields() {
  const list = $('cardf-list');
  if (!list) return;
  const cf = cardFieldsOf();
  list.innerHTML = cf.items.map(f => {
    const v = String(cf.raw[f.key] || '').trim();
    return '<div class="cardf-item"><h5>' + esc(tt(f.label))
      + '<em>' + tt(v.length + ' 字') + '</em></h5>'
      + '<p class="cardf-body">' + esc(v) + '</p></div>';
  }).join('');
  $('cardf-modal').classList.remove('hidden');
}

let _pickCharsCtx = null;
function refreshPickCount() {
  const boxes = [...document.querySelectorAll('#pick-chars-list input[type=checkbox]')];
  const el = $('pick-chars-count');
  if (el) el.textContent = '已选 ' + boxes.filter(b => b.checked).length + ' / ' + boxes.length;
}

/**
 * 把当前这一份覆盖到勾选的角色上。
 * ⚠️ 是【复制快照】不是引用：覆盖完源角色再改，被覆盖的那些不会跟着变 ——
 *    用户要的是"覆盖"，这就是符合直觉的那个语义。
 */
function openPickChars(field, label, text, excludeId) {
  // v0.5.5.2：第四个参数 excludeId —— 不传时按老行为排除正在编辑的那个角色；
  //   设置页（全局那一份）传 null，因为那里没有"当前角色"，全部角色都该可选。
  const ex = (excludeId === undefined) ? editingId : excludeId;
  const others = allChars.filter(c => c.id !== ex);
  if (!others.length) { toast('还没有别的角色'); return; }
  _pickCharsCtx = { field, label, text };
  $('pick-chars-title').textContent = '把「' + label + '」应用到角色';
  $('pick-chars-sub').innerHTML = '勾上的会被<b>这一份整段替掉</b>，没勾的不动。<br>'
    + '覆盖之后两边就各是各的了 —— 你再改这一个，他们的不会跟着变。';
  $('pick-chars-list').innerHTML = others.map(c => {
    const cur = field === 'myProfile' ? (c.myProfile || '') : (c.myEnv || '');
    const sub = String(cur).trim() ? ('已有 ' + String(cur).trim().length + ' 字') : '还没有';
    // ⚠️ v0.4.1.7：原来每行都带 checked（一打开就是全选），用户每次都得先点一次"全不选"
    //    再挑人（他原话："我每次选对应的角色都得先点一次全不选然后再去选择"）。现在默认全不勾。
    return '<label><input type="checkbox" data-id="' + esc(c.id) + '">'
      + '<span class="nm">' + esc(c.name || '未命名') + '</span>'
      + '<span class="sub">' + sub + '</span></label>';
  }).join('');
  refreshPickCount();
  $('pick-chars-modal').classList.remove('hidden');
}

function bindClockEditor() {
  $('chat-clock').onclick = openClockEditor;
  // —— 临时场景 ——
  $('chat-scene').onclick = openSceneEditor;
  $('scene-save').onclick = async () => {
    const ok = await saveScene($('scene-text').value);
    if (!ok) return;
    $('scene-modal').classList.add('hidden');
    toast('场景已应用，下一条回复生效');
  };
  // 「清除」只清输入框、不直接落库 —— 免得手一抖把写好的一段场景冲掉；
  // 想真的清掉就再看一眼点「保存并应用」（内容是空的 = 删掉场景）。
  $('scene-clear').onclick = () => {
    $('scene-text').value = '';
    renderSceneCur('');
    toast('输入框已清空；点「保存并应用」才会真的清掉场景', 3400);
  };
  // ⚠️ 下面每个 handler 都要判 clockDraft 非空（v1.21.42 补齐）。
  //
  // 起因：现实模式下 openClockEditor 会【提前 return】，clockDraft 保持 null
  // （这是有意的：那种模式下时间由手机决定，不许手改）。但这些 handler 是
  // 无条件绑在 DOM 上的 —— 只要被触发，就会撞 "Cannot set properties of null"。
  //
  // ⚠️ 这个坑【去年就发现过】：clock-ok 的 handler 里早就加了护栏，注释也写明了
  //    后果（clockState = {...null} = {} 会把整个时间状态清空）。
  //    但同一函数里其余 6 个 handler 全漏了 —— 典型的"修一处漏六处"。
  //    正常用户碰不到（模态框 hidden 时不可聚焦），但误触 / 脚本 / 将来的 UI 改动
  //    都会踩到，而且抛出的异常会打断整个事件处理。
  const setDay = (v) => {
    if (!clockDraft) return;
    clockDraft.day = Math.min(DAY_MAX, Math.max(1, Math.floor(v) || 1));
    syncClockInputs();   // 两个框一起回写，永远指向同一个 draft.day
  };
  // 把（年，日）两个框合成一个 day 落地。只在失焦 / 回车时调 —— 输入中途不折腾用户。
  const commitParts = () => {
    if (!clockDraft) return;
    setDay(dayFromParts($('clock-year').value, $('clock-day').value));
  };
  $('clock-day-minus').onclick = () => { if (clockDraft) setDay(clockDraft.day - 1); };
  $('clock-day-plus').onclick = () => { if (clockDraft) setDay(clockDraft.day + 1); };

  // —— 两个框都是 draft.day 的写法（v1.21.45）——
  // ⚠️ 每个 handler 都要判 clockDraft（现实模式下 openClockEditor 提前 return 时它是 null）
  //
  // 输入【中途】只更新 draft.day、不做归一化：否则想输 1000，刚敲下 1
  // 日就被重排成下一年的第几天了。归一化推迟到失焦 / 回车（commitParts）。
  $('clock-day').oninput = e => {
    if (!clockDraft) return;
    const v = Number(e.target.value);
    if (e.target.value !== '' && isFinite(v) && v >= 1) {
      clockDraft.day = dayFromParts($('clock-year').value, v);
    }
  };
  $('clock-day').onblur = commitParts;
  // 年框没有 oninput：输入中途什么都不做（不归一化、也没有提示要刷）。
  // 归一化只由下面的 change / blur 触发。
  $('clock-year').onchange = commitParts;
  $('clock-year').onblur = commitParts;
  $('clock-hour').oninput = e => {
    if (!clockDraft) return;
    const v = Number(e.target.value);
    clockDraft.hour = (e.target.value === '' || !isFinite(v)) ? null : Math.min(23, Math.max(0, Math.floor(v)));
    // 时段跟着小时走，免得出现"晚上 14:20"这种自相矛盾的显示。
    // 用户之后还是可以手动点时段把它改回去。
    if (typeof clockDraft.hour === 'number') {
      clockDraft.phase = phaseFromHour(clockDraft.hour);
      // 注意：不能调 openClockEditor 里那个局部函数 segs（作用域外）。
      // 这里直接用 renderSeg 重画时段那一排。
      renderSeg('clock-phase', CLOCK_PHASES.map(x => ({ label: x.label, value: x.k })),
                clockDraft.phase, v => { clockDraft.phase = v; });
    }
  };
  $('clock-min').oninput = e => {
    if (!clockDraft) return;
    const v = Number(e.target.value);
    clockDraft.minute = (e.target.value === '' || !isFinite(v)) ? 0 : Math.min(59, Math.max(0, Math.floor(v)));
  };
  // 懒得填就按当前时段的起始钟点填一个
  $('clock-now-set').onclick = () => {
    if (!clockDraft) return;
    const [a] = rangeOf(clockDraft.phase);
    clockDraft.hour = a;
    clockDraft.minute = 0;
    $('clock-hour').value = a;
    $('clock-min').value = 0;
  };
  $('clock-cancel').onclick = () => $('clock-modal').classList.add('hidden');
  $('clock-ok').onclick = async () => {
    // ⚠️ 护栏（2026-09-29 自查发现）：clockDraft 为 null 时【绝不能】赋值。
    //
    // 起因：现实模式下 openClockEditor 会提前 return，clockDraft 保持 null；
    // 而「确定」按钮的绑定是无条件挂上的 —— 一旦被点到（测试里点了，
    // 用户误触也一样），clockState = {...null} = {} 就把整个时间状态清空了：
    // 界面变成「第 undefined 天」，再往下写 hour 就是
    // Cannot set properties of null。
    if (!clockDraft) { $('clock-modal').classList.add('hidden'); return; }
    clockState = { ...clockDraft };
    $('clock-modal').classList.add('hidden');
    await saveClock();
    toast('时间已设为 ' + clockLabel(clockState));
  };
}

// ================= 视图切换（带返回栈）=================
// 栈底永远是 chat（主界面）。别的界面都是压进去的，返回就弹出来；
// 弹到只剩 chat 之后再按返回，才算退出软件。
let _stack = ['chat'];

/**
 * 只改类，位置交给 CSS 过渡：
 *   栈顶 → active（回到 0）
 *   栈里其余 → behind（停在 -28%）
 *   不在栈里 → 默认（滑到 100% 屏幕外）
 * 前进和返回因此都是两页同时在动，不需要分方向。
 */
function _renderView(name) {
  const target = $('view-' + name);
  // 抽屉 = 从侧边拉出来、下层页面【原地不动】的那种。
  // side-left（角色列表）和 side-right（设置抽屉）都算 —— 只认 side-left 的话，
  // 右侧抽屉会把聊天页一起推走，就不是"拉出来"的手感了。
  const isDrawer = !!(target && (target.classList.contains('side-left')
                                 || target.classList.contains('side-right')));
  // v0.5.3.1：只有【当前页的直接前驱】留在后面。
  //
  // 原来是「栈里出现过的页面全标 behind」。只要某个页面在栈里出现两次
  // （书架 → 阅读页 → 返回时又 showView('shelf')），它就会和当前页一起停在 -28%，
  // 屏幕上右侧露出半页书架 —— 用户报的就是这个。
  // 栈是一摞纸，只有最上面那张下面那张该露出来，更下面的都在屏幕外。
  const prev = _stack.length >= 2 ? _stack[_stack.length - 2] : '';
  document.querySelectorAll('.view').forEach(v => {
    const vn = v.id.slice(5);
    const isTop = vn === name;
    const isPrev = !isTop && vn === prev;
    v.classList.toggle('active', isTop);
    // 抽屉推入时，下面的页面原地不动（stay）；普通推入时才向左让位（behind）
    v.classList.toggle('stay', isPrev && isDrawer);
    v.classList.toggle('behind', isPrev && !isDrawer);
  });
}

/** 进一个界面（压栈） */
function showView(name) {
  if (_stack[_stack.length - 1] !== name) _stack.push(name);
  _renderView(name);
  // ⚠️ 切完视图要再扫一遍界面文案（v0.4.2）：设置页那些小字/状态行是【渲染时才拼出来】的，
  //    启动时那一次 applyI18n 覆盖不到它们 —— 不扫就会出现"英文界面里夹着中文"。
  try { applyI18n(); } catch (e) { /* 翻译不该把界面搞崩 */ }
}

/** 把栈清成只剩它（选完角色 / 存完角色回主界面时用） */
function resetTo(name) {
  _stack = [name];
  // ⚠️ v0.4.0：这里原来传了第二个参数 'back'，注释写"视觉上当退回来处理"——
  //    但 _renderView(name) 只收一个参数，那个 'back' 一直是【被丢掉】的。
  //    翻页动效由 .view 上的同一条 transition 决定，进出用的是同一条曲线
  //    （见 style.css 里那段"曲线形状"的说明），本来就没法在调用点上区分方向。
  //    所以删掉误导性的参数和注释，而不是留一句做不到的承诺。
  _renderView(name);
  // 审计 F18：换页等于离开这个输入行，抽屉不该跟着漂到别的页面上去
  toggleCmdDrawer(false);
}

/** 返回上一层。返回 false = 已经到栈底，该退出软件了 */
function goBack() {
  if (_stack.length <= 1) return false;
  _stack.pop();
  const next = _stack[_stack.length - 1];
  _renderView(next);
  // 世界书搜索页（v0.5.6.3）：_renderView 只切 class，【不重渲染业务内容】——
  // 这正是"返回后输入框和结果都还在"免费成立的原因，代价是数据会旧：
  // 从条目页删掉一条、或者改了正文，返回时列表上还写着老样子。
  // 所以每次回到搜索页都重跑一次；缓存一起清掉（条目刚被改过）。
  // 输入框内容不动，用户回来还是那个词。
  // ⚠️ 这里【不能 await】：goBack 的返回值被安卓返回键和 4 个返回按钮消费，
  //    必须同步给出。重跑走旁路，失败也不许影响返回。
  if (next === 'wbsearch') {
    _wbSrc = null;
    Promise.resolve().then(() => wbSearchRender()).catch(() => {});
  }
  return true;
}

// ================= 设置 =================
async function loadSettings() {
  // 一次读出来，顺便记下「这个键到底存不存在」。
  // 判据用键本身而不是「有没有某个字段」—— 老数据的字段可能被清成空串，
  // 那种判法会误判成新装，把用户手动设的时间顶掉。
  // loadSettings 是启动第一步，跑过一次就一定会写库，所以「键不存在」＝全新安装。
  const rawSaved = await kv.get('settings', null);
  const isFreshInstall = rawSaved === null;
  const saved = rawSaved || {};
  S = { ...DEFAULTS, ...saved };

  // 「时间跟现实走」的默认值迁移（v1.20.21）。
  //
  // 约定：新装默认【开】，更新安装【继承旧行为】（即关）。
  //
  // 判据用 isFreshInstall 而不是「saved 里有没有 clockMode」——
  // 因为合并之后 S 里永远有这个键，分不出值是默认带来的还是用户设过的。
  // 这里看的是原始 saved：老数据里根本没有这个键，那就是升级来的。
  if (saved.clockMode === undefined && !isFreshInstall) {
    S.clockMode = false;
    await kv.set('settings', S);   // 写回库，否则导出备份里还是默认值
  }
  // 全新安装：把默认值落一次库。
  // 不写的话 settings 这个键一直是空的 —— 导出备份里没有它，
  // 恢复备份时又会被判成「全新安装」，行为对不上。
  if (isFreshInstall) await kv.set('settings', S);
  // ⚠️ v0.4.1.7：颜文字 / emoji 的档位表统一成五档之后，老数据里可能存着表外的值
  //    （典型是 emojiFreq=0.1 —— 更早版本的默认值）。这里按"最近的档"吸附一次并写回，
  //    免得设置页永远显示一个对不上的数字。角色自己覆盖过的值不动（那是他明确设的）。
  {
    const near = (v, def) => {
      const n = Number(v);
      if (!Number.isFinite(n)) return def;
      let best = FREQ_PRESETS[0];
      for (const p of FREQ_PRESETS) if (Math.abs(Number(p.value) - n) < Math.abs(Number(best.value) - n)) best = p;
      return Number(best.value);
    };
    const k2 = near(S.kaomojiFreq, 0.15), e2 = near(S.emojiFreq, 0.15);
    if (k2 !== S.kaomojiFreq || e2 !== S.emojiFreq) {
      S.kaomojiFreq = k2; S.emojiFreq = e2;
      await kv.set('settings', S);
    }
  }

  // 旧版的「全局统一」开关已废弃（改成角色编辑里的「覆盖全局设定」）。
  // 强制关掉：否则旧数据里还开着它，会让所有角色都用全局参数、忽略各自设置。
  S.globalOverride = false;
  // ⚠️ 顺手写回库（v1.21.52）：上面那句只改内存，库里（以及导出的备份里）
  // 一直是 true —— 别人拿这份备份导入，就会踩上面 NO_IMPORT_SETTINGS 里说的那个坑。
  try { if (saved.globalOverride !== false) await kv.set('settings', S); } catch { /* 写不进去也只是下次再关一遍 */ }

  // ⚠️ v1.21.40 删掉了这里的「预置 searchKey 迁移」。
  //
  // 它原本做的是：settings 里 searchKey 为空时，把 DEFAULTS.searchKey 补进去
  // （v1.20.13 起 DEFAULTS 里写死了一把真 Key，而老数据的空串会盖掉预置值）。
  // 现在 DEFAULTS.searchKey 本身是空串，这段补进去还是空 —— 成了永远不生效的死代码。
  //
  // 老用户不会因此丢 Key：他们 settings 里存的是自己填过的值，
  // {...DEFAULTS, ...saved} 会原样继承，跟 apiKey 一个道理。
}

async function saveSettings(patch) {
  S = { ...S, ...patch };
  try {
    await kv.set('settings', S);
  } catch (err) {
    // ⚠️ 不能静默失败：S 已经改了，界面看起来「改好了」，但库里还是旧的 ——
    //    退出 App 再进来设置全回去，用户只会觉得「这个设置不生效」，无从排查。
    //    （写库失败是真会发生的：容量满、被别的标签页占住、浏览器拒绝。）
    console.error('[settings] 写库失败', err);
    try { toast('设置没能存下来（这次改动重启后会丢）：' + ((err && err.message) || err), 5200); } catch {}
  }
}

function applyTheme() {
  let t = S.theme;
  if (t === 'system') {
    t = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  document.documentElement.setAttribute('data-theme', t);
  // 色板（v0.5.7.4）：18 套色相 × 深浅两档，由 theme.js 算成七个变量。
  // 写 inline style 是为了盖过 :root / [data-theme] 里的静态值 ——
  // inline 优先级本来就高于任何样式表选择器，跟 setAttribute 谁先谁后无关。
  // ⚠️ --pri2 也在这里写：它原来是 :root 里写死的紫色，不跟着色板走的话，
  //    切到黄色主题后所有用 --pri2 的标签文字仍然是紫的。
  const c = THEME_COLORS.find(x => x.k === S.themeColor) || THEME_COLORS[0];
  const v = colorVars(c, t === 'light');
  const st = document.documentElement.style;
  st.setProperty('--pri', v.pri);
  st.setProperty('--pri2', v.pri2);
  st.setProperty('--pri-text', v.priText);
  st.setProperty('--btn', v.btn);
  st.setProperty('--btn-fg', v.btnFg);
  st.setProperty('--bubble-me', v.bubble);
  // 气泡不透明度要用 rgba()，而 rgba 要的是 "r,g,b" —— 数组直接给 setProperty
  // 运行时会 String() 成 "109,92,224"，但 tsc 会多报一条 TS2345（value: string）。
  st.setProperty('--bubble-me-rgb', v.bubbleRgb.join(','));
  st.setProperty('--bubble-fg', v.bubbleFg);
  st.setProperty('--fs', S.fontSize + 'px');
  renderSwatches();
  applyChatBg();
}

/* ---------------- 聊天背景（v0.5.7.4） ---------------- */

// 图的缓存：滑杆拖动时不必每次都读一遍库。undefined = 还没读过。
let _bgImg; _bgImg = undefined;
let _bgImgLoaded = false;

/**
 * 把 kv 里的背景图 + S 里的暗化/模糊写到 CSS 变量上。
 * force=true 时才重读库（选完新图之后）。
 */
async function applyChatBg(force) {
  const st = document.documentElement.style;
  if (force || !_bgImgLoaded) {
    try { _bgImg = (await kv.get('bgImg', '')) || ''; } catch { _bgImg = ''; }
    _bgImgLoaded = true;
  }
  const img = _bgImg;
  st.setProperty('--bg-img', img ? 'url("' + img + '")' : 'none');
  // ⚠️ v0.5.7.6：这两个的方向【相反】，写反就白改。
  //
  //   --bubble-alpha：没图也要按设置生效（0-100 全放开）。
  //     以前没图写死 1 —— 用户把滑杆拧到 0 再清除背景，气泡永远回不去；
  //     可他调的是「气泡」，不是「背景」。下限也别再卡 50。
  //     ⚠️ 别写 Number(S.bubbleAlpha) || 100：0 是合法值，|| 会把它吞成 100。
  //
  //   --bg-dim：没图必须归 '0'（不是 1）。它是遮罩层的不透明度 ——
  //     留着 0.5 等于在纯色底上盖一层半透明黑，那就是「清除背景后一片发黑」。
  //     img ? x : 1 是最容易犯的错：那个 1 属于 alpha，不属于 dim。
  const _ba = Number(S.bubbleAlpha);
  st.setProperty('--bubble-alpha', String(Number.isFinite(_ba) ? Math.max(0, Math.min(100, _ba)) / 100 : 1));
  st.setProperty('--bg-dim', img ? String((Number(S.bgDim) || 0) / 100) : '0');
  const _blurPx = Number(S.bgBlur) || 0;
  st.setProperty('--bg-blur', _blurPx + 'px');
  // 0.5.9.7：模糊是 0 的时候输出 filter:none，而不是 blur(0px)。
  // 非 none 的 filter 按规范就建一个堆叠上下文和包含块（CSS Filter Effects），
  // 在安卓上多半还连带一个合成层 —— 而用户 bgBlur=0，这一层纯属白留，
  // 滚动时只是多一层要合成。零收益的东西不留在渲染路径上。
  st.setProperty('--bg-filter', _blurPx > 0 ? 'blur(' + _blurPx + 'px)' : 'none');

  const th = document.getElementById('s-bg-thumb');
  if (th) {
    if (img) { th.style.backgroundImage = 'url("' + img + '")'; th.classList.add('has'); }
    else { th.style.backgroundImage = ''; th.classList.remove('has'); }
  }
  const d1 = document.getElementById('v-bgdim');
  if (d1) d1.textContent = String(S.bgDim ?? 50);
  const d2 = document.getElementById('v-bgblur');
  if (d2) d2.textContent = String(S.bgBlur ?? 0);
  const d3 = document.getElementById('v-bubblealpha');
  if (d3) d3.textContent = String(S.bubbleAlpha ?? 100);
  // ⚠️ 数字对了不等于状态对了：手柄的位置（input.value）也得回写。
  //    只写 <b> 的后果是：拖到 60 → 关 App → 重开 → 数字显示 60、CSS 变量也是 0.6，
  //    但手柄还停在 index.html 里写死的初始值上，一碰就跳回去 —— 用户会以为自己没存上。
  //    这三个是 index.html 里【唯一】三个没有回写 value 的滑杆，其它 11 个都有，
  //    所以这是漏，不是惯例。默认值必须和 html 的初始 value 一致（50 / 0 / 100）。
  const sl1 = document.getElementById('s-bgdim');
  if (sl1) sl1.value = String(S.bgDim ?? 50);
  const sl2 = document.getElementById('s-bgblur');
  if (sl2) sl2.value = String(S.bgBlur ?? 0);
  const sl3 = document.getElementById('s-bubblealpha');
  if (sl3) sl3.value = String(S.bubbleAlpha ?? 100);
  // 没选图时这些控件全灰着 —— 否则用户会对着一个没反应的控件调半天
  // ⚠️ 气泡不透明度【不在】这份名单里（v0.5.7.6）：它没图时也生效，
  //    跟着灰掉会让用户以为自己调不了，其实是控件被禁了。
  for (const id of ['s-bgdim', 's-bgblur', 's-bg-clear']) {
    const el = document.getElementById(id);
    if (el) { if (img) el.removeAttribute('disabled'); else el.setAttribute('disabled', ''); }
  }
}

/**
 * 选一张图当聊天背景。
 * ⚠️ 不经过 canvas：FileReader 原样读，透明 / EXIF 方向 / 格式全部保留。
 *    只有超过 8MB 的才缩（普通手机截图 1~4MB，一个字节都不改）。
 */
async function pickChatBg() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'image/*';
  inp.onchange = async () => {
    const f = inp.files && inp.files[0];
    if (!f) return;
    let url = '';
    try { url = await fileToDataUrl(f); }
    catch (e) { toast('这张图读不出来：' + ((e && e.message) || e)); return; }
    if (f.size > 8 * 1024 * 1024) {
      try {
        url = await compressImage(url, 2048, 0.9);
        toast('这张太大（' + Math.round(f.size / 1048576) + 'MB），已缩到长边 2048', 3600);
      } catch { /* 缩不了就用原图 */ }
    }
    try { await kv.set('bgImg', url); }
    catch (e) { toast('存不下来：' + ((e && e.message) || e)); return; }
    await applyChatBg(true);
  };
  inp.click();
}

/**
 * 主题色的 18 个色块（v0.5.7.4）。
 *
 * 每次 applyTheme 都重建一次 —— 深浅切换后圆点要换成同一色相的另一档亮度。
 * 圆点用 --pri 的亮档（和边框 / focus 一致），所以看起来鲜艳；
 * 按钮底和气泡底是压暗后能配白字的那档，这是两回事，故意分开。
 */
function renderSwatches() {
  const box = document.getElementById('s-color');
  if (!box) return;
  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  const cur = S.themeColor || 'violet';
  box.innerHTML = '';
  for (const c of THEME_COLORS) {
    const v = colorVars(c, isLight);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch' + (c.k === cur ? ' on' : '');
    b.dataset.k = c.k;
    b.title = c.en;   // i18n 那条「title 里不能有中文」的断言会扫到运行时节点
    b.style.background = v.pri;
    b.onclick = async () => {
      await saveSettings({ themeColor: c.k });
      applyTheme();
    };
    box.appendChild(b);
  }
}

// ================= 角色 =================
async function loadChars() {
  allChars = await chars.all();
  allChars.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  // 群聊的人设是从成员【算出来】的，不存手工版本（v0.4.0）。
  // 每次载入重算一遍：成员加了/删了、有人改了设定，群的人设就自动跟上 ——
  // 不这么做的话，直接导进来/直接建好的群会带着空人设，她在群里就"谁都不是"。
  for (const c of allChars) {
    if (!isGroup(c)) continue;
    await refreshGroupPersona(c);
  }
}

function avatarHtml(c, cls = 'avatar-sm') {
  if (c && c.avatar) return `<span class="${cls}"><img src="${esc(c.avatar)}" alt=""></span>`;
  // 群聊用 👥（v0.4.0）：不特判的话它会去查预设表的 emoji，
  // 于是聊天顶栏和气泡上顶着一个普通角色的脸，一眼看不出这是群。
  if (isGroup(c)) return `<span class="${cls}">👥</span>`;
  const p = PRESETS.find(p => p.key === c?.presetKey);
  return `<span class="${cls}">${p ? p.emoji : '🙂'}</span>`;
}

/**
 * 世界书孤儿自检（v1.21.36 新增，复审 #5）。
 *
 * 起因：真实备份里存在 charId=mu1di16jq12tqq1 的 solo（角色已删），
 * 而 openSoloPicker() 只列 allChars → 那个 charId 在列表里【0/1 可触达】，
 * 既打不开也删不掉；组里的幽灵成员同理。全 UI 无任何清理入口。
 *
 * 对照：孤儿【记忆】有 __orphan__ 出口，孤儿【世界书】没有。
 * 这里做静默自检：只清真正孤儿（本机角色表里没有的 id），不动别的。
 */
async function sweepWbOrphans() {
  try {
    const live = new Set((await chars.all()).map(c => c.id));
    // 1) 组里的幽灵成员
    for (const g of await wb.groups()) {
      const mem = (g.members || []);
      const kept = mem.filter(id => live.has(id));
      if (kept.length !== mem.length) {
        try { await wb.putGroup({ ...g, members: kept }); } catch { /* 单个组失败不影响其他 */ }
      }
    }
    // 2) solo 整条孤儿
    const solos = await wb.soloAll();
    for (const s of solos) {
      if (s && s.charId && !live.has(s.charId)) {
        try {
          // db.js 的 purgeChar 是按 charId 清，正好复用
          await wb.purgeChar(s.charId);
        } catch { /* 同上 */ }
      }
    }
  } catch { /* 自检失败绝不该挡住启动 */ }
}

/**
 * 一次性迁移（v1.21.47）：「他的设定 / 他的居处」从全局搬到角色级。
 *
 * 为什么要迁：老用户可能已经把全局那份改成自己的内容。不搬的话，升级后
 * 每个角色的「关于对方」会突然变回默认——数据没丢，但行为突变，
 * 用户看到的就是"我写的东西没了"。所以第一次启动把当时那份快照给还没设过的角色。
 *
 * 只做一次（mkProfileMigrated 标记）。迁完之后，全局那两个键就只剩
 * "新建角色的初始值"这一个身份，界面上不再有入口。
 */
async function migrateGlobalProfileToChars() {
  if (S.mkProfileMigrated) return;
  const gp = typeof S.myProfile === 'string' ? S.myProfile : '';
  const ge = typeof S.myEnv === 'string' ? S.myEnv : '';
  let n = 0, failed = 0;
  for (const c of allChars) {
    const patch = {};
    // ⚠️ v0.5.5.2：全局为空时【不写】。默认值改成空之后，无条件写会把 "" 灌进每个角色 ——
    //    而 persona.js:1108 判的是 `!== undefined`，空字符串算「有值」，
    //    那个角色从此就是「有值但为空」，以后用户在设置页填了也不会回落。
    if (c.myProfile === undefined && gp) patch.myProfile = gp;
    if (c.myEnv === undefined && ge) patch.myEnv = ge;
    if (!Object.keys(patch).length) continue;
    // 单个角色写失败不该挡住启动
    try { await chars.put({ ...c, ...patch, updatedAt: Date.now() }); Object.assign(c, patch); n++; } catch { failed++; }
  }
  // ⚠️ 同 migrateFollowKeysToGlobal（v0.3.1 复查）：写入失败被吞掉、标记却无条件落下 ——
  //    那个角色永久停在旧行为（「他的设定 / 他的居处」是空的），而闸门已经关了。
  //    函数幂等（有值的角色 patch 为空、直接 continue），失败留待下次启动重跑。
  if (failed) { console.warn('[迁移 v1.21.47] 有 ' + failed + ' 个角色没写成功，本次不落闸门，下次启动重试'); return; }
  try { await saveSettings({ mkProfileMigrated: true }); } catch { /* 同上 */ }
  if (n) console.log('[迁移 v1.21.47] 「他的设定 / 他的居处」已复制给 ' + n + ' 个角色');
}

/**
 * 一次性迁移（v0.3.1）：把角色身上的「描写档位」历史快照清掉，退回跟随全局。
 *
 * 为什么要迁：descLevel / detailDrive 是"不写 = 跟随全局"的三态键，但机制补上之前
 * 编辑页把当时生效的值写进了角色，而 effSettings 角色值优先 —— 于是设置页改这两个
 * 档位对老角色零效果。机制后来修好了，角色身上的快照却一直留着（实测 19 个全带）。
 *
 * 迁完的效果：设置页改描写档位，这些角色下一轮就跟着变；想给某个角色单独设，
 * 在编辑页选一个具体档位再保存即可（那会重新写进角色）。
 * 原值留在 kv 的 followKeysBackup:v0.3.1 里，万一要查回。
 */
async function migrateFollowKeysToGlobal() {
  if (S.followKeysMigrated) return;
  // ⚠️ 空库不写标记（v0.3.1）：启动时一个角色都没有的话，标记照写下去，
  //    之后用户从备份恢复出【带旧快照的角色】时迁移不会再跑 —— 那批角色永远锁在快照上。
  if (!allChars.length) return;
  const backup = {};
  let n = 0, failed = 0;
  // ⚠️ 这里必须用【冻结的旧列表】，不能跟着 FOLLOW_KEYS 走（0.5.8.8）：
  //    这次迁移的语义是「清掉 v0.3.1 之前写进去的那两个描写档位快照」。
  //    0.5.8.8 往 FOLLOW_KEYS 里加了 verbosity，如果这里跟着变，只要
  //    followKeysMigrated 标记没落（新设备 / 从备份恢复），一启动就会把
  //    25 个角色单独设过的 verbosity 全删掉 —— 静默降级成全局 medium。
  const MIGRATE_KEYS_V031 = ['descLevel', 'detailDrive'];
  for (const c of allChars) {
    const hit = MIGRATE_KEYS_V031.filter(k => c[k] !== undefined);
    if (!hit.length) continue;
    for (const k of hit) backup[c.id + '.' + k] = c[k];
    // 单个角色写失败不该挡住启动
    try {
      const next = { ...c };
      for (const k of hit) delete next[k];
      await chars.put({ ...next, updatedAt: Date.now() });
      for (const k of hit) delete c[k];
      n++;
    } catch { failed++; }   // 跳过，但【记下来】—— 下面据此决定闸门落不落
  }
  if (n) {
    // ⚠️ 合并进旧备份，不覆盖（v0.3.1 复查）：下面"有角色没迁成功就不落闸门"
    //    会让本函数下次启动再跑一遍。那一趟里已经迁好的角色 hit 为空、直接 continue，
    //    于是本次 backup 只装得下【重试成功的那几个】—— 直接 set 就把第一趟
    //    记下的完整原值冲掉了，用户再想查回老档位就只剩残缺的一份。
    try {
      const prev = await kv.get('followKeysBackup:v0.3.1', {});
      await kv.set('followKeysBackup:v0.3.1', { ...(prev && typeof prev === 'object' ? prev : {}), ...backup });
    } catch { /* 备份写不进去也不挡迁移 */ }
    console.log('[迁移 v0.3.1] 描写档位已退回跟随全局：' + n + ' 个角色（原值见 kv followKeysBackup:v0.3.1）');
  }
  // ⚠️ 有角色没迁成功就【不落闸门】（v0.3.1 复查）：这个标记是一次性开关，
  //    落下之后函数开头就 return 了。而写入失败是 catch 吞掉的、循环继续 ——
  //    于是那个角色永久停在旧行为：设置页改描写档位对它永远零效果
  //    （CHANGELOG 1.1 承诺"改全局终于会生效"治的正是这个）。
  //    本函数是幂等的（迁过的角色 hit 为空），失败就留待下次启动重跑。
  if (failed) { console.warn('[迁移 v0.3.1] 有 ' + failed + ' 个角色没写成功，本次不落闸门，下次启动重试'); return; }
  try { await saveSettings({ followKeysMigrated: true }); } catch { /* 同上 */ }
}

async function ensureChar() {
  // 启动时顺手扫一次孤儿世界书（失败无所谓）。
  await sweepWbOrphans();
  await migrateGlobalProfileToChars();
  await migrateFollowKeysToGlobal();
  if (allChars.length) {
    // 回到上次离开时用的那个角色；她要是被删了，就退回第一个
    const last = await kv.get('lastCharId', null);
    const pick = allChars.find(c => c.id === last) || allChars[0];
    await selectChar(pick.id);
    return;
  }
  // 一个角色都没有：留空，不替用户建。
  // 以前这里会自动塞一个"空白角色"，刚装完的人一进来就看见一个自己没建过的东西。
  await showEmptyChat();
}

/**
 * 一个角色都没有时的样子。
 *
 * 聊天页是按"有个人在"设计的（头像、名字、时间条），空的时候要自己把这几处摆平，
 * 不能留着上一个人的残留。
 */
// ================= 空状态 / 配 Key / 示例卡（v0.5.3.2，清单 §3.2）=================

/**
 * 示例卡预览。
 * 为什么不直接建好塞进去：导入一张卡是【不可逆】的动作（角色列表里多一个人、
 * 库里多一份世界书）。先给他看「她是谁、她开口第一句是什么」，再让他点
 * 「就用她开始」—— 后悔的成本是点一下取消，不是去删一个角色。
 */
function openDemoCard() {
  const c = (STARTER_CARD && STARTER_CARD.data) ? STARTER_CARD.data : {};
  const nm = $('demo-name'); if (nm) nm.textContent = String(c.name || '');
  const hk = $('demo-hook'); if (hk) hk.textContent = STARTER_HOOK;
  const sy = $('demo-say'); if (sy) sy.textContent = String(c.first_mes || '');
  const av = $('demo-av'); if (av) av.textContent = String(c.name || '').slice(0, 1) || '🎎';
  $('demo-modal')?.classList.remove('hidden');
}

function closeDemo() { $('demo-modal')?.classList.add('hidden'); }

async function startWithDemo() {
  closeDemo();
  try {
    // ⚠️ 存的是【normalizeCard 之后】的那份：导入链路吃的是规范形状
    //    （name / description / first_mes / entries…），直接喂 v2 的 {data:{…}}
    //    会得到一张所有字段都是 undefined 的空卡。
    const card = normalizeCard(STARTER_CARD);
    await importCharacterCard(card, '');
  } catch (e) {
    toast('建不了：' + ((e && e.message) || e), 4200);
  }
}

/** 编辑页那两个风格卡输入框 → 存档对象（v0.5.3.2）。空着就是空对象 = 没设过。 */
function collectStyleCard() {
  const a = $('e-stylesample');
  const b = $('e-styleban');
  return normalizeStyleCard({ sample: a ? a.value : '', ban: b ? b.value : '' });
}

/** 配 Key 的半屏 sheet。打开时把当前服务商/模型写出来 —— 他得知道自己连的是哪家。 */
function openKeySheet() {
  const el = $('ks-key'); if (el) el.value = '';
  const rt = $('ks-result'); if (rt) { rt.className = 'ks-result hidden'; rt.textContent = ''; }
  const mt = $('ks-model-txt');
  if (mt) mt.textContent = providerSpec(S.provider).label + ' · ' + (S.model || '');
  $('key-sheet')?.classList.remove('hidden');
  // 抽屉/弹窗有动画，立刻 focus 会被动画带偏 —— 等它落位
  setTimeout(() => { try { el && el.focus(); } catch { /* 老 WebView 不给焦点也就算了 */ } }, 260);
}

function closeKeySheet() { $('key-sheet')?.classList.add('hidden'); }

function ksResult(ok, text) {
  const rt = $('ks-result');
  if (!rt) return;
  rt.className = 'ks-result ' + (ok ? 'ok' : 'bad');
  rt.textContent = text;
}

/** sheet 里那个「测试连接」：走 api.js 的 testConnection（只发 1 个 token）。 */
async function testKeyFromSheet() {
  const el = $('ks-key');
  const key = String((el && el.value) || '').trim() || String(S.apiKey || '');
  if (!key) { ksResult(false, '先把 Key 粘进来'); return; }
  ksResult(true, '正在连…');
  const r = await testConnection({ apiKey: key, baseUrl: S.baseUrl, model: S.model, provider: S.provider });
  if (r.ok) { ksResult(true, tt('通了') + ' · ' + r.ms + 'ms'); return; }
  // 失败要说清是【哪一类】：key 错了和余额空了，下一步完全不同（清单 §3.2 验收）
  const info = explain({ kind: r.kind, status: r.status, detail: r.msg });
  ksResult(false, info.title + (r.ms ? '（' + r.ms + 'ms）' : ''));
}

async function saveKeyFromSheet() {
  const el = $('ks-key');
  const key = String((el && el.value) || '').trim() || String(S.apiKey || '');
  if (!key) { ksResult(false, '先把 Key 粘进来'); return; }
  await saveSettings({ apiKey: key });
  updateStatus();
  try { refreshSearchHint(); } catch { /* 搜索那条提示不在这一屏 */ }
  closeKeySheet();
  toast('Key 存好了，可以说话了', 2600);
}

async function showEmptyChat() {
  curCharId = null;
  curChar = null;
  await refreshArcBar();           // v0.5.0：没角色就没有剧情卡
  const nm = $('chat-name'); if (nm) nm.textContent = '还没有角色';
  const av = $('chat-avatar'); if (av) av.textContent = '🎎';
  const bar = $('chat-clock'); if (bar) bar.textContent = '';
  // 有没有【任何】角色 —— 决定第一屏是「L1 什么都不用准备」还是「L2 只是这张聊完了」
  let any = 0;
  try { any = (await chars.all()).length; } catch { any = 0; }
  const box = $('messages');
  if (box) {
    // ⚠️ 这一屏原来没走 tt()（v0.3.1）：i18n.js 的 BY_ZH 里明明有「还没有角色。」，
    //    但这里是硬拼的中文字符串，英文用户看到的第一屏仍然是中文。
    if (!any) {
      // L1（v0.5.3.2，清单 §3.2）：一个角色都没有的第一屏。
      // 原来只有两行灰字指路（「☰ → 角色列表 → 右上角 ＋」），把第一步交给了一个
      // 还要再找两步的地方。现在：一个立刻能按的大按钮 + 一条「什么都不用准备也能试」的退路。
      box.innerHTML = '<div class="empty-chat">'
        + '<div class="ec-title">' + esc(tt('还没有角色。')) + '</div>'
        + '<button class="ec-main" id="ec-import">' + esc(tt('导入一张角色卡')) + '</button>'
        + '<div class="ec-sub">' + esc(tt('没有卡？')) + ' <button class="ks-link" id="ec-demo">'
        + esc(tt('先试这张 →')) + '</button></div>'
        // ⚠️ 位置对齐实际入口（v0.3.1 的老坑）：那个 ＋ 是 #btn-new-char，在角色列表页
        //    .topbar 的【行尾】= 右上角。写「右下角」的话照着找的人第一步就卡住。
        + '<div class="ec-old">' + esc(tt('也可以点左上角 ☰ → 角色列表 → 右上角 ＋ 自己建一个。')) + '</div>'
        + '</div>';
      const bi = /** @type {HTMLButtonElement | null} */ ($('ec-import'));
      if (bi) bi.onclick = () => { const f = /** @type {HTMLInputElement | null} */ ($('cc-import-file')); if (f) f.click(); };
      const bd = /** @type {HTMLButtonElement | null} */ ($('ec-demo'));
      if (bd) bd.onclick = () => openDemoCard();
    } else {
      box.innerHTML = '<div class="empty-chat">' + esc(tt('还没有角色。')) + '<br>'
        + esc(tt('点左上角 ☰ → 角色列表 → 右上角 ＋ 建一个。')) + '</div>';
    }
  }
  await renderClock();
}

async function selectChar(id) {
  // 生成中途切角色：先把在途请求停掉。否则它会拿着旧角色的上下文跑完，
  // 回来时把回复插进新角色的聊天里（落库已按发送时的角色修正，这里只是
  // 别让它在后台白跑）。
  if (busy && abortCtl && id !== curCharId) {
    try { abortCtl.abort(); } catch { /* 已经结束了 */ }
  }
  // 离开上一个角色前，先把它的草稿落一次（防抖可能还没到点）
  if (curCharId && curCharId !== id) {
    await saveDraftNow(curCharId);
    // 落完就清空输入框。不清的话这半句话会【跟着人走】：restoreDraft 看到
    // 输入框非空就不覆盖，于是上一个人的字原样留在新角色这里，下一次 input
    // 事件（哪怕只是删一个字）就把它存成新角色的草稿了 —— 切换串味。
    // v0.5.3.2 由 e2e-firstrun 第六节抓到。
    const inp = $('input');
    if (inp) inp.value = '';
    syncInput();
  }
  // 切角色 = 重新进来：展开量回到一页。不然他在一个长对话里点开过「更早的」，
  // 切走再回来还是全量重绘 —— 一次点开变成永久变慢。
  if (id) _shownMore.delete(id);
  curCharId = id;
  curChar = await chars.get(id);
  // ⚠️ 数字 id 的兜底（0.0.10-30）。IndexedDB 的主键比较是【严格类型】的：存 {id:123}
  //    时 get(123) 取得到、get("123") 返回 null。而点卡传的是 el.dataset.id（恒为字符串），
  //    导入的备份里 id 又不一定是本机 uid() 生成的（见 :6233 那条注释）。
  //    没有这层时：点那张卡 → 取不到 → 掉进下面的 ensureChar() → 落到 lastCharId 或
  //    第一个角色，**而且把 lastCharId 写成了那个人** —— 用户以为点了 A，数据变成 B。
  //    只在取不到时扫一次整表（几十个角色，代价可忽略），正常路径一行都不多跑。
  if (!curChar) {
    const hit = (await chars.all()).find((c) => String(c.id) === String(id));
    if (hit) {
      curChar = hit;
      id = hit.id;
      curCharId = id;
      // ⚠️ 上面那句 _shownMore.delete(id) 在兜底【之前】，用的是字符串 id；
      //    这里 id 换成了库里的数字原值，得按新 id 再删一次，否则删的是另一个键。
      //    后果不重（「点开过更早的消息」这个内存状态切回来时没被重置，下次进来
      //    还是全量重绘，慢一点、不丢数据），但它和前面那句是同一件事，
      //    留着一个永远删不掉的键比删两次更让人困惑。
      if (id) _shownMore.delete(id);
    }
  }
  if (!curChar) { await ensureChar(); return; }
  await kv.set('lastCharId', id);   // 记下来，下次打开还回到她这儿
  await loadClock(id);             // 每个角色的剧情时间各走各的
  // 0.5.2：旧记忆没有 day 字段，进角色时尽量用消息里的 story.day 反推一次。
  // 放在 loadClock 之后 —— 它要读这个角色的剧情时间；放在 renderMessages 之前，
  // 这样第一轮生成就能用上修好的记忆。
  await repairLegacyMemories(id);
  // 0.5.4：进来的第一件事是把老消息串成链（消息带 parentId 的树）。
  // 只补缺的那些、补完记一个标记，之后进这个角色是一次 kv 读就返回。
  // 必须在 renderMessages 之前 —— 渲染要沿 parentId 走活动那一条线。
  // ⚠️ 一次读全（0.5.4 流畅度）：串链、钉叶子、画消息用的都是同一批，以前读三遍。
  //    几千条消息时那是每切一次角色多花一百多毫秒。读失败就让它照原来的样子抛。
  const rawAll = await msgs.list(id, 0, true);
  try { await seedParents(id, rawAll); } catch { /* 串链失败就退回全量顺序，不影响聊天 */ }
  // 还没有活动叶子的话（老数据 / 新角色），就把叶子钉在最后一条上 ——
  // 没有它，activePath 每次都退化成「取 ts 最大的那条」，行为一样但每次都要全表比一遍。
  try {
    if (!(await kv.get(leafKey(id), ''))) await setLeaf(id, pickLeaf(rawAll.filter(m => m && !m.archived), ''));
  } catch { /* 钉不上就靠退化路径，聊天不受影响 */ }
  await refreshArcBar();           // v0.5.0：剧情卡也是每个角色一张
  $('chat-name').textContent = curChar.name || '未命名';
  const av = $('chat-avatar');
  if (curChar.avatar) {
    av.innerHTML = `<img src="${esc(curChar.avatar)}" alt="">`;
  } else {
    const p = PRESETS.find(p => p.key === curChar.presetKey);
    av.textContent = p ? p.emoji : '🙂';
  }
  await renderMessages(rawAll);
  updateStatus();
  // v0.4.2.3 修（审计 F10）：切角色要顺手把输入行下面那排重画一遍。
  //   余温条是按【当前角色】过滤的（activeCarry 比 charId），
  //   以前换了角色它还是上一个人的样子，甚至能在这个角色的界面上点掉那一条。
  syncInput();
  // 审计 F18：抽屉里挂着的是「给上一个角色挂的功能」的入口，切角色时收掉
  toggleCmdDrawer(false);
  // v0.5.3.2（清单 §3.5）：这个角色上次没打完的字放回来。
  // 放在最后 —— 它要写 input.value 并重算高度，前面那些重绘不能把它盖掉。
  await restoreDraft(id);
  // 绝对指令（0.5.3.7）：每个角色各自一份，切过来要读他自己的（没有就是 null）。
  // 放在 restoreDraft 之后：它只重画参数槽，不碰输入框内容。
  await loadHardCmd(id);
  // 活人感 v2（0.5.3.6）：她是不是该先开口。
  // 不 await —— 最坏要等两次请求二十秒，而用户可能只是进来翻记录；
  // 判据全部在函数内部本地判（单聊 / 距上一句 6 小时 / 关系够熟 / 今天没主动过 / 三成签），
  // 不满足时同步返回、一个请求都不发。
  // 总开关关掉时也不主动开口（那是 v2 的功能：0.5.3.5 不会自己找上门）。
  if (S.liveV2 !== false) maybeProactiveOpen(id).catch(() => { /* 主动开场失败不该影响进角色 */ });
  // 主动消息通知（0.5.3.6 §6）：先看有没有「弹过通知、还没补进聊天」的那一条。
  // 顺序要在这里（restoreDraft 之后）：补进来的那条要能被 paintFlow 画到最底下。
  // ⚠️ 总开关关掉时这个函数自己直接返回并清掉残留（见 takeProactivePending 开头），
  //    所以这里不另加判断 —— 一处判完就够，两处判容易改漏一处。
  takeProactivePending().catch(() => { /* 补不上就算了，下一次进来还会看到 pending */ });
  // 顺手把存货补满（门槛在函数里：关系不够熟、存货够、群聊都不会发请求）。
  if (S.liveV2 !== false) prewriteProactive(id).catch(() => { /* 预写失败不影响任何东西 */ });
  // 高亮跟着换人（v0.0.10-25）：卡上的 .on 只在 renderCharList 渲染时算一次（:15911），
  // 而 selectChar 从头到尾没更新它 —— 桌面端左栏常驻时，点完卡高亮还停在启动那个人
  // （用户报的「左边框选的是神绮，聊天框里是我选的恋恋」）。
  // ⚠️ 不调 renderCharList：46 张卡全重绘太重，这里只需要切一个 class。
  // ⚠️ #char-list 为空时（还没进过角色列表）forEach 空转，不会出错。
  document.querySelectorAll('#char-list .char-card').forEach((c) => {
    // querySelectorAll 回来的是 Element，dataset 在 HTMLElement 上 —— 这里窄一下，
    // 比在 tsc 里加一行 baseline 欠账干净（基线是给别人看的，不该被这种小事污染）。
    if (!(c instanceof HTMLElement)) return;
    // ⚠️ 两侧都 String()（0.0.10-29）：dataset.id 恒为字符串，而 curCharId 是 id 原值。
    //    导入备份时角色是【整条原样入库】的（见 :6227 那条注释），文件里的 id 可能
    //    是数字 —— 那时 '123' === 123 恒 false，toggle('on', false) 会把**所有卡**的
    //    高亮一起清掉，比原来的「高亮不跟着走」更显眼。
    //    渲染路径（:15911）用的是同类型比较 c.id === curCharId，两处判断同一件事、
    //    写法不一致本身就是隐患 —— 统一成字符串比。
    c.classList.toggle('on', String(c.dataset.id) === String(curCharId));
  });
}

// —— 上屏节奏（v2 §3）——
/**
 * 一条一条把 added 画到屏幕上：先停顿，再逐字打出来，中间有留白。
 *
 * ⚠️ 落库在调用之前早就完成了，这个函数【只影响显示】：
 *    中途切角色就停（库里是完整的），所以最后还要补一次全量重绘防半段。
 * ⚠️ 判据要在【每一步里】再查一遍（v1.21.54 的老账 + v2 的拟真停顿更长）：
 *    停顿那几秒用户可以切角色，而切角色会立刻重画消息列表 ——
 *    只在外层判一次的话，剩下的分段会画进【新角色】的聊天里，跑出别人的台词
 *    （落库用的仍是 myCharId，数据没落错，坏的是画面）。
 *
 * @param {Array<{text?:string, content?:string}>} added 已经落库的那几条（顺序即上屏顺序）
 * @param {object} myChar                 角色（画头用）
 * @param {string} myCharId               这批消息属于谁（切角色就停）
 * @param {{busy?:boolean, energyNow?:number}} lifeNow 她这会儿的生活状态（busy / energyNow 影响停顿）
 * @param {HTMLElement|null} [phEl] 屏幕上那个还亮着的占位气泡（v2 的候选 0 正文就长在里头）。
 *   给了它，第一条就【原地换】成正式那条：不重打一遍、也不会有「内容消失再重来」。
 *   用户 m02892 第 3 条说的闪回就是这么消掉的 —— 只删不换是闪，换而不打是接。
 */
async function paintFlow(added, myChar, myCharId, lifeNow, phEl) {
  // ⚠️ 停止键（abortCtl）在这一段也必须立刻咬住（0.5.3.6 复查）。
  //    现场：生成早就结束了、消息也落好库了，屏幕还在一条条往外打 ——
  //    这一段原来【完全不看 signal】，用户点「停止」之后她还照打不误（最长 12 秒），
  //    而 busy 一直是 true（发送键换不成停止键），他那几秒里点发送只会弹
  //    「她还在打字」—— 看起来就是「点了停止卡死」。
  //    修法：sleep 能被 abort 立刻唤醒，每步开头再查一次。
  const sig = (abortCtl && abortCtl.signal) || null;
  const stopNow = () => !!(sig && sig.aborted);
  let _wake = () => {};
  // 用 resolve(undefined) 而不是直接把 resolve 赋给 _wake：后者在 tsc 眼里是
  // (value:any)=>void 赋给 ()=>void（TS2322），而无参调用 resolve() 会报 TS2810。
  const woken = new Promise(resolve => { _wake = () => { resolve(undefined); }; });
  if (sig) {
    if (sig.aborted) _wake();
    else if (typeof sig.addEventListener === 'function') sig.addEventListener('abort', _wake, { once: true });
  }
  const sleepMs = (ms) => new Promise(r => {
    const t = setTimeout(r, Math.max(0, Math.round(Number(ms) || 0)));
    // 被停掉时【立刻】醒，不是 reject：抛出来会走 catch 的「发送失败」那条路，
    // 把刚落库的段和用户那条消息一起撤掉 —— 停止不该等于「当作没发」。
    // r(undefined) 不是 r()：tsc 对无参 resolve 会报 TS2810（纯噪音，但会让基线变高）
    woken.then(() => { clearTimeout(t); r(undefined); });
  });
  const life = lifeNow || {};
  // ⚠️ 落库的消息字段是 content，不是 text（send 里 `{ id, charId, role, content }`）——
  //    在这里取错了会整条画成 undefined，还要靠最后那次补重绘兜底才看得出问题。
  const texts = added.map(a => String((a && (a.text != null ? a.text : a.content)) || ''));
  // 角色设置里的「打字延迟」在 v2 下必须还算数：v1 是老节奏里那个 ×typingDelay 的乘数，
  // v2 一接手节奏，这个滑块就会【静默失效】—— 用户在角色设置里拧到 3.0，
  // 回复的快慢一模一样，他只会以为设置坏了。所以这里把 P.typingDelay 当倍率传下去
  // （角色设置是基准，不是废键 —— 这一点和角色温度在生成那趟里的地位相同）。
  // ⚠️ 用 effSettings(myChar, S) 现算，别读 P：这个函数也被主动开场那几个路径调用，
  //    那时 P 还停在上一个角色（或者干脆是 null），读 P 会拿到别人的打字速度。
  const eff = effSettings(myChar, S);
  const typingSpeed = Number(eff.typingDelay);
  const plan = planCadence(texts, {
    busy: !!life.busy,
    energy: Number.isFinite(Number(life.energyNow)) ? Number(life.energyNow) : 0.7,
    speed: Number.isFinite(typingSpeed) ? typingSpeed : 1,
    // 角色关掉了「分段发送」= 他要一条整消息：这层也别往前面塞一声「嗯」。
    allowInsert: !!eff.splitMessages
  });
  const tmpIds = [];   // 屏幕上的临时气泡（逐字打完再换成正式那条）
  let drawn = 0;       // 已经画到第几条 added
  let ph = phEl || null;   // 还在屏幕上的占位气泡（只对第一条有效）
  // 屏幕上已经有流式那一趟的正文了：先原地换成正式的第一条（不打字、不消失、不停顿）。
  // ⚠️ 占位必须在进循环【之前】消化掉：cadence 有 12% 概率在第一条前面插一条
  //    极短语气条，那时 step.text 不等于 texts[0]，占位就会一直挂在最上面，
  //    屏幕上变成「候选 0 + 嗯 + 正式第一条」三条并存 —— 比闪回更难看。
  let consumed0 = false;
  if (ph && added.length) {
    try { ph.remove(); } catch { /* 已经被别的分支删掉了 */ }
    ph = null;
    drawn = 1;
    consumed0 = true;
    $('messages').insertAdjacentHTML('beforeend', msgHtml(added[0]));
    markFresh($('messages').lastElementChild);
    attachMsgActions();
    followScroll();
  }
  // 第一条已经由占位消化过了：plan 里还留着它（cadence 不知道屏幕上有什么），跳过。
  // ⚠️ 认它用 inserted 标记，不用文本比对（0.5.3.6 复查）：前插的极短语气条
  //    一旦恰好等于 texts[0]（她第一条本来就说「嗯」），比对会先吃掉插入条，
  //    随后把真正的第一条当临时气泡重画一遍 —— 画面最终是对的，但收尾
  //    drawn < added.length 会白触发一次整段重绘，而且两条相邻文本相同时会错位。
  let skipFirst = consumed0;
  // JSDoc 标注是给 tsc 看的：cadence.js 返回的每个 step 都带 inserted，
  // 但纯 JS 推断不出动态字段（TS2339）——不标注会平白多一条类型噪音。
  /** @type {any} */
  const _steps = plan.steps;   // any 是故意的：step 上还有 inserted，纯 JS 推断不出动态字段
  for (const step of _steps) {
    if (curCharId !== myCharId) break;
    if (stopNow()) break;            // 他按了停止：剩下的不再打（库里是全的，收尾会补上）
    if (skipFirst && !step.inserted) { skipFirst = false; continue; }
    await sleepMs(step.delayMs);
    if (curCharId !== myCharId) break;
    if (stopNow()) break;
    // 这一步对应哪条已落库消息：对得上就是正式气泡，对不上就是极短语气条（只上屏）
    const hit = (drawn < added.length && texts[drawn] === step.text) ? added[drawn] : null;
    if (hit) drawn++;
    const tmpId = 'flow-' + uid();
    $('messages').insertAdjacentHTML('beforeend',
      `<div class="msg ai" id="${tmpId}">${avatarHtml(myChar, 'av')}<div class="bub no-dots"><span class="gen-text"></span></div></div>`);
    const tmp = document.getElementById(tmpId);
    const span = tmp ? tmp.querySelector('.gen-text') : null;
    // 逐字：把 typingMs 均分成 n 帧。字多的那句一帧露多一点 —— 否则一句 200 字要打十几秒。
    const n = Math.max(1, Math.min(step.text.length, Math.ceil(step.typingMs / 60)));
    const per = Math.max(1, Math.ceil(step.text.length / n));
    for (let p = 0; p <= step.text.length; p += per) {
      if (curCharId !== myCharId) break;
      if (stopNow()) break;          // 逐字打到一半被停：这一条停在半截，收尾整段重绘
      if (span) span.textContent = step.text.slice(0, p);
      followScroll();
      if (p + per <= step.text.length) await sleepMs(step.typingMs / n);
    }
    if (curCharId !== myCharId) break;
    if (span) span.textContent = step.text;
    if (hit) {
      // 打完换成正式那条：带操作按钮、能展开看心理层
      if (tmp) tmp.remove();
      $('messages').insertAdjacentHTML('beforeend', msgHtml(hit));
      markFresh($('messages').lastElementChild);
      attachMsgActions();
    } else {
      // 极短语气条只留在屏幕上，下次重绘就没了 —— 它本来就不进库（见 cadence.js 文件头）
      tmpIds.push(tmpId);
    }
    followScroll();
  }
  // ⚠️ 收尾（v2 新增）：任何一处 break 都会让屏幕只剩前几段，而库里是全的 ——
  //    用户看到的是「她话没说完」，其实只是没画完。所以这里【无条件】对齐一次：
  //    先撤临时气泡，再在画不全时整段重绘。
  if (ph) { try { ph.remove(); } catch { /* 删不掉也不影响 */ } }
  for (const id of tmpIds) { try { document.getElementById(id)?.remove(); } catch { /* 撤不掉不影响后面 */ } }
  if (drawn < added.length) {
    try { await renderMessages(); } catch (err) { console.warn('[上屏] 补重绘失败：' + ((err && err.message) || err)); }
  }
}

// ================= 主动开场（活人感 v2，§4.8）=================
// 她不是等他说话才活着。距上一句超过 6 小时、关系够熟、今天还没主动过，
// 就有三成概率先开一句 —— 就一句，不问「你怎么不理我」，不解释为什么找他。
//
// ⚠️ 所有闸门都在【本地】判完才发请求：一次主动开场要两次模型调用（独白 + 写一句），
//    条件不满足时一次都不该花。
// ⚠️ 「今天已经主动过」这条标记【只有真落库成功才写】—— 写在前面的话，
//    一次网络抽风就会让这个角色今天彻底沉默（09 检查②：标记只有真成功才打）。
const PRO_GAP_MS = 6 * 3600 * 1000;   // 距上一句至少这么久才轮到「她先开口」
const PRO_BOND = 3;                    // relation.bond 到这个数才算「熟到能主动找你」
const PRO_P = 0.3;                     // 满足条件也只有三成会真的开口 —— 人不会天天主动
const PRO_BUSY = new Set();            // 正在跑主动开场的角色（防同一角色连点两次入口跑两遍）

/** 本地日期戳（YYYY-MM-DD）—— 「今天已经主动过」按手机本地时间切天。 */
function dayStamp(ts) {
  const d = new Date(Number(ts) || Date.now());
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

/** 绝对指令对「不走 buildTurnNote 的那几条路」的补齐（0.5.3.7 修）。
 *  主动开场、预写池都是 buildStablePrompt + 自己的 ask 直连 onceChat ——
 *  它们根本不过 buildTurnNote，所以用户挂了 ⚡ 之后，她主动开口那一句以前完全不受约束。 */
function hardSuffix() {
  const hc = String((hardCmd && hardCmd.arg) || '').trim().slice(0, HARD_MAX);
  if (!hc) return '';
  return '\n\n（另外，他给你挂了一句死命令。跟上面这些规矩、还有字数限制冲突时，以它为准：\n'
    + hc + '\n这一句也照它来写。）';
}

/** 主动开口那一条的指令（§4.8 逐字）。innerText 来自独白，activity 来自 deriveLife。 */
function proactiveAsk(innerText, activity, hours) {
  return [
    '（你脑子里刚转过这几句：' + (innerText || '（也没什么，就是想找对方说句话）') + '）',
    '（你现在：' + (activity || '在忙自己的事') + '）',
    '',
    '对方已经 ' + hours + ' 小时没跟你说话了。你先开口。',
    '只写一句话，最多 20 个字：可以是问对方在干嘛、可以是说你自己这会儿的事、可以是一句没头没尾的话。',
    '不要寒暄，不要「在吗」，不要问「你怎么不理我」，不要解释你为什么找他。'
  ].join('\n') + hardSuffix();
}

/**
 * 进角色后看一眼：这一回该不该由她先开口。
 *
 * 不 await、不挡界面（调用点见 selectChar 末尾）：这里最坏要等两次请求二十秒，
 * 而用户此时可能只是进来翻记录。判据全部在本地，条件不满足时同步返回、零开销。
 *
 * 落库顺序是【先落、后上屏】：切走了也不丢，下次进来重绘时自然出现。
 */
async function maybeProactiveOpen(charId) {
  if (!charId || !S.apiKey || busy) return;
  if (PRO_BUSY.has(charId)) return;
  PRO_BUSY.add(charId);
  try {
    const c = await chars.get(charId);
    if (!c || isGroup(c)) return;                       // 群聊不主动开场（要等人在场才成立）
    const path = await curMsgs(charId);
    if (!path.length) return;                           // 空聊天不主动：第一句该由人来说
    const last = path[path.length - 1];
    if (!last || last.role !== 'assistant') return;      // 她刚说完、之后一直没人说话，才轮到她再开口
    const gap = Date.now() - (Number(last.ts) || 0);
    if (!(gap > PRO_GAP_MS)) return;
    const markKey = 'proactive:' + charId + ':' + dayStamp(Date.now());
    if (await kv.get(markKey, 0)) return;               // 今天已经主动过一次了
    let psy = null;
    try { psy = normalizePsyche(await kv.get('psyche:' + charId, null)); } catch { psy = emptyPsyche(); }
    if (!psy) psy = emptyPsyche();
    const bond = Number(psy.relation && psy.relation.bond) || 0;
    if (bond < PRO_BOND) return;                        // 还没熟到能主动找他
    if (Math.random() >= PRO_P) return;                 // 掷签：不是每次都开口
    const P2 = effSettings(c, S);
    // v0.5.5.4：钟点取【剧情】的，不是真实的 —— 两处必须同一个值，否则种子和档位会错开
    const _proHour = storyHourFor(c.id);
    const life = deriveLife(psy, { now: Date.now(), hour: _proHour, char: c, rnd: lifeRndFor(c.id, _proHour) });
    const hours = Math.max(1, Math.round(gap / 3600000));
    const apiCfg = { apiKey: S.apiKey, baseUrl: S.baseUrl, model: S.model, provider: S.provider, timeoutMs: 20000 };
    let stable = '';
    try { stable = buildStablePrompt(c, P2, await worldbookConst(charId)); } catch { stable = ''; }
    if (!stable) return;
    const recent = path.slice(-12).map(m => ({ role: m.role, content: String(m.content || '') }));
    // 先让她在心里过一遍（独白），再用那几句去写这一条 —— 直接写会写成一句礼貌的招呼
    const inner = await runInner({
      stable, recent, userText: '（对方已经 ' + hours + ' 小时没找你说话了）', api: apiCfg, signal: null
    }).catch(() => '');
    let got = '';
    try {
      got = await onceChat({
        purpose: 'proactive', charId: charId,   // R45 用量账本
        apiKey: S.apiKey, baseUrl: S.baseUrl, model: S.model, provider: S.provider,
        messages: [
          { role: 'system', content: stable },
          { role: 'user', content: proactiveAsk(inner, life.activity, hours) }
        ],
        temperature: 1.0, maxTokens: 200, noThink: true, timeoutMs: 20000
      });
    } catch (err) {
      console.warn('[主动开场] 这句没写出来：' + ((err && err.message) || err));
      return;   // 不写标记 —— 下一次进角色还能再试
    }
    let line = String(got || '').trim()
      .replace(/^[「『“"\'‘\s]+/, '').replace(/[」』”"\'’\s]+$/, '')
      .replace(/^(她|我)(说|想|先开口)[:：]\s*/, '');
    line = (line.split('\n').map(x => x.trim()).filter(Boolean)[0] || '').replace(/\*/g, '').trim();
    if (!line) return;
    if (line.length > 60) line = line.slice(0, 60);      // 提示词说 20 字，不听话时也别让它变成一段
    if (/^在吗[？?。！!]*$/.test(line)) return;           // 明令禁止的那一句，真写出来就宁可这次不开口
    // ⚠️ parentId 必须给（0.5.3.6 复查）：这条是【从当前叶子接着往下】的一句，
    //    不写父指针就是个孤儿 —— setLeaf 钉到它之后 pathTo 回溯一步就断，
    //    活动路径只剩这一条：用户下次重绘会看到「聊天记录全没了，只剩下她这句话」。
    //    seedParents 要到【下一次进角色】才会把它接到链尾，这一轮之内救不回来。
    const _pBefore = (path[path.length - 1] && path[path.length - 1].id) || '';
    const am = { id: uid(), charId, role: 'assistant', content: line, ...sceneSnap(c), story: storyStamp(), ts: Date.now(), proactive: true, parentId: _pBefore };
    await msgs.add(am);
    try { await setLeaf(charId, am.id); } catch { /* 钉不上就靠退化路径，不影响这一条存在 */ }
    await kv.set(markKey, 1);
    console.log('[主动开场] ' + String(c.name || charId) + '：' + line);
    if (curCharId !== charId) return;   // 已经切走了：库里有了，下次进来重绘时出现
    // 先给一个「正在输入」的空泡 —— 直接蹦出一整句不像人在打字
    const phId = 'pro-' + uid();
    try {
      $('messages').insertAdjacentHTML('beforeend',
        '<div class="msg ai" id="' + phId + '">' + avatarHtml(c, 'av')
        + '<div class="bub dots"><span class="gen-text"><span class="typing-dots"><i></i><i></i><i></i></span></span></div></div>');
      scrollBottom();
      await new Promise(r => setTimeout(r, 700 + Math.random() * 900));
    } catch { /* 画不出空泡就直接走逐字 */ }
    try { document.getElementById(phId)?.remove(); } catch { /* 同上 */ }
    if (curCharId !== charId) return;
    await paintFlow([am], c, charId, life);
  } catch (err) {
    console.warn('[主动开场] 失败：' + ((err && err.message) || err));
  } finally {
    PRO_BUSY.delete(charId);
  }
}


// ================= 主动消息通知（§6 方案 C：预写 + 本地通知）=================
// 和上面「主动开场」的区别：
//   主动开场 —— 用户【正在打开 App】，她先说话（进来才看得到）；
//   这里     —— 用户【根本没开 App】，原生到点弹一条通知，点开才看见。
// 两条路共用同一套判断标准（够熟、不是群聊、今天没主动过），但各花各的钱：
//   这里每条消息只花 2 次调用（一次独白 + 一次写三句），写好的句子存着，
//   原生每隔几小时挑一条弹出来 —— 弹的时候不再请求网络。
//
// ⚠️ 为什么必须预写：WebView 一进后台就被系统冻结，JS 一行都不会跑。
//    原生里没有 API key（也不该有），所以只能提前把话写好交出去。
const PW_POOL = 'proactivePool';    // 池子键（全局一个：原生只有一个队列）
const PW_MAX = 6;                   // 池子上限（多了也弹不完，只会过期）
const PW_USE_MAX = 5;               // 一次最多推给原生几条
const PW_ASK_KEY = 'proactivePermAsked';
const PW_BUSY = new Set();

/** 读池子（永远返回数组，坏数据当空处理）。 */
async function pwPoolGet() {
  try {
    const v = await kv.get(PW_POOL, []);
    return Array.isArray(v) ? v.filter(x => x && x.text) : [];
  } catch { return []; }
}

/** 写池子。超过上限时丢最老的 —— 老句子隔一天再弹出来反而不像人。 */
async function pwPoolSet(list) {
  try { await kv.set(PW_POOL, list.slice(-PW_MAX)); } catch { /* 存不上就这轮不弹，不影响聊天 */ }
}

/** 把模型输出的一行洗成能直接进通知的句子（去编号、去引号、去星号）。 */
function pwSanitize(s) {
  return String(s == null ? '' : s).trim()
    .replace(/^[\s\-*·•>]+/, '')
    .replace(/^\d+[.、)）]\s*/, '')
    .replace(/^[「『“"\'‘]+/, '')
    .replace(/[」』”"\'’]+$/, '')
    .replace(/\*/g, '')
    .trim();
}

/** 把池子推给原生（每次整批覆盖，队列只有几条，增量只会带来不一致）。 */
async function syncProactiveQueue() {
  if (!proactiveAvailable()) return;
  const pool = await pwPoolGet();
  await proactiveSetQueue(pool.slice(0, PW_USE_MAX).map(x => ({
    text: x.text, charId: x.charId, charName: x.charName || '', at: x.at || 0
  })));
}

/**
 * 预写几句「她不在你身边时想说的话」，交给原生存着。
 *
 * 门槛（全部在本地判完，一次请求都不该白花）：
 *   单聊 + 有 API key + 原生插件在 + 关系够熟 + 这个角色的存货不足 3 句。
 * 成本：2 次调用（独白 + 写三句），补满一次能用好几轮。
 *
 * 调用点：每轮说完话之后（见 send 收尾），fire-and-forget。
 */
/**
 * 周期性反思（0.5.4.1）。
 *
 * 和 prewriteProactive 的区别：那个是「她想起你」（要话），这个是「她想明白了一件事」
 * （只写状态，不产生消息）。所以它没有消息副作用，跑失败了也没有任何东西要回滚。
 *
 * 什么时候跑：每轮聊完顺手判一次，判据在 shouldReflect 里 ——
 * 单聊、v2 开着、有素材、距上次 >= 12 小时。真正落地还要 kv 里那枚时间戳。
 * 为什么不做定时器：软件在手机上随时被杀，定时器不会活过来；挂在聊天的收尾上
 * 才是「她只有在跟你说话的时候才往前走一点」这个语义。
 */
async function maybeReflect(charId) {
  if (!charId || !S.apiKey) return;
  try {
    const c = await chars.get(charId);
    if (!c || isGroup(c)) return;                       // 群聊不做：群里的"她"是几个人，反思谁的？
    const pk = 'psyche:' + charId;
    const lastAt = Number(await kv.get('reflect:' + charId, 0)) || 0;
    let psy = null;
    try { psy = normalizePsyche(await kv.get(pk, null)); } catch { psy = null; }
    if (!psy) return;
    if (!shouldReflect(psy, lastAt)) return;
    const P2 = effSettings(c, S);
    let stable = '';
    try { stable = buildStablePrompt(c, P2, await worldbookConst(charId)); } catch { stable = ''; }
    if (!stable) return;
    const got = await runReflect({
      stable,
      psyche: psy,
      api: { apiKey: S.apiKey, baseUrl: S.baseUrl, model: S.model, provider: S.provider }
    });
    if (!got || !got.belief) return;
    const next = applyReflect(psy, got.belief, Date.now());
    await kv.set(pk, next);
    await kv.set('reflect:' + charId, Date.now());
    console.log('[reflect] ' + got.belief);
  } catch (err) {
    console.warn('[reflect] 外层兜底：' + ((err && err.message) || err));
  }
}

async function prewriteProactive(charId) {
  if (!charId || !S.apiKey) return;
  if (!proactiveAvailable()) return;
  if (PW_BUSY.has(charId)) return;
  PW_BUSY.add(charId);
  try {
    const c = await chars.get(charId);
    if (!c || isGroup(c)) return;
    const pool = await pwPoolGet();
    if (pool.filter(x => x.charId === charId).length >= 3) return;   // 存货够，不花这个钱
    const path = await curMsgs(charId);
    if (!path.length) return;
    const last = path[path.length - 1];
    if (!last || last.role !== 'assistant') return;                  // 她刚落完话才轮到"她想起你"
    let psy = null;
    try { psy = normalizePsyche(await kv.get('psyche:' + charId, null)); } catch { psy = null; }
    if (!psy) psy = emptyPsyche();
    if ((Number(psy.relation && psy.relation.bond) || 0) < PRO_BOND) return;   // 还没熟到会主动找你
    const P2 = effSettings(c, S);
    // v0.5.5.4：钟点取【剧情】的，不是真实的 —— 两处必须同一个值，否则种子和档位会错开
    const _proHour = storyHourFor(c.id);
    const life = deriveLife(psy, { now: Date.now(), hour: _proHour, char: c, rnd: lifeRndFor(c.id, _proHour) });
    let stable = '';
    try { stable = buildStablePrompt(c, P2, await worldbookConst(charId)); } catch { stable = ''; }
    if (!stable) return;
    const recent = path.slice(-12).map(m => ({ role: m.role, content: String(m.content || '') }));
    const apiCfg = { apiKey: S.apiKey, baseUrl: S.baseUrl, model: S.model, provider: S.provider, timeoutMs: 20000 };
    // 先独白再写：直接写三句会写成三句礼貌的招呼
    const inner = await runInner({
      stable, recent, userText: '（他这会儿没在看消息）', api: apiCfg, signal: null
    }).catch(() => '');
    const ask = [
      '（你脑子里刚转过这几句：' + (inner || '（也没什么事，就是想起他了）') + '）',
      '（你现在：' + (life.activity || '在忙自己的事') + '）',
      '',
      '你要在他没看消息的时候，过一阵子给他发一句话。现在先写好三句。',
      '一句一行，每句最多 20 个字，三句彼此不一样：一句问他、一句说你自己这会儿的事、一句没头没尾的。',
      '不要寒暄，不要「在吗」，不要问「你怎么不理我」，不要解释你为什么找他，不要编号。'
    ].join('\n') + hardSuffix();
    let got = '';
    try {
      got = await onceChat({
        purpose: 'proactive', charId: charId,   // R45 用量账本
        apiKey: S.apiKey, baseUrl: S.baseUrl, model: S.model, provider: S.provider,
        messages: [
          { role: 'system', content: stable },
          { role: 'user', content: ask }
        ],
        temperature: 1.0, maxTokens: 220, noThink: true, timeoutMs: 20000
      });
    } catch (err) {
      console.warn('[主动通知] 预写没成：' + ((err && err.message) || err));
      return;   // 不写任何标记，下一轮还能再试
    }
    const lines = String(got || '').split('\n').map(pwSanitize)
      .filter(Boolean)
      .filter(x => !/^(在吗|你在吗|在不在)[？?。！!]*$/.test(x))
      .map(x => (x.length > 40 ? x.slice(0, 40) : x))
      .slice(0, 3);
    if (!lines.length) return;
    const now = Date.now();
    const next = (await pwPoolGet()).concat(lines.map(t => ({
      text: t, charId, charName: String(c.name || ''), at: now
    })));
    await pwPoolSet(next);
    await syncProactiveQueue();
    console.log('[主动通知] 预写 ' + lines.length + ' 句：' + lines.join(' / '));
    // 有存货了才谈调度与权限：没东西可弹的时候弹权限框只会让人莫名其妙
    await ensureProactiveSchedule();
  } catch (err) {
    console.warn('[主动通知] 预写失败：' + ((err && err.message) || err));
  } finally {
    PW_BUSY.delete(charId);
  }
}

/** 定时任务 + 通知权限。权限只问一次（问了不给就不再烦）。 */
async function ensureProactiveSchedule() {
  if (!proactiveAvailable()) return;
  try {
    const st = await proactiveStatus();
    if (!st.perm) {
      if (await kv.get(PW_ASK_KEY, 0)) return;
      await kv.set(PW_ASK_KEY, 1);
      await proactiveRequestPermission();
    }
    const hours = Number(S.proactiveHours) || 6;
    await proactiveSchedule(hours);
  } catch { /* 调度不上就是不弹，不影响任何别的功能 */ }
}

/**
 * 用户点开通知（或只是打开了 App）之后，把那条「弹过但还没出现」的话补成正式消息。
 *
 * 调用点：selectChar 末尾、以及启动后第一次进角色。
 * ⚠️ 取走即清空（原生侧第一次调用就 remove），所以重复进入不会重复落库；
 *    这里再按内容查一遍老消息，是防"落库成功但原生没清干净"那一类脏情况。
 */
async function takeProactivePending() {
  // ⚠️ 总开关关掉时【连这一步都不做】（0.5.3.6 复查）：关掉的语义是「回到 0.5.3.5」，
  //    而 0.5.3.5 根本没有「她不在你身边时发来的消息」这条路 —— 用户把开关关了，
  //    却还能收到一条她自己找上门的话，那就是开关没管全。
  //    已经弹过通知、停在原生待展示位里的那条顺手清掉，不然下次点开又冒出来。
  if (S.liveV2 === false) {
    try { await proactiveClear(); } catch { /* 清不掉只是个残留，不影响聊天 */ }
    return;
  }
  if (!proactiveAvailable()) return;
  let it = null;
  try { it = await proactiveTakePending(); } catch { it = null; }
  if (!it || !it.text) return;
  const pool = await pwPoolGet();
  const next = pool.filter(x => !(x.text === it.text && x.charId === it.charId));
  if (next.length !== pool.length) { await pwPoolSet(next); await syncProactiveQueue(); }
  const c = it.charId ? await chars.get(it.charId) : null;
  if (!c || isGroup(c)) return;
  const path = await curMsgs(c.id);
  if (path.some(m => m && m.proactive && String(m.content) === it.text)) return;   // 已经补过了
  // ⚠️ 同 maybeProactiveOpen：不写 parentId 就是孤儿，setLeaf 一钉就把活动路径切断。
  const _pBefore = (path[path.length - 1] && path[path.length - 1].id) || '';
  const am = {
    id: uid(), charId: c.id, role: 'assistant', content: it.text,
    ...sceneSnap(c), story: storyStamp(), ts: Number(it.at) || Date.now(), proactive: true,
    parentId: _pBefore
  };
  await msgs.add(am);
  try { await setLeaf(c.id, am.id); } catch { /* 钉不上就走退化路径 */ }
  await kv.set('proactive:' + c.id + ':' + dayStamp(Date.now()), 1);
  console.log('[主动通知] 补上这一句：' + String(c.name || c.id) + '：' + it.text);
  if (curCharId !== c.id) return;   // 不是当前角色：库里有了，点进去自然出现
  await paintFlow([am], c, c.id, {});
}

function updateStatus() {
  const ok = !!S.apiKey;
  // 接的不止一家了，状态栏把服务商也写出来（否则换了家只在设置页看得见）
  $('chat-status').textContent = ok ? `${providerSpec(S.provider).label} · ${S.model}` : '未配置 API Key';
  // 引导条跟着 Key 走：填了就收起来（v1.21.40）。
  // 判断放在这里而不是启动时判一次 —— 设置页改完 Key 会回调 updateStatus（见 bindSettings），
  // 一处判断两处生效。
  $('setup-banner')?.classList.toggle('hidden', ok);
  renderGroupRoster();   // 群聊的在场名单 + "这一轮轮到谁"（v0.4.0）
}

// ================= 渲染消息 =================
function fmtTime(ts) {
  const d = new Date(ts);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

/**
 * 一条消息 → 气泡 HTML。
 *
 * @param m     消息
 * @param depth 这条离最新那条有多远（0 = 最新）。酒馆正则的 minDepth / maxDepth 用它
 *              —— 必须在【渲染这一遍】算，不能存进消息里（存了就是动存档了）。
 */
function msgHtml(m, depth = 0) {
  const isMe = m.role === 'user';
  // 她那条的头像带 av-her 类 —— 长按它可以进她的编辑页（见 attachMsgActions）
  const av = isMe
    ? (S.myAvatar ? `<span class="av"><img src="${esc(S.myAvatar)}" alt=""></span>` : '<span class="av">🧑</span>')
    : (() => {
        // 群聊（v0.4.0）：头像用【说话的那个人】，不是群的头像 ——
        // 不这样的话一条聊天记录里所有人的话都顶着同一张脸，根本分不清谁在说。
        const spk = isGroup(curChar) ? speakerCharOf(m) : null;
        // ⚠️ 旁白没有说话人（v0.4.1.6）：原来回落到【群头像】——
        //    群头像要是某个角色的脸，所有旁白看起来都像"她在说"。
        //    旁白给一个中性图标，也不挂 av-her（挂了点它会去开"说话人"的编辑页）。
        if (isGroup(curChar) && !spk && m.narration === true) return '<span class="av">🎬</span>';
        return avatarHtml(spk || curChar, 'av av-her');
      })();
  // 群里的旁白（v0.4.1.6）：不占气泡位、不带头像，做成居中的细线小字。
  // 起因（用户实测原话）：「旁白那个我感觉有些累赘了？感觉效果不大而且会卡角色的输出框导致看着怪」——
  // 它原来和角色气泡是同一套版式（头像 + 气泡），只是边框虚线，看着就像"一个没说话的人的空框"。
  if (!isMe && isGroup(curChar) && m.narration === true) {
    const st0 = fmtStory(m.storyAfter || m.story);   // 和普通气泡一致：显示这一轮结束的时间
    // ⚠️ 类名里必须留着 ai（v0.4.1.6 自查）：别处（样式、e2e 的 DOM 断言）
    //    都按 .msg.ai 找"她说的话"，去掉它旁白就整条"消失"了。
    return '<div class="msg ai narr" data-id="' + esc(m.id) + '"><div class="bub narr-line">'
      // 旁白也要过显示侧正则（0.5.3.4 复查）：正文走 stRe，旁白原来不走，
      // 于是同一段文字在旁白里不会被用户设的显示正则改。
      + renderBody(stRe(m.content || '', 'display', depth)) + (st0 ? '<div class="t">' + st0 + '</div>' : '') + '</div></div>';
  }
  let inner = '';
  // 群聊：气泡顶上标出这是谁说的（单聊不显示，看着更干净）
  const spkName = isGroup(curChar) ? speakerCharOf(m) : null;
  if (spkName) inner += '<div class="who">' + esc(spkName.name || '') + '</div>';
  if (m.images && m.images.length) {
    inner += m.images.map((i, idx) => {
      const note = (m.imageNotes && m.imageNotes[idx]) || '';
      return `<img class="pic" src="${esc(i)}" alt="">` + (note ? `<div class="pic-note">说明：${esc(note)}</div>` : '');
    }).join('');
  }
  // 显示侧正则（v0.4.0）：只改这一份副本，m.content 本身一个字不动。
  // 用 m.content 而非 inner —— 图片和搜索标记不该被正则碰到。
  if (m.content) inner += renderBody(stRe(m.content, 'display', depth));
  // 「她没说出口的」（0.5.3.6 Psyche v1）：这一轮判断里那几句她决定不说的话。
  //
  // 为什么折起来、默认不展开：它不是聊天内容，是她没说出来的东西。
  // 摊开摆在消息里就等于替她说了一半 —— 那正好抵消了这一层要的效果。
  // 但也不能完全不让人看：这是唯一能验证「她真的在忍住什么」的地方。
  // ⚠️ 只在【这一轮第一条】消息上有（落库时挂在 i===0），所以一条回复只出现一次。
  // ⚠️ 取的是【当前那一版】的 inj（v0.5.6.1）：切版本时这个折叠必须跟着变。
  // 原来读 m.inj（消息级），两个版本并排看到的是同一份「她没说出口」——
  // 那正是用户报的「两个版本的折叠内容一样」。
  const _mInj = isMe ? null : turnInjOf(m);
  const WW = (_mInj && _mInj.psy && Array.isArray(_mInj.psy.wd)) ? _mInj.psy.wd : null;
  if (WW && WW.length) {
    inner += '<details class="ww"><summary>' + esc(tt('角色没说出口')) + ' · ' + WW.length + '</summary>'
      + WW.map(x => '<div class="ww-row">' + esc(x) + '</div>').join('')
      + '</details>';
  }
  // 版本切换（v0.4.0）：有两个以上版本时，气泡下面出现 ‹ 2/3 ›
  // 走 variantsOf 而不是直接数 m.variants：它会把「几版正文一模一样」归一成一版。
  const vsN = variantsOf(m).length;
  if (vsN > 1) {
    const vi = Math.max(0, Math.min(vsN - 1, Number(m.vIdx) || 0));
    inner += '<div class="swipe">'
      + '<button data-sw="-1" title="上一版">‹</button>'
      + '<span>' + (vi + 1) + ' / ' + vsN + '</span>'
      + '<button data-sw="1" title="下一版">›</button>'
      + '</div>';
  }
  // 自动重写过（0.5.9.21）：重写是静默替换用户刚读到的东西 —— 必须让人知道，
  // 而且要说清变长了还是变短了（他抱怨的正是「重写还变短了」）。
  if (m && m.rw && typeof m.rw === 'object') {
    const from = Number(m.rw.from) || 0;
    const to = Number(m.rw.to) || 0;
    const diff = to - from;
    inner += '<div class="rw-badge" title="' + esc(String(m.rw.why || '')) + '">'
      + tt('重写过') + ' · ' + from + ' → ' + to + ' '
      + (diff < 0 ? '（少了 ' + Math.abs(diff) + ' 字）' : (diff > 0 ? '（多了 ' + diff + ' 字）' : '（字数没变）'))
      + '</div>';
  }
  // token 角标：总开关关掉时整条不渲染（历史记录里的 usage 仍然留着，随时能开回来）
  // ⚠️ usage 有两个来源：导入的备份、以及【模型接口原样返回的】那个对象（api.js 直接透传）。
  //    所以这几个数字必须当成外来数据 —— 先 Number() 化再拼进 HTML（v1.21.52）。
  // 默认不显示（0.5.3.5）：只有【显式打开】才画那行角标。老设置里没这个键的按关算。
    const u = S.showUsage === true ? m.usage : null;
  const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
  const tok = u
    ? `<span class="tk" title="输入 ${num(u.prompt_tokens)} / 输出 ${num(u.completion_tokens)}">`
      + `↑${num(u.prompt_tokens)} ↓${num(u.completion_tokens)}`
      + (u.prompt_cache_hit_tokens ? ` <i>缓存 ${num(u.prompt_cache_hit_tokens)}</i>` : '')
      + `</span>`
    : '';
  // 这一轮剧情时间往前走了多少（0.5.9.8）。没推进过（老消息 / 关着 / 判成 0）就整块不渲染。
  const dtChip = clockFlowChip(m.dt);
  // 右下角显示【剧情时间】。老消息没有 story 字段 → 整块不显示
  // （用户明确要的：看不到时间比看到"真实时间"更不误导）
  // 气泡显示【这一轮结束时】的时间：推进过就有 storyAfter，老消息退回 story。
  // ⚠️ 回退那几个分支仍然只认 story（开始时）—— 两个字段各有各的语义，别混。
  const st = fmtStory(m.storyAfter || m.story);
  const time = st ? `<span class="story-time">${st}</span>` : '';
  // 复读角标（v0.5.5）：这一条跟前面某条的重合率超过阈值时才有。
  // 只说事实（跟第几条像、重合多少），不评价 —— 有时候她就是在重复一句口头禅，那没错。
  const repChip = (m.rep && Number(m.rep) >= REPEAT_WARN)
    ? '<span class="rep-chip" title="' + esc('跟前面某一条的重合率 ' + Math.round(Number(m.rep) * 100) + '%，点这条消息可以重抽') + '">⚠ ' + tt('复读') + '</span>'
    : '';
  // 语义复读角标（0.5.3.6，本地向量）：字面不重合、意思撞了的那一种。
  // 和上面那个分开画（★ 标记）：一个是「字数撞了」，一个是「意思撞了」，
  // 两者的触发条件几乎不重叠，同时成立时只显示信息量更大的那个。
  const repVecChip = (!repChip && m.repVec && Number(m.repVec) >= REPEAT_VEC_WARN)
    ? '<span class="rep-chip" title="' + esc('和前面某一条说的是同一件事（相似度 ' + Math.round(Number(m.repVec) * 100) + '%，点这条消息可以重抽）') + '">★ ' + tt('重复') + '</span>'
    : '';
  // 旁白（v0.4.1 小说式一幕）：没有说话人，样式上也和"谁说的"区分开 ——
  // 不然一段环境描写会看起来像某个人在说话。
  const narr = m.narration === true && !isMe;
  // 附加功能（v0.4.4）：打过标签的消息，时间行里显示成小 chip；
  // 最左边一个「附加内容」按钮点开能看到里面写了什么（没打标签的整块不出现）。
  const tags = tagsOf(m);
  const tagChips = tags.map(t => {
    const c = cmdCfg(t.k);
    const name = c ? (c.ico + ' ' + tt(c.label)) : t.k;
    return '<span class="tag-chip" title="' + esc(name + (t.arg ? '：' + t.arg : '')) + '">' + esc(name) + '</span>';
  }).join('') + (m.hard
    // 绝对指令下写出来的那一条（0.5.3.7）：单独一颗，不进 tags（见落库处注释）。
    ? '<span class="tag-chip hard-chip" title="' + esc(tt('这一条是在你挂的绝对指令下写的')) + '">⚡ ' + esc(tt('绝对指令')) + '</span>'
    : '');
  // 用户反馈（2026-10-16）：四个字太占地方，时间行又是「左按钮 / 右时间」的定格布局，
  // 中间那排 tag chip 一多就被挤。按钮缩成一个「附」，全称挪进 title —— 少占宽度但不丢可发现性。
  const moreBtn = tags.length
    ? '<button class="more-btn" data-more="1" title="' + esc(tt('附加内容')) + '" aria-label="' + esc(tt('附加内容')) + '">' + tt('附') + '</button>'
    : '';
  return `<div class="msg ${isMe ? 'me' : 'ai'}${narr ? ' narr' : ''}" data-id="${esc(m.id)}">${av}<div class="bub">${inner}<div class="t${moreBtn ? ' has-more' : ''}">${moreBtn}${tagChips}${repChip}${repVecChip}${time}${dtChip}${tok}</div></div></div>`;
}

let _archOpen = false;   // 归档区的展开状态（重绘后要保住）
// 阅读模式（v0.5.1.5）：把气泡摊成小说段落。不落库 —— 它是"现在怎么看"，
// 不是"这段对话是什么"，关掉 App 就该回到普通视图。
let _reading = false;

// ==== 首屏分页（0.5.4 流畅度）====
//
// 起因：对话攒到几千条之后，进角色是一次【全量重绘】—— 几千段 HTML 拼成一个大字符串，
// 一次性塞进 innerHTML，再给每个 .msg 挂 4 个事件监听器。备份里最长的一个角色 3798 条，
// 实测进角色要 1.4 秒（真机比这个还慢，因为 WebView 的布局比桌面 Chrome 贵）。
// 用户的感觉是「点进去卡一下」，而且切角色回来、删一条、改个设置都要再卡一次。
//
// 做法：默认只画最近的 MSG_PAGE 条，更早的那一截在上面留一个「更早的 N 条（点开）」。
// 点开就把窗口往前推一页，并且【保持视线不动】（新内容插在上面，滚动位置要补回来）。
//
// ⚠️ 只影响【画多少】，不影响 [库里有什么]：上下文、记忆、分支、导出全都不看这个窗口。
// ⚠️ 展开量按角色记，切走再回来要重新从一页开始 —— 否则那个角色永远是重的。
const MSG_PAGE = 300;
const _shownMore = new Map();   // charId → 额外展开的条数
let _keepScroll = false;        // 这一次重绘结束【不要】滚到底（展开更早时用）

// ==== 自动串联的刹车（v0.5.1.7 修，外部评审 §二-3）====
//
// 群聊「自动续一幕」和长篇「自动串联」都是"这一轮生成完，再排一次请求"，
// 中间隔 1.2 / 2.5 秒。以前那个 setTimeout 的 id 从来没存下来过 —— 排上就取消不了。
// 于是它在 2.5 秒后照常开火：你在这 2.5 秒里进阅读模式、拉开抽屉、想先看一眼再决定，
// 全都不算数，下一段照发、token 照扣。7000 字的一场戏要分 5 段写，
// 不可能每一段都靠"赶紧在输入框里打个字"来刹车 —— 而那是当时唯一的刹车。
//
// ⚠️ 这里不用 AbortController：那一刻根本没有在途请求，要取消的是【还没发出去】的那一次。
//    在途请求由 btn-stop 的 abortCtl 管，两条路各管各的，别混成一处。
let _chainTimer = 0;
let _chainStopped = false;   // 这条串联链被显式叫停：下一次他主动开口才解除

// 上一次真正【发出去】的那轮挂了哪些附加功能（0.5.7.2）。
// 为什么必须单独记一份：pendingCmds 在落库那段会被清空（"发出去就清空"），
// 而自动连写的第 2 段起走的是 cont 分支，那时读到的 pendingCmds 已经是空数组 ——
// 于是 🧭 剧情方向只有第一段生效，后面几段像完全没收到（用户 2026-11 报的）。
// ⚠️ 不存 search / direct，理由见赋值处。
let _lastSentCmds = [];
let _lastSentCmdsChar = '';

/**
 * 掐掉已经排在队里的下一段。
 * @param {string} [why] 真拦下了一段才用这句话提示；队里没东西就什么都不说
 * @returns {boolean} 是否真的拦下了一段
 */
function cancelChain(why) {
  _chainStopped = true;
  if (!_chainTimer) return false;
  clearTimeout(_chainTimer);
  _chainTimer = 0;
  if (why) toast(why, 3200);
  return true;
}

/** 把下一段排上，并且记住它的 id（以前就是漏了这一步） */
function scheduleChain(ms, run) {
  if (_chainTimer) clearTimeout(_chainTimer);
  _chainTimer = setTimeout(() => { _chainTimer = 0; run(); }, ms);
}

/** 给刚追加的那条消息打上出场动画标记（全量重绘时不打） */
function markFresh(el) {
  if (!el) return;
  el.classList.add('fresh');
  // ⚠️ 动画播完必须摘掉（0.5.9.17，用户报的「输出时跟着往下滚，头像会向下弹一下还闪」）。
  //
  // 起因：.fresh 带着 animation-fill-mode: both，所以这条消息会【一直】挂着
  //   msgIn 那段动画（from 是 translateY(22px) scale(.94)）。正常情况动画早播完了、
  //   看不出什么；但安卓 WebView 在滚动导致合成层重建时会把动画从头再播一遍 ——
  //   表现就是滚动过程中整条消息连着头像往下弹一下再淡入。用户看到的
  //   「Q 弹一半还闪」就是这个。
  //
  // ⚠️ 不能只靠 animationend：prefers-reduced-motion 下动画是 none，它永远不触发，
  //    class 就会一直留着（那种设置下虽然不会重播，但别留脏状态）。
  //    所以再挂一个兜底定时器，600ms 比 .28s 的动画长得多。两个都幂等。
  el.addEventListener('animationend', () => el.classList.remove('fresh'), { once: true });
  setTimeout(() => el.classList.remove('fresh'), 600);
}

// ⚠️ v1.21.39 修（复审第二轮 #3）：生成中【不许】做纯视觉重绘。
//
// 起因：renderMessages() 开头是无条件 `box.innerHTML = ''`，没有 busy 守卫。
// 用户在生成期间点设置页的开关（显示正在输入 / 历史时间标记 / 字号等），
// 就会把正在打字的气泡整个清掉 —— 表现是气泡突然消失，回复最后一次性蹦出来。
// 失败时占位气泡 id 已经为 null，连「重试一次」按钮都不会出现。
//
// 为什么不直接在 renderMessages() 里判 busy：它有 22 个调用点，其中
// 「发送失败回滚删消息」(3516)、切角色(1265/1278)、归档后刷新(5923) 等
// 【必须】重绘，一刀切会把它们一起拦掉。所以只包住纯视觉的那几个。
/**
 * 阅读模式开关（v0.5.1.5）。
 *
 * 它只改【怎么看】，不改任何数据：不落库、不动消息、不影响提示词。
 * 所以这里的实现刻意只有两步 —— 给消息区换个 class、把顶部三条操作条收起来。
 * 分章标题在 renderMessages 里按 story.day 插，重绘一次就到位。
 *
 * @param {boolean} on
 */
async function setReading(on) {
  _reading = !!on;
  const box = $('messages');
  if (box) box.classList.toggle('reading', _reading);
  const bar = $('read-bar');
  if (bar) bar.classList.toggle('hidden', !_reading);
  // 时间 / 场景 / 剧情三条是"操作"，阅读的时候它们既碍眼又没用
  const row = document.querySelector('#view-chat .bar-row');
  if (row) row.classList.toggle('hidden', _reading);
  // ⚠️ 外壳也要收（v0.5.1.6 修，外部评审 §四）。
  //
  // 上一版只收了下发那三条操作条，顶栏（返回、角色名、⚙）、API 横幅、输入栏、
  // 群聊名单全留着 —— 屏幕最下面就摆着一个输入框，等于每读一段都在提醒
  // "你还在跟人聊天"。阅读模式的意义是退到外面看她已经说过的话，那就该只剩正文。
  //
  // 走一个 class 而不是逐个 toggle('hidden')，是因为隐藏谁属于【排版】，
  // 交给 CSS 一处说了算；JS 这层只负责"现在是阅读模式"这一个布尔。
  const shell = $('view-chat');
  if (shell) shell.classList.toggle('reading-shell', _reading);
  // 进阅读模式 = 他要把已经写出来的读完再决定下一步（v0.5.1.7）。
  // 这时候还在自动往下写，等于他一边读、纸一边往后翻页。
  if (_reading) cancelChain('进阅读模式了，自动续写停在上一段');
  await renderMessages();
}

function renderMessagesIfIdle() {
  if (busy) return;   // 生成中：等这轮结束自然会重绘
  return renderMessages();
}

async function renderMessages(preloaded) {
  // 「展开更早」那一次不要滚到底（见 load-earlier 的 onclick）：在【开头】就把标记消费掉，
  // 中途任何一条 return 都不会把它留到下一次重绘去。
  const keepScroll = _keepScroll;
  _keepScroll = false;
  if (!curCharId) { await showEmptyChat(); return; }
  const box = $('messages');
  // ⚠️ 每次重绘前先补一次 parentId（v0.5.1.3 修）。
  //
  // 起因（e2e-menu 崩在「渲染消息数=1」）：老消息没有 parentId，活动路径只能回溯到
  // 叶子自己 —— 4 条库里只画 1 条。原来只在 selectChar 里串链，可是 reload 恢复、
  // 导入、测试直接写库这些路径都不经过 selectChar，屏幕上就只剩最后一条。
  // seedParents 自己有 brSeeded 标记，跑第二次是空转，放这里没有代价。
  // ⚠️ 全表只读【一遍】（0.5.4 流畅度）：以前这里是 seedParents 读一遍、curMsgs 读一遍、
  //    archived 再读一遍 —— 几千条消息时白花一百多毫秒，而每次重绘都要跑。
  //    preloaded 是 selectChar 已经读过的那一份（它自己也要用），没有就现读。
  const rawAll = Array.isArray(preloaded) ? preloaded : await msgs.list(curCharId, 0, true);
  try { await seedParents(curCharId, rawAll); } catch {}
  // 分支（v0.5.1.2）：只画【活动那一条线】。别的分支还在库里（备份照存），
  // 但屏幕上同一时刻只能有一条路，否则一段对话会同时出现两个版本的后续。
  const list = await activePath(curCharId, rawAll.filter(m => !m.archived));
  box.innerHTML = '';

  // 开场白只自动补一次。以前只要列表为空就补，导致删掉开场白后下一次
  // 重绘它又蹦回来——删不掉。
  const greeted = await kv.get('greeted:' + curCharId, false);

  // 先看有没有归档的：有的话即使当前列表为空，也说明这段关系早就开始了，
  // 不该再显示「在等你先开口」。
  const archEarly = rawAll.filter(m => m && m.archived);

  if (!list.length && !archEarly.length) {
    const nm = esc(curChar?.name || '她');
    const fresh = !!curChar?.greeting && !greeted;
    // ⚠️ 这两句是拼出来的（带角色名），查表查不到 —— 直接在拼的时候按当前语言选（v0.4.2）
    const en = getActiveLang() === 'en';
    const tip = fresh
      ? (en ? `Your chat with “${nm}” has begun` : `和「${nm}」的对话开始了`)
      : (en ? `${nm} is waiting for you to speak first` : `「${nm}」在等你先开口`);
    box.insertAdjacentHTML('beforeend', `<div class="sys-line">${tip}</div>`);

    if (fresh) {
      // ⚠️ 开场白也要有钟点（2026-09-28 修）。
      //
      // 起因（用户实测）："人物刚开始创立的开场白是没有详细日期的，哪怕我设置里
      // 开关都一样"—— 开了「精确时间」，开场白却只显示「第 1 天 上午」。
      //
      // 根因在 loadClock：新建角色的 clockState 里 hour 是 null（只有 day/phase/
      // season/weather 有默认值），而 storyStamp() 遇到非数字就存 null，
      // fmtStory() 再因为 typeof hour !== 'number' 把时分整段省掉。
      // 之后发了消息才会有钟点，只有开场白这一条永远是秃的。
      //
      // 修法：落库前补一个当前时段的起始钟点。只在开了精确时间时补 ——
      // 关着的话本来就不显示时分，补了也是白存（而且会让老数据的 story 结构变化）。
      const now = { ...clockState };
      if (S.clockDetail && typeof now.hour !== 'number') {
        // ⚠️ 这里【不能】用 rangeOf：它是后面的 const，执行到这儿时还在暂时性死区里
        // （ReferenceError）。直接读 DEFAULTS 是安全的 —— rangeOf 本身也只是拿
        // S.clockRanges 兜底到它。
        const rg = (S.clockRanges && S.clockRanges[now.phase]) || DEFAULTS.clockRanges[now.phase] || [9, 11];
        const a = rg[0];
        now.hour = a;
        now.minute = 0;
        // 同步回状态：顶部时间条也要显示同一时刻，不能消息里是 09:00、条上还是"上午"
        clockState = { ...clockState, hour: a, minute: 0 };
        // 落库失败不该挡住开场白本身，静默即可（下次进来自会重试）
        saveClock().catch(() => {});
      }
      const g = { id: uid(), charId: curCharId, role: 'assistant', content: curChar.greeting, ...sceneSnap(curChar), story: storyStamp(now), ts: Date.now() };
      // ⚠️ 群的开场白是【场面】（建群时自动生成的是「（甲、乙都在。）」这种），
      //    要标成旁白（v0.4.1.6）。不标的后果：喂给记忆/归档模型时 memLabel 找不到
      //    说话人 → 回落到【群名】，正文里就出现「周末茶会：三个人都在。」——
      //    正是 v0.4.1 修过的那个"三个成员全被标成同一个名字"的静默污染，
      //    只是开场白这条路当时没走到（要等这条消息真的落进总结窗口才会现形）。
      //    单聊不用标：开场白就是她说的第一句，memLabel 回落到的正是她自己的名字。
      if (isGroup(curChar)) g.narration = true;
      await msgs.add(g);
      await kv.set('greeted:' + curCharId, true);
      box.insertAdjacentHTML('beforeend', msgHtml(g));
      attachMsgActions();
    }
    scrollBottom();
    return;
  }

  // 已经有对话了，说明开场白那一关早过了 —— 补上标记，
  // 这样老数据升级上来、以后把消息删光，也不会把开场白捡回来。
  if (!greeted) await kv.set('greeted:' + curCharId, true);

  // 归档区：默认收起，点开才把原文放出来（原文一直在库里，没删）
  const arch = archEarly;
  let archHtml = '';
  if (arch.length) {
    // 展开状态存在外面：不然删一条消息触发重绘，看得好好的归档区会自己收回去
    // ⚠️ 收起时【不拼正文】（0.5.4 流畅度）：归档可能有几千条，而这些内容屏幕上看不见 ——
    //    以前每次重绘都白拼一遍。点开那一刻才拼（见下面 arch-toggle 的 onclick）。
    archHtml = '<div class="arch-bar" id="arch-bar">'
      + '<button class="arch-toggle" id="arch-toggle">' + (_archOpen ? '收起已归档的对话' : '更早的 ' + arch.length + ' 条已归档（点开查看）') + '</button>'
      + '<div class="arch-list' + (_archOpen ? '' : ' hidden') + '" id="arch-list">'
      + (_archOpen ? arch.map((m, i) => msgHtml(m, list.length + (arch.length - 1 - i))).join('') : '')
      + '</div></div>';
  }

  // 深度从最新那条倒着数：最后一条 depth 0，倒数第二条 1……（酒馆的 minDepth/maxDepth 就按这个）
  //
  // 阅读模式的「章」（v0.5.1.5）：按【剧情第几天】切。
  // 为什么不另造一套 chapterId：story.day 每条消息本来就带着，换天又是对话最自然的分界；
  // 再存一层章表只会多一份要跟消息同步、能不同步的状态。
  // 没有 story 的老消息不切章 —— 硬塞一个「第 1 天」会让历史读起来像伪造的。
  let body = '';
  let lastDay = null;
  const chapEn = getActiveLang() === 'en';
  // 只画最近这一页（见 MSG_PAGE 那段的注释）。更早的给一个「点开」。
  const from = Math.max(0, list.length - (MSG_PAGE + (_shownMore.get(curCharId) || 0)));
  if (from > 0) {
    body += '<button class="load-earlier" id="load-earlier">'
      + (chapEn ? 'Earlier ' + from + ' messages' : '更早的 ' + from + ' 条（点开）') + '</button>';
  }
  for (let i = from; i < list.length; i++) {
    const m = list[i];
    const d = (m && m.story && typeof m.story.day === 'number' && m.story.day > 0) ? m.story.day : null;
    if (_reading && d !== null && d !== lastDay) {
      body += '<div class="chap"><span>' + (chapEn ? 'Day ' + d : '第 ' + d + ' 天') + '</span></div>';
    }
    if (d !== null) lastDay = d;
    body += msgHtml(m, list.length - 1 - i);
  }
  box.innerHTML = archHtml + body;
  const tg = $('arch-toggle');
  if (tg) tg.onclick = () => {
    _archOpen = !_archOpen;
    const listEl = $('arch-list');
    // 收起时没拼正文（省重绘开销），点开的这一刻才补上。
    // 判定用 innerHTML 空不空，而不是 "_archOpen 刚变成 true" —— 展开状态下重绘过的话
    // 正文已经在了，再拼一遍就是两份。
    if (_archOpen && listEl && !listEl.innerHTML.trim()) {
      listEl.innerHTML = arch.map((m, i) => msgHtml(m, list.length + (arch.length - 1 - i))).join('');
      attachMsgActions();   // 新加的这些也要能长按
    }
    if (listEl) listEl.classList.toggle('hidden', !_archOpen);
    tg.textContent = _archOpen ? '收起已归档的对话' : '更早的 ' + arch.length + ' 条已归档（点开查看）';
  };
  // 「更早的 N 条（点开）」：往前推一页，然后【保持视线不动】——
  // 新内容插在上面，滚动位置不补回来就会整个人被弹到底部，等于白点。
  const le = $('load-earlier');
  if (le) le.onclick = async () => {
    // ⚠️ 生成中不许翻页（0.5.4）：翻页走的是整块重绘（box.innerHTML = ''），
    //    会把正在流式打字的占位气泡清成一个游离节点 —— 那半句就再也不上屏了，
    //    直到这一轮结束的最终重绘才突然整段出现。和「生成中不换字号」是同一条道理。
    if (busy) { toast('她还在打字，等这条说完再往上翻'); return; }
    const box2 = $('messages');
    const beforeH = box2 ? box2.scrollHeight : 0;
    const beforeT = box2 ? box2.scrollTop : 0;
    _shownMore.set(curCharId, (_shownMore.get(curCharId) || 0) + MSG_PAGE);
    _keepScroll = true;
    await renderMessages();
    const box3 = $('messages');
    if (box3) box3.scrollTop = beforeT + (box3.scrollHeight - beforeH);
  };
  attachMsgActions();
  if (!keepScroll) scrollBottom();
  // 分支提示条（v0.5.3.1）：重绘完再看一眼有没有岔路口。不是 await 也行，
  // 但这一行之后紧跟的就是用户操作，await 让「画完 = 提示条也对了」。
  try { await refreshBranchBar(); } catch { /* 提示条坏了不该把聊天画不出来 */ }
}

// ===== 长按消息：复制 / 删除 / 重新生成 =====
// 一次长按会同时走两条路径：touchstart 的 550ms 定时器，以及 Android WebView 长按派发的
// contextmenu。showMsgMenu 里有 await，两次调用会各建一个菜单；而 .msg-menu 是 fixed 定位，
// 多个菜单完全重叠，点「删除」只关掉最上面那个，看上去就是「点了不消失」。
// 对策：单例 + 请求序号，让并发调用只保留最后一次；任何关闭动作都把残留清干净。
let _pressTimer = null;
// 长按起点（0.5.7.2）：touchmove 只有【真的在滚动】时才该取消长按。
// 原来是无条件 clearTimeout —— 手指压在屏幕上抖一两个像素就把定时器清了，
// 而 WebView 自己的长按选字照常生效，结果就是"文字选上了、菜单没出来"。
let _pressStart = null;
let _msgMenu = null;    // 当前唯一菜单

let _menuSeq = 0;       // 关闭或新开时 +1，用来作废还在 await 中的旧请求

/**
 * 关掉菜单，并作废所有在途的 showMsgMenu 请求。
 * animate=false：立刻移除。马上要开新菜单时必须用它——
 * 否则旧菜单还在播退场、新菜单已经在同一位置弹入，两个叠在一起会很乱。
 */
function closeMsgMenu(animate = true) {
  _menuSeq++;
  const kill = (el) => {
    if (!animate) { el.remove(); return; }
    if (el.classList.contains('closing')) return;   // 已经在退场了，别重复计时
    el.classList.add('closing');
    setTimeout(() => el.remove(), 150);
  };
  if (_msgMenu) {
    if (_msgMenu._onOutside) document.removeEventListener('pointerdown', _msgMenu._onOutside, true);
    kill(_msgMenu);
    _msgMenu = null;
  }
  // 兜底：任何原因留下的残留菜单一并清掉
  document.querySelectorAll('.msg-menu').forEach(kill);
}

function attachMsgActions() {
  const box = $('messages');
  box.querySelectorAll('.msg').forEach(el => {
    if (el.dataset.bound) return;
    el.dataset.bound = '1';
    el.addEventListener('touchstart', (e) => {
      clearTimeout(_pressTimer);   // 前一根手指还没松开就按了另一条，别把定时器丢掉
      const t = e.touches && e.touches[0];
      _pressStart = t ? { x: t.clientX, y: t.clientY } : null;
      _pressTimer = setTimeout(() => showMsgMenu(el), 550);
    }, { passive: true });
    el.addEventListener('touchend', () => { _pressStart = null; clearTimeout(_pressTimer); });
    // 位移超过 10px（100 平方）才算滑动（0.5.7.2）。原来的无条件取消把
    // 手指的轻微抖动也当成滑动，长按经常"按得住、弹不出"。
    el.addEventListener('touchmove', (e) => {
      const t = e.touches && e.touches[0];
      if (!t || !_pressStart) return;
      const dx = t.clientX - _pressStart.x, dy = t.clientY - _pressStart.y;
      if (dx * dx + dy * dy > 100) { clearTimeout(_pressTimer); _pressStart = null; }
    });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); showMsgMenu(el); });
  });
  // 版本切换（v0.4.0）：气泡里那两个 ‹ ›
  // ⚠️ 要 stopPropagation —— 不拦的话点它会冒泡到 .msg 上，长按菜单/编辑页跟着一起触发
  box.querySelectorAll('.msg [data-sw]').forEach(b => {
    if (b.dataset.swBound) return;
    b.dataset.swBound = '1';
    b.onclick = async (ev) => {
      ev.stopPropagation();
      const el = b.closest('.msg');
      const id = el && el.dataset.id;
      if (!id) return;
      const all = await msgs.list(curCharId, 0, true);
      const m = all.find(x => x.id === id);
      if (!m) return;
      const cur = Math.max(0, Math.min(variantsOf(m).length - 1, Number(m.vIdx) || 0));
      await setVariant(m, cur + Number(b.dataset.sw));
    };
    // 审计 F16：同类隐患，一起挡住（理由同下面的 more-btn）
    b.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
  });

  // 「附加内容」（v0.4.4）：点开看他那条消息挂了什么功能、里面写了什么。
  // 只有打了标签的消息才会有这个按钮，所以这里按元素找、不用先判断。
  box.querySelectorAll('.msg .more-btn').forEach(b => {
    if (b.dataset.moreBound) return;
    b.dataset.moreBound = '1';
    // ⚠️ 审计 F16：光挡 click 不够 —— 长按是挂在 .msg 的 touchstart 上的 550ms 定时器，
    //   不区分手指按在谁身上。按住这个按钮超过 550ms 会先弹长按菜单，松手时 click
    //   又弹「附加内容」，两个弹层同时出现在屏幕上。touchstart 也要拦住（同她的头像）。
    b.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    b.onclick = (ev) => {
      ev.stopPropagation();
      const el = b.closest('.msg');
      if (el && el.dataset.id) showTurnTags(el.dataset.id);
    };
  });

  // 长按她的头像 → 进她的编辑页（和点聊天栏上面那个头像等效）。
  //
  // 为什么单独处理：头像是 .msg 的子元素，不拦住的话长按会冒泡到消息上，
  // 弹出「复制/删除/重新生成」菜单，和「进编辑页」抢同一次手势。
  // 这里 stopPropagation 把冒泡切断，两个功能各管各的。
  //
  // 时长用 1200ms：比消息菜单的 550ms 长，避免误触——
  // 用户想长按消息时手指落在头像上，也不会误进设置页。
  let _avTimer = null;
  box.querySelectorAll('.av-her').forEach(av => {
    if (av.dataset.avbound) return;
    av.dataset.avbound = '1';
    const stop = (e) => e.stopPropagation();
    av.addEventListener('touchstart', (e) => {
      stop(e);
      clearTimeout(_avTimer);
      _avTimer = setTimeout(() => {
        _avTimer = null;
        if (navigator.vibrate) { try { navigator.vibrate(15); } catch {} }
        // ⚠️ 走 openEditFor（v0.4.0 复查，群聊诊断文档 缺陷 2）：
        //    原来这里直接 openCharEdit(curCharId) —— 群里长按头像就进了【普通角色编辑页】，
        //    而那页能改人设，群的人设每次载入都会被 composeGroupPersona 覆盖。
        //    用户得到的是"改了没用"，正是 CHANGELOG 里判定为"比不给入口更糟"的那类。
        //    顶栏那条路当时修了，气泡这条漏了 —— 同一个坑的第二个入口。
        openEditFor(curCharId);
      }, 1200);
    }, { passive: true });
    av.addEventListener('touchend', (e) => { stop(e); clearTimeout(_avTimer); });
    av.addEventListener('touchmove', (e) => { stop(e); clearTimeout(_avTimer); });
    av.addEventListener('touchcancel', () => clearTimeout(_avTimer));
    // 桌面端右键也认（方便在电脑上调试）
    av.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      openEditFor(curCharId);   // 同上：群里不能进普通编辑页
    });
  });
}

/**
 * 把菜单放到被长按的那条消息旁边。
 * 水平对齐消息中心（夹在视口内），垂直优先放消息下方，下方不够就翻到上方。
 * transform-origin 跟着翻转，让展开方向是从消息那一侧开始的。
 */
function placeMenu(menu, el) {
  const r = el.getBoundingClientRect();
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  // 上下留白要避开系统栏（状态栏 / 挖孔 / 手势条）。只用一个 8px 常量的话，
  // edge-to-edge 下长按靠顶的消息时，菜单会被推到状态栏里面，最上面那个
  // 按钮露不出来也点不准。inset 由 CSS 落成变量，这里读回来用。
  const cs = getComputedStyle(document.documentElement);
  const sat = parseFloat(cs.getPropertyValue('--sat')) || 0;
  const sab = parseFloat(cs.getPropertyValue('--sab')) || 0;
  const padX = 8, padT = 8 + sat, padB = 8 + sab;
  const vw = window.innerWidth, vh = window.innerHeight;

  let left = r.left + r.width / 2 - mw / 2;
  left = Math.max(padX, Math.min(left, vw - mw - padX));

  let below = true;
  let top = r.bottom + padT;
  if (top + mh > vh - padB) { top = r.top - mh - padT; below = false; }
  top = Math.max(padT, Math.min(top, vh - mh - padB));

  menu.style.left = Math.round(left) + 'px';
  menu.style.top = Math.round(top) + 'px';
  menu.style.transformOrigin = below ? '50% 0%' : '50% 100%';
}

// ================= 朗读（v1.21.56）=================
//
// 为什么用 Web Speech API 而不是 Capacitor 插件：
//   · Android WebView 是 Chrome 内核，window.speechSynthesis 直接可用
//   · 插件版要引原生依赖 + cap sync，而它的原生部分在 PC 上验证不了 —— 装上去等于盲发
// 代价：音色由【系统 TTS 引擎】决定（多数手机自带中文语音包），我们只能调语速音调。
// 所以每一处入口都要先问 ttsAvailable()，不可用就明说，不给一个点了没反应的按钮。
let _ttsOn = false;   // 当前是否正在朗读（给"停止"用）
let _ttsProbe = 0;    // 「真的叫一下」的探针定时器（见 speak()）

/** 这台设备有没有可用的朗读能力 */
//
// ⚠️ 「对象在」不等于「念得出来」。Android WebView 里 speechSynthesis 与
//    SpeechSynthesisUtterance 都可能存在，而 speak() 永远不发声也不报错
//    （Chromium 在 Android 上长期如此）—— 那就是一个点了没反应的哑按钮。
//    所以下面除了能力探测，还加了一次【真的叫一下】的验证（见 speak() 的 2.5 秒探针）：
//    叫不醒就把入口在本会话内收起来，并明说一句。
let _ttsDead = false;   // 本会话内已判定「引擎叫不醒」（不落盘：下次启动重试一次）

function ttsAvailable() {
  if (_ttsDead) return false;
  try {
    return typeof window !== 'undefined'
      && 'speechSynthesis' in window
      && typeof window.SpeechSynthesisUtterance === 'function';
  } catch { return false; }
}

/**
 * 把正文处理成"能念"的样子。
 * ⚠️ 0.5.8.6（引号格式）起：台词在引号里，所以【只念引号里的】。
 *    引号外的叙述（动作、神态、环境）那是给她演的画面，念出来是"轻轻笑了一下"，
 *    比不念还出戏；星号里的心里话更不该念（那是她没说出口的）。
 *    一个引号都没有时退回老逻辑（剥括号、剥星号、念剩下的）—— 见函数体内那段说明。
 */
// ⚠️ 这个文件里有两段源码会被 e2e/e2e-star.mjs 抠出去塞进 new Function 单独跑，
//    那个环境里没有 window / S / esc：
//      · 第一段从 INNER_RE 那个声明切到 toast 那个函数声明 —— 所以 INNER_RE 必须
//        排在 toast 之前，headStarAt 也必须落在这段里
//      · 第二段从这个函数切到下面「读一段字」那个注释之前 —— 切出来的是【完整函数体】，
//        所以函数体内加局部变量（const / let）没问题；不能用的是【模块级】常量：
//        那个环境里只有第一段（INNER_RE → toast）里的东西
//    ⚠️ 这段注释本身也别写那几个完整的锚点字符串：注释在上面的函数【之前】，
//       它出现一次就会把 indexOf 的起点挪过来，切出来是空的。
function ttsClean(text) {
  // 0.5.8.6（引号格式）：只有引号里的是【说出口的话】，朗读只念那些。
  //
  // ⚠️ 一个引号都没有时必须【退回下面那套老逻辑】。掉进这个分支的有两类：
  //    · 0.5.8.6 之前写下的老消息（她的历史里全是无引号的）
  //    · 模型这一条漏写了引号（决策 6 走宽松，宁可全念，也别静音）
  //    不退回等于整条静音 —— 用户点了朗读，屏幕上有字，耳朵里什么都没有。
  //
  // ⚠️ 这个函数被 e2e/e2e-star.mjs 用 new Function 抠出去单独跑（切到「读一段字」之前）。
  //    下面这几个都是【函数体内的】局部声明，随便加；不许引用函数体外的模块级常量
  //    （那个环境里只有 INNER_RE 到 toast 那个函数声明之间那一段）。
  // ⚠️ 抽引号之前必须先【把括号整段挖掉】：`（他低声说了句“走吧”）` 里那个「走吧」
  //    是动作描写的一部分，不是他说出口的台词 —— 念出来等于替她念旁白。
  //    下面那套老逻辑一直是「先剥括号、再处理星号」，顺序是考虑过的；
  //    新分支不能反过来（0.5.8.6 第一版就是这么错的，被指出来了）。
  const noParen = String(text || '').replace(/[（(][^）)]{0,300}[）)]/g, ' ');
  // ⚠️ 0.5.9.25（R47 项 6）：抽引号之前必须先把【星号段】整个剥掉。
  //    起因：*“他今天第三次看手机了。”* 是她的心里话，而下面抽引号会看见那对引号 ——
  //    实测（真源码抠出来跑）：输入那段 → 输出「他今天第三次看手机了。」，整句心声被念了出来。
  //    顺序 剥括号 → 剥星号 → 抽引号，两个顺序都不能反过来：括号里可能带引号（动作里的台词），
  //    星号里也可能带引号。
  //    ⚠️ 这里【内联】而不是调公共函数：e2e/e2e-star.mjs 用 new Function 把本函数抠出去跑，
  //      抠出来的环境里没有 import（见本函数上方那段说明）。
  const noStar = noParen.replace(/\*[^*]+\*/g, ' ');
  const spoken = [];
  const qre = /[“”]([^“”]{1,600})[“”]/g;
  let qm;
  while ((qm = qre.exec(noStar))) {
    const got = qm[1].replace(/[*_~`#>|]/g, '').trim();
    if (got) spoken.push(got);
  }
  // ⚠️ 0.5.9.25（R47 项 7）：判据从「有没有引号」换成「有没有括号」。
  //    括号派 94~100% 有括号、新格式派（黑谷山女 / 二岩猯藏）0%，两头都干净；
  //    用引号判会漏掉她们没写引号的那些条（黑谷山女 9%），那些条会被当成老格式整段念出来。
  //    hasParen 为真 → 老格式，走下面那套老逻辑（剥括号剥星号念剩下的）。
  const hasParen = /[（(]/.test(String(text || ''));
  let t = (!hasParen && spoken.length) ? spoken.join('\n') : String(text || '')
    .replace(/[（(][^）)]{0,300}[）)]/g, '')
    // 心里话【整段不念】（0.5.3.4）：那是她没说出口的，念出来等于替她说了。
    // 顺序要紧：先括号、再星号段、最后才扫散落的记号 —— 反过来星号会被先吃掉。
    // ⚠️ 先用【能跨行、不设字数上限】的宽松版剥一遍（0.5.3.4 复查）：
    //    INNER_RE 的 [^*\n]{1,300} 不跨行，跨行或超长的心里话剥不掉，
    //    剩下的 * 被下一行删掉 —— 那段心里话就变成正文被念出来了。
    // v0.5.4.5：块级孤立星号 / 漏写右星号 这两种形状也要整段剥掉。
    //    显示层修好之后它们会变成「看得见是心里话」—— 这里不跟着补，
    //    就成了「看不见却听得见」，比原来更怪。
    //    这两刀必须在【删散落记号】之前：记号先删了，内容就留下来被念出去了。
    // ⚠️ 跨行成对必须排在这两刀之前：`*我\n其实不想说*` 的开头会被「行首孤星」整行吃掉，
    //    剩下的半截配不上对，最后就变成「变成正文被念出来」（e2e-channel 第 14 段踩到）。
    // ⚠️ 这条对 `**加粗**` 的「正确」是巧合：它从第二颗星开始配成 `*加粗*`，
    //    留下的 `**` 再被下面的 [*_~`#>|] 清掉，于是不念。
    //    别给这里加 (?!\*) —— 加了就配不上，两颗星会漏下去被念出来。
    .replace(/\*[^*]+\*/g, '')
    .replace(/(^|\n)[ \t]*\*[ \t]*\n([\s\S]*?)\n[ \t]*\*[ \t]*(?=\n|$)/g, '$1')
    .replace(INNER_RE, '$1');
  // 漏写右星号那一行：整行都是心里话，一个字都不念。
  t = t.split('\n').map((ln, i, arr) => {
    const m = headStarAt(arr, i);
    return m ? ln.slice(0, m[0].length - 1) : ln;
  }).join('\n');
  return t
    .replace(/[*_~`#>|]/g, '')
    // 群聊「小说式一幕」认不出名字时整行原样留下（app.js:12073），
    // 朗读要把标记剥掉只念内容 —— 否则会听见「阿芙，今天怎么样」。
    // 只剥行首：那是 12073 唯一会留下标记的位置，正文里偶然的【】不动。
    .replace(/(^|\n)[ \t]*【[^】\n]{1,24}】[ \t]*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 读一段字；正在读的先停掉（不排队） */
function speak(text) {
  if (!ttsAvailable()) { toast('这台设备没有可用的朗读引擎', 3000); return; }
  const s = ttsClean(text);
  if (!s) return;
  try {
    window.speechSynthesis.cancel();
    const u = new window.SpeechSynthesisUtterance(s);
    u.lang = 'zh-CN';
    u.rate = 1;
    u.pitch = 1;
    u.onend = () => { _ttsOn = false; };
    u.onerror = (ev) => {   // 引擎中途报错也要复位，否则"停止"永远亮着
      _ttsOn = false;
      // 方向文档 P1：以前这里静默复位，用户看到的是「点了没反应」。
      // canceled / interrupted 是我们自己 cancel() 造成的，不算失败。
      const k = ev && ev.error;
      if (k && k !== 'canceled' && k !== 'interrupted') toast('朗读失败：' + k, 3600);
    };
    let started = false;
    u.onstart = () => { started = true; };
    _ttsOn = true;
    window.speechSynthesis.speak(u);
    // 真的叫一下：2.5 秒内 onstart 与 onerror 都没到，就当这台机器的引擎是哑的。
    clearTimeout(_ttsProbe);
    _ttsProbe = setTimeout(() => {
      if (started || !_ttsOn) return;
      _ttsDead = true;
      _ttsOn = false;
      try { window.speechSynthesis.cancel(); } catch { /* 停不掉也无所谓 */ }
      toast('这台手机的 WebView 叫不醒朗读引擎 —— 入口先收起来了，下次打开再试一次', 5200);
      // 长按菜单里有「朗读这条」，重绘一次它才会消失
      renderMessagesIfIdle().catch(() => {});
    }, 2500);
  } catch (e) {
    _ttsOn = false;
    console.warn('[朗读] 失败', e);
  }
}

/** 停止朗读 */
function stopSpeak() {
  try { if (ttsAvailable()) window.speechSynthesis.cancel(); } catch { /* 停不掉也无所谓 */ }
  _ttsOn = false;
}

/** 这个角色的备选开场白（卡里带来的 alternate_greetings） */
function altGreetingsOf(c) {
  return Array.isArray(c && c.alternateGreetings)
    ? c.alternateGreetings.map(String).map(s => s.trim()).filter(Boolean) : [];
}

/**
 * 换一个开场白（v0.4.2.1）。
 *
 * 起因：卡里的 alternate_greetings 原来在导入时被【直接扔掉】（toast 只写一句
 * "本软件没有这个概念"）。而它是"这张卡的一部分" —— 作者写了三种开场，
 * 用户只能看到第一种，而且还是不可逆的丢失。
 *
 * 做法和酒馆一样：就地把开场白那条消息的正文换成下一条，循环。
 * 只换那一条，不动聊天记录里的任何别的东西（聊过之后就没这个入口了，见调用处）。
 */
async function rotateGreeting(id) {
  // ⚠️ 列表里【必须带上原开场白本身】（v0.4.2.1 自查）：
  //    只放备选的话，卡里只有 1 条备选时换过去就再也回不来了（下一次算出的是它自己）。
  //    带上原开场白才是一个能转一圈的环。
  const list = [];
  for (const x of [String(curChar.greeting || '').trim()].concat(altGreetingsOf(curChar))) {
    if (x && !list.includes(x)) list.push(x);
  }
  if (list.length < 2) { toast('这个角色只有一条开场白，没得换'); return; }
  const allFull = await msgs.list(curCharId, 0, true);
  const cur = allFull.find(x => x.id === id);
  if (!cur) { toast('找不到这条开场白，先刷新一下再试', 4200); return; }
  const now = String(cur.content || '').trim();
  const idx = list.indexOf(now);
  const next = list[(idx + 1) % list.length];
  if (next === now) { toast('只有这一条备选开场白'); return; }
  const nextMsg = { ...cur, content: next };   // id 不变 = 覆盖那一条
  // 开场白换了，原来那几个「版本」记的是上一条开场白的几份写法，留着只会
  // 让人翻到旧内容（v0.5.7.1）。
  delete nextMsg.variants;
  delete nextMsg.vIdx;
  await msgs.add(nextMsg);
  await renderMessages();
  toast('换了一个开场白（' + (((idx + 1) % list.length) + 1) + '/' + list.length + '）');
}

async function showMsgMenu(el) {
  const id = el.dataset.id;
  if (!id) return;

  clearTimeout(_pressTimer); _pressTimer = null;   // 两条触发路径只走一次
  closeMsgMenu(false);                             // 先立刻清掉上一个，绝不让菜单堆叠
  const seq = _menuSeq;                            // 记住本次请求的序号

  // 分支（v0.5.1.2）：这四处「对最后一条/某一条动手」的操作只看活动那一条线，
  // 否则会在别的分支上找到同位置的消息，删/改到看不见的地方去。
  const all = await curMsgs(curCharId);
  if (seq !== _menuSeq) return;                    // 等待期间又有新请求 → 本次作废
  let m = all.find(x => x.id === id);
  let isArchived = false;
  if (!m) {
    // 可能是归档区里的消息。它们不在 all 里，但长按了总得有反应 ——
    // 尤其要让人能把「取消归档」找回来。
    const arch = await msgs.archived(curCharId);
    m = arch.find(x => x.id === id);
    if (!m) return;
    isArchived = true;
  }

  const isMe = m.role === 'user';
  const acts = [];
  // 当时的场景（v0.4.3）：这条消息发出时临时场景是什么。纯读操作，归档的消息也给 ——
  // 用户 m00744 第 6 点要的就是"事后能查这一段设的是什么"。
  if (m.scene) acts.push({ k: 'scene', t: '当时的场景' });
  // 这一轮注入了什么（v0.5.1.1）：只有新版本记下的消息才有 inj
  // v0.5.6.1：判据看【当前那一版】。老数据切到没有记录的那一版时入口仍然保留 ——
  // 点开说「这一版没有记录」，比让入口凭空消失好懂。
  if (!isMe && (turnInjOf(m) || m.inj)) acts.push({ k: 'inj', t: '这一轮用了什么' });
  // 她心里的账（0.5.7.2）：beliefs / secrets 从来【没进过】inj 快照 ——
  // 「这一轮用了什么」里根本看不到它们，而 psychePrompt 每轮都在喂这两段。
  // 于是「她认定了一件我没说过的事，之后每轮都绕着它走」就完全无解：
  // 用户连这条东西【存在】都看不见，更别提删掉。这一项是唯一的口子。
  if (!isMe) acts.push({ k: 'psyledger', t: '角色心里的账' });
  if (isArchived) {
    // 归档的消息【不给】编辑重发 / 从这里重聊：那两条的语义是「删掉这条之后的一切」，
    // 而归档不在当前时间线上，算下去会删错一大片。只给安全的两项。
    acts.push({ k: 'copy', t: '复制文字' });
    acts.push({ k: 'unarch', t: '取消归档' });
  } else {
    // ⚠️ 生成中不显示这四项（v1.21.41）。
    //
    // 它们点下去本来就会被下面 onclick 里的 busy 拦截、只弹一句
    // 「她还在打字，先按停止再操作」—— 给了入口却用不了。
    // 现在直接在菜单里就不给，判据与那段拦截【同源】（都是 busy）。
    //
    // ⚠️ 为什么不在 renderMessages 里一把拦掉：那是另一回事。这四个操作
    //    （编辑/删除/从这里重聊/重新生成）本身就要「先删消息再调 send()」，
    //    生成中做会把库里搞成"她自问自答"的孤立回复（见 onclick 里的注释）。
    //    而「取消归档」不在拦截列表里 —— 它不动时间线，生成中也该能用。
    const locked = busy;
    if (isMe && !locked) acts.push({ k: 'edit', t: '编辑重发' });   // 只有自己发的才能改
    acts.push({ k: 'copy', t: '复制文字' });
    // 朗读（v1.21.56）：只给她的消息 —— 念自己打的那句没有意义。
    // 引擎不可用（系统没装中文语音包）时干脆不给这一项，免得点了没反应。
    if (!isMe && ttsAvailable()) acts.push({ k: 'tts', t: '朗读这条' });
    // 用量（0.5.3.5，方向文档 P0-5）：气泡右下角那一行默认不显示了 ——
    // 它是给调参时看的，平时挂在每条消息上是干扰。但「这一条花了多少」仍然要问得到。
    if (m.usage && (Number(m.usage.prompt_tokens) || Number(m.usage.completion_tokens))) {
      acts.push({ k: 'usage', t: '这条的用量' });
    }
    // v0.5.3.1：从这一条起写小说。★ 放在 del 之前 —— 「写小说」比「删除」常用，
    // 而且删除是最后一个位置（老手感），不该被新项挤动。
    acts.push({ k: 'mknovel', t: '以这段写小说' });
    if (!locked) acts.push({ k: 'del', t: '删除这条' });
    const isLast = all[all.length - 1]?.id === m.id;
    // ⚠️ 首条 assistant 也要给 regen 入口（v1.21.27 修，复审 新1）。
    //
    // 起因：★6 把 regen 的开场白判据换成 isGreetingMsg（要求"是第一条"），
    // 但菜单原本只在 isLast 时给 regen —— 两个条件同时成立只有"列表只剩一条"，
    //
    // 上一版把它也放进了 rewind 的【非】条件，于是「可见首条 assistant 一律不给重聊」——
    // 而归档默认开着，长对话后可见首条通常就是一条普通 assistant，
    // 等于把「刷新开场白时间标签」这个特例扩大成了「首条不能重聊」。
    //
    // 更根本的错：这里用的是 msgs.list()（不含归档），
    // 而 isGreetingMsg 读的是含归档的全表 —— 两者不是一回事。
    // 上一轮刚学到的「判据不该依赖可见列表位置」，在菜单层原样重犯了。
    // 而且这个条件保护不了任何东西：regen 分支内部本来就有 isGreetingMsg 护卫。
    // ⚠️ 菜单与分支判据必须一致（v1.21.30 修，复审新3）。
    //
    // 上一版菜单给 "(isLast || isFirstAi)"，而 regen 分支只允许 lastId === id ——
    // 于是 [a0,u1,a1] 对 a0：菜单【给了 regen 入口】，点下去却被拦下并 toast
    // 「只能对最后一条重新生成」。不该给用不了的入口。
    //
    // 为什么直接删掉 isFirstAi 而不是放宽分支：
    //   · 分支放宽会重新引入新6 那个「删错消息、因果颠倒」的 bug
    //   · 而「开场白刷时间标签」那个需求不受影响 ——
    //     开场白要刷时间时列表里通常只有它一条（既是首条又是末条，isLast 成立）
    if (!isMe && isLast && !locked) acts.push({ k: 'regen', t: '重新生成' });
    // 备选开场白（v0.4.2.1）：只对【真正的开场白】给这一项。
    // 先用"是不是可见首条"做便宜的预筛，再去问 isGreetingMsg（它要读全表）——
    // 菜单每次打开都读一遍全表不划算，而这一项绝大多数时候根本不显示。
    if (!isMe && !locked && all[0] && all[0].id === m.id && altGreetingsOf(curChar).length) {
      const isG = await isGreetingMsg(id);
      if (isG) acts.push({ k: 'altgreet', t: '换一个开场白（' + altGreetingsOf(curChar).length + '）' });
    }
    // 换一个版本（v0.4.0）：不删旧的，再要一版并排存着。
    // 和「重新生成」的区别就是【旧的那版还在】—— 想对比、想切回去都行。
    // 开场白不给这一项（v0.5.7.1）：它来自卡片，点了只会得到一句拒绝。
    // 用「是不是可见首条」做便宜预筛，真正兜底在 regenAsVariant 里那一道。
    if (!isMe && isLast && !locked && !(all[0] && all[0].id === m.id)) acts.push({ k: 'variant', t: '换一个版本' });
    // 「从这段起重写」（v0.5.4.6）：只重写后半段，前面几段原样锁死。
    // 只有 1 段的消息【不给】这个入口 —— 没有"部分"可保留，那种情况该用「换一个版本」。
    if (!isMe && isLast && !locked && splitParas(m.content).length >= 2) {
      acts.push({ k: 'fromseg', t: '从这段起重写' });
    }
    // 搜聊天记录（v0.5.4.7）：从菜单进，省得先回列表页。进「更多…」那组。
    acts.push({ k: 'search', t: '在这段里搜' });
    // 回溯：丢掉这条之后的所有对话，从这里重新聊。记忆不删——她是记得的。
    if (!isMe && !isLast && !locked) acts.push({ k: 'rewind', t: '从这里重聊' });
    // 分支（v0.5.1.2）：这条还有别的走向（同一父消息下的兄弟）就给一个切换入口。
    // 没有它，非破坏的「从这里重聊」造出的旧版本就再也回不去了 ——
    // 一条永远够不着的分支等于还是删掉了，只是删得更隐蔽。
    if (!locked) {
      try {
        // ⚠️ 这里必须读【全量】（v0.5.1.7 修）：旧分支的兄弟经常落在归档里，
        // 只读未归档的话 siblings 一个都找不到，「切到另一个走向」直接哑掉 ——
        // 而归档恰恰是长对话里最先发生的事，等于分支功能在真实使用中最先失效。
        // 切过去之后 switchBranch 会把那条线的归档放回来，看得见。
        const sibs = siblings(await msgs.list(curCharId, 0, true), m);
        if (sibs.length) acts.push({ k: 'branch', t: '切到另一个走向（' + (sibs.length + 1) + ' 个）' });
      } catch { /* 读不出来就少一项，不影响其它操作 */ }
    }
  }

  // ⚠️ v0.5.7.4：一级只放「每次长按都要用」的和「同一位置的替代品」。
  //    起因：0.5.4.6 加完「从这段起重写」已经第 10 项、约 560px，
  //    而 .msg-menu 没有 max-height 也没有滚动 —— 小屏上会顶出屏幕。
  //    fromseg / del / mknovel / search / rewind 一律进「更多…」。
  //    edit 本来就在二级，这一版没动它的层级。
  // ⚠️ 一级的顺序【只由 PRIMARY_K 决定】，不从 acts 的 push 顺序推（v0.5.7.4）。
  //    旧写法靠 push 顺序碰巧对齐，改一处 push 就会静默错位。
  // ⚠️ branch 仍留一级：它有独立的可见前提（存在兄弟消息），不占常态位置，
  //    不受「一级只放常用项」的配额限制。0.5.3.1 的顶部提示条只解决了「知道有岔路」，
  //    「怎么切」还是要长按那条消息 —— 它进二级，那条提示条就成了死链。
  // altgreet 与 variant 互斥（开场白不会有 variant，普通消息不会有 altgreet），
  // 所以两套菜单的第 3 位永远只有一项，位置天然对齐。
  // edit 只在自己的消息上 push（见上面 isMe 那个分支），所以不需要 isMe 分支数组。
  // 顺序即显示顺序：我的消息 copy/edit；她的末条 copy/regen/variant；开场白 copy/regen/altgreet。
  const PRIMARY_K = ['copy', 'edit', 'regen', 'variant', 'altgreet', 'branch'];
  const primary = PRIMARY_K.map(k => acts.find(a => a.k === k)).filter(Boolean);
  const more = acts.filter(a => PRIMARY_K.indexOf(a.k) < 0);
  // 「删除这条」是老手感的最后一个位置（见 mknovel 那段的注释），
  // 但 more 里它后面还压着 search / rewind / branch —— 单独提到末尾。
  {
    const di = more.findIndex(a => a.k === 'del');
    if (di >= 0) more.push(more.splice(di, 1)[0]);
  }
  const mkBtn = (a) => `<button data-k="${a.k}">${tt(a.t)}</button>`;

  const menu = document.createElement('div');
  menu.className = 'msg-menu';
  menu.innerHTML = primary.map(mkBtn).join('')
    // v0.5.5：把二级项数写出来。四个字「更多…」看不出里面有 2 项还是 20 项 ——
    //    用户不会主动去翻一个不知道有多厚的抽屉。数字是现算的（more 是这次渲染
    //    刚 filter 出来的），branch 这种条件项进出，数字跟着变。
    + (more.length ? '<button data-more="1">' + tt('更多…') + '（' + more.length + '）</button>' : '')
    + '<button data-k="cancel" class="cancel">' + tt('取消') + '</button>';
  document.body.appendChild(menu);
  placeMenu(menu, el);
  _msgMenu = menu;

  // 点菜单以外的任何地方都关掉（「更多…」是原地替换，没有第二个面板要照顾）
  menu._onOutside = (ev) => { if (!menu.contains(ev.target)) closeMsgMenu(); };
  setTimeout(() => {
    if (_msgMenu === menu) document.addEventListener('pointerdown', menu._onOutside, true);
  }, 0);

  // 「更多…」= 【原地替换】，不是并排弹第二个面板（v0.5.4.7）。
  //
  // ⚠️ 为什么不能并排：.msg-menu 的 max-width 是 min(76vw,260px)，390px 屏上
  //    一级 260 + 二级 260 = 520 > 390 —— 物理上放不开，要么二级被裁、要么一级被压到
  //    170px 最小宽、四个字折行。360px 的老机型更窄。inset 那套只解决上下，横向没有余量。
  //    原地替换还有个白送的好处：还是同一个 .msg-menu，位置不用重算，e2e 的选择器也照样扫得到。
  const htmlPrimary = menu.innerHTML;
  const openMore = () => {
    if (!more.length) return;
    menu.innerHTML = '<button data-back="1" class="back">‹ 返回</button>' + more.map(mkBtn).join('');
    placeMenu(menu, el);   // 内容变了高度变了，重新夹一次边界
  };
  const backToPrimary = () => {
    menu.innerHTML = htmlPrimary;
    placeMenu(menu, el);
  };
  menu.onclick = async (e) => {
    const tgt = /** @type {any} */ (e.target);
    if (tgt.dataset && tgt.dataset.more) { openMore(); return; }
    if (tgt.dataset && tgt.dataset.back) { backToPrimary(); return; }
    const k = tgt.dataset.k;
    closeMsgMenu();   // ⚠️ 先关；点到按钮之间的空隙（k 为空）也必须关掉
    if (!k) return;
    if (k === 'search') { openSearch(''); return; }
    if (k === 'scene') { toast('这一轮的场景：' + m.scene); return; }
    // ── R4：桌面端可以把这两个检查器接进右栏 ──
    // 发一个【可取消】的事件，谁接谁 preventDefault；没人接就老实弹 #modal。
    // 这样 www 不需要知道桌面端长什么样（也就不会因为桌面端改结构而牵连），
    // 手机端没有监听者，走的是和改造前一模一样的那条路。
    if (k === 'inj' || k === 'psyledger') {
      const at0 = all.findIndex(x => x.id === m.id);
      const ev = new CustomEvent('mxj:open-panel', {
        cancelable: true,
        detail: {
          panel: k === 'inj' ? 'inj' : 'ledger',
          msgId: m.id,
          charId: curCharId || '',
          label: at0 >= 0 ? '#' + (at0 + 1) : '',
        },
      });
      window.dispatchEvent(ev);
      if (ev.defaultPrevented) return;
      if (k === 'inj') { await showInj(turnInjOf(m)); return; }
      await showPsycheLedger(m); return;
    }
    if (k === 'branch') { await switchBranch(m); return; }
    // 她还在生成时不要做这三件事：它们都是「先删消息再调 send()」，
    // 而 send() 在 busy 时会直接返回 —— 结果消息删了、也没重新生成。
    // ⚠️ del 也要挡（v1.21.24 修，审计第 6 条）。
    //
    // 起因：生成中长按刚发出的用户消息点删除 → 消息没了，但 send() 那路请求
    // 仍会跑完，并在成功路径把 assistant 回复落库（落库不校验对应 user 消息还在）
    // → 库里只剩一条"她自问自答"的孤立回复。
    // 实测证据：删后库=[]，生成结束后库=["...:assistant:片1。片2。…"]。
    if (busy && (k === 'edit' || k === 'rewind' || k === 'regen' || k === 'del' || k === 'variant')) {
      toast('她还在打字，先按停止再操作');
      return;
    }
    if (k === 'edit') {
      const myOp = ++_opSeq;   // T2 P0-2：这次操作的现场标记（下面要拿它判现场变没变）
      // 除了「又点了一次别的操作」，切角色也要作废这次收尾 ——
      // 否则光标和 toast 会被送到【新角色】的界面上（脑 15:00 补的 opChar）
      const opChar = curCharId;
      // 改一条 = 从这里重新来过：这条以及它之后的对话都要清掉，
      // 否则她上一轮的回复还留在历史里，会把你改掉的内容继续往下带。
      const at = all.findIndex(x => x.id === id);
      // 归档的消息不在 all 里，findIndex 会给 -1 —— 而 slice(-1) 恰好是"最后一条"，
      // 会变成删掉一大堆无关消息。宁可不动，也不能删错。
      if (at < 0) { toast('这条已经归档了，先取消归档再操作'); return; }
      const rest = all.slice(at);                 // 这条 + 之后的
      const after = rest.length - 1;              // 之后的条数
      if (after > 5) {
        const ok = await confirmBox('编辑重发',
          '这条后面还有 <b>' + after + ' 条</b>对话，会一起删掉（她的回复也删）。<br>'
          + '这段对话里产生的<b>记忆也会一起清掉</b>，改完重发她会重新想。<br>'
          + '之前就形成的长期记忆不受影响。<br><br>确定吗？', '删掉并编辑');
        if (!ok) return;
      }
      restoreTurn(m);   // 正文 + 图片 + 挂着的功能一起回来（v0.4.4）
      const inp = $('input');   // 下面要把光标送进去
      // 回填后的内容快照（T2 P0-2）：用户在这之后改过字，就不许再动光标
      const _filled = inp.value;
      for (const x of rest) await msgs.del(x.id);
      // ⚠️ 滚动摘要也要一并作废（v1.21.42 修）。
      // 被删的这条若是【曾归档过又取消归档】的，它的内容早折进摘要了 ——
      // 光清长期记忆不够，她照样带着那段"已经不存在的事"重新想。
      // 被删的这段对话产生的记忆，要一起清掉（2026-09-26 最终版）。
      //
      // 用户明确要求（原话）：
      //   「我点了重新思考和编辑重发以及"这里重聊"了后后续的都会删掉，
      //     不会影响记忆，去让她重新输出」
      //   「要动，在我操作了对话后后续的聊天里的记忆都要动」
      //   「十句话里我在第五句点了在这重聊后后面几个全删掉，
      //     不影响她新的思考输出」
      //
      // 也就是说：删消息【必须】连带清记忆 —— 否则她带着"已经发生过的事"
      // 重新生成，就是用户说的「污染记忆产生偏差」。
      //
      // ⚠️ 但清理【必须精准】，这正是之前"记忆倒退到很久以前"的根因：
      // 旧实现只丢一堆原文 + 一句"只在那些内容里出现过就删掉"，
      // 模型会放宽成"沾边就删"，把更早形成的长期事实也一起抹掉。
      // 现在 noteDeleted 会把「被删的对话」和「当前记忆」配对送进去，
      // 让模型按「这条记忆是不是只能从被删内容里得到」来判（见 dedupeIfNeeded）。
      await purgeRemoved(rest);
      // ⚠️ 必须 await（v1.21.37 修，复审 贯穿性根因）。
      // 起因：rewind / regen 两个分支补了 await，edit / del 没补 ——
      // 【同一路径两个入口行为不同】：不 await 的话紧接着的 regenerate()/renderMessages()
      // 会跟清理并发跑，她可能带着"被删那段产生的记忆"重新生成。
      // ⚠️ 先重绘再等整理（v1.21.54，审计发现）：tidyNow 里是一次模型调用（最长 90 秒），
      //    而重绘原来排在它后面 —— 这期间消息在库里已经删了，界面上气泡还在、
      //    没有 toast、没有转圈，用户以为没点中而重复操作；busy 也仍是 false，
      //    照常发送会让 send 的记忆任务和这里的整理同时改同一份记忆。
      await renderMessages();
      // ⚠️ 不 await（T2 P0-1，R44 §三）：tidyNow 内部是一次模型调用（最长 90 秒），
      //    await 在这里等于把整条重发链路堵在它后面 —— 用户说的「重新思考要等几秒」
      //    就是它。它内部自己 .catch 过（见 tidyNow 定义），不 await 不会产生未处理拒绝。
      // 顺序不许动：renderMessages 仍排在它前面（v1.21.54 的教训 —— 反过来的话
      //    这条回复会消失得无声无息）。
      // 代价（已知并发，不是 bug）：它现在会和紧接着的 regenerate()、以及用户下一条
      //    消息并发跑。dedupeIfNeeded 有 _memBusy 串行锁，但 send() 读记忆【不走】那把锁 ——
      //    这一轮可能多带一条「刚要删的旧记忆」。比让人干等 3 秒小得多，但别当 bug 查。
      tidyNow();

      // 时间条跟着退回去 —— 你回到那条消息重聊，剧情时间本来就该是当时那个。
      // 只有老消息（没有 story 字段）才不动。
      let timeBack = '';
      // 现实模式下【不退回】（v1.20.21，约定的 A）：
      // 时间跟手机走，退回一条旧消息的时间没有意义，反而会让角标忽前忽后。
      if (m.story && typeof m.story.day === 'number' && !isRealClock()) {
        clockState = { ...clockState, ...m.story };
        await saveClock();
        timeBack = '，时间退回 ' + fmtStory(m.story);
      }

      // T2 P0-2：等记忆整理那几百毫秒里，用户可能已经又发了一条消息 / 又点了别的操作 ——
      // 那时这次回填已经过时，不能再抢焦点、更不能把光标丢到末尾。
      if (myOp !== _opSeq || curCharId !== opChar) return;
      // T2 P1-1：生成中就跳过重绘（renderMessages 开头会 box.innerHTML=''，
      // 把正在上屏的气泡一起销毁 —— 用户看到的就是「闪一下」）。
      // ⚠️ 只换这一个调用点，不改 renderMessages 内部：它有 22 个调用点，
      //    发送失败回滚 / 切角色 / 归档后刷新都必须真重绘。
      await renderMessagesIfIdle();
      inp.focus();
      // 只在输入框里还是我刚回填的那份时才把光标送到末尾；用户改过字就别动（T2 P0-2）
      if (inp.value === _filled) inp.setSelectionRange(inp.value.length, inp.value.length);
      toast((after ? '后面 ' + after + ' 条也清掉了' : '已退回') + timeBack + '，改完点发送', 3200);
    } else if (k === 'tts') {
      speak(m.content);
    } else if (k === 'mknovel') {
      // 从这一条起写小说（v0.5.3.1）。以前只有开戏弹窗里的「截最近 30 条」，
      // 想写哪一段全凭运气 —— 于是正文和想写的那段对不上，他以为是模型没读前情。
      await openSceneModal({ src: 'chat', from: m.id });
    } else if (k === 'usage') {
      const u = m.usage || {};
      const pin = Number(u.prompt_tokens) || 0;
      const out = Number(u.completion_tokens) || 0;
      const hit = Number(u.prompt_cache_hit_tokens) || 0;
      toast('这条：输入 ' + pin + ' / 输出 ' + out
        + (hit ? '　缓存命中 ' + hit : ''), 3600);
    } else if (k === 'copy') {
      try { await navigator.clipboard.writeText(m.content || ''); toast('已复制'); }
      catch { toast('复制失败'); }
    } else if (k === 'unarch') {
      // ⚠️ 这个分支原来是【缺的】（v1.21.24 补，审计第 14 条）。
      // 菜单里构造了「取消归档」按钮，但分派链里没有 k === 'unarch' ——
      // 点下去菜单关闭、无 toast、无报错、归档状态不变，完全是哑的。
      // 全项目唯一的取消归档入口是设置页的「恢复全部」（全量），单条能力压根不存在。
      await msgs.unarchiveOne(id);
      await renderMessagesIfIdle();   // 归档状态变了要重画；生成中跳过，别清掉打字气泡
      toast('已取消归档，这条回到对话里了', 2600);
    } else if (k === 'del') {
      ++_opSeq;   // T2 P0-2：现场变了（旧操作的重绘 / 光标 / toast 都作废）
      // ⚠️ 退回剧情时间（v1.21.29 修，复审 新8）。
      //
      // 起因：edit / rewind / regen 三个分支都有退回，唯独 del 没有 ——
      // 而下面那句注释还写着「四个操作行为一致」。
      // 现实时间模式下不退（与另外三个写法一致）。
      if (m && m.story && typeof m.story.day === 'number' && !isRealClock()) {
        clockState = { ...clockState, ...m.story };
        await saveClock();
        renderClock();
      } else {
        // 静默失败是以前的老毛病：不满足条件就什么都不做，用户看到的是
        // 「点了删除，时间纹丝不动」—— 和「回退坏了」一模一样，分不出来。
        // 现在至少留一行日志：下次再有人报这个，直接看诊断页就知道是哪一条不满足。
        // ⚠️ 必须用 dlog，不能用 console.warn（0.5.9.12 修）：诊断页读的是 diagEntries()，
        //    那是 dlog 写的环形缓冲；console.warn 只进 WebView 的控制台，手机上根本看不到。
        //    0.5.9.11 写的就是 console.warn，用户打开诊断页当然什么都没有。
        dlog('del', '时间没有回退', {
          原因: !m ? '取不到这条消息' : !m.story ? '没有 story 字段（老数据）'
            : typeof m.story.day !== 'number' ? 'story.day 不是数字'
            : '当前是「时间跟现实走」模式（那种模式下删除本来就不回退）',
          id: (m && m.id) || '',
        });
      }
      // ⚠️ 删中间那条要【把后来的接回去】（v0.5.1.5）。
      //
      // 消息现在是棵树，屏幕上那条线是从叶子往回走 parentId 走出来的。
      // 直接删掉中间一条，它的孩子就指向了一个不存在的父亲 —— 回溯到那儿就断了，
      // 于是「删 1 条」在屏幕上表现为「它后面的一整片也没了」（消息其实还在库里）。
      // 老线性实现没这个问题（数组直接 splice），这是非破坏分支带来的新副作用。
      // 两件事要一起做：孩子认它爹当爹；叶子若正指着这条，退回它的父。
      try {
        const up = (typeof m.parentId === 'string') ? m.parentId : '';
        const allFull = await msgs.list(curCharId, 0, true);
        const kids = allFull.filter(x => x && x.parentId === id);
        if (kids.length) {
          for (const kid of kids) kid.parentId = up;
          await msgs.addMany(kids);
        }
        if ((await kv.get(leafKey(curCharId), '')) === id) await setLeaf(curCharId, up);
      } catch { /* 分支修补失败不该挡住删除本身 */ }
      await msgs.del(id);
      // ⚠️ 删空了就把「已经打过招呼」的标记复位（v1.21.52）。
      // 开场白只在 !greeted 时自动补一次，而全项目【没有任何一处】把它复位 ——
      // 于是把开场白删掉之后它永远回不来：列表空着，界面却显示「她在等你先开口」，
      // 重启也一样，唯一出路是「清空聊天记录」。这里补上：删空了 = 从头再来。
      try {
        if (curCharId) {
          const left = await msgs.list(curCharId, 0, true);
          if (!left.length) await kv.set('greeted:' + curCharId, false);
        }
      } catch { /* 读不出来不影响删除本身 */ }
      // ⚠️ 滚动摘要一并作废（v1.21.42）：删的若是"曾归档又取消"的那条，摘要里还有它
      // 删除单条：这条产生的记忆一起清掉。
      // （四个操作【行为一致】—— 删除 / 重新思考 / 编辑重发 / 从这里重聊
      //   都会清掉被删那段产生的记忆，也都会退回剧情时间。区别只在删几条消息。）
      await purgeRemoved([m]);
      // 立刻核对一遍：不然要等下一轮自动整理，用户会觉得「删了她还记得」。
      // 清理范围由 dedupe 里的配对判据控制（"只能从被删内容得到"的才删），
      // 更早形成的长期事实不会受牵连。
      // ⚠️ 同上：await（v1.21.37）。
      await kv.set('memNeedTidy:' + curCharId, true);
      // ⚠️ 重绘必须排在 tidyNow 之前（v1.21.54，审计发现）：tidyNow 是一次模型调用，
      //    最长 90 秒 —— 这期间气泡还在、没有任何反馈，用户会重复点。
      await renderMessages();
      toast('已删除（相关记忆会一并淡忘）', 2600);
      // 不 await（T2 P0-1）：理由与并发代价见 edit 分支那条注释
      tidyNow();
    } else if (k === 'rewind') {
      ++_opSeq;   // T2 P0-2：现场变了（旧操作的重绘 / 光标 / toast 都作废）
      // ⚠️ 开场白特例（v1.21.24 修，审计第 3 条）。
      //
      // 起因：开场白是 role:'assistant' 的第一条，对它点「从这里重聊」→
      //   at = 0 → after = all.slice(1)（【后面全部对话】）→ 逐条删 →
      //   再删开场白 → regenerate() 找不到任何 user 消息，直接 return。
      // 结果：聊天记录清零，且 greeted:<id> 仍是 true，重开 app 开场白也回不来。
      // 实测证据：{"重聊前条数":5,"重聊后条数":0,"greeted标记":true}。
      //
      // ⚠️ regen 分支早就为此加了护卫（见那边的注释），这里漏了 —— 同一族操作必须一致。
      const isGreeting = await isGreetingMsg(id);
      if (isGreeting) {
        toast('这是开场白，不能从这里重聊。想重来请用「清空聊天记录」', 4200);
        return;
      }
      const at = all.findIndex(x => x.id === id);
      // 同上：-1 时 slice(0) 会返回全部，等于把整个聊天记录删光。
      if (at < 0) { toast('这条已经归档了，先取消归档再操作'); return; }
      const after = all.slice(at + 1);
      // ⚠️ 护栏：删完之后必须还剩你能重聊的东西（v1.21.29 修，复审 新5）。
      //
      // 起因：`all` 不含归档，而 isGreetingMsg 走含归档全表 —— 两者语义不同。
      // 归档后可见首条变成普通 assistant，对它点重聊：
      //   at = 0 → after = 全部可见对话 → 删光 → regenerate() 找不到 user，
      //   只 toast「没有可重新生成的内容」就 return，【没有回滚】→ 可见对话清零，不可逆。
      // 实测：g1(归档) u1(归档) a1 u2 a2 → 操作后可见 0 条，modelCalls=0。
      // 触发条件是【默认配置】（归档默认开），长对话必然进入该状态。
      //
      // 判据：删完（含本条）之后，剩下的可见消息里至少要有 1 条 user 才值得重聊。
      // ⚠️ 判据改对了（v1.21.30 修，复审新2）：要看【删完真正剩下的】，不是 after。
      //
      // 上一版查的是 after（本条之后还有没有 user），但实际删的是 after 全部 + 本条自己
      // → 剩下的是 all.slice(0, at)。
      // 实测：场景 [a0, u1, a1]（归档后可见首条的常见形态）对 a0 点重聊：
      //   at=0, after=[u1,a1] → remainUser=1 → 护栏【放行】→ 删完剩余 = [] ← 仍然清零。
      // 也就是说上一版没覆盖它自己注释里点名的那个场景。
      const remain = all.slice(0, at);
      if (!remain.some(x => x.role === 'user')) {
        toast('这条后面没有能重聊的内容了 —— 再往前就是开场白。想重来请用「清空聊天记录」', 4600);
        return;
      }
      // v0.5.1.2：从这里重聊改成【非破坏】—— 不再删掉后面那些对话，
      // 只把「活动的那一条线」往回挪一步，然后把那条用户消息放回输入框。
      //
      // 旧的删法有个说不出口的后果：满意的那一版一旦被「从这里重聊」碰一下
      // 就没了 —— 而"重来一遍"恰恰是最常点的操作。现在旧的那一版整段留在库里，
      // 只是不在当前这条线上；想切回去长按任意一条消息即可。
      const backFrom = (typeof m.parentId === 'string' && m.parentId) ? m.parentId : '';
      const um0 = remain.length ? remain[remain.length - 1] : null;
      const backTo = backFrom || (um0 ? um0.id : '');
      if (!backTo) { toast('这条前面没有能接着聊的内容了', 4200); return; }
      // 剧情时间退回这条之前（与「编辑重发」一致；现实时间模式不退）
      let timeBack2 = '';
      if (um0 && um0.story && typeof um0.story.day === 'number' && !isRealClock()) {
        clockState = { ...clockState, ...um0.story };
        await saveClock();
        timeBack2 = '，时间退回 ' + fmtStory(um0.story);
      }
      await setLeaf(curCharId, backTo);
      await renderMessages();
      renderClock();
      toast('往后重走这一段' + timeBack2
        + (after.length ? '（原来那 ' + after.length + ' 条还在，长按消息可以切回去）' : ''), 5200);
      // 接着生成这一版：noUserMsg = 不再写一条一模一样的用户消息，
      // 新回复直接挂在那条消息下面，与刚才那一版并排（兄弟）。
      // 想改自己那句话再发，用「编辑重发」。
      send({ noUserMsg: true });
    } else if (k === 'variant') {
      // 换一个版本（v0.4.0）：不删旧的，再要一版并排存着
      const mm = all.find(x => x.id === id);
      if (mm) regenAsVariant(mm);
    } else if (k === 'fromseg') {
      // 进分段模式（v0.5.4.6）：这条消息临时按空行切成几块、每块可点。
      // 点第 N 块 = 保留第 1..N-1 段，从第 N 段起重写。
      const mm = all.find(x => x.id === id);
      if (mm) enterSegPick(el, mm);
    } else if (k === 'altgreet') {
      await rotateGreeting(id);
    } else if (k === 'regen') {
      ++_opSeq;   // T2 P0-2：现场变了（旧操作的重绘 / 光标 / toast 都作废）
      // ⚠️ 开场白是个特例：它【没有对应的用户输入】（app.js 里 role:'assistant'
      // 且带 greeting 标记），重新生成 = 拿"最后一条用户消息"重发 ——
      // 而此刻一条用户消息都没有，regenerate() 会直接 return。
      //
      // 旧顺序是【先删她这条，再调 regenerate】，于是：
      //   msgs.del(id) 删掉开场白 → regenerate() 发现没有用户消息 → return
      //   = 开场白永久消失，界面只剩「她在等你开口」。
      // 用户实测报的正是这个（"点重新思考后开场白没了"）。
      //
      // 改成：先判断能不能重生成，能才删；开场白单独走"补时间标签"这条路。
      // 与 rewind 分支共用同一套判据（复审 ★6：两处不一致）
      const allNow = await msgs.list(curCharId);
      const isGreeting = await isGreetingMsg(id);
      if (isGreeting) {
        // 他已经调过具体时间 → 只把时间标签补上，不动开场白本身。
        // 这正是用户要的："我调了具体时间了后重新思考了只是去加个时间标签"。
        // ⚠️ 必须取【真正的开场白】，不能取 allNow[0]（v1.21.29 修，复审 新9）。
        //
        // 起因：isGreetingMsg 走的是【含归档全表】，而 allNow 是不含归档的 msgs.list()。
        // 归档后可见首条变成普通 assistant，allNow[0] 就是它自己 →
        // 于是把这条【普通消息】的 story 静默改写，还 toast「开场白的时间已更新」，modelCalls=0。
        //
        // 正确做法：按 id 从全表取那条真正的开场白。取不到就说明状态异常，直接放弃。
        const allFull = await msgs.list(curCharId, 0, true);
        const cur = allFull.find(x => x.id === id);
        if (!cur) { toast('找不到这条开场白，先刷新一下再试', 4200); return; }
        const fresh = storyStamp();
        const changed = JSON.stringify(cur.story || null) !== JSON.stringify(fresh);
        if (changed) {
          await msgs.add({ ...cur, story: fresh });   // id 不变 = 覆盖那一条
          await renderMessages();
          toast('开场白的时间已更新为 ' + fmtStory(fresh));
        } else {
          // 时间没变（或还没开「精确时间」需要先补钟点）
          const needHour = S.clockDetail && typeof (cur.story || {}).hour !== 'number';
          if (needHour) {
            await msgs.add({ ...cur, story: fresh });
            await renderMessages();
            toast('开场白的时间已补上钟点：' + fmtStory(fresh));
          } else {
            toast('开场白不用重新生成 —— 你还没发过消息，她没得重新想。'
                  + '想改时间就点上面的时间条。', 4200);
          }
        }
        return;
      }
      // ⚠️ 只能对【最后一条】重新生成（v1.21.29 修，复审 新6）。
      //
      // 起因：这里删的是【你点的那条】，而下面 regenerate() 删的是【最后一条 user】——
      // 两者不是同一条时就会错位。
      // 实测：g1(归档) u1(归档) a1回一 u2第二句 a2回二 → 操作后 a2回二 排在 第二句【之前】，
      // 读起来是「她先回了『回二』，然后他才说『第二句』」——【因果颠倒】。
      //
      // 判据：只有它就是列表最后一条时才允许 regen；否则引导用户用「从这里重聊」。
      const lastId = allNow[allNow.length - 1] && allNow[allNow.length - 1].id;
      if (lastId !== id) {
        toast('只能对最后一条重新生成。想从这条重来请用「从这里重聊」', 4600);
        return;
      }
      // ⚠️ 护栏：删完之后必须还剩你能重聊的东西（v1.21.32 修，复审 #1）。
      //
      // 起因：rewind 分支有这个护栏，【regen 分支漏了】—— 而它的删除范围一样狠：
      //   msgs.del(id) 删这条 + regenerate() 再删【最后一条 user】。
      // 当可见列表只剩 [a0, u1, a1] 且你点 a0（末条）时：
      //   lastId === id 通过 → 删 a0 → regenerate() 删 u1 → 再找 user 就没了 → return，
      //   而 a1 还留着 → 可见对话被清空且【不可逆】。
      //
      // 判据与 rewind 一致：删完（本条 + 它之后的）之后，剩下的可见消息里至少要有 1 条 user。
      const afterIds = allNow.slice(allNow.findIndex(x => x.id === id) + 1).map(x => x.id).concat([id]);
      const remainForRegen = allNow.filter(x => !afterIds.includes(x.id));
      if (!remainForRegen.some(x => x.role === 'user')) {
        toast('这条前面没有能重发的消息了 —— 再往前就是开场白。想重来请用「清空聊天记录」', 4600);
        return;
      }
      // 普通情况：这条产生的记忆同样要清掉 —— 和另外两个操作保持一致。
      // 需求三个操作行为统一：「我点了重新思考和编辑重发以及"这里重聊"了后
      // 后续的都会删掉……要动」。
      // ⚠️ 退回剧情时间（v1.21.28 修，复审 新7_）。
      //
      // 起因：edit(1160) 和 rewind(1237) 都会 clockState = {...clockState, ...m.story}，
      // del / regen / regenerate() 全程没有这段 —— 而 rewind 分支末尾就是调 regenerate()，
      // 【同一路径两个入口行为不同】。
      // 实测：edit 后 clock 回到 day 2；regen 后 clock 仍在 day 9，新消息带着第 9 天。
      //
      // 现实时间模式下不退（与 edit/rewind 的写法一致）。
      if (m && m.story && typeof m.story.day === 'number' && !isRealClock()) {
        clockState = { ...clockState, ...m.story };
        await saveClock();
        renderClock();
      }
      await msgs.del(id);
      // ⚠️ 滚动摘要一并作废（v1.21.42），与另外三个操作保持一致
      await purgeRemoved([m]);
      await kv.set('memNeedTidy:' + curCharId, true);
      // 同上（v1.21.54）：先重绘再等整理，否则这条回复消失得无声无息。
      // T2 P1-1：生成中跳过，别把正在上屏的气泡销毁（只换调用点，不动 renderMessages 内部）
      await renderMessagesIfIdle();
      // 不 await（T2 P0-1）：理由与并发代价见 edit 分支那条注释
      tidyNow();
      regenerate();
    }
  };
}

/**
 * 重发某条用户消息。
 * msgId 优先：失败气泡要重发的是「它自己那条」。
 * 以前不传参、一律找最后一条用户消息，所以点了旧的失败气泡，
 * 重发的其实是后来那条已经成功过的消息 —— 同一句话发两遍、回复重复。
 */
async function retrySend(msgId) {
  // 先挡一道：下面会「先删消息、再调 send()」，而 send() 遇到 busy 或
  // 图片还在处理时会直接 return —— 那样消息删掉了却发不出去，白丢一条。
  if (busy) { toast('还在生成中，先按停止再重试'); return; }
  if (_pickingImages) { toast('图片还在处理，稍等一下再重试'); return; }
  // 分支（v0.5.1.2）：这四处「对最后一条/某一条动手」的操作只看活动那一条线，
  // 否则会在别的分支上找到同位置的消息，删/改到看不见的地方去。
  const all = await curMsgs(curCharId);
  let m = msgId ? all.find(x => x.id === msgId && x.role === 'user') : null;
  // 活动路径上没有它（v0.5.1.5）：老数据里确实可能有这种旁支 ——
  // 失败那一轮以前不推叶子，用户消息就成了屏幕上看得见、链上走不到的孤儿。
  // 分两种情况：真归档了（库里有、链上没有）就说清楚；只是旁支就把它那条线接回来再重发。
  // 绝不退回"最后一条用户消息"（那会删掉一条完全不相干的消息重发）。
  if (msgId && !m) {
    const full = await msgs.list(curCharId, 0, true);
    m = full.find(x => x.id === msgId && x.role === 'user') || null;
    if (m) {
      try { await setLeaf(curCharId, typeof m.parentId === 'string' ? m.parentId : ''); } catch { /* 切不过去就按当前活动线重发 */ }
    }
  }
  if (msgId && !m) { toast('那条已经归档了，找不到可重试的内容'); return; }
  // ⚠️ v1.21.54：删掉了「没指定 id 就退回最后一条用户消息」那条静默回退。
  //    它看起来像兜底，实际是【删掉一条完全不相干的消息再重发】——
  //    续写路径传进来的正是 undefined（见错误气泡那里的注释），实测会把上一条真实消息
  //    挪到时间线末尾，变成"她先答、他后问"。要重试就必须指名道姓；
  //    全项目 retrySend 只有一个调用点，都带 id。
  if (!m) { toast('没有可重试的消息'); return; }
  restoreTurn(m);   // 正文 + 图片 + 挂着的功能一起回来（v0.4.4）
  await msgs.del(m.id);
  await renderMessages();
  send();
}

/** 用最后一条用户消息重新请求一次 */
// ============================================================
//  消息版本 / 左右切（v0.4.0）
// ============================================================
//
// 「重新生成」原来只有一条路：把这一轮整个删掉再重发 ——
// 旧的那版就没了，想对比一下都不行。这里是【加法】：再生成一版，
// 和原来那版并排存着，气泡下面左右切。
//
// ⚠️ 进上下文的永远是 content —— 也就是【当前选中的那一版】。
//    切版本 = 改 content，别的链路（提示词 / 导出 / 记忆 / 归档）一行都不用改。
//
// ⚠️ 只对【单条】回复开放。开着「分段发送」时一轮回复是好几条消息，
//    把它们并成"一个版本"会打乱先后 —— 那种情况直接说清楚，不硬做。

/** 这条消息的版本表（老数据没有 → 就是它自己那一版） */
function variantsOf(m) {
  const vs = Array.isArray(m && m.variants) ? m.variants.filter(Boolean) : [];
  if (!vs.length) return [{ text: (m && m.content) || '' }];
  const list = vs.map(v => (typeof v === 'string' ? { text: v } : v));
  // ⚠️ 全是同一份正文 → 当成只有一版（v0.5.7.1）。
  //    起因：对【开场白】点「换一个版本」时，regenerate() 因为「没有用户消息」直接返回，
  //    而 regenAsVariant 在这之后仍然把开场白原文又并进版本表一次 —— 每点一次 +1 版，
  //    内容全都一样。用户看到的正是「1/3 和 3/3 是同一段」。
  //    这里做读时归一：已经坏掉的数据不用他去改，气泡下面的 ‹ 1/3 › 直接消失。
  if (list.length > 1 && list.every(v => String(v && v.text) === String(list[0] && list[0].text))) {
    return [list[0]];
  }
  return list;
}

/**
 * 这条消息【当前选中那一版】的注入快照（v0.5.6.1）。
 *
 * 为什么要有它：inj 原来只挂在消息上，而版本表里只存 text / story / speakerId。
 * 于是「换一个版本」之后，两个版本共用同一份 inj ——
 * 气泡底下那个「她没说出口」折叠、长按里的「这一轮用了什么」，
 * 切到旧版时显示的仍然是【最新那版】的记录。用户看到的就是
 * 「两个版本的折叠内容一模一样」。
 *
 * 现在生成时每个版本各存一份（见 regenAsVariant），这里负责按 vIdx 取。
 * ⚠️ 没有 inj 的版本【如实返回 null】—— 宁可让人看见「这一版没有记录」，
 *    也不要拿旁边那一版的记录顶上去。
 */
function turnInjOf(m) {
  const vs = variantsOf(m);
  if (!vs.length) return (m && m.inj) || null;
  const i = Math.max(0, Math.min(vs.length - 1, Number(m && m.vIdx) || 0));
  const v = vs[i] || {};
  if (v.inj) return v.inj;
  // ⚠️ 这一段【只对老数据命中】（v0.5.6.1 之前生成的消息），别删。
  // 合并那一刻写的是 { ...first, variants: merged, vIdx: merged.length - 1 }，
  // 所以消息身上那份 inj 一定属于【最后一版】，和用户之后切成第几版无关。
  // 归给最后一版是唯一能还原的；别的版本如实说「没有记录」。
  if (m && m.inj && i === vs.length - 1) return m.inj;
  return null;
}

/** 切到第 idx 版：改的是 content，别的都不动 */
async function setVariant(m, idx) {
  const vs = variantsOf(m);
  if (vs.length < 2) return;
  const i = ((idx % vs.length) + vs.length) % vs.length;
  const v = vs[i];
  const next = { ...m, variants: vs, vIdx: i, content: v.text };
  // 版本里存过时间/说话人的，一并还原 —— 不然切到旧版会顶着新版的剧情时间
  if (v.story !== undefined) next.story = v.story;
  if (v.speakerId !== undefined) next.speakerId = v.speakerId;
  await msgs.add(next);
  await renderMessages();
}

/**
 * 给最后那一条回复再要一个版本（不删旧的那版）。
 * 走的是现成的 regenerate()：它会删掉这一轮并重发。
 * 我们【在删之前把旧内容抄下来】，等新回复落库再并成版本表。
 */
async function regenAsVariant(m, keepPrefix) {
  if (busy) { toast('还在生成中，先按停止再换版本'); return; }
  if (_pickingImages) { toast('图片还在处理，稍等一下'); return; }
  // 分支（v0.5.1.2）：这四处「对最后一条/某一条动手」的操作只看活动那一条线，
  // 否则会在别的分支上找到同位置的消息，删/改到看不见的地方去。
  const all = await curMsgs(curCharId);
  const tail = [];
  for (let i = all.length - 1; i >= 0; i--) {
    if (all[i].role === 'user') break;
    tail.unshift(all[i]);
  }
  if (!tail.length || !tail.some(x => x.id === m.id)) { toast('只能对最后那一段回复换版本'); return; }
  if (tail.length > 1) {
    toast('开着「分段发送」时一轮回复是好几条，暂时换不了版本 —— 到角色设置里关掉它再试', 6400);
    return;
  }
  // ⚠️ 开场白没有「再要一版」这回事（v0.5.7.1）。
  //    它来自卡片；regenerate() 找不到可重发的东西会直接返回，
  //    而下面的合并逻辑照样把原文再并进版本表 —— 每点一次就多一个一模一样的版本。
  //    实测症状：气泡下面出现 ‹ 1/3 ›，翻到第 3 页还是同一段。
  if (await isGreetingMsg(m.id)) {
    toast('开场白来自卡片，没有「再要一版」这回事 —— 想换开场白请用「换一个开场白」', 5600);
    return;
  }
  const vs = variantsOf(m);
  const idx = Math.max(0, Math.min(vs.length - 1, Number(m.vIdx) || 0));
  // v0.5.6.1：inj 也跟着存一份。不存的话两个版本共用消息上那一份，
  // 切到旧版看到的还是新版生成时留下的记录（气泡折叠 + 「这一轮用了什么」都错）。
  vs[idx] = { text: m.content, story: m.story, speakerId: m.speakerId, inj: m.inj };
  await regenerate(keepPrefix);
  // regenerate 末尾是 send()（没 await），这里等它跑完
  for (let i = 0; i < 480 && busy; i++) await new Promise(r => setTimeout(r, 250));
  if (busy) { toast('这次生成太久了，版本没合并进去'); return; }
  const now = await msgs.list(curCharId);
  const tail2 = [];
  for (let i = now.length - 1; i >= 0; i--) {
    if (now[i].role === 'user') break;
    tail2.unshift(now[i]);
  }
  if (!tail2.length) { toast('这次没生成出内容，版本没换成'); return; }
  // ⚠️ 没有【新】消息 = 这次什么都没生成（regenerate 中途失败或直接返回了）。
  //    这时候如果继续往下合并，就会把原来那条内容再抄一份进版本表，
  //    得到两个一模一样的版本 —— 这正是「1/3 和 3/3 是同一段」的成因。
  if (tail2.length === 1 && tail2[0].id === m.id) {
    toast('这次没有生成出新内容，版本没变');
    return;
  }
  // 同理（v0.5.6.1）：新生成的那几版各自带着自己的 inj，一起进版本表。
  const merged = vs.concat(tail2.map(x => ({ text: x.content, story: x.story, speakerId: x.speakerId, inj: x.inj })));
  const first = tail2[0];
  await msgs.add({ ...first, variants: merged, vIdx: merged.length - 1, content: merged[merged.length - 1].text });
  // 这次要是生成成了几条，把多余的并掉（它们的正文已经进版本表了）
  for (let i = 1; i < tail2.length; i++) {
    try { await msgs.del(tail2[i].id); } catch { /* 删不掉最多多留一条，不致命 */ }
  }
  await renderMessages();
  toast('换好了 —— 这条现在有 ' + merged.length + ' 个版本，在气泡下面左右切', 5600);
}

/** 正在选段的那一条（v0.5.4.6）。null = 不在分段模式。 */
let _segPick = null;

/** 退出分段模式：把原来那段 HTML 原样换回去。 */
function exitSegPick() {
  const s = _segPick;
  if (!s) return;
  _segPick = null;
  try {
    document.removeEventListener('click', s.outside, true);
    document.removeEventListener('keydown', s.esc);
  } catch { /* 监听器没挂上也照样恢复 */ }
  if (s.tEl && s.tEl.isConnected) {
    s.tEl.classList.remove('seg-mode');
    s.tEl.innerHTML = s.html0;
  }
}

/**
 * 进入「从这段起重写」的分段模式（v0.5.4.6）。
 *
 * ⚠️ 只在选段时【临时】改这一条的 DOM，退出就把原来的 innerHTML 换回去 ——
 *    日常渲染那条管线一行没动。原因：正文是 white-space:pre-wrap 的整块文本，
 *    段落不是独立元素；而 pairBlockStars 会把块级星号【跨段】包进一个 <em>，
 *    在渲染管线里按段包 <span> 会拆出 </span></em> 这种非法嵌套。
 *    代价：分段模式下块级星号如果跨段，两块里各显示一半 —— 退出就恢复。
 *
 * @param {any} msgEl 这条消息的 .msg 元素
 * @param {any} m     消息记录（content 是【模型原样输出】，不是渲染后的 HTML）
 */
function enterSegPick(msgEl, m) {
  const tEl = msgEl && msgEl.querySelector ? msgEl.querySelector('.t') : null;
  const paras = splitParas(m && m.content);
  if (!tEl) return;
  if (paras.length < 2) { toast('这一条只有一段，没有可保留的部分'); return; }
  if (_segPick) exitSegPick();
  const html0 = tEl.innerHTML;
  const outside = (ev) => { if (!tEl.contains(ev.target)) exitSegPick(); };
  const esc = (ev) => { if (ev.key === 'Escape') exitSegPick(); };
  _segPick = { tEl, html0, outside, esc };
  tEl.classList.add('seg-mode');
  tEl.innerHTML = paras.map((p, i) => {
    const can = i > 0;
    return '<div class="seg-pick" data-i="' + i + '">'
      + '<span class="seg-n">第 ' + (i + 1) + ' 段'
      + (can ? ' · 点这里，这一片往后重写' : ' · 保留') + '</span>'
      + renderBody(p) + '</div>';
  }).join('');
  tEl.querySelectorAll('.seg-pick').forEach((el, i) => {
    // 第 1 块上面没有可保留的东西，点了等于整条重写 —— 那种情况用「换一个版本」
    if (i === 0) { el.style.cursor = 'default'; return; }
    el.onclick = (ev) => {
      ev.stopPropagation();
      const keep = paras.slice(0, i).join('\n\n');
      exitSegPick();
      toast('前 ' + i + ' 段锁住，从第 ' + (i + 1) + ' 段起重写', 3200);
      regenAsVariant(m, keep);
    };
  });
  // 冒泡到 document 之前先挂上，否则这一下点击会立刻把模式关掉
  setTimeout(() => {
    document.addEventListener('click', outside, true);
    document.addEventListener('keydown', esc);
  }, 0);
}

/**
 * 切到另一个走向（v0.5.1.2）。
 *
 * 非破坏的「从这里重聊」会在同一条用户消息下留下好几个兄弟回复 ——
 * 它们在库里并排躺着，但屏幕上同一时刻只能走一条。这一项就是切换器：
 * 每点一次走到下一个兄弟的末端。不是弹列表，是因为菜单本来就窄，
 * 而真正需要的是「另一版长什么样」——切过去看一眼比读三个标题快。
 */
/**
 * 切支时「被放回来的归档」记账（v0.5.1.7）。
 *
 * unarch:<charId> = 一串消息 id，代表"这些是因为切支才放回来的，收起来时要还原"。
 * 为什么不直接看 archived 标记：放回去之后它在库里就和"本来就没归档的"完全一样了，
 * 没有任何字段能区分 —— 不记账就只能二选一：要么永远不收（折叠条废掉），
 * 要么把用户手动展开的也一起收掉（他刚展开的历史自己缩回去）。
 *
 * 手动点「更早」展开的那批【不】进这个集合：那是他的显式意图，切走再切回来该保持展开。
 */
async function unarchSet(id) {
  try {
    const v = await kv.get('unarch:' + id, null);
    return Array.isArray(v) ? v.map(String) : [];
  } catch { return []; }
}
async function putUnarchSet(id, arr) {
  try { await kv.set('unarch:' + id, Array.from(new Set(arr))); }
  catch { /* 记账失败不该挡住切支本身 */ }
}

// v0.5.3.1：切支内核和菜单入口分开 —— 分支面板要「点哪个走哪个」，
// 而菜单只有「轮转到下一个」。归档收回/放回的记账两边一模一样，
// 复制一份的话以后改记账就要改两处。
async function gotoBranch(all, m, tipText) {
  // ⚠️ all 必须是【全量】（v0.5.1.6 修，外部评审 §二）。
  // 起因：msgs.list 默认不含归档，而旧版本归档收的是"所有分支按 ts 最老的一批"——
  // 旧分支的兄弟落在归档里时，这里 siblings 一个都找不到，「切到另一个走向」直接哑掉；
  // 就算找到一条活着的，deepestIn 也只能在未归档消息里走，切过去停在半截。
  // 由调用方传入：switchBranch 和分支面板本来就各读了一次，再读一遍是白跑。
  if (!m || !m.id) return;
  // 切到那条的【末端】：分支应该带着它后面整段一起回来，而不是只切这一条
  const leaf = deepestIn(all, m.id) || m.id;
  // ── 先算【离开这条线】时要收回去的（v0.5.1.7 修，外部评审 §二-1）──
  //
  // 归档是【消息级】标记，而"这条线折叠到哪儿"是这条线自己的状态。
  // 切支时把它放回来，意思只是"我现在要看它"，不等于它不再是归档的一部分 ——
  // 上一版只放不收，于是来回切两次，A 支和 B 支全部变成未归档：
  //   · 阅读页的「更早」那个折叠条从历史里消失，长对话整段铺开；
  //   · 归档统计、自动归档的节奏跟着失真。
  // 现在放回来的 id 记账，离开这条线时一条条收回去（放回去 ≠ 取消归档）。
  const oldLeaf = await kv.get(leafKey(curCharId), '');
  const kept = await unarchSet(curCharId);
  if (kept.length) {
    const oldIds = new Set((oldLeaf ? pathTo(all, oldLeaf) : []).map(x => x && x.id));
    const back = kept.filter(id => oldIds.has(id));
    if (back.length) {
      try { await msgs.archive(back); } catch { /* 收不回去最多是没收起来，不该挡住切支 */ }
    }
    await putUnarchSet(curCharId, kept.filter(id => !back.includes(id)));
  }
  // 切过去 = 这条重新成为【当前对话】。而 renderMessages / 上下文都只读未归档的，
  // 所以这条线上要是还挂着归档标记（0.5.1.6 之前的归档会碰旁支），先把它放回来，
  // 否则屏幕空白、模型也说"没有历史"—— 看起来就像那条支丢了。
  const backIds = pathTo(all, leaf).filter(x => x && x.archived).map(x => x.id);
  for (const id of backIds) { try { await msgs.unarchiveOne(id); } catch { /* 单条失败不影响切支 */ } }
  if (backIds.length) await putUnarchSet(curCharId, (await unarchSet(curCharId)).concat(backIds));
  await setLeaf(curCharId, leaf);
  await renderMessages();
  if (tipText) toast(tipText, 3200);
}

async function switchBranch(m) {
  const all = await msgs.list(curCharId, 0, true);
  const sibs = siblings(all, m);
  if (!sibs.length) { toast('这条没有别的走向'); return; }
  // 候选 = 兄弟 + 自己，按 ts 排 —— 兄弟里也可能有比自己更早的
  const cand = sibs.concat([m]).sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0));
  const idx = cand.findIndex(x => x.id === m.id);
  const nextIdx = (idx + 1) % cand.length;
  await gotoBranch(all, cand[nextIdx], '切到第 ' + (nextIdx + 1) + ' 个走向（共 ' + cand.length + ' 个）');
}

// ===== 分支面板（v0.5.3.1）=====
// 起因（用户实测）：「分支之后既没提示，也没有界面能看分支内容 —— 以为前面的聊天没了」。
// 切支原来只有长按一条【有兄弟】的消息才会出现的菜单项，而那条消息多半已经滚出屏幕；
// 数据断链的时候连兄弟都找不到 —— 功能等于没有入口。
let _brAll = [];        // 面板打开那一刻的【全量】（含归档），切支要用

/** 面板里那一行「她说了什么」。没正文的消息（纯图片）给个人话，别留空。 */
function briefMsg(m, n = 16) {
  const s = String((m && m.content) || '').replace(/\s+/g, ' ').trim();
  if (!s) return (m && m.role === 'user') ? '（你这句）' : '（她那条）';
  return s.length > n ? s.slice(0, n) + '…' : s;
}

/**
 * 当前这条线上所有的岔路口。
 * 只列【活动路径真的经过】的 —— 别的岔路在别的支上，切过去也看不见它们。
 * 返回 [{ pid, at, opts:[{ m, len, mine }] }]，at = 岔路口那层在路径里的下标。
 */
function forkGroups(all, path) {
  const at = new Map(path.map((m, i) => [m.id, i]));
  const kids = new Map();
  for (const m of all) {
    const p = (typeof m.parentId === 'string') ? m.parentId : '';
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p).push(m);
  }
  const out = [];
  for (const [pid, arr] of kids) {
    if (arr.length < 2) continue;
    const cur = arr.find(x => at.has(x.id));
    if (!cur) continue;
    const i = at.get(cur.id);
    const opts = arr.slice().sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0)).map(x => {
      const deep = deepestIn(all, x.id) || x.id;
      // len = 这一支在岔路口【之后】还有几条（共享的前缀不算，免得每个选项都显示同一个大数）
      return { m: x, len: Math.max(0, pathTo(all, deep).length - i - 1), mine: x.id === cur.id };
    });
    out.push({ pid, at: i, opts });
  }
  out.sort((a, b) => a.at - b.at);
  return out;
}

/** 读一次库，算活动路径 —— 提示条和面板共用 */
async function branchState() {
  const all = await msgs.list(curCharId, 0, true);
  let path = [];
  try { path = pathTo(all, pickLeaf(all, await kv.get(leafKey(curCharId), ''))); } catch { path = []; }
  return { all, path, forks: forkGroups(all, path) };
}

/** 顶栏下面那条提示：只有真的分过岔才出现 */
async function refreshBranchBar() {
  const el = $('chat-branch');
  if (!el) return;
  if (!curCharId) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  let st = null;
  try { st = await branchState(); } catch { st = null; }
  if (!st || !st.forks.length) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  const en = getActiveLang() === 'en';
  el.classList.remove('hidden');
  el.innerHTML = '<span class="bb-t">' + (en
      ? '<b>' + st.forks.length + '</b> fork' + (st.forks.length > 1 ? 's' : '') + ' in this conversation'
      : '这条对话有 <b>' + st.forks.length + '</b> 个岔路口')
    + '</span><span class="bb-go">' + (en ? 'View ›' : '查看 ›') + '</span>';
}

function renderBranchList(all, path) {
  const box = $('branch-list');
  if (!box) return;
  const en = getActiveLang() === 'en';
  const forks = forkGroups(all, path);
  if (!forks.length) {
    box.innerHTML = '<p class="arc-sub">' + (en
      ? 'No forks yet. Long-press a message and pick “Rewind to here” to open one.'
      : '还没有分岔。长按一条消息用「从这里重聊」就会分出一条。') + '</p>';
    return;
  }
  let h = '';
  for (const fk of forks) {
    const parent = fk.pid ? all.find(x => x.id === fk.pid) : null;
    const head = parent
      ? (en ? 'after #' + (fk.at + 1) + ' · ' + briefMsg(parent) : '第 ' + (fk.at + 1) + ' 条之后 · ' + briefMsg(parent))
      : (en ? 'The opening' : '开头');
    h += '<div class="br-fork"><div class="br-fork-h"><b>' + esc(head) + '</b><span>'
      + fk.opts.length + (en ? ' paths' : ' 个走向') + '</span></div>';
    fk.opts.forEach((o, i) => {
      h += '<button class="br-opt' + (o.mine ? ' on' : '') + '" data-goto="' + esc(o.m.id) + '">'
        + '<span class="br-i">' + (o.mine ? (en ? 'now' : '当前') : (en ? '#' + (i + 1) : '走向 ' + (i + 1))) + '</span>'
        + '<span class="br-t">' + esc(briefMsg(o.m, 22)) + '</span>'
        + '<span class="br-n">' + o.len + (en ? ' left' : ' 条') + '</span></button>';
    });
    h += '</div>';
  }
  box.innerHTML = h;
}

async function openBranchModal() {
  if (!curCharId) return;
  let st = null;
  try { st = await branchState(); } catch { st = null; }
  if (!st) { toast('读不到这段对话'); return; }
  _brAll = st.all;
  renderBranchList(st.all, st.path);
  $('branch-modal').classList.remove('hidden');
}

function closeBranchModal() {
  const m = $('branch-modal');
  if (m) m.classList.add('hidden');
}

function bindBranchUI() {
  const bar = $('chat-branch');
  if (bar) bar.onclick = () => { openBranchModal(); };
  const cl = $('branch-close');
  if (cl) cl.onclick = closeBranchModal;
  const list = $('branch-list');
  if (list) list.onclick = async (e) => {
    const b = e.target.closest('[data-goto]');
    if (!b) return;
    const all = _brAll && _brAll.length ? _brAll : await msgs.list(curCharId, 0, true);
    const m = all.find(x => x.id === b.dataset.goto);
    if (!m) { toast('那一条已经不在了'); return; }
    closeBranchModal();
    await gotoBranch(all, m, getActiveLang() === 'en' ? 'Switched to that path' : '切到那一支了');
  };
  // 点弹窗外面也关（剧情卡那边只给取消按钮，这里多给一条路不吃亏）
  const modal = $('branch-modal');
  if (modal) modal.addEventListener('click', (e) => { if (e.target === modal) closeBranchModal(); });
}

async function regenerate(keepPrefix) {
  // 和 retrySend 同理：下面会先删掉那条用户消息再调 send()，
  // 而 send() 在 busy / 图片处理中会直接 return —— 消息就白删了。
  if (busy) { toast('还在生成中，先按停止再重新生成'); return; }
  if (_pickingImages) { toast('图片还在处理，稍等一下再重新生成'); return; }
  // 分支（v0.5.1.2）：这四处「对最后一条/某一条动手」的操作只看活动那一条线，
  // 否则会在别的分支上找到同位置的消息，删/改到看不见的地方去。
  const all = await curMsgs(curCharId);
  let lastUser = null;
  let lastIdx = -1;
  for (let i = all.length - 1; i >= 0; i--) {
    if (all[i].role === 'user') { lastUser = all[i]; lastIdx = i; break; }
  }
  if (!lastUser) { toast('没有可重新生成的内容'); return; }
  // ⚠️ 它后面的回复要【一起删】，不能只删被长按的那一条（v1.21.54 修，审计发现）。
  //
  // 起因：开了「分段发送」时，她一条回复会落成多条 assistant 消息（各有各的 id），
  // 而"重新生成"这条路上只删了被长按的那一段 —— 同一轮的其它段留在原地。
  // 实测顺序变化：操作前 [你, 她①, 她②, 她③] → 操作后 [她①, 她②, 你', 新①②③]，
  // 读起来成了"她先自说两句、你才开口"，而且这段错序会一直作为历史喂给模型，
  // 每点一次还在上面再叠一层。
  // 规则：删掉那条用户消息，就把它的整段回复（它后面的 assistant）一起带走。
  const followers = all.slice(lastIdx + 1).filter(m => m && m.role !== 'user' && m.id);
  // 群里重新生成 = 让【刚才那个人】重说一遍，不能换人（v0.4.0 复查，用户拍板 A）。
  // 指针在上一轮结束时已经推到了下一个人，不显式带上就会换个人重说 ——
  // "换一个版本"也走这条路，所以两处一起修好了。
  const sameSpk = isGroup(curChar) ? await lastSpeakerCharId(curCharId) : '';
  // ⚠️ 退回剧情时间（v1.21.31 修，用户实测反馈）。
  //
  // 起因（复现）：「我设定下午 4 点发了消息，重新思考了几次后她会提到上午或者前一天的事物」。
  //
  // 根因：edit / del / regen / rewind 四处【菜单分支】都有 clockState 退回，
  // 唯独 regenerate() 没有 —— 而 rewind(L1291) 和 regen(L1373) 分支末尾【都会调它】。
  // 也就是说那两处的时间退回是【白做的】：刚退回，这里接着删消息、send() 又用当前时间生成，
  // 于是新回复带着"现在"的时间标签，和她刚说过的时间线对不上 → 读出穿越感。
  //
  // 修法：在这里统一退回（与 edit/del/rewind 的写法一致，现实时间模式下不退）。
  if (lastUser.story && typeof lastUser.story.day === 'number' && !isRealClock()) {
    clockState = { ...clockState, ...lastUser.story };
    await saveClock();
    renderClock();
  }
  restoreTurn(lastUser);   // 正文 + 图片 + 挂着的功能一起回来（v0.4.4）
  // 删掉刚才那条用户消息（避免重复）+ 它后面的整段回复（见上面 followers 的说明）
  for (const m of followers) {
    try { await msgs.del(m.id); } catch (e2) { console.error('[重新生成] 删旧回复失败', e2); }
  }
  await msgs.del(lastUser.id);
  // ⚠️ 删了就要记账（v1.21.37 修，复审 问题① P0）。
  //
  // 起因：noteDeleted 全项目只有 4 个调用点，全在【菜单分支】（edit/rewind/regen/del）——
  // 而 regenerate() 自己【又删一次】（删最后一条 user），这个删除点排在那些之后，
  // 天然漏掉。
  // 实测（CDP 真实长按 → 菜单 → 重新生成）：
  //   操作后 memDeleted = ["回复1。"]  ← 只有那条 assistant，被删的 user 不在里面
  //   对照 del 分支同一条：被删内容【写进去了】
  // 后果：重新生成时被删掉的那条用户消息，产生的记忆【永远清不掉】。
  //
  // ⚠️ 本函数里【没有 myCharId】—— noteDeleted 用默认参数（curCharId）即可，
  //    写成 noteDeleted(x, myCharId) 会直接 ReferenceError。
  // ⚠️ 连带删掉的那几段也要记账（v1.21.54）：noteDeleted 是"删掉的消息所产生的记忆一并淡忘"，
  //    只记 user 那句的话，她残段产生的记忆会永远留着。
  await noteDeleted([lastUser.content].concat(followers.map(m => m.content || '')).filter(Boolean));
  await kv.set('memNeedTidy:' + curCharId, true);   // 让它下次整理务必跑一趟
  // v0.5.0.4：这一轮要重演，自动判定标的 done 过期了（人手标的不动）
  await clearAutoDone(curCharId);
  await renderMessages();
  // ⚠️ 把 sameSpk 带过去（v0.4.0 复查，用户拍板续写/重生成走 A）：
  //    群聊时它让"重新生成"仍然由【刚才那个人】重说 —— 不带的话指针已经推到下一个人了。
  send({ sameSpeaker: sameSpk, regen: true, keepPrefix: keepPrefix || '' });
}

// 每帧最多真正滚一次。流式输出时每个 chunk 都会调它，以前是一次调用排一个
// rAF —— 一帧来 3 个 chunk 就是 3 次「读 scrollHeight → 写 scrollTop」的
// 强制同步布局，逐字输出掉帧就是这儿来的。
let _scrollPending = false;

/* ---------------- 跟上最新 / 别拽人（v0.5.7.6） ---------------- */

/** 程序最后一次写 scrollTop 的时刻 —— 给滚动事件里的「这大概是程序滚的」用。 */
let _progAt = 0;
/** true = 跟到底；false = 用户在看历史，输出中的滚动不再拽他。 */
let _autoFollow = true;
/**
 * 流式上屏的「这一轮」编号（v0.5.7.6）。
 * 每进一次生成就 ++；排队的 rAF 回调靠它认自己是不是已经过期。
 * 光靠 _paintPending 不行 —— 那个标志只挡「同一轮里别排两次」，
 * 挡不住「上一轮排的那一帧」在下一轮 send 之后才执行。
 */
let _paintSeq = 0;
/**
 * 这一次触摸里手指是不是真的滑过。
 * ⚠️ 只在 touchstart 重置，**touchend / touchcancel 绝不能清**：
 *    快速甩一下松手之后惯性还在滚，scroll 事件会继续来；清掉就等于「用户松手了，
 *    那就当他在跟」—— 而流式时程序每帧都在写 _progAt，80ms 的时间窗口会把那次
 *    惯性滚动当成程序滚动放过去，于是人又被拽回底部。
 *    清它的地方只有一处：下一次 touchstart。
 */
let _touchMoved = false;

function scrollBottom() {
  if (_scrollPending) return;
  _scrollPending = true;
  requestAnimationFrame(() => {
    _scrollPending = false;
    const box = $('messages');
    if (!box) return;
    _progAt = performance.now();
    box.scrollTop = box.scrollHeight;
  });
}

/**
 * 0.5.9.33（R50）：同帧贴底 —— resize 这条路用。
 * scrollBottom() 的 rAF 要等下一帧（探针：frame N gap 300 → N+1 gap 0）。
 * 真机那一下是同步缩的（seq 只有 792/492 两个值）→ 晚一帧就是整整 300px。
 * ⚠️ 别把 scrollBottom() 本体改成同步 —— 流式那边靠它的 rAF 去重。
 */
function pinBottomNow() {
  const box = $('messages');
  if (!box) return;
  _progAt = performance.now();
  box.scrollTop = box.scrollHeight;
}

/**
 * 输出中用的滚动：用户在看历史就不动他的位置。
 * 只有**正在上屏**的那几处该用它（逐字 / 逐条 / 老节奏贴条）；
 * 发送、切角色、重新渲染仍然是 scrollBottom() 强制到底 —— 那些是「他要看最新」，
 * 跟「她还在写」不是一回事。
 */
function followScroll() { if (_autoFollow) scrollBottom(); }

/** 回底按钮：不跟随时出现。点击 = 恢复跟随 + 到底。 */
function updateBackBottom() {
  const b = $('btn-back-bottom');
  if (b) b.classList.toggle('hidden', _autoFollow);
}

/**
 * 滚动跟随的监听（v0.5.7.6）。
 * 三层判断，顺序不能换：
 *   ① 离底 < 40px → 恢复跟随。程序只滚到底，所以程序滚动天然落进这一条，
 *      「程序滚的会不会被当成用户离开」在这里根本不存在 —— 不需要任何豁免标志。
 *   ② 手指真滑动过 → 用户在看历史。
 *   ③ 非触摸设备兜底（鼠标滚轮 / 拖滚动条）：离上次程序写入太近就当程序滚的。
 */
const _FOLLOW_GAP = 40;
function bindScrollFollow() {
  const box = $('messages');
  if (!box || box._sfBound) return;
  box._sfBound = true;
  box.addEventListener('touchstart', () => { _touchMoved = false; }, { passive: true });
  box.addEventListener('touchmove', () => { _touchMoved = true; }, { passive: true });
  box.addEventListener('scroll', () => {
    const d = box.scrollHeight - box.scrollTop - box.clientHeight;
    if (d < _FOLLOW_GAP) { if (!_autoFollow) { _autoFollow = true; updateBackBottom(); } return; }
    if (_touchMoved) { if (_autoFollow) { _autoFollow = false; updateBackBottom(); } return; }
    if (performance.now() - _progAt < 80) return;
    if (_autoFollow) { _autoFollow = false; updateBackBottom(); }
  }, { passive: true });
  const btn = $('btn-back-bottom');
  if (btn) btn.onclick = () => {
    _autoFollow = true;
    updateBackBottom();
    scrollBottom();
  };
}

// ===== 键盘视口（0.5.9.30 / R50，0.5.9.31 修过渡抽搐）=====
// 键盘弹起时 Capacitor 的 SystemBars 给 DecorView 加底部 padding
//   （@capacitor/android SystemBars.java:202 / :222）→ WebView 真的变矮 → innerHeight 变小
//   → .view 跟着缩（布局是对的）→ #chat-bg 也跟着缩 → background-size:cover 按新宽高比重算 → 壁纸跳。
// 0.5.9.30 把落差写成 --keyboard，CSS 拿它把 #chat-bg 补回原高；可它比 layout 晚一帧 ——
//   键盘动画期间每帧高度都是「新 view 高 + 旧 kb」→ 差一截 → 0.2s 抽搐（用户实测）。
// 0.5.9.31 改成固定高度：--view-h = 无键盘时的基准高度，写到 html 上给 #chat-bg 当 height。
//   高度是个常数 → 根本不依赖 --keyboard 的时序 → cover 不重算。
//   --keyboard 继续写（kb-open 的 60 阈值还用它），但 #chat-bg 不再吃它。
// ⚠️ 不要用 visualViewport 那路差值（innerHeight - vv.height - vv.offsetTop）：
//    Chrome 144 实测 vvTop 恒 0、vv.height 只比 innerHeight 大 0.7 → 那一路恒 0。
// ⚠️ 用 vv.height（带小数 492.7）而不是 innerHeight（整数 492）。
const _kbHeight = () => (window.visualViewport ? window.visualViewport.height : window.innerHeight);
let _kbBaseW = window.innerWidth;
let _kbBaseH = _kbHeight();
let _kbViewH = '';                  // 上次写进 --view-h 的值（没变就不碰 style）
let _kbWasOpen = false;
function syncKeyboardViewport() {
  const root = document.documentElement;
  const w = window.innerWidth;
  const h = _kbHeight();
  if (w !== _kbBaseW) { _kbBaseW = w; _kbBaseH = h; }   // 旋转 / 分屏：宽度一变就重记基准
  else if (h > _kbBaseH) _kbBaseH = h;                  // 高度变大（键盘收起）才更新基准
  // 0.5.9.31：基准高度变了（上面两处 + init）→ --view-h 跟着写；#chat-bg 的 height 读它。
  const viewH = _kbBaseH.toFixed(1) + 'px';
  if (viewH !== _kbViewH) { _kbViewH = viewH; root.style.setProperty('--view-h', viewH); }
  const kb = Math.max(0, _kbBaseH - h);
  root.style.setProperty('--keyboard', kb.toFixed(1) + 'px');
  const open = kb > 60;
  // 0.5.9.32：每帧贴底（不是只在 kb-open 翻转那一帧）。
  // 0.5.9.33：贴底改成**同帧同步** —— scrollBottom() 的 rAF 晚一帧（探针 gap 300）→ 弱化弹簧。
  //   flip 帧要先 toggle + syncInput（它会改输入框高度 → 先滚会再开 gap），再 pin。
  const flipped = open !== _kbWasOpen;
  if (flipped) {
    _kbWasOpen = open;
    root.classList.toggle('kb-open', open);
    // 审美三条的另两条在这里落地（display:none 那两条在 CSS 里）：
    //  · 输入框上限：inputMaxPx() 在 kb-open 时返回 min(80, 原值) → syncInput 重算高度与 --input-max
    try { syncInput(); } catch { /* 表单还没起好也不该把 resize 打断 */ }
  }
  if (open && _autoFollow) pinBottomNow();
}
function bindKeyboardViewport() {
  window.addEventListener('resize', syncKeyboardViewport);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', syncKeyboardViewport);
  syncKeyboardViewport();
}

/**
 * 这个角色的累计消息序号：每发一条 +1，永不回退。
 * 记忆的节奏全靠它计数，这样归档掉多少、清空多少次都不影响。
 */
async function bumpMsgSeq(charId) {
  const k = 'msgSeq:' + charId;
  const v = ((await kv.get(k, 0)) || 0) + 1;
  await kv.set(k, v);
  return v;
}
async function getMsgSeq(charId = curCharId) {
  return (await kv.get('msgSeq:' + charId, 0)) || 0;
}

// ================= 滚动摘要 =================
//
// 解决的问题：归档 = 永久离开上下文。
// msgs.list() 默认不返回已归档消息，所以一旦归档，那段对话就【再也不会被发出去】——
// 她只剩记忆里那几条零散事实，前情连续性直接断掉。
//
// 实测（用用户 2026-09-24 真实备份算）：
//   角色F每轮输入 8694 tk = 人设 3967 + 历史 3279 + 全局 839 + 记忆 609
//   把 40 条历史（1998 tk）换成一段摘要（约 400 字 = 297 tk），每轮省 1701 tk（-20%）
//
// ⚠️ 这是【有损压缩】，不是免费午餐：
//   同一段原文 2853 字里有 66 处具体信息（13 处承诺、44 处具体物、9 处时间），
//   挤进 400 字摘要必然丢细节。所以摘要只覆盖【已经归档的老内容】，
//   最近未归档的部分照旧原样发送 —— 近处无损，远处有损。
//
// 推进方式学 Smart-Memory：摘要【只折入新归档的内容】，不从零重写。
// 每轮重写会越写越短、细节持续蒸发；增量折叠才能保住早期信息。

const ROLLING_MAX_CHARS = 600;   // 摘要正文上限（约 420 tk）
const ROLLING_TAIL = 200;        // 合并时保留的近期原句，防止摘要太干

/** 读这个角色的滚动摘要 */
async function getRolling(charId) {
  const r = await kv.get('memRolling:' + charId, null);
  return (r && typeof r.text === 'string') ? r : { text: '', upTo: 0 };
}

/**
 * 把一批【刚归档】的消息折进滚动摘要。
 *
 * @param charId 角色
 * @param msgs   本次归档掉的消息（按时间正序）
 * @returns {Promise<string>} 新摘要
 */
async function foldIntoRolling(charId, msgs) {
  if (!msgs || !msgs.length) return '';
  const prev = await getRolling(charId);
  const who = (await chars.get(charId))?.name || curChar?.name || '她';
  // ⚠️ v1.21.39 修（复审第二轮 #2）：天数必须取【目标角色自己】的。
  //
  // 起因：原来无条件读全局 clockState.day，而归档是【逐批循环、每批一次 API】
  // （秒级到十几秒），这期间用户切角色，全局 clockState 已被 loadClock 换成新角色的。
  // 后果：滚动摘要被写上别人角色的剧情天数，而且【持久化】（本函数连 day 一起存），
  // 滚动摘要又是常驻上下文注入的，于是之后每轮注入的都是错的天数。
  // 同 summarizeChunk / summarizeIfNeeded 的口径：先读 clock:<charId>，读不到再退回全局。
  let day = clockState?.day || 1;
  try {
    const cl = await kv.get('clock:' + charId, null);
    if (cl && typeof cl.day === 'number') day = cl.day;
  } catch { /* 读不到就用全局的 */ }

  // ⚠️ 说话人标【名字】而不是「我：」（v1.20.20 修）。
  //
  // 和 summarizeChunk / summarizeIfNeeded 是同一个坑：模型看到一串「我：xxx」，
  // 会把它当成一段第一人称文本，复述时转成第三人称 ——
  // 角色O的长期记忆全变成第三人称就是这么来的。滚动摘要同样受害，
  // 只是它混在一段叙述里，不像记忆条目那么显眼，一直没被发现。
  const body = msgs.map(m => memLabel(m, who) + (m.content || '[图片]')).join('\n');

  // 摘要由模型生成；失败就退回"保留原文末尾"的兜底，
  // 绝不能让摘要为空 —— 空了等于这批内容彻底消失，比不生成还糟。
  let next = '';
  try {
    const out = await onceChat({
      purpose: 'mem', charId: charId,   // R45 用量账本
      apiKey: S.apiKey, baseUrl: S.baseUrl, provider: S.provider, model: S.model,
      messages: [
        { role: 'system', content:
          `你在帮「${who}」维护一份【前情提要】。这份提要会一直带在角色的上下文里，\n`
          + `让角色在很久之后仍然记得早先发生过什么。\n\n`
          + `【输入】两部分：\n`
          + `· 已有的前情提要（可能是空的）\n`
          + `· 刚归档的一批对话\n\n`
          + `【要做的事】把新对话【并进】已有提要，写成一段连贯的叙述。\n`
          + `  · 不是罗列，是一段话。像回忆那样自然地讲下来。\n`
          + `  · 保留【仍然有效】的信息：约定过的、答应过的、关系上的变化、\n`
          + `    重要的地点和物件、她和他之间形成习惯的事。\n`
          + `  · 【已经过时的丢掉】：某天吃了什么、当时的具体对话措辞、\n`
          + `    一次性的场景描写——这些不必留。\n`
          + `  · 时间线要清楚：现在是剧情第 ${day} 天，提到"那时""后来"要能对上。\n\n`
          + `【人称 —— 写错整段就废了】\n`
          + `  · 【${who}：】开头的是她自己说的话 → 换成「我」。\n`
          + `  · 【他：】开头的是他说的 → 换成「你」。\n`
          + `  · 提要正文一律第一人称：用「我」指她，用「你」指他。\n`
          + `  · 【不要用第三人称】，也不要写「${who}」这个名字。\n`
          + `  例：✓「那天你靠着我，说哪儿也不去了」　✗「她抱着他，他哪儿也不去」\n\n`
          // ⚠️ 长度的引导方向改对了（v1.21.35 修，P1-2 的【真问题】）。
          //
          // 起因：原话是「控制在 600 字以内。宁短勿长」—— 模型只看到上限和劝退，
          // 于是往最短写。实测用户备份：角色Q 归档 1196 条对话 → 摘要只有 230 字；
          //   角色K 292 条 → 117 字；角色G 411 条 → 187 字。
          // 而「超过 600 字被砍前面」那段代码【一次都没执行过】（最长 489 字）——
          // 所以真正的损失不是被裁掉，是【根本没写够】。
          //
          // 现在给出【下限】，并说明哪些必须留住。上限仍然保留（防超长挤占上下文）。
          + `【长度】按内容量来定，目标 ${Math.floor(ROLLING_MAX_CHARS * 0.5)}-${ROLLING_MAX_CHARS} 字。\n`
          + `  · 【不要为了短而丢掉信息】：他答应过的事、你们约定过的、关系上的变化、`
          + `重要的地点和物件、形成习惯的事 —— 这些哪怕只提一句也要留下。\n`
          + `  · 前面已有提要里的内容，除非确实过时了，否则【接着往下写】，不要越写越短。\n`
          + `  · 上限 ${ROLLING_MAX_CHARS} 字，超了会挤占她回话的上下文。\n\n`
          + `【输出】只输出提要正文，不要标题、不要解释、不要说话。\n\n`
          + `已有的前情提要：\n${prev.text || '（还没有）'}`},
        { role: 'user', content: body }
      ]
    });
    next = String(out || '').trim();
  } catch (err) {
    console.error('[滚动摘要] 生成失败，退回兜底：', err);
  }

  // 兜底：模型没返回可用内容时，别让这批内容凭空消失。
  // 保留原文末尾一段，虽粗糙但保住了信息。
  if (!next) {
    const raw = body.slice(-ROLLING_TAIL);
    next = prev.text ? (prev.text + '\n…后来：' + raw) : raw;
  }
  if (next.length > ROLLING_MAX_CHARS) {
    // 超长就砍【前面】——近期的事比远古的事更该留住
    next = '…' + next.slice(-(ROLLING_MAX_CHARS - 1));
  }

  // ⚠️ upTo 的语义（v1.21.42 起）：被折叠消息里【最大】的那个 ts。
  //
  // 原来存的是 Date.now()（归档动作发生的时刻）—— 它只能回答"摘要是什么时候写的"，
  // 回答不了"某条消息到底进没进摘要"。而消息菜单那边正需要后者：
  // 删/改一条老消息之前，要判断它是不是已经在摘要里了（见 invalidateRollingIfStale）。
  //
  // 旧数据存的是归档时刻，比消息 ts 大 → 判断偏保守（宁可多清一次摘要），无害。
  const upTo = msgs.reduce((mx, m) => Math.max(mx, Number(m.ts) || 0), 0) || Date.now();
  await kv.set('memRolling:' + charId, { text: next, upTo, day });
  return next;
}

/**
 * 「删掉这些消息」之后的统一善后（v0.3.1）。
 *
 * 四个入口（删除 / 重新思考 / 编辑重发 / 从这里重聊）原来各写一遍这两句，
 * 于是【改一处漏三处】—— 作者在注释里一条条记着踩过的坑：edit / rewind / regen
 * 都有剧情时间退回、唯独 del 没有；regen 漏了「删完还剩什么」的护栏。
 *
 * 这两句的语义对四个入口是【完全一样】的，所以收口到这里：
 *   ① 作废滚动摘要（被删的若是曾归档又取消的，它的内容早折进摘要了）
 *   ② 把被删内容记进「该忘的清单」（noteDeleted → dedupeIfNeeded 按配对判据清）
 * ⚠️ 顺序不能换：先作废摘要，再记账。
 *
 * 各入口【不同】的部分仍然留在各自分支里：删哪几条、要不要退回剧情时间、
 * 各种护栏（开场白不能重聊、删完必须还剩 user）—— 那些本来就不该被统一。
 *
 * @param {Array<{id?: string, content?: string, ts?: number}>} removed 被删掉的消息（含本条）
 */
async function purgeRemoved(removed) {
  const list = (removed || []).filter(Boolean);
  if (!list.length) return;
  await invalidateRollingIfStale(curCharId, list);
  await noteDeleted(list.map(x => x.content));
}
/**
 * 改/删旧消息之后，滚动摘要可能已经过期 —— 作废它。
 *
 * 【为什么会过期】滚动摘要是【归档时】增量折叠出来的：某条消息一旦被折进去，
 * 就以自然语言的形式永久留在那儿。之后你再把这条改掉或删掉，摘要【不会跟着变】，
 * 她仍然带着"已经不存在的那段事"继续聊。
 *
 * 【触发路径不是"直接编辑可见消息"】—— 那些消息从没进过摘要。
 * 真实路径是【先取消归档、再改/删它】：它被取消归档之前已经在摘要里了。
 *
 * 【判据】被删的消息里，有没有比摘要水位更早的（ts <= upTo）。
 *
 * 【为什么是"作废"而不是"回退"】摘要是一整段自然语言，没有逐条结构，
 * 没法从里面精确剥离某几条消息的内容。清了会丢一点前情，
 * 但不清就是让她带着【错误信息】继续 —— 后者更糟。
 *
 * @returns {Promise<boolean>} 是否清掉了
 */
async function invalidateRollingIfStale(charId, removedMsgs) {
  if (!charId || !removedMsgs || !removedMsgs.length) return false;
  let cur = null;
  try { cur = await kv.get('memRolling:' + charId, null); } catch { return false; }
  if (!cur || typeof cur.text !== 'string' || !cur.text) return false;
  const upTo = Number(cur.upTo) || 0;
  if (!upTo) return false;
  const stale = removedMsgs.some(m => m && Number(m.ts) <= upTo);
  if (!stale) return false;
  try { await kv.set('memRolling:' + charId, { text: '', upTo: 0, day: 0 }); }
  catch { return false; }
  return true;
}

/**
 * 手动归档：归档 + 把这批内容整理进长期记忆。
 * 和自动任务共用同一个队列（_memBusy），避免和 prune/summarize 打架。
 */
async function runArchiveNow(onProgress, insideLock = false, maxPerRun = 0, charId = null) {
  // ⚠️ 角色必须一路透传（v1.21.25 修，复审 ★1）。
  //
  // 起因：上一版把 charId 透传到了 autoArchiveIfNeeded（它算了 cidA），
  // 但【下一跳断了】—— 这里没接形参、内部重读实时 curCharId。
  // 后果是「检查 A、归档 B」：
  //   A 有 100 条该归档、B 只有 5 条 → 发完消息切到 B →
  //   用 cidA 判定"该归档了"，实际归档的是 B → B 返回 ok:false →
  //   A 的积压永远清不掉，而 memArchiveLastAt 记在 A 名下，把问题掩盖了。
  const myCharId = charId || curCharId;
  // who 同理：原来读全局 curChar，归档别的角色时会写出错的名字。
  const who = ((charId && charId !== curCharId) ? await chars.get(charId) : curChar)?.name || '她';
  const keep = Math.max(0, Number(S.archiveKeep) || 0);

  // insideLock=true 表示调用方（runMemTasks 的自动链路）已经持有 _memBusy。
  // 这时绝不能再走 withMemLock —— 那把锁不可重入，会直接返回「忙碌中」，
  // 自动归档就永远跑不起来（实测踩到：_memBusy=true 时调进来必定返回 ok:false）。
  const body = async () => {
    // ⚠️ 归档只收【活动分支上】未归档的老消息（v0.5.1.6 修，外部评审 §一 / §二）。
    //
    // 以前读 msgs.list(myCharId)：所有分支的并集，按 ts 挑最老的一批收走。
    // 两个后果都是真的：
    //   ① 被切走的旧分支照样被 summarizeChunk 提炼成长期记忆 ——
    //      和 summarizeIfNeeded 是同一个病灶，而且这条路走的是"整批无条件进 memSummed"，
    //      一旦进去永远不会再被总结，也就永远纠正不回来；
    //   ② 旧分支的尾巴被归档后，switchBranch 又不查归档 → 那条支就"进不去了"，
    //      承诺的"非破坏分支"实际只是"归档窗口内非破坏"。
    // 现在只动活动线上未归档的那批：旁支一条不碰，随时能切回去。
    const pathAll = await curMsgsAll(myCharId);
    const before = pathAll.filter(m => !m.archived);
    if (before.length <= keep) {
      return { ok: false, msg: `只有 ${before.length} 条，留 ${keep} 条的话没什么可归档的` };
    }
    const oldAll = before.slice(0, before.length - keep);

    // ⚠️ 单次归档量上限。
    // 起因（实测真实数据）：用户积压了 1990 条未归档、archiveKeep=40，
    // 一次要收 1950 条 —— 按每批 40 条算是 49 次 API 调用，
    // 要跑十几分钟，中途失败还只能停半路，用户根本没法用。
    // 而且这种积压是【一次性的遗留】，不是日常状态：
    // 日常聊天根本攒不到这么多，所以没必要为它放宽保留线（那会让每轮携带的历史更长，更费 token）。
    //
    // 现在每次最多收 200 条（5 批）。积压会在接下来几轮聊天里自己消化掉，
    // 用户什么都不用做。手点「归档」按钮时不受这个限制（ARHCIVE_MAX 传 0 = 不限制），
    // 因为手动操作本来就是"我现在就要它收完"。
    const capMax = (typeof maxPerRun === 'number' && maxPerRun > 0) ? maxPerRun : 0;
    const old = capMax ? oldAll.slice(0, capMax) : oldAll;

    // 分批总结：一次塞太多模型也吃不下。
    // ⚠️ 已经总结过的（memSummed 里有 id）要跳过：
    //   归档 → 全部取消归档 → 再归档 时，「保留最近 N 条」切出来的是同一段，
    //   不跳过就会把同一批对话重新总结一遍（白花 token + 记忆里出现重复条目）。
    const already = new Set(await kv.get('memSummed:' + myCharId, []) || []);
    const fresh = old.filter(m => !already.has(m.id));
    const BATCH = 40;
    const batches = [];
    for (let i = 0; i < fresh.length; i += BATCH) batches.push(fresh.slice(i, i + BATCH));

    let added = 0;
    let failAt = -1;
    let failMsg = '';
    // ⚠️ 0 产出的批次【既不记账也不归档】，但【不能阻止其他批次归档】
    //    （v1.21.35 二次修正）。
    //
    // 起因：我第一版用一个 `continue` 跳过记账 —— 结果 doneNow 只算 batches.slice(0, failAt)，
    // 而那批被排除后 doneNow 为空 → 【整轮一条都不归档】。
    // 讽刺的是本文件 L1683 的注释早就记过同一个坑：
    //   "第一版保护写成'一批 0 就整个停下'，结果把正常情况也挡了 —— 归档一条都跑不动"。
    // 我原样重犯了一遍。
    //
    // 现在用独立的 held 集合：这批留在原地（下次重试），其余照常总结+归档。
    const held = new Set();   // 这批先不动（内容还没进记忆，不能归档）
    // 连续几批零产出才认为"这批内容确实没东西可记"（v1.20.20）。
    //
    // ⚠️ 单个批次返回 0 是【正常】的：模型真的可能说"没有新的"。
    // 第一版保护写成"一批 0 就整个停下"，结果把正常情况也挡了 ——
    // e2e-archpipeline / e2e-autoarchive 立刻挂掉（归档一条都跑不动）。
    //
    // 现在改成数【连续】零产出：单批 0 继续往下走，连着 ZERO_STREAK 批都是 0
    // 才停下重试。真要丢内容得是模型【连续】抽风，那个概率远低于偶发。
    const ZERO_STREAK = 3;
    let zeroStreak = 0;
    for (let i = 0; i < batches.length; i++) {
      if (onProgress) onProgress(i + 1, batches.length, who);
      try {
        // ⚠️ 每批都回库核一遍（v1.21.52）：这段管线一跑就是十几秒到几十秒，
        // 期间用户长按删掉一条老消息完全来得及（菜单只拦 busy，归档时 busy 是 false）。
        // 而这里吃的是【归档开始那一刻的快照】—— 不核的话，被删的内容会被提炼成
        // 新的长期记忆，还会被折进滚动摘要（每轮都注入）：用户明明删了，她却记着，
        // 而且不可逆（del 那边的清理队列早就消费掉了，没有第二次机会）。
        let batch = batches[i];
        try {
          const alive = new Set((await msgs.list(myCharId, 0, true)).map(m => m.id));
          batch = batch.filter(m => alive.has(m.id));
          if (!batch.length) continue;   // 整批都被删了：跳过，也不必记进 held
        } catch { /* 读不到就按原样走，至少不比以前差 */ }
        const got = await summarizeChunk(myCharId, batch);
        // ⚠️ 返回 0 条【不推进水位】（v1.20.20 修）。
        //
        // 起因（2026-09-29 实测真实备份）：角色Q 的 memSummed 里记了 151 个 id，
        // 长期记忆却只有 1 条 —— 这 151 条被标记"看过"，内容却一条都没留下，
        // 而且因为进了 memSummed，【永远】不会再被总结。全库 2291 条消息
        // 只产出 36 条记忆，每一个角色都是这么被吃掉的。
        //
        // 0 条有两种可能：模型真的说"没有新的"，或者它这次没好好答。
        // 分不出来的时候【宁可留着下次再试】—— 重试一次的成本，
        // 远小于一批对话永久丢失。真正稳定重复的内容，下一批还是会说没有。
        // ⚠️ 【单向门】必须堵住（v1.21.35 修）—— 这是本项目丢记忆的最大单一来源。
        //
        // 起因（本文件自己的注释 + 用户真实备份双重证据）：下面那段【无条件】把整批 id
        // 记进 memSummed，而 summarizeIfNeeded 用 `!summedNow.has(m.id)` 过滤 ——
        // 一旦记账，这批对话【永远不会再被总结】。
        // 实测用户备份：3369 条消息被标记"看过"，长期记忆只有 65 条；
        //   角色B 标记 407 条 → 记忆 4 条；角色F 173 → 4；角色E 114 → 2；角色O 67 → 0。
        //
        // ZERO_STREAK=3 挡不住它：那个计数器只数【连续】3 批，
        // 中间只要有一批 got>0 就归零，前面所有 0 产出的批次已经被确认收下了。
        //
        // 现在：0 产出【不记账】，让这批下次重试。
        // ⚠️ 但要有出口 —— 有些批次内容就是重复的，模型永远回 0；
        //    给每个批次记一个重试次数，连试 3 次仍为 0 就认了并记账（否则会无限重试烧 token）。
        const retryKey = zeroRetryKey('arch', myCharId);
        if (got === 0) {
          zeroStreak++;
          const zr = (await kv.get(retryKey, {})) || {};
          // ⚠️ 计数用【角色级】而不是 per-batch 签名（v1.21.35 二次修正）。
          // 起因：第一版签名用 chunk[0].id，但每轮 chunk 划分可能不同 →
          // 计数永远累计不起来 → 退化成"永不记账" → 无限重试烧 token。
          // ⚠️ 签名必须是【per-batch 稳定】的，而且成功后要清零（v1.21.36 修，复审 P0）。
          //
          // 我 v1.21.35 的第一版用角色级单计数器 '_all'，报告实测出三重叠加缺陷：
          //   ① 计数器是角色级，不是"这一批试了几次"
          //   ② 成功后【不清零】（本函数全篇没有归零代码）
          //   ③ 放行判据 zr[sig] >= 3 却是逐批立即执行的
          // ⇒ 累计 3 个 0 产出批次后，此后【每一个】0 产出批次都一步放行，
          //    计入的还是别的批次的尝试次数。实测：模型有内容、记忆却不涨。
          //
          // 现在：签名用整批 id 的排序摘要（稳定，不受每轮切分影响）+ 成功后清零。
          // ⚠️ v1.21.38：改用 batchSig（全量 id 哈希）。
          // 原写法「长度+首id+尾id」在两个批次长度相同且首尾相同时会撞签名，导致计数串批。
          const sig = batchSig(batches[i]);
          zr[sig] = (zr[sig] || 0) + 1;
          await kv.set(retryKey, zr);
          if (zr[sig] >= ZERO_RETRY_MAX) {
            // 试够了：认为这批确实没东西可记，记账放行
            const acc0 = new Set(await kv.get('memSummed:' + myCharId, []) || []);
            for (const mm of batches[i]) acc0.add(mm.id);
            await kv.set('memSummed:' + myCharId, [...acc0]);
            console.warn('[记忆总结] 第', i + 1, '批连续', ZERO_RETRY_MAX, '次没提炼出内容，按\u201c确实没有\u201d记账放行');
          } else {
            held.add(i);   // ← 留待下次重试：不记账、本轮也不归档
            console.warn('[记忆总结] 第', i + 1, '批没提炼出内容（第', zr[sig], '次），本次不记账、留待下次重试');
          }
          if (zeroStreak >= ZERO_STREAK) {
            failAt = i - ZERO_STREAK + 1;
            failMsg = '连着 ' + ZERO_STREAK + ' 批都没提炼出记忆，先停下（下次会重试）';
            break;
          }
          continue;   // ← 关键：0 产出时跳过下面的记账
        }
        zeroStreak = 0;
        added += got;
        // ⚠️ 成功必须把重试计数清零（v1.21.36 修，复审 P0）。
        // 起因：v1.21.35 只写了"试满放行"，忘了归零 ——
        // 于是累计到 3 之后，此后每一个 0 产出批次都直接放行。
        // 对照 summarizeIfNeeded 那边是有的（kv.set(rk, {})），两处口径必须一致。
        // ⚠️ 只清【这一批自己】的签名，不再整张表清空（v0.3.1 复查修）。
        //
        // 原来这里是 kv.set(retryKey, {})。它和 v1.21.36 修的"忘记归零"不是同一件事：
        // 这张表是 per-batch 签名的、每个签名各自独立，清掉【别人的】计数没有任何必要，
        // 而后果是：同一趟里只要有一个批次提炼成功，另一个 0 产出批次的计数就被抹掉，
        // 它永远攒不到 ZERO_RETRY_MAX=3 → 一直 held（每轮重新喂一次模型，
        // 而且一直留在上下文里不归档，白烧 token）。
        // 要等那些成功的批次退出 batches 之后它才可能攒够 —— 属于"延迟放行"。
        // 下面 summarize 路径的放行出口用的就是 delete zr[sig]，两处口径现在一致，
        // 也和 L2484 那句设计意图（"给每个批次记一个重试次数"）对上了。
        try {
          const zrKeep = (await kv.get(retryKey, {})) || {};
          delete zrKeep[batchSig(batches[i])];
          await kv.set(retryKey, zrKeep);
        } catch { /* 清不掉不影响正确性 */ }
        // 只有【真的提炼出内容】才把"总结到哪"往前推。
        const acc = new Set(await kv.get('memSummed:' + myCharId, []) || []);
        for (const mm of batches[i]) acc.add(mm.id);
        // 不截断：id 很短，几千个也就几十 KB。
        // 以前限 500 是错的 —— 被挤掉的 id，它对应的消息还在库里，
        // 下次归档会被当成"没总结过"再总结一遍（实测 700 条时重复调用 5 次）。
        await kv.set('memSummed:' + myCharId, [...acc]);
      } catch (err) {
        // 这一批没成功，就停在这儿：后面的不再处理，
        // 而这批也不会被记进 memSummed、不会被归档（见下面的 okMsgs）。
        failAt = i;
        failMsg = (err && err.message) || String(err);
        break;
      }
    }

    // 归档范围 = old 里"已经总结好了"的那些。两件事要分开看：
    //   · 本轮新总结成功的（fresh 的前几批）
    //   · 之前就总结过的（fresh 之外、已进 memSummed 的）—— 它们不需要再总结，
    //     但同样该被归档，否则"取消归档再归档"会只剩下一部分被收起来。
    // ⚠️ 排除 held（0 产出、内容还没进记忆的批次）—— 它们必须留在原地。
    const doneBatches = (failAt < 0 ? batches : batches.slice(0, failAt))
      .filter((_, idx) => !held.has(idx));
    const doneNow = failAt < 0 ? doneBatches.flat() : doneBatches.flat();
    const doneNowIds = new Set(doneNow.map(m => m.id));
    let okMsgs = old.filter(m => doneNowIds.has(m.id) || already.has(m.id));
    // ⚠️ 折进滚动摘要之前再核一次（v1.21.52）：同上，删掉的消息不该被折进去。
    // 这里特别隐蔽 —— msgs.archive 对被删的 id 是 no-op（db.js 里的 if (m) 护卫），
    // 所以界面上看不出任何异常，只有摘要里悄悄驮着一段用户已经删掉的话。
    try {
      const alive2 = new Set((await msgs.list(myCharId, 0, true)).map(m => m.id));
      okMsgs = okMsgs.filter(m => alive2.has(m.id));
    } catch { /* 同上 */ }
    if (okMsgs.length) {
      await msgs.archive(okMsgs.map(m => m.id));
      // 归档 = 这段对话从此不再进入上下文。折进滚动摘要，让她【仍然记得】。
      // ⚠️ 顺序不能反：先 archive 再 fold。fold 里如果调模型失败，
      //    消息已经收好了；反过来则可能摘要写了、归档没成，两处对不上。
      // ⚠️ 失败不影响归档结果：foldIntoRolling 内部自己兜底，不往外抛。
      try { await foldIntoRolling(myCharId, okMsgs); }
      catch (err) { console.error('[滚动摘要] 折叠失败（归档已完成，不影响）：', err); }
    }

    if (failAt >= 0) {
      // 失败了也要把节奏对齐：已总结的记上账，剩下的下次继续。
      // ⚠️ 用条数语义（v1.21.25）：以前这里写的是 seqNow - 1，量纲错。
      try { await kv.set('memDedupeAt:' + myCharId, (await mem.list(myCharId)).length); } catch { /* 同上 */ }
      return { ok: false, partial: true, archived: okMsgs.length, added,
               msg: `第 ${failAt + 1}/${batches.length} 批没整理成功（${failMsg}），`
                  + `已归档前面 ${okMsgs.length} 条，剩下的留在原处，解决了再点一次` };
    }

    // 计数从 0 重算：把"上次归档位置"设成当前累计序号，
    // 之后要再攒够间隔才会触发下一次自动动作。
    const seq = await getMsgSeq(myCharId);
    // ⚠️ memSumAt 【不能】在这里写（2026-09-26 修）。
    //
    // memSumAt 的语义是「上次总结到第几条」（条数），而这行原来写的是 seq（累计序号）——
    // 两者量纲完全不同，互相覆盖：
    //   · 归档完成 → 写入序号（比如 365）
    //   · 总结成功 → 写入条数（比如 20）
    // 读取侧 summarizeIfNeeded 有个护栏（sumRaw <= liveAll.length + pendingNow.length
    // 才认），只能挡住"序号远大于条数"的情况。**序号恰好接近条数时挡不住** ——
    // 于是 pendingNow.length - lastSum 变成 0 或负数，永远 < 阈值，总结永久卡死。
    // 实测用户数据：角色G 70 条待总结，memSumAt 被写成 22，正好卡在阈值边缘。
    //
    // 正确做法：归档不该碰任何**记忆节奏**的水位。
    //
    // ⚠️ 这段话上一版是错的（v1.21.25 修，复审 ★5）：它写"memDedupeAt 本来就是
    // 序号语义"，但实际上全项目有 5 处写的是【条数】、只有归档这 2 处写 seq ——
    // 真正统一的是条数语义。归档写 seq 反而制造了量纲冲突：
    //   · 归档后 lastLen=200 → grew = 12-200 = -188 恒为负 → 自动查重永久卡死
    //   · 而上一版的"猜"（值大于条数就当序号）只掩盖了症状，还带来反向副作用：
    //     猜成序号后 grew=null → grownEnough 恒真 → 归档后必多跑一次整理。
    //
    // 归档要表达的"别再立刻触发"，现在用【条数语义】写回去：
    // 记下归档结束那一刻的记忆条数，下次 grew 从这儿算起。
    //
    // ⚠️ 这里必须写条数、不能像以前那样写 seq（v1.21.25 定稿）：
    // seq 会让 grew 恒为负；而【完全不写】又会让归档后立刻再跑一次整理 ——
    // 归档内部本来就会总结一批，那一批会新增记忆，紧接着查重又触发。
    // e2e-memsum 场景 6 就是抓这个的（记忆 1 变 2）。
    try {
      await kv.set('memDedupeAt:' + myCharId, (await mem.list(myCharId)).length);
    } catch { /* 水位写不进去不影响归档结果 */ }
    // 附带的排查用时间戳（autoArchiveIfNeeded 会单独写一次，这里手动路径也记一笔）
    await kv.set('memArchiveLastAt:' + myCharId, Date.now());
    // ⚠️ memArchiveAt 目前没有任何读取点 —— 是为以后的「自动滚动归档」预留的锚点
    //    （用户已确认要那个功能：超过保留数就自动收，不用手点）。
    //    在那之前它只是个占位的死键，清理逻辑里带着它只是为了将来省事。
    await kv.set('memArchiveAt:' + myCharId, seq);

    // ⚠️ 报的必须是【真正收起来的条数】（v1.21.54，审计发现）。
    // 原来报 old.length（本轮全部候选），而里面有一部分可能进了 held
    // （模型对那批返回 0 条、内容还没进记忆，必须留在原地）——
    // 于是 toast 说「已归档 200 条」而实际只收走 160 条，
    // 归档提示里又还能看到「40 条可归档」，两个数字自相矛盾，用户以为省了 token 其实没收走。
    return { ok: true, archived: okMsgs.length, batches: batches.length, added, kept: keep };
  };
  return insideLock ? await body() : await withMemLock(body);
}

/**
 * 自动滚动归档：未归档条数超过「保留最近多少条」时，自动把最早的收起来。
 *
 * 为什么需要它：
 *   在 v1.13.0 之前，全项目只有「归档并整理进长期记忆」那一个按钮会调 runArchiveNow，
 *   自动链路（runMemTasks）只做 prune / summarize / dedupe —— summarize 会把对话
 *   变成记忆，但消息本体永远留在可见列表里。结果就是：攒了几百条也不会自动归档，
 *   每轮聊天都要把这几百条重复发出去。memArchiveAt 这个键当时只是"为将来预留"。
 *
 * 冷却用 memArchiveAt（累计序号水位）：归档完把水位推到当前 seq，
 * 之后要再攒够「保留数」才会触发下一次，不会每发一条消息都归档一遍。
 * 走 withMemLock 复用同一把锁，避免和 prune/summarize 并发改同一份数据。
 *
 * @returns {Promise<{ran:boolean, archived?:number, added?:number, reason?:string}>}
 */
// 单次自动归档最多收多少条（见 runArchiveNow:old 那段的说明）。
// 200 = 5 批，约十几秒；积压会在接下来几轮里自己消化完。
const AUTO_ARCHIVE_MAX = 200;

async function autoArchiveIfNeeded(charId = null) {
  // ⚠️ 角色显式传入（v1.21.24 修，审计第 20 条）：send() 冻结了 myCharId，
  // 但这批任务可能在切角色之后才轮到，读实时 curCharId 会归档错人。
  const cidA = charId || curCharId;
  if (!cidA) return { ran: false, reason: '没选角色' };
  if (S.autoArchive === false) return { ran: false, reason: '开关关着' };

  const myCharId = cidA;
  const keep = Math.max(0, Number(S.archiveKeep) || 0);
  const before = await msgs.list(myCharId);
  // 没超过保留数就什么都不做 —— 这是最常见的情况，必须放在最前面，零开销
  if (before.length <= keep) return { ran: false, reason: '没超过保留数' };

  // ⚠️ 护栏：自定义记忆把上限占满时，归档注定腾不出位置（v1.21.29 加，复审 新12）。
  //
  // 起因：两处各自的"正确设计"撞在一起 ——
  //   · dedupe 拒绝整理（不许模型动用户的记忆，allowEditMine=false 时保护 mine）
  //   · summarizeChunk 要求 room > 0（腾不出位置就别假装总结成功）
  // 但没人处理「腾位置的手段被永久拒绝」这个组合态：
  //   mine >= memLimit → dedupe return 0 → room = 0 → 抛「记忆已满」→ 归档 break。
  // 子代理四组对照实测：her=15/mine=10 归档收完 445→55，唯独 mine=25 那组停摆。
  //
  // 当前用户数据最多 10 条 mine（未达 memLimit=25 阈值），属【潜伏风险】。
  // 这里把"静默停摆"变成"可诊断状态"：不修好归档，但至少说清楚为什么。
  // ⚠️ 绝不能为此删掉 dedupe 里保护 mine 的那段 —— 那是防模型改写用户记忆的正确行为。
  try {
    // ⚠️ 用【目标角色】而不是全局 curChar（v1.21.30 修，复审新4）。
    // 同函数上面已经有 myCharId = cidA（发送时冻结的角色），
    // 而这里读全局 curChar 会在"归档跑完前切角色"时用错人的设置。
    // 对照：summarizeChunk 的写法是对的 —— (await chars.get(charId)) || curChar。
    const P0 = effSettings((await chars.get(myCharId)) || curChar, S);
    if (!P0.allowEditMine) {
      const allMem = await mem.list(myCharId);
      const mineN = allMem.filter(x => x.mine).length;
      const lim = S.memLimit || 20;
      // ⚠️ 判据要和真正干活的 room 同源（v1.21.36 修，复审 #4 —— 连续 2 轮未修）。
      //
      // 起因：真实停摆条件是 `mineN + curWritable >= lim`，而这里判的是 `mineN >= lim`。
      // mineN = lim-1 时护栏【放行】，但进到 summarizeChunk 后 room = totalCap - curWritable = 0
      // → 抛一句晦涩的「记忆已满（1/1，另有 9 条自定义记忆受保护）」。
      // 实测（memLimit=10, mine=9/ai=0）：只消化 40/120 条就卡住。
      //
      // 现在判 roomForAI - curWritable <= 0，与 summarizeChunk 的 room 完全一致。
      const curWritable = allMem.filter(x => !x.mine).length;
      const roomForAI = Math.max(0, lim - mineN);
      if (roomForAI - curWritable <= 0) {
        toast('你的「自定义记忆」占满了可写名额（自己 ' + mineN + ' 条 + 她那边 ' + curWritable + ' 条 = '
              + (mineN + curWritable) + '/' + lim + '），'
              + '归档需要腾位置但腾不出来 —— 先删几条自定义记忆再试。', 6000);
        return { ran: false, reason: '自定义记忆占满可写名额' };
      }
    }
  } catch { /* 护栏自己出错不该挡住归档 */ }
  // 防抖不靠 msgSeq 水位 —— 那个数只统计"这个 app 发出去的条数"，
  // 导入/老数据里的消息不会让它涨，用它当冷却会把归档永远挡在门外（实测踩到）。
  // 这里改成看"归档进度"：_archiving 保证同一时刻只跑一趟，
  // 而归档一次就会把未归档条数压到 keep，天然不会连着重复跑。
  if (_archiving) return { ran: false, reason: '归档进行中' };

  _archiving = true;
  try {
    // insideLock=true：runMemTasks 已经握着 _memBusy 了。
    // 第三个参数 200 = 单次自动归档上限（见 runArchiveNow 里的说明）。
    // 积压会分几轮消化掉，不会一口气跑 49 批把用户晾在那儿。
    const res = await runArchiveNow(null, true, AUTO_ARCHIVE_MAX, cidA);   // ★1：透传目标角色
    if (!res || !res.ok) return { ran: false, reason: (res && res.msg) || '归档没做成' };
    // runArchiveNow 成功时已经把 memArchiveAt 推到当前 seq 了（见函数尾部）。
    // 附带记一下"上次自动归档的时间"，纯为排查用，不参与判断。
    await kv.set('memArchiveLastAt:' + myCharId, Date.now());
    return { ran: true, archived: res.archived, added: res.added };
  } finally { _archiving = false; }
}

/**
 * 按指定角色压缩记忆（dedupeIfNeeded 绑定的是全局 curCharId，
 * 而归档可能正在处理别的角色，所以单独抽一个出来）。
 * 只管压缩，不碰节奏计数。
 */
async function dedupeFor(charId, reason = '') {
  // 薄封装：真正干活的是 dedupeIfNeeded（唯一实现，避免两份逻辑漂移）。
  // force=true 立刻跑；noTick=true 表示"别动节奏水位"，由调用方自己记账。
  // reason='makeRoom' 表示"归档腾位置"，那条路允许把记忆压得很狠（有后续写入兜底）。
  return await dedupeIfNeeded(true, charId, true, reason);
}

/**
 * 软上限裁剪：条数超了就按频次优先级丢，而不是一刀切截断。
 * 丢的顺序：once → normal → often → pinned（pinned 最后才动）。
 * 返回时保持原有顺序，只是少了末尾被丢的那些。
 */
function trimByFreq(items, limit) {
  if (items.length <= limit) return items;
  const keep = new Set(
    items.map((it, i) => ({ i, r: freqRank(it) }))
      .sort((a, b) => (b.r - a.r) || (a.i - b.i))      // 优先级高的在前，同级保持原序
      .slice(0, limit)
      .map(x => x.i)
  );
  return items.filter((_, i) => keep.has(i));
}

// ================= 世界书 =================
// 三套库，相互独立：
//   · 角色组（全局设置里的组）—— 角色【在组里】才生效；不在任何组 = 完全不受影响
//   · 单独角色 —— 只管那一个角色，和全局平行、互不影响
//   · 两者都由「是否启用世界书」总开关控制（关掉就全不注入）
//
// 匹配方式：拿【最近若干条对话文本】去撞每条目的触发词，命中就整条注入。

const WB_LOOKBACK = 6;   // 往回看几条消息（太多会让触发词长期挂着不消失）

/**
 * 世界书命中的【滞回】缓存（v1.20.20 新增，治"缓存突然从 11000 掉到 6000"）。
 *
 * 起因（2026-09-29 实测 角色Q 195 轮的真实 usage）：
 *   命中集一变，buildTurnNote 里【世界书之后】的整段就全部重算。
 *   9 个异常轮的 prompt_cache_hit_tokens 恰好停在 6784 / 6144 ——
 *   正好是"稳定前缀 + 历史 + clock + rolling"的长度，也就是世界书之前那一段。
 *   每轮白花 4000~5800 token。
 *
 * 为什么命中集会抖：匹配文本是「用户这句 + 最近 6 条」拼起来的。
 *   角色Q 有 347 个触发词，光「他」这种单字词命中面就极广。
 *   用户说 6 个字和说 20 个字，处在边界的条目就会进进出出。
 *
 * 治法：本轮命中的记下来，【下一轮继续带上】，最长留 WB_HOLD 轮。
 *   这样集合只会缓慢变化，不再一个字一个字地抖。
 *   代价：话题过去后条目还会多挂一两轮 —— 那是刻意的，省下的 token 远大于多注入的。
 *
 * ⚠️ 缓存按角色分开：切角色时不能把上一个角色的条目带过来。
 */
const WB_HOLD = 2;              // 命中后额外保留几轮
let _wbHold = { charId: null, map: new Map() };   // key = 标题，value = { title, content, left }

/** 收集某个角色当前该生效的世界书条目（已启用 + 已命中） */
/**
 * 这个 charId 生效的世界书来自哪些 id（v0.4.0）。
 *
 * 单聊就是它自己。群聊是【群自己 + 每个成员】——
 * 成员各自的组和单独条目都要在场，不然群里的人一进群就集体失忆，
 * 而用户会以为是"世界书坏了"。
 *
 * ⚠️ 顺序必须【完全确定】（群 → 成员按 memberIds 顺序）：
 *    它决定了注入顺序；顺序一抖，稳定前缀每轮都在变，前缀缓存全废。
 */
function wbEffectiveIds(charId) {
  const c = allChars.find(x => x.id === charId);
  if (!isGroup(c)) return [charId];
  return [charId].concat(groupMembers(c).map(m => m.id));
}

async function worldbookHits(charId, recentText) {
  if (S.worldbookOn === false) {
    // ⚠️ 关掉总开关时要【清空滞回缓存】（v1.21.24 修）：
    // 不清的话，关掉再打开，上次留下的条目会复活注入。
    _wbHold.map.clear();
    return [];
  }
  if (!charId) return [];
  if (_wbHold.charId !== charId) _wbHold = { charId, map: new Map() };
  const out = [];
  const hitNow = new Set();
  // ⚠️ 另建一张【全量活表】（v1.21.29 修，复审 新7）。
  //
  // 起因：下面的续期逻辑原来只从 `out`（本轮命中集）建表，而它循环的 `k`
  // 恰恰是【本轮未命中】的条目 → nowContent 恒为 undefined → 必然 delete →
  // 滞回（WB_HOLD / v.left--）【从生效过】，是空转代码。
  // 实测：aa 轮注入 A，bb 轮注入 B 且 A 立刻消失（本应再留 2 轮）。
  // 现在 push 时顺手把"存在且开着"的条目都记进 liveAll，续期从那里面取。
  // value 存【整条条目】而不是 content 快照（v1.21.51）：续期时 pos 也要回取，
  // 否则把一条从「背景」改成「临场」后，它还会按旧档位注 2 轮。
  const liveAll = new Map();
  // ⚠️ key 必须用【e.id】，不能用 title（v1.21.34 修，复审 新3）。
  //
  // 起因：两个【不同条目同名】时，liveAll / _wbHold 里互相顶掉，滞回计数被反复重置。
  // 实测（两个同名条目，keys 分别是「苹果」「香蕉」，WB_HOLD=2）：
  //   第 3 轮甲该过期却不过期；第 5 轮【从未命中过的乙】被注入。
  //
  // ⚠️ 极易触发：下面的兜底标题就是 '角色组' / '单独设定' ——
  //    任何两条没写 title 的条目都会撞名。
  const push = (entries, title) => {
    for (const e of (entries || [])) {
      if (!e || e.on === false || !e.content) continue;
      // ⚠️ 待确认的条目不注入（v0.3.1）：它的触发条件我们【没读懂】，
      //    硬注入就是"用户以为设定生效了、实际时机全错、而且不报错" —— 那比不导入更糟。
      if (e.needsReview === true) continue;
      // 常驻条目（pos === 'always'）进的是稳定前缀，见 worldbookConst（v1.21.51）
      if (e.pos === 'always') continue;
      if (!(e.keys || []).length) continue;
      const key = e.id || e.title || title;   // ← 隔离用 id；title 只用于显示
      const t = e.title || title;
      liveAll.set(key, e);
      if (hitKeys(e.keys, recentText, {
        useRegex: e.useRegex === true, excludeKeys: e.excludeKeys,
        caseSensitive: e.caseSensitive === true, wholeWords: e.wholeWords === true,
        selective: e.selective === true, secondary: e.secondary, logic: e.logic,
      })) {
        // 概率（v0.4.2.1，酒馆的 probability）：没过就这一轮不出现。
        // ⚠️ 概率命中【不进滞回表】—— 否则"50% 概率"实际会变成"中一次就连续三轮都在"，
        //    概率就成了摆设（滞回本来是给"边界条目别来回跳"用的，和概率是两件事）。
        const pr = Number.isFinite(Number(e.prob)) ? Math.max(0, Math.min(100, Number(e.prob))) : 100;
        if (pr <= 0) continue;
        if (pr < 100 && Math.random() * 100 >= pr) continue;
        hitNow.add(key);
        out.push({ title: t, content: e.content, key, pos: e.pos || '',
                   order: Number.isFinite(Number(e.order)) ? Number(e.order) : 100,
                   depth: Number.isFinite(Number(e.depth)) ? Number(e.depth) : 4,
                   noHold: pr < 100 });
      }
    }
  };
  const ids = wbEffectiveIds(charId);
  // 1) 角色组：只要它在组里，该组的条目就生效；不在任何组则不参与
  try {
    const groups = await wb.groups();
    for (const g of groups) {
      if (ids.some(id => (g.members || []).includes(id))) push(g.entries, g.name || '角色组');
    }
  } catch (e) { /* 读不到就当没有，别让聊天崩 */ }
  // 2) 单独角色：和全局平行，互不影响（群聊时是"每个成员各来一份"）
  for (const id of ids) {
    try {
      const solo = await wb.solo(id);
      if (solo) push(solo.entries, '单独设定');
    } catch (e) { /* 同上 */ }
  }
  // —— 滞回（v1.20.20）：本轮命中的续期，上一轮留下还没过期的接着带上 ——
  // 没有它时，用户说 6 个字还是 20 个字就能让边界条目进进出出，
  // 而 buildTurnNote 里世界书【之后】的整段会跟着全部重算（实测每轮多花 4000~5800 token）。
  //
  // ⚠️ 续期时【必须回库重取内容】（v1.21.24 修，审计第 11 条）。
  //
  // 起因：原来缓存的是 {title, content} 快照，续期直接 push 那份副本 ——
  // 于是改过的条目还会注 2 轮旧内容、删掉的条目照注 2 轮、
  // 关掉再开总开关（提前 return，不清缓存）旧条目还会复活。
  // 实测证据：库里已改成「他其实讨厌苹果」，注入的仍是「他喜欢红苹果」。
  //
  // 现在只缓存 title；续期时先确认这条【现在还存在、还开着】，再取当前内容。
  for (const h of out) { if (!h.noHold) _wbHold.map.set(h.key, { key: h.key, title: h.title, left: WB_HOLD }); }
  for (const [k, v] of [..._wbHold.map]) {
    if (hitNow.has(k)) continue;          // 本轮自己命中了，上面已经 push 过
    const now = liveAll.get(k);           // ← 用全量活表，不是本轮命中集
    if (now === undefined) { _wbHold.map.delete(k); continue; }   // 条目没了/关了就丢
    if (v.left <= 0) { _wbHold.map.delete(k); continue; }
    v.left--;
    out.push({ title: (v && v.title) || k, content: now.content, key: k, pos: now.pos || '',
               order: Number.isFinite(Number(now.order)) ? Number(now.order) : 100,
               depth: Number.isFinite(Number(now.depth)) ? Number(now.depth) : 4 });
  }
  // 插入顺序（v0.4.2.1）：酒馆的 order 决定同一轮里多条设定的先后。
  // 读不到 order 的一律 100 —— 和改动前"按库里的顺序"完全一致（稳定排序保证）。
  out.sort((a, b) => (Number(a.order) || 100) - (Number(b.order) || 100));
  return out;
}

/**
 * 把「按对话深度插入」的世界书条目塞进历史里（v0.4.2.1）。
 *
 * 对应酒馆的 Insertion Position = @D + Depth：那一条设定不是塞在 prompt 顶部，
 * 而是塞在第 N 条消息的位置上。原来我们把它当成"临场"糊在最后 —— 位置错了，
 * 而且不报错（用户只会觉得"这条设定没起作用"）。现在按深度真的插进去。
 *
 * @param {any[]} list    拼好的 messages（[稳定前缀, ...历史, 本轮段, ...]）
 * @param {any[]} hits    这一轮命中的、pos === 'atdepth' 的条目
 * @param {number} histLen 历史条数（深度是从【历史末尾】往上数的）
 */
function withDepthSystems(list, hits, histLen) {
  const arr = (hits || []).filter(h => h && h.content);
  if (!arr.length) return list;
  const out = list.slice();
  const base = 1 + Math.max(0, histLen);        // 稳定前缀占 1 条，之后是历史
  const byDepth = new Map();
  for (const h of arr) {
    const d = Math.max(0, Math.min(1000, Math.round(Number(h.depth) || 0)));
    if (!byDepth.has(d)) byDepth.set(d, []);
    byDepth.get(d).push(h);
  }
  // 从深到浅插，免得前面的插入把后面的下标顶偏
  for (const d of [...byDepth.keys()].sort((a, b) => b - a)) {
    const body = byDepth.get(d).map(h => '【' + h.title + '】\n' + h.content).join('\n\n');
    const content = '# 相关设定\n（这些是背景设定，供你理解世界，不必主动复述。）\n\n' + body;
    const at = Math.max(1, Math.min(out.length, base - d));
    out.splice(at, 0, { role: 'system', content });
  }
  return out;
}

/**
 * 收集某个角色【常驻】的世界书条目（pos === 'always'，v1.21.51）。
 *
 * 和 worldbookHits 的分工：那些靠触发词命中、每轮可能不同 —— 只能进「本轮段」，
 * 进了稳定前缀就等于每轮让缓存失效。常驻条目每轮都在、内容不变，所以能进稳定前缀，
 * 她也会把它当铁律（见 persona.js 的 buildStablePrompt）。
 *
 * ⚠️ 因此输出【必须只取决于库里的内容】：同一个库要给出同样的结果。
 *    不能掺时间、随机数、命中集 —— 掺了前缀缓存就没了。
 */
async function worldbookConst(charId) {
  if (S.worldbookOn === false || !charId) return [];
  const out = [];
  const take = (entries, title) => {
    for (const e of (entries || [])) {
      if (!e || e.on === false || !e.content) continue;
      if (e.needsReview === true) continue;   // 同上：待确认的不注入
      if (e.pos !== 'always') continue;
      out.push({ title: e.title || title, content: e.content, key: e.id || title, pos: 'always' });
    }
  };
  // 顺序必须稳定（组顺序 → 组内顺序 → 单独角色），否则前缀每轮都在变。
  // 群聊同理：群在前、成员按 memberIds 顺序在后（见 wbEffectiveIds）。
  const ids = wbEffectiveIds(charId);
  try {
    const groups = await wb.groups();
    for (const g of groups) {
      if (ids.some(id => (g.members || []).includes(id))) take(g.entries, g.name || '角色组');
    }
  } catch (e) { /* 读不到就当没有，别让聊天崩 */ }
  for (const id of ids) {
    try {
      const solo = await wb.solo(id);
      if (solo) take(solo.entries, '单独设定');
    } catch (e) { /* 同上 */ }
  }
  return out;
}

/**
 * 小说模式专用的世界书取用（v0.5.2.5，只读、不碰滞回）。
 *
 * 为什么另写一个而不直接调 worldbookHits：
 *   worldbookHits 会写 _wbHold（续期表），小说侧调一次就会把聊天侧「这条还能留两轮」
 *   的计数打乱 —— 聊天和小说是两条线，不能共用一张滞回表。
 *
 * 为什么还要它：
 *   worldbookConst 只取 pos === 'always'。那张 39 条世界书的大卡 pos 全是空，
 *   一条常驻都没有 → 小说底色里「这个世界的底色」整块是空的。这些条目是靠
 *   「你是谁 / 能力 / 水 / 地下室」这类提问触发，而开戏时没有对话可匹配。
 *   这里用【场景卡自己写的字】（地点、时间、导演指令）去匹配一遍，
 *   填了「地下室」就能带出地下室那条 —— 有就赚，没有不影响别的块。
 */
async function worldbookSceneHits(charId, text) {
  if (S.worldbookOn === false || !charId || !text) return [];
  const out = [];
  const seen = new Set();
  const scan = (entries, title) => {
    for (const e of (entries || [])) {
      if (!e || e.on === false || !e.content) continue;
      if (e.needsReview === true) continue;
      if (e.pos === 'always') continue;              // 常驻已由 worldbookConst 取走
      if (!(e.keys || []).length) continue;
      const key = e.id || e.title || title;
      if (seen.has(key)) continue;
      if (!hitKeys(e.keys, text, {
        useRegex: e.useRegex === true, excludeKeys: e.excludeKeys,
        caseSensitive: e.caseSensitive === true, wholeWords: e.wholeWords === true,
        selective: e.selective === true, secondary: e.secondary, logic: e.logic,
      })) continue;
      seen.add(key);
      out.push({ title: e.title || title, content: e.content, key });
    }
  };
  const ids = wbEffectiveIds(charId);
  try {
    const groups = await wb.groups();
    for (const g of groups) if (ids.some(id => (g.members || []).includes(id))) scan(g.entries, g.name || '角色组');
  } catch (e) { /* 读不到就当没有 */ }
  for (const id of ids) {
    try { const solo = await wb.solo(id); if (solo) scan(solo.entries, '单独设定'); } catch (e) { /* 同上 */ }
  }
  return out;
}

/**
 * 触发词命中判定：任意一个触发词出现在文本里就算命中（不区分大小写）。
 *
 * v0.4.0 补两条（都是酒馆本来就有的语义）：
 *   · useRegex —— V3 的 use_regex / V2 的 useRegex。触发词当【正则】用，
 *     不是当字面量。规范明确：正则写坏了就【当它不命中】（不能当字面量硬匹配，
 *     那会让一条写着 ^雾.*湖$ 的条目在正文里出现 "^雾" 时才触发）。
 *   · excludeKeys —— V3 的 @@exclude_keys 装饰器。出现了这些词就【不命中】。
 *     放在最前面判：排除优先于命中。
 *
 * v0.4.2.1 又补三条（都是酒馆本来就有的语义，导进来必须真的照做）：
 *   · selective / secondary / logic —— 二次筛选：主键命中之后再看二次键，
 *     logic 0=任一 1=非全部 2=无一 3=全部（酒馆的 Selective Logic 四档）
 *   · caseSensitive —— 区分大小写
 *   · wholeWords —— 整词匹配。【只对纯 ASCII 触发词生效】：
 *     酒馆官方文档明确警告"整词匹配对中文日文有害，建议关闭"，
 *     所以含中文的触发词一律退回子串匹配 —— 那才是用户想要的行为。
 *
 * @param {string[]} keys
 * @param {string} text
 * @param {{useRegex?:boolean, excludeKeys?:string[], caseSensitive?:boolean, wholeWords?:boolean,
 *          selective?:boolean, secondary?:string[], logic?:number}} [opt]
 */
function hitKeys(keys, text, opt) {
  if (!text) return false;
  const raw = String(text);
  const o = opt || {};
  const cs = o.caseSensitive === true;          // 区分大小写（酒馆 caseSensitive）
  const hay = cs ? raw : raw.toLowerCase();
  const one = (k) => {
    const kk = String(k == null ? '' : k).trim();
    if (!kk) return false;
    if (o.useRegex === true) {
      // 正则只认「能编出来」的；编不出来按规范当不命中
      try { return new RegExp(kk, cs ? '' : 'i').test(raw); } catch { return false; }
    }
    const p = cs ? kk : kk.toLowerCase();
    // ⚠️ 单字中文触发词必须落在【中文字边界】上才算命中（0.5.9.25 / R47 项 3）。
    //
    // 起因：410 图鉴 1740 个 keys 里有 40 个是单字（神 / 觉 / 心 / 空 / 月 / 雪…），
    //   子串命中把「神社」「秦心」「灵乌路空」全算成命中 —— 黑谷山女最近 14 条文本
    //   命中了 7 条跟她毫无关系的条目，每轮白灌几百字。
    //
    // ⚠️ 为什么不用 wholeWords：本函数下面那条对【含非 ASCII 的触发词一律退回子串匹配】
    //   （酒馆官方文档警告整词匹配对中日文有害）。实测：
    //     hitKeys(['神'], '她去神社了', {wholeWords:true}) → true   ← 空转
    //   所以治这个病不能靠 wholeWords，只能自己判边界。
    //
    // 判据：命中位置前后【都不是汉字】。「：紫。」「神。」「心，」命中；
    //   「紫色的裙子」「神社」「秦心」不命中。
    //   代价：「紫的伞」「我是神」也不命中（前一个字是汉字）—— 这是有意的，往【少命中】偏：
    //   漏一条设定的代价远小于每轮白灌几百字。放宽成「一侧非汉字」会让「紫色的裙子」也命中，
    //   那正好是这次要治的病。410 条里 keys 全部 ≤1 字的条目是【0 条】，
    //   每个含单字 key 的条目都还有更长的 key，不靠单字也能被召回。
    //
    // 只对【单个汉字】生效：⑨ 这种单字符非汉字照旧子串匹配（它没有歧义）。
    if (kk.length === 1 && /[\u4e00-\u9fff]/.test(kk)) {
      const esc1 = kk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      try {
        return new RegExp('(^|[^\\u4e00-\\u9fff])' + esc1 + '([^\\u4e00-\\u9fff]|$)', cs ? '' : 'i').test(raw);
      } catch { return hay.includes(p); }
    }
    if (o.wholeWords !== true) return hay.includes(p);
    // ⚠️ 整词匹配只对【纯 ASCII】的触发词生效（v0.4.2.1）。
    //    起因：酒馆官方文档明确写着"整词匹配对中文日文有害，建议关闭" ——
    //    中日文没有词边界，\b 在中文里【一定会判错】：要么整句不命中（条目全躺尸），
    //    要么靠正则引擎的容错胡乱命中。凡是含非 ASCII 字符的触发词，一律退回子串匹配。
    if (!/^[\x00-\x7F]+$/.test(kk)) return hay.includes(p);
    const esc2 = kk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      return new RegExp('(^|[^A-Za-z0-9_])' + esc2 + '([^A-Za-z0-9_]|$)', cs ? '' : 'i').test(raw);
    } catch { return hay.includes(p); }
  };
  // 排除词优先：命中了一个就不看了
  for (const x of (o.excludeKeys || [])) {
    const xx = String(x == null ? '' : x).trim();
    if (xx && hay.includes(cs ? xx : xx.toLowerCase())) return false;
  }
  const primary = keys.some(one);
  if (!primary) return false;
  // 二次筛选（酒馆的 selective + keysecondary，v0.4.2.1 起真的照做）。
  // 语义照抄酒馆：主键命中之后，再看二次键满不满足 selectiveLogic。
  if (o.selective === true && Array.isArray(o.secondary) && o.secondary.length) {
    const n = o.secondary.filter(one).length;
    switch (o.logic) {
      case 1: return n < o.secondary.length;      // NOT_ALL：不是全都命中
      case 2: return n === 0;                     // NOT_ANY：一个都没命中
      case 3: return n === o.secondary.length;    // AND_ALL：全都命中
      default: return n > 0;                      // AND_ANY（酒馆默认）
    }
  }
  return true;
}


// ================= 世界书 · 界面 =================
// 用户要的流程：
//   设置抽屉 → 世界书 → [总开关] + [全局设置] + [单独角色]
//   全局设置 → 一组组的角色组（未入组的角色不受影响）
//   点组名 → 编辑该组条目；点「组列自定义」→ 弹窗改成员/组名（可删组）
//   单独角色 → 弹窗选角色 → 编辑该角色的独立条目

let _wbTimer = null;   // 输入防抖（组名/条目内容）

/** 抽屉菜单项（点击后跳到对应界面）*/
// t / s 存的是 i18n 的 key，渲染时过一遍 t()。
//
// v1.21.61 重排：原来只有「全部设置」和「我的相关设定」两个入口 ——
// 前者把什么都塞进去（越滚越长），后者点进去其实也是设置页，等于两个入口指同一个地方。
// 现在按「管她的」和「管你的」分开：
//   全局设置 = 接口 / 描写与表达 / 写字台 / 记忆管理 / 联网搜索 / 已记住的事 / 时段划分
//   我的设置 = 我的头像 / 外观 / 数据 / 角色卡
const DRAWER_ITEMS = [
  { k: 'worldbook', ico: '📖', t: 'drawer.worldbook', s: 'drawer.worldbook.s' },
  { k: 'chars',     ico: '☰', t: 'drawer.chars',     s: '' },
  { sep: true },
  { k: 'settings',  ico: '⚙', t: 'drawer.global',    s: 'drawer.global.s' },
  { k: 'mine',      ico: '👤', t: 'drawer.mine',      s: 'drawer.mine.s' },
  // 连接（R4）：和「全局设置 / 我的设置」同级，不塞进全局设置页。
  // 用户的原话是「单独加一个设置入口，点设置就能看到」。
  { k: 'connect',   ico: '🔗', t: 'drawer.connect',   s: 'drawer.connect.s' },
  { sep: true },
  { k: 'read',      ico: '📜', t: 'drawer.read',      s: 'drawer.read.s' },
  { sep: true },
  // 小说层（v0.5.2）：故意不是「小说」这个标签页 —— 只有「开一场戏」和「书架」两个动作，
  // 因为一场戏是写出来的，不是逛出来的。
  { k: 'scene',     ico: '✒', t: 'drawer.scene',     s: 'drawer.scene.s' },
  { k: 'shelf',     ico: '📚', t: 'drawer.shelf',     s: 'drawer.shelf.s' },
  { sep: true },
  { k: 'about',     ico: 'ⓘ', t: 'drawer.about',     s: 'drawer.about.s' },
];

function renderDrawerMenu() {
  const box = $('drawer-menu');
  if (!box) return;
  box.innerHTML = DRAWER_ITEMS.map((it, i) => {
    if (it.sep) return '<div class="drawer-sep"></div>';
    // 阅读模式那一项要显示【当前状态】（进 / 出），否则点完菜单关掉，
    // 用户看不出自己刚才切进了什么模式，也不知道再点一次能回去。
    const label = it.k === 'read' ? t(_reading ? 'drawer.read.off' : 'drawer.read') : t(it.t);
    return '<button class="drawer-item" data-wb-drawer="' + it.k + '">'
      + '<span class="di-ico">' + it.ico + '</span>'
      + '<span>' + label + '</span>'
      + (it.s ? '<span class="di-sub">' + t(it.s) + '</span>' : '')
      + '</button>';
  }).join('');
  box.querySelectorAll('[data-wb-drawer]').forEach(btn => {
    btn.onclick = async () => {
      const k = btn.dataset.wbDrawer;
      if (k === 'worldbook') { await renderWorldbook(); showView('worldbook'); }
      else if (k === 'settings') { bindSettings(); showView('settings'); }
      else if (k === 'chars') { await renderCharList(); showView('chars'); }
      // 「我的设置」和「全局设置」是同一批 DOM，所以还是 bindSettings()；
      // 只是显示哪个 view 不同。
      else if (k === 'mine') { bindSettings(); showView('mine'); }
      // 连接（R5）：只渲染入口，不触发任何网络
      // R13：桌面端把这一项接管成「本机桥」（让别人连我 + 让 agent 连我）。
      // 和上面 inj/psyledger 同一个模式：发一个【可取消】的事件，谁接谁 preventDefault。
      // 手机端没有监听者 —— defaultPrevented 恒为 false，走的是和改造前一模一样的两步。
      else if (k === 'connect') {
        const ev = new CustomEvent('mxj:open-bridge', { cancelable: true });
        window.dispatchEvent(ev);
        if (ev.defaultPrevented) return;
        renderConnect(); showView('connect');
      }
      else if (k === 'about') { renderAbout(); showView('about'); }
      // 阅读模式（v0.5.1.5）：同一项进出，菜单上直接写现在是哪个状态
      else if (k === 'read') { showView('chat'); await setReading(!_reading); }
      // 小说层（v0.5.2）
      else if (k === 'scene') { showView('chat'); await openSceneModal(); }
      else if (k === 'shelf') { await openShelf(); }
    };
  });
}

// 桌面端右栏的「设置」面板在极端情况下会拿到一个空的 #drawer-menu（见
// desktop-view.js 的 paintSettings 兜底注释）。它发这个事件让这里补画一次 ——
// 手机端没有发送方，这个监听永远不触发。
window.addEventListener('mxj:render-menu', () => { renderDrawerMenu() });

function openDrawer() {
  // 拉抽屉 = 他要去看别的了（v0.5.1.7）：自动串联先停，
  // 别在他挑设置、翻角色的时候还在后面一段一段地扣 token。
  cancelChain('自动续写已停');
  renderDrawerMenu(); showView('drawer');
}

// ---------- 连接（R5 / R7 / 门2）----------
// 三样东西，三种生命周期（docs/跨端约定.md 第八节「凭证」）：
//   host      localStorage mxj.sync.host     这台设备记住的电脑地址
//   syncKey   localStorage mxj.sync.key      长期凭证，30 天，**绝不进 kv**
//   配对码    内存 _pairToken                一次性、5 分钟、用完即弃
//
// ⚠️ syncKey 为什么不能进 kv：kv 会被「导出全部数据」带走 —— 用户把备份发给别人、
//    传到新手机，凭证就跟着聊天记录走了。和 §七 的 prefer 是同一个坑。
// ⚠️ 配对码为什么连 localStorage 都不进：它 5 分钟就废，存下来只剩一份过期凭证。
// ⚠️ 用的是 localStorage 不是 SessionStorage：手机 App 关掉再开还要记得这台电脑。
const CONN_HOST_KEY = 'mxj.sync.host';
const CONN_KEY_KEY = 'mxj.sync.key';
// 上一次同步是不是「减量版」。必须一直留在状态行 —— 两端数据不一致这件事
// 只在同步那一刻弹一次就消失，等于没说；完整同步成功才清掉。
const CONN_PARTIAL_KEY = 'mxj.sync.partial';

let _pairToken = '';

function connKeyRec() {
  try {
    const raw = localStorage.getItem(CONN_KEY_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function connPartialRec() {
  try {
    const raw = localStorage.getItem(CONN_PARTIAL_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function connHostRec() {
  try {
    const raw = localStorage.getItem(CONN_HOST_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

/**
 * 扫码插件。www/ 是裸 ESM、没有打包步骤，所以【不能 import npm 包】——
 * Capacitor 运行时会把它注入到 window.Capacitor.Plugins 上，只能这么取。
 * 浏览器里打开页面时拿不到，调用方要按「不可用」处理。
 */
function connScanPlugin() {
  const c = window.Capacitor;
  return (c && c.Plugins && c.Plugins.BarcodeScanner) || null;
}

/** 从配对链接里只取 host:port。token 是一次性的、5 分钟就废，不取也不落盘。 */
function connParseHost(v) {
  try {
    const u = new URL(String(v || '').trim());
    if ((u.protocol === 'http:' || u.protocol === 'https:') && u.searchParams.has('t') && u.host) return u.host;
  } catch { /* 不是 URL 就是没配对码 */ }
  return '';
}

/**
 * 同一条配对链接里的 token。
 * ⚠️ 只进内存（_pairToken），【绝不落 localStorage】—— 它 5 分钟就废、用一次就作废，
 *    存下来只会留下一份过期凭证；而且明文 HTTP 的凭证不该进本地存储。
 * ⚠️ 每同步一次就要重新扫一次：持久 syncKey 是桌面端的事（见 docs/跨端约定.md §八）。
 */
function connParseToken(v) {
  try {
    const u = new URL(String(v || '').trim());
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.searchParams.get('t') || '';
  } catch { /* 不是 URL 就没有 token */ }
  return '';
}

/** 记住 host:port，刷新状态。成功返回 true。粘贴和扫码共用这一条路。 */
function connRemember(v) {
  const host = connParseHost(v);
  if (!host) { toast(t('connect.bad-url'), 3200); return false; }
  _pairToken = connParseToken(v);   // 只在内存里活到下一次同步
  try {
    localStorage.setItem(CONN_HOST_KEY, JSON.stringify({ host, at: Date.now() }));
    const inp = $('conn-url');
    if (inp) inp.value = '';   // 整条链接不留着 —— 那个 token 已经不值钱了
    renderConnect();
    toast(t('connect.remembered').replace('{host}', host), 3600);
    return true;
  } catch { toast(t('connect.fail'), 2400); return false; }
}

/** 调原生扫描器。取消是最常见的分支，不能当错误报。 */
async function connScanNow(plugin) {
  let raw = '';
  try {
    const r = await plugin.scan();
    const b = (r && r.barcodes && r.barcodes[0]) || null;
    raw = (b && b.rawValue) || '';
  } catch (e) {
    // ⚠️ 三种失败必须分开报：用户取消、没给相机权限、其它。
    //    混成一句「这不是配对码」会把人引去怀疑二维码，而真因在系统权限里
    //    —— 这是复核时用假插件跑出来的（拒绝了权限却看到「这不是配对码」）。
    //    code / errorMessage 一起拼进来：Capacitor 插件 reject 的是 { code, message }，
    //    有些分支只有 code（PERMISSION_DENIED / SCAN_CANCELED），有的干脆扔字符串。
    const msg = [e && e.code, e && e.message, e && e.errorMessage, e].filter(Boolean).join(' ');
    let key = 'connect.scan-failed';
    if (/cancel/i.test(msg)) key = 'connect.scan-cancelled';
    else if (/permission|denied|deny|not allowed|not authorized|camera/i.test(msg)) key = 'connect.scan-no-permission';
    toast(t(key), 2600);
    return;
  }
  if (!raw) { toast(t('connect.scan-failed'), 2600); return; }
  connRemember(raw);
}

// ── 同步留痕（v0.5.9.19，R35 §三 D3 / R38 §四①）─────────────────────────
//
// 背景：2026-12-11 用户报了一次「同步失败」，然后【什么记录都没有】——
//   桌面端日志每次启动清空，手机端那句只显示三秒，用户也没截图。
//   于是那件事到现在定不了性（Q3 结案：数据不存在，不再追）。
//   所以这不是调试代码，是要补的能力：下次失败必须留下能读的东西。
//
// 为什么不用 dlog：dlog 是纯内存 200 条环形（diag.js 的 RING），关掉 App 就空。
//   而这类情形是「几周后」才来问 —— 那时进程重启过 N 次，当事人早不在了。
//   dlog 照记（它是「此刻的现场」），这里专门留【跨进程】的那一份。
//
// 为什么是 10 条而不是 1 条：R36 §五 建议只留最后一条，怕它变成第二个 dlog。
//   但 §四 第 5 条要求把「本地角色数 / 合并后角色数」记在这份记录里，
//   而且要能看出「上次同步是什么时候、成没成」。10 条够看出模式，
//   又不至于让人以为它是日志 —— 一次同步只占一行。
//
// ⚠️ 不进 kv：kv 会被同步走，两端会互相污染日志。
// ⚠️ url 只记固定路径 /mxj/sync，【不带任何凭证】：配对码在 query 里，
//    而这份记录是要被用户复制出来贴到群里的。
const SYNC_LOG_KEY = 'mxj.sync.log';
const SYNC_LOG_MAX = 10;

function syncLogPush(rec) {
  try {
    const old = JSON.parse(localStorage.getItem(SYNC_LOG_KEY) || '[]');
    const arr = Array.isArray(old) ? old : [];
    arr.push(rec);
    while (arr.length > SYNC_LOG_MAX) arr.shift();
    localStorage.setItem(SYNC_LOG_KEY, JSON.stringify(arr));
  } catch { /* 留痕失败不许把同步本身带崩 */ }
}

function syncLogAll() {
  try {
    const a = JSON.parse(localStorage.getItem(SYNC_LOG_KEY) || '[]');
    return Array.isArray(a) ? a : [];
  } catch { return []; }
}

/** 诊断页用：拼成几行纯文本。用户不用截图，下次打开就能看。 */
function syncLogText() {
  const arr = syncLogAll();
  if (!arr.length) return '同步记录：还没有（这个版本起才会记）';
  const two = (n) => String(n).padStart(2, '0');
  const stamp = (t) => {
    const d = new Date(t);
    return two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds());
  };
  const lines = arr.slice().reverse().map((r) => {
    const bits = [];
    if (r.status) bits.push('HTTP ' + r.status);
    if (r.charsLocal != null) bits.push('本地角色 ' + r.charsLocal);
    if (r.charsMerged != null) bits.push('合并后 ' + r.charsMerged);
    if (r.charsLocal != null && r.charsMerged != null && r.charsLocal !== r.charsMerged) bits.push('⚠ 角色数不一致');
    if (r.msgsTotal) bits.push('消息 ' + (r.partial ? r.msgsSent + '/' : '') + r.msgsTotal);
    if (r.why) bits.push(String(r.why).slice(0, 120));
    return stamp(r.at) + '  ' + (r.ok ? '成功' : '【失败】') + '  ' + (r.cred === 'key' ? '凭证头' : '配对码') + '  ' + bits.join(' · ');
  });
  return '同步记录（最近 ' + arr.length + ' 条，新的在上）：\n' + lines.join('\n');
}

/**
 * 同步一次：手机推 PC。契约见 docs/跨端约定.md 第八节。
 *
 * 凭证两条路（§八「凭证」）：
 *   有 syncKey → POST /mxj/sync + 头 X-MXJ-Sync-Key   （长期，30 天）
 *   只有配对码 → POST /mxj/sync?t=<pairToken>          （一次性，配对成功那一发）
 * 两个都给时桌面端以 header 为准、?t= 不消耗。
 *
 * ⚠️ PC 不替手机写库，merged 必须自己 applyDelta（§八「响应」原话）。
 */
async function connSyncNow() {
  const rec = connHostRec();
  const keyRec = connKeyRec();
  const hasKey = !!(keyRec && keyRec.key);
  const setSt = (v) => {
    const el = $('conn-sync-status');
    if (!el) return;
    el.textContent = v;
    el.classList.toggle('hidden', !v);
  };
  if (!rec || !rec.host) { toast(t('connect.sync-no-pair'), 3200); return; }
  if (!hasKey && !_pairToken) { toast(t('connect.sync-need-token'), 3800); return; }

  const btn = $('btn-conn-sync');
  if (btn) btn.disabled = true;
  setSt(t('connect.sync-running'));

  // 这几个在 try 里赋值，但 catch 里也要能读到（失败要留痕，而且要说清楚发了几条）。
  // ⚠️ 别挪回 try 里面 —— 挪回去 catch 就看不见 local/total，记录会退化成一行「失败了」。
  let local = null;
  let sent = 0;
  let total = 0;
  let partial = false;
  let res = null, data = null;

  /** 记一条同步结果。res/data 缺省时按当前状态取（catch 里可能一个都没有）。 */
  const logSync = (okk, why, statusOverride) => syncLogPush({
    at: Date.now(),
    ok: !!okk,
    // ⚠️ catch 那条路要传 0：网络层抛错时 res 里可能还留着【上一次】分支赋的 413
    //    （减量分支先把 res 置成 {status:413} 再去 post 的），照抄 res 会记成「HTTP 413」——
    //    用户按这个去查 413，永远查不到真正的原因（Q3 就是这么丢的）。
    status: statusOverride != null ? statusOverride : ((res && res.status) || 0),
    url: '/mxj/sync',
    why: why ? String(why).slice(0, 200) : '',
    cred: hasKey ? 'key' : 'pair',
    charsLocal: local && Array.isArray(local.chars) ? local.chars.length : null,
    charsMerged: (okk && data && data.merged && Array.isArray(data.merged.chars)) ? data.merged.chars.length : null,
    msgsSent: sent,
    msgsTotal: total,
    partial: !!partial,
  });

  // 发一次。带哪个凭证由闭包里的 hasKey 决定 —— 配对那一发之后 hasKey 会变，所以
  // 不能把 header 写死在函数外面。
  const post = async (snap) => {
    const headers = { 'Content-Type': 'application/json' };
    let url = 'http://' + rec.host + '/mxj/sync';
    if (hasKey) headers['X-MXJ-Sync-Key'] = keyRec.key;
    else url += '?t=' + encodeURIComponent(_pairToken);
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ snapshot: snap }) });
    const data = await res.json().catch(() => null);
    return { res, data };
  };

  /** 快照里一共多少条消息。⚠️ snapshot() 的返回值里【没有 total】，只能自己数。 */
  const countMsgs = (snap) => {
    let n = 0;
    const m = (snap && snap.msgs) || {};
    for (const cid of Object.keys(m)) n += ((m[cid] || []).length);
    return n;
  };
  /**
   * 粗估这份快照的 JSON 字节数。
   * ⚠️ 为什么要在 stringify 之前估：超大库（十万条量级）直接 JSON.stringify 会先 OOM，
   *    根本走不到 413 —— 那就永远进不了减量分支，用户看到的是一行崩掉的堆栈。
   *    按 UTF-8 三字节/中文 + 每条固定开销估，只用来决定「别发全量」，不需要准。
   */
  const approxBytes = (snap) => {
    let n = 0;
    const m = (snap && snap.msgs) || {};
    for (const cid of Object.keys(m)) {
      for (const x of (m[cid] || [])) n += ((x && x.content ? String(x.content).length : 0) * 3) + 160;
    }
    return n;
  };
  // 桌面端上限 32MB 字节。留 8MB 余量给 charset、其他字段和估算误差。
  const UPLOAD_CAP = 24 * 1024 * 1024;
  // 全量快照的【条数】上限（v0.5.9.4）：超过就压根不读全库，直接进减量分支。
  // 依据是实测的峰值：3 万条时 getAll 占 13.3MB、峰值约 72MB，256MB 堆下不会炸；
  // 按 10 万条线性推是 97MB / 峰值 240MB，会撞 256MB 堆。卡在 3 万是留一倍余量。
  const FULL_SNAPSHOT_MAX = 30000;

  try {
    // 动态 import：sync-core 与 db.js 是同一套逻辑，两端跑同一个文件（§八 最后一条）
    const S = await import('./sync-core.js');

    // ⚠️ v0.5.9.4：先拿【轻量总量】，再决定要不要读全库。
    //    原来的顺序是「snapshot({}) 全读进来 → countMsgs 数条数 → approxBytes 估大小」——
    //    估值发生在读完【之后】，OOM 保护等于没有：十万条时 snapshot 自己就先撑爆了，
    //    根本走不到 if (approxBytes > CAP) 那一行。
    //    allIds() 只取 key 不取记录（十万条也只是几十万个短字符串），它的长度【就是】总数，
    //    所以原来「为了拿一个 M 把全库读一遍」的事也一并省掉了。
    const allIdList = await msgs.allIds().catch(() => null);
    total = allIdList ? allIdList.length : 0;
    sent = total;
    // local / res / data / partial 已在函数顶部声明 —— 留痕要用，catch 里也读得到。

    if (total > FULL_SNAPSHOT_MAX) {
      // 条数已经过线：直接进减量分支，连 snapshot({}) 都不调
      res = { status: 413 };
      data = null;
    } else {
      local = await S.snapshot({});
      // 条数没过线但内容太大（超长消息）：仍然按字节估一道
      if (approxBytes(local) > UPLOAD_CAP) {
        res = { status: 413 };
        data = null;
      } else {
        ({ res, data } = await post(local));
      }
    }

    // 413：body 超过桌面端上限。门3 修好之后 token 不再被消耗，所以这里能真重试。
    // ⚠️ 减量必须【说出来】：只发最近 N 条、更早的留在手机上，这个状态不能沉默，
    //    也不能只在 toast 里闪一下 —— 两端数据不一致是持续的，提示也得持续。
    if (res.status === 413) {
      for (const n of [400, 100, 20]) {
        local = await S.snapshot({ limit: n });
        sent = countMsgs(local);
        ({ res, data } = await post(local));
        if (res.status !== 413) { partial = true; break; }
      }
    }

    if (res.status === 401) {
      const err = String((data && data.error) || '');
      // 两种 401 是两回事，混成一句会让人去重扫不该扫的东西。
      if (/syncKey/i.test(err)) {
        localStorage.removeItem(CONN_KEY_KEY);   // 废凭证必须真删，留着只会一直 401
        setSt(t('connect.sync-expired'));
        toast(t('connect.sync-expired'), 4200);
        // 401 这两支是【最可能真实发生】的失败（配对码过期 / 已经用过一次），
        // 而 Q3 那次查不下去的很可能就在这一类里 —— 不记的话它们仍然无痕（R38 §四①）。
        logSync(false, '401 长期凭证过期或已被撤销' + (err ? '：' + err : ''));
      } else {
        _pairToken = '';
        setSt(t('connect.sync-badtoken'));
        toast(t('connect.sync-badtoken'), 4200);
        logSync(false, '401 配对码无效或已用过' + (err ? '：' + err : ''));
      }
      return;   // 不自动重试：拿废凭证刷只会一直 401，而且「等一会儿自己好」是错的预期
    }

    if (!res.ok || !data || !data.ok) {
      const why = (data && (data.hint || data.error)) || ('HTTP ' + res.status);
      const line = t(res.status === 413 ? 'connect.sync-too-big' : 'connect.sync-failed').replace('{why}', why);
      setSt(line); toast(line, 4200);
      logSync(false, why);
      return;
    }

    // 配对那一发会把长期凭证带回来。存住，之后就走 header，不用再扫。
    if (data.syncKey) {
      localStorage.setItem(CONN_KEY_KEY, JSON.stringify({
        key: String(data.syncKey),
        at: Date.now(),
        expiresAt: Number(data.syncKeyExpiresAt) || 0
      }));
    }
    // 带 ?t= 发出去的那一版，桌面端已经把它消耗掉了 —— 本地不能再留着当有效凭证。
    // （正常情况下响应还会带 syncKey，但别把「清掉旧凭证」寄托在别人记得返回字段上。）
    if (!hasKey) _pairToken = '';

    // 三条硬规矩都在 applyDelta 里：只写差异、只删 tombstone 点名的、addMany 一个事务
    const stats = await S.applyDelta(local, data.merged);

    if (partial) {
      localStorage.setItem(CONN_PARTIAL_KEY, JSON.stringify({ sent, total, at: Date.now() }));
      const line = t('connect.sync-partial').replace('{sent}', String(sent)).replace('{total}', String(total));
      setSt(line); toast(line, 5200);
    } else {
      localStorage.removeItem(CONN_PARTIAL_KEY);   // 完整同步成功，两端重新一致
      const line = t('connect.sync-done')
        .replace('{add}', String(stats.msgsAdded || 0))
        .replace('{del}', String(stats.msgsDeleted || 0))
        .replace('{kv}', String(stats.kvWritten || 0));
      setSt(line); toast(line, 3600);
    }
    // 成功也记一条：§四 第 5 条要的就是「本地角色数 vs 合并后角色数」这一对，
    // 而且有了成功记录，用户才看得出「上次同步是什么时候」。
    logSync(true, '');
  } catch (e) {
    const why = String((e && e.message) || e);
    const line = t('connect.sync-failed').replace('{why}', why);
    setSt(line); toast(line, 3400);
    logSync(false, why, 0);   // 0 = 网络层抛错，不是任何 HTTP 状态
  } finally {
    renderConnect();   // 按钮的 disabled 要跟着 key / token 的状态走
  }
}

function renderConnect() {
  const rec = connHostRec();
  const keyRec = connKeyRec();
  const hasKey = !!(keyRec && keyRec.key);
  const st = $('conn-status');
  if (st) {
    st.textContent = !(rec && rec.host)
      ? t('connect.not')
      : (hasKey ? t('connect.connected').replace('{host}', rec.host)
                : t('connect.remembered').replace('{host}', rec.host));
  }
  const back = $('btn-connect-back');
  if (back) back.onclick = () => goBack();
  const save = $('btn-conn-save');
  if (save) save.onclick = () => {
    const v = (($('conn-url') && $('conn-url').value) || '').trim();
    if (!v) { toast(t('connect.need-url'), 2400); return; }
    connRemember(v);
  };
  // 扫码：没有插件就 disabled + 一行原因，不做「点了没反应」的按钮
  const plugin = connScanPlugin();
  const scan = $('btn-conn-scan');
  const why = $('conn-scan-why');
  if (scan && why) {
    scan.disabled = !plugin;
    scan.onclick = plugin ? () => { connScanNow(plugin); } : null;
    why.textContent = plugin ? '' : t('connect.scan-unavailable');
    why.classList.toggle('hidden', !!plugin);
  }
  // 同步（R7 / 门2）：没有 host、或既没 syncKey 也没配对码 → disabled + 一行原因。
  // 和第 1 条同一套规矩 —— 不做「点了没反应」的按钮。
  const syncBtn = $('btn-conn-sync');
  const syncWhy = $('conn-sync-why');
  if (syncBtn && syncWhy) {
    const hasHost = !!(rec && rec.host);
    const canSync = hasHost && (hasKey || !!_pairToken);
    syncBtn.disabled = !canSync;
    syncBtn.onclick = canSync ? () => { connSyncNow(); } : null;
    const reason = !hasHost ? t('connect.sync-no-pair')
                 : ((hasKey || _pairToken) ? '' : t('connect.sync-need-token'));
    syncWhy.textContent = reason;
    syncWhy.classList.toggle('hidden', !reason);
  }
  // 上一次同步是减量版 → 状态行【一直】显示，直到完成一次完整同步。
  // 只在 toast 里闪一下等于没说：两端数据不一致是持续状态，不是一次性事件。
  const syncSt = $('conn-sync-status');
  if (syncSt && !(syncSt.textContent || '').trim()) {
    const p = connPartialRec();
    if (p && p.total) {
      syncSt.textContent = t('connect.sync-partial').replace('{sent}', String(p.sent)).replace('{total}', String(p.total));
      syncSt.classList.remove('hidden');
    }
  }
}

// ---------- 世界书总览 ----------
async function renderWorldbook() {
  const on = S.worldbookOn !== false;
  const box = $('s-wb-on');
  if (box) box.checked = on;
  // ⚠️ 关着的时候【不再把入口置灰】（v0.4.1.3）。
  //    起因（用户实测）：导入世界书报了"已导入 1 个角色组"，但关着总开关时
  //    这两个入口是 disabled、点了一点反应都没有，用户的原话是「提示导入成功了但没显示」——
  //    其实是根本进不去。管理界面和"是否注入"是两件事：关着也该能看、能改。
  const eg = $('wb-entry-group');
  if (eg) eg.classList.toggle('disabled', !on);
  // 关着时在入口上方插一条醒目提示（原来只有开关下面一行小字，导入完看不到东西也不知道为什么）
  const anchor = eg || $('s-wb-on');
  let warn = $('wb-off-warn');
  if (!on && anchor && anchor.parentNode) {
    if (!warn) {
      warn = document.createElement('div');
      warn.id = 'wb-off-warn';
      warn.className = 'wb-off-warn';
      anchor.parentNode.insertBefore(warn, anchor);
    }
    warn.innerHTML = '世界书总开关<b>关着</b> —— 下面这些设定一条都不会注入。要用就先把上面的开关打开。';
  } else if (warn) warn.remove();
  // 副标题：让用户不点进去也知道有多少东西
  try {
    const gs = await wb.groups();
    const sub = $('wb-global-sub');
    if (sub) sub.textContent = gs.length ? (gs.length + ' 个角色组') : '还没建角色组';
    const ss = await wb.soloAll();
    const s2 = $('wb-solo-sub');
    if (s2) s2.textContent = ss.length ? (ss.length + ' 个角色有单独设定') : '给某一个角色单独写设定';
    // 搜索入口的副标题（v0.5.6.3）：全库条目总数。这两个 getAll 上面的副标题本来就要，
    // 顺手累加，不额外读一次库。
    // ⚠️ solo 要按 charId 去重 —— 搜索是按 charId 只认第一条的，
    //    两边算法不一致的话这里报的数会大于实际能搜到的条数，用户会以为丢了东西。
    let n = 0;
    for (const g of gs) n += (g.entries || []).length;
    const seenChar = new Set();
    for (const s of ss) {
      if (seenChar.has(s.charId)) continue;
      seenChar.add(s.charId);
      n += (s.entries || []).length;
    }
    const s3 = $('wb-search-sub');
    if (s3) s3.textContent = n ? ('共 ' + n + ' 条') : '搜标题 / 触发词 / 正文';
  } catch (e) { /* 读不到不影响打开页面 */ }
}

// ---------- 全局设置：角色组列表 ----------
async function renderWbGroups() {
  const box = $('wb-group-list');
  if (!box) return;
  let gs = [];
  try { gs = await wb.groups(); } catch (e) { gs = []; }
  if (!gs.length) {
    box.innerHTML = '<div class="wb-group-empty">还没有角色组。<br>点下面的按钮建一个，把同一批角色放进去。</div>';
    return;
  }
  box.innerHTML = gs.map(g => {
    const n = (g.members || []).length;
    const en = (g.entries || []).length;
    const names = (g.members || []).map(id => {
      const c = allChars.find(x => x.id === id);
      return c ? c.name : null;
    }).filter(Boolean);
    const preview = names.length ? names.slice(0, 4).join('、') + (names.length > 4 ? ' 等' : '') : '（没有成员）';
    return '<div class="wb-group" data-wb-g="' + esc(g.id) + '">'
      + '<div class="wg-body">'
      +   '<div class="wg-name">' + esc(g.name || '未命名') + '</div>'
      +   '<div class="wg-meta">' + n + ' 人 · ' + en + ' 条 · ' + esc(preview) + '</div>'
      + '</div>'
      + '<button class="wg-custom" data-wb-custom="' + esc(g.id) + '">组列自定义</button>'
      + '</div>';
  }).join('');
  // 点组名（整行，但避开自定义按钮）→ 进条目编辑
  box.querySelectorAll('.wb-group').forEach(row => {
    row.onclick = async (e) => {
      if (e.target.closest('[data-wb-custom]')) return;   // 自定义按钮自己处理
      await openWbEntries(row.dataset.wbG);
    };
  });
  box.querySelectorAll('[data-wb-custom]').forEach(b => {
    b.onclick = (e) => { e.stopPropagation(); openGroupEditor(b.dataset.wbCustom); };
  });
  bindGroupDrag(box);
}

// ---------- 长按拖动排序 ----------
// 交互：长按 500ms 进入"拖动模式"（本人抬起 + 边框高亮 + 轻微放大），
// 然后手指上下移动换位置；松手保存顺序。
//
// 为什么要长按才拖：直接拖会和"点一下进编辑"打架 —— 手指稍微一动就被判成拖动，
// 用户根本点不进组里。长按把两种意图分开，是移动端列表排序的通行做法。
let _drag = null;        // { el, ghostY, ids, startY }

function bindGroupDrag(box) {
  const rows = [...box.querySelectorAll('.wb-group')];
  rows.forEach(row => {
    let timer = null;
    let armed = false;        // 已进入拖动模式
    let startY = 0;
    let moved = false;

    const clear = () => { clearTimeout(timer); timer = null; };

    const beginArm = (y) => {
      if (armed) return;
      armed = true;
      startY = y;
      moved = false;
      row.classList.add('dragging');
      if (navigator.vibrate) { try { navigator.vibrate(12); } catch (e) {} }
    };

    const endDrag = async () => {
      clear();
      if (!armed) return;
      armed = false;
      row.classList.remove('dragging');
      document.querySelectorAll('.wb-group.drag-over').forEach(x => x.classList.remove('drag-over'));
      const ids = [...box.querySelectorAll('.wb-group')].map(x => x.dataset.wbG);
      if (moved) {
        try { await wb.reorderGroups(ids); toast('顺序已保存', 1600); }
        catch (e) { toast('保存顺序失败：' + ((e && e.message) || e), 3200); }
      }
    };

    // 长按计时：touchstart / pointerdown 都挂（不同 WebView 触发情况不同）
    const onDown = (e) => {
      if (e.target.closest('[data-wb-custom]')) return;   // 「组列自定义」按钮不参与拖动
      const y = (e.touches && e.touches[0] ? e.touches[0].clientY : e.clientY) || 0;
      startY = y;
      clear();
      // 进入拖动模式后把 move/up 挂到 document —— 挂在行自身上，
      // 鼠标/手指一移出行范围事件就断了，"拿起来放不下"（实测踩到）
      timer = setTimeout(() => {
        beginArm(y);
        document.addEventListener('mousemove', docMove);
        document.addEventListener('mouseup', docUp);
        document.addEventListener('touchmove', docMove, { passive: false });
        document.addEventListener('touchend', docUp);
        document.addEventListener('touchcancel', docUp);
      }, 500);
    };
    const docMove = (e) => { onMove(e); };
    const docUp = () => {
      document.removeEventListener('mousemove', docMove);
      document.removeEventListener('mouseup', docUp);
      document.removeEventListener('touchmove', docMove);
      document.removeEventListener('touchend', docUp);
      document.removeEventListener('touchcancel', docUp);
      endDrag();
    };

    const onMove = (e) => {
      const y = (e.touches && e.touches[0] ? e.touches[0].clientY : e.clientY) || 0;
      if (!armed) {
        // 还没进拖动模式就滑动了 → 当作滚动页面，取消长按
        if (Math.abs(y - startY) > 10) clear();
        return;
      }
      e.preventDefault && e.preventDefault();
      moved = true;
      // 找手指落在哪一行上，把它和当前行换位。
      // ⚠️ 用"最近的一行"而不是"严格在行矩形内" —— 手指在行与行的间隙、
      //    或者拖过了最后一行的一半、拖到列表外面时，严格判定会一个都命中不了，
      //    表现就是"能拿起来但放不下去"（实测踩到）。
      const others = [...box.querySelectorAll('.wb-group')].filter(x => x !== row);
      let target = null, best = Infinity;
      for (const o of others) {
        const r = o.getBoundingClientRect();
        const mid = r.top + r.height / 2;
        const d = Math.abs(y - mid);
        if (d < best) { best = d; target = o; }
      }
      // 只有手指确实靠近某一行（在它上下半个行高之内）才换位，避免远处乱跳
      if (target && best < 90) {
        const r1 = row.getBoundingClientRect();
        const r2 = target.getBoundingClientRect();
        if (r1.top < r2.top) target.after(row); else target.before(row);
      }
      document.querySelectorAll('.wb-group.drag-over').forEach(x => x.classList.remove('drag-over'));
      row.classList.add('drag-over');
    };

    row.addEventListener('touchstart', onDown, { passive: true });
    row.addEventListener('mousedown', onDown);
    // 没进入拖动模式时的滑动 = 滚动列表，在 onMove 里会取消长按
    row.addEventListener('touchmove', onMove, { passive: false });
  });
}

// ---------- 弹窗：选角色（新建组 / 组列自定义 共用同一个） ----------
// ★ 两处复用同一个弹窗组件，只是标题和初始选中不同（用户明确要求）
//   opts = { title, name, selected:[charId], onOk(name, ids), onDelete }
/**
 * querySelector 的「随便给我什么」版本。
 * ⚠️ 纯粹为了消类型噪音：JSDoc 下 querySelector 一律返回 Element，
 *    而 extraHtml 里的控件要读 value / checked / files —— 每个都标注一遍太吵。
 * @returns {any}
 */
function qs(root, sel) { return root ? root.querySelector(sel) : null; }

/**
 * getElementById 的「随便给我什么」版本。同上：读弹窗控件时用它，
 * 免得每个 .value / .checked 都要标注一次类型。
 * @returns {any}
 */
function elv(id) { return document.getElementById(id); }

function openCharPicker(opts) {
  const o = opts || {};
  let sel = new Set(o.selected || []);
  // ⚠️ excludeGroups（v0.4.0）：建群 / 改群成员时不能把另一个"群"选进来。
  //    群不是人 —— 选进来之后人设里会出现一段名单文本，世界书也会串味，
  //    而且没有任何报错，用户只会觉得"她怎么怪怪的"。
  const list = (o.excludeGroups ? allChars.filter(c => !isGroup(c)) : allChars).slice();
  if (!list.length) { toast('还没有角色，先去建一个'); return; }
  const rows = list.map(c => {
    const on = sel.has(c.id);
    // ⚠️ id 也要 esc（v0.3.1 复查发现）：导入备份时角色是【整条原样入库】的
    // （见 importData 里的 chars.put(c)），文件里的 id 不一定是本机 uid() 生成的。
    // 不转义的话，一个带引号的 id 就能把 data-pk="…" 这个属性【提前闭合】，
    // 后面跟的东西会被当成新属性解析 —— 这是本项目 HTML 里唯一没走 esc 的用户数据。
    return '<div class="pick-row' + (on ? ' on' : '') + '" data-pk="' + esc(c.id) + '">'
      + '<span class="pk-box">✓</span>'
      + '<span class="pk-name">' + esc(c.name) + '</span>'
      // 齿轮 = 二级设置（v0.4.1.1）：点进"她在这个群里是什么样"。
      // 没传 onMemberCfg 的调用方（普通选人）不画它，免得出现一个点了没反应的图标。
      + (o.onMemberCfg ? '<span class="pk-gear" data-cfg="' + esc(c.id) + '">⚙</span>' : '')
      + '</div>';
  }).join('');
  // 复用通用 modal：它有 modal-title / modal-text / modal-ok / modal-cancel
  const m = $('modal');
  $('modal-title').textContent = o.title || '选择角色';
  $('modal-ok').textContent = o.okText || '确定';
  $('modal-cancel').textContent = '取消';
  $('modal-text').innerHTML =
    '<button class="pick-all" id="pk-all">全选</button>'
    + '<div class="pick-list" id="pk-list">' + rows + '</div>'
    + '<label class="field" style="margin-bottom:0"><span>' + esc(o.pickName || '组列名称') + '</span>'
    + '<input type="text" id="pk-name" placeholder="' + esc(o.namePlaceholder || '比如：周末茶会') + '" value="' + esc(o.name || '') + '"></label>'
    // extraHtml（v0.4.1）：群聊要在同一个弹窗里再放两个字段（这个群是怎么回事 / 小说式一幕）。
    // 刻意不给它单独做一页 —— 那个页面的复杂度是后面几期的事，现在先把该有的入口接上。
    + (o.extraHtml || '')
    + (o.onDelete ? '<button class="danger-btn" id="pk-del" style="margin-top:14px">' + esc(o.delText || '删除这个组') + '</button>' : '');
  m.classList.remove('hidden');

  const allBtn = $('pk-all');
  const syncAll = () => {
    allBtn.textContent = (sel.size === list.length && list.length) ? '取消全选' : '全选';
  };
  syncAll();
  // 全选/全不选：同一个按钮切换（用户明确要求）
  allBtn.onclick = () => {
    if (sel.size === list.length) sel.clear();
    else list.forEach(c => sel.add(c.id));
    document.querySelectorAll('#pk-list .pick-row').forEach(r => {
      r.classList.toggle('on', sel.has(r.dataset.pk));
    });
    syncAll();
  };
  document.querySelectorAll('#pk-list .pick-row').forEach(r => {
    r.onclick = () => {
      const id = r.dataset.pk;
      if (sel.has(id)) sel.delete(id); else sel.add(id);
      r.classList.toggle('on', sel.has(id));
      syncAll();
    };
  });
  // 齿轮：进"她在本群的设置"。stopPropagation 是必须的 ——
  // 不然点齿轮会顺带把这个人从群里勾掉/勾上（父行有点击处理器）。
  document.querySelectorAll('#pk-list .pk-gear').forEach((el) => {
    const gEl = /** @type {any} */ (el);
    gEl.onclick = (ev) => {
      ev.stopPropagation();
      if (o.onMemberCfg) o.onMemberCfg(gEl.dataset.cfg, sel);
    };
  });
  // onRendered：extraHtml 里那些控件要在这里接线（openCharPicker 不管它们）
  if (o.onRendered) { try { o.onRendered($('modal-text')); } catch (e) { console.error('[选人弹窗] onRendered 出错：', e); } }
  const done = (v) => {
    m.classList.add('hidden');
    $('modal-ok').onclick = null;
    $('modal-cancel').onclick = null;
    if (allBtn) allBtn.onclick = null;
    return v;
  };
  $('modal-cancel').onclick = () => done(false);
  $('modal-ok').onclick = async () => {
    const nm = ($('pk-name').value || '').trim();
    if (!nm) { toast('先给它起个名字吧'); return; }
    const ids = [...sel];
    const box = $('modal-text');   // 第三个参数：调用方要读 extraHtml 里那几个字段
    done(true);
    if (o.onOk) await o.onOk(nm, ids, box);
  };
  const delBtn = $('pk-del');
  if (delBtn && o.onDelete) {
    delBtn.onclick = async () => {
      done(true);
      await o.onDelete();
    };
  }
}

// ---------- 新建角色组 ----------
function openGroupCreator() {
  openCharPicker({
    title: '新建角色组', name: '', selected: [],
    onOk: async (nm, ids) => {
      // ⚠️ 新建组要给它一个 order（v1.21.32 修，复审 #10）——
      // 起因：db.js 的 wb.groups() 把 order 非数字【按 0 算】，于是新组永远排最前：
      //   已有 组一(1)/组二(2)/组三(3) → 新建「新组X」→ 新组X, 组一, 组二, 组三。
      // 这与 v1.21.24 修过的 reorderGroups 是同一根因的漏网之鱼（那次只修了拖拽路径）。
      const _gs = await wb.groups();
      const _maxOrder = _gs.reduce((m, g) => Math.max(m, Number(g.order) || 0), 0);
      await wb.putGroup({ id: uid(), name: nm, members: ids, entries: [], createdAt: Date.now(), order: _maxOrder + 1 });
      await renderWbGroups();
      // ⚠️ 必须刷新小字（v1.21.24 修，审计第 12 条）：
      // 改建组/删组那两处都调了，就新建这处漏了 ——
      // 库里已有 1 个组，小字仍显示"还没建角色组"，退回去看还是旧数字。
      await refreshWbSubs();
      toast('已建「' + nm + '」，点它进去写内容', 2600);
    },
  });
}

// ---------- 组列自定义（改成员 + 改组名 + 删组）----------
async function openGroupEditor(gid) {
  const g = await wb.group(gid);
  if (!g) { toast('这个组不在了'); return; }
  openCharPicker({
    title: '组列自定义', name: g.name || '', selected: g.members || [],
    onOk: async (nm, ids) => {
      await wb.putGroup({ ...g, name: nm, members: ids });
      await renderWbGroups();
      await refreshWbSubs();      // ⚠️ 必须刷新：世界书总览页的小字要跟着变
      toast('已更新', 2000);
    },
    onDelete: async () => {
      const ok = await confirmBox('删除角色组',
        '<p>把「' + esc(g.name || '未命名') + '」和它里面的 <b>' + (g.entries || []).length + ' 条</b>设定一起删掉？</p>'
        + '<p>角色本身不受影响，只是这个组没了。</p>', '删除');
      if (!ok) return;
      await wb.delGroup(gid);
      await renderWbGroups();
      await refreshWbSubs();      // 同上：不刷的话退回总览页还显示旧数字（用户报过）
      toast('已删除');
    },
  });
}

// ---------- 条目编辑：一组 / 一个角色 共用 ----------
// ctx = { kind:'group'|'solo', id }  → id 是组 id 或 charId
let _wbCtx = null;

async function wbLoadEntries(ctx) {
  if (ctx.kind === 'group') {
    const g = await wb.group(ctx.id);
    return g ? (g.entries || []) : [];
  }
  const s = await wb.solo(ctx.id);
  return s ? (s.entries || []) : [];
}

async function wbSaveEntries(ctx, entries) {
  if (ctx.kind === 'group') {
    const g = await wb.group(ctx.id);
    if (!g) return;
    await wb.putGroup({ ...g, entries });
  } else {
    const s = await wb.solo(ctx.id);
    await wb.putSolo({ id: s ? s.id : uid(), charId: ctx.id, entries });
  }
}

// ================= 世界书 · 全库搜设定条目（v0.5.6.3）=================
//
// 为什么要有：1996 条分散在 4 个角色组 + 33 份单独设定里，列表顺序只是导入顺序，
// 想找一条设定只能一条条翻。⚠️ 这是【查库】，不是查 DOM —— 和聊天搜索同一条规矩
// （见 runChatSearch 上面那段注释）：世界书列表没有分页也没有虚拟化，DOM 过滤走不通。
//
// 三个字段一起搜：title / keys / content。
// 只搜标题会漏 —— 用户记不住 15 字的标题，记得的是「隙间」这个触发词；
// 只搜正文也会漏 —— 触发词写了、正文没提的条目（实测「隙间」11 条里有 5 条是这种）。
//
// 范围是【全库】，不是当前打开的那一份：
// ST / NovelAI 的世界书搜索都只在当前那一本里（ST 切库还会清空搜索框），
// 因为它们一次只用一本。这份数据不一样 —— 同一个角色的设定可能在「组」和「单独」两处
// （实测「西行寺幽幽子」这个名字下有 196 条和 35 条两份），按册搜必然漏。
let _wbSrc = null;           // 全库缓存。进搜索页读一次；返回搜索页时清掉重读
let _wbLast = null;          // 上一轮结果（展开按钮要用）
let _wbExpanded = new Set(); // 已展开的份（_wbLast.groups 的下标）
let _wbSeq = 0;              // 竞态闸：打字快过查询时只认最后一次
let _wbSearchTimer = 0;
const WB_GATE_LINES = 300;   // 首屏行数闸
const WB_PER_GROUP = 30;     // 每份首屏条数

/** 读出全库。一次 getAll 拿整条记录，entries 是内嵌的 —— 读全库和读一份的序列化量一样。 */
async function wbSearchUnits() {
  if (_wbSrc) return _wbSrc;
  let gs = [], ss = [];
  try { gs = await wb.groups(); } catch (e) { gs = []; }
  try { ss = await wb.soloAll(); } catch (e) { ss = []; }
  const units = [];
  for (const g of gs) {
    units.push({ kind: 'group', oid: g.id, name: g.name || '未命名',
                 total: (g.entries || []).length, entries: g.entries || [] });
  }
  // 一个角色【可能有多条】solo 记录（历史原因，见 db.js 的 solo()）。
  // openWbSolo 走的是 solo() = 只认第一条，所以这里也必须只认第一条 ——
  // 否则会搜到一份点进去根本不存在的条目。
  const seen = new Set();
  for (const s of ss) {
    if (seen.has(s.charId)) continue;
    seen.add(s.charId);
    const c = allChars.find(x => x.id === s.charId);
    units.push({ kind: 'solo', oid: s.charId, name: c ? c.name : '已删除的角色',
                 total: (s.entries || []).length, entries: s.entries || [] });
  }
  _wbSrc = units;
  return units;
}

/** 一条条目命中哪儿了。返回 null = 没命中。
 *  段位 1=标题 2=触发词 3=只有正文。它同时决定【排序】和【这一行显示什么】。 */
function wbHitInfo(e, ql) {
  const title = String(e.title || '');
  const content = String(e.content || '');
  const keys = (Array.isArray(e.keys) ? e.keys : []).map(k => String(k));
  const tHit = title.toLowerCase().includes(ql);
  const kHit = keys.filter(k => k.toLowerCase().includes(ql));
  const cHit = content.toLowerCase().includes(ql);
  if (!tHit && !kHit.length && !cHit) return null;
  return { seg: tHit ? 1 : (kHit.length ? 2 : 3), tHit: tHit, kHit: kHit, cHit: cHit };
}

/** 片段：前后各留 20 字，换行压成空格。
 *  ⚠️ 不能直接复用 searchSnippet —— 它用大小写敏感的 indexOf，而这里判命中用的是
 *     toLowerCase。两边不一致就会出现「判了命中、片段却是空」的空白行。
 *     全库有 8 条的 keys 带拉丁字母，大小写差一个就中招。 */
function wbSnippet(text, q) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  const i = flat.toLowerCase().indexOf(String(q).toLowerCase());
  if (i < 0) return flat.slice(0, 60);   // 兜底：不该走到，但绝不给空行
  const a = Math.max(0, i - 20), b = Math.min(flat.length, i + q.length + 20);
  return (a > 0 ? '…' : '') + flat.slice(a, b) + (b < flat.length ? '…' : '');
}

/** 高亮。和 searchHl 只差一点：大小写不敏感（配 wbSnippet）。
 *  故意手写循环而不是拿 q 拼正则 —— 用户输入里的 . * ( ) 都是正则元字符，
 *  拼进去要么炸要么误配，转义函数又会多一个要维护的正则。 */
function wbHl(text, q) {
  const s = esc(text);
  const e = esc(q);
  if (!e) return s;
  const ls = s.toLowerCase(), le = e.toLowerCase();
  let out = '', i = 0;
  for (;;) {
    const k = ls.indexOf(le, i);
    if (k < 0) { out += s.slice(i); break; }
    out += s.slice(i, k) + '<mark>' + s.slice(k, k + e.length) + '</mark>';
    i = k + e.length;
  }
  return out;
}

/** 跑一轮搜索。返回 { q, groups, total }。
 *  groups 的顺序是写死的：最高段位 → 命中数降序 → oid 升序。
 *  最后一级只为了让「同样的输入永远得到同样的顺序」—— 没有它，同段位同命中数的两份
 *  谁在前取决于引擎，验收就没法判。 */
async function wbSearchRun(q) {
  const ql = String(q).toLowerCase();
  const units = await wbSearchUnits();
  const groups = [];
  let total = 0;
  for (const u of units) {
    const rows = [];
    for (let i = 0; i < u.entries.length; i++) {
      const info = wbHitInfo(u.entries[i], ql);
      if (!info) continue;
      rows.push({ e: u.entries[i], idx: i, seg: info.seg, tHit: info.tHit, kHit: info.kHit });
    }
    if (!rows.length) continue;
    total += rows.length;
    let best = 3;
    for (const r of rows) if (r.seg < best) best = r.seg;
    groups.push({ u: u, rows: rows, best: best });
  }
  groups.sort((a, b) => a.best - b.best
                        || b.rows.length - a.rows.length
                        || (a.u.oid < b.u.oid ? -1 : a.u.oid > b.u.oid ? 1 : 0));
  // 组内：段位 → 保持 hits 原顺序（Array.sort 是稳定的，不额外加键）
  for (const g of groups) g.rows.sort((a, b) => a.seg - b.seg);
  return { q: String(q), groups: groups, total: total };
}

/** 一行结果。三段都不许空白 —— 实测过：「隙间」11 条里有 5 条的正文根本不含这个词
 *  （只命中触发词），「灵梦」那 11 条空白则全部来自标题命中。照搬 searchSnippet 就是空行。 */
function wbRowHtml(r, q, gi) {
  let body;
  if (r.seg === 1) {
    body = wbHl(r.e.title, q);                       // 标题最长 15 字，整个显示，不截
  } else if (r.seg === 2) {
    // 只列【命中的那几个】触发词。全库最多的那条有 34 个 key，全列就是一堵墙。
    body = r.kHit.map(k => wbHl(k, q)).join(' · ');
  } else {
    body = wbHl(wbSnippet(r.e.content, q), q);
  }
  const off = r.e.on === false;
  const rev = r.e.needsReview === true;
  const tag = (rev ? '<span class="wbs-tag rev">待确认</span>' : '')
            + (off ? '<span class="wbs-tag">已关闭</span>' : '');
  return '<div class="wbs-row" data-g="' + gi + '" data-id="' + esc(r.e.id || '')
       + '" data-idx="' + r.idx + '">' + tag + body + '</div>';
}

/** 渲染一屏结果。 */
function wbRender(res) {
  const box = $('wbs2-results');
  const meta = $('wbs2-meta');
  if (!box) return;
  _wbLast = res;
  if (!res.total) {
    if (meta) meta.textContent = '';
    box.innerHTML = '<div class="sys-line">没搜到「' + esc(res.q) + '」</div>';
    return;
  }
  if (meta) meta.textContent = '共 ' + res.total + ' 条 / ' + res.groups.length + ' 份';
  // 首屏：按份累计 min(30, 该份命中数)，放不下就【停】—— 不跳过、不切半份。
  // 为什么不跳过：用户看到的应该是「最相关的前 N 份」，连续可读；
  // 跳过会让相关度更低的份插进来，页面上的份序变得不可预期。
  let lines = 0, shown = 0;
  for (const g of res.groups) {
    const take = Math.min(WB_PER_GROUP, g.rows.length);
    if (lines + take > WB_GATE_LINES) break;
    lines += take; shown++;
  }
  const truncated = shown < res.groups.length;
  const scroller = box.closest('main');
  const keepTop = scroller ? scroller.scrollTop : 0;
  let html = '';
  for (let gi = 0; gi < shown; gi++) {
    const g = res.groups[gi];
    const rows = _wbExpanded.has(gi) ? g.rows : g.rows.slice(0, WB_PER_GROUP);
    // 组头必须带「共 M 条」：全库有三对同名设定（小恶魔 / 射命丸文 / 西行寺幽幽子
    // 各有两份），只写名字会让人以为列表出错、或者以为点进去能看全。
    html += '<div class="wbs-group">'
      + '<div class="wbs-head">'
      +   '<span class="wbs-name">' + esc(g.u.name) + '</span>'
      +   '<span class="wbs-kind"> · ' + (g.u.kind === 'group' ? '角色组' : '单独设定') + '</span>'
      +   '<span class="wbs-count">命中 ' + g.rows.length + ' 条 / 共 ' + g.u.total + ' 条</span>'
      + '</div>'
      + rows.map(r => wbRowHtml(r, res.q, gi)).join('');
    const rest = g.rows.length - rows.length;
    // ⚠️ 触发闸时【一律不给展开】：点一下就从 30 条变整份，闸等于没设。
    //    这时候用户要的是「换个词」，不是「把这一份翻开」。
    if (rest > 0 && !truncated) {
      html += '<button class="wbs-more" data-g="' + gi + '">还有 ' + rest + ' 条 · 展开</button>';
    }
    html += '</div>';
  }
  if (truncated) {
    html += '<div class="wbs-foot">只列了最相关的前 ' + shown + ' 份 —— 加个字会更快</div>';
  }
  box.innerHTML = html;
  if (scroller && keepTop) scroller.scrollTop = keepTop;
  // 行点击 = 跳过去看 + 高亮，不直接开编辑弹窗
  box.querySelectorAll('.wbs-row').forEach(el => {
    el.onclick = () => {
      const g = _wbLast && _wbLast.groups[Number(el.dataset.g)];
      if (!g) return;
      const id = el.dataset.id || '';
      const idx = Number(el.dataset.idx);
      if (g.u.kind === 'group') openWbEntries(g.u.oid, id || null, idx);
      else openWbSolo(g.u.oid, id || null, idx);
    };
  });
  box.querySelectorAll('.wbs-more').forEach(b => {
    b.onclick = () => {
      _wbExpanded.add(Number(b.dataset.g));
      if (_wbLast) wbRender(_wbLast);
    };
  });
}

/** 总开关关着的时候，搜到的每一条都不生效 —— 主页有提示，这一页也得有。 */
function wbSearchWarn() {
  const w = $('wbs2-warn');
  if (!w) return;
  if (S.worldbookOn === false) {
    w.style.display = '';
    w.innerHTML = '世界书总开关<b>关着</b> —— 下面搜到的条目一条都不会注入。要用就回上一层把开关打开。';
  } else {
    w.style.display = 'none';
    w.innerHTML = '';
  }
}

/** 读输入框 → 跑 → 渲染。 */
async function wbSearchRender() {
  const box = $('wbs2-results');
  const inp = $('wbs2-input');
  if (!box) return;
  wbSearchWarn();
  const q = String(inp ? inp.value : '').trim();
  if (q.length < SEARCH_MIN) {
    _wbLast = null; _wbExpanded = new Set();
    const meta = $('wbs2-meta');
    if (meta) meta.textContent = '';
    box.innerHTML = '<div class="sys-line">输入至少 ' + SEARCH_MIN + ' 个字</div>';
    return;
  }
  const my = ++_wbSeq;
  let res;
  try { res = await wbSearchRun(q); } catch (e) { return; }
  if (my !== _wbSeq) return;                 // 输入已经变了，这一轮作废
  if (!_wbLast || _wbLast.q !== q) _wbExpanded = new Set();
  wbRender(res);
}

/** 从世界书主页进来：全新一页（输入框清空、缓存重读）。 */
async function openWbSearch() {
  _wbSrc = null;
  _wbExpanded = new Set();
  _wbLast = null;
  const inp = $('wbs2-input');
  if (inp) inp.value = '';
  await wbSearchRender();
  showView('wbsearch');
}

/** 从搜索结果跳到某一条：等过渡动画走完再滚。
 *  ⚠️ 必须在 showView 之后调用，且自己等 150ms —— 在 transform 动画中途
 *  scrollIntoView 会算错位置（表现是「有时候准、有时候差半屏」）。
 *  先例就是 jumpToChatMsg 里那句一模一样的 setTimeout(150)。 */
async function wbJumpInto(target, entryId, entryIdx) {
  if (!target) return;
  let el = null;
  if (entryId) {
    const hit = Array.from(target.querySelectorAll('[data-wb-id]'))
      .find(x => x.dataset.wbId === entryId);
    if (hit) el = hit;
  }
  if (!el && Number.isInteger(entryIdx) && entryIdx >= 0) {
    el = target.querySelector('[data-wb-e="' + entryIdx + '"]');
  }
  if (!el) return;                           // 找不到就不定位、不报错
  await new Promise(r => setTimeout(r, 150));
  el.scrollIntoView({ block: 'center' });
  el.classList.add('wb-flash');
  setTimeout(() => el.classList.remove('wb-flash'), 1200);
}

/**
 * 把一个酒馆（SillyTavern）预设 JSON 描述成人能看的样子。
 *
 * 这一步本身【只解析、只展示】，一个字符都不执行 —— 外面来的文件不该
 * 直接改你每一轮的提示词和显示。
 *
 * 但 v0.4.0 起，展示页上多了两个【用户自己点】的转换动作：
 *   ① 把预设里的正则收进「酒馆正则」—— 收进来之后由用户逐条开关；
 *   ② 把某一段提示词转成世界书条目 / 人设补充 —— 用户自己挑哪一段有用。
 * 这两条都要点一下才发生，预设本身仍然不会自己生效。
 *
 * ⚠️ 红线（v0.4.0 真的执行了，所以这条必须写死在这里）：
 *    正则只作用于【副本】—— 构建提示词 / 渲染显示。
 *    绝不改存档原文。见 stregex.js 头上那段。
 *
 * @param {any} data 解析后的预设 JSON（外面来的，字段名有历史包袱，不设死类型）
 * @returns {{ok: boolean, reason?: string, html: string, summary: string}}
 */
function describeStPreset(data) {
  if (!data || typeof data !== 'object') {
    return { ok: false, reason: '不是一个 JSON 对象', html: '', summary: '' };
  }
  const prompts = Array.isArray(data.prompts) ? data.prompts : [];
  const regs = (data.extensions && Array.isArray(data.extensions.regex_scripts))
    ? data.extensions.regex_scripts : [];
  if (!prompts.length && !regs.length) {
    return { ok: false, reason: '里面既没有 prompts 也没有 regex_scripts，不像是酒馆预设', html: '', summary: '' };
  }
  // 外面来的字符串一律过这里 —— 它要进 innerHTML
  // ⚠️ 顺序：先截断，再 esc —— 反过来的话 300 字符的刀会把结尾的实体切断
  //    （…&amp; 被切成 …&am），屏幕上就显示出一个字面量 "&am"。
  //    预设里的正则很容易超过 300 字符，正好踩这个。
  const cut = (s) => esc(String(s == null ? '' : s).slice(0, 300));
  const name = data.name || data.preset_name || '(没写名字)';
  let h = '<div class="stp-head">' + cut(name) + '</div>';
  h += '<div class="stp-row">提示词段：<b>' + prompts.length + '</b> 段'
     + (regs.length ? '　正则：<b>' + regs.length + '</b> 条' : '') + '</div>';
  if (regs.length) {
    // v0.4.0：这些正则现在【收得进来】了。收进来之后由用户逐条开关，
    // 而且只作用于副本（提示词 / 屏幕），存档原文一个字不动 —— 所以可以放心给按钮。
    h += '<div class="stp-warn">这些正则可以收进来，之后在「酒馆正则」里<b>逐条开关</b>。'
      + '它们只改<b>送进模型的提示词</b>和<b>屏幕上的字</b>，不动你的聊天记录。</div>'
      + '<button class="ghost-btn" id="stp-add-regs">把这 ' + regs.length + ' 条正则收进来</button>';
    for (const r of regs) {
      const where = [];
      if (r.promptOnly) where.push('只改送进去的提示词');
      if (r.markdownOnly) where.push('只改屏幕上显示的字');
      if (!where.length) where.push('提示词和显示都改');
      if (r.disabled) where.push('（这份预设里它是关着的）');
      h += '<div class="stp-rule">'
        + '<div class="stp-rule-name">' + cut(r.scriptName || '(没写名字)') + '</div>'
        + '<div class="stp-line"><span>找</span><code>' + cut(r.findRegex) + '</code></div>'
        + '<div class="stp-line"><span>换成</span><code>' + cut(r.replaceString) + '</code></div>'
        + '<div class="stp-where">' + cut(where.join(' · ')) + '</div>'
        + '</div>';
    }
  }
  if (prompts.length) {
    // ⚠️ 提示词段是【给酒馆的模板引擎】用的，搬过来语义对不上 —— 所以本软件
    //    不做"整套执行"，只让用户自己挑哪一段有用，转成世界书条目或人设补充。
    //    这样他不用理解酒馆的模板语义，也能把预设里真正值钱的东西搬过来。
    h += '<div class="stp-sub">提示词段（最多列 20 段，可单独转出来）</div>';
    for (let i = 0; i < Math.min(prompts.length, 20); i++) {
      const q = prompts[i];
      const body = String(q.content == null ? '' : q.content).trim();
      h += '<div class="stp-rule">'
        + '<div class="stp-rule-name">' + cut(q.name || q.identifier || '(没写名字)')
        + ' <span class="stp-where">' + cut(q.role || 'system') + '</span></div>'
        + (body ? '<div class="stp-line"><span>内容</span><code>' + cut(body) + '</code></div>' : '')
        + (body
            ? '<div class="srx-tags">'
              + '<button class="srx-del" data-sp-wb="' + i + '">转成世界书条目</button>'
              + '<button class="srx-del" data-sp-persona="' + i + '">转成人设补充</button>'
              + '</div>'
            : '<div class="stp-where">这一段是空的，没东西可转</div>')
        + '</div>';
    }
    if (prompts.length > 20) h += '<div class="stp-more">…还有 ' + (prompts.length - 20) + ' 段</div>';
  }
  const summary = '看完了：' + prompts.length + ' 段提示词'
    + (regs.length ? '、' + regs.length + ' 条正则' : '')
    + '。要用的自己点按钮收进去。';
  return { ok: true, html: h, summary };
}
// ============================================================
//  酒馆聊天记录导入（v0.4.0）
// ============================================================
//
// 为什么单独做这条：酒馆用户的行李里，角色卡能重下、世界书能重下，
// 【聊天记录没了就是没了】。原来把一个 .jsonl 拖进来只会得到「文件格式不对」。
//
// ⚠️ 说话的人【不猜】、导进谁【不猜】—— 两件事都摆在预览里让用户自己认。
//    猜错等于把几百条对话安到错的人头上，而且他不会发现。

let _stChatParsed = null;

/**
 * 单选的选角色弹窗。
 * 不复用 openCharPicker：那个是给"建角色组"用的，必填组名、还能全选，
 * 拿来挑一个人会逼用户给一次性的东西起名字。
 */
function pickOneChar(title) {
  return new Promise(resolve => {
    const list = allChars.slice();
    if (!list.length) { toast('还没有角色，先去建一个'); resolve(null); return; }
    const m = $('modal');
    $('modal-title').textContent = title || '导进哪个角色';
    $('modal-ok').textContent = '就这个';
    $('modal-cancel').textContent = '取消';
    $('modal-text').innerHTML = '<p class="hint-text" style="margin:0 0 10px">导入会<b>接在现有聊天记录后面</b>，不会删掉已有的。</p>'
      + '<div class="pick-list" id="pk-list">'
      + list.map(c => '<div class="pick-row" data-pk="' + esc(c.id) + '">'
          + '<span class="pk-box">✓</span><span class="pk-name">' + esc(c.name) + '</span></div>').join('')
      + '</div>';
    m.classList.remove('hidden');
    let sel = null;
    document.querySelectorAll('#pk-list .pick-row').forEach(r => {
      r.onclick = () => {
        sel = r.dataset.pk;
        document.querySelectorAll('#pk-list .pick-row').forEach(x => x.classList.toggle('on', x.dataset.pk === sel));
      };
    });
    const done = (v) => {
      m.classList.add('hidden');
      $('modal-ok').onclick = null;
      $('modal-cancel').onclick = null;
      resolve(v);
    };
    $('modal-cancel').onclick = () => done(null);
    $('modal-ok').onclick = () => { if (!sel) { toast('先点一个角色'); return; } done(sel); };
  });
}

/** 解析结果 → 报告（用户看完自己决定导不导） */
function renderStChatReport(p, box) {
  if (!box) return;
  if (!p.ok) {
    box.innerHTML = '<div class="stp-warn">读不了：' + esc(p.reason || '格式不认识') + '</div>';
    return;
  }
  const fmt = (t) => {
    if (!t) return '（没有时间）';
    const d = new Date(t);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
      + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  };
  const span = (p.from && p.to)
    ? (fmt(p.from) + ' — ' + fmt(p.to) + '（' + Math.max(1, Math.round((p.to - p.from) / 86400000)) + ' 天）')
    : '（这批记录里没有可用时间）';
  let h = '<div class="stp-head">看完了</div>';
  h += '<div class="stp-row">消息 <b>' + p.msgs.length + '</b> 条　时间跨度：' + esc(span) + '</div>';
  h += '<div class="stp-sub">谁在说话</div>';
  for (const s of p.senders) {
    h += '<div class="stp-line"><span>' + (s.user ? '你' : '她') + '</span><code>'
      + esc(s.name) + '　' + s.count + ' 条</code></div>';
  }
  if (p.senders.length > 2) {
    h += '<div class="stp-warn">⚠️ 这份记录里有 <b>' + p.senders.length + '</b> 个说话的人。'
      + '除「你」以外的所有人都会被当成<b>同一个角色</b>导进去 —— 本软件是一对一聊天，没有多人在场。</div>';
  }
  const notes = [];
  if (p.badLines) notes.push(p.badLines + ' 行解析不了（已跳过）');
  if (p.noText) notes.push(p.noText + ' 条没有正文（已跳过）');
  if (p.noTime) notes.push(p.noTime + ' 条没有时间（按顺序每 60 秒排一个）');
  if (notes.length) h += '<div class="stp-where">' + esc(notes.join('；')) + '</div>';
  // ⚠️ 这句必须说在前面：导进来的旧记录会被当成"还没总结过的消息"，
  //    下一次聊天就按设置里的节奏开始总结成长期记忆 —— 那是要花 API 额度的。
  h += '<div class="stp-warn">导入后这些旧记录算「还没总结过的消息」—— '
    + '下一次聊天就会按设置里的节奏开始把它们总结成长期记忆（<b>会消耗 API 额度</b>，几千条的话不少）。'
    + '<br>不想要的话，先去「长期记忆」把自动总结关掉，或者只导入一部分。</div>';
  h += '<button class="ghost-btn" id="stc-do">选一个角色，导进去</button>';
  box.innerHTML = h;
  const btn = box.querySelector('#stc-do');
  if (btn) btn.onclick = async () => {
    const cid = await pickOneChar('这些记录导进哪个角色');
    if (!cid) return;
    await importStChat(p, cid);
  };
}

/**
 * 真的导进去。
 *
 * 时间戳的处理（这里有个坑，说清楚）：
 *   · 目标角色还是空的 → 原样保留文件里的时间
 *   · 已有记录 → 如果这批的开始时间早于最后一條，整批往后平移到"最后一条之后"，
 *     【相对间隔保持不变】。不平移的话两种时间会交错在一起，聊天记录读起来是乱的。
 */
async function importStChat(p, charId) {
  const char = allChars.find(c => c.id === charId);
  if (!char) { toast('这个角色不在了'); return; }
  const existing = await msgs.list(charId, 0, true);
  const lastTs = existing.length ? Math.max(...existing.map(m => Number(m.ts) || 0)) : 0;
  const firstTs = (p.msgs.find(m => m.ts != null) || {}).ts;
  let startTs;
  let shifted = false;
  if (!existing.length) {
    startTs = firstTs || Date.now();
  } else if (firstTs && firstTs > lastTs) {
    startTs = firstTs;                       // 本来就是后来的，不动
  } else {
    startTs = lastTs + 60000;                // 往前挪一个空位，整批跟着走
    shifted = true;
  }
  const list = toMessages(p, charId, startTs, uid);
  let n = 0;
  try { n = await msgs.addMany(list); }
  catch (e) { toast('导入失败：' + ((e && e.message) || e) + '（一条都没写进去）', 5200); return; }
  if (curCharId === charId) {
    await renderMessages();
    // 开场白标记：已经有记录了，就不该再补开场白
    try { await kv.set('greeted:' + charId, true); } catch { /* 记不上最多下次补一条开场白 */ }
  }
  await renderCharList();
  toast('已把 ' + n + ' 条记录导进「' + (char.name || '她') + '」'
    + (shifted ? '（时间对齐到了现有记录之后）' : '') + '。回聊天页就能看到', 6000);
  await renderStChatReportAfterImport(p, n);
}

async function renderStChatReportAfterImport(p, n) {
  const box = $('stchat-report');
  if (!box) return;
  box.innerHTML = '<div class="bh-ok">✅ 导进去了 ' + n + ' 条。</div>'
    + '<div class="bh-note">原来那些记录一条没动 —— 导入只会往后接。<br>'
    + '这些旧记录还没被总结成长期记忆，下一次聊天会按节奏开始总结（要花 API 额度）。</div>';
}

/**
 * 把预设报告上的几个转换按钮接上（v0.4.0）。
 *
 * 三个动作，全部【用户点了才发生】：
 *   · 把这 N 条正则收进来  → 进「酒馆正则」，之后逐条开关，只改副本
 *   · 某一段 → 世界书条目  → 落成这个角色的「一直生效」条目（进稳定前缀）
 *   · 某一段 → 人设补充    → 接到当前角色的人设后面（这条要确认，人设是核心设定）
 *
 * ⚠️ 后两个动作改的是【用户自己的数据】，所以不猜、不批量、不默认全做。
 *    尤其"转成人设"—— 一次误触就可能把好好的人设污染了，必须先问一句。
 */
function bindPresetActions(data, box) {
  const regs = (data.extensions && Array.isArray(data.extensions.regex_scripts))
    ? data.extensions.regex_scripts : [];
  const prompts = Array.isArray(data.prompts) ? data.prompts : [];
  const pname = String(data.name || data.preset_name || '酒馆预设');

  const addRegs = box.querySelector('#stp-add-regs');
  if (addRegs) addRegs.onclick = async () => {
    const r = await addStRegex(regs, '预设：' + pname);
    if (!r.added) { toast('这些正则的格式认不出来，没能收进来', 4000); return; }
    addRegs.disabled = true;
    addRegs.textContent = '已收进来 ' + r.added + ' 条（在「酒馆正则」里）';
    toast('收了 ' + r.added + ' 条正则' + (r.off ? '，其中 ' + r.off + ' 条是关着的' : '')
      + '。只改提示词和显示，不动聊天记录', 5200);
  };

  const toWb = async (q) => {
    if (!curCharId || !curChar) { toast('先在角色列表里选一个角色'); return; }
    const content = String(q.content == null ? '' : q.content).trim();
    if (!content) { toast('这一段是空的'); return; }
    const s = await wb.solo(curCharId);
    const cur = s ? (s.entries || []) : [];
    await wb.putSolo({ id: s ? s.id : uid(), charId: curCharId, entries: cur.concat([{
      id: uid(),
      title: String(q.name || q.identifier || '预设片段').slice(0, 120),
      keys: [],
      // 「一直生效」= 进稳定前缀，每轮都在。预设里的提示词段本来就是常驻指令，
      // 转成需要触发词的条目反而会让它永远不生效。
      pos: 'always',
      on: true,
      content: content.slice(0, 20000),
    }]) });
    if (_wbCtx && _wbCtx.kind === 'solo' && _wbCtx.id === curCharId) await renderWbEntries();
    await refreshWbSubs().catch(() => {});
    toast('已加成「' + (curChar.name || '她') + '」的世界书条目（一直生效）。在「世界书 → 单独角色」里能看到', 5200);
  };

  const toPersona = async (q) => {
    if (!curCharId || !curChar) { toast('先在角色列表里选一个角色'); return; }
    const add = String(q.content == null ? '' : q.content).trim();
    if (!add) { toast('这一段是空的'); return; }
    const who = curChar.name || '她';
    const ok = await confirmBox('加进人设',
      '<p>把这一段接到「' + esc(who) + '」的人设<b>后面</b>？</p>'
      + '<p>人设是她的核心设定，加进去就每轮都会带着。原来的内容不会被删掉，只是变长。</p>'
      + '<p class="hint-text">' + esc(add.slice(0, 160)) + (add.length > 160 ? '…' : '') + '</p>', '加进去');
    if (!ok) return;
    const now = typeof curChar.persona === 'string' ? curChar.persona : '';
    await chars.put({ ...curChar, persona: now ? (now + '\n\n' + add) : add, updatedAt: Date.now() });
    await loadChars();
    // ⚠️ 必须把 curChar 换成刚读回来的那份（v0.4.0）：loadChars 只重填 allChars，
    //    curChar 还指着【改之前】的那个对象。下一个保存动作（改参数、开开关…）
    //    会拿着旧对象写回去 —— 刚加进去的那段人设当场被抹掉，而且没有任何提示。
    if (curCharId) curChar = allChars.find(x => x.id === curCharId) || curChar;
    toast('已加进「' + who + '」的人设。回角色编辑页能看到', 4600);
  };

  box.querySelectorAll('[data-sp-wb]').forEach(el => {
    const q = prompts[Number(el.dataset.spWb)];
    if (q) el.onclick = () => toWb(q);
  });
  box.querySelectorAll('[data-sp-persona]').forEach(el => {
    const q = prompts[Number(el.dataset.spPersona)];
    if (q) el.onclick = () => toPersona(q);
  });
}

/**
 * 把酒馆（SillyTavern）的世界书条目转成本软件的格式（v0.3.1）。
 *
 * 起因：本软件原来遇到这种结构直接 toast「本软件不认那种结构」，让用户自己把两百条
 * 整理成数组。而 { entries: { "0": {...} } } 正是酒馆导出世界书的默认形态 ——
 * 也就是说，【每个从酒馆搬过来的人手上都有这个东西】。角色卡进得来、世界书被弹回去，
 * 恰好卡在「要不要继续用」那一步上。
 *
 * ⚠️ 只映射能确定的字段，读不懂的地方【不猜】。
 *    猜错比不导入更糟：用户以为设定生效了，实际触发时机全错，而且不报错。
 *    所以拿不准的条目一律标 needsReview —— 落库、但不注入，等用户在世界书页里确认。
 */
function fromSillyTavern(entriesObj) {
  // ⚠️ v0.4.0 起这里【不再自己写一套判据】，直接走 charcard 那套
  //    （entriesFromList → extractEntries）。理由就是下面这段注释本身承诺的事：
  //    "别让同一个文件从两个入口进来得到两种结果"。
  //    原来两条路径各写各的，于是装饰器 / secondary_keys / use_regex 这些
  //    新东西只在一条路上认得，另一条静默当成没有。
  //
  //    字段名它两套都认：酒馆的 key / comment / disable / constant / position /
  //    keysecondary / useRegex，以及本软件自己的 keys / title / on / pos
  //    （本软件导出的文件再导回来不能掉档位）。
  //    ⚠️ useRegex 从 v0.4.0 起真的照做（hitKeys 按正则匹配），
  //       所以它不再被标成「待确认」—— 有能力兑现了还标着，等于把能用的条目锁在门外。
  const mctx = { char: (curChar && curChar.name) || '她', user: '你' };
  const list = Array.isArray(entriesObj)
    ? entriesObj.slice()
    : Object.keys(entriesObj || {}).map(k => entriesObj[k]);
  const conv = entriesFromList(list, mctx);
  // 落库前补 id 和兜底标题（extractEntries 是给卡片用的，不带 id）
  return conv.map((e, i) => ({ id: uid(), title: e.title || ('条目 ' + (i + 1)), ...e }));
}
/** entryId / entryIdx 是【从搜索结果跳过来】才带的（v0.5.6.3），平时为空。
 *  ⚠️ 定位只做一次、只在跳转时做 —— 不能存成一个"待办状态"，否则在条目页
 *     删掉一条触发重渲染时，会莫名其妙再滚一次。 */
async function openWbEntries(gid, entryId, entryIdx) {
  _wbCtx = { kind: 'group', id: gid };
  const g = await wb.group(gid);
  const ti = $('wbe-title');
  if (g && ti) ti.textContent = g.name || '条目';
  await renderWbEntries();
  showView('wbentries');
  if (entryId || Number.isInteger(entryIdx)) wbJumpInto($('wbe-list'), entryId, entryIdx);
}

async function openWbSolo(charId, entryId, entryIdx) {
  _wbCtx = { kind: 'solo', id: charId };
  const c = allChars.find(x => x.id === charId);
  // ⚠️ 单独角色页的标题是 wbs-title，不是条目页的 wbe-title —— 写错会静默不改标题
  const ti = $('wbs-title');
  if (ti) ti.textContent = c ? (c.name + ' 的设定') : '单独设定';
  await renderWbEntries();
  showView('wbsolo');
  if (entryId || Number.isInteger(entryIdx)) wbJumpInto($('wbs-list'), entryId, entryIdx);
}

async function renderWbEntries(ctx) {
  // v0.5.8：可选 ctx —— 从群成员那条路进来时，要按【那个成员】重画，
  // 不能顺手用全局（那可能是别的角色/组）。
  const C = ctx || _wbCtx;
  if (!C) return;
  const target = C.kind === 'group' ? $('wbe-list') : $('wbs-list');
  if (!target) return;
  const entries = await wbLoadEntries(C);
  if (!entries.length) {
    target.innerHTML = '<div class="wb-list-empty">还没有条目。<br>点下面的按钮加一条，写上「什么时候用」和「内容」。</div>';
    return;
  }
  // ⚠️ 待确认的条目要【显式报数】（v0.3.1）：它们已经从酒馆导进来、也落了库，
  //    但因为触发条件没读懂而【不注入】。不报数的话，用户看到的是一份"导进来了却不生效"
  //    的世界书，而且完全不知道为什么。
  const nReview = entries.filter(e => e.needsReview === true).length;
  const bar = nReview
    ? '<div class="wb-review-bar">有 <b>' + nReview + '</b> 条从酒馆导入的条目<b>还没确认，现在不生效</b>。'
      + '<br>逐条处理：能看懂触发条件的点进卡片改；本来就不看触发词的点「一直生效」；用不上的点「丢弃」。</div>'
    : '';
  target.innerHTML = bar + entries.map((e, i) => {
    const keys = (e.keys || []).map(k => '<span class="wi-key">' + esc(k) + '</span>').join('');
    const rev = e.needsReview === true;
    // data-wb-id 是给「从搜索结果跳过来」定位用的（v0.5.6.3）：
    // 传 id 而不是下标 —— 搜索结果里的下标是命中的下标，和这里整份列表的下标不是一回事。
    return '<div class="wb-item' + (rev ? ' wb-need-review' : '') + '" data-wb-e="' + i
      + '" data-wb-id="' + esc(e.id || '') + '">'
      + '<div class="wi-head">'
      +   '<span class="wi-title">' + esc(e.title || ('条目 ' + (i + 1))) + '</span>'
      +   (rev ? '<span class="wi-review">待确认</span>' : '')
      +   (e.pos === 'always' ? '<span class="wi-pos">一直生效</span>'
            : (e.pos === 'tail' ? '<span class="wi-pos">临场</span>'
            : (e.pos === 'atdepth' ? '<span class="wi-pos">深度 ' + (Number.isFinite(Number(e.depth)) ? Number(e.depth) : 4) + '</span>' : '')))
      +   (Number(e.prob) < 100 ? '<span class="wi-pos">概率 ' + Number(e.prob) + '%</span>' : '')
      +   ((Array.isArray(e.secondary) && e.secondary.length) ? '<span class="wi-pos">二次筛选</span>' : '')
      +   (e.useRegex === true ? '<span class="wi-pos">正则</span>' : '')
      +   (e.caseSensitive === true ? '<span class="wi-pos">区分大小写</span>' : '')
      +   (e.wholeWords === true ? '<span class="wi-pos">整词</span>' : '')
      +   (e.on === false ? '<span class="wi-off">已关闭</span>' : '')
      + '</div>'
      + (rev ? '<div class="wi-why">酒馆那条带了本软件没有的东西：'
            + esc(e.reviewWhy || '触发条件没读懂') + ' —— 所以先不注入。</div>'
            + '<div class="wi-review-act">'
            +   '<button data-rv="always">一直生效</button>'
            +   '<button data-rv="drop">丢弃</button>'
            + '</div>'
          : '')
      + (keys ? '<div class="wi-keys">' + keys + '</div>' : '')
      + (e.content ? '<div class="wi-content">' + esc(e.content) + '</div>' : '')
      + '</div>';
  }).join('');
  target.querySelectorAll('[data-wb-e]').forEach(el => {
    el.onclick = () => openEntryEditor(Number(el.dataset.wbE), C);
  });
  // ⚠️ 这两个按钮在卡片【内部】，必须 stopPropagation —— 不然点「丢弃」会顺手把编辑弹窗也打开
  target.querySelectorAll('[data-rv]').forEach(b => {
    b.onclick = (ev) => {
      ev.stopPropagation();
      const card = b.closest('[data-wb-e]');
      if (card) resolveReview(Number(card.dataset.wbE), b.dataset.rv);
    };
  });
}

/**
 * 处理一条「待确认」的世界书条目（v0.3.1）。
 *
 * 只有两个动作在这里做：「一直生效」和「丢弃」。
 * 「按触发词」走卡片本身 —— 点进去就是编辑弹窗，那里能改触发词、能选生效档，
 * 保存时重建条目对象，needsReview 自然就掉了（见 openEntryEditor 的 rec）。
 */
async function resolveReview(index, action) {
  if (!_wbCtx) return;
  const entries = await wbLoadEntries(_wbCtx);
  const e = entries[index];
  if (!e) return;
  if (action === 'drop') {
    const ok = await confirmBox('丢弃这一条',
      '「' + esc(e.title || '未命名') + '」会从这个世界书里删掉，不能撤销。', '丢弃');
    if (!ok) return;
    entries.splice(index, 1);
  } else {
    e.pos = 'always';
    delete e.needsReview;
    delete e.reviewWhy;
  }
  await wbSaveEntries(_wbCtx, entries);
  await renderWbEntries();
  await refreshWbSubs();
  toast(action === 'drop' ? '已丢弃' : '已设为「一直生效」');
}

// ---------- 单条编辑弹窗 ----------
// 「什么时候生效」三档（v1.21.51）。
//
// 为什么要分档：同一条设定，放在提示词的什么位置，模型对它的态度完全不同 ——
//   front  命中才注入，放在本轮设定区最前 = 背景资料（原来的行为）
//   tail   命中才注入，放到记忆之后 = 眼下正在生效的事
//   always 不看触发词、每轮都在，进稳定前缀 = 铁律
//
// ⚠️ 只有 always 能进稳定前缀。其余两档是"命中集"驱动的，每轮可能不同，
//    进了前缀就等于每轮重算整段，token 直接翻十倍（见 persona.js 里的实测）。
const WBP_PRESETS = [
  { label: '背景设定', value: 'front' },
  { label: '临场提醒', value: 'tail' },
  { label: '一直生效', value: 'always' },
];
const WBP_HINT = {
  front: '命中后放到本轮设定区最前面，当背景资料用（默认）。',
  tail: '命中后放到靠后的位置（记忆之后），当成眼下正在生效的事。',
  always: '不看触发词、每轮都注入，并且进「稳定前缀」——她会当成铁律。这一档可以不填触发词。',
};
const WBP_ORDER = ["front", "tail", "always"];
async function openEntryEditor(index, ctx) {
  // ⚠️ v0.5.8：ctx 必须【传进来】，不能再靠全局 _wbCtx。
  //
  // 起因（群成员世界书那条路）：editMemberWbEntry 设好全局、await 这个函数，
  // 然后在 finally 里立刻还原 —— 可这个函数只挂按钮就返回了，用户还没点保存。
  // 等他点的时候 _wbCtx 已经还原成上一个角色/组（或者 null）：
  //   · 没进过世界书页 → null → wbSaveEntries 里 ctx.kind 抛 TypeError，
  //     弹窗关掉、一个字没存、也没有任何提示
  //   · 之前进过别家 → 写进上一个角色/组的世界书
  // 同一条路上的「删除这条」「加一条」一起中招。
  //
  // 不传就退回全局，其它调用点行为不变。
  const C = ctx || _wbCtx;
  if (!C) return;
  const entries = await wbLoadEntries(C);
  const isNew = index < 0 || index >= entries.length;
  const e = isNew ? { title: '', keys: [], content: '', on: true } : entries[index];
  let keys = (e.keys || []).slice();

  const m = $('modal');
  $('modal-title').textContent = isNew ? '新建条目' : '编辑条目';
  $('modal-ok').textContent = '保存';
  $('modal-cancel').textContent = '取消';
  // ⚠️ 血泪 58：这里的结构是给安卓软键盘看的。
  //  · 整个弹窗套一个 <form>：让 WebView 知道"这一坨是一个可提交的表单"，
  //    安卓键盘才会把回车画成"完成/前往"；里面每个 input 都会被赋默认 type="submit"，
  //    所以 form 上的 onsubmit 就是通用的回车兜底 —— 哪个框里按回车都进得来。
  //  · 触发词框里的「加」和下面的「取消/保存」必须显式 type="button"，
  //    否则它们也成了提交按钮：回车会变成"点第一个按钮"，行为更难猜。
  //  · 内容那条故意用 textarea —— 回车在 textarea 里**就该**换行，不拦。
  $('modal-text').innerHTML =
    '<form id="we-form" autocomplete="off">'
    + '<label class="field"><span>标题（只给你自己看的）</span>'
    + '<input type="text" id="we-title" enterkeyhint="next" placeholder="比如：红魔馆" value="' + esc(e.title || '') + '"></label>'
    + '<div class="field"><span>什么时候用（触发词，回车添加，也可以点「加」）</span>'
    + '<div class="key-box" id="we-box"></div></div>'
    + '<label class="field"><span>内容（命中后注入的设定）</span>'
    + '<textarea id="we-content" rows="7" class="profile-box" style="min-height:110px">' + esc(e.content || '') + '</textarea>'
    + '<em class="hint-text">这一栏里回车是换行，写完点下面的「保存」。</em></label>'
    + '<div class="field"><span>什么时候生效（放哪儿）</span>'
    + '<div class="seg" id="we-pos"></div>'
    + '<em class="hint-text" id="we-pos-hint"></em></div>'
    + '<label class="look-switch"><input type="checkbox" id="we-on"' + (e.on === false ? '' : ' checked') + '><span>启用这条</span></label>'
    + '</form>'
    + (isNew ? '' : '<button type="button" class="danger-btn" id="we-del" style="margin-top:6px">删除这条</button>');
  m.classList.remove('hidden');

  // 「触发词」标签盒。
  //
  // ⚠️ 血泪 58：安卓手机上回车加不上触发词，光标跑到下面的「内容」里去。
  //   两个原因叠在一起：
  //   1) 安卓软键盘的回车不一定报 key==='Enter' —— Gboard/搜狗在组合态下
  //      给的是 'Unidentified' 或 keyCode 229，所以光判 e.key 会整个漏掉。
  //   2) 输入框没有 form，安卓把它当成"普通文本域"，回车默认行为是"下一个/
  //      换行"，直接 focus 到下面的 textarea，于是人就以为"跑到内容里去了"。
  //      而下面的内容框、标题框是「真」提交按钮（type 默认 submit），
  //      回车反而能提交 —— 一个 form 里混着两种默认行为，必然打架。
  //   修法 = 三件事一起做：套 form + 显式 type="button" / 多重 Enter 判定 /
  //      enterkeyhint + inputmode 告诉键盘"这是要提交的"。
  const box = $('we-box');
  // 加一个触发词。keydown / keyup / form submit / 「加」按钮 四条路都走到这里。
  const submitKey = () => {
    const inp = $('we-key-input');
    if (!inp) return;
    const v = (inp.value || '').trim();
    if (!v) return;                                   // 空输入：什么都不做，别清框
    const dup = keys.some(k => String(k).trim().toLowerCase() === v.toLowerCase());
    if (dup) { toast('这个触发词已经加过了'); return; }  // 重复：留着让人看清自己打了什么
    keys.push(v);
    renderKeys('');        // 只清空输入框，不重建它 —— 保住焦点和软键盘
    redrawTags();
    const n = $('we-key-input');
    if (n) n.focus();
  };
  const renderKeys = (keepVal) => {
    // 输入框只在第一次建，之后一直留着 —— 不能每次加标签都重建：
    // 安卓软键盘在 DOM 被换掉的那一瞬间会掉焦点收键盘，人正打着字就断了。
    // keepVal：重建时要把框里的值还原成什么（不传就是空）。
    box.querySelectorAll('.key-tag').forEach(x => x.remove());
    let inp = $('we-key-input');
    if (!inp) {
      box.insertAdjacentHTML('beforeend',
        '<input type="text" id="we-key-input" enterkeyhint="done" inputmode="text"'
        + ' autocomplete="off" autocorrect="off" spellcheck="false" placeholder="输入后回车">');
      inp = $('we-key-input');
    }
    if (keepVal !== undefined) inp.value = keepVal;
    // 兜底二：keydown。用多种判据，任何一个成立都算回车。
    const isEnter = ev => {
      if (ev.isComposing || ev.keyCode === 229) return false;   // 还在拼音组合态，这个回车是"选字"
      return ev.key === 'Enter' || ev.key === 'Return'
        || ev.code === 'Enter' || ev.code === 'NumpadEnter'
        || ev.keyCode === 13 || ev.which === 13;
    };
    inp.onkeydown = ev => {
      if (!isEnter(ev)) return;
      ev.preventDefault();
      ev.stopPropagation();
      submitKey();
    };
    // 兜底三：有些输入法 keydown 什么也不给，只发 keypress/keyup。
    inp.onkeyup = ev => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'Enter' || ev.code === 'Enter' || ev.keyCode === 13) {
        ev.preventDefault(); submitKey();
      }
    };
  };
  // 标签用 insertBefore 插在输入框前面，这样输入框永远在最后。
  // （用 innerHTML 拼标签会连带把输入框冲掉 —— 那正是上面说的掉焦点。）
  const redrawTags = () => {
    const box2 = $('we-box');
    const inp2 = $('we-key-input');
    box2.querySelectorAll('.key-tag').forEach(x => x.remove());
    keys.forEach((k, i) => {
      const sp = document.createElement('span');
      sp.className = 'key-tag';
      sp.innerHTML = esc(k) + '<span class="kt-x" data-kx="' + i + '">✕</span>';
      sp.querySelector('.kt-x').onclick = () => {
        keys.splice(i, 1); redrawTags(); const n = $('we-key-input'); if (n) n.focus();
      };
      box2.insertBefore(sp, inp2);
    });
  };
  renderKeys('');
  redrawTags();
  // 档位（v1.21.51）：老条目没有 pos → 按 front 显示，和它实际生效的方式一致
  let posV = WBP_ORDER.indexOf(e.pos) >= 0 ? e.pos : 'front';
  const refreshPosHint = () => {
    const h = $('we-pos-hint');
    if (h) h.textContent = WBP_HINT[posV] || '';
  };
  renderSeg('we-pos', WBP_PRESETS, posV, v => { posV = v; refreshPosHint(); });
  refreshPosHint();

  // Escape 关掉：手机上不常用，但键盘/桌面端顺手
  const onKey = ev => { if (ev.key === 'Escape') done(); };
  // 弹窗关闭时的清理（取消、保存成功、删除都走这里）
  const cleanup = () => {
    m.classList.add('hidden');
    $('modal-ok').onclick = null; $('modal-cancel').onclick = null;
    document.removeEventListener('keydown', onKey);
    const f = $('we-form');
    if (f) f.onsubmit = null;
  };
  const done = () => cleanup();
  $('modal-cancel').onclick = () => done();
  document.addEventListener('keydown', onKey);

  // ⚠️ 校验失败时弹窗得留着让人接着改 —— 所以 save 不能先 done()
  const save = async () => {
    const t = ($('we-title').value || '').trim();
    const c = ($('we-content').value || '').trim();
    const on = $('we-on').checked;
    if (!t) { toast('给这条起个标题吧'); return; }
    if (!keys.length && posV !== 'always') { toast('至少写一个触发词，不然它不会生效'); return; }
    if (!c) { toast('内容不能是空的'); return; }
    // ⚠️ v0.4.2.1：这里原来是【重建】一个只有 6 个键的对象 ——
    //    于是"从酒馆导进来的条目，只要点进去改个标题"，
    //    useRegex / excludeKeys / secondary+logic / prob / depth / caseSensitive / wholeWords
    //    全部当场消失，而且一个字都不提示。表现就是"改完标题，这条设定就再也不触发了"。
    //    现在用展开保留原字段，只覆盖编辑框里真正能改的那几个。
    //    ⚠️ needsReview / reviewWhy 必须删掉：用户按了保存 = 他已经确认过这一条了。
    const rec = Object.assign({}, e, { id: e.id || uid(), title: t, keys: keys.slice(), content: c, on, pos: posV });
    delete rec.needsReview; delete rec.reviewWhy;
    const next = entries.slice();
    if (isNew) next.push(rec); else next[index] = rec;
    await wbSaveEntries(C, next);
    done();
    await renderWbEntries(C);
    await refreshWbSubs();
    toast(isNew ? '已添加' : '已保存');
  };
  $('modal-ok').onclick = ev => { if (ev) ev.preventDefault(); save(); };
  // 外层 form 的 submit 只兜「标题框里按回车」这一种：
  // 触发词框有自己的 form，事件在那儿就被 preventDefault 掉了，不会冒上来；
  // 内容框是 textarea，回车是换行，压根不触发 submit。
  // 这里只把光标送去触发词框 —— 人还没填完，别直接保存。
  const weForm = $('we-form');
  if (weForm) weForm.onsubmit = ev => {
    ev.preventDefault();
    // ⚠️ 触发词框是"裸" input（外面不能再套 <form>，嵌套 form 会被浏览器丢掉）。
    //    所以它按回车时 submit 事件是从这里冒上来的 —— 必须认出来。
    //    判据：当前焦点在触发词框上，或者事件源就是它。
    const el = document.activeElement;
    const fromKey = (el && el.id === 'we-key-input') || (ev.target && ev.target.id === 'we-key-input');
    if (fromKey) { submitKey(); return; }
    // 内容框是 textarea，回车就是换行 —— 它压根不触发 submit，这里是双保险
    if (el && el.id === 'we-content') return;
    // 其余（标题框回车）= 光标送去触发词框，人还没填完，别直接保存
    const k = $('we-key-input');
    if (k) k.focus();
  };
  const del = $('we-del');
  if (del) del.onclick = async () => {
    const next = entries.slice(); next.splice(index, 1);
    await wbSaveEntries(C, next);
    done();
    await renderWbEntries(C);
    await refreshWbSubs();
    toast('已删除');
  };
}

// 刷新世界书总览的副标题（加了条目后回来要变）
async function refreshWbSubs() {
  try {
    const gs = await wb.groups();
    const sub = $('wb-global-sub');
    if (sub) sub.textContent = gs.length ? (gs.length + ' 个角色组') : '还没建角色组';
    const ss = await wb.soloAll();
    const s2 = $('wb-solo-sub');
    if (s2) s2.textContent = ss.length ? (ss.length + ' 个角色有单独设定') : '给某一个角色单独写设定';
  } catch (e) { /* 忽略 */ }
}

// ---------- 单独角色：弹窗选人 ----------
function openSoloPicker() {
  if (!allChars.length) { toast('还没有角色，先去建一个'); return; }
  const rows = allChars.map(c =>
    '<div class="pick-row" data-pk="' + esc(c.id) + '"><span class="pk-name">' + esc(c.name) + '</span><i class="fold-arrow">›</i></div>'
  ).join('');
  const m = $('modal');
  $('modal-title').textContent = '选择角色';
  $('modal-text').innerHTML = '<p class="hint-text" style="margin:0 0 4px">给哪个角色写单独设定？（和全局互不影响）</p>'
    + '<div class="pick-list" id="pk-list">' + rows + '</div>';
  m.classList.remove('hidden');
  $('modal-ok').textContent = '取消';
  $('modal-cancel').textContent = '取消';
  $('modal-ok').onclick = null;
  const close = () => { m.classList.add('hidden'); $('modal-cancel').onclick = null; $('modal-ok').onclick = null; };
  $('modal-cancel').onclick = close;
  document.querySelectorAll('#pk-list .pick-row').forEach(r => {
    r.onclick = async () => { close(); await openWbSolo(r.dataset.pk); };
  });
}

// ================= 世界书 · 事件绑定 =================
function bindWorldbook() {
  // 注意：右上角 ⚙ 的绑定在 bindEvents 里（这里再绑会互相覆盖）
  const closeBtn = $('btn-drawer-close');
  if (closeBtn) closeBtn.onclick = () => { if (!goBack()) resetTo('chat'); };

  // 总开关
  const sw = $('s-wb-on');
  if (sw) sw.onchange = async (e) => {
    await saveSettings({ worldbookOn: e.target.checked });
    await renderWorldbook();
    toast(e.target.checked ? '已启用世界书' : '已关闭世界书');
  };

  // ⚠️ 关着总开关也允许进去看/改（v0.4.1.3，理由见 renderWorldbook 里那段）
  const toGlobal = $('btn-wb-global');
  if (toGlobal) toGlobal.onclick = async () => {
    await renderWbGroups(); showView('wbglobal');
  };
  const toSolo = $('btn-wb-solo');
  if (toSolo) toSolo.onclick = () => {
    openSoloPicker();
  };

  const backWb = $('btn-wb-back');
  if (backWb) backWb.onclick = () => { if (!goBack()) resetTo('chat'); };
  const backG = $('btn-wbg-back');
  if (backG) backG.onclick = () => goBack();
  const backE = $('btn-wbe-back');
  if (backE) backE.onclick = () => goBack();
  const backS = $('btn-wbs-back');
  if (backS) backS.onclick = () => goBack();
  const backS2 = $('btn-wbs2-back');
  if (backS2) backS2.onclick = () => goBack();

  // 世界书搜索（v0.5.6.3）
  const toSearch = $('btn-wb-search');
  if (toSearch) toSearch.onclick = () => { openWbSearch(); };
  const s2inp = $('wbs2-input');
  if (s2inp) {
    // 防抖 250ms：扫全库是两次 getAll（24 万字反序列化），每按一个键都扫是浪费。
    // 先例就是聊天搜索的 _searchTimer，只是那边读的是消息表、这边读的是世界书。
    s2inp.oninput = () => {
      clearTimeout(_wbSearchTimer);
      _wbSearchTimer = setTimeout(() => { wbSearchRender().catch(() => {}); }, 250);
    };
    // 回车立刻搜，别让人等防抖
    s2inp.onkeydown = (ev) => {
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      clearTimeout(_wbSearchTimer);
      wbSearchRender().catch(() => {});
    };
  }

  const newG = $('btn-wb-newgroup');
  if (newG) newG.onclick = () => openGroupCreator();
  const newE = $('btn-wb-newentry');
  if (newE) newE.onclick = () => openEntryEditor(-1, _wbCtx);
  const newE2 = $('btn-wb-newentry2');
  if (newE2) newE2.onclick = () => openEntryEditor(-1, _wbCtx);
  const impBtn = $('btn-wb-import');
  if (impBtn) impBtn.onclick = () => $('wb-import-file').click();
  // ⚠️ 0.5.8.7：酒馆预设的入口并进了「导入角色卡」（见 cc-import-file 的分发器），
  //    这个按钮和输入框（btn-preset-import / preset-import-file）都不存在了。
  //    describeStPreset / bindPresetActions 保留 —— 分发器认出 preset 之后照样调它们。

  const impFile = $('wb-import-file');
  if (impFile) impFile.onchange = async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try {
      const txt = await f.text();
      const data = parseJsonSafe(txt);
      // ⚠️ gs 兜底不能写 `(Array.isArray(data) ? [] : null)`（v0.4.2.1 修）：
      //    空数组是【真值】，于是"裸数组世界书文件"会跳过下面那段归一化、
      //    一路走到写库，然后 toast「已导入 0 个角色组」—— 一次【假成功】，
      //    用户以为导进去了，实际一条都没有。这类兜底值必须用 null。
      let gs = data.groups || null;
      let so = data.solo || [];
      // ⚠️ 酒馆格式（v0.3.1）：{ entries: { "0": {...} } } —— entries 是【对象】，键是下标。
      //    本软件原来走到下面那句 toast「这个文件里没有世界书内容」，也就是【不认】。
      //    而这是酒馆导出世界书的默认形态，每个从酒馆搬过来的人手上都是它。
      //    现在认：装进一个角色组，members 取【当前所有角色】—— 导进来就对这些角色生效。
      // ⚠️ 数组形态也要认（v0.3.1 复查）：组页的 importEntries（见下面 3958 那段）
      //    早就写了 Array.isArray(data.entries) 这一支，全局这个按钮却把数组挡在门外 ——
      //    同一个 { entries: [...] } 文件，从组页导能进、从这儿导就报「没有世界书内容」。
      //    fromSillyTavern 的 Object.keys 对数组一样有效（键就是下标），两套字段它都认。
      //
      // ⚠️ v0.4.2.1：外壳的形态一次认全 —— 现实里这些全都有人用：
      //    ① { entries: { "0": … } }   酒馆导出世界书的默认形态
      //    ② { entries: [ … ] }        同一份东西的数组版
      //    ③ { name, entries: […] }    带名字的（名字该当组名，不该丢掉）
      //    ④ [ { key, content }, … ]   裸数组文件（KoboldAI / 手写的）
      //    ⑤ { key: […], content: … }  单条，没套壳
      //    原来只认 ①②，③ 的名字被丢掉、④⑤ 一律报「没有世界书内容」。
      let rawEntries = null;
      if (Array.isArray(data)) rawEntries = data;
      else if (data.entries && typeof data.entries === 'object') rawEntries = data.entries;
      else if (data.key || data.keys || data.keywords) rawEntries = [data];   // 单条
      if ((!gs || !gs.length) && !so.length && rawEntries) {
        const conv = fromSillyTavern(rawEntries);
        if (conv.length) {
          const all = await chars.all();
          const gname = String(data.name || f.name || '').replace(/\.json$/i, '').trim() || '从酒馆导入的世界书';
          gs = [{ id: uid(), name: gname, members: all.map(c => c.id), entries: conv }];
        }
      }
      if ((!gs || !gs.length) && !so.length) { toast('这个文件里没有世界书内容', 3200); return; }
      // ⚠️ 先建 charId 映射（v1.21.24 修，审计第 8 条）——
      // 换机导入时旧 id 在本机不存在，直接写库等于写了一批幽灵引用。
      const { map: idMap, ghosts } = await buildCharIdMapFrom(data);
      const fix = (id) => (idMap.has(id) ? idMap.get(id) : id);
      let ng = 0, ns = 0, skipped = 0, ghostGroups = 0;
      for (const g of (gs || [])) {
        if (!g || !g.id) continue;
        const members = (g.members || []).map(fix).filter(id => !ghosts.has(id));
        skipped += (g.members || []).length - members.length;
        await wb.putGroup({ ...g, members });
        // 成员一个都没认领上：组留下了，但它【对谁都不生效】—— 要在提示里说清（v0.4.1.3）
        if (!members.length && (g.members || []).length) ghostGroups++;
        ng++;
      }
      for (const x of so) {
        if (!x || !x.charId) continue;
        if (ghosts.has(x.charId)) { skipped++; continue; }   // 本机没这个角色，别写
        // ⚠️ 主键也要认领（v1.21.25 修，复审 ★10）。
        //
        // 起因：只映射了 charId，保留了导入文件里的旧主键 x.id。
        // 换机导入走「按名字认领」时，本机同一角色已有一条 solo，
        // 于是库里出现两条 charId 相同的记录 —— 而 wb.solo() 只取第一条，
        // 第二条永远读不到，成了永久孤儿。
        // 极端情况：旧主键若与本机某条无关记录撞车，put 会整条覆盖，
        // 静默删掉那个角色的单独设定。
        //
        // applyImport 里早就做了主键认领，这条新路径没搬过来。
        await putSoloClaimed(fix(x.charId), x);
        ns++;
      }
      // ⚠️ 总开关关着就【顺手打开】（v0.4.1.3）。
      //    起因（用户实测）：导入报成功、世界书却一条不注入，因为总开关默认是关的。
      //    会点「导入世界书文件」的人，就是要用它。
      let turnedOn = false;
      if (S.worldbookOn === false) { await saveSettings({ worldbookOn: true }); turnedOn = true; }
      await renderWorldbook();
      await refreshWbSubs();
      // ⚠️ 如实报告跳过的，不再报假成功（原来无论如何都说"已导入 N 个"）
      toast('已导入 ' + ng + ' 个角色组、' + ns + ' 个角色的单独设定'
            + (skipped ? '（跳过 ' + skipped + ' 个本机不存在的角色）' : '')
            + (ghostGroups ? '；其中 ' + ghostGroups + ' 个组本机没有对应角色，暂时对谁都不生效' : '')
            + (turnedOn ? '；世界书原来是关着的，已帮你打开' : ''), 5600);
    } catch (err) {
      toast('导入失败：' + ((err && err.message) || err), 4000);
    } finally { e.target.value = ''; }   // 允许重复导同一个文件
  };
  const expBtn = $('btn-wb-export');
  if (expBtn) expBtn.onclick = async () => {
    try {
      // ⚠️ 带上 charNames 最小映射（v1.21.32 修，复审 #3）。
      //
      // 起因：世界书导出的文件【没有 characters 字段】，于是两件事都做不到 ——
      //   · buildCharIdMapFrom 查名字只扫 data.characters → 换机导入认领不到 → 静默不生效
      //   · 「完全还原」的 touched 过滤也依赖它
      // 根治办法是在【导出侧】附一份 {id, name} 的最小映射，导入侧优先用它。
      const _chars = await chars.all();
      const payload = { version: 1, kind: 'worldbook', exportedAt: Date.now(),
                        charNames: _chars.map(c => ({ id: c.id, name: c.name })),
                        groups: await wb.groups(), solo: await wb.soloAll() };
      const json = JSON.stringify(payload);
      const name = '梦弦居世界书-' + new Date().toISOString().slice(0, 10) + '.json';

      // 安卓端：和「数据导出」走同一条路 —— 写进应用缓存再调系统分享，
      // 这样会弹出"保存到哪 / 发给谁"，用户能自己选位置。
      // （以前这里只做了浏览器下载，手机上等于静默存到下载目录，看不见也找不着。）
      const FS = capPlugin('Filesystem');
      const SH = capPlugin('Share');
      if (isNative() && FS && SH) {
        try {
          const res = await FS.writeFile({
            path: name, data: json, directory: 'CACHE', encoding: 'utf8', recursive: true
          });
          await SH.share({
            title: '梦弦居 · 世界书',
            text: '梦弦居的世界书设定（角色组与单独角色条目）',
            url: res.uri,
            dialogTitle: '保存到哪，或发给谁'
          });
          toast('世界书已导出');
          return;
        } catch (err) {
          const msg = String((err && err.message) || err);
          if (/cancel|取消/i.test(msg)) { toast('已取消'); return; }
          console.error('[世界书导出] 分享失败', err);
          toast('这台设备不支持原生导出，已改用浏览器方式', 4000);
        }
      }

      // 浏览器回退（电脑上测试用）
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
      toast('世界书已导出');
    } catch (err) {
      toast('导出失败：' + ((err && err.message) || err), 4000);
    }
  };

  const cust = $('btn-wbe-custom');
  if (cust) cust.onclick = () => { if (_wbCtx && _wbCtx.kind === 'group') openGroupEditor(_wbCtx.id); };

  bindEntryIO();
}

/**
 * 条目级的导入 / 导出绑定。
 * 单独抽成函数并在 bindWorldbook 末尾调用，且内部自己 try —— 
 * 目的是：就算 bindWorldbook 前面某一行抛错，这两个按钮也不能跟着失效
 * （反馈过"点了没反应"，独立绑定能把影响面缩到最小）。
 */
function bindEntryIO() {
  const exportEntries = (btnId) => {
    const btn = $(btnId);
    if (!btn) return;
    btn.onclick = async () => {
      if (!_wbCtx) return;
      try {
        const entries = await wbLoadEntries(_wbCtx);
        if (!entries.length) { toast('这里还没有条目'); return; }
        let name = '条目';
        if (_wbCtx.kind === 'group') {
          const g = await wb.group(_wbCtx.id);
          name = (g && g.name) || '角色组';
        } else {
          const c = allChars.find(x => x.id === _wbCtx.id);
          name = c ? c.name : '单独角色';
        }
        const payload = { version: 1, kind: 'worldbook-entries', exportedAt: Date.now(), name, entries };
        const json = JSON.stringify(payload);
        const file = '梦弦居世界书-' + name + '-' + new Date().toISOString().slice(0, 10) + '.json';
        const FS = capPlugin('Filesystem'); const SH = capPlugin('Share');
        if (isNative() && FS && SH) {
          try {
            const res = await FS.writeFile({ path: file, data: json, directory: 'CACHE', encoding: 'utf8', recursive: true });
            await SH.share({ title: '梦弦居 · 世界书条目', text: name + ' 的设定条目',
                             url: res.uri, dialogTitle: '保存到哪，或发给谁' });
            toast('已导出 ' + entries.length + ' 条');
            return;
          } catch (err) {
            const msg = String((err && err.message) || err);
            if (/cancel|取消/i.test(msg)) { toast('已取消'); return; }
            console.error('[条目导出] 分享失败', err);
            toast('不支持原生导出，改用浏览器方式', 3600);
          }
        }
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = file; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 3000);
        toast('已导出 ' + entries.length + ' 条');
      } catch (err) {
        toast('导出失败：' + ((err && err.message) || err), 4000);
      }
    };
  };

  const importEntries = (btnId, fileId) => {
    const btn = $(btnId), inp = $(fileId);
    if (!btn || !inp) return;
    btn.onclick = () => inp.click();
    inp.onchange = async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file || !_wbCtx) return;
      try {
        const data = parseJsonSafe(await file.text());
        let incoming = [];
        if (Array.isArray(data)) incoming = data;
        else if (Array.isArray(data.entries)) incoming = data.entries;
        // ⚠️ 酒馆世界书（v0.3.1）：{ entries: { "0": {...}, "1": {...} } } —— entries 是
        //    【对象】不是数组。这里原来直接弹 toast 让用户自己转格式，现在【认它】。
        else if (data.entries && typeof data.entries === 'object') incoming = fromSillyTavern(data.entries);
        // ⚠️ 整份世界书文件（{groups, solo}）从这里进来时，按【当前在哪个页面】挑（v0.4.1.3）。
        //    起因（用户实测）：在某个角色的「设定」页点 ⤓ 导入自己的世界书文件，
        //    进来的却是【角色组】那 8 条 —— 旧代码先命中 data.groups 那一支就返回了，
        //    solo 里那 34 条一条都进不来（实测：导入后 solo 仍是 34 条，等于白导）。
        else if (data.groups || data.solo) {
          const gs0 = Array.isArray(data.groups) ? data.groups : [];
          const ss0 = Array.isArray(data.solo) ? data.solo : [];
          let pick = [];
          if (_wbCtx.kind === 'solo') {
            pick = ss0.filter(s => s && s.charId === _wbCtx.id);
            if (!pick.length) pick = ss0;             // 认不出是哪个角色 → 退回归并全部 solo
          } else {
            pick = gs0.filter(g => g && g.id === _wbCtx.id);
            if (!pick.length) pick = gs0;             // 不是这一组 → 退回全部组
          }
          if (!pick.length) pick = gs0.concat(ss0);   // 两边都没有 → 全并（老行为兜底）
          incoming = pick.reduce((acc, x) => acc.concat((x && x.entries) || []), []);
        }
        // 常驻档（pos === 'always'）不需要触发词，别把它一起滤掉（v1.21.51）
        // ⚠️ 待确认的条目同样不能滤（v0.3.1）：它们正是因为"没读懂触发条件"才被标出来，
        //    在这里滤掉等于又悄悄丢一遍 —— 而且用户连个提示都看不到。
        incoming = incoming.filter(x => x && x.content
          && (x.needsReview === true || x.pos === 'always' || (x.keys || []).length));
        // 限长（v1.21.53）：世界书文件同样是外面来的，一条塞几 MB 会撑爆提示词和存储
        incoming = incoming.map(x => ({
          ...x,
          title: String(x.title || '').slice(0, 120),
          content: String(x.content).slice(0, 20000),
          keys: (x.keys || []).map(k => String(k || '').trim().slice(0, 64)).filter(Boolean).slice(0, 64),
        }));
        if (!incoming.length) {
          // 酒馆那种 { entries: {...} } 在上面已经被 fromSillyTavern 接住了（v0.3.1），
          // 走到这里说明是真的没有可用条目（空文件 / 全是空内容 / 结构不认识）。
          toast('这个文件里没有能用的条目', 3400); return;
        }
        const cur = await wbLoadEntries(_wbCtx);
        // ⚠️ 同标题不再"跳过"，而是【更新内容】（v1.21.24 修，审计第 13 条）。
        //
        // 起因：老写法只比 title —— `new Set(cur.map(x => x.title))`。
        // 想导入更新版世界书时，同标题的新条目一个都进不来，
        // toast 还说"这些条目已经都有了，没有重复导入"，用户以为导成功了。
        // 实测证据：actuallyAdded:["雾之湖"]、silentlyDropped:["红魔馆（内容不同也被丢弃）"]。
        // 标题显然不是唯一标识，拿它当唯一键是错的。
        const byTitle = new Map(cur.map(x => [x.title, x]));
        let updated = 0;
        let onOnly = 0;   // 只有启用状态不同的条数（不动本地值，但如实报告）
        const add = [];
        for (const x of incoming) {
          const old = byTitle.get(x.title || '未命名');
          if (old) {
            // 内容或触发词有变才动，避免无意义的重写
            const sameContent = old.content === x.content;
            const sameKeys = JSON.stringify(old.keys || []) === JSON.stringify(x.keys || []);
            // pos 也算内容（v1.21.51）：它和内容是同一份设定的一部分，跟着文件走；
            // ⚠️ on 仍然不动 —— 开关是本地状态，理由见下面那段。
            const samePos = (old.pos || 'front') === (x.pos || 'front');
            if (!sameContent || !sameKeys || !samePos) {
              old.content = x.content;
              old.keys = x.keys;
              if (WBP_ORDER.indexOf(x.pos) >= 0) old.pos = x.pos;
              // ⚠️ 不再覆盖 old.on（v1.21.25 修，复审 ★9）。
              //
              // 起因：原来写 `if (x.on !== undefined) old.on = x.on !== false`，
              // 没有任何谁更新的判断 —— 而导出时 on 是被完整带上的，
              // 所以最自然的用法（导出 → 改内容 → 导回）必然触发：
              // 本地手动开启的条目会被文件里那个旧快照的 on:false 静默停用。
              //
              // 开关是【本地状态】，跟随文件会静默改变用户的设置，所以保留本地值。
              updated++;
            } else if (x.on !== undefined && (old.on !== false) !== (x.on !== false)) {
              // ⚠️ 只有开关不同时也不能静默跳过（v1.21.25 修，复审 ★8）。
              // 原来的判据不含 on，于是这种情况被整块跳过，
              // 紧接着还提前 return 说"没有要更新的"—— 把未生效的变更说成没变化。
              // 现在如实报告，但【不动本地值】（理由同上）。
              onOnly++;
            }
          } else {
            add.push({ id: uid(), title: x.title || '未命名', keys: x.keys, content: x.content,
                on: x.on !== false, pos: WBP_ORDER.indexOf(x.pos) >= 0 ? x.pos : 'front' });
          }
        }
        if (!add.length && !updated) {
          toast(onOnly ? ('有 ' + onOnly + ' 条只有启用状态不同 —— 开关按你本机的来，没有改动内容')
                        : '这些条目内容和触发词都一样，没有要更新的', 4000);
          return;
        }
        await wbSaveEntries(_wbCtx, cur.concat(add));
        await renderWbEntries();
        await refreshWbSubs();
        toast('导入完成：新增 ' + add.length + ' 条' + (updated ? '、更新 ' + updated + ' 条' : '') + (onOnly ? '（' + onOnly + ' 条只有开关不同，按本机设置保留）' : ''), 4000);
      } catch (err) {
        toast('导入失败：' + ((err && err.message) || err), 4000);
      } finally { e.target.value = ''; }
    };
  };

  exportEntries('btn-wbe-export');
  importEntries('btn-wbe-import', 'wbe-import-file');
  exportEntries('btn-wbs-export');
  importEntries('btn-wbs-import', 'wbs-import-file');
}




// ================= 联网搜索（手动触发）=================
// 设计：默认纯本地。只有用户明确打「/搜 xxx」才联网。
// 不自动判断、不自动触发 —— 省额度，也避免"我搜了半天没找到"这种话被误当成指令。

// ================= 一轮里的附加功能（v0.4.4）=================
// 「＋」抽屉里挂上的功能 = 这一轮的额外指令，和正文分开走：
// 正文照旧进历史，功能参数只在【这一轮】生效、落库成消息上的 tags。
// 以后加功能只改这张表 —— 抽屉、参数槽、气泡标签、手打命令全都从它派生。
const TURN_CMDS = [
  // cmd = 手打命令名（老习惯「/搜 关键词」照样能用）
  { k: 'search', ico: '🔍', label: '联网搜索', cmd: '搜', ph: '要搜什么？例如：今天北京天气' },
  { k: 'direct', ico: '✎', label: '本轮更改', cmd: '改', ph: '这一轮想怎么演？例如：用可爱向的写法' },
  // 剧情方向（v0.4.3.2）：和「本轮更改」不同层 —— 那个管"怎么写/怎么演"，
  // 这个管"事往哪发生"。她要照方向推进，但不必一步走完。
  // ⚠️ aliases 不是装饰（0.5.8.9）：原来 parseSlashCmds 的正则里硬写着「剧情」，
  //    走三元的兜底映射到 plot。改成查表之后表里没有 cmd === '剧情' 的条目，
  //    这条现成命令会当场失效 —— 所以别名必须搬进表里，跟着 cmd 一起被收集。
  { k: 'plot', ico: '🧭', label: '剧情方向', cmd: '向', aliases: ['剧情'], ph: '这一轮大概往哪走？例如：她开始起疑心，气氛往下沉' },
  // 剧情小纲（0.5.8.9）：他这一轮【先看一眼怎么演、改完再发】。
  // 和「剧情方向」的差别：方向是他随口给一句，小纲是确认过的三条（怎么演/到哪儿为止/别碰），
  // 由独立一次请求生成，存在消息的 tags 上，只对这一轮算数。
  { k: 'outline', ico: '📋', label: '剧情小纲', cmd: '纲', ph: '点「生成」出三行，或者自己写。改完再发。' },
  // 绝对指令（0.5.3.7）：比「本轮更改」高一层 —— 一直挂着，直到手动撤，
  // 并且明写「和上面任何一条冲突，让位的是那一条」。会盖掉人设和写法规则，
  // 所以挂上时要提醒一次「写歪了算你的」。
  // 注意：它【没有】cmd 字段 —— 手打命令（/搜 /改 /向）解析不到的就不进这张表，
  // 只能从「＋」抽屉挂。它跨轮活着，做成一次性手打命令反而容易让人误以为只这一轮。
  { k: 'hard', ico: '⚡', label: '绝对指令', ph: '角色必须照这个来。会盖掉软件的写法规则和人设 —— 写歪了算你的，点 ✕ 随时撤。' },
  { k: 'image', ico: '🖼', label: '发送图片' },
];

/** 标签 k → 功能配置（认不出来的返回 null，不炸） */
function cmdCfg(k) {
  return TURN_CMDS.find(c => c.k === k) || null;
}

/** 手打命令名 → 功能 k。名字只有一处来源：上面那张 TURN_CMDS 的 cmd / aliases。
 *
 *  ⚠️ 0.5.8.9 之前这里是个三元兜底：
 *      `m[1] === '搜' ? 'search' : (m[1] === '改' ? 'direct' : 'plot')`
 *    它意味着【任何没被显式列出的命令都会静默算成剧情方向】——
 *    只给正则加一个 `纲` 而不改三元，`/纲 xxx` 的标签、参数槽、气泡 chip
 *    全都显示正确，但注入位置、截断、turnInj 全部走到 plot 那条路上。
 *    这种错不报错、界面也对，只有回复不对劲 —— 比报错难查十倍。
 *    现在改成表驱动：加功能只改那张表，正则和映射都从它来。 */
const _SLASH_CMD_K = (() => {
  const m = new Map();
  for (const c of TURN_CMDS) {
    if (c.cmd) m.set(c.cmd, c.k);
    for (const a of (c.aliases || [])) m.set(a, c.k);
  }
  return m;
})();

/** 正则转义：命令名现在是数据，不是字面量，将来若有人加个带元字符的别名，
 *  不转义会直接抛 SyntaxError（整个文件加载失败）。 */
function _reEsc(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 解析手打的 /搜 /改：命令必须【独占一行】，其余行拼成正文。
 *  为什么不做「/搜(关键词)」这种括号提醒范围：括号会进正文、进她的上下文，
 *  显示侧的正则也会碰到它 —— 独占一行既好解析又好读。 */
function parseSlashCmds(text) {
  const names = [..._SLASH_CMD_K.keys()].map(_reEsc).join('|');
  if (!names) return { cmds: [], text: String(text || '').trim() };
  const re = new RegExp('^\\s*[/／](' + names + ')\\s*[:：]?\\s*(.*)$');
  const cmds = [], rest = [];
  for (const ln of String(text || '').split('\n')) {
    const m = ln.match(re);
    if (m) cmds.push({ k: _SLASH_CMD_K.get(m[1]), arg: m[2].trim() });
    else rest.push(ln);
  }
  return { cmds, text: rest.join('\n').trim() };
}

/** 合并「＋ 里挂的」和「手打的」：同一功能只留一条，后写的覆盖先写的 */
function mergeCmds(a, b) {
  const out = [];
  for (const c of [...(a || []), ...(b || [])]) {
    if (!c || !c.k) continue;
    const arg = String(c.arg || '').trim();
    const i = out.findIndex(x => x.k === c.k);
    if (i < 0) out.push({ k: c.k, arg });
    else if (arg) out[i] = { k: c.k, arg };
  }
  return out;
}

/** 读一条消息挂了哪些功能。v0.4.4 之前只有 searched 一个字段 ——
 *  折算成标签读【只读不改】：老备份里的消息照样显示得出来。 */
function tagsOf(m) {
  const t = Array.isArray(m && m.tags) ? m.tags.filter(x => x && x.k) : [];
  if (m && m.searched && !t.some(x => x.k === 'search')) t.unshift({ k: 'search', arg: m.searched });
  return t;
}

/** 这个角色现在能不能搜：角色三态 > 全局开关 */
function canSearch(char, s) {
  const pol = char && char.searchPolicy;
  if (pol === 'off') return false;
  if (pol === 'on') return true;
  return !!s.searchOn;
}

/**
 * 执行搜索并返回要注入的一段文本。
 * 失败时返回 { block:null, err:'...' } —— 不抛，让对话照常进行。
 */
async function runSearch(query, P) {
  if (!searchKeyFor()) return { block: null, err: '还没填搜索 Key（设置 → 联网搜索）' };
  try {
    const re = await webSearch({
      provider: S.searchProvider,     // v0.4.0：多后端，默认 tavily
      apiKey: searchKeyFor(),         // 智谱那条可以复用主 key（见 searchKeyFor）
      query,
      max: Number(P.searchCount) || 5,
      signal: abortCtl ? abortCtl.signal : undefined,
    });
    if (!re.results.length && !re.answer) return { block: null, err: '没搜到相关内容' };
    return { block: formatSearch(re, query), err: null, n: re.results.length };
  } catch (e) {
    return { block: null, err: (e && e.message) || '搜索失败' };
  }
}

/**
 * 把一条 solo 记录写库前【先认领主键】（v1.21.25 抽取，复审 ★10）。
 *
 * ⚠️ 不能加「只有 charId 被映射过才认领」的短路条件。
 *
 * 起因：原来两处都写成 `nid !== s.charId ? await wb.solo(nid) : null`，
 * 于是备份里的 charId【本来就能命中本机角色】时 old = null，直接用外来主键 put：
 *   · 外来主键与本机某条撞车 → 整条覆盖，静默删掉本机那个角色的单独设定
 *   · 主键不同 → 库里出现两条同 charId 的 solo，而 wb.solo() 只取第一条，
 *     第二条成了永久孤儿
 * 实测：本机 OWN2/WW「WW的原设定」被外来同主键整条覆盖成「外来新」。
 *
 * 这个函数已经是【第三次】在 solo 上修的漂移了，抽出来给两条路径共用。
 */
/**
 * 把一份数据里出现的「旧 charId」映射到本机的角色 id（v1.21.24 新增，审计第 8 条）。
 *
 * 起因：世界书页那个「导入」是独立于 applyImport 的另一条路径，
 * 它把 groups/solo 【原样写库】，既不校验角色是否存在，也不做 charId 重映射。
 * 换设备（角色 id 不同）导入后，组指向一批本机不存在的 id →
 * 世界书对任何角色都不生效，而 toast 仍报"已导入 N 个角色组"，是【假成功】。
 *
 * 策略与 applyImport 保持一致：先按 id 命中，其次按【角色名】匹配本机同名角色。
 * 返回 { map, ghosts } —— ghosts 是本机找不到的旧 id，调用方要如实报告。
 */

async function buildCharIdMapFrom(data) {
  const map = new Map();
  const local = await chars.all();
  const byId = new Set(local.map(c => c.id));
  const byName = new Map(local.map(c => [String(c.name || '').trim(), c]));
  const ghosts = new Set();
  // 数据里出现过的 candidate id：characters[].id + solo[].charId + groups[].members[]
  const seen = new Set();
  // ⚠️ characters 和 charNames 都要认（v1.21.32 修，复审 #3）。
  // 世界书导出的文件只有 charNames。
  const _srcChars = (data.characters && data.characters.length) ? data.characters
                  : (Array.isArray(data.charNames) ? data.charNames : []);
  // ⚠️ v1.21.40：文件里【一个名字来源都没有】时，下面的 ghost 判定整个不成立。
  //
  // 判"这个 id 本机没有"需要知道它对应哪个角色：按 id 查不上时，只能按名字认领。
  // 而最小导出（只有 worldbook.solo、没有 characters/charNames）里，
  // solo 记录是 { id, charId, entries } —— 压根没存角色名（见 db.js 的 wbSolo）。
  // 于是每个 id 都落进 ghosts，调用方（2883 / 2890）据此 filter 掉，
  // 表现是【整份世界书导进来一条不剩，却报"跳过 N 个本机不存在的角色"】。
  //
  // 有名字来源却查不到这个 id，那才是真的外来角色。来源整体缺失时不该下判断：
  // 保留原 id 写进去，孤儿条目还有机会被「世界书孤儿自检」找回来；
  // 在这里静默过滤掉，就永远找不回来了。
  const _canResolve = _srcChars.length > 0;
  for (const c of _srcChars) if (c && c.id) seen.add(c.id);
  for (const s of (data.solo || [])) if (s && s.charId) seen.add(s.charId);
  for (const g of (data.groups || [])) for (const id of (g.members || [])) if (id) seen.add(id);
  for (const id of seen) {
    if (byId.has(id)) continue;                       // 本机就有这个 id
    if (!_canResolve) continue;                       // 文件里没有名字来源 → 无从判定，原样保留
    // ⚠️ 取名字必须和上面同源，用 _srcChars（v1.21.34 修，复审 新2）。
    //
    // 起因：v1.21.32 我只改了"候选 id 集合"用 _srcChars，忘了这里取名字仍查 data.characters ——
    // 而 charNames-only 的文件里 data.characters 是 undefined → nm 恒 undefined →
    // 【自己导出的世界书文件永远导不回来】（本机角色改认领的一律进 ghosts）。
    // 教训：改"数据来源"时，把同一函数里所有取该数据的地方一起改 —— 这是连续第 5 轮的同一个根因。
    const nm = _srcChars.find(c => c && c.id === id);
    const target = nm && byName.get(String(nm.name || '').trim());
    if (target && target.id !== id) map.set(id, target.id);   // 按名字认领
    else ghosts.add(id);
  }
  return { map, ghosts };
}

async function putSoloClaimed(nid, rec) {
  const old = await wb.solo(nid);
  // ⚠️ rec.id 可能是 undefined —— 手写的世界书文件里 solo 常常不带 id（v1.21.54 修，审计发现）。
  //    wbSolo 的 keyPath 是 'id'，undefined 主键会让 put 同步抛 DataError，
  //    而这一抛会从当条起中断【整段】世界书导入（组和后面的 solo 全不写），
  //    用户在 applyImport 那条路上还只看到一句「导入完成」（那里的 catch 是空的）。
  const id = old ? old.id : ((rec && rec.id) ? rec.id : uid());
  // 条目形状顺手净化：entries 不是数组、或里面混着 null / 非对象，
  // 会让条目页 entries.map 直接抛（页面点进去什么都不发生）。写入侧就该挡住。
  const entries = Array.isArray(rec && rec.entries)
    ? rec.entries.filter(e => e && typeof e === 'object')
    : [];
  await wb.putSolo({ ...rec, id, entries, charId: nid });
}

// ================= 发送 =================
async function buildHistory(charId = curCharId, rounds = S.contextRounds) {
  const all = await msgs.list(charId);
  // 分支（v0.5.1.2）：喂给模型的是【活动那一条线】，不是全表 ——
  // 全表会把被切走的旧分支也塞进去，她读到的历史里就同时有两套后续。
  const path = await activePath(charId, all);
  // 以前这里读的是全局 S.contextRounds，角色编辑页那个「上下文轮数」滑条
  // 存进了角色却从来没被用过，拖了没反应。
  const n = (rounds || 20) * 2;
  return path.slice(-n);
}

/**
 * 当前这条分支上的消息（v0.5.1.2）。
 *
 * 「当前对话」这个语义在 app.js 里有几十处 —— 但只有一部分该按分支算：
 * 渲染、上下文、菜单里那几条「对最后一条说的」操作要看分支；
 * 归档统计、备份导出、记忆整理要看全量（一条被切走的分支不该从备份里消失）。
 * 所以这里不做成 msgs.list 的默认行为，而是单独一个名字，让每个调用点显式选。
 */
async function curMsgs(charId, limit = 0) {
  const all = await msgs.list(charId);
  return await activePath(charId, all, limit);
}

/**
 * 活动分支上的【全量】消息（含已归档）。v0.5.1.6
 *
 * 和 curMsgs 只差一处：带归档。给"要读完整条线"的管线用 ——
 * 归档总结、长期记忆总结、归档自己（判断该收哪几条）。
 *
 * 为什么必须按分支：v0.5.1.5 之前这三条管线读的都是 msgs.list(cid,0,true)，
 * 也就是【所有分支的并集】。后果不是理论上的 ——
 * 在第 10 天从 A 线重聊出 B 线，A 线里"她答应过跟你走"照样被提炼成长期记忆，
 * 之后在 B 线她突然提起一件从未发生的事。分支越多，记忆里的"正史"越乱。
 *
 * 为什么还要带归档：归档只是"不进上下文、不参与计数"，原文还在库里、
 * 还在同一条线上。总结漏掉归档段 = 整段历史记忆断层。
 */
async function curMsgsAll(charId) {
  const all = await msgs.list(charId, 0, true);
  return await activePath(charId, all);
}

/**
 * 给历史消息挂时间标记（C-B，2026-09-28 新增）。
 *
 * 做法是【稀疏】的：只在时间真的变了的那个"接缝"上标一条，
 * 同一天同一时段里连着说的几十条一个标记都不加。
 *
 * 为什么不用"每条都标"：40 条 × 8 token ≈ 320 token/轮，而且密集的
 * 【第3天】前缀会被模型当成叙述格式学过去（角色E那种动作流人设尤其容易）。
 * 稀疏标记只出现在换时段/换天的地方，模型几乎不会模仿。
 *
 * ⚠️ 标记是【拼进 content】的，不是加字段 —— OpenAI 兼容接口的 messages
 * 只吃 role/content，多出来的字段会被忽略。所以措辞上必须让它一眼看出
 * 这是系统标注、不是对话内容（用【】包起来，并在 turnNote 里明说别模仿）。
 */
function markHistoryTime(list) {
  if (S.historyTime === false) return list;
  const out = [];
  let prevKey = null;
  let marked = 0;
  for (const m of list) {
    const s = m.story;
    // ⚠️ v1.21.39 修（复审第二轮 #7）：无 story 的消息【不要】重置 prevKey。
    //
    // 起因：v1.21.37 把 key 的粒度对齐了 fmtStory（治「连着 3 条【第 3 天 下午】」），
    // 但这一行又把 prevKey 清空 —— 只要中间夹一条无 story 的老消息，
    // 后面同一天同一时段的消息就会【再打一次】标记，渲染出两条一模一样的日期前缀。
    // 实测：A(第1天morning) / B(无story) / C(第1天morning) → A、C 都被打上【第 1 天 morning】。
    // 那正是 v1.21.37 想治的现象，等于只治了一半。
    //
    // 不重置是对的：日期前缀的作用是「告诉模型时间跳到哪了」，
    // 无 story 的消息不改变时间，就不该让后面的标记重新出现。
    if (!s || typeof s.day !== 'number') { out.push(m); continue; }
    // ⚠️ key 的粒度必须和 fmtStory 的【渲染粒度】对齐（v1.21.37 修，复审 P1-1）。
    //
    // 起因：key 含 hour，但 fmtStory 在 clockDetail 关掉时会丢掉 hour ——
    // 于是同一天同一时段、钟点不同的多条消息会【各打一次标记】，
    // 而渲染出来的前缀文本【完全相同】（连着 3 条「【第 3 天 下午】」）。
    // 模型看到重复标记，无法区分实际间隔。
    //
    // ⚠️ 全项目有三处渲染时间：clockFull / fmtStory / 这里的 key —— 改一处要看另两处。
    // ⚠️ v0.4.3 修：key 原来只到【小时】，而 fmtStory 渲染到【分钟】（app.js:449-458）。
    //   两处粒度不对齐 → 同一小时内的推进（西瓜 #138 18:00 → #140 18:50 洗澡）
    //   第二条拿不到时间前缀，模型只看到【第 7 天 傍晚 18:00】，于是"洗澡"停在刚放水那一下。
    //   这正是上面 5010-5017 那段注释警告过的 bug 类型（v1.21.37 只对齐了一半）。
    // v0.4.3：名字从 useHour 改成 useTime —— 它现在决定的是【分钟】粒度的 key，
    //   沿用旧名字会让下一个人以为粒度还是小时（这个 bug 就是这么来的）。
    const useTime = S.clockDetail && typeof s.hour === 'number';
    const key = s.day + '|' + s.phase + '|'
      + (useTime ? s.hour + ':' + (s.minute || 0) : '-');
    if (key !== prevKey) {
      out.push({ ...m, content: '【' + fmtStory(s) + '】\n' + (m.content || '') });
      prevKey = key;
      marked++;
    } else {
      out.push(m);
    }
  }
  // 一条都没标（老数据全无 story）→ 原样返回，别白建数组
  return marked ? out : list;
}

// ---------- 检测「她把给我的说明抄成了回复」（0.5.8.12）----------
//
// 起因（0.5.8.11 备份，古明地恋 idx51，2026-11-28 18:24）：用户说了一句
// 「环境刷新，她和自己身上的衣服和其他的都回来了，像是什么都没发生过一样，如果没有灵魂印记的话」，
// 她回了 2388 字 —— 从「# 相关设定」一路抄到「# 这几样这一轮别再用」，
// 连世界书正文、时间、记忆条目都在里面。usage completion 1757，是模型自己生成的。
// 逐字比对：17 句特征句有 16 句在 persona.js 里原样存在。
//
// 为什么分「至少两条特征」而不是一条：
//   正文里完全可能出现「第 1 天记下」这种正常句子（她在数日子），
//   也可能出现「你自己回复时不要写这种标记」这种引用。命中一条不能杀。
//   而真复述必然连标题带引导句一起抄 —— 实测那一条命中 5 条以上。
const ECHO_SIGS = [
  /这些是背景设定/,
  /你自己回复时不要写这种标记/,
  /这是你们对话内的剧情时间/,
  // ⚠️ 只认【行首】的标题，不认行中间的。用 [ \t]* 而不是 \s*：
  //    \s 会跨行，于是「……说完这句。\n# 相关设定」这种正文里的小标题也会被算上 ——
  //    那正是我们要抓的，但「上一段结尾换行 + 下一段以 # 开头」的 markdown 强调会误伤。
  /^[ \t]*#{1,3}[ \t]*(相关设定|现在的时间|本轮要求|你这会儿的样子|历史里的时间标记)/m,
  /第[ \t]*[0-9０-９一二三四五六七八九十百]+[ \t]*天记下[:：]/,
];

/**
 * 这条回复像不像「把本轮段整段复述了」。
 * @param {string} text
 * @returns {boolean}
 */
function looksLikePromptEcho(text) {
  const t = String(text || '');
  if (!t) return false;
  let hit = 0;
  for (const re of ECHO_SIGS) {
    if (re.test(t)) hit++;
    if (hit >= 2) return true;
  }
  return false;
}

// 她自己在正文里写出来的时间标记（B2，0.5.8.12）。
//
// 来源：markHistoryTime 只往【请求里的历史副本】拼「【第 3 天 傍晚 18:50】」，
//       从不落库 —— 所以正文里出现，只能是模型照着历史里的样子学的。
//       提示词里明明写了「你自己回复时不要写这种标记」，没管住：例子比禁令有力。
//
// 只认【行首】的、且括号里带「第 N 天」/「Day N」的：
//   · 行首 —— 正文中间方括号多半是她自己的旁白（【笑声】），不能碰；
//   · 必须带第 N 天 —— 同上，光有【】不算。
const ECHO_STAMP = /^[ \t]*【[^】]{0,60}?(?:第[ \t]*[0-9０-９一二三四五六七八九十百]+[ \t]*天|Day[ \t]+\d+)[^】]{0,40}】[ \t]*/;

/**
 * 剥掉她写进正文的时间标记。剥完变空就原样返回（同 deflavorFor 的规矩：
 * 宁可留一句多余的，也不能让这一条凭空消失）。
 * @param {string} text
 * @returns {string}
 */
function stripEchoStamp(text) {
  const t = String(text || '');
  if (!t) return t;
  let changed = false;
  const lines = t.split('\n').map(line => {
    const m = line.match(ECHO_STAMP);
    if (!m) return line;
    changed = true;
    return line.slice(m[0].length);
  });
  if (!changed) return t;
  const joined = lines.join('\n').replace(/^[ \t]*\n/, '').replace(/\n{3,}/g, '\n\n').trim();
  return joined || t;
}

/**
 * 模型回了空白/纯标点时的兜底接话（v1.21.23）。
 *
 * 设计原则（约定）：
 *   【要带上他这一轮写的内容】—— 不能是"她看着你"这种跟上下文无关的通用句。
 *
 * 取词优先级（越靠前越具体）：
 *   1. 他这轮写的【具体动作】（凑近/退开/低头/抓住…）→ 直接接那个动作
 *   2. 他这轮说的【话】→ 接一句最短的回应
 *   3. 都没有 → 退回"她没接话"，但带上她上一轮的状态，不凭空编
 *
 * ⚠️ 这里【不替她说话】。绝不写台词（写什么台词都是我在替她演），
 *    只写"她怎么不说话"——但要是【从上下文长出来的】，不是通用模板。
 */
function buildBlankFallback(userText, past, think = '') {
  const t = String(userText || '');
  // ⚠️ think 是模型的思考内容（v1.21.30 加）。
  // 只在【真的没有可写的东西】时用它当兜底素材 —— 它是最后一道保险，不是首选。
  const _think = String(think || '');
  // ⚠️ 0.5.9.25（R47 项 6）：先剥【星号】。心里话不是他说出口的话，也不该混进动作兜底。
  //    不剥的话，*“……”* 里那对引号会被下面当成台词抽走（兜底文案会去回一句她没说过的话）。
  const tNoStar = t.replace(/\*[^*]+\*/g, ' ');
  // ⚠️ 0.5.9.25（R47 项 7）：判据从「有没有弯引号」换成「有没有括号」。
  //    实测：括号派 94~100% 有括号、新格式派 0% —— 两头都干净；
  //    用引号判会栽在「新格式角色 9% 没写引号」上，那些条会被当成老格式读。
  //    有括号 = 老格式（括号里动作、括号外台词）；没有括号 = 新格式（引号里台词、引号外叙述）。
  const newFmt = !/[（(]/.test(t);
  // 引号外面那些字：新格式下是叙述（动作/神态/环境），老格式下是台词。
  const outside = newFmt ? tNoStar.replace(/[“”][^“”]*[“”]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  // 他【说出口】了什么（那才是她说得出口的）
  const spoken = (newFmt
    ? (tNoStar.match(/[“”]([^“”]{1,600})[“”]/g) || []).map(s => s.slice(1, -1)).join('')
    : tNoStar.replace(/[（(][^）)]*[）)]/g, '')
  ).replace(/[\s。，、！？…~～]/g, '');
  // 动作/描写。
  // ⚠️ 只取【第一个】括号（v1.21.23 自查）：
  //    原来把所有括号用「，」拼起来再 slice(0,36)，两个毛病 ——
  //    ① 他写三段括号时会拼成一长串，截断处断在半个词上（「他凑近，手撑着」→「他凑」）；
  //    ② 拼接本身读起来像流水账，不如只接第一件事。
  // 新格式下动作不在括号里 —— 就是引号外那一整段，同样只取第一段。
  const parens = newFmt
    ? (outside ? [outside] : [])
    : (tNoStar.match(/[（(][^）)]*[）)]/g) || []).map(s => s.replace(/^[（(]|[）)]$/g, ''));
  let act = (parens[0] || '').trim();
  // 太长就收短。⚠️ 优先按标点断（读起来完整），标点切出来太短才按字数截。
  //   原来只写了按标点切、且要求切出来 ≥4 字，结果「他凑近，手撑着…」切出「他凑近」3 字被放弃，
  //   退回按字数硬截，反而断在半句上（自查实测发现）。
  if (act.length > 24) {
    // ⚠️ 判据要宽松（自查实测踩过）：原来要求切出来的小句 ≥6 字才用，
    //   结果「他凑近，手撑着席子，…」切出「他凑近」3 字被否掉，退回硬截 →
    //   变成「他凑近，手撑着席子，脸低下来，气息都」这种断在半句上的。
    //   现在：按标点切成小句，取【前两小句】拼起来，再按字数收尾。
    const parts = act.split(/[，,、；;。！？!?]/).map(s => s.trim()).filter(Boolean);
    if (parts.length > 1) {
      let s2 = parts[0];
      if (s2.length < 8 && parts[1]) s2 += '，' + parts[1];
      act = s2.slice(0, 24);
    } else {
      act = act.slice(0, 24);
    }
  }

  // 她上一轮做了什么 —— 用来"接着刚才"，不凭空编
  let prevSelf = '';
  if (Array.isArray(past)) {
    for (let i = past.length - 1; i >= 0; i--) {
      if (past[i] && past[i].role === 'assistant' && past[i].content) {
        const cm = String(past[i].content);
        const m = cm.match(/^[（(]([^）)]{2,40})[）)]/);
        if (m) prevSelf = m[1];
        else {
          // 0.5.8.6（引号格式）：新格式下她的叙述不在括号里了 —— 取第一行【引号外】的前一小段。
          // 不补这一支的话，这一档兜底在新格式里永远取不到东西，会一路落到模型的思考内容那一步。
          const first = cm.split('\n')[0].replace(/[“”][^“”]*[“”]/g, '').trim();
          if (first.length >= 2) prevSelf = first.slice(0, 40);
        }
        break;
      }
    }
  }

  // —— 1. 他这轮有具体动作：接那个动作 ——
  if (act) {
    // 0.5.8.6：这几条兜底是【她自己的一条回复】，所以按新格式写 ——
    // 叙述不加括号，台词用一对双引号。原来那版全带括号，等于每触发一次
    // 就往历史里塞一条「老格式样本」，模型会照着学。
    return act + '——我没接话，手还停在刚才的地方';
  }

  // —— 2. 他只说了话：给一句最短的实际回应 ——
  if (spoken) {
    const s = spoken.slice(0, 24);
    return '听他说完“' + s + '”，我停了一下，才开口。\n\n“……嗯。”';
  }

  // —— 3. 什么都没写清楚：退回"她没接话"，但带上一轮的状态 ——
  if (prevSelf) {
    return prevSelf.slice(0, 30) + '。我没接他的话';
  }
  // —— 4. 最后一个素材：模型的思考内容（v1.21.30 加）——
  //
  // 什么时候会走到这里：他没写动作、没说话（或整条都是括号）、她上一轮也没有可接的话。
  // 这时模型的 content 是空的，但 reasoning 里【可能有它本来想说的方向】——
  // 从里面挑一个短的动作片段接上去，比凭空编一句"没接话"更贴近它本意。
  //
  // ⚠️ 只从 reasoning 里挑【带动作感的短片段】，不整段搬 ——
  // 那里面大多是自我盘算（"他是在等我吗？那我要不要…"），直接说出口会变成内心戏外泄。
  if (_think) {
    const cand = _think
      .replace(/[\n\r]+/g, ' ')
      .split(/[。！？!?；;]/)
      .map(s => s.trim())
      .filter(s => s.length >= 4 && s.length <= 22)
      // 挑像"动作/神态"的：含身体、动作、感官类词
      .filter(s => /(手|脚|头|眼|肩|背|嘴|唇|呼吸|顿|停|偏|低|抬|垂|碰|捻|握|松|靠|退|前进|转身|笑|叹)/.test(s));
    if (cand.length) {
      const pick = cand[0].replace(/^[（(【\[]|[）)】\]]$/g, '').slice(0, 24);
      return pick + '——我没接话';
    }
  }
  return '没接话，还在看他刚才那个样子';
}

/**
 * 把一段文本当文件导出（安卓走系统分享，桌面走下载）。
 *
 * 和世界书导出走同一条路：安卓上写进应用缓存再调 Share，会弹「保存到哪 / 发给谁」；
 * 只做浏览器下载的话，手机上等于静默存到下载目录，看不见也找不着。
 */
async function shareTextFile(name, text, title, desc) {
  const FS = capPlugin('Filesystem');
  const SH = capPlugin('Share');
  if (isNative() && FS && SH) {
    try {
      const res = await FS.writeFile({
        path: name, data: text, directory: 'CACHE', encoding: 'utf8', recursive: true
      });
      await SH.share({ title, text: desc, url: res.uri, dialogTitle: '保存到哪，或发给谁' });
      toast('已导出：' + name, 3200);
      return;
    } catch (err) {
      const msg = String((err && err.message) || err);
      if (/cancel|取消/i.test(msg)) { toast('已取消'); return; }
      console.error('[文本导出] 分享失败', err);
      toast('这台设备不支持原生导出，已改用浏览器方式', 4000);
    }
  }
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  toast('已导出：' + name, 3200);
}

/**
 * 导出当前角色的对话为 Markdown。
 *
 * ⚠️ 取消息用 includeArchived=true：归档只是「不再进上下文」，原文还在库里，
 * 导出时把它们丢掉，用户会以为「写过的那些没了」。
 */
async function exportChatMarkdown() {
  try {
    if (!curCharId) { toast('先在角色列表里选一个角色'); return; }
    const char = allChars.find(c => c.id === curCharId) || curChar;
    const list = await msgs.list(curCharId, 0, true);
    if (!list.length) { toast('这个角色还没有聊天记录'); return; }
    const md = buildChatMarkdown({ char, messages: list });
    await shareTextFile(markdownFileName(char && char.name), md,
      '梦弦居 · 对话导出', ((char && char.name) || '对话') + ' 的记录（Markdown）');
  } catch (e) {
    toast('导出失败：' + ((e && e.message) || e), 4200);
  }
}

/**
 * 发一条消息。
 *
 * @param {object} [opts]
 * @param {boolean} [opts.cont]  true = 「续写」（v1.21.48）：不落用户消息、也不动输入框，
 *                   只让模型接着上一轮往下写。其余链路（历史 / 记忆 / 落库 / 渲染）完全一样。
 * @param {number} [opts.autoRun]  群聊「自动续一幕」专用（v0.4.1.4）：这是自己往下演的第几幕
 *                   （0/不传 = 不是自动的）。它和 cont 一起用，但【不认"上一轮是谁说的"】——
 *                   自动续幕是让轮次自然往下走，不是钉住同一个人继续说。
 * @param {string} [opts.sameSpeaker]  群聊专用（v0.4.0 复查）：这一轮必须由这个成员说。
 *                   重新生成 / 换一个版本时由调用方传进来 —— 它们会先删掉旧回复，
 *                   所以必须在【删之前】把"刚才是谁说的"取好，不能等 send() 自己去读。
 * @param {boolean} [opts.noUserMsg]  "从这里重聊"专用（v0.5.4）：不落用户消息，新回复直接挂在
 *                   当前活动叶子下面，与旧那一版并排成为兄弟。那句话早就进历史了，再写一条
 *                   一样的等于把同一句问两遍。
 * @param {boolean} [opts.regen]  这一轮是"重新生成 / 换一个版本"（v0.5.0.4）：不是在往前演，
 *                   是把同一轮重演一遍。剧情卡的轮数计数和自动判定标的 done 都要据此跳过/清掉。
 *
 * 为什么续写要做成 send 的一个分支、而不是另写一条生成路径：
 * 这条路径上挂着几十个已经踩过的坑（时间标记、记忆节奏、滚动摘要失效、
 * 中断后留半截、失败回滚…）。另写一条等于把这些坑全部重新踩一遍。
 */

/**
 * 某个角色此刻的【剧情】钟点（v0.5.5.4）。
 *
 * 为什么需要它：deriveLife / lifeRndFor 原来一律读 new Date().getHours()，
 * 而用户的时间条大多是手动锁住的（clockState.locked）。于是剧情 11 点中午、
 * 真实钟点凌晨 0 点，生活状态按真实钟点算成「在被窝里躺着，还没睡」——
 * 她会写出「中午在被窝里」这种自相矛盾的开头，模型只能硬圆。
 *
 * 当前角色读 clockState；主动消息可能发给别的角色（定时器按真实间隔跑），
 * 那时拿不到它的 clock，退回真实钟点 —— 宁可偶尔不同步，也不要读错别人的时间。
 */
function storyHourFor(charId) {
  if (!charId || charId === curCharId) {
    const h = clockState && Number(clockState.hour);
    if (Number.isFinite(h)) return h;
  }
  return new Date().getHours();
}

/**
 * 「她这会儿在做什么」用的确定性伪随机（v0.5.4.3）。
 *
 * 同一个角色 + 同一个小时 → 同一条活动、同一个忙/闲。
 * deriveLife 接受 rnd 参数（e2e 用它注入固定序列），这里只是给线上调用一个稳定的种子：
 * 不稳定的生活比没有生活更假（上一轮值夜班、下一轮看书）。
 *
 * ⚠️ v0.5.5.4：第二个参数从【时间戳】改成【小时数】，而且必须和喂给 deriveLife
 *    的 ctx.hour 是同一个值。只改 deriveLife 不改这里的话，剧情钟点不变、种子
 *    却按真实钟点每小时跳一次 → 同一个剧情小时里 activity 会漂，比原来更乱。
 */
function lifeRndFor(charId, hour) {
  const hh = Number.isFinite(Number(hour))
    ? ((Math.floor(Number(hour)) % 24) + 24) % 24
    : new Date().getHours();
  const key = String(charId || '') + '#' + hh;
  let s = 0;
  for (let i = 0; i < key.length; i++) s = (s * 31 + key.charCodeAt(i)) | 0;
  s = Math.abs(s) || 1;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

async function send(opts) {
  // T2 P0-2：发新消息 = 现场变了。上一个操作（编辑重发/删除）回来时不许再抢焦点。
  ++_opSeq;
  // 活人感 v2 总开关（DEFAULTS.liveV2）。两档：undefined/true = 开，false = 关。
  //
  // ⚠️ 必须声明在【函数第一行】：这个函数体里有两段互不嵌套的 try/catch
  //    （第一段从 Psyche 状态读到「发送失败就 return」结束，第二段是真正的生成段）。
  //    0.5.3.6 一开始把它声明在第一段的 try 里面，于是第二段一引用就是
  //    `Cannot find name 'LIVE'` —— tsc 报了 4 处（7432/7549/7868/7874 附近），
  //    CI 只认语法错、不认这个，所以静态检查是绿的、运行时却会 ReferenceError。
  //    这类「跨 try 块的作用域」坑在本文件里踩过不止一次，别再挪位置。
  const LIVE = S.liveV2 !== false;
  // 这一轮有没有发生过【跨天】时间跳变（用户输入的检测、她回复的检测各可能触发一次，取或）。
  // ⚠️ 和上面的 LIVE 是同一个坑：必须声明在函数顶层。
  //    时间检测在【第一个 try】里，跳天回写和 beat 推进在【第二个 try】里。
  //    0.5.9.14 第一版把它写进了第一个 try，tsc 当场报 Cannot find name ——
  //    CI 只认语法错，静态检查是绿的，运行时才会 ReferenceError。
  let _clockJumpThisTurn = false;
  // 绝对指令（0.5.3.7）：这会儿挂着的（角色级、跨轮）。空串 = 没挂，那一段不出现。
  // 在这里取一次快照：发送过程中用户再去改槽，这一轮仍按发出去那一刻的那句算。
  const _hardArg = (hardCmd && String(hardCmd.arg || '').trim()) || '';
  const cont = !!(opts && opts.cont);
  // 分支重来（v0.5.1.2）：「从这里重聊」之后接着生成，但【不写新的用户消息】。
  // 用户已经停在那条消息上，再存一遍同一句会在历史里留下两个一模一样的问句，
  // 更要紧的是新回复会挂在一条新消息下面 —— 它跟旧回复就不是兄弟了，
  // 菜单里也就没有了「切到另一个走向」，分支等于白做。
  const noUser = !!(opts && opts.noUserMsg);
  // 这一轮到底喂了什么（v0.5.1.1）：快照在下面拼提示词之后才填，落库时挂在第一条
  // assistant 消息上。声明提到函数顶层 —— 它要在 try 里赋值、在 try 里的落库循环里读。
  let turnInj = null;
  // Psyche v1（0.5.3.6）：这一轮的判断结果（withhold / beats / read / 状态读数）。
  // 声明在函数顶层的原因和 turnInj 一样：在 try #1 里赋值、在 try #2 的落库处读。
  let turnPsy = null;
  // 活人感 v2（这一轮的三件附加料）——同样必须声明在函数顶层：
  // 它们是在 try #1 里算出来的，却在 try #2 的提示词拼装、重写、落库、上屏里读。
  // 声明在 try #1 里面 = 块作用域，跨到 try #2 就是 ReferenceError（e2e 逮到过）。
  let psyBefore = null;   // 这一轮的 psyche 读数（上屏节奏要看它的 life.busy/energy）
  let psyDir = null;      // 判断层的输出（move/mood/withhold…），落库时挂到消息上
  let innerText = '';     // 这一轮的独白（归一后），进提示词、也进「这一轮用了什么」
  let sysStable = '';     // 稳定前缀，独白/判断这两趟都要用「同样的 system 前缀」
  // 群里重新生成 / 换版本时，由调用方把"刚才说话的那个人"传进来（v0.4.0 复查）。
  // ⚠️ 必须在【删消息之前】取好再传 —— regenerate() 先删掉旧回复再调 send()，
  //    那时候再去读"上一条回复是谁"读到的是更早的那条了。
  const sameSpeaker = (opts && opts.sameSpeaker) || '';
  // 「从这段起重写」（v0.5.4.6）：用户长按选中的那几段原文，已经由代码锁死。
  // 模型的输出会接在它后面（拼接在落库前，不在提示词里指望模型照抄）。
  const keepPrefix = String((opts && opts.keepPrefix) || '').trim();
  // 自动续一幕（v0.4.1.4）：这一轮是"她们自己往下演"的第几幕（0 = 不是自动的）
  const autoRun = Number((opts && opts.autoRun) || 0);
  // 他主动开口 = 重新上弦（v0.5.1.7）。autoRun 只有自动串联那一支才传，
  // 0 就代表"这一轮是人按的"——停止键 / 阅读模式 / 抽屉设的那道闸到这里才解除；
  // 顺手掐掉已经排上的下一段，否则他那句发出去之后还会再挤一段自动续写进来。
  if (!autoRun) {
    _chainStopped = false;
    if (_chainTimer) { clearTimeout(_chainTimer); _chainTimer = 0; }
  }
  // 冷场 / 自动续幕要在 finally 里判断，跨 try 边界 —— 一律在函数顶部 let
  let sceneOk = false, sceneSilent = false;
  // 长篇自动串联（v0.5.5）：段数要在 finally 里读，跨 try 边界，所以也在顶部 let
  let epicChainN = 0;
  // ⚠️ 没有角色就别往下走（v1.21.60）。
  // 全新安装进来是空的（不再自动建角色），此时点发送会带着 myCharId = null
  // 一路走到请求组装，回复落库时 charId 也是 null —— 变成一条看不见、导不出、
  // 也删不掉的孤儿消息。所有发送入口（按钮 / 回车 / 续写 / 图片 / 斜杠命令）
  // 都汇聚到这个函数，所以这里一道就够。
  if (!curCharId || !curChar) { toast('还没有角色，先去建一个'); return; }
  // ⚠️ 别静默 return（v1.21.52）：生成中按发送（或回车）什么都不发生、也没有任何提示，
  // 用户只会觉得"卡住了"。说明白一句，他就知道该先按停止。
  if (busy) { toast('她还在打字，等她说完再发下一条', 2400); return; }
  if (_pickingImages) { toast('图片还在处理，稍等一下再发'); return; }
  const input = $('input');
  const text = input.value.trim();
  // 续写允许空输入 —— 这正是它的用途：你不说话，她也往下写。
  // 分支重来（noUser）也允许空输入：那句用户消息早就在历史里了。
  if (!cont && !noUser && !text && !pendingImages.length) return;
  if (!S.apiKey) { toast('请先到设置里填写 API Key'); return; }

  // 这一轮认准发送时的那张卡：中途切了角色，回复也只落到原来那个角色名下，
  // 不会写进别人的聊天里（下面所有落库/DOM 都用 myCharId 校验）。
  const myCharId = curCharId;
  const myChar = curChar;

  const images = pendingImages.slice();
  const imageNotes = pendingNotes.slice();

  // 立刻上锁。以前 busy 是在下面一串 await 之后才置 true 的，那一小段里
  // 「重试 / 重新生成」还能挤进来再开一路请求。
  busy = true;
  $('btn-send').classList.add('hidden');
  $('btn-stop').classList.remove('hidden');
  abortCtl = new AbortController();

  // ⚠️ _cmd0 必须声明在【try 外面】（v1.21.25 修）。
  //
  // 起因：它原来在 try 块里用 const 声明，而下面兜底那段（buildBlankFallback）
  // 在 try【外面】引用它 —— 作用域早已结束，直接 ReferenceError。
  // 表现：整条回复变成「⚠ 这条没发出去_cmd0 is not defined」，
  // e2e-test2 就是这么挂的（发图片那套）。
  // ⚠️ 下面这几个变量【必须在 try 外面声明】（v1.21.25 修完整版）。
  //
  // 起因（用户截图 + 复审报告）：send() 里有【两个顺序的 try】：
  //   try #1 —— 落库/拼上下文，局部变量都声明在这里
  //   try #2 —— 流式生成 + 兜底
  // 而兜底（buildBlankFallback）在 try #2 里引用了 try #1 的局部变量 ——
  // 块级作用域在 try #1 结束时已销毁，必然 ReferenceError。
  //
  // 表现：模型回空白/纯标点时（正是要兜底的场景），整条回复变成
  //   「⚠ 这条没发出去 visibleText is not defined」
  // 而且修完一个还会接着炸下一个（_cmd0 → visibleText → pastRaw）。
  // 第一版只提到 _cmd0，漏了另两个，被复审抓回来。
  //
  // 教训：跨 try 边界用到的变量，一律在函数顶部 let 声明。
  // ⚠️ clockSnapshot 必须声明在【try 外面】（v1.21.50 修）。
  // 起因：它原来在 try 里 `const` 声明，而 catch 的回滚段要用它 ——
  // 【catch 块看不到 try 块里的 const】，一旦真走到回滚就抛
  // 「clockSnapshot is not defined」，把真正的错误盖掉，界面卡在生成中。
  // 与上面 um / apiMsgs / visibleText 是同一类错（跨 try 边界用到的变量一律提到函数顶部）。
  // ⚠️ added 必须声明在【函数顶部】：catch 里要做失败回滚，
// 而 catch 看不到 try 块里的 const（v1.21.50 的 clockSnapshot 就是栽在这上面）。
// ⚠️ speaker 也必须在这里（v0.4.0，踩了本文件自己写过的那个坑）：
//    try #1 里算出来的东西，try #2 里要用 —— 而 catch 也看不到 try 块里的 let。
//    第一版就写在了 try #1 里，结果是
//      a) 落库时 ReferenceError → 被 catch 兜住 → 把刚写好的回复整个回滚删掉
//      b) 轮次永远不推 —— 表现是"她说了话，但下一条消息就没了、而且一直是同一个人"
//    上面那段"跨 try 边界用到的变量一律在函数顶部 let 声明"的教训，这次自己又踩了一遍。
let um, apiMsgs, P = null, useVision, umSaved = false, clockSnapshot = null, added = [], speaker = null;
// 分支（v0.5.1.2）：这一轮之前活动到哪条。新消息挂在它后面 ——
// 提到这里是因为落库循环（assistant 段）和中断分支都要用它。
let _parent0 = '';
// ⚠️ placeholderId 也放这里（v0.4.1.4）：catch 里要读它，而它原来在 try 里 const ——
//    在它初始化【之前】抛错（用户消息落库失败等），catch 自己会抛
//    「Cannot access 'placeholderId' before initialization」，把真正的原因盖掉。
let placeholderId = '';
// 占位气泡里的 .gen-text。v2 起在 psyche 段【之前】就建好（不然点完发送要空等 20 秒），
// 所以声明必须留在这个函数作用域里 —— 放进下面 try 的块里，后面的上屏代码就引用不到了。
let bubble = null;
// 这一轮他是不是点名了某个人（@名字 / 名字：）—— 小说式一幕里要告诉她"你被点名了，必须接话"
let namedInText = false;
  // 上下文预算（v1.21.54）：这几个同理 —— 撞超长后的重发发生在 try #2 里，
  // 而它们是在 try #1 里算出来的，块级作用域跨不过去（上面那段教训的又一例）。
  let ctxBudget = 0, histBudget = 0, ctxFit = null, ctxRetried = false, composeApiMsgs = null;
  // 这一轮服务端给的收尾原因（v1.21.54）。'length' = 撞到 max_tokens 被截断 ——
  // 以前没人读它，半句话当完整回复落库，用户只看到"她话说一半停了"。
  let finishReason = '';
  // 这一轮的附加功能（v0.4.4）：_cmds = [{k:'search'|'direct', arg}]，
  // _cmd0 保留下来给下面「没搜成功就用原文兜底」那处判断用。
  let _cmds = [];
  let _cmd0 = null;
  // 上一轮「本轮更改」的余温（v0.4.2.2）。⚠️ 必须在【清空 carryOver 之前】先取下来：
  //   清空那一行在下面那段落库代码里，而拼本轮提示词在它之后 ——
  //   顺序反了就永远是空的（第一版就是这么写的，e2e-moodkao 抓出来的）。
  let _prevCarry = null;
  let visibleText = '';
  let pastRaw = [];
  // 「心里那一层」有没有出现过（0.5.3.4）。⚠️ 必须声明在 try【外面】：
  // 它在 try 里赋值，而下面那段重写回路在主流程（try/catch 之后），
  // 用块级 const 会直接 ReferenceError —— 症状是整轮卡在前置步骤、请求根本不发。
  let innerSeen = true;
  // v0.4.2.3 修（审计 F7）：失败回滚要连「＋」挂着的功能与「本轮更改」的余温一起还原。
  //   下面落库那段会 pendingCmds = [] 并改写 carryOver，而 catch 段以前只还原了
  //   输入框 / 图片 / 正文 / 已落库消息 —— 于是发送失败后：挂着的功能凭空消失，
  //   余温条却还挂着一条其实没发出去的要求。
  const cmdBackup = pendingCmds.map(c => ({ k: c.k, arg: c.arg }));
  const carryBackup = carryOver ? { ...carryOver } : null;
  // ⚠️ 累积模型的思考内容（v1.21.30 加，复审省略号专项 C）。
  // 模型的 content 为空、话都写在 reasoning_content 里时，兜底可以拿它当素材 ——
  // 而不是凭空编一句。注意：只当素材，不直接输出（reasoning 里有大量自我盘算）。
  let thinkBuf = '';
  try {
    // ⚠️ 续写不吞附件（v1.21.52）：续写发的是「继续往下写」那条指令，不带图
    //（见下面 cont 分支的 payload）。原来这里无条件把输入框里的图清掉 ——
    // 缩略图当场消失，用户以为图发出去了，其实既没发出去也没人告诉他。
    // 现在续写时把图【留着】，并说一句，让他改用发送。
    if (cont && pendingImages.length) {
      toast('续写不会带图片 —— 要发这张图请按发送', 3400);
    } else {
      pendingImages = [];
      pendingNotes = [];
      renderAttachPreview();
    }
    // 0.5.4.2：续写也认「＋」里挂的功能。
    //   原来是 v0.4.2.3（审计 F21）的处理：续写整段跳过落库，挂在「＋」上的功能
    //   既不注入、也不清掉，于是弹一句「续写不会带它们」告诉用户。用户 2026-10-31
    //   提的正是这条：他挂了「剧情方向」，再点 ⟳ 让她接着写，结果方向完全没影响。
    //   现在功能照样注入（装配在下面 cont 分支里），这句 toast 就没有必要了。
    input.value = '';
    syncInput();
    // 发出去了，草稿就没有存在的必要（v0.5.3.2，清单 §3.5）
    clearDraft(myCharId);

    // 1) 落库并渲染用户消息
    //
    // ⚠️ 续写整段跳过（v1.21.48）：um 保持 undefined、umSaved 保持 false。
    //    这两件事必须一起不动 —— 下面的 `pastRaw = history.filter(m => m.id !== um.id)`
    //    在 um 为 undefined 时天然放行全部历史（正是续写要的），
    //    而失败回滚那段看的是 umSaved，false 就不会去删一条不存在的消息。
    if (noUser || cont) {
      // 这一轮没有新消息（分支重来 / 续写），父节点就是当前活动叶子本身。
      //
      // ⚠️ cont 必须在这里（0.5.7.2 修，P0）。续写原来不进这个分支，_parent0 保持
      //    函数顶部的初始值 ''，落库时 am.parentId 被写成空串 = 这条消息挂到【根】上。
      //    而 branch.js 的 pathTo 走到空串就停，于是活动路径从叶子回溯一步就断。
      //    后果比"消息位置不对"重得多，有三层：
      //      · 第 3 段读写历史只剩 1 条（buildHistory 走 activePath）—— 它失忆，
      //        只能看见第 2 段那一句，然后自说自话；
      //      · 长按【他自己】的消息时 curMsgs 拿不到它 → showMsgMenu 里
      //        「if (!m) return」静默返回，菜单不弹；可 WebView 自己的长按选字照常
      //        生效 —— 用户看到的是"文字选上了、菜单没出来"，像是菜单坏了；
      //      · 退出重进时 renderMessages 会跑 seedParents，那条空串被当成"假根"
      //        接到时间上前一条 —— 于是"重进就正常"。这条不是玄学，是修复时机问题。
      try {
        _parent0 = pickLeaf(await msgs.list(myCharId), await kv.get(leafKey(myCharId), '')) || '';
      } catch { _parent0 = ''; }
    }
    if (!cont && !noUser) {
      // 打了「/搜 xxx」时，聊天记录里只留「xxx」和一个小标记 ——
      // 存「/搜 xxx」原文的话，历史里会一直拖着一串命令，读起来很出戏，
      // 而且下一轮拼上下文时会把它当台词再喂给模型。
      // 这一轮挂了哪些功能：「＋」抽屉里挂的 + 手打的 /搜 /改 合并。
      // 正文照旧进历史，功能参数只落在 tags 里 —— 历史里不留命令串。
      const _hand = parseSlashCmds(text);
      _cmds = mergeCmds(pendingCmds, _hand.cmds);
      visibleText = _hand.cmds.length ? _hand.text : text;   // 声明在函数顶部
      // 只打了命令、没写正文：用命令内容当正文（老行为，也避免空消息进水）
      if (!visibleText.trim() && !images.length) {
        const _fa = _cmds.find(c => c.arg);
        visibleText = _fa ? _fa.arg : text;
      }
      const _sc = _cmds.find(c => c.k === 'search');
      _cmd0 = _sc ? { query: _sc.arg || '' } : null;
      const _tags = _cmds.filter(c => c.k !== 'image').map(c => ({ k: c.k, arg: c.arg }));
      // 接在当前活动叶子的后面。取不到就退化成空串（当根）——
      // 宁可让它自成一条线，也不要挂到别的分支尾巴上。
      try {
        _parent0 = pickLeaf(await msgs.list(myCharId), await kv.get(leafKey(myCharId), '')) || '';
      } catch { _parent0 = ''; }
      um = { id: uid(), charId: myCharId, role: 'user', content: visibleText, images, imageNotes,
             ...(_tags.length ? { tags: _tags } : {}), ...sceneSnap(myChar),
             story: storyStamp(), parentId: _parent0, ts: Date.now() };
      // 自动连写要用的「这一轮到底挂了什么」（0.5.7.2）。必须在【清空前】存 ——
      // 下面一行清空之后，续写那几段再去读 pendingCmds 只能读到空数组。
      // ⚠️ 滤掉两类：
      //    · search —— 搜一次就够，重搜纯烧 token，还可能失败；
      //    · direct —— 它有自己的余温机制（carryOver / _prevCarry，见 buildTurnNote
      //      的 carry），这里再回退一份会和它抢语义，同一句要求被算成两个来源。
      _lastSentCmds = _cmds
        .filter(c => c.k !== 'search' && c.k !== 'direct')
        .map(c => ({ k: c.k, arg: c.arg }));
      _lastSentCmdsChar = myCharId;
      // 发出去就清空挂着的功能（v0.4.4）—— 下一轮不该继承上一轮的命令
      pendingCmds = [];
      renderCmdSlots();
      renderCmdDrawer();
      syncInput();          // 顺带把输入行下面那排 chip 也清掉
      await msgs.add(um);
      umSaved = true;   // 从这里开始，失败就要连这条一起撤，不然会跟输入框里的重复
      // 「本轮更改」的余温（v0.4.2.2）：这一轮提了 → 下一轮继续带一轮；
      // 这一轮没提 → 上一轮那条当场失效（只延续一轮，不做长尾）。
      const _direct = _cmds.find(c => c.k === 'direct' && c.arg);
      // 先记下上一轮的余温（本轮又提了就以本轮为准 → 不带旧的）
      _prevCarry = _direct ? null : ((activeCarry() || {}).arg || null);
      // v0.4.2.3 修（审计 F8）：以前这里无条件清空 —— 于是「在 A 角色界面发一条消息」
      //   会把 B 角色还没散掉的余温抹掉。余温是按角色存的（activeCarry 比 charId），
      //   只有【本轮没提要求】且【这条消息就是这个角色自己发的】时才该让它过去。
      carryOver = _direct
        ? { arg: _direct.arg, msgId: um.id, charId: myCharId }
        : ((carryOver && carryOver.charId && carryOver.charId !== myCharId) ? carryOver : null);
      renderCarryTag();
      if (curCharId === myCharId) {
        $('messages').insertAdjacentHTML('beforeend', msgHtml(um));
        markFresh($('messages').lastElementChild);
        attachMsgActions();
        scrollBottom();
      }
    } else {
      // 续写（cont）/ 分支重来（noUser）：不落用户消息。
      //
      // 0.5.4.2：续写也要认「＋」里挂的功能。用户点 ⟳ 的意思是「照我刚才挂的方向
      //   接着往下写」，但这些功能原来只在上面的 if 分支里装配（那里绑着落库），
      //   续写时 _cmds 永远是空的 —— 🔍 / ✎ / 🧭 全被静默丢掉，用户看到的就是
      //   「挂了方向也完全没影响」。
      //   ⚠️ 装配完【不清空】pendingCmds：续写不落消息，挂着的功能应该继续挂着，
      //      下一轮按发送时照样带上。也正因为不清空，失败回滚那段不用管它。
      //   ⚠️ 不取手打的 /搜 /改：续写不发送输入框里的正文，那里面的命令不属于这一轮。
      if (cont) {
        // 自动连写第 2 段起：pendingCmds 已被上一段清空，回退到「上次真正发出去的那轮」
        // 挂了什么（0.5.7.2）。
        // ⚠️ 只给 autoRun > 0（即自动串联排下来的那几段）用回退。
        //    手动点 ⟳ 要读【用户当下】挂的槽位 —— 他刚把方向 ✕ 掉，
        //    被回退又带回来就成了"删不掉"，那是比丢方向更烦人的病。
        // ⚠️ 回退还要比对角色：A 身上挂的方向不该跟着跑到 B 的消息里。
        const _fallback = (autoRun > 0 && _lastSentCmdsChar === myCharId) ? _lastSentCmds : [];
        _cmds = mergeCmds(pendingCmds.length ? pendingCmds : _fallback, []);
        const _sc0 = _cmds.find(c => c.k === 'search');
        _cmd0 = _sc0 ? { query: _sc0.arg || '' } : null;
        // 「本轮更改」的余温：续写是同一段戏的延续。这一轮没新提要求时，
        //   上一轮那句继续带（只读，不刷新 carryOver 的过期计时 —— 这一轮没落消息）。
        const _direct0 = _cmds.find(c => c.k === 'direct' && c.arg);
        _prevCarry = _direct0 ? null : ((activeCarry() || {}).arg || null);
      }
      // 输入框原样留着（用户可能正写了一半，不该被清掉）
      input.value = text;
      syncInput();
    }

    // 冷场（v0.4.1.4，默认关）：群里小概率这一轮【没人接话】。
    // 这是"设定允许的"，不是 bug —— 所以界面上要看得见（那条消息写的就是它）。
    // 只在你没点名的时候才可能发生；点名 = 你明确要她答。
    if (!cont && isGroup(myChar) && myChar.allowSilence === true
        && !pickSpeakerByText(myChar, visibleText)
        && Math.random() < 0.1) {
      const am = { id: uid(), charId: myCharId, role: 'assistant', content: '（没人接话）',
                   narration: true, ...sceneSnap(myChar), story: storyStamp(), ts: Date.now() };
      am.parentId = (um && um.id) || _parent0;   // 分支（v0.5.1.2）：冷场这条也在链上
      await msgs.add(am);
      sceneSilent = true;
      if (curCharId === myCharId) {
        $('messages').insertAdjacentHTML('beforeend', msgHtml(am));
        markFresh($('messages').lastElementChild);
        attachMsgActions();
        scrollBottom();
      }
      // ⚠️ 这里必须【自己解锁】，不能指望 finally ——
      //    send() 里是【两个顺序的 try】：这一个（落库/拼上下文）只有 catch、【没有 finally】，
      //    直接 return 的话，下面那个 try 的 finally（busy=false / 按钮复位）根本不会跑，
      //    表现是发送键消失、之后每次点发送只弹「她还在打字」，只能重启 App。
      //    e2e-groupspeak 第 4 节就是这么抓出来的（第 3 节冷场之后，第 4 节怎么发都发不出去）。
      busy = false;
      abortCtl = null;
      $('btn-send').classList.remove('hidden');
      $('btn-stop').classList.add('hidden');
      // ⚠️ v0.5.8：活动叶子也必须推到最后这一条，和正常路径（send 末尾的 setLeaf）、
      //    中断路径（半截回复那条）保持一致。漏了这一句的后果很隐蔽：
      //    落库了、DOM 也插了，但 activePath 从旧叶子回溯 —— 下一次任何全量重绘
      //    （切角色再切回来 / 进阅读模式 / 取消归档）会让【用户刚发的那条】
      //    和这条「（没人接话）」一起从屏幕上消失，长按也弹不出菜单，
      //    而下一轮新消息会变成兄弟分支。
      try { await setLeaf(myCharId, am.id); } catch { /* 钉不上还有 pickLeaf 兜底 */ }
      // 记忆任务这一轮不跑：它挂在下面那个 try 的 finally 上。
      // 代价是这条用户消息要等下一轮才进总结窗口 —— 冷场本来就没内容可提炼，可以接受。
      return;
    }

    // 全局发送计数。注意：记忆节奏【已经不用它了】——那些都改用按角色的 msgSeq。
    // 这里只作为全局统计保留着，别再往它上面挂新的节奏逻辑。
    await kv.set('sendCount', ((await kv.get('sendCount', 0)) || 0) + 1);
    // 这个角色的"累计消息序号"——只增不减。
    // 记忆的节奏（总结/查重/归档）都改用它来数：以前数的是"当前可见条数"，
    // 一旦归档或清空聊天记录，条数会变少甚至归零，节奏就静默停摆了。
    await bumpMsgSeq(myCharId);

    // 1.5) 他说的话里如果写了场景时间（「第二天」「傍晚」），把剧情时间跟上去。
    //      必须在拼 turnNote 之前做，否则这一轮注入的还是旧时间。
    // 本轮有没有发生过【跨天】跳变（用户输入和她的回复各可能触发一次，取或）。
    // 声明在函数顶层（见 LIVE 那段注释）—— 这里只赋值。
    const tick = detectClock(visibleText);
    _clockJumpThisTurn = _clockJumpThisTurn || _clockJumped;
    // ⚠️ v1.21.39 修（复审第二轮 #4）：推进前先留一份快照，失败时回滚。
    // 起因：这里已经 saveClock() 落库，但下面 catch 的回滚段【只还原输入框/图片/消息】，
    // 不管 clockState —— 于是发送失败后剧情时间永久前进（刷新也回不去），
    // 用户重发一次，时间【又】前进一天。
    clockSnapshot = tick ? { ...clockState } : null;
    // ⚠️ v0.4.0 修：这里原来是 clockState = tick（【整个换掉】）。
    //    detectClock 只返回 { day, phase, season, weather } 四个字段 ——
    //    于是每写一句「（第二天）」这种话，就把 locked / hour / minute 一起冲掉：
    //      · hour 没了 → 开了「精确时间」的话，顶部时间条的时分当场消失
    //        （和 1450 行修过的"开场白没有钟点"是同一个病，那次只修了开场白）
    //      · 而且 saveClock() 会把这个残缺对象【写进库】，刷新也回不来
    //    本文件里其它 9 处赋值用的都是 {...clockState, ...xxx}，只有这一处不是 ——
    //    这个不对称本身就说明是漏的，不是刻意。tsconfig 纳入 app.js 后第一次跑就抓到了。
    if (tick) { clockState = { ...clockState, ...tick }; await saveClock(); }

    // 2) 准备请求（P = 本角色实际生效的参数）
    P = effSettings(myChar, S);
    // 长篇档（v0.5.5）：平时 2048 够发一条消息，写整场戏会被 max_tokens 拦腰截断
    // （截断后 history 里留下半句，之后每轮都接着半句往下写）。
    // 只在这一档下抬，不动他存的设置 —— 切回别的档立刻恢复原值。
    const epicMode = P.verbosity === 'epic';
    if (epicMode && !(Number(P.maxTokens) >= 6144)) P.maxTokens = 6144;
    if (epicMode) P.contextRounds = Math.max(Number(P.contextRounds) || 20, 30);
    // 长篇自动串联：只有长篇档才认这个值；别的档位上它一律按 0 算
    epicChainN = epicMode ? Math.max(0, Math.min(4, Number(P.epicChain) || 0)) : 0;
    const history = await buildHistory(myCharId, P.contextRounds);
    // ⚠️ 撞触发词要用【没标时间】的原内容：标记里带着「下午」「晚上」这类词，
    // 会把只该被剧情文本命中的世界书条目误触发（比如天气/时段类条目）。
    // ⚠️ um 可能不存在（v1.21.50 修）：续写这一轮【不落用户消息】，um 一直是 undefined，
    // 原来的 `m.id !== um.id` 会直接抛 TypeError（读 undefined 的 id），
    // 表现是「发送失败：Cannot read properties of undefined (reading 'id')」——
    // 而续写本来就不需要排除任何一条，直接用整个 history 才对。
    pastRaw = um ? history.filter(m => m.id !== um.id) : history.slice();
    // 带时间标记的版本（C-B）—— 只给模型看，落库/渲染用的还是 history 本身。
    // 两者必须分开：如果把标记写回 msgs，它会进库、进气泡、下一轮再被标一次。
    // 去 AI 味（0.5.3.4）：发给模型的【历史副本】先洗一遍套话。
    // 为什么必须洗历史：她自己的旧消息里有 45 个「我认」，每轮都被当范例回灌 ——
    // 提示词里的禁令管不过历史，必须从喂进去的那一份下手。
    // ⚠️ 只改这份副本：库里、气泡里、导出里一个字都不动；pastRaw 也不许改，
    //    它还负责世界书触发词、上一轮剧情时间、空回复兜底，那些都该看原文。
    // ⚠️ 洗完变空就退回原文：宁可留着套话，也不能让历史里出现一条空气泡。
    const pastClean = pastRaw.map(m => {
      if (!m || m.role !== 'assistant' || typeof m.content !== 'string') return m;
      const r = deflavorFor(m.content, { model: P.model, provider: S.provider });
      return (r.hits.length && r.text.trim()) ? { ...m, content: r.text } : m;
    });
    const past = markHistoryTime(pastClean);

    // 惯性动作（0.5.3.4）：扫她最近 30 条，找出翻来覆去用的动作短语。
    // 用 pastRaw（原文）而不是 past（带时间标记）—— 时间标记里的字会污染短语统计。
    const cliches = findCliches(
      pastRaw.filter(m => m && m.role === 'assistant' && typeof m.content === 'string')
        .map(m => m.content).slice(-30),
      // 人名不进清单（0.5.8.8）。世界书标题【故意】不在这里 —— 它出现在正文里
      // 本身就是「模型在复述设定」的 bug，过滤层藏掉只会让那个 bug 更看不见。
      { limit: 6, stop: [
        ...allChars.map(c => c && c.name).filter(Boolean),
        ...(myChar && myChar.nickname ? [myChar.nickname] : []),
      ] });
    // 「心里那一层」有没有出现过（0.5.3.4）：只认成对的一对星号。
    // 用途①：提示词冷启动；用途②：生成后若还是一条都没有，触发一次补写重写。
    // 实测（tmp/ab*.mjs，deepseek-flash 各 8 轮）：光靠提示词，星号出现率在 0/8 ~ 6/8 之间随机，
    // 所以必须有一层"写完检查、没有就补"的兜底，否则这个通道等于不存在。
    //
    // ⚠️ 门槛：她说过 2 条以上，而且一条星号都没有，才算「该有了」。
    //    刚开的新对话不算 —— 否则每个新对话的第一条都会为了补一句心里话
    //    多发一次请求、让用户多等十几秒，换来的只是一句可有可无的心里话。
    const _aiHist = pastRaw.filter(m => m && m.role === 'assistant' && typeof m.content === 'string');
    innerSeen = _aiHist.length < 2
      ? true
      : _aiHist.some(m => /\*[^*\n]{1,300}\*/.test(m.content));
    useVision = images.length > 0 || needsVision(history);

    // 颜文字决策（闭环：看最近实际使用率）
    const useKaomoji = decideKaomoji(P.kaomojiFreq, past);
    // emoji 决策（v0.4.2.3 审计 F22）：和颜文字同一套闭环。
    // 档位关（<=0）时给 null —— 那时 stable 里已经写了「不要使用 emoji」，
    // 本轮段不用再说一遍；掷签只在档位开着时才有意义。
    const useEmoji = Number(P.emojiFreq) > 0 ? decideEmoji(Number(P.emojiFreq), past) : null;

    // ⚠️ 只取 active（v0.5.1.1）：被取代的旧说法不能再进提示词，
  //    否则同一件事的两个状态会一起喂给模型。
  const memories = P.longMemory ? activeOnly(await mem.list(myCharId)) : [];   // 只取这个角色自己的记忆
    // 滚动摘要：更早（已归档）的对话浓缩。和记忆是两回事——
    // 记忆是「关于他的事实」，摘要是「我们之间发生过什么」。两者互补。
    const rolling = P.longMemory ? (await getRolling(myCharId)).text : '';

    // 稳定前缀（人设 + 基础规则）——内容每轮完全一致，才能命中前缀缓存
    // 常驻世界书（v1.21.51）：只有「一直生效」那一档进稳定前缀，
    // 命中式的条目仍然走下面的 worldbookHits → 本轮段。
    const wbConst = await worldbookConst(myCharId);   // 常驻条目：进稳定前缀，也要记一笔（见下面的 turnInj）
    sysStable = buildStablePrompt(myChar, P, wbConst, keepPrefix);
    // 开场白不是长度标准（0.5.8.3）。
    //
    // 起因（用户实测）：卡里的开场白长度会影响之后几轮的回复长度 —— 模型把历史里
    // 第一条 assistant 当成了范式。几轮后它滑出可见窗口就自然失效，所以只在
    // 「开场白还在窗口里」时补一句。
    //
    // ⚠️ 两句都不能省：
    //   1. 追加内容是【纯文本】，绝不能带 `# ` 前缀。e2e-appearance.mjs:102 断言
    //      「# 你此刻的样子」必须是把 /^# (.+)$/gm 抓出来的最后一个标题；
    //      这里是纯文本就不会进那份名单，那条断言照旧过。
    //   2. 必须追加在 sysStable 构建之后、不回头改 buildStablePrompt ——
    //      追加在末尾不动前面的 token，前缀缓存照旧命中。
    //
    // 判定「开场白还在窗口里」：可见历史的第一条就是 assistant。
    // 不用给消息加字段、不用迁移老数据；几轮后窗口一滑自然为 false。
    // 开场白被归档后不在 msgs.list 里，findIndex 返回 -1，也跟着 true 不了。
    if (pastRaw.findIndex(m => m && m.role === 'assistant') === 0) {
      sysStable += '\n\n（开场白那一段只是开场，不要拿它的长度当标准；这一条按上面定的长度写。）';
    }
    // 世界书：拿"用户这句 + 最近几条"去撞触发词。
    // 必须用 past（不含刚才那条还没写进去的），再补上本轮 text ——
    // history 里最新一条就是本轮用户消息，重复拼会命中两次（虽然去重后无影响，但没必要）。
    const wbText = [visibleText].concat(pastRaw.slice(-WB_LOOKBACK).map(m => m.content || '')).join('\n');
    const worldbookAll = await worldbookHits(myCharId, wbText);
    // 深度插入的条目（酒馆 position:4 + depth）【不进本轮段】—— 它们要按深度塞进历史里
    //（v0.4.2.1，见 withDepthSystems）。分错地方就会变成"每条都糊在最后"。
    const wbDepth = worldbookAll.filter(h => h && h.pos === 'atdepth');
    const worldbook = wbDepth.length ? worldbookAll.filter(h => h && h.pos !== 'atdepth') : worldbookAll;

    // 上一条消息的剧情时间 —— 用来算"距现在过了多久"（C1，2026-09-28 新增）。
    // 取 pastRaw 里最后一条带 story 的：本轮用户消息 um 刚刚才落库，
    // 它的 story 就是"现在"，拿它算跨度恒等于 0，没有意义。
    let prevStory = null;
    for (let i = pastRaw.length - 1; i >= 0; i--) {
      if (pastRaw[i] && pastRaw[i].story && typeof pastRaw[i].story.day === 'number') { prevStory = pastRaw[i].story; break; }
    }

    // 群聊：这一轮谁说话（v0.4.0）。必须在拼 turnNote 之前定下来。
    //   · 点名模式 / 文本里写了「@名字」或「名字：」→ 就是那个人
    //   · 否则按 memberIds 的顺序轮到谁是谁
    //   · 群里一个人都没了的话 speaker 为 null，退化成普通单聊（不炸）
    // 这一幕有几个人开口（v0.4.1.6）：必须在拼 turnNote 之前定下来
    let sceneRoster = [];
    if (isGroup(myChar)) {
      // 群里"这一轮谁说话"的判据（v0.4.0 复查，用户拍板走 A）：
      //   ① 明确指定了同一个人（重新生成 / 换一个版本）→ 就是她
      //   ② 续写（⟳）→ 刚才那个人继续说（按钮文案写的就是"让她接着往下写"）
      //   ③ 话里点名（@甲 / 甲：）→ 那个人
      //   ④ 都没有 → 轮到谁是谁
      // ⚠️ ② 原来是没有的：cont 时 visibleText 是空的，pickSpeakerByText 认不出人，
      //    于是直接落到 groupSpeaker(指针) —— 而指针在上一轮结束时【已经推过了】，
      //    结果"续写"实际是"换个人说"，和按钮文案正好相反。
      let spk = sameSpeaker ? (allChars.find(x => x.id === sameSpeaker) || null) : null;
      if (!spk && cont && !autoRun) {
        const lastId = await lastSpeakerCharId(myCharId);
        if (lastId) spk = allChars.find(x => x.id === lastId) || null;
      }
      // 他这一句是不是冲着某个人说的（@名字 / 名字：）——小说式一幕里要告诉她
      // "你被点名了，必须接话"，比只说"这一轮从你起头"强得多。
      const namedCh = spk ? null : pickSpeakerByText(myChar, visibleText);
      speaker = spk || namedCh || groupSpeaker(myChar);
      namedInText = !!namedCh;
      // 这一幕到场的都有谁（起头的那个人一定在）
      sceneRoster = pickSceneRoster(myChar, speaker, myChar.sceneLen || 'mid', myChar.sceneMix);
      // 优先级：全局 < 角色/群自己的 < 群内成员参数。
      // ⚠️ 群勾了「覆盖全局设定」时，只跳过【群自己那一层】，成员参数照样生效 ——
      //    globalOverride 是"这一层的参数作废"的开关，不是"整条链作废"。
      // 她在群里的参数（v0.4.1.4，复查清单 §9.3）：成员的温度 / 长度上限
      // 原来在群里【完全不生效】—— P 是拿群记录算的（effSettings(myChar, S)），
      // 成员自己设的一律读不到。选定这一轮的发言人之后，把她的覆盖叠上去。
      if (speaker) {
        const mp = memberCfgOf(myChar, speaker.id).params;
        if (mp && typeof mp === 'object') {
          if (Number.isFinite(Number(mp.temperature))) P.temperature = Number(mp.temperature);
          if (Number.isFinite(Number(mp.maxTokens))) P.maxTokens = Math.round(Number(mp.maxTokens));
        }
      }
      // 群里的"他住哪"：群记录自己的 myEnv 优先，没有才回落全局那份。
      // persona.js 本来就是这么读的（char.myEnv ?? s.myEnv），群现在能填了，这条天然生效。
    } else speaker = null;

    // 会变化的内容（记忆 / 当前时间 / 本轮颜文字开关 / 命中的世界书）独立成一条，放到历史之后
    // 记忆召回的话题（v1.21.56）：用【本轮说的话 + 最近两条】。
    // 刻意不用上面那个 wbText —— 它带 6 条上下文，二元组命中会掺进太多噪声。
    const memTopic = [visibleText].concat(pastRaw.slice(-2).map(m => m.content || '')).join(' ');

    // 记忆检索（记忆 OS · 规格 §5）。全部判断在 mempick.js，这里只做三件事：
    //   ① 拿当前活动路径的消息 id（scope=branch 的记忆靠它判断"在不在这一条线上"）
    //   ② 群聊按视角先滤一遍（别人视角的私事进不了她的脑子，这条比任何优先级都硬）
    //   ③ 把结果存一份给「这一轮用了什么」检查器
    // ⚠️ 长期记忆关着时 memBlock 保持 null —— persona.js 那边会整段跳过（连老逻辑都不走）。
    let memBlock = null;
    // 挑选结果单独拎出来，因为 turnInj（「这一轮用了什么」）要用同一份 ——
    // 检查器如果拿另一个列表去渲染，就会变成"显示的记忆"和"真正喂进去的"不一致。
    let memPick = null;
    if (P.longMemory) {
      let pathIds = null;
      try { pathIds = new Set((await curMsgsAll(myCharId)).map(x => x && x.id).filter(Boolean)); }
      catch { pathIds = null; }
      // 传【全量】而不是上面那份 activeOnly 过的：检查器要能说出"这条没进来是因为已过期"，
      // 只在 active 里挑的话那些条目根本不出现，用户就看不到它们为什么消失。
      let allMem = [];
      try { allMem = await mem.list(myCharId); } catch { allMem = memories; }
      // 记忆块从上下文预算里切固定份额（§5.3），不新增滑杆。
      const memBudget = Math.max(400, Math.round((Number(S.contextBudget) || DEFAULTS.contextBudget) * MEMORY_BUDGET_SHARE));
      const memDay = clockState && clockState.day;
      const memEst = (t) => estimateMsgTokens({ content: t });
      const selfId = (isGroup(myChar) && speaker) ? speaker.id : '';
      const sinceJoin = selfId ? (Number(memberCfgOf(myChar, speaker.id).joinedAt) || 0) : 0;
      let pick;
      if (selfId) {
        // 群聊：挑两次，各挑各的（沿用 v0.4.1.4 的上限 16 / 8）。
        // 别人视角的私事一条都不进她的脑子 —— 那不是"她记不清"，是"她根本不知道"。
        const mine = allMem.filter(m => m && m.who === selfId);
        const shared = allMem.filter(m => m && !m.who && (!sinceJoin || !m.ts || Number(m.ts) >= sinceJoin));
        // userText：这一轮他说的话，检索打分要用它算语义相关（记忆经历化）
        const mp = pickMemories({ list: mine, pathIds, limit: 16, budgetTokens: Math.round(memBudget * 0.66), nowDay: memDay, estimate: memEst, userText: visibleText });
        const sp = pickMemories({ list: shared, pathIds, limit: 8, budgetTokens: Math.max(200, Math.round(memBudget * 0.34)), nowDay: memDay, estimate: memEst, userText: visibleText });
        // 被视角过滤掉的那些也要进 dropped 并说明原因，否则检查器里它们凭空消失。
        const dropped = mp.dropped.concat(sp.dropped);
        for (const m of allMem) {
          if (!m || !m.text) continue;
          if (m.who && m.who !== selfId) dropped.push({ id: m.id, text: String(m.text), reason: '别人的私事，角色不知道' });
          else if (!m.who && sinceJoin && m.ts && Number(m.ts) < sinceJoin) dropped.push({ id: m.id, text: String(m.text), reason: '角色进群之前的事' });
        }
        pick = { used: mp.used.concat(sp.used), dropped, tokens: mp.tokens + sp.tokens, limit: 24 };
        memPick = pick;
        // v0.5.8：群聊虽然不分块（视角过滤才是这里的重点），但「（没说）」四个字
        // 必须剥掉 —— 这一路没有小标题解释它，模型只会看到一串不认识的标记。
        memBlock = {
          mineText: memoryBlockText(mp.used.map(stripUnsaidPrefix)),
          sharedText: memoryBlockText(sp.used.map(stripUnsaidPrefix)),
          hasDay: pick.used.some(x => /第 \d+ 天记下/.test(x.line))
        };
      } else {
        pick = pickMemories({
          list: allMem,
          pathIds,
          limit: S.memLimit || 20,
          budgetTokens: memBudget,
          nowDay: memDay,
          estimate: memEst,
          userText: visibleText
        });
        // v0.5.7.8：「没说出口的」单独成块。判定与剥离见 isUnsaidMem / stripUnsaidPrefix。
        // ⚠️ 剥掉那四个字是因为小标题已经说了；不剥会叠成
        // 「（你以为，不一定真）第 3 天记下：（你突然想起来）（没说）…」四个前缀。
        memBlock = {
          text: memoryBlockText(pick.used.filter(x => !isUnsaidMem(x))),
          unsaidText: memoryBlockText(pick.used.filter(isUnsaidMem).map(stripUnsaidPrefix)),
          hasDay: pick.used.some(x => /第 \d+ 天记下/.test(x.line))
        };
        memPick = pick;
      }
      // 这一轮用了什么 / 哪些没进来 / 为什么 —— 只读展示，不改提示词、不花额外 token（§5.4）。
      try {
        await kv.set('lastPick:' + myCharId, {
          ts: Date.now(), used: pick.used, dropped: pick.dropped, tokens: pick.tokens, limit: pick.limit
        });
      } catch { /* 存不下也不影响这一轮说话 */ }
    }

    // 剧情卡（v0.5.0）：跨轮的方向层。每轮都从库里读一次 ——
    // 他在面板里改完下一轮就生效，不用重开聊天；读不到就当没卡。
    let arc = null;
    try { arc = normalizeArc(await kv.get('arc:' + myChar.id, null)); } catch { arc = null; }
    // 群聊的「各人的目的」在卡里按角色 id 存；提示词要印名字，这里给出映射。
    // 单聊是空对象（没 agenda 就不出现那一段）。
    const arcNames = {};
    if (arc && Object.keys(arc.agenda).length) {
      for (const id of Object.keys(arc.agenda)) {
        const m = id === myChar.id ? myChar : await chars.get(id).catch(() => null);
        if (m) arcNames[id] = m.name || '';
      }
    }
    // 上一轮那条的复读率（v0.5.5）：只有被检测出撞车时才有值，用来在本轮段里
    // 加一句"换个写法"。不去重算 —— 检测在落库那一刻就做完了，这里只读。
    const lastAiRep = (() => {
      for (let i = (pastRaw || []).length - 1; i >= 0; i--) {
        const m = pastRaw[i];
        if (m && m.role === 'assistant') return Number(m.rep) || 0;
      }
      return 0;
    })();
    // 3) 渲染占位气泡
    //    ⚠️ v2 提前到这里（原在下面的生成段之前）：下面紧接着要跑独白 + 判断，
    //    各最长 20 秒。占位气泡排在它们后面的话，用户点完发送最多 20 秒
    //    看不到任何反应 —— 以为没点上，再点一次就是两条。
    placeholderId = 'gen-' + uid();
    if (curCharId === myCharId) {
      $('messages').insertAdjacentHTML('beforeend',
        `<div class="msg ai" id="${placeholderId}">${avatarHtml(myChar, 'av')}<div class="bub${P.showTyping === false ? ' no-dots' : ''}"><span class="gen-text"><span class="typing-dots"><i></i><i></i><i></i></span></span></div></div>`);
      markFresh($('messages').lastElementChild);
      scrollBottom();
    }
    bubble = document.querySelector('#' + placeholderId + ' .gen-text');

    // —— Psyche v2（活人感 v2，0.5.3.6）：这一轮先把"心里那层"和"怎么应付"想清楚，再动笔 ——
    //
    // 顺序：decayPsyche → deriveLife →（runInner 并行 runDirector）→
    //      applyPsycheDelta + applyRelation → 落库 → 拼提示词。
    //
    // ⚠️ 提示词里用的是【衰减后、还没叠这一轮 delta】的那份状态：她这一轮还没反应。
    //    这一轮的反应下一轮才出现在她身上 —— 这才叫情绪有惯性，而不是同一轮里
    //    既恼火又已经算完账。
    // ⚠️ 群聊也跑了（v2）：每人一份状态（'psyche:角色:说话人'），否则 A 的火气会烧到 B 身上；
    //    判断层的 move/mood 只作用在这一轮该说话的那个人身上（见 director.js 的 roster/target）。
    // ⚠️ 任何一步失败都不许挡住聊天：状态坏了归零、独白失败空串、判断失败 null。
    //    全空的时候，提示词与 0.5.3.5 逐字相同（老路径原样）。
    // 活人感 v2 总开关 = 函数顶层的 const LIVE（见 send() 开头那段说明）。
    // ⚠️ 只影响【这一轮多出来的那几步】：状态自己照常衰减、照常写回，
    //    这样从关切回开时她不会带着一份三天前的旧情绪上场。
    const psyKey = (isGroup(myChar) && speaker)
      ? 'psyche:' + myChar.id + ':' + speaker.id
      : 'psyche:' + myChar.id;
    psyBefore = null;
    psyDir = null;
    innerText = '';
    try { psyBefore = decayPsyche(await kv.get(psyKey, null), Date.now()); }
    catch { psyBefore = emptyPsyche(); }
    // 生活推导：她这会儿在做什么。纯本地算（deriveLife 是纯函数），不写死作息。
    // 这一轮现算、下一轮再算 —— 只是让"她有自己的生活"有个具体出处，不是长期档案。
    try {
      // v0.5.4.3：改成【同一角色同一小时内稳定】的伪随机。
      // 原来每轮 Math.random()，于是「她这会儿在做什么」每轮都可能换 ——
      // 上一轮在值夜班、下一轮在看书，等于没有「她自己的生活」，只有每轮随机一句场景。
      // 现在按 charId + 小时做种子：一个小时内始终是同一件事，跨小时才换。
      const _now0 = Date.now();
      // v0.5.5.4：按【剧情】钟点算，不再按真实钟点。
      // 手动锁时间时两者经常差一整段（剧情中午 11 点、真实凌 0 点），
      // 按真实钟点算出「在被窝里躺着」，她就只能写出「中午在被窝里」。
      // ⚠️ 这个值必须和下面 lifeRndFor 的第二个参数是同一个，否则种子和档位错开。
      const _lifeHour = storyHourFor(myChar.id);
      // v0.5.8.4：lifeSelf 在【产出层】生效（deriveLife 里清空 activity），不是在这里清 ——
      // 因为 activity 还有主动开场（app.js 下面的 proactiveAsk）和预写池两条消费者。
      // S.lifeSlots 是稀疏的用户覆盖：只存他在设置页改过的段，没改过的继续用内置表。
      psyBefore = normalizePsyche({ ...psyBefore, life: deriveLife(psyBefore, { now: _now0, hour: _lifeHour, char: myChar, rnd: lifeRndFor(myChar.id, _lifeHour), lifeSelf: S.lifeSelf !== false, slots: S.lifeSlots }) });
    } catch { /* 推导失败就沿用读到的旧生活状态，不影响下面的判断 */ }

    // 「上一轮记下的那行状态」（0.5.8.4 起，0.5.8.10 扩成五槽）：
    //   判断层拿它当提取的惯性输入，状态卡片拿它当继承源。
    // ⚠️ 这里是【唯一权威】那一份：'pose:<charId>' 只由状态卡片写（见下面写库那段）。
    //    判断层的 now 只在卡片没记成时兜底注入，【不落库】——
    //    两边都写就会互相覆盖，而且每覆盖一次就缩一次（40 字 vs 五槽）：
    //    卡片写五槽 → 判断层读五槽压成 40 字写回去 → 卡片下一轮只读到 40 字 → 越滚越短。
    const poseKey = 'pose:' + myChar.id;
    let prevPose = '';
    try {
      const pv = await kv.get(poseKey, null);
      prevPose = String((pv && pv.text) || '').trim();
    } catch { prevPose = ''; }
    const recentForJudge = (pastRaw || []).slice(-12).map(m => ({ role: m.role, content: m.content }));

    // —— 状态卡片（0.5.8.10）：这一轮她什么样 ——
    // 在这里【只建 promise、不 await】：下面 liveV2 那两趟（独白 + 判断）也要几秒，
    // 让它们一起在飞。v2 关着的时候它就是唯一在跑的并行任务，等它 2~4 秒，
    // 正好藏在「点完发送到第一个字出来」这段本来就空着的时间里。
    // ⚠️ 不挂 liveV2：它答的是「东西在哪」，不是「她怎么想」。
    // ⚠️ 失败返回 ''（runPose 内部已经 catch），所以这里不用再兜 —— 绝不能挡住正文。
    const poseOn = S.poseCard !== false && S.liteMode !== true && !!S.apiKey;
    const posePromise = poseOn
      ? runPose({
          recent: recentForJudge,
          userText: visibleText,
          prev: prevPose,
          api: { apiKey: S.apiKey, baseUrl: S.baseUrl, model: S.model, provider: S.provider },
          signal: abortCtl && abortCtl.signal
        })
      : Promise.resolve('');

    if (LIVE && S.apiKey) {
      // ⚠️ v0.5.5.3：20s → 12s。这两趟在正文之前，谁跑满整轮就多等多久。
      //    两个都有兜底（独白拿不到就用判断层那句，判断拿不到就退回老路径），
      //    所以宁可早点放弃，也不让人盯着空白气泡。
      const apiCfg = { apiKey: S.apiKey, baseUrl: S.baseUrl, model: S.model, provider: S.provider, timeoutMs: 12000 };
      // 独白和判断没有先后依赖 —— 串行就是白等一倍。两个都失败也能继续。
      const [innerGot, dirGot] = await Promise.all([
        runInner({ stable: sysStable, recent: recentForJudge, userText: visibleText, api: apiCfg, signal: abortCtl && abortCtl.signal })
          .catch(err => { console.warn('[inner] 外层兜底：' + ((err && err.message) || err)); return ''; }),
        runDirector({
          stable: sysStable,
          recent: recentForJudge,
          userText: visibleText,
          psyche: psyBefore,
          api: apiCfg,
          signal: abortCtl && abortCtl.signal,
          // 群聊：谁在场、这一轮该谁说话。单人传空，director 那边那一段就不出现。
          roster: isGroup(myChar) ? groupMembers(myChar).map(m => m.name).filter(Boolean) : null,
          target: (isGroup(myChar) && speaker) ? speaker.name : '',
          // 「剧情方向」（v0.5.7.1）：这一轮的局面。
          // 之前它只传给 buildTurnNote，也就是【只进正文那一趟】—— 判断层看不见，
          // 于是判断层只能从 recent 里找线索，而 recent 里全是她自己在问。
          // 方向是动作就照做，方向是心理就被 reading 吃掉（见 director.js 那段注释）。
          plot: _cmds.filter(c => c.k === 'plot' && c.arg).map(c => c.arg),
          // 剧情小纲（0.5.8.9）：也喂给判断层 —— 这一行是治「B 型偏」的关键。
          // 那种偏发生在 director → 正文 这条链上：判断层不知道小纲，就会自己
          // 规划一步（beats / move），正文再照着判断走，小纲等于没注入。
          // 注意方向：小纲是【上游输入】，不是下游结论 —— 是判断层读它，
          // 不是小纲去读判断层（生成小纲那趟不跑 director / inner，见 plotoutline.js）。
          outline: (_cmds.find(c => c.k === 'outline' && c.arg) || {}).arg || '',
          // 上一轮的位置（只作提取输入，见上面 poseKey 那段注释）
          prevPose
        }).catch(err => { console.warn('[director] 外层兜底：' + ((err && err.message) || err)); return null; })
      ]);
      innerText = String(innerGot || '');
      psyDir = dirGot || null;
      // 「你此刻在哪」（0.5.8.4）原本在这里写 pose 库 —— 0.5.8.10 起【不写了】。
      // 写的人是状态卡片（见下面那一段）。理由：同一个键两个写者必然互相覆盖，
      // 而判断层那一侧只有 40 字，每覆盖一次就把五槽压扁一次。
      // 判断层的 now 只留一个用处：卡片没记成时兜底注入这一轮（不落库）。
    }
    // 独白兜底：独白那次没回来时，用判断层写下的那一句（只有 60 字，但总比没有强）。
    if (!innerText && psyDir && psyDir.inner) innerText = psyDir.inner;

    // —— 状态卡片（0.5.8.10）：收这一轮的结果 ——
    //
    // 到这里 liveV2 那两趟已经跑完，所以这一行几乎不用等（卡片 2~4 秒，它们 6~12 秒）。
    // 记成了就落库 —— 它是 'pose:<charId>' 唯一的写者，下一轮判断层和卡片都读它。
    // 没记成【不覆盖】旧值（旧值下一轮还能当继承源，比丢了强），注入侧也【不拿旧值顶】
    // （过时的位置进正文就是 0.5.8.4 治的那个病：她明明站着，提示词说她躺着）。
    let poseCard = '';
    let poseCardFail = false;
    if (poseOn) {
      try { poseCard = String(await posePromise || '').trim(); }
      catch (err) { poseCard = ''; console.warn('[posecard] 取值失败：' + ((err && err.message) || err)); }
      if (!poseCard) poseCardFail = true;
      else {
        try { await kv.set(poseKey, { text: poseCard, at: Date.now() }); }
        catch (err) { console.warn('[posecard] 写库失败：' + ((err && err.message) || err)); }
      }
    }

    // 落库：就算这一轮判断失败，也要把【衰减后的】状态写回去 ——
    // 否则「昨晚那点火气」会一直停在原处不降（衰减只在读的时候发生，不写回就白算）。
    try {
      const d = psyDir ? directorDelta(psyDir) : null;
      let next = applyPsycheDelta(psyBefore, d, Date.now());
      if (d && d.relationDelta) next = applyRelation(next, d.relationDelta, Date.now());
      // 独白原文也留一份（lastInner）：psychePrompt 不读它，只给"她记得自己憋着话"留个依据。
      if (innerText) next = normalizePsyche({ ...next, lastInner: innerText });
      if (psyDir || psycheActive(psyBefore) || innerText) await kv.set(psyKey, next);
    } catch (err) { console.warn('[psyche] 写库失败：' + ((err && err.message) || err)); }
    // 这一轮的判断留到落库那一步：withhold 要挂到消息上（气泡里能展开看）。
    turnPsy = psyDir;

    const turnNote = buildTurnNote(myChar, P, {
      memories, useKaomoji, useEmoji, worldbook, rolling, topic: memTopic,
      // 记忆 OS：已经挑好的那一块；为 null 时 persona 走老的 rankMemories 分支
      memBlock,
      // Psyche v1（0.5.3.6）：这一轮开始时她的状态（衰减后）+ 这一轮的判断结果。
      // 两个都可能为空 —— 空的时候那两段提示词根本不出现（老角色提示词逐字不变）。
      // ⚠️ 关掉总开关时这五样全传空 —— persona 那边整段不出现，
      //    拼出来的东西与 0.5.3.5 逐字相同（这也是验收标准：开关关掉要真的回去）。
      psyche: LIVE ? psyBefore : null,
      director: LIVE ? psyDir : null,
      // 活人感 v2（0.5.3.6）：她这一轮没说出口的那一层、你们之间的距离、她这会儿在做什么。
      // 三个都可能是空串 —— 空的时候那三段提示词整段不出现。
      inner: LIVE ? innerText : '',
      relation: LIVE ? relationLine(psyBefore) : '',
      // v0.5.4.3：不再挂 LIVE 开关 —— 「她这会儿本来在做什么」是"她不只是应答机"的唯一杠杆，
      // 而实测用户把 v2 关了（liveV2=false），这段提示词就从来没进过上下文。
      // 它只是纯本地一行字，不额外调用模型，v2 关着也照样给。
      lifeLine: lifeLine(psyBefore),
      // 「你这会儿的样子」（0.5.8.4 起，0.5.8.10 扩成五槽）：这一轮的她是什么样。
      //
      // 两个来源，优先级写死：
      //   ① 状态卡片的五槽（0.5.8.10）—— 不挂 liveV2，判断层关着的时候也照样有；
      //   ② 判断层的 now（0.5.8.4）—— 只在卡片【这一轮没记成】时兜底。
      // 两者都空 → 空串 → persona 那段整段不出现（老提示词逐字不变）。
      //
      // ⚠️ 不拿库里的旧值兜底：过时的位置进正文就是 0.5.8.4 治的那个病
      //    （她明明站着，提示词说她躺着）。宁可这一轮没有。
      pose: poseCard || ((LIVE && psyDir && psyDir.now) ? psyDir.now : ''),
      // 续写（0.5.8.5）：只用来判断「这一段空档能不能先带过去」，别处不读。
      // cont 在 :7826 就定好了（opts.cont），和 CONT_NUDGE 是同一个来源。
      cont,
      // 「解释型的问」防自污染（0.5.4.1 补）：上一轮她的原话里有没有「先撇清再问」那种写法。
      // 有就把命中的片段点名给她看（persona 那边注入一段），没有就是空数组、那一段整段不出现。
      // ⚠️ 不挂 LIVE 开关：这和 stable 里那几条反客服腔的规则是一组 ——
      //    治的是「AI 味」本身，不是 v2 的思考管线；开关关掉时它们照样生效。
      // ⚠️ 只读上一轮，不读更早的：这种毛病是「照着上一轮的样子继续写」，
      //    往更早翻会把早就改掉的一句话一直挂着念。
      askAvoid: askHits((_aiHist.slice(-1)[0] || {}).content || ''),
      // 识图（0.5.3.6 补）：这一轮有没有图。有图时 persona 会多一段「先看清图」——
      // 不加这段，模型会把「图有点糊」演成「图没显示出来，你再发一次」（实测复现）。
      vision: useVision,
      clock: clockFull(clockState), clockLocked: !!clockState.locked,
      clockState, prevStory,
      // 临时场景（v1.21.47）：只进本轮段，不进稳定前缀
      scene: sceneOf(myChar),
      // 「本轮更改」（v0.4.4）：这一轮他要怎么演 —— 只此一轮，不进人设、不进历史
      directives: _cmds.filter(c => c.k === 'direct' && c.arg).map(c => c.arg),
      // 「绝对指令」（0.5.3.7）：一直挂着的那一句，比软件所有写法规则都高（见 persona.js 末段）。
      // 空串时那一段整段不出现 —— 没挂的角色提示词逐字不变。
      hardCmd: _hardArg,
      // 「剧情方向」（v0.4.3.2）：他这一轮想让事态往哪走 —— 只这一轮，不进人设、不进历史。
      plot: _cmds.filter(c => c.k === 'plot' && c.arg).map(c => c.arg),
      // 「剧情小纲」（0.5.8.9）：他这一轮确认过的三条。空串 = 整段不出现，
      // 不挂小纲的提示词与 0.5.8.8 逐字相同（e2e 钉住这一条）。
      outline: (_cmds.find(c => c.k === 'outline' && c.arg) || {}).arg || '',
      // 「剧情卡」（v0.5.0）：跨轮的方向层（当前拍）。没在跑就是 off，提示词里不出现。
      arc, arcNames,
      // 惯性动作（0.5.3.4）：这一轮不许再出现的那几个动作短语，见 persona.js 那段
      cliches,
      // 心里那一层有没有出现过（0.5.3.4 冷启动）：见上面 innerSeen 的注释。
      innerSeen,
      // 复读提醒（v0.5.5）：撞车了才大于 0，见 persona.js 那段
      rep: lastAiRep,
      // 「上一轮的要求」（v0.4.2.2）：这一轮没再提「本轮更改」时，把上一轮那条继续带一轮。
      // 这一轮又提了就以本轮为准（传空 —— 上一轮那条当场作废，不留长尾）。
      carry: _cmds.some(c => c.k === 'direct' && c.arg) ? [] : (_prevCarry ? [_prevCarry] : []),
      // 群聊：这一轮轮到谁（v0.4.0）。单聊时是空串，那段提示不会出现。
      speaker: speaker ? speaker.name : '',
      // v0.4.1 小说式一幕：开不开、在场都有谁（用来约束【名字】只能用这几个）
      // ⚠️ v0.4.1.6：这一幕只有【抽到的这几个人】在场 —— 抽到 1 个人时直接换成
      //    "这一轮只写她一个人"那一套提示词（关掉小说模式时用的那套，两套本来互斥）。
      //    这是治"二人转"最直接的一刀：不改提示词，只改"这一幕几个人"。
      // ⚠️ v0.4.2.1：这里原来是 `&& sceneRoster.length > 1` —— 也就是【抽到一个人的
      //    那一轮，用户开着的「小说式一幕」被无声关掉】，提示词整段换成另一套。
      //    实测后果（一份 24 轮的群聊备份）：13 轮只有一个说话人 —— 用户看到的是
      //    "我明明开着小说式一幕，怎么隔一轮就不生效了"，也就是他记的「有延迟生效」。
      //    现在开关说了算：开着就一直按小说式那一套写，只是【这一轮点到名字的只有她】。
      narrative: !!(isGroup(myChar) && myChar.narrative !== false),
      // 旁白开关（v0.4.1.6）：关掉时提示词不再要求场面描写，改成"每行都要有名字"
      narrLines: !(isGroup(myChar) && myChar.showNarration === false),
      memberNames: sceneRoster.length
        ? sceneRoster.map(m => m.name)
        : (isGroup(myChar) ? groupMembers(myChar).map(m => m.name) : []),
      named: namedInText,
      // 篇幅档位（v0.4.1.1）：直接决定这一幕花多少 token
      sceneLen: myChar.sceneLen || 'mid',
      // 记忆的"视角"（v0.4.1.4）：群聊时只注入【她自己的】+【全群共识】，
      // 别人视角的记忆不进来 —— 把甲的私事塞进乙的嘴里比"她不知道"更糟。
      memWho: (isGroup(myChar) && speaker) ? speaker.id : '',
      memWhoName: (isGroup(myChar) && speaker) ? (speaker.name || '') : '',
      // 她是中途进来的话，把加入时间也带上 —— 她加入之前的群共识不注入（v0.4.1.7）
      memSince: (isGroup(myChar) && speaker) ? (Number(memberCfgOf(myChar, speaker.id).joinedAt) || 0) : 0,
    });

    // —— 这一轮到底喂了什么（v0.5.1.1）——
    // 纯快照：不发请求、不花 token。挂在这轮第一条 assistant 消息上，
    // 长按 →「这一轮用了什么」能原样看到当时注入了哪些记忆 / 世界书 / 剧情拍。
    //
    // 目的是把"她到底知不知道这件事"从猜变成能查：记忆抽漏了、世界书没命中、
    // 剧情卡停在上一拍 —— 在这之前全都无处可看，只能凭回复反推。
    // ⚠️ 只存摘要（前 60 字 / 条目名）。存全文会让每条消息都拖着几 KB，
    //    而消息表是跟着备份一起进导出文件的。
    const _cut = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
    //
    // ⚠️ 记忆这一块必须用 memPick（检索层真正挑出来的那份），不能用上面的 memories：
    //    memories 是"库里所有 active"，而这一轮可能因为预算/条数/分支/过期只注入了其中几条。
    //    用错列表 = 检查器看起来有这条，可模型根本没看到 —— 比没有检查器更误导。
    turnInj = {
      mem: (memPick ? memPick.used : []).map(x => ({
        id: x.id, t: _cut(x.text, 60), key: x.key || '',
        kind: x.kind || '', scope: x.scope || '',
        why: x.why || '', tk: Number(x.tokens) || 0,
        src: (x.sources || []).slice(0, 5),
        legacy: x.legacy === true, needsSplit: x.needsSplit === true
      })),
      memDrop: (memPick ? memPick.dropped : []).slice(0, 80).map(x => ({
        id: x.id, t: _cut(x.text, 60), why: x.reason || ''
      })),
      memTk: memPick ? Number(memPick.tokens) || 0 : 0,
      memLimit: memPick ? Number(memPick.limit) || 0 : 0,
      memBudget: memPick ? Number(memPick.budget) || 0 : 0,
      wb: (worldbookAll || []).map(h => _cut(h && h.title, 40)).filter(Boolean),
      wbC: (wbConst || []).map(h => _cut(h && h.title, 40)).filter(Boolean),
      arc: (arc && arcActive(arc)) ? {
        title: _cut(arc.title, 40),
        i: Number(arc.currentBeat) || 0,
        n: arc.beats.length,
        beat: _cut((arc.beats[arc.currentBeat] || {}).t, 40),
      } : null,
      plot: _cmds.filter(c => c.k === 'plot' && c.arg).map(c => _cut(c.arg, 60)),
      // 剧情小纲（0.5.8.9）：【不截】。这一段是排查用的「这一轮到底带了什么」，
      // 三行三百字被 _cut(...,60) 砍到六十，出问题时恰好砍掉最关键那句。
      outline: (_cmds.find(c => c.k === 'outline' && c.arg) || {}).arg || '',
      dir: _cmds.filter(c => c.k === 'direct' && c.arg).map(c => _cut(c.arg, 60)),
      // Psyche v1（0.5.3.6）：这一轮她心里那层。
      // 放进 turnInj 而不是另开一个字段：「能查的地方」只有一个入口，
      // 再开一个菜单等于没人看得见（长按菜单里已经有这一项）。
      psy: psyDir ? {
        rd: _cut(psyDir.reading, 60),
        mv: psyDir.move || '',
        cb: _cut(psyDir.callback, 60),
        wd: (psyDir.withhold || []).slice(0, 3).map(x => _cut(x, 60)),
        beats: (psyDir.beats || []).slice(0, 3).map(x => _cut(x, 60)),
        // v0.5.7.1：这一轮她想干什么 / 多急 / 卡在哪。
        // 这三样一直在 psyDir 里算着，却从来没进过 inj —— 「她为什么一直问同一件事」
        // 这个问题查了很久都没落点，就是因为翻「这一轮用了什么」看不到她要什么。
        gl: _cut(psyDir.goal, 60),
        ur: Number(psyDir.urgency) || 0,
        by: _cut(psyDir.blockedBy, 40)
      } : null,
      // 活人感 v2（0.5.3.6）：她这一轮没说出口的那一层原文。
      // 它不进聊天记录、不进历史 —— 只留在这里给「这一轮她心里」那一段展开看，
      // 也方便排查「提示词到底带没带独白」。
      inner: _cut(innerText, 200),
      // 活人感 v2（v0.5.5.4）：这一轮「她本来在做的事」的原文。
      // 为什么要留：它【每轮都进提示词】，而它的值是按钟点推出来的 ——
      // 钟点错了，她就写出「剧情中午 11 点、我在被窝里」这种自相矛盾的开头。
      // 之前这里没有它，出问题只能靠回复反推；有了它，改完之后翻任何一轮
      // 都看得见当时的 lifeLine 到底是什么，验证才有落点。
      life: _cut(lifeLine(psyBefore), 40),
      // 「你这会儿的样子」（0.5.8.4 起，0.5.8.10 扩成五槽）。
      // 和上面 life 那格并排显示，用户能一眼看出「按钟点推的处境」和「聊天记录里的实际位置」
      // 差在哪 —— 症状 B（她站着、提示词说躺着）就是这两格打架。
      //
      // ⚠️ 0.5.8.10 起这里记的是【真正注入的那一份】，不是 psyDir.now：
      //    真正进提示词的是卡片五槽（优先级见 buildTurnNote），卡片没记成才退回 now。
      //    记错来源的话，用户翻面板会以为她看到了、其实没看到。
      // ⚠️ 【不截断】：这一格就是拿来核对五槽齐不齐的，砍到 40 字等于砍掉「身边」那一槽。
      pose: poseCard || ((LIVE && psyDir && psyDir.now) ? psyDir.now : ''),
      // 这一行是谁给的：'card' = 状态卡片（不挂 v2），'now' = 判断层兜底，'' = 这一轮没有。
      poseSrc: poseCard ? 'card' : ((LIVE && psyDir && psyDir.now) ? 'now' : ''),
      // 卡片这一轮【没记成】（超时 / 没连上 / 格式不对）。
      // 为什么必须显示出来：它和「她忘了」在界面上长得一模一样 ——
      // 用户会以为模型记不住，其实是这一趟没回来。不写出来就永远分不清。
      poseFail: !!(poseOn && poseCardFail),
    };

    // —— 联网搜索（只有明确打了 /搜 才走这里）——
    // 必须在拼 apiMsgs 之前做：搜索结果要作为这一轮的额外 system 塞进去。
    // 只注入这一轮，不写进历史 —— 免得之后每一轮都拖着几千 token 的旧资料。
    let searchBlock = null;
    // v0.4.4：这里不再重新解析 —— 落库那一步已经把「＋ 挂的」和「手打的」合并好了
    const cmd = _cmd0;
    // 审计 F12：这条消息是【先落库、后搜索】的 —— 上面 _tags 落库时无条件写了
    //   「联网搜索」标签，可搜索到底跑没跑是到这里才判的。没搜成的那几条路径原本
    //   只 toast 一句就算完，消息却永远带着「联网搜索」的标签，
    //   长按 →「附加内容」显出来的是「我打算搜」而不是「我搜了」。
    //   所以在每条降级路径上把标签改写成 skipped，弹层照实显示「（没搜成）」。
    //   （先例：cancelCarryOver 也是这么覆盖 tags 的；msgs.add 内部是 put）
    const _markSearchSkipped = async () => {
      if (!um || !um.tags || !um.tags.some(t => t.k === 'search' && !t.skipped)) return;
      um.tags = um.tags.map(t => (t.k === 'search' ? { ...t, skipped: true } : t));
      await msgs.add(um);
    };

    if (cmd) {
      if (!cmd.query) {
        // 只打了「/搜」没给关键词：退回普通消息，并提示一下
        toast('「/搜」后面要写要查什么，例如：/搜 今天北京天气', 3200);
        await _markSearchSkipped();
      } else if (!canSearch(myChar, P)) {
        const why = (myChar && myChar.searchPolicy === 'off')
          ? '这个角色关掉了联网搜索'
          : '联网搜索没开（设置 → 联网搜索）';
        toast(why + '，这条按本地回答', 3200);
        await _markSearchSkipped();
      } else {
        if (curCharId === myCharId) toast('正在搜「' + cmd.query + '」…', 1800);
        const rs = await runSearch(cmd.query, P);
        if (rs.block) { searchBlock = rs.block; }
        else { toast('搜索没成功：' + rs.err + '（这条按本地回答）', 3600); await _markSearchSkipped(); }
      }
    }

    // —— 上下文预算（v1.21.54）——
    // 固定段（人设 / 常驻世界书 / 本轮段 / 搜索）先扣掉，剩下的额度才给历史。
    // 固定段【不参与裁剪】：砍人设 = 她当场失忆，砍世界书 = 设定崩掉，
    // 两者都比"这轮少带几条聊天记录"严重。
    ctxBudget = Math.max(2000, Number(S.contextBudget) || DEFAULTS.contextBudget);
    // 长篇档的上下文预算（v0.5.5）：一场戏几千字，按平时的 48000 裁，
    // 前面那几段会被裁掉 —— 表现就是「她忘了上半场发生了什么」。
    if (epicMode) ctxBudget = Math.max(ctxBudget, 96000);
    // ⚠️ 本轮这条用户消息【必须按消息算，不能只算文字】——
    // 它带的图每张约 1200 token，只算 visibleText 的话一轮三张图就少算 3600：
    // 预算看着没满，发出去照样超长（然后白撞一次降级重发）。
    const turnTokens = estimateMsgTokens({ content: cont ? CONT_NUDGE : (noUser ? '' : visibleText), images, imageNotes });
    const wbDepthTokens = wbDepth.reduce((a, h) => a + estimateTokens(h.content || '') + 12, 0);
    const fixedTokens = estimateTokens(sysStable) + estimateTokens(turnNote)
      + (searchBlock ? estimateTokens(searchBlock) : 0)
      + wbDepthTokens
      + turnTokens + 16;
    // 拼装抽成函数：撞上「上下文超长」时要按更小的额度重拼一次（见下面的重试循环）。
    composeApiMsgs = (budget) => {
      const fit = fitHistoryByBudget(past, budget);
      ctxFit = fit;   // 设置页的占用显示和降级提示都要读它
      const apiMsgs = [
        { role: 'system', content: sysStable },
        // 提示词侧正则（v0.4.0）：同样只改这一份副本。当前这条用户消息是最新的一条（depth 0），
        // 所以历史里最后一条的 depth 是 1，往前递增。
        ...fit.kept.map((m, i) => {
          // ⚠️ 前缀加在 stRe【之后】（v0.4.0 复查）：用户自己的正则该怎么作用还怎么作用，
          //    否则正则一改就可能把前缀吃掉、或者被前缀干扰而匹配不上。
          const body = stRe(m.content, 'prompt', fit.kept.length - i);
          const tag = isGroup(myChar) ? speakerTag(m) : '';
          return { role: m.role, content: tag ? tag + body : body, images: m.images, imageNotes: m.imageNotes };
        }),
        { role: 'system', content: turnNote },
        ...(searchBlock ? [{ role: 'system', content: searchBlock }] : []),
        // 续写（v1.21.48）：不写用户消息，改成一条【只在本次请求里存在】的指令。
        // 它不落库（apiMsgs 只是这一轮的请求体），所以聊天记录里看不到这条 ——
        // 但它能让模型明白「现在是我一个人往下写」，而不是「他没说话，我该等他」。
        // 不给这条指令的话，最后一条是 turnNote（system），模型常常回一个短反应就停。
        cont ? { role: 'user', content: CONT_NUDGE }
             : noUser ? null   // 分支重来：那条用户消息已经在历史里了，不再补一条
             : { role: 'user', content: stRe(visibleText, 'prompt', 0), images, imageNotes }
      ].filter(Boolean);
      // 深度插入（v0.4.2.1）：酒馆 position:4 的条目按 depth 落进历史里
      return wbDepth.length ? withDepthSystems(apiMsgs, wbDepth, fit.kept.length) : apiMsgs;
    };
    histBudget = Math.max(0, ctxBudget - fixedTokens);
    apiMsgs = composeApiMsgs(histBudget);
    // 给设置页「上一轮 ≈ 多少」留个数（含固定段）
    lastPromptTokens = fixedTokens + (ctxFit ? ctxFit.tokens : 0);
    // 提示词检查器（0.5.3.5）：留一份【真正要发出去】的副本。
    // ⚠️ 必须在这里记（composeApiMsgs 之后）：撞上超长会重拼一次，
    //    早记的那份是旧的；而历史裁剪、世界书深度插入、/搜 都发生在这之前或之内。
    // 不存 images：那是 base64，一条就能占几十 MB。
    lastPromptSnap = {
      at: Date.now(),
      model: P.model,
      charName: myChar ? myChar.name : '',
      tokens: lastPromptTokens,
      stable: sysStable || '',
      note: turnNote || '',
      search: searchBlock || '',
      msgs: apiMsgs.map(m => ({ role: m.role, content: String(m.content == null ? '' : m.content) })),
    };
  } catch (err) {
    // 前置步骤（写库 / 读历史 / 读记忆）失败时：把内容还给输入框并马上解锁。
    // 以前这些 await 在 try 之外，抛出去等于白打一段话，界面上什么都不显示。
    console.error(err);
    // ⚠️ 占位气泡必须在这里删（0.5.3.6 复查）：它是本轮第一段 try 里建的，
    //    但下面只有 umSaved 那条路径会 renderMessages（重绘顺手把气泡冲掉），
    //    cont（续写）/ noUser（分支重来）两条路径 umSaved 恒为 false ——
    //    建气泡之后任何一步抛错，屏幕上就永久留着三个点：
    //    busy 已经回 false、又没人再动这个元素，看着像她卡在「正在输入」。
    //    哪怕它已经被冲掉，getElementById 也只是拿到 null，删一下没有代价。
    try { document.getElementById(placeholderId)?.remove(); } catch { /* 已经不在屏幕上 */ }
    input.value = text;   // 原文（含 /搜 前缀）还回去，重发即可
    pendingImages = images;
    pendingNotes = imageNotes;
    // 挂着的功能与余温也退回发送前（审计 F7）：不清回来的话这一轮挂的功能就没了，
    // 而余温条还在说「上一轮的要求还在延续」，可那条消息根本没发出去。
    pendingCmds = cmdBackup;
    carryOver = carryBackup;
    renderAttachPreview();
    renderCmdSlots();
    renderCmdDrawer();
    syncInput();
    // 消息可能已经落库并显示出来了 —— 一起撤掉。
    // 原来只还原输入框：界面上留着一条用户消息、库里也有一条，
    // 而输入框里又是同一段话，用户照提示一重发就成了两条。
    if (umSaved) {
      try { await msgs.del(um.id); } catch { /* 删不掉也不该盖住真正的原因 */ }
      // ⚠️ 必须包 try（v1.21.54，审计发现）：这是整个 catch 里【唯一没有保护】的 await。
      //    它一抛，下面的 busy=false / 按钮复位 / toast 就全部执行不到 ——
      //    而 send() 是被 onclick 裸调的，没有外层 catch 兜底，
      //    结果 busy 永远停在 true：发送键消失、停止键常亮，之后每次发送只弹
      //    「她还在打字」，点停止也没用，只能重启 App。
      if (curCharId === myCharId) {
        try { await renderMessages(); } catch (e2) { console.error('[发送失败] 重绘消息时又出错', e2); }
      }
    }
    // ⚠️ v1.21.39 修（复审第二轮 #4）：把剧情时间退回发送前。
    // 只回滚【本次推进的那次】—— 快照为 null 说明本轮压根没检测到时间推进，别乱动。
    if (clockSnapshot && curCharId === myCharId) {
      clockState = clockSnapshot;
      try { await saveClock(); } catch { /* 回滚失败也不该盖住真正的原因 */ }
      renderClock();
    }
    busy = false;
    abortCtl = null;
    $('btn-send').classList.remove('hidden');
    $('btn-stop').classList.add('hidden');
    toast('发送失败：' + ((err && err.message) || err), 4200);
    return;
  }

  // 注意：占位气泡与 bubble 已经在这一轮最上面（psyche 之前）建好了 ——
  // 别在这里再建一个：多一个 id 不同的占位，停止时只会删掉后面那个。
  // 注意：abortCtl 在最上面那段就建好了，这里不要再建第二个 ——
  // 否则切角色时发的中断会打在那个已经被丢弃的 controller 上。

  let full = '';
  try {
    // 模拟"正在输入"的思考延迟
    const delay = 400 + Math.random() * 500 * (P.typingDelay ?? 1);
    // ⚠️ 这段假打字延迟要能被打断（v1.21.52）：原来就是个裸 setTimeout，不认 abort ——
    // 用户在最长 2.5 秒里按「停止」，界面要等它走完才有反应，看着像卡死。
    await new Promise((res, rej) => {
      const t = setTimeout(res, Math.min(delay, 2500));
      const sig = abortCtl && abortCtl.signal;
      if (!sig) return;
      const bail = () => { clearTimeout(t); rej(Object.assign(new Error('已停止'), { name: 'AbortError' })); };
      if (sig.aborted) { bail(); return; }
      sig.addEventListener('abort', bail, { once: true });
    });

    const model = useVision ? (S.visionModel || S.model) : S.model;

    // 首次请求失败自动重试一次（手机网络首次连接常偏慢/抖动）
    let attempt = 0;
    let usage = null;
    // v0.5.5.3：候选池里只剩一条了，形状照旧留着 —— 下面的重试 / 截断兜底 / 用量
    // 都按「池子里第 0 条」写的，换成裸字符串等于把这些分支全部重写一遍，没必要。
    //
    // 为什么撤掉三条候选（而不是把温度拉开）：官方 thinking_mode 文档写明思考模式下
    // temperature 不支持（「设了不报错，也没有任何效果」），而 deepseek-flash 默认
    // 就开着思考。0.85/1.00/1.15 发出去是三个同样的请求，唯一的区别只剩末尾那句
    // 收/放提示 —— 付三份上下文 + 三份思考，买了两句话。用户实测质量与单条 high 相当。
    let cands = null;
    for (;;) {
      try {
        {
          // 0.5.3.5 的单条流式，边流边打（用户熟悉的那条老路）。
          let acc = '';
          // v0.5.7.6：逐字上屏改成每帧最多一次。
          // 以前每个 chunk 都 textContent 全量重建 + 全量 replace(/\*/g)：一帧来 5 个
          // chunk 就重写 5 遍，3000 字输出约 300 次节点重建 + 45 万字符处理。
          // scrollBottom 那边早就是每帧一次了，这里是漏掉的另一半。
          //
          // ⚠️ 快照 + token 两样都要，只判 bubble 非空挡不住这个：
          //    bubble 是模块级变量（上面 querySelector 那行赋的），下一轮 send 会重赋；
          //    上一轮排队的 rAF 一旦在新一轮之后执行，就会把旧文本写进新气泡。
          const _paintEl = bubble;
          const _paintTok = ++_paintSeq;
          // 0.5.9.15（Q3）：写的不再是纯文本，而是已经渲染好的 HTML（内心层带 <em>）。
          //   落库后走的 renderBody 画出来的是同一个样子，收尾那一下就不"刷新"了。
          let _paintPending = false, _paintHtml = '';
          const _paint = () => {
            if (_paintTok !== _paintSeq) return;   // 已经换了一轮：这一帧作废
            _paintPending = false;
            // innerHTML：内容已经在 streamInnerHtml 里 esc 过，这里可以直接写
            if (_paintEl && _paintEl.isConnected) _paintEl.innerHTML = _paintHtml;
            followScroll();
          };
          const st1 = streamChat({
            purpose: 'main', charId: myCharId,   // R45 用量账本
            apiKey: S.apiKey, baseUrl: S.baseUrl, provider: S.provider, model,
            messages: apiMsgs, temperature: P.temperature,
            maxTokens: P.maxTokens, topP: P.topP,
            reasoningEffort: P.reasoningEffort,
            signal: abortCtl && abortCtl.signal,
            onThink: (t) => { thinkBuf = t; },
            onFinish: (r) => { finishReason = r; },
            onUsage: (u) => { usage = u; }
          });
          for await (const ch of st1) {
            acc += ch;
            // ⚠️ 必须同步到外层 full（0.5.4 修，chaos 场景 2/3 抓到的真 bug）：
            //    中断时最外层 catch 读的是 full —— 只写局部 acc 的话，
            //    它读到的永远是空串，于是「用户按停止 / 生成中切角色」这两条路
            //    都以为【一个字都没收到】：半截不落库、只弹一句「已停止生成」，
            //    屏幕上刚吐出来的那半句当场消失。
            full = acc;
            _paintHtml = streamInnerHtml(acc);
            if (!_paintPending) { _paintPending = true; requestAnimationFrame(_paint); }
          }
          // ⚠️ 循环结束必须补最后一帧：最后一个 chunk 刚写进 _paintHtml，排队的那帧
          //    可能还没跑。不补的话「最后几个字永远不上屏」只在按了停止之后才露馅。
          //    （中断那条路不用管：它会 remove 占位气泡、用 full 重建一条正式消息。）
          if (_paintPending && _paintTok === _paintSeq) {
            _paintPending = false;
            if (_paintEl && _paintEl.isConnected) _paintEl.innerHTML = _paintHtml;
          }
          // 包成单元素池：下面 take / 重写 / 落库全按「第 0 条」走。
          // usage 传 null —— 它已经由 onUsage 记过一次了，再给一份会被加两遍。
          cands = { list: [{ idx: 0, temp: P.temperature, text: acc, finish: finishReason, usage: null }], usage: null };
        }
        bubble?.classList.remove('dots');
        break;
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        // 上下文超长（v1.21.54）：砍掉一截历史重拼重发，而不是把这个错甩给用户。
        // 只降一次 —— 降完还超，说明是单条内容本身太长，那时把原错误报出来；
        // 无限重试只会让用户干等着看转圈。
        if (!ctxRetried && ctxFit && ctxFit.dropped > 0 && isContextOverflow(err)) {
          ctxRetried = true;
          const before = ctxFit.dropped;
          histBudget = Math.max(0, Math.floor(histBudget * 0.6));
          apiMsgs = composeApiMsgs(histBudget);
          const droppedNow = ctxFit ? ctxFit.dropped : before;

          // ⚠️ 只有【真的少带了历史】才重发（v1.21.54，审计发现）。
          //    固定段自己就吃满预算时 histBudget 本来就是 0，乘 0.6 还是 0 ——
          //    重拼出来的请求与上一次逐字节相同：白花一次调用（服务端"连上不吐数据"时
          //    还要再等满 60 秒看门狗），而提示却写着"已少带一段历史重发"。
          //    没有可再丢的，就把原错误如实报出去。
          if (droppedNow > before) {
            full = '';
            usage = null;
            thinkBuf = '';   // 上一次的思考内容不能再当兜底素材（见下面重试分支的同一条）
            finishReason = '';
            if (bubble) { bubble.textContent = ''; bubble.classList.add('dots'); }
            console.warn('[ctx] 上下文超长，历史额度降到 ' + histBudget + '，多丢 ' + (droppedNow - before) + ' 条');
            toast('这轮超了模型窗口，已少带一段历史重发', 3400);
            continue;
          }
          console.warn('[ctx] 上下文超长，但已经没有可再丢的历史了（额度 ' + histBudget + '）—— 不重发，直接报错');
          throw err;
        }
        // ⚠️ 不能重试的错误别重试（v0.5.3.2，清单 §3.1）：
        //    key 错、余额空、模型名打错、参数不支持、内容被拦 —— 再问一遍答案一样，
        //    只是白花一次请求、多等 700ms，用户还看不出为什么没反应。
        if (!shouldRetry(err)) throw err;
        // ⚠️ 已经收到半段就【不再自动重发】：重发会把这半段清掉（下面 full = ''），
        //    钱花了两次、屏幕上还是没影；而且半段本身可能正是他要的。
        //    抛出去，交给外层把它存成「（已中断）」并给错误卡。
        if (full.trim()) throw err;
        if (attempt >= 1) throw err;
        attempt++;
        full = '';
        // usage 也要清：第一次可能已经收到 usage 帧才失败（include_usage 是开的），
        // 不清的话重试成功后会把上一轮的用量记到这条新回复上。
        usage = null;
        // 思考内容同理（v1.21.54，审计发现）：第一次要是已经流出过 reasoning_content，
        // thinkBuf 里留着的是【那一次作废请求】的思考；第二次若真回空白，
        // 兜底会从里面挑一句动作当接话 —— 和这一轮的上下文对不上。
        thinkBuf = '';
        finishReason = '';
        if (bubble) { bubble.textContent = ''; bubble.classList.add('dots'); }
        await new Promise(r => setTimeout(r, 700));
      }
    }

    // v0.5.5.3：没有候选、没有评审了 —— 池子里这一条就是正文。
    if (cands && cands.usage) usage = addUsage(usage, cands.usage);
    const _pick = (cands && cands.list && cands.list[0]) || null;
    full = _pick ? _pick.text : '';
    finishReason = (_pick && _pick.finish) || '';

    full = full.trim();

    // ⚠️ 撞到 max_tokens 被截断要让人知道（v1.21.54）。
    // 以前 finish_reason 从头到尾没人读：半句话当完整回复落库、还成为后续上下文，
    // 用户只看到"她话说一半停了"，既没有提示也没有重试入口。
    if (finishReason === 'length') {
      console.warn('[生成] 撞到 max_tokens 被截断（finish_reason=length）');
      toast('这条被 max_tokens 截断了（说到一半就停）—— 到角色设置里调大，或点重新生成', 5600);
    } else if (finishReason === 'content_filter' || finishReason === 'safety') {
      console.warn('[生成] 服务端的内容过滤截断了这条：' + finishReason);
      toast('这条被服务端的内容过滤截断了', 4800);
    }

    // 关闭颜文字时做兜底清理
    if (!P.kaomojiFreq || P.kaomojiFreq <= 0) full = stripKaomoji(full);
    // ⚠️ 空/纯标点的兜底（v1.21.22 改）。
    //
    // 旧写法是 `if (!full) full = '……'` —— 等于【主动把空白写成省略号】存进聊天记录。
    // 用户看到的是一次次「……」，只能不停点「重新思考」，而重试往往还是省略号
    // （那是模型主动选的，不是被截断）。实测 94 条回复里唯一那条的 reasoning
    // 占了 completion 的 100%，全花在纠结"此刻该不该说话"上。
    //
    // 提示词那边已经加了硬约束（persons.js 的「沉默必须写出来」），
    // ⚠️ 0.5.9：思考吃满预算 → 正文为空。这时【唯一有效】的动作是关掉思考重来，
    //    不是调大预算，也不是直接走到下面那句兜底。
    //
    // 起因（0.5.9 的对照实验抓到的）：56 次调用里出现 1 次 ——
    //   completion_tokens 596、reasoning_tokens 也是 596、content 空串，
    //   而 finish_reason 还是 'stop'。客户端看不出任何异常，于是落到兜底接话上，
    //   用户只会以为「她今天状态不好」。它同时污染长度统计：兜底句都在 100 字上下。
    //
    // 判据用「思考占了 completion 的九成以上」，不用「有没有思考」——
    //   正常的思考轮次也会花不少，但正文总归出来了；按「有思考」判会误伤它们。
    // ⚠️ 关掉思考必须走 noThink（thinking:{type:'disabled'}）：api.js 实测过
    //   reasoning_effort:'none' 对 deepseek-flash 关不掉，照样先盘算再吐空正文。
    const _blankRe = /^[\s.…。，,、！!？?~～·]+$/;
    const _rt = usage ? Number(usage.reasoning_tokens
      ?? (usage.completion_tokens_details || {}).reasoning_tokens) || 0 : 0;
    const _ct = usage ? Number(usage.completion_tokens) || 0 : 0;
    const _thinkAte = _rt > 0 && _ct > 0 && _rt >= _ct * 0.9;
    if ((!full || _blankRe.test(full)) && _thinkAte) {
      try { bubble?.classList.add('dots'); } catch { /* 气泡已经没了就算了 */ }
      let alt = '';
      try {
        alt = String(await onceChat({
          purpose: 'main', charId: myCharId,   // R45 用量账本
          apiKey: S.apiKey, baseUrl: S.baseUrl, provider: S.provider, model,
          messages: apiMsgs, temperature: P.temperature, maxTokens: P.maxTokens,
          reasoningEffort: P.reasoningEffort, noThink: true,
          signal: abortCtl && abortCtl.signal
        }) || '').trim();
      } catch (err) {
        if (err && err.name === 'AbortError') throw err;
        console.warn('[生成] 思考吃满后关掉思考重发失败：' + ((err && err.message) || err));
      }
      try { bubble?.classList.remove('dots'); } catch { /* 同上 */ }
      if (alt && !_blankRe.test(alt)) {
        full = alt;
        // cands 是这一轮的候选池，落库读的是它而不是 full（见 :9189）—— 两处都要改。
        if (cands && cands.list && cands.list[0]) cands.list[0].text = alt;
        console.warn('[生成] 思考吃满预算、正文为空 → 关掉思考重发拿到了正文（' + alt.length + ' 字）');
      } else {
        console.warn('[生成] 思考吃满预算、正文为空 → 关掉思考重发仍然是空的，改走兜底');
      }
    }

    // 这里再兜一层：真的空了，就落一句有意义的话，而不是留个省略号让人重试。
    if (!full || /^[\s.…。，,、！!？?~～·]+$/.test(full)) {
      // ⚠️ 第二版兜底（v1.21.23）。第一版是五句「（平静地看着他）」——
      // 用户评价：【太人机了，不如不输出】。
      //
      // 错在哪：那五句是【通用描写】，不看他刚说了什么、不看她上一条在做什么，
      // 换成谁都成立，等于零信息。而且要连续触发几次，就是在反复播同一段录像。
      //
      // 现在改成【从他这一轮写的内容里取一样实在的东西，接下去】：
      // 他写了动作 → 就接那个动作；他写了话 → 就接那句话；
      // 他什么都没写清楚 → 退回"她没接话"，但带上她上一轮的状态，不再凭空编"看着你"。
      // ⚠️ 用 text 而不是 visibleText（v1.21.23 自查）：
      //    打了「/搜 xxx」时 visibleText 是搜索关键词，而 text 才是他真正打的那行。
      //    拿搜索词当兜底素材会写出「听他说完『今天北京天气』」这种莫名其妙的话。
      // ⚠️ 把模型的思考内容当【素材】传进去（v1.21.30，复审省略号专项 C）。
      // 它不直接当正文 —— buildBlankFallback 的设计本来就是"从上下文长出来的接话"，
      // 多一份素材能让它更贴近模型本来想说的方向。
      const FB = buildBlankFallback(_cmd0 ? text : visibleText, pastRaw, thinkBuf);
      full = FB;
      console.warn('[生成] 模型回了空白/纯标点，已用兜底接话替换：' + FB);
    }

    // ⚠️ 重写回路（0.5.3.4，用户的原话是「不计任何代价，我要看到效果」）。
    //
    // 为什么光靠提示词不够：偏头 / 后颈 / 喉结 / 眼底 不是她人设里的东西（19 个人设里
    // 一个「颈」字都没有），是模型自己的动作模板。提示词压不过【她自己写过的历史】——
    // 每轮那段历史都在回灌。所以这边不指望它不写，而是写完发现写了，
    // 就把它刚写的那条摆在它面前，让它在同一个场景里重写一遍。
    //
    // 代价：命中一次就多一次完整请求，钱和等待都翻倍。用户明确说不计代价。
    // 只做 1 次：第二次的边际收益很低，而每多一次就要多等十几秒。
    // 这一条被自动重写过吗（0.5.9.21）。采用重写版时记下来，落库时挂到消息上 ——
    // 重写是【静默替换】用户刚读到的内容，不告诉他是谁换的比不重写更糟。
    let _rwInfo = null;
    if (!abortCtl.signal.aborted) {
      const _th = templateHits(full);
      const bad = [...new Set(_th)];
      // ⚠️ 0.5.9.21：这一条【整体关掉】了（0.5.3.4 起一直开着）。
      //
      // 原来：这段对话里还没出现过「没说出口那一层」，而这一条也没写 → 自动重写一次，
      // 追加的要求是「补一句，单独用一对 * 包住」。
      //
      // 关掉的原因（用户实测 + 脑的定位）：那个追加要求把模型的任务从
      // 「写一场长戏」变成「补一句心里话」，注意力一移，整条就掉回长篇档的正常长度 ——
      // 用户看到的是「她重写了一遍，还变短了」，而且他根本没让它重写。
      // 收益（星号那一层）远小于代价（钱、时间、内容被换掉且不告诉人）。
      //
      // ⚠️ 另外两条重写条件【保留】：命中模板动作、把本轮段说明抄成了回复 —— 那两个是真错误。
      // ⚠️ innerSeen 不要跟着删：它还会被传给提示词（persona 那边用），是独立的一件事。
      // 第三个重写条件（0.5.8.12）：她把「本轮段」的说明整段抄成了回复。
      //
      // 为什么不干脆判失败、直接弹错误卡：这一条还没写完就放弃，等于把他那一句白发了。
      // 先给模型一次「同一个场景重写」的机会，重写完还抄才判失败 —— 这和
      // 0.5.3.4 处理「万能动作」是同一套判断：不指望提示词拦住，写完发现就重写。
      // 只重写一次，理由同上（边际收益低、每多一次多等十几秒、多花一份钱）。
      const _echo = looksLikePromptEcho(full);
      // v0.5.5.3：原来还有第四个条件 —— 评审说「两条以上毛病」或给了重写方向。
      // 评审撤了，这条跟着走。
      if (_th.length || _echo) {
        const asks = [];
        if (bad.length) asks.push('用了「' + bad.join('」「')
          + '」，这些是模板动作，不是这个角色此刻真会做的 —— 把这些写法全换掉，'
          + '写她这会儿手里在拿什么、身上哪儿不舒服、刚才那个动作还没做完');
        if (_echo) asks.push('你上一条把系统给你的那段说明整段抄了出来 —— '
          + '那些是给你看的参考，不是你要写的内容');
        const _why = _echo ? '提示词复述' : ('命中万能动作 ' + bad.join(' / '));
        console.warn('[重写] ' + _why + ' —— 要求重写一次');
        // 原稿字数：采用/放弃时都要和重写版比一比，不然「跑了几次都白跑」看不出来。
        const _origLen = full.length;
        // 0.5.9.16（Q3 后半）：这一两秒里内容还会整条换掉，得让用户看出来。
        // R32 的施工要求原话：「第二趟运行期间，气泡状态要明确是【正在重写】，
        // 不能停在【看起来已经写完了】」。以前这里什么都不做 —— 用户看到的是
        // 「已经写完 + 按钮变成停止」，然后内容突然全变，困惑就是这么来的。
        // ⚠️ 只在气泡还在屏幕上时挂：它可能已经被下一轮冲掉了。
        // ⚠️ bubble 是占位气泡里的 .gen-text（不是整条 .bub）——
        //    要变淡的是整条气泡，所以往上取 .bub。写在 span 上也看不出效果。
        const _rwEl = bubble && bubble.isConnected ? bubble.closest('.bub') : null;
        let _rwTag = null;
        if (_rwEl) {
          _rwEl.classList.add('rewriting');
          _rwTag = document.createElement('div');
          _rwTag.className = 'rewrite-tag';
          _rwTag.textContent = tt('正在重写这一条…');
          _rwEl.appendChild(_rwTag);
        }
        try {
          // ⚠️ 复述这一路【不把原稿发回去】（0.5.8.12）：原稿本身就是那 2388 字的泄漏示范，
          //    带上它等于把要它别学的东西再喂一遍，输入还翻倍（第一趟已经 13024 token）。
          //    另外两路仍要带 —— 要指出「哪几句用了模板动作」，它得看得见那几句。
          const retryMsgs = _echo
            ? apiMsgs.concat([
                { role: 'user', content: '（上一条不合格：' + asks.join('；')
                  + '。同一个场景、同一件事，重写这一条，直接从她的动作或台词开始。'
                  + '只输出正文，不要解释，不要提这条要求。）' }
              ])
            : apiMsgs.concat([
                { role: 'assistant', content: full },
                { role: 'user', content: '（上面这条不合格：' + asks.join('；')
                  + '。同一个场景、同一件事、同样的情绪，重写这一条。'
                  + '只输出重写后的完整消息，不要解释，不要提这条要求。）' }
              ]);
          let alt = '';
          // ⚠️ 必须收第二趟的 finish_reason（0.5.3.4 复查）：原来没传 onFinish，于是
          //    「重写版被 max_tokens 截断」会一路带着第一趟的 'stop' 混过关，
          //    用一条说到一半的话顶掉本来完整的那条，而且界面上不报截断。
          let fr2 = '';
          const st2 = streamChat({
            purpose: 'main', charId: myCharId,   // R45 用量账本
            apiKey: S.apiKey, baseUrl: S.baseUrl, provider: S.provider, model,
            messages: retryMsgs, temperature: P.temperature,
            maxTokens: P.maxTokens, topP: P.topP,
            reasoningEffort: P.reasoningEffort,
            signal: abortCtl.signal,
            onFinish: (r) => { fr2 = r; },
            // 重写的这一趟同样是花钱的（输入还更长：整条原稿又发了一遍）。
            // 原来这里是空函数，角标只记第一趟 —— 实际花了两趟的钱，界面只报一趟。
            // ⚠️ 用 addUsage 逐字段加（0.5.3.6 复查）：原来手写只加 4 个字段，
            //    端点回什么就漏什么 —— 缓存没命中的那部分（prompt_cache_miss_tokens）
            //    尤其要命：它才是真按全价算钱的那一截，漏掉之后角标看着很省。
            onUsage: (u2) => { if (u2) usage = addUsage(usage, u2); }
          });
          for await (const ch of st2) alt += ch;
          alt = alt.trim();
          // 重写版也要过一遍第一版过的那两道闸（0.5.3.4 复查）：
          // 关着颜文字时它同样不该把 (*^ω^*) 带回来；空/纯标点同样不能采用。
          if (!P.kaomojiFreq || P.kaomojiFreq <= 0) alt = stripKaomoji(alt);
          // 只有【重写后确实干净】才换 —— 否则可能拿一条更差的替掉原来那条。
          const okFn = fr2 !== 'length' && fr2 !== 'content_filter' && fr2 !== 'safety';
          const okTxt = !!alt && !/^[\s.…。，,、！!？?~～·]+$/.test(alt);
          const okTpl = !templateHits(alt).length;
          // 复述过的那一轮，重写版也要过这一道（0.5.8.12）：
          // 没有它，「重写成另一份复述」也会被当成合格版采用。
          const okLeak = !looksLikePromptEcho(alt);
          if (alt && okFn && okTxt && okTpl && okLeak) {
            full = alt;
            // 只记「换掉了」这件事 + 两个字数：用户最敏感的就是「变短了」
            _rwInfo = { from: _origLen, to: full.length, why: _why };
            // ⚠️ 不往气泡里写（v2 视觉）：重写版提前显示出来、随后又被打字动画顶掉，
            //    正好就是用户说的「先出一遍、消失、再出一遍」。气泡全程只留三个点。
            console.warn('[重写] 采用重写版（' + full.length + ' 字）');
            dlog('rewrite', '采用重写版', { 原稿: _origLen, 重写: full.length, 字数差: full.length - _origLen });
          } else {
            console.warn('[重写] 重写版仍不合格或为空，保留原样');
            dlog('rewrite', '放弃重写，保留原版', {
              原稿: _origLen, 重写: full.length, 触发原因: _why,
              不合格: { 截断: !okFn, 空白: !okTxt, 模板: !okTpl, 复述: !okLeak },
            });
          }
        } catch (e) {
          // ⚠️ 只有【首版本身没写完】才把中断往上抛（0.5.3.4 复查）。
          //    首版早就完整流完了，这一趟只是「重写」—— 用户此时点停止或切角色，
          //    原来会一路抛进半段分支，把一条完整回复存成「原文（已中断）」。
          const headOk = finishReason === 'stop' && !!full.trim();
          if (e.name === 'AbortError' && !headOk) throw e;
          console.warn('[重写] 放弃重写，保留首版：' + (e && e.message));
        } finally {
          // 不管采用 / 保留 / 中断，这个标记都必须摘掉。
          // ⚠️ 用 finally 不用顺序执行：上面 catch 里那条 throw e 会直接跳出这个块，
          //    漏摘的话标记会留在屏幕上（换行、变灰都还在），看着像卡住了。
          if (_rwEl) _rwEl.classList.remove('rewriting');
          if (_rwTag) _rwTag.remove();
        }
      }
    }

    // 去 AI 味（0.5.3.4）：她新写出来的这一条，入库之前先洗掉套话。
    // 为什么必须在【入库前】而不是显示时：洗的是历史 —— 从这一条起，她自己的旧消息
    // 里不再长出新的「我认」「顿了顿」，也就不会再被当成范例回灌给自己。
    // ⚠️ 洗完变空就保留原文：宁可留一句套话，也不能让这一条凭空消失。
    {
      const _df = deflavorFor(full, { model: P.model, provider: S.provider });
      if (_df.hits.length && _df.text.trim()) {
        console.warn('[去味] 命中 ' + _df.hits.join(' / '));
        pushDefLog(full, _df.text, _df.hits);
        full = _df.text;
      }
    }

    // 4) 从这段起重写：保留段由代码锁死，模型碰不到（v0.5.4.6）。
    // ⚠️ 必须放在【去味之后】—— 去味洗的是模型新写的那部分，
    //    先把保留段拼进去的话，用户认可的那几段也会被洗一遍，那就不是"一字不改"了。
    // ⚠️ 放在【拆段之前】：拼好整条再按「分段发送」拆，形状和正常一轮一致。
    if (keepPrefix) {
      full = keepPrefix + '\n\n' + stripRepeatedHead(keepPrefix, full);
    }

    // 5) 落库前最后两道闸（0.5.8.12）。
    //
    // ⚠️ 为什么在这里判，而不是在下面那个落库循环里（核查报告写的是「三处写库点」）：
    //    那个循环拿到的已经是 splitMessages 切完的碎片。2388 字的复述被切成三条之后，
    //    每条只剩一两句特征串，命中数被稀释到阈值以下 —— 正好漏掉要抓的那一种。
    //    要判就在整条还在的时候判。半段 / 中断那两路只可能是半截，判了也无害。
    {
      if (looksLikePromptEcho(full)) {
        console.warn('[复述] 这一条把本轮段抄了出来（' + full.length + ' 字），不落库');
        // ⚠️ 必须先清空 full 再抛：catch 里第一件事是取 half ＝ full.trim()，
        //    留着它就会被当成「半段」落成「…（已中断）」—— 等于把这份复述换个名字
        //    存起来，而它照样进历史、照样每轮回灌。
        full = '';
        // ⚠️ 用 name 而不是自定义字段（0.5.8.12）：errorkit 的 kindOfError 先认 name，
        //    挂一个 .kind 上去会多一条 tsc 类型噪音（Error 上没有这个属性）。
        const _leakErr = new Error('这条把系统说明抄出来了');
        _leakErr.name = 'PromptEcho';
        throw _leakErr;
      }
      // 她自己写进正文的时间标记（B2，0.5.8.12）：剥掉。
      // ⚠️ 只剥、不把里面的时间写回 story —— 那个数字是她编的，
      //    写回去等于奖励「自己编数字」（和注入里那句「不要自己编数字」正面冲突），
      //    也会让时间条在她胡写的时候无故跳一格。
      const _noStamp = stripEchoStamp(full);
      if (_noStamp !== full) {
        console.warn('[复述] 正文里带着时间标记，剥掉 ' + (full.length - _noStamp.length) + ' 字');
        full = _noStamp;
      }
    }

    // 4) 拆成要落库的几段
    //    群聊「小说式一幕」（v0.4.1）：按【名字】拆成几条消息，各自挂各自的说话人；
    //    没有名字的段落当旁白，不挂人。
    //    单聊 / 关掉小说模式：还是老样子（由「分段发送」开关决定要不要拆）。
    const narr = !!(isGroup(myChar) && myChar.narrative !== false);
    // 「带旁白」开关（v0.4.1.6）：关掉之后不用再生旁白条 —— 没标名字的行归上一个说话人
    const narrOk = !(isGroup(myChar) && myChar.showNarration === false);
    const pieces = (narr && speaker)
      ? splitBySpeaker(full, groupMembers(myChar), speaker, narrOk)
      : (P.splitMessages ? splitMessages(full, S.splitMax || 3) : [full])
          .map(x => ({ text: x, speakerId: speaker ? speaker.id : '', narration: false }));

    // 先把消息全部落库成功，再移除气泡——避免「气泡没了但回复也没出现」
    added = [];
    // 同批分段共用一个基准时间，逐段 +i（见下面 ts 的说明）
    const tsBase = Date.now();
    for (let i = 0; i < pieces.length; i++) {
      // 用发送时那张卡的 id 落库：生成期间切了角色，这条也只回到她名下，
      // 不会跑到新角色的聊天记录里。
      // ⚠️ ts 必须【逐段递增】（v1.21.24 修，审计第 5 条）。
      //
      // 起因：分段发送时连续 await msgs.add()，每段 Date.now() 极易相同（实测
      // AAA/BBB 两段 ts 完全一致 = 1790769945060）。而 msgs.list 走的是
      // `charId_ts` 复合索引，IndexedDB 只保证按 key 排序，【相同 key 之间的
      // 顺序由实现决定】—— 于是 AAA/BBB 在读出时对调，且落库即固定，reload 后依然乱。
      //
      // ⚠️ 偏置要【向前】取（v1.21.25 修，复审 ★7）：原来写 base + i 把整批推到未来，
      // 若这 2~3ms 窗口内恰有别的消息落库，其 ts 会落在分段中间 →
      // 读出顺序变成「用户新消息插在她还没说完的话中间」。
      // 改成 base - (n-1-i)：整批仍在 base 及之前，不越过基准点。
      const piece = pieces[i];
      const am = { id: uid(), charId: myCharId, role: 'assistant', content: piece.text, ...sceneSnap(myChar), story: storyStamp(), ts: tsBase - (pieces.length - 1 - i) };
      // 群聊：把说话的人记在这条消息上（v0.4.0）。
      // 不记的话，重开 App 之后所有气泡都没有名字 —— 一段多人对话读起来就是一锅粥。
      // v0.4.1：小说式一幕里每一段有自己的说话人；没有名字的段落标成旁白。
      if (piece.speakerId) am.speakerId = piece.speakerId;
      else if (piece.narration) am.narration = true;
      if (i === 0 && usage) am.usage = usage;   // 这轮的用量记在第一条上
      // 这一轮注入了什么（v0.5.1.1）：也记在第一条上，菜单里按消息查
      if (i === 0 && turnInj) am.inj = turnInj;
      // 绝对指令（0.5.3.7）：这一条是在他挂的绝对指令下写出来的。
      // 记在【第一条】上（和 usage / inj 同一个位置）—— 一轮多段是一件事，不逐段打标。
      // 只用于显示一颗 ⚡ 让用户知道这条为什么这么写；不进 tags，免得被
      // 「编辑重发」当成挂着的功能回填进 pendingCmds。
      if (i === 0 && _hardArg) am.hard = 1;
      // 自动重写过（0.5.9.21）：记在第一条上，气泡会挂一行「重写过 · 原稿 → 新版 字」。
      // 不记的话用户只能从「内容怎么和刚才读到的不一样」自己猜。
      if (i === 0 && _rwInfo) am.rw = _rwInfo;
      // 分支（v0.5.1.2）：第一段挂在这次 user 消息后面（续写时没有 um，就挂活动叶子），
      // 后面几段依次串起来 —— 分段是一条链，不是并排的兄弟。
      am.parentId = i === 0 ? ((um && um.id) || _parent0) : added[i - 1].id;
      await msgs.add(am);
      added.push(am);
    }
    // 时间推进（0.5.9.5，0.5.9.14 重写）：她自己在回复里写了场景跳变，时间条也要跟着走。
    // 以前 detectClock 只扫【用户输入】，她写一百遍「第二天」时间也不会动 —— 用户报的就是这个。
    //
    // ⚠️ 0.5.9.14 之前这里是双重失效，两个缺陷任一个都足以让整段空转：
    //    ① 只取 day，phase / season / weather 全丢；
    //    ② 只把【括号内容】拼起来传进去 —— 实测黑谷山女 63 条回复里带圆括号的 0 条，
    //       扫描串恒为空 → 连 detectClock 都没被调用过。
    //    现在交给 detectClock 自己切句、剔回忆、取最后出现的时段词，四个字段全应用。
    //
    // ⚠️ 为什么不再自己剔台词：0.5.8.6 起她不写括号了，台词靠「引号」区分；
    //    但这层的误判代价已经由「回忆词截断 + 取最后出现」两道理子压住，
    //    再按引号剔一遍反而会把旁白里的真跳变一起剔掉（她的旁白就写在引号之间）。
    try {
      const _scene = added.map(x => String(x.content || '')).join('\n');
      const _tick2 = _scene ? detectClock(_scene) : null;
      // ⚠️ 必须【或】进去，不能直接赋值：用户输入那次可能已经跳了天，
      //    她这一轮没写时间词时 detectClock 会把模块级标志重置成 false，直接赋值就把它抹掉了。
      _clockJumpThisTurn = _clockJumpThisTurn || _clockJumped;
      if (_tick2) {
        // 展开而不是只取 day：detectClock 只返回【变了的】字段，
        // hour/minute/sec 也跟着它一起对齐（见 detectClock 第 3、4 步）。
        clockState = { ...clockState, ..._tick2 };
        await saveClock();
        renderClock();
      }
    } catch { /* 推不动就算了，不影响这一轮 */ }
    // 分支（v0.5.1.2）：这一轮写完，活动叶子推到刚生成的那条。
    // 不推的话下一次 activePath 还会停在这一轮之前，新回复在库里却看不见 ——
    // 表现成「发了消息，她的回复一闪就没」。
    try {
      const _tail = added.length ? added[added.length - 1].id : (um && um.id);
      if (_tail) await setLeaf(myCharId, _tail);
    } catch { /* 推不动就靠 ts 兜底 */ }
    // 到这一步这一轮是真的成了（下面 finally 里"自动续一幕"只看这个标记）
    sceneOk = true;
    // 群聊：这一轮说完了，轮到下一个人（v0.4.0）。
    // ⚠️ 放在落库【之后】—— 先推轮次再落库的话，落库失败会白推一格，
    //    表现是"有人被跳过了"，而且没人看得出为什么。
    // v0.4.1：小说式一幕里可能好几个人开口 —— 轮次从【最后开口的那个人】往后推。
    // 不从锚点推的话，下一轮又从头开始，"刚刚才说过的人"会立刻被轮到。
    if (speaker) {
      const lastSpoken = [...pieces].reverse().find(x => x.speakerId);
      const adv = lastSpoken ? (allChars.find(x => x.id === lastSpoken.speakerId) || speaker) : speaker;
      await advanceGroupTurn(myChar, adv);
    }
    // 剧情卡：这一轮演完了，当前拍轮数 +1（v0.5.0.3）。和自动判定开不开无关。
    // ⚠️ 必须 await：自动判定读的是库里的 turns，不等着落完它读到的是上一轮的数字，
    //    于是「轮数够了才判」这道门永远差一轮（实测：刚打开判定时一次都不触发）。
    //    代价只有一次 IndexedDB 读写，几毫秒。
    // v0.5.0.4：只有「他真说了一句、她真回了一轮」才算新的叙事轮。
    // 重新生成 / 换版本 / 续写都是同一轮的重复 —— 抽 4 次不满意 turns 就到 4，
    // 自动判定的「至少 4 轮」这道门就形同虚设。
    // 反复读检测（v0.5.5）：把这一条和【最近的回复】比一遍，重合率记进消息里。
    //
    // ⚠️ 只记不拦。查出来像复读也不自动重写 ——
    //    重写要再来一次完整请求（长篇档就是 6K tokens），而且模型不知道"该怎么改"
    //    时经常越改越差。做的是两件更便宜的事：
    //      ① 气泡上挂一个小小的「复读」角标，他自己决定要不要重抽
    //      ② 下一轮的提示词里加一句"上一轮跟前面撞得很厉害，换个写法"
    //    比阈值高的那条才写字段，普通消息一个字节都不多。
    try {
      const prevAi = (pastRaw || []).filter(m => m && m.role === 'assistant' && m.content).slice(-REPEAT_LOOKBACK);
      for (const a of added) {
        if (!a || a.role !== 'assistant' || !a.content) continue;
        const w = worstRepeat(a.content, prevAi);
        if (w.rate >= REPEAT_WARN) {
          a.rep = Math.round(w.rate * 100) / 100;
          if (w.id) a.repId = w.id;
          await msgs.add(a);
        }
      }
    } catch { /* 记不上就记不上，不影响这轮 */ }
    // ── 语义复读（0.5.3.6，本地向量辅助）─────────────────────────────
    // 上面的 rate 是【字数重合率】，认不出「换个说法说同一件事」：
    //   "我在改东西" 与 "还在弄那个，快完了" 字面几乎不重合，rate 可能 0.1，
    //   但对读者来说就是同一句话说了两遍 —— 这是角色扮演最伤沉浸的毛病。
    // 这里用 APK 自带的 bge-small 算余弦，跟最近几条 assistant 比一遍。
    // ⚠️ 三个原则：
    //   ① 只记不拦 —— 和上面的 rep 一样，挂角标，重抽权留给人，系统绝不自动重写；
    //   ② 全链 fire-and-forget —— 首次要加载 24MB 模型，1~3 秒，界面一秒都不能等；
    //   ③ 拿不到（浏览器 / 模型坏 / 内存不够）就整个平掉，行为与 0.5.3.5 完全一致。
    try {
      const vecPicks = added.filter(a => a && a.role === 'assistant' && a.content);
      const vecPrev = (pastRaw || []).filter(m => m && m.role === 'assistant' && m.content).slice(-REPEAT_LOOKBACK);
      if (vecPicks.length && vecPrev.length) {
        embedTexts(vecPicks.map(a => a.content).concat(vecPrev.map(m => m.content)))
          .then(vecs => {
            if (!vecs || vecs.length !== vecPicks.length + vecPrev.length) return;
            const pool = vecs.slice(vecPicks.length);
            vecPicks.forEach((a, i) => {
              const bm = bestMatch(vecs[i], pool);
              if (bm.score >= REPEAT_VEC_WARN) {
                a.repVec = Math.round(bm.score * 100) / 100;
                if (bm.idx >= 0 && vecPrev[bm.idx] && vecPrev[bm.idx].id) a.repVecId = vecPrev[bm.idx].id;
                msgs.add(a).catch(() => {});
              }
            });
          })
          .catch(() => {});
      }
    } catch { /* 向量这条链断了不影响任何事 */ }
    // ⚠️ 续写也计一轮（v0.5.1.6，外部评审 §五）。
    // 以前的条件是「!regen && !cont」—— 自动串联 4 段只算 1 轮，
    // 而提示词里却对模型说"这一拍才演了 1 轮，至少 4 轮才收"。
    // 这不是措辞问题：模型会照着这个假数字拖节奏，或者把演过的再演一遍。
    // minTurns 数的是【叙事段】，一次"继续"就是一段，所以 cont 必须计入。
    // 真正不该计的是 regenerate —— 同一段重写一遍没有推进任何东西。
    if (!(opts && opts.regen)) await bumpArcTurns(myCharId);
    // 剧情卡自动判定（v0.5.0.2，beta，卡片上勾了才跑）。
    // ⚠️ 只【标记演完】，绝不自动推进：判错会毁掉节奏且没法回滚，推进权留给人。
    // 不 await —— 这一轮已经成了，判定晚几百毫秒回来不该拖慢界面。
    maybeAutoJudgeArc(myCharId, P, pieces.map(x => x.text).join(''), text);
    // 主动消息通知（0.5.3.6 §6）：囤几句她「不在你身边时」会说的话，交给原生到点弹。
    // 不 await —— 它要两次请求（独白 + 写三句），不能拖住这一轮的收尾。
    // 门槛在函数里：存货够、关系不够熟、群聊、没有原生插件，都不发请求。
    if (LIVE) prewriteProactive(myCharId).catch(() => { /* 预写失败不影响任何东西 */ });
    // 周期性反思（0.5.4.1）：把攒了几天的几件事合成一条更稳的看法，写回 beliefs。
    // 不 await —— 它是一次额外请求（约 200 token），不该让这一轮的收尾等它。
    // 门槛全在函数里：单聊、v2 开着、素材够、距上次 12 小时以上，不满足一次都不发。
    if (LIVE) maybeReflect(myCharId).catch(() => { /* 反思失败不影响任何东西 */ });
    // 剧情时间：跳天回写 + 小步推进（0.5.9.14 重构）。
    //
    // 三种情况，优先级从高到低：
    //   ① 这一轮跨了天（老路 detectClock 命中）→ 只回写，不再叠 beat 推进
    //   ② 没跨天、clockFlow 开着 → 问一次模型判节奏，加 30/90/150 秒，然后回写
    //   ③ 都没发生 → 不动
    //
    // ⚠️ 为什么「跨天」也要回写：老路只调 renderClock() 刷顶部时间条，不碰消息气泡。
    //    跳天时如果直接 return，气泡会停在「第 2 天 17:33」而时间条已经「第 3 天 19:00」——
    //    正是用户 0.5.9.8 报过的那个 bug 的翻版。
    //
    // ⚠️ 为什么跨天这一轮不再叠 beat：跳天本身就是「一大段时间过去了」，
    //    再叠 30~150 秒只会造出「第 3 天 19:00:30」这种零头，用户第一反应是「这 30 秒哪来的」。
    //
    // ⚠️ 为什么首轮判断不看 clockFlow 开关：跳天是独立的检测（不受「让角色的回复推动时间」管），
    //    用户把这个开关关掉之后，写一句「第二天」时间条照样该跳。
    //
    // ⚠️ 仍然【不 await】—— 一次几百 token 的小请求不能拖住收尾（后面还有按钮复位）。
    //    代价是：消息落库时用的是【推进前】的 clockState，气泡里那行时间一开始是旧的。
    //    所以推进成功后必须【回写】：把这一轮所有消息的 storyAfter 换成新时间，再逐条更新 DOM。
    //
    // ⚠️ 为什么走「回写」而不是「先推进后落库」：后者要在落库前 await 这次请求，
    //    用户点完发送要多等一两秒才看见「发送」键回来 —— 正是用户这轮报的「卡、顿」。
    //    回写是同一份数据换个时序，不增加任何等待。
    {
      const _flowMsgs = added.slice();          // 这一轮的全部消息（分段时不止一条）
      const _flowChar = myCharId;
      /**
       * 把当前 clockState 的时间写进这一轮所有消息，并更新屏幕上的那一行。
       * @param {number} advanced 这一轮推进了多少秒（跨天时为 0：只回写、不记 dt、不画角标）
       */
      const _writeBackFlow = async (advanced) => {
        // ⚠️ 回写是延迟执行的，这期间用户完全可能把这条删了。
        //    不查就写，会把已删的消息 put 回去 —— 消息复活，时间也被推走。
        //    一条都不剩就整段放弃：不写回，删了就是删了（0.5.9.11 那条规矩不变）。
        //
        // ⚠️ 0.5.9.20（Q2）：只查「在不在」是不够的 —— 还得【读最新那份再改字段】。
        //    原来这里拿到 _flowMsgs 里的旧对象、改两个字段、整条 put 回去。
        //    而 msgs.add 就是 objectStore.put（整条覆盖），这一轮结束之后、回写之前的
        //    那 1.2 秒 + 一次 beat 请求里，用户完全可能点了「换一个版本」：
        //    regenAsVariant 在 busy 一落就 msgs.add({ ...first, variants, vIdx })，落在 0.25 秒前后，
        //    而这里落在 2 秒前后 —— 顺序固定是「先写版本表、后被整条覆盖」，
        //    于是版本数组被抹回一版，用户看到「‹ 1/2 › 又变回去了」。
        //    判据：**延迟写回永远不许 put 一个捕获时的对象。**
        const stamp = storyStamp();             // 这一轮【结束时】的时间
        const rows = [];
        for (const m of _flowMsgs) {
          let cur = null;
          try { cur = await msgs.get(m.id); } catch { cur = null; }   // 查不到 = 被删了
          if (!cur) continue;
          cur.storyAfter = stamp;
          rows.push(cur);
        }
        if (!rows.length) return;
        // 一轮只记一份 dt，记在【最后一条还活着的】消息上（被删的那条别顶替它）
        if (advanced > 0) rows[rows.length - 1].dt = advanced;
        for (const r of rows) {
          try { await msgs.add(r); } catch { /* 单条写不进去不影响其余 */ }
        }
        const _alive = rows;
        const lastMsg = _alive[_alive.length - 1];   // 界面部分用（⏱ 角标挂在它身上）
        // ⚠️ 写的是 storyAfter，【不是】 story（0.5.9.10 修，用户报的「删了不回退」）。
        //    story 的语义是「这一轮【开始时】的时间」，del / edit / rewind / regen 四个
        //    分支都拿它回退（见 del 分支那段）。0.5.9.9 为了修气泡显示，直接把 story
        //    改成推进【后】的时间 —— 于是删掉这条时回退到「推进后」，等于没退。
        //    一个字段不能同时表示两个相反的时刻，这里拆开：story 管回退，storyAfter 管显示。
        //    （写入已经在上面的 rows 循环里做完了，这里只剩界面部分。）
        if (curCharId !== _flowChar) return;    // 已经切走了，别往别的角色的聊天里画
        const txt = fmtStory(stamp);
        for (const m of _alive) {
          const el = document.querySelector('#messages .msg[data-id="' + m.id + '"]');
          if (!el) continue;
          const st = el.querySelector('.story-time');
          if (st && txt) st.textContent = txt;
        }
        if (advanced <= 0) return;              // 跨天那轮不画 ⏱ 角标：跳天不是「这一轮走了多久」
        const tEl = lastMsg && document.querySelector('#messages .msg[data-id="' + lastMsg.id + '"] .t');
        if (tEl) tEl.insertAdjacentHTML('beforeend', clockFlowChip(advanced));
      };

      if (_clockJumpThisTurn) {
        // ① 跨天了：老路已经把 clockState 推好，这里只负责让气泡跟上
        dlog('clock', '这一轮跨天了，跳过 beat 推进，只回写气泡', storyStamp());
        setTimeout(() => {
          _writeBackFlow(0).catch((e2) => { dlog('clock', '跳天回写失败', e2); });
        }, 300);
      } else if (S.clockFlow !== false && S.liteMode !== true && !isRealClock() && !clockState.locked && S.apiKey) {
        // ② 没跨天、开关开着：判一次节奏再加秒
        const _flowCtx = apiMsgs.filter(m => m.role !== 'system').slice(-4)
          .map(m => '[' + (m.role === 'user' ? '他' : '她') + '] ' + String(m.content || '').slice(0, 700))
          .join('\n\n');
        // ⚠️ 延后 1.2 秒再发：主回复刚结束，紧接着就是下一轮可能开始。
        //    立刻发会和主请求抢带宽/并发名额，体感就是「这一轮变慢了」。
        setTimeout(() => {
          estimateClockBeat(_flowCtx).then(async (beat) => {
            if (!beat) { dlog('clock', '节奏没判出来（模型没给 moment/short/scene），这一轮不推进'); return; }
            const rate = Number(S.clockFlowRate);
            const sec = Math.round((CLOCK_BEAT_SEC[beat] || 0) * (Number.isFinite(rate) && rate > 0 ? rate : 1));
            const advanced = await applyClockFlow(sec);
            if (!advanced) return;
            await _writeBackFlow(advanced);
          }).catch((e2) => { /* 推不动就算了，绝不影响这一轮，但留一行可查的 */ dlog('clock', '节奏判断/推进失败', e2); });
        }, 1200);
      }
    }
    // 她说完自动读出来（v1.21.56，开关默认关）。
    // ⚠️ 放在【整段都落库之后】：分段发送时逐段念会一顿一顿的，连起来念才像说话。
    // v0.5.4.8：join('') → join('\n')。仍然是一次 speak、一个 voice、不间断；
    //   换行只是让 ttsClean 能按行剥掉群聊的【名字】标记（见 12073），
    //   它末尾的 \s+ → ' ' 会把换行压回空格，听感不变。
    if (S.ttsOn) speak(pieces.map(x => x.text).join('\n'));
    // 占位气泡：v2 不在这里删 —— 里头还留着候选 0 流式长出来的正文，
    // 交给 paintFlow 原地换成正式那条（换了候选也不重打一遍，见 paintFlow 的 phEl 参数）。
    const _phEl = document.getElementById(placeholderId);
    if (curCharId === myCharId && LIVE) {
      // v2：按拟真节奏逐条上屏（停顿、逐字、偶尔一条极短的语气条）。
      await paintFlow(added, myChar, myCharId, (psyBefore && psyBefore.life) || {}, _phEl);
      // 上屏这一段按的停止【不会抛异常】（流早就结束了，paintFlow 只是提前收手），
      // 所以「已停止生成」这句得在这里补 —— 否则消息一次性全出来，
      // 用户根本看不出他那下「停止」有没有被听见。
      if (abortCtl && abortCtl.signal.aborted) toast('已停止生成', 1800);
    } else {
      _phEl?.remove();
      if (curCharId === myCharId) {
        // 0.5.3.5 的老节奏：一条一条贴上去，中间隔 350ms。
        for (let i = 0; i < added.length; i++) {
          if (curCharId !== myCharId) break;
          // 老节奏（v2 关掉）也认停止键：一条条贴的间隔虽短，切角色/停止都得立刻收手。
          if (abortCtl && abortCtl.signal.aborted) break;
          $('messages').insertAdjacentHTML('beforeend', msgHtml(added[i]));
          if (i > 0) markFresh($('messages').lastElementChild);
          attachMsgActions();
          followScroll();
          if (i < added.length - 1) await new Promise(r => setTimeout(r, 350));
        }
      }
    }

  } catch (e) {
    console.error(e);
    // 活人感 v2：中断如果发生在正文流式中途，半截有两种挂法 ——
    // streamChat 的调用方读到多少就同步进 full（见生成那段），genCandidates 时代
    // 则挂在 AbortError.partial 上。这里都接住，按老规矩落「（已中断）」。
    // 不接的话中断那一轮只剩一句 toast，用户以为刚才那半句被吞了。
    if (e && e.name === 'AbortError' && !String(full || '').trim() && e.partial) full = String(e.partial);
    // ⚠️ 先记日志再动界面（0.5.3.5）：下面几条分支会改 toast / 删消息，
    //    真出问题时诊断页里要留下【原始】错误，而不是被处理过的那一份。
    //    AbortError 是用户按停止，不算错误，只记一条 act 便于对齐时间线。
    if (e && e.name === 'AbortError') dlog('act', '用户停止生成', { 已收: String(full || '').length });
    else dlog('send', e, { 模型: P.model, 角色: myCharId });
    const ph = document.getElementById(placeholderId);

    // ⚠️ 不是「用户按了停止」，就把已经落库的段撤掉（v1.21.52）。
    // 不撤的话：库里留下 seg[0..k-1]，界面却写着「这条没发出去 + 重试一次」；
    // 用户点重试 → 删掉用户消息重发 → 新回复的 ts 更晚 →
    // 历史顺序变成「她说（半截）→ 他说 → 她说（完整）」，
    // 而且这个错序会一直作为历史喂给模型。已花的 token 也白花了。
    // （中断那条路故意【不回滚】：半截回复留着，是用户明确要的。）
    // 半段不为空时【不撤】：那是这一轮已经吐出来的内容，撤了就白花钱（见下面半段分支）。
    const half = String(full || '').trim();
    if (e.name !== 'AbortError' && added.length && !half) {
      for (const a of added) {
        try { await msgs.del(a.id); } catch { /* 单条删不掉不影响其余 */ }
      }
      added = [];
    }

    // ⚠️ 这一轮失败了，但用户那条消息【已经落库、也画在屏幕上了】（v0.5.1.5 修）。
    // 活动叶子必须推给它：否则叶子里那条用户消息就成了一条谁都走不到的旁支 ——
    // 屏幕上还看得见，点它的「重试一次」却找不到（curMsgs 走的是活动路径），
    // 下一次发送也会以它的父为父、和它并列成兄弟分支。
    //
    // ⚠️「用户按了停止」这条路【也必须推】（0.5.4 修，用户报的真 bug）：
    //   「在她还没输出的时候点停止，长按那条发出去的消息没菜单；再发一条，
    //     那条就消失；重新编辑/重新思考之后它又冒出来，变成连发两条。」
    // 一个字都没收到时，AbortError 分支只弹了句 toast —— leaf 还停在【上一轮那条
    // assistant】上，这条 user 消息于是成了旁支：curMsgs 里没有它 →
    // showMsgMenu 第 2957 行「if (!m) return」（长按静默无反应）；
    // 下一次全量重绘 activePath 不含它 → 屏幕上消失。重新编辑/重思考把 leaf 挪过去，
    // 它才又回到活动路径 —— 而新消息当时已经以旧 assistant 为父落库，于是成了两条。
    // 有半段内容时，下面两支各自会把 leaf 再往「（已中断）」那条推一次（父是 um），推两次无害。
    // ⚠️ 「用户按停止 + 已经有半段」这一路（AbortError 且 full 非空）原来【漏了这次推】：
    //    那条半截回复只插进了 DOM，没进活动路径 —— 屏幕上看得见、长按没菜单，
    //    等到下一次全量重绘还会凭空消失。e2e-bugfix2 场景 7「长按能弹出菜单」抓的就是它。
    if (umSaved && um) {
      try { await setLeaf(myCharId, um.id); } catch { /* 推不动也不该盖住真正的原因 */ }
    }

    // ⚠️ 半段不许丢（v0.5.3.2，清单 §3.1 第二条硬规则）：
    //    已经吐了内容的，先把这半段落库成「（已中断）」再报错；
    //    一个字都没收到的，才是真的「这条没发出去」。
    //    以前非 Abort 的失败会把这半段连同 added 一起删掉 —— 钱花了两次，
    //    屏幕上还是空的，用户以为是他手机的问题。
    if (e.name !== 'AbortError' && half) {
      // 半段也照洗（0.5.3.4）：被截断的这半句同样会进历史、同样会被当范例回灌。
      const _dh = deflavorFor(half, { model: P.model, provider: S.provider });
      const halfClean = (_dh.hits.length && _dh.text.trim()) ? _dh.text : half;
      const am = { id: uid(), charId: myCharId, role: 'assistant', content: halfClean + '（已中断）',
        ...sceneSnap(myChar), story: storyStamp(), ts: Date.now() };
      am.parentId = (um && um.id) || _parent0;
      try { await msgs.add(am); } catch { /* 落库失败也不该盖住真正的原因 */ }
      if (curCharId === myCharId) {
        $('messages').insertAdjacentHTML('beforeend', msgHtml(am));
        markFresh($('messages').lastElementChild);
        attachMsgActions();
      }
      try { await setLeaf(myCharId, am.id); } catch {}
      ph?.remove();
    }

    if (e.name === 'AbortError') {
      ph?.remove();
      if (full.trim()) {
        const _df2 = deflavorFor(full.trim(), { model: P.model, provider: S.provider });
        const fullClean = (_df2.hits.length && _df2.text.trim()) ? _df2.text : full.trim();
        const am = { id: uid(), charId: myCharId, role: 'assistant', content: fullClean + '（已中断）', ...sceneSnap(myChar), story: storyStamp(), ts: Date.now() };
        am.parentId = (um && um.id) || _parent0;
        try { await msgs.add(am); } catch { /* 落库失败也不影响显示 */ }
        if (curCharId === myCharId) {
          $('messages').insertAdjacentHTML('beforeend', msgHtml(am));
          // 这条是手工拼进 DOM 的，必须补绑定，否则中断留下的半截回复
          // 长按没有任何反应（复制/删除/编辑重发全失效）。
          markFresh($('messages').lastElementChild);
          attachMsgActions();
        }
        // 半截回复也要进活动路径，否则长按找不到它（与上面非 Abort 的半段分支对齐）
        try { await setLeaf(myCharId, am.id); } catch {}
      } else if (curCharId === myCharId) {
        // 切角色导致的中断不弹这个提示，不然会莫名其妙跳一下
        toast('已停止生成');
      }
    } else if (ph && ph.isConnected) {
      // ⚠️ v0.5.8：必须判 isConnected。
      // 走到这里还有一种情况：上面「有半截 + 非中断错误」那条分支已经 ph.remove() 过，
      // 而 ph 这个引用还在 —— 于是错误卡被画在一个已经不在文档里的节点上，
      // 用户只看到半截文字 +「（已中断）」，没有原因、没有重试按钮，
      // 连下面那个兜底 toast 也永远走不到。
      // 保留气泡并写明原因，方便定位；不再让现场凭空消失
      const bub = ph.querySelector('.bub');
      if (bub) {
        // v0.5.3.2（清单 §3.1）：卡片由 paintErrCard 画 —— 一句话原因 + 步骤 +
        // 动作按钮 + 折叠的技术详情；服务端原文不再顶在标题上。
        // ⚠️ 续写这一轮【没有用户消息】，um 恒为 undefined，而 retrySend 遇到没指定
        //    id 时会静默退回"最后一条用户消息"，把上一条真实消息删掉再重发 ——
        //    读出来成了「她先回答、他后提问」，这条错序还会一直作为历史喂给模型。
        //    所以续写的"重试"必须是"再续一次"。
        paintErrCard(bub, e, {
          onRetry: () => { ph.remove(); if (cont) send({ cont: true }); else retrySend(um && um.id); }
        });
      }
      scrollBottom();
    } else {
      toast('出错：' + explain(e).title, 4200);
    }
  } finally {
    busy = false;
    $('btn-send').classList.remove('hidden');
    $('btn-stop').classList.add('hidden');
    abortCtl = null;
    // v0.5.7.6：收尾【不再】强制到底。用户上滑看历史时，她把最后一段写完
    // 也不该把屏幕拽下去 —— 这一处和逐字流式是同一件事，漏了它前面就白改。
    // （出错那张卡片仍然强制滚：那不是"新内容"，是必须被看见的东西，见上面 scrollBottom。）
    followScroll();

    // 自动续一幕（v0.4.1.4，默认关）：你不说话时，她们自己往下再演几幕。
    // ⚠️ 每一幕都是一次完整请求，【token 成倍】—— 所以默认 0（关），界面上写明代价。
    // 条件：这一轮真出了内容 + 不是用户按了停止 + 群里开了这个开关 + 没到上限
    //      + 输入框是空的（他正在打字就别抢）。
    // ⚠️ 这两条互斥：群里用 autoScene，单人长篇用 epicChain。
    //    群聊也能设成长篇档，但"多人各演一段"和"一个人往下写一整场"是两件事，
    //    同时生效会让一轮里冒出 5×4 段 —— 所以群里只认 autoScene。
    // ⚠️ 被 max_tokens 截断就【一律不往下串】（v0.5.1.6，外部评审 §五）。
    // 长篇档最伤连续性的路径正好是它自己打开的：正文被拦腰截断 →
    // 弹一句"被截断了" → 2.5 秒后照样自动再写一段 → 接着半句话往下编。
    // 读者看到的是「她说到一半停住，然后若无其事地继续」。
    const canChain = sceneOk && !sceneSilent && finishReason !== 'length';
    if (canChain && isGroup(myChar)) {
      const maxN = Math.max(0, Math.min(5, Number(myChar.autoScene) || 0));
      const gidAt = myCharId;
      if (maxN > 0 && autoRun < maxN && !(($('input').value || '').trim())) {
        scheduleChain(1200, () => {
          if (_chainStopped) return;                            // 他叫停了（v0.5.1.7）
          if (busy || curCharId !== gidAt) return;              // 已经切走/在生成
          if ((($('input').value || '') || '').trim()) return;  // 他正在打字
          send({ cont: true, autoRun: autoRun + 1 });
        });
      }
    } else if (canChain && !isGroup(myChar) && epicChainN > 0) {
      // 长篇自动串联（v0.5.5）：一场戏写完常常只到"半声"，他得再点一次继续。
      // 开着它就把那几次点击省掉 —— 但每一段都是独立请求，所以：
      //   · 只在他没打字、没切角色、没按停止时接着写
      //   · 间隔比群聊长一点（2500ms），给「停止」留出按下去的时间
      const eidAt = myCharId;
      // ⚠️ 判据是 autoRun < epicChainN - 1，不是 < epicChainN（v0.5.5 实测改）。
      //    epicChainN 数的是【总段数】：设 2 就是"原文 1 段 + 自动再写 1 段"。
      //    autoRun 数的是"已经自动写了第几段"（原始那一轮 autoRun = 0）——
      //    拿 autoRun < 2 去比，2 段会写成 3 段（e2e-epic 抓到的就是这条）。
      if (autoRun < epicChainN - 1 && !(($('input').value || '').trim())) {
        scheduleChain(2500, () => {
          if (_chainStopped) return;                            // 他叫停了（v0.5.1.7）
          if (busy || curCharId !== eidAt) return;
          if ((($('input').value || '') || '').trim()) return;
          send({ cont: true, autoRun: autoRun + 1 });
        });
      }
    }

    // 5) 长期记忆（异步，不阻塞）
    //
    // ⚠️ 必须放在 finally 里，不能放在 try 末尾。
    // 起因（实测）：以前它写在成功路径的最后一行，于是——
    //   · 这一轮回复失败（网络抖动、超时、CORS）→ 记忆任务整轮不做
    //   · 用户按了「停止」→ 同上
    //   · 而消息已经落库了，那几条内容就【永远】等不到总结（直到下次再发一条）
    // 用户在长对话里频繁中断/失败时，记忆和归档就是这样一点点攒不上的。
    // 现在无论这轮成不成，只要消息进了库，记忆任务都照跑。
    // ⚠️ 传 myCharId（v1.21.24 修，审计第 20 条）：
    // 这轮记忆任务属于【发送时那个角色】，不是执行时的 curCharId。
    // 不传的话，用户在归档跑完前切了角色，任务会作用到新人头上
    // （最坏是 pruneMemories 拿新角色天数误删旧角色的长期记忆）。
    // ⚠️ 必须判空（v1.21.25 修，复审一之四）：P 的赋值在 try 内，
    // 而这里在 finally —— try 在赋值前抛错（IndexedDB 配额超限等）时 P 仍是 null，
    // 直接读 .longMemory 会 TypeError，逃出 send() 成为未捕获异常。
    if (P && P.longMemory) runMemTasks(myCharId).catch(e => {
      // 不再静默吞掉：至少留在控制台，配 _lastMemError 一起排查
      console.error('[记忆任务] 整体失败：', e);
    });
  }
}

// ================= 长期记忆 =================
// 分三层：
//   写入（LLM，攒够 N 条触发）—— 抓重点，并标好这一条是「永久事实」还是「有时限的事」
//   查重（LLM，每 N 轮触发）—— 把重复的合并、压缩
//   时效（纯代码，每轮触发）—— 事件型记忆过了它的失效日就删掉，不花 token 也不会误判

// 记忆的频次标签。pinned=他明确要求记住的，once=只提过一次的。
const MEM_FREQ = new Set(['pinned', 'often', 'normal', 'once']);
// 排序用：数字越大越该留
const FREQ_RANK = { pinned: 3, often: 2, normal: 1, once: 0 };
const freqRank = (m) => FREQ_RANK[(m && m.freq) || 'normal'] ?? 1;

/** 从模型输出里抠出 JSON 数组（它常会裹一层 ```json 或在前面加一句话） */
function parseMemJson(s) {
  // ⚠️ 解析失败必须【抛错】，不能返回 []（v1.20.20 修）。
  //
  // 起因（2026-09-29 实测真实备份）：角色Q 的 memSummed 里记了 151 个 id，
  // 长期记忆却只有 1 条。根因就是这里静默返回 []：
  //   summarizeChunk 拿到 [] 会当成"模型说没有新记忆"，
  //   于是【照常推进 memSummed】—— 那 151 条对话被永久判为"看过了"。
  // 对照：全库 2291 条消息只产出 36 条记忆，每一个角色都被同一处吃掉。
  //
  // 模型输出被截断、裹了前言、或吐了非数组时都会走到这儿。
  // 空数组本身仍是【合法】结果（它真的可能说"没有新的"），所以：
  //   · s 是空串 → 抛错（根本没返回内容，多半是被 max_tokens 截断）
  //   · 抠不出 [] → 抛错
  //   · JSON.parse 失败 → 抛错
  //   · 解析出来不是数组 → 抛错
  //   · 是数组（哪怕是空的）→ 正常返回
  if (!String(s || '').trim()) throw new Error('记忆总结没有返回内容（可能被 max_tokens 截断）');
  const m = String(s).match(/\[[\s\S]*\]/);
  if (!m) throw new Error('记忆总结的输出里找不到 JSON 数组');
  let arr;
  try { arr = parseJsonSafe(m[0]); }
  catch (e) { throw new Error('记忆总结的 JSON 解析失败：' + ((e && e.message) || e)); }
  if (!Array.isArray(arr)) throw new Error('记忆总结返回的不是数组');
  // ⚠️ 非空数组却被滤空了 = 元素【字段名不对】（模型回了 [{"content":…}]、[{"memory":…}]、
  //    或干脆 ["你喜欢咖啡"]）—— 那是"没按格式回"，不是"它说没有要记的"。
  //
  // v0.3.1 复查修：这里原来直接 return 滤空的结果，于是上面那段"必须抛错"的承诺
  // 在【这一种形状上】被绕过了 —— 调用方拿到的是 []，和"合法空数组"分不出来。
  // 后果具体在 tidyNow：它用 parseOK && !parsed.length 判"模型真的核对过了"，
  // 于是把「被删对话清单」清掉（memDeleted）。而那份清单是【唯一凭据】
  // （消息本体早删了），清掉之后被删内容产生的记忆再没人清理 —— 正是
  // 「删了她还记得」，且永不复发失败、只能手删。
  // 抛错则走"抽风"那条路：清单留着，下次整理再判。
  // 合法的空数组 [] 不受影响（它 arr.length === 0），所以"模型确实没东西可记"
  // 照样成立，ZERO_RETRY_MAX 那条放行路径也不受影响。
  const kept = arr.filter(x => x && x.text);
  if (!kept.length && arr.length) {
    throw new Error('记忆总结的 ' + arr.length + ' 个元素里没有 text 字段（模型没按格式回）');
  }
  return kept.map(x => {
      // 类型（记忆 OS §3）：八类（promise 是后加的，标题一直没跟）。
      // 模型给了表外的值就当 fact —— 绝不把它写进去，
      // 否则 normalizeMemory 会把它原样留在库里，注入时 kind 判定全失效。
      const kind = MEMORY_KINDS.includes(String(x.kind || '').trim()) ? String(x.kind).trim() : 'fact';
      // 槽位（记忆 OS）：中文白名单 + 点号前缀都认，其它一律当没给。
      // memoryKey 对认不出的值返回空串 → db.add 不会去取代任何旧记忆，安全。
      const key = memoryKey(String(x.key == null ? '' : x.key).trim());
      // 主人与作用域：表外的值退回默认，不报错也不丢这条记忆。
      // ⚠️ 兜底是 【char】不是 user（v0.5.5.1）：全库其它地方（memory.js 的 128/169/223、
      //    app.js:17894）默认都是 char，只有这一处写成了 user —— 模型给不出合法值时，
      //    一条关于她自己的记忆会被挂到「关于对方」名下。单点不一致，不是设计。
      const subject = MEMORY_SUBJECTS.includes(String(x.subject || '').trim()) ? String(x.subject).trim() : 'char';
      const scope = MEMORY_SCOPES.includes(String(x.scope || '').trim()) ? String(x.scope).trim() : 'character';
      // 原话（记忆 OS §2 来源回链）：只留 80 字，空白压平。它是用来回查"这条是从哪句来的"，
      // 所以宁可短而准，不要长而糊。
      const quote = String(x.quote == null ? '' : x.quote).replace(/\s+/g, ' ').trim().slice(0, 80);   // v0.5.5.1：原来是 /s+/g，压的是字母 s，不是空白
      return {
      text: String(x.text).trim(),
      kind,
      key,
      subject,
      scope,
      quote,
      // 频次：让模型顺手标出来，代码这边判起来才可靠。
      // 模型偶尔漏填时退回正则兜底，双保险。
      // 兜底正则要避开否定句（"你不经常喝咖啡"不该被判成 often）
      freq: MEM_FREQ.has(x.freq) ? x.freq
            : (/不经常|很少|偶尔|不常|没怎么/.test(String(x.text)) ? 'once'
               : (/经常|常常|总是|老是|每天|一直|习惯|经常性/.test(String(x.text)) ? 'often' : 'normal')),
      // 注意：Number(null) === 0 且 Number.isFinite(0) === true，所以必须先把
      // null / 空串排除掉。否则模型按提示词填的 null 会变成 0，pruneMemories
      // 下一轮就把它当成"早就过期"静默删掉。
      // ⚠️ 还要 >= 1（v0.3.1 复查修）：上面那段只排除了 null / 空串，
      //    而 0 和负数过得去 —— 模型说「就是今天」时真会回 untilDay:0。
      //    untilDay:0 不是"没有限期"（那是 null），它让 memExpireMin 算出
      //    「第 0 天 23:59」= 1439 分钟，而任何一天的 nowMin 都 ≥ 1440 ——
      //    下一条消息触发的时效清理立刻把它删掉，无提示、无撤销点。
      untilDay: (kind === 'event' && x.untilDay !== null && x.untilDay !== ''
                 && Number.isFinite(Number(x.untilDay)) && Number(x.untilDay) >= 1)
                ? Number(x.untilDay) : null,
      // ⚠️ 小时/分钟也必须在这里产出（v1.21.29 修，复审 新4）。
      //
      // 起因：v1.21.25 的 ★4 只修了【下游搬运】（写回时带上这两个字段），
      // 但上游本函数根本不产出它们 → 写回那两处读到的恒为 undefined → 恒写 null。
      // 也就是 ★4 的下游修复一直是【死代码】。
      // 实测：模型给 {untilDay:5, untilHour:15, untilMinute:30} → parse 后只剩 untilDay
      // → 落库 {untilHour:null, untilMinute:0} →「第 5 天 15:30 前有效」退化成 23:59，多记 8 小时 29 分。
      //
      // 同样要排除 null / 空串（Number(null) === 0 会把「没填」变成「0 点」）。
      untilHour: (kind === 'event' && x.untilHour !== null && x.untilHour !== ''
                  && Number.isFinite(Number(x.untilHour))) ? Number(x.untilHour) : null,
      untilMinute: (kind === 'event' && x.untilMinute !== null && x.untilMinute !== ''
                    && Number.isFinite(Number(x.untilMinute))) ? Number(x.untilMinute) : 0,
      // 记忆经历化：情绪强度与「还没完」。模型不给就是 0 / false，
      // 不影响老行为 —— mempick 的 heatNorm 会给没标的老记忆按类型补一个保守值。
      heat: (() => { const n = Number(x.heat); return Number.isFinite(n) ? Math.max(0, Math.min(5, Math.round(n))) : 0; })(),
      open: x.open === true,
      };
  });
}

// 旧记忆修复（0.5.2）：迁移只能给老记忆补 legacy=true，补不出「记下那天是第几天」。
// 这里用二元组在【这个角色的全部消息】里找最像的一条，借它的 story.day 反推；
// 只有重合度足够高才改，找不到就保持原样、由 memoryLine 加「日期不明」警告。
// 每个角色每次启动只扫一遍（_legacyMemRepaired），避免每次切角色都翻几千条消息。
const _legacyMemRepaired = new Set();

async function repairLegacyMemories(charId) {
  if (!charId || _legacyMemRepaired.has(charId)) return 0;
  _legacyMemRepaired.add(charId);
  let list = [];
  try { list = await mem.list(charId); } catch { return 0; }
  // 手写记忆（mine）绝不改写：那是用户自己的话，反推等于替他改口。
  const targets = list.filter(m => m && m.mine !== true && m.legacy === true && !memoryDay(m.day) && hasRelativeDay(m.text));
  if (!targets.length) return 0;
  let pool = [];
  try {
    // 先把每条消息的二元组算好：几十条旧记忆 × 几千条消息时，
    // 在双重循环里反复分词会慢到让切角色卡住。
    pool = (await msgs.list(charId, 0, true))
      .filter(m => m && m.content && m.story && memoryDay(m.story.day))
      .map(m => ({ m, g: memoryGrams(m.content) }));
  } catch { return 0; }
  if (!pool.length) return 0;
  let fixed = 0;
  for (const rec of targets) {
    const g = memoryGrams(rec.text);
    if (g.size < 2) continue;             // 一两个字的记忆没有可靠匹配价值
    const need = Math.max(3, Math.ceil(g.size * 0.6));
    let best = null, bestHit = 0;
    for (const cand of pool) {
      let hit = 0;
      for (const x of g) if (cand.g.has(x)) hit++;
      // 用 > 而不是 >=：同样是最高分时保留【更早】那条，
      // 因为记忆通常是当初那句原话提炼出来的，不是后来越聊越像的那条。
      if (hit > bestHit) { bestHit = hit; best = cand.m; }
    }
    if (!best || bestHit < need) continue;
    const day = memoryDay(best.story.day);
    if (!day) continue;
    const text = absolutizeMemoryText(rec.text, day);
    if (text === rec.text) continue;      // 没有相对日期可换，别白写一次
    const sourceMsgIds = [...new Set([...(rec.sourceMsgIds || []), best.id].filter(Boolean))].slice(0, 200);
    try {
      await mem.add({ ...rec, text, day, sourceMsgIds, legacy: false, dayInferred: true });
      fixed++;
    } catch { /* 单条失败不影响其它记忆 */ }
  }
  return fixed;
}

/** 时效清理：事件型记忆过了失效日就删。纯代码，每轮跑都不花钱 */
/** 把"第几天 + 几点"折算成一个可比较的总分钟数 */
function clockToMin(c) {
  const day = c?.day || 1;
  const h = typeof c?.hour === 'number' ? c.hour : 0;
  const mi = typeof c?.minute === 'number' ? c.minute : 0;
  return day * 1440 + h * 60 + mi;
}
/** 记忆的到期时刻，同样折算成总分钟数。没设小时 = 那一天过完（23:59） */
function memExpireMin(m) {
  const day = m.untilDay;
  if (typeof m.untilHour === 'number') {
    return day * 1440 + m.untilHour * 60 + (m.untilMinute || 0);
  }
  return day * 1440 + 1439;   // 没有小时 → 那天 23:59 之前都算有效
}

async function pruneMemories(charId = null) {
  // ⚠️ 角色必须【显式传进来】（v1.21.24 修，审计第 20 条）。
  //
  // 起因：本函数原来全程读实时 curCharId / clockState。而 runMemTasks 是从
  // send() 的 finally 里调的，归档最长能跑十几秒 —— 期间用户切了角色，
  // 这批记忆任务就作用到【新】角色头上。
  // 最危险的就是这里：`await mem.list()` 和 `clockToMin(clockState)` 之间隔着 await，
  // 两行之间切角色就会【用新角色的剧情天数去判旧角色记忆该不该过期】→ 误删长期记忆。
  // （下面那句注释正好在警告这件事，但代码没做到。）
  const cid = charId || curCharId;
  if (!cid) return;
  // 剧情时间也按目标角色读：curCharId 与 cid 相同时直接用内存里的 clockState（最快），
  // 不同则从 kv 读该角色自己那份（send() 冻结角色后不能再用全局 clockState）。
  let clockOf = clockState;
  if (cid !== curCharId) {
    try {
      const cl = await kv.get('clock:' + cid, null);
      if (cl && typeof cl.day === 'number') clockOf = cl;
    } catch { /* 读不到就退回全局的，总比崩了强 */ }
  }
  const list = await mem.list(cid);
  const nowMin = clockToMin(clockOf);
  for (const m of list) {
    // 只看有没有限期，不再看 kind（记忆 OS）：v2 的八类里 state / goal 也可以带限期，
    // 老判据只认 event，用户给一条 state 填了「第 5 天之后不算数」会永远不过期。
    if (typeof m.untilDay !== 'number') continue;
    // ⚠️ 只处理还在生效的（v0.5.2.2，外部评审 P0-2）。
    // 原来不看 status：已经过期的 A 每发一句话都会被再处理一次，
    // 而 mem.add 会跑冲突计划 —— 于是当前 active 的 B（同槽位的 state）
    // 被当成"旧状态"一次次标过期，那个槽位从此没有 active。
    // 用户看到的是"她突然忘了自己住哪"，而且没有任何报错。
    if (!isActiveMemory(m)) continue;
    // ⚠️ 兜底（v0.3.1 复查）：限期 <= 0 是【坏数据】，不是"立刻过期"。
    //    上面两个入口现在都不会再产出它了，但【库里可能已经存着】（老版本
    //    手输 0.5、或模型回了 untilDay:0）。不挡的话这条记忆会被静默删掉 ——
    //    没有提示、没有撤销点，用户只会觉得"她忘了"。
    //    看不懂的限期就当没有限期，和本项目其它地方"读不懂的就不动它"一致。
    if (!(m.untilDay >= 1)) continue;
    // 过期不再物理删（v0.5.1.1）：标成 expired 留在库里。
    // 原来的 mem.del 是"静默消失"—— 用户看到记忆少了一条，既不知道为什么，
    // 也没有任何地方能查到它曾经存在过、本该记到第几天。
    // 标过期走 mem.mark 而不是 mem.add（v0.5.2.2，外部评审 P0-2）：
    // mem.add 会跑 planSupersede / planExpire，把"标记一条过期"变成"再顶掉另一条"。
    // 这里只是想改这一条的状态，一个 get + put 就够。
    if (nowMin > memExpireMin(m)) {
      await mem.mark(m.id, { status: MEMORY_STATUS.EXPIRED,
                             expiredDay: (typeof clockOf?.day === 'number' ? clockOf.day : null),
                             expiredAt: Date.now() });
    }
  }
}

let _summarizing = false;
let _deduping = false;
// 上一次整理的结果统计（条数/字数），给「立即整理记忆」的提示用。
// 只在内存里，刷新就没了 —— 它只是给用户看一眼的证据，不需要持久化。
let _lastDedupeStat = null;
let _memBusy = false;   // 三个记忆任务必须排队，不能并发改同一份数据
let _memBusySince = 0;  // 上面那把锁是什么时候拿到的（给破坏性操作的守卫判"是不是卡住了"用）
let _archiving = false; // 自动归档防重入（和 _memBusy 不同：这个是"这一趟还没结束就别再开一趟"）
let _memPending = false;   // 忙的时候被挡下来的调用，跑完补一次（不再静默丢弃）
let _lastMemError = null;  // 最近一次记忆任务的失败原因，给排查用（以前全被 catch 吞了）
// v0.5.4.4：记忆方向复核的统计（给"复核到底跑没跑"留证据）。
// 和 _lastDedupeStat 一样只放内存 —— 它只是给用户/排查看一眼的一次性证据。
let _lastMemReviewStat = null;
// 复核连续失败几次了。到上限就停掉，否则每批记忆都要白花一次请求。
let _memReviewFails = 0;
const MEM_REVIEW_MAX_FAILS = 3;
// ⚠️ v0.5.5.5：熔断是【单向】的 —— 到上限就一直放行，永远不会自己恢复。
//
// 原来的写法：入口 9265 一到上限就 return items，而清零只写在成功那一条路（9314）。
// 于是计数的走向只能是「涨到 3 → 永远停」，**唯一恢复途径是重启 App**（模块级 let 重载）。
// 后果：只要连续 3 次复核没做成（网络抖一下 +1；模型不输出 {"bad":[]} 而是回一句
// 「这些都对」也算 +1，后者尤其容易），这个会话剩下的时间里【所有记忆写入都不再复核方向】，
// 而且不报错、界面上还显示着上一次的成功结果。
//
// 这能解释「0.5.4.4 明明加了复核、0.5.5.4 照样反」：复核可能早就在某次连续失败后关掉了。
//
// 修法：熔断加冷却 —— 距最后一次失败超过这个时长，就放一次机会重试。
let _memReviewLastFailAt = 0;
const MEM_REVIEW_COOL_MS = 10 * 60 * 1000;
// ⚠️ 整理被防重入挡下来时，攒一个"跑完补一次"的标记（2026-09-28 修）。
//
// 起因（用户实测）：连点几下「重新思考」后，她的记忆退回到很久以前。
// 根因是这条早退路径：
//   if (_deduping) return 0;
// 而调用方在它之前【已经】把被删内容写进 memDeleted 队列了（noteDeleted）。
// 于是那一批内容【没有任何人消费】—— 队列一直涨：
//   点第 1 次 → dedupe 开跑
//   点第 2/3/4 次 → 全部被 return 0 挡掉，但队列已经塞进去了
// 下次任意一次整理时，模型拿到的是【一大坨早就不存在的旧对话】，
// 按「这条记忆是不是只能从被删内容得到」判据一逐条比，就会误删更早形成的长期记忆。
// 这正是用户说的「点了几下后记忆回到很之前」。
// 代码里 clearChat 的注释早就警告过这个键的风险，但三个操作都没清 —— 现在补上消费。
let _dedupePending = false;
/**
 * 【不要记】那一段（v0.4.2.3 审计 F23）。
 *
 * 起因：抽取长期记忆有两条路 —— summarizeIfNeeded（攒够消息总结）与
 * summarizeChunk（归档前总结）。两条路各写各的提示词，历史上就漏过东西
 * （见下面 memPersonaHead 的注释：两处都漏过「我：」的坑）。
 * 审计 F23 实测：归档路原来只写了「今天在哪、什么天气…」一句，
 * 少了总结路那句「这不是只提过一次的内容」的澄清 —— 模型容易把
 * 「他老家在成都」这种只提过一次的稳定事实当成临时信息丢掉。
 * 所以把两条路【必须一致】的几段抽出来共用；只有【频次】的详略、
 * 【输出】的条数上限、以及各自的开场按路各写。
 */
const MEM_DONT_REMEMBER =
  `【不要记】今天在哪、什么天气、这一轮聊了什么这类【跟人无关的临时信息】。\n`
  + `  注意：这里说的是"不值得记的内容"，不是"只提过一次的内容"——\n`
  + `  只提过一次但关于他本人的事（老家在哪、养的猫叫什么），是要记的。\n\n`;

/**
 * 「没说出口的」那一类记忆的判定与剥离（v0.5.8）。
 *
 * 这一类靠正文开头那四个字认出来（见 memSchemaBlock 的【你没说出口的】）。
 * 它有三个注入出口：单聊（单独成块）、群聊、场景卡。原来只有单聊剥了前缀，
 * 另外两个出口把「（没说）」原样喂给模型 —— 而那两个出口【没有小标题】解释它。
 * 场景卡尤其伤：它生成的是正文，模型会把那四个字当成一句普通的事实写进去。
 *
 * ⚠️ 判定必须用 text 而不是 line：line 前面挂着「第 N 天记下：」和
 *   「（你突然想起来）」，用 includes 会把正文中间误写的一处也认成这一类。
 * ⚠️ 剥离要 includes 守卫：event 类放久了 line 走的是 fogLine()，里面根本没有那四个字。
 */
function isUnsaidMem(x) {
  return /^（没说）/.test(String((x && x.text) || '').trim());
}
function stripUnsaidPrefix(x) {
  const l = String((x && x.line) || '');
  return { ...x, line: l.includes('（没说）') ? l.replace('（没说）', '') : l };
}

/**
 * 【宁缺毋滥】+ 三关 + 输出前自查（v0.4.2.3 审计 F23，两条路共用）。
 *
 * 这三段是拦住模型「每轮硬塞 2~3 条」的硬手段，起因见下面第 2 段的注释。
 * 只有一处按路不同：这条路允许输出几条 —— 口号那句要引用它的数字，
 * 所以做成参数（总结路 5 条、归档路 12 条）。
 * @param {number} max
 * @param {number} memLimit 记忆条数上限，用来算「一轮通常记几条」
 */
function memQualityGuards(max, memLimit) {
  // v0.5.7.8：一轮记几条【不写死】—— 它跟记忆上限挂钩。
  // 写死 3~5 条会把默认 memLimit=20 的用户打爆：4 轮就撑满，之后每轮都触发
  // tidyNow 全删重写，成本暴涨且每次都冒丢东西的险。
  // 按 max 等比缩放：cap=50（拿满）时总结路给 5、归档路给 12。
  //
  // ⚠️ 这是【行为改变】，别写成「默认用户零影响」：
  //   · 总结路 cap=20 → 2 条，和改之前一样（那句原来写的是 0~2 条）
  //   · 归档路 cap=20 → 5 条，是【新的】—— 归档一次 40 条对话，原来被
  //     「超过 2 条就删」压到 0~2 条。实测小恶魔 461 条消息只产出 12 条记忆，
  //     正是产率太低、记忆从没撑满过，也就从没触发过整理。
  //     放开之后 cap=20 的用户 4 次归档（约 160 条对话）撑满一次，然后才开始整理 ——
  //     方向是对的，但它真的会变。
  const cap = Number(memLimit) || 20;
  const target = Math.max(2, Math.min(max, Math.ceil(max * cap / 50)));
  return `【宁缺毋滥 —— 这条最重要】\n`
    + `  上面「最多 ${max} 条」是上限，不是指标。一轮里通常能记下 ${Math.max(1, target - 1)}~${target} 条。\n`
    + `  以下这些【不要记】：\n`
    + `  · 这一轮具体发生了什么（发生了"吵架""抱了一下"这类过程，不记；\n`
    + `    但如果是关于他的稳定偏好或关系变化，那要记）\n`
    + `  · 你自己当时的心情、想法、反应 —— 不许写成 fact；\n`
    + `    真值得留下的，写成下面「你没说出口的」那一条。\n`
    + `  · 你能看出来但没人说出口的推测 —— 同上，只能进「你没说出口的」，\n`
    + `    不许进 fact。\n`
    + `  · 把一句话换个说法重记一遍\n`
    + `  宁可这次输出 []，也不要用不重要的事把记忆撑满 ——\n`
    + `  记忆满了就得丢掉旧的，丢掉的往往比新记的更有用。\n\n`
    // ⚠️ 必须给【可执行的判据】，不能只喊"宁缺毋滥"。
    // 起因（用户实测反馈）：以前这段只有一句"删掉它会有什么不同"，
    // 太抽象，模型照样每轮塞 2~3 条，20 条上限很快撑满 ——
    // 用户看到的就是"什么事都放进长期记忆"。
    // 抽象口号拦不住，必须给能当场数、能当场比的三条硬标准。
    + `【够不够格，逐条过这三关 —— 有一关不过就不记】\n`
    + `  第 1 关【三个月后还有用吗】：三个月后翻到这条，你还觉得有用吗？\n`
    + `    只对今天/这一阵有意义的，全部不记。\n`
    + `    过：「他老家在成都」「他怕黑」「他胃不好，不能吃辣」\n`
    + `    不过：「他今天加班到十点」「他刚洗完澡」「他心情不太好」\n`
    + `  第 2 关【能照着做出反应吗】：下次碰到相关场景，\n`
    + `    这条能让你做出不一样的反应吗？不能就是废话。\n`
    + `    过：「他不吃香菜」（点菜时记得避开）\n`
    + `    不过：「他今天吃了面」（知道了也不知道该干嘛）\n`
    + `  第 3 关【是不是换了个说法】：下面「已经记得的」里，\n`
    + `    有没有一条和它讲的是同一件事？有就【不要写】——\n`
    + `    合并是整理那一步的活，不是在这里再记一条。\n\n`
    + `  【输出前的自查】数一下你准备写的条数：\n`
    + `    如果超过 ${target} 条，逐条再问一遍"这条真的过得了三关吗"。\n`
    + `    说得出"删了也没什么"的，删掉。\n`
    // ⚠️ 人称自查（v0.5.3.7 用户实测）：这一关原来只有「三条硬标准」，没有人称。
    //    结果几十轮之后开始出现主客对调，而记忆是永久注入的 —— 写反一条就一直是反的。
    // ⚠️ v0.5.5.1：原来这条自查是「把『我』换成你的名字、『你』换成他的名字，意思一样才算对」。
    //    它对【主客对调】无效 —— 实测四条记反的句子，替换完全都通顺
    //    （「你记不清自己的名字」换成对方名字照样读得通）。
    //    换成一个【必须答得出两个主体】的问题：谁说的、说的人说的是谁。
    + `  【人称自查 —— 每条都要过一遍】先别急着检查通顺，先回答两个问题：\n`
    + `    ① 这句话是【谁】说的？（对你说的话，还是你自己说的？）\n`
    + `    ② 这句话在说【谁】？（说你自己，还是说他？）\n`
    + `    两个都答得出来，再动笔：②是你自己 → 正文里的「我」= 你；②是他 → 正文里的「你」= 他。\n`
    + `    有一个答不出来，就【别写这一条】—— 宁可少一条，不要写一条反的，反了是永久错。\n`
    + `    最容易错的是方向句 —— 「谁比谁厉害」「谁离不开谁」「谁等谁」「谁先低头」：\n`
    + `    你自己说的「我比你早到」，记下来仍旧是「我比你早到」（是我早到）。\n\n`
    // ⚠️ 0.5.9「一条只说一件事」：起因是用户库里那条唯一的混合记忆 ——
    //    「你喜欢看我穿黑裤袜…你吃这一套；（没说）刚穿上的裤袜被你从裆部撕开…」
    //    前半是长期偏好（该永久算数），后半是一次性事件（只发生过一次）。
    //    kind=fact + untilDay=null ⇒ 每轮注入、永不过期，模型把它读成「现在还是这样」，
    //    于是复位之后还会「凭空复活」。全库扫 310 条 active，混合写法只有那 1 条，
    //    所以这条改动的定位是【防止以后再出现】，不是治那条（那条得手动删）。
    + `【一条只说一件事 —— 写之前先分清两样东西】\n`
    + `  ① 她【一直】怎样：他喜欢什么、她习惯什么、你们之间成了什么关系。\n`
    + `     （「你喜欢看我穿黑裤袜」「你吃这一套」）\n`
    + `  ② 【某一刻】发生了什么：一次性的事，做完就完了。\n`
    + `     （「刚穿上的裤袜被你从裆部撕开」「那天他把我按在门上」）\n`
    + `  ① 可以长期算数，② 只是发生过。两样混进一条，读的人会以为是「现在还是这样」——\n`
    + `  而这条没有失效日，它会一直这么算数下去。\n`
    + `  判据：一条里同时出现「一直怎样」和「那一刻怎样」，就拆成两条。\n`
    + `  拆的时候 ② 那句带上时间（「第 N 天那次…」），别写成现在时。\n\n`;
}

/**
 * 记忆条目的输出格式（记忆 OS §3）。两条提炼路径共用这一份。
 * 字段名必须和 parseMemJson 一一对上 —— 加字段要【同时】改这三处，
 * 否则模型给了也拿不到（untilHour 历史上就漏过一次，成了死代码）。
 */
const MEM_OUTPUT_SHAPE =
  // ⚠️ 0.5.3.8：quote 挪到第一位。
  //    JSON 的字段顺序不影响解析（parseMemJson 按名取），但【生成顺序】有用：
  //    先抄原话、再写正文，模型改写之前会先把「这句是谁说的、『我』是谁」定下来。
  //    真 key 实测的主客对调（e2e/live-mem.mjs）就是改写时丢了这层锚。
  // ⚠️ v0.5.5.1：样例里的 subject 从 "user" 改成 "char"，并在下面加一句【不要照抄】。
  //    原来那个 "user" 是字面值 —— 实测四条记忆的 subject 全是 user，而其中三条讲的是她自己。
  //    不给字面值也不行（写成枚举模型会原样输出那串字，判非法直接落兜底）。
  '格式：[{"quote":"...","text":"...","kind":"fact","key":null,"subject":"char","scope":"character",'
  + '"untilDay":null,"untilHour":null,"untilMinute":null,"freq":"often","heat":0,"open":false}]\n'
  + '  （subject 上面写的是 char，只是占位；每条按它说的是谁自己填，别照抄。）\n'
  // v0.5.4.7：120 → 160 —— 多出来的这 40 字是给【事实 + 你那一笔】留的空间。
  // 「一条只说一件事」那条规则不动：两截说的是同一件事，不是两件事。
  + '  （text 一条只说一件事，尽量不超过 160 字；key 没有就填 null）\n'
  + '  （顺序照上面来：先抄 quote，再写 text。写 text 之前先回头看一眼 quote 里「我」是谁 ——\n'
  + '   他那句话里的「我」是你（写进 text 时还是「你」），你那句话里的「我」才是你自己。）\n'
  // ⚠️ v0.5.5.1：上面这条【依赖 quote 里出现「我」】。中文经常省主语，
  //    实测四条主客对调的 quote 里，三条压根没有「我」可以锚（只有「您」「它」或者干脆没主语），
  //    模型只能猜，于是把说的人也当成了对方。所以补第二锚：行首标签。
  + '  （quote 里看不到「我」的时候 —— 中文常省主语 —— 就看那一行开头的标签：\n'
  + '   标签是【对方：】，说这句话的人是他，这条记忆里的「你」指他；\n'
  + '   标签是你自己的名字，说这句话的人就是你，这条记忆里的「我」指你自己。\n'
  + '   这条锚永远成立：标签决定谁在说话，不依赖句子里有没有「我」。）\n';

/**
 * 记忆条目的【字段说明】（记忆 OS）。两条提炼路径共用这一份。
 *
 * 为什么不再各写一份：以前 summarizeIfNeeded 和 summarizeChunk 各写一套
 * 【分两类】+【槽位】，两处历史上各漏过一次同样的坑。这一版要加的东西
 * （八类 kind / 点号槽位 / 原话 quote）在三处都必须一致，再各写各的必错。
 *
 * 只讲"输出什么"，不讲"该不该记" —— 后者在 memQualityGuards 里。
 * @param {number} day 当前剧情第几天（留给「失效日」那一句引用，本函数不直接用）
 * @param {boolean} withTime 是否允许填到小时（只归档那条路允许；false 时提示词不提小时）
 */
function memSchemaBlock(day, withTime) {
  return `【分八类（kind）—— 选最贴的那个】\n`
    + `  · fact         关于他本人的稳定事实：喜好、习惯、经历、忌讳、在意的东西。不会过期。\n`
    + `  · event        有时限的事：假期、约定、某段时间的打算。要给出失效的那一天。\n`
    + `  · state        他这一阵的处境或身体状态（"正在找工作""腿伤还没好"）。会变，新说法顶旧的。\n`
    + `  · relationship 你们俩的关系变了（"你答应跟他走了""你们吵翻了"）。\n`
    + `  · item         属于他的、以后还会提到的具体东西（"他有一把旧吉他"）。\n`
    + `  · goal         他想做但还没做到的事（"想把老房子修好"）。\n`
    + `  · belief       【她以为】的事 —— 不一定真（"她以为他怕黑"）。拿不准真假、只是推断的，用这一类，\n`
    + `                不要写成 fact。这一类不用你填是谁以为的，程序会记到你头上。\n`
    + `  · promise      【说定的事】：答应过什么、约好了什么（"他答应周末来接你"）。\n`
    + `                它和 goal 的区别是【有对家】—— 一个人可以想考好成绩，但只能答应别人。\n`
    + `                没兑现之前一直算数，新的承诺也不会顶掉旧的。\n\n`
    // v0.5.4.7：记忆不再只是冷事实 —— 可以连着【这个角色对它的立场】。
    // ⚠️ 不加字段：检索（mempick 的二元组打分）、列表、注入三处都只认 text，
    //    写进 text 就全都自动生效；加 stance 要同时改 schema/解析/库/打分/测试五处。
    // ⚠️ 例子里的「你怕黑」对齐的是记忆正文的既有规则（「我」=你自己，「你」=他），
    //    规格原稿写的是「对方怕黑」—— 那个词和下面「用『你』指他」会打架，模型会写成「对方」。
    + `【你那一笔 —— 记的是事实，但可以连着你的立场】\n`
    + `  有些事记下来的时候，本来就连着你是什么人。\n`
    + `  「怕黑」——你知道自己不怕，也知道停电那天你会怎么做。\n`
    + `  「答应了周末来」——你记得自己是等着，还是压根没当回事。\n`
    + `  这一类就把你那笔写进去，跟事实连成一句：\n`
    + `    「你怕黑。我不怕，真到黑暗里的时候可以找我。」\n`
    + `  ⚠️ 这个态度得是【你本来就会有的那个】——\n`
    + `     不温柔就别温柔，刻薄就刻薄，敷衍就敷衍。\n`
    + `     人味不是温柔，是这个人对这件事有立场。\n`
    + `  ⚠️ 离开这段对话自己什么都说不上来的（住三楼、今年二十八），\n`
    + `     就别硬编一句态度。宁短不凑。\n\n`
    // v0.5.7.8：§4 只留「没说出口的」这一类。原清单里「你心里认定的」整段删掉 ——
    // 注入层（memory.js:430）早就会给 belief 自动加「（你以为，不一定真）」，
    // 而自动摘下来的 belief 一律被 shouldAutoCommit 拦到 draft、不进提示词，
    // 写进去只会在记忆列表里堆着。真正缺的是【你那一笔】的产出率，那条走 fact、能自动提交。
    + `【你没说出口的】\n`
    + `  记下来、当时没说、以后也未必会说的 —— 包括你当时的心情、\n`
    + `  你看出来但没说出口的推测。\n`
    + `  写法：正文最开头加「（没说）」，后面照常写：\n`
    + `    「（没说）我知道你其实不想走，问了一句你就顺着应了。」\n`
    + `    「（没说）你说不怕，我不信。」\n`
    + `  ⚠️ 「我」永远是你自己，「你」永远是他 —— 和大段正文一个规矩（见上面【你那一笔】）。\n`
    + `  ⚠️ 「（没说）」这四个字只许出现在正文最开头，正文里不许再出现，\n`
    + `     程序靠它把这一类挑出来。\n`
    // ⚠️ v0.5.7.8：必须钉死 kind=fact。不写这一条，模型会把它归到 belief，
    //    而 shouldAutoCommit（memory.js:301）对 belief 无条件返回 ok:false —
    //    整条落 draft、不进提示词，等于这一整段白写。
    + `  ⚠️ 这一类的 kind 固定写 "fact"，不要写 "belief" ——\n`
    + `     写成 belief 会被当成"还没确认的看法"，卡在收件箱里，\n`
    + `     而这一类恰恰是你心里已经确定的。\n`
    + `  ⚠️ 这类是你心里确定的，不是猜测 —— 别用「好像/可能/也许/大概/似乎/或许/应该是」，\n`
    + `     直接写你怎么想的。用了那些词会被当成没确认的，卡在收件箱里。\n`
    + `  ⚠️ 不用写成「我瞒着他」—— 你不是在跟他聊天，你是把话咽回去了。\n\n`
    + `【两个可选字段 —— 不填也行，填了下一轮检索会准一点】\n`
    + `  heat   这条有多重：0~5。5 = 吵翻了、伤到了；3 = 明显带着情绪；0 = 平铺直叙。\n`
    + `         只有真的带着情绪才给高分，别因为"觉得重要"就写 5 —— 那样所有记忆都会变成 5。\n`
    + `  open   这件事还【没完】吗：true / false。承诺没兑现、话没说开、事没解决 → true。\n`
    + `         已经过去、已经翻篇的一律 false。\n\n`
    + `【槽位（key）—— 同一件事变了才填同一个槽位，填了才会顶掉旧说法】\n`
    + `  写法是「前缀.名字」，前缀只能从下面挑，名字自己起（不要空格、不要点）：\n`
    + `    identity.…      职业、身份          identity.job\n`
    + `    location.…      住处、现在待的地方   location.home / location.current\n`
    + `    body.…          身体、健康           body.state\n`
    + `    relationship.…  和某个人的关系       relationship.user\n`
    + `    address.…       怎么称呼谁           address.user\n`
    + `    goal.…          想做的事             goal.current\n`
    + `    item.…          某件具体的东西       item.guitar\n`
    + `    belief.…        她以为的事           belief.user.fear\n`
    + `  例：他在做程序员 → key="identity.job"；他搬到城西 → key="location.home"；\n`
    + `      他养的猫叫团子 → key="item.cat"；他希望你能跟他走 → key="goal.current"。\n`
    + `  ⚠️ 归不到上面任何一个前缀的（性格、喜好细节、一次性的事、拿不准的）——\n`
    + `     一律留空。留空是安全的；乱填会把以前记的顶掉。\n\n`
    + `【原话（quote）—— 以后要靠它点回去核对】\n`
    + `  每条都先抄一句原话，最多 40 字，【一字不改地照抄】——谁说的都行，\n`
    + `  （他说的、你说的都算，只要那一句最能代表这条记忆）。\n`
    + `  不要改写、不要拼两句、不要加标点。实在找不到就留空，绝不许自己编。\n`
    // ⚠️ 0.5.3.8：抄的时候要先看标签。标签决定这句里的「我」是谁 ——
    //    同一句「我一个人住」，标签是【对方：】还是【你自己的名字：】，意思完全相反。
    + `  抄之前先看这一行开头的标签：【对方：】= 他说的，里面的「我」是他；\n`
    + `  【你自己的名字：】= 你说的，里面的「我」才是你。别混。\n`
    // ⚠️ quote 也是「主客方向」的核对锚（v0.5.3.7 用户实测主客对调）：
    //    改写时凭印象容易把「我比你早到」写成「你比我早到」；手上有个原话就不会。
    + `  ⚠️ 它还有个用处：拿不准「谁比谁」的方向、谁离不开谁、谁等谁的时候，\n`
    + `     回头看 quote 原话里「我」「你」是怎么摆的，照着那个顺序写，别凭印象重排。\n\n`
    + `【主人（subject）】这条说的是谁：user（对方）/ char（你自己）/ npc（别人）/ world（世界）。\n`
    + `【作用域（scope）】默认 character = 一直算数；只在这一次的某个场面里成立才填 scene。\n`
    + `  拿不准就留 character。\n\n`;
}

/**
 * 从这一批对话里找出"这条记忆是从哪句来的"（记忆 OS §2 来源回链）。
 *
 * 先用模型给的原话做精确包含匹配（最可信）；对不上就用二元组重合度兜底
 * （和 repairLegacyMemories 同一套算法），但要求分数足够高，否则宁可不认。
 * 认不出来时返回空串 —— 调用方会退回"整批来源"，并在写入时把它当摘要来源
 * （摘要来源的条目进收件箱，不自动注入）。
 *
 * @param {Array} chunk 这批消息
 * @param {string} quote 模型给的原话
 * @param {string} text 记忆正文
 * @returns {string} 消息 id，认不出来是空串
 */
function findSourceMsgId(chunk, quote, text) {
  const list = (chunk || []).filter(m => m && m.id);
  if (!list.length) return '';
  const norm = (s) => String(s || '').replace(/\s+/g, '');
  const q = norm(quote);
  if (q.length >= 4) {
    // 多命中取最短的那条：同样包含这句原话，短的那条才是最贴的出处，
    // 长的多半是把好几句话拼在一起的那一条。
    const hit = list.filter(m => norm(m.content).indexOf(q) >= 0)
                    .sort((a, b) => String(a.content).length - String(b.content).length)[0];
    if (hit) return hit.id;
  }
  const g = memoryGrams(text);
  if (!g || !g.size) return '';
  let best = '', bestScore = 0;
  for (const m of list) {
    const mg = memoryGrams(String(m.content || ''));
    if (!mg || !mg.size) continue;
    let inter = 0;
    for (const k of g) if (mg.has(k)) inter++;
    const score = inter / g.size;
    if (score > bestScore) { bestScore = score; best = m.id; }
  }
  return bestScore >= 0.34 ? best : '';
}

/**
 * 把模型提炼出来的一条变成能落库的记忆记录（记忆 OS §3 / §4.3）。
 *
 * 两条写入路径共用这一份 —— 以前它们各写一遍 mem.add 的字段，
 * 字段一多必然有一边漏（untilHour 就漏过一次，成了永远读不到的死字段）。
 *
 * 这里做两件除了字段搬运之外的事：
 *   ① 来源精确化：有原话就只认那一句，认不出退回整批（并标 sourceKind=summary）
 *   ② 自动提交 vs 收件箱：不够确定的落成 draft，不进提示词，等用户点一下
 * @param {any} it parseMemJson 出来的一条（字段是模型给的，类型上只能是 any）
 * @param {{charId:string, char:object, chunk:Array, day:number, absText:string, sourceIds:string[], srcOne:string}} o
 * @returns {any} 可以直接交给 mem.add 的记录（写 any 不写 object：object 会让 probe.id 这种属性访问报 TS2339）
 */
function memRecFromItem(it, o) {
  const rec = {
    id: uid(), charId: o.charId, text: o.absText,
    kind: it.kind, key: it.key, subject: it.subject, scope: it.scope, quote: it.quote,
    who: isGroup(o.char) ? attributeWho(o.absText, o.chunk) : '',
    untilDay: it.untilDay,
    untilHour: typeof it.untilHour === 'number' ? it.untilHour : null,
    untilMinute: typeof it.untilMinute === 'number' ? it.untilMinute : 0,
    freq: it.freq, ts: Date.now(), day: o.day,
    // 记忆经历化：提炼器给的两个维度，一路带到库里（mempick 打分要用）
    heat: Number.isFinite(Number(it.heat)) ? Math.max(0, Math.min(5, Math.round(Number(it.heat)))) : 0,
    open: it.open === true,
    sourceMsgIds: o.srcOne ? [o.srcOne] : o.sourceIds,
    sourceKind: o.srcOne ? 'message' : 'summary',
    status: MEMORY_STATUS.ACTIVE, legacy: false,
  };
  const gate = shouldAutoCommit(rec);
  if (!gate.ok) rec.status = MEMORY_STATUS.DRAFT;
  // ⚠️ v0.5.4.4：方向复核判过的条目，不管上面那道给的是什么，一律停在收件箱。
  //    必须放在 shouldAutoCommit 之后 —— 放前面会被它那句 ACTIVE 覆盖掉。
  //    收件箱的语义没变（不注入、等用户点一下），只是多了一个"为什么进来"的理由。
  if (it.memReviewWhy) {
    rec.status = MEMORY_STATUS.DRAFT;
    rec.memReviewWhy = String(it.memReviewWhy);
  }
  return rec;
}

/**
 * 从复核模型的输出里抠出 bad 编号（v0.5.4.4）。
 * 抠不出来返回 null —— 调用方要把它当【这次没做成】，不能当"没有一条有问题"。
 * @param {string} s 模型输出
 * @returns {number[]|null}
 */
function parseReviewBad(s) {
  const m = String(s || '').match(/"bad"\s*:\s*\[([^\]]*)\]/);
  if (!m) return null;
  /** @type {number[]} */
  const out = [];
  for (const g of m[1].matchAll(/\d+/g)) out.push(Number(g[0]));
  return out;
}

/**
 * 记忆方向复核（v0.5.4.4）：写入前再问一次「谁对谁做了什么」。
 *
 * ⚠️ 为什么必须另起一次请求，不能并进生成那一次：
 *    生成时模型的立场是「我在写关于我自己的记忆」，这个立场本身就是主客倒置的来源。
 *    2026-11-03 那条实测（有出处、有动作、人格卡里还明写着，方向照样反了）
 *    说明再加禁令压不住 —— 要换一个【不带这个立场】的上下文来判。
 *
 * ⚠️ 它查的是【方向】，不是【出处】：
 *    「我念错咒语把你召出来」的出处就是她的「你念错了词。叫出来的是我。」——
 *    来源完全对得上，反的是「谁对谁做了这件事」。这两件事正交，别拿出处当证据。
 *
 * ⚠️ 判出问题的条目【不删、不改写】：标 memReviewWhy 后进收件箱，让用户自己看一眼。
 *    复核也会错，静默改掉一条本来对的记忆比漏掉一条错的更难发现。
 *
 * @param {any[]} items trimByFreq 之后的条目（就地打标记）
 * @param {string} transcript 这批对话的转录（调用方已经拼好的，别重拼）
 * @param {any} char 目标角色（群聊要跳过：群聊记忆本来就不写「我」）
 * @param {string} who 角色名
 * @returns {Promise<any[]>} 同一个数组
 */
async function reviewMemoryDirection(items, transcript, char, who) {
  const list = (items || []).filter(it => it && String(it.text || '').trim());
  if (!list.length) return items;
  // 群聊的人称口径不同（记忆里用名字记，不出现「我」），这套问句不适用。
  if (isGroup(char)) return items;
  // 连续失败到上限就先停：复核是"锦上添花"，不该变成每批都白扔一次请求。
  // ⚠️ v0.5.5.5：但【不能停死】。冷却过了就放一次机会，否则计数永远回不到 0
  //    （清零只写在成功那条路上），这个会话剩下所有记忆写入都不再复核方向。
  if (_memReviewFails >= MEM_REVIEW_MAX_FAILS) {
    if (Date.now() - _memReviewLastFailAt < MEM_REVIEW_COOL_MS) {
      // ⚠️ 熔断期间也要更新 stat：不更新的话，界面上一直显示上一次的成功结果
      //    （「看 4 条，判 0 条方向可疑」），读起来像"复核还在跑"，其实早就停了。
      _lastMemReviewStat = { at: Date.now(), total: list.length, bad: 0, failed: true,
        msg: '熔断中（连续 ' + MEM_REVIEW_MAX_FAILS + ' 次没做成），冷却后再试',
        fails: _memReviewFails };
      return items;
    }
    // 冷却结束：只放一次，失败了会重新撞上限再进冷却
    _memReviewFails = MEM_REVIEW_MAX_FAILS - 1;
  }
  const userName = String((S && S.userName) || '').trim();
  const heText = (userName && userName !== who) ? '「' + userName + '」' : '他';
  const lines = list.map((it, i) => (i + 1) + '. ' + String(it.text).replace(/\s+/g, ' ').trim()).join('\n');
  let out = '';
  try {
    out = await onceChat({
      purpose: 'mem', charId: ((char && char.id) || curCharId),   // R45 用量账本
      apiKey: S.apiKey, baseUrl: S.baseUrl, provider: S.provider, model: S.model,
      maxTokens: 768,
      messages: [
        { role: 'system', content:
            '你只做一件事：核对一段记忆有没有把「谁对谁做了什么」记反。只输出 JSON，不要别的话。' },
        { role: 'user', content:
            '下面是一段对话。行首是说话人：「' + who + '」就是' + who + '本人，'
          + heText + '是对话里的另一方。\n\n'
          + String(transcript || '') + '\n\n'
          + '下面是模型从这段对话里提炼出的记忆，每行前面的数字是编号。\n'
          + '（记忆里的「我」= ' + who + '，记忆里的「你」= ' + heText + '）\n\n'
          + lines + '\n\n'
          + '逐条核对：\n'
          + '· 这条记忆里「我」做的事，在这段对话里是不是' + who + '做的？\n'
          + '· 这条记忆里「你」做的事，是不是' + heText + '做的？\n'
          // ⚠️ v0.5.5.1：原文只有「行为」。实测漏判的那条是【属性】——
          //    「你淋湿的雨水会自己干掉」讲的是谁的身体/状态，不是谁做了什么，
          //    按「谁做了什么」去查，查不出来。属性和行为一样会记反，一起查。
          + '只要有一处把两个人的【行为】或【属性】记反了，就算有问题。\n'
          + '（属性 = 身体特征、状态、天赋、性格、所有物 —— 「他的腿不好」「你淋湿了会自己干」，\n'
          + ' 这类不是在说「谁做了什么」，但同样会记反，也要查。）\n'
          + '多记了一件事、少记了一件事、换了个说法，都【不算】问题。\n'
          + '只输出 JSON：{"why":"一句话说清反在哪一处，不超过 40 字","bad":[有问题的编号]}。\n'
          + '全都对就写 {"why":"","bad":[]}。\n'
          + '列之前先把每一条在心里过一遍：这条里「我」做的事，原话里是不是你自己做的？\n'
          + '只列你能在转录里指出原话的那几条 —— 想不起在哪、读着别扭，都不算反。【宁可漏，不要冤枉一条对的】。' }
      ]
    });
  } catch (err) {
    _memReviewFails++;
    _memReviewLastFailAt = Date.now();   // v0.5.5.5：冷却从这里起算
    _lastMemReviewStat = { at: Date.now(), total: list.length, bad: 0, failed: true,
      msg: (err && err.message) || String(err), fails: _memReviewFails };
    // ⚠️ 不记 _lastMemError：记忆本身没失败。记进去会弹「上一轮记忆任务失败了」，
    //    用户会以为记忆坏了，而实际只是复核没做成、记忆照常写入。
    try { console.warn('[记忆方向复核] 这次没做成，本批按正常写入：', err); } catch { /* 控制台不在也不影响 */ }
    return items;
  }
  const bad = parseReviewBad(out);
  if (bad === null) {
    _memReviewFails++;
    _memReviewLastFailAt = Date.now();   // v0.5.5.5：同上
    _lastMemReviewStat = { at: Date.now(), total: list.length, bad: 0, failed: true,
      msg: '复核的输出里找不到 {"bad":[...]}', fails: _memReviewFails };
    try { console.warn('[记忆方向复核] 输出里没有 JSON：', out); } catch { /* 同上 */ }
    return items;
  }
  _memReviewFails = 0;
  const idx = [...new Set(bad)].filter(i => i >= 1 && i <= list.length);
  for (const i of idx) list[i - 1].memReviewWhy = '方向待核';
  _lastMemReviewStat = { at: Date.now(), total: list.length, bad: idx.length, failed: false };
  if (idx.length) {
    try { console.info('[记忆方向复核] 判 ' + idx.length + '/' + list.length + ' 条方向可疑，已放进收件箱'); } catch { /* 同上 */ }
  }
  return items;
}

async function summarizeIfNeeded(charId = null) {
  if (_summarizing) return;
  // ⚠️ 同 pruneMemories：角色显式传入，别再读实时的 curCharId（审计第 20 条）。
  const cid0 = charId || curCharId;
  if (!cid0) return;
  // ⚠️ 含归档 + 【只取活动分支】（v0.5.1.6 修，外部评审 §一）。
  //
  // 两件事叠在一起：
  //   · 含归档：memSummed 里存的是含已归档在内的全部 id（v1.21.36 起口径如此），
  //     这里不含归档的话两边对不上，"待总结"被算大、触发时机跟着偏。
  //   · 只取活动分支：以前读的是【所有分支的并集】。被切走的 A 线照样被提炼成
  //     长期记忆，之后在 B 线她提起一件从未发生的事 —— 越用越脏，且不可逆
  //     （memSummed 是单向门，进过一次就永远不再总结）。
  const all = await curMsgsAll(cid0);
  // 内容按角色（只看自己的），节奏参数用全局的。
  //
  // ⚠️ 节奏改成数【还没总结过的消息条数】，不再用 msgSeq 的差值。
  // 起因（用户实测反馈）：设置写的是"攒够几条"，代码比的却是"发了几次"——
  // msgSeq 只在 send() 里 +1，一发一收 = 2 条消息，所以设 50 实际要聊 25 个来回，
  // 用户看到的永远是"和我设的数字对不上"（正好差 2 倍）。
  //
  // 新口径的好处不只是修掉 2 倍：它数的是"真正待总结的内容量"，
  // 导入的聊天、老数据、编辑重发都不会再让计数跑偏
  // （旧口径下导入的内容一条都不算，因为 Import 不走 send）。
  //
  // seq 仍然要取：下面"记满了放弃"那条路要把水位推进到当前值。
  const seq = await getMsgSeq(cid0);
  // 归档过的消息不算"待在聊天窗口里的内容"，但它们仍在 all 里；
  // 判断"攒够了没有"要用未归档的条数，否则归档一批就等于白攒一批。
  // ⚠️ 判据改用【全部未总结】而不是【未归档里没总结的】（v1.20.20 修）。
  //
  // 起因（2026-09-29 实测真实备份）：archiveKeep=55 而 memSummarizeEvery=50，
  // 归档把 live 条数常年压在 55 上下 —— 于是 pendingNow 永远到不了 50，
  // 总结一次都不触发。实测全库 2291 条消息只产出 36 条记忆：
  //   角色G 461 条 → 12 条，角色I 445 条 → 10 条，角色B 401 条 → 3 条，
  //   角色C 101 条 → 0 条，角色O 89 条 → 0 条。
  //
  // 归档本来就会先把内容总结掉（runArchiveNow 里 summarizeChunk 在前、archive 在后），
  // 所以已归档且已总结的不该再算；但【已归档却还没总结】的必须算 ——
  // 旧写法把它们一起排除掉了，那正是积压被吃掉的地方。
  const summedNow = new Set(await kv.get('memSummed:' + cid0, []) || []);
  const pendingNow = all.filter(m => !summedNow.has(m.id));
  // ⚠️ 判据改用【待总结条数】本身，不再依赖 memSumAt 水位（2026-09-27 重构）。
  //
  // 起因：memSumAt 被设计成「上次总结到第几条」，但它和 msgSeq 的【序号】
  // 在同一个键上互相覆盖过，护栏怎么写都堵不严：
  //   · 序号 > 条数 → 护栏归零 → 归零后差值虚高，把已经总结过的又算一遍（白花 token）
  //   · 序号 < 条数 → 护栏放行 → 差值偏小甚至为负 → 该总结的不总结（永久卡死）
  // 实测用户数据：角色G 70 条待总结、memSumAt 被写成 22 → 70-22=48 < 50 → 记忆一直是空的。
  // 根因是这个键【同时存过两种量纲】，靠「猜它是哪种」永远猜不全。
  //
  // 现在直接数 pendingNow.length：它是「库里还没进过 memSummed 的消息条数」，
  // 只由一个地方维护（summarizeChunk 成功后往 memSummed 里加 id），
  // 没有第二种量纲能污染它。总结完那批 id 立刻进 memSummed，pendingNow 自己就降下去了，
  // 天然不会重复总结 —— 水位这个概念是多余的。
  //
  // memSumAt 这个键保留不动：它还在导入导出的记账清单里，
  // 删了会让老备份的字段对不上。只是不再有人读它。
  if (pendingNow.length < (S.memSummarizeEvery || 50)) return;
  // 兼容用：仍然把 memSumAt 推进到当前待总结条数。
  // 判据已经不看它了，但导入导出/清理清单里还带着这个键，
  // 让它保持一个合理的值，免得老版本读到时看到乱七八糟的数。
  const sumMark = pendingNow.length;

  // 上限要扣掉"受保护的自定义记忆"占的名额，和 dedupe 那边保持一致。
  // 不扣的话会永远卡在临界点：existing(含自定义) >= limit → 每轮都先跑一次
  // dedupe（白花一次 API），压完总数还是超 → 新记忆永远写不进去。
  const all0 = await mem.list(cid0);
  const mineCount = all0.filter(m => m.mine).length;
  // ⚠️ limit 必须【在这里定义】（v1.21.32 修）——
  // 起因：v1.21.30 我改 summarizeChunk 的 limit 口径时，把两处同名变量的定义一起删了，
  // 而这里的两行引用还在 → 每次总结都抛 `ReferenceError: limit is not defined`。
  // 后果：记忆总结【整条链路静默失败】三个测试套件同时挂（archpipeline / autoarchive）。
  // 教训：删一个 `const` 之前，先全文 grep 这个名字在【同一作用域】里的引用。
  const limit = Math.max(1, (S.memLimit || 20) - mineCount);
  // 判断口径要和 limit 一致：只看【她那边】的条数（不含受保护的）
  const herCount = () => mem.list(cid0).then(l => l.filter(m => !m.mine).length);
  if (await herCount() >= limit) {
    // 满了不能直接放弃（以前就是直接 return，导致"记满了以后聊什么都是白聊"）。
    // 先把已有的整理一次腾出位置，再决定要不要继续总结。
    // 甲方案：只有真的超了上限才这么做，平时不多花这一次请求。
    await tidyNow(cid0);   // ⚠️ 传目标角色（v1.21.30 修，复审新7）
    // 压完还是满：这次不总结了，但【不推进 memSumAt】——
    // 旧写法在这里写 seq，等于把这一批直接判"看过了"，它们永远不会再被总结。
    // 不推进，下一轮会再试；真正撑满时由 dedupe 去腾位置。
    if (await herCount() >= limit) return;
  }
  const existing = await mem.list(cid0);

  _summarizing = true;
  try {
    // 取样窗口：从上次总结过的位置往后取，而不是"倒数第二批"。
    // 旧写法 slice(0, len-20).slice(-40) 在归档后会钉死在同一段：
    // 归档把可见条数固定成 keep，len-20 就成了常数，新内容永远进不了窗口。
    // 现在按"上次总结到第几条"来推进，归档与否都能往前走。
    // 「已经总结到第几条」按消息 id 记，而不是按数组下标 ——
    // 归档会让列表变短，下标会错位。
    const summedIds = new Set(await kv.get('memSummed:' + cid0, []) || []);
    const pending = all.filter(m => !summedIds.has(m.id));
    // 至少留最近 20 条不总结（还在用的上下文，不必急着提炼）
    // 一次提炼多少条（v1.20.20 调整）。
    //
    // 原来固定 slice(0, 60)，但 summarizeChunk 的输出上限写死 5 条 ——
    // 60 条对话只榨出 5 条记忆，比例低得离谱。现在按【积压量】动态决定：
    //   · 正常情况下取 30 条（够提炼 12 条，接近输入输出 2.5:1 的合理比）
    //   · 积压多（>120）时取 60，让积压能消化掉，不至于越攒越多
    //   · 积压少就取积压本身，别硬凑
    // 反正 summary 的输出上限已经放到 12 条，输入给足才有东西可提炼。
    const backlog = pending.length;
    const take = backlog > 120 ? 60 : 30;
    const chunk = pending.slice(0, Math.max(0, backlog - 20)).slice(0, take);
    // 没有可提炼的：把"看到哪儿了"推到当前位置，别每轮重算
    if (!chunk.length) { await kv.set('memSumAt:' + cid0, sumMark); return; }
    // ⚠️ 输入里的说话人标记必须写成【名字】，不能写「我：」（2026-09-27 修）
    //
    // 起因（用户实测）：角色O这个角色的长期记忆全变成了第三人称。
    // 根因就在这一行 —— 原来标成「他：」「我：」，
    // 而提示词只说了"输出时用『我』指你自己"，**没说输入里的「我：」就是她**。
    // 模型看到一串「我：xxx」，会理解成"这是一段第一人称文本"，
    // 复述时最容易的处理就是转成第三人称（"她说……"）。
    //
    // 角色还有自称时更乱：角色O自称「妾身」，人设里写着她用「妾身」，
    // 于是"我 / 妾身 / 她"三个指代在模型脑子里打架，输出的记忆人称就飘了。
    //
    // 改成直接用名字标：『角色O：…』/『他：…』，再在提示词里写清楚
    // "输出时把名字换成『我』，把『他』换成『你』"。指代唯一，没有解读空间。
    // ⚠️ 人称和天数都必须按【目标角色】取，不能读全局（v1.21.37 修，复审 问题③）。
    //
    // 起因（子代理实测 + 对照实验）：本函数【三条写记忆路径里唯一没修的】——
    //   summarizeChunk（归档）：chars.get(charId) || curChar  ✅
    //   dedupeIfNeeded（整理）：charT / cidFor                ✅
    //   summarizeIfNeeded（本函数）：curChar?.name ← 全局     ❌ 串台
    // 实测（发消息 → 生成期间切角色 → 流结束跑记忆任务）：
    //   你是「乙角色B」   ← 应为甲角色A
    //   user: 他：甲角色A 说的第0条话 | 乙角色B：甲角色A 说的第1条话   ← 说话人 A 却标成 B
    //   剧情第 77 天（A 的真实天数是 3）  ← day 取错 → event 类 untilDay 全算错
    //   写回: A=1 | B=0   ← 【数据写对了、人称写错了】
    //
    // 与 summarizeChunk 完全同构。
    const charT = (await chars.get(cid0)) || curChar;
    const who = charT?.name || '她';
    const txt = chunk.map(m => memLabel(m, who) + (m.content || '[图片]')).join('\n');
    // ⚠️ mine 单独分区（v1.21.37 修，复审 3.5）——
    // 它的人称【不统一】（用户自己写的可能用第三人称），而 AI 记忆强制用「我/你」。
    // 混在一起当示范会让模型模仿坏人称。
    // ⚠️ 旧记忆没有 day 前缀，memoryLine 会原样返回；不要把用户手写内容改写。
    const knownAI = existing.filter(m => !m.mine).map(m => '- ' + memoryLine(m)).join('\n');
    const knownMine = existing.filter(m => m.mine).map(m => '- ' + memoryLine(m)).join('\n');
    const known = (knownAI ? knownAI : '（还没有）')
      + (knownMine ? '\n\n【以下是他自己手写的，人称仅供参考、\u26a0\ufe0f不要模仿】\n' + knownMine : '');
    // 剧情天数同 summarizeChunk：一律取【目标角色自己】的那份。
    // ⚠️ v1.21.38 修：原来判据是 `if (cid0 !== curCharId)` —— 只在切了角色时才读 clock:<cid0>，
    // 同角色时直接吃全局 clockState.day。但 loadClock 是【按角色覆盖全局】的：
    // 生成期间切角色会把全局换成新角色的值，此时 cid0 === curCharId 但 day 已经是别人的天数。
    // 上方注释里实测到的「剧情第 77 天（A 的真实天数是 3）」就是这个形态。
    // 现在无条件读 clock:<cid0> —— 同角色时它本来就等于当前值，读了不会错。
    let day = clockState.day;
    try {
      const cl = await kv.get('clock:' + cid0, null);
      if (cl && typeof cl.day === 'number') day = cl.day;
    } catch { /* 读不到就用全局的，总比崩了强 */ }
    // ⚠️ 群聊要用【另一套人称规则】（v0.4.1 复查）。
    //    原来无论单聊还是群聊，提示词都写"下面【群名：】开头的是你自己说的话 → 换成「我」"——
    //    而群名根本不是说话人（成员各有各的名字）。模型看到一堆「甲：」「乙：」，
    //    提示词却在解释一个不存在的标记，于是它只能把所有人当成同一个"我"。
    //    这正是长期记忆里"人格融合"的来源，而且写进去就再也分不出来了。
    //    群聊改成的口径：**用名字记录谁做了什么，不要用「我」** ——
    //    在这个群里「我」指谁不清楚，用名字才没有解读空间。
    const memHead = memPersonaHead(who, isGroup(charT));
    const out = await onceChat({
      purpose: 'mem', charId: cid0,   // R45 用量账本
      apiKey: S.apiKey, baseUrl: S.baseUrl, provider: S.provider, model: S.model,
      // 输出最多 5 条，但已知列表（known）会让输入很长、模型也容易话多，
      // 给 2048 留足余量（默认 1024 偏紧，同样会截断 JSON）。
      maxTokens: 2048,
      messages: [
        { role: 'system', content: memHead
          + memSchemaBlock(day, true)
          + `【失效日】现在是剧情第 ${day} 天。他提到有时限的事（假期、约定、某段状态）时，`
          + `算出它到哪一天为止还算数，填进 untilDay；拿不准就填 null。\n\n`
          + memoryTimeRule(day)
          + MEM_DONT_REMEMBER
          + `【频次】留意这件事他提到过几回：\n`
          + `· 反复出现、或他说过"经常/总是/每天"的 → freq 填 "often"，措辞也带上"经常"。\n`
          + `· 提过两三次的 → freq 填 "normal"。\n`
          + `· 只提过一次的 → freq 填 "once"。\n`
          + `· 他明确说过"记住这个""别忘"的 → freq 填 "pinned"，并且要写得具体。\n\n`
          + `【去重】下面给你已经记得的。只写新的；意思重复的不要写。\n\n`
          + memQualityGuards(5, S.memLimit)
          + `【输出】只输出 JSON 数组，不要别的话。最多 5 条（通常更少）；没有值得记的就输出 []。\n`
          + MEM_OUTPUT_SHAPE
          // ⚠️ 小时/分钟要写进格式里（v1.21.29 修，复审 新4）——
          // 只有 kind="event" 且你知道【具体钟点】时才填，否则留 null。
          // 不写出来的话模型根本不知道能填，parseMemJson 那边加了字段也只收到 null。
          + `    （untilHour / untilMinute 只在 kind="event" 且你知道具体钟点时填，例如「今天 18:00 前」→ untilDay:1, untilHour:18, untilMinute:0；不知道就留 null）\n\n`
          + `已经记得的：\n${known}` },
        { role: 'user', content: txt }
      ]
    });
    const items = trimByFreq(parseMemJson(out), 5);
    // v0.5.4.4：写入前再问一次「谁对谁做了什么」（见 reviewMemoryDirection 的注释）。
    // 判出问题的条目会被打上 memReviewWhy，下面 memRecFromItem 据此落成 draft。
    await reviewMemoryDirection(items, txt, charT, who);
    const sourceIds = chunk.map(m => m.id).filter(Boolean);
    // v0.5.6：这一批总结开一条审计（reason 空 —— 总结没有 makeRoom 那种细分来路）
    const _aud = auditStart(cid0, 'summarize');
    for (const it of items) {
      // ⚠️ 用 cid0（本函数的形参 charId，没传就回落到当前角色）。
      // 这个函数 v1.21.25 起【有参数了】—— 下面这段历史说明保留，但结论已过时：
      //
      // 原来的写法是 cidFor，但 cidFor 是【另一个函数】dedupeIfNeeded 里的
      // 局部变量（const cidFor = charId || curCharId），本函数根本访问不到。
      // 于是每次模型【正常返回了记忆】之后，这一行都抛
      //   ReferenceError: cidFor is not defined
      // 而调用链上有 step() 包着 try/catch —— 异常被吞，只在 console 留一行，
      // 界面上什么都看不到。用户看到的就是「记忆整理没生效」，记忆永远是空的。
      //
      // 这个笔误从 v1.18.10 基线里就在（不是这次改出来的），
      // 意味着那之后所有版本的记忆总结【一次都没成功写进过库】。
      // 同一个错误还叠了一层：onceChat 没关思考模式，模型把 JSON 写进了
      // reasoning_content，content 是空串（见 api.js onceChat 的注释）。
      // 两层叠在一起 = 记忆功能整体失效，且完全静默。
      // ⚠️ untilHour/untilMinute 一起写（v1.21.25 修，复审 ★4 的同类遗漏 ——
      // 报告只点了 3 处，全库扫下来还有 2 处，这是其中一处）。
      // 正文在写入时就绝对化：「他明天休息」→「他第 3 天休息」。
      // 这样即使注入层忘了带时间锚，模型也不会把「明天」按今天重新解释。
      const absText = absolutizeMemoryText(it.text, day);
      // 来源精确化（记忆 OS §2）：认得出是哪一句就只认那一句。
      const srcOne = findSourceMsgId(chunk, it.quote, absText);
      const srcIds = srcOne ? [srcOne] : sourceIds;
      // 两条抽取路（实时总结 / 归档总结）看到的是同一段对话时，模型会给出同一条。
      // 以前会原样写两遍，占两个名额；这里先挡掉，并把来源合并到已有那条上。
      const curList = await mem.list(cid0);
      // WARN 只在「还在算数 / 待确认」的记录里找重复（v0.5.2.2，外部评审 P1-5）。
      // 原来只排除 superseded，于是 deleted / expired 的老条目也会被当成 dup：
      // 来源并进那条死记录、新记忆不写 —— 看起来是记下了，其实一条都没新增。
      // 比较也改成拿整条 rec 去比（sameMemory 现在还会比 subject / scope / mine），
      // 否则同一句话换个主体或换个 scope 会被误判成同一条。
      const probe = memRecFromItem(it, { charId: cid0, char: charT, chunk, day, absText, sourceIds, srcOne });
      const dup = curList.find(x => x && x.id !== probe.id
        && (isActiveMemory(x) || x.status === MEMORY_STATUS.DRAFT)
        && sameMemory(x, probe));
      if (dup) {
        // 同一条又被说了一遍：只并来源，不改原句（§4.4）。
        // 顺带补两件事：老条目缺 key 的补上；停在收件箱里的，这次够确定就转正。
        const merged = { ...dup, day: dup.day || day,
          key: dup.key || it.key,
          sourceMsgIds: [...new Set([...(dup.sourceMsgIds || []), ...srcIds])] };
        // ⚠️ v0.5.4.4：方向复核判过的，不能被「重复」这条捷径放回正式记忆。
        //    两边任一带着 reviewWhy 就继续停在收件箱 —— 否则复核等于白做：
        //    下一批同样的内容一命中，刚才判「方向可疑」的那条又活过来了。
        if (merged.memReviewWhy || it.memReviewWhy) {
          merged.status = MEMORY_STATUS.DRAFT;
          merged.memReviewWhy = merged.memReviewWhy || it.memReviewWhy || '方向待核';
        } else if (dup.status === MEMORY_STATUS.DRAFT) {
          const g2 = shouldAutoCommit({ ...merged, sourceKind: srcOne ? 'message' : 'summary' });
          if (g2.ok) merged.status = MEMORY_STATUS.ACTIVE;
        }
        await mem.add(merged);
        continue;
      }
      await mem.add(probe);
      auditPush(_aud, { op: 'add', now: probe.text, status: probe.status, why: probe.memReviewWhy || '' });
    }
    await auditCommit(_aud);
    // ⚠️ 【单向门】还有第二处（v1.21.35 修）。
    //
    // 起因：报告只点了 runArchiveNow 那一处（P0-1），我按它修完之后写行为测试，
    // 结果实测「模型返回 0 条，memSummed 仍涨了 30 条」——查出来是【这里】。
    // 原来无条件把整批 chunk 记进 memSummed，而上面 mem.add 的循环在 items 为空时不写任何东西 →
    // 这批消息被标记"看过了"，内容一条没留下，且【永远不会再被总结】。
    // 这正是用户备份里 3369 条标记 / 65 条记忆那条主路。
    //
    // 修法与 runArchiveNow 一致：没提炼出内容就不记账（留待下次重试），
    // 但要有出口 —— 同一批连续试 ZERO_RETRY_MAX 次仍为 0，就认了并放行。
    // ⚠️ 第一版这里我照抄 runArchiveNow 写了 `items.length`，但本函数【当时没有】这个变量
    //    （循环是内联的 trimByFreq(...)）→ ReferenceError，而调用链上 step() 把它 try/catch 吞了
    //    → 记忆总结整条链路静默失败（archpipeline / autoarchive 两套同时挂）。
    //    现在把结果提取成 items，循环和判断共用。
    // ⚠️ v1.21.38 修 P0（复发）：这里原来写的是 const sig = '_all' ——
    // 正是 v1.21.35 被定性为「本项目丢记忆的最大单一来源」的那个角色级单计数器。
    // 危害：判据 zr[sig] >= 3 是【逐批】执行的，而计数是【跨批累计】的 ——
    // 于是每 3 个 0 产出批次就有 1 批被记进 memSummed、永不重读。
    // 现在与 runArchiveNow 口径一致：per-batch 签名 + 独立键位（两路不再互相清零）。
    const rk = zeroRetryKey('sum', cid0);
    if (items.length > 0) {
      const nowSummed = [...summedIds, ...chunk.map(m => m.id)];
      await kv.set('memSummed:' + cid0, nowSummed);   // 同上：不截断
      // ⚠️ 只清【这一批自己】的签名（v0.3.1 复查修），理由同 runArchiveNow 那一处：
      //    整表清空会把同一链路里其它 0 产出批次的计数一起抹掉，
      //    它们就永远攒不到 ZERO_RETRY_MAX，一直 held、每轮重喂模型。
      //    （下面放行出口本来就是 delete zr[sig]，这样两处终于一致。）
      try {
        const zrKeep = (await kv.get(rk, {})) || {};
        delete zrKeep[batchSig(chunk)];
        await kv.set(rk, zrKeep);
      } catch { /* 清不掉不影响正确性 */ }
    } else {
      const zr = (await kv.get(rk, {})) || {};
      const sig = batchSig(chunk);
      zr[sig] = (zr[sig] || 0) + 1;
      await kv.set(rk, zr);
      if (zr[sig] >= ZERO_RETRY_MAX) {
        const nowSummed = [...summedIds, ...chunk.map(m => m.id)];
        await kv.set('memSummed:' + cid0, nowSummed);
        delete zr[sig];
        await kv.set(rk, zr);
      }
    }
    // 新口径：记"已经攒到第几条"，不再是 msgSeq 的序号
    await kv.set('memSumAt:' + cid0, sumMark);
  } finally { _summarizing = false; }
}

// ---------- 查重：每 N 轮把那堆记忆摆开来合并一次 ----------
/**
 * 整理记忆（唯一的实现 —— 手动归档、定时查重、设置页按钮都走这里）。
 * 以前 dedupeFor 是抄了一份出来的，两份逻辑已经开始漂移
 * （copy 少带了"被删对话"处理），所以合并成一个。
 *
 * @param force  忽略节奏门槛，立刻跑
 * @param charId 要整理哪个角色的记忆（默认当前正在聊的）
 * @param noTick true = 不改节奏水位（手动归档时用，它自己管记账）
 */
/**
 * 被删对话队列的【裁剪出口】（v1.21.28 抽取，复审 新2'）。
 *
 * 语义：攒满 20 条以上仍然没成功核对过，就只留最近 20 条 ——
 * 近的才是用户真正刚删的，远的（几次整理都没轮到）本来就是陈账，留着弊大于利。
 * 队列越长，下次整理时模型要逐条比对的旧内容越多，误删长期记忆的概率越高。
 *
 * ⚠️ 之所以抽成函数：原来这段写在 tooFew 的 return 之后，
 * 模型一抽风触发 tooFew 就【永远够不到】—— 而它的注释恰恰在描述那个场景。
 * 现在两条出口（tooFew / 模型没返回可用结果）都调用它。
 */
async function pruneDeletedQueue(cidFor, cached) {
  try {
    const deleted = cached || (await kv.get('memDeleted:' + cidFor, [])) || [];
    if (deleted.length > 20) {
      await kv.set('memDeleted:' + cidFor, deleted.slice(-20));
      console.warn('[记忆整理] 被删对话清单已从', deleted.length, '条裁剪到 20 条');
    }
  } catch { /* 裁剪失败不影响主流程 */ }
}

/**
 * 清掉「强制整理」标记（v1.21.36 新增，复审 新A2）。
 *
 * 背景：重聊/重思考会置 memNeedTidy=true，让下一次整理即使攒不够也务必跑一趟。
 * 但 v1.21.35 只有【成功重写之后】那一处清它 ——
 * 而 dedupeIfNeeded 有 5 个早退/失败出口在这之前（length<3 / mine 占满 / tooFew / 抛错…），
 * 一旦某次因网络或解析失败抛错，标记【永久为 true】→
 * 此后每条消息都被强制放行 → 每轮白花一次整理 API。
 *
 * 所以现在每个出口都调它。
 */
async function clearNeedTidy(cid) {
  try { await kv.set('memNeedTidy:' + cid, false); } catch { /* 清不掉不影响正确性 */ }
}

/**
 * 整理前的记忆快照（v0.5.8）。
 *
 * 「撤销上次整理」的承诺是【还原成整理之前的样子】，所以快照必须一个字段都不落。
 * 原来两条备份路径各自手写字段清单，而且漏得还不一样：
 *   · 自动路径（dedupeFor）漏 scope / subject / pinned / heat / open / quote / sinceDay
 *   · 手动路径（设置页那个按钮）连 who / key / 取代链都漏
 * 于是撤销之后：分支专属的记忆变成全局（跨支泄漏）、钉住的掉钉、
 * 没兑现的承诺变已兑现、群记忆的视角被抹平成"大家都知道"。
 *
 * 直接整条浅拷贝，不再挑 —— 挑字段这件事已经被证明一定会漏。
 * 只剥掉 supersedes：它是"这次写入顶掉了哪些旧条目"的瞬时记录，不属于记忆本身。
 */
function snapshotMemory(m) {
  const o = { ...(m || {}) };
  delete o.supersedes;
  return o;
}

async function dedupeIfNeeded(force = false, charId = null, noTick = false, reason = '') {
  // ⚠️ 被挡下来时【必须记一笔】，不能静默 return 0（2026-09-28 修）。
  // 见 _dedupePending 的注释：调用方在进来之前已经把被删内容写进 memDeleted 队列了，
  // 直接丢掉这一趟 = 队列永远没人消费，攒到下次整理时误删更早的长期记忆。
  if (_deduping) { _dedupePending = true; return 0; }   // 忙碌：保留标记，让这次之后真的跑一趟
  const cidFor = charId || curCharId;
  // 记忆按角色分开，节奏也跟着分开。用累计序号（只增不减）数，
  // 数"当前可见条数"的话，归档或清空之后这个差值会变负，整理就再也不触发了。
  const cnt = await getMsgSeq(cidFor);
  // 必须只取当前角色的。以前是 mem.all()，而下面收尾会 del 掉整个 list 再写新的 ——
  // 等于把别的角色攒的记忆全删了、用当前角色的口吻重写一遍，互相串台。
  const listAll = await mem.list(cidFor);
  // ⚠️ 查重门槛改成数【记忆条数】，不再数"发了几次"。
  // 起因（用户实测反馈）：设置写的是"隔多少轮"，代码比的是 msgSeq 差值，
  // 而 msgSeq 只在 send() 里 +1 —— 一发一收算 1 次，导入/老数据一次都不算。
  // 两处错位叠加，用户看到的永远是"轮次对不上"。
  //
  // 更重要的是【语义】：「该不该查重」取决于记忆有多少条、有没有重复的，
  // 和你聊了几轮没有关系 —— 两个月没聊但记忆已经 20 条撑满，一样该整理。
  //
  // 新门槛用"自上次整理后又新增了几条"：新增到上限的一半（至少 3 条）才值得跑。
  // 上限 20 时 = 新增 10 条跑一次；配合"撑满必跑"两条一起生效。
  let lastLen = (await kv.get('memDedupeAt:' + cidFor, null));   // let：下面量纲自愈会夹紧它
  // ⚠️ 【量纲自愈】必须先做（v1.21.28 修，复审 新1'）。
  //
  // 起因：上一版删掉了 tooFew 分支里的 memDedupeAt = listAll.length。
  // 那行表面上是「推进水位」，实际还兼任【老数据量纲自愈】——
  // v1.21.25 之前归档往这个键写过 seq（可能几百），删掉后：
  //   记忆 30 条、水位 500 → grew = -470 恒负 → 水位恒为 500，永不自愈。
  // 而下面注释承诺的「每次成功整理都会把条数写回去，一次之后就自愈了」——
  // tooFew 是【失败】路径，现在失败了也不写回，自愈路径被切断。
  //
  // 后果：grownEnough 恒 false，自动整理只剩 nearlyFull（记忆 ≥ 16 条）一条命；
  // 一旦记忆掉到 16 条以下，自动整理【永久不触发】。
  //
  // 修法：把「节奏水位」与「量纲自愈」拆成两件事。
  // 这里无条件夹紧只修量纲，不改变「该不该跑整理」的判断 ——
  // 夹紧后的值就是当前真实条数，grew 算出来是 0，与「首次运行」等价。
  if (typeof lastLen === 'number' && lastLen > listAll.length) {
    await kv.set('memDedupeAt:' + cidFor, listAll.length);
    lastLen = listAll.length;   // ⚠️ 夹紧后同步给当次判断（v1.21.29 修，复审 新11）——
                                // 原来这里重复读了一次同一个键，而下面的 grew 仍用【夹紧前】的旧值。
                                // 实测影响为零（夹紧后 grew 恒 0，而过不了门槛），属冗余读取 + 语义误导。
  }
  // ⚠️ 量纲已统一为【记忆条数】（v1.21.25 根治，复审 ★5）。
  //
  // 历史：这个键被归档写过 msgSeq 序号（几百），被本函数写过条数（十几），
  // 读出来一律当条数 → grew 恒为负 → 自动查重永久卡死。
  // 上一版用"值大于条数就当序号"的启发式掩盖症状，副作用是归档后 grew=null →
  // grownEnough 恒真 → 每次归档后都多跑一次整理。
  //
  // 现在写侧全部统一成条数（归档不再碰这个键），这里的启发式一并删掉。
  //
  // ⚠️ 老数据兼容：库里可能还存着旧的 seq 值（例如 200）。不做专门迁移 ——
  // 那种情况下 grew 是负数，grownEnough 为 false，会靠 nearlyFull 兜底；
  // 而本函数每次成功整理都会把条数写回去，一次之后就自愈了。
  const grew = (typeof lastLen === 'number') ? listAll.length - lastLen : null;
  const grownEnough = grew === null || grew >= Math.max(3, Math.floor((S.memLimit || 20) / 2));
  const nearlyFull = listAll.length >= Math.max(3, Math.floor((S.memLimit || 20) * 0.8));
  // ⚠️ 门槛里必须带上【队列非空】（v1.21.29 修，复审 新1）。
  //
  // 起因：这行排在队列读取（下面几行）之前，于是记忆数 < nearlyFull 时
  // 队列【既不消费也不裁剪】—— 而下面那段的注释恰恰写着「或者有被删的对话要清理」，
  // 语义想表达，位置却写在门槛之后。
  //
  // 实测（用户的真实备份）：5 个角色卡死，其中 3 个队列已满 40 条 ——
  //   角色G 12 条 / 队列 40；角色H 0 条 / 队列 7；
  //   角色I 10 条 / 队列 40；角色J 0 条 / 队列 18；角色F 4 条 / 队列 40。
  // 后果是「删了她还记得」永不消失。
  const qPending = (await kv.get('memDeleted:' + cidFor, [])) || [];
  // ⚠️ 并入【强制整理标记】（v1.21.35 修，P0-3 配套）。
  // 重聊/重思考删完消息会置这个标记，让这次整理即使攒不够也务必跑一趟。
  const _needTidy = await kv.get('memNeedTidy:' + cidFor, false);
  if (!force && !grownEnough && !nearlyFull && !qPending.length && !_needTidy) return 0;   // 没够：标记没用上，不用清
  // ⚠️ 关键：整理是"全删重写"（下面 del 掉整个 list 再按模型结果写回）。
  // 所以要把【你自己加的】那几条先摘出来，不让模型碰 ——
  // 否则它会把"你必须记住我喜欢美式"改写成"他有喝咖啡的习惯"，甚至直接丢掉。
  // 角色页的开关 allowEditMine 打开时，才允许一起交给模型。
  // ⚠️ 按【目标角色】取参数和人称（v1.21.25 修，复审 ★2）。
  //
  // 起因：上一版算对了 cidFor 用它读写记忆【数据】，但送模型的"人称"和
  // "生效参数"仍读全局 curChar。给 A 跑整理时用户切到 B →
  // 提示词变成「你是「B角色」……「我」指你（B角色）」，整理的却是 A 的记忆
  // → 模型把 A 的记忆自称改成 B 的名字，【长期记忆人称串台】。
  // 3541 还会取错 allowEditMine，让 A 的自定义记忆保护失效。
  //
  // 同一个文件里 summarizeChunk 的写法是对的（chars.get(charId) || curChar），
  // 两处并存说明这是遗漏，不是设计。
  const charT = (await chars.get(cidFor)) || curChar;
  const P = effSettings(charT, S);
  const protectMine = !P.allowEditMine;
  const mineList = protectMine ? listAll.filter(m => m.mine) : [];
  // ⚠️ 只有 active 的才参加整理（记忆 OS）。
  //
  // 整理是「全删重写」：送进去的每一条，模型都会吐回来、再被写成一条新的 active。
  // 已过期 / 已被取代 / 已删除 / 待在收件箱里的旧条目一旦被送进去，
  // 就会被"重写"成 active 复活 —— 而用户在「已删除」筛选里那条明明还躺着。
  // 收窄到 active，下面那个「只删参与整理的」循环也就只删 active，
  // 非 active 的一条都不碰。
  const list = (protectMine ? listAll.filter(m => !m.mine) : listAll)
    .filter(m => isActiveMemory(m));
  const deleted = (await kv.get('memDeleted:' + cidFor, [])) || [];
  // 只有当记忆够多、或者有被删的对话要清理时才值得跑一趟
  if (list.length < 3 && !deleted.length) { await kv.set('memDedupeAt:' + cidFor, listAll.length); await clearNeedTidy(cidFor); return 0; }

  _deduping = true;
  try {
    const who = charT?.name || curChar?.name || '她';
    // 受保护的自定义记忆占着名额，得从总上限里扣出来，
    // 否则整理完 total 会超出上限（她那边没超，加上你自己加的却超了）。
    // 受保护的占着名额，从上限里扣。但【不能扣成负数】——
    // 以前 Math.max(1, -5) = 1，等于告诉模型"只准留 1 条"，
    // 30 条记忆会被压成 1 条，方向完全反了。
    // 自定义的已经占满上限时，就别再整理她那边了（保持原样最安全）。
    const total = S.memLimit || 20;
    if (mineList.length >= total) {
      // 自定义记忆自己就占满了全部名额，她那边没地方可压。
      // 这里【故意不推进 memDedupeAt】：
      //   推进了就等于宣告"这一批整理过了"，之后无论照常还是撑满都不再试；
      //   不推进，用户删掉一条自定义记忆后下次就能自动接上。
      // 代价是每次触发都走到这儿 —— 纯内存判断，不花 token。
      //
      // ⚠️ 但【队列仍要裁剪】（v1.21.36 修，复审 新A3）。
      // 起因：这个 return 在 pruneDeletedQueue 之前，于是 mine 占满时
      // 队列【既不消费也不裁剪】，一路攒到 40 上限。
      // 与 v1.21.28 修的「tooFew 时队列出口够不到」是同一根因的漏网之鱼。
      // 真实数据佐证：memDeleted 已有 3 个角色顶着 40 条上限。
      await pruneDeletedQueue(cidFor);
      await clearNeedTidy(cidFor);
      return 0;
    }
    const limit = Math.max(1, total - mineList.length);
    // 带上 freq 和"是不是这一批新写的"——模型要靠它决定哪些保留细节、哪些可以抽象掉。
    // 用时间戳区分新旧，不需要改数据结构。
    const freshCut = Date.now() - 5 * 60 * 1000;
    // ⚠️ 群聊要单独交代一句（v0.4.1.1）：上面新写的群记忆是【用名字】记的，
    //    而这份提示词整篇在讲「你 / 他」，还会把名字改回「我」——
    //    那等于把刚修好的东西又抹掉，而且抹的是【已经落库】的记忆。
    const dedupeGrp = isGroup(await chars.get(cidFor));
    const src = JSON.stringify(list.map(m => ({
      text: m.text,
      kind: m.kind || 'fact',
      // 记忆 OS：槽位/主人/作用域也送进去，模型才知道「这几条说的是同一个槽位、
      // 合并时该留哪一边」。但它们【不在输出白名单里】—— 合并后的 key 由代码
      // 从最像的旧条目继承（见 nearestOld），不让模型现编一个。
      ...(m.key ? { key: m.key } : {}),
      ...(m.subject ? { subject: m.subject } : {}),
      ...(m.scope && m.scope !== 'character' ? { scope: m.scope } : {}),
      untilDay: m.untilDay ?? null,
      // ⚠️ v1.21.39 修（复审第二轮 #5）：钟点必须跟着送出去。
      // 原来只送 untilDay，而输出白名单又写死「字段只有这四个」——
      // 模型看不到钟点、也不被允许回填，parseMemJson 的 untilHour 兜底（见 3771）
      // 于是永远拿不到值 → 「第 5 天 15:30 前有效」退化成 23:59，记忆多存活约 8.5 小时。
      // ⚠️ 注意：另两条写回路径（summarizeChunk / summarizeIfNeeded）本来就是对的，
      // 只有【整理这条】漏了 —— 属于同一处的疏忽，不是全局缺陷。
      untilHour: m.untilHour ?? null,
      untilMinute: m.untilMinute ?? null,
      // 整理时也要带上「记于第几天」，否则模型会把绝对天数改回相对说法。
      day: m.day ?? null,
      freq: m.freq || 'normal',
      ...(m.ts > freshCut ? { isNew: true } : {}),
    })));
    const out = await onceChat({
      purpose: 'mem', charId: cidFor,   // R45 用量账本
      apiKey: S.apiKey, baseUrl: S.baseUrl, provider: S.provider, model: S.model,
      // ⚠️ 必须显式给足输出预算（2026-09-26 修）
      //
      // onceChat 默认 max_tokens=1024。整理是「把 N 条重新吐一遍」的活，
      // 输出长度和输入条数成正比 —— 实测 23 条记忆时模型需要 1200+ token，
      // 撞上 1024 就被截断，JSON 断在半截，正则匹配不到 ']'，
      // parseMemJson 返回 []，界面报「模型这次没返回可用的内容」。
      // 表现和"模型没认真合"一模一样，但完全是两码事。
      //
      // 这里按输入字数估算：整理后大约是原文的 70%，中文约 1 字 = 1 token，
      // 再留一倍余量防 JSON 结构开销。下限 2048，上限 8192。
      maxTokens: Math.min(8192, Math.max(2048,
        Math.ceil(list.reduce((n, m) => n + String(m.text || '').length, 0) * 1.4) + 512)),
      messages: [
        { role: 'system', content:
          `你是「${who}」。下面是你记下的关于他的事。请把它们重新整理一遍——\n`
          + (dedupeGrp ? `⚠️ 这是【群】的记忆：条目里的人名指的是【不同的人】。`
            + `整理时务必【保留名字】，不要改成「我」—— 在这个群里「我」指谁不清楚。\n` : ``)
          + `⚠️ 这不是「看看要不要整理」，是【动手整理】。把下面这些原样返回等于这次白做。\n\n`

          + `【第一步：合并同主题的条目 —— 必做】\n`
          + `  凡是【在讲同一件事、同一个人、同一个方面】的条目，一律并成一条。\n`
          + `  判定标准很宽：只要你一眼看过去觉得「这几条说的是一个事」，就要合。\n`
          + `  例：「你喜欢美式」「你改喝拿铁了」「你不加糖」「你每天要喝两杯」\n`
          + `      → 「你有喝咖啡的习惯，每天两杯，不加糖，最近从美式改喝拿铁」\n`
          + `  例：「你怕冷」「你冬天总开暖气」「你睡觉要盖厚被子」\n`
          + `      → 「你怕冷，冬天靠暖气，睡觉要盖厚被子」\n`
          + `  例：「你在做设计」「你最近接了个活」「你说客户很难缠」\n`
          + `      → 「你是做设计的，最近接了个难缠客户的活」\n`
          + `  ⚠️ 合并后条数【必须少于】原来的条数。整理完和原来一样多，就是没认真合。\n\n`

          // ⚠️ 上面那三个例子都是「同一件事的不同说法」，但真实数据里更难的是
          // 【同一件事的不同侧面】—— 模型看不出它们是"一个事"。
          // 实测（用户数据，角色E 23 条）：5 条在说他喜欢看她什么反应
          // （挣扎 / 呜呜叫 / 高潮的神态）、6 条在说他喜欢的衣物道具
          // （袜子 / 裤袜 / 裙摆），字面完全不同，模型认为"不是一回事"，一条都不合。
          // 所以必须补一组【侧面型】的例子。
          + `  ⚠️ 特别注意【同一件事的不同侧面】—— 这类最容易漏合：\n`
          + `     它们字面上完全不同，但说的其实是他的同一个偏好 / 同一段经历。\n`
          + `     例：「他喜欢看我挣扎」「他喜欢听我被堵嘴呜呜叫」「他喜欢看我高潮的样子」\n`
          + `        → 「他喜欢看我挣扎、被堵嘴、高潮时的样子」\n`
          + `     例：「他喜欢袜子丝袜裤袜」「他喜欢我穿蕾丝花边白袜」「他喜欢拿袜子堵我嘴」\n`
          + `        → 「他痴迷袜子类的东西，喜欢我穿，也喜欢拿来堵我嘴」\n`
          + `     例：「他住处隔音好」「他房子不大只有一间」「他房里没厨房只有饮水机」\n`
          + `        → 「他住处：隔音好、一间屋、没厨房（只有饮水机和烧水壶）」\n`
          + `     例：「他亲口说有你够了」「他说想对我负责像夫妻那样」「他说我既是老婆也是妹妹」\n`
          + `        → 「他明确说过：有你就够了，想对你负责像夫妻那样（也当你是妹妹）」\n`
          + `     判据：**如果这几条将来会在同一个场景里被一起回想起来，它们就是一件事。**\n\n`

          + `【第二步：合并之后再压成「大意」—— 必做】\n`
          + `  合完再往回收一层：每条压成【一句话大意】，能省几个字是几个字。\n`
          + `  只留「这件事是什么」，去掉「当时怎么说的、具体到某个数字」这类枝叶。\n`
          + `  例：「你有喝咖啡的习惯，每天两杯，不加糖，最近从美式改喝拿铁」\n`
          + `      → 「你有喝咖啡的习惯，最近改喝拿铁了」\n`
          + `  例：「你怕冷，冬天靠暖气，睡觉要盖厚被子」→「你怕冷，过冬靠暖气」\n`
          + `  ⚠️ 压缩【不能把主干砍了】——「喝咖啡」不能压成「有饮料习惯」，\n`
          + `     「怕冷」不能压成「体感偏敏感」。去掉的是枝叶，不是核心。\n`
          + `  ⚠️ 涉及【他的忌讳、他明确要求你记住的、他给过的承诺】不要压，原样保留措辞。\n\n`

          + `【第三步：该丢的丢掉】\n`
          + `  · 已经被后来说的内容覆盖掉的旧状态（说了「改喝拿铁」，「喜欢美式」就不必再单独留）\n`
          // ⚠️ v0.5.8：下面两条原本会把她刚写下的「没说出口的」整类删掉 ——
          //    那一类正是「当时的心情、想法、反应」，也正是「没人说出口的推测」。
          //    整理是全删重写，一触发就等于把这一类清空。所以这里必须豁免，
          //    并在下面的【规则】里钉死前缀。
          + `  · 你自己当时的心情、想法、反应（「我觉得他……」）—— 正文以「（没说）」开头的除外\n`
          + `  · 你能看出来但没人说出口的推测 —— 同上，带「（没说）」的除外\n`
          + `  条数目标 ${limit} 条以内，但这是参考不是硬指标 ——\n`
          + `  真正重要的是【合并和压缩到位】。宁可 12 条精炼的，不要 20 条啰嗦的。\n`
          + `  pinned 和 often 的不要丢。\n\n`

          + `【输出前自检】\n`
          + `  数一遍：有没有两条说的是一回事？有就再合一次。\n`
          + `  再看每条：还能不能更短、但意思没丢？能就再压。\n`
          // ⚠️ 0.5.9：整理的主旋律是【合并】，所以这一条必须反着写清楚，
          //    否则它会把「一直怎样」和「那一晚怎样」按「同一个场景会一起想起来」
          //    的判断合进同一条 —— 那正是用户库里唯一那条混合记忆的来历。
          + `  ⚠️ 但有一类【不许合并】：一条里同时有「一直怎样」（喜欢 / 习惯 / 总是 /\n`
          + `     吃这一套）和「某一刻怎样」（被…了 / 刚… / 撕开 / 换上）—— 那是两件事。\n`
          + `     拆开写：前一条长期算数，后一条带时间（第 N 天那次…），别写成现在时。\n\n`

          + `【规则】\n`
          // ⚠️ 整理也要把人称写死（2026-09-27 修）——它会把记忆重新吐一遍，
          // 人称飘了就等于把好的也改坏了。
          // ⚠️ v0.5.5.5：原来这句是「「我」指你（${who}），「你」指他」——
          //    同一句话里「你」有两个含义：前半句指角色本人、后半句指记忆正文里那个「你」。
          //    模型完全可能读成「我」指的是"你"（=他），于是整库一起反。
          //    改成「指你自己」，和 memPersonaHead 的措辞对齐，不留第二个读法。
          + `  · 【人称 · 必须守住】记忆里的「我」指的是你自己（${who}），「你」指的是他。\n`
          + `    不许出现「${who}怎么怎么样」「她说……」这种第三人称写法。\n`
          + `    你自己说话时怎么自称（比如「妾身」）不影响这里，记忆里统一用「我」。\n`
          // ⚠️ v0.5.5.5：原来只有上面两句规则、没有示范。而整理是【重写】，
          //    最容易在合并压缩时把整句接反 —— 9920 那条警告说明知道风险，但警告压不住。
          //    memPersonaHead 那边早就有三行对照示范，这条路一直缺。
          + `  · 【照这个换 —— 合并前先确认每句原文是谁说的】\n`
          + `      原文「对方：我把她送到门口了」 → 「你把我送到门口了」\n`
          // ⚠️ 示范别用真实案子里的句子（原来写的是「我住里面」）——
          //    那条正是用户手里争议最大的一条（旧备份里是「你住八楼」），
          //    拿它当示范等于把一个还没定论的改法往模型身上推。换个跟真实数据无关的。
          + `      原文「${who}：我把扇子收了」   → 「我把扇子收了」\n`
          + `    ⚠️ 第二行是最容易错的一行：她说「我……」，记成「你……」就是把\n`
          + `      说话的人当成对方了 —— 整条反了，而且从此每一轮都注入。\n`
          // ⚠️ 合并时主客对调（v0.5.3.7 用户实测）：整理会把每条重新吐一遍，
          //    方向句一旦在合并时整句接反，本来对的那条也被改坏 —— 二次污染。
          + `  · 【合并、压缩都不许动主客】原来写「我比你早到」的，合完还是「我比你早到」。\n`
          + `    方向句（谁比谁、谁离不开谁、谁等谁、谁先低头）最容易在合并时接反，\n`
          + `    压短只能删修饰，不能把「我」和「你」换位置。\n`
          // ⚠️ v1.21.39 修（复审第二轮 #5）：白名单从四个字段扩到六个，加上钟点。
          + `  · kind 和 untilDay 照原样保留；合并条目时取更晚的那个 untilDay。\n`
          + `  · untilHour / untilMinute 照原样保留；合并时取更晚的那个时刻。\n`
          + `  · 输入里的 day 是「记下这条时的剧情天数」；正文里的「第 N 天」是绝对天数，\n`
          + `    不要改回「今天/明天/昨天」。合并时 day 取更早的那个。\n`
          + `  · freq 保留原样；合并时取优先级更高的那个（pinned > often > normal > once）。\n`
          // ⚠️ v0.5.8（配合上面第三步的豁免）：这一类的唯一标识就是正文开头那四个字，
          //    丢了它，那条会从「她咽回去的私心」掉回普通段落，被当成可以复述的事实说出口 ——
          //    比删掉它更糟。所以合并只许并正文，前缀必须留在最前面、且只有一个。
          + `  · 【正文以「（没说）」开头的那一类，一条都不许删】\n`
          + `    那不是"当时的心情"那种废话，是「没说出口的」—— 它单独算一类，要留着。\n`
          + `    合并或压缩它的时候，「（没说）」这四个字必须留在正文最前面，而且只能有一个。\n`
          + `  · 【字段只有这六个】text / kind / untilDay / untilHour / untilMinute / freq。\n`
          + `    不要加 isNew、id、reason、note 之类的额外字段 —— 没用，还占输出长度。\n`
          + `  · 只输出 JSON 数组，格式同输入，不要别的话。`
          // ⚠️ 这段是【删除】语义专用，必须写得很保守（2026-09-26 收紧）。
          //
          // 起因（用户实测）：编辑重发后记忆倒退到很久以前。
          // 根因是这条指令太宽 —— 原话是"记忆里如果有哪条【只在】那些内容里出现过，
          // 就把那条一起去掉"。模型执行时会放宽成"沾边就删"，
          // 把更早总结好的、同样提到这个主题的记忆一起抹掉。
          //
          // 现在加三道闸：
          //   ① 明确"只在"= 那条记忆【完全】来自被删内容，一个字都不在别处出现过
          //   ② 拿不准就【保留】—— 宁可多留一条，也不要错删
          //   ③ 禁止因为"主题相关"就删；必须是同一条具体的事
          // ⚠️【她已经删掉的那段对话，产生的记忆要一起清掉】（2026-09-26 重写）
          //
          // 用户需求（原话）：
          //   「要动，在我操作了对话后后续的聊天里的记忆都要动」
          //   「十句话里我在第五句点了在这重聊后后面几个全删掉，
          //     不影响她新的思考输出」
          //
          // 为什么要清：留着的话，她带着"已经发生过的事"重新生成，
          // 就是用户说的「污染记忆产生偏差」。
          //
          // ⚠️ 但清理【必须精准】—— 这正是之前"记忆倒退到很久以前"的根因：
          // 旧指令是"记忆里如果有哪条【只在】那些内容里出现过，就把那条一起去掉"，
          // 模型会放宽成"沾边就删"，把更早形成的长期事实也抹掉。
          //
          // 现在给【配对判据】而不是只丢一堆原文 ——
          // 让模型拿每条记忆去对照被删内容，回答一个具体问题：
          //   「这条记忆，是不是【只能】从被删的那几句里得到？」
          // 是 → 删；更早的对话里本来就有 → 留。
          // 判据具体、可逐条执行，比"只在……出现过"这种模糊措辞准得多。
          + (deleted.length
            ? `\n【另外：清理被删对话产生的记忆】\n`
              + `  他刚删掉了一段对话（在下面列出）。那段对话里产生的记忆，\n`
              + `  现在要一起清掉 —— 否则你会带着"已经发生过的事"继续，判断会偏。\n\n`
              + `  【逐条判断，就问一句话】\n`
              + `    这条记忆，是不是【只能】从被删的那几句里得到？\n`
              + `      · 是   → 删掉它\n`
              + `      · 不是 → 留着（说明它来自更早的对话，是已经形成的长期事实）\n\n`
              + `  【必须留着的情况】\n`
              + `    · 那条记忆的内容，在【更早的对话】里就已经成立 —— 就算被删内容也提到了它。\n`
              + `    · 拿不准的时候【一律留着】。多留一条没坏处，错删一条她的记忆就缺一块。\n\n`
              + `  【例子】\n`
              + `    被删的是：「今天又喝了两杯咖啡」「有点困」\n`
              + `      ✓ 删：「今天他说有点困」（只能从被删内容得到）\n`
              + `      ✗ 留：「他每天早上必须喝咖啡」（早就知道，跟今天这次聊天无关）\n`
              + `      ✗ 留：「他胃不好不能吃辣」（跟咖啡没关系，是被删内容之外的）\n\n`
              + `  【禁止】因为"话题相关"就删。必须是【同一条具体的事】。\n`
              + `    被删内容提到咖啡 ≠ 所有关于咖啡的记忆都要删。\n`
            : '')
          + (deleted.length ? `\n【他删掉的对话】\n- ` + deleted.join('\n- ') : '')
          + (deleted.length ? `\n\n【现在要整理的记忆】（逐条对照上面被删的内容判断）\n` : '') },
        { role: 'user', content: src }
      ]
    });
    // ⚠️ 这里【不再用 limit 当硬闸门】。
    // 起因（用户实测反馈）：提示词里写的是"条数目标是参考不是硬指标，
    // 宁可 12 条精炼的不要 20 条啰嗦的"，代码这边却拿 limit 当闸门一刀切。
    // 模型照提示词合出 12 条精炼的 —— limit 是 20，这一刀完全不起作用，
    // 条数一个字都没变，用户看到的是"整理没用"，实际是代码把结果原样放回去了。
    // 提示词和代码互相打架，代码这边赢，模型白干。
    //
    // 现在的分工：
    //   · 合并与压缩做没做到 → 交给提示词 + 输出前自检 + 整理报告去判断
    //   · 上限 → 只在【真的超了】时兜底，用 limit 的 1.5 倍留出"精炼但条数多"的空间
    //     （宁可多几条短的，也不要被代码砍成少几条但每条都啰嗦）
    // ⚠️ 这里【单独包一层】（v1.20.20）。
    //
    // parseMemJson 现在解析失败会抛错（以前静默返回 []）—— 那是对的行为，
    // 因为静默 [] 会被 summarizeChunk 当成“模型说没有新的”，把整批对话
    // 记进 memSummed 永久丢掉。
    //
    // 但整理这条路不一样：它已经走到准备重写这一步了，抛出去只会让
    // memDedupeAt 不更新 → 下一轮又跑一次 → 每轮白花一次 API 直到成功。
    // 所以这里就地降级成空数组 = 这次不整理，原样保留已有记忆。
    //
    // ⚠️ 措辞更正（v0.3.1 复查）：这一段原来还写着"也不推进水位"，与代码不符 ——
    //    函数收尾那句 if (!noTick) kv.set('memDedupeAt:...') 是【无条件】执行的，
    //    解析失败这趟照样把水位推到当前条数。
    //    而"推进水位"恰恰是上面那个降级的【目的】：不推进的话下一轮又会跑一次、
    //    每轮白烧一次 API，正是这段注释自己说要避免的事。所以行为是对的、注释是错的。
    //    实际影响也不大：水位只影响 grownEnough 一条判据，nearlyFull（记忆 >= 上限的 80%）
    //    等旁路照样会让自动整理跑起来。
    //
    // 安全前提：下面的记忆删除在 if (items.length) 里面，空数组走不到那里，
    // 所以解析失败绝不会删掉任何一条已有记忆。
    // ⚠️ 必须区分【解析失败=抽风】和【合法空数组=模型明确说没东西】（v1.21.37 修，复审 1.4）。
    //
    // 起因：初值写 []，两种情况的 parsed 都是 [] → 下游分不出来 →
    // memDeleted 队列【只累积不消费】，撑到 40 上限反复截断。
    // 实测：角色G 40 / 角色I 40 / 角色F 40（全顶满 slice(-40)）。
    //
    // 现在：初值 null，解析成功才赋值 → parseOK 判"模型确实回了合法 JSON"。
    let parsed = null;
    let parseOK = false;
    try { parsed = parseMemJson(out); parseOK = true; }
    catch (e) { console.warn('[记忆整理] 输出解析失败，本次跳过（不改动已有记忆）：', (e && e.message) || e); }
    if (parsed === null) parsed = [];   // 解析失败：当空处理（但 parseOK=false，不清队列）
    const hardCap = Math.max(limit, Math.ceil(limit * 1.5));
    const items = trimByFreq(parsed, hardCap);
    // 整理报告用的统计：条数 + 字数（用户要看得见它到底干了什么）
    // 字数很关键 —— 只看条数的话，"合并 + 压成大意"有没有生效是看不出来的。
    //
    // rawLen：模型这次到底吐回了几条（解析后、被裁之前）。
    // 有这个数，"没变化"才能分出是哪种：
    //   · rawLen === 0        → 模型空返回/解析不出 JSON（功能没生效）
    //   · rawLen > items.length → 模型确实合了，是上限兜底裁掉的
    //   · rawLen === before   → 模型原样返回，真没认真合
    // 以前这四种情况共用一句"多半是这次没找到可合并的条目"，等于什么都没有说。
    _lastDedupeStat = {
      before: list.length,
      after: items.length,
      rawLen: parsed.length,
      charsBefore: list.reduce((n, m) => n + String(m.text || '').length, 0),
      charsAfter: items.reduce((n, it) => n + String(it.text || '').length, 0),
    };
    // ⚠️ 下限保护（v1.21.24 修，审计第 2 条）。
    //
    // 起因：整理是【先写新、再把整份旧记忆逐条 del】的全量重写。
    // 触发它不一定要用户点按钮 —— 归档过程中记忆写满时会调 dedupeFor(charId)
    // （force=true，绕过所有门槛）去"腾位置"，而那条路【不写备份】。
    // 模型那次若只回 1~2 条，旧记忆就被全部删光、且无备份可撤。
    // 实测证据：整理前 total=20（mine=5/AI=15），归档 30 条后 → total=7，AI 记忆 15→2。
    //
    // 判据：新条数不能少于原有的【一半】。模型抽风时宁可这次不整理，
    // 也不能让它把记忆库清空 —— 记忆丢了找不回来，多跑一次整理只是多花点 token。
    // ⚠️ 判据用【绝对下限】，不是比例（v1.21.24 定稿）。
    //
    // 一开始写的是"不少于原有的一半"，结果 e2e-archive2 挂掉 ——
    // 那个场景是记忆【满额】时需要压缩腾位置，模型把 20 条并成 1 条是【正常】的
    // （本来就该大幅合并）。按半数判就会误杀这条正常路径，归档直接失败。
    //
    // 现在只挡"把整库清空"这种极端情况：
    //   · 原有 ≥ 4 条，却只合出 0 条 → 一定是抽风
    //   · 原有 ≥ 8 条，却只合出 1 条 → 低于任何合理的合并比，判定异常
    // 记忆丢了找不回来，多跑一次整理只是多花点 token，所以宁严勿松地兜这一层。
    // ⚠️ 判据再收紧一档（v1.21.25 修，复审 ★3）。
    //
    // 上一版写成 `list.length >= 8 && items.length <= 1`，两个缺口：
    //   · 原有 2~7 条时保护【完全不生效】→ 7 条被合出 1 条照样销毁
    //   · items === 2 也不拦 → 20 条变 2 条照样发生
    // 实测矩阵（复审报告）：
    //   原有 7 → 回 1/2/3 条，全部销毁（完全没保护）
    //   原有 8 → 回 1 条才拦，回 2/3 条照样销毁
    //
    // 现在分两档：
    //   · 原有 ≥ 4 条，却只合出 ≤ 1 条 → 拦（比 1/4 还低，肯定是抽风）
    //   · 原有 ≥ 8 条，却合出不到 30% → 拦（20 → 5 以下就太离谱）
    // 保留 e2e-archive2 那种"满额压缩"的正常路径：20 → 8 条放行。
    // ⚠️ 【记忆已满时的强压缩】要放宽（v1.21.28 修，复审 新3_）。
    //
    // 起因：记忆满（20/20）时 summarizeChunk 会调 dedupeFor 腾位置，
    // 若它走 tooFew 分支则什么都不做，room 仍为 0 → 抛错 → 【整条归档链路停摆】。
    // 实测对照（同一造数，只改模型整理返回）：
    //   A) 模型回 1 条  → tooFew 拦 → 记忆 20 条不变 → 归档 0/106
    //   B) 模型回 12 条 → 正常重写   → 记忆 15 条    → 归档 72/106
    //
    // 而「20 条并成 1 条」在满额强压缩时是【正常】的（e2e-archive2 就靠它）。
    // 所以 force + 记忆满的场景只拦"一条都没合出来"。
    // ⚠️ 放宽只给【腾位置】那条路（v1.21.29 修，复审 新2）。
    //
    // 起因：上一版写成 `force && memFull`，把两种 force 路径混为一谈 ——
    //   路径A summarizeChunk 腾位置：压狠合理（e2e-archive2 靠它），有后续写入
    //   路径B 设置页「立即整理记忆」按钮：无后续写入，压狠是【纯损失】
    // 两者在本函数内部不可区分，于是 20 条可被压成 1 条 —— 保护恰好在最需要它的「满额」处失效。
    // 实测矩阵：原 3 条→1 条[重写]；原 4/7/8/10/15 条→原样[拦住]；原 20 条→1 条[重写]。
    //
    // 现在只有 reason === 'makeRoom' 才放宽。
    const memFull = listAll.length >= (S.memLimit || 20);
    // ⚠️ destructive 提到这里【复用】（v1.21.30 修，复审新6）。
    //
    // 起因：下面写备份那处已经识别出这是破坏性重写（所以刷新了备份），
    // 却没回流来拦截重写本身 —— 同一函数内两处结论矛盾。
    // 放宽后的唯一判据是 items.length === 0，返回 1 条就全放行：
    //   实测 模型回 1 条 → ai 15→1（toast 只说「整理出 1 条记忆」）★ 销毁
    //        模型回 12 条 → 正常 15→13
    //        模型回 []   → 正确拦下 ⇒ 反证仅「0 条」被拦
    // v0.4.2.3 审计（F25）：原来的判据 ——
    //   · L≥4 时允许把记忆压到 25~30% 还放行（8 条回 2 条、20 条回 6 条都算「正常」）；
    //   · L≤3 时两个条件都要 ≥4 条 → 【连清空都不拦】。
    //   于是「越整理越少」是合法行为：备份实证 146 条消息的「西瓜」最后只剩 1 条记忆。
    //   现在整理后至少要留住【一半】（L≤3 也不许清空）；满额腾位置那条稍宽（35%）。
    //   ⚠️ 空库（L=0）是例外，下限取 0：本来就没有旧记忆可销毁，模型回 [] 是【正确】
    //      回答，拦它只会白花 API 并让 memDeleted 队列迟迟不消费 ——
    //      e2e-balance 的「清单随后被整理消费掉」就是这么被拦红的（回归实测）。
    const keepFloor = list.length ? Math.max(1, Math.ceil(list.length * 0.5)) : 0;
    const destructive = list.length > 0 && items.length < list.length * 0.5;
    const tooFew = (reason === 'makeRoom' && memFull)
      ? (items.length === 0 || items.length < Math.max(2, Math.floor(list.length * 0.35)))
      : (items.length < keepFloor);
    // ⚠️ 拦下不能没有出口：模型要是连着几轮都只合出一点点，就会变成
    //    「每轮白花一次 API、记忆永不更新」—— 正是这个函数自己记过的老毛病。
    //    所以连续 ZERO_RETRY_MAX 次被拦之后，这一次认了（收下模型的输出）。
    const tfKey = 'memDedupeTooFew:' + cidFor;
    const tfN = Number(await kv.get(tfKey, 0)) || 0;
    if (tooFew && tfN >= ZERO_RETRY_MAX) {
      console.warn('[记忆整理] 连续', ZERO_RETRY_MAX, '次只合出 ' + items.length + '/' + list.length
                   + ' 条（低于下限保护阈值），这次按模型说的收下');
    }
    if (tooFew && tfN < ZERO_RETRY_MAX) {
      await kv.set(tfKey, tfN + 1);
      console.warn('[记忆整理] 模型只合出 ' + items.length + '/' + list.length
                   + ' 条（低于下限保护阈值），判定为抽风，本次放弃重写、保留原样');
      _lastDedupeStat.rawLen = parsed.length;
      _lastDedupeStat.aborted = 'tooFew';
      // ⚠️ 这里【什么都不推进】（v1.21.27 修，复审 新2）。
      //
      // 上一版注释写的是"不推进水位"，代码却写了 memDedupeAt = 当前条数 ——
      // 于是 grew 恒为 0、grownEnough 恒 false，而 nearlyFull（记忆 ≥ 16 条）仍成立 →
      // 反复触发、反复被拦，而 `return 0` 又跳过了后面清 memDeleted 队列那行：
      //   · 「删了她还记得」永久不自愈
      //   · 队列越攒越长，下次真跑整理时误删概率上升
      // 实测：连跑两次都是「tooFew 拦截 / 新水位 20 / 队列剩余 2」。
      //
      // 现在真的不推进水位：下次进来 grew 仍按旧水位算，攒够了自会重试。
      //
      // ⚠️ 但队列的【裁剪出口】必须在这里也走一次（v1.21.28 修，复审 新2_）。
      //
      // 起因：下面那个"攒满 20 条就只留最近 20 条"的兜底出口在 return 之后，
      // 模型一旦抽风到触发 tooFew，那段【永不执行】——
      // 而它的注释恰恰在描述这个场景（"模型连续几次抽风 → 队列只进不出 → 越攒越长"）。
      // 讽刺的是注释写在了够不到的位置。
      //
      // 现在两条出口都调用同一个裁剪逻辑。
      await pruneDeletedQueue(cidFor);
      await clearNeedTidy(cidFor);   // 同 mine 出口（v1.21.36，新A2）
      // ⚠️ v1.21.39 修（复审第二轮 #1）：这里【必须 return】，而且要在上面两行清理【之后】。
      //
      // 起因：这一版为了把 pruneDeletedQueue / clearNeedTidy 搬进 tooFew 分支，
      // 连原来那句 `return 0` 一起删了 —— 于是 tooFew 判定完【不停下】，
      // 直接掉进下面的 `if (items.length)`，用那 1~3 条残缺结果覆盖掉整库记忆。
      // 上面 4587 行的注释自己写着「return 0 又跳过了清 memDeleted 队列那行」，
      // 说明当时是【为了让它后面的清理能跑到】才动的 return，结果把保护本体一起删了。
      // 此后 v1.21.24/25/28/29/30 五轮「修复」都只是在改日志文本，保护一直是失效的。
      //
      // 顺序要求：先清理（那是 v1.21.28 特意搬进来的出口），再 return。
      return 0;
    }
    await kv.set(tfKey, 0);   // 这一轮没被拦（或已被放行）→ 重试计数清零
    // v0.5.6：这一批整理开一条审计。reason 要分开记 —— manual / auto / makeRoom
    // 是三种完全不同的场景，第三种（归档催着腾位置）最容易出冤案。
    const _aud = auditStart(cidFor, 'dedupe', reason || 'manual');
    if (items.length) {
      // ⚠️ v0.5.5.5：先预演一遍，再决定要不要真写。
      //
      // 为什么必须有这道闸：整理的写回是【旧的全删、新的重写】，而这一版新加的
      // memPronounFlip / subject 继承都会把没把握的条目放进 draft，draft 不注入
      // （memory.js 的 activeOnly 只认 active）。于是判据一旦大面积不灵，
      // 用户点一次「整理记忆」，她的正式记忆就整体消失、全跑到收件箱 ——
      // 从「反了但还在库里」变成「对的不见了」，那比原来的故障更糟，而且看起来像丢数据。
      //
      // 判据：本批会被放进收件箱的超过 1/3，就整批放弃、旧的留着。
      // 和上面 tooFew 同一个思路 —— 判据不灵时应该退化成「这次不整理」，不是「记忆消失」。
      const _plan = items.map(it => {
        const prov = provenanceFor(it.text, list);
        const absText = absolutizeMemoryText(it.text, prov.day);
        const near = nearestOld(it.text, list);
        // ⚠️ v0.5.5.5：先按【这一版新写的正文】算，算不出来才继承旧条目。
        //
        // 反过来（继承优先）会让整理变成「旧错误的放大器」：一条标错的记忆，
        // 整理一次就被重新确认一次，再原样传给下一条。正文是刚重写过的，
        // subject 说的是「这条记忆讲的是谁」，就该由正文决定，不是由正文的前身决定。
        //
        // ⚠️ 但要知道这一步是【换判据】不是【修好】：拿 190 条存量记忆比，
        //    按人称判和存量 subject 只有 57% 一致（49 条 user←char、26 条 char←user），
        //    两套判据必有一套错，而我没有 ground truth。
        //    能确定的是「只继承不重算就永远修不掉」，所以这里选重算。
        const subj = guessSubject(absText) || String((near && near.subject) || '').trim();
        // known = 这条的主人【判得出来】：要么按人称判出了，要么它确实对上了某条旧记忆。
        // ⚠️ 后半句不能省：老数据和测试数据里 memory 记录可能根本没存 subject 字段，
        //    near 存在但 near.subject 是 undefined —— 那不是「判不出说的是谁」，
        //    是「旧条目没记这个字段」。把这种情况算成 draft 会让整批整理全进收件箱，
        //    e2e-archive2 就是这么红的（20 条测试记忆都没有 subject）。
        const known = !!subj || !!near;
        return { it, prov, absText, near, subj, known };
      });
      for (const x of _plan) x.flip = memPronounFlip(list, x.absText);
      const _draftN = _plan.filter(x => !x.known || x.flip).length;
      // ⚠️ 归档那条前置路（makeRoom）【必须豁免】。
      //    它是 summarizeChunk 记忆满了之后调过来「压出位置」的：这里一 return 0，
      //    cur 不变、room 仍是 0，归档直接抛「记忆已满」停摆 ——
      //    v1.21.28 修过的同一个坑（见上面 tooFew 的注释）。
      //    而 makeRoom 的典型场景正是「20 条压成 1~3 条」，floor(1/3) = 0 ——
      //    不加豁免，1 条 draft 就把这条路堵死。e2e-archive2 第 2 节就是这么红的。
      //    代价：这条路上判据不准也得认。因为「记忆满了不压」比「押错一条」更糟 ——
      //    归档会整个停下来，用户看到的是「记忆满了，之后的对话全不归档」。
      // ⚠️ 判据只认 reason === 'makeRoom'，【不加 memFull】—— 照抄 tooFew 的写法会踩空。
      //    tooFew 判的是"合得太少"，满额时那条下限才该放宽；
      //    这道闸判的是"会不会把正式记忆清空"。而归档停摆的后果
      //    （之后的对话全不归档）比"押错一条"重得多，所以只要走的是 archive 腾位置
      //    这条路就一律放行，跟当下是不是刚好满额无关。
      const _draftLimit = (reason === 'makeRoom') ? _plan.length : Math.floor(_plan.length / 3);
      // 连续被拦几次就放行一次（和 tooFew 的 ZERO_RETRY_MAX 同一个道理）：
      // 判据一直不灵的话，每一轮整理都白烧一次模型调用、记忆永远不更新。
      const tdKey = 'memDedupeTooDraft:' + cidFor;
      const tdN = Number(await kv.get(tdKey, 0)) || 0;
      if (_draftN > _draftLimit && tdN < ZERO_RETRY_MAX) {
        await kv.set(tdKey, tdN + 1);
        console.warn('[记忆整理] ' + _draftN + '/' + _plan.length
                     + ' 条会进收件箱（阈值 ' + _draftLimit + '），本次放弃重写、保留原样'
                     + '（第 ' + (tdN + 1) + '/' + ZERO_RETRY_MAX + ' 次）');
        _lastDedupeStat.rawLen = parsed.length;
        _lastDedupeStat.aborted = 'tooManyDraft';
        // 整批放弃也要留痕：否则事后只看到"记忆没变"，不知道是模型没产出还是被闸拦了
        auditPush(_aud, { op: 'abort', now: _draftN + '/' + _plan.length + ' 条会进收件箱，整批放弃' });
        await auditCommit(_aud);
        // 和 tooFew 出口一致：队列裁剪 + 清标记，然后 return（不推进水位，下次还会试）
        await pruneDeletedQueue(cidFor);
        await clearNeedTidy(cidFor);
        return 0;
      }
      if (_draftN > _draftLimit) {
        console.warn('[记忆整理] 连续 ' + ZERO_RETRY_MAX + ' 次被 draft 闸拦下，这次按模型说的收下');
      }
      await kv.set(tdKey, 0);   // 没被拦（或已放行）→ 重试计数清零
      // ⚠️ 重写前【先备份】，但有条件（v1.21.27 修，复审 新3）。
      //
      // 上一版是无条件覆盖 —— 用户点了「立即整理记忆」留下撤销点后，
      // 后台自动整理再跑一次就把这个点冲掉了。
      // 现在改成【没有备份才写】：首次自动整理仍有撤销点，但不会覆盖用户手动留下的那个。
      // 以前只有设置页那个手动按钮写备份，归档催出来的那次整理是全裸的。
      try {
        const prevBk = await kv.get('memTidyBackup:' + cidFor, null);
        // ⚠️ 破坏性重写时【强制刷新备份】（v1.21.29 修，复审 新10）。
        //
        // 起因：备份条件是「没有备份才写」，而满额强压缩放宽后模型回 1 条也放行 →
        // 20 条被重写成 1 条；若用户之前手动整理过（已有备份），这次【不写新备份】
        // → 撤销点仍是 7 天前那个旧快照 → 点撤销回不到销毁前。
        //
        // 判据：新条数不到原有的一半就算破坏性重写，无条件覆盖备份。
        // destructive 已在上面定义（新6 修复时上移复用）
        if (destructive || !prevBk || !prevBk.items || !prevBk.items.length) {
        await kv.set('memTidyBackup:' + cidFor, {
          at: Date.now(),
          // ⚠️ 备份必须存【全量 listAll】，不能存 list（v1.21.30 修，复审一级）。
          //
          // 起因：list = listAll.filter(m => !m.mine)（只含非 mine），
          // 而撤销那边按【全量差集】删（keepIds 里没有的一律 del）——
          // 两边口径不一致 → 自定义记忆的 id 不在 keepIds 里 → 【全部被删】。
          //
          // 实测复现：总数 28（mine 5 + ai 23）→ 备份只存 23 条、mine 0 条
          // → 撤销后 mine 0 条，5 条用户手写的记忆【静默消失】，
          // 而 toast 还报「已撤销，记忆回到 23 条」。
          //
          // 为什么以前没爆：设置页那个手动按钮会先写一份全量备份，
          // 把这里的 !prevBk 分支挡住；而归档 → makeRoom → dedupe 这条路没有预置备份，
          // 直接落到这份残缺备份上。v1.21.29 新增的 destructive 判据让这条路更常走。
          //
          // 语义上「撤销 = 回到整理前的样子」，本来就该存全量。
          // ⚠️ who 也要存（v0.4.1.4）：这是"整理前快照"，漏了它，「撤销上次整理」
          //    就会把群记忆的视角一起抹掉 —— 而撤销的承诺是"还原成整理之前的样子"。
          // v0.5.8：整条快照，见 snapshotMemory。这里原来逐个挑字段，漏了七个。
          items: listAll.map(snapshotMemory),
        });
        }
      } catch { /* 备份失败不该挡住整理本身 */ }
      // 先写新的再删旧的：中途出问题最多多点重复，不会把记忆清空
      // ⚠️ untilHour/untilMinute 不能丢（v1.21.25 修，复审 ★4）。
      // 丢了的话「第 5 天 15:30 前有效」会退化成「第 5 天 23:59」——
      // 到期时刻推迟 8 小时 29 分，她会在本该忘记之后还记得大半天。
      // （上面那个备份特意带了这个字段，这里却漏了，属于同一处的疏忽。）
      // 上面的 _plan 已经把 prov / absText / near / subj / flip 都算过一遍（那是总量闸要用），
      // 这里直接用，不重算 —— 同一个输入算两遍迟早会分叉。
      for (const x of _plan) {
        const { it, prov, absText, near, subj: _subj, known: _known, flip: _flip } = x;
        // ⚠️ 落库和审计共用这两个值。同一个三元表达式写两遍看着一致，
        //    但审计的全部价值是「它记的就是实际发生的」—— 哪天只改一处
        //    （比如加第三种 draft 理由），审计就开始记一份和库里不一样的东西，
        //    而你还以为它是证据。
        const _st = (_known && !_flip) ? 'active' : 'draft';
        const _why = _flip ? '整理后主客可疑' : (_known ? '' : '整理后判不出说的是谁');
        await mem.add({ id: uid(), charId: cidFor, text: absText, kind: it.kind,
                        key: it.key || (near && near.key) || '',
                        // ⚠️ 这里分三种情况，注释必须和下面的 status 对上（v0.5.5.5 修正）：
                        //   · _subj 有值            → 正常，用这个值
                        //   · _subj 空、_known true → 对上了旧条目但旧条目没存 subject 字段
                        //     （老数据 / 导入的卡）。方向有据可查，落 active；
                        //     subject 只能给 'char' 占位 —— 这个字段没有"未知"值，
                        //     normalizeMemory 和下游共 11 处一律把空串兜成 'char'，
                        //     写 '' 到不了用户眼前。**用户看不到这个占位值**（subject 不进 UI），
                        //     所以不会误导，但也确实没被修正过。
                        //   · _subj 空、_known false → 真的判不出（对不上旧条目 + 正文没我你）。
                        //     落 draft + 写明原因，摆进收件箱。
                        // subject 这条字段没有"未知"这个值，所以不给用户看它，只用 status 说话。
                        subject: _subj || 'char',
                        scope: (near && near.scope) || 'character',
                        quote: (near && near.quote) || '',
                        sourceKind: (near && near.sourceKind) || (prov.sourceMsgIds.length ? 'message' : 'summary'),
                        who: whoOfNearest(it.text, list),
                        untilDay: it.untilDay,
                        untilHour: typeof it.untilHour === 'number' ? it.untilHour : null,
                        untilMinute: typeof it.untilMinute === 'number' ? it.untilMinute : 0,
                        freq: it.freq, ts: Date.now(),
                        day: prov.day, sourceMsgIds: prov.sourceMsgIds,
                        // 两种情形都不进正式记忆：
                        //   · 继承不到 subject = 没有旧条目可对，方向也没人核过
                        //   · 人称翻转 = 大概率合并时把主客接反了
                        // draft 不进注入（memory.js 的 activeOnly 只认 active），会摆在收件箱等人看一眼。
                        status: _st,
                        memReviewWhy: _why,
                        legacy: (near && near.legacy === true) || prov.legacy });
        // 审计：这一条从哪条改成了什么。old 取「最像的那条」的原文（前 40 字够认出）。
        // ⚠️ status / why 必须用上面那两个变量，不能在这里再算一遍 ——
        //    审计的全部价值是"它记的就是实际发生的"。同一个三元表达式写两处，
        //    哪天改了一处（比如加第三种 draft 理由），另一处不动，审计就开始记
        //    一份和库里不一样的东西，而你还以为它是证据。
        auditPush(_aud, { op: 'add', old: (near && near.text) || '', now: absText,
                          status: _st, why: _why });
      }
      // 只删【参与了整理】的那些。受保护的自定义记忆压根没进 list，所以不会被动。
      for (const m of list) {
        auditPush(_aud, { op: 'del', old: m.text });   // 删掉的也要记，否则看不出"什么没了"
        await mem.del(m.id);
      }
      await auditCommit(_aud);
      // 只有真的核对过（拿到非空结果）才把"被删对话"清单清掉。
      // 以前这行在 if 外面：模型没返回可解析 JSON 时清单被白清，
      // 「删了她还记得」就会反复出现。
      await kv.set('memDeleted:' + cidFor, []);
      // ⚠️ 队列消费掉了，强制标记也一并清（v1.21.35，P0-3）。
      try { await kv.set('memNeedTidy:' + cidFor, false); } catch { /* 清不掉不影响 */ }
    } else if (parseOK && !parsed.length && deleted.length) {
      // ⚠️ 模型【明确返回了合法空数组】= 它说"按这些被删内容，没有记忆需要改"（v1.21.37 修，复审 1.4）。
      //
      // 这与"解析失败（抽风）"是两回事：
      //   · parseOK=false → 模型输出坏了，队列必须留着下次再判
      //   · parseOK=true 且空数组 → 它真的核对过了，队列可以清
      // 以前两者都走 else 分支 → 队列只进不出，撑到 40 反复截断。
      await kv.set('memDeleted:' + cidFor, []);
      await clearNeedTidy(cidFor);
    } else if (deleted.length) {
      // ⚠️ 模型没返回可用结果、队列里却攒着东西时的兜底（2026-09-28 新增）。
      //
      // 上面那个 if 保证了"核对过才清"，但反过来没有出口：
      // 模型连续几次抽风 → 队列只进不出 → 越攒越长。
      // 而队列越长，下次整理时模型要逐条比对的旧内容越多，误删长期记忆的概率越高
      // （noteDeleted 只保留最近 40 条，超过的会被 slice 挤掉，但那 40 条仍然是陈年旧账）。
      //
      // 所以这里设一个出口：攒满 20 条以上仍然没成功核对过，就只留最近 20 条 ——
      // 近的才是用户真正刚删的，远的（几次整理都没轮到）本来就是陈账，留着弊大于利。
      await pruneDeletedQueue(cidFor, deleted);
    }
    // 新口径：记"这次整理完还剩几条"，下次靠"又新增了多少条"决定要不要再跑。
    // 旧口径记的是 msgSeq 序号，和记忆内容完全无关，
    // 导致"手动整理一次"会把自动那条路的水位一起重置掉。
    if (!noTick) await kv.set('memDedupeAt:' + cidFor, await mem.list(cidFor).then(l => l.length));
    return items.length;   // 整理出几条（dedupeFor 的调用方要看这个）
  } finally {
    _deduping = false;
    // ⚠️ 抛错路径也要清 memNeedTidy（v1.21.37 修，复审 ④）。
    //
    // 起因：本函数的 try 块【只配了 finally、没有 catch】——
    // onceChat 网络失败 / parseMemJson 抛错 / mem.add 配额异常都会直接冒泡，
    // 而四个 clearNeedTidy 调用点【全在早退出口】（length<3 / mine 占满 / tooFew），
    // 抛出路径一个都够不到。
    // 后果：memNeedTidy 永久为 true → 门槛短路失效 →
    // 【此后每条消息都强制跑一次整理、白烧 token】，而 tidyNow 把异常 .catch 掉了，
    // 界面上完全看不到。
    //
    // ⚠️ 只加清理，【不要】改成 catch + return 0 ——
    //    异常必须继续冒泡给 tidyNow 记 _lastMemError，否则界面报不出"整理失败"。
    await clearNeedTidy(cidFor).catch(() => {});
    // 这趟期间有调用被防重入挡下来过 → 补跑一次，把 memDeleted 队列消费掉。
    // 只补一次、不递归堆积：补跑时若又有人进来，会再置一次标记，最多多跑一趟。
    // setTimeout(0) 而不是直接 await —— 补跑要重新走一遍防重入检查，
    // 直接递归调用会在 _deduping=false 的瞬间同步重入，语义反而更绕。
    if (_dedupePending) {
      _dedupePending = false;
      // ⚠️ 补跑也要带上 reason（v1.21.30 修，复审新8）——
    // 少了它，补跑会退回【严格 tooFew 判据】，memDeleted 队列延迟消费（非丢失）。
    setTimeout(() => { dedupeIfNeeded(true, cidFor, noTick, reason).catch(() => {}); }, 0);
    }
  }
}

/**
 * 记下被删掉的对话内容。
 * 记忆是模型总结出来的，一条记忆可能横跨好几条消息，没法精确对应到某条——
 * 所以这里只把「被删了什么」攒起来，等下次整理记忆时一并交给模型，
 * 让它判断哪几条记忆只在那段被删的对话里出现过，然后清掉。
 */
/**
 * 跑一次「立刻整理」，失败要留痕（D，2026-09-28）。
 *
 * 以前四处调用点全是 `dedupeIfNeeded(true).catch(() => {})` ——
 * 失败连 console 都不进。用户看到的是"我删了/我改了，她还记得"，
 * 而真实原因是整理那一步抛了（网络、JSON、记忆写满）。
 * 这里统一记进 _lastMemError，由「立即整理记忆」按钮和 runMemTasks 报出来。
 */
function tidyNow(charId = null, reason = '') {
  return dedupeIfNeeded(true, charId, false, reason).catch((err) => {
    console.error('[记忆整理] 失败：', err);
    _lastMemError = { step: '整理记忆', msg: (err && err.message) || String(err), at: Date.now() };
  });
}

async function noteDeleted(texts, charId = curCharId) {
  const clean = (texts || []).map(t => String(t || '').trim()).filter(Boolean);
  if (!clean.length) return;
  // 按角色分开攒：这是「谁的对话被删了」，混在一起会让 A 删的内容
  // 在 B 整理记忆时也生效，把 B 好好的记忆一起抹掉。
  const key = 'memDeleted:' + charId;
  const old = (await kv.get(key, [])) || [];
  // ⚠️ 去重后再截断（v1.21.35，P1-1 配套）。
  // 起因：同一段话被反复 noteDeleted（重聊多次）会在队列里留多份，
  // 队列越长，下次整理时模型要逐条比对的旧内容越多 → 越容易抽风 → 死结。
  const merged = [...new Set(old.concat(clean))];
  await kv.set(key, merged.slice(-40));   // 最多攒 40 条
  // 已删掉写入（白名单里也去掉了）。
}

/**
 * 三个记忆任务排队跑。
 * 必须串行：dedupe 是「先写新的、再删旧的」，要是 prune 中途插进来把新写的当过期删掉，
 * dedupe 随后又把旧的删掉，记忆就整个清空了。
 */
/**
 * 破坏性操作（删角色 / 清空聊天 / 清空全部）的前置守卫（v0.3.1 复查新增）。
 *
 * 起因：这三处原来只挡 busy（正在生成），不挡 _memBusy（后台记忆任务：
 * 时效清理 / 记忆总结 / 查重整理 / 自动归档）。
 * 而 runMemTasks 是从 send() 的 finally 里 fire-and-forget 的 —— 库里那句是
 *   if (P && P.longMemory) runMemTasks(myCharId).catch(...)
 * 走到它的时候 busy 已经置回 false 了。这几个任务要调模型，最长能跑几十秒。
 * 这期间用户把角色删掉 / 把聊天清空，任务跑完后照样按【发送时冻结的 charId】
 * 把记忆和记账键写回库：
 *   · 刚删掉的角色又冒出记忆（记忆页出现「已删除的角色」分组，怎么删都删不干净）
 *   · memRolling: / memSummed: / memDedupeAt: / memNeedTidy: 这些刚被扫掉的键原样写回，
 *     变成永远回收不了的孤儿
 *   · 清空聊天之后她仍然"记得"刚被清掉的内容
 * 所以这里一并挡住，等它跑完再操作。
 *
 * ⚠️ 不能把用户永久锁死：正常一趟最多几十秒，超过 2 分钟就当这把锁出问题了，放行。
 *
 * @param {string} what 操作名，拼进提示语（「删角色」/「清空」）
 * @returns {boolean} true = 现在不该做，调用方直接 return
 */
function destructiveBlocked(what) {
  if (busy) { toast('她还在打字，先按停止再' + what, 2600); return true; }
  if (_memBusy && Date.now() - _memBusySince < 120000) {
    // ⚠️ 不写"请稍后重试"这种废话：说清在等什么、大概多久。
    toast('她还在整理记忆（可能要几十秒），等它跑完再' + what, 3600);
    return true;
  }
  return false;
}

async function runMemTasks(charId = null) {
  // ⚠️ 角色一路透传（v1.21.24 修，审计第 20 条）。
  //
  // 起因：send() 用 myCharId 冻结了角色来保护【消息落库】（做得对），
  // 但 finally 里的 runMemTasks() 不带参数，内部四个任务各自读实时 curCharId。
  // 归档最长可跑十几秒，期间切角色 → 这批记忆任务作用到新角色头上。
  // 最危险的是 pruneMemories：可能用新角色的剧情天数误删旧角色的长期记忆。
  const cidM = charId || curCharId;
  if (_memBusy) {
    // ⚠️ 不丢弃：记一笔，等这一趟跑完自动补一次。
    // 起因（用户实测）：发消息触发的这轮如果撞上正在跑的归档（可能要十几秒），
    // 以前直接 return —— 这一轮的记忆工作【永久消失】，用户看到的是
    // "有时候不会自动整理"，而且完全没有提示。
    _memPending = true;
    return;
  }
  _memBusy = true;
  _memBusySince = Date.now();
  try {
    // ⚠️ 四个任务必须【各自 try/catch】，一个失败不能连累后面三个。
    // 起因（真实数据实测）：某个角色积压 1990 条未归档，同时记忆是 0 条。
    // 原因是这四步串行，前面任何一步抛错，后面全部跳过 ——
    // 而 autoArchiveIfNeeded 排在最后，所以它【永远】轮不到，
    // 积压从装包那天起就没动过。一个失败拖垮全部，而且错被吞掉看不见。
    await step('时效清理', () => pruneMemories(cidM));
    await step('记忆总结', () => summarizeIfNeeded(cidM));
    await step('查重整理', () => dedupeIfNeeded(false, cidM));
    // 滚动归档放在最后：它内部也会总结+整理，
    // 让 summarize/dedupe 先把"还在聊天窗口里的新内容"消化掉，
    // 归档再去收拾更早的，两边的账不会互相踩。
    await step('自动归档', () => autoArchiveIfNeeded(cidM));
  } finally {
    _memBusy = false;
    // 这一趟期间有别的调用被挡下来了 → 补跑一次（只补一次，不递归堆积）
    if (_memPending) {
      _memPending = false;
      setTimeout(() => { runMemTasks(cidM).catch(() => {}); }, 0);
    }
  }
}

/**
 * 跑一个记忆子任务，把异常拦在这一步之内。
 * 失败不抛出（否则整条链断掉），但要留下痕迹 ——
 * 以前 `runMemTasks().catch(() => {})` 把一切都吞了，
 * 出了事用户在界面上看不到、日志里也没有，只能靠"感觉不对"。
 */
async function step(name, fn) {
  try { return await fn(); }
  catch (err) {
    console.error('[记忆任务·' + name + '] 失败：', err);
    _lastMemError = { step: name, msg: (err && err.message) || String(err), at: Date.now() };
    return null;
  }
}

/**
 * 记忆任务的互斥锁。手动归档也要走这里 ——
 * 归档正在写记忆时若 prune 插进来把它当过期删掉，记忆就整个没了（这坑踩过）。
 * 拿不到锁时返回 null，调用方自己给提示，而不是默默什么都不做。
 */
async function withMemLock(fn) {
  // ⚠️ 这里【不再 toast】（v1.21.24 修，审计第 19 条）：
  // 调用方（设置页「立即整理记忆」）已经按返回值 toast 了一次，
  // 两处都弹用户会看到重复提示。让调用方当唯一出口，语义也更准。
  if (_memBusy) return { ok: false, msg: '忙碌中' };
  _memBusy = true;
  _memBusySince = Date.now();
  try { return await fn(); }
  finally { _memBusy = false; }
}

/**
 * 把一段对话交给模型总结成记忆（手动归档时按批调用）。
 * 和自动总结的区别：这个不自己判断门槛，也不改 memSumAt。
 */
async function summarizeChunk(charId, chunk) {
  if (!chunk || !chunk.length) return 0;
  const char = (await chars.get(charId)) || curChar;
  const who = char?.name || '她';
  // 日期要取这个角色自己的剧情时间。读全局 clockState 的话，
  // 归档跑到一半切了角色，后半批就会拿新角色的天数去算失效日。
  // ⚠️ 无条件读 clock:<charId>（v0.5.2 修）。
  // 原来只在 charId !== curCharId 时读；同一角色下如果生成期间切过角色，
  // 全局 clockState 可能已经是别人的天数，这时 day 会算错。
  let day = clockState.day;
  try {
    const cl = await kv.get('clock:' + charId, null);
    if (cl && typeof cl.day === 'number') day = cl.day;
  } catch { /* 读不到就用全局的，总比崩了强 */ }
  const existing = await mem.list(charId);
  const known = existing.length ? existing.map(m => '- ' + memoryLine(m)).join('\n') : '（还没有）';
  // ⚠️ 说话人必须标【名字】，不能标「我：」（v1.20.20 修，和 summarizeIfNeeded 对齐）。
  // 起因：summarizeIfNeeded 那条路早就改成用名字了（见那边的长注释），
  // 归档这条路漏了 —— 模型看到一串「我：xxx」，会理解成一段第一人称文本，
  // 复述时转成第三人称，记忆里的人称就飘了（角色O那次就是这么来的）。
  const txt = chunk.map(m => memLabel(m, who) + (m.content || '[图片]')).join('\n');
  const out = await onceChat({
    purpose: 'mem', charId: charId,   // R45 用量账本
    apiKey: S.apiKey, baseUrl: S.baseUrl, provider: S.provider, model: S.model,
    messages: [
      { role: 'system', content:
        // ⚠️ 和 summarizeIfNeeded 共用同一份开场 + 人称规则（v0.4.1）。
        //    这两处历史上各漏过一次「我：」的坑，就是因为在各写各的。
        memPersonaHead(who, isGroup(char))
        + memSchemaBlock(day, true)
        + `【失效日】现在是剧情第 ${day} 天。他提到有时限的事时，算出它到哪一天为止还算数，`
        + `填进 untilDay；拿不准就填 null。\n\n`
        + memoryTimeRule(day)
        + MEM_DONT_REMEMBER
        + `【频次】反复出现或他说过"经常/总是/每天"的填 "often"；提过两三次填 "normal"；`
        + `只提过一次填 "once"；他明确说过"记住这个"的填 "pinned" 并写具体。\n\n`
        + `【去重】下面给你已经记得的。只写新的；意思重复的不要写。\n\n`
        + memQualityGuards(12, S.memLimit)
        + `【输出】只输出 JSON 数组，最多 12 条；没有新的就输出 []。\n`
        + MEM_OUTPUT_SHAPE
        + `（untilHour / untilMinute 只在 kind="event" 且你知道具体钟点时填，不知道就留 null）\n\n`
        + `已经记得的：\n${known}` },
      { role: 'user', content: txt }
    ]
  });
  // ⚠️ 模型跑完（最长 90 秒）之后再核一次活体（v1.21.54，审计发现）。
  //
  // 调用方在【调模型之前】核过一次，之后就不管了 —— 而用户长按删一条老消息，
  // 在这 90 秒里完全来得及（归档时 busy 是 false，菜单可用），
  // 且删除触发的清理队列（noteDeleted → tidyNow）很可能在这期间先跑完。
  // 结果：被删内容提炼出的记忆永久留下，用户看到的是「我明明删了她还记得」——
  // 正是这套代码声称已经修掉的那个场景。
  //
  // 处理：整批作废 —— 不写记忆、也不记账（返回 0，上层会把它放进 held 留待下次），
  // 于是下一轮归档会把这段重新总结一遍。宁可重花一次总结的钱，
  // 也不能把用户明确删掉的话记进她的长期记忆。
  try {
    const aliveAfter = new Set((await msgs.list(charId, 0, true)).map(m => m.id));
    const goneCount = chunk.filter(m => !aliveAfter.has(m.id)).length;
    if (goneCount) {
      console.warn('[记忆总结] 这批里有 ' + goneCount + ' 条在总结期间被删掉了，整批作废、下次重来');
      return 0;
    }
  } catch { /* 核不了就按原样走，至少不比以前差 */ }
  // 写之前先看还有没有位置。归档是"一批一批"写的，每批都无条件写 5 条的话，
  // 几批下来就把上限冲穿了 —— 实测上限 20、归档 7 批，记忆涨到 35。
  // ⚠️ limit 必须扣掉【受保护的自定义记忆】（v1.21.30 修，复审新1）。
  //
  // 起因：dedupeIfNeeded 那边算的是 `Math.max(1, total - mineList.length)`（扣了 mine），
  // 而这里用的是裸上限 —— 两处各写各的"上限"，口径不一致。
  // 当 mine + ai == memLimit 且 ai 很少时：
  //   cur（全量，含 mine）>= limit → 调 makeRoom →
  //   dedupe 因 list.length < 3 或 mineList >= total 而【什么都没压】→
  //   room 仍为 0 → 抛「记忆已满」→ 归档 break。
  //
  // 实测（同一造数，只改 mine 条数）：mine=10/ai=15 成功；mine=0/ai=15 成功；
  //   mine=25/ai=0 → 停摆，toast「记忆已满（25/25），整理不动了」，archived=0。
  // 新12 的护栏挡不住这种——它只判 mineN >= lim，挡不住 mineN = lim-1 的"差一点点"组合。
  //
  // ⚠️ 注意：下面 cur 取的是【全量】（含 mine），所以这里扣一次即可，别再重复扣。
  const _charT = (await chars.get(charId)) || curChar;
  const _P = effSettings(_charT, S);
  const _protectMine = !_P.allowEditMine;
  let _mineN = 0;
  if (_protectMine) {
    try { _mineN = (await mem.list(charId)).filter(m => m.mine).length; } catch { _mineN = 0; }
  }
  // ⚠️ 【总量】上限也要算（v1.21.32 修，复审 #6）。
  //
  // 起因：limit 只扣了 mine（= "可写名额"），但【没有约束总量】——
  // mine=10 时 limit=10、curWritable=0 → 判定没满 → room=10 → 直接写 10 条，
  // 总量变成 20 条（10 mine + 10 ai），正好等于 memLimit；
  // 而下一轮 writeable 又变 0 起点 …… 实测总记忆【净增 12 条】冲穿上限。
  //
  // 正确判据：room 应该同时受【总量上限】和【可写名额】约束 ——
  //   总上限：memLimit - cur.length（cur 是全量）
  //   可写名额：(memLimit - mineN) - curWritable
  // 两者取小。mine 占满时总上限那项会先归零 → room=0 → 正确抛出"记忆已满"。
  const totalCap = (S.memLimit || 20) - _mineN;   // 非 mine 部分最多能有多少
  let cur = await mem.list(charId);
  // 受保护的自定义记忆不占"可写名额"，但它们在 cur 里 —— 比较时要减掉，
  // 否则 mine 多的时候会误判"满了"。
  // ⚠️ 这里必须用【函数】而不是常量（v1.21.30 自查修正）。
  //
  // 起因：我第一版把 curWritable 算成常量，但它在【压缩前】就定值了 ——
  // dedupeFor 腾完位置后 cur 更新了，curWritable 还是旧值 → room 恒为 0 →
  // 归档永远"记忆已满"。e2e-archive2 场景 2 直接挂（归档 0 条）。
  // ⚠️ v0.5.8：只数【还在算数】的（active）。
  //
  // 原因：删除是软删（status='deleted'）、取代/过期也都留着记录，所以
  // mem.list 是全量、只增不减。而这些记录一条都不进提示词 —— 拿它们占名额，
  // 等于每删一条记忆，可用名额就少一格。
  //
  // 真实后果（定时炸弹，不是理论）：用户用几个月后库里堆满 superseded/deleted，
  // writableOf 冲到 totalCap → 走 dedupeFor('makeRoom')，而那条路只处理 active
  // （见上面 list 的 filter）→ 压缩完一个有效记录都没少 → curWritable 不变 →
  // room 恒 0 → 抛「记忆已满（23/20）」，此后归档【永久停摆】，
  // 而且每轮还白花一次模型调用。
  const writableOf = (arr) => (_protectMine ? arr.filter(m => !m.mine) : arr)
    .filter(m => isActiveMemory(m)).length;
  if (writableOf(cur) >= totalCap) {
    try { await dedupeFor(charId, 'makeRoom'); cur = await mem.list(charId); } catch { /* 压不动就按下面的来 */ }
  }
  const curWritable = writableOf(cur);   // ← 压缩【之后】才算
  // 两个约束取小：curWritable 不能超过 totalCap（总量口径）
  const room = Math.max(0, totalCap - curWritable);
  // 腾不出位置就抛错，让调用方【停下来】。
  // 以前这里 return 0，而归档那边只 catch 抛错 —— 返回 0 被当成"成功"，
  // 这批对话就被记了账并归档了，可它们根本没变成记忆，等于永久丢失。
  if (!room) throw new Error('记忆已满（' + curWritable + '/' + totalCap + (_mineN ? '，另有 ' + _mineN + ' 条自定义记忆受保护' : '') + '），整理不动了');
  // 一次多记几条（v1.20.20）：原来写死 5，而一批就是 40 条对话，
  // 只提炼 5 条等于把大部分内容丢掉。改成 12。
  // 上限仍受 room（剩余名额）约束，不会冲穿 memLimit。
  const items = trimByFreq(parseMemJson(out), Math.min(12, room));
  // v0.5.4.4：同实时总结路，写入前做一次方向复核（这条是最常走的写回路径）。
  await reviewMemoryDirection(items, txt, char, who);
  const sourceIds = chunk.map(m => m.id).filter(Boolean);
  // v0.5.6：这一批归档总结开一条审计（reason 空 —— 归档不是整理，没有 makeRoom 那种细分）
  const _aud = auditStart(charId, 'chunk');
  for (const it of items) {
    // ⚠️ 同上（v1.21.25 修）——这是【最常走】的一条写回路径。
    const absText = absolutizeMemoryText(it.text, day);
    // 来源精确化（记忆 OS §2）：同实时总结路径。
    const srcOne = findSourceMsgId(chunk, it.quote, absText);
    const srcIds = srcOne ? [srcOne] : sourceIds;
    // 与实时总结路径同一条规则：同一件事只留一条，来源合并。
    const curList = await mem.list(charId);
    // WARN 同上（v0.5.2.2，外部评审 P1-5）：只和还在算数 / 待确认的比，且比整条 rec。
    const probe = memRecFromItem(it, { charId, char, chunk, day, absText, sourceIds, srcOne });
    const dup = curList.find(x => x && x.id !== probe.id
      && (isActiveMemory(x) || x.status === MEMORY_STATUS.DRAFT)
      && sameMemory(x, probe));
    if (dup) {
      const merged = { ...dup, day: dup.day || day,
        key: dup.key || it.key,
        sourceMsgIds: [...new Set([...(dup.sourceMsgIds || []), ...srcIds])] };
      // ⚠️ v0.5.4.4：同实时总结路 —— 复核判过的条目不许被重复路径转正。
      if (merged.memReviewWhy || it.memReviewWhy) {
        merged.status = MEMORY_STATUS.DRAFT;
        merged.memReviewWhy = merged.memReviewWhy || it.memReviewWhy || '方向待核';
      } else if (dup.status === MEMORY_STATUS.DRAFT) {
        const g2 = shouldAutoCommit({ ...merged, sourceKind: srcOne ? 'message' : 'summary' });
        if (g2.ok) merged.status = MEMORY_STATUS.ACTIVE;
      }
      await mem.add(merged);
      // 合并到已有那条：审计记的是"这次想写什么 + 并进了哪条"
      auditPush(_aud, { op: 'add', old: dup.text, now: merged.text, status: merged.status,
                        why: merged.memReviewWhy || '' });
      continue;
    }
    await mem.add(probe);
    auditPush(_aud, { op: 'add', now: probe.text, status: probe.status, why: probe.memReviewWhy || '' });
  }
  await auditCommit(_aud);
  return items.length;
}

// ================= 输入框 =================
// ⚠️ 高度上限从 S.inputMaxH 现算，不再写死 120（v1.21.48）。
// 写死过一版，结果：设置里调到 10 行，autoGrow 仍然把它压回 120px ——
// 同一个数字【在 CSS 和 JS 里各有一份】，改一处等于没改。现在 CSS 吃 --input-max 变量，
// 两边都从 S.inputMaxH 来。
function autoGrow(el) {
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, inputMaxPx()) + 'px';
}

/**
 * 这一份 www/ 同时跑在手机和桌面：桌面端由 main.js 改写 index.html 时
 * 往 <html> 上加 class="mxj-desktop"。凡是「桌面要改、手机一个像素都不能动」的地方
 * 都用它分流 —— 不嗅探 UA（安卓 WebView 和桌面 Chromium 的 UA 几乎一样）。
 */
function isDesktopShell() {
  return !!(document.documentElement && document.documentElement.classList.contains('mxj-desktop'));
}

/**
 * 输入框的一行有多高、以及上下固定的那点开销（内边距 + 边框）。
 *
 * ⚠️ 不要再写「每行 40px」。那是把【用户可调参数】和【真实行高】解耦了：
 * 设 1 行给 40、3 行给 120、8 行给 320，而一行文字真高只有 21（line-height:1.4 × 15px），
 * 于是「N 行」这三个字从来对不上实际行数 —— 1 行档 40px 实际只有 0.98 行，
 * 空框的 scrollHeight 比 clientHeight 大一丁点，滚动条就冒出来了（用户截图里那条）。
 * 现在按 getComputedStyle 现量，行高跟着字号设置一起变，用户把字号调大也仍然对得上。
 */
function inputMetrics(el) {
  if (!el) return { line: 21, box: 22 };
  const cs = getComputedStyle(el);
  const line = parseFloat(cs.lineHeight) || 21;
  const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  // 边框按【style.css 里写的 1px × 上下两侧 = 2】算，不取 getComputedStyle 的读回值。
  // 150% 缩放下 Chromium 把 1px 渲染成 1 物理像素，读回 0.666667 —— 拿它算会得到
  // 3 行 = 84.33 → 84，比「3 行」少 1px，文字就差那一点。写 1px 才是设计意图。
  return { line, box: pad + 2 };
}

/**
 * 当前设置下输入框的像素上限 = 行数 × 真实行高 + 固定开销。
 *
 * 桌面端：1 行 43 / 3 行 85 / 8 行 190（21 是行高，22 = padding 20 + border 2）。
 * 手机端仍然返回 rows × 40 —— 那边一行的高度、字号缩放都和桌面不同，
 * 这次只修桌面端报的问题，手机端一个像素都不动。
 */
function inputMaxPx() {
  const n = Number(S.inputMaxH);
  const rows = (Number.isFinite(n) && n > 0 ? n : 3);
  let max;
  if (!isDesktopShell()) max = rows * 40;
  else { const m = inputMetrics($('input')); max = Math.round(rows * m.line + m.box); }
  // 0.5.9.30（R50）：键盘弹起时把上限再压到 80px（用户自己设得比 80 小就按他的）。
  // ⚠️ 只写 CSS 的 html.kb-open{--input-max:80px} 没用：--input-max 是 syncInput() 内联写在
  //    .composer-row 上的（:13421 / :13666），内联优先，那条 CSS 永远压不过。
  //    判定落在这一处：CSS 的 max-height 和 el.style.height 都从 inputMaxPx() 取值，一起收。
  if (document.documentElement.classList.contains('kb-open')) return Math.min(max, 80);
  return max;
}

/**
 * 输入框的最小高度。
 *
 * 桌面端 = 一行文字的高度（21 + 20 + 2 = 43）：空框就该是一行，不多不少。
 * ⚠️ 不要写「有内容就 46」——试过一版，结果【一行文本的框永远回不到一行】：
 * 实测 min(46, …) 把一行的高度也抬到 46，而一行自己只有 41，看起来就是「没打字的框变胖了」。
 * 手机端仍是老值 42。
 */
function inputMinPx() {
  if (!isDesktopShell()) return 42;
  const m = inputMetrics($('input'));
  return Math.round(m.line + m.box);
}

/**
 * 输入框的字数 + 自动增高（v1.21.48）。
 *
 * 改动前：高度靠 input 事件单独算，字数根本没有。
 * 现在合成一处，是因为「从失败里还原输入框内容」「编辑重发回填」那两处
 * 是直接给 input.value 赋值的 —— 不派发 input 事件，只调 autoGrow 的话字数不会更新。
 *
 * 字数只在【回车是换行】时显示：设置页自己写着这句话。
 * 回车即发的人不需要字数 —— 他没机会写长，字数是纯噪音。
 */
// ================= 输入草稿（v0.5.3.2，清单 §3.5）=================
// 以前输一半退出、或者被系统杀掉后台，再回来输入框是空的 —— 只能重打。
// 这里按角色存一份纯文本：kv 的 draft:<charId>。
//   · 输入时 350ms 防抖写一次
//   · pagehide / 切到后台时【强制再写一次】（Android 杀进程前基本只给这一下）
//   · 只存文本，不存图片和「＋」里挂的功能 —— 恢复出来的是他自己打的字
//   · 发送成功 / 清空聊天 / 删除角色时清掉
const DRAFT_DEBOUNCE = 350;
let _draftTimer = 0;

const draftKey = (cid) => 'draft:' + cid;

function draftText() {
  const el = $('input');
  return el ? String(el.value || '') : '';
}

/** 立刻写（不防抖）。cid 省略时用当前角色。 */
async function saveDraftNow(cid) {
  const id = cid || curCharId;
  if (!id) return;
  const t = draftText();
  try {
    if (t.trim()) await kv.set(draftKey(id), t);
    else await kv.del(draftKey(id));
  } catch { /* 存不下也不该挡住打字 */ }
}

function queueSaveDraft() {
  const id = curCharId;
  if (!id) return;
  clearTimeout(_draftTimer);
  _draftTimer = setTimeout(() => { saveDraftNow(id); }, DRAFT_DEBOUNCE);
}

/**
 * 进入角色时把草稿放回输入框。
 * ⚠️ 输入框里已经有字（「编辑重发」/「从这里重聊」恢复出来的，或从分享进来的）
 *    就【不覆盖】：那是他此刻正要发的东西。草稿留在库里，不静默吞掉。
 * ⚠️ 恢复不自动发送、不重复计费 —— 只是把字放回去。
 */
async function restoreDraft(cid) {
  if (!cid) return;
  let t = '';
  try { t = String((await kv.get(draftKey(cid), '')) || ''); } catch { return; }
  if (!t.trim()) return;
  const el = $('input');
  if (!el) return;
  if (String(el.value || '').trim()) return;
  el.value = t;
  syncInput();
  try { el.setSelectionRange(t.length, t.length); } catch { /* 光标放不到末尾也不算错 */ }
}

async function clearDraft(cid) {
  const id = cid || curCharId;
  if (!id) return;
  clearTimeout(_draftTimer);
  try { await kv.del(draftKey(id)); } catch { /* 清不掉不影响发送 */ }
}

function syncInput() {
  const el = $('input');
  if (!el) return;
  const box = el.parentElement;
  if (box) box.style.setProperty('--input-max', inputMaxPx() + 'px');
  // 桌面端：scrollHeight 不含边框（它是内容 + padding），而 height 在 border-box 下含边框。
  // 直接把 scrollHeight 赋给 height，等于每次都少 2px —— 1 行档的滚动条就是这么来的。
  // 所以先补上 border，再和上限比：need 才是「装下这些字真正需要多高」。
  const m = isDesktopShell() ? inputMetrics(el) : null;
  const need = el.scrollHeight + (m ? m.box : 0);
  const full = m ? need > inputMaxPx() : el.scrollHeight > inputMaxPx() + 1;   // 已经顶到上限 → 让它能滚
  el.style.height = '';
  el.style.height = (m
    ? Math.max(inputMinPx(), Math.min(el.scrollHeight + m.box, inputMaxPx()))
    : Math.max(inputMinPx(), Math.min(el.scrollHeight, inputMaxPx()))) + 'px';
  el.style.overflowY = full ? 'auto' : 'hidden';
  // 字数只在「回车换行」且真有内容时出现（v1.21.50：连整行的显隐一起管）。
  // 空着必须【整行藏掉】—— 它现在是独立一行，留着就是一条空白（用户看到的那一截）。
  const showCount = (S.enterSend === false) && !!el.value;
  // 输入行下面那一行：左边是这一轮挂着的功能（v0.4.4），右边是字数
  const tags = $('input-tags');
  if (tags) {
    tags.innerHTML = pendingCmds.map(c => {
      const cfg = cmdCfg(c.k);
      // ⚠️ 剧情小纲（0.5.8.9）只显示名字，不拼参数：它是三行、可能三百字还带换行，
      //    拼进这排 chip 会把整个输入行压成一坨（气泡上那颗 chip 本来就只显示名字）。
      //    全文在参数槽里改、在气泡的「附加内容」里看 —— 两处都不缺。
      const arg = (c.k === 'outline' ? '' : c.arg);
      return '<span class="tag-chip">' + esc(cfg ? (cfg.ico + ' ' + tt(cfg.label)) : c.k)
        + (arg ? '：' + arg : '') + '</span>';
    }).join('');
  }
  // 剧情小纲的「生成」按钮（0.5.8.9）：正文框空着就点不了。
  // 空着生成 = 模型没看到这一轮演什么 = 它只能拿历史瞎猜，小纲必瞎编。
  // 放在这里而不是 renderCmdSlots 里：参数槽只在挂/撤功能时重画，
  // 而"正文框里有没有字"是每次输入都在变的。
  const genBtn = $('cmd-slots') && $('cmd-slots').querySelector('[data-gen="outline"]');
  if (genBtn) {
    const hasText = !!String(el.value || '').trim();
    genBtn.disabled = !hasText || _outlineBusy;
    genBtn.title = _outlineBusy ? tt('正在生成…')
      : (hasText ? tt('按你打好的这段话，先把这一轮怎么演写出来') : tt('先打完你这一轮要说的话'));
  }
  renderCarryTag();          // 「上一轮的要求」余温条（v0.4.2.2）
  const meta = $('input-meta');
  if (meta) meta.classList.toggle('hidden', !showCount && !pendingCmds.length);
  const c = $('input-count');
  if (c) c.textContent = showCount ? ('已写 ' + el.value.length + ' 字') : '';
}

function renderAttachPreview() {
  const box = $('attach-preview');
  if (!pendingImages.length) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  box.classList.remove('hidden');
  box.innerHTML = pendingImages.map((src, i) =>
    `<div class="thumb">`
    + `<div class="pic"><img src="${esc(src)}"><button class="x" data-i="${i}">✕</button></div>`
    + `<input class="note" type="text" data-i="${i}" placeholder="${esc(tt('说明这张图…'))}" value="${esc(pendingNotes[i] || '')}">`
    + `</div>`).join('');
  box.querySelectorAll('.x').forEach(b => b.onclick = () => {
    const i = Number(b.dataset.i);
    pendingImages.splice(i, 1);
    pendingNotes.splice(i, 1);   // 图删了，它的说明也一起删
    renderAttachPreview();
    renderCmdDrawer();           // 抽屉里那个「发送图片」的高亮跟着变（v0.4.4）
  });
  box.querySelectorAll('.note').forEach(inp => {
    inp.oninput = () => { pendingNotes[Number(inp.dataset.i)] = inp.value; };
  });
}

// ================= 附加功能：抽屉 / 参数槽 / 回填（v0.4.4）=================
// 功能表是文件上方那张 TURN_CMDS —— 这里只管把它画出来、把参数收上来。
// 三个 DOM：cmd-drawer（＋拉出来的抽屉）、cmd-slots（输入行上方的参数行）、input-tags（挂着的功能）。

/** 画「＋」抽屉：每个功能一个方块 */
function renderCmdDrawer() {
  const box = $('cmd-drawer');
  if (!box) return;
  box.innerHTML = TURN_CMDS.map(c => {
    // 绝对指令不存 pendingCmds（它跨轮活着），单独看 hardCmd
    const on = c.k === 'image' ? pendingImages.length > 0
      : (c.k === 'hard' ? !!hardCmd : pendingCmds.some(x => x.k === c.k));
    return `<button class="cmd-item${on ? ' on' : ''}" data-cmd="${esc(c.k)}">`
      + `<span class="ci-box">${c.ico}</span><span>${esc(tt(c.label))}</span></button>`;
  }).join('');
  box.querySelectorAll('[data-cmd]').forEach(b => {
    b.onclick = () => {
      const k = b.dataset.cmd;
      // 图片不是"参数"，选了就直接开选择器 —— 挂/取消由附件区那个 ✕ 管
      if (k === 'image') { toggleCmdDrawer(false); pickImages(); return; }
      addCmd(k);
    };
  });
}

/** 点「＋」开合抽屉。open 不给就按当前状态翻转 */
function toggleCmdDrawer(open) {
  const box = $('cmd-drawer');
  if (!box) return;
  const want = typeof open === 'boolean' ? open : box.classList.contains('hidden');
  if (want) renderCmdDrawer();
  box.classList.toggle('hidden', !want);
  const btn = $('btn-plus');
  if (btn) btn.classList.toggle('on', want);
}

/** 挂上一个功能；已经挂过就不重复挂，直接把光标送进它的输入框 */
function addCmd(k) {
  if (!cmdCfg(k)) return;
  if (k === 'hard') { addHard(); return; }   // 绝对指令不走 pendingCmds（它跨轮活着）
  if (!pendingCmds.some(c => c.k === k)) pendingCmds.push({ k, arg: '' });
  toggleCmdDrawer(false);
  renderCmdSlots();
  renderCmdDrawer();
  syncInput();
  const inp = $('cmd-slots') && $('cmd-slots').querySelector('textarea[data-cmd="' + k + '"], input[data-cmd="' + k + '"]');
  if (inp) inp.focus();
}

/** 挂上绝对指令（0.5.3.7）。已经挂着就把光标送进去，不重置内容。
 *  挂上的那一下必须提醒一次 —— 用户自己要求「这个功能带来的 ooc 和崩坏由用户承担，
 *  只需要提醒就行」，所以提醒不能省，也不能只写在小字里。 */
function addHard() {
  // 没有角色就没有「角色级」可言 —— 挂上只会是一个存不了、也注入不了的空槽
  if (!curCharId) { toast('先选一个角色，绝对指令是挂在角色上的'); return; }
  if (!hardCmd) {
    hardCmd = { arg: '', at: Date.now() };
    saveHardCmd(curCharId, hardCmd);
    toast('绝对指令挂上了：她会一直照这一句演，盖掉软件所有写法规则和人设。写歪了算你的 —— 想撤点 ⚡ 那一行的 ✕。', 4600);
  }
  toggleCmdDrawer(false);
  renderCmdSlots();
  renderCmdDrawer();
  syncInput();
  const inp = $('cmd-slots') && $('cmd-slots').querySelector('textarea[data-cmd="hard"]');
  if (inp) inp.focus();
}

function delCmd(k) {
  if (k === 'hard') {
    // 撤掉就是真撤：kv 里那条一起删，重进 App 也不会又冒出来
    hardCmd = null;
    saveHardCmd(curCharId, null);
    toast('绝对指令撤了，写法回到原来的规则。', 2400);
  }
  pendingCmds = pendingCmds.filter(c => c.k !== k);
  renderCmdSlots();
  renderCmdDrawer();
  syncInput();
}

// ---- 绝对指令的存取（0.5.3.7）----
// 放在 kv 里、按角色分开存：'hard:' + charId。
// 为什么不进 char：它不是角色设定 —— 写进 char 会被角色导出带走、
// 也会被「恢复默认 / 从角色卡重建」这类地方当成性格的一部分。
// 为什么不进 pendingCmds：那个发一次就清空，而这个要一直挂着。
/** 落库。val 为 null 就删键（撤掉 = 真撤，重进 App 也不会又冒出来）。
 *  0.5.3.7 修：id 与 val 都由调用方传进来，不再在函数里读全局 ——
 *  防抖的那一路保存的是「当时的角色 + 当时的内容」快照，切角色也不会串键。 */
async function saveHardCmd(id, val) {
  if (hardSaveT) { clearTimeout(hardSaveT); hardSaveT = null; }
  hardSaveP = null;
  const cid = id || curCharId;
  if (!cid) return;
  try {
    if (!val) await kv.del('hard:' + cid);
    else await kv.set('hard:' + cid, {
      arg: String(val.arg || '').slice(0, HARD_MAX),
      at: val.at || Date.now(),
    });
  } catch (err) {
    console.error('[hard] 存不下来', err);
    toast('绝对指令没能存下来（重启后会丢）：' + ((err && err.message) || err));
  }
}
/** 打字时的落库：防抖 400ms —— 绝对指令可能是一大段，不必每个键写一次库。
 *  0.5.3.7 修：存的是【快照】（哪个角色 + 那一刻的内容），定时器到点写快照，
 *  不读全局；而且挂着的那个快要到点、角色却已经换了时，先把旧的冲掉再排新的，
 *  否则新角色的输入会把旧角色那一次 clearTimeout 掉，旧角色最后几个字就丢了。 */
function saveHardCmdSoon() {
  const snap = {
    id: curCharId,
    arg: hardCmd ? String(hardCmd.arg || '') : '',
    at: (hardCmd && hardCmd.at) || Date.now(),
    on: !!hardCmd,
  };
  if (hardSaveT && hardSaveP && hardSaveP.id !== snap.id) {
    // 换了角色：旧的那一份立刻落盘，别让它被下面的 clearTimeout 吃掉
    clearTimeout(hardSaveT);
    hardSaveT = null;
    const oldP = hardSaveP;
    hardSaveP = null;
    saveHardCmd(oldP.id, oldP.on ? oldP : null);
  }
  if (hardSaveT) clearTimeout(hardSaveT);
  hardSaveP = snap;
  hardSaveT = setTimeout(() => {
    const p = hardSaveP;
    hardSaveT = null;
    hardSaveP = null;
    if (p) saveHardCmd(p.id, p.on ? p : null);
  }, 400);
  if (!hardLongWarned && snap.arg.length > HARD_MAX) {
    hardLongWarned = true;
    toast('绝对指令太长了，只取前 ' + HARD_MAX + ' 字进提示词（写短一点她才抓得住重点）。', 3600);
  }
}
/** 切角色时读一次。没有就是 null（= 这个角色没挂绝对指令） */
async function loadHardCmd(id) {
  const cid = id || curCharId;
  hardCmd = null;
  if (cid) {
    try {
      const v = await kv.get('hard:' + cid, null);
      // 0.5.3.7 修：await 期间用户可能已经切到别的角色了，这时读回来的是旧角色的，
      // 直接赋值会把新角色刚 load 好的内容覆盖掉（快速 A→B 切换时出现过）。
      if (cid !== curCharId) return;
      if (v && typeof v === 'object') hardCmd = { arg: String(v.arg || ''), at: Number(v.at) || 0 };
    } catch (err) { console.error('[hard] 读不出来', err); }
  }
  renderCmdSlots();
  renderCmdDrawer();
}

/** 参数槽：挂在输入行【上方】，每个功能一行「图标 + 名称 + 它自己的输入框 + ✕」 */
/**
 * 参数槽的高度：跟着内容长，但上限用【设置里那个「输入框行数」】。
 *
 * ⚠️ 不要在这里写死 120。写死过一版（先是 5 行、更早是 CSS 里的 max-height），
 * 结果和主输入框当年一样：设置里调到 8 行，参数槽仍然卡在 120px ——
 * 同一个数字在两处各有一份，改一处等于没改。现在两边都从 S.inputMaxH 现算。
 */
function growSlot(el) {
  if (!el) return;
  el.style.height = 'auto';
  const max = inputMaxPx();
  el.style.height = Math.min(el.scrollHeight, max) + 'px';
  el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
}
function renderCmdSlots() {
  const box = $('cmd-slots');
  if (!box) return;
  // 绝对指令不在 pendingCmds 里（它跨轮活着），但槽要一起画 —— 拼一份只读的 list
  const slots = pendingCmds.slice();
  if (hardCmd) slots.push({ k: 'hard', arg: hardCmd.arg });
  if (!slots.length) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  box.classList.remove('hidden');
  // CSS 那边的 max-height 吃这个变量，和上面 growSlot() 的 inputMaxPx() 同源
  box.style.setProperty('--input-max', inputMaxPx() + 'px');
  box.innerHTML = slots.map(c => {
    const cfg = cmdCfg(c.k) || { ico: '·', label: c.k, ph: '' };
    return '<div class="cmd-slot' + (c.k === 'hard' ? ' hard-slot' : '') + '">'
      + '<span class="cs-ico">' + cfg.ico + '</span>'
      + '<span class="cs-name">' + esc(tt(cfg.label)) + '</span>'
      // v0.4.2.3：原来这里是单行 <input type="text">，长参数一路往右延伸，
      // 屏幕上只看得到开头，后半截既看不见也改不了（用户 2026-10-16 的截图与反馈）。
      // 换成 textarea：浏览器自己换行，全文可见可改；高度由 growSlot() 跟着内容撑。
      + '<textarea rows="1" data-cmd="' + esc(c.k) + '" placeholder="' + esc(tt(cfg.ph || ''))
      + '" title="' + esc(c.arg || '') + '">' + esc(c.arg || '') + '</textarea>'
      // 剧情小纲（0.5.8.9）：只有这一行有「生成」。它是这一轮的一次规划请求，
      // 别的功能都是"把你说的话塞进提示词"，只有它要调模型。
      + (c.k === 'outline'
        ? '<button class="cs-gen" data-gen="outline">' + esc(tt('生成')) + '</button>'
        : '')
      + '<button class="cs-x" data-del="' + esc(c.k) + '" title="' + esc(tt('去掉这个功能')) + '">✕</button>'
      + '</div>';
  }).join('');
  box.querySelectorAll('[data-cmd]').forEach(inp => {
    growSlot(inp);                // 回填历史参数（编辑重发）时也要按内容撑开
    inp.oninput = () => {
      const k = inp.dataset.cmd;
      if (k === 'hard') {
        // 绝对指令是【一直挂着】的，所以每改一次都要落库（防抖 400ms，别每个键写一次）
        if (hardCmd) hardCmd.arg = inp.value;
        saveHardCmdSoon();
      } else {
        const c = pendingCmds.find(x => x.k === k);
        if (c) c.arg = inp.value;
      }
      inp.title = inp.value;      // 和参数槽同源，title 跟着一起更新
      growSlot(inp);
      syncInput();
    };
    // 参数槽里的回车就是普通换行（留给多行参数用），不发送 —— 发送永远走右下角那颗按钮
  });
  box.querySelectorAll('[data-del]').forEach(b => { b.onclick = () => delCmd(b.dataset.del); });
  box.querySelectorAll('[data-gen]').forEach(b => { b.onclick = () => genOutline(); });
}

/** 生成剧情小纲（0.5.8.9）。
 *
 *  为什么是独立一次请求、为什么【不跑判断层】：见 plotoutline.js 头上那两段。
 *  这里只管三件事：把上下文凑齐、调一次、把结果填进参数槽。
 *
 *  ⚠️ 失败不碰参数槽 —— 他可能先手写了一半，网络错不能把那些字清掉。
 *  ⚠️ 已有内容先确认 —— 点「生成」是覆盖，不是追加。
 *  ⚠️ 正文框空着不能生成 —— 模型没看到这一轮演什么，小纲必定瞎编。
 *     按钮在 syncInput 里禁用，这里是第二道（防连点 / 刚清空又点的竞态）。
 */
let _outlineBusy = false;
async function genOutline() {
  if (_outlineBusy || !curCharId) return;
  if (busy) { toast('还在生成中，先等一下'); return; }
  const cur = pendingCmds.find(c => c.k === 'outline');
  if (!cur) return;
  const userText = draftText().trim();
  if (!userText) { toast('先打完你这一轮要说的话'); return; }
  if (String(cur.arg || '').trim()) {
    const ok = await confirmBox('覆盖小纲', '会覆盖你现在写的内容，继续？', '覆盖');
    if (!ok) return;
  }

  _outlineBusy = true;
  const slots = $('cmd-slots');
  const btn = slots && slots.querySelector('[data-gen="outline"]');
  if (btn) { btn.disabled = true; btn.textContent = tt('生成中…'); }
  try {
    // 上下文：人设稳定前缀 + 最近几轮 + 他打好的字 + 他挂的东西（见 outlineExtra）。
    //
    // ⚠️ 不带【命中式】世界书：worldbookHits 会写 _wbHold（续期表），
    //    这里调一次就会把正文那趟「这条还能再留两轮」的计数搅乱 ——
    //    那条理由写在 5412 那几行注释里（小说侧当初就踩过）。
    //    常驻条目（pos === 'always'）已经在 sysStable 里，不缺。
    // ⚠️ 不带记忆块：小纲答的是「这一轮演什么」，不是「她记得什么」。
    //    为它重跑一遍 pickMemories（四十多行、含群聊视角分支）不值得，
    //    「之前发生过什么」交给滚动摘要那一行。
    const charT = curChar;
    const P = effSettings(charT, S);
    let wbConst = [];
    try { wbConst = await worldbookConst(curCharId); } catch { wbConst = []; }
    const stable = buildStablePrompt(charT, P, wbConst, '');
    let recent = [];
    try {
      const hist = await buildHistory(curCharId, Math.min(Number(P.contextRounds) || 20, 20));
      recent = hist.map(m => ({ role: m.role, content: m.content }));
    } catch { recent = []; }
    let rolling = '';
    try { rolling = P.longMemory ? String((await getRolling(curCharId)).text || '') : ''; } catch { rolling = ''; }

    const res = await runOutline({
      stable,
      recent,
      userText,
      extra: outlineExtra(rolling),
      api: { apiKey: S.apiKey, baseUrl: S.baseUrl, model: S.model, provider: S.provider }
    });
    if (!res) { toast('小纲没生成出来，原内容没动'); return; }
    cur.arg = res;
    renderCmdSlots();
    syncInput();
    toast('小纲写好了，改完再发');
  } catch (err) {
    console.warn('[outline] 外层兜底：' + ((err && err.message) || err));
    toast('小纲没生成出来，原内容没动');
  } finally {
    _outlineBusy = false;
    const b2 = $('cmd-slots') && $('cmd-slots').querySelector('[data-gen="outline"]');
    if (b2) { b2.disabled = !draftText().trim(); b2.textContent = tt('生成'); }
  }
}

/** 把「他这一轮挂着的东西」拼成一段，给小纲那趟当输入。
 *  只挑【管发生什么】的：方向 / 本轮更改 / 绝对指令。
 *  搜索、图片、小纲自己都不进来 —— 前两个和规划无关，后者是产物。
 *  滚动摘要是「之前发生过什么」，放最后当背景。 */
function outlineExtra(rolling) {
  const lines = [];
  for (const c of pendingCmds) {
    if (c.k === 'outline' || c.k === 'image' || c.k === 'search') continue;
    const arg = String(c.arg || '').trim();
    if (!arg) continue;
    const cfg = cmdCfg(c.k);
    lines.push('- ' + (cfg ? tt(cfg.label) : c.k) + '：' + arg);
  }
  if (hardCmd && String(hardCmd.arg || '').trim()) lines.push('- 绝对指令：' + String(hardCmd.arg).trim());
  if (rolling) lines.push('- 之前发生过（摘要）：' + String(rolling).trim());
  return lines.join('\n');
}
/** 画「上一轮的要求还在延续」那条 chip（没有就整块藏掉） */
/** 当前这个角色还挂着的上一轮要求（换角色之后旧的原样不显示、也不注入） */
function activeCarry() {
  if (!carryOver || !carryOver.arg) return null;
  if (carryOver.charId && carryOver.charId !== curCharId) return null;
  return carryOver;
}

function renderCarryTag() {
  const box = $('carry-tag');
  if (!box) return;
  const cur = activeCarry();
  if (!cur) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  box.classList.remove('hidden');
  // v0.4.2.3 修（截图实证）：前缀以前是【裸文本节点】，和 <b> 一起都不肯收缩，
  //   555px 的内容挤在 386px 的胶囊里 —— overflow:hidden 把 ✕ 整个切到可视区外
  //   （量到 ✕ left=548，胶囊 right=400）：余温既看不见、也点不掉。
  //   现在前缀独立成 .cl，前缀与正文都能省略，✕ 固定不收缩、永远露着。
  box.innerHTML = '<span class="carry-chip">'
    + '<span class="cl">' + esc(tt('上一轮的要求还在延续：')) + '</span>'
    + '<b>' + esc(cur.arg) + '</b>'
    + '<button class="x" id="carry-x" title="' + esc(tt('不再延续')) + '">✕</button></span>';
  const x = $('carry-x');
  if (x) x.onclick = () => cancelCarryOver();
}

/** 点 ✕：这一轮不再带上一轮的要求。
 *  落库那条会打个 cancelled 标记（app.js:7661）。它真正的读者是 restoreTurn（app.js:7678）——
 *  「编辑重发 / 重新生成」时不会把一个已被取消的延续重新挂回输入行。
 *  ⚠️ 别把它读成「防复活」（审计 F4 的原注释就错在这里）：carryOver（app.js:295）是内存变量，
 *  冷启动本来就是 null，全仓也没有任何代码从库里重建它。 */
async function cancelCarryOver() {
  const cur = activeCarry();
  carryOver = null;
  renderCarryTag();
  syncInput();
  if (!cur || !cur.msgId) return;
  try {
    const list = await msgs.list(curCharId, 0, true);
    const m = list.find(x => x.id === cur.msgId);
    if (!m || !Array.isArray(m.tags)) return;
    // ⚠️ 是【标记】而不是删掉这条 tag：消息时间行那个「附加内容」里还要看得到
    //    他这一轮提过什么（那是历史，不该因为取消延续而消失）。
    const tags = m.tags.map(t => (t && t.k === 'direct' && t.arg === cur.arg) ? { ...t, cancelled: true } : t);
    await msgs.add({ ...m, tags });
  } catch { /* 落库失败也不影响这一轮不再延续 */ }
}

/** 把一条旧消息还原回输入框（编辑重发 / 重新思考 / 失败重试共用）。
 *  v0.4.4 修：这三处以前各写一遍、都只回填正文 —— 挂着的功能（联网搜索…）
 *  当场丢掉，表现就是"重新思考之后她就不搜了、标签也没了"。 */
function restoreTurn(m) {
  const inp = $('input');
  if (inp) inp.value = m.content || '';
  pendingImages = (m.images || []).slice();
  pendingNotes = pendingImages.map((_, i) => (m.imageNotes && m.imageNotes[i]) || '');
  // v0.4.2.3 修（审计 F5）：两处调用（编辑重发 / 重新生成）是「把这条消息还原回输入框」，
  //   不是「重置输入区」——
  //   ① 直接赋值会顶掉用户此刻挂在「＋」上的东西；
  //   ② 被 ✕ 取消过的「本轮更改」（tag 上带 cancelled）不该借这条老消息复活。
  const _fromMsg = tagsOf(m).filter(t => t.k !== 'image' && !t.cancelled)
    .map(t => ({ k: t.k, arg: t.arg || '' }));
  pendingCmds = _fromMsg.concat(pendingCmds.filter(c => !_fromMsg.some(f => f.k === c.k)));
  renderAttachPreview();
  renderCmdSlots();
  renderCmdDrawer();
  syncInput();
}

/** 气泡上的「附加内容」：这条消息挂了什么功能、里面写了什么 */
// ============================================================
// 错误卡（v0.5.3.2，清单 §3.1）
// ============================================================
// 以前失败只留两行：⚠ 这条没发出去 + 服务端原文（"API 错误 400: Bad Request"）。
// 那两行告诉他的信息量约等于零：是钱没了、key 错了、还是模型名打错了？
// 现在卡片分三层，从上到下按「他要做什么」排：
//   一句话原因 → 步骤 → 折叠的技术详情（排错用：provider/model/status，
//   绝不含 key 与聊天正文）
// 按钮由 errorkit 的 actions 决定，只放这一步用得上的。
// ⚠️ 她本人不说系统话：错误一律走这张卡，不写进她的气泡。

/** 把用户送到「我的设置 → 接口」，顺手展开 + 聚焦 Key 输入框 */
function openApiSettings() {
  try {
    showView('mine');
    const head = $('api-fold'), wrap = $('api-wrap');
    if (wrap && !wrap.classList.contains('open')) {
      wrap.classList.add('open');
      if (head) head.classList.add('open');
    }
    if (wrap) wrap.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const k = $('s-apikey');
    if (k) { try { k.focus({ preventScroll: true }); } catch { k.focus(); } }
  } catch { /* 送不过去也不该盖住真正的原因 */ }
}

async function copyDiag(e) {
  const txt = diagText(e, { provider: S.provider, model: S.model, baseUrl: S.baseUrl, version: WEB_VERSION_FALLBACK });
  try { await navigator.clipboard.writeText(txt); toast('诊断信息已复制（不含 Key 和聊天内容）'); }
  catch { toast('复制失败，展开「技术详情」长按手动复制', 3600); }
}

const ERR_ACT_NAME = {
  fillkey: '去填 Key', provider: '换接口 / 模型', testconn: '测试连接',
  retry: '重试一次', copy: '复制诊断', recharge: '去哪充值'
};

/**
 * 把一个错误画成卡。
 * @param {Element} bub 占用的那个气泡（.bub）—— addBubble 返回的是 Element
 * @param {any} e 抛出来的错误
 * @param {{onRetry?:Function}} [h]
 */
function paintErrCard(bub, e, h) {
  const info = explain(e);
  const opt = h || {};
  bub.className = 'bub err-bub';
  bub.textContent = '';

  const title = document.createElement('div');
  title.className = 'err-title';
  title.textContent = '⚠ ' + info.title;
  bub.appendChild(title);

  if (info.steps && info.steps.length) {
    const box = document.createElement('div');
    box.className = 'err-steps';
    for (const s of info.steps) {
      const li = document.createElement('div');
      li.className = 'err-step';
      li.textContent = '· ' + s;
      box.appendChild(li);
    }
    bub.appendChild(box);
  }

  const row = document.createElement('div');
  row.className = 'err-btns';
  const acts = (info.actions && info.actions.length) ? info.actions : ['retry', 'copy'];
  for (const a of acts) {
    const b = document.createElement('button');
    // ⚠️ retry-btn 只留给「重试」那一个：e2e 与样式都拿它当"这条卡能重发"的标志，
    //   全部按钮都挂这个类的话 $('.retry-btn') 会数出 2 个。
    b.className = 'err-btn' + (a === 'retry' ? ' retry-btn' : '');
    b.textContent = ERR_ACT_NAME[a] || a;
    b.onclick = () => {
      if (a === 'retry') { if (opt.onRetry) opt.onRetry(); }
      else if (a === 'fillkey' || a === 'provider' || a === 'recharge' || a === 'testconn') openApiSettings();
      else if (a === 'copy') copyDiag(e);
    };
    row.appendChild(b);
  }
  bub.appendChild(row);

  // 技术详情默认折叠，原文一个字不改 —— 排错全靠它。
  if (info.detail) {
    const det = document.createElement('details');
    det.className = 'err-more';
    const sm = document.createElement('summary');
    sm.textContent = '技术详情';
    const pre = document.createElement('div');
    pre.className = 'err-detail';
    pre.textContent = info.detail.slice(0, 500);
    det.appendChild(sm); det.appendChild(pre);
    bub.appendChild(det);
  }
}

async function showTurnTags(id) {
  const all = await msgs.list(curCharId, 0, true);
  const m = all.find(x => x.id === id);
  if (!m) return;
  const tags = tagsOf(m);
  if (!tags.length) return;
  const rows = tags.map(t => {
    const cfg = cmdCfg(t.k);
    // 审计 F12：标签写的是「我搜了」，skipped 才是「我本来要搜、没搜成」
    const mark = t.skipped ? ' <i>' + tt('（没搜成）') + '</i>' : '';
    return '<div class="tt-row"><b>' + esc(cfg ? tt(cfg.label) : t.k) + mark + '</b>'
      + '<div>' + (t.arg ? esc(t.arg) : '<i>' + tt('（没填内容）') + '</i>') + '</div></div>';
  }).join('');
  await infoBox(tt('这一轮的附加内容'), rows);
}

/**
 * 只读弹层：复用 #modal，临时把「取消」藏起来（confirmBox 会自己设回来）。
 *
 * v0.5.3.2：第三个参数 onMount(root, close) 给"弹层里还要能点"的内容用
 * （比如记忆来源里那句「回聊天里看看」）。不给它就没法在内容里挂事件 ——
 * 函数返回的 Promise 要等弹层关掉才 resolve，那时候绑已经晚了。
 */
function infoBox(title, html, onMount) {
  return new Promise(resolve => {
    const box = $('modal');
    $('modal-title').textContent = title;
    $('modal-text').innerHTML = html;
    $('modal-ok').textContent = tt('知道了');   // 审计 F20：硬编码中文在英文界面下不翻
    $('modal-cancel').classList.add('hidden');
    box.classList.remove('hidden');
    const close = () => {
      box.classList.add('hidden');
      $('modal-cancel').classList.remove('hidden');
      $('modal-ok').onclick = null;
      resolve(true);
    };
    $('modal-ok').onclick = close;
    if (typeof onMount === 'function') {
      try { onMount($('modal-text'), close); } catch { /* 挂不上不影响看内容 */ }
    }
  });
}

/**
 * 「这一轮用了什么」（v0.5.1.1）：把当时的注入快照摊开。
 *
 * 纯展示，不发请求、不花 token。能回答的问题：她这一轮到底知不知道自己搬过家、
 * 那条世界书命中没有、剧情卡停在哪一拍。在这之前这些都只能靠回复反推。
 */
/** @param {any} inj @param {any} [host] 给了就把内容画进它，不给就弹 #modal（手机端一直走后者） */
async function showInj(inj, host) {
  if (!inj) {
    // v0.5.6.1：版本表里【这一版】没有记录。以前这里静默 return ——
    // 点下去什么都不发生，看着像按钮坏了。现在说清楚它为什么是空的。
    const empty0 = '<p class="hint-text">'
      + esc(tt('这一版没有写入记录 —— 它是在「每个版本各记一份」之前生成的。切回最新那一版还能看到。'))
      + '</p>';
    // R4：宿主由调用方给（桌面端右栏）。给了就只渲染，不碰 #modal ——
    // 手机端不传 host，行为与改造前完全一致。
    if (host) { host.innerHTML = empty0; return; }
    const box0 = $('modal');
    $('modal-title').textContent = tt('这一轮用了什么');
    $('modal-text').innerHTML = empty0;
    $('modal-ok').textContent = tt('知道了');
    $('modal-cancel').classList.add('hidden');
    box0.classList.remove('hidden');
    const close0 = () => {
      box0.classList.add('hidden');
      $('modal-cancel').classList.remove('hidden');
      $('modal-ok').onclick = null;
    };
    $('modal-ok').onclick = close0;
    return;
  }
  const secs = [];
  const sec = (title, rows) => {
    if (!rows || !rows.length) return;
    // 计数括注单独过一遍 tt：'剧情方向（2）' 这种「标题+数字」拼出来的串，
    // 兜底扫文本节点只能整串查表，永远查不到（英文下会留一对全角括号）。
    secs.push('<h4 class="inj-h">' + esc(tt(title)) + esc(tt('（' + rows.length + '）')) + '</h4>'
      + rows.map(t => '<div class="inj-row">' + esc(t) + '</div>').join(''));
  };
  // ---- Psyche v1（0.5.3.6）：这一轮她心里那层 ----
  // 放在最前面：用户点进来最想知道的通常是「她怎么想的那句」，而不是「注入了哪条记忆」。
  // 这里显示的是【这一轮没写出来】的内容 —— 它不是聊天记录的一部分，只是判断的痕迹。
  const psy = inj.psy;
  // ⚠️ 外层条件里必须有 psy.gl。
  //    判断层给了 goal 却没给 reading（很正常：她这一轮没读懂，但知道自己要干什么），
  //    只判 rd 的话整块都不显示 —— 用户翻「这一轮用了什么」正好什么都看不到。
  if (psy && (psy.rd || psy.gl || (psy.wd && psy.wd.length))) {
    const rows = [];
    if (psy.rd) rows.push('<div class="inj-row">' + esc(tt('角色从这一下里读到的：')) + esc(psy.rd) + '</div>');
    // 这一轮她想干什么 / 多急 / 卡在哪（v0.5.7.1）。
    // 这三样从 0.5.3.6 起就一直在算，但从来没进过 inj，所以「她为什么一直问同一件事」
    // 查了很久都没有落点 —— 翻面板只能看见「她怎么读的」和「她打算怎么做」，看不见「她想要什么」。
    if (psy.gl) {
      rows.push('<div class="inj-row">' + esc(tt('这一轮角色想：')) + esc(psy.gl)
        + (Number(psy.ur) >= 0.6 ? esc(tt('（很急）')) : '')
        + (psy.by ? ' —— ' + esc(tt('但 ')) + esc(psy.by) : '') + '</div>');
    }
    if (psy.mv) rows.push('<div class="inj-row">' + esc(tt('这一轮角色打算：')) + esc(tt(MOVE_NAME[psy.mv] || psy.mv)) + '</div>');
    if (psy.cb) rows.push('<div class="inj-row">' + esc(tt('可以主动提起的旧事：')) + esc(psy.cb) + '</div>');
    secs.push('<h4 class="inj-h">' + esc(tt('这一轮角色心里')) + '</h4>' + rows.join(''));
    if (psy.wd && psy.wd.length) {
      secs.push('<h4 class="inj-h">' + esc(tt('角色没说出口的')) + esc(tt('（' + psy.wd.length + ' 条）')) + '</h4>'
        + psy.wd.map(t => '<div class="inj-row">「' + esc(t) + '」</div>').join(''));
    }
  }
  // ---- 活人感 v2：这一轮的独白原文 ----
  // 判断层（上面那块）是 JSON 归一后的摘要；这里是【她自己写下来的那几句话】。
  // 分开显示的原因是排查时问法不同：「她打算怎么应付」看上面，「她脑子里到底过了什么」看这里。
  if (inj.inner) {
    const il = String(inj.inner).split('\n').map(x => x.trim()).filter(Boolean);
    if (il.length) {
      secs.push('<h4 class="inj-h">' + esc(tt('角色脑子里')) + '</h4>'
        + il.map(t => '<div class="inj-row">' + esc(t) + '</div>').join(''));
    }
  }
  // ---- 活人感 v2：她这一轮本来在做的事 ----
  // 它每轮都在提示词里，而且是【按钟点推】的 —— 钟点错一格，她就会写出
  // 「中午在被窝里」那种开头。放在「她脑子里」后面：先看她怎么想的，再看她站在哪儿。
  //
  // v0.5.8.4：
  // ① 标题「她本来在做」→「角色本来在做」：角色可能是男性（软件里本来就有他/她/TA/它四档），
  //    弹窗上写死「她」等于替所有角色认了性别。
  // ② 下面那行小字：用户的原话是「软件里也看不到相关的也改不了」。改，是设置页的事；
  //    这一句补的是「它从哪来」—— 不然他下次换个角色又得重问一遍。
  // ③ 「角色此刻」那一格：判断层从聊天记录里提取的位置。和上面那格并排，
  //    就是因为这两格打架正是这一版要治的病（她站着、上面那格说躺着）。
  if (inj.life) {
    secs.push('<h4 class="inj-h">' + esc(tt('角色本来在做')) + '</h4>'
      + '<div class="inj-row">' + esc(String(inj.life)) + '</div>'
      + '<i class="inj-why">' + esc(tt('这是软件按时段配的处境，不是角色卡的设定。要改去「角色自己的生活」。')) + '</i>');
  }
  // —— 「你这会儿的样子」（0.5.8.4 / 0.5.8.10 扩成五槽）——
  // 三种状态必须分开显示，因为它们看起来一样、原因完全不同：
  //   ① 有五槽 → 状态卡片记成了（每轮一个小请求，不挂 v2）
  //   ② 只有 40 字那一句 → 卡片没记成，判断层兜底的（v2 开着才有）
  //   ③ 明说「没记成」→ 请求超时 / 没连上 / 格式不对。不写出来，用户会读成「她又忘了」，
  //      然后去改提示词、改角色卡，而真正该看的是网络。
  if (inj.pose || inj.poseFail) {
    const rows = [];
    if (inj.pose) {
      rows.push('<div class="inj-row">' + esc(String(inj.pose)) + '</div>');
      if (inj.poseSrc === 'now') {
        rows.push('<i class="inj-why">' + esc(tt('这一轮是判断层顺手记的（状态卡片没记成）。')) + '</i>');
      }
    }
    if (inj.poseFail) {
      rows.push('<i class="inj-why">' + esc(tt('这一轮没记成 —— 请求超时或没连上，不是角色忘了。')) + '</i>');
    }
    secs.push('<h4 class="inj-h">' + esc(tt('角色此刻')) + '</h4>' + rows.join(''));
  }
  if (inj.arc) {
    const ai = (Number(inj.arc.i) || 0) + 1;
    const an = Number(inj.arc.n) || 1;
    // 拍号是「固定词+数字」拼的，走 tt 的模式表；拍名放成独立节点 ——
    // 不然两者粘在一个文本节点里（'…第 1/2 拍（试探）'）谁都查不到翻译。
    secs.push('<h4 class="inj-h">' + esc(tt('剧情卡')) + '</h4><div class="inj-row">'
      + esc((inj.arc.title ? inj.arc.title + ' · ' : '') + tt('第 ' + ai + '/' + an + ' 段'))
      + (inj.arc.beat ? '<i class="inj-why">' + esc(inj.arc.beat) + '</i>' : '')
      + '</div>');
  }
  // ---- 长期记忆（记忆 OS §5.4）----
  // 每一条都说清三件事：为什么进来（why）、占多少 token、来源是哪条消息。
  // 下面「没进来的」是这份清单的另一半 —— 被挤掉的记忆必须看得见，
  // 否则用户只会觉得"她怎么又忘了"，永远找不到原因。
  const memArr = Array.isArray(inj.mem) ? inj.mem : [];
  if (memArr.length) {
    const tk = Number(inj.memTk) || 0;
    const cap = Number(inj.memLimit) || 0;
    secs.push('<h4 class="inj-h">长期记忆（' + memArr.length + ' 条'
      + (tk ? '，约 ' + tk + ' token' : '') + (cap && memArr.length >= cap ? '，条数已满' : '') + '）</h4>'
      + memArr.map(x => {
        const kindName = MEMORY_KIND_NAME[x.kind] || '';
        const scopeName = (x.scope && x.scope !== 'character') ? (MEMORY_SCOPE_NAME[x.scope] || '') : '';
        // 每段各自过一遍 tt：这一段是「类型 · 作用域 · 为什么 · 约 N token」拼起来的
        // 整串，兜底扫文本节点只能整串查表，拼起来的串永远查不到（英文下会留一块中文）。
        const tag = [tt(kindName), tt(scopeName)].filter(Boolean).join(' · ');
        const tkTxt = Number(x.tk) ? '约 ' + x.tk + ' token' : '';
        const note = [tag, tt(x.why), tt(tkTxt)].filter(Boolean).join(' · ');
        const src = (Array.isArray(x.src) ? x.src : [])[0];
        return '<div class="inj-row">'
          + (x.key ? '<b class="inj-key">' + esc(x.key) + '</b> ' : '')
          + esc(x.t)
          + (note ? '<i class="inj-why">' + esc(note) + '</i>' : '')
          + (x.needsSplit ? '<i class="inj-why">（这条包含不止一件事，建议去记忆页拆开）</i>' : '')
          + (src ? ' <button class="inj-src" data-src="' + esc(src) + '">看原话</button>' : '')
          + '</div>';
      }).join(''));
  }
  const dropArr = Array.isArray(inj.memDrop) ? inj.memDrop : [];
  if (dropArr.length) {
    // 五条以内直接展开：用户点进来通常就是为了弄清"她怎么又忘了"，
    // 还要再点一次才看得见原因，等于把答案关在抽屉里。
    secs.push('<details class="inj-more"' + (dropArr.length <= 5 ? ' open' : '') + '><summary>没进来的（' + dropArr.length + ' 条）</summary>'
      + dropArr.map(x => '<div class="inj-row dim">' + esc(x.t)
          + '<i class="inj-why">' + esc(x.why || '') + '</i></div>').join('')
      + '</details>');
  }
  sec('剧情方向', inj.plot);
  sec('本轮更改', inj.dir);
  sec('世界书 · 命中', inj.wb);
  sec('世界书 · 常驻', inj.wbC);
  const html = (secs.length ? secs.join('') : '<p class="hint-text">这一轮除了人设和聊天记录，什么附加内容都没注入。</p>')
    + '<p class="hint-text">人设、聊天记录、滚动摘要每轮都在，这里不逐条列。</p>';
  // ── R4：宿主模式 ──
  // 内容部分到这里就结束了；下面全是「装进 #modal」的装箱逻辑。
  // 桌面端传了 host 就跳过装箱，只把内容放进去 —— 右栏不需要弹窗、
  // 不需要「知道了」按钮，也就不需要那条 close()。
  if (host) {
    host.innerHTML = html;
    host.querySelectorAll('.inj-src').forEach(b => {
      b.onclick = () => jumpToMsg(b.dataset.src);
    });
    return;
  }
  // 这里不用 infoBox：它只在点「知道了」时 resolve，而「看原话」要把弹层关掉再跳，
  // 走 infoBox 的话那个 promise 会永远悬着（调用方还 await 着它）。
  const box = $('modal');
  $('modal-title').textContent = tt('这一轮用了什么');
  $('modal-text').innerHTML = html;
  $('modal-ok').textContent = tt('知道了');
  $('modal-cancel').classList.add('hidden');
  box.classList.remove('hidden');
  const close = () => {
    box.classList.add('hidden');
    $('modal-cancel').classList.remove('hidden');
    $('modal-ok').onclick = null;
    $('modal-text').querySelectorAll('.inj-src').forEach(b => { b.onclick = null; });
  };
  $('modal-ok').onclick = close;
  // 每条记忆的「看原话」—— 跳到当时那句话。归档/旁支/已删的找不到就直说，绝不静默。
  $('modal-text').querySelectorAll('.inj-src').forEach(b => {
    b.onclick = () => { const id = b.dataset.src; close(); jumpToMsg(id); };
  });
}

/**
 * 「她心里的账」（0.5.7.2）—— 她长期记着的条目，逐条可删。
 *
 * 为什么需要这个面板：「这一轮用了什么」显示的是 turnInj 快照，而 beliefs / secrets
 * 【从来没有进过那个快照】—— 面板里连一节都找不到。用户遇到「她认定了一件我没说过的
 * 事，之后每轮都绕着它走」时，在世界书、记忆、聊天原文里都查不到它，界面上也看不见，
 * 于是完全无解。而 psychePrompt 每轮都把这两段当"她确信的事实"喂进提示词，
 * 判断层再把它们当前提继续推理 —— 自我强化，越绕越紧。
 *
 * ⚠️ 删的是 psyche:<charId> 本身，不是那条消息的 inj 快照。
 *    快照记的是"那一轮当时给了什么"，是历史；改它既不会影响 psyche，
 *    还等于篡改排查证据。
 * ⚠️ 匹配必须精确 ===，不能借用 findItem / sameThing：
 *    那两个是「双向 includes + 4 字下限」，「那杯茶」会把「那杯茶我掺了东西」
 *    一并命中。读的时候那叫自愈，删的时候那叫误删。
 * ⚠️ 直接改 raw 里那一个数组再写回，不经过 normalizePsyche ——
 *    归一化会重排/合并条目，用户点的是哪一条就该只删哪一条。
 * @param {any} m 长按的那条消息（群聊要靠它的 speakerId 找到对应那个人的 psyche）
 */
/** @param {any} m @param {any} [host] 给了就把内容画进它，不给就弹 #modal（手机端一直走后者） */
async function showPsycheLedger(m, host) {
  const gid = curCharId;
  if (!gid) return;
  // 群聊是每人一份状态（'psyche:<组id>:<成员id>'，见 send() 里那处），别读成主角色的。
  const key = (isGroup(curChar) && m && m.speakerId)
    ? ('psyche:' + gid + ':' + m.speakerId)
    : ('psyche:' + gid);
  let raw = null;
  try { raw = await kv.get(key, null); } catch { raw = null; }
  const p = normalizePsyche(raw);

  // 只列【长期】那几类。情绪/身体/火气是按轮次衰减的，删它们没意义 ——
  // 真正会「绕不出去」的是这几张只增不减的清单。
  const GROUPS = [
    { f: 'beliefs', t: '角色认定的事' },
    { f: 'secrets', t: '角色瞒着的事' },
    { f: 'boundaries', t: '角色的底线' },
    { f: 'grudges', t: '角色还没消的气' },
    { f: 'openLoops', t: '角色还没问出口的' }
  ];
  const secs = [];
  for (const g of GROUPS) {
    const list = Array.isArray(p[g.f]) ? p[g.f].filter(x => x && x.t) : [];
    if (!list.length) continue;
    secs.push('<h4 class="inj-h">' + esc(tt(g.t)) + esc(tt('（' + list.length + ' 条）')) + '</h4>'
      + list.map(x => '<div class="inj-row led-row">'
        + '<span class="led-t">' + esc(x.t) + '</span>'
        + '<button class="led-x" data-f="' + esc(g.f) + '" data-t="' + esc(x.t) + '">×</button>'
        + '</div>').join(''));
  }

  const ledHtml = (secs.length
    ? secs.join('')
    : '<p class="hint-text">' + esc(tt('角色心里现在什么都没记着。')) + '</p>')
    + '<p class="hint-text">' + esc(tt('删掉一条，角色以后就不会再主动想起这件事 —— 只影响角色心里的状态，聊天记录不动。')) + '</p>';

  // ── R4：宿主模式（桌面端右栏）──
  // 和 showInj 一样：内容是内容，装箱是装箱。有 host 就不碰 #modal。
  // ⚠️ 删一条之后要重渲染到【同一个 host】—— 忘了传 host 会把右栏的内容
  //    塞进弹窗里，用户点了 × 结果屏幕中间冒出一个框。
  if (host) {
    host.innerHTML = ledHtml;
    host.querySelectorAll('.led-x').forEach(b => {
      b.onclick = async () => {
        const field = b.dataset.f;
        const target = b.dataset.t;
        let cur = null;
        try { cur = await kv.get(key, null); } catch { cur = null; }
        if (!cur || typeof cur !== 'object') return;
        if (Array.isArray(cur[field])) {
          cur[field] = cur[field].filter(x => (typeof x === 'string' ? x : (x && x.t)) !== target);
        }
        try { await kv.set(key, cur); } catch (e) { toast('删不掉：' + ((e && e.message) || e)); return; }
        toast(tt('删掉了'));
        if (host.isConnected) await showPsycheLedger(m, host);
      };
    });
    return;
  }

  const box = $('modal');
  $('modal-title').textContent = tt('角色心里的账');
  $('modal-text').innerHTML = ledHtml;
  $('modal-ok').textContent = tt('知道了');
  $('modal-cancel').classList.add('hidden');
  box.classList.remove('hidden');
  const close = () => {
    box.classList.add('hidden');
    $('modal-cancel').classList.remove('hidden');
    $('modal-ok').onclick = null;
    $('modal-text').querySelectorAll('.led-x').forEach(b => { b.onclick = null; });
  };
  $('modal-ok').onclick = close;

  $('modal-text').querySelectorAll('.led-x').forEach(b => {
    b.onclick = async () => {
      const field = b.dataset.f;
      const target = b.dataset.t;
      // ⚠️ 重新读一次再改（不是用上面那份 raw）：
      //    面板开着的时候生成可能刚跑完，那份 raw 已经旧了 —— 拿旧的写回去会把
      //    这一轮新写进去的条目一起冲掉。
      let cur = null;
      try { cur = await kv.get(key, null); } catch { cur = null; }
      if (!cur || typeof cur !== 'object') { close(); return; }
      if (Array.isArray(cur[field])) {
        // 兼容老数据：条目可能是裸字符串，也可能是 { t, at, conf, … }。
        cur[field] = cur[field].filter(x => (typeof x === 'string' ? x : (x && x.t)) !== target);
      }
      try { await kv.set(key, cur); } catch (e) { toast('删不掉：' + ((e && e.message) || e)); return; }
      close();
      toast(tt('删掉了'));
      // 重新打开：让用户看见删掉以后的样子，而不是面板突然消失。
      await showPsycheLedger(m);
    };
  });
}

// ── R4：桌面端右栏的面板请求 ─────────────────────────────
// 桌面端只负责两件事：「打开哪个面板」和「渲染到哪」。取数和渲染留在这里 ——
// turnInjOf 吃的是完整消息对象（含 variants / vIdx / inj），而桌面端从
// mxj.messages() 只拿得到 {id, role, text, ts}，它根本拿不到 inj。
//
// ⚠️ host 可能已经 detach（用户在这两步之间切走了面板）——
//    往一个不在文档里的节点写东西不会报错，但也不会有任何人看见，
//    所以每次 await 之后都要重新判 isConnected。
window.addEventListener('mxj:rail-inj', async (/** @type {CustomEvent} */ e) => {
  const d = (e && e.detail) || {};
  if (!d.host || !d.host.isConnected || !d.msgId) return;
  let all = [];
  try { all = await curMsgs(d.charId || curCharId); } catch (err) { all = []; }
  const mm = all.find(x => x.id === d.msgId);
  if (!d.host.isConnected) return;
  if (!mm) {
    // 判据 P11：看的那条被删了要如实说，不能留一个空白面板
    d.host.innerHTML = '<p class="hint-text">' + esc(tt('这条已经不在了 —— 可能归档了，或者在另一条线上。')) + '</p>';
    return;
  }
  await showInj(turnInjOf(mm), d.host);
});

window.addEventListener('mxj:rail-ledger', async (/** @type {CustomEvent} */ e) => {
  const d = (e && e.detail) || {};
  if (!d.host || !d.host.isConnected || !d.msgId) return;
  let all = [];
  try { all = await curMsgs(d.charId || curCharId); } catch (err) { all = []; }
  const mm = all.find(x => x.id === d.msgId);
  if (!d.host.isConnected) return;
  if (!mm) {
    d.host.innerHTML = '<p class="hint-text">' + esc(tt('这条已经不在了 —— 可能归档了，或者在另一条线上。')) + '</p>';
    return;
  }
  await showPsycheLedger(mm, d.host);
});

/** 滚到某条消息并闪一下；不在当前画面里（归档 / 另一条线 / 已删）就说清楚 */
function jumpToMsg(id) {
  if (!id) return;
  let el = null;
  try { el = document.querySelector('#messages .msg[data-id="' + CSS.escape(id) + '"]'); } catch { el = null; }
  if (!el) { toast(tt('那条已经不在这一屏（可能归档了，或在另一条线上）')); return; }
  try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch { el.scrollIntoView(); }
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1600);
}

/** 选图（v0.4.4：从输入行挪进「＋」抽屉，逻辑与原来一致） */
async function pickImages() {
  const f = document.createElement('input');
  f.type = 'file'; f.accept = 'image/*'; f.multiple = true;
  f.onchange = async () => {
    if (_pickingImages) { toast(tt('上一批图片还在处理，稍等一下')); return; }
    _pickingImages = true;
    try {
      // 先攒在局部数组里，读完再一次性并入。
      // 直接往 pendingImages 里 push 的话：压缩到一半时点发送，send() 会把
      // pendingImages 整个换成新数组，后面几张图就 push 进了"下一批"——
      // 既不跟着这条消息发出去，又赖在输入框附件区。
      const imgs = [], notes = [];
      for (const file of f.files) {
        const raw = await fileToDataUrl(file);
        const small = await compressImage(raw, 1024, 0.8);
        imgs.push(small); notes.push('');
      }
      pendingImages.push(...imgs);
      pendingNotes.push(...notes);
      renderAttachPreview();
      renderCmdDrawer();
    } catch (err) {
      toast('图片处理失败：' + ((err && err.message) || err));
    } finally {
      _pickingImages = false;
    }
  };
  f.click();
}

// ================= 头像裁剪 =================
let cropImg = null, cropScale = 1, cropX = 0, cropY = 0, cropBase = 1, cropSize = 300;
let cropTarget = 'char';   // 'char' = 角色头像，'me' = 我的头像，'group' = 群头像
let cropGroupId = '';     // cropTarget === 'group' 时，存到哪个群

function openCropper(dataUrl, target = 'char', gid = '') {
  cropTarget = target;
  cropGroupId = gid || '';
  const img = new Image();
  img.onload = () => {
    cropImg = img;
    const stage = $('crop-stage');
    const size = Math.max(200, Math.min(window.innerWidth - 60, 330));
    cropSize = size;
    stage.style.width = size + 'px';
    stage.style.height = size + 'px';
    const cv = $('crop-canvas');
    cv.width = size * 2;      // 2 倍分辨率，输出更清晰
    cv.height = size * 2;
    // 基准缩放：让图片短边正好填满裁剪框
    cropBase = Math.max(size / img.width, size / img.height);
    cropScale = 1; cropX = 0; cropY = 0;
    $('crop-zoom').value = 100;
    drawCrop();
    showView('crop');
  };
  img.onerror = () => toast('图片读取失败，换一张试试');
  img.src = dataUrl;
}

function cropGeom() {
  const sc = cropBase * cropScale;
  const w = cropImg.width * sc, h = cropImg.height * sc;
  return { w, h, x: (cropSize - w) / 2 + cropX, y: (cropSize - h) / 2 + cropY };
}

function clampCrop() {
  const { w, h } = cropGeom();
  const mx = Math.max(0, (w - cropSize) / 2);
  const my = Math.max(0, (h - cropSize) / 2);
  cropX = Math.max(-mx, Math.min(mx, cropX));
  cropY = Math.max(-my, Math.min(my, cropY));
}

function drawCrop() {
  if (!cropImg) return;
  const cv = $('crop-canvas');
  const ctx = cv.getContext('2d');
  const k = cv.width / cropSize;
  ctx.clearRect(0, 0, cv.width, cv.height);
  const g = cropGeom();
  ctx.drawImage(cropImg, g.x * k, g.y * k, g.w * k, g.h * k);
}

function getCroppedDataUrl() {
  const cv = $('crop-canvas');
  const out = document.createElement('canvas');
  out.width = 256; out.height = 256;
  out.getContext('2d').drawImage(cv, 0, 0, cv.width, cv.height, 0, 0, 256, 256);
  return out.toDataURL('image/jpeg', 0.9);
}

function bindCropDrag() {
  const stage = $('crop-stage');
  let drag = null;
  stage.addEventListener('pointerdown', (e) => {
    if (!cropImg) return;
    drag = { x: e.clientX, y: e.clientY, ox: cropX, oy: cropY };
    try { stage.setPointerCapture(e.pointerId); } catch {}
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag) return;
    cropX = drag.ox + (e.clientX - drag.x);
    cropY = drag.oy + (e.clientY - drag.y);
    clampCrop(); drawCrop();
  });
  const stop = () => { drag = null; };
  stage.addEventListener('pointerup', stop);
  stage.addEventListener('pointercancel', stop);
  stage.addEventListener('pointerleave', stop);

  $('crop-zoom').oninput = (e) => {
    cropScale = Number(e.target.value) / 100;
    clampCrop(); drawCrop();
  };
}

// ================= 角色编辑 =================
async function openCharEdit(id, presetKey) {
  editingId = id;
  const c = id ? allChars.find(x => x.id === id) : null;
  const preset = presetKey ? getPreset(presetKey) : null;
  editPresetKey = presetKey || null;

  $('edit-title').textContent = c ? '编辑角色' : '新建角色';
  $('e-name').value = c?.name || preset?.name || '';
  $('e-greeting').value = c?.greeting || preset?.greeting || '';
  $('e-persona').value = c?.persona || preset?.persona || getPreset('blank').persona;
  editingAvatar = c?.avatar || null;

  const av = $('e-avatar-prev');
  if (editingAvatar) av.innerHTML = `<img src="${esc(editingAvatar)}" style="width:100%;height:100%;object-fit:cover">`;
  else av.textContent = '🎎';

  // 参数：已有角色读它自己的；新建角色 = 全局兜底 ← 预设推荐值
  const P = c
    ? effSettings(c, S)
    : Object.assign({}, PARAM_DEFAULTS, pickCharParams(S), preset?.params || {});

  $('e-temp').value = P.temperature;
  // 两位小数并去掉末尾的 0：1.25 显示「1.25」，1.1 显示「1.1」。
  // 原来固定 toFixed(1) 会把 1.25 显示成 1.3，和滑条实际值对不上。
  $('e-v-temp').textContent = String(Number(Number(P.temperature).toFixed(2)));
  $('e-maxtok').value = P.maxTokens;
  $('e-v-maxtok').textContent = P.maxTokens;
  $('e-ctx').value = P.contextRounds;
  $('e-v-ctx').textContent = P.contextRounds;
  $('e-delay').value = P.typingDelay;
  $('e-v-delay').textContent = Number(P.typingDelay).toFixed(1) + 'x';
  // ⚠️ v0.5.9.4：这里原来写的是 P.verbosity（生效值 = 角色值 or 全局值）。
  //    配上保存时「无条件写」就成了一个静默陷阱：用户从没设过这个角色的回复长度，
  //    只是打开编辑页看了一眼再点保存，全局值就被固化到角色身上 —— 之后改全局，它不动。
  //    现在读角色【自己】的键：没有就留空 = 跟随全局。
  $('e-verbosity').value = (c && c.verbosity) || '';
  if ($('e-epic-chain')) $('e-epic-chain').value = String(Number(P.epicChain) || 0);
  $('e-split').checked = !!P.splitMessages;
  $('e-hesit').checked = !!P.hesitation;
  $('e-showtyping').checked = P.showTyping !== false;   // 老角色没这个键，按默认开着算
  $('e-longmem').checked = !!P.longMemory;
  $('e-allow-edit-mine').checked = !!P.allowEditMine;
  // 这里显示的是「她记住的事」，内容按角色走，和全局的节奏参数无关
  await renderCharMem(editingId);   // P 里没有 id（settings 不含这个字段）
  $('e-override-global').checked = false;   // 每次打开都重置，避免手滑把别人也覆盖了

  // 「他的设定 / 他的居处」（v1.21.47）：角色级，各人一份。
  // 还没设过的角色（老数据、或迁移没赶上）显示全局那份 —— 那是它实际生效的值，
  // 不给她看空框（真生效的是 persona.js 里 char.myProfile ?? s.myProfile）。
  $('e-mine').value = (c && c.myProfile !== undefined) ? c.myProfile : (S.myProfile || '');
  $('e-home').value = (c && c.myEnv !== undefined) ? c.myEnv : (S.myEnv || '');
  // 「后来补的设定」（v0.5.3）：只存角色级，不回落全局 —— 它是这个角色身上发生的事
  $('e-canon').value = String((c && c.canonExtra) || '');
  // 「她怎么看你」（v0.5.2）：她那一侧的认知。和上面两份不同 —— 这里【不回落全局】，
  // 空就是空（= 她不知道），因为全局那份是"我的自我描述"的模板，不是"她怎么看我"。
  $('e-useraddr').value = (c && c.userAddress) || '';
  $('e-userperc').value = (c && c.userPerception) || '';
  $('e-userknow').value = (c && c.userKnowledge) || '';
  $('e-useratt').value = (c && c.userAttitude) || '';
  refreshEditMineBrief();
  refreshEditAddrBrief();
  // 人设 / 开场白现在也是入口行（v1.21.58），角标同样要跟着刚填进去的值走
  refreshCharTextBriefs();

  renderFreqRow('e-kao-freq', 'e-kao-freq-brief', P.kaomojiFreq, v => { $('e-kao-freq').dataset.v = v; });
  renderFreqRow('e-emoji', 'e-emoji-brief', P.emojiFreq, v => { $('e-emoji').dataset.v = v; });
  $('e-reasoning').dataset.v = P.reasoningEffort;
  renderSeg('e-reasoning', REASONING_PRESETS, P.reasoningEffort, v => { $('e-reasoning').dataset.v = v; });
  // ⚠️ 三态：绕开 P 直接读角色自己的字段（v1.21.36 修，复审 #3）。
  //
  // 起因（真实端到端实测）：descLevel 是 CHAR_KEYS 成员，而 effSettings 是【角色值优先】，
  // 本 app 建出来的角色【都有】descLevel 字段（pickCharParams 会把全局复制进角色）——
  // 于是设置页改全局 = 对这些角色【零效果】，可 toast 却承诺"下一条回复生效"。
  // 实测：全局改成 off，角色 u1 自己的仍是 mid，再发一条毫无变化。
  //
  // 与 detailDrive 保持同构（那边 v1.21.32 就修好了三态）。
  const descV = (c && c.descLevel) ? c.descLevel : 'global';
  editDesc = descV;
  $('e-desc').dataset.v = descV === 'global' ? 'global' : descV;
  renderSeg('e-desc', DESC_PRESETS, $('e-desc').dataset.v, v => { $('e-desc').dataset.v = v; editDesc = v; });
  // 描写详细程度（v1.21.31）：三态 —— 'global'（跟随全局）/ 'off' / 'low' / 'mid' / 'high' / 'max'。
  // 与上面的 descLevel 完全并列，互不覆盖。
  // ⚠️ 必须绕开 P，直接读【角色自己】的字段（v1.21.32 修，复审 #4）。
  //
  // 起因：effSettings 会把【全局值】填进角色没设过的键 → P.detailDrive 永远非空 →
  // 三态判断恒为"角色自己的选择" → 用户【只要点一次保存】（哪怕只改名字）
  // 就把 detailDrive 写进角色 → 「跟随全局」链【永久切断】。
  // 实测：全局=max 时新建角色，编辑页直接显示「极详」，保存后落库。
  //
  // 同段的 searchPolicy(4741) / clockPolicy(4745) 就是直接读 c.xxx 的 —— 这里照做。
  const driveV = (c && c.detailDrive) ? c.detailDrive : 'global';
  editDrive = driveV;
  $('e-drive-brief').textContent = driveLabel(driveV);
  $('e-drive').onclick = () => openDrivePicker(driveV, v => {
    if (v === null) return;              // 取消
    editDrive = v;
    $('e-drive-brief').textContent = driveLabel(v);
  }, true);                              // allowGlobal：角色页多给一个「跟随全局」
  // 叙事视角（v1.21.48）：原来是一个开关，现在是 关 / L1 / L2 / L3 / L4 五档。
  //
  // ⚠️ 老数据【不做写库迁移】，读的时候现推：
  //    povLock === true  → L1（就是原来那段提示词，逐字一样）
  //    其它（false / 没这个键）→ ''（不注入任何视角段落，也就是旧版的行为）
  //    这里最容易错：把 false 也映射成 L1 会【给 7 个关着锁的角色加上约束】，
  //    那是改行为，不是兼容。所以关闭档必须留着。
  // ⚠️ 直接读【角色自己的】字段，不要读 P —— 这是 v1.21.48 实测踩到的坑：
  // P 是 effSettings 的合并结果，而全局 DEFAULTS 里现在就有 povStyle:''，
  // 于是老角色自己的 povLock=true 永远被那个全局空串盖掉，编辑页一律显示「关」。
  // 同一个坑 descLevel / detailDrive 都踩过（见下面那段注释，这里是第三次）。
  const povKey = (c && POV_STYLE_PRESETS.some(x => x.value === c.povStyle)) ? c.povStyle
    : ((c && c.povLock) ? 'L1' : '');
  $('e-pov').dataset.v = povKey;
  const renderPovNote = (k) => {
    const p = POV_STYLE_PRESETS.find(x => x.value === k) || POV_STYLE_PRESETS[0];
    $('e-pov-note').innerHTML = p.note;
  };
  renderPovNote(povKey);
  renderSeg('e-pov', POV_STYLE_PRESETS, povKey, v => {
    $('e-pov').dataset.v = v;
    renderPovNote(v);
  });

  // 风格卡（v0.5.3.2 · 清单 §7.3）：样例段落 + 禁用词。
  // ⚠️ 直接读角色自己的字段（c.styleCard），不走 P —— 理由同上面 povStyle 那段。
  {
    const sc = normalizeStyleCard(c && c.styleCard);
    $('e-stylesample').value = sc.sample;
    $('e-styleban').value = sc.ban.join('\n');
  }

  // 「表达预设」（v1.21.48）：陪伴 / 作家，点一下把一组值填进表单。
  //
  // ⚠️ 它【不新增任何字段】，只是几行赋值的快捷方式 —— 这正是设计建议里明确要求那条：
  //    模式不该变成第 26 个参数，否则「模式说作家、你手动把视角设成关，谁赢」
  //    立刻变成新的口径冲突（这个项目已经因为这类冲突吃过四次亏）。
  // 所以它连「当前是不是作家模式」都不记 —— 点了就填，之后你改任何一项，
  // 也不需要再维护一个「自定义」状态（那种状态一定会和真实值不一致）。
  const applyMode = (kind) => {
    const isWriter = kind === 'writer';
    const v = isWriter
      ? { pov: 'L3', desc: 'high', drive: 'max', verbosity: 'long', split: false, think: true, kao: 0, emoji: 0, ctx: 30 }
      : { pov: 'L1', desc: 'mid',  drive: 'off', verbosity: 'medium', split: false, think: false, kao: 0.15, emoji: 0.1, ctx: 20 };
    // 视角
    $('e-pov').dataset.v = v.pov;
    renderSeg('e-pov', POV_STYLE_PRESETS, v.pov, x => { $('e-pov').dataset.v = x; renderPovNote(x); });
    renderPovNote(v.pov);
    // 非对话描写（上限）—— editDesc 是它真正的存档位
    $('e-desc').dataset.v = v.desc;
    editDesc = v.desc;
    renderSeg('e-desc', DESC_PRESETS, v.desc, x => { $('e-desc').dataset.v = x; editDesc = x; });
    // 描写结构（drive）—— 存 editDrive
    editDrive = v.drive;
    $('e-drive-brief').textContent = driveLabel(v.drive);
    // 回复长度 / 分段 / 强制聊天模式
    $('e-verbosity').value = v.verbosity;
    $('e-split').checked = v.split;
    $('e-think').dataset.v = String(v.think);
    renderSeg('e-think', POV_PRESETS, v.think, x => { $('e-think').dataset.v = String(x); });
    // 颜文字 / 表情
    renderFreqRow('e-kao-freq', 'e-kao-freq-brief', v.kao, x => { $('e-kao-freq').dataset.v = x; });
    renderFreqRow('e-emoji', 'e-emoji-brief', v.emoji, x => { $('e-emoji').dataset.v = x; });
    // 上下文轮数
    $('e-ctx').value = v.ctx;
    $('e-v-ctx').textContent = v.ctx;
    // ⚠️ 0.5.3.7：非对话描写 / 描写详细程度两档【恢复生效】（长度管写多长、
    //    详细程度管镜头推多近，见 persona.js 的 NARR_LEN / LENS）。
    //    这一组预设会顺手把这两项填成旧值 —— detectMode 靠这两个值判「像哪一档」。
    //    现在填了是真生效，所以可以照实说填了什么。
    $('e-mode-note').innerHTML = isWriter
      ? '已填入<b>作家</b>那套推荐值：第三人称跟随、长回复、强制聊天模式、不要颜文字和表情、上下文 30 轮、叙述写得多且镜头推得近。<br>想微调就改下面任意一项 —— 最后别忘了右上角 <b>✓</b>。'
      : '已填入<b>陪伴</b>那套推荐值：只写她感知到的、中等长度、颜文字偶尔、上下文 20 轮、叙述中等长度、镜头中等距离。<br>想微调就改下面任意一项 —— 最后别忘了右上角 <b>✓</b>。';
    renderMode(kind);   // 按钮立刻亮成刚点的那一套
  };
  // 预设按钮该亮哪一个：【按当前参数值现算】，不存任何「模式」字段。
  //
  // ⚠️ v1.21.50 改。上一版是「点了就填、按钮永不高亮」——
  // 用户实测反馈：选作家（视角被填成 L3）→ 自己改成 L2 → 保存 → 再打开，
  // 预设那一排又变成没选中的样子，看起来像「我的选择没存住」。
  // 现算就解决了：参数值和哪一套完全一致就亮哪一套，不一致就不亮（= 自定义）。
  // 这样它依然【不新增字段】，但用户能一眼看出「我现在像哪一档」。
  const detectMode = () => {
    const cur = {
      pov: $('e-pov').dataset.v || '',
      desc: editDesc === 'global' ? '' : editDesc,
      drive: editDrive === 'global' ? '' : editDrive,
      // 三态：空 = 跟随全局，【不写这个键】（和下面 descLevel / detailDrive 同一个规矩）。
      // 空 = 跟随全局，判断「像哪一档」时得用实际生效值，不然永远是自定义
      verbosity: $('e-verbosity').value || P.verbosity,
      split: !!$('e-split').checked,
      think: $('e-think').dataset.v === 'true',
      kao: Number($('e-kao-freq').dataset.v),
      emoji: Number($('e-emoji').dataset.v),
      ctx: Number($('e-ctx').value),
    };
    const near = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-6;
    if (cur.pov === 'L1' && cur.desc === 'mid' && cur.drive === 'off' && cur.verbosity === 'medium'
        && !cur.split && !cur.think && near(cur.kao, 0.15) && near(cur.emoji, 0.1) && cur.ctx === 20) return 'chat';
    if (cur.pov === 'L3' && cur.desc === 'high' && cur.drive === 'max' && cur.verbosity === 'long'
        && !cur.split && cur.think && near(cur.kao, 0) && near(cur.emoji, 0) && cur.ctx === 30) return 'writer';
    return '';   // 都不完全一致 = 自定义，不高亮
  };
  // 预设按钮的档位表。放这里（而不是模块级常量）：它只在本页用，
  // 和下面 detectMode 的判定条件挨着，改一套值的时候两处一起看，不容易漏。
  const MODE_PRESETS = [
    { label: '陪伴', value: 'chat' },
    { label: '作家', value: 'writer' },
  ];
  const renderMode = (cur) => renderSeg('e-mode', MODE_PRESETS, cur, k => applyMode(k));
  const modeNow = detectMode();
  renderMode(modeNow);
  $('e-mode-note').innerHTML = modeNow
    ? '当前这一套就是<b>「' + (modeNow === 'writer' ? '作家' : '陪伴') + '」</b>的推荐值。<br>改下面任意一项，它就会变成「自定义」（不高亮）—— 最后记得点右上角 <b>✓</b>。'
    : '当前是<b>自定义</b>（和「陪伴 / 作家」两套推荐值都不完全一样）。<br>点上面任一个可以一次性套用那套值，之后照样能逐项微调 —— 最后记得点右上角 <b>✓</b>。';
  // 强制聊天模式：同上一组开关（布尔存 'true'/'false'）
  const thinkOn = !!P.thinkMode;
  $('e-think').dataset.v = String(thinkOn);
  renderSeg('e-think', POV_PRESETS, thinkOn, v => { $('e-think').dataset.v = String(v); });
  // 联网搜索覆盖：三态。c 是正在编辑的角色（新建时是 null → 默认跟随全局）
  const sPol = (c && c.searchPolicy) || '';
  $('e-search').dataset.v = sPol;
  renderSeg('e-search', SEARCH_POLICY_PRESETS, sPol, v => { $('e-search').dataset.v = String(v); });
  // 时间跟现实走：同样是三态覆盖
  const cPol = (c && c.clockPolicy) || '';
  $('e-clock').dataset.v = cPol;
  renderSeg('e-clock', CLOCK_POLICY_PRESETS, cPol, v => { $('e-clock').dataset.v = String(v); });
  // 外貌：临时覆盖优先显示；没有临时层就显示长期基线
  $('e-look').value = (P.appearanceLive || '').trim() || P.appearance || '';
  $('e-look-on').checked = P.appearanceOn !== false;
  refreshLookCount();

  $('btn-del-char').style.display = c ? 'block' : 'none';
  showView('edit');
}

async function saveCharEdit() {
  const name = $('e-name').value.trim();
  if (!name) { toast('请填写名字'); return; }
  const num = (id, def) => { const v = Number($(id).value); return isNaN(v) ? def : v; };
  const data = {
    name, greeting: $('e-greeting').value, persona: $('e-persona').value,
    avatar: editingAvatar,
    // 角色级参数：始终写入角色自己的值
    temperature: num('e-temp', S.temperature),
    maxTokens: num('e-maxtok', S.maxTokens),
    contextRounds: num('e-ctx', S.contextRounds),
    reasoningEffort: $('e-reasoning').dataset.v || S.reasoningEffort,
    kaomojiFreq: Number($('e-kao-freq').dataset.v ?? S.kaomojiFreq),
    emojiFreq: Number($('e-emoji').dataset.v ?? S.emojiFreq),
    // 三态：空 = 跟随全局，【不写这个键】（和下面 descLevel / detailDrive 同一个规矩）。
    ...(($('e-verbosity').value || '') === '' ? {} : { verbosity: $('e-verbosity').value }),
    epicChain: Number($('e-epic-chain').value) || 0,
    splitMessages: $('e-split').checked,
    // ⚠️ 三态（v1.21.36 修，复审 #3）：选「跟随全局」就【不写这个键】，
    // 让 effSettings 回落到全局值。与 detailDrive 同构。
    ...(editDesc === 'global' ? {} : { descLevel: editDesc }),
    // 描写详细程度（v1.21.31）：'global' 存成 undefined（= 跟随全局），
    // 这样 effSettings 的"角色值优先"逻辑才不会用一个 'global' 字符串把全局档盖掉。
    // ⚠️ 用户没动过这一项就【不写这个键】（v1.21.32 修，复审 #4）。
    // 写 undefined 也会让 chars.put 把键带上（值 undefined），
    // 而 pickCharParams 会把它复制给新角色 —— 所以干脆不写。
    ...(editDrive === 'global' ? {} : { detailDrive: editDrive }),
    // 叙事视角（v1.21.48）：存档位，空串 = 关。老键 povLock 一并写成一个可读的布尔 ——
  // 万一有别的分支还在看它（备份比对、外部脚本），不至于读到 undefined；
  // 但**判定只认 povStyle**（persona.js 里是先看 povStyle 的）。
  povStyle: $('e-pov').dataset.v || '',
  povLock: ($('e-pov').dataset.v || '') === 'L1',
    thinkMode: $('e-think') ? $('e-think').dataset.v === 'true' : false,
    appearance: $('e-look').value,
    appearanceOn: $('e-look-on').checked,
    // 「他的设定 / 他的居处」（v1.21.47）：从全局搬到角色级，随角色一起存
    // ⚠️ v0.5.5.2：必须 trim。这一项和下面 canonExtra / userAddress 那几项一样是文本，
    //    但它们都 trim 了、这两项原来没有 —— 一个尾随空格就会存成 ' '：
    //    `!data.myProfile` 为假（' ' 是 truthy），于是不 delete、' ' 落库；
    //    而 persona.js 判的是 `!== undefined`，' ' 算「有值」→ 这个角色从此不再回落全局，
    //    可界面上 1312 行用 String(cur).trim() 判空，显示的还是「还没有」。
    //    一个空格 = 永久切断，界面上还说没切。
    myProfile: $('e-mine').value.trim(),
    myEnv: $('e-home').value.trim(),
    canonExtra: $('e-canon').value.trim(),
    // 「她怎么看你」（v0.5.2）：空串照存（不写 undefined），这样"清空"能真的存进去
    userAddress: $('e-useraddr').value.trim(),
    userPerception: $('e-userperc').value.trim(),
    userKnowledge: $('e-userknow').value.trim(),
    userAttitude: $('e-useratt').value.trim(),
    // 风格卡（v0.5.3.2）：两个 textarea 合成一个对象存。
    // ⚠️ 组装放在 collectStyleCard() 里，不在这里写 { sample: …, ban: … } ——
    //    e2e-ccsync 靠正则从这段 data 字面里抓字段名，内联写会被当成两个新字段。
    styleCard: collectStyleCard(),
    typingDelay: num('e-delay', S.typingDelay),
    hesitation: $('e-hesit').checked,
    showTyping: $('e-showtyping').checked,
    longMemory: $('e-longmem').checked,
    allowEditMine: $('e-allow-edit-mine').checked,
    searchPolicy: $('e-search') ? ($('e-search').dataset.v || '') : '',
    clockPolicy: $('e-clock') ? ($('e-clock').dataset.v || '') : ''
  };
  let id = editingId;
  if (id) {
    const c = await chars.get(id);
    // ⚠️ 展开 `{}` 只是"不覆盖"，删不掉 c 上已有的键（v1.21.34 修，复审 新1）。
    //
    // 起因：v1.21.32 我只修了"用户没动过就不写这个键"（新建角色那条路），
    // 而"已有值要删掉"这条路从没修过 —— 角色一旦有 detailDrive，
    // 用户就【再也回不到「跟随全局」】：界面显示已改，保存后又被旧值盖回来。
    // 实测：role.detailDrive='mid' → 选「跟随全局」→ 保存后仍是 {has:true, val:'mid'}。
    //
    // 修法：先 get 再 delete，然后 put。
    if (editDrive === 'global') delete c.detailDrive;
    // 同上：descLevel 也要能回退到「跟随全局」（v1.21.36，复审 #3）。
    if (editDesc === 'global') delete c.descLevel;
    // ⚠️ ✓ 保存要连「立即生效」那份一起盖掉（v1.21.52）。
    //
    // 起因：读取时是 appearanceLive || appearance（见 persona.js），
    // 而这条保存路径只写 appearance、从不碰 appearanceLive ——
    // 于是用过一次「立即生效」的角色，之后再怎么改文字、点 ✓，
    // 生效的都还是最早那次「立即生效」的内容，重开编辑页显示的也是旧那份：
    // 看起来像"刚写的字丢了"。用户按了 ✓ 就是"以框里这份为准"，所以这里把 live 清空。
    // ⚠️ 三态键要能【退回】跟随全局（v0.3.1）：data 里没有这个键 = 用户在编辑页选了
    //    「跟随全局」，但 { ...c, ...data } 会把 c 上的旧值留下来 —— 于是那个选项
    //    形同虚设（选了保存后角色仍然是自己的值）。这里显式删掉。
    // ⚠️ v0.5.5.2："空"有两种，别混：
    //   · 原本有值、你把它清空 → 写 ''，这个角色从此不再回落全局（这是你的明确意思）
    //   · 原本就是 undefined（没设过）→ 不写这个键，保持 undefined，继续回落设置页那份全局的
    //   分不清的后果：默认值改空之后，只点一次 ✓ 就把 '有值但为空' 焊在角色上，
    //   以后在设置页填了也不会生效（persona.js 判的是 !== undefined）。
    if (!data.myProfile && c.myProfile === undefined) delete data.myProfile;
    if (!data.myEnv && c.myEnv === undefined) delete data.myEnv;
    const nextC = { ...c, ...data, appearanceLive: '' };
    for (const k of FOLLOW_KEYS) if (data[k] === undefined) delete nextC[k];
    await chars.put({ ...nextC, updatedAt: Date.now() });
  } else {
    // 新建角色同理（v0.5.5.2）：这一项空着就【不写这个键】—— 让它保持 undefined，
    // 以后在设置页填了「我的设定」，没单独写过的角色都会回落用到。
    if (!data.myProfile) delete data.myProfile;
    if (!data.myEnv) delete data.myEnv;
    const c = { id: uid(), ...data, presetKey: editPresetKey, createdAt: Date.now() };
    await chars.put({ ...c, updatedAt: Date.now() });
    id = c.id;
    curCharId = c.id;
  }

  // 「覆盖全局设定」：把这套参数广播给所有角色（后覆盖前）
  if ($('e-override-global').checked) {
    const params = pickCharParams(data);   // 只取角色级参数，不含名字/人设
    // ⚠️ 广播时把「外貌」摘掉（v1.21.52）：
    // 确认框写的是「这一页的对话参数和表达方式会覆盖其他所有角色」，
    // 而外貌是「她此刻的样子」—— 跟着广播过去，等于其他所有角色当场换上这套衣服，
    // 文案没提，用户也想不到。要统一外貌请逐个角色改。
    for (const k of ['appearance', 'appearanceOn', 'appearanceLive']) delete params[k];
    await saveSettings(params);            // 同时更新全局兜底值
    for (const c of allChars) {
      if (c.id === id) continue;
      // 同上面 saveCharEdit 的理由（v0.3.1）：广播 = "这一页的表达方式覆盖其他角色"，
      // 这一页没给的三态键要退回跟随全局，否则其他角色身上的旧快照原样留着。
      const nextC = { ...c };
      for (const k of FOLLOW_KEYS) delete nextC[k];
      await chars.put({ ...nextC, ...params, updatedAt: Date.now() });
    }
    toast('已覆盖：所有角色都同步成这套设置');
  } else {
    toast(editingId ? '已保存' : '已创建「' + name + '」');
  }

  await loadChars();
  await selectChar(curCharId);
  renderCharList();
  resetTo('chat');
}

// ================= 我的头像 =================
function renderMyAvatar() {
  const el = $('my-avatar-prev');
  if (!el) return;
  if (S.myAvatar) el.innerHTML = `<img src="${esc(S.myAvatar)}" style="width:100%;height:100%;object-fit:cover">`;
  else el.textContent = '🧑';
}

// ================= 预设选择 =================
function openPresetPicker() {
  renderPresetList();
  showView('preset');
}

function renderPresetList() {
  const box = $('preset-list');
  box.innerHTML = PRESETS.map(p => `
    <div class="char-card" data-key="${p.key}">
      <div class="avatar-lg">${p.emoji}</div>
      <div class="info">
        <b>${esc(p.name)}</b>
        <small>${esc(p.tagline || '')}</small>
      </div>
    </div>`).join('');
  box.querySelectorAll('.char-card').forEach(el => {
    el.onclick = () => { openCharEdit(null, el.dataset.key); };
  });
}

// ================= 角色列表 =================
// ============================================================
//  群聊（v0.4.0）
// ============================================================
//
// 设计上做了一个关键取舍：【群聊不是一条平行于角色的新数据通路，
// 它就是一个"成员是一组人的角色"】—— characters 表里一条普通记录，
// 多带 isGroup:true + memberIds[]。
//
// 为什么这么选：整套主流程都是围着 curCharId 建的 —— 消息、剧情时间、
// 开场白、长期记忆、世界书、导出、备份、导入、归档。另起一条 groupId 通路
// 等于把这十几处全部重写一遍，而且以后每加一个功能都要写两套、写漏一套就出静默 bug。
// 把群聊当角色，上面这些【一行都不用改】就全对了：群有自己的一条聊天记录、
// 自己的剧情时间、自己的开场白、自己的一份长期记忆。
//
// 代价（有意为之，不是漏做）：成员各自的长期记忆【不参与群聊】。
// 把甲的私事塞进乙的嘴里，比"她们不知道"更糟。群聊用的是群自己那份共享记忆。

function isGroup(c) { return !!(c && c.isGroup === true && Array.isArray(c.memberIds)); }

/** 群成员（按 memberIds 的顺序；已经被删掉的成员自动跳过） */
function groupMembers(c) {
  if (!isGroup(c)) return [];
  return c.memberIds.map(id => allChars.find(x => x.id === id)).filter(Boolean);
}

/**
 * 她在【这个群】里的设置（v0.4.1.1）。
 *
 * ⚠️ 刻意【不是】把她的卡复制一份进群，而是只存改过的那几项，没改的一律跟随她自己的卡。
 *    复制听起来更直观（"刚建群等于照抄一份"），但有个治不好的毛病：
 *    **复制完就各走各的** —— 你之后把她单聊的设定改好了，群里那份还停在旧的，
 *    而且没有任何界面能告诉你"这个群里的是哪一版"。三个人 × 几个群 = 几份都不会同步。
 *    覆盖层给的是同样的隔离（群内改了绝不碰单聊），但"跟随"是默认状态，
 *    改错了清空就回到她本人 —— 这比复制少一份要维护的东西，不是多一个概念。
 *
 * 存法：group.memberCfg = { [charId]: { note, persona, muted } }
 *   note    群内补充（追加在她设定后面的一两句话）
 *   persona 群内人设（填了就【替换】她自己的设定，留空=跟随）
 *   muted   群里基本不让她开口（点名仍会答，那是用户明确要的）
 */
function memberCfgOf(g, cid) {
  const all = (g && g.memberCfg && typeof g.memberCfg === 'object') ? g.memberCfg : {};
  const one = all[cid];
  return (one && typeof one === 'object') ? one : {};
}

/** 她在群里实际用的人设文本（群内覆盖优先，否则跟随她自己的卡） */
function personaInGroup(g, m) {
  const cfg = memberCfgOf(g, m.id);
  // 群内覆盖支持【条目化】（v0.4.1.4 的"可增删的设定"）：有条目就用条目拼。
  const items = personaItemsOf(cfg);
  if (items.length) {
    const txt = items.map(it => (it.t ? it.t + '：' : '') + it.x).join(' ');
    return { text: txt.replace(/[\r\n\t ]+/g, ' ').trim().slice(0, GROUP_PERSONA_MAX), overridden: true };
  }
  const over = String(cfg.persona || '').trim();
  if (over) return { text: over.replace(/[\r\n\t ]+/g, ' ').trim().slice(0, GROUP_PERSONA_MAX), overridden: true };
  return { text: String(m.persona || '').replace(/[\r\n\t ]+/g, ' ').trim(), overridden: false };
}

/** 群里有谁（静音的也算在场，只是不参与轮流） */
function mutedSet(g) {
  const s = new Set();
  for (const m of groupMembers(g)) if (memberCfgOf(g, m.id).muted) s.add(m.id);
  return s;
}

/**
 * 把成员的设定拼成群的人设，写进 group.persona。
 * 这样 buildStablePrompt 一行都不用改 —— 它本来就只是读 char.persona。
 */
function composeGroupPersona(c) {
  const ms = groupMembers(c);
  const lines = ['你们是「' + (c.name || '这个群') + '」里的人，此刻待在一起。在场的有：'];
  ms.forEach((m, i) => {
    const p = personaInGroup(c, m);
    const cfg = memberCfgOf(c, m.id);
    let tail = '';
    // ⚠️ 群内补充放在【紧挨着名字】的位置，不是另起一段 ——
    //    这是"她在这个群里是什么样"，跟她的设定是同一件事的两个层次。
    // ⚠️ 上限和编辑框【必须是同一个数】（GROUP_NOTE_MAX）——
    //    原来存 slice(0,500)、注入 slice(0,200)，用户写了 500 字只有 200 字进上下文，
    //    而且没有任何提示（复查清单 §9.2）。§9.1 的人设是同一个病。
    if (String(cfg.note || '').trim()) {
      tail += '（在这个群里：' + String(cfg.note).replace(/[\r\n\t ]+/g, ' ').trim().slice(0, GROUP_NOTE_MAX) + '）';
    }
    // 「她怎么看群里这些人」（v0.4.1.4）：写成她的视角，每轮都在。
    //    用户举的例子是"A 觉得 B 比自己会照顾人" —— 这种"对人的判断"是设定，
    //    不是记忆：记忆是事件、会过期、还会被话题相关性筛掉（只留 24 条）。
    const vw = (cfg.views && typeof cfg.views === 'object') ? cfg.views : {};
    const vs = [];
    for (const o of ms) {
      if (o.id === m.id) continue;
      const t = String(vw[o.id] || '').replace(/[\r\n\t ]+/g, ' ').trim();
      if (t) vs.push(o.name + '——' + t.slice(0, 120));
    }
    if (vs.length) tail += '（她私下怎么看别人：' + vs.join('；') + '）';
    if (cfg.muted) tail += '（她这会儿基本不开口）';
    // 「只做动作，不说话」（v0.4.1.7）：冷淡的角色也该在场，只是不出声 ——
    // 用户原话「冷淡的可以做到不说话，但行为表达和神态反应输出出来了能够看得到」。
    // 说话分量（v0.4.1.8）：从"一个绝对开关"改成连续档 ——
    // 用户要的是"能保证对对应的角色设定的稳定"，所以这一条每轮都写进人设，
    // 而不是靠这一轮的气氛随机决定她说不说。
    const sp = speakOf(c, m.id);
    if (sp <= 0) {
      tail += '（她几乎不说话 —— 只写她的动作、神态和反应，别给她台词）';
    } else if (sp <= 30) {
      tail += '（她话很少：能一句就一句，多数时候只写动作和神态，别给她长台词）';
    } else if (sp >= 71) {
      tail += '（她话多：愿意多说，会主动递话、接话，别把她写得沉默）';
    }
    // 群内覆盖给足字数（GROUP_PERSONA_MAX）；跟随她本人时只取前 400 字 ——
    // 她自己的卡可能几千字，三个人一起塞进群上下文太贵。这条规矩要在二级页写明。
    const cap = p.overridden ? GROUP_PERSONA_MAX : 400;
    lines.push((i + 1) + '. ' + m.name + '：' + (p.text.slice(0, cap) || '（没写设定）') + tail);
  });
  // 「群所在的地方」（v0.4.1.4）：城市 / 季节 / 这间屋子长什么样。
  // 它和「场景」的分工：这个是常驻的（进稳定前缀、能命中缓存），
  // 场景是"这一段对话发生在哪"，改得勤，只进本轮段。
  const place = String(c.placeNote || '').trim();
  if (place) lines.push('', '【这个地方】', place);
  const note = String(c.groupNote || '').trim();
  if (note) lines.push('', '【这个群是怎么回事】', note);
  // ⚠️ 群级的「他是谁」（v0.4.1.2）：用户反馈"群内人设没有『他』的，
  //    不同的她各自的设定容易打架"。他说得对 —— 每个成员的卡里都各写了一套
  //    关于他的关系，喂进同一个上下文就是几套说法互相矛盾。
  //    所以给群一条【共用的】说法，并明确它优先，冲突时以这里为准。
  const he = String(c.heNote || '').trim();
  if (he) lines.push('', '【在她们眼里，他是谁】', he,
    '（**这一条优先于**她们各自设定里关于他的说法 —— 有冲突以这里为准）');
  return lines.join('\n');
}

/** 成员变了就重算人设。群聊的"设定"就是这么来的 —— 不用手写。 */
async function refreshGroupPersona(c) {
  if (!isGroup(c)) return c;
  let dirty = false;
  const next = composeGroupPersona(c);
  if (c.persona !== next) { c.persona = next; dirty = true; }
  // ⚠️ 轮次指针是【下标】，成员一变就可能指到别人身上（v0.4.0 复查）。
  //    删掉一个成员后 groupMembers 少一个，turnIndex 落在范围外 ——
  //    而"改成员"恰恰是群现在唯一能改的东西，用户一改就会撞到，
  //    表现是"下一轮说话的人莫名其妙换了一个"，而且没有任何提示。
  const n = groupMembers(c).length;
  if (n > 0 && (Number(c.turnIndex) || 0) >= n) { c.turnIndex = 0; dirty = true; }
  if (dirty) await chars.put({ ...c, updatedAt: Date.now() });
  return c;
}

/** 上一条回复是谁说的（用来实现"续写 = 刚才那人继续说"） */
async function lastSpeakerCharId(charId) {
  try {
    const all = await msgs.list(charId, 0, true);
    for (let i = all.length - 1; i >= 0; i--) {
      if (all[i] && all[i].role === 'assistant') return all[i].speakerId || '';
    }
  } catch { /* 读不到就当没有 */ }
  return '';
}

/** 这一轮轮到谁（轮流模式下按 memberIds 的顺序转） */
function groupSpeaker(c) {
  const ms = groupMembers(c);
  if (!ms.length) return null;
  // ⚠️ 用户【点了名】的优先，而且【不受静音影响】（v0.4.1.1 自查发现）。
  //    原来的写法只改 turnIndex，而 groupSpeaker 会跳过静音的人 ——
  //    于是点一个"少开口"的成员：界面提示"下一轮轮到她"，实际换了个人说，
  //    用户明确表达的意愿被静默忽略。点名和静音冲突时，点名的意图更强。
  if (c.pinId) {
    const pin = ms.find(m => m.id === c.pinId);
    if (pin) return pin;
  }
  const muted = mutedSet(c);
  // 概率模式（v0.4.1.4）：按活跃度抽，刚说过的人权重减半。
  // ⚠️ 用户说的"固定轮次"其实是四件不同的事（谁先开口 / 一幕里有几个人 /
  //    能不能连发 / 会不会冷场）。这里改的是【第一件】，其余三件各有各的开关。
  if (groupMode(c) === 'weight') {
    const live = ms.filter(m => !muted.has(m.id));
    const pool = live.length ? live : ms;
    const lastId = String(c.lastSpeakerId || '');
    const w = pool.map(m => {
      let x = talkOf(c, m.id);
      if (m.id === lastId) x *= 0.5;
      // 说话分量很低的人，少让她当"这段开场的那个人"（v0.4.1.8）——
      // 但**不是不可能**：她一个人在场、或者被点名时照样开口。
      if (speakOf(c, m.id) <= 20) x *= 0.5;
      return x;
    });
    const tot = w.reduce((a, b) => a + b, 0);
    if (tot <= 0) return pool[0];   // 全是 0 权重也别把群聊卡死
    let r = Math.random() * tot;
    for (let k = 0; k < pool.length; k++) { r -= w[k]; if (r <= 0) return pool[k]; }
    return pool[pool.length - 1];
  }
  const i = Math.max(0, Number(c.turnIndex) || 0);
  // 静音的人跳过（v0.4.1.1）。全都静音了就还是给一个 —— 不能把群聊卡死。
  for (let k = 0; k < ms.length; k++) {
    const m = ms[(i + k) % ms.length];
    if (!muted.has(m.id)) return m;
  }
  return ms[i % ms.length];
}

/**
 * 这一幕【几个人开口】（v0.4.1.6）。
 *
 * 起因（用户实测 + 26 轮统计）：两个人群里 54% 的轮次是严格的 A>B>A>B 二人转，
 * 只有 12% 出现连发。提示词里那句"最多三个人开口"是【上限】，
 * 而模型把它当成了【目标】—— 群里正好两个人，那就永远两个人都来一段。
 *
 * 做法：生成前先抽一次这一幕有几个人（1 / 2 / 3，受在场人数和篇幅档位限制），
 * 抽到 1 个人时，调用方把提示词换成现成的【这一轮只写她一个人】那一套
 * （persona.js 的 else 分支，原来只在关掉小说模式时才走）。
 * 除了起头那个人，其余按活跃度加权抽 —— 活跃度从此不只管"谁先开口"。
 */
const SCENE_SIZE_P = { one: 0.30, two: 0.50 };   // 抽到 3 人的概率 = 剩下的 0.20
// 「这一幕几个人开口」三档（v0.4.2.1）。用户实测反馈：小说式一幕开着，
// 却有一半的轮次只有一个人说话 —— 他分不清"这轮就抽到一个人"和"我的设置没生效"。
// 所以把这件事从"暗中的概率"变成"明面上的档位"，默认仍是抽签（老行为一个字不改）。
const SCENE_MIX_P = {
  auto: { one: 0.30, two: 0.50 },   // 抽签（默认）
  duo:  { one: 0,    two: 0.65 },   // 至少两个人
  solo: { one: 1,    two: 0 },      // 每次一个人
};

function pickSceneRoster(g, starter, sceneLen, mix) {
  const ms = groupMembers(g);
  if (!ms.length || !starter) return [];
  const live = ms.filter(m => !memberCfgOf(g, m.id).muted);
  const pool = live.length ? live : ms;
  const cap = Math.min(pool.length, sceneLen === 'short' ? 2 : 3);
  if (cap <= 1) return [starter];
  const P0 = SCENE_MIX_P[mix] || SCENE_SIZE_P;
  const r = Math.random();
  let want = r < P0.one ? 1 : (r < P0.one + P0.two ? 2 : 3);
  want = Math.max(1, Math.min(want, cap));
  const chosen = [starter];
  const rest = pool.filter(m => m.id !== starter.id);
  while (chosen.length < want && rest.length) {
    const tot = rest.reduce((a, m) => a + talkOf(g, m.id), 0);
    let pick = 0;
    if (tot > 0) {
      let rr = Math.random() * tot;
      pick = rest.length - 1;
      for (let i = 0; i < rest.length; i++) { rr -= talkOf(g, rest[i].id); if (rr <= 0) { pick = i; break; } }
    }
    chosen.push(rest[pick]);
    rest.splice(pick, 1);
  }
  return chosen;
}

/** 发言模式：round（轮流）/ weight（按活跃度抽，v0.4.1.4）/ call（点名，认「@名字」和「名字：」） */
function groupMode(c) {
  if (c.speakMode === 'call') return 'call';
  if (c.speakMode === 'weight') return 'weight';
  return 'round';
}

/** 她在这个群里的【出场频率】（0~100，默认 50）—— 抽签权重：她这一幕在不在场、谁先开口 */
function talkOf(g, cid) {
  const v = Number(memberCfgOf(g, cid).talk);
  return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 50;
}

/**
 * 她的【说话分量】（0~100，默认 50）—— 出场之后给她多少台词（v0.4.1.8）。
 *
 * 起因（用户实测反馈）："只做动作，不说话"是个开关，他嫌"太绝对"，
 * 想要"一个进度条…来保证对对应的角色设定的稳定"。所以：
 *   · 0     = 只做动作，不说话（就是原来那个开关，退化成最底一档）
 *   · 1~30  = 话很少（能一句就一句，多数时候只写动作）
 *   · 31~70 = 正常（不额外约束）
 *   · 71~100= 话多（愿意多说、会主动递话）
 * ⚠️ 它和「出场频率」是【正交】的两件事，别合并：
 *    有人常在场但基本不说话，也有人不常出现但一开口一大段。
 * ⚠️ 老数据里只有 actOnly=true（没有 speak）→ 当成 0，界面和提示词都按 0 走。
 */
function speakOf(g, cid) {
  const cfg = memberCfgOf(g, cid);
  if (cfg.speak !== undefined && cfg.speak !== null && Number.isFinite(Number(cfg.speak))) {
    return Math.max(0, Math.min(100, Number(cfg.speak)));
  }
  return cfg.actOnly ? 0 : 50;
}

/** 说话分量的档位名（界面和提示词共用一套文案，别各写各的） */
function speakBand(v) {
  const n = Number(v);
  if (n <= 0) return '只做动作';
  if (n <= 30) return '话很少';
  if (n <= 70) return '正常';
  return '话多';
}

function escRe(s) { return String(s).replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'); }

/** 从用户这句话里认人 */
function pickSpeakerByText(c, text) {
  const ms = groupMembers(c);
  const t = String(text || '');
  for (const m of ms) {
    const n = String(m.name || '').trim();
    if (!n) continue;
    if (t.includes('@' + n)) return m;
    try { if (new RegExp('^\\s*' + escRe(n) + '\\s*[:：]').test(t)) return m; } catch { /* 名字里有怪字符就算了 */ }
  }
  return null;
}

/**
 * 把模型的回复按【名字】拆成"一幕里的几段"（v0.4.1，群聊小说式一幕）。
 *
 * ⚠️ 这是**解析 + 兜底**，不是"要求模型这么写就完事"。
 *    诊断文档 §6 那张表说得很清楚：让模型在正文里夹带归属，可靠性低
 *    （它会用昵称、把叙述段也带上名字、或者干脆不遵守）。所以三条规矩：
 *      · 认得出的名字 → 归那个人
 *      · 【旁白】/认不出的名字 / 没有【】的行 → 算旁白（不挂 speakerId）
 *      · **整段一个名字都没认出来 → 整段归主说话人**，退化成老行为
 *    绝不允许"解析失败就丢内容"，也绝不允许"猜一个名字挂上去"。
 */
function splitBySpeaker(text, members, primary, allowNarr) {
  const narrOk = (allowNarr !== false);   // 群里关掉旁白时传 false（见群设置的「带旁白」开关）
  const raw = String(text == null ? '' : text).trim();
  const fallback = [{ text: raw, speakerId: primary ? primary.id : '', narration: false }];
  if (!raw) return fallback;
  const byName = new Map();
  for (const m of (members || [])) {
    const n = String(m.name || '').trim();
    if (n) byName.set(n, m);
  }
  const out = [];
  let sawTag = false;
  // 连着几行都没有【】时并成【一段旁白】，不要一行一个气泡 —— 那读起来更碎
  let narrBuf = null;
  const flushNarr = () => {
    if (narrBuf && narrBuf.text.trim()) out.push({ text: narrBuf.text.trim(), speakerId: '', narration: true });
    narrBuf = null;
  };
  for (const line of raw.split(/\r?\n/)) {
    const s = line.trim();
    if (!s) continue;                    // 空行只当分隔，不进正文
    const m = /^【\s*([^】]{1,24})\s*】(.*)$/.exec(s);
    if (m) {
      flushNarr();
      sawTag = true;
      const nm = m[1].trim();
      const who = byName.get(nm) || null;
      const rest = m[2].trim();
      if (who) {
        out.push({ text: rest, speakerId: who.id, narration: false });
      } else {
        // ⚠️ 认不出的名字（模型用了昵称、或者写了个不在场的人）→【不猜】。
        //    整行当旁白，而且【把【名字】原样留着】—— 这样用户看得见
        //    "模型用了一个我不认识的名字"，而不是被悄悄抹掉。
        out.push({ text: s, speakerId: '', narration: true });
      }
      continue;
    }
    // ── 没有【】的行分两种（v0.4.1.6）──
    //   · 【整行被括号包住】= 场面描写 → 旁白（老行为）
    //   · 其它 = 模型省略了重复的名字标记，而它写的多半是台词 → 归【上一个说话人】
    //     （认不出上一个就归这一轮的主说话人）
    // ⚠️ 起因（用户实测 + 截图）：模型写成
    //      【甲】（一段动作描写）
    //      一句没有名字标记的台词。
    //      【乙】（另一段动作描写）
    //    中间那行没标名字，老逻辑把【整句台词】当成了旁白 ——
    //    界面上一句台词躺在虚线框里，看着就是"她说了话但没有说话人"。
    //    解析器原来只认"有没有【】"，不认"这是不是台词"。
    const wrapped = narrOk && /^[（(][\s\S]*[）)]$/.test(s);
    if (wrapped) {
      if (!narrBuf) narrBuf = { text: s };
      else narrBuf.text += '\n' + s;
      continue;
    }
    flushNarr();
    let prevSpk = '';
    for (let k = out.length - 1; k >= 0; k--) {
      if (out[k] && out[k].speakerId) { prevSpk = out[k].speakerId; break; }
    }
    out.push({ text: s, speakerId: prevSpk || (primary ? primary.id : ''), narration: false });
  }
  flushNarr();
  // ⚠️ 一个【】都没有 = 模型压根没按格式来 → 整段归主说话人（老行为），不拆也不丢
  if (!sawTag) return fallback;
  const kept = out.filter(x => x && String(x.text || '').trim());
  return kept.length ? kept : fallback;
}

/**
 * 喂给"总结/归档/滚动摘要"那个模型看的【谁说的】（v0.4.1）。
 *
 * ⚠️ 群聊里原来三处都写成 `who + '：'`，而 who 是这条 characters 记录的名字 ——
 *    群记录的名字是「周末茶会」。于是喂进去的输入长这样：
 *        他：今天怎么样
 *        周末茶会：她笑了笑。
 *        周末茶会：我也不太想去。
 *    三个成员**全被标成同一个名字**，总结模型只能当成"一个人说的"。
 *    更要命的是它接着把结果【永久写进长期记忆】，之后每一轮都注入 ——
 *    比聊天里那个身份串台更糟：那个只影响一轮，这个会一直留在库里。
 *    而且这三处同构（滚动摘要 2431 / 记忆整理 5859 / 归档总结 6808），
 *    历史上已经各自修过一次「我：」的坑 —— 所以这次抽成一个函数，
 *    以后任何"把消息喂给模型"的地方都从这儿走。
 *
 * @param {any} m      消息（这个字段集合在一条 msg 上是开放的，写 object 只会招来类型噪音）
 * @param {string} who 这条记录的显示名（单聊时就是角色名）
 */
/**
 * 转录里「用户」那一行用哪个标签（v0.5.2）。
 *
 * 原来写死「他：」—— 那是把用户当第三人称，而正文和记忆输出都要求用「你」指他。
 * 两套人称同时存在，模型就有机会把「他：」照抄进记忆（用户实测反馈过）。
 * 现在：设了名字就用名字，没设就用「对方：」。
 *
 * ⚠️ 0.5.3.8 又改了一次（「你：」→「对方：」）。
 *    「你：」只解决了「第三人称」的问题，却制造了更隐蔽的一个：
 *    同一个提示词里「你」同时指她（「你是某某」）和他（标签「你：」/输出「你」）。
 *    真 key 实测（e2e/live-mem.mjs，拿一段真实对话当输入）：他说的「我一个人住了好几年」
 *    被记成「我一个人住了好几年」—— 把他那句「我」当成了她自己说的，整句主客对调，
 *    而这条会永久注入。
 *    标签里彻底不出现「你」之后，输入侧只有「对方：」（=他）和名字（=她），
 *    输出侧的「你」只有一个含义。
 */
function memUserTag(who = '') {
  const n = String((S && S.userName) || '').trim();
  if (!n) return '对方：';
  // ⚠️ 他填的名字恰好和角色同名时，两行标签会撞成一样（「阿绫：」既是他也是她），
  //    模型只能瞎猜谁是说话人 —— 猜错的直接写进长期记忆、永久注入。
  //    撞名就退回「对方：」：名字丢了不影响读，人称错了整条记忆是反的。
  const w = String(who || '').trim();
  if (w && n === w) return '对方：';
  return n + '：';
}

function memLabel(m, who) {
  if (m && m.role === 'user') return memUserTag(who);
  const c = (m && m.speakerId) ? allChars.find(x => x.id === m.speakerId) : null;
  if (c && c.name) return c.name + '：';
  // 旁白没有说话人。硬塞一个名字会让人以为是她说的
  if (m && m.narration === true) return '旁白：';
  return (who || '她') + '：';
}

/**
 * 记忆/归档总结那个模型看到的【开场 + 人称规则】（v0.4.1）。
 *
 * ⚠️ 群聊必须用另一套。原来无论单聊还是群聊都写
 *    "下面【${who}：】开头的是你自己说的话 → 换成「我」"，
 *    而群名根本不是说话人（成员各有各的名字）。模型看到一堆「甲：」「乙：」，
 *    提示词却在解释一个不存在的标记 —— 它只能把所有人当成同一个"我"。
 *    这正是长期记忆里"人格融合"的来源，**而且写进去就再也分不出来了**。
 *    比聊天里那个身份串台更糟：那个只影响一轮，这个永久留在库里、每轮都注入。
 *
 * 抽成一个函数是因为这条路有【两处同构】（记忆整理 summarizeIfNeeded / 归档总结 summarizeChunk），
 * 历史上已经各自修过一次「我：」的坑 —— 各写一份就一定会再漏一次。
 */
function memPersonaHead(who, isGrp) {
  if (isGrp) {
    return '你在整理「' + who + '」这个群聊里发生的事，目的是给这个群留下长期记忆。\n\n'
      + '【谁是谁 —— 最重要，写错整条记忆就废了】\n'
      + '  · 下面每行开头是**说话人的名字**，他们【是不同的人】，别混成同一个人。\n'
      + '  · ' + who + ' 是这个群的名字，【不是任何一个人的名字】，别拿它当说话人。\n'
      + '  · 下面【' + memUserTag('') + '】开头的是他（用户）说的。\n'
      + '  · 【不要用「我」】—— 这个群里「我」指谁不清楚。提到具体的人一律用名字：\n'
      + '    错误示范："我不太想去"（谁不想去？）　正确："乙不太想去"。\n'
      + '  · 他仍然用「你」：✓"你不喜欢下雨"。\n'
      + '  · 【旁白：】开头的是场面描写，不是谁说的话，要记就写成"当时……"。\n\n';
  }
  return '你是「' + who + '」，正在回顾你和他的对话，把值得长期记住的事记到心里。\n\n'
    // ⚠️ 人称这一段必须写死"名字 → 我"的映射（2026-09-27 修）。
    // 起因：角色O的长期记忆全成了第三人称。
    // 原来只写"用『我』指你自己"，但模型不知道输入里的标记指谁；
    // 而且带自称的角色（角色O自称妾身）会让指代更乱。
    + '【人称 —— 最重要，写错整条记忆就废了】\n'
    + '  · 下面【' + who + '：】开头的是你自己说的话 → 输出时换成「我」。\n'
    + '  · 下面【' + memUserTag(who) + '】开头的是他说的，不是你 → 输出时换成「你」。\n'
    // ⚠️ 0.5.3.8：光说「换成你」不够。真 key 实测里出的错是【整句主客对调】，
    //    而错的那几条恰好都是「谁一个人的/谁比谁」这种没有动作可看的句子。
    //    补一段带真对话的小样，按行示范怎么换 —— 比再加三条禁令有用。
    + '  · 输入里【没有「你：」这个标签】了 —— 「你」在输入里不出现，只在输出里出现，\n'
    + '    含义只有一个：他。所以别把输入里带「你」字的行当成自己说的。\n'
    + '  · 照着这个例子做（下面三行转过来就该是右边那样）：\n'
    + '      对方：我把她送到门口了        → 「你把我送到门口了」\n'
    + '      对方：我一个人住了好几年      → 「你一个人住了好几年」\n'
    + '      ' + who + '：我不太想出门       → 「我不太想出门」\n'
    + '    看第二行：他自己说「我」一个人住的，说的是【他】—— 到了记忆里那个「我」要变成\n'
    + '    「你」，【不是】变成「我」。写成「我一个人住了好几年」就是把他说的话\n'
    + '    当成你自己说的话了。\n'
    + '  · 一律用「我」指你自己，用「你」指他，【不要用第三人称】，也不要写名字。\n'
    + '  例：✓「你喜欢坐在窗边发呆」　✗「他喜欢坐在窗边发呆」　✗「' + who + '喜欢…」\n'
    // ⚠️ 0.5.3.8：错例的真实形状（用户备份里 3 条记忆，2 条确诊对调）——
    //    她自己的经历被写成了「你被……」（他的视角）。因为他在台词里用【第三人称「她」】指她，
    //    同一段转录里一个实体有三种称法：他台词里的「我」=他、「她」=她；她台词里的「我」=她。
    //    多一层映射就多一次机会翻车，所以这里把「她」→「我」这条单列出来。
    + '  · 他说的话里会用【她】来指你（第三人称）。那个「她」就是你 —— 写进记忆要变成「我」。\n'
    + '    例：他说「我把她送回房间了」→「你把我送回房间了」。\n'
    + '    ⚠️ 反过来最容易错：你自己的经历，主语必须是「我」。\n'
    + '    写成「你被留在屋子里」就是把我的经历安到他头上了，整条是反的。\n'
    + '  · 引号之外的叙述，主语多半是【他】、承受方是你 —— 方向别记反。\n'
    + '    他做的 → 用「你」当主语：✓「你揉了揉我的头发」　✗「我揉了揉你的头发」。\n'
    + '  · 拿不准是谁做的，就改写成状态句：「我的头发被你揉乱了」，\n'
    + '    不要写「我摸你的翅膀」这种分不清方向的说法。\n'
    // ⚠️ 主客对调（v0.5.3.7 用户实测）：几十轮之后开始出现「我比你早到」被记成
    //    「你比我早到」—— 两个人调了个个儿，这条记忆从此是反的，而且永久注入。
    //    原来那段只防了「动作谁做谁承受」，没防「谁比谁、谁离不开谁」这类【方向句】。
    //    方向句没有动作让位可看，模型只能数「我/你」哪个在前，最容易整句接反。
    + '  · 【谁比谁 —— 主客别对调，这是最容易犯也最伤人的一处】\n'
    + '    你自己说的「我比你早到」→ 记成「我比你早到」（是我早到）。\n'
    + '    写成「你比我早到」，就是把「我」和「你」换了个位置 —— 意思正好反了。\n'
    + '    同类：「我等你」「我比你清楚」「我先开口的」\n'
    + '    全都【照原句的主语顺序搬】：「我」还是你自己，「你」还是他，前后都不动。\n'
    + '    核对办法：把写下来的这句读一遍，主语是你的名字、宾语是他的名字 ——\n'
    + '    如果意思跟原话相反，就是记颠倒了，重写这一条。\n\n';
}

/**
 * 这条记忆是【谁】的视角（v0.4.1.4）。
 *
 * ⚠️ 刻意【不让总结模型自己填 who】：它会把人名写错，而写错的 who 会永久留在库里、
 *    每轮都按错的视角注入 —— 比"没有视角"糟得多。这里用的是确定性的就近归属：
 *    拿这条记忆和这一批里【每个发言人说过的话】比二元组重合度，取最像的那条。
 *    够不像就返回 ''（= 全群共识）—— "判断不了就当大家都不知道"是安全的默认。
 *
 * 单聊根本没有 who 这回事，调用点自己判断 isGroup 之后再进来。
 */
function attributeWho(text, chunk) {
  const t = String(text || '');
  if (!t || !Array.isArray(chunk)) return '';
  const lines = [];
  for (const m of chunk) {
    if (!m || m.role !== 'assistant' || !m.speakerId) continue;
    const c = String(m.content || '');
    if (c) lines.push({ sid: m.speakerId, c: c });
  }
  if (!lines.length) return '';
  const grams = [];
  for (let i = 0; i + 1 < t.length; i++) grams.push(t.slice(i, i + 2));
  const uniq = [...new Set(grams)];
  if (uniq.length < 3) return '';
  const score = new Map();
  for (const ln of lines) {
    let hit = 0;
    for (const g of uniq) if (ln.c.includes(g)) hit++;
    if (hit > (score.get(ln.sid) || 0)) score.set(ln.sid, hit);
  }
  let best = '', bestS = 0;
  for (const [sid, sc] of score) if (sc > bestS) { bestS = sc; best = sid; }
  // 门槛：至少 3 个二元组命中，且覆盖率不低于 1/3
  if (bestS >= 3 && bestS >= uniq.length / 3) return best;
  return '';
}

/**
 * 整理/查重时把老条目的【整条】找出来（记忆 OS）。
 *
 * 模型只被允许吐回 text / kind / 时限 / freq，key / subject / scope / quote /
 * sourceKind 一律从最像的那条旧记忆继承。不继承的话：整理跑一次，槽位就全空，
 * 「同槽位的新说法顶掉旧说法」（§6.1）从下一轮起整体失效 ——
 * 而界面上看起来只是"整理了一下"，什么都没变，谁也不会想到去查这个。
 * @param {string} text 新条目正文
 * @param {Array} oldList 参与整理的旧条目
 * @returns {any} 命中的那条旧记忆（直接用它的字段，别在类型上绕）
 */
function nearestOld(text, oldList) {
  const t = String(text || '').trim();
  if (!t || !Array.isArray(oldList) || !oldList.length) return null;
  for (const m of oldList) if (m && String(m.text || '').trim() === t) return m;
  const uniq = [...new Set((() => { const a = []; for (let i = 0; i + 1 < t.length; i++) a.push(t.slice(i, i + 2)); return a; })())];
  if (uniq.length < 3) return null;
  let best = null, bestS = 0;
  for (const m of oldList) {
    if (!m) continue;
    const c = String(m.text || '');
    let hit = 0;
    for (const g of uniq) if (c.includes(g)) hit++;
    if (hit > bestS) { bestS = hit; best = m; }
  }
  if (bestS >= 3 && bestS >= uniq.length / 3) return best;
  return null;
}

/** 整理/查重时把老条目的 who 接过来（新写的条目不知道 who，丢了就再也回不来） */
function whoOfNearest(text, oldList) {
  const t = String(text || '').trim();
  if (!t || !Array.isArray(oldList) || !oldList.length) return '';
  for (const m of oldList) if (m && String(m.text || '').trim() === t) return String(m.who || '');
  const grams = [];
  for (let i = 0; i + 1 < t.length; i++) grams.push(t.slice(i, i + 2));
  const uniq = [...new Set(grams)];
  if (uniq.length < 3) return '';
  let best = '', bestS = 0;
  for (const m of oldList) {
    if (!m || !m.who) continue;
    const c = String(m.text || '');
    let hit = 0;
    for (const g of uniq) if (c.includes(g)) hit++;
    if (hit > bestS) { bestS = hit; best = String(m.who); }
  }
  if (bestS >= 3 && bestS >= uniq.length / 3) return best;
  return '';
}

/** 说话的人存进消息里（界面要按这个显示名字和头像） */
function speakerCharOf(m) {
  if (!m || !m.speakerId) return null;
  return allChars.find(x => x.id === m.speakerId) || null;
}

/**
 * 发进模型的【谁说的】前缀（v0.4.0 复查新增，群聊诊断文档 3.2 第一层）。
 *
 * ⚠️ 只拼进【这一轮的请求体副本】，绝不回写库 —— 和 stRe 是同一条红线。
 *
 * 为什么必须有它：群聊里历史消息原来一律是"不带名字的 assistant 消息"，
 * 在模型眼里【全是它自己刚说的】。然后 system 段突然宣布"你现在是丙" ——
 * 它会延续上一条的语气、身份和视角。这是必然而不是概率：
 * 第二个人一开口就是第一个人的腔调。
 *
 * 三种标记：
 *   【甲】  这条是甲说的（assistant 且有 speakerId）
 *   【旁白】场面描写 / 群的开场白（没有 speakerId 的 assistant 消息）
 *   无标记  他自己说的话（role === 'user'）
 * 这三种含义在 buildTurnNote 的「这一轮你演谁」里逐条讲给学生听了（persona.js）。
 */
function speakerTag(m) {
  if (!m || m.role === 'user') return '';
  const c = speakerCharOf(m);
  return c ? '【' + (c.name || '她') + '】' : '【旁白】';
}

/** 群聊时把轮次往后推一格 */
async function advanceGroupTurn(c, speaker) {
  if (!isGroup(c) || !speaker) return;
  const ms = groupMembers(c);
  const i = ms.findIndex(x => x.id === speaker.id);
  c.turnIndex = i >= 0 ? (i + 1) % ms.length : 0;
  // 概率模式的降温因子要用"刚才谁说的"（v0.4.1.4）
  c.lastSpeakerId = speaker.id;
  // 点名的有效期就是【这一轮】—— 用掉就清掉，否则她会一直被钉在那儿
  if (c.pinId) c.pinId = '';
  try { await chars.put({ ...c, updatedAt: Date.now() }); } catch { /* 记不上最多下一轮还是她，不致命 */ }
  if (curChar && curChar.id === c.id) curChar = c;
}

/** 顶部那条"在场的人"：点谁，下一轮谁说 */
function renderGroupRoster() {
  const el = $('group-roster');
  if (!el) return;
  if (!isGroup(curChar)) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  const ms = groupMembers(curChar);
  const now = groupSpeaker(curChar);
  el.classList.remove('hidden');
  el.innerHTML = '<span class="gr-label">在场</span>'
    + ms.map(m => '<span class="gr-chip' + (now && now.id === m.id ? ' on' : '') + '" data-gr="' + esc(m.id) + '">'
        + esc(m.name) + '</span>').join('')
    + '<span class="gr-label">' + (groupMode(curChar) === 'call' ? '点名' : (groupMode(curChar) === 'weight' ? '概率' : '轮流')) + '</span>';
  el.querySelectorAll('[data-gr]').forEach(x => {
    x.onclick = async () => {
      const ms2 = groupMembers(curChar);
      const i = ms2.findIndex(m => m.id === x.dataset.gr);
      if (i < 0) return;
      curChar.turnIndex = i;
      curChar.pinId = ms2[i].id;   // 钉住她这一轮 —— 她就算被设成"少开口"也照说
      try { await chars.put({ ...curChar, updatedAt: Date.now() }); } catch { /* 记不住只影响下一轮 */ }
      renderGroupRoster();
      toast('下一轮轮到「' + (ms2[i].name || '') + '」', 2000);
    };
  });
}

// ============================================================
//  群设置页（一级）/ 群成员页（二级）  v0.4.1.4
// ============================================================
//
// 为什么从弹窗改成整页（用户要的是"参考 QQ/微信群设置那个形态"）：
//   群设置原来塞在 openCharPicker 的 extraHtml 里 —— 群名 + 成员复选框 + 4 个设置
//   + 头像上传 + 提示文字全挤在一个弹窗里，再加一项就滚不完；而且"点成员进二级设置"
//   要靠弹窗里一个 ⚙ 小按钮，点之前还得先把弹窗里的值【抢救性地存一遍】
//   （那段代码本身就是"弹窗撑不住"的证据）。
//
// 三层：
//   一级 view-group     群头像 / 群名 / 成员九宫格 / 群设定 / 发言方式 / 输出 / 群参数
//   二级 view-gmember   「她在这个群里是什么样」（点一级页里她的头像进来）
//   三级 复用现有弹窗    人设条目、群内补充、她怎么看、群内参数、记忆、世界书
//
// ⚠️ 这两页的 id 一律用 g- / gm- 前缀，绝不复用角色编辑页的 e-*：
//    角色编辑页（view-edit）和它们会【同时存在于 DOM 里】，id 撞了就是静默串值。

let _gId = '';    // 正在编辑的群（一级页）
let _gmId = '';   // 正在看的成员（二级页）

// 群内覆盖的两个上限。【保存和注入必须用同一个数】——
// 原来保存 slice(0,3000)、注入 slice(0,400)：用户填了 3000 字只有 400 字进上下文，
// 而且没有任何提示（v0.4.1.4 复查清单 §9.1/§9.2 就是这么抓出来的）。
const GROUP_PERSONA_MAX = 1500;   // 群内人设（替换她自己的设定）
const GROUP_NOTE_MAX = 300;       // 群内补充（加在她设定后面的一两句话）

/** 群设置页入口。角色列表的 ✎、点顶栏群名、裁剪头像回跳都走这里。 */
function editGroupChat(gid) {
  const g = allChars.find(x => x.id === gid);
  if (!isGroup(g)) return;
  _gId = gid;
  _gmId = '';
  renderGroupSettings();
  showView('group');
}

/** 长按（移动端的"右键"）：550ms，和聊天页气泡那边同一套手感 */
function bindLongPress(el, fn) {
  let tm = null;
  const clear = () => { if (tm) { clearTimeout(tm); tm = null; } };
  el.addEventListener('touchstart', () => { clear(); tm = setTimeout(() => { tm = null; fn(); }, 550); }, { passive: true });
  el.addEventListener('touchend', clear);
  el.addEventListener('touchmove', clear);
  el.addEventListener('touchcancel', clear);
}

function groupModeLabel(g) {
  const m = groupMode(g);
  return m === 'weight' ? '按活跃度抽人开口' : (m === 'call' ? '你点名才开口' : '按顺序轮流开口');
}

/**
 * 群设置页的折叠（v0.4.1.6）。
 *
 * 起因（用户实测反馈）：一屏里平铺了成员九宫格 + 4 个文本框 + 发言方式 + 输出 +
 * 参数 + 资料，滚起来太长，「群设定做展开或者小窗口或者二级界面」。
 * 这里复用角色页那套 fold-head / fold-wrap，不另造一套。
 * 展开状态只存在内存（_gFold），不落库 —— 它是"这次看着顺不顺"，不是设定。
 */
let _gFold = {};
const G_FOLDS = [
  ['members', true], ['set', true], ['talk', true],
  ['scene', false], ['style', false], ['params', false], ['data', true],
];
function applyGroupFolds() {
  for (const pair of G_FOLDS) {
    const k = pair[0], def = pair[1];
    const head = $('gf-' + k), wrap = $('gfw-' + k);
    if (!head || !wrap) continue;
    const open = (_gFold[k] === undefined) ? def : !!_gFold[k];
    wrap.classList.toggle('open', open);
    head.classList.toggle('open', open);
    head.onclick = () => {
      _gFold[k] = !wrap.classList.contains('open');
      wrap.classList.toggle('open', _gFold[k]);
      head.classList.toggle('open', _gFold[k]);
    };
  }
}

/** 群记录上属于「表达方式」的那些键（和角色页同一套） */
const G_STYLE_KEYS = ['verbosity', 'descLevel', 'detailDrive', 'povStyle', 'kaomojiFreq', 'emojiFreq'];

/** 一级页：把群记录整个画一遍 */
async function renderGroupSettings() {
  const g = allChars.find(x => x.id === _gId);
  if (!isGroup(g)) { goBack(); return; }
  const ms = groupMembers(g);
  $('g-avatar-lg').innerHTML = g.avatar
    ? '<img src="' + esc(g.avatar) + '" style="width:100%;height:100%;object-fit:cover">' : '👥';
  $('g-name').value = g.name || '';
  $('g-sub').textContent = ms.length + ' 个人 · ' + groupModeLabel(g);
  $('g-member-num').textContent = ms.length ? (ms.length + ' 人') : '';
  $('g-members').innerHTML = ms.map(m => {
    const mc = memberCfgOf(g, m.id);
    const hasP = (Array.isArray(mc.personaItems) && mc.personaItems.length) || String(mc.persona || '').trim();
    const spk = speakOf(g, m.id);
    const mk = mc.muted ? '不参与'
      : (spk <= 0 ? '只做动作' : (spk <= 30 ? '话很少' : (spk >= 71 ? '话多'
        : (hasP ? '群内人设' : (String(mc.note || '').trim() ? '有补充' : '')))));
    const av = m.avatar ? ('<img src="' + esc(m.avatar) + '">') : '🎎';
    return '<div class="g-tile' + (mc.muted ? ' mute' : '') + '" data-gm="' + esc(m.id) + '">'
      + '<div class="av">' + av + '</div>'
      + '<div class="nm">' + esc(m.name) + '</div>'
      + '<div class="mk">' + esc(mk) + '</div></div>';
  }).join('')
  + '<div class="g-tile add" data-gm-add="1"><div class="av">＋</div><div class="nm">加人</div><div class="mk"></div></div>';
  // 群设定
  $('g-note').value = g.groupNote || '';
  $('g-he').value = g.heNote || '';
  $('g-place').value = g.placeNote || '';
  $('g-home').value = g.myEnv || '';
  // 发言 / 输出
  $('g-mode').value = groupMode(g);
  $('g-silence').checked = g.allowSilence === true;
  const autoN = Math.max(0, Math.min(5, Number(g.autoScene) || 0));
  $('g-auto').value = String(autoN);
  $('g-v-auto').textContent = String(autoN);
  $('g-narr').checked = g.narrative !== false;
  // 旁白开关（v0.4.1.6）：不勾 = 不出旁白条，没标名字的行算成上一个说话的人
  $('g-narr-on').checked = g.showNarration !== false;
  $('g-len').value = g.sceneLen || 'mid';
  if ($('g-scenemix')) $('g-scenemix').value = g.sceneMix || 'auto';
  // 表达方式（v0.4.1.6）：这一块和角色页是同一套参数，作用范围换成这个群
  const styleOwn = G_STYLE_KEYS.some(k => g[k] !== undefined && g[k] !== null);
  $('g-ownstyle').checked = styleOwn;
  $('g-style-brief').textContent = styleOwn ? '本群自定义' : '跟随全局';
  loadGroupStyle(g);
  applyGroupFolds();
  // 群自己的参数（三态：不勾 = 跟随全局；勾了才把值写进群记录）
  const own = (g.temperature !== undefined && g.temperature !== null)
           || (g.maxTokens !== undefined && g.maxTokens !== null);
  $('g-ownparams').checked = own;
  // ⚠️ 不能用 `|| 1` 兜底：温度的 0 是合法值（滑杆下限就是 0）——
  //    兜了的话，把群温度调到 0 再进这一页，滑杆显示 1，一保存就把 0 悄悄改成 1。
  const gT = Number(own ? g.temperature : S.temperature);
  const gK = Number(own ? g.maxTokens : S.maxTokens);
  $('g-temp').value = String(Number.isFinite(gT) ? gT : 1);
  $('g-maxtok').value = String(Number.isFinite(gK) ? gK : 2048);
  syncGroupParamUI();
  $('g-try-out').textContent = '';
  // 资料小字
  try {
    const all = await mem.list(_gId);
    const nWho = new Set(all.filter(m => m && m.who).map(m => m.who)).size;
    $('g-mem-sub').textContent = all.length
      ? (all.length + ' 条' + (nWho ? ' · ' + nWho + ' 个人的视角' : ' · 全群共用')) : '还没有';
  } catch (e) { $('g-mem-sub').textContent = '—'; }
  try {
    const ss = await wb.soloAll();
    const one = ss.find(x => x && x.charId === _gId);
    const n = (one && Array.isArray(one.entries)) ? one.entries.length : 0;
    $('g-wb-sub').textContent = n ? (n + ' 条') : '给这个群单独写的词条';
  } catch (e) { $('g-wb-sub').textContent = '—'; }
  bindGroupSettingsOnce();
}

/** 把表达方式那一块画出来（值取"当前生效值"，勾了才写进群记录） */
function groupPovNote(k) {
  const el = $('g-pov-note');
  if (!el) return;
  const p = POV_STYLE_PRESETS.find(x => x.value === k) || POV_STYLE_PRESETS[0];
  el.innerHTML = p.note;
}
function loadGroupStyle(g) {
  const P = effSettings(g, S);
  const own = !!($('g-ownstyle') && $('g-ownstyle').checked);
  const box = $('g-style-box');
  if (box) box.classList.toggle('off-box', !own);
  if ($('g-verbosity')) $('g-verbosity').value = String(P.verbosity || 'medium');
  const descV = (g.descLevel !== undefined && g.descLevel !== null && g.descLevel !== '') ? g.descLevel : 'global';
  if ($('g-desc')) {
    $('g-desc').dataset.v = descV;
    renderSeg('g-desc', DESC_PRESETS, descV, v => { $('g-desc').dataset.v = v; });
  }
  const driveV = g.detailDrive ? g.detailDrive : 'global';
  if ($('g-drive')) {
    $('g-drive').dataset.v = driveV;
    $('g-drive-brief').textContent = driveLabel(driveV);
  }
  const povKey = POV_STYLE_PRESETS.some(x => x.value === (g.povStyle || '')) ? (g.povStyle || '') : (g.povLock ? 'L1' : '');
  if ($('g-pov')) {
    $('g-pov').dataset.v = povKey;
    renderSeg('g-pov', POV_STYLE_PRESETS, povKey, v => { $('g-pov').dataset.v = v; groupPovNote(v); });
    groupPovNote(povKey);
  }
  renderFreqRow('g-kao-freq', 'g-kao-freq-brief', Number(P.kaomojiFreq) || 0, v => { $('g-kao-freq').dataset.v = v; });
  renderFreqRow('g-emoji', 'g-emoji-brief', Number(P.emojiFreq) || 0, v => { $('g-emoji').dataset.v = v; });
}

function syncGroupParamUI() {
  const on = !!($('g-ownparams') && $('g-ownparams').checked);
  const t = $('g-temp'), mt = $('g-maxtok');
  if (t) t.disabled = !on;
  if (mt) mt.disabled = !on;
  const tv = $('g-v-temp'), mv = $('g-v-maxtok');
  if (tv) tv.textContent = (Number(t && t.value) || 0).toFixed(2);
  if (mv) mv.textContent = String(Math.round(Number(mt && mt.value) || 0));
}

/** 一级页的监听只绑一次（每次重画都重绑，所以直接覆盖 onclick） */
function bindGroupSettingsOnce() {
  const box = $('g-members');
  box.querySelectorAll('[data-gm]').forEach(el => {
    const cid = el.dataset.gm;
    el.onclick = () => { openGroupMemberPage(_gId, cid); };
    bindLongPress(el, () => askRemoveMember(cid));
  });
  const addEl = box.querySelector('[data-gm-add]');
  if (addEl) addEl.onclick = () => pickGroupMembers();
  // ⚠️ v0.4.2.1：注释从 v0.4.1.4 起就写着「saveGroupSettings 被 ✓ 和切页时调用」，
  //    但全仓库只有 ✓ 这一个调用点 —— 于是"改完开关直接按返回"= 白改，
  //    用户下次进来发现值弹回旧的那一份。这正是"改了没生效/下次才生效"的体感来源之一。
  //    现在返回键先静默保存再走（静默 = 不再弹一次「群设置已保存」）。
  $('btn-group-back').onclick = async () => { try { await saveGroupSettings(true); } catch (e) { console.error(e); } goBack(); };
  $('btn-group-save').onclick = () => { saveGroupSettings(); };
  $('g-avatar-pick').onclick = () => { $('g-avatar-file').click(); };
  $('g-avatar-file').onchange = async () => {
    const inp = $('g-avatar-file');
    const file = inp.files && inp.files[0];
    inp.value = '';
    if (!file) return;
    try {
      const raw = await fileToDataUrl(file);
      const big = await compressImage(raw, 1600, 0.95);
      openCropper(big, 'group', _gId);
    } catch (e) { console.error(e); toast('这张图读不出来，换一张试试'); }
  };
  $('g-mode').onchange = () => { $('g-try-out').textContent = ''; };
  $('g-try').onclick = () => trySpeakerPreview();
  $('g-auto').oninput = () => { $('g-v-auto').textContent = $('g-auto').value; };
  $('g-ownparams').onchange = () => syncGroupParamUI();
  $('g-ownstyle').onchange = async () => {
    const g = allChars.find(x => x.id === _gId) || {};
    if ($('g-ownstyle').checked && !G_STYLE_KEYS.some(k => g[k] !== undefined && g[k] !== null)) {
      // 第一次勾上：把"当前生效值"当起点填进去，免得一勾全空
      // （和群参数那个滑杆一个道理：用户看到的就是现在生效的那套）
      $('g-ownstyle').checked = true;
    }
    loadGroupStyle(g);
  };
  $('g-drive').onclick = () => {
    if (!$('g-ownstyle').checked) return;
    const cur = $('g-drive').dataset.v || 'global';
    openDrivePicker(cur, v => {
      const nv = v || 'global';
      $('g-drive').dataset.v = nv;
      $('g-drive-brief').textContent = driveLabel(nv);
    }, true);
  };
  $('g-temp').oninput = () => syncGroupParamUI();
  $('g-maxtok').oninput = () => syncGroupParamUI();
  $('g-wb-open').onclick = () => { openGroupWorldbook(_gId); };
  $('g-mem-open').onclick = () => { openGroupMemory(_gId); };
  $('g-del').onclick = () => { deleteGroupConfirm(_gId); };
}

/** 保存一级页 —— saveGroupSettings 的完整实现（被 ✓ 和切页时调用） */
async function saveGroupSettings(silent) {
  const g = (await chars.get(_gId)) || allChars.find(x => x.id === _gId);
  if (!isGroup(g)) return;
  const nm = String($('g-name').value || '').trim();
  if (nm) g.name = nm;
  g.groupNote = String($('g-note').value || '').trim().slice(0, 2000);
  g.heNote = String($('g-he').value || '').trim().slice(0, 1000);
  g.placeNote = String($('g-place').value || '').trim().slice(0, 1000);
  g.myEnv = String($('g-home').value || '').trim().slice(0, 4000);
  const mode = $('g-mode').value;
  g.speakMode = (mode === 'weight' || mode === 'call') ? mode : 'round';
  g.allowSilence = !!$('g-silence').checked;
  g.autoScene = Math.max(0, Math.min(5, Number($('g-auto').value) || 0));
  g.narrative = !!$('g-narr').checked;
  g.showNarration = !!$('g-narr-on').checked;
  g.sceneLen = $('g-len').value || 'mid';
  // 三态：'auto'（抽签，默认）不写进记录 —— 和表达方式那一块同一个道理，
  // 写死一个快照以后就再也跟不上默认值的变化了。
  const mix = $('g-scenemix') ? ($('g-scenemix').value || 'auto') : 'auto';
  if (mix === 'auto') delete g.sceneMix; else g.sceneMix = mix;
  // 表达方式：勾了才写进群记录，不勾就把这些键【删掉】回到跟随全局
  if ($('g-ownstyle').checked) {
    g.verbosity = $('g-verbosity').value || 'medium';
    const dv = $('g-desc').dataset.v || 'global';
    if (dv === 'global') delete g.descLevel; else g.descLevel = dv;
    const drv = $('g-drive').dataset.v || 'global';
    if (drv === 'global') delete g.detailDrive; else g.detailDrive = drv;
    g.povStyle = $('g-pov').dataset.v || '';
    g.kaomojiFreq = Number($('g-kao-freq').dataset.v) || 0;
    g.emojiFreq = Number($('g-emoji').dataset.v) || 0;
  } else {
    for (const k of G_STYLE_KEYS) delete g[k];
  }
  // 保存后小字跟着变
  const styleOwnNow = G_STYLE_KEYS.some(k => g[k] !== undefined && g[k] !== null);
  if ($('g-style-brief')) $('g-style-brief').textContent = styleOwnNow ? '本群自定义' : '跟随全局';
  if ($('g-ownparams').checked) {
    g.temperature = Number($('g-temp').value);
    g.maxTokens = Math.round(Number($('g-maxtok').value));
  } else {
    // 三态：不勾 = 跟随全局。键要【删掉】，不是写一份当前值的快照 ——
    // 写快照的话以后改全局设置，这个群不会再跟着动（FOLLOW_KEYS 那个坑的同一类）。
    delete g.temperature;
    delete g.maxTokens;
  }
  await refreshGroupPersona(g);
  await chars.put({ ...g, updatedAt: Date.now() });
  await loadChars();
  if (curCharId === g.id) { curChar = allChars.find(x => x.id === g.id) || g; renderGroupRoster(); }
  renderCharList();
  // 保存完把这一页重画一遍：副标题（"3 个人 · 按顺序轮流开口"）和几处小字
  // 都是保存【之前】的状态，不重画的话用户会看着一个"改了没反应"的标题
  // （e2e-grouppages 就是这么抓出来的）。
  if ($('view-group') && $('view-group').classList.contains('active')) await renderGroupSettings();
  if (!silent) toast('群设置已保存');
}

/** 「试一次」：概率不给预览，用户没法判断调得对不对 */
function trySpeakerPreview() {
  const g = allChars.find(x => x.id === _gId);
  if (!isGroup(g)) return;
  const ms = groupMembers(g);
  const out = $('g-try-out');
  if (!ms.length) { out.textContent = '群里还没有人。'; return; }
  const mode = groupMode(g);
  if (mode === 'call') {
    out.textContent = '点名模式：你在聊天里 @谁、或者写「谁：」，下一轮就是她开口。';
    return;
  }
  if (mode === 'round') {
    out.textContent = '轮流顺序：' + ms.map((m, i) => (i + 1) + '.' + m.name).join(' → ') + ' → 回到第一个';
    return;
  }
  const sum = ms.reduce((a, m) => a + talkOf(g, m.id), 0);
  // ⚠️ 全是 0 的时候，groupSpeaker 会兜底给第一个人 —— 预览要跟它说的一样，
  //    否则界面写着"每人 0%"，实际却总是同一个人开口（v0.4.1.6）。
  if (sum <= 0) {
    out.textContent = '每个人的活跃度都是 0 —— 抽不出来，实际会固定由「' + (ms[0].name || '') + '」开口。'
      + '把想让她多说话的人往上调一点就行。';
    return;
  }
  out.textContent = '每次开口的机会：' + ms.map(m =>
    m.name + ' ' + Math.round(talkOf(g, m.id) / sum * 100) + '%').join(' · ')
    + '（刚说过的人下一轮权重减半）';
}

/** 长按成员头像 → 移出群 */
async function askRemoveMember(cid) {
  const g = allChars.find(x => x.id === _gId);
  if (!isGroup(g)) return;
  const m = allChars.find(x => x.id === cid);
  if (!m) return;
  if ((g.memberIds || []).length <= 2) { toast('群里至少要留两个人', 3000); return; }
  const ok = await confirmBox('把她移出这个群',
    '<p>把「' + esc(m.name) + '」移出「' + esc(g.name || '这个群') + '」？</p>'
    + '<p>她<b>在群里改过的那份设定会一起删掉</b> —— 留着的话她回来时会悄无声息地复活，你会以为早就清掉了。</p>'
    + '<p>她的角色本身、单聊、记忆都<b>不受影响</b>。</p>', '移出');
  if (!ok) return;
  const cur = (await chars.get(_gId)) || g;
  cur.memberIds = (cur.memberIds || []).filter(x => x !== cid);
  if (cur.memberCfg && typeof cur.memberCfg === 'object') delete cur.memberCfg[cid];
  cur.turnIndex = 0;
  cur.pinId = '';
  await refreshGroupPersona(cur);
  await chars.put({ ...cur, updatedAt: Date.now() });
  await loadChars();
  if (curCharId === cur.id) { curChar = allChars.find(x => x.id === cur.id) || cur; renderGroupRoster(); }
  await renderGroupSettings();
  toast('已把「' + (m.name || '') + '」移出这个群');
}

/** ＋ 加人 / 换人（复用原来的选人弹窗，它本来就是多选） */
function pickGroupMembers() {
  const g = allChars.find(x => x.id === _gId);
  if (!isGroup(g)) return;
  openCharPicker({
    title: '群成员',
    name: g.name || '',
    selected: (g.memberIds || []).slice(),
    excludeGroups: true,
    pickName: '群聊名字',
    namePlaceholder: '比如：周末茶会',
    okText: '保存',
    onOk: async (nm, ids) => {
      if (ids.length < 2) { toast('至少要留两个人，不然就是单聊了', 3200); return; }
      const cur = (await chars.get(_gId)) || g;
      const cur0Ids = (cur.memberIds || []).slice();
      if (nm) cur.name = nm;
      cur.memberIds = ids;
      // 移出的人那份群内设置一起删（和长按移出走同一条规矩）
      if (cur.memberCfg && typeof cur.memberCfg === 'object') {
        const keep = new Set(ids);
        for (const k of Object.keys(cur.memberCfg)) if (!keep.has(k)) delete cur.memberCfg[k];
      }
      if ((Number(cur.turnIndex) || 0) >= ids.length) cur.turnIndex = 0;
      // ⚠️ 新拉进来的人记一个【加入时间】（v0.4.1.7）：
      //    用户原话「把人物拉入群聊的时候会带入已经有了的长期记忆，
      //    我觉得拉进群的时候应该是人物刚创建好的样子」。群的长期记忆是全群共用的，
      //    新来的会被灌一耳朵她没经历过的旧事。有这个时间戳，注入时就能把
      //    【她加入之前】的群共识滤掉；老数据没这个字段 → 不过滤，行为不变。
      const before = new Set(cur0Ids);
      const map0 = Object.assign({}, cur.memberCfg || {});
      for (const id of ids) {
        if (before.has(id)) continue;
        map0[id] = Object.assign({}, map0[id] || {}, { joinedAt: Date.now() });
      }
      const keep0 = new Set(ids);
      for (const k of Object.keys(map0)) if (!keep0.has(k)) delete map0[k];
      cur.memberCfg = map0;
      await refreshGroupPersona(cur);
      await chars.put({ ...cur, updatedAt: Date.now() });
      await loadChars();
      renderCharList();
      if (curCharId === cur.id) { curChar = allChars.find(x => x.id === cur.id) || cur; renderGroupRoster(); }
      await renderGroupSettings();
      toast('成员改好了');
    },
  });
}

/** 删群：连聊天记录 + 群记忆一起删，成员不受影响（v0.4.0 就有，搬到新页面） */
async function deleteGroupConfirm(gid) {
  const g = (await chars.get(gid)) || allChars.find(x => x.id === gid);
  if (!isGroup(g)) return;
  if (destructiveBlocked('删群')) return;
  let n = 0;
  try { n = (await msgs.list(gid, 0, true)).length; } catch (e) { n = 0; }
  const ok = await confirmBox('删除这个群聊',
    '<p>把「' + esc(g.name || '未命名') + '」和它的 <b>' + n + ' 条</b>聊天记录、'
    + '以及<b>群自己的那份长期记忆</b>一起删掉？</p>'
    + '<p><b>成员角色本身不受影响</b> —— 她们各自的单聊、设定、记忆都还在。</p>'
    + '<p>这件事<b>无法撤销</b>。</p>', '删除');
  if (!ok) return;
  await purgeCharEverywhere(gid);
  await settleAfterDelete(gid);
  toast('已删除这个群（成员都还在）');
}

// ---------- 二级页：她在这个群里是什么样 ----------

/** 把群内设置写进去（patch 里值为 null = 删掉这个键） */
async function memberCfgWrite(gid, cid, patch) {
  const cur = (await chars.get(gid)) || allChars.find(x => x.id === gid);
  if (!isGroup(cur)) return null;
  const map = Object.assign({}, cur.memberCfg || {});
  const one = Object.assign({}, map[cid] || {});
  for (const k of Object.keys(patch || {})) {
    if (patch[k] === null) delete one[k]; else one[k] = patch[k];
  }
  // 全空 = 恢复成"完全跟随她本人" —— 别在库里留一个空壳（空壳会让界面显示"已覆盖"）
  if (memberCfgEmpty(one)) delete map[cid]; else map[cid] = one;
  cur.memberCfg = map;
  await refreshGroupPersona(cur);
  await chars.put({ ...cur, updatedAt: Date.now() });
  await loadChars();
  if (curCharId === cur.id) { curChar = allChars.find(x => x.id === cur.id) || cur; renderGroupRoster(); }
  return cur;
}

function memberCfgEmpty(one) {
  if (!one) return true;
  if (String(one.note || '').trim()) return false;
  if (String(one.persona || '').trim()) return false;
  if (Array.isArray(one.personaItems) && one.personaItems.length) return false;
  if (one.muted) return false;
  if (one.actOnly) return false;
  // 说话分量同理：0（只做动作）是合法值，判据必须是"键存在且不等于默认 50"
  if (one.speak !== undefined && one.speak !== null && Number(one.speak) !== 50) return false;
  // ⚠️ 判据不能用 Number(...) 的真假（v0.4.1.6）：活跃度【0 是合法值】
  //    （把某人在概率模式下压到 0 = 基本不让她开口），
  //    而 Number(0) 是 falsy —— 原来会把"只设了活跃度 0"的成员整个当成空壳删掉，
  //    界面上滑杆悄悄回到 50。这一条的判据必须是"键存在且不等于默认值"。
  if (one.talk !== undefined && one.talk !== null && Number(one.talk) !== 50) return false;
  if (one.views && Object.keys(one.views).length) return false;
  if (one.params && Object.keys(one.params).length) return false;
  return true;
}

/** 群内人设的条目（路 B）：[{t:标题, x:正文}]；老数据是整块字符串，这里就地兼容 */
function personaItemsOf(cfg) {
  const arr = Array.isArray(cfg.personaItems) ? cfg.personaItems.filter(x => x && (x.x || x.t)) : [];
  if (arr.length) return arr.map(x => ({ t: String(x.t || ''), x: String(x.x || '') }));
  const raw = String(cfg.persona || '').trim();
  return raw ? [{ t: '', x: raw }] : [];
}

async function openGroupMemberPage(gid, cid) {
  _gId = gid;
  _gmId = cid;
  await renderGroupMemberPage();
  showView('gmember');
}

async function renderGroupMemberPage() {
  const g = allChars.find(x => x.id === _gId);
  const m = allChars.find(x => x.id === _gmId);
  if (!isGroup(g) || !m) { goBack(); return; }
  const cfg = memberCfgOf(g, m.id);
  $('gm-title').textContent = '角色在本群';
  $('gm-avatar').innerHTML = m.avatar
    ? '<img src="' + esc(m.avatar) + '" style="width:100%;height:100%;object-fit:cover">' : '🎎';
  $('gm-name').textContent = m.name || '';
  const joined = Number(cfg.joinedAt) || 0;
  $('gm-sub').textContent = '她在「' + (g.name || '这个群') + '」里 · 只影响这个群'
    + (joined ? (' · ' + new Date(joined).toLocaleDateString('zh-CN') + ' 加入') : '');
  const items = personaItemsOf(cfg);
  $('gm-persona-brief').textContent = items.length ? ('已覆盖 · ' + items.length + ' 条') : '跟随角色本身';
  const note = String(cfg.note || '').trim();
  $('gm-note-brief').textContent = note ? (note.slice(0, 14) + (note.length > 14 ? '…' : '')) : '没写';
  const views = (cfg.views && typeof cfg.views === 'object') ? cfg.views : {};
  const nv = Object.keys(views).filter(k => String(views[k] || '').trim()).length;
  $('gm-views-brief').textContent = nv ? (nv + ' 条') : '没写';
  const pr = (cfg.params && typeof cfg.params === 'object') ? cfg.params : {};
  const hasP = Object.keys(pr).length > 0;
  $('gm-params-brief').textContent = hasP
    ? ('温度 ' + Number(pr.temperature).toFixed(2) + ' · ' + Math.round(Number(pr.maxTokens))) : '跟随全局';
  $('gm-talk').value = String(talkOf(g, m.id));
  $('gm-speak').value = String(speakOf(g, m.id));
  $('gm-muted').checked = !!cfg.muted;
  // 两个滑块旁边各写一句"这一档是什么意思"，滑动时实时变
  const paint = () => {
    const t = Number($('gm-talk').value), sp = Number($('gm-speak').value);
    $('gm-v-talk').textContent = String(t);
    $('gm-v-speak').textContent = String(sp);
    $('gm-t-talk').textContent = t <= 10 ? '几乎不出现' : (t <= 30 ? '偶尔露面' : (t <= 70 ? '正常' : (t <= 90 ? '经常在' : '几乎场场都在')));
    $('gm-t-speak').textContent = speakBand(sp);
  };
  paint();
  // 同上一级页：返回键先静默存一遍（成员页那两个滑杆改完直接返回，原来也是白改）
  $('btn-gm-back').onclick = async () => {
    try { await memberCfgWrite(_gId, _gmId, {
      talk: (Number($('gm-talk').value) === 50 ? null : Number($('gm-talk').value)),
      speak: (Number($('gm-speak').value) === 50 ? null : Number($('gm-speak').value)),
      muted: !!$('gm-muted').checked,
    }); } catch (e) { console.error(e); }
    goBack(); await renderGroupSettings();
  };
  $('btn-gm-save').onclick = async () => {
    const t = Number($('gm-talk').value);
    const sp = Number($('gm-speak').value);
    await memberCfgWrite(_gId, _gmId, {
      talk: (t === 50 ? null : t),
      speak: (sp === 50 ? null : sp),
      muted: !!$('gm-muted').checked,
      actOnly: null,   // 老开关退化成"说话分量 = 0"，不再单独存
    });
    await renderGroupMemberPage();
    toast('改好了（只在这个群里生效）');
  };
  $('gm-talk').oninput = paint;
  $('gm-speak').oninput = paint;
  $('gm-persona-open').onclick = () => { openGroupPersonaEditor(_gId, _gmId); };
  $('gm-note-open').onclick = () => { openGroupNoteEditor(_gId, _gmId); };
  $('gm-views-open').onclick = () => { openGroupViewsEditor(_gId, _gmId); };
  $('gm-params-open').onclick = () => { openGroupParamsEditor(_gId, _gmId); };
  $('gm-full').onclick = () => { openCharEdit(m.id); };
  $('gm-reset').onclick = async () => {
    const ok = await confirmBox('恢复成跟随角色本身',
      '<p>把「' + esc(m.name) + '」在<b>这个群里</b>的全部单独设置清掉？</p>'
      + '<p>清掉之后她在这个群里就是用她自己那份设定。<b>她本人的卡一个字都不会动。</b></p>', '恢复');
    if (!ok) return;
    await memberCfgWrite(_gId, _gmId, { note: null, persona: null, personaItems: null, muted: null, talk: null, speak: null, actOnly: null, views: null, params: null });
    await renderGroupMemberPage();
    toast('已恢复成跟随角色本身');
  };
}

// ---------- 三级：四个弹窗 ----------

/** 群内人设（条目化）。分条写才好改：一条讲性格，一条讲她在这个群里跟谁什么关系。 */
function openGroupPersonaEditor(gid, cid) {
  const g = allChars.find(x => x.id === gid);
  const m = allChars.find(x => x.id === cid);
  if (!isGroup(g) || !m) return;
  let items = personaItemsOf(memberCfgOf(g, cid));
  if (!items.length) items = [{ t: '', x: '' }];
  const box = $('modal-text');
  $('modal-title').textContent = '她在群内的人设';
  $('modal-ok').textContent = '保存';
  $('modal-cancel').textContent = '取消';
  const read = () => {
    items = items.map((it, i) => {
      const t = box.querySelector('[data-t="' + i + '"]');
      const x = box.querySelector('[data-x="' + i + '"]');
      return { t: t ? t.value : it.t, x: x ? x.value : it.x };
    });
  };
  const cnt = () => {
    const n = items.reduce((a, it) => a + String(it.x || '').length, 0);
    const el = $('gp-cnt');
    if (el) el.textContent = '共 ' + n + ' / ' + GROUP_PERSONA_MAX + ' 字（超出的部分会被截掉）';
  };
  const draw = () => {
    box.innerHTML = '<p class="hint-text" style="margin:0 0 10px">这里写的会<b>替换</b>角色自己的设定，只在这个群生效。全部都空 = 跟随角色本身。</p>'
      + items.map((it, i) => '<div class="gp-item" data-i="' + i + '">'
          + '<div class="gp-row"><input type="text" data-t="' + i + '" placeholder="这条叫什么（可以空着）" value="' + esc(it.t) + '">'
          + '<button class="icon-btn" data-del="' + i + '">✕</button></div>'
          + '<textarea rows="3" data-x="' + i + '" placeholder="写她在这个群里是什么样…">' + esc(it.x) + '</textarea>'
          + '</div>').join('')
      + '<button class="ghost-btn sm" id="gp-add">＋ 加一条</button>'
      + '<div class="hint-text" id="gp-cnt"></div>';
    cnt();
    box.querySelectorAll('[data-del]').forEach(b => {
      b.onclick = () => { read(); items.splice(Number(b.dataset.del), 1); if (!items.length) items = [{ t: '', x: '' }]; draw(); };
    });
    box.querySelectorAll('[data-x]').forEach(t2 => { t2.oninput = () => { read(); cnt(); }; });
    box.querySelectorAll('[data-t]').forEach(t2 => { t2.oninput = () => { read(); }; });
    $('gp-add').onclick = () => { read(); items.push({ t: '', x: '' }); draw(); };
  };
  draw();
  $('modal').classList.remove('hidden');
  $('modal-cancel').onclick = () => { $('modal').classList.add('hidden'); };
  $('modal-ok').onclick = async () => {
    read();
    let total = 0;
    const clean = [];
    for (const it of items) {
      const x0 = String(it.x || '').trim();
      if (!x0) continue;
      const room = Math.max(0, GROUP_PERSONA_MAX - total);
      const x = x0.slice(0, room);
      if (!x) continue;
      total += x.length;
      clean.push({ t: String(it.t || '').trim().slice(0, 40), x: x });
    }
    await memberCfgWrite(gid, cid, {
      personaItems: clean.length ? clean : null,
      persona: clean.length ? clean.map(it => (it.t ? it.t + '：' : '') + it.x).join('\n') : null,
    });
    $('modal').classList.add('hidden');
    await renderGroupMemberPage();
    toast(clean.length ? '改好了（只在这个群里生效）' : '已恢复成跟随角色本身');
  };
}

/** 群内补充：加在她设定后面的一两句话 */
function openGroupNoteEditor(gid, cid) {
  const g = allChars.find(x => x.id === gid);
  const m = allChars.find(x => x.id === cid);
  if (!isGroup(g) || !m) return;
  const cfg = memberCfgOf(g, cid);
  $('modal-title').textContent = '她在这个群里的补充';
  $('modal-ok').textContent = '保存';
  $('modal-cancel').textContent = '取消';
  $('modal-text').innerHTML = '<p class="hint-text" style="margin:0 0 10px">加在她自己设定后面的一两句话，比如「在这个群里她话少，基本只跟乙搭腔」。</p>'
    + '<textarea id="gn-note" rows="4" placeholder="在这个群里，她…">' + esc(cfg.note || '') + '</textarea>'
    + '<div class="hint-text" id="gn-cnt"></div>';
  const sync = () => {
    const n = String($('gn-note').value || '').length;
    $('gn-cnt').textContent = '共 ' + n + ' / ' + GROUP_NOTE_MAX + ' 字';
  };
  $('gn-note').oninput = sync;
  sync();
  $('modal').classList.remove('hidden');
  $('modal-cancel').onclick = () => { $('modal').classList.add('hidden'); };
  $('modal-ok').onclick = async () => {
    const v = String($('gn-note').value || '').trim().slice(0, GROUP_NOTE_MAX);
    await memberCfgWrite(gid, cid, { note: v || null });
    $('modal').classList.add('hidden');
    await renderGroupMemberPage();
    toast(v ? '改好了（只在这个群里生效）' : '已清掉');
  };
}

/** 她怎么看群里这些人（v0.4.1.4 新增）。
 *  用户举的例子是「A 觉得 B 比自己会照顾人」这种。
 *  ⚠️ 它【不能】靠长期记忆做：记忆是事件、会过期、还会被话题相关性筛掉（只留 24 条），
 *     而"她对某个人的判断"是每轮都该在场的东西 —— 所以它是设定，不是记忆。 */
function openGroupViewsEditor(gid, cid) {
  const g = allChars.find(x => x.id === gid);
  const m = allChars.find(x => x.id === cid);
  if (!isGroup(g) || !m) return;
  const others = groupMembers(g).filter(x => x.id !== cid);
  const cfg = memberCfgOf(g, cid);
  const views = (cfg.views && typeof cfg.views === 'object') ? cfg.views : {};
  $('modal-title').textContent = m.name + '怎么看她们';
  $('modal-ok').textContent = '保存';
  $('modal-cancel').textContent = '取消';
  $('modal-text').innerHTML = '<p class="hint-text" style="margin:0 0 10px">用<b>她的口气</b>写她对每个人的看法 —— 每轮都会带上，所以写的是「她一直这么想」，不是「这一次提了一嘴」。留空 = 不提。</p>'
    + (others.length ? others.map(o =>
        '<label class="field" style="margin-top:10px"><span>' + esc(o.name) + '</span>'
        + '<textarea rows="2" data-v="' + esc(o.id) + '" placeholder="比如：比他细心，也更会照顾人">'
        + esc(views[o.id] || '') + '</textarea></label>').join('')
      : '<p class="hint-text">群里还没有别人。</p>');
  $('modal').classList.remove('hidden');
  $('modal-cancel').onclick = () => { $('modal').classList.add('hidden'); };
  $('modal-ok').onclick = async () => {
    const next = {};
    $('modal-text').querySelectorAll('[data-v]').forEach(t2 => {
      const v = String(t2.value || '').trim().slice(0, 120);
      if (v) next[t2.dataset.v] = v;
    });
    await memberCfgWrite(gid, cid, { views: Object.keys(next).length ? next : null });
    $('modal').classList.add('hidden');
    await renderGroupMemberPage();
    toast('改好了（只在这个群里生效）');
  };
}

/** 她在群里的参数（温度 / 最大长度）。不勾 = 跟随全局那份。 */
function openGroupParamsEditor(gid, cid) {
  const g = allChars.find(x => x.id === gid);
  const m = allChars.find(x => x.id === cid);
  if (!isGroup(g) || !m) return;
  const cfg = memberCfgOf(g, cid);
  const pr = (cfg.params && typeof cfg.params === 'object') ? cfg.params : {};
  const own = Object.keys(pr).length > 0;
  // 同上：0 是合法的温度值，不能拿 || 兜
  const tRaw = Number(own ? pr.temperature : S.temperature);
  const kRaw = Number(own ? pr.maxTokens : S.maxTokens);
  const t0 = Number.isFinite(tRaw) ? tRaw : 1;
  const k0 = Number.isFinite(kRaw) ? kRaw : 2048;
  $('modal-title').textContent = '角色在本群的参数';
  $('modal-ok').textContent = '保存';
  $('modal-cancel').textContent = '取消';
  $('modal-text').innerHTML = '<p class="hint-text" style="margin:0 0 10px">只在这个群里生效。不勾就跟随 ⚙ 全局那份（也跟随这个群自己的参数）。</p>'
    + '<label class="look-switch"><input type="checkbox" id="gmp-own"' + (own ? ' checked' : '') + '><span>角色在本群用自己的参数</span></label>'
    + '<label class="field" style="margin-top:10px"><span>温度 <b id="gmp-v-temp">' + t0.toFixed(2) + '</b></span>'
    + '<input id="gmp-temp" type="range" min="0" max="2" step="0.05" value="' + t0 + '"></label>'
    + '<label class="field"><span>最大回复长度 <b id="gmp-v-maxtok">' + Math.round(k0) + '</b></span>'
    + '<input id="gmp-maxtok" type="range" min="256" max="8192" step="128" value="' + Math.round(k0) + '"></label>';
  const sync = () => {
    const on = $('gmp-own').checked;
    $('gmp-temp').disabled = !on;
    $('gmp-maxtok').disabled = !on;
    $('gmp-v-temp').textContent = Number($('gmp-temp').value).toFixed(2);
    $('gmp-v-maxtok').textContent = String(Math.round(Number($('gmp-maxtok').value)));
  };
  $('gmp-own').onchange = sync;
  $('gmp-temp').oninput = sync;
  $('gmp-maxtok').oninput = sync;
  sync();
  $('modal').classList.remove('hidden');
  $('modal-cancel').onclick = () => { $('modal').classList.add('hidden'); };
  $('modal-ok').onclick = async () => {
    const on = $('gmp-own').checked;
    const params = on
      ? { temperature: Number($('gmp-temp').value), maxTokens: Math.round(Number($('gmp-maxtok').value)) }
      : null;
    await memberCfgWrite(gid, cid, { params: params });
    $('modal').classList.add('hidden');
    await renderGroupMemberPage();
    toast(on ? '改好了（只在这个群里生效）' : '已恢复成跟随全局');
  };
}

/** 群记忆：跳去 ⚙ → 记忆管理，并把这个群展开、滚到它 */
async function openGroupMemory(gid) {
  const g = allChars.find(x => x.id === gid);
  if (!isGroup(g)) return;
  $('modal-title').textContent = '这个群的长期记忆';
  $('modal-ok').textContent = '关闭';
  $('modal-cancel').textContent = '关闭';
  const box = $('modal-text');
  const draw = async () => {
    const items = await mem.list(gid);
    const mineN = items.filter(m => m && m.mine).length;
    box.innerHTML = '<p class="hint-text" style="margin:0 0 10px">'
      + '按<b>谁的视角</b>分开：她自己的 + 全群共识会进她的上下文，别人的私事她看不到。<br>'
      + '你自己加的（' + mineN + ' 条）在自动整理时受保护。'
      + '</p>'
      + '<div id="gm-list">' + memBodyByWho(items) + '</div>'
      + '<div class="mem-add-row"><input id="gm-new" type="text" placeholder="给这个群加一条（算大家都知道的）…">'
      + '<button class="ghost-btn sm" id="gm-add">加</button></div>';
    // 这一层只做"看 / 删 / 加"：点一条去改文本仍然走 ⚙ 的记忆管理，
    // 免得两个弹窗叠在一起（#modal 只有一个）。
    box.querySelectorAll('.mem-item.tap').forEach(el => el.classList.remove('tap'));
    box.querySelectorAll('[data-cdel]').forEach(b => {
      b.onclick = async (e) => {
        e.stopPropagation();
        // 同 bindMemItems（v0.5.2.2，外部评审 P0-3）：界面删除一律软删。
        const ok = await confirmBox('删掉这条记忆？',
          '它不再进提示词，但不会立刻消失 —— 在「已删除」里还能恢复。', '删掉');
        if (!ok) return;
        await mem.softDel(b.dataset.cdel);
        await draw();
      };
    });
    const addBtn = $('gm-add');
    if (addBtn) addBtn.onclick = async () => {
      const t = String(($('gm-new') || {}).value || '').trim();
      if (!t) return;
      await mem.add({ id: uid(), charId: gid, text: t, kind: 'fact', untilDay: null, mine: true, ts: Date.now() });
      await draw();
      toast('加上了');
    };
  };
  await draw();
  $('modal').classList.remove('hidden');
  const close = () => { $('modal').classList.add('hidden'); };
  $('modal-ok').onclick = close;
  $('modal-cancel').onclick = close;
}

/**
 * 群世界书（v0.4.1.6）：一次看清"这个群里到底有哪些词条在生效"。
 *
 * 起因（用户实测提问）：他给群加了人之后，群世界书页是空的 ——
 * 因为那一页显示的是【群自己的】条目，而成员的单独条目和她们所在的世界书角色组
 * 是走 wbEffectiveIds(charId) 自动带进来的，界面上一个字都没说。
 * 这里上半写这个群自己的，下半把成员带进来的列出来（只读，标上属于谁）。
 */
async function openGroupWorldbook(gid) {
  const g = allChars.find(x => x.id === gid);
  if (!isGroup(g)) return;
  const own = await wb.solo(gid);
  const ownN = (own && Array.isArray(own.entries)) ? own.entries.length : 0;
  const allGroups = await wb.groups();
  const ms = groupMembers(g);
  let total = 0;
  const rows = [];
  for (const m of ms) {
    const solo = await wb.solo(m.id);
    const se = (solo && Array.isArray(solo.entries)) ? solo.entries : [];
    const inGroups = allGroups.filter(x => (x.members || []).indexOf(m.id) >= 0);
    let n = se.length;
    for (const grp of inGroups) n += (grp.entries || []).length;
    total += n;
    rows.push('<button class="pick-row" data-mw="' + esc(m.id) + '">'
      + '<span>' + esc(m.name) + '</span>'
      + '<em>' + (n ? ('带来 ' + n + ' 条') : '还没有') + '</em>'
      + '<i class="fold-arrow">›</i></button>');
  }
  $('modal-title').textContent = '这个群的世界书';
  $('modal-ok').textContent = '去编辑群自己的条目';
  $('modal-cancel').textContent = '关闭';
  $('modal-text').innerHTML = '<p class="hint-text" style="margin:0 0 10px">'
    + '群里生效的词条 = <b>这个群自己的 ' + ownN + ' 条</b> + <b>成员带进来的</b>（她们各自的单独设定，'
    + '以及她们所在的世界书角色组）。现在一共 <b>' + (ownN + total) + ' 条</b>在生效。'
    + '</p>'
    + '<p class="hint-text" style="margin:0 0 8px">点某个人，看她带了哪些进来。</p>'
    + (rows.length ? rows.join('') : '<div class="sys-line">群里还没有人。</div>');
  $('modal').classList.remove('hidden');
  $('modal-cancel').onclick = () => { $('modal').classList.add('hidden'); };
  $('modal-ok').onclick = () => { $('modal').classList.add('hidden'); openWbSolo(gid); };
  $('modal-text').querySelectorAll('[data-mw]').forEach(b => {
    b.onclick = () => { openGroupMemberWb(gid, b.dataset.mw); };
  });
}

/**
 * 三级窗口：她带进群里的世界书（v0.4.1.7）。
 *
 * 用户要的形态：「角色带来的世界书那些内容变成一个入口按钮，按钮上显示人物名字和带来了多少条。
 * 点了角色后进入对应角色的三级窗口，三级窗口类似聊天框点右上角世界书后进去看到的格式，
 * 对世界书的修改增减参考右上角世界书的…不要给我直接跳转到右上角的世界书界面设置」。
 *
 * 所以这里【不跳转】，就地列出 + 就地改。两条规矩：
 *   · 她自己那份【单独设定】可以开关 / 改 / 删 / 加 —— 就是她的世界书，单聊里同步生效（界面写明）
 *   · 她所在的【世界书角色组】只读：那份是组里所有人共用的，从这里改会牵动别人
 */
async function openGroupMemberWb(gid, memberId) {
  const g = allChars.find(x => x.id === gid);
  const m = allChars.find(x => x.id === memberId);
  if (!isGroup(g) || !m) return;
  const ctx = { kind: 'solo', id: memberId };
  const entries = await wbLoadEntries(ctx);
  const allGroups = await wb.groups();
  const inGroups = allGroups.filter(x => (x.members || []).indexOf(memberId) >= 0);
  const groupRows = [];
  for (const grp of inGroups) {
    for (const e of (grp.entries || [])) groupRows.push({ e: e, from: grp.name || '角色组' });
  }
  $('modal-title').textContent = m.name + ' 的世界书';
  $('modal-ok').textContent = '加一条';
  $('modal-cancel').textContent = '返回';
  const draw = () => {
    const list = entries.length
      ? entries.map((e, i) => '<div class="wb-item" data-me="' + i + '">'
          + '<div class="wi-head"><span class="wi-title">' + esc(e.title || ('条目 ' + (i + 1))) + '</span>'
          + (e.pos === 'always' ? '<span class="wi-pos">一直生效</span>'
             : (e.pos === 'tail' ? '<span class="wi-pos">临场</span>' : ''))
          + (e.on === false ? '<span class="wi-off">已关闭</span>' : '')
          + '</div>'
          + '<div class="wi-keys">' + ((e.keys || []).length
              ? (e.keys || []).map(k => '<span class="wi-key">' + esc(k) + '</span>').join('') 
              : '<span class="wi-key">不看触发词</span>') + '</div>'
          + '<div class="wi-body">' + esc(String(e.content || '').slice(0, 160)) + '</div>'
          + '<div class="wi-btns">'
          + '<button class="ghost-btn sm" data-mt="' + i + '">' + (e.on === false ? '启用' : '停用') + '</button>'
          + '<button class="ghost-btn sm" data-med="' + i + '">编辑</button>'
          + '<button class="ghost-btn sm" data-mdel="' + i + '">删除</button>'
          + '</div></div>').join('')
      : '<div class="sys-line">她还没有单独设定。</div>';
    const grpList = groupRows.length
      ? '<p class="hint-text" style="margin:14px 0 6px">她所在的<b>世界书角色组</b>（组里所有人共用，这里只读）：</p>'
        + groupRows.map(x => '<div class="wb-item" style="padding:8px 10px">'
            + '<div class="wi-head"><span class="wi-title">' + esc(x.e.title || '（没标题）') + '</span>'
            + (x.e.pos === 'always' ? '<span class="wi-pos">一直生效</span>' : '')
            + (x.e.on === false ? '<span class="wi-off">已关闭</span>' : '')
            + '<span class="wi-key" style="margin-left:auto">' + esc(x.from) + '</span></div></div>').join('')
      : '';
    $('modal-text').innerHTML = '<p class="hint-text" style="margin:0 0 10px">'
      + '下面这些是<b>她自己的世界书</b>（' + entries.length + ' 条）—— 改了<b>单聊里也一样</b>，'
      + '因为它本来就是她这个角色的一部分。<br>只读的那部分是角色组共用的，不在这里改。'
      + '</p>'
      + list + grpList;
    const box = $('modal-text');
    box.querySelectorAll('[data-mt]').forEach(b => b.onclick = async () => {
      const i = Number(b.dataset.mt);
      const next = entries.slice();
      next[i] = Object.assign({}, next[i], { on: next[i].on === false });
      await wbSaveEntries(ctx, next);
      await openGroupMemberWb(gid, memberId);
    });
    box.querySelectorAll('[data-mdel]').forEach(b => b.onclick = async () => {
      const i = Number(b.dataset.mdel);
      const ok = await confirmBox('删掉这条设定',
        '<p>把「' + esc(entries[i].title || ('条目 ' + (i + 1))) + '」从<b>' + esc(m.name) + '</b>的世界书里删掉？</p>'
        + '<p>她的单聊也会跟着少这一条。这件事<b>无法撤销</b>。</p>', '删除');
      if (!ok) return;
      const next = entries.slice();
      next.splice(i, 1);
      await wbSaveEntries(ctx, next);
      await openGroupMemberWb(gid, memberId);
    });
    box.querySelectorAll('[data-med]').forEach(b => b.onclick = async () => {
      await editMemberWbEntry(gid, memberId, Number(b.dataset.med));
    });
  };
  draw();
  $('modal').classList.remove('hidden');
  $('modal-cancel').onclick = () => { openGroupWorldbook(gid); };
  $('modal-ok').onclick = async () => { await editMemberWbEntry(gid, memberId, -1); };
}

/** 借现有的条目编辑弹窗改她的某一条（改完回到三级窗口） */
async function editMemberWbEntry(gid, memberId, index) {
  // ⚠️ v0.5.8：ctx 走参数，不再「设全局 → finally 还原」。
  //
  // 那个模式在这里必然失效：openEntryEditor 只挂按钮就返回，用户还没点保存，
  // finally 早就把 _wbCtx 还原了。等他点的时候，保存用的是还原后的上下文 ——
  // 要么写进上一个角色/组，要么直接抛 TypeError（因为 prevCtx 多半是 null），
  // 而两种表现都【没有任何提示】：弹窗照常关掉，改动一个字没存。
  const ctx = { kind: 'solo', id: memberId };
  await openEntryEditor(index, ctx);
  // ⚠️ 条目编辑弹窗用的是同一个 #modal：这里把它的两个按钮包一层，
  //    存/取消之后自动回到三级窗口，用户不会掉进"世界书总列表"那一页。
  const ok0 = $('modal-ok').onclick, cancel0 = $('modal-cancel').onclick;
  $('modal-ok').onclick = async () => {
    if (ok0) await ok0();
    await openGroupMemberWb(gid, memberId);
  };
  $('modal-cancel').onclick = async () => {
    if (cancel0) await cancel0();
    await openGroupMemberWb(gid, memberId);
  };
}/**
 * 新建一个群。
 * ⚠️ 群不是"角色的复制品"，它自己的角色级参数一律【不设】——
 *    全走全局设置（effSettings 读不到 char[k] 就落回全局，天然如此）。
 *    这样群里改参数不会和成员各自的设置打架。
 */
function openGroupChatCreator() {
  openCharPicker({
    title: '新建群聊',
    name: '',
    selected: [],
    excludeGroups: true,
    pickName: '群聊名字',
    namePlaceholder: '比如：周末茶会',
    okText: '建群',
    onOk: async (nm, ids) => {
      if (ids.length < 2) { toast('至少要选两个人，不然就是单聊了', 3200); return; }
      const g = {
        id: uid(),
        name: nm,
        isGroup: true,
        memberIds: ids,
        groupNote: '',
        speakMode: 'round',
        turnIndex: 0,
        avatar: null,
        greeting: '（' + ids.map(i => (allChars.find(c => c.id === i) || {}).name || '').filter(Boolean).join('、') + ' 都在。）',
        presetKey: 'blank',
        createdAt: Date.now(),
      };
      // 建群那一刻所有人都是"一开始就在"（v0.4.1.7）：记下时间，以后中途拉人进来才有得比。
      g.memberCfg = {};
      for (const id of ids) g.memberCfg[id] = { joinedAt: Date.now() };
      g.persona = composeGroupPersona(g);
      await chars.put({ ...g, updatedAt: Date.now() });
      await loadChars();
      renderCharList();
      await selectChar(g.id);
      resetTo('chat');
      toast('建好了「' + nm + '」。点顶部那排名字可以指定下一轮谁先说', 5000);
    },
  });
}

// editGroupChat 已搬到上面的「群设置页」一节（v0.4.1.4）：群不再走选人弹窗。

/**
 * 彻底删掉一个「角色 / 群」以及挂在它名下的一切（v0.4.0 复查抽出来的）。
 *
 * 抽出来的原因：群也要能删，而删一个要清【六样】—— 角色本体、聊天记录（含归档）、
 * 长期记忆、世界书（成员身份 + 单独条目）、按 id 存的 kv 键、现实时间存档位。
 * 在群那边抄一份 = 以后加一样漏一样。这个位置历史上已经漏过三次
 * （v1.21.24 硬编码 10 个前缀漏了 memArchiveLastAt、v1.21.35 漏了 memNeedTidy、
 *  v1.21.36 才改成扫库），所以这次不再复制第二份。
 */
async function purgeCharEverywhere(id) {
  if (!id) return;
  // 小说层（v0.5.2）：规格 §12 硬规则 —— 删角色要问保留作品还是一起删，默认保留。
  // 保留 = 把 charId 解绑、记下她的名字，书架里还能显示这是谁的戏。
  // 必须放在 chars.del 之前：删完就读不到名字了。
  try {
    const scN = (await scenes.byChar(id)).length;
    if (scN) {
      let nm = "";
      try { const c0 = await chars.get(id); nm = (c0 && c0.name) || ""; } catch (e) { nm = ""; }
      const delToo = await confirmBox(
        "她还有 " + scN + " 场戏",
        "角色删掉之后，这些戏还能留着看（书架里会显示她的名字）。<br><b>要一起删掉吗？</b>",
        "一起删掉"
      );
      if (delToo) await scenes.delByChar(id);
      else await scenes.detachChar(id, nm);
    }
  } catch (e) { /* 场景处理失败不该挡住删角色本身 */ }
  try { await wb.purgeChar(id); } catch { /* 清不掉也不影响删除本身 */ }
  // v0.5.6：审计属于这个角色，角色没了它就没意义。
  // 下面那段"任何以 ':<id>结尾' 的键都清掉"够不到 memAudit:<charId> ——
  // 它是以 charId 结尾没错，但那一段是按 kv 全表扫，多一条显式的更稳。
  try { await auditClear(id); } catch { /* 清不掉不影响删除本身 */ }
  await chars.del(id);
  // ⚠️ 不再靠人工维护前缀表：任何以 ':<id>结尾' 的键都清掉。
  //    角色 id 是 uid() 生成的、永不复用，所以不会误删别的角色的键。
  try {
    const allKv = await kv.entries();
    for (const e of allKv) {
      const k = String(e.k || '');
      // v0.5.3.7 补：群聊 psyche 键是【三段】'psyche:<组id>:<成员id>'，以成员 id 结尾 ——
      //   删【群】时结尾对不上，会留下一堆再也用不到的脏键（删单个成员靠 endsWith 就能清）。
      if (k.endsWith(':' + id) || k.endsWith(':' + id + ':real') || k.startsWith('psyche:' + id + ':')) {
        try { await kv.del(e.k); } catch { /* 单条清不掉不影响整体 */ }
      }
    }
  } catch {
    for (const k of [...BACKUP_KV_PREFIXES, 'memTidyBackup:']) {
      try { await kv.del(k + id); } catch { /* 清不掉也不影响删除 */ }
    }
  }
  // ⚠️ clock:<id>:real 是【另一个键】（现实时间模式的存档位）——
  //    上面扫尾缀那圈能覆盖它，但扫库失败退回按清单清时会漏，所以再显式删一次。
  try { await kv.del('clock:' + id + ':real'); } catch { /* 同上 */ }
}

/** 删完之后把当前会话收到一个还存在的地方（删的可能正是正在聊的那个） */
async function settleAfterDelete(oldId) {
  await loadChars();
  if (!allChars.length) { await showEmptyChat(); }
  else if (allChars.some(c => c.id === curCharId)) await selectChar(curCharId);
  else await selectChar(allChars[0].id);
  renderCharList();
  resetTo('chat');
}

/** 点/长按头像该进哪一页：群进「改成员」，普通角色进编辑页（v0.4.0 复查） */
function openEditFor(id) {
  const c = allChars.find(x => x.id === id) || (curCharId === id ? curChar : null);
  if (isGroup(c)) { editGroupChat(id); return; }
  openCharEdit(id);
}

// ================= 搜聊天记录（v0.5.4.7）=================
//
// 只搜【消息正文】。记忆只有几十条、设置页本来就能看，纳进来是自找麻烦。
// 数据直接读全表过滤，不建索引表、不上向量 —— 全库几千条扫一遍是几十毫秒级。
// ⚠️ 不要动 renderMessages 的分页窗口（MSG_PAGE）：搜索是查库，不是查 DOM。
let _searchTimer = 0;
const SEARCH_MIN = 2;   // 少于两个字不搜（否则每按一个键就是一次全表扫）

/** 打开搜索弹窗。预填内容只有从长按菜单进来时才带 */
function openSearch(prefill) {
  const m = $('search-modal');
  if (!m) return;
  m.classList.remove('hidden');
  const inp = $('search-input');
  if (inp) {
    inp.value = prefill || '';
    setTimeout(() => inp.focus(), 50);
  }
  if (prefill) runChatSearch(prefill);
  else {
    const box = $('search-results');
    if (box) box.innerHTML = '<div class="sys-line">输入至少 ' + SEARCH_MIN + ' 个字</div>';
  }
}

function closeSearch() {
  const m = $('search-modal');
  if (m) m.classList.add('hidden');
}

/** 命中行：前后各留 20 字，换行压成空格（一条结果最多两行，多了读不完） */
function searchSnippet(text, q) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  const i = flat.indexOf(q);
  if (i < 0) return '';
  const a = Math.max(0, i - 20), b = Math.min(flat.length, i + q.length + 20);
  return (a > 0 ? '…' : '') + flat.slice(a, b) + (b < flat.length ? '…' : '');
}

function searchHl(text, q) {
  const s = esc(text);
  const e = esc(q);
  if (!e) return s;
  return s.split(e).join('<mark>' + e + '</mark>');
}

async function runChatSearch(q) {
  const box = $('search-results');
  if (!box) return;
  q = String(q || '').trim();
  if (q.length < SEARCH_MIN) {
    box.innerHTML = '<div class="sys-line">输入至少 ' + SEARCH_MIN + ' 个字</div>';
    return;
  }
  const hits = [];
  for (const c of allChars) {
    let list = [];
    try { list = await msgs.list(c.id, 0, true); } catch { continue; }   // true = 含归档
    for (const m of list) {
      if (!m || m.deletedAt) continue;                                   // 删掉的不搜
      const t = String(m.content || '');
      const i = t.indexOf(q);
      if (i < 0) continue;
      hits.push({ c, m, i });
    }
  }
  if (!hits.length) {
    box.innerHTML = '<div class="sys-line">没搜到「' + esc(q) + '」</div>';
    return;
  }
  // 角色内按时间倒序；角色之间按"这个角色有几条"排（命中多的排前面，更好找）
  const byCid = new Map();
  for (const h of hits) {
    if (!byCid.has(h.c.id)) byCid.set(h.c.id, { c: h.c, rows: [] });
    byCid.get(h.c.id).rows.push(h);
  }
  const groups = [...byCid.values()].sort((a, b) => b.rows.length - a.rows.length);
  for (const g of groups) g.rows.sort((a, b) => (Number(b.m.ts) || 0) - (Number(a.m.ts) || 0));
  box.innerHTML = groups.map(g => '<div class="sr-group">' + esc(g.c.name || '未命名')
      + ' · ' + g.rows.length + ' 条</div>'
      + g.rows.slice(0, 30).map(h => '<div class="sr-item" data-cid="' + esc(h.c.id)
          + '" data-mid="' + esc(h.m.id) + '">'
          + '<span class="sr-meta">'
          + (h.m.archived ? '<span class="sr-tag">归档</span>' : '')
          + esc(fmtStory(h.m.storyAfter || h.m.story) || '')
          + '</span>'
          + searchHl(searchSnippet(h.m.content, q), q)
          + '</div>').join('')).join('');
  box.querySelectorAll('.sr-item').forEach(el => {
    el.onclick = () => jumpToChatMsg(el.dataset.cid, el.dataset.mid);
  });
}

/** 跳到某条消息：切角色 → 归档里的话先展开 → 滚过去 */
async function jumpToChatMsg(charId, msgId) {
  closeSearch();
  if (!charId || !msgId) return;
  if (curCharId !== charId) await selectChar(charId);
  resetTo('chat');
  await new Promise(r => setTimeout(r, 150));
  let el = document.querySelector('#messages .msg[data-id="' + msgId + '"]');
  if (!el) {
    // 可能在归档区：展开一次再找（复用 #arch-toggle 自己的展开逻辑，别硬写 scrollTop）
    const tg = $('arch-toggle');
    if (tg && !_archOpen) {
      tg.click();
      await new Promise(r => setTimeout(r, 200));
      el = document.querySelector('#messages .msg[data-id="' + msgId + '"]');
    }
  }
  if (!el) { toast('没找到那条 —— 它可能已经不在当前对话线上'); return; }
  el.scrollIntoView({ block: 'center' });
  el.classList.add('msg-flash');
  setTimeout(() => el.classList.remove('msg-flash'), 1200);
}

function renderCharList() {
  const box = $('char-list');
  box.innerHTML = allChars.map(c => {
    const p = PRESETS.find(p => p.key === c.presetKey);
    // 群聊（v0.4.0）：头像用 👥，副标题写"几个人 + 在场名单"，
    // 这样一眼能把它和单聊区分开 —— 不然它和普通角色卡长得一模一样。
    const grp = isGroup(c);
    const emoji = grp ? '👥' : (p ? p.emoji : '🙂');
    const av = c.avatar ? `<img src="${esc(c.avatar)}">` : emoji;
    const ms = grp ? groupMembers(c) : [];
    const sub = grp
      ? (ms.length + ' 个人：' + ms.map(m => m.name).join('、'))
      : (esc((c.persona || '').replace(/[#*\n]/g, ' ').slice(0, 34)) + '…');
    return `<div class="char-card ${c.id === curCharId ? 'on' : ''}${grp ? ' grp' : ''}" data-id="${esc(c.id)}">
      <div class="avatar-lg">${av}</div>
      <div class="info">
        <b>${esc(c.name)}${grp ? '<span class="tag-grp">群聊</span>' : ''}</b>
        <small>${grp ? esc(sub) : sub}</small>
      </div>
      <span class="badge">编辑</span>
      <button class="icon-btn" data-edit="${esc(c.id)}">✎</button>
    </div>`;
  }).join('');

  box.querySelectorAll('.char-card').forEach(el => {
    el.onclick = async (e) => {
      if (e.target.dataset.edit) {
        // 群聊走【群编辑】（改成员），不进普通角色编辑页 —— 理由见 editGroupChat 的注释
        openEditFor(e.target.dataset.edit);
        return;
      }
      await selectChar(el.dataset.id);
      resetTo('chat');   // 选完角色就回主界面，栈也清干净
    };
  });
}

// ================= 分段选择器 =================
function isSegOn(pv, value) {
  if (typeof pv === 'number' && typeof value === 'number') return Math.abs(pv - value) < 0.02;
  return String(pv) === String(value);
}

/** 档位值的显示名（对不上就原样显示数字） */
function nearestFreq(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return FREQ_PRESETS[0];
  let best = FREQ_PRESETS[0];
  for (const p of FREQ_PRESETS) {
    if (Math.abs(Number(p.value) - n) < Math.abs(Number(best.value) - n)) best = p;
  }
  return best;
}
// ⚠️ v0.4.1.7：这里原来"对不上就原样显示数字"—— 老数据里存着 0.1（更早的默认值，
//    不在档位表上）时，界面上就多出一个印着「0.1」的按钮，用户实测提过。
//    现在一律显示【最近的档位名】，界面上不会再出现裸数字。
function freqLabel(v) { return nearestFreq(v).label; }

/** 频率类的入口行：点开一个小窗口选档位（v0.4.1.7）
 *  起因（用户实测原话）：「颜文字频率和 emoji 频率这两个是五个选项…现在五个挡位应该看着全是文本，
 *  但关闭的往上一挡是数字 0.1。你看要么是去弄成进度条那种还是就按照几个挡位那种。
 *  如果是挡位，我想的是做一个小窗口来选择，把布局弄的没那么冗余。」 */
function renderFreqRow(rowId, briefId, value, onPick) {
  const row = $(rowId);
  if (!row) return;
  row.dataset.v = String(value);
  const b = $(briefId);
  if (b) b.textContent = freqLabel(value);
  row.onclick = () => openFreqPicker(Number(value), v => {
    if (v === null) return;
    row.dataset.v = String(v);
    if (b) b.textContent = freqLabel(v);
    onPick(v);
  });
}

/** 借「描写详细程度」那个弹窗当通用档位选择器（同一个版式，改标题和说明就行） */
function openFreqPicker(cur, onPick) {
  const box = $('drive-modal'), list = $('drive-list');
  if (!box || !list) return;
  if ($('drive-title')) $('drive-title').textContent = '出现频率';
  if ($('drive-sub')) $('drive-sub').innerHTML = '这是<b>平均多久出现一次</b>的档位，不是开关。'
    + '<br>实际用不用还看上下文 —— 这一档只定"该不该出现"。';
  const opts = FREQ_PRESETS.map(p => ({ v: String(p.value), t: p.label, d: p.d || '' }));
  list.innerHTML = opts.map(o =>
    '<button data-v="' + o.v + '" class="drive-item' + (o.v === String(nearestFreq(cur).value) ? ' on' : '') + '">'
    + '<b>' + esc(o.t) + '</b><span>' + esc(o.d) + '</span></button>').join('');
  list.querySelectorAll('button').forEach(b => b.onclick = () => {
    closeDrivePicker();
    onPick(Number(b.dataset.v));
  });
  $('drive-cancel').onclick = () => { closeDrivePicker(); onPick(null); };
  box.classList.remove('hidden');
}

function renderSeg(containerId, presets, value, onPick) {
  const box = $(containerId);
  if (!box) return;
  // 当前值不在档位表里时补一个「当前值」档位，否则会出现一个按钮都不高亮、
  // 看不出实际设成了多少（默认 emojiFreq=0.1、角色A的 kaomojiFreq=0.2 都踩这个）。
  let list = presets;
  if (typeof value === 'number' && !presets.some(p => isSegOn(p.value, value))) {
    list = presets.concat([{ label: String(value), value }])
      .sort((a, b) => Number(a.value) - Number(b.value));
  }
  box.innerHTML = list.map(p =>
    `<button data-v="${p.value}" class="${isSegOn(p.value, value) ? 'on' : ''}">${p.label}</button>`).join('');
  box.querySelectorAll('button').forEach(b => b.onclick = () => {
    const raw = b.dataset.v;
    const v = (raw !== '' && !isNaN(Number(raw))) ? Number(raw) : raw;
    box.querySelectorAll('button').forEach(x => x.classList.remove('on'));
    b.classList.add('on');
    onPick(v);
  });
}

// ================= 设置页绑定 =================
// ⚠️ v0.4.1.7：emoji 这张表和颜文字那张【本来就数值不一样】（0.1/0.15/0.5/0.9 对 0/0.15/0.35/0.6/0.95），
//    于是默认值 emojiFreq=0.1 谁都对不上，renderSeg 会补一个按钮、上面直接印着「0.1」——
//    用户看到的就是"关闭的往上一挡是个数字"。现在两张表共用同一套档位。
const EMOJI_PRESETS = FREQ_PRESETS;

// 非对话描写档位（管引号外叙述写多长，和"回复长度"是两回事）
// 描写详细程度（v1.21.31 新增）：全局一个四档 + 角色可覆盖。
//
// ⚠️ 和 DESC_PRESETS（非对话描写）是【两个独立开关】：
//   DESC_PRESETS 管上限（最多写多长），这个管结构（必须写成什么形状）。
// 所以刻意不复用同一个键，也不做"设了这个就不用那个"的联动。
const DRIVE_PRESETS = [
  // ⚠️ 说明文案跟着提示词一起换过（0.5.3.7）：上面那张 LENS 表已经不用「动作链 /
  //    三段式 / 感官锚点」这套工程词了，弹窗里还给用户看这套旧词，等于让人按旧理解
  //    去选新档位。标签（简/中/详/极详）保留 —— 用户认的是这几个字。
  { v: 'off',  t: '不额外约束', d: '保持现状，不加任何描写要求。' },
  { v: 'low',  t: '简',
    d: '镜头停在几步外：只写看得见的大动作，不往细里钻。' },
  { v: 'mid',  t: '中',
    d: '镜头推近一层：在动作上加一样具体的东西 —— 手感、冷热、糙还是滑。' },
  { v: 'high', t: '详',
    d: '镜头再近一层：拆到身上的反应 —— 呼吸、起鸡皮疙瘩、被牵连的地方也跟着动。' },
  { v: 'max',  t: '极详',
    d: '镜头贴到最近：拆到能感到温度、重量、湿度为止。是多拆几层，不是多堆形容词；环境真没变就省掉那一段。' },
];

let _drivePick = null;   // 弹窗打开时挂着的回调；关掉就置空

/**
 * 打开「描写详细程度」选择弹窗。
 *
 * @param cur     当前值（全局档，或角色页的 'global' / 具体档）
 * @param onPick  选中后的回调；传 null 表示取消
 * @param allowGlobal  角色页传 true，多给一个「跟随全局」选项
 */
/** 档位值的显示名（'global' 是角色页特有的"跟随全局"） */
function driveLabel(v) {
  if (v === 'global' || v === undefined || v === null || v === '') return '跟随全局';
  const p = DRIVE_PRESETS.find(x => x.v === v);
  return p ? p.t : '不额外约束';
}

let editDrive = 'global';
let editDesc = 'global';   // 角色编辑页当前的「非对话描写」档（'global' = 跟随全局）

function openDrivePicker(cur, onPick, allowGlobal = false) {
  const box = $('drive-modal');
  const list = $('drive-list');
  if (!box || !list) return;
  const opts = allowGlobal
    ? [{ v: 'global', t: '跟随全局', d: '用设置页里那一档。' }].concat(DRIVE_PRESETS)
    : DRIVE_PRESETS;
  list.innerHTML = opts.map(o =>
    `<button data-v="${o.v}" class="drive-item${o.v === cur ? ' on' : ''}">`
    + `<b>${esc(o.t)}</b><span>${esc(o.d)}</span></button>`).join('');
  list.querySelectorAll('button').forEach(b => b.onclick = () => {
    const v = b.dataset.v;
    closeDrivePicker();
    onPick(v);
  });
  $('drive-cancel').onclick = () => { closeDrivePicker(); onPick(null); };
  _drivePick = onPick;
  box.classList.remove('hidden');
}

function closeDrivePicker() {
  $('drive-modal')?.classList.add('hidden');
  _drivePick = null;
}

// ⚠️ 'global' 是角色页专用的「跟随全局」档（v1.21.36 新增，复审 #3）。
// 不在设置页出现（设置页设的就是全局本身）。
const DESC_PRESETS = [
  { label: '跟随全局', value: 'global' },
  { label: '不写', value: 'off' },
  { label: '简', value: 'low' },
  { label: '中', value: 'mid' },
  { label: '丰富', value: 'high' }
];

// 布尔开关的通用两档（强制聊天模式等还在用）
const POV_PRESETS = [
  { label: '关', value: false },
  { label: '开', value: true }
];

// 叙事视角的界面文案在 persona.js 的 POV_STYLE_PRESETS（v0.5.8.3 挪过去的）——
// 它和 POV_STYLES 是一档一条的对照关系，拆在两个文件里迟早对不上。

// 联网搜索（角色级三态）：'' = 跟随全局设置，其余强制。
// 用三态而不是布尔：老角色没有这个字段，默认应该"跟着全局走"，
// 存成 false 的话就变成"永久关闭"了，之后全局打开它们也不会跟着变。
const SEARCH_POLICY_PRESETS = [
  { label: '跟随全局', value: '' },
  { label: '强制开', value: 'on' },
  { label: '强制关', value: 'off' }
];

// 「时间跟现实走」的角色级覆盖（v1.20.21）。和上面完全同构：
// 用三态而不是布尔 —— 老角色没有这个字段，默认应该跟着全局走。
const CLOCK_POLICY_PRESETS = [
  { label: '跟随全局', value: '' },
  { label: '强制开', value: 'on' },
  { label: '强制关', value: 'off' }
];

// 实测：API 不认 "off"（会报错），关闭思考必须传 "none"
// 称谓档位（v0.5.2）。值和 persona.js 里的读音表一一对应，改这里要一起改。
const USER_PRONOUN_PRESETS = [
  { label: '你', value: 'you' },
  { label: '他', value: 'he' },
  { label: '她', value: 'she' },
  { label: 'TA', value: 'ta' },
  { label: '它', value: 'it' },
  { label: '只用名字', value: 'name' }
];
const USER_IDENTITY_PRESETS = [
  { label: '主角', value: 'lead' },
  { label: '在场配角', value: 'side' },
  { label: '不在场', value: 'off' }
];

const REASONING_PRESETS = [
  { label: 'off', value: 'none' },
  { label: 'low', value: 'low' },
  { label: 'high', value: 'high' },
  { label: 'max', value: 'max' }
];

const rangeOf = (k) => (S.clockRanges && S.clockRanges[k]) || DEFAULTS.clockRanges[k];

/**
 * 按钟点反查该属于哪个时段。
 * 用【用户自己设的时间设置】（设置 → 时间设置），不是硬编码范围——
 * 否则改了划分之后，这里会和界面上显示的对不上。
 * 注意：必须定义在 rangeOf【之后】——const 有暂时性死区，
 * 放在前面的话第一次调用就会 ReferenceError。
 */
function phaseFromHour(h) {
  for (const p of CLOCK_PHASES) {
    const [a, b] = rangeOf(p.k);
    if (h >= a && h < b) return p.k;
  }
  return 'night';
}

/**
 * 时段划分弹窗里那 8 行（v1.21.57：改成草稿）。
 *
 * 为什么改：以前每敲一下输入框就直接落库，8 行里改错一个也只能将错就错
 * （连接口上那个"取消"都没有）。现在改动先进 phaseDraft，点「确定」才 saveSettings。
 * ⚠️ DOM 结构没动（#clock-ranges .clock-range + input[data-k][data-i]），
 * 样式和测试都按这个结构来。
 */
let phaseDraft = null;

function draftClockRanges() {
  const o = {};
  for (const p of CLOCK_PHASES) o[p.k] = [...rangeOf(p.k)];
  return o;
}

function renderClockRanges() {
  const box = $('clock-ranges');
  if (!box) return;
  const src = phaseDraft || draftClockRanges();
  box.innerHTML = CLOCK_PHASES.map(p => {
    const v = Array.isArray(src[p.k]) ? src[p.k] : rangeOf(p.k);
    const a = Number(v[0]), b = Number(v[1]);
    return `<div class="clock-range"><span>${p.label}</span>`
      + `<input type="number" min="0" max="24" data-k="${p.k}" data-i="0" value="${esc(a)}">`
      + `<i>—</i>`
      + `<input type="number" min="0" max="24" data-k="${p.k}" data-i="1" value="${esc(b)}">`
      + `<em>${esc(tt('点'))}</em></div>`;
  }).join('');
  box.querySelectorAll('input').forEach(inp => {
    inp.onchange = () => {
      const k = inp.dataset.k, i = Number(inp.dataset.i);
      // 弹窗没开着就点了（理论上到不了）→ 现造一份草稿，
      // 别把改动写进 S.clockRanges 本身，那样"取消"就失效了
      if (!phaseDraft) phaseDraft = draftClockRanges();
      const next = phaseDraft[k];
      next[i] = Math.max(0, Math.min(24, Number(inp.value) || 0));
      // 结束必须大于开始，不然这段时间就成了负数
      if (next[1] <= next[0]) next[1] = Math.min(24, next[0] + 1);
      // ⚠️ 同一行的两个框都要写回：改【开始】时结束会被自动推后，
      // 只写回被改的那个框，界面显示的还是旧值、草稿里却已是新值 ——
      // 用户看着「10 — 5」点确定，存进去的是「10 — 11」。
      // （旧实现是每敲一下直接落库，同样不同步，只是没人注意。）
      const row = inp.parentNode;
      row.querySelector('input[data-i="0"]').value = next[0];
      row.querySelector('input[data-i="1"]').value = next[1];
    };
  });
}

/** 打开弹窗 = 把当前设置拷一份当草稿；取消 = 草稿丢掉，界面退回已保存的值 */
function openPhaseModal() {
  phaseDraft = draftClockRanges();
  renderClockRanges();
  $('phase-modal').classList.remove('hidden');
}
function closePhaseModal() {
  phaseDraft = null;
  $('phase-modal').classList.add('hidden');
  renderClockRanges();
}

/**
 * 服务商那一行（v1.21.47）：下拉 + 一句说明 + 余额行的显隐。
 * 余额只有 DeepSeek 有接口，别的家整行藏起来 —— 点下去只会得到 404。
 */
function renderProviderUI() {
  const sel = $('s-provider');
  if (sel) {
    if (!sel.options.length) {
      sel.innerHTML = providerList().map(o =>
        '<option value="' + esc(o.value) + '">' + esc(o.label) + '</option>').join('');
    }
    sel.value = S.provider || 'deepseek';
  }
  const spec = providerSpec(S.provider);
  const note = $('s-provider-note');
  if (note) note.textContent = spec.note || '';
  const row = $('balance-row');
  if (row) row.style.display = spec.balance ? '' : 'none';
  refreshApiHint();
}

/**
 * 「接口」「时段划分」两个折叠头右侧的角标（v1.21.57）。
 *
 * 这两块原来平铺在设置页上，收起来之后如果角标什么都不说，
 * 用户每次都得点开确认"我接的到底是谁"—— 那就白收了。
 * 角标只放【一眼要用的那一个值】，长文本由 CSS 截断。
 */
function refreshApiHint() {
  const el = $('api-hint');
  if (!el) return;
  if (!S.apiKey) { el.textContent = '还没填 key'; return; }
  const spec = providerSpec(S.provider) || {};
  el.textContent = (spec.label || S.provider || '自定义') + ' · ' + (S.model || DEFAULTS.model);
}

function refreshClockHint() {
  const el = $('clock-hint');
  if (el) el.textContent = S.clockMode === true ? '跟现实走' : '手动';
  const rb = $('ranges-brief');
  if (!rb) return;
  // 这里只回答"我动过没有"：8 段范围全写上去会挤成两行，
  // 具体几点进弹窗就能看，不必塞在角标里。
  const isDefault = CLOCK_PHASES.every(p => {
    const a = rangeOf(p.k), b = DEFAULTS.clockRanges[p.k];
    return !!b && a[0] === b[0] && a[1] === b[1];
  });
  rb.textContent = isDefault ? '默认划分' : '已改过';
}

/**
 * 设置页那行「上一轮 ≈ 多少 token」（v1.21.54）。
 *
 * 只报数、不拦人：估算本来就不精确（见 api.js 的 estimateTokens），
 * 拿一个粗估值去阻拦用户发送是本末倒置。
 * 但顶满这件事必须说出来 —— 那意味着更早的历史正在被丢掉。
 */
/**
 * 这个地址是不是「可以放心走明文」的本机 / 局域网地址（v1.21.56）。
 *
 * 为什么需要它：network_security_config 全局放行了明文（局域网 Ollama 必须走 http），
 * 而 Android 的 NSC【不支持网段通配】（<domain> 只认具体主机名/IP），
 * 而且它是编译期静态 XML、运行时加域名不生效 —— 那一层收窄不了。
 * 能收窄的位置只有"用户填地址的那一刻"，判据就落在这个函数上。
 *
 * 保守方向：认不出来的一律当【公网】（会多问一次，不会漏放）。
 */
function isPrivateHttpHost(u) {
  let host = '';
  try { host = new URL(String(u)).hostname.toLowerCase(); } catch { return false; }
  if (!host) return false;
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1') return true;
  if (host.endsWith('.local')) return true;                 // mDNS 局域网名
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;                                     // 非 IP 的域名 → 当公网
  const a = Number(m[1]), b = Number(m[2]);
  if (a === 10) return true;                                // 10.0.0.0/8
  if (a === 192 && b === 168) return true;                  // 192.168.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true;         // 172.16.0.0/12
  if (a === 127) return true;                               // 本机
  if (a === 169 && b === 254) return true;                  // link-local
  return false;
}

function renderCtxNote() {
  const el = $('s-ctx-note');
  if (!el) return;
  const cap = Math.max(2000, Number(S.contextBudget) || DEFAULTS.contextBudget);
  if (!lastPromptTokens) { el.textContent = '还没发过消息，发一条就能看到占用。'; return; }
  const pct = Math.round(lastPromptTokens / cap * 100);
  el.textContent = '上一轮请求约 ' + lastPromptTokens.toLocaleString() + ' token'
    + '（预算 ' + cap.toLocaleString() + '，占 ' + pct + '%）'
    + (pct >= 100 ? ' —— 已顶满，更早的历史会被丢掉。调大这里，或者把世界书/人设写短些。' : '');
}

// ============================================================
//  酒馆正则（v0.4.0）
// ============================================================
//
// 从酒馆的角色卡 / 预设文件里带过来的正则，用户可以在设置页逐条开关。
//
// ⚠️ 红线（和 stregex.js 头上那条是同一条）：只作用于副本 ——
//   ① 送进模型的提示词（composeApiMsgs 里那一遍）
//   ② 显示到屏幕上的字（msgHtml 里那一遍）
//   存档里的原文一个字都不动。导出、备份、记忆、归档读的都是原文。
//   所以关掉正则 = 看到原样，删掉正则 = 什么都没损失。
//
// 为什么默认开着（而不是"导入了但全关着"）：
//   卡作者写这些正则就是想让它们生效（比如把 **粗体** 转成斜体、去掉 HTML 残渣）。
//   默认关着等于把"行李"接过来又锁进柜子 —— 用户根本不知道它为什么没生效。
//   风险可控：改坏了只影响副本，关掉即可；原文始终安全。
//   作者自己在酒馆里关掉的那条（disabled: true）我们照样关着，不自作主张。
let stRegexScripts = [];

async function loadStRegex() {
  try {
    const v = await kv.get('stRegex', []);
    stRegexScripts = Array.isArray(v) ? v : [];
  } catch { stRegexScripts = []; }
}

async function saveStRegex() {
  try { await kv.set('stRegex', stRegexScripts); }
  catch (e) { toast('正则设置没存上：' + ((e && e.message) || e), 4000); }
}

/** 过一道正则 —— 只有这一个入口，两处副本都走它 */
function stRe(text, mode, depth) {
  if (!stRegexScripts.length) return text;   // 绝大多数人没有，走快路
  return applyStRegex(text, stRegexScripts, mode, depth);
}

/** 设置页那块面板。sample 用最新一条回复，预览才看得出"这条到底改了什么" */
async function renderStRegex() {
  const box = $('stregex-list');
  if (!box) return;
  if (!stRegexScripts.length) {
    box.innerHTML = '<div class="hint-text">还没有。从酒馆的角色卡或预设文件导入时会自动带过来。</div>';
    return;
  }
  // 拿一段真实文本当预览底 —— 固定示例看不出"我这条会不会被改坏"
  let sample = '';
  try {
    // ⚠️ 只要最近 30 条（v0.4.0 复查）：预览需要"一段真实文本"，
    //    读全量的话，聊了几千条的人每次进设置页都要把整段历史从库里拉出来解析一遍。
    const all = curCharId ? await msgs.list(curCharId, 30, true) : [];
    const last = [...all].reverse().find(m => m && m.role === 'assistant' && m.content);
    sample = last ? String(last.content) : '';
  } catch { sample = ''; }
  if (!sample) sample = '（还没有她的回复，这里先用一段示例）**动作** 和 <br> 和 [内心]';
  sample = sample.slice(0, 220);

  const on = stRegexScripts.filter(s => s.enabled === true).length;
  const bar = '<div class="srx-bar">共 <b>' + stRegexScripts.length + '</b> 条，其中 <b>' + on + '</b> 条正在生效。'
    + '<br>它们只改<b>送进模型的提示词</b>和<b>屏幕上的字</b>，不动存档原文 —— 关掉就能看到原样。</div>';
  box.innerHTML = bar + stRegexScripts.map((s, i) => {
    const tags = [];
    if (s.display !== false && s.prompt !== false) tags.push('显示 + 提示词');
    else if (s.prompt === false) tags.push('只改显示');
    else tags.push('只改提示词');
    if (s.minDepth != null || s.maxDepth != null) {
      tags.push('深度 ' + (s.minDepth == null ? 0 : s.minDepth) + '~' + (s.maxDepth == null ? '不限' : s.maxDepth));
    }
    const pv = previewOne(s, sample);
    return '<div class="srx-item' + (s.enabled === true ? '' : ' srx-off') + '" data-srx="' + i + '">'
      + '<div class="srx-head">'
      +   '<label class="srx-sw"><input type="checkbox" data-srx-on="' + i + '"'
      +     (s.enabled === true ? ' checked' : '') + '> <span>' + esc(s.name || '(没写名字)') + '</span></label>'
      +   '<button class="srx-del" data-srx-del="' + i + '">删掉</button>'
      + '</div>'
      + '<div class="srx-tags">' + tags.map(x => '<span class="srx-tag">' + esc(x) + '</span>').join('')
      +   (s.source ? '<span class="srx-src">' + esc(s.source) + '</span>' : '') + '</div>'
      + '<div class="srx-rule"><code>/' + esc(s.find) + '/' + esc(s.flags || '') + '</code> → <code>'
      +   esc(s.replace === '' ? '（删掉匹配到的内容）' : s.replace) + '</code></div>'
      + (s.note ? '<div class="srx-note">⚠️ ' + esc(s.note) + '</div>' : '')
      + (s.enabled === true
          // ⚠️ 顺序和 describeStPreset 那条一样：先截断、再 esc。
          //    反过来的话 300 字符的刀会把结尾的 HTML 实体切断（…&amp; 切成 …&am），
          //    屏幕上就显示出一个字面量 "&am"。正则的替换结果很容易超过 300 字符，正好踩这个。
          ? '<div class="srx-pv"><span>效果预览</span><div class="srx-pv-b">' + esc(String(pv).slice(0, 300)) + '</div></div>'
          : '')
      + '</div>';
  }).join('');

  box.querySelectorAll('[data-srx-on]').forEach(el => {
    el.onchange = async (ev) => {
      const i = Number(el.dataset.srxOn);
      if (!stRegexScripts[i]) return;
      stRegexScripts[i] = { ...stRegexScripts[i], enabled: !!ev.target.checked };
      await saveStRegex();
      // ⚠️ 必须重绘消息：关掉/打开一条正则，屏幕上那段字要当场变回去/变过来，
      //    不然用户以为开关没生效。只有【显示侧】的正则才需要重绘。
      renderMessagesIfIdle().catch(() => {});
      renderStRegex();
    };
  });
  box.querySelectorAll('[data-srx-del]').forEach(el => {
    el.onclick = async () => {
      const i = Number(el.dataset.srxDel);
      if (!stRegexScripts[i]) return;
      const nm = stRegexScripts[i].name || '(没写名字)';
      stRegexScripts.splice(i, 1);
      await saveStRegex();
      renderMessagesIfIdle().catch(() => {});
      renderStRegex();
      toast('已删掉正则「' + nm + '」（存档原文本来就没被动过）', 3200);
    };
  });
}

/**
 * 主数据对账（v0.4.0）—— 只报【确定对不上】的那种。
 *
 * 背景：主数据在 WebView 的 IndexedDB 里，官方口径本来就是"临时数据"
 * （README 里自己写着「有真实的全量清空案例」）。被清掉时页面不会报任何错，
 * 用户看到的是"她失忆了 / 聊天记录全没了"，而 App 表现得像什么都没发生。
 *
 * ⚠️ 判据必须窄，宁可漏报也别误报 —— 误报一次，用户就再也不信这个提示了。
 *    所以【两个条件同时成立】才算：
 *      ① messages 表【整个】是空的（注意：清空某一个角色不会造成全局为空，
 *         手动一条条删也删不到"整个表为空"以外的角色）
 *      ② 记账还在，而且量级明显不是"刚装上试了两下"（sendCount 或各角色累计序号 >= 20）
 *    单个角色被清空、或者用户手动把某人的消息删光 —— 这两个都不会触发，
 *    因为别的角色的消息还在（条件①不成立）。
 *
 * @returns {Promise<{at:number, ok:boolean, reason?:string, chars:number, msgs:number, sendCount:number, seqSum:number}>}
 */
async function auditMainData() {
  const out = { at: Date.now(), ok: true, chars: 0, msgs: 0, sendCount: 0, seqSum: 0 };
  try {
    const counts = await dbAdmin.counts();
    out.chars = Number(counts.characters) || 0;
    out.msgs = Number(counts.messages) || 0;
    out.sendCount = Number(await kv.get('sendCount', 0)) || 0;
    let seq = 0;
    for (const e of await kv.entries()) {
      if (String(e.k || '').startsWith('msgSeq:')) seq += Number(e.v) || 0;
    }
    out.seqSum = seq;
  } catch { return out; }   // 数不出来就当没事，绝不在这里制造噪音
  const bookkeeping = Math.max(out.sendCount, out.seqSum);
  if (out.msgs === 0 && out.chars > 0 && bookkeeping >= 20) {
    out.ok = false;
    out.reason = 'messages-empty-but-bookkeeping-alive';
  }
  return out;
}

/** 对账 + 把结果落库 + 拉起引导条。返回对账结果 */
async function renderDataBanner() {
  const a = await auditMainData();
  try { await kv.set('dataAudit', a); } catch { /* 记不上只是面板显示旧数据 */ }
  const b = $('data-banner');
  if (b) b.classList.toggle('hidden', a.ok);
  return a;
}

/**
 * 作者备注取哪种语言（V3 的 creator_notes_multilingual）。
 * 有当前界面语言那份就用它，没有退回 creator_notes。
 * 语言码按 ISO 639-1 的前两位比（卡里写 zh，我们内部可能写 zh-CN）。
 */
function pickCreatorNotes(card) {
  const base = String(card.creator_notes || '');
  const ml = card.creator_notes_multilingual;
  if (!ml || typeof ml !== 'object') return base;
  const want = String(getActiveLang ? getActiveLang() : 'zh').slice(0, 2).toLowerCase();
  for (const k of Object.keys(ml)) {
    if (String(k).slice(0, 2).toLowerCase() === want && typeof ml[k] === 'string' && ml[k].trim()) return ml[k];
  }
  return base;
}

/**
 * 这次搜索该用哪个 key（v0.4.0）。
 *
 * 智谱那条后端可以【复用主 API key】—— 用户聊天本来就用智谱的话，
 * 不该再逼他去注册一家搜索服务。别的后端没有这个便利，所以照实返回空，
 * 由调用方提示"还没填搜索 Key"，而不是拿主 key 去撞一个 401。
 */
function searchKeyFor() {
  const prov = S.searchProvider || 'tavily';
  if (S.searchKey) return S.searchKey;
  if (prov === 'zhipu' && S.provider === 'zhipu' && S.apiKey) return S.apiKey;
  return '';
}

/**
 * 设置页「联网搜索」折叠头那个角标（已启用 / 缺 key / 已关闭）。
 *
 * ⚠️ 审计 F13：判据必须和设置页里的状态标签（paintSearchState）一模一样 ——
 *   两边都用 searchKeyFor()。以前这里直接看 S.searchKey，于是「只填了主 key、
 *   搜索后端选智谱」的用户（实际能搜）折叠头写「缺 key」、设置页里写「就绪」，
 *   同一个事实两个说法。顺带把 === false 也改成 !S.searchOn：
 *   老备份缺这个键时，严格等于会走成「缺 key」而设置页走成「未启用」。
 */
/* ===== 剧情卡（v0.5.0）=====
   一张卡 = 「这段关系要往哪走」。逻辑在 www/js/storyarc.js，这里只管界面和存储。
   数据放 kv（'arc:' + charId），和 clock 一个套路 —— 不动 characters 的结构。
   ⚠️ 'arc:' 必须登记在 BACKUP_KV_PREFIXES 里（v0.5.0.2 补的）：
      它是两段式键，导出、自动备份会带上，导入时按「键名 + 旧 id」逐段换成新 id。
      而清空聊天用的是 WIPE_CHAT_PREFIXES（= 备份白名单去掉 arc:）——
      聊天记录清了，剧情卡得留着，不然用户辛苦写的几拍跟着没了。
   ⚠️ 单聊和群聊共用一个 key 空间：群在数据里就是一条 character 记录。
*/

/** 正在编辑的草稿。打开弹窗时从库里拷一份，取消就不落盘。 */
let _arcEdit = emptyArc();
let _arcOwner = '';
/** 群成员 id → 名字。arcPrompt 用它把 agenda 印成「谁想要什么」；单聊是空对象。 */
let _arcNames = {};
/** 上一次推进之前的快照，给弹窗里的「撤销」用（v0.5.0.3）。 */
let _arcUndo = null;
/**
 * 打开弹窗那一刻，库里这张卡有没有内容（v0.5.1）。
 * 判「这是新建还是在编辑旧卡」只能用这个快照 —— 不能用 _arcEdit，
 * 因为「＋ 加一拍」「删一拍」「设为当前」都会中途改写 _arcEdit。
 * 用 _arcEdit 判会踩到这条真实操作顺序：
 *   新建空卡 → 先点「＋ 加一拍」（此时 _arcEdit.beats.length 变 1）→ 再写方向 → 保存
 *   → 被判成「原来就有内容」→ 存成 off，顶栏显示「剧情 · 关」，他刚写的卡一句都不进提示词。
 */
let _arcOpenedHad = false;
let _arcUndoTimer = 0;
/** 聊天底部那条「这一拍像演完了」。{ charId, beat } */
let _arcInline = null;
/** 内联条自己那条 12 秒倒计时（v0.5.0.4：推进后的「撤销」也会用到）。 */
let _arcInlineTimer = 0;

const arcKey = (id) => 'arc:' + id;

// ================= 小说层（v0.5.2）=================
// 产品裁决（写在最上面，因为它决定了下面所有取舍）：
//   聊天是发生，小说是成篇，阅读是回看；三者共用同一场戏。
// 三条硬规则，违反任何一条都算 bug：
//   1. 小说删除永远不碰聊天；清空聊天也不碰 scenes。
//   2. 正文只存在 scenes.blocks 里，绝不写回 messages。
//   3. 正文不用【名字】协议：旁白第三人称「她」，台词第一人称「我」。
// 为什么单独一层而不是复用剧情卡：剧情卡管「聊天里往哪走」，
// 一场戏管「这一篇怎么写」—— 前者会影响每一轮回复，后者只影响这一篇。

let _scTrash = false;   // 书架当前看的是不是回收站
let _scDraft = null;    // 开戏弹窗里正在编的场景卡
let _scTemps = [];      // 开戏弹窗里的临时人物草稿
let _scBeats = null;    // 分镜确认弹窗里的拍
let _scNow = null;      // 阅读页正在看的那一场
let _scBusy = false;    // 生成中（防重入）
let _scStarting = false; // 正从「开一场戏」走到分镜/开演之间（分镜关掉时凭它判断该开新戏还是改旧场）
let _scAbort = null;    // 生成中断用

/** 生成用的接口配置。温度固定 0.9：写小说比聊天需要的变化量，但不该高到跑飞。 */
function sceneCfg() {
  return {
    apiKey: S.apiKey || '',
    baseUrl: S.baseUrl || '',
    model: S.model || '',
    provider: S.provider || '',
    temperature: 0.9
  };
}

async function sceneCharMap() {
  const map = {};
  try { for (const c of await chars.all()) map[c.id] = c.name || '（无名）'; } catch (e) { /* 角色读不出来不该让书架崩 */ }
  return map;
}

/** 书架上那一行标题：优先用户填的，否则「地点 · 角色」 */
function sceneHeadline(s, map) {
  const t0 = String((s && s.title) || '').trim();
  if (t0) return t0;
  const who = (s && s.charId && map && map[s.charId]) || (s && s.detachedName) || '';
  const where = String((s && s.setting && s.setting.place) || '').trim();
  return (where || '一段戏') + (who ? ' · ' + who : '');
}

function scenePreview(s) {
  const blocks = (s && s.blocks) || [];
  const txt = blocks.map(b => b && b.text).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  return txt.length > 46 ? txt.slice(0, 46) + '…' : (txt || '还没写');
}

/** 回收站里超过 30 天的，顺手清掉（规格 §12：整篇进回收站 30 天） */
async function sweepSceneTrash() {
  try {
    const dead = (await scenes.trash()).filter(s => s && s.trashedAt && (Date.now() - s.trashedAt) > TRASH_DAYS * 86400000);
    for (const s of dead) await scenes.del(s.id);
  } catch (e) { /* 清理失败不影响看书架 */ }
}

// ---------- 开一场戏 ----------
// 三种在场方式（规格 §10）在界面上的说明。真正的约束在 scene.js 的 MODE_NOTE 里。
const SC_MODE_NOTE = {
  actor: '你在场：你自己那句由你写，角色、旁白、临时人物由模型写。模型不替你说话。',
  director: '你不在场：你输入的是导演指令（不进正文、不进记忆），正文里不出现「你」。',
  audience: '你在场，模型可以先替你说；你一开口就接手。'
};
let _scCharId = '';    // 开戏弹窗当前选中的角色
let _scSrc = 'blank';  // 从哪儿起：blank（空白开戏）/ chat（从聊天成章）
let _scChat = null;    // 「从聊天成章」的前情快照 { msgIds, excerpt }，切换角色时清掉重抓
// v0.5.3.1：能指定从哪条起（长按消息 → 以这段写小说）。空 = 老规矩，取最后 30 条。
let _scFrom = '';      // 起点消息 id（含）
let _scTo = '';        // 终点消息 id（含），空 = 到这条对话为止
let _scLen = 'short';
let _scMode = 'actor';
let _scCharName = '';

/**
 * 「从聊天成章」的前情快照（规格 §2「从聊天派生但快照隔离」）。
 * 取活动路径最后 30 条、拼成几行存进场景卡 —— 之后聊天被删被改被切支，这场戏读到的还是当初那段。
 * 只有 chat 模式才用；空白开戏一个字都不读。
 */
async function scChatSnapshot(charId, range) {
  try {
    const list = await curMsgsAll(charId);
    const from = String((range && range.from) || '').trim();
    const to = String((range && range.to) || '').trim();
    let seg = list.filter(m => m && m.content && !m.archived);
    // 他选了一段，就按他选的来（v0.5.3.1）。选不到（那条在别的支上 / 被归档了）
    // 就退回「最后 30 条」—— 给了起点却拿到空串，比退回更难受。
    if (from) {
      const i = seg.findIndex(m => m.id === from);
      if (i >= 0) seg = seg.slice(i);
    }
    if (to) {
      const j = seg.findIndex(m => m.id === to);
      if (j >= 0) seg = seg.slice(0, j + 1);
    }
    if (!from && !to) seg = seg.slice(-30);
    const allChars = await chars.all();
    const me = String((S && S.userName) || '').trim() || '你';
    const nameOf = (m) => {
      if (m.role === 'user') return me;
      if (m.speakerId) {
        const c = allChars.find(x => x.id === m.speakerId);
        if (c && c.name) return c.name;
      }
      return _scCharName || '她';
    };
    let txt = seg.map(m => nameOf(m) + '：' + String(m.content).replace(/\s+/g, ' ').trim()).join('\n');
    // v0.5.3.1：取消 1800 字的硬截。选了一段却只喂进去 1800 字，正文自然「牛头不对马嘴」——
    // 模型没读到的东西它写不出来。改成按 8000 字兜底（真超了留最近的那部分）。
    if (txt.length > 8000) txt = '（前面还有一段，这里只留最近的部分）\n' + txt.slice(-8000);
    return { msgIds: seg.map(m => m.id), excerpt: txt };
  } catch { return { msgIds: [], excerpt: '' }; }
}

/**
 * 开戏那一刻的「底色」快照（v0.5.2.4 起，v0.5.2.5 改成块级装配）。
 *
 * 之前小说提示词里【只有名字】：只给角色一个名字，模型就拿一个通用的「她」往上写 ——
 * 这是评审里那句「把一个单场草稿生成器叫小说模式」的根。
 * 拼完存进 scene.context，这一场之后不再读库 —— 和 source.excerpt 一样是快照隔离。
 *
 * v0.5.2.5 两处改动（评审 P0-1 / P0-2）：
 *   ① 不再「先拼再 slice(0, 2400)」：真实长卡上「她是谁」+「世界」就已经 3500 字，
 *      最后那块记忆永远被切掉，切点还落在半句中间。现在交给 scenectx.js 做块级装配。
 *   ② 补齐聊天侧有、小说侧一项都没读的资料：对话范例 / 关于对方 / 对方住的地方 /
 *      你怎么称呼他 ── 评审那句「小说里的『你』是空白、她的『声音』缺失」。
 *      复用 userSideLines() 而不是另拼一份，理由见 persona.js 里那两个函数的注释。
 *
 * @param {string} charId
 * @param {string} [sceneId] 当前这一场（scope='scene' 的记忆只认这一场自己产生的）
 * @param {Object} [scene] 场景卡本身 —— 用它写的标题/地点/时间/天气/每一拍/前情摘录去匹配世界书
 * @returns {Promise<{text: string, dropped: string[]}>} text 是快照正文，dropped 是装不下被丢掉的块 key
 */
// ---------------- 跨场接力 / 伏笔台账（v0.5.7.3）----------------
//
// 起因：一场演完，下一场读不到上一场。scene.js 的 log 只在【本场多拍之间】接力
// （sceneProsePrompt 的「前面几拍已经发生的事」），跨场是断的。
//
// 两个东西一起做，因为它们解决的是同一件事的两面：
//   prevCtx —— 上一场/前几场「发生 / 变成 / 还悬着」的快照，只喂第 0 拍。
//   threads —— 跨场累积的伏笔台账（kv 的 'threads:<charId>'）。单场 log 会随着
//              场次翻页被忘掉，而「她一直没说盒子里是什么」这种是要记一辈子的。

/** 台账里还没了结的那批，按时间先后（旧的在前），最多 12 条。
 *
 *  ⚠️ 这一个函数同时供三处用，顺序必须一致：
 *    ① sceneLogPrompt 拿它编号成 A1/A2……递给场记；
 *    ② mergeThreads 拿它把场记回的「A3」翻回原话；
 *    ③ buildPrevScenes 拿它填「还悬着」那一段。
 *  三处各自 filter 一遍就会出现「A3 指的是另一条」—— 那比不给编号更坏。
 */
function pendingThreads(list) {
  return (Array.isArray(list) ? list : [])
    .filter(x => x && x.t && x.done !== true)
    .slice(-12)
    .map(x => String(x.t));
}

/**
 * 两条伏笔算不算「同一件事」。
 *
 * 原话相等，或长度 ≥4 的互相包含。4 字下限是防「那杯茶」删掉「那杯茶我掺了自己的东西」；
 * 精确相等又太严 —— 模型每次复述同一件事都略有出入。
 *
 * ⚠️ 这个判据有两处用，必须一致：mergeThreads 拿它标 done，
 *    buildPrevScenes 拿它把「已经解决了」的从单场 log 的 openThreads 里滤掉。
 *    不一致的症状是「台账说解决了、前情里还写着悬着」。
 */
function threadMatch(a, b) {
  const x = String(a == null ? '' : a);
  const y = String(b == null ? '' : b);
  if (!x || !y) return false;
  return x === y
    || (x.length >= 4 && y.indexOf(x) >= 0)
    || (y.length >= 4 && x.indexOf(y) >= 0);
}

/** 这条是不是台账里已经标了 done 的 */
function threadDone(t, list) {
  return (Array.isArray(list) ? list : [])
    .some(x => x && x.done === true && x.t && threadMatch(x.t, t));
}

/**
 * 把这一场的场记并进台账。list 是调用方已经读好的那份（别在这里再读一遍）。
 *
 * 新增宽松、回收严格：
 *   新增 —— 同一句话已经有了就不再开（不管它是不是已经 done）。只在 !done 里查的话，
 *           一件已经解决的事被模型第二次报成 openThreads 时会重新开一条，
 *           台账里就同时躺着「已解决」和「悬着」的同一句话。
 *   回收 —— 原话相等，或长度 ≥4 的互相包含。4 字下限是防「那杯茶」删掉
 *           「那杯茶我掺了自己的东西」；精确相等太严（模型每次复述都略有出入）。
 */
async function mergeThreads(charId, scene, list) {
  const key = 'threads:' + charId;
  let arr = Array.isArray(list) ? list.filter(x => x && x.t) : [];
  const lg = (scene && scene.log && typeof scene.log === 'object') ? scene.log : {};
  const opens = (Array.isArray(lg.openThreads) ? lg.openThreads : [])
    .map(x => String(x == null ? '' : x).trim()).filter(Boolean).slice(0, 20);
  const closed = (Array.isArray(lg.closedThreads) ? lg.closedThreads : [])
    .map(x => String(x == null ? '' : x).trim()).filter(Boolean).slice(0, 5);
  if (!opens.length && !closed.length) return arr;

  // 编号是在【递给场记的那一刻】定的，所以这里必须按同一份顺序翻回去。
  const pend = pendingThreads(arr);
  const resolve = (raw) => {
    const m = String(raw).match(/^A(\d+)$/i);
    if (m) { const i = Number(m[1]) - 1; return pend[i] || ''; }
    return String(raw);
  };

  for (const t of opens) {
    if (!arr.some(x => x.t === t)) {
      arr.push({
        id: uid(), t,
        fromTitle: (scene && scene.title) || '',
        fromId: (scene && scene.id) || '',
        at: Date.now(), done: false
      });
    }
  }
  // 命中项的原话收在这里，最后写回 scene.log.closedThreads ——
  // 模型回的是编号（"A1"），直接把编号显示给用户没有意义；
  // 而没命中的（它编了一条台账里根本没有的）会被这里丢掉，界面上就不会出现
  // 一条「了结了」却查无此事的记录。
  const resolved = [];
  for (const raw of closed) {
    const t = resolve(raw);
    if (!t) continue;
    const hit = arr.find(x => x && !x.done && x.t && threadMatch(x.t, t));
    if (hit) {
      hit.done = true;
      hit.doneBy = (scene && scene.id) || '';
      hit.doneAt = Date.now();
      resolved.push(hit.t);
    }
  }
  // ⚠️ 不带 resolved.length：一条都没命中时要写回空数组。
  //    带上它就是「只覆盖有命中的情况」，模型【全部编造】时 closedThreads 原样留着，
  //    结束页会显示一条「这一场了结了：编的X」——编号化本来要防的正是这个，
  //    结果在写回这一步又把它放了出来。
  if (scene && scene.log && typeof scene.log === 'object') {
    scene.log.closedThreads = resolved;
  }
  arr = arr.slice(-60);        // 封顶 60 条：一场戏几百字正文换一条伏笔，60 条够用很久
  try { await kv.set(key, arr); } catch { /* 台账存不下不该挡住正文 */ }
  return arr;
}

/**
 * 「前面几场发生过什么」—— 拼给第 0 拍的那一段。
 *
 * ⚠️ 选场次用 createdAt，不用 scenes.shelf 的 updatedAt 顺序（v0.5.7.3 复查）：
 *    shelf 是按 updatedAt 倒序的，而回头给第 2 场补一句（onReadSay）、重写最后一拍、
 *    删掉一拍都会把那张卡的 updatedAt 刷成最新 —— 于是它会被当成「上一场」，
 *    下一场开戏时时间线是倒着塞进去的。
 */
async function buildPrevScenes(charId, scene, cap = PREV_CTX_MAX) {
  const cap0 = Math.max(300, Number(cap) || PREV_CTX_MAX);
  const curT = Number(scene && scene.createdAt) || Date.now();
  const sid = String((scene && scene.id) || '');
  let list = [];
  try { list = await scenes.shelf(charId); } catch { return ''; }
  const prev = list
    // 用 <= 而不是 <：两场是前后脚开的，createdAt 可能落在同一毫秒，
    // 那一下 < 会把「上一场」直接排除掉，而症状只是「偶尔接不上」——最难查的那种。
    // 自己已经被 sid 排除，所以 <= 不会把本场算进来。
    .filter(s => s && s.id !== sid && (s.blocks || []).length && (Number(s.createdAt) || 0) <= curT)
    .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0))
    .slice(0, 3);
  let led = [];
  try { led = (await kv.get('threads:' + charId, [])) || []; } catch { led = []; }

  const blocks = [];
  let n = 0;
  // 从最新的往回装：最近那一场最相关，装不下时先丢最早的。
  for (const s of prev) {
    const lg = (s.log && typeof s.log === 'object') ? s.log : {};
    const lines = ['· ' + (s.title || '前面某一场')];
    const evs = (Array.isArray(lg.events) ? lg.events : []).filter(Boolean).slice(0, 4);
    if (evs.length) lines.push('  发生：' + evs.map(x => cutAtSentence(String(x), 80)).join('；'));
    // 按句截，不按字符截：这一段是给模型读的，切在半句上它就当成半件事
    if (lg.change) lines.push('  变成：' + cutAtSentence(String(lg.change), 80));
    // ⚠️ v0.5.7.3：这里要滤掉台账里已经 done 的（threadDone）。
    //    单场 log 的 openThreads 记的是「那一场结束时确实还悬着」，是历史事实；
    //    但后面某一场把它了结了以后，再把它列进「前面几场……还悬着」就是自相矛盾 ——
    //    模型看到「已解决」和「还悬着」同时存在，多半会再写一遍。
    const ths = (Array.isArray(lg.openThreads) ? lg.openThreads : [])
      .filter(x => x && !threadDone(x, led)).slice(0, 3);
    if (ths.length) lines.push('  还悬着：' + ths.map(x => cutAtSentence(String(x), 60)).join('；'));
    if (lines.length < 2) continue;
    const t = lines.join('\n');
    if (n + t.length > cap0) break;
    blocks.push(t); n += t.length;
  }

  // 台账单独一段、放最前面：它跨场累积，比任何单场的 openThreads 都全。
  // 单场 log 会随着场次翻页被忘掉，台账不会。
  const ledLines = [];
  for (const t of pendingThreads(led).slice(-6)) {
    const ln = '- ' + cutAtSentence(String(t), 60);
    if (n + ln.length + 1 > cap0) break;
    ledLines.push(ln); n += ln.length + 1;
  }

  const out = [];
  if (ledLines.length) out.push('【整部戏还悬着的事（前面留下的，还没了结）】\n' + ledLines.join('\n'));
  if (blocks.length) out.push('【前面几场发生过什么（同一部戏，按时间先后）】\n' + blocks.reverse().join('\n'));
  return out.join('\n\n');
}

async function buildSceneContext(charId, sceneId, scene) {
  let ch = null;
  try { ch = await chars.get(charId); } catch { ch = null; }
  if (!ch) return { text: '', dropped: [] };

  const cf = (ch.cardFields && typeof ch.cardFields === 'object') ? ch.cardFields : {};
  const parts = {};

  // —— 她是谁 ——
  // ⚠️ 块内自己分配额度（v0.5.2.5 第二稿）：整块 1100 字，人设占 700，
  //    卡里那四项各 80、外貌 60。第一稿是"人设全量、卡字段排在后面"，
  //    于是 950 字的真实人设把整块顶满，性格/场景/说明一个字都进不来 ——
  //    用户填了卡字段、聊天里也生效，一到小说就整类消失，比少了更难受。
  //    每一项都按句截，不切半句。
  // ⚠️ v0.5.3 按真实卡重分额度（评审 P0-1）：0.5.2.5 把卡里四项各切 100 字，
  //    而聊天侧（persona.js 的 buildStablePrompt）是【整段注入】——
  //    同一张卡在聊天里完整、在小说里只剩每项开头一句，那是两个人。
  //    现在的分法：人设 4000 / 性格 600 / 场景 600 / 说明 1100 / 记着 500 / 外貌 200，
  //    合计 7000，正好是 self 块的上限；长卡只砍尾巴，不会砍到只剩目录。
  const who = [];
  const cut = (v, n) => cutAtSentence(String(v == null ? '' : v), n);
  const persona = cut(ch.persona, 4000);
  if (persona) who.push(persona);
  if (cf.personality) who.push('【性格】' + cut(cf.personality, 600));
  if (cf.scenario) who.push('【场景】' + cut(cf.scenario, 600));
  if (cf.systemPrompt) who.push('【卡里给的角色说明】' + cut(cf.systemPrompt, 1100));
  if (cf.postHistory) who.push('【要一直记着的】' + cut(cf.postHistory, 500));
  const look = String(ch.appearance || (ch.params && ch.params.appearance) || '').trim();
  if (look) who.push('【外貌】' + cut(look, 200));
  parts.self = who.join('\n');

  // —— 后来补的设定（v0.5.3）——
  // 和聊天侧同一个来源 char.canonExtra：设定不进记忆（记忆会被取代/过期/裁预算），
  // 它单独一块、永远在，且比通用世界设定更该被听见。
  const canonExtra = String(ch.canonExtra || '').trim();
  if (canonExtra) parts.canon = cut(canonExtra, 800);

  // —— 她说话的样子（卡里的对话范例，聊天侧一直有、小说侧以前没有） ——
  if (cf.mesExample) {
    const ex = cleanExample(cf.mesExample, 650);
    // 说明只学"怎么说话"，不学"说什么"：范例里的用户台词不该被当成她的口吻
    if (ex) parts.voice = '（这是她以前说话的样子。只学句长、停顿、动作和台词的比例；不要照抄内容，也别把「名字：」这种格式带进正文）\n' + ex;
  }

  // —— 你怎么称呼他、怎么看他（复用聊天侧那份结构化条目） ——
  // ⚠️ v0.5.3：传 forScene —— 指代只由 scene.js 的 POV 一处决定。
  //    0.5.2.5 把聊天侧那两行（「旁白里指他用「他」」「台词里永远说「你」」）
  //    也塞进了小说，而小说 POV 说「旁白用她、对你用你」—— 两套规则同时生效，
  //    用户一选「他」，旁白就一会儿「他」一会儿「你」。
  try {
    const ul = userSideLines(ch, S, { forScene: true });
    if (ul && ul.length) parts.user = ul.join('\n');
  } catch { /* 拿不到就不带 */ }

  // —— 关于对方 / 对方住的地方 ——
  // 回落规则与 persona.js 的 buildStablePrompt 一致：角色级优先，没设过才用全局那份。
  const profile = String((ch.myProfile !== undefined && ch.myProfile !== null)
    ? ch.myProfile : (S.myProfile || '')).trim();
  if (profile) parts.profile = profile;
  const env = String((ch.myEnv !== undefined && ch.myEnv !== null)
    ? ch.myEnv : (S.myEnv || '')).trim();
  if (env) parts.env = env;

  // —— 世界的底色 ——
  // 两路来源，都进同一块：
  //   ① 常驻（pos === 'always'）—— 聊天侧进稳定前缀的那一批；
  //   ② 用场景卡自己写的字（地点 / 时间 / 导演指令）命中关键词的（v0.5.2.5）。
  //      为什么补第 ② 路：那张 39 条世界书的大卡 pos 全是空、一条常驻都没有，
  //      于是整个「世界底色」块是空的 —— 而那些条目全靠「你是谁 / 水 / 地下室」这类
  //      提问触发，开戏时没有对话可匹配。填了「地下室」就带出地下室那条，有就赚。
  // 场景命中的条目在开戏那一刻定下来、写进快照，之后不再变 ——
  // 所以不存在「快照和这一刻看到的东西对不上」。
  try {
    const wbC = await worldbookConst(charId);
    let wbH = [];
    if (scene) {
      // ⚠️ v0.5.3 修正探针字段（评审 P0-4）：原来读 scene.directive / scene.userLine ——
      //    这两个【不在 normalizeScene 里】，它们只是 writeScene 的运行时 opts，
      //    场景卡上永远是 undefined，等于探针只剩「地点 + 时间」，白漏了一大半。
      //    现在用卡上真有的：标题、地点/时间/天气、每一拍的起/变/止 + 守住不写，
      //    再加前情摘录的前 800 字 —— 从聊天成章时，世界书条目基本都写在前情里被提到过。
      const st = (scene.setting && typeof scene.setting === 'object') ? scene.setting : {};
      const bits = [scene.title, st.place, st.time, st.weather];
      for (const b of (Array.isArray(scene.beats) ? scene.beats : [])) {
        if (!b || typeof b !== 'object') continue;
        bits.push(b.start, b.change, b.stop);
        if (Array.isArray(b.guardrails)) for (const gr of b.guardrails) bits.push(gr);
      }
      if (scene.source && scene.source.excerpt) bits.push(String(scene.source.excerpt).slice(0, 800));
      const probe = bits.map(x => String(x || '')).join(' ').trim();
      if (probe) wbH = await worldbookSceneHits(charId, probe);
    }
    const picked = [];
    const seenW = new Set();
    for (const h of (wbC || []).concat(wbH || [])) {
      const k = h.key || h.title;
      if (seenW.has(k)) continue;
      seenW.add(k);
      picked.push(h);
    }
    if (picked.length) {
      // 整条装入：装不下就停下来，绝不留半条（半条世界书比没有更危险 ——
      // 模型会拿"这一带的芦苇荡比人高，芦苇荡后面…"这半句自己往下编）。
      // ⚠️ 单条【不截断】：截一条就等于喂了半条设定，模型会拿半句自己往下编。
      //    装不下就整条跳过（连同它后面的），宁可少一条世界书。
      const ws = [];
      let wn = 0;
      for (const h of picked.slice(0, 8)) {
        const item = '【' + (h.title || '设定') + '】' + String(h.content || '').trim();
        if (wn + item.length + 2 > 900) break;
        ws.push(item);
        wn += item.length + 2;
      }
      if (ws.length) parts.world = ws.join('\n\n');
    }
  } catch { /* 世界书读不到就不带 */ }

  // —— 已经发生过的事 ——
  // v0.5.2.5：去掉 kind 白名单（原来只剩 state/relationship/event/goal/fact，
  // 把 item / belief 两类整类丢了 —— 而"她的东西"「她以为的事」正是小说最抓人的素材）；
  // 并且传 pathIds + forScene：原来 inBranch 收到 null 一律放行，A 支的记忆会漏到 B 支。
  try {
    const all = await mem.list(charId);
    const keep = all.filter(m => m && m.text && m.status !== 'deleted' && m.status !== 'draft');
    // ⚠️ v0.5.3（评审 P0-5）：原来用 curMsgsAll(charId) —— 那是【当前活动路径】，
    //    和这一场从哪条支派生出来的无关。用户切了一条支再开戏，A 支的记忆就漏进来了。
    //    现在：拿 scene.source.msgIds 的【末条】当支点，回溯它的完整祖先链当 pathIds。
    //    空白开戏 / 来源消息已被删 → 保持空集（mempick 只放行 pinned），
    //    绝不退回"当前活动路径"—— 那正是串线的来源。
    let pathIds = new Set();
    try {
      const srcIds = (scene && scene.source && Array.isArray(scene.source.msgIds)) ? scene.source.msgIds : [];
      const tip = srcIds.length ? String(srcIds[srcIds.length - 1] || '') : '';
      if (!tip) {
        // 空白开戏（没有来源消息）：按【当前这条线】收窄 —— 没有来源可回溯时，
        // 「你现在在看的这条线」就是最接近的答案，这和"从 A 支成章却注入 B 支"不是一回事。
        const path = await curMsgsAll(charId);
        for (const m of path) if (m && m.id) pathIds.add(m.id);
      } else {
        const all = await msgs.list(charId, 0, true);
        // 有来源但那条消息已经没了（删过）：保持空集，只放行 pinned ——
        // 宁可不给，也不拿别的支的记忆顶上。
        if (all.some(m => m && m.id === tip)) {
          for (const m of pathTo(all, tip)) if (m && m.id) pathIds.add(m.id);
        }
      }
    } catch { pathIds = new Set(); }
    const picked = pickMemories({
      list: keep, limit: 10, budgetTokens: 420,
      pathIds, forScene: true, sceneId: String(sceneId || ''),
      estimate: t => estimateMsgTokens({ content: t })
    });
    // 同样整行装入（memoryBlockText 一行一条）
    // v0.5.8：场景卡同样要剥「（没说）」—— 这一路连小标题都没有，
    // 而它产出的是【正文】，那四个字被当成事实写进去就直接说漏了。
    const txt = memoryBlockText(picked.used.map(stripUnsaidPrefix));
    if (txt) {
      const ls = [];
      let mn = 0;
      for (const line of txt.split('\n')) {
        if (mn + line.length + 1 > 550) break;
        ls.push(line);
        mn += line.length + 1;
      }
      if (ls.length) parts.mem = ls.join('\n');
    }
  } catch { /* 记忆读不到就不带 */ }

  const out = assembleSceneContext(parts);
  const dropped = out.dropped.map(d => String((d && d.key) || ''));
  if (dropped.length) {
    // 只 console 等于没人知道（评审 A 条）：丢掉的那几块要跟着场景卡存下来，
    // 结束页会说「这一场没带上哪几块」。
    try { console.info('[sceneCtx] 装不下，整条丢掉：' + dropped.join(',')); } catch { }
  }
  return { text: out.text, dropped };
}

/** 弹窗里填的东西 → 一张场景卡（不落库）。char 读不到时也要能返回一张能用的空卡。 */
function scDraftScene() {
  if (!_scCharId) return null;
  const base = emptyScene(_scCharId);
  const beats = clampBeats([], _scLen);
  if (_scBeats && _scBeats.length) {
    for (let i = 0; i < beats.length && i < _scBeats.length; i++) {
      beats[i] = { ...beats[i], ..._scBeats[i], guardrails: (_scBeats[i].guardrails || []).slice(0, GUARDRAILS_MAX) };
    }
  }
  const guard = String($('sc-guard') ? $('sc-guard').value : '')
    .split('\n').map(x => x.trim()).filter(Boolean).slice(0, GUARDRAILS_MAX);
  const change = String($('sc-change') ? $('sc-change').value : '').trim();
  if (change && beats[0]) beats[0] = { ...beats[0], change: beats[0].change || change };
  if (guard.length && beats[0]) {
    beats[0] = { ...beats[0], guardrails: Array.from(new Set([...(beats[0].guardrails || []), ...guard])).slice(0, GUARDRAILS_MAX) };
  }
  const src = (_scSrc === 'chat' && _scChat && _scChat.excerpt)
    ? { kind: 'chat', chatCharId: _scCharId, msgIds: _scChat.msgIds, excerpt: _scChat.excerpt }
    : { kind: 'blank', chatCharId: '', msgIds: [], excerpt: '' };
  return normalizeScene({
    ...base,
    charId: _scCharId,
    source: src,
    title: String($('sc-title') ? $('sc-title').value : '').trim(),
    length: _scLen,
    userMode: _scMode,
    setting: {
      place: String($('sc-place') ? $('sc-place').value : '').trim(),
      time: String($('sc-time') ? $('sc-time').value : '').trim(),
      weather: String($('sc-weather') ? $('sc-weather').value : '').trim()
    },
    cast: [
      { role: 'main', name: _scCharName || '她', charId: _scCharId },
      ...(_scMode === 'director' ? [] : [{ role: 'user', name: String((S && S.userName) || '').trim() || '你' }]),
      ..._scTemps.map(c => ({ role: 'temp', name: c.name, card: { identity: c.identity, look: c.look, want: c.want, secret: c.secret }, ephemeral: true }))
    ],
    beats
  });
}

function renderScTemps() {
  const box = $('sc-temp-list');
  if (!box) return;
  if ($('sc-temp-cnt')) $('sc-temp-cnt').textContent = _scTemps.length + ' / ' + TEMP_CAST_MAX;
  box.innerHTML = _scTemps.map((c, i) =>
    '<div class="sc-temp"><div class="st-main"><b>' + esc(c.name) + '</b>'
    + '<span class="st-sub">' + esc([c.identity, c.look].filter(Boolean).join('；')) + '</span></div>'
    + '<button class="st-x" data-i="' + i + '" title="去掉">✕</button></div>').join('');
  box.querySelectorAll('.st-x').forEach(b => {
    b.onclick = () => { _scTemps.splice(Number(b.dataset.i), 1); renderScTemps(); };
  });
}

const SC_SRC_NOTE = {
  blank: '从头起：只按下面填的地方、时间、人物写，不读聊天记录。',
  chat: '把这段写成小说：把你们最近的聊天截一段当素材，写成正文（只截文字，之后就独立了）—— 这场戏不会改动聊天，聊天变了也不影响它。'
};

function refreshSceneNote() {
  const n = $('sc-mode-note');
  if (n) n.textContent = SC_MODE_NOTE[_scMode] || '';
  const s = $('sc-src-note');
  if (!s) return;
  let txt = SC_SRC_NOTE[_scSrc] || '';
  // 选了起点就把「这次到底带进去多少」写出来（v0.5.3.1）：
  // 不写的话他没法判断模型是不是真的读到了他选的那一段。
  if (_scSrc === 'chat' && _scChat && _scChat.msgIds && _scChat.msgIds.length) {
    txt += ' 这次带进去 ' + _scChat.msgIds.length + ' 条、约 ' + _scChat.excerpt.length + ' 字'
      + (_scFrom ? '（从你选的那条起）' : '') + '。';
  }
  s.textContent = txt;
}

async function openSceneModal(opts) {
  const list = await chars.all();
  if (!list.length) { toast('先建一个角色，再来开戏'); return; }
  const pick = (curCharId && list.some(c => c.id === curCharId)) ? curCharId : list[0].id;
  _scCharId = pick;
  _scCharName = (list.find(c => c.id === pick) || {}).name || '';
  _scLen = 'short';
  _scMode = 'actor';
  // opts 只有「长按某条 → 以这段写小说」这条入口会传：src='chat' + from=<那条 id>。
  _scSrc = (opts && opts.src) || 'blank';
  _scFrom = (opts && opts.from) || '';
  _scTo = (opts && opts.to) || '';
  _scChat = null;
  _scTemps = [];
  _scBeats = null;

  const sel = $('sc-char');
  if (sel) {
    sel.innerHTML = list.map(c => '<option value="' + esc(c.id) + '">' + esc(c.name || '（无名）') + '</option>').join('');
    sel.value = pick;
    sel.onchange = () => {
      _scCharId = sel.value;
      _scCharName = (list.find(c => c.id === sel.value) || {}).name || '';
      _scChat = null;   // 换了角色，前情也得重截
      _scFrom = '';     // 起点是上一个角色的消息，换人就作废
    };
  }
  renderSeg('sc-src', [
    { label: '空白开戏', value: 'blank' },
    { label: '把这段写成小说', value: 'chat' }
  ], _scSrc, v => { _scSrc = String(v); refreshSceneNote(); });
  // 四档（v0.5.3.1）：短/中 是一口气写完的片段，长/章 是分 3–5 拍分批写的。
  // 长档不是「把上限调大」—— 一次要 4000–8000 字会被 token 上限截断、越往后越潦草，
  // 所以拆成几拍，每拍一次请求、中间跑场记接力（见 scene.js 的 beatChars）。
  renderSeg('sc-len', [
    { label: '短 · 300–600 字', value: 'short' },
    { label: '中 · 600–1200 字', value: 'medium' },
    { label: '长 · 2000–4000 字', value: 'long' },
    { label: '章 · 4000–8000 字', value: 'chapter' }
  ], _scLen, v => { _scLen = String(v); });
  renderSeg('sc-mode', USER_MODES.map(m => ({ label: USER_MODE_NAME[m], value: m })), _scMode, v => {
    _scMode = String(v);
    refreshSceneNote();
  });
  // 从聊天起的话，先把前情算一次：说明里要写「带进去几条几字」，
  // 也得让他看见选的起点确实是那条（v0.5.3.1）。
  if (_scSrc === 'chat') {
    try { _scChat = await scChatSnapshot(_scCharId, { from: _scFrom, to: _scTo }); } catch { _scChat = null; }
  }
  refreshSceneNote();

  // 地点/时间/天气每次都清空：自动带上一场的值会让他没注意就把上一场的地点又用了一遍。
  if ($('sc-place')) $('sc-place').value = '';
  if ($('sc-time')) $('sc-time').value = '';
  if ($('sc-weather')) $('sc-weather').value = '';
  if ($('sc-change')) $('sc-change').value = '';
  if ($('sc-guard')) $('sc-guard').value = '';
  if ($('sc-title')) $('sc-title').value = '';

  renderScTemps();
  $('scn-modal').classList.remove('hidden');
}

// 临时人物（规格 §6）：名字由模型给，风格跟着这个故事走，不进角色列表、不进长期记忆。
// ---------- 阅读页 ----------
// 规格 §11：全屏上下滚动，默认只有正文和一条极细进度线；点屏幕中间呼出控制层。
// 没有气泡、没有头像、没有时间戳、没有 token —— 那一层是聊天，不是小说。

function readParaHTML(b, i) {
  const cls = b.kind === 'user' ? 'rv-para rv-user'
    : (b.kind === 'dialogue' ? 'rv-para rv-dlg' : 'rv-para');
  // 0.5.3.4：走 renderBody —— 小说层同样是模型写的，同样可能带 *心里话*。
  // 原来这里用的是 esc(b.text)，星号会原样露在阅读页上。
  return '<p class="' + cls + '" data-bi="' + i + '">' + renderBody(b.text) + '</p>';
}

function renderReadBody(sc) {
  const box = $('rv-body');
  if (!box) return;
  const blocks = (sc && sc.blocks) || [];
  box.innerHTML = blocks.length
    ? blocks.map((b, i) => readParaHTML(b, i)).join('')
    : '<p class="rv-para rv-empty">还没写。</p>';
  const live = document.createElement('div');
  live.id = 'rv-live';
  live.className = 'rv-para rv-live';
  box.appendChild(live);
}

function rvScrollBottom() {
  const s = $('rv-scroll');
  if (s) s.scrollTop = s.scrollHeight;
}

function showReadLive(txt) {
  const el = $('rv-live');
  if (el) el.textContent = txt || '';
  rvScrollBottom();
}
function hideReadLive() { showReadLive(''); }

function readProgress() {
  const s = $('rv-scroll');
  const bar = $('rv-progress-bar');
  if (!s || !bar) return;
  const max = s.scrollHeight - s.clientHeight;
  const p = max > 4 ? Math.min(100, Math.max(0, (s.scrollTop / max) * 100)) : 100;
  bar.style.width = p + '%';
}

// 记住上次读到哪（规格 §11）。写库要防抖：滚动一次能触发几十回，每回都 put 会把库写烂。
let _rvSaveTimer = 0;
function rvRememberScroll() {
  const s = $('rv-scroll');
  if (!s || !_scNow || !_scNow.id) return;
  const max = s.scrollHeight - s.clientHeight;
  _scNow.readAt = max > 4 ? Math.min(1, Math.max(0, Math.round((s.scrollTop / max) * 1000) / 1000)) : 1;
  clearTimeout(_rvSaveTimer);
  _rvSaveTimer = setTimeout(() => {
    const sc = _scNow;
    if (!sc || !sc.id) return;
    scenes.get(sc.id).then(fresh => {
      if (!fresh) return null;
      fresh.readAt = Number(sc.readAt) || 0;
      return scenes.put(fresh);
    }).catch(() => { /* 记个读到哪失败不该打断阅读 */ });
  }, 900);
}

/** 阅读页当前这一场，按 id 从库里重读一遍（避免界面上拿着一份过期的引用） */
async function reloadScene() {
  if (!_scNow || !_scNow.id) return null;
  const fresh = await scenes.get(_scNow.id);
  if (fresh) _scNow = fresh;
  return _scNow;
}

async function openRead(sc) {
  if (!sc || !sc.id) return;
  _scNow = sc;
  const map = await sceneCharMap();
  if ($('rv-title')) $('rv-title').textContent = sceneHeadline(sc, map);
  renderReadBody(sc);
  renderReadEnd(sc);
  showView('read');
  const pct = Number(sc.readAt) || 0;
  if (pct > 0 && pct < 1) {
    // 顺着上次的位置打开；读完了（readAt=1）才回到底部。
    requestAnimationFrame(() => {
      const el = $('rv-scroll');
      if (el) el.scrollTop = (el.scrollHeight - el.clientHeight) * pct;
      readProgress();
    });
  } else {
    rvScrollBottom();
  }
  readProgress();
}

/**
 * 结束页的「这一场的场记」（v0.5.3 · 评审 D 条）。
 *
 * 0.5.2.5 的问题：一场演完，events / change 只躺在 sc.log 里，全仓库没有一处
 * sc.log → mem.add —— 下一场她完全不知道上一场发生过什么，「小说模式」和记忆是两条平行线。
 * 这里给两个【明确的动作】，都不自动执行：
 *   ① 「记进记忆」——写 draft（待确认），去「已记住的事」里由你点头才转正，
 *      和剧情卡的 seedArcMemory 同一套规矩：模型判过的东西绝不自动进正史。
 *      写进去的 scope 是 scene（只在小说里）+ sourceSceneId，聊天侧不会被这场戏污染。
 *   ② 「存进设定补记」——把这一场新确立的设定追加到角色的「后来补的设定」（char.canonExtra）。
 *      设定不进记忆：记忆会被取代、过期、裁预算，设定必须稳定。
 *
 * sc.canon（这一场算正史）是这个动作的闸门，默认关着 —— 演着玩的一场不该自动变成事实。
 */
function sceneLogHtml(sc) {
  const lg = (sc && sc.log) || {};
  const evs = (Array.isArray(lg.events) ? lg.events : []).map(x => String(x || '').trim()).filter(Boolean);
  const ns = (Array.isArray(lg.newSettings) ? lg.newSettings : []).map(x => String(x || '').trim()).filter(Boolean);
  const change = String(lg.change || '').trim();
  // v0.5.7.3：这一场把哪几条旧伏笔了结了。
  // ⚠️ 必须显示出来：台账上 done 一旦标上就【不可逆】——那条从此不再进 prevCtx，
  //    她再也不提这件事。不显示的话，一次误判的症状和「她忘了」一模一样，
  //    用户没有任何线索能指向一次误判。
  const ct = (Array.isArray(lg.closedThreads) ? lg.closedThreads : [])
    .map(x => String(x || '').trim()).filter(Boolean);
  const dropped = (sc && Array.isArray(sc.ctxDropped)) ? sc.ctxDropped.filter(Boolean) : [];
  if (!evs.length && !ns.length && !change && !ct.length && !dropped.length) return '';
  const CN = {
    self: '她是谁', canon: '后来补的设定', voice: '她说话的样子', user: '你怎么称呼他',
    profile: '关于对方', env: '对方住的地方', world: '这个世界的底色', mem: '你们之间已经这样了'
  };
  let h = '<div class="rv-log">';
  h += '<div class="rv-log-h">这一场的场记</div>';
  if (dropped.length) {
    h += '<div class="rv-log-warn">这一场没带上：'
      + dropped.map(k => esc(CN[k] || k)).join('、')
      + '（卡或设定太长，开戏时没装下 —— 想带全就精简角色卡，或把要紧的写进「后来补的设定」）</div>';
  }
  if (evs.length) h += '<ul class="rv-log-ev">' + evs.slice(0, 8).map(e => '<li>' + esc(e) + '</li>').join('') + '</ul>';
  if (change) h += '<div class="rv-log-line"><b>变化</b>' + esc(change) + '</div>';
  if (ns.length) h += '<div class="rv-log-line"><b>新设定</b>' + ns.map(x => esc(x)).join('；') + '</div>';
  if (ct.length) {
    h += '<div class="rv-log-line"><b>这一场了结了</b>' + ct.map(x => esc(x)).join('；')
      + '<span class="rv-log-tip"> 这几条以后不会再出现在前情里</span></div>';
  }
  h += '<label class="rv-log-ck"><input type="checkbox" id="rv-log-reckon"'
    + (sc.canon === true ? ' checked' : '') + '> 这一场算正史（可以记进记忆）</label>';
  // 灰着的时候必须说清「先勾什么」—— 否则它就是个死按钮（v0.5.3.1）。
  const memLocked = sc.canon !== true;
  h += '<div class="rv-row">';
  h += '<button id="rv-log-mem"' + (memLocked ? ' disabled' : '') + '>记进记忆</button>';
  if (ns.length) h += '<button id="rv-log-canon">存进设定补记</button>';
  h += '<span class="rv-log-tip" id="rv-log-tip">'
    + (memLocked ? '先勾上「这一场算正史」' : '会写成待确认的记忆，去「已记住的事」里确认')
    + '</span>';
  h += '</div></div>';
  return h;
}

/** 场记 → 记忆（写成 draft，等你在「已记住的事」里确认） */
async function commitSceneLogMem(sc) {
  const lg = (sc && sc.log) || {};
  const evs = (Array.isArray(lg.events) ? lg.events : [])
    .map(x => String(x || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const change = String(lg.change || '').replace(/\s+/g, ' ').trim();
  if (!evs.length && !change) { toast('这一场没有可记的事'); return; }
  const day = (clockState && typeof clockState.day === 'number') ? clockState.day : null;
  try {
    const list = await mem.list(sc.charId);
    const had = new Set(list.filter(m => m && m.sourceKind === 'scene'
      && String(m.sourceSceneId || '') === String(sc.id || '')).map(m => String(m.text || '')));
    const rows = [];
    for (const e of evs.slice(0, 8)) if (!had.has(e)) rows.push(e);
    if (change && !had.has(change) && !rows.includes(change)) rows.push(change);
    if (!rows.length) { toast('这几条之前已经记过了'); return; }
    for (const text of rows) {
      await mem.add({
        id: uid(), charId: sc.charId, text,
        kind: 'event', key: '', subject: 'world',
        scope: 'scene', who: '',
        quote: text.slice(0, 80), sourceKind: 'scene',
        sourceMsgIds: [], sourceSceneId: String(sc.id || ''),
        status: MEMORY_STATUS.DRAFT,   // ← 绝不自动提交
        legacy: false, needsSplit: false,
        ts: Date.now(), day
      });
    }
    toast('记下 ' + rows.length + ' 条，去「已记住的事」里确认');
  } catch { toast('写记忆失败，稍后再试'); }
}

/** 场记的 newSettings → 角色的「后来补的设定」（char.canonExtra，上限 1200 字） */
async function commitSceneLogCanon(sc) {
  const ns = (sc && sc.log && Array.isArray(sc.log.newSettings) ? sc.log.newSettings : [])
    .map(x => String(x || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (!ns.length) { toast('这一场没有新确立的设定'); return; }
  try {
    const ch = await chars.get(sc.charId);
    if (!ch) { toast('读不到这个角色了'); return; }
    const cur = String(ch.canonExtra || '').trim();
    const add = ns.filter(x => !cur.includes(x));
    if (!add.length) { toast('这些设定之前已经写过了'); return; }
    const next = (cur ? cur + '\n' : '') + add.map(x => '· ' + x).join('\n');
    if (next.length > 1200) {
      toast('「后来补的设定」已经满了（1200 字），先去角色编辑页删几条', 4200);
      return;
    }
    ch.canonExtra = next;
    ch.updatedAt = Date.now();
    await chars.put(ch);
    // 内存里那份也得跟着改：聊天侧拼稳定提示词用的是 curChar（缓存对象），
    // 只写库的话，回聊天要等重启或切角色才生效 —— 「写进去了但没用」是这一版最怕的形态。
    if (curChar && curChar.id === ch.id) curChar.canonExtra = ch.canonExtra;
    toast('写进「后来补的设定」了');
  } catch { toast('写失败，稍后再试'); }
}

function renderReadEnd(sc) {
  const end = $('rv-end');
  if (!end) return;
  const done = sc.status === 'done';
  const truncated = sc.status === 'generating' && (sc.blocks || []).length > 0;
  let h = '';
  if (truncated) {
    h += '<div class="rv-warn">这一段没写完。</div>'
      + '<div class="rv-row">'
      + '<button id="rv-fix-continue">继续这一段</button>'
      + '<button id="rv-fix-rewrite">重写这一段</button>'
      + '<button id="rv-fix-accept">就这样</button>'
      + '</div>';
  } else if (done) {
    h += '<div class="rv-fin">本场完</div>';
    // 场记（v0.5.3）：只在演完之后出现 —— 演到一半还没什么可记的
    h += sceneLogHtml(sc);
  }
  if (sc.userMode === 'actor') {
    h += '<div class="rv-say"><input id="rv-say" placeholder="你这一句 / 你的动作" autocomplete="off">'
      + '<button id="rv-say-go">说</button></div>';
  } else if (sc.userMode === 'director') {
    h += '<div class="rv-say"><input id="rv-say" placeholder="导演指令：让谁做什么（不进正文）" autocomplete="off">'
      + '<button id="rv-say-go">导</button></div>';
  }
  end.innerHTML = h;
  const say = $('rv-say');
  if (say) {
    say.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); onReadSay(); } };
    $('rv-say-go').onclick = onReadSay;
  }
  // 场记的两个动作（v0.5.3）
  const rk = $('rv-log-reckon');
  if (rk) rk.onchange = async () => {
    const s = await reloadScene();
    if (!s) return;
    s.canon = !!rk.checked;
    s.updatedAt = Date.now();
    await scenes.put(s);
    _scNow = s;
    renderReadEnd(s);
  };
  if ($('rv-log-mem')) $('rv-log-mem').onclick = () => commitSceneLogMem(_scNow || sc);
  if ($('rv-log-canon')) $('rv-log-canon').onclick = () => commitSceneLogCanon(_scNow || sc);
  if ($('rv-fix-continue')) $('rv-fix-continue').onclick = () => continueScene('继续这一段，别重复已经写过的');
  if ($('rv-fix-rewrite')) $('rv-fix-rewrite').onclick = () => rewriteLastBeat();
  if ($('rv-fix-accept')) $('rv-fix-accept').onclick = async () => {
    const s = await reloadScene();
    if (!s) return;
    s.status = s.status === 'generating' ? 'done' : s.status;
    s.updatedAt = Date.now();
    await scenes.put(s);
    _scNow = s;
    renderReadEnd(s);
  };
}

// ---------- 生成编排（规格 §8）----------

/** 写正文。from 之后每一拍都写一遍；截断就停在那儿，不自动续写。 */
async function writeScene(sc, opts = {}) {
  if (_scBusy) { toast('还在写上一段'); return; }
  if (!S.apiKey) { toast('还没填 API Key'); return; }
  _scBusy = true;
  const cfg = sceneCfg();
  const from = Math.max(0, Math.min(sc.beats.length - 1,
    opts.beatIdx != null ? Number(opts.beatIdx) : (Number(sc.currentBeat) || 0)));
  let stopMsg = '';
  // 伏笔台账（v0.5.7.3）：整个循环只读一次。genLog 在整章档会被调 5 次，
  // 每拍都读一遍 kv 是白费；而且这一场里台账本来就不会变（mergeThreads 到最后才跑）。
  let _ledger = [];
  try { _ledger = (await kv.get('threads:' + sc.charId, [])) || []; } catch { _ledger = []; }
  const _openTh = pendingThreads(_ledger);
  try {
    sc.status = 'generating';
    await scenes.put(sc);
    for (let i = from; i < sc.beats.length; i++) {
      const prevText = (sc.blocks || []).filter(b => b && b.kind !== 'user').map(b => b.text).join('\n');
      let got = false;
      let fixup = '';
      for (let attempt = 0; attempt < 2 && !got; attempt++) {
        showReadLive('（正在写第 ' + (i + 1) + ' 段…）');
        let r;
        try {
          r = await genProse({
            scene: sc, cfg, beatIdx: i, prevText,
            // 底色快照（v0.5.2.4）：她是谁 / 世界 / 已经发生过的事。
            // 存在卡里而不是每拍重读库 —— 这场戏开演时世界什么样，就按那个写。
            context: sc.context || '',
            // 跨场接力（v0.5.7.3）：前面几场发生过什么。只喂第 0 拍（由 sceneProsePrompt 把关）。
            prevCtx: sc.prevCtx || '',
            // 场记（v0.5.2.4）：多拍时上一拍已经发生的事，别只靠正文尾巴。
            log: sc.log || null,
            userLine: attempt === 0 ? (opts.userLine || '') : '',
            directive: opts.directive || '',
            fixup,
            onDelta: txt => showReadLive(txt)
          });
        } catch (e) {
          hideReadLive();
          stopMsg = (e && e.message) ? e.message : '请求失败';
          break;
        }
        if (!r || !r.text) { hideReadLive(); stopMsg = '模型这次一个字都没给'; break; }
        // 质量闸门不过：只自动重试一次，第二次不管怎样都收下（规格 §8）
        if (r.quality && r.quality.ok === false && attempt === 0) {
          // 不能用 opts.directive：那是「导演指令」，只有导演模式才进提示词，
          // 演员/观众模式下改它等于什么都没改，重试会原样再发一遍。
          fixup = '上一次这些地方不合格，重写：' + (r.quality.reasons || []).join('；');
          continue;
        }
        hideReadLive();
        const blocks = textToBlocks(r.text, i);
        sc.blocks = (sc.blocks || []).concat(blocks);
        sc.log = sc.log || { events: [], cast: [], change: '', openThreads: [], keyLines: [] };
        sc.quality = (r.quality && r.quality.ok === false) ? 'warn' : 'ok';
        sc.updatedAt = Date.now();
        got = true;
        renderReadBody(sc);
        rvScrollBottom();
        if (r.truncated) { stopMsg = '这一段没写完（被长度截断）'; }
        else if (i < sc.beats.length - 1) { sc.currentBeat = i + 1; }
        // 中场（多拍）每拍写完就先整理一次场记，下一拍才看得见「前面发生了什么」（v0.5.2.4）。
        // 只有一拍时不跑 —— 整场写完之后那次就够了，不该为同一件事付两次钱。
        // 失败不挡下一拍：没有场记顶多接得松一点，卡在这儿就是整场写不完。
        if (sc.beats.length > 1 && i < sc.beats.length - 1 && !stopMsg) {
          showReadLive('（在整理这一段的场记…）');
          try {
            const lg = await genLog({ text: sc.blocks.map(b => b.text).join('\n'), cfg, openThreads: _openTh });
            if (lg && lg.ok && lg.log) sc.log = lg.log;
          } catch { /* 场记失败不影响下一拍 */ }
          hideReadLive();
        }
      }
      if (stopMsg) break;
      if (!got) break;
      await scenes.put(sc);
    }
    if (!stopMsg) {
      // 全部写完 → 场记（§9.2）：失败不影响正文，只是没场记
      if ((sc.blocks || []).length) {
        showReadLive('（在整理场记…）');
        try {
          const lg = await genLog({ text: sc.blocks.map(b => b.text).join('\n'), cfg, openThreads: _openTh });
          if (lg && lg.ok && lg.log) sc.log = lg.log;
        } catch (e) { /* 场记失败不挡正文 */ }
        hideReadLive();
      }
      // 伏笔台账（v0.5.7.3）：正文和场记都落定了才并。
      // ⚠️ 必须待在 !stopMsg 里 —— 中途失败时这一场没写完，sc.log 还是拍间场记
      //    最后一次的残缺产物；拿它去并会把「只解决了一半」记成「解决了」，
      //    而台账上 done 是不可逆的：那条伏笔从此不再进 prevCtx，永远没人知道它丢了。
      if ((sc.blocks || []).length) {
        try { await mergeThreads(sc.charId, sc, _ledger); } catch { /* 台账坏了不该挡住正文 */ }
      }
      sc.status = 'done';
      sc.currentBeat = Math.min(sc.currentBeat || 0, sc.beats.length - 1);
    } else {
      sc.status = 'generating';
    }
  } finally {
    _scBusy = false;
    sc.updatedAt = Date.now();
    try { await scenes.put(sc); } catch (e) { /* 存不下去也要把界面收回来 */ }
    _scNow = sc;
    hideReadLive();
    renderReadBody(sc);
    renderReadEnd(sc);
    rvScrollBottom();
    if (stopMsg) toast(stopMsg, 3600);
  }
}

/** 章末那一句：演员模式进正文，导演模式当指令（都不进聊天记录） */
async function onReadSay() {
  const inp = $('rv-say');
  if (!inp) return;
  const txt = String(inp.value || '').trim();
  if (!txt) return;
  const s = await reloadScene();
  if (!s) return;
  inp.value = '';
  if (s.userMode === 'director') {
    await continueScene(txt, true);
    return;
  }
  s.blocks = (s.blocks || []).concat([{ kind: 'user', text: txt, speaker: 'user', beat: s.currentBeat || 0 }]);
  s.updatedAt = Date.now();
  await scenes.put(s);
  _scNow = s;
  renderReadBody(s);
  rvScrollBottom();
  await writeScene(s, { userLine: txt, beatIdx: s.currentBeat || 0 });
}

/** 继续 / 导演指令：从当前拍接着写。director 传 true 表示这句话是指令不是台词。 */
async function continueScene(text, isDirective) {
  const s = await reloadScene();
  if (!s) return;
  await writeScene(s, {
    beatIdx: s.currentBeat || 0,
    directive: isDirective ? text : '',
    userLine: isDirective ? '' : ''
  });
}

/** 重写最后一拍：把这一拍写出来的 blocks 全部撤掉再写一遍（规格 §8 的「重写这一段」） */
async function rewriteLastBeat() {
  const s = await reloadScene();
  if (!s) return;
  const bi = Number(s.currentBeat) || 0;
  const keep = (s.blocks || []).filter(b => Number(b.beat || 0) < bi);
  s.blocks = keep;
  s.status = 'generating';
  s.updatedAt = Date.now();
  await scenes.put(s);
  _scNow = s;
  renderReadBody(s);
  await writeScene(s, { beatIdx: bi });
}

// ---------- 阅读页的操作菜单 ----------
function closeReadMenu() {
  const m = $('rv-menu');
  if (m) m.remove();
}

function showReadMenu(items) {
  closeReadMenu();
  const box = document.createElement('div');
  box.id = 'rv-menu';
  box.className = 'rv-menu';
  box.innerHTML = items.map((it, i) => '<button data-i="' + i + '">' + esc(it.label) + '</button>').join('');
  document.body.appendChild(box);
  box.querySelectorAll('button').forEach(b => {
    b.onclick = () => { closeReadMenu(); const it = items[Number(b.dataset.i)]; if (it && it.fn) it.fn(); };
  });
  setTimeout(() => {
    document.addEventListener('click', function once(ev) {
      const el = /** @type {any} */ (ev.target);
      if (!box.contains(el)) { closeReadMenu(); document.removeEventListener('click', once); }
    });
  }, 0);
}

function bindSceneTempAdd() {
  const btn = $('sc-temp-add');
  if (!btn || btn._bound) return;
  btn._bound = true;
  btn.onclick = async () => {
    if (_scTemps.length >= TEMP_CAST_MAX) { toast('最多 ' + TEMP_CAST_MAX + ' 个临时人物'); return; }
    if (btn.disabled) return;
    btn.disabled = true;
    const old = btn.textContent;
    btn.textContent = '想名字中…';
    try {
      const sc = scDraftScene() || emptyScene(_scCharId);
      const used = _scTemps.map(c => c.name);
      const r = await genTempCast({ scene: sc, used, cfg: sceneCfg() });
      if (r.ok && r.card) { _scTemps.push(r.card); renderScTemps(); }
      else toast('没想出来，再点一次试试');
    } catch (e) {
      toast('生成失败：' + (e && e.message ? e.message : e));
    }
    btn.disabled = false;
    btn.textContent = old;
  };
}

// ---------- 分镜确认（中场）----------
function renderBeatDraft() {
  const box = $('beat-list');
  if (!box || !_scBeats) return;
  box.innerHTML = _scBeats.map((b, i) =>
    '<div class="beat-row" data-i="' + i + '">'
    + '<div class="bh">第 ' + (i + 1) + ' 段</div>'
    + '<input class="bi" data-f="start" placeholder="从哪儿开始" value="' + esc(b.start || '') + '">'
    + '<input class="bi" data-f="change" placeholder="例：她从敷衍变成了认真" value="' + esc(b.change || '') + '">'
    + '<input class="bi" data-f="stop" placeholder="停在哪儿" value="' + esc(b.stop || '') + '">'
    + '</div>').join('');
}

function collectBeatDraft() {
  const box = $('beat-list');
  if (!box || !_scBeats) return _scBeats;
  box.querySelectorAll('.beat-row').forEach(row => {
    const i = Number(row.dataset.i);
    if (!_scBeats[i]) return;
    row.querySelectorAll('.bi').forEach(inp => {
      _scBeats[i][inp.dataset.f] = String(inp.value || '').trim();
    });
  });
  return _scBeats;
}

function openBeatModal(sc) {
  renderBeatDraft();
  $('beat-modal').classList.remove('hidden');
}

/**
 * 开演：短场直接写；中场先让模型分拍、他改完再写（规格 §8）。
 * 分拍失败不让流程卡死 —— 退化成「一拍」照常开演，总比什么都不发生好。
 */
async function startScene() {
  // 「从聊天成章」要读库，放到点下去这一刻再抓：弹窗里选一下不该就为了它去翻 200 条消息。
  if (_scSrc === 'chat' && !_scChat) _scChat = await scChatSnapshot(_scCharId, { from: _scFrom, to: _scTo });
  const sc = scDraftScene();
  if (!sc) { toast('先选一个角色'); return; }
  if (_scSrc === 'chat' && !(sc.source && sc.source.excerpt)) toast('这段聊天还没什么内容，按空白开戏写', 3500);
  // 素材太薄（v0.5.8.2）：选了中/长/章却只带进一两条消息 —— 分段再怎么贴素材也只能是扩写。
  // 只提示不拦：他可能就是拿一句话起头，硬拦会把「开一场戏」变成「不许开」。
  if (sc.source.kind === 'chat' && sc.length !== 'short') {
    const n = String(sc.source.excerpt || '').length;
    const L = SCENE_LENGTHS[sc.length];
    if (n && n < L.min * 0.5) {
      toast('这段素材只有 ' + n + ' 字，撑不起「' + L.label + '」档的 ' + L.min + ' 字 —— 建议用「短」，或从更早的一条开始选', 5500);
    }
  }
  $('scn-modal').classList.add('hidden');
  _scStarting = true;
  if (!S.apiKey) { toast('还没填 API Key'); return; }
  if (sc.length !== 'short') {
    toast('在分段…', 4000);
    let r = null;
    try { r = await genBeatPlan({ scene: sc, cfg: sceneCfg() }); } catch (e) { r = null; }
    if (r && r.ok && r.beats.length) {
      const arr = r.beats.slice(0, beatCountFor(sc.length)).map(b => ({
        start: String((b && b.start) || '').slice(0, 300),
        change: String((b && b.change) || '').slice(0, 300),
        stop: String((b && b.stop) || '').slice(0, 300),
        guardrails: (Array.isArray(b && b.guardrails) ? b.guardrails : []).map(x => String(x || '').trim()).filter(Boolean).slice(0, GUARDRAILS_MAX),
        turns: 0, done: false, doneBy: '', result: ''
      }));
      _scBeats = clampBeats(arr, sc.length);
      sc.beats = _scBeats;
      openBeatModal(sc);
      return;
    }
    toast('分段没成，先按一段写', 3000);
    sc.beats = clampBeats([], 'short');
  }
  await beginScene(sc);
}

async function beginScene(sc) {
  _scStarting = false;
  if (!sc.id) sc.id = newSceneId();
  if (!sc.createdAt) sc.createdAt = Date.now();
  // 底色快照（v0.5.2.4）：只在这一刻算一次，之后这一场不再读角色卡 / 世界书 / 记忆。
  // 算不出来也要能开演 —— 没有底色顶多写得泛一点，卡在这儿就是完全写不了。
  if (!sc.context) {
    // v0.5.3：顺手记下「哪几块装不下被整条丢了」—— 存在卡上，结束页会明说，
    // 不再只往 console 里打一行（评审 A 条「真丢了要显示不能只 console」）。
    try {
      const r = await buildSceneContext(sc.charId, sc.id, sc);
      sc.context = r.text || '';
      sc.ctxDropped = (r.dropped || []).slice(0, 8);
    } catch { sc.context = ''; sc.ctxDropped = []; }
  }
  // 跨场接力（v0.5.7.3）：开戏这一刻把前面几场拍下来。放在 if 外面 ——
  // 从书架打开一张还没写过的草稿、上次中途退出又回来，都要能接上。
  // 算不出来也要能开演：没有前情顶多从头写起，卡在这儿就是完全写不了。
  try { sc.prevCtx = await buildPrevScenes(sc.charId, sc); } catch { sc.prevCtx = ''; }
  sc.updatedAt = Date.now();
  sc.status = 'generating';
  if (!sc.title) {
    const all = await scenes.all();
    const n = all.filter(s => s && s.charId === sc.charId).length + 1;
    sc.title = '第 ' + n + ' 夜' + (sc.setting.place ? ' · ' + sc.setting.place : '');
  }
  await scenes.put(sc);
  _scNow = sc;
  await openRead(sc);
  await writeScene(sc, { beatIdx: 0 });
}

// ---------- 删除（规格 §12 的四种）----------
// 硬规则：小说删除永远不碰聊天。所以这里没有任何一句会碰 msgs。

async function trashScene(s) {
  const ok = await confirmBox('删除这一场', '它会进回收站，30 天内还能找回。<br><b>聊天记录一个字都不会动。</b>', '删除');
  if (!ok) return;
  // 伏笔台账回滚（v0.5.7.3）：这一场标成「了结了」的那几条，删了就得放回去。
  //
  // ⚠️ 不回滚是不可逆的静默丢失：台账里的 done 不删，那条从此不再进 prevCtx，
  //    而 restoreScene 只改 status，救不回来。症状和「她忘了」一模一样。
  //    更要紧的是触发它的是用户自己的正常操作 ——「这场写坏了，删掉重来」。
  //
  // 用精确比对（indexOf）不用 threadMatch：closedThreads 存的就是台账里那条的原字符串
  //（mergeThreads 命中后把 hit.t 写回），两边是同一份字符串，不存在判据不一致。
  try {
    const closed = (s.log && Array.isArray(s.log.closedThreads)) ? s.log.closedThreads : [];
    if (closed.length) {
      const key = 'threads:' + (s.charId || '');
      const list = (await kv.get(key, [])) || [];
      let n = 0;
      for (const x of list) {
        // doneBy 必须对上：同一角色可能有两场都想「了结」同一条，
        // 只按文本滚会把别人标的也一起退回来。
        if (x && x.done === true
          && String(x.doneBy || '') === String(s.id || '')
          && closed.indexOf(x.t) >= 0) {
          x.done = false;
          delete x.doneBy;
          delete x.doneAt;
          n++;
        }
      }
      if (n) await kv.set(key, list);
    }
  } catch { /* 台账回滚失败不该挡住删除 */ }
  s.status = 'trashed';
  s.trashedAt = Date.now();
  s.updatedAt = Date.now();
  await scenes.put(s);
  _scNow = null;
  _scTrash = false;
  await renderShelf();
  // 删除是「退回书架」，不是「再进一次书架」—— 理由同 rv-back（v0.5.3.1）。
  if (!goBack()) resetTo('shelf');
}

/** 从回收站拿回来。原来回收站只能看不能捞，「30 天内还能找回」就成了空话。 */
async function restoreScene(s) {
  s.status = (s.blocks || []).length ? 'done' : 'draft';
  delete s.trashedAt;
  s.updatedAt = Date.now();
  await scenes.put(s);
  _scNow = s;
  toast('找回这一场了');
  renderReadEnd(s);
}

// 删一拍可撤销（规格 §12）。快照整张卡，撤销就是原样写回去 —— 不做「反向操作」，
// 因为删一拍要连着删正文段落、还要把后面拍的序号减一，反过来推比存快照更容易错。
let _scUndo = null;
let _scUndoTimer = 0;

function hideUndoBar() {
  const el = $('rv-undo');
  if (el) el.classList.add('hidden');
}

function showUndoBar(txt) {
  const el = $('rv-undo');
  const lab = $('rv-undo-txt');
  if (!el || !lab) return;
  lab.textContent = txt || '';
  el.classList.remove('hidden');
  clearTimeout(_scUndoTimer);
  // 12 秒：够反应过来，又不长期占着屏幕。超时就当用户认了这个删除。
  _scUndoTimer = setTimeout(hideUndoBar, 12000);
}

async function deleteBeatAt(s, i) {
  let fresh = null;
  try { fresh = await scenes.get(s.id); } catch { fresh = null; }
  if (!fresh) { toast('这一场已经不在了'); return; }
  const beats = (fresh.beats || []).map(b => ({ ...b }));
  if (beats.length <= 1) { toast('只剩一段，删了就没得写了'); return; }
  const ok = await confirmBox('删掉第 ' + (i + 1) + ' 段',
    '这一段写出来的正文也会一起删掉。<br>删错了可以点下面的「撤销」。', '删掉');
  if (!ok) return;
  _scUndo = { scene: JSON.parse(JSON.stringify(fresh)) };
  beats.splice(i, 1);
  fresh.beats = beats;
  fresh.blocks = (fresh.blocks || [])
    .filter(b => Number(b.beat || 0) !== i)
    .map(b => { const bi = Number(b.beat || 0); return bi > i ? { ...b, beat: bi - 1 } : b; });
  fresh.currentBeat = Math.max(0, Math.min(beats.length - 1, Number(fresh.currentBeat) || 0));
  fresh.updatedAt = Date.now();
  const clean = normalizeScene(fresh);
  await scenes.put(clean);
  _scNow = clean;
  renderReadBody(clean);
  renderReadEnd(clean);
  readProgress();
  showUndoBar('删掉了第 ' + (i + 1) + ' 段');
}

async function undoSceneBeat() {
  if (!_scUndo || !_scUndo.scene) { hideUndoBar(); return; }
  const back = _scUndo.scene;
  _scUndo = null;
  hideUndoBar();
  const clean = normalizeScene(back);
  await scenes.put(clean);
  toast('撤销了');
  if (_scNow && _scNow.id === clean.id) {
    _scNow = clean;
    renderReadBody(clean);
    renderReadEnd(clean);
    readProgress();
  }
}

async function detachSource(s) {
  s.source = { kind: 'blank', chatCharId: '', msgIds: [] };
  s.updatedAt = Date.now();
  await scenes.put(s);
  _scNow = s;
  toast('已经和那段聊天断开了，正文还在');
  renderReadEnd(s);
}

async function removeCastFlow(s) {
  const temps = (s.cast || []).filter(c => c.role === 'temp');
  if (!temps.length) { toast('这一场没有临时人物'); return; }
  showReadMenu(temps.map(c => ({
    label: '去掉 ' + c.name,
    fn: async () => {
      const delLines = await confirmBox(
        '去掉「' + c.name + '」',
        '他在这场的台词会改成旁白（引号去掉、正文保留）。<br>要连他说的话一起删掉吗？',
        '连台词一起删'
      );
      s.cast = (s.cast || []).filter(x => x.name !== c.name);
      const out = [];
      for (const b of (s.blocks || [])) {
        if (b.kind === 'dialogue') {
          const nv = dialogueToNarration(b.text);
          // 剥完引号什么都不剩 = 这一段几乎全是台词。这时候「不删台词」就该原样留成旁白，
          // 而不是也跟着丢掉 —— 原来的两个分支都写 continue，等于永远走删除。
          if (!nv) { if (!delLines) out.push({ ...b, kind: 'narration', text: b.text }); continue; }
          out.push({ ...b, kind: 'narration', text: nv });
        } else out.push(b);
      }
      s.blocks = out;
      s.updatedAt = Date.now();
      await scenes.put(s);
      _scNow = s;
      renderReadBody(s);
      renderReadEnd(s);
      toast('已去掉 ' + c.name);
    }
  })));
}

// ---------- 阅读页与开戏弹窗的绑定 ----------
const RV_THEMES = ['dark', 'sepia', 'light'];
let _rvSize = 17;
let _rvTheme = 'dark';

function applyRvPref() {
  const v = $('view-read');
  if (!v) return;
  v.dataset.theme = _rvTheme;
  v.style.setProperty('--rv-size', _rvSize + 'px');
}

let _scUiBound = false;   // 幂等：init() 里只会调一次，防重复挂监听
function bindSceneUI() {
  if (_scUiBound) return;
  _scUiBound = true;

  // 开戏弹窗
  $('sc-cancel').onclick = () => { $('scn-modal').classList.add('hidden'); };
  $('sc-go').onclick = () => { startScene(); };

  // 分镜确认
  $('beat-cancel').onclick = () => { _scStarting = false; $('beat-modal').classList.add('hidden'); };
  $('beat-ok').onclick = async () => {
    const editing = !_scStarting && _scNow && _scNow.id;
    const sc = editing ? _scNow : scDraftScene();
    if (!sc) { $('beat-modal').classList.add('hidden'); return; }
    const drawn = collectBeatDraft();
    sc.beats = clampBeats(drawn, sc.length);
    $('beat-modal').classList.add('hidden');
    if (editing) {
      // 「改这一场的拍」：原地换拍，从第 1 拍重写
      _scNow.beats = sc.beats;
      _scNow.currentBeat = 0;
      _scNow.blocks = [];
      _scNow.status = 'generating';
      _scNow.updatedAt = Date.now();
      await scenes.put(_scNow);
      renderReadBody(_scNow);
      await writeScene(_scNow, { beatIdx: 0 });
    } else {
      await beginScene(sc);
    }
  };
  $('beat-replan').onclick = async () => {
    const sc = (!_scStarting && _scNow) ? _scNow : scDraftScene();
    if (!sc) return;
    toast('在重新分段…', 4000);
    let r = null;
    try { r = await genBeatPlan({ scene: sc, cfg: sceneCfg() }); } catch (e) { r = null; }
    if (!r || !r.ok || !r.beats.length) { toast('还是没分好'); return; }
    _scBeats = clampBeats(r.beats.map(b => ({
      start: String((b && b.start) || '').slice(0, 300),
      change: String((b && b.change) || '').slice(0, 300),
      stop: String((b && b.stop) || '').slice(0, 300),
      guardrails: (Array.isArray(b && b.guardrails) ? b.guardrails : []).map(x => String(x || '').trim()).filter(Boolean).slice(0, GUARDRAILS_MAX),
      turns: 0, done: false, doneBy: '', result: ''
    })), sc.length);
    renderBeatDraft();
  };

  // 书架
  $('btn-shelf-back').onclick = () => { if (!goBack()) resetTo('chat'); };
  $('btn-shelf-new').onclick = () => { openSceneModal(); };

  // 阅读页
  $('rv-back').onclick = async () => {
    if (_scBusy) { toast('还在写，写完再走'); return; }
    _scNow = null;
    await renderShelf();
    // ⚠️ 必须是【退栈】，不能 showView('shelf')（v0.5.3.1 修）。
    // 返回再压一次栈会变成 ['chat','shelf','read','shelf']：read 留在栈里被标成
    // behind(-28%)，屏幕上右侧就露出半页书架 —— 用户报的横向错位就是这个。
    if (!goBack()) resetTo('shelf');
  };
  $('rv-exit').onclick = () => { $('rv-ctrl').classList.add('hidden'); $('rv-back').onclick(); };
  $('rv-theme').onclick = () => {
    _rvTheme = RV_THEMES[(RV_THEMES.indexOf(_rvTheme) + 1) % RV_THEMES.length];
    applyRvPref();
  };
  $('rv-font-up').onclick = () => { _rvSize = Math.min(22, _rvSize + 1); applyRvPref(); rvScrollBottom(); };
  $('rv-font-down').onclick = () => { _rvSize = Math.max(15, _rvSize - 1); applyRvPref(); rvScrollBottom(); };
  $('rv-del').onclick = () => { if (_scNow) trashScene(_scNow); };
  $('rv-undo-btn').onclick = () => { undoSceneBeat(); };
  $('rv-continue').onclick = () => { if (_scNow) continueScene('接着往下写，别重复已经写过的'); };
  $('rv-rewrite').onclick = () => { if (_scNow) rewriteLastBeat(); };
  $('rv-more').onclick = () => {
    const s = _scNow;
    if (!s) return;
    const items = [];
    items.push({ label: '改这一场的段', fn: () => { _scStarting = false; _scBeats = JSON.parse(JSON.stringify(s.beats || [])); openBeatModal(s); } });
    const beatsNow = s.beats || [];
    if (beatsNow.length > 1) {
      beatsNow.forEach((b, i) => {
        items.push({ label: '删掉第 ' + (i + 1) + ' 段', fn: () => { deleteBeatAt(s, i); } });
      });
    }
    if ((s.cast || []).some(c => c.role === 'temp')) items.push({ label: '去掉这场里的人物…', fn: () => removeCastFlow(s) });
    if (s.source && s.source.kind === 'chat') items.push({ label: '断开与聊天的关联', fn: () => detachSource(s) });
    if (s.status === 'trashed') items.push({ label: '恢复这一场', fn: () => restoreScene(s) });
    else items.push({ label: '删除这一场（进回收站）', fn: () => trashScene(s) });
    showReadMenu(items);
  };

  // 点屏幕中间呼出控制层（规格 §11）
  $('rv-scroll').addEventListener('click', e => {
    if (e.target && e.target.closest && e.target.closest('input,button')) return;
    if (e.target && e.target.closest && e.target.closest('.rv-ctrl')) return;
    $('rv-ctrl').classList.toggle('hidden');
  });
  $('rv-scroll').addEventListener('scroll', () => { readProgress(); rvRememberScroll(); }, { passive: true });

  bindSceneTempAdd();
  applyRvPref();
}

async function renderShelf() {
  const box = $('shelf-list');
  if (!box) return;
  await sweepSceneTrash();
  const all = await scenes.all();
  const map = await sceneCharMap();
  const list = all
    .filter(s => s && (_scTrash ? s.status === 'trashed' : s.status !== 'trashed'))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const trashed = all.filter(s => s && s.status === 'trashed').length;

  const rows = list.map(s => {
    const wc = sceneWordCount(s);
    const L = SCENE_LENGTHS[s.length] || SCENE_LENGTHS.short;
    const mode = USER_MODE_NAME[s.userMode] || '演员';
    const when = s.updatedAt ? new Date(s.updatedAt) : null;
    const date = when ? (when.getMonth() + 1) + '/' + when.getDate() : '';
    const badge = s.status === 'generating' ? '没写完' : (s.status === 'draft' ? '草稿' : '');
    return '<button class="shelf-item" data-scene="' + s.id + '">'
      + '<div class="si-top"><b>' + esc(sceneHeadline(s, map)) + '</b>'
      + (badge ? '<span class="si-badge">' + badge + '</span>' : '') + '</div>'
      + '<div class="si-pre">' + esc(scenePreview(s)) + '</div>'
      + '<div class="si-meta">' + tt(L.label) + ' · ' + tt(mode) + ' · ' + wc + ' ' + tt('字')
      + (date ? ' · ' + date : '') + '</div>'
      + '</button>';
  }).join('');

  const head = _scTrash
    ? '<div class="shelf-head"><span>回收站</span><button class="ghost-btn sm" id="shelf-back-live">← 回书架</button></div>'
    : '';
  const foot = _scTrash
    ? ''
    : '<button class="ghost-btn shelf-trash" id="shelf-trash-btn">回收站（' + trashed + '）</button>';

  box.innerHTML = head
    + (rows || '<p class="shelf-empty">' + (_scTrash ? '回收站是空的。' : '还没有戏。点右上角 ＋ 开一场。') + '</p>')
    + foot;

  box.querySelectorAll('[data-scene]').forEach(b => {
    b.onclick = () => { openScene(b.dataset.scene); };
  });
  const tb = $('shelf-trash-btn');
  if (tb) tb.onclick = () => { _scTrash = true; renderShelf(); };
  const bb = $('shelf-back-live');
  if (bb) bb.onclick = () => { _scTrash = false; renderShelf(); };
}

/** 书架点开某一场。⚠️ v0.5.2 之前这里调用的 openScene 根本没定义（点了报 ReferenceError）。 */
async function openScene(id) {
  let s = null;
  try { s = await scenes.get(id); } catch (e) { s = null; }
  if (!s) { toast('这一场已经不在了'); await renderShelf(); return; }
  _scNow = s;
  await openRead(s);
}

async function openShelf() {
  _scTrash = false;
  await renderShelf();
  showView('shelf');
}

async function loadArcFor(id) {
  if (!id) return emptyArc();
  try { return normalizeArc(await kv.get(arcKey(id), null)); } catch { return emptyArc(); }
}

/** 顶部那条「剧情 · 2/3」。切角色、保存、清空都要刷一次。 */
async function refreshArcBar() {
  const btn = $('chat-arc');
  if (!btn) return;
  // ⚠️ v0.5.0.3：读之前先记下是谁。await 之后快速切角色，这个按钮会被写成【上一个角色】
  //    的进度（下一次刷新才纠正，但那一瞬顶栏在说谎）。
  const id = curCharId;
  const a = await loadArcFor(id);
  if (id !== curCharId) return;   // 已经切走了，别拿旧卡去画新会话
  const on = arcActive(a);
  const fin = arcFinished(a);
  const n = a.beats.length;
  btn.classList.toggle('on', on);
  btn.classList.toggle('done', fin);
  // ⚠️ v0.5.0.2：关掉的卡也要看得出来。
  //    以前「关掉」和「从没建过」显示的是同一个裸「剧情」——用户不知道自己还留着一张关着的卡，
  //    想接着演时只能凭记忆猜。现在关掉显示「剧情 · 关」，点开还是原内容。
  // ⚠️ v0.5.0.3：演完是第三种状态。以前最后一拍也标 done 之后 status 还是 on，
  //    顶栏照样「2/2」、提示词照样注入，用户点了「演完了」下一轮她还在演同一拍。
  // v0.5.0.4 追加：判据从「!on && !fin」改成直接读 status —— 三处（顶栏 / 弹窗黄条 / 推进按钮）
  // 现在都只认 status 一个来源，不再各自再算一遍。
  const off = a.status === 'off' && !!(a.direction || n);
  const zh = getActiveLang() === 'zh';
  // v0.5.3.2（清单 §7.5）：一张空卡不该在顶栏占一个像"有内容"的位置 ——
  // 没有方向也没有拍时写「＋剧情」，读起来就是"这儿可以新建"，不是"这儿有个空卡"。
  const zhTxt = fin ? '剧情 · 完'
    : off ? '剧情 · 关'
    : (on && n ? '剧情 · ' + (a.currentBeat + 1) + '/' + n
    : ((a.direction || n) ? '剧情' : '＋剧情'));
  const enTxt = fin ? 'Plot · done'
    : off ? 'Plot · off'
    : (on && n ? 'Plot ' + (a.currentBeat + 1) + '/' + n
    : ((a.direction || n) ? 'Plot' : '+ Plot'));
  btn.textContent = zh ? zhTxt : enTxt;
  // ⚠️ v0.5.0.1：这颗按钮【同时】归 applyI18n 管（index.html 上有 data-i18n-en）。
  //    英文下观察者 200ms 后会拿 dataset.i18nEn（初始是 'Plot'）把 textContent 覆盖掉，
  //    于是刚写好的「Plot 2/3」被打回裸「Plot」，切回中文又会被还原成第一次记下的「剧情」。
  //    症状：英文界面里那颗按钮永远没有进度。把两个语种的当前值同步进 dataset，
  //    applyI18n 要写的时候会发现"已经是这个了"，就不会动。
  btn.dataset.i18nZh = zhTxt;
  btn.dataset.i18nEn = enTxt;
}

function renderArcBeats() {
  const box = $('arc-beats');
  const beats = _arcEdit.beats;
  const cur = Math.min(_arcEdit.currentBeat, Math.max(0, beats.length - 1));
  if (!beats.length) {
    box.innerHTML = '<p class="arc-empty">' + esc(tt('还没分段。写个方向直接保存也行 —— 不分段就只按方向走。')) + '</p>';
  } else {
    // ⚠️ v0.5.0.1：这里每一个字都过 tt()。
    //    原来整段是硬编码中文 —— applyI18n 的兜底扫【扫不到 input】，
    //    所以英文界面下拍号、四个 placeholder、删除按钮的 title 全是中文。
    // ⚠️ v0.5.0.2：加了两样状态 ——「演完没有」（done）和「演完实际发生了什么」（result）。
    //    没有 result，推进到下一拍之后模型完全不知道上一拍结果：卡上的「转折」写的是
    //    【预期】怎么结束，不等于真的那么发生了（它可能压根没发生）。
    box.innerHTML = beats.map((b, i) => {
      // v0.5.3.2（清单 §7.5）：四个细节字段收进「目标 · 卡点 · 转折 · 结果」，
      // 默认只看得到"第几拍 + 名字 + 状态"。当前拍如果已经写过东西就【展开】它 ——
      // 那是他正在演的那一拍，藏起来反而要多点一次。
      const filled = [b.goal, b.obs, b.turn, b.result].filter(x => String(x || '').trim()).length;
      return `
      <div class="arc-beat${i === cur ? ' cur' : ''}${b.done ? ' done' : ''}" data-i="${i}">
        <div class="arc-beat-head">
          <span class="arc-beat-no">${esc(tt('第 ' + (i + 1) + ' 段'))}</span>
          <input data-f="t" maxlength="60" placeholder="${esc(tt('这一段叫什么（可空）'))}" value="${esc(b.t)}">
          <button class="arc-beat-del" data-act="del" title="${esc(tt('删掉这一段'))}">✕</button>
        </div>
        <div class="arc-beat-flags">
          <button class="arc-flag${b.done ? ' on' : ''}" data-act="done">${esc(b.done ? tt('✓ 演完了') : tt('还没演完'))}</button>
          <button class="arc-flag${i === cur ? ' on' : ''}" data-act="set">${esc(i === cur ? tt('当前') : tt('设为当前'))}</button>
          <span class="arc-turns${i === cur && !b.done && (b.turns || 0) < _arcEdit.minTurns ? ' thin' : ''}">${esc(tt('演了 ' + (b.turns || 0) + ' 轮 / 至少 ' + _arcEdit.minTurns + ' 轮'))}</span>
        </div>
        <details class="arc-beat-more"${(i === cur && (b.goal || b.obs || b.turn || b.result)) ? ' open' : ''}>
          <summary>${esc(tt('要发生什么 · 卡在哪 · 结束在哪 · 结果'))}${filled ? esc(tt(' · 已写 ' + filled + ' 项')) : ''}</summary>
          <div class="arc-beat-row"><label>${esc(tt('要发生'))}</label><input data-f="goal" maxlength="200" placeholder="${esc(tt('例：她终于开口问他那天为什么没来'))}" value="${esc(b.goal)}"></div>
          <div class="arc-beat-row"><label>${esc(tt('卡在哪'))}</label><input data-f="obs" maxlength="200" placeholder="${esc(tt('例：她想问，却被你先打断'))}" value="${esc(b.obs)}"></div>
          <div class="arc-beat-row"><label>${esc(tt('结束在'))}</label><input data-f="turn" maxlength="200" placeholder="${esc(tt('例：停电原因查清，她决定告诉你'))}" value="${esc(b.turn)}"></div>
          <div class="arc-beat-row"><label>${esc(tt('结果'))}</label><input data-f="result" maxlength="240" placeholder="${esc(tt('演完之后实际发生了什么（可空）'))}" value="${esc(b.result)}"></div>
        </details>
      </div>`;
    }).join('');
  }
  $('arc-beats-cnt').textContent = beats.length + ' / ' + ARC_BEATS_MAX;
  $('arc-add-beat').disabled = beats.length >= ARC_BEATS_MAX;
  renderArcNow();
  renderArcCnt();
}

/** 「现在演到第几拍」那一行 + 推进按钮的文案（v0.5.0.3：三态 + 轮数）。 */
function renderArcNow() {
  const beats = _arcEdit.beats;
  const n = beats.length;
  const cur = Math.min(_arcEdit.currentBeat, Math.max(0, n - 1));
  const b = beats[cur];
  const fin = _arcEdit.status === 'done';
  const tb = beatTurns(_arcEdit, cur);
  // 整串过 tt()（「第 N 拍：名字」有专门的 pattern，英文下是全角冒号换成半角的
  // 'Beat N: 名字'）—— 分开拼会把中文全角「：」漏进英文界面。
  $('arc-now-b').textContent = fin
    ? tt('整张演完了')
    : (n ? tt('第 ' + (cur + 1) + ' 段' + (b && b.t ? '：' + b.t : '') + ' · 第 ' + tb.turns + ' 轮') : tt('还没分段'));
  $('arc-now').classList.toggle('fin', fin);
  const btn = $('arc-next');
  // v0.5.0.4：关掉的卡不能推 —— advanceArc 会因为 arcActive=false 直接返回空，
  // 按钮亮着却点不动，是最难看的一种「没反应」。
  const offNow = _arcEdit.status === 'off' && !!(_arcEdit.direction || n);
  btn.disabled = offNow || (!n && !fin);
  // v0.5.3.2（清单 §7.5）：说的是「下一步做什么」，不是「这一拍完了没有」——
  // 原来那句读起来像在问他确认，实际是往前推一拍。
  btn.textContent = fin ? tt('开新卡')
    : (atLastBeat(_arcEdit) ? tt('全都演完了 →') : tt('演下一段 →'));
  const hint = $('arc-now-h');
  if (hint) {
    hint.textContent = offNow
      ? tt('这张卡是关着的 —— 先点上面的「重新开启」，它才会进提示词。')
      : fin
      ? tt('这张卡不会进提示词了。想接着演就加一段；开新卡 = 清空方向和几段，重新写一张。')
      : (n && !b.done && tb.turns < tb.min
        ? tt('这一段才演 ' + tb.turns + ' 轮，至少 ' + tb.min + ' 轮才算演完 —— 别急着点。')
        : tt('点右边那颗 = 这一段收尾、立刻保存、走到下一段。每段下面写的「结果」会进下一轮的提示词。'));
  }
}

/** 「不能发生什么」右上角的 N / 8（v0.5.0.4 上限 6 → 8）。超了标红，保存前会问一句。 */
function renderArcCnt() {
  const el = $('arc-cnt-c');
  if (!el) return;
  const n = $('arc-constraints').value.split('\n').map(x => x.trim()).filter(Boolean).length;
  el.textContent = n + ' / ' + ARC_CONSTRAINTS_MAX;
  el.classList.toggle('over', n > ARC_CONSTRAINTS_MAX);
}

/** 群聊：渲染「各人的目的」。单聊整块藏起来；顺便把 _arcNames 填好。 */
async function renderArcAgenda(arc) {
  const box = $('arc-aga');
  const list = $('arc-aga-list');
  _arcNames = {};
  const c = _arcOwner ? await chars.get(_arcOwner) : null;
  const mem = [];
  if (c && Array.isArray(c.memberIds)) {
    for (const id of c.memberIds) {
      const x = await chars.get(id).catch(() => null);
      if (x) mem.push(x);
    }
  }
  if (!mem.length) { box.classList.add('hidden'); list.innerHTML = ''; return; }
  box.classList.remove('hidden');
  list.innerHTML = mem.map(m => `
    <div class="arc-aga-row">
      <label>${esc(m.name || tt('（无名）'))}</label>
      <input data-aga="${esc(m.id)}" maxlength="120" placeholder="${esc(tt('这一场里他想要什么（可空）'))}" value="${esc(arc.agenda[m.id] || '')}">
    </div>`).join('');
  for (const m of mem) _arcNames[m.id] = m.name || '';
}

/** 从表单收一张卡。currentBeat 跟着界面上的高亮走。 */
function collectArc() {
  const beats = [...$('arc-beats').querySelectorAll('.arc-beat')].map(el => ({
    t: el.querySelector('[data-f="t"]').value,
    goal: el.querySelector('[data-f="goal"]').value,
    obs: el.querySelector('[data-f="obs"]').value,
    turn: el.querySelector('[data-f="turn"]').value,
    result: el.querySelector('[data-f="result"]').value,
    done: el.classList.contains('done'),
  }));
  const agenda = {};
  for (const el of $('arc-aga-list').querySelectorAll('[data-aga]')) {
    const v = String(el.value || '').trim();
    if (v) agenda[el.dataset.aga] = v;
  }
  const curEl = $('arc-beats').querySelector('.arc-beat.cur');
  const direction = $('arc-direction').value;
  return normalizeArc({
    title: $('arc-title').value,
    direction,
    constraints: $('arc-constraints').value.split('\n'),
    beats,
    agenda,
    autoJudge: $('arc-auto').checked,
    currentBeat: curEl ? Number(curEl.dataset.i) : 0,
    // v0.5.0.4：status 不再被「保存」顺手改掉 —— 这是上一版最不诚实的一处。
    //   ① 关掉的卡（off）保存、加拍之后【仍然是 off】。关掉就是真暂停，重开只有一条
    //      明路：弹窗顶上那条「重新开启」（#arc-on）。上一版注释写着「弹窗顶上会明说
    //      『保存就会重新打开』」，但界面上根本没有那句话 —— 注释在撒谎，现在真的这么做了。
    //   ② 从零写起的卡（打开时库里是空的）保存 = 新建，进 on。
    //      判据看【打开时】有没有内容，不能看现在有没有 —— 现在有了正是他刚写的。
    //   ③ done 的卡改字保存之后还是 done。
    //   ④ 空卡永远 off，不然 arcActive 会对着一张空白卡生成整段提示词。
    status: (() => {
      if (!direction.trim() && !beats.length) return 'off';
      if (_arcEdit.status !== 'off') return _arcEdit.status;   // on / done 都不动
      // v0.5.1：判据必须用打开时的快照。写 _arcEdit 会踩「先加拍、后写方向」——
      //   「＋ 加一拍」把 _arcEdit.beats 变成 1 条，于是刚写的新卡被当成「原本就有内容」存成 off。
      return _arcOpenedHad ? 'off' : 'on';   // 关掉的卡保持关；空白新建进 on
    })(),
    updatedAt: Date.now(),
  });   // v0.5.0.3：空拍默认保留（见 storyarc.js）—— 刚加、还没填的那一拍要活着
}

async function openArcModal() {
  if (!curCharId) return;
  _arcOwner = curCharId;
  _arcUndo = null;
  $('arc-undo').classList.add('hidden');
  _arcEdit = await loadArcFor(curCharId);
  _arcOpenedHad = !!(_arcEdit.direction || _arcEdit.beats.length);   // v0.5.1：只认打开时的样子
  $('arc-title').value = _arcEdit.title;
  $('arc-direction').value = _arcEdit.direction;
  $('arc-constraints').value = _arcEdit.constraints.join('\n');
  $('arc-auto').checked = !!_arcEdit.autoJudge;
  await renderArcAgenda(_arcEdit);
  renderArcBeats();
  // v0.5.0.4：关掉的卡顶上挂一条 —— 保存不会再悄悄把它打开，要开得点这里。
  const isOff = _arcEdit.status === 'off' && !!(_arcEdit.direction || _arcEdit.beats.length);
  $('arc-offbar').classList.toggle('hidden', !isOff);
  $('arc-modal').classList.remove('hidden');
}

function closeArcModal() { $('arc-modal').classList.add('hidden'); }

/**
 * 切角色竞态（v0.5.0.2）：弹窗是异步打开的（要读 kv 和群成员），
 * 这几毫秒里用户可能已经切到别人的会话来 —— 然后保存就会把 A 的卡写进 B。
 * 只要 owner 已经不是当前角色，一律不落盘。
 */
function arcStale() {
  if (!_arcOwner || _arcOwner !== curCharId) { closeArcModal(); return true; }
  return false;
}

/**
 * 「不能发生什么」超上限时问一句。返回 true = 继续，false = 他反悔了，调用方什么都别做。
 *
 * ⚠️ v0.5.0.4 追加：这段原来是 saveArc 里的一段内联代码，结果是只有「保存」会问 ——
 *    关掉剧情 / 重新开启 / 弹窗推进 三条路照样落盘，第 9、10 条无声消失。
 *    更要紧的是那三条路连"超了"都看不出来：collectArc() 自己就调了 normalizeArc，
 *    超出的部分在进函数那一刻已经被 slice 掉了。所以这里必须读 DOM 原文，
 *    而且必须让所有写卡的路径都先过它。
 */
async function checkConstraintsDrop() {
  const el = $('arc-constraints');
  if (!el) return true;
  const cs = el.value.split('\n').map(x => x.trim()).filter(Boolean);
  if (cs.length <= ARC_CONSTRAINTS_MAX) return true;
  const drop = cs.slice(ARC_CONSTRAINTS_MAX);
  return !!(await confirmBox(tt('「不能发生什么」写多了'),
    '<p>' + esc(tt('最多只留 ' + ARC_CONSTRAINTS_MAX + ' 条，下面这些会丢掉：')) + '</p>'
    + '<p class="mono">' + drop.map(x => esc(x)).join('<br>') + '</p>', tt('丢掉')));
}

/**
 * 记一拍「演完了 / 没演完」，并把 result 一起对齐（v0.5.0.4 追加）。
 *
 * ⚠️ 取消完成必须清 result。不清的话下一次标 done 时，arcPrompt 会把一条已经作废的
 *    结论当成「上一拍实际发生的事」注入进去 —— 用户明明点了「再演一轮」把这一拍退回去重演，
 *    纠正过的剧情却会被旧结论顶回来。原来只有 clearAutoDone 清了，另外两条路（内联的
 *    「再演一轮」和弹窗里手点 ✓ 取消）都留着。
 */
function setBeatDone(b, done, by) {
  if (!b) return;
  b.done = !!done;
  b.doneBy = done ? (by || 'user') : '';
  if (!done) b.result = '';
}

async function saveArc() {
  if (arcStale()) return;
  if (!(await checkConstraintsDrop())) return;
  // v0.5.0.4：空拍【保留】（见 storyarc.js 的 normalizeArc），旧注释「把没填的拍丢掉」已过期。
  const a = normalizeArc(collectArc());
  try {
    await kv.set(arcKey(_arcOwner), a);
  } catch (e) {
    toast(tt('保存失败：') + ((e && e.message) || e));
    return;
  }
  hideArcInline();   // 卡改了，底上那条判定结果可能已经对不上
  await refreshArcBar();
  closeArcModal();
  toast(tt(a.status === 'off' ? '剧情卡已保存（这张卡是关着的）' : (a.status === 'done' ? '剧情卡已保存（这一段已演完）' : '剧情卡已保存')));
}

/**
 * 写一张卡进库，只回「成没成」（v0.5.0.4 追加）。
 *
 * 为什么要包一层：存储写失败的时候，界面最不该做的事就是继续说「已完成」。
 * IndexedDB 配额满、被系统清数据、写事务被中止 —— 这些恰恰是最需要它说实话的时刻。
 * 失败时只 toast 一句失败原因，界面由调用方原样留着，他还能重试。
 */
async function writeArc(id, a) {
  try { await kv.set(arcKey(id), a); return true; }
  catch (e) { toast(tt('保存失败：') + ((e && e.message) || e)); return false; }
}

async function turnOffArc() {
  if (arcStale()) return;
  if (!(await checkConstraintsDrop())) return;   // 关掉也会落盘，超限照样得问
  const a = normalizeArc(collectArc());
  // 只关掉开关，内容留着 —— 下次想接着演不用重写一遍
  a.status = 'off';
  try {
    await kv.set(arcKey(_arcOwner), a);
  } catch (e) {
    // v0.5.0.4 追加：原来这里把异常吞了，然后照样 toast「已关掉」——
    // 存储写失败时界面在撒谎，而撒谎的那句话正好是「它已经不生效了」。
    toast(tt('关掉失败：') + ((e && e.message) || e));
    return;   // 弹窗留着，别关 —— 关了他会以为已经生效
  }
  hideArcInline();
  await refreshArcBar();
  closeArcModal();
  toast(tt('这一段的剧情卡已关掉（内容还在）'));
}

// —— 事件 ——
$('chat-arc').onclick = openArcModal;
$('arc-cancel').onclick = closeArcModal;
$('arc-save').onclick = saveArc;
$('arc-off').onclick = turnOffArc;

/**
 * 重新开启一张关掉的卡（v0.5.0.4）。
 * 这是 off → on 的【唯一】入口：保存、加拍、推进都保持 off。
 * 上一版是「改一个字保存就悄悄重新打开」，界面上没有任何说明。
 */
$('arc-on').onclick = async () => {
  if (arcStale()) return;
  if (!(await checkConstraintsDrop())) return;   // 重开也会落盘，超限照样得问
  // v0.5.0.4 追加：这条是唯一一条 off → on 的路，写库前必须让 normalizeArc 判一次
  // 「这张卡算不算开着」。旧写法是 `!a.direction && !a.beats.length` —— 一个空拍也算
  // length === 1，于是"空拍卡"能重新开启：黄条消失、toast 说已重开、库里 status='on'，
  // 而 arcActive() 读同一份数据仍然 false —— 顶栏「剧情 · 关」、推进按钮亮着却推不动。
  // 上一版刚把 status 和 arcActive 绑成一个来源，结果在这条唯一入口上又拆了一次。
  // 现在不自己判：把 status 直接交给 normalizeArc，它判空卡会强制 off，
  // 判完还是 off 就说明这张卡真的开不了（不变量：status==='on' ⟺ arcActive()）。
  const a = normalizeArc(Object.assign(collectArc(), { status: 'on' }));
  if (a.status !== 'on') { toast(tt('这张卡还是空的，先写个方向或填一段')); return; }
  if (a.currentBeat >= a.beats.length) a.currentBeat = 0;
  if (!(await writeArc(_arcOwner, a))) return;
  _arcEdit = a;
  $('arc-offbar').classList.add('hidden');
  hideArcInline();
  renderArcBeats();
  await refreshArcBar();
  toast(tt('已重新开启 —— 这一轮开始它会进提示词'));
};
$('arc-modal').addEventListener('click', (e) => { if (e.target === $('arc-modal')) closeArcModal(); });

// 「这一拍演完了 →」/「这一段演完了 →」/「开新一段」
// ⚠️ 只推进一拍，绝不连跳 —— 连跳等于把中间的戏跳过去了。
// ⚠️ v0.5.0.3：点下去【立刻落盘】。以前只改内存里的草稿，用户还得再点「保存」——
//    关弹窗、切角色、杀进程，进度就回到旧的了。按钮写着「演完了」，实际只是「草稿里演完了」，
//    状态机没有提交点。现在推进本身就是提交。
$('arc-next').onclick = arcNext;

/**
 * 把第 beat 拍标成演完、走到下一拍（最后一拍则整张卡进 done），立刻落盘。
 * @returns {Promise<string|null>} 成功 = toast 文案；没推进 = null（v0.5.0.4 追加：以前返回空串，
 *   调用方分不出「推了但没话可说」和「压根没推」，于是照样弹撤销条、照样像成功）。
 */
async function advanceArc(charId, beat) {
  const a = await loadArcFor(charId);
  if (!arcActive(a)) return null;
  const b = a.beats[beat];
  if (!b) return null;
  // 已经往前走过了，别再重来（同一点击重复触发 = 一次跳两拍）。
  // 但「自动判定已经标了 done、人再点一次确认」是合法路径 —— 那时 currentBeat 还停在这一拍。
  if (b.done && a.currentBeat !== beat) return null;
  b.done = true;
  b.doneBy = 'user';
  const n = a.beats.length;
  let msg;
  if (beat >= n - 1) {
    a.status = 'done';
    msg = tt('这一段演完了 —— 这张卡不再进提示词');
  } else {
    a.currentBeat = beat + 1;
    if (a.beats[beat + 1]) a.beats[beat + 1].turns = 0;
    msg = tt('演到第 ' + (beat + 2) + ' 段（已保存）');
  }
  await kv.set(arcKey(charId), normalizeArc(a));
  if (charId === curCharId) await refreshArcBar();
  return msg;
}

async function arcNext() {
  if (arcStale()) return;
  if (_arcEdit.status === 'done') { await startNewArc(); return; }
  if (!(await checkConstraintsDrop())) return;   // 推进前也会落盘，超限照样得问
  const draft = collectArc();
  const n = draft.beats.length;
  if (!n) return;
  const i = Math.min(draft.currentBeat, n - 1);
  const prev = normalizeArc(_arcEdit);   // 撤销快照（推进前的样子）
  try {
    // 先把界面上的改动落一次 —— 推进不能把用户刚写的方向/结果丢掉
    await kv.set(arcKey(_arcOwner), normalizeArc(draft));
    const msg = await advanceArc(_arcOwner, i);
    _arcEdit = await loadArcFor(_arcOwner);
    renderArcBeats();
    if (!msg) {
      // v0.5.0.4 追加：一步没动就别摆出「可以撤销」的样子。
      // 原来这里不判返回值：空拍 / off / 已推进过的时候，界面照样出现撤销按钮，
      // 看起来像推进成功了，实际什么都不缺（也什么都不发生）。
      await refreshArcBar();
      toast(tt('这一段没有可推进的内容'));
      return;
    }
    _arcUndo = { id: _arcOwner, arc: prev, at: Date.now() };
    hideArcInline();   // v0.5.0.4：推进过了，之前那条「像演完了」就过期了
    toast(msg);
    $('arc-undo').classList.remove('hidden');
    clearTimeout(_arcUndoTimer);
    _arcUndoTimer = setTimeout(() => { const u = $('arc-undo'); if (u) u.classList.add('hidden'); }, 12000);
  } catch (e) {
    toast(tt('保存失败：') + ((e && e.message) || e));
  }
}

$('arc-undo').onclick = undoArcNext;

// 聊天底部那条内联条的两个出口（v0.5.0.3）
$('arc-inline').onclick = async (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn || !_arcInline) return;
  const { charId, beat } = _arcInline;
  if (charId !== curCharId) { hideArcInline(); return; }
  if (btn.dataset.act === 'no') {
    // 「再演一轮」= 判错了：把 done 清回去，别让它影响下一轮注入
    try {
      const a = await loadArcFor(charId);
      const b = a.beats[beat];
      if (b && b.done && a.currentBeat === beat) {
        setBeatDone(b, false);   // v0.5.0.4 追加：取消完成要连 result 一起清（否则旧结论会诈尸）
        await kv.set(arcKey(charId), normalizeArc(a));
      }
    } catch { /* 清不掉也就多留一个 done 标记 */ }
    hideArcInline();
    await refreshArcBar();
    return;
  }
  if (btn.dataset.act === 'undo') {
    await undoArcById(charId);
    hideArcInline();
    return;
  }
  try {
    // v0.5.0.4：内联「推进」也要能后悔 —— 先抓推进前的快照，
    // 推进完这条直接变成「已推进 · 撤销」。上一版只有弹窗里的推进能撤销，
    // 自动判定之后误点一下，这一拍就再也回不去了。
    const prev = normalizeArc(await loadArcFor(charId));
    const msg = await advanceArc(charId, beat);
    if (!msg) {
      // v0.5.0.4 追加：一步没动就别摆出「可以撤销」的样子（和弹窗那条同理）。
      hideArcInline();
      await refreshArcBar();
      toast(tt('这一段没有可推进的内容'));
      return;
    }
    _arcUndo = { id: charId, arc: prev, at: Date.now() };
    toast(msg);
    showArcUndoBar(charId);
  } catch (err) {
    toast(tt('保存失败：') + ((err && err.message) || err));
  }
};

/** 撤销上一次推进：把快照按回去。只在弹窗还开着、还是同一张卡时有效。 */
/**
 * 重新生成 = 这一轮要重演一遍，自动判定标的 done 当场过期（v0.5.0.4）。
 * 只清 doneBy='auto' 的：人手点的「这一拍演完了」是他的判断，重抽一次不该被系统抹掉。
 * result 一起清 —— 那是「实际发生了什么」，重演之后旧的会误导下一轮。
 */
async function clearAutoDone(charId) {
  try {
    const a = await loadArcFor(charId);
    const b = a.beats[a.currentBeat];
    if (!b || !b.done || b.doneBy !== 'auto') return;
    setBeatDone(b, false);
    await kv.set(arcKey(charId), normalizeArc(a));
    // 不动 _arcEdit：那是弹窗里的草稿，重抽时弹窗一般不在这，覆盖它反而会把人家正在写的字冲掉。
    hideArcInline();
    await refreshArcBar();
  } catch { /* 清不掉也就多留一个过期的 done 标记 */ }
}

/**
 * 撤销上一次推进（v0.5.0.4：弹窗和内联条共用一份）。
 * 传 id 时只认这张卡，不要求弹窗还开着 —— 内联条是在弹窗外推进的，撤销也得能用。
 */
async function undoArcById(id) {
  if (!_arcUndo || _arcUndo.id !== id) return;
  const back = normalizeArc(_arcUndo.arc);   // 推进【前】的状态（currentBeat / done / status / turns）
  try {
    // ⚠️ 只回滚【状态】，内容以库里最新的为准。
    //    推进那一下已经把表单落过一次盘，用旧快照整张覆盖会把他刚写的「结果」和新加的拍冲掉 ——
    //    他点的是「撤销推进」，不是「撤销我刚才写的字」。
    const now = normalizeArc(await loadArcFor(id));
    now.currentBeat = back.currentBeat;
    now.status = back.status;
    now.beats.forEach((b, i) => {
      const o = back.beats[i];
      b.done = !!(o && o.done);
      b.doneBy = o ? (o.doneBy || '') : '';
      b.turns = o ? o.turns : 0;
    });
    await kv.set(arcKey(id), now);
    if (id === _arcOwner) _arcEdit = now;
  } catch (e) {
    // v0.5.0.4 追加：原来这里空 catch 之后照样清 _arcUndo、藏按钮、报「撤回上一拍」——
    // 一步都没退回去，而且撤销按钮没了，连重试的机会都不给。现在留着按钮，让他再试。
    toast(tt('撤销失败：') + ((e && e.message) || e));
    return;
  }
  _arcUndo = null;
  $('arc-undo').classList.add('hidden');
  if (id === _arcOwner) renderArcBeats();
  await refreshArcBar();
  toast(tt('撤回上一段'));
}

/** 弹窗里那个「撤销」按钮走这里。 */
async function undoArcNext() { await undoArcById(_arcOwner); }

/** 开新一段：清空这张卡（确认一次）。聊天记录不动。 */
async function startNewArc() {
  if (arcStale()) return;
  const ok = await confirmBox(tt('开新卡'),
    '<p>' + esc(tt('清空方向、几段、各人的目的，从空白开始。聊天记录不动。')) + '</p>', tt('清空'));
  if (!ok) return;
  // v0.5.0.4 追加：先落盘再清界面。原来是"先清空界面、再 try 存、失败就算了"——
  // 存失败时屏幕上是空白，库里还留着旧卡，下一轮提示词照样按旧卡注入，
  // 而他看到的是「清空了」。现在存不进去就什么都不动。
  if (!(await writeArc(_arcOwner, normalizeArc(emptyArc())))) return;
  _arcEdit = emptyArc();
  // v0.5.1：清空之后不许还留着上一段的「撤销」。留着的话点「撤销」会把旧快照
  //   （上一段的 currentBeat / done / turns）写回这张刚清空的新卡，把新卡改乱。
  _arcOpenedHad = false;   // 空白起步 = 新建，下一拍/方向写完保存就该进 on
  _arcUndo = null;
  clearTimeout(_arcUndoTimer);
  const ub = $('arc-undo');
  if (ub) ub.classList.add('hidden');
  $('arc-title').value = '';
  $('arc-direction').value = '';
  $('arc-constraints').value = '';
  $('arc-auto').checked = false;
  hideArcInline();
  await renderArcAgenda(_arcEdit);
  renderArcBeats();
  await refreshArcBar();
  toast(tt('清空了 —— 写个新方向吧'));
}

$('arc-del-card').onclick = async () => {
  if (!_arcOwner) return;
  const ok = await confirmBox(tt('删掉这张卡'),
    '<p>' + esc(tt('整张剧情卡都会删掉：方向、几段、各人的目的。')) + '</p>'
    + '<p>' + esc(tt('聊天记录不动。')) + '</p>', tt('删掉'));
  if (!ok) return;
  // v0.5.0.4 追加：删不掉别报"已删掉"。卡还在库里、下一轮照样注入，
  // 而界面已经关掉弹窗、顶栏复位 —— 他没有任何理由再去查一次。
  try { await kv.del(arcKey(_arcOwner)); }
  catch (e) { toast(tt('删不掉：') + ((e && e.message) || e)); return; }
  _arcUndo = null;   // v0.5.1：卡都没了，撤销没有落点
  clearTimeout(_arcUndoTimer);
  hideArcInline();
  await refreshArcBar();
  closeArcModal();
  toast(tt('剧情卡已删掉'));
};

$('arc-constraints').addEventListener('input', renderArcCnt);

$('arc-add-beat').onclick = () => {
  if (_arcEdit.beats.length >= ARC_BEATS_MAX) return;
  const a = collectArc();
  const wasEmpty = a.beats.length === 0;
  // v0.5.0.3：这一段已经演完了还点「加一拍」= 想接着往下演。
  // 不复活 status 的话，新加的这一拍永远进不了提示词（加了个寂寞）。
  if (a.status === 'done') { a.status = 'on'; a.currentBeat = a.beats.length; }
  a.beats.push({ t: '', goal: '', obs: '', turn: '', result: '', done: false, turns: 0 });
  if (wasEmpty) a.currentBeat = 0; // 第一拍加进来时它就是「当前拍」
  _arcEdit = a;
  renderArcBeats();
};
$('arc-beats').addEventListener('click', async (e) => {
  const t = e.target instanceof Element ? e.target.closest('[data-act]') : null;
  if (!t) return;
  const box = t.closest('.arc-beat');
  if (!box) return;
  const i = Number(box.dataset.i);
  const a = collectArc();
  if (t.dataset.act === 'del') {
    // ⚠️ v0.5.0.1：原来是原生 confirm()。它在 WebView 里会盖住整个页面、
    //    按钮是系统的「确定/取消」，和其它弹窗长得完全不一样，而且中文写死翻不了。
    const ok = await confirmBox(tt('删掉这一段'),
      '<p>' + esc(tt('删掉第 ' + (i + 1) + ' 段？')) + '</p>', tt('确定'));
    if (!ok) return;
    a.beats.splice(i, 1);
    if (a.currentBeat >= a.beats.length) a.currentBeat = Math.max(0, a.beats.length - 1);
    else if (a.currentBeat > i) a.currentBeat--;
  } else if (t.dataset.act === 'done') {
    setBeatDone(a.beats[i], !a.beats[i].done, 'user');
  } else {
    a.currentBeat = i;
  }
  _arcEdit = a;
  renderArcBeats();
});

/**
 * 剧情卡自动判定（v0.5.0.2，beta；v0.5.0.3 收成能用的半自动）。
 *
 * 为什么是「只标记不推进」：判定错了会把她本来该慢慢演的一拍直接判成演完，
 * 而推进是不可回滚的（下一轮的提示词就换拍了）。标记成 done 只是让界面上多一个 ✓，
 * 用户看到不对可以再点掉，看到对了自己点「这一拍演完了 →」。
 *
 * v0.5.0.3 补了三件让它真的省事：
 *   ① 判定结果带 result 和 confidence。只回 done 等于「告诉你演完了，不告诉你演了什么」——
 *      下一拍的提示词缺上一拍的结果，这一判几乎白判。
 *   ② 置信度 ≥ 0.6 才动手；低置信一律不碰。
 *   ③ 标完在聊天底部出一条内联条（推进 / 再演一轮），不用为了翻页去开弹窗。
 *
 * 为什么不用启发式：试过的关键词法在「她提了一嘴「东西我扔了」」和「她真的把东西扔了」
 * 之间完全分不开 —— 而这两种在正文里长得几乎一样，只能让模型读上下文判。
 */
async function maybeAutoJudgeArc(charId, P, text, userMsg) {
  try {
    if (!charId || !P || !P.apiKey || !String(text || '').trim()) return;
    const a = await loadArcFor(charId);
    if (!arcActive(a) || !a.autoJudge) return;
    const beatIdx = a.currentBeat;   // v0.5.0.4 追加：判定回来要核对"还是不是这一拍"
    const b = a.beats[a.currentBeat];
    if (!b || b.done) return;
    // v0.5.0.3：轮数不够就根本不问 —— 既省一次请求，也不给「她自己判早了」的机会。
    if ((b.turns || 0) < a.minTurns) return;
    const want = [
      b.goal ? '这一拍要到的地方：' + b.goal : '',
      b.obs ? '卡在哪：' + b.obs : '',
      b.turn ? '到这一拍结束才该发生的事：' + b.turn : '',
    ].filter(Boolean).join('\n');
    if (!want) return;
    const out = await onceChat({
      purpose: 'director', charId: charId,   // R45 用量账本
      apiKey: P.apiKey, baseUrl: P.baseUrl, provider: P.provider, model: P.model,
      // 关掉思考（noThink）：判定只要一个 true/false，让它想反而想歪 —— 实测同一批
      // 样本开着思考 7~8 对 10（该判 true 的都判成 false 或撞 max_tokens 返回空），
      // 关掉之后 10/10。上限仍给足：万一某个端点不认 thinking 字段、被迫开着思考，
      // 1000 才不会被烧穿。
      maxTokens: 1000, noThink: true,
      messages: [
        { role: 'system', content: '你是一个剧情进度判定器。只输出一个 JSON 对象，不要任何别的话。' },
        { role: 'user', content:
          '【这一拍要求】\n' + want
          // v0.5.0.4：原来是 slice(-1500) —— 写长回复时前面发生的事判定器根本看不到，
          // 判 false 是假阴性，判 true 可能只凭结尾一句话。现在读全文（上限 12000 字只是防炸，
          // deepseek 的上下文远不止这个数）。
          + (userMsg ? '\n\n【他这一轮说的话】\n' + String(userMsg).slice(0, 2000) : '')
          + '\n\n【她这一轮演出来的】\n' + String(text).slice(0, 12000)
          + '\n\n问：这一拍是不是已经【真的演完】了？\n'
          + '· 「要到」那件事已经在正文里实际发生（不是被提到、不是打算做、不是她嘴上说会做）→ done = true\n'
          + '  真的发生了就够了：哪怕她只问了一句、态度很差、做得很粗糙、只有半句话，也算。\n'
          + '· 只有气氛和铺垫、还在僵持、只是表示"接下来要…" → done = false\n'
          + '· 「到这一拍结束才该发生的事」已经真的发生，也算 done = true\n'
          + '宁可判 false，别判 true —— 判早了会把她还没演完的戏跳过去。\n'
          + '另外两项：\n'
          + '· result：done=true 时用一句话写【实际发生了什么】（谁做了什么、结果是什么），60 字以内；done=false 时给空串。\n'
          + '· confidence：0~1 的小数。0.9 = 正文里那件事清清楚楚发生了；0.6 = 大致算发生了；0.4 = 只是提了一嘴。\n'
          + '只输出：{"done":false,"result":"","confidence":0.0}' },
      ],
    });
    const m = String(out || '').match(/\{[\s\S]*\}/);
    if (!m) return;
    const o = parseJsonSafe(m[0]);
    if (!o || o.done !== true) return;
    const conf = Number(o.confidence);
    if (!(conf >= 0.6)) return;   // 没把握就不动手（v0.5.0.3）
    // 判定这几百毫秒里用户可能已经改了卡 —— 重新读一次再写。
    // v0.5.0.4 追加：以前只检查「当前拍还没 done」，不检查「当前拍还是不是刚才判的那一拍」。
    // 判定请求飞在路上时他点了推进，回来的结论会被写到【下一拍】上，甚至把下一拍标成 done ——
    // 判错拍比漏判坏得多：错的那一拍会带着一个不属于它的 result 进提示词。
    const cur = await loadArcFor(charId);
    if (cur.currentBeat !== beatIdx) return;   // 拍已经换了，这条判定作废
    const cb = cur.beats[cur.currentBeat];
    if (!cb || cb.done) return;
    cb.done = true;
    cb.doneBy = 'auto';
    // 判定读的上下文最多，result 只有它写得出来 —— 丢掉就等于白判一次。
    if (o.result) cb.result = String(o.result).replace(/\s+/g, ' ').trim().slice(0, 240);
    await kv.set(arcKey(charId), normalizeArc(cur));
    // 这一拍实际发生了什么 → 记忆收件箱的候选（记忆 OS §8）。只进收件箱，不自动提交。
    await seedArcMemory(charId, cur, cur.currentBeat);
    if (charId === curCharId) {
      await refreshArcBar();
      showArcInline(charId, cur.currentBeat, cb.result);
    }
  } catch { /* 判定失败无所谓：不标记，下一轮再判 */ }
}

/**
 * 把「这一拍实际发生了什么」落成一条【待确认】记忆（记忆 OS §8）。
 *
 * 为什么只进收件箱：result 是判定器从正文里读出来的一句概括，不是用户说的原话。
 * 直接当事实记下来，一旦判歪（把"差点发生"读成"发生了"），她以后就会一直
 * 拿这句歪的当依据 —— 而用户根本不知道它是从哪冒出来的。收件箱等于当面问一句。
 *
 * 为什么不重不漏：同一句 result 只落一次（判过的拍被退回重演，可能又判一次）。
 * @param {string} charId
 * @param {any} a 剧情卡（normalizeArc 的结果，字段是动态的）
 * @param {number} i 第几拍
 */
async function seedArcMemory(charId, a, i) {
  try {
    const b = a && Array.isArray(a.beats) ? a.beats[i] : null;
    const result = b ? String(b.result || '').replace(/\s+/g, ' ').trim() : '';
    if (!charId || !result) return;
    const list = await mem.list(charId);
    if (list.some(m => m && m.sourceKind === 'arc' && String(m.text) === result)) return;
    // 挂在当前这条线的最后一条消息上：切到别的支后它自然不再注入（§5.2）。
    let src = '';
    try { const path = await curMsgsAll(charId); if (path.length) src = path[path.length - 1].id; } catch { src = ''; }
    await mem.add({
      id: uid(), charId, text: result,
      kind: 'event', key: '', subject: 'world',
      scope: src ? 'branch' : 'character', who: '',
      quote: result.slice(0, 80), sourceKind: 'arc',
      sourceMsgIds: src ? [src] : [], sourceSceneId: '',
      status: MEMORY_STATUS.DRAFT,      // ← 绝不自动提交
      legacy: false, needsSplit: false,
      ts: Date.now(), day: (clockState && typeof clockState.day === 'number') ? clockState.day : null,
    });
  } catch { /* 候选写不进去不该影响剧情推进 */ }
}

/** 这一轮演完了：当前拍 turns +1（v0.5.0.3 的节奏计量）。和自动判定开不开无关。 */
async function bumpArcTurns(charId) {
  try {
    if (!charId) return;
    const a = await loadArcFor(charId);
    if (!arcActive(a) || !a.beats.length) return;
    const b = a.beats[a.currentBeat];
    if (!b || b.done) return;
    b.turns = (b.turns || 0) + 1;
    await kv.set(arcKey(charId), normalizeArc(a));
  } catch { /* 记不上就算了，下一轮继续 */ }
}

/** 聊天底部那条「这一拍像演完了 · 推进 / 再演一轮」（v0.5.0.3）。 */
function showArcInline(charId, beat, result) {
  const box = $('arc-inline');
  if (!box) return;
  // v0.5.0.4 追加：撤销条挂着一个 12 秒的定时器。这条新内联条要是被它盖过去，
  // 旧定时器到点会把【新】这条一起藏掉 —— 用户看到的是「判定结果闪一下就没了」。
  clearTimeout(_arcInlineTimer);
  _arcInlineTimer = 0;
  _arcInline = { charId, beat };
  box.innerHTML = '<span class="ai-txt">' + esc(result ? tt('这一段像演完了：') + result : tt('这一段像演完了'))
    + '</span>'
    + '<button class="ai-btn" data-act="go">' + esc(tt('推进')) + '</button>'
    + '<button class="ai-btn ghost" data-act="no">' + esc(tt('再演一轮')) + '</button>';
  box.classList.remove('hidden');
}

/**
 * 推进之后那条变成「已推进 · 撤销」，12 秒后自己收起来（v0.5.0.4）。
 * 为什么只挂 12 秒：撤销是给「点错了」用的，不是给人回头改历史的。
 */
function showArcUndoBar(charId) {
  const box = $('arc-inline');
  if (!box) return;
  _arcInline = { charId, beat: -1, undo: true };
  box.innerHTML = '<span class="ai-txt">' + esc(tt('已经推到下一段了')) + '</span>'
    + '<button class="ai-btn ghost" data-act="undo">' + esc(tt('撤销')) + '</button>';
  box.classList.remove('hidden');
  clearTimeout(_arcInlineTimer);
  _arcInlineTimer = setTimeout(hideArcInline, 12000);
}

function hideArcInline() {
  const box = $('arc-inline');
  _arcInline = null;
  clearTimeout(_arcInlineTimer);
  if (!box) return;
  box.classList.add('hidden');
  box.innerHTML = '';
}

function refreshSearchHint() {
  const el = $('search-hint');
  if (!el) return;
  el.textContent = (!S.searchOn) ? '已关闭' : (searchKeyFor() ? '已启用' : '缺 key');
}

/** 搜索后端的界面联动：下拉换了，输入框提示和说明文字跟着换 */
function renderSearchVendor() {
  const sel = $('s-search-vendor');
  if (!sel) return;
  const prov = SEARCH_BACKENDS[S.searchProvider] ? S.searchProvider : 'tavily';
  sel.value = prov;
  const b = SEARCH_BACKENDS[prov];
  const keyBox = $('s-search-key');
  if (keyBox) keyBox.placeholder = tt(b.hint) + tt('（不填就用不了 /搜）');
  const how = $('s-search-how');
  if (how) {
    const reuseOk = b.reuse && S.provider === 'zhipu' && S.apiKey;
    how.innerHTML = '搜索用的是 <b>' + esc(b.label) + '</b>：<br>'
      + b.where + ' → ' + b.how + '<br>'
      + (reuseOk ? '<b>你聊天用的就是智谱，这一栏可以留空</b> —— 直接复用上面那个 key。<br>' : '')
      + 'key 只存在你这台手机里，不会上传到任何地方。<br>'
      // 说清楚哪条是实测过的：别让用户以为四条都跟 Tavily 一样验过
      + (prov === 'tavily' ? '' : '（Tavily 那条是本机实测跑通的；其余几家是按各自官方文档接的，第一次用建议先点下面「测试一下能不能搜」。）');
  }
}

/** 「3 分钟前」这种 */
function fmtAgo(ts) {
  if (!ts || !Number.isFinite(Number(ts))) return '';
  const d = Date.now() - Number(ts);
  if (d < 60000) return '刚刚';
  const m = Math.floor(d / 60000);
  if (m < 60) return m + ' 分钟前';
  const hh = Math.floor(m / 60);
  if (hh < 24) return hh + ' 小时前';
  return Math.floor(hh / 24) + ' 天前';
}

/** 目录枚举值 → 人话。这几个值来自 Capacitor Filesystem 的 Directory 枚举 */
function backupDirLabel(d) {
  const map = { DOCUMENTS: '文档（能活过卸载）', EXTERNAL: '应用外部目录（卸载会没）', DATA: '应用私有目录（卸载会没）' };
  return map[d] || (d || '（不知道）');
}

/**
 * 目录枚举值 → 手机上的真实路径（v0.4.3.2）。
 *
 * ⚠️ 这几个值是 Capacitor Filesystem 在 Android 上的固定映射，不是猜的：
 *    · DOCUMENTS = Environment.getExternalStoragePublicDirectory(DIRECTORY_DOCUMENTS)
 *    · EXTERNAL  = Context.getExternalFilesDir(null)
 *    · DATA      = Context.getFilesDir()
 *    换包名时这里要跟着改 —— 包名以 android/app/build.gradle 的 applicationId 为准
 *    （现在是 com.aicompanion.app）。运行时拿不到包名，所以只能写死。
 *
 * 为什么把路径显示出来（用户 2026-10-17 提的）：他要知道"备份到底在手机的哪儿"，
 * 好自己去文件管理器里找、复制走。只说"文档目录"等于没说。
 */
const BACKUP_PKG = 'com.aicompanion.app';
function backupDirPath(d) {
  const base = {
    DOCUMENTS: '/storage/emulated/0/Documents',
    EXTERNAL: '/storage/emulated/0/Android/data/' + BACKUP_PKG + '/files',
    DATA: '/data/user/0/' + BACKUP_PKG + '/files',
  }[d];
  return base ? base + '/梦弦居备份/' : '';
}

/** 自动备份频率（天）。0 / 负数 = 关掉；非数字按默认 1 天算 */
function backupEveryDays() {
  // ⚠️ Number(null) === 0、Number('') === 0 —— 直接套会把这些「没这个值」读成「关闭」。
  //    老备份或手改过的设置里出现 null 时，自动备份会静默停掉，而用户根本不知道自己关了它。
  //    真正表示关闭的只有数字 0 本身。
  // 标成 any：DEFAULTS 里它是 number，但老备份/手改过的设置里可能是 null 或字符串，
  // 声明的类型会骗人 —— 这里要按运行时的实际值判（tsc 不收窄成 never 才干净）。
  const raw = /** @type {any} */ (S.backupEveryDays);
  if (raw === null || raw === undefined) return 1;
  if (typeof raw === 'string' && raw.trim() === '') return 1;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 1;
  return Math.floor(n);
}

/** 频率 → 人话（面板和 toast 共用） */
function backupEveryLabel(n) {
  if (!n) return '已关闭';
  if (n === 1) return '每天';
  if (n === 7) return '每周';
  return '每 ' + n + ' 天';
}

/**
 * 聊天页的备份提醒（0.5.3.5，方向文档 P0-4 ①②）。
 *
 * 为什么放在聊天页：备份面板在「我的设置 → 数据」里，那是个【要去才看】的地方，
 * 而「三天没备份了」正是那种看的时候才发现、等要用时已经晚了的账。
 * 只在两种情形下说一句，其余时候一个字都不出现：
 *   ① 自动备份开着，但超过 24 小时没写成（含写失败）
 *   ② 从没成功写过，而库里确实有聊天记录
 * 空库不提示 —— 没东西可丢的时候说「去备份」只会变成噪音。
 */
async function refreshBackupNudge() {
  const b = $('backup-banner'), txt = $('backup-banner-txt');
  if (!b || !txt) return;
  let h = null, audit = null;
  try { h = await kv.get('backupHealth', null); } catch { h = null; }
  try { audit = await kv.get('dataAudit', null); } catch { audit = null; }
  h = (h && typeof h === 'object') ? h : {};
  // ⚠️ 门槛不能是 "> 0"：刚装上的库里只有一条开场白，那时候提示「去备份」
  //    只是噪音 —— 备份要护的是聊出来的东西，不是一句问候语。
  const msgs = Number(audit && audit.msgs) || 0;
  const worth = msgs >= 10;
  const at = Number(h.write && h.write.at) || 0;
  const wrote = !!(h.write && h.write.ran);
  const DAY = 24 * 3600 * 1000;
  let show = false;
  if (worth) {
    if (wrote && Date.now() - at > DAY) {
      txt.textContent = '上一次备份已经是一天多以前了 —— 补一份，才不会一次丢太多';
      show = true;
    } else if (!wrote && backupEveryDays()) {
      txt.textContent = '这台手机还没成功备份过 —— 现在导出一次，换机和重装都靠它';
      show = true;
    }
  }
  b.classList.toggle('hidden', !show);
}

/** 备份里那份文件坏了没 —— 三种说法要分清楚，别一律说"坏了" */
function verifyReasonText(reason) {
  const map = {
    'none': '还没找到任何自动备份',
    'no-filesystem': '这个平台没有文件系统接口',
    'read-failed': '文件读不出来（权限被回收 / 文件被删）',
    'corrupt': '文件内容坏了（JSON 解析不过）',
    'empty': '文件是空的或不是备份',
  };
  return map[reason] || ('读不出来（' + reason + '）');
}

/**
 * 备份健康面板（v0.4.0）。
 *
 * 为什么要有它：自动备份、读回自检、目录降级提醒这三件事 v0.3.1 都做了，
 * 但每一样都只在【启动那一下】弹一次 toast。用户手滑关掉就再也没有第二次机会看到，
 * 而"我的备份靠不靠得住"是那种平时不看、出事才想起来看的状态。
 * 所以这里把状态【常驻】下来，位置不对时那句「卸载会一起没」也直接写死在面板里。
 */
async function renderBackupHealth() {
  const box = $('backup-health');
  if (!box) return;
  let h = null;
  try { h = await kv.get('backupHealth', null); } catch { h = null; }
  h = (h && typeof h === 'object') ? h : {};
  const last = h.last || h.prev || null;
  const dir = (last && last.dir) || (h.write && h.write.dir) || '';
  const rows = [];

  // ① 上次自动备份
  if (h.write && h.write.ran) {
    rows.push(['上次自动备份', (last && last.name ? last.name : h.write.name)
      + '　' + fmtAgo(h.write.at)]);
  } else if (h.write && !h.write.ran) {
    rows.push(['上次自动备份', '⚠️ 没做成：' + (h.write.reason || '未知')
      + (h.write.error ? '（' + h.write.error + '）' : '') + '　' + fmtAgo(h.write.at)]);
  } else {
    rows.push(['上次自动备份', '这台机器上还没跑过']);
  }

  // ② 位置（v0.4.3.2：连手机上的真实路径一起给出来）
  rows.push(['存放位置', dir ? backupDirLabel(dir) : '（还不知道）']);
  if (dir) {
    const p = backupDirPath(dir);
    if (p) {
      // 除了「文档」那两个目录用户都翻不到：DATA 是应用私有（要 root），
      // EXTERNAL 是 Android/data/<包名>（Android 11+ 起文件管理器不让进）。
      // 写得出路径却进不去，比不写更糟 —— 所以两个都要说一句。
      rows.push(['手机上的路径', p + (dir === 'DOCUMENTS' ? '' : '（文件管理器看不到）')]);
    }
    rows.push(['保留份数', (Number(last && last.count) || 0) + ' / ' + BACKUP_KEEP]);
  }
  // ③ 频率（v0.4.3.2）：说清楚现在是什么节奏 —— 关掉的时候更要写明白，
  //    否则用户只会看到"上次自动备份：3 天前"，以为它坏了。
  const every = backupEveryDays();
  rows.push(['备份频率', backupEveryLabel(every)
    + (every ? '' : '（不再自动写新备份，但旧的那份仍会自检）')]);

  // ④ 最近一次自检
  const chk = h.last || null;   // 只认"刚写完那次"的读回结果
  const chkPrev = h.prev || null;
  if (chk && chk.ok) {
    rows.push(['最近一次自检', '✅ 读得回来　' + (chk.bytes || 0) + ' 字节 · 角色 '
      + (chk.characters || 0) + ' · 消息 ' + (chk.messages || 0) + '　' + fmtAgo(chk.at)]);
  } else if (chk && !chk.ok) {
    rows.push(['最近一次自检', '❌ ' + verifyReasonText(chk.reason) + '　' + fmtAgo(chk.at)]);
  } else if (chkPrev && chkPrev.ok) {
    rows.push(['最近一次自检', '✅ 读得回来　（还没写过新的）' + (chkPrev.bytes || 0) + ' 字节　' + fmtAgo(chkPrev.at)]);
  } else if (chkPrev && !chkPrev.ok && chkPrev.reason !== 'none') {
    rows.push(['最近一次自检', '❌ ' + verifyReasonText(chkPrev.reason) + '　' + fmtAgo(chkPrev.at)]);
  } else {
    rows.push(['最近一次自检', '从没跑过']);
  }

  // ④ 主数据对账（v0.4.0）
  let audit = null;
  try { audit = await kv.get('dataAudit', null); } catch { audit = null; }
  if (audit && typeof audit === 'object') {
    rows.push(['主数据对账', audit.ok
      ? (tt('✅ 对得上') + '　' + tt('角色') + ' ' + (audit.chars || 0) + ' · ' + tt('记录') + ' ' + (audit.msgs || 0))
      : ('❌ 记账里有 ' + Math.max(audit.sendCount || 0, audit.seqSum || 0)
         + ' 条往来，但聊天记录表是空的 —— 像是被系统回收过')]);
  }

  let html = rows.map(([k, v]) =>
    '<div class="bh-row"><span class="bh-k">' + esc(k) + '</span><span class="bh-v">' + esc(v) + '</span></div>').join('');
  // ⚠️ 位置不在「文档」时，这句【常驻】写在面板里，不再只靠一次性 toast。
  //    退到应用目录 = 卸载或「清除数据」时连备份一起没，正是备份要防的那两件事。
  if (dir && dir !== 'DOCUMENTS') {
    html += '<div class="bh-warn">⚠️ 备份写在<b>应用目录</b>里 —— '
      + '卸载 App 或在系统设置里「清除数据」时，系统会把它和主数据<b>一起删掉</b>，'
      + '正是备份要防的那两件事。<br>去「导出全部数据」手动存一份到别处（相册 / 网盘 / 电脑）。</div>';
  }
  box.innerHTML = html;

  // 自检失败也要常驻说一句怎么办 —— toast 会消失，这句不会
  const bad = (chk && !chk.ok && chk.reason !== 'none') || (!chk && chkPrev && !chkPrev.ok && chkPrev.reason !== 'none');
  if (bad) {
    box.insertAdjacentHTML('beforeend',
      '<div class="bh-warn">⚠️ 最近那份自动备份读不回来，<b>别指望它</b>：'
      + '去下面点「导出全部数据」手动存一份。</div>');
  }
}

/**
 * 恢复演练（v0.4.0）—— 只读，一个字节都不写。
 *
 * 为什么值得单独做个按钮：备份这东西的可用性，用户【平时不会验】，
 * 出事时才发现是坏的已经晚了。所以给他一个"现在就试一下"的机会：
 * 找到最近一份自动备份 → 真的读出来 → 走一遍导入用的那套统计 → 和本机比一比。
 *
 * ⚠️ 全程只调 readLatestBackup + surveyBackup + dbAdmin.counts，不碰任何写接口。
 */
async function backupDrill() {
  const out = $('backup-drill-out');
  if (!out) return;
  const FS = capPlugin('Filesystem');
  if (!FS) {
    out.innerHTML = '<div class="bh-warn">这个平台没有文件系统接口，演练跑不了（网页版就是这样）。</div>';
    return;
  }
  out.innerHTML = '<div class="bh-row"><span class="bh-v">正在读最近那份备份……</span></div>';
  let r;
  try { r = await readLatestBackup({ FS, directories: BACKUP_DIRS }); }
  catch (e) { out.innerHTML = '<div class="bh-warn">读的时候出错了：' + esc((e && e.message) || e) + '</div>'; return; }
  if (!r.ok) {
    out.innerHTML = '<div class="bh-warn">❌ ' + esc(verifyReasonText(r.reason))
      + (r.name ? '（' + esc(r.name) + '）' : '') + '</div>';
    return;
  }
  const s = surveyBackup(r.data);
  let local = { characters: 0, messages: 0, memories: 0 };
  try { local = await dbAdmin.counts(); } catch { /* 数不出来也照样把备份那边报出来 */ }
  const when = r.data.exportedAt ? new Date(r.data.exportedAt) : null;
  const whenTxt = when && !isNaN(when.getTime())
    ? (when.getFullYear() + '-' + String(when.getMonth() + 1).padStart(2, '0') + '-' + String(when.getDate()).padStart(2, '0')
       + ' ' + String(when.getHours()).padStart(2, '0') + ':' + String(when.getMinutes()).padStart(2, '0'))
    : '（没写导出时间）';
  const row = (k, a, b) => '<div class="bh-row"><span class="bh-k">' + esc(k) + '</span><span class="bh-v">备份 '
    + a + '　·　本机 ' + b + '</span></div>';
  out.innerHTML = '<div class="bh-ok">✅ 这份备份读得回来，内容也对得上：</div>'
    + '<div class="bh-row"><span class="bh-k">文件</span><span class="bh-v">' + esc(r.name)
      + '　' + (r.bytes || 0) + ' 字节　导出于 ' + esc(whenTxt) + '</span></div>'
    + row('角色', s.chars, local.characters)
    + row('聊天记录', s.msgs, local.messages)
    + row('长期记忆', s.mems, local.memories)
    + row('世界书条目', s.wbEntries, (local.wbGroups || 0) + (local.wbSolo || 0) + ' 组/份')
    + '<div class="bh-note">这一步<b>只读</b>，没有改任何数据 —— 你现在的角色和聊天记录一个都没动。</div>';
}

/** 把一批酒馆正则收进来。返回真正收下的条数 */
async function addStRegex(rawList, source) {
  const added = parseStRegexList(rawList, source);
  if (!added.length) return { added: 0, off: 0 };
  stRegexScripts = stRegexScripts.concat(added);
  await saveStRegex();
  return { added: added.length, off: added.filter(s => s.enabled !== true).length };
}

/**
 * 用量面板（R45）。
 * 口径：只统计经过本机的模型调用；一行 = 一次调用（400/422 的降级重发算同一次）。
 * 「没拿到金额」的单独数出来 —— 有的端点把 usage 放在 [DONE] 之后、有的压根不请求
 * （spec.usage === false）。不显示这个数，用户会拿次数和 tokens 对不上当 bug 报。
 */
async function renderUsagePanel() {
  const el = $('usage-body');
  const note = $('usage-note');
  if (!el) return;
  let rows = [];
  try { rows = await readUsage(7); } catch (e) { rows = []; }
  const agg = aggregateUsage(rows);
  const days = [];
  for (const r of rows) { const d = usageDayKey(r.t); if (!days.includes(d)) days.push(d); }
  days.sort();
  const parts = [];

  // ⑥ 存量补算：正文那段能从消息 usage 补回来，但和以后的数不同源，所以不进总数。
  //   0.5.9.26 起它并进下面的「说明」折叠里，不再单独占一段。
  let histTokens = 0;
  try {
    const all = await msgs.list(curCharId, 0, true);
    for (const m of all) {
      if (!m || !m.usage) continue;
      histTokens += Number(m.usage.total_tokens
        || (Number(m.usage.prompt_tokens) || 0) + (Number(m.usage.completion_tokens) || 0)) || 0;
    }
  } catch (e) { histTokens = 0; }

  // ① 记账起点：第一次打开是空的，别让人以为坏了
  if (note) {
    note.textContent = days.length
      // 0.5.9.26 / R48 项 E：并成一行。原来那句「只算这台设备，不同步、不进备份」
      // 和下面 index.html 里常驻的「只统计经过本机的模型调用。不同步、不进备份。」是同一句话，
      // 一上一下说了两遍 —— 这里删掉，不丢信息。
      ? '最近 7 天 · ' + agg.total.n + ' 次调用 · 明细留 30 天（面板只显示 7 天）'
      : '还没有记账数据。从下一次模型调用开始记；换机、清数据都会从零。';
    // 精简模式（T3）：两处门只读 S.liteMode —— 面板要能对上「按用途里为什么不再涨」。
    // ⚠️ 措辞不许写「不会出现」：readUsage(7) 是 7 天聚合，打开之前记下的行还在窗口里。
    if (S.liteMode === true) {
      note.textContent += '（精简模式开着：从打开这一刻起，状态卡和节奏判定不再新增记录 —— 之前记下的还在 7 天窗口里）';
    }
  }

  // ② 这家服务商不报用量：这是确定性的，不算异常（R45 §十一 Q5）
  let specUsage = true;
  try { specUsage = (providerSpec(S.provider) || {}).usage !== false; } catch (e) { specUsage = true; }
  if (!specUsage) {
    parts.push('<p class="hint-text">这家服务商不报用量：流式请求不会带上用量字段，所以「tokens」和「缓存命中」这两列在这里没有意义，只用「次数」。</p>');
  }

  if (agg.total.n) {
    // ③ 按角色：一行一个角色，次数 / tokens / 缓存命中率 三列。
    // 0.5.9.25 / R47 项 2：不再用 .field —— 那是表单的行（竖排两行 + 16px 间距）。
    const chars2 = [];
    for (const kvp of agg.byChar) chars2.push(kvp);
    chars2.sort((a, b) => b[1].n - a[1].n);
    if (chars2.length) parts.push('<div class="usage-sec">按角色</div>');
    for (const kvp of chars2) {
      const cid = kvp[0], v = kvp[1];
      // '#test' 是测试连接（不归任何角色），别显示成「未知角色」
      let name = cid === '#test' ? '测试连接' : '未知角色';
      if (cid && cid !== '#test') {
        try {
          const ch = await chars.get(cid);
          name = ch ? (ch.name || '（无名）') : '已删除的角色';
        } catch (e) { name = '（读不到）'; }
      }
      const cache = v.i > 0 ? Math.round(v.h / v.i * 100) : 0;
      parts.push('<div class="usage-row"><span class="u-name">' + esc(name) + '</span><b>'
        + v.n + ' 次 · ' + (v.i + v.o) + ' tokens'
        + (v.h ? ' · 缓存命中 ' + cache + '%' : '')
        + '</b></div>');
    }

    // 按用途（0.5.9.24 / T3-5b）：原来只报次数 —— 而次数相同的两路可能差 30 倍的钱
    // （正文 6144 上限 vs 节奏判定 24）。改成每类给出 token，并按 token 从大到小排：
    // 用户问「钱花在哪」时，这一栏要能直接回答，而不是让他自己换算。
    // ⚠️ 排序按 i+o，不按 n。次数一样多的时候，顺序必须由钱决定。
    const ks = [];
    for (const kvp of agg.byKind) ks.push(kvp);
    ks.sort((a, b) => ((b[1].i + b[1].o) - (a[1].i + a[1].o)) || (b[1].n - a[1].n));
    const kindNames = { main: '正文', proactive: '主动消息', inner: '内心', director: '判断', pose: '状态卡', vision: '识图', clock: '时间推进', reflect: '反思', mem: '记忆', outline: '大纲', scene: '小说层', test: '测试连接', unknown: '未标注' };
    const rowOf = (kvp) => {
      const v = kvp[1];
      const cache = v.i > 0 && v.h > 0 ? Math.round(v.h / v.i * 100) : -1;
      return '<div class="usage-row"><span class="u-name">' + esc(kindNames[kvp[0]] || kvp[0]) + '</span><b>'
        + v.n + ' 次 · ' + (v.i + v.o) + ' tokens'
        + (cache >= 0 ? ' · 缓存命中 ' + cache + '%' : '')
        + '</b></div>';
    };
    if (ks.length) parts.push('<div class="usage-sec">按用途</div>');
    // 前 5 名常显，其余收成一行（0.5.9.25 / R47 项 2）：
    // 顺序仍是 i+o 降序 —— 折叠只改显示，不改排序口径。
    const USAGE_HEAD = 5;
    for (const kvp of ks.slice(0, USAGE_HEAD)) parts.push(rowOf(kvp));
    if (ks.length > USAGE_HEAD) {
      const rest = ks.slice(USAGE_HEAD);
      const rn = rest.reduce((a, kvp) => a + kvp[1].n, 0);
      const rt = rest.reduce((a, kvp) => a + kvp[1].i + kvp[1].o, 0);
      parts.push('<div class="usage-row usage-more" id="usage-more"><span class="u-name">其余 ' + rest.length
        + ' 类 · ' + rn + ' 次 · 合计 ' + rt + ' tokens</span><b id="usage-more-c">⌄</b></div>');
      parts.push('<div class="usage-rest" id="usage-rest" hidden>' + rest.map(rowOf).join('') + '</div>');
    }

    // ④ 说明默认收起（0.5.9.26 / R48 项 E）：用户报「用量这一块太长太大」。
    //    量过：8 行数据夹着 5 段说明，说明占三分之二。**数据一行都不砍，只收说明**。
    //    ⚠️ 但「其中 N 次没拿到用量」是账本准不准的唯一信号（K），不能一起折进去：
    //       默认留一行可见（那半句话），细节才在展开里。它常年为 0 会被当成没用的列。
    if (agg.total.missing) {
      parts.push('<div class="usage-warn">⚠️ 其中 ' + agg.total.missing + ' 次没拿到用量</div>');
    }
    const tips = [];
    if (agg.total.i > 0) {
      const h = Math.round(agg.total.h / agg.total.i * 100);
      tips.push(agg.total.h > 0
        ? '缓存命中 ' + h + '%（命中那部分按 1/50 计价）'
        : '缓存命中 0% —— 要么每一轮的前缀都真的变了，要么这家端点不报缓存字段（这家不报的话，这一行永远 0%，别当 bug）');
    }
    // 上面那行常显的补上解释（K 的口径）——它只在展开里，别把健康信号埋了
    if (agg.total.missing) {
      tips.push('那 ' + agg.total.missing + ' 次没拿到用量：端点在 [DONE] 之后才给、或者流中途断了。次数是对的，金额偏小。');
    }
    const unk = agg.byKind.get(USAGE_UNKNOWN);
    if (unk && unk.n) {
      tips.push('有 ' + unk.n + ' 次调用没标用途 —— 说明代码里还有没接上的调用点，这是缺陷。');
    }
    if (histTokens) {
      tips.push('当前角色历史正文合计 ' + histTokens + ' tokens（从消息记录补算，不含上面的数；辅助调用补不回来）。');
    }
    if (tips.length) {
      parts.push('<div class="usage-row usage-tiprow" id="usage-tips"><span class="u-name">ⓘ 这些数怎么算的</span><b id="usage-tips-c">⌄</b></div>');
      parts.push('<div class="usage-rest" id="usage-tips-rest" hidden><p class="hint-text">' + tips.join('<br>') + '</p></div>');
    }
  } else {
    parts.push('<p class="hint-text">还没有记录。</p>');
  }

  el.innerHTML = parts.join('');

  // 折叠行：默认收起，点一下展开（0.5.9.25 / R47 项 2；0.5.9.26 起有两个折叠行）。
  // ⚠️ 每次进设置页都会重画 innerHTML，所以这些监听必须在这里重绑 ——
  //    绑一次就以为完事的话，第二次进来点它没反应。
  const bindFold = (rowId, boxId, arrowId) => {
    const row = $(rowId);
    if (!row) return;
    row.onclick = () => {
      const box = $(boxId), arrow = $(arrowId);
      if (!box) return;
      box.hidden = !box.hidden;
      if (arrow) arrow.textContent = box.hidden ? '⌄' : '⌃';
    };
  };
  bindFold('usage-more', 'usage-rest', 'usage-more-c');     // 其余的用途类别
  bindFold('usage-tips', 'usage-tips-rest', 'usage-tips-c'); // 这些数怎么算的
}

function bindSettings() {
  // 草稿是弹窗自己的事：每次进设置页都从"已保存的值"重画一遍，
  // 免得上一轮没走取消/确定就退出去时把旧草稿带进来。
  phaseDraft = null;
  renderMyAvatar();
  renderBackupHealth();   // 备份健康面板（v0.4.0）
  // 用量账本（R45）：每次进设置页重画一次，数字是读库算出来的
  renderUsagePanel().catch(() => { /* 记账面板出错不该挡住设置页 */ });
  const drillBtn = $('btn-backup-drill');
  if (drillBtn) drillBtn.onclick = () => { backupDrill().catch(() => {}); };
  renderStRegex();   // 酒馆正则面板（v0.4.0）：只渲染一次，自己的开关自己重绘
  renderClockRanges();
  refreshClockHint();
  // 称谓层（v0.5.2）：全局那些 —— 她默认怎么叫你、旁白怎么指你
  $('s-uname').value = S.userName || '';
  $('s-uaddr').value = S.userAddressDefault || '';
  renderSeg('s-upron', USER_PRONOUN_PRESETS, S.userPronoun || 'you', v => {
    $('s-upron').dataset.v = String(v);
    saveSettings({ userPronoun: String(v) });
    refreshNameHint();
  });
  $('s-upron').dataset.v = S.userPronoun || 'you';
  renderSeg('s-uid', USER_IDENTITY_PRESETS, S.userIdentity || 'lead', v => {
    $('s-uid').dataset.v = String(v);
    saveSettings({ userIdentity: String(v) });
    refreshNameHint();
  });
  $('s-uid').dataset.v = S.userIdentity || 'lead';
  $('s-uname').onchange = async e => {
    await saveSettings({ userName: e.target.value.trim() });
    refreshNameHint();
  };
  $('s-uaddr').onchange = async e => {
    await saveSettings({ userAddressDefault: e.target.value.trim() });
    refreshNameHint();
  };
  refreshNameHint();
  // 「我的设定 / 我的居住环境」（v0.5.5.2）：全局那一份回到设置页。
  //   默认值已经是空的了 —— 空就是没有「# 关于对方」那一段，不填也不会出错。
  //   用 onchange 不用 oninput：这是一段几百字的散文，边打边存会把库刷爆。
  {
    const mp = $('s-myprofile'), me = $('s-myenv');
    if (mp) {
      mp.value = String(S.myProfile || '');
      mp.onchange = async e => {
        await saveSettings({ myProfile: e.target.value.trim() });
        refreshMineHint();
        toast('我的设定已保存');
      };
    }
    if (me) {
      me.value = String(S.myEnv || '');
      me.onchange = async e => {
        await saveSettings({ myEnv: e.target.value.trim() });
        refreshMineHint();
        toast('居住环境已保存');
      };
    }
    // ⚠️ 折叠绑定不能放在这里：`fold` 是 const 箭头函数，定义在 20237 ——
    //    这个函数在它之前执行，放这里会 `fold is not defined`，
    //    而且一旦抛异常，后面所有设置项的绑定全部不执行（i18n / 备份频率那批会集体红）。
    //    折叠挂到 20334 那一组去。
    refreshMineHint();
    const btnMp = $('btn-s-myprofile-apply'), btnMe = $('btn-s-myenv-apply');
    // excludeId 传 null：设置页没有"当前角色"，全部角色都该出现在勾选列表里。
    if (btnMp) btnMp.onclick = () => openPickChars('myProfile', '我的设定', String(S.myProfile || ''), null);
    if (btnMe) btnMe.onclick = () => openPickChars('myEnv', '我的居住环境', String(S.myEnv || ''), null);
  }

  $('s-apikey').value = S.apiKey;
  $('s-baseurl').value = S.baseUrl;
  $('s-model').value = S.model;
  $('s-vmodel').value = S.visionModel;
  const ctxBox = $('s-ctx-budget');
  ctxBox.value = Number(S.contextBudget) || DEFAULTS.contextBudget;
  ctxBox.onchange = async e => {
    // 夹在 2000~200000：太小的值会让历史几乎全被丢掉（她当场失忆），
    // 太大的值没有意义（没有哪个模型的窗口开得到 200K 以上还便宜）。
    const v = Math.max(2000, Math.min(200000, Math.round(Number(e.target.value) || DEFAULTS.contextBudget)));
    e.target.value = v;
    await saveSettings({ contextBudget: v });
    renderCtxNote();
  };
  renderCtxNote();
  // 朗读开关（v1.21.56）
  const ttsBox = $('s-tts');
  if (ttsBox) {
    ttsBox.checked = !!S.ttsOn;
    ttsBox.onchange = async e => {
      await saveSettings({ ttsOn: e.target.checked });
      // 关掉时正在念的也要停 —— 否则开关关了声音还在响，看着像没生效
      if (!e.target.checked) stopSpeak();
      toast(e.target.checked ? '她说完会念出来' : '已关闭朗读');
    };
  }
  renderProviderUI();
  // 换服务商 = 地址和模型都要跟着换，所以直接把那一家的初值填上（用户马上能改）。
  // 「自定义」那家 baseUrl/model 是空的 —— 这种就【保留用户已经填的】，
  // 否则一切到自定义，刚打好的地址反而被清空了。
  $('s-provider').onchange = async (e) => {
    const id = e.target.value;
    const spec = providerSpec(id);
    const patch = { provider: id };
    if (spec.baseUrl) patch.baseUrl = spec.baseUrl;
    if (spec.model) patch.model = spec.model;
    if (spec.vision || spec.model) patch.visionModel = spec.vision || spec.model;
    await saveSettings(patch);
    $('s-baseurl').value = S.baseUrl;
    $('s-model').value = S.model;
    $('s-vmodel').value = S.visionModel;
    renderProviderUI();
    updateStatus();
    toast('已切到「' + spec.label + '」，地址和模型按它填好了，可以改', 3600);
  };
  // 归档（独立于记忆节奏：那边是「多久跑一次」，这边是「归档多少」）
  // 自动归档开关：不写进角色配置，是全局设置
  const autoBox = $('s-arch-auto');
  autoBox.checked = S.autoArchive !== false;
  autoBox.onchange = async e => {
    await saveSettings({ autoArchive: e.target.checked });
    toast(e.target.checked ? '已开启自动归档' : '已关闭自动归档');
  };
  $('s-arch-keep').value = S.archiveKeep ?? 30;
  $('s-arch-keep').onchange = async e => {
    const v = Math.max(0, Number(e.target.value) || 0);
    e.target.value = v;
    await saveSettings({ archiveKeep: v });
    await renderArchiveHint();
  };
  $('btn-archive-now').onclick = async () => {
    // ⚠️ 没角色就别往下走（v0.3.1 复查）：下面 doArchive 里的 msgs.list(null)
    // 会抛 DataError，而这里是裸 async onclick，异常没人接 —— 按钮看着像坏了。
    if (!curCharId) { toast('还没有选择角色'); return; }
    const keep = Math.max(0, Number(S.archiveKeep) || 0);
    const st = await archivePreview();
    if (st.total <= keep) { toast('没什么可归档的（当前 ' + st.total + ' 条）'); return; }
    const nm = esc(curChar?.name || '她');
    const ok = await confirmBox('归档旧对话',
      '<p>会把最早的 <b>' + (st.total - keep) + ' 条</b>收起来（原文保留，能展开回看），</p>'
      + '<p>并整理进「' + nm + '」的长期记忆。</p>'
      + '<p>· 会调用模型做总结，可能需要一点时间<br>· 归档后这些内容不再每轮发出去，能省 token</p>'
      + '<p>确定吗？</p>', '开始归档');
    if (!ok) return;
    await doArchive();
  };
  $('btn-archive-restore').onclick = async () => {
    // ⚠️ 同 btn-archive-now（v0.3.1 复查）：msgs.archived(null) 同样抛 DataError
    if (!curCharId) { toast('还没有选择角色'); return; }
    const rbtn = $('btn-archive-restore');
    if (rbtn.disabled) return;                 // 防重入：连点会并发跑两个事务
    const n = await msgs.archived(curCharId);
    if (!n.length) { toast('没有已归档的对话'); return; }
    const total = (await msgs.list(curCharId)).length;
    const ok = await confirmBox('取消归档',
      '<p>把 <b>' + n.length + ' 条</b>已归档的对话恢复回正常聊天。</p>'
      + '<p>恢复后聊天页会有 <b>' + (total + n.length) + ' 条</b>消息，可能会卡一下。</p>'
      + '<p>不过发送时仍然只带最近几十条（受「上下文轮数」限制），<b>不会把全部内容发给模型</b>。</p>'
      + '<p>要是只想翻看老对话，<b>不用取消归档</b> —— 在归档区点开就能看，原文一直都在。</p>', '恢复');
    if (!ok) return;
    rbtn.disabled = true;
    try {
      const cnt = await msgs.unarchive(curCharId);
      await renderMessagesIfIdle();   // 同上：数据变了，但不值得为它打断正在生成的那轮
      await renderArchiveHint();
      toast('已恢复 ' + cnt + ' 条');
    } catch (err) {
      toast('恢复失败：' + ((err && err.message) || err), 4200);
    } finally {
      rbtn.disabled = false;
    }
  };

  $('btn-mem-tidy').onclick = async () => {
    const btn = $('btn-mem-tidy');
    if (btn.disabled || !curCharId) return;
    const myId = curCharId;
    const before = await mem.list(myId);
    if (before.length < 3) { toast('记忆太少，没什么可整理的'); return; }
    btn.disabled = true;
    const old = btn.textContent;
    btn.textContent = '整理中…';
    try {
      // 【优化 C】整理前先备份一份。整理是"全删重写"，模型这次发挥不好就没得救，
      // 所以留一份上一次的样子，出问题能一键撤回。
      // 只留最近一份（够用且省地方）；备份是纯代码，不花 token。
      await kv.set('memTidyBackup:' + myId, {
        at: Date.now(),
        // ⚠️ 必须把 id 一起存下来（2026-09-27 修）。
        // 以前只存 text，撤销时靠"文本完全相等"来认哪些该留 ——
        // 但整理本来就会改措辞（合句、压缩），改完之后旧文本对不上，
        // 于是【备份的写回来 + 当前的没删干净】= 记忆里出现重复条目。
        // id 是稳定的，用它比对，不依赖文本有没有被改过。
        // v0.5.8：同自动路径，整条快照。这条原来漏得更狠 ——
        // who 和 key 都没存，撤销后群记忆的视角和槽位一起丢。
        items: before.map(snapshotMemory),
      });
      _lastDedupeStat = null;
      _lastMemError = null;   // 清掉上一次的残留，否则这次成功也会报出上次的错
      const n = await withMemLock(() => dedupeFor(myId));
      if (n && n.ok === false) { toast('记忆任务正在跑，稍等一下再试'); return; }
      // ⚠️ 只在【真的整理过】时才补写水位（v1.21.28 修，复审 新6_）。
      //
      // 起因：上一版是无条件补写。而 dedupeFor 在 tooFew 时会 return 0，
      // 按钮【无法区分「整理成功」与「抽风放弃」】——
      // 于是模型抽风时水位被写成"当前条数"，grew 归零，
      // 与新2 修复前描述的旧循环完全一致：反复触发、反复被拦、队列无人消费。
      // 也就是说：新2 在【自动路径】修对了，在这里被抵消。
      //
      // 现在用"整理前后条数有没有变"来判断（更稳的判据，不看返回值语义）。
      const afterN = (await mem.list(myId)).length;
      if (afterN !== before.length) {
        try { await kv.set('memDedupeAt:' + myId, afterN); } catch { /* 水位写不进去不影响整理结果 */ }
      }
      // D（2026-09-28 新增）：把记忆子任务的失败说出来。
      //
      // 以前 _lastMemError 只写进内存变量、从不显示 —— 自动链路里
      // step() 会把异常吞掉只留 console，用户在手机上根本看不到控制台。
      // 表现就是「我明明整理过了，她还记得」/「整理好像没生效」，
      // 而真实原因是某一步抛错了（网络、JSON 解析、记忆写满……）。
      if (_lastMemError && Date.now() - _lastMemError.at < 60000) {
        toast('注意：上一轮' + _lastMemError.step + '失败了（' + _lastMemError.msg + '），'
              + '这次的结果可能不完整。', 6000);
        _lastMemError = null;
      }
      const after = await mem.list(myId);
      await renderMem();
      await refreshMemOverflow();
      // 【优化 A】报告：条数 + 字数。
      // 光看条数判断不了"压成大意"有没有生效，字数下降才是真证据。
      const st = _lastDedupeStat;
      const n0 = before.length, n1 = after.length;
      const c0 = before.reduce((s, m) => s + String(m.text || '').length, 0);
      const c1 = after.reduce((s, m) => s + String(m.text || '').length, 0);
      const short = (v) => (v > 0 ? '-' + v : '没变');
      // 三种结局分开报，别再共用一句"没找到可合并的" —— 那句话把
      // "模型没返回"、"模型原样吐回"、"被上限裁掉"混成了一种，用户没法判断该不该再点。
      if (n0 === n1 && c1 >= c0) {
        // ⚠️ 先判【被 tooFew 拦下】（v1.21.28 修，复审 新9_）。
        //
        // 起因：_lastDedupeStat.aborted 早就设好了，但这里只读 rawLen、从不读 aborted，
        // 于是「模型抽风」被当成「没有需要合并的」，还主动劝用户「不用再点了」——
        // 而真实情况是「再点一次可能就好了」。
        // ⚠️ 讽刺的是下面那段注释自己就写着这个目标：
        //    「把 没事可做 和 功能坏了 明确分开，别让他白点」—— 实现恰恰把两者混成了一种。
        const aborted = st ? st.aborted : null;
        if (aborted === 'tooFew') {
          const rawT = st ? st.rawLen : null;
          toast('整理没做成：模型这次只合出很少几条（' + (rawT === null ? '?' : rawT)
                + ' 条），判定为抽风，已保留原样没动。可以再点一次；'
                + '连续几次都这样，多半是模型或网络的问题。', 6000);
        } else if (aborted === 'tooManyDraft') {
          // ⚠️ v0.5.5.5：这一支不加的话会落到下面的 else，报「这次没有需要合并的」——
          //    而真实原因是"整理后的句子主人对不上，怕把记忆清空所以整批放弃了"。
          //    那是最坏的一种误导：用户以为没事，其实库里一条都没变。
          toast('整理没做成：整理后的条目里有太多条对不上原来的，'
                + '怕把她的记忆改坏，这次整批放弃、原样没动。'
                + '可以再点一次；连续几次都这样，先把这条反馈出来。', 6000);
        } else {
        const raw = st ? st.rawLen : null;
        if (raw === 0) {
          toast('整理没生效：模型这次没返回可用的内容（不是"没有可合并的"）。'
                + '可以直接再点一次；连续两次这样，多半是模型或网络的问题。', 6000);
        } else if (raw !== null && raw > n1) {
          toast('整理完成，但结果被条数上限裁掉了（模型给了 ' + raw + ' 条，留下 ' + n1 + ' 条）。'
                + '可以去设置里调大「记忆条数上限」，或者再点一次整理。', 6000);
        } else {
          // ⚠️ 这句以前写的是「再点一次通常会好一些」—— 那是错的建议。
          // 模型原样返回，说明它认为这些条目本来就不重复，
          // 再点一百次结果也一样，而每点一次都真花一次 API 的钱。
          // 现在把"没事可做"和"功能坏了"明确分开，别让他白点。
          toast('整理完成：这次没有需要合并的。'
                + '现在这 ' + n1 + ' 条说的都是不同的事，模型觉得没必要动 —— '
                + '这是正常结果，不用再点了。', 6000);
        }
        }
      } else {
        toast('整理完成：' + n0 + ' → ' + n1 + ' 条（' + short(n0 - n1) + '）'
              + '，字数 ' + c0 + ' → ' + c1 + '（' + short(c0 - c1) + '）', 4200);
      }
    } catch (err) {
      toast('整理失败：' + ((err && err.message) || err), 4200);
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  };

  // 【优化 C】撤销上次整理：把备份写回去。
  // 只在有备份时可用；整理完条数/字数没变化的话也允许撤（等于回到备份的原样）。
  // v0.5.6 记忆写入记录：摊开 + 导出。
  // 为什么两个按钮而不是一个：看和导出是两件事，塞进一个弹窗里要么多一层菜单，
  // 要么"点一下就下载"（用户还没看清东西就先落了个文件）。
  $('btn-mem-audit').onclick = async () => {
    const cid = curCharId;
    if (!cid) { toast('先选一个角色'); return; }
    const c = allChars.find(x => x.id === cid);
    const txt = auditToText(cid, await auditList(cid), (c && c.name) || '');
    const box = $('modal');
    // ⚠️ 标题里带上角色名（v0.5.6 复查）：设置页不显示"当前是哪个角色"，
    //    而这三个按钮都按 curCharId 取数据 —— 不带名字的话，用户点开很可能
    //    看到的是上次聊的那个角色的记录，还以为是自己想找的那个。
    $('modal-title').textContent = tt('记忆写入记录') + (c && c.name ? ' · ' + c.name : '');
    $('modal-text').innerHTML = '<pre class="mem-audit-pre">' + esc(txt) + '</pre>';
    $('modal-ok').textContent = tt('知道了');
    $('modal-cancel').classList.add('hidden');
    box.classList.remove('hidden');
    $('modal-ok').onclick = () => {
      box.classList.add('hidden');
      $('modal-cancel').classList.remove('hidden');
      $('modal-ok').onclick = null;
    };
  };
  // 清空记录：和「清空聊天时跟着清」配套 —— 那个是自动的，这个是用户自己想起来要清。
  // 不提供「关闭审计」的开关：开关等于大部分人不会打开，等于回到没记录。
  $('btn-mem-audit-clear').onclick = async () => {
    const cid = curCharId;
    if (!cid) { toast('先选一个角色'); return; }
    const ok = await confirmBox('清空记忆写入记录',
      '只清这份记录。长期记忆一条都不动，备份也不动。', '清空');
    if (!ok) return;
    await auditClear(cid);
    toast('记录已清空');
  };
  $('btn-mem-audit-export').onclick = async () => {
    const cid = curCharId;
    if (!cid) { toast('先选一个角色'); return; }
    const c = allChars.find(x => x.id === cid);
    const txt = auditToText(cid, await auditList(cid), (c && c.name) || '');
    const name = '记忆写入记录-' + new Date().toISOString().slice(0, 10) + '.txt';
    // 安卓上 <a download> 等于静默存进下载目录（看不见、也找不着），
    // 所以先走原生分享；电脑上再落回浏览器下载。和 exportData 一个口径。
    const FS2 = capPlugin('Filesystem');
    const SH2 = capPlugin('Share');
    if (isNative() && FS2 && SH2) {
      try {
        const res = await FS2.writeFile({ path: name, data: txt, directory: 'CACHE', encoding: 'utf8' });
        await SH2.share({ url: res.uri, dialogTitle: '保存到哪，或发给谁' });
        return;
      } catch (err) {
        toast('这台设备不支持原生导出，改用浏览器方式', 4000);
      }
    }
    try {
      const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
      toast('已导出');
    } catch (e) { toast('导出失败：' + ((e && e.message) || e)); }
  };

  $('btn-mem-undo').onclick = async () => {
    const btn = $('btn-mem-undo');
    if (btn.disabled || !curCharId) return;
    const bk = await kv.get('memTidyBackup:' + curCharId, null);
    if (!bk || !Array.isArray(bk.items) || !bk.items.length) {
      toast('还没有可撤销的整理'); return;
    }
    const cur = await mem.list(curCharId);
    const ok = await confirmBox('撤销上次整理',
      '<p>把「' + esc(curChar?.name || '她') + '」的记忆<b>还原成整理之前的样子</b>？</p>'
      + '<p>会丢掉这次整理的结果，回到 <b>' + bk.items.length + ' 条</b>（'
      + new Date(bk.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
      + ' 的样子）。</p>'
      + '<p>当前是 ' + cur.length + ' 条。</p>', '撤销');
    if (!ok) return;
    btn.disabled = true;
    try {
      // ⚠️ 写回时【用备份里原来的 id】，不要重新生成（2026-09-27 修）。
      // 下面删"新增条目"靠 id 比对 —— 如果这里换了新 id，
      // 刚写回的这批自己也会被当成"新增的"删掉，等于撤销完一片空白。
      // （老备份没存 id，才退回 uid()。）
      for (const it of bk.items) {
        // ⚠️ v0.5.8：整条还原，不再手写字段清单。
        //
        // 原来逐个挑字段，挑漏了 scope / subject / pinned / heat / open / quote / sinceDay
        // —— 撤销之后分支专属的记忆变成全局（跨支泄漏）、钉住的掉钉、
        // 没兑现的承诺变已兑现。备份端现在存的是整条快照，这里照样整条还回去。
        //
        // status 也必须【照原样】还回去。原来只保留 superseded，其余一律变 active ——
        // 而删除是软删（deleted 还在库里）、草稿按设计不注入、过期的不该重新算数，
        // 于是「撤销上次整理」会把用户亲手删掉的、收件箱里没确认的、已经过期的一起复活。
        // 备份里确实有它们（快照取的是全量），所以这里必须原样带回去。
        const _st = Object.values(MEMORY_STATUS).includes(it.status) ? it.status : 'active';
        await mem.add({
          ...it,
          id: it.id || uid(),
          charId: curCharId,
          kind: it.kind || 'fact',
          who: String(it.who || ''),   // 群记忆的视角（v0.4.1.4）
          untilDay: typeof it.untilDay === 'number' ? it.untilDay : null,
          untilHour: typeof it.untilHour === 'number' ? it.untilHour : null,
          untilMinute: typeof it.untilMinute === 'number' ? it.untilMinute : 0,
          day: typeof it.day === 'number' ? it.day : null,
          sourceMsgIds: it.sourceMsgIds || [],
          status: _st,
          // 槽位与取代链（v0.5.1.1）：撤销一次整理要把它们一起还回去，
          // 否则旧说法会重新变成 active，记忆里同时出现两个互相矛盾的状态。
          key: it.key || '', supersededBy: it.supersededBy || null,
          supersededDay: typeof it.supersededDay === 'number' ? it.supersededDay : null,
          supersededAt: typeof it.supersededAt === 'number' ? it.supersededAt : 0,
          legacy: it.legacy === true,
          ts: Date.now(),
        });
      }
      // 删掉【备份之外新增的】—— 用 id 比对（2026-09-27 修）。
      //
      // 老写法是拿 text 做集合去比对，只要"文本完全相等"就保留。
      // 但整理本来就会改措辞（把两条合成一条、压成大意），
      // 改完的文本和备份里的对不上：
      //   · 备份的那批被重新写入（新 uid）
      //   · 当前那批因为文本对不上，被当成"新增的"删掉 —— 看起来没问题
      //   · 但如果模型只是微调（少一个字、多个标点），就会出现
      //     旧的没删、新的又写进来 → 记忆里同一件事两条。
      // 现在备份带了 id：备份里有的 id 原样保留，其余全删。
      // 兼容老备份（没存 id 的那种）—— 退回用文本比对。
      const hasIds = bk.items.some(x => x.id);
      const keepIds = hasIds ? new Set(bk.items.map(x => x.id)) : null;
      const keepTexts = hasIds ? null : new Set(bk.items.map(x => x.text));
      const nowList = await mem.list(curCharId);
      // ⚠️再兜一层：自定义记忆【永远不删】（v1.21.30 修，复审一级）。
      //
      // 即使 (a) 已让备份存全量，这里仍要防「老备份」（数据库里可能还留着
      // v1.21.29 及更早写下的、不含 mine 的残缺备份）——
      // 用户装了新版本后第一次点撤销，读到的就是那种旧备份。
      // 上层已经用 allowEditMine 决定要不要保护自定义记忆，这里与它保持一致。
      const _P = effSettings(curChar, S);
      const _guardMine = !_P.allowEditMine;
      const removable = _guardMine ? nowList.filter(m => !m.mine) : nowList;
      let removed = 0;
      for (const m of removable) {
        const keep = hasIds ? keepIds.has(m.id) : keepTexts.has(m.text);
        if (!keep) { await mem.del(m.id); removed++; }
      }
      await kv.set('memTidyBackup:' + curCharId, null);   // 用掉了就清掉，避免重复撤
      await renderMem();
      await refreshMemOverflow();
      toast('已撤销，记忆回到 ' + (await mem.list(curCharId)).length + ' 条', 3200);
    } catch (err) {
      toast('撤销失败：' + ((err && err.message) || err), 4200);
    } finally { btn.disabled = false; }
  };

  // 记忆节奏：全局统一，对所有角色生效
  $('s-mem-sum').value = S.memSummarizeEvery || 50;
  $('s-mem-limit').value = S.memLimit || 20;
  // ⚠️ 夹取之后要把结果写回输入框（同一处 ctx-budget / archive-keep 早就这么做了）：
  //    不然输入 5 会存成 10，框里还显示 5 —— 看起来就是「这个设置没生效」。
  $('s-mem-sum').onchange = async e => {
    const v = Math.max(10, Number(e.target.value) || 50);
    e.target.value = v;
    await saveSettings({ memSummarizeEvery: v });
  };
  $('s-mem-limit').onchange = async e => {
    const v = Math.max(5, Number(e.target.value) || 20);
    e.target.value = v;
    await saveSettings({ memLimit: v });
  };
  // v0.4.2.3 审计（F26）：全局的长期记忆总开关。
  //   以前这一项只有角色编辑页有，而 DEFAULTS.longMemory = false ——
  //   新装用户在界面上根本没法把它打开（唯一出路是进每个角色的编辑页手动勾）。
  $('s-longmem').checked = !!S.longMemory;
  // ⚠️ 长记忆同时是【角色级】参数（CHAR_KEYS 成员）—— 角色编辑页那个勾只要保存过一次，
  //    角色身上就留了一份快照，而 effSettings 是「角色值优先」：
  //    于是这里的全局开关对那个角色【完全无效】，界面上还看不出来。
  //    所以这个开关的语义定为「一键管所有角色」：改完自己顺手把每个角色那份也改掉。
  $('s-longmem').onchange = async e => {
    const on = !!e.target.checked;
    await saveSettings({ longMemory: on });
    let synced = 0;
    try {
      for (const ch of allChars) {
        if (!ch) continue;
        // 没有这个键 = 本来就在跟随全局，【别写】—— 写进去就把「跟随」钉成快照了，
        // 跟 FOLLOW_KEYS / 群设置那几处是同一个坑（见 app.js 里 delete g.temperature 的注释）。
        // 群记录也照这个走：群设置页没有这一项，正常永远是跟随；
        // 但老版本/导入进来过一份快照的话，全局改了对那个群同样无效 —— 一并改掉。
        if (ch.longMemory === undefined || ch.longMemory === null) continue;
        if (!!ch.longMemory === on) continue;    // 已经是这个值的不用写
        await chars.put({ ...ch, longMemory: on, updatedAt: Date.now() });
        synced++;
      }
      if (synced) {
        await loadChars();
        // ⚠️ loadChars 只重填 allChars，不碰 curChar（app.js:1405 那段注释说得很明白）。
        //    不在这里换掉 curChar，正在聊的这个角色身上还是【改之前】那份快照 ——
        //    用户在这页关掉长记忆、转身回去发一句，这一轮照样跑记忆整理。
        if (curCharId) curChar = allChars.find(x => x.id === curCharId) || curChar;
      }
    } catch (err) {
      console.error('[settings] 长记忆没能同步到角色', err);
      toast('全局改好了，但有角色没同步上：' + ((err && err.message) || err), 4600);
      return;
    }
    toast(synced
      ? ('长期记忆已' + (on ? '打开' : '关掉') + ' —— ' + synced + ' 个角色跟着改了')
      : ('长期记忆已' + (on ? '打开' : '关掉') + '（所有角色）'), 3200);
  };
  // 活人感 v2 总开关（0.5.3.6）。两档，管全部 v2 特性，见 DEFAULTS.liveV2 的注释。
  // ⚠️ 读的是 `!== false`：老库里没这个键，undefined 当成开。
  $('s-livev2').checked = S.liveV2 !== false;
  $('s-livev2').onchange = async e => {
    const on = !!e.target.checked;
    await saveSettings({ liveV2: on });
    if (on) { toast('活人感 v2 已打开：从下一条开始生效', 3200); return; }
    // ⚠️ 关掉时只存设置是不够的（0.5.3.6 复查）—— 三样东西已经交出去了，
    //    光「以后不再写」管不了它们，用户关完开关还会被她找上门：
    //    ① 原生队列里预写好的句子（proactiveSetQueue 交过去的）
    //    ② 已经弹过通知、停在待展示位里的那条（下次进角色会被补成一条消息）
    //    ③ WorkManager 的定时（到点照样弹）
    //    所以关的时候要主动清，而不是等它自己过期。清不掉也不算失败：
    //    原生没装（浏览器 / 旧包）时这些接口本来就不存在。
    let ok = 0;
    try { await proactiveClear(); ok++; } catch { /* 原生没装也正常 */ }
    try { await proactiveStop(); ok++; } catch { /* 同上 */ }
    try { await pwPoolSet([]); } catch { /* 本地预写池清不掉只是白占一点空间 */ }
    toast('活人感 v2 已关掉：独白 / 判断 / 拟真节奏 / 主动开场与通知全停' +
      (ok ? '' : '（原生那侧没响应，可能本来就没启用）'), 4200);
  };

  // 状态卡片（0.5.8.10）：每轮一条「她现在什么样」。
  // ⚠️ 和上面那个开关【并列、不嵌套】—— 它不挂 liveV2。
  //    判断层关着的时候正是它最该在的时候：那种机器上一轮状态通道都没有。
  $('s-posecard').checked = S.poseCard !== false;
  $('s-posecard').onchange = async e => {
    const on = !!e.target.checked;
    await saveSettings({ poseCard: on });
    toast(on
      ? '开始记了：从下一条起，每轮多一次很小的请求'
      : '不记了：她手里的、身上的、屋里搁着的，会随对话慢慢淡掉', 3200);
  };

  // —— 「角色自己的生活」（0.5.8.4）——
  // 七个时段各一个文本框，一行一个候选词；留空 = 这一段不写。
  //
  // ⚠️ 文本框里显示的是【生效值】：改过的段用他存的数组，没改过的段显示内置表。
  //    保存时反过来 —— 跟内置表一字不差的段不写进设置（把这个键删掉），
  //    这样以后内置表改词，没配过的人会跟着改（见 DEFAULTS.lifeSlots 的注释）。
  function linesSame(a, b) {
    return a.length === b.length && a.every((x, i) => x === b[i]);
  }
  // 「编辑作息表」那一行的状态（0.5.8.5）：默认 / 已改 N 段。
  // S.lifeSlots 是【稀疏】的（跟内置表一字不差就 delete，见下面 onchange），
  // 所以键数就是「改过几段」。清空某段存 [] 也算改过 —— 那确实是一次改动。
  function updateLifeBrief() {
    const el = $('s-life-brief');
    if (!el) return;
    const cur = (S.lifeSlots && typeof S.lifeSlots === 'object') ? S.lifeSlots : {};
    const n = Object.keys(cur).length;
    el.textContent = n ? tt('已改 ' + n + ' 段') : tt('默认');
  }
  // ⚠️ 保存要【能被等待】：一次 change 一个 promise，「恢复默认」「完成」靠它精确等上一次写完。
  //    saveSettings 没有串行锁（S 同步赋值 + await kv.set），两个并发写同一个 key 时
  //    谁后完成谁赢 —— 用 setTimeout 赌时长不可靠，用 promise 引用是确定的。
  let lifeSave = Promise.resolve();
  function renderLifeSlots() {
    const box = $('s-life-slots');
    if (!box) return;
    const cur = (S.lifeSlots && typeof S.lifeSlots === 'object') ? S.lifeSlots : {};
    box.innerHTML = LIFE_SLOT_DEFS.map(slot => {
      const key = String(slot.from);
      const has = Object.prototype.hasOwnProperty.call(cur, key);
      const arr = has ? (Array.isArray(cur[key]) ? cur[key] : []) : slot.act;
      // 23-24 那一档其实只有 23 点（lifeSlot 按 hh <= to 判，24 点不存在）
      const span = slot.to >= 24 ? (slot.from + ' 点') : (slot.from + '–' + slot.to + ' 点');
      // ⚠️ 0.5.8.5 起【不再按总开关灰掉输入框】：开关管「用不用」，编辑管「内容是什么」，
      //    lifeSelf / lifeSlots 是两个独立的键。「先关掉 → 慢慢配 → 再打开」是正常顺序。
      return '<div class="field life-slot" data-i18n-nodes>'
        + '<span>' + esc(span) + '</span>'
        + '<textarea class="profile-box" rows="3" spellcheck="false" data-life-slot="' + esc(key) + '">'
        + esc(arr.join('\n')) + '</textarea>'
        + '</div>';
    }).join('');
    box.querySelectorAll('textarea[data-life-slot]').forEach(ta => {
      ta.onchange = () => {
        lifeSave = (async () => {
          const key = ta.dataset.lifeSlot;
          const lines = ta.value.split('\n').map(x => x.trim()).filter(Boolean);
          const def = (LIFE_SLOT_DEFS.find(s => String(s.from) === key) || { act: [] }).act;
          const next = { ...((S.lifeSlots && typeof S.lifeSlots === 'object') ? S.lifeSlots : {}) };
          // 改回和内置表一模一样 → 删掉这个键，回到「跟着内置表走」
          if (linesSame(lines, def)) delete next[key];
          else next[key] = lines;
          await saveSettings({ lifeSlots: next });
          // ⚠️ 这里【不】重画（0.5.8.5）：框里本来就是生效值，重画没意义；而且重画会落在
          //    「全部恢复默认」之后，把框里的内容又变回改过的值（界面回跳）。
          updateLifeBrief();
        })();
      };
    });
    updateLifeBrief();
  }
  // 把七个框的当前值整体落库（读全部 textarea，不依赖 change 有没有触发过）。
  // 「完成」用它兜底：change 是失焦才触发，而 onchange 里的保存是异步的 ——
  // 用户改完直接点「完成」时，最后那一格可能还没存。
  async function flushLifeSlots() {
    const box = $('s-life-slots');
    if (!box) return;
    const areas = box.querySelectorAll('textarea[data-life-slot]');
    if (!areas.length) return;
    const next = { ...((S.lifeSlots && typeof S.lifeSlots === 'object') ? S.lifeSlots : {}) };
    areas.forEach(ta => {
      const key = ta.dataset.lifeSlot;
      const lines = ta.value.split('\n').map(x => x.trim()).filter(Boolean);
      const def = (LIFE_SLOT_DEFS.find(s => String(s.from) === key) || { act: [] }).act;
      if (linesSame(lines, def)) delete next[key];
      else next[key] = lines;
    });
    await lifeSave;                       // 先等还在跑的那次 change
    await saveSettings({ lifeSlots: next });
    updateLifeBrief();
  }
  function closeLifeModal() {
    $('life-modal').classList.add('hidden');
    updateLifeBrief();                    // 关掉时也刷一次入口那行
  }
  if ($('s-life-open') && $('life-modal')) {
    $('s-life-open').onclick = () => {
      renderLifeSlots();                  // 打开时才渲染：七个框不必常驻
      $('life-modal').classList.remove('hidden');
    };
    $('life-done').onclick = async () => {
      await flushLifeSlots();
      closeLifeModal();
    };
    $('life-reset').onclick = async () => {
      // 恢复默认是【可逆】的（内置表一直在），所以不弹二次确认 ——
      // 项目里 confirm 只用在不可逆的两处（删角色 / 清空全部数据）。
      const ae = document.activeElement;
      // 先让正在编辑那格触发 change。activeElement 在 tsc 眼里是 Element，没有 blur ——
      // 项目里同类噪音（Element 上没有 checked/dataset）有 28 条，不差这一条，但不新加。
      if (ae && ae.tagName === 'TEXTAREA') { /** @type {HTMLElement} */ (ae).blur(); }
      await lifeSave;                                   // 精确等它写完，再覆盖
      await saveSettings({ lifeSlots: {} });
      renderLifeSlots();
      updateLifeBrief();
      toast('已恢复默认：七段都回到内置表', 3600);
    };
    $('life-modal').addEventListener('click', e => { if (e.target === $('life-modal')) closeLifeModal(); });
  }
  if ($('s-lifeself')) {
    $('s-lifeself').checked = S.lifeSelf !== false;
    $('s-lifeself').onchange = async e => {
      const on = !!e.target.checked;
      await saveSettings({ lifeSelf: on });
      toast(on
        ? '角色自己的生活已打开：从下一条开始，会写「角色本来在做什么」'
        : '角色自己的生活已关掉：以后不再写这一句（打字节奏和语气不受影响）', 3600);
      // 0.5.8.5：不再 renderLifeSlots() —— 那是为了刷输入框的 disabled 状态，
      // 而 disabled 已经删了（关掉也照样能编辑）。
    };
  }
  updateLifeBrief();

  // 时间细化（全局）：控制聊天栏是否显示时:分、记忆能否设到小时
  $('s-clock-detail').checked = !!S.clockDetail;
  // 描写详细程度（v1.21.31）：全局档。点开弹窗选。
  // ⚠️ 设置页设的就是全局本身，「跟随全局」在这里同样没有意义（同下面 s-desc 那条）：
  //    老数据里要是存了 'global'，按钮会显示一个设置页不该有的档位。
  //    注意必须每次现算：写成常量的话，选完档位再 renderDriveGlobal() 还是显示旧值。
  const driveGlobalCur = () => (S.detailDrive && S.detailDrive !== 'global') ? S.detailDrive : 'off';
  const renderDriveGlobal = () => {
    $('s-drive-brief').textContent = driveLabel(driveGlobalCur());
  };
  renderDriveGlobal();
  renderMemHealth();
  // ⚠️ 全局「非对话描写」控件（v1.21.34 修，复审 新5）——
  // 起因：以前【只有角色页有】descLevel，设置页只有 detailDrive。
  // 而设置页文案却写着"和角色页那个非对话描写是两个独立开关"，
  // 引导用户去找一个【根本不存在的开关】。
  // ⚠️ 设置页不能出现「跟随全局」这一档（0.5.3.7 复查）：DESC_PRESETS 是给
  //    【角色页 / 群设置】用的三态表，第一项就是 'global' —— 而设置页设的正是全局本身，
  //    「跟随全局」在这里等于「把全局设成跟随它自己」。点下去实际写入 descLevel='global'，
  //    persona 那边两张表（NARR_LEN / LENS）都没有这个键，于是静默兜底成 mid + off，
  //    界面显示「跟随全局」、实际输出却从 high 掉到中档 —— 用户改完看不出变化，就是他说的「设置不生效」。
  //    老数据里已经存成 'global' 的，这里按 mid 显示（否则一个按钮都不高亮）。
  const descGlobalCur = (S.descLevel && S.descLevel !== 'global') ? S.descLevel : 'mid';
  renderSeg('s-desc', DESC_PRESETS.filter(x => x.value !== 'global'), descGlobalCur, async v => {
    await saveSettings({ descLevel: v });
    toast('非对话描写已改为「' + (DESC_PRESETS.find(x => String(x.value) === String(v)) || {}).label + '」，下一条回复生效', 3000);
  });
  $('s-drive').onclick = () => openDrivePicker(driveGlobalCur(), async v => {
    if (v === null) return;
    await saveSettings({ detailDrive: v });
    renderDriveGlobal();
    toast('已改为「' + driveLabel(v) + '」，下一条回复立刻生效', 3000);
  });

  // 回复长度（0.5.8.8，全局）：这一格之前【不存在】。
  // 后果不是「少一个设置」——群设置里那句「不勾 = 跟随 ⚙ 全局那份」一直指向
  // 一个不存在的控件，settings.verbosity 永远停在 medium，用户改不了也看不见。
  // ⚠️ 已有角色身上带 verbosity 的（实测 47/47 全带）不会跟着变：effSettings
  //    是角色值优先。要它跟随，只能把键【删掉】—— 这也是下面那段弹窗存在的原因。
  const setVerbosity = async () => {
    const nv = $('s-verbosity').value || 'medium';
    if (nv === S.verbosity) return;
    // ⚠️ 判据是「有没有这个键」，不是「值等不等」（v0.5.9.4）。
    //    原来多了一个 c.verbosity !== nv：值恰好等于新全局值的角色被排除在 diff 外 ——
    //    弹窗不数它，点「是」也不删它的键。于是它继续挂着自己那份 verbosity，
    //    下次改全局照样不动，就是下面注释说的那种「假跟随」。
    //    键在 = 不跟随，哪怕值碰巧一样。
    const diff = allChars.filter(c => c && c.verbosity !== undefined);
    let wipe = false;
    if (diff.length) {
      wipe = await confirmBox('回复长度',
        '有 ' + diff.length + ' 个角色单独设过表达方式。要一起改成「' + (LEN_LABEL[nv] || nv) + '」吗？\n'
        + '改了之后它们原来的设置会没掉。');
    }
    if (wipe) {
      // ⚠️ 点「是」必须是【删键】，不是写值：写值会造出「假跟随」——
      //    值一样了，但下次改全局它还是不动，于是每改一次问一次。
      const from = {};
      for (const c of diff) from[c.id] = c.verbosity;
      try { await kv.set('verbosityBroadcastBackup', { at: Date.now(), from }); } catch { /* 备份失败不挡迁移 */ }
      let n = 0;
      for (const c of diff) {
        try {
          const nx = { ...c }; delete nx.verbosity;
          await chars.put({ ...nx, updatedAt: Date.now() }); delete c.verbosity; n++;
        } catch { /* 单个失败不挡其他的 */ }
      }
      if (n) console.log('[0.5.8.8] 回复长度退回跟随全局：' + n + ' 个角色（原值见 kv verbosityBroadcastBackup）');
    }
    await saveSettings({ verbosity: nv });
    // ⚠️ 0.5.9：curChar 是 selectChar 里 chars.get 的【独立副本】—— IndexedDB 每次读
    //    都是结构化克隆，它和 allChars 里的对象互不相干。上面那段只删了 allChars 那份，
    //    curChar 上还挂着旧值；而发消息取参数是 effSettings(myChar, S)，myChar 就是
    //    curChar（:8065），旧值把新的全局值整个盖掉。
    //    表现：改完长度，这一轮及之后仍是旧档，切一次角色才认（用户报的「延迟」）。
    //    归档路径（:5129）早就踩过同一个坑并改成了 chars.get，发送路径没跟着改。
    // ⚠️ 这里必须是【重读】不是【清键】：「点否」的路径库里没删，重读回来还是角色
    //    自己那份 —— 那是对的，他明确选了「不一起改」。
    if (curCharId && curChar) {
      try { curChar = (await chars.get(curCharId)) || curChar; } catch { /* 读不回来就先信内存 */ }
    }
    toast('回复长度已改为「' + (LEN_LABEL[nv] || nv) + '」' + (wipe ? '，' + diff.length + ' 个角色也改了' : ''), 3000);
  };
  if ($('s-verbosity')) {
    $('s-verbosity').value = String(S.verbosity || 'medium');
    $('s-verbosity').onchange = setVerbosity;
  }

  // 「写字台」（v1.21.48，全局）：输入框长什么样。
  // 它不碰 prompt、不碰存储格式 —— 换台手机同步过去也只是行数不同。
  // 默认 3 行 = 老版本的 120px，装上去观感不变，别让人以为 UI 坏了。
  const INPUT_H_PRESETS = [
    { label: '1 行', value: 1 }, { label: '2 行', value: 2 },
    { label: '3 行', value: 3 }, { label: '5 行', value: 5 }, { label: '8 行', value: 8 }
  ];
  const renderWriterBar = () => {
    const h = INPUT_H_PRESETS.some(p => p.value === Number(S.inputMaxH)) ? Number(S.inputMaxH) : 3;
    renderSeg('s-input-h', INPUT_H_PRESETS, h, async v => {
      await saveSettings({ inputMaxH: Number(v) });
      syncInput();
      renderCmdSlots();    // 挂着的参数槽也吃这个上限，当场重画一次
      renderWriterBar();   // 说明行跟着改；重画这一排不影响刚写进去的值
      toast('输入框最多长到 ' + v + ' 行', 2400);
    });
    $('s-input-h-note').textContent = h <= 1
      ? '只有一行，看不到的字会在框里滚动。'
      : '打字时框会自己长高，最多到 ' + h + ' 行，再长就在框里滚动。';
    renderSeg('s-enter-send', [{ label: '回车就发', value: 'on' }, { label: '回车换行', value: 'off' }],
      S.enterSend === false ? 'off' : 'on', async v => {
        await saveSettings({ enterSend: v !== 'off' });
        renderWriterBar();   // 让下面那句说明跟着这一档换文案
        syncInput();         // 字数要当场出现或消失，不能等我再打一个字
        toast(v === 'off' ? '回车改成换行了，用右边的「发送」按钮发' : '回车恢复成直接发送', 3000);
      });
  };
  renderWriterBar();

  // 自动备份频率（v0.4.3.2）。
  //
  // 为什么放在「数据」区而不是「记忆管理」：它和下面那三个导出/导入按钮是同一件事
  // （把数据弄到能活下来的地方），频率是这件事的一个参数，跟聊天无关。
  const BACKUP_EVERY_PRESETS = [
    { label: '每天', value: 1 }, { label: '每 3 天', value: 3 },
    { label: '每周', value: 7 }, { label: '关闭', value: 0 },
  ];
  const renderBackupEvery = () => {
    const n = backupEveryDays();
    renderSeg('s-backup-every', BACKUP_EVERY_PRESETS, n, async v => {
      const days = Math.max(0, Number(v) || 0);
      await saveSettings({ backupEveryDays: days });
      renderBackupEvery();
      // 面板里那行「备份频率」当场跟着变 —— 不然用户改完还得退出去再进来
      try { renderBackupHealth(); } catch { /* 面板没渲染过就算了 */ }
      toast(days
        ? ('自动备份改成' + backupEveryLabel(days) + '写一份，下次到期时生效')
        : '自动备份关掉了 —— 旧的那份还会自检，但不会再写新的', 3400);
    });
    const note = $('s-backup-every-note');
    if (note) {
      // ⚠️ 别再手拼「每 N 天」：n===1 时拼出来是「每 天」（中间那个空格留在那儿了）。
      // 统一走 backupEveryLabel —— 「每天 / 每周 / 每 3 天」三种说法本来就都在那儿。
      note.textContent = n
        ? (backupEveryLabel(n) + '最多写一份，写完会当场读回来验一遍；本地只留最近 ' + BACKUP_KEEP + ' 份。')
        : '不再自动写新备份。「检查我最近那份备份能不能用」仍然可用 —— 它只读旧的那份。';
    }
  };
  renderBackupEvery();

  // ⚠️ 打开设置页就同步一次输入框（v1.21.48）。
  // 起因：这两个值在【聊天页】才用得上，但聊天页是从头到尾不退出的 ——
  // 不主动推一次，用户切回聊天时框还是旧高度，得先打一个字才变。
  syncInput();
  // 「时间跟现实走」（v1.20.21）。切换时要处理存档位：
  //   开 → 若没有存档位就开一个（第 1 天 = 此刻）；有的话接着走。
  //   关 → 什么都不动，存档位留着，下次开回来接着算。
  $('s-clock-mode').checked = S.clockMode === true;

  // 让她的话推动时间（0.5.9.8）。
  // ⚠️ 判空写 !== false：老库里没有这个键，undefined 要当成【开】（和 liveV2 同惯例）。
  // ⚠️ 这个开关只决定「要不要跑」。就算开着，现实模式和锁住时间的角色也不会动 ——
  //    那两道门在 applyClockFlow 里，开关管不着它们。
  const CLOCKFLOW_RATES = [
    { label: tt('慢'), value: '0.5' },
    { label: tt('正常'), value: '1' },
    { label: tt('快'), value: '2' },
  ];
  const renderClockFlowRate = () => {
    const r = Number(S.clockFlowRate);
    renderSeg('clockflow-rate', CLOCKFLOW_RATES, String(Number.isFinite(r) && r > 0 ? r : 1), async v => {
      await saveSettings({ clockFlowRate: Number(v) });
      renderClockFlowRate();
    });
  };
  $('s-clockflow').checked = S.clockFlow !== false;
  $('s-clockflow').onchange = async e => {
    await saveSettings({ clockFlow: e.target.checked });
  };
  renderClockFlowRate();
  // ⏱ 角标的显示开关（0.5.9.9 用户要的）：关掉只影响显示，时间条照常推进。
  // ⚠️ 关掉之后立刻重画一次 —— 不然用户关完看到聊天里角标还在，会以为是没生效。
  $('s-clockflow-chip').checked = S.clockFlowChip !== false;
  $('s-clockflow-chip').onchange = async e => {
    await saveSettings({ clockFlowChip: e.target.checked });
    renderMessagesIfIdle();
  };
  $('s-clock-detail').onchange = async e => {
    await saveSettings({ clockDetail: e.target.checked });
    renderClock();          // 聊天栏立刻跟着变
    renderMessagesIfIdle(); // 记忆条目的时间标签也要重画（生成中不重绘，见该函数注释）
  };

  // 「时间跟现实走」（v1.20.21，全局开关）。
  $('s-clock-mode').onchange = async e => {
    const on = e.target.checked;
    await saveSettings({ clockMode: on });
    // ⚠️ 角标在这里就刷：后面 startRealClock / renderMessagesIfIdle 是一串慢活
    // （要给所有跟随全局的角色重开存档位）。等到函数末尾才刷的话，
    // 用户已经拨完开关、角标还停在旧值上。
    refreshClockHint();
    // 从【关】切到【开】：开一个全新存档位（第 1 天 = 此刻）。
    // 约定的规则 —— 从关到开，时间从第一天默认时间重新开始。
    // 从【开】切到【关】：什么都不动，存档位留着，下次开回来接着走。
    if (on) {
      // all=true：全局开关要给【所有跟随全局的角色】重开存档位。
      // 只做当前那个的话，切到别的角色会接上很久以前的旧进度。
      await startRealClock(undefined, true);
      // ⚠️ 只有当前角色【真的】跟现实走时才覆盖 clockState（2026-09-29 自查）。
      // 当前角色的 clockPolicy 若是 'off'，它是显式手动模式，全局开关管不着它 ——
      // 无条件覆盖会把 realNow() 的值塞进它的手动时间状态，而 isRealClock() 仍是
      // false，下一轮 storyStamp 就直接拿这份被污染的值当手动时间用了。
      if (isRealClock()) clockState = { ...clockState, ...realNow() };
      toast('已开启：跟随全局的角色都从第 1 天开始跟着手机走', 3600);
    } else {
      // ⚠️ 关掉时必须把时钟状态【重新从磁盘读回来】（v1.21.60 修）。
      //
      // 磁盘那份一直是干净的：saveClock() 在现实模式下不写 clock:<id>，
      // 所以手动设的时间没被覆盖过。问题出在内存里这份 ——
      // loadClock() 的最后一行、以及本函数开启分支，都会执行
      //   if (isRealClock()) clockState = { ...clockState, ...realNow() };
      // 把它换成"此刻的真实时间"。
      //
      // 原来这里只 toast 一句就往下 renderClock()，渲染的还是被污染的那份，
      // 于是现象就是：关掉「时间跟现实走」之后，时间没有回到开之前的状态。
      if (curCharId) await loadClock(curCharId);
      toast('已关闭：回到手动调时间', 2600);
    }
    renderClock();
    // ⚠️ 必须用 IfIdle 那个（v1.21.52）：这个开关【生成中也能拨】。
    // 直接用 renderMessages() 会把 box.innerHTML 清空，正在打字的占位气泡变成游离节点，
    // 后面所有增量都写进空气（字突然不滚，最后一次性蹦出来）；这轮要是再报错，
    // 「重试一次」按钮也找不到了（ph 已经是 null）。
    // 紧挨着它上面的几个回调早就换成 IfIdle 了，这里漏了一个。
    await renderMessagesIfIdle();
  };

  // —— 联网搜索（全局）——
  // 默认关。开关和 key 都在这；角色级可以在角色编辑页覆盖（跟随/强制开/强制关）。
  $('s-search-on').checked = !!S.searchOn;
  $('s-search-key').value = S.searchKey || '';
  $('s-search-count').value = S.searchCount || 5;
  // 搜索后端（v0.4.0）：原来是"只能 Tavily"，等于逼用户再注册一家。
  const sv = $('s-search-vendor');
  if (sv) {
    sv.value = SEARCH_BACKENDS[S.searchProvider] ? S.searchProvider : 'tavily';
    sv.onchange = async e => {
      await saveSettings({ searchProvider: e.target.value });
      renderSearchVendor();
      paintSearchState();
      refreshSearchHint();   // 审计 F13：折叠头要跟着变，不能等下次展开
    };
  }
  renderSearchVendor();

  const paintSearchState = () => {
    const el = $('search-state');
    if (!el) return;
    const hasKey = !!searchKeyFor();
    if (!S.searchOn) { el.textContent = '未启用'; el.className = 'search-state'; }
    else if (!hasKey) { el.textContent = '缺 Key'; el.className = 'search-state'; }
    else { el.textContent = '就绪'; el.className = 'search-state on'; }
  };
  paintSearchState();

  $('s-search-on').onchange = async e => {
    await saveSettings({ searchOn: e.target.checked });
    paintSearchState();
    refreshSearchHint();   // 审计 F13
    toast(e.target.checked
      ? (searchKeyFor() ? '联网搜索已开，打 /搜 就能用' : '已开，但还要填搜索 Key')
      : '联网搜索已关，恢复纯本地', 2600);
  };
  $('s-search-key').onchange = async e => {
    await saveSettings({ searchKey: e.target.value.trim() });
    renderSearchVendor();
    paintSearchState();
    refreshSearchHint();   // 审计 F13
  };
  $('s-search-count').onchange = e =>
    saveSettings({ searchCount: Math.min(10, Math.max(1, Number(e.target.value) || 5)) });

  $('btn-search-test').onclick = async () => {
    const btn = $('btn-search-test');
    if (!searchKeyFor()) { toast('先选一家搜索后端并填上对应的 Key', 3000); return; }
    btn.disabled = true; btn.textContent = '测试中…';
    try {
      const re = await webSearch({ provider: S.searchProvider, apiKey: searchKeyFor(), query: '今天有什么新闻', max: 3 });
      const n = re.results.length;
      toast(n ? '能搜到，返回 ' + n + ' 条。打 /搜 就能用了' : '连上了但没结果，换个词试试', 3400);
    } catch (err) {
      toast('测试失败：' + ((err && err.message) || err), 4200);
    } finally { btn.disabled = false; btn.textContent = '测试一下能不能搜'; }
  };

  // 界面语言（v1.21.60）。切换后立刻重刷界面文字 —— 不用退出去重进。
  const langSel = $('s-lang');
  if (langSel) {
    if (!langSel.options.length) {
      langSel.innerHTML = LANGS.map(l => '<option value="' + esc(l.key) + '">' + esc(l.label) + '</option>').join('');
    }
    langSel.value = getLang();
    langSel.onchange = async e => {
      const v = e.target.value;
      setLang(v);
      await saveSettings({ lang: v });
      applyI18n();          // 静态文本（h3 / 折叠头 / 提示）
      watchI18n();          // 切到英文后挂观察者：异步渲染出来的文案也能跟上（v0.4.2）
      renderDrawerMenu();   // 抽屉是拼出来的
      renderClock();          // 时间条/场景条是手拼的（v0.5.0.1）—— 不重刷会留着上一个语言的写法
      await refreshArcBar();  // 剧情条同上
      toast(v === 'en' ? 'Language: English' : '界面语言：中文');
    };
  }
  $('s-theme').value = S.theme;
  $('s-font').value = S.fontSize; $('v-font').textContent = S.fontSize;
  $('s-showusage').checked = S.showUsage === true;   // 老设置没这个键，按关着算（0.5.3.5 起默认不显示）

  $('s-apikey').onchange = e => { saveSettings({ apiKey: e.target.value.trim() }); updateStatus(); refreshApiHint(); };
  // ⚠️ 明文公网地址要先确认（v1.21.56）。
  //
  // 背景：network_security_config 是【全局】放行明文的（局域网 Ollama 要用 http），
  // 而那一层收窄不了 —— Android 的 NSC 里 <domain> 只认具体主机名/IP，
  // 不支持 192.168.* 这种网段；而且它是【编译期静态 XML】，运行时加域名不生效。
  // 所以闸只能设在"用户填地址的那一刻"：
  //   · 本机 / 局域网 → 照常放行，不打扰（Ollama、自建端点都在这儿）
  //   · 公网 http → 明确告诉他会发生什么，让他自己决定
  $('s-baseurl').onchange = async e => {
    const v = e.target.value.trim() || DEFAULTS.baseUrl;
    if (/^http:\/\//i.test(v) && !isPrivateHttpHost(v)) {
      const ok = await confirmBox('这个地址是明文的',
        '<p><b>' + esc(v) + '</b></p>'
        + '<p>它走的是 <b>http</b>，而且不是局域网地址。这意味着：</p>'
        + '<p>· 你的 API Key 和每一轮对话内容都会<b>以明文经过网络</b><br>'
        + '· 同一个 Wi-Fi 下的人有机会看到它们</p>'
        + '<p>建议换成 https 的地址，或者用局域网里的服务（192.168.x.x / 10.x.x.x）。</p>',
        '我还是要用');
      if (!ok) { e.target.value = S.baseUrl; return; }   // 用户取消 → 输入框退回原值
    }
    await saveSettings({ baseUrl: v });
  };
  $('s-model').onchange = e => { saveSettings({ model: e.target.value.trim() || DEFAULTS.model }); updateStatus(); refreshApiHint(); };
  $('s-vmodel').onchange = e => saveSettings({ visionModel: e.target.value.trim() || DEFAULTS.visionModel });
  $('btn-balance').onclick = async () => {
    const b = $('s-balance');
    b.textContent = '查询中…';
    try {
      const r = await fetchBalance({ apiKey: S.apiKey, baseUrl: S.baseUrl, provider: S.provider });
      if (!r.available) { b.textContent = '余额不足'; return; }
      b.textContent = r.total + ' ' + r.currency + (r.granted && r.granted !== '0.00' ? '（赠金 ' + r.granted + '）' : '');
    } catch (err) {
      b.textContent = '查询失败';
      toast(String(err.message || err));
    }
  };

  $('s-theme').onchange = async e => { await saveSettings({ theme: e.target.value }); applyTheme(); };
  // 聊天背景（v0.5.7.4）
  $('s-bg-pick').onclick = () => pickChatBg();
  // 清除（v0.5.7.5）：只删 kv 里那张图，暗化/模糊的数值留着 ——
  // 下次再选图时直接沿用上次调好的观感，不用重新调。
  $('s-bg-clear').onclick = async () => {
    try { await kv.del('bgImg'); }
    catch (e) { toast('清除失败：' + ((e && e.message) || e)); return; }
    await applyChatBg(true);
    toast('背景已清除');
  };
  $('s-bgdim').oninput = e => {
    $('v-bgdim').textContent = e.target.value;
    saveSettings({ bgDim: Number(e.target.value) });
    applyChatBg();
  };
  $('s-bgblur').oninput = e => {
    $('v-bgblur').textContent = e.target.value;
    saveSettings({ bgBlur: Number(e.target.value) });
    applyChatBg();
  };
  // 气泡不透明度（v0.5.7.5）：下限 50，applyChatBg 里没图时会把 alpha 强制写回 1
  $('s-bubblealpha').oninput = e => {
    $('v-bubblealpha').textContent = e.target.value;
    saveSettings({ bubbleAlpha: Number(e.target.value) });
    applyChatBg();
  };
  $('s-font').oninput = e => { $('v-font').textContent = e.target.value; saveSettings({ fontSize: Number(e.target.value) }); applyTheme(); };
  $('s-showusage').onchange = async e => {
    await saveSettings({ showUsage: e.target.checked });
    renderMessagesIfIdle();   // 立刻按新开关重画；生成中跳过，免得清掉打字气泡
  };

  // 精简模式（T3）：两处门只读 S.liteMode，子开关存的值一个字不动 ——
  // 所以这里做的是「同步显示」，不是「互相同步设置」。
  function syncLiteUi() {
    const on = S.liteMode === true;
    const box = $('s-litemode');
    if (box) box.checked = on;
    for (const id of ['s-posecard', 's-clockflow']) {
      const c = $(id);
      if (!c) continue;
      c.disabled = on;
      c.title = on ? '精简模式开着：这一项暂时不发请求' : '';
    }
  }
  $('s-litemode').onchange = async e => {
    const on = !!e.target.checked;
    await saveSettings({ liteMode: on });
    syncLiteUi();
    toast(on
      ? '精简模式已打开：状态卡和节奏判定不再发，时间只认「第二天」这类跨天词。从下一条消息起'
      : '精简模式已关：状态卡、时间推进按各自的开关来', 3600);
  };
  syncLiteUi();
}

/**
 * 归档区的实时提示：让用户点之前就知道会动多少条。
 */
async function archivePreview() {
  // ⚠️ 没选角色时直接给空结果，【不要】去查库（v0.3.1 复查修）。
  //
  // 起因：curCharId 为 null 时，下面 msgs.list(null) 里那句
  //   IDBKeyRange.bound([charId, -Infinity], [charId, Infinity])
  // 会抛 DataError —— null 不是合法的 IndexedDB 键。
  // 而两个调用方（btn-archive-now / btn-archive-restore）都是【裸 async onclick】，
  // 没有 try/catch，全项目也没有 unhandledrejection 处理器 →
  // 按钮点下去【完全没反应】：没 toast、没弹窗，只有控制台一行错。
  // renderArchiveHint 早就为这个状态加了 !curCharId 守卫，这两个按钮漏了。
  // 删光所有角色（或刚装好还没建角色）时进设置页展开「归档旧对话」就会碰到。
  if (!curCharId) return { total: 0, kept: 0, archived: 0 };
  // 归档是「统计这条对话有多长」，算全量 —— 被切走的分支也是真实存在过的对话，
  // 它不该因为没在当前这条线上就躲过归档（参见 curMsgs 的注释）。
  const all = await msgs.list(curCharId);
  const keep = Math.max(0, Number(S.archiveKeep) || 0);
  const arch = await msgs.archived(curCharId);
  return { total: all.length, kept: Math.min(keep, all.length), archived: arch.length };
}

async function renderArchiveHint() {
  const hint = $('arch-hint');
  const prev = $('arch-preview');
  if (!curCharId) { if (prev) prev.textContent = '还没有选择角色。'; return; }
  const st = await archivePreview();
  const willArchive = Math.max(0, st.total - st.kept);
  if (hint) {
    // 两个数都要显示：只看"已归档"的话，之后又攒了新的也看不出来
    const parts = [];
    if (willArchive) parts.push(willArchive + ' 条可归档');
    if (st.archived) parts.push(st.archived + ' 条已归档');
    hint.textContent = parts.length ? parts.join(' · ') : '暂无';
  }
  if (prev) {
    prev.innerHTML = st.total
      ? '当前 <b>' + st.total + '</b> 条未归档'
        + (willArchive ? '，按上面的设置会归档最早的 <b>' + willArchive + '</b> 条' : '，都在保留范围内')
        + (st.archived ? '<br>另有 <b>' + st.archived + '</b> 条已归档（不再发出，可展开回看）' : '')
      : '还没有聊天记录。';
  }
}

/**
 * 执行归档：带进度提示。
 * 归档是按批总结的，可能跑十几秒，所以要让用户看到进度、且中途不能重复点。
 */
async function doArchive() {
  const btn = $('btn-archive-now');
  const restore = $('btn-archive-restore');
  if (btn.disabled) return;
  btn.disabled = true; restore.disabled = true;
  const oldLabel = btn.textContent;
  try {
    const res = await runArchiveNow((i, n) => { btn.textContent = '整理中 ' + i + '/' + n + '…'; });
    if (!res.ok) { toast(res.msg || '归档没做成', 3200); return; }
    await renderMessagesIfIdle();   // ⚠️ 别改成 renderMessages：这个按钮【能在生成中点】，
                                    //    无条件重绘会把正在打字的气泡清掉。归档本身照做，
                                    //    记忆区和归档提示走各自的 render，不受影响。
    await renderArchiveHint();
    await renderMem();
    toast('已归档 ' + res.archived + ' 条，整理出 ' + res.added + ' 条记忆', 3600);
  } catch (err) {
    toast('归档失败：' + ((err && err.message) || err), 4200);
  } finally {
    btn.disabled = false; restore.disabled = false;
    btn.textContent = oldLabel;
  }
}

/**
 * 记忆超没超上限：让用户看得见，也能一键压回去。
 * 放在模块级 —— bindEvents 里的 fold() 也要用它，
 * 定义在 bindSettings 内部的话那边根本访问不到（会直接把整个初始化搞崩）。
 */
/**
 * 记忆健康状态（v1.21.35 新增，P2-2）。
 *
 * 起因：用户踩的坑（3369 条消息被标记"看过"、12 个角色总结长期不触发）
 * 在界面上【完全不可见】—— 只能感觉到"她忘了"，
 * 无法区分是"总结根本没跑"还是"模型没提炼出来"。
 *
 * 这里把三个关键数摆出来：待总结条数 / 队列长度 / 上次整理结果。
 * 待总结接近或超过门槛时会标红，用户就知道"该去聊两句了"。
 */
async function renderMemHealth() {
  const el = $('mem-health');
  if (!el) return;
  if (!curCharId) { el.textContent = '—'; return; }
  try {
    // 与 summarizeIfNeeded / runArchiveNow 保持同一口径（含归档）。
    const all = await msgs.list(curCharId, 0, true);
    const summed = new Set(await kv.get('memSummed:' + curCharId, []) || []);
    const pending = all.filter(m => !summed.has(m.id)).length;
    const limit = S.memSummarizeEvery || 50;
    const q = Math.min(((await kv.get('memDeleted:' + curCharId, [])) || []).length, 40);
    const mems = await mem.list(curCharId);
    const last = await kv.get('memArchiveLastAt:' + curCharId, 0);
    const lastTxt = last ? new Date(last).toLocaleString('zh-CN', { month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit' }) : '还没跑过';
    const pendCls = pending >= limit ? 'warn' : '';
    const qCls = q >= 30 ? 'warn' : '';
    el.innerHTML =
      '待总结 <b class="' + pendCls + '">' + pending + '</b> / ' + limit + ' 条'
      + (pending >= limit ? '<span class="warn">（够了，发一条消息就会整理）</span>' : '')
      + '<br>待清理队列 <b class="' + qCls + '">' + q + '</b> / 40 条'
      + (q >= 30 ? '<span class="warn">（积压较多，整理时容易出错）</span>' : '')
      + '<br>' + tt('长期记忆') + ' <b>' + mems.length + '</b> ' + tt('条') + '　' + tt('上次归档') + ' ' + tt(lastTxt);
  } catch (e) {
    el.textContent = '（读取失败：' + ((e && e.message) || e) + '）';
  }
}

async function refreshMemOverflow() {
  const el = $('mem-overflow');
  if (!el) return;
  if (!curCharId) { el.textContent = '—'; return; }
  const n = (await mem.list(curCharId)).length;
  const lim = S.memLimit || 20;
  const nm = esc(curChar?.name || '她');
  el.innerHTML = n > lim
    ? `「${nm}」现在记着 <b>${n}</b> 条，超过上限 <b>${lim}</b> 条 —— 点下面可以整理回去。`
    : `「${nm}」现在记着 <b>${n}</b> 条（上限 ${lim}）。`;
}

// ================= 记忆页 =================
/**
 * 角色编辑页里的「她记住的事」：只显示这一个人的记忆，可以逐条删、也可以自己加。
 * 和设置页那套的区别：那边是看全部（按人物分组），这边是盯着一个人细看细改。
 */
/**
 * 渲染一条记忆的 HTML。角色页和设置页共用 —— 以前两处各写一份，
 * 改显示要改两遍，早晚会不一致。
 *
 * 排版：内容在上，下面另起一行放胶囊标签（左下角、从左往右排）。
 *   [长期] / [第 4 天]   然后 [自定义]（只有手动加的才有）
 */
function memItemHtml(m, opts = {}) {
  const clickable = opts.clickable !== false;
  // 被取代的旧说法（v0.5.1.1）：灰掉、划掉、给一个「恢复」。
  // 故意不删 —— 用户要能看见"她以前是这么认为的"，也好自己判断哪条才对。
  const st = String((m && m.status) || '');
  const dead = st === 'superseded';
  // 过期（v0.5.1.1）：不再是"删掉就算了"。灰掉、标一句过期，同样给「恢复」。
  const gone = st === 'expired';
  // 已删除（记忆 OS）：软删。不物理删 = 她"忘了"这件事有痕迹可查，也能撤回。
  const isDel = st === 'deleted';
  // 待确认（记忆 OS 收件箱）：模型提炼出来但不够确定的，不进提示词，等用户点一下。
  const isDraft = st === 'draft';
  const tags = [];
  if (isDraft) {
    tags.push('<em class="mem-tag draft">待确认</em>');
    // v0.5.4.4：方向复核判出来的，把原因直接写在标签上。
    // 否则用户分不清「模型拿不准」和「模型把谁对谁做记反了」—— 这两种该做的事不一样。
    if (m.memReviewWhy) tags.push('<em class="mem-tag draft">' + esc(m.memReviewWhy) + '</em>');
  } else if (isDel) {
    tags.push('<em class="mem-tag sup">已删除</em>');
  } else if (dead) {
    tags.push('<em class="mem-tag sup">已被取代</em>');
  } else if (gone) {
    tags.push('<em class="mem-tag exp">已过期</em>');
  } else if (typeof m.untilDay === 'number') {
    // 有小时就显示到分钟（"第 4 天 15:00"），没有就还是"第 4 天"
    const t = (typeof m.untilHour === 'number')
      ? ' ' + String(m.untilHour).padStart(2, '0') + ':' + String(m.untilMinute || 0).padStart(2, '0')
      : '';
    tags.push('<em class="mem-tag ev">第 ' + m.untilDay + ' 天' + t + '</em>');
  } else {
    tags.push('<em class="mem-tag">长期</em>');
  }
  if (typeof m.day === 'number' && m.day >= 1) {
    tags.push('<em class="mem-tag">记于第 ' + m.day + ' 天</em>');
  }
  if (m.key) tags.push('<em class="mem-tag key">' + esc(m.key) + '</em>');
  // 旧记忆（记忆 OS §3）：v2 之前一条里塞了好几件事的 blob。它照常注入，
  // 但会"一次全倒出来"，所以界面上要看得见、要给出拆开的入口。
  const canSplit = (m.legacy === true || m.needsSplit === true);
  if (canSplit) tags.push('<em class="mem-tag draft">建议拆开</em>');
  if (m.mine) tags.push('<em class="mem-tag mine">自定义</em>');
  // 类型（记忆 OS §7.2）：事实之外的类型都要标出来，尤其是 belief ——
  // 「她以为」和「事实」在注入时是两回事，界面上也必须一眼分得开，
  // 否则用户会拿一条误解去纠正她，越纠越乱。
  const kd = String(m.kind || '');
  if (kd === 'belief') tags.push('<em class="mem-tag belief">角色以为</em>');
  else if (kd && kd !== 'fact' && kd !== 'event') tags.push('<em class="mem-tag kind">' + esc(MEMORY_KIND_NAME[kd] || kd) + '</em>');
  // 作用域（记忆 OS §5.2）：只在这一条线上 / 只在小说里 —— 不标的话用户会以为
  // 「明明有这条记忆，切了个走向她就不记得了」是 bug。
  if (m.scope === 'branch' || m.scope === 'scene') {
    tags.push('<em class="mem-tag scope">' + esc(MEMORY_SCOPE_NAME[m.scope] || '') + '</em>');
  }
  // 来源（记忆回链）：点一下看这条是从哪几句话里抽出来的。
  // 只用已经存下来的 sourceMsgIds，不花 token、不额外请求。
  if (Array.isArray(m.sourceMsgIds) && m.sourceMsgIds.length) {
    tags.push('<em class="mem-tag src" data-src="' + esc(m.id) + '">来自 ' + m.sourceMsgIds.length + ' 条</em>');
  }
  // 原话（v0.5.3.7 修主客对调）：记忆是改写过的，改写时「我/你」很容易调个个儿，
  // 而光看正文根本看不出错 —— 比如「我比你早到」记成「你比我早到」，读起来一样顺。
  // 把这句的原话照抄在旁边，两条并排一读，方向对不对当场能看出来。
  // 与正文完全相同就不重复显示（多半是手动加的，没有原话）。
  const qRaw = String((m && m.quote) || '').replace(/\s+/g, ' ').trim();
  const quoteLine = (qRaw && qRaw !== String(m.text || '').replace(/\s+/g, ' ').trim())
    ? '<div class="mem-quote"><b>' + esc(tt('原话：')) + '</b>' + esc(qRaw) + '</div>' : '';
  // 结构：左列（正文 + 下面另起一行的标签）｜右列（✕ / 恢复）
  // 标签必须包在左列里才会"在文字下面"；直接和 .txt 平级的话，
  // .mem-item 是横排 flex，标签会被挤到文字右边去。
  return '<div class="mem-item' + (clickable ? ' tap' : '') + ((dead || gone || isDel) ? ' sup' : '') + '" data-mid="' + esc(m.id) + '">'
    + '<div class="mem-body">'
    +   '<div class="txt">' + esc(m.text) + '</div>'
    +   quoteLine
    +   '<div class="mem-foot">' + tags.join('') + '</div>'
    + '</div>'
    + (isDraft
        // 收件箱里的条目：收下 = 变成正式记忆（下一轮就会注入）；不收 = 软删，留痕可撤回。
        ? '<div class="mem-draft-acts">'
          + '<button class="ok" data-accept="' + esc(m.id) + '">收下</button>'
          + '<button class="del" data-reject="' + esc(m.id) + '">不收</button></div>'
        : ((dead || gone || isDel)
          ? '<button class="restore" data-restore="' + esc(m.id) + '">恢复</button>'
          : (canSplit
            ? '<div class="mem-acts2">'
              + '<button class="split" data-split="' + esc(m.id) + '">拆</button>'
              + '<button class="del" data-cdel="' + esc(m.id) + '">✕</button></div>'
            : '<button class="del" data-cdel="' + esc(m.id) + '">✕</button>')))
    + '</div>';
}

/**
 * 记忆编辑弹窗：改内容 / 改有效期 / 删除。
 * 有效期用「第几天」表示——就是聊天栏上面时间轴的那个天数。
 * 第 N 天表示「第 N 天为止有效」：当天不删，day > N 才删（和 pruneMemories 一致）。
 */
function openMemEditor(memId, charId) {
  return new Promise(async (resolve) => {
    const all = await mem.list(charId);
    const m = all.find(x => x.id === memId);
    if (!m) { resolve(false); return; }
    const isEvent = m.kind === 'event' && typeof m.untilDay === 'number';
    const modal = $('modal');
    $('modal-title').textContent = '修改这条记忆';
    // 类型 / 槽位 / 作用域（记忆 OS §7）：这三样决定「这条算不算同一个槽位的新说法」，
    // 只给正文和期限的话，用户改不动"她现在是这么认为的"这件事本身。
    const kindOpts = MEMORY_KINDS.map(k =>
      '<option value="' + esc(k) + '"' + (String(m.kind || 'fact') === k ? ' selected' : '') + '>'
      + esc(MEMORY_KIND_NAME[k] || k) + '</option>').join('');
    // ⚠️ v0.5.3（评审 P0-6）：手动记的「只在小说里」是个死选项 —— 它需要 sourceSceneId
    //    才生效，而手动添加时根本不知道在哪一场，选了永远不会被注入。
    //    只有【已经有】scene 作用域的记忆（小说场记写进来的）才把这个选项照实显示，
    //    否则编辑时会把它静默改成「一直算数」。
    const scopeList = MEMORY_SCOPES.filter(s => s !== 'scene' || String(m.scope || '') === 'scene');
    const scopeOpts = scopeList.map(s =>
      '<option value="' + esc(s) + '"' + (String(m.scope || 'character') === s ? ' selected' : '') + '>'
      + esc(MEMORY_SCOPE_NAME[s] || s) + '</option>').join('');
    // 原话摆最上面（v0.5.3.7 修主客对调）：这条是从哪句话改出来的。
    // 改正文的时候最容易把「我」和「你」调个个儿，手上有个原话就不会。
    const qEdit = String((m && m.quote) || '').replace(/\s+/g, ' ').trim();
    $('modal-text').innerHTML =
      (qEdit ? '<p class="hint-text" style="margin:0 0 8px">' + esc(tt('角色当时的原话：')) + '「' + esc(qEdit) + '」</p>' : '')
      + '<p><textarea id="mem-edit-text" rows="4" style="width:100%;resize:vertical"></textarea></p>'
      + '<p style="margin-top:10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">'
      + '<select id="mem-edit-kind" style="flex:1 1 46%">' + kindOpts + '</select>'
      + '<select id="mem-edit-scope" style="flex:1 1 46%">' + scopeOpts + '</select></p>'
      + '<p style="margin-top:8px"><input type="text" id="mem-edit-key" style="width:100%"'
      + ' placeholder="' + esc(tt('槽位，比如 identity.job，可留空')) + '" value="' + esc(m.key || '') + '"></p>'
      + '<p class="hint-text" style="margin-top:-6px">同一槽位的新说法会顶掉旧的（旧的留着能恢复）。留空 = 不归槽，照样注入。</p>'
      + '<p style="margin-top:10px"><label style="display:flex;gap:8px;align-items:center">'
      + '<input type="checkbox" id="mem-edit-hasexp"' + (isEvent ? ' checked' : '') + '>'
      + '<span>在某一天之后不再记着</span></label></p>'
      + '<p id="mem-edit-exprow" style="margin-top:6px;' + (isEvent ? '' : 'display:none') + '">'
      + '第 <input type="number" id="mem-edit-exp" min="1" max="' + DAY_MAX + '" style="width:104px" value="' + (isEvent ? m.untilDay : '') + '"> 天之后不再记着</p>'
      // 开了时间细化才让填"几点"（精确到分钟）
      + (S.clockDetail
          ? '<p id="mem-edit-hourrow" style="margin-top:6px;' + (isEvent ? '' : 'display:none') + '">'
            + '到 <input type="number" id="mem-edit-hour" min="0" max="23" style="width:70px" value="' + (typeof m.untilHour === 'number' ? m.untilHour : '') + '" placeholder="' + esc(tt('时')) + '">'
            + ' : <input type="number" id="mem-edit-min" min="0" max="59" style="width:70px" value="' + (typeof m.untilMinute === 'number' ? m.untilMinute : '') + '" placeholder="' + esc(tt('分')) + '">'
            + ' 为止（留空 = 那一天过完）</p>'
          : '');
    $('modal-ok').textContent = '保存';
    modal.classList.remove('hidden');
    const ta = $('mem-edit-text');
    ta.value = m.text;
    $('mem-edit-hasexp').onchange = (e) => {
      const show = e.target.checked ? '' : 'none';
      $('mem-edit-exprow').style.display = show;
      const hr = $('mem-edit-hourrow');
      if (hr) hr.style.display = show;
    };
    const done = (v) => {
      modal.classList.add('hidden');
      $('modal-ok').onclick = null;
      $('modal-cancel').onclick = null;
      resolve(v);
    };
    $('modal-ok').onclick = () => done(true);
    $('modal-cancel').onclick = () => done(false);
  });
}

/** 把弹窗里填的东西写回库 */
async function saveMemEdit(memId, charId) {
  const all = await mem.list(charId);
  const m = all.find(x => x.id === memId);
  if (!m) return false;
  const text = ($('mem-edit-text')?.value || '').trim() || m.text;
  const useExp = !!$('mem-edit-hasexp')?.checked;
  // ⚠️ 必须拿【取整之后】的值判（v0.3.1 复查修）。
  //
  // 原来写的是 isFinite(n) && n > 0，判的是【取整前】的输入 —— 于是手输 0.5
  // 过得去，Math.floor(0.5) 却是 0。而 untilDay:0 不是"没有限期"（那是 null）：
  // memExpireMin 会算出「第 0 天 23:59」= 1439 分钟，任何一天的 nowMin 都 ≥ 1440，
  // 所以下一条消息触发的时效清理会立刻把它删掉 —— 用户只看到"她忘了"。
  // 输入框上写着 min="1"，但 min 只拦 spinner，手输照样能填 0.5。
  const expRaw = Number($('mem-edit-exp')?.value);
  const expDay = isFinite(expRaw) ? Math.floor(expRaw) : NaN;
  const untilDay = useExp && expDay >= 1 ? expDay : null;
  // 小时/分钟：只有开了时间细化、且有时限时才存。留空 = 那一天过完才过期（老行为）
  let untilHour = null, untilMinute = 0;
  if (untilDay !== null && S.clockDetail) {
    const hEl = $('mem-edit-hour'), mEl = $('mem-edit-min');
    const hv = Number(hEl?.value), mv = Number(mEl?.value);
    if (hEl && hEl.value.trim() !== '' && isFinite(hv)) {
      untilHour = Math.min(23, Math.max(0, Math.floor(hv)));
      untilMinute = (mEl && mEl.value.trim() !== '' && isFinite(mv)) ? Math.min(59, Math.max(0, Math.floor(mv))) : 0;
    }
  }
  // 类型 / 作用域 / 槽位（记忆 OS §7）。这三样必须能改，否则用户看见一条
  // 「她以为」记错了，只能删掉重加 —— 而删掉会丢来源和日期。
  const kindRaw = String($('mem-edit-kind')?.value || '');
  const scopeRaw = String($('mem-edit-scope')?.value || '');
  const keyRaw = String($('mem-edit-key')?.value || '').trim();
  let kind = MEMORY_KINDS.includes(kindRaw) ? kindRaw
    : (MEMORY_KINDS.includes(m.kind) ? m.kind : 'fact');
  const scope = MEMORY_SCOPES.includes(scopeRaw) ? scopeRaw : (m.scope || 'character');
  const key = memoryKey(keyRaw);
  // 槽位名不认【不能静默清空】（§11「没有静默改 key」）：先问一句再存。
  if (keyRaw && !key) {
    const go = await confirmBox('这个槽位名不认',
      '<p>槽位要用 <code>identity</code> / <code>location</code> / <code>body</code> / <code>relationship</code>'
      + ' / <code>address</code> / <code>goal</code> / <code>item</code> / <code>belief</code> 开头，'
      + '后面跟一个名字，比如 <code>identity.job</code>。</p>'
      + '<p>存下来会变成「没归槽」—— 照样注入，但不参与自动取代。</p>', '就这样存');
    if (!go) return false;
  }
  // 「有有效期 → event」这条老规则只对 fact/event 成立。
  // belief / goal / relationship / item / state 是【语义类型】，不能被
  // 「到某天不算数」改写成 fact —— 那会让她以为的事编辑一下就变成事实。
  if (!['belief', 'goal', 'relationship', 'item', 'state'].includes(kind)) {
    kind = untilDay === null ? 'fact' : 'event';
  }
  // 改了槽位或类型 → 重跑一遍冲突检查（§7「改 key 后重跑冲突检查」）。
  // 不提前说一声的话，点「保存」这一下会静默把另一条顶成「已被取代」。
  if (key && (key !== memoryKey(m.key) || kind !== String(m.kind || 'fact')) && isActiveMemory(m)) {
    const clash = all.find(x => x && x.id !== m.id && isActiveMemory(x)
      && memoryKey(x.key) === key
      && String(x.kind || 'fact') === kind
      && String(x.subject || 'char') === String(m.subject || 'char'));
    if (clash) {
      const go = await confirmBox('这个槽位已经有说法了',
        '<p>「' + esc(String(clash.text || '').slice(0, 80)) + '」现在是生效的那条。</p>'
        + '<p>存下来会把它标成「已被取代」—— 不删，随时能恢复。</p>', '顶掉它');
      if (!go) return false;
    }
  }
  await mem.add({ ...m, text, kind, scope, key,
                  untilDay, untilHour, untilMinute, ts: m.ts });
  return true;
}

/**
 * 把一条被取代的旧说法恢复成生效（v0.5.1.1）。
 *
 * 同时把当时顶掉它的那条标回 superseded —— 一个槽位在同一时刻只能有一个说法成立，
 * 两条都 active 就又回到"她同时在两个状态里挑"的老毛病。
 */
async function restoreMemory(id, charId) {
  const all = await mem.list(charId);
  const m = all.find(x => x && x.id === id);
  if (!m) return false;
  // WARN 同槽位已经有生效的说法时必须先问一句（v0.5.2.2，外部评审 P1-1 / 规格 6.2）。
  // 原来直接 mem.add 恢复：那一句会跑冲突计划，当场把当前 active 顶掉，
  // 用户点恢复的时候并不知道自己正在让另一条失效。
  const key = memoryKey(m.key);
  const cur = key ? all.find(x => x && x.id !== m.id && isActiveMemory(x)
    && memoryKey(x.key) === key
    && String(x.kind || 'fact') === String(m.kind || 'fact')
    && String(x.subject || 'char') === String(m.subject || 'char')
    && String(x.scope || 'character') === String(m.scope || 'character')
    && ((x.mine === true) === (m.mine === true))) : null;
  if (cur) {
    const go = await confirmBox('这个槽位已经有说法了',
      '现在生效的是：「' + String(cur.text).slice(0, 60) + '」' + '\n' + '\n' + '恢复这一条会把它标成「已被取代」—— 不删，随时能再恢复回来。',
      '恢复并顶掉它');
    if (!go) return false;
  }
  const by = all.find(x => x && x.id === m.supersededBy);
  if (by && by.status !== 'superseded') {
    await mem.add({ ...by, status: 'superseded', supersededBy: m.id,
                    supersededDay: typeof m.day === 'number' ? m.day : null, supersededAt: Date.now() });
  }
  // 恢复一条【过期】的记忆时必须把限期一起清掉（v0.5.1.1）：
  // untilDay 还留着的话，下一轮 pruneMemories 立刻又把它标回 expired ——
  // 用户点了"恢复"、看着它变回正常，再发一句话又变灰了。
  // 语义上也说得通：既然要它回来，就是"从现在起一直记着"。
  // WARN 但不再顺手把 kind 改成 fact（v0.5.2.2，外部评审 P1-1）。
  // 原来那句 rev.kind = 'fact' 干了两件坏事：丢掉状态语义，
  // 又因为 kind 不同而不再和当前 active 的 state 互相取代 ——
  // 于是同槽两条同时 active、同时注入，检查器里两条都亮着。
  const rev = { ...m, status: 'active', supersededBy: null, supersededDay: null, supersededAt: 0,
                deletedAt: null, expiredBy: null, expiredDay: null, expiredAt: 0 };
  if (String(m.status || '') === 'expired') {
    rev.untilDay = null; rev.untilHour = null; rev.untilMinute = null;
  }
  await mem.add(rev);
  return true;
}

/**
 * 记忆回链：这条是从哪几句里抽出来的（v0.5.1.1）。
 *
 * 只用存下来的 sourceMsgIds 查原文，不发请求、不花 token。
 * 目的是让他能判断"她是真记得，还是在编"—— 在这之前，记忆页只有一句结论，
 * 没有任何东西能对上原文。
 */
async function showMemSources(id, charId) {
  const m = (await mem.list(charId)).find(x => x && x.id === id);
  if (!m) return;
  const ids = new Set(Array.isArray(m.sourceMsgIds) ? m.sourceMsgIds : []);
  let picked = [];
  if (ids.size) {
    try { picked = (await msgs.list(charId, 0, true)).filter(x => x && ids.has(x.id)); } catch { picked = []; }
  }
  picked.sort((a, b) => (a.ts || 0) - (b.ts || 0));
  const body = picked.length
    ? '<p class="hint-text">按时间顺序，她是下面这几句里记下的。原文改不了，但你能看出她记对没有。</p>'
      + picked.map(x => {
          const day = x.story && typeof x.story.day === 'number' ? x.story.day : null;
          const who = x.role === 'user' ? '你说的' : (x.who ? String(x.who) + '说的' : '她说的');
          // v0.5.3.2（清单 §7.1「每条记忆能点回原话」）：光看摘出来的 400 字还不够 ——
          // 得能跳回那句话在聊天里的位置，才说得上"核对过"。
          return '<div class="mem-src"><div class="mh">' + esc(who)
            + (day ? ' · 第 ' + day + ' 天' : '')
            + '</div><div class="mb">' + esc(String(x.content || '').slice(0, 400)) + '</div>'
            + '<button class="mem-src-go" data-src="' + esc(x.id) + '">' + esc(tt('回聊天里看这句')) + '</button></div>';
        }).join('')
    : '<p class="hint-text">这条没有来源记录。要么是旧版本记下的，要么是整理/导入之后剩下来的 —— 那时候还没存来源。</p>';
  await infoBox('这条记忆从哪来', body, (root, close) => {
    root.querySelectorAll('.mem-src-go').forEach(b => {
      b.onclick = async () => {
        close();
        // 记忆页看的是"任意一个角色"，聊天屏显示的是"当前那个" —— 不是同一个就先切过去，
        // 否则 jumpToMsg 找不到元素只会说一句「那条已经不在这一屏」。
        if (charId && charId !== curCharId) {
          try { await selectChar(charId); } catch { /* 切不过去就按找不到处理 */ }
        }
        try { showView('chat'); } catch { /* 老路径没有这个视图就留在原地 */ }
        jumpToMsg(b.dataset.src);
      };
    });
  });
}

/**
 * 按句子切开一条长记忆（记忆 OS §7 拆分）。
 *
 * 只在【用户点「拆」】时跑，不自动跑 —— 自动拆一句错的话，
 * 用户要一条条去改；不拆只是"她一次全倒出来"。两害相权，宁可不拆。
 */
function splitSentences(text) {
  return String(text || '')
    .replace(/\r/g, '')
    .split(/(?<=[。！？!?；;])|\n+/)
    .map(s => s.trim())
    .filter(Boolean);
}

/**
 * 把一条旧 blob 拆成几条原子记忆（记忆 OS §7）。
 *
 * 两条硬规则：
 *   ① 拆出来的每条【槽位一律清空】。留着原 key 的话，同 key 同 kind 的新条
 *      会互相取代 —— 拆五条只剩一条，比不拆还糟。
 *   ② 原条标 superseded 而不是删。拆错了能恢复，也还看得见"原来是哪一条"。
 */
async function splitMemory(id, charId) {
  const all = await mem.list(charId);
  const m = all.find(x => x && x.id === id);
  if (!m) { toast('这条记忆找不到了', 1800); return false; }
  const parts = splitSentences(m.text);
  const modal = $('modal');
  $('modal-title').textContent = '拆成几条';
  $('modal-text').innerHTML =
    '<p class="hint-text">一行一条，一条只说一件事。改完点保存 —— 原来那条会标成「已被取代」，随时能恢复。</p>'
    + '<p><textarea id="mem-split-text" rows="9" style="width:100%;resize:vertical"></textarea></p>'
    + '<p class="hint-text" id="mem-split-n"></p>';
  $('modal-ok').textContent = '保存';
  modal.classList.remove('hidden');
  const ta = $('mem-split-text');
  ta.value = parts.join('\n');
  const cntEl = $('mem-split-n');
  const refresh = () => {
    const n = ta.value.split('\n').map(s => s.trim()).filter(Boolean).length;
    cntEl.textContent = n + ' 条';
  };
  ta.addEventListener('input', refresh);
  refresh();
  const ok = await new Promise((resolve) => {
    const done = (v) => {
      modal.classList.add('hidden');
      $('modal-ok').onclick = null;
      $('modal-cancel').onclick = null;
      resolve(v);
    };
    $('modal-ok').onclick = () => done(true);
    $('modal-cancel').onclick = () => done(false);
  });
  if (!ok) return false;
  const lines = ta.value.split('\n').map(s => s.trim()).filter(Boolean);
  if (lines.length < 2) { toast('至少要有两条才叫拆开', 2000); return false; }
  for (const line of lines) {
    await mem.add({
      id: uid(), charId: m.charId, text: line,
      kind: m.kind || 'fact', key: '',      // ← 见上面 ①
      scope: m.scope || 'character', subject: m.subject || 'char',
      who: m.who || '', quote: '', sourceKind: m.sourceKind || 'manual',
      sourceMsgIds: Array.isArray(m.sourceMsgIds) ? m.sourceMsgIds.slice() : [],
      sinceDay: m.sinceDay != null ? m.sinceDay : m.day,
      untilDay: m.untilDay != null ? m.untilDay : null, untilHour: m.untilHour, untilMinute: m.untilMinute,
      freq: m.freq, mine: m.mine === true,
      status: MEMORY_STATUS.ACTIVE, legacy: false, needsSplit: false,
      ts: typeof m.ts === 'number' ? m.ts : Date.now(), day: m.day,
    });
  }
  await mem.mark(m.id, { status: MEMORY_STATUS.SUPERSEDED, supersededAt: Date.now(), legacy: false, needsSplit: false });
  toast('拆成了 ' + lines.length + ' 条', 2000);
  return true;
}

/**
 * 绑定一批记忆条目的交互：✕ 删除、点内容弹窗修改、来源、恢复。
 * 回调 after() 用来让调用方重绘自己那一块。
 *
 * ⚠️ 来源和恢复都要 stopPropagation：它们是 .mem-item.tap 里的子元素，
 *    不拦的话点一下会连带打开"修改这条记忆"弹窗。
 */
function bindMemItems(box, charId, after) {
  box.querySelectorAll('[data-cdel]').forEach(b => b.onclick = async (e) => {
    e.stopPropagation();                 // 别连带触发"点开编辑"
    // 软删（v0.5.2.2，外部评审 P0-3）：db.js 的 mem.del 注释写着「界面上的删除按钮
    // 一律走 softDel」，这里却调了物理删 —— 手滑一次这条记忆永久消失，
    // 「已删除 / 恢复 / 30 天」那套设计在这条路径上完全不生效。
    const ok = await confirmBox('删掉这条记忆？',
      '它不再进提示词，但不会立刻消失 —— 在「已删除」里还能恢复。', '删掉');
    if (!ok) return;
    await mem.softDel(b.dataset.cdel);
    await after();
  });
  box.querySelectorAll('[data-restore]').forEach(b => b.onclick = async (e) => {
    e.stopPropagation();
    const ok = await restoreMemory(b.dataset.restore, charId);
    await after();
    toast(ok ? '已恢复这条说法' : '这条记忆找不到了', 2000);
  });
  box.querySelectorAll('[data-src]').forEach(el => el.onclick = async (e) => {
    e.stopPropagation();
    await showMemSources(el.dataset.src, charId);
  });
  // 拆分（记忆 OS §7）：旧 blob 里装着好几件事，用户点「拆」才进编辑态，不自动切。
  box.querySelectorAll('[data-split]').forEach(b => b.onclick = async (e) => {
    e.stopPropagation();
    const did = await splitMemory(b.dataset.split, charId);
    if (did) await after();
  });
  // 收件箱（记忆 OS §4.3）：模型自己落进来的"不够确定"的条目，收下才进提示词。
  box.querySelectorAll('[data-accept]').forEach(b => b.onclick = async (e) => {
    e.stopPropagation();
    const aid = b.dataset.accept;
    const dm = (await mem.list(charId)).find(x => x && x.id === aid);
    // WARN 走 mem.add 而不是 mem.mark（v0.5.2.2，外部评审 P1-6）：
    // mark 只改状态、不跑冲突计划。草稿躺着的这段时间里如果已经写进了同槽位的
    // 新说法，收下之后同槽两条 active，检查器同时显示、提示词同时注入。
    // 而 mem.add 现在只在生效的写入上跑计划（P0-1），正好该它上场。
    // v0.5.4.4：收下 = 用户看过了、认这一条，复核标记要一起清掉。
    // 不清的话，下次同样的内容再被写一遍，重复守卫会拿这条旧标记把它又打回收件箱。
    if (dm) await mem.add({ ...dm, status: MEMORY_STATUS.ACTIVE, memReviewWhy: '' });
    else await mem.mark(aid, { status: MEMORY_STATUS.ACTIVE, memReviewWhy: '' });
    await after();
    toast('收下了，下一轮起角色会记得', 2000);
  });
  box.querySelectorAll('[data-reject]').forEach(b => b.onclick = async (e) => {
    e.stopPropagation();
    await mem.softDel(b.dataset.reject);
    await after();
    toast('没记这条（在「已删除」里还能撤回）', 2200);
  });
  box.querySelectorAll('.mem-item.tap').forEach(el => el.onclick = async () => {
    // WARN 死记录（已被取代 / 已过期 / 已删除）也允许打开编辑，但保存后必须说清楚
    // （v0.5.2.2，外部评审 P1-7）：用户改完以为好了，其实改的是一条不生效的旧记录。
    const dead = el.classList.contains('sup');
    const ok = await openMemEditor(el.dataset.mid, charId);
    if (!ok) return;
    const saved = await saveMemEdit(el.dataset.mid, charId);
    await after();
    if (!saved) return;
    toast(dead ? '已保存 —— 不过这条已经不生效了，想让它重新算数得点「恢复」' : '已保存', dead ? 3600 : 1600);
  });
  // 时间线视图的行没有 .mem-item 的外壳（那是卡片样式），单独绑一条同样的"点开改"
  box.querySelectorAll('[data-tlmid]').forEach(el => el.onclick = async () => {
    const ok = await openMemEditor(el.dataset.tlmid, charId);
    if (!ok) return;
    const saved = await saveMemEdit(el.dataset.tlmid, charId);
    await after();
    if (saved) toast('已保存', 1600);
  });
}

async function renderCharMem(charId) {
  const listEl = $('e-mem-list');
  if (!listEl) return;
  const id = charId || editingId;
  const cnt = $('e-mem-count');

  if (!id) {
    // 还没保存过的新角色：记忆要等存下来才有归属
    if (cnt) cnt.textContent = '还没有';
    listEl.innerHTML = '<div class="sys-line">先保存这个角色，之后角色记住的事会出现在这里。</div>';
    return;
  }

  const items = await mem.list(id);
  // 这期间用户可能已经点开了别的角色（#e-mem-list 是全局唯一节点，所有角色共用）。
  // 不校验的话，A 的结果会写进"标题已经是 B"的页面里，用户对着 B 的界面删 A 的记忆。
  if (id !== editingId) return;
  items.sort((a, b) => (a.ts || 0) - (b.ts || 0));
  if (cnt) cnt.textContent = items.length ? `${items.length} 条` : '还没有';

  if (!items.length) {
    listEl.innerHTML = '<div class="sys-line">角色还没记住什么。开着长期记忆，角色会自己攒；也可以在下面手动加。</div>';
    return;
  }
  listEl.innerHTML = items.map(m => memItemHtml(m)).join('');
  bindMemItems(listEl, id, () => renderCharMem(editingId));
}

// ================= 外貌（她此刻的样子）=================

/**
 * 识图 → 生成外貌描述（追加到外貌框用）。
 *
 * ⚠️ 只让它【描述穿什么】，不让它【猜这是谁】：
 * 模型认角色经常认错，一旦认错，错的就不只是这一句，而是污染整个外貌字段。
 * 描述衣服/发型/配饰是它的强项，准确率高得多。
 *
 * 也不写背景、剧情、表情心理——那些不属于"她此刻的样子"。
 */
async function describeAppearance(dataUrl) {
  const out = await onceChat({
    purpose: 'vision', charId: curCharId,   // R45 用量账本
    apiKey: S.apiKey, baseUrl: S.baseUrl, provider: S.provider, model: S.visionModel || S.model,
    temperature: 0.2,
    maxTokens: 400,
    messages: [
      { role: 'system', content:
        '你是一个服装与外貌描写的助手。看图，只描述图中人物的【外在特征】。\n\n'
        + '【只写这些】\n'
        + '· 服装：款式、颜色、长短\n'
        + '· 头发：发色、发型、有没有系发饰\n'
        + '· 配饰：帽子、伞、饰品、随身物品\n'
        + '· 整体风格（一到两字概括，比如端庄、活泼、神秘）\n\n'
        + '【绝对不要写】\n'
        + '· 不要猜人物身份或名字（不要说"这是某某"）\n'
        + '· 不要写背景、场景、光线、天气\n'
        + '· 不要写表情、情绪、心理活动\n'
        + '· 不要评价好不好看\n\n'
        + '【格式】\n'
        + '用中文，3-5 行短句，每行一件事，不要编号不要标题。\n'
        + '总字数控制在 60 字以内——这是给聊天用的速记，不是作文。\n'
        + '直接输出内容，不要开场白。' },
      { role: 'user', content: '请描述这张图里人物的外在特征。', images: [dataUrl] }
    ]
  });
  return String(out || '').trim();
}

/** 更新外貌的字数显示 + 折叠头摘要 */
function refreshLookCount() {
  const box = $('e-look');
  if (!box) return;
  const n = (box.value || '').trim().length;
  const cnt = $('e-look-count');
  if (cnt) {
    cnt.textContent = n ? n + ' 字 · 建议 20-50 字' : '还没写';
    // 超出建议范围给个颜色提示，但不阻止输入
    cnt.style.color = (n > 0 && (n < 10 || n > 80)) ? 'var(--danger)' : '';
  }
  const brief = $('look-brief');
  if (brief) brief.textContent = n ? n + ' 字' : '未填';
}

/** 把识图结果追加到外貌框末尾（另起一行），不覆盖已经写的 */
function appendLook(text) {
  const box = $('e-look');
  if (!box) return;
  const cur = box.value.replace(/\s+$/, '');
  box.value = cur ? cur + '\n' + text : text;
  refreshLookCount();
}

/**
 * 记忆管理：三层结构
 *   第 1 层「已记住的事」（在 index.html 里，静态的折叠头）
 *   第 2 层 人物卡片 —— 点开某个人
 *   第 3 层 那个人的记忆列表 —— 可以逐条删，也可以自己加
 *
 * 记忆按 charId 分开存，所以这里先分组再渲染。
 * 已经展开的人（_memOpen）、以及每个人里面正在输入的内容（_memDraft），
 * 都记在外面 —— 否则删一条就会整块重绘，把人家展开的、打了一半的字全弄没。
 */
let _memOpen = new Set();     // 展开了哪些角色（存 charId）
let _memDraft = {};           // charId -> 还没提交的输入内容
// 记忆管理两种看法（v0.5.1.1）：列表按人分组，时间线按剧情天数排队。
// 时间线只排【有天数的】条目 —— 没记过天的是老数据，排进去只会挤在最前面造谣。
let _memView = 'list';
// 「她以为」要不要一起摆出来（记忆 OS §7.2）。默认关：
// 一屏全是推断的话，用户拿它当事实去纠正她，越纠越乱。
let _memBelief = false;

/** 时间线视图：把每个角色的事件型记忆按剧情天数升序排成一条线 */
function memTimelineHtml(items) {
  const rows = (items || []).filter(m => m && memoryDay(m.day));
  if (!rows.length) return '<div class="sys-line">这个人还没有带天数的事件。事件型记忆会记下是第几天发生的。</div>';
  rows.sort((a, b) => memoryDay(a.day) - memoryDay(b.day) || (a.ts || 0) - (b.ts || 0));
  return '<div class="tl">' + rows.map(m => {
    const gone = String(m.status || '') === 'expired';
    const hat = String(m.status || '') === 'superseded';
    const kind = m.kind === 'event' ? '事件' : '事实';
    return '<div class="tl-row' + (gone || hat ? ' dead' : '') + '" data-tlmid="' + esc(m.id) + '">'
      + '<span class="tl-d">第 ' + memoryDay(m.day) + ' 天</span>'
      + '<div class="tl-b">' + esc(m.text)
      + '<span class="tl-k">' + kind + (gone ? ' · 已过期' : (hat ? ' · 已被取代' : '')) + '</span>'
      + '</div></div>';
  }).join('') + '</div>';
}


/**
 * 槽位（key）的中文名（记忆 OS §7.2 事实卡视图）。
 *
 * key 是【槽位不是标签】：同一个槽位上只能有一条 active，
 * 新说法顶掉旧说法。所以界面必须按槽位分组，用户才能看见
 * "她现在是这么认为的 / 她以前是那么认为的"。
 */
const KEY_HEAD_NAME = {
  identity: '身份', location: '地方', body: '身体', relationship: '关系',
  address: '称呼', goal: '打算', item: '东西', belief: '角色以为',
};
const KEY_FULL_NAME = {
  // 槽位名去人称（0.5.9.5）：原来全是「他…」「她…」—— 同时假设了用户是男的、角色是女的。
  // 这几个只在事实卡的 UI 上用（memKeyLabel），不进提示词，所以可以直接改成中性短句。
  // ⚠️ 跟上面 KEY_HEAD_NAME 的 'belief: 角色以为' 是同一条原则：那次只改了一个，其余没跟上。
  'identity.job': '做什么的', 'identity.name': '叫什么', 'identity.age': '多大',
  'location.home': '住哪', 'location.current': '此刻在哪', 'location.work': '在哪上班',
  'body.state': '身体怎么样',
  'relationship.user_char': '双方算什么',
  'address.user': '怎么称呼',
  'goal.current': '角色眼下想做什么',
};
function memKeyLabel(key) {
  const k = String(key || '');
  // ⚠️ 一律走 tt()：这些是界面上的字，英文模式下必须跟着翻译。
  //    以前直接返回中文，英文用户看到的就是中文槽位名（e2e-i18n 抓到过）。
  if (!k) return tt('没归槽的');
  if (KEY_FULL_NAME[k]) return tt(KEY_FULL_NAME[k]);
  // 老的中文白名单 key（职业/住处/关系…）本来就是人话，原样用
  if (!k.includes('.')) return k;
  const [head, tail] = k.split('.');
  return tt(KEY_HEAD_NAME[head] || head) + (tail ? ' · ' + tail : '');
}

/**
 * 事实卡视图：按槽位分组，当前说法 + 前任说法 + （可选）她以为的。
 *
 * 为什么单开一个视图而不是并进「按人看」：按人看是"她记了什么"，
 * 事实卡问的是"她现在认为什么" —— 同一个槽位的旧说法必须紧挨着当前说法，
 * 否则用户看到的永远是十几条并列的记忆，分不出哪条还算数。
 *
 * @param {Array} items 某个角色的全部记忆
 * @param {boolean} showBelief 是否把「她以为」一起摆出来
 */
function memKeyCardsHtml(items, showBelief) {
  // 已删除的不进事实卡（它在「已删除」筛选和收件箱里能找回来）
  const live = (items || []).filter(m => m && String(m.status || '') !== 'deleted');
  if (!live.length) return '<div class="sys-line">角色还没记住什么。</div>';
  const byKey = new Map();
  for (const m of live) {
    const k = memoryKey(m.key) || '';
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(m);
  }
  // 有槽位的排前面（按名字稳定排序），没归槽的殿后 —— 它们全是自动提炼出来的，
  // 排前面会把这屏塞满，而用户点进事实卡是想看"关键的那几条"。
  // (a ? 0 : 1) - (b ? 0 : 1) 而不是 (!a - !b)：布尔减法在 tsc 眼里不是算术，会报 TS2362。
  const keys = [...byKey.keys()].sort((a, b) => (a ? 0 : 1) - (b ? 0 : 1) || a.localeCompare(b));
  let html = '';
  for (const k of keys) {
    const arr = byKey.get(k);
    const beliefs = arr.filter(m => m.kind === 'belief');
    const facts = arr.filter(m => m.kind !== 'belief');
    const cur = facts.filter(m => isActiveMemory(m));
    const old = facts.filter(m => !isActiveMemory(m));
    const showB = !!showBelief && beliefs.length > 0;
    if (!cur.length && !old.length && !showB) continue;
    html += '<div class="mem-keycard' + (k ? '' : ' nokey') + '">'
      + '<div class="mem-key-h">' + esc(memKeyLabel(k))
      + (k ? '<i>' + esc(k) + '</i>' : '<i>模型没归槽，不会自动顶替</i>') + '</div>';
    html += cur.length
      ? cur.map(m => memItemHtml(m)).join('')
      : '<div class="sys-line">这一条现在没有在用的说法。</div>';
    if (showB) html += '<div class="mem-sub">角色以为（不一定真）</div>' + beliefs.map(m => memItemHtml(m)).join('');
    if (old.length) {
      html += '<details class="mem-old"><summary>以前的说法（' + old.length + '）</summary>'
        + old.map(m => memItemHtml(m)).join('') + '</details>';
    }
    html += '</div>';
  }
  return html;
}

/** 群记忆：按"谁记得的"分组（v0.4.1.4）。没有 who 的是全群共识。 */
function memBodyByWho(items) {
  const cons = items.filter(m => m && !m.who);
  const map = new Map();
  for (const m of items) {
    if (!m || !m.who) continue;
    if (!map.has(m.who)) map.set(m.who, []);
    map.get(m.who).push(m);
  }
  let html = '';
  for (const [wid, arr] of map) {
    const c = allChars.find(x => x.id === wid);
    html += '<div class="mem-sub">「' + esc(c ? c.name : '已经不在群里的人') + '」记得的</div>'
      + arr.map(m => memItemHtml(m)).join('');
  }
  if (cons.length) html += '<div class="mem-sub">这个群里大家都知道的事</div>' + cons.map(m => memItemHtml(m)).join('');
  return html || '<div class="sys-line">角色还没记住什么。</div>';
}

async function renderMem() {
  const all = await mem.all();
  const cs = await chars.all();
  const box = $('mem-groups');
  if (!box) return;

  // 视图切换（v0.5.1.1）：按钮是 index.html 里的静态节点，用 onclick 赋值而不是
  // addEventListener —— renderMem 每删一条就重跑一次，监听器会越叠越多。
  const vbL = $('mem-view-list'), vbT = $('mem-view-time'), vbI = $('mem-view-inbox'), vbK = $('mem-view-key');
  if (vbL && vbT) {
    vbL.classList.toggle('on', _memView === 'list');
    vbT.classList.toggle('on', _memView === 'time');
    if (vbI) vbI.classList.toggle('on', _memView === 'inbox');
    if (vbK) vbK.classList.toggle('on', _memView === 'key');
    vbL.onclick = () => { if (_memView !== 'list') { _memView = 'list'; renderMem(); } };
    vbT.onclick = () => { if (_memView !== 'time') { _memView = 'time'; renderMem(); } };
    if (vbI) vbI.onclick = () => { if (_memView !== 'inbox') { _memView = 'inbox'; renderMem(); } };
    if (vbK) vbK.onclick = () => { if (_memView !== 'key') { _memView = 'key'; renderMem(); } };
  }
  // 「她以为」开关只在事实卡视图里露出来（其它视图没有这个维度，
  // 摆在那儿只会让人以为它能筛别的东西）。
  {
    const sw = $('mem-belief-sw'), swIn = $('mem-belief-on');
    if (sw) sw.classList.toggle('hidden', _memView !== 'key');
    if (swIn && !swIn.onchange) {
      swIn.checked = _memBelief;
      swIn.onchange = () => { _memBelief = !!swIn.checked; renderMem(); };
    }
  }
  // 待确认的数字挂在「收件箱」那个按钮上（记忆 OS §4.3）。
  // 不做弹窗、不打断 —— 攒着，用户想看的时候点进来。
  {
    const nEl = $('mem-inbox-n');
    const draftN = all.filter(m => m && m.status === 'draft').length;
    if (nEl) {
      nEl.textContent = draftN ? String(draftN) : '';
      nEl.classList.toggle('hidden', !draftN);
    }
  }

  const cnt = $('mem-count');
  if (cnt) {
    const owners = new Set(all.map(m => m.charId)).size;
    cnt.textContent = all.length ? `${all.length} 条 · ${owners} 人` : '还没有';
  }

  // 按角色分组。列表里已经不存在的角色（被删了）单独拎出来放最后，
  // 免得他的记忆在界面上彻底消失、再也删不掉。
  const groups = cs.map(c => ({ id: c.id, name: c.name || '未命名', items: [] }));
  const byId = new Map(groups.map(g => [g.id, g]));
  const orphan = { id: '__orphan__', name: '已删除的角色', items: [] };
  for (const m of all) (byId.get(m.charId) || orphan).items.push(m);
  const list = orphan.items.length ? groups.concat([orphan]) : groups;

  // 角色可能已经被删了，把它从「已展开」和输入暂存里摘掉，免得越攒越多
  const alive = new Set(list.map(g => g.id));
  // 孤儿组用的是固定的 '__orphan__' 占位 id。它不跟着某个角色消失：
  // 孤儿记忆被删光后这个组就没了，但 id 还留在 _memOpen 里 ——
  // 下次再删角色产生新孤儿时，那个组会莫名其妙地默认展开。
  if (!orphan.items.length) { _memOpen.delete('__orphan__'); delete _memDraft['__orphan__']; }
  for (const id of [..._memOpen]) if (!alive.has(id)) _memOpen.delete(id);
  for (const id of Object.keys(_memDraft)) if (!alive.has(id)) delete _memDraft[id];

  if (!all.length) {
    box.innerHTML = '<div class="sys-line">还没记住什么。开着长期记忆，她会自己攒。</div>';
    return;
  }

  // ---- 收件箱视图（记忆 OS §4.3）----
  // 只看 status=draft 的条目。它们一条都不进提示词 —— 收下才进。
  // 这是"不每轮弹窗确认"和"不静默往她脑子里塞东西"之间唯一可行的折中。
  if (_memView === 'inbox') {
    const drafts = all.filter(m => m && m.status === 'draft');
    if (!drafts.length) {
      box.innerHTML = '<div class="sys-line">没有待确认的。她自动记下的都够确定，不用你操心。</div>';
      return;
    }
    const nameOf = (id) => (cs.find(c => c.id === id) || {}).name || '已删除的角色';
    const byCid = new Map();
    for (const m of drafts) {
      if (!byCid.has(m.charId)) byCid.set(m.charId, []);
      byCid.get(m.charId).push(m);
    }
    // v0.5.4.4：把「上次方向复核」的结果说出来。
    // 不给这个数，用户没法判断复核到底在跑、还是每次都超时走了退路（那样等于没做）。
    const rs = _lastMemReviewStat;
    const reviewLine = rs
      ? '<div class="sys-line">上次方向复核：看 ' + rs.total + ' 条，'
        + (rs.failed
            ? '没做成（' + esc(String(rs.msg || '').slice(0, 60)) + '），这批按正常写入'
            : '判 ' + rs.bad + ' 条方向可疑')
        + '</div>'
      : '';
    box.innerHTML = reviewLine
      + '<div class="sys-line">模型拿不准的先落在这儿，不进提示词。收下才会进角色的脑子。</div>'
      + [...byCid].map(([cid, items]) => '<div class="mem-group open" data-cid="' + esc(cid) + '">'
          + '<button class="fold-head sub" data-head="1"><span>' + esc(nameOf(cid)) + '</span>'
          + '<em class="fold-num">' + items.length + ' 条</em><i class="fold-arrow">▾</i></button>'
          + '<div class="fold-wrap open"><div class="fold-inner">'
          + items.map(m => memItemHtml(m)).join('') + '</div></div></div>').join('');
    box.querySelectorAll('.mem-group').forEach(gEl => {
      bindMemItems(gEl, gEl.dataset.cid, async () => { await renderMem(); await renderMemHealth(); });
    });
    return;
  }

  // 旧 blob 横幅（记忆 OS §3 / §7）：v2 之前一条里塞好几件事的记忆照常注入，
  // 但"一次全倒出来"正是她答非所问的来源。不阻塞、不弹窗，只在顶上提一句。
  const splitN = all.filter(m => m && isActiveMemory(m) && (m.legacy === true || m.needsSplit === true)).length;
  const banner = splitN
    ? '<div class="mem-banner"><span>有 ' + splitN + ' 条旧记忆里装着好几件事，她一次全倒出来容易串味。</span>'
      + '<button class="ghost-btn sm" id="mem-split-hint">怎么拆</button></div>'
    : '';
  box.innerHTML = banner + list.map(g => {
    const open = _memOpen.has(g.id);
    const n = g.items.length;
    const num = n ? `${n} 条` : '还没有';
    // 用共用的渲染（和角色页一致：内容在上，标签另起一行）
    //
    // ⚠️ 群聊的记忆再按【谁的视角】分一层（v0.4.1.4）。
    //    订正一处在复查清单里写错的判断：清单说"群的记忆没有任何界面能看"，
    //    其实 ⚙ → 记忆管理本来就按 charId 分组、群也在里面（群就是一条 characters 记录）。
    //    真正缺的是【按人分】这一层 —— 甲的私事和大家都知道的混在一起，
    //    而注入时它们已经分开了（persona.js 按 who 筛），界面必须跟着说清楚。
    const owner = cs.find(c => c.id === g.id);
    const body = (_memView === 'time')
      ? memTimelineHtml(g.items)
      : (_memView === 'key')
      ? memKeyCardsHtml(g.items, _memBelief)
      : ((owner && isGroup(owner) && g.items.some(m => m && m.who))
        ? memBodyByWho(g.items)
        : (g.items.map(m => memItemHtml(m)).join('') || '<div class="sys-line">角色还没记住什么。</div>'));
    return `<div class="mem-group${open ? ' open' : ''}" data-cid="${esc(g.id)}">`
      + `<button class="fold-head sub" data-head="1"><span>${esc(g.name)}</span>`
      + `<em class="fold-num">${num}</em><i class="fold-arrow">▾</i></button>`
      + `<div class="fold-wrap${open ? ' open' : ''}"><div class="fold-inner">`
      + body
      + `<div class="mem-add-row"><input type="text" data-inp="1" placeholder="给她加一条…" value="${esc(_memDraft[g.id] || '')}">`
      + `<button class="ghost-btn sm" data-add="1">加</button></div>`
      + `</div></div></div>`;
  }).join('');

  // 横幅上的「怎么拆」：展开第一个有旧 blob 的角色组，并滚到第一条带标记的。
  // 不新开视图 —— 拆是逐条的手工活，用户本来就要在那一条上点「拆」。
  const sh = $('mem-split-hint');
  if (sh) sh.onclick = () => {
    const first = all.find(m => m && isActiveMemory(m) && (m.legacy === true || m.needsSplit === true));
    if (!first) return;
    _memOpen.add(first.charId);
    renderMem().then(() => {
      const el = box.querySelector('.mem-item[data-mid="' + CSS.escape(first.id) + '"]');
      if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    });
  };

  // 逐条绑定：折叠、删、加、输入暂存
  box.querySelectorAll('.mem-group').forEach(gEl => {
    const cid = gEl.dataset.cid;
    const head = gEl.querySelector('[data-head]');
    const wrap = gEl.querySelector('.fold-wrap');

    head.onclick = () => {
      const open = wrap.classList.toggle('open');
      head.classList.toggle('open', open);
      gEl.classList.toggle('open', open);
      if (open) _memOpen.add(cid); else _memOpen.delete(cid);
    };

    // 用共用的绑定（删除 + 点开弹窗修改），和角色页保持一致
    // ⚠️ 删完要连【上方那三行「记忆健康」】一起重算（v0.3.1 复查修）。
    //    它显示「长期记忆 N 条」，而原来这里只调 renderMem()（只重绘下面这个列表）——
    //    于是删掉几条之后上面的 N 纹丝不动，用户以为没删掉；退出设置页再进才对。
    //    renderMemHealth 全项目只在 bindSettings 里被调过一次。
    bindMemItems(gEl, cid, async () => { await renderMem(); await renderMemHealth(); });

    const inp = gEl.querySelector('[data-inp]');
    inp.addEventListener('input', () => { _memDraft[cid] = inp.value; });
    const add = async () => {
      const txt = inp.value.trim();
      if (!txt) return;
      if (cid === '__orphan__') { toast('这个角色已经删掉了，没法再加'); return; }
      // mine:true = 这是你自己写的。整理记忆时要不要动它，由角色页那个开关决定。
      await mem.add({ id: uid(), charId: cid, text: txt, kind: 'fact', untilDay: null, mine: true, ts: Date.now() });
      _memDraft[cid] = '';
      await renderMem();
      const again = box.querySelector(`.mem-group[data-cid="${CSS.escape(cid)}"] [data-inp]`);
      if (again) again.focus();
    };
    gEl.querySelector('[data-add]').onclick = add;
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); add(); }
    });
  });
}

// 「已记住的事」自动跟着数据走（v0.5.2.3）。
//
// 这一段只在【展开时】和【用户自己操作完】才重绘，可是记忆真正变化的地方大多在它
// 看不见的时候（后台过期、自动整理、这一轮模型新抽出一条、群聊那边收下草稿）。
// 结果就是列表停在旧的条数和状态上 —— 偏偏这一段是折叠的，退出设置页再进来也不会
// 自动刷新，只能手动收起来再展开。db.js 每次写入成功都会广播 mem-changed，这里收着。
//
// 两条克制：
//   · 只在它【正展开着】的时候重绘。收着的时候下次展开本来就会渲染一次，白重绘一次
//     等于把用户刚滚到的位置和正在输入的焦点打断。
//   · 400ms 节流。一轮总结可能连着写好几条，一条一次重绘会把界面闪成幻灯片。
let _memRedrawT = 0;
window.addEventListener('mem-changed', () => {
  if (_memRedrawT) return;
  _memRedrawT = setTimeout(async () => {
    _memRedrawT = 0;
    const wrap = $('mem-wrap');
    if (!wrap || !wrap.classList.contains('open')) return;
    try { await renderMem(); await refreshMemOverflow(); } catch { /* 重绘失败不该冒泡到聊天 */ }
  }, 400);
});

// ================= 数据导入导出 =================
// ⚠️ v0.5.9.19：这张表【搬走了】—— 见 www/js/kvscope.js（R35 §三 A / D2）。
// 搬出去的理由不是「文件太大」，是同步要用同一套判断：
//   白名单原来只在 app.js 里服务备份，而同步核心（sync-core.js）碰不到它。
//   最省事的做法是复制一份过去 —— 于是同一个白名单在两个文件里各写一份，
//   改一处、另一处不动，谁都不会发现。那正是 R34 §四.2 的静默分叉。
// 现在 kvscope.js 导出 isBackupKey / isSyncKey / keepAvatar / BACKUP_KV_PREFIXES，本文件 import 用。
// 下面这段 WIPE_CHAT_PREFIXES 仍留在这里派生 —— 它只服务「清空聊天」，不服务备份和同步。

/** 清空聊天时要【一起】清掉的键（v0.5.0.2）。
 *  就是备份表去掉 arc：那几个全是「这段对话的记账」，对话没了它们毫无意义。
 *  剧情卡不一样 —— 它是【这段剧情】本身，清聊天不该顺手删掉用户手写的东西。 */
// ⚠️ v0.5.3.7：'hard:' 也要排掉。绝对指令是用户一个字一个字敲的，
//    不是这段对话产生的记账 —— 清空聊天（或换个分支重来）不该把他的指令一起删了。
// ⚠️ v0.5.7.3：'threads:' 也要排掉。伏笔台账是【整部作品】的线，不是这段对话的记账 ——
//    而且它跨场累积，清掉一段聊天把它一起删了，等于把前几场的伏笔全作废。
const WIPE_CHAT_PREFIXES = BACKUP_KV_PREFIXES.filter(p => p !== 'arc:' && p !== 'hard:' && p !== 'threads:');
// v0.5.3.2（清单 §3.5）：输入草稿随「清空聊天」一起清 —— 草稿就是这一轮没说出口的话，
// 对话都清空了，它再冒出来只会让人莫名其妙。
// ⚠️ 它【不进】备份表（BACKUP_KV_PREFIXES）：备份该还原「记得什么」，
//    不该把「上次在另一台手机打了一半的字」也搬过来。
WIPE_CHAT_PREFIXES.push('draft:');

// isBackupKey 原在这里，v0.5.9.19 搬到 www/js/kvscope.js（上方 import）。别再写回来 ——
// 两份白名单就是两份人工核对，那正是上一段说的事。

// ================= 角色卡（实验，v1.21.40）=================
// 解析、CRC、PNG chunk 全在 www/js/charcard.js；这里只管落库与写文件。

/**
 * 把一张解析好的卡片落成一个【新】角色（连同它自带的世界书）。
 *
 * 不做 id 重映射：卡片是外来数据，本来就不带本机 id，直接新建最省事，
 * 也避免和 applyImport 那套"换成设备后 id 对不上"的认领逻辑纠缠。
 */
/**
 * 卡里的"另外几项"（v0.4.2）。
 * V2 规范里 name/description/personality/scenario/first_mes/mes_example 是并列的六个字段，
 * personality 和 mes_example 在很多卡里是正文量最大的一档 —— 丢了等于少了半个人。
 * 只存非空的，空的不占地方（老卡导进来 cardFields 就是 {}）。
 */
function readCardFields(card) {
  const pick = (v) => String(v || '').trim();
  const out = {};
  const map = {
    personality: pick(card.personality),
    scenario: pick(card.scenario),
    mesExample: pick(card.mes_example),
    systemPrompt: pick(card.system_prompt),
    postHistory: pick(card.post_history_instructions),
  };
  for (const k of Object.keys(map)) if (map[k]) out[k] = map[k];
  return out;
}

async function importCharacterCard(card, avatarDataUrl = '') {
  const preset = getPreset('blank');
  const c = {
    id: uid(),
    name: card.name,
    avatar: avatarDataUrl || null,   // PNG 卡带图时用它当头像（v1.21.52）
    // 卡片的 first_mes 就是开场白。空了退回空白模板的，免得点进去一片空白
    greeting: card.first_mes || (preset && preset.greeting) || '',
    // 卡片的 description 是"她是谁"，正对本项目的 persona
    persona: card.description || (preset && preset.persona) || '',
    presetKey: preset ? preset.key : 'blank',
    createdAt: Date.now(),
    // 三态键不继承（v0.3.1）：继承一份快照进去 = 这个角色从此脱离全局。
    ...omitFollowKeys(pickCharParams(S)),   // 新角色默认继承当前全局参数
    // 「他的设定 / 他的居处」（v1.21.47）也是角色级，导入时同样给个初始值
    // ⚠️ v0.5.5.2：全局为空时【不写这两个键】。
    //    写成 '' 等于「有值但为空」—— persona.js:1108 判的是 `!== undefined`，
    //    于是这个角色以后在设置页填了全局也不会回落。不写就保持 undefined，正常回落。
    ...(typeof S.myProfile === 'string' && S.myProfile ? { myProfile: S.myProfile } : {}),
    ...(typeof S.myEnv === 'string' && S.myEnv ? { myEnv: S.myEnv } : {}),
    // 卡里若带梦弦居自己的参数，以卡为准 —— 放在最后覆盖上面的默认值。
    // 老卡（别家导出的、或 v1.21.47 之前我们自己导的）没有这一段，返回空对象。
    ...readMkParams(card),

    // —— V3 的那几样（v0.4.0）——
    // 全都【存下来】而不是丢掉：现在用不上的，群聊做完/以后可能就用得上了，
    // 而"导入时没存"是不可逆的 —— 用户不会为了这一项再导一次卡。
    // ⚠️ 昵称：{{char}} 该被换成它而不是 name（规范明确写的），
    //    卡里的正文（开场白/人设/世界书）在 charcard 里已经按它展开过了。
    nickname: card.nickname || '',
    // 只在群聊里用的开场白（3.x 群聊做完就能用上）
    groupGreetings: Array.isArray(card.group_only_greetings) ? card.group_only_greetings.slice(0, 20) : [],
    // 作者备注（多语言的取当前界面语言那份，没有就退回 creator_notes）
    creatorNotes: pickCreatorNotes(card),
    // 卡的出处（作者填的来源链接）
    source: Array.isArray(card.source) ? card.source.slice(0, 5) : [],
    cardSpec: (card.spec || '') + (card.specVersion ? ' ' + card.specVersion : ''),
    // ⚠️ 卡里这几项原来【读出来了但一个字都没用】（v0.4.2 修，用户复核发现）：
    //    charcard 的 normalizeCard 明明把 personality / scenario / mes_example /
    //    system_prompt / post_history_instructions 都读出来了，app.js 从头到尾没引用过它们 ——
    //    chub 上大量卡把这些当正文写，导进来就永久少一块，而且 toast 一声不吭。
    //    现在：原样存下来（导出能写回去，不再是单程票），
    //    并且由 persona.js 按标签拼进她的设定（见那里的「卡里的补充」）。
    cardFields: readCardFields(card),
    // ⚠️ v0.4.2.1：这两样原来是【读了就扔】的 ——
    //    tags 一个字都没存过；备选开场白每导一次就 toast 一句"本软件没有这个概念"。
    //    而"导入时没存"是不可逆的：用户不会为了这一项再导一次卡。
    tags: Array.isArray(card.tags) ? card.tags.map(String).map(s => s.slice(0, 40)).slice(0, 20) : [],
    alternateGreetings: Array.isArray(card.alternate_greetings)
      ? card.alternate_greetings.map(String).filter(Boolean).slice(0, 20) : [],
  };
  await chars.put({ ...c, updatedAt: Date.now() });

  let wroteEntries = 0;
  if (card.entries && card.entries.length) {
    await wb.putSolo({
      id: uid(),
      charId: c.id,
      // title / pos 一起带过来（v1.21.51）：原来只带 keys/content/on，
      // 卡片里写好的标题和档位导进来就没了。
      // ⚠️ needsReview / reviewWhy 必须一起带过来（v0.4.0）。
      //    charcard.js:148 那段注释承诺"别让同一个文件从两个入口进来得到两种结果"，
      //    但这里逐字段重建条目时把这两个字段丢了 —— 于是 worldbookHits /
      //    worldbookConst 那两道闸门（if (e.needsReview === true) continue）
      //    永远看不到它，标了「待确认」的条目照常注入：
      //      probability:30 的条目 → 变成每次都出现
      //      useRegex 的条目       → 拿正则当字面量，基本不触发
      //      带二次筛选的条目      → 主键一命中就出现
      //    从【世界书】入口进来标记带得住，从【角色卡】入口进来就没了。
      //    pos 的白名单清洗保留 —— 别把那次清洗一起丢了。
      // ⚠️ v0.4.2.1：这里原来也是【逐字段重建】—— 每加一个字段就得记得回来补一次，
      //    漏了就静默消失（needsReview / useRegex 各漏过一次，概率 / 二次筛选 / 深度 /
      //    大小写 / 整词 又漏了一次，被 e2e-v040card 当场抓出来）。
      //    现在改成"整条带过来，只清洗该清洗的那一个字段"。
      entries: card.entries.map(en => ({ ...en, id: uid(),
        pos: WBP_ORDER.indexOf(en.pos) >= 0 ? en.pos : 'front',
      })),
    });
    wroteEntries = card.entries.length;
  }

  // 酒馆正则（v0.4.0）：卡里的 extensions.regex_scripts。
  // ⚠️ 原来只有【预设文件】那条路会读它，从【角色卡】进来是静默的 ——
  //    用户看到的是一张"看起来导进来了、其实少了东西"的卡，而且没有任何提示。
  //    和 1.1 那条 needsReview 是同一个病：信息在这条路上被丢掉了。
  const cardRegs = (card.extensions && Array.isArray(card.extensions.regex_scripts))
    ? card.extensions.regex_scripts : [];
  let regGot = { added: 0, off: 0 };
  if (cardRegs.length) regGot = await addStRegex(cardRegs, '卡：' + card.name);

  await loadChars();
  await selectChar(c.id);
  renderCharList();

  const notes = [];
  if (wroteEntries) notes.push('世界书 ' + wroteEntries + ' 条');
  // V3 的东西进来了多少 —— 逐条说，别让"导进来了但少了一半"没人知道
  if (card.nickname && card.nickname !== card.name) notes.push('昵称「' + card.nickname + '」');
  if (card.macrosUsed && card.macrosUsed.length) {
    notes.push('展开 ' + card.macrosUsed.length + ' 种宏（' + card.macrosUsed.slice(0, 3).join(' ') + '…）');
  }
  if (card.group_only_greetings && card.group_only_greetings.length) {
    notes.push('存下 ' + card.group_only_greetings.length + ' 条群聊开场白（等群聊功能做完就能用）');
  }
  if (regGot.added) {
    notes.push('酒馆正则 ' + regGot.added + ' 条'
      + (regGot.off ? '（其中 ' + regGot.off + ' 条是关着的）' : '')
      + '，在「我的设置 → 酒馆正则」里');
  } else if (cardRegs.length) {
    // 有是有，但一条都没认出来 —— 如实说，别装作没有
    notes.push('卡里有 ' + cardRegs.length + ' 条酒馆正则，但格式认不出来，没导入');
  }
  // 备选开场白（v0.4.2.1）：原来这里写的是"忽略 N 条（本软件没有这个概念）"——
  // 现在真的存下来了，长按聊天里那条开场白就能一条条换（见 showMsgMenu 的 altgreet）。
  if (c.alternateGreetings.length) {
    notes.push('存下 ' + c.alternateGreetings.length + ' 条备选开场白（长按开场白可以换）');
  }
  if (c.tags.length) notes.push('标签 ' + c.tags.length + ' 个');
  // 卡里那几项"读出来了、以前一声不吭"的（v0.4.2）：现在既存下来也拼进设定，这里报一句，
  // 让用户知道她的设定里有这些内容、是从哪儿来的。
  {
    const cf = c.cardFields || {};
    const bits = [];
    if (cf.personality) bits.push('性格 ' + cf.personality.length + ' 字');
    if (cf.scenario) bits.push('场景 ' + cf.scenario.length + ' 字');
    if (cf.mesExample) bits.push('对话范例 ' + cf.mesExample.length + ' 字');
    if (cf.systemPrompt) bits.push('卡内系统提示 ' + cf.systemPrompt.length + ' 字');
    if (cf.postHistory) bits.push('后置要求 ' + cf.postHistory.length + ' 字');
    if (bits.length) notes.push('一并收下了卡里的 ' + bits.join('、') + '（都进了她的设定）');
  }
  toast('已导入「' + card.name + '」' + (notes.length ? '：' + notes.join('；') : ''), 4000);
}

/**
 * 一个 buffer 进来，一张卡落库。0.5.8.7 起是全软件【唯一】的导卡路径。
 *
 * ⚠️ 它【自己会 toast】「已导入「X」：世界书 7 条；…」（见 importCharacterCard 的结尾），
 *    调用方不要再 toast 一次 —— 那条信息量为零，还会把有用的那条挤掉。
 *
 * 为什么抽成函数、而不是用 DataTransfer 转发给别的 input：旧 WebView 上
 * `input.files = dt.files` 会静默失败，等于把整条导入链断在一个看不出原因的地方。
 *
 * 三种容器一律【按文件头】判、不看扩展名（v0.4.0）：有的站把卡片存成 .png 其实里面是纯 JSON，
 * 反之也有改名的；.charx 是 zip 里放 card.json。parseCardAuto 三种都认，PNG 里 ccv3 块优先于 chara 块。
 * 头像：PNG 卡里嵌的那张图就是她的立绘（v1.21.52）；.charx 的 assets 里那张 icon 也一样
 * （v0.4.0，parseCardAuto 已经取好）。JSON 卡没图，本来就该是空。
 *
 * @param {ArrayBuffer} buf
 * @returns {Promise<any>} 卡片对象（形状见 charcard.js 的 normalizeCard）。
 *   不写这一行，tsc 会把返回值推断成 object，外层 card.name 就是两条类型噪音
 *   （ci-check 的基线是 28，涨了它会一直提醒）。
 */
async function importCardFromBuffer(buf) {
  const u8 = new Uint8Array(buf);
  const got = await parseCardAuto(buf);
  const avatar = got.avatarDataUrl
    || (got.kind === 'png' ? ('data:image/png;base64,' + bytesToB64(u8)) : '');
  await importCharacterCard(got.card, avatar);
  return got.card;
}

/**
 * 导出当前角色为卡片。
 * @param {'png'|'json'} kind
 */
async function exportCharacterCard(kind) {
  // 群聊不能导出成角色卡（v0.4.0）：卡里那份"人设"是从成员算出来的名单，
  // 导出去别的软件读到的会是一段莫名其妙的文字。成员各自的卡还在他们自己那里。
  if (isGroup(curChar)) { toast('群聊导不成角色卡 —— 成员各自的卡还在他们自己那里', 4600); return; }
  if (!curChar) { toast('先选一个角色'); return; }
  // 只导【该角色自己的】世界书。角色组（wbGroups）是全局的、可能横跨多个角色，
  // 塞进单张卡里对不上号，这里刻意不带。
  const solo = await wb.solo(curCharId);
  const entries = (solo && solo.entries) || [];
  const safeName = String(curChar.name || '未命名').replace(/[\\/:*?"<>|]/g, '_');
  const FS = capPlugin('Filesystem');
  const SH = capPlugin('Share');

  if (kind === 'json') {
    const data = buildCardV2(curChar, entries);
    await shareCardFile(safeName + '.json', JSON.stringify(data), 'application/json', FS, SH, false);
    return;
  }
  // PNG：Canvas 出一张底图（拿头像当封面），再把卡片 JSON 塞进 tEXt chunk
  const bytes = await makeCardPng(curChar, entries, curChar.avatar);
  await shareCardFile(safeName + '.png', bytesToB64(bytes), 'image/png', FS, SH, true);
}

/**
 * 把卡片交给系统分享；分享不可用就退回浏览器下载。
 * @param {boolean} binary true 时 data 是 base64，且【不能】传 encoding ——
 *   Capacitor 的 Filesystem 正是靠"没有 encoding"来判断这是二进制内容。
 */
async function shareCardFile(name, data, mime, FS, SH, binary) {
  if (isNative() && FS && SH) {
    try {
      const opts = { path: name, data, directory: 'CACHE', recursive: true };
      if (!binary) opts.encoding = 'utf8';
      const res = await FS.writeFile(opts);
      await SH.share({ title: '梦弦居 · 角色卡', text: name, url: res.uri, dialogTitle: '保存到哪，或发给谁' });
      toast('角色卡已生成');
      return;
    } catch (err) {
      const msg = String((err && err.message) || err);
      if (/cancel|取消/i.test(msg)) { toast('已取消'); return; }
      console.error('[角色卡] 分享失败', err);
      // 不 return：落到下面的下载兜底
    }
  }
  const blob = binary
    ? new Blob([Uint8Array.from(atob(data), ch => ch.charCodeAt(0))], { type: mime })
    : new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  toast('角色卡已下载');
}

/**
 * 私有设置项：**导出时抹掉、导入时拒绝覆盖**。
 *
 * v1.21.45 修。原来导出侧写的是 `{ ...S, apiKey: '' }`、导入侧只删 apiKey ——
 * 于是 searchKey 明文跟着备份文件走了出去，而备份正是要发微信/QQ/网盘的那种东西。
 * 导入侧同样只护了 apiKey，拿旧备份恢复会把本机新填的 searchKey 顶掉。
 *
 * 收成一份清单，以后新增任何 Key 只要往这里加一个名字，两边一起生效。
 */
const SECRET_SETTINGS = ['apiKey', 'searchKey'];

/**
 * 导入时【永不采纳】的设置键（v1.21.52）。
 *
 * 为什么 baseUrl / provider / model 也算进来：它们和 apiKey 是一对 ——
 * 决定「密钥发往哪里、用什么模型」。密钥本身早就不让覆盖了，端点却留了个口子：
 * 导入一份来源不可信的备份（备份按设计就是要发给别人、发到网盘的东西），
 * 就能把 baseUrl 改成攻击者的地址 —— 之后每一轮对话都会连 Key、历史、记忆、人设
 * 一起发过去，还能顺手改成 http:// 明文方便抓包。
 *
 * ⚠️ 和 SECRET_SETTINGS 的分工：那个管【导出时剥掉】，这个管【导入时不采纳】。
 *    导出仍然带着这几项 —— 备份里看得见自己用的哪家、哪个模型；
 *    换机后照着填一遍就行（apiKey 本来也要重填）。
 */
const NO_IMPORT_SETTINGS = ['apiKey', 'searchKey', 'baseUrl', 'provider', 'model', 'visionModel',
  // 废弃但【运行时还在被读】的开关：老备份里可能是 true，导进来会让
  // effSettings 直接返回全局设置 —— 所有角色的独立参数当场静默失效，
  // 界面还各显示各的，要重启才恢复。所以一律不采纳（v1.21.52）。
  'globalOverride'];
function stripSecrets(settings) {
  const out = { ...settings };
  for (const k of SECRET_SETTINGS) out[k] = '';
  return out;
}

/**
 * 收集一份完整备份对象。
 *
 * 从 exportData 里抽出来的（v1.21.40）—— 自动备份要的是同一份数据。
 * 两块各自维护的话迟早漂移，而"归档的对话也要带上"这条只要漏一次，
 * 备份里就静默少一大段历史，恢复后永远找不回来。
 */
async function collectBackupPayload() {
  const payload = {
    version: 1, exportedAt: Date.now(),
    settings: stripSecrets(S),        // 不导出 Key（apiKey / searchKey 都抹掉）
    characters: await chars.all(),
    messages: {}, memories: {},
    // 世界书（v1.15.2）：角色组 + 单独角色的条目。
    // 带着它导出，换机/重装后设定能一起回来。
    worldbook: { groups: [], solo: [] },
    // 记账 / 情景状态（v1.19.11）。字段独立，老版本读到会忽略，不会崩。
    kv: [],
    // 小说层（v0.5.2）：一场戏一张卡，单独一张表。
    // 老版本读到这个字段会直接忽略（它们只挑自己认识的键），不会崩。
    scenes: []
  };
  try { payload.scenes = await scenes.all(); } catch (e) { payload.scenes = []; }
  for (const c of payload.characters) {
    // 必须带上已归档的！list() 默认把它们过滤掉了，
    // 用默认的话备份里会静默少掉一大段老对话，恢复后永远找不回来。
    payload.messages[c.id] = await msgs.list(c.id, 0, true);
  }
  // 记忆是全局的一份，直接整个导出（以前按角色存，会漏掉别的角色名下的）
  payload.memories = await mem.all();
  try {
    payload.worldbook = { groups: await wb.groups(), solo: await wb.soloAll() };
  } catch (e) { /* 读不到就当没有，别让整个备份失败 */ }
  // 记账键：读不到就当没有，不能让整个备份失败
  try {
    payload.kv = (await kv.entries()).filter(e => isBackupKey(e.k));
  } catch (e) { payload.kv = []; }
  return payload;
}

async function exportData() {
  const payload = await collectBackupPayload();
  const json = JSON.stringify(payload);
  const name = '梦弦居备份-' + new Date().toISOString().slice(0, 10) + '.json';

  // 安卓端：写到应用缓存，再调系统分享（可存到文件/发微信/发 QQ）
  const FS = capPlugin('Filesystem');
  const SH = capPlugin('Share');

  if (isNative() && FS && SH) {
    try {
      const res = await FS.writeFile({
        path: name,
        data: json,
        directory: 'CACHE',      // Directory.Cache 的枚举值
        encoding: 'utf8',        // Encoding.UTF8 的枚举值
        recursive: true
      });
      await SH.share({
        title: '梦弦居 · 数据备份',
        text: '梦弦居的聊天记录与角色备份（不含 API Key）',
        url: res.uri,
        dialogTitle: '保存到哪，或发给谁'
      });
      toast('备份已生成');
      return;
    } catch (err) {
      const msg = String((err && err.message) || err);
      if (/cancel|取消/i.test(msg)) { toast('已取消'); return; }
      console.error('[导出] 分享失败', err);
      if (SH) {
        try {
          await SH.share({ title: '梦弦居备份(文本)', text: json.slice(0, 200000), dialogTitle: '保存备份内容' });
          toast('已用文本方式导出');
          return;
        } catch (e2) { /* 落到下面回退 */ }
      }
      toast('这台设备不支持原生导出，已改用浏览器方式', 4000);
    }
  }

  // 浏览器回退（电脑上测试用）
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  toast('已导出（不含 API Key）');
}

// ================= 导入：5 种模式 =================
//
// 设计要点（每一处都是踩过的坑）：
//
// ① 【先看文件，再选模式】—— 反过来的话选完模式才发现文件不对，得从头再来一遍。
// ② 【模式 1 先清空再写】—— 只有它是破坏性的，所以额外要一次二次确认，
//    并在弹窗里写清"将删除本机 N 条消息 / N 条记忆"。
// ③ 【记忆和聊天记录绑定】—— 记忆是从对话总结出来的，只导一头会得到
//    "她记得结论但不知道来龙去脉"或反过来。所以不让单独勾。
// ④ 【apiKey 永不覆盖】—— 备份里它是空串，写回去会把本机填好的 Key 抹掉。
// ⑤ 【新角色自动新建，已有角色按 id 覆盖】—— id 一致就是同一个角色。
// ⑥ 【清空时不碰 kv 里的 settings】—— 那是本机的 apiKey 所在，清掉要用户重填。

const IMPORT_MODES = [
  {
    k: 'all', label: '完全还原（危险）', tag: '清空本机后全部导入',
    desc: '把本机的角色、聊天记录、记忆、世界书<b>全部删掉</b>，换成备份里的。' +
          '全局设置（含我的设定、居住环境）也一起换。<br>这是唯一会<b>删数据</b>的模式。',
    parts: ['settings', 'chars', 'msgs', 'mems', 'wb', 'kv'], wipe: true
  },
  {
    k: 'config', label: '设置与角色', tag: '不碰聊天记录',
    desc: '换掉全局设置、所有角色的设定与参数，以及世界书。<br>' +
          '本机的<b>聊天记录和记忆一条都不动</b>。适合改完人设导回去。',
    note: 'id 对得上就覆盖；id 对不上但<b>名字相同</b>的会合并成一个（用备份里的内容）。',
    parts: ['settings', 'chars', 'wb']
  },
  {
    k: 'chars', label: '仅角色', tag: '全局设置不动',
    desc: '只覆盖角色的设定与参数（人设、温度、上下文轮数、外貌…）和世界书。<br>' +
          '全局设置（apiKey、我的设定、居住环境、记忆节奏）保持本机不动。',
    note: 'id 对得上就覆盖；id 对不上但<b>名字相同</b>的会合并成一个（用备份里的内容）。' +
          '角色的<b>单独世界书</b>会跟着一起进来 —— 那本来就是这个角色的一部分。',
    parts: ['chars', 'wb']
  },
  {
    k: 'msgs', label: '仅聊天记录', tag: '含记忆',
    desc: '只导入聊天记录，并把长期记忆一起换成备份里的。<br>' +
          '⚠️ 只有<b>本机已存在的角色</b>的记录会进来；备份里本机没有的角色，其记录会跳过。',
    note: '同名但 id 不同的角色会按名字对应上，记录直接接到本机那个角色名下。',
    parts: ['msgs', 'mems']
  },
  {
    k: 'wb', label: '仅世界书', tag: '组 + 单独角色',
    desc: '只覆盖世界书：角色组条目和单独角色条目，两层都换。<br>角色、记录、设置都不动。',
    parts: ['wb'], wbAll: true, wbOnlyGroups: true
  }
];

/** 数一份备份里有什么，用于弹窗预览 */
function surveyBackup(data) {
  // ⚠️ 数的是【真的能落库的记录】，不是数组元素个数（v1.21.54，审计发现）。
  //
  // 起因：判据原来只数元素个数，于是一份 {characters:[{}]} 或 {messages:{x:[null]}}
  // 会被算成"有 1 个角色 / 1 条记录" —— 而它决定了「完全还原」这个
  // 【会先把本机清空】的模式能不能选。清完之后写入循环把没 id 的记录全部 continue，
  // 结果：本机数据没了、什么都没写回来、提示还是「导入完成」。
  // 判据必须和写入循环用同一把尺子（那边是 if (!c || !c.id) continue）。
  const chars = (Array.isArray(data.characters) ? data.characters : [])
    .filter(c => c && typeof c === 'object' && c.id);
  let msgsN = 0;
  for (const k of Object.keys(data.messages || {})) {
    const arr = data.messages[k];
    // 同上：写入侧是 if (!m || typeof m !== 'object') { badMsgs++; continue; }
    if (Array.isArray(arr)) msgsN += arr.filter(m => m && typeof m === 'object' && m.id).length;
  }
  const countMems = (arr) => (Array.isArray(arr) ? arr.filter(m => m && typeof m === 'object').length : 0);
  const mems = Array.isArray(data.memories)
    ? countMems(data.memories)
    : (data.memories && typeof data.memories === 'object')
      ? Object.keys(data.memories).reduce((n, k) => n + countMems(data.memories[k]), 0)
      : 0;
  // ⚠️ 两个键名都要认（2026-09-27 修）。
  // 本软件的导出用的是单数 worldbook（exportData 里写的就是它）；
  // 但早期格式/外部生成的文件用过复数 worldsbook ——
  // 只认单数的话，那种文件会被判成「世界书 0 条」，
  // 导入弹窗里「仅世界书」变灰、条目静默丢失。实测踩到过。
  const wbData = data.worldbook || data.worldsbook || (data.groups || data.solo ? data : null) || {};
  const gN = (wbData.groups || []).reduce((n, g) => n + ((g.entries || []).length), 0);
  const sN = (wbData.solo || []).reduce((n, s) => n + ((s.entries || []).length), 0);
  return {
    chars: chars.length, msgs: msgsN, mems,
    groups: (wbData.groups || []).length, solos: (wbData.solo || []).length,
    wbEntries: gN + sN,
    kv: Array.isArray(data.kv) ? data.kv.length : 0
  };
}

/**
 * 弹窗选模式。返回选中的模式对象，取消返回 null。
 *
 * 刻意不复用 confirmBox —— 那个只有「确定/取消」两个按钮，
 * 这里要 5 选 1 外加一段文件预览，塞不进去。
 */
function pickImportMode(survey, localCounts) {
  return new Promise(resolve => {
    const m = $('import-modal');
    const rows = IMPORT_MODES.map((mode, i) => {
      const has = mode.parts.some(p => {
        if (p === 'chars') return survey.chars > 0;
        if (p === 'msgs') return survey.msgs > 0;
        if (p === 'mems') return survey.mems > 0;
        if (p === 'wb') return survey.wbEntries > 0;
        return true;   // settings / kv
      });
      // ⚠️ 「完全还原」要多一条硬判据（v1.21.52）。
      // 它先把本机清空、再写回去，所以必须要求备份里【真的有东西可恢复】。
      // 原来只看上面那个 has，而 all 模式的 parts 里有 settings，最后那个
      // return true 让它【恒为真】—— 于是"仅世界书导出"那种 {groups, solo}
      // 文件也能选中完全还原：点下去本机角色/记录/记忆全被删光，
      // 而备份里一条角色、一条记录、一条记忆都没有，等于纯删。
      const recoverable = survey.chars + survey.msgs + survey.mems > 0;
      const usable = has && (!mode.wipe || recoverable);
      const warn = mode.wipe
        ? `<div class="imp-warn">将先删除本机 <b>${localCounts.messages}</b> 条聊天记录`
    + `<span style="opacity:.75">（含已归档的）</span>`
    + `、${localCounts.memories} 条记忆、${localCounts.characters} 个角色、${localCounts.wbGroups + localCounts.wbSolo} 组世界书。此操作不可撤销。</div>`
        : '';
      return `<label class="imp-mode${usable ? '' : ' imp-empty'}">
        <input type="radio" name="imp-mode" value="${mode.k}"${usable ? '' : ' disabled'}>
        <div class="imp-mode-body">
          <div class="imp-mode-head"><b>${esc(mode.label)}</b><span class="imp-tag">${esc(mode.tag)}</span></div>
          <div class="imp-mode-desc">${mode.desc}${usable ? '' : '<br><i>（' + (mode.wipe && !recoverable ? '这份备份里没有角色、记录、记忆 —— 还原只会把本机清空，所以不能选' : '这份备份里没有这类内容') + '）</i>'}${mode.note ? '<br>' + mode.note : ''}</div>
          ${warn}
        </div>
      </label>`;
    }).join('');

    $('import-modal-title').textContent = '这份备份里有';
    $('import-survey').innerHTML =
      `<div class="imp-grid">
        <span>角色</span><b>${survey.chars}</b>
        <span>聊天记录</span><b>${survey.msgs} 条（含已归档）</b>
        <span>长期记忆</span><b>${survey.mems} 条</b>
        <span>世界书</span><b>${survey.groups} 组 / ${survey.solos} 个单独角色（共 ${survey.wbEntries} 条）</b>
        <span>记账数据</span><b>${survey.kv ? survey.kv + ' 项' : '无（旧版备份）'}</b>
      </div>
      <div class="imp-grid imp-local">
        <span>本机现有</span><b>${localCounts.characters} 个角色 / ${localCounts.messages} 条记录 / ${localCounts.memories} 条记忆</b>
      </div>`;
    $('import-modes').innerHTML = rows;
    // 选中态靠 .on class 挂（不用 :has(input:checked)）：:has 要 WebView ≥105，
    // 而 radio 本身是 display:none —— 老机型上会完全没有「我选了哪个」的反馈。
    // 用 onchange 覆盖式赋值，免得同一个弹层开两次叠出两套监听。
    $('import-modes').onchange = (e) => {
      const t = e.target;
      if (!t || t.name !== 'imp-mode') return;
      $('import-modes').querySelectorAll('.imp-mode')
        .forEach(l => l.classList.toggle('on', !!t.checked && l.contains(t)));
    };
    $('import-modal').classList.remove('hidden');

    const done = (v) => {
      $('import-modal').classList.add('hidden');
      $('import-ok').onclick = null;
      $('import-cancel').onclick = null;
      resolve(v);
    };
    $('import-ok').onclick = () => {
      const sel = document.querySelector('input[name="imp-mode"]:checked');
      if (!sel) { toast('先选一种导入方式'); return; }
      const mode = IMPORT_MODES.find(x => x.k === sel.value) || null;
      // 再兜一层（radio 上的 disabled 是界面手段，这里是真判据）
      if (mode && mode.wipe && (survey.chars + survey.msgs + survey.mems) === 0) {
        toast('这份备份里没有角色、聊天记录、记忆 —— 还原只会把本机清空，已拦下', 4200);
        return;
      }
      done(mode);
    };
    $('import-cancel').onclick = () => done(null);
  });
}

/**
 * 按模式写入。p = 选中的模式对象。
 * 前置：data 已解析、模式已确认（含模式 1 的二次确认）。
 */
async function applyImport(data, p, file) {
  const want = (name) => p.parts.includes(name);
  // ⚠️ 这几个计数必须声明在【函数顶部】（v1.21.54，审计发现）。
  // 原来 droppedSolo / ghostMems 是写在各自的 try / if 块里的 —— 块级 let 出了块就不可见，
  // 末尾那两段判断 typeof xxx !== 'undefined' 恒为 false，
  // 于是注释里写着「v1.21.32 修：不再静默丢弃」，实际仍然一声不吭。
  let badMsgs = 0;
  let droppedSolo = 0;   // 被范围过滤跳过的 solo 条数
  let ghostMems = 0;     // 角色本机没有、被跳过的记忆条数
  let badWb = 0;         // 写不进去的世界书条目（坏数据，逐条跳过而不是全废）

  // ---- 模式 1：先清空。顺序很重要：先清再写，中途失败至少不会两批混在一起 ----
  if (p.wipe) {
    const stores = [];
    if (want('chars')) stores.push('characters');
    if (want('msgs')) stores.push('messages');
    if (want('mems')) stores.push('memories');
    if (want('wb')) stores.push('wbGroups', 'wbSolo');
    // 小说层（v0.5.2）：场跟着角色走，「完全还原」时一起清。
    if (want('chars')) stores.push('scenes');
    await dbAdmin.clearStores(stores);
    // 记账键单独清：kv 表里还放着 settings（含本机 apiKey），整表清掉要用户重填。
    if (want('kv')) {
      const all = await kv.entries();
      for (const e of all) {
        // ⚠️ memTidyBackup: 要【单独】带上（v0.3.1 复查修）。
        //
        // 它被有意排除在 BACKUP_KV_PREFIXES 之外（见上面那段说明：它是"撤销上次整理"
        // 的临时快照，跨设备没意义），所以 isBackupKey 认不出它 ——
        // 于是「完全还原」之后，还原【之前】那份撤销快照还留在库里。
        // 而撤销那边读它时【没有任何新鲜度校验】（btn-mem-undo 里只判 items 非空），
        // 用户一点「撤销上次整理」就会：把刚还原回来的记忆删掉、把这份备份里
        // 根本没有的旧记忆写回来。用户以为只是"撤销整理"，实际把还原结果毁了。
        // 还原本身就意味着"以这份备份为准"，那份快照已经没有任何意义。
        const k = String(e.k || '');
        if (isBackupKey(e.k) || k.startsWith('memTidyBackup:')) {
          try { await kv.del(e.k); } catch { /* 单个失败不影响 */ }
        }
      }
    }
  }

  // ---- 全局设置 ----
  if (want('settings') && data.settings && typeof data.settings === 'object') {
    const incoming = { ...data.settings };
    // ⚠️ 永不覆盖本机 Key（apiKey / searchKey 都算）。
    // v1.21.45：原来只删了 apiKey，导入旧备份会把本机新填的 searchKey 顶回旧值。
    // ⚠️ 用 NO_IMPORT_SETTINGS（含 baseUrl / provider / model），不是 SECRET_SETTINGS ——
    //    理由见那个常量的注释：端点跟着文件走 = 本机 Key 被送去导入方指定的地址。
    for (const k of NO_IMPORT_SETTINGS) delete incoming[k];
    if (!incoming.myAvatar) delete incoming.myAvatar;   // 空头像也别盖
    if (Object.keys(incoming).length) await saveSettings(incoming);
  }

  // ---- 角色 ----
  //
  // 匹配规则（v1.19.11，约定）：
  //   ① id 相同 → 同一个角色，覆盖。（换手机导回来走这条，最准）
  //   ② id 对不上但【名字相同】→ 认领本机那个，把备份内容写进它的 id。
  //      否则同一人在两台设备上分别建过角色，导完会变成两个同名角色。
  //   ③ 都没有 → 新建。
  //
  // ⚠️ 认领之后必须【重映射 charId】：备份里的消息/记忆/世界书指向的是旧 id（bkA），
  //    改写进本机 id（locA）之后，那些数据还挂在旧 id 上 —— 会变成查不到的孤儿。
  //    charIdMap: 备份 id → 本机实际 id
  const charIdMap = new Map();
  const localChars = await chars.all();
  const byId = new Map(localChars.map(c => [c.id, c]));
  const byName = new Map();
  for (const c of localChars) if (c.name) byName.set(String(c.name).trim(), c);

  let claimed = 0;   // 按名字认领了几个（完成提示里要说）
  // 角色写失败几个（v1.21.52）。
  // 原来这三个 put 全是裸调用，任何一次抛错都一路冒到最外层 catch，只弹一句「导入失败」——
  // 而此时本机已经被 clearStores 清空了（完全还原模式），备份也只写进去一半，
  // 双向残缺，用户还不知道断在第几个。现在逐个兜住并计数。
  // ⚠️ 而且改成【写成功才记账】：失败还往 charIdMap 里记，后面的消息就会挂到一个不存在的角色上。
  let charFail = 0;
  if (want('chars')) {
    for (const c of (data.characters || [])) {
      if (!c || !c.id) continue;
      // ⚠️ 备份里 avatar 为空时，【保留本机已有的头像】（2026-09-27 修）。
      // 起因（用户实测）：导入角色文件后头像没了，每次都要重设。
      // 因为 put 是整条覆盖，而外部生成的角色文件（比如手写的设定包）
      // 通常不带头像 —— 一导就把本机设好的抹成 null。
      // 和上面 myAvatar 那条一个道理：空值不覆盖。
      // ⚠️ v0.5.9.19：这里原来是单参闭包 keepAvatar(target)，靠外层 for 的 c 活着。
      // 现在改用 kvscope.js 的双参版本（上面 import 的），c 显式传进去 ——
      // 「空值不覆盖」只有【一个实现】，同步的 applyDelta 用的也是它。
      if (byId.has(c.id)) {
        try { await chars.put(keepAvatar(c, byId.get(c.id))); charIdMap.set(c.id, c.id); }
        catch { charFail++; }
      } else {
        const same = c.name ? byName.get(String(c.name).trim()) : null;
        if (same) {
          // 认领：保留本机 id，内容整个换成备份的
          try {
            await chars.put({ ...keepAvatar(c, same), id: same.id });
            charIdMap.set(c.id, same.id); claimed++;
          } catch { charFail++; }
        } else {
          try { await chars.put(c); charIdMap.set(c.id, c.id); byId.set(c.id, c); }
          catch { charFail++; }
          if (c.name) byName.set(String(c.name).trim(), c);
        }
      }
    }
  }
  // 没导角色时（模式 4「仅聊天记录」），备份里的 charId 一个都没映射过。
  // 但备份里是带角色的，可以拿"备份角色 id → 备份角色名 → 本机同名角色"补一层映射，
  // 否则同一台设备上改过角色 id 的话，记录会全部因为"角色不存在"被跳过。
  // ⚠️ v1.21.54（审计发现）：这里原来是一段【手写的简化映射】，只扫 data.characters。
  //
  // 起因：「世界书」页导出的文件是 {kind:'worldbook', charNames:[…], groups, solo} —— 没有 characters。
  // 于是从「设置 → 导入数据」这条路进来时 charIdMap 是空的，solo 按【旧 id】落库，
  // 组的 members 也全是旧 id：这些条目对本机任何角色都不生效，
  // 而且【下次启动】sweepWbOrphans() 会把 charId 不存在的 solo 当孤儿整条删掉 ——
  // 用户看到「导入完成」，重开 App 后一条世界书都没有了。
  // 同一个文件从「世界书」页导入却是好的：那条路走的是 buildCharIdMapFrom（认 charNames）。
  // 两条入口同一份数据、两套逻辑 —— 现在统一走 buildCharIdMapFrom。
  if (!want('chars')) {
    try {
      const { map } = await buildCharIdMapFrom(data);
      for (const [k, v] of map) if (!charIdMap.has(k)) charIdMap.set(k, v);
    } catch (e) {
      // 映射算不出来不该中断导入：按原样写进去，条目还有机会被孤儿自检找回来
      console.error('[导入] 角色 id 映射失败，按原 id 写入', e);
    }
  }
  // ⚠️ solo 里的 charId 也要纳入候选（v1.21.27 修，复审 新5）。
  //
  // 起因：上面两层映射都依赖 data.characters。但「仅世界书」导出的备份、
  // 或手写世界书文件，可能是【有 solo 但没有 characters 条目】的 ——
  // 这时 remap 原样返回旧 id，wb.solo(旧id) 查不到 → old=null → 用外来主键 put
  // → 本机同名角色的设定【不被更新】，表现是「提示导入了但没生效」。
  //
  // 世界书页那条独立导入路径用的是 buildCharIdMapFrom（会扫 solo[].charId）。
  //
  // ⚠️ 诚实说明（v1.21.28，复审 新4_）：这段的实际覆盖范围有限 ——
  // 下面 find(c => c.id === s.charId) 仍然要求 characters 里有该 id，
  // 而那种情况上面的循环【早已处理过】。所以对「完全没有 characters 条目」的备份，
  // 这里【依然认领不了】。要真正覆盖那个场景，得按 solo 自带的名字/触发词去匹配本机角色 ——
  // 那需要先确认世界书条目里是否稳定地带着角色名，暂不做（避免猜错反而改错数据）。
  // 现阶段：保持保守行为（认不到就原样写入，不覆盖本机同名角色的设定）。
  if (data.solo && Array.isArray(data.solo)) {
    for (const s of data.solo) {
      if (!s || !s.charId) continue;
      if (charIdMap.has(s.charId)) continue;
      if (byId.has(s.charId)) continue;                 // 本机就有这个 id
      // 没有 characters 条目可依据时，退一步看有没有名字 —— 没有就保持原样
      const ghost = (data.characters || []).find(c => c && c.id === s.charId);
      if (ghost && ghost.name) {
        const same = byName.get(String(ghost.name).trim());
        if (same && same.id !== s.charId) charIdMap.set(s.charId, same.id);
      }
    }
  }
  /** 把备份里的 charId 翻成本机实际 id；没映射过就原样返回 */
  const remap = (id) => (charIdMap.has(id) ? charIdMap.get(id) : id);

  // ---- 群的成员 id 也要重映射 ----
  // 起因：群是 characters 表里的一条普通记录（isGroup + memberIds[]），
  // 上面那个循环把它【整条】落库，memberIds 是原样带进去的 ——
  // 而成员角色如果走了「按名字认领」那条分支，本机 id 会和备份 id 不同。
  // groupMembers() 是 allChars.find(x => x.id === id).filter(Boolean)，
  // 找不到就静静丢掉 → 群里少人、不报错、不留痕。
  // 同一类已经在 wbSolo.charId / messages.charId / memories.charId / kv 键上各修过一次，这是第五个。
  //
  // ⚠️ 必须【第二遍】做，不能在上面那个循环里顺手 map(remap)：
  //    charIdMap 是那个循环一边走一边建的，成员的认领结果取决于
  //    characters 数组里的先后顺序 —— 第一遍里 map 会漏掉"排在群后面"的成员。
  // ⚠️ 加 want('chars') 闸门：群只跟着角色一起来，别的模式下不该去动本机的群。
  if (want('chars')) {
    const liveIds = new Set((await chars.all()).map(c => c.id));
    let fixedGroups = 0;
    let droppedMembers = 0;
    for (const c of (data.characters || [])) {
      if (!c || !Array.isArray(c.memberIds) || !c.memberIds.length) continue;
      const gid = remap(c.id);
      if (!liveIds.has(gid)) continue;                 // 这个群这次没导进来
      // ⚠️ 用 chars.get 读回来再写，不直接 put 备份那条：
      //    认领分支写进去的是 { ...keepAvatar(c, same), id: same.id }，它保留了本机头像。
      //    拿备份的 c 拼会把那次保头像的处理丢掉。
      const cur0 = await chars.get(gid);
      if (!cur0) continue;
      const mapped = c.memberIds.map(remap);
      // ⚠️ 成员角色本身不在这份文件里（比如「仅角色」只带了一部分人）时，
      //    那个 id 会留在数组里当悬空项 —— groupMembers 会滤掉所以不炸，
      //    但它让"这个群本来有几个人"永远对不上。顺手摘掉并计数。
      const next = mapped.filter(id => liveIds.has(id));
      droppedMembers += mapped.length - next.length;

      // ⚠️【memberCfg 的键也是成员 charId】，必须跟着一起翻（v0.4.1.6 修）。
      //    不翻的后果是纯静默的：被"按名字认领"的成员在新机上换了 id，
      //    而她的群内设置（人设 / 补充 / 少开口 / 活跃度 / 参数 / 她怎么看）
      //    还挂在旧 id 上 —— 界面上一律退回"跟随她本人"，一个字都不提示。
      //    这是"成员 id 在数据模型里一共有几处"那个老清单的【第七处】
      //    （第六处是 messages.speakerId，v0.4.0 修的）。
      //    views 的【内层键】同样是成员 id，两层都要翻。
      const oldCfg = (cur0.memberCfg && typeof cur0.memberCfg === 'object') ? cur0.memberCfg : {};
      const cfgNext = {};
      let cfgChanged = false;
      for (const k of Object.keys(oldCfg)) {
        const nk = remap(k);
        if (!liveIds.has(nk)) { cfgChanged = true; continue; }   // 那个人这次没进来，设置留着也没用
        const one = Object.assign({}, oldCfg[k]);
        if (one.views && typeof one.views === 'object') {
          const nv = {};
          for (const vk of Object.keys(one.views)) {
            const nvk = remap(vk);
            if (liveIds.has(nvk)) nv[nvk] = one.views[vk];
            else cfgChanged = true;
            if (nvk !== vk) cfgChanged = true;
          }
          one.views = nv;
        }
        cfgNext[nk] = one;
        if (nk !== k) cfgChanged = true;
      }
      const cfgSame = !cfgChanged && Object.keys(cfgNext).length === Object.keys(oldCfg).length;
      const same = next.length === (cur0.memberIds || []).length
        && next.every((v, i) => v === (cur0.memberIds || [])[i])
        && cfgSame;
      if (same) continue;                              // 一个都没变就别多写一次
      try {
        // 成员变了就把轮次指针收回 0：它是个【下标】，留着会指到别人身上
        await chars.put({ ...cur0, memberIds: next, memberCfg: cfgNext, turnIndex: 0, updatedAt: Date.now() });
        // 人设是按成员名单算出来的，名单变了要跟着重算（否则群里还写着旧名单）
        const g2 = await chars.get(gid);
        if (g2) await refreshGroupPersona(g2);
        fixedGroups++;
      } catch { /* 单个群失败不影响其他 */ }
    }
    if (fixedGroups) console.log('[导入] 修正了 ' + fixedGroups + ' 个群的成员 id');
    if (droppedMembers) console.log('[导入] 有 ' + droppedMembers + ' 个群成员不在这份备份里，已从群里摘掉');
  }

  // ---- 世界书（组 + 单独角色一起，两层本来就是一套）----
  let wbTurnedOn = false;   // 这次导入顺手把总开关打开了（v0.4.1.3）
  if (want('wb')) {
    try {
      // 同上：复数 worldsbook 是早期格式，也要认
  const wbData = data.worldbook || data.worldsbook || (data.groups || data.solo ? data : null);
      if (wbData) {
        // ⚠️ 「仅角色 / 设置与角色」带世界书，是有【范围】的 —— 只带【本次导入的角色】的。
        //    全量备份走「仅角色」时，如果无差别地写入所有条目，
        //    用户以为只换了角色参数，实际上所有人的世界书都被覆盖了。
        //    角色在 data.characters 里出现过 → 它的条目才跟着来。
        const touched = new Set();
        for (const c of (data.characters || [])) {
          if (c && c.id) touched.add(remap(c.id));
        }
        // ⚠️ v1.21.54（审计发现）：组和单独角色以前共用一个 try，而且这里是
        //    (g.members || []).map(remap) —— 外来的 members 只要不是数组（字符串/数字/null）
        //    就会抛，抛点又在 solo 循环【之前】：于是一份文件里的 solo 一条都写不进去。
        //    对「完全还原」来说本机世界书早被清空，等于世界书净损失，
        //    而外层 catch 里连 console 都没有，用户只看到「导入完成」。
        //    现在：逐条 try，坏的那条只跳过它自己，并计数上报。
        for (const g of (Array.isArray(wbData.groups) ? wbData.groups : [])) {
          if (!g || !g.id) continue;
          const members = Array.isArray(g.members) ? g.members.map(remap) : [];
          // 「仅角色」不带角色组（组是全局设定，属于 settings 那一层）；
          // 只有「完全还原」和「仅世界书」才动组。
          if (!want('settings') && !p.wbOnlyGroups) continue;
          try {
            // entries 也顺手净化：不是数组、或混着 null，会让条目页 entries.map 直接抛
            await wb.putGroup({ ...g, members, entries: Array.isArray(g.entries) ? g.entries.filter(x => x && typeof x === 'object') : [] });
          } catch (e2) { badWb++; console.error('[导入] 这个角色组写不进去，已跳过：', g.id, e2); }
        }
        for (const s of (wbData.solo || [])) {
          if (!s || !s.charId) continue;
          const nid = remap(s.charId);
          // 带角色时只导这些角色的条目；纯「仅世界书」模式则全导
          // ⚠️ 判据用【wipe】而不是模式名（v1.21.32 修，复审 #2）。
          //
          // 起因：'all'（完全还原）的 parts 里没有 wbAll → 走 touched 过滤，
          // 而 touched 只装 data.characters 里出现过的 id ——
          // 【不在里面的 solo 整条被 continue 丢弃】，且 toast 不报。
          // 实测：文件含 characters=[甲]、solo=[甲,丙] → 丙被静默丢掉。
          // 用户真实备份：solo 21 条里那条 charId=mu1di16jq12tqq1（已删角色的）会被丢。
          //
          // 语义上：完全还原是【清空后全量导入】，本来就该全导，不该做范围过滤。
          const scoped = !p.wipe && !p.wbAll;
          if (scoped && touched.size && !touched.has(nid)) { droppedSolo++; continue; }
          // 逐条 try（v1.21.54）：一条坏数据不该让后面的条目全部落空
          try { await putSoloClaimed(nid, s); }
          catch (e2) { badWb++; console.error('[导入] 这一条单独设定写不进去，已跳过：', s.charId, e2); }
        }
      }
      // ⚠️ 总开关关着就顺手打开（v0.4.1.3）—— 同「导入世界书文件」那条路：
      //    导入报成功、世界书却一条不注入，用户只会得出"导入没用"。
      if (S.worldbookOn === false && wbData) {
        try { await saveSettings({ worldbookOn: true }); wbTurnedOn = true; } catch (e3) { /* 开关没打开不该挡导入 */ }
      }
    } catch (e) {
      // ⚠️ 这里【不能】再是空的（v1.21.54，审计发现）：以前 catch 里连 console 都没有，
      // 世界书整段失败时用户只看到「导入完成」，而「完全还原」模式下本机那份已经被清掉了。
      console.error('[导入] 世界书这一整段失败了', e);
      badWb++;
    }
  }

  // ---- 聊天记录 ----
  // ⚠️ 模式 4 只导已存在角色的记录：消息靠 [charId, ts] 索引查，
  //    角色不在角色表里就永远读不出来（数据进库了却看不见，纯占空间）。
  let skippedChars = 0;
  // ⚠️ live 必须在【两个块之外】（v1.21.32 修）。
  // 起因：我第一版把它留在 if (want('msgs')) 里，而下面 if (want('mems')) 也要用它 ——
  // 块级作用域访问不到 → 记忆导入那条路整个失效（e2e-importmode / e2e-memimport 同时挂）。
  const live = new Set((await chars.all()).map(c => c.id));
  if (want('msgs')) {
    for (const rawCid of Object.keys(data.messages || {})) {
      const cid = remap(rawCid);   // 认领过的角色，消息要落到本机 id 上
      if (!live.has(cid)) { skippedChars++; continue; }
      const arr = data.messages[rawCid];
      if (!Array.isArray(arr)) { badMsgs++; continue; }
      for (const m of arr) {
        if (!m || typeof m !== 'object') { badMsgs++; continue; }
        const rec = { ...m };
        if (!rec.charId) rec.charId = cid;
        else rec.charId = remap(rec.charId);
        // ⚠️ speakerId 也要翻（v0.4.0 复查）—— 它是群聊里"这条是谁说的"。
        //    这是同一类的【第六个】位置：charId 在数据模型里一共六处，
        //    另外五处（messages.charId / memories.charId / wbSolo.charId /
        //    wbGroups.members / kv 键）早就翻了，就这个漏了。
        //    漏了的后果和成员 id 那次一样是静默的：speakerCharOf() 找不到人 →
        //    气泡不显示说话人、提示词里的【名字】前缀退化成【旁白】。
        if (rec.speakerId) rec.speakerId = remap(rec.speakerId);
        if (!rec.id) rec.id = uid();
        if (typeof rec.ts !== 'number' || !isFinite(rec.ts)) rec.ts = Date.now();
        if (!Array.isArray(rec.images)) rec.images = [];
        if (!Array.isArray(rec.imageNotes)) rec.imageNotes = [];
        try { await msgs.add(rec); } catch { badMsgs++; }
      }
    }
  }

  // ---- 记忆 ----
  if (want('mems')) {
    const memList = Array.isArray(data.memories)
      ? data.memories
      : (data.memories && typeof data.memories === 'object')
        ? Object.keys(data.memories).flatMap(cid =>
            (Array.isArray(data.memories[cid]) ? data.memories[cid] : []).map(m => ({ ...m, charId: (m && m.charId) || cid })))
        : [];
    // ⚠️ 和 msgs 一样做 live 校验，别写孤儿记忆（v1.21.32 修，复审 #9）。
    //
    // 起因：消息那边有 `if (!live.has(cid)) { skippedChars++; continue; }`，
    // 而记忆这边没有 —— 导入「只有 messages+memories、没有 characters」的备份时，
    // 记忆被写进库、charId 是个不存在的角色 → 【孤儿记忆】：读不到也回收不了。
    // （报告实测：消息【没有】进库，只有记忆进了 —— 上轮"消息写孤儿"的描述不成立。）
    // ⚠️ ghostMems 的声明已挪到函数顶部（v1.21.54）：写在这里的话，出了这个块就看不见，
    //    末尾那句 typeof ghostMems !== 'undefined' 恒为 false —— 「跳过了 N 条记忆」
    //    永远弹不出来，注释承诺的「不再静默丢弃」等于没做。
    for (const m of memList) {
      if (!m || typeof m !== 'object' || !m.text) continue;
      const _cid = remap(m.charId || '');
      // ⚠️ 空 charId 也要拦（v1.21.36 修，复审 #2 —— 连续 2 轮未修）。
      //
      // 起因：`remap('')` 原样返回 ''，而 '' 是 falsy → `_cid &&` 直接短路 →
      // 【不检查就进库】→ charId='' 的孤儿记忆，mem.list() 永远查不到、删角色也清不掉。
      // 对照：消息侧写的是 `if (!live.has(cid))`，没有这个短路。
      if (!_cid || !live.has(_cid)) { ghostMems++; continue; }
      try {
        // ⚠️ 这一段历史上是【白名单式重建】，教训是同一个：少写一个字段就永久丢一个。
        //   · 漏 who（v0.4.1.4）→ 群记忆恢复后全退化成"全群共识"，甲的私事被读成大家都知道
        //   · 漏 untilHour/untilMinute（v1.21.25）→ 到期时刻推迟 8 小时
        //   · 记忆 OS 又加了 key/subject/scope/quote/sourceKind/status 五态…
        //     再抄一遍白名单等于把同一个坑留给下一个字段。
        //
        // 所以现在改成【整条交给 normalizeMemory】：它负责白名单校验 + 补默认值 +
        // 老备份缺字段兜底，导入和运行时走的是同一套规则（不会再出现
        // "库里是五态、导进来的却只有两态"这种事）。
        // 只有三处必须在进 normalize 之前处理，因为 normalize 不知道本机情况：
        //   ① charId 要按 remap 翻（认领成新角色 id）
        //   ② who 是成员 charId，同样要翻；翻完仍指向本机没有的人时【保持原样】——
        //      「把甲的私事读成大家都知道」比"她暂时想不起来"更糟
        //   ③ legacy 判据要看【备份里原本有没有这些字段】，normalize 会补默认值，
        //      补完就再也看不出是旧备份了
        const _legacy = m.legacy === true
          || (!m.mine && m.day == null && m.status == null && m.sourceMsgIds == null);
        await mem.add(normalizeMemory({
          ...m,
          id: m.id || uid(), charId: _cid, text: String(m.text),
          who: m.who ? String(remap(m.who)) : '',
          // 0.5.2 之前导出的备份没有那些字段 —— 标记出来，
          // 进角色时才有机会用 story.day 反推日期。
          // 自己手写的（mine）不标：用户写「明天」是他的自由。
          legacy: _legacy,
          mine: !!m.mine,
          freq: MEM_FREQ.has(m.freq) ? m.freq : 'normal',
          ts: typeof m.ts === 'number' ? m.ts : Date.now(),
        }));
      } catch { /* 单条坏掉不影响整体 */ }
    }
  }

  // ---- 记账 / 情景状态 ----
  let kvN = 0;
  if (want('kv') && Array.isArray(data.kv) && data.kv.length) {
    // ⚠️ 键名里嵌着 charId，必须跟着 remap（2026-09-29 自查发现）。
    //
    // 起因：这些键长这样 —— clock:<charId> / greeted:<charId> / memSummed:<charId>。
    // 单独角色导入时角色会被认领成新 id（见上面 remap 的说明），
    // 而这里原来是把备份里的键【原样】写回去 ——
    // 于是键指向一个本机根本不存在的旧 id：
    //   · 时间/开场白标记/记忆记账全部丢失（读的是新 id）
    //   · 旧 id 的键永远回收不了（删角色只按新 id 清）
    // clock:<id>:real 同理，多一段后缀也要一起翻。
    // ⚠️ 逐段找 id，不再假设"第一段后面就是 id"（v0.3.1 复查修）。
    //
    // 起因：原来是 indexOf(':') 切出 prefix，再把 rest 的第一段当 oldId ——
    // 只认两种形态：<prefix>:<oldId> 和 <prefix>:<oldId>:real。
    // 而 memZeroRetry 是三段式 <prefix>:<scope>:<charId>（charId 在最后），
    // 于是 rest 的第一段 'arch'/'sum' 被当成 oldId，remap 查不到、原样返回，
    // 键就带着【旧角色 id】原样写回本机 —— 指向一个不存在的角色：
    //   · 新 id 读不到这个计数（等于没导入）
    //   · 旧 id 的键永远回收不了（删角色只按新 id 清）
    // 逐段试就不会错：remap 是 id 映射表查找，段名（arch/sum/real）不在表里，
    // 原样返回；只有真正的角色 id 才会被换掉。天然支持将来任意段数的键。
    const pairs = data.kv.filter(e => e && isBackupKey(e.k)).map(e => {
      const parts = String(e.k).split(':');
      if (parts.length < 2) return e;
      let changed = false;
      for (let idx = 0; idx < parts.length; idx++) {
        const nid = remap(parts[idx]);
        if (nid !== parts[idx]) { parts[idx] = nid; changed = true; }
      }
      return changed ? { ...e, k: parts.join(':') } : e;
    });
    kvN = await kv.setMany(pairs);
  }

  // ---- 记账对齐（只在导入过聊天记录时做；没导记录就别动本机的账）----
  if (want('msgs')) {
    // 导入的对话要反映到累计序号上，否则节奏从头开始算，
    // 要再聊满一整个间隔才会首次总结（期间归档区有内容却毫无动作）。
    //
    // ⚠️ memSummed（"哪些已经总结过"）也要一起补上：备份里的记忆本来就是
    //    从这些对话总结出来的，不补的话导入后第一次总结会把整段历史重嚼一遍
    //    （白花 token + 记忆里出现重复条目）。
    // ⚠️ 只对【备份里真的出现过的角色】补账，而且只补【本次导进来的那些 id】
    //    （v0.3.1 复查修）。
    //
    // 起因：这里原来是 for (const c of await chars.all()) —— 本机【所有】角色都过一遍，
    // 还把每个角色的【全部】消息都塞进 memSummed。而 memSummed 是只进不出的单向门：
    // 进过一次就永远不会再被总结。
    // 于是给角色B导入一份「仅聊天记录」备份，会把角色A（本机原有、备份里根本没有）
    // 那些"攒着但还没到 memSummarizeEvery"的消息一并判成"总结过了"。
    // 后果：那些对话再也不会变成长期记忆；随后自动归档又按 already 把它们直接收走，
    // 内容最后只剩滚动摘要里一段散文。非归档的可见消息连记忆页那个
    // 「重新提炼长期记忆」都救不回来（那个按钮只清已归档的 id）。
    // 同一个循环还会顺手把无关角色的 memDedupeAt（查重水位）重置成当前条数，
    // 把本来要触发的自动整理整整推迟一轮。
    //
    // 键的形态：data.messages 是 { <charId>: [消息…] }（见 collectBackupPayload）。
    const imported = (data.messages && typeof data.messages === 'object') ? data.messages : {};
    for (const rawCid of Object.keys(imported)) {
      const cid = remap(rawCid);
      if (!cid || !(await chars.get(cid))) continue;   // 角色没落地（被跳过/认领失败），别记账
      try {
        const arr = Array.isArray(imported[rawCid]) ? imported[rawCid] : [];
        // 本机条数用本地读的，msgSeq 是"累计序号"口径，不能拿备份里的条数充数
        const n = (await msgs.list(cid, 0, true)).length;
        const cur = (await kv.get('msgSeq:' + cid, 0)) || 0;
        if (n > cur) await kv.set('msgSeq:' + cid, n);
        const acc = new Set(await kv.get('memSummed:' + cid, []) || []);
        const beforeN = acc.size;
        // ⚠️ 只加【备份里带来的】id，不是该角色的全部消息 ——
        //    合并导入时本机可能还有更新的、从没总结过的消息，那些不能记账。
        //
        // ⚠️ 而且还要满足"这一趟【真的把记忆也导进来了】"（v0.3.1 复查）：
        //    memSummed 的正当性来自"备份里的记忆本来就是从这些对话总结出来的"，
        //    可这句话在两种情况下不成立 ——
        //      · 「仅聊天记录」模式：压根不导记忆
        //      · 备份里这个角色本来就没有记忆（源码注释里就有实测：角色C 101 条 → 0 条）
        //    这两种情况下消息在本机【确实还没被总结过】，补上就等于永久判成
        //    "总结过了" —— 本地记忆永远长不出来（而且非归档的可见消息连
        //    「重新提炼长期记忆」都救不回来，那个按钮只清已归档的 id）。
        //    注意 data.memories 里的 charId 用的是【备份的】id，所以比 rawCid。
        const backMems = Array.isArray(data.memories)
          ? data.memories.filter(m => m && m.charId === rawCid) : [];
        if (want('mems') && backMems.length) {
          for (const m of arr) if (m && typeof m === 'object' && m.id) acc.add(m.id);
        }
        if (acc.size !== beforeN) await kv.set('memSummed:' + cid, [...acc]);
        // 节奏水位也对齐，免得刚导入就立刻触发一次总结
        await kv.set('memSumAt:' + cid, n);
        // ⚠️ 合并导入后把活动叶子推到【刚导进来那条线的末端】（v0.5.1.6，外部评审 §三）。
        //
        // 起因：本机的 branch:<cid> 还指着旧对话最后一句话。导进来的消息自带
        // parentId（新备份），seedParents 不会动它们 —— 于是整份导入内容挂在
        // 【非活动分支】上：数据在库里、屏幕上一条都不显示。
        // 用户看不出"导入成功但看不见"和"导入失败"的区别，只会重导一遍。
        //
        // 只在带进来了消息、且末端确实比当前叶子新时才推：完全还原没这条
        // （叶子跟着 kv 一起导入了），合并导入才是它要救的场景。
        try {
          const fresh = arr.filter(m => m && m.id && typeof m.ts === 'number');
          if (fresh.length) {
            const allNow = await msgs.list(cid, 0, true);
            const byId = new Map(allNow.map(m => [m.id, m]));
            let tip = '';
            let tipTs = -Infinity;
            for (const m of fresh) {
              const rec = byId.get(m.id);
              const t = Number((rec || m).ts) || 0;
              if (t > tipTs) { tipTs = t; tip = m.id; }
            }
            const curLeaf = await kv.get(leafKey(cid), '');
            const curTs = curLeaf && byId.has(curLeaf) ? (Number(byId.get(curLeaf).ts) || 0) : -Infinity;
            if (tip && tipTs > curTs) await setLeaf(cid, deepestIn(allNow, tip) || tip);
          }
        } catch { /* 推不动叶子不该让整次导入失败 */ }
        // 这里必须写记忆条数，不是消息条数（v1.21.25 修）。
        // 上一版写的是 n（消息数，可能几百），而读取侧当记忆条数用，
        // 又一个量纲错：导入完自动查重就再也不触发了。
        await kv.set('memDedupeAt:' + cid, (await mem.list(cid)).length);
      } catch { /* 单条失败不影响整体导入 */ }
    }
  }

  // ---- 小说层（v0.5.2）：一场戏一张卡 ----
  //
  // 两条规矩：
  //   ① 同 id 且 updatedAt 一样 = 同一份，跳过（不然每次导入都给自己复制一堆）；
  //   ② 同 id 但内容不同 = 真冲突 → 换新 id，原 id 记进 sourceSceneId，
  //      两份都留着。宁可多一篇，不能悄悄覆盖掉他写过的字。
  let scIn = 0;
  let scDup = 0;
  let scBad = 0;
  if (want('chars') && Array.isArray(data.scenes) && data.scenes.length) {
    try {
      const localSc = new Map((await scenes.all()).map(s => [s.id, s]));
      const batch = [];
      for (const raw of data.scenes) {
        if (!raw || !raw.id) { scBad++; continue; }
        const rec = normalizeScene({ ...raw, charId: raw.charId ? remap(raw.charId) : '' });
        const cur = localSc.get(rec.id);
        if (cur) {
          if ((cur.updatedAt || 0) === (rec.updatedAt || 0)) { scDup++; continue; }
          rec.sourceSceneId = rec.id;
          rec.id = newSceneId();
        }
        batch.push(rec);
        scIn++;
      }
      if (batch.length) await scenes.putMany(batch);
    } catch (e) {
      console.error('[导入] 小说导入失败', e);
    }
  }

  await loadChars();
  renderCharList();
  if (curCharId && !(await chars.get(curCharId))) {
    // 完全还原后原来那个角色可能没了，退回角色列表，别停在空白聊天页
    curCharId = null; curChar = null;
    showView('chars');
  } else if (curCharId) {
    curChar = await chars.get(curCharId);
    await renderMessages();
  }

  const bits = [];
  if (badMsgs) bits.push(`${badMsgs} 条记录格式不对，已跳过`);
  if (skippedChars) bits.push(`${skippedChars} 个角色的记录本机没有对应角色，已跳过`);
  if (claimed) bits.push(`${claimed} 个同名角色已合并到本机角色上`);
  if (charFail) bits.push(`${charFail} 个角色没写进去（多半是存储空间不够）`);
  // 接口地址 / Key 这类本机配置不从备份采纳（见 NO_IMPORT_SETTINGS），
  // 不说一声的话，换机的人会以为端点也跟着回来了。
  if (want('settings')) bits.push('接口地址和 Key 按本机的来（备份里那份不采纳）');
  // ⚠️ 被范围跳过的 solo 要如实报（v1.21.32 修，复审 #2）——
  // 以前静默丢弃，用户以为"导入完成"就万事大吉。
  // ⚠️ 现在这几个计数真的在函数顶部（v1.21.54），这两段终于会执行了；
  //    typeof 检查保留着也无害（防的是老版本遗留的写法）。
  if (typeof ghostMems !== 'undefined' && ghostMems) {
    bits.push(`${ghostMems} 条记忆的角色本机没有，已跳过`);
  }
  // 坏数据被逐条跳过的也要说（v1.21.54）——以前这种情况要么静默、要么整段世界书消失
  if (typeof badWb !== 'undefined' && badWb) {
    bits.push(`${badWb} 条世界书内容格式不对，已跳过`);
  }
  if (typeof droppedSolo !== 'undefined' && droppedSolo) {
    bits.push(`${droppedSolo} 条世界书条目的角色本机没有，已跳过`);
  }
  if (typeof wbTurnedOn !== 'undefined' && wbTurnedOn) bits.push('世界书原来是关着的，已帮你打开');
  if (kvN) bits.push(`记账 ${kvN} 项`);
  if (scIn) bits.push(`${scIn} 场戏`);
  if (scDup) bits.push(`${scDup} 场戏本机已有，没重复覆盖`);
  if (scBad) bits.push(`${scBad} 场戏格式不对，已跳过`);
  // ⚠️ 导入完之后，【内存里】那几份从 kv 读出来的东西要重新读一遍（v0.4.0）。
  //
  // 起因：酒馆正则那份表（kv 的 stRegex）现在跟着备份走了，但界面用的是
  //   loadStRegex() 在启动时读进内存的那一份 —— 不重读的话，用户「导入数据」之后
  //   设置页显示的、聊天时生效的，还是【导入之前】那批正则。
  //   表现是"导进来了但没生效"，而且没有任何报错。
  //   （dataAudit 同理：导入会改写 messages 表，对账结论要重算，不然那条
  //    "聊天记录表是空的"引导条会一直挂在屏幕上。）
  try { await loadStRegex(); } catch { /* 读不回来最多正则列表是旧的，不挡导入完成 */ }
  renderDataBanner().catch(() => {});
  toast(bits.length ? `导入完成（${bits.join('；')}）` : '导入完成', bits.length ? 4500 : 2200);
}

async function importData(file, mode) {
  const txt = await file.text();
  // 外来文件一律走 parseJsonSafe（v0.4.2.1）：备份是要发给别人、传网盘的东西，
  // 里面的键名不能有机会改写我们合并出来的对象原型。
  const data = parseJsonSafe(txt);
  // ⚠️ 同上放宽（v1.21.28，复审 新8_）——世界书导出的文件没有 characters。
  // ⚠️ 再把话说准一点（v0.3.1）：酒馆的世界书只有 entries，用户拖进「导入备份」
  //    就会撞上这句。原来只说「文件格式不对」，他不会知道这东西该从世界书页进。
  if (!data.characters && !data.groups && !data.solo && !data.messages) {
    if (data.entries) throw new Error('这是世界书文件，请从「设置 → 世界书 → 导入世界书文件」进来');
    throw new Error('文件格式不对');
  }
  if (!mode) throw new Error('没有选择导入方式');

  await applyImportWithConfirm(data, mode, file);
}

/**
 * 导入前的二次确认 + 真正落库（v0.5.4.3）。
 * 「选文件导入」和「从最近一份自动备份恢复」两条路共用 ——
 * 恢复也是一次不可逆的整库替换，确认话术和计数不能有两套。
 */
async function applyImportWithConfirm(data, mode, file) {
  const survey = surveyBackup(data);
  const localCounts = await dbAdmin.counts();

  // 模式 1 的二次确认：不可逆，必须让用户看清要删多少
  if (mode.wipe) {
    const ok = await confirmBox(
      '完全还原会先删掉本机数据',
      `<p>即将<b>永久删除</b>本机：</p>` +
      `<p>· ${localCounts.characters} 个角色<br>· ${localCounts.messages} 条聊天记录<br>` +
      `· ${localCounts.memories} 条长期记忆<br>· ${localCounts.wbGroups} 组 + ${localCounts.wbSolo} 个单独世界书</p>` +
      `<p>然后换成这份备份里的 ${survey.chars} 个角色 / ${survey.msgs} 条记录 / ${survey.mems} 条记忆。</p>` +
      `<p><b>无法撤销。</b>确定要继续吗？</p>`,
      '删除并导入'
    );
    if (!ok) { toast('已取消'); return false; }
  }
  await applyImport(data, mode, file);
  return true;
}

/**
 * 从最近一份自动备份恢复（v0.5.4.3）。
 *
 * 为什么要有：备份一直只写不读 —— 出事时用户得自己进文件管理器找到那个 json，
 * 再走「导入数据 → 选完全还原」。而 EXTERNAL / DATA 两个目录在 Android 11+
 * 文件管理器根本进不去，等于那两份备份对用户不可用。所以把「最近那份」做成一个按钮。
 *
 * ⚠️ 恢复前先强制写一份当前备份当回滚点：恢复是「先清空再写入」，
 *    中途断电/被杀会留下残缺数据。回滚点让「恢复错了」还有退路。
 */
async function restoreFromAutoBackup() {
  const FS = capPlugin('Filesystem');
  if (!FS) { toast('这个环境没有文件系统（桌面浏览器不支持自动备份）', 4000); return; }
  let r = null;
  try { r = await readLatestBackup({ FS, directories: BACKUP_DIRS }); }
  catch (e) { r = { ok: false, reason: 'read-failed', error: String((e && e.message) || e) }; }
  if (!r || !r.ok) {
    toast('读不到自动备份：' + verifyReasonText((r && r.reason) || 'none'), 5000);
    return;
  }
  // 回滚点（写不成也不挡：先让人把数据救回来更要紧）
  let rollback = '';
  try {
    const w = await autoBackupIfDue({ kv, FS, collect: collectBackupPayload, intervalMs: 0 });
    if (w && w.ran) rollback = w.name || '已写';
  } catch { /* 没写成，下面确认框里会明说 */ }
  const c = await dbAdmin.counts();
  const mb = Math.round(((r.bytes || 0) / 1048576) * 10) / 10;
  const ok = await confirmBox('从自动备份恢复',
    `<p>用最近一份自动备份覆盖这台手机上的全部数据：</p>` +
    `<p>· 备份：<b>${esc(r.name || '')}</b>（${mb} MB）</p>` +
    `<p>· 现在的 ${c.characters} 个角色 / ${c.messages} 条记录 / ${c.memories} 条记忆会被<b>替换</b>。</p>` +
    `<p>${rollback ? '恢复前已经把当前数据另存了一份（' + esc(rollback) + '），实在不行还能再导回来。' : '⚠️ 没能先另存当前数据，恢复后旧数据无法找回。'}</p>`,
    '恢复');
  if (!ok) return;
  const mode = { parts: ['settings', 'chars', 'msgs', 'mems', 'wb', 'kv'], wipe: true };
  try {
    await applyImport(r.data, mode, null);
    toast('已恢复：' + (r.name || ''), 4000);
    setTimeout(() => location.reload(), 900);
  } catch (e) {
    toast('恢复失败：' + ((e && e.message) || e), 6000);
  }
}

// ================= 事件绑定 =================
/**
 * 滑杆防误触（v1.21.31）。
 *
 * 起因（反馈）：「对于『对话参数』里的那些进度条设置会经常误触」——
 * 在设置页上下滚动时，手指落到 range 上就会被浏览器当成拖动，值被改掉。
 *
 * 做法：touchstart 记起点；touchmove 判断主方向 ——
 *   · 垂直为主（|dy| > |dx|）→ 给这个滑杆加 .no-drag（pointer-events:none），页面照常滚
 *   · 水平为主 → 正常拖动改值
 * touchend 时清掉标记，下次进来自会重判。
 *
 * 为什么不用 preventDefault：那会连页面滚动一起吃掉，反而更糟。
 * 为什么用 pointer-events 而不是 disabled：disabled 会让 :active 之类样式失效，
 * 而且用户真去拖它时要能立刻恢复 —— 单靠 CSS 类更容易撤。
 */
function bindRangeGuard() {
  // ⚠️ 第二版（v1.21.32 修，复审 #5）。第一版【根本没防住】，记录在此：
  //
  // 第一版只在【touchmove 判定为竖向】时才加 .no-drag —— 但那是【事后】的：
  //   range 滑杆在 `touchstart`（手指刚落下）那一刻就按落点改值了，这是浏览器原生行为。
  // 实测（CDP 派发真实触摸）：起始 1 → 仅 touchstart 后 = 1.65 → 点保存落库 1.65。
  // 而我当时的测试用 dispatchEvent(TouchEvent) 【合成事件】验证 —— 合成事件复现不出原生行为，
  // 于是我得到了"值没被改"的假通过。**合成事件 ≠ 真实触摸**，这是第四次同类假通过。
  //
  // 现在：touchstart 先【记原值】，判定为竖向滑动后【回滚并派发 input】。
  // 同时把 mouse/pointer 路径也纳入（桌面端拖滑杆同样不该被误触）。
  let sx = 0, sy = 0, locked = null, decided = false, preVal = null;
  const RANGES = 'input[type="range"]';
  const mark = (e) => {
    const el = e.target && e.target.closest ? e.target.closest(RANGES) : null;
    if (!el) { locked = null; return; }
    const p = e.touches ? e.touches[0] : e;
    sx = p.clientX; sy = p.clientY;
    locked = el; decided = false;
    preVal = el.value;              // ← 关键：原生改值【之前】先记下来
  };
  const judge = (e) => {
    if (!locked || decided) return;
    const p = e.touches ? e.touches[0] : e;
    const dx = Math.abs(p.clientX - sx);
    const dy = Math.abs(p.clientY - sy);
    if (dx < 6 && dy < 6) return;   // 手指刚落下的抖动，先不判
    decided = true;
    if (dy > dx) {
      // 竖着滑 = 想滚页面 → 锁住它，并把【已经被原生改掉的值】还原回去
      locked.classList.add('no-drag');
      if (preVal !== null && locked.value !== preVal) {
        locked.value = preVal;
        locked.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
  };
  const clear = () => {
    if (locked) locked.classList.remove('no-drag');
    locked = null; decided = false; preVal = null;
  };
  document.addEventListener('touchstart', mark, { passive: true });
  document.addEventListener('touchmove', judge, { passive: true });
  document.addEventListener('touchend', clear, { passive: true });
  document.addEventListener('touchcancel', clear, { passive: true });
  // 桌面/鼠标路径：拖滑杆本身是正常操作，不拦；这里只保证手势结束时清状态。
  document.addEventListener('mousedown', mark, { passive: true });
  document.addEventListener('mousemove', (e) => { if (e.buttons) judge(e); }, { passive: true });
  document.addEventListener('mouseup', clear, { passive: true });
}

function bindEvents() {
  bindRangeGuard();
  $('btn-chars').onclick = () => { renderCharList(); showView('chars'); };

  // 聊天栏点她的头像/名字 → 直接进她的编辑页（不用绕「角色列表」）
  const openCurCharEdit = () => {
    if (!curCharId) { toast('还没选角色'); return; }
    // ⚠️ 群聊要进「改成员」，不能进普通角色编辑页（v0.4.0）。
    //    那页能改人设，而群的人设是每次载入从成员【算出来】的 ——
    //    在那儿改完，下次进 App 就被覆盖回去，用户只会觉得"改了没用"。
    //    角色列表里的 ✎ 早就绕开了这条路，头顶这个入口一开始漏了。
    openEditFor(curCharId);
  };
  $('chat-avatar').onclick = openCurCharEdit;
  $('chat-titletxt').onclick = openCurCharEdit;
  $('btn-chars-back').onclick = goBack;
  // 搜聊天记录（v0.5.4.7）：输入即搜，300ms 防抖 —— 每个键都全表扫一次会卡输入框
$('btn-search-open').onclick = () => openSearch('');
$('search-close').onclick = closeSearch;
$('search-input').oninput = (e) => {
  const q = e.target.value;
  clearTimeout(_searchTimer);
  _searchTimer = setTimeout(() => { runChatSearch(q); }, 300);
};
$('btn-new-char').onclick = () => openPresetPicker();
  $('btn-new-char2').onclick = () => openPresetPicker();
  // 新建群聊（v0.4.0）：群就是"成员是一组人的角色"，所以入口和建角色并排
  const ngBtn = $('btn-new-group');
  if (ngBtn) ngBtn.onclick = () => openGroupChatCreator();
  $('btn-preset-back').onclick = () => { renderCharList(); goBack(); };
  $('btn-about-back').onclick = () => goBack();
  $('btn-about-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(REPO_URL); toast('地址已复制'); }
    catch { toast('复制不了，长按上面那行手动选吧'); }
  };
  $('btn-edit-back').onclick = goBack;
  $('btn-edit-save').onclick = async () => {
    // 直接挂 saveCharEdit 的话，中途抛错（配额满、写入失败）会变成未处理的
    // rejection：界面卡在编辑页、也没有任何提示，用户只会以为是自己没点上。
    try { await saveCharEdit(); }
    catch (err) { toast('保存失败：' + ((err && err.message) || err), 4200); }
  };
  // 右上角 ⚙ → 拉开右侧抽屉（不再是整页设置）。
  // 旧设置页保留，从抽屉的「全部设置」进 —— 老用户习惯不变，e2e 也不会挂。
  $('btn-settings').onclick = () => openDrawer();

  // 阅读模式的退出键（v0.5.1.5）。挂在这里而不是每次 setReading 里 ——
  // 这是静态按钮，重绘不会把它换掉，反复 addEventListener 会叠。
  if ($('read-exit')) $('read-exit').onclick = () => { setReading(false); };

  // 引导条：点一下直接进设置，并滚到 / 聚焦到 API Key 输入框（v1.21.40）。
  // 那次 setTimeout 是必须的 —— 抽屉有 .34s 的滑出动画（见 style.css 的 .view），
  // 立刻 scrollIntoView 算的还是旧布局，会滚不到位。
  // v0.5.3.2（清单 §3.2 L2）：不再直接把人丢进设置页 —— 二十多个折叠项里自己
  // 找第二、第三步，等于把「怎么配」这道题留给他。先给一个只讲三步的半屏 sheet，
  // 里面就能粘、能测、能存；要换服务商才去设置页。
  $('setup-banner').onclick = () => { openKeySheet(); };

  // 配 Key sheet / 示例卡（v0.5.3.2，清单 §3.2）
  if ($('ks-test')) $('ks-test').onclick = () => { testKeyFromSheet(); };
  if ($('ks-save')) $('ks-save').onclick = () => { saveKeyFromSheet(); };
  if ($('ks-later')) $('ks-later').onclick = () => { closeKeySheet(); };
  if ($('ks-change')) $('ks-change').onclick = () => { closeKeySheet(); openApiSettings(); };
  if ($('ks-demo')) $('ks-demo').onclick = () => { closeKeySheet(); openDemoCard(); };
  if ($('ks-key')) $('ks-key').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); testKeyFromSheet(); }
  });
  if ($('demo-cancel')) $('demo-cancel').onclick = () => { closeDemo(); };
  if ($('demo-go')) $('demo-go').onclick = () => { startWithDemo(); };

  // 设置页里那个「测试连接」（v0.5.3.2，清单 §3.2）——
  // 和 sheet 里的是同一个 testConnection，只是把结果写在 #s-testconn 上。
  if ($('btn-testconn')) $('btn-testconn').onclick = async () => {
    const out = $('s-testconn');
    if (out) { out.textContent = '正在连…'; }
    const r = await testConnection({ apiKey: S.apiKey, baseUrl: S.baseUrl, model: S.model, provider: S.provider });
    if (r.ok) { if (out) out.textContent = tt('通了') + ' · ' + r.ms + 'ms'; return; }
    const info = explain({ kind: r.kind, status: r.status, detail: r.msg });
    if (out) out.textContent = info.title;
    toast(info.title, 3600);
  };

  // 备份提醒（0.5.3.5）：直达「我的设置 → 数据」那一栏，导出按钮就在眼前。
  // ⚠️ 不能直接 showView('mine') 就完事 —— 那是二十多个折叠项的长页面，
  //    用户还得自己找「数据」在哪，等于把「怎么备份」这道题又留给他。
  const bb = $('backup-banner');
  if (bb) bb.onclick = () => {
    showView('mine');
    setTimeout(() => {
      const sec = $('data-sec');
      if (sec) sec.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }, 380);
  };

  // 数据对账引导条（v0.4.0）：发现"记账还在、记录没了"时点它直达数据那一栏。
  // ⚠️ 复用的 setTimeout 理由同上 —— 抽屉有 .34s 的滑出动画。
  const db = $('data-banner');
  if (db) db.onclick = () => {
    openDrawer();
    setTimeout(() => {
      const b = [...document.querySelectorAll('#drawer-menu [data-wb-drawer]')].find(x => x.dataset.wbDrawer === 'settings');
      if (b) b.click();
      setTimeout(() => {
        const el = $('backup-health');
        if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 450);
    }, 400);
  };
  $('btn-set-back').onclick = () => { applyTheme(); updateStatus(); goBack(); };
  $('btn-mine-back').onclick = () => { applyTheme(); updateStatus(); goBack(); };
  bindWorldbook();

  // 「导出当前角色的对话（Markdown）」（v1.21.48）。
  // 用 ?. 是故意的：这个按钮在设置页里，而 bindEvents 里也有一段要跑 ——
  // 万一以后有人把按钮挪走，这里不该连带把后面的绑定全炸掉。
  $('btn-export-md') && ($('btn-export-md').onclick = exportChatMarkdown);

  // 「＋」附加功能抽屉（v0.4.4）：功能表在 TURN_CMDS，抽屉内容每次打开时重画
  $('btn-plus').onclick = () => toggleCmdDrawer();
  // 审计 F18：抽屉不能只认加号自己 —— 点输入框、点聊天区也该收起来（微信就是这样）。
  //   挂在 document 的冒泡末尾，抽屉内部和加号自己的点击自然被排除在外，
  //   所以不用去动它们各自的 handler。加号那次 onclick 先跑、这里再判一次，不会打架。
  document.addEventListener('click', (e) => {
    const box = $('cmd-drawer');
    if (!box || box.classList.contains('hidden')) return;
    // ⚠️ instanceof 是给 tsc 收窄用的（e.target 是 EventTarget，没有 closest）——
    //    运行时不写它也照样对，但门禁的类型噪音基线会被它顶上去。
    const t = e.target instanceof Element ? e.target : null;
    if (t && (t.closest('#cmd-drawer') || t.closest('#btn-plus'))) return;
    toggleCmdDrawer(false);
  });
  renderCmdDrawer();

  $('btn-send').onclick = () => send();
  // 「续写」（v1.21.48）：你不打字，她也接着往下写。
  // ⚠️ 必须传 {cont:true}，不能直接 send —— 不带参数的 send 会去读输入框，
  //    空的时候第一行就 return 了，按钮看起来就是坏的。
  $('btn-continue').onclick = () => send({ cont: true });
  // v0.5.1.7：停止键也要掐掉已经排上的下一段。
  // 原来这里只 abort 在途请求，而自动串联排队的那 1.2 / 2.5 秒里【没有】在途请求 ——
  // 按下去等于什么都没发生，时间一到照样发。
  $('btn-stop').onclick = () => { cancelChain('自动续写已停'); if (abortCtl) abortCtl.abort(); };

  $('input').addEventListener('input', () => { syncInput(); queueSaveDraft(); });
  // 切到后台 / 离开页面时强制写一次（防抖还没到点就被杀掉的情况）。
  window.addEventListener('pagehide', () => { saveDraftNow(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveDraftNow(); });
  $('input').addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229) return;   // 输入法选词中，回车是在选候选词
    if (e.key !== 'Enter' && e.key !== 'Return') return;
    if (e.shiftKey) return;          // Shift+Enter 什么时候都换行，老习惯不变
    // 「回车换行」这一档（v1.21.48）：什么都不做、也不 preventDefault，
    // 让浏览器自己插换行。安卓上没有 Ctrl，所以这一档只能靠【发送】按钮发。
    if (S.enterSend === false) return;
    e.preventDefault();
    send();
  });

  // 图片（v0.4.4）：按钮从输入行挪进了「＋」抽屉，逻辑原样抽成 pickImages()
  // （见 renderAttachPreview 下面那段）—— 抽屉里点「发送图片」调它。

  // 角色编辑：滑块实时显示数值
  $('e-temp').oninput = e => { $('e-v-temp').textContent = String(Number(Number(e.target.value).toFixed(2))); };
  $('e-maxtok').oninput = e => { $('e-v-maxtok').textContent = e.target.value; };
  $('e-ctx').oninput = e => { $('e-v-ctx').textContent = e.target.value; };
  $('e-delay').oninput = e => { $('e-v-delay').textContent = Number(e.target.value).toFixed(1) + 'x'; };

  // 角色编辑：头像
  $('btn-pick-avatar').onclick = () => $('e-avatar-file').click();
  $('e-avatar-file').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';                    // 允许再次选同一张
    if (!file) return;
    try {
      const raw = await fileToDataUrl(file);
      const big = await compressImage(raw, 1600, 0.95);   // 先压一下再进裁剪器，避免卡顿
      openCropper(big);
    } catch (err) {
      toast('图片读取失败：' + err.message);
    }
  };

  // 角色编辑：外貌
  $('e-look').oninput = refreshLookCount;

  /**
   * 把外貌【立刻】存进角色，不等右上角 ✓。
   *
   * ⚠️ 外貌分两层，别混：
   *   · appearance     —— 长期基线。由右上角 ✓（saveCharEdit）写入。
   *   · appearanceLive —— 临时覆盖。由「立即生效」写入，优先级更高。
   * 注入时 Live 有值就用 Live，没有才用 appearance。
   *
   * 这样「清除」才能做到"丢掉临时覆盖、回落到上次保存的样子"，
   * 而不是把用户辛苦打的字也一起抹了。
   */
  const saveLookNow = async () => {
    if (!editingId) { toast('先保存角色，外貌才有归属'); return false; }
    const c = await chars.get(editingId);
    if (!c) { toast('角色不存在了'); return false; }
    await chars.put({ ...c, appearanceLive: $('e-look').value, appearanceOn: $('e-look-on').checked, updatedAt: Date.now() });
    await loadChars();
    if (curCharId === editingId) curChar = allChars.find(x => x.id === editingId) || curChar;
    return true;
  };

  // 「立即生效」：存 + 立刻生效。框里是空的也照存 —— 等于告诉她"没有额外状态"。
  $('e-look-apply').onclick = async () => {
    const btn = $('e-look-apply');
    btn.disabled = true;
    try {
      if (!(await saveLookNow())) return;
      refreshLookCount();
      const n = ($('e-look').value || '').trim().length;
      toast(n ? ('已生效（' + n + ' 字），下一句她就按这个来') : '已生效：当前没有额外状态', 2600);
    } catch (err) {
      toast('保存失败：' + ((err && err.message) || err));
    } finally { btn.disabled = false; }
  };

  // 「清除」：撤掉「立即生效」那份临时覆盖，回落到上次「保存」的样子。
  // 文本框也跟着还原 —— 不再一刀切清空，用户写的字不会白丢。
  $('e-look-clearlive').onclick = async () => {
    if (!editingId) { toast('先保存角色，外貌才有归属'); return; }
    const c = await chars.get(editingId);
    if (!c) { toast('角色不存在了'); return; }
    const live = (c.appearanceLive || '').trim();
    if (!live) { toast('没有需要清除的临时外貌'); return; }
    const ok = await confirmBox('清除临时外貌',
      '<p>撤掉「立即生效」的那份，回到你上次<b>点右上角 ✓ 保存</b>的样子。</p>'
      + '<p>文本框会还原成那一刻的内容，<b>你写的字不会丢</b>。</p>', '清除');
    if (!ok) return;
    try {
      const kept = (k, d) => (k || d);
      await chars.put({ ...c, appearanceLive: '', appearanceOn: $('e-look-on').checked, updatedAt: Date.now() });
      await loadChars();
      if (curCharId === editingId) curChar = allChars.find(x => x.id === editingId) || curChar;
      // 文本框还原成长期基线
      $('e-look').value = kept(c.appearance, '');
      refreshLookCount();
      toast(kept(c.appearance, '') ? '已清除，回到上次保存的样子' : '已清除，她不再有当前外貌设定');
    } catch (err) {
      toast('清除失败：' + ((err && err.message) || err));
    }
  };

  $('e-look-img').onclick = () => $('e-look-file').click();
  $('e-look-file').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';                 // 允许再次选同一张
    if (!file) return;
    const btn = $('e-look-img');
    const old = btn.textContent;
    btn.disabled = true;
    btn.textContent = '识别中…';
    try {
      const raw = await fileToDataUrl(file);
      const small = await compressImage(raw, 1024, 0.85);   // 压一下再发，省流量也省 token
      const text = await describeAppearance(small);
      if (!text) { toast('没识别出内容，换一张试试'); return; }
      appendLook(text);
      toast('已加到框里，确认后点「立即生效」', 3000);
    } catch (err) {
      toast('识别失败：' + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  };

  // 裁剪器按钮
  $('btn-crop-cancel').onclick = () => {
    cropImg = null;
    goBack();
  };
  $('btn-crop-ok').onclick = async () => {
    try {
      const dataUrl = getCroppedDataUrl();
      cropImg = null;
      if (cropTarget === 'group') {
        // 群头像（v0.4.1.2）：和角色头像走【同一个裁剪器】——
        // 用户反馈"选完直接存太敷衍，要能预览、能挪位置"。
        const gid = cropGroupId;
        cropGroupId = '';
        if (gid) {
          const cur = await chars.get(gid);
          if (cur) {
            cur.avatar = dataUrl;
            await chars.put({ ...cur, updatedAt: Date.now() });
            await loadChars();
            renderCharList();
            if (curCharId === gid) await selectChar(gid);
          }
        }
        goBack();
        toast('群头像已更新');
        if (gid) editGroupChat(gid);   // 回到群设置，接着改别的
      } else if (cropTarget === 'me') {
        await saveSettings({ myAvatar: dataUrl });
        renderMyAvatar();
        goBack();
        await renderMessagesIfIdle();   // 纯视觉改动，不值得为它清掉正在打字的气泡
        toast('你的头像已更新');
      } else {
        editingAvatar = dataUrl;
        $('e-avatar-prev').innerHTML = `<img src="${esc(editingAvatar)}" style="width:100%;height:100%;object-fit:cover">`;
        goBack();
        toast('头像已更新，记得点右上角 ✓ 保存');
      }
    } catch (err) {
      toast('裁剪失败：' + err.message);
    }
  };
  bindCropDrag();
  bindClockEditor();

  // 我的头像
  $('btn-pick-my-avatar').onclick = () => $('my-avatar-file').click();
  $('my-avatar-file').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw = await fileToDataUrl(file);
      const big = await compressImage(raw, 1600, 0.95);
      openCropper(big, 'me');
    } catch (err) {
      toast('图片读取失败：' + err.message);
    }
  };
  $('btn-clear-my-avatar').onclick = async () => {
    await saveSettings({ myAvatar: null });
    renderMyAvatar();
    await renderMessagesIfIdle();   // 同上，纯视觉
    toast('已恢复默认头像');
  };

  // 删除角色
  $('btn-del-char').onclick = async () => {
    if (!editingId) return;
    // ⚠️ 生成中不许删角色（v1.21.52）：在途请求不会因为角色被删就停下，
    // 它走到 AbortError 分支时照样把半截回复落库，而 charId 用的是【发送时冻结的】那个
    //（也就是刚被删掉的）角色 —— 留下一条看不见、导不出、删不掉的孤儿消息，
    // 带图的话能占几 MB，永久趴在 IndexedDB 里。
    // ⚠️ 还要挡 _memBusy（v0.3.1 复查）：见 destructiveBlocked 的说明 ——
    //    后台记忆任务会按【发送时冻结的 charId】把记忆写回刚被删掉的角色。
    if (destructiveBlocked('删角色')) return;
    // 删除范围（v1.21.59 起）：角色本体 + 聊天记录（含归档的）+ 长期记忆 + 世界书里的成员身份和单独条目。
    // 以前记忆是特意留着的（注释还写着"记忆是全局共用的"，那句是错的），
    // 结果是删完角色，她的记忆留下当孤儿。现在一并清掉，只清她自己那份。
    // ⚠️ 这条不可恢复，所以文案要说明白删的是什么。
    if (!confirm('删除这个角色？\n\n她的聊天记录和长期记忆会一起删除，无法恢复。\n（别的角色不受影响）')) return;
    // ⚠️ 世界书也要一起清（v1.21.24 修，审计第 4 条）。
    //
    // 起因：db.js 里 wb.purgeChar() 实现完整、e2e-worldbook 也覆盖了，
    // 但【全项目零调用】—— 属于"函数写好了、接线忘了"。
    // 后果：角色组的 members 永久留着不存在的 charId（组列表显示"3 人"却只列 2 个），
    // wbSolo 整条残留成永远回收不了的孤儿数据。
    //
    // ⚠️ v0.4.0 复查：这一整段（清世界书 + 删角色 + 清 kv 键 + 切走会话）
    //    抽成了 purgeCharEverywhere() + settleAfterDelete()，两个入口共用。
    //    抽出来的理由是【群也要能删】—— 抄第二份的话，以后加一样就漏一样，
    //    而这个位置历史上已经漏过三次（下面那段注释原本就记着）。
    //    kv 键的清理同时从"按前缀清单"改成"扫尾缀"，理由见那个函数里的注释。
    await purgeCharEverywhere(editingId);
    await settleAfterDelete(editingId);
    toast('已删除');
  };

  // 折叠面板：设置页里这几块都收起来，点开才展开
  const fold = (headId, wrapId, onOpen) => {
    const head = $(headId), wrap = $(wrapId);
    if (!head || !wrap) return;
    head.onclick = async () => {
      const open = wrap.classList.toggle('open');
      head.classList.toggle('open', open);
      if (open && onOpen) await onOpen();
    };
  };
  fold('mem-set-fold', 'mem-set-wrap', refreshMemOverflow);   // 记忆节奏（全局参数）
  fold('arch-fold', 'arch-wrap', renderArchiveHint);   // 归档旧对话

  // 联网搜索折叠头的角标：函数本身提到了模块级（见 searchKeyFor 旁边）
  refreshSearchHint();

  // ================= 重新提炼长期记忆 ==================
  // 治的是 v1.20.20 之前那个 bug：parseMemJson 解析失败时静默返回 []，
  // summarizeChunk 把它当成"模型说没有新的"，于是【照常把整批 id 推进 memSummed】——
  // 那些对话从此被判定"看过了"，永远不再提炼，内容永久丢失。
  //
  // 实测（2026-09-29 用户真实备份）：角色Q 195 条对话只剩 1 条记忆，
  // memSummed 里却记着 151 个 id；全库 2291 条消息总共只产出 36 条记忆。
  //
  // 好消息是【消息原文一条都没丢】—— 归档只是打了个 archived 标记，
  // 所以只要把这些 id 从 memSummed 里摘掉，下次整理会重新读、重新提炼。
  //
  // ⚠️ 不动 messages / memories 里的任何内容，只动 memSummed 这一个记账键。
  async function reExtractMemories(charIds) {
    let cleared = 0, chars = 0;
    for (const cid of charIds) {
      const before = await kv.get('memSummed:' + cid, []) || [];
      if (before.length) {
        // 只清【已归档】那些：未归档的本来就会在正常节奏里被总结，
        // 一起清掉等于让它们多提炼一遍（白花 token）。
        // ⚠️ 第三个参数必须是 true（v1.21.54 修，审计发现）。
        // msgs.list(cid) 默认【不含归档】，于是下一行的 filter(m => m.archived) 永远是空集：
        // keep === before、cleared 恒为 0 —— 这个按钮（以及「全部角色」那个）
        // 从上线起就没清掉过任何一条标记，界面却每次都说「已解除 0 条」。
        // 它的用途恰恰是修"老对话被标成提炼过、记忆却是空的"，等于一直是死的。
        const arr = await msgs.list(cid, 0, true);
        const archivedIds = new Set(arr.filter(m => m.archived).map(m => m.id));
        const keep = before.filter(id => !archivedIds.has(id));
        cleared += before.length - keep.length;
        await kv.set('memSummed:' + cid, keep);
      }
      // 注：这里【只是计数】。原来的注释说"把归档水位推回去"，但没有任何代码在动
      // memArchiveAt / memArchiveLastAt —— 注释与实现不符（v1.21.54 如实改掉），
      // 清完 memSummed 之后 autoArchiveIfNeeded 自然会把这段再走一遍，不需要额外推水位。
      chars++;
    }
    return { cleared, chars };
  }

  const resumHint = $('resum-hint');
  const setResumHint = (t) => { if (resumHint) resumHint.textContent = t; };

  $('btn-mem-resum').onclick = async () => {
    if (!curCharId) { toast('先选一个角色'); return; }
    const c = await chars.get(curCharId);
    const ok = await confirmBox('重新提炼长期记忆',
      '<p>把 <b>' + esc(c?.name || '当前角色') + '</b> 已经归档的老对话<b>重新读一遍</b>，'
      + '把当初漏掉的记忆补回来。</p>'
      + '<p>· 只动"哪些对话提炼过"这个记账，<b>聊天记录一条不动</b><br>'
      + '· 已有的长期记忆也<b>不会被删</b><br>'
      + '· 会花一些 API 额度（要重新过一遍模型）</p>', '开始重新提炼');
    if (!ok) return;
    setResumHint('正在处理…');
    const r = await reExtractMemories([curCharId]);
    setResumHint('已解除 ' + r.cleared + ' 条对话的"已提炼"标记，点「立即整理记忆」或等下一轮自动补。');
    toast('已解除 ' + r.cleared + ' 条，接下来会自动重新提炼', 4000);
  };

  $('btn-mem-resum-all').onclick = async () => {
    const all = await chars.all();
    const ok = await confirmBox('重新提炼全部角色',
      '<p>对全部 <b>' + all.length + ' 个角色</b>做同样的事。</p>'
      + '<p>聊天记录和已有记忆都不动，只是让老对话重新被读一遍。<br>'
      + '<b>会花明显多一些的 API 额度</b>，而且要跑一阵子。</p>', '全部重新提炼');
    if (!ok) return;
    setResumHint('正在处理…');
    const r = await reExtractMemories(all.map(c => c.id));
    setResumHint('已解除 ' + r.cleared + ' 条对话的"已提炼"标记（涉及 ' + r.chars + ' 个角色）。');
    toast('已解除 ' + r.cleared + ' 条，接下来会陆续重新提炼', 4200);
  };
  fold('mem-fold', 'mem-wrap', renderMem);   // 已记住的事（按人物分组）
  // 联网搜索（原本是平铺的一大块，和设置页其它区块样式不一致，2026-09-29 收进折叠）
  fold('search-fold', 'search-wrap', refreshSearchHint);
  fold('e-mem-fold', 'e-mem-wrap', () => renderCharMem(editingId));  // 角色页：她的记忆
  fold('e-more-fold', 'e-more-wrap');   // 角色页：打字/分段/提示（次要项，默认收起）
  // 角色页：表达方式（一整段，最长的一块，默认收起 —— 不挡着下面的「节奏与细节」「长期记忆」）
  fold('e-exp-fold', 'e-exp-wrap');
  fold('look-fold', 'look-wrap', refreshLookCount);   // 角色页：外貌（她此刻的样子）
  // 角色页：「他的设定」「他的居处」（v1.21.47，从 ⚙ 里搬过来的）
  fold('e-mine-fold', 'e-mine-wrap', refreshEditMineBrief);
  fold('e-home-fold', 'e-home-wrap', refreshEditMineBrief);
  fold('e-canon-fold', 'e-canon-wrap', refreshEditMineBrief);   // 角色页：后来补的设定（v0.5.3）
  fold('e-addr-fold', 'e-addr-wrap', refreshEditAddrBrief);
  fold('name-fold', 'name-wrap', refreshNameHint);
  fold('mine-fold', 'mine-wrap', refreshMineHint);   // 设置页「我的设定」（v0.5.5.2）
  $('e-mine').oninput = refreshEditMineBrief;
  $('e-home').oninput = refreshEditMineBrief;
  $('e-canon').oninput = refreshEditMineBrief;
  // v0.5.5.2：这个按钮原来叫「填回默认」，填的是 DEFAULTS.myProfile 那段 570 字模板。
  //   默认值改成空之后，「填回默认」= 清空输入框 —— 而确认框还写着「换成默认的那份」，
  //   点下去会静默删掉用户写的东西。现在改成「撤销修改」：恢复成打开这个角色时框里那份。
  //   取值方式和 11469 行一致：角色有值用角色的，没有才用全局的。
  $('btn-e-mine-reset').onclick = async () => {
    const ok = await confirmBox('撤销修改',
      '<p>把框里的内容恢复成<b>上次保存的那一份</b>？</p>'
      + '<p>只改上面的框，<b>不会删掉任何已保存的内容</b>——想真的生效再点右上角 ✓。</p>', '撤销修改');
    if (!ok) return;
    const c = editingId ? await chars.get(editingId) : null;
    $('e-mine').value = (c && c.myProfile !== undefined) ? c.myProfile : (S.myProfile || '');
    refreshEditMineBrief();
    toast('已恢复成上次保存的内容');
  };
  $('btn-e-mine-apply').onclick = () => openPickChars('myProfile', '你的设定', $('e-mine').value);
  $('btn-e-home-apply').onclick = () => openPickChars('myEnv', '你的居处', $('e-home').value);
  // 人设 / 开场白：入口行 + 弹窗（v1.21.58）。
  // 这里只负责"把弹窗打开、确定后写回源框"，保存链路（saveCharEdit）不用知道。
  $('e-greeting-open').onclick = () => openTextEditor({
    title: '开场白',
    hint: '新对话里角色的第一句话。留空的话，角色会等你先开口。',
    srcId: 'e-greeting',
  });
  $('e-persona-open').onclick = () => openTextEditor({
    title: '人设',
    hint: '写清角色是谁、什么性格、怎么说话。这段每轮都会带上 —— 写得越长，留给聊天记录的额度越少。',
    srcId: 'e-persona',
  });
  // 卡里带来的设定（0.5.9.26 / R48 项 C）：只读清单，没有输入框 ——
  // 这五项属于导入的原卡，改了下次导出就和原卡对不上。
  $('e-cardf-open').onclick = openCardFields;
  $('cardf-close').onclick = () => $('cardf-modal').classList.add('hidden');
  $('txt-input').oninput = updateTxtCount;
  $('txt-cancel').onclick = closeTextEditor;
  $('txt-ok').onclick = () => {
    const src = _txtSrcId ? $(_txtSrcId) : null;
    if (src) src.value = $('txt-input').value;   // 写回源框 = 生效
    refreshCharTextBriefs();
    closeTextEditor();
  };
  // 多选角色弹窗的三个按钮
  $('pick-chars-all').onclick = () => {
    document.querySelectorAll('#pick-chars-list input[type=checkbox]').forEach(b => { b.checked = true; });
    refreshPickCount();
  };
  $('pick-chars-none').onclick = () => {
    document.querySelectorAll('#pick-chars-list input[type=checkbox]').forEach(b => { b.checked = false; });
    refreshPickCount();
  };
  $('pick-chars-cancel').onclick = () => $('pick-chars-modal').classList.add('hidden');
  $('pick-chars-ok').onclick = async () => {
    if (!_pickCharsCtx) return;
    const { field, label, text } = _pickCharsCtx;
    const ids = [...document.querySelectorAll('#pick-chars-list input[type=checkbox]')]
      .filter(b => b.checked).map(b => b.dataset.id);
    if (!ids.length) { toast('一个都没勾'); return; }
    // v0.5.5.2：批量覆盖是不可撤销的，落库前一定再过一道确认框（副标题只是提示，不算确认）。
    const ok = await confirmBox('覆盖 ' + ids.length + ' 个角色',
      '<p>将覆盖 <b>' + ids.length + '</b> 个角色现有的「' + esc(label) + '」，<b>不可撤销</b>。</p>'
      + '<p>没勾的一个都不动。</p>', '覆盖');
    if (!ok) return;
    for (const id of ids) {
      const c = await chars.get(id);
      if (!c) continue;
      c[field] = text;
      await chars.put({ ...c, updatedAt: Date.now() });
    }
    // 内存里那份也同步，否则下次打开弹窗看到还是"已有 N 字"的旧值
    for (const c of allChars) if (ids.includes(c.id)) c[field] = text;
    $('pick-chars-modal').classList.add('hidden');
    toast('已把「' + label + '」覆盖给 ' + ids.length + ' 个角色');
  };
  // 接口 / 时段划分（v1.21.57）：两块都收成折叠，角标说明当前状态。
  // refreshApiHint 也可以在 renderProviderUI 里刷，但换服务商之外还有
  // "填完 key 没换服务商"这条路，展开时再兜一次最稳。
  fold('api-fold', 'api-wrap', refreshApiHint);
  fold('clock-fold', 'clock-wrap', refreshClockHint);
  // v0.4.3.2：外观收成折叠（「我的设置」这页原来是一长条平铺）。没有角标要刷，onOpen 省略。
  // ⚠️ 0.5.8.7：酒馆那个折叠整块删了 —— 预设并进「导入角色卡」，正则搬到角色卡区，
  //    聊天记录搬到数据区，不再需要折叠头（tavern-fold / tavern-wrap 已不存在）。
  fold('appear-fold', 'appear-wrap');
  // 诊断（0.5.3.5）：角标显示当前日志条数 —— 一个 0 就说明干净，不必点进去。
  fold('diag-fold', 'diag-wrap', refreshDiagHint);
  $('btn-diag-open').onclick = openDiagModal;
  $('btn-def-open').onclick = openDefModal;
  $('def-close').onclick = closeDefModal;
  $('def-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(defPlainText()); toast('已复制去味记录'); }
    catch { toast('复制失败，可以长按文字手动复制'); }
  };
  $('btn-peek-open').onclick = openPeekModal;
  $('peek-close').onclick = closePeekModal;
  $('peek-copy').onclick = async () => {
    const txt = peekPlainText();
    try { await navigator.clipboard.writeText(txt); toast('已复制提示词全文'); }
    catch { toast('复制失败，可以长按文字手动复制'); }
  };
  $('diag-close').onclick = closeDiagModal;
  $('diag-clear').onclick = () => {
    diagClear();
    renderDiagModal();
    refreshDiagHint();
    toast('日志已清空');
  };
  $('diag-copy').onclick = async () => {
    // 复制的是「元信息 + 全文」，不是 textarea 里那份 —— textarea 只显示，
    // 用户手动全选复制容易漏掉头部的版本号，而那一行恰恰是最需要的。
    const txt = syncLogText() + '\n\n' + diagLogText(diagMeta());
    try {
      await navigator.clipboard.writeText(txt);
      toast('已复制 ' + diagEntries().length + ' 条日志');
    } catch {
      // 旧 WebView 上 clipboard 可能没有或被拒：退回到选中 textarea，让系统菜单去复制
      const ta = $('diag-log');
      try { ta.focus(); ta.select(); document.execCommand('copy'); toast('已复制'); }
      catch { toast('复制失败，可以长按日志手动复制'); }
    }
  };
  refreshDefHint();
  $('s-ranges-open').onclick = openPhaseModal;
  $('phase-cancel').onclick = closePhaseModal;
  $('phase-ok').onclick = async () => {
    const next = phaseDraft || draftClockRanges();
    closePhaseModal();      // 先关弹窗：即使下面存失败，界面也是干净的（改动没丢，草稿还在手里）
    await saveSettings({ clockRanges: next });
    refreshClockHint();
    toast('时间设置已保存', 2200);
  };
  // 设置页里「加一条」是按人物动态生成的（见 renderMem），这里不绑定。
  // 角色编辑页那份是固定的一个输入框，绑在这里。
  $('e-mem-add').onclick = async () => {
    const inp = $('e-mem-input');
    const txt = inp.value.trim();
    if (!txt) return;
    if (!editingId) { toast('先保存这个角色，再加记忆'); return; }
    // mine:true = 这是你自己写的（显示上会带「自定义」标签）
    await mem.add({ id: uid(), charId: editingId, text: txt, kind: 'fact', untilDay: null, mine: true, ts: Date.now() });
    inp.value = '';
    await renderCharMem(editingId);
    inp.focus();
  };
  // 用 onkeydown 赋值而不是 addEventListener：这个函数每次初始化都会跑一遍，
  // 用 addEventListener 会越挂越多，一次回车触发 N 次"加一条"。
  // （同一个"加"的动作在 await 之后才清空输入框，所以几次触发都能读到非空值。）
  $('e-mem-input').onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); $('e-mem-add').click(); }
  };

  // 覆盖全局：勾上的瞬间先问一次，取消就把勾退回去
  $('e-override-global').onchange = async e => {
    if (!e.target.checked) return;
    const ok = await confirmBox('覆盖全局设定',
      '这一页的「对话参数」和「表达方式」会覆盖<b>其他所有角色</b>，她们会全部变成现在这套。<br><br>确定吗？', '覆盖');
    if (!ok) e.target.checked = false;
  };

  // 酒馆聊天记录（v0.4.0）：角色卡能重下、世界书能重下，聊天记录没了就是没了。
  // 全流程：选文件 → 解析 → 报告（多少条 / 谁在说话 / 时间跨度）→ 用户挑角色 → 导入。
  const stcBtn = $('btn-stchat-import'), stcFile = $('stchat-file');
  if (stcBtn && stcFile) {
    stcBtn.onclick = () => stcFile.click();
    stcFile.onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = '';   // 不重置的话再选同一个文件不触发 onchange
      if (!f) return;
      const box = $('stchat-report');
      if (box) box.innerHTML = '<div class="bh-v">正在读……</div>';
      try {
        const p = parseStChat(await f.text());
        _stChatParsed = p;
        renderStChatReport(p, box);
        if (!p.ok) toast('读不了这份聊天记录：' + (p.reason || '格式不认识'), 5000);
        else toast('这份记录里有 ' + p.msgs.length + ' 条消息，看下面的报告', 5000);
      } catch (err) {
        if (box) box.innerHTML = '<div class="stp-warn">读不了：' + esc((err && err.message) || err) + '</div>';
        toast('读不了这个文件：' + ((err && err.message) || err), 4200);
      }
    };
  }

  // 角色卡（实验，v1.21.40）
  $('btn-cc-import').onclick = () => $('cc-import-file').click();
  // ⚠️ 0.5.8.7：这是全软件【唯一】的导入入口 —— 角色卡、酒馆预设、出错指路都走这里。
  //    原来「导入角色卡」和「导入酒馆预设 JSON」是两个按钮，用户得先自己认出文件是什么，
  //    认错了还只在另一个按钮里能用。现在按内容自动认（pickImportKind，在 charcard.js）。
  //    ⚠️ 成功路径【不要 toast】—— importCardFromBuffer 里的 importCharacterCard 自己会弹。
  $('cc-import-file').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';   // 同上：不重置的话再选同一个文件不触发 onchange
    if (!f) return;
    const box = $('preset-report');
    const say = (html) => { if (box) box.innerHTML = html; };
    try {
      const buf = await f.arrayBuffer();
      const u8 = new Uint8Array(buf);

      // ① 二进制容器：PNG 卡 / CHARX（zip）—— 看文件头，不看扩展名
      if (isPng(u8) || isZip(u8)) {
        const card = await importCardFromBuffer(buf);   // 它自己会 toast
        say('<div class="stp-head">' + esc(card.name) + '</div>'
          + '<div class="stp-row">已作为<b>新角色</b>导入。</div>');
        return;
      }

      // ② 文本：JSON。判种先于解析，因为 parseCardAuto 会把"不是卡"的文件直接抛错。
      const text = new TextDecoder('utf-8').decode(u8).replace(/^\uFEFF/, '');
      let data;
      try { data = parseJsonSafe(text); }
      catch (err) {
        // 和 parseCardJson（charcard.js）的措辞对齐 —— 别把原生 SyntaxError 甩给用户
        throw new Error('不是合法的 JSON：' + ((err && err.message) || err));
      }

      const kind = pickImportKind(data);

      if (kind === 'card') {
        const card = await importCardFromBuffer(buf);   // 它自己会 toast
        say('<div class="stp-head">' + esc(card.name) + '</div>'
          + '<div class="stp-row">已作为<b>新角色</b>导入。</div>');
        return;
      }
      // 下面四种都是【指路】，是这个入口唯一的价值：告诉用户该去哪个按钮，
      // 而不是丢一句"格式不对"。每种都要说清"为什么不是这里"。
      if (kind === 'backup') {
        say('<div class="stp-warn">这是<b>梦弦居自己的备份</b>，不是角色卡。'
          + '请用「数据 → 导入数据」，那里会让你选还原哪些部分。</div>');
        toast('这是备份文件，请用「数据 → 导入数据」', 5200);
        return;
      }
      if (kind === 'worldbook') {
        // 这里说的是【独立的世界书文件】，不是卡自带的那份 —— 卡里的跟着卡一起进来
        say('<div class="stp-warn">这是一份<b>独立的世界书文件</b>。'
          + '它没写自己该挂给谁，所以去「世界书」页导 —— 那里有角色选择器。'
          + '<br><span class="stp-where">角色卡自带的世界书不受影响：导卡时它跟着一起进来，不用你管。</span></div>');
        toast('这是独立的世界书文件，请从世界书页导入', 5200);
        return;
      }
      if (kind === 'chat') {
        say('<div class="stp-warn">这像是<b>聊天记录</b>，'
          + '请用「数据 → 导入酒馆聊天记录」，那里会让你挑导进哪个角色。</div>');
        toast('这像是聊天记录，请用「数据」里的聊天记录入口', 5200);
        return;
      }
      if (kind === 'unknown') {
        // 用户点的是「导入角色卡」，回他「这不是酒馆预设」是答非所问
        say('<div class="stp-warn">认不出这是什么文件。'
          + '这个入口收：<b>角色卡</b>（.json / .png / .charx）和<b>酒馆预设</b>。'
          + '<br>梦弦居备份 → 「数据 → 导入数据」；独立世界书 → 「世界书」页；'
          + '聊天记录 → 「数据 → 导入酒馆聊天记录」。</div>');
        toast('认不出这是什么文件', 5200);
        return;
      }

      // ③ 酒馆预设（describeStPreset 的判据一个字不动，只是换了入口）
      const rep = describeStPreset(data);
      say(rep.ok ? rep.html : ('<div class="stp-warn">读不了：' + esc(rep.reason || '格式不认识') + '</div>'));
      toast(rep.ok ? rep.summary : ('这不是酒馆预设：' + (rep.reason || '')), 5200);
      if (rep.ok && box) bindPresetActions(data, box);
    } catch (err) {
      say('<div class="stp-warn">读不了：' + esc((err && err.message) || err) + '</div>');
      toast('导入失败：' + ((err && err.message) || err), 4200);
    }
  };
  $('btn-cc-export-png').onclick = () => exportCharacterCard('png');
  $('btn-cc-export-json').onclick = () => exportCharacterCard('json');

  // 数据
  $('btn-export').onclick = exportData;
  $('btn-import').onclick = () => $('file-import').click();
  $('btn-restore-auto').onclick = restoreFromAutoBackup;
  $('file-import').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';   // 不重置的话，再选同一个文件不会触发 onchange，界面像卡住
    if (!f) return;
    try {
      // ① 先解析，拿到"这份备份里有什么"
      const data = parseJsonSafe(await f.text());
      // ⚠️ 入口校验要放宽（v1.21.28 修，复审 新8_）。
  //
  // 起因：世界书页导出的是 {version, kind, exportedAt, groups, solo} —— 【没有 characters】，
  // 而这里硬卡 characters，于是专为此设计的「仅世界书」模式【永远够不着】。
  // 实测：{有characters字段: false} → 抛「文件格式不对（不是梦弦居的备份）」。
  //
  // 自相矛盾处：下面 applyImport 的注释明说「「仅世界书」导出的备份、或手写世界书文件，
  // 可能是有 solo 但没有 characters 条目的」—— 作者知道这种文件存在，入口却不让它进来。
  //
  // 现在：至少含 characters / groups / solo / messages 之一就放行。
  if (!data.characters && !data.groups && !data.solo && !data.messages) {
    throw new Error('文件格式不对（不是梦弦居的备份）');
  }
      const survey = surveyBackup(data);
      const localCounts = await dbAdmin.counts();
      // ② 看完内容再选模式 —— 反过来选完才发现文件不对，要重来一遍
      const mode = await pickImportMode(survey, localCounts);
      if (!mode) { toast('已取消'); return; }
      // ③ 真正导入（importData 里还会做模式 1 的二次确认）
      await importData(f, mode);
    } catch (err) {
      console.error('[导入] 失败', err);
      toast('导入失败：' + ((err && err.message) || err), 4200);
    }
  };
  $('btn-clear-chat').onclick = async () => {
    // ⚠️ 生成中不许清（v1.21.52）。
    // 这轮生成不会因为清了记录就停下，而成功路径是【无条件落库】的
    //（send 里那句 await msgs.add(am)，不校验对应的用户消息还在不在）——
    // 清完就会在空对话里冒出一条"自问自答"的孤儿回复，内容还是用已被删掉的历史生成的。
    // 单条删除那条路早就拦了（见 attachMsgActions 里的 busy 判据，注释里还留着当时的实测记录），
    // 这个入口漏了 —— 同一个坑第二次。
    // ⚠️ 还要挡 _memBusy（v0.3.1 复查）：见 destructiveBlocked 的说明 ——
    //    后台记忆任务跑完后会按冻结的 charId 把记忆和记账键写回，
    //    刚清空就又"记得"了。
    if (destructiveBlocked('清空')) return;
    const nm = esc(curChar?.name || '她');
    const ok = await confirmBox(
      '清空聊天记录',
      `<p>要清掉和「${nm}」的<b>全部聊天记录</b>吗？</p>` +
      `<p>清完之后她会变回<b>刚创建时的样子</b>——像新角色一样，重进来自动重新说开场白。</p>` +
      `<p>角色记住的事（长期记忆）和剧情天数<b>也一起清掉</b>，回到第一天。</p>` +
      `<p>人设、参数、头像、世界书都<b>不动</b>。别的角色的记忆不受影响。</p>` +
      `<p><b>这件事不能撤销。</b></p>`,
      '清空'
    );
    if (!ok) return;

    // 再确认一次。清空不可恢复，上一层的确认按钮又和「保存」离得近，
    // 手滑点到就找不回来了。
    const sure = await confirmBox('真的确定？',
      `「${nm}」的聊天记录和长期记忆会<b>永久消失</b>，找不回来。`, '确定清空');
    if (!sure) { toast('已取消'); return; }

    const id = curCharId;
    // v0.5.0.2：剧情卡【不跟聊天记录一起清】，单独问一次。
    // 它不属于聊天记录 —— 是这段剧情本身，而且是用户手写的东西
    //（方向 + 最多五拍、每拍四个字段），清聊天顺手删掉毫无道理。
    // 默认保留：点「取消」= 留着，下一段剧情接着用；点「清掉」才删。
    const arcNow = await loadArcFor(id);
    const hasArc = !!(arcNow && (arcNow.direction || arcNow.beats.length));
    let wipeArc = false;
    if (hasArc) {
      wipeArc = await confirmBox('剧情卡也清掉吗？',
        `<p>「${nm}」还留着一张剧情卡（${arcNow.beats.length} 段${arcNow.title ? '：' + esc(arcNow.title) : ''}）。</p>`
        + '<p>它<b>不属于聊天记录</b>，默认留着 —— 方向、几段、每段写的东西都还在。</p>'
        + '<p>但它会<b>从第 1 段重新开始</b>：演到第几段了、每段演了几轮、上一段实际发生过什么，'
        + '这些是上一场对话的进度，跟聊天一起清掉；聊天都没了，留着它只会让她从半截接管。</p>'
        + '<p>要连它一起删就点「清掉」；只清聊天就点「取消」。</p>',
        '清掉');
    }
    // ⚠️ 长期记忆也要清（2026-09-28 改）。
    //
    // 起因（需求，原话）：
    //   「清除当前角色的记忆聊天记录那个按钮点了后会把那个人物的长期记忆和
    //     聊天记录全删且不会影响到我后续和她聊天……她那部分只有已经有的
    //     设定设置那些的世界树也在，长期记忆和聊天记录全清除」
    //
    // 旧版这里【不清记忆】，确认框写的理由还是「长期记忆是所有角色共用的」——
    // 那句话是错的：memories 表就是按 charId 分开存的
    // （dedupeIfNeeded 里"记忆按角色分开"的注释、summarizeChunk 的 charId 参数都证明了）。
    // 所以这里可以放心只删她自己的，别的角色一条都不动。
    const memCount = (await mem.list(id)).length;
    await msgs.clear(id);
    for (const m of await mem.list(id)) {
      try { await mem.del(m.id); } catch { /* 单条删不掉不该挡住整个清空 */ }
    }
    // v0.5.6：审计也跟着清。它不是隐私洁癖 —— 审计属于那个角色，
    // 角色回到第一天、记忆全没了，留着一堆"哪条被改成了什么"只会让下次翻的人
    // 以为还有数据。
    try { await auditClear(id); } catch { /* 清不掉不影响清空本身 */ }
    // 剧情天数也回第一天。clock: 不在下面那串键里 —— 漏了它的话，
    // 清空后她还停在"第 300 天"，跟空白的聊天记录完全对不上。
    try { await kv.del('clock:' + id); } catch { /* 同上 */ }
    if (id === curCharId) {
      clockState = { day: 1, phase: phaseFromNow(), season: seasonFromNow(),
                     weather: 'clear', locked: false, hour: null, minute: 0 };
      renderClock();
    }
    // 清掉「开场白已经说过了」的标记，这样重绘时会当成全新角色、
    // 重新补一次开场白。不重置这一步的话，清完只剩一条空提示，
    // 开场白再也不会出现。
    try { await kv.del('greeted:' + id); } catch { /* 清不掉也不影响后面的重绘 */ }
    // 把所有跟"这段对话的进度"有关的键都重置。消息都没了，旧账毫无意义：
    //   memSummed/memSumAt/memDedupeAt/memArchiveAt —— 记忆节奏的记账
    //   memDeleted —— ⚠️ 最容易漏的一个：它是"用户删掉的对话"清单，
    //                 残留下来的话下次整理记忆时会拿着【已经不存在的旧对话】
    //                 去删记忆，把好好的记忆误删。
    //   msgSeq —— 不清的话，清空前的累计序号会让"攒够多少条总结"立刻误判。
    //   memRolling —— ⚠️ 滚动摘要（v1.18.10 新增）。它是"你们之前发生过什么"，
    //                 清空聊天就是要从头开始，留着会把【已经不存在的前情】讲给她听，
    //                 她会提到用户根本没经历过的往事。
    // ⚠️ v0.5.0.2：改成【只清登记过的键】，不再"凡是以 :<角色id> 结尾的都删"。
    //
    // 下面那句 k.endsWith(':' + id) 本来是"不留孤儿键"的兜底（v0.3.1 加的，起因是
    // kv.del(k + id) 删不掉三段式的 memZeroRetry:<scope>:<id>）。但它把【不属于聊天记录】
    // 的东西一起杀了 —— 剧情卡 'arc:<charId>' 就是这么没的：清一次聊天，手写的方向
    // 和五拍全没了，界面上没有任何提示。将来任何以角色 id 收尾的新键都踩同一个坑。
    //
    // 现在的口径：默认【留着】，只有登记进 WIPE_CHAT_PREFIXES 的才随聊天一起清。
    // 漏删最多留个孤儿键（删角色那条路仍然扫尾缀，一定收得干净），误删是真数据没了 ——
    // 这两种错的代价不对等。
    //
    // ⚠️ 再往下那段是旧说明，留着供追溯（v0.3.1 复查）。
    //
    // 起因：下面这一行原来是 kv.del(k + id) —— 只有【两段式】的键删得掉。
    // 而 memZeroRetry 是三段式：zeroRetryKey() 产出
    // 'memZeroRetry:<scope>:<charId>'（charId 在最后，见文件上方那个函数）。
    // 于是这里删的是 'memZeroRetry:<id>' —— 库里根本没有这个键，静默失败，
    // 孤儿键永不回收；更坏的是"清空后重新导入同一份备份"时，残留的重试计数
    // 会让那一批被直接判成"确实没有可记的"，那批对话再也不产出记忆。
    // 删角色那边（btn-del-char）早就改用扫库了，只有这里漏改。
    //
    // 扫尾缀天然覆盖任意段数的键，也不会误删 —— 角色 id 是 uid()，永不复用。
    try {
      const allKv = await kv.entries();
      for (const e of allKv) {
        const k = String(e.k || '');
        if (!WIPE_CHAT_PREFIXES.some(p => k.startsWith(p))) continue;
        // v0.5.3.7：清空【群聊】时，群内每人的 psyche 键是 'psyche:<组id>:<成员id>' ——
        //   结尾是成员 id，endsWith 对不上，会留下「她还在惦记着不存在的那段对话」的状态。
        if (k.endsWith(':' + id) || k.endsWith(':' + id + ':real') || k.startsWith('psyche:' + id + ':')) {
          try { await kv.del(e.k); } catch { /* 单条清不掉不影响整体 */ }
        }
      }
    } catch { /* 扫库失败就退回按清单清，保证不崩 */
      for (const k of [...WIPE_CHAT_PREFIXES, 'memTidyBackup:']) {
        try { await kv.del(k + id); } catch { /* 同上 */ }
      }
    }
    // 现实时间模式的存档位（v1.20.21）：清空 = 回到第一天，
    // 所以这里【重开】而不是删掉 —— 从此刻算第 1 天。
    // ⚠️ 措辞更正（v0.3.1 复查）：上面那个循环原来删不掉它（拼键拼的是
    //    'clock:' + id，而它的键名多了 ':real' 后缀）；现在改成扫尾缀之后
    //    那一句已经能覆盖到它了，这里这句是【兜底】，保留着不碍事。
    try { await kv.del('clock:' + id + ':real'); } catch { /* 同上 */ }
    if (id === curCharId && isRealClock()) {
      clockReal = null;
      await startRealClock(id);
      clockState = { ...clockState, ...realNow() };
    }
    if (wipeArc) {
      try { await kv.del(arcKey(id)); } catch { /* 删不掉也就是多留一张卡，不阻断 */ }
    } else if (hasArc && arcNow) {
      // 卡留着，但「演到哪儿」必须一起清零（v0.5.1.7 修，外部评审 §二-2）。
      //
      // 起因：清空聊天是【从头开始】—— 剧情天数回第 1 天、长期记忆全清、
      // 滚动摘要全清，唯独剧情卡带着 currentBeat / turns / done / result 原样活下来。
      // 于是新开一段，她直接从"第 3 拍、这一拍已经演了 8 轮"的中段接手，
      // 而支撑那条进度的对话已经删了 —— 她会在半空里接着演。
      // 用户以为从头开始，实际从中间开始；弹窗原来只写"清完还能接着演"，也没说清。
      //
      // 留下的是他手写的（方向 / 不能发生 / 每拍的四个字段），
      // 清掉的是进度（演到第几拍、每拍几轮、演完没有、上一拍实际发生了什么）。
      try {
        const a = normalizeArc(arcNow);
        a.currentBeat = 0;
        a.beats = a.beats.map(b => ({ ...b, turns: 0, done: false, doneBy: '', result: '' }));
        a.status = 'on';
        // 再收一遍：这一步会把"其实什么都没有"的卡降回 off（normalizeArc 的不变量）
        await kv.set(arcKey(id), normalizeArc(a));
      } catch { /* 重置失败也就是留着旧进度，不该挡住清空本身 */ }
    }
    await refreshArcBar();
    await renderMessages();
    toast('已清空，「' + (curChar?.name || '她') + '」的记忆和记录都清掉了'
          + (memCount ? '（' + memCount + ' 条记忆）' : '') + '，回到第一天');
  };
  $('btn-wipe').onclick = async () => {
    // ⚠️ 生成中不许清（v1.21.54，审计发现）：「清空当前角色的聊天记录」那边早有这个守卫，
    //    这个入口漏了。正在流的回复回来时会【无条件落库】，清完就会在空库里冒出一条
    //    自问自答的孤儿回复（内容还是用已经删掉的历史生成的）。
    // ⚠️ 同上：还要挡 _memBusy（v0.3.1 复查）。这里更要紧 ——
    //    记忆任务持有连接时 deleteDatabase 会被挡住（onblocked），
    //    结果就是"提示已清空、其实没清掉"。
    if (destructiveBlocked('清空')) return;
    if (!confirm('清空全部数据（角色、记录、设置）？不可恢复！')) return;
    // ⚠️ 必须看返回值（v1.21.54，审计发现）：deleteDatabase 被在途连接挡住时走 onblocked →
    //    resolve(false)，数据【并没有删掉】。而以前无论成败都提示「已清空，正在重启…」——
    //    对一个装着私密聊天记录的 App，这句话不该无条件给出去。
    const ok = await wipeAll();
    if (!ok) {
      toast('没清干净：还有连接占着数据库，重启一次再试', 5200);
      return;
    }
    toast('已清空，正在重启…');
    setTimeout(() => location.reload(), 800);
  };
}

/** Android 物理返回键：先走返回栈，弹到栈底了才真的退出软件 */
function bindBackButton() {
  const App = capPlugin('App');
  if (!App || !App.addListener) return;   // 桌面浏览器里没有，静默跳过
  App.addListener('backButton', () => {
    // 弹窗不是视图、从不进返回栈，所以得单独先处理。
    // 否则剧情时间 / 确认弹窗开着时按返回键会直接把 App 杀掉，
    // 没保存的改动一起丢；弹窗内容偏高时更是连退出都只剩这一条路。
    const openModal = document.querySelector('.modal:not(.hidden)');
    if (openModal) {
      // 尽量走各自的取消按钮，保证收尾逻辑一致（剧情时间要写回状态）
      // v0.4.2.3 修（审计 F17）：只读弹层（infoBox）复用的就是 #modal —— 它把「取消」
      //   藏了起来，所以查到的这个按钮【此刻没有回调】，点下去弹层纹丝不动，
      //   用户看到的就是「按返回键没反应」。认出来就等价于点「知道了」收尾
      //   （把 Promise resolve 掉、把取消键放回去）。
      // instanceof HTMLButtonElement 不只是给 tsc 收窄（querySelector 回来的是 Element，
      // 上面没有 onclick），也让"这确实是个按钮"这件事显式写出来。
      const readonlyOk = openModal.querySelector('#modal-cancel.hidden')
        ? openModal.querySelector('#modal-ok') : null;
      // 用 .click() 而不是直接调 .onclick()：onclick 的类型签名要一个 MouseEvent 参数，
      // 直接调在 tsc 下会报「Expected 1 arguments」。
      if (readonlyOk instanceof HTMLButtonElement && typeof readonlyOk.onclick === 'function') {
        readonlyOk.click(); return;
      }
      const cancel = openModal.querySelector('#clock-cancel:not(.hidden), #modal-cancel:not(.hidden), #phase-cancel:not(.hidden), #txt-cancel:not(.hidden)');
      if (cancel) { cancel.click(); return; }
      openModal.classList.add('hidden');
      return;
    }
    if (!goBack()) App.exitApp();
  });
}

// ================= 启动 =================
/**
 * 关于页显示的版本号。
 *
 * v1.21.45 修：这一行原来写死「AI伙伴 v0.1.0」—— 名字和 App 名（梦弦居）对不上，
 * 版本停在 0.1.0，而 app.js 里没有任何一行去更新这个节点。定了「版本号只增不减」
 * 的规矩，却把版本号锁在一个没人碰的角落。
 *
 * 现在真机上直接问原生要（App.getInfo() → build.gradle 的 versionName），单一真相源，
 * 不会再漂移。桌面浏览器上这个 API 必抛 unimplemented，用常量兜底 ——
 * 构建脚本会断言这个常量和 build.gradle 一致，对不上就构建失败。
 */
const WEB_VERSION_FALLBACK = '0.5.9.33';

/** 源码地址。换了仓库记得改这里（关于页和 README 都用它）。 */
const REPO_URL = 'https://github.com/nan333680/mengxianju';

// ================= 诊断（0.5.3.5）=================
/**
 * 一屏看清「现在是什么版本、什么内核、日志里有什么」。
 *
 * 设计约束（用户方向文档 P0-1）：
 *   · 只在内存里，200 条环形 —— 关掉 App 就没了，不落库、不占空间，也不会被一起备份走。
 *   · 复制出去的永远是【元信息 + 全文】：只发几十行日志不带版本号，收到的人还是没法看。
 *   · 这一页自己不做任何写操作，除「清空」以外都只读 —— 诊断页本身不该成为变量。
 */
let _diagApp = null;
/** 问原生要 versionName / versionCode；桌面浏览器上必抛，返回空对象。 */
async function diagAppInfo() {
  if (_diagApp) return _diagApp;
  _diagApp = {};
  const App = capPlugin('App');
  if (App && App.getInfo) {
    try {
      const info = await App.getInfo();
      if (info) _diagApp = { version: String(info.version || ''), build: String(info.build || '') };
    } catch { /* web 上必抛，保持空对象 */ }
  }
  return _diagApp;
}

/** 拼元信息。同步 —— 复制按钮也要用同一份，别让两处口径漂移。 */
function diagMeta(info) {
  const a = info || _diagApp || {};
  const ents = diagEntries();
  const errN = ents.filter(e => e.kind === 'error' || e.kind === 'reject').length;
  const view = document.querySelector('.view.active');
  return {
    版本: (a.version || WEB_VERSION_FALLBACK) + (a.build ? ' (' + a.build + ')' : ''),
    角色: curChar ? (curChar.name || '') + ' · ' + (curCharId || '') : '（未选）',
    页签: view ? (view.id || '') : '',
    模型: (S.provider || '?') + ' · ' + (S.model || '?'),
    库: 'v' + DB_VERSION,
    内核: navigator.userAgent,
    日志: ents.length + ' 条（异常 ' + errN + ' 条）',
    // 同步记录是【跨进程】的（localStorage），diag 的环形日志是内存的 —— 两者分开报，
    // 否则「打开诊断页只看到 3 条日志」会让人以为上次失败没记下来。
    同步: (() => {
      const a = syncLogAll();
      if (!a.length) return '还没有记录（这个版本起才会记）';
      return '最近 ' + a.length + ' 条，其中失败 ' + a.filter(r => !r.ok).length + ' 条';
    })(),
  };
}

async function renderDiagModal() {
  const info = await diagAppInfo();
  const meta = diagMeta(info);
  // 用 textContent 而不是 innerHTML：UA 里可能有 < > 之类的字符，
  // 而且这一页是给"出了问题"的情况看的，不该再引入渲染依赖。
  $('diag-meta').textContent = Object.entries(meta).map(([k, v]) => k + '：' + v).join('\n');
  // 同步记录排在最前面（v0.5.9.19）：它是【杀掉 App 重开也还在】的那一份，
  // 而 diag-log 只覆盖「这次启动以来」—— 出了同步问题的人先看上面那几行。
  const ta = $('diag-log');
  ta.value = syncLogText() + '\n\n' + (diagEntries().length ? diagLogText(meta) : '');
  ta.scrollTop = ta.scrollHeight;   // 最新的在最后，打开就滚到底
}

async function openDiagModal() {
  dlog('diag', '打开诊断信息');
  $('diag-modal').classList.remove('hidden');
  await renderDiagModal();
}
function closeDiagModal() { $('diag-modal').classList.add('hidden'); }



// ---------- 去味记录（0.5.3.5，方向文档 P0-3）----------
// 「软件到底改了我什么」必须能看。以前只 console.warn 一行，用户永远看不到 ——
// 于是「她怎么说话怪怪的」和「软件动了我的文本」这两件事永远对不上。
function pushDefLog(before, after, hits) {
  if (!hits || !hits.length) return;
  defLog.push({ at: Date.now(), before: String(before || ''), after: String(after || ''), hits: hits.slice() });
  while (defLog.length > DEFLOG_MAX) defLog.shift();
  refreshDefHint();
}

function refreshDefHint() { refreshDiagHint(); }

function renderDefModal() {
  const box = $('def-list');
  const meta = $('def-meta');
  if (!box || !meta) return;
  if (!defLog.length) {
    meta.textContent = '还没洗过东西 —— 她写出来的下一条如果带了套话，这里会出现。';
    box.innerHTML = '';
    return;
  }
  const all = defLog.reduce((a, e) => a + e.hits.length, 0);
  meta.textContent = '最近 ' + defLog.length + ' 条（上限 ' + DEFLOG_MAX + '）　累计删掉 ' + all + ' 处'
    + '\n只显示她新写出来的那一条；发给模型的历史副本里的清洗不在这个列表里。';
  box.innerHTML = defLog.slice().reverse().map(e => {
    const t = new Date(e.at);
    const hh = String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0') + ':' + String(t.getSeconds()).padStart(2, '0');
    const cut = s => { const x = String(s || ''); return x.length > 700 ? x.slice(0, 700) + '……（后略）' : x; };
    return '<div class="def-item"><div class="def-item-h"><b>' + esc(hh) + '</b><em>' + esc(e.hits.join(' / ')) + '</em></div>'
      + '<div class="def-before"><span>洗之前</span><pre>' + esc(cut(e.before)) + '</pre></div>'
      + '<div class="def-after"><span>洗之后</span><pre>' + esc(cut(e.after)) + '</pre></div></div>';
  }).join('');
}

function openDefModal() { $('def-modal').classList.remove('hidden'); renderDefModal(); }
function closeDefModal() { $('def-modal').classList.add('hidden'); }

/** 复制用：原文与洗后并排，出了争议可以贴出来 */
function defPlainText() {
  if (!defLog.length) return '（还没洗过东西）';
  return defLog.slice().reverse().map((e, i) => {
    const t = new Date(e.at);
    return '===== #' + (i + 1) + ' ' + t.toLocaleString() + '  命中：' + e.hits.join(' / ') + ' ====='
      + '\n--- 洗之前 ---\n' + e.before + '\n--- 洗之后 ---\n' + e.after;
  }).join('\n\n');
}

// ---------- 提示词检查器（0.5.3.5，方向文档 P0-2）----------
// 只读 lastPromptSnap。这一页存在的唯一理由是「她这句话为什么这样」能被查到源头，
// 所以每一段都要标来源（可缓存 / 每轮都变 / 历史 / 世界书），而且顺序与请求体一致。
function renderPeekModal() {
  const metaEl = $('peek-meta');
  const box = $('peek-list');
  if (!metaEl || !box) return;
  if (!lastPromptSnap) {
    metaEl.textContent = '还没发过消息 —— 发一条再回来，这里会显示那一轮真正发出去的提示词。';
    box.innerHTML = '';
    return;
  }
  const sum = promptSummary(lastPromptSnap);
  metaEl.textContent =
    '模型：' + (sum.model || '?') + '　角色：' + (sum.charName || '?') + '\n'
    + '总字数：约 ' + sum.chars + ' 字（固定段 ' + sum.sysChars + ' / 历史 ' + sum.histChars + '）　'
    + '消息 ' + sum.msgs + ' 条　上一轮估算 ' + sum.tokens + ' token';
  const rows = summarizePrompt(lastPromptSnap);
  box.innerHTML = rows.map(r => {
    if (r.kind === 'sec-head') {
      return '<div class="peek-head"><b>' + esc(r.title) + '</b><em>' + esc(r.source) + '</em></div>';
    }
    // 长段先截断：这一页是"看结构 + 抽查"，不是阅读器。要看全文就点复制。
    const full = String(r.text || '');
    const cut = full.length > 900 ? full.slice(0, 900) + '\n……（后略，复制看全文）' : full;
    return '<details class="peek-row"><summary><span>' + esc(r.title) + '</span><em>' + r.chars + ' 字</em></summary>'
      + '<pre>' + esc(cut) + '</pre></details>';
  }).join('');
}

function openPeekModal() {
  $('peek-modal').classList.remove('hidden');
  renderPeekModal();
}
function closePeekModal() { $('peek-modal').classList.add('hidden'); }

/** 把当前快照拼成纯文本（复制用）：结构与屏幕上一一对应 */
function peekPlainText() {
  if (!lastPromptSnap) return '（还没发过消息）';
  const sum = promptSummary(lastPromptSnap);
  const head = ['模型 ' + sum.model, '角色 ' + sum.charName, '总字数 ' + sum.chars, '总条数 ' + sum.msgs, '估算 ' + sum.tokens + ' token'];
  const body = summarizePrompt(lastPromptSnap).map(r => {
    if (r.kind === 'sec-head') return '\n===== ' + r.title + '（' + r.source + '）=====';
    return '\n--- ' + r.title + ' [' + r.chars + ' 字] ---\n' + String(r.text || '');
  });
  return head.join('\n') + '\n' + body.join('\n');
}

/** 折叠头角标：日志条数 + 去味记录条数，都没有就显示「—」（干净）。 */
function refreshDiagHint() {
  const n = diagEntries().length;
  const d = defLog.length;
  const el = $('diag-hint');
  if (!el) return;
  if (n && d) el.textContent = n + ' 条 · 洗 ' + d;
  else if (n) el.textContent = n + ' 条';
  else if (d) el.textContent = '洗 ' + d;
  else el.textContent = '—';
}

/** 关于页：填源码地址（版本号由 renderAppVersion 一并填） */
function renderAbout() {
  const el = document.getElementById('about-repo');
  if (el) el.textContent = REPO_URL;
  bindCheckUpdate();
}

// ── 检查更新（v0.5.7）──────────────────────────────────────────────
// 只查、只给链接。核心（多源竞速 / 8 秒收齐 / 取最大版本 / 失败静默）全在
// js/updater.js 里，这里只负责「拿当前版本 → 弹窗 → 分享」。
//
// 当前版本一律走 App.getInfo()，拿不到才落 WEB_VERSION_FALLBACK ——
// 这样原生端永远是真版本号，不会因为漏改常量而误报「有新版本」。
async function currentAppVersion() {
  const App = capPlugin('App');
  if (App && App.getInfo) {
    try {
      const info = await App.getInfo();
      const v = String((info && info.version) || '');
      if (v) return v;
    } catch { /* 浏览器 / e2e 上必抛，落到下面的常量 */ }
  }
  return WEB_VERSION_FALLBACK;
}

function bindCheckUpdate() {
  const btn = $('btn-about-check');
  if (!btn || btn.dataset.bound) return;
  btn.dataset.bound = '1';
  btn.onclick = async () => {
    if (btn.disabled) return;
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = t('正在查…');
    try {
      const current = await currentAppVersion();
      const r = await checkUpdate({ currentVersion: current });
      if (!r.ok) { toast(t('连不上，稍后再试')); return; }
      markChecked();
      if (!r.hasUpdate) { toast(t('已经是最新版了')); return; }
      const L = r.latest || {};
      const sizeTxt = L.size ? ' · ' + (L.size / 1048576).toFixed(1) + ' MB' : '';
      const meta = 'v' + String(L.version || '') + (L.date ? ' · ' + L.date : '') + sizeTxt;
      const notes = String(L.notes || '').trim();
      const html = '<p><b>' + esc(meta) + '</b></p>'
        + (notes ? '<p class="upd-notes">' + esc(notes.slice(0, 800)) + (notes.length > 800 ? '…' : '') + '</p>' : '')
        + '<p class="hint-text">' + esc(t('点「分享链接」可以把它发到浏览器或聊天软件里下载。')) + '</p>';
      const go = await confirmBox(t('发现新版本') + ' v' + String(L.version || ''), html, t('分享链接'));
      if (go) await shareUpdateLink(L);
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  };
}

/** 分享下载链接。原生走系统分享面板；浏览器/分享失败就退回剪贴板。 */
async function shareUpdateLink(L) {
  const v = String((L && L.version) || '');
  const urls = [L && L.url].concat((L && Array.isArray(L.mirrors)) ? L.mirrors : []).filter(Boolean);
  const url = urls[0] || '';
  if (!url) { toast(t('这一版没有给下载链接')); return; }
  const SH = capPlugin('Share');
  if (isNative() && SH) {
    try {
      await SH.share({
        title: '梦弦居 v' + v,
        text: '梦弦居 v' + v + ' 下载地址',
        url,
        dialogTitle: t('用浏览器打开或发给自己'),
      });
      return;
    } catch (err) {
      const msg = String((err && err.message) || err);
      if (/cancel|取消/i.test(msg)) { toast(t('已取消')); return; }
      // 分享面板拉不起来就继续往下走剪贴板，不要在这里就放弃
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast(t('链接已复制，用浏览器打开就能下'));
  } catch {
    toast(url, 6000);
  }
}

async function renderAppVersion() {
  const el = document.getElementById('app-ver');
  const el2 = document.getElementById('about-ver');
  if (!el && !el2) return;
  let v = '';
  const App = capPlugin('App');
  if (App && App.getInfo) {
    try {
      const info = await App.getInfo();
      v = String((info && info.version) || '');
    } catch { /* web 上必抛，落到下面的常量 */ }
  }
  const ver = 'v' + (v || WEB_VERSION_FALLBACK);
  if (el) el.textContent = ver;
  if (el2) el2.textContent = ver;
}

async function init() {
  // 最先装（0.5.3.5）：连 loadSettings / loadStRegex 抛出来的都要能留下痕迹，
  // 否则「一打开就白屏」在手机上永远查不出原因。
  // ⚠️ 顺序：installDiag → setDiagCtx → 第一条 dlog。
  //    反过来的话启动那几条日志的 ctx 是空的，而「启动到一半白屏」恰恰最需要上下文。
  installDiag();
  // 诊断上下文（0.5.3.5）：每条日志自动带「在哪个页签、哪个角色、哪个模型」。
  // 刻意只放这几个短字段 —— diagText 会给每一行都拼上，UA 那种长串只放在页头。
  setDiagCtx(() => {
    const v = document.querySelector('.view.active');
    return { view: v ? v.id : '', char: curChar ? curChar.name : '', model: S.model || '', busy };
  });
  dlog('boot', 'init 开始');
  await loadSettings();
  // 用量账本（R45）：把记账函数接到 api.js。必须在任何一次模型调用之前装好。
  // charId 兜底用 curCharId —— 内心 / 判断 / 姿态 / 反思 / 大纲 / 场景这几个模块拿不到
  // 角色 id，它们都发生在「当前这个角色」的上下文里；记忆整理那几处自己在调用点传了精确 id。
  setUsageSink((op) => {
    if (!op) return null;
    if (op.op === 'begin') return beginCall(op.kind, op.charId || curCharId || '');
    if (op.op === 'end') { endCall(op.id, op.usage); return null; }
    if (op.op === 'attempt') { setAttempts(op.id, op.n); return null; }
    return null;
  });
  // 切后台 / 页面被接管前把缓冲刷一次：手机随时可能被切走，不刷就丢最后几条
  const _flushUsageNow = () => { flushUsage().catch(() => { /* 记账失败不影响业务 */ }); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) _flushUsageNow(); });
  window.addEventListener('pagehide', _flushUsageNow);
  // 酒馆正则要在首屏渲染【之前】读出来 —— 它参与 msgHtml，晚一步会先看到没过滤的字（v0.4.0）
  await loadStRegex();
  // 界面语言要【先于】一切渲染设好（v1.21.60）：applyI18n 刷的是 DOM 上的静态文本，
  // 抽屉菜单那些是拼出来的、渲染时自己会过 t()。
  setLang(S.lang);
  applyI18n();
  // ⚠️ 必须在【启动路径】上挂（v0.4.2）：设置页里那些状态行/小字是异步渲染出来的，
  //    切视图那一次扫描扫在它们出现之前 —— 观察者负责补上后渲染出来的那些。
  watchI18n();
  // 「跟随系统」时，用户在后台把手机语言改了，回到 App 要跟着变（v1.21.61）。
  // 只在【实际生效的语言变了】时才重刷，免得每次回前台都白跑一遍 DOM。
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    const before = getActiveLang();
    if (refreshLang() !== before) { applyI18n(); watchI18n(); renderDrawerMenu(); refreshArcBar(); }
  });
  applyTheme();
  // ⚠️ 「跟随系统」要【当场】跟着变（v0.3.1）。
  // 起因：applyTheme 原来只在三个时刻被调用 —— 启动(这一行)、用户改设置(s-theme 的 onchange)、
  //   退出设置页(btn-set-back / btn-mine-back)。没有 matchMedia 监听，所以用户在系统设置里
  //   切深浅色、不重启 App 也不进设置页，界面纹丝不动。
  // 同一个文件里【语言】早就注册了 visibilitychange（上面那段），主题这边漏了 ——
  // 这个不对称本身就说明是漏的，不是刻意不做。
  // 只在 theme==='system' 时重算：选了具体主题就轮不到系统说话（DEFAULTS 里是 'dark'）。
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    if (S.theme === 'system') applyTheme();
  });
  bindEvents();
  // 滚动跟随（v0.5.7.6）：输出中用户上滑看历史时不再被拽回底部。
  bindScrollFollow();
  // 键盘视口（0.5.9.30 / R50）：--keyboard 变量 + kb-open 类
  bindKeyboardViewport();
  // 小说层（v0.5.2）：书架/阅读页/开戏弹窗的绑定。
  // 和 bindEvents 分开是为了让这块能独立复跑（E2E 会重复进 init 的路径）。
  bindSceneUI();
  bindBranchUI();
  bindBackButton();
  renderAppVersion();   // 关于页版本号（v1.21.45）：真机读原生，不再写死 v0.1.0
  // ⚠️ updateStatus 必须在这里补一次（v1.21.40）。
  // 它原来只在 selectChar（切角色）和设置页回调里跑，而这两条在冷启动时都可能不发生 ——
  // 于是没填 Key 的用户进来看到的是空状态栏，引导条也不会亮。
  updateStatus();
  // 输入框先按设置摆好形状（v1.21.48）。
  // 不放在 bindSettings 里：那是进设置页才跑的，没进过设置的人会看到一个
  // 没同步过的框（实测 43px、overflow 默认 auto、--input-max 为空）。
  syncInput();
  await loadChars();
  await ensureChar();
  renderCharList();
  // 主数据对账（v0.4.0）：IndexedDB 被系统回收时页面不会报错，
  // 用户只看到"她失忆了"。这里对一次账，对不上就把引导条拉起来。
  renderDataBanner().catch(() => {});

  // 备份提醒条（0.5.3.5）：等对账落库后再算 —— 它要读 dataAudit 里的消息条数，
  // 空库不提示。放 setTimeout 里是怕拖慢首屏（要读两个 kv）。
  setTimeout(() => { refreshBackupNudge().catch(() => {}); }, 1200);

  // 自动备份：一天最多一次（v1.21.40）。
  //
  // ⚠️ v0.4.0：这一整趟抽成了 runBackupRoutine()，并且【回到前台时也跑】。
  //    原来它只挂在下面这个 setTimeout 上 —— App 后台常驻几天不重启，
  //    这几天里既没有备份也没有自检，而设置页那块面板会一直显示几天前的状态。
  //    备份本身有"一天一次"的闸门（autoBackupIfDue 里的 not-due），不会重复写。
  //
  // 延迟 5 秒再动，别和首屏抢 —— 它要读全部消息，角色多的时候是几 MB。
  setTimeout(() => { runBackupRoutine().catch(() => {}); }, 5000);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    runBackupRoutine().catch(() => {});
  });
}

// ============================================================
//  备份健康（v0.4.0）
// ============================================================
//
// 起因：自动备份 + 读回自检 + 目录降级提醒本来都有了（v0.3.1），
// 但每一样都是【一次性 toast】—— 用户手滑关掉那个提示，就再也没有第二次机会看到。
// 而"我的备份到底靠不靠得住"恰恰是那种【平时不看、出事才想起来看】的状态，
// 它必须常驻在设置页上，而不是靠一次弹窗。
//
// 面板显示三件事（外加一条位置警告）：
//   · 上次自动备份：哪一天、写进了哪个目录、多大、留了几份
//   · 最近一次自检：读得回来吗、里面有多少角色 / 多少条消息
//   · 位置不是 DOCUMENTS 时，「卸载会一起没」直接写在面板里
let _backupRunning = false;

async function runBackupRoutine() {
  const FS = capPlugin('Filesystem');
  if (!FS) return;
  // ⚠️ 并发保护（v0.4.0）：这个函数现在挂在【两个】入口上（启动 5 秒后、每次回前台），
  //    而它中间有一串 await。用户快速切出去再切回来，两趟就会叠在一起 ——
  //    两趟都看到"今天还没备份"、都去写同一个文件名，最后写进去的那份可能不是完整的那份。
  //    备份这件事最怕的就是"以为有" —— 所以宁可跳过一趟。
  if (_backupRunning) return;
  _backupRunning = true;
  try { await _runBackupRoutineInner(FS); }
  finally { _backupRunning = false; }
}

async function _runBackupRoutineInner(FS) {
  const now = Date.now();
  let h = null;
  try { h = await kv.get('backupHealth', null); } catch { h = null; }
  h = (h && typeof h === 'object') ? h : {};
  // 回前台不必每次都把几 MB 的备份读回来：一小时内已经验过就跳过自检这一步。
  // 备份那一步不用管 —— autoBackupIfDue 自己会看"到期了没"。
  const freshEnough = h.at && (now - h.at) < 3600000;

  // ① 先自检【上一份】：刻意放在写之前。这次刚写的大概率是好的，会把历史坏档盖过去。
  if (!freshEnough) {
    try {
      const chk = await verifyLatestBackup({ FS });
      h.prev = { ...chk, at: now };
      if (chk && chk.ok) {
        console.log('[备份自检] 最近一份可读：', chk.dir, chk.name, chk.bytes + ' 字节',
          '角色 ' + chk.characters + ' / 消息 ' + chk.messages);
      } else if (chk && chk.reason !== 'none' && chk.reason !== 'no-filesystem') {
        console.warn('[备份自检] 最近那份读不出来：', chk.reason, chk.name || '', chk.error || '');
        // 同一个文件只提醒一次，别天天弹（面板里那份状态是常驻的，不受这句影响）
        const warned = await kv.get('backupVerifyWarned', '').catch(() => '');
        if (warned !== chk.name) {
          kv.set('backupVerifyWarned', chk.name || chk.reason).catch(() => {});
          toast('⚠️ 最近那份自动备份读不出来（' + (chk.name || chk.reason)
            + '），别指望它 —— 快去「我的设置」里手动导出一次', 7000);
        }
      }
    } catch { /* 自检失败绝不该挡住启动 */ }
  }

  // ② 到期就写一份（节奏由「数据 → 自动备份频率」决定，v0.4.3.2）
  //
  // 关掉自动备份时【跳过写】，但不跳过上面那步自检 ——
  // "不再自动存新的"和"不再检查旧的能不能用"是两件事，
  // 后者恰恰是出事时唯一能救他的那一环。
  const everyDays = backupEveryDays();
  if (!everyDays) {
    h.at = Date.now();
    try { await kv.set('backupHealth', h); } catch { /* 记不上只是面板显示旧数据，无害 */ }
    try { renderBackupHealth(); } catch { /* 面板还没渲染过就算了 */ }
    try { await refreshBackupNudge(); } catch { /* 提醒条出不来不该影响备份本身 */ }
    return;
  }
  try {
    const r = await autoBackupIfDue({
      kv, FS, collect: collectBackupPayload,
      intervalMs: everyDays * BACKUP_DAY_MS,
    });
    if (r.ran) {
      console.log('[自动备份] 已写入', r.dir, r.name,
        r.deleted && r.deleted.length ? ('，清理旧备份 ' + r.deleted.length + ' 份') : '');
      h.write = { ran: true, dir: r.dir, name: r.name, deleted: (r.deleted || []).length, at: now };
      // ⚠️ 退到"卸载即删"的目录时必须【说出来】（v1.21.54，审计发现）。
      // DOCUMENTS 写不进去时（Android 10 及以下没给存储权限、或用户拒了授权），
      // 备份会依次退到 EXTERNAL / DATA —— 那是 /Android/data/<包名>/files，
      // 卸载应用或「清除数据」时系统会整目录删掉，正是备份要防的那两件事。
      // toast 只是一次性的，面板里那句常驻警告才是真正兜底的（见 renderBackupHealth）。
      if (r.dir && r.dir !== 'DOCUMENTS') {
        const warned = await kv.get('autoBackupDirWarned', '').catch(() => '');
        if (warned !== r.dir) {
          try { await kv.set('autoBackupDirWarned', r.dir); } catch { /* 记不上就下次再提醒 */ }
          toast('自动备份只能写进「' + r.dir + '」——卸载或清除数据时会跟着消失，快去设置里手动导出一次', 6500);
        }
      }
      // ③ 写完之后再验一次 —— 这次验的就是【刚写的那份】。
      //    和①的分工：①验的是"上一份还活着吗"，③验的是"这次真的写进去了吗"。
      //    写成功 ≠ 读得回来：存储写满、写到一半被杀，都会留下一份长度正常但内容截断的 JSON。
      try {
        const chk2 = await verifyLatestBackup({ FS });
        h.last = { ...chk2, at: Date.now() };
        if (chk2 && !chk2.ok && chk2.reason !== 'none') {
          console.warn('[备份自检] 刚写的这份读不回来：', chk2.reason, chk2.error || '');
        }
      } catch { /* 同上，不挡 */ }
    } else if (r.reason !== 'not-due' && r.reason !== 'no-filesystem') {
      console.warn('[自动备份] 没做成：', r.reason, r.error || '');
      h.write = { ran: false, reason: r.reason, error: r.error || '', at: now };
      // 写失败也让人知道（v1.21.54）：以前只有 console，而"备份没做成"
      // 正是最该被知道、却最容易被忽略的一件事。
      if (r.reason === 'write-failed') {
        toast('自动备份没做成（多半是存储权限被拒或空间不足），到设置里手动导出一份吧', 6000);
      }
    }
  } catch (e) {
    console.warn('[自动备份] 异常：', e);
    h.write = { ran: false, reason: 'exception', error: String((e && e.message) || e), at: now };
  }

  h.at = Date.now();
  try { await kv.set('backupHealth', h); } catch { /* 记不上只是面板显示旧数据，无害 */ }
  // 设置页开着的话，面板当场跟着变（不然用户要退出去再进来才看到）
  try { renderBackupHealth(); } catch { /* 面板还没渲染过就算了 */ }
  try { await refreshBackupNudge(); } catch { /* 提醒条出不来不该影响备份本身 */ }
}

init().catch(e => {
  console.error(e);
  dlog('boot', e);
  // 启动失败时把日志直接摊在屏幕上（0.5.3.5）：手机上没控制台，
  // 现在这屏至少能截图发出来，里面带着栈与版本号。
  const tail = diagLogText({ 版本: WEB_VERSION_FALLBACK })
    .split('\n').slice(-18).map(x => esc(x)).join('\n');
  document.body.innerHTML = '<div style="padding:24px;color:#f2555a;font-family:sans-serif;font-size:13px;line-height:1.6">'
    + '<div style="font-size:16px;margin-bottom:12px">启动失败：' + esc(e.message) + '</div>'
    + '<pre style="white-space:pre-wrap;color:#9aa;font-size:11px">' + tail + '</pre></div>';
});

