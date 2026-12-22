/**
 * AutoDirector SillyTavern adapter — the only module that touches host globals,
 * DOM, fetch, or SillyTavern imports. All host calls degrade safely if missing.
 *
 * Probed against SillyTavern release (2026-12-20, commit 591f1eb):
 *   - /script.js: eventSource, event_types, getContext, extension_settings,
 *     extension_prompts, setExtensionPrompt, generateRaw, generateQuietPrompt,
 *     Generate, saveSettings, chat_metadata, getCurrentChatId, world-info exports.
 *   - /scripts/world-info.js: getSortedEntries, loadWorldInfo, selected_world_info.
 *   - manifest field "generate_interceptor" is executed as
 *     globalThis[interceptorKey](coreChat, contextSize, abort, type).
 * Import paths below assume the built file lives at
 * /scripts/extensions/third-party/auto-director/dist/index.js (five levels up).
 */
import * as st from '../../../../../script.js';
import * as wi from '../../../../../scripts/world-info.js';
import { DICE_DOMAIN_LABEL, outcomeLabel } from './dice.js';
import { fitSnapshot, SNAPSHOT_BUDGET_BYTES } from './schema.js';

export const PROMPT_KEY = 'auto_director_cue';
export const SNAPSHOT_KEY = 'autoDirector';
export const INPUT_SELECTOR = '#send_textarea';
export const INPUT_FORM_SELECTOR = '#send_form';
export const DOCK_ID = 'ad-input-dock';

export function clone(value) {
    return value === undefined || value === null ? value : JSON.parse(JSON.stringify(value));
}

/* ------------------------------------------------------------------ */
/* Capabilities / basic host access                                    */
/* ------------------------------------------------------------------ */

export const capabilities = Object.freeze({
    context: typeof st.getContext === 'function',
    events: !!st.eventSource && typeof st.eventSource.on === 'function',
    generateRaw: typeof st.generateRaw === 'function',
    generateQuietPrompt: typeof st.generateQuietPrompt === 'function',
    generate: typeof st.Generate === 'function',
    extensionPrompts: !!st.extension_prompts,
    worldInfo: typeof wi.getSortedEntries === 'function',
    messageExtra: true,
});

export function getClientVersion() {
    return String(st.CLIENT_VERSION ?? '');
}

export function getContext() {
    try {
        if (typeof st.getContext === 'function') return st.getContext() || null;
        const fromWindow = globalThis.SillyTavern?.getContext;
        if (typeof fromWindow === 'function') return fromWindow() || null;
        return null;
    } catch {
        return null;
    }
}

export function getEventSource() {
    return st.eventSource || null;
}

export function getEvents() {
    return st.event_types || getContext()?.eventTypes || null;
}

export function getChat() {
    if (Array.isArray(st.chat)) return st.chat;
    const c = getContext()?.chat;
    return Array.isArray(c) ? c : [];
}

export function getChatId() {
    try {
        const ctx = getContext();
        return String(
            ctx?.getCurrentChatId?.()
            ?? (typeof st.getCurrentChatId === 'function' ? st.getCurrentChatId() : '')
            ?? ctx?.chatId
            ?? st.chat_metadata?.chat_id
            ?? `${ctx?.groupId ?? 'g'}:${ctx?.characterId ?? 'c'}`,
        );
    } catch {
        return '';
    }
}

export function getLastFloor() {
    return getChat().length - 1;
}

export function isGenerating() {
    try {
        return typeof st.isGenerating === 'function' ? !!st.isGenerating() : !!getContext()?.isGenerating;
    } catch {
        return false;
    }
}

export function getPlayerName() {
    try {
        return String(st.name1 ?? getContext()?.name1 ?? '玩家') || '玩家';
    } catch {
        return '玩家';
    }
}

/* ------------------------------------------------------------------ */
/* Settings / chat metadata                                            */
/* ------------------------------------------------------------------ */

function getExtensionSettingsStore() {
    try {
        const fromContext = getContext()?.extensionSettings;
        if (st.extension_settings && typeof st.extension_settings === 'object') return st.extension_settings;
        return fromContext && typeof fromContext === 'object' ? fromContext : null;
    } catch {
        return null;
    }
}

export function readGlobalSettings() {
    try {
        return getExtensionSettingsStore()?.autoDirector ?? null;
    } catch {
        return null;
    }
}

export function writeGlobalSettings(settings) {
    try {
        const store = getExtensionSettingsStore();
        if (!store) return false;
        store.autoDirector = clone(settings);
        return true;
    } catch (e) {
        console.warn('[AutoDirector] writeGlobalSettings failed', e);
        return false;
    }
}

export async function persistSettings() {
    try {
        const ctx = getContext();
        if (typeof st.saveSettings === 'function') {
            await st.saveSettings();
            return true;
        }
        if (typeof ctx?.saveSettings === 'function') {
            await ctx.saveSettings();
            return true;
        }
        if (typeof st.saveSettingsDebounced === 'function') {
            await st.saveSettingsDebounced();
            return true;
        }
        if (typeof ctx?.saveSettingsDebounced === 'function') {
            await ctx.saveSettingsDebounced();
            return true;
        }
    } catch (e) {
        console.warn('[AutoDirector] persistSettings failed', e);
    }
    return false;
}

export function readChatCold() {
    try {
        return st.chat_metadata?.[SNAPSHOT_KEY] ?? getContext()?.chatMetadata?.[SNAPSHOT_KEY] ?? null;
    } catch {
        return null;
    }
}

export function writeChatCold(cold) {
    try {
        const copy = clone(cold);
        const bytes = BufferLikeBytes(copy);
        if (bytes > 512 * 1024) console.warn(`[AutoDirector] cold chat metadata is ${bytes} bytes; consider trimming archives/directorChat`);
        if (st.chat_metadata && typeof st.chat_metadata === 'object') {
            st.chat_metadata[SNAPSHOT_KEY] = copy;
            return true;
        }
        const meta = getContext()?.chatMetadata;
        if (meta && typeof meta === 'object') {
            meta[SNAPSHOT_KEY] = copy;
            return true;
        }
    } catch (e) {
        console.warn('[AutoDirector] writeChatCold failed', e);
    }
    return false;
}

/** Lightweight storage monitor exposed to the controller/UI. */
export function getStorageStats() {
    const chat = getChat();
    let hotFloors = 0;
    let hotCopies = 0;
    let hotBytes = 0;
    for (const message of chat) {
        if (message?.extra?.[SNAPSHOT_KEY]) { hotFloors++; hotBytes += BufferLikeBytes(message.extra[SNAPSHOT_KEY]); hotCopies++; }
        if (Array.isArray(message?.swipe_info)) {
            for (const swipe of message.swipe_info) {
                if (swipe?.extra?.[SNAPSHOT_KEY]) { hotCopies++; hotBytes += BufferLikeBytes(swipe.extra[SNAPSHOT_KEY]); }
            }
        }
    }
    let coldBytes = 0;
    try {
        const cold = st.chat_metadata?.[SNAPSHOT_KEY] || getContext()?.chatMetadata?.[SNAPSHOT_KEY];
        if (cold) coldBytes = BufferLikeBytes(cold);
    } catch { /* noop */ }
    return { hotFloors, hotCopies, hotBytes, coldBytes };
}

/**
 * Per-card taste lives in the character's extension field so it follows that
 * card across chats. Group chats have no single card, so they fall back to the
 * chat metadata copy (which the controller keeps in cold.cardTaste).
 */
export function readCardTaste() {
    try {
        const ctx = getContext();
        if (!ctx || ctx.groupId) return null;
        const ch = ctx.characters?.[ctx.characterId];
        const value = ch?.data?.extensions?.autoDirectorTaste;
        return value && typeof value === 'object' ? clone(value) : null;
    } catch {
        return null;
    }
}

/** Single-card primary store id, or null when only chat-level fallback is available. */
export function getCardStoreId() {
    try {
        const ctx = getContext();
        if (!ctx || ctx.groupId) return null;
        if (ctx.characterId === undefined || typeof ctx.writeExtensionField !== 'function') return null;
        return ctx.characterId;
    } catch {
        return null;
    }
}

export async function writeCardTasteFor(characterId, taste) {
    try {
        if (characterId === null || characterId === undefined) return 'chat';
        const ctx = getContext();
        if (!ctx || typeof ctx.writeExtensionField !== 'function') return 'chat';
        await ctx.writeExtensionField(characterId, 'autoDirectorTaste', clone(taste));
        return 'card';
    } catch (e) {
        console.warn('[AutoDirector] writeCardTaste failed; chat fallback retained', e);
        return 'chat';
    }
}

export async function writeCardProfileFor(characterId, profile) {
    try {
        if (characterId === null || characterId === undefined) return 'chat';
        const ctx = getContext();
        if (!ctx || typeof ctx.writeExtensionField !== 'function') return 'chat';
        await ctx.writeExtensionField(characterId, 'autoDirectorProfile', clone(profile));
        return 'card';
    } catch (e) {
        console.warn('[AutoDirector] writeCardProfile failed; chat fallback retained', e);
        return 'chat';
    }
}

export function readCardProfile() {
    try {
        const ctx = getContext();
        if (!ctx || ctx.groupId) return null;
        const ch = ctx.characters?.[ctx.characterId];
        const value = ch?.data?.extensions?.autoDirectorProfile;
        return value && typeof value === 'object' ? clone(value) : null;
    } catch {
        return null;
    }
}

export async function writeCardTaste(taste) {
    const id = getCardStoreId();
    return id === null ? 'chat' : writeCardTasteFor(id, taste);
}

export async function writeCardProfile(profile) {
    const id = getCardStoreId();
    return id === null ? 'chat' : writeCardProfileFor(id, profile);
}

/** Persist chat + metadata after a state change. Never throws. */
export async function persistChat() {
    try {
        const ctx = getContext();
        if (typeof ctx?.saveChat === 'function') {
            await ctx.saveChat();
            return true;
        }
        if (typeof st.saveChatConditional === 'function') {
            await st.saveChatConditional();
            return true;
        }
        if (typeof st.saveChatDebounced === 'function') {
            st.saveChatDebounced();
            return true;
        }
        if (typeof ctx?.saveMetadataDebounced === 'function') {
            ctx.saveMetadataDebounced();
            return true;
        }
    } catch (e) {
        console.warn('[AutoDirector] persistChat failed', e);
    }
    return false;
}

/* ------------------------------------------------------------------ */
/* Hidden per-floor snapshots                                          */
/* ------------------------------------------------------------------ */

export function writeSnapshotToMessage(message, snapshot) {
    if (!message || typeof message !== 'object' || !snapshot) return false;
    let copy = clone(snapshot);
    let bytes = BufferLikeBytes(copy);
    if (bytes > SNAPSHOT_BUDGET_BYTES) {
        copy = fitSnapshot(copy, SNAPSHOT_BUDGET_BYTES);
        bytes = BufferLikeBytes(copy);
        if (bytes > SNAPSHOT_BUDGET_BYTES) console.warn(`[AutoDirector] hot snapshot still ${bytes} bytes after fit (limit ${SNAPSHOT_BUDGET_BYTES})`);
    }
    if (!message.extra || typeof message.extra !== 'object') message.extra = {};
    const swipeId = Number.isInteger(message.swipe_id) ? message.swipe_id : 0;
    const hasSwipeStore = Array.isArray(message.swipe_info);
    if (hasSwipeStore) {
        if (!message.swipe_info[swipeId]) message.swipe_info[swipeId] = {};
        if (!message.swipe_info[swipeId].extra || typeof message.swipe_info[swipeId].extra !== 'object') message.swipe_info[swipeId].extra = {};
        message.swipe_info[swipeId].extra[SNAPSHOT_KEY] = clone(copy);
        // The full snapshot lives in the current swipe slot. Keep only a tiny
        // shared placeholder for legacy readers; never duplicate the payload.
        message.extra[SNAPSHOT_KEY] = { v: 8 };
    } else {
        message.extra[SNAPSHOT_KEY] = copy;
    }
    // Cap per-message swipe snapshots: keep current + the most recent 4 swipes.
    if (Array.isArray(message.swipe_info) && message.swipe_info.length > 5) {
        const keep = new Set([swipeId, ...message.swipe_info.map((_, i) => i).slice(-4)]);
        for (let i = 0; i < message.swipe_info.length; i++) {
            if (keep.has(i)) continue;
            const entry = message.swipe_info[i];
            if (entry?.extra && Object.prototype.hasOwnProperty.call(entry.extra, SNAPSHOT_KEY)) delete entry.extra[SNAPSHOT_KEY];
        }
    }
    return true;
}

function BufferLikeBytes(value) {
    try { return new TextEncoder().encode(JSON.stringify(value)).length; } catch { return 0; }
}

export function writeSnapshotAt(floor, snapshot) {
    const chat = getChat();
    const index = Number(floor);
    if (!Number.isInteger(index) || index < 0 || index >= chat.length) return false;
    return writeSnapshotToMessage(chat[index], snapshot);
}

/** Read the roll metadata for a message (always through the snapshot, never mes). */
export function readRollFromMessage(message) {
    if (!message) return null;
    try {
        // Current swipe snapshot only when swipe_info exists. Do not fall back to
        // shared message.extra after an early swipe snapshot was evicted.
        const snap = Array.isArray(message.swipe_info)
            ? message.swipe_info?.[message.swipe_id ?? 0]?.extra?.[SNAPSHOT_KEY]
            : message.extra?.[SNAPSHOT_KEY];
        return snap?.lastRoll || null;
    } catch {
        return null;
    }
}

/**
 * Lightweight read-only floor decoration. Never changes message.mes.
 * Rebuild all tags so chat switching / redraw leaves no stale labels.
 */
/* ------------------------------------------------------------------ */
/* Explicit floor feedback controls (read-only DOM, never mes)         */
/* ------------------------------------------------------------------ */

let floorFeedbackHandler = null;
let floorFeedbackDelegationInstalled = false;

/** Registered by the controller before hydrate; no handler = buttons inert. */
export function registerFloorFeedback({ onFeedback = null, getState = null } = {}) {
    floorFeedbackHandler = {
        onFeedback: typeof onFeedback === 'function' ? onFeedback : null,
        getState: typeof getState === 'function' ? getState : null,
    };
    installFloorFeedbackDelegation();
}

function installFloorFeedbackDelegation() {
    if (floorFeedbackDelegationInstalled || typeof document === 'undefined') return;
    floorFeedbackDelegationInstalled = true;
    try {
        document.addEventListener('click', onFloorFeedbackClick, true);
        document.addEventListener('keydown', onFloorFeedbackKeydown, true);
    } catch (e) {
        console.warn('[AutoDirector] feedback delegation failed', e);
    }
}

function floorFeedbackState(floorId) {
    try {
        return floorFeedbackHandler?.getState?.(floorId) || null;
    } catch {
        return null;
    }
}

function callFloorFeedback(payload) {
    try {
        floorFeedbackHandler?.onFeedback?.(payload);
    } catch (e) {
        console.warn('[AutoDirector] floor feedback handler failed', e);
    }
}

function markFloorFeedback(fbRoot, state) {
    if (!fbRoot) return;
    const up = fbRoot.querySelector('[data-ad-feedback="up"]');
    const down = fbRoot.querySelector('[data-ad-feedback="down"]');
    if (up) up.classList.toggle('ad-is-up', state?.verdict === 'up');
    if (down) down.classList.toggle('ad-is-down', state?.verdict === 'down');
    const input = fbRoot.querySelector('.ad-floor-reason-input');
    if (input && typeof state?.note === 'string' && state.note) input.value = state.note;
}

function closeReasonPopovers(except = null) {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('#chat .ad-floor-feedback.ad-is-open').forEach((el) => {
        if (el === except) return;
        el.classList.remove('ad-is-open');
        const reason = el.querySelector('.ad-floor-reason');
        if (reason) reason.hidden = true;
    });
}

function openReasonPopover(fbRoot) {
    closeReasonPopovers(fbRoot);
    fbRoot.classList.add('ad-is-open');
    const reason = fbRoot.querySelector('.ad-floor-reason');
    if (reason) reason.hidden = false;
    const input = fbRoot.querySelector('.ad-floor-reason-input');
    try { input?.focus?.(); } catch { /* noop */ }
}

function onFloorFeedbackClick(event) {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const fbRoot = target.closest('.ad-floor-feedback');
    if (!fbRoot) return;
    const thumb = target.closest('[data-ad-feedback]');
    if (thumb) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const floorId = Number(thumb.getAttribute('data-ad-floor'));
        const verdict = thumb.getAttribute('data-ad-feedback');
        if (!Number.isInteger(floorId) || !['up', 'down'].includes(verdict)) return;
        callFloorFeedback({ floorId, verdict });
        markFloorFeedback(fbRoot, floorFeedbackState(floorId));
        openReasonPopover(fbRoot);
        return;
    }
    const action = target.closest('[data-ad-feedback-action]')?.getAttribute('data-ad-feedback-action');
    if (!action) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (action === 'close') {
        fbRoot.classList.remove('ad-is-open');
        const reason = fbRoot.querySelector('.ad-floor-reason');
        if (reason) reason.hidden = true;
        return;
    }
    if (action === 'save') {
        const floorId = Number(fbRoot.getAttribute('data-ad-floor-wrap'));
        const input = fbRoot.querySelector('.ad-floor-reason-input');
        const note = String(input?.value ?? '').trim().slice(0, 80);
        const state = floorFeedbackState(floorId);
        const verdict = state?.verdict || (fbRoot.querySelector('[data-ad-feedback].ad-is-up') ? 'up' : (fbRoot.querySelector('[data-ad-feedback].ad-is-down') ? 'down' : ''));
        if (Number.isInteger(floorId) && ['up', 'down'].includes(verdict)) {
            callFloorFeedback({ floorId, verdict, note });
            markFloorFeedback(fbRoot, { verdict, note });
        }
        fbRoot.classList.remove('ad-is-open');
        const reason = fbRoot.querySelector('.ad-floor-reason');
        if (reason) reason.hidden = true;
    }
}

function onFloorFeedbackKeydown(event) {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const input = target.closest('.ad-floor-reason-input');
    if (!input) return;
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const fbRoot = input.closest('.ad-floor-feedback');
    if (!fbRoot) return;
    if (event.key === 'Escape') {
        fbRoot.classList.remove('ad-is-open');
        const reason = fbRoot.querySelector('.ad-floor-reason');
        if (reason) reason.hidden = true;
        return;
    }
    const saveBtn = fbRoot.querySelector('[data-ad-feedback-action="save"]');
    if (saveBtn) saveBtn.click();
}

function buildFloorFeedbackElement(floorId) {
    const state = floorFeedbackState(floorId);
    const fb = document.createElement('span');
    fb.className = 'ad-floor-feedback';
    fb.setAttribute('data-ad-floor-wrap', String(floorId));
    const up = document.createElement('button');
    up.type = 'button';
    up.className = `ad-floor-fb-btn ad-floor-up${state?.verdict === 'up' ? ' ad-is-up' : ''}`;
    up.setAttribute('data-ad-feedback', 'up');
    up.setAttribute('data-ad-floor', String(floorId));
    up.title = '对味：记入口味本（可选补半句理由）';
    up.setAttribute('aria-label', '对味');
    up.textContent = '👍';
    const down = document.createElement('button');
    down.type = 'button';
    down.className = `ad-floor-fb-btn ad-floor-down${state?.verdict === 'down' ? ' ad-is-down' : ''}`;
    down.setAttribute('data-ad-feedback', 'down');
    down.setAttribute('data-ad-floor', String(floorId));
    down.title = '踩雷：记入口味本（可选补半句理由）';
    down.setAttribute('aria-label', '踩雷');
    down.textContent = '👎';
    const reason = document.createElement('span');
    reason.className = 'ad-floor-reason';
    reason.hidden = true;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'ad-floor-reason-input';
    input.maxLength = 80;
    input.placeholder = '补半句理由（可留空）';
    input.value = state?.note || '';
    input.setAttribute('aria-label', '补充口味反馈理由');
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'ad-floor-reason-btn';
    save.setAttribute('data-ad-feedback-action', 'save');
    save.textContent = '记下';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'ad-floor-reason-btn ad-floor-reason-close';
    close.setAttribute('data-ad-feedback-action', 'close');
    close.textContent = '收起';
    reason.append(input, save, close);
    fb.append(up, down, reason);
    return fb;
}

/**
 * Lightweight read-only floor decoration. Never changes message.mes.
 * Rebuild all tags/feedback controls so chat switching / redraw leaves no stale DOM.
 */
export function decorateRollTags() {
    if (typeof document === 'undefined') return;
    try {
        installFloorFeedbackDelegation();
        document.querySelectorAll('#chat .ad-roll-tag, #chat .ad-floor-feedback').forEach((n) => n.remove());
        const chat = getChat();
        document.querySelectorAll('#chat .mes').forEach((el) => {
            const id = Number(el.getAttribute('mesid'));
            if (!Number.isInteger(id) || !chat[id]) return;
            const message = chat[id];
            const block = el.querySelector('.mes_block');
            if (!block) return;
            const mesText = block.querySelector('.mes_text');
            const anchor = mesText && mesText.parentElement === block;
            const insertBeforeText = (node) => (anchor ? block.insertBefore(node, mesText) : block.appendChild(node));
            const roll = readRollFromMessage(message);
            if (roll && roll.roll && roll.outcome) {
                const tag = document.createElement('div');
                tag.className = `ad-roll-tag ad-roll-${roll.outcome}`;
                tag.textContent = `d100 ${roll.roll} · ${roll.chance}%${roll.autoPass ? ' 稳过' : ''} · ${DICE_DOMAIN_LABEL[roll.domain] || roll.domain} · ${outcomeLabel(roll.outcome)}`;
                tag.title = `${roll.label || '本地判定'}${roll.dc ? ` · DC ${roll.dc}` : ''}${roll.gateCapped ? ' · 未过门槛封顶' : ''}`;
                insertBeforeText(tag);
            }
            if (!message.is_user && !message.is_system) {
                insertBeforeText(buildFloorFeedbackElement(id));
            }
        });
    } catch (e) {
        console.warn('[AutoDirector] decorateRollTags failed', e);
    }
}

/* ------------------------------------------------------------------ */
/* Temporary actor prompt injection                                    */
/* ------------------------------------------------------------------ */

export function setActorPrompt(text) {
    if (!text) {
        clearActorPrompt();
        return false;
    }
    try {
        if (typeof st.setExtensionPrompt === 'function') {
            const pos = st.extension_prompt_types?.IN_CHAT ?? 1;
            const role = st.extension_prompt_roles?.SYSTEM ?? 0;
            st.setExtensionPrompt(PROMPT_KEY, text, pos, 1, false, role);
            return true;
        }
        if (st.extension_prompts && typeof st.extension_prompts === 'object') {
            st.extension_prompts[PROMPT_KEY] = { value: String(text), position: 1, depth: 1, scan: false, role: 0, filter: null };
            return true;
        }
    } catch (e) {
        console.warn('[AutoDirector] setActorPrompt failed', e);
    }
    return false;
}

export function clearActorPrompt() {
    try {
        if (typeof st.setExtensionPrompt === 'function') {
            const pos = st.extension_prompt_types?.IN_CHAT ?? 1;
            const role = st.extension_prompt_roles?.SYSTEM ?? 0;
            st.setExtensionPrompt(PROMPT_KEY, '', pos, 1, false, role);
        }
        if (st.extension_prompts && typeof st.extension_prompts === 'object') {
            delete st.extension_prompts[PROMPT_KEY];
        }
        return true;
    } catch {
        return false;
    }
}

/* ------------------------------------------------------------------ */
/* Input dock & fill helpers (never auto-send)                         */
/* ------------------------------------------------------------------ */

export function getInputElement() {
    if (typeof document === 'undefined') return null;
    return document.querySelector(INPUT_SELECTOR);
}

export function getInputText() {
    const el = getInputElement();
    return el ? String(el.value ?? '') : '';
}

export function setInputText(text) {
    const el = getInputElement();
    if (!el) return false;
    try {
        const next = String(text ?? '');
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
        if (setter) setter.call(el, next);
        else el.value = next;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.focus?.();
        try { el.setSelectionRange?.(next.length, next.length); } catch { /* noop */ }
        return true;
    } catch (e) {
        console.warn('[AutoDirector] setInputText failed', e);
        return false;
    }
}

export function hasInputDraft() {
    return getInputText().trim().length > 0;
}

/** Mount the options capsule bar + roll strip inside #send_form, above the input row. */
export function mountInputDock(element) {
    if (typeof document === 'undefined' || !element) return false;
    try {
        const old = document.getElementById(DOCK_ID);
        if (old && old !== element) old.remove();
        const form = document.querySelector(INPUT_FORM_SELECTOR);
        if (!form) return false;
        const nonQR = form.querySelector('#nonQRFormItems');
        if (nonQR) form.insertBefore(element, nonQR);
        else form.prepend(element);
        return true;
    } catch (e) {
        console.warn('[AutoDirector] mountInputDock failed', e);
        return false;
    }
}

/* ------------------------------------------------------------------ */
/* Character cards, worldbook, extension prompts                       */
/* ------------------------------------------------------------------ */

function normalizeOwnerCharacter(ch) {
    const d = ch?.data || {};
    return {
        name: ch?.name ?? d.name ?? '',
        description: ch?.description ?? d.description ?? '',
        personality: ch?.personality ?? d.personality ?? '',
        scenario: ch?.scenario ?? d.scenario ?? '',
        first_mes: ch?.first_mes ?? d.first_mes ?? '',
        mes_example: ch?.mes_example ?? d.mes_example ?? '',
        creator_notes: d.creator_notes ?? ch?.creator_notes ?? ch?.creatorcomment ?? '',
        tags: ch?.tags ?? d.tags ?? [],
        alternate_greetings: d.alternate_greetings ?? ch?.alternate_greetings ?? [],
        system_prompt: d.system_prompt ?? ch?.system_prompt ?? '',
        post_history_instructions: d.post_history_instructions ?? ch?.post_history_instructions ?? '',
        avatar: ch?.avatar ?? '',
        data: ch?.data || {},
    };
}

/** Full fields of active card(s), including creator_notes / first_mes / tags / alternate_greetings. */
export function readCharacterCards() {
    const ctx = getContext();
    const characters = Array.isArray(ctx?.characters) ? ctx.characters : [];
    const activeChatId = (() => {
        try { return ctx?.chatId || ctx?.getCurrentChatId?.() || ''; } catch { return ''; }
    })();
    const hasActiveChat = !!(activeChatId || ctx?.groupId || ctx?.characterId !== undefined);
    const picked = [];
    if (ctx?.groupId) {
        const group = (ctx.groups || []).find((g) => g.id == ctx.groupId);
        for (const avatar of group?.members || []) {
            if (group.disabled_members?.includes(avatar)) continue;
            const ch = characters.find((c) => c.avatar === avatar);
            if (ch) picked.push(normalizeOwnerCharacter(ch));
        }
    } else if (ctx?.characterId !== undefined && characters[ctx.characterId]) {
        picked.push(normalizeOwnerCharacter(characters[ctx.characterId]));
    }
    if (!picked.length && hasActiveChat) {
        // TauriTavern's context can omit characterId while a chat is active.
        // Prefer the documented TavernHelper accessor when present, then match
        // the current card fields against the loaded character list.
        try {
            const th = globalThis.TavernHelper;
            const helperId = typeof th?.getCurrentCharacterId === 'function' ? th.getCurrentCharacterId() : '';
            const helperName = typeof th?.getCurrentCharacterName === 'function' ? th.getCurrentCharacterName() : '';
            const found = characters.find((c) => (helperId && (c.avatar === helperId || `${c.name}.png` === helperId))
                || (helperName && c.name === helperName));
            if (found) picked.push(normalizeOwnerCharacter(found));
        } catch { /* optional helper */ }
        if (!picked.length && typeof ctx?.getCharacterCardFields === 'function') {
            try {
                const fields = ctx.getCharacterCardFields() || {};
                const matches = characters.filter((c) => {
                    const eq = (a, b) => String(a ?? '') === String(b ?? '');
                    return eq(c.description, fields.description) && eq(c.personality, fields.personality)
                        && eq(c.scenario, fields.scenario) && eq(c.first_mes, fields.firstMessage)
                        && eq(c.creator_notes, fields.creatorNotes) && eq(c.system_prompt, fields.system)
                        && eq(c.mes_example, fields.mesExamples);
                });
                if (matches.length === 1) picked.push(normalizeOwnerCharacter(matches[0]));
            } catch { /* optional context fallback */ }
        }
    }
    if (!picked.length && characters.length === 1) picked.push(normalizeOwnerCharacter(characters[0]));
    let personaDescription = '';
    try {
        personaDescription = String(st.power_user?.persona_description ?? ctx?.powerUserSettings?.persona_description ?? '').trim();
    } catch { /* optional */ }
    return {
        characters: picked,
        primary: picked[0] || { name: '角色', description: '', creator_notes: '', first_mes: '', tags: [], alternate_greetings: [], data: {} },
        playerName: getPlayerName(),
        personaDescription,
        isGroup: !!ctx?.groupId,
        hasActiveChat,
        coreCastCount: picked.length || 1,
    };
}

function normalizeWorldEntry(e) {
    return {
        uid: e.uid,
        world: e.world ?? '',
        comment: e.comment ?? e.title ?? e.name ?? '',
        key: Array.isArray(e.key) ? e.key : (e.key ? [e.key] : []),
        keysecondary: Array.isArray(e.keysecondary) ? e.keysecondary : (e.keysecondary ? [e.keysecondary] : []),
        content: String(e.content ?? ''),
        constant: e.constant === true,
        disable: e.disable === true,
        order: e.order,
        position: e.position,
        depth: e.depth,
        probability: e.probability,
        selective: e.selective,
        group: e.group,
        vectorized: e.vectorized,
        excludeRecursion: e.excludeRecursion,
        preventRecursion: e.preventRecursion,
    };
}

/** Enabled + disabled entries of all active worlds, with full text and metadata. */
export async function readWorldEntries() {
    try {
        if (typeof wi.getSortedEntries === 'function') {
            const entries = await wi.getSortedEntries();
            if (Array.isArray(entries)) return entries.map(normalizeWorldEntry);
        }
    } catch (e) {
        console.warn('[AutoDirector] getSortedEntries failed; trying fallback', e);
    }
    // Fallback: load active worlds directly.
    try {
        const names = new Set();
        const selected = wi.selected_world_info || st.selected_world_info || [];
        for (const n of selected) names.add(n);
        const ctx = getContext();
        const ch = ctx?.characters?.[ctx?.characterId];
        const charWorld = ch?.data?.extensions?.world;
        if (charWorld) names.add(charWorld);
        const chatWorld = st.chat_metadata?.world_info;
        if (chatWorld) names.add(chatWorld);
        const out = [];
        if (typeof wi.loadWorldInfo === 'function') {
            for (const name of names) {
                const data = await wi.loadWorldInfo(name);
                for (const e of Object.values(data?.entries || {})) out.push(normalizeWorldEntry({ ...e, world: name }));
            }
        }
        return out;
    } catch (e) {
        console.warn('[AutoDirector] worldbook fallback failed', e);
        return [];
    }
}

export function getExtensionPrompts() {
    try {
        const prompts = st.extension_prompts || getContext()?.extensionPrompts || {};
        return Object.entries(prompts)
            .filter(([key, item]) => key !== PROMPT_KEY && item && String(item.value ?? '').trim())
            .map(([key, item]) => ({
                key,
                value: String(item.value ?? ''),
                position: item.position,
                depth: item.depth,
                scan: item.scan === true,
            }));
    } catch {
        return [];
    }
}

/* ------------------------------------------------------------------ */
/* LLM calls                                                           */
/* ------------------------------------------------------------------ */

const PURPOSE_MIN_TOKENS = Object.freeze({
    combined: 0,
    chunk: 900,
    director: 900,
    events: 1200,
    replan: 1800,
    spine: 6000,
    taste: 1000,
    profile: 1100,
    roadmap: 700,
});

export function normalizeChatCompletionsUrl(baseUrl) {
    let s = String(baseUrl ?? '').trim().replace(/\/+$/, '');
    if (!s) return '';
    if (/\/chat\/completions$/i.test(s)) return s;
    if (/\/v\d+(?:\.\d+)?$/i.test(s)) return `${s}/chat/completions`;
    try {
        const u = new URL(s);
        if (!u.pathname || u.pathname === '/') return `${s}/v1/chat/completions`;
    } catch {
        // leave for validation below
    }
    return `${s}/chat/completions`;
}

function applyThinkingControls(body, api) {
    if (!api.disableThinking) return;
    const url = String(api.baseUrl || '').toLowerCase();
    const model = String(api.model || '').toLowerCase();
    if (url.includes('deepseek') || model.includes('deepseek') || url.includes('volces') || model.includes('doubao')) {
        body.thinking = { type: 'disabled' };
    } else if (url.includes('dashscope') || url.includes('aliyuncs') || url.includes('siliconflow') || model.includes('qwen')) {
        body.enable_thinking = false;
    } else if (url.includes('openrouter')) {
        body.reasoning = { exclude: true };
    }
    // Unknown OpenAI-compatible providers: do not send provider-specific fields
    // that could produce a 400. Users can disable thinking in the model name or gateway.
}

function contentFromMessageResponse(data) {
    const choice = data?.choices?.[0];
    const content = choice?.message?.content ?? choice?.text ?? data?.message?.content ?? '';
    if (Array.isArray(content)) return content.map((p) => (typeof p === 'string' ? p : (p?.text ?? ''))).join('');
    return typeof content === 'string' ? content : '';
}

function contentFromDelta(delta) {
    if (!delta) return '';
    const c = delta.content ?? delta.text ?? '';
    if (Array.isArray(c)) return c.map((p) => (typeof p === 'string' ? p : (p?.text ?? ''))).join('');
    return typeof c === 'string' ? c : '';
}

function reasoningFromMessageResponse(data) {
    const choice = data?.choices?.[0];
    const message = choice?.message || data?.message || {};
    const candidates = [
        message.reasoning_content, message.reasoning, message.reasoning_text,
        choice?.reasoning_content, data?.reasoning_content, data?.reasoning,
    ];
    for (const c of candidates) {
        if (typeof c === 'string' && c.trim()) return c;
        if (Array.isArray(c)) {
            const joined = c.map((p) => (typeof p === 'string' ? p : (p?.text ?? ''))).join('');
            if (joined.trim()) return joined;
        }
    }
    return '';
}

function reasoningFromDelta(delta) {
    if (!delta) return '';
    const c = delta.reasoning_content ?? delta.reasoning ?? delta.reasoning_text ?? '';
    if (Array.isArray(c)) return c.map((p) => (typeof p === 'string' ? p : (p?.text ?? ''))).join('');
    return typeof c === 'string' ? c : '';
}

function emptyContentError(reasoning = '') {
    const err = new Error(reasoning.trim()
        ? '接口返回了推理内容，但没有最终正文（模型可能把最大输出都用于思考；请关闭思考或调大最大字数）'
        : '响应中没有正文内容');
    err.name = 'BadResponse';
    err.hasReasoning = !!reasoning.trim();
    err.reasoningPreview = reasoning.slice(0, 200);
    return err;
}

function truncatedResponseError() {
    const err = new Error('模型输出达到最大字数上限，JSON 可能被截断；请增大最大字数或精简输入');
    err.name = 'TruncatedResponse';
    err.code = 'LENGTH';
    return err;
}

function timeoutError(timeoutMs) {
    const err = new Error('请求超时');
    err.name = 'TimeoutError';
    err.code = 'ETIMEDOUT';
    err.timeoutMs = Number(timeoutMs) || 0;
    return err;
}

async function requestChatCompletion({ api, systemPrompt, prompt, maxTokens, signal = null }) {
    const url = normalizeChatCompletionsUrl(api.baseUrl);
    if (!url) throw Object.assign(new Error('未填写 Base URL'), { code: 'CONFIG' });
    if (!api.model) throw Object.assign(new Error('未填写模型名'), { code: 'CONFIG' });
    let parsed;
    try {
        parsed = new URL(url);
        if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('protocol');
    } catch {
        throw Object.assign(new Error('Base URL 不是合法的 http(s) 地址'), { code: 'CONFIG' });
    }

    const controller = new AbortController();
    let timedOut = false;
    const timeoutMs = Math.max(3000, Number(api.timeoutMs) || 30000);
    const timer = setTimeout(() => {
        timedOut = true;
        try { controller.abort(); } catch { /* noop */ }
    }, timeoutMs);
    const onAbort = () => { try { controller.abort(); } catch { /* noop */ } };
    if (signal) {
        if (signal.aborted) controller.abort();
        else signal.addEventListener('abort', onAbort, { once: true });
    }

    const messages = [];
    if (systemPrompt) messages.push({ role: 'system', content: String(systemPrompt) });
    messages.push({ role: 'user', content: String(prompt ?? '') });
    const body = {
        model: api.model,
        messages,
        max_tokens: Math.max(16, Number(maxTokens) || 800),
        temperature: 0.65,
        stream: api.streaming === true,
    };
    applyThinkingControls(body, api);

    try {
        const headers = { 'Content-Type': 'application/json' };
        if (api.apiKey) headers.Authorization = `Bearer ${api.apiKey}`;
        let response;
        try {
            response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal });
        } catch (e) {
            if (timedOut) throw timeoutError(timeoutMs);
            if (controller.signal.aborted) {
                const err = new Error('请求已取消。');
                err.name = 'AbortError';
                throw err;
            }
            const err = new Error('CORS_OR_NETWORK');
            err.code = 'CORS_OR_NETWORK';
            err.cause = e;
            throw err;
        }
        if (!response.ok) {
            let text = '';
            try { text = await response.text(); } catch { /* noop */ }
            const err = new Error(`HTTP ${response.status}`);
            err.name = 'HttpError';
            err.status = response.status;
            err.body = text.slice(0, 800);
            throw err;
        }
        const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
        if (body.stream && contentType.includes('text/event-stream') && response.body?.getReader) {
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let content = '';
            let reasoning = '';
            let finishReason = '';
            let sawData = false;
            const consumeLine = (line) => {
                const trimmed = line.trim();
                if (!trimmed.startsWith('data:')) return false;
                const payload = trimmed.slice(5).trim();
                if (!payload) return false;
                if (payload === '[DONE]') return true;
                sawData = true;
                let chunk;
                try { chunk = JSON.parse(payload); } catch { return false; }
                if (chunk?.error) {
                    const err = new Error(chunk.error.message || 'stream error');
                    err.name = 'StreamError';
                    err.body = JSON.stringify(chunk.error).slice(0, 800);
                    throw err;
                }
                content += contentFromDelta(chunk?.choices?.[0]?.delta) || contentFromDelta(chunk?.choices?.[0]?.message);
                reasoning += reasoningFromDelta(chunk?.choices?.[0]?.delta) || reasoningFromDelta(chunk?.choices?.[0]?.message);
                if (chunk?.choices?.[0]?.finish_reason) finishReason = chunk.choices[0].finish_reason;
                return false;
            };
            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split(/\r?\n/);
                buffer = lines.pop() || '';
                for (const line of lines) {
                    if (consumeLine(line)) {
                        if (finishReason === 'length') throw truncatedResponseError();
                        return content.trim();
                    }
                }
            }
            if (buffer.trim()) consumeLine(buffer);
            if (!sawData) {
                // A proxy may ignore stream=true and return one JSON body.
                try {
                    const fallback = JSON.parse(buffer.trim());
                    const text = contentFromMessageResponse(fallback);
                    if (text) return text.trim();
                } catch { /* noop */ }
            }
            if (finishReason === 'length') throw truncatedResponseError();
            if (!content.trim()) throw emptyContentError(reasoning);
            return content.trim();
        }
        const data = await response.json();
        if (data?.error) {
            const err = new Error(data.error.message || '接口返回 error');
            err.name = 'ApiError';
            err.body = JSON.stringify(data.error).slice(0, 800);
            throw err;
        }
        if (data?.choices?.[0]?.finish_reason === 'length' || data?.finish_reason === 'length') {
            throw truncatedResponseError();
        }
        const text = contentFromMessageResponse(data);
        if (!text.trim()) throw emptyContentError(reasoningFromMessageResponse(data));
        return text.trim();
    } catch (e) {
        if (timedOut) throw timeoutError();
        if (e?.name === 'AbortError' || controller.signal.aborted) {
            const err = new Error('请求已取消。');
            err.name = 'AbortError';
            throw err;
        }
        throw e;
    } finally {
        clearTimeout(timer);
        if (signal) {
            try { signal.removeEventListener('abort', onAbort); } catch { /* noop */ }
        }
    }
}

function raceWithAbort(promise, signal) {
    if (!signal) return promise;
    if (signal.aborted) {
        Promise.resolve(promise).catch(() => {});
        const err = new Error('aborted');
        err.name = 'AbortError';
        return Promise.reject(err);
    }
    return new Promise((resolve, reject) => {
        let done = false;
        const onAbort = () => {
            if (done) return;
            done = true;
            Promise.resolve(promise).catch(() => {});
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
        };
        signal.addEventListener('abort', onAbort, { once: true });
        Promise.resolve(promise).then((v) => {
            if (done) return;
            done = true;
            try { signal.removeEventListener('abort', onAbort); } catch { /* noop */ }
            resolve(v);
        }, (e) => {
            if (done) return;
            done = true;
            try { signal.removeEventListener('abort', onAbort); } catch { /* noop */ }
            reject(e);
        });
    });
}

/* ------------------------------------------------------------------ */
/* Optional ST-BaiBai-Book public API v1 (read-only integration)       */
/* ------------------------------------------------------------------ */

/** Subscribe to BaiBaiBook public change notifications (read-only). */
export function subscribeBaiBaiBook(onChange) {
    const notify = () => { try { onChange?.(); } catch { /* optional */ } };
    try {
        const api = globalThis.STBaiBaiBook;
        if (api && api.apiVersion === 1 && typeof api.subscribe === 'function') {
            const off = api.subscribe(notify);
            return typeof off === 'function' ? off : () => {};
        }
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            window.addEventListener('st-baibai-book:changed', notify);
            window.addEventListener('st-baibai-book:ready', notify);
            return () => {
                window.removeEventListener('st-baibai-book:changed', notify);
                window.removeEventListener('st-baibai-book:ready', notify);
            };
        }
    } catch { /* optional plugin */ }
    return () => {};
}

export function getBaiBaiBookContext({ before = null, withHistory = true } = {}) {
    try {
        const api = globalThis.STBaiBaiBook;
        if (!api || api.apiVersion !== 1 || typeof api.getSnapshot !== 'function') return null;
        const snapshot = api.getSnapshot();
        let history = null;
        if (withHistory && typeof api.getHistory === 'function') {
            history = Number.isInteger(before) ? api.getHistory({ before }) : api.getHistory();
        }
        // Public API may report gaps for the newest not-yet-summarised AI floors.
        // Fill only those gaps from the same public API's getFloor(), never from
        // BaiBaiBook internals, so callers can still avoid rereading whole chat.
        const missingSet = new Set([
            ...(snapshot?.coverage?.missingAiFloors || []),
            ...(history?.coverage?.missingAiFloors || []),
        ]);
        const missingFloors = [];
        const maxGap = 20;
        if (withHistory && missingSet.size && typeof api.getFloor === 'function') {
            for (const rawFloor of [...missingSet].slice(0, maxGap)) {
                const floor = Number(rawFloor);
                if (!Number.isInteger(floor) || floor < 0) continue;
                try {
                    const data = api.getFloor(floor);
                    if (!data || data.omitted) continue;
                    const body = String(data.body || '').trim();
                    if (body) missingFloors.push({ floor, role: data.role || 'assistant', body: body.slice(0, 4000) });
                } catch { /* individually missing floor stays missing */ }
            }
        }
        return {
            apiVersion: api.apiVersion,
            pluginVersion: api.pluginVersion || '',
            capabilities: api.capabilities || null,
            snapshot,
            history,
            missingRequested: missingSet.size,
            missingFloors,
        };
    } catch (e) {
        console.debug('[AutoDirector] BaiBaiBook public API unavailable', e?.message || e);
        return null;
    }
}

/* ------------------------------------------------------------------ */
/* Host-managed Git update (TauriTavern / SillyTavern extension APIs)  */
/* ------------------------------------------------------------------ */

async function resolveExtensionScope(name = 'auto-director') {
    if (typeof fetch !== 'function') return null;
    try {
        const res = await fetch('/api/extensions/discover', { cache: 'no-store' });
        if (!res.ok) return null;
        const list = await res.json();
        const entry = Array.isArray(list) ? list.find((x) => x && x.name === `third-party/${name}`) : null;
        if (!entry) return { supported: false, reason: 'not-discovered' };
        return { supported: true, global: entry.type === 'global', type: entry.type };
    } catch {
        return null;
    }
}

function extensionHeaders() {
    try {
        const ctx = getContext();
        const headers = typeof ctx?.getRequestHeaders === 'function' ? ctx.getRequestHeaders() : {};
        return { 'Content-Type': 'application/json', ...(headers || {}) };
    } catch {
        return { 'Content-Type': 'application/json' };
    }
}

export async function getExtensionGitState(name = 'auto-director') {
    const scope = await resolveExtensionScope(name);
    if (!scope?.supported) return scope;
    try {
        const res = await fetch('/api/extensions/version', {
            method: 'POST', headers: extensionHeaders(),
            body: JSON.stringify({ extensionName: name, global: scope.global }),
        });
        if (!res.ok) return { supported: false, reason: `http-${res.status}` };
        const data = await res.json();
        return { supported: true, global: scope.global, ...(data || {}) };
    } catch {
        return { supported: false, reason: 'network' };
    }
}

export async function updateExtensionViaHost(name = 'auto-director') {
    const scope = await resolveExtensionScope(name);
    if (!scope?.supported) throw Object.assign(new Error('当前安装不是可更新的 Git 扩展'), { code: 'NO_GIT' });
    const res = await fetch('/api/extensions/update', {
        method: 'POST', headers: extensionHeaders(),
        body: JSON.stringify({ extensionName: name, global: scope.global }),
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* noop */ }
    if (!res.ok) {
        throw Object.assign(new Error(data?.error || data?.message || text || `HTTP ${res.status}`), { status: res.status });
    }
    return data || {};
}

function minTokensFor(api, purpose, minTokens) {
    const base = Math.max(100, Number(api.maxTokens) || 800);
    const floor = Math.max(Number(PURPOSE_MIN_TOKENS[purpose] || 0), Number(minTokens) || 0);
    return Math.max(base, floor);
}

/**
 * AutoDirector LLM entry: ALWAYS its own configured OpenAI-compatible API.
 * No fallback to the SillyTavern main API. Missing config throws a config error
 * which the caller absorbs; the front-stage chat remains untouched.
 */
export async function callLLM({
    systemPrompt = '', prompt = '', settings = null, signal = null, purpose = 'combined', minTokens = 0, timeoutMs = null,
} = {}) {
    const api = { ...(settings?.api || {}) };
    if (Number(timeoutMs) > 0) api.timeoutMs = Number(timeoutMs);
    const baseUrl = String(api.baseUrl || '').trim();
    const model = String(api.model || '').trim();
    if (!baseUrl || !model) {
        const err = new Error('AutoDirector 尚未配置自己的 API：请在“设置”里填写 Base URL、API Key（本地可留空）和 Model');
        err.name = 'ApiConfig';
        err.code = 'CONFIG';
        throw err;
    }
    const maxTokens = minTokensFor(api, purpose, minTokens);
    // Deliberately NO fallback to the SillyTavern main API: AutoDirector only
    // uses its own configured OpenAI-compatible endpoint.
    return requestChatCompletion({ api, systemPrompt, prompt, maxTokens, signal });
}

function classifyFetchFailure(error) {
    if (error?.code === 'CONFIG') return { ok: false, kind: 'config', message: error.message };
    if (error?.name === 'TimeoutError' || error?.code === 'ETIMEDOUT') {
        return { ok: false, kind: 'timeout', message: '在超时时间内没有收到响应。可尝试增大 timeoutMs，或为慢速代理开启 streaming。' };
    }
    if (error?.code === 'CORS_OR_NETWORK') {
        return {
            ok: false, kind: 'cors',
            message: '浏览器没有拿到任何 HTTP 响应：最常见是 CORS 跨域被拦截（或网络不可达），不是 Key 本身报错。Key/URL/模型错误通常会返回 401/403/404/400 等 HTTP 响应。排查：确认 Base URL 是 https，且服务允许从浏览器域名跨域；必要时改用允许 CORS 的中转/自建反代，再点测试。',
        };
    }
    if (error?.status) {
        const status = error.status;
        const body = String(error.body || '').replace(/\s+/g, ' ').slice(0, 260);
        if (status === 401 || status === 403) return { ok: false, kind: 'auth', status, message: `Key 无效、过期或没有该模型的权限（HTTP ${status}）。${body ? `服务端：${body}` : ''}` };
        if (status === 404) return { ok: false, kind: 'not_found', status, message: `接口地址或模型名不存在（HTTP 404）。检查 Base URL 是否需要 /v1，以及模型名是否拼写正确。${body ? `服务端：${body}` : ''}` };
        if (status === 429) return { ok: false, kind: 'rate_limit', status, message: '请求被限流（HTTP 429）。稍后再试，或换用不限流的通道。' };
        if (status >= 500) return { ok: false, kind: 'server', status, message: `上游服务错误（HTTP ${status}）。这是服务端/中转站问题，不是本地扩展阻塞。${body ? `服务端：${body}` : ''}` };
        return { ok: false, kind: 'http', status, message: `请求被拒绝（HTTP ${status}）。常见原因是模型名、Base URL 或请求参数（如 disableThinking 在未知中转站不被支持）不匹配。${body ? `服务端：${body}` : ''}` };
    }
    if (error?.name === 'TruncatedResponse') return { ok: false, kind: 'truncated', message: error.message };
    if (error?.name === 'BadResponse' || error?.name === 'StreamError') return { ok: false, kind: 'response', message: `接口返回了无法使用的内容：${error.message}` };
    return { ok: false, kind: 'unknown', message: `测试失败：${error?.message || '未知错误'}` };
}

/** One-click connectivity test with explicit CORS vs Key/URL/model distinction. */
export async function testSecondaryConnection(apiRaw = {}) {
    const api = {
        baseUrl: String(apiRaw.baseUrl || '').trim(),
        apiKey: String(apiRaw.apiKey || '').trim(),
        model: String(apiRaw.model || '').trim(),
        maxTokens: 512,
        disableThinking: apiRaw.disableThinking !== false,
        timeoutMs: Math.min(20000, Math.max(3000, Number(apiRaw.timeoutMs) || 30000)),
        streaming: false,
    };
    if (!api.baseUrl || !api.model) {
        return { ok: false, kind: 'config', message: '请先填写 Base URL 与 Model。' };
    }
    const started = Date.now();
    const ask = (maxTokens) => requestChatCompletion({
        api,
        systemPrompt: '',
        prompt: '只回复两个字母：OK',
        maxTokens,
    });
    try {
        let text;
        try {
            // Reasoning models need room for reasoning + final content. A 16-token
            // test cap made them return only reasoning_content and falsely fail.
            text = await ask(512);
        } catch (firstError) {
            if (!firstError?.hasReasoning) throw firstError;
            text = await ask(1024);
        }
        return { ok: true, kind: 'ok', latencyMs: Date.now() - started, message: `连通成功（HTTP 200，${Date.now() - started}ms）。模型回复：${text.slice(0, 40)}` };
    } catch (e) {
        const result = classifyFetchFailure(e);
        return { ...result, latencyMs: Date.now() - started };
    }
}

/* ------------------------------------------------------------------ */
/* Auto-play trigger                                                   */
/* ------------------------------------------------------------------ */

/**
 * Trigger the next regular foreground generation without adding a fake user
 * message. Current ST supports automatic_trigger:true on Generate('normal').
 * The controller gates this by draft/busy/stop/maxAutoTurns.
 */
export function triggerNextRound() {
    try {
        if (isGenerating()) return false;
        const fn = typeof st.Generate === 'function' ? st.Generate : getContext()?.generate;
        if (typeof fn !== 'function') return false;
        Promise.resolve(fn('normal', { automatic_trigger: true })).catch((e) => {
            console.warn('[AutoDirector] auto-play generation failed', e);
        });
        return true;
    } catch (e) {
        console.warn('[AutoDirector] triggerNextRound failed', e);
        return false;
    }
}

