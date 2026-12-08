'use strict';

var api = require('@unbound-app/api');

let isRunning = false;
let intervalId = null;
let lastError = null;
let lastResult = null;
function log(msg) {
    try {
        api.logger.log('[QuestCompleter] ' + msg);
    }
    catch { }
}
function err(msg, e) {
    try {
        api.logger.error('[QuestCompleter] ' + msg, e);
    }
    catch { }
    lastError = msg;
}
async function restGet(url) {
    return api.RestAPI.get({ url });
}
async function restPost(url, body) {
    return api.RestAPI.post({ url, body });
}
async function completeQuest(questId, quest) {
    log(`Processing quest: ${questId}`);
    // Check if already completed
    if (quest.completedAt) {
        log(`Quest ${questId} already completed`);
        return;
    }
    // Try to enroll first
    try {
        await restPost(`/quests/${questId}/enroll`);
        log(`Enrolled in quest ${questId}`);
    }
    catch { /* already enrolled or not needed */ }
    // Get quest config for task type
    const config = quest.config ?? {};
    const taskConfig = config.taskConfigV2 ?? config.taskConfig ?? {};
    const taskTypes = Object.keys(taskConfig);
    log(`Quest ${questId} task types: ${taskTypes.join(', ')}`);
    for (const taskType of taskTypes) {
        const task = taskConfig[taskType];
        log(`Task ${taskType}: ${JSON.stringify(task).slice(0, 200)}`);
        try {
            switch (taskType) {
                case 'WATCH_VIDEO':
                case 'WATCH_VIDEO_ON_MOBILE': {
                    const target = task?.target ?? 1;
                    await restPost(`/quests/${questId}/video-progress`, { progress: target, completed: true });
                    log(`Video progress reported for ${questId}`);
                    break;
                }
                case 'PLAY_ACTIVITY':
                case 'PLAY_ON_DESKTOP':
                case 'PLAY_ON_DESKTOP_V2': {
                    await restPost(`/quests/${questId}/activity`, { questId, terminal: true });
                    log(`Activity completed for ${questId}`);
                    break;
                }
                case 'PLAY_ON_XBOX':
                case 'PLAY_ON_PLAYSTATION': {
                    log(`Skipping console quest ${questId} (requires linked account)`);
                    break;
                }
                case 'STREAM_ON_DESKTOP': {
                    log(`Skipping stream quest ${questId} (requires active stream)`);
                    break;
                }
                case 'ACHIEVEMENT_IN_ACTIVITY':
                case 'ACHIEVEMENT_IN_GAME': {
                    log(`Skipping achievement quest ${questId} (server-side)`);
                    break;
                }
                default: {
                    await restPost(`/quests/${questId}/complete`, { taskType });
                    log(`Generic completion for ${questId}/${taskType}`);
                    break;
                }
            }
        }
        catch (e) {
            log(`Task ${taskType} failed for ${questId}: ${e}`);
        }
    }
    // Try claiming reward
    try {
        await restPost(`/quests/${questId}/claim-reward`);
        log(`Reward claimed for ${questId}`);
    }
    catch { }
}
async function processQuests() {
    if (!isRunning)
        return;
    try {
        log('processQuests() called');
        // Fetch quests via REST API
        let quests = [];
        try {
            const res = await restGet('/quests/@me');
            log(`Fetched quests: ${JSON.stringify(res)?.slice(0, 500)}`);
            if (res && Array.isArray(res))
                quests = res;
            else if (res && res.quests && Array.isArray(res.quests))
                quests = res.quests;
        }
        catch (e) {
            log(`REST /quests/@me failed: ${e}`);
            return;
        }
        log(`Found ${quests.length} quests`);
        for (const q of quests) {
            try {
                await completeQuest(q.id, q);
            }
            catch (e) {
                err(`Failed to process quest ${q.id}`, e);
            }
        }
        lastResult = `Processed ${quests.length} quests`;
        log(lastResult);
    }
    catch (e) {
        err('processQuests failed', e);
    }
}
function start() {
    try {
        if (isRunning)
            return;
        isRunning = true;
        log('===== STARTING QUEST COMPLETER v1.0.2 =====');
        log('Using REST API only (no metro module lookups)');
        const s = __settings || {};
        log(`Settings: enabled=${s.enabled} autoComplete=${s.autoComplete} autoClaim=${s.autoClaim} debug=${s.debug}`);
        // Start loop
        const intervalMs = s.debug ? 30000 : 300000;
        log(`Starting quest loop (interval: ${intervalMs}ms)`);
        intervalId = setInterval(() => {
            if (!isRunning)
                return;
            processQuests().catch(e => err('Loop error', e));
        }, intervalMs);
        // Immediate attempt
        setTimeout(() => {
            try {
                processQuests();
            }
            catch (e) {
                err('Initial processQuests failed', e);
            }
        }, 3000);
        log('Startup complete - plugin is running');
    }
    catch (e) {
        isRunning = false;
        err('start() threw', e);
        throw e;
    }
}
function stop() {
    try {
        isRunning = false;
        if (intervalId) {
            clearInterval(intervalId);
            intervalId = null;
        }
        log('Stopped');
    }
    catch (e) {
        err('stop() threw', e);
    }
}
function selfTest() {
    const s = __settings || {};
    return {
        running: isRunning,
        lastError,
        lastResult,
        hasSettings: !!__settings,
        debug: s.debug,
    };
}

exports.selfTest = selfTest;
exports.start = start;
exports.stop = stop;
