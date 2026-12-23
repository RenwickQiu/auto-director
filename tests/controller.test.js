import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { normalizeTaste, compileTastePolicy, reconcileBehaviorDigest, textSig } from '../src/taste.js';
import { normalizeHotState, LIMITS } from '../src/schema.js';
import { needsEventRefill } from '../src/engine.js';

register('./mock-loader.mjs', import.meta.url);
const { AutoDirectorApp } = await import('../src/index.js');
const { createUI } = await import('../src/ui.js');
const { __resetMock, __getMock } = await import('./mock-adapter.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fixtureSettings(api = { baseUrl: 'https://mock.local/v1', model: 'mock-model', apiKey: 'k' }) {
    return {
        enabled: true, autoLearnTaste: false, autoExtendRoadmap: true, autoUpdateExtension: false, showChoicesBar: false,
        memorySources: { deepReadMaxChars: 24000, recentFloorsForReplan: 20 },
        api,
    };
}

function character() {
    return {
        name: '林晚', description: '旧钟楼的守门人，嘴硬，藏着钥匙被调换的秘密。', personality: '克制、嘴硬、护短',
        scenario: '午夜的旧钟楼', first_mes: '林晚挡在门前，钥匙串在指间晃了一下。', mes_example: '',
        creator_notes: '核心体验：玩家主动揭开钟楼秘密，不要写成苦主。', system_prompt: '', post_history_instructions: '',
        alternate_greetings: [], tags: ['悬疑', '钟楼'], extensions: { autoDirectorTaste: null, autoDirectorProfile: null },
    };
}

function spineFixture() {
    return {
        storyBible: {
            authorIntent: { premise: '揭开旧钟楼的钥匙秘密', tone: '微悬疑', hookSeeds: ['午夜停摆', '被调换的钥匙'] },
            summary: '玩家在林晚的阻拦下接近钟楼真相。', coreRules: ['钟楼午夜停摆'], worldFacts: ['钥匙被调换'],
            hooks: ['钟声'], relationMap: '林晚与玩家互相试探', authorNotes: '主角主动',
            voices: { 林晚: { speech: '短句', coreDrive: '守住钥匙', taboo: '不认输', contrast: '嘴硬手软' } },
        },
        arc: {
            l0: '公开旧钟楼的秘密', endgame: '午夜钟声前交出钥匙', doom: 10, act: 1, secrets: ['钥匙被调换'],
            l1: [{ id: 'a1', act: 1, goal: '试探林晚', done: false, locked: false, stale: false }],
            l2: [{ id: 'n1', text: '接近钟楼', done: false, locked: false }],
            customFit: { tropeBlend: '旧钟楼规则落到钥匙', pacingStyle: '压缩过渡', castAngle: '放大林晚反差', surpriseSlot: '保留变数', locked: false },
        },
        cast: { 林晚: { rel: 'guarded', aff: 20, guard: 85, gate: '拿到备用钥匙', voice: { speech: '短句', coreDrive: '守住钥匙', taboo: '不认输', contrast: '嘴硬手软' }, flaw: '不信外人', truth: '钥匙并非他调换' } },
        threads: [], choices: [], firstEvents: [],
        roadmap: {
            lines: [{ id: 'main', type: 'main', label: '主线' }, { id: 'char:林晚', type: 'char', label: '林晚' }],
            nodes: [
                { id: 'st1', order: 1, title: '钟楼门前', spoiler: '林晚拦住玩家', status: 'current', lineIds: ['main', 'char:林晚'], origin: 'extract', fromNodeIds: [], locked: false, stale: false, branchSeed: '', triggerHint: '钥匙串' },
                { id: 'f1', order: 2, title: '午夜的试探', spoiler: '林晚给出一个条件', status: 'forecast', lineIds: ['main', 'char:林晚'], origin: 'extract', fromNodeIds: ['st1'], locked: false, stale: false, branchSeed: 'door', triggerHint: '备用钥匙' },
            ],
        },
    };
}

function combinedFixture(extra = {}) {
    return {
        queue: [{ type: 'tease', cue: '林晚把钥匙藏在身后，先开口试探。', stop: false }],
        choices: [], threads: [], cast: {}, pendingCheck: null,
        roadmapForecast: [{ id: 'new1', order: 10, title: '钥匙的下落', spoiler: '林晚必须解释调换的钥匙。', status: 'forecast', lineIds: ['main', 'char:林晚'], fromNodeIds: ['st1'], origin: 'director', branchSeed: 'key', triggerHint: '钥匙' }],
        ...extra,
    };
}

function baseChat() {
    return [
        { is_user: true, is_system: false, mes: '我想看看钟楼。', send_date: '1', extra: {}, swipe_id: 0, swipe_info: [{}] },
        { is_user: false, is_system: false, mes: '林晚挡在门前，钥匙串晃了一下。', send_date: '2', extra: {}, swipe_id: 0, swipe_info: [{}] },
    ];
}

test('controller mock: deep read → route DAG → prepare/finalize → combined forecast update → tastePolicy actor guard', async () => {
    const mock = __resetMock({
        settings: fixtureSettings(),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' },
        worldEntries: [{ uid: 'w1', world: '旧钟楼', key: ['钟楼', '钥匙'], content: '旧钟楼在午夜停摆，钥匙被调换。', comment: '钟楼规则', constant: false, disable: false, order: 1, position: 0 }],
        chat: baseChat(),
    });
    mock.llmHandler = (req) => {
        if (req.purpose === 'spine') return JSON.stringify(spineFixture());
        if (req.purpose === 'events') return JSON.stringify({ newEvents: [] });
        if (req.purpose === 'combined') return JSON.stringify(combinedFixture());
        throw new Error('unexpected purpose ' + req.purpose);
    };
    const app = new AutoDirectorApp();
    app.start();
    assert.equal(await app.runDeepRead({ reread: false }), true);
    const spineCall = mock.calls.find((c) => c.purpose === 'spine');
    assert.ok(spineCall);
    assert.match(spineCall.prompt, /旧钟楼在午夜停摆/);
    assert.match(spineCall.prompt, /林晚挡在门前/);
    assert.ok(app.hot.roadmap.nodes.some((n) => n.title === '钟楼门前'));
    assert.ok(app.hot.roadmap.nodes.some((n) => !(n.fromNodeIds || []).length));

    assert.equal(await app.runCombined({ reason: 'test' }), true);
    const combinedCall = mock.calls.find((c) => c.purpose === 'combined');
    assert.match(combinedCall.prompt, /roadmapUpdateDue=true/);
    assert.ok(app.hot.roadmap.nodes.some((n) => n.title === '钥匙的下落'), 'combined forecast replaces unlocked forecast');
    assert.ok(app.hot.roadmap.nodes.some((n) => n.title === '钟楼门前'), 'current station survives');

    app.setCardTaste(normalizeTaste({
        tropes: [{ tag: '主动截胡', perspective: 'protagonist_active', polarity: 'prefer', status: 'confirmed' }],
        kinks: [{ tag: '主角被绿', perspective: 'protagonist_victim', polarity: 'avoid', status: 'confirmed' }],
    }), { emit: false });
    const policy = compileTastePolicy(app.cardTaste, app.settings.globalTaste);
    assert.equal(policy.activePerspective, 'protagonist_active');
    assert.equal(policy.allowActiveSteal, true);
    assert.equal(policy.forbiddenThirdParty, true);

    mock.chat.push({ is_user: true, is_system: false, mes: '我主动挡在她前面，试探她。', send_date: '3', extra: {}, swipe_id: 0, swipe_info: [{}] });
    app.prepareTurn('normal');
    assert.match(mock.actorPrompt, /【当前局势】/);
    assert.match(mock.actorPrompt, /【剧情许可与视角锁】/);
    assert.match(mock.actorPrompt, /【本轮止步】/);
    assert.match(mock.actorPrompt, /【边界】/);
    assert.match(mock.actorPrompt, /主动方锁定/);
    assert.match(mock.actorPrompt, /信息盲区/);
    assert.doesNotMatch(mock.actorPrompt, /主角被绿|protagonist_victim/);

    mock.chat.push({ is_user: false, is_system: false, mes: '林晚沉默了一拍，把钥匙串收进袖口。', send_date: '4', extra: {}, swipe_id: 0, swipe_info: [{}] });
    await app.finalizeMessage(mock.chat.length - 1, 'normal');
    assert.equal(app.lastSnapshotFloor, mock.chat.length - 1);
    assert.ok(mock.snapshots.length > 0);
    await sleep(120);
    const combinedCalls = mock.calls.filter((c) => c.purpose === 'combined');
    assert.ok(combinedCalls.length >= 2, 'autoExtendRoadmap triggers another combined update when forecast < 2');
    assert.ok(combinedCalls.some((c) => /roadmapUpdateDue=true/.test(c.prompt)), 'follow-up combined carries the roadmap update request');
});

test('controller mock: deleted/shifted behavior records re-bind by signature; swipe snapshot read prefers current swipe', async () => {
    const mock = __resetMock({
        settings: fixtureSettings(),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' },
        chat: baseChat(),
    });
    const app = new AutoDirectorApp();
    app.start();
    const snapshot = (label) => ({ v: 8, arc: { authorIntent: { premise: '', tone: '' }, l0: label, endgame: '', act: 1, l1: [], l2: [], customFit: {} }, cast: {}, roadmap: { lines: [], nodes: [] }, choices: [], optionalReplies: [] });
    const message = {
        is_user: false, is_system: false, mes: '楼层文本B', swipe_id: 1, extra: { autoDirector: snapshot('shared') },
        swipe_info: [{ extra: { autoDirector: snapshot('swipe0') } }, { extra: { autoDirector: snapshot('swipe1') } }],
    };
    assert.equal(app.floorSnapshot(message).arc.l0, 'swipe1');
    mock.cold = { behaviorDigest: [
        { turn: 1, sig: 'aa', choiceTone: 'custom', userDelta: 'x', outcome: 'y' },
        { turn: 2, sig: 'bb', choiceTone: 'custom', userDelta: 'x', outcome: 'y' },
    ], turnsSinceProfile: 2 };
    app.cold = mock.cold;
    assert.equal(app.rollbackBehaviorFrom(2), true);
    assert.deepEqual(app.cold.behaviorDigest.map((r) => r.turn), [1]);
    const shifted = reconcileBehaviorDigest({ digest: [{ turn: 1, sig: textSig('floor-x') }], turnsSinceProfile: 1, messages: [{ is_user: true, mes: 'u' }, { is_user: false, mes: 'new' }, { is_user: false, mes: 'floor-x' }] });
    assert.deepEqual(shifted.digest.map((r) => r.turn), [2]);
});

test('controller mock: four API failure states and no automatic deep-read on chat open', async () => {
    const mock = __resetMock({
        settings: fixtureSettings({ baseUrl: '', model: '', apiKey: '' }),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' }, chat: baseChat(),
    });
    const app = new AutoDirectorApp();
    app.start();
    assert.equal(mock.calls.length, 0, 'opening an old chat must not spend API tokens');
    assert.equal(app.startDeepRead(), false);
    assert.equal(app.apiError.label, '未配置独立 API');
    app.markBackgroundError({ code: 'CORS_OR_NETWORK' }, 'test');
    assert.equal(app.apiError.label, 'CORS 或网络失败');
    app.markBackgroundError({ status: 401 }, 'test');
    assert.equal(app.apiError.label, 'Key、URL 或模型错误');
    app.markBackgroundError({ name: 'BadResponse' }, 'test');
    assert.equal(app.apiError.label, '模型拒答或空 JSON');
});

test('controller mock: single-card taste has one primary store and debounced write', async () => {
    const mock = __resetMock({
        settings: fixtureSettings(), cardStoreId: 0,
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' }, chat: baseChat(),
    });
    const app = new AutoDirectorApp();
    app.start();
    app.setCardTaste(normalizeTaste({ tropes: [{ tag: '主动截胡', perspective: 'protagonist_active', polarity: 'prefer' }] }), { emit: false });
    assert.equal(app.cold.cardTaste.tropes.length, 0);
    assert.equal(mock.cardTaste, null, 'debounced');
    await sleep(700);
    assert.ok(mock.cardTaste && mock.cardTaste.tropes.length === 1);
});

test('controller mock: roadmap reroll goes through the lightweight LLM plan, not a local title swap', async () => {
    const mock = __resetMock({
        settings: fixtureSettings(),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' },
        worldEntries: [{ uid: 'w1', world: '旧钟楼', key: ['钟楼'], content: '旧钟楼在午夜停摆。', comment: '', constant: false, disable: false, order: 1, position: 0 }],
        chat: baseChat(),
    });
    mock.llmHandler = (req) => {
        if (req.purpose === 'spine') return JSON.stringify(spineFixture());
        if (req.purpose === 'events') return JSON.stringify({ newEvents: [] });
        if (req.purpose === 'roadmap') return JSON.stringify({ branchSeed: 'new-key', title: '新未来', spoiler: '新摘要' });
        throw new Error('unexpected purpose ' + req.purpose);
    };
    const app = new AutoDirectorApp();
    app.start();
    assert.equal(await app.runDeepRead({ reread: false }), true);
    assert.equal(await app.rerollRoadmapStation('f1'), true);
    const call = mock.calls.find((c) => c.purpose === 'roadmap');
    assert.ok(call);
    assert.match(call.prompt, /branchSeed/);
    assert.match(call.prompt, /已拒绝/);
    const node = app.hot.roadmap.nodes.find((n) => n.title === '新未来');
    assert.ok(node);
    assert.notEqual(node.id, 'f1');
    assert.equal(node.origin, 'reroll');
    assert.equal(app.cold.rejectedDrafts.some((d) => d.title === '午夜的试探'), true);
});

test('controller mock: interceptor is sync, type-filtered, idempotent and survives either host ordering', async () => {
    const mock = __resetMock({
        settings: fixtureSettings(),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' }, chat: baseChat(),
    });
    const app = new AutoDirectorApp();
    app.start();
    const nonce = app.generationNonce;
    app.onInterceptor('quiet');
    app.onInterceptor('impersonate');
    app.onInterceptor('first_message');
    app.onInterceptor('unknown-internal');
    app.onGenerationStarted('impersonate');
    assert.equal(app.pendingTurn, null);
    assert.equal(app.generationNonce, nonce, 'non-player generations must not advance state/counters');

    app.onInterceptor('normal');
    assert.ok(app.pendingTurn);
    const prepared = app.pendingTurn;
    app.onInterceptor('normal');
    assert.strictEqual(app.pendingTurn, prepared, 'duplicate interceptor call is a no-op');
    app.onGenerationStarted('normal');
    assert.strictEqual(app.pendingTurn, prepared, 'prepare before GENERATION_STARTED is preserved');
    assert.equal(prepared.nonce, app.generationNonce);
    app.onInterceptor('normal');
    assert.strictEqual(app.pendingTurn, prepared, 'interceptor after generation start cannot prepare twice');

    app.onGenerationStopped();
    app.onGenerationStarted('normal');
    assert.equal(app.pendingTurn, null);
    app.onInterceptor('normal');
    assert.ok(app.pendingTurn, 'host may call interceptor after GENERATION_STARTED');
    assert.equal(mock.calls.length, 0);
});

test('controller mock: ordinary success roll does not force a future rewrite; fail/crit and LLM drift do', async () => {
    const fake = {
        settings: { autoExtendRoadmap: true },
        hot: { roadmap: { nodes: [{ status: 'forecast', locked: false }, { status: 'forecast', locked: false }] }, pace: { flatStreak: 0 } },
        lastTurn: { rollOutcome: 'success' },
    };
    assert.equal(AutoDirectorApp.prototype.roadmapUpdateDue.call(fake, { profileReviewDue: false, driftDetected: false }), false);
    fake.lastTurn.rollOutcome = 'fail';
    assert.equal(AutoDirectorApp.prototype.roadmapUpdateDue.call(fake, { profileReviewDue: false, driftDetected: false }), true);
    fake.lastTurn.rollOutcome = 'crit';
    assert.equal(AutoDirectorApp.prototype.roadmapUpdateDue.call(fake, { profileReviewDue: false, driftDetected: false }), true);
    fake.lastTurn.rollOutcome = 'success';
    fake.hot.pace.flatStreak = 2;
    assert.equal(AutoDirectorApp.prototype.roadmapUpdateDue.call(fake, { profileReviewDue: false, driftDetected: false }), true);
    fake.hot.pace.flatStreak = 0;
    assert.equal(AutoDirectorApp.prototype.roadmapUpdateDue.call(fake, { profileReviewDue: true, driftDetected: false }), true);
    fake.settings.autoExtendRoadmap = false;
    assert.equal(AutoDirectorApp.prototype.roadmapUpdateDue.call(fake, { profileReviewDue: true, driftDetected: true }), false);

    const mock = __resetMock({
        settings: fixtureSettings(),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' },
        worldEntries: [{ uid: 'w1', world: '旧钟楼', key: ['钟楼'], content: '旧钟楼在午夜停摆。', comment: '', constant: false, disable: false, order: 1, position: 0 }],
        chat: baseChat(),
    });
    mock.llmHandler = (req) => {
        if (req.purpose === 'spine') return JSON.stringify(spineFixture());
        if (req.purpose === 'events') return JSON.stringify({ newEvents: [] });
        throw new Error('unexpected ' + req.purpose);
    };
    const app = new AutoDirectorApp();
    app.start();
    assert.equal(await app.runDeepRead({ reread: false }), true);
    app.hot = normalizeHotState({
        ...app.hot,
        roadmap: {
            ...app.hot.roadmap,
            nodes: [...app.hot.roadmap.nodes, { id: 'f2', order: 50, title: '第二未来', spoiler: '另一个分支', status: 'forecast', lineIds: ['main'], fromNodeIds: ['st1'], origin: 'extract', locked: false, stale: false, branchSeed: '', triggerHint: '' }],
        },
    });
    app.lastTurn = { rollOutcome: 'success' };
    assert.equal(app.roadmapUpdateDue(), false, 'success with two forecasts stays put');

    let combinedCount = 0;
    mock.llmHandler = (req) => {
        if (req.purpose === 'combined') {
            combinedCount++;
            return JSON.stringify(combinedCount === 1 ? { queue: [], choices: [], driftDetected: true } : combinedFixture({ driftDetected: false }));
        }
        if (req.purpose === 'events') return JSON.stringify({ newEvents: [] });
        throw new Error('unexpected ' + req.purpose);
    };
    const before = app.hot.roadmap.nodes.map((n) => n.title).sort();
    assert.equal(await app.runCombined({ reason: 'success-drift-test' }), true);
    const first = mock.calls.filter((c) => c.purpose === 'combined')[0];
    assert.equal(/roadmapUpdateDue=true/.test(first.prompt), false, 'ordinary success asks for no rewrite');
    assert.deepEqual(app.hot.roadmap.nodes.map((n) => n.title).sort(), before);
    await sleep(350);
    const calls = mock.calls.filter((c) => c.purpose === 'combined');
    assert.ok(calls.length >= 2, 'LLM driftDetected schedules one follow-up roadmap update');
    assert.ok(calls.some((c) => /roadmapUpdateDue=true/.test(c.prompt)));
    assert.ok(app.hot.roadmap.nodes.some((n) => n.title === '钥匙的下落'));
});

test('controller mock: legacy chat (>2 messages) does not auto deep-read after a new message', async () => {
    const chat = [...baseChat(),
        { is_user: true, is_system: false, mes: '旧聊天的第二问。', send_date: '3', extra: {}, swipe_id: 0, swipe_info: [{}] },
        { is_user: false, is_system: false, mes: '旧聊天的第二答。', send_date: '4', extra: {}, swipe_id: 0, swipe_info: [{}] },
    ];
    const mock = __resetMock({
        settings: fixtureSettings(),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' }, chat,
    });
    mock.llmHandler = () => { throw new Error('legacy chat must not call deep-read'); };
    const app = new AutoDirectorApp();
    app.start();
    app.prepareTurn('normal');
    mock.chat.push({ is_user: false, is_system: false, mes: '新回复', send_date: '5', extra: {}, swipe_id: 0, swipe_info: [{}] });
    await app.finalizeMessage(mock.chat.length - 1, 'normal');
    assert.equal(mock.calls.length, 0);
    assert.match(app.status.text, /存量旧聊天/);
});

test('controller mock: cardTaste debounce captures the old character and flushes on chat switch/unload', async () => {
    const mock = __resetMock({
        settings: fixtureSettings(), cardStoreId: 0,
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' }, chat: baseChat(),
    });
    const app = new AutoDirectorApp();
    app.start();
    app.setCardTaste(normalizeTaste({ tropes: [{ tag: '人物0偏好', perspective: 'protagonist_active', polarity: 'prefer' }] }), { emit: false });
    assert.equal(mock.cardTastes[0], undefined, 'debounced write has not fired yet');
    mock.cardStoreId = 1;
    mock.cardTaste = normalizeTaste({ tropes: [{ tag: '人物1偏好', perspective: 'protagonist_active', polarity: 'prefer' }] });
    app.hydrateFromChat({ silent: true });
    assert.equal(mock.cardTastes[0].tropes[0].tag, '人物0偏好', 'pending write keeps captured characterId and copy');
    assert.equal(app.cardTaste.tropes[0].tag, '人物1偏好', 'new card reads its own store');

    const handlers = {};
    const oldWindow = globalThis.window;
    globalThis.window = { addEventListener: (name, fn) => { handlers[name] = fn; } };
    try {
        const mock2 = __resetMock({
            settings: fixtureSettings(), cardStoreId: 0,
            characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' }, chat: baseChat(),
        });
        const app2 = new AutoDirectorApp();
        app2.start();
        assert.equal(typeof handlers.beforeunload, 'function');
        app2.setCardTaste(normalizeTaste({ tropes: [{ tag: '卸载前写入', perspective: 'protagonist_active', polarity: 'prefer' }] }), { emit: false });
        handlers.beforeunload();
        assert.equal(mock2.cardTastes[0].tropes[0].tag, '卸载前写入');
    } finally {
        globalThis.window = oldWindow;
    }
});

test('controller mock: GitHub extension update check/apply updates and reports state', async () => {
    const mock = __resetMock({
        settings: fixtureSettings(),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' }, chat: baseChat(),
        gitState: { supported: true, isUpToDate: false, currentCommitHash: 'old1234', remoteUrl: 'https://github.com/RenwickQiu/auto-director' },
        updateResult: { isUpToDate: false, shortCommitHash: 'new5678' },
    });
    const app = new AutoDirectorApp();
    app.start();
    assert.equal(await app.checkExtensionUpdate({ auto: false }), true);
    assert.equal(mock.updateCalls, 1);
    assert.match(app.updateNotice.text, /new5678/);
    assert.equal(app.updateBusy, false);

    mock.gitState = { supported: true, isUpToDate: true, currentCommitHash: 'new5678' };
    assert.equal(await app.checkExtensionUpdate({ auto: false }), false);
    assert.match(app.updateNotice.text, /已是最新版本/);
});

test('controller mock: BaiBaiBook complete public data replaces raw chat history and feeds combined/replan prompts', async () => {
    const bbs = {
        apiVersion: 1, pluginVersion: '1.3.7',
        snapshot: {
            apiVersion: 1, revision: 7, coverage: { complete: false, missingAiFloors: [4] },
            state: { time: '午夜', location: '旧钟楼' }, protagonist: { identity: '调查员' }, vars: { favor: 2 },
            items: [], plans: [], scenes: [], npcs: [{ name: '林晚', affinityInner: 1, affinityOuter: 0, affinityNote: '嘴硬' }], lifeDetails: [],
        },
        history: { apiVersion: 1, revision: 7, before: 2, coverage: { complete: false, missingAiFloors: [4] }, text: 'BBS压缩历史：玩家已经接近旧钟楼，林晚隐瞒钥匙。' },
        missingRequested: 1, missingFloors: [{ floor: 4, role: 'assistant', body: 'BBS补缺口：林晚把备用钥匙藏进袖口。' }],
    };
    const rawChat = [
        { is_user: true, is_system: false, mes: 'RAW_USER_MARKER_UNIQUE', send_date: '1', extra: {}, swipe_id: 0, swipe_info: [{}] },
        { is_user: false, is_system: false, mes: 'RAW_AI_MARKER_UNIQUE', send_date: '2', extra: {}, swipe_id: 0, swipe_info: [{}] },
    ];
    const mock = __resetMock({
        settings: fixtureSettings(),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' },
        worldEntries: [{ uid: 'w1', world: '旧钟楼', key: ['钟楼'], content: '旧钟楼在午夜停摆。', comment: '', constant: false, disable: false, order: 1, position: 0 }],
        chat: rawChat, baiBai: bbs,
    });
    mock.llmHandler = (req) => {
        if (req.purpose === 'spine') return JSON.stringify(spineFixture());
        if (req.purpose === 'events') return JSON.stringify({ newEvents: [] });
        if (req.purpose === 'combined') return JSON.stringify(combinedFixture());
        throw new Error('unexpected ' + req.purpose);
    };
    const app = new AutoDirectorApp();
    app.start();
    assert.equal(await app.runDeepRead({ reread: false }), true);
    const spineCall = mock.calls.find((c) => c.purpose === 'spine');
    assert.match(spineCall.prompt, /BBS压缩历史/);
    assert.match(spineCall.prompt, /覆盖缺口补齐/);
    assert.match(spineCall.prompt, /BBS补缺口/);
    assert.match(spineCall.prompt, /旧钟楼/);
    assert.equal(spineCall.prompt.includes('RAW_AI_MARKER_UNIQUE'), false, 'raw chat must not be re-read when BaiBaiBook history is complete');
    bbs.snapshot.coverage = { complete: true, missingAiFloors: [] };
    bbs.history.coverage = { complete: true, missingAiFloors: [] };
    assert.equal(await app.runCombined({ reason: 'bai-bai-test' }), true);
    const combinedCall = mock.calls.find((c) => c.purpose === 'combined');
    assert.match(combinedCall.prompt, /柏宝书 BaiBaiBook/);
    assert.match(combinedCall.prompt, /旧钟楼/);
    assert.match(combinedCall.prompt, /林晚/);
});

test('controller mock: explicit API save persists base/model/key and clears config error', () => {
    const mock = __resetMock({
        settings: fixtureSettings({ baseUrl: '', model: '', apiKey: '' }),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' }, chat: baseChat(),
    });
    const app = new AutoDirectorApp();
    app.start();
    app.startDeepRead();
    assert.equal(app.apiError?.kind, 'config');
    app.saveApiSettings({ baseUrl: 'https://api.example.test/v1', apiKey: 'test-key', model: 'test-model', maxTokens: 1200, timeoutMs: 45000, disableThinking: true, streaming: false });
    assert.equal(app.settings.api.baseUrl, 'https://api.example.test/v1');
    assert.equal(app.settings.api.model, 'test-model');
    assert.equal(app.settings.api.apiKey, 'test-key');
    assert.equal(app.settings.api.maxTokens, 1200);
    assert.equal(mock.settings.api.baseUrl, 'https://api.example.test/v1');
    assert.equal(mock.settings.api.apiKey, 'test-key');
    assert.equal(app.apiError, null);
    assert.match(app.status.text, /已保存/);
});

test('controller mock: custom head/tail prompts apply to director and actor, and run logs capture input/output', async () => {
    const mock = __resetMock({
        settings: fixtureSettings(),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' },
        chat: baseChat(),
    });
    mock.llmHandler = (req) => `OUT:${req.purpose}`;
    const app = new AutoDirectorApp();
    app.start();
    app.saveCustomPrompts({ head: 'HEAD_RULE', tail: 'TAIL_RULE', target: 'director' });
    const out = await app.invokeLLM({ systemPrompt: 'SYS', prompt: 'USER', purpose: 'unit' }, 'daily');
    assert.equal(out, 'OUT:unit');
    const call = mock.calls.at(-1);
    assert.match(call.systemPrompt, /^HEAD_RULE\n\nSYS/);
    assert.match(call.prompt, /^USER\n\nTAIL_RULE$/);
    const llmLog = app.cold.runLog.at(-1);
    assert.equal(llmLog.kind, 'unit');
    assert.match(llmLog.input, /HEAD_RULE/);
    assert.match(llmLog.input, /TAIL_RULE/);
    assert.equal(llmLog.output, 'OUT:unit');

    app.saveCustomPrompts({ head: 'AHEAD', tail: 'ATAIL', target: 'actor' });
    app.prepareTurn('normal');
    assert.match(mock.actorPrompt, /^AHEAD/);
    assert.match(mock.actorPrompt, /ATAIL$/);
    const actorLog = app.cold.runLog.at(-1);
    assert.equal(actorLog.kind, 'actor');
    assert.equal(actorLog.output, mock.actorPrompt);
    assert.ok(app.cold.runLog.length >= 2);
    app.clearRunLog();
    assert.equal(app.cold.runLog.length, 0);
});

test('controller mock: run logs keep full long inputs/outputs past the old 8000-char cap', async () => {
    const mock = __resetMock({
        settings: fixtureSettings(),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' },
        chat: baseChat(),
    });
    const app = new AutoDirectorApp();
    app.start();
    const longInput = 'I'.repeat(20000);
    const longOutput = 'O'.repeat(16000);
    app.appendRunLog({ kind: 'long', channel: 'test', input: longInput, output: longOutput });
    const log = app.cold.runLog.at(-1);
    assert.equal(log.input.length, 20000);
    assert.equal(log.output.length, 16000);
    assert.ok(mock.coldWrites > 0);
});

test('controller mock: deep read → random event graph → cue used on finalize → reroll ripple → downstream reroll', async () => {
    const mock = __resetMock({
        settings: fixtureSettings(),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' },
        worldEntries: [{ uid: 'w1', world: '旧钟楼', key: ['钟楼', '钥匙'], content: '旧钟楼在午夜停摆，钥匙被调换。', comment: '', constant: false, disable: false, order: 1, position: 0 }],
        chat: baseChat(),
    });
    mock.llmHandler = (req) => {
        if (req.purpose === 'spine') return JSON.stringify(spineFixture());
        if (req.purpose === 'events') return JSON.stringify({ newEvents: [] });
        if (req.purpose === 'roadmap') {
            if (req.prompt.includes('联动重骰下游')) return JSON.stringify({ seeds: [{ branchSeed: 'down', title: '下游新节点', spoiler: '下游新摘要' }], crossLinks: [] });
            return JSON.stringify({ branchSeed: 'new-key', title: '新未来', spoiler: '新摘要' });
        }
        throw new Error('unexpected purpose ' + req.purpose);
    };
    const app = new AutoDirectorApp();
    app.start();
    assert.equal(await app.runDeepRead({ reread: false }), true);
    assert.ok(app.hot.roadmap.nodes.some((n) => n.fateRoll && n.isPivot), 'bootstrap must pre-roll one fate die for each expanded character line');
    const rm = app.hot.roadmap;
    const nextRoadmap = normalizeHotState({
        ...app.hot,
        roadmap: {
            ...rm,
            nodes: [...rm.nodes,
                { id: 'f2', order: 3, title: '下游节点', spoiler: '受上游影响的节点', status: 'forecast', lineIds: ['main', 'char:林晚'], origin: 'extract', fromNodeIds: ['f1'], branchSeed: 'down-old', locked: false, stale: false },
                { id: 'unrelated', order: 4, title: '无关节点', spoiler: '不相关', status: 'forecast', lineIds: ['main'], origin: 'extract', fromNodeIds: ['st1'], branchSeed: 'other', locked: false, stale: false },
                { id: 'flock', order: 5, title: '锁定节点', spoiler: '锁定', status: 'forecast', lineIds: ['main', 'char:林晚'], origin: 'extract', fromNodeIds: ['f1'], branchSeed: 'locked', locked: true, stale: false },
            ],
            crossLinks: [{ id: 'x-ripple', fromId: 'f1', toId: 'f2', kind: 'cross', label: '联动' }],
        },
    }).roadmap;
    app.hot = app.fitHot({ ...app.hot, roadmap: nextRoadmap });
    app.cold.eventDeck = [{
        id: 'ev_rand', cat: 'bond', act: [1], hook: '林晚在旧钟楼主动试探', used: false,
        ownerChars: ['林晚'], traitAxis: 'flaw', intensity: 'high', linkTarget: 'main', tags: ['截胡'],
    }];
    const drawn = app.drawRandomEvent({ manual: true, characterName: '林晚', turn: 1, rng: () => 0.2 });
    assert.ok(drawn);
    assert.equal(drawn.card.id, 'ev_rand');
    assert.equal(drawn.graphAdded, true);
    const eventNode = app.hot.roadmap.nodes.find((n) => n.origin === 'random_event');
    assert.ok(eventNode);
    assert.ok(app.hot.roadmap.crossLinks.some((l) => l.toId === eventNode.id));
    assert.ok(app.hot.queue.some((c) => c.eventId === 'ev_rand'));
    assert.equal(app.cold.eventDeck.find((e) => e.id === 'ev_rand').used, false, 'queued event must not be consumed yet');

    app.prepareTurn('normal');
    assert.equal(app.pendingTurn.cueEventId, 'ev_rand');
    mock.chat.push({ is_user: false, is_system: false, mes: '林晚把钥匙扣在掌心，先开口试探。', send_date: '3', extra: {}, swipe_id: 0, swipe_info: [{}] });
    await app.finalizeMessage(mock.chat.length - 1, 'normal');
    assert.equal(app.cold.eventDeck.find((e) => e.id === 'ev_rand').used, true, 'event is consumed only after its cue is finalized');
    assert.ok(app.hot.antiRepeat.recentEvents.some((e) => e.id === 'ev_rand' && e.char === '林晚'));
    assert.equal(needsEventRefill(app.cold.eventDeck, { act: 1, threshold: 5, focus: 'solo' }), true, 'used event must create a refill deficit');
    assert.equal(app.maybeAutoRandomEvent({ turn: 2, rng: () => 0 }), null, 'auto event must respect the two-turn cooldown');

    assert.equal(await app.rerollRoadmapStation('f1'), true);
    assert.ok(app.hot.roadmap.nodes.some((n) => n.id === 'f2' && n.stale === true), 'downstream is stale after linked reroll');
    assert.equal(app.hot.roadmap.nodes.find((n) => n.id === 'unrelated').stale, false);
    assert.equal(app.hot.roadmap.nodes.find((n) => n.id === 'flock').stale, false);
    assert.equal(await app.rerollRoadmapDownstream(), true);
    assert.ok(app.hot.roadmap.nodes.some((n) => n.title === '下游新节点'));
    assert.equal(app.hot.roadmap.nodes.some((n) => n.id === 'f2'), false);
    assert.equal(app.hot.roadmap.nodes.some((n) => n.stale === true), false);
    assert.ok(mock.calls.some((c) => c.purpose === 'roadmap' && c.prompt.includes('联动重骰下游')));
    // Deleting the finalised turn rolls the hot anti-repeat state back to the
    // previous snapshot, so the recent-event cooldown does not leak forward.
    assert.ok(app.hot.antiRepeat.recentEvents.some((e) => e.id === 'ev_rand'));
    mock.chat.pop();
    app.onChatMutated();
    assert.equal(app.hot.antiRepeat.recentEvents.length, 0);
    assert.equal(app.hot.usedEventIds.includes('ev_rand'), false);
    assert.equal(app.cold.eventDeck.find((e) => e.id === 'ev_rand').used, false, 'deleting a turn restores an event card to unused');
    app.settings.storyTone = 'twist';
    app.hot.pace.flatStreak = 1;
    app.cold.eventDeck.push({
        id: 'ev_auto', cat: 'bond', act: [1], hook: '林晚在钟楼里被旧事逼问', used: false,
        ownerChars: ['林晚'], traitAxis: 'contrast', intensity: 'high', linkTarget: 'main', tags: ['主动'],
    });
    const auto = app.maybeAutoRandomEvent({ turn: 10, rng: () => 0.01 });
    assert.ok(auto);
    assert.equal(auto.graphAdded, true);
    assert.ok(app.hot.roadmap.nodes.some((n) => n.origin === 'random_event' && n.title.includes('林晚')));
});

test('controller mock: rerolling a fate die replaces its cross link and marks downstream nodes stale', async () => {
    const mock = __resetMock({
        settings: fixtureSettings(),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' },
        worldEntries: [{ uid: 'w1', world: '旧钟楼', key: ['钟楼', '钥匙'], content: '旧钟楼在午夜停摆，钥匙被调换。', comment: '', constant: false, disable: false, order: 1, position: 0 }],
        chat: baseChat(),
    });
    mock.llmHandler = (req) => {
        if (req.purpose === 'spine') return JSON.stringify(spineFixture());
        if (req.purpose === 'events') return JSON.stringify({ newEvents: [] });
        throw new Error('unexpected purpose ' + req.purpose);
    };
    const app = new AutoDirectorApp();
    app.start();
    assert.equal(await app.runDeepRead({ reread: false }), true);
    const source = app.hot.roadmap.nodes.find((n) => n.fateRoll && n.isPivot);
    assert.ok(source);
    const before = source.fateRoll;
    const seq = [0.1, 0.2, 0.2];
    let i = 0;
    const ok = app.rerollFateDie(source.id, { rng: () => seq[i++ % seq.length] });
    assert.equal(ok, true);
    const after = app.hot.roadmap.nodes.find((n) => n.id === source.id);
    assert.equal(after.fateRoll.d6, 2);
    assert.equal(after.fateRoll.mode, 'main');
    assert.notDeepEqual(after.fateRoll, before);
    assert.ok(app.hot.roadmap.crossLinks.some((l) => l.id === `fd_${source.id}`));
    assert.ok(app.hot.roadmap.nodes.some((n) => n.status === 'forecast' && n.stale === true), 'rerolled fate must stale its downstream');
    const beforeVibe = after.fateRoll;
    assert.equal(app.rerollVibeDie(source.id, { rng: () => (6 - 0.5) / 6 }), true);
    const afterVibe = app.hot.roadmap.nodes.find((n) => n.id === source.id).fateRoll;
    assert.equal(afterVibe.span, beforeVibe.span);
    assert.equal(afterVibe.d6, beforeVibe.d6);
    assert.equal(afterVibe.mode, beforeVibe.mode);
    assert.notEqual(afterVibe.vibe, beforeVibe.vibe);
});

test('controller mock: temporary director note outranks a queued auto event, defers it, and expires after one turn', async () => {
    const mock = __resetMock({
        settings: fixtureSettings(),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' },
        worldEntries: [{ uid: 'w1', world: '旧钟楼', key: ['钟楼', '钥匙'], content: '旧钟楼在午夜停摆，钥匙被调换。', comment: '', constant: false, disable: false, order: 1, position: 0 }],
        chat: baseChat(),
    });
    mock.llmHandler = (req) => {
        if (req.purpose === 'spine') return JSON.stringify(spineFixture());
        if (req.purpose === 'events') return JSON.stringify({ newEvents: [] });
        throw new Error('unexpected purpose ' + req.purpose);
    };
    const app = new AutoDirectorApp();
    app.start();
    assert.equal(await app.runDeepRead({ reread: false }), true);
    app.cold.eventDeck = [{
        id: 'ev_auto_q', cat: 'bond', act: [1], hook: '林晚听见门外有脚步声', used: false,
        ownerChars: ['林晚'], traitAxis: 'flaw', intensity: 'high', linkTarget: 'main', tags: [],
    }];
    app.hot = app.fitHot({
        ...app.hot,
        queue: [{ type: 'tease', cue: '林晚听见门外有脚步声', stop: false, eventId: 'ev_auto_q', manual: false }],
    });
    assert.equal(app.addDirectorNote('纸条：先别让钥匙离开她的手', 1), true);
    app.prepareTurn('normal');
    assert.ok(app.pendingTurn.dramaticPlan);
    assert.equal(app.pendingTurn.dramaticPlan.main.kind, 'director_note');
    assert.match(mock.actorPrompt, /主爆点：纸条：先别让钥匙离开她的手/);
    assert.equal(app.pendingTurn.consumedQueue, false);
    assert.ok(app.hot.queue.some((c) => c.eventId === 'ev_auto_q'), 'suppressed auto event is requeued, not lost');
    mock.chat.push({ is_user: false, is_system: false, mes: '林晚把钥匙压在掌心，没有抬头。', send_date: '3', extra: {}, swipe_id: 0, swipe_info: [{}] });
    await app.finalizeMessage(mock.chat.length - 1, 'normal');
    assert.equal(app.hot.directorNotes.length, 0, '1-turn note expires after finalization');
    assert.equal(app.cold.eventDeck.find((e) => e.id === 'ev_auto_q').used, false);
});

test('UI regression: five-character card renders full titles/theme, one detail card, true Git Graph lanes and no false merges', async () => {
    const names = ['沈曼青', '顾婉婷', '顾雅琳', '顾诗涵', '顾语汐'];
    const lines = [
        { id: 'main', type: 'main', label: '主线', color: '#e2a856' },
        ...names.map((name, i) => ({ id: `char:${name}`, type: 'char', label: name, color: ['#7aa8e8', '#e9a4c6', '#8fd3b0', '#e2c070', '#b9a4e8'][i] })),
    ];
    const preview = '完整摘要内容，必须原样显示且不能截断。';
    const nodes = [
        { id: 'm1', order: 1, title: '午后的双人游', spoiler: '', status: 'past', lineIds: ['main'], origin: 'extract', fromNodeIds: [] },
        { id: 'c1', order: 2, title: '电话成了挡箭牌', spoiler: '', status: 'past', lineIds: ['main', 'char:顾语汐'], origin: 'extract', fromNodeIds: ['m1'] },
        { id: 'cur', order: 3, title: '晚宴前的空白', spoiler: '', status: 'current', lineIds: ['main', 'char:顾语汐'], origin: 'extract', fromNodeIds: ['c1'], isPivot: true, fateRoll: { span: 4, d6: 5, mode: 'right', targetLineId: 'char:顾婉婷', kind: 'expose', vibe: 'pressure_clash' } },
        { id: 'f1', order: 4, title: '第一次违抗的试探', spoiler: '', status: 'forecast', lineIds: ['char:顾婉婷'], origin: 'extract', fromNodeIds: ['cur'] },
        { id: 'f2', order: 5, title: '门被推开的瞬间', spoiler: '', status: 'forecast', lineIds: ['char:顾雅琳'], origin: 'extract', fromNodeIds: ['cur'] },
        { id: 'f3', order: 6, title: '话术与坦白', spoiler: '', status: 'forecast', lineIds: ['char:顾诗涵'], origin: 'extract', fromNodeIds: ['cur'] },
        { id: 'f4', order: 7, title: '摊牌之后的结算', spoiler: '', status: 'forecast', lineIds: ['char:沈曼青', 'char:顾语汐'], origin: 'extract', fromNodeIds: ['f1', 'f2', 'f3'] },
    ];
    const textFields = Object.fromEntries(nodes.map((n) => [n.id, { title: n.title, spoiler: `${n.title}：${preview}`, triggerHint: `${n.title}的触发提示`, doneWhen: `${n.title}的达成条件` }]));
    const premise = '顾家独子顾宁被母亲与四位姐姐的畸形家规供养成绝对中心，姐姐们婚恋各有羁绊却仍以身相侍，玩家在掌控、禁忌与暴露风险间游走。';
    const tone = '奢靡温婉、禁忌暧昧、暗流张力、掌控快感、随时会被撞破的紧张';
    const hooks = ['开场午茶中顾婉婷借整理衣领试探，赵立峰书房门随时会开', '沈曼青用现代话术包装家规，亲自策划并监控女儿服务儿子'];
    const hot = {
        castFocus: 'ensemble',
        cast: Object.fromEntries(names.map((name) => [name, { rel: 'guarded', relRole: name === '沈曼青' ? 'elder_authority' : 'peer_ally', aff: 20, guard: 80 }])),
        arc: { authorIntent: { premise: '顾家独子顾宁被母亲与四位姐姐的畸形家', tone: '奢靡温婉、禁忌暧', hookSeeds: ['开场午茶中顾婉婷'], locked: false }, customFit: {} },
        roadmap: { lines, nodes, crossLinks: [{ id: 'x-m1-f4', fromId: 'm1', toId: 'f4', kind: 'expose', label: '暗线浮出' }] },
        directorNotes: [],
        choices: [], queue: [], threads: [],
    };
    const view = {
        hot,
        cold: { storyBible: { authorIntent: { premise, tone, hookSeeds: hooks, locked: false } }, roadmapTexts: textFields, lastRoadmapUndo: null },
        settings: { spoilerBlur: false, enabled: true, globalTaste: {}, narrativePace: 'standard', pauseRoadmap: false },
        cardTaste: {}, roadmapTexts: textFields, busyKind: null, apiError: null,
        baiBaiProgress: {
            time: '2024/6/15 16:35', location: '顾家主宅-顾宁专属楼层客厅',
            participants: ['顾宁', '顾语汐'], situation: '两人盘坐在沙发上打双人闯关游戏。',
            plans: [{ content: '父母赴慈善晚宴，十点后回来', targetTime: '当晚十点后' }],
            recent: '顾语汐把游戏手柄塞进顾宁手里，约定输者受罚。', coverage: { complete: true, missingAiFloors: [] },
        },
        characters: { characters: [{ name: '顾语汐' }], primary: { name: '顾语汐' }, isGroup: false, hasActiveChat: true },
    };
    const ui = createUI({ getView: () => view });
    const html = ui._roadmapHtml();
    assert.match(html, /午后的双人游/);
    assert.match(html, /电话成了挡箭牌/);
    assert.match(html, /门被推开的瞬间/);
    assert.match(html, /摊牌之后的结算/);
    assert.match(html, new RegExp(premise.slice(0, 30)));
    assert.match(html, /奢靡温婉、禁忌暧昧/);
    assert.match(html, /开场午茶中顾婉婷/);
    assert.doesNotMatch(html, /题材融合|节奏取舍|角色魅力|意外留白/);
    assert.doesNotMatch(html, /来自：/);
    assert.match(html, /当前剧情进度/);
    assert.match(html, /顾家主宅-顾宁专属楼层客厅/);
    assert.match(html, /在场：顾宁、顾语汐/);
    assert.match(html, /柏宝书最近记忆/);
    assert.match(html, /节点详情 · 当前正在发生/);
    assert.match(html, /当前正在发生的内容/);
    assert.match(html, /data-ad-action="regenerate-roadmap"/);
    assert.match(html, /重新生成路线图/);
    const clickTarget = (attrs) => ({ target: { closest: (sel) => sel === '[data-ad-action]' ? { getAttribute: (key) => attrs[key] ?? null } : null } });
    const render = ui._renderDrawer;
    ui._renderDrawer = () => {};
    ui._onRootClick(clickTarget({ 'data-ad-action': 'roadmap-filter', 'data-value': 'char:顾婉婷' }));
    assert.equal(ui.local.roadmapLine, 'char:顾婉婷', 'track click must read rendered data-value');
    ui._onRootClick(clickTarget({ 'data-ad-action': 'roadmap-toggle', 'data-id': 'f1' }));
    assert.equal(ui.local.roadmapOpenId, 'f1', 'node click must read rendered data-id');
    ui._onRootClick(clickTarget({ 'data-ad-action': 'roadmap-toggle', 'data-id': 'f1' }));
    assert.equal(ui.local.roadmapOpenId, 'f1', 'clicking selected node again keeps detail open');
    ui._renderDrawer = render;
    ui.local.roadmapLine = 'all';
    ui.local.roadmapOpenId = 'f1';
    const forecastHtml = ui._roadmapHtml();
    assert.match(forecastHtml, /第一次违抗的试探：完整摘要内容/, 'clicking a forecast node must show its concrete spoiler');
    assert.match(forecastHtml, /接下来预计会发生的内容/);
    ui.local.roadmapOpenId = null;
    assert.equal((html.match(/class="ad-rm-node /g) || []).length, 1, 'only one node detail card may be expanded');
    assert.match(html, /晚宴前的空白：完整摘要内容/, 'the default detail card is the current node with its full cold summary');
    assert.doesNotMatch(html, /尚未展开/);
    assert.doesNotMatch(html, /摘要已遮罩/);
    ui.local.roadmapOpenId = 'c1';
    const pastHtml = ui._roadmapHtml();
    assert.match(pastHtml, /电话成了挡箭牌：完整摘要内容/, 'selecting a past node shows its full cold summary');

    const lineById = Object.fromEntries(lines.map((l) => [l.id, l]));
    const tree = ui._roadmapTreeHtml(nodes, {
        statusLabel: { past: '已发生', current: '进行中', forecast: '预测延伸' }, lineById,
        filterLine: 'all', selectedId: 'cur', crossLinks: hot.roadmap.crossLinks, lines,
    });
    const xs = new Set([...tree.matchAll(/data-x="([-\d.]+)"/g)].map((m) => Number(m[1])));
    assert.ok(xs.size >= 3, `expected >=3 distinct node x positions, got ${[...xs]}`);
    const pk = [...tree.matchAll(/d="M ([-\d.]+) [-\d.]+ C [-\d.]+ [-\d.]+, [-\d.]+ [-\d.]+, ([-\d.]+) [-\d.]+"/g)];
    assert.ok(pk.some((m) => m[1] !== m[2]), 'expected a non-vertical Bézier edge');
    assert.match(tree, /ad-git-edge/);
    assert.match(tree, /ad-git-cross/);
    const curCard = tree.match(/<button[^>]*data-id="cur"[^>]*>[\s\S]*?<\/button>/);
    assert.ok(curCard);
    assert.doesNotMatch(curCard[0], /交汇/, 'main + single character line is not a merge');
    const mergeCard = tree.match(/<button[^>]*data-id="f4"[^>]*>[\s\S]*?<\/button>/);
    assert.ok(mergeCard);
    assert.match(mergeCard[0], /交汇/);
    view.apiError = { kind: 'timeout', label: '请求超时', message: '超过 120 秒没有收到上游响应' };
    assert.match(ui._roadmapHtml(), /请求超时/, 'deep-read failures must be visible in the roadmap, not only in logs');
});

test('old snapshot repair: cold spine log restores full titles/summaries/theme without touching cast or lanes', () => {
    __resetMock({ settings: fixtureSettings(), chat: baseChat() });
    const app = new AutoDirectorApp();
    app.cold = {
        storyBible: { authorIntent: { premise: '顾家独子顾宁被母亲与四位姐姐的畸形家规供养成绝对中心', tone: '奢靡温婉、禁忌暧昧、暗流张力', hookSeeds: ['开场午茶中顾婉婷借整理衣领试探'] } },
        roadmapTexts: {}, runLog: [{
            kind: 'spine', status: 'ok', output: JSON.stringify({
                roadmap: { nodes: [{ id: 'st2', title: '电话成了挡箭牌', spoiler: '顾语汐开免提拿弟弟当理由谢绝陈子昂。', triggerHint: '陈子昂的来电', doneWhen: '她把电话挂断并继续黏着顾宁。' }] },
            }),
        }],
    };
    app.hot = normalizeHotState({
        v: 8, castFocus: 'solo', cast: { 顾语汐: { rel: 'tangle', aff: 40, guard: 50 } },
        arc: { authorIntent: { premise: '顾家独子顾宁被母亲与四位姐姐的畸形家', tone: '奢靡温婉、禁忌暧', hookSeeds: ['开场午茶中顾婉婷'] } },
        roadmap: {
            lines: [{ id: 'main', type: 'main', label: '主线' }, { id: 'char:顾语汐', type: 'char', label: '顾语汐' }],
            nodes: [{ id: 'st2', order: 2, title: '电话成了挡箭', status: 'past', lineIds: ['char:顾语汐'], fromNodeIds: [] }],
        },
    });
    assert.equal(app.recoverRoadmapFromSpineLog(), true);
    const node = app.hot.roadmap.nodes.find((n) => n.id === 'st2');
    assert.equal(node.title, '电话成了挡箭牌');
    assert.equal(app.cold.roadmapTexts.st2.spoiler, '顾语汐开免提拿弟弟当理由谢绝陈子昂。');
    assert.equal(app.cold.roadmapTexts.st2.doneWhen, '她把电话挂断并继续黏着顾宁。');
    assert.equal(app.hot.arc.authorIntent.premise, '顾家独子顾宁被母亲与四位姐姐的畸形家规供养成绝对中心');
    assert.equal(Object.keys(app.hot.cast).length, 1, 'repair must not invent or drop cast');
    assert.equal(app.hot.roadmap.lines.length, 2);
});

test('deep read seeds father/partners/suitor cast and personal lines from worldbook + BaiBaiBook, even if spine omits them', async () => {
    const worldEntries = [
        { uid: 'w1', comment: '母亲 - 沈曼青', content: '顾宁的母亲，顾家女主人。', key: [], constant: true },
        { uid: 'w2', comment: '大姐 - 顾婉婷', content: '顾宁的大姐，赵立峰的妻子。', key: [], constant: true },
        { uid: 'w3', comment: '二姐 - 顾雅琳', content: '顾宁的二姐，钱鸿飞的妻子。', key: [], constant: true },
        { uid: 'w4', comment: '三姐 - 顾诗涵', content: '顾宁的三姐，林宇轩的女友。', key: [], constant: true },
        { uid: 'w5', comment: '四姐 - 顾语汐', content: '顾宁的四姐，黏人。', key: [], constant: true },
        { uid: 'w6', comment: '父亲 - 顾正雄', content: '顾宁的父亲，顾氏集团领袖。', key: [], constant: true },
        { uid: 'w7', comment: '外部角色 - 林宇轩 (初始状态)', content: '三姐顾诗涵的男友。', key: [], constant: true },
        { uid: 'w8', comment: '外部角色 - 钱鸿飞 (初始状态)', content: '二姐顾雅琳的丈夫。', key: [], constant: true },
        { uid: 'w9', comment: '外部角色 - 赵立峰 (初始状态)', content: '大姐顾婉婷的丈夫。', key: [], constant: true },
    ];
    const mock = __resetMock({
        settings: fixtureSettings(),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' },
        worldEntries,
        baiBai: {
            apiVersion: 1,
            snapshot: {
                coverage: { complete: true },
                npcs: [
                    { name: '陈子昂', relation: '顾语汐的系里学长，正在追求顾语汐', personality: '殷勤讨好、自我感动', important: false },
                    { name: '沈曼青', relation: '顾宁的母亲', personality: '优雅理智', important: true },
                    { name: '顾宁', relation: '主角' },
                ],
            },
        },
        chat: baseChat(),
    });
    mock.llmHandler = (req) => {
        if (req.purpose === 'spine') return JSON.stringify(spineFixture());
        if (req.purpose === 'events') return JSON.stringify({ newEvents: [] });
        throw new Error('unexpected purpose ' + req.purpose);
    };
    const app = new AutoDirectorApp();
    app.start();
    assert.equal(await app.runDeepRead({ reread: false }), true);
    const spineCall = mock.calls.find((c) => c.purpose === 'spine');
    assert.ok(spineCall);
    assert.match(spineCall.prompt, /已识别候选角色/);
    assert.match(spineCall.prompt, /沈曼青/);
    assert.match(spineCall.prompt, /林宇轩/);
    assert.match(spineCall.prompt, /陈子昂/);
    assert.equal(app.hot.castFocus, 'ensemble');
    for (const name of ['沈曼青', '顾婉婷', '顾雅琳', '顾诗涵', '顾语汐', '顾正雄', '林宇轩', '钱鸿飞', '赵立峰', '陈子昂']) {
        assert.ok(app.hot.cast[name], `missing cast ${name}`);
        assert.ok(app.hot.roadmap.lines.some((l) => l.id === `char:${name}`), `missing line ${name}`);
    }
    assert.ok(app.hot.roadmap.nodes.some((n) => (n.lineIds || []).includes('char:陈子昂')), 'suitor has a personal route node');
});

test('BaiBaiBook dynamic sync turns newly appearing npcs into cast + personal lines while respecting player/solo', () => {
    const mock = __resetMock({
        settings: fixtureSettings(),
        characters: { primary: character(), characters: [{ name: '顾语汐' }], coreCastCount: 1, playerName: '顾宁' },
        baiBai: {
            apiVersion: 1,
            snapshot: {
                coverage: { complete: true },
                npcs: [
                    { name: '陈子昂', relation: '顾语汐的学长，正在追求顾语汐', personality: '殷勤', important: false },
                    { name: '顾思蕊', relation: '顾家下一代', title: '被培养的下一代', personality: '听话', important: true },
                    { name: '顾宁', relation: '主角' },
                ],
                state: { time: '2024/6/15 16:35', location: '顾家主宅-顾宁专属楼层客厅', sceneFocus: { participants: ['顾宁', '顾语汐'], situation: '两人盘坐在沙发上打双人闯关游戏。' } },
                plans: [{ content: '父母赴慈善晚宴，十点后回来', targetTime: '当晚十点后' }],
            },
            history: { relativeText: '顾语汐把游戏手柄塞进顾宁手里，约定输者受罚。' },
        },
        chat: baseChat(),
    });
    assert.ok(mock);
    const app = new AutoDirectorApp();
    app.charInfo = { playerName: '顾宁' };
    app.hot = normalizeHotState({
        v: 8, castFocus: 'solo',
        cast: { 顾语汐: { rel: 'tangle', aff: 60, guard: 30 } },
        roadmap: {
            lines: [{ id: 'main', type: 'main', label: '主线' }, { id: 'char:顾语汐', type: 'char', label: '顾语汐' }],
            nodes: [{ id: 'st1', order: 1, title: '晚宴前的空白', status: 'current', lineIds: ['main', 'char:顾语汐'], origin: 'extract', fromNodeIds: [] }],
        },
    });
    const synced = app.syncKnownCharactersFromBaiBai(app.hot);
    assert.deepEqual(synced.added.sort(), ['陈子昂', '顾思蕊'].sort());
    assert.equal(synced.hot.castFocus, 'ensemble', 'auto mode expands when named npcs appear');
    assert.ok(synced.hot.cast['陈子昂']);
    assert.ok(synced.hot.cast['顾思蕊']);
    assert.ok(synced.hot.roadmap.lines.some((l) => l.id === 'char:陈子昂'));
    assert.ok(synced.hot.roadmap.lines.some((l) => l.id === 'char:顾思蕊'));
    assert.ok(synced.hot.roadmap.nodes.some((n) => (n.lineIds || []).includes('char:陈子昂')));
    assert.ok(!synced.hot.cast['顾宁'], 'player must not become a cast lane');
    const live = app.baiBaiProgress();
    assert.equal(live.location, '顾家主宅-顾宁专属楼层客厅');
    assert.deepEqual(live.participants, ['顾宁', '顾语汐']);
    assert.match(live.recent, /输者受罚/);
    assert.match(live.plans[0].content, /慈善晚宴/);

    app.settings.castFocusMode = 'solo';
    const strictSolo = app.syncKnownCharactersFromBaiBai(app.hot);
    assert.equal(strictSolo.added.length, 0, 'explicit solo mode is preserved');
    assert.equal(Object.keys(strictSolo.hot.cast).length, 1);
});

test('re-read adds newly identified relatives/suitor to an existing single-lane chat without clearing old cast', async () => {
    const mock = __resetMock({
        settings: fixtureSettings(),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' },
        worldEntries: [{ uid: 'w1', comment: '旧钟楼规则', content: '钟楼午夜停摆。', key: [], constant: true }],
        chat: baseChat(),
    });
    mock.llmHandler = (req) => {
        if (req.purpose === 'spine') return JSON.stringify(spineFixture());
        if (req.purpose === 'events') return JSON.stringify({ newEvents: [] });
        throw new Error('unexpected purpose ' + req.purpose);
    };
    const app = new AutoDirectorApp();
    app.start();
    assert.equal(await app.runDeepRead({ reread: false }), true);
    assert.deepEqual(Object.keys(app.hot.cast), ['林晚']);

    mock.worldEntries = [
        { uid: 'w2', comment: '母亲 - 沈曼青', content: '顾宁的母亲。', key: [], constant: true },
        { uid: 'w3', comment: '父亲 - 顾正雄', content: '顾宁的父亲。', key: [], constant: true },
    ];
    mock.baiBai = {
        apiVersion: 1,
        snapshot: {
            coverage: { complete: true },
            npcs: [{ name: '陈子昂', relation: '顾语汐的学长，正在追求顾语汐', personality: '殷勤', important: false }],
        },
    };
    assert.equal(await app.regenerateRoadmap(), true);
    for (const name of ['林晚', '沈曼青', '顾正雄', '陈子昂']) {
        assert.ok(app.hot.cast[name], `re-read must keep/add ${name}`);
        assert.ok(app.hot.roadmap.lines.some((l) => l.id === `char:${name}`), `re-read must add line ${name}`);
        assert.ok(app.hot.roadmap.nodes.some((n) => (n.lineIds || []).includes(`char:${name}`)), `re-read must add node ${name}`);
    }
    assert.equal(app.hot.castFocus, 'ensemble');
});

test('regenerate roadmap failure is visible: timeout error banner, clear status and detailed run log', async () => {
    const mock = __resetMock({
        settings: fixtureSettings(),
        characters: { primary: character(), characters: [{ name: '林晚' }], coreCastCount: 1, playerName: '你' },
        worldEntries: [{ uid: 'w1', comment: '旧钟楼规则', content: '钟楼午夜停摆。', key: [], constant: true }],
        chat: baseChat(),
    });
    mock.llmHandler = (req) => {
        if (req.purpose === 'spine') throw Object.assign(new Error('请求超时'), { name: 'TimeoutError', code: 'ETIMEDOUT', timeoutMs: 120000 });
        if (req.purpose === 'events') return JSON.stringify({ newEvents: [] });
        throw new Error('unexpected purpose ' + req.purpose);
    };
    const app = new AutoDirectorApp();
    app.start();
    assert.equal(await app.regenerateRoadmap(), false);
    assert.equal(app.apiError?.kind, 'timeout');
    assert.match(app.apiError?.message || '', /120 秒/);
    assert.match(app.status?.text || '', /生成路线图失败：请求超时/);
    assert.ok(app.hot.roadmap.nodes.some((n) => n.origin === 'local_plot'), 'API failure must still yield local worldbook small plots');
    assert.ok(app.hot.roadmap.nodes.length > 0);
    assert.match(app.status?.text || '', /随机小剧情兜底/);
    const failed = [...(app.cold.runLog || [])].reverse().find((r) => r.kind === 'spine' && r.status === 'error');
    assert.ok(failed, 'failed spine request must be logged');
    assert.ok((app.cold.runLog || []).some((r) => /开始重新生成路线图/.test(r.note || '')), 'click start must be visible in run log');
    assert.equal(failed.errorKind, 'timeout');
    assert.match(failed.error, /请求超时/);
    assert.match(failed.error, /120 秒/);
    assert.match(failed.error, /deepseek|mock-model|模型/);
});

test('run log retains failure rows when actor successes exceed the log cap', () => {
    __resetMock({ settings: fixtureSettings(), chat: baseChat() });
    const app = new AutoDirectorApp();
    app.appendRunLog({ kind: 'spine', channel: 'daily', status: 'error', error: '请求超时：测试', errorKind: 'timeout', input: 'failed-request' });
    for (let i = 0; i < LIMITS.runLog + 15; i++) {
        app.appendRunLog({ kind: 'actor', channel: 'actor', status: 'ok', input: `actor-${i}`, output: 'prompt' });
    }
    assert.ok(app.cold.runLog.length <= LIMITS.runLog);
    assert.ok(app.cold.runLog.some((r) => r.kind === 'spine' && r.status === 'error' && r.errorKind === 'timeout'), 'failure must survive actor log flood');
});

test('local small plots attach random worldbook characters to current node and link back to mainline', () => {
    __resetMock({ settings: fixtureSettings(), chat: baseChat() });
    const app = new AutoDirectorApp();
    app.settings.castFocusMode = 'auto';
    app.cold.storyBible = { authorIntent: { premise: '主角与两位女孩的日常', tone: '温和' }, summary: '两人各自藏着小心事。', hooks: [] };
    app.hot = normalizeHotState({
        v: 8, castFocus: 'ensemble',
        cast: { 桃桃: { rel: 'guarded' }, 林晚: { rel: 'guarded' } },
        arc: { l0: '日常主线', authorIntent: { premise: '主角与两位女孩的日常', tone: '温和' } },
        roadmap: {
            lines: [{ id: 'main', type: 'main', label: '主线' }, { id: 'char:桃桃', type: 'char', label: '桃桃' }, { id: 'char:林晚', type: 'char', label: '林晚' }],
            nodes: [
                { id: 'cur', order: 1, title: '当前相处', spoiler: '正在一起度过周末。', status: 'current', lineIds: ['main', 'char:桃桃'], origin: 'extract', fromNodeIds: [] },
                { id: 'next', order: 2, title: '主线继续', spoiler: '日常继续向前。', status: 'forecast', lineIds: ['main'], origin: 'extract', fromNodeIds: ['cur'] },
            ],
        },
    });
    app.hot = app.fitHot(app.hot);
    const entries = [
        { comment: '桃桃', content: '桃桃喜欢在午后吊椅上看书，最近偷偷学经济学。' },
        { comment: '林晚', content: '林晚害怕被发现旧账，把账本藏在钟楼。' },
    ];
    const res = app.applyLocalSmallPlots({ entries, count: 2, rng: () => 0.3, persist: false });
    assert.equal(res.ok, true);
    assert.equal(res.count, 2);
    const nodes = app.hot.roadmap.nodes;
    const plots = nodes.filter((n) => n.origin === 'local_plot');
    assert.equal(plots.length, 2);
    for (const p of plots) {
        assert.deepEqual(p.fromNodeIds, ['cur']);
        const text = app.cold.roadmapTexts?.[p.id] || {};
        assert.ok((p.spoiler || text.spoiler || '').length >= 12, 'small plot must contain a concrete prediction');
        assert.ok((p.triggerHint || text.triggerHint || '').includes('世界书线索'));
        assert.ok(app.hot.roadmap.crossLinks.some((l) => l.fromId === p.id && l.toId === 'next' && l.label === '回到主线'));
    }
    assert.ok(nodes.some((n) => n.id === 'next' && n.order > plots[0].order), 'mainline remains after the small plots');
});
