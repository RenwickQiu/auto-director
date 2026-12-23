/**
 * AutoDirector entry — mounts UI, binds SillyTavern events and runs all
 * foreground preparation / background orchestration. Host access goes through
 * adapter.js; core logic is pure and unit-tested.
 */
import * as adapter from './adapter.js';
import { createUI } from './ui.js';
import {
    normalizeHotState, normalizeColdState, normalizeSettings, fitSnapshot, deepClone, defaultHotState, normalizeRoll, isPlainObject,
    LIMITS, ROADMAP_LIMITS, ROADMAP_PALETTE, cleanString, normalizeVoice, repairJson, applyDirectorPatches, undoDirectorPatches, normalizeL2Node,
    normalizeRoadmap, rerollRoadmapNode as rerollRoadmapNodePure, rerollRoadmapFuture as rerollRoadmapFuturePure,
    makeRoadmapUndo, undoRoadmap as undoRoadmapPure, roadmapForecastCount, archiveRoadmapPast, ensureCharacterRoutes, applyRoadmapForecastPlan,
} from './schema.js';
import {
    findLatestSnapshot, buildActorPrompt, postGenerationUpdate, decideTurnRoll, applyTurnDecision,
    shouldRunDirector, needsBootstrap, resolveCastFocus, getRecentAssistantTexts, buildRecentDialogue,
    canAutoContinue, getAutoTurnLimit, applyL1Reroll, applyDirectorResponse, sanitizeChoices,
    makeFallbackCue, pickActor, evaluateIntimateRest, rollCharacterRandomEvent,
    availableCastNames, isFocusSceneLocked, arbitrateDramaticBudget,
    inferCoreCastSeedsFromWorld, mergeCastSeeds, buildLocalSmallPlotSeeds,
} from './engine.js';
import {
    buildDeepRead, buildWorldSkeleton, selectSummaryEntries, summarizeExternalMemory,
} from './lore.js';
import { advanceFateDice, rerollFateForNode, rerollVibeForNode, findFateTargetNode } from './fate.js';
import { diagnoseBagu } from './bagu.js';
import { formatBaiBaiContext, baiBaiComplete, baiBaiCastSeeds } from './baibai.js';
import { drawFallbackChoices, drawTemplate } from './templates.js';
import {
    buildSpineMessages, parseSpineResponse, buildFallbackBootstrap, buildChunkExtractMessages, parseChunkExtractResponse,
    formatChunkNotes, buildEventBatchMessages, parseEventBatchResponse, buildReplanMessages, applyReplanResponse,
    buildCombinedMessages, parseCombinedResponse, selectCombinedInputs, buildDirectorChatMessages, parseDirectorChatResponse,
    buildL1RerollMessages, applyL1RerollResult, createDirectorLock, createDirectorRunner, invalidateDirectorLock,
    buildRoadmapRerollMessages, parseRoadmapRerollResponse,
} from './director.js';
import {
    appendFeedback, makeFloorFeedback, makeDirectFeedback, makeDirectorPreferenceFeedback, makeInferredCandidateFeedback, normalizeFeedbackQueue,
    normalizeTaste, normalizePlayProfile, normalizeCustomFit, normalizeDeckTilt, normalizeDismissedGuesses, TASTE_CATEGORIES,
    applyProfileUpdate, applyProfileReview, commitProfileReview, buildLocalCustomFit, mergeCustomFit, updateProfileField, dismissProfileGuess,
    promoteProfileToGlobal, promoteToGlobal, buildProfileReviewMessages, buildTasteDistillMessages, applyTastePatches,
    updateTasteRule, deleteTasteRule, toggleTastePinned, positiveStyleRules, mergedTasteRules, importTasteBundle, exportTasteBundle,
    isSubstantivePlayerInput, extractUserDelta, summarizeCustomInput, mapChoiceTone, summarizeOutcome, makeBehaviorRecord,
    textSig, reconcileBehaviorDigest, rollbackBehaviorDigest, appendBehaviorDigest, DISTILL_THRESHOLD, emptyPlayProfile,
    PREFERENCE_CATEGORIES, applyPreferenceUpdates, manualAddPreference, editPreference, confirmPreference, deletePreference, togglePreferencePinned,
    dismissPreference, promotePreferenceToGlobal, preferenceExclusionTerms, compileTastePolicy,
} from './taste.js';

function mergeDeep(base, patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return patch;
    const out = (base && typeof base === 'object' && !Array.isArray(base)) ? { ...base } : {};
    for (const [k, v] of Object.entries(patch)) {
        if (v && typeof v === 'object' && !Array.isArray(v)) out[k] = mergeDeep(out[k], v);
        else out[k] = v;
    }
    return out;
}

function logUnexpected(context, e) {
    console.warn(`[AutoDirector] ${context}`, e);
}

function withCustomHead(text, head) {
    const h = String(head ?? '').trim();
    const body = String(text ?? '');
    return h ? `${h}${body ? `\n\n${body}` : ''}` : body;
}

function withCustomTail(text, tail) {
    const t = String(tail ?? '').trim();
    const body = String(text ?? '');
    return t ? `${body}${body ? '\n\n' : ''}${t}` : body;
}

function formatLlmLogInput(systemPrompt, prompt) {
    const parts = [];
    if (String(systemPrompt || '').trim()) parts.push(`【systemPrompt】\n${systemPrompt}`);
    parts.push(`【prompt】\n${prompt}`);
    return parts.join('\n\n');
}

function tasteErrorText(reason) {
    if (reason === 'duplicate') return '已有相同规则，未覆盖。';
    if (reason === 'empty-rule') return '规则不能为空。';
    if (reason === 'bad-category') return '规则分类不合法。';
    return '规则未能保存。';
}

export class AutoDirectorApp {
    constructor() {
        this.settings = normalizeSettings(adapter.readGlobalSettings() || {});
        this.hot = normalizeHotState({});
        this.cold = normalizeColdState(adapter.readChatCold() || {});
        this.chatId = '';
        this.charInfo = null;
        this.coreCastCount = 1;
        this.directorLock = createDirectorLock();
        this.privateLock = createDirectorLock();
        this.tasteLock = createDirectorLock();
        this.logSeq = 0;
        this.dailyRunner = createDirectorRunner({
            lock: this.directorLock,
            callLLM: (req) => this.invokeLLM(req, 'daily'),
        });
        this.privateRunner = createDirectorRunner({
            lock: this.privateLock,
            callLLM: (req) => this.invokeLLM(req, 'private'),
        });
        this.tasteRunner = createDirectorRunner({
            lock: this.tasteLock,
            callLLM: (req) => this.invokeLLM(req, 'taste'),
        });

        this.cardTaste = normalizeTaste({});
        this.cardProfile = normalizePlayProfile({});
        this.tasteBusy = false;
        this.tasteOp = 0;
        this.autoTasteTimer = null;
        this.profileAutoRunning = false;
        this.tasteNotice = null;

        this.pendingTurn = null;
        this.generationNonce = 0;
        this.preparedNonce = -1;
        this.baguNote = '';
        this.wishDirty = false;
        this.skipNextRoll = false;
        this.pendingChoiceId = null;
        this.lastChoiceBase = '';
        this.autoTurns = 0;
        this.autoTimer = null;
        this.wishTimer = null;
        this.bootstrapTimer = null;
        this.cardPersistTimer = null;
        this.pendingCardWrite = null;
        this.updateBusy = false;
        this.updateNotice = null;
        this.updateCheckTimer = null;
        this.lastTurn = null;
        this.lastFinalizedKey = '';
        this.lastSnapshotFloor = null;
        this.lastWorldEntries = [];

        this.dailyOp = 0;
        this.privateOp = 0;
        this.dailyBusyKind = null;
        this.dailyOwner = null;
        this.privateBusy = false;
        this.dailyIdleWaiters = [];
        this.deepRunning = false;

        this.listeners = new Set();
        this.emitQueued = false;
        this.ui = null;
        this.started = false;
        this.status = { text: '就绪', kind: 'idle', at: 0 };
        this.privateError = null;
        this.apiTest = null;
        this.apiError = null;
        this._interceptor = null;
    }

    /* ------------------------------------------------------------ */
    /* Pub/sub + view                                               */
    /* ------------------------------------------------------------ */

    subscribe(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    emit() {
        if (this.emitQueued) return;
        this.emitQueued = true;
        queueMicrotask(() => {
            this.emitQueued = false;
            const view = this.getView();
            for (const fn of [...this.listeners]) {
                try { fn(view); } catch (e) { logUnexpected('listener', e); }
            }
        });
    }

    getView() {
        return {
            settings: this.settings,
            hot: this.hot,
            cold: this.cold,
            cardTaste: this.cardTaste,
            cardProfile: this.cardProfile,
            tasteBusy: this.tasteBusy,
            tasteNotice: this.tasteNotice,
            feedbackCount: Array.isArray(this.cold.feedbackQueue) ? this.cold.feedbackQueue.length : 0,
            characters: this.charInfo,
            chatId: this.chatId,
            busyKind: this.dailyBusyKind,
            privateBusy: this.privateBusy,
            status: this.status,
            privateError: this.privateError,
            apiTest: this.apiTest,
            apiError: this.apiError,
            updateNotice: this.updateNotice,
            updateBusy: this.updateBusy,
            logs: this.cold?.runLog || [],
            roadmapTexts: this.cold?.roadmapTexts || {},
            baiBaiAvailable: (() => {
                try { return !!(globalThis.STBaiBaiBook && globalThis.STBaiBaiBook.apiVersion === 1); } catch { return false; }
            })(),
            baiBaiProgress: this.baiBaiProgress(),
            pendingChoiceId: this.pendingChoiceId,
            skipNextRoll: this.skipNextRoll,
            autoTurns: this.autoTurns,
            maxAutoTurns: getAutoTurnLimit(this.settings),
            stateFloor: this.stateFloor(),
            hasMessages: adapter.getChat().length > 0,
            storage: adapter.getStorageStats(),
        };
    }

    setStatus(text, kind = 'idle') {
        this.status = { text, kind, at: Date.now() };
        this.emit();
    }

    /* ------------------------------------------------------------ */
    /* Boot / host events                                           */
    /* ------------------------------------------------------------ */

    start() {
        if (this.started) return this;
        this.started = true;
        this.hot = normalizeHotState(this.hot);
        this.cold = normalizeColdState(this.cold);
        this.charInfo = adapter.readCharacterCards();
        this.coreCastCount = this.charInfo.coreCastCount;
        adapter.writeGlobalSettings(this.settings);
        void adapter.persistSettings();
        adapter.registerFloorFeedback({
            onFeedback: (payload) => this.rateFloor(payload?.floorId, payload?.verdict, payload?.note),
            getState: (floorId) => {
                const entry = normalizeFeedbackQueue(this.cold.feedbackQueue)
                    .find((e) => (e.kind === 'floor_up' || e.kind === 'floor_down') && e.floorId === Number(floorId));
                return entry ? { verdict: entry.kind === 'floor_up' ? 'up' : 'down', note: entry.note } : null;
            },
        });
        this.hydrateFromChat({ silent: true });
        if (typeof adapter.subscribeBaiBaiBook === 'function') {
            try { this.baiBaiUnsubscribe = adapter.subscribeBaiBaiBook(() => this.emit()); } catch { this.baiBaiUnsubscribe = null; }
        }
        this.ui = createUI(this);
        this.ui.mount();
        this.bindEvents();
        this.registerInterceptor();
        this.bindUnloadFlush();
        this.emit();
        this.scheduleUpdateCheck();
        return this;
    }

    scheduleUpdateCheck() {
        if (!this.settings.autoUpdateExtension || this.updateCheckTimer) return;
        if (typeof adapter.getExtensionGitState !== 'function' || typeof adapter.updateExtensionViaHost !== 'function') return;
        this.updateCheckTimer = setTimeout(() => {
            this.updateCheckTimer = null;
            if (!this.settings.autoUpdateExtension) return;
            void this.checkExtensionUpdate({ auto: true }).catch((e) => logUnexpected('checkExtensionUpdate', e));
        }, 2500);
        this.updateCheckTimer?.unref?.();
    }

    async checkExtensionUpdate({ auto = false } = {}) {
        if (auto && !this.settings.autoUpdateExtension) return false;
        if (this.updateBusy) return false;
        if (typeof adapter.getExtensionGitState !== 'function' || typeof adapter.updateExtensionViaHost !== 'function') {
            if (!auto) {
                this.updateNotice = { kind: 'warn', text: '当前宿主不支持扩展 Git 更新接口。' };
                this.emit();
            }
            return false;
        }
        this.updateBusy = true;
        this.updateNotice = { kind: 'info', text: '正在检查 GitHub 更新…' };
        this.emit();
        try {
            const state = await adapter.getExtensionGitState('auto-director');
            if (!state?.supported) {
                this.updateNotice = { kind: 'warn', text: '当前扩展不是通过 Git 安装的，无法自动更新；请用 GitHub 仓库 URL 安装。' };
                this.emit();
                return false;
            }
            if (state.isUpToDate) {
                this.updateNotice = { kind: 'ok', text: `已是最新版本${state.currentCommitHash ? `（${String(state.currentCommitHash).slice(0, 7)}）` : ''}。` };
                this.emit();
                return false;
            }
            this.updateNotice = { kind: 'info', text: '发现 GitHub 新提交，正在更新…' };
            this.emit();
            const res = await adapter.updateExtensionViaHost('auto-director');
            if (res?.isUpToDate) {
                this.updateNotice = { kind: 'ok', text: '已是最新版本。' };
                this.emit();
                return false;
            }
            const hash = String(res?.shortCommitHash || '').slice(0, 7);
            this.updateNotice = { kind: 'ok', text: `已从 GitHub 更新${hash ? `到 ${hash}` : ''}，刷新页面后生效。` };
            this.setStatus('扩展已从 GitHub 更新，刷新后生效', 'ok');
            if (auto && !adapter.isGenerating() && !adapter.hasInputDraft()
                && typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
                const reloadKey = 'autoDirector.updateReloaded';
                let lastReload = '';
                try { lastReload = sessionStorage.getItem(reloadKey) || ''; } catch { /* storage unavailable */ }
                if (lastReload !== (hash || 'updated')) {
                    try { sessionStorage.setItem(reloadKey, hash || 'updated'); } catch { /* storage unavailable */ }
                    this.flushCardPersist();
                    this.updateCheckTimer = setTimeout(() => {
                        this.updateCheckTimer = null;
                        try { window.location.reload(); } catch { /* noop */ }
                    }, 1500);
                    this.updateCheckTimer?.unref?.();
                }
            }
            return true;
        } catch (e) {
            this.updateNotice = { kind: 'warn', text: `更新失败：${e?.message || '未知错误'}` };
            this.setStatus('扩展自动更新失败', 'warn');
            return false;
        } finally {
            this.updateBusy = false;
        }
    }

    bindUnloadFlush() {
        try {
            if (typeof window === 'undefined' || typeof window.addEventListener !== 'function' || this._unloadFlushHandler) return;
            this._unloadFlushHandler = () => { try { this.flushCardPersist(); } catch { /* noop */ } };
            window.addEventListener('beforeunload', this._unloadFlushHandler);
        } catch { /* noop */ }
    }

    bindEvents() {
        const es = adapter.getEventSource();
        const ev = adapter.getEvents();
        if (!es || !ev) {
            console.warn('[AutoDirector] eventSource/event_types unavailable; extension runs in reduced mode');
            return;
        }
        const on = (name, fn) => { if (ev[name]) es.on(ev[name], fn); };
        on('CHAT_CHANGED', () => this.onChatChanged());
        on('CHAT_LOADED', () => this.onChatChanged());
        on('GENERATION_STARTED', (type, options, dryRun) => this.onGenerationStarted(type, options, dryRun));
        on('GENERATION_STOPPED', () => this.onGenerationStopped());
        on('MESSAGE_SENT', () => this.onMessageSent());
        on('MESSAGE_RECEIVED', (id, type) => {
            void this.finalizeMessage(id, type).catch((e) => logUnexpected('finalizeMessage', e));
        });
        for (const name of ['MESSAGE_DELETED', 'MESSAGE_EDITED', 'MESSAGE_UPDATED', 'MESSAGE_SWIPED', 'MESSAGE_SWIPE_DELETED', 'CHAT_DELETED', 'GROUP_CHAT_DELETED']) {
            on(name, () => this.onChatMutated());
        }
        on('CHARACTER_MESSAGE_RENDERED', () => { try { adapter.decorateRollTags(); this.ui?.scheduleDockRetry?.(); } catch { /* noop */ } });
        on('USER_MESSAGE_RENDERED', () => { try { adapter.decorateRollTags(); } catch { /* noop */ } });
        on('MORE_MESSAGES_LOADED', () => { try { adapter.decorateRollTags(); } catch { /* noop */ } });
        on('CHAT_CHANGED', () => { try { adapter.decorateRollTags(); } catch { /* noop */ } });
        // The manifest generate_interceptor is the one and only native path. Do
        // not also subscribe to GENERATION_AFTER_COMMANDS: hosts that support the
        // manifest hook would otherwise prepare the same turn twice.
    }

    onChatChanged() {
        this.dailyRunner.abort();
        this.privateRunner.abort();
        this.hydrateFromChat();
    }

    onGenerationStarted(type, _options, dryRun) {
        if (dryRun) return;
        if (!type) return;
        // Non-player generations must not roll dice, consume queues or move state.
        if (type === 'quiet' || type === 'impersonate') return;
        const chatId = adapter.getChatId();
        const previous = this.pendingTurn;
        // Hosts may call the interceptor before or after GENERATION_STARTED.
        // Preserve a just-prepared turn instead of wiping the temp prompt/state.
        const keepPrepared = !!previous
            && previous.chatId === chatId
            && previous.type === type
            && previous.nonce === this.generationNonce
            && (Date.now() - (previous.preparedAt || 0)) < 2000;
        this.generationNonce++;
        this.preparedNonce = -1;
        if (keepPrepared) {
            previous.nonce = this.generationNonce;
            previous.preparedAt = Date.now();
            this.pendingTurn = previous;
            this.preparedNonce = this.generationNonce;
        } else {
            this.pendingTurn = null;
        }
        this.cancelAutoTimer();
        this.cancelWishTimer();
        this.cancelAutoTasteTimer();
        this.cancelBootstrapTimer();
        try { this.dailyRunner.abort(); } catch { /* noop */ }
        try { this.tasteRunner.abort(); } catch { /* noop */ }
        if (['swipe', 'regenerate'].includes(type)) {
            this.rollbackBehaviorFrom(adapter.getChat().length - 1);
        }
        if (!keepPrepared) adapter.clearActorPrompt();
        this.alignLocks();
        this.emit();
    }

    onGenerationStopped() {
        adapter.clearActorPrompt();
        this.cancelAutoTimer();
        this.pendingTurn = null;
        this.preparedNonce = -1;
        this.autoTurns = 0;
        this.emit();
    }

    onMessageSent() {
        this.autoTurns = 0;
        this.cancelAutoTimer();
        this.cancelWishTimer();
        this.cancelAutoTasteTimer();
        this.cancelBootstrapTimer();
        try { this.dailyRunner.abort(); } catch { /* noop */ }
        try { this.tasteRunner.abort(); } catch { /* noop */ }
        this.alignLocks();
        this.emit();
    }

    onChatMutated() {
        if (adapter.isGenerating()) {
            this.dailyRunner.abort();
            this.privateRunner.abort();
            this.tasteRunner.abort();
            this.alignLocks();
            this.emit();
            return;
        }
        this.dailyRunner.abort();
        this.privateRunner.abort();
        this.tasteRunner.abort();
        this.hydrateFromChat();
    }

    registerInterceptor() {
        if (this._interceptor) return;
        this._interceptor = (coreChat, contextSize, abort, type) => {
            try {
                this.onInterceptor(type);
            } catch (e) {
                logUnexpected('generation interceptor', e);
                adapter.clearActorPrompt();
            }
        };
        try {
            globalThis.AutoDirectorGenerateInterceptor = this._interceptor;
        } catch (e) {
            logUnexpected('registerInterceptor', e);
        }
    }

    onInterceptor(type) {
        if (!type) return;
        // Only real player-facing turns may roll dice and advance plugin state.
        // quiet / impersonate / first_message and unknown internal types are skipped.
        if (!['normal', 'swipe', 'regenerate', 'continue'].includes(type)) return;
        if (!this.settings.enabled) {
            adapter.clearActorPrompt();
            return;
        }
        if (this.pendingTurn && this.pendingTurn.nonce === this.generationNonce) return;
        if (this.preparedNonce === this.generationNonce) return;
        try {
            this.prepareTurn(type);
        } catch (e) {
            logUnexpected('prepareTurn', e);
            adapter.clearActorPrompt();
        }
    }

    /* ------------------------------------------------------------ */
    /* Context, locks, hydration                                    */
    /* ------------------------------------------------------------ */

    stateFloor() {
        const chat = adapter.getChat();
        for (let i = chat.length - 1; i >= 0; i--) {
            const m = chat[i];
            if (m && !m.is_user && !m.is_system) return i;
        }
        return -1;
    }

    alignLocks() {
        const chatId = adapter.getChatId();
        const floorId = this.stateFloor();
        this.chatId = chatId;
        invalidateDirectorLock(this.directorLock, { chatId, floorId });
        invalidateDirectorLock(this.privateLock, { chatId, floorId });
        invalidateDirectorLock(this.tasteLock, { chatId, floorId });
        return { chatId, floorId };
    }

    isContext(chatId, floorId) {
        return this.chatId === chatId
            && this.directorLock.chatId === chatId
            && this.directorLock.floorId === floorId
            && Number.isInteger(floorId) && floorId >= 0;
    }

    prepareContext() {
        const chatId = adapter.getChatId();
        const floorId = this.stateFloor();
        this.chatId = chatId;
        if (this.directorLock.chatId !== chatId || this.directorLock.floorId !== floorId) {
            invalidateDirectorLock(this.directorLock, { chatId, floorId });
            invalidateDirectorLock(this.privateLock, { chatId, floorId });
            invalidateDirectorLock(this.tasteLock, { chatId, floorId });
        }
        return { chatId, floorId, ok: floorId >= 0 };
    }

    hydrateFromChat({ silent = false } = {}) {
        this.cancelAutoTimer();
        this.cancelWishTimer();
        this.cancelAutoTasteTimer();
        this.cancelBootstrapTimer();
        this.flushCardPersist();
        try { this.tasteRunner.abort(); } catch { /* noop */ }
        this.tasteOp++;
        this.tasteBusy = false;
        this.chatId = adapter.getChatId();
        this.charInfo = adapter.readCharacterCards();
        this.coreCastCount = this.charInfo.coreCastCount;
        this.cold = normalizeColdState(adapter.readChatCold() || {});
        const chat = adapter.getChat();
        // Single-card data has ONE primary store: character-card extension field.
        // The chat metadata copy is only a group/legacy fallback.
        const cardStoreId = adapter.getCardStoreId();
        const cardTaste = adapter.readCardTaste();
        const cardProfile = adapter.readCardProfile();
        this.cardTaste = normalizeTaste((cardStoreId !== null && cardTaste) ? cardTaste : (this.cold.cardTaste || {}));
        this.cardProfile = normalizePlayProfile((cardStoreId !== null && cardProfile) ? cardProfile : (this.cold.cardProfile || {}));
        if (cardStoreId !== null) {
            const migrated = (!cardTaste && Object.values(this.cardTaste).some((v) => Array.isArray(v) && v.length))
                || (!cardProfile && Object.values(this.cardProfile).some((v) => typeof v === 'string' && v));
            this.cold.cardTaste = normalizeTaste({});
            this.cold.cardProfile = normalizePlayProfile({});
            if (migrated) this.scheduleCardPersist();
        } else {
            this.cold.cardTaste = deepClone(this.cardTaste);
            this.cold.cardProfile = deepClone(this.cardProfile);
        }
        const reconciled = reconcileBehaviorDigest({
            digest: this.cold.behaviorDigest, turnsSinceProfile: this.cold.turnsSinceProfile, messages: chat,
        });
        this.cold.behaviorDigest = reconciled.digest;
        this.cold.turnsSinceProfile = reconciled.turnsSinceProfile;
        this.cold.turnsSinceLearn = reconciled.turnsSinceProfile;
        const found = findLatestSnapshot(chat);
        this.hot = found ? normalizeHotState(found.snapshot) : defaultHotState();
        try { this.recoverRoadmapFromSpineLog(); } catch { /* recovery is best-effort */ }
        this.hot = this.fitHot(this.hot);
        try { this.hot = this.syncKnownCharactersFromBaiBai(this.hot).hot; } catch { /* BaiBaiBook is optional */ }
        this.hot.castFocus = resolveCastFocus({ hot: this.hot, settings: this.settings, coreCastCount: this.coreCastCount });
        this.hot = this.fitHot(this.syncRoadmapHot(this.hot, { autoExtend: this.settings.autoExtendRoadmap }));
        this.syncEventDeckUsageFromHot();
        this.lastSnapshotFloor = found ? found.index : null;
        this.pendingTurn = null;
        this.preparedNonce = -1;
        this.baguNote = '';
        this.autoTurns = 0;
        this.lastTurn = null;
        this.lastFinalizedKey = '';
        this.skipNextRoll = false;
        this.pendingChoiceId = null;
        this.lastChoiceBase = '';
        this.privateError = null;
        if (chat.length > 0 && this.settings.showChoicesBar) this.seedChoicesInMemory();
        this.alignLocks();
        adapter.decorateRollTags();
        // Some WebView hosts (TauriTavern) finish painting an opened chat after
        // CHAT_CHANGED/CHAT_LOADED; retry once the message DOM is actually there.
        const decoratedChatId = this.chatId;
        const redecorate = () => {
            if (this.chatId === decoratedChatId) {
                try { adapter.decorateRollTags(); } catch { /* silent */ }
            }
        };
        setTimeout(redecorate, 700);
        setTimeout(redecorate, 1800);
        if (!silent) this.emit();
    }

    /* ------------------------------------------------------------ */
    /* Choices / hot persistence                                    */
    /* ------------------------------------------------------------ */

    /** Fill missing choices locally (cheap, zero-token). Does not call an LLM. */
    seedChoicesInMemory() {
        if (!this.settings.showChoicesBar) {
            if (this.hot.choices.length) {
                this.hot = this.fitHot({ ...this.hot, choices: [] });
                return true;
            }
            return false;
        }
        if (this.hot.choices.length >= LIMITS.choicesMin) return false;
        const settings = this.settings;
        const rng = Math.random;
        const fallback = drawFallbackChoices({ hot: this.hot, settings, rng, count: LIMITS.choicesMax });
        const merged = sanitizeChoices([...this.hot.choices, ...fallback], {
            hot: this.hot, settings, futureQueue: this.hot.queue, ensureMinimum: false, rng,
        });
        this.hot = this.fitHot({ ...this.hot, choices: merged.slice(0, LIMITS.choicesMax) });
        return true;
    }

    ensureChoicesMinimum({ persist = false } = {}) {
        const changed = this.seedChoicesInMemory();
        if (changed && persist) this.persistHot();
        return changed;
    }

    /** Persist the current hot snapshot to the latest AI floor and save the chat. */
    persistHot({ hot = null, floor = null, save = true } = {}) {
        if (hot) this.hot = this.fitHot(hot);
        const target = floor !== null ? floor : this.stateFloor();
        let ok = false;
        if (target !== null && target >= 0) {
            ok = adapter.writeSnapshotAt(target, this.hot);
            if (ok) this.lastSnapshotFloor = target;
        }
        adapter.writeChatCold(this.cold);
        if (save) void adapter.persistChat();
        this.emit();
        return ok;
    }

    preemptDailyForEdit() {
        this.cancelWishTimer();
        try { this.dailyRunner.abort(); } catch { /* noop */ }
    }

    /* ------------------------------------------------------------ */
    /* Foreground preparation (send-time, millisecond budget)       */
    /* ------------------------------------------------------------ */

    presentCastNames() {
        const names = availableCastNames(this.hot);
        if (!names.length) return [];
        const chat = adapter.getChat();
        if (!chat.length) return names;
        let text = '';
        for (let i = chat.length - 1; i >= 0 && text.length < 1200; i--) {
            const m = chat[i];
            if (!m || m.is_user || m.is_system) continue;
            text = String(m.mes ?? '');
            break;
        }
        const mentioned = names.filter((name) => text.includes(name));
        return mentioned.length ? mentioned : names;
    }

    syncEventDeckUsageFromHot() {
        if (!Array.isArray(this.cold?.eventDeck)) return;
        const used = new Set(this.hot?.usedEventIds || []);
        for (const card of this.cold.eventDeck) card.used = used.has(card.id);
    }

    // One-time recovery for chats built by older builds that truncated the hot
    // snapshot (titles/summaries) while the complete spine output survived in
    // the cold run log. Never overwrites longer, newer cold text with a shorter
    // fragment.
    recoverRoadmapFromSpineLog() {
        const log = Array.isArray(this.cold?.runLog) ? this.cold.runLog : [];
        const entry = [...log].reverse().find((r) => /spine/i.test(String(r?.kind || '')) && r?.status === 'ok' && r?.output);
        if (!entry) return false;
        let obj = null;
        try { obj = JSON.parse(entry.output); } catch { obj = repairJson(entry.output); }
        if (!isPlainObject(obj)) return false;
        const rawNodes = Array.isArray(obj.roadmap?.nodes) ? obj.roadmap.nodes : [];
        const rawById = new Map(rawNodes.filter(isPlainObject).map((n) => [String(n.id || ''), n]));
        if (!rawById.size) return false;
        const hot = this.hot;
        let changed = false;
        const sbAi = this.cold.storyBible?.authorIntent;
        if (isPlainObject(sbAi)) {
            const ai = hot.arc.authorIntent;
            const repaired = { ...ai };
            for (const [key, max] of [['premise', 80], ['tone', 40]]) {
                const full = cleanString(sbAi[key], max, '');
                if (full && (!repaired[key] || (full.length > repaired[key].length && full.startsWith(repaired[key])))) repaired[key] = full;
            }
            const fullHooks = Array.isArray(sbAi.hookSeeds) ? sbAi.hookSeeds.map((h) => cleanString(h, 60, '')).filter(Boolean) : [];
            if (fullHooks.length && (!Array.isArray(repaired.hookSeeds) || !repaired.hookSeeds.length
                || (repaired.hookSeeds.length === 1 && fullHooks.length > 1 && repaired.hookSeeds.every((h) => fullHooks.some((f) => f === h || f.startsWith(h)))))) repaired.hookSeeds = fullHooks;
            if (JSON.stringify(repaired) !== JSON.stringify(ai)) { hot.arc.authorIntent = repaired; changed = true; }
        }
        if (!this.cold.roadmapTexts || typeof this.cold.roadmapTexts !== 'object') this.cold.roadmapTexts = {};
        for (const node of hot.roadmap.nodes || []) {
            const raw = rawById.get(String(node.id || ''));
            if (!raw) continue;
            const fullTitle = cleanString(raw.title, ROADMAP_LIMITS.title, '');
            if (fullTitle && (!node.title || (fullTitle.length > node.title.length && fullTitle.startsWith(node.title)))) {
                node.title = fullTitle;
                changed = true;
            }
            const prev = this.cold.roadmapTexts[node.id] || {};
            for (const [field, max] of [['spoiler', ROADMAP_LIMITS.spoiler], ['triggerHint', ROADMAP_LIMITS.spoiler], ['doneWhen', 80]]) {
                const full = cleanString(raw[field], max, '');
                if (!full) continue;
                if (!prev[field] || (full.length > prev[field].length && full.startsWith(prev[field]))) prev[field] = full;
                if (!node[field]) { node[field] = full; changed = true; }
            }
            if (Object.keys(prev).length) this.cold.roadmapTexts[node.id] = prev;
        }
        return changed;
    }

    addDirectorNote(text, ttl = 1) {
        const noteText = cleanString(text, 160, '');
        if (!noteText) return false;
        const notes = [...(this.hot?.directorNotes || [])];
        const id = `dn_${Date.now().toString(36)}_${notes.length + 1}`;
        notes.push({ id, text: noteText, ttl: Math.min(3, Math.max(1, Number(ttl) || 1)) });
        this.hot = this.fitHot({ ...this.hot, directorNotes: notes.slice(-LIMITS.directorNotes) });
        this.persistHot();
        this.emit();
        this.setStatus(`已添加临时导演纸条（${Math.min(3, Math.max(1, Number(ttl) || 1))} 轮内有效）`, 'ok');
        return true;
    }

    clearDirectorNotes() {
        if (!this.hot?.directorNotes?.length) return false;
        this.hot = this.fitHot({ ...this.hot, directorNotes: [] });
        this.persistHot();
        this.emit();
        return true;
    }

    buildDramaticPlanForTurn({ hot, cue, decision, actor }) {
        const candidates = [];
        let order = 0;
        for (const note of hot.directorNotes || []) {
            if (!note?.text || (Number(note.ttl) || 0) <= 0) continue;
            candidates.push({ id: `note:${note.id}`, kind: 'director_note', priority: 1, intensity: 'main', text: note.text, order: order++ });
        }
        const cueCard = cue?.eventId ? (this.cold.eventDeck || []).find((e) => e.id === cue.eventId) || null : null;
        if (cue?.eventId) {
            candidates.push({
                id: `cue:${cue.eventId}`, kind: cue.manual ? 'manual_event' : 'auto_event',
                priority: cue.manual ? 1 : 4, intensity: cue.manual ? 'main' : (cueCard?.intensity || 'mid'),
                text: cue.cue || '', order: order++,
            });
        }
        const rollOutcome = decision?.roll?.outcome;
        if (rollOutcome === 'fail' || rollOutcome === 'crit') {
            candidates.push({
                id: 'd100', kind: 'd100', priority: 2, intensity: 'main',
                text: rollOutcome === 'crit' ? '大成功：机会窗口突然打开' : '大失败：动作落空，代价将显形', order: order++,
            });
        }
        const lineId = actor ? `char:${actor.name}` : '';
        const lineNodes = (hot.roadmap?.nodes || []).filter((n) => lineId && (n.lineIds || []).includes(lineId))
            .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
        const current = lineNodes.find((n) => n.status === 'current') || [...lineNodes].reverse().find((n) => n.status === 'past') || null;
        if (current && (current.fateSuspended === true || (current.isPivot && !current.fateRoll))) {
            candidates.push({
                id: `fate:${current.id}`, kind: 'fate_crossing', priority: 3, intensity: 'main',
                text: `节点到达：${current.title}`, order: order++,
            });
        }
        return arbitrateDramaticBudget(candidates);
    }

    suspendLostFateTargets(oldRoadmap, newRoadmap) {
        if (!oldRoadmap?.nodes?.length || !newRoadmap?.nodes?.length) return newRoadmap;
        const newIds = new Set(newRoadmap.nodes.map((n) => n.id));
        const newById = new Map(newRoadmap.nodes.map((n) => [n.id, n]));
        for (const source of oldRoadmap.nodes.filter((n) => n.fateRoll)) {
            const oldTarget = findFateTargetNode(oldRoadmap, source, source.fateRoll.span);
            if (!oldTarget || newIds.has(oldTarget.id)) continue;
            const nextSource = newById.get(source.id);
            if (!nextSource) continue;
            nextSource.fateSuspended = true;
            nextSource.stale = true;
            nextSource.rippleReason = '关键节点被跳过，命运骰待重绑';
        }
        return newRoadmap;
    }

    applyFateExpose(rolled) {
        if (!Array.isArray(rolled) || !rolled.length || !Array.isArray(this.hot?.blindspots) || !this.hot.blindspots.length) return false;
        let changed = false;
        const blindspots = this.hot.blindspots.map((bs) => ({ ...bs, knownBy: [...(bs.knownBy || [])], blindTo: [...(bs.blindTo || [])] }));
        for (const info of rolled) {
            if (info?.roll?.kind !== 'expose') continue;
            const targetLine = String(info.roll.targetLineId || '');
            if (!targetLine.startsWith('char:')) continue;
            const sourceName = String(info.lineId || '').startsWith('char:') ? String(info.lineId).slice(5) : '';
            const targetName = targetLine.slice(5);
            if (!sourceName || !targetName) continue;
            for (const bs of blindspots) {
                if (!bs.knownBy.includes(sourceName) || !bs.blindTo.includes(targetName)) continue;
                bs.knownBy = [...new Set([...bs.knownBy, targetName])];
                bs.blindTo = bs.blindTo.filter((n) => n !== targetName);
                changed = true;
            }
        }
        if (changed) this.hot.blindspots = blindspots;
        return changed;
    }

    prepareTurn(type) {
        const chat = adapter.getChat();
        const chatId = adapter.getChatId();
        this.chatId = chatId;
        const last = chat[chat.length - 1] || null;
        const isRewrite = ['swipe', 'regenerate', 'continue'].includes(type);
        const autoRound = type === 'normal' && !!last && !last.is_user && !last.is_system;
        const excludeIndex = isRewrite ? chat.length - 1 : null;
        const found = findLatestSnapshot(chat, { excludeIndex });
        this.cold = normalizeColdState(adapter.readChatCold() || this.cold);
        const base = found ? found.snapshot : normalizeHotState(this.hot);

        let input = '';
        if (autoRound) {
            input = '';
        } else if (type === 'normal') {
            input = last && last.is_user ? String(last.mes ?? '') : '';
        } else {
            for (let i = chat.length - 2; i >= 0; i--) {
                if (chat[i]?.is_user) {
                    input = String(chat[i].mes ?? '');
                    break;
                }
            }
        }
        const shortInput = autoRound ? true : (isShortInputSafe(input));

        const decision = decideTurnRoll({
            hot: base, settings: this.settings, input, pendingChoiceId: this.pendingChoiceId,
            skipRoll: this.skipNextRoll, autoRound, rng: Math.random,
        });
        let hotForTurn = applyTurnDecision(base, decision);
        hotForTurn.castFocus = resolveCastFocus({ hot: hotForTurn, settings: this.settings, coreCastCount: this.coreCastCount });
        const restEval = evaluateIntimateRest(hotForTurn, { settings: this.settings, input, wish: hotForTurn.wish, choice: decision.choice });
        const tastePolicy = compileTastePolicy(this.cardTaste, this.settings.globalTaste);

        let cue = null;
        let consumedQueue = false;
        let usedFallback = false;
        if (hotForTurn.queue.length) {
            cue = hotForTurn.queue[0];
            hotForTurn.queue = hotForTurn.queue.slice(1);
            consumedQueue = true;
        } else if (hotForTurn.pace.flatStreak >= 2 || autoRound) {
            const fallback = makeFallbackCue({ hot: hotForTurn, settings: this.settings, rng: Math.random, focus: hotForTurn.castFocus, tastePolicy });
            if (fallback?.cue) {
                cue = fallback;
                usedFallback = true;
            }
        }

        // Per-floor feedback context (which cue/choice produced this reply).
        hotForTurn.turn = {
            cueType: cue?.type || null,
            choiceTone: decision.choice ? mapChoiceTone(decision.choice.tone) : null,
            choiceLabel: decision.choice?.label || null,
            sceneTag: hotForTurn.antiRepeat.recentScenes.slice(-1)[0] || null,
        };

        const actor = pickActor(hotForTurn, cue?.cue || '');
        const dramaticPlan = this.buildDramaticPlanForTurn({ hot: hotForTurn, cue, decision, actor });
        const cueBeatId = cue?.eventId ? `cue:${cue.eventId}` : null;
        const cueBeatSelected = !cueBeatId || dramaticPlan.selected.some((b) => b.id === cueBeatId);
        if (!cueBeatSelected) {
            // A lower-priority queued event is deferred, not lost or stacked.
            hotForTurn.queue = [cue, ...hotForTurn.queue].slice(0, LIMITS.queue);
            cue = null;
            consumedQueue = false;
            if (hotForTurn.turn) hotForTurn.turn.cueType = null;
        }
        const dislikes = [...new Set([
            ...tastePolicy.exclusionTags,
            ...mergedTasteRules(this.cardTaste, this.settings.globalTaste, 'dislikes').map((r) => r.rule),
        ])];
        const stylePrefs = [...new Set([
            ...positiveStyleRules(this.cardTaste, this.settings.globalTaste, 2),
            ...tastePolicy.styleTags,
        ])].slice(0, 2);
        // Long roadmap text (doneWhen/spoiler/triggerHint) lives in cold storage;
        // hydrate a prompt-only copy so the stage can see the current node goal.
        const promptHot = { ...hotForTurn, roadmap: this.roadmapWithTexts(hotForTurn.roadmap) };
        let prompt = buildActorPrompt({
            cue: cue?.cue || '', hot: promptHot, settings: this.settings, actorName: actor?.name || null,
            futureQueue: hotForTurn.queue, baguNote: this.baguNote, roll: decision.roll,
            shortInput: shortInput || autoRound, autoRound, intimateRest: restEval.active,
            stylePrefs, dislikes, tastePolicy, dramaticPlan,
        });
        prompt = this.applyActorCustomPrompt(prompt);
        if (prompt) adapter.setActorPrompt(prompt);
        else adapter.clearActorPrompt();
        this.appendRunLog({
            kind: 'actor', channel: 'actor', status: 'ok',
            input: JSON.stringify({
                type, actor: actor?.name || null, cue: cue?.cue || '',
                roll: decision.roll ? { outcome: decision.roll.outcome, domain: decision.roll.domain, dc: decision.roll.dc } : null,
                shortInput, autoRound,
            }),
            output: prompt,
        });

        // High-signal behaviour record (0 token). Pure continue/empty/auto-play
        // turns are not recorded and do not advance the profile counter.
        let behavior = null;
        if (!autoRound) {
            if (decision.choice) {
                behavior = {
                    substantive: true,
                    choiceTone: mapChoiceTone(decision.choice.tone),
                    userDelta: extractUserDelta(decision.choice.text, input),
                };
            } else if (isSubstantivePlayerInput(input)) {
                behavior = { substantive: true, choiceTone: 'custom', userDelta: summarizeCustomInput(input) };
            }
        }

        const fitted = this.fitHot(hotForTurn);
        const cueEvent = cue?.eventId ? this.cold.eventDeck.find((e) => e.id === cue.eventId) || null : null;
        this.pendingTurn = {
            nonce: this.generationNonce, chatId, type, hotForTurn: fitted, prompt, decision,
            preparedAt: Date.now(),
            cueType: cue?.type || null, cueStop: cue?.stop === true, cueUsed: !!cue, consumedQueue,
            cueEventId: cue?.eventId || null, cueEventAxis: cueEvent?.traitAxis || '',
            cueEventChars: cueEvent?.ownerChars?.length ? cueEvent.ownerChars : (cueEvent && actor?.name ? [actor.name] : []),
            usedFallback, shortInput: shortInput || autoRound, autoRound, restActive: restEval.active, input, behavior,
            dramaticPlan,
        };
        this.preparedNonce = this.generationNonce;

        this.skipNextRoll = false;
        this.pendingChoiceId = null;
        this.lastChoiceBase = '';
        this.emit();
        if (decision.roll) {
            try { this.ui?.showRoll?.(decision.roll, { animate: this.settings.diceAnim }); } catch (e) { logUnexpected('showRoll', e); }
        }
        return this.pendingTurn;
    }

    /* ------------------------------------------------------------ */
    /* Message finalisation                                         */
    /* ------------------------------------------------------------ */

    async finalizeMessage(messageId, type) {
        if (!this.settings.enabled) {
            adapter.clearActorPrompt();
            return;
        }
        const chat = adapter.getChat();
        const chatId = adapter.getChatId();
        const id = Number(messageId);
        const msg = chat[id];
        if (!msg || msg.is_user) return;
        const allowed = ['normal', 'swipe', 'regenerate', 'continue', 'first_message'];
        if (!allowed.includes(type)) return;

        let turn = this.pendingTurn;
        if (turn && (turn.chatId !== chatId || turn.nonce !== this.generationNonce || !['normal', 'swipe', 'regenerate', 'continue'].includes(type))) {
            turn = null;
        }
        if (!turn && type === 'first_message') {
            adapter.clearActorPrompt();
            adapter.decorateRollTags();
            return;
        }
        if (!turn && type !== 'normal' && type !== 'swipe' && type !== 'regenerate' && type !== 'continue') return;

        const swipeId = Number.isInteger(msg.swipe_id) ? msg.swipe_id : 0;
        const key = `${chatId}:${id}:${type}:${swipeId}`;
        if (!turn && this.lastFinalizedKey === key) return;
        this.lastFinalizedKey = key;

        let baseHot;
        if (turn) {
            baseHot = turn.hotForTurn;
        } else {
            const found = findLatestSnapshot(chat, { excludeIndex: id });
            baseHot = found ? found.snapshot : normalizeHotState(this.hot);
        }

        const post = postGenerationUpdate(baseHot, { cueUsed: !!turn?.cueUsed, cueType: turn?.cueType || null });
        let hot = post.hot;
        hot.lastRoll = turn?.decision?.roll ? normalizeRoll(turn.decision.roll) : null;
        const chosen = turn?.decision?.choice || null;
        hot.turn = {
            cueType: turn?.cueType || null,
            choiceTone: chosen ? mapChoiceTone(chosen.tone) : null,
            choiceLabel: chosen?.label || null,
            sceneTag: hot.antiRepeat.recentScenes.slice(-1)[0] || null,
        };
        // Ensure the turn context cannot drift to null before fitSnapshot.
        if (!hot.turn.cueType && !hot.turn.choiceTone && !hot.turn.choiceLabel && !hot.turn.sceneTag) hot.turn = null;
        if (Array.isArray(hot.directorNotes) && hot.directorNotes.length) {
            hot.directorNotes = hot.directorNotes
                .map((n) => ({ ...n, ttl: Math.max(0, (Number(n.ttl) || 1) - 1) }))
                .filter((n) => n.ttl > 0 && n.text);
        }
        this.hot = hot;
        this.cold = normalizeColdState(adapter.readChatCold() || this.cold);
        this.syncCardFallbackToCold();
        this.pendingTurn = null;
        // A random-event card is consumed only when finalising the turn that
        // actually used its cue. Queuing it earlier must never burn the card.
        if (turn?.cueUsed && turn.cueEventId) {
            const eventCard = this.cold.eventDeck.find((e) => e.id === turn.cueEventId);
            if (eventCard) {
                eventCard.used = true;
                hot.usedEventIds = [...new Set([...(hot.usedEventIds || []), eventCard.id])].slice(-LIMITS.usedEventIds);
                const chars = (Array.isArray(turn.cueEventChars) && turn.cueEventChars.length)
                    ? turn.cueEventChars : (eventCard.ownerChars || []);
                const rows = chars.map((char) => ({
                    id: eventCard.id, char, axis: eventCard.traitAxis || turn.cueEventAxis || '', turn: id,
                }));
                hot.antiRepeat = {
                    ...hot.antiRepeat,
                    recentEvents: [...(hot.antiRepeat.recentEvents || []), ...rows].slice(-LIMITS.recentEvents),
                };
            }
            this.cold = normalizeColdState(this.cold);
        }

        // Local writing-health scan (current reply + previous for class-5 repetition).
        const prevText = getRecentAssistantTexts(chat.slice(0, id), 1)[0] || '';
        const currentText = String(msg.mes ?? '');
        let baguNote = '';
        try {
            const baguStyle = [...new Set([
                ...positiveStyleRules(this.cardTaste, this.settings.globalTaste, 4),
                ...compileTastePolicy(this.cardTaste, this.settings.globalTaste).styleTags,
            ])];
            baguNote = diagnoseBagu(currentText, { previousText: prevText, stylePrefs: baguStyle }).note;
        } catch (e) {
            logUnexpected('bagu', e);
        }

        // Memory-style behaviour digest (0 token): only substantive player input
        // or an explicitly selected Galgame option is recorded.
        if (turn?.behavior?.substantive) {
            try {
                const outcome = summarizeOutcome({
                    assistantText: currentText,
                    choiceLabel: chosen?.label || '',
                    roll: turn.decision?.roll || null,
                });
                const record = makeBehaviorRecord({
                    turn: id,
                    choiceTone: turn.behavior.choiceTone,
                    userDelta: turn.behavior.userDelta,
                    outcome,
                    sig: textSig(currentText),
                });
                if (record) {
                    const appended = appendBehaviorDigest(this.cold.behaviorDigest, record);
                    this.cold.behaviorDigest = appended.digest;
                    this.cold.turnsSinceProfile = Math.min(999, (this.cold.turnsSinceProfile || 0) + 1);
                    this.cold.turnsSinceLearn = this.cold.turnsSinceProfile;
                }
            } catch (e) {
                logUnexpected('behaviorDigest', e);
            }
        }

        try { hot = this.syncKnownCharactersFromBaiBai(hot).hot; } catch { /* optional plugin */ }
        this.hot = this.fitHot(this.syncRoadmapHot(
            { ...hot, castFocus: resolveCastFocus({ hot, settings: this.settings, coreCastCount: this.coreCastCount }) },
            { autoExtend: this.settings.autoExtendRoadmap },
        ));
        adapter.clearActorPrompt();
        adapter.writeSnapshotAt(id, this.hot);
        adapter.writeChatCold(this.cold);
        this.lastSnapshotFloor = id;
        this.lastFinalizedKey = key;
        this.baguNote = baguNote;
        this.lastTurn = {
            stop: turn?.cueStop === true,
            cueUsed: !!turn?.cueUsed,
            cueType: turn?.cueType || null,
            choiceTone: chosen ? mapChoiceTone(chosen.tone) : null,
            choiceLabel: chosen?.label || null,
            type,
            intimateContinuation: turn?.decision?.intimateContinuation === true,
            rolled: !!turn?.decision?.roll,
            rollOutcome: turn?.decision?.roll?.outcome || null,
        };
        try {
            this.maybeAutoRandomEvent({ turn: id });
        } catch (e) {
            logUnexpected('maybeAutoRandomEvent', e);
        }
        try {
            this.applyFateDice({ initial: false, persist: false });
        } catch (e) {
            logUnexpected('applyFateDice', e);
        }
        if (this.chatId === chatId) {
            adapter.writeSnapshotAt(id, this.hot);
            adapter.writeChatCold(this.cold);
        }
        this.alignLocks();
        adapter.decorateRollTags();
        this.emit();
        try { await adapter.persistChat(); } catch { /* silent */ }

        if (this.chatId !== chatId) return;

        let mode = null;
        let triggerReason = '';
        if (needsBootstrap(this.hot, this.cold)) {
            if (chat.length <= 2) {
                mode = 'deep';
            } else {
                // Existing long chats must not burn multi-batch API calls just
                // because a new message was sent. The explicit roadmap button is
                // the only entry point for legacy chats.
                this.setStatus('这是存量旧聊天：请到路线图页点“开始精读并生成路线图”', 'warn');
                mode = null;
            }
        } else {
            const trigger = shouldRunDirector({
                hot: this.hot, cold: this.cold, settings: this.settings,
                force: this.wishDirty, forceReason: 'wish',
            });
            if (trigger.run) {
                mode = trigger.reason === 'bootstrap' ? 'deep' : 'combined';
                triggerReason = trigger.reason;
            } else if (this.settings.autoExtendRoadmap && this.hot.roadmap?.nodes?.length) {
                const profileDue = this.settings.autoLearnTaste !== false
                    && ((this.cold.turnsSinceProfile || 0) >= 8 || (this.cold.feedbackQueue?.length || 0) >= DISTILL_THRESHOLD);
                const drift = ['fail', 'crit'].includes(this.lastTurn?.rollOutcome) || ((!this.settings.pauseRoadmap && this.settings.narrativePace !== 'slow_cook') && (this.hot.pace?.flatStreak || 0) >= 2);
                if (this.roadmapUpdateDue({ profileReviewDue: profileDue, driftDetected: drift })) {
                    mode = 'combined';
                    triggerReason = 'roadmap-auto';
                }
            }
        }

        // The auto-play timer is armed now; it waits briefly for background work.
        this.scheduleAutoTurn({ delay: 1000 });
        if (mode === 'deep') {
            void this.runDeepRead({ reread: false }).catch((e) => logUnexpected('runDeepRead', e));
        } else if (mode === 'combined') {
            void this.runCombined({ reason: triggerReason, force: this.wishDirty }).catch((e) => logUnexpected('runCombined', e));
        }
        // Low-frequency background learning; never blocks or pops up.
        void this.runAutoTasteJobs({ skipProfile: mode === 'combined' });
    }

    /* ------------------------------------------------------------ */
    /* Taste / profile / customFit learning                         */
    /* ------------------------------------------------------------ */

    baiBaiContextText({ before = null, withHistory = true, maxChars = 12000 } = {}) {
        if (this.settings.useBaiBaiBook === false) return '';
        if (typeof adapter.getBaiBaiBookContext !== 'function') return '';
        const ctx = adapter.getBaiBaiBookContext({ before, withHistory });
        if (!baiBaiComplete(ctx, { requireHistory: withHistory })) return '';
        return formatBaiBaiContext(ctx, { includeHistory: withHistory, maxChars });
    }

    /**
     * Compact live progress for the roadmap UI. Snapshot gives time/location/
     * present characters; compressed history gives the latest narrative
     * context, so the user can see where the story currently is.
     */
    baiBaiProgress() {
        if (this.settings.useBaiBaiBook === false) return null;
        if (typeof adapter.getBaiBaiBookContext !== 'function') return null;
        let ctx = null;
        try { ctx = adapter.getBaiBaiBookContext({ withHistory: true }); } catch { return null; }
        if (!ctx?.snapshot) return null;
        const snap = ctx.snapshot;
        const state = isPlainObject(snap.state) ? snap.state : {};
        const focus = snap.sceneFocus || state.sceneFocus || null;
        const participants = Array.isArray(focus?.participants) ? focus.participants
            : (Array.isArray(state.participants) ? state.participants : []);
        const recentText = String(ctx.history?.relativeText || ctx.history?.text || '').replace(/\s+/g, ' ').trim();
        const recent = Array.from(recentText).slice(-800).join('');
        const plans = Array.isArray(snap.plans) ? snap.plans.slice(-2).map((p) => ({
            content: cleanString(p?.content, 100, ''),
            targetTime: cleanString(p?.targetTime || p?.time, 60, ''),
        })).filter((p) => p.content) : [];
        return {
            revision: snap.revision ?? null,
            time: cleanString(state.time, 80, ''),
            location: cleanString(state.location, 100, ''),
            locationPath: Array.isArray(state.locationPath) ? state.locationPath.map((x) => cleanString(x, 40, '')).filter(Boolean) : [],
            participants: participants.map((x) => cleanString(x, 24, '')).filter(Boolean).slice(0, 12),
            situation: cleanString(focus?.situation || '', 180, ''),
            plans,
            recent,
            coverage: snap.coverage || null,
        };
    }

    /**
     * Read BaiBaiBook's public snapshot.npcs and turn newly appearing named
     * characters into AutoDirector cast + personal char:* routes. This runs on
     * chat load and after each generated reply; explicit solo mode is respected.
     */
    syncKnownCharactersFromBaiBai(hotRaw = this.hot) {
        const empty = { hot: hotRaw, added: [] };
        if (!hotRaw || this.settings.useBaiBaiBook === false || this.settings.castFocusMode === 'solo') return empty;
        if (typeof adapter.getBaiBaiBookContext !== 'function') return empty;
        let ctx = null;
        try { ctx = adapter.getBaiBaiBookContext({ withHistory: false }); } catch { /* optional plugin */ }
        const seeds = ctx ? baiBaiCastSeeds(ctx, { exclude: [this.charInfo?.playerName, '你', '玩家'] }) : [];
        if (!seeds.length) return empty;
        const cast = mergeCastSeeds(hotRaw.cast, seeds);
        const added = Object.keys(cast).filter((name) => !hotRaw.cast?.[name]);
        if (!added.length) return empty;
        const hasRoadmap = Array.isArray(hotRaw.roadmap?.nodes) && hotRaw.roadmap.nodes.length > 0;
        const roadmap = hasRoadmap ? ensureCharacterRoutes(hotRaw.roadmap, Object.keys(cast)) : hotRaw.roadmap;
        return {
            hot: {
                ...hotRaw,
                cast,
                roadmap,
                // An auto-focus chat must expand when new named characters show up;
                // explicit solo was already returned above.
                castFocus: hotRaw.castFocus === 'solo' ? 'ensemble' : hotRaw.castFocus,
            },
            added,
        };
    }

    getTasteContext() {
        const cardTaste = normalizeTaste(this.cardTaste);
        const globalTaste = normalizeTaste(this.settings.globalTaste);
        const exclusionTerms = [...new Set([
            ...preferenceExclusionTerms(cardTaste), ...preferenceExclusionTerms(globalTaste),
        ])];
        return {
            cardTaste, globalTaste,
            likes: mergedTasteRules(cardTaste, globalTaste, 'likes'),
            dislikes: [...mergedTasteRules(cardTaste, globalTaste, 'dislikes'), ...exclusionTerms.map((rule) => ({ rule }))],
            exclusions: exclusionTerms,
            stylePref: positiveStyleRules(cardTaste, globalTaste, 6),
        };
    }

    getProfileContext() {
        const sb = this.cold.storyBible || {};
        return {
            behaviorDigest: this.cold.behaviorDigest,
            cardProfile: this.cardProfile,
            globalProfile: this.settings.globalProfile,
            dismissedGuesses: this.cold.dismissedGuesses,
            cardTaste: this.cardTaste,
            globalTaste: this.settings.globalTaste,
            authorIntent: this.hot.arc.authorIntent,
            storyBible: {
                authorIntent: sb.authorIntent || this.hot.arc.authorIntent,
                summary: sb.summary || '', coreRules: sb.coreRules || [], hooks: sb.hooks || [],
                relationMap: sb.relationMap || '',
            },
            customFit: this.hot.arc.customFit,
        };
    }

    scheduleCardPersist() {
        const id = adapter.getCardStoreId();
        if (id === null) {
            this.flushCardPersist();
            return;
        }
        if (this.pendingCardWrite && this.pendingCardWrite.id !== id) this.flushCardPersist();
        this.pendingCardWrite = {
            id, chatId: this.chatId,
            taste: deepClone(this.cardTaste), profile: deepClone(this.cardProfile),
        };
        if (this.cardPersistTimer) clearTimeout(this.cardPersistTimer);
        this.cardPersistTimer = setTimeout(() => { this.cardPersistTimer = null; this.flushCardPersist(); }, 600);
    }

    flushCardPersist() {
        if (this.cardPersistTimer) { clearTimeout(this.cardPersistTimer); this.cardPersistTimer = null; }
        const pending = this.pendingCardWrite;
        this.pendingCardWrite = null;
        if (!pending) return;
        if (pending.id === null || pending.id === undefined) return;
        Promise.all([
            adapter.writeCardTasteFor(pending.id, pending.taste),
            adapter.writeCardProfileFor(pending.id, pending.profile),
        ]).then(([tasteWhere, profileWhere]) => {
            if ((tasteWhere === 'chat' || profileWhere === 'chat') && this.chatId === pending.chatId) {
                // The host refused card-field writes: use the current chat fallback only.
                this.cold.cardTaste = normalizeTaste(pending.taste);
                this.cold.cardProfile = normalizePlayProfile(pending.profile);
                adapter.writeChatCold(this.cold);
                void adapter.persistChat();
            }
        }).catch((e) => console.warn('[AutoDirector] card persist failed', e));
    }

    syncCardFallbackToCold() {
        if (adapter.getCardStoreId() === null) {
            this.cold.cardTaste = deepClone(this.cardTaste);
            this.cold.cardProfile = deepClone(this.cardProfile);
        } else {
            this.cold.cardTaste = normalizeTaste({});
            this.cold.cardProfile = normalizePlayProfile({});
        }
    }

    persistCardStore() {
        if (adapter.getCardStoreId() === null) {
            this.syncCardFallbackToCold();
            adapter.writeChatCold(this.cold);
            void adapter.persistChat();
        } else {
            this.cold.cardTaste = normalizeTaste({});
            this.cold.cardProfile = normalizePlayProfile({});
            this.scheduleCardPersist();
        }
    }

    setCardTaste(taste, { persist = true, emit = true } = {}) {
        this.cardTaste = normalizeTaste(taste);
        const id = adapter.getCardStoreId();
        if (id === null) {
            this.cold.cardTaste = deepClone(this.cardTaste);
            if (persist) {
                adapter.writeChatCold(this.cold);
                void adapter.persistChat();
            }
        } else {
            this.cold.cardTaste = normalizeTaste({});
            if (persist) this.scheduleCardPersist();
        }
        if (emit) this.emit();
    }

    setCardProfile(profile, { persist = true, emit = true } = {}) {
        this.cardProfile = normalizePlayProfile(profile);
        const id = adapter.getCardStoreId();
        if (id === null) {
            this.cold.cardProfile = deepClone(this.cardProfile);
            if (persist) {
                adapter.writeChatCold(this.cold);
                void adapter.persistChat();
            }
        } else {
            this.cold.cardProfile = normalizePlayProfile({});
            if (persist) this.scheduleCardPersist();
        }
        if (emit) this.emit();
    }

    setGlobalTaste(taste) {
        this.settings = normalizeSettings({ ...this.settings, globalTaste: normalizeTaste(taste) });
        adapter.writeGlobalSettings(this.settings);
        void adapter.persistSettings();
        this.emit();
    }

    setGlobalProfile(profile) {
        this.settings = normalizeSettings({ ...this.settings, globalProfile: normalizePlayProfile(profile) });
        adapter.writeGlobalSettings(this.settings);
        void adapter.persistSettings();
        this.emit();
    }

    recordEditFeedback(kind, before, after, note = '') {
        if (String(before ?? '') === String(after ?? '')) return false;
        const entry = makeDirectFeedback({ kind, before, after, note, scope: 'card' });
        if (!entry) return false;
        const res = appendFeedback(this.cold.feedbackQueue, entry);
        if (!res.entry) return false;
        this.cold.feedbackQueue = res.queue;
        this.scheduleTasteAuto();
        return true;
    }

    rollbackBehaviorFrom(fromTurn) {
        const res = rollbackBehaviorDigest({
            digest: this.cold.behaviorDigest, turnsSinceProfile: this.cold.turnsSinceProfile, fromTurn,
        });
        if (!res.removed) return false;
        this.cold.behaviorDigest = res.digest;
        this.cold.turnsSinceProfile = res.turnsSinceProfile;
        this.cold.turnsSinceLearn = res.turnsSinceProfile;
        adapter.writeChatCold(this.cold);
        void adapter.persistChat();
        return true;
    }

    floorSnapshot(message) {
        const swipeId = Number.isInteger(message?.swipe_id) ? message.swipe_id : 0;
        if (Array.isArray(message?.swipe_info)) {
            return message.swipe_info?.[swipeId]?.extra?.autoDirector || null;
        }
        return message?.extra?.autoDirector || null;
    }

    /** Explicit floor microtag feedback; ordinary swipes never call this. */
    rateFloor(floorId, verdict, note = null) {
        const id = Number(floorId);
        const chat = adapter.getChat();
        const message = chat[id];
        if (!message || message.is_user || !['up', 'down'].includes(verdict)) return false;
        const snap = this.floorSnapshot(message);
        const latest = id === this.stateFloor();
        const fallback = latest && this.lastTurn ? {
            cueType: this.lastTurn.cueType || null,
            choiceTone: this.lastTurn.choiceTone || null,
            choiceLabel: this.lastTurn.choiceLabel || null,
            sceneTag: this.hot.antiRepeat.recentScenes.slice(-1)[0] || null,
        } : null;
        const ctx = snap?.turn || fallback || {};
        const textSlice = Array.from(String(message.mes ?? '').replace(/\s+/g, ' ').trim()).slice(0, 80).join('');
        const entry = makeFloorFeedback({
            verdict, note: note ?? '', floorId: id,
            cueType: ctx.cueType || null,
            choiceTone: ctx.choiceTone || null,
            choiceLabel: ctx.choiceLabel || null,
            sceneTag: ctx.sceneTag || snap?.antiRepeat?.recentScenes?.slice(-1)[0] || null,
            textSlice,
        });
        if (!entry) return false;
        const res = appendFeedback(this.cold.feedbackQueue, entry);
        if (!res.entry) return false;
        this.cold.feedbackQueue = res.queue;
        adapter.writeChatCold(this.cold);
        void adapter.persistChat();
        this.tasteNotice = null;
        this.scheduleTasteAuto();
        this.emit();
        return true;
    }

    cancelAutoTasteTimer() {
        if (this.autoTasteTimer) {
            clearTimeout(this.autoTasteTimer);
            this.autoTasteTimer = null;
        }
    }

    scheduleTasteAuto(delay = 5000) {
        if (!this.settings.enabled || (this.cold.feedbackQueue?.length || 0) < DISTILL_THRESHOLD) return;
        this.cancelAutoTasteTimer();
        this.autoTasteTimer = setTimeout(() => {
            this.autoTasteTimer = null;
            void this.maybeAutoDistill();
        }, Math.max(300, delay));
    }

    async maybeAutoDistill() {
        if (!this.settings.enabled || this.tasteBusy) return false;
        if ((this.cold.feedbackQueue?.length || 0) < DISTILL_THRESHOLD) return false;
        if (this.dailyBusyKind) await this.waitForDailyIdle(6000);
        if (this.dailyBusyKind || this.tasteBusy || adapter.isGenerating()) return false;
        return this.distillTaste({ manual: false });
    }

    /** Sequential low-frequency auto jobs: review first, then distill. */
    async runAutoTasteJobs({ skipProfile = false } = {}) {
        if (!this.settings.enabled) return;
        if (this.dailyBusyKind) await this.waitForDailyIdle(6000);
        if (this.tasteBusy || this.dailyBusyKind) return;
        const digestReady = (this.cold.behaviorDigest?.length || 0) >= 2;
        if (!skipProfile && this.settings.autoLearnTaste !== false
            && (((this.cold.turnsSinceProfile || 0) >= 8 && digestReady)
                || (this.cold.feedbackQueue?.length || 0) >= DISTILL_THRESHOLD)) {
            await this.reviewProfile({ manual: false, tune: false });
        }
        if (this.tasteBusy) return;
        if ((this.cold.feedbackQueue?.length || 0) >= DISTILL_THRESHOLD) await this.distillTaste({ manual: false });
    }

    async distillTaste({ manual = false } = {}) {
        if (!this.settings.enabled || this.tasteBusy) return false;
        let queue = normalizeFeedbackQueue(this.cold.feedbackQueue);
        if (!queue.length || (!manual && queue.length < DISTILL_THRESHOLD)) return false;
        if (this.dailyBusyKind) {
            const idle = await this.waitForDailyIdle(6000);
            if (!idle) {
                this.tasteNotice = { kind: 'warn', text: '后台正忙，稍后再沉淀口味。' };
                this.emit();
                return false;
            }
        }
        if (this.tasteBusy) return false;
        const chatId = adapter.getChatId();
        const floorId = this.stateFloor();
        if (!chatId || floorId < 0) return false;
        if (this.tasteLock.chatId !== chatId || this.tasteLock.floorId !== floorId) {
            invalidateDirectorLock(this.tasteLock, { chatId, floorId });
        }
        const consumedIds = queue.map((e) => e.id);
        const built = buildTasteDistillMessages({ cardTaste: this.cardTaste, globalTaste: this.settings.globalTaste, feedbackQueue: queue });
        const opId = ++this.tasteOp;
        this.tasteBusy = true;
        this.tasteNotice = { kind: 'info', text: '正在沉淀口味…' };
        this.emit();
        try {
            const out = await this.tasteRunner.run({
                chatId, floorId, request: { ...built, purpose: 'taste', minTokens: 1000 },
            });
            if (opId !== this.tasteOp) return false;
            if (!out || out.stale || out.aborted) return false;
            if (out.error) {
                this.tasteNotice = { kind: 'warn', text: '口味沉淀失败（超时/服务错误），反馈已保留。' };
                this.markBackgroundError(out.error, '口味沉淀');
                return false;
            }
            const parsed = repairJson(out.result);
            const patches = isPlainObject(parsed?.patches) ? parsed.patches : parsed;
            const result = applyTastePatches(this.cardTaste, patches);
            const allEmpty = isPlainObject(patches)
                && TASTE_CATEGORIES.every((cat) => Array.isArray(patches[cat]) && patches[cat].length === 0);
            if (!result.valid || (!result.applied.length && !allEmpty)) {
                this.tasteNotice = { kind: 'warn', text: '蒸馏结果没有可用的规则 JSON，反馈已保留。' };
                return false;
            }
            const consumed = new Set(consumedIds);
            this.cardTaste = normalizeTaste(result.taste);
            this.cold.feedbackQueue = normalizeFeedbackQueue(this.cold.feedbackQueue.filter((e) => !consumed.has(e.id)));
            this.syncCardFallbackToCold();
            adapter.writeChatCold(this.cold);
            this.persistCardStore();
            void adapter.persistChat();
            this.tasteNotice = { kind: 'ok', text: `已沉淀 ${result.applied.length} 条口味变更` };
            this.clearBackgroundError();
            this.emit();
            return true;
        } catch (e) {
            logUnexpected('distillTaste', e);
            this.tasteNotice = { kind: 'warn', text: '口味沉淀失败，反馈已保留。' };
            return false;
        } finally {
            if (opId === this.tasteOp) {
                this.tasteBusy = false;
                this.emit();
            }
        }
    }

    applyReviewL2(rawL2) {
        const incoming = [];
        const seen = new Set();
        const locked = this.hot.arc.l2.filter((n) => n.locked);
        for (const raw of Array.isArray(rawL2) ? rawL2 : []) {
            if (locked.some((l) => l.id === raw?.id)) continue;
            const node = normalizeL2Node(raw, incoming.length);
            if (!node || seen.has(node.id)) continue;
            seen.add(node.id);
            incoming.push({ ...node, locked: false });
            if (incoming.length >= LIMITS.l2) break;
        }
        if (!incoming.length) return false;
        this.hot.arc.l2 = [...locked, ...incoming].slice(0, LIMITS.l2);
        return true;
    }

    /** Standalone low-frequency semantic review; failure keeps digest/turns untouched. */
    async reviewProfile({ manual = false, tune = false } = {}) {
        if (!this.settings.enabled || this.tasteBusy) return false;
        if (!manual && (this.settings.autoLearnTaste === false
            || ((this.cold.turnsSinceProfile || 0) < 8 && (this.cold.feedbackQueue?.length || 0) < DISTILL_THRESHOLD))) return false;
        if (this.dailyBusyKind) {
            const idle = await this.waitForDailyIdle(8000);
            if (!idle) {
                this.tasteNotice = { kind: 'warn', text: '后台正忙，稍后再分析喜好。' };
                this.emit();
                return false;
            }
        }
        if (this.tasteBusy || adapter.isGenerating()) return false;
        const chatId = adapter.getChatId();
        const floorId = this.stateFloor();
        if (!chatId || floorId < 0) return false;
        if (this.tasteLock.chatId !== chatId || this.tasteLock.floorId !== floorId) {
            invalidateDirectorLock(this.tasteLock, { chatId, floorId });
        }
        const ctx = this.getProfileContext();
        const built = buildProfileReviewMessages({
            behaviorDigest: ctx.behaviorDigest, cardProfile: ctx.cardProfile, globalProfile: ctx.globalProfile,
            dismissedGuesses: ctx.dismissedGuesses, authorIntent: ctx.authorIntent, storyBible: ctx.storyBible,
            customFit: ctx.customFit, manual, includeL2: manual || tune,
            cardTaste: ctx.cardTaste, globalTaste: ctx.globalTaste,
        });
        const opId = ++this.tasteOp;
        this.tasteBusy = true;
        this.tasteNotice = { kind: 'info', text: '正在分析游玩喜好并定制剧情…' };
        this.emit();
        try {
            const out = await this.tasteRunner.run({
                chatId, floorId, request: { ...built, purpose: 'profile', minTokens: 1100 },
            });
            if (opId !== this.tasteOp) return false;
            if (!out || out.stale || out.aborted) return false;
            if (out.error) {
                this.tasteNotice = { kind: 'warn', text: '喜好分析失败（超时/服务错误），行为记录已保留。' };
                this.markBackgroundError(out.error, '画像复盘');
                return false;
            }
            const parsed = repairJson(out.result);
            if (!isPlainObject(parsed)) {
                this.tasteNotice = { kind: 'warn', text: '复盘结果不是合法 JSON，行为记录已保留。' };
                return false;
            }
            const review = isPlainObject(parsed.profileReview) ? parsed.profileReview : parsed;
            const known = ['profileUpdate', 'tasteCandidates', 'customFitUpdate', 'deckTilt', 'l2'].some((k) => k in review)
                || ['profileUpdate', 'tasteCandidates', 'customFitUpdate', 'deckTilt', 'l2'].some((k) => k in parsed);
            if (!known) {
                this.tasteNotice = { kind: 'warn', text: '复盘结果缺少画像字段，行为记录已保留。' };
                return false;
            }
            const committed = commitProfileReview({
                cardProfile: this.cardProfile, behaviorDigest: this.cold.behaviorDigest, turnsSinceProfile: this.cold.turnsSinceProfile,
                dismissedGuesses: this.cold.dismissedGuesses, review, feedbackQueue: this.cold.feedbackQueue, cardTaste: this.cardTaste,
            });
            const reviewed = committed;
            this.cardProfile = normalizePlayProfile(committed.cardProfile);
            this.cardTaste = normalizeTaste(committed.taste);
            this.cold.feedbackQueue = normalizeFeedbackQueue(reviewed.feedbackQueue);
            let hotChanged = false;
            const fitSource = isPlainObject(review.customFitUpdate) ? review.customFitUpdate : (isPlainObject(parsed.customFitUpdate) ? parsed.customFitUpdate : null);
            if (fitSource) {
                const merged = mergeCustomFit(this.hot.arc.customFit, fitSource);
                if (merged.ok) { this.hot.arc.customFit = merged.customFit; hotChanged = true; }
            } else if (reviewed.accepted.length && !this.hot.arc.customFit.locked) {
                const local = buildLocalCustomFit({
                    authorIntent: this.hot.arc.authorIntent, cardProfile: this.cardProfile, globalProfile: this.settings.globalProfile,
                    cardTaste: this.cardTaste, globalTaste: this.settings.globalTaste,
                });
                const merged = mergeCustomFit(this.hot.arc.customFit, local);
                if (merged.ok) { this.hot.arc.customFit = merged.customFit; hotChanged = true; }
            }
            const tiltSource = isPlainObject(review.deckTilt) ? review.deckTilt : (isPlainObject(parsed.deckTilt) ? parsed.deckTilt : null);
            if (tiltSource) this.cold.deckTilt = normalizeDeckTilt(tiltSource);
            if ((manual || tune) && Array.isArray(review.l2)) hotChanged = this.applyReviewL2(review.l2) || hotChanged;
            if (hotChanged) this.hot = this.fitHot(this.hot);
            // A successful review consumes the evidence window and resets the counter.
            this.cold.behaviorDigest = committed.behaviorDigest;
            this.cold.turnsSinceProfile = committed.turnsSinceProfile;
            this.cold.turnsSinceLearn = committed.turnsSinceProfile;
            this.syncCardFallbackToCold();
            adapter.writeChatCold(this.cold);
            this.persistCardStore();
            if (hotChanged && floorId >= 0) adapter.writeSnapshotAt(floorId, this.hot);
            void adapter.persistChat();
            this.tasteNotice = {
                kind: 'ok',
                text: `画像复盘完成：采纳 ${reviewed.accepted.length} 项推测，候选 ${reviewed.candidates.length} 条${hotChanged ? '，已更新定制剧情' : ''}`,
            };
            this.clearBackgroundError();
            this.emit();
            this.scheduleTasteAuto(1200);
            return true;
        } catch (e) {
            logUnexpected('reviewProfile', e);
            this.tasteNotice = { kind: 'warn', text: '喜好分析失败，行为记录已保留。' };
            return false;
        } finally {
            if (opId === this.tasteOp) {
                this.tasteBusy = false;
                this.emit();
            }
        }
    }

    async analyzeProfileAndTune() {
        return this.reviewProfile({ manual: true, tune: true });
    }

    /* ---- taste book editing ---------------------------------- */

    updateTasteRule(scope, category, id, rule) {
        if (scope === 'global') {
            const res = updateTasteRule(this.settings.globalTaste, category, id, rule);
            if (!res.ok) { this.tasteNotice = { kind: 'warn', text: tasteErrorText(res.reason) }; this.emit(); return false; }
            this.setGlobalTaste(res.taste);
            this.tasteNotice = null;
            return true;
        }
        const res = updateTasteRule(this.cardTaste, category, id, rule);
        if (!res.ok) { this.tasteNotice = { kind: 'warn', text: tasteErrorText(res.reason) }; this.emit(); return false; }
        this.setCardTaste(res.taste);
        this.tasteNotice = null;
        return true;
    }

    deleteTasteRule(scope, category, id) {
        const res = deleteTasteRule(scope === 'global' ? this.settings.globalTaste : this.cardTaste, category, id);
        if (!res.ok) return false;
        if (scope === 'global') this.setGlobalTaste(res.taste);
        else this.setCardTaste(res.taste);
        return true;
    }

    toggleTastePinned(scope, category, id, pinned = null) {
        const res = toggleTastePinned(scope === 'global' ? this.settings.globalTaste : this.cardTaste, category, id, pinned);
        if (!res.ok) return false;
        if (scope === 'global') this.setGlobalTaste(res.taste);
        else this.setCardTaste(res.taste);
        return true;
    }

    promoteTasteRule(category, id) {
        const res = promoteToGlobal({ cardTaste: this.cardTaste, globalTaste: this.settings.globalTaste, category, id });
        if (!res.ok) {
            this.tasteNotice = { kind: 'warn', text: res.reason === 'global-full' ? '全局口味本该分类已满，请先清理。' : '无法升格这条规则。' };
            this.emit();
            return false;
        }
        this.settings = normalizeSettings({ ...this.settings, globalTaste: res.globalTaste });
        adapter.writeGlobalSettings(this.settings);
        void adapter.persistSettings();
        this.setCardTaste(res.cardTaste);
        this.tasteNotice = { kind: 'ok', text: res.alreadyGlobal ? '全局已有同款规则，已移除当前卡重复项。' : '已升格为全局规则。' };
        this.emit();
        return true;
    }

    /* ---- v8 inferred taste, perspective-aware ------------------ */

    addPreference(scope, category, tag, perspective = 'neutral') {
        if (!PREFERENCE_CATEGORIES.includes(category)) return false;
        const target = scope === 'global' ? this.settings.globalTaste : this.cardTaste;
        const polarity = category === 'exclusions' ? 'avoid' : 'prefer';
        const res = manualAddPreference(target, category, { tag, perspective, polarity });
        if (!res.ok) {
            this.tasteNotice = { kind: 'warn', text: res.reason === 'cap-pinned' ? '该栏已满且规则都已锁定。' : '词条不能为空或该栏已满。' };
            this.emit();
            return false;
        }
        if (scope === 'global') this.setGlobalTaste(res.taste);
        else this.setCardTaste(res.taste);
        this.tasteNotice = null;
        return true;
    }

    editPreferenceItem(scope, category, id, patch = {}) {
        const target = scope === 'global' ? this.settings.globalTaste : this.cardTaste;
        const res = editPreference(target, category, id, patch);
        if (!res.ok) {
            this.tasteNotice = { kind: 'warn', text: res.reason === 'duplicate' ? '已有同视角、同极性的相同词条。' : '词条不能为空，或该词条已不存在。' };
            this.emit();
            return false;
        }
        if (scope === 'global') this.setGlobalTaste(res.taste);
        else this.setCardTaste(res.taste);
        this.tasteNotice = { kind: 'ok', text: '词条已更新。' };
        this.emit();
        return true;
    }

    confirmPreferenceItem(scope, category, id) {
        const target = scope === 'global' ? this.settings.globalTaste : this.cardTaste;
        const res = confirmPreference(target, category, id);
        if (!res.ok) return false;
        if (scope === 'global') this.setGlobalTaste(res.taste);
        else this.setCardTaste(res.taste);
        return true;
    }

    deletePreferenceItem(scope, category, id) {
        const target = scope === 'global' ? this.settings.globalTaste : this.cardTaste;
        if (scope === 'global') {
            const res = deletePreference(target, category, id);
            if (!res.ok) return false;
            this.setGlobalTaste(res.taste);
            return true;
        }
        const item = normalizeTaste(target)[category].find((r) => r.id === id);
        if (!item) return false;
        if (item.status === 'inferred' || item.pinned) {
            const res = dismissPreference(target, category, id, this.cold.dismissedGuesses);
            if (!res.ok) return false;
            this.cold.dismissedGuesses = normalizeDismissedGuesses(res.dismissedGuesses);
            this.setCardTaste(res.taste);
            this.cold.dismissedGuesses = normalizeDismissedGuesses(res.dismissedGuesses);
            adapter.writeChatCold(this.cold);
            this.tasteNotice = { kind: 'ok', text: '已删除并屏蔽这条推测，之后不会重复写入。' };
            this.emit();
            return true;
        }
        const res = deletePreference(target, category, id);
        if (!res.ok) return false;
        this.setCardTaste(res.taste);
        return true;
    }

    togglePreferencePin(scope, category, id) {
        const target = scope === 'global' ? this.settings.globalTaste : this.cardTaste;
        const res = togglePreferencePinned(target, category, id);
        if (!res.ok) return false;
        if (scope === 'global') this.setGlobalTaste(res.taste);
        else this.setCardTaste(res.taste);
        return true;
    }

    promotePreferenceItem(category, id) {
        const res = promotePreferenceToGlobal({ cardTaste: this.cardTaste, globalTaste: this.settings.globalTaste, category, id });
        if (!res.ok) {
            this.tasteNotice = { kind: 'warn', text: res.reason === 'global-full' ? '全局该栏已满，请先清理。' : '这条词条已不在当前卡。' };
            this.emit();
            return false;
        }
        this.settings = normalizeSettings({ ...this.settings, globalTaste: res.globalTaste });
        adapter.writeGlobalSettings(this.settings);
        void adapter.persistSettings();
        this.setCardTaste(res.cardTaste);
        this.tasteNotice = { kind: 'ok', text: res.alreadyGlobal ? '全局已有同款。' : '已移至全局通用。' };
        this.emit();
        return true;
    }

    exportTaste() {
        return exportTasteBundle({
            cardTaste: this.cardTaste, globalTaste: this.settings.globalTaste,
            cardProfile: this.cardProfile, globalProfile: this.settings.globalProfile, dismissedGuesses: this.cold.dismissedGuesses,
        });
    }

    importTaste(text) {
        const res = importTasteBundle(text);
        if (!res.ok) {
            this.tasteNotice = { kind: 'warn', text: `导入失败：${res.errors[0] || '结构不合法'}` };
            this.emit();
            return res;
        }
        this.settings = normalizeSettings({ ...this.settings, globalTaste: res.globalTaste, globalProfile: res.globalProfile });
        this.cardTaste = normalizeTaste(res.cardTaste);
        this.cardProfile = normalizePlayProfile(res.cardProfile);
        this.cold.dismissedGuesses = normalizeDismissedGuesses(res.dismissedGuesses);
        adapter.writeGlobalSettings(this.settings);
        void adapter.persistSettings();
        this.syncCardFallbackToCold();
        adapter.writeChatCold(this.cold);
        this.persistCardStore();
        void adapter.persistChat();
        this.tasteNotice = { kind: 'ok', text: '口味本与画像 JSON 已导入（当前卡 + 全局）。' };
        this.emit();
        return res;
    }

    /* ---- profile editing ------------------------------------- */

    editProfileField(field, value) {
        const res = updateProfileField(this.cardProfile, field, value);
        if (!res.ok) return false;
        this.setCardProfile(res.profile);
        this.tasteNotice = null;
        return true;
    }

    dismissProfileField(field) {
        const res = dismissProfileGuess(this.cardProfile, this.cold.dismissedGuesses, field);
        if (!res.ok) return false;
        this.cardProfile = normalizePlayProfile(res.profile);
        this.cold.dismissedGuesses = normalizeDismissedGuesses(res.dismissedGuesses);
        this.syncCardFallbackToCold();
        adapter.writeChatCold(this.cold);
        this.persistCardStore();
        void adapter.persistChat();
        this.tasteNotice = { kind: 'ok', text: '已划掉该推测，之后复盘不会再写入同一条。' };
        this.emit();
        return true;
    }

    promoteCardProfile() {
        const res = promoteProfileToGlobal({ cardProfile: this.cardProfile, globalProfile: this.settings.globalProfile });
        if (!res.ok) {
            this.tasteNotice = { kind: 'warn', text: '当前卡还没有可升格的画像。' };
            this.emit();
            return false;
        }
        this.setGlobalProfile(res.globalProfile);
        this.tasteNotice = { kind: 'ok', text: '已把当前卡画像合并进全局画像。' };
        this.emit();
        return true;
    }

    /* ---- customFit editing ----------------------------------- */

    editCustomFit(field, value) {
        if (!['tropeBlend', 'coreTwist', 'pacingStyle', 'castAngle', 'surpriseSlot'].includes(field)) return false;
        if (this.hot.arc.customFit.locked) {
            this.setStatus('本卡定制方案已锁定，请先解锁再改。', 'warn');
            return false;
        }
        const merged = mergeCustomFit(this.hot.arc.customFit, { [field]: value });
        if (!merged.ok) return false;
        this.hot = this.fitHot({ ...this.hot, arc: { ...this.hot.arc, customFit: merged.customFit } });
        this.persistHot();
        this.tasteNotice = null;
        return true;
    }

    toggleCustomFitLock() {
        this.hot = this.fitHot({
            ...this.hot,
            arc: { ...this.hot.arc, customFit: { ...this.hot.arc.customFit, locked: !this.hot.arc.customFit.locked } },
        });
        this.persistHot();
        return this.hot.arc.customFit.locked;
    }

    /* ------------------------------------------------------------ */
    /* Background request plumbing                                  */
    /* ------------------------------------------------------------ */

    classifyApiFailure(error) {
        if (error?.code === 'CONFIG') return { kind: 'config', label: '未配置独立 API', message: error.message || '请先到设置填写 Base URL 与 Model。' };
        if (error?.name === 'TimeoutError' || error?.code === 'ETIMEDOUT') {
            const ms = Number(error?.timeoutMs) || Number(this.settings?.api?.timeoutMs) || 30000;
            return {
                kind: 'timeout', label: '请求超时',
                message: `超过 ${Math.round(ms / 1000)} 秒没有收到上游响应（模型 ${this.settings?.api?.model || '未配置'}）。可在设置里增大超时时间、开启 streaming，或换更快的模型。`,
            };
        }
        if (error?.code === 'CORS_OR_NETWORK' || error?.name === 'TypeError') {
            return { kind: 'network', label: 'CORS 或网络失败', message: '浏览器没有拿到有效 HTTP 响应（常见是 CORS、网络不可达，或上游网关中断）。检查 Base URL/网络后重试。' };
        }
        if (error?.name === 'BadResponse' || error?.name === 'StreamError') {
            return { kind: 'response', label: '模型拒答或空 JSON', message: error.message || '模型拒绝回答、返回空内容或无法解析的 JSON。' };
        }
        const status = Number(error?.status) || 0;
        if ([400, 401, 403, 404, 422].includes(status)) {
            return { kind: 'auth_model', label: 'Key、URL 或模型错误', message: `HTTP ${status}：请检查 API Key、Base URL 与 Model 名。` };
        }
        if (status) {
            return { kind: 'network', label: 'CORS 或网络失败', message: `上游返回 HTTP ${status}；稍后重试或检查代理/CORS。` };
        }
        return { kind: 'response', label: '模型拒答或空 JSON', message: error?.message || '请求失败。' };
    }

    setApiError(errorOrState) {
        if (!errorOrState) { this.apiError = null; return; }
        const state = errorOrState.label ? errorOrState : this.classifyApiFailure(errorOrState);
        this.apiError = { ...state, at: Date.now() };
        this.status = { text: `后台静默降级：${state.label}`, kind: 'warn', at: Date.now() };
        this.emit();
    }

    markBackgroundError(error, kind = '') {
        const state = this.classifyApiFailure(error);
        this.apiError = { ...state, source: kind || '', at: Date.now() };
        this.status = { text: `后台静默降级（${kind || '合体编剧'}）：${state.label}`, kind: 'warn', at: Date.now() };
        console.debug('[AutoDirector] background degraded', kind, state.kind, error?.message || error);
        this.emit();
    }

    clearBackgroundError() {
        this.apiError = null;
        if (this.status.kind === 'warn') this.status = { text: '就绪', kind: 'idle', at: Date.now() };
    }

    beginDailyBusy(kind) {
        const owner = Symbol(kind || 'daily');
        this.dailyOwner = owner;
        this.dailyBusyKind = kind;
        this.deepRunning = kind === 'deep';
        this.emit();
        return owner;
    }

    endDailyBusy(owner) {
        if (this.dailyOwner !== owner) return false;
        this.dailyOwner = null;
        this.dailyBusyKind = null;
        this.deepRunning = false;
        this.flushDailyWaiters();
        this.emit();
        return true;
    }

    flushDailyWaiters() {
        const waiters = this.dailyIdleWaiters.splice(0);
        for (const resolve of waiters) {
            try { resolve(!this.dailyBusyKind); } catch { /* noop */ }
        }
    }

    waitForDailyIdle(timeoutMs = 3500) {
        if (!this.dailyBusyKind) return Promise.resolve(true);
        return new Promise((resolve) => {
            let done = false;
            const timer = setTimeout(() => {
                if (done) return;
                done = true;
                this.dailyIdleWaiters = this.dailyIdleWaiters.filter((w) => w !== onIdle);
                resolve(!this.dailyBusyKind);
            }, Math.max(300, timeoutMs));
            const onIdle = (idle) => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                resolve(!!idle);
            };
            this.dailyIdleWaiters.push(onIdle);
        });
    }

    async runDailyRequest({ kind, chatId, floorId, request, owner = null }) {
        if (floorId < 0 || !this.isContext(chatId, floorId)) {
            return { stale: true, aborted: true, error: null, result: null };
        }
        const externalOwner = owner !== null;
        const myOwner = externalOwner ? owner : this.beginDailyBusy(kind);
        const opId = ++this.dailyOp;
        if (!externalOwner) this.emit();
        try {
            const out = await this.dailyRunner.run({ chatId, floorId, request });
            if (opId !== this.dailyOp) return { stale: true, aborted: true, error: null, result: null };
            if (out.error) this.markBackgroundError(out.error, kind);
            return out;
        } catch (e) {
            if (opId === this.dailyOp) this.markBackgroundError(e, kind);
            return { stale: false, aborted: false, error: e, result: null };
        } finally {
            // A multi-step deep read reuses its owner and clears it once, at the end.
            if (!externalOwner && this.dailyOwner === myOwner) this.endDailyBusy(myOwner);
        }
    }

    async runPrivateRequest({ chatId, floorId, request }) {
        if (floorId < 0 || this.privateLock.chatId !== chatId || this.privateLock.floorId !== floorId) {
            invalidateDirectorLock(this.privateLock, { chatId, floorId });
        }
        const opId = ++this.privateOp;
        this.privateBusy = true;
        this.privateError = null;
        this.emit();
        try {
            const out = await this.privateRunner.run({ chatId, floorId, request });
            if (opId !== this.privateOp) return { stale: true, aborted: true, error: null, result: null };
            if (out.error) {
                this.privateError = `私聊请求失败（${out.error.status ? `HTTP ${out.error.status}` : (out.error.name === 'TimeoutError' ? '超时' : '网络/配置')}），已保留当前记录。`;
            }
            return out;
        } catch (e) {
            if (opId === this.privateOp) this.privateError = `私聊请求失败：${e?.message || '未知错误'}`;
            return { stale: false, aborted: false, error: e, result: null };
        } finally {
            if (opId === this.privateOp) {
                this.privateBusy = false;
                this.emit();
            }
        }
    }

    appendRunLog({ kind = 'llm', channel = '', status = 'ok', durationMs = 0, input = '', output = '', error = '', errorKind = '', model = '', timeoutMs = 0, note = '' } = {}) {
        const now = Date.now();
        this.logSeq = (this.logSeq || 0) + 1;
        const row = {
            id: `log_${now.toString(36)}_${this.logSeq}`,
            at: now,
            kind: String(kind || 'llm').slice(0, 48),
            channel: String(channel || '').slice(0, 24),
            status: ['ok', 'error', 'stale', 'info'].includes(status) ? status : 'ok',
            durationMs: Math.max(0, Math.round(Number(durationMs) || 0)),
            input: String(input ?? '').slice(0, LIMITS.runLogChars),
            output: String(output ?? '').slice(0, LIMITS.runLogChars),
            error: String(error ?? '').slice(0, 700),
            ...(note ? { note: String(note).slice(0, 400) } : {}),
            ...(errorKind ? { errorKind: String(errorKind).slice(0, 24) } : {}),
            ...(model ? { model: String(model).slice(0, 80) } : {}),
            ...(Number(timeoutMs) > 0 ? { timeoutMs: Math.round(Number(timeoutMs)) } : {}),
        };
        if (!Array.isArray(this.cold.runLog)) this.cold.runLog = [];
        this.cold.runLog.push(row);
        let total = this.cold.runLog.reduce((n, r) => n + String(r.input || '').length + String(r.output || '').length + String(r.error || '').length + String(r.note || '').length, 0);
        while (this.cold.runLog.length > 1 && (this.cold.runLog.length > LIMITS.runLog || total > LIMITS.runLogTotal)) {
            let removeIndex = this.cold.runLog.findIndex((r) => r.status !== 'error');
            if (removeIndex < 0) removeIndex = 0;
            const [removed] = this.cold.runLog.splice(removeIndex, 1);
            total -= String(removed.input || '').length + String(removed.output || '').length + String(removed.error || '').length + String(removed.note || '').length;
        }
        adapter.writeChatCold(this.cold);
        void adapter.persistChat();
        this.emit();
    }

    clearRunLog() {
        this.cold.runLog = [];
        adapter.writeChatCold(this.cold);
        void adapter.persistChat();
        this.emit();
    }

    async invokeLLM(req = {}, channel = 'daily') {
        let systemPrompt = String(req.systemPrompt || '');
        let prompt = String(req.prompt || '');
        const target = this.settings.customPromptTarget || 'actor';
        if (target === 'director' || target === 'both') {
            systemPrompt = withCustomHead(systemPrompt, this.settings.customPromptHead);
            prompt = withCustomTail(prompt, this.settings.customPromptTail);
        }
        const started = Date.now();
        const input = formatLlmLogInput(systemPrompt, prompt);
        const model = String(this.settings.api?.model || '').trim();
        const timeoutMs = Number(req.timeoutMs) > 0 ? Number(req.timeoutMs) : Number(this.settings.api?.timeoutMs || 0);
        try {
            const result = await adapter.callLLM({ ...req, systemPrompt, prompt, settings: this.settings });
            this.appendRunLog({ kind: req.purpose || 'llm', channel, status: 'ok', durationMs: Date.now() - started, input, output: result, model, timeoutMs });
            return result;
        } catch (e) {
            const failure = this.classifyApiFailure(e);
            const raw = String(e?.message || e || '').trim();
            const detail = `${failure.label}：${failure.message}${raw && raw !== failure.message && !failure.message.includes(raw) ? `（原始错误：${raw}）` : ''}`;
            this.appendRunLog({
                kind: req.purpose || 'llm', channel, status: 'error', durationMs: Date.now() - started, input,
                error: detail, errorKind: failure.kind, model, timeoutMs,
            });
            throw e;
        }
    }

    applyActorCustomPrompt(prompt) {
        const target = this.settings.customPromptTarget || 'actor';
        if (target !== 'actor' && target !== 'both') return prompt;
        return withCustomTail(withCustomHead(prompt, this.settings.customPromptHead), this.settings.customPromptTail);
    }

    saveCustomPrompts({ head = '', tail = '', target = 'actor' } = {}) {
        this.patchSettings({ customPromptHead: head, customPromptTail: tail, customPromptTarget: target });
        this.setStatus('自定义提示词已保存', 'ok');
        return true;
    }

    /* ------------------------------------------------------------ */
    /* Deep read / opening story bible                              */
    /* ------------------------------------------------------------ */

    applyBootstrapFallback({ info, deep, focus, skeleton, targetFloor, settings, schedule = true }) {
        if (!this.isContext(this.chatId, targetFloor)) return false;
        if (this.hot.arc.l0) return false;
        const fb = buildFallbackBootstrap({
            character: info.primary, deepRead: deep, focus, settings,
            playerName: info.playerName, sourceHash: deep.sourceHash, rng: Math.random,
        });
        const localFit = buildLocalCustomFit({
            authorIntent: fb.hot.arc.authorIntent, cardProfile: this.cardProfile, globalProfile: this.settings.globalProfile,
            cardTaste: this.cardTaste, globalTaste: this.settings.globalTaste,
        });
        this.hot = this.fitHot({
            ...fb.hot,
            arc: { ...fb.hot.arc, customFit: localFit },
            castFocus: focus,
            wish: this.hot.wish || '',
            choices: settings.showChoicesBar
                ? sanitizeChoices(fb.hot.choices, { hot: fb.hot, settings, ensureMinimum: true, rng: Math.random })
                : [],
        });
        if (!this.cold.storyBible || this.cold.storyBible.fallback === true) this.cold.storyBible = fb.storyBible;
        if (skeleton) this.cold.worldIndex = { text: skeleton.text, hash: skeleton.hash, chars: skeleton.chars, included: skeleton.included, filtered: skeleton.filtered };
        this.cold = normalizeColdState(this.cold);
        try {
            this.applyFateDice({ initial: true, persist: false });
        } catch (e) {
            logUnexpected('applyFateDice(fallback)', e);
        }
        adapter.writeSnapshotAt(targetFloor, this.hot);
        adapter.writeChatCold(this.cold);
        void adapter.persistChat();
        this.lastSnapshotFloor = targetFloor;
        this.clearBackgroundError();
        this.setStatus('已用本地兜底建档，可稍后“重新精读原卡与世界书”', 'warn');
        if (schedule) this.scheduleAutoTurn({ delay: 900 });
        return true;
    }

    reportDeepReadFailure(errorOrState, { fallbackApplied = false, localPlots = false } = {}) {
        const state = errorOrState?.label ? errorOrState : this.classifyApiFailure(errorOrState);
        this.apiError = { ...state, source: '生成路线图', at: Date.now() };
        this.status = {
            text: `生成路线图失败：${state.label}${localPlots ? '；已用世界书随机小剧情兜底' : (fallbackApplied ? '（已用本地兜底，但路线图未生成）' : '')}`,
            kind: 'warn', at: Date.now(),
        };
        this.emit();
    }

    applyBootstrap({ parsed, deep, skeleton, focus, targetFloor, reread, initial, settings }) {
        if (!this.isContext(this.chatId, targetFloor)) return false;
        const storyBible = parsed.storyBible;
        if (initial) {
            let newHot = normalizeHotState({
                ...parsed.hot,
                castFocus: focus,
                wish: this.hot.wish || parsed.hot.wish || '',
                choices: settings.showChoicesBar
                    ? sanitizeChoices(parsed.hot.choices, { hot: parsed.hot, settings, ensureMinimum: true, rng: Math.random })
                    : [],
            });
            newHot.arc.customFit = normalizeCustomFit(newHot.arc.customFit);
            const fit = newHot.arc.customFit;
            if (!fit.tropeBlend && !fit.coreTwist && !fit.pacingStyle && !fit.castAngle) {
                newHot.arc.customFit = buildLocalCustomFit({
                    authorIntent: newHot.arc.authorIntent, cardProfile: this.cardProfile, globalProfile: this.settings.globalProfile,
                    cardTaste: this.cardTaste, globalTaste: this.settings.globalTaste,
                });
            }
            // Route tree comes only from this extraction; merge nothing from the
            // old L1/L2 timeline. ensureCharacterRoutes only fills missing character branches.
            newHot.roadmap = ensureCharacterRoutes(newHot.roadmap, Object.keys(newHot.cast || {}));
            this.archiveHotPastOverflow(newHot);
            newHot = this.fitHot(newHot);
            this.hot = newHot;
            if (parsed.events?.length) this.cold = normalizeColdState({ ...this.cold, eventDeck: this.cold.eventDeck });
        } else {
            // Re-read refreshes storyBible/authorIntent without resetting the run.
            let newHot = normalizeHotState({
                ...this.hot,
                arc: {
                    ...this.hot.arc,
                    authorIntent: this.hot.arc.authorIntent.locked
                        ? this.hot.arc.authorIntent
                        : parsed.hot.arc.authorIntent,
                },
            });
            // Re-read refreshes the card-derived voice anchors for the existing
            // cast while leaving relationship, memo and arc progression intact.
            for (const [name, cast] of Object.entries(newHot.cast)) {
                const src = storyBible.voices?.[name];
                if (!src) continue;
                for (const key of ['speech', 'coreDrive', 'taboo', 'contrast']) {
                    if (src[key]) cast.voice[key] = cleanString(src[key], 80, cast.voice[key]);
                }
            }
            // Re-read is the migration path for old single-lane chats: keep
            // existing relationship state, but add every newly extracted cast
            // (worldbook/BaiBai seeds were merged into parsed.hot.cast above).
            for (const [name, entry] of Object.entries(parsed.hot.cast || {})) {
                if (!newHot.cast[name]) newHot.cast[name] = deepClone(entry);
            }
            newHot.castFocus = focus;
            if (!this.hot.arc.customFit.locked) {
                const localFit = buildLocalCustomFit({
                    authorIntent: newHot.arc.authorIntent, cardProfile: this.cardProfile, globalProfile: this.settings.globalProfile,
                    cardTaste: this.cardTaste, globalTaste: this.settings.globalTaste,
                });
                const incomingFit = parsed.hot.arc.customFit;
                const fit = incomingFit && (incomingFit.tropeBlend || incomingFit.coreTwist || incomingFit.pacingStyle || incomingFit.castAngle) ? incomingFit : localFit;
                const merged = mergeCustomFit(this.hot.arc.customFit, fit);
                if (merged.ok) newHot.arc.customFit = merged.customFit;
            }
            if (parsed.hot.roadmap?.nodes?.length) {
                newHot.roadmap = ensureCharacterRoutes(parsed.hot.roadmap, Object.keys(newHot.cast || {}));
            }
            this.archiveHotPastOverflow(newHot);
            this.hot = this.fitHot(newHot);
        }
        if (parsed.events?.length) {
            const hooks = new Set(this.cold.eventDeck.map((c) => c.hook.toLowerCase()));
            const ids = new Set(this.cold.eventDeck.map((c) => c.id));
            for (const ev of parsed.events) {
                if (ids.has(ev.id) || hooks.has(ev.hook.toLowerCase())) continue;
                if (this.cold.eventDeck.length >= LIMITS.eventDeck) break;
                this.cold.eventDeck.push(ev);
                ids.add(ev.id);
                hooks.add(ev.hook.toLowerCase());
            }
        }
        this.cold.storyBible = storyBible;
        if (skeleton) this.cold.worldIndex = { text: skeleton.text, hash: skeleton.hash, chars: skeleton.chars, included: skeleton.included, filtered: skeleton.filtered };
        this.cold = normalizeColdState(this.cold);
        if (this.settings.showChoicesBar && this.hot.choices.length < LIMITS.choicesMin) this.seedChoicesInMemory();
        try {
            this.applyFateDice({ initial: !!initial, persist: false });
        } catch (e) {
            logUnexpected('applyFateDice(bootstrap)', e);
        }
        adapter.writeSnapshotAt(targetFloor, this.hot);
        adapter.writeChatCold(this.cold);
        void adapter.persistChat();
        this.lastSnapshotFloor = targetFloor;
        this.clearBackgroundError();
        this.emit();
        return true;
    }

    async runDeepRead({ reread = false } = {}) {
        if (!this.settings.enabled) return false;
        const ctx = this.prepareContext();
        if (!ctx.ok) {
            this.setStatus('还没有可落盘的 AI 回复楼', 'warn');
            return false;
        }
        const settings = this.settings;
        const initial = !this.hot.arc.l0 || !this.cold.storyBible;
        let owner = null;
        try {
            owner = this.beginDailyBusy('deep');
            this.apiError = null;
            this.charInfo = adapter.readCharacterCards();
            this.coreCastCount = this.charInfo.coreCastCount;
            const info = this.charInfo;
            const entries = await adapter.readWorldEntries();
            this.lastWorldEntries = entries;
            if (!this.isContext(ctx.chatId, ctx.floorId)) return false;
            // Worldbook character entries + BaiBaiBook public npcs are equally
            // authoritative recall hints: mother/sisters alone are not the cast.
            const worldCastSeeds = inferCoreCastSeedsFromWorld(entries);
            let baiBaiCtx = null;
            try {
                baiBaiCtx = settings.useBaiBaiBook === false || typeof adapter.getBaiBaiBookContext !== 'function'
                    ? null : adapter.getBaiBaiBookContext({ withHistory: false });
            } catch { /* optional plugin */ }
            const baiBaiCastSeedsList = baiBaiCtx
                ? baiBaiCastSeeds(baiBaiCtx, { exclude: [info.playerName, '你', '玩家'] }) : [];
            const castSeeds = [];
            const seenSeeds = new Set();
            for (const item of [...worldCastSeeds, ...baiBaiCastSeedsList]) {
                const name = item?.name;
                if (!name || seenSeeds.has(name) || name === info.playerName) continue;
                seenSeeds.add(name);
                castSeeds.push(item);
                if (castSeeds.length >= LIMITS.cast) break;
            }
            const castHints = castSeeds.map((item) => item.name);
            const effectiveCoreCount = Math.max(Number(info.coreCastCount) || 1, castHints.length || 0);
            const effectiveFocus = settings.castFocusMode === 'solo'
                ? 'solo'
                : (settings.castFocusMode === 'ensemble' || effectiveCoreCount > 1
                    ? 'ensemble'
                    : resolveCastFocus({ settings, coreCastCount: effectiveCoreCount }));
            const deep = buildDeepRead({
                character: info.primary, entries, maxChars: settings.memorySources.deepReadMaxChars,
                filterKeywords: settings.loreFilterKeywords || [],
            });
            const skeleton = buildWorldSkeleton(entries, { maxChars: 1500, filterKeywords: settings.loreFilterKeywords || [] });

            const extracts = [];
            if (deep.chunks.length > 1) {
                for (let i = 0; i < deep.chunks.length; i++) {
                    if (!this.isContext(ctx.chatId, ctx.floorId)) return false;
                    const req = buildChunkExtractMessages({ chunk: deep.chunks[i], index: i, count: deep.chunks.length, settings });
                    const out = await this.runDailyRequest({
                        kind: 'deep', chatId: ctx.chatId, floorId: ctx.floorId, owner,
                        request: { ...req, purpose: 'chunk', minTokens: 900, timeoutMs: Math.max(Number(settings.api.timeoutMs) || 30000, 90000) },
                    });
                    if (!out || out.stale || out.aborted) return false;
                    if (out.error) {
                        const fallbackApplied = initial && this.isContext(ctx.chatId, ctx.floorId)
                            ? this.applyBootstrapFallback({ info, deep, focus: effectiveFocus, skeleton, targetFloor: ctx.floorId, settings, schedule: false })
                            : false;
                        this.reportDeepReadFailure(out.error, { fallbackApplied });
                        return false;
                    }
                    const parsed = parseChunkExtractResponse(out.result);
                    if (!parsed) {
                        let fallbackApplied = false;
                        if (initial && this.isContext(ctx.chatId, ctx.floorId)) {
                            this.markBackgroundError({ name: 'BadResponse' }, '精读分批');
                            fallbackApplied = this.applyBootstrapFallback({ info, deep, focus: effectiveFocus, skeleton, targetFloor: ctx.floorId, settings, schedule: false });
                        }
                        this.reportDeepReadFailure({ kind: 'response', label: '模型返回无法解析', message: '精读分批返回的 JSON 无法解析；请查看运行日志中该次输出。' }, { fallbackApplied });
                        return false;
                    }
                    extracts.push(parsed);
                }
            }

            const chunkNotes = formatChunkNotes(extracts);
            // If BaiBaiBook has a complete compressed history, reuse it instead
            // of re-reading/re-summarising the same chat again. Fall back to the
            // raw recent dialogue when BaiBaiBook is absent/incomplete.
            const baiBaiHistory = this.baiBaiContextText({ before: adapter.getChat().length, withHistory: true, maxChars: 12000 });
            const chatHistory = baiBaiHistory || buildRecentDialogue(adapter.getChat(), {
                floors: Math.min(80, Math.max(20, settings.memorySources.recentFloorsForReplan || 20)),
                maxChars: 12000,
            });
            const spineReq = buildSpineMessages({
                deepRead: deep, chunkNotes, playerName: info.playerName, settings, focus: effectiveFocus,
                coreCastCount: effectiveCoreCount, sourceHash: deep.sourceHash, castHints,
                taste: this.getTasteContext(), profileContext: this.getProfileContext(), chatHistory,
            });
            const spineTimeoutMs = Math.max(Number(settings.api.timeoutMs) || 30000, 120000);
            const requestSpine = () => this.runDailyRequest({
                kind: 'deep', chatId: ctx.chatId, floorId: ctx.floorId, owner,
                request: { ...spineReq, purpose: 'spine', minTokens: 1800, timeoutMs: spineTimeoutMs },
            });
            let finalOut = await requestSpine();
            if (finalOut?.error && [undefined, 'CORS_OR_NETWORK'].includes(finalOut.error.code)
                && ['TypeError', 'Error'].includes(finalOut.error.name || 'Error')) {
                // Fast CORS/network failures can be transient on relays. Retry once;
                // a real timeout already waited the full long timeout and is surfaced.
                const failure = this.classifyApiFailure(finalOut.error);
                this.appendRunLog({
                    kind: 'spine-retry', channel: 'daily', status: 'info',
                    note: `网络失败，自动重试一次：${failure.label}（${failure.message}）`,
                    errorKind: failure.kind, model: settings.api?.model || '', timeoutMs: spineTimeoutMs,
                });
                this.setStatus('网络失败，2 秒后自动重试生成路线图…', 'warn');
                await new Promise((resolve) => setTimeout(resolve, 2000));
                if (!this.isContext(ctx.chatId, ctx.floorId)) return false;
                finalOut = await requestSpine();
            }
            if (!finalOut || finalOut.stale || finalOut.aborted) return false;
            if (finalOut.error) {
                const fallbackApplied = initial && this.isContext(ctx.chatId, ctx.floorId)
                    ? this.applyBootstrapFallback({ info, deep, focus: effectiveFocus, skeleton, targetFloor: ctx.floorId, settings, schedule: false })
                    : false;
                let localPlots = false;
                try {
                    const localResult = this.applyLocalSmallPlots({ entries, count: 3, quiet: true, persist: true });
                    localPlots = !!(localResult.ok && localResult.count > 0);
                } catch { localPlots = false; }
                this.reportDeepReadFailure(finalOut.error, { fallbackApplied, localPlots });
                return false;
            }
            const parsed = parseSpineResponse(finalOut.result, {
                sourceHash: deep.sourceHash, focus: effectiveFocus, chunkCount: deep.chunkCount,
                coreNames: (info.characters || []).map((c) => c.name),
            });
            if (!parsed) {
                this.markBackgroundError({ name: 'BadResponse' }, '建档');
                let fallbackApplied = false;
                if (initial && this.isContext(ctx.chatId, ctx.floorId)) {
                    fallbackApplied = this.applyBootstrapFallback({ info, deep, focus: effectiveFocus, skeleton, targetFloor: ctx.floorId, settings, schedule: false });
                }
                this.reportDeepReadFailure({ kind: 'response', label: '模型返回无法解析', message: '建档 spine 返回的 JSON 无法解析；请查看运行日志中该次输出，或点“重新生成路线图”重试。' }, { fallbackApplied });
                return false;
            }
            if (!this.isContext(ctx.chatId, ctx.floorId)) return false;
            if (effectiveFocus !== 'solo' && castSeeds.length) {
                parsed.hot.cast = mergeCastSeeds(parsed.hot.cast, castSeeds);
                if (parsed.hot.roadmap?.nodes?.length) {
                    parsed.hot.roadmap = ensureCharacterRoutes(parsed.hot.roadmap, Object.keys(parsed.hot.cast));
                }
                parsed.hot.castFocus = 'ensemble';
            }
            const applied = this.applyBootstrap({
                parsed, deep, skeleton, focus: effectiveFocus, targetFloor: ctx.floorId, reread, initial, settings,
            });
            if (!applied) return false;
            this.wishDirty = false;
            this.seedChoicesInMemory();
            this.emit();

            // Second small batch: 8 (spine) + 10 = 18 event cards for the cold deck.
            if (initial && this.isContext(ctx.chatId, ctx.floorId) && this.cold.eventDeck.length < 16) {
                try { await this.runEventBatch({ count: 10, owner }); } catch (e) { logUnexpected('bootstrapEventBatch', e); }
            }
            this.scheduleAutoTurn({ delay: 900 });
            return true;
        } catch (e) {
            logUnexpected('runDeepRead', e);
            this.reportDeepReadFailure(e);
            return false;
        } finally {
            if (owner) this.endDailyBusy(owner);
            this.emit();
        }
    }

    async runEventBatch({ count = 5, owner = null } = {}) {
        if (!this.settings.enabled) return false;
        if (this.deepRunning && !owner) return false;
        const ctx = this.prepareContext();
        if (!ctx.ok) return false;
        const hotBase = deepClone(this.hot);
        const coldBase = deepClone(this.cold);
        const req = buildEventBatchMessages({
            hot: hotBase, cold: coldBase, settings: this.settings, count,
            focus: hotBase.castFocus || resolveCastFocus({ hot: hotBase, settings: this.settings, coreCastCount: this.coreCastCount }),
            taste: this.getTasteContext(),
            baiBaiContext: this.baiBaiContextText({ withHistory: false, maxChars: 2500 }),
        });
        const out = await this.runDailyRequest({
            kind: 'events', chatId: ctx.chatId, floorId: ctx.floorId, owner,
            request: { ...req, purpose: 'events', minTokens: 1200 },
        });
        if (!out || out.stale || out.aborted || out.error) return false;
        const events = parseEventBatchResponse(out.result, {
            castNames: Object.keys(hotBase.cast || {}),
            focus: hotBase.castFocus || resolveCastFocus({ hot: hotBase, settings: this.settings, coreCastCount: this.coreCastCount }),
            requireAnchor: true,
        });
        if (!events) {
            this.markBackgroundError({ name: 'BadResponse' }, '牌堆补牌');
            return false;
        }
        if (!this.isContext(ctx.chatId, ctx.floorId)) return false;
        const hooks = new Set(coldBase.eventDeck.map((c) => c.hook.toLowerCase()));
        const ids = new Set(coldBase.eventDeck.map((c) => c.id));
        for (const card of events) {
            const ev = card;
            if (ids.has(ev.id) || hooks.has(ev.hook.toLowerCase())) continue;
            if (coldBase.eventDeck.length >= LIMITS.eventDeck) break;
            coldBase.eventDeck.push(ev);
            ids.add(ev.id);
            hooks.add(ev.hook.toLowerCase());
        }
        this.cold = normalizeColdState(coldBase);
        adapter.writeChatCold(this.cold);
        void adapter.persistChat();
        this.clearBackgroundError();
        this.emit();
        return true;
    }

    _nextRandomEventNodeId(rm) {
        const used = new Set((rm.nodes || []).map((n) => n.id));
        for (let i = 0; i < 1000; i++) {
            const id = (`ev${(Date.now() + i).toString(36)}`).slice(-16);
            if (!used.has(id)) return id;
        }
        return `ev${Math.random().toString(36).slice(2, 12)}`.slice(0, 16);
    }

    _attachRandomEventRoadmap(hot, result) {
        const rm = hot.roadmap;
        if (!rm?.nodes?.length || !result?.card) return { hot, added: false };
        const card = result.card;
        const safeCue = result.cue?.cue || card.hook;
        const lines = rm.lines || [];
        const lineIds = ['main'];
        for (const owner of result.ownerChars || []) {
            const lineId = `char:${owner}`;
            if (lines.some((l) => l.id === lineId)) lineIds.push(lineId);
        }
        if (result.linkTarget && !['main', 'cross'].includes(result.linkTarget) && lines.some((l) => l.id === result.linkTarget)) {
            lineIds.push(result.linkTarget);
        }
        const parent = rm.nodes.find((n) => n.status === 'current')
            || [...rm.nodes].sort((a, b) => b.order - a.order).find((n) => n.status !== 'past')
            || rm.nodes[rm.nodes.length - 1];
        if (!parent) return { hot, added: false };
        const id = this._nextRandomEventNodeId(rm);
        const node = {
            id,
            order: Math.max(...rm.nodes.map((n) => n.order || 0)) + 1,
            title: cleanString(safeCue, 30, '随机事件'),
            spoiler: cleanString(safeCue, 80, ''),
            status: 'forecast',
            lineIds: [...new Set(lineIds)],
            origin: 'random_event',
            fromNodeIds: [parent.id],
            locked: false,
            stale: false,
            branchSeed: cleanString(card.traitAxis || card.id, 40, ''),
            triggerHint: '',
            rippleReason: '',
        };
        const links = [...(rm.crossLinks || []), {
            id: `x_${id}`, fromId: parent.id, toId: id, kind: 'random_event', label: cleanString(safeCue, 24, ''),
        }];
        const undo = makeRoadmapUndo(this.roadmapWithTexts(rm));
        this.cold.lastRoadmapUndo = undo;
        return {
            hot: { ...hot, roadmap: normalizeRoadmap({ ...rm, nodes: [...rm.nodes, node], crossLinks: links }) },
            added: true,
        };
    }

    drawRandomEvent({ lineId = null, characterName = null, manual = false, turn = null, rng = Math.random, persist = true, presentChars = null, focusLock = false } = {}) {
        if (!this.settings.enabled) return null;
        const fromLine = lineId && String(lineId).startsWith('char:') ? String(lineId).slice(5) : '';
        const target = characterName || fromLine || null;
        const focus = this.hot.castFocus || resolveCastFocus({ hot: this.hot, settings: this.settings, coreCastCount: this.coreCastCount });
        const turnNo = Number.isFinite(Number(turn)) ? Number(turn) : Math.max(0, adapter.getChat().length - 1);
        const policy = compileTastePolicy(this.cardTaste, this.settings.globalTaste);
        const effectiveFocusLock = !manual && (focusLock || isFocusSceneLocked(this.hot, this.settings, policy));
        const result = rollCharacterRandomEvent({
            hot: this.hot, cold: this.cold, settings: this.settings, focus, characterName: target,
            rng, tastePolicy: policy, turn: turnNo,
            presentChars: manual ? null : presentChars, focusLock: effectiveFocusLock,
        });
        if (!result) {
            this.setStatus('当前没有可用的随机事件种子', 'warn');
            return null;
        }
        this.cold = normalizeColdState(result.cold || this.cold);
        const queueCue = { ...result.cue, manual: manual === true, intensity: result.card?.intensity || '' };
        const queue = [...(this.hot.queue || []).filter((c) => c.eventId !== result.cue.eventId), queueCue].slice(-LIMITS.queue);
        let nextHot = { ...this.hot, queue };
        const shouldGraph = manual || ['mid', 'high'].includes(result.card.intensity)
            || ['main', 'cross'].includes(result.card.linkTarget || '');
        let graphAdded = false;
        if (shouldGraph) {
            const attached = this._attachRandomEventRoadmap(nextHot, result);
            nextHot = attached.hot;
            graphAdded = attached.added;
        }
        this.hot = this.fitHot(nextHot);
        this.setStatus(graphAdded
            ? `已安排随机事件并挂入路线：${cleanString(result.cue.cue, 30, '')}`
            : `已安排随机事件：${cleanString(result.cue.cue, 30, '')}`, 'ok');
        this.emit();
        if (persist) {
            this.persistHot();
            adapter.writeChatCold(this.cold);
            void adapter.persistChat();
        }
        return { ...result, graphAdded };
    }

    maybeAutoRandomEvent({ turn = null, rng = Math.random } = {}) {
        if (!this.settings.enabled) return null;
        const names = availableCastNames(this.hot);
        if (!names.length) return null;
        const recent = this.hot.antiRepeat?.recentEvents || [];
        const turnNo = Number.isFinite(Number(turn)) ? Number(turn) : Math.max(0, adapter.getChat().length - 1);
        const lastTurn = recent.reduce((m, e) => Math.max(m, Number(e.turn) || 0), 0);
        if (lastTurn && turnNo - lastTurn < 2) return null;
        const tone = ['twist', 'chaos'].includes(this.settings.storyTone);
        const flat = (this.hot.pace?.flatStreak || 0) >= 1;
        const recentChars = new Set(recent.slice(-3).map((e) => e.char).filter(Boolean));
        const absent = names.filter((n) => !recentChars.has(n));
        let chance = 0.04;
        if (flat) chance += 0.25;
        if (tone) chance += 0.2;
        if (absent.length) chance += 0.2;
        chance = Math.min(0.9, chance);
        if (Number(rng()) >= chance) return null;
        const pool = absent.length ? absent : names;
        const pick = pool[Math.floor(Math.min(0.999999, Math.max(0, Number(rng()) || 0)) * pool.length)] || pool[0];
        return this.drawRandomEvent({
            characterName: pick, manual: false, turn: turnNo, rng, persist: false,
            presentChars: this.presentCastNames(),
        });
    }

    /* ------------------------------------------------------------ */
    /* Combined daily director & replan                             */
    /* ------------------------------------------------------------ */

    async runCombined({ reason = '', force = false, forceRoadmap = false } = {}) {
        if (!this.settings.enabled) return false;
        const ctx = this.prepareContext();
        if (!ctx.ok) return false;
        // Pick up named characters who appeared in the latest generated reply
        // before asking the director for the next plan.
        try {
            const synced = this.syncKnownCharactersFromBaiBai(this.hot);
            if (synced.added.length) {
                this.hot = this.fitHot(this.syncRoadmapHot(synced.hot, { autoExtend: this.settings.autoExtendRoadmap }));
            }
        } catch { /* BaiBaiBook is optional */ }
        this.seedChoicesInMemory();
        if (this.settings.showChoicesBar) this.persistHot();
        const settings = this.settings;
        const chat = adapter.getChat();
        const hotBase = deepClone(this.hot);
        const coldBase = deepClone(this.cold);
        const hotForPrompt = { ...hotBase, roadmap: this.roadmapWithTexts(hotBase.roadmap) };
        const taste = this.getTasteContext();
        const profileContext = this.getProfileContext();
        const profileReviewDue = this.settings.autoLearnTaste !== false
            && ((coldBase.turnsSinceProfile || 0) >= 8 || (coldBase.feedbackQueue?.length || 0) >= DISTILL_THRESHOLD);
        const driftDetected = ['fail', 'crit'].includes(this.lastTurn?.rollOutcome) || ((!this.settings.pauseRoadmap && this.settings.narrativePace !== 'slow_cook') && (hotBase.pace?.flatStreak || 0) >= 2);
        const roadmapUpdateDue = forceRoadmap || this.roadmapUpdateDue({ profileReviewDue, driftDetected });
        const recent = buildRecentDialogue(chat, { floors: 3, maxChars: 360 });
        const inputs = selectCombinedInputs({ hot: hotForPrompt, cold: coldBase, settings, rng: Math.random, likes: taste.likes, tastePolicy: compileTastePolicy(this.cardTaste, this.settings.globalTaste) });
        const built = buildCombinedMessages({
            hot: hotForPrompt, cold: coldBase, settings, recentText: recent, inputs, rng: Math.random,
            taste, profileContext, profileReviewDue, roadmapUpdateDue,
            baiBaiContext: this.baiBaiContextText({ withHistory: false, maxChars: 3000 }),
        });
        const out = await this.runDailyRequest({
            kind: 'combined', chatId: ctx.chatId, floorId: ctx.floorId,
            request: {
                systemPrompt: built.systemPrompt, prompt: built.prompt, purpose: 'combined',
                minTokens: inputs.refillNeeded ? 1100 : 0,
            },
        });
        if (!out || out.stale || out.aborted) return false;
        if (out.error) {
            this.seedChoicesInMemory();
            this.persistHot();
            this.scheduleAutoTurn({ delay: 900 });
            return false;
        }
        const obj = parseCombinedResponse(out.result);
        if (!obj) {
            this.markBackgroundError({ name: 'BadResponse' }, '合体编剧');
            this.seedChoicesInMemory();
            this.persistHot();
            this.scheduleAutoTurn({ delay: 900 });
            return false;
        }
        const llmDrift = obj.driftDetected === true;
        if (!this.isContext(ctx.chatId, ctx.floorId)) return false;
        const applied = applyDirectorResponse({
            hot: hotBase, cold: coldBase, settings, response: obj, rng: Math.random,
            suggestedIntimate: inputs.intimateVariation,
            continueIntimate: this.lastTurn?.intimateContinuation === true,
            dislikes: taste.dislikes,
        });
        let nextHot = applied.hot;
        let nextCold = applied.cold;

        // Merge optional profile review + customFit/deckTilt from the same response.
        const review = isPlainObject(obj.profileReview) ? obj.profileReview : null;
        let committedReview = null;
        if (profileReviewDue && review) {
            const committed = commitProfileReview({
                cardProfile: this.cardProfile, behaviorDigest: nextCold.behaviorDigest, turnsSinceProfile: nextCold.turnsSinceProfile,
                dismissedGuesses: nextCold.dismissedGuesses, review, feedbackQueue: nextCold.feedbackQueue, cardTaste: this.cardTaste,
            });
            if (committed.ok) {
                committedReview = committed;
                this.cardProfile = normalizePlayProfile(committed.cardProfile);
                this.cardTaste = normalizeTaste(committed.taste);
                nextCold.cardTaste = deepClone(this.cardTaste);
                nextCold.feedbackQueue = normalizeFeedbackQueue(committed.feedbackQueue);
                // A completed review consumes the evidence window; failures never reach here.
                nextCold.behaviorDigest = committed.behaviorDigest;
                nextCold.turnsSinceProfile = committed.turnsSinceProfile;
                nextCold.turnsSinceLearn = committed.turnsSinceProfile;
                this.tasteNotice = { kind: 'ok', text: `画像复盘完成：采纳 ${committed.accepted.length} 项推测，候选 ${committed.candidates.length} 条` };
            }
        }
        const fitUpdates = [];
        if (profileReviewDue && review && isPlainObject(review.customFitUpdate)) fitUpdates.push(review.customFitUpdate);
        if (isPlainObject(obj.customFitUpdate)) fitUpdates.push(obj.customFitUpdate);
        if (committedReview?.accepted.length && !fitUpdates.length && !nextHot.arc.customFit.locked) {
            fitUpdates.push(buildLocalCustomFit({
                authorIntent: nextHot.arc.authorIntent, cardProfile: this.cardProfile, globalProfile: this.settings.globalProfile,
                cardTaste: this.cardTaste, globalTaste: this.settings.globalTaste,
            }));
        }
        for (const update of fitUpdates) {
            const merged = mergeCustomFit(nextHot.arc.customFit, update);
            if (merged.ok) nextHot.arc.customFit = merged.customFit;
        }
        const tiltSource = (profileReviewDue ? review?.deckTilt : null) || obj.deckTilt;
        if (isPlainObject(tiltSource)) nextCold.deckTilt = normalizeDeckTilt(tiltSource);
        if (Array.isArray(obj.roadmapForecast) && obj.roadmapForecast.length && this.hot.roadmap?.nodes?.length) {
            const oldRoadmap = nextHot.roadmap;
            const planned = applyRoadmapForecastPlan({
                roadmap: nextHot.roadmap, nodes: obj.roadmapForecast,
                crossLinks: Array.isArray(obj.roadmapCrossLinks) ? obj.roadmapCrossLinks : undefined,
                source: 'director',
            });
            if (planned.ok) {
                nextHot.roadmap = ensureCharacterRoutes(planned.roadmap, Object.keys(nextHot.cast || {}));
                this.suspendLostFateTargets(oldRoadmap, nextHot.roadmap);
            } else this.setStatus('合体编剧返回了空路线计划，保留原路线图', 'warn');
        }
        if (nextHot.roadmap?.nodes?.length && Object.keys(nextHot.cast || {}).length) {
            nextHot.roadmap = ensureCharacterRoutes(nextHot.roadmap, Object.keys(nextHot.cast));
        }
        nextHot = this.fitHot(this.syncRoadmapHot(nextHot, { autoExtend: this.settings.autoExtendRoadmap }));
        nextCold.cardTaste = deepClone(this.cardTaste);
        nextCold.cardProfile = deepClone(this.cardProfile);

        this.hot = nextHot;
        this.cold = normalizeColdState(nextCold);
        this.syncCardFallbackToCold();
        this.wishDirty = false;
        try {
            this.applyFateDice({ initial: false, persist: false });
        } catch (e) {
            logUnexpected('applyFateDice(combined)', e);
        }
        this.lastSnapshotFloor = ctx.floorId;
        adapter.writeSnapshotAt(ctx.floorId, this.hot);
        adapter.writeChatCold(this.cold);
        this.persistCardStore();
        void adapter.persistChat();
        this.clearBackgroundError();
        this.emit();
        this.cancelAutoTasteTimer();
        if (this.cold.feedbackQueue.length >= DISTILL_THRESHOLD) this.scheduleTasteAuto(1200);

        if (applied.flags.replanArc) {
            void this.runReplan({ reason: 'replanArc' }).catch((e) => logUnexpected('runReplan(replanArc)', e));
            return true;
        }
        if (llmDrift && this.settings.autoExtendRoadmap && !roadmapUpdateDue && this.hot.roadmap?.nodes?.length) {
            // The LLM reported a real drift after the current call; run one
            // explicit follow-up with the roadmap forecast request enabled.
            setTimeout(() => {
                if (!this.settings.enabled || !this.settings.autoExtendRoadmap) return;
                if (!this.hot.roadmap?.nodes?.length) return;
                if (this.dailyBusyKind || this.privateBusy || adapter.isGenerating()) return;
                void this.runCombined({ reason: 'drift-llm', forceRoadmap: true }).catch((e) => logUnexpected('runCombined(drift-llm)', e));
            }, 150);
        }
        this.scheduleAutoTurn({ delay: 900 });
        return true;
    }

    async runReplan({ changeDirection = false, reason = '' } = {}) {
        if (!this.settings.enabled) return false;
        let ctx = this.prepareContext();
        if (!ctx.ok) {
            this.setStatus('还没有可落盘的 AI 回复楼', 'warn');
            return false;
        }
        if (needsBootstrap(this.hot, this.cold)) {
            if (changeDirection) {
                this.preemptDailyForEdit();
                this.hot = this.fitHot({ ...this.hot, queue: [], pendingCheck: null });
                this.persistHot();
            }
            return this.runDeepRead({ reread: false });
        }
        if (changeDirection) {
            this.preemptDailyForEdit();
            this.hot = this.fitHot({ ...this.hot, queue: [], pendingCheck: null });
            this.persistHot();
            ctx = this.prepareContext();
            if (!ctx.ok) return false;
        }
        const settings = this.settings;
        this.seedChoicesInMemory();
        if (settings.showChoicesBar) this.persistHot();

        let entries = this.lastWorldEntries;
        if (!entries.length) {
            entries = await adapter.readWorldEntries();
            this.lastWorldEntries = entries;
        }
        if (!this.isContext(ctx.chatId, ctx.floorId)) return false;
        const hotBase = deepClone(this.hot);
        const coldBase = deepClone(this.cold);
        const recent = buildRecentDialogue(adapter.getChat(), {
            floors: settings.memorySources.recentFloorsForReplan,
            maxChars: 320,
        });
        const extPrompts = settings.memorySources.useExtPrompts ? adapter.getExtensionPrompts() : [];
        const summaryEntries = selectSummaryEntries(entries, settings.memorySources.summaryLoreKeys);
        const external = summarizeExternalMemory({
            extPrompts, summaryEntries, includeExt: settings.memorySources.useExtPrompts,
        });
        const taste = this.getTasteContext();
        const profileContext = this.getProfileContext();
        const instruction = changeDirection
            ? `玩家点了“换个走向”${reason ? `，原因：${cleanString(reason, 160)}` : ''}：清空原 queue，重排后续走向；已发生事实与锁定节点必须保留。`
            : '玩家要求结合历史与记忆重算大纲，只重排后续走向。';
        const hotForPrompt = { ...hotBase, roadmap: this.roadmapWithTexts(hotBase.roadmap) };
        const built = buildReplanMessages({
            hot: hotForPrompt, cold: coldBase, settings, recentText: recent,
            externalMemory: external.text, userInstruction: instruction,
            focus: hotBase.castFocus, rng: Math.random, taste, profileContext,
            roadmapUpdateDue: this.settings.autoExtendRoadmap && !!hotBase.roadmap?.nodes?.length,
            baiBaiContext: this.baiBaiContextText({ withHistory: false, maxChars: 3000 }),
        });
        const out = await this.runDailyRequest({
            kind: 'replan', chatId: ctx.chatId, floorId: ctx.floorId,
            request: { systemPrompt: built.systemPrompt, prompt: built.prompt, purpose: 'replan', minTokens: 1800 },
        });
        if (!out || out.stale || out.aborted) return false;
        if (out.error) {
            this.seedChoicesInMemory();
            this.persistHot();
            return false;
        }
        const parsed = repairJson(out.result);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            this.markBackgroundError({ name: 'BadResponse' }, '重算大纲');
            this.seedChoicesInMemory();
            this.persistHot();
            return false;
        }
        if (!this.isContext(ctx.chatId, ctx.floorId)) return false;
        const applied = applyReplanResponse({
            hot: hotBase, cold: coldBase, settings, response: parsed, rng: Math.random, dislikes: taste.dislikes,
        });
        this.hot = applied.hot;
        this.cold = applied.cold;
        if (Array.isArray(parsed.roadmapForecast) && parsed.roadmapForecast.length && this.hot.roadmap?.nodes?.length) {
            const oldRoadmap = this.hot.roadmap;
            const planned = applyRoadmapForecastPlan({
                roadmap: this.hot.roadmap, nodes: parsed.roadmapForecast,
                crossLinks: Array.isArray(parsed.roadmapCrossLinks) ? parsed.roadmapCrossLinks : undefined,
                source: 'replan',
            });
            if (planned.ok) {
                this.hot.roadmap = ensureCharacterRoutes(planned.roadmap, Object.keys(this.hot.cast || {}));
                this.suspendLostFateTargets(oldRoadmap, this.hot.roadmap);
            }
        }
        this.hot = this.fitHot(this.syncRoadmapHot(this.hot, { autoExtend: this.settings.autoExtendRoadmap }));
        this.syncCardFallbackToCold();
        try {
            this.applyFateDice({ initial: false, persist: false });
        } catch (e) {
            logUnexpected('applyFateDice(replan)', e);
        }
        adapter.writeSnapshotAt(ctx.floorId, this.hot);
        adapter.writeChatCold(this.cold);
        this.persistCardStore();
        void adapter.persistChat();
        this.lastSnapshotFloor = ctx.floorId;
        this.clearBackgroundError();
        this.emit();
        this.scheduleAutoTurn({ delay: 900 });
        return true;
    }

    async rerollL1(id, { align = false } = {}) {
        const node = this.hot.arc.l1.find((n) => n.id === id);
        if (!node) return false;
        if (node.locked) {
            this.setStatus('该节点已锁定，请先解锁再单换', 'warn');
            return false;
        }
        if (this.dailyBusyKind === 'deep' || this.dailyBusyKind === 'replan') {
            this.setStatus('后台正在精读/重算，稍后再单换节点', 'warn');
            return false;
        }
        const ctx = this.prepareContext();
        if (!ctx.ok) return false;
        this.preemptDailyForEdit();
        const settings = this.settings;
        const hotBase = deepClone(this.hot);
        const coldBase = deepClone(this.cold);
        const built = buildL1RerollMessages({
            hot: hotBase, cold: coldBase, settings, targetId: id, align,
            recentText: buildRecentDialogue(adapter.getChat(), { floors: 4, maxChars: 300 }),
            focus: hotBase.castFocus, taste: this.getTasteContext(),
        });
        if (!built) return false;
        const out = await this.runDailyRequest({
            kind: 'reroll', chatId: ctx.chatId, floorId: ctx.floorId,
            request: { ...built, purpose: 'reroll', minTokens: 500 },
        });
        if (!out || out.stale || out.aborted || out.error) return false;
        if (!this.isContext(ctx.chatId, ctx.floorId)) return false;
        const res = applyL1RerollResult({ hot: hotBase, targetId: id, text: out.result });
        if (!res.ok) {
            this.markBackgroundError({ name: 'BadResponse' }, '单换节点');
            return false;
        }
        this.hot = res.hot;
        adapter.writeSnapshotAt(ctx.floorId, this.hot);
        adapter.writeChatCold(this.cold);
        void adapter.persistChat();
        this.clearBackgroundError();
        this.emit();
        return true;
    }

    /* ------------------------------------------------------------ */
    /* Auto-play                                                    */
    /* ------------------------------------------------------------ */

    cancelAutoTimer() {
        if (this.autoTimer) {
            clearTimeout(this.autoTimer);
            this.autoTimer = null;
        }
    }

    cancelWishTimer() {
        if (this.wishTimer) {
            clearTimeout(this.wishTimer);
            this.wishTimer = null;
        }
    }

    cancelBootstrapTimer() {
        if (this.bootstrapTimer) {
            clearTimeout(this.bootstrapTimer);
            this.bootstrapTimer = null;
        }
    }

    scheduleAutoTurn({ delay = 1100 } = {}) {
        this.cancelAutoTimer();
        if (!this.settings.autoPlay || !this.settings.enabled) return;
        const scheduledChat = this.chatId;
        this.autoTimer = setTimeout(async () => {
            this.autoTimer = null;
            try {
                if (this.chatId !== scheduledChat) return;
                if (adapter.isGenerating()) return;
                // Let low-frequency taste/profile learning finish instead of
                // aborting it by starting the next auto-play generation.
                if (this.tasteBusy) {
                    this.scheduleAutoTurn({ delay: 1800 });
                    return;
                }
                if (this.dailyBusyKind) {
                    await this.waitForDailyIdle(this.dailyBusyKind === 'deep' ? 8000 : 3500);
                }
                if (this.chatId !== scheduledChat) return;
                if (this.dailyBusyKind === 'deep') return;
                if (adapter.getChat().length === 0) return;
                const check = canAutoContinue({
                    settings: this.settings, lastTurn: this.lastTurn, autoTurns: this.autoTurns,
                    isGenerating: adapter.isGenerating(), hasDraft: adapter.hasInputDraft(),
                    nextCueStop: this.hot.queue[0]?.stop === true,
                });
                if (!check.ok) return;
                if (this.dailyBusyKind === 'combined' || this.dailyBusyKind === 'replan') {
                    try { this.dailyRunner.abort(); } catch { /* noop */ }
                }
                this.autoTurns++;
                const started = adapter.triggerNextRound();
                if (!started) {
                    this.autoTurns = Math.max(0, this.autoTurns - 1);
                    return;
                }
                this.emit();
            } catch (e) {
                logUnexpected('auto-play', e);
            }
        }, delay);
    }

    /* ---- v8 subway roadmap ------------------------------------ */

    roadmapWithTexts(roadmap) {
        const rm = normalizeRoadmap(roadmap || {});
        const texts = this.cold?.roadmapTexts || {};
        return {
            ...rm,
            nodes: rm.nodes.map((n) => ({
                ...n,
                spoiler: n.spoiler || texts[n.id]?.spoiler || '',
                triggerHint: n.triggerHint || texts[n.id]?.triggerHint || '',
            })),
        };
    }

    roadmapWithTexts(roadmap) {
        const rm = normalizeRoadmap(roadmap || {});
        const texts = this.cold?.roadmapTexts || {};
        return {
            ...rm,
            nodes: rm.nodes.map((n) => ({
                ...n,
                title: n.title || texts[n.id]?.title || '',
                spoiler: n.spoiler || texts[n.id]?.spoiler || '',
                triggerHint: n.triggerHint || texts[n.id]?.triggerHint || '',
                doneWhen: n.doneWhen || texts[n.id]?.doneWhen || '',
            })),
        };
    }

    stashRoadmapTexts(roadmap) {
        if (!this.cold.roadmapTexts || typeof this.cold.roadmapTexts !== 'object') this.cold.roadmapTexts = {};
        const nodes = Array.isArray(roadmap?.nodes) ? roadmap.nodes : [];
        for (const n of nodes) {
            if (!n?.id) continue;
            const title = String(n.title ?? '').trim();
            const spoiler = String(n.spoiler ?? '').trim();
            const triggerHint = String(n.triggerHint ?? '').trim();
            const doneWhen = String(n.doneWhen ?? '').trim();
            if (!title && !spoiler && !triggerHint && !doneWhen) continue;
            const prev = this.cold.roadmapTexts[n.id] || {};
            this.cold.roadmapTexts[n.id] = {
                ...prev,
                ...(title ? { title } : {}),
                ...(spoiler ? { spoiler } : prev.spoiler ? { spoiler: prev.spoiler } : {}),
                ...(triggerHint ? { triggerHint } : prev.triggerHint ? { triggerHint: prev.triggerHint } : {}),
                ...(doneWhen ? { doneWhen } : prev.doneWhen ? { doneWhen: prev.doneWhen } : {}),
            };
        }
        // Keep existing entries even when a node is temporarily compacted.
        const keys = Object.keys(this.cold.roadmapTexts);
        if (keys.length > LIMITS.roadmapTexts) {
            for (const key of keys.slice(0, keys.length - LIMITS.roadmapTexts)) delete this.cold.roadmapTexts[key];
        }
    }

    fitHot(rawHot) {
        const normalized = normalizeHotState(rawHot);
        this.stashRoadmapTexts(normalized.roadmap);
        const nodes = normalized.roadmap.nodes.map((n) => ({ ...n, spoiler: '', triggerHint: '', doneWhen: '' }));
        return fitSnapshot({ ...normalized, roadmap: { ...normalized.roadmap, nodes } });
    }

    archiveHotPastOverflow(hot) {
        this.stashRoadmapTexts(hot.roadmap);
        const archived = archiveRoadmapPast(hot.roadmap || {});
        if (archived.archived.length) {
            this.cold.pastArchive = [...(this.cold.pastArchive || []), ...archived.archived].slice(-LIMITS.pastArchive);
            hot.roadmap = normalizeRoadmap(archived.roadmap);
        }
        return hot;
    }

    fateOptions(rng = Math.random) {
        const policy = compileTastePolicy(this.cardTaste, this.settings.globalTaste);
        const trueSolo = this.settings.castFocusMode === 'solo' || !this.hot.cast || Object.keys(this.hot.cast).length <= 1;
        return {
            rng, storyTone: this.settings.storyTone,
            trueSolo, pureLove: !!policy.pureLoveMode,
            policy, cast: this.hot.cast || {}, presentChars: this.presentCastNames(),
        };
    }

    applyFateDice({ initial = false, rng = Math.random, persist = false } = {}) {
        if (!this.hot?.roadmap?.nodes?.length) return false;
        const result = advanceFateDice(this.hot.roadmap, { ...this.fateOptions(rng), initial });
        if (!result.changed) return false;
        this.applyFateExpose(result.rolled);
        this.hot = this.fitHot({ ...this.hot, roadmap: result.roadmap });
        if (persist) this.persistHot();
        return true;
    }

    rerollFateDie(nodeId, { rng = Math.random } = {}) {
        const node = this.hot.roadmap?.nodes?.find((n) => n.id === nodeId);
        if (!node?.fateRoll) {
            this.setStatus('这个站点当前没有可重骰的命运骰', 'warn');
            return false;
        }
        const result = rerollFateForNode(this.hot.roadmap, nodeId, this.fateOptions(rng));
        if (!result.ok) {
            this.setStatus('命运骰重骰失败，原结果已保留', 'warn');
            return false;
        }
        const lineId = (node.lineIds || []).find((l) => String(l).startsWith('char:')) || '';
        this.applyFateExpose([{ lineId, roll: result.roll }]);
        this.hot = this.fitHot({ ...this.hot, roadmap: result.roadmap });
        this.persistHot();
        this.emit();
        this.setStatus(`已重骰命运骰：跨度${result.roll.span} · 方向已更新，下游已标记待重推`, 'ok');
        return true;
    }

    rerollVibeDie(nodeId, { rng = Math.random } = {}) {
        const node = this.hot.roadmap?.nodes?.find((n) => n.id === nodeId);
        if (!node?.fateRoll) {
            this.setStatus('这个站点当前没有可重骰的走向骰', 'warn');
            return false;
        }
        const result = rerollVibeForNode(this.hot.roadmap, nodeId, this.fateOptions(rng));
        if (!result.ok) {
            this.setStatus('走向骰重骰失败，原结果已保留', 'warn');
            return false;
        }
        this.hot = this.fitHot({ ...this.hot, roadmap: result.roadmap });
        this.persistHot();
        this.emit();
        this.setStatus('已重骰走向骰，下游已标记待重推', 'ok');
        return true;
    }

    roadmapUpdateDue({ profileReviewDue = false, driftDetected = false } = {}) {
        if (!this.settings.autoExtendRoadmap) return false;
        const rm = this.hot.roadmap;
        if (!rm?.nodes?.length) return false;
        if (profileReviewDue || driftDetected) return true;
        const forecast = rm.nodes.filter((n) => n.status === 'forecast');
        if (forecast.length < 2) return true;
        // Only a failed/critical roll, a long flat streak, or an explicit LLM
        // drift signal may force a future rewrite; ordinary success does not.
        const flatOn = !this.settings.pauseRoadmap && this.settings.narrativePace !== 'slow_cook';
        return (flatOn && (this.hot.pace?.flatStreak || 0) >= 2) || ['fail', 'crit'].includes(this.lastTurn?.rollOutcome);
    }

    syncRoadmapHot(hot, { autoExtend = true } = {}) {
        const arc = { l1: hot.arc?.l1 || [], l2: hot.arc?.l2 || [], act: hot.arc?.act || 1 };
        const archived = archiveRoadmapPast(this.roadmapWithTexts(hot.roadmap || {}));
        if (archived.archived?.length && Array.isArray(this.cold?.pastArchive)) {
            this.cold.pastArchive = [...this.cold.pastArchive, ...archived.archived].slice(-40);
        }
        // Roadmap is extraction-produced. Never synthesize a route from old
        // internal timelines: an unextracted chat must legitimately have none.
        const nextRoadmap = normalizeRoadmap(archived.roadmap);
        const ensured = nextRoadmap.nodes.length && Object.keys(hot.cast || {}).length
            ? ensureCharacterRoutes(nextRoadmap, Object.keys(hot.cast))
            : nextRoadmap;
        return { ...hot, roadmap: ensured };
    }

    refreshRoadmap({ autoExtend = true, persist = true } = {}) {
        const next = this.syncRoadmapHot(this.hot, { autoExtend });
        this.hot = this.fitHot(next);
        if (persist) this.persistHot();
        return this.hot.roadmap;
    }

    editRoadmapNode(id, patch) {
        const node = this.hot.roadmap?.nodes?.find((n) => n.id === id);
        if (!node) return false;
        if (node.status === 'past' || node.locked) {
            this.setStatus(node.status === 'past' ? '已发生站点不可改动' : '该站点已锁定', 'warn');
            return false;
        }
        const title = typeof patch === 'string' ? patch : patch?.title;
        const spoiler = isPlainObject(patch) ? patch.spoiler : undefined;
        const undo = makeRoadmapUndo(this.roadmapWithTexts(this.hot.roadmap));
        if (spoiler !== undefined) {
            const prev = this.cold.roadmapTexts?.[id] || {};
            if (!this.cold.roadmapTexts) this.cold.roadmapTexts = {};
            this.cold.roadmapTexts[id] = { ...prev, spoiler: cleanString(spoiler, 80, '') };
        }
        const nodes = this.hot.roadmap.nodes.map((n) => (n.id === id ? {
            ...n,
            title: title !== undefined ? cleanString(title, 30, n.title) : n.title,
            spoiler: '',
        } : n));
        this.cold.lastRoadmapUndo = undo;
        this.hot = this.fitHot({ ...this.hot, roadmap: normalizeRoadmap({ ...this.hot.roadmap, nodes }) });
        this.persistHot();
        return true;
    }

    async requestRoadmapRerollPlan({ mode = 'node', targetId = null } = {}) {
        const ctx = this.prepareContext();
        if (!ctx.ok) return null;
        this.preemptDailyForEdit();
        const built = buildRoadmapRerollMessages({
            roadmap: this.roadmapWithTexts(this.hot.roadmap), mode, targetId, rejectedDrafts: this.cold.rejectedDrafts || [],
            recentText: buildRecentDialogue(adapter.getChat(), { floors: 5, maxChars: 2400 }),
            settings: this.settings, taste: this.getTasteContext(),
            baiBaiContext: this.baiBaiContextText({ withHistory: false, maxChars: 2500 }),
        });
        const out = await this.runDailyRequest({
            kind: 'roadmap', chatId: ctx.chatId, floorId: ctx.floorId,
            request: { systemPrompt: built.systemPrompt, prompt: built.prompt, purpose: 'roadmap', minTokens: 700 },
        });
        if (!out || out.stale || out.aborted || out.error) return null;
        if (!this.isContext(ctx.chatId, ctx.floorId)) return null;
        const plan = parseRoadmapRerollResponse(out.result, mode);
        if (!plan) {
            this.markBackgroundError({ name: 'BadResponse' }, '路线重骰');
            return null;
        }
        return plan;
    }

    async rerollRoadmapStation(id) {
        const node = this.hot.roadmap?.nodes?.find((n) => n.id === id);
        if (!node) return false;
        if (node.status !== 'forecast' || node.locked) {
            this.setStatus(node.locked ? '该站点已锁定' : '已发生/进行中的站点不能单站重骰', 'warn');
            return false;
        }
        if (!this.settings.api?.baseUrl || !this.settings.api?.model) {
            this.setStatus('未配置独立 API，无法进行路线重骰', 'warn');
            return false;
        }
        const plan = await this.requestRoadmapRerollPlan({ mode: 'node', targetId: id });
        if (!plan) { this.setStatus('路线重骰请求失败，原路线已保留', 'warn'); return false; }
        const rejectedTitles = new Set((this.cold.rejectedDrafts || []).map((d) => cleanString(d.title, 60, '')));
        if (rejectedTitles.has(plan.title)) { this.setStatus('模型复用了被拒绝的旧标题，原路线已保留', 'warn'); return false; }
        const seed = { key: plan.branchSeed || plan.title, title: plan.title, hint: plan.spoiler, lineIds: plan.lineIds, fromNodeIds: plan.fromNodeIds };
        if (seed.key && seed.key === node.branchSeed) { this.setStatus('模型用了相同 branchSeed，原路线已保留', 'warn'); return false; }
        const undo = makeRoadmapUndo(this.roadmapWithTexts(this.hot.roadmap));
        const res = rerollRoadmapNodePure({ roadmap: this.hot.roadmap, nodeId: id, seed, crossLinks: plan.crossLinks, now: Date.now() });
        if (!res.ok) { this.setStatus('这个站点暂时不能重骰（可能已锁定或没有新种子）', 'warn'); return false; }
        this.cold.lastRoadmapUndo = undo;
        this.cold.rejectedDrafts = [...(this.cold.rejectedDrafts || []), res.rejected].slice(-5);
        this.hot = this.fitHot({ ...this.hot, roadmap: res.roadmap });
        this.persistHot();
        this.setStatus(`已用独立 API 重骰站点，换路种子：${plan.branchSeed || '新的变数'}`, 'ok');
        return true;
    }

    async rerollRoadmapFuture() {
        const nodes = this.hot.roadmap?.nodes || [];
        const forecast = nodes.filter((n) => n.status === 'forecast' && !n.locked);
        if (!forecast.length) { this.setStatus('当前没有可重骰的未来站点', 'warn'); return false; }
        if (!this.settings.api?.baseUrl || !this.settings.api?.model) {
            this.setStatus('未配置独立 API，无法进行路线重骰', 'warn');
            return false;
        }
        const plan = await this.requestRoadmapRerollPlan({ mode: 'future' });
        if (!plan) { this.setStatus('未来段重骰请求失败，原路线已保留', 'warn'); return false; }
        const rejectedTitles = new Set((this.cold.rejectedDrafts || []).map((d) => cleanString(d.title, 60, '')));
        const seeds = (plan.seeds || []).filter((s) => !rejectedTitles.has(s.title)).slice(0, 8);
        if (!seeds.length) { this.setStatus('模型没有给出可用的新未来，原路线已保留', 'warn'); return false; }
        const undo = makeRoadmapUndo(this.roadmapWithTexts(this.hot.roadmap));
        const res = rerollRoadmapFuturePure({ roadmap: this.hot.roadmap, seeds, crossLinks: plan.crossLinks, now: Date.now() });
        if (!res.ok) { this.setStatus('未来段重骰失败，原路线已保留', 'warn'); return false; }
        this.cold.lastRoadmapUndo = undo;
        this.cold.rejectedDrafts = [...(this.cold.rejectedDrafts || []), ...res.rejected].slice(-5);
        this.hot = this.fitHot({ ...this.hot, roadmap: res.roadmap });
        this.persistHot();
        this.setStatus('已用独立 API 整体重骰未来路线，已发生与锁定站点保持不变', 'ok');
        return true;
    }

    async rerollRoadmapDownstream() {
        const stale = (this.hot.roadmap?.nodes || []).filter((n) => n.status === 'forecast' && !n.locked && n.stale);
        if (!stale.length) { this.setStatus('当前没有待联动的下游节点', 'warn'); return false; }
        if (!this.settings.api?.baseUrl || !this.settings.api?.model) {
            this.setStatus('未配置独立 API，无法进行联动重骰', 'warn');
            return false;
        }
        const plan = await this.requestRoadmapRerollPlan({ mode: 'downstream' });
        if (!plan) { this.setStatus('联动重骰请求失败，原路线已保留', 'warn'); return false; }
        const rejectedTitles = new Set((this.cold.rejectedDrafts || []).map((d) => cleanString(d.title, 60, '')));
        const seeds = (plan.seeds || []).filter((s) => !rejectedTitles.has(s.title)).slice(0, 8);
        if (!seeds.length) { this.setStatus('模型没有给出可用的下游未来，原路线已保留', 'warn'); return false; }
        const undo = makeRoadmapUndo(this.roadmapWithTexts(this.hot.roadmap));
        const res = rerollRoadmapFuturePure({ roadmap: this.hot.roadmap, seeds, crossLinks: plan.crossLinks, now: Date.now(), onlyStale: true });
        if (!res.ok) { this.setStatus('联动重骰失败，原路线已保留', 'warn'); return false; }
        this.cold.lastRoadmapUndo = undo;
        this.cold.rejectedDrafts = [...(this.cold.rejectedDrafts || []), ...res.rejected].slice(-5);
        this.hot = this.fitHot({ ...this.hot, roadmap: res.roadmap });
        this.persistHot();
        this.setStatus('已联动重骰受影响的跨线下游节点', 'ok');
        return true;
    }

    undoRoadmapChange() {
        const res = undoRoadmapPure({ roadmap: this.hot.roadmap, undo: this.cold.lastRoadmapUndo });
        if (!res.ok) { this.setStatus('没有可回滚的路线图改动', 'warn'); return false; }
        this.hot = this.fitHot({ ...this.hot, roadmap: res.roadmap });
        this.cold.lastRoadmapUndo = null;
        this.persistHot();
        this.setStatus('已回滚上一版路线图', 'ok');
        return true;
    }

    toggleRoadmapNodeLock(id) {
        const node = this.hot.roadmap?.nodes?.find((n) => n.id === id);
        if (!node) return false;
        if (node.status === 'past') { this.setStatus('已发生站点永远是只读事实', 'warn'); return false; }
        const undo = makeRoadmapUndo(this.roadmapWithTexts(this.hot.roadmap));
        const nodes = this.hot.roadmap.nodes.map((n) => (n.id === id ? { ...n, locked: !n.locked } : n));
        this.cold.lastRoadmapUndo = undo;
        this.hot = this.fitHot({ ...this.hot, roadmap: normalizeRoadmap({ ...this.hot.roadmap, nodes }) });
        this.persistHot();
        return true;
    }

    /* UI-facing actions                                            */
    /* ------------------------------------------------------------ */

    pickChoice(id) {
        const choice = this.hot.choices.find((c) => c.id === id);
        if (!choice) return false;
        const current = adapter.getInputText();
        const next = applyChoiceToDraftSafe(current, this.lastChoiceBase, choice.text);
        if (!adapter.setInputText(next)) return false;
        this.pendingChoiceId = choice.id;
        this.lastChoiceBase = choice.text;
        this.emit();
        return true;
    }

    toggleSkipRoll() {
        this.skipNextRoll = !this.skipNextRoll;
        this.emit();
        return this.skipNextRoll;
    }

    cancelPendingCheck() {
        if (!this.hot.pendingCheck) return;
        this.preemptDailyForEdit();
        this.hot = this.fitHot({ ...this.hot, pendingCheck: null });
        this.persistHot();
    }

    setWish(text) {
        const wish = cleanString(text, 120, '');
        if (wish === this.hot.wish) return;
        this.preemptDailyForEdit();
        this.hot = this.fitHot({ ...this.hot, wish });
        this.wishDirty = wish.length > 0;
        this.persistHot();
        this.cancelWishTimer();
        if (!wish) return;
        this.wishTimer = setTimeout(async () => {
            this.wishTimer = null;
            if (!this.settings.enabled || !this.wishDirty) return;
            if (adapter.isGenerating() || this.dailyBusyKind) return; // handled at next reply
            try {
                await this.runCombined({ reason: 'wish', force: true });
            } catch (e) {
                logUnexpected('wish combined', e);
            }
        }, 1100);
    }

    patchSettings(patch = {}) {
        const before = this.settings;
        const next = normalizeSettings(mergeDeep(this.settings, patch));
        this.settings = next;
        adapter.writeGlobalSettings(next);
        void adapter.persistSettings();

        let hotChanged = false;
        if (next.castFocusMode !== before.castFocusMode) {
            this.hot = { ...this.hot, castFocus: resolveCastFocus({ hot: this.hot, settings: next, coreCastCount: this.coreCastCount }) };
            hotChanged = true;
        }
        if (next.intimacyMode !== before.intimacyMode) {
            if (next.intimacyMode === 'direct') {
                this.hot = {
                    ...this.hot,
                    pace: { ...this.hot.pace, intimateRest: 0 },
                    queue: this.hot.queue.filter((c) => c.type !== 'brake'),
                };
                hotChanged = true;
            }
        }
        if (next.showChoicesBar !== before.showChoicesBar) {
            if (!next.showChoicesBar) {
                this.hot = { ...this.hot, choices: [] };
                hotChanged = true;
            } else {
                hotChanged = this.seedChoicesInMemory() || hotChanged;
            }
        }
        if (next.diceMode !== before.diceMode) {
            if (next.diceMode === 'off') {
                this.hot = {
                    ...this.hot,
                    pendingCheck: null,
                    choices: this.hot.choices.map((c) => ({ ...c, check: null })),
                };
                hotChanged = true;
            }
        }
        if (!next.enabled) {
            adapter.clearActorPrompt();
            this.cancelAutoTimer();
            this.cancelWishTimer();
        }
        if (next.autoPlay && !before.autoPlay) {
            this.autoTurns = 0;
            this.scheduleAutoTurn({ delay: 900 });
        } else if (!next.autoPlay && before.autoPlay) {
            this.cancelAutoTimer();
        }
        if (next.autoUpdateExtension && !before.autoUpdateExtension) this.scheduleUpdateCheck();
        if (!next.autoUpdateExtension && this.updateCheckTimer) {
            clearTimeout(this.updateCheckTimer);
            this.updateCheckTimer = null;
        }
        if (hotChanged) {
            this.preemptDailyForEdit();
            this.hot = this.fitHot(this.hot);
            this.persistHot();
        } else {
            this.emit();
        }
    }

    clearCurrentCardData() {
        this.cardTaste = normalizeTaste({});
        this.cardProfile = normalizePlayProfile({});
        this.cold.behaviorDigest = [];
        this.cold.turnsSinceProfile = 0;
        this.cold.turnsSinceLearn = 0;
        this.cold.dismissedGuesses = [];
        this.cold.feedbackQueue = [];
        this.syncCardFallbackToCold();
        adapter.writeChatCold(this.cold);
        this.persistCardStore();
        void adapter.persistChat();
        this.tasteNotice = { kind: 'ok', text: '已清空当前卡的学习数据与反馈队列。' };
        this.emit();
        return true;
    }

    resetSettings() {
        const keep = { globalTaste: this.settings.globalTaste, globalProfile: this.settings.globalProfile };
        this.settings = normalizeSettings(keep);
        adapter.writeGlobalSettings(this.settings);
        void adapter.persistSettings();
        this.cancelAutoTimer();
        this.emit();
        return true;
    }

    fastForward() {
        if (!this.settings.enabled) return false;
        if (adapter.isGenerating()) {
            this.setStatus('生成进行中，等本轮结束再快进', 'warn');
            return false;
        }
        this.preemptDailyForEdit();
        const actor = pickActor(this.hot);
        const tpl = drawTemplate('compress', { rng: Math.random, vars: { ...(actor ? { actor: actor.name } : {}) } });
        if (!tpl) return false;
        this.hot = this.fitHot({
            ...this.hot,
            queue: [{ type: 'compress', cue: tpl.text, stop: false }],
            pace: { ...this.hot.pace, flatStreak: 0 },
        });
        this.persistHot();
        this.setStatus('已排入压缩快进拍（保留暗线）');
        return true;
    }

    async changeDirection(reason = '') {
        const why = cleanString(reason, 160, '');
        const chatId = this.chatId;
        const beforeL0 = this.hot.arc.l0;
        const ok = await this.runReplan({ changeDirection: true, reason: why });
        if (!why || this.chatId !== chatId) return ok;
        const entry = makeDirectFeedback({ kind: 'change_direction', before: beforeL0, after: this.hot.arc.l0, note: why });
        if (entry) {
            const res = appendFeedback(this.cold.feedbackQueue, entry);
            if (res.entry) {
                this.cold.feedbackQueue = res.queue;
                adapter.writeChatCold(this.cold);
                void adapter.persistChat();
                this.scheduleTasteAuto();
                this.emit();
            }
        }
        return ok;
    }

    replanOutline() {
        return this.runReplan({ changeDirection: false, reason: '重算大纲' });
    }

    /**
     * Local small-plot generator (no API): worldbook -> random named characters
     * -> likely small event -> attach under current node + link back to mainline.
     */
    applyLocalSmallPlots({ entries = [], count = 3, rng = Math.random, quiet = false, persist = true } = {}) {
        if (!Array.isArray(entries) || !entries.length) return { ok: false, reason: 'no-worldbook' };
        const settings = this.settings;
        let cast = isPlainObject(this.hot.cast) ? this.hot.cast : {};
        if (settings.castFocusMode !== 'solo') cast = mergeCastSeeds(cast, inferCoreCastSeedsFromWorld(entries));
        const names = Object.keys(cast);
        if (!names.length) return { ok: false, reason: 'no-cast' };
        let rm = normalizeRoadmap(this.hot.roadmap || {});
        if (!rm.nodes.length) {
            const lines = [{ id: 'main', type: 'main', label: '主线', color: '#e2a856' }];
            for (const name of names) {
                if (lines.length >= ROADMAP_LIMITS.lines) break;
                lines.push({ id: `char:${name}`, type: 'char', label: name, color: ROADMAP_PALETTE[lines.length % ROADMAP_PALETTE.length] });
            }
            const title = cleanString(this.cold.storyBible?.authorIntent?.premise || this.cold.storyBible?.summary || '当前剧情', 30, '当前剧情');
            const spoiler = cleanString(this.cold.storyBible?.summary || this.cold.storyBible?.authorIntent?.premise || '从当前聊天记录继续。', 80, '从当前聊天记录继续。');
            rm = normalizeRoadmap({
                ...rm, lines,
                nodes: [{
                    id: 'root_local', order: 1, title, spoiler, status: 'current', lineIds: ['main'],
                    origin: 'local_plot', fromNodeIds: [], locked: false, stale: false, branchSeed: '', triggerHint: '', doneWhen: '',
                }],
                crossLinks: rm.crossLinks || [],
            });
        } else {
            rm = ensureCharacterRoutes(rm, names);
        }
        const current = rm.nodes.find((n) => n.status === 'current')
            || rm.nodes.filter((n) => n.status === 'past').sort((a, b) => b.order - a.order)[0]
            || rm.nodes[0];
        if (!current) return { ok: false, reason: 'no-current' };
        const plots = buildLocalSmallPlotSeeds({
            entries, castNames: names, storyBible: this.cold.storyBible, count, rng,
        });
        if (!plots.length) return { ok: false, reason: 'no-plot' };
        const lines = [...rm.lines];
        for (const p of plots) {
            if (lines.some((l) => l.id === p.lineId)) continue;
            if (lines.length >= ROADMAP_LIMITS.lines) continue;
            lines.push({ id: p.lineId, type: 'char', label: p.name, color: ROADMAP_PALETTE[lines.length % ROADMAP_PALETTE.length] });
        }
        const validPlots = plots.filter((p) => lines.some((l) => l.id === p.lineId));
        if (!validPlots.length) return { ok: false, reason: 'no-line' };
        const nextMain = rm.nodes.find((n) => n.order > current.order && (n.lineIds || []).includes('main') && n.status !== 'past') || null;
        const bridgeNeeded = !nextMain;
        const shift = validPlots.length + (bridgeNeeded ? 1 : 0);
        const shifted = rm.nodes.map((n) => (n.order > current.order ? { ...n, order: n.order + shift } : n));
        const stamp = Date.now().toString(36);
        const baseOrder = current.order + 1;
        const newNodes = validPlots.map((p, i) => ({
            id: `lp_${stamp}_${i}`.slice(0, 16),
            order: baseOrder + i,
            title: p.title, spoiler: p.spoiler, status: 'forecast', lineIds: [p.lineId],
            origin: 'local_plot', fromNodeIds: [current.id], locked: false, stale: false,
            branchSeed: p.branchSeed, triggerHint: p.triggerHint, doneWhen: p.doneWhen,
        }));
        let bridgeId = null;
        if (bridgeNeeded) {
            bridgeId = `lm_${stamp}`.slice(0, 16);
            const bridgeSpoiler = cleanString(this.cold.storyBible?.endgame || this.cold.storyBible?.summary || '把这次小剧情的结果带回主线，继续当前目标。', 80, '把这次小剧情的结果带回主线。');
            newNodes.push({
                id: bridgeId, order: baseOrder + validPlots.length,
                title: cleanString(`${current.title}·主线推进`, 30, '主线推进'),
                spoiler: bridgeSpoiler, status: 'forecast', lineIds: ['main'],
                origin: 'local_plot', fromNodeIds: [current.id], locked: false, stale: false,
                branchSeed: 'main_followup', triggerHint: '', doneWhen: '',
            });
        }
        const targetId = nextMain?.id || bridgeId;
        const links = targetId ? newNodes.filter((n) => n.id !== targetId).map((n, i) => ({
            id: `lpl_${stamp}_${i}`.slice(0, 31), fromId: n.id, toId: targetId, kind: 'ripple', label: '回到主线',
        })) : [];
        const nextRm = normalizeRoadmap({
            ...rm, lines, nodes: [...shifted, ...newNodes],
            crossLinks: [...(rm.crossLinks || []), ...links],
        });
        const keptIds = new Set(nextRm.nodes.map((n) => n.id));
        const kept = newNodes.filter((n) => keptIds.has(n.id));
        this.hot = this.fitHot(this.syncRoadmapHot({
            ...this.hot, cast, roadmap: nextRm,
            castFocus: settings.castFocusMode === 'solo' ? 'solo' : 'ensemble',
        }, { autoExtend: settings.autoExtendRoadmap }));
        if (persist) {
            const floor = this.stateFloor();
            if (floor >= 0) adapter.writeSnapshotAt(floor, this.hot);
            adapter.writeChatCold(this.cold);
            void adapter.persistChat();
        }
        if (!quiet) this.setStatus(`已从世界书随机抽取 ${validPlots.length} 个角色，生成小剧情并接回主线`, 'ok');
        this.emit();
        return { ok: true, count: kept.length, names: validPlots.map((p) => p.name) };
    }

    async generateLocalSmallPlots({ count = 3 } = {}) {
        if (!this.settings.enabled) {
            this.setStatus('AutoDirector 已暂停', 'warn');
            return false;
        }
        let entries = [];
        try { entries = await adapter.readWorldEntries(); } catch { entries = []; }
        this.lastWorldEntries = entries;
        const res = this.applyLocalSmallPlots({ entries, count });
        if (!res.ok) {
            this.setStatus(res.reason === 'no-worldbook' ? '没有读到世界书，无法生成小剧情。' : '世界书里没有可用于小剧情的角色与线索。', 'warn');
            return false;
        }
        return true;
    }

    rereadCardAndLore() {
        return this.runDeepRead({ reread: true });
    }

    regenerateRoadmap() {
        if (!this.settings.enabled) {
            this.appendRunLog({ kind: 'spine', channel: 'daily', status: 'error', error: 'AutoDirector 已暂停，无法重新生成路线图。', errorKind: 'config' });
            this.setStatus('AutoDirector 已暂停', 'warn');
            return false;
        }
        if (!this.settings.api?.baseUrl || !this.settings.api?.model) {
            const state = { kind: 'config', label: '未配置独立 API', message: '请先到“设置 → 插件 API”填写 Base URL 与 Model。' };
            this.appendRunLog({ kind: 'spine', channel: 'daily', status: 'error', error: `${state.label}：${state.message}`, errorKind: 'config' });
            this.setApiError(state);
            return false;
        }
        this.setStatus('正在重新生成路线图：读取角色卡、世界书、柏宝书与聊天记录…', 'idle');
        this.appendRunLog({
            kind: 'spine', channel: 'daily', status: 'info',
            note: '开始重新生成路线图：读取角色卡、世界书、柏宝书与聊天记录…',
            model: this.settings.api?.model || '', timeoutMs: Math.max(Number(this.settings.api?.timeoutMs) || 30000, 120000),
        });
        // Full spine extraction again: refreshes card/world/BaiBai cast routes
        // while the re-read branch keeps existing relationship progression.
        return this.runDeepRead({ reread: true });
    }

    startDeepRead() {
        if (!this.settings.enabled) {
            this.appendRunLog({ kind: 'spine', channel: 'daily', status: 'error', error: 'AutoDirector 已暂停，无法生成路线图。', errorKind: 'config' });
            this.setStatus('AutoDirector 已暂停', 'warn');
            return false;
        }
        if (!this.settings.api?.baseUrl || !this.settings.api?.model) {
            const state = { kind: 'config', label: '未配置独立 API', message: '请先到“设置 → 插件 API”填写 Base URL 与 Model。' };
            this.appendRunLog({ kind: 'spine', channel: 'daily', status: 'error', error: `${state.label}：${state.message}`, errorKind: 'config' });
            this.setApiError(state);
            return false;
        }
        this.setStatus('正在精读世界书并生成路线图…', 'idle');
        return this.runDeepRead({ reread: !needsBootstrap(this.hot, this.cold) });
    }

    toggleL1Lock(id) {
        const node = this.hot.arc.l1.find((n) => n.id === id);
        if (!node) return false;
        this.preemptDailyForEdit();
        this.hot = this.fitHot({
            ...this.hot,
            arc: { ...this.hot.arc, l1: this.hot.arc.l1.map((n) => (n.id === id ? { ...n, locked: !n.locked, stale: n.locked ? n.stale : false } : n)) },
        });
        this.persistHot();
        return true;
    }

    editL1(id, goal) {
        const before = this.hot.arc.l1.find((n) => n.id === id)?.goal || '';
        const res = applyL1Reroll(this.hot, id, goal);
        if (!res.ok) {
            if (res.reason === 'locked') this.setStatus('该节点已锁定，请先解锁', 'warn');
            return false;
        }
        this.preemptDailyForEdit();
        this.hot = res.hot;
        const after = this.hot.arc.l1.find((n) => n.id === id)?.goal || '';
        this.recordEditFeedback('edit_outline', before, after, `手改 L1 ${id}`);
        this.persistHot();
        return true;
    }

    editL0(text) {
        this.preemptDailyForEdit();
        const before = this.hot.arc.l0;
        const after = cleanString(text, 120, '');
        this.hot = this.fitHot({ ...this.hot, arc: { ...this.hot.arc, l0: after } });
        this.recordEditFeedback('edit_outline', before, after, '手改 L0 主线');
        this.persistHot();
    }

    editEndgame(text) {
        this.preemptDailyForEdit();
        const before = this.hot.arc.endgame;
        const after = cleanString(text, 120, '');
        this.hot = this.fitHot({ ...this.hot, arc: { ...this.hot.arc, endgame: after } });
        this.recordEditFeedback('edit_outline', before, after, '手改终局');
        this.persistHot();
    }

    editL2(id, text) {
        const node = this.hot.arc.l2.find((n) => n.id === id);
        if (!node) return false;
        if (node.locked) {
            this.setStatus('该 L2 节点已锁定', 'warn');
            return false;
        }
        const value = cleanString(text, 100, '');
        if (!value) return false;
        this.preemptDailyForEdit();
        this.hot = this.fitHot({
            ...this.hot,
            arc: { ...this.hot.arc, l2: this.hot.arc.l2.map((n) => (n.id === id ? { ...n, text: value } : n)) },
        });
        this.recordEditFeedback('edit_outline', node.text, value, `手改 L2 ${id}`);
        this.persistHot();
        return true;
    }

    toggleL2Lock(id) {
        const node = this.hot.arc.l2.find((n) => n.id === id);
        if (!node) return false;
        this.preemptDailyForEdit();
        this.hot = this.fitHot({
            ...this.hot,
            arc: { ...this.hot.arc, l2: this.hot.arc.l2.map((n) => (n.id === id ? { ...n, locked: !n.locked } : n)) },
        });
        this.persistHot();
        return true;
    }

    toggleL2Done(id) {
        const node = this.hot.arc.l2.find((n) => n.id === id);
        if (!node) return false;
        this.preemptDailyForEdit();
        this.hot = this.fitHot({
            ...this.hot,
            arc: { ...this.hot.arc, l2: this.hot.arc.l2.map((n) => (n.id === id ? { ...n, done: !n.done } : n)) },
        });
        this.persistHot();
        return true;
    }

    editAuthorIntent(field, value) {
        if (this.hot.arc.authorIntent.locked) {
            this.setStatus('作者意图已锁定，请先解锁', 'warn');
            return false;
        }
        const ai = this.hot.arc.authorIntent;
        let nextAi;
        if (field === 'premise') nextAi = { ...ai, premise: cleanString(value, 80, ai.premise) };
        else if (field === 'tone') nextAi = { ...ai, tone: cleanString(value, 40, ai.tone) };
        else if (field === 'hookSeeds') {
            const seeds = Array.isArray(value) ? value : String(value ?? '').split(/\r?\n/);
            nextAi = { ...ai, hookSeeds: seeds.map((s) => cleanString(s, 60, '')).filter(Boolean).slice(0, 6) };
        } else return false;
        this.preemptDailyForEdit();
        const before = field === 'hookSeeds' ? (ai.hookSeeds || []).join('；') : (ai[field] || '');
        const after = field === 'hookSeeds' ? (nextAi.hookSeeds || []).join('；') : (nextAi[field] || '');
        this.hot = this.fitHot({ ...this.hot, arc: { ...this.hot.arc, authorIntent: nextAi } });
        this.recordEditFeedback('edit_author_intent', before, after, `手改作者意图.${field}`);
        this.persistHot();
        return true;
    }

    toggleAuthorIntentLock() {
        this.preemptDailyForEdit();
        this.hot = this.fitHot({
            ...this.hot,
            arc: { ...this.hot.arc, authorIntent: { ...this.hot.arc.authorIntent, locked: !this.hot.arc.authorIntent.locked } },
        });
        this.persistHot();
        return true;
    }

    editVoice(name, field, value) {
        const cast = this.hot.cast[name];
        if (!cast || !['speech', 'coreDrive', 'taboo', 'contrast'].includes(field)) return false;
        this.preemptDailyForEdit();
        const beforeVoice = cast.voice[field] || '';
        const voice = normalizeVoice({ ...cast.voice, [field]: value });
        this.hot = this.fitHot({ ...this.hot, cast: { ...this.hot.cast, [name]: { ...cast, voice } } });
        this.recordEditFeedback('edit_voice', beforeVoice, voice[field] || '', `手改声线 ${name}.${field}`);
        this.persistHot();
        return true;
    }

    refillEvents() {
        return this.runEventBatch({ count: 5 }).catch((e) => { logUnexpected('refillEvents', e); return false; });
    }

    saveApiSettings(apiPatch = {}) {
        const next = normalizeSettings({
            ...this.settings,
            api: { ...(this.settings.api || {}), ...(apiPatch || {}) },
        });
        this.settings = next;
        adapter.writeGlobalSettings(next);
        void adapter.persistSettings();
        if (next.api.baseUrl && next.api.model) this.apiError = null;
        this.apiTest = null;
        this.setStatus('API 设置已保存', 'ok');
        return true;
    }

    async testSecondary(api) {
        this.apiTest = { kind: 'testing', message: '正在检测连通性…' };
        this.emit();
        const tested = api || this.settings.api;
        const started = Date.now();
        const result = await adapter.testSecondaryConnection(tested);
        this.apiTest = result;
        this.appendRunLog({
            kind: 'api-test', channel: 'test', status: result.ok ? 'ok' : 'error', durationMs: Date.now() - started,
            input: JSON.stringify({
                baseUrl: tested?.baseUrl || '', model: tested?.model || '',
                maxTokens: tested?.maxTokens ?? '', disableThinking: tested?.disableThinking !== false, streaming: false,
            }),
            output: result.message || '', error: result.ok ? '' : (result.message || ''),
        });
        if (result.ok) this.apiError = null;
        else {
            const map = {
                config: ['config', '未配置独立 API'], cors: ['network', 'CORS 或网络失败'], timeout: ['network', 'CORS 或网络失败'],
                server: ['network', 'CORS 或网络失败'], rate_limit: ['network', 'CORS 或网络失败'],
                auth: ['auth_model', 'Key、URL 或模型错误'], not_found: ['auth_model', 'Key、URL 或模型错误'],
                http: ['auth_model', 'Key、URL 或模型错误'], response: ['response', '模型拒答或空 JSON'],
                truncated: ['response', '模型输出被截断'],
            };
            const [kind, label] = map[result.kind] || ['response', '模型拒答或空 JSON'];
            this.apiError = { kind, label, message: result.message || '', at: Date.now(), source: 'test' };
        }
        this.emit();
        return result;
    }

    /* ------------------------------------------------------------ */
    /* Private director chat (isolated)                             */
    /* ------------------------------------------------------------ */

    async sendDirectorMessage(text) {
        const message = cleanString(text, 1200, '');
        if (!message) return false;
        if (this.privateBusy) return false;
        const ctx = this.prepareContext();
        if (!ctx.ok) {
            this.privateError = '还没有可用的聊天楼层。';
            this.emit();
            return false;
        }
        // Snapshot the history before adding the new user message.
        const history = deepClone(this.cold.directorChat);
        this.cold.directorChat = [...history, { role: 'user', content: message }].slice(-LIMITS.directorChat);
        const preference = makeDirectorPreferenceFeedback(message);
        if (preference) {
            const appended = appendFeedback(this.cold.feedbackQueue, preference);
            if (appended.entry) {
                this.cold.feedbackQueue = appended.queue;
                this.scheduleTasteAuto();
            }
        }
        this.privateError = null;
        adapter.writeChatCold(this.cold);
        void adapter.persistChat();
        this.emit();

        const built = buildDirectorChatMessages({
            hot: this.hot, cold: this.cold, settings: this.settings, history, userMessage: message,
            taste: this.getTasteContext(),
            baiBaiContext: this.baiBaiContextText({ withHistory: false, maxChars: 2500 }),
        });
        const out = await this.runPrivateRequest({
            chatId: ctx.chatId, floorId: ctx.floorId,
            request: { systemPrompt: built.systemPrompt, prompt: built.prompt, purpose: 'director', minTokens: 900 },
        });
        if (!out || out.stale || out.aborted) {
            this.privateError = '聊天或楼层已变化，本次私聊结果已被丢弃（未串楼）。';
            this.emit();
            return false;
        }
        if (out.error) {
            this.emit();
            return false;
        }
        const parsed = parseDirectorChatResponse(out.result);
        if (!parsed) {
            this.privateError = '导演回复不是合法 JSON，已静默丢弃。';
            this.emit();
            return false;
        }
        // Supersede older un-applied patch cards so Apply always targets the latest plan.
        this.cold.directorChat = this.cold.directorChat.map((m) => {
            if (m.role === 'assistant' && !m.applied && Array.isArray(m.patches) && m.patches.length) return { ...m, applied: true };
            return m;
        });
        this.cold.directorChat.push({ role: 'assistant', content: parsed.reply, patches: parsed.patches });
        this.cold.directorChat = this.cold.directorChat.slice(-LIMITS.directorChat);
        this.cold = normalizeColdState(this.cold);
        adapter.writeChatCold(this.cold);
        void adapter.persistChat();
        this.privateError = null;
        this.emit();
        return true;
    }

    applyPatches(index = null) {
        const list = this.cold.directorChat;
        let targetIndex = index;
        if (targetIndex === null || targetIndex === undefined) {
            for (let i = list.length - 1; i >= 0; i--) {
                if (list[i].role === 'assistant' && Array.isArray(list[i].patches) && list[i].patches.length && !list[i].applied) {
                    targetIndex = i;
                    break;
                }
            }
        }
        if (targetIndex === null || targetIndex === undefined || targetIndex < 0 || targetIndex >= list.length) return false;
        const target = list[targetIndex];
        if (!target || target.role !== 'assistant' || target.applied || !Array.isArray(target.patches) || !target.patches.length) return false;
        this.preemptDailyForEdit();
        const res = applyDirectorPatches(this.hot, this.cold, target.patches);
        if (!res.ok) {
            target.rejected = res.rejected;
            this.cold = normalizeColdState(this.cold);
            adapter.writeChatCold(this.cold);
            void adapter.persistChat();
            this.emit();
            return false;
        }
        const resultCold = res.cold;
        const appliedMsg = resultCold.directorChat[targetIndex];
        if (appliedMsg) {
            appliedMsg.applied = true;
            appliedMsg.rejected = res.rejected;
        }
        this.hot = this.syncRoadmapHot({ ...res.hot }, { autoExtend: this.settings.autoExtendRoadmap });
        this.cold = resultCold;
        this.cold.lastPatchUndo = res.undo;
        this.cold = normalizeColdState(this.cold);
        adapter.writeSnapshotAt(this.stateFloor(), this.hot);
        adapter.writeChatCold(this.cold);
        void adapter.persistChat();
        this.lastSnapshotFloor = this.stateFloor();
        this.emit();
        return true;
    }

    ignorePatches(index = null) {
        const list = this.cold.directorChat;
        let targetIndex = index;
        if (targetIndex === null || targetIndex === undefined || !Number.isInteger(targetIndex)) {
            for (let i = list.length - 1; i >= 0; i--) {
                if (list[i].role === 'assistant' && !list[i].applied && Array.isArray(list[i].patches) && list[i].patches.length) { targetIndex = i; break; }
            }
        }
        const target = list[targetIndex];
        if (!target || target.role !== 'assistant' || target.applied || !Array.isArray(target.patches) || !target.patches.length) return false;
        target.applied = true;
        target.ignored = true;
        this.cold = normalizeColdState(this.cold);
        adapter.writeChatCold(this.cold);
        void adapter.persistChat();
        this.emit();
        return true;
    }

    undoPatch() {
        if (!this.cold.lastPatchUndo) return false;
        const restored = undoDirectorPatches(this.hot, this.cold, this.cold.lastPatchUndo);
        if (!restored) return false;
        this.preemptDailyForEdit();
        this.hot = this.syncRoadmapHot({ ...restored.hot }, { autoExtend: this.settings.autoExtendRoadmap });
        this.cold = restored.cold;
        this.cold.lastPatchUndo = null;
        // Mark the most recent applied assistant card as undone.
        for (let i = this.cold.directorChat.length - 1; i >= 0; i--) {
            const m = this.cold.directorChat[i];
            if (m.role === 'assistant' && m.applied) { m.undo = true; break; }
        }
        this.cold = normalizeColdState(this.cold);
        adapter.writeSnapshotAt(this.stateFloor(), this.hot);
        adapter.writeChatCold(this.cold);
        void adapter.persistChat();
        this.lastSnapshotFloor = this.stateFloor();
        this.emit();
        return true;
    }

    clearDirectorChat() {
        this.privateRunner.abort();
        this.privateOp++;
        this.privateBusy = false;
        this.cold.directorChat = [];
        this.cold.lastPatchUndo = null;
        this.privateError = null;
        adapter.writeChatCold(this.cold);
        void adapter.persistChat();
        this.emit();
    }
}

function isShortInputSafe(text) {
    // Local import avoids adding a circular dependency through the class body.
    const s = String(text ?? '').trim();
    if (!s) return true;
    if (/[“”"「」『』]/.test(s)) return false;
    return Array.from(s.replace(/\s+/g, '')).length <= 8;
}

function applyChoiceToDraftSafe(currentInput, lastChoiceBase, newChoiceText) {
    const current = String(currentInput ?? '');
    const base = String(lastChoiceBase ?? '');
    const next = String(newChoiceText ?? '');
    if (!next) return current;
    if (!current.trim()) return next;
    if (base && current === base) return next;
    if (base && current.startsWith(base)) return next + current.slice(base.length);
    const sep = current.endsWith('\n') ? '' : '\n';
    return `${current}${sep}${next}`;
}

function boot() {
    try {
        if (globalThis.__autoDirectorApp) return globalThis.__autoDirectorApp;
        const app = new AutoDirectorApp();
        app.start();
        globalThis.__autoDirectorApp = app;
        return app;
    } catch (e) {
        console.error('[AutoDirector] boot failed', e);
        return null;
    }
}

if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
        // Extensions are normally loaded after the DOM is ready; delay one tick
        // so other extensions/host scripts have registered their settings.
        setTimeout(boot, 0);
    }
}
