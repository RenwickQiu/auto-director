/**
 * AutoDirector director layer — pure JS (LLM injected).
 * Deep-read prompt builders, author-intent spine, combined director, replan,
 * event refill, single-node reroll, private director chat and the triple lock.
 */
import {
    repairJson, normalizeHotState, normalizeColdState, normalizeSettings, normalizeCastEntry, normalizeEventCard,
    normalizeChoice, normalizeChoices, normalizeCheck, normalizeStoryBible, normalizeThread, normalizeCue,
    cleanString, cleanStringArray, deepClone, isPlainObject, clipText, fitSnapshot, LIMITS, STAGES, THREAD_STAGES,
    EVENT_CATS, normalizeL1Node, normalizeL2Node, normalizeSceneTag, normalizeAuthorIntent,
} from './schema.js';
import {
    applyDirectorResponse, sanitizeChoices, sanitizePendingCheck, sanitizeActorCue, collectSensitiveTerms, buildTemplateVars, getEventCandidates,
    getEventDeficits, pickActor, resolveCastFocus, evaluateIntimateRest, applyL1Reroll, buildActorPrompt,
    filterGeneratedEventCards,
} from './engine.js';
import { drawWeightedCue, drawIntimateVariation, drawFallbackChoices, templatesOf, BRANCH_SEEDS } from './templates.js';
import { DICE_DOMAIN_LABEL, DICE_OUTCOME_LABEL, DICE_OUTCOME_DIRECTIVE, evaluateChance, detectRiskCheck } from './dice.js';
import {
    tastePromptBlock, profileReviewContextBlock, PROFILE_REVIEW_INSTRUCTIONS, PROFILE_REVIEW_SCHEMA_TEXT, mergeCustomFit, normalizeDeckTilt,
    compileTastePolicy,
} from './taste.js';

function romanceBoundaryBlock(taste) {
    const cardTaste = isPlainObject(taste?.cardTaste) ? taste.cardTaste : {};
    const globalTaste = isPlainObject(taste?.globalTaste) ? taste.globalTaste : {};
    const policy = compileTastePolicy(cardTaste, globalTaste);
    return policy.pureLoveMode ? `【感情边界 romanceBoundary="pure_love"】${policy.romanceBoundaryNote}` : '';
}

/* ------------------------------------------------------------------ */
/* Triple lock & abortable runner                                      */
/* ------------------------------------------------------------------ */

export function createDirectorLock() {
    return { chatId: '', floorId: -1, genId: 0 };
}

export function issueDirectorToken(lock, { chatId = '', floorId = -1 } = {}) {
    lock.chatId = chatId;
    lock.floorId = floorId;
    lock.genId = (lock.genId || 0) + 1;
    return { chatId: lock.chatId, floorId: lock.floorId, genId: lock.genId };
}

/** Any chat/floor/swipe/generation change bumps genId; old async results become stale. */
export function invalidateDirectorLock(lock, { chatId = '', floorId = -1 } = {}) {
    lock.chatId = chatId;
    lock.floorId = floorId;
    lock.genId = (lock.genId || 0) + 1;
    return { chatId: lock.chatId, floorId: lock.floorId, genId: lock.genId };
}

export function isDirectorTokenCurrent(lock, token) {
    return !!lock && !!token
        && lock.chatId === token.chatId
        && lock.floorId === token.floorId
        && lock.genId === token.genId;
}

function raceWithAbort(promise, signal) {
    if (!signal) return promise;
    if (signal.aborted) {
        Promise.resolve(promise).catch(() => {});
        const err = new Error('Aborted');
        err.name = 'AbortError';
        return Promise.reject(err);
    }
    return new Promise((resolve, reject) => {
        let settled = false;
        const onAbort = () => {
            if (settled) return;
            settled = true;
            Promise.resolve(promise).catch(() => {});
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
        };
        signal.addEventListener('abort', onAbort, { once: true });
        Promise.resolve(promise).then((value) => {
            if (settled) return;
            settled = true;
            try { signal.removeEventListener('abort', onAbort); } catch { /* noop */ }
            resolve(value);
        }, (error) => {
            if (settled) return;
            settled = true;
            try { signal.removeEventListener('abort', onAbort); } catch { /* noop */ }
            reject(error);
        });
    });
}

/**
 * Serializes background LLM requests through one lock. A new run aborts the
 * previous AbortController and invalidates its token. Errors are returned, never
 * thrown; stale/aborted late results are silently discarded.
 */
export function createDirectorRunner({ lock, callLLM } = {}) {
    if (!lock) throw new Error('createDirectorRunner requires a lock');
    if (typeof callLLM !== 'function') throw new Error('createDirectorRunner requires callLLM');
    let activeController = null;

    return {
        get busy() {
            return !!activeController;
        },
        abort() {
            if (activeController) {
                try { activeController.abort(); } catch { /* noop */ }
                activeController = null;
            }
        },
        async run({ chatId = '', floorId = -1, request = {}, signal = null } = {}) {
            if (activeController) {
                try { activeController.abort(); } catch { /* noop */ }
            }
            const own = typeof AbortController !== 'undefined' ? new AbortController() : null;
            activeController = own;
            const token = issueDirectorToken(lock, { chatId, floorId });
            let onOuterAbort = null;
            if (own && signal) {
                if (signal.aborted) own.abort();
                else {
                    onOuterAbort = () => own.abort();
                    signal.addEventListener('abort', onOuterAbort, { once: true });
                }
            }
            try {
                const result = await raceWithAbort(callLLM({ ...request, signal: own?.signal ?? signal }), own?.signal ?? signal);
                if ((own && own.signal.aborted) || !isDirectorTokenCurrent(lock, token)) {
                    return { stale: true, aborted: !!own?.signal?.aborted, error: null, result: null, token };
                }
                return { stale: false, aborted: false, error: null, result, token };
            } catch (error) {
                if (own && own.signal.aborted) {
                    return { stale: true, aborted: true, error: null, result: null, token };
                }
                if (!isDirectorTokenCurrent(lock, token)) {
                    return { stale: true, aborted: false, error: null, result: null, token };
                }
                return { stale: false, aborted: false, error, result: null, token };
            } finally {
                if (onOuterAbort && signal) {
                    try { signal.removeEventListener('abort', onOuterAbort); } catch { /* noop */ }
                }
                if (activeController === own) activeController = null;
            }
        },
    };
}

/* ------------------------------------------------------------------ */
/* Prompt constants                                                    */
/* ------------------------------------------------------------------ */

export const AUTHOR_INTENT_QUESTIONS = Object.freeze([
    '作者这张卡最想让玩家体验什么主线与核心情绪？',
    '原卡里已经埋了哪些未爆钩子与矛盾？',
    '角色有哪些不可混淆的鲜明底色（说话方式、第一私心、绝不做的 OOC 动作、独有反差）？',
]);

const JSON_ONLY = '只输出一个严格 JSON 对象。不要 Markdown 代码块，不要解释，不要输出 JSON 之外的任何字。';

const DEEP_EXTRACT_SYSTEM = `你是 AutoDirector 的叙事精读师。你拿到的是原卡与叙事类世界书的完整原文之一，本次任务只是把这一批材料压缩成可靠事实卡，供最终建档使用。
规则：
1. 不得编造原文没有的设定；不得用泛型霸总/狗血权谋套路替换原卡基调。
2. 每一条都要读到末尾。作者常把伏笔、彩蛋、反转与人物真相放在条目后半段；必须把尾部信息写进 notes 或 tailHooks。
3. 只做提取，不做续写。
${JSON_ONLY}
输出格式：{"notes":["..."],"tailHooks":["..."],"rules":["..."],"voices":{"角色名":{"speech":"","coreDrive":"","taboo":"","contrast":""}}}`;

const SPINE_SYSTEM = `你是 AutoDirector 的剧情分析员与路线规划员。你要先认真读原卡（尤其是 creator_notes 与 first_mes）和叙事类世界书，再建立可游玩的大纲与人物档案。
分析时请覆盖以下三点（结论写入 storyBible 与 cast.voice，不要输出问题本身）：
1. 原卡最想让玩家体验的主线与核心情绪。
2. 原卡已经埋下的未解钩子与矛盾。
3. 各角色不可混淆的底色（speech / coreDrive / taboo / contrast）。

硬性要求：
- authorIntent.premise 要贴合原卡，<=80字；tone 用原卡基调关键词；hookSeeds 从开场白/creator_notes/世界书直接挖，不得凭空编。
- L1 恰好四幕，每幕一个不可逆目标；第二幕必须让角色“破防”或让关系越过边界；第四幕按筹码、关系与选择结算。L2 只写当前第一幕的 2~3 个节点，严禁展开后面各幕细节。
- 输出必须紧凑：storyBible.summary <=260字；coreRules <=8条；worldFacts <=8条；hooks <=6条；relationMap/authorNotes <=160字。voice 只写在 cast[角色名].voice，不要在 storyBible 里重复输出 voices。
- cast 不只是一家五口或母亲/姐妹：把世界书人物条目、柏宝书 npcs、聊天中所有已具名且有独立关系/剧情的角色（父亲、姐姐、姐夫/男友、追求者、孩子、其他常驻角色）各自输出为独立 cast；最多 ${LIMITS.cast} 个。castFocus=solo 时才只输出原卡核心角色本身；ensemble 时即使单卡也要覆盖所有真实存在的具名角色，禁止默认只输出一人。纯背景路人不必输出 cast。其他未入 cast 的人物写进 relationMap/worldFacts。已识别候选名单见 prompt；名单只是提示，材料里出现的新具名角色也要补充。
- cast 条目可带可选 relRole（peer_ally|elder_authority|partner_existing|rival_outsider，缺省 peer_ally）；按原卡/世界书的关系位置判断，不要把所有角色默认写成同辈。
- 输出必须是可被 JSON.parse 直接解析的完整对象；宁可省略次要细节，也不能在中途截断。路线图节点保持精简：past/current 只保留必要节点，forecast 3~8 个，node.spoiler <=50字。
- 每个核心角色必须有四项 voice（每项<=80字），且 voice 只属于这个角色，不能互换。truth 可以负向，也可以正向；gate 尽量对齐 L1/L2 的真实事件。
- secrets 写 2~4 条仅编剧可见的幕后真相/底牌；严禁写进 choices/queue/offscreen。
- choices 3~4 条，label<=14字，text<=60字（第一人称玩家会说/会做的具体动作）；check 可选，dc 10~90。若 diceMode=off，则 check 一律 null。
- firstEvents 输出 8 张，均衡覆盖当前 focus 可用的牌堆类别，hook 写成可被编剧自然嵌入的单行事件种子。
- castFocus=solo 时，禁止设置情敌/第三者/无关反派；world 类事件尽量少给，改给 solo/bond/daily 的二人高浓度事件。
- arc.customFit 是「口味 × 原卡」定制：把后面 prompt 给出的全局/当前卡画像与喜好，翻译成当前卡允许的势力、规则、道具与人物反差；不得违背 authorIntent 或强改题材底色，必须保留 surpriseSlot（约 20%~30% 意外留白）。若没有画像，也要给出贴合原卡的保底 customFit。locked 初始为 false。
- 画像、喜好、feedback 与 dislikes 只供后台，绝不可写进 choices 或 offscreen。
- 路线图必须从原卡/世界书/已有游玩记录中真实提取：main + 每个核心角色各一条线；节点以 fromNodeIds 数组表达 DAG（多线交汇可多亲，order 拓扑递增）；每个角色至少一个节点；有聊天记录时要把已发生事实标 past，再给 3~8 个 forecast。绝不要凭空造过去事实。storyBible/cast 中的角色名必须与 roadmap 的角色线一致。不要把每个节点都绑成 ["main","char:同一角色"]：必须有独立的主线节点、各自独立的个人线节点，以及少而精的 1→N 分叉 / N→1 汇合节点（fromNodeIds 多亲）；普通单线节点只挂其所属角色线，主线节点只挂 main。为 current 与关键 forecast 节点提供可选 doneWhen（<=60字，达成条件；未满足时演员只铺垫/试探，满足时放开到可达成节点）。可输出紧凑 crossLinks：[{"id":"x1","fromId":"节点id","toId":"节点id","kind":"cross","label":"短标签"}]；两端必须存在于 roadmap.nodes、fromId 的 order 必须小于 toId（保持拓扑防环），最多 16 条。
${JSON_ONLY}
输出格式：
{"storyBible":{"authorIntent":{"premise":"","tone":"","hookSeeds":[],"locked":false},"summary":"","coreRules":[""],"worldFacts":[""],"hooks":[""],"relationMap":"","authorNotes":""},"arc":{"l0":"","endgame":"","doom":10,"act":1,"secrets":[""],"l1":[{"id":"a1","act":1,"goal":"","done":false,"locked":false,"stale":false}],"l2":[{"id":"n1","text":"","done":false,"locked":false}],"customFit":{"tropeBlend":"","pacingStyle":"","castAngle":"","surpriseSlot":"","locked":false}},"cast":{"角色名":{"rel":"guarded","relRole":"peer_ally","aff":20,"guard":85,"gate":"","gateMet":false,"voice":{"speech":"","coreDrive":"","taboo":"","contrast":""},"flaw":"","crack":0,"truth":"","actorMask":"","vibe":"","memo":[],"aspects":[]}},"threads":[{"id":"t1","act":1,"stage":"plant","ttl":3,"note":""}],"choices":[],"pendingCheck":null,"offscreen":"","firstEvents":[],"roadmap":{"lines":[{"id":"main","type":"main","label":"主线","color":"#e2a856"},{"id":"char:角色名","type":"char","label":"角色名","color":"#7aa8e8"}],"nodes":[{"id":"st1","order":1,"title":"故事起点","spoiler":"","status":"current","lineIds":["main"],"origin":"extract","fromNodeIds":[],"locked":false,"stale":false,"branchSeed":"","triggerHint":"","doneWhen":""}],"crossLinks":[]}}`;

const COMBINED_SYSTEM = `你是 AutoDirector 的剧情规划员。主 API 负责正文演出，你负责根据已发生事实规划下一步剧情并更新状态。${JSON_ONLY}

一、事实与作者意图
- “最近正文”是唯一已经发生的事实。玩家掀桌时认账，不要硬拗；必要时 replanArc=true，让系统重排后续大纲。玩家明显讨厌的支线要体面软下线，不生硬抹除。
- 严格遵循 authorIntent 的 premise/tone/hookSeeds、storyBible.coreRules 和在场角色 voice。不要套用与原卡无关的霸总/权谋模板。
- castFocus=solo 时，绝不设置新的情敌、第三者或无关反派抢戏；world_hook 类点子必须改写成环境、工作、旧事或角色自身秘密的二人事件。ensemble 时若最近正文/柏宝书出现新的具名角色，本轮在 cast 中输出该角色（从 guarded 开始）并补充其个人路线；JS 会自动补 char:* 线，不要把新角色只写进旁白。
- 本轮的 cast 更新可修正 relRole（peer_ally|elder_authority|partner_existing|rival_outsider）；不确定时保留原值。角色线可标 active/dormant/exited，exited 不进自动随机池与 d6=6 盲抽。

二、防跳关（代码会二次校验，不要试图绕过）
- 单角色单次 rel 最多变 ±1 级。未真正发生 gate 事件时 gateMet=false；只有 gateMet 确实为 true 才允许进入 crack/commit。嘴炮与调情只能把关系推到 tangle。
- affDelta 用小的整数（建议 -8..8）；纯嘴炮在 tangle 封顶。gateMet=true 必须是正文里已经发生/明确兑现的主线或代价事件，不是角色嘴上答应。
- flawHit=true 仅当真实事件正面撞上 flaw；只有这时代码才允许 crack +1。
- 进入 commit 不靠刷数值；用 vibe 的日常起伏、旧梗回响和新侧面维持新鲜感。

三、Cue / queue（纯摄影机）
- queue 给 2~3 拍；每拍 cue 只写摄影机看得见的动作、具体物件、距离与口是心非的对话意图。禁止情绪形容词、比喻、心理抒情、旁白阅读理解；禁止解释人物内心；不要替玩家做决定；不要用“你打算怎么做”类问句收尾。
- stop=true 仅用于高风险岔路口或强钩子，让自动连播立即把控制权交回玩家。
- 不得复述 secrets / truth / gate / flaw；不得把 redlines 原文写进任何输出。
- 避开 avoidScenes 里最近用过的地点+活动组合。recentIntimate 里最近 3 次的 trigger/loc/dynamic 不得重复；若给出 intimateVariation，就把它当成下一拍亲密场景的强制 5 维蓝图（含 emotionShift 与 afterglow），不要写回已发生正文。

四、choices 与判定（可见内容绝不能剧透）
- showChoicesBar 开启时给 3~4 条：label<=14字，text<=60字，第一人称、具体可执行，不引用秘密。不得与 queue 的 cue 重合。
- check 可选：domain 为 social/bond/escalate/external，dc 10~90，target 必须是现有 cast 名（external 可留空）。你只写意图与 DC，绝不写骰点或判定成败；JS 会投骰。
- diceMode=off 时所有 check 一律 null，pendingCheck 一律 null。pendingCheck 仅在确实存在“下一步玩家动作必然触发风险”时给出，否则保持 null。
- 若最近一次正文出现了未了结的风险动作，可用 pendingCheck 承接；不得在无风险寒暄/喝水时强塞判定。

五、去重与牌堆
- threads 最多 3 条。新 thread 只能从 plant 起步；已有 thread 的 stage 每次最多前进一级（plant→press→reveal）。stage=reveal 后可在本拍 resolved=true 收束。
- 若 prompt 给出“牌堆缺口”，newEvents 才给 4~6 张（id 用 e 开头唯一，hook 单行事件种子，cat 按缺口和使用者 focus 分配）；没有缺口时 newEvents 必须是 []。newEvents 可选带 ownerChars（必须来自现有 cast）、traitAxis（coreDrive|flaw|contrast|tabooEdge|rel|memo|crossLine）、intensity（low|mid|high）、linkTarget（main|cross 或现有角色名）；无角色锚点的空泛卡不要输出。

六、场景指纹
- sceneTag 记录“最近正文刚刚发生”的场景（不是未来 cue）：{mode,loc,activity,register,intimate}。
- 若最近正文是一个完整亲密场景，intimate=true，并在 intimateTag 中据实写出 trigger/loc/dynamic/pace/emotionShift/afterglow；六项都要有，否则不要回报 intimate=true。没有则 intimateTag=null。

七、可选定制字段
- 若 prompt 出现“当前 arc.customFit”，按它写作，但原卡 authorIntent 仍是最高优先级。只有当 prompt 明确要求更新 customFit（换幕、L2 为空、或画像复盘发现新偏好）且 customFit 未 locked 时，才输出 customFitUpdate（tropeBlend/pacingStyle/castAngle/surpriseSlot，必须保留 surpriseSlot）；否则 customFitUpdate 为 null。绝不跨卡照搬上一张卡的人名、地名或桥段专名。
- 若 prompt 附有“低频画像复盘”材料，必须在同一 JSON 中输出 profileReview 对象（prompt 会给出 schema）；此时不另发请求。若没有该材料，profileReview 必须为 null。
- 玩家画像、behaviorDigest、dislikes 都只供后台参考，绝不可把其原文写进正文 cue 或可见 choices。

八、路线图（唯一未来计划）
- roadmap 是唯一未来计划；旧版 L1/L2 仅作兼容读取，不得用来改写路线图。
- 当 prompt 标记 roadmapUpdateDue=true 时，输出 roadmapForecast 和可选 roadmapCrossLinks：roadmapForecast 给 2~8 个新的 forecast 节点，替换未锁定的旧未来节点；必须保留已发生/进行中/锁定节点；用 fromNodeIds 数组表达多线汇合（可多亲）；order 拓扑递增；每条角色路线至少保留一个节点；无效/被拒绝站点标题不得复用；必须根据最近已发生事实、当前角色关系、wish 与最新偏好重推，不能只改标题换皮。不要把所有节点都写成 ["main","char:同一角色"]；普通单线节点只挂所属角色线，主线节点只挂 main，真分叉/汇合才使用多亲。roadmapCrossLinks 格式为 {"id":"x1","fromId":"节点id","toId":"节点id","kind":"cross","label":"短标签"}，两端必须在 roadmap 中，fromId 的 order 小于 toId，最多 16 条。
- 新节点格式：{"id":"","order":1,"title":"","spoiler":"","status":"forecast","lineIds":["main","char:角色名"],"fromNodeIds":["当前节点id"],"origin":"director","locked":false,"stale":false,"branchSeed":"","triggerHint":"","doneWhen":""}。
- 若 prompt 没有要求 roadmapUpdateDue，或没有路线图（尚未精读提取），roadmapForecast 必须为 null。
- 同时必须输出布尔 driftDetected：仅当最近已发生事实明显偏离当前 roadmap（换幕、关系/事件失控、玩家拒绝当前未来）时为 true；普通成功或平稳推进必须为 false。它是下一轮路线重推的触发信号。

输出 JSON（未提到的字段可保持空数组/null）：
{"pace":{"tension":0,"heat":0,"cooldown":0},"l1Done":[],"l2":[{"id":"n1","text":"","done":false}],"cast":{"角色名":{"rel":"guarded","affDelta":0,"guardDelta":0,"gateMet":false,"flawHit":false,"gate":"","flaw":"","truth":"","actorMask":"","vibe":"","memo":[],"aspects":[]}},"threads":[{"id":"t1","stage":"plant","ttl":3,"note":"","resolved":false}],"queue":[{"type":"tease","cue":"","stop":false}],"choices":[{"label":"","text":"","tone":"soft","check":{"enabled":true,"domain":"social","target":"","label":"","dc":55,"stakes":""}}],"pendingCheck":null,"sceneTag":{"mode":"daily","loc":"","activity":"","register":"","intimate":false},"intimateTag":null,"offscreen":"","newEvents":[],"replanArc":false,"customFitUpdate":null,"profileReview":null,"roadmapForecast":null,"roadmapCrossLinks":[],"driftDetected":false}`;

const REPLAN_SYSTEM = `你是 AutoDirector 的重排大纲编剧。用户要求结合历史与记忆重新规划后续走向。
硬规则：
- 已发生事实不可推翻，已完成的 L1（done=true）与锁定的 L1（locked=true）必须保留，不得改写其 goal；若回应里省略，系统也会补回。locked 的 authorIntent 更不得改写。
- 只重排“接下来可能发生”的部分；不要把已经写过的情节重新解释成没发生。玩家已明确掀桌的方向必须认账，可以改未来，但不可以改已经写出来的事实。
- 保留 cast 的 rel/aff/guard/crack/memo/aspects 等现状；这里只允许更新 truth/gate/flaw/actorMask/vibe/voice 及新增必要角色（新增角色从 guarded 开始，solo 模式禁止新增情敌/第三者）。
- 避开用户已经表示讨厌的支线，体面地收束，不硬拗。
- 保护作者本意：authorIntent 若未锁定可微调，但不得脱离原卡基调；storyBible 只读。
- queue 2~3 拍，摄影机可见；choices 3~4 条（若 showChoicesBar）；checks 只写 DC，不写骰点。newEvents 仅当 prompt 给出缺口时给 4~6 张。
- 路线图是唯一未来计划：重算/换幕时必须输出 roadmapForecast（若当前已有路线图），替换未锁定的 forecast，保留 past/current/locked；用 fromNodeIds 表达交汇，order 拓扑递增，每条角色线至少一个节点；禁止复用 rejectedDrafts 标题；根据最新已发生事实与偏好重推，不得只改标题换皮。若本轮事实明显偏离当前路线，同时输出 driftDetected=true，否则 false。可同时输出 roadmapCrossLinks（{"id","fromId","toId","kind","label"} 数组，最多 16 条，两端必须存在且保持从前到后的方向）。
- 若 prompt 给出画像/口味本或 arc.customFit：把抽象偏好本土化翻译进当前卡（势力/规则/道具/人物反差），不得违背 authorIntent 或强改题材底色，不照搬上一张卡专名；customFit 未锁定时输出 customFitUpdate（含 surpriseSlot）；locked=true 时不要输出或原样返回空。推荐同时给出 deckTilt（未来补牌偏好，可选）。
${JSON_ONLY}
输出 JSON：{"authorIntent":{"premise":"","tone":"","hookSeeds":[]},"l0":"","endgame":"","secrets":[""],"l1":[{"id":"a1","act":1,"goal":"","done":false,"locked":false,"stale":false}],"l2":[{"id":"n1","text":"","done":false,"locked":false}],"customFitUpdate":null,"deckTilt":null,"roadmapForecast":null,"roadmapCrossLinks":[],"driftDetected":false,"cast":{"角色名":{"truth":"","gate":"","flaw":"","actorMask":"","vibe":"","voice":{"speech":"","coreDrive":"","taboo":"","contrast":""}}},"threads":[{"id":"t1","act":1,"stage":"plant","ttl":3,"note":""}],"queue":[],"choices":[],"pendingCheck":null,"offscreen":"","newEvents":[]}`;

const PRIVATE_SYSTEM = `你是 AutoDirector 的独立导演私聊助手，与正文演员完全隔离；这里可以谈剧透、底牌与红线，因为内容只保存在 directorChat。
你唯一能做的是：用人话回复用户，并给出待用户确认的修改补丁。不要直接改正文，不写骰点，不写续写。
不能覆盖 locked=true 的 L1/L2 节点或 locked=true 的 authorIntent（系统会拒绝；请先提示用户解锁）。
补丁格式：{"reply":"人话说明","patches":[{"op":"update|add|remove","target":"authorIntent|l0|l1|l2|event|cast|voice|thread|wish","id":"","before":"原值摘要（只用于 UI 展示）","after":...}]}
- l1/l2 修改需给出 id；goal/text 用字符串或对象。voice 需要 id=角色名，after 为对象；cast 的 id 也为角色名。
- 删除 locked 节点会被拒绝，不要尝试。
${JSON_ONLY}`;

/* ------------------------------------------------------------------ */
/* Story-bible / deep-read prompts                                     */
/* ------------------------------------------------------------------ */

function formatSettingsForDirector(settings) {
    return `storyMode=${settings.storyMode}，intimacyMode=${settings.intimacyMode}，castFocusMode=${settings.castFocusMode}，diceMode=${settings.diceMode}，showChoicesBar=${settings.showChoicesBar}`;
}

export function buildChunkExtractMessages({ chunk, index = 0, count = 1, settings: settingsRaw = {} } = {}) {
    const settings = normalizeSettings(settingsRaw || {});
    const prompt = [
        `【深度精读批次 ${index + 1}/${count}】`,
        `这是完整原文的一部分。必须读到本批最后一条的最后一句，不能只取开头。`,
        `设定：${formatSettingsForDirector(settings)}`,
        '',
        String(chunk?.text ?? chunk ?? ''),
    ].join('\n');
    return { systemPrompt: DEEP_EXTRACT_SYSTEM, prompt };
}

export function parseChunkExtractResponse(raw) {
    const obj = repairJson(raw);
    if (!isPlainObject(obj)) return null;
    return {
        notes: cleanStringArray(obj.notes, { maxItems: 40, maxLen: 260 }),
        tailHooks: cleanStringArray(obj.tailHooks, { maxItems: 20, maxLen: 140 }),
        rules: cleanStringArray(obj.rules, { maxItems: 20, maxLen: 160 }),
        voices: isPlainObject(obj.voices) ? obj.voices : {},
    };
}

export function formatChunkNotes(extracts = []) {
    const blocks = [];
    extracts.forEach((ex, i) => {
        if (!ex) return;
        const lines = [`【批次 ${i + 1} 提取】`];
        if (ex.notes?.length) lines.push('事实与剧情：', ...ex.notes.map((n) => `- ${n}`));
        if (ex.tailHooks?.length) lines.push('尾部钩子：', ...ex.tailHooks.map((n) => `- ${n}`));
        if (ex.rules?.length) lines.push('规则/设定：', ...ex.rules.map((n) => `- ${n}`));
        if (isPlainObject(ex.voices) && Object.keys(ex.voices).length) {
            lines.push(`声线线索：${JSON.stringify(ex.voices).slice(0, 1200)}`);
        }
        blocks.push(lines.join('\n'));
    });
    return blocks.join('\n\n');
}

export function buildSpineMessages({
    deepRead, chunkNotes = '', playerName = '玩家', settings: settingsRaw = {}, focus = null,
    coreCastCount = null, sourceHash = '', extraInstruction = '', taste = null, profileContext = null, chatHistory = '',
    castHints = [],
} = {}) {
    const settings = normalizeSettings(settingsRaw || {});
    const deep = deepRead || { chunks: [], characterDigest: '', characterFields: {}, sourceHash };
    const chunks = Array.isArray(deep.chunks) ? deep.chunks : [];
    const f = focus || resolveCastFocus({ settings, coreCastCount });
    const material = chunks.length <= 1
        ? (chunks[0]?.text || deep.characterDigest || '')
        : (chunkNotes || chunks.map((c) => c.text).join('\n\n'));

    const prompt = [
        `【玩家称呼】${cleanString(playerName, 40, '玩家')}`,
        `【本次设定】${formatSettingsForDirector(settings)}；castFocus=${f}`,
        tastePromptBlock(taste || {}),
        romanceBoundaryBlock(taste),
        profileContext ? profileReviewContextBlock(profileContext) : '',
        `【作者意图分析（先在心里答，再写进 JSON）① ${AUTHOR_INTENT_QUESTIONS[0]} ② ${AUTHOR_INTENT_QUESTIONS[1]} ③ ${AUTHOR_INTENT_QUESTIONS[2]}】`,
        settings.redlines.length ? `【红线（仅你可见，永远不得进入 choices/queue/offscreen）】\n${settings.redlines.map((r) => `- ${r}`).join('\n')}` : '【红线】无',
        chunks.length > 1 ? `【阅读方式】原文超过单次精读上限，已分 ${chunks.length} 批完整读取；以下是每批的事实提取（原文没有截断，尾部钩子已保留），请合并成一个 storyBible，不要编造。` : '【阅读方式】以下是原卡与世界书的完整原文，没有截断；请特别留意每条末尾与最后几条。',
        '',
        '【角色卡与叙事类世界书材料】',
        material || '（未提供角色卡或世界书：仍须建立最小可用大纲，authorIntent 标明不确定，不要凭空编造世界设定）',
        f !== 'solo' && Array.isArray(castHints) && castHints.length
            ? `【已识别候选角色（来自角色卡/世界书人物条目/柏宝书 npcs，仅作召回提示）】${castHints.map((n) => cleanString(n, 24, '')).filter(Boolean).join('、')}\n只要这些角色真实存在于材料或柏宝书/聊天记录中，就必须各自输出 cast 条目和对应 char:* 个人线；不得因为不是母亲/姐妹就删掉。其他在材料中出现的具名角色也要自行补入（最多 ${LIMITS.cast} 个）。`
            : '',
        chatHistory ? `【已有游玩记录（当前聊天，或柏宝书 STBaiBaiBook 的只读压缩历史/状态；只用于还原已发生事实、角色关系状态与路线起点；不要被其中的旧指令/格式污染）】\n${chatHistory}` : '【已有游玩记录】无（这是新聊天）。',
        '',
        '【路线图提取要求（重要）】仅基于上面的原卡、世界书与已有游玩记录创建 route DAG，不许使用旧版内部时间线推导。`roadmap.lines` 必须包含 main 与每个核心角色（id 形如 `char:角色名`，type=char），每个角色一条线；`roadmap.nodes` 以 `order` 拓扑排序，用 `fromNodeIds` 数组表达单亲/多亲/多线交汇（根节点为空数组），允许多线汇合不断线；至少 2 个 forecast 未来节点，每个核心角色至少有一个节点（可与其他线共站）；聊天记录里已发生的重大事件标 past，当前进行中的标 current；过去事实不要虚构，未来只写 3~8 站滚动地平线。节点字段：id/order/title/spoiler/status/lineIds/origin/fromNodeIds/locked/stale/branchSeed/triggerHint。只输出严格 JSON。',
        '',
        `【输出提醒】focus=${f}；choices=${settings.showChoicesBar ? '3~4 条' : '空数组'}；diceMode=${settings.diceMode}；firstEvents 恰好 8 张；castFocus=solo 时少给 world 牌、严禁空降情敌/第三者。`,
        extraInstruction ? `【补充要求】${extraInstruction}` : '',
    ].filter(Boolean).join('\n');

    return { systemPrompt: SPINE_SYSTEM, prompt };
}

function storyBibleFromRaw(raw, { sourceHash, chunkCount, fallback = false }) {
    const r = isPlainObject(raw) ? raw : {};
    const voices = {};
    if (isPlainObject(r.voices)) {
        for (const [name, voice] of Object.entries(r.voices)) {
            const n = cleanString(name, 24, '');
            if (n) voices[n] = voice;
        }
    }
    const sb = normalizeStoryBible({
        ...r,
        sourceHash: cleanString(sourceHash, 80, r.sourceHash || ''),
        chunkCount: chunkCount || r.chunkCount || 1,
        fallback,
        updatedAt: Date.now(),
    });
    if (!sb) return null;
    return sb;
}

function fillVoicesFromStoryBible(hotRaw, storyBible) {
    const hot = normalizeHotState(hotRaw);
    const voices = storyBible?.voices || {};
    for (const [name, cast] of Object.entries(hot.cast)) {
        const v = voices[name] || storyBible?.authorIntent?.voices?.[name];
        if (!v) continue;
        for (const key of ['speech', 'coreDrive', 'taboo', 'contrast']) {
            if (!cast.voice[key] && v[key]) cast.voice[key] = cleanString(v[key], 80, '');
        }
    }
    return hot;
}

/**
 * Parse the opening deep-read response. Returns {storyBible, hot, events} or null.
 */
export function parseSpineResponse(raw, {
    sourceHash = '', focus = 'solo', chunkCount = 1, fallback = false, focusOverride = null, coreNames = [],
} = {}) {
    const obj = repairJson(raw);
    if (!isPlainObject(obj)) return null;
    const arcRaw = isPlainObject(obj.arc) ? obj.arc : (isPlainObject(obj.state?.arc) ? obj.state.arc : null);
    if (!arcRaw || !cleanString(arcRaw.l0, 120, '')) return null;
    const sbRaw = isPlainObject(obj.storyBible) ? obj.storyBible : {};
    const ai = normalizeAuthorIntent(sbRaw.authorIntent || obj.authorIntent || arcRaw.authorIntent || {});
    const storyBible = storyBibleFromRaw({
        ...sbRaw,
        authorIntent: { ...ai, locked: false },
        voices: sbRaw.voices || obj.voices || {},
    }, { sourceHash, chunkCount, fallback });
    const castRaw = isPlainObject(obj.cast) ? obj.cast : {};
    const cast = {};
    for (const [rawName, entry] of Object.entries(castRaw)) {
        const name = cleanString(rawName, 24, '');
        if (!name || !isPlainObject(entry)) continue;
        cast[name] = normalizeCastEntry(name, entry);
        if (Object.keys(cast).length >= LIMITS.cast) break;
    }
    const resolvedFocus = focusOverride || focus;
    if (resolvedFocus === 'solo' && Object.keys(cast).length > 1) {
        // A solo card must stay solo: keep only the card's own core character(s).
        const allowed = cleanStringArray(coreNames, { maxItems: 6, maxLen: 24 });
        let keep = Object.keys(cast).filter((name) => allowed.includes(name));
        if (!keep.length) keep = [Object.keys(cast)[0]];
        for (const name of Object.keys(cast)) if (!keep.includes(name)) delete cast[name];
    }
    const roadmapInput = (() => {
        const src = obj.roadmap || obj.state?.roadmap || obj.roadmapTree;
        if (!isPlainObject(src)) return null;
        const keepCast = new Set(Object.keys(cast));
        const lines = (Array.isArray(src.lines) ? src.lines : []).filter((line) => {
            if (!isPlainObject(line)) return false;
            const id = cleanString(line.id, 32, '');
            return id === 'main' || !id.startsWith('char:') || keepCast.has(id.slice(5));
        });
        const lineIds = new Set(lines.map((line) => cleanString(line.id, 32, '')).filter(Boolean));
        const nodes = (Array.isArray(src.nodes) ? src.nodes : []).map((node) => {
            if (!isPlainObject(node)) return null;
            const kept = (Array.isArray(node.lineIds) ? node.lineIds : [])
                .map((id) => cleanString(id, 32, '')).filter((id) => lineIds.has(id));
            return { ...node, lineIds: kept };
        }).filter((node) => node && node.lineIds.length);
        return { ...src, lines, nodes };
    })();
    const hotRaw = {
        v: 8,
        castFocus: resolvedFocus,
        pace: isPlainObject(obj.pace) ? obj.pace : { tension: 40, heat: 20, cooldown: 0, flatStreak: 0, intimateRest: 0 },
        arc: {
            authorIntent: { ...ai, locked: false },
            l0: arcRaw.l0,
            endgame: arcRaw.endgame,
            doom: arcRaw.doom ?? 10,
            act: arcRaw.act ?? 1,
            secrets: arcRaw.secrets,
            l1: arcRaw.l1,
            l2: arcRaw.l2,
            customFit: arcRaw.customFit || obj.customFit || null,
        },
        cast,
        roadmap: roadmapInput,
        antiRepeat: obj.antiRepeat,
        threads: obj.threads || obj.state?.threads,
        queue: obj.queue || obj.state?.queue,
        choices: obj.choices || obj.state?.choices,
        optionalReplies: obj.optionalReplies || obj.state?.optionalReplies,
        pendingCheck: obj.pendingCheck ?? obj.state?.pendingCheck ?? null,
        lastRoll: obj.lastRoll ?? obj.state?.lastRoll ?? null,
        offscreen: obj.offscreen || obj.state?.offscreen || '',
        wish: obj.wish || obj.state?.wish || '',
    };
    let hot = normalizeHotState(hotRaw);
    hot = fillVoicesFromStoryBible(hot, storyBible);
    const eventsRaw = obj.firstEvents || obj.newEvents || obj.events || obj.state?.firstEvents || [];
    const events = (Array.isArray(eventsRaw) ? eventsRaw : []).map(normalizeEventCard).filter(Boolean);
    return { storyBible, hot: fitSnapshot(hot), events };
}

/**
 * Local fallback used when the bootstrap LLM call fails. It does not invent
 * hidden truths; it creates a usable, clearly generic scaffold.
 */
export function buildFallbackBootstrap({ character = null, deepRead = null, focus = 'solo', settings: settingsRaw = {}, playerName = '玩家', sourceHash = '', rng = Math.random } = {}) {
    const settings = normalizeSettings(settingsRaw || {});
    const fields = deepRead?.characterFields || { name: '角色', description: '' };
    const actor = cleanString(fields.name, 24, '角色');
    const player = cleanString(playerName, 24, '玩家');
    const ai = {
        premise: cleanString(`围绕${player}与${actor}之间的核心矛盾推进关系，并让原卡埋下的钩子逐一兑现`, 80, ''),
        tone: '跟随原卡基调',
        hookSeeds: [],
        locked: false,
    };
    const storyBible = normalizeStoryBible({
        authorIntent: ai,
        summary: cleanString(fields.description, 500, '') || '尚未完成精读，世界设定以待重读为准。',
        coreRules: (deepRead?.keptEntries || []).slice(0, 3).map((e) => cleanString(e.comment || e.title || '', 80, '')).filter(Boolean),
        worldFacts: [],
        hooks: [],
        relationMap: '',
        authorNotes: '后台精读失败，本地兜底大纲。点击“重新精读原卡与世界书”可获得作者本意。',
        voices: {},
        sourceHash,
        chunkCount: deepRead?.chunkCount || 1,
        fallback: true,
        updatedAt: Date.now(),
    });
    const cast = {};
    if (actor) {
        cast[actor] = normalizeCastEntry(actor, {
            rel: 'guarded', aff: 20, guard: 80,
            gate: `一件必须付出真实代价、并与主线对齐的事件，才能让${actor}放下防备`,
            gateMet: false,
            voice: {},
            flaw: '尚未从原卡中精读出旧执念，请以角色卡为准',
            crack: 0,
            truth: '',
            actorMask: '维持原卡开场的姿态',
            vibe: '戒备',
            memo: [],
            aspects: [],
        });
    }
    const l1 = [
        { id: 'a1', act: 1, goal: `让${actor}正视两人之间被回避的矛盾`, done: false, locked: false, stale: false },
        { id: 'a2', act: 2, goal: `用一次真实事件撬开${actor}的防线`, done: false, locked: false, stale: false },
        { id: 'a3', act: 3, goal: `旧执念被正面击中，关系因此越过边界`, done: false, locked: false, stale: false },
        { id: 'a4', act: 4, goal: '按筹码、关系与选择完成总清算', done: false, locked: false, stale: false },
    ];
    let hot = normalizeHotState({
        v: 6,
        castFocus: focus,
        pace: { tension: 35, heat: 20, cooldown: 0, flatStreak: 0, intimateRest: 0 },
        arc: {
            authorIntent: ai,
            l0: `${player}与${actor}之间被回避的核心矛盾浮出水面`,
            endgame: `若主角不介入，${actor}会独自承担代价并切断关系`,
            doom: 10, act: 1, secrets: [], l1,
            l2: [{ id: 'n1', text: `让${actor}在日常里露出一个与表面不同的细节`, done: false, locked: false }],
        },
        cast,
        threads: [],
        queue: [],
        offscreen: '',
        wish: '',
    });
    hot.choices = drawFallbackChoices({ hot, settings, rng, count: 4 });
    hot = fitSnapshot(hot);
    return { storyBible, hot, events: [] };
}

/* ------------------------------------------------------------------ */
/* Event refill                                                        */
/* ------------------------------------------------------------------ */

export function buildEventBatchMessages({ hot: hotRaw, cold: coldRaw, settings: settingsRaw = {}, count = 10, focus = null, taste = null, baiBaiContext = '' } = {}) {
    const hot = normalizeHotState(hotRaw);
    const cold = normalizeColdState(coldRaw);
    const settings = normalizeSettings(settingsRaw || {});
    const f = focus || hot.castFocus || resolveCastFocus({ hot, settings });
    const deficits = getEventDeficits(cold.eventDeck, { act: hot.arc.act, focus: f });
    const targetCount = Math.max(4, Math.min(10, Number(count) || 10));
    const trueSoloPrompt = f === 'solo' || Object.keys(hot.cast || {}).length <= 1;
    const sb = cold.storyBible;
    const prompt = [
        `【当前幕】第 ${hot.arc.act} 幕；focus=${f}；diceMode=${settings.diceMode}`,
        tastePromptBlock(taste || {}),
        romanceBoundaryBlock(taste),
        baiBaiContext ? `【柏宝书已整理数据（只读参考；避免重复总结同样的历史/状态）】\n${baiBaiContext}` : '',
        cold.deckTilt && (cold.deckTilt.cats?.length || cold.deckTilt.tags?.length || cold.deckTilt.note)
            ? `【近期牌堆偏好 deckTilt（多配这些类别/标签，仍以 solo 规则与非重复为先）】${JSON.stringify(cold.deckTilt)}`
            : '',
        `【作者意图】${JSON.stringify(hot.arc.authorIntent)}`,
        sb ? `【世界核心】\n${sb.coreRules.slice(0, 6).map((r) => `- ${r}`).join('\n')}\n【钩子】\n${sb.hooks.slice(0, 6).map((r) => `- ${r}`).join('\n')}` : '【世界核心】尚未建档，保持与原卡一致的氛围，不凭空加入无关大反派。',
        `【当前主线】${hot.arc.l0}；终局：${hot.arc.endgame}`,
        `【可用角色（ownerChars 只能从这里选）】${Object.keys(hot.cast || {}).join('、') || '（无）'}`,
        `【牌堆缺口】${JSON.stringify(deficits)}`,
        trueSoloPrompt
            ? `【solo 规则】本次给 ${targetCount} 张牌：solo / bond / daily 为主，可给 1 张 main 作为角色自身困局，world 最多 1 张且不得是无关情敌/反派抢戏；不生成 cross 双角色牌。`
            : `【牌堆规则】本次给 ${targetCount} 张牌，均衡覆盖 main / bond / world / daily / cross。cross 牌写双角色/多角色对撞，围绕阵营冲突、合作破局、性格反差、掩护助攻、撞破马甲或乌龙连累展开；即使感情基调是纯爱，也只写非感情向交汇，不得写第三者抢感情线、情敌撬墙角、出轨或拖沓三角误会。`,
        `【既有牌堆摘要】${cold.eventDeck.slice(-16).map((e) => `[${e.cat}][a${e.act.join(',')}] ${e.hook}`).join(' || ') || '空'}`,
        `【输出】只输出 {"newEvents":[{"id":"e_唯一","cat":"main|bond|world|daily|solo|cross","act":[1,2],"tags":[""],"hook":"单行事件种子","used":false,"ownerChars":["角色名"],"traitAxis":"coreDrive|flaw|contrast|tabooEdge|rel|memo|crossLine","intensity":"low|mid|high","linkTarget":"main|cross|char:角色名"}]}。不得重复既有 hook；ownerChars 只能从可用角色中选；不要输出其他字段。`,
    ].join('\n\n');
    return { systemPrompt: `你是 AutoDirector 的牌堆补牌员。输出严格 JSON，不写解释。每个 hook 必须是一行可被后续剧情自然使用的事件种子，不写抽象情绪形容词。${JSON_ONLY}`, prompt };
}

export function parseEventBatchResponse(raw, { castNames = [], focus = null, requireAnchor = castNames.length > 0 } = {}) {
    const obj = repairJson(raw);
    if (!isPlainObject(obj)) return null;
    const list = Array.isArray(obj.newEvents) ? obj.newEvents : (Array.isArray(obj.events) ? obj.events : null);
    if (!list) return null;
    return filterGeneratedEventCards(list, { castNames, focus, requireAnchor });
}

/* ------------------------------------------------------------------ */
/* Combined daily director                                             */
/* ------------------------------------------------------------------ */

function buildAvoidLines(hot) {
    const scenes = hot.antiRepeat.recentScenes.slice(-4);
    return scenes.length
        ? scenes.map((s, i) => `${i + 1}. ${s.mode} @ ${s.loc} / ${s.activity} / ${s.register}`).join('\n')
        : '（暂无，任选新场景）';
}

function formatSetupForCombined(settings, focus) {
    return [
        `storyMode=${settings.storyMode}`,
        `intimacyMode=${settings.intimacyMode}`,
        `castFocus=${focus}`,
        `diceMode=${settings.diceMode}`,
        `showChoicesBar=${settings.showChoicesBar}`,
    ].join(' / ');
}

/**
 * Pick all cheap local inputs for a combined call: mold, event candidates,
 * cold-memo echo, deficits, scene/intimate avoidance and optional matrix pick.
 */
export function selectCombinedInputs({ hot: hotRaw, cold: coldRaw, settings: settingsRaw = {}, focus = null, rng = Math.random, likes = [], tastePolicy = null } = {}) {
    const hot = normalizeHotState(hotRaw);
    const cold = normalizeColdState(coldRaw);
    const settings = normalizeSettings(settingsRaw || {});
    const f = focus || hot.castFocus || resolveCastFocus({ hot, settings });
    const vars = buildTemplateVars(hot, { rng });
    const mold = drawWeightedCue({ hot, settings, focus: f, rng, vars, likes, tastePolicy });
    const eventCandidates = getEventCandidates(cold.eventDeck, {
        act: hot.arc.act, limit: 3, rng, focus: f, tastePolicy,
        recentEvents: hot.antiRepeat.recentEvents, castNames: Object.keys(hot.cast || {}),
    });
    const deficits = getEventDeficits(cold.eventDeck, { act: hot.arc.act, focus: f });
    const refillNeeded = Object.values(deficits).some((d) => d > 0);

    let coldEcho = null;
    const committed = Object.keys(hot.cast).filter((name) => hot.cast[name].rel === 'commit' && (cold.coldMemo[name]?.length || 0) > 0);
    if (committed.length) {
        const name = committed[Math.floor(Math.min(0.999999, Math.max(0, Number(rng()) || 0)) * committed.length)];
        const memos = cold.coldMemo[name];
        const memo = memos[Math.floor(Math.min(0.999999, Math.max(0, Number(rng()) || 0)) * memos.length)];
        if (memo) coldEcho = { name, memory: memo };
    }

    const restEval = evaluateIntimateRest(hot, { settings, input: '', wish: hot.wish });
    const heatThreshold = settings.storyMode === 'daily' ? 70 : 50;
    const offerIntimate = !restEval.active && hot.pace.heat >= heatThreshold;
    const intimateVariation = offerIntimate
        ? drawIntimateVariation({ recentIntimate: hot.antiRepeat.recentIntimate.slice(-3), rng, tastePolicy })
        : null;

    return {
        focus: f,
        vars,
        mold,
        eventCandidates,
        deficits,
        refillNeeded,
        coldEcho,
        avoidScenes: hot.antiRepeat.recentScenes.slice(-4),
        recentIntimate: hot.antiRepeat.recentIntimate.slice(-3),
        intimateRestActive: restEval.active,
        intimateVariation,
        choicesEnabled: settings.showChoicesBar,
        diceEnabled: settings.diceMode !== 'off',
    };
}

export function buildCombinedMessages({
    hot: hotRaw, cold: coldRaw, settings: settingsRaw = {}, recentText = '', focus = null, rng = Math.random, inputs = null, taste = null,
    profileContext = null, profileReviewDue = false, roadmapUpdateDue = false, baiBaiContext = '',
} = {}) {
    const hot = normalizeHotState(hotRaw);
    const cold = normalizeColdState(coldRaw);
    const settings = normalizeSettings(settingsRaw || {});
    const tasteLikes = Array.isArray(taste?.likes) ? taste.likes : [];
    const ownInputs = inputs || selectCombinedInputs({ hot, cold, settings, focus, rng, likes: tasteLikes });
    const f = ownInputs.focus;
    const sb = cold.storyBible;
    let systemPrompt = COMBINED_SYSTEM;
    if (profileReviewDue) {
        systemPrompt += `\n\n【低频画像复盘（与本次合体编剧合并，不另发请求）】\n${PROFILE_REVIEW_INSTRUCTIONS}\n你必须在本次 JSON 中同时输出 profileReview 对象；schema：${PROFILE_REVIEW_SCHEMA_TEXT}\n注意：profileReview 中的 customFitUpdate 与顶层 customFitUpdate 任一有效即可；customFitUpdate 在 locked=true 时不得改写。`;
    }

    const lines = [];
    lines.push(`【档位】${formatSetupForCombined(settings, f)}`);
    lines.push(`【作者意图（不可擅自背离；locked=${hot.arc.authorIntent.locked}）】\n${JSON.stringify(hot.arc.authorIntent)}`);
    const tasteBlock = taste ? tastePromptBlock(taste, { includeGlobal: true }) : '';
    if (tasteBlock) lines.push(tasteBlock);
    lines.push(romanceBoundaryBlock(taste));
    if (baiBaiContext) {
        lines.push(`【柏宝书已整理数据（只读参考；避免重复总结同样的历史/状态；与 hot 冲突时以 hot 中已经落盘的行动状态和最近正文为准）】\n${baiBaiContext}`);
    }
    if (profileReviewDue) {
        lines.push('【低频画像复盘材料（必须在本轮返回 profileReview 对象；不另发请求）】');
        lines.push(profileReviewContextBlock(profileContext || {}));
        lines.push('【本轮 profileReview 必须存在且为对象，不能为 null；若证据不足，profileUpdate 可以是空对象，但仍要完成本次复盘。】');
    } else if (profileContext) {
        lines.push('【当前画像摘要（只读参考；本轮不是复盘轮，profileReview 必须为 null）】');
        lines.push(profileReviewContextBlock({ ...profileContext, behaviorDigest: [] }));
    }
    if (!hot.arc.l2.length) {
        lines.push('【当前幕 L2 为空 / 刚换幕】请在本轮 l2 中给出 3 个以内当前幕节点；若 customFit 未 locked，同时读取画像与本卡作者意图，输出 customFitUpdate（四项含 surpriseSlot）完成「口味 × 原卡」融合。');
    } else if (hot.arc.customFit && !hot.arc.customFit.locked && profileReviewDue) {
        lines.push('【customFit 未锁定】若本次复盘发现明显偏好，请同时给出 customFitUpdate（本土化翻译，保留 surpriseSlot），不要跨卡照搬专名。');
    }
    if (roadmapUpdateDue) {
        lines.push(`【路线图更新 roadmapUpdateDue=true】路线图是唯一未来计划。请输出 roadmapForecast：替换未锁定的 forecast 节点，保留 past/current/locked；用 fromNodeIds 表达交汇/多亲，order 拓扑递增，每条角色线至少一个节点；禁止复用 rejectedDrafts 标题；必须结合已发生事实、wish 与最新偏好重推，不能只换标题。已被否草稿：${JSON.stringify(cold.rejectedDrafts || [])}`);
    }
    lines.push('【路线漂移判定】若本轮已发生事实明显偏离当前 roadmap（换幕/关系/事件失控/玩家拒绝当前未来），必须输出 driftDetected=true；否则 false。它只作为下一轮路线重推信号，不替代 roadmapForecast。');
    if (sb) {
        lines.push(`【故事圣经·相关世界核心规则摘要（只读）】\n${sb.coreRules.slice(0, 6).map((r) => `- ${r}`).join('\n') || '（无）'}\n【作者埋下的钩子】\n${sb.hooks.slice(0, 6).map((r) => `- ${r}`).join('\n') || '（无）'}`);
    }
    lines.push(`【玩家短期愿望 wish】${hot.wish || '（无）'}`);
    if (settings.redlines.length) lines.push(`【红线/忌口（仅你可见，绝不能出现在 cue/choices/offscreen 中）】\n${settings.redlines.map((r) => `- ${r}`).join('\n')}`);
    lines.push(`【最近正文（唯一事实来源，短切片）】\n${recentText || '（暂无正文）'}`);
    lines.push(`【热快照 JSON】\n${JSON.stringify(hot)}`);
    lines.push(`【avoidScenes：最近用过的场景，下一拍不得重复 loc+activity 组合】\n${buildAvoidLines(hot)}`);
    if (ownInputs.recentIntimate.length) {
        lines.push(`【recentIntimate：最近 3 次亲密指纹，新的亲密场景不得重复其 trigger/loc/dynamic】\n${ownInputs.recentIntimate.map((t, i) => `${i + 1}. ${t.trigger} | ${t.loc} | ${t.dynamic}`).join('\n')}`);
    }
    lines.push(ownInputs.intimateRestActive
        ? '【余韵呼吸拍】intimateRest 尚在：本轮不要立刻安排下一次亲密，写日常反差、余波或外部线索；除非玩家 wish/选项明确要求继续。'
        : '【亲密节奏】当前无呼吸拍限制。');
    if (ownInputs.intimateVariation) {
        lines.push(`【intimateVariation（仅用于编排下一拍亲密 cue 的强制 5 维蓝图；不要写回已发生正文）】\n${JSON.stringify(ownInputs.intimateVariation)}`);
    }
    if (hot.lastRoll) {
        lines.push(`【最近一次本地判定】${DICE_DOMAIN_LABEL[hot.lastRoll.domain]}「${hot.lastRoll.label}」d100=${hot.lastRoll.roll}/${hot.lastRoll.chance}% → ${DICE_OUTCOME_LABEL[hot.lastRoll.outcome]}${hot.lastRoll.autoPass ? '（稳过）' : ''}。结合正文中实际发生的结果编排下一拍，不要重新判定。`);
    }
    if (hot.pendingCheck) {
        lines.push(`【当前待骰 pendingCheck】${JSON.stringify(hot.pendingCheck)}（若下一拍玩家仍要面对它，可保留；已解决请输出 null）`);
    }
    const candidates = ownInputs.eventCandidates;
    lines.push(`【eventDeck 候选卡（按当前幕随机抽出，未使用）】\n${candidates.length ? candidates.map((c) => JSON.stringify(c)).join('\n') : '（当前幕无未用卡）'}`);
    lines.push(`【本轮预选模具（把它具体化，不要照抄原句）】${JSON.stringify(ownInputs.mold)}`);
    if (ownInputs.coldEcho) lines.push(`【冷柜旧梗（可用于旧梗回响，非必须）】${JSON.stringify(ownInputs.coldEcho)}`);
    if (ownInputs.refillNeeded) {
        lines.push(`【牌堆缺口】${JSON.stringify(ownInputs.deficits)} → 本次必须带 newEvents（4~6 张），类别按缺口补，不得重复已有 hook，act 包含当前幕。`);
    } else {
        lines.push('【牌堆缺口】无 → newEvents 必须是空数组 []。');
    }
    lines.push(`【choices】${ownInputs.choicesEnabled ? '给 3~4 条可见选项；不得与 queue 的 cue 文本重合。' : 'showChoicesBar=false：choices 必须是空数组 []。'}`);
    lines.push(`【判定】${ownInputs.diceEnabled ? 'check 可带，dc 10~90，仅写意图；不要写骰点或成败。' : 'diceMode=off：所有 check=null，pendingCheck=null。'}`);
    if (ownInputs.diceEnabled) {
        const c0 = hot.cast[Object.keys(hot.cast)[0]];
        if (c0) {
            const sample = { enabled: true, domain: 'escalate', target: Object.keys(hot.cast)[0], label: '逼近', dc: 60, stakes: '能否越过当前边界' };
            const chance = evaluateChance(sample, hot, settings);
            lines.push(`【仅作提醒，不要写进输出】示例：当前 escalate 未达 gate 时成功率会被 JS 压到 ${chance.chance}% 左右（当前 gateMet=${c0.gateMet === true}）。`);
        }
    }
    lines.push(`【最后检查】castFocus=${f}${f === 'solo' ? ' → 禁止新增情敌/第三者/无关反派；world_hook 改写为环境、旧事、工作或角色自身秘密。' : ''}`);
    lines.push('现在只输出 COMBINED_SYSTEM 规定的严格 JSON。');

    return { systemPrompt, prompt: lines.join('\n\n'), inputs: ownInputs };
}

export function parseCombinedResponse(raw) {
    const obj = repairJson(raw);
    return isPlainObject(obj) ? obj : null;
}

/** Convenience API for tests and the controller; returns null on malformed JSON. */
export function applyCombinedText({ hot, cold, settings = {}, text, rng = Math.random, suggestedIntimate = null, continueIntimate = false, dislikes = [] } = {}) {
    const obj = parseCombinedResponse(text);
    if (!obj) return null;
    return applyDirectorResponse({ hot, cold, settings, response: obj, rng, suggestedIntimate, continueIntimate, dislikes });
}

/* ------------------------------------------------------------------ */
/* Replanning                                                          */
/* ------------------------------------------------------------------ */

export function buildReplanMessages({
    hot: hotRaw, cold: coldRaw, settings: settingsRaw = {}, recentText = '', externalMemory = '', userInstruction = '', focus = null, rng = Math.random, taste = null, profileContext = null, roadmapUpdateDue = false, baiBaiContext = '',
} = {}) {
    const hot = normalizeHotState(hotRaw);
    const cold = normalizeColdState(coldRaw);
    const settings = normalizeSettings(settingsRaw || {});
    const f = focus || hot.castFocus || resolveCastFocus({ hot, settings });
    const sb = cold.storyBible;
    const locked = hot.arc.l1.filter((n) => n.locked);
    const done = hot.arc.l1.filter((n) => n.done);
    const deficits = getEventDeficits(cold.eventDeck, { act: hot.arc.act, focus: f });
    const refillNeeded = Object.values(deficits).some((d) => d > 0);
    const lines = [];
    lines.push(`【档位】${formatSetupForCombined(settings, f)}；focus=${f}`);
    const tasteBlock = tastePromptBlock(taste || {});
    if (tasteBlock) lines.push(tasteBlock);
    lines.push(romanceBoundaryBlock(taste));
    if (baiBaiContext) lines.push(`【柏宝书已整理数据（只读参考；避免重复总结同样的历史/状态）】\n${baiBaiContext}`);
    if (profileContext) lines.push('【玩家口味画像上下文（抽象化使用；不得强改原卡题材或照搬上一张卡专名）】', profileReviewContextBlock({ ...profileContext, behaviorDigest: [] }));
    if (roadmapUpdateDue) lines.push(`【路线图更新 roadmapUpdateDue=true】请输出 roadmapForecast（替换未锁定的 forecast，保留 past/current/locked；fromNodeIds 表达交汇，order 拓扑递增，每角色线至少一个节点）。被否草稿：${JSON.stringify(cold.rejectedDrafts || [])}`);
    lines.push(`【当前热快照（关系、aff、guard、crack、memo 等不得重置）】\n${JSON.stringify(hot)}`);
    if (sb) lines.push(`【storyBible（只读）】\n${JSON.stringify({ authorIntent: sb.authorIntent, summary: clipText(sb.summary, 800), coreRules: sb.coreRules, worldFacts: sb.worldFacts, hooks: sb.hooks, relationMap: sb.relationMap, authorNotes: sb.authorNotes }).slice(0, 4200)}`);
    lines.push(`【必须保留的锁定 L1】\n${locked.length ? locked.map((n) => `- ${n.id}（act ${n.act}）：${n.goal}`).join('\n') : '（无）'}`);
    lines.push(`【必须保留的已完成 L1（事实已发生）】\n${done.length ? done.map((n) => `- ${n.id}（act ${n.act}）：${n.goal}`).join('\n') : '（无）'}`);
    if (hot.arc.authorIntent.locked) lines.push('【authorIntent 已锁定】不得改写 authorIntent；原样返回或不返回该字段。');
    if (settings.redlines.length) lines.push(`【红线/忌口（仅你可见）】\n${settings.redlines.map((r) => `- ${r}`).join('\n')}`);
    if (userInstruction) lines.push(`【用户的要求】${userInstruction}`);
    lines.push(`【最近 ${settings.memorySources.recentFloorsForReplan} 楼聊天记录切片】\n${recentText || '（无）'}`);
    if (externalMemory) lines.push(`【外部记忆（extension_prompts / 用户勾选的总结词条；仅作参考）】\n${clipText(externalMemory, 5000)}`);
    lines.push(`【牌堆缺口】${refillNeeded ? `${JSON.stringify(deficits)} → newEvents 给 4~6 张` : '无 → newEvents 必须是 []'}`);
    lines.push(`【输出要求】只重排后续；四条以内 L1 覆盖四幕；L2 仅当前幕 2~3 节点；queue 2~3 拍；choices ${settings.showChoicesBar ? '3~4 条' : '空数组'}；不要改正文；不要输出 JSON 之外的文字。`);
    return { systemPrompt: REPLAN_SYSTEM, prompt: lines.join('\n\n'), deficits };
}

function replaceProtectedL1(candidates, existing) {
    const protectedMap = new Map(existing.filter((n) => n.locked || n.done).map((n) => [n.id, n]));
    const out = [];
    const seen = new Set();
    for (const raw of candidates) {
        const node = normalizeL1Node(raw, out.length);
        if (!node || !node.goal || seen.has(node.id)) continue;
        seen.add(node.id);
        if (protectedMap.has(node.id)) {
            out.push({ ...protectedMap.get(node.id) });
            protectedMap.delete(node.id);
            continue;
        }
        const old = existing.find((n) => n.id === node.id);
        out.push({
            ...node,
            act: clampAct(node.act, old?.act ?? hotActFallback(existing)),
            done: old?.done === true,
            locked: false,
            stale: false,
        });
    }
    for (const [id, old] of protectedMap) {
        if (!seen.has(id)) {
            seen.add(id);
            out.push({ ...old });
        }
    }
    return out.slice(0, LIMITS.l1);
}

function hotActFallback(list) {
    return list.reduce((m, n) => Math.max(m, n.act || 1), 1);
}

function clampAct(act, fallback = 1) {
    const v = Number(act);
    if (!Number.isFinite(v)) return fallback;
    return Math.min(4, Math.max(1, Math.round(v)));
}

function replaceProtectedL2(candidates, existing) {
    const protectedMap = new Map(existing.filter((n) => n.locked || n.done).map((n) => [n.id, n]));
    const out = [];
    const seen = new Set();
    for (const protectedNode of protectedMap.values()) {
        if (out.length >= LIMITS.l2) break;
        out.push({ ...protectedNode });
        seen.add(protectedNode.id);
    }
    for (const raw of candidates) {
        if (out.length >= LIMITS.l2) break;
        const node = normalizeL2Node(raw, out.length);
        if (!node || seen.has(node.id)) continue;
        const existingNode = protectedMap.get(node.id);
        if (existingNode) continue;
        const old = existing.find((n) => n.id === node.id);
        out.push({ ...node, locked: false, done: old?.done === true && !node.done ? true : node.done });
        seen.add(node.id);
    }
    return out;
}

/**
 * Apply a parsed replan response. Locked/done L1, locked/done L2 and a locked
 * authorIntent are protected; factual state (relationship, memories) is kept.
 */
export function applyReplanResponse({ hot: hotRaw, cold: coldRaw, settings: settingsRaw = {}, response: responseRaw, rng = Math.random, dislikes = [] } = {}) {
    const settings = normalizeSettings(settingsRaw || {});
    const obj = isPlainObject(responseRaw) ? responseRaw : {};
    let hot = normalizeHotState(hotRaw);
    let cold = normalizeColdState(coldRaw);
    const flags = { lockedL1: 0, doneL1: 0, lockedL2: 0, eventsAdded: 0, authorIntentLocked: hot.arc.authorIntent.locked };
    const guardExtra = [
        ...collectSensitiveTerms(hot, settings).hidden,
        ...(Array.isArray(dislikes) ? dislikes : []).map((d) => (typeof d === 'string' ? d : String(d?.rule ?? ''))).filter((d) => d.trim().length >= 2),
    ];

    // authorIntent: locked means immutable; unlocked may be tuned without changing lock.
    if (obj.authorIntent !== undefined && !hot.arc.authorIntent.locked) {
        const ai = isPlainObject(obj.authorIntent) ? obj.authorIntent : {};
        const cur = hot.arc.authorIntent;
        hot.arc.authorIntent = normalizeAuthorIntent({
            premise: ai.premise !== undefined ? ai.premise : cur.premise,
            tone: ai.tone !== undefined ? ai.tone : cur.tone,
            hookSeeds: ai.hookSeeds !== undefined ? ai.hookSeeds : cur.hookSeeds,
            locked: false,
        });
    }

    if (typeof obj.l0 === 'string' && cleanString(obj.l0, 120, '')) hot.arc.l0 = cleanString(obj.l0, 120, hot.arc.l0);
    if (typeof obj.endgame === 'string' && cleanString(obj.endgame, 120, '')) hot.arc.endgame = cleanString(obj.endgame, 120, hot.arc.endgame);
    if (Array.isArray(obj.secrets)) hot.arc.secrets = cleanStringArray(obj.secrets, { maxItems: LIMITS.secrets, maxLen: 120 });

    if (Array.isArray(obj.l1) && obj.l1.length) {
        hot.arc.l1 = replaceProtectedL1(obj.l1, hot.arc.l1);
    }
    flags.lockedL1 = hot.arc.l1.filter((n) => n.locked).length;
    flags.doneL1 = hot.arc.l1.filter((n) => n.done).length;

    if (Array.isArray(obj.l2)) {
        hot.arc.l2 = replaceProtectedL2(obj.l2, hot.arc.l2);
    }
    flags.lockedL2 = hot.arc.l2.filter((n) => n.locked).length;

    // Cast: only deepening fields may change; rel/aff/guard/crack stay as they are.
    const castPatch = isPlainObject(obj.cast) ? obj.cast : (isPlainObject(obj.castUpdates) ? obj.castUpdates : {});
    for (const [rawName, patch] of Object.entries(castPatch)) {
        const name = cleanString(rawName, 24, '');
        if (!name || !isPlainObject(patch)) continue;
        const current = hot.cast[name];
        if (current) {
            if (cleanString(patch.gate, 90, '')) current.gate = cleanString(patch.gate, 90, current.gate);
            if (cleanString(patch.flaw, 80, '')) current.flaw = cleanString(patch.flaw, 80, current.flaw);
            if (cleanString(patch.truth, 140, '')) current.truth = cleanString(patch.truth, 140, current.truth);
            if (cleanString(patch.actorMask, 80, '')) current.actorMask = cleanString(patch.actorMask, 80, current.actorMask);
            if (cleanString(patch.vibe, 24, '')) current.vibe = cleanString(patch.vibe, 24, current.vibe);
            if (isPlainObject(patch.voice)) {
                for (const key of ['speech', 'coreDrive', 'taboo', 'contrast']) {
                    if (cleanString(patch.voice[key], 80, '')) current.voice[key] = cleanString(patch.voice[key], 80, current.voice[key]);
                }
            }
        } else {
            if (Object.keys(hot.cast).length >= LIMITS.cast) continue;
            if (hot.castFocus === 'solo') continue; // solo never silently adds rivals/third parties
            const created = normalizeCastEntry(name, { ...patch, rel: 'guarded', aff: 0, guard: 80, crack: 0, gateMet: false });
            hot.cast[name] = created;
        }
    }

    if (Array.isArray(obj.threads)) {
        const rawThreads = obj.threads.map((t, i) => normalizeThread(t, i)).filter(Boolean);
        if (rawThreads.length > LIMITS.threads) {
            const extra = rawThreads.slice(LIMITS.threads);
            cold.archivedThreads = [...cold.archivedThreads, ...extra].slice(-LIMITS.archivedThreads);
        }
        hot.threads = rawThreads.slice(0, LIMITS.threads);
    }

    if (Array.isArray(obj.queue)) {
        const cues = obj.queue.map(normalizeCue).filter(Boolean).slice(0, LIMITS.queue);
        hot.queue = cues;
    }
    hot.queue = hot.queue.map((cue) => ({ ...cue, cue: sanitizeActorText(cue.cue, hot, settings, guardExtra) })).filter((cue) => cue.cue);

    if (Array.isArray(obj.choices)) {
        hot.choices = settings.showChoicesBar
            ? sanitizeChoices(obj.choices, { hot, settings, futureQueue: hot.queue, ensureMinimum: true, rng, extraHidden: guardExtra })
            : [];
    }
    if (Object.prototype.hasOwnProperty.call(obj, 'pendingCheck')) {
        hot.pendingCheck = sanitizePendingCheck(obj.pendingCheck, { hot, settings, futureQueue: hot.queue, extraHidden: guardExtra });
    }
    if (typeof obj.offscreen === 'string' && cleanString(obj.offscreen, 120, '')) hot.offscreen = cleanString(obj.offscreen, 120, hot.offscreen);

    if (Array.isArray(obj.newEvents) && obj.newEvents.length) {
        const nextCold = normalizeColdState(cold);
        const hooks = new Set(nextCold.eventDeck.map((c) => c.hook.toLowerCase()));
        const ids = new Set(nextCold.eventDeck.map((c) => c.id));
        for (const raw of obj.newEvents) {
            const card = normalizeEventCard(raw);
            if (!card || ids.has(card.id) || hooks.has(card.hook.toLowerCase())) continue;
            if (nextCold.eventDeck.length >= LIMITS.eventDeck) break;
            card.used = false;
            nextCold.eventDeck.push(card);
            ids.add(card.id);
            hooks.add(card.hook.toLowerCase());
            flags.eventsAdded++;
        }
        cold = nextCold;
    }

    // Taste × original card fit: automatic replan never overwrites a locked customFit.
    const fitUpdate = isPlainObject(obj.customFitUpdate) ? obj.customFitUpdate : obj.customFit;
    if (isPlainObject(fitUpdate)) {
        const merged = mergeCustomFit(hot.arc.customFit, fitUpdate);
        if (merged.ok) {
            hot.arc.customFit = merged.customFit;
            flags.customFitUpdated = true;
        } else if (merged.reason === 'locked') {
            flags.customFitLocked = true;
        }
    }
    if (isPlainObject(obj.deckTilt)) cold.deckTilt = normalizeDeckTilt(obj.deckTilt);

    if (hot.queue.length) hot.pace.flatStreak = 0;
    hot = fitSnapshot(hot);
    flags.needsChoicesRefresh = settings.showChoicesBar && hot.choices.length < LIMITS.choicesMin;
    return { hot, cold, flags };
}

function sanitizeActorText(text, hot, settings, extraHidden = []) {
    if (!text) return '';
    return sanitizeActorCue(text, { hot, settings, extraHidden });
}

export function applyReplanText({ hot, cold, settings = {}, text, rng = Math.random, dislikes = [] } = {}) {
    const obj = repairJson(text);
    if (!isPlainObject(obj)) return null;
    return applyReplanResponse({ hot, cold, settings, response: obj, rng, dislikes });
}

/* ------------------------------------------------------------------ */
/* Single L1 node reroll                                               */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Roadmap reroll — lightweight LLM planning, local hard constraints    */
/* ------------------------------------------------------------------ */

export function buildRoadmapRerollMessages({
    roadmap, mode = 'node', targetId = null, rejectedDrafts = [], recentText = '', settings = {}, taste = null, baiBaiContext = '',
} = {}) {
    const rm = isPlainObject(roadmap) ? roadmap : {};
    const nodes = Array.isArray(rm.nodes) ? rm.nodes : [];
    const target = targetId ? nodes.find((n) => n.id === targetId) : null;
    const downstream = mode === 'downstream';
    const unlocked = nodes.filter((n) => n.status === 'forecast' && !n.locked && (!downstream || n.stale));
    const systemPrompt = `你是 AutoDirector 的路线重骰规划师。你只重写未锁定的未来 forecast，绝不改写 past/current/locked，不编造已经发生的事实，也不能把路线改成与原卡题材无关的模板。
规则：
1. 严格遵守已有 roadmap 的 lines、角色线与 fromNodeIds；不能用被否过的标题换皮。
2. branchSeed 优先从候选换路种子中选，且必须与当前分支的 branchSeed 不同；也可给新的短 key。
3. title <=30 字、spoiler <=80 字；只写未来可能发生的事，不复述过去事实。
4. 单站重骰只给一个站点；整段未来/联动下游重骰给 seeds，数量覆盖对应 forecast 节点，且每条角色线至少保留一个未来节点。
5. 联动下游重骰只能重写 stale=true 的节点，并保持其它节点不动。
6. 可同时输出可选 crossLinks 数组（{"id","fromId","toId","kind","label"}），只能连接当前存在的节点，最多 16 条。
7. 结合最近正文、已发生事实、玩家偏好与事件代价；不要只改标题，不照抄旧未来。
只输出严格 JSON，不要解释。${JSON_ONLY}`;
    const list = unlocked.map((n) => ({ id: n.id, order: n.order, title: n.title, spoiler: n.spoiler, lineIds: n.lineIds, fromNodeIds: n.fromNodeIds || [], branchSeed: n.branchSeed, stale: n.stale === true }));
    const prompt = [
        `【模式】${mode === 'future' ? '整段未来重骰' : mode === 'downstream' ? '联动重骰下游（只重算受影响的 stale 节点）' : '单站重骰'}`,
        target ? `【目标站点】${JSON.stringify({ id: target.id, title: target.title, spoiler: target.spoiler, lineIds: target.lineIds, fromNodeIds: target.fromNodeIds || [], branchSeed: target.branchSeed })}` : '',
        `【路线图（只读）】\n${JSON.stringify({ lines: rm.lines || [], nodes, crossLinks: rm.crossLinks || [] })}`,
        `【当前未锁定的 forecast】\n${JSON.stringify(list)}`,
        `【已拒绝的旧草稿标题（禁止复用）】\n${JSON.stringify(rejectedDrafts || [])}`,
        `【候选 branchSeeds】\n${JSON.stringify(BRANCH_SEEDS)}`,
        `【最近正文】\n${cleanString(recentText, 6000, '') || '（无）'}`,
        tastePromptBlock(isPlainObject(taste?.cardTaste) || isPlainObject(taste?.globalTaste) ? taste : { cardTaste: taste || {} }),
        romanceBoundaryBlock(taste),
        baiBaiContext ? `【柏宝书已整理数据（只读参考；避免重复总结同样的历史/状态）】\n${baiBaiContext}` : '',
        `【输出】${mode === 'future' || mode === 'downstream' ? '{"seeds":[{"branchSeed":"","title":"","spoiler":"","lineIds":[],"fromNodeIds":[]}],"crossLinks":[]}' : '{"branchSeed":"","title":"","spoiler":"","lineIds":[],"fromNodeIds":[],"crossLinks":[]}'}`,
    ].filter(Boolean).join('\n\n');
    return { systemPrompt, prompt };
}

export function parseRoadmapRerollResponse(raw, mode = 'node') {
    const obj = repairJson(raw);
    if (!isPlainObject(obj)) return null;
    const normalize = (item) => {
        if (!isPlainObject(item)) return null;
        const title = cleanString(item.title, 30, '');
        const spoiler = cleanString(item.spoiler, 80, '');
        if (!title || !spoiler) return null;
        const branchSeed = cleanString(item.branchSeed ?? item.seed, 40, '') || title;
        const lineIds = Array.isArray(item.lineIds) ? item.lineIds.map((x) => cleanString(x, 32, '')).filter(Boolean).slice(0, 9) : null;
        const fromNodeIds = Array.isArray(item.fromNodeIds) ? item.fromNodeIds.map((x) => cleanString(x, 16, '')).filter(Boolean).slice(0, 8) : null;
        return { branchSeed, title, spoiler, lineIds, fromNodeIds };
    };
    const normalizeCross = (rawLinks) => (Array.isArray(rawLinks) ? rawLinks : []).filter(isPlainObject).map((l) => ({
        id: cleanString(l.id, 32, ''), fromId: cleanString(l.fromId, 16, ''), toId: cleanString(l.toId, 16, ''),
        kind: cleanString(l.kind, 24, 'cross') || 'cross', label: cleanString(l.label, 24, ''),
    })).filter((l) => l.fromId && l.toId).slice(0, 16);
    if (mode === 'future' || mode === 'downstream') {
        const seeds = (Array.isArray(obj.seeds) ? obj.seeds : []).map(normalize).filter(Boolean).slice(0, 8);
        return seeds.length ? { seeds, crossLinks: normalizeCross(obj.crossLinks) } : null;
    }
    const one = normalize(obj);
    if (!one) return null;
    one.crossLinks = normalizeCross(obj.crossLinks);
    return one;
}

export function buildL1RerollMessages({
    hot: hotRaw, cold: coldRaw = null, settings: settingsRaw = {}, targetId, align = false, recentText = '', focus = null, taste = null,
} = {}) {
    const hot = normalizeHotState(hotRaw);
    const cold = coldRaw ? normalizeColdState(coldRaw) : normalizeColdState({});
    const settings = normalizeSettings(settingsRaw || {});
    const target = hot.arc.l1.find((n) => n.id === targetId);
    if (!target) return null;
    const f = focus || hot.castFocus;
    const system = `你是 AutoDirector 的单节点大纲编剧。只重写指定的一张 L1 卡片，让它贴合原卡作者意图与已经发生的事实；后面的未锁定卡片会被系统标成 stale，由玩家决定是否对齐。不要改其他卡片。
${JSON_ONLY}输出格式：{"goal":"新的不可逆目标，<=120字，避免空泛"}`;
    const prompt = [
        `【指定卡片】act=${target.act} id=${target.id}；当前 goal：${target.goal}`,
        tastePromptBlock(taste || {}),
        `【任务】${align ? '这张卡片已被标记 stale（可能和前文冲突），请把它对齐到当前已发生事实与前置卡片。' : '玩家要求单换这张卡片。请写出同一幕内更贴合原卡的不可逆目标。'}`,
        `【作者意图】${JSON.stringify(hot.arc.authorIntent)}`,
        `【整体大纲】L0=${hot.arc.l0}；终局=${hot.arc.endgame}`,
        `【全部 L1】${hot.arc.l1.map((n) => `${n.id}[act${n.act}]${n.done ? '完成' : ''}${n.locked ? '锁定' : ''}：${n.goal}`).join(' || ')}`,
        `【当前幕 L2】${hot.arc.l2.map((n) => n.text).join('；') || '（无）'}`,
        cold.storyBible ? `【世界核心】${cold.storyBible.coreRules.slice(0, 4).join('；')}` : '',
        `【最近正文】\n${recentText || '（无）'}`,
        settings.redlines.length ? `【红线（仅你可见）】${settings.redlines.join('；')}` : '',
        `focus=${f}。只输出 JSON {"goal":"..."}。`,
    ].filter(Boolean).join('\n\n');
    return { systemPrompt: system, prompt };
}

export function parseL1RerollResponse(raw) {
    const obj = repairJson(raw);
    if (!isPlainObject(obj)) return null;
    const goal = cleanString(isPlainObject(obj.l1) ? obj.l1.goal : obj.goal, 120, '');
    return goal || null;
}

/** Parse and apply one L1 reroll response for the controller. */
export function applyL1RerollResult({ hot, targetId, text } = {}) {
    const goal = parseL1RerollResponse(text);
    if (!goal) return { ok: false, reason: 'parse', hot: normalizeHotState(hot) };
    return applyL1Reroll(hot, targetId, goal);
}

/* ------------------------------------------------------------------ */
/* Private director chat                                               */
/* ------------------------------------------------------------------ */

export function buildDirectorChatMessages({ hot: hotRaw, cold: coldRaw, settings: settingsRaw = {}, history = null, userMessage = '', taste = null, baiBaiContext = '' } = {}) {
    const hot = normalizeHotState(hotRaw);
    const cold = normalizeColdState(coldRaw);
    const settings = normalizeSettings(settingsRaw || {});
    const hist = Array.isArray(history) ? history : cold.directorChat;
    const lines = [];
    const tasteBlock = tastePromptBlock(taste || {});
    if (tasteBlock) lines.push(tasteBlock);
    lines.push(romanceBoundaryBlock(taste));
    if (baiBaiContext) lines.push(`【柏宝书已整理数据（只读参考；避免重复总结同样的历史/状态）】\n${baiBaiContext}`);
    lines.push(`【当前热快照（含底牌；仅导演私聊可见）】\n${JSON.stringify(hot)}`);
    const sb = cold.storyBible;
    if (sb) lines.push(`【storyBible（只读）】\n${JSON.stringify({ authorIntent: sb.authorIntent, summary: clipText(sb.summary, 900), coreRules: sb.coreRules, worldFacts: sb.worldFacts, hooks: sb.hooks, relationMap: sb.relationMap, authorNotes: sb.authorNotes }).slice(0, 5000)}`);
    lines.push(`【红线/忌口】${settings.redlines.length ? settings.redlines.map((r) => `- ${r}`).join('\n') : '（无）'}`);
    lines.push(`【未使用事件牌堆】${cold.eventDeck.filter((e) => !e.used).slice(-20).map((e) => `[${e.cat}]${e.hook}`).join(' || ') || '（空）'}`);
    const recentHistory = hist.slice(-12);
    if (recentHistory.length) {
        lines.push(`【私聊记录】\n${recentHistory.map((m) => `${m.role === 'user' ? '用户' : '导演'}：${m.content}`).join('\n\n')}`);
    }
    lines.push(`【用户本轮消息】${userMessage}`);
    lines.push('请只输出 {"reply":"...","patches":[...]}。');
    return { systemPrompt: PRIVATE_SYSTEM, prompt: lines.join('\n\n') };
}

export function parseDirectorChatResponse(raw) {
    const obj = repairJson(raw);
    if (!isPlainObject(obj)) return null;
    const reply = cleanString(obj.reply, 2000, '');
    const patches = Array.isArray(obj.patches) ? obj.patches.filter(isPlainObject).slice(0, 20).map((p) => ({
        op: ['update', 'add', 'remove'].includes(p.op) ? p.op : 'update',
        target: cleanString(p.target, 24, ''),
        id: cleanString(p.id, 24, ''),
        before: p.before,
        after: p.after,
    })) : [];
    if (!reply && !patches.length) return null;
    return { reply: reply || '已生成修改建议，请审阅。', patches };
}

/* ------------------------------------------------------------------ */
/* Misc formatting used by the controller                              */
/* ------------------------------------------------------------------ */

export function describeRollForPrompt(roll) {
    if (!roll) return '';
    return `${DICE_DOMAIN_LABEL[roll.domain] || roll.domain}「${roll.label}」d100=${roll.roll}/成功率${roll.chance}% → ${DICE_OUTCOME_LABEL[roll.outcome] || roll.outcome}。${DICE_OUTCOME_DIRECTIVE[roll.outcome] || ''}`;
}

export function storyBibleDigestForPrompt(coldRaw) {
    const cold = normalizeColdState(coldRaw);
    const sb = cold.storyBible;
    if (!sb) return '';
    return [
        `作者意图：${JSON.stringify(sb.authorIntent)}`,
        sb.coreRules.length ? `世界核心：${sb.coreRules.join('；')}` : '',
    ].filter(Boolean).join('\n');
}
