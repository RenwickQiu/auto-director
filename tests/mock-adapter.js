const state = globalThis.__autoDirectorMock || (globalThis.__autoDirectorMock = defaultState());
function defaultState() {
    return {
        settings: {}, cold: {}, chat: [], chatId: 'mock-chat', cardStoreId: 0, cardTaste: null, cardProfile: null,
        cardTastes: {}, cardProfiles: {},
        characters: { primary: {}, characters: [], coreCastCount: 1, playerName: '你' }, worldEntries: [],
        calls: [], actorPrompt: '', snapshots: [], llmHandler: null, testResult: { ok: true, message: 'ok' },
        generating: false, inputText: '', strategy: null, capabilities: { generateRaw: true, generateQuietPrompt: true },
        coldWrites: 0, chatPersists: 0, settingsPersists: 0, feedbackHook: null,
        gitState: { supported: false, reason: 'not-discovered' }, updateResult: { isUpToDate: false, shortCommitHash: 'mock1234' }, updateCalls: 0, baiBai: null,
    };
}
export function __resetMock(init = {}) {
    Object.assign(state, defaultState());
    const { settings, characters, ...rest } = init;
    Object.assign(state, rest);
    if (settings) state.settings = JSON.parse(JSON.stringify(settings));
    if (characters) state.characters = JSON.parse(JSON.stringify(characters));
    globalThis.__autoDirectorMock = state;
    return state;
}
export function __getMock() { return state; }
export const capabilities = state.capabilities;
export function getChat() { return state.chat; }
export function getChatId() { return state.chatId; }
export function getEvents() { return null; }
export function getEventSource() { return null; }
export function readChatCold() { return JSON.parse(JSON.stringify(state.cold)); }
export function writeChatCold(cold) { state.cold = JSON.parse(JSON.stringify(cold)); state.coldWrites++; return true; }
export function readGlobalSettings() { return JSON.parse(JSON.stringify(state.settings)); }
export function writeGlobalSettings(settings) { state.settings = JSON.parse(JSON.stringify(settings)); return true; }
export function readCharacterCards() { return JSON.parse(JSON.stringify(state.characters)); }
export function readWorldEntries() { return Promise.resolve(JSON.parse(JSON.stringify(state.worldEntries))); }
export function getCardStoreId() { return state.cardStoreId; }
export function readCardTaste() { return state.cardTaste ? JSON.parse(JSON.stringify(state.cardTaste)) : null; }
export function readCardProfile() { return state.cardProfile ? JSON.parse(JSON.stringify(state.cardProfile)) : null; }
export function writeCardTasteFor(id, taste) {
    state.cardTastes[id] = JSON.parse(JSON.stringify(taste));
    if (id === state.cardStoreId) state.cardTaste = JSON.parse(JSON.stringify(taste));
    return 'card';
}
export function writeCardProfileFor(id, profile) {
    state.cardProfiles[id] = JSON.parse(JSON.stringify(profile));
    if (id === state.cardStoreId) state.cardProfile = JSON.parse(JSON.stringify(profile));
    return 'card';
}
export function writeSnapshotAt(floor, snapshot) {
    const index = Number(floor);
    if (!Number.isInteger(index) || index < 0 || index >= state.chat.length) return false;
    const msg = state.chat[index];
    if (!msg.extra) msg.extra = {};
    msg.extra.autoDirector = JSON.parse(JSON.stringify(snapshot));
    if (!msg.swipe_info) msg.swipe_info = [];
    const id = Number.isInteger(msg.swipe_id) ? msg.swipe_id : 0;
    if (!msg.swipe_info[id]) msg.swipe_info[id] = {};
    if (!msg.swipe_info[id].extra) msg.swipe_info[id].extra = {};
    msg.swipe_info[id].extra.autoDirector = JSON.parse(JSON.stringify(snapshot));
    state.snapshots.push({ floor: index, snapshot: JSON.parse(JSON.stringify(snapshot)) });
    return true;
}
export function getStorageStats() {
    return { hotFloors: state.chat.filter((m) => m.extra?.autoDirector).length, hotCopies: 0, hotBytes: 0, coldBytes: 0 };
}
export function setActorPrompt(text) { state.actorPrompt = String(text || ''); return true; }
export function clearActorPrompt() { state.actorPrompt = ''; return true; }
export function decorateRollTags() { return true; }
export function registerFloorFeedback(hooks) { state.feedbackHook = hooks; return () => {}; }
export function persistChat() { state.chatPersists++; return Promise.resolve(true); }
export function persistSettings() { state.settingsPersists++; return Promise.resolve(true); }
export function isGenerating() { return state.generating; }
export function getInputText() { return state.inputText; }
export function setInputText(text) { state.inputText = String(text || ''); return true; }
export function hasInputDraft() { return false; }
export function triggerNextRound() { state.triggered = (state.triggered || 0) + 1; return true; }
export function testSecondaryConnection() { return Promise.resolve(state.testResult); }
export function getExtensionGitState() { return Promise.resolve(state.gitState); }
export function updateExtensionViaHost() { state.updateCalls++; return Promise.resolve(state.updateResult); }
export function getBaiBaiBookContext() { return state.baiBai || null; }
export async function callLLM(req = {}) {
    state.calls.push({ purpose: req.purpose || '', prompt: req.prompt || '', systemPrompt: req.systemPrompt || '' });
    if (typeof state.llmHandler === 'function') return state.llmHandler(req);
    if (state.llmHandler && typeof state.llmHandler[req.purpose] === 'function') return state.llmHandler[req.purpose](req);
    throw Object.assign(new Error('mock LLM handler missing for ' + req.purpose), { code: 'CONFIG' });
}
