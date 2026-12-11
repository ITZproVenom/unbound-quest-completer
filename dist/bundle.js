'use strict';
const api = require('@unbound-app/api');

const { flux, toasts } = api;
const LOG = '[QuestCompleter]';
let session = null;
function log(message, error) {
    const sink = typeof logger !== 'undefined' ? logger : (api.logger || console);
    try {
        if (error) sink.warn(LOG + ' ' + message + ': ' + (error.message || String(error)));
        else sink.log(LOG + ' ' + message);
    } catch (_) {}
}
function say(state, message) {
    if (session !== state || state.lastMessage === message) return;
    state.lastMessage = message;
    log(message);
    try {
        const show = toasts && (toasts.show || toasts.toast);
        if (typeof show === 'function') show.call(toasts, { title: 'Quest Completer', content: message, duration: 6000 });
        else log('Toast API unavailable');
    } catch (error) { log('Toast failed', error); }
}
function getStore() {
    for (const name of ['Quest', 'Quests']) {
        try {
            const store = flux.getStore(name, { lazy: false });
            if (store && (store.quests != null || typeof store.getQuests === 'function')) return store;
        } catch (_) {}
    }
    return null;
}
function readQuests(store) {
    if (!store) return [];
    const data = typeof store.getQuests === 'function' ? store.getQuests() : store.quests;
    const list = Array.isArray(data) ? data : data instanceof Map ? Array.from(data.values()) :
        data && typeof data === 'object' ? Object.values(data) : [];
    return list.filter(q => q && typeof q.id === 'string');
}
function eligible(q) {
    const now = Date.now();
    return !q.preview && !q.userStatus?.enrolledAt && !q.userStatus?.completedAt &&
        !q.userStatus?.claimedAt && (!q.config?.expiresAt || Date.parse(q.config.expiresAt) > now) &&
        (!q.config?.startsAt || Date.parse(q.config.startsAt) <= now);
}
function schedule(state, delay) {
    if (session !== state) return;
    state.timer = setTimeout(() => { state.timer = null; void cycle(state); }, delay);
}
async function cycle(state) {
    if (session !== state) return;
    try {
        const store = getStore();
        if (!store) {
            say(state, 'Quest store unavailable. Open Discord Quests and check again.');
            return;
        }
        const quests = readQuests(store);
        const now = Date.now();
        let confirmed = 0;
        for (const [id, at] of state.pending) {
            const q = quests.find(item => item.id === id);
            if (q?.userStatus?.enrolledAt) { confirmed++; state.pending.delete(id); }
            else if (now - at >= 120000) state.pending.delete(id);
        }
        if (confirmed) say(state, 'Discord confirmed enrollment for ' + confirmed + ' quest(s).');
        const available = quests.filter(q => eligible(q) && !state.pending.has(q.id));
        if (!available.length) {
            if (!confirmed) say(state, state.pending.size ? 'Waiting for Discord to confirm enrollment.' :
                'No new enrollable quests (' + quests.length + ' total).');
            return;
        }
        let requested = 0;
        for (let i = 0; i < Math.min(available.length, 10); i++) {
            if (session !== state) return;
            const q = available[i];
            state.pending.set(q.id, Date.now());
            try {
                await flux.dispatch({ type: 'QUESTS_ENROLL_BEGIN', payload: {
                    questId: q.id, questContent: 1, questContentCTA: 'quest_tile',
                    sourceQuestContent: 1, questContentPosition: i, questContentRowIndex: Math.floor(i / 3)
                } });
                if (session !== state) return;
                requested++;
            } catch (error) {
                if (session !== state) return;
                log('Enrollment request failed for ' + q.id, error);
            }
        }
        if (session === state) say(state, requested ? 'Requested enrollment for ' + requested +
            ' quest(s); awaiting confirmation.' : 'Enrollment requests failed; see plugin log.');
    } catch (error) {
        if (session === state) { log('Quest scan failed', error); say(state, 'Quest scan failed; see plugin log.'); }
    } finally {
        schedule(state, 30000);
    }
}
function start() {
    if (session) return;
    const state = { timer: null, pending: new Map(), lastMessage: '' };
    session = state;
    say(state, 'Loaded v1.1.1. Open Discord Quests to refresh available quests.');
    schedule(state, 1000);
}
function stop() {
    const state = session;
    session = null;
    if (state && state.timer !== null) clearTimeout(state.timer);
    if (state) state.pending.clear();
}

exports.start = start;
exports.stop = stop;
