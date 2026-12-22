/**
 * ST-BaiBai-Book (柏宝书) public API v1 bridge — read-only, pure formatting.
 * Only DTOs returned by globalThis.STBaiBaiBook are consumed; internals are
 * never read or mutated.
 */

function baiBaiClean(value, max = 80) {
    const s = String(value ?? '').replace(/\s+/g, ' ').trim();
    return Array.from(s).slice(0, max).join('');
}

function baiBaiRoleFromNpc(npc) {
    const relation = String(npc?.relation || '');
    const title = String(npc?.title || '');
    const text = `${relation} ${title} ${npc?.personality || ''} ${npc?.desc || ''}`;
    if (/的?(母亲|父亲|妈妈|爸爸|父母|长辈)/.test(relation) || /母亲|父亲|长辈|家主|家族领袖/.test(title)) return 'elder_authority';
    if (/的?(大姐|二姐|三姐|四姐|五姐|六姐|姐姐|妹妹|哥哥|弟弟)/.test(relation)) return 'peer_ally';
    if (/丈夫|妻子|男友|女友|未婚夫|未婚妻|伴侣|恋人|姐夫|妹夫/.test(text)) return 'partner_existing';
    if (/追求|学长|学弟|情敌|对手|前男友|前女友/.test(text)) return 'rival_outsider';
    return 'peer_ally';
}

function baiBaiAffinity(value, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    const clamped = Math.max(-2, Math.min(2, Math.round(n)));
    return [10, 25, 40, 55, 70][clamped + 2];
}

function baiBaiGuard(value, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    const clamped = Math.max(-2, Math.min(2, Math.round(n)));
    return [90, 75, 60, 45, 30][clamped + 2];
}

/**
 * Convert BaiBaiBook snapshot.npcs into minimal AutoDirector cast seeds.
 * Only public DTO fields are read. Player/user names are excluded so the
 * protagonist never becomes a char:* lane by mistake.
 */
export function baiBaiCastSeeds(context, { exclude = [] } = {}) {
    const snapshot = context?.snapshot || {};
    const raw = Array.isArray(snapshot.npcs)
        ? snapshot.npcs
        : (snapshot.npcs && typeof snapshot.npcs === 'object' ? Object.values(snapshot.npcs) : []);
    if (!raw.length) return [];
    const excluded = new Set((Array.isArray(exclude) ? exclude : [])
        .map((n) => baiBaiClean(n, 24)).filter(Boolean));
    const skip = /^(<user>|\{\{user\}\}|玩家|用户|user)$/i;
    const out = [];
    const seen = new Set();
    for (const item of raw) {
        const npc = typeof item === 'string' ? { name: item } : item;
        if (!npc || typeof npc !== 'object') continue;
        const name = baiBaiClean(npc.name, 24);
        if (!name || skip.test(name) || excluded.has(name) || seen.has(name)) continue;
        seen.add(name);
        const relRole = baiBaiRoleFromNpc(npc);
        const title = baiBaiClean(npc.title, 24);
        const desc = baiBaiClean(npc.desc || npc.description, 80);
        const personality = baiBaiClean(npc.personality, 80);
        const relation = baiBaiClean(npc.relation, 80);
        const aspect = baiBaiClean(npc.title || npc.relation, 24);
        out.push({
            name,
            seed: {
                rel: 'guarded',
                relRole,
                aff: baiBaiAffinity(npc.affinityInner, 20),
                guard: baiBaiGuard(npc.affinityOuter, 85),
                actorMask: desc || title || personality || relation,
                vibe: title,
                voice: { speech: personality || '' },
                aspects: aspect ? [aspect] : [],
            },
        });
    }
    return out;
}

export function baiBaiCharacterNames(context, opts = {}) {
    return baiBaiCastSeeds(context, opts).map((s) => s.name);
}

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
