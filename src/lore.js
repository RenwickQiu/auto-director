/**
 * AutoDirector lore reader — pure JS.
 * Two modes:
 *   1. Deep read: keep full narrative entry bodies, never truncate tails; split
 *      very large inputs into 2-3 complete batches.
 *   2. Skeleton: cheap title/key/first-facts index for fallback & low-token use.
 */
import { cleanString, cleanStringArray, hashString, clipText } from './schema.js';

const TECH_TITLE_RE = /^\s*(?:\[|【|\(|（)?\s*(?:(?:文风|写作|输出|回复|格式|排版|状态栏|正则|系统|预设|全局|前置|禁止输出)(?:风格|格式|要求|规范|指令|提示词?|设置|模板|脚本|表达式|面板|栏)?|regex|regexp|system\s*prompt|sysprompt|jailbreak)(?:\s*(?:[\]】）)]|[：:\-—_:：]|$))/i;
const TECH_TITLE_ANYWHERE_RE = /(?:状态栏|状态面板|输出格式|正则脚本|系统提示词|system\s*prompt|jailbreak)/i;
const TECH_CONTENT_START_RE = /^(?:系统提示词?|系统指令|输出格式|输出要求|写作要求|写作格式|文风要求|状态栏(?:模板|格式)?|正则(?:脚本)?|regex(?:p)?)\s*[：:]/i;
const PURE_REGEX_RE = /^\/[^\n]+\/[gimsuy]*\s*$/;

export function charLength(str) {
    return Array.from(String(str ?? '')).length;
}

export function isEnabledEntry(entry) {
    return !!entry && entry.disable !== true && entry.enabled !== false && String(entry.content ?? '').trim().length > 0;
}

/** Only clearly technical entries are filtered; narrative entries stay verbatim. */
export function isTechnicalEntry(entry, { filterKeywords = [] } = {}) {
    if (!entry) return false;
    const title = String(entry.comment ?? entry.title ?? entry.name ?? '').trim();
    const content = String(entry.content ?? '');
    const trimmed = content.trim();

    if (title && (TECH_TITLE_RE.test(title) || TECH_TITLE_ANYWHERE_RE.test(title))) return true;

    for (const raw of filterKeywords || []) {
        const kw = String(raw ?? '').trim();
        if (!kw) continue;
        if (title.includes(kw)) return true;
        // Custom keywords on content are limited to a technical header line.
        const firstLine = trimmed.split(/\r?\n/, 1)[0] || '';
        if (firstLine.startsWith(kw) && /[：:]/.test(firstLine)) return true;
    }

    const withoutDecorators = trimmed.replace(/^(?:@@[^\n]*\n)+/, '');
    if (!withoutDecorators) return false;
    if (PURE_REGEX_RE.test(withoutDecorators)) return true;
    if (TECH_CONTENT_START_RE.test(withoutDecorators)) return true;
    // Code-only / status-template entries with no narrative prose.
    if (/^```[\s\S]*```$/.test(withoutDecorators) && /(?:status|状态|regex|正则|output|输出|template|模板)/i.test(withoutDecorators)) return true;
    if (/^<[a-zA-Z][\w:-]*[\s>][\s\S]*<\/[a-zA-Z][\w:-]*>$/.test(withoutDecorators) && /(?:status|状态|面板|输出)/i.test(withoutDecorators)) return true;
    return false;
}

/** @returns {{enabled: object[], kept: object[], filtered: object[]}} */
export function partitionLoreEntries(entries, { filterKeywords = [] } = {}) {
    const enabled = (Array.isArray(entries) ? entries : []).filter(isEnabledEntry);
    const kept = [];
    const filtered = [];
    for (const entry of enabled) {
        if (isTechnicalEntry(entry, { filterKeywords })) filtered.push(entry);
        else kept.push(entry);
    }
    return { enabled, kept, filtered };
}

/** Distinguish constant (always-on), triggered and all enabled entries. */
export function selectLoreByMode(entries, mode = 'all') {
    const enabled = (Array.isArray(entries) ? entries : []).filter(isEnabledEntry);
    if (mode === 'constant') return enabled.filter((e) => e.constant === true);
    if (mode === 'triggered') return enabled.filter((e) => e.constant !== true);
    return enabled;
}

function entryTitle(entry) {
    return cleanString(entry?.comment ?? entry?.title ?? entry?.name ?? `条目 ${entry?.uid ?? ''}`, 60, '条目');
}

function entryKeys(entry) {
    const a = Array.isArray(entry?.key) ? entry.key : (entry?.key ? [entry.key] : []);
    const b = Array.isArray(entry?.keysecondary) ? entry.keysecondary : (entry?.keysecondary ? [entry.keysecondary] : []);
    return cleanStringArray([...a, ...b], { maxItems: 8, maxLen: 24 });
}

function pickField(character, names) {
    if (!character) return '';
    const sources = [character.data || {}, character];
    for (const src of sources) {
        for (const name of names) {
            const v = src?.[name];
            if (v !== undefined && v !== null && String(v).trim() !== '') return v;
        }
    }
    return '';
}

function fieldText(character, names) {
    const v = pickField(character, names);
    return Array.isArray(v) ? cleanStringArray(v, { maxLen: 40 }) : String(v ?? '').replace(/\r\n/g, '\n').trim();
}

export function characterFields(character) {
    return {
        name: String(pickField(character, ['name']) || '').trim(),
        description: fieldText(character, ['description']),
        personality: fieldText(character, ['personality']),
        scenario: fieldText(character, ['scenario']),
        first_mes: fieldText(character, ['first_mes', 'first_message']),
        creator_notes: fieldText(character, ['creator_notes', 'creatorcomment', 'creator_notes']),
        tags: Array.isArray(pickField(character, ['tags'])) ? cleanStringArray(pickField(character, ['tags']), { maxLen: 40 }) : cleanStringArray(String(pickField(character, ['tags']) || '').split(/[,，]/), { maxLen: 40 }),
        alternate_greetings: (() => {
            const v = pickField(character, ['alternate_greetings']);
            return Array.isArray(v) ? v.map((x) => String(x ?? '').replace(/\r\n/g, '\n').trim()).filter(Boolean) : [];
        })(),
        system_prompt: fieldText(character, ['system_prompt']),
        mes_example: fieldText(character, ['mes_example']),
    };
}

/**
 * Complete character-card digest for deep reading. creator_notes and first_mes
 * are preserved in full; alternate greetings are included as summaries.
 */
export function buildCharacterDigest(character, { includeAlternate = true, alternateLimit = 3, alternateChars = 420 } = {}) {
    const f = characterFields(character);
    const lines = [];
    lines.push(`【角色名】${f.name || '未命名角色'}`);
    if (f.tags.length) lines.push(`【标签】${f.tags.join('、')}`);
    if (f.description) lines.push(`【角色描述】\n${f.description}`);
    if (f.personality) lines.push(`【性格】\n${f.personality}`);
    if (f.scenario) lines.push(`【场景与背景】\n${f.scenario}`);
    if (f.creator_notes) lines.push(`【做卡作者留言（权重最高：作者想让你玩的主线、语气定位与开局矛盾常写在这里）】\n${f.creator_notes}`);
    if (f.first_mes) lines.push(`【开场白 first_mes（权重最高：藏着作者埋下的未解钩子与关系起点）】\n${f.first_mes}`);
    if (f.system_prompt) lines.push(`【角色卡系统提示】\n${f.system_prompt}`);
    if (f.mes_example) lines.push(`【对话示例】\n${f.mes_example}`);
    if (includeAlternate && f.alternate_greetings.length) {
        const chosen = f.alternate_greetings.slice(0, alternateLimit);
        lines.push(`【另类开场（共 ${f.alternate_greetings.length} 条，以下为摘要，仅用于辨认作者分支意图）】`);
        chosen.forEach((g, i) => {
            const summary = clipText(g.replace(/\s+/g, ' '), alternateChars);
            lines.push(`- 分支 ${i + 1}：${summary}${charLength(g) > alternateChars ? '…' : ''}`);
        });
    }
    return lines.join('\n\n');
}

function entryPriority(entry) {
    const title = entryTitle(entry);
    let p = 1;
    if (entry.constant === true) p += 3;
    if (/(主线|真相|秘密|幕后|伏笔|结局|终局|关键|核心|角色|关系|历史|势力|规则)/.test(title)) p += 2;
    if ((Array.isArray(entry.key) && entry.key.length > 1) || (Array.isArray(entry.order) && entry.order.length >= 0)) p += 0.5;
    return p;
}

export function buildSourceHash(character, entries, { filterKeywords = [] } = {}) {
    const f = characterFields(character);
    const enabled = (Array.isArray(entries) ? entries : []).filter(isEnabledEntry)
        .map((e) => ({
            world: e.world ?? '', uid: e.uid ?? '', title: entryTitle(e), keys: entryKeys(e),
            content: String(e.content ?? ''), constant: e.constant === true,
        }))
        .sort((a, b) => `${a.world}|${a.uid}|${a.title}`.localeCompare(`${b.world}|${b.uid}|${b.title}`));
    return hashString(JSON.stringify({ f, entries: enabled, filterKeywords }));
}

function formatEntryUnit(entry, index) {
    const title = entryTitle(entry);
    const world = cleanString(entry.world, 30, '');
    const keys = entryKeys(entry);
    const meta = [
        `条目：${title}`,
        world ? `世界：${world}` : '',
        keys.length ? `关键词：${keys.join('、')}` : '',
        entry.constant === true ? '常驻' : '触发',
    ].filter(Boolean).join('｜');
    const content = String(entry.content ?? '').replace(/\r\n/g, '\n');
    return { index, title, uid: entry.uid, world, kind: 'entry', priority: entryPriority(entry), content, text: `【${meta}】\n${content}` };
}

/**
 * Deep read preparation. Nothing from kept entries is truncated.
 * If the total exceeds maxChars, every unit is assigned in full to one of 2-3 batches.
 */
export function buildDeepRead({ character, entries, maxChars = 24000, filterKeywords = [] } = {}) {
    const limit = Math.max(300, Number(maxChars) || 24000);
    const partition = partitionLoreEntries(entries, { filterKeywords });
    const characterDigest = buildCharacterDigest(character || {});
    const characterUnit = {
        index: -1, title: '角色卡完整档案', uid: 'character', world: '', kind: 'character', priority: 100,
        content: characterDigest, text: `【角色卡完整档案（含 creator_notes / first_mes / 标签 / 开场白）】\n${characterDigest}`,
    };
    const entryUnits = partition.kept.map((entry, i) => formatEntryUnit(entry, i));
    const units = [characterUnit, ...entryUnits];
    const totalChars = units.reduce((sum, u) => sum + charLength(u.text) + 2, 0);
    const sourceHash = buildSourceHash(character, entries, { filterKeywords });
    const needsChunking = totalChars > limit;
    let chunks;

    if (!needsChunking) {
        chunks = [{
            index: 0, count: 1, chars: totalChars, hasCharacter: true,
            units: units.map((u) => ({ kind: u.kind, title: u.title, uid: u.uid })),
            entries: entryUnits.map((u) => u.uid),
            text: units.map((u) => u.text).join('\n\n'),
        }];
    } else {
        const count = Math.min(3, Math.max(2, Math.ceil(totalChars / limit)));
        const bins = Array.from({ length: count }, (_, i) => ({ i, units: [], chars: 0 }));
        // Character digest always travels intact with batch 1.
        bins[0].units.push(characterUnit);
        bins[0].chars += charLength(characterUnit.text) + 2;
        // Large / high-priority narrative entries are placed first into the lightest bin.
        const ordered = [...entryUnits].sort((a, b) => (b.priority - a.priority) || (charLength(b.text) - charLength(a.text)));
        for (const unit of ordered) {
            let target = bins[0];
            for (const bin of bins) {
                if (bin.i === 0) continue;
                if (bin.chars < target.chars) target = bin;
            }
            // First entry may go to batch 1 when its space is still light, but never drop it anywhere.
            target.units.push(unit);
            target.chars += charLength(unit.text) + 2;
        }
        chunks = bins.map((bin) => {
            const sorted = [...bin.units].sort((a, b) => a.index - b.index);
            const header = `【深度精读批次 ${bin.i + 1}/${count}｜本批为完整原文，未做截断；请特别留意每一条的末尾段落与最后几条】`;
            const text = `${header}\n\n${sorted.map((u) => u.text).join('\n\n')}`;
            return {
                index: bin.i,
                count,
                chars: charLength(text),
                hasCharacter: bin.units.some((u) => u.kind === 'character'),
                units: sorted.map((u) => ({ kind: u.kind, title: u.title, uid: u.uid })),
                entries: sorted.filter((u) => u.kind === 'entry').map((u) => u.uid),
                text,
            };
        });
    }

    return {
        sourceHash,
        characterDigest,
        characterFields: characterFields(character || {}),
        keptEntries: partition.kept,
        filteredEntries: partition.filtered,
        filteredTitles: partition.filtered.map(entryTitle),
        narrativeCount: partition.kept.length,
        filteredCount: partition.filtered.length,
        totalChars,
        maxChars: limit,
        needsChunking,
        chunkCount: chunks.length,
        chunks,
    };
}

/* ------------------------------------------------------------------ */
/* Skeleton (削骨索引) — fallback / cheap reference                    */
/* ------------------------------------------------------------------ */

function coreFacts(content, maxSentences = 2, maxChars = 96) {
    let s = String(content ?? '').replace(/^(?:@@[^\n]*\n)+/, '').replace(/```[\s\S]*?```/g, ' ');
    s = s.replace(/[#*_>`]/g, '').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    const sentences = s.split(/(?<=[。！？!?；;])/).map((x) => x.trim()).filter(Boolean);
    const fact = (sentences.length ? sentences.slice(0, maxSentences).join('') : s);
    return clipText(fact, maxChars);
}

export function buildWorldSkeleton(entries, { maxChars = 1500, filterKeywords = [] } = {}) {
    const max = Math.max(200, Number(maxChars) || 1500);
    const limit = Math.min(1500, max);
    const partition = partitionLoreEntries(entries, { filterKeywords });
    const kept = [...partition.kept].sort((a, b) => {
        const ac = a.constant === true ? 0 : 1;
        const bc = b.constant === true ? 0 : 1;
        if (ac !== bc) return ac - bc;
        return (Number(a.order) || 0) - (Number(b.order) || 0);
    });
    const lines = ['《世界骨架索引》'];
    const included = [];
    let chars = charLength(lines[0]) + 1;

    for (const entry of kept) {
        const title = clipText(entryTitle(entry), 28);
        const keys = entryKeys(entry).slice(0, 4).map((k) => clipText(k, 12)).join('、');
        const fact = coreFacts(entry.content, 2, 96);
        let line = `- ${title}${entry.constant === true ? '（常驻）' : ''}${keys ? `｜关键词：${keys}` : ''}｜${fact}`;
        let len = charLength(line) + 1;
        if (chars + len > limit) {
            const remaining = limit - chars - 1;
            if (remaining >= 24) {
                line = clipText(line, remaining);
                len = charLength(line) + 1;
            } else {
                break;
            }
        }
        lines.push(line);
        included.push(entry);
        chars += len;
    }

    let text = lines.join('\n');
    if (charLength(text) > limit) text = clipText(text, limit);
    return {
        text,
        hash: buildSourceHash(null, entries, { filterKeywords }),
        chars: charLength(text),
        totalEntries: partition.enabled.length,
        narrativeEntries: partition.kept.length,
        included: included.length,
        filtered: partition.filtered.length,
        truncated: included.length < kept.length,
        maxChars: limit,
    };
}

export function isDeepReadStale(storyBible, currentHash) {
    if (!storyBible || !storyBible.sourceHash || !currentHash) return true;
    return storyBible.sourceHash !== currentHash;
}

export function isWorldIndexStale(worldIndex, entries, opts = {}) {
    if (!worldIndex || !worldIndex.hash) return true;
    return worldIndex.hash !== buildSourceHash(null, entries, opts);
}

/* ------------------------------------------------------------------ */
/* External memory / summaries                                         */
/* ------------------------------------------------------------------ */

export function selectSummaryEntries(entries, keys = []) {
    const wanted = cleanStringArray(keys, { maxItems: 40, maxLen: 80, caseInsensitive: true });
    if (!wanted.length) return [];
    const out = [];
    for (const entry of (Array.isArray(entries) ? entries : []).filter(isEnabledEntry)) {
        const title = entryTitle(entry).toLowerCase();
        const uid = String(entry.uid ?? '').toLowerCase();
        if (wanted.some((k) => title === k.toLowerCase() || uid === k.toLowerCase() || title.includes(k.toLowerCase()))) out.push(entry);
    }
    return out;
}

/**
 * Aggregate extension prompt injections and user-selected summary lore entries
 * for replanning. Never used in the actor prompt.
 */
export function summarizeExternalMemory({ extPrompts = [], summaryEntries = [], maxChars = 5000, includeExt = true } = {}) {
    const blocks = [];
    let usedExt = 0;
    let usedSummaries = 0;
    if (includeExt) {
        for (const item of Array.isArray(extPrompts) ? extPrompts : []) {
            const key = String(item?.key ?? '');
            if (!key || key === 'auto_director_cue') continue;
            const value = String(item?.value ?? '').trim();
            if (!value) continue;
            blocks.push(`【扩展注入：${key}】\n${clipText(value, 1200)}`);
            usedExt++;
        }
    }
    for (const entry of Array.isArray(summaryEntries) ? summaryEntries : []) {
        const content = String(entry?.content ?? '').trim();
        if (!content) continue;
        blocks.push(`【总结词条：${entryTitle(entry)}】\n${clipText(content, 1400)}`);
        usedSummaries++;
    }
    const full = blocks.join('\n\n');
    const text = clipText(full, maxChars);
    return { text, usedExt, usedSummaries, chars: charLength(text), truncated: charLength(full) > charLength(text) };
}

/** A cheap fallback reference if no storyBible exists yet. */
export function buildArcReference({ entries, maxChars = 1500, filterKeywords = [] } = {}) {
    return buildWorldSkeleton(entries, { maxChars, filterKeywords });
}
