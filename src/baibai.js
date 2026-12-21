/**
 * ST-BaiBai-Book (柏宝书) public API v1 bridge — read-only, pure formatting.
 * Only DTOs returned by globalThis.STBaiBaiBook are consumed; internals are
 * never read or mutated.
 */

export function baiBaiComplete(context, { requireHistory = true } = {}) {
    if (!context || context.apiVersion !== 1) return false;
    const snapshot = context.snapshot || {};
    const snapCoverage = snapshot.coverage || context.coverage || null;
    if (!requireHistory) return !snapCoverage || snapCoverage.complete !== false;
    const history = context.history;
    if (!history) return false;
    const histCoverage = history.coverage || null;
    const missing = new Set([
        ...(snapCoverage?.missingAiFloors || []),
        ...(histCoverage?.missingAiFloors || []),
    ]);
    if (missing.size) {
        const filled = new Set((context.missingFloors || []).map((f) => Number(f.floor)));
        for (const floor of missing) if (!filled.has(Number(floor))) return false;
    }
    return typeof history.text === 'string' && history.text.trim().length > 0;
}

export function formatBaiBaiContext(context, { includeHistory = true, maxChars = 12000 } = {}) {
    if (!context || context.apiVersion !== 1) return '';
    const snap = context.snapshot || {};
    const coverage = snap.coverage || {};
    const lines = [];
    lines.push(`【柏宝书 BaiBaiBook · 只读公共 API v1；可用时优先复用其历史/状态，避免重复读取聊天】`);
    lines.push(`revision=${snap.revision ?? context.revision ?? '?'}；plugin=${context.pluginVersion || '?'}；coverage.complete=${coverage.complete !== false}；missingAiFloors=${JSON.stringify(coverage.missingAiFloors || [])}`);
    lines.push(`【当前状态快照（世界状态/主角/变量/物品/计划/场景/NPC 好感/生活档案）】`);
    try {
        lines.push(JSON.stringify({
            state: snap.state, protagonist: snap.protagonist, npcs: snap.npcs, plans: snap.plans,
            scenes: snap.scenes, items: snap.items, lifeDetails: snap.lifeDetails, vars: snap.vars,
            coverage, point: snap.point,
        }));
    } catch { /* ignore */ }
    if (includeHistory && context.history) {
        lines.push(`【柏宝书压缩历史（截至 before=${context.history.before ?? '?'}；不是额外抓取的原始聊天）】`);
        lines.push(String(context.history.text || context.history.relativeText || '').trim());
    }
    if (includeHistory && Array.isArray(context.missingFloors) && context.missingFloors.length) {
        lines.push('【柏宝书覆盖缺口补齐（同一公共 API 的 getFloor 正文；仅补齐 missingAiFloors）】');
        for (const f of context.missingFloors) lines.push(`[楼 ${f.floor} · ${f.role}] ${f.body}`);
    }
    let text = lines.filter(Boolean).join('\n');
    const max = Math.max(800, Number(maxChars) || 12000);
    if (Array.from(text).length > max) text = `${Array.from(text).slice(0, max - 40).join('')}\n…（柏宝书上下文已截断）`;
    return text;
}
