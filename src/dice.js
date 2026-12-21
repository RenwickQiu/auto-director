/**
 * AutoDirector d100 check engine — pure JS, all randomness stays local.
 * Success chance formula is code-owned; the LLM never supplies dice numbers.
 */
import { clampInt, clampNumber, normalizeHotState, normalizeSettings, normalizeCheck } from './schema.js';

export const DICE_DOMAIN_LABEL = Object.freeze({
    social: '社交',
    bond: '信任',
    escalate: '越界',
    external: '外部',
});

export const DICE_OUTCOME_LABEL = Object.freeze({
    crit: '大成功',
    success: '成功',
    partial: '险胜',
    fail: '向前失败',
});

export const DICE_OUTCOME_DIRECTIVE = Object.freeze({
    crit: '大成功：超额兑现意图，同时抛出一个新钩子或意外收获。',
    success: '成功：清楚兑现玩家意图，不要打折。',
    partial: '险胜：只达成部分意图，立刻附带一个小代价、破绽或新阻力。',
    fail: '向前失败：判定未成，但必须立刻带出新阻力、对手反将一军或新线索，禁止原地罚站。',
});

export const AUTO_RISK_CHECK_DC = Object.freeze({
    escalate: 60,
    social: 55,
    bond: 50,
    external: 55,
});

export const RISK_LABELS = Object.freeze({
    escalate: '越界推进',
    social: '套话试探',
    bond: '信任请求',
    external: '追查险局',
});

const RISK_PATTERNS = [
    {
        domain: 'escalate',
        re: /吻|亲吻|吻住|接吻|亲(?:她|他|我|你)|拥抱|抱住|搂住|搂进|推到墙上|扑倒|推倒|上床|同床|开房|告白|表白|求婚|越界|强推|解(?:开)?(?:扣子|衣扣|领口)|扯开(?:衣|领)|摸(?:进|上|向)|更进一步|在一起吧|今晚别走/,
    },
    {
        domain: 'social',
        re: /套话|套[^，。！？\n]{0,6}话|试探|质问|逼问|揭穿|拆穿|对质|审问|谈判|说服|威胁|恐吓|撒谎|骗|隐瞒|拆台|探口风|问个明白|挖出/,
    },
    {
        domain: 'external',
        re: /潜入|调查|搜查|查案|追查|跟踪|破解|黑入|入侵|撬锁|翻墙|逃跑|逃出|偷|找线索|查资料|潜入|闯进|下药/,
    },
    {
        domain: 'bond',
        re: /信任|原谅|道歉|请求|拜托|求你|承诺|别走|留下|陪我|依赖|依靠|接受我|给我一次机会/,
    },
];

const CONTINUATION_RE = /^(?:继续|继续写|继续吧|继续啊|推进|推进剧情|推进一下|然后呢|接下来呢|按人设来|你继续|你来|你来写|看着办|随便|g|continue)[\s。.!！?？~～…]*$/i;

/** Production RNG: crypto.getRandomValues, fallback Math.random. Returns float in [0, 1). */
export function secureRandom() {
    try {
        const c = globalThis.crypto;
        if (c && typeof c.getRandomValues === 'function') {
            const arr = new Uint32Array(1);
            c.getRandomValues(arr);
            return arr[0] / 4294967296;
        }
    } catch {
        // ignored — fallback below
    }
    return Math.random();
}

/** Roll a d100 (1..100) from a [0,1) RNG. */
export function rollD100(rng = secureRandom) {
    const raw = Number(typeof rng === 'function' ? rng() : rng);
    const f = Number.isFinite(raw) ? Math.min(0.999999999, Math.max(0, raw)) : 0;
    return Math.floor(f * 100) + 1;
}

function pickFocusCast(hot) {
    const entries = Object.entries(hot.cast);
    if (!entries.length) return null;
    const rank = { commit: 4, crack: 3, tangle: 2, probe: 1, guarded: 0 };
    entries.sort((a, b) => {
        const dr = (rank[b[1].rel] ?? 0) - (rank[a[1].rel] ?? 0);
        if (dr) return dr;
        return (b[1].aff ?? 0) - (a[1].aff ?? 0);
    });
    return { name: entries[0][0], cast: entries[0][1] };
}

function focusTargetName(hot, rawTarget) {
    const t = String(rawTarget ?? '').trim();
    if (t) return t;
    return pickFocusCast(hot)?.name || '';
}

export function isContinuationCommand(input) {
    return CONTINUATION_RE.test(String(input ?? '').trim());
}

/** A "substantive" free input (not empty, not a bare continue/推进 command). */
export function isSubstantiveInput(input) {
    let s = String(input ?? '').trim();
    if (!s) return false;
    if (isContinuationCommand(s)) return false;
    s = s.replace(/[\s\p{P}\p{S}]/gu, '');
    return Array.from(s).length >= 4;
}

/**
 * Pure local risk classification for free text. Never invoked for drinking,
 * sitting or bare "继续"; only risk/game/over-boundary intentions match.
 */
export function detectRiskCheck(input, hotRaw, settingsRaw) {
    const text = String(input ?? '').trim();
    if (!text || isContinuationCommand(text)) return null;
    const hot = normalizeHotState(hotRaw);
    const settings = normalizeSettings(settingsRaw);
    for (const { domain, re } of RISK_PATTERNS) {
        if (!re.test(text)) continue;
        const target = domain === 'external' ? '' : focusTargetName(hot, '');
        if (domain === 'escalate' && target && !hot.cast[target]) {
            // still a check, but there is nobody to gate against
        }
        return normalizeCheck({
            enabled: true,
            domain,
            target,
            label: RISK_LABELS[domain],
            dc: AUTO_RISK_CHECK_DC[domain],
            stakes: stakesFor(domain),
        });
    }
    return null;
}

function stakesFor(domain) {
    switch (domain) {
        case 'escalate': return '关系能否越过当前边界';
        case 'bond': return '对方是否愿意把信任交出来';
        case 'external': return '能否拿到关键线索或脱身';
        default: return '能否套出对方藏着的话';
    }
}

/** Always-mode fallback check for any substantive input. */
export function synthesizeAlwaysCheck(input, hotRaw, settingsRaw) {
    const risk = detectRiskCheck(input, hotRaw, settingsRaw);
    if (risk) return risk;
    if (!isSubstantiveInput(input)) return null;
    const hot = normalizeHotState(hotRaw);
    const target = focusTargetName(hot, '');
    return normalizeCheck({
        enabled: true,
        domain: 'social',
        target,
        label: '临场发挥',
        dc: 50,
        stakes: '能否稳住这一回合',
    });
}

/**
 * @returns {{chance:number,autoPass:boolean,gateCapped:boolean,base:number,affBonus:number,guardPenalty:number,commitBonus:number,assistBonus:number,domain:string,dc:number,target:string,stage:string,direct:boolean}}
 */
export function evaluateChance(checkRaw, hotRaw, settingsRaw) {
    const check = normalizeCheck(checkRaw);
    const hot = normalizeHotState(hotRaw);
    const settings = normalizeSettings(settingsRaw);
    if (!check) {
        return {
            chance: 0, autoPass: false, gateCapped: false, base: 0,
            affBonus: 0, guardPenalty: 0, commitBonus: 0, assistBonus: 0,
            domain: 'social', dc: 55, target: '', stage: 'guarded', direct: false,
        };
    }
    const domain = check.domain;
    const dc = clampInt(check.dc, 10, 90, 55);
    const base = 100 - clampNumber(dc, 10, 90, 55);
    const direct = settings.intimacyMode === 'direct';
    const target = domain === 'external' ? check.target : focusTargetName(hot, check.target);
    const cast = target ? hot.cast[target] : null;

    if (domain === 'external') {
        let assistBonus = 0;
        let helper = null;
        if (target && cast) helper = cast;
        else if (!target) helper = pickFocusCast(hot)?.cast || null;
        if (helper && ((helper.aff ?? 0) >= 75 || helper.rel === 'commit')) assistBonus = 15;
        const chance = clampInt(base + assistBonus, 10, 95, 10);
        return {
            chance, autoPass: false, gateCapped: false, base,
            affBonus: 0, guardPenalty: 0, commitBonus: 0, assistBonus,
            domain, dc, target, stage: cast?.rel || 'guarded', direct,
        };
    }

    const stage = cast?.rel || 'guarded';
    const aff = cast?.aff ?? 0;
    const guard = cast?.guard ?? 0;
    const affBonus = Math.round(aff * 0.7);
    const guardPenalty = stage === 'commit' ? 0 : Math.round(guard * (direct ? 0.25 : 0.35));
    const commitBonus = (stage === 'commit' || direct) ? 20 : 0;
    const raw = base + affBonus - guardPenalty + commitBonus;
    let chance;
    let gateCapped = false;
    if (domain === 'escalate' && ['guarded', 'probe', 'tangle'].includes(stage) && !(cast?.gateMet === true) && !direct) {
        chance = clampInt(raw, 15, 70, 15);
        gateCapped = true;
    } else {
        chance = clampInt(raw, 10, 100, 10);
    }
    return {
        chance, autoPass: chance >= 100 && !gateCapped, gateCapped, base,
        affBonus, guardPenalty, commitBonus, assistBonus: 0,
        domain, dc, target, stage, direct,
    };
}

/** Resolve a check with a real local d100 roll. */
export function resolveCheck({ check: checkRaw, hot: hotRaw, settings: settingsRaw, rng = secureRandom }) {
    const check = normalizeCheck(checkRaw);
    if (!check) return null;
    const evalResult = evaluateChance(check, hotRaw, settingsRaw);
    const roll = rollD100(rng);
    const critThreshold = Math.max(5, Math.floor(evalResult.chance * 0.2));
    let outcome;
    if (roll <= critThreshold) outcome = 'crit';
    else if (roll <= evalResult.chance || evalResult.autoPass) outcome = 'success';
    else if (!evalResult.autoPass && roll <= Math.min(99, evalResult.chance + 15)) outcome = 'partial';
    else outcome = 'fail';

    return {
        domain: evalResult.domain,
        target: evalResult.target,
        label: check.label,
        stakes: check.stakes,
        dc: evalResult.dc,
        chance: evalResult.chance,
        roll,
        outcome,
        autoPass: evalResult.autoPass,
        critThreshold,
        gateCapped: evalResult.gateCapped,
        mods: {
            base: evalResult.base,
            affBonus: evalResult.affBonus,
            guardPenalty: evalResult.guardPenalty,
            commitBonus: evalResult.commitBonus,
            assistBonus: evalResult.assistBonus,
        },
        directive: DICE_OUTCOME_DIRECTIVE[outcome],
        forwardFailure: outcome === 'fail',
    };
}

export function outcomeLabel(outcome) {
    return DICE_OUTCOME_LABEL[outcome] || outcome;
}

/** Format the small public-facing badge for a check, using the live hot state. */
export function previewCheckBadge(checkRaw, hotRaw, settingsRaw) {
    const check = normalizeCheck(checkRaw);
    if (!check) return '';
    const e = evaluateChance(check, hotRaw, settingsRaw);
    if (e.autoPass) return `稳过 100%`;
    return `${check.label} ${e.chance}%`;
}
