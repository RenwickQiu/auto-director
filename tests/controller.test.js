import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { normalizeTaste, compileTastePolicy, reconcileBehaviorDigest, textSig } from '../src/taste.js';

register('./mock-loader.mjs', import.meta.url);
const { AutoDirectorApp } = await import('../src/index.js');
const { __resetMock, __getMock } = await import('./mock-adapter.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fixtureSettings(api = { baseUrl: 'https://mock.local/v1', model: 'mock-model', apiKey: 'k' }) {
    return {
        enabled: true, autoLearnTaste: false, autoExtendRoadmap: true, showChoicesBar: false,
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
    assert.match(mock.actorPrompt, /关系站位/);
    assert.match(mock.actorPrompt, /主动介入\/截胡/);
    assert.match(mock.actorPrompt, /不把主角写成被绿/);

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
    const node = app.hot.roadmap.nodes.find((n) => n.id === 'f1');
    assert.equal(node.title, '新未来');
    assert.equal(node.origin, 'reroll');
    assert.equal(app.cold.rejectedDrafts.some((d) => d.title === '午夜的试探'), true);
});
