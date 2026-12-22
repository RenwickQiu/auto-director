/**
 * AutoDirector taste book — pure JS, no host/DOM/LLM dependencies.
 *
 * A transparent, editable rule notebook (not a black-box weight table).
 * Two layers: globalTaste (extension settings) and cardTaste (per-card/chat).
 * High-signal explicit feedback sits in a small bounded feedbackQueue and is
 * distilled by a rare LLM call into short, editable rules.
 */

export const TASTE_CATEGORIES = Object.freeze(['likes', 'dislikes', 'stylePref']);
export const TASTE_LIMITS = Object.freeze({ likes: 10, dislikes: 10, stylePref: 6 });
export const PREFERENCE_CATEGORIES = Object.freeze(['tropes', 'kinks', 'style', 'exclusions']);
export const PREFERENCE_LIMITS = Object.freeze({ tropes: 8, kinks: 10, style: 6, exclusions: 10 });
export const PERSPECTIVES = Object.freeze(['protagonist_active', 'protagonist_passive', 'mutual', 'neutral']);
export function normalizePerspective(value) {
    const p = String(value ?? '').trim();
    if (PERSPECTIVES.includes(p)) return p;
    if (p === 'protagonist_victim') return 'protagonist_passive';
    return 'neutral';
}
export const POLARITIES = Object.freeze(['prefer', 'avoid']);
export const PREFERENCE_STATUSES = Object.freeze(['inferred', 'confirmed']);
export const PREFERENCE_TAG_MAX = 16;
export const PREFERENCE_NOTE_MAX = 40;
export const PREFERENCE_ID_PREFIX = Object.freeze({ tropes: 'tr', kinks: 'kk', style: 'sy', exclusions: 'ex' });
export const TASTE_RULE_MAX = 28;
export const FEEDBACK_QUEUE_MAX = 12;
export const DISTILL_THRESHOLD = 4;
export const FEEDBACK_NOTE_MAX = 160;
export const FEEDBACK_BEFORE_AFTER_MAX = 120;
export const FEEDBACK_SLICE_MAX = 80;
export const TASTE_ID_PREFIX = Object.freeze({ likes: 'tk', dislikes: 'td', stylePref: 'ts', tropes: 'tr', kinks: 'kk', style: 'sy', exclusions: 'ex' });
export const TASTE_CATEGORY_LABELS = Object.freeze({ likes: '喜欢', dislikes: '不喜欢', stylePref: '文风偏好' });

export const TASTE_BUNDLE_FORMAT = 'auto-director-taste';
export const TASTE_BUNDLE_VERSION = 1;

export const BEHAVIOR_DIGEST_MAX = 10;
export const BEHAVIOR_RECORD_MAX = 80;
export const BEHAVIOR_USER_DELTA_MAX = 26;
export const BEHAVIOR_OUTCOME_MAX = 32;
export const BEHAVIOR_SIG_LEN = 8;
export const PROFILE_FIELDS = Object.freeze(['agency', 'conflictPref', 'romancePref', 'rewardHook']);
export const PROFILE_FIELD_LABELS = Object.freeze({
    agency: '行动风格', conflictPref: '冲突口味', romancePref: '恋爱口味', rewardHook: '爽点回报',
});
export const PROFILE_TEXT_MAX = 160;
export const PROFILE_EVIDENCE_MIN = 2;
export const DISMISSED_GUESSES_MAX = 20;
export const CUSTOM_FIT_MAX = 180;
export const DEFAULT_SURPRISE_SLOT = '保留 20%~30% 超出习惯套路的未知变数，防止一眼看穿';
export const DECK_TILT_CATS = Object.freeze(['main', 'bond', 'world', 'daily', 'solo']);
export const CHOICE_TONES = Object.freeze(['safe', 'bold', 'tease', 'probe', 'skip', 'custom']);

export const FEEDBACK_KINDS = Object.freeze({
    floor_up: '楼层对味',
    floor_down: '楼层踩雷',
    edit_outline: '手改大纲',
    edit_author_intent: '手改作者意图',
    edit_voice: '手改声线',
    change_direction: '换个走向原因',
    director_preference: '导演私聊长期偏好',
    inferred_candidate: '复盘推测候选',
});

const ALLOWED_FEEDBACK_KINDS = new Set(Object.keys(FEEDBACK_KINDS));
const RULE_STRIP_RE = /[。.!！?？；;，,、：:\s]+$/g;
const NEGATIVE_STYLE_RE = /(?:不要|别|禁止|严禁|避免|绝不|不能|不许|勿|切忌|讨厌|不喜欢|反感|少用|别用|\bdon't\b|\bdo not\b|\bnever\b|\bavoid\b)/i;
const LONG_TERM_RE = /(?:以后都|以后别|以后不要|以后每次|以后再|每次都要|每次都别|每次不要|我喜欢这种|我喜欢那种|我喜欢这样|我喜欢那样|我喜欢这种感觉|我讨厌这种|我讨厌那种|我讨厌这样|我讨厌这种感觉|别再这么|再也不要|永远不要|永远别|长期偏好|长期口味|我的口味|记住我(?:的)?偏好|记一下.{0,12}(?:以后|偏好|口味)|从今往后)/;

/* ------------------------------------------------------------------ */
/* Tiny local helpers                                                  */
/* ------------------------------------------------------------------ */

function isPlainObject(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v);
}

function clipChars(value, max) {
    return Array.from(String(value ?? '')).slice(0, Math.max(0, max)).join('');
}

function cleanLine(value, max) {
    return clipChars(String(value ?? '').replace(/\s+/g, ' ').trim(), max);
}

/** A rule body is short, single-line, and has no trailing punctuation. */
export function normalizeRuleText(value) {
    let s = String(value ?? '').replace(/\s+/g, ' ').trim();
    s = clipChars(s, TASTE_RULE_MAX).replace(RULE_STRIP_RE, '').trim();
    // Avoid trimming down to nothing after removing punctuation.
    if (!s) return '';
    return clipChars(s, TASTE_RULE_MAX);
}

function ruleKey(rule) {
    return String(rule ?? '').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
}

function validId(id) {
    return typeof id === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(id);
}

function collectIds(...tastes) {
    const used = new Set();
    for (const t of tastes) {
        if (!t || typeof t !== 'object') continue;
        for (const cat of [...TASTE_CATEGORIES, ...PREFERENCE_CATEGORIES]) {
            for (const item of Array.isArray(t[cat]) ? t[cat] : []) {
                if (item && validId(item.id)) used.add(item.id);
            }
        }
    }
    return used;
}

function nextRuleId(category, used) {
    const prefix = TASTE_ID_PREFIX[category] || 'tk';
    let n = 1;
    while (used.has(`${prefix}${n}`)) n++;
    const id = `${prefix}${n}`;
    used.add(id);
    return id;
}

/* ------------------------------------------------------------------ */
/* Taste layers                                                        */
/* ------------------------------------------------------------------ */

export function emptyTaste() {
    return {
        likes: [], dislikes: [], stylePref: [],
        tropes: [], kinks: [], style: [], exclusions: [],
    };
}

/**
 * Normalize/cap one taste layer. Pinned rules survive over-cap trimming first.
 * IDs stay stable when valid; missing/duplicate IDs are regenerated.
 */
export function normalizeTaste(raw, { limits = TASTE_LIMITS } = {}) {
    const r = isPlainObject(raw) ? raw : {};
    const out = emptyTaste();
    const usedIds = new Set();

    for (const cat of TASTE_CATEGORIES) {
        const limit = limits[cat] ?? TASTE_LIMITS[cat];
        const items = [];
        const seenRules = new Set();
        for (const rawItem of Array.isArray(r[cat]) ? r[cat] : []) {
            const item = typeof rawItem === 'string' ? { rule: rawItem } : rawItem;
            if (!isPlainObject(item)) continue;
            const rule = normalizeRuleText(item.rule);
            if (!rule) continue;
            const key = ruleKey(rule);
            if (!key || seenRules.has(key)) continue;
            seenRules.add(key);
            const pinned = item.pinned === true;
            const isNew = item.isNew === true;
            const origin = item.origin === 'inferred' ? 'inferred' : 'explicit';
            let id = validId(item.id) && !usedIds.has(item.id) ? item.id : '';
            if (!id) id = nextRuleId(cat, usedIds);
            else usedIds.add(id);
            items.push({ id, rule, pinned, isNew, origin });
        }
        // Hard cap: pinned rules are kept first, then the earliest remaining rules.
        const pinnedItems = items.filter((i) => i.pinned);
        const otherItems = items.filter((i) => !i.pinned);
        out[cat] = [...pinnedItems, ...otherItems].slice(0, limit);
    }

    // v8 learned preferences: perspective+polarity are part of identity, so
    // "protagonist_active/prefer" and "protagonist_passive/avoid" never merge.
    for (const cat of PREFERENCE_CATEGORIES) {
        const limit = PREFERENCE_LIMITS[cat];
        const items = [];
        const seen = new Set();
        for (const rawItem of Array.isArray(r[cat]) ? r[cat] : []) {
            const item = typeof rawItem === 'string' ? { tag: rawItem } : rawItem;
            if (!isPlainObject(item)) continue;
            const tag = cleanLine(item.tag, PREFERENCE_TAG_MAX);
            if (!tag) continue;
            const perspective = normalizePerspective(item.perspective);
            const polarity = POLARITIES.includes(item.polarity) ? item.polarity : (cat === 'exclusions' ? 'avoid' : 'prefer');
            const key = `${ruleKey(tag)}|${perspective}|${polarity}`;
            if (seen.has(key)) continue;
            seen.add(key);
            let id = validId(item.id) && !usedIds.has(item.id) ? item.id : '';
            if (!id) id = nextRuleId(cat, usedIds);
            else usedIds.add(id);
            items.push({
                id, tag, perspective, polarity,
                note: cleanLine(item.note, PREFERENCE_NOTE_MAX),
                status: item.status === 'confirmed' ? 'confirmed' : 'inferred',
                evidenceCount: Math.max(0, Math.min(99, Math.round(Number(item.evidenceCount) || 0))),
                evidence: cleanLine(item.evidence, 120),
                pinned: item.pinned === true,
                isNew: item.isNew === true,
            });
        }
        const pinnedItems = items.filter((i) => i.pinned);
        const otherItems = items.filter((i) => !i.pinned);
        out[cat] = [...pinnedItems, ...otherItems].slice(0, limit);
    }
    return out;
}

export function countTasteRules(taste) {
    const t = normalizeTaste(taste);
    return TASTE_CATEGORIES.reduce((sum, cat) => sum + t[cat].length, 0);
}

export function flattenTasteRules(taste, category = null) {
    const t = normalizeTaste(taste);
    const cats = category ? [category] : TASTE_CATEGORIES;
    return cats.flatMap((cat) => t[cat].map((item) => ({ ...item, category: cat })));
}

/** Card-first merged rules for one category (deduped by normalized text). */
export function mergedTasteRules(cardTaste, globalTaste, category) {
    const card = normalizeTaste(cardTaste);
    const global = normalizeTaste(globalTaste);
    if (!TASTE_CATEGORIES.includes(category)) return [];
    const seen = new Set();
    const out = [];
    for (const [layerName, layer] of [['card', card], ['global', global]]) {
        for (const item of layer[category]) {
            const key = ruleKey(item.rule);
            if (seen.has(key)) continue;
            seen.add(key);
            out.push({ ...item, scope: layerName });
        }
    }
    return out;
}

/**
 * Apply LLM distillation patches to a taste layer (normally cardTaste).
 * Pinned rules are never overwritten or removed. New/changed rules get isNew.
 * Duplicate rules are merged by normalized text; overflow drops oldest unpinned.
 */
export function applyTastePatches(tasteRaw, patchesRaw) {
    const base = normalizeTaste(tasteRaw);
    const patches = patchesRaw;
    const applied = [];
    const rejected = [];
    if (!isPlainObject(patches)) {
        return { valid: false, taste: base, applied, rejected: [{ reason: 'bad-patches' }] };
    }
    const present = TASTE_CATEGORIES.filter((cat) => Object.prototype.hasOwnProperty.call(patches, cat));
    const valid = present.length > 0 && present.every((cat) => Array.isArray(patches[cat]));
    if (!valid) {
        return { valid: false, taste: base, applied, rejected: [{ reason: 'bad-category-array' }] };
    }

    const taste = normalizeTaste(base);
    const used = collectIds(taste);
    for (const cat of present) {
        const list = taste[cat];
        const limit = TASTE_LIMITS[cat];
        for (const rawPatch of patches[cat]) {
            const patch = typeof rawPatch === 'string' ? { rule: rawPatch } : rawPatch;
            if (!isPlainObject(patch)) {
                rejected.push({ category: cat, reason: 'bad-patch' });
                continue;
            }
            const requestedAction = String(patch.action ?? patch.op ?? '').toLowerCase();
            const action = ['add', 'update', 'merge', 'remove'].includes(requestedAction)
                ? requestedAction
                : (patch.remove === true ? 'remove' : (patch.id ? 'update' : 'add'));
            const id = validId(patch.id) ? patch.id : '';
            if (action === 'remove') {
                if (!id) { rejected.push({ category: cat, reason: 'missing-id' }); continue; }
                const idx = list.findIndex((r) => r.id === id);
                if (idx < 0) { rejected.push({ category: cat, reason: 'not-found', id }); continue; }
                if (list[idx].pinned) { rejected.push({ category: cat, reason: 'pinned', id }); continue; }
                list.splice(idx, 1);
                applied.push({ category: cat, op: 'remove', id });
                continue;
            }

            const rule = normalizeRuleText(patch.rule ?? patch.text);
            if (!rule) { rejected.push({ category: cat, reason: 'invalid-rule', id }); continue; }
            const key = ruleKey(rule);
            const incomingOrigin = patch.origin === 'inferred' || patch.origin === 'explicit' ? patch.origin : null;
            let targetIdx = id ? list.findIndex((r) => r.id === id) : -1;
            if (targetIdx < 0) {
                // Merge into an existing rule with the same normalized text if present.
                targetIdx = list.findIndex((r) => ruleKey(r.rule) === key);
            }
            if (targetIdx >= 0) {
                const target = list[targetIdx];
                if (target.pinned) { rejected.push({ category: cat, reason: 'pinned', id: target.id }); continue; }
                if (action === 'add' && id && !list.some((r) => r.id === id) && ruleKey(target.rule) !== key) {
                    // An add with a new id whose text collides with another rule: merge/dedupe by skipping.
                    rejected.push({ category: cat, reason: 'duplicate', id: target.id });
                    continue;
                }
                if (ruleKey(target.rule) === key) {
                    // Already present: dedupe only; untouched old rules keep their state.
                    applied.push({ category: cat, op: 'dedupe', id: target.id });
                    continue;
                }
                // A different rule text targeting the same existing rule is a merge/update.
                const needsMerge = list.some((r, i) => i !== targetIdx && ruleKey(r.rule) === key);
                if (needsMerge) {
                    const other = list.find((r, i) => i !== targetIdx && ruleKey(r.rule) === key);
                    if (other?.pinned) {
                        // Merge into the pinned duplicate and drop this unpinned target.
                        list.splice(targetIdx, 1);
                        applied.push({ category: cat, op: 'merge-into-pinned', id: target.id });
                        continue;
                    }
                    rejected.push({ category: cat, reason: 'duplicate', id: target.id });
                    continue;
                }
                list[targetIdx] = { ...target, rule, isNew: true, origin: incomingOrigin ?? target.origin };
                applied.push({ category: cat, op: 'update', id: target.id });
                continue;
            }

            // Add a new rule. New rules never start pinned.
            if (list.length >= limit && list.every((r) => r.pinned)) {
                rejected.push({ category: cat, reason: 'cap-pinned', rule });
                continue;
            }
            let newId = id && !used.has(id) ? id : '';
            if (!newId) newId = nextRuleId(cat, used);
            else used.add(newId);
            list.push({ id: newId, rule, pinned: false, isNew: true, origin: incomingOrigin || 'explicit' });
            applied.push({ category: cat, op: 'add', id: newId, rule });
        }

        // Deduplicate (keep pinned if two rules collide; otherwise the earlier one).
        for (let i = 0; i < list.length; i++) {
            const key = ruleKey(list[i].rule);
            for (let j = list.length - 1; j > i; j--) {
                if (ruleKey(list[j].rule) !== key) continue;
                if (list[j].pinned && !list[i].pinned) {
                    list.splice(i, 1);
                    i--;
                    break;
                }
                list.splice(j, 1);
            }
        }
        // Hard cap: trim oldest unpinned; pinned rules are never auto-deleted.
        while (list.length > limit) {
            const idx = list.findIndex((r) => !r.pinned);
            if (idx < 0) break;
            list.splice(idx, 1);
        }
        // If pathological input has more pinned rules than the cap, keep the first limit pinned only.
        if (list.length > limit) list.length = limit;
    }
    return { valid: true, taste: normalizeTaste(taste), applied, rejected };
}

/** Manual edit by the user (allowed even for pinned rules). */
export function updateTasteRule(tasteRaw, category, id, ruleRaw) {
    const taste = normalizeTaste(tasteRaw);
    if (!TASTE_CATEGORIES.includes(category)) return { ok: false, reason: 'bad-category', taste };
    const list = taste[category];
    const idx = list.findIndex((r) => r.id === id);
    if (idx < 0) return { ok: false, reason: 'not-found', taste };
    const rule = normalizeRuleText(ruleRaw);
    if (!rule) return { ok: false, reason: 'empty-rule', taste };
    const key = ruleKey(rule);
    if (list.some((r, i) => i !== idx && ruleKey(r.rule) === key)) return { ok: false, reason: 'duplicate', taste };
    list[idx] = { ...list[idx], rule, isNew: false };
    return { ok: true, taste, id };
}

export function deleteTasteRule(tasteRaw, category, id) {
    const taste = normalizeTaste(tasteRaw);
    if (!TASTE_CATEGORIES.includes(category)) return { ok: false, reason: 'bad-category', taste };
    const list = taste[category];
    const idx = list.findIndex((r) => r.id === id);
    if (idx < 0) return { ok: false, reason: 'not-found', taste };
    list.splice(idx, 1);
    return { ok: true, taste };
}

export function toggleTastePinned(tasteRaw, category, id, pinned = null) {
    const taste = normalizeTaste(tasteRaw);
    if (!TASTE_CATEGORIES.includes(category)) return { ok: false, reason: 'bad-category', taste };
    const list = taste[category];
    const idx = list.findIndex((r) => r.id === id);
    if (idx < 0) return { ok: false, reason: 'not-found', taste };
    const next = pinned === null ? !list[idx].pinned : pinned === true;
    list[idx] = { ...list[idx], pinned: next, isNew: next ? false : list[idx].isNew };
    return { ok: true, taste, pinned: next };
}

/**
 * Promote one card rule into globalTaste (move semantics to avoid duplicates).
 * Rejects if the global category is already full.
 */
export function promoteToGlobal({ cardTaste: cardRaw, globalTaste: globalRaw, category, id } = {}) {
    const card = normalizeTaste(cardRaw);
    const global = normalizeTaste(globalRaw);
    if (!TASTE_CATEGORIES.includes(category)) return { ok: false, reason: 'bad-category', cardTaste: card, globalTaste: global };
    const list = card[category];
    const idx = list.findIndex((r) => r.id === id);
    if (idx < 0) return { ok: false, reason: 'not-found', cardTaste: card, globalTaste: global };
    const rule = list[idx];
    const gList = global[category];
    const existing = gList.find((r) => ruleKey(r.rule) === ruleKey(rule.rule));
    if (!existing && gList.length >= TASTE_LIMITS[category]) {
        return { ok: false, reason: 'global-full', cardTaste: card, globalTaste: global };
    }
    if (existing) {
        // Already global: only remove the local copy.
        list.splice(idx, 1);
        return { ok: true, alreadyGlobal: true, cardTaste: normalizeTaste(card), globalTaste: normalizeTaste(global) };
    }
    const used = collectIds(global);
    let newId = validId(rule.id) && !used.has(rule.id) ? rule.id : '';
    if (!newId) newId = nextRuleId(category, used);
    gList.push({ id: newId, rule: rule.rule, pinned: rule.pinned, isNew: rule.isNew, origin: rule.origin });
    list.splice(idx, 1);
    return { ok: true, alreadyGlobal: false, cardTaste: normalizeTaste(card), globalTaste: normalizeTaste(global), promotedId: newId };
}

/* ------------------------------------------------------------------ */
/* v8 perspective-aware preference model                               */
/* ------------------------------------------------------------------ */

export const PREFERENCE_LABELS = Object.freeze({ tropes: '题材与关系', kinks: '情趣与玩法', style: '叙事风格', exclusions: '排除项' });
export const PERSPECTIVE_LABELS = Object.freeze({
    protagonist_active: '主角主动方', protagonist_passive: '主角承受方', mutual: '双向平等', neutral: '视角无关',
});

export function preferenceKey(item) {
    const i = isPlainObject(item) ? item : {};
    return `${ruleKey(i.tag || '')}|${i.perspective || 'neutral'}|${i.polarity || 'prefer'}`;
}

function preferenceDismissKey(category, item) {
    return `pref:${category}:${preferenceKey(item)}`;
}

function isDismissedPreference(dismissedRaw, category, item) {
    const key = preferenceDismissKey(category, item);
    const bare = preferenceKey(item);
    for (const entry of normalizeDismissedGuesses(dismissedRaw)) {
        if (entry === key || entry === bare) return true;
        if (entry.startsWith(`pref:${category}:`)) {
            const body = entry.slice(`pref:${category}:`.length);
            if (body === bare) return true;
        }
    }
    return false;
}

function acceptedPreferenceEvidence(raw, digest, source) {
    if (source === 'manual') return { ok: true, turns: [], count: Math.max(0, Number(raw.evidenceCount) || 0) };
    const validTurns = new Set(normalizeBehaviorDigest(digest).map((r) => r.turn));
    const turns = [...new Set((Array.isArray(raw.evidenceTurns) ? raw.evidenceTurns : [])
        .map(Number).filter((n) => Number.isInteger(n) && validTurns.has(n)))];
    return { ok: turns.length >= 2, turns, count: turns.length };
}

/**
 * Apply LLM/user-driven preference updates to one taste layer. Identity is
 * (tag, perspective, polarity); active "cuckold others" and passive "be
 * cuckolded" can therefore coexist and never overwrite each other.
 */
export function applyPreferenceUpdates(tasteRaw, updatesRaw, { digest = [], dismissedGuesses = [], source = 'inferred' } = {}) {
    const taste = normalizeTaste(tasteRaw);
    const update = isPlainObject(updatesRaw) ? updatesRaw : {};
    const accepted = [];
    const rejected = [];
    const dismissed = normalizeDismissedGuesses(dismissedGuesses);
    const usedIds = collectIds(taste);
    for (const cat of PREFERENCE_CATEGORIES) {
        if (!Array.isArray(update[cat])) continue;
        const list = taste[cat];
        const limit = PREFERENCE_LIMITS[cat];
        for (const rawItem of update[cat]) {
            const raw = typeof rawItem === 'string' ? { tag: rawItem } : rawItem;
            if (!isPlainObject(raw)) { rejected.push({ category: cat, reason: 'bad-shape' }); continue; }
            const tag = cleanLine(raw.tag, PREFERENCE_TAG_MAX);
            if (!tag) { rejected.push({ category: cat, reason: 'empty-tag' }); continue; }
            const perspective = normalizePerspective(raw.perspective);
            const polarity = POLARITIES.includes(raw.polarity) ? raw.polarity : (cat === 'exclusions' ? 'avoid' : 'prefer');
            const itemIdentity = { tag, perspective, polarity };
            if (isDismissedPreference(dismissed, cat, itemIdentity)) { rejected.push({ category: cat, tag, reason: 'dismissed' }); continue; }
            const evidence = acceptedPreferenceEvidence(raw, digest, source);
            const note = cleanLine(raw.note, PREFERENCE_NOTE_MAX);
            const evidenceText = cleanLine(raw.evidence, 120);
            const idx = list.findIndex((r) => preferenceKey(r) === preferenceKey(itemIdentity));
            const existing = idx >= 0 ? list[idx] : null;
            if (!evidence.ok) { rejected.push({ category: cat, tag, reason: 'insufficient-evidence', count: evidence.turns.length }); continue; }
            if (existing?.pinned) { rejected.push({ category: cat, tag, reason: 'pinned' }); continue; }
            if (existing?.status === 'confirmed' && source !== 'manual') {
                // Confirmed preferences are user-owned; inference may only add evidence, not relabel.
                list[idx] = {
                    ...existing,
                    evidenceCount: Math.max(existing.evidenceCount, evidence.count),
                    evidence: evidenceText || existing.evidence,
                };
                accepted.push({ category: cat, id: existing.id, tag, op: 'evidence' });
                continue;
            }
            if (existing) {
                list[idx] = {
                    ...existing, note: note || existing.note, status: source === 'manual' ? 'confirmed' : 'inferred',
                    evidenceCount: Math.max(existing.evidenceCount, evidence.count),
                    evidence: evidenceText || existing.evidence, isNew: true,
                };
                accepted.push({ category: cat, id: existing.id, tag, op: 'update' });
                continue;
            }
            if (list.length >= limit && list.every((r) => r.pinned)) {
                rejected.push({ category: cat, tag, reason: 'cap-pinned' });
                continue;
            }
            let id = validId(raw.id) && !usedIds.has(raw.id) ? raw.id : '';
            if (!id) id = nextRuleId(cat, usedIds);
            else usedIds.add(id);
            list.push({
                id, tag, perspective, polarity, note,
                status: source === 'manual' ? 'confirmed' : 'inferred',
                evidenceCount: evidence.count, evidence: evidenceText,
                pinned: source === 'manual' ? raw.pinned === true : false,
                isNew: source !== 'manual',
            });
            accepted.push({ category: cat, id, tag, op: 'add' });
        }
        // Hard cap: pinned survive first; auto-inferred unpinned are evicted oldest-first.
        while (list.length > limit) {
            const idx = list.findIndex((r) => !r.pinned && r.status === 'inferred');
            if (idx < 0) break;
            list.splice(idx, 1);
        }
        while (list.length > limit) {
            const idx = list.findIndex((r) => !r.pinned);
            if (idx < 0) break;
            list.splice(idx, 1);
        }
        if (list.length > limit) list.length = limit;
    }
    return { taste: normalizeTaste(taste), accepted, rejected };
}

export function manualAddPreference(tasteRaw, category, rawItem) {
    if (!PREFERENCE_CATEGORIES.includes(category)) return { ok: false, reason: 'bad-category', taste: normalizeTaste(tasteRaw) };
    const raw = isPlainObject(rawItem) ? rawItem : { tag: rawItem };
    const tag = cleanLine(raw.tag, PREFERENCE_TAG_MAX);
    if (!tag) return { ok: false, reason: 'empty-tag', taste: normalizeTaste(tasteRaw) };
    const perspective = normalizePerspective(raw.perspective);
    const polarity = POLARITIES.includes(raw.polarity) ? raw.polarity : (category === 'exclusions' ? 'avoid' : 'prefer');
    const base = normalizeTaste(tasteRaw);
    const existing = base[category].find((r) => preferenceKey(r) === preferenceKey({ tag, perspective, polarity }));
    if (existing) return { ok: true, existing: true, taste: base, id: existing.id };
    if (base[category].length >= PREFERENCE_LIMITS[category] && base[category].every((r) => r.pinned)) return { ok: false, reason: 'cap-pinned', taste: base };
    const result = applyPreferenceUpdates(base, { [category]: [{ ...raw, tag, perspective, polarity }] }, { source: 'manual' });
    return { ok: result.accepted.length > 0, taste: result.taste, id: result.accepted[0]?.id };
}

export function editPreference(tasteRaw, category, id, patch = {}) {
    if (!PREFERENCE_CATEGORIES.includes(category)) return { ok: false, reason: 'bad-category', taste: normalizeTaste(tasteRaw) };
    const taste = normalizeTaste(tasteRaw);
    const idx = taste[category].findIndex((r) => r.id === id);
    if (idx < 0) return { ok: false, reason: 'missing', taste };
    const item = taste[category][idx];
    const nextTag = cleanLine(patch.tag, PREFERENCE_TAG_MAX);
    if (!nextTag) return { ok: false, reason: 'empty-tag', taste };
    const nextNote = patch.note === undefined ? item.note : cleanLine(patch.note, 120);
    const duplicate = taste[category].some((r, i) => i !== idx && r.tag === nextTag && r.perspective === item.perspective && r.polarity === item.polarity);
    if (duplicate) return { ok: false, reason: 'duplicate', taste };
    taste[category][idx] = { ...item, tag: nextTag, note: nextNote, isNew: false };
    return { ok: true, taste: normalizeTaste(taste) };
}

export function confirmPreference(tasteRaw, category, id) {
    const taste = normalizeTaste(tasteRaw);
    if (!PREFERENCE_CATEGORIES.includes(category)) return { ok: false, taste };
    const item = taste[category].find((r) => r.id === id);
    if (!item) return { ok: false, taste };
    item.status = 'confirmed';
    item.isNew = false;
    return { ok: true, taste: normalizeTaste(taste) };
}

export function deletePreference(tasteRaw, category, id) {
    const taste = normalizeTaste(tasteRaw);
    if (!PREFERENCE_CATEGORIES.includes(category)) return { ok: false, taste };
    const idx = taste[category].findIndex((r) => r.id === id);
    if (idx < 0) return { ok: false, taste };
    taste[category].splice(idx, 1);
    return { ok: true, taste: normalizeTaste(taste) };
}

export function togglePreferencePinned(tasteRaw, category, id, pinned = null) {
    const taste = normalizeTaste(tasteRaw);
    if (!PREFERENCE_CATEGORIES.includes(category)) return { ok: false, taste };
    const item = taste[category].find((r) => r.id === id);
    if (!item) return { ok: false, taste };
    item.pinned = pinned === null ? !item.pinned : pinned === true;
    if (item.pinned) item.isNew = false;
    return { ok: true, taste: normalizeTaste(taste), pinned: item.pinned };
}

export function dismissPreference(tasteRaw, category, id, dismissedRaw = []) {
    const taste = normalizeTaste(tasteRaw);
    if (!PREFERENCE_CATEGORIES.includes(category)) return { ok: false, taste, dismissedGuesses: normalizeDismissedGuesses(dismissedRaw) };
    const item = taste[category].find((r) => r.id === id);
    if (!item) return { ok: false, taste, dismissedGuesses: normalizeDismissedGuesses(dismissedRaw) };
    taste[category] = taste[category].filter((r) => r.id !== id);
    const dismissed = normalizeDismissedGuesses([...normalizeDismissedGuesses(dismissedRaw), preferenceDismissKey(category, item)]);
    return { ok: true, taste: normalizeTaste(taste), dismissedGuesses: dismissed };
}

export function promotePreferenceToGlobal({ cardTaste: cardRaw, globalTaste: globalRaw, category, id } = {}) {
    const card = normalizeTaste(cardRaw);
    const global = normalizeTaste(globalRaw);
    if (!PREFERENCE_CATEGORIES.includes(category)) return { ok: false, reason: 'bad-category', cardTaste: card, globalTaste: global };
    const idx = card[category].findIndex((r) => r.id === id);
    if (idx < 0) return { ok: false, reason: 'not-found', cardTaste: card, globalTaste: global };
    const item = card[category][idx];
    const existing = global[category].find((r) => preferenceKey(r) === preferenceKey(item));
    if (!existing && global[category].length >= PREFERENCE_LIMITS[category]) {
        return { ok: false, reason: 'global-full', cardTaste: card, globalTaste: global };
    }
    if (existing) {
        card[category].splice(idx, 1);
        return { ok: true, alreadyGlobal: true, cardTaste: normalizeTaste(card), globalTaste: normalizeTaste(global) };
    }
    const used = collectIds(global);
    let newId = validId(item.id) && !used.has(item.id) ? item.id : '';
    if (!newId) newId = nextRuleId(category, used);
    global[category].push({ ...item, id: newId, isNew: false });
    card[category].splice(idx, 1);
    return { ok: true, alreadyGlobal: false, cardTaste: normalizeTaste(card), globalTaste: normalizeTaste(global), promotedId: newId };
}

export function preferenceStyleRules(tasteRaw) {
    const t = normalizeTaste(tasteRaw);
    return t.style.filter((r) => r.polarity === 'prefer').map((r) => (r.note ? `${r.tag}：${r.note}` : r.tag));
}

export function preferenceExclusionTerms(tasteRaw) {
    const t = normalizeTaste(tasteRaw);
    const terms = [];
    for (const cat of ['tropes', 'kinks', 'exclusions']) {
        for (const r of t[cat]) if (r.polarity === 'avoid' || cat === 'exclusions') terms.push(r.tag);
    }
    return [...new Set(terms.filter(Boolean))];
}

/* ------------------------------------------------------------------ */
/* Feedback queue                                                      */
/* ------------------------------------------------------------------ */

function normalizeSceneTagLite(raw) {
    if (!isPlainObject(raw)) return null;
    const mode = cleanLine(raw.mode, 16);
    const loc = cleanLine(raw.loc, 32);
    const activity = cleanLine(raw.activity, 32);
    const register = cleanLine(raw.register, 16);
    if (!mode && !loc && !activity && !register) return null;
    return { mode: mode || 'daily', loc, activity, register };
}

/**
 * Explicit feedback entry. Unknown kinds (including "swipe") are rejected, so
 * ordinary swipes can never be silently harvested as taste data.
 */
export function normalizeFeedbackEntry(raw, { index = 0, usedIds = null } = {}) {
    if (!isPlainObject(raw)) return null;
    if (!ALLOWED_FEEDBACK_KINDS.has(raw.kind)) return null;
    const note = cleanLine(raw.note, FEEDBACK_NOTE_MAX);
    const before = cleanLine(raw.before, FEEDBACK_BEFORE_AFTER_MAX);
    const after = cleanLine(raw.after, FEEDBACK_BEFORE_AFTER_MAX);
    const textSlice = cleanLine(raw.textSlice, FEEDBACK_SLICE_MAX);
    const kind = raw.kind;
    const candidateRule = normalizeRuleText(raw.candidateRule);
    if (!['floor_up', 'floor_down'].includes(kind) && !note && !before && !after && !candidateRule) return null;
    let id = validId(raw.id) ? raw.id : '';
    if (usedIds) {
        if (!id || usedIds.has(id)) id = nextFeedbackId(usedIds, id);
        else usedIds.add(id);
    } else if (!id) {
        id = `tf${index + 1}`;
    }
    const floorNumber = Number(raw.floorId);
    return {
        id,
        kind,
        before,
        after,
        note,
        scope: raw.scope === 'global' ? 'global' : 'card',
        floorId: Number.isInteger(floorNumber) && floorNumber >= 0 ? floorNumber : null,
        cueType: cleanLine(raw.cueType, 24) || null,
        choiceTone: cleanLine(raw.choiceTone, 16) || null,
        choiceLabel: cleanLine(raw.choiceLabel, 14) || null,
        sceneTag: normalizeSceneTagLite(raw.sceneTag),
        textSlice,
        origin: raw.origin === 'inferred' ? 'inferred' : 'explicit',
        evidenceNote: cleanLine(raw.evidenceNote, 90),
        candidateCategory: TASTE_CATEGORIES.includes(raw.candidateCategory) ? raw.candidateCategory : null,
        candidateRule,
        createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : 0,
    };
}

function nextFeedbackId(used, preferred = '') {
    if (preferred && !used.has(preferred)) { used.add(preferred); return preferred; }
    let n = 1;
    while (used.has(`tf${n}`)) n++;
    const id = `tf${n}`;
    used.add(id);
    return id;
}

export function normalizeFeedbackQueue(raw) {
    if (!Array.isArray(raw)) return [];
    const used = new Set();
    const out = [];
    for (const item of raw) {
        const entry = normalizeFeedbackEntry(item, { usedIds: used });
        if (entry) out.push(entry);
    }
    return out.slice(-FEEDBACK_QUEUE_MAX);
}

export function appendFeedback(queueRaw, entryRaw, { max = FEEDBACK_QUEUE_MAX } = {}) {
    const queue = normalizeFeedbackQueue(queueRaw);
    const used = new Set(queue.map((e) => e.id));
    const entry = normalizeFeedbackEntry(entryRaw, { usedIds: used });
    if (!entry) return { queue, added: false, updated: false, entry: null };
    // One current floor verdict per floor; clicking the opposite updates it.
    if (entry.kind === 'floor_up' || entry.kind === 'floor_down') {
        const idx = queue.findIndex((e) => (e.kind === 'floor_up' || e.kind === 'floor_down') && e.floorId === entry.floorId);
        if (idx >= 0) {
            const old = queue[idx];
            const merged = {
                ...entry,
                id: old.id,
                createdAt: old.createdAt || entry.createdAt,
                scope: old.scope || 'card',
                note: entry.note || old.note,
                sceneTag: entry.sceneTag || old.sceneTag,
                textSlice: entry.textSlice || old.textSlice,
                cueType: entry.cueType || old.cueType,
                choiceTone: entry.choiceTone || old.choiceTone,
                choiceLabel: entry.choiceLabel || old.choiceLabel,
            };
            queue[idx] = merged;
            return { queue: queue.slice(-max), added: false, updated: true, entry: merged };
        }
    }
    queue.push(entry);
    const trimmed = queue.length > max ? queue.slice(-max) : queue;
    return { queue: trimmed, added: trimmed.some((e) => e.id === entry.id), updated: false, entry };
}

export function removeFeedbackByIds(queueRaw, ids = []) {
    const remove = new Set(ids);
    return normalizeFeedbackQueue(queueRaw).filter((e) => !remove.has(e.id));
}

/** Verdict must be "up" or "down"; anything else (e.g. "swipe") returns null. */
export function makeFloorFeedback({ verdict, note = '', floorId = null, cueType = null, choiceTone = null, choiceLabel = null, sceneTag = null, textSlice = '' } = {}) {
    if (verdict !== 'up' && verdict !== 'down') return null;
    return normalizeFeedbackEntry({
        kind: verdict === 'up' ? 'floor_up' : 'floor_down',
        note, floorId, cueType, choiceTone, choiceLabel, sceneTag, textSlice, scope: 'card',
    });
}

export function makeDirectFeedback({ kind, before = '', after = '', note = '', scope = 'card' } = {}) {
    if (!ALLOWED_FEEDBACK_KINDS.has(kind) || ['floor_up', 'floor_down'].includes(kind)) return null;
    return normalizeFeedbackEntry({ kind, before, after, note, scope });
}

export function isLongTermPreference(text) {
    const s = String(text ?? '').trim();
    if (!s) return false;
    return LONG_TERM_RE.test(s);
}

export function makeDirectorPreferenceFeedback(text) {
    const s = cleanLine(text, FEEDBACK_NOTE_MAX);
    if (!isLongTermPreference(s)) return null;
    return makeDirectFeedback({ kind: 'director_preference', note: s, scope: 'card' });
}

/** Inferred candidate rule from a profile review; becomes [推测] + [新] after distillation. */
export function makeInferredCandidateFeedback({ category, rule, evidenceNote = '', evidenceTurns = [] } = {}) {
    if (!TASTE_CATEGORIES.includes(category)) return null;
    const normalizedRule = normalizeRuleText(rule);
    if (!normalizedRule) return null;
    const turns = (Array.isArray(evidenceTurns) ? evidenceTurns : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0);
    return normalizeFeedbackEntry({
        kind: 'inferred_candidate',
        note: normalizedRule,
        candidateCategory: category,
        candidateRule: normalizedRule,
        origin: 'inferred',
        evidenceNote: cleanLine(evidenceNote || (turns.length ? `来自第 ${turns.join('、')} 轮` : ''), 90),
    });
}

export function feedbackForFloor(queueRaw, floorId) {
    const n = Number(floorId);
    return normalizeFeedbackQueue(queueRaw).find((e) => (e.kind === 'floor_up' || e.kind === 'floor_down') && e.floorId === n) || null;
}

/* ------------------------------------------------------------------ */
/* Memory-style behaviour digest and inferred play profile             */
/* ------------------------------------------------------------------ */

export function textSig(text) {
    const s = String(text ?? '');
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0').slice(0, BEHAVIOR_SIG_LEN);
}

const CONTINUE_ONLY_RE = /^(?:继续|继续写|继续吧|继续啊|推进|推进剧情|推进一下|然后呢|接下来呢|按人设来|你继续|你来|你来写|看着办|随便|g|continue|ok|好|嗯)[\s。.!！?？~～…]*$/i;

/** Pure continue/empty commands do not count as substantive player input. */
export function isSubstantivePlayerInput(input) {
    let s = String(input ?? '').trim();
    if (!s) return false;
    s = s.replace(/^[“”"「」『』]+|[“”"「」『』]+$/g, '').trim();
    if (!s) return false;
    if (CONTINUE_ONLY_RE.test(s)) return false;
    return /[A-Za-z0-9\u4e00-\u9fff]/.test(s);
}

/** Text the player typed after selecting a Galgame option (or edited onto it). */
export function extractUserDelta(choiceText, actualInput) {
    const actual = String(actualInput ?? '').trim();
    const choice = String(choiceText ?? '').trim();
    if (!actual) return '';
    if (choice && actual.startsWith(choice)) {
        return cleanLine(actual.slice(choice.length), BEHAVIOR_USER_DELTA_MAX);
    }
    return '';
}

/** Compressed core intent for a hand-typed turn (never a long diary). */
export function summarizeCustomInput(input) {
    let s = String(input ?? '').replace(/\s+/g, ' ').trim();
    s = s.replace(/^[“”"「」『』]+|[“””"「」『』]+$/g, '').trim();
    s = s.replace(/^(?:我|咱们|我们)(?=[\u4e00-\u9fff])/, '');
    return clipChars(s, BEHAVIOR_USER_DELTA_MAX);
}

export function mapChoiceTone(tone) {
    const t = String(tone ?? '').trim().toLowerCase();
    if (CHOICE_TONES.includes(t)) return t;
    if (['soft', 'gentle', 'retreat', 'calm', 'safe', 'cautious', 'withdraw'].includes(t)) return 'safe';
    if (['bold', 'aggressive', 'push', 'assertive', 'direct'].includes(t)) return 'bold';
    if (['tease', 'intimate', 'flirty', 'playful', 'bold_tease'].includes(t)) return 'tease';
    if (['probe', 'ask', 'press', 'question'].includes(t)) return 'probe';
    return 'safe';
}

/** Tiny local one-line outcome summary from the actual latest reply. */
export function summarizeOutcome({ assistantText = '', choiceLabel = '', roll = null } = {}) {
    const clean = String(assistantText ?? '').replace(/```[\s\S]*?```/g, ' ').replace(/[*_#>`~]/g, '').replace(/\s+/g, ' ').trim();
    const sentence = (clean.split(/(?<=[。！？!?])/).find((s) => s.trim()) || clean || '').trim();
    const rollLabels = { crit: '大成功', success: '成功', partial: '险胜', fail: '向前失败' };
    const prefix = roll?.outcome ? `${rollLabels[roll.outcome] || ''}：` : (choiceLabel ? `执行「${choiceLabel}」：` : '');
    let out = clipChars(`${prefix}${clipChars(sentence, BEHAVIOR_OUTCOME_MAX)}`, BEHAVIOR_OUTCOME_MAX);
    if (!out) out = choiceLabel ? `执行「${clipChars(choiceLabel, 16)}」` : '剧情继续推进';
    return out;
}

export function makeBehaviorRecord({ turn, choiceTone = 'custom', userDelta = '', outcome = '', sig = '' } = {}) {
    const t = Number(turn);
    if (!Number.isInteger(t) || t < 0) return null;
    const tone = CHOICE_TONES.includes(choiceTone) ? choiceTone : 'custom';
    const delta = cleanLine(userDelta, BEHAVIOR_USER_DELTA_MAX);
    const out = cleanLine(outcome, BEHAVIOR_OUTCOME_MAX);
    const signature = cleanLine(sig, BEHAVIOR_SIG_LEN);
    if (!delta && !out && tone === 'custom') return null;
    let record = { turn: t, choiceTone: tone, userDelta: delta, outcome: out, sig: signature };
    // Keep the content fields comfortably within the 80-character record budget.
    const total = () => [record.turn, record.choiceTone, record.userDelta, record.outcome, record.sig].reduce((n, v) => n + Array.from(String(v ?? '')).length, 0);
    while (total() > BEHAVIOR_RECORD_MAX && Array.from(record.outcome).length > 1) record.outcome = clipChars(record.outcome, Array.from(record.outcome).length - 1);
    while (total() > BEHAVIOR_RECORD_MAX && Array.from(record.userDelta).length > 0) record.userDelta = clipChars(record.userDelta, Array.from(record.userDelta).length - 1);
    if (total() > BEHAVIOR_RECORD_MAX) record.sig = '';
    return record;
}

function normalizeBehaviorRecord(raw) {
    if (!isPlainObject(raw)) return null;
    const t = Number(raw.turn);
    if (!Number.isInteger(t) || t < 0) return null;
    return {
        turn: t,
        choiceTone: CHOICE_TONES.includes(raw.choiceTone) ? raw.choiceTone : 'custom',
        userDelta: cleanLine(raw.userDelta, BEHAVIOR_USER_DELTA_MAX),
        outcome: cleanLine(raw.outcome, BEHAVIOR_OUTCOME_MAX),
        sig: cleanLine(raw.sig, BEHAVIOR_SIG_LEN),
    };
}

export function normalizeBehaviorDigest(raw) {
    if (!Array.isArray(raw)) return [];
    const byTurn = new Map();
    for (const item of raw) {
        const rec = normalizeBehaviorRecord(item);
        if (!rec) continue;
        byTurn.set(rec.turn, rec);
    }
    return [...byTurn.values()].sort((a, b) => a.turn - b.turn).slice(-BEHAVIOR_DIGEST_MAX);
}

export function appendBehaviorDigest(digestRaw, recordRaw, { max = BEHAVIOR_DIGEST_MAX } = {}) {
    const digest = normalizeBehaviorDigest(digestRaw);
    const record = normalizeBehaviorRecord(recordRaw);
    if (!record) return { digest, added: false };
    const idx = digest.findIndex((r) => r.turn === record.turn);
    if (idx >= 0) digest[idx] = record;
    else digest.push(record);
    return { digest: digest.sort((a, b) => a.turn - b.turn).slice(-max), added: true };
}

/** Swipe/regenerate/delete rollback: drop entries at or after the rolled-back floor. */
export function rollbackBehaviorDigest({ digest: digestRaw, turnsSinceProfile = 0, fromTurn } = {}) {
    const digest = normalizeBehaviorDigest(digestRaw);
    const from = Number(fromTurn);
    if (!Number.isInteger(from) || from < 0) return { digest, turnsSinceProfile: Math.max(0, Number(turnsSinceProfile) || 0), removed: 0 };
    const kept = digest.filter((r) => r.turn < from);
    const removed = digest.length - kept.length;
    return { digest: kept, turnsSinceProfile: Math.max(0, (Number(turnsSinceProfile) || 0) - removed), removed };
}

/** Reconcile cold behaviour records against the current chat after delete/load/swipe. */
export function reconcileBehaviorDigest({ digest: digestRaw, turnsSinceProfile = 0, messages = [] } = {}) {
    const digest = normalizeBehaviorDigest(digestRaw);
    const chat = Array.isArray(messages) ? messages : [];
    const kept = [];
    const used = new Set();
    const matches = (idx, sig) => {
        const msg = chat[idx];
        if (!msg || msg.is_user || msg.is_system) return false;
        return !sig || textSig(msg.mes) === sig;
    };
    for (const rec of digest) {
        let idx = Number.isInteger(rec.turn) ? rec.turn : -1;
        if (idx < 0 || !matches(idx, rec.sig) || used.has(idx)) {
            // Deletion shifts numeric floor IDs. Re-bind the observation to the
            // same assistant text instead of dropping valid later observations.
            idx = -1;
            let best = Infinity;
            for (let i = 0; i < chat.length; i++) {
                if (used.has(i) || !matches(i, rec.sig)) continue;
                const dist = Math.abs(i - (Number(rec.turn) || 0));
                if (dist < best) { best = dist; idx = i; }
            }
        }
        if (idx < 0) continue;
        used.add(idx);
        kept.push({ ...rec, turn: idx });
    }
    const removed = digest.length - kept.length;
    return {
        digest: kept.sort((a, b) => a.turn - b.turn),
        turnsSinceProfile: Math.max(0, (Number(turnsSinceProfile) || 0) - removed),
        removed,
    };
}

export function emptyPlayProfile() {
    return { agency: '', conflictPref: '', romancePref: '', rewardHook: '', evidenceCount: 0, source: 'inferred', evidence: {} };
}

export function normalizePlayProfile(raw) {
    const r = isPlainObject(raw) ? raw : {};
    const out = emptyPlayProfile();
    let remaining = PROFILE_TEXT_MAX;
    for (const field of PROFILE_FIELDS) {
        const text = cleanLine(r[field], Math.min(48, remaining));
        out[field] = text;
        remaining -= Array.from(text).length;
    }
    out.evidenceCount = Math.max(0, Math.min(999, Math.round(Number(r.evidenceCount) || 0)));
    out.source = r.source === 'manual' ? 'manual' : 'inferred';
    if (isPlainObject(r.evidence)) {
        for (const field of PROFILE_FIELDS) {
            if (typeof r.evidence[field] === 'string' && r.evidence[field].trim()) out.evidence[field] = cleanLine(r.evidence[field], 90);
        }
    }
    return out;
}

export function normalizeDismissedGuesses(raw) {
    const arr = Array.isArray(raw) ? raw : (typeof raw === 'string' && raw ? [raw] : []);
    const out = [];
    const seen = new Set();
    for (const item of arr) {
        let key = '';
        if (typeof item === 'string') key = cleanLine(item, 90);
        else if (isPlainObject(item) && typeof item.text === 'string') {
            const field = PROFILE_FIELDS.includes(item.field) ? item.field : '';
            key = field ? `${field}|${cleanLine(item.text, 90)}` : cleanLine(item.text, 90);
        }
        if (!key) continue;
        const norm = ruleKey(key);
        if (seen.has(norm)) continue;
        seen.add(norm);
        out.push(key);
        if (out.length >= DISMISSED_GUESSES_MAX) break;
    }
    return out;
}

function guessKey(field, text) {
    return `${field}|${cleanLine(text, 60)}`;
}

export function isDismissedGuess(dismissedRaw, field, text) {
    const dismissed = normalizeDismissedGuesses(dismissedRaw);
    const wantedText = ruleKey(text);
    const wantedKey = `${field}|${wantedText}`;
    for (const entry of dismissed) {
        const idx = entry.indexOf('|');
        if (idx >= 0) {
            const f = entry.slice(0, idx);
            const t = ruleKey(entry.slice(idx + 1));
            if (f === field && t === wantedText) return true;
        } else if (ruleKey(entry) === wantedText) return true;
    }
    return false;
}

export function updateProfileField(profileRaw, field, textRaw) {
    if (!PROFILE_FIELDS.includes(field)) return { ok: false, profile: normalizePlayProfile(profileRaw), reason: 'bad-field' };
    const profile = normalizePlayProfile(profileRaw);
    const text = cleanLine(textRaw, 48);
    profile[field] = text;
    if (!text) delete profile.evidence[field];
    profile.source = 'manual';
    return { ok: true, profile: normalizePlayProfile(profile) };
}

/** User clicked "划掉" on one inferred dimension. */
export function dismissProfileGuess(profileRaw, dismissedRaw, field) {
    const profile = normalizePlayProfile(profileRaw);
    if (!PROFILE_FIELDS.includes(field)) return { ok: false, profile, dismissedGuesses: normalizeDismissedGuesses(dismissedRaw) };
    const text = profile[field];
    let dismissedGuesses = normalizeDismissedGuesses(dismissedRaw);
    if (text) {
        const key = guessKey(field, text);
        if (!isDismissedGuess(dismissedGuesses, field, text)) dismissedGuesses = normalizeDismissedGuesses([...dismissedGuesses, key]);
        profile[field] = '';
        delete profile.evidence[field];
    }
    return { ok: true, profile: normalizePlayProfile(profile), dismissedGuesses };
}

export function promoteProfileToGlobal({ cardProfile, globalProfile } = {}) {
    const card = normalizePlayProfile(cardProfile);
    const global = normalizePlayProfile(globalProfile);
    let changed = false;
    for (const field of PROFILE_FIELDS) {
        if (card[field]) {
            global[field] = card[field];
            changed = true;
            if (card.evidence[field]) global.evidence[field] = card.evidence[field];
        }
    }
    if (!changed) return { ok: false, reason: 'empty-card-profile', globalProfile: global };
    global.evidenceCount = Math.max(global.evidenceCount, card.evidenceCount);
    global.source = 'inferred';
    return { ok: true, globalProfile: normalizePlayProfile(global) };
}

/**
 * Code-side evidence gate: a field is only updated when >=2 distinct digest
 * turns support it, and never when it is in dismissedGuesses.
 */
export function applyProfileUpdate({ profile, update, digest, dismissedGuesses = [] } = {}) {
    const base = normalizePlayProfile(profile);
    const d = normalizeBehaviorDigest(digest);
    const validTurns = new Set(d.map((r) => r.turn));
    const dismissed = normalizeDismissedGuesses(dismissedGuesses);
    const accepted = [];
    const rejected = [];
    const acceptedTurns = new Set();
    const rules = isPlainObject(update) ? update : {};
    for (const field of PROFILE_FIELDS) {
        const entry = rules[field];
        if (entry === undefined || entry === null) continue;
        const record = { field };
        if (isPlainObject(entry)) {
            record.reason = '';
            record.text = cleanLine(entry.text ?? entry.value, 48);
            record.turns = (Array.isArray(entry.evidenceTurns) ? entry.evidenceTurns : Array.isArray(entry.evidence) ? entry.evidence : [])
                .map(Number).filter((n) => Number.isInteger(n) && n >= 0);
            record.evidenceNote = cleanLine(entry.evidenceNote ?? rules.evidenceNote, 90);
        } else if (typeof entry === 'string') {
            record.text = cleanLine(entry, 48);
            record.turns = [];
            record.evidenceNote = cleanLine(rules.evidenceNote, 90);
        } else {
            rejected.push({ field, reason: 'bad-shape' });
            continue;
        }
        if (!record.text) { rejected.push({ field, reason: 'empty' }); continue; }
        if (isDismissedGuess(dismissed, field, record.text)) { rejected.push({ field, reason: 'dismissed' }); continue; }
        const valid = [...new Set(record.turns)].filter((t) => validTurns.has(t));
        if (valid.length < PROFILE_EVIDENCE_MIN) {
            rejected.push({ field, reason: 'insufficient-evidence', count: valid.length });
            continue;
        }
        base[field] = record.text;
        if (record.evidenceNote) base.evidence[field] = record.evidenceNote;
        base.source = 'inferred';
        accepted.push({ field, text: record.text, evidenceTurns: valid, evidenceNote: record.evidenceNote });
        for (const t of valid) acceptedTurns.add(t);
    }
    if (accepted.length) {
        base.evidenceCount = acceptedTurns.size;
        return { profile: normalizePlayProfile(base), accepted, rejected, evidenceCount: base.evidenceCount };
    }
    return { profile: normalizePlayProfile(base), accepted, rejected, evidenceCount: base.evidenceCount };
}

export function applyProfileReview({ cardProfile, behaviorDigest, dismissedGuesses, review, feedbackQueue, cardTaste = null } = {}) {
    const profileResult = applyProfileUpdate({
        profile: cardProfile, update: isPlainObject(review?.profileUpdate) ? review.profileUpdate : {}, digest: behaviorDigest, dismissedGuesses,
    });
    let queue = normalizeFeedbackQueue(feedbackQueue);
    const candidates = [];
    for (const raw of (Array.isArray(review?.tasteCandidates) ? review.tasteCandidates : []).slice(0, 2)) {
        if (!isPlainObject(raw)) continue;
        const entry = makeInferredCandidateFeedback(raw);
        if (!entry) continue;
        const res = appendFeedback(queue, entry);
        if (res.entry) {
            queue = res.queue;
            candidates.push(res.entry);
        }
    }
    let taste = normalizeTaste(cardTaste);
    let acceptedPreferences = [];
    let rejectedPreferences = [];
    if (isPlainObject(review?.preferenceUpdates)) {
        const pref = applyPreferenceUpdates(taste, review.preferenceUpdates, {
            digest: behaviorDigest, dismissedGuesses, source: 'inferred',
        });
        taste = pref.taste;
        acceptedPreferences = pref.accepted;
        rejectedPreferences = pref.rejected;
    }
    return {
        profile: profileResult.profile, accepted: profileResult.accepted, rejected: profileResult.rejected,
        feedbackQueue: queue, candidates, taste, acceptedPreferences, rejectedPreferences,
    };
}

/**
 * Atomic review commit helper: a failed/timed-out/absent review returns ok:false
 * and preserves the digest, counter and queue. Only a completed review consumes
 * the evidence window.
 */
export function commitProfileReview({ cardProfile, behaviorDigest, turnsSinceProfile = 0, dismissedGuesses, review, feedbackQueue, cardTaste = null } = {}) {
    if (!isPlainObject(review)) {
        return {
            ok: false,
            cardProfile: normalizePlayProfile(cardProfile),
            behaviorDigest: normalizeBehaviorDigest(behaviorDigest),
            turnsSinceProfile: Math.max(0, Number(turnsSinceProfile) || 0),
            feedbackQueue: normalizeFeedbackQueue(feedbackQueue),
            taste: normalizeTaste(cardTaste),
            accepted: [], rejected: [], candidates: [], acceptedPreferences: [], rejectedPreferences: [],
        };
    }
    const applied = applyProfileReview({ cardProfile, behaviorDigest, dismissedGuesses, review, feedbackQueue, cardTaste });
    return {
        ok: true, cardProfile: applied.profile, behaviorDigest: [], turnsSinceProfile: 0,
        feedbackQueue: applied.feedbackQueue, taste: applied.taste,
        accepted: applied.accepted, rejected: applied.rejected, candidates: applied.candidates,
        acceptedPreferences: applied.acceptedPreferences, rejectedPreferences: applied.rejectedPreferences,
    };
}

/* ------------------------------------------------------------------ */
/* Custom fit: taste × original card                                   */
/* ------------------------------------------------------------------ */

export function emptyCustomFit() {
    return { tropeBlend: '', coreTwist: '', pacingStyle: '', castAngle: '', surpriseSlot: '', locked: false };
}

export function normalizeCustomFit(raw) {
    const r = isPlainObject(raw) ? raw : {};
    const out = emptyCustomFit();
    out.locked = r.locked === true;
    const otherFields = ['tropeBlend', 'pacingStyle', 'castAngle'];
    const blend = cleanLine(r.tropeBlend ?? r.coreTwist, 60);
    const hasOther = !!blend || otherFields.some((f) => cleanLine(r[f], 1)) || cleanLine(r.coreTwist, 1);
    // Reserve the surprise slot first so it can never be squeezed out by the
    // other three fields; it is mandatory whenever a customFit exists.
    let surprise = cleanLine(r.surpriseSlot, 60);
    if (hasOther && !surprise) surprise = DEFAULT_SURPRISE_SLOT;
    let remaining = CUSTOM_FIT_MAX - Array.from(surprise).length;
    const blendText = cleanLine(blend, Math.min(60, Math.max(0, remaining)));
    out.tropeBlend = blendText;
    out.coreTwist = blendText; // legacy alias used by older hosts/snapshots
    remaining -= Array.from(blendText).length;
    for (const field of ['pacingStyle', 'castAngle']) {
        const text = cleanLine(r[field], Math.min(60, Math.max(0, remaining)));
        out[field] = text;
        remaining -= Array.from(text).length;
    }
    out.surpriseSlot = surprise;
    return out;
}

/** Auto updates never touch a locked customFit; surpriseSlot is always preserved. */
export function mergeCustomFit(currentRaw, updateRaw) {
    const current = normalizeCustomFit(currentRaw);
    const update = isPlainObject(updateRaw) ? updateRaw : {};
    if (current.locked) return { ok: false, reason: 'locked', customFit: current };
    const next = { ...current };
    let changed = false;
    const blend = update.tropeBlend ?? update.coreTwist;
    if (typeof blend === 'string') {
        const text = cleanLine(blend, 60);
        if (text) { next.tropeBlend = text; next.coreTwist = text; changed = true; }
    }
    for (const field of ['pacingStyle', 'castAngle', 'surpriseSlot']) {
        if (typeof update[field] === 'string') {
            const text = cleanLine(update[field], 60);
            if (text) { next[field] = text; changed = true; }
        }
    }
    if (!next.surpriseSlot) {
        next.surpriseSlot = DEFAULT_SURPRISE_SLOT;
        changed = true;
    }
    if (!changed && (current.coreTwist || current.pacingStyle || current.castAngle)) {
        return { ok: false, reason: 'empty-update', customFit: current };
    }
    next.locked = false; // never allow an automatic update to self-lock
    return { ok: true, customFit: normalizeCustomFit(next) };
}

/** Local, deterministic fallback using only the current card + abstract profiles. */
export function buildLocalCustomFit({ authorIntent = {}, cardProfile = null, globalProfile = null, cardTaste = null, globalTaste = null } = {}) {
    const cardP = normalizePlayProfile(cardProfile);
    const globalP = normalizePlayProfile(globalProfile);
    const pick = (field) => cardP[field] || globalP[field] || '';
    const premise = cleanLine(authorIntent?.premise, 36) || '原卡的核心矛盾';
    const tone = cleanLine(authorIntent?.tone, 16);
    const conflict = pick('conflictPref');
    const agency = pick('agency');
    const romance = pick('romancePref');
    const coreTwist = clipChars(`围绕「${premise}」把${conflict || '核心矛盾'}落到本卡的势力、规则与道具上`, 48);
    const pacingStyle = clipChars(agency ? `节奏贴合：${agency}` : (tone ? `保持${tone}基调，压缩无信息过渡，放大交锋与二人戏` : '压缩无信息过渡，放大交锋与二人戏'), 44);
    const castAngle = clipChars(romance ? `人设不变，放大${romance}` : '不违背原卡人设地放大核心角色的反差与偏心细节', 40);
    return normalizeCustomFit({ coreTwist, pacingStyle, castAngle, surpriseSlot: DEFAULT_SURPRISE_SLOT, locked: false });
}

/* ------------------------------------------------------------------ */
/* Deck tilt                                                           */
/* ------------------------------------------------------------------ */

export function normalizeDeckTilt(raw) {
    const r = isPlainObject(raw) ? raw : {};
    const cats = [...new Set((Array.isArray(r.cats) ? r.cats : []).filter((c) => DECK_TILT_CATS.includes(c)))];
    return {
        cats: cats.slice(0, 3),
        tags: cleanStringArrayLite(r.tags, 6, 16),
        note: cleanLine(r.note, 90),
    };
}

function cleanStringArrayLite(value, maxItems, maxLen) {
    const arr = Array.isArray(value) ? value : (typeof value === 'string' && value ? [value] : []);
    const out = [];
    const seen = new Set();
    for (const item of arr) {
        const s = cleanLine(item, maxLen);
        if (!s || seen.has(s)) continue;
        seen.add(s);
        out.push(s);
        if (out.length >= maxItems) break;
    }
    return out;
}

/* ------------------------------------------------------------------ */
/* Profile review prompt material                                      */
/* ------------------------------------------------------------------ */

export const PROFILE_REVIEW_INSTRUCTIONS = `你同时是 AutoDirector 的「语义走势复盘师」和「口味 × 原卡」定制策划。你只输出后台画像与定制建议；这些内容永远不会直接进入正文或可见选项。
硬规则：
1. 证据门槛：画像的每个维度至少要被 behaviorDigest 中 ${PROFILE_EVIDENCE_MIN} 个不同实质轮次支持；证据不足就不要写该字段。单轮行为严禁贴标签。每个字段必须给 evidenceTurns（digest 的 turn 编号数组）与 evidenceNote（简短依据）。
2. 画像只写可迁移的互动/节奏偏好（行动风格、冲突口味、恋爱口味、爽点回报），禁止写上一张卡的人名、地名、专有桥段名词。globalProfile/globalTaste 是抽象的跨卡上下文。
2b. preferenceUpdates 必须覆盖四栏（tropes/kinks/style/exclusions），只写客观精炼的虚构题材词条。每个词条必须有 tag/perspective/polarity/evidenceTurns/evidence/note。perspective 只能是 protagonist_active / protagonist_passive / mutual / neutral；polarity 只能是 prefer / avoid。主动截胡/给别人戴绿帽（主角主动方 prefer）与主角被绿/苦主视角（主角承受方 avoid）是两条不同词条，严禁合并；否定/拒绝语境不能学成 prefer。透视/极性锁定是硬要求。
3. dismissedGuesses 是玩家划掉过的错误推测：绝不要再次提出相同字段/相同结论；pref:<类别>:<tag|perspective|polarity> 同样不得重提。
4. 优先级：原卡底盘 / authorIntent > 红线与 exclusions/dislikes > 已确认 confirmed 偏好 / 显式 wish / 已锁定的 customFit > 自动推测 inferred 偏好。绝不因玩家偏好强改原卡题材底色；把偏好本土化翻译成当前卡允许的互动方式（纯爱卡里的征服感落成温柔主导，而不是硬塞出轨）。
5. customFit 必须落到当前卡的势力/规则/道具/人物反差上，并保留 surpriseSlot（约 20%~30% 意外留白）。locked=true 的 customFit 不可改写。
6. tasteCandidates 只给 0~2 条高置信候选规则，rule <= ${TASTE_RULE_MAX} 字，origin 固定 inferred，并附 evidenceTurns/evidenceNote；它们只会进入后台 feedbackQueue，由蒸馏决定是否入库。
7. preferenceUpdates 是 v8 四栏学习的主体；每个自动推测词条需要 >=2 个与之同向、来自 behaviorDigest 的 evidenceTurns，evidenceCount 给有效轮次数，evidence 写极短依据；evidence 不足就不写。可输出空数组，但四栏键要保留。
8. 只输出严格 JSON，不要解释，不要 Markdown。`;

export const PROFILE_REVIEW_SCHEMA_TEXT = `{"profileUpdate":{"agency":{"text":"","evidenceTurns":[1,2],"evidenceNote":""},"conflictPref":null,"romancePref":null,"rewardHook":null},"preferenceUpdates":{"tropes":[{"tag":"","perspective":"protagonist_active","polarity":"prefer","note":"","evidenceTurns":[1,2],"evidence":"","evidenceCount":2}],"kinks":[],"style":[],"exclusions":[]},"tasteCandidates":[{"category":"likes|dislikes|stylePref","rule":"","origin":"inferred","evidenceTurns":[1,2],"evidenceNote":""}],"customFitUpdate":{"tropeBlend":"","pacingStyle":"","castAngle":"","surpriseSlot":""},"deckTilt":{"cats":["main|bond|world|daily|solo"],"tags":[""],"note":""},"l2":[{"id":"n1","text":""}]}`;

export function profileReviewContextBlock({ behaviorDigest, cardProfile, globalProfile, dismissedGuesses, authorIntent = null, storyBible = null, customFit = null, cardTaste = null, globalTaste = null } = {}) {
    const digest = normalizeBehaviorDigest(behaviorDigest);
    const card = normalizePlayProfile(cardProfile);
    const global = normalizePlayProfile(globalProfile);
    const dismissed = normalizeDismissedGuesses(dismissedGuesses);
    const lines = [];
    lines.push(`【behaviorDigest（近 ${digest.length} 轮实质行为；纯“继续”/空输入不在其中；禁止直接写进正文或选项）】\n${digest.length ? digest.map((d) => JSON.stringify(d)).join('\n') : '（暂无）'}`);
    lines.push(`【cardProfile（当前卡推测画像）】\n${JSON.stringify(card)}`);
    lines.push(`【globalProfile（跨卡抽象画像，禁止照搬专名/桥段原文）】\n${JSON.stringify(global)}`);
    lines.push(`【dismissedGuesses（已划掉的错误推测，不得再次写入）】\n${JSON.stringify(dismissed)}`);
    const tastes = tastePromptBlock({ cardTaste: cardTaste || {}, globalTaste: globalTaste || {} });
    if (tastes) lines.push(`【当前偏好本（含带 perspective/polarity 的四栏学习；禁止自动覆盖已确认或钉死项）】\n${tastes}`);
    if (authorIntent) lines.push(`【原卡 authorIntent（最高优先级底盘）】\n${JSON.stringify(authorIntent)}`);
    if (storyBible) lines.push(`【storyBible 摘要（优先于玩家偏好；只做翻译，不改题材底色）】\n${JSON.stringify(storyBible).slice(0, 1600)}`);
    if (customFit) lines.push(`【当前 arc.customFit】\n${JSON.stringify(customFit)}`);
    return lines.join('\n\n');
}

export function buildProfileReviewMessages({ behaviorDigest, cardProfile, globalProfile, dismissedGuesses, authorIntent = null, storyBible = null, customFit = null, manual = false, includeL2 = false, cardTaste = null, globalTaste = null } = {}) {
    const context = profileReviewContextBlock({ behaviorDigest, cardProfile, globalProfile, dismissedGuesses, authorIntent, storyBible, customFit, cardTaste, globalTaste });
    const systemPrompt = `${PROFILE_REVIEW_INSTRUCTIONS}\n输出 schema：${PROFILE_REVIEW_SCHEMA_TEXT}\n${includeL2 ? '本次是手动“立即分析并调优”，可在 l2 中输出 2~3 个当前幕未锁定节点；否则 l2 可省略或为空数组。' : '只需输出 profileUpdate / tasteCandidates / customFitUpdate（可选）/ deckTilt（可选）；除非 prompt 要求，不输出 l2。'}`;
    const prompt = `${context}\n\n【任务】${manual ? '玩家手动要求立即分析喜好并调优后续剧情。' : '在阅读间隙做一次低频走势复盘，只在有足够证据时更新画像。'}只输出 JSON。`;
    return { systemPrompt, prompt };
}

/* ------------------------------------------------------------------ */
/* Prompt helpers                                                      */
/* ------------------------------------------------------------------ */

export function isPositiveStyleRule(rule) {
    const s = normalizeRuleText(rule);
    if (!s) return false;
    if (NEGATIVE_STYLE_RE.test(s)) return false;
    return true;
}

/** Up to max positive stylePref rules, card before global, pinned first. */
/** Compile the four v8 preference columns into ONE code-level policy used by
 * template weighting, event selection, intimate variation and actor guards. */
export function compileTastePolicy(cardRaw = {}, globalRaw = {}) {
    const card = normalizeTaste(cardRaw);
    const global = normalizeTaste(globalRaw);
    const items = [];
    for (const layer of [global, card]) {
        for (const cat of PREFERENCE_CATEGORIES) {
            for (const item of layer[cat] || []) items.push({ ...item, category: cat });
        }
    }
    const prefer = items.filter((i) => i.polarity === 'prefer');
    const avoid = items.filter((i) => i.polarity === 'avoid');
    const tags = (list, cat) => list.filter((i) => !cat || i.category === cat).map((i) => i.tag);
    const hasAny = (text, words) => words.some((w) => text.includes(w));
    const activeSteal = prefer.some((i) => i.perspective === 'protagonist_active' && hasAny(i.tag, ['截胡', '抢人', '夺走', '绿帽', '第三者', '插足', 'NTR', 'ntr', '背叛']));
    const victimAvoid = avoid.some((i) => i.perspective === 'protagonist_passive' && hasAny(i.tag, ['绿', '苦主', '被绿', 'NTR', 'ntr', '受害者', '背叛', '戴绿']));
    const exclusionTags = tags(items, 'exclusions').concat(tags(avoid));
    const preferPureLove = hasAny(tags(prefer).join('|'), ['纯爱', '1v1', '一对一', '双洁', '专一', '独宠', '独占']);
    const oneOnOne = preferPureLove || hasAny(exclusionTags.join('|'), ['多角', '后宫', '群像恋爱', 'NTR', 'ntr']);
    const pureLoveMode = preferPureLove;
    const openHarem = hasAny(tags(prefer).join('|'), ['开放关系', '多线共处', '多线关系', '后宫', '姐妹共处', '共享', '全收', 'open_harem', 'harem']);
    const allowElderEscalate = hasAny(tags(prefer).join('|'), ['年上', '长辈越界', '上位者', '以下犯上', '权力差', '上司越界', '禁忌长辈', 'elder_escalate']);
    const romanceBoundaryNote = pureLoveMode
        ? '纯爱边界：仅主线CP推进感情；其他角色可充分参与冲突、结盟、助攻、乌龙、旧账与利益博弈，严禁第三方暧昧、情敌撬墙角、移情、背德或拖沓三角误会。'
        : '';
    const thirdPartyForbidden = victimAvoid || hasAny(exclusionTags.join('|'), ['绿帽', '被绿', 'NTR', 'ntr', '第三者', '出轨', '背叛']);
    const activePerspective = prefer.some((i) => i.perspective === 'protagonist_active')
        ? 'protagonist_active'
        : (prefer.some((i) => i.perspective === 'protagonist_passive') ? 'protagonist_passive'
            : (prefer.some((i) => i.perspective === 'mutual') ? 'mutual' : 'neutral'));
    return {
        card, global, items,
        tropeTags: tags(prefer, 'tropes'),
        kinkTags: tags(prefer, 'kinks'),
        styleTags: tags(prefer, 'style'),
        exclusionTags: [...new Set(exclusionTags)],
        preferTropes: prefer.filter((i) => i.category === 'tropes'),
        preferKinks: prefer.filter((i) => i.category === 'kinks'),
        avoidTropes: avoid.filter((i) => i.category === 'tropes'),
        avoidKinks: avoid.filter((i) => i.category === 'kinks'),
        activePerspective,
        allowActiveSteal: activeSteal,
        victimPerspectiveExcluded: victimAvoid,
        forbiddenThirdParty: thirdPartyForbidden,
        oneOnOne,
        pureLoveMode,
        openHarem,
        allowElderEscalate,
        romanceBoundary: pureLoveMode ? 'pure_love' : '',
        romanceBoundaryNote,
        // explicit flags consumed by template/event/intimate code
        preferSlowBurn: hasAny(tags(prefer).join('|'), ['慢热', '拉扯', '克制', '暧昧', '试探', '日常']),
        preferDirect: hasAny(tags(prefer).join('|'), ['直球', '快速', '强攻', '主动', '强势']),
        preferIntimacy: tags(prefer, 'kinks').length > 0 || hasAny(tags(prefer).join('|'), ['亲密', '情欲', '肉体', '性']),
    };
}

export function positiveStyleRules(cardTaste, globalTaste, max = 2) {
    const card = normalizeTaste(cardTaste);
    const global = normalizeTaste(globalTaste);
    const seen = new Set();
    const out = [];
    for (const layer of [card, global]) {
        const items = [...layer.stylePref].sort((a, b) => Number(b.pinned) - Number(a.pinned));
        for (const item of items) {
            if (!isPositiveStyleRule(item.rule)) continue;
            const key = ruleKey(item.rule);
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(item.rule);
            if (out.length >= max) return out;
        }
    }
    // v8 learner: positive narrative-style preferences are also safe anchors.
    for (const layer of [card, global]) {
        const items = [...layer.style].filter((r) => r.polarity === 'prefer').sort((a, b) => Number(b.pinned) - Number(a.pinned));
        for (const item of items) {
            const rule = isPositiveStyleRule(item.tag) ? (item.note ? `${item.tag}：${item.note}` : item.tag) : '';
            if (!rule) continue;
            const key = ruleKey(rule);
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(rule);
            if (out.length >= max) return out;
        }
    }
    return out;
}

/** JSON-friendly director context block (likes/dislikes are never for the actor). */
export function tastePromptBlock({ cardTaste, globalTaste } = {}, { includeGlobal = true } = {}) {
    const card = normalizeTaste(cardTaste);
    const global = normalizeTaste(globalTaste);
    const lines = [];
    const describe = (layer) => TASTE_CATEGORIES
        .filter((cat) => layer[cat].length)
        .map((cat) => `  ${TASTE_CATEGORY_LABELS[cat]}：${layer[cat].map((r) => `${r.rule}${r.origin === 'inferred' ? '[推测]' : ''}${r.pinned ? '（已钉死）' : ''}`).join('；')}`)
        .join('\n');
    const describePrefs = (layer) => PREFERENCE_CATEGORIES
        .filter((cat) => layer[cat].length)
        .map((cat) => `  ${PREFERENCE_LABELS[cat]}：${layer[cat].map((r) => `${r.tag}（${PERSPECTIVE_LABELS[r.perspective] || r.perspective}${r.polarity === 'avoid' ? '·排除' : ''}${r.status === 'inferred' ? '·推测' : ''}${r.pinned ? '·已钉死' : ''}）`).join('；')}`)
        .join('\n');
    const cardText = [describe(card), describePrefs(card)].filter(Boolean).join('\n');
    if (cardText) lines.push(`【个人口味本 · 当前卡】\n${cardText}`);
    if (includeGlobal) {
        const globalText = [describe(global), describePrefs(global)].filter(Boolean).join('\n');
        if (globalText) lines.push(`【个人口味本 · 全局】\n${globalText}`);
    }
    if (!lines.length) return '';
    return `${lines.join('\n')}\n（口味本仅用于后台挑选模具、事件牌与选项；现为当前版本。exclusions/dislikes 与 redlines 同级，绝不可把其原文写进 cue、choices 或 offscreen。style/stylePref 只可影响文风，不得替代用户决策。推测词条与视角必须保持：protagonist_active/prefer（例如主动截胡/给别人戴绿帽）与 protagonist_passive/avoid（例如主角被绿）不是同一件事，严禁合并或改写。）`;
}

export function buildTasteDistillMessages({ cardTaste, globalTaste, feedbackQueue } = {}) {
    const card = normalizeTaste(cardTaste);
    const global = normalizeTaste(globalTaste);
    const queue = normalizeFeedbackQueue(feedbackQueue);
    const systemPrompt = `你是 AutoDirector 的口味蒸馏师。你的工作是把高信噪比的显式反馈与用户手改，压缩成少量、可编辑、可执行的短规则，而不是写日记。
只输出一个严格 JSON 对象，不要 Markdown、不要解释。
规则：
1. 每条 rule <= ${TASTE_RULE_MAX} 个中文字符，单句、具体、可执行；不要复述反馈全文，不要记录一次性的剧情事实、角色秘密或剧情梗概。
2. 只沉淀跨回合仍成立的偏好：例如节奏、雷点、文风、反复出现的拉扯/选项/场景倾向。一次性的“把第二幕写狠一点”不是口味规则。
3. dislikes 只供后台编剧避雷，不得建议写进正文或可见选项。
4. 已有的 pinned:true 规则绝不可覆盖或删除；发生冲突时跳过它们。新增规则不要设置 pinned。
5. 相同或近似的规则合并去重；新反馈与旧规则冲突时，用新规则覆盖旧的未钉死规则（action=update）。
6. 删除旧规则只在它被新反馈明确否定时使用（action=remove + id）；默认优先 update/add。
7. 不要修改 globalTaste；下面的 globalTaste 只用于避免重复，所有补丁都会写进 cardTaste。
8. feedbackQueue 里 origin:"inferred" 的条目是 profile 复盘的高置信候选（不是玩家明说）：由此产生的新规则必须带 "origin":"inferred"；来自显式手改/点赞/私聊的规则为 "origin":"explicit"。两者在 UI 会分别显示 [推测] 与普通规则。evidenceNote 只用于你判断，不要写进 rule。
输出 schema：
{"likes":[{"id":"可选旧id","rule":"...","action":"add|update|remove","origin":"explicit|inferred"}],"dislikes":[...],"stylePref":[...]}
其中 action=add 可省略 id，action=update/remove 必须给出现有 id。不要输出其他字段。`;
    const prompt = [
        `【当前卡口味本 cardTaste】\n${JSON.stringify(card)}`,
        `【全局口味本 globalTaste（只读，补丁不要修改它）】\n${JSON.stringify(global)}`,
        `【待沉淀反馈 feedbackQueue（共 ${queue.length} 条）】\n${queue.map((e, i) => `${i + 1}. ${JSON.stringify(e)}`).join('\n')}`,
        `请输出修订补丁。只输出 JSON。`,
    ].join('\n\n');
    return { systemPrompt, prompt };
}

/* ------------------------------------------------------------------ */
/* Import / export                                                     */
/* ------------------------------------------------------------------ */

export function exportTasteBundle({ cardTaste, globalTaste, cardProfile, globalProfile, dismissedGuesses } = {}) {
    return JSON.stringify({
        format: TASTE_BUNDLE_FORMAT,
        version: TASTE_BUNDLE_VERSION,
        globalTaste: normalizeTaste(globalTaste),
        cardTaste: normalizeTaste(cardTaste),
        globalProfile: normalizePlayProfile(globalProfile),
        cardProfile: normalizePlayProfile(cardProfile),
        dismissedGuesses: normalizeDismissedGuesses(dismissedGuesses),
    }, null, 2);
}

function validateImportedProfile(raw, label) {
    if (raw === undefined || raw === null) return { ok: true, errors: [], profile: emptyPlayProfile() };
    if (!isPlainObject(raw)) return { ok: false, errors: [`${label} 必须是对象`], profile: null };
    const errors = [];
    let total = 0;
    for (const field of PROFILE_FIELDS) {
        if (raw[field] === undefined) continue;
        if (typeof raw[field] !== 'string') { errors.push(`${label}.${field} 必须是字符串`); continue; }
        if (Array.from(raw[field]).length > 48) errors.push(`${label}.${field} 过长`);
        total += Array.from(raw[field]).length;
    }
    if (total > PROFILE_TEXT_MAX) errors.push(`${label} 四项画像合计超过 ${PROFILE_TEXT_MAX} 字`);
    if (raw.evidenceCount !== undefined && (!Number.isInteger(Number(raw.evidenceCount)) || Number(raw.evidenceCount) < 0)) errors.push(`${label}.evidenceCount 不合法`);
    if (raw.source !== undefined && !['inferred', 'manual'].includes(raw.source)) errors.push(`${label}.source 不合法`);
    if (raw.evidence !== undefined && !isPlainObject(raw.evidence)) errors.push(`${label}.evidence 必须是对象`);
    if (errors.length) return { ok: false, errors, profile: null };
    return { ok: true, errors: [], profile: normalizePlayProfile(raw) };
}

function validateImportedLayer(raw, categoryLabel) {
    const errors = [];
    if (!isPlainObject(raw)) return { ok: false, errors: [`${categoryLabel} 必须是对象`], layer: null };
    for (const cat of TASTE_CATEGORIES) {
        if (!Array.isArray(raw[cat])) {
            errors.push(`${categoryLabel}.${cat} 必须是数组`);
            continue;
        }
        if (raw[cat].length > TASTE_LIMITS[cat]) errors.push(`${categoryLabel}.${cat} 超过上限 ${TASTE_LIMITS[cat]}`);
        const seen = new Set();
        raw[cat].forEach((item, i) => {
            if (!isPlainObject(item)) { errors.push(`${categoryLabel}.${cat}[${i}] 必须是对象`); return; }
            if (typeof item.rule !== 'string') { errors.push(`${categoryLabel}.${cat}[${i}].rule 必须是字符串`); return; }
            const rule = item.rule.trim();
            if (!rule) errors.push(`${categoryLabel}.${cat}[${i}].rule 不能为空`);
            else if (Array.from(rule).length > TASTE_RULE_MAX) errors.push(`${categoryLabel}.${cat}[${i}].rule 超过 ${TASTE_RULE_MAX} 字`);
            if (item.pinned !== undefined && typeof item.pinned !== 'boolean') errors.push(`${categoryLabel}.${cat}[${i}].pinned 必须是 boolean`);
            if (item.isNew !== undefined && typeof item.isNew !== 'boolean') errors.push(`${categoryLabel}.${cat}[${i}].isNew 必须是 boolean`);
            if (item.id !== undefined && !validId(item.id)) errors.push(`${categoryLabel}.${cat}[${i}].id 不合法`);
            if (item.origin !== undefined && !['explicit', 'inferred'].includes(item.origin)) errors.push(`${categoryLabel}.${cat}[${i}].origin 不合法`);
            const key = ruleKey(rule);
            if (key && seen.has(key)) errors.push(`${categoryLabel}.${cat}[${i}] 规则重复`);
            if (key) seen.add(key);
        });
    }
    for (const cat of PREFERENCE_CATEGORIES) {
        if (raw[cat] === undefined) continue; // older backups are still accepted
        if (!Array.isArray(raw[cat])) { errors.push(`${categoryLabel}.${cat} 必须是数组`); continue; }
        if (raw[cat].length > PREFERENCE_LIMITS[cat]) errors.push(`${categoryLabel}.${cat} 超过上限 ${PREFERENCE_LIMITS[cat]}`);
        const seen = new Set();
        raw[cat].forEach((item, i) => {
            if (!isPlainObject(item)) { errors.push(`${categoryLabel}.${cat}[${i}] 必须是对象`); return; }
            if (typeof item.tag !== 'string' || !item.tag.trim()) { errors.push(`${categoryLabel}.${cat}[${i}].tag 不能为空`); return; }
            if (Array.from(item.tag.trim()).length > PREFERENCE_TAG_MAX) errors.push(`${categoryLabel}.${cat}[${i}].tag 超过 ${PREFERENCE_TAG_MAX} 字`);
            if (item.note !== undefined && (typeof item.note !== 'string' || Array.from(item.note).length > PREFERENCE_NOTE_MAX)) errors.push(`${categoryLabel}.${cat}[${i}].note 不合法`);
            if (item.perspective !== undefined && !PERSPECTIVES.includes(item.perspective) && item.perspective !== 'protagonist_victim') errors.push(`${categoryLabel}.${cat}[${i}].perspective 不合法`);
            if (item.polarity !== undefined && !POLARITIES.includes(item.polarity)) errors.push(`${categoryLabel}.${cat}[${i}].polarity 不合法`);
            if (item.status !== undefined && !PREFERENCE_STATUSES.includes(item.status)) errors.push(`${categoryLabel}.${cat}[${i}].status 不合法`);
            if (item.pinned !== undefined && typeof item.pinned !== 'boolean') errors.push(`${categoryLabel}.${cat}[${i}].pinned 必须是 boolean`);
            if (item.isNew !== undefined && typeof item.isNew !== 'boolean') errors.push(`${categoryLabel}.${cat}[${i}].isNew 必须是 boolean`);
            if (item.id !== undefined && !validId(item.id)) errors.push(`${categoryLabel}.${cat}[${i}].id 不合法`);
            const key = preferenceKey(item);
            if (seen.has(key)) errors.push(`${categoryLabel}.${cat}[${i}] 词条重复`);
            seen.add(key);
        });
    }
    if (errors.length) return { ok: false, errors, layer: null };
    return { ok: true, errors: [], layer: normalizeTaste(raw) };
}

/** Strict import: malformed JSON/shape/limits are rejected without touching state. */
export function importTasteBundle(raw) {
    let parsed = raw;
    if (typeof raw === 'string') {
        try { parsed = JSON.parse(raw); } catch { return { ok: false, errors: ['JSON 解析失败'] }; }
    }
    if (!isPlainObject(parsed)) return { ok: false, errors: ['顶层必须是对象'] };
    const errors = [];
    if (parsed.format !== TASTE_BUNDLE_FORMAT) errors.push(`format 必须为 ${TASTE_BUNDLE_FORMAT}`);
    if (parsed.version !== TASTE_BUNDLE_VERSION) errors.push(`version 必须为 ${TASTE_BUNDLE_VERSION}`);
    const globalCheck = validateImportedLayer(parsed.globalTaste, 'globalTaste');
    const cardCheck = validateImportedLayer(parsed.cardTaste, 'cardTaste');
    const globalProfileCheck = validateImportedProfile(parsed.globalProfile, 'globalProfile');
    const cardProfileCheck = validateImportedProfile(parsed.cardProfile, 'cardProfile');
    errors.push(...globalCheck.errors, ...cardCheck.errors, ...globalProfileCheck.errors, ...cardProfileCheck.errors);
    let dismissedGuesses = [];
    if (parsed.dismissedGuesses !== undefined) {
        if (!Array.isArray(parsed.dismissedGuesses) || parsed.dismissedGuesses.some((x) => typeof x !== 'string')) {
            errors.push('dismissedGuesses 必须是字符串数组');
        } else {
            dismissedGuesses = normalizeDismissedGuesses(parsed.dismissedGuesses);
        }
    }
    if (errors.length) return { ok: false, errors };
    return {
        ok: true, errors: [],
        globalTaste: globalCheck.layer, cardTaste: cardCheck.layer,
        globalProfile: globalProfileCheck.profile, cardProfile: cardProfileCheck.profile,
        dismissedGuesses,
    };
}
