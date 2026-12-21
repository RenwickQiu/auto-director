/**
 * AutoDirector UI — vanilla DOM + scoped CSS. No framework, no auto-open.
 * Renders three lightweight pieces:
 *   1. tiny corner orb (tension + heat arcs) + dark glass drawer;
 *   2. Galgame choice capsule bar above #send_textarea (never auto-sends);
 *   3. transient local roll strip (real JS d100 result only).
 */
import * as adapter from './adapter.js';
import { STAGE_LABELS, THREAD_STAGES } from './schema.js';
import { PREFERENCE_CATEGORIES, PREFERENCE_LABELS, PERSPECTIVE_LABELS } from './taste.js';
import { previewCheckBadge, DICE_DOMAIN_LABEL, outcomeLabel } from './dice.js';

const ACT_LABELS = ['第一幕', '第二幕', '第三幕', '第四幕'];
const CAT_LABELS = { main: '主线', bond: '羁绊', world: '外部', daily: '日常', solo: '单人' };
const OP_LABELS = { update: '修改', add: '新增', remove: '删除' };
const ROADMAP_STATUS_LABELS = { past: '已发生', current: '进行中', forecast: '预测延伸' };
const STORY_TONE_LABELS = { auto: '随原卡与学习自动匹配', daily: '日常', twist: '暗流反转', chaos: '高压混乱' };
const ROMANCE_PACE_LABELS = { auto: '随原卡与学习自动匹配', slow: '慢炖', balanced: '均衡', direct: '直球' };
const TARGET_LABELS = {
    authorIntent: '原卡主题', l0: '主线', l1: '阶段节点', l2: '当前段节点', roadmap: '路线站点', event: '事件牌', cast: '角色', voice: '声线',
    thread: '暗线', wish: '愿望',
};

function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function lines(value) {
    return String(value ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

function fmtPatchValue(value) {
    if (value === null || value === undefined) return '（无）';
    if (typeof value === 'string') return value;
    try { return JSON.stringify(value, null, 2); } catch { return String(value); }
}

function clampPercent(value) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
}

function outcomeClass(outcome) {
    return ['crit', 'success', 'partial', 'fail'].includes(outcome) ? outcome : 'success';
}

export function createUI(controller) {
    return new AutoDirectorUI(controller);
}

class AutoDirectorUI {
    constructor(controller) {
        this.controller = controller;
        this.view = controller.getView();
        this.root = null;
        this.orb = null;
        this.drawer = null;
        this.dock = null;
        this.choicebar = null;
        this.rollbar = null;
        this.dockRetryTimer = null;
        this.dockRetryCount = 0;
        this.rollInterval = null;
        this.rollTimer = null;
        this.rollHideTimer = null;
        this.unsubscribe = null;
        this.local = {
            open: false,
            tab: 'roadmap',
            authorOpen: false,
            eventsOpen: false,
            choicesCollapsed: false,
            directorDraft: '',
            tasteScope: 'card',
            changeOpen: false,
            roadmapLine: 'all',
            roadmapOpenId: null,
            roadmapEditId: null,
        };
        this.drafts = {};
        this._onRootClick = this._onRootClick.bind(this);
        this._onDockClick = this._onDockClick.bind(this);
        this._onInput = this._onInput.bind(this);
        this._onChange = this._onChange.bind(this);
        this._onKeyDown = this._onKeyDown.bind(this);
    }

    /* ------------------------------------------------------------ */
    /* Mount                                                        */
    /* ------------------------------------------------------------ */

    mount() {
        if (this.root) return;
        this.root = document.createElement('div');
        this.root.id = 'ad-root';
        this.root.className = 'ad-root';
        this.root.innerHTML = `<button type="button" class="ad-orb" aria-expanded="false" aria-label="打开 AutoDirector"></button><section class="ad-drawer" hidden></section>`;
        document.body.appendChild(this.root);
        this.orb = this.root.querySelector('.ad-orb');
        this.drawer = this.root.querySelector('.ad-drawer');
        this.root.addEventListener('click', this._onRootClick);
        this.root.addEventListener('input', this._onInput);
        this.root.addEventListener('change', this._onChange);
        document.addEventListener('keydown', this._onKeyDown, true);
        this._mountDock();
        this.unsubscribe = this.controller.subscribe((view) => this.applyView(view));
        this.applyView(this.controller.getView());
    }

    _mountDock() {
        if (!this.dock) {
            const dock = document.createElement('div');
            dock.id = 'ad-input-dock';
            dock.className = 'ad-dock';
            dock.innerHTML = `<div class="ad-rollbar" role="status" aria-live="polite">
                <div class="ad-roll-main"><span class="ad-roll-die">d100</span><span class="ad-roll-number">00</span><span class="ad-roll-meta"></span><span class="ad-roll-outcome"></span></div>
                <button type="button" class="ad-roll-close" data-ad-action="close-roll" aria-label="关闭骰点提示">×</button>
            </div><div class="ad-choicebar"></div>`;
            this.dock = dock;
            this.choicebar = dock.querySelector('.ad-choicebar');
            this.rollbar = dock.querySelector('.ad-rollbar');
            dock.addEventListener('click', this._onDockClick);
        }
        const ok = adapter.mountInputDock(this.dock);
        if (ok) {
            this.dockRetryCount = 0;
            if (this.dockRetryTimer) {
                clearInterval(this.dockRetryTimer);
                this.dockRetryTimer = null;
            }
        } else {
            this.scheduleDockRetry();
        }
        return ok;
    }

    scheduleDockRetry() {
        if (this.dockRetryTimer) return;
        this.dockRetryTimer = setInterval(() => {
            this.dockRetryCount++;
            const ok = this._mountDock();
            if (ok || this.dockRetryCount > 20) {
                clearInterval(this.dockRetryTimer);
                this.dockRetryTimer = null;
            }
        }, 600);
    }

    applyView(view) {
        this.view = view;
        this._renderOrb();
        if (this.local.open) this._renderDrawer();
        this._renderDock();
        if (this.root) this.root.querySelector('.ad-drawer').hidden = !this.local.open;
    }

    /* ------------------------------------------------------------ */
    /* Orb                                                          */
    /* ------------------------------------------------------------ */

    _renderOrb() {
        if (!this.orb) return;
        const { hot, settings, busyKind } = this.view;
        const tension = clampPercent(hot.pace.tension);
        const heat = clampPercent(hot.pace.heat);
        const busy = !!busyKind;
        const title = `AutoDirector · 张力 ${Math.round(tension)} · 暧昧温度 ${Math.round(heat)}${busy ? ' · 编排中' : ''}`;
        this.orb.title = title;
        this.orb.setAttribute('aria-expanded', this.local.open ? 'true' : 'false');
        this.orb.classList.toggle('ad-is-open', this.local.open);
        this.orb.classList.toggle('ad-is-busy', busy);
        this.orb.classList.toggle('ad-is-paused', !settings.enabled);
        this.orb.innerHTML = `<svg viewBox="0 0 48 48" aria-hidden="true">
            <circle cx="24" cy="24" r="20" class="ad-orb-track" pathLength="100"></circle>
            <circle cx="24" cy="24" r="20" class="ad-orb-tension" pathLength="100" stroke-dasharray="${tension} 100" transform="rotate(-90 24 24)"></circle>
            <circle cx="24" cy="24" r="15" class="ad-orb-track" pathLength="100"></circle>
            <circle cx="24" cy="24" r="15" class="ad-orb-heat" pathLength="100" stroke-dasharray="${heat} 100" transform="rotate(-90 24 24)"></circle>
        </svg><span class="ad-orb-core" aria-hidden="true"></span>`;
    }

    setOpen(open) {
        this.local.open = !!open;
        if (this.drawer) this.drawer.hidden = !this.local.open;
        this._renderOrb();
        if (this.local.open) this._renderDrawer();
        else this._renderDock();
    }

    /* ------------------------------------------------------------ */
    /* Option bar + roll strip                                      */
    /* ------------------------------------------------------------ */

    _renderDock() {
        if (!this.dock) {
            if (document.body) this._mountDock();
            return;
        }
        if (!this.dock.isConnected) {
            const ok = adapter.mountInputDock(this.dock);
            if (!ok) this.scheduleDockRetry();
        }
        const { settings, hot, pendingChoiceId, skipNextRoll } = this.view;
        if (this.choicebar) {
            this.choicebar.style.display = settings.showChoicesBar ? '' : 'none';
            if (settings.showChoicesBar) this.choicebar.innerHTML = this._choiceBarHtml(hot, pendingChoiceId, skipNextRoll);
        }
    }

    _choiceBarHtml(hot, pendingChoiceId, _skipNextRoll) {
        const choices = Array.isArray(hot.choices) ? hot.choices : [];
        // Optional short action hints only: no percentages, no skip-roll noise,
        // no collapse controls. Clicking fills the draft and never auto-sends.
        const capsules = choices.map((choice) => `<button type="button" class="ad-choice ${pendingChoiceId === choice.id ? 'ad-is-selected' : ''}" data-ad-choice="${esc(choice.id)}" title="${esc(choice.text)}" aria-pressed="${pendingChoiceId === choice.id ? 'true' : 'false'}"><span class="ad-choice-label">${esc(choice.label)}</span></button>`).join('');
        return `<div class="ad-choice-row"><div class="ad-choices" role="group" aria-label="可选动作提示">${capsules}</div></div>`;
    }

    _onDockClick(event) {
        const choiceBtn = event.target.closest('[data-ad-choice]');
        if (choiceBtn) {
            event.preventDefault();
            this.controller.pickChoice(choiceBtn.getAttribute('data-ad-choice'));
            return;
        }
        const actionBtn = event.target.closest('[data-ad-action]');
        if (!actionBtn) return;
        const action = actionBtn.getAttribute('data-ad-action');
        if (action === 'toggle-skip') {
            this.controller.toggleSkipRoll();
        } else if (action === 'toggle-collapse') {
            this.local.choicesCollapsed = !this.local.choicesCollapsed;
            this._renderDock();
        } else if (action === 'cancel-pending') {
            this.controller.cancelPendingCheck();
        } else if (action === 'close-roll') {
            this.hideRoll();
        }
    }

    showRoll(roll, { animate = true } = {}) {
        if (!this.rollbar || !roll) return;
        if (this.view.settings.diceNotify !== 'pop') return;
        this._clearRollTimers();
        const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const shouldAnimate = animate !== false && !reduce;
        const numberEl = this.rollbar.querySelector('.ad-roll-number');
        const metaEl = this.rollbar.querySelector('.ad-roll-meta');
        const outcomeEl = this.rollbar.querySelector('.ad-roll-outcome');
        this.rollbar.classList.remove('ad-roll-crit', 'ad-roll-success', 'ad-roll-partial', 'ad-roll-fail');
        this.rollbar.classList.add('ad-is-visible');
        metaEl.textContent = `成功率 ${roll.chance}%${roll.autoPass ? ' · 稳过' : ''} · ${roll.label || DICE_DOMAIN_LABEL[roll.domain] || '判定'}`;
        outcomeEl.textContent = shouldAnimate ? '…' : `${outcomeLabel(roll.outcome)}${roll.autoPass ? ' · 稳过' : ''}`;
        outcomeEl.classList.toggle('ad-is-auto', !!roll.autoPass);
        if (shouldAnimate) {
            this.rollbar.classList.add('ad-is-rolling');
            numberEl.textContent = String(1 + Math.floor(Math.random() * 100)).padStart(2, '0');
            this.rollInterval = setInterval(() => {
                if (numberEl) numberEl.textContent = String(1 + Math.floor(Math.random() * 100)).padStart(2, '0');
            }, 55);
            this.rollTimer = setTimeout(() => {
                this._clearRollTimers();
                this.rollbar.classList.remove('ad-is-rolling');
                this.rollbar.classList.add(`ad-roll-${outcomeClass(roll.outcome)}`);
                numberEl.textContent = String(roll.roll).padStart(2, '0');
                outcomeEl.textContent = `${outcomeLabel(roll.outcome)}${roll.autoPass ? ' · 稳过' : ''}`;
                this.rollHideTimer = setTimeout(() => this.hideRoll(), 1800);
            }, 480);
        } else {
            this.rollbar.classList.remove('ad-is-rolling');
            this.rollbar.classList.add(`ad-roll-${outcomeClass(roll.outcome)}`);
            numberEl.textContent = String(roll.roll).padStart(2, '0');
            this.rollHideTimer = setTimeout(() => this.hideRoll(), 1800);
        }
    }

    _clearRollTimers() {
        if (this.rollInterval) { clearInterval(this.rollInterval); this.rollInterval = null; }
        if (this.rollTimer) { clearTimeout(this.rollTimer); this.rollTimer = null; }
        if (this.rollHideTimer) { clearTimeout(this.rollHideTimer); this.rollHideTimer = null; }
    }

    hideRoll() {
        this._clearRollTimers();
        if (this.rollbar) {
            this.rollbar.classList.remove('ad-is-visible', 'ad-is-rolling');
        }
    }

    /* ------------------------------------------------------------ */
    /* Drawer rendering                                             */
    /* ------------------------------------------------------------ */

    _renderDrawer() {
        if (!this.drawer) return;
        const active = document.activeElement;
        const focusKey = active && active.getAttribute ? active.getAttribute('data-ad-focus') : null;
        let selStart = null;
        let selEnd = null;
        if (focusKey && typeof active.selectionStart === 'number') {
            try { selStart = active.selectionStart; selEnd = active.selectionEnd; } catch { /* noop */ }
        }
        const content = this.drawer.querySelector('.ad-content');
        const scrollTop = content ? content.scrollTop : 0;
        this.drawer.innerHTML = this._drawerHtml();
        const newContent = this.drawer.querySelector('.ad-content');
        if (newContent) newContent.scrollTop = scrollTop;
        if (focusKey) {
            const target = [...this.drawer.querySelectorAll('[data-ad-focus]')].find((el) => el.getAttribute('data-ad-focus') === focusKey);
            if (target) {
                try {
                    target.focus({ preventScroll: true });
                    if (selStart !== null && typeof target.setSelectionRange === 'function') target.setSelectionRange(selStart, selEnd);
                } catch { /* noop */ }
            }
        }
    }

    _fieldValue(key, base) {
        return Object.prototype.hasOwnProperty.call(this.drafts, key) ? this.drafts[key] : (base ?? '');
    }

    _seg(action, current, options, disabled = false) {
        return options.map((o) => `<button type="button" class="ad-seg-btn ${current === o.value ? 'ad-is-active' : ''}" data-ad-action="${action}" data-ad-value="${esc(o.value)}" ${disabled ? 'disabled' : ''} aria-pressed="${current === o.value ? 'true' : 'false'}">${esc(o.label)}</button>`).join('');
    }

    _drawerHtml() {
        const { settings, hot, cold, view = null } = this.view;
        void view;
        const busy = !!this.view.busyKind;
        const deepBusy = this.view.busyKind === 'deep';
        const dis = busy ? 'disabled' : '';
        const blur = settings.spoilerBlur ? 'ad-blurred' : '';
        const statusText = this.view.busyKind === 'deep' ? '精读原卡与世界书…'
            : this.view.busyKind === 'combined' ? '后台合体编剧…'
                : this.view.busyKind === 'replan' ? '重算大纲…'
                    : this.view.busyKind === 'events' ? '补充事件牌…'
                        : this.view.busyKind === 'reroll' ? '单换 L1 节点…'
                            : this.view.status?.text || '就绪';
        const header = `<header class="ad-header">
            <div class="ad-brand"><span class="ad-brand-mark" aria-hidden="true">AD</span><div class="ad-brand-text"><strong>AutoDirector</strong><span class="ad-status ${this.view.status?.kind === 'warn' ? 'ad-is-warn' : ''}">${esc(statusText)}</span></div></div>
            <div class="ad-header-actions">
                <button type="button" class="ad-icon-btn ${settings.enabled ? 'ad-is-on' : ''}" data-ad-action="toggle-enabled" title="${settings.enabled ? '暂停 AutoDirector' : '启用 AutoDirector'}" aria-pressed="${settings.enabled ? 'true' : 'false'}">${settings.enabled ? '开' : '停'}</button>
                <button type="button" class="ad-icon-btn" data-ad-action="close-drawer" title="收起" aria-label="收起抽屉">×</button>
            </div>
        </header>`;

        const quick = `<section class="ad-quick">
            <input type="text" class="ad-input ad-wish" data-ad-field="wish" data-ad-focus="wish" value="${esc(this._fieldValue('wish', hot.wish))}" maxlength="120" placeholder="许个愿：别太快收心 / 多来点修罗场 / 把某配角写走…" autocomplete="off" aria-label="本轮短期愿望">
            <div class="ad-quick-grid">
                <div class="ad-seg-group"><span class="ad-seg-title">剧情倾向</span><div class="ad-seg">${this._seg('set-story', settings.storyMode, [{ value: 'daily', label: '日常' }, { value: 'plot', label: '暗流' }, { value: 'tease', label: '暧昧' }])}</div></div>
                <div class="ad-seg-group"><span class="ad-seg-title">亲密收放</span><div class="ad-seg">${this._seg('set-intimacy', settings.intimacyMode, [{ value: 'slow', label: '慢炖' }, { value: 'balanced', label: '暗撩' }, { value: 'direct', label: '直球' }])}</div></div>
                <div class="ad-seg-group"><span class="ad-seg-title">角色焦点</span><div class="ad-seg">${this._seg('set-focus', settings.castFocusMode, [{ value: 'auto', label: '自动' }, { value: 'solo', label: '单核' }, { value: 'ensemble', label: '群像' }])}</div></div>
            </div>
            <div class="ad-actions">
                <button type="button" class="ad-btn" data-ad-action="fast-forward" ${dis} title="保留 threads，在下一拍用本地压缩模具快进">快进这段</button>
                <button type="button" class="ad-btn" data-ad-action="change-direction" ${dis} title="清空 queue 并立即重算后续大纲">换个走向</button>
                <button type="button" class="ad-btn ${settings.autoPlay ? 'ad-is-on' : ''}" data-ad-action="toggle-autoplay" aria-pressed="${settings.autoPlay ? 'true' : 'false'}" title="自动继续下一轮；stop 或达到 ${this.view.maxAutoTurns} 轮上限会停下">连播 ${settings.autoPlay ? '开' : '关'}</button>
                ${this.view.busyKind ? `<span class="ad-quick-note">${esc(this.view.busyKind === 'deep' ? '精读中' : '后台编排中')}</span>` : ''}
            </div>
            ${this.local.changeOpen ? `<div class="ad-change-row">
                <input type="text" class="ad-input" data-ad-field="changeReason" data-ad-focus="changeReason" maxlength="120" value="${esc(this._fieldValue('changeReason', this.local.changeReason || ''))}" placeholder="换个走向的原因（可选；填了会记入口味本，不填就直接换）" autocomplete="off" aria-label="换个走向的原因">
                <button type="button" class="ad-btn" data-ad-action="confirm-change" ${dis}>确认换向</button>
                <button type="button" class="ad-btn ad-btn-quiet" data-ad-action="cancel-change">取消</button>
            </div>` : ''}
        </section>`;

        const tabs = `<nav class="ad-tabs" role="tablist" aria-label="AutoDirector 面板">
            ${[['roadmap', '路线图'], ['director', '导演对话'], ['taste', '偏好学习'], ['settings', '设置']].map(([id, label]) => `<button type="button" role="tab" class="ad-tab ${this.local.tab === id ? 'ad-is-active' : ''}" aria-selected="${this.local.tab === id ? 'true' : 'false'}" data-ad-action="set-tab" data-tab="${id}">${label}</button>`).join('')}
        </nav>`;

        let pane;
        if (this.local.tab === 'director') pane = this._directorHtml();
        else if (this.local.tab === 'taste') pane = this._preferenceHtml();
        else if (this.local.tab === 'settings') pane = this._settingsHtml();
        else pane = this._roadmapHtml();

        return `${header}${tabs}<div class="ad-content" role="tabpanel">${pane}</div>`;
    }

    _outlineHtml(dis, deepBusy, blur) {
        const { hot, cold, settings } = this.view;
        const ai = hot.arc.authorIntent;
        const sb = cold.storyBible;
        const aiLocked = ai.locked;
        const aiRO = aiLocked ? 'readonly' : '';
        const authorOpen = this.local.authorOpen;
        const eventsOpen = this.local.eventsOpen;
        const busy = !!this.view.busyKind;

        const authorBlock = `<section class="ad-card ad-author-card">
            <div class="ad-card-head">
                <button type="button" class="ad-card-toggle" data-ad-action="toggle-author" aria-expanded="${authorOpen ? 'true' : 'false'}"><span class="ad-card-title">原卡作者意图</span><span class="ad-card-sub">${esc(aiLocked ? '已锁定 · 不会被 LLM 改写' : (cold.storyBible?.fallback ? '本地兜底 · 建议重新精读' : '作者本意优先'))}</span><span class="ad-caret">${authorOpen ? '▾' : '▸'}</span></button>
                ${aiLocked ? `<span class="ad-pill ad-is-lock">锁定</span>` : ''}
                <button type="button" class="ad-mini" data-ad-action="reread-card" ${dis} title="重新读取完整角色卡与叙事类世界书；刷新作者意图与卡面声线，不重置已发生关系">重读原卡</button>
            </div>
            ${authorOpen ? `<div class="ad-card-body">
                <label class="ad-label">核心主线（作者最想让玩家体验什么）</label>
                <textarea class="ad-input ${blur}" data-ad-field="author-premise" data-ad-focus="author-premise" rows="2" maxlength="80" ${aiRO} placeholder="贴合原卡的作者本意">${esc(this._fieldValue('author-premise', ai.premise))}</textarea>
                <label class="ad-label">基调关键词</label>
                <input type="text" class="ad-input ${blur}" data-ad-field="author-tone" data-ad-focus="author-tone" maxlength="40" ${aiRO} value="${esc(this._fieldValue('author-tone', ai.tone))}" placeholder="微悬疑甜虐 / 市井烟火 / 暗流压抑">
                <label class="ad-label">原卡已埋钩子（一行一条）</label>
                <textarea class="ad-input ${blur}" data-ad-field="author-seeds" data-ad-focus="author-seeds" rows="3" ${aiRO} placeholder="从开场白、creator_notes、世界书里直接挖出的未解钩子">${esc(this._fieldValue('author-seeds', (ai.hookSeeds || []).join('\n')))}</textarea>
                ${sb ? `<p class="ad-hint">世界核心：${esc((sb.coreRules || []).slice(0, 4).join('；') || '（未提取）')}</p>` : '<p class="ad-hint">尚未完成开局精读。默认零操作；首轮回复后会后台精读一次。</p>'}
                ${sb?.fallback ? '<p class="ad-warning">上次后台精读失败，当前是本地兜底。点击下方按钮可重新精读原卡与完整世界书（不改已发生事实）。</p>' : ''}
                <div class="ad-inline-actions">
                    <button type="button" class="ad-btn" data-ad-action="reread-card" ${dis}>重新精读原卡与世界书</button>
                    <button type="button" class="ad-btn ad-btn-quiet" data-ad-action="toggle-author-lock">${aiLocked ? '解锁作者意图' : '锁定作者意图'}</button>
                </div>
            </div>` : ''}
        </section>`;

        const l1Cards = hot.arc.l1.length ? hot.arc.l1.map((node) => {
            const actLabel = ACT_LABELS[Math.max(0, Math.min(3, (node.act || 1) - 1))];
            const lockedRO = node.locked ? 'readonly' : '';
            return `<article class="ad-l1-card ${node.locked ? 'ad-is-locked' : ''} ${node.stale ? 'ad-is-stale' : ''}">
                <div class="ad-l1-head">
                    <span class="ad-act-badge">${actLabel}</span>
                    <span class="ad-node-id">${esc(node.id)}</span>
                    ${node.done ? '<span class="ad-pill ad-is-done">已完成</span>' : ''}
                    ${node.locked ? '<span class="ad-pill ad-is-lock">锁定</span>' : ''}
                    ${node.stale ? `<button type="button" class="ad-stale-btn" data-ad-action="align-l1" data-ad-id="${esc(node.id)}" ${dis} title="可能和前面的改动冲突，点我对齐">● 可能冲突，点我对齐</button>` : ''}
                    <span class="ad-l1-tools">
                        <button type="button" class="ad-mini" data-ad-action="reroll-l1" data-ad-id="${esc(node.id)}" ${(node.locked || busy) ? 'disabled' : ''} title="只重写这一张卡片">单换</button>
                        <button type="button" class="ad-mini" data-ad-action="lock-l1" data-ad-id="${esc(node.id)}" title="${node.locked ? '解锁' : '锁定（LLM 不得覆盖）'}">${node.locked ? '解锁' : '锁定'}</button>
                    </span>
                </div>
                <textarea class="ad-input ${blur}" data-ad-field="l1-goal" data-ad-focus="l1-${esc(node.id)}" data-ad-id="${esc(node.id)}" rows="2" maxlength="120" ${lockedRO} placeholder="这一幕的不可逆目标">${esc(this._fieldValue(`l1-${node.id}`, node.goal))}</textarea>
            </article>`;
        }).join('') : '<p class="ad-empty">尚无 L1。完成开局精读或重算大纲后会出现四幕时间轴。</p>';

        const l2Rows = hot.arc.l2.length ? hot.arc.l2.map((node) => `<div class="ad-l2-row">
                <label class="ad-check ad-l2-done"><input type="checkbox" data-ad-action="done-l2" data-ad-id="${esc(node.id)}" ${node.done ? 'checked' : ''} ${node.locked ? 'disabled' : ''} aria-label="标记 L2 完成"></label>
                <input type="text" class="ad-input ${blur}" data-ad-field="l2-text" data-ad-focus="l2-${esc(node.id)}" data-ad-id="${esc(node.id)}" maxlength="100" value="${esc(this._fieldValue(`l2-${node.id}`, node.text))}" ${node.locked ? 'readonly' : ''} placeholder="当前幕的展开节点">
                <button type="button" class="ad-mini" data-ad-action="lock-l2" data-ad-id="${esc(node.id)}" title="${node.locked ? '解锁 L2' : '锁定 L2'}">${node.locked ? '解锁' : '锁定'}</button>
            </div>`).join('') : '<p class="ad-empty">当前幕还没有展开节点。换幕后会自动按需生成。</p>';

        const deck = cold.eventDeck || [];
        const unused = deck.filter((c) => !c.used);
        const counts = { main: 0, bond: 0, world: 0, daily: 0, solo: 0 };
        for (const c of unused) counts[c.cat] = (counts[c.cat] || 0) + 1;
        const deckPreview = unused.slice(0, 14).map((c) => `<li class="ad-deck-item"><span class="ad-tag">${esc(CAT_LABELS[c.cat] || c.cat)}</span><span class="ad-tag ad-is-ghost">幕 ${esc((c.act || []).join('/'))}</span>${esc(c.hook)}</li>`).join('');
        const eventsBlock = `<section class="ad-card ad-events-card">
            <div class="ad-card-head">
                <button type="button" class="ad-card-toggle" data-ad-action="toggle-events" aria-expanded="${eventsOpen ? 'true' : 'false'}"><span class="ad-card-title">事件牌堆 eventDeck</span><span class="ad-card-sub">未用 ${unused.length} / 共 ${deck.length}</span><span class="ad-caret">${eventsOpen ? '▾' : '▸'}</span></button>
                <button type="button" class="ad-mini" data-ad-action="refill-events" ${dis} title="只补 4~6 张牌，不额外做规划/审查">补牌</button>
            </div>
            ${eventsOpen ? `<div class="ad-card-body">
                <div class="ad-deck-counts">${Object.entries(CAT_LABELS).filter(([cat]) => ['main', 'bond', 'world', 'daily', 'solo'].includes(cat)).map(([cat, label]) => `<span class="ad-deck-count ${counts[cat] < 5 && cat !== 'world' ? 'ad-is-low' : ''}">${label} ${counts[cat]}</span>`).join('')}</div>
                ${deterministicList(deckPreview, '<p class="ad-empty">牌堆是空的。点“补牌”或重算大纲。</p>')}
                <p class="ad-hint">每类未用牌低于 5 张时，合体编剧会在同一次响应里顺带补 4~6 张；不会为此多发一轮请求。</p>
            </div>` : ''}
        </section>`;

        return `<section class="ad-pane ad-pane-outline">
            <div class="ad-row-between">
                <label class="ad-check"><input type="checkbox" data-ad-toggle="spoilerBlur" ${settings.spoilerBlur ? 'checked' : ''}><span>防剧透毛玻璃</span></label>
                <span class="ad-hint">当前第 ${hot.arc.act} 幕 · doom ${hot.arc.doom}</span>
            </div>
            ${authorBlock}
            ${this._customFitCardHtml('outline', dis)}
            <section class="ad-card">
                <div class="ad-card-head"><span class="ad-card-title">L0 · 核心矛盾</span></div>
                <input type="text" class="ad-input ${blur}" data-ad-field="l0" data-ad-focus="l0" maxlength="120" value="${esc(this._fieldValue('l0', hot.arc.l0))}" placeholder="贴合原卡的一句话核心矛盾与主线走向">
                <label class="ad-label">终局风暴（锁危机，不锁主角胜负）</label>
                <input type="text" class="ad-input ${blur}" data-ad-field="endgame" data-ad-focus="endgame" maxlength="120" value="${esc(this._fieldValue('endgame', hot.arc.endgame))}" placeholder="若主角不干预，幕后将引爆的危机或情感摊牌">
            </section>
            <section class="ad-l1-section">
                <div class="ad-section-head"><span class="ad-section-title">L1 四幕时间轴</span><span class="ad-hint">手改/单换后，后续未锁卡片自动标黄</span></div>
                <div class="ad-timeline">${l1Cards}</div>
            </section>
            <section class="ad-card">
                <div class="ad-card-head"><span class="ad-card-title">当前幕 L2 · 第 ${hot.arc.act} 幕展开</span><span class="ad-card-sub">最多 3 个</span></div>
                <div class="ad-l2-list">${l2Rows}</div>
            </section>
            ${eventsBlock}
            <div class="ad-footer-actions">
                <button type="button" class="ad-btn ad-btn-primary" data-ad-action="replan-outline" ${dis}>结合历史与记忆重算大纲</button>
                <span class="ad-hint">会读取最近 ${settings.memorySources.recentFloorsForReplan} 楼、拓展注入与勾选的总结词条；已发生事实和锁定节点不会被推翻。</span>
            </div>
        </section>`;
    }

    _roadmapHtml() {
        const { hot, cold, settings } = this.view;
        const rm = hot.roadmap || { lines: [], nodes: [] };
        const lines = rm.lines || [];
        const lineById = Object.fromEntries(lines.map((l) => [l.id, l]));
        const filter = this.local.roadmapLine || 'all';
        const allNodes = rm.nodes || [];
        const blurFuture = settings.spoilerBlur;
        const legend = [`<button type="button" class="ad-tab-mini ${filter === 'all' ? 'ad-is-active' : ''}" data-ad-action="roadmap-filter" data-value="all">全部</button>`,
            ...lines.map((l) => `<button type="button" class="ad-tab-mini ${filter === l.id ? 'ad-is-active' : ''}" data-ad-action="roadmap-filter" data-value="${esc(l.id)}"><span class="ad-line-dot" style="--ad-line-color:${esc(l.color || '#7aa8e8')}"></span>${esc(l.label)}</button>`)].join('');
        const statusLabel = ROADMAP_STATUS_LABELS;
        // True tree rendering: nodes are connected by parentId, not a flat list.
        const nodeMap = new Map(allNodes.map((n) => [n.id, n]));
        const childrenMap = new Map();
        const roots = [];
        for (const n of allNodes) {
            const parent = n.parentId && nodeMap.has(n.parentId) && n.parentId !== n.id ? n.parentId : null;
            if (parent) {
                if (!childrenMap.has(parent)) childrenMap.set(parent, []);
                childrenMap.get(parent).push(n);
            } else {
                roots.push(n);
            }
        }
        for (const list of childrenMap.values()) list.sort((a, b) => a.order - b.order);
        roots.sort((a, b) => a.order - b.order);
        const visible = new Set();
        if (filter === 'all') {
            for (const n of allNodes) visible.add(n.id);
        } else {
            for (const n of allNodes) {
                if (!(n.lineIds || []).includes(filter)) continue;
                let cur = n;
                let guard = 0;
                while (cur && guard++ < 128) {
                    visible.add(cur.id);
                    cur = cur.parentId && nodeMap.has(cur.parentId) ? nodeMap.get(cur.parentId) : null;
                }
            }
        }
        const visibleRoots = roots.filter((n) => visible.has(n.id));
        // If a filtered branch's root is outside the filter, still show its top visible node.
        for (const n of allNodes) {
            if (!visible.has(n.id)) continue;
            const p = n.parentId && nodeMap.has(n.parentId) ? nodeMap.get(n.parentId) : null;
            if (!p || !visible.has(p.id)) visibleRoots.push(n);
        }
        const uniqueRoots = [...new Map(visibleRoots.map((n) => [n.id, n])).values()].sort((a, b) => a.order - b.order);
        const renderNode = (n, depth) => {
            const isPast = n.status === 'past';
            const isOpen = this.local.roadmapOpenId === n.id;
            const isEditing = this.local.roadmapEditId === n.id;
            const dots = (n.lineIds || []).map((id) => `<span class="ad-rm-dot" style="--ad-line-color:${esc(lineById[id]?.color || '#7aa8e8')}"></span>`).join('');
            const actions = isPast ? '' : `<div class="ad-rm-actions">
                ${isEditing ? `
                    <input type="text" class="ad-input" data-ad-field="roadmap-title" data-ad-focus="roadmap-title-${esc(n.id)}" data-ad-id="${esc(n.id)}" maxlength="30" value="${esc(this._fieldValue(`roadmap-title-${n.id}`, n.title))}" placeholder="节点标题">
                    <textarea class="ad-input" data-ad-field="roadmap-spoiler" data-ad-focus="roadmap-spoiler-${esc(n.id)}" data-ad-id="${esc(n.id)}" rows="2" maxlength="80" placeholder="简短剧情摘要">${esc(this._fieldValue(`roadmap-spoiler-${n.id}`, n.spoiler || ''))}</textarea>
                    <button type="button" class="ad-mini" data-ad-action="roadmap-edit-done">完成</button>
                ` : `
                    ${n.locked ? '' : `<button type="button" class="ad-mini" data-ad-action="roadmap-edit" data-id="${esc(n.id)}">编辑</button>`}
                    ${n.status === 'forecast' && !n.locked ? `<button type="button" class="ad-mini" data-ad-action="roadmap-reroll-node" data-id="${esc(n.id)}">重骰节点</button>` : ''}
                    <button type="button" class="ad-mini" data-ad-action="roadmap-lock" data-id="${esc(n.id)}">${n.locked ? '解锁' : '锁定'}</button>
                    <button type="button" class="ad-mini" data-ad-action="roadmap-discuss" data-id="${esc(n.id)}">讨论调整</button>
                `}
            </div>`;
            const kids = (childrenMap.get(n.id) || []).filter((k) => visible.has(k.id)).sort((a, b) => a.order - b.order);
            return `<div class="ad-rm-branch" style="--ad-depth:${depth}">
                <article class="ad-rm-node ad-rm-${esc(n.status)} ${n.stale ? 'ad-is-stale' : ''} ${n.locked ? 'ad-is-locked' : ''}">
                    <div class="ad-rm-marker">${dots}</div>
                    <div class="ad-rm-body">
                        <button type="button" class="ad-rm-summary" data-ad-action="roadmap-toggle" data-id="${esc(n.id)}" aria-expanded="${isOpen ? 'true' : 'false'}">
                            <span class="ad-rm-title">${esc(n.title)}</span>
                            <span class="ad-rm-badges"><span class="ad-pill">${esc(statusLabel[n.status] || n.status)}</span>${n.origin === 'reroll' ? '<span class="ad-pill ad-is-new">已重骰</span>' : ''}${n.stale ? '<span class="ad-pill ad-is-warn">待重推</span>' : ''}${n.locked ? '<span class="ad-pill ad-is-lock">锁定</span>' : ''}</span>
                        </button>
                        <p class="ad-rm-spoiler ${blurFuture && !isPast ? 'ad-blurred' : ''}">${esc(n.spoiler || '尚未展开')}</p>
                        ${isOpen ? actions : ''}
                    </div>
                </article>
                ${kids.length ? `<div class="ad-rm-children">${kids.map((k) => renderNode(k, depth + 1)).join('')}</div>` : ''}
            </div>`;
        };
        const nodeHtml = uniqueRoots.length ? uniqueRoots.map((n) => renderNode(n, 0)).join('') : '<p class="ad-empty">路线图尚未建立。打开有游玩记录的聊天时，后台会先读取角色卡、世界书和聊天记录，再提取真正的路线树；也可以点下方“重新精读世界书”。</p>';
        const ai = hot.arc.authorIntent || {};
        const fit = hot.arc.customFit || {};
        const aiLocked = ai.locked === true;
        const fitLocked = fit.locked === true;
        const theme = `<details class="ad-details ad-theme-details">
            <summary>原卡主题与当前适配</summary>
            <div class="ad-card-body">
                <label class="ad-label">原卡核心主线与体验卖点</label>
                <textarea class="ad-input ${blurFuture ? 'ad-blurred' : ''}" data-ad-field="author-premise" data-ad-focus="author-premise" rows="2" maxlength="80" ${aiLocked ? 'readonly' : ''}>${esc(this._fieldValue('author-premise', ai.premise || ''))}</textarea>
                <label class="ad-label">原卡基调</label>
                <input type="text" class="ad-input" data-ad-field="author-tone" data-ad-focus="author-tone" maxlength="40" ${aiLocked ? 'readonly' : ''} value="${esc(this._fieldValue('author-tone', ai.tone || ''))}">
                <label class="ad-label">原卡未解钩子（一行一条）</label>
                <textarea class="ad-input" data-ad-field="author-seeds" data-ad-focus="author-seeds" rows="2" ${aiLocked ? 'readonly' : ''}>${esc(this._fieldValue('author-seeds', (ai.hookSeeds || []).join('\n')))}</textarea>
                <div class="ad-inline-actions">
                    <button type="button" class="ad-btn ad-btn-quiet" data-ad-action="toggle-author-lock">${aiLocked ? '解锁原卡主题' : '锁定原卡主题'}</button>
                    <button type="button" class="ad-btn" data-ad-action="reread-card">重新精读世界书</button>
                </div>
                <div class="ad-fit-grid">
                    ${[['tropeBlend', '题材融合'], ['pacingStyle', '节奏取舍'], ['castAngle', '角色魅力'], ['surpriseSlot', '意外留白']].map(([key, label]) => `<label class="ad-fit-field"><span>${label}</span><input type="text" class="ad-input" data-ad-field="customfit.${key}" data-ad-focus="fit-roadmap-${key}" maxlength="60" ${fitLocked ? 'readonly' : ''} value="${esc(this._fieldValue(`fit-roadmap-${key}`, fit[key] || (key === 'tropeBlend' ? fit.coreTwist || '' : '')))}" placeholder="${key === 'surpriseSlot' ? '保留 20%~30% 未知变数' : '按本卡底盘本土化'}"></label>`).join('')}
                </div>
                <div class="ad-inline-actions">
                    <button type="button" class="ad-btn ad-btn-quiet" data-ad-action="toggle-customfit-lock">${fitLocked ? '解锁当前适配' : '锁定当前适配'}</button>
                </div>
                <p class="ad-hint">优先级：原卡主题 &gt; 排除项 &gt; 已确认偏好 &gt; 自动推测偏好。未来站点默认毛玻璃遮盖，已发生站点不可修改。</p>
            </div>
        </details>`;
        return `<section class="ad-pane ad-pane-roadmap">
            <div class="ad-roadmap-head">
                <div class="ad-roadmap-filters">${legend}</div>
                <label class="ad-check"><input type="checkbox" data-ad-toggle="spoilerBlur" ${settings.spoilerBlur ? 'checked' : ''}><span>隐藏未来剧透</span></label>
                <span class="ad-inline-actions">
                    <button type="button" class="ad-btn ad-btn-small" data-ad-action="reroll-roadmap-future" ${this.view.busyKind ? 'disabled' : ''}>重骰后续</button>
                    ${cold.lastRoadmapUndo ? '<button type="button" class="ad-btn ad-btn-small ad-btn-quiet" data-ad-action="undo-roadmap">回滚</button>' : ''}
                </span>
            </div>
            <div class="ad-metro">${nodeHtml}</div>
            ${theme}
        </section>`;
    }

    _preferenceHtml() {
        const { settings, cardTaste, tasteNotice } = this.view;
        const scope = this.local.tasteScope === 'global' ? 'global' : 'card';
        const layer = scope === 'global' ? settings.globalTaste : cardTaste;
        const busy = !!this.view.tasteBusy;
        const notice = tasteNotice ? `<div class="ad-taste-notice ad-is-${esc(tasteNotice.kind || 'info')}">${esc(tasteNotice.text || '')}</div>` : '';
        const groups = PREFERENCE_CATEGORIES.map((cat) => {
            const items = Array.isArray(layer?.[cat]) ? layer[cat] : [];
            const rows = items.map((r) => {
                const tags = [];
                if (r.status === 'inferred') tags.push('<span class="ad-badge ad-is-inferred">推测</span>');
                else tags.push('<span class="ad-badge ad-is-confirmed">已确认</span>');
                tags.push(`<span class="ad-badge ad-is-perspective">${esc(PERSPECTIVE_LABELS[r.perspective] || r.perspective)}</span>`);
                if (r.polarity === 'avoid') tags.push('<span class="ad-badge ad-is-avoid">排除</span>');
                if (r.pinned) tags.push('<span class="ad-badge ad-is-pin">锁定</span>');
                return `<div class="ad-pref-item ${r.status === 'confirmed' ? 'ad-is-confirmed' : ''}">
                    <div class="ad-pref-main"><span class="ad-pref-tag">${esc(r.tag)}</span>${tags.join('')}</div>
                    ${r.note || r.evidence ? `<div class="ad-pref-note" title="${esc(r.evidence || '')}">${esc(r.note || r.evidence)}</div>` : ''}
                    <div class="ad-pref-actions">
                        ${r.status === 'inferred' ? `<button type="button" class="ad-mini" data-ad-action="confirm-pref" data-scope="${scope}" data-category="${cat}" data-id="${esc(r.id)}">确认</button>` : ''}
                        ${scope === 'card' ? `<button type="button" class="ad-mini" data-ad-action="promote-pref" data-category="${cat}" data-id="${esc(r.id)}">移至全局</button>` : ''}
                        <button type="button" class="ad-mini ${r.pinned ? 'ad-is-pin' : ''}" data-ad-action="pin-pref" data-scope="${scope}" data-category="${cat}" data-id="${esc(r.id)}">${r.pinned ? '解锁' : '锁定'}</button>
                        <button type="button" class="ad-mini" data-ad-action="delete-pref" data-scope="${scope}" data-category="${cat}" data-id="${esc(r.id)}">${r.status === 'inferred' ? '删并屏蔽' : '删除'}</button>
                    </div>
                </div>`;
            }).join('');
            return `<div class="ad-pref-group"><div class="ad-pref-group-head"><span>${esc(PREFERENCE_LABELS[cat] || cat)}</span><span class="ad-pref-count">${items.length} / ${{ tropes: 8, kinks: 10, style: 6, exclusions: 10 }[cat]}</span></div>${rows || '<p class="ad-empty-inline">暂无词条；继续聊天并反馈，系统会在证据足够时自动学习。</p>'}<div class="ad-pref-add"><input type="text" class="ad-input" data-ad-pref-input data-category="${cat}" maxlength="16" placeholder="手动添加${esc(PREFERENCE_LABELS[cat])}词条，回车确认"><button type="button" class="ad-mini" data-ad-action="add-pref" data-category="${cat}">添加</button></div></div>`;
        }).join('');
        return `<section class="ad-pane ad-pane-taste">
            <div class="ad-pref-head">
                <label class="ad-check"><input type="checkbox" data-ad-toggle="autoLearnTaste" ${settings.autoLearnTaste ? 'checked' : ''}><span>自动学习</span></label>
                <span class="ad-taste-scope">
                    <button type="button" class="ad-tab-mini ${scope === 'card' ? 'ad-is-active' : ''}" data-ad-action="set-taste-scope" data-scope="card">当前角色卡</button>
                    <button type="button" class="ad-tab-mini ${scope === 'global' ? 'ad-is-active' : ''}" data-ad-action="set-taste-scope" data-scope="global">全局通用</button>
                </span>
            </div>
            ${notice}
            <div class="ad-pref-groups">${groups}</div>
            <details class="ad-details"><summary>立即分析更新 · 备份</summary>
                <div class="ad-inline-actions">
                    <button type="button" class="ad-btn" data-ad-action="analyze-pref" ${busy ? 'disabled' : ''}>${busy ? '分析中…' : '立即分析更新'}</button>
                    <button type="button" class="ad-btn ad-btn-quiet" data-ad-action="export-taste">导出备份</button>
                    <button type="button" class="ad-btn ad-btn-quiet" data-ad-action="import-taste">导入备份</button>
                    <input type="file" accept="application/json,.json" data-ad-taste-import hidden>
                </div>
                <p class="ad-hint">自动学习只依据真实输入、主动引导、剧情实际走势与明确反馈；单轮不会贴标签，确认或锁定后的词条不会被自动覆盖或淘汰。</p>
            </details>
        </section>`;
    }

    _settingsHtml() {
        const { settings } = this.view;
        const api = settings.api || {};
        const memory = settings.memorySources || {};
        const testing = this.view.apiTest?.kind === 'testing';
        const testResult = this.view.apiTest && !testing
            ? `<div class="ad-test-result ad-test-${esc(this.view.apiTest.kind || 'unknown')}">${esc(this.view.apiTest.message || '')}</div>` : '';
        const apiForm = `<div class="ad-api-form">
            <label class="ad-label">Base URL</label>
            <input type="text" class="ad-input" data-ad-field="api.baseUrl" data-ad-focus="api.baseUrl" value="${esc(this._fieldValue('api.baseUrl', api.baseUrl))}" placeholder="https://api.deepseek.com" autocomplete="off" spellcheck="false">
            <label class="ad-label">API Key</label>
            <input type="password" class="ad-input" data-ad-field="api.apiKey" data-ad-focus="api.apiKey" value="${esc(this._fieldValue('api.apiKey', api.apiKey))}" placeholder="本地/无鉴权中转可留空" autocomplete="off">
            <div class="ad-two-col">
                <label class="ad-field-row"><span>Model</span><input type="text" class="ad-input" data-ad-field="api.model" data-ad-focus="api.model" value="${esc(this._fieldValue('api.model', api.model))}" placeholder="deepseek-chat" autocomplete="off" spellcheck="false"></label>
                <label class="ad-field-row"><span>最大字数</span><input type="number" class="ad-input" data-ad-field="api.maxTokens" data-ad-focus="api.maxTokens" min="100" max="8000" value="${esc(this._fieldValue('api.maxTokens', api.maxTokens))}"></label>
            </div>
            <div class="ad-two-col">
                <label class="ad-field-row"><span>超时（ms）</span><input type="number" class="ad-input" data-ad-field="api.timeoutMs" data-ad-focus="api.timeoutMs" min="3000" max="180000" step="1000" value="${esc(this._fieldValue('api.timeoutMs', api.timeoutMs))}"></label>
                <div class="ad-check-col">
                    <label class="ad-check"><input type="checkbox" data-ad-toggle="api.disableThinking" ${api.disableThinking ? 'checked' : ''}><span>关闭思考</span></label>
                    <label class="ad-check"><input type="checkbox" data-ad-toggle="api.streaming" ${api.streaming ? 'checked' : ''}><span>流式输出</span></label>
                </div>
            </div>
            <div class="ad-inline-actions"><button type="button" class="ad-btn" data-ad-action="test-api" ${testing ? 'disabled' : ''}>${testing ? '测试中…' : '测试连通性'}</button></div>
            ${testResult}
            <p class="ad-hint">AutoDirector 只使用这里配置的独立 API，<strong>不会默认复用酒馆主模型</strong>。如果你不填 Base URL 与 Model，后台编排会静默停用，只保留本地搜索；聊天表面不会受影响。该 API 由浏览器直接请求，必须允许 CORS。</p>
        </div>`;
        return `<section class="ad-pane ad-pane-settings">
            <section class="ad-card">
                <div class="ad-card-head"><span class="ad-card-title">核心开关</span></div>
                <label class="ad-check"><input type="checkbox" data-ad-toggle="enabled" ${settings.enabled ? 'checked' : ''}><span>启用 AutoDirector</span></label>
                <label class="ad-check"><input type="checkbox" data-ad-toggle="autoLearnTaste" ${settings.autoLearnTaste ? 'checked' : ''}><span>自动学习偏好（仅本地存储）</span></label>
                <label class="ad-check"><input type="checkbox" data-ad-toggle="autoExtendRoadmap" ${settings.autoExtendRoadmap ? 'checked' : ''}><span>自动延伸路线图</span></label>
                <label class="ad-field-row"><span>判定骰子</span><select class="ad-select" data-ad-select="diceNotify"><option value="silent" ${settings.diceNotify === 'silent' ? 'selected' : ''}>后台静默</option><option value="pop" ${settings.diceNotify === 'pop' ? 'selected' : ''}>关键提示</option><option value="off" ${settings.diceNotify === 'off' ? 'selected' : ''}>关闭提示</option></select></label>
            </section>
            <section class="ad-card">
                <div class="ad-card-head"><span class="ad-card-title">插件 API（OpenAI 兼容）</span><span class="ad-card-sub">必须自己设置 · 不使用酒馆主 API</span></div>
                ${apiForm}
            </section>
            <details class="ad-details"><summary>高级设置</summary>
                <div class="ad-settings-grid">
                    <label class="ad-field-row"><span>剧情基调</span><select class="ad-select" data-ad-select="storyTone">${Object.entries(STORY_TONE_LABELS).map(([v, label]) => `<option value="${v}" ${settings.storyTone === v ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
                    <label class="ad-field-row"><span>感情推进节奏</span><select class="ad-select" data-ad-select="romancePace">${Object.entries(ROMANCE_PACE_LABELS).map(([v, label]) => `<option value="${v}" ${settings.romancePace === v ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
                    <label class="ad-field-row"><span>角色焦点</span><select class="ad-select" data-ad-select="castFocusMode"><option value="auto" ${settings.castFocusMode === 'auto' ? 'selected' : ''}>自动</option><option value="solo" ${settings.castFocusMode === 'solo' ? 'selected' : ''}>单角色深挖</option><option value="ensemble" ${settings.castFocusMode === 'ensemble' ? 'selected' : ''}>群像</option></select></label>
                    <label class="ad-check"><input type="checkbox" data-ad-toggle="autoPlay" ${settings.autoPlay ? 'checked' : ''}><span>安全自动连播（最多 5 轮）</span></label>
                    <label class="ad-check"><input type="checkbox" data-ad-toggle="showQuickReplies" ${settings.showQuickReplies ? 'checked' : ''}><span>输入框短动作提示条（默认关）</span></label>
                    <label class="ad-field-row"><span>世界书精读上限</span><input type="number" class="ad-input" data-ad-field="deepReadMaxChars" data-ad-focus="deepReadMaxChars" min="2000" max="120000" step="500" value="${esc(this._fieldValue('deepReadMaxChars', memory.deepReadMaxChars))}"></label>
                    <label class="ad-field-row"><span>重算拉取最近楼数</span><input type="number" class="ad-input" data-ad-field="recentFloorsForReplan" data-ad-focus="recentFloorsForReplan" min="2" max="80" value="${esc(this._fieldValue('recentFloorsForReplan', memory.recentFloorsForReplan))}"></label>
                </div>
                <div class="ad-inline-actions">
                    <button type="button" class="ad-btn ad-btn-quiet" data-ad-action="clear-card-data">清空本卡学习数据</button>
                    <button type="button" class="ad-btn ad-btn-quiet" data-ad-action="reset-settings">恢复默认设置</button>
                </div>
                <p class="ad-hint">AutoDirector 使用上方独立 API；不填写时后台编排静默停用。所有学习数据保存在本地酒馆存储。</p>
            </details>
        </section>`;
    }

    _directorHtml() {
        const { cold, hot, settings } = this.view;
        const messages = cold.directorChat || [];
        const chat = messages.map((m, index) => {
            const isUser = m.role === 'user';
            const patchHtml = !isUser && Array.isArray(m.patches) && m.patches.length
                ? `<div class="ad-patches">${m.patches.map((p) => this._patchCard(p)).join('')}</div>`
                : '';
            const rejected = Array.isArray(m.rejected) && m.rejected.length
                ? `<div class="ad-rejects">${m.rejected.map((r) => `<div>未应用：${esc(r.reason)}${r.patch ? `（${esc(TARGET_LABELS[r.patch.target] || r.patch.target || '未知')}）` : ''}</div>`).join('')}</div>`
                : '';
            const state = !isUser && Array.isArray(m.patches) && m.patches.length
                ? (m.applied ? `<span class="ad-pill ${m.undo || m.ignored ? 'ad-is-undone' : 'ad-is-done'}">${m.ignored ? '已取消' : (m.undo ? '已撤回' : '已应用')}</span>` : `<span><button type="button" class="ad-btn ad-btn-small" data-ad-action="apply-patches" data-index="${index}" ${this.view.busyKind === 'deep' ? 'disabled' : ''}>应用更改</button> <button type="button" class="ad-btn ad-btn-small ad-btn-quiet" data-ad-action="ignore-patches" data-index="${index}">取消</button></span>`)
                : '';
            return `<div class="ad-msg ${isUser ? 'ad-is-user' : 'ad-is-director'}">
                <div class="ad-msg-role">${isUser ? '你' : '导演'}${state ? ` ${state}` : ''}</div>
                <div class="ad-msg-text">${esc(m.content)}</div>
                ${patchHtml}${rejected}
            </div>`;
        }).join('');
        const empty = '<p class="ad-empty">这是独立的导演对话：可以谈剧情走向、角色交汇与长期偏好。记录只存在本聊天，与正文演员完全隔离。</p>';
        const error = this.view.privateError ? `<div class="ad-warning">${esc(this.view.privateError)}</div>` : '';
        return `<section class="ad-pane ad-pane-director">
            <div class="ad-director-head">
                <span class="ad-section-title">导演对话 / 变更确认</span>
                <span>
                    <button type="button" class="ad-mini" data-ad-action="undo-patch" ${cold.lastPatchUndo ? '' : 'disabled'}>撤回上一版</button>
                    <button type="button" class="ad-mini" data-ad-action="clear-director-chat">清空对话</button>
                </span>
            </div>
            <div class="ad-chat">${chat || empty}</div>
            ${error}
            <div class="ad-director-shortcuts">
                <button type="button" class="ad-mini" data-ad-action="director-shortcut" data-value="快进这段无信息过渡，直接推进到下一个交汇点。">快进过渡</button>
                <button type="button" class="ad-mini" data-ad-action="director-shortcut" data-value="把当前的拉扯与张力再推高一层，但不要违背角色人设。">增强拉扯与张力</button>
                <button type="button" class="ad-mini" data-ad-action="director-shortcut" data-value="安排一次角色交汇，让两条线在下一步产生交集。">安排角色交汇</button>
            </div>
            <div class="ad-director-input-row">
                <textarea class="ad-input" data-ad-field="director-input" data-ad-focus="director-input" rows="2" placeholder="例如：把下一段写得更狠一点，但不要动已发生的站点；Ctrl/Cmd+Enter 发送" ${this.view.privateBusy ? 'disabled' : ''}>${esc(this.local.directorDraft)}</textarea>
                <button type="button" class="ad-btn ad-btn-primary" data-ad-action="send-director" ${this.view.privateBusy ? 'disabled' : ''}>${this.view.privateBusy ? '导演思考中…' : '发送'}</button>
            </div>
            <p class="ad-hint">锁定站点与锁定的原卡主题不会被自动改写；变更会先出现在确认卡里，不会直接改正文。</p>
        </section>`;
    }

    _patchCard(patch) {
        const op = OP_LABELS[patch.op] || patch.op || '修改';
        const target = TARGET_LABELS[patch.target] || patch.target || '未知';
        return `<div class="ad-patch">
            <div class="ad-patch-head"><span class="ad-patch-op ad-op-${esc(patch.op || 'update')}">${esc(op)}</span><span>${esc(target)}</span></div>
            <div class="ad-patch-diff">
                <div class="ad-patch-col"><span class="ad-patch-label">改前</span><pre>${esc(fmtPatchValue(patch.before))}</pre></div>
                <div class="ad-patch-arrow" aria-hidden="true">→</div>
                <div class="ad-patch-col ad-is-after"><span class="ad-patch-label">改后</span><pre>${esc(fmtPatchValue(patch.after))}</pre></div>
            </div>
        </div>`;
    }

    _archiveHtml() {
        const { settings, hot, cold, characters } = this.view;
        const blur = settings.spoilerBlur ? 'ad-blurred' : '';
        const castEntries = Object.entries(hot.cast || {});
        const castCards = castEntries.length ? castEntries.map(([name, c], ci) => {
            const memos = [...new Set([...(cold.coldMemo?.[name] || []), ...(c.memo || [])])];
            const aspects = [...new Set([...(cold.coldAspects?.[name] || []), ...(c.aspects || [])])];
            const pips = [0, 1, 2].map((i) => `<span class="ad-pip ${c.crack > i ? 'ad-is-on' : ''}"></span>`).join('');
            const voiceFields = [['speech', '说话方式'], ['coreDrive', '第一私心'], ['taboo', '绝不做的 OOC 动作'], ['contrast', '独有反差']].map(([key, label]) => `
                <label class="ad-voice-field"><span>${label}</span><input type="text" class="ad-input ${blur}" data-ad-field="voice" data-ad-focus="voice-${ci}-${key}" data-ad-name="${esc(name)}" data-ad-key="${key}" maxlength="80" value="${esc(this._fieldValue(`voice-${ci}-${key}`, c.voice?.[key] || ''))}" placeholder="只属于这个角色的声线锚点"></label>`).join('');
            return `<article class="ad-cast-card">
                <div class="ad-cast-head">
                    <div><strong class="ad-cast-name">${esc(name)}</strong><span class="ad-rel-badge ad-rel-${esc(c.rel)}">${esc(STAGE_LABELS[c.rel] || c.rel)}</span>${c.rel === 'commit' ? '<span class="ad-pill ad-is-done">交付</span>' : ''}</div>
                    <div class="ad-cast-stats"><span>心动 ${c.aff}</span><span>防备 ${c.guard}</span><span>弧光 ${pips}</span></div>
                </div>
                <div class="ad-vibe-row"><span class="ad-hint">此刻情绪词</span><span class="ad-vibe">${esc(c.vibe || '未定')}</span>${c.gateMet ? '<span class="ad-pill ad-is-done">gate 已兑现</span>' : ''}</div>
                <div class="ad-voice-grid">${voiceFields}</div>
                <div class="ad-cast-notes">
                    <div><span class="ad-note-label">旧执念 flaw</span><p>${esc(c.flaw || '尚未精读')}</p></div>
                    <div><span class="ad-note-label">当前面具 actorMask</span><p>${esc(c.actorMask || '—')}</p></div>
                </div>
                <div class="ad-collection"><span class="ad-note-label">memo 收集墙（热 ${c.memo?.length || 0} / 冷 ${(cold.coldMemo?.[name] || []).length}）</span><div class="ad-chips">${memos.length ? memos.map((m) => `<span class="ad-chip">${esc(m)}</span>`).join('') : '<span class="ad-empty-inline">还没有专属记忆</span>'}</div></div>
                <div class="ad-collection"><span class="ad-note-label">aspects 反差侧面（热 ${c.aspects?.length || 0} / 冷 ${(cold.coldAspects?.[name] || []).length}）</span><div class="ad-chips">${aspects.length ? aspects.map((m) => `<span class="ad-chip ad-is-aspect">${esc(m)}</span>`).join('') : '<span class="ad-empty-inline">还没有解锁反差面</span>'}</div></div>
            </article>`;
        }).join('') : '<p class="ad-empty">还没有角色档案。完成开局精读后会自动出现；也可以先在“导演”私聊里让导演补一个角色。</p>';

        const api = settings.api || {};
        const memory = settings.memorySources || {};
        const testing = this.view.apiTest?.kind === 'testing';
        const testResult = this.view.apiTest && !testing
            ? `<div class="ad-test-result ad-test-${esc(this.view.apiTest.kind || 'unknown')}">${esc(this.view.apiTest.message || '')}</div>` : '';
        return `<section class="ad-pane ad-pane-archive">
            <section class="ad-card">
                <div class="ad-card-head"><span class="ad-card-title">核心角色档案</span><span class="ad-card-sub">${characters?.isGroup ? '群聊模式' : '单聊'} · focus ${esc(hot.castFocus)}</span></div>
                <div class="ad-cast-list">${castCards}</div>
            </section>

            <section class="ad-card">
                <div class="ad-card-head"><span class="ad-card-title">选项栏与骰子</span></div>
                <div class="ad-settings-grid">
                    <label class="ad-check"><input type="checkbox" data-ad-toggle="showChoicesBar" ${settings.showChoicesBar ? 'checked' : ''}><span>输入框上方显示选项胶囊</span></label>
                    <label class="ad-check"><input type="checkbox" data-ad-toggle="diceAnim" ${settings.diceAnim ? 'checked' : ''}><span>滚骰动画</span></label>
                    <label class="ad-field-row"><span>diceMode</span><select class="ad-select" data-ad-select="diceMode"><option value="auto" ${settings.diceMode === 'auto' ? 'selected' : ''}>auto · 自由输入命中风险词才投</option><option value="always" ${settings.diceMode === 'always' ? 'selected' : ''}>always · 每轮实质输入都投</option><option value="off" ${settings.diceMode === 'off' ? 'selected' : ''}>off · 关闭自动判定</option></select></label>
                </div>
                <p class="ad-hint">所有 d100 都在本地 JS 结算，LLM 只写意图与 DC，不写骰点。喝水、坐下、寒暄与“继续”不会被 auto 误触发。</p>
            </section>

            ${this._tasteBookHtml()}

            <section class="ad-card">
                <div class="ad-card-head"><span class="ad-card-title">编剧红线 / 可见硬禁词</span></div>
                <label class="ad-label">雷点红线（一行一条，仅编剧可见）</label>
                <textarea class="ad-input ad-blurred" data-ad-field="redlines" data-ad-focus="redlines" rows="3" placeholder="例如：不要虐猫&#10;不要当众羞辱主角">${esc(this._fieldValue('redlines', settings.redlines.join('\n')))}</textarea>
                <label class="ad-label">硬禁词（一行一条，本地过滤纸条与可见选项）</label>
                <textarea class="ad-input ad-blurred" data-ad-field="bannedWords" data-ad-focus="bannedWords" rows="2" placeholder="任何会直接破坏体验的词">${esc(this._fieldValue('bannedWords', settings.bannedWords.join('\n')))}</textarea>
                <p class="ad-hint">红线与禁词不会进入正文演员提示词；命中红线的 cue/choice 会被本地替换或丢弃。</p>
            </section>

            <section class="ad-card">
                <div class="ad-card-head"><span class="ad-card-title">记忆源</span></div>
                <label class="ad-check"><input type="checkbox" data-ad-toggle="useExtPrompts" ${memory.useExtPrompts ? 'checked' : ''}><span>重算时读取扩展注入区 extension_prompts</span></label>
                <label class="ad-label">用户指定的总结词条（标题/uid，一行一条）</label>
                <textarea class="ad-input" data-ad-field="summaryLoreKeys" data-ad-focus="summaryLoreKeys" rows="2" placeholder="例如：前情总结&#10;第 3 章回顾">${esc(this._fieldValue('summaryLoreKeys', (memory.summaryLoreKeys || []).join('\n')))}</textarea>
                <div class="ad-two-col">
                    <label class="ad-field-row"><span>重算拉取最近楼数</span><input type="number" class="ad-input" data-ad-field="recentFloorsForReplan" data-ad-focus="recentFloorsForReplan" min="2" max="80" value="${esc(this._fieldValue('recentFloorsForReplan', memory.recentFloorsForReplan))}"></label>
                    <label class="ad-field-row"><span>精读单批上限（字符）</span><input type="number" class="ad-input" data-ad-field="deepReadMaxChars" data-ad-focus="deepReadMaxChars" min="2000" max="120000" step="500" value="${esc(this._fieldValue('deepReadMaxChars', memory.deepReadMaxChars))}"></label>
                </div>
                <label class="ad-label">技术型词条过滤关键词（仅用于过滤输出格式/状态栏/系统提示等；一行一条）</label>
                <textarea class="ad-input" data-ad-field="loreFilterKeywords" data-ad-focus="loreFilterKeywords" rows="2">${esc(this._fieldValue('loreFilterKeywords', (settings.loreFilterKeywords || []).join('\n')))}</textarea>
                <p class="ad-hint">叙事类词条（世界观/人物/秘密）不会被截断或砍成开头两句；超长时按 2~3 批完整分组精读。</p>
            </section>

            <section class="ad-card">
                <div class="ad-card-head"><span class="ad-card-title">独立副 API（OpenAI 兼容）</span><span class="ad-card-sub">未启用时复用当前主 API</span></div>
                <label class="ad-check"><input type="checkbox" data-ad-toggle="api.useSecondary" ${api.useSecondary ? 'checked' : ''}><span>启用副 API（日常合体/私聊走它；主 API 不受影响）</span></label>
                <label class="ad-label">Base URL</label>
                <input type="text" class="ad-input" data-ad-field="api.baseUrl" data-ad-focus="api.baseUrl" value="${esc(this._fieldValue('api.baseUrl', api.baseUrl))}" placeholder="https://api.deepseek.com 或 https://your-proxy.example/v1" autocomplete="off" spellcheck="false">
                <label class="ad-label">API Key</label>
                <input type="password" class="ad-input" data-ad-field="api.apiKey" data-ad-focus="api.apiKey" value="${esc(this._fieldValue('api.apiKey', api.apiKey))}" placeholder="本地/无鉴权中转可留空" autocomplete="off">
                <div class="ad-two-col">
                    <label class="ad-field-row"><span>Model</span><input type="text" class="ad-input" data-ad-field="api.model" data-ad-focus="api.model" value="${esc(this._fieldValue('api.model', api.model))}" placeholder="deepseek-chat" autocomplete="off" spellcheck="false"></label>
                    <label class="ad-field-row"><span>maxTokens</span><input type="number" class="ad-input" data-ad-field="api.maxTokens" data-ad-focus="api.maxTokens" min="100" max="8000" value="${esc(this._fieldValue('api.maxTokens', api.maxTokens))}"></label>
                </div>
                <div class="ad-two-col">
                    <label class="ad-field-row"><span>timeoutMs</span><input type="number" class="ad-input" data-ad-field="api.timeoutMs" data-ad-focus="api.timeoutMs" min="3000" max="180000" step="1000" value="${esc(this._fieldValue('api.timeoutMs', api.timeoutMs))}"></label>
                    <div class="ad-check-col">
                        <label class="ad-check"><input type="checkbox" data-ad-toggle="api.disableThinking" ${api.disableThinking ? 'checked' : ''}><span>disableThinking</span></label>
                        <label class="ad-check"><input type="checkbox" data-ad-toggle="api.streaming" ${api.streaming ? 'checked' : ''}><span>streaming（慢速代理/中转站）</span></label>
                    </div>
                </div>
                <p class="ad-hint">disableThinking 仅对可识别服务发送对应参数（DeepSeek/Doubao → thinking.disabled；DashScope/SiliconFlow/Qwen → enable_thinking=false；OpenRouter → reasoning.exclude）；未知中转站不会乱塞参数以免 400。</p>
                <div class="ad-inline-actions">
                    <button type="button" class="ad-btn" data-ad-action="test-api" ${testing ? 'disabled' : ''}>${testing ? '检测中…' : '一键测试连通性'}</button>
                    <span class="ad-hint">测试只发一句 “只回复 OK”，不消耗剧情上下文。</span>
                </div>
                ${testResult}
            </section>
            <p class="ad-footnote">AutoDirector ${esc('v1.0.0')} · 零运行时依赖 · 状态写入消息隐藏字段与聊天元数据，不改写正文 mes。</p>
        </section>`;
    }

    /* ------------------------------------------------------------ */
    /* Events                                                       */
    /* ------------------------------------------------------------ */

    _customFitCardHtml(prefix, dis = false, analyze = false) {
        const fit = this.view.hot.arc.customFit || {};
        const locked = fit.locked === true;
        const ro = locked ? 'readonly' : '';
        const fields = [['tropeBlend', '题材融合'], ['pacingStyle', '节奏取舍'], ['castAngle', '角色魅力'], ['surpriseSlot', '意外留白']];
        const rows = fields.map(([key, label]) => `<label class="ad-fit-field"><span>${label}</span><input type="text" class="ad-input" data-ad-field="customfit.${key}" data-ad-focus="fit-${esc(prefix)}-${key}" maxlength="60" ${ro} value="${esc(this._fieldValue(`fit-${prefix}-${key}`, fit[key] || (key === 'tropeBlend' ? fit.coreTwist || '' : '')))}" placeholder="${key === 'surpriseSlot' ? '保留 20%~30% 未知变数，不能一眼看穿' : '贴合原卡与本卡口味'}"></label>`).join('');
        return `<section class="ad-card ad-fit-card">
            <div class="ad-card-head"><span class="ad-card-title">本卡定制剧情方案（口味 × 原卡）</span><span class="ad-card-sub">原卡底盘 &gt; 红线 &gt; 显式偏好 &gt; 推测画像</span>${locked ? '<span class="ad-pill ad-is-lock">锁定</span>' : ''}</div>
            <div class="ad-fit-grid">${rows}</div>
            <div class="ad-inline-actions">
                <button type="button" class="ad-btn ad-btn-quiet" data-ad-action="toggle-customfit-lock">${locked ? '解锁定制' : '锁定定制'}</button>
                ${analyze ? `<button type="button" class="ad-btn" data-ad-action="analyze-profile" ${this.view.tasteBusy ? 'disabled' : ''}>${this.view.tasteBusy ? '分析中…' : '立即分析并调优后续剧情'}</button>` : ''}
                <span class="ad-hint">${locked ? '已锁定：自动复盘不会覆盖' : '复盘只改未锁定项并保留意外留白'}</span>
            </div>
        </section>`;
    }

    _profileCardsHtml() {
        const p = this.view.cardProfile || {};
        const labels = [['agency', '行动风格'], ['conflictPref', '冲突口味'], ['romancePref', '恋爱口味'], ['rewardHook', '爽点回报']];
        const rows = labels.map(([field, label]) => {
            const value = this._fieldValue(`profile-${field}`, p[field] || '');
            const evidence = p.evidence?.[field] || '仅当至少 2 轮行为印证才会写入；悬停看依据。';
            return `<div class="ad-profile-row">
                <span class="ad-profile-label">${label}<span class="ad-badge ${p.source === 'manual' ? 'ad-is-manual' : 'ad-is-inferred'}">${p.source === 'manual' ? '[手改]' : '[推测]'}</span></span>
                <input type="text" class="ad-input" data-ad-field="profile.${field}" data-ad-focus="profile-${field}" maxlength="48" value="${esc(value)}" title="${esc(evidence)}" placeholder="证据不足时留空">
                <button type="button" class="ad-mini" data-ad-action="profile-dismiss" data-field="${field}" ${p[field] ? '' : 'disabled'} title="划掉这条推测并加入 dismissedGuesses">划掉</button>
            </div>`;
        }).join('');
        return `<div class="ad-subcard ad-profile-card">
            <div class="ad-card-head"><span class="ad-card-title">游玩画像（推测）</span><span class="ad-card-sub">记忆式语义复盘 · 不超过 160 字</span><button type="button" class="ad-mini" data-ad-action="profile-promote" ${['agency', 'conflictPref', 'romancePref', 'rewardHook'].some((f) => p[f]) ? '' : 'disabled'}>升格/合并进全局</button></div>
            <div class="ad-profile-grid">${rows}</div>
            <p class="ad-hint">每项带简短依据（悬停）；被划掉的推测进入 dismissedGuesses，下次复盘不会重复猜。画像仅后台可见。</p>
        </div>`;
    }

    _tasteRulesHtml(layer, scope, busy) {
        const labels = [['likes', '喜欢'], ['dislikes', '不喜欢（仅后台避雷）'], ['stylePref', '文风偏好（仅正向进入演员临时槽位）']];
        const limits = { likes: 10, dislikes: 10, stylePref: 6 };
        return labels.map(([cat, label]) => {
            const items = Array.isArray(layer?.[cat]) ? layer[cat] : [];
            const rows = items.map((r) => {
                const focus = `taste-${scope}-${cat}-${r.id}`;
                return `<div class="ad-taste-rule">
                    <input type="text" class="ad-input ad-taste-rule-input" data-ad-field="taste-rule" data-ad-focus="${esc(focus)}" data-ad-scope="${scope}" data-ad-category="${cat}" data-ad-id="${esc(r.id)}" maxlength="28" value="${esc(this._fieldValue(focus, r.rule))}" title="规则最长 28 字">
                    <span class="ad-taste-badges">${r.isNew ? '<span class="ad-badge ad-is-new">[新]</span>' : ''}${r.origin === 'inferred' ? '<span class="ad-badge ad-is-inferred">[推测]</span>' : ''}</span>
                    <button type="button" class="ad-mini ${r.pinned ? 'ad-is-pin' : ''}" data-ad-action="toggle-taste-pin" data-scope="${scope}" data-category="${cat}" data-id="${esc(r.id)}" title="${r.pinned ? '取消钉死' : '钉死后蒸馏不会覆盖或删除'}">${r.pinned ? '解钉' : '钉死'}</button>
                    <button type="button" class="ad-mini" data-ad-action="delete-taste-rule" data-scope="${scope}" data-category="${cat}" data-id="${esc(r.id)}">删</button>
                    ${scope === 'card' ? `<button type="button" class="ad-mini" data-ad-action="promote-taste-rule" data-category="${cat}" data-id="${esc(r.id)}" title="迁入全局口味本，当前卡不再保留">升格</button>` : ''}
                </div>`;
            }).join('');
            return `<div class="ad-taste-group"><div class="ad-taste-group-head"><span>${label}</span><span class="ad-taste-count">${items.length} / ${limits[cat]}</span></div>${rows || '<p class="ad-empty-inline">还没有规则。点 👍/👎、手改大纲/意图/声线、写换向原因，或在导演私聊里说长期偏好。</p>'}</div>`;
        }).join('');
    }

    _tasteBookHtml() {
        const { settings, cardTaste, cardProfile, cold, tasteBusy, tasteNotice, feedbackCount } = this.view;
        const scope = this.local.tasteScope === 'global' ? 'global' : 'card';
        const layer = scope === 'global' ? settings.globalTaste : cardTaste;
        const busy = !!tasteBusy;
        const notice = tasteNotice ? `<div class="ad-taste-notice ad-is-${esc(tasteNotice.kind || 'info')}">${esc(tasteNotice.text || '')}</div>` : '';
        const disabled = busy || !feedbackCount ? 'disabled' : '';
        return `<section class="ad-card ad-taste-card">
            <div class="ad-card-head"><span class="ad-card-title">个人口味本（越用越顺手）</span><span class="ad-card-sub">显式反馈才入库 · 可见可改可钉 · 纯本地</span></div>
            <div class="ad-taste-toolbar">
                <label class="ad-check"><input type="checkbox" data-ad-toggle="autoAnalyzeProfile" ${settings.autoAnalyzeProfile ? 'checked' : ''}><span>自动分析游玩喜好</span></label>
                <span class="ad-pending">待沉淀反馈 ${feedbackCount} 条</span>
                <button type="button" class="ad-btn" data-ad-action="distill-taste" ${disabled}>${busy ? '沉淀中…' : '沉淀习惯'}</button>
                <button type="button" class="ad-btn ad-btn-quiet" data-ad-action="export-taste">导出 JSON</button>
                <button type="button" class="ad-btn ad-btn-quiet" data-ad-action="import-taste">导入 JSON</button>
                <input type="file" accept="application/json,.json" data-ad-taste-import hidden>
            </div>
            ${notice}
            <div class="ad-taste-scope">
                <button type="button" class="ad-tab-mini ${scope === 'card' ? 'ad-is-active' : ''}" data-ad-action="set-taste-scope" data-scope="card">当前卡口味本</button>
                <button type="button" class="ad-tab-mini ${scope === 'global' ? 'ad-is-active' : ''}" data-ad-action="set-taste-scope" data-scope="global">全局口味本</button>
                <span class="ad-hint">当前卡规则随角色卡；全局规则跨卡生效。升格后从当前卡移除。</span>
            </div>
            <div class="ad-taste-rules">${this._tasteRulesHtml(layer, scope, busy)}</div>
            <p class="ad-hint">likes 用于挑选模具、事件牌与选项；dislikes 与 redlines 同级，仅后台避雷；stylePref 仅正向、具体、非禁词短句可进演员临时槽位（最多 2 条）。普通 Swipe 不采集，重摇/删楼会回滚行为记录。</p>
            ${this._profileCardsHtml()}
            ${this._customFitCardHtml('archive', busy, true)}
        </section>`;
    }

    _downloadTaste() {
        try {
            const text = this.controller.exportTaste();
            const blob = new Blob([text], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'autodirector-taste.json';
            a.style.display = 'none';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* noop */ } }, 1000);
        } catch (e) {
            console.warn('[AutoDirector] export taste failed', e);
        }
    }

    _onRootClick(event) {
        if (event.target.closest('.ad-orb')) {
            this.setOpen(!this.local.open);
            return;
        }
        const btn = event.target.closest('[data-ad-action]');
        if (!btn) return;
        const action = btn.getAttribute('data-ad-action');
        const value = btn.getAttribute('data-ad-value');
        const id = btn.getAttribute('data-ad-id');
        const tab = btn.getAttribute('data-tab');
        const index = btn.getAttribute('data-index');
        const c = this.controller;
        switch (action) {
            case 'close-drawer': this.setOpen(false); break;
            case 'toggle-enabled': c.patchSettings({ enabled: !this.view.settings.enabled }); break;
            case 'set-story': c.patchSettings({ storyMode: value }); break;
            case 'set-intimacy': c.patchSettings({ intimacyMode: value }); break;
            case 'set-focus': c.patchSettings({ castFocusMode: value }); break;
            case 'toggle-autoplay': c.patchSettings({ autoPlay: !this.view.settings.autoPlay }); break;
            case 'set-tab':
                this.local.tab = ['roadmap', 'director', 'taste', 'settings'].includes(tab) ? tab : 'roadmap';
                this._renderDrawer();
                break;
            case 'toggle-author':
                this.local.authorOpen = !this.local.authorOpen;
                this._renderDrawer();
                break;
            case 'toggle-events':
                this.local.eventsOpen = !this.local.eventsOpen;
                this._renderDrawer();
                break;
            case 'fast-forward': c.fastForward(); break;
            case 'change-direction':
                this.local.changeOpen = true;
                this._renderDrawer();
                break;
            case 'cancel-change':
                this.local.changeOpen = false;
                this.local.changeReason = '';
                delete this.drafts.changeReason;
                this._renderDrawer();
                break;
            case 'confirm-change': {
                const reasonInput = this.drawer?.querySelector('[data-ad-focus="changeReason"]');
                const reason = String(this.local.changeReason ?? this.drafts.changeReason ?? reasonInput?.value ?? '').trim();
                this.local.changeOpen = false;
                this.local.changeReason = '';
                delete this.drafts.changeReason;
                this._renderDrawer();
                this._run(c.changeDirection(reason));
                break;
            }
            case 'replan-outline': this._run(c.replanOutline()); break;
            case 'reread-card': this._run(c.rereadCardAndLore()); break;
            case 'toggle-author-lock': c.toggleAuthorIntentLock(); break;
            case 'lock-l1': c.toggleL1Lock(id); break;
            case 'reroll-l1': this._run(c.rerollL1(id, { align: false })); break;
            case 'align-l1': this._run(c.rerollL1(id, { align: true })); break;
            case 'lock-l2': c.toggleL2Lock(id); break;
            case 'done-l2': c.toggleL2Done(id); break;
            case 'refill-events': this._run(c.refillEvents()); break;
            case 'send-director': this._sendDirector(); break;
            case 'apply-patches': c.applyPatches(Number(index)); break;
            case 'undo-patch': c.undoPatch(); break;
            case 'clear-director-chat': c.clearDirectorChat(); break;
            case 'test-api': this._testApi(); break;
            case 'set-taste-scope':
                this.local.tasteScope = btn.getAttribute('data-scope') === 'global' ? 'global' : 'card';
                this._renderDrawer();
                break;
            case 'distill-taste': this._run(c.distillTaste({ manual: true })); break;
            case 'export-taste': this._downloadTaste(); break;
            case 'import-taste': this.drawer?.querySelector('[data-ad-taste-import]')?.click(); break;
            case 'toggle-taste-pin': c.toggleTastePinned(btn.getAttribute('data-scope'), btn.getAttribute('data-category'), btn.getAttribute('data-id')); break;
            case 'delete-taste-rule': c.deleteTasteRule(btn.getAttribute('data-scope'), btn.getAttribute('data-category'), btn.getAttribute('data-id')); break;
            case 'promote-taste-rule': c.promoteTasteRule(btn.getAttribute('data-category'), btn.getAttribute('data-id')); break;
            case 'profile-dismiss': c.dismissProfileField(btn.getAttribute('data-field')); break;
            case 'profile-promote': c.promoteCardProfile(); break;
            case 'analyze-profile': this._run(c.analyzeProfileAndTune()); break;
            case 'toggle-customfit-lock': c.toggleCustomFitLock(); break;
            case 'roadmap-filter':
                this.local.roadmapLine = value || 'all';
                this._renderDrawer();
                break;
            case 'roadmap-toggle':
                this.local.roadmapOpenId = this.local.roadmapOpenId === id ? null : id;
                if (this.local.roadmapOpenId !== id) this.local.roadmapEditId = null;
                this._renderDrawer();
                break;
            case 'roadmap-edit':
                this.local.roadmapOpenId = id;
                this.local.roadmapEditId = id;
                this._renderDrawer();
                break;
            case 'roadmap-edit-done':
                this.local.roadmapEditId = null;
                this._renderDrawer();
                break;
            case 'roadmap-reroll-node': this._run(c.rerollRoadmapStation(id)); break;
            case 'roadmap-lock': c.toggleRoadmapNodeLock(id); break;
            case 'roadmap-discuss': {
                const node = this.view.hot.roadmap?.nodes?.find((n) => n.id === id);
                if (node) {
                    this.local.tab = 'director';
                    this.local.directorDraft = `关于路线节点「${node.title}」：`;
                    this.local.roadmapOpenId = null;
                    this._renderDrawer();
                }
                break;
            }
            case 'reroll-roadmap-future': this._run(c.rerollRoadmapFuture()); break;
            case 'undo-roadmap': c.undoRoadmapChange(); break;
            case 'confirm-pref': c.confirmPreferenceItem(btn.getAttribute('data-scope'), btn.getAttribute('data-category'), btn.getAttribute('data-id')); break;
            case 'pin-pref': c.togglePreferencePin(btn.getAttribute('data-scope'), btn.getAttribute('data-category'), btn.getAttribute('data-id')); break;
            case 'delete-pref': c.deletePreferenceItem(btn.getAttribute('data-scope'), btn.getAttribute('data-category'), btn.getAttribute('data-id')); break;
            case 'promote-pref': c.promotePreferenceItem(btn.getAttribute('data-category'), btn.getAttribute('data-id')); break;
            case 'add-pref': this._addPreference(btn.getAttribute('data-category')); break;
            case 'analyze-pref': this._run(c.analyzeProfileAndTune()); break;
            case 'set-api-source': c.patchSettings({ api: { useSecondary: value === 'secondary' } }); break;
            case 'clear-card-data': c.clearCurrentCardData(); break;
            case 'reset-settings': c.resetSettings(); break;
            case 'ignore-patches': c.ignorePatches(Number(index)); break;
            case 'director-shortcut':
                this.local.directorDraft = String(value || '');
                this._renderDrawer();
                break;
            default: break;
        }
    }

    _addPreference(category) {
        const input = this.drawer?.querySelector(`[data-ad-pref-input][data-category="${category}"]`);
        const value = String(input?.value || '').trim();
        if (!value) return;
        const scope = this.local.tasteScope === 'global' ? 'global' : 'card';
        this.controller.addPreference(scope, category, value, 'neutral');
        if (input) input.value = '';
        this.applyView(this.controller.getView());
    }

    _run(promise) {
        if (promise && typeof promise.catch === 'function') promise.catch((e) => console.warn('[AutoDirector] action failed', e));
    }

    _sendDirector() {
        if (this.view.privateBusy) return;
        const draft = this.local.directorDraft.trim();
        if (!draft) return;
        this.local.directorDraft = '';
        delete this.drafts['director-input'];
        this._run(this.controller.sendDirectorMessage(draft));
        this._renderDrawer();
    }

    _testApi() {
        const base = this.view.settings.api || {};
        const read = (key) => {
            const draftKey = `api.${key}`;
            if (Object.prototype.hasOwnProperty.call(this.drafts, draftKey)) return this.drafts[draftKey];
            const el = this.drawer?.querySelector(`[data-ad-focus="api.${key}"]`);
            if (el && el.type !== 'checkbox') return el.value;
            return base[key];
        };
        const toggle = (key) => {
            const el = this.drawer?.querySelector(`[data-ad-toggle="api.${key}"]`);
            return el ? el.checked : !!base[key];
        };
        const api = {
            useSecondary: this.view.settings.api.useSecondary,
            baseUrl: read('baseUrl'),
            apiKey: read('apiKey'),
            model: read('model'),
            maxTokens: Number(read('maxTokens')),
            timeoutMs: Number(read('timeoutMs')),
            disableThinking: toggle('disableThinking'),
            streaming: toggle('streaming'),
        };
        this._run(this.controller.testSecondary(api));
    }

    _onInput(event) {
        const t = event.target;
        if (!t || !t.matches) return;
        if (!t.matches('[data-ad-focus]')) return;
        const tag = t.tagName;
        if (!(tag === 'TEXTAREA' || (tag === 'INPUT' && !['checkbox', 'radio'].includes(t.type)))) return;
        const field = t.getAttribute('data-ad-field');
        if (field === 'director-input') {
            this.local.directorDraft = t.value;
            return;
        }
        if (field === 'changeReason') this.local.changeReason = t.value;
        this.drafts[t.getAttribute('data-ad-focus')] = t.value;
    }

    _onChange(event) {
        const t = event.target;
        if (!t || !t.matches) return;
        if (t.matches('[data-ad-taste-import]')) {
            const file = t.files?.[0];
            if (file) {
                const finish = (text) => {
                    try {
                        this.controller.importTaste(String(text ?? ''));
                        this.applyView(this.controller.getView());
                    } catch (e) {
                        console.warn('[AutoDirector] import taste failed', e);
                    }
                };
                if (typeof file.text === 'function') {
                    file.text().then(finish).catch((e) => console.warn('[AutoDirector] read import file failed', e));
                } else if (typeof FileReader !== 'undefined') {
                    const reader = new FileReader();
                    reader.onload = () => finish(reader.result);
                    reader.readAsText(file);
                }
            }
            t.value = '';
            return;
        }
        if (t.matches('[data-ad-toggle]')) {
            this._onToggle(t);
            return;
        }
        if (t.matches('[data-ad-select]')) {
            this._onSelect(t);
            return;
        }
        const field = t.getAttribute('data-ad-field');
        if (!field) return;
        if (field === 'director-input') {
            this.local.directorDraft = t.value;
            return;
        }
        this._commitField(field, t, t.value);
        const key = t.getAttribute('data-ad-focus');
        if (key) delete this.drafts[key];
        this.applyView(this.controller.getView());
    }

    _onToggle(t) {
        const name = t.getAttribute('data-ad-toggle');
        const c = this.controller;
        switch (name) {
            case 'spoilerBlur': c.patchSettings({ spoilerBlur: t.checked }); break;
            case 'autoAnalyzeProfile': c.patchSettings({ autoAnalyzeProfile: t.checked }); break;
            case 'autoLearnTaste': c.patchSettings({ autoLearnTaste: t.checked }); break;
            case 'autoExtendRoadmap': c.patchSettings({ autoExtendRoadmap: t.checked }); break;
            case 'enabled': c.patchSettings({ enabled: t.checked }); break;
            case 'autoPlay': c.patchSettings({ autoPlay: t.checked }); break;
            case 'showChoicesBar': c.patchSettings({ showChoicesBar: t.checked, showQuickReplies: t.checked }); break;
            case 'showQuickReplies': c.patchSettings({ showQuickReplies: t.checked }); break;
            case 'diceAnim': c.patchSettings({ diceAnim: t.checked }); break;
            case 'useExtPrompts': c.patchSettings({ memorySources: { useExtPrompts: t.checked } }); break;
            case 'api.useSecondary': c.patchSettings({ api: { useSecondary: t.checked } }); break;
            case 'api.disableThinking': c.patchSettings({ api: { disableThinking: t.checked } }); break;
            case 'api.streaming': c.patchSettings({ api: { streaming: t.checked } }); break;
            case 'api.useSecondary':
                c.patchSettings({ api: { useSecondary: t.checked } });
                break;
            default: break;
        }
        this.applyView(c.getView());
    }

    _onSelect(t) {
        const name = t.getAttribute('data-ad-select');
        if (name === 'diceMode') this.controller.patchSettings({ diceMode: t.value });
        else if (name === 'diceNotify') this.controller.patchSettings({ diceNotify: t.value });
        else if (name === 'storyTone') this.controller.patchSettings({ storyTone: t.value });
        else if (name === 'romancePace') this.controller.patchSettings({ romancePace: t.value });
        else if (name === 'castFocusMode') this.controller.patchSettings({ castFocusMode: t.value });
        this.applyView(this.controller.getView());
    }

    _commitField(field, el, value) {
        const c = this.controller;
        if (field === 'wish') {
            c.setWish(value);
        } else if (field === 'l0') {
            c.editL0(value);
        } else if (field === 'endgame') {
            c.editEndgame(value);
        } else if (field === 'author-premise') {
            c.editAuthorIntent('premise', value);
        } else if (field === 'author-tone') {
            c.editAuthorIntent('tone', value);
        } else if (field === 'author-seeds') {
            c.editAuthorIntent('hookSeeds', lines(value));
        } else if (field === 'l1-goal') {
            c.editL1(el.getAttribute('data-ad-id'), value);
        } else if (field === 'l2-text') {
            c.editL2(el.getAttribute('data-ad-id'), value);
        } else if (field === 'voice') {
            c.editVoice(el.getAttribute('data-ad-name'), el.getAttribute('data-ad-key'), value);
        } else if (field === 'redlines') {
            c.patchSettings({ redlines: lines(value) });
        } else if (field === 'bannedWords') {
            c.patchSettings({ bannedWords: lines(value) });
        } else if (field === 'summaryLoreKeys') {
            c.patchSettings({ memorySources: { summaryLoreKeys: lines(value) } });
        } else if (field === 'loreFilterKeywords') {
            c.patchSettings({ loreFilterKeywords: lines(value) });
        } else if (field === 'recentFloorsForReplan') {
            c.patchSettings({ memorySources: { recentFloorsForReplan: Number(value) } });
        } else if (field === 'deepReadMaxChars') {
            c.patchSettings({ memorySources: { deepReadMaxChars: Number(value) } });
        } else if (field.startsWith('profile.')) {
            c.editProfileField(field.slice(8), value);
        } else if (field.startsWith('customfit.')) {
            c.editCustomFit(field.slice(10), value);
        } else if (field === 'taste-rule') {
            c.updateTasteRule(el.getAttribute('data-ad-scope'), el.getAttribute('data-ad-category'), el.getAttribute('data-ad-id'), value);
        } else if (field === 'roadmap-title') {
            c.editRoadmapNode(el.getAttribute('data-ad-id'), { title: value });
        } else if (field === 'roadmap-spoiler') {
            c.editRoadmapNode(el.getAttribute('data-ad-id'), { spoiler: value });
        } else if (field.startsWith('api.')) {
            const key = field.slice(4);
            const numeric = ['maxTokens', 'timeoutMs'].includes(key);
            c.patchSettings({ api: { [key]: numeric ? Number(value) : value } });
        }
    }

    _onKeyDown(event) {
        if (!this.local.open) return;
        if (event.key === 'Escape' && this.local.changeOpen) {
            this.local.changeOpen = false;
            this.local.changeReason = '';
            delete this.drafts.changeReason;
            this._renderDrawer();
            return;
        }
        if (event.key === 'Escape') {
            this.setOpen(false);
            return;
        }
        const t = event.target;
        if (t && t.matches && t.matches('[data-ad-field="changeReason"]') && event.key === 'Enter') {
            event.preventDefault();
            const confirm = this.drawer?.querySelector('[data-ad-action="confirm-change"]');
            if (confirm) confirm.click();
            return;
        }
        if (t && t.matches && t.matches('[data-ad-pref-input]') && event.key === 'Enter') {
            event.preventDefault();
            const category = t.getAttribute('data-category');
            this.controller.addPreference(this.local.tasteScope === 'global' ? 'global' : 'card', category, t.value, 'neutral');
            t.value = '';
            this.applyView(this.controller.getView());
            return;
        }
        if (t && t.matches && t.matches('[data-ad-field="director-input"]') && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            this._sendDirector();
        }
    }

    destroy() {
        if (this.unsubscribe) this.unsubscribe();
        document.removeEventListener('keydown', this._onKeyDown, true);
        if (this.dockRetryTimer) clearInterval(this.dockRetryTimer);
        if (this.dock) this.dock.remove();
        if (this.root) this.root.remove();
        this._clearRollTimers();
    }
}

function deterministicList(html, empty) {
    return html ? `<ul class="ad-deck-list">${html}</ul>` : empty;
}
