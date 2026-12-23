/**
 * AutoDirector core — pure JS. No window/document/SillyTavern globals.
 * Owns rollback lookup, relation hard locks, commit transition, scene and
 * intimate anti-repeat, local d100 decisions, Galgame choices and the leak guard.
 */
import {
    normalizeHotState, normalizeColdState, normalizeSettings, normalizeChoice, normalizeChoices,
    normalizeCheck, normalizeRoll, normalizeSceneTag, normalizeIntimateTag, normalizeCue, normalizeThread,
    normalizeEventCard, normalizeCastEntry, normalizeVoice, normalizeL1Node, normalizeL2Node,
    EVENT_TRAIT_AXES, REL_ROLES,
    STAGES, STAGE_INDEX, THREAD_STAGES, LIMITS, cleanString, cleanStringArray, clipText, deepClone,
    clampInt, clampNumber, fitSnapshot, isPlainObject,
} from './schema.js';
import { drawTemplate, drawFallbackChoices, templatesOf, BASE_WEIGHTS, drawBranchSeed } from './templates.js';
import { isPositiveStyleRule } from './taste.js';
import { fateKindLabel, vibeLabel } from './fate.js';
import {
    resolveCheck, detectRiskCheck, synthesizeAlwaysCheck, evaluateChance, isContinuationCommand,
    outcomeLabel, DICE_DOMAIN_LABEL, DICE_OUTCOME_DIRECTIVE,
} from './dice.js';

export const SHORT_INPUT_MAX = 8;
export const FLAT_STREAK_THRESHOLD = 2;
export const ECHO_PROBABILITY = 0.25;
export const MAX_AUTO_TURNS = 5;
export const RELATION_GAIN_CAPS = Object.freeze({ slow: 4, balanced: 6, direct: 15 });
export const SHORT_INPUT_AUTH = '本轮主角由你代为决策并推进完整起承转合：写清角色主动动作与因果，结尾留可接的钩子；禁止以询问玩家下一步、等待玩家决定的方式收尾。';

/* ------------------------------------------------------------------ */
/* Basic helpers                                                       */
/* ------------------------------------------------------------------ */

export function isShortInput(text) {
    const s = String(text ?? '').trim();
    if (!s) return true;
    if (/[“”"「」『』]/.test(s)) return false;
    return Array.from(s.replace(/\s+/g, '')).length <= SHORT_INPUT_MAX;
}

export function needsBootstrap(hotRaw, coldRaw) {
    const hot = normalizeHotState(hotRaw);
    if (!hot.arc.l0) return true;
    if (coldRaw !== undefined) {
        const cold = normalizeColdState(coldRaw);
        if (!cold.storyBible) return true;
    }
    return false;
}

export function resolveCastFocus({ hot = null, settings = {}, coreCastCount = null } = {}) {
    const s = normalizeSettings(settings || {});
    if (s.castFocusMode === 'solo') return 'solo';
    if (s.castFocusMode === 'ensemble') return 'ensemble';
    const h = hot ? normalizeHotState(hot) : null;
    if (h && Object.keys(h.cast || {}).length > 1) return 'ensemble';
    if (Number.isFinite(Number(coreCastCount)) && coreCastCount !== null) {
        return Number(coreCastCount) <= 1 ? 'solo' : 'ensemble';
    }
    if (h?.castFocus) return h.castFocus;
    return Object.keys(h?.cast || {}).length <= 1 ? 'solo' : 'ensemble';
}

/**
 * A single character card can still carry a multi-person worldbook (mother,
 * sisters, father, partners, suitors...). Extract every explicitly labelled
 * person entry so auto focus does not silently collapse the household into one
 * lane, and so the deep-read prompt can seed all known personal routes.
 */
export function inferCoreCastSeedsFromWorld(entries = []) {
    const role = /^(母亲|妈妈|父亲|爸爸|大姐|二姐|三姐|四姐|五姐|六姐|长姐|姐姐|妹妹|哥哥|弟弟|女主|男主|女配|男配|外部角色|角色)\s*[-—:：]\s*(.+)$/;
    const skip = /(<user>|\{\{user\}\}|玩家|用户)/i;
    const seeds = [];
    const seen = new Set();
    for (const entry of Array.isArray(entries) ? entries : []) {
        const label = String(entry?.comment || entry?.title || entry?.name || '').trim();
        const m = label.match(role);
        if (!m) continue;
        const roleLabel = m[1];
        const name = cleanString(m[2].replace(/[（(].*?[）)]/g, '').split(/[，,、/]/)[0], 24, '');
        if (!name || skip.test(name) || seen.has(name)) continue;
        seen.add(name);
        const content = String(entry?.content ?? '').replace(/\s+/g, ' ').trim();
        const text = `${roleLabel} ${label} ${content}`;
        let relRole = 'peer_ally';
        if (/^(母亲|妈妈|父亲|爸爸)$/.test(roleLabel)) relRole = 'elder_authority';
        else if (/^(外部角色|角色)$/.test(roleLabel)) {
            if (/丈夫|妻子|男友|女友|未婚夫|未婚妻|恋人|伴侣|姐夫|妹夫/.test(text)) relRole = 'partner_existing';
            else if (/追求|学长|学弟|情敌|前男友|前女友|对手/.test(text)) relRole = 'rival_outsider';
        }
        seeds.push({
            name,
            seed: {
                rel: 'guarded',
                relRole,
                actorMask: cleanString(content, 80, ''),
                vibe: cleanString(roleLabel, 24, ''),
            },
        });
    }
    return seeds;
}

export function inferCoreCastNamesFromWorld(entries = []) {
    return inferCoreCastSeedsFromWorld(entries).map((s) => s.name);
}

export function inferCoreCastCountFromWorld(entries = []) {
    return inferCoreCastSeedsFromWorld(entries).length;
}

/**
 * Merge known cast seeds into an existing cast map. Existing LLM-authored
 * entries always win; seeds only fill characters the spine model omitted.
 */
export function mergeCastSeeds(castRaw, seeds = [], { limit = LIMITS.cast } = {}) {
    const cast = isPlainObject(castRaw) ? { ...castRaw } : {};
    for (const item of Array.isArray(seeds) ? seeds : []) {
        const name = cleanString(item?.name, 24, '');
        if (!name || cast[name]) continue;
        if (Object.keys(cast).length >= limit) break;
        cast[name] = normalizeCastEntry(name, item?.seed || {});
    }
    return cast;
}

/**
 * Local small-plot seeds: read the worldbook, randomly pick a few named
 * characters, turn one of their worldbook facts into a likely small event,
 * and return branch nodes that can attach to the current mainline. No API call.
 */
export function buildLocalSmallPlotSeeds({
    entries = [], castNames = [], storyBible = null, count = 3, rng = Math.random,
} = {}) {
    const names = [...new Set((Array.isArray(castNames) ? castNames : []).map((n) => cleanString(n, 24, '')).filter(Boolean))];
    if (!names.length) return [];
    const labelOf = (e) => String(e?.comment || e?.title || e?.name || '');
    const contentOf = (e) => String(e?.content || '');
    const inWorldbook = names.filter((name) => entries.some((e) => labelOf(e).includes(name) || contentOf(e).includes(name)));
    const pool = [...(inWorldbook.length ? inWorldbook : names)];
    for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.max(0, Math.min(0.999999, Number(rng()) || 0)) * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const limit = Math.max(1, Math.min(Number(count) || 3, pool.length));
    const keywords = /喜欢|讨厌|害怕|担心|想要|秘密|隐瞒|习惯|最近|计划|工作|家人|朋友|关系|总是|从不|在意|后悔|承诺|约定/;
    const usedKeys = [];
    const out = [];
    for (const name of pool) {
        if (out.length >= limit) break;
        const relatedEntries = entries.filter((e) => labelOf(e).includes(name) || contentOf(e).includes(name));
        const sentences = relatedEntries
            .flatMap((e) => contentOf(e).split(/[。！？!?；;\n]/))
            .map((s) => s.replace(/\s+/g, ' ').trim())
            .filter((s) => s.length >= 6 && s.length <= 90);
        const preferred = sentences.filter((s) => keywords.test(s));
        const hookText = (Array.isArray(storyBible?.hooks) ? storyBible.hooks : [])
            .filter((h) => String(h).includes(name)).map((h) => String(h).replace(/\s+/g, ' ').trim());
        const cluePool = [...preferred, ...sentences, ...hookText];
        const clue = cleanString(cluePool.length ? cluePool[Math.floor(Math.max(0, Math.min(0.999999, Number(rng()) || 0)) * cluePool.length)] : (labelOf(relatedEntries[0]) || name), 26, name);
        const seed = drawBranchSeed({ rng, avoidKeys: usedKeys });
        usedKeys.push(seed.key);
        const phrase = {
            stance_flip: `${name}可能因“${clue}”临时改变立场，和主角短暂对立。`,
            secret_alliance: `${name}可能借“${clue}”向主角提出一次秘密交换。`,
            old_debt: `${name}的旧事可能被“${clue}”牵出，被迫向主角解释。`,
            rival_arrives: `${name}可能因“${clue}”迎来外部访客，原本的安排被打断。`,
            external_crisis: `“${clue}”可能把外部压力带给${name}，不得不找主角商量。`,
            active_probe: `${name}可能用“${clue}”试探主角的真实态度。`,
            price_bargain: `${name}可能为“${clue}”与主角谈条件，关系变成交换。`,
            witness_hook: `${name}可能因“${clue}”被旁人看见，秘密多了一条泄漏路径。`,
        }[seed.key] || `${name}可能因“${clue}”遇见一次意外，需要主角回应。`;
        out.push({
            name,
            lineId: `char:${name}`,
            title: cleanString(`${name}·${seed.title}`, 30, `${name}·${seed.title}`),
            spoiler: cleanString(phrase, 80, phrase),
            triggerHint: cleanString(`世界书线索：${clue}`, 80, ''),
            doneWhen: cleanString(`主角回应${name}的这次小剧情，并回到主线`, 80, ''),
            branchSeed: seed.key,
        });
    }
    return out;
}

function castImportance(entry) {
    return (STAGE_INDEX[entry.rel] ?? 0) * 1000 + (entry.aff ?? 0);
}

export function availableCastNames(hotRaw) {
    const hot = normalizeHotState(hotRaw);
    const lines = Array.isArray(hot.roadmap?.lines) ? hot.roadmap.lines : [];
    const exited = new Set();
    for (const line of lines) {
        if (line?.type === 'char' && line.lifecycle === 'exited' && String(line.id).startsWith('char:')) exited.add(String(line.id).slice(5));
    }
    return Object.keys(hot.cast || {}).filter((name) => !exited.has(name));
}

/** A focused intimate/1v1 scene suppresses unrelated random/cross interruptions unless the preference explicitly invites them. */
export function isFocusSceneLocked(hotRaw, settingsRaw = {}, tastePolicy = null) {
    const hot = normalizeHotState(hotRaw);
    const settings = normalizeSettings(settingsRaw || {});
    const policy = tastePolicy || {};
    const sceneMode = String(hot.turn?.sceneTag?.mode || '').toLowerCase();
    const intimateScene = sceneMode === 'intimate' || String(hot.turn?.cueType || '').toLowerCase() === 'intimate';
    const oneOnOne = hot.castFocus === 'solo' || settings.castFocusMode === 'solo' || Object.keys(hot.cast || {}).length <= 1;
    if (!intimateScene && !oneOnOne) return false;
    const stimulus = !!policy.preferIntimacy || !!policy.openHarem || !!policy.allowActiveSteal
        || (Array.isArray(policy.kinkTags) && policy.kinkTags.length > 0);
    return !stimulus;
}

/** One main beat + at most one low-intensity undercurrent per turn. */
export function arbitrateDramaticBudget(candidates = []) {
    const rank = { director_note: 1, manual_event: 1, d100: 2, fate_crossing: 3, node_arrival: 3, auto_event: 4, scene: 9 };
    const list = (Array.isArray(candidates) ? candidates : []).filter((c) => c && c.text).map((c, index) => ({
        ...c,
        id: c.id || `beat_${index}`,
        priority: Number.isFinite(Number(c.priority)) ? Number(c.priority) : (rank[c.kind] ?? 50),
        intensity: c.intensity || 'main',
        order: Number.isFinite(Number(c.order)) ? Number(c.order) : index,
    })).sort((a, b) => a.priority - b.priority || a.order - b.order);
    const main = list[0] || null;
    const low = main ? (list.slice(1).find((c) => c.intensity === 'low' && c.kind !== 'director_note' && c.kind !== 'manual_event') || null) : null;
    const selected = [main, low].filter(Boolean);
    const selectedIds = new Set(selected.map((c) => c.id));
    return { main, low, selected, suppressed: list.filter((c) => !selectedIds.has(c.id)) };
}

export function pickActor(hotRaw, cueText = '') {
    const hot = normalizeHotState(hotRaw);
    const names = Object.keys(hot.cast);
    if (!names.length) return null;
    const text = String(cueText ?? '');
    const sortedByLength = [...names].sort((a, b) => b.length - a.length);
    for (const name of sortedByLength) {
        if (name && text.includes(name)) return { name, cast: hot.cast[name] };
    }
    names.sort((a, b) => castImportance(hot.cast[b]) - castImportance(hot.cast[a]));
    return { name: names[0], cast: hot.cast[names[0]] };
}

/* ------------------------------------------------------------------ */
/* Snapshot & rollback                                                 */
/* ------------------------------------------------------------------ */

export function readMessageSnapshot(message) {
    if (!message || typeof message !== 'object') return null;
    const swipeId = Number.isInteger(message.swipe_id) ? message.swipe_id : 0;
    // A message with swipe data must resolve from the current swipe's own copy.
    // If that copy was evicted, do NOT fall back to shared extra (it may belong
    // to another swipe); return null so callers skip this floor.
    if (Array.isArray(message.swipe_info)) {
        const fromSwipe = message.swipe_info[swipeId]?.extra?.autoDirector;
        if (isPlainObject(fromSwipe) && (fromSwipe.v || fromSwipe.arc || fromSwipe.roadmap)) return normalizeHotState(fromSwipe);
        return null;
    }
    const fromExtra = message.extra?.autoDirector;
    if (isPlainObject(fromExtra) && (fromExtra.v || fromExtra.arc || fromExtra.roadmap)) return normalizeHotState(fromExtra);
    return null;
}

/** Scan backwards for the nearest floor with a valid hidden snapshot. */
export function findLatestSnapshot(messages, { fromIndex = null, excludeIndex = null } = {}) {
    if (!Array.isArray(messages) || !messages.length) return null;
    let start = Number.isInteger(fromIndex) ? Math.min(fromIndex, messages.length - 1) : messages.length - 1;
    for (let i = start; i >= 0; i--) {
        if (excludeIndex !== null && i === excludeIndex) continue;
        const snapshot = readMessageSnapshot(messages[i]);
        if (snapshot) return { snapshot, index: i, message: messages[i] };
    }
    return null;
}

export function getRecentAssistantTexts(messages, count = 2) {
    if (!Array.isArray(messages)) return [];
    const out = [];
    for (let i = messages.length - 1; i >= 0 && out.length < count; i--) {
        const m = messages[i];
        if (!m || m.is_user || m.is_system) continue;
        const text = String(m.mes ?? '').trim();
        if (text) out.push(text);
    }
    return out.reverse();
}

export function buildRecentDialogue(messages, { floors = 3, maxChars = 420, names = null } = {}) {
    if (!Array.isArray(messages) || floors <= 0) return '';
    const lines = [];
    for (const m of messages.slice(-Math.floor(floors))) {
        if (!m || m.is_system) continue;
        const text = String(m.mes ?? '').replace(/\r\n/g, '\n').trim();
        if (!text) continue;
        const fallback = m.is_user ? '玩家' : '角色';
        const speaker = cleanString(names?.[m.name] || m.name || fallback, 30, fallback);
        lines.push(`【${speaker}】\n${clipText(text, maxChars)}`);
    }
    return lines.join('\n\n');
}

/* ------------------------------------------------------------------ */
/* Local leak guard                                                    */
/* ------------------------------------------------------------------ */

function escapeRegex(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Only explicit machine-facing names are scrubbed as "internal". Do not put
// ordinary stage words (or taste tags) here: allowed positive permission prose
// such as "信息盲区" / "私密越界张力" must survive sanitization.
const INTERNAL_CUE_TERMS = [
    'protagonist_victim', 'protagonist_passive', 'protagonist_active', 'allowActiveSteal',
    'pureLoveMode', 'forbiddenThirdParty', 'oneOnOne', 'tastePolicy', 'fateRoll', 'vibeRoll',
    'relRole', 'doneWhen', 'doneWhenMet', 'romanceBoundary', 'isPivot', 'targetLineId',
    'crossLinks', 'ownerChars', 'traitAxis', 'linkTarget', 'openHarem', 'allowElderEscalate',
    'exclusionTags', 'roadmapMeta',
];

/**
 * Hidden director data plus banned terms. `hard` entries may be as short as one
 * character (redlines / banned words); `hidden` entries are at least 2 chars.
 */
export function collectSensitiveTerms(hotRaw, settingsRaw, { futureQueue = [], extraHidden = [], extraHard = [] } = {}) {
    const hot = normalizeHotState(hotRaw);
    const settings = normalizeSettings(settingsRaw || {});
    const hidden = new Set();
    const hard = new Set();

    for (const secret of hot.arc.secrets) if (Array.from(secret).length >= 2) hidden.add(secret);
    for (const cast of Object.values(hot.cast)) {
        for (const value of [cast.truth, cast.gate, cast.flaw]) {
            if (Array.from(String(value ?? '')).length >= 2) hidden.add(String(value));
        }
    }
    for (const cue of futureQueue || []) {
        const text = typeof cue === 'string' ? cue : String(cue?.cue ?? '');
        if (Array.from(text).length >= 2) hidden.add(text);
    }
    // Future/offscreen fields are never allowed to leak into a cue/choice.
    // (hot.queue is passed explicitly as futureQueue by callers that need it;
    // including the queue being sanitized would scrub the cue against itself.)
    if (Array.from(String(hot.offscreen || '')).length >= 2) hidden.add(String(hot.offscreen));
    for (const node of hot.roadmap?.nodes || []) {
        for (const text of [node.triggerHint, node.branchSeed]) {
            if (Array.from(String(text || '')).length >= 2) hidden.add(String(text));
        }
    }
    // Terms from the pre-update snapshot: prevents a response that rewrites a
    // gate/truth from echoing the old hidden value in its outgoing cue/choice.
    for (const term of extraHidden || []) {
        const text = String(term ?? '');
        if (Array.from(text).length >= 2) hidden.add(text);
    }
    for (const term of INTERNAL_CUE_TERMS) hidden.add(term);
    for (const r of settings.redlines) if (Array.from(r).length >= 1) hard.add(r);
    for (const w of settings.bannedWords) if (Array.from(w).length >= 1) hard.add(w);
    for (const term of extraHard || []) {
        const text = String(term ?? '');
        if (text) hard.add(text);
    }

    const sortedHidden = [...hidden].sort((a, b) => b.length - a.length);
    const sortedHard = [...hard].sort((a, b) => b.length - a.length);
    return { hidden: sortedHidden, hard: sortedHard };
}

function scrubWithTerms(text, { hidden = [], hard = [] } = {}) {
    let out = String(text ?? '');
    for (const term of [...hidden, ...hard]) {
        if (!term) continue;
        try {
            out = out.replace(new RegExp(escapeRegex(term), 'gi'), '…');
        } catch {
            // malformed terms are ignored rather than throwing
        }
    }
    return out.replace(/…{2,}/g, '…').replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

export function sanitizeActorCue(text, { hot = null, settings = {}, futureQueue = [], extraHidden = [], tastePolicy = null } = {}) {
    if (!text) return '';
    const policyExclusions = Array.isArray(tastePolicy?.exclusionTags) ? tastePolicy.exclusionTags : [];
    const terms = collectSensitiveTerms(hot, settings, { futureQueue, extraHidden: [...extraHidden, ...policyExclusions] });
    return scrubWithTerms(text, terms).trim();
}

function stripPunctuation(s) {
    return String(s ?? '').replace(/[\s\p{P}\p{S}]/gu, '');
}

const REL_ROLE_LABELS = {
    peer_ally: '同辈/亲近',
    elder_authority: '长辈/上位',
    partner_existing: '已有伴侣',
    rival_outsider: '外部对手/第三方',
};

function actorStageSource(hot, actor, currentNodeOverride = null) {
    const lineId = actor ? `char:${actor.name}` : '';
    const nodes = (hot.roadmap?.nodes || []).filter((n) => lineId && (n.lineIds || []).includes(lineId))
        .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
    const current = (currentNodeOverride && (currentNodeOverride.id || currentNodeOverride.title) ? currentNodeOverride : null)
        || nodes.find((n) => n.status === 'current')
        || [...nodes].reverse().find((n) => n.status === 'past')
        || null;
    const fateSource = (current?.fateRoll ? current : null)
        || [...nodes].reverse().find((n) => n.fateRoll)
        || null;
    return { current, fateSource };
}

function buildActorStageBlock({
    actor, hot, tastePolicy, cueText, vibe, relRole, kind, romanceBoundary, currentNode, doneWhen, doneWhenMet, doneWhenText,
    dramaticMain = '', dramaticLow = '', rollOutcome = '', stay = 0,
}) {
    const policy = tastePolicy && typeof tastePolicy === 'object' ? tastePolicy : {};
    const pureLove = romanceBoundary === 'pure_love' || !!policy.pureLoveMode;
    const allowSteal = !!(policy.allowActiveSteal && policy.victimPerspectiveExcluded);
    const openHarem = !!policy.openHarem && !pureLove;
    const role = relRole || actor?.cast?.relRole || 'peer_ally';
    const roleLabel = REL_ROLE_LABELS[role] || REL_ROLE_LABELS.peer_ally;
    const vibeText = vibe ? vibeLabel(vibe) : '';
    const permission = [];
    if (pureLove) {
        permission.push('纯爱边界·允许跨线交锋但仅限非感情向：其他角色只参与冲突、合作、助攻、乌龙、旧账与利益博弈，感情线只留在主角与当前对象之间。');
        if (allowSteal) permission.push('若出现竞争，由主角掌握主动与信息优势。');
    } else if (allowSteal) {
        permission.push('主动方锁定：允许主动截胡或越界推进，且对手处于信息盲区；主角保持主动选择与推进权，不写成被动旁观，也不由他人替主角决定。');
    } else if (policy.allowActiveSteal) {
        permission.push('主角保持主动选择与推进权。');
    }
    if (openHarem) permission.push('开放多线：允许姐妹/多线关系升级与共处，各角色保有立场、知情范围与张力。');
    if (role === 'elder_authority') {
        permission.push(policy.allowElderEscalate
            ? '长辈/上位线已获准亲近升级，保持身份差与角色主动性。'
            : '长辈/上位关系只走态度松口、交底、施压与试探，保持身份差与分寸。');
    }
    if (role === 'partner_existing' && !allowSteal && !openHarem) {
        permission.push('已有伴侣关系只走信息差与立场碰撞，保持分寸。');
    }
    if (vibe === 'warm_daily') permission.push('当前走向为温和日常：以相处、轻量试探与关系温度为主，不抢跑结果。');
    else if (vibe === 'banter_tension') permission.push('当前走向为试探拉扯：以口是心非、边界试探与立场碰撞为主，保持张力。');
    else if (vibe === 'pressure_clash') permission.push('当前走向为压迫碰撞：以抓包危机、外部压力或变数逼近选择，不替玩家决定。');
    else if (vibe === 'bold_escalate') {
        if (pureLove) permission.push('当前走向为大胆升级：可写态度破防、助攻或底牌托付，亲密与感情线仍受纯爱边界约束。');
        else if (role === 'elder_authority' && !policy.allowElderEscalate) permission.push('当前走向为大胆升级：可写态度松口、交底或立场破防，保持身份差与分寸。');
        else permission.push('当前走向为大胆升级：允许态度破防或关系推进，但仍留玩家出手空间，不白给最终结果。');
    }
    if (!permission.length) permission.push('按当前局势自然推进，保持角色主动性与视距。');
    if (kind) permission.push(`本轮碰撞性质：${fateKindLabel(kind)}。`);
    if (rollOutcome === 'fail' && vibe === 'warm_daily') {
        permission.push('本轮判定落空，但场子仍温和：改写为温和场内的尴尬露馅、冷场或小失误余波，不强行掀桌，不升级成灾难。');
    } else if (rollOutcome === 'fail' && vibe === 'bold_escalate') {
        permission.push('本轮大胆推进判定失败：改写为擦边被打断、被叫停或留下把柄，不硬给成功，保留继续追的钩子。');
    }

    const situation = [];
    if (actor) situation.push(`镜头人物：${actor.name}`);
    if (currentNode?.title) situation.push(`当前节点：${currentNode.title}`);
    if (roleLabel) situation.push(`关系位置：${roleLabel}`);
    if (vibeText) situation.push(`本轮走向：${vibeText}`);
    if (cueText) situation.push(`本轮镜头：${cueText}`);
    if (dramaticMain && dramaticMain !== cueText) situation.push(`主爆点：${dramaticMain}`);
    if (dramaticLow && dramaticLow !== cueText && dramaticLow !== dramaticMain) situation.push(`暗流：${dramaticLow}`);
    if (!situation.length) situation.push('局势不明，先观察再行动。');

    const hasGoal = !!String(doneWhenText || '').trim() || doneWhen === true || doneWhen === false;
    const goalMet = doneWhenMet === true || doneWhen === true
        || (currentNode && (currentNode.doneWhenMet === true || currentNode.doneWhen === true || currentNode.done === true || currentNode.status === 'past'));
    const stayN = Number(stay) || 0;
    let stop;
    if (hasGoal && !goalMet) {
        stop = stayN > 2
            ? `【本轮止步】节点已停留超过两轮${doneWhenText ? `（条件：${doneWhenText}）` : ''}：不要重复同一种试探；换一个角度推进（外部压力、他人动作、信息差或小代价），但本轮仍不直接完成节点目标。`
            : `【本轮止步】节点目标尚未达成${doneWhenText ? `（条件：${doneWhenText}）` : ''}：本轮只铺局势、试探、收集信息或推进半步，不直接完成节点目标，不替玩家完成关键动作。`;
    } else if (hasGoal && goalMet) {
        stop = stayN > 2
            ? `【本轮止步】节点条件已满足${doneWhenText ? `（条件：${doneWhenText}）` : ''}：抓住窗口兑现本节点可达成部分，并切到新的行动角度；仍停在玩家能接手选择的位置。`
            : `【本轮止步】关键触发条件已满足${doneWhenText ? `（条件：${doneWhenText}）` : ''}：可把局势推进到本节点能够达成的范围，但停在玩家仍能出手选择的位置，不替玩家做最后决定。`;
    } else {
        stop = '【本轮止步】按当前走向推进一拍，停在可接玩家下一步的位置；不连跳节点结果，不替玩家做决定。';
    }
    const blindNotes = [];
    for (const bs of hot.blindspots || []) {
        if (!Array.isArray(bs.blindTo) || !bs.blindTo.length) continue;
        const actorBlind = actor && bs.blindTo.includes(actor.name);
        blindNotes.push(actorBlind
            ? `${actor.name}对一项未公开底牌尚不知情：不得表现为已知情，只能依据现场线索试探；底牌只在正文确凿挑破后解锁。`
            : `${bs.blindTo.join('、')} 对「${bs.fact}」尚不知情：不得让其表现出已知情；只有正文确凿挑破或揭穿交汇后才更新知情范围。`);
    }
    return [
        `【当前局势】${situation.join('；')}。`,
        `【剧情许可与视角锁】${permission.join(' ')}`,
        stop,
        `【边界】只驱动 NPC 与环境，不替玩家代打主角的台词、选择或决定；玩家尚未行动前不预设其动作，不总结玩家下一步。${blindNotes.length ? ` ${blindNotes.join(' ')}` : ''}`,
    ];
}

/* ------------------------------------------------------------------ */
/* Actor prompt                                                        */
/* ------------------------------------------------------------------ */

/** Render the one-shot actor note. Never accepts future queue or truth. */
export function buildActorPrompt({
    cue = '', hot: hotRaw, settings: settingsRaw, actorName = null, futureQueue = [], baguNote = '',
    roll = null, shortInput = false, autoRound = false, intimateRest = false, rng = Math.random,
    stylePrefs = [], dislikes = [], tastePolicy = null,
    vibe = null, relRole = null, kind = null, romanceBoundary = null, currentNode = null, doneWhen = null, doneWhenMet = null,
    dramaticPlan = null,
} = {}) {
    const hot = normalizeHotState(hotRaw);
    const settings = normalizeSettings(settingsRaw || {});
    const policyExclusions = Array.isArray(tastePolicy?.exclusionTags)
        ? tastePolicy.exclusionTags.map((x) => String(x ?? '')).filter((x) => Array.from(x.trim()).length >= 2) : [];
    // Dislikes are director-only like redlines; include them in the scrub terms
    // so an accidental cue/voice fragment can never reveal them to the actor.
    const extraHidden = [...new Set([
        ...(Array.isArray(dislikes) ? dislikes : [])
            .map((d) => (typeof d === 'string' ? d : String(d?.rule ?? '')))
            .filter((d) => Array.from(d.trim()).length >= 2),
        ...policyExclusions,
    ])];
    const sanitizeCtx = { hot, settings, futureQueue, extraHidden, tastePolicy };
    const actor = actorName && hot.cast[actorName] ? { name: actorName, cast: hot.cast[actorName] } : pickActor(hot, cue);
    const termsAll = collectSensitiveTerms(hot, settings, { futureQueue, extraHidden });
    const hardOnly = { hidden: [], hard: termsAll.hard };

    const cueText = sanitizeActorCue(cue, sanitizeCtx);
    const lines = [];

    const cleanVoice = (v) => scrubWithTerms(v, termsAll);
    if (actor) {
        const voice = actor.cast.voice;
        const parts = [];
        if (cleanVoice(voice.speech)) parts.push(`说话方式：${cleanVoice(voice.speech)}`);
        if (cleanVoice(voice.coreDrive)) parts.push(`遇事先顾：${cleanVoice(voice.coreDrive)}`);
        if (cleanVoice(voice.taboo)) parts.push(`绝不做的OOC动作：${cleanVoice(voice.taboo)}`);
        if (cleanVoice(voice.contrast)) parts.push(`独有反差：${cleanVoice(voice.contrast)}`);
        if (parts.length) lines.push(`【${actor.name}的声线锚点】${parts.join('；')}。用这个角色的嘴说话，按这个角色的私心做选择，不要写成通用模板。`);
        const mask = scrubWithTerms(actor.cast.actorMask, termsAll);
        if (mask) lines.push(`【${actor.name}此刻端着的架子】${mask}`);
    }

    // The cue is rendered inside the four-slot stage block below; do not inject
    // a second, unstructured cue line.
    const stageSource = actorStageSource(hot, actor, currentNode);
    const stageNode = currentNode || stageSource.current;
    const fateSource = stageSource.fateSource;
    const derivedVibe = vibe || fateSource?.fateRoll?.vibe || '';
    const derivedKind = kind || fateSource?.fateRoll?.kind || '';
    const derivedRole = relRole || actor?.cast?.relRole || 'peer_ally';
    const derivedBoundary = romanceBoundary || (tastePolicy?.pureLoveMode ? 'pure_love' : '');
    const doneWhenRaw = doneWhen !== null && doneWhen !== undefined ? doneWhen : stageNode?.doneWhen;
    const doneWhenText = doneWhenRaw && typeof doneWhenRaw === 'string' ? scrubWithTerms(doneWhenRaw, termsAll) : '';
    const dramaticMain = dramaticPlan?.main?.text ? scrubWithTerms(String(dramaticPlan.main.text), termsAll) : '';
    const dramaticLow = dramaticPlan?.low?.text ? scrubWithTerms(String(dramaticPlan.low.text), termsAll) : '';
    const stageLines = buildActorStageBlock({
        actor, hot, tastePolicy, cueText, vibe: derivedVibe, relRole: derivedRole, kind: derivedKind,
        romanceBoundary: derivedBoundary, currentNode: stageNode, doneWhen: doneWhenRaw,
        doneWhenMet: doneWhenMet === null || doneWhenMet === undefined ? null : doneWhenMet, doneWhenText,
        dramaticMain, dramaticLow, rollOutcome: roll?.outcome || '', stay: Number(stageNode?.stay) || 0,
    });

    // Positive, concrete stylePref rules only (max two). Likes/dislikes are
    // never injected here; dislikes were added to the scrub terms above.
    const safeStyleRules = [];
    for (const rawRule of Array.isArray(stylePrefs) ? stylePrefs : []) {
        const ruleText = String(typeof rawRule === 'string' ? rawRule : (rawRule?.rule ?? '')).trim();
        if (!ruleText || !isPositiveStyleRule(ruleText)) continue;
        const cleaned = sanitizeActorCue(ruleText, sanitizeCtx);
        if (!cleaned || cleaned !== ruleText) continue;
        if (termsAll.hidden.some((t) => cleaned.toLowerCase().includes(t.toLowerCase()))) continue;
        safeStyleRules.push(cleaned);
        if (safeStyleRules.length >= 2) break;
    }
    if (safeStyleRules.length) lines.push(`【文风偏好（正向）】${safeStyleRules.join('；')}`);

    // All taste/cue staging is carried by the four-slot stage block below.
    if (tastePolicy?.preferSlowBurn) lines.push('【节奏】偏慢热：先试探、拉扯、克制，再越过边界；不要跳关。');

    const bag = baguNote ? scrubWithTerms(baguNote, { hidden: [], hard: termsAll.hard }) : '';
    if (bag) lines.push(`【镜头纠偏】${bag}`);

    if (roll) {
        const check = roll.domain ? {
            domain: roll.domain, target: roll.target || '', label: roll.label || '', dc: roll.dc ?? 50,
            stakes: roll.stakes || '',
        } : normalizeCheck(roll);
        if (check) {
            const domain = DICE_DOMAIN_LABEL[check.domain] || check.domain;
            const directive = roll.directive || DICE_OUTCOME_DIRECTIVE[roll.outcome] || '';
            const auto = roll.autoPass ? '（100%稳过）' : '';
            lines.push(`【本轮判定（已由本地 d100 结算，不得更改结果）】${domain}「${scrubWithTerms(check.label, termsAll)}」d100=${roll.roll} / 成功率${roll.chance}%${auto} → ${outcomeLabel(roll.outcome)}。${directive} 把结果写进剧情动作，不要在正文里报骰点数字或复述本段。`);
        }
    }

    if (intimateRest) {
        lines.push('【余韵呼吸拍（本轮）】把镜头放回日常反差、事件余波、角色新侧面或外部线索，避免再次进入亲密场景；玩家明确要求继续时除外。');
    }

    if (shortInput || autoRound) lines.push(`【本轮托管】${SHORT_INPUT_AUTH}`);

    // Any accidental unsafe fragment in fixed text is also scrubbed. The
    // four-slot stage block is built from trusted policy fields and an already
    // sanitized cue, so it is appended after the scrub to avoid removing
    // permitted positive prose such as "信息盲区".
    const scrubbed = lines.length ? scrubWithTerms(lines.join('\n'), termsAll) : '';
    return [scrubbed, stageLines.join('\n')].filter(Boolean).join('\n');
}

export function isActorPromptClean(prompt, { hot = null, settings = {}, futureQueue = [], dislikes = [] } = {}) {
    const text = String(prompt ?? '');
    const extraHidden = (Array.isArray(dislikes) ? dislikes : [])
        .map((d) => (typeof d === 'string' ? d : String(d?.rule ?? '')))
        .filter((d) => d.trim().length >= 2);
    const terms = collectSensitiveTerms(hot, settings, { futureQueue, extraHidden });
    const lower = text.toLowerCase();
    return ![...terms.hidden, ...terms.hard].some((t) => t && lower.includes(t.toLowerCase()));
}

/* ------------------------------------------------------------------ */
/* Choices and draft composition                                       */
/* ------------------------------------------------------------------ */

export function sanitizePendingCheck(raw, { hot = null, settings = {}, futureQueue = [], extraHidden = [] } = {}) {
    const settingsN = normalizeSettings(settings || {});
    if (settingsN.diceMode === 'off') return null;
    const check = normalizeCheck(raw);
    if (!check) return null;
    const hotN = normalizeHotState(hot);
    const ctx = { hot: hotN, settings: settingsN, futureQueue, extraHidden };
    check.label = sanitizeActorCue(check.label, ctx);
    check.stakes = sanitizeActorCue(check.stakes, ctx);
    check.target = sanitizeActorCue(check.target, ctx);
    if (!check.label) return null;
    if (!check.target && check.domain !== 'external') check.target = pickActor(hotN)?.name || '';
    return check;
}

export function sanitizeChoices(rawChoices, {
    hot: hotRaw = null, settings: settingsRaw = {}, futureQueue = [], ensureMinimum = true, rng = Math.random, extraHidden = [],
} = {}) {
    const hot = normalizeHotState(hotRaw);
    const settings = normalizeSettings(settingsRaw || {});
    const ctx = { hot, settings, futureQueue, extraHidden };
    const cleanOne = (raw, index) => {
        const c = normalizeChoice(raw, index);
        if (!c) return null;
        let check = c.check;
        if (settings.diceMode === 'off') check = null;
        if (check) {
            check = { ...check };
            check.label = sanitizeActorCue(check.label, ctx);
            check.stakes = sanitizeActorCue(check.stakes, ctx);
            check.target = sanitizeActorCue(check.target, ctx);
            if (!check.label) check = null;
            else {
                if (!check.target && check.domain !== 'external') check.target = pickActor(hot)?.name || '';
            }
        }
        const out = normalizeChoice({
            id: c.id,
            label: sanitizeActorCue(c.label, ctx),
            text: sanitizeActorCue(c.text, ctx),
            tone: sanitizeActorCue(c.tone, ctx) || 'soft',
            check,
        }, index);
        if (!out) return null;
        if (stripPunctuation(out.label).length < 1 || stripPunctuation(out.text).length < 2) return null;
        return out;
    };

    const result = [];
    const labels = new Set();
    const texts = new Set();
    const push = (c) => {
        if (!c || result.length >= LIMITS.choicesMax) return;
        if (labels.has(c.label) || texts.has(c.text)) return;
        labels.add(c.label);
        texts.add(c.text);
        result.push(c);
    };
    for (const raw of Array.isArray(rawChoices) ? rawChoices : []) push(cleanOne(raw, result.length));

    if (ensureMinimum && settings.showChoicesBar && result.length < LIMITS.choicesMin) {
        const fallback = drawFallbackChoices({ hot, settings, rng, count: LIMITS.choicesMax });
        for (const raw of fallback) {
            if (result.length >= LIMITS.choicesMin) break;
            push(cleanOne(raw, result.length));
        }
    }
    return result;
}

/** Clicking a capsule never sends; it fills or extends the input draft. */
export function applyChoiceToDraft(currentInput, lastChoiceBase, newChoiceText) {
    const current = String(currentInput ?? '');
    const base = String(lastChoiceBase ?? '');
    const next = String(newChoiceText ?? '');
    if (!next) return current;
    if (!current.trim()) return next;
    if (base && current === base) return next;
    if (base && current.startsWith(base)) return next + current.slice(base.length);
    const sep = current.endsWith('\n') ? '' : '\n';
    return `${current}${sep}${next}`;
}

export function findSelectedChoice(choices, input, pendingChoiceId = null) {
    const list = Array.isArray(choices) ? choices : [];
    if (!list.length) return null;
    if (pendingChoiceId) {
        const byId = list.find((c) => c.id === pendingChoiceId);
        if (byId) {
            const current = String(input ?? '').trim();
            // Selecting a capsule then appending text still counts. Replacing the
            // draft with unrelated text cancels the attached check.
            if (!current || current.startsWith(byId.text)) return byId;
        }
    }
    const text = String(input ?? '').trim();
    if (!text) return null;
    const sorted = [...list].sort((a, b) => b.text.length - a.text.length);
    for (const c of sorted) if (c.text && text.startsWith(c.text)) return c;
    return null;
}

/* ------------------------------------------------------------------ */
/* Intimate rest & local dice decision                                 */
/* ------------------------------------------------------------------ */

export function evaluateIntimateRest(hotRaw, { settings: settingsRaw = {}, input = '', wish = null, choice = null } = {}) {
    const hot = normalizeHotState(hotRaw);
    const settings = normalizeSettings(settingsRaw || {});
    if (settings.intimacyMode === 'direct') return { active: false, continuation: true, rest: 0 };
    const rest = hot.pace.intimateRest;
    if (rest <= 0) return { active: false, continuation: false, rest: 0 };
    const wishText = String(wish ?? hot.wish ?? '');
    const inputText = String(input ?? '');
    let continuation = false;
    if (choice && choice.tone === 'intimate') continuation = true;
    if (choice && /(?:继续|别停|不要停|不停|吻|亲|抱)/.test(String(choice.text ?? ''))) continuation = true;
    if (/(?:继续亲密|不要停|别停|别刹车|直接来|谁准你停|继续做|继续刚才)/.test(wishText)) continuation = true;
    if (/(?:继续亲密|不要停|别停|别刹车|继续做|继续刚才)/.test(inputText)) continuation = true;
    return { active: !continuation, continuation, rest: continuation ? 0 : rest };
}

/**
 * Decide the local d100 check for this turn. Roll happens synchronously at
 * send-interception time, never inside the LLM.
 */
export function decideTurnRoll({
    hot: hotRaw, settings: settingsRaw = {}, input = '', pendingChoiceId = null,
    skipRoll = false, autoRound = false, rng = Math.random,
} = {}) {
    const hot = normalizeHotState(hotRaw);
    const settings = normalizeSettings(settingsRaw || {});
    const choice = autoRound ? null : findSelectedChoice(hot.choices, input, pendingChoiceId);
    const decision = {
        check: null,
        source: null,
        roll: null,
        consumedChoiceId: choice?.id ?? null,
        choice: choice ? deepClone(choice) : null,
        clearPendingCheck: !autoRound,
        skipRoll: !!skipRoll,
        autoRound: !!autoRound,
        intimateContinuation: false,
    };
    const restEval = evaluateIntimateRest(hot, { settings, input, wish: hot.wish, choice });
    decision.intimateContinuation = restEval.continuation;

    if (autoRound || skipRoll) return decision;

    let check = null;
    let source = null;
    if (choice?.check?.enabled && settings.diceMode !== 'off') {
        check = choice.check;
        source = 'choice';
    } else if (settings.diceMode !== 'off' && hot.pendingCheck) {
        check = hot.pendingCheck;
        source = 'pendingCheck';
    } else if (settings.diceMode === 'always') {
        check = synthesizeAlwaysCheck(input, hot, settings);
        source = check ? 'always' : null;
    } else if (settings.diceMode === 'auto') {
        check = detectRiskCheck(input, hot, settings);
        source = check ? 'auto' : null;
    }

    if (check) {
        const cleaned = sanitizePendingCheck(check, { hot, settings });
        if (cleaned) {
            check = cleaned;
            decision.check = check;
            decision.source = source;
            decision.roll = resolveCheck({ check, hot, settings, rng });
        }
    }
    if (decision.roll) decision.clearPendingCheck = true;
    return decision;
}

export function applyTurnDecision(hotRaw, decision = {}) {
    const hot = normalizeHotState(hotRaw);
    if (decision.clearPendingCheck) hot.pendingCheck = null;
    if (decision.consumedChoiceId) hot.choices = hot.choices.filter((c) => c.id !== decision.consumedChoiceId);
    hot.lastRoll = decision.roll ? normalizeRoll(decision.roll) : null;
    if (decision.intimateContinuation) hot.pace.intimateRest = 0;
    return hot;
}

/* ------------------------------------------------------------------ */
/* Post-generation local bookkeeping                                   */
/* ------------------------------------------------------------------ */

export function postGenerationUpdate(hotRaw, { cueUsed = false, cueType = null } = {}) {
    const hot = normalizeHotState(hotRaw);
    const flags = { doomMax: false, threadsDue: [] };
    const p = hot.pace;

    if (cueUsed) {
        p.tension = clampInt(p.tension + (cueType === 'twist' ? 6 : 2), 0, 100, p.tension);
        p.flatStreak = 0;
    } else {
        p.tension = clampInt(p.tension - 2, 0, 100, p.tension);
        p.flatStreak = clampInt(p.flatStreak + 1, 0, 20, p.flatStreak);
    }
    if (['tease', 'brake', 'anti_rush', 'daily_echo', 'solo_spark'].includes(cueType)) {
        p.heat = clampInt(p.heat + 3, 0, 100, p.heat);
    } else if (cueType === 'compress') {
        p.heat = clampInt(p.heat - 2, 0, 100, p.heat);
    } else if (!cueUsed) {
        p.heat = clampInt(p.heat - 1, 0, 100, p.heat);
    }

    p.cooldown = Math.max(0, p.cooldown - 1);
    if (p.intimateRest > 0) p.intimateRest -= 1;

    for (const t of hot.threads) {
        t.ttl = Math.max(0, t.ttl - 1);
        if (t.ttl <= 1) flags.threadsDue.push(t.id);
    }

    const beforeDoom = hot.arc.doom;
    hot.arc.doom = clampInt(beforeDoom + (cueType === 'compress' ? 3 : 2) + (cueUsed ? 0 : 1), 0, 100, beforeDoom);
    flags.doomMax = hot.arc.doom >= 100;
    // "stay" counts how many turns the current station has survived; pacing
    // prompts rotate their angle after more than two turns on the same station.
    hot.roadmap.nodes = (hot.roadmap.nodes || []).map((n) => (n.status === 'current'
        ? { ...n, stay: clampInt((Number(n.stay) || 0) + 1, 0, 99, 0) }
        : n));
    return { hot, flags };
}

/* ------------------------------------------------------------------ */
/* Event deck helpers                                                  */
/* ------------------------------------------------------------------ */

export function getEventCandidates(eventDeck, {
    act = 1, limit = 3, rng = Math.random, focus = 'ensemble', tastePolicy = null,
    ownerChars = null, traitAxis = null, intensity = null, linkTarget = null,
    recentEvents = [], castNames = [], excludeIds = [],
} = {}) {
    const cards = normalizeColdState({ eventDeck }).eventDeck;
    const ownersWant = cleanStringArray(ownerChars, { maxItems: 4, maxLen: 24 });
    const exclude = new Set(Array.isArray(excludeIds) ? excludeIds : []);
    const castSet = new Set((Array.isArray(castNames) ? castNames : []).map((x) => String(x)));
    const policy = tastePolicy && typeof tastePolicy === 'object' ? tastePolicy : null;
    const exclusionTags = (policy?.exclusionTags || []).map((x) => String(x).toLowerCase()).filter((x) => x.length >= 2);
    const recentBlocked = new Set((Array.isArray(recentEvents) ? recentEvents : []).slice(-3)
        .filter((e) => e?.char && e?.axis).map((e) => `${e.char}|${e.axis}`));
    const oneOnOne = !!policy?.oneOnOne;
    const forbidThird = !!policy?.forbiddenThirdParty;
    const pureLove = !!policy?.pureLoveMode || oneOnOne;
    const trueSolo = focus === 'solo' || (castSet.size > 0 && castSet.size <= 1);
    const allowSteal = !!(policy?.allowActiveSteal && policy?.victimPerspectiveExcluded);
    const passive = /(protagonist_victim|protagonist_passive|被绿|苦主|受害者|戴绿|被ntr|ntr被动|被动绿)/i;
    const steal = /(截胡|抢人|夺走|绿帽|第三者|插足|背叛|ntr)/i;
    const active = /(protagonist_active|主动截胡|主动抢|主动夺|主动介入|截胡|抢人|夺走)/i;
    const thirdPartyRomance = /(情敌|抢人|撬墙角|第三者|小三|暧昧|越界|出轨|移情|三角恋|三角虐恋|ntr|绿帽|被绿|戴绿|背叛)/i;
    const passes = (card, { ownerLens = false } = {}) => {
        const owners = card.ownerChars || [];
        const hay = `${card.hook || ''} ${(card.tags || []).join(' ')} ${card.cat || ''} ${card.linkTarget || ''}`.toLowerCase();
        if (exclusionTags.some((tag) => hay.includes(tag))) return false;
        // Only true single-character mode collapses cross-line interaction.
        // Pure-love mode keeps multi-character conflict/ally/assist playable;
        // its boundary is semantic (no third-party romance), not structural.
        if (trueSolo && (card.linkTarget === 'cross' || card.cat === 'cross' || owners.length > 1 || card.cat === 'world')) return false;
        if (castSet.size && owners.some((owner) => !castSet.has(owner))) return false;
        if (ownerLens && ownersWant.length && owners.length && !owners.some((owner) => ownersWant.includes(owner))) return false;
        if (recentBlocked.size && owners.some((owner) => recentBlocked.has(`${owner}|${card.traitAxis}`))) return false;
        if (policy?.victimPerspectiveExcluded && passive.test(hay)) return false;
        if (allowSteal && steal.test(hay) && !active.test(hay)) return false;
        if ((pureLove || forbidThird) && thirdPartyRomance.test(hay) && !allowSteal) return false;
        return true;
    };

    const filtered = cards.filter((c) => !c.used && c.act.includes(act) && !exclude.has(c.id));
    let pool = filtered.filter((card) => passes(card, { ownerLens: true }));
    if (!pool.length) {
        // If an owner filter removed everything, retry without the owner lens so
        // a manual request still gets a safe generic card when available.
        pool = filtered.filter((card) => passes(card, { ownerLens: false }));
    }
    if (trueSolo) {
        const preferred = pool.filter((c) => ['solo', 'bond', 'daily'].includes(c.cat));
        if (preferred.length) pool = preferred;
        else pool = pool.filter((c) => c.cat !== 'world');
    }
    const arr = [...pool];
    const policyTags = policy ? [...(policy.tropeTags || []), ...(policy.kinkTags || []), ...(policy.styleTags || [])] : [];
    const policyActive = !!policy && (policyTags.length > 0 || policy.allowActiveSteal || policy.oneOnOne || policy.forbiddenThirdParty || policy.preferIntimacy);
    const hasPreference = policyActive || ownersWant.length || traitAxis || intensity || linkTarget || recentBlocked.size;
    if (hasPreference) {
        const score = (card) => {
            const owners = card.ownerChars || [];
            const hay = `${card.hook || ''} ${(card.tags || []).join(' ')} ${card.cat}`;
            let s = 0;
            for (const tag of policyTags) if (tag.length >= 2 && hay.includes(tag)) s += 2;
            if (policy?.oneOnOne) {
                if (card.cat === 'world') s -= 3;
                if (['bond', 'daily', 'solo'].includes(card.cat)) s += 1;
            }
            if (policy?.allowActiveSteal && ['main', 'world', 'bond'].includes(card.cat)) s += 1;
            if (policy?.preferIntimacy && ['bond', 'solo'].includes(card.cat)) s += 1;
            if (policy?.forbiddenThirdParty && !policy?.allowActiveSteal && card.cat === 'world') s -= 2;
            if (ownersWant.length && owners.some((owner) => ownersWant.includes(owner))) s += 4;
            if (traitAxis && card.traitAxis === traitAxis) s += 2;
            if (intensity && card.intensity === intensity) s += 1;
            if (linkTarget && card.linkTarget === linkTarget) s += 2;
            return s + (Math.min(0.999999, Math.max(0, Number(rng()) || 0)) * 0.6);
        };
        arr.sort((a, b) => score(b) - score(a));
    } else {
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(Math.min(0.999999, Math.max(0, Number(rng()) || 0)) * (i + 1));
            [arr[i], arr[j]] = [arr[j], arr[i]];
        }
    }
    const seen = new Set();
    const out = [];
    for (const card of arr) {
        if (seen.has(card.id)) continue;
        seen.add(card.id);
        out.push(card);
        if (out.length >= limit) break;
    }
    return out;
}

export function countUnusedByCategory(eventDeck, act) {
    const counts = { main: 0, bond: 0, world: 0, daily: 0, solo: 0, cross: 0 };
    for (const c of normalizeColdState({ eventDeck }).eventDeck) {
        if (!c.used && c.act.includes(act)) counts[c.cat]++;
    }
    return counts;
}

export function eventThresholds(focus = 'ensemble', threshold = 5) {
    if (focus === 'solo') return { main: Math.min(threshold, 4), bond: threshold, world: 2, daily: threshold, solo: threshold, cross: 2 };
    return { main: threshold, bond: threshold, world: threshold, daily: threshold, solo: threshold, cross: threshold };
}

export function getEventDeficits(eventDeck, { act = 1, threshold = 5, focus = 'ensemble' } = {}) {
    const counts = countUnusedByCategory(eventDeck, act);
    const targets = eventThresholds(focus, threshold);
    const deficits = {};
    for (const cat of Object.keys(counts)) deficits[cat] = Math.max(0, targets[cat] - counts[cat]);
    return deficits;
}

export function needsEventRefill(eventDeck, opts = {}) {
    return Object.values(getEventDeficits(eventDeck, opts)).some((d) => d > 0);
}

function normalizeDeckCard(card) {
    return normalizeEventCard(card);
}

export function appendEventCards(coldRaw, cards) {
    const cold = normalizeColdState(coldRaw);
    const added = [];
    const hooks = new Set(cold.eventDeck.map((c) => c.hook.toLowerCase()));
    const ids = new Set(cold.eventDeck.map((c) => c.id));
    for (const raw of Array.isArray(cards) ? cards : []) {
        const card = normalizeDeckCard(raw);
        if (!card) continue;
        if (ids.has(card.id) || hooks.has(card.hook.toLowerCase())) continue;
        if (cold.eventDeck.length >= LIMITS.eventDeck) break;
        ids.add(card.id);
        hooks.add(card.hook.toLowerCase());
        card.used = false;
        cold.eventDeck.push(card);
        added.push(card);
    }
    return { cold, added };
}

export function filterGeneratedEventCards(rawCards, { castNames = [], focus = null, requireAnchor = false } = {}) {
    const cast = new Set(Array.isArray(castNames) ? castNames : []);
    return (Array.isArray(rawCards) ? rawCards : []).map(normalizeEventCard).filter(Boolean).filter((card) => {
        if (cast.size && card.ownerChars.some((name) => !cast.has(name))) return false;
        if (cast.size) {
            const trueSolo = focus === 'solo' || cast.size <= 1;
            if (trueSolo && (card.linkTarget === 'cross' || card.cat === 'cross')) return false;
            if (requireAnchor) {
                const anchored = card.ownerChars.length || card.traitAxis || card.linkTarget;
                if (!anchored) return false;
            }
        }
        return true;
    });
}

function eventCueType(cat) {
    if (cat === 'world') return 'world_hook';
    if (cat === 'solo') return 'solo_spark';
    if (cat === 'daily') return 'daily_echo';
    if (cat === 'bond') return 'tease';
    return 'twist';
}

function fallbackRandomEventCard({ hot, characterName, settings, focus, turn = 0 }) {
    const names = Object.keys(hot.cast || {});
    if (!names.length) return null;
    const name = names.includes(characterName) ? characterName : names[Math.abs(Number(turn) || 0) % names.length];
    const cast = hot.cast[name] || {};
    const voice = cast.voice || {};
    const axisOrder = ['contrast', 'coreDrive', 'rel', 'memo', 'flaw', 'tabooEdge', 'crossLine'];
    const blockedAxes = new Set((hot.antiRepeat.recentEvents || []).slice(-3)
        .filter((e) => e.char === name && e.axis).map((e) => e.axis));
    const axis = axisOrder.find((a) => {
        if (blockedAxes.has(a)) return false;
        if (a === 'contrast') return !!voice.contrast;
        if (a === 'coreDrive') return !!voice.coreDrive;
        if (a === 'rel') return !!cast.rel;
        if (a === 'memo') return !!(cast.memo?.[0] || cast.aspects?.[0]);
        if (a === 'flaw') return !!cast.actorMask;
        if (a === 'tabooEdge') return !!cast.actorMask;
        return true;
    }) || 'contrast';
    const safeBits = {
        contrast: voice.contrast, coreDrive: voice.coreDrive, rel: cast.rel,
        memo: cast.memo?.[0] || cast.aspects?.[0], flaw: cast.actorMask,
        tabooEdge: cast.actorMask, crossLine: cast.aspects?.[0] || voice.contrast,
    };
    const bit = cleanString(safeBits[axis] || '', 40, '');
    const phrase = bit ? `（${bit}）` : '';
    const hook = axis === 'crossLine'
        ? `${name}的一个日常动作把两条角色线牵到同一个场面：${bit || '原本不该同时出现的人，被迫面对彼此的选择'}。`
        : axis === 'flaw'
            ? `${name}被一个小选择逼到惯常反应失效：表面仍端着${phrase}，动作却先露出矛盾。`
            : axis === 'tabooEdge'
                ? `${name}在别人都以为会退让的时刻停住：${bit || '一句没说出口的话'}让在场的人重新判断他/她的底线。`
                : axis === 'rel'
                    ? `${name}当众把关系站位往前提了一步：${bit || '一个原本属于私下照顾的动作'}，被所有人看见。`
                    : axis === 'memo'
                        ? `${name}忽然提起一段只属于过去的细节：${bit || '一件旧物'}，语气像随口一说，却让场面安静下来。`
                        : `${name}的一件小事露出真实底色：${bit || '他/她先顾的东西'}，和平时表现出的样子并不完全一致。`;
    return normalizeEventCard({
        id: `ev_fb_${name}_${Number(turn) || 0}`.slice(0, 24),
        cat: focus === 'solo' ? 'solo' : (axis === 'crossLine' ? 'world' : 'bond'),
        act: [hot.arc?.act || 1],
        tags: [axis],
        hook,
        used: false,
        ownerChars: [name],
        traitAxis: axis,
        intensity: 'mid',
        linkTarget: axis === 'crossLine' ? 'cross' : 'main',
    });
}

/** Pick one real cast character's random event cue. Reuses eventDeck and
 * local weights; if no suitable card exists, derives a structured seed from
 * cast fields without making an extra LLM request. */
export function rollCharacterRandomEvent({
    hot: hotRaw, cold: coldRaw, settings: settingsRaw = {}, focus = null, characterName = null,
    rng = Math.random, tastePolicy = null, turn = 0, presentChars = null, focusLock = false,
} = {}) {
    const hot = normalizeHotState(hotRaw);
    const cold = normalizeColdState(coldRaw);
    const settings = normalizeSettings(settingsRaw);
    const f = focus || resolveCastFocus({ hot, settings });
    const names = availableCastNames(hot);
    const presentSet = Array.isArray(presentChars) ? new Set(presentChars.map((x) => String(x))) : null;
    const targetPool = presentSet ? names.filter((n) => presentSet.has(n)) : names;
    let target = cleanString(characterName, 24, '');
    if (!target || !targetPool.includes(target)) {
        const recentChars = new Set((hot.antiRepeat.recentEvents || []).slice(-3).map((e) => e.char).filter(Boolean));
        const absent = targetPool.filter((n) => !recentChars.has(n));
        const pool = absent.length ? absent : targetPool;
        target = pool.length ? pool[Math.floor(Math.min(0.999999, Math.max(0, Number(rng()) || 0)) * pool.length)] : '';
    }
    if (!target) return null;
    const queuedIds = (hot.queue || []).map((c) => c.eventId).filter(Boolean);
    const candidates = getEventCandidates(cold.eventDeck, {
        act: hot.arc.act, limit: 12, rng, focus: f, tastePolicy,
        ownerChars: target ? [target] : [], recentEvents: hot.antiRepeat.recentEvents,
        castNames: names, excludeIds: queuedIds,
    });
    const remoteCue = /(电话|消息|短信|讯息|语音|视频|门外|脚步|楼下|远处|通知|来信|手机|屏幕|敲门)/;
    const acceptable = (c) => {
        if (focusLock && (c.cat === 'cross' || c.ownerChars?.length > 1 || c.linkTarget === 'cross')) return false;
        if (!presentSet || !presentSet.size) return true;
        const owners = c.ownerChars || [];
        return !owners.length || owners.some((owner) => presentSet.has(owner)) || remoteCue.test(String(c.hook || ''));
    };
    let card = candidates.find(acceptable) || null;
    let nextCold = cold;
    let fromFallback = false;
    if (!card) {
        const fallback = fallbackRandomEventCard({ hot, characterName: target, settings, focus: f, turn });
        if (!fallback) return null;
        const appended = appendEventCards(cold, [fallback]);
        nextCold = appended.cold;
        card = appended.added[0] || nextCold.eventDeck.find((e) => e.hook === fallback.hook) || fallback;
        fromFallback = true;
    }
    const ownerChars = card.ownerChars?.length ? card.ownerChars : (target ? [target] : []);
    let cue = sanitizeActorCue(card.hook, {
        hot, settings, futureQueue: hot.queue,
        extraHidden: [card.traitAxis, ...ownerChars].filter((x) => x && !names.includes(x)),
    });
    if (!cue || !stripPunctuation(cue)) {
        if (card.cat === 'world' && f === 'solo') return null;
        cue = sanitizeActorCue(fallbackRandomEventCard({ hot, characterName: target, settings, focus: f, turn })?.hook || '', { hot, settings, futureQueue: hot.queue });
        if (!cue || !stripPunctuation(cue)) return null;
    }
    return {
        card, cold: nextCold, fromFallback,
        cue: { type: eventCueType(card.cat), cue, stop: false, eventId: card.id },
        ownerChars, traitAxis: card.traitAxis || '', intensity: card.intensity || 'mid',
        linkTarget: card.linkTarget || '', focus: f,
    };
}

/* ------------------------------------------------------------------ */
/* Scene / intimate fingerprints                                       */
/* ------------------------------------------------------------------ */

function sceneSignature(t) {
    return `${t.mode}|${t.loc}|${t.activity}|${t.register}`;
}

function intimateSignature(t) {
    return `${t.trigger}|${t.loc}|${t.dynamic}`;
}

function pushRecent(list, item, signature, cap) {
    const sig = signature(item);
    const without = list.filter((x) => signature(x) !== sig);
    without.push(item);
    return without.slice(-cap);
}

function applySceneFeedback(hot, cold, response, { settings, suggestedIntimate = null, continueIntimate = false, flags }) {
    const sceneTag = normalizeSceneTag(response?.sceneTag);
    let sceneIntimate = false;
    if (sceneTag) {
        const plain = { mode: sceneTag.mode, loc: sceneTag.loc, activity: sceneTag.activity, register: sceneTag.register };
        hot.antiRepeat.recentScenes = pushRecent(hot.antiRepeat.recentScenes, plain, sceneSignature, LIMITS.scenes);
        cold.sceneHistory = pushRecent(cold.sceneHistory, plain, sceneSignature, 30);
        sceneIntimate = sceneTag.intimate === true;
        flags.sceneRecorded = plain;
        if (hot.turn) {
            hot.turn = {
                ...hot.turn,
                sceneTag: { mode: plain.mode, loc: plain.loc, activity: plain.activity, register: plain.register },
            };
        }
    }

    const rawIntimate = isPlainObject(response?.intimateTag) ? response.intimateTag : null;
    if (rawIntimate) sceneIntimate = true;

    if (sceneIntimate) {
        // sceneTag/intimateTag describe the latest *already written* reply. The
        // locally suggested variation is for the upcoming beat, not for recording here.
        const tag = normalizeIntimateTag(rawIntimate || {});
        if (tag && tag.trigger && tag.loc && tag.dynamic && tag.emotionShift && tag.afterglow) {
            hot.antiRepeat.recentIntimate = pushRecent(hot.antiRepeat.recentIntimate, tag, intimateSignature, LIMITS.intimates);
            cold.intimateHistory = pushRecent(cold.intimateHistory, tag, intimateSignature, 20);
            flags.intimateRecorded = tag;
        }
        hot.pace.intimateRest = (settings.intimacyMode === 'direct' || continueIntimate) ? 0 : 2;
        flags.intimateRest = hot.pace.intimateRest;
    }
}

/* ------------------------------------------------------------------ */
/* Relation / arc / queue merge used by the combined director          */
/* ------------------------------------------------------------------ */

function archiveColdList(target, key, values) {
    const arr = Array.isArray(target[key]) ? target[key] : [];
    const seen = new Set(arr);
    for (const v of values) if (v && !seen.has(v)) {
        seen.add(v);
        arr.push(v);
    }
    target[key] = arr.slice(-LIMITS.coldArchive);
}

function mergeQueues(existing, incoming) {
    const out = [];
    const seen = new Set();
    for (const cue of [...existing, ...incoming]) {
        const key = `${cue.type}|${cue.cue}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(cue);
        if (out.length >= LIMITS.queue) break;
    }
    return out;
}

function mergeThreads(hot, cold, incomingRaw, flags) {
    let threads = hot.threads.map((t) => ({ ...t }));
    const archived = [];
    const list = Array.isArray(incomingRaw) ? incomingRaw : [];
    for (const raw of list) {
        if (!isPlainObject(raw)) continue;
        const id = cleanString(raw.id, 12, '');
        const note = cleanString(raw.note, 90, '');
        const existingIdx = id ? threads.findIndex((t) => t.id === id) : -1;
        const existing = existingIdx >= 0 ? threads[existingIdx] : null;
        if (raw.resolved === true || raw.remove === true) {
            if (existing) {
                archived.push({ ...existing });
                threads.splice(existingIdx, 1);
            }
            continue;
        }
        if (existing) {
            if (THREAD_STAGES.includes(raw.stage)) {
                const cur = THREAD_STAGES.indexOf(existing.stage);
                const want = THREAD_STAGES.indexOf(raw.stage);
                existing.stage = THREAD_STAGES[Math.min(THREAD_STAGES.length - 1, Math.max(cur, Math.min(want, cur + 1)))];
            }
            if (raw.ttl !== undefined) existing.ttl = clampInt(raw.ttl, 0, 6, existing.ttl);
            if (note) existing.note = note;
            if (raw.act !== undefined) existing.act = clampInt(raw.act, 1, 4, existing.act);
            continue;
        }
        if (!note) continue;
        let nextSeq = 1;
        for (const t of threads) {
            const m = /^t(\d+)$/.exec(t.id);
            if (m) nextSeq = Math.max(nextSeq, Number(m[1]) + 1);
        }
        let newId = id || `t${nextSeq}`;
        while (threads.some((t) => t.id === newId)) newId = `t${++nextSeq}`;
        threads.push({
            id: newId.slice(0, 12),
            act: clampInt(raw.act, 1, 4, hot.arc.act),
            stage: 'plant',
            ttl: clampInt(raw.ttl, 0, 6, 3),
            note,
        });
    }

    const stageRank = { plant: 0, press: 1, reveal: 2 };
    while (threads.length > LIMITS.threads) {
        let victim = 0;
        for (let i = 1; i < threads.length; i++) {
            const a = threads[i];
            const b = threads[victim];
            const pa = stageRank[a.stage] * 10 + (6 - a.ttl);
            const pb = stageRank[b.stage] * 10 + (6 - b.ttl);
            if (pa < pb) victim = i;
        }
        archived.push({ ...threads[victim] });
        threads.splice(victim, 1);
    }
    if (archived.length) {
        cold.archivedThreads = [...cold.archivedThreads, ...archived].slice(-LIMITS.archivedThreads);
        flags.threadsArchived = archived.length;
    }
    return threads;
}

function makeEchoCue({ actorName, memory, hot, settings, rng }) {
    const vars = buildTemplateVars(hot, { actorName: actorName || null, rng, memory });
    const tpl = drawTemplate('daily_echo', { rng, vars });
    if (!tpl) return null;
    return { type: 'daily_echo', cue: tpl.text, stop: false };
}

function makeAntiRushCue({ hot, actorName, settings, rng }) {
    const vars = buildTemplateVars(hot, { actorName: actorName || null, rng });
    const tpl = drawTemplate('anti_rush', { rng, vars });
    return { type: 'anti_rush', cue: tpl?.text || '对方把话头截住，动作停在半步之外，只留一个没收回去的细节。', stop: false };
}

/* ------------------------------------------------------------------ */
/* Template variable helpers                                           */
/* ------------------------------------------------------------------ */

export function buildTemplateVars(hotRaw, { actorName = null, rng = Math.random, memory = null } = {}) {
    const hot = normalizeHotState(hotRaw);
    const actor = actorName && hot.cast[actorName]
        ? { name: actorName, cast: hot.cast[actorName] }
        : pickActor(hot);
    const props = ['桌上的杯子', '门边的伞', '半开的抽屉', '椅背上的外套', '茶几上的钥匙', '桌角的手机'];
    const hooks = ['门外的人', '楼下的车', '前台的电话', '走廊里的脚步声'];
    const pick = (arr) => arr[Math.floor(Math.min(0.999999, Math.max(0, Number(rng()) || 0)) * arr.length)] || arr[0];
    const mem = memory || actor?.cast?.memo?.slice(-1)[0] || '上次那件事';
    return {
        actor: actor?.name || '对方',
        player: '你',
        prop: pick(props),
        hook: pick(hooks),
        memory: mem,
    };
}

const FALLBACK_CUE_ZERO = { type: 'compress', cue: '', stop: false };

/** Local fallback when the queue is empty and the scene has gone flat. */
export function makeFallbackCue({ hot: hotRaw, settings: settingsRaw = {}, rng = Math.random, focus = null, vars = null, tastePolicy = null } = {}) {
    const hot = normalizeHotState(hotRaw);
    const settings = normalizeSettings(settingsRaw || {});
    const f = focus || (settings.castFocusMode === 'auto' ? hot.castFocus : settings.castFocusMode);
    let useCompress = Number(rng()) < (settings.storyMode === 'daily' ? 0.7 : 0.55);
    const policy = tastePolicy && typeof tastePolicy === 'object' ? tastePolicy : null;
    if (policy?.preferDirect) useCompress = true;
    if (policy?.preferSlowBurn) useCompress = Number(rng()) < 0.35;
    const cat = useCompress ? 'compress' : (f === 'solo' ? 'solo_spark' : (policy?.oneOnOne || policy?.forbiddenThirdParty ? 'daily_echo' : 'world_hook'));
    const templateVars = vars || buildTemplateVars(hot, { rng });
    const tpl = drawTemplate(cat, { rng, vars: templateVars });
    if (!tpl) return { ...FALLBACK_CUE_ZERO };
    return { type: cat === 'solo_spark' ? 'solo_spark' : cat, cue: tpl.text, stop: false };
}

/* ------------------------------------------------------------------ */
/* Auto-play / director trigger gates                                  */
/* ------------------------------------------------------------------ */

export function getAutoTurnLimit(settingsRaw = {}) {
    const s = normalizeSettings(settingsRaw || {});
    return clampInt(s.maxAutoTurns, 1, MAX_AUTO_TURNS, MAX_AUTO_TURNS);
}

export function canAutoContinue({
    hot = null, settings: settingsRaw = {}, lastTurn = null, autoTurns = 0,
    isGenerating = false, hasDraft = false, nextCueStop = false,
} = {}) {
    const s = normalizeSettings(settingsRaw || {});
    if (!s.enabled) return { ok: false, reason: 'disabled' };
    if (!s.autoPlay) return { ok: false, reason: 'off' };
    if (isGenerating) return { ok: false, reason: 'generating' };
    if (hasDraft) return { ok: false, reason: 'draft' };
    if (lastTurn && lastTurn.stop === true) return { ok: false, reason: 'stop' };
    if (nextCueStop === true) return { ok: false, reason: 'next-stop' };
    if (Number(autoTurns) >= getAutoTurnLimit(s)) return { ok: false, reason: 'limit' };
    return { ok: true, reason: 'ok' };
}

export function shouldRunDirector({ hot: hotRaw, cold: coldRaw = null, settings: settingsRaw = {}, force = false, forceReason = '', justChangedAct = false } = {}) {
    const hot = normalizeHotState(hotRaw);
    const settings = normalizeSettings(settingsRaw || {});
    if (!settings.enabled) return { run: false, reason: 'disabled' };
    if (hot.arc.l0 === '' || (coldRaw !== null && !normalizeColdState(coldRaw).storyBible)) {
        return { run: true, reason: 'bootstrap' };
    }
    if (force) return { run: true, reason: forceReason || 'manual' };
    if (!hot.queue.length) return { run: true, reason: 'queue-empty' };
    const flatPushEnabled = !settings.pauseRoadmap && settings.narrativePace !== 'slow_cook';
    if (flatPushEnabled && hot.pace.flatStreak >= FLAT_STREAK_THRESHOLD) return { run: true, reason: 'flat' };
    if (hot.threads.some((t) => t.ttl <= 1)) return { run: true, reason: 'thread-ttl' };
    if (justChangedAct && !hot.arc.l2.length) return { run: true, reason: 'new-act' };
    if (!hot.arc.l2.length) return { run: true, reason: 'l2-empty' };
    if (settings.showChoicesBar && hot.choices.length < LIMITS.choicesMin) return { run: true, reason: 'choices' };
    return { run: false, reason: 'idle' };
}

/* ------------------------------------------------------------------ */
/* One-time L1 edits                                                   */
/* ------------------------------------------------------------------ */

export function markSubsequentStale(hotRaw, id) {
    const hot = normalizeHotState(hotRaw);
    const idx = hot.arc.l1.findIndex((n) => n.id === id);
    if (idx < 0) return hot;
    hot.arc.l1 = hot.arc.l1.map((n, i) => (i > idx && !n.locked ? { ...n, stale: true } : n));
    return hot;
}

/** Manual edit or single-node reroll; later unlocked cards become stale. */
export function applyL1Reroll(hotRaw, id, newGoal) {
    const hot = normalizeHotState(hotRaw);
    const idx = hot.arc.l1.findIndex((n) => n.id === id);
    if (idx < 0) return { ok: false, reason: 'not-found', hot };
    if (hot.arc.l1[idx].locked) return { ok: false, reason: 'locked', hot };
    const goal = cleanString(newGoal, 120, '');
    if (!goal) return { ok: false, reason: 'empty', hot };
    hot.arc.l1[idx] = { ...hot.arc.l1[idx], goal, stale: false };
    hot.arc.l1 = hot.arc.l1.map((n, i) => (i > idx && !n.locked ? { ...n, stale: true } : n));
    return { ok: true, hot, changedId: id };
}

/* ------------------------------------------------------------------ */
/* Combined director response                                          */
/* ------------------------------------------------------------------ */

/**
 * Apply a parsed strict-JSON combined-director response to hot/cold.
 * Enforces relation gates, ±1 jumps, aff caps, crack events, thread caps/stages,
 * queue cap, choice sanitisation and scene/intimate anti-repeat.
 */
export function applyDirectorResponse({
    hot: hotRaw, cold: coldRaw, settings: settingsRaw = {}, response: responseRaw,
    rng = Math.random, suggestedIntimate = null, continueIntimate = false, dislikes = [],
} = {}) {
    const settings = normalizeSettings(settingsRaw || {});
    let hot = normalizeHotState(hotRaw);
    let cold = normalizeColdState(coldRaw);
    const res = isPlainObject(responseRaw) ? responseRaw : {};
    const flags = {
        antiRush: false, blocked: {}, transitions: [], echo: null, actChanged: false,
        threadsArchived: 0, eventsAdded: 0, replanArc: res.replanArc === true,
        l1Done: [], refillNeeded: false, flags: {}, blockedNewCast: [],
    };
    const guardExtra = [
        ...collectSensitiveTerms(hot, settings).hidden,
        ...(Array.isArray(dislikes) ? dislikes : []).map((d) => (typeof d === 'string' ? d : String(d?.rule ?? ''))).filter((d) => d.trim().length >= 2),
    ];

    // Pace (LLM-proposed values stay bounded; local post-update still owns flat streak).
    if (isPlainObject(res.pace)) {
        if (res.pace.tension !== undefined) hot.pace.tension = clampInt(res.pace.tension, 0, 100, hot.pace.tension);
        if (res.pace.heat !== undefined) hot.pace.heat = clampInt(res.pace.heat, 0, 100, hot.pace.heat);
        if (res.pace.cooldown !== undefined) hot.pace.cooldown = clampInt(res.pace.cooldown, 0, 3, hot.pace.cooldown);
    }

    // L1 completion + at most one act advance.
    if (Array.isArray(res.l1Done)) {
        const doneIds = new Set(cleanStringArray(res.l1Done, { maxItems: 20, maxLen: 12 }));
        for (const node of hot.arc.l1) {
            if (doneIds.has(node.id) && !node.done) {
                node.done = true;
                flags.l1Done.push(node.id);
            }
        }
    }
    const curAct = hot.arc.act;
    const actNodes = hot.arc.l1.filter((n) => n.act === curAct);
    if (curAct < 4 && actNodes.length > 0 && actNodes.every((n) => n.done)) {
        hot.arc.act = curAct + 1;
        hot.arc.l2 = [];
        flags.actChanged = true;
    }

    // L2 current act (complete replacement; locked nodes survive; skipped on act change).
    if (!flags.actChanged && Array.isArray(res.l2)) {
        const existingLocked = hot.arc.l2.filter((n) => n.locked);
        const incoming = [];
        const seen = new Set();
        for (const raw of res.l2) {
            if (!isPlainObject(raw)) continue;
            const id = cleanString(raw.id, 12, '');
            if (id && seen.has(id)) continue;
            const lockedExisting = id ? existingLocked.find((n) => n.id === id) : null;
            if (lockedExisting) {
                if (!seen.has(id)) {
                    incoming.push(lockedExisting);
                    seen.add(id);
                }
                continue;
            }
            const node = normalizeL2Node(raw, incoming.length);
            if (!node) continue;
            if (seen.has(node.id)) continue;
            seen.add(node.id);
            incoming.push(node);
        }
        for (const locked of existingLocked) {
            if (!seen.has(locked.id)) {
                incoming.push(locked);
                seen.add(locked.id);
            }
        }
        hot.arc.l2 = incoming.slice(0, LIMITS.l2);
    }
    if (Array.isArray(res.l2Done)) {
        for (const id of cleanStringArray(res.l2Done, { maxItems: 10, maxLen: 12 })) {
            const n = hot.arc.l2.find((x) => x.id === id);
            if (n) n.done = true;
        }
    }
    if (flags.actChanged) hot.arc.l2 = [];

    // Cast: hard relation / aff / crack locks.
    const proposals = isPlainObject(res.cast) ? res.cast : {};
    const direct = settings.intimacyMode === 'direct';
    let echoMemory = null;
    let echoActor = null;

    for (const [rawName, rawProp] of Object.entries(proposals)) {
        const name = cleanString(rawName, 24, '');
        if (!name || !isPlainObject(rawProp)) continue;
        const existed = !!hot.cast[name];
        // Solo focus never silently adds rivals / unrelated third parties, even
        // if the model ignored the instruction.
        if (!existed && hot.castFocus === 'solo') {
            flags.blockedNewCast = flags.blockedNewCast || [];
            flags.blockedNewCast.push(name);
            continue;
        }
        if (!existed && Object.keys(hot.cast).length >= LIMITS.cast) continue;
        const c = existed ? deepClone(hot.cast[name]) : normalizeCastEntry(name, {});
        const oldRel = c.rel;
        const curRank = STAGE_INDEX[oldRel];
        const proposedRel = STAGES.includes(rawProp.rel) ? rawProp.rel : oldRel;
        const rawRank = STAGE_INDEX[proposedRel];
        let candRank = Math.max(0, Math.min(STAGES.length - 1, Math.max(curRank - 1, Math.min(curRank + 1, rawRank))));
        if (rawProp.gateMet === true) c.gateMet = true;
        const effectiveGate = c.gateMet === true || direct;
        // Any proposal toward crack/commit without a met gate counts as rushing,
        // even when the ±1 clamp would only land on probe/tangle.
        const blocked = rawRank >= STAGE_INDEX.crack && curRank <= STAGE_INDEX.tangle && !effectiveGate;
        if (candRank >= STAGE_INDEX.crack && curRank <= STAGE_INDEX.tangle && !effectiveGate) {
            candRank = Math.min(candRank, STAGE_INDEX.tangle);
        }
        const newRel = STAGES[candRank];

        // Aff: gain cap per mode; blocked rushing grants almost nothing.
        let gainCap = RELATION_GAIN_CAPS[settings.intimacyMode] ?? 6;
        if (blocked) gainCap = Math.min(gainCap, 2);
        if (candRank >= STAGE_INDEX.crack && effectiveGate) gainCap = direct ? 20 : Math.max(gainCap, 10);
        const rawDelta = Number.isFinite(Number(rawProp.affDelta))
            ? Number(rawProp.affDelta)
            : (Number.isFinite(Number(rawProp.aff)) ? Number(rawProp.aff) - c.aff : 0);
        const delta = clampNumber(rawDelta, -20, gainCap, 0);
        let ceiling = 100;
        if (!direct && candRank <= STAGE_INDEX.tangle) {
            ceiling = Math.max(c.aff, LIMITS.affCaps[candRank]);
        }
        c.aff = clampInt(c.aff + delta, 0, ceiling, c.aff);

        // Guard: trust can lower it, but guard never jumps up wildly.
        const rawGuardDelta = Number.isFinite(Number(rawProp.guardDelta))
            ? Number(rawProp.guardDelta)
            : (Number.isFinite(Number(rawProp.guard)) ? Number(rawProp.guard) - c.guard : 0);
        c.guard = clampInt(c.guard + clampNumber(rawGuardDelta, -15, 8, 0), 0, 100, c.guard);

        // Arc anchors: truth/gate/flaw/actorMask/vibe may be deepened; voice is user-owned.
        if (rawProp.gate !== undefined && cleanString(rawProp.gate, 90, '')) c.gate = cleanString(rawProp.gate, 90, c.gate);
        if (rawProp.flaw !== undefined && cleanString(rawProp.flaw, 80, '')) c.flaw = cleanString(rawProp.flaw, 80, c.flaw);
        if (rawProp.truth !== undefined && cleanString(rawProp.truth, 140, '')) c.truth = cleanString(rawProp.truth, 140, c.truth);
        if (rawProp.actorMask !== undefined && cleanString(rawProp.actorMask, 80, '')) c.actorMask = cleanString(rawProp.actorMask, 80, c.actorMask);
        if (rawProp.vibe !== undefined && cleanString(rawProp.vibe, 24, '')) c.vibe = cleanString(rawProp.vibe, 24, c.vibe);
        if (REL_ROLES.includes(rawProp.relRole)) c.relRole = rawProp.relRole;

        // Crack: only a real event that hits the flaw can add one point, max 3.
        if (rawProp.flawHit === true) c.crack = Math.min(3, c.crack + 1);

        // Hot memory slots roll; cold archives grow and dedupe forever.
        const incomingMemo = cleanStringArray(rawProp.memo, { maxItems: LIMITS.memoHot, maxLen: 12 });
        const incomingAspects = cleanStringArray(rawProp.aspects, { maxItems: LIMITS.aspectsHot, maxLen: 24 });
        c.memo = cleanStringArray([...c.memo, ...incomingMemo], { maxItems: LIMITS.memoHot, maxLen: 12, keepLast: true });
        c.aspects = cleanStringArray([...c.aspects, ...incomingAspects], { maxItems: LIMITS.aspectsHot, maxLen: 24, keepLast: true });
        archiveColdList(cold.coldMemo, name, [...incomingMemo, ...c.memo]);
        archiveColdList(cold.coldAspects, name, [...incomingAspects, ...c.aspects]);

        if (newRel === 'crack' || newRel === 'commit') c.gateMet = true;
        const oldVibe = c.vibe;

        if (newRel !== oldRel) {
            c.rel = newRel;
            flags.transitions.push({ name, from: oldRel, to: newRel });
        }

        // Commit transition: guaranteed old-memory echo if one is available.
        const enteringCommit = oldRel !== 'commit' && newRel === 'commit';
        const coldMemos = cold.coldMemo[name] || [];
        if (enteringCommit) {
            if (coldMemos.length) {
                const idx = Math.floor(Math.min(0.999999, Math.max(0, Number(rng()) || 0)) * coldMemos.length);
                echoMemory = coldMemos[idx];
                echoActor = name;
                flags.echo = { name, memory: echoMemory };
            }
        } else if (newRel === 'commit' && coldMemos.length && Number(rng()) < ECHO_PROBABILITY) {
            const idx = Math.floor(Math.min(0.999999, Math.max(0, Number(rng()) || 0)) * coldMemos.length);
            echoMemory = coldMemos[idx];
            echoActor = name;
            flags.echo = { name, memory: echoMemory };
        }
        void oldVibe;

        hot.cast[name] = normalizeCastEntry(name, c);
        if (blocked) {
            flags.antiRush = true;
            flags.blocked[name] = { from: oldRel, attempted: proposedRel, to: newRel, reason: 'gate-not-met' };
        }
    }

    // Threads.
    hot.threads = mergeThreads(hot, cold, res.threads, flags);

    // Queue: anti-rush completely replaces the beat; otherwise preserve leftovers + append.
    const incomingCues = Array.isArray(res.queue) ? res.queue.map(normalizeCue).filter(Boolean) : [];
    if (flags.antiRush) {
        const names = Object.keys(flags.blocked);
        const actor = names[0] || pickActor(hot)?.name || null;
        const anti = makeAntiRushCue({ hot, actorName: actor, settings, rng });
        hot.queue = [normalizeCue(anti)].filter(Boolean);
    } else {
        hot.queue = mergeQueues(hot.queue, incomingCues);
        if (echoMemory && echoActor) {
            const echoCue = makeEchoCue({ actorName: echoActor, memory: echoMemory, hot, settings, rng });
            if (echoCue && !hot.queue.some((c) => c.type === 'daily_echo' && c.cue === echoCue.cue)) {
                hot.queue = mergeQueues(hot.queue, [echoCue]);
            }
        }
    }

    // Offscreen world movement.
    if (typeof res.offscreen === 'string') hot.offscreen = cleanString(res.offscreen, 120, hot.offscreen);

    // Visible choices: sanitizer guarantees 3-4 safe options when the bar is enabled.
    if (settings.showChoicesBar) {
        const source = Array.isArray(res.choices) ? res.choices : hot.choices;
        hot.choices = sanitizeChoices(source, {
            hot, settings, futureQueue: hot.queue, ensureMinimum: true, rng, extraHidden: guardExtra,
        });
    } else {
        hot.choices = [];
    }

    // Pending check.
    if (Object.prototype.hasOwnProperty.call(res, 'pendingCheck')) {
        hot.pendingCheck = sanitizePendingCheck(res.pendingCheck, { hot, settings, futureQueue: hot.queue, extraHidden: guardExtra });
    } else if (settings.diceMode === 'off') {
        hot.pendingCheck = null;
    }

    // Events (small refill batches).
    if (Array.isArray(res.newEvents)) {
        const castNames = Object.keys(hot.cast || {});
        const cards = filterGeneratedEventCards(res.newEvents, { castNames, focus: hot.castFocus, requireAnchor: false });
        const { cold: nextCold, added } = appendEventCards(cold, cards);
        cold = nextCold;
        flags.eventsAdded = added.length;
    }

    // Scene fingerprint and intimate variation / rest.
    applySceneFeedback(hot, cold, res, { settings, suggestedIntimate, continueIntimate, flags });

    // Queue leak guard (hidden data / banned words) after cast updates.
    hot.queue = hot.queue
        .map((cue) => ({ ...cue, cue: sanitizeActorCue(cue.cue, { hot, settings, extraHidden: guardExtra }) }))
        .filter((cue) => cue.cue && stripPunctuation(cue.cue).length > 0)
        .slice(0, LIMITS.queue);

    if (hot.queue.length) hot.pace.flatStreak = 0;

    flags.refillNeeded = needsEventRefill(cold.eventDeck, { act: hot.arc.act, focus: hot.castFocus });
    flags.cuesQueued = hot.queue.length;
    flags.choicesCount = hot.choices.length;
    flags.needsChoicesRefresh = settings.showChoicesBar && hot.choices.length < LIMITS.choicesMin;

    const fitted = fitSnapshot(hot);
    return { hot: fitted, cold, flags };
}

/* ------------------------------------------------------------------ */
/* Small public helpers                                                */
/* ------------------------------------------------------------------ */

export function makeTemplateCue(cat, { hot, settings, actorName = null, stage = null, rng = Math.random, memory = null } = {}) {
    const vars = buildTemplateVars(hot, { actorName, rng, memory });
    const tpl = drawTemplate(cat, { stage, rng, vars });
    if (!tpl) return null;
    const cue = normalizeCue({ type: cat === 'twist' ? 'twist' : cat, cue: tpl.text, stop: false });
    return cue;
}

export function addAntiRushToQueue(hotRaw, actorName, { settings: settingsRaw = {}, rng = Math.random } = {}) {
    const hot = normalizeHotState(hotRaw);
    const settings = normalizeSettings(settingsRaw || {});
    const cue = makeAntiRushCue({ hot, actorName, settings, rng });
    return { ...hot, queue: [normalizeCue(cue)].filter(Boolean).slice(0, LIMITS.queue) };
}

export const ENGINE_CONSTANTS = Object.freeze({
    SHORT_INPUT_MAX,
    FLAT_STREAK_THRESHOLD,
    ECHO_PROBABILITY,
    MAX_AUTO_TURNS,
    BASE_WEIGHTS,
});
