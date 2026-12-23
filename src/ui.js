/**
 * AutoDirector UI — vanilla DOM + scoped CSS. No framework, no auto-open.
 * Renders three lightweight pieces:
 *   1. tiny corner orb (tension + heat arcs) + dark glass drawer;
 *   2. Galgame choice capsule bar above #send_textarea (never auto-sends);
 *   3. transient local roll strip (real JS d100 result only).
 */
import * as adapter from './adapter.js';
import { PREFERENCE_CATEGORIES, PREFERENCE_LABELS, PERSPECTIVE_LABELS, compileTastePolicy } from './taste.js';
import { DICE_DOMAIN_LABEL, outcomeLabel } from './dice.js';
import {
    fateKindLabel, fateModeLabel, fateRollSummary, findFateTargetNode, fateLineLabel, vibeLabel,
} from './fate.js';

const ACT_LABELS = ['第一幕', '第二幕', '第三幕', '第四幕'];
const CAT_LABELS = { main: '主线', bond: '羁绊', world: '外部', daily: '日常', solo: '单人', cross: '交汇' };
const OP_LABELS = { update: '修改', add: '新增', remove: '删除' };
const ROADMAP_STATUS_LABELS = { past: '已发生', current: '进行中', forecast: '预测延伸' };
const STORY_TONE_LABELS = { auto: '随原卡与学习自动匹配', daily: '日常', twist: '暗流反转', chaos: '高压混乱' };
const NARRATIVE_PACE_LABELS = { slow_cook: '慢炖', standard: '标准', chaos: '混沌' };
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
        this.orbPos = null;
        this.drag = null;
        this._suppressOrbClickUntil = 0;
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
            directorDraft: '',
            tasteScope: 'card',
            roadmapLine: 'all',
            roadmapOpenId: null,
            roadmapEditId: null,
            prefEditId: null,
            logErrorsOnly: false,
        };
        this.drafts = {};
        this._onRootClick = this._onRootClick.bind(this);
        this._onDockClick = this._onDockClick.bind(this);
        this._onInput = this._onInput.bind(this);
        this._onChange = this._onChange.bind(this);
        this._onKeyDown = this._onKeyDown.bind(this);
        this._onOrbPointerDown = this._onOrbPointerDown.bind(this);
        this._onOrbPointerMove = this._onOrbPointerMove.bind(this);
        this._onOrbPointerUp = this._onOrbPointerUp.bind(this);
        this._onWindowResize = this._onWindowResize.bind(this);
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
        this.orb.addEventListener('pointerdown', this._onOrbPointerDown);
        window.addEventListener('pointermove', this._onOrbPointerMove);
        window.addEventListener('pointerup', this._onOrbPointerUp);
        window.addEventListener('pointercancel', this._onOrbPointerUp);
        window.addEventListener('resize', this._onWindowResize);
        this._loadOrbPos();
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
        this._positionWidgets();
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
        if (this.local.open) {
            this._renderDrawer();
            this._positionWidgets();
            if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => this._positionWidgets());
        } else {
            this._renderDock();
            this._positionWidgets();
        }
    }

    _loadOrbPos() {
        try {
            const raw = localStorage.getItem('autoDirector.orbPos');
            const pos = raw ? JSON.parse(raw) : null;
            if (pos && Number.isFinite(pos.left) && Number.isFinite(pos.top)) this.orbPos = { left: pos.left, top: pos.top };
        } catch { /* storage unavailable */ }
    }

    _saveOrbPos() {
        try {
            if (this.orbPos) localStorage.setItem('autoDirector.orbPos', JSON.stringify(this.orbPos));
            else localStorage.removeItem('autoDirector.orbPos');
        } catch { /* storage unavailable */ }
    }

    _positionWidgets() {
        if (!this.orb || typeof window === 'undefined') return;
        const vw = window.innerWidth || 1024;
        const vh = window.innerHeight || 768;
        const orbW = this.orb.offsetWidth || 46;
        const orbH = this.orb.offsetHeight || orbW;
        if (this.orbPos) {
            const left = Math.max(4, Math.min(vw - orbW - 4, Number(this.orbPos.left) || 4));
            const top = Math.max(4, Math.min(vh - orbH - 4, Number(this.orbPos.top) || 4));
            this.orbPos = { left, top };
            this.orb.style.left = `${left}px`;
            this.orb.style.top = `${top}px`;
            this.orb.style.right = 'auto';
            this.orb.style.bottom = 'auto';
        }
        if (this.orbPos) this._positionDrawer();
        else if (this.drawer) {
            this.drawer.style.left = '';
            this.drawer.style.top = '';
            this.drawer.style.right = '';
            this.drawer.style.bottom = '';
        }
    }

    _positionDrawer() {
        if (!this.drawer || this.drawer.hidden || !this.orbPos || typeof window === 'undefined') return;
        const vw = window.innerWidth || 1024;
        const vh = window.innerHeight || 768;
        const dw = this.drawer.offsetWidth || Math.min(436, vw - 24);
        const dh = this.drawer.offsetHeight || 0;
        const rect = this.orb.getBoundingClientRect();
        let left = rect.left + rect.width / 2 - dw / 2;
        left = Math.max(8, Math.min(vw - dw - 8, left));
        let top = rect.top - dh - 12;
        if (top < 8) top = rect.bottom + 12;
        top = Math.max(8, Math.min(Math.max(8, vh - dh - 8), top));
        this.drawer.style.left = `${left}px`;
        this.drawer.style.top = `${top}px`;
        this.drawer.style.right = 'auto';
        this.drawer.style.bottom = 'auto';
    }

    _onOrbPointerDown(event) {
        if (event.button !== undefined && event.button !== 0) return;
        const rect = this.orb.getBoundingClientRect();
        this.drag = {
            pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
            origLeft: rect.left, origTop: rect.top, moved: false,
        };
        try { this.orb.setPointerCapture?.(event.pointerId); } catch { /* noop */ }
    }

    _onOrbPointerMove(event) {
        if (!this.drag) return;
        if (event.pointerId !== undefined && this.drag.pointerId !== undefined && event.pointerId !== this.drag.pointerId) return;
        const dx = event.clientX - this.drag.startX;
        const dy = event.clientY - this.drag.startY;
        if (!this.drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
        this.drag.moved = true;
        event.preventDefault?.();
        this.orbPos = { left: this.drag.origLeft + dx, top: this.drag.origTop + dy };
        this._positionWidgets();
    }

    _onOrbPointerUp(event) {
        if (!this.drag) return;
        if (event.pointerId !== undefined && this.drag.pointerId !== undefined && event.pointerId !== this.drag.pointerId) return;
        const moved = this.drag.moved;
        this.drag = null;
        try { this.orb?.releasePointerCapture?.(event.pointerId); } catch { /* noop */ }
        if (moved) {
            this._suppressOrbClickUntil = Date.now() + 250;
            this._saveOrbPos();
            this._positionWidgets();
        }
    }

    _onWindowResize() {
        this._positionWidgets();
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
        if (action === 'close-roll') {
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

    _roadmapText(node, field) {
        const cold = this.view.roadmapTexts?.[node?.id];
        return String(cold?.[field] ?? node?.[field] ?? '');
    }

    _currentCardLabel() {
        const info = this.view.characters;
        if (!info) return '未读取（切换聊天后自动刷新）';
        if (info.hasActiveChat === false) return '未打开聊天（进入聊天后显示）';
        const names = (Array.isArray(info.characters) ? info.characters : [])
            .map((c) => c?.name).filter(Boolean);
        if (info.isGroup) return names.length ? `群聊 · ${names.join('、')}` : '群聊';
        const single = info.primary?.name || names[0];
        return single || '未读取';
    }

    _apiErrorHtml() {
        const api = this.view.settings?.api || {};
        const e = this.view.apiError || ((!api.baseUrl || !api.model)
            ? { kind: 'config', label: '未配置独立 API', message: '请先到“设置 → 插件 API”填写 Base URL 与 Model；不会回退酒馆主 API。' }
            : null);
        if (!e) return '';
        return `<div class="ad-api-error ad-api-${esc(e.kind || 'response')}"><strong>${esc(e.label || 'API 错误')}</strong><span>${esc(e.message || '')}</span></div>`;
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
                <button type="button" class="ad-icon-btn ad-update-btn" data-ad-action="check-update" title="${esc(this.view.updateNotice?.text || '从 GitHub 检查并更新')}" ${this.view.updateBusy ? 'disabled' : ''}>${this.view.updateBusy ? '更新中' : '更新'}</button>
                <button type="button" class="ad-icon-btn ${settings.enabled ? 'ad-is-on' : ''}" data-ad-action="toggle-enabled" title="${settings.enabled ? '暂停 AutoDirector' : '启用 AutoDirector'}" aria-pressed="${settings.enabled ? 'true' : 'false'}">${settings.enabled ? '开' : '停'}</button>
                <button type="button" class="ad-icon-btn" data-ad-action="close-drawer" title="收起" aria-label="收起抽屉">×</button>
            </div>
        </header>`;

        const tabs = `<nav class="ad-tabs" role="tablist" aria-label="AutoDirector 面板">
            ${[['roadmap', '路线图'], ['director', '导演对话'], ['taste', '偏好学习'], ['settings', '设置'], ['logs', '运行日志']].map(([id, label]) => `<button type="button" role="tab" class="ad-tab ${this.local.tab === id ? 'ad-is-active' : ''}" aria-selected="${this.local.tab === id ? 'true' : 'false'}" data-ad-action="set-tab" data-tab="${id}">${label}</button>`).join('')}
        </nav>`;

        let pane;
        if (this.local.tab === 'director') pane = this._directorHtml();
        else if (this.local.tab === 'taste') pane = this._preferenceHtml();
        else if (this.local.tab === 'settings') pane = this._settingsHtml();
        else if (this.local.tab === 'logs') pane = this._logsHtml();
        else pane = this._roadmapHtml();

        return `${header}${tabs}<div class="ad-content" role="tabpanel">${pane}</div>`;
    }

    _fateVisualHtml(node, rm, lineById = {}) {
        const fr = node?.fateRoll;
        if (!fr) return '';
        const target = findFateTargetNode(rm, node, fr.span);
        const targetLabel = fr.targetLineId ? (fr.targetLineId === 'main' ? '主线' : lineById[fr.targetLineId]?.label || fateLineLabel(rm, fr.targetLineId)) : '';
        const fateLink = (rm?.crossLinks || []).find((l) => l.id === `fd_${node.id}` || l.id.startsWith(`fd_${node.id}_`));
        const spanBars = [1, 2, 3, 4].map((n) => `<span class="ad-fate-seg ${n === fr.span ? 'ad-is-on' : (n < fr.span ? 'ad-is-trail' : '')}"></span>`).join('');
        const d6Bars = [1, 2, 3, 4, 5, 6].map((n) => `<span class="ad-fate-seg ad-fate-seg-d6 ${n === fr.d6 ? 'ad-is-on' : ''}"></span>`).join('');
        const kindChips = fr.kind
            ? ['conflict', 'merge', 'expose', 'ripple'].map((k) => `<span class="ad-fate-kind ${k === fr.kind ? 'ad-is-on' : ''}">${esc(fateKindLabel(k))}</span>`).join('')
            : '<span class="ad-fate-kind ad-is-muted">独线行进</span>';
        const vibeBadge = `<span class="ad-fate-vibe-badge">走向：${esc(vibeLabel(fr.vibe))}</span>`;
        return `<div class="ad-fate-panel">
            <div class="ad-fate-head">
                <span class="ad-fate-title">命运骰</span>
                <span class="ad-fate-summary">${esc(fateRollSummary(fr, { targetLineLabel: targetLabel }))}</span>
                ${fateLink?.boundary === 'pure_love' ? '<span class="ad-fate-boundary">纯爱·非感情向交汇</span>' : ''}
            </div>
            <div class="ad-fate-row"><span class="ad-fate-label">跨度</span><span class="ad-fate-track">${spanBars}</span><span class="ad-fate-value">${fr.span} 站</span></div>
            <div class="ad-fate-row"><span class="ad-fate-label">方向</span><span class="ad-fate-track ad-fate-track-d6">${d6Bars}</span><span class="ad-fate-value">${esc(fateModeLabel(fr.mode))}</span></div>
            <div class="ad-fate-row"><span class="ad-fate-label">碰撞</span><span class="ad-fate-kinds">${kindChips}</span><span class="ad-fate-value">${vibeBadge}</span></div>
            <div class="ad-fate-next">${target ? `下一关键站：${esc(target.title)}` : '地平线不足，等待下一次路线延伸'}${node.fateSuspended ? ' · 关键节点被跳过，命运骰待重绑' : ''}</div>
        </div>`;
    }

    _roadmapIsMerge(node, crossLinks = []) {
        if (!node) return false;
        const charLines = (node.lineIds || []).filter((id) => String(id).startsWith('char:'));
        if (charLines.length >= 2) return true;
        return (crossLinks || []).some((l) => l.fromId === node.id || l.toId === node.id);
    }

    _roadmapTreeHtml(nodes, { statusLabel = {}, lineById = {}, filterLine = 'all', selectedId = null, crossLinks = [], lines = [] } = {}) {
        if (!Array.isArray(nodes) || !nodes.length) return '';
        const laneLines = (Array.isArray(lines) && lines.length ? lines : Object.values(lineById || {}))
            .filter((l) => l && l.id);
        if (!laneLines.length) laneLines.push({ id: 'main', type: 'main', label: '主线', color: '#e2a856' });
        const laneIndex = new Map(laneLines.map((l, i) => [l.id, i]));
        const laneGap = 20, padX = 14, padY = 14, rowH = 50, cardH = 42;
        const leftW = padX * 2 + laneLines.length * laneGap;
        const sortedNodes = [...nodes].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.id).localeCompare(String(b.id)));
        const rowById = new Map(sortedNodes.map((n, i) => [n.id, i]));
        const innerH = padY * 2 + Math.max(1, sortedNodes.length) * rowH;
        const laneX = (lineId) => padX + (laneIndex.get(lineId) ?? 0) * laneGap;
        const primaryLane = (n) => {
            const char = (n.lineIds || []).find((id) => laneIndex.has(id) && String(id).startsWith('char:'));
            return char || (n.lineIds || []).find((id) => laneIndex.has(id)) || 'main';
        };
        const nodeX = (n) => laneX(primaryLane(n));
        const nodeY = (id) => padY + ((rowById.get(id) ?? 0) * rowH) + rowH / 2;
        const forward = new Map();
        const reverse = new Map();
        for (const n of sortedNodes) { forward.set(n.id, new Set()); reverse.set(n.id, new Set()); }
        const addEdge = (fromId, toId) => {
            if (!fromId || !toId || fromId === toId || !forward.has(fromId) || !forward.has(toId)) return;
            forward.get(fromId).add(toId);
            reverse.get(toId).add(fromId);
        };
        for (const n of sortedNodes) for (const fromId of n.fromNodeIds || []) addEdge(fromId, n.id);
        for (const link of crossLinks || []) addEdge(link.fromId, link.toId);
        const selectedChain = new Set();
        if (selectedId && forward.has(selectedId)) {
            selectedChain.add(selectedId);
            const walk = (start, dir) => {
                const stack = [start];
                const seen = new Set([start]);
                while (stack.length) {
                    const id = stack.pop();
                    for (const next of dir.get(id) || []) {
                        if (seen.has(next)) continue;
                        seen.add(next);
                        selectedChain.add(next);
                        stack.push(next);
                    }
                }
            };
            walk(selectedId, forward);
            walk(selectedId, reverse);
        }
        const dimMap = new Map();
        for (const n of sortedNodes) {
            const lineOk = filterLine === 'all' || (n.lineIds || []).includes(filterLine) || this._roadmapIsMerge(n, crossLinks);
            const chainOk = !selectedId || selectedChain.has(n.id);
            dimMap.set(n.id, selectedId ? !chainOk : !lineOk);
        }
        const nodeMap = new Map(sortedNodes.map((n) => [n.id, n]));
        const linePath = (line) => `<path class="ad-git-lane ${line.type === 'main' ? 'ad-git-main' : 'ad-git-char'}" d="M ${laneX(line.id)} ${padY} L ${laneX(line.id)} ${innerH - padY}" stroke="${esc(line.color || '#7aa8e8')}" />`;
        const edgePaths = [];
        const addPath = (fromId, toId, cls, title, marker, forecast) => {
            const parent = nodeMap.get(fromId);
            const child = nodeMap.get(toId);
            if (!parent || !child) return;
            const x1 = nodeX(parent), y1 = nodeY(parent.id) + 7;
            const x2 = nodeX(child), y2 = nodeY(child.id) - 7;
            const dim = dimMap.get(fromId) || dimMap.get(toId) ? ' ad-git-dim' : '';
            const dash = forecast ? ' ad-git-forecast' : '';
            edgePaths.push(`<path class="ad-git-edge ${cls}${dash}${dim}" d="M ${x1} ${y1} C ${x1} ${y1 + rowH * 0.35}, ${x2} ${y2 - rowH * 0.35}, ${x2} ${y2}" stroke="${esc(lineById[primaryLane(child)]?.color || '#7aa8e8')}"${marker ? ' marker-end="url(#ad-git-arrow)"' : ''}><title>${esc(title || '路线连接')}</title></path>`);
        };
        for (const n of sortedNodes) for (const fromId of n.fromNodeIds || []) addPath(fromId, n.id, 'ad-git-link', '路线连接', false, n.status === 'forecast');
        for (const link of crossLinks || []) {
            const title = `${link.label || '跨线关联'}${link.boundary === 'pure_love' ? ' · 纯爱·非感情向交汇' : ''}`;
            addPath(link.fromId, link.toId, 'ad-git-cross', title, true, true);
        }
        const nodeMarks = sortedNodes.map((n) => {
            const x = nodeX(n), y = nodeY(n.id), merge = this._roadmapIsMerge(n, crossLinks);
            const color = lineById[primaryLane(n)]?.color || '#7aa8e8';
            const dim = dimMap.get(n.id) ? ' ad-git-dim' : '';
            const r = primaryLane(n) === 'main' ? 6 : 5;
            const bridges = merge ? (n.lineIds || []).filter((id) => laneIndex.has(id) && id !== primaryLane(n)).map((id) => `<path class="ad-git-bridge${dim}" d="M ${x} ${y} L ${laneX(id)} ${y}" stroke="${esc(lineById[id]?.color || '#7aa8e8')}" />`).join('') : '';
            const ring = merge ? `<circle class="ad-git-merge-ring${dim}" cx="${x}" cy="${y}" r="${r + 4}" />` : '';
            return `<g class="ad-git-node-hit${dim}" data-ad-action="roadmap-toggle" data-id="${esc(n.id)}">${ring}${bridges}<circle class="ad-git-node ${esc(n.status || 'forecast')} ${n.locked ? 'ad-git-locked' : ''} ${n.stale ? 'ad-git-stale' : ''}${dim}" cx="${x}" cy="${y}" r="${r}" fill="${esc(color)}" data-id="${esc(n.id)}" data-x="${x}" data-y="${y}"><title>${esc(n.title)}</title></circle></g>`;
        }).join('');
        const cards = sortedNodes.map((n) => {
            const y = padY + (rowById.get(n.id) || 0) * rowH;
            const merge = this._roadmapIsMerge(n, crossLinks);
            const open = selectedId === n.id;
            const dots = (n.lineIds || []).map((id) => `<span class="ad-git-dot" style="--ad-line-color:${esc(lineById[id]?.color || '#7aa8e8')}"></span>`).join('');
            const meta = [
                statusLabel[n.status] || n.status || 'forecast',
                merge ? '交汇' : '',
                n.isPivot ? '关键' : '',
                n.fateRoll ? `命运骰 ${n.fateRoll.span}·${n.fateRoll.d6}` : '',
                n.locked ? '锁定' : '',
                n.origin === 'placeholder' ? '待展开' : '',
                n.origin === 'random_event' ? '随机事件' : '',
                n.origin === 'fate_dice' ? '命运骰' : '',
                n.origin === 'local_plot' ? '随机小剧情' : '',
                n.fateSuspended ? '待重绑' : '',
            ].filter(Boolean).join(' · ');
            return `<button type="button" class="ad-git-card ad-git-${esc(n.status || 'forecast')} ${open ? 'ad-is-open' : ''} ${n.locked ? 'ad-is-locked' : ''} ${n.stale ? 'ad-is-stale' : ''} ${dimMap.get(n.id) ? 'ad-git-dim' : ''}" style="top:${y + (rowH - cardH) / 2}px;left:${leftW}px" data-ad-action="roadmap-toggle" data-id="${esc(n.id)}" aria-expanded="${open ? 'true' : 'false'}">
                <span class="ad-git-card-title">${dots}${esc(n.title)}</span>
                <span class="ad-git-card-meta">${esc(meta)}</span>
            </button>`;
        }).join('');
        const legend = [`<button type="button" class="ad-git-legend-item ${filterLine === 'all' ? 'ad-is-active' : ''}" data-ad-action="roadmap-filter" data-value="all">全部</button>`,
            ...laneLines.map((l) => `<button type="button" class="ad-git-legend-item ${filterLine === l.id ? 'ad-is-active' : ''}" data-ad-action="roadmap-filter" data-value="${esc(l.id)}"><span class="ad-git-legend-dot" style="--ad-line-color:${esc(l.color || '#7aa8e8')}"></span>${esc(l.label)}</button>`)].join('');
        const innerW = Math.max(560, leftW + 300);
        return `<div class="ad-git-legend">${legend}</div>
            <div class="ad-tree-caption">Git Graph 多轨路线 · 左侧轨道 / 右侧节点 · 点击节点高亮上下游因果链${filterLine !== 'all' ? ' · 当前筛选已高亮' : ''}</div>
            <div class="ad-tree-wrap ad-git-scroll"><div class="ad-tree-git" style="width:${innerW}px;height:${innerH}px">
                <svg class="ad-tree-edges" width="${leftW}" height="${innerH}" viewBox="0 0 ${leftW} ${innerH}" aria-hidden="true">
                    <defs><marker id="ad-git-arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7 Z" class="ad-git-arrow"/></marker></defs>
                    ${laneLines.map(linePath).join('')}
                    ${edgePaths.join('')}
                    ${nodeMarks}
                </svg>
                ${cards}
            </div></div>`;
    }
    _roadmapAdjacency(roadmap) {
        const forward = new Map();
        const reverse = new Map();
        for (const n of roadmap?.nodes || []) { forward.set(n.id, new Set()); reverse.set(n.id, new Set()); }
        const add = (fromId, toId) => {
            if (!fromId || !toId || fromId === toId || !forward.has(fromId) || !forward.has(toId)) return;
            forward.get(fromId).add(toId); reverse.get(toId).add(fromId);
        };
        for (const n of roadmap?.nodes || []) for (const id of n.fromNodeIds || []) add(id, n.id);
        for (const l of roadmap?.crossLinks || []) add(l.fromId, l.toId);
        return { forward, reverse };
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
﻿        // Flat DAG/metro rendering: order + lineIds + fromNodeIds. Multi-line merges
        // are first-class sources rather than a forced single parent.
        const nodeMap = new Map(allNodes.map((n) => [n.id, n]));
        const visibleNodes = allNodes
            .filter((n) => filter === 'all' || (n.lineIds || []).includes(filter))
            .sort((a, b) => a.order - b.order);
        const mergeCount = visibleNodes.filter((n) => this._roadmapIsMerge(n, rm.crossLinks || [])).length;
        const liveNode = allNodes.find((n) => n.status === 'current')
            || allNodes.filter((n) => n.status === 'past').sort((a, b) => a.order - b.order).at(-1)
            || null;
        const bai = this.view.baiBaiProgress || null;
        const liveTitle = liveNode ? (this._roadmapText(liveNode, 'title') || liveNode.title) : '';
        const liveSpoiler = liveNode ? this._roadmapText(liveNode, 'spoiler') : '';
        const liveDoneWhen = liveNode ? this._roadmapText(liveNode, 'doneWhen') : '';
        const baiMeta = bai ? [
            bai.time ? `柏宝书时间：${bai.time}` : '',
            bai.location ? `地点：${bai.location}` : '',
            bai.participants?.length ? `在场：${bai.participants.join('、')}` : '',
            bai.situation ? `当前情境：${bai.situation}` : '',
        ].filter(Boolean) : [];
        const progressHtml = `<div class="ad-story-progress">
            <div class="ad-story-progress-head"><span>当前剧情进度</span><span class="ad-pill">${liveNode ? esc(statusLabel[liveNode.status] || liveNode.status) : '路线图尚未建立'}</span></div>
            ${liveNode ? `<div class="ad-progress-title"><strong>${esc(liveTitle)}</strong>${liveNode.isPivot ? '<span class="ad-pill ad-is-fate">关键节点</span>' : ''}</div>
                <div class="ad-progress-situation">${esc(liveSpoiler || '待补充摘要')}</div>
                ${liveDoneWhen ? `<div class="ad-progress-condition">节点条件：${esc(liveDoneWhen)}</div>` : ''}` : ''}
            ${bai ? `${baiMeta.length ? `<div class="ad-progress-bai">${baiMeta.map((x) => `<div>${esc(x)}</div>`).join('')}</div>` : ''}
                ${bai.plans?.length ? `<div class="ad-progress-plans">柏宝书计划：${bai.plans.map((p) => `${esc(p.content)}${p.targetTime ? `（${esc(p.targetTime)}）` : ''}`).join('；')}</div>` : ''}
                ${bai.recent ? `<details class="ad-progress-memory" open><summary>柏宝书最近记忆</summary><p>${esc(bai.recent)}</p></details>` : ''}
                ${bai.coverage?.complete === false ? `<div class="ad-progress-warn">柏宝书记忆有缺口：${esc((bai.coverage.missingAiFloors || []).join('、') || '未知楼层')}</div>` : ''}` : '<div class="ad-progress-note">柏宝书未连接或未启用，当前仅显示路线节点进度。</div>'}
        </div>`;
        const currentVisible = visibleNodes.find((n) => n.status === 'current')
            || (filter === 'all' ? allNodes.find((n) => n.status === 'current') : null)
            || visibleNodes[0] || allNodes[0] || null;
        const detailNode = visibleNodes.find((n) => n.id === this.local.roadmapOpenId)
            || (this.local.roadmapOpenId && allNodes.find((n) => n.id === this.local.roadmapOpenId))
            || currentVisible;
        const adjacency = this._roadmapAdjacency(rm);
        const nodeHtml = detailNode ? [detailNode].map((n) => {
            const isPast = n.status === 'past';
            const isOpen = true;
            const isEditing = this.local.roadmapEditId === n.id;
            const dots = (n.lineIds || []).map((id) => `<span class="ad-rm-dot" style="--ad-line-color:${esc(lineById[id]?.color || '#7aa8e8')}"></span>`).join('');
            const upIds = [...(adjacency.reverse.get(n.id) || [])].map((id) => nodeMap.get(id)).filter(Boolean);
            const downIds = [...(adjacency.forward.get(n.id) || [])].map((id) => nodeMap.get(id)).filter(Boolean);
            const linkPills = [
                ...upIds.map((u) => `<button type="button" class="ad-link-pill" data-ad-action="roadmap-jump" data-id="${esc(u.id)}">上游：${esc(u.title)}</button>`),
                ...downIds.map((d) => `<button type="button" class="ad-link-pill" data-ad-action="roadmap-jump" data-id="${esc(d.id)}">下游：${esc(d.title)}</button>`),
            ].join('');
            const staleDown = downIds.some((d) => d.status === 'forecast' && d.stale && !d.locked);
            const fateAction = n.fateRoll ? `<button type="button" class="ad-mini" data-ad-action="reroll-fate-die" data-id="${esc(n.id)}">重骰命运骰</button><button type="button" class="ad-mini" data-ad-action="reroll-vibe-die" data-id="${esc(n.id)}">重骰走向</button>` : '';
            const actions = isPast
                ? (isOpen && (staleDown || fateAction) ? `<div class="ad-rm-actions">${fateAction}${staleDown ? '<button type="button" class="ad-mini" data-ad-action="reroll-roadmap-downstream">联动重骰下游</button>' : ''}</div>` : '')
                : `<div class="ad-rm-actions">
                ${isEditing ? `
                    <input type="text" class="ad-input" data-ad-field="roadmap-title" data-ad-focus="roadmap-title-${esc(n.id)}" data-ad-id="${esc(n.id)}" maxlength="30" value="${esc(this._fieldValue(`roadmap-title-${n.id}`, this._roadmapText(n, 'title') || n.title))}" placeholder="节点标题">
                    <textarea class="ad-input" data-ad-field="roadmap-spoiler" data-ad-focus="roadmap-spoiler-${esc(n.id)}" data-ad-id="${esc(n.id)}" rows="2" maxlength="80" placeholder="简短剧情摘要">${esc(this._fieldValue(`roadmap-spoiler-${n.id}`, this._roadmapText(n, 'spoiler')))}</textarea>
                    <button type="button" class="ad-mini" data-ad-action="roadmap-edit-done">完成</button>
                ` : `
                    ${n.locked ? '' : `<button type="button" class="ad-mini" data-ad-action="roadmap-edit" data-id="${esc(n.id)}">编辑</button>`}
                    ${n.status === 'forecast' && !n.locked ? `<button type="button" class="ad-mini" data-ad-action="roadmap-reroll-node" data-id="${esc(n.id)}">重骰节点</button>` : ''}
                    ${fateAction}
                    ${staleDown ? '<button type="button" class="ad-mini" data-ad-action="reroll-roadmap-downstream">联动重骰下游</button>' : ''}
                    <button type="button" class="ad-mini" data-ad-action="roadmap-lock" data-id="${esc(n.id)}">${n.locked ? '解锁' : '锁定'}</button>
                    <button type="button" class="ad-mini" data-ad-action="roadmap-discuss" data-id="${esc(n.id)}">讨论调整</button>
                `}
            </div>`;
            const statusExplain = n.status === 'past' ? '已经发生' : (n.status === 'current' ? '当前正在发生' : '接下来预计会发生');
            return `<article class="ad-rm-node ad-rm-dag-node ad-rm-${esc(n.status)} ${n.stale ? 'ad-is-stale' : ''} ${n.locked ? 'ad-is-locked' : ''}" data-order="${n.order}" data-id="${esc(n.id)}">
                <div class="ad-rm-detail-label">节点详情 · ${statusExplain} · 点击树中任意节点切换</div>
                <div class="ad-rm-marker">${dots}</div>
                <div class="ad-rm-body">
                    <button type="button" class="ad-rm-summary" data-ad-action="roadmap-toggle" data-id="${esc(n.id)}" aria-expanded="true">
                        <span class="ad-rm-title">${esc(this._roadmapText(n, 'title') || n.title)}</span>
                        <span class="ad-rm-badges"><span class="ad-pill">${esc(statusLabel[n.status] || n.status)}</span>${this._roadmapIsMerge(n, rm.crossLinks || []) ? '<span class="ad-pill ad-is-merge">交汇</span>' : ''}${n.isPivot ? '<span class="ad-pill ad-is-fate">关键节点</span>' : ''}${n.fateRoll ? '<span class="ad-pill ad-is-fate">命运骰</span>' : ''}${n.origin === 'placeholder' ? '<span class="ad-pill ad-is-placeholder">待展开</span>' : ''}${n.origin === 'reroll' ? '<span class="ad-pill ad-is-new">已重骰</span>' : ''}${n.origin === 'random_event' ? '<span class="ad-pill ad-is-new">随机事件</span>' : ''}${n.origin === 'fate_dice' ? '<span class="ad-pill ad-is-new">命运骰</span>' : ''}${n.origin === 'local_plot' ? '<span class="ad-pill ad-is-new">随机小剧情</span>' : ''}${n.fateSuspended ? '<span class="ad-pill ad-is-warn">命运待重绑</span>' : ''}${n.stale ? '<span class="ad-pill ad-is-warn">待重推</span>' : ''}${n.locked ? '<span class="ad-pill ad-is-lock">锁定</span>' : ''}</span>
                    </button>
                    ${linkPills ? `<div class="ad-rm-links">${linkPills}</div>` : ''}
                    <div class="ad-rm-section-label">${statusExplain}的内容</div>
                    <p class="ad-rm-spoiler ${blurFuture && !isPast ? 'ad-blurred' : ''}">${esc(this._roadmapText(n, 'spoiler') || '待补充摘要')}</p>
                    ${this._roadmapText(n, 'triggerHint') ? `<p class="ad-rm-condition">触发提示：${esc(this._roadmapText(n, 'triggerHint'))}</p>` : ''}
                    ${this._roadmapText(n, 'doneWhen') ? `<p class="ad-rm-condition">节点条件：${esc(this._roadmapText(n, 'doneWhen'))}</p>` : ''}
                    ${this._fateVisualHtml(n, rm, lineById)}
                    ${isOpen ? actions : ''}
                </div>
            </article>`;
        }).join('') : `<div class="ad-empty">
            <p>${allNodes.length ? '当前筛选线路还没有站点。' : '路线图尚未建立。先准备独立 API，再手动开始精读：角色卡 + 世界书 + 已有聊天记录，提取完成后才会出现 DAG 路线图。'}</p>
            ${allNodes.length ? '' : `<button type="button" class="ad-btn" data-ad-action="bootstrap-roadmap" ${this.view.busyKind === 'deep' ? 'disabled' : ''}>${this.view.busyKind === 'deep' ? '正在精读并生成路线图…' : '开始精读并生成路线图'}</button>`}
        </div>`;

        const treeHtml = this._roadmapTreeHtml(allNodes, {
            statusLabel, lineById, filterLine: filter,
            selectedId: this.local.roadmapOpenId, crossLinks: rm.crossLinks || [], lines,
        });

        const sb = cold.storyBible || {};
        const ai = sb.authorIntent || hot.arc.authorIntent || {};
        const policy = compileTastePolicy(this.view.cardTaste || {}, settings.globalTaste || {});
        const activePrefs = [...new Set([
            ...(policy.tropeTags || []).map((t) => `偏好：${t}`),
            ...(policy.kinkTags || []).map((t) => `偏好：${t}`),
            ...(policy.styleTags || []).map((t) => `文风：${t}`),
            ...(policy.exclusionTags || []).map((t) => `排除：${t}`),
        ])].filter(Boolean);
        const hookList = (ai.hookSeeds || []).map((h) => `<li>${esc(h)}</li>`).join('');
        const theme = `<details class="ad-details ad-theme-details">
            <summary>原卡主题与生效规则</summary>
            <div class="ad-card-body">
                <div class="ad-theme-block"><div class="ad-label">核心主题</div><p class="ad-theme-text">${esc(ai.premise || '未提取')}</p></div>
                <div class="ad-theme-block"><div class="ad-label">基调</div><p class="ad-theme-text">${esc(ai.tone || '未提取')}</p></div>
                <div class="ad-theme-block"><div class="ad-label">未解钩子</div>${hookList ? `<ul class="ad-theme-hooks">${hookList}</ul>` : '<p class="ad-theme-text">未提取</p>'}</div>
                <div class="ad-theme-block"><div class="ad-label">当前生效偏好 / 排除</div>${activePrefs.length
                    ? `<div class="ad-theme-rules">${activePrefs.map((t) => `<span class="ad-pill">${esc(t)}</span>`).join('')}</div>`
                    : '<p class="ad-hint">当前沿用原卡基调</p>'}</div>
                <div class="ad-inline-actions">
                    <button type="button" class="ad-btn" data-ad-action="reread-card">重新精读世界书</button>
                </div>
            </div>
        </details>`;
        return `<section class="ad-pane ad-pane-roadmap">
            <div class="ad-current-card">当前角色卡：<strong>${esc(this._currentCardLabel())}</strong></div>
            ${this._apiErrorHtml()}
            <div class="ad-roadmap-head">
                <div class="ad-roadmap-filters">${legend}</div>
                <label class="ad-check"><input type="checkbox" data-ad-toggle="spoilerBlur" ${settings.spoilerBlur ? 'checked' : ''}><span>隐藏未来剧透</span></label>
                <span class="ad-inline-actions">
                    <button type="button" class="ad-btn ad-btn-small" data-ad-action="roll-random-event" ${this.view.busyKind || !settings.enabled ? 'disabled' : ''}>随机事件</button>
                    <button type="button" class="ad-btn ad-btn-small" data-ad-action="local-small-plots" ${this.view.busyKind ? 'disabled' : ''}>随机小剧情</button>
                    <button type="button" class="ad-btn ad-btn-small" data-ad-action="regenerate-roadmap" ${this.view.busyKind ? 'disabled' : ''}>${this.view.busyKind === 'deep' ? '重新生成中…' : '重新生成路线图'}</button>
                    <button type="button" class="ad-btn ad-btn-small" data-ad-action="reroll-roadmap-future" ${this.view.busyKind ? 'disabled' : ''}>重骰后续</button>
                    ${cold.lastRoadmapUndo ? '<button type="button" class="ad-btn ad-btn-small ad-btn-quiet" data-ad-action="undo-roadmap">回滚</button>' : ''}
                </span>
            </div>
            <div class="ad-director-note-form">
                <input type="text" class="ad-input" data-ad-note="text" maxlength="160" placeholder="临时导演纸条（1~3轮，最高优先级；只注入后台舞台指令）">
                <select class="ad-select" data-ad-note="ttl"><option value="1">1 轮</option><option value="2">2 轮</option><option value="3">3 轮</option></select>
                <button type="button" class="ad-btn ad-btn-small" data-ad-action="add-director-note">注入纸条</button>
                ${(hot.directorNotes || []).length ? '<button type="button" class="ad-btn ad-btn-small ad-btn-quiet" data-ad-action="clear-director-notes">清空纸条</button>' : ''}
            </div>
            ${(hot.directorNotes || []).length ? `<div class="ad-hint">当前纸条：${(hot.directorNotes || []).map((n) => `「${esc(n.text)}」(${esc(n.ttl)}轮)`).join(' ')}</div>` : ''}
            ${progressHtml}
            ${treeHtml}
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
                const isEditing = this.local.prefEditId === r.id;
                const tags = [];
                if (r.status === 'inferred') tags.push('<span class="ad-badge ad-is-inferred">推测</span>');
                else tags.push('<span class="ad-badge ad-is-confirmed">已确认</span>');
                tags.push(`<span class="ad-badge ad-is-perspective">${esc(PERSPECTIVE_LABELS[r.perspective] || r.perspective)}</span>`);
                if (r.polarity === 'avoid') tags.push('<span class="ad-badge ad-is-avoid">排除</span>');
                if (r.pinned) tags.push('<span class="ad-badge ad-is-pin">锁定</span>');
                if (isEditing) {
                    return `<div class="ad-pref-item ad-is-editing">
                        <div class="ad-pref-edit">
                            <input type="text" class="ad-input" data-ad-field="pref-tag" data-ad-focus="pref-tag-${esc(r.id)}" data-ad-id="${esc(r.id)}" maxlength="16" value="${esc(this._fieldValue(`pref-tag-${r.id}`, r.tag))}" placeholder="词条">
                            <input type="text" class="ad-input" data-ad-field="pref-note" data-ad-focus="pref-note-${esc(r.id)}" data-ad-id="${esc(r.id)}" maxlength="80" value="${esc(this._fieldValue(`pref-note-${r.id}`, r.note || ''))}" placeholder="备注（可选）">
                            <button type="button" class="ad-mini" data-ad-action="pref-save" data-scope="${scope}" data-category="${cat}" data-id="${esc(r.id)}">保存</button>
                            <button type="button" class="ad-mini" data-ad-action="pref-cancel">取消</button>
                        </div>
                    </div>`;
                }
                return `<div class="ad-pref-item ${r.status === 'confirmed' ? 'ad-is-confirmed' : ''}">
                    <div class="ad-pref-main"><span class="ad-pref-tag">${esc(r.tag)}</span>${tags.join('')}</div>
                    ${r.note || r.evidence ? `<div class="ad-pref-note" title="${esc(r.evidence || '')}">${esc(r.note || r.evidence)}</div>` : ''}
                    <div class="ad-pref-actions">
                        ${r.status === 'inferred' ? `<button type="button" class="ad-mini" data-ad-action="confirm-pref" data-scope="${scope}" data-category="${cat}" data-id="${esc(r.id)}">确认</button>` : ''}
                        <button type="button" class="ad-mini" data-ad-action="pref-edit" data-id="${esc(r.id)}">编辑</button>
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
        const updateNotice = this.view.updateNotice
            ? `<div class="ad-update-notice ad-update-${esc(this.view.updateNotice.kind || 'info')}">${esc(this.view.updateNotice.text || '')}</div>` : '';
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
            <div class="ad-inline-actions">
                <button type="button" class="ad-btn" data-ad-action="save-api">保存 API 设置</button>
                <button type="button" class="ad-btn ad-btn-quiet" data-ad-action="test-api" ${testing ? 'disabled' : ''}>${testing ? '测试中…' : '测试连通性'}</button>
            </div>
            ${testResult}
            <p class="ad-hint">AutoDirector 只使用这里配置的独立 API，<strong>不会默认复用酒馆主模型</strong>。如果你不填 Base URL 与 Model，后台编排会静默停用，只保留本地搜索；聊天表面不会受影响。该 API 由浏览器直接请求，必须允许 CORS。</p>
        </div>`;
        return `<section class="ad-pane ad-pane-settings">
            <section class="ad-card">
                <div class="ad-card-head"><span class="ad-card-title">当前角色卡</span><span class="ad-card-sub">随聊天/角色切换刷新</span></div>
                <div class="ad-current-card"><strong>${esc(this._currentCardLabel())}</strong></div>
            </section>
            <section class="ad-card">
                <div class="ad-card-head"><span class="ad-card-title">核心开关</span></div>
                <label class="ad-check"><input type="checkbox" data-ad-toggle="enabled" ${settings.enabled ? 'checked' : ''}><span>启用 AutoDirector</span></label>
                <label class="ad-check"><input type="checkbox" data-ad-toggle="autoLearnTaste" ${settings.autoLearnTaste ? 'checked' : ''}><span>自动学习偏好（仅本地存储）</span></label>
                <label class="ad-check"><input type="checkbox" data-ad-toggle="autoExtendRoadmap" ${settings.autoExtendRoadmap ? 'checked' : ''}><span>自动延伸路线图</span></label>
                <label class="ad-check"><input type="checkbox" data-ad-toggle="autoUpdateExtension" ${settings.autoUpdateExtension ? 'checked' : ''}><span>启动时从 GitHub 自动更新（需 Git 安装）</span></label>
                <label class="ad-check"><input type="checkbox" data-ad-toggle="useBaiBaiBook" ${settings.useBaiBaiBook ? 'checked' : ''}><span>复用柏宝书数据（只读 API；避免重复读取历史/状态）</span></label>
                <p class="ad-hint">柏宝书检测：${this.view.baiBaiAvailable ? '已就绪，可复用 getSnapshot / getHistory 公共 API' : '未检测到或尚未就绪；将回退到原始聊天读取'}。</p>
                <label class="ad-field-row"><span>判定骰子</span><select class="ad-select" data-ad-select="diceNotify"><option value="silent" ${settings.diceNotify === 'silent' ? 'selected' : ''}>后台静默</option><option value="pop" ${settings.diceNotify === 'pop' ? 'selected' : ''}>关键提示</option><option value="off" ${settings.diceNotify === 'off' ? 'selected' : ''}>关闭提示</option></select></label>
            </section>
            <section class="ad-card">
                <div class="ad-card-head"><span class="ad-card-title">插件 API（OpenAI 兼容）</span><span class="ad-card-sub">必须自己设置 · 不使用酒馆主 API</span></div>
                ${apiForm}
                ${this._apiErrorHtml()}
            </section>
            <section class="ad-card">
                <div class="ad-card-head"><span class="ad-card-title">自定义提示词</span><span class="ad-card-sub">头部 / 尾部</span></div>
                <label class="ad-label">应用目标</label>
                <select class="ad-select" data-ad-select="customPromptTarget">
                    <option value="actor" ${settings.customPromptTarget === 'actor' ? 'selected' : ''}>演员提示词（主流式临时注入）</option>
                    <option value="director" ${settings.customPromptTarget === 'director' ? 'selected' : ''}>导演后台 LLM（精读/合编/重骰等）</option>
                    <option value="both" ${settings.customPromptTarget === 'both' ? 'selected' : ''}>两者都加</option>
                </select>
                <label class="ad-label">头部提示词（放在最前）</label>
                <textarea class="ad-input" data-ad-field="customPromptHead" data-ad-focus="customPromptHead" rows="3" maxlength="8000" placeholder="例如：本轮严格遵守以下规则…">${esc(this._fieldValue('customPromptHead', settings.customPromptHead || ''))}</textarea>
                <label class="ad-label">尾部提示词（追加在最后）</label>
                <textarea class="ad-input" data-ad-field="customPromptTail" data-ad-focus="customPromptTail" rows="3" maxlength="8000" placeholder="例如：输出前自检以上规则…">${esc(this._fieldValue('customPromptTail', settings.customPromptTail || ''))}</textarea>
                <div class="ad-inline-actions"><button type="button" class="ad-btn" data-ad-action="save-custom-prompts">保存自定义提示词</button></div>
                <p class="ad-hint">头部插在目标提示词最前，尾部追加在最后。目标=导演时，建议只写对编排/JSON 不产生冲突的补充要求；目标=演员时，内容会进入主聊天的临时提示词。</p>
            </section>
            <section class="ad-card">
                <div class="ad-card-head"><span class="ad-card-title">扩展更新</span><span class="ad-card-sub">GitHub 公开仓库</span></div>
                ${updateNotice || '<p class="ad-hint">通过 GitHub 仓库 URL 安装后可自动检查更新；本地手动复制目录无法更新。</p>'}
                <div class="ad-inline-actions">
                    <button type="button" class="ad-btn ad-btn-quiet" data-ad-action="check-update" ${this.view.updateBusy ? 'disabled' : ''}>${this.view.updateBusy ? '检查中…' : '检查 GitHub 更新'}</button>
                </div>
                <p class="ad-hint">仓库：<code>https://github.com/RenwickQiu/auto-director</code>。更新使用宿主 Git 接口，完成后按提示刷新页面。</p>
            </section>
            <details class="ad-details"><summary>高级设置</summary>
                <div class="ad-settings-grid">
                    <label class="ad-field-row"><span>剧情基调</span><select class="ad-select" data-ad-select="storyTone">${Object.entries(STORY_TONE_LABELS).map(([v, label]) => `<option value="${v}" ${settings.storyTone === v ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
                    <label class="ad-field-row"><span>叙事节奏档位</span><select class="ad-select" data-ad-select="narrativePace">${Object.entries(NARRATIVE_PACE_LABELS).map(([v, label]) => `<option value="${v}" ${settings.narrativePace === v ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
                    <label class="ad-check"><input type="checkbox" data-ad-toggle="pauseRoadmap" ${settings.pauseRoadmap ? 'checked' : ''}><span>暂停自动推主线（慢炖与暂停态不因 flatStreak ≥ 2 推路线）</span></label>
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
                <p class="ad-hint">存储监控：热快照 ${Number(this.view.storage?.hotFloors || 0)} 楼 / ${Number(this.view.storage?.hotCopies || 0)} 份 / ${Math.round(Number(this.view.storage?.hotBytes || 0) / 1024)} KB；冷数据 ${Math.round(Number(this.view.storage?.coldBytes || 0) / 1024)} KB。单楼热快照上限 4KB，超出会自动压缩；每楼默认只保留当前与最近 4 个 swipe 的副本。</p>
            </details>
        </section>`;
    }

    _readCustomPrompts() {
        const settings = this.view.settings || {};
        const read = (key, fallback) => {
            if (Object.prototype.hasOwnProperty.call(this.drafts, key)) return this.drafts[key];
            const el = this.drawer?.querySelector(`[data-ad-focus="${key}"]`);
            return el ? el.value : (fallback || '');
        };
        const targetEl = this.drawer?.querySelector('[data-ad-select="customPromptTarget"]');
        return {
            head: read('customPromptHead', settings.customPromptHead),
            tail: read('customPromptTail', settings.customPromptTail),
            target: targetEl ? targetEl.value : (settings.customPromptTarget || 'actor'),
        };
    }

    _saveCustomPrompts() {
        const form = this._readCustomPrompts();
        this.controller.saveCustomPrompts(form);
        delete this.drafts.customPromptHead;
        delete this.drafts.customPromptTail;
        this.applyView(this.controller.getView());
    }

    _logsHtml() {
        const allLogs = Array.isArray(this.view.logs) ? this.view.logs : [];
        const failureCount = allLogs.filter((l) => l.status === 'error').length;
        const logs = (this.local.logErrorsOnly ? allLogs.filter((l) => l.status === 'error') : allLogs).slice().reverse();
        const rows = logs.map((l) => {
            const status = ['ok', 'error', 'stale', 'info'].includes(l.status) ? l.status : 'ok';
            const time = l.at ? new Date(l.at).toLocaleString() : '';
            const input = String(l.input || '');
            const output = String(l.output || '');
            const error = String(l.error || '');
            return `<details class="ad-log-item">
                <summary>
                    <span class="ad-log-kind">${esc(l.kind || 'llm')}</span>
                    ${l.channel ? `<span class="ad-log-channel">${esc(l.channel)}</span>` : ''}
                    <span class="ad-log-status ad-log-${status}">${status === 'ok' ? '成功' : status === 'error' ? '失败' : status === 'stale' ? '已过期' : '信息'}</span>
                    <span class="ad-log-time">${esc(time)}</span>
                    <span class="ad-log-duration">${Number(l.durationMs || 0)}ms</span>
                    ${error ? `<span class="ad-log-brief ad-log-error-brief" title="${esc(error)}">${esc(error.slice(0, 160))}${error.length > 160 ? '…' : ''}</span>` : ''}
                    ${l.note ? `<span class="ad-log-brief ad-log-note" title="${esc(l.note)}">${esc(String(l.note).slice(0, 200))}${String(l.note).length > 200 ? '…' : ''}</span>` : ''}
                </summary>
                <div class="ad-log-body">
                    ${(l.model || l.timeoutMs || l.errorKind) ? `<div class="ad-log-request">${[
                        l.model ? `模型：${esc(l.model)}` : '',
                        l.timeoutMs ? `超时：${Math.round(Number(l.timeoutMs) / 100) / 10}s` : '',
                        l.errorKind ? `错误类型：${esc(l.errorKind)}` : '',
                    ].filter(Boolean).join(' · ')}</div>` : ''}
                    ${l.note ? `<div class="ad-log-block"><div class="ad-log-label">说明</div><pre>${esc(l.note)}</pre></div>` : ''}
                    <div class="ad-log-block"><div class="ad-log-label">输入</div><pre>${esc(input || '（无）')}</pre></div>
                    <div class="ad-log-block"><div class="ad-log-label">输出</div><pre>${esc(output || '（无）')}</pre></div>
                    ${error ? `<div class="ad-log-block ad-log-error"><div class="ad-log-label">错误</div><pre>${esc(error)}</pre></div>` : ''}
                </div>
            </details>`;
        }).join('');
        return `<section class="ad-pane ad-pane-logs">
            <div class="ad-log-head">
                <div><strong>运行日志</strong><span class="ad-card-sub">最近 ${logs.length} 条 · 失败 ${failureCount} 条 · 每步输入/输出</span></div>
                <span class="ad-inline-actions">
                    <button type="button" class="ad-tab-mini ${this.local.logErrorsOnly ? '' : 'ad-is-active'}" data-ad-action="log-filter" data-value="all">全部</button>
                    <button type="button" class="ad-tab-mini ${this.local.logErrorsOnly ? 'ad-is-active' : ''}" data-ad-action="log-filter" data-value="errors">只看失败 (${failureCount})</button>
                    <button type="button" class="ad-btn ad-btn-quiet ad-btn-small" data-ad-action="clear-logs" ${allLogs.length ? '' : 'disabled'}>清空日志</button>
                </span>
            </div>
            ${this._apiErrorHtml()}
            <p class="ad-hint">记录演员临时提示词、精读/合编/重骰/补牌/导演私聊/连通性测试的请求与输出；可能包含世界书、路线图和隐藏剧情。失败请求会保留错误类型、模型、超时设置和原始错误链；错误日志优先于普通成功日志保留。</p>
            ${rows || '<div class="ad-empty"><p>暂无运行日志。准备回合、精读路线图、测试连通性或运行后台编排后会出现在这里。</p></div>'}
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
            if (this._suppressOrbClickUntil > Date.now()) return;
            this.setOpen(!this.local.open);
            return;
        }
        const btn = event.target.closest('[data-ad-action]');
        if (!btn) return;
        const action = btn.getAttribute('data-ad-action');
        const value = btn.getAttribute('data-ad-value') ?? btn.getAttribute('data-value');
        const id = btn.getAttribute('data-ad-id') ?? btn.getAttribute('data-id');
        const tab = btn.getAttribute('data-tab');
        const index = btn.getAttribute('data-index');
        const c = this.controller;
        switch (action) {
            case 'close-drawer': this.setOpen(false); break;
            case 'toggle-enabled': c.patchSettings({ enabled: !this.view.settings.enabled }); break;
            case 'set-tab':
                this.local.tab = ['roadmap', 'director', 'taste', 'settings', 'logs'].includes(tab) ? tab : 'roadmap';
                this._renderDrawer();
                break;
            case 'reread-card': this._run(c.rereadCardAndLore()); break;
            case 'regenerate-roadmap': this._run(c.regenerateRoadmap()); break;
            case 'local-small-plots': this._run(c.generateLocalSmallPlots()); break;
            case 'bootstrap-roadmap': this._run(c.startDeepRead()); break;
            case 'toggle-author-lock': c.toggleAuthorIntentLock(); break;
            case 'send-director': this._sendDirector(); break;
            case 'apply-patches': c.applyPatches(Number(index)); break;
            case 'undo-patch': c.undoPatch(); break;
            case 'clear-director-chat': c.clearDirectorChat(); break;
            case 'test-api': this._testApi(); break;
            case 'save-api': this._saveApi(); break;
            case 'save-custom-prompts': this._saveCustomPrompts(); break;
            case 'clear-logs': c.clearRunLog(); this._renderDrawer(); break;
            case 'log-filter':
                this.local.logErrorsOnly = value === 'errors';
                this._renderDrawer();
                break;
            case 'check-update': this._run(c.checkExtensionUpdate({ auto: false })); break;
            case 'set-taste-scope':
                this.local.tasteScope = btn.getAttribute('data-scope') === 'global' ? 'global' : 'card';
                this._renderDrawer();
                break;
            case 'export-taste': this._downloadTaste(); break;
            case 'import-taste': this.drawer?.querySelector('[data-ad-taste-import]')?.click(); break;
            case 'toggle-customfit-lock': c.toggleCustomFitLock(); break;
            case 'roadmap-filter':
                this.local.roadmapLine = value || 'all';
                this.local.roadmapOpenId = null;
                this.local.roadmapEditId = null;
                this._renderDrawer();
                break;
            case 'roadmap-toggle': {
                const node = this.view.hot.roadmap?.nodes?.find((n) => n.id === id);
                if (node && this.local.roadmapLine !== 'all' && !(node.lineIds || []).includes(this.local.roadmapLine) && (node.lineIds || []).length < 2) this.local.roadmapLine = 'all';
                // Selection is a switch, not a toggle-off: clicking the current
                // node again must keep its detail card visible.
                this.local.roadmapOpenId = id || null;
                this.local.roadmapEditId = null;
                this._renderDrawer();
                break;
            }
            case 'roadmap-jump': {
                const node = this.view.hot.roadmap?.nodes?.find((n) => n.id === id);
                if (node && this.local.roadmapLine !== 'all' && !(node.lineIds || []).includes(this.local.roadmapLine) && (node.lineIds || []).length < 2) this.local.roadmapLine = 'all';
                this.local.roadmapOpenId = id;
                this.local.roadmapEditId = null;
                this._renderDrawer();
                break;
            }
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
            case 'reroll-fate-die': c.rerollFateDie(id); break;
            case 'reroll-vibe-die': c.rerollVibeDie(id); break;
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
            case 'reroll-roadmap-downstream': this._run(c.rerollRoadmapDownstream()); break;
            case 'roll-random-event': {
                const lineId = this.local.roadmapLine && this.local.roadmapLine !== 'all' ? this.local.roadmapLine : null;
                this._run(c.drawRandomEvent({ lineId, manual: true }));
                break;
            }
            case 'add-director-note': {
                const input = this.drawer?.querySelector('[data-ad-note="text"]');
                const ttlEl = this.drawer?.querySelector('[data-ad-note="ttl"]');
                if (c.addDirectorNote(input?.value || '', Number(ttlEl?.value) || 1)) {
                    if (input) input.value = '';
                    this._renderDrawer();
                }
                break;
            }
            case 'clear-director-notes': c.clearDirectorNotes(); break;
            case 'undo-roadmap': c.undoRoadmapChange(); break;
            case 'confirm-pref': c.confirmPreferenceItem(btn.getAttribute('data-scope'), btn.getAttribute('data-category'), btn.getAttribute('data-id')); break;
            case 'pin-pref': c.togglePreferencePin(btn.getAttribute('data-scope'), btn.getAttribute('data-category'), btn.getAttribute('data-id')); break;
            case 'delete-pref': c.deletePreferenceItem(btn.getAttribute('data-scope'), btn.getAttribute('data-category'), btn.getAttribute('data-id')); break;
            case 'promote-pref': c.promotePreferenceItem(btn.getAttribute('data-category'), btn.getAttribute('data-id')); break;
            case 'add-pref': this._addPreference(btn.getAttribute('data-category')); break;
            case 'pref-edit': this.local.prefEditId = id; this._renderDrawer(); break;
            case 'pref-cancel':
                this.local.prefEditId = null;
                for (const key of Object.keys(this.drafts)) if (key.startsWith('pref-')) delete this.drafts[key];
                this._renderDrawer();
                break;
            case 'pref-save': {
                const tag = String(this._fieldValue(`pref-tag-${id}`, this.drawer?.querySelector(`[data-ad-field="pref-tag"][data-ad-id="${id}"]`)?.value || ''));
                const note = String(this._fieldValue(`pref-note-${id}`, this.drawer?.querySelector(`[data-ad-field="pref-note"][data-ad-id="${id}"]`)?.value || ''));
                const ok = c.editPreferenceItem(btn.getAttribute('data-scope'), btn.getAttribute('data-category'), id, { tag, note });
                this.local.prefEditId = null;
                for (const key of Object.keys(this.drafts)) if (key.startsWith('pref-')) delete this.drafts[key];
                if (!ok) this.applyView(c.getView());
                break;
            }
            case 'analyze-pref': this._run(c.analyzeProfileAndTune()); break;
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

    _readApiForm() {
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
        return {
            useSecondary: true,
            baseUrl: read('baseUrl'),
            apiKey: read('apiKey'),
            model: read('model'),
            maxTokens: Number(read('maxTokens')),
            timeoutMs: Number(read('timeoutMs')),
            disableThinking: toggle('disableThinking'),
            streaming: toggle('streaming'),
        };
    }

    _saveApi() {
        const api = this._readApiForm();
        this.controller.saveApiSettings(api);
        for (const key of Object.keys(this.drafts)) if (key.startsWith('api.')) delete this.drafts[key];
        this.applyView(this.controller.getView());
    }

    _testApi() {
        const api = this._readApiForm();
        // Clicking 测试连通性 also commits the form, so a successful test is not
        // lost when the drawer re-renders or the page reloads.
        this.controller.saveApiSettings(api);
        for (const key of Object.keys(this.drafts)) if (key.startsWith('api.')) delete this.drafts[key];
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
        if (String(field).startsWith('pref-')) return;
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
            case 'autoLearnTaste': c.patchSettings({ autoLearnTaste: t.checked }); break;
            case 'autoExtendRoadmap': c.patchSettings({ autoExtendRoadmap: t.checked }); break;
            case 'autoUpdateExtension': c.patchSettings({ autoUpdateExtension: t.checked }); break;
            case 'useBaiBaiBook': c.patchSettings({ useBaiBaiBook: t.checked }); break;
            case 'enabled': c.patchSettings({ enabled: t.checked }); break;
            case 'autoPlay': c.patchSettings({ autoPlay: t.checked }); break;
            case 'showQuickReplies': c.patchSettings({ showQuickReplies: t.checked }); break;
            case 'pauseRoadmap': c.patchSettings({ pauseRoadmap: t.checked }); break;
            case 'api.disableThinking': c.patchSettings({ api: { disableThinking: t.checked } }); break;
            case 'api.streaming': c.patchSettings({ api: { streaming: t.checked } }); break;
            default: break;
        }
        this.applyView(c.getView());
    }

    _onSelect(t) {
        const name = t.getAttribute('data-ad-select');
        if (name === 'diceNotify') this.controller.patchSettings({ diceNotify: t.value });
        else if (name === 'storyTone') this.controller.patchSettings({ storyTone: t.value });
        else if (name === 'narrativePace') this.controller.patchSettings({ narrativePace: t.value });
        else if (name === 'romancePace') this.controller.patchSettings({ romancePace: t.value });
        else if (name === 'castFocusMode') this.controller.patchSettings({ castFocusMode: t.value });
        else if (name === 'customPromptTarget') this.controller.patchSettings({ customPromptTarget: t.value });
        this.applyView(this.controller.getView());
    }

    _commitField(field, el, value) {
        const c = this.controller;
        if (field === 'author-premise') {
            c.editAuthorIntent('premise', value);
        } else if (field === 'author-tone') {
            c.editAuthorIntent('tone', value);
        } else if (field === 'author-seeds') {
            c.editAuthorIntent('hookSeeds', lines(value));
        } else if (field === 'recentFloorsForReplan') {
            c.patchSettings({ memorySources: { recentFloorsForReplan: Number(value) } });
        } else if (field === 'deepReadMaxChars') {
            c.patchSettings({ memorySources: { deepReadMaxChars: Number(value) } });
        } else if (field.startsWith('customfit.')) {
            c.editCustomFit(field.slice(10), value);
        } else if (field === 'roadmap-title') {
            c.editRoadmapNode(el.getAttribute('data-ad-id'), { title: value });
        } else if (field === 'roadmap-spoiler') {
            c.editRoadmapNode(el.getAttribute('data-ad-id'), { spoiler: value });
        } else if (field === 'customPromptHead') {
            c.patchSettings({ customPromptHead: value });
        } else if (field === 'customPromptTail') {
            c.patchSettings({ customPromptTail: value });
        } else if (field.startsWith('api.')) {
            const key = field.slice(4);
            const numeric = ['maxTokens', 'timeoutMs'].includes(key);
            c.patchSettings({ api: { [key]: numeric ? Number(value) : value } });
        }
    }

    _onKeyDown(event) {
        if (!this.local.open) return;
        if (event.key === 'Escape') {
            this.setOpen(false);
            return;
        }
        const t = event.target;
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
        if (this.orb) this.orb.removeEventListener('pointerdown', this._onOrbPointerDown);
        if (typeof window !== 'undefined') {
            window.removeEventListener('pointermove', this._onOrbPointerMove);
            window.removeEventListener('pointerup', this._onOrbPointerUp);
            window.removeEventListener('pointercancel', this._onOrbPointerUp);
            window.removeEventListener('resize', this._onWindowResize);
        }
        if (this.dockRetryTimer) clearInterval(this.dockRetryTimer);
        if (this.dock) this.dock.remove();
        if (this.root) this.root.remove();
        this._clearRollTimers();
    }
}

function deterministicList(html, empty) {
    return html ? `<ul class="ad-deck-list">${html}</ul>` : empty;
}
