import test from 'node:test';
import assert from 'node:assert/strict';

import {
    normalizeHotState, normalizeSettings, normalizeColdState, normalizeStoryBible, fitSnapshot, snapshotBytes,
    repairJson, applyDirectorPatches, undoDirectorPatches, normalizeChoice, normalizeChoices, normalizeCheck,
    SNAPSHOT_VERSION, SNAPSHOT_BUDGET_BYTES, LIMITS, ROADMAP_LIMITS,
    normalizeRoadmap, archiveRoadmapPast, roadmapForecastCount, shouldExtendRoadmap, rerollRoadmapNode, rerollRoadmapFuture,
    makeRoadmapUndo, undoRoadmap, ensureCharacterRoutes, applyRoadmapForecastPlan, normalizeEventCard,
} from '../src/schema.js';
import {
    TEMPLATES, TEMPLATE_CATEGORIES, INTIMATE_MATRIX, BASE_WEIGHTS, getTemplateWeights, drawIntimateVariation,
    drawFallbackChoices, drawTemplate, drawWeightedCue, fillTemplate, templatesOf, CATEGORY_LABELS,
} from '../src/templates.js';
import {
    buildCharacterDigest, buildDeepRead, buildWorldSkeleton, buildSourceHash, isDeepReadStale, summarizeExternalMemory, selectLoreByMode,
} from '../src/lore.js';
import {
    diagnoseBagu, BAGU_NOTES, BAGU_THRESHOLDS, BAGU_PATTERNS,
} from '../src/bagu.js';
import {
    applyDirectorResponse, applyTurnDecision, postGenerationUpdate, canAutoContinue, decideTurnRoll, buildActorPrompt,
    isActorPromptClean, sanitizeActorCue, sanitizeChoices, applyChoiceToDraft, findLatestSnapshot, evaluateIntimateRest,
    resolveCastFocus, shouldRunDirector, getEventCandidates, getEventDeficits, needsEventRefill, appendEventCards,
    getAutoTurnLimit, buildTemplateVars, makeFallbackCue, isShortInput, readMessageSnapshot, rollCharacterRandomEvent,
    arbitrateDramaticBudget, availableCastNames, isFocusSceneLocked, inferCoreCastCountFromWorld,
    inferCoreCastSeedsFromWorld, mergeCastSeeds, buildLocalSmallPlotSeeds,
} from '../src/engine.js';
import { baiBaiCastSeeds } from '../src/baibai.js';
import {
    detectRiskCheck, synthesizeAlwaysCheck, resolveCheck, evaluateChance, rollD100, isSubstantiveInput,
    previewCheckBadge, DICE_OUTCOME_DIRECTIVE, DICE_OUTCOME_LABEL,
} from '../src/dice.js';
import {
    createDirectorLock, createDirectorRunner, issueDirectorToken, invalidateDirectorLock, isDirectorTokenCurrent,
    buildSpineMessages, parseSpineResponse, buildFallbackBootstrap, buildEventBatchMessages, parseEventBatchResponse,
    buildCombinedMessages, selectCombinedInputs, applyCombinedText, buildReplanMessages, applyReplanResponse,
    buildDirectorChatMessages, parseDirectorChatResponse, buildChunkExtractMessages, parseChunkExtractResponse,
    formatChunkNotes, buildL1RerollMessages, parseL1RerollResponse,
    buildRoadmapRerollMessages, parseRoadmapRerollResponse,
} from '../src/director.js';
import {
    emptyTaste, normalizeTaste, appendFeedback, normalizeFeedbackQueue, makeFloorFeedback, makeDirectFeedback,
    makeDirectorPreferenceFeedback, makeInferredCandidateFeedback, applyTastePatches, promoteToGlobal,
    exportTasteBundle, importTasteBundle, positiveStyleRules, mergedTasteRules,
    isSubstantivePlayerInput, extractUserDelta, summarizeCustomInput, mapChoiceTone, summarizeOutcome, makeBehaviorRecord,
    textSig, appendBehaviorDigest, normalizeBehaviorDigest, rollbackBehaviorDigest, reconcileBehaviorDigest,
    normalizePlayProfile, applyProfileUpdate, dismissProfileGuess, commitProfileReview, applyProfileReview,
    buildLocalCustomFit, mergeCustomFit, normalizeCustomFit, promoteProfileToGlobal, buildProfileReviewMessages,
    buildTasteDistillMessages, normalizeDismissedGuesses, normalizeDeckTilt, PROFILE_FIELDS, DISTILL_THRESHOLD,
    emptyPlayProfile, emptyCustomFit, flattenTasteRules, isDismissedGuess,
    applyPreferenceUpdates, manualAddPreference, editPreference, confirmPreference, deletePreference, togglePreferencePinned,
    dismissPreference, promotePreferenceToGlobal, preferenceExclusionTerms, preferenceStyleRules, compileTastePolicy,
    PREFERENCE_CATEGORIES, PREFERENCE_LIMITS, PREFERENCE_LABELS, PERSPECTIVE_LABELS,
} from '../src/taste.js';
import { getTasteTilt } from '../src/templates.js';
import {
    advanceFateDice, findFateTargetNode, rerollFateForNode, rerollVibeForNode, rollEncounterVibe, rollFateForNode,
} from '../src/fate.js';

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

const L1 = () => [
    { id: 'a1', act: 1, goal: '让林晚承认旧钟楼里发生过什么', done: false, locked: false, stale: false },
    { id: 'a2', act: 2, goal: '在一场代价事件里撬开她的防线', done: false, locked: false, stale: false },
    { id: 'a3', act: 3, goal: '让旧执念撞上真正发生的事', done: false, locked: false, stale: false },
    { id: 'a4', act: 4, goal: '按筹码、盟友与选择完成总清算', done: false, locked: false, stale: false },
];

function cast(over = {}) {
    return {
        rel: 'tangle', aff: 80, guard: 20,
        gate: '钟楼地下室的铁门被打开', gateMet: false,
        voice: {
            speech: '短句直给，爱反问，不爱解释第二遍',
            coreDrive: '护住自己的底盘与尊严',
            taboo: '绝不委屈哭诉求饶',
            contrast: '嘴上公事公办，手里总留一点偏心',
        },
        flaw: '认定欠下的人情必须自己还清',
        crack: 0,
        truth: '她真身是失踪的继承人',
        actorMask: '体面克制的旧城继承人',
        vibe: '嘴硬试探',
        memo: ['旧账'], aspects: ['怕黑'],
        ...over,
    };
}

function makeHot({
    rel = 'tangle', aff = 80, guard = 20, gateMet = false, crack = 0, castFocus = 'solo',
    castOverride = null, l1 = L1(), settings = null, ...over
} = {}) {
    return normalizeHotState({
        v: 6,
        castFocus,
        pace: { tension: 45, heat: 30, cooldown: 0, flatStreak: 0, intimateRest: 0 },
        arc: {
            authorIntent: { premise: '旧钟楼命案背后是一段被买断的旧债', tone: '微悬疑甜虐', hookSeeds: ['钟楼停摆的午夜'], locked: false },
            l0: '旧城钟声下的旧债正在浮出水面',
            endgame: '若无人阻止，钟楼会在雨夜被炸毁',
            doom: 20, act: 1,
            secrets: ['幕后黑手是公爵'],
            l1, l2: [{ id: 'n1', text: '让林晚在雨夜说出钟楼停摆的原因', done: false, locked: false }],
        },
        cast: castOverride || { 林晚: cast({ rel, aff, guard, gateMet, crack }) },
        antiRepeat: {
            recentScenes: [{ mode: 'daily', loc: '公寓客厅', activity: '喝茶试探', register: '克制' }],
            recentIntimate: [],
        },
        threads: [{ id: 't1', act: 1, stage: 'press', ttl: 2, note: '地下室的铁门被换了锁' }],
        queue: [], choices: [], pendingCheck: null, lastRoll: null, offscreen: '', wish: '',
        ...over,
    });
}

const quietSettings = (over = {}) => normalizeSettings({ showChoicesBar: false, diceMode: 'off', ...over });
const autoMode = (over = {}) => normalizeSettings({ showChoicesBar: false, diceMode: 'auto', ...over });

function rollRng(roll) {
    const f = (Math.min(100, Math.max(1, roll)) - 0.5) / 100;
    return () => f;
}

function baseCold(over = {}) {
    return normalizeColdState({
        version: 2,
        storyBible: {
            authorIntent: { premise: '旧钟楼命案背后是一段被买断的旧债', tone: '微悬疑甜虐', hookSeeds: ['钟楼停摆的午夜'] },
            summary: '旧城钟楼与一桩被掩埋的旧债。',
            coreRules: ['钟楼午夜停摆', '公爵控制旧城码头'],
            worldFacts: ['旧城区', '码头'], hooks: ['钟楼停摆的午夜'],
            relationMap: '林晚与公爵互相牵制', authorNotes: '作者想做微悬疑甜虐',
            sourceHash: 'hash-1', chunkCount: 1,
        },
        eventDeck: [], ...over,
    });
}

/* ------------------------------------------------------------------ */
/* Schema + JSON + patches                                             */
/* ------------------------------------------------------------------ */

test('schema enforces caps, clamps and v6 shape', () => {
    const hot = normalizeHotState({
        v: 99,
        castFocus: 'whatever',
        pace: { tension: 900, heat: -5, cooldown: 9, flatStreak: -1, intimateRest: 9 },
        threads: Array.from({ length: 5 }, (_, i) => ({ id: `t${i}`, stage: i === 0 ? 'weird' : 'plant', ttl: 9, note: `note ${i}` })),
        queue: Array.from({ length: 5 }, (_, i) => ({ type: 'tease', cue: `cue ${i}`, stop: false })),
        choices: Array.from({ length: 5 }, (_, i) => ({ label: `标${i}`, text: `文本${i}`, tone: 'soft', check: { enabled: true, domain: 'social', label: '试探', dc: 55, stakes: 's' } })),
        cast: {
            甲: cast({ crack: 9, memo: Array.from({ length: 8 }, (_, i) => `m${i}`), aspects: Array.from({ length: 5 }, (_, i) => `a${i}`) }),
        },
        antiRepeat: {
            recentScenes: Array.from({ length: 8 }, (_, i) => ({ mode: 'daily', loc: `loc${i}`, activity: 'a', register: 'r' })),
            recentIntimate: Array.from({ length: 6 }, (_, i) => ({ trigger: `t${i}`, loc: `l${i}`, dynamic: `d${i}`, emotionShift: 'e', afterglow: 'f' })),
        },
    });
    assert.equal(hot.v, SNAPSHOT_VERSION);
    assert.equal(hot.castFocus, 'solo');
    assert.equal(hot.pace.tension, 100);
    assert.equal(hot.pace.heat, 0);
    assert.equal(hot.pace.cooldown, 3);
    assert.equal(hot.pace.intimateRest, 2);
    assert.equal(hot.threads.length, LIMITS.threads);
    assert.equal(hot.threads[0].stage, 'plant');
    assert.equal(hot.queue.length, LIMITS.queue);
    assert.equal(hot.choices.length, LIMITS.choicesMax);
    assert.equal(hot.cast.甲.crack, 3);
    assert.equal(hot.cast.甲.memo.length, 5);
    assert.equal(hot.cast.甲.aspects.length, 3);
    assert.equal(hot.antiRepeat.recentScenes.length, 5);
    assert.equal(hot.antiRepeat.recentIntimate.length, 4);
});

test('choice/settings normalization keeps visible text short and valid', () => {
    const long = normalizeChoice({ label: '一'.repeat(30), text: '二'.repeat(100), tone: 't'.repeat(30), check: { enabled: true, domain: 'evil', label: '三'.repeat(30), dc: 900, stakes: 's'.repeat(200) } });
    assert.equal(Array.from(long.label).length, 14);
    assert.equal(Array.from(long.text).length, 60);
    assert.equal(long.check.domain, 'social');
    assert.equal(long.check.dc, 90);
    assert.equal(normalizeCheck({ enabled: true, label: '', domain: 'social', dc: 50 }), null);
    assert.equal(normalizeChoices([{ label: 'A', text: 'x' }, { label: 'A', text: 'y' }, { label: 'B', text: 'x' }, { label: 'C', text: 'z' }]).length, 2);
    const s = normalizeSettings({ redlines: '血腥,暴力\n不要虐主', diceMode: 'bad', api: { maxTokens: 99999, timeoutMs: 1 }, memorySources: { recentFloorsForReplan: 999 } });
    assert.deepEqual(s.redlines, ['血腥,暴力', '不要虐主']);
    assert.equal(s.diceMode, 'auto');
    assert.equal(s.api.maxTokens, 8000);
    assert.equal(s.api.timeoutMs, 3000);
    assert.equal(s.memorySources.recentFloorsForReplan, 80);
    assert.equal(s.memorySources.deepReadMaxChars, 24000);
});

test('fitSnapshot compacts non-critical fields without dropping cast or truncating authored text', () => {
    const bloated = makeHot({
        castOverride: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`角色${i}`, cast({ memo: ['一段十二字以内的记忆'.repeat(2), '第二条记忆', '第三条记忆', '第四条记忆', '第五条记忆'], aspects: ['反差侧面一', '反差侧面二', '反差侧面三'] })])),
        l1: L1().map((n) => ({ ...n, goal: `${n.goal}${'很长的目标描述'.repeat(6)}` })),
        choices: Array.from({ length: 4 }, (_, i) => ({ label: `选项${i}`, text: '这是一个很长很长的可见选项文本'.repeat(4), tone: 'bold', check: { enabled: true, domain: 'social', label: '套话试探', dc: 60, stakes: '很长的代价说明'.repeat(3) } })),
        queue: Array.from({ length: 3 }, (_, i) => ({ type: 'tease', cue: `紧迫的导演纸条${i}：把杯子推到对方面前，停半拍说话。`, stop: false })),
        arc: {
            authorIntent: { premise: '作者意图'.repeat(30), tone: '微悬疑甜虐'.repeat(10), hookSeeds: ['钩子甲'.repeat(10), '钩子乙'.repeat(10), '钩子丙'.repeat(10)], locked: false },
            l0: '核心矛盾'.repeat(30), endgame: '终局危机'.repeat(30), doom: 20, act: 1,
            secrets: ['秘密一'.repeat(20), '秘密二'.repeat(20), '秘密三'.repeat(20)],
            l1: L1().map((n) => ({ ...n, goal: `${n.goal}${'很长'.repeat(20)}` })),
            l2: [{ id: 'n1', text: '当前幕节点'.repeat(20), done: false, locked: false }],
        },
        threads: [{ id: 't1', stage: 'press', ttl: 2, note: '暗线'.repeat(30) }],
        antiRepeat: {
            recentScenes: Array.from({ length: 5 }, (_, i) => ({ mode: 'daily', loc: `地点${i}`, activity: '活动', register: '克制' })),
            recentIntimate: [{ trigger: '吃醋', loc: '书房', dynamic: '半主动', emotionShift: '松口', afterglow: '嘴硬整理衣襟' }],
        },
        offscreen: '场外动态'.repeat(20), wish: '别太快收心'.repeat(10),
    });
    assert.ok(snapshotBytes(bloated) > 4096);
    const fitted = fitSnapshot(bloated, 4096);
    assert.equal(fitted.v, 8);
    assert.deepEqual(JSON.parse(JSON.stringify(fitted)), fitted);
    assert.equal(Object.keys(fitted.cast).length, 8, 'fit must never prune cast to buy space');
    assert.equal(fitted.cast['角色0'].voice.speech, bloated.cast['角色0'].voice.speech, 'cast voice must not be truncated');
    assert.equal(fitted.arc.authorIntent.premise, bloated.arc.authorIntent.premise, 'author theme must not be truncated');
    assert.equal(fitted.arc.authorIntent.tone, bloated.arc.authorIntent.tone);
    assert.deepEqual(fitted.arc.authorIntent.hookSeeds, bloated.arc.authorIntent.hookSeeds);
});

test('repairJson survives fenced blocks, trailing commas and smart quotes', () => {
    const fenced = '```json\n{ "reply": "好", "patches": [], }\n```';
    assert.deepEqual(repairJson(fenced), { reply: '好', patches: [] });
    const comments = '{ // note\n "a": "x", /* c */ "b": [1, 2,], }';
    assert.deepEqual(repairJson(comments), { a: 'x', b: [1, 2] });
    const smart = '{“title”：“时钟”，“n”：10，}';
    assert.deepEqual(repairJson(smart), { title: '时钟', n: 10 });
    assert.deepEqual(repairJson("{'a': 'b',}"), { a: 'b' });
    assert.equal(repairJson('not json at all'), null);
    assert.equal(repairJson(''), null);
    assert.equal(repairJson(null), null);
});

test('director patches update unlocked nodes, reject locked ones and undo in one step', () => {
    const hot = makeHot({
        l1: [
            { id: 'a1', act: 1, goal: '旧目标一', done: false, locked: true, stale: false },
            { id: 'a2', act: 2, goal: '旧目标二', done: false, locked: false, stale: false },
        ],
    });
    const cold = baseCold({ eventDeck: [{ id: 'e1', cat: 'main', act: [1], hook: '旧事件', used: false }] });
    const patches = [
        { op: 'update', target: 'l1', id: 'a1', before: '旧目标一', after: { goal: '篡改锁定' } },
        { op: 'update', target: 'l1', id: 'a2', before: '旧目标二', after: { goal: '新目标二' } },
        { op: 'update', target: 'voice', id: '林晚', before: 'old', after: { speech: '说话更慢，句尾常停半拍' } },
        { op: 'update', target: 'event', id: 'e1', before: '旧事件', after: { hook: '新事件', used: true } },
        { op: 'add', target: 'event', id: 'e2', before: null, after: { cat: 'bond', act: [1], hook: '新加的牌', used: false } },
        { op: 'update', target: 'authorIntent', before: 'old', after: { premise: '新的作者意图' } },
    ];
    const res = applyDirectorPatches(hot, cold, patches);
    assert.equal(res.hot.arc.l1.find((n) => n.id === 'a1').goal, '旧目标一');
    assert.equal(res.hot.arc.l1.find((n) => n.id === 'a2').goal, '新目标二');
    assert.equal(res.hot.cast['林晚'].voice.speech, '说话更慢，句尾常停半拍');
    assert.equal(res.cold.eventDeck.find((e) => e.id === 'e1').hook, '新事件');
    assert.ok(res.cold.eventDeck.find((e) => e.id === 'e2'));
    assert.equal(res.hot.arc.authorIntent.premise, '新的作者意图');
    assert.ok(res.rejected.some((r) => r.reason === 'locked' && r.patch.id === 'a1'));
    assert.ok(res.applied.length >= 5);
    assert.equal(res.undo.hot.arc.l1.find((n) => n.id === 'a2').goal, '旧目标二');

    const restored = undoDirectorPatches(res.hot, res.cold, res.undo);
    assert.equal(restored.hot.arc.l1.find((n) => n.id === 'a2').goal, '旧目标二');
    assert.equal(restored.hot.cast['林晚'].voice.speech, '短句直给，爱反问，不爱解释第二遍');
    assert.equal(restored.cold.eventDeck.find((e) => e.id === 'e1').hook, '旧事件');
    assert.equal(restored.cold.eventDeck.find((e) => e.id === 'e2'), undefined);

    const lockedAI = makeHot();
    lockedAI.arc.authorIntent.locked = true;
    const res2 = applyDirectorPatches(lockedAI, cold, [{ op: 'update', target: 'authorIntent', after: { premise: '不许改' } }]);
    assert.equal(res2.hot.arc.authorIntent.premise, '旧钟楼命案背后是一段被买断的旧债');
    assert.ok(res2.rejected.some((r) => r.reason === 'locked'));
    assert.equal(undoDirectorPatches(res.hot, res.cold, null), null);
});

/* ------------------------------------------------------------------ */
/* Lore — deep read, author fields, chunks, skeleton                   */
/* ------------------------------------------------------------------ */

test('character digest preserves creator_notes/first_mes tails and alternate greetings', () => {
    const character = {
        name: '林晚',
        data: {
            description: '旧城继承人。' + '描述细节。'.repeat(30) + 'DESC_TAIL_77',
            personality: '谨慎。',
            scenario: '雨夜钟楼。',
            creator_notes: '作者说：不要写成霸总。' + '做卡备注。'.repeat(80) + 'CREATOR_TAIL_987',
            first_mes: '开场白：钟楼在午夜停了。' + '细节。'.repeat(80) + 'FIRST_TAIL_123',
            tags: ['悬疑', '甜虐'],
            alternate_greetings: ['分支开场甲'.repeat(100), '分支开场乙'],
            creatorcomment: 'legacy',
        },
    };
    const digest = buildCharacterDigest(character);
    assert.match(digest, /CREATOR_TAIL_987/);
    assert.match(digest, /FIRST_TAIL_123/);
    assert.match(digest, /DESC_TAIL_77/);
    assert.match(digest, /悬疑/);
    assert.match(digest, /另类开场/);
    assert.ok(digest.length > 500);
});

test('deep read keeps full narrative tails, filters only technical entries, chunks 2-3 batches', () => {
    const character = { name: '林晚', data: { description: '旧城继承人', creator_notes: '作者留言末尾 CREATOR_TAIL', first_mes: '开场白末尾 FIRST_TAIL', tags: ['悬疑'] } };
    const narrative = (i) => ({ uid: 100 + i, world: '旧城', comment: `主线：钟楼秘密${i}`, key: ['钟楼'], content: `叙事条目${i}：` + '完整正文。'.repeat(55) + `条目${i}的最后一句 TAIL_${i}` });
    const entries = [
        { uid: 1, comment: '文风要求', content: '请用短句，不要堆砌比喻。' },
        { uid: 2, comment: '输出格式', content: '每次输出 300 字。' },
        { uid: 3, comment: '正则脚本', content: '/<status>.*<\\/status>/g' },
        { uid: 4, comment: '系统提示词', content: '你是一个 AI 助手。' },
        narrative(1), narrative(2), narrative(3), narrative(4), narrative(5),
    ];
    const deep = buildDeepRead({ character, entries, maxChars: 1100 });
    assert.equal(deep.filteredCount, 4);
    assert.equal(deep.narrativeCount, 5);
    assert.ok(deep.needsChunking);
    assert.ok(deep.chunkCount >= 2 && deep.chunkCount <= 3, `chunks=${deep.chunkCount}`);
    const joined = deep.chunks.map((c) => c.text).join('\n');
    for (let i = 1; i <= 5; i++) {
        assert.match(joined, new RegExp(`TAIL_${i}`), `missing tail ${i}`);
        assert.ok(joined.includes('完整正文。'.repeat(55)), 'entry body was truncated');
    }
    assert.match(joined, /CREATOR_TAIL/);
    assert.match(joined, /FIRST_TAIL/);
    assert.ok(deep.chunks.some((c) => c.hasCharacter));
    assert.ok(deep.chunks.every((c) => c.units.some((u) => u.kind === 'entry')));

    const deep2 = buildDeepRead({ character, entries, maxChars: 50000 });
    assert.equal(deep2.chunkCount, 1);
    assert.equal(deep2.needsChunking, false);
    assert.match(deep2.chunks[0].text, /TAIL_5/);

    const modified = entries.map((e) => (e.uid === 104 ? { ...e, content: e.content + '改动' } : e));
    assert.ok(isDeepReadStale({ sourceHash: deep.sourceHash }, buildSourceHash(character, modified)));
    assert.equal(isDeepReadStale({ sourceHash: deep.sourceHash }, deep.sourceHash), false);
});

test('skeleton falls back to <=1500 chars and external memory is aggregated', () => {
    const entries = Array.from({ length: 40 }, (_, i) => ({
        uid: i, comment: `设定条目${i}`, key: [`k${i}`], constant: i < 3,
        content: `这是设定${i}的核心内容。` + '补充说明。'.repeat(30),
    }));
    entries.push({ uid: 99, comment: '状态栏模板', content: '<status>好感度</status>' });
    const skel = buildWorldSkeleton(entries);
    assert.ok(skel.chars <= 1500);
    assert.ok(skel.text.startsWith('《世界骨架索引》'));
    assert.ok(skel.included > 0);
    assert.ok(skel.filtered >= 1);
    assert.ok(skel.text.length > 200);

    const ext = summarizeExternalMemory({
        extPrompts: [{ key: 'auto_director_cue', value: '不能进来' }, { key: 'summary', value: '扩展总结甲' }],
        summaryEntries: [{ uid: 7, comment: '前情总结', content: '前情提乙' }],
    });
    assert.match(ext.text, /扩展总结甲/);
    assert.match(ext.text, /前情提乙/);
    assert.equal(ext.text.includes('不能进来'), false);
    assert.equal(ext.usedExt, 1);
    assert.equal(ext.usedSummaries, 1);

    const modeEntries = [
        { uid: 1, comment: '常驻世界规则', content: '规则甲', constant: true },
        { uid: 2, comment: '触发人物', content: '人物乙', constant: false },
        { uid: 3, comment: '已禁用', content: '禁丙', disable: true },
    ];
    assert.deepEqual(selectLoreByMode(modeEntries, 'constant').map((e) => e.uid), [1]);
    assert.deepEqual(selectLoreByMode(modeEntries, 'triggered').map((e) => e.uid), [2]);
    assert.deepEqual(selectLoreByMode(modeEntries, 'all').map((e) => e.uid), [1, 2]);
});

/* ------------------------------------------------------------------ */
/* Templates                                                           */
/* ------------------------------------------------------------------ */

test('template library has 9 categories, concrete cue templates, valid placeholders and no abstract emotion adjectives', () => {
    assert.equal(TEMPLATE_CATEGORIES.length, 9);
    assert.ok(TEMPLATE_CATEGORIES.includes('intimate_variation'));
    for (const cat of TEMPLATE_CATEGORIES) {
        const list = templatesOf(cat);
        assert.ok(list.length >= 4 && list.length <= 6, `${cat} has ${list.length}`);
    }
    const stages = new Set(templatesOf('twist').map((t) => t.stage));
    assert.deepEqual([...stages].sort(), ['plant', 'press', 'reveal']);
    const placeholders = new Set();
    for (const t of TEMPLATES) {
        if (t.cat === 'intimate_variation') {
            // Matrix composites use the five intimate dimensions.
            for (const m of t.text.matchAll(/\{(\w+)\}/g)) {
                assert.ok(['trigger', 'loc', 'dynamic', 'emotionShift', 'afterglow'].includes(m[1]), `bad matrix placeholder ${m[1]}`);
            }
            continue;
        }
        for (const m of t.text.matchAll(/\{(\w+)\}/g)) placeholders.add(m[1]);
    }
    assert.deepEqual([...placeholders].sort(), ['actor', 'hook', 'memory', 'player', 'prop']);
    const forbidden = /温柔|深情|悲伤|愤怒|羞涩|暧昧|心动|霸道|冷酷|迷人|楚楚可怜/;
    for (const t of TEMPLATES) assert.equal(forbidden.test(t.text), false, `${t.id} contains abstract adjective`);
    const templateVars = { actor: '林晚', player: '你', prop: '杯子', memory: '旧账', hook: '门外的人' };
    assert.match(fillTemplate('{actor}把{prop}推到{player}手边，{hook}还在门外，{memory}没完。', templateVars), /林晚把杯子推到你手边，门外的人还在门外，旧账没完。/);
});

test('weighted cue selection respects 70/25/5 base, cooldown, direct brake removal and solo suppression', () => {
    const sum = Object.values(BASE_WEIGHTS).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 100) < 1e-9);
    const minor = BASE_WEIGHTS.tease + BASE_WEIGHTS.compress + BASE_WEIGHTS.brake + BASE_WEIGHTS.anti_rush + BASE_WEIGHTS.daily_echo + BASE_WEIGHTS.solo_spark;
    assert.equal(minor, 70);
    assert.equal(BASE_WEIGHTS.world_hook + BASE_WEIGHTS.twist_plant + BASE_WEIGHTS.twist_press, 25);
    assert.equal(BASE_WEIGHTS.twist_reveal, 5);

    const base = getTemplateWeights({ storyMode: 'daily', cooldown: 2, intimacyMode: 'direct', focus: 'ensemble' });
    assert.equal(base.brake, 0);
    assert.ok(base.twist_reveal < 5 * 0.2);
    const solo = getTemplateWeights({ storyMode: 'plot', cooldown: 0, intimacyMode: 'balanced', focus: 'solo' });
    assert.equal(solo.world_hook, 0);

    for (let i = 0; i < 20; i++) {
        const cue = drawWeightedCue({ hot: makeHot(), settings: { storyMode: 'plot', intimacyMode: 'direct', castFocusMode: 'auto' }, rng: () => (i + 0.5) / 20 });
        assert.ok(cue);
        assert.notEqual(cue.cat, 'brake');
    }
    for (let i = 0; i < 20; i++) {
        const cue = drawWeightedCue({ hot: makeHot({ castFocus: 'solo' }), settings: { storyMode: 'plot', intimacyMode: 'balanced', castFocusMode: 'auto' }, rng: () => (i + 0.5) / 20 });
        assert.notEqual(cue.cat, 'world_hook');
    }
});

test('intimate variation avoids recent 3 trigger/loc/dynamic and always includes emotionShift + afterglow', () => {
    const recent = Array.from({ length: 3 }, (_, i) => ({
        trigger: INTIMATE_MATRIX.trigger[i], loc: INTIMATE_MATRIX.loc[i], dynamic: INTIMATE_MATRIX.dynamic[i],
        emotionShift: INTIMATE_MATRIX.emotionShift[i], afterglow: INTIMATE_MATRIX.afterglow[i],
    }));
    for (let i = 0; i < 25; i++) {
        const v = drawIntimateVariation({ recentIntimate: recent, rng: () => (i + 0.5) / 25 });
        assert.equal(recent.some((r) => r.trigger === v.trigger), false);
        assert.equal(recent.some((r) => r.loc === v.loc), false);
        assert.equal(recent.some((r) => r.dynamic === v.dynamic), false);
        assert.ok(v.emotionShift);
        assert.ok(v.afterglow);
        assert.ok(v.pace);
        assert.ok(v.mold.includes(v.trigger));
    }
});

test('fallback choices are 3-4 valid, concrete and obey diceMode off', () => {
    const hot = makeHot();
    for (const rngValue of [0, 0.3, 0.7, 0.99]) {
        const choices = drawFallbackChoices({ hot, settings: { showChoicesBar: true, diceMode: 'auto' }, rng: () => rngValue, count: 4 });
        assert.ok(choices.length >= 3 && choices.length <= 4);
        for (const c of choices) {
            assert.ok(Array.from(c.label).length <= 14);
            assert.ok(Array.from(c.text).length <= 60);
            assert.ok(c.text.length > 0);
        }
        assert.ok(choices.some((c) => c.check));
    }
    const noDice = drawFallbackChoices({ hot, settings: { showChoicesBar: true, diceMode: 'off' }, rng: () => 0.4, count: 4 });
    assert.ok(noDice.every((c) => c.check === null));
});

/* ------------------------------------------------------------------ */
/* Dice                                                                */
/* ------------------------------------------------------------------ */

test('d100 boundaries and 100% auto-pass with crit still possible', () => {
    assert.equal(rollD100(() => 0), 1);
    assert.equal(rollD100(() => 0.999999999), 100);
    assert.equal(rollD100(() => 0.5), 51);
    const hot = makeHot({ rel: 'commit', aff: 100, guard: 0, gateMet: true });
    for (const domain of ['social', 'bond']) {
        const check = { enabled: true, domain, target: '林晚', label: '请求', dc: 70, stakes: 's' };
        const e = evaluateChance(check, hot, { intimacyMode: 'balanced' });
        assert.equal(e.chance, 100);
        assert.equal(e.autoPass, true);
        const crit = resolveCheck({ check, hot, settings: { intimacyMode: 'balanced' }, rng: rollRng(1) });
        assert.equal(crit.outcome, 'crit');
        const ok = resolveCheck({ check, hot, settings: { intimacyMode: 'balanced' }, rng: rollRng(60) });
        assert.equal(ok.outcome, 'success');
        assert.equal(ok.autoPass, true);
        assert.ok(crit.critThreshold >= 5);
    }
});

test('ungated escalate caps at 70 and cannot auto-pass; gateMet/direct relax it', () => {
    const locked = makeHot({ rel: 'tangle', aff: 100, guard: 0, gateMet: false });
    const check = { enabled: true, domain: 'escalate', target: '林晚', label: '越界', dc: 50, stakes: 's' };
    const e1 = evaluateChance(check, locked, { intimacyMode: 'balanced' });
    assert.equal(e1.chance, 70);
    assert.equal(e1.gateCapped, true);
    assert.equal(e1.autoPass, false);
    const opened = makeHot({ rel: 'tangle', aff: 100, guard: 0, gateMet: true });
    const e2 = evaluateChance(check, opened, { intimacyMode: 'balanced' });
    assert.equal(e2.chance, 100);
    assert.equal(e2.autoPass, true);
    const direct = evaluateChance(check, locked, { intimacyMode: 'direct' });
    assert.equal(direct.chance, 100);
    assert.equal(direct.autoPass, true);
    assert.equal(direct.gateCapped, false);
    assert.equal(evaluateChance(check, makeHot({ rel: 'crack', aff: 100, guard: 0, gateMet: true }), { intimacyMode: 'balanced' }).chance, 100);
});

test('success tiers: crit / success / partial / forward failure', () => {
    const hot = makeHot({ rel: 'tangle', aff: 100, guard: 0, gateMet: false });
    const check = { enabled: true, domain: 'escalate', target: '林晚', label: '越界', dc: 50, stakes: 's' };
    const settings = { intimacyMode: 'balanced' };
    assert.equal(resolveCheck({ check, hot, settings, rng: rollRng(14) }).outcome, 'crit');
    assert.equal(resolveCheck({ check, hot, settings, rng: rollRng(15) }).outcome, 'success');
    assert.equal(resolveCheck({ check, hot, settings, rng: rollRng(70) }).outcome, 'success');
    assert.equal(resolveCheck({ check, hot, settings, rng: rollRng(85) }).outcome, 'partial');
    const fail = resolveCheck({ check, hot, settings, rng: rollRng(86) });
    assert.equal(fail.outcome, 'fail');
    assert.equal(fail.forwardFailure, true);
    assert.equal(fail.directive, DICE_OUTCOME_DIRECTIVE.fail);
    assert.match(DICE_OUTCOME_LABEL.fail, /向前失败/);
    // A 100% auto-pass check can never be partial/fail.
    const autoCheck = { enabled: true, domain: 'bond', target: '林晚', label: '请求', dc: 50, stakes: 's' };
    const commitHot = makeHot({ rel: 'commit', aff: 100, guard: 0, gateMet: true });
    assert.equal(resolveCheck({ check: autoCheck, hot: commitHot, settings, rng: rollRng(100) }).outcome, 'success');
});

test('external checks do not use aff as a direct bonus and get +15 ally assist', () => {
    const low = makeHot({ aff: 20, guard: 80 });
    const high = makeHot({ aff: 80, guard: 80 });
    const commit = makeHot({ rel: 'commit', aff: 100, guard: 0, gateMet: true });
    const check = { enabled: true, domain: 'external', target: '林晚', label: '调查', dc: 50, stakes: 's' };
    const eLow = evaluateChance(check, low, { intimacyMode: 'balanced' });
    const eHigh = evaluateChance(check, high, { intimacyMode: 'balanced' });
    const eCommit = evaluateChance(check, commit, { intimacyMode: 'balanced' });
    assert.equal(eLow.chance, 50);
    assert.equal(eLow.assistBonus, 0);
    assert.equal(eHigh.chance, 65);
    assert.equal(eHigh.assistBonus, 15);
    assert.equal(eCommit.chance, 65);
    assert.equal(eCommit.affBonus, 0);
    const hard = evaluateChance({ ...check, dc: 10 }, commit, { intimacyMode: 'balanced' });
    assert.equal(hard.chance, 95);
    assert.equal(hard.autoPass, false);
});

test('risk detection avoids drinking/chatting/继续 and recognises risky intentions', () => {
    assert.equal(detectRiskCheck('我喝了口水，坐下来歇会儿。', makeHot(), {}), null);
    assert.equal(detectRiskCheck('继续', makeHot(), {}), null);
    assert.equal(detectRiskCheck('今天天气不错，我们聊聊天。', makeHot(), {}), null);
    assert.equal(detectRiskCheck('我凑过去吻她', makeHot(), {}).domain, 'escalate');
    assert.equal(detectRiskCheck('我想套她的话', makeHot(), {}).domain, 'social');
    assert.equal(detectRiskCheck('我去调查那间旧屋', makeHot(), {}).domain, 'external');
    assert.equal(detectRiskCheck('拜托你原谅我', makeHot(), {}).domain, 'bond');
    assert.equal(isSubstantiveInput('继续'), false);
    assert.equal(isSubstantiveInput('我吻她'), false);
    assert.equal(isSubstantiveInput('我走过去把门关好'), true);
    assert.equal(synthesizeAlwaysCheck('继续', makeHot(), {}), null);
    const check = synthesizeAlwaysCheck('我走过去把门关好', makeHot(), {});
    assert.equal(check.domain, 'social');
    assert.equal(previewCheckBadge(check, makeHot(), {}), '临场发挥 55%'.replace('55', String(evaluateChance(check, makeHot(), {}).chance)));
});

/* ------------------------------------------------------------------ */
/* Engine — actor prompt, leak guard, choices, draft, dice decisions   */
/* ------------------------------------------------------------------ */

test('actor prompt injects only present voice/actorMask and leaks no secrets/truth/redlines/future queue/banned words', () => {
    const hot = makeHot({
        castOverride: {
            林晚: cast({ truth: '林晚真身是失踪的继承人', gate: '钟楼地下室铁门被打开', flaw: '认定欠下的人情必须自己还清', actorMask: '体面克制的旧城继承人', voice: { speech: '短句直给，爱反问', coreDrive: '护住自己的底盘', taboo: '绝不哭诉求饶', contrast: '嘴硬时会把杯子推过去' } }),
            沈砚: cast({ rel: 'guarded', truth: '沈砚是公爵的私生子', actorMask: '从不摘下的黑手套', voice: { speech: '慢条斯理的官腔', coreDrive: '保住爵位', taboo: '绝不承认害怕', contrast: '会在深夜喂流浪猫' } }),
        },
    });
    const settings = normalizeSettings({ redlines: ['血腥描写', '不得出现虐猫'], bannedWords: ['毒血咒'], showChoicesBar: true });
    const future = [{ type: 'tease', cue: '明天去钟楼地下室拿钥匙' }];
    const cue = '沈砚推门进来前，林晚把钟楼地下室铁门被打开的事咽了回去；她真身是失踪的继承人这件事不能说，血腥描写也不行，毒血咒、明天去钟楼地下室拿钥匙更不行。她把杯子推过去：“先坐。”';
    const prompt = buildActorPrompt({
        cue, hot, settings, futureQueue: future, actorName: '林晚', baguNote: '本轮切换白描短句，删去微表情特写与比喻，聚焦具体物件与口语动作。',
        roll: resolveCheck({ check: { enabled: true, domain: 'social', target: '林晚', label: '试探', dc: 55, stakes: 's' }, hot, settings, rng: rollRng(20) }),
        shortInput: true,
    });
    assert.match(prompt, /短句直给，爱反问/);
    assert.match(prompt, /护住自己的底盘/);
    assert.match(prompt, /绝不哭诉求饶/);
    assert.match(prompt, /嘴硬时会把杯子推过去/);
    assert.match(prompt, /体面克制的旧城继承人/);
    assert.match(prompt, /本轮镜头/);
    assert.ok(!prompt.includes('慢条斯理的官腔'), 'other cast voice leaked');
    for (const s of ['林晚真身是失踪的继承人', '钟楼地下室铁门被打开', '认定欠下的人情必须自己还清', '血腥描写', '不得出现虐猫', '毒血咒', '明天去钟楼地下室拿钥匙', '沈砚是公爵的私生子', '从不摘下的黑手套']) {
        assert.equal(prompt.includes(s), false, `leaked: ${s}`);
    }
    assert.equal(isActorPromptClean(prompt, { hot, settings, futureQueue: future }), true);
    assert.equal(sanitizeActorCue('处理钟楼地下室铁门被打开的文件，别写血腥描写和毒血咒。', { hot, settings }).includes('毒血咒'), false);
});

test('short input detection and choice draft composition', () => {
    assert.equal(isShortInput(''), true);
    assert.equal(isShortInput('继续'), true);
    assert.equal(isShortInput('按人设来'), true);
    assert.equal(isShortInput('“继续”'), false);
    assert.equal(isShortInput('我推开门，看见桌上的信'), false);
    assert.equal(applyChoiceToDraft('', 'old', '新选项'), '新选项');
    assert.equal(applyChoiceToDraft('旧选项', '旧选项', '新选项'), '新选项');
    assert.equal(applyChoiceToDraft('旧选项，然后补一句', '旧选项', '新选项'), '新选项，然后补一句');
    assert.equal(applyChoiceToDraft('我自己写的内容', '旧选项', '新选项'), '我自己写的内容\n新选项');
});

test('sanitizeChoices strips secret/redline/banned text and falls back to 3-4 safe choices', () => {
    const hot = makeHot();
    const settings = normalizeSettings({ redlines: ['不可描写斩首'], bannedWords: ['血月'], showChoicesBar: true, diceMode: 'auto' });
    const raw = [
        { label: '泄密选项', text: '我直接说出幕后黑手是公爵', tone: 'bold', check: { enabled: true, domain: 'social', label: '试探', dc: 55, stakes: '不可描写斩首' } },
        { label: '正常选项', text: '我把杯子推到你那边，等你开口。', tone: 'soft' },
        { label: '毒词选项', text: '我念出那道血月咒文。', tone: 'probe' },
        { label: '未来队列', text: '明天去钟楼地下室拿钥匙', tone: 'bold' },
    ];
    const sanitized = sanitizeChoices(raw, { hot, settings, futureQueue: [{ cue: '明天去钟楼地下室拿钥匙' }], rng: () => 0.4 });
    assert.ok(sanitized.length >= 3 && sanitized.length <= 4);
    const visible = JSON.stringify(sanitized);
    for (const s of ['幕后黑手是公爵', '不可描写斩首', '血月', '林晚真身是失踪的继承人', '明天去钟楼地下室拿钥匙']) {
        assert.equal(visible.includes(s), false, `leaked ${s}`);
    }
    for (const c of sanitized) {
        assert.ok(Array.from(c.label).length <= 14);
        assert.ok(Array.from(c.text).length <= 60);
    }
    const off = sanitizeChoices(raw, { hot, settings: { ...settings, diceMode: 'off' }, ensureMinimum: false });
    assert.ok(off.every((c) => c.check === null));
});

test('decideTurnRoll: pendingCheck, choice checks, skip flag, diceMode off and pending clearing', () => {
    const hot = makeHot();
    const pending = { enabled: true, domain: 'social', target: '林晚', label: '待骰试探', dc: 55, stakes: 's' };
    hot.pendingCheck = normalizeCheck(pending);
    hot.choices = normalizeChoices([{ id: 'c1', label: '逼问', text: '我盯着她问：“你说清楚。”', tone: 'bold', check: { enabled: true, domain: 'social', target: '林晚', label: '逼问', dc: 55, stakes: 's' } }]);
    const settings = autoMode();

    // 1) free input consumes pendingCheck, rolls once and clears it
    let d = decideTurnRoll({ hot, settings, input: '我坐下来听她说', rng: rollRng(30) });
    assert.equal(d.source, 'pendingCheck');
    assert.ok(d.roll);
    assert.equal(d.clearPendingCheck, true);
    assert.equal(d.roll.roll, 30);
    let next = applyTurnDecision(hot, d);
    assert.equal(next.pendingCheck, null);
    assert.equal(next.lastRoll.roll, 30);

    // 2) selected choice's check takes priority and consumes the choice
    d = decideTurnRoll({ hot, settings, input: '我盯着她问：“你说清楚。”', pendingChoiceId: 'c1', rng: rollRng(40) });
    assert.equal(d.source, 'choice');
    assert.equal(d.consumedChoiceId, 'c1');
    assert.ok(d.roll);
    next = applyTurnDecision(hot, d);
    assert.equal(next.choices.length, 0);
    assert.equal(next.pendingCheck, null);

    // 3) skip roll: option still consumed, no dice, pending cleared
    d = decideTurnRoll({ hot, settings, input: '我盯着她问：“你说清楚。”', pendingChoiceId: 'c1', skipRoll: true, rng: rollRng(1) });
    assert.equal(d.roll, null);
    assert.equal(d.consumedChoiceId, 'c1');
    assert.equal(d.clearPendingCheck, true);

    // 4) diceMode off: no roll even for a risky input/check; pending cleared
    const off = decideTurnRoll({ hot, settings: { ...settings, diceMode: 'off' }, input: '我吻她', pendingChoiceId: 'c1', rng: rollRng(1) });
    assert.equal(off.roll, null);
    assert.equal(off.check, null);
    assert.equal(off.clearPendingCheck, true);

    // 5) auto risk path without pendingCheck/choice
    const clean = makeHot();
    const auto = decideTurnRoll({ hot: clean, settings, input: '我凑过去吻她', rng: rollRng(50) });
    assert.equal(auto.source, 'auto');
    assert.equal(auto.check.domain, 'escalate');
    assert.ok(auto.roll);

    // 6) always mode rolls even for a non-keyword substantive input
    const always = decideTurnRoll({ hot: clean, settings: { ...settings, diceMode: 'always' }, input: '我走过去把门关好', rng: rollRng(50) });
    assert.equal(always.source, 'always');
    assert.equal(always.check.domain, 'social');

    // 7) Replacing a selected capsule's draft with unrelated text cancels the attached check.
    const fresh = makeHot();
    fresh.choices = normalizeChoices([{ id: 'c1', label: '逼问', text: '我盯着她问：“你说清楚。”', tone: 'bold', check: { enabled: true, domain: 'social', target: '林晚', label: '逼问', dc: 55, stakes: 's' } }]);
    const diverged = decideTurnRoll({ hot: fresh, settings, input: '我转身去看窗外的雨', pendingChoiceId: 'c1', rng: rollRng(1) });
    assert.equal(diverged.choice, null);
    assert.equal(diverged.roll, null);
    assert.equal(diverged.consumedChoiceId, null);
    // Appending text after the capsule preserves the choice and its check.
    const appended = decideTurnRoll({ hot: fresh, settings, input: '我盯着她问：“你说清楚。”然后我没有坐下。', pendingChoiceId: 'c1', rng: rollRng(1) });
    assert.equal(appended.source, 'choice');
    assert.equal(appended.consumedChoiceId, 'c1');
});

test('intimate rest is respected, bypassed by direct mode / intimate choice / explicit wish, and ticked down locally', () => {
    let hot = makeHot();
    hot.antiRepeat.recentIntimate = [{ trigger: '吃醋', loc: '书房', dynamic: '半主动', pace: '慢炖', emotionShift: '松口', afterglow: '嘴硬' }];
    hot.pace.intimateRest = 2;
    const normal = evaluateIntimateRest(hot, { settings: { intimacyMode: 'balanced' }, input: '我给她倒杯水', wish: '' });
    assert.equal(normal.active, true);
    assert.equal(normal.continuation, false);
    const direct = evaluateIntimateRest(hot, { settings: { intimacyMode: 'direct' }, input: '我给她倒杯水' });
    assert.equal(direct.active, false);
    const choice = evaluateIntimateRest(hot, { settings: { intimacyMode: 'balanced' }, input: '', choice: { tone: 'intimate', text: '我没有退。' } });
    assert.equal(choice.active, false);
    assert.equal(choice.continuation, true);
    const wish = evaluateIntimateRest(hot, { settings: { intimacyMode: 'balanced' }, input: '', wish: '继续亲密，不要停' });
    assert.equal(wish.active, false);
    const after = postGenerationUpdate(hot, { cueUsed: false, cueType: null });
    assert.equal(after.hot.pace.intimateRest, 1);
});

/* ------------------------------------------------------------------ */
/* Core invariants                                                     */
/* ------------------------------------------------------------------ */

test('relation hard lock prevents jumping to crack/commit without gateMet and replaces queue with anti_rush', () => {
    const hot = makeHot({ rel: 'tangle', aff: 80, guard: 20, gateMet: false });
    const settings = quietSettings();
    const res = applyDirectorResponse({
        hot, cold: baseCold(), settings,
        response: {
            cast: { 林晚: { rel: 'commit', affDelta: 20, guardDelta: -10, gateMet: false, flawHit: false } },
            queue: [{ type: 'tease', cue: '她把你按在门边，直接凑上来。', stop: false }],
            choices: [],
        },
        rng: () => 0,
    });
    assert.equal(res.hot.cast['林晚'].rel, 'tangle');
    assert.equal(res.flags.antiRush, true);
    assert.equal(res.hot.cast['林晚'].aff, 82);
    assert.equal(res.hot.queue.length, 1);
    assert.equal(res.hot.queue[0].type, 'anti_rush');
    assert.ok(res.flags.blocked['林晚']);

    const jump = applyDirectorResponse({
        hot: makeHot({ rel: 'guarded', aff: 10, guard: 90, gateMet: false }), cold: baseCold(), settings,
        response: { cast: { 林晚: { rel: 'commit', gateMet: true, aff: 100 } } },
    });
    assert.equal(jump.hot.cast['林晚'].rel, 'probe');
    assert.ok(jump.hot.cast['林晚'].aff <= 16);
    assert.equal(jump.flags.antiRush, false, 'a genuinely met gate is not treated as rushing; ±1 still applies');
    const rushProbe = applyDirectorResponse({
        hot: makeHot({ rel: 'probe', aff: 30, guard: 60, gateMet: false }), cold: baseCold(), settings,
        response: { cast: { 林晚: { rel: 'crack', gateMet: false } } },
    });
    assert.equal(rushProbe.hot.cast['林晚'].rel, 'tangle');
    assert.equal(rushProbe.flags.antiRush, true);
    assert.equal(rushProbe.hot.queue[0].type, 'anti_rush');

    const gate = applyDirectorResponse({
        hot: makeHot({ rel: 'tangle', aff: 80, guard: 20, gateMet: false }), cold: baseCold(), settings,
        response: { cast: { 林晚: { rel: 'crack', gateMet: true, affDelta: 5, flawHit: true } } },
    });
    assert.equal(gate.hot.cast['林晚'].rel, 'crack');
    assert.equal(gate.hot.cast['林晚'].gateMet, true);
    assert.equal(gate.flags.antiRush, false);

    const direct = applyDirectorResponse({
        hot: makeHot({ rel: 'tangle', aff: 80, guard: 20, gateMet: false }), cold: baseCold(), settings: quietSettings({ intimacyMode: 'direct' }),
        response: { cast: { 林晚: { rel: 'commit', gateMet: false, affDelta: 10 } } },
    });
    assert.equal(direct.hot.cast['林晚'].rel, 'crack');
    assert.equal(direct.flags.antiRush, false);
});

test('crack only advances on a real flawHit and never leaves 0..3', () => {
    const settings = quietSettings();
    const base = makeHot({ rel: 'tangle', crack: 0, castOverride: { 林晚: cast({ rel: 'tangle', crack: 0 }) } });
    let res = applyDirectorResponse({ hot: base, cold: baseCold(), settings, response: { cast: { 林晚: { flawHit: false } } } });
    assert.equal(res.hot.cast['林晚'].crack, 0);
    res = applyDirectorResponse({ hot: res.hot, cold: res.cold, settings, response: { cast: { 林晚: { flawHit: true, rel: 'tangle' } } } });
    assert.equal(res.hot.cast['林晚'].crack, 1);
    res = applyDirectorResponse({ hot: res.hot, cold: res.cold, settings, response: { cast: { 林晚: { flawHit: true, rel: 'tangle' } } } });
    res = applyDirectorResponse({ hot: res.hot, cold: res.cold, settings, response: { cast: { 林晚: { flawHit: true, rel: 'tangle' } } } });
    res = applyDirectorResponse({ hot: res.hot, cold: res.cold, settings, response: { cast: { 林晚: { flawHit: true, rel: 'tangle' } } } });
    assert.equal(res.hot.cast['林晚'].crack, 3);
});

test('commit transition archives memos/aspects permanently, dedupes, and triggers old-memory echo', () => {
    const hot = makeHot({ rel: 'crack', aff: 100, guard: 0, gateMet: true, castOverride: { 林晚: cast({ rel: 'crack', aff: 100, guard: 0, gateMet: true, memo: [], aspects: [] }) } });
    const cold = baseCold({ coldMemo: { 林晚: ['旧账', '雨夜伞'] }, coldAspects: { 林晚: ['怕黑'] } });
    const res = applyDirectorResponse({
        hot, cold, settings: quietSettings(),
        response: {
            cast: { 林晚: { rel: 'commit', gateMet: true, affDelta: 0, memo: ['新糖', '新糖'], aspects: ['会做饭', '会做饭'] } },
            queue: [{ type: 'tease', cue: '她把杯子推过去。', stop: false }],
        },
        rng: () => 0,
    });
    assert.equal(res.hot.cast['林晚'].rel, 'commit');
    assert.equal(res.flags.echo.name, '林晚');
    assert.ok(res.flags.echo.memory);
    assert.ok(res.cold.coldMemo['林晚'].includes('新糖'));
    assert.ok(res.cold.coldAspects['林晚'].includes('会做饭'));
    assert.equal(new Set(res.cold.coldMemo['林晚']).size, res.cold.coldMemo['林晚'].length);
    assert.equal(new Set(res.cold.coldAspects['林晚']).size, res.cold.coldAspects['林晚'].length);
    assert.ok(res.hot.queue.some((c) => c.type === 'daily_echo'));
    assert.ok(res.hot.cast['林晚'].memo.length <= 5);
    assert.ok(res.hot.cast['林晚'].aspects.length <= 3);

    const before = res.cold.coldMemo['林晚'].length;
    const again = applyDirectorResponse({
        hot: res.hot, cold: res.cold, settings: quietSettings(),
        response: { cast: { 林晚: { rel: 'commit', affDelta: 0, memo: ['新糖'], aspects: ['会做饭'] } } },
        rng: () => 0.9,
    });
    assert.equal(again.cold.coldMemo['林晚'].length, before);
    assert.equal(new Set(again.cold.coldMemo['林晚']).size, again.cold.coldMemo['林晚'].length);
});

test('threads: max 3, stage transitions clamp to one step, overflow archived', () => {
    const settings = quietSettings();
    const cold = baseCold();
    let res = applyDirectorResponse({
        hot: makeHot(), cold, settings,
        response: { threads: [{ id: 't2', stage: 'plant', ttl: 3, note: '新暗线' }] },
    });
    assert.equal(res.hot.threads.find((t) => t.id === 't2').stage, 'plant');
    res = applyDirectorResponse({
        hot: res.hot, cold: res.cold, settings,
        response: { threads: [{ id: 't2', stage: 'reveal', ttl: 2, note: '新暗线' }] },
    });
    assert.equal(res.hot.threads.find((t) => t.id === 't2').stage, 'press');
    res = applyDirectorResponse({
        hot: res.hot, cold: res.cold, settings,
        response: { threads: [{ id: 't2', stage: 'reveal', ttl: 2, note: '新暗线' }] },
    });
    assert.equal(res.hot.threads.find((t) => t.id === 't2').stage, 'reveal');

    res = applyDirectorResponse({
        hot: res.hot, cold: res.cold, settings,
        response: { threads: [{ id: 't3', stage: 'press', ttl: 3, note: '第三条暗线' }, { id: 't4', stage: 'plant', ttl: 3, note: '第四条暗线' }] },
    });
    assert.equal(res.hot.threads.length, 3);
    assert.ok(res.flags.threadsArchived >= 1);
    assert.ok(res.cold.archivedThreads.length >= 1);
    assert.ok(res.hot.threads.every((t) => ['plant', 'press', 'reveal'].includes(t.stage)));
    const resolved = applyDirectorResponse({ hot: res.hot, cold: res.cold, settings, response: { threads: [{ id: 't2', resolved: true }] } });
    assert.equal(resolved.hot.threads.some((t) => t.id === 't2'), false);
});

test('floor rollback restores nearest snapshot for deletion and swipe (with lastRoll + antiRepeat)', () => {
    const hotA = makeHot({ rel: 'guarded', aff: 5 });
    hotA.pace.flatStreak = 1;
    hotA.lastRoll = { domain: 'social', label: '旧骰', dc: 50, chance: 50, roll: 11, outcome: 'success' };
    const hotB = makeHot({ rel: 'probe', aff: 20 });
    hotB.antiRepeat.recentScenes = [
        { mode: 'daily', loc: '客厅', activity: '喝茶', register: '克制' },
        { mode: 'plot', loc: '码头', activity: '交易', register: '紧绷' },
    ];
    hotB.lastRoll = { domain: 'escalate', label: '新骰', dc: 60, chance: 60, roll: 22, outcome: 'partial' };
    const hotC = makeHot({ rel: 'tangle', aff: 50 });
    hotC.lastRoll = { domain: 'external', label: '备用骰', dc: 55, chance: 55, roll: 33, outcome: 'success' };
    const messages = [
        { is_user: true, mes: '你好', extra: {} },
        { is_user: false, mes: '第一楼', extra: { autoDirector: JSON.parse(JSON.stringify(hotA)) } },
        { is_user: true, mes: '继续', extra: {} },
        { is_user: false, mes: '第二楼', extra: { autoDirector: JSON.parse(JSON.stringify(hotB)) }, swipe_id: 0, swipes: ['第二楼', '备用楼'], swipe_info: [{ extra: { autoDirector: JSON.parse(JSON.stringify(hotB)) } }, { extra: { autoDirector: JSON.parse(JSON.stringify(hotC)) } }] },
    ];
    let found = findLatestSnapshot(messages);
    assert.equal(found.index, 3);
    assert.equal(found.snapshot.lastRoll.label, '新骰');
    assert.equal(found.snapshot.antiRepeat.recentScenes.length, 2);
    // swipe to alternate without changing index
    messages[3].swipe_id = 1;
    messages[3].mes = '备用楼';
    messages[3].extra = JSON.parse(JSON.stringify(messages[3].swipe_info[1].extra));
    found = findLatestSnapshot(messages);
    assert.equal(found.snapshot.lastRoll.label, '备用骰');
    // delete the last two floors
    const trimmed = messages.slice(0, 2);
    found = findLatestSnapshot(trimmed);
    assert.equal(found.index, 1);
    assert.equal(found.snapshot.lastRoll.label, '旧骰');
    assert.equal(found.snapshot.pace.flatStreak, 1);
    // regenerate ignores the target floor's old snapshot
    found = findLatestSnapshot(messages, { excludeIndex: 3 });
    assert.equal(found.index, 1);
    assert.equal(readMessageSnapshot(messages[3]).lastRoll.label, '备用骰');
});

test('triple lock discards late async results after chat/floor/gen change; timeout/503 errors stay silent', async () => {
    const lock = createDirectorLock();
    let release;
    const deferred = new Promise((resolve) => { release = resolve; });
    const runner = createDirectorRunner({ lock, callLLM: async () => deferred });
    const pending = runner.run({ chatId: 'chat-A', floorId: 3, request: { prompt: 'x' } });
    invalidateDirectorLock(lock, { chatId: 'chat-B', floorId: 0 });
    release('late answer');
    const out = await pending;
    assert.equal(out.stale, true);
    assert.equal(out.result, null);
    assert.equal(out.error, null);

    const lock2 = createDirectorLock();
    const runner2 = createDirectorRunner({
        lock: lock2,
        callLLM: async () => { const e = new Error('HTTP 503'); e.status = 503; throw e; },
    });
    const failed = await runner2.run({ chatId: 'chat-A', floorId: 1, request: {} });
    assert.equal(failed.stale, false);
    assert.equal(failed.result, null);
    assert.equal(failed.error.status, 503);

    const lock3 = createDirectorLock();
    const runner3 = createDirectorRunner({
        lock: lock3,
        callLLM: async () => { const e = new Error('timeout'); e.name = 'TimeoutError'; throw e; },
    });
    const timedOut = await runner3.run({ chatId: 'chat-A', floorId: 1, request: {} });
    assert.equal(timedOut.stale, false);
    assert.equal(timedOut.error.name, 'TimeoutError');

    const lock4 = createDirectorLock();
    const oldRunner = createDirectorRunner({ lock: lock4, callLLM: async () => new Promise(() => {}) });
    const first = oldRunner.run({ chatId: 'chat-A', floorId: 1, request: {} });
    const token = issueDirectorToken(lock4, { chatId: 'chat-A', floorId: 1 });
    assert.equal(isDirectorTokenCurrent(lock4, token), true);
    oldRunner.abort();
    const aborted = await first;
    assert.equal(aborted.stale, true);
});

test('autoPlay respects stop flag and hard maxAutoTurns=5', () => {
    const settings = normalizeSettings({ autoPlay: true, maxAutoTurns: 99 });
    assert.equal(getAutoTurnLimit(settings), 5);
    assert.equal(canAutoContinue({ settings, autoTurns: 0, lastTurn: { stop: false } }).ok, true);
    assert.equal(canAutoContinue({ settings, autoTurns: 0, lastTurn: { stop: true } }).reason, 'stop');
    assert.equal(canAutoContinue({ settings, autoTurns: 5, lastTurn: { stop: false } }).reason, 'limit');
    assert.equal(canAutoContinue({ settings: { ...settings, autoPlay: false }, autoTurns: 0, lastTurn: { stop: false } }).reason, 'off');
    assert.equal(canAutoContinue({ settings, autoTurns: 0, lastTurn: { stop: false }, hasDraft: true }).reason, 'draft');
    assert.equal(canAutoContinue({ settings, autoTurns: 0, lastTurn: { stop: false }, nextCueStop: true }).reason, 'next-stop');
});

test('event deck: candidates by act are unique, deficits trigger refill, solo suppresses world cards', () => {
    const deck = [
        { id: 'e1', cat: 'main', act: [1], hook: 'A', used: false },
        { id: 'e2', cat: 'main', act: [1], hook: 'B', used: false },
        { id: 'e3', cat: 'main', act: [1], hook: 'C', used: false },
        { id: 'e4', cat: 'main', act: [1], hook: 'D', used: false },
        { id: 'e5', cat: 'bond', act: [1], hook: 'E', used: false },
        { id: 'e6', cat: 'bond', act: [1], hook: 'F', used: false },
        { id: 'e7', cat: 'bond', act: [1], hook: 'G', used: false },
        { id: 'e8', cat: 'bond', act: [1], hook: 'H', used: false },
        { id: 'e9', cat: 'bond', act: [1], hook: 'I', used: false },
        { id: 'e10', cat: 'daily', act: [1], hook: 'J', used: false },
        { id: 'e11', cat: 'daily', act: [1], hook: 'K', used: false },
        { id: 'e12', cat: 'daily', act: [1], hook: 'L', used: false },
        { id: 'e13', cat: 'daily', act: [1], hook: 'M', used: false },
        { id: 'e14', cat: 'daily', act: [1], hook: 'N', used: false },
        { id: 'e15', cat: 'solo', act: [1], hook: 'O', used: false },
        { id: 'e16', cat: 'solo', act: [1], hook: 'P', used: false },
        { id: 'e17', cat: 'solo', act: [1], hook: 'Q', used: false },
        { id: 'e18', cat: 'solo', act: [1], hook: 'R', used: false },
        { id: 'e19', cat: 'solo', act: [1], hook: 'S', used: false },
        { id: 'e20', cat: 'world', act: [1], hook: 'W1', used: false },
        { id: 'e21', cat: 'world', act: [1], hook: 'W2', used: false },
        { id: 'e22', cat: 'world', act: [1], hook: 'W3', used: false },
        { id: 'e23', cat: 'world', act: [1], hook: 'W4', used: false },
        { id: 'e24', cat: 'world', act: [1], hook: 'W5', used: false },
        { id: 'e25', cat: 'main', act: [2], hook: 'OtherAct', used: false },
    ];
    const picked = getEventCandidates(deck, { act: 1, limit: 3, rng: () => 0.37, focus: 'ensemble' });
    assert.equal(picked.length, 3);
    assert.equal(new Set(picked.map((c) => c.id)).size, 3);
    assert.ok(picked.every((c) => c.act.includes(1) && !c.used));
    const soloPicked = getEventCandidates(deck, { act: 1, limit: 3, rng: () => 0.2, focus: 'solo' });
    assert.ok(soloPicked.every((c) => c.cat !== 'world'));

    const lowMain = deck.map((c) => (c.cat === 'main' && c.act.includes(1) ? { ...c, used: true } : c));
    lowMain[4] = { ...lowMain[4], id: 'e5b' };
    // all main used => main deficit 5; other cats may have enough except world (5) etc.
    const def = getEventDeficits(lowMain, { act: 1, threshold: 5, focus: 'ensemble' });
    assert.equal(def.main, 5);
    assert.ok(needsEventRefill(lowMain, { act: 1, threshold: 5, focus: 'ensemble' }));
    const full = { eventDeck: deck.concat(Array.from({ length: 5 }, (_, i) => ({ id: `x${i}`, cat: 'main', act: [1], hook: `X${i}`, used: false })), Array.from({ length: 5 }, (_, i) => ({ id: `cx${i}`, cat: 'cross', act: [1], hook: `C${i}`, used: false }))) };
    assert.equal(needsEventRefill(full.eventDeck, { act: 1, threshold: 5, focus: 'ensemble' }), false);

    const appended = appendEventCards(baseCold(), [
        { id: 'n1', cat: 'bond', act: [1], hook: '新钩子甲', used: true },
        { id: 'n2', cat: 'bond', act: [1], hook: '新钩子甲', used: false },
        { id: 'n1', cat: 'main', act: [1], hook: '不同钩子同id', used: false },
    ]);
    assert.equal(appended.added.length, 1);
    assert.equal(appended.cold.eventDeck[0].used, false);
});

test('solo focus hard-blocks new cast additions in the combined director and filters spine cast', () => {
    const settings = quietSettings();
    const res = applyDirectorResponse({
        hot: makeHot({ castFocus: 'solo' }), cold: baseCold(), settings,
        response: {
            cast: {
                沈砚: { rel: 'guarded', aff: 10, guard: 90, voice: { speech: '不该空降的情敌腔' } },
                林晚: { rel: 'probe', affDelta: 2, gateMet: false },
            },
        },
    });
    assert.equal(res.hot.cast['沈砚'], undefined);
    assert.equal(res.hot.cast['林晚'].rel, 'probe');
    assert.deepEqual(res.flags.blockedNewCast, ['沈砚']);

    const raw = JSON.stringify({
        storyBible: { authorIntent: { premise: '单核旧债', tone: '悬疑' }, summary: '单核', coreRules: ['规则'], hooks: [] },
        arc: { l0: '单核主线', endgame: '终局', l1: L1(), l2: [] },
        cast: {
            林晚: { rel: 'guarded', voice: {} },
            沈砚: { rel: 'guarded', voice: { speech: '第三者' } },
        },
        choices: [],
    });
    const parsed = parseSpineResponse(raw, { focus: 'solo', coreNames: ['林晚'], sourceHash: 'h' });
    assert.deepEqual(Object.keys(parsed.hot.cast), ['林晚']);
    const parsedNoNames = parseSpineResponse(raw, { focus: 'solo', sourceHash: 'h' });
    assert.equal(Object.keys(parsedNoNames.hot.cast).length, 1);
});

test('solo/ensemble focus resolution and solo director trigger', () => {
    assert.equal(resolveCastFocus({ hot: makeHot(), settings: { castFocusMode: 'auto' }, coreCastCount: 1 }), 'solo');
    assert.equal(resolveCastFocus({ hot: makeHot(), settings: { castFocusMode: 'auto' }, coreCastCount: 2 }), 'ensemble');
    assert.equal(resolveCastFocus({ hot: makeHot(), settings: { castFocusMode: 'ensemble' }, coreCastCount: 1 }), 'ensemble');
    assert.equal(resolveCastFocus({ hot: makeHot(), settings: { castFocusMode: 'solo' }, coreCastCount: 3 }), 'solo');
    const fallbackSolo = makeFallbackCue({ hot: makeHot({ castFocus: 'solo' }), settings: { storyMode: 'daily', castFocusMode: 'auto' }, rng: () => 0.9 });
    assert.equal(fallbackSolo.type, 'solo_spark');
    assert.equal(fallbackSolo.cue.includes('门外'), false);
    assert.equal(shouldRunDirector({ hot: makeHot(), cold: baseCold(), settings: autoMode() }).run, true);
    assert.equal(shouldRunDirector({ hot: makeHot({ arc: { ...makeHot().arc, l0: '' } }), cold: baseCold(), settings: autoMode() }).reason, 'bootstrap');
    assert.equal(shouldRunDirector({ hot: makeHot({ queue: [], choices: [] , threads: [] }), cold: baseCold(), settings: quietSettings() }).run, true);
});

test('scene tags record anti-repeat, max caps, and intimate variation becomes rest + permanent history', () => {
    const hot = makeHot({ castOverride: { 林晚: cast({ rel: 'commit', aff: 100, guard: 0, gateMet: true }) } });
    hot.antiRepeat.recentScenes = Array.from({ length: 5 }, (_, i) => ({ mode: 'daily', loc: `旧地${i}`, activity: 'a', register: 'r' }));
    const cold = baseCold();
    const res = applyDirectorResponse({
        hot, cold, settings: quietSettings(),
        response: {
            sceneTag: { mode: 'plot', loc: '地下车库', activity: '交换东西', register: '克制', intimate: true },
            intimateTag: {
                trigger: '憋久了的吃醋讨账', loc: '地下车库', dynamic: '边调侃边越界', pace: '越界折返',
                emotionShift: '嘴硬终于松口一句真话', afterglow: '背对着人扣扣子，扣错一颗也没重来',
            },
            queue: [],
        },
        rng: () => 0.4,
    });
    assert.equal(res.hot.antiRepeat.recentScenes.length, 5);
    assert.equal(res.hot.antiRepeat.recentScenes.at(-1).loc, '地下车库');
    assert.equal(res.hot.antiRepeat.recentIntimate.length, 1);
    assert.equal(res.hot.antiRepeat.recentIntimate[0].afterglow, '背对着人扣扣子，扣错一颗也没重来');
    assert.equal(res.hot.pace.intimateRest, 2);
    assert.equal(res.cold.intimateHistory.length, 1);
    assert.ok(res.cold.sceneHistory.some((s) => s.loc === '地下车库'));
    const directRes = applyDirectorResponse({
        hot: res.hot, cold: res.cold, settings: quietSettings({ intimacyMode: 'direct' }),
        response: { sceneTag: { mode: 'intimate', loc: '新地点', activity: 'x', register: 'y', intimate: true }, intimateTag: { trigger: '微醺后的半推半就', loc: '新地点', dynamic: '她主导', pace: '慢炖', emotionShift: '松口', afterglow: '整理衣襟' } },
    });
    assert.equal(directRes.hot.pace.intimateRest, 0);
});

/* ------------------------------------------------------------------ */
/* Bag scan                                                            */
/* ------------------------------------------------------------------ */

test('bagu scanner: clean text is silent; five classes give their exact one-shot notes', () => {
    const clean = '“你把伞落在我这儿了。”她把伞往门边一靠，顺手把杯子推到我面前，杯底在桌面上磕了一声。她拉开椅子坐下，低头看了一眼手机，又把屏幕扣回去，起身去关窗。回来时她手里多了一袋糖炒栗子，放到桌角：“路上买的，趁热。”';
    const otherClean = '今天风很大，她把围巾往上拉了拉，站在门口等车。';
    const dClean = diagnoseBagu(clean, { previousText: otherClean });
    assert.equal(dClean.triggered, false);
    assert.equal(dClean.note, '');
    assert.deepEqual(dClean.classes, []);

    const class1 = '她端起杯子，喝了一口，把手机推到我手边。“你看。”她指节在屏幕边缘停了一下，眼底没有笑意，仿佛在等一个答案，喉结轻轻动了一下，低沉的声音压得很近，嘴角的弧度很浅。“看完了再说别的。”';
    const d1 = diagnoseBagu(class1);
    assert.ok(d1.classes.includes(1));
    assert.equal(d1.note, BAGU_NOTES[1]);

    const class2 = '“你听好。”她把杯子放下，拉开椅子坐下，看着我说，“这不是帮忙，而是交换。这不是试探，而是通知。”';
    const d2 = diagnoseBagu(class2);
    assert.ok(d2.classes.includes(2));
    assert.equal(d2.note, BAGU_NOTES[2]);

    const class3 = '“你来了。”她把门让开，转身去倒水，把杯子推到我面前。她意识到自己说漏了嘴，那个男人的名字藏着另一层意思，话里的潜台词已经不用再解释。她低头看着杯沿，没有接下去。';
    const d3 = diagnoseBagu(class3);
    assert.ok(d3.classes.includes(3));
    assert.equal(d3.note, BAGU_NOTES[3]);

    const class4 = '夜色压在旧城区的屋脊上，风从窄巷里穿过去，带起远处断续的钟声。屋里没有开灯，桌上的纸页被窗缝里的风翻起又落下。空气里留着一股陈年木头的味道，墙上的挂钟走得很慢。很久以后，门外才传来脚步声，那声音在门口停了停，又沿着楼梯慢慢远了。屋子里重新只剩下钟摆的响动，以及窗外偶尔经过的车辆声。';
    const d4 = diagnoseBagu(class4);
    assert.ok(d4.classes.includes(4));
    assert.equal(d4.note, BAGU_NOTES[4]);

    const prev = '“别躲。”她把杯子搁下，伸手扣住他的腰，扯开他的领口，低头凑近，在他耳边停住。';
    const cur = '“别动。”她把杯子搁下，伸手扣住他的腰，扯开他的领口，低头凑近，吻落在他的锁骨上。';
    const d5 = diagnoseBagu(cur, { previousText: prev });
    assert.ok(d5.classes.includes(5), `classes=${d5.classes}; counts=${JSON.stringify(d5.counts)}`);
    assert.ok(d5.note.includes(BAGU_NOTES[5]));
    assert.equal(diagnoseBagu(cur).classes.includes(5), false, 'class 5 must require a previous reply');

    const all = `${class1}\n${class2}\n${class3}`;
    const dAll = diagnoseBagu(all);
    assert.equal(dAll.classes.length, 2);
    assert.equal(dAll.note.split('\n').length, 2);
    const worst = diagnoseBagu(class1 + class2);
    assert.equal(worst.classes[0], 1);
    assert.ok(BAGU_THRESHOLDS.class1.minMatches >= 3);
    assert.match(BAGU_NOTES[5], /镜头焦距/);
});

/* ------------------------------------------------------------------ */
/* Director prompts, parsing, replan, private chat                     */
/* ------------------------------------------------------------------ */

test('author-intent prompt includes full creator_notes/first_mes tails and the three questions', () => {
    const character = { name: '林晚', data: { description: '旧城继承人', creator_notes: '作者原话末尾 CREATOR_PROMPT_TAIL', first_mes: '开场白末尾 FIRST_PROMPT_TAIL', tags: ['悬疑'] } };
    const deep = buildDeepRead({ character, entries: [{ uid: 1, comment: '主线：钟楼', content: '钟楼秘密的完整正文末尾 ENTRY_PROMPT_TAIL' }], maxChars: 50000 });
    const msg = buildSpineMessages({ deepRead: deep, settings: autoMode(), playerName: '我', focus: 'solo' });
    assert.match(msg.prompt, /CREATOR_PROMPT_TAIL/);
    assert.match(msg.prompt, /FIRST_PROMPT_TAIL/);
    assert.match(msg.prompt, /ENTRY_PROMPT_TAIL/);
    assert.match(msg.prompt, /作者这张卡最想让玩家体验什么主线与核心情绪/);
    assert.match(msg.prompt, /原卡里已经埋了哪些未爆钩子与矛盾/);
    assert.match(msg.prompt, /不可混淆的鲜明底色/);
    assert.match(msg.systemPrompt, /剧情分析员与路线规划员/);
    assert.match(msg.systemPrompt, /分析时请覆盖以下三点/);
    const chunkMsg = buildChunkExtractMessages({ chunk: deep.chunks[0], index: 0, count: 2, settings: autoMode() });
    assert.match(chunkMsg.prompt, /必须读到本批最后一条/);
    assert.match(chunkMsg.systemPrompt, /尾部信息/);
    const note = parseChunkExtractResponse('```json\n{"notes":["要点"],"tailHooks":["尾部钩子"],"rules":[],"voices":{}}\n```');
    assert.ok(formatChunkNotes([note]).includes('尾部钩子'));
});

test('combined prompt stays minimal, follows author intent/voice/avoidScenes, and output is parsed through repairJson', () => {
    const hot = makeHot();
    hot.antiRepeat.recentScenes = [
        { mode: 'daily', loc: '公寓客厅', activity: '喝茶试探', register: '克制' },
        { mode: 'plot', loc: '旧码头', activity: '交换货物', register: '紧绷' },
    ];
    hot.antiRepeat.recentIntimate = [{ trigger: '吃醋', loc: '书房', dynamic: '半主动', pace: '慢炖', emotionShift: '松口', afterglow: '嘴硬整理衣襟' }];
    hot.pace.heat = 80;
    hot.wish = '多来点拉扯';
    const cold = baseCold({ eventDeck: [{ id: 'e1', cat: 'solo', act: [1], hook: '她在旧抽屉里翻出票根', used: false }] });
    const settings = normalizeSettings({ showChoicesBar: true, diceMode: 'auto', redlines: ['不得写虐猫'] });
    const { prompt, systemPrompt, inputs } = buildCombinedMessages({ hot, cold, settings, recentText: '【林晚】她把杯子推过来。', rng: () => 0.33 });
    assert.match(prompt, /多来点拉扯/);
    assert.match(prompt, /公寓客厅/);
    assert.match(prompt, /旧码头/);
    assert.match(prompt, /avoidScenes/);
    assert.match(prompt, /不得写虐猫/);
    assert.match(prompt, /intimateVariation/);
    assert.match(prompt, /castFocus=solo/);
    assert.match(prompt, /禁止新增情敌/);
    assert.match(prompt, /她把杯子推过来/);
    assert.match(systemPrompt, /剧情规划员/);
    assert.equal(prompt.includes('公爵'), true); // director may see secrets in the hot snapshot
    assert.equal(prompt.includes('完整世界书'), false);
    assert.ok(inputs.intimateVariation);
    assert.ok(inputs.mold);
    const parsed = repairJson('```json\n{"pace":{"tension":50},"queue":[{"type":"tease","cue":"她把杯子推过去，停半拍。","stop":false},],"choices":[],}\n```');
    assert.equal(parsed.queue.length, 1);
    const applied = applyCombinedText({ hot, cold, settings, text: '{"queue":[{"type":"tease","cue":"她把杯子推过去，停半拍。","stop":false}],"choices":[{"label":"接话","text":"我顺着她的话问下去。","tone":"probe"},{"label":"不退","text":"我没有退，只把杯子推回去。","tone":"bold"},{"label":"退开","text":"我退开半步，换了个话题。","tone":"soft"}]}' });
    assert.ok(applied);
    assert.equal(applied.hot.queue.length, 1);
    assert.ok(applied.hot.choices.length >= 3);
    assert.equal(applyCombinedText({ hot, cold, settings, text: 'broken' }), null);
});

test('selectCombinedInputs offers intimate variation only outside rest; recent intimate floors are passed', () => {
    const hot = makeHot();
    hot.pace.heat = 80;
    hot.antiRepeat.recentIntimate = Array.from({ length: 3 }, (_, i) => ({ trigger: INTIMATE_MATRIX.trigger[i], loc: INTIMATE_MATRIX.loc[i], dynamic: INTIMATE_MATRIX.dynamic[i], emotionShift: 'e', afterglow: 'f' }));
    const inputs = selectCombinedInputs({ hot, cold: baseCold(), settings: autoMode(), rng: () => 0.2 });
    assert.ok(inputs.intimateVariation);
    const restHot = normalizeHotState({ ...hot, pace: { ...hot.pace, intimateRest: 2 } });
    const restInputs = selectCombinedInputs({ hot: restHot, cold: baseCold(), settings: autoMode(), rng: () => 0.2 });
    assert.equal(restInputs.intimateVariation, null);
    assert.equal(restInputs.intimateRestActive, true);
});

test('spine parsing, deep-read bootstrap fallback and event batch refill', () => {
    const raw = JSON.stringify({
        storyBible: {
            authorIntent: { premise: '旧钟楼旧债', tone: '微悬疑', hookSeeds: ['钟楼停摆'] },
            summary: '旧城旧债', coreRules: ['钟楼午夜停摆'], hooks: ['午夜钟声'],
            voices: { 林晚: { speech: '短句', coreDrive: '守住旧宅', taboo: '不求饶', contrast: '嘴硬心软' } },
        },
        arc: {
            l0: '旧钟楼下的旧债', endgame: '钟楼倒塌', doom: 15, act: 1, secrets: ['公爵是幕后'],
            l1: L1(), l2: [{ id: 'n1', text: '雨夜试探' }],
        },
        cast: { 林晚: { rel: 'guarded', aff: 20, guard: 85, gate: '打开铁门', flaw: '自己还债', truth: '继承人', actorMask: '体面', vibe: '克制', memo: [], aspects: [], voice: {} } },
        threads: [{ id: 't1', stage: 'plant', ttl: 3, note: '旧钥匙' }],
        choices: [
            { label: '接话', text: '我顺着她的话问下去。', tone: 'probe', check: { enabled: true, domain: 'social', target: '林晚', label: '试探', dc: 55, stakes: 's' } },
            { label: '退开', text: '我退开半步，换了话题。', tone: 'soft' },
            { label: '靠近', text: '我往前半步，看着她的眼睛。', tone: 'bold' },
        ],
        firstEvents: Array.from({ length: 8 }, (_, i) => ({ id: `e${i}`, cat: ['solo', 'bond', 'daily', 'main'][i % 4], act: [1], hook: `事件${i}`, used: false })),
    });
    const parsed = parseSpineResponse('```json\n' + raw + '\n```', { sourceHash: 'hash-x', focus: 'solo', chunkCount: 2 });
    assert.ok(parsed);
    assert.equal(parsed.hot.cast['林晚'].voice.speech, '短句');
    assert.equal(parsed.hot.arc.l1.length, 4);
    assert.equal(parsed.events.length, 8);
    assert.equal(parsed.storyBible.sourceHash, 'hash-x');
    assert.ok(snapshotBytes(parsed.hot) <= SNAPSHOT_BUDGET_BYTES);
    assert.equal(parseSpineResponse('not json'), null);
    assert.equal(parseSpineResponse('{"arc":{}}'), null);

    const fallback = buildFallbackBootstrap({
        character: { name: '林晚' }, deepRead: { characterFields: { name: '林晚', description: '旧宅继承人' }, keptEntries: [], chunkCount: 2 }, focus: 'solo', settings: autoMode({ showChoicesBar: true }), sourceHash: 'hash-y', rng: () => 0.3,
    });
    assert.equal(fallback.storyBible.fallback, true);
    assert.equal(fallback.hot.arc.l1.length, 4);
    assert.ok(fallback.storyBible.authorIntent.premise.length > 0);
    assert.ok(fallback.hot.choices.length >= 3);

    const evMsg = buildEventBatchMessages({ hot: parsed.hot, cold: { ...baseCold(), storyBible: parsed.storyBible }, settings: autoMode(), count: 10, focus: 'solo' });
    assert.match(evMsg.prompt, /本次给 10 张牌/);
    assert.match(evMsg.prompt, /solo/);
    const evs = parseEventBatchResponse('{"newEvents":[{"id":"e9","cat":"solo","act":[1],"hook":"她在旧抽屉里找到一张票根","used":false}]}');
    assert.equal(evs.length, 1);
    assert.equal(parseEventBatchResponse('nope'), null);
});

test('replan preserves locked/done L1, locked authorIntent, relationship state; replaces queue sanitized', () => {
    const l1 = [
        { id: 'a1', act: 1, goal: '已完成的旧目标', done: true, locked: false, stale: false },
        { id: 'a2', act: 2, goal: '锁定的第二幕目标', done: false, locked: true, stale: false },
        { id: 'a3', act: 3, goal: '未锁定的第三幕目标', done: false, locked: false, stale: false },
    ];
    const hot = makeHot({ rel: 'guarded', aff: 33, guard: 66, l1 });
    hot.arc.authorIntent.locked = true;
    const cold = baseCold();
    const response = {
        authorIntent: { premise: '篡改作者意图', tone: '霸总' },
        l0: '新的主线',
        l1: [
            { id: 'a1', act: 1, goal: '推翻已完成目标' },
            { id: 'a2', act: 2, goal: '篡改锁定目标' },
            { id: 'a3', act: 3, goal: '新的第三幕目标' },
            { id: 'a5', act: 4, goal: '新第四幕目标' },
        ],
        l2: [{ id: 'n1', text: '新的当前幕节点' }],
        cast: { 林晚: { rel: 'commit', aff: 100, truth: '新的身世', gate: '新门槛', voice: { speech: '新声线' } } },
        queue: [{ type: 'tease', cue: '她把钟楼地下室的铁门被打开的事说出来，幕后黑手是公爵。', stop: false }],
        newEvents: [{ id: 'ne1', cat: 'main', act: [1, 2], hook: '新牌', used: false }],
    };
    const res = applyReplanResponse({ hot, cold, settings: quietSettings(), response, rng: () => 0.5 });
    const byId = Object.fromEntries(res.hot.arc.l1.map((n) => [n.id, n]));
    assert.equal(byId.a1.goal, '已完成的旧目标');
    assert.equal(byId.a1.done, true);
    assert.equal(byId.a2.goal, '锁定的第二幕目标');
    assert.equal(byId.a2.locked, true);
    assert.equal(byId.a3.goal, '新的第三幕目标');
    assert.equal(byId.a5.goal, '新第四幕目标');
    assert.equal(res.hot.arc.authorIntent.premise, '旧钟楼命案背后是一段被买断的旧债');
    assert.equal(res.hot.cast['林晚'].rel, 'guarded');
    assert.equal(res.hot.cast['林晚'].aff, 33);
    assert.equal(res.hot.cast['林晚'].voice.speech, '新声线');
    assert.equal(res.hot.arc.l2[0].text, '新的当前幕节点');
    assert.ok(res.hot.queue.length <= 3);
    assert.equal(JSON.stringify(res.hot.queue).includes('幕后黑手是公爵'), false);
    assert.equal(JSON.stringify(res.hot.queue).includes('钟楼地下室的铁门被打开'), false);
    assert.ok(res.cold.eventDeck.some((e) => e.id === 'ne1'));

    const msg = buildReplanMessages({ hot, cold, settings: autoMode(), recentText: '最近发生的事', externalMemory: '扩展总结', userInstruction: '把配角写走' });
    assert.match(msg.prompt, /已完成的旧目标/);
    assert.match(msg.prompt, /锁定的第二幕目标/);
    assert.match(msg.prompt, /authorIntent 已锁定/);
    assert.match(msg.prompt, /扩展总结/);
    assert.match(msg.prompt, /最近发生的事/);
});

test('director private chat prompt/parse and L1 reroll parsing', () => {
    const hot = makeHot();
    const chat = buildDirectorChatMessages({ hot, cold: baseCold(), settings: autoMode(), userMessage: '把第二幕写得更狠一点' });
    assert.match(chat.systemPrompt, /独立导演私聊助手/);
    assert.match(chat.prompt, /幕后黑手是公爵/);
    assert.match(chat.prompt, /把第二幕写得更狠一点/);
    const parsed = parseDirectorChatResponse('```json\n{"reply":"已建议收紧","patches":[{"op":"update","target":"l1","id":"a2","before":"旧","after":{"goal":"新"}}]}\n```');
    assert.equal(parsed.reply, '已建议收紧');
    assert.equal(parsed.patches.length, 1);
    assert.equal(parseDirectorChatResponse('bad'), null);

    const reroll = buildL1RerollMessages({ hot, cold: baseCold(), settings: autoMode(), targetId: 'a2', align: true, recentText: '最近正文' });
    assert.match(reroll.systemPrompt, /只重写指定的一张 L1/);
    assert.match(reroll.prompt, /stale/);
    assert.match(reroll.prompt, /锁定的第二幕目标|在一场代价事件里撬开她的防线/);
    assert.equal(parseL1RerollResponse('{"goal":"新的第二幕目标"}'), '新的第二幕目标');
    assert.equal(parseL1RerollResponse('not json'), null);
    assert.equal(parseL1RerollResponse('{"goal":""}'), null);
});

/* ------------------------------------------------------------------ */
/* Taste book / feedback queue                                         */
/* ------------------------------------------------------------------ */

test('taste feedback queue caps at 12 and never harvests ordinary swipes', () => {
    let queue = [];
    for (let i = 0; i < 14; i++) {
        const res = appendFeedback(queue, { kind: 'director_preference', note: `反馈${i}`, scope: 'card' });
        queue = res.queue;
    }
    assert.equal(queue.length, 12);
    assert.equal(queue[0].note, '反馈2');
    assert.equal(queue[queue.length - 1].note, '反馈13');

    const swipe = appendFeedback(queue, { kind: 'swipe', note: '不要记录我' });
    assert.equal(swipe.added, false);
    assert.equal(swipe.queue.length, 12);
    assert.equal(makeFloorFeedback({ verdict: 'swipe', textSlice: 'x' }), null);
    assert.equal(queue.some((e) => e.kind === 'swipe'), false);
});

test('taste distillation merges duplicates, enforces caps, protects pinned rules and marks isNew/origin', () => {
    const base = normalizeTaste({
        likes: [{ id: 'tk1', rule: '旧规则一', pinned: true }, { id: 'tk2', rule: '旧规则二' }, { id: 'tk3', rule: '旧规则三' }],
    });
    const res = applyTastePatches(base, { likes: [
        { id: 'tk1', rule: '覆盖钉死', action: 'update' },
        { id: 'tk1', action: 'remove' },
        { rule: '旧规则二', action: 'add' },
        { rule: '新规则', action: 'add', origin: 'inferred' },
    ] });
    assert.equal(res.valid, true);
    const pinned = res.taste.likes.find((r) => r.id === 'tk1');
    assert.equal(pinned.rule, '旧规则一');
    assert.equal(pinned.pinned, true);
    assert.equal(res.taste.likes.filter((r) => r.rule === '旧规则二').length, 1);
    const added = res.taste.likes.find((r) => r.rule === '新规则');
    assert.equal(added.isNew, true);
    assert.equal(added.origin, 'inferred');
    assert.ok(res.rejected.some((r) => r.reason === 'pinned'));

    const updated = applyTastePatches(res.taste, { likes: [{ id: 'tk2', rule: '更新规则', action: 'update' }] });
    assert.equal(updated.taste.likes.find((r) => r.id === 'tk2').rule, '更新规则');
    assert.equal(updated.taste.likes.find((r) => r.id === 'tk2').isNew, true);

    const nine = Array.from({ length: 9 }, (_, i) => ({ id: `tk${i + 2}`, rule: `旧规则${i + 2}` }));
    const full = normalizeTaste({ likes: [{ id: 'tk1', rule: '钉死规则', pinned: true }, ...nine] });
    const capped = applyTastePatches(full, { likes: [{ rule: '新规则', action: 'add' }] });
    assert.equal(capped.taste.likes.length, 10);
    assert.ok(capped.taste.likes.some((r) => r.id === 'tk1' && r.pinned));
    assert.ok(capped.taste.likes.some((r) => r.rule === '新规则'));
    assert.equal(capped.taste.likes.some((r) => r.rule === '旧规则2'), false);

    const styled = applyTastePatches(emptyTaste(), { stylePref: Array.from({ length: 8 }, (_, i) => ({ rule: `文风${i}` })) });
    assert.equal(styled.taste.stylePref.length, 6);
});

test('taste scope isolation and promoteToGlobal move one rule only', () => {
    const card = normalizeTaste({ likes: [{ id: 'tk1', rule: '偏爱拉扯' }], dislikes: [{ rule: '别冷战' }] });
    const global = normalizeTaste({ likes: [{ rule: '全局规则' }] });
    const res = promoteToGlobal({ cardTaste: card, globalTaste: global, category: 'likes', id: 'tk1' });
    assert.equal(res.ok, true);
    assert.equal(res.cardTaste.likes.length, 0);
    assert.ok(res.globalTaste.likes.some((r) => r.rule === '偏爱拉扯'));
    assert.equal(res.cardTaste.dislikes.length, 1);
    assert.equal(res.globalTaste.likes.some((r) => r.rule === '全局规则'), true);
    const otherCard = normalizeTaste({ likes: [{ rule: '另一张卡的规则' }] });
    assert.equal(otherCard.likes.some((r) => r.rule === '偏爱拉扯'), false);

    const fullGlobal = normalizeTaste({ likes: Array.from({ length: 10 }, (_, i) => ({ rule: `满${i}` })) });
    const blocked = promoteToGlobal({ cardTaste: normalizeTaste({ likes: [{ rule: '挤不进去' }] }), globalTaste: fullGlobal, category: 'likes', id: 'tk1' });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason, 'global-full');
});

test('taste JSON export/import round-trips and rejects malformed data safely', () => {
    const cardTaste = normalizeTaste({ likes: [{ id: 'tk1', rule: '偏爱拉扯', origin: 'inferred', isNew: true }], stylePref: [{ id: 'ts1', rule: '对话留白', pinned: true }] });
    const globalTaste = normalizeTaste({ dislikes: [{ id: 'td1', rule: '别强行误会' }] });
    const cardProfile = normalizePlayProfile({ agency: '偏爱主动设局', evidenceCount: 2, evidence: { agency: '第2、4轮' } });
    const globalProfile = normalizePlayProfile({ conflictPref: '偏爱信息差博弈', evidenceCount: 3 });
    const dismissedGuesses = normalizeDismissedGuesses(['agency|被动挨打']);
    const exported = exportTasteBundle({ cardTaste, globalTaste, cardProfile, globalProfile, dismissedGuesses });
    const imported = importTasteBundle(exported);
    assert.equal(imported.ok, true);
    assert.deepEqual(imported.cardTaste, cardTaste);
    assert.deepEqual(imported.globalTaste, globalTaste);
    assert.deepEqual(imported.cardProfile, cardProfile);
    assert.deepEqual(imported.globalProfile, globalProfile);
    assert.deepEqual(imported.dismissedGuesses, dismissedGuesses);

    assert.equal(importTasteBundle('{bad json').ok, false);
    assert.equal(importTasteBundle(JSON.stringify({ format: 'wrong', version: 1, globalTaste: emptyTaste(), cardTaste: emptyTaste() })).ok, false);
    assert.equal(importTasteBundle(JSON.stringify({ format: 'auto-director-taste', version: 1, globalTaste: emptyTaste(), cardTaste: { likes: [], dislikes: [], stylePref: [] } })).ok, true);
    const tooMany = { likes: Array.from({ length: 11 }, (_, i) => ({ rule: `规则${i}` })), dislikes: [], stylePref: [] };
    assert.equal(importTasteBundle(JSON.stringify({ format: 'auto-director-taste', version: 1, globalTaste: tooMany, cardTaste: emptyTaste() })).ok, false);
    const tooLong = { likes: [{ rule: '一二三四五六七八九十一二三四五六七八九十一二三四五六七八九' }], dislikes: [], stylePref: [] };
    assert.equal(importTasteBundle(JSON.stringify({ format: 'auto-director-taste', version: 1, globalTaste: tooLong, cardTaste: emptyTaste() })).ok, false);
    assert.equal(importTasteBundle(JSON.stringify({ format: 'auto-director-taste', version: 1, globalTaste: emptyTaste(), cardTaste: emptyTaste(), globalProfile: 'bad' })).ok, false);
});

/* ------------------------------------------------------------------ */
/* Dislikes / stylePref isolation                                      */
/* ------------------------------------------------------------------ */

test('dislikes stay director-only while safe positive stylePref can enter actor slot; negative stylePref is rejected', () => {
    const hot = makeHot();
    const settings = quietSettings();
    const dislikes = ['别用失忆拖戏'];
    const stylePrefs = ['不要用比喻', '对话偏口语短句'];
    const prompt = buildActorPrompt({
        cue: '她把杯子推远，命人把门带上', hot, settings, actorName: '林晚', futureQueue: [],
        dislikes, stylePrefs,
    });
    assert.match(prompt, /对话偏口语短句/);
    assert.doesNotMatch(prompt, /失忆拖戏/);
    assert.doesNotMatch(prompt, /不要用比喻/);
    assert.equal(isActorPromptClean(prompt, { hot, settings, dislikes }), true);
    assert.deepEqual(positiveStyleRules({ stylePref: [{ rule: '不要用比喻' }, { rule: '对话偏口语短句' }] }, {}, 2), ['对话偏口语短句']);

    const raw = [
        { label: '挑破', text: '别用失忆拖戏，直接问清楚', tone: 'bold' },
        { label: '看手', text: '她盯着他手上的旧伤', tone: 'probe' },
    ];
    const choices = sanitizeChoices(raw, { hot, settings, extraHidden: dislikes, ensureMinimum: true, rng: () => 0.3 });
    assert.equal(choices.some((c) => c.text.includes('失忆拖戏')), false);
});

test('combined director prompt may read dislikes/profile, but a standalone actor prompt never sees playProfile or behaviorDigest', () => {
    const hot = makeHot();
    const settings = quietSettings();
    const cardTaste = normalizeTaste({ dislikes: [{ rule: '别用失忆拖戏' }] });
    const globalTaste = emptyTaste();
    const combined = buildCombinedMessages({
        hot, cold: baseCold(), settings, inputs: selectCombinedInputs({ hot, cold: baseCold(), settings }),
        taste: { cardTaste, globalTaste, likes: [], dislikes: ['别用失忆拖戏'], stylePref: [] },
    });
    assert.match(combined.prompt, /别用失忆拖戏/);

    const profileText = '画像专用串：主动设局博弈';
    const behaviorText = '行为专用串：补写挑破谎言';
    const actor = buildActorPrompt({ cue: '她把杯子推远', hot, settings, actorName: '林晚', futureQueue: [] });
    assert.doesNotMatch(actor, /画像专用串/);
    assert.doesNotMatch(actor, /行为专用串/);
    const choices = sanitizeChoices([
        { label: '主动', text: profileText, tone: 'bold' },
        { label: '挑破', text: behaviorText, tone: 'probe' },
    ], { hot, settings, extraHidden: [profileText, behaviorText], ensureMinimum: true, rng: () => 0.4 });
    assert.equal(choices.some((c) => c.text.includes('画像专用串') || c.text.includes('行为专用串')), false);
});

/* ------------------------------------------------------------------ */
/* Behavior digest / profile / customFit                               */
/* ------------------------------------------------------------------ */

test('behaviorDigest ignores pure continue, extracts choice deltas precisely, and rolls back/swipe safely', () => {
    assert.equal(isSubstantivePlayerInput('继续'), false);
    assert.equal(isSubstantivePlayerInput('继续。'), false);
    assert.equal(isSubstantivePlayerInput(''), false);
    assert.equal(isSubstantivePlayerInput('我吻她'), true);
    assert.equal(extractUserDelta('推门进去', '推门进去 然后把灯关了'), '然后把灯关了');
    assert.equal(extractUserDelta('推门进去', '推门进去'), '');
    assert.equal(summarizeCustomInput('我主动设局').length <= 26, true);

    const r1 = makeBehaviorRecord({ turn: 2, choiceTone: 'probe', userDelta: '补一句套话', outcome: '挑破谎言', sig: textSig('reply-2') });
    const r2 = makeBehaviorRecord({ turn: 3, choiceTone: 'custom', userDelta: '主动设局', outcome: '抢占先机', sig: textSig('reply-3') });
    let digest = appendBehaviorDigest([], r1).digest;
    digest = appendBehaviorDigest(digest, r2).digest;
    assert.equal(digest.length, 2);
    const rolled = rollbackBehaviorDigest({ digest, turnsSinceProfile: 2, fromTurn: 3 });
    assert.equal(rolled.digest.length, 1);
    assert.equal(rolled.removed, 1);
    assert.equal(rolled.turnsSinceProfile, 1);

    const sigOld = textSig('old reply');
    const sigNew = textSig('new reply');
    const withSwipe = appendBehaviorDigest([], makeBehaviorRecord({ turn: 5, choiceTone: 'bold', userDelta: '主动', outcome: '推进', sig: sigOld })).digest;
    const messages = [];
    messages[5] = { is_user: false, mes: 'new reply' };
    const reconciled = reconcileBehaviorDigest({ digest: withSwipe, turnsSinceProfile: 1, messages });
    assert.equal(reconciled.digest.length, 0);
    assert.equal(reconciled.turnsSinceProfile, 0);
    assert.equal(sigOld === sigNew, false);
    assert.equal(appendFeedback([], { kind: 'swipe', note: 'x' }).added, false);
});

test('playProfile requires two evidence turns, respects dismissedGuesses, and commitProfileReview preserves state on failure', () => {
    const d1 = makeBehaviorRecord({ turn: 1, choiceTone: 'bold', userDelta: '主动设局', outcome: '抢占先机' });
    const d2 = makeBehaviorRecord({ turn: 2, choiceTone: 'probe', userDelta: '当场挑破', outcome: '逼出真相' });
    const digest = normalizeBehaviorDigest([d1, d2]);
    const update = {
        agency: { text: '偏爱主动抢占先机', evidenceTurns: [1], evidenceNote: '第1轮' },
        conflictPref: { text: '喜欢信息差博弈与当场交锋', evidenceTurns: [1, 2], evidenceNote: '第1、2轮' },
    };
    const low = applyProfileUpdate({ profile: emptyPlayProfile(), update, digest, dismissedGuesses: [] });
    assert.equal(low.profile.agency, '');
    assert.ok(low.rejected.some((r) => r.field === 'agency' && r.reason === 'insufficient-evidence'));
    const good = applyProfileUpdate({ profile: emptyPlayProfile(), update: { ...update, agency: { text: '偏爱主动抢占先机', evidenceTurns: [1, 2] } }, digest, dismissedGuesses: [] });
    assert.equal(good.profile.agency, '偏爱主动抢占先机');
    assert.equal(good.evidenceCount, 2);

    const dismissed = dismissProfileGuess(good.profile, [], 'agency');
    assert.equal(dismissed.profile.agency, '');
    assert.equal(isDismissedGuess(dismissed.dismissedGuesses, 'agency', '偏爱主动抢占先机'), true);
    const suppressed = applyProfileUpdate({
        profile: dismissed.profile, digest, dismissedGuesses: dismissed.dismissedGuesses,
        update: { agency: { text: '偏爱主动抢占先机', evidenceTurns: [1, 2] } },
    });
    assert.equal(suppressed.profile.agency, '');
    assert.ok(suppressed.rejected.some((r) => r.reason === 'dismissed'));

    const failed = commitProfileReview({
        cardProfile: good.profile, behaviorDigest: digest, turnsSinceProfile: 2, dismissedGuesses: [], review: null, feedbackQueue: [],
    });
    assert.equal(failed.ok, false);
    assert.equal(failed.behaviorDigest.length, 2);
    assert.equal(failed.turnsSinceProfile, 2);
    const candidate = makeInferredCandidateFeedback({ category: 'likes', rule: '偏爱信息差博弈', evidenceNote: '第1、2轮', evidenceTurns: [1, 2] });
    assert.equal(candidate.origin, 'inferred');
    const done = commitProfileReview({
        cardProfile: emptyPlayProfile(), behaviorDigest: digest, turnsSinceProfile: 2, dismissedGuesses: [], feedbackQueue: [],
        review: { profileUpdate: { conflictPref: { text: '喜欢信息差博弈与当场交锋', evidenceTurns: [1, 2], evidenceNote: '第1、2轮' } }, tasteCandidates: [{ category: 'likes', rule: '偏爱信息差博弈', evidenceTurns: [1, 2], evidenceNote: '第1、2轮' }] },
    });
    assert.equal(done.ok, true);
    assert.equal(done.turnsSinceProfile, 0);
    assert.equal(done.behaviorDigest.length, 0);
    assert.equal(done.feedbackQueue.length, 1);
    assert.equal(done.feedbackQueue[0].origin, 'inferred');
});

test('globalProfile customFit mapping stays abstract, respects current card intent, and locked customFit resists auto overwrite', () => {
    const globalProfile = normalizePlayProfile({ agency: '偏爱主动抢占先机', conflictPref: '偏爱信息差博弈', romancePref: '吃克制反差' });
    const fit = buildLocalCustomFit({
        authorIntent: { premise: '旧钟楼的秘密', tone: '微悬疑甜虐' }, cardProfile: emptyPlayProfile(), globalProfile,
    });
    const total = ['coreTwist', 'pacingStyle', 'castAngle', 'surpriseSlot'].reduce((n, f) => n + Array.from(fit[f]).length, 0);
    assert.ok(total <= 180);
    assert.ok(fit.surpriseSlot.length > 0);
    assert.match(fit.coreTwist, /旧钟楼/);
    assert.doesNotMatch(JSON.stringify(fit), /顾沉|旧卡黑帮|上一张卡/);
    assert.ok(Array.from(fit.pacingStyle).length > 0);

    const locked = normalizeCustomFit({ ...fit, locked: true });
    const blocked = mergeCustomFit(locked, { coreTwist: '改成黑帮火拼', pacingStyle: '全面加速' });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason, 'locked');
    assert.equal(blocked.customFit.coreTwist, locked.coreTwist);
    const unlocked = mergeCustomFit({ ...locked, locked: false }, { coreTwist: '把信息差落到钟楼规则上' });
    assert.equal(unlocked.ok, true);
    assert.equal(unlocked.customFit.coreTwist, '把信息差落到钟楼规则上');

    const promoted = promoteProfileToGlobal({ cardProfile: globalProfile, globalProfile: emptyPlayProfile() });
    assert.equal(promoted.ok, true);
    assert.equal(promoted.globalProfile.agency, '偏爱主动抢占先机');
    assert.equal(normalizePlayProfile({}).agency, '');
});

test('customFit and profile prompts include evidence gates and taste/distill prompts stay strict JSON', () => {
    const review = buildProfileReviewMessages({
        behaviorDigest: [], cardProfile: emptyPlayProfile(), globalProfile: emptyPlayProfile(), dismissedGuesses: [],
        authorIntent: { premise: '旧钟楼的秘密' }, customFit: emptyCustomFit(),
    });
    assert.match(review.systemPrompt, /evidenceTurns/);
    assert.match(review.systemPrompt, /严格 JSON/);
    assert.match(review.prompt, /旧钟楼的秘密/);
    const distill = buildTasteDistillMessages({ cardTaste: emptyTaste(), globalTaste: emptyTaste(), feedbackQueue: [] });
    assert.match(distill.systemPrompt, /严格 JSON/);
    assert.match(distill.systemPrompt, /pinned:true/);
    assert.match(distill.systemPrompt, /origin/);
});


/* ------------------------------------------------------------------ */
/* v8 subway roadmap and perspective-aware preference learning         */
/* ------------------------------------------------------------------ */

test('v8 settings default to zero-config: no quick bar, silent dice, auto learning and roadmap extension', () => {
    const s = normalizeSettings({});
    assert.equal(s.enabled, true);
    assert.equal(s.showChoicesBar, false);
    assert.equal(s.showQuickReplies, false);
    assert.equal(s.diceNotify, 'silent');
    assert.equal(s.autoLearnTaste, true);
    assert.equal(s.autoExtendRoadmap, true);
    assert.equal(s.api.useSecondary, true);
    assert.equal(s.storyTone, 'auto');
    assert.equal(s.romancePace, 'auto');
    assert.equal(s.api.maxTokens, 900);
    const mapped = normalizeSettings({ storyTone: 'daily', romancePace: 'direct', showQuickReplies: true });
    assert.equal(mapped.storyMode, 'daily');
    assert.equal(mapped.intimacyMode, 'direct');
    assert.equal(mapped.showChoicesBar, true);
});

test('v8 roadmap is extraction-only: no route before reading, tree branches per character and caps hold', () => {
    const hot = makeHot({ castFocus: 'ensemble' });
    assert.equal(hot.v, 8);
    assert.equal(hot.roadmap.lines.length, 0, 'unextracted chat must not invent routes/lines');
    assert.equal(hot.roadmap.nodes.length, 0);

    const raw = {
        lines: [
            { id: 'main', type: 'main', label: '主线' },
            { id: 'char:A', type: 'char', label: 'A' },
            { id: 'char:B', type: 'char', label: 'B' },
            { id: 'char:C', type: 'char', label: 'C' },
            { id: 'char:D', type: 'char', label: 'D' },
        ],
        nodes: [
            ...Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, order: i + 1, title: `已发生${i}`, spoiler: '事实', status: 'past', lineIds: ['main', 'char:A'], parentId: i === 0 ? '' : `p${i - 1}` })),
            { id: 'cur', order: 9, title: '此刻', spoiler: '进行中', status: 'current', lineIds: ['main'], parentId: 'p7' },
            ...Array.from({ length: 6 }, (_, i) => ({ id: `f${i}`, order: 10 + i, title: `未来${i}`, spoiler: '未发生', status: 'forecast', lineIds: ['main', 'char:B'], parentId: i === 0 ? 'cur' : `f${i - 1}` })),
        ],
    };
    const rm = normalizeRoadmap(raw);
    assert.ok(rm.lines.length <= ROADMAP_LIMITS.lines);
    assert.equal(rm.nodes.filter((n) => n.status === 'past').length, 8, 'normalization keeps overflow so the controller can archive first');
    assert.ok(rm.nodes.filter((n) => n.status === 'forecast').length <= ROADMAP_LIMITS.forecast);
    assert.ok(rm.nodes.some((n) => (n.fromNodeIds || []).length), 'extracted nodes keep DAG source links');
    assert.ok(rm.nodes.some((n) => n.lineIds.length >= 2), 'multi-line stations remain possible');

    const ensured = ensureCharacterRoutes(rm, ['A', 'B', 'C', 'D']);
    for (const name of ['A', 'B', 'C', 'D']) {
        const lineId = `char:${name}`;
        assert.ok(ensured.lines.some((l) => l.id === lineId), `${name} has a line`);
        assert.ok(ensured.nodes.some((n) => (n.lineIds || []).includes(lineId)), `${name} has at least one station`);
    }
    assert.ok(ensured.nodes.some((n) => n.origin === 'placeholder'), 'fallback character stations are explicitly marked placeholder');
    assert.ok(ensured.nodes.some((n) => !(n.fromNodeIds || []).length), 'DAG has a root');

    const split = archiveRoadmapPast(raw);
    assert.equal(split.archived.length, 2);
    assert.equal(split.roadmap.nodes.filter((n) => n.status === 'past').length, 6);
    assert.equal(roadmapForecastCount(rm) >= 2, true);
    assert.equal(shouldExtendRoadmap(rm), false);
    assert.equal(shouldExtendRoadmap(rm, { driftDetected: true }), true);
});

test('v8 roadmap reroll protects past/current/locked, avoids same branch seed, marks only linked downstream forecast stale and supports undo', () => {
    const base = normalizeRoadmap({
        lines: [{ id: 'main', type: 'main', label: '主线' }, { id: 'char:A', type: 'char', label: 'A' }],
        nodes: [
            { id: 'past', order: 1, title: '旧事', spoiler: '已发生', status: 'past', lineIds: ['main'], locked: true },
            { id: 'cur', order: 2, title: '现在', spoiler: '进行中', status: 'current', lineIds: ['main'] },
            { id: 'f1', order: 3, title: '未来一', spoiler: '旧未来一', status: 'forecast', lineIds: ['main'], branchSeed: 'same' },
            { id: 'f2', order: 4, title: '未来二', spoiler: '旧未来二', status: 'forecast', lineIds: ['main', 'char:A'] },
            { id: 'fl', order: 5, title: '锁定的未来', spoiler: '不动', status: 'forecast', lineIds: ['main'], locked: true },
        ],
    });
    assert.equal(rerollRoadmapNode({ roadmap: base, nodeId: 'past', seed: { key: 'x', title: '新', hint: 'h' } }).ok, false);
    assert.equal(rerollRoadmapNode({ roadmap: base, nodeId: 'cur', seed: { key: 'x', title: '新', hint: 'h' } }).ok, false);
    assert.equal(rerollRoadmapNode({ roadmap: base, nodeId: 'fl', seed: { key: 'x', title: '新', hint: 'h' } }).ok, false);
    assert.equal(rerollRoadmapNode({ roadmap: base, nodeId: 'f1', seed: { key: 'same', title: '重复', hint: 'h' } }).reason, 'same-seed');
    const rerolled = rerollRoadmapNode({ roadmap: base, nodeId: 'f1', seed: { key: 'new', title: '新的转折', hint: '新的代价' }, now: 100 });
    assert.equal(rerolled.ok, true);
    assert.equal(rerolled.rejected.title, '未来一');
    assert.equal(rerolled.roadmap.nodes.find((n) => n.id === 'past').title, '旧事');
    assert.equal(rerolled.roadmap.nodes.find((n) => n.id === 'cur').title, '现在');
    const rerolledNode = rerolled.roadmap.nodes.find((n) => n.title === '新的转折');
    assert.ok(rerolledNode);
    assert.notEqual(rerolledNode.id, 'f1');
    assert.equal(rerolledNode.branchSeed, 'new');
    assert.equal(rerolled.roadmap.nodes.find((n) => n.id === 'f2').stale, false, 'unrelated later forecast must not be marked stale');
    assert.equal(rerolled.roadmap.nodes.find((n) => n.id === 'fl').title, '锁定的未来');

    const whole = rerollRoadmapFuture({ roadmap: base, seeds: [{ key: 'a', title: '整段甲', hint: '甲' }, { key: 'b', title: '整段乙', hint: '乙' }], now: 200 });
    assert.equal(whole.ok, true);
    assert.equal(whole.roadmap.nodes.find((n) => n.id === 'past').title, '旧事');
    assert.equal(whole.roadmap.nodes.find((n) => n.id === 'cur').title, '现在');
    assert.equal(whole.roadmap.nodes.find((n) => n.id === 'f1'), undefined);
    assert.equal(whole.roadmap.nodes.find((n) => n.id === 'f2'), undefined);
    assert.ok(whole.roadmap.nodes.some((n) => n.title === '整段甲'));
    assert.ok(whole.roadmap.nodes.some((n) => n.title === '整段乙'));
    assert.equal(whole.roadmap.nodes.find((n) => n.id === 'fl').title, '锁定的未来');
    assert.equal(whole.rejected.length, 2);

    const undo = makeRoadmapUndo(base, 1);
    const restored = undoRoadmap({ roadmap: rerolled.roadmap, undo });
    assert.equal(restored.ok, true);
    assert.deepEqual(restored.roadmap, base);
});

test('v8 preferences enforce two-turn evidence, keep active/victim perspectives separate, dismissed and pinned protection', () => {
    const digest = normalizeBehaviorDigest([
        makeBehaviorRecord({ turn: 1, choiceTone: 'bold', userDelta: '主动设局', outcome: '占先机' }),
        makeBehaviorRecord({ turn: 2, choiceTone: 'probe', userDelta: '试探底线', outcome: '挑破' }),
    ]);
    const low = applyPreferenceUpdates(emptyTaste(), { tropes: [{ tag: '主动截胡/给别人戴绿帽', perspective: 'protagonist_active', polarity: 'prefer', evidenceTurns: [1] }] }, { digest });
    assert.equal(low.taste.tropes.length, 0);
    assert.equal(low.rejected[0].reason, 'insufficient-evidence');

    const learned = applyPreferenceUpdates(emptyTaste(), {
        tropes: [
            { tag: '主动截胡/给别人戴绿帽', perspective: 'protagonist_active', polarity: 'prefer', note: '主动越界', evidenceTurns: [1, 2], evidence: '第1、2轮' },
            { tag: '主动截胡/给别人戴绿帽', perspective: 'protagonist_passive', polarity: 'avoid', note: '不要苦主', evidenceTurns: [1, 2], evidence: '第1、2轮' },
        ],
        kinks: [{ tag: '嘴硬反差', perspective: 'neutral', polarity: 'prefer', evidenceTurns: [1, 2] }],
        style: [{ tag: '口语短句', perspective: 'neutral', polarity: 'prefer', evidenceTurns: [1, 2] }],
        exclusions: [{ tag: '主角被绿', perspective: 'protagonist_passive', polarity: 'avoid', evidenceTurns: [1, 2] }],
    }, { digest });
    assert.equal(learned.taste.tropes.length, 2);
    assert.equal(learned.taste.tropes.some((r) => r.perspective === 'protagonist_active' && r.polarity === 'prefer'), true);
    assert.equal(learned.taste.tropes.some((r) => r.perspective === 'protagonist_passive' && r.polarity === 'avoid'), true);
    assert.equal(learned.taste.kinks.length, 1);
    assert.equal(learned.taste.style.length, 1);
    assert.equal(learned.taste.exclusions.length, 1);

    const active = learned.taste.tropes.find((r) => r.perspective === 'protagonist_active');
    const dismissed = dismissPreference(learned.taste, 'tropes', active.id, []);
    assert.equal(dismissed.ok, true);
    assert.equal(dismissed.taste.tropes.some((r) => r.id === active.id), false);
    const again = applyPreferenceUpdates(dismissed.taste, { tropes: [{ tag: '主动截胡/给别人戴绿帽', perspective: 'protagonist_active', polarity: 'prefer', evidenceTurns: [1, 2] }] }, { digest, dismissedGuesses: dismissed.dismissedGuesses });
    assert.equal(again.accepted.length, 0);
    assert.ok(again.rejected.some((r) => r.reason === 'dismissed'));

    const victim = dismissed.taste.tropes.find((r) => r.perspective === 'protagonist_passive');
    const pinned = togglePreferencePinned(dismissed.taste, 'tropes', victim.id, true);
    assert.equal(pinned.ok, true);
    const attempted = applyPreferenceUpdates(pinned.taste, { tropes: [{ tag: '主动截胡/给别人戴绿帽', perspective: 'protagonist_passive', polarity: 'avoid', note: '覆盖', evidenceTurns: [1, 2] }] }, { digest });
    assert.ok(attempted.rejected.some((r) => r.reason === 'pinned'));
    assert.equal(attempted.taste.tropes.find((r) => r.perspective === 'protagonist_passive').note, '不要苦主');

    const added = manualAddPreference(emptyTaste(), 'kinks', { tag: '丝袜高跟', perspective: 'neutral' });
    assert.equal(added.ok, true);
    assert.equal(added.taste.kinks[0].status, 'confirmed');
    const confirmed = confirmPreference(added.taste, 'kinks', added.id);
    assert.equal(confirmed.taste.kinks[0].status, 'confirmed');
    assert.equal(deletePreference(confirmed.taste, 'kinks', added.id).taste.kinks.length, 0);
    assert.deepEqual(preferenceExclusionTerms(learned.taste).includes('主角被绿'), true);
    assert.ok(preferenceStyleRules(learned.taste).includes('口语短句'));
    assert.deepEqual(PREFERENCE_CATEGORIES, ['tropes', 'kinks', 'style', 'exclusions']);
    assert.ok(PREFERENCE_LABELS.exclusions && PERSPECTIVE_LABELS.protagonist_active);
});

test('v8 preference caps keep pinned items and promoteToGlobal keeps perspective identity', () => {
    const tropes = Array.from({ length: PREFERENCE_LIMITS.tropes - 1 }, (_, i) => ({ tag: `题材${i}`, perspective: 'neutral', polarity: 'prefer', status: 'inferred' }));
    const base = normalizeTaste({ tropes: [{ tag: '锁定题材', perspective: 'neutral', polarity: 'prefer', pinned: true }, ...tropes] });
    const res = applyPreferenceUpdates(base, { tropes: [{ tag: '新题材', perspective: 'neutral', polarity: 'prefer', evidenceTurns: [1, 2] }] }, { digest: [makeBehaviorRecord({ turn: 1, choiceTone: 'custom', userDelta: 'x', outcome: 'y' }), makeBehaviorRecord({ turn: 2, choiceTone: 'custom', userDelta: 'x', outcome: 'y' })] });
    assert.equal(res.taste.tropes.length, PREFERENCE_LIMITS.tropes);
    assert.ok(res.taste.tropes.some((r) => r.tag === '锁定题材' && r.pinned));
    const card = normalizeTaste({ tropes: [{ id: 'tr1', tag: '主动截胡', perspective: 'protagonist_active', polarity: 'prefer' }] });
    const promoted = promotePreferenceToGlobal({ cardTaste: card, globalTaste: emptyTaste(), category: 'tropes', id: 'tr1' });
    assert.equal(promoted.ok, true);
    assert.equal(promoted.cardTaste.tropes.length, 0);
    assert.equal(promoted.globalTaste.tropes[0].perspective, 'protagonist_active');
});

test('v8 review prompt asks for preferenceUpdates and tropeBlend, and exclusions never enter actor prompt', () => {
    const review = buildProfileReviewMessages({
        behaviorDigest: [], cardProfile: emptyPlayProfile(), globalProfile: emptyPlayProfile(), dismissedGuesses: [],
        authorIntent: { premise: '旧钟楼的秘密' }, customFit: emptyCustomFit(),
        cardTaste: normalizeTaste({ exclusions: [{ tag: '主角被绿', perspective: 'protagonist_passive', polarity: 'avoid' }], style: [{ tag: '口语短句' }] }),
    });
    assert.match(review.systemPrompt, /preferenceUpdates/);
    assert.match(review.systemPrompt, /protagonist_active/);
    assert.match(review.systemPrompt, /tropeBlend/);
    const exclusions = preferenceExclusionTerms(normalizeTaste({ exclusions: [{ tag: '主角被绿', perspective: 'protagonist_passive', polarity: 'avoid' }], style: [{ tag: '口语短句' }] }));
    const hot = makeHot();
    const settings = quietSettings();
    const prompt = buildActorPrompt({ cue: '她把杯子推远', hot, settings, actorName: '林晚', dislikes: exclusions, stylePrefs: ['口语短句'] });
    assert.doesNotMatch(prompt, /主角被绿/);
    assert.match(prompt, /口语短句/);
    assert.equal(isActorPromptClean(prompt, { hot, settings, dislikes: exclusions }), true);
});

test('v8 preference review commit applies evidence-gated tropes and consumes the evidence window', () => {
    const digest = normalizeBehaviorDigest([
        makeBehaviorRecord({ turn: 1, choiceTone: 'bold', userDelta: '主动设局', outcome: '占先机' }),
        makeBehaviorRecord({ turn: 2, choiceTone: 'probe', userDelta: '主动试探', outcome: '挑破' }),
    ]);
    const done = commitProfileReview({
        cardProfile: emptyPlayProfile(), behaviorDigest: digest, turnsSinceProfile: 2, dismissedGuesses: [], feedbackQueue: [], cardTaste: emptyTaste(),
        review: {
            profileUpdate: {},
            preferenceUpdates: {
                tropes: [{ tag: '主动截胡/给别人戴绿帽', perspective: 'protagonist_active', polarity: 'prefer', note: '主动越界', evidenceTurns: [1, 2], evidence: '第1、2轮' }],
                kinks: [], style: [], exclusions: [],
            },
        },
    });
    assert.equal(done.ok, true);
    assert.equal(done.taste.tropes.length, 1);
    assert.equal(done.taste.tropes[0].perspective, 'protagonist_active');
    assert.equal(done.taste.tropes[0].status, 'inferred');
    assert.equal(done.behaviorDigest.length, 0);
    assert.equal(done.turnsSinceProfile, 0);
    assert.equal(done.acceptedPreferences.length, 1);
});

test('v8 spine extraction consumes worldbook/chat history and only then yields a per-character roadmap tree', () => {
    const deepRead = { chunks: [{ text: '世界观：旧钟楼会在午夜停摆。角色A是钟楼守门人。' }], characterDigest: '', characterFields: {}, sourceHash: 'h' };
    const prompt = buildSpineMessages({
        deepRead, chatHistory: '第1轮：玩家主动试探守门人。第2轮：守门人承认钥匙被调换。', focus: 'ensemble',
        coreCastCount: 1, settings: quietSettings(), profileContext: null,
    });
    assert.match(prompt.prompt, /旧钟楼会在午夜停摆/);
    assert.match(prompt.prompt, /已有游玩记录/);
    assert.match(prompt.prompt, /玩家主动试探守门人/);
    assert.match(prompt.prompt, /每个核心角色/);

    const raw = {
        storyBible: { authorIntent: { premise: '旧钟楼的秘密', tone: '微悬疑' }, summary: '守门人与旧钟楼', voices: { 守门人: { speech: '短句', coreDrive: '守住钥匙', taboo: '不认输', contrast: '嘴硬手软' } } },
        arc: { l0: '公开旧钟楼的秘密', endgame: '午夜钟声前交出钥匙', act: 1, secrets: ['钥匙被调换'], l1: [{ id: 'a1', act: 1, goal: '试探守门人', done: false }], l2: [{ id: 'n1', text: '靠近钟楼', done: false }], customFit: { tropeBlend: '把旧钟楼规则落到钥匙上', pacingStyle: '压缩过渡', castAngle: '放大守门人反差', surpriseSlot: '保留变数', locked: false } },
        cast: { 守门人: { rel: 'guarded', aff: 20, guard: 85, gate: '拿到备用钥匙', voice: { speech: '短句', coreDrive: '守住钥匙', taboo: '不认输', contrast: '嘴硬手软' }, flaw: '不信外人', truth: '钥匙并非他调换' } },
        roadmap: {
            lines: [{ id: 'main', type: 'main', label: '主线' }, { id: 'char:守门人', type: 'char', label: '守门人', color: '#7aa8e8' }],
            nodes: [
                { id: 'root', order: 1, title: '钟楼门前', spoiler: '玩家第一次接近钟楼', status: 'past', lineIds: ['main'], parentId: '' },
                { id: 'cur', order: 2, title: '钥匙被调换', spoiler: '守门人正在隐瞒什么', status: 'current', lineIds: ['main', 'char:守门人'], parentId: 'root' },
                { id: 'f1', order: 3, title: '午夜前的试探', spoiler: '守门人给出一个条件', status: 'forecast', lineIds: ['char:守门人'], parentId: 'cur' },
                { id: 'f2', order: 4, title: '钟声后的代价', spoiler: '旧事被当众翻开', status: 'forecast', lineIds: ['main'], parentId: 'cur' },
            ],
        },
        firstEvents: [],
    };
    const parsed = parseSpineResponse(JSON.stringify(raw), { coreNames: ['守门人'], focus: 'ensemble', sourceHash: 'h' });
    assert.ok(parsed);
    assert.ok(parsed.hot.roadmap.nodes.length >= 2);
    const cur = parsed.hot.roadmap.nodes.find((n) => n.id === 'cur');
    assert.deepEqual(cur.fromNodeIds, ['root']);
    assert.equal(parsed.hot.roadmap.lines.some((l) => l.id === 'char:守门人'), true);
});

test('v8 extracted route tree keeps a branch station for every character even under snapshot budget', () => {
    const names = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛'];
    const castMap = Object.fromEntries(names.map((n) => [n, cast({})]));
    const lines = [{ id: 'main', type: 'main', label: '主线' }, ...names.map((n) => ({ id: `char:${n}`, type: 'char', label: n }))];
    const nodes = [
        { id: 'root', order: 1, title: '故事起点', spoiler: '开场', status: 'current', lineIds: ['main'], parentId: '', origin: 'extract' },
        ...names.map((n, i) => ({ id: `s${i + 2}`, order: i + 2, title: `${n}线`, spoiler: '角色路线', status: 'forecast', lineIds: ['main', `char:${n}`], parentId: 'root', origin: 'extract' })),
    ];
    let hot = normalizeHotState({
        arc: { authorIntent: { premise: '旧钟楼的秘密', tone: '微悬疑' }, l0: '主线', endgame: '终点', act: 1, l1: [{ id: 'a1', act: 1, goal: '旧事' }], l2: [] },
        cast: castMap, roadmap: { lines, nodes },
    });
    hot.roadmap = ensureCharacterRoutes(hot.roadmap, names);
    const fitted = fitSnapshot({ ...hot, arc: { ...hot.arc, authorIntent: { ...hot.arc.authorIntent, premise: '长'.repeat(70) }, l1: [{ id: 'a1', act: 1, goal: '长'.repeat(90) }] } });
    assert.ok(snapshotBytes(fitted) <= SNAPSHOT_BUDGET_BYTES);
    assert.equal(fitted.roadmap.nodes.filter((n) => !(n.fromNodeIds || []).length).length >= 1, true);
    for (const n of names) {
        assert.equal(fitted.roadmap.nodes.some((x) => (x.lineIds || []).includes(`char:${n}`)), true, `${n} branch must survive`);
    }
});

test('v8 tastePolicy compiles active-steal plus victim-exclusion, and drives templates/events/intimate code', () => {
    const card = normalizeTaste({
        tropes: [{ tag: '主动截胡', perspective: 'protagonist_active', polarity: 'prefer', status: 'confirmed' }],
        kinks: [{ tag: '主角被绿', perspective: 'protagonist_victim', polarity: 'avoid', status: 'confirmed' }],
        style: [{ tag: '口语短句', polarity: 'prefer' }],
    });
    const policy = compileTastePolicy(card, {});
    assert.equal(policy.activePerspective, 'protagonist_active');
    assert.equal(policy.allowActiveSteal, true);
    assert.equal(policy.forbiddenThirdParty, true);
    assert.equal(policy.victimPerspectiveExcluded, true);
    assert.ok(card.kinks[0].perspective === 'protagonist_passive', 'protagonist_victim is accepted as passive alias');
    const plain = getTemplateWeights({ likes: [], tastePolicy: null });
    const tilted = getTemplateWeights({ likes: [], tastePolicy: policy });
    assert.ok(tilted.twist_plant >= plain.twist_plant);
    assert.ok(tilted.twist_press >= plain.twist_press);
    assert.ok(tilted.tease >= plain.tease);

    const one = compileTastePolicy(normalizeTaste({
        tropes: [{ tag: '纯爱一对一', perspective: 'mutual', polarity: 'prefer' }],
        exclusions: [{ tag: '第三者', perspective: 'neutral', polarity: 'avoid' }],
    }), {});
    assert.equal(one.oneOnOne, true);
    assert.equal(one.forbiddenThirdParty, true);
    const deck = [
        { id: 'w1', cat: 'world', act: [1], hook: '一场外来者搅局', tags: [], used: false },
        { id: 'b1', cat: 'bond', act: [1], hook: '两人在旧客厅试探', tags: [], used: false },
    ];
    const picked = getEventCandidates(deck, { act: 1, limit: 1, rng: () => 0.1, tastePolicy: one });
    assert.equal(picked[0].cat, 'bond');
    const intimate = drawIntimateVariation({ rng: () => 0.2, tastePolicy: { ...policy, tropeTags: ['主导'], kinkTags: [] } });
    assert.ok(intimate.trigger && intimate.loc && intimate.dynamic);
});

test('v8 preference editing supports tag/note edits and rejects duplicates; actor cue guard covers offscreen/triggerHint', () => {
    const base = normalizeTaste({ tropes: [{ tag: '旧词条', perspective: 'neutral', polarity: 'prefer', note: '' }], kinks: [{ tag: '第二词条', perspective: 'neutral', polarity: 'prefer' }] });
    const edited = editPreference(base, 'tropes', base.tropes[0].id, { tag: '新词条', note: '玩家主动选择' });
    assert.equal(edited.ok, true);
    assert.equal(edited.taste.tropes[0].tag, '新词条');
    assert.equal(edited.taste.tropes[0].note, '玩家主动选择');
    const dup = editPreference(normalizeTaste({ tropes: [{ tag: 'A' }, { tag: 'B' }] }), 'tropes', normalizeTaste({ tropes: [{ tag: 'A' }, { tag: 'B' }] }).tropes[1].id, { tag: 'A' });
    assert.equal(dup.ok, false);
    const hot = makeHot({ offscreen: '明天会爆炸', roadmap: { lines: [{ id: 'main', type: 'main', label: '主线' }], nodes: [{ id: 'n1', title: '未来', spoiler: '秘密', status: 'forecast', lineIds: ['main'], origin: 'extract', triggerHint: '钥匙在井里' }] } });
    const scrubbed = sanitizeActorCue('明天会爆炸，钥匙在井里。', { hot });
    assert.equal(scrubbed.includes('明天会爆炸'), false);
    assert.equal(scrubbed.includes('钥匙在井里'), false);
    const voiceLine = hot.cast['林晚'].voice.speech;
    const actorPrompt = buildActorPrompt({ hot, cue: voiceLine, actorName: '林晚' });
    assert.ok(actorPrompt.includes(voiceLine), 'voice remains an intentional actor anchor');
    assert.equal(sanitizeActorCue(voiceLine, { hot }).includes(voiceLine), true, 'normal voice anchor is not deleted');
    const voiceWithSecret = '短句直给，幕后黑手是公爵';
    const hotWithSecretVoice = makeHot({ castOverride: { 林晚: cast({ voice: { speech: voiceWithSecret, coreDrive: '护住底盘', taboo: '不认输', contrast: '嘴硬手软' } }) } });
    const scrubbedVoice = sanitizeActorCue(voiceWithSecret, { hot: hotWithSecretVoice });
    assert.equal(scrubbedVoice.includes('幕后黑手是公爵'), false);
    assert.equal(scrubbedVoice.includes('短句直给'), true);
});

test('v8 bagu scan yields to explicit style preference instead of overriding it', () => {
    const cliche = '她眼底一丝不易察觉的凝固，指节与喉结同时发紧，像被什么按住。';
    const bare = diagnoseBagu(cliche, { previousText: '' });
    assert.equal(bare.classes.includes(1), true);
    const styled = diagnoseBagu(cliche, { previousText: '', stylePrefs: ['细腻华丽的比喻与辞藻，保留氛围描写'] });
    assert.equal(styled.classes.includes(1), false);
});

test('roadmap forecast plan replaces unlocked forecast, preserves current/locked/past, and supports multi-source DAG links', () => {
    const raw = {
        lines: [{ id: 'main', type: 'main', label: '主线' }, { id: 'char:A', type: 'char', label: 'A' }],
        nodes: [
            { id: 'p', order: 1, title: '过去', spoiler: '事实', status: 'past', lineIds: ['main'], fromNodeIds: [] },
            { id: 'c', order: 2, title: '此刻', spoiler: '现在', status: 'current', lineIds: ['main'], fromNodeIds: ['p'] },
            { id: 'l', order: 3, title: '锁定未来', spoiler: '锁定', status: 'forecast', lineIds: ['main'], fromNodeIds: ['c'], locked: true },
            { id: 'f', order: 4, title: '旧未来', spoiler: '旧', status: 'forecast', lineIds: ['main'], fromNodeIds: ['c'] },
        ],
    };
    const plan = applyRoadmapForecastPlan({ roadmap: raw, nodes: [
        { id: 'a', order: 2.2, title: '新A', spoiler: 'A', lineIds: ['char:A'], fromNodeIds: ['c'] },
        { id: 'm', order: 2.3, title: '汇合', spoiler: '多亲', lineIds: ['main', 'char:A'], fromNodeIds: ['c', 'a'] },
    ], source: 'director' });
    assert.equal(plan.ok, true);
    assert.ok(plan.roadmap.nodes.some((n) => n.id === 'l' && n.locked));
    assert.ok(plan.roadmap.nodes.some((n) => n.id === 'p'));
    assert.ok(plan.roadmap.nodes.some((n) => n.id === 'c'));
    assert.equal(plan.roadmap.nodes.some((n) => n.id === 'f'), false);
    const merge = plan.roadmap.nodes.find((n) => n.id === 'm');
    assert.equal(merge.fromNodeIds.length, 2);
});

test('lightweight roadmap reroll prompt carries branchSeed/rejected drafts, and parser validates seeds', () => {
    const roadmap = normalizeRoadmap({ lines: [{ id: 'main', type: 'main', label: '主线' }], nodes: [{ id: 'c', order: 1, title: '此刻', spoiler: '', status: 'current', lineIds: ['main'], fromNodeIds: [] }, { id: 'f', order: 2, title: '未来', spoiler: '旧', status: 'forecast', lineIds: ['main'], fromNodeIds: ['c'], branchSeed: 'old' }] });
    const built = buildRoadmapRerollMessages({ roadmap, mode: 'node', targetId: 'f', rejectedDrafts: [{ title: '被否' }], recentText: '正文', taste: { cardTaste: normalizeTaste({ tropes: [{ tag: '主动截胡', perspective: 'protagonist_active', polarity: 'prefer' }] }) } });
    assert.match(built.prompt, /被否/);
    assert.match(built.prompt, /old/);
    assert.match(built.prompt, /主动截胡/);
    const one = parseRoadmapRerollResponse('{"branchSeed":"new","title":"新未来","spoiler":"新摘要"}', 'node');
    assert.equal(one.title, '新未来');
    const future = parseRoadmapRerollResponse('{"seeds":[{"title":"A","spoiler":"a"},{"title":"B","spoiler":"b"}]}', 'future');
    assert.equal(future.seeds.length, 2);
    assert.equal(parseRoadmapRerollResponse('{"title":"","spoiler":""}', 'node'), null);
});

test('swipe eviction: missing current-swipe snapshot skips the floor and never falls back to shared extra', () => {
    const snap = (label) => ({
        v: 8,
        arc: { authorIntent: { premise: '', tone: '' }, l0: label, endgame: '', act: 1, l1: [], l2: [], customFit: {} },
        cast: {}, roadmap: { lines: [], nodes: [] }, choices: [], optionalReplies: [],
    });
    const swipeMessage = {
        swipe_id: 0,
        extra: { autoDirector: snap('shared-from-another-swipe') },
        swipe_info: Array.from({ length: 7 }, (_, i) => ({ extra: i >= 3 ? { autoDirector: snap(`swipe-${i}`) } : {} })),
    };
    assert.equal(readMessageSnapshot(swipeMessage), null, 'evicted early swipe must not read shared extra');
    const current = {
        ...swipeMessage,
        swipe_info: swipeMessage.swipe_info.map((entry, i) => (i === 0 ? { extra: { autoDirector: snap('current-swipe') } } : entry)),
    };
    assert.equal(readMessageSnapshot(current).arc.l0, 'current-swipe');
    const legacy = { extra: { autoDirector: snap('legacy-no-swipe-info') } };
    assert.equal(readMessageSnapshot(legacy).arc.l0, 'legacy-no-swipe-info');
    const previous = { swipe_id: 0, swipe_info: [{ extra: { autoDirector: snap('previous-floor') } }] };
    const found = findLatestSnapshot([previous, swipeMessage]);
    assert.equal(found?.index, 0);
    assert.equal(found?.snapshot.arc.l0, 'previous-floor');
});

test('fitSnapshot 8KB preserves six lanes, cast, queue and recentEvents with crossLinks', () => {
    const names = ['甲', '乙', '丙', '丁', '戊', '己'];
    const cast = Object.fromEntries(names.map((n) => [n, {
        rel: 'tangle', aff: 50, guard: 70, gate: '关键选择时表态并承担后果', gateMet: false,
        voice: { speech: '短句，先观察再回应', coreDrive: '守住位置与秘密', taboo: '不公开示弱', contrast: '外硬内软' },
        flaw: '越在乎越刻薄', crack: 1, truth: '曾做过无法挽回的选择', actorMask: '冷静克制', vibe: '紧绷克制', memo: ['m1', 'm2'], aspects: ['a1'],
    }]));
    const lines = [{ id: 'main', type: 'main', label: '主线', color: '#e2a856' },
        ...names.map((n, i) => ({ id: `char:${n}`, type: 'char', label: n, color: ['#7aa8e8', '#e9a4c6', '#8fd3b0', '#e2c070', '#b9a4e8', '#e58f7a'][i] }))];
    let order = 1;
    const nodes = [];
    for (const n of names) nodes.push({
        id: `p${order}`, order: order++, title: `${n}的过去节点`, spoiler: `${n}已发生的关键事件摘要`, status: 'past',
        lineIds: ['main', `char:${n}`], origin: 'extract', fromNodeIds: order === 1 ? [] : [`p${order - 1}`], locked: false, stale: false, branchSeed: '旧种子', triggerHint: '旧触发',
    });
    nodes.push({
        id: 'cur', order: order++, title: '当前交汇节点', spoiler: '当前核心场景与选择', status: 'current',
        lineIds: ['main', ...names.map((n) => `char:${n}`)], origin: 'extract', fromNodeIds: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'], locked: false, stale: false, branchSeed: '当前', triggerHint: '当前触发',
    });
    for (let i = 0; i < 6; i++) nodes.push({
        id: `f${i}`, order: order++, title: `未来${i}节点`, spoiler: '未来可能发生的情节转折', status: 'forecast',
        lineIds: ['main', `char:${names[i % 6]}`], origin: 'director', fromNodeIds: i < 3 ? ['cur'] : [`f${i - 3}`], locked: false, stale: false, branchSeed: '未来', triggerHint: '未来触发',
    });
    const crossLinks = [
        { id: 'x1', fromId: 'p1', toId: 'f2', kind: 'cross', label: '跨线1' },
        { id: 'x2', fromId: 'p2', toId: 'f3', kind: 'cross', label: '跨线2' },
        { id: 'x3', fromId: 'p3', toId: 'f4', kind: 'cross', label: '跨线3' },
        { id: 'x4', fromId: 'p4', toId: 'f5', kind: 'cross', label: '跨线4' },
        { id: 'x5', fromId: 'cur', toId: 'f0', kind: 'cross', label: '跨线5' },
        { id: 'x6', fromId: 'cur', toId: 'f1', kind: 'cross', label: '跨线6' },
    ];
    const raw = {
        v: 8, castFocus: 'ensemble', cast,
        arc: {
            authorIntent: { premise: '测试用主线前提', tone: '悬疑慢热', hookSeeds: ['未解钩子1', '未解钩子2', '未解钩子3'], locked: false },
            l0: '当前故事起点', endgame: '终局目标', doom: 30, act: 2, secrets: ['幕后秘密1', '幕后秘密2', '幕后秘密3'],
            l1: [1, 2, 3, 4].map((i) => ({ id: `a${i}`, act: i, goal: '四幕目标', done: false, locked: false, stale: false })),
            l2: [1, 2, 3].map((i) => ({ id: `n${i}`, text: '当前幕节点', done: false, locked: false })),
            customFit: { tropeBlend: '题材融合', coreTwist: '核心转折', pacingStyle: '节奏适中', castAngle: '角色反差', surpriseSlot: '意外留白', locked: false },
        },
        roadmap: { lines, nodes, crossLinks },
        antiRepeat: {
            recentScenes: Array.from({ length: 5 }, (_, i) => ({ mode: 'daily', loc: `地点${i}`, activity: `活动${i}`, register: '克制' })),
            recentIntimate: Array.from({ length: 4 }, (_, i) => ({ trigger: `触发${i}`, loc: `地点${i}`, dynamic: '拉扯', pace: '中', emotionShift: '变化', afterglow: '余韵' })),
            recentEvents: names.map((char, i) => ({ id: `e${i}`, char, axis: 'flaw', turn: i })),
        },
        threads: [1, 2, 3].map((i) => ({ id: `t${i}`, act: 1, stage: 'plant', ttl: 3, note: '线程备注' })),
        queue: [1, 2, 3].map(() => ({ type: 'tease', cue: '摄影机动作与台词意图', stop: false })),
        choices: [1, 2, 3, 4].map((i) => ({ label: `选项${i}`, text: '玩家具体动作', tone: 'soft', check: { enabled: true, domain: 'social', target: '甲', label: '判定', dc: 55, stakes: '失败代价' } })),
        pendingCheck: { enabled: true, domain: 'social', target: '甲', label: '判定', dc: 55, stakes: '代价' },
        lastRoll: { id: 'r1', d100: 55, outcome: 'success', domain: 'social', label: '判定', target: '甲', dc: 55, at: 1 },
        offscreen: '幕后发生的事', wish: '愿望', optionalReplies: ['a', 'b'],
    };
    const before = normalizeHotState(raw);
    assert.ok(snapshotBytes(before) > 8192, 'fixture must be large enough to exercise the snapshot budget');
    assert.equal(before.roadmap.crossLinks.length, 6);
    const fitted = fitSnapshot(raw);
    assert.ok(snapshotBytes(fitted) <= SNAPSHOT_BUDGET_BYTES, `fitted snapshot is ${snapshotBytes(fitted)} bytes`);
    assert.equal(fitted.roadmap.lines.length, 7);
    assert.equal(fitted.roadmap.nodes.length, 13);
    assert.equal(fitted.roadmap.crossLinks.length, 6);
    assert.equal(Object.keys(fitted.cast).length, 6);
    assert.equal(fitted.queue.length, 3);
    assert.equal(fitted.antiRepeat.recentEvents.length, 6);
    assert.ok(fitted.antiRepeat.recentScenes.length >= 1);
    assert.ok(fitted.arc.l2.length >= 1);
});

test('character events: purity guards block outsiders/cross links, active-steal locks protagonist active, exclusions and recent cooldown filter, fallback binds real cast', () => {
    const policy = compileTastePolicy(normalizeTaste({
        tropes: [
            { tag: '纯爱一对一', perspective: 'mutual', polarity: 'prefer' },
            { tag: '主动截胡', perspective: 'protagonist_active', polarity: 'prefer' },
        ],
        exclusions: [
            { tag: '第三者', perspective: 'neutral', polarity: 'avoid' },
            { tag: '主角被绿', perspective: 'protagonist_victim', polarity: 'avoid' },
        ],
    }), {});
    assert.equal(policy.oneOnOne, true);
    assert.equal(policy.forbiddenThirdParty, true);
    assert.equal(policy.allowActiveSteal, true);
    assert.equal(policy.victimPerspectiveExcluded, true);
    const deck = [
        { id: 'cross', cat: 'bond', act: [1], hook: '跨线两人场景', linkTarget: 'cross', ownerChars: ['林晚'], traitAxis: 'contrast', tags: [], used: false },
        { id: 'third', cat: 'bond', act: [1], hook: '陌生人与她擦肩', linkTarget: 'main', ownerChars: ['路人'], traitAxis: 'contrast', tags: [], used: false },
        { id: 'recent', cat: 'bond', act: [1], hook: '同类试探场景', linkTarget: 'main', ownerChars: ['林晚'], traitAxis: 'flaw', tags: [], used: false },
        { id: 'passive', cat: 'bond', act: [1], hook: '主角被绿的场面', linkTarget: 'main', ownerChars: ['林晚'], traitAxis: 'contrast', tags: [], used: false },
        { id: 'active', cat: 'bond', act: [1], hook: '主角主动截胡的场面', linkTarget: 'main', ownerChars: ['林晚'], traitAxis: 'contrast', tags: [], used: false },
        { id: 'keep', cat: 'bond', act: [1], hook: '两人在客厅试探', linkTarget: 'main', ownerChars: ['林晚'], traitAxis: 'contrast', tags: [], used: false },
    ];
    const picked = getEventCandidates(deck, {
        act: 1, limit: 10, rng: () => 0.2, focus: 'solo', tastePolicy: policy,
        castNames: ['林晚'], recentEvents: [{ id: 'e0', char: '林晚', axis: 'flaw', turn: 4 }],
    });
    const ids = picked.map((e) => e.id);
    assert.equal(ids.includes('cross'), false);
    assert.equal(ids.includes('third'), false);
    assert.equal(ids.includes('recent'), false);
    assert.equal(ids.includes('passive'), false);
    assert.equal(ids.includes('active'), true);
    assert.equal(ids.includes('keep'), true);

    const hot = makeHot({ castOverride: { 林晚: cast() }, castFocus: 'solo' });
    const cold = baseCold({ eventDeck: [] });
    const fallback = rollCharacterRandomEvent({
        hot, cold, settings: quietSettings(), focus: 'solo', characterName: '林晚', rng: () => 0.1, turn: 3,
    });
    assert.ok(fallback);
    assert.equal(fallback.fromFallback, true);
    assert.deepEqual(fallback.ownerChars, ['林晚']);
    assert.match(fallback.card.hook, /林晚/);
    assert.ok(fallback.card.traitAxis);
    assert.ok(fallback.cold.eventDeck.some((e) => e.id === fallback.card.id));
    assert.ok(fallback.cue && fallback.cue.eventId === fallback.card.id);

    const risky = normalizeEventCard({
        id: 'risky', cat: 'main', act: [1], hook: '幕后黑手是公爵，她真身是失踪的继承人，traitAxis=flaw', used: false,
        ownerChars: ['林晚'], traitAxis: 'flaw', intensity: 'high', linkTarget: 'main',
    });
    const scrubbed = sanitizeActorCue(risky.hook, { hot, settings: quietSettings(), futureQueue: [], extraHidden: ['flaw'] });
    assert.equal(scrubbed.includes('幕后黑手是公爵'), false);
    assert.equal(scrubbed.includes('她真身是失踪的继承人'), false);
    assert.equal(scrubbed.toLowerCase().includes('flaw'), false);
});

test('crossLinks normalize validates endpoints/topology, applyRoadmapForecastPlan filters invalid edges', () => {
    const links = [
        { id: 'bad-self', fromId: 'a', toId: 'a', label: 'self' },
        { id: 'bad-back', fromId: 'c', toId: 'a', label: 'back' },
        { id: 'bad-missing', fromId: 'a', toId: 'zzz', label: 'missing' },
        ...Array.from({ length: 20 }, (_, i) => ({ id: `ok${i}`, fromId: 'a', toId: 'b', label: `label${i}` })),
    ];
    const rm = normalizeRoadmap({
        lines: [{ id: 'main', type: 'main', label: '主线' }],
        nodes: [
            { id: 'a', order: 1, title: 'A', status: 'current', lineIds: ['main'], fromNodeIds: [] },
            { id: 'b', order: 2, title: 'B', status: 'forecast', lineIds: ['main'], fromNodeIds: ['a'] },
            { id: 'c', order: 3, title: 'C', status: 'forecast', lineIds: ['main'], fromNodeIds: ['b'] },
        ],
        crossLinks: links,
    });
    assert.equal(rm.crossLinks.length, 1);
    assert.equal(rm.crossLinks[0].id, 'ok0');
    assert.equal(makeRoadmapUndo(rm).before.crossLinks.length, 1);

    const base = normalizeRoadmap({
        lines: [{ id: 'main', type: 'main', label: '主线' }],
        nodes: [
            { id: 'cur', order: 1, title: '现在', status: 'current', lineIds: ['main'], fromNodeIds: [] },
            { id: 'oldf', order: 2, title: '旧未来', status: 'forecast', lineIds: ['main'], fromNodeIds: ['cur'] },
        ],
        crossLinks: [{ id: 'keep', fromId: 'cur', toId: 'oldf', kind: 'cross', label: '保留' }],
    });
    const plan = applyRoadmapForecastPlan({
        roadmap: base,
        nodes: [{ id: 'newf', order: 2, title: '新未来', spoiler: '新', status: 'forecast', lineIds: ['main'], fromNodeIds: ['cur'] }],
        crossLinks: [{ id: 'newlink', fromId: 'cur', toId: 'newf', kind: 'cross', label: '新' }, { id: 'dead', fromId: 'oldf', toId: 'newf', kind: 'cross', label: '死边' }],
    });
    assert.equal(plan.ok, true);
    assert.equal(plan.roadmap.crossLinks.some((l) => l.toId === 'oldf'), false);
    assert.equal(plan.roadmap.crossLinks.some((l) => l.id === 'newlink'), true);
    assert.equal(plan.roadmap.crossLinks.some((l) => l.id === 'dead'), false);
});

test('rerollRoadmapNode BFS propagates only through fromNodeIds + crossLinks without touching unrelated or locked nodes', () => {
    const base = normalizeRoadmap({
        lines: [{ id: 'main', type: 'main', label: '主线' }, { id: 'char:A', type: 'char', label: 'A' }, { id: 'char:B', type: 'char', label: 'B' }],
        nodes: [
            { id: 'past', order: 1, title: '旧事', status: 'past', lineIds: ['main'], fromNodeIds: [], locked: true },
            { id: 'cur', order: 2, title: '现在', status: 'current', lineIds: ['main'], fromNodeIds: ['past'] },
            { id: 'a', order: 3, title: 'A线未来', status: 'forecast', lineIds: ['main', 'char:A'], fromNodeIds: ['cur'], branchSeed: 'a' },
            { id: 'b', order: 4, title: 'B线未来', status: 'forecast', lineIds: ['main', 'char:B'], fromNodeIds: ['cur'], branchSeed: 'b' },
            { id: 'c', order: 5, title: 'A线下游', status: 'forecast', lineIds: ['main', 'char:A'], fromNodeIds: ['a'], branchSeed: 'c' },
            { id: 'd', order: 6, title: '跨线下游', status: 'forecast', lineIds: ['main', 'char:B'], fromNodeIds: ['b'], branchSeed: 'd' },
            { id: 'e', order: 7, title: 'A线更下游', status: 'forecast', lineIds: ['main', 'char:A'], fromNodeIds: ['c'], branchSeed: 'e' },
            { id: 'lock', order: 8, title: '锁定下游', status: 'forecast', lineIds: ['main', 'char:A'], fromNodeIds: ['a'], locked: true },
        ],
        crossLinks: [{ id: 'xa', fromId: 'a', toId: 'd', kind: 'cross', label: '跨线' }],
    });
    const res = rerollRoadmapNode({ roadmap: base, nodeId: 'a', seed: { key: 'newa', title: '新的A', hint: '新的代价' }, now: 100 });
    assert.equal(res.ok, true);
    const byId = Object.fromEntries(res.roadmap.nodes.map((n) => [n.id, n]));
    assert.equal(byId.past.status, 'past');
    assert.equal(byId.cur.status, 'current');
    assert.equal(byId.b.stale, false);
    assert.equal(byId.c.stale, true);
    assert.equal(byId.d.stale, true);
    assert.equal(byId.e.stale, true);
    assert.equal(byId.lock.stale, false);
    assert.ok(byId.c.rippleReason);
    assert.equal(res.roadmap.crossLinks.find((l) => l.id === 'xa').fromId, res.nodeId);
    assert.notEqual(res.nodeId, 'a');
});

function fateRoadmap({ lockedFirst = false } = {}) {
    return normalizeRoadmap({
        lines: [
            { id: 'main', type: 'main', label: '主线' },
            { id: 'char:A', type: 'char', label: 'A' },
            { id: 'char:B', type: 'char', label: 'B' },
            { id: 'char:C', type: 'char', label: 'C' },
        ],
        nodes: [
            { id: 'm0', order: 1, title: '主线当前', status: 'current', lineIds: ['main'], fromNodeIds: [] },
            { id: 'a0', order: 2, title: 'A当前', status: 'current', lineIds: ['char:A'], fromNodeIds: ['m0'] },
            { id: 'a1', order: 3, title: 'A未来一', status: 'forecast', lineIds: ['char:A'], fromNodeIds: ['a0'], locked: lockedFirst },
            { id: 'a2', order: 4, title: 'A未来二', status: 'forecast', lineIds: ['char:A'], fromNodeIds: ['a1'] },
            { id: 'a3', order: 5, title: 'A未来三', status: 'forecast', lineIds: ['char:A'], fromNodeIds: ['a2'] },
            { id: 'b0', order: 6, title: 'B当前', status: 'current', lineIds: ['char:B'], fromNodeIds: ['m0'] },
            { id: 'b1', order: 7, title: 'B未来', status: 'forecast', lineIds: ['char:B'], fromNodeIds: ['b0'] },
            { id: 'c0', order: 8, title: 'C当前', status: 'current', lineIds: ['char:C'], fromNodeIds: ['m0'] },
            { id: 'c1', order: 9, title: 'C未来', status: 'forecast', lineIds: ['char:C'], fromNodeIds: ['c0'] },
        ],
    });
}

const fixedRng = (...values) => {
    let i = 0;
    return () => values[i++ % values.length];
};

test('fate dice: span skips locked stations, leftmost goes to main, rightmost wraps, chaos picks least-recent line', () => {
    const base = fateRoadmap({ lockedFirst: true });
    const a0 = base.nodes.find((n) => n.id === 'a0');
    const target = findFateTargetNode(base, a0, 1);
    assert.equal(target.id, 'a2', 'span 1 landing on a locked station must continue to the next unlocked forecast');

    // span=1, d6=1, kind=conflict. char:A is the leftmost character lane -> main.
    const left = rollFateForNode(base, 'a0', { rng: fixedRng(0.1, 0.1, 0.2), storyTone: 'auto', trueSolo: false });
    assert.equal(left.ok, true);
    assert.equal(left.roll.span, 1);
    assert.equal(left.roll.d6, 1);
    assert.equal(left.roll.mode, 'left');
    assert.equal(left.roll.targetLineId, 'main');
    assert.ok(left.roadmap.crossLinks.some((l) => l.id === 'fd_a0' && l.boundary === undefined));

    // char:C is rightmost; d6=5 wraps to the farthest other character lane (A), never out of bounds.
    const right = rollFateForNode(base, 'c0', { rng: fixedRng(0.1, (5 - 0.5) / 6, 0.2), storyTone: 'auto', trueSolo: false });
    assert.equal(right.ok, true);
    assert.equal(right.roll.mode, 'right');
    assert.equal(right.roll.targetLineId, 'char:A');

    // Give A a recent cross with B; C has no history -> d6=6 must choose C.
    const withHistory = normalizeRoadmap({
        ...base,
        nodes: base.nodes.map((n) => (n.id === 'a0' ? { ...n, fateRoll: { span: 1, d6: 1, mode: 'left', targetLineId: 'char:B', kind: 'merge' } } : n)),
        crossLinks: [{ id: 'hist', fromId: 'a0', toId: 'b0', kind: 'merge', label: '旧交汇' }],
    });
    const chaos = rollFateForNode(withHistory, 'a0', { rng: fixedRng(0.1, (6 - 0.5) / 6, 0.2), storyTone: 'auto', trueSolo: false });
    assert.equal(chaos.roll.mode, 'chaos');
    assert.equal(chaos.roll.targetLineId, 'char:C');
});

test('fate dice: soft pity boosts solo after two crossovers and boosts crossover after two solos', () => {
    const base = fateRoadmap();
    const mk = (modes) => normalizeRoadmap({
        ...base,
        nodes: base.nodes.map((n) => {
            if (n.id === 'a0') return n;
            if (n.id === 'm0') return n;
            return n;
        }).concat([]),
    });
    const historyNodes = (modes) => modes.map((mode, i) => ({
        id: i === 0 ? 'a0' : 'a1', order: 2 + i, title: `历史${i}`, status: i === 0 ? 'current' : 'forecast', lineIds: ['char:A'],
        origin: 'extract', fromNodeIds: [], locked: false, stale: false,
        fateRoll: { span: 1, d6: 1, mode, targetLineId: mode === 'solo' ? '' : 'char:B', kind: mode === 'solo' ? '' : 'merge' },
    }));
    const withHistory = (modes) => normalizeRoadmap({
        ...base,
        nodes: base.nodes.map((n) => historyNodes(modes).find((h) => h.id === n.id) || n),
    });
    const crossBase = withHistory(['left', 'left']);
    // With 2 previous crossovers, solo weights rise; rng 0.3 now lands on 3 (solo) instead of 2.
    const crossBoost = rollFateForNode(crossBase, 'a2', { rng: fixedRng(0.1, 0.3, 0.2), storyTone: 'auto', trueSolo: false });
    assert.ok([3, 4].includes(crossBoost.roll.d6), `expected boosted solo die, got ${crossBoost.roll.d6}`);
    assert.equal(crossBoost.roll.mode, 'solo');

    const soloBase = withHistory(['solo', 'solo']);
    // With 2 previous solos, crossing weights rise; rng 0.35 now lands on 2 (main) instead of 3 (solo).
    const soloBoost = rollFateForNode(soloBase, 'a2', { rng: fixedRng(0.1, 0.35, 0.2), storyTone: 'auto', trueSolo: false });
    assert.equal(soloBoost.roll.d6, 2);
    assert.equal(soloBoost.roll.mode, 'main');
    assert.equal(soloBoost.roll.targetLineId, 'main');
});

test('fate dice: true solo downgrades others to main/old-debt/contrast; pure love keeps crossLinks with boundary', () => {
    const base = fateRoadmap();
    const trueSolo = rollFateForNode(base, 'a0', { rng: fixedRng(0.1, (5 - 0.5) / 6, 0.2), storyTone: 'auto', trueSolo: true, pureLove: true });
    assert.equal(trueSolo.roll.mode, 'solo_self');
    assert.equal(trueSolo.roll.targetLineId, '');
    assert.equal(trueSolo.roadmap.crossLinks.some((l) => l.id === 'fd_a0'), false);

    const pureLove = rollFateForNode(base, 'a0', { rng: fixedRng(0.1, (1 - 0.5) / 6, 0.2), storyTone: 'auto', trueSolo: false, pureLove: true });
    assert.equal(pureLove.roll.mode, 'left');
    assert.equal(pureLove.roll.targetLineId, 'main');
    const link = pureLove.roadmap.crossLinks.find((l) => l.id === 'fd_a0');
    assert.ok(link);
    assert.equal(link.boundary, 'pure_love');
});

test('fate dice: advance keeps at most one pending target per line and reroll replaces crossLinks/stales downstream', () => {
    const base = fateRoadmap();
    const first = advanceFateDice(base, { initial: true, rng: () => 0.1, storyTone: 'daily', trueSolo: false });
    assert.equal(first.changed, true);
    assert.equal(first.rolled.length, 3, 'one pre-roll for each expanded character lane');
    const second = advanceFateDice(first.roadmap, { rng: () => 0.1, storyTone: 'daily', trueSolo: false });
    assert.equal(second.rolled.length, 0, 'pending pivot blocks a second roll on the same line');
    assert.equal(first.roadmap.nodes.filter((n) => n.fateRoll).length, 3);

    const rer = rerollFateForNode(first.roadmap, 'a0', { rng: fixedRng(0.1, (6 - 0.5) / 6, 0.2), storyTone: 'auto', trueSolo: false, pureLove: true });
    assert.equal(rer.ok, true);
    assert.notDeepEqual(rer.roll, first.roadmap.nodes.find((n) => n.id === 'a0').fateRoll);
    assert.equal(rer.replacedLinks, 1);
    assert.equal(rer.roadmap.nodes.filter((n) => n.fateRoll).length, 3, 'history is not duplicated');
    assert.ok(rer.roadmap.crossLinks.filter((l) => l.id === 'fd_a0').length === 1);
});

test('fate dice survive hot snapshot fit and snapshot rollback', () => {
    const rolled = rollFateForNode(fateRoadmap(), 'a0', { rng: fixedRng(0.1, 0.1, 0.2), storyTone: 'auto', trueSolo: false, pureLove: true }).roadmap;
    const hot = normalizeHotState({ v: 8, roadmap: rolled, cast: { A: { rel: 'tangle', aff: 1 }, B: { rel: 'guarded', aff: 1 }, C: { rel: 'guarded', aff: 1 } } });
    const fitted = fitSnapshot(hot, 4096);
    const node = fitted.roadmap.nodes.find((n) => n.id === 'a0');
    assert.deepEqual(node.fateRoll, { span: 1, d6: 1, mode: 'left', targetLineId: 'main', kind: 'conflict', vibe: 'warm_daily' });
    assert.equal(node.isPivot, true);
    assert.equal(fitted.roadmap.crossLinks.find((l) => l.id === 'fd_a0').boundary, 'pure_love');
    const swiped = normalizeHotState(JSON.parse(JSON.stringify(fitted)));
    assert.deepEqual(swiped.roadmap.nodes.find((n) => n.id === 'a0').fateRoll, node.fateRoll);
});

test('pure love mode allows non-romantic cross events and fate links while filtering third-party romance', () => {
    const cardTaste = normalizeTaste({
        tropes: [{ tag: '纯爱一对一', perspective: 'mutual', polarity: 'prefer' }],
        exclusions: [{ tag: 'NTR', perspective: 'protagonist_passive', polarity: 'avoid' }],
    });
    const policy = compileTastePolicy(cardTaste, {});
    assert.equal(policy.pureLoveMode, true);
    assert.equal(policy.romanceBoundary, 'pure_love');
    assert.match(policy.romanceBoundaryNote, /冲突、结盟、助攻/);
    const deck = [
        { id: 'cross-ok', cat: 'cross', act: [1], hook: '码头阵营冲突：林晚与林知夏对峙', linkTarget: 'cross', ownerChars: ['林晚', '林知夏'], traitAxis: 'contrast', tags: ['合作'], used: false },
        { id: 'cross-romance', cat: 'cross', act: [1], hook: '情敌抢人：林知夏向林晚宣战', linkTarget: 'cross', ownerChars: ['林晚', '林知夏'], traitAxis: 'rel', tags: ['情敌', '抢人'], used: false },
        { id: 'third-party', cat: 'world', act: [1], hook: '第三方暧昧搅局', linkTarget: 'main', ownerChars: ['林知夏'], traitAxis: 'rel', tags: ['暧昧'], used: false },
        { id: 'normal', cat: 'bond', act: [1], hook: '两人在客厅说话', linkTarget: 'main', ownerChars: ['林晚'], traitAxis: 'contrast', tags: [], used: false },
    ];
    const picked = getEventCandidates(deck, {
        act: 1, limit: 10, rng: () => 0.2, focus: 'ensemble', tastePolicy: policy,
        castNames: ['林晚', '林知夏'], recentEvents: [],
    });
    const ids = picked.map((e) => e.id);
    assert.equal(ids.includes('cross-ok'), true, 'pure love must allow non-romantic cross events');
    assert.equal(ids.includes('cross-romance'), false);
    assert.equal(ids.includes('third-party'), false);
    assert.equal(ids.includes('normal'), true);

    const hot = makeHot({
        castOverride: { 林晚: cast(), 林知夏: cast({ rel: 'guarded', aff: 40 }) },
        castFocus: 'ensemble',
    });
    const cold = baseCold({ eventDeck: [deck[0], deck[1]] });
    const rolled = rollCharacterRandomEvent({
        hot, cold, settings: quietSettings(), focus: 'ensemble', characterName: '林晚',
        rng: () => 0.1, tastePolicy: policy, turn: 2,
    });
    assert.ok(rolled);
    assert.equal(rolled.card.id, 'cross-ok');
    assert.equal(rolled.card.cat, 'cross');
    assert.equal(hot.castFocus, 'ensemble', 'two available core characters must not be treated as true solo');
});

test('pure love boundary is injected into backstage prompts, while actor prompt stays positive and hides raw tags', () => {
    const cardTaste = normalizeTaste({
        tropes: [{ tag: '纯爱一对一', perspective: 'mutual', polarity: 'prefer' }],
        exclusions: [{ tag: 'NTR', perspective: 'protagonist_passive', polarity: 'avoid' }],
    });
    const taste = { cardTaste, globalTaste: {} };
    const policy = compileTastePolicy(cardTaste, {});
    const hot = makeHot({ castOverride: { 林晚: cast(), 林知夏: cast({ rel: 'guarded' }) }, castFocus: 'ensemble' });
    const cold = baseCold();
    const spine = buildSpineMessages({
        deepRead: { chunks: [{ text: '世界书：旧钟楼与钥匙。' }] }, settings: quietSettings({ autoExtendRoadmap: true }),
        focus: 'ensemble', coreCastCount: 2, taste,
    });
    assert.match(spine.prompt, /romanceBoundary="pure_love"/);
    assert.match(spine.prompt, /纯爱边界/);
    const eventPrompt = buildEventBatchMessages({ hot, cold, settings: quietSettings(), focus: 'ensemble', taste });
    assert.match(eventPrompt.prompt, /romanceBoundary="pure_love"/);
    assert.match(eventPrompt.prompt, /main\|bond\|world\|daily\|solo\|cross/);
    assert.match(eventPrompt.prompt, /双角色\/多角色对撞/);
    const combined = buildCombinedMessages({
        hot, cold, settings: quietSettings(), recentText: '两人在码头碰上。', rng: () => 0.33, taste,
    });
    assert.match(combined.prompt, /romanceBoundary="pure_love"/);
    assert.match(combined.prompt, /纯爱边界/);
    const reroll = buildRoadmapRerollMessages({
        roadmap: normalizeRoadmap({
            lines: [{ id: 'main', type: 'main', label: '主线' }, { id: 'char:A', type: 'char', label: 'A' }],
            nodes: [{ id: 'f', order: 1, title: '未来', spoiler: '旧未来', status: 'forecast', lineIds: ['char:A'], fromNodeIds: [] }],
        }),
        mode: 'node', targetId: 'f', rejectedDrafts: [], recentText: '正文', settings: quietSettings(), taste,
    });
    assert.match(reroll.prompt, /romanceBoundary="pure_love"/);
    assert.match(reroll.prompt, /纯爱边界/);
    const actor = buildActorPrompt({ hot, settings: quietSettings(), cue: '林晚与林知夏在码头对上差事。', actorName: '林晚', tastePolicy: policy });
    assert.match(actor, /感情线只留在主角与当前对象之间/);
    assert.doesNotMatch(actor, /情敌|第三者|NTR|ntr/);
});

test('vibe roll: 1d6 mapping, pure love vs open harem at 6, no-crack downgrade, elder guard, high streak recovery', () => {
    const d6 = (face) => () => (face - 0.5) / 6;
    assert.equal(rollEncounterVibe('peer_ally', {}, { crack: 1 }, d6(1)), 'warm_daily');
    assert.equal(rollEncounterVibe('peer_ally', {}, { crack: 1 }, d6(2)), 'warm_daily');
    assert.equal(rollEncounterVibe('peer_ally', {}, { crack: 1 }, d6(3)), 'banter_tension');
    assert.equal(rollEncounterVibe('peer_ally', {}, { crack: 1 }, d6(4)), 'banter_tension');
    assert.equal(rollEncounterVibe('peer_ally', {}, { crack: 1 }, d6(5)), 'pressure_clash');

    const pure = compileTastePolicy(normalizeTaste({ tropes: [{ tag: '纯爱一对一', perspective: 'mutual', polarity: 'prefer' }] }), {});
    const harem = compileTastePolicy(normalizeTaste({ tropes: [{ tag: 'open_harem', perspective: 'mutual', polarity: 'prefer' }] }), {});
    assert.equal(pure.pureLoveMode, true);
    assert.equal(harem.openHarem, true);
    assert.equal(rollEncounterVibe('peer_ally', pure, { crack: 1 }, d6(6)), 'bold_escalate');
    assert.equal(rollEncounterVibe('peer_ally', harem, { crack: 1 }, d6(6)), 'bold_escalate');
    assert.equal(rollEncounterVibe('peer_ally', harem, { crack: 0 }, d6(6)), 'banter_tension', 'intimate 6 needs crack');
    assert.equal(rollEncounterVibe('peer_ally', pure, { crack: 0 }, d6(6)), 'bold_escalate', 'pure love 6 is a non-intimate breakthrough, not white-give intimacy');

    // Two consecutive high vibes raise the next 1-2 faces: rng .4 would be 3 (banter) normally, but is 1/2 (warm) under the boost.
    assert.equal(rollEncounterVibe('peer_ally', {}, { recentVibes: ['pressure_clash', 'bold_escalate'] }, () => 0.4), 'warm_daily');
    assert.equal(rollEncounterVibe('peer_ally', {}, { recentVibes: [] }, () => 0.4), 'banter_tension');
});

test('actor stage prompt: four slots, active-steal blind-spot lock, pure-love cross-line boundary, doneWhen pacing, sanitize keeps permitted prose', () => {
    const roleHot = (over = {}) => makeHot({
        castOverride: { 林晚: cast() },
        roadmap: {
            lines: [{ id: 'main', type: 'main', label: '主线' }, { id: 'char:林晚', type: 'char', label: '林晚' }],
            nodes: [{
                id: 'n1', order: 1, title: '钟楼门前', status: 'current', lineIds: ['main', 'char:林晚'], origin: 'extract',
                fromNodeIds: [], locked: false, stale: false,
                fateRoll: { span: 1, d6: 1, mode: 'left', targetLineId: 'main', kind: 'conflict', vibe: 'bold_escalate' },
                doneWhen: '拿到备用钥匙', doneWhenMet: false,
                ...over,
            }],
        },
    });
    const activePolicy = compileTastePolicy(normalizeTaste({
        tropes: [{ tag: '主动截胡', perspective: 'protagonist_active', polarity: 'prefer' }],
        exclusions: [{ tag: '主角被绿', perspective: 'protagonist_victim', polarity: 'avoid' }],
    }), {});
    const active = buildActorPrompt({ hot: roleHot(), settings: quietSettings(), actorName: '林晚', tastePolicy: activePolicy });
    assert.match(active, /【当前局势】/);
    assert.match(active, /【剧情许可与视角锁】/);
    assert.match(active, /【本轮止步】/);
    assert.match(active, /【边界】/);
    assert.match(active, /主动方锁定/);
    assert.match(active, /信息盲区/);
    assert.doesNotMatch(active, /主角被绿|protagonist_victim|allowActiveSteal/);
    assert.match(active, /尚未达成/);
    assert.match(active, /只铺局势/);

    const done = buildActorPrompt({ hot: roleHot({ doneWhenMet: true }), settings: quietSettings(), actorName: '林晚', tastePolicy: activePolicy });
    assert.match(done, /关键触发条件已满足/);
    assert.match(done, /停在玩家仍能出手选择的位置/);

    const purePolicy = compileTastePolicy(normalizeTaste({ tropes: [{ tag: '纯爱一对一', perspective: 'mutual', polarity: 'prefer' }] }), {});
    const pure = buildActorPrompt({ hot: roleHot(), settings: quietSettings(), actorName: '林晚', tastePolicy: purePolicy });
    assert.match(pure, /纯爱边界/);
    assert.match(pure, /允许跨线交锋/);
    assert.match(pure, /感情线只留在主角与当前对象之间/);
    assert.match(pure, /破防/);
    assert.doesNotMatch(pure, /主角被绿|protagonist_victim|allowActiveSteal|pureLoveMode/);

    const openHaremPolicy = compileTastePolicy(normalizeTaste({ tropes: [{ tag: 'open_harem', perspective: 'mutual', polarity: 'prefer' }] }), {});
    const openHarem = buildActorPrompt({ hot: roleHot(), settings: quietSettings(), actorName: '林晚', tastePolicy: openHaremPolicy });
    assert.match(openHarem, /开放多线/);
    assert.match(openHarem, /姐妹\/多线关系升级与共处/);
    assert.doesNotMatch(openHarem, /纯爱边界/);

    const elderPolicy = compileTastePolicy(normalizeTaste({}), {});
    const elderHot = roleHot({});
    elderHot.cast['林晚'].relRole = 'elder_authority';
    const elder = buildActorPrompt({ hot: elderHot, settings: quietSettings(), actorName: '林晚', tastePolicy: elderPolicy, vibe: 'bold_escalate' });
    assert.match(elder, /长辈\/上位关系只走态度松口/);
    assert.doesNotMatch(elder, /越界|截胡|身体推进/);

    // Audit: sanitize must keep allowed positive prose but remove internal field names and policy exclusions.
    const keep = sanitizeActorCue('男友盲区与私密越界张力，protagonist_victim 不得出现。', {
        hot: roleHot(), settings: quietSettings(), tastePolicy: activePolicy,
    });
    assert.match(keep, /男友盲区/);
    assert.match(keep, /私密越界张力/);
    assert.doesNotMatch(keep, /protagonist_victim/);
    const drop = sanitizeActorCue('主角被绿的场面与 protagonist_victim', { hot: roleHot(), settings: quietSettings(), tastePolicy: activePolicy });
    assert.doesNotMatch(drop, /主角被绿|protagonist_victim/);
});

test('vibe reroll changes only vibe and marks downstream stale while preserving the fate constraints', () => {
    const rolled = rollFateForNode(fateRoadmap(), 'a0', {
        rng: fixedRng(0.1, 0.1, 0.2, 0.1), storyTone: 'auto', trueSolo: false,
        cast: { A: { relRole: 'peer_ally', crack: 0 } },
    }).roadmap;
    const before = rolled.nodes.find((n) => n.id === 'a0').fateRoll;
    const res = rerollVibeForNode(rolled, 'a0', {
        rng: () => (6 - 0.5) / 6, cast: { A: { relRole: 'peer_ally', crack: 0 } }, policy: { openHarem: true },
    });
    assert.equal(res.ok, true);
    const after = res.roadmap.nodes.find((n) => n.id === 'a0').fateRoll;
    assert.equal(after.span, before.span);
    assert.equal(after.d6, before.d6);
    assert.equal(after.mode, before.mode);
    assert.equal(after.kind, before.kind);
    assert.equal(after.vibe, 'banter_tension', 'no-crack intimate 6 downgrades even on a single vibe reroll');
    assert.ok(res.roadmap.nodes.some((n) => n.status === 'forecast' && n.stale === true));
});

test('arbitrator: four simultaneous main beats collapse to one main + at most one low undercurrent', () => {
    const base = [
        { id: 'note', kind: 'director_note', priority: 1, intensity: 'main', text: '导演纸条：让雨夜更紧' },
        { id: 'manual', kind: 'manual_event', priority: 1, intensity: 'main', text: '手动随机事件：门外有脚步' },
        { id: 'crit', kind: 'd100', priority: 2, intensity: 'main', text: '大失败：动作落空' },
        { id: 'fate', kind: 'fate_crossing', priority: 3, intensity: 'main', text: '命运交汇：她撞见旧账' },
        { id: 'auto-1', kind: 'auto_event', priority: 4, intensity: 'high', text: '自动事件：第二个人闯进来' },
    ];
    const plan = arbitrateDramaticBudget(base);
    assert.equal(plan.selected.length, 1);
    assert.equal(plan.main.id, 'note');
    assert.equal(plan.suppressed.length, 4);
    assert.equal(plan.selected.some((c) => c.id === 'manual' || c.id === 'fate' || c.id === 'crit'), false);

    const withLow = arbitrateDramaticBudget([
        ...base,
        { id: 'low', kind: 'auto_event', priority: 4, intensity: 'low', text: '暗流：走廊灯闪了一下' },
    ]);
    assert.equal(withLow.main.id, 'note');
    assert.equal(withLow.low.id, 'low');
    assert.equal(withLow.selected.length, 2);
    assert.equal(withLow.suppressed.length, 4);
});

test('actor stage prompt: warm_daily + crit fail and bold_escalate + fail keep their own registers; blindTo and stay rotate boundaries', () => {
    const hot = makeHot({
        castOverride: { 林晚: cast(), 沈砚: cast({ rel: 'guarded', aff: 40 }) },
        roadmap: {
            lines: [{ id: 'main', type: 'main', label: '主线' }, { id: 'char:林晚', type: 'char', label: '林晚' }],
            nodes: [{
                id: 'n1', order: 1, title: '钟楼门前', status: 'current', lineIds: ['main', 'char:林晚'], origin: 'extract',
                fromNodeIds: [], locked: false, stale: false, stay: 3, doneWhen: '拿到备用钥匙', doneWhenMet: false,
                fateRoll: { span: 1, d6: 1, mode: 'left', targetLineId: 'main', kind: 'conflict', vibe: 'warm_daily' },
            }],
        },
        blindspots: [{ id: 'b1', fact: '备用钥匙是假的', knownBy: ['林晚'], blindTo: ['沈砚'] }],
    });
    const warm = buildActorPrompt({
        hot, settings: quietSettings(), actorName: '林晚', vibe: 'warm_daily', roll: { outcome: 'fail' },
    });
    assert.match(warm, /温和场内的尴尬露馅/);
    assert.match(warm, /不强行掀桌/);
    assert.match(warm, /节点已停留超过两轮/);
    assert.match(warm, /沈砚 对「备用钥匙是假的」尚不知情/);
    assert.match(warm, /换一个角度推进/);
    const bold = buildActorPrompt({
        hot, settings: quietSettings(), actorName: '林晚', vibe: 'bold_escalate', roll: { outcome: 'fail' },
    });
    assert.match(bold, /擦边被打断/);
    assert.match(bold, /不硬给成功/);
    assert.doesNotMatch(warm, /protagonist_victim|allowActiveSteal/);
});

test('presence/lifecycle: exited lanes are not offered to d6=6 or automatic random events', () => {
    const base = fateRoadmap();
    const exited = normalizeRoadmap({
        ...base,
        lines: base.lines.map((l) => (l.id === 'char:C' ? { ...l, lifecycle: 'exited' } : l)),
        nodes: base.nodes.map((n) => (n.id === 'a0' ? { ...n, fateRoll: { span: 1, d6: 1, mode: 'left', targetLineId: 'char:B', kind: 'merge', vibe: 'warm_daily' } } : n)),
    });
    const chaos = rollFateForNode(exited, 'a0', { rng: fixedRng(0.1, (6 - 0.5) / 6, 0.2, 0.1), storyTone: 'auto', trueSolo: false });
    assert.equal(chaos.roll.mode, 'chaos');
    assert.equal(chaos.roll.targetLineId, 'char:B', 'exited char:C is never picked even though it is the least-recent lane');
    const hot = makeHot({
        castOverride: { 林晚: cast(), 沈砚: cast({ rel: 'guarded' }), 路人: cast({ rel: 'guarded' }) },
        roadmap: { lines: [{ id: 'main', type: 'main', label: '主线' }, { id: 'char:林晚', type: 'char', label: '林晚' }, { id: 'char:沈砚', type: 'char', label: '沈砚' }, { id: 'char:路人', type: 'char', label: '路人', lifecycle: 'exited' }], nodes: [] },
    });
    assert.deepEqual(availableCastNames(hot).sort(), ['沈砚', '林晚'].sort());
});

test('pacing: slow_cook and pauseRoadmap suppress flatStreak flat route push', () => {
    const hot = makeHot({ queue: [{ type: 'tease', cue: '她在门口等', stop: false }], castOverride: { 林晚: cast() } });
    hot.pace.flatStreak = 2;
    const cold = baseCold();
    const standard = shouldRunDirector({ hot, cold, settings: quietSettings({ narrativePace: 'standard' }) });
    assert.equal(standard.reason, 'flat');
    const slow = shouldRunDirector({ hot, cold, settings: quietSettings({ narrativePace: 'slow_cook' }) });
    assert.notEqual(slow.reason, 'flat');
    const paused = shouldRunDirector({ hot, cold, settings: quietSettings({ pauseRoadmap: true }) });
    assert.notEqual(paused.reason, 'flat');
});

test('presence gate and relRole: absent target is not teleported; combined director can update relRole', () => {
    const hot = makeHot({
        castOverride: { 林晚: cast(), 沈砚: cast({ rel: 'guarded', aff: 30 }) },
        castFocus: 'ensemble',
    });
    const cold = baseCold({ eventDeck: [{
        id: 'ev_absent', cat: 'bond', act: [1], hook: '沈砚在雨夜推门进来', used: false,
        ownerChars: ['沈砚'], traitAxis: 'flaw', intensity: 'high', linkTarget: 'main', tags: [],
    }] });
    const res = rollCharacterRandomEvent({
        hot, cold, settings: quietSettings(), focus: 'ensemble', characterName: '沈砚',
        presentChars: ['林晚'], rng: () => 0.1, turn: 2,
    });
    assert.ok(res);
    assert.equal(res.ownerChars.includes('林晚'), true);
    assert.equal(res.ownerChars.includes('沈砚'), false, 'absent target must not appear by teleportation');
    assert.equal(isFocusSceneLocked(hot, quietSettings({ castFocusMode: 'solo' }), {}), true);
    assert.equal(isFocusSceneLocked(hot, quietSettings({ castFocusMode: 'solo' }), { preferIntimacy: true }), false);

    const updated = applyDirectorResponse({
        hot, cold: baseCold(), settings: quietSettings(),
        response: { cast: { 沈砚: { relRole: 'elder_authority' } } }, rng: () => 0.5,
    });
    assert.equal(updated.hot.cast['沈砚'].relRole, 'elder_authority');
});

test('five-character worldbook regression: full cast/lanes/titles/theme survive fit; solo is not inferred; span 4 lands on 4th forecast', () => {
    const names = ['沈曼青', '顾婉婷', '顾雅琳', '顾诗涵', '顾语汐'];
    const entries = names.map((name, i) => ({ comment: `${['母亲', '大姐', '二姐', '三姐', '四姐'][i]} - ${name}`, content: name }));
    assert.equal(inferCoreCastCountFromWorld(entries), 5);
    const castMap = Object.fromEntries(names.map((name) => [name, cast()]));
    const lines = [{ id: 'main', type: 'main', label: '主线', color: '#e2a856' },
        ...names.map((name, i) => ({ id: `char:${name}`, type: 'char', label: name, color: ['#7aa8e8', '#e9a4c6', '#8fd3b0', '#e2c070', '#b9a4e8'][i] }))];
    const nodes = [
        { id: 'm1', order: 1, title: '午后的双人游', status: 'past', lineIds: ['main'], origin: 'extract', fromNodeIds: [] },
        { id: 'c1', order: 2, title: '电话成了挡箭牌', status: 'past', lineIds: ['char:顾语汐'], origin: 'extract', fromNodeIds: ['m1'] },
        { id: 'p2', order: 3, title: '姐姐的旧账', status: 'past', lineIds: ['char:顾婉婷'], origin: 'extract', fromNodeIds: ['m1'] },
        { id: 'p3', order: 4, title: '母亲的旧事', status: 'past', lineIds: ['char:沈曼青'], origin: 'extract', fromNodeIds: ['m1'] },
        { id: 'cur', order: 5, title: '晚宴前的空白', status: 'current', lineIds: ['char:顾语汐'], origin: 'extract', fromNodeIds: ['c1'], isPivot: true, fateRoll: { span: 4, d6: 5, mode: 'right', targetLineId: 'char:顾婉婷', kind: 'expose', vibe: 'pressure_clash' } },
        { id: 'f1', order: 6, title: '第一次违抗的试探', status: 'forecast', lineIds: ['char:顾婉婷'], origin: 'extract', fromNodeIds: ['cur'] },
        { id: 'f2', order: 7, title: '门被推开的瞬间', status: 'forecast', lineIds: ['char:顾雅琳'], origin: 'extract', fromNodeIds: ['cur'] },
        { id: 'f3', order: 8, title: '话术与坦白', status: 'forecast', lineIds: ['char:顾诗涵'], origin: 'extract', fromNodeIds: ['cur'] },
        { id: 'f4', order: 9, title: '摊牌之后的结算', status: 'forecast', lineIds: ['char:顾语汐'], origin: 'extract', fromNodeIds: ['f1', 'f2', 'f3'] },
        { id: 'f5', order: 10, title: '母亲的善后方案', status: 'forecast', lineIds: ['char:沈曼青'], origin: 'extract', fromNodeIds: ['f4'] },
        { id: 'f6', order: 11, title: '姐姐们的口径', status: 'forecast', lineIds: ['char:顾婉婷'], origin: 'extract', fromNodeIds: ['f4'] },
        { id: 'f7', order: 12, title: '晚宴后的试探', status: 'forecast', lineIds: ['char:顾雅琳'], origin: 'extract', fromNodeIds: ['f4'] },
        { id: 'f8', order: 13, title: '第一次选择', status: 'forecast', lineIds: ['char:顾诗涵'], origin: 'extract', fromNodeIds: ['f4'] },
    ];
    const raw = {
        v: 8, castFocus: 'ensemble', cast: castMap,
        arc: {
            authorIntent: {
                premise: '顾家独子顾宁被母亲与四位姐姐的畸形家规供养成绝对中心，姐姐们婚恋各有羁绊却仍以身相侍。',
                tone: '奢靡温婉、禁忌暧昧、暗流张力、随时会被撞破的紧张',
                hookSeeds: ['开场午茶中顾婉婷借整理衣领试探，赵立峰书房门随时会开'], locked: false,
            },
            l0: '秘密的日常', endgame: '在伴侣摊牌与父亲之怒逼近前完成结算', doom: 10, act: 1,
            secrets: ['沈曼青在整理话术'], l1: [], l2: [],
        },
        roadmap: { lines, nodes },
    };
    const fitted = fitSnapshot(raw);
    assert.ok(snapshotBytes(fitted) <= SNAPSHOT_BUDGET_BYTES);
    assert.equal(fitted.roadmap.lines.length, 6);
    assert.equal(fitted.roadmap.nodes.length, 13);
    assert.deepEqual(Object.keys(fitted.cast).sort(), [...names].sort());
    assert.equal(fitted.roadmap.nodes.find((n) => n.id === 'c1').title, '电话成了挡箭牌');
    assert.equal(fitted.roadmap.nodes.find((n) => n.id === 'f3').title, '话术与坦白');
    assert.equal(fitted.arc.authorIntent.premise, raw.arc.authorIntent.premise);
    assert.equal(fitted.arc.authorIntent.tone, raw.arc.authorIntent.tone);
    assert.deepEqual(fitted.arc.authorIntent.hookSeeds, raw.arc.authorIntent.hookSeeds);
    assert.equal(resolveCastFocus({ hot: fitted, settings: { castFocusMode: 'auto' }, coreCastCount: 1 }), 'ensemble');
    const current = fitted.roadmap.nodes.find((n) => n.id === 'cur');
    assert.equal(findFateTargetNode(fitted.roadmap, current, 4).id, 'f4');
    const rolled = rollFateForNode(fitted.roadmap, 'cur', {
        rng: fixedRng(0.875, 0.75, 0.2, 0.1), storyTone: 'auto', trueSolo: false, cast: fitted.cast,
    });
    assert.equal(rolled.roll.mode, 'right', 'five-role card must not degrade d6=5 to solo_self');
    assert.equal(rolled.roll.targetLineId, 'char:沈曼青');
    assert.equal(rolled.targetNodeId, 'f4');
});

test('worldbook + BaiBaiBook npcs seed all named personal characters beyond the five family members', () => {
    const entries = [
        { comment: '母亲 - 沈曼青', content: '顾家女主人，顾宁的母亲。' },
        { comment: '大姐 - 顾婉婷', content: '顾宁的大姐，赵立峰的妻子。' },
        { comment: '二姐 - 顾雅琳', content: '顾宁的二姐，钱鸿飞的妻子。' },
        { comment: '三姐 - 顾诗涵', content: '顾宁的三姐，林宇轩的女友。' },
        { comment: '四姐 - 顾语汐', content: '顾宁的四姐，黏人。' },
        { comment: '父亲 - 顾正雄', content: '顾宁的父亲，顾氏集团领袖。' },
        { comment: '外部角色 - 林宇轩 (初始状态)', content: '三姐顾诗涵的男友，正直重情。' },
        { comment: '外部角色 - 钱鸿飞 (初始状态)', content: '二姐顾雅琳的丈夫，富商。' },
        { comment: '外部角色 - 赵立峰 (初始状态)', content: '大姐顾婉婷的丈夫，高官。' },
        { comment: '顾家核心背景与内部法则', content: '这不应当被识别为角色。' },
    ];
    const worldSeeds = inferCoreCastSeedsFromWorld(entries);
    assert.deepEqual(worldSeeds.map((s) => s.name), ['沈曼青', '顾婉婷', '顾雅琳', '顾诗涵', '顾语汐', '顾正雄', '林宇轩', '钱鸿飞', '赵立峰']);
    assert.equal(worldSeeds.find((s) => s.name === '沈曼青').seed.relRole, 'elder_authority');
    assert.equal(worldSeeds.find((s) => s.name === '顾正雄').seed.relRole, 'elder_authority');
    assert.equal(worldSeeds.find((s) => s.name === '林宇轩').seed.relRole, 'partner_existing');
    assert.equal(worldSeeds.find((s) => s.name === '顾婉婷').seed.relRole, 'peer_ally');

    const bai = baiBaiCastSeeds({
        snapshot: {
            npcs: [
                { name: '陈子昂', relation: '顾语汐的系里学长，正在追求顾语汐', personality: '殷勤讨好、容易自我感动', important: false },
                { name: '沈曼青', relation: '顾宁的母亲', personality: '优雅理智' },
                { name: '顾宁', relation: '主角' },
                { name: '顾思蕊', relation: '家族下一代', important: true },
            ],
            coverage: { complete: true },
        },
    }, { exclude: ['顾宁'] });
    assert.deepEqual(bai.map((s) => s.name), ['陈子昂', '沈曼青', '顾思蕊']);
    assert.equal(bai.find((s) => s.name === '陈子昂').seed.relRole, 'rival_outsider');
    assert.equal(bai.find((s) => s.name === '沈曼青').seed.relRole, 'elder_authority');
    assert.match(bai.find((s) => s.name === '陈子昂').seed.voice.speech, /殷勤讨好/);

    const baseCast = { 顾语汐: { rel: 'tangle', aff: 80, guard: 20 } };
    const merged = mergeCastSeeds(baseCast, [...worldSeeds, ...bai]);
    assert.equal(Object.keys(merged).length, 11, 'five family + father + three partners + suitor + next-gen');
    assert.equal(merged.顾语汐.rel, 'tangle', 'existing LLM cast state must win');
    for (const name of ['沈曼青', '顾婉婷', '顾雅琳', '顾诗涵', '顾语汐', '顾正雄', '林宇轩', '钱鸿飞', '赵立峰', '陈子昂', '顾思蕊']) {
        assert.ok(merged[name], `${name} must get a cast entry`);
    }
});

test('local small-plot seeds randomly pick worldbook characters and predict concrete likely events', () => {
    const entries = [
        { comment: '桃桃', content: '桃桃喜欢在周末午后坐在吊椅上看书。她最近偷偷学经济学，想做出一份能帮上顾宁的工作计划。' },
        { comment: '顾宁', content: '顾宁是主角。' },
        { comment: '林晚', content: '林晚害怕别人发现她欠下的人情，总是把账本藏在旧钟楼。' },
    ];
    const seeds = buildLocalSmallPlotSeeds({
        entries, castNames: ['桃桃', '林晚'], storyBible: { hooks: [] }, count: 2,
        rng: fixedRng(0.2, 0.1, 0.3, 0.7, 0.4, 0.6, 0.8, 0.9),
    });
    assert.equal(seeds.length, 2);
    assert.ok(seeds.every((s) => ['桃桃', '林晚'].includes(s.name)), 'only worldbook-named cast are picked');
    assert.ok(seeds.every((s) => s.title && s.spoiler.length >= 12 && s.lineId === `char:${s.name}`));
    assert.ok(seeds.some((s) => /桃桃|林晚/.test(s.spoiler)));
    assert.ok(seeds.every((s) => s.branchSeed && s.doneWhen));
    assert.ok(seeds.some((s) => /吊椅|经济学|账本|人情/.test(s.triggerHint)), 'worldbook clue feeds the prediction');
});
