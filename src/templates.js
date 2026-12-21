/**
 * AutoDirector template library — zero-token molds, fallback Galgame choices
 * and the 5-dimension intimate variation matrix. Pure data + pure draw code.
 */
import { normalizeChoice, normalizeSettings, cleanString } from './schema.js';

export const TEMPLATE_CATEGORIES = [
    'compress', 'twist', 'tease', 'brake', 'anti_rush', 'daily_echo',
    'world_hook', 'solo_spark', 'intimate_variation',
];

export const CATEGORY_LABELS = Object.freeze({
    compress: '蒙太奇快进',
    twist: '三段式反转',
    tease: '推拉试探',
    brake: '刹车拍',
    anti_rush: '防白给',
    daily_echo: '旧梗回响',
    world_hook: '外部扰动',
    solo_spark: '单人火花',
    intimate_variation: '亲密变奏',
});

const T = (id, cat, text, stage = undefined) => ({ id, cat, text, ...(stage ? { stage } : {}) });

/** Every template is concrete: object, distance, action, pause, or understated line. */
export const TEMPLATES = Object.freeze([
    // ---------------------------------------------------------------- compress
    T('compress_1', 'compress', '{player}把茶钱压在杯底，没等{actor}把话说完就起身。门合上时，桌上那盏灯还亮着；画面再切回来，已是第二天清早，{actor}的行李停在门口，拉链只拉了一半。'),
    T('compress_2', 'compress', '接下来两天并作一行：{player}睡了四个钟头，{actor}把同一件事换了三种说法，{prop}一直停在桌角没人碰。镜头再停时，门外传来三下敲门声。'),
    T('compress_3', 'compress', '赶路的三小时被压成窗外一盏盏后退的路灯。{actor}靠在座椅上没睁眼，手里攥着那张写错日期的票据；车停时，{player}先看见站台上等着的{actor}的旧识。'),
    T('compress_4', 'compress', '这一周像被人按了快进：{player}换了两个住处，{actor}来过一次，什么也没说，只把{prop}留在前台。第七天傍晚，前台打来电话，说有人来取。'),
    T('compress_5', 'compress', '寒暄和晚饭从镜头里滑过去，只留下筷子的轻响和电视的天气预报。等{player}再抬头，窗外已经黑透，{actor}站在阳台门口，手机屏幕的光照着一张没发出去的照片。'),

    // ---------------------------------------------------------------- twist
    T('twist_plant_1', 'twist', '{actor}替{player}扶正{prop}时，指尖在底座上多停了一拍。那上面横着一道新划痕，方向却不对；{actor}随即把东西转了个面，像只是随手摆好。', 'plant'),
    T('twist_plant_2', 'twist', '{actor}把旧钥匙推回抽屉，顺手把一张折过的收据压在{prop}下面。收据露出的日期，比{actor}说的“第一次去那地方”早了三天。', 'plant'),
    T('twist_press_1', 'twist', '{player}第三次碰到{prop}时，{actor}没有像前两回那样挪开，只把袖口往上卷了一折。那道划痕底下压着半枚指纹，和{actor}此刻搭在椅背上的手，正好对得上。', 'press'),
    T('twist_press_2', 'twist', '门缝里塞进来的纸条只写了半行地址，{actor}却先一步把纸条揉进掌心，动作快得像早知道后半行。{prop}的抽屉没关严，里面那只旧信封已经空了。', 'press'),
    T('twist_reveal_1', 'twist', '{actor}终于把{prop}推开，底下压着的收据和旧钥匙一起露出来。{player}没开口，{actor}自己先报了那个早了三天的日期，报的时候连眼皮都没抬。', 'reveal'),
    T('twist_reveal_2', 'twist', '灯亮起来时，{player}看清了信封上的名字——那是{actor}一直说从不认识的人。{actor}没有辩解，只伸手把{prop}往桌心推了推，等一个回答。', 'reveal'),

    // ---------------------------------------------------------------- tease
    T('tease_1', 'tease', '{actor}把{prop}往{player}那边挪了半掌，自己没退，膝盖隔着衣料抵上沙发沿。开口时却只说：“这个你收好，别弄丢。”'),
    T('tease_2', 'tease', '{actor}伸手替{player}把半截袖口翻下来，指腹顺着腕骨停了停，随即松开。退回去时，{prop}被揣进{actor}自己口袋里：“先放我这儿。”'),
    T('tease_3', 'tease', '门只开了一半，{actor}侧身让{player}进来，肩线擦过门框，没让路。灯没开，屏幕的冷光落在两人之间一寸的地方：“站那么远，怕我？”'),
    T('tease_4', 'tease', '{actor}的领带被{prop}勾住，{actor}低头看了一眼，没有急着解，反而朝{player}靠近半步：“你来。”'),
    T('tease_5', 'tease', '{actor}把杯子推到{player}手边，杯沿还冒着热气；{actor}就势在旁边的位置坐下，外套搭在两人中间，只留一拳的空：“说完再走。”'),
    T('tease_6', 'tease', '{actor}弯腰去够掉在{player}脚边的{prop}，起身时把距离留得很近，近到两个人看的都是同一件东西，却只问：“这支笔，你还要不要？”'),

    // ---------------------------------------------------------------- brake
    T('brake_1', 'brake', '{player}的手已经碰到{prop}，{actor}却先一步把东西抽走，顺手按亮桌灯：“先把这页看完。”灯绳还没从{actor}指间松开。'),
    T('brake_2', 'brake', '{actor}在最后一寸停住，侧过身去倒了半杯水，杯底磕在桌面上。“今晚到这儿。”{prop}却留在了{player}手边。'),
    T('brake_3', 'brake', '手机在两人之间震了一下。{actor}看了眼屏幕，没有避开{player}的视线，只把屏幕扣下去：“接个电话。你别动。”'),
    T('brake_4', 'brake', '{actor}抬手挡住即将合上的门，钥匙在锁孔里转了半圈又停住：“七点前别提这个。”门没关死，留了一条缝。'),
    T('brake_5', 'brake', '{actor}退开半步，把{prop}放回原处，摆得端端正正：“明天再说。”那件东西却朝{player}的方向偏了一寸。'),

    // ---------------------------------------------------------------- anti_rush
    T('anti_rush_1', 'anti_rush', '{player}靠过去时，{actor}抬手抵住椅背，身子没让，把两个人的距离定在原地：“话还没说完。”搭在椅背上的那只手迟迟没松开。'),
    T('anti_rush_2', 'anti_rush', '{actor}偏头避开，端起{prop}喝了一口，放下时杯底偏了半寸：“急什么。”袖口还搭在{player}手边，没有收回去。'),
    T('anti_rush_3', 'anti_rush', '{actor}把{player}的手从腕上拿开：“今天不行。”说完，把外套递过去：“先披上。”外套扣子扣错了一颗，{actor}没有重来。'),
    T('anti_rush_4', 'anti_rush', '“门没锁。”{actor}说完这句不相干的话，转身去开窗，风灌进来，吹得{prop}翻了一页。{actor}在窗边站了一会儿，才回来把那一页递到{player}面前。'),
    T('anti_rush_5', 'anti_rush', '{actor}后退半步，嘴角抬了一下：“想得美。”手机屏幕却在此时亮起来，上面停着一条没发出去的消息，收件人是{player}。{actor}伸手去按，慢了一拍。'),

    // ---------------------------------------------------------------- daily_echo
    T('daily_echo_1', 'daily_echo', '{actor}把{prop}挪到{player}手边：“上次为{memory}，你也是这么说的。”说完自己先顿了一下，等{player}接茬。'),
    T('daily_echo_2', 'daily_echo', '{actor}从柜子里翻出那件旧物，抖了抖灰，放到{player}面前：“还留着呢。你打算怎么赔？”'),
    T('daily_echo_3', 'daily_echo', '{actor}看见{player}和旁人多说了两句，走过来把{prop}往两人中间一放：“聊什么呢，带我一个。”'),
    T('daily_echo_4', 'daily_echo', '{actor}在购物车里添了一样东西，把屏幕转向{player}：“周末去这个，车我来开。”又补一句，“不许临时说没空。”'),
    T('daily_echo_5', 'daily_echo', '{actor}把{player}的杯子拿过去，就着同一侧喝了一口，放下时杯沿朝向没变：“{memory}，还记得吧？你欠我一次。”'),

    // ---------------------------------------------------------------- world_hook
    T('world_hook_1', 'world_hook', '{actor}的手机在桌上震了两下，来电显示是一个{actor}许久没联系的名字。{actor}没接，只把屏幕朝下按住；几秒后，{hook}找上了门。'),
    T('world_hook_2', 'world_hook', '走廊里传来行李箱轮子碾过地砖的声音，停在门口。{actor}抬眼看向门，手却先一步按住了{prop}：“别出声。”'),
    T('world_hook_3', 'world_hook', '窗外有人喊{actor}的名字。{actor}走到窗边只看了一眼，回头对{player}说：“今天的事，改天再谈。”楼下的车没有熄火。'),
    T('world_hook_4', 'world_hook', '{actor}收到一条没有抬头的消息，只有{prop}的照片和一句“东西在我这”。{actor}把手机推给{player}看：“现在你知道了。”'),
    T('world_hook_5', 'world_hook', '楼下传来一声闷响，随即是玻璃碎裂的声音。{actor}站起身，把外套扔给{player}：“走后门。”自己却往楼梯口走。'),

    // ---------------------------------------------------------------- solo_spark
    T('solo_spark_1', 'solo_spark', '{actor}把工作室最里面那扇门推开，让{player}看见满墙没写完的图纸。“平时不让进。”{actor}把桌角那摞东西往旁边挪了挪，腾出一个位置。'),
    T('solo_spark_2', 'solo_spark', '雨把返程的路堵死，{actor}索性把车停在便利店门口，买了两罐热饮回来，一罐塞进{player}手里：“今晚回不去了。你怕不怕？”'),
    T('solo_spark_3', 'solo_spark', '{actor}把{prop}放到{player}面前，纸上列着两条完全相反的做法：“你选。选完告诉我为什么。”自己先拉开椅子坐下，没有催。'),
    T('solo_spark_4', 'solo_spark', '{actor}在旧抽屉底翻出一张褪色的票根，看了一眼，又放回{player}手边：“那次我没去。现在补，还来得及吗？”'),
    T('solo_spark_5', 'solo_spark', '电梯停在两层之间，灯闪了一下。{actor}按了报警键，回头把{player}往轿厢角落带了带：“站我后面。”声音压低，手却一直扶着轿厢壁。'),
    T('solo_spark_6', 'solo_spark', '{actor}把{player}带到楼顶，指着远处还在亮灯的那排窗：“那是我以前住的地方。”说完把钥匙放到{player}掌心，“帮我还给房东。”'),

    // ---------------------------------------------------------------- intimate_variation (6 composite molds)
    T('intimate_variation_1', 'intimate_variation', '触发{trigger}；地点{loc}；节奏{dynamic}；关系位移{emotionShift}；余韵{afterglow}。', 'combo'),
    T('intimate_variation_2', 'intimate_variation', '以{trigger}开场，把{loc}的空间限制写进动作；让她{dynamic}，结束时必须留下{emotionShift}，余韵落在{afterglow}。', 'combo'),
    T('intimate_variation_3', 'intimate_variation', '{loc}，{trigger}。不写流程，只写{dynamic}；中途用物件打断一次。收尾用{afterglow}，并完成{emotionShift}。', 'combo'),
    T('intimate_variation_4', 'intimate_variation', '从{trigger}起笔，镜头始终带着{loc}的声响与光线；主动权{dynamic}；用{afterglow}收束，同时让{emotionShift}发生。', 'combo'),
    T('intimate_variation_5', 'intimate_variation', '不要连续动作清单。选{loc}里的一件小物贯穿全场，以{trigger}为由，让两人{dynamic}；最后停在{afterglow}，带出{emotionShift}。', 'combo'),
    T('intimate_variation_6', 'intimate_variation', '{trigger}，但节奏要{dynamic}。地点{loc}；在高潮前留一次呼吸；余韵写{afterglow}，关系推进写{emotionShift}。', 'combo'),
]);

const CUE_CATS = ['compress', 'twist', 'tease', 'brake', 'anti_rush', 'daily_echo', 'world_hook', 'solo_spark'];

const DEFAULT_VARS = Object.freeze({
    actor: '对方',
    player: '你',
    prop: '桌上的杯子',
    memory: '上次那件事',
    hook: '门外的人',
});

export function fillTemplate(text, vars = {}) {
    return String(text ?? '').replace(/\{(\w+)\}/g, (m, key) => {
        const v = vars?.[key];
        return v !== undefined && v !== null && String(v).length ? String(v) : (DEFAULT_VARS[key] ?? m);
    });
}

export function templatesOf(cat, stage = null) {
    return TEMPLATES.filter((t) => t.cat === cat && (!stage || t.stage === stage));
}

export function drawTemplate(cat, { stage = null, rng = Math.random, vars = {} } = {}) {
    let pool = templatesOf(cat, stage);
    if (!pool.length) pool = TEMPLATES.filter((t) => t.cat === cat);
    if (!pool.length) return null;
    const f = Math.min(0.999999, Math.max(0, Number(rng()) || 0));
    const picked = pool[Math.floor(f * pool.length)];
    const text = cat === 'intimate_variation' ? picked.text : fillTemplate(picked.text, vars);
    return { ...picked, text };
}

/* ------------------------------------------------------------------ */
/* Intimate variation matrix                                           */
/* ------------------------------------------------------------------ */

export const INTIMATE_MATRIX = Object.freeze({
    trigger: Object.freeze([
        '劫后余生的情绪宣泄',
        '斗嘴赌气失控',
        '憋久了的吃醋讨账',
        '微醺后的半推半就',
        '某件事做成后的奖励与失守',
        '角色难得主动索取',
    ]),
    loc: Object.freeze([
        '关灯后的客厅沙发，窗外还有车声',
        '堆着文件的办公桌，台灯只照亮一角',
        '玄关，门还没锁，走廊灯亮着',
        '浴室门口，镜子蒙着水汽，毛巾掉在地上',
        '旧公寓的厨房，水壶刚响，台面上还有没切完的菜',
        '车里，雨刷停在半路，仪表盘发着微光',
    ]),
    dynamic: Object.freeze([
        '她主导节奏，慢炖克制',
        '他先越界，她嘴上叫停却没真退',
        '边调侃斗嘴边越界，谁都不先认输',
        '罕见沉默绷紧，只剩衣料摩擦声',
        '中途被手机或敲门打断，再折返',
        '主动权忽然易手，一方认真起来',
    ]),
    pace: Object.freeze([
        '慢炖打断',
        '越界折返',
        '一路收紧',
        '急促后骤停',
    ]),
    emotionShift: Object.freeze([
        '嘴硬终于松口一句真话',
        '主动权从一方转到另一方',
        '顺带撞破一个私心或秘密',
        '一笔旧账当场翻篇',
        '长期伪装的面具裂开一条缝',
        '从索取变成主动给出一个承诺',
    ]),
    afterglow: Object.freeze([
        '立刻装镇定整理衣襟，嘴硬翻篇',
        '难得黏人，话多起来翻旧账',
        '借着余温顺口交代一句真心话',
        '起身去倒水，把杯子只放到对方那边',
        '背对着人扣扣子，扣错一颗也没重来',
        '把掉落的东西捡起来放回原处，像什么都没发生',
    ]),
});

/**
 * Pick a fresh 5-dimension combination. It avoids trigger/loc/dynamic values
 * seen in the last three intimate beats; emotionShift and afterglow are mandatory.
 */
export function drawIntimateVariation({ recentIntimate = [], rng = Math.random, tastePolicy = null } = {}) {
    const recent = (Array.isArray(recentIntimate) ? recentIntimate : []).slice(-3);
    const used = (key) => new Set(recent.map((r) => String(r?.[key] ?? '')).filter(Boolean));
    const avoidTrigger = used('trigger');
    const avoidLoc = used('loc');
    const avoidDynamic = used('dynamic');
    const avoidShift = used('emotionShift');
    const avoidAfterglow = used('afterglow');

    let triggers = INTIMATE_MATRIX.trigger.filter((x) => !avoidTrigger.has(x));
    let locs = INTIMATE_MATRIX.loc.filter((x) => !avoidLoc.has(x));
    let dynamics = INTIMATE_MATRIX.dynamic.filter((x) => !avoidDynamic.has(x));
    let shifts = INTIMATE_MATRIX.emotionShift.filter((x) => !avoidShift.has(x));
    let afterglows = INTIMATE_MATRIX.afterglow.filter((x) => !avoidAfterglow.has(x));
    if (!triggers.length) triggers = [...INTIMATE_MATRIX.trigger];
    if (!locs.length) locs = [...INTIMATE_MATRIX.loc];
    if (!dynamics.length) dynamics = [...INTIMATE_MATRIX.dynamic];
    if (!shifts.length) shifts = [...INTIMATE_MATRIX.emotionShift];
    if (!afterglows.length) afterglows = [...INTIMATE_MATRIX.afterglow];

    // Policy-driven priority: matching kink/trope tags and the protagonist's
    // active/passive stance duplicate preferred rows so they are chosen more often.
    const policy = tastePolicy && typeof tastePolicy === 'object' ? tastePolicy : null;
    const policyTags = policy ? [...(policy.tropeTags || []), ...(policy.kinkTags || [])] : [];
    const prioritized = (arr) => {
        if (!policy || !arr.length) return arr;
        const preferred = arr.filter((row) => policyTags.some((tag) => tag.length >= 2 && String(row).includes(tag)));
        return preferred.length ? [...preferred, ...arr] : arr;
    };
    triggers = prioritized(triggers);
    locs = prioritized(locs);
    dynamics = prioritized(dynamics);
    shifts = prioritized(shifts);
    afterglows = prioritized(afterglows);
    if (policy?.allowActiveSteal || policy?.activePerspective === 'protagonist_active') {
        const active = dynamics.filter((row) => /主导|主动|越界|易手/.test(row));
        if (active.length) dynamics = [...active, ...dynamics];
    }
    let paces = [...INTIMATE_MATRIX.pace];
    if (policy?.preferSlowBurn) {
        const slow = paces.filter((row) => /慢|折返|克制|停顿|试探/.test(row));
        if (slow.length) paces = [...slow, ...paces];
    } else if (policy?.preferDirect) {
        const direct = paces.filter((row) => /直|快|不再|当场/.test(row));
        if (direct.length) paces = [...direct, ...paces];
    }

    let seed = Number(rng());
    if (!Number.isFinite(seed)) seed = 0;
    seed = Math.min(0.999999, Math.max(0, seed));
    const pick = (arr, offset) => {
        const idx = Math.floor((seed * arr.length + offset) % arr.length);
        return arr[idx];
    };
    const trigger = pick(triggers, 0);
    const loc = pick(locs, 1);
    const dynamic = pick(dynamics, 2);
    const pace = pick(paces, 0);
    const emotionShift = pick(shifts, 1);
    const afterglow = pick(afterglows, 2);
    const mold = fillTemplate(templatesOf('intimate_variation')[0].text, {
        trigger, loc, dynamic, emotionShift, afterglow,
    });
    return {
        trigger, loc, dynamic, pace, emotionShift, afterglow,
        mold,
        signature: `${trigger}|${loc}|${dynamic}`,
    };
}

/* ------------------------------------------------------------------ */
/* Weighted cue selection                                              */
/* ------------------------------------------------------------------ */

/** Neutral base distribution: minor 70 / outsider 25 / major twist 5. */
export const BASE_WEIGHTS = Object.freeze({
    tease: 18,
    compress: 8,
    brake: 10,
    anti_rush: 12,
    daily_echo: 10,
    solo_spark: 12,
    world_hook: 20,
    twist_plant: 2.5,
    twist_press: 2.5,
    twist_reveal: 5,
});

// Route-reroll seeds: every seed is a different structural turn, not a random mood word.
export const BRANCH_SEEDS = Object.freeze([
    { key: 'stance_flip', title: '立场反转', hint: '原本站在同一边的人临时倒戈，旧承诺被迫重新解释' },
    { key: 'secret_alliance', title: '隐秘结盟', hint: '两个互不信任的人在暗处达成交易，交换一个不能公开的把柄' },
    { key: 'old_debt', title: '旧账提前曝光', hint: '埋在过去的旧事被提前摊到台面，迫使相关的人当场表态' },
    { key: 'rival_arrives', title: '原配突发逼近', hint: '关系盲区外的人突然靠近，独处与秘密面临被撞破的代价' },
    { key: 'external_crisis', title: '突发外部危机', hint: '原卡世界里的势力或规则突然收紧，私人关系被卷入公共代价' },
    { key: 'active_probe', title: '主动破局试探', hint: '主角不再等对方给答案，主动设局试出对方真正的底线' },
    { key: 'price_bargain', title: '代价妥协', hint: '想保住在意的东西就必须交出另一样，交易带来新的暗线' },
    { key: 'witness_hook', title: '意外目击', hint: '一个不该在场的人看见了关键一幕，秘密多出一条泄漏路径' },
]);

export function drawBranchSeed({ rng = Math.random, avoidKeys = [] } = {}) {
    const avoid = new Set(Array.isArray(avoidKeys) ? avoidKeys : []);
    const pool = BRANCH_SEEDS.filter((s) => !avoid.has(s.key));
    const list = pool.length ? pool : [...BRANCH_SEEDS];
    const i = Math.floor(Math.min(0.999999, Math.max(0, Number(rng()) || 0)) * list.length);
    return list[i] || list[0];
}

export function drawBranchSeeds(count = 4, { rng = Math.random, avoidKeys = [] } = {}) {
    const out = [];
    const used = new Set(Array.isArray(avoidKeys) ? avoidKeys : []);
    const n = Math.max(1, Math.min(BRANCH_SEEDS.length, Number(count) || 4));
    while (out.length < n) {
        const seed = drawBranchSeed({ rng, avoidKeys: [...used] });
        if (!seed || used.has(seed.key)) break;
        used.add(seed.key);
        out.push(seed);
    }
    return out;
}

// Small keyword lexicon for "likes" tilt. Pure string matching, no embeddings.
const LIKE_KEYWORDS = Object.freeze({
    tease: ['拉扯', '推拉', '暧昧', '撩', '试探', '距离', '靠近', '嘴上', '半寸', '领口', '袖口', '接触', '调情', '张力', '克制'],
    compress: ['快进', '蒙太奇', '节奏', '赶路', '时间', '跳过', '切片', '不拖'],
    twist: ['反转', '伏笔', '秘密', '真相', '摊牌', '揭穿', '暗线', '因果', '悬疑'],
    brake: ['刹车', '留白', '呼吸', '打断', '含蓄', '慢炖'],
    anti_rush: ['白给', '防线', '体面', '破绽', '拒绝', '边界'],
    daily_echo: ['日常', '旧梗', '吃醋', '旧账', '甜', '相处', '生活', '小醋', '回响'],
    solo_spark: ['单人', '单核', '深挖', '反差', '高光', '共同', '主动', '旧事', '能力', '二人'],
    world_hook: ['外部', '世界', '第三方', '对手', '反派', '场外', '事业', '环境', '同事', '家族'],
});

function likeRules(likes) {
    return (Array.isArray(likes) ? likes : [])
        .map((l) => String(typeof l === 'string' ? l : (l?.rule ?? '')).trim())
        .filter(Boolean);
}

/** Light keyword-hit tilt for likes + the compiled v8 tastePolicy. */
export function getTasteTilt(likes = [], tastePolicy = null) {
    const mult = {};
    const rules = likeRules(likes);
    const policy = tastePolicy && typeof tastePolicy === 'object' ? tastePolicy : {};
    const policyTags = [...(policy.tropeTags || []), ...(policy.kinkTags || []), ...(policy.styleTags || [])];
    for (const [cat, words] of Object.entries(LIKE_KEYWORDS)) {
        let hits = 0;
        for (const rule of rules) for (const w of words) if (rule.includes(w)) hits++;
        let policyHits = 0;
        for (const tag of policyTags) for (const w of words) if (String(tag).includes(w)) policyHits++;
        mult[cat] = 1 + Math.min(0.5, hits * 0.12) + Math.min(0.3, policyHits * 0.09);
    }
    if (policy.allowActiveSteal) {
        mult.twist = (mult.twist || 1) + 0.25;
        mult.tease = (mult.tease || 1) + 0.2;
    }
    if (policy.oneOnOne) {
        mult.world_hook = (mult.world_hook || 1) * 0.4;
        mult.solo_spark = (mult.solo_spark || 1) * 1.3;
        mult.daily_echo = (mult.daily_echo || 1) * 1.15;
    }
    if (policy.forbiddenThirdParty && !policy.allowActiveSteal) {
        mult.world_hook = (mult.world_hook || 1) * 0.5;
        mult.twist = (mult.twist || 1) * 0.7;
    }
    if (policy.preferSlowBurn) {
        mult.daily_echo = (mult.daily_echo || 1) * 1.2;
        mult.tease = (mult.tease || 1) * 1.15;
        mult.anti_rush = (mult.anti_rush || 1) * 1.1;
        mult.compress = (mult.compress || 1) * 0.85;
    }
    if (policy.preferDirect) {
        mult.tease = (mult.tease || 1) * 1.2;
        mult.compress = (mult.compress || 1) * 1.15;
        mult.brake = (mult.brake || 1) * 0.8;
    }
    return mult;
}

export function getTemplateWeights({ storyMode = 'plot', cooldown = 0, intimacyMode = 'balanced', focus = 'ensemble', likes = [], tastePolicy = null } = {}) {
    const w = { ...BASE_WEIGHTS };

    if (focus === 'ensemble') {
        // solo_spark is only for solo focus; distribute its weight among generic beats.
        const moved = w.solo_spark;
        w.solo_spark = 0;
        w.tease += 3;
        w.compress += 2;
        w.brake += 2;
        w.anti_rush += 3;
        w.daily_echo += 2;
        void moved;
    }
    if (focus === 'solo') {
        // In solo mode no unrelated outsiders: shift world_hook into solo_spark.
        w.solo_spark += w.world_hook;
        w.world_hook = 0;
    }

    if (storyMode === 'daily') {
        w.daily_echo *= 2.2;
        w.compress *= 1.4;
        w.brake *= 1.1;
        w.solo_spark *= 1.1;
        w.world_hook *= 0.6;
        w.anti_rush *= 0.8;
        w.twist_plant *= 0.4;
        w.twist_press *= 0.4;
        w.twist_reveal *= 0.4;
    } else if (storyMode === 'tease') {
        w.tease *= 1.8;
        w.brake *= 1.3;
        w.anti_rush *= 1.4;
        w.daily_echo *= 0.7;
        w.compress *= 0.7;
        w.solo_spark *= 0.9;
        w.world_hook *= 0.8;
        w.twist_plant *= 0.6;
        w.twist_press *= 0.6;
        w.twist_reveal *= 0.6;
    } else {
        w.twist_plant *= 1.5;
        w.twist_press *= 1.5;
        w.twist_reveal *= 1.5;
        w.world_hook *= 1.25;
        w.compress *= 1.1;
        w.daily_echo *= 0.6;
        w.anti_rush *= 0.9;
        w.solo_spark *= 0.9;
    }

    if (cooldown > 0) {
        const factor = cooldown >= 2 ? 0.05 : 0.15;
        w.twist_plant *= factor;
        w.twist_press *= factor;
        w.twist_reveal *= factor;
        w.world_hook *= 0.8;
        w.compress *= 1.1;
        w.daily_echo *= 1.2;
    }

    if (intimacyMode === 'direct') {
        w.brake = 0;
        w.anti_rush *= 0.25;
        w.tease *= 1.3;
        w.daily_echo *= 1.1;
    } else if (intimacyMode === 'slow') {
        w.brake *= 1.2;
        w.tease *= 1.1;
        w.anti_rush *= 1.1;
    }

    // Likes gently tilt the draw toward matching beat categories; singular
    // dislikes are deliberately not fed into this local cue-selection tilt.
    const tilt = getTasteTilt(likes, tastePolicy);
    for (const cat of ['tease', 'compress', 'brake', 'anti_rush', 'daily_echo', 'solo_spark', 'world_hook']) {
        w[cat] *= tilt[cat] ?? 1;
    }
    w.twist_plant *= tilt.twist ?? 1;
    w.twist_press *= tilt.twist ?? 1;
    w.twist_reveal *= tilt.twist ?? 1;

    for (const k of Object.keys(w)) w[k] = Math.max(0, w[k]);
    return w;
}

function weightedPick(weights, rng) {
    const entries = Object.entries(weights).filter(([, w]) => w > 0);
    const total = entries.reduce((s, [, w]) => s + w, 0);
    if (!entries.length || !(total > 0)) return null;
    const f = Math.min(0.999999999, Math.max(0, Number(rng()) || 0));
    let cursor = f * total;
    for (const [key, weight] of entries) {
        cursor -= weight;
        if (cursor < 0) return key;
    }
    return entries[entries.length - 1][0];
}

/**
 * Draw a filled cue from the dynamic distribution. Brake is never returned in
 * "direct" mode; world_hook is never returned in solo focus.
 */
export function drawWeightedCue({ hot = null, settings = {}, focus = null, stage = null, rng = Math.random, vars = {}, likes = [], tastePolicy = null } = {}) {
    const s = normalizeSettings(settings || {});
    const effectiveFocus = focus || (s.castFocusMode === 'auto' ? (hot?.castFocus || 'solo') : s.castFocusMode);
    const cooldown = Number(hot?.pace?.cooldown || 0);
    const weights = getTemplateWeights({
        storyMode: s.storyMode,
        cooldown,
        intimacyMode: s.intimacyMode,
        focus: effectiveFocus === 'solo' ? 'solo' : 'ensemble',
        likes,
        tastePolicy,
    });
    if (s.intimacyMode === 'direct') weights.brake = 0;
    if (effectiveFocus === 'solo') weights.world_hook = 0;

    let key = stage ? `twist_${stage}` : weightedPick(weights, rng);
    if (!key) key = 'tease';
    if (key === 'brake' && s.intimacyMode === 'direct') key = 'tease';
    if (key === 'world_hook' && effectiveFocus === 'solo') key = 'solo_spark';
    let cat;
    let twistStage = null;
    if (key.startsWith('twist_')) {
        cat = 'twist';
        twistStage = key.slice('twist_'.length);
    } else {
        cat = key;
    }
    const chosen = drawTemplate(cat, { stage: twistStage, rng, vars });
    if (!chosen) return null;
    return { ...chosen, weightKey: key, focus: effectiveFocus };
}

/* ------------------------------------------------------------------ */
/* Fallback Galgame choices                                            */
/* ------------------------------------------------------------------ */

const FALLBACK_CHOICE_SEEDS = Object.freeze([
    {
        label: '顺话头接住', tone: 'probe', text: '我顺着话头问回去：“你刚才那句，是认真的？”',
        check: { domain: 'social', label: '试探', dc: 55, stakes: '能否问出对方真话' },
        modes: ['plot', 'tease'],
    },
    {
        label: '把话挑明', tone: 'bold', text: '我把话挑明：“你到底在躲什么？说清楚。”',
        check: { domain: 'social', label: '逼问', dc: 60, stakes: '能否逼出答案' },
        modes: ['plot'],
    },
    {
        label: '只做不退', tone: 'soft', text: '我没接话，只把桌上的杯子往你那边推了推，等你自己开口。',
        check: null, modes: ['daily', 'tease'],
    },
    {
        label: '往前半步', tone: 'bold', text: '我走近半步停在你面前：“看着我，再说一遍。”',
        check: { domain: 'escalate', label: '逼近', dc: 60, stakes: '能否越过这一步' },
        modes: ['tease', 'plot'],
    },
    {
        label: '退开半步', tone: 'retreat', text: '我退开半步，把话题岔开：“先喝口水，慢慢说。”',
        check: null, modes: ['daily', 'plot', 'tease'],
    },
    {
        label: '动手帮忙', tone: 'soft', text: '我伸手接过你手里的东西：“我来，你歇会儿。”',
        check: { domain: 'bond', label: '示好', dc: 50, stakes: '能否让对方卸下一点防备' },
        modes: ['daily', 'plot'],
    },
    {
        label: '翻旧账逗你', tone: 'probe', text: '我提起{memory}那件事，故意逗你：“这次打算怎么赔？”',
        check: null, modes: ['daily', 'tease'],
    },
    {
        label: '不请自来', tone: 'intimate', text: '我没有退，抬手把你领口那一点褶皱抚平：“那就不说。”',
        check: { domain: 'escalate', label: '靠近', dc: 60, stakes: '能否让距离再近一步' },
        modes: ['tease', 'plot'],
    },
    {
        label: '先听你说', tone: 'soft', text: '我拉开椅子坐下：“你先说，我听着。”',
        check: null, modes: ['daily', 'plot'],
    },
    {
        label: '递个话头', tone: 'probe', text: '我把{prop}放到我们中间：“从这件东西说起，怎么样？”',
        check: { domain: 'social', label: '套话', dc: 50, stakes: '能否让对方主动开口' },
        modes: ['plot', 'tease', 'daily'],
    },
]);

function focusCastName(hot) {
    const entries = Object.entries(hot?.cast || {});
    if (!entries.length) return '';
    const rank = { commit: 4, crack: 3, tangle: 2, probe: 1, guarded: 0 };
    entries.sort((a, b) => ((rank[b[1].rel] ?? 0) - (rank[a[1].rel] ?? 0)) || ((b[1].aff ?? 0) - (a[1].aff ?? 0)));
    return entries[0][0];
}

/**
 * Locally synthesized 3-4 safe choices, used when the background director has
 * not returned choices or degraded. No hidden data is read into visible text.
 */
export function drawFallbackChoices({ hot = null, settings = {}, rng = Math.random, count = 4 } = {}) {
    const s = normalizeSettings(settings || {});
    const target = focusCastName(hot);
    const actor = target || '对方';
    const memory = hot?.cast?.[target]?.memo?.[0] || '上次';
    const prop = '桌上的杯子';
    const pool = FALLBACK_CHOICE_SEEDS.filter((seed) => seed.modes.includes(s.storyMode) || s.storyMode === 'daily');
    // Pick without replacement starting at a deterministic offset. This keeps
    // fallback output varied even with a constant test RNG.
    const start = Math.floor(Math.min(0.999999, Math.max(0, Number(rng()) || 0)) * pool.length);
    const ordered = pool.slice(start).concat(pool.slice(0, start));
    const max = Math.max(3, Math.min(4, count));
    const usedLabels = new Set();
    const chosen = [];
    for (const seed of ordered) {
        if (chosen.length >= max) break;
        if (!seed || usedLabels.has(seed.label)) continue;
        usedLabels.add(seed.label);
        const text = seed.text.replace(/\{memory\}/g, memory).replace(/\{prop\}/g, prop).replace(/\{actor\}/g, actor);
        const check = s.diceMode === 'off' || !seed.check ? null : {
            ...seed.check,
            enabled: true,
            target: seed.check.domain === 'external' ? '' : target,
        };
        const normalized = normalizeChoice({
            id: `fallback_${chosen.length + 1}`,
            label: seed.label,
            text,
            tone: seed.tone,
            check,
        }, chosen.length);
        if (normalized) chosen.push(normalized);
    }
    if (chosen.length < 3) {
        // pool may be mode-filtered; top up from the full seed list without repeats.
        for (const seed of FALLBACK_CHOICE_SEEDS) {
            if (chosen.length >= 3) break;
            if (usedLabels.has(seed.label)) continue;
            usedLabels.add(seed.label);
            const text = seed.text.replace(/\{memory\}/g, memory).replace(/\{prop\}/g, prop).replace(/\{actor\}/g, actor);
            const check = s.diceMode === 'off' || !seed.check ? null : { ...seed.check, enabled: true, target: seed.check.domain === 'external' ? '' : target };
            const normalized = normalizeChoice({ id: `fallback_${chosen.length + 1}`, label: seed.label, text, tone: seed.tone, check }, chosen.length);
            if (normalized) chosen.push(normalized);
        }
    }
    return chosen;
}
