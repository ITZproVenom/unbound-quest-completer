import { flux, logger, toasts } from '@unbound-app/api';

const LOG = '[QuestCompleter]';

let timer: any = null;
let running = false;
let booted = false;
let lastToastAt = 0;

function log(msg: string) {
	try {
		logger.log(LOG + ' ' + msg);
	} catch {
		/* noop */
	}
}

function logErr(msg: string, err: any) {
	try {
		logger.warn(LOG + ' ' + msg + ': ' + (err?.message ?? String(err)));
	} catch {
		/* noop */
	}
}

/** Visible toast so we get real feedback instead of guessing. */
function say(title: string, content?: string, throttleMs = 0) {
	try {
		const now = Date.now();
		if (throttleMs && now - lastToastAt < throttleMs) return;
		lastToastAt = now;
		toasts.toast({ title, content, duration: 6000 });
	} catch {
		/* noop */
	}
	log(title + (content ? ' | ' + content : ''));
}

/** Any quest-ish object the store hands us. */
type Quest = {
	id: string;
	preview?: boolean;
	config?: {
		expiresAt?: string;
		startsAt?: string;
		messages?: { questName?: string };
		taskConfigV2?: Record<string, any>;
		taskConfig?: Record<string, any>;
	};
	userStatus?: {
		enrolledAt?: string;
		completedAt?: string;
		claimedAt?: string;
	};
};

const TARGETED_CONTENT = {
	QUEST_HOME_DESKTOP: 9,
	QUEST_HOME_MOBILE: 1,
};

function questName(q: Quest): string {
	return q.config?.messages?.questName?.trim() || q.id;
}

function eligible(q: Quest): boolean {
	if (!q?.id) return false;
	if (q.preview) return false;
	if (q.userStatus?.enrolledAt) return false;
	const now = Date.now();
	if (q.config?.expiresAt && new Date(q.config.expiresAt).getTime() <= now) return false;
	if (q.config?.startsAt && new Date(q.config.startsAt).getTime() > now) return false;
	return true;
}

function questStore(): any {
	try {
		return flux.getStore('Quest' as any, { lazy: false } as any);
	} catch (e) {
		logErr('getStore("Quest") failed', e);
		return undefined;
	}
}

function readQuests(store: any): Quest[] {
	if (!store) return [];
	const out: Quest[] = [];
	try {
		if (store.quests instanceof Map) {
			for (const q of store.quests.values()) if (q) out.push(q as Quest);
		} else if (Array.isArray(store.quests)) {
			for (const q of store.quests) if (q) out.push(q as Quest);
		} else if (store.quests && typeof store.quests === 'object') {
			for (const k of Object.keys(store.quests)) {
				const q = store.quests[k];
				if (q && typeof q === 'object') out.push(q as Quest);
			}
		}
	} catch (e) {
		logErr('readQuests failed', e);
	}
	return out;
}

async function fetchQuests() {
	try {
		await flux.dispatch({ type: 'QUESTS_FETCH_CURRENT_QUESTS_BEGIN', payload: {} } as any);
		log('dispatched QUESTS_FETCH_CURRENT_QUESTS_BEGIN');
	} catch (e) {
		logErr('fetch dispatch failed', e);
	}
}

async function enroll(q: Quest, index: number) {
	const payload = {
		questId: q.id,
		questContent: TARGETED_CONTENT.QUEST_HOME_MOBILE,
		questContentCTA: 'quest_tile',
		sourceQuestContent: TARGETED_CONTENT.QUEST_HOME_MOBILE,
		questContentPosition: index,
		questContentRowIndex: Math.floor(index / 3),
	};

	try {
		await flux.dispatch({ type: 'QUESTS_ENROLL_BEGIN', payload } as any);
		log('enrolled ' + questName(q) + ' (' + q.id + ')');
		return true;
	} catch (e) {
		logErr('enroll failed for ' + questName(q), e);
		return false;
	}
}

async function cycle() {
	if (running) return;
	running = true;
	try {
		const store = questStore();
		if (!store) {
			say('Quest Completer', 'No Quest store found', 20000);
			return;
		}

		await fetchQuests();
		await new Promise(r => setTimeout(r, 1500));

		const store2 = questStore();
		const quests = readQuests(store2);
		log('quests in store: ' + quests.length);

		const pending = quests.filter(eligible);
		if (!pending.length) {
			say('Quest Completer', 'No enrollable quests (' + quests.length + ' total)', 60000);
			return;
		}

		say('Quest Completer', 'Found ' + pending.length + ' quests to enroll');

		let ok = 0;
		for (let i = 0; i < pending.length && i < 10; i++) {
			if (await enroll(pending[i], i)) ok++;
			await new Promise(r => setTimeout(r, 800));
		}

		say('Quest Completer', 'Enrolled in ' + ok + '/' + Math.min(pending.length, 10) + ' quests');
	} catch (e) {
		logErr('cycle failed', e);
		say('Quest Completer', 'Error: ' + (e?.message ?? String(e)), 20000);
	} finally {
		running = false;
	}
}

function boot() {
	if (booted) {
		log('already booted, ignoring duplicate boot');
		return;
	}
	booted = true;
	say('Quest Completer', 'Loaded v1.1.0', 0);
	cycle();
	timer = setInterval(cycle, 30_000);
}

export function start() {
	try {
		boot();
	} catch (e) {
		logErr('start failed', e);
		say('Quest Completer', 'start failed: ' + (e?.message ?? String(e)));
	}
	return Promise.resolve();
}

export function stop() {
	try {
		if (timer) clearInterval(timer);
		timer = null;
		log('stopped');
	} catch {
		/* noop */
	}
	return Promise.resolve();
}

// Run immediately too, in case the loader does not call start().
try {
	boot();
} catch (e) {
	logErr('boot failed', e);
}
