/**
 * AutoDirector local writing-health scanner — zero-token regex checks.
 * Scans the latest AI reply (and compares it with the previous one for class 5).
 * Clean text => empty note; violations => at most two one-shot camera notes.
 */

export const BAGU_NOTES = Object.freeze({
    1: '本轮切换白描短句，删去微表情特写与比喻，聚焦具体物件与口语动作。',
    2: '本轮在最后一个具体动作或未说完的台词处戛然而止，禁补收尾感慨句。',
    3: '本轮严格纯摄像机视角：只写看得见的动作与听得见的话，绝对禁止解释角色内心动机或潜台词。',
    4: '本轮放松节奏，穿插生活小动作（喝水/挪物/停顿），台词允许自然碎句与废话。',
    5: '本轮切换镜头焦距、节奏与动作切入点，避开上一轮重复用过的动作与台词套路，带入新的感官细节或情绪转折。',
});

export const BAGU_THRESHOLDS = Object.freeze({
    class1: { minMatches: 4 },
    class2: { minContrast: 2, shortParallelLines: 3 },
    class3: { minMatches: 2, strongMin: 1 },
    class4: { minChars: 140, maxDialogueRatio: 0.12, maxLifeActions: 1 },
    class5: { minOverlap: 3, minUnionRatio: 0.5 },
});

export const BAGU_PATTERNS = Object.freeze({
    cliche: /一丝|不易察觉|凝固|仿佛|宛如|喉结|指节|沙哑|低沉|弧度|玩味|眼底|眸色/g,
    contrast: /不是[^。！？\n]{1,20}而是/g,
    ascension: /这一刻|悄然改变|命运的齿轮|再也回不去/g,
    narrator: /意识到|藏着|潜台词|莫名地|心底划过|连(?:她|他)自己都没/g,
    narratorStrong: /潜台词|心底划过|连(?:她|他)自己都没|仿佛在说|像是在说/g,
    dialogue: /“[^”]*”|"[^"]*"|「[^」]*」|『[^』]*』/g,
    lifeAction: /端起|放下|拿起|搁下|推开|拉开|转身|坐下|站起|倒了|喝了|咽下|敲了|挠|拽|扯了|擦了|捋|翻开|合上|按亮|按灭|换了个姿势|把[^。！？\n]{0,8}(?:推|放|挪|递|摆)/g,
    actionWord: /扣住|按住|抵住|压住|掐住|攥紧|揪住|扯开|解开|贴上|凑近|低头|抬眼|别开脸|握住|搂住|抱住|吻住|咬住|含住|蹭了蹭|摩挲|探进|滑下|勾起|抬起|分开|夹住|收紧|绷紧|停住|顿了顿|半眯|眯起|扣紧|撑住|贴近|俯身|弯腰|倾身|侧过脸|别过头|搁下|放下|拿起|推开|拉开|转身|坐下|站起|倒了|喝了|咽下|敲了|挠|拽|扯|擦了|捋|翻开|合上|按亮|按灭|扶住|揽住|托住|捏住|拍开|抓住|松开|收回去|退开半步|靠近半步/g,
    intimate: /吻|唇|舌|喘|裸|腰|颈|胸口|衣襟|领口|床|浴室|身体|肌肤|腿|含着|情动|呼吸|锁骨|腕|袖口|体温/,
});

function chars(s) {
    return Array.from(String(s ?? ''));
}

function matchCount(text, re) {
    const r = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    let count = 0;
    let m;
    while ((m = r.exec(text)) !== null) {
        count++;
        if (m.index === r.lastIndex) r.lastIndex++;
        if (count > 999) break;
    }
    return count;
}

function hasShortParallel(text) {
    const lines = String(text ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const need = BAGU_THRESHOLDS.class2.shortParallelLines;
    let run = 1;
    for (let i = 1; i < lines.length; i++) {
        const prev = lines[i - 1];
        const cur = lines[i];
        const bothShort = chars(prev).length <= 28 && chars(cur).length <= 28;
        const noDialogue = !/[“”"「」『』]/.test(prev + cur);
        const parallel = prev[0] === cur[0] || /^(?:不是|没有|像|仿佛)/.test(cur);
        if (bothShort && noDialogue && parallel) run++;
        else run = 1;
        if (run >= need) return true;
    }
    return false;
}

function ascensionAtEnd(text) {
    const tail = chars(text).slice(-100).join('');
    return new RegExp(BAGU_PATTERNS.ascension.source).test(tail);
}

function extractActionWords(text) {
    const set = new Set();
    const r = new RegExp(BAGU_PATTERNS.actionWord.source, 'g');
    let m;
    while ((m = r.exec(text)) !== null) {
        set.add(m[0]);
        if (m.index === r.lastIndex) r.lastIndex++;
    }
    return set;
}

/**
 * @param {string} text latest AI reply
 * @param {{previousText?: string}} [options] previous AI reply for class-5 comparison
 */
export function diagnoseBagu(text, { previousText = '', stylePrefs = [] } = {}) {
    const current = String(text ?? '');
    const previous = String(previousText ?? '');
    // Explicit style preferences always outrank the generic anti-bagu scan.
    // Do not "correct" a trait the user deliberately asked for.
    const styleText = (Array.isArray(stylePrefs) ? stylePrefs : [])
        .map((r) => typeof r === 'string' ? r : String(r?.rule ?? r?.tag ?? '')).join('|');
    const suppressed = new Set();
    if (/细腻|华丽|辞藻|比喻|意象|氛围|古风|文雅|长句|文学/.test(styleText)) suppressed.add(1);
    if (/升华|抒情|诗意|金句|短句|排比|余韵|留白|章末/.test(styleText)) suppressed.add(2);
    if (/心理|内心|全知|第三人称|独白|沉浸|慢节奏/.test(styleText)) suppressed.add(3);
    if (/叙事|长句|氛围|慢|描写|纯文学|少对话|沉浸/.test(styleText)) suppressed.add(4);
    const totalChars = chars(current.replace(/\s+/g, '')).length;
    const scores = {};
    const counts = {};

    // Class 1 — template micro-expressions / grand words.
    counts.cliche = matchCount(current, BAGU_PATTERNS.cliche);
    if (counts.cliche >= BAGU_THRESHOLDS.class1.minMatches) {
        scores[1] = counts.cliche;
    }

    // Class 2 — formulaic contrast sentences, short parallel runs, ascension endings.
    counts.contrast = matchCount(current, BAGU_PATTERNS.contrast);
    counts.ascension = matchCount(current, BAGU_PATTERNS.ascension);
    counts.shortParallel = hasShortParallel(current) ? 1 : 0;
    counts.ascensionEnd = ascensionAtEnd(current) ? 1 : 0;
    if (counts.contrast >= BAGU_THRESHOLDS.class2.minContrast || counts.ascensionEnd || counts.shortParallel) {
        scores[2] = counts.contrast * 1.5 + counts.ascensionEnd * 2 + counts.shortParallel * 2;
    }

    // Class 3 — narrator explaining inner motives / subtext.
    counts.narrator = matchCount(current, BAGU_PATTERNS.narrator);
    counts.narratorStrong = matchCount(current, BAGU_PATTERNS.narratorStrong);
    if (counts.narrator >= BAGU_THRESHOLDS.class3.minMatches || counts.narratorStrong >= BAGU_THRESHOLDS.class3.strongMin) {
        scores[3] = counts.narrator * 0.9 + counts.narratorStrong * 1.2;
    }

    // Class 4 — tense recital: low dialogue ratio + almost no everyday action markers.
    const dialogue = current.match(BAGU_PATTERNS.dialogue) || [];
    const dialogueChars = dialogue.reduce((sum, d) => sum + chars(d).length, 0);
    const dialogueRatio = totalChars > 0 ? dialogueChars / Math.max(1, chars(current.replace(/\s+/g, '')).length) : 0;
    const lifeActions = matchCount(current, BAGU_PATTERNS.lifeAction);
    counts.dialogueRatio = Number(dialogueRatio.toFixed(3));
    counts.lifeActions = lifeActions;
    if (totalChars >= BAGU_THRESHOLDS.class4.minChars
        && dialogueRatio < BAGU_THRESHOLDS.class4.maxDialogueRatio
        && lifeActions <= BAGU_THRESHOLDS.class4.maxLifeActions) {
        scores[4] = 2.2 + (1 - Math.min(1, dialogueRatio / 0.12)) * 0.8 + (2 - Math.min(2, lifeActions)) * 0.3;
    }

    // Class 5 — near-neighbour repetition of 2-4 char action phrases vs previous reply.
    counts.actionOverlap = 0;
    counts.actionUnionRatio = 0;
    if (previous.trim()) {
        const prevActions = extractActionWords(previous);
        const curActions = extractActionWords(current);
        let overlap = 0;
        for (const a of curActions) if (prevActions.has(a)) overlap++;
        const union = curActions.size + prevActions.size - overlap;
        const ratio = union > 0 ? overlap / union : 0;
        counts.actionOverlap = overlap;
        counts.actionUnionRatio = Number(ratio.toFixed(3));
        const intimate = BAGU_PATTERNS.intimate.test(current) || BAGU_PATTERNS.intimate.test(previous);
        BAGU_PATTERNS.intimate.lastIndex = 0;
        if (overlap >= BAGU_THRESHOLDS.class5.minOverlap
            && (intimate || ratio >= BAGU_THRESHOLDS.class5.minUnionRatio)) {
            scores[5] = overlap + (intimate ? 0.6 : 0) + ratio * 0.5;
        }
    }

    const classes = Object.keys(scores).map(Number).sort((a, b) => (scores[b] - scores[a]) || (a - b))
        .filter((c) => !suppressed.has(c)).slice(0, 2);
    const note = buildBaguNote(classes);
    return {
        triggered: classes.length > 0,
        classes,
        scores,
        counts,
        note,
    };
}

export function buildBaguNote(classes) {
    return (Array.isArray(classes) ? classes : []).filter((c) => BAGU_NOTES[c]).slice(0, 2).map((c) => BAGU_NOTES[c]).join('\n');
}

export function diagnosisHitsClass(diagnosis, cls) {
    return !!diagnosis && Array.isArray(diagnosis.classes) && diagnosis.classes.includes(cls);
}
