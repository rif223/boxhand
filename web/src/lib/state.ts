// Global, polled state: Boxhand info, environments and the selected environment.
import { useSyncExternalStore } from 'react';
import { notifications } from '@mantine/notifications';
import { api, ApiError, setApiEnv, setSessionLostHandler, type AuthStatus, type CliResult, type Env, type Info, type Settings } from './api';
import { i18n, t } from './i18n';
import { ask } from './dialogs';

function loadEnv(): string {
	try {
		return localStorage.getItem('boxhand.env') ?? '';
	} catch {
		return '';
	}
}

class AppState {
	info: Info | null = null;
	settings: Settings = { defaultEnv: '', refreshSeconds: 5, logTail: 500, confirmDestructive: true };
	envs: Env[] = [];
	/** ID of the selected environment (validated against envs). */
	envId = loadEnv();
	loading = true;
	/** Login state; null until the server has answered. */
	auth: AuthStatus | null = null;
	error: string | null = null;
	/** The file editor has unsaved changes; switching the environment would unmount it. */
	unsaved = false;

	#timer: ReturnType<typeof setInterval> | undefined;
	#listeners = new Set<() => void>();
	#version = 0;

	subscribe = (fn: () => void) => {
		this.#listeners.add(fn);
		return () => {
			this.#listeners.delete(fn);
		};
	};
	version = () => this.#version;
	emit() {
		this.#version++;
		this.#listeners.forEach((fn) => fn());
	}

	/** Poll interval of lists, from the settings. */
	get refreshMs() {
		return Math.max(2, this.settings.refreshSeconds) * 1000;
	}
	/** The login or setup page must be shown instead of the app. */
	get needsLogin() {
		return !!this.auth && (this.auth.needsSetup || (this.auth.enabled && !this.auth.user));
	}
	/** May change things. The server enforces this; here it only hides what would be refused. */
	get canEdit() {
		return this.auth?.user?.role === 'admin';
	}
	get env(): Env | null {
		return this.envs.find((e) => e.id === this.envId) ?? this.envs[0] ?? null;
	}
	get daemonUp() {
		return !!this.env?.daemon;
	}

	/** Switches the environment; asks first if that would drop unsaved edits. False = the user stayed. */
	async selectEnv(id: string) {
		if (id === this.envId) return true;
		if (this.unsaved && !(await ask(t('projects.confirmDiscard')))) return false;
		this.unsaved = false;
		this.#useEnv(id);
		this.emit();
		return true;
	}

	#useEnv(id: string) {
		this.envId = id;
		setApiEnv(id);
		try {
			localStorage.setItem('boxhand.env', id);
		} catch {
			/* ignore */
		}
	}

	async loadAuth() {
		try {
			this.auth = await api.authStatus();
			this.error = null;
		} catch (e) {
			this.error = (e as Error).message; // tried again by the timer
		}
		this.emit();
	}

	async refresh() {
		if (!this.auth || this.needsLogin) return;
		try {
			const first = !this.info;
			const [info, envs, settings] = await Promise.all([
				first ? api.info() : Promise.resolve(this.info!),
				api.envs(),
				first ? api.settings() : Promise.resolve(this.settings)
			]);
			this.info = info;
			this.settings = settings;
			this.envs = envs;
			if (!envs.some((e) => e.id === this.envId) && envs.length) {
				const def = envs.find((e) => e.id === settings.defaultEnv);
				this.#useEnv((def ?? envs[0]).id); // the old environment is gone, nothing to ask
			} else setApiEnv(this.envId);
			this.error = null;
		} catch (e) {
			// A lost session is not a lost connection: the login page takes over.
			if (!(e instanceof ApiError && e.status === 401)) this.error = (e as Error).message;
		} finally {
			this.loading = false;
			this.emit();
		}
	}

	setSettings(s: Settings) {
		this.settings = s;
		this.emit();
	}

	start() {
		setApiEnv(this.envId);
		setSessionLostHandler(() => this.loadAuth());
		this.loadAuth().then(() => this.refresh());
		this.#timer = setInterval(() => {
			if (this.auth) this.refresh();
			else this.loadAuth().then(() => this.refresh());
		}, 5000); // daemon state stays snappy
		return () => clearInterval(this.#timer);
	}

	#lastErrors = new Map<string, number>();
	toast(text: string, tone: 'ok' | 'bad' = 'ok') {
		// Pages poll: an error that keeps coming back is shown once a minute, not on every poll.
		if (tone === 'bad') {
			const now = Date.now();
			if (now - (this.#lastErrors.get(text) ?? 0) < 60000) return;
			this.#lastErrors.set(text, now);
		}
		notifications.show({
			message: text,
			color: tone === 'ok' ? 'teal' : 'red',
			autoClose: tone === 'bad' ? 8000 : 3500,
			style: { whiteSpace: 'pre-line' }
		});
	}
}

export const app = new AppState();

/** Rerenders the component when the app state or the language changes. */
export function useApp() {
	useSyncExternalStore(app.subscribe, app.version);
	useSyncExternalStore(i18n.subscribe, () => i18n.locale);
	return app;
}

/** Runs fn and shows a toast with the result. label is already translated. */
export async function act<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
	try {
		const r = await fn();
		app.toast(label);
		return r;
	} catch (e) {
		app.toast(t('common.failed', { label, error: (e as Error).message }), 'bad');
		return undefined;
	}
}

/** Like act for tsbox commands: these answer HTTP 200 even when they fail, so the exit code decides. */
export async function actCli(label: string, fn: () => Promise<CliResult>): Promise<CliResult | undefined> {
	try {
		const r = await fn();
		if (r.exitCode === 0) {
			app.toast(label);
		} else {
			const tail = r.output.trim().split('\n').slice(-3).join('\n');
			const head = t('projects.exitFailed', { action: r.command[1] ?? '', code: r.exitCode });
			app.toast(tail ? `${head}\n${tail}` : head, 'bad');
		}
		return r;
	} catch (e) {
		app.toast(t('common.failed', { label, error: (e as Error).message }), 'bad');
		return undefined;
	}
}

/**
 * Event stream that resumes after the last seen event on reconnect (the daemon keeps the last 1000).
 * history = how far back to start, e.g. "168h".
 */
export function eventPath(history: string, box = '') {
	let last = 0;
	let atLast = new Set<string>(); // keys of events with timestamp == last (several can share one)
	return {
		path: () => {
			const q = new URLSearchParams({ since: last ? new Date(last).toISOString() : history });
			if (box) q.set('box', box);
			return `/events?${q}`;
		},
		/** Returns false for events already seen (after a reconnect). */
		accept: (e: { at: string; kind: string; box: string; script?: string }) => {
			const t = new Date(e.at).getTime();
			const key = `${e.kind}|${e.box}|${e.script ?? ''}`;
			if (t < last || (t === last && atLast.has(key))) return false;
			if (t > last) {
				last = t;
				atLast = new Set();
			}
			atLast.add(key);
			return true;
		}
	};
}

/** A confirmation that respects the "ask before removing" setting. */
export function confirmIf(message: string): Promise<boolean> {
	return app.settings.confirmDestructive ? ask(message, { danger: true }) : Promise.resolve(true);
}
