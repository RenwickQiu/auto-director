/**
 * AutoDirector schema — pure JS, no host dependencies.
 * Hot snapshot v6 (<= 3.5KB) and cold chat metadata.
 */
import {
    normalizeTaste, normalizeFeedbackQueue, normalizePlayProfile, normalizeBehaviorDigest, normalizeDismissedGuesses,
    normalizeCustomFit, emptyCustomFit, normalizeDeckTilt, emptyPlayProfile,
} from './taste.js';

export const SNAPSHOT_VERSION = 6;
export const SNAPSHOT_BUDGET_BYTES = 3584;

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
export const EVENT_CATS = ['main', 'bond', 'world', 'daily', 'solo'];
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
    directorChat: 20,
    archivedThreads: 20,
    coldArchive: 400,
    switchGain: { slow: 4, balanced: 6, direct: 15 },
    affCaps: [35, 62, 82],
});

export const DEFAULT_SETTINGS = Object.freeze({
    v: 3,
    enabled: true,
    castFocusMode: 'auto',
    storyMode: 'plot',
    intimacyMode: 'balanced',
    showChoicesBar: true,
    diceMode: 'auto',
    diceAnim: true,
    redlines: [],
    bannedWords: [],
    loreFilterKeywords: [],
    api: {
        useSecondary: false,
        baseUrl: '',
        apiKey: '',
        model: '',
        maxTokens: 800,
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

export function normalizeCastEntry(name, raw) {
    const r = isPlainObject(raw) ? raw : {};
    return {
        rel: STAGES.includes(r.rel) ? r.rel : 'guarded',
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
    return {
        type: allowed.includes(raw.type) ? raw.type : 'tease',
        cue,
        stop: raw.stop === true,
    };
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
    return {
        id,
        cat,
        act: acts,
        tags: cleanStringArray(raw.tags, { maxItems: 5, maxLen: 16 }),
        hook,
        used: raw.used === true,
    };
}

export function defaultHotState() {
    return normalizeHotState({});
}

/**
 * Normalize a hot snapshot. Never mutates input. Enforces hard caps.
 */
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
        antiRepeat: {
            recentScenes: normalizeRecentScenes(ar.recentScenes),
            recentIntimate: normalizeRecentIntimates(ar.recentIntimate),
        },
        threads,
        queue,
        choices,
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
        version: 3,
        storyBible: normalizeStoryBible(r.storyBible),
        worldIndex,
        eventDeck: deck,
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
        turnsSinceProfile: clampInt(r.turnsSinceProfile, 0, 999, 0),
        dismissedGuesses: normalizeDismissedGuesses(r.dismissedGuesses),
        cardProfile: normalizePlayProfile(r.cardProfile),
        deckTilt: normalizeDeckTilt(r.deckTilt),
    };
}

export function normalizeSettings(raw) {
    const r = isPlainObject(raw) ? raw : {};
    const d = DEFAULT_SETTINGS;
    const api = isPlainObject(r.api) ? r.api : {};
    const memory = isPlainObject(r.memorySources) ? r.memorySources : {};
    const storyMode = ['daily', 'plot', 'tease'].includes(r.storyMode) ? r.storyMode : d.storyMode;
    const intimacyMode = ['slow', 'balanced', 'direct'].includes(r.intimacyMode) ? r.intimacyMode : d.intimacyMode;
    // Use "direct" to pick trust gain caps below via helper; kept as setting, not runtime.
    return {
        v: 3,
        enabled: r.enabled !== false,
        castFocusMode: CAST_FOCUS_MODES.includes(r.castFocusMode) ? r.castFocusMode : d.castFocusMode,
        storyMode,
        intimacyMode,
        showChoicesBar: r.showChoicesBar !== false,
        diceMode: ['auto', 'always', 'off'].includes(r.diceMode) ? r.diceMode : d.diceMode,
        diceAnim: r.diceAnim !== false,
        redlines: lineList(r.redlines, 60, 80),
        bannedWords: textLines(r.bannedWords, 100, 40),
        loreFilterKeywords: textLines(r.loreFilterKeywords, 50, 40),
        api: {
            useSecondary: api.useSecondary === true,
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
export function fitSnapshot(raw, budgetBytes = SNAPSHOT_BUDGET_BYTES) {
    const state = normalizeHotState(raw);
    if (snapshotBytes(state) <= budgetBytes) return state;

    // Tier 1 — trim secondary detail.
    castSqueeze(state);
    state.threads = state.threads.slice(0, 2).map((t) => ({ ...t, note: short(t.note, 26) }));
    state.queue = state.queue.slice(0, 2).map((c) => ({ ...c, cue: short(c.cue, 80) }));
    state.arc.l2 = state.arc.l2.slice(0, 2).map((n) => ({ ...n, text: short(n.text, 42) }));
    state.arc.l1 = state.arc.l1.map((n) => ({ ...n, goal: short(n.goal, 48) }));
    state.arc.secrets = state.arc.secrets.slice(0, 2).map((s) => short(s, 34));
    state.arc.authorIntent = {
        ...state.arc.authorIntent,
        premise: short(state.arc.authorIntent.premise, 56),
        tone: short(state.arc.authorIntent.tone, 24),
        hookSeeds: state.arc.authorIntent.hookSeeds.slice(0, 3).map((s) => short(s, 26)),
    };
    state.arc.l0 = short(state.arc.l0, 56);
    state.arc.endgame = short(state.arc.endgame, 56);
    state.offscreen = short(state.offscreen, 40);
    state.wish = short(state.wish, 40);
    state.arc.customFit = normalizeCustomFit({
        ...state.arc.customFit,
        coreTwist: short(state.arc.customFit.coreTwist, 34),
        pacingStyle: short(state.arc.customFit.pacingStyle, 34),
        castAngle: short(state.arc.customFit.castAngle, 34),
        surpriseSlot: short(state.arc.customFit.surpriseSlot, 34),
    });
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
    choicesSqueeze(state, { count: 4, label: 12, text: 42, checkLabel: 10, stakes: 36 });
    state.antiRepeat.recentScenes = state.antiRepeat.recentScenes.slice(-2);
    state.antiRepeat.recentIntimate = state.antiRepeat.recentIntimate.slice(-1);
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
    state.arc.customFit = normalizeCustomFit({
        ...state.arc.customFit,
        coreTwist: short(state.arc.customFit.coreTwist, 16),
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
    state.antiRepeat = { recentScenes: [], recentIntimate: [] };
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
