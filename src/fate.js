/**
 * AutoDirector fate dice — pure JS, deterministic RNG friendly.
 *
 * A character line has at most one "pending" downstream pivot. When a line
 * enters a pivot node, two compact dice choose (span, direction, collision
 * kind). The result lives on the pivot node as `fateRoll`; the selected target
 * node gets `isPivot: true` and, for cross-line results, placeholder lineIds
 * and a crossLink. No LLM call is made here.
 */
import { normalizeRoadmap, cleanString, VIBE_MODES } from './schema.js';

export const FATE_MODE_LABELS = Object.freeze({
    left: '左邻泳道',
    main: '并入主线',
    solo: '独线深化',
    right: '右邻泳道',
    chaos: '全图盲抽',
    solo_self: '自身旧账',
    solo_contrast: '性格反差',
});
export const FATE_KIND_LABELS = Object.freeze({
    conflict: '正面冲突',
    merge: '被迫合流',
    expose: '撞破底牌',
    ripple: '余波反噬',
});
export const VIBE_LABELS = Object.freeze({
    warm_daily: '温和日常',
    banter_tension: '试探拉扯',
    pressure_clash: '压迫碰撞',
    bold_escalate: '大胆升级',
});
const CROSS_MODES = new Set(['left', 'main', 'right', 'chaos']);

export function isCrossFateMode(mode) {
    return CROSS_MODES.has(mode);
}

export function fateModeLabel(mode) {
    return FATE_MODE_LABELS[mode] || '独线深化';
}

export function fateKindLabel(kind) {
    return FATE_KIND_LABELS[kind] || '未知碰撞';
}

export function vibeLabel(vibe) {
    return VIBE_LABELS[vibe] || '未定';
}

function clampRng(v) {
    return Math.min(0.999999, Math.max(0, Number(v) || 0));
}

function weightedPick(rng, entries) {
    const total = entries.reduce((sum, [, w]) => sum + w, 0);
    let roll = clampRng(rng()) * total;
    for (const [value, weight] of entries) {
        roll -= weight;
        if (roll < 0) return value;
    }
    return entries[entries.length - 1][0];
}

export function fateCharLines(roadmap) {
    const rm = roadmap && typeof roadmap === 'object' ? roadmap : {};
    return (Array.isArray(rm.lines) ? rm.lines : []).filter((l) => l?.type === 'char');
}

export function fateLineIdForSource(roadmap, node) {
    if (!node) return '';
    const charLines = fateCharLines(roadmap);
    const ids = new Set(charLines.map((l) => l.id));
    return (node.lineIds || []).find((id) => ids.has(id)) || '';
}

export function fateLineNodes(roadmap, lineId) {
    if (!lineId) return [];
    return (roadmap?.nodes || []).filter((n) => (n.lineIds || []).includes(lineId))
        .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
}

export function fateLineLabel(roadmap, lineId) {
    if (lineId === 'main') return '主线';
    return (roadmap?.lines || []).find((l) => l.id === lineId)?.label || cleanString(lineId || '', 24, '') || '未知线';
}

/**
 * Count `span` stations forward on the source character line; locked stations
 * are skipped until an unlocked forecast station is found. Returns null when
 * the horizon is too short (caller shows "待延伸").
 */
export function findFateTargetNode(roadmap, source, span) {
    if (!source) return null;
    const lineId = fateLineIdForSource(roadmap, source);
    if (!lineId) return null;
    const downstream = fateLineNodes(roadmap, lineId).filter((n) => n.order > source.order);
    let index = Math.max(0, (Number(span) || 1) - 1);
    while (index < downstream.length) {
        const node = downstream[index];
        if (node.status === 'forecast' && !node.locked) return node;
        index++;
    }
    return null;
}

export function fatePendingForLine(roadmap, lineId) {
    const nodes = fateLineNodes(roadmap, lineId);
    for (const source of nodes) {
        if (!source.fateRoll) continue;
        if (source.fateSuspended === true) return { pending: true, suspended: true, sourceId: source.id };
        const target = findFateTargetNode(roadmap, source, source.fateRoll.span);
        if (!target) return { pending: true, extension: true, sourceId: source.id };
        if (target.status === 'forecast') return { pending: true, extension: false, sourceId: source.id, targetNodeId: target.id };
    }
    return { pending: false, extension: false };
}

export function rollFateSpan(rng, storyTone = 'auto') {
    const weights = {
        daily: [[1, 1], [2, 1], [3, 2], [4, 2]],
        twist: [[1, 1], [2, 2], [3, 2], [4, 1]],
        chaos: [[1, 2], [2, 2], [3, 1], [4, 1]],
        auto: [[1, 1], [2, 1], [3, 1], [4, 1]],
    }[storyTone] || [[1, 1], [2, 1], [3, 1], [4, 1]];
    return weightedPick(rng, weights);
}

export function rollFateD6(rng, weights = null) {
    const w = { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1, ...(weights || {}) };
    return weightedPick(rng, [1, 2, 3, 4, 5, 6].map((n) => [n, Math.max(0, Number(w[n]) || 0)]));
}

export function rollFateKind(rng) {
    return weightedPick(rng, [['conflict', 1], ['merge', 1], ['expose', 1], ['ripple', 1]]);
}

function recentVibesFromCtx(ctx = {}) {
    const listed = ctx.recentVibes || ctx.recent || ctx.vibes || ctx.history;
    if (Array.isArray(listed)) return listed.filter(Boolean).slice(-2);
    if (ctx.roadmap && ctx.lineId) {
        return fateLineNodes(ctx.roadmap, ctx.lineId)
            .filter((n) => n.fateRoll?.vibe)
            .sort((a, b) => a.order - b.order).slice(-2).map((n) => n.fateRoll.vibe);
    }
    return [];
}

/**
 * Universal 1d6 encounter vibe. High faces (5-6) two times in a row boost the
 * next 1-2 faces so the table never becomes a permanent pressure loop.
 * `bold_escalate` never grants intimate permission on its own: intimacy is
 * gated by explicit policy flags, true crack state, and role whitelist.
 */
export function rollEncounterVibe(relRole = 'peer_ally', tastePolicy = {}, ctx = {}, rng = Math.random) {
    const policy = tastePolicy && typeof tastePolicy === 'object' ? tastePolicy : {};
    const recent = recentVibesFromCtx(ctx || {});
    const highStreak = recent.length >= 2 && recent.every((v) => v === 'pressure_clash' || v === 'bold_escalate');
    const weights = highStreak
        ? { 1: 2, 2: 2, 3: 1, 4: 1, 5: 1, 6: 1 }
        : { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1 };
    const d6 = weightedPick(rng, [1, 2, 3, 4, 5, 6].map((n) => [n, weights[n]]));
    let vibe = d6 <= 2 ? 'warm_daily' : d6 <= 4 ? 'banter_tension' : d6 === 5 ? 'pressure_clash' : 'bold_escalate';
    if (vibe === 'bold_escalate') {
        const pureLove = !!policy.pureLoveMode;
        const elder = relRole === 'elder_authority';
        const elderAllowed = !!policy.allowElderEscalate;
        const openHarem = !!policy.openHarem;
        const allowSteal = !!(policy.allowActiveSteal && policy.victimPerspectiveExcluded);
        const explicitIntimate = !pureLove && (!elder || elderAllowed) && (openHarem || allowSteal || !!policy.preferIntimacy);
        const crack = Number(ctx?.crack ?? ctx?.actorCrack ?? ctx?.targetCrack ?? 0) || 0;
        if (explicitIntimate && crack < 1) vibe = 'banter_tension';
    }
    return vibe;
}

function lastCrossOrderForLine(roadmap, currentNodeId, currentLineId, otherLineId) {
    let last = 0;
    const currentIds = new Set(fateLineNodes(roadmap, currentLineId).map((n) => n.id));
    const otherIds = new Set(fateLineNodes(roadmap, otherLineId).map((n) => n.id));
    for (const n of roadmap?.nodes || []) {
        if (currentIds.has(n.id) && n.fateRoll?.targetLineId === otherLineId) last = Math.max(last, Number(n.order) || 0);
    }
    for (const link of roadmap?.crossLinks || []) {
        if ((currentIds.has(link.fromId) && otherIds.has(link.toId)) || (currentIds.has(link.toId) && otherIds.has(link.fromId))) {
            const a = roadmap.nodes.find((n) => n.id === link.fromId);
            const b = roadmap.nodes.find((n) => n.id === link.toId);
            last = Math.max(last, Number(a?.order) || 0, Number(b?.order) || 0);
        }
    }
    return last;
}

function leastRecentOtherLine(roadmap, lineId, presentSet = null) {
    const others = fateCharLines(roadmap).filter((l) => l.id !== lineId && l.lifecycle !== 'exited'
        && (!presentSet || !String(l.id).startsWith('char:') || presentSet.has(String(l.id).slice(5))));
    if (!others.length) return '';
    let best = others[0];
    let bestOrder = lastCrossOrderForLine(roadmap, null, lineId, best.id);
    for (const line of others.slice(1)) {
        const order = lastCrossOrderForLine(roadmap, null, lineId, line.id);
        if (order < bestOrder) {
            best = line;
            bestOrder = order;
        }
    }
    return best.id;
}

function d6WeightsForHistory(roadmap, lineId, sourceOrder) {
    const history = fateLineNodes(roadmap, lineId).filter((n) => n.fateRoll && n.order < sourceOrder)
        .sort((a, b) => a.order - b.order);
    const lastTwo = history.slice(-2);
    if (lastTwo.length < 2) return null;
    const modes = lastTwo.map((n) => n.fateRoll.mode);
    if (modes.every((m) => isCrossFateMode(m))) return { 3: 2, 4: 2 }; // 2 consecutive crossovers -> boost solo
    if (modes.every((m) => !isCrossFateMode(m))) return { 1: 2, 2: 2, 5: 2, 6: 2 }; // 2 consecutive solos -> boost cross
    return null;
}

function resolveDirection(roadmap, source, d6, trueSolo, presentSet = null) {
    const lineId = fateLineIdForSource(roadmap, source);
    const charLines = fateCharLines(roadmap);
    const index = charLines.findIndex((l) => l.id === lineId);
    const reachable = (targetLineId) => !presentSet || !String(targetLineId || '').startsWith('char:') || presentSet.has(String(targetLineId).slice(5));
    if (trueSolo) {
        if (d6 === 1 || d6 === 2) return { mode: 'main', targetLineId: 'main' };
        if (d6 === 5) return { mode: 'solo_self', targetLineId: '' };
        if (d6 === 6) return { mode: 'solo_contrast', targetLineId: '' };
        return { mode: 'solo', targetLineId: '' };
    }
    if (d6 === 1) {
        const left = index > 0 ? charLines[index - 1].id : 'main';
        return reachable(left) ? { mode: 'left', targetLineId: left } : { mode: 'main', targetLineId: 'main' };
    }
    if (d6 === 2) return { mode: 'main', targetLineId: 'main' };
    if (d6 === 5) {
        if (charLines.length > 1) {
            const right = charLines[(index + 1) % charLines.length].id;
            if (reachable(right)) return { mode: 'right', targetLineId: right };
        }
        return { mode: 'main', targetLineId: 'main' };
    }
    if (d6 === 6) {
        const targetLineId = leastRecentOtherLine(roadmap, lineId, presentSet);
        return targetLineId ? { mode: 'chaos', targetLineId } : { mode: 'main', targetLineId: 'main' };
    }
    return { mode: 'solo', targetLineId: '' };
}

function ensureFateCrossLink(rm, source, pureLove) {
    const fr = source.fateRoll;
    if (!fr || !isCrossFateMode(fr.mode) || !fr.targetLineId) return rm;
    const target = findFateTargetNode(rm, source, fr.span);
    if (!target) return rm;
    const sourceLine = fateLineIdForSource(rm, source);
    if (!fr.targetLineId || fr.targetLineId === sourceLine) return rm;
    const nodes = rm.nodes.map((n) => {
        if (n.id !== target.id) return n;
        const lineIds = [...new Set([...(n.lineIds || []), fr.targetLineId])];
        return { ...n, isPivot: true, origin: 'fate_dice', lineIds };
    });
    let next = normalizeRoadmap({ ...rm, nodes });
    const linkId = `fd_${source.id}`;
    if (next.crossLinks.some((l) => l.id === linkId || l.id.startsWith(`${linkId}_`))) return next;
    const targetLineNodes = fateLineNodes(next, fr.targetLineId).filter((n) => n.id !== target.id);
    if (!targetLineNodes.length) return next;
    const peer = [...targetLineNodes].sort((a, b) => {
        const da = Math.abs((Number(a.order) || 0) - (Number(target.order) || 0));
        const db = Math.abs((Number(b.order) || 0) - (Number(target.order) || 0));
        return da - db || (Number(a.order) || 0) - (Number(b.order) || 0);
    })[0];
    const fromId = peer.order < target.order ? peer.id : target.id;
    const toId = peer.order < target.order ? target.id : peer.id;
    const label = `命运骰 · 跨度${fr.span} · ${fateKindLabel(fr.kind)} × ${fateLineLabel(next, fr.targetLineId)}`;
    const link = {
        id: linkId, fromId, toId, kind: fr.kind || 'ripple', label,
        boundary: pureLove ? 'pure_love' : '',
    };
    next = normalizeRoadmap({ ...next, crossLinks: [...next.crossLinks, link] });
    return next;
}

function applyFateTargets(rm, pureLove) {
    let next = rm;
    for (const source of rm.nodes.filter((n) => n.fateRoll && !n.fateSuspended)) {
        next = ensureFateCrossLink(next, next.nodes.find((n) => n.id === source.id) || source, pureLove);
    }
    return next;
}

function rollForNode(rmInput, nodeId, opts = {}) {
    let rm = normalizeRoadmap(rmInput);
    const source = rm.nodes.find((n) => n.id === nodeId);
    if (!source) return { ok: false, roadmap: rm, reason: 'missing-node' };
    const lineId = fateLineIdForSource(rm, source);
    if (!lineId) return { ok: false, roadmap: rm, reason: 'missing-char-line' };
    const storyTone = ['daily', 'twist', 'chaos', 'auto'].includes(opts.storyTone) ? opts.storyTone : 'auto';
    const trueSolo = !!opts.trueSolo;
    const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
    const charName = lineId.startsWith('char:') ? lineId.slice(5) : '';
    const castEntry = charName && opts.cast && typeof opts.cast === 'object' ? opts.cast[charName] : null;
    const relRole = castEntry?.relRole || opts.relRole || 'peer_ally';
    const policy = opts.policy && typeof opts.policy === 'object' ? opts.policy : {};
    const recentVibes = fateLineNodes(rm, lineId).filter((n) => n.fateRoll?.vibe && n.order < source.order)
        .sort((a, b) => a.order - b.order).slice(-2).map((n) => n.fateRoll.vibe);
    const weights = d6WeightsForHistory(rm, lineId, source.order);
    const span = rollFateSpan(rng, storyTone);
    const d6 = rollFateD6(rng, weights);
    const presentSet = Array.isArray(opts.presentChars) ? new Set(opts.presentChars.map((x) => String(x))) : null;
    const direction = resolveDirection(rm, source, d6, trueSolo, presentSet);
    const kind = direction.targetLineId && isCrossFateMode(direction.mode) ? rollFateKind(rng) : '';
    const vibe = rollEncounterVibe(relRole, policy, { crack: Number(castEntry?.crack) || 0, recentVibes }, rng);
    const fateRoll = { span, d6, mode: direction.mode, targetLineId: direction.targetLineId || '', kind, vibe };
    const nodes = rm.nodes.map((n) => (n.id === source.id ? { ...n, fateSuspended: undefined, isPivot: true, fateRoll } : n));
    let next = normalizeRoadmap({ ...rm, nodes });
    const target = findFateTargetNode(next, next.nodes.find((n) => n.id === source.id), span);
    if (target) {
        const targetNodes = next.nodes.map((n) => (n.id === target.id ? {
            ...n, isPivot: true,
            ...(direction.targetLineId && isCrossFateMode(direction.mode) ? { origin: 'fate_dice' } : {}),
        } : n));
        next = normalizeRoadmap({ ...next, nodes: targetNodes });
        next = ensureFateCrossLink(next, next.nodes.find((n) => n.id === source.id), !!opts.pureLove);
    }
    return { ok: true, roadmap: next, roll: fateRoll, targetNodeId: target?.id || null, lineId };
}

export function rollFateForNode(roadmap, nodeId, opts = {}) {
    return rollForNode(roadmap, nodeId, opts);
}

function startPivotForLine(rm, lineId) {
    const nodes = fateLineNodes(rm, lineId);
    return [...nodes].reverse().find((n) => n.status === 'current')
        || [...nodes].reverse().find((n) => n.status === 'past')
        || nodes.find((n) => n.status === 'forecast')
        || null;
}

/**
 * Reconcile and advance fate dice. `initial` pre-rolls one starting pivot per
 * expanded character line. Otherwise only a current/past pivot with no pending
 * downstream target rolls. Never rolls more than one pending target per line.
 */
export function advanceFateDice(roadmap, opts = {}) {
    let rm = normalizeRoadmap(roadmap);
    const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
    const pureLove = !!opts.pureLove;
    const trueSolo = !!opts.trueSolo;
    const rolled = [];
    let changed = false;
    const beforeReconcile = JSON.stringify(rm);
    rm = applyFateTargets(rm, pureLove);
    if (JSON.stringify(rm) !== beforeReconcile) changed = true;
    for (const line of fateCharLines(rm)) {
        const pending = fatePendingForLine(rm, line.id);
        if (pending.pending) continue;
        let pivot = [...fateLineNodes(rm, line.id)]
            .filter((n) => n.isPivot && (n.status === 'current' || n.status === 'past') && !n.fateRoll)
            .sort((a, b) => b.order - a.order)[0] || null;
        if (!pivot && opts.initial && !fateLineNodes(rm, line.id).some((n) => n.fateRoll)) {
            pivot = startPivotForLine(rm, line.id);
        }
        if (!pivot) continue;
        if (!pivot.isPivot) {
            rm = normalizeRoadmap({ ...rm, nodes: rm.nodes.map((n) => (n.id === pivot.id ? { ...n, isPivot: true } : n)) });
        }
        const res = rollForNode(rm, pivot.id, { ...opts, rng, pureLove, trueSolo });
        if (res.ok) {
            rm = res.roadmap;
            changed = true;
            rolled.push({ nodeId: pivot.id, lineId: line.id, roll: res.roll, targetNodeId: res.targetNodeId });
        }
    }
    return { roadmap: rm, changed, rolled };
}

function markDownstreamStale(rm, sourceId, reason, extraIds = []) {
    const nodes = rm.nodes;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const forward = new Map(nodes.map((n) => [n.id, new Set()]));
    for (const n of nodes) for (const fromId of n.fromNodeIds || []) {
        if (forward.has(fromId) && byId.has(n.id)) forward.get(fromId).add(n.id);
    }
    for (const link of rm.crossLinks || []) {
        if (forward.has(link.fromId) && byId.has(link.toId)) forward.get(link.fromId).add(link.toId);
    }
    const queue = [sourceId];
    const seen = new Set([sourceId]);
    while (queue.length) {
        const id = queue.shift();
        for (const next of forward.get(id) || []) {
            if (seen.has(next)) continue;
            seen.add(next);
            queue.push(next);
        }
    }
    for (const id of extraIds) if (id) seen.add(id);
    const nextNodes = nodes.map((n) => {
        if (!seen.has(n.id) || n.id === sourceId) return n;
        if (n.status !== 'forecast' || n.locked) return n;
        return { ...n, stale: true, rippleReason: reason };
    });
    return normalizeRoadmap({ ...rm, nodes: nextNodes });
}

export function rerollFateForNode(roadmap, nodeId, opts = {}) {
    let rm = normalizeRoadmap(roadmap);
    const source = rm.nodes.find((n) => n.id === nodeId);
    if (!source || !source.fateRoll) return { ok: false, roadmap: rm, reason: 'no-fate-roll' };
    const oldTarget = findFateTargetNode(rm, source, source.fateRoll.span);
    const oldCross = rm.crossLinks.filter((l) => l.id === `fd_${nodeId}` || l.id.startsWith(`fd_${nodeId}_`));
    // Remove this source's old fate crossLinks before placing the new result.
    rm = normalizeRoadmap({ ...rm, crossLinks: rm.crossLinks.filter((l) => !(l.id === `fd_${nodeId}` || l.id.startsWith(`fd_${nodeId}_`))) });
    const res = rollForNode(rm, nodeId, opts);
    if (!res.ok) return res;
    let next = markDownstreamStale(res.roadmap, nodeId, '命运骰已重骰', oldTarget && oldTarget.id !== res.targetNodeId ? [oldTarget.id] : []);
    return { ok: true, roadmap: next, roll: res.roll, targetNodeId: res.targetNodeId, previousTargetNodeId: oldTarget?.id || null, replacedLinks: oldCross.length };
}

export function rerollVibeForNode(roadmap, nodeId, opts = {}) {
    let rm = normalizeRoadmap(roadmap);
    const source = rm.nodes.find((n) => n.id === nodeId);
    if (!source || !source.fateRoll) return { ok: false, roadmap: rm, reason: 'no-fate-roll' };
    const lineId = fateLineIdForSource(rm, source);
    if (!lineId) return { ok: false, roadmap: rm, reason: 'missing-char-line' };
    const charName = lineId.startsWith('char:') ? lineId.slice(5) : '';
    const castEntry = charName && opts.cast && typeof opts.cast === 'object' ? opts.cast[charName] : null;
    const relRole = castEntry?.relRole || opts.relRole || 'peer_ally';
    const policy = opts.policy && typeof opts.policy === 'object' ? opts.policy : {};
    const recentVibes = fateLineNodes(rm, lineId).filter((n) => n.fateRoll?.vibe && n.order < source.order)
        .sort((a, b) => a.order - b.order).slice(-2).map((n) => n.fateRoll.vibe);
    const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
    const vibe = rollEncounterVibe(relRole, policy, { crack: Number(castEntry?.crack) || 0, recentVibes }, rng);
    const next = normalizeRoadmap({
        ...rm,
        nodes: rm.nodes.map((n) => (n.id === nodeId ? { ...n, fateRoll: { ...n.fateRoll, vibe } } : n)),
    });
    const staled = markDownstreamStale(next, nodeId, '走向骰已重骰');
    return { ok: true, roadmap: staled, roll: { ...next.nodes.find((n) => n.id === nodeId).fateRoll, vibe } };
}

export function fateRollSummary(roll, { targetLineLabel = '' } = {}) {
    if (!roll) return '';
    const direction = roll.mode === 'main' || roll.mode === 'solo_self' || roll.mode === 'solo_contrast' || roll.mode === 'solo'
        ? fateModeLabel(roll.mode)
        : `${fateModeLabel(roll.mode)}${targetLineLabel ? ` × ${targetLineLabel}` : ''}`;
    return `命运骰 · 跨度${roll.span} · ${direction}${roll.kind ? ` · ${fateKindLabel(roll.kind)}` : ''}`;
}
