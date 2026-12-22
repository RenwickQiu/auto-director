/**
 * AutoDirector schema — pure JS, no host dependencies.
 * Hot snapshot v6 (<= 3.5KB) and cold chat metadata.
 */
import {
    normalizeTaste, normalizeFeedbackQueue, normalizePlayProfile, normalizeBehaviorDigest, normalizeDismissedGuesses,
    normalizeCustomFit, emptyCustomFit, normalizeDeckTilt, emptyPlayProfile,
} from './taste.js';

export const SNAPSHOT_VERSION = 8;
export const SNAPSHOT_BUDGET_BYTES = 8192;

export const ROADMAP_LIMITS = Object.freeze({ lines: 9, forecast: 8, pastHot: 6, title: 30, spoiler: 80, horizon: 3, crossLinks: 16 });
export const ROADMAP_LINE_TYPES = Object.freeze(['main', 'char', 'side']);
export const ROADMAP_STATUSES = Object.freeze(['past', 'current', 'forecast']);
export const ROADMAP_PALETTE = Object.freeze(['#7aa8e8', '#7ec49c', '#d995e8', '#e78f8f', '#8fd6d0']);

export const STAGES = ['guarded', 'probe', 'tangle', 'crack', 'commit'];
export const STAGE_INDEX = Object.freeze({ guarded: 0, probe: 1, tangle: 2, crack: 3, commit: 4 });
export const STAGE_LABELS = Object.freeze({
    guarded: '设防',
    probe: '试探',
    tangle: '拉扯',
    crack: '破防',
    commit: '交付',
});

export const THREAD_STAGES = ['plant', 'press', 'reveal'];
export const EVENT_CATS = ['main', 'bond', 'world', 'daily', 'solo', 'cross'];
export const FATE_ROLL_MODES = ['left', 'main', 'solo', 'right', 'chaos', 'solo_self', 'solo_contrast'];
export const FATE_KINDS = ['conflict', 'merge', 'expose', 'ripple'];
export const VIBE_MODES = ['warm_daily', 'banter_tension', 'pressure_clash', 'bold_escalate'];
export const REL_ROLES = ['peer_ally', 'elder_authority', 'partner_existing', 'rival_outsider'];
export const FATE_ROLL_FIELDS = ['span', 'd6', 'mode', 'targetLineId', 'kind', 'vibe'];
export const EVENT_TRAIT_AXES = ['coreDrive', 'flaw', 'contrast', 'tabooEdge', 'rel', 'memo', 'crossLine'];
export const EVENT_INTENSITIES = ['low', 'mid', 'high'];
export const DICE_DOMAINS = ['social', 'bond', 'escalate', 'external'];
export const DICE_OUTCOMES = ['crit', 'success', 'partial', 'fail'];
export const CAST_FOCUS_MODES = ['auto', 'solo', 'ensemble'];

export const LIMITS = Object.freeze({
    threads: 3,
    queue: 3,
    choicesMin: 3,
    choicesMax: 4,
    choiceLabel: 14,
    choiceText: 60,
    memoHot: 5,
    aspectsHot: 3,
    crackMax: 3,
    l2: 3,
    cast: 8,
    secrets: 6,
    l1: 16,
    scenes: 5,
    intimates: 4,
    eventDeck: 120,
    recentEvents: 6,
    blindspots: 8,
    directorNotes: 3,
    usedEventIds: 120,
    roadmapTexts: 600,
    directorChat: 20,
    archivedThreads: 20,
    coldArchive: 400,
    pastArchive: 40,
    runLog: 20,
    runLogChars: 200000,
    runLogTotal: 800000,
    switchGain: { slow: 4, balanced: 6, direct: 15 },
    affCaps: [35, 62, 82],
});

export const DEFAULT_SETTINGS = Object.freeze({
    v: 3,
    enabled: true,
    castFocusMode: 'auto',
    storyMode: 'plot',
    intimacyMode: 'balanced',
    storyTone: 'auto',
    narrativePace: 'standard',
    pauseRoadmap: false,
    romancePace: 'auto',
    showChoicesBar: false,
    showQuickReplies: false,
    diceMode: 'auto',
    diceNotify: 'silent',
    autoLearnTaste: true,
    autoExtendRoadmap: true,
    autoUpdateExtension: true,
    useBaiBaiBook: true,
    customPromptHead: '',
    customPromptTail: '',
    customPromptTarget: 'actor',
    diceAnim: true,
    redlines: [],
    bannedWords: [],
    loreFilterKeywords: [],
    api: {
        useSecondary: true,
        baseUrl: '',
        apiKey: '',
        model: '',
        maxTokens: 900,
        disableThinking: true,
        timeoutMs: 30000,
        streaming: false,
    },
    memorySources: {
        useExtPrompts: true,
        summaryLoreKeys: [],
        recentFloorsForReplan: 20,
        deepReadMaxChars: 24000,
    },
    spoilerBlur: true,
    autoPlay: false,
    maxAutoTurns: 5,
    globalTaste: { likes: [], dislikes: [], stylePref: [] },
    globalProfile: { agency: '', conflictPref: '', romancePref: '', rewardHook: '', evidenceCount: 0, source: 'inferred', evidence: {} },
    autoAnalyzeProfile: true,
});

/* ------------------------------------------------------------------ */
/* Low-level helpers                                                   */
/* ------------------------------------------------------------------ */

export function deepClone(value) {
    if (value === undefined || value === null) return value;
    return JSON.parse(JSON.stringify(value));
}

export function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function clipText(value, maxChars) {
    const chars = Array.from(String(value ?? ''));
    if (chars.length <= maxChars) return chars.join('');
    return chars.slice(0, Math.max(0, maxChars)).join('');
}

export function clampNumber(value, min, max, fallback = min) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
}

export function clampInt(value, min, max, fallback = min) {
    const n = Math.round(clampNumber(value, min, max, fallback));
    return Math.min(max, Math.max(min, n));
}

export function toBool(value, fallback = false) {
    if (value === true || value === false) return value;
    if (value === 1 || value === '1' || value === 'true') return true;
    if (value === 0 || value === '0' || value === 'false') return false;
    return fallback;
}

export function cleanString(value, maxChars = 200, fallback = '') {
    if (value === undefined || value === null) return fallback;
    const s = String(value).replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
    if (!s) return fallback;
    return clipText(s, maxChars);
}

function normalizeNewlines(value) {
    return String(value ?? '').replace(/\r\n/g, '\n').trim();
}

/** Deduplicate, optionally keep the last N, truncate each item. */
export function cleanStringArray(value, { maxItems = Infinity, maxLen = 80, keepLast = false, caseInsensitive = false } = {}) {
    const raw = Array.isArray(value) ? value : (typeof value === 'string' && value ? [value] : []);
    const seen = new Set();
    const cleaned = [];
    for (const item of raw) {
        if (item === undefined || item === null) continue;
        const s = clipText(String(item).replace(/\s+/g, ' ').trim(), maxLen);
        if (!s) continue;
        const key = caseInsensitive ? s.toLowerCase() : s;
        if (seen.has(key)) continue;
        seen.add(key);
        cleaned.push(s);
    }
    if (!Number.isFinite(maxItems)) return cleaned;
    return keepLast ? cleaned.slice(-maxItems) : cleaned.slice(0, maxItems);
}

function textLines(value, maxItems = Infinity, maxLen = 80, keepLast = false) {
    const raw = Array.isArray(value) ? value : String(value ?? '').split(/\r?\n/);
    return cleanStringArray(raw.flatMap((x) => String(x ?? '').split(/[\n,，]/)), { maxItems, maxLen, keepLast });
}

/** One entry per line; commas inside a redline are preserved. */
export function lineList(value, maxItems = Infinity, maxLen = 80) {
    const raw = Array.isArray(value) ? value : String(value ?? '').split(/\r?\n/);
    return cleanStringArray(raw.flatMap((x) => String(x ?? '').split(/\r?\n/)), { maxItems, maxLen });
}

export function hashString(str) {
    let h = 0x811c9dc5;
    const s = String(str ?? '');
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
}

/* ------------------------------------------------------------------ */
/* Normalizers                                                         */
/* ------------------------------------------------------------------ */

export function normalizeAuthorIntent(raw) {
    const r = isPlainObject(raw) ? raw : {};
    return {
        premise: cleanString(r.premise, 80, ''),
        tone: cleanString(r.tone, 40, ''),
        hookSeeds: cleanStringArray(r.hookSeeds, { maxItems: 6, maxLen: 60 }),
        locked: r.locked === true,
    };
}

export function normalizeVoice(raw) {
    const r = isPlainObject(raw) ? raw : {};
    return {
        speech: cleanString(r.speech, 80, ''),
        coreDrive: cleanString(r.coreDrive, 80, ''),
        taboo: cleanString(r.taboo, 80, ''),
        contrast: cleanString(r.contrast, 80, ''),
    };
}

export function normalizeCheck(raw) {
    if (!isPlainObject(raw)) return null;
    if (raw.enabled === false) return null;
    const domain = DICE_DOMAINS.includes(raw.domain) ? raw.domain : 'social';
    const dc = clampInt(raw.dc, 10, 90, 55);
    const label = cleanString(raw.label, 14, '');
    if (!label) return null;
    return {
        enabled: true,
        domain,
        target: cleanString(raw.target, 24, ''),
        label,
        dc,
        stakes: cleanString(raw.stakes, 80, ''),
    };
}

export function normalizeChoice(raw, index = 0) {
    if (!isPlainObject(raw)) return null;
    const label = cleanString(raw.label, LIMITS.choiceLabel, '');
    const text = cleanString(raw.text, LIMITS.choiceText, '');
    if (!label || !text) return null;
    const tone = cleanString(raw.tone, 16, 'soft');
    const id = cleanString(raw.id, 16, '') || `c${index + 1}`;
    return {
        id,
        label,
        text,
        tone,
        check: normalizeCheck(raw.check),
    };
}

export function normalizeChoices(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const labels = new Set();
    const texts = new Set();
    for (const item of raw) {
        const c = normalizeChoice(item, out.length);
        if (!c) continue;
        if (labels.has(c.label) || texts.has(c.text)) continue;
        labels.add(c.label);
        texts.add(c.text);
        out.push(c);
        if (out.length >= LIMITS.choicesMax) break;
    }
    return out;
}

export function normalizeRoll(raw) {
    if (!isPlainObject(raw)) return null;
    if (!DICE_DOMAINS.includes(raw.domain)) return null;
    if (!DICE_OUTCOMES.includes(raw.outcome)) return null;
    return {
        domain: raw.domain,
        target: cleanString(raw.target, 24, ''),
        label: cleanString(raw.label, 24, ''),
        dc: clampInt(raw.dc, 10, 90, 50),
        chance: clampInt(raw.chance, 0, 100, 0),
        roll: clampInt(raw.roll, 1, 100, 100),
        outcome: raw.outcome,
        autoPass: raw.autoPass === true,
        critThreshold: clampInt(raw.critThreshold, 5, 20, 5),
        gateCapped: raw.gateCapped === true,
    };
}

export function normalizeSceneTag(raw) {
    if (!isPlainObject(raw)) return null;
    const mode = cleanString(raw.mode, 16, '');
    const loc = cleanString(raw.loc, 32, '');
    const activity = cleanString(raw.activity, 32, '');
    const register = cleanString(raw.register, 16, '');
    if (!mode && !loc && !activity && !register) return null;
    const tag = {
        mode: mode || 'daily',
        loc,
        activity,
        register,
        intimate: raw.intimate === true || mode === 'intimate',
    };
    return tag;
}

/** Tiny per-floor feedback context: which cue/choice produced this reply. */
export function normalizeTurnMeta(raw) {
    if (!isPlainObject(raw)) return null;
    const cueType = cleanString(raw.cueType, 24, '') || null;
    const choiceTone = cleanString(raw.choiceTone, 16, '') || null;
    const choiceLabel = cleanString(raw.choiceLabel, 14, '') || null;
    const scene = normalizeSceneTag(raw.sceneTag);
    const sceneTag = scene ? { mode: scene.mode, loc: scene.loc, activity: scene.activity, register: scene.register } : null;
    if (!cueType && !choiceTone && !choiceLabel && !sceneTag) return null;
    return { cueType, choiceTone, choiceLabel, sceneTag };
}

export function normalizeIntimateTag(raw) {
    if (!isPlainObject(raw)) return null;
    const tag = {
        trigger: cleanString(raw.trigger, 48, ''),
        loc: cleanString(raw.loc, 32, ''),
        dynamic: cleanString(raw.dynamic, 48, ''),
        pace: cleanString(raw.pace, 32, ''),
        emotionShift: cleanString(raw.emotionShift, 80, ''),
        afterglow: cleanString(raw.afterglow, 80, ''),
    };
    if (!tag.emotionShift && !tag.afterglow && !tag.trigger) return null;
    return tag;
}

function normalizeRecentScenes(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const item of raw) {
        const t = normalizeSceneTag(item);
        if (!t || (!t.loc && !t.activity)) continue;
        const sig = `${t.mode}|${t.loc}|${t.activity}|${t.register}`;
        if (seen.has(sig)) continue;
        seen.add(sig);
        out.push({ mode: t.mode, loc: t.loc, activity: t.activity, register: t.register });
    }
    return out.slice(-LIMITS.scenes);
}

function normalizeRecentIntimates(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const item of raw) {
        const t = normalizeIntimateTag(item);
        if (!t) continue;
        const sig = `${t.trigger}|${t.loc}|${t.dynamic}|${t.afterglow}`;
        if (seen.has(sig)) continue;
        seen.add(sig);
        out.push(t);
    }
    return out.slice(-LIMITS.intimates);
}

function normalizeRecentEvents(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
        if (!isPlainObject(item)) continue;
        const id = cleanString(item.id, 24, '');
        const char = cleanString(item.char, 24, '');
        const axis = cleanString(item.axis, 24, '');
        const turn = clampInt(item.turn, 0, 999999, 0);
        if (!id && !char) continue;
        out.push({ id, char, axis, turn });
    }
    return out.slice(-LIMITS.recentEvents);
}

export function normalizeCastEntry(name, raw) {
    const r = isPlainObject(raw) ? raw : {};
    return {
        rel: STAGES.includes(r.rel) ? r.rel : 'guarded',
        relRole: REL_ROLES.includes(r.relRole) ? r.relRole : 'peer_ally',
        aff: clampInt(r.aff, 0, 100, 20),
        guard: clampInt(r.guard, 0, 100, 80),
        gate: cleanString(r.gate, 90, ''),
        gateMet: r.gateMet === true,
        voice: normalizeVoice(r.voice),
        flaw: cleanString(r.flaw, 80, ''),
        crack: clampInt(r.crack, 0, LIMITS.crackMax, 0),
        truth: cleanString(r.truth, 140, ''),
        actorMask: cleanString(r.actorMask, 80, ''),
        vibe: cleanString(r.vibe, 24, ''),
        memo: cleanStringArray(r.memo, { maxItems: LIMITS.memoHot, maxLen: 12, keepLast: true }),
        aspects: cleanStringArray(r.aspects, { maxItems: LIMITS.aspectsHot, maxLen: 24, keepLast: true }),
    };
}

export function defaultCastEntry(name = '') {
    return normalizeCastEntry(name, {});
}

export function normalizeL1Node(raw, index = 0) {
    if (!isPlainObject(raw)) return null;
    return {
        id: cleanString(raw.id, 12, '') || `a${index + 1}`,
        act: clampInt(raw.act, 1, 4, 1),
        goal: cleanString(raw.goal, 120, ''),
        done: raw.done === true,
        locked: raw.locked === true,
        stale: raw.stale === true,
    };
}

export function normalizeL2Node(raw, index = 0) {
    if (!isPlainObject(raw)) return null;
    const text = cleanString(raw.text, 100, '');
    if (!text) return null;
    return {
        id: cleanString(raw.id, 12, '') || `n${index + 1}`,
        text,
        done: raw.done === true,
        locked: raw.locked === true,
    };
}

export function normalizeThread(raw, index = 0) {
    if (!isPlainObject(raw)) return null;
    const note = cleanString(raw.note, 90, '');
    if (!note) return null;
    return {
        id: cleanString(raw.id, 12, '') || `t${index + 1}`,
        act: clampInt(raw.act, 1, 4, 1),
        stage: THREAD_STAGES.includes(raw.stage) ? raw.stage : 'plant',
        ttl: clampInt(raw.ttl, 0, 6, 3),
        note,
    };
}

export function normalizeCue(raw) {
    if (typeof raw === 'string') {
        const cue = cleanString(raw, 200, '');
        return cue ? { type: 'tease', cue, stop: false } : null;
    }
    if (!isPlainObject(raw)) return null;
    const cue = cleanString(raw.cue, 200, '');
    if (!cue) return null;
    const allowed = ['tease', 'brake', 'anti_rush', 'compress', 'daily_echo', 'world_hook', 'twist', 'solo_spark'];
    const out = {
        type: allowed.includes(raw.type) ? raw.type : 'tease',
        cue,
        stop: raw.stop === true,
        eventId: cleanString(raw.eventId, 24, ''),
    };
    if (raw.manual === true) out.manual = true;
    if (['low', 'mid', 'high'].includes(raw.intensity)) out.intensity = raw.intensity;
    return out;
}

export function normalizeEventCard(raw) {
    if (!isPlainObject(raw)) return null;
    const cat = EVENT_CATS.includes(raw.cat) ? raw.cat : 'main';
    const hook = cleanString(raw.hook, 160, '');
    if (!hook) return null;
    let acts = Array.isArray(raw.act) ? raw.act : [raw.act];
    acts = [...new Set(acts.map((x) => clampInt(x, 1, 4, 1)))].sort((a, b) => a - b);
    if (!acts.length) acts = [1];
    const id = cleanString(raw.id, 24, '') || `ev_${cat}_${hashString(hook)}`;
    const owners = cleanStringArray(
        (Array.isArray(raw.ownerChars) ? raw.ownerChars : [raw.ownerChars])
            .flatMap((x) => String(x ?? '').split(/[,，、]/)),
        { maxItems: 4, maxLen: 24 },
    );
    const traitAxis = EVENT_TRAIT_AXES.includes(raw.traitAxis) ? raw.traitAxis : '';
    return {
        id,
        cat,
        act: acts,
        tags: cleanStringArray(raw.tags, { maxItems: 5, maxLen: 16 }),
        hook,
        used: raw.used === true,
        ownerChars: owners,
        traitAxis,
        intensity: EVENT_INTENSITIES.includes(raw.intensity) ? raw.intensity : 'mid',
        linkTarget: cleanString(raw.linkTarget, 24, ''),
    };
}

export function defaultHotState() {
    return normalizeHotState({});
}

/**
 * Normalize a hot snapshot. Never mutates input. Enforces hard caps.
 */
/* ------------------------------------------------------------------ */
/* v8 subway roadmap (pure JS; legacy arc.l1/l2 remain as internal     */
/* compatibility timeline, but the visible route is roadmap)           */
/* ------------------------------------------------------------------ */

function normalizeRoadmapLine(raw, index) {
    if (!isPlainObject(raw)) return null;
    const id = cleanString(raw.id, 32, '') || (index === 0 ? 'main' : `line${index + 1}`);
    const type = ROADMAP_LINE_TYPES.includes(raw.type) ? raw.type : (id === 'main' ? 'main' : 'side');
    const label = cleanString(raw.label, 24, type === 'main' ? '主线' : type === 'char' ? '角色线' : '支线');
    if (!label) return null;
    const line = { id, type, label, color: cleanString(raw.color, 16, type === 'main' ? '#e2a856' : ROADMAP_PALETTE[index % ROADMAP_PALETTE.length]) || '#e2a856' };
    if (['dormant', 'exited'].includes(raw.lifecycle)) line.lifecycle = raw.lifecycle;
    return line;
}

function normalizeFateRoll(raw) {
    if (!isPlainObject(raw)) return null;
    const span = clampInt(raw.span, 1, 4, 0);
    const d6 = clampInt(raw.d6, 1, 6, 0);
    if (!span || !d6) return null;
    const mode = FATE_ROLL_MODES.includes(raw.mode) ? raw.mode : 'solo';
    return {
        span,
        d6,
        mode,
        targetLineId: cleanString(raw.targetLineId, 32, ''),
        kind: FATE_KINDS.includes(raw.kind) ? raw.kind : '',
        vibe: VIBE_MODES.includes(raw.vibe) ? raw.vibe : '',
    };
}

function normalizeRoadmapNode(raw, index, lineIds) {
    if (!isPlainObject(raw)) return null;
    const sourceIds = Array.isArray(raw.fromNodeIds) ? raw.fromNodeIds : (Array.isArray(raw.from) ? raw.from : (raw.parentId ?? raw.parent ? [raw.parentId ?? raw.parent] : []));
    const fromNodeIds = [...new Set(sourceIds.map((x) => cleanString(x, 16, '')).filter(Boolean))];
    const id = cleanString(raw.id, 16, '') || `st${index + 1}`;
    const title = cleanString(raw.title, ROADMAP_LIMITS.title, '');
    const spoiler = cleanString(raw.spoiler, ROADMAP_LIMITS.spoiler, '');
    if (!title && !spoiler) return null;
    const status = ROADMAP_STATUSES.includes(raw.status) ? raw.status : 'forecast';
    let nodeLines = Array.isArray(raw.lineIds) ? raw.lineIds.map((x) => cleanString(x, 32, '')).filter(Boolean) : [];
    nodeLines = [...new Set(nodeLines)].filter((x) => lineIds.has(x));
    if (!nodeLines.length) nodeLines = ['main'];
    const node = {
        id,
        order: clampInt(raw.order, 1, 9999, index + 1),
        title: title || '未命名节点',
        spoiler,
        status,
        lineIds: nodeLines,
        origin: cleanString(raw.origin, 16, 'auto') || 'auto',
        fromNodeIds,
        locked: raw.locked === true,
        stale: raw.stale === true,
        branchSeed: cleanString(raw.branchSeed, 40, ''),
        triggerHint: cleanString(raw.triggerHint, 80, ''),
        rippleReason: raw.stale === true ? cleanString(raw.rippleReason, 80, '') : '',
    };
    if (raw.isPivot === true) node.isPivot = true;
    const fateRoll = normalizeFateRoll(raw.fateRoll);
    if (fateRoll) node.fateRoll = fateRoll;
    const doneWhen = typeof raw.doneWhen === 'string' ? cleanString(raw.doneWhen, 80, '') : '';
    if (doneWhen) node.doneWhen = doneWhen;
    if (raw.doneWhenMet === true || raw.doneWhen === true || raw.done === true) node.doneWhenMet = true;
    if (raw.stay !== undefined) {
        const stay = clampInt(raw.stay, 0, 99, 0);
        if (stay > 0) node.stay = stay;
    }
    if (raw.fateSuspended === true) node.fateSuspended = true;
    if (raw.bypassed === true) node.bypassed = true;
    return node;
}

function normalizeCrossLinks(rawLinks, nodesById) {
    if (!Array.isArray(rawLinks) || !nodesById.size) return [];
    const out = [];
    const seenIds = new Set();
    const seenPairs = new Set();
    for (const raw of rawLinks) {
        if (!isPlainObject(raw)) continue;
        const fromId = cleanString(raw.fromId, 16, '');
        const toId = cleanString(raw.toId, 16, '');
        const from = nodesById.get(fromId);
        const to = nodesById.get(toId);
        if (!from || !to || fromId === toId) continue;
        // Keep the layer order as the DAG topological order. Cross-links can
        // only point forward, so they cannot introduce a cycle.
        if (from.order >= to.order) continue;
        const pair = `${fromId}|${toId}`;
        if (seenPairs.has(pair)) continue;
        let id = cleanString(raw.id, 32, '') || `x_${fromId}_${toId}`;
        while (seenIds.has(id)) id = `${id}_${out.length + 1}`;
        seenIds.add(id);
        seenPairs.add(pair);
        const link = {
            id,
            fromId,
            toId,
            kind: cleanString(raw.kind, 24, 'cross') || 'cross',
            label: cleanString(raw.label, 24, ''),
        };
        const boundary = cleanString(raw.boundary, 24, '');
        if (boundary) link.boundary = boundary;
        out.push(link);
        if (out.length >= ROADMAP_LIMITS.crossLinks) break;
    }
    return out;
}

function generatedRoadmapLines(cast) {
    const lines = [{ id: 'main', type: 'main', label: '主线', color: '#e2a856' }];
    for (const [name] of Object.entries(isPlainObject(cast) ? cast : {})) {
        if (lines.length >= ROADMAP_LIMITS.lines) break;
        lines.push({ id: `char:${name}`, type: 'char', label: cleanString(name, 24, name), color: ROADMAP_PALETTE[(lines.length - 1) % ROADMAP_PALETTE.length] });
    }
    if (lines.length < ROADMAP_LIMITS.lines) lines.push({ id: 'side:1', type: 'side', label: '支线', color: '#7ec49c' });
    return lines;
}

function generatedRoadmapNodes(arc) {
    const a = isPlainObject(arc) ? arc : {};
    const act = clampInt(a.act, 1, 4, 1);
    const nodes = [];
    const l1 = Array.isArray(a.l1) ? a.l1 : [];
    const l2 = Array.isArray(a.l2) ? a.l2 : [];
    const add = (title, spoiler, status, lineIds, origin = 'auto', triggerHint = '') => {
        const n = cleanString(title, ROADMAP_LIMITS.title, '');
        if (!n) return;
        nodes.push({
            id: `st${nodes.length + 1}`, order: nodes.length + 1, title: n,
            spoiler: cleanString(spoiler, ROADMAP_LIMITS.spoiler, n), status,
            lineIds: lineIds.length ? lineIds : ['main'], origin, locked: status === 'past', stale: false,
            branchSeed: '', triggerHint: cleanString(triggerHint, 80, ''),
        });
    };
    const castLines = (Array.isArray(a.__castLines) ? a.__castLines : []).slice(0, 3);
    const transfer = (idx) => castLines.length ? ['main', castLines[idx % castLines.length]] : ['main'];
    l1.forEach((n, i) => {
        const done = n?.done === true || (Number(n?.act) || act) < act;
        add(n?.goal || '', n?.goal || '', done ? 'past' : 'forecast', transfer(i), 'auto', done ? '已发生' : '');
    });
    l2.forEach((n, i) => {
        const done = n?.done === true;
        add(n?.text || '', n?.text || '', done ? 'past' : 'forecast', transfer(i + l1.length), 'auto', done ? '已发生' : '');
    });
    // A vertical 2~4-station rolling horizon. If the legacy timeline is short,
    // fill with neutral future seeds (never fabricated past facts).
    const placeholders = ['未解的交汇', '意外的代价', '隐秘的筹码', '突然逼近的旧账'];
    const forecastCount = () => nodes.filter((n) => n.status === 'forecast').length;
    let p = 0;
    while (nodes.length && forecastCount() < 2) {
        add(placeholders[p % placeholders.length], placeholders[p % placeholders.length], 'forecast', ['main'], 'auto', '待展开');
        p++;
        if (p > placeholders.length * 2) break;
    }
    // Only the first non-past station is current.
    const firstOpen = nodes.find((n) => n.status === 'forecast');
    if (firstOpen) firstOpen.status = 'current';
    return nodes.map((n, i) => ({ ...n, order: i + 1, id: `st${i + 1}` }));
}

/** Normalize a v8 extraction-produced roadmap. No fallback generation: an
 * unextracted chat has no route at all until worldbook/card/chat history has
 * actually been read by the director. */
export function normalizeRoadmap(raw, { cast = {}, arc = null } = {}) {
    const r = isPlainObject(raw) ? raw : {};
    let lines = Array.isArray(r.lines) ? r.lines.map(normalizeRoadmapLine).filter(Boolean) : [];
    const seenLineIds = new Set();
    lines = lines.filter((l) => (seenLineIds.has(l.id) ? false : (seenLineIds.add(l.id), true))).slice(0, ROADMAP_LIMITS.lines);

    let nodes;
    if (Array.isArray(r.nodes) && r.nodes.length) {
        nodes = r.nodes.map((n, i) => normalizeRoadmapNode(n, i, seenLineIds)).filter(Boolean);
    } else {
        nodes = [];
    }
    if (nodes.length && !seenLineIds.has('main')) {
        lines.unshift({ id: 'main', type: 'main', label: '主线', color: '#e2a856' });
        seenLineIds.add('main');
    }
    const seenNodeIds = new Set();
    nodes = nodes.sort((a, b) => a.order - b.order).map((n, i) => {
        let id = n.id;
        while (seenNodeIds.has(id)) id = `${n.id}_${i}`;
        seenNodeIds.add(id);
        return { ...n, id, order: i + 1 };
    });
    // At most one current.
    let currentSeen = false;
    nodes = nodes.map((n) => {
        if (n.status !== 'current') return n;
        if (!currentSeen) { currentSeen = true; return n; }
        return { ...n, status: 'forecast' };
    });
    // Keep all past nodes here so the controller can archive overflow BEFORE the
    // hot snapshot is cropped. fitSnapshot enforces the 6-node hot ceiling.
    const past = nodes.filter((n) => n.status === 'past');
    const openAll = nodes.filter((n) => n.status !== 'past');
    const required = [];
    for (const line of lines.filter((l) => l.type === 'char')) {
        const first = openAll.find((n) => (n.lineIds || []).includes(line.id));
        if (first && !required.includes(first)) required.push(first);
    }
    const head = [...new Set([
        ...openAll.filter((n) => n.status === 'current'),
        ...openAll.filter((n) => n.locked),
        ...required,
    ])];
    const rest = openAll.filter((n) => !head.includes(n));
    // Every character line gets at least one open station before generic future
    // stations compete for the forecast slots.
    const open = [...head, ...rest].slice(0, ROADMAP_LIMITS.forecast + 1);
    nodes = [...past, ...open].sort((a, b) => a.order - b.order).map((n, i) => ({ ...n, order: i + 1 }));
    // DAG edges: multi-source merges are first-class. Only earlier stations can
    // be sources, which also guarantees acyclicity and a stable topological order.
    const byId = new Map(nodes.map((n) => [n.id, n]));
    nodes = nodes.map((n) => ({
        ...n,
        fromNodeIds: [...new Set((n.fromNodeIds || []).filter((id) => id !== n.id && byId.has(id) && byId.get(id).order < n.order))],
    }));
    const crossLinks = normalizeCrossLinks(r.crossLinks, byId);
    return {
        lines,
        nodes,
        crossLinks,
        autoExtendedAt: Number.isFinite(Number(r.autoExtendedAt)) ? Number(r.autoExtendedAt) : 0,
        horizonCount: clampInt(r.horizonCount, 2, 4, ROADMAP_LIMITS.horizon),
    };
}

/** After extraction only: guarantee a branch line/starting station for every
 * core character. This is never called for an unextracted chat. */
export function ensureCharacterRoutes(roadmapRaw, castNames = []) {
    const rm = normalizeRoadmap(roadmapRaw);
    const names = [...new Set((Array.isArray(castNames) ? castNames : []).map((n) => cleanString(n, 24, '')).filter(Boolean))].slice(0, LIMITS.cast);
    if (!names.length && !rm.nodes.length) return rm;
    const lines = rm.lines.map((l) => ({ ...l }));
    let nextOrder = rm.nodes.reduce((m, n) => Math.max(m, n.order), 0) + 1;
    const nodes = rm.nodes.map((n) => ({ ...n }));
    for (const name of names) {
        const lineId = `char:${name}`;
        if (!lines.some((l) => l.id === lineId) && lines.length < ROADMAP_LIMITS.lines) {
            lines.push({ id: lineId, type: 'char', label: name, color: ROADMAP_PALETTE[(lines.length) % ROADMAP_PALETTE.length] });
        }
    }
    let root = nodes.find((n) => !(n.fromNodeIds || []).length) || nodes.find((n) => n.status === 'current') || nodes.find((n) => n.status === 'past') || null;
    if (!nodes.length && (lines.length || names.length)) {
        // A single root station, then one branch per character. The branch stations
        // are forecasts (not fabricated past facts) and will be fleshed out by
        // subsequent director calls.
        const rootId = 'st1';
        nodes.push({
            id: rootId, order: 1, title: '故事起点', spoiler: '从原卡开场与已发生记录出发', status: 'current',
            lineIds: ['main'], origin: 'placeholder', fromNodeIds: [], locked: false, stale: false, branchSeed: '', triggerHint: '',
        });
        root = nodes[0];
        nextOrder = 2;
    }
    for (const name of names) {
        const lineId = `char:${name}`;
        if (!lines.some((l) => l.id === lineId)) continue;
        if (nodes.some((n) => (n.lineIds || []).includes(lineId))) continue;
        // Attach the branch to the current root/current node so the DAG remains connected.
        const fromNodeIds = root?.id ? [root.id] : [];
        nodes.push({
            id: `st${nextOrder}`, order: nextOrder, title: `${name}·路线起点`,
            spoiler: `等待${name}的路线在剧情中展开`, status: 'forecast', lineIds: ['main', lineId],
            origin: 'placeholder', fromNodeIds, locked: false, stale: false, branchSeed: '', triggerHint: '',
        });
        nextOrder++;
    }
    return normalizeRoadmap({ ...rm, lines, nodes });
}

/** Replace unlocked forecast nodes from a director/reroll plan. Past/current/
 * locked nodes and all historical facts stay intact. */
export function applyRoadmapForecastPlan({ roadmap, nodes, crossLinks = undefined, source = 'director' } = {}) {
    const rm = normalizeRoadmap(roadmap);
    if (!Array.isArray(nodes) || !nodes.length) return { ok: false, reason: 'empty', roadmap: rm };
    const protectedNodes = rm.nodes.filter((n) => n.status !== 'forecast' || n.locked);
    const oldForecast = rm.nodes.filter((n) => n.status === 'forecast' && !n.locked);
    const protectedIds = new Set(protectedNodes.map((n) => n.id));
    const fallbackSource = [...protectedNodes].reverse().find((n) => n.status === 'current')?.id
        || [...protectedNodes].reverse().find((n) => n.status === 'past')?.id
        || protectedNodes[0]?.id || '';
    const usedIncomingIds = new Set(rm.nodes.map((n) => n.id));
    const idMap = new Map();
    for (const rawN of nodes) {
        if (!isPlainObject(rawN)) continue;
        const rawId = cleanString(rawN.id, 16, '');
        if (!rawId) continue;
        if (usedIncomingIds.has(rawId)) {
            const fresh = freshRoadmapNodeId({ nodes: [...rm.nodes, ...[...idMap.values()].map((id) => ({ id }))] }, Date.now() + idMap.size);
            idMap.set(rawId, fresh);
            usedIncomingIds.add(fresh);
        } else {
            usedIncomingIds.add(rawId);
        }
    }
    const incomingFinalIds = new Set(nodes.filter(isPlainObject).map((n) => {
        const rawId = cleanString(n.id, 16, '');
        return idMap.get(rawId) || rawId;
    }).filter(Boolean));
    const incoming = nodes.map((rawN) => {
        if (!isPlainObject(rawN)) return null;
        const rawId = cleanString(rawN.id, 16, '');
        const srcIds = (Array.isArray(rawN.fromNodeIds) ? rawN.fromNodeIds : (Array.isArray(rawN.from) ? rawN.from : []))
            .map((x) => idMap.get(cleanString(x, 16, '')) || cleanString(x, 16, '')).filter(Boolean);
        const kept = srcIds.filter((id) => protectedIds.has(id) || incomingFinalIds.has(id));
        return {
            ...rawN,
            id: idMap.get(rawId) || rawId || rawN.id,
            status: 'forecast',
            origin: source,
            fromNodeIds: kept.length ? kept : (fallbackSource ? [fallbackSource] : []),
            locked: false,
        };
    }).filter(Boolean);
    if (!incoming.length) return { ok: false, reason: 'empty', roadmap: rm };
    let combined = [...protectedNodes, ...incoming];
    const incomingLinks = Array.isArray(crossLinks) ? crossLinks.map((l) => ({
        ...l,
        fromId: idMap.get(cleanString(l?.fromId, 16, '')) || l?.fromId,
        toId: idMap.get(cleanString(l?.toId, 16, '')) || l?.toId,
    })) : null;
    const baseLinks = incomingLinks
        ? [...(rm.crossLinks || []).filter((l) => protectedIds.has(l.fromId) && protectedIds.has(l.toId)), ...incomingLinks]
        : (rm.crossLinks || []);
    let next = normalizeRoadmap({ ...rm, nodes: combined, crossLinks: baseLinks });
    // Fill the minimum horizon from old forecasts only if the plan came back too short.
    let forecastCount = next.nodes.filter((n) => n.status === 'forecast').length;
    if (forecastCount < 2 && oldForecast.length) {
        const existingTitles = new Set(next.nodes.map((n) => n.title));
        const fill = oldForecast.filter((n) => !existingTitles.has(n.title));
        if (fill.length) next = normalizeRoadmap({ ...rm, nodes: [...next.nodes, ...fill], crossLinks: next.crossLinks });
    }
    return { ok: true, roadmap: next, replaced: oldForecast.length, added: incoming.length };
}

/** Split old past nodes out before normalization (controller writes them to cold.pastArchive). */
export function archiveRoadmapPast(rawRoadmap) {
    const r = isPlainObject(rawRoadmap) ? rawRoadmap : {};
    const rawNodes = Array.isArray(r.nodes) ? r.nodes : [];
    const sorted = [...rawNodes].sort((a, b) => Number(a?.order || 0) - Number(b?.order || 0));
    const past = sorted.filter((n) => n?.status === 'past');
    const removed = past.slice(0, Math.max(0, past.length - ROADMAP_LIMITS.pastHot));
    if (!removed.length) return { roadmap: r, archived: [] };
    const removedSet = new Set(removed);
    return {
        roadmap: { ...r, nodes: rawNodes.filter((n) => !removedSet.has(n)) },
        archived: removed.map((n) => ({
            id: cleanString(n.id, 16, ''), title: cleanString(n.title, ROADMAP_LIMITS.title, ''), spoiler: cleanString(n.spoiler, ROADMAP_LIMITS.spoiler, ''),
            status: 'past', lineIds: Array.isArray(n.lineIds) ? n.lineIds.map((x) => cleanString(x, 32, '')).filter(Boolean) : ['main'],
            origin: cleanString(n.origin, 16, 'auto'), locked: n.locked === true, stale: false, branchSeed: '', triggerHint: cleanString(n.triggerHint, 80, ''),
        })),
    };
}

export function roadmapForecastCount(roadmap) {
    const rm = normalizeRoadmap(roadmap);
    return rm.nodes.filter((n) => n.status === 'forecast').length;
}

export function shouldExtendRoadmap(roadmap, { driftDetected = false } = {}) {
    return driftDetected || roadmapForecastCount(roadmap) < 2;
}

export function makeRoadmapUndo(roadmap, now = Date.now()) {
    return { before: deepClone(normalizeRoadmap(roadmap)), at: Number(now) || Date.now() };
}

export function undoRoadmap({ roadmap, undo } = {}) {
    if (!isPlainObject(undo) || !isPlainObject(undo.before)) return { ok: false, reason: 'no-undo', roadmap: normalizeRoadmap(roadmap) };
    return { ok: true, roadmap: normalizeRoadmap(undo.before) };
}

function seedParts(seed, fallbackTitle) {
    if (typeof seed === 'string') return { key: cleanString(seed, 40, ''), title: cleanString(seed, ROADMAP_LIMITS.title, fallbackTitle), hint: cleanString(seed, ROADMAP_LIMITS.spoiler, fallbackTitle) };
    const s = isPlainObject(seed) ? seed : {};
    const title = cleanString(s.title ?? s.label ?? s.text, ROADMAP_LIMITS.title, fallbackTitle);
    const lineIds = Array.isArray(s.lineIds) ? [...new Set(s.lineIds.map((x) => cleanString(x, 32, '')).filter(Boolean))] : null;
    const fromNodeIds = Array.isArray(s.fromNodeIds) ? [...new Set(s.fromNodeIds.map((x) => cleanString(x, 16, '')).filter(Boolean))] : null;
    return {
        key: cleanString(s.key ?? s.id ?? title, 40, ''),
        title, hint: cleanString(s.hint ?? s.spoiler ?? s.note ?? title, ROADMAP_LIMITS.spoiler, title),
        lineIds, fromNodeIds,
    };
}

function freshRoadmapNodeId(rm, now = Date.now()) {
    const used = new Set((rm.nodes || []).map((n) => n.id));
    const base = Number(now) || Date.now();
    for (let i = 0; i < 10000; i++) {
        const id = (`r${base.toString(36)}${i ? i.toString(36) : ''}`).slice(-16);
        if (!used.has(id)) return id;
    }
    return `r${Math.random().toString(36).slice(2, 10)}`.slice(0, 16);
}

function roadmapAdjacency(rm) {
    const forward = new Map();
    const reverse = new Map();
    for (const n of rm.nodes || []) {
        forward.set(n.id, new Set());
        reverse.set(n.id, new Set());
    }
    const addEdge = (fromId, toId) => {
        if (!fromId || !toId || fromId === toId) return;
        if (!forward.has(fromId) || !forward.has(toId)) return;
        forward.get(fromId).add(toId);
        reverse.get(toId).add(fromId);
    };
    for (const n of rm.nodes || []) for (const fromId of n.fromNodeIds || []) addEdge(fromId, n.id);
    for (const link of rm.crossLinks || []) addEdge(link.fromId, link.toId);
    return { forward, reverse };
}

function remapRoadmapNodeIds(rm, idMap) {
    if (!idMap.size) return normalizeRoadmap(rm);
    const nodes = (rm.nodes || []).map((n) => ({
        ...n,
        id: idMap.get(n.id) || n.id,
        fromNodeIds: (n.fromNodeIds || []).map((id) => idMap.get(id) || id),
    }));
    const crossLinks = (rm.crossLinks || []).map((l) => ({
        ...l,
        fromId: idMap.get(l.fromId) || l.fromId,
        toId: idMap.get(l.toId) || l.toId,
    }));
    return normalizeRoadmap({ ...rm, nodes, crossLinks });
}

/** Reroll one forecast station. Past/current/locked nodes are immutable. */
export function rerollRoadmapNode({ roadmap, nodeId, seed, crossLinks = undefined, now = Date.now() } = {}) {
    const rm = normalizeRoadmap(roadmap);
    const idx = rm.nodes.findIndex((n) => n.id === nodeId);
    const target = idx >= 0 ? rm.nodes[idx] : null;
    if (!target) return { ok: false, reason: 'not-found', roadmap: rm };
    if (target.status !== 'forecast') return { ok: false, reason: 'protected-status', roadmap: rm };
    if (target.locked) return { ok: false, reason: 'locked', roadmap: rm };
    const part = seedParts(seed, '新的变数');
    if (part.key && part.key === target.branchSeed) return { ok: false, reason: 'same-seed', roadmap: rm };
    const rejected = { id: target.id, title: target.title, spoiler: target.spoiler, at: Number(now) || Date.now() };
    const oldId = target.id;
    const newId = freshRoadmapNodeId(rm, now);
    const { forward } = roadmapAdjacency(rm);
    const downstream = new Set();
    const stack = [oldId];
    while (stack.length) {
        const id = stack.pop();
        for (const child of forward.get(id) || []) {
            if (downstream.has(child) || child === oldId) continue;
            downstream.add(child);
            stack.push(child);
        }
    }
    const nodes = rm.nodes.map((n) => {
        let next = n;
        if (n.id === oldId) {
            next = {
                ...next,
                id: newId,
                title: part.title,
                spoiler: part.hint,
                branchSeed: part.key || part.title,
                origin: 'reroll',
                stale: false,
                rippleReason: '',
                lineIds: part.lineIds?.length ? part.lineIds : n.lineIds,
                fromNodeIds: part.fromNodeIds ? part.fromNodeIds : n.fromNodeIds,
            };
        } else if (downstream.has(n.id) && n.status === 'forecast' && !n.locked) {
            next = { ...next, stale: true, rippleReason: '上游节点已重骰' };
        }
        if ((next.fromNodeIds || []).includes(oldId)) {
            next = { ...next, fromNodeIds: next.fromNodeIds.map((id) => id === oldId ? newId : id) };
        }
        return next;
    });
    const linksInput = Array.isArray(crossLinks) ? crossLinks : (rm.crossLinks || []);
    const nextCrossLinks = linksInput.map((l) => ({
        ...l,
        fromId: l.fromId === oldId ? newId : l.fromId,
        toId: l.toId === oldId ? newId : l.toId,
    }));
    return { ok: true, roadmap: normalizeRoadmap({ ...rm, nodes, crossLinks: nextCrossLinks }), rejected, nodeId: newId, previousNodeId: oldId };
}

/** Reroll the unlocked forecast segment. Past/current/locked are preserved. */
export function rerollRoadmapFuture({ roadmap, seeds = [], crossLinks = undefined, now = Date.now(), onlyStale = false } = {}) {
    const rm = normalizeRoadmap(roadmap);
    const targets = rm.nodes.filter((n) => n.status === 'forecast' && !n.locked && (!onlyStale || n.stale));
    if (!targets.length) return { ok: false, reason: onlyStale ? 'no-stale' : 'no-forecast', roadmap: rm, rejected: [] };
    const pool = (Array.isArray(seeds) ? seeds : [seeds]).filter(Boolean);
    if (!pool.length) return { ok: false, reason: 'no-seeds', roadmap: rm, rejected: [] };
    const rejected = [];
    const used = new Map();
    const idMap = new Map();
    for (const n of targets) idMap.set(n.id, freshRoadmapNodeId(rm, now + idMap.size));
    const replaced = new Map();
    targets.forEach((n, index) => {
        const start = used.get(n.id) || (index) % pool.length;
        let picked = null;
        for (let k = 0; k < pool.length; k++) {
            const candidate = seedParts(pool[(start + k) % pool.length], '新的变数');
            if (candidate.key !== n.branchSeed) { picked = candidate; used.set(n.id, start + k + 1); break; }
        }
        if (!picked) picked = seedParts(pool[start % pool.length], '新的变数');
        rejected.push({ id: n.id, title: n.title, spoiler: n.spoiler, at: Number(now) || Date.now() });
        replaced.set(n.id, {
            ...n,
            id: idMap.get(n.id),
            title: picked.title,
            spoiler: picked.hint,
            branchSeed: picked.key || picked.title,
            origin: 'reroll',
            stale: false,
            rippleReason: '',
            lineIds: picked.lineIds?.length ? picked.lineIds : n.lineIds,
            fromNodeIds: picked.fromNodeIds ? picked.fromNodeIds : n.fromNodeIds,
        });
    });
    const nodes = rm.nodes.map((n) => {
        const base = replaced.get(n.id) || n;
        const mappedFrom = (base.fromNodeIds || []).map((id) => idMap.get(id) || id);
        return { ...base, fromNodeIds: mappedFrom };
    });
    const linksInput = Array.isArray(crossLinks) ? crossLinks : (rm.crossLinks || []);
    const nextCrossLinks = linksInput.map((l) => ({
        ...l,
        fromId: idMap.get(l.fromId) || l.fromId,
        toId: idMap.get(l.toId) || l.toId,
    }));
    // Replaced nodes keep their old edges remapped above; all non-targets remain intact.
    return { ok: true, roadmap: normalizeRoadmap({ ...rm, nodes, crossLinks: nextCrossLinks }), rejected };
}

export function normalizeBlindspots(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const ids = new Set();
    for (let i = 0; i < raw.length && out.length < LIMITS.blindspots; i++) {
        const item = raw[i];
        if (!isPlainObject(item)) continue;
        const fact = cleanString(item.fact, 100, '');
        if (!fact) continue;
        let id = cleanString(item.id, 24, '') || `b${i + 1}`;
        while (ids.has(id)) id = `${id}_${out.length + 1}`;
        ids.add(id);
        const knownBy = cleanStringArray(item.knownBy, { maxItems: 6, maxLen: 24 });
        const blindTo = cleanStringArray(item.blindTo, { maxItems: 6, maxLen: 24 });
        const knownSet = new Set(knownBy);
        out.push({ id, fact, knownBy, blindTo: blindTo.filter((n) => !knownSet.has(n)) });
    }
    return out;
}

export function normalizeDirectorNotes(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const ids = new Set();
    for (let i = 0; i < raw.length; i++) {
        const item = raw[i];
        if (!isPlainObject(item) && typeof item !== 'string') continue;
        const text = cleanString(typeof item === 'string' ? item : item.text, 160, '');
        if (!text) continue;
        let id = cleanString(isPlainObject(item) ? item.id : '', 24, '') || `note${i + 1}`;
        while (ids.has(id)) id = `${id}_${out.length + 1}`;
        ids.add(id);
        const ttl = clampInt(isPlainObject(item) ? item.ttl : 1, 1, 3, 1);
        out.push({ id, text, ttl });
    }
    return out.slice(-LIMITS.directorNotes);
}

export function normalizeUsedEventIds(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const value of raw) {
        const id = cleanString(value, 24, '');
        if (!id || seen.has(id)) continue;
        seen.add(id);
        out.push(id);
    }
    return out.slice(-LIMITS.usedEventIds);
}

export function normalizeHotState(raw) {
    const r = isPlainObject(raw) ? raw : {};
    const p = isPlainObject(r.pace) ? r.pace : {};
    const a = isPlainObject(r.arc) ? r.arc : {};

    const cast = {};
    if (isPlainObject(r.cast)) {
        for (const [rawName, entry] of Object.entries(r.cast)) {
            const name = cleanString(rawName, 24, '');
            if (!name) continue;
            cast[name] = normalizeCastEntry(name, entry);
            if (Object.keys(cast).length >= LIMITS.cast) break;
        }
    }

    let l1 = Array.isArray(a.l1) ? a.l1.map((n, i) => normalizeL1Node(n, i)).filter(Boolean) : [];
    l1 = l1.filter((n) => n.goal).slice(0, LIMITS.l1);
    const seenL1 = new Set();
    l1 = l1.map((n, i) => {
        let id = n.id;
        while (seenL1.has(id)) id = `${n.id}_${i}`;
        seenL1.add(id);
        return { ...n, id };
    });

    let l2 = Array.isArray(a.l2) ? a.l2.map((n, i) => normalizeL2Node(n, i)).filter(Boolean) : [];
    l2 = l2.slice(0, LIMITS.l2);
    const seenL2 = new Set();
    l2 = l2.map((n, i) => {
        let id = n.id;
        while (seenL2.has(id)) id = `${n.id}_${i}`;
        seenL2.add(id);
        return { ...n, id };
    });

    let threads = Array.isArray(r.threads) ? r.threads.map((t, i) => normalizeThread(t, i)).filter(Boolean) : [];
    threads = threads.slice(0, LIMITS.threads);

    let queue = Array.isArray(r.queue) ? r.queue.map(normalizeCue).filter(Boolean) : [];
    queue = queue.slice(0, LIMITS.queue);

    const choices = normalizeChoices(r.choices).slice(0, LIMITS.choicesMax);

    const ar = isPlainObject(r.antiRepeat) ? r.antiRepeat : {};

    return {
        v: SNAPSHOT_VERSION,
        castFocus: r.castFocus === 'ensemble' ? 'ensemble' : 'solo',
        pace: {
            tension: clampInt(p.tension, 0, 100, 35),
            heat: clampInt(p.heat, 0, 100, 20),
            cooldown: clampInt(p.cooldown, 0, 3, 0),
            flatStreak: clampInt(p.flatStreak, 0, 20, 0),
            intimateRest: clampInt(p.intimateRest, 0, 2, 0),
        },
        arc: {
            authorIntent: normalizeAuthorIntent(a.authorIntent),
            l0: cleanString(a.l0, 120, ''),
            endgame: cleanString(a.endgame, 120, ''),
            doom: clampInt(a.doom, 0, 100, 10),
            act: clampInt(a.act, 1, 4, 1),
            secrets: cleanStringArray(a.secrets, { maxItems: LIMITS.secrets, maxLen: 120 }),
            l1,
            l2,
            customFit: normalizeCustomFit(a.customFit),
        },
        cast,
        roadmap: normalizeRoadmap(r.roadmap, {
            cast,
            arc: { l1, l2, act: clampInt(a.act, 1, 4, 1) },
        }),
        antiRepeat: {
            recentScenes: normalizeRecentScenes(ar.recentScenes),
            recentIntimate: normalizeRecentIntimates(ar.recentIntimate),
            recentEvents: normalizeRecentEvents(ar.recentEvents),
        },
        blindspots: normalizeBlindspots(r.blindspots),
        directorNotes: normalizeDirectorNotes(r.directorNotes),
        usedEventIds: normalizeUsedEventIds(r.usedEventIds),
        threads,
        queue,
        choices,
        optionalReplies: cleanStringArray(r.optionalReplies, { maxItems: 4, maxLen: 40 }),
        pendingCheck: normalizeCheck(r.pendingCheck),
        lastRoll: normalizeRoll(r.lastRoll),
        turn: normalizeTurnMeta(r.turn),
        offscreen: cleanString(r.offscreen, 120, ''),
        wish: cleanString(r.wish, 120, ''),
    };
}

export function defaultColdState() {
    return normalizeColdState({});
}

export function normalizeStoryBible(raw) {
    if (!isPlainObject(raw)) return null;
    const ai = normalizeAuthorIntent(raw.authorIntent);
    const summary = cleanString(raw.summary, 1200, '');
    const coreRules = cleanStringArray(raw.coreRules, { maxItems: 8, maxLen: 120 });
    const worldFacts = cleanStringArray(raw.worldFacts, { maxItems: 14, maxLen: 120 });
    const hooks = cleanStringArray(raw.hooks, { maxItems: 8, maxLen: 80 });
    const relationMap = cleanString(raw.relationMap, 600, '');
    const authorNotes = cleanString(raw.authorNotes, 900, '');
    if (!ai.premise && !summary && !coreRules.length && !worldFacts.length && !hooks.length) return null;
    return {
        authorIntent: ai,
        summary,
        coreRules,
        worldFacts,
        hooks,
        relationMap,
        authorNotes,
        voices: isPlainObject(raw.voices) ? Object.fromEntries(Object.entries(raw.voices).slice(0, 12).map(([k, v]) => [cleanString(k, 24, ''), normalizeVoice(v)])) : {},
        sourceHash: cleanString(raw.sourceHash, 80, ''),
        chunkCount: clampInt(raw.chunkCount, 1, 20, 1),
        fallback: raw.fallback === true,
        updatedAt: clampInt(raw.updatedAt, 0, 8.64e15, 0),
    };
}

function normalizeChatMessages(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
        if (!isPlainObject(item)) continue;
        if (!['user', 'assistant'].includes(item.role)) continue;
        const content = cleanString(item.content, 6000, '');
        if (!content) continue;
        const msg = { role: item.role, content };
        if (Array.isArray(item.patches)) msg.patches = item.patches.slice(0, 20);
        if (item.applied === true) msg.applied = true;
        if (Array.isArray(item.rejected)) msg.rejected = item.rejected.slice(0, 20);
        if (item.undo === true) msg.undo = true;
        out.push(msg);
    }
    return out.slice(-LIMITS.directorChat);
}

function normalizeColdArchive(raw) {
    if (!isPlainObject(raw)) return {};
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
        const name = cleanString(k, 24, '');
        if (!name) continue;
        const arr = cleanStringArray(v, { maxItems: LIMITS.coldArchive, maxLen: 40 });
        if (arr.length) out[name] = arr;
        if (Object.keys(out).length >= 20) break;
    }
    return out;
}

function normalizeRoadmapArchive(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.map((n, i) => {
        if (!isPlainObject(n)) return null;
        const status = ROADMAP_STATUSES.includes(n.status) ? n.status : 'past';
        return {
            id: cleanString(n.id, 16, '') || `arc${i + 1}`,
            order: clampInt(n.order, 1, 9999, i + 1),
            title: cleanString(n.title, ROADMAP_LIMITS.title, ''),
            spoiler: cleanString(n.spoiler, ROADMAP_LIMITS.spoiler, ''),
            status,
            lineIds: Array.isArray(n.lineIds) ? n.lineIds.map((x) => cleanString(x, 32, '')).filter(Boolean).slice(0, 4) : ['main'],
            origin: cleanString(n.origin, 16, 'auto'),
            locked: n.locked === true,
            stale: false,
            branchSeed: cleanString(n.branchSeed, 40, ''),
            triggerHint: cleanString(n.triggerHint, 80, ''),
        };
    }).filter((n) => n && n.title).slice(-40);
}

function normalizeRejectedDrafts(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.map((d, i) => (isPlainObject(d) ? {
        id: cleanString(d.id, 16, '') || `rej${i + 1}`,
        title: cleanString(d.title, ROADMAP_LIMITS.title, ''),
        spoiler: cleanString(d.spoiler, ROADMAP_LIMITS.spoiler, ''),
        at: Number(d.at) || 0,
    } : null)).filter((d) => d && (d.title || d.spoiler)).slice(-5);
}

function normalizeRunLog(raw) {
    if (!Array.isArray(raw)) return [];
    const rows = raw.filter(isPlainObject).map((r, i) => ({
        id: cleanString(r.id, 48, '') || `log${i}`,
        at: Number.isFinite(Number(r.at)) ? Number(r.at) : 0,
        kind: cleanString(r.kind, 48, 'llm'),
        channel: cleanString(r.channel, 24, ''),
        status: ['ok', 'error', 'stale', 'info'].includes(r.status) ? r.status : 'ok',
        durationMs: clampInt(r.durationMs, 0, 3600000, 0),
        input: clipText(String(r.input ?? '').replace(/\r\n/g, '\n'), LIMITS.runLogChars),
        output: clipText(String(r.output ?? '').replace(/\r\n/g, '\n'), LIMITS.runLogChars),
        error: clipText(String(r.error ?? '').replace(/\r\n/g, '\n'), 500),
    })).filter((r) => r.input || r.output || r.error).slice(-LIMITS.runLog);
    let total = rows.reduce((n, r) => n + r.input.length + r.output.length + r.error.length, 0);
    while (rows.length > 1 && total > LIMITS.runLogTotal) {
        const removed = rows.shift();
        total -= removed.input.length + removed.output.length + removed.error.length;
    }
    return rows;
}

function normalizeRoadmapTexts(raw) {
    if (!isPlainObject(raw)) return {};
    const out = {};
    for (const [rawId, value] of Object.entries(raw)) {
        if (Object.keys(out).length >= LIMITS.roadmapTexts) break;
        const id = cleanString(rawId, 16, '');
        if (!id || !isPlainObject(value)) continue;
        const spoiler = cleanString(value.spoiler, ROADMAP_LIMITS.spoiler, '');
        const triggerHint = cleanString(value.triggerHint, ROADMAP_LIMITS.spoiler, '');
        if (spoiler || triggerHint) out[id] = { spoiler, triggerHint };
    }
    return out;
}

export function normalizeColdState(raw) {
    const r = isPlainObject(raw) ? raw : {};
    let deck = Array.isArray(r.eventDeck) ? r.eventDeck.map(normalizeEventCard).filter(Boolean) : [];
    const seenIds = new Set();
    deck = deck.filter((card) => {
        if (seenIds.has(card.id)) return false;
        seenIds.add(card.id);
        return true;
    }).slice(0, LIMITS.eventDeck);

    let undo = null;
    if (isPlainObject(r.lastPatchUndo) && isPlainObject(r.lastPatchUndo.hot)) {
        undo = {
            hot: normalizeHotState(r.lastPatchUndo.hot),
            eventDeck: Array.isArray(r.lastPatchUndo.eventDeck) ? r.lastPatchUndo.eventDeck.map(normalizeEventCard).filter(Boolean).slice(0, LIMITS.eventDeck) : [],
        };
    }

    const worldIndex = isPlainObject(r.worldIndex) ? {
        text: cleanString(r.worldIndex.text, 6000, ''),
        hash: cleanString(r.worldIndex.hash, 80, ''),
        chars: clampInt(r.worldIndex.chars, 0, 100000, 0),
        included: clampInt(r.worldIndex.included, 0, 10000, 0),
        filtered: clampInt(r.worldIndex.filtered, 0, 10000, 0),
    } : null;

    return {
        version: 4,
        storyBible: normalizeStoryBible(r.storyBible),
        worldIndex,
        pastArchive: normalizeRoadmapArchive(r.pastArchive),
        rejectedDrafts: normalizeRejectedDrafts(r.rejectedDrafts),
        lastRoadmapUndo: isPlainObject(r.lastRoadmapUndo) && isPlainObject(r.lastRoadmapUndo.before)
            ? { before: normalizeRoadmap(r.lastRoadmapUndo.before), at: Number(r.lastRoadmapUndo.at) || 0 }
            : null,
        eventDeck: deck,
        roadmapTexts: normalizeRoadmapTexts(r.roadmapTexts),
        coldMemo: normalizeColdArchive(r.coldMemo),
        coldAspects: normalizeColdArchive(r.coldAspects),
        sceneHistory: normalizeRecentScenes(r.sceneHistory).slice(-30),
        intimateHistory: normalizeRecentIntimates(r.intimateHistory).slice(-20),
        archivedThreads: Array.isArray(r.archivedThreads) ? r.archivedThreads.map((t, i) => normalizeThread(t, i)).filter(Boolean).slice(-LIMITS.archivedThreads) : [],
        directorChat: normalizeChatMessages(r.directorChat),
        lastPatchUndo: undo,
        cardTaste: normalizeTaste(r.cardTaste),
        feedbackQueue: normalizeFeedbackQueue(r.feedbackQueue),
        behaviorDigest: normalizeBehaviorDigest(r.behaviorDigest),
        turnsSinceProfile: clampInt(r.turnsSinceProfile ?? r.turnsSinceLearn, 0, 999, 0),
        turnsSinceLearn: clampInt(r.turnsSinceLearn ?? r.turnsSinceProfile, 0, 999, 0),
        dismissedGuesses: normalizeDismissedGuesses(r.dismissedGuesses),
        cardProfile: normalizePlayProfile(r.cardProfile),
        deckTilt: normalizeDeckTilt(r.deckTilt),
        runLog: normalizeRunLog(r.runLog),
    };
}

export function normalizeSettings(raw) {
    const r = isPlainObject(raw) ? raw : {};
    const d = DEFAULT_SETTINGS;
    const api = isPlainObject(r.api) ? r.api : {};
    const memory = isPlainObject(r.memorySources) ? r.memorySources : {};
    const storyTone = ['auto', 'daily', 'twist', 'chaos'].includes(r.storyTone) ? r.storyTone : d.storyTone;
    const narrativePace = ['slow_cook', 'standard', 'chaos'].includes(r.narrativePace) ? r.narrativePace : d.narrativePace;
    const pauseRoadmap = r.pauseRoadmap === true || r.pauseMainPlot === true;
    const romancePace = ['auto', 'slow', 'balanced', 'direct'].includes(r.romancePace) ? r.romancePace : d.romancePace;
    const storyFromTone = { daily: 'daily', twist: 'plot', chaos: 'tease' }[storyTone];
    const paceFromRomance = romancePace === 'auto' ? null : romancePace;
    const storyMode = ['daily', 'plot', 'tease'].includes(r.storyMode) ? r.storyMode : (storyFromTone || d.storyMode);
    const intimacyMode = ['slow', 'balanced', 'direct'].includes(r.intimacyMode) ? r.intimacyMode : (paceFromRomance || d.intimacyMode);
    const showQuickReplies = typeof r.showQuickReplies === 'boolean' ? r.showQuickReplies : d.showQuickReplies;
    // Use "direct" to pick trust gain caps below via helper; kept as setting, not runtime.
    return {
        v: 3,
        enabled: r.enabled !== false,
        castFocusMode: CAST_FOCUS_MODES.includes(r.castFocusMode) ? r.castFocusMode : d.castFocusMode,
        storyMode,
        intimacyMode,
        storyTone,
        narrativePace,
        pauseRoadmap,
        romancePace,
        showChoicesBar: showQuickReplies || r.showChoicesBar === true,
        showQuickReplies,
        diceMode: ['auto', 'always', 'off'].includes(r.diceMode) ? r.diceMode : d.diceMode,
        diceNotify: ['silent', 'pop', 'off'].includes(r.diceNotify) ? r.diceNotify : d.diceNotify,
        autoLearnTaste: r.autoLearnTaste !== false,
        autoExtendRoadmap: r.autoExtendRoadmap !== false,
        autoUpdateExtension: r.autoUpdateExtension !== false,
        useBaiBaiBook: r.useBaiBaiBook !== false,
        autoAnalyzeProfile: r.autoAnalyzeProfile !== false,
        customPromptHead: cleanString(r.customPromptHead, 8000, ''),
        customPromptTail: cleanString(r.customPromptTail, 8000, ''),
        customPromptTarget: ['actor', 'director', 'both'].includes(r.customPromptTarget) ? r.customPromptTarget : (d.customPromptTarget || 'actor'),
        diceAnim: r.diceAnim !== false,
        redlines: lineList(r.redlines, 60, 80),
        bannedWords: textLines(r.bannedWords, 100, 40),
        loreFilterKeywords: textLines(r.loreFilterKeywords, 50, 40),
        api: {
            // AutoDirector always uses its own OpenAI-compatible API now; it must
            // never silently fall back to the SillyTavern main API.
            useSecondary: true,
            baseUrl: cleanString(api.baseUrl, 500, ''),
            apiKey: cleanString(api.apiKey, 500, ''),
            model: cleanString(api.model, 120, ''),
            maxTokens: clampInt(api.maxTokens, 100, 8000, d.api.maxTokens),
            disableThinking: api.disableThinking !== false,
            timeoutMs: clampInt(api.timeoutMs, 3000, 180000, d.api.timeoutMs),
            streaming: api.streaming === true,
        },
        memorySources: {
            useExtPrompts: memory.useExtPrompts !== false,
            summaryLoreKeys: textLines(memory.summaryLoreKeys, 40, 80),
            recentFloorsForReplan: clampInt(memory.recentFloorsForReplan, 2, 80, d.memorySources.recentFloorsForReplan),
            deepReadMaxChars: clampInt(memory.deepReadMaxChars, 2000, 120000, d.memorySources.deepReadMaxChars),
        },
        spoilerBlur: r.spoilerBlur !== false,
        autoPlay: r.autoPlay === true,
        maxAutoTurns: clampInt(r.maxAutoTurns, 1, 5, 5),
        globalTaste: normalizeTaste(r.globalTaste),
        globalProfile: normalizePlayProfile(r.globalProfile),
        autoAnalyzeProfile: r.autoAnalyzeProfile !== false,
    };
}

/* ------------------------------------------------------------------ */
/* Snapshot byte budget                                                */
/* ------------------------------------------------------------------ */

const _encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

export function snapshotBytes(value) {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    if (_encoder) return _encoder.encode(text).length;
    let n = 0;
    for (const ch of text) {
        const cp = ch.codePointAt(0) || 0;
        n += cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
    }
    return n;
}

function short(value, n) {
    return clipText(String(value ?? ''), n);
}

function castSqueeze(state, { voice = 28, mask = 24, vibe = 16, gate = 44, flaw = 40, truth = 50, memo = 2, aspects = 1 } = {}) {
    for (const c of Object.values(state.cast)) {
        c.voice = {
            speech: short(c.voice.speech, voice),
            coreDrive: short(c.voice.coreDrive, voice),
            taboo: short(c.voice.taboo, voice),
            contrast: short(c.voice.contrast, voice),
        };
        c.actorMask = short(c.actorMask, mask);
        c.vibe = short(c.vibe, vibe);
        c.gate = short(c.gate, gate);
        c.flaw = short(c.flaw, flaw);
        c.truth = short(c.truth, truth);
        if (memo === 0) c.memo = [];
        else if (c.memo.length > memo) c.memo = c.memo.slice(-memo);
        if (aspects === 0) c.aspects = [];
        else if (c.aspects.length > aspects) c.aspects = c.aspects.slice(-aspects);
    }
}

function choicesSqueeze(state, { count = 4, label = 12, text = 42, checkLabel = 10, stakes = 36 } = {}) {
    const keepChecks = state.choices.some((c) => c.check);
    state.choices = state.choices.slice(0, count).map((c) => ({
        ...c,
        label: short(c.label, label),
        text: short(c.text, text),
        check: c.check ? {
            ...c.check,
            label: short(c.check.label, checkLabel),
            stakes: short(c.check.stakes, stakes),
        } : null,
    })).filter((c) => c.label && c.text);
    if (!keepChecks) state.choices = state.choices.map((c) => ({ ...c, check: null }));
}

/**
 * Fit a snapshot within the byte budget. Trims decorative/optional detail first,
 * then progressively compresses all strings. Hard constraints (caps) stay intact.
 */
function roadmapSqueeze(state, { title = 30, spoiler = 80, past = 6, forecast = 4, label = 24, links = ROADMAP_LIMITS.crossLinks, hint = 32, linkLabel = label } = {}) {
    const rm = state.roadmap;
    if (!rm || !Array.isArray(rm.nodes)) return;
    rm.crossLinks = (rm.crossLinks || []).slice(0, links).map((l) => ({ ...l, label: short(l.label, Math.max(0, Math.min(24, linkLabel))) }));
    const pastNodes = rm.nodes.filter((n) => n.status === 'past').slice(-past);
    const openAll = rm.nodes.filter((n) => n.status !== 'past');
    const required = [];
    for (const line of rm.lines.filter((l) => l.type === 'char')) {
        const first = openAll.find((n) => (n.lineIds || []).includes(line.id));
        if (first && !required.includes(first)) required.push(first);
    }
    const head = [...new Set([...openAll.filter((n) => n.status === 'current'), ...openAll.filter((n) => n.locked), ...required])];
    const rest = openAll.filter((n) => !head.includes(n));
    const openNodes = [...head, ...rest].slice(0, Math.max(forecast + 1, head.length));
    rm.lines = rm.lines.slice(0, ROADMAP_LIMITS.lines).map((l) => ({ ...l, label: short(l.label, label) }));
    rm.nodes = [...pastNodes, ...openNodes].sort((a, b) => a.order - b.order).map((n, i) => ({
        ...n,
        order: i + 1,
        title: short(n.title, title),
        spoiler: short(n.spoiler, spoiler),
        branchSeed: short(n.branchSeed, 24),
        triggerHint: short(n.triggerHint, hint),
        rippleReason: n.stale ? short(n.rippleReason, 40) : '',
    }));
    const keptIds = new Set(rm.nodes.map((n) => n.id));
    rm.crossLinks = (rm.crossLinks || [])
        .filter((l) => keptIds.has(l.fromId) && keptIds.has(l.toId))
        .slice(0, links)
        .map((l) => ({ ...l, label: short(l.label, Math.max(0, Math.min(24, linkLabel))) }));
}

export function fitSnapshot(raw, budgetBytes = SNAPSHOT_BUDGET_BYTES) {
    const state = normalizeHotState(raw);
    // Hot ceiling: archive-before-trim is the controller's job; fit only enforces
    // the per-message ceiling so a message can never carry unbroken history.
    const pastNodes = state.roadmap.nodes.filter((n) => n.status === 'past').slice(-ROADMAP_LIMITS.pastHot);
    const restNodes = state.roadmap.nodes.filter((n) => n.status !== 'past');
    state.roadmap = normalizeRoadmap({ ...state.roadmap, nodes: [...pastNodes, ...restNodes] });
    if (snapshotBytes(state) <= budgetBytes) return state;

    // Tier 1 — shorten text aggressively without dropping lanes, cast, queue,
    // recent event cooldown, or roadmap topology.
    castSqueeze(state, { voice: 3, mask: '', vibe: '', gate: 6, flaw: 5, truth: 6, memo: 0, aspects: 0 });
    state.threads = state.threads.slice(0, 1).map((t) => ({ ...t, note: short(t.note, 8) }));
    state.queue = state.queue.slice(0, LIMITS.queue).map((c) => ({ ...c, cue: short(c.cue, 8) }));
    state.arc.l2 = state.arc.l2.slice(0, 2).map((n) => ({ ...n, text: short(n.text, 8) }));
    state.arc.l1 = state.arc.l1.map((n) => ({ ...n, goal: short(n.goal, 4) }));
    state.arc.secrets = state.arc.secrets.slice(0, 1).map((s) => short(s, 8));
    state.arc.authorIntent = {
        ...state.arc.authorIntent,
        premise: short(state.arc.authorIntent.premise, 18),
        tone: short(state.arc.authorIntent.tone, 8),
        hookSeeds: state.arc.authorIntent.hookSeeds.slice(0, 1).map((s) => short(s, 8)),
    };
    state.arc.l0 = short(state.arc.l0, 14);
    state.arc.endgame = short(state.arc.endgame, 14);
    state.offscreen = '';
    state.wish = short(state.wish, 12);
    state.optionalReplies = [];
    roadmapSqueeze(state, { title: 6, spoiler: 0, past: 6, forecast: 6, label: 6, links: 12, hint: 0, linkLabel: 0 });
    state.antiRepeat.recentEvents = (state.antiRepeat.recentEvents || []).slice(-LIMITS.recentEvents);
    if (!state.blindspots?.length) delete state.blindspots;
    if (!state.directorNotes?.length) delete state.directorNotes;
    if (!state.usedEventIds?.length) delete state.usedEventIds;
    state.arc.customFit = normalizeCustomFit({ locked: state.arc.customFit?.locked === true });
    if (state.turn) {
        state.turn = {
            cueType: state.turn.cueType ? short(state.turn.cueType, 12) : null,
            choiceTone: state.turn.choiceTone ? short(state.turn.choiceTone, 10) : null,
            choiceLabel: state.turn.choiceLabel ? short(state.turn.choiceLabel, 8) : null,
            sceneTag: state.turn.sceneTag ? {
                mode: short(state.turn.sceneTag.mode, 8),
                loc: short(state.turn.sceneTag.loc, 16),
                activity: short(state.turn.sceneTag.activity, 16),
                register: short(state.turn.sceneTag.register, 8),
            } : null,
        };
    }
    choicesSqueeze(state, { count: 4, label: 4, text: 8, checkLabel: 4, stakes: 0 });
    state.antiRepeat.recentScenes = state.antiRepeat.recentScenes.slice(-1);
    state.antiRepeat.recentIntimate = [];
    if (state.lastRoll) state.lastRoll.label = short(state.lastRoll.label, 16);
    if (snapshotBytes(state) <= budgetBytes) return state;

    // Tier 2 — strong compression.
    castSqueeze(state, { voice: 16, mask: '', vibe: '', gate: 24, flaw: 24, truth: 28, memo: 0, aspects: 0 });
    state.threads = state.threads.slice(0, 1).map((t) => ({ ...t, note: short(t.note, 14) }));
    state.queue = state.queue.slice(0, 1).map((c) => ({ ...c, cue: short(c.cue, 52) }));
    state.arc.l2 = state.arc.l2.slice(0, 1).map((n) => ({ ...n, text: short(n.text, 26) }));
    state.arc.l1 = state.arc.l1.map((n) => ({ ...n, goal: short(n.goal, 30) }));
    state.arc.secrets = state.arc.secrets.slice(0, 1).map((s) => short(s, 22));
    state.arc.authorIntent = {
        ...state.arc.authorIntent,
        premise: short(state.arc.authorIntent.premise, 38),
        tone: short(state.arc.authorIntent.tone, 14),
        hookSeeds: state.arc.authorIntent.hookSeeds.slice(0, 1).map((s) => short(s, 18)),
    };
    state.arc.l0 = short(state.arc.l0, 38);
    state.arc.endgame = short(state.arc.endgame, 38);
    state.offscreen = short(state.offscreen, 20);
    state.wish = short(state.wish, 20);
    state.optionalReplies = state.optionalReplies.slice(0, 1).map((s) => short(s, 10));
    roadmapSqueeze(state, { title: 12, spoiler: 24, past: 4, forecast: 4, label: 8, links: 8 });
    state.antiRepeat.recentEvents = (state.antiRepeat.recentEvents || []).slice(-LIMITS.recentEvents);
    state.arc.customFit = normalizeCustomFit({
        ...state.arc.customFit,
        tropeBlend: short(state.arc.customFit.tropeBlend || state.arc.customFit.coreTwist, 16),
        coreTwist: short(state.arc.customFit.coreTwist || state.arc.customFit.tropeBlend, 16),
        pacingStyle: short(state.arc.customFit.pacingStyle, 16),
        castAngle: short(state.arc.customFit.castAngle, 16),
        surpriseSlot: short(state.arc.customFit.surpriseSlot, 16),
    });
    choicesSqueeze(state, { count: 3, label: 8, text: 32, checkLabel: 8, stakes: 0 });
    state.antiRepeat.recentScenes = state.antiRepeat.recentScenes.slice(-1);
    state.antiRepeat.recentIntimate = [];
    state.turn = null;
    if (state.pendingCheck) state.pendingCheck.stakes = short(state.pendingCheck.stakes, 24);
    if (state.lastRoll) state.lastRoll.label = short(state.lastRoll.label, 10);
    if (snapshotBytes(state) <= budgetBytes) return state;

    // Tier 3 — strip everything non-essential while keeping state playable.
    castSqueeze(state, { voice: 10, mask: '', vibe: '', gate: 14, flaw: 14, truth: 16, memo: 0, aspects: 0 });
    state.threads = [];
    state.queue = [];
    state.arc.l2 = [];
    state.arc.customFit = { ...emptyCustomFit(), locked: state.arc.customFit?.locked === true };
    state.arc.secrets = [];
    state.arc.authorIntent = {
        ...state.arc.authorIntent,
        premise: short(state.arc.authorIntent.premise, 26),
        tone: short(state.arc.authorIntent.tone, 10),
        hookSeeds: [],
    };
    state.arc.l0 = short(state.arc.l0, 28);
    state.arc.endgame = short(state.arc.endgame, 28);
    state.arc.l1 = state.arc.l1.slice(0, 4).map((n) => ({ ...n, goal: short(n.goal, 22) }));
    state.offscreen = '';
    state.wish = '';
    state.optionalReplies = [];
    roadmapSqueeze(state, { title: 8, spoiler: 14, past: 2, forecast: 3, label: 6, links: 4 });
    state.antiRepeat = { recentScenes: [], recentIntimate: [], recentEvents: (state.antiRepeat.recentEvents || []).slice(-LIMITS.recentEvents) };
    choicesSqueeze(state, { count: 3, label: 7, text: 24, checkLabel: 6, stakes: 0 });
    if (state.pendingCheck) state.pendingCheck.stakes = '';
    if (state.lastRoll) state.lastRoll.label = short(state.lastRoll.label, 8);
    if (snapshotBytes(state) <= budgetBytes) return state;

    // Tier 4 — drop non-essential edge data, shrink cast count.
    state.choices = state.choices.slice(0, 3).map((c) => ({
        ...c,
        label: short(c.label, 6),
        text: short(c.text, 18),
        check: c.check ? { ...c.check, label: short(c.check.label, 6), stakes: '' } : null,
    })).filter((c) => c.label && c.text);
    state.arc.l1 = state.arc.l1.map((n) => ({ ...n, goal: short(n.goal, 18) }));
    state.arc.l0 = short(state.arc.l0, 22);
    state.arc.endgame = short(state.arc.endgame, 22);
    state.arc.authorIntent.premise = short(state.arc.authorIntent.premise, 20);
    state.arc.authorIntent.tone = short(state.arc.authorIntent.tone, 8);
    roadmapSqueeze(state, { title: 6, spoiler: 10, past: 1, forecast: 2, label: 4, links: 2 });
    if (state.pendingCheck) {
        state.pendingCheck.label = short(state.pendingCheck.label, 6);
        state.pendingCheck.stakes = '';
    }
    castSqueeze(state, { voice: 8, mask: '', vibe: '', gate: 12, flaw: 12, truth: 12, memo: 0, aspects: 0 });
    while (snapshotBytes(state) > budgetBytes && Object.keys(state.cast).length > 1) {
        const keys = Object.keys(state.cast);
        delete state.cast[keys[keys.length - 1]];
    }
    if (snapshotBytes(state) <= budgetBytes) return state;

    // Tier 5 — last-resort compaction. Never exceeds the byte budget.
    state.choices = state.choices.slice(0, 3).map((c) => ({ ...c, label: short(c.label, 4), text: short(c.text, 12), check: c.check ? { ...c.check, label: short(c.check.label, 4) } : null })).filter((c) => c.label && c.text);
    state.arc.l1 = state.arc.l1.slice(0, 4).map((n) => ({ ...n, goal: short(n.goal, 12) }));
    state.arc.authorIntent.premise = short(state.arc.authorIntent.premise, 14);
    castSqueeze(state, { voice: 4, mask: '', vibe: '', gate: 8, flaw: 8, truth: 8, memo: 0, aspects: 0 });
    if (state.lastRoll) {
        state.lastRoll.label = short(state.lastRoll.label, 6);
        state.lastRoll.target = short(state.lastRoll.target, 8);
    }
    while (snapshotBytes(state) > budgetBytes && Object.keys(state.cast).length > 0) {
        const keys = Object.keys(state.cast);
        delete state.cast[keys[keys.length - 1]];
    }
    if (snapshotBytes(state) > budgetBytes) {
        state.choices = state.choices.map((c) => ({ ...c, check: null })).slice(0, 3);
    }
    if (snapshotBytes(state) > budgetBytes) {
        state.choices = [];
    }
    if (snapshotBytes(state) > budgetBytes) {
        state.arc.l1 = [];
        state.arc.authorIntent = normalizeAuthorIntent({});
    }
    if (snapshotBytes(state) > budgetBytes) {
        state.arc.l0 = '';
        state.arc.endgame = '';
        state.pendingCheck = null;
        state.lastRoll = null;
        state.offscreen = '';
    }
    return state;
}

export function isValidSnapshot(raw) {
    return isPlainObject(raw) && isPlainObject(raw.arc) && Array.isArray(raw.arc.l1);
}

/* ------------------------------------------------------------------ */
/* Tolerant JSON parsing                                               */
/* ------------------------------------------------------------------ */

function stripCommentsOutsideStrings(text) {
    let out = '';
    let inStr = false;
    let quote = '';
    let escape = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        const next = text[i + 1];
        if (inStr) {
            out += ch;
            if (escape) escape = false;
            else if (ch === '\\') escape = true;
            else if (ch === quote) inStr = false;
            continue;
        }
        if (ch === '"' || ch === "'") {
            inStr = true;
            quote = ch;
            out += ch;
            continue;
        }
        if (ch === '/' && next === '/') {
            while (i < text.length && text[i] !== '\n') i++;
            out += '\n';
            continue;
        }
        if (ch === '/' && next === '*') {
            i += 2;
            while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
            i++;
            continue;
        }
        out += ch;
    }
    return out;
}

function escapeControlCharsInStrings(text) {
    let out = '';
    let inStr = false;
    let escape = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (!inStr) {
            if (ch === '"') inStr = true;
            out += ch;
            continue;
        }
        if (escape) {
            escape = false;
            out += ch;
            continue;
        }
        if (ch === '\\') {
            escape = true;
            out += ch;
        } else if (ch === '"') {
            inStr = false;
            out += ch;
        } else if (ch === '\n') {
            out += '\\n';
        } else if (ch === '\r') {
            out += '\\r';
        } else if (ch === '\t') {
            out += '\\t';
        } else {
            out += ch;
        }
    }
    return out;
}

function normalizeStructuralPunctuation(text) {
    const map = { '，': ',', '：': ':', '｛': '{', '｝': '}', '［': '[', '］': ']', '；': ';' };
    let out = '';
    let inStr = false;
    let quote = '';
    let escape = false;
    for (const ch of text) {
        if (inStr) {
            out += ch;
            if (escape) escape = false;
            else if (ch === '\\') escape = true;
            else if (ch === quote) inStr = false;
            continue;
        }
        if (ch === '"' || ch === "'") {
            inStr = true;
            quote = ch;
            out += ch;
            continue;
        }
        out += map[ch] ?? ch;
    }
    return out;
}

function extractBalancedCandidate(text) {
    const startObj = text.indexOf('{');
    const startArr = text.indexOf('[');
    let start = -1;
    let open = '{';
    let close = '}';
    if (startObj === -1 && startArr === -1) return '';
    if (startObj === -1 || (startArr !== -1 && startArr < startObj)) {
        start = startArr;
        open = '[';
        close = ']';
    } else {
        start = startObj;
        open = '{';
        close = '}';
    }
    let depth = 0;
    let inStr = false;
    let escape = false;
    for (let i = start; i < text.length; i++) {
        const ch = text[i];
        if (inStr) {
            if (escape) escape = false;
            else if (ch === '\\') escape = true;
            else if (ch === '"') inStr = false;
            continue;
        }
        if (ch === '"') {
            inStr = true;
        } else if (ch === open) {
            depth++;
        } else if (ch === close) {
            depth--;
            if (depth === 0) return text.slice(start, i + 1);
        }
    }
    const end = text.lastIndexOf(close);
    return end > start ? text.slice(start, end + 1) : text.slice(start);
}

function tryParseJson(text) {
    try {
        return { ok: true, value: JSON.parse(text) };
    } catch {
        return { ok: false, value: null };
    }
}

/**
 * Tolerant JSON parser for model output. Returns the parsed value or null.
 * Handles fenced blocks, leading prose, comments, trailing commas, smart quotes,
 * single-quoted property names and raw control characters inside strings.
 */
export function repairJson(input) {
    if (input === null || input === undefined) return null;
    if (typeof input === 'object') return input;
    let text = String(input).replace(/^\uFEFF/, '').trim();
    if (!text) return null;

    const fenced = text.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
    if (fenced && fenced[1]) text = fenced[1].trim();
    else text = text.replace(/^```(?:json|JSON)?\s*/i, '').replace(/```\s*$/i, '').trim();

    let parsed = tryParseJson(text);
    if (parsed.ok) return parsed.value;

    text = extractBalancedCandidate(text);
    if (!text) return null;
    parsed = tryParseJson(text);
    if (parsed.ok) return parsed.value;

    // Pass 1: only touch punctuation outside quoted strings. This preserves
    // legitimate Chinese quotes inside narrative content.
    let repaired = stripCommentsOutsideStrings(text);
    repaired = normalizeStructuralPunctuation(repaired);
    repaired = repaired
        .replace(/,\s*([}\]])/g, '$1')
        .replace(/;\s*([}\]])/g, '$1');
    repaired = escapeControlCharsInStrings(repaired);
    repaired = repaired.replace(/,\s*([}\]])/g, '$1');
    parsed = tryParseJson(repaired);
    if (parsed.ok) return parsed.value;

    // Pass 2: tolerate smart quotes / single-quoted keys when used as JSON
    // structure. This is intentionally last-resort because it may alter prose.
    let aggressive = repaired
        .replace(/[“”]/g, '"')
        .replace(/[‘’]/g, "'")
        .replace(/([{,]\s*)'([^'\n]+)'\s*:/g, '$1"$2":')
        .replace(/:\s*'([^'\n]*)'/g, (m, inner) => `: "${inner.replace(/"/g, '\\"')}"`)
        .replace(/,\s*([}\]])/g, '$1');
    parsed = tryParseJson(aggressive);
    if (parsed.ok) return parsed.value;

    // Last resort: strip NUL characters and retry.
    aggressive = aggressive.replace(/\u0000/g, '').replace(/,\s*([}\]])/g, '$1');
    parsed = tryParseJson(aggressive);
    return parsed.ok ? parsed.value : null;
}

/* ------------------------------------------------------------------ */
/* Director private-chat patches                                       */
/* ------------------------------------------------------------------ */

const PATCH_TARGETS = ['authorIntent', 'l0', 'l1', 'l2', 'event', 'cast', 'voice', 'thread', 'wish'];

function findL1(hot, id) {
    return hot.arc.l1.find((n) => n.id === id) || null;
}

function findL2(hot, id) {
    return hot.arc.l2.find((n) => n.id === id) || null;
}

/**
 * Apply director chat patches to a cloned hot/cold pair.
 * Locked L1/L2 nodes and a locked authorIntent are never overwritten.
 * Does not mutate the undo pointer in cold.
 */
export function applyDirectorPatches(hotRaw, coldRaw, patches) {
    const beforeHot = fitSnapshot(hotRaw);
    const beforeCold = normalizeColdState(coldRaw);
    const hot = deepClone(beforeHot);
    const cold = deepClone(beforeCold);
    const applied = [];
    const rejected = [];
    const list = Array.isArray(patches) ? patches.slice(0, 30) : [];

    for (const patch of list) {
        if (!isPlainObject(patch)) {
            rejected.push({ patch, reason: 'bad-patch' });
            continue;
        }
        const op = ['update', 'add', 'remove'].includes(patch.op) ? patch.op : 'update';
        const target = PATCH_TARGETS.includes(patch.target) ? patch.target : '';
        const id = cleanString(patch.id, 24, '');
        const after = patch.after;
        const reject = (reason) => rejected.push({ patch, reason });

        if (!target) {
            reject('unsupported-target');
            continue;
        }

        if (target === 'authorIntent') {
            if (hot.arc.authorIntent.locked) {
                reject('locked');
                continue;
            }
            if (op === 'remove') {
                hot.arc.authorIntent = normalizeAuthorIntent({});
                applied.push({ patch, before: beforeHot.arc.authorIntent, after: hot.arc.authorIntent });
                continue;
            }
            const candidate = isPlainObject(after) ? after : { premise: String(after ?? '') };
            const current = hot.arc.authorIntent;
            hot.arc.authorIntent = normalizeAuthorIntent({
                premise: candidate.premise !== undefined ? candidate.premise : current.premise,
                tone: candidate.tone !== undefined ? candidate.tone : current.tone,
                hookSeeds: candidate.hookSeeds !== undefined ? candidate.hookSeeds : current.hookSeeds,
                locked: current.locked,
            });
            applied.push({ patch, before: current, after: hot.arc.authorIntent });
            continue;
        }

        if (target === 'l0') {
            if (op === 'remove') {
                hot.arc.l0 = '';
            } else {
                hot.arc.l0 = cleanString(isPlainObject(after) ? after.text ?? after.l0 : after, 120, '');
            }
            applied.push({ patch, before: beforeHot.arc.l0, after: hot.arc.l0 });
            continue;
        }

        if (target === 'l1') {
            if (!id) {
                reject('missing-id');
                continue;
            }
            const node = findL1(hot, id);
            if (op === 'remove') {
                if (!node) {
                    reject('not-found');
                } else if (node.locked) {
                    reject('locked');
                } else {
                    hot.arc.l1 = hot.arc.l1.filter((n) => n.id !== id);
                    applied.push({ patch, before: node, after: null });
                }
                continue;
            }
            if (op === 'add') {
                if (node) {
                    reject('duplicate-id');
                    continue;
                }
                const raw = isPlainObject(after) ? after : { goal: String(after ?? '') };
                const created = normalizeL1Node({ ...raw, id: id || raw.id, locked: false, stale: false }, hot.arc.l1.length);
                if (!created || !created.goal) {
                    reject('bad-after');
                    continue;
                }
                created.locked = false;
                hot.arc.l1.push(created);
                applied.push({ patch, before: null, after: created });
                continue;
            }
            if (!node) {
                reject('not-found');
                continue;
            }
            if (node.locked) {
                reject('locked');
                continue;
            }
            const raw = isPlainObject(after) ? after : { goal: String(after ?? '') };
            const updated = normalizeL1Node({
                ...node,
                ...raw,
                id: node.id,
                locked: node.locked,
                act: raw.act !== undefined ? raw.act : node.act,
                done: raw.done !== undefined ? raw.done : node.done,
                goal: raw.goal !== undefined ? raw.goal : node.goal,
                stale: false,
            }, 0);
            if (!updated || !updated.goal) {
                reject('bad-after');
                continue;
            }
            hot.arc.l1 = hot.arc.l1.map((n) => (n.id === id ? updated : n));
            applied.push({ patch, before: node, after: updated });
            continue;
        }

        if (target === 'l2') {
            if (!id) {
                reject('missing-id');
                continue;
            }
            const node = findL2(hot, id);
            if (op === 'remove') {
                if (!node) {
                    reject('not-found');
                } else if (node.locked) {
                    reject('locked');
                } else {
                    hot.arc.l2 = hot.arc.l2.filter((n) => n.id !== id);
                    applied.push({ patch, before: node, after: null });
                }
                continue;
            }
            if (op === 'add') {
                if (node) {
                    reject('duplicate-id');
                    continue;
                }
                if (hot.arc.l2.length >= LIMITS.l2) {
                    reject('cap');
                    continue;
                }
                const raw = isPlainObject(after) ? after : { text: String(after ?? '') };
                const created = normalizeL2Node({ ...raw, id: id || raw.id, locked: false }, hot.arc.l2.length);
                if (!created) {
                    reject('bad-after');
                    continue;
                }
                created.locked = false;
                hot.arc.l2.push(created);
                applied.push({ patch, before: null, after: created });
                continue;
            }
            if (!node) {
                reject('not-found');
                continue;
            }
            if (node.locked) {
                reject('locked');
                continue;
            }
            const raw = isPlainObject(after) ? after : { text: String(after ?? '') };
            const updated = normalizeL2Node({ ...node, ...raw, id: node.id, locked: node.locked }, 0);
            if (!updated) {
                reject('bad-after');
                continue;
            }
            hot.arc.l2 = hot.arc.l2.map((n) => (n.id === id ? updated : n));
            applied.push({ patch, before: node, after: updated });
            continue;
        }

        if (target === 'cast') {
            if (!id) {
                reject('missing-id');
                continue;
            }
            const current = hot.cast[id] || null;
            if (op === 'remove') {
                if (!current) {
                    reject('not-found');
                } else {
                    delete hot.cast[id];
                    applied.push({ patch, before: current, after: null });
                }
                continue;
            }
            if (op === 'add') {
                if (current) {
                    reject('duplicate-id');
                    continue;
                }
                if (Object.keys(hot.cast).length >= LIMITS.cast) {
                    reject('cap');
                    continue;
                }
                if (!isPlainObject(after)) {
                    reject('bad-after');
                    continue;
                }
                const created = normalizeCastEntry(id, { ...after, rel: 'guarded', aff: 0, guard: 80, crack: 0, gateMet: false });
                hot.cast[id] = created;
                applied.push({ patch, before: null, after: created });
                continue;
            }
            if (!current) {
                reject('not-found');
                continue;
            }
            if (!isPlainObject(after)) {
                reject('bad-after');
                continue;
            }
            const merged = { ...current, ...after, voice: { ...current.voice, ...(isPlainObject(after.voice) ? after.voice : {}) } };
            hot.cast[id] = normalizeCastEntry(id, merged);
            applied.push({ patch, before: current, after: hot.cast[id] });
            continue;
        }

        if (target === 'voice') {
            if (!id) {
                reject('missing-id');
                continue;
            }
            const cast = hot.cast[id];
            if (!cast) {
                reject('not-found');
                continue;
            }
            if (op === 'remove') {
                cast.voice = normalizeVoice({});
                applied.push({ patch, before: null, after: cast.voice });
                continue;
            }
            if (!isPlainObject(after)) {
                reject('bad-after');
                continue;
            }
            const previous = { ...cast.voice };
            for (const key of ['speech', 'coreDrive', 'taboo', 'contrast']) {
                if (after[key] !== undefined) cast.voice = { ...cast.voice, [key]: cleanString(after[key], 80, cast.voice[key]) };
            }
            cast.voice = normalizeVoice(cast.voice);
            applied.push({ patch, before: previous, after: cast.voice });
            continue;
        }

        if (target === 'thread') {
            if (!id) {
                reject('missing-id');
                continue;
            }
            const idx = hot.threads.findIndex((t) => t.id === id);
            const current = idx >= 0 ? hot.threads[idx] : null;
            if (op === 'remove') {
                if (!current) {
                    reject('not-found');
                } else {
                    hot.threads.splice(idx, 1);
                    applied.push({ patch, before: current, after: null });
                }
                continue;
            }
            if (op === 'add') {
                if (current) {
                    reject('duplicate-id');
                    continue;
                }
                if (hot.threads.length >= LIMITS.threads) {
                    reject('cap');
                    continue;
                }
                const raw = isPlainObject(after) ? after : { note: String(after ?? '') };
                const created = normalizeThread({ ...raw, id: id || raw.id, act: raw.act ?? hot.arc.act, stage: 'plant' }, hot.threads.length);
                if (!created) {
                    reject('bad-after');
                    continue;
                }
                hot.threads.push(created);
                applied.push({ patch, before: null, after: created });
                continue;
            }
            if (!current) {
                reject('not-found');
                continue;
            }
            if (!isPlainObject(after)) {
                reject('bad-after');
                continue;
            }
            const updated = normalizeThread({ ...current, ...after, id: current.id, stage: current.stage }, 0);
            if (!updated) {
                reject('bad-after');
                continue;
            }
            hot.threads[idx] = updated;
            applied.push({ patch, before: current, after: updated });
            continue;
        }

        if (target === 'wish') {
            if (op === 'remove') hot.wish = '';
            else hot.wish = cleanString(isPlainObject(after) ? after.text : after, 120, '');
            applied.push({ patch, before: beforeHot.wish, after: hot.wish });
            continue;
        }

        if (target === 'event') {
            if (!id) {
                reject('missing-id');
                continue;
            }
            const idx = cold.eventDeck.findIndex((e) => e.id === id);
            const current = idx >= 0 ? cold.eventDeck[idx] : null;
            if (op === 'remove') {
                if (!current) reject('not-found');
                else {
                    cold.eventDeck.splice(idx, 1);
                    applied.push({ patch, before: current, after: null });
                }
                continue;
            }
            if (op === 'add') {
                if (current) {
                    reject('duplicate-id');
                    continue;
                }
                if (cold.eventDeck.length >= LIMITS.eventDeck) {
                    reject('cap');
                    continue;
                }
                const raw = isPlainObject(after) ? after : { hook: String(after ?? '') };
                const created = normalizeEventCard({ ...raw, id: id || raw.id, used: false });
                if (!created) {
                    reject('bad-after');
                    continue;
                }
                cold.eventDeck.push(created);
                applied.push({ patch, before: null, after: created });
                continue;
            }
            if (!current) {
                reject('not-found');
                continue;
            }
            if (!isPlainObject(after)) {
                reject('bad-after');
                continue;
            }
            const updated = normalizeEventCard({ ...current, ...after, id: current.id });
            if (!updated) {
                reject('bad-after');
                continue;
            }
            cold.eventDeck[idx] = updated;
            applied.push({ patch, before: current, after: updated });
            continue;
        }
    }

    hot.arc.secrets = cleanStringArray(hot.arc.secrets, { maxItems: LIMITS.secrets, maxLen: 120 });
    const fitted = fitSnapshot(hot);
    const undo = {
        hot: beforeHot,
        eventDeck: beforeCold.eventDeck,
    };
    return { ok: applied.length > 0, hot: fitted, cold: deepClone(cold), applied, rejected, undo };
}

export function undoDirectorPatches(_hotRaw, coldRaw, undo) {
    if (!isPlainObject(undo) || !isPlainObject(undo.hot)) return null;
    const cold = normalizeColdState(coldRaw);
    const restored = {
        hot: fitSnapshot(undo.hot),
        cold: {
            ...cold,
            eventDeck: Array.isArray(undo.eventDeck) ? undo.eventDeck.map(normalizeEventCard).filter(Boolean) : cold.eventDeck,
        },
    };
    return restored;
}
