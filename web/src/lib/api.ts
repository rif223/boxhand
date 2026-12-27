// Client for the Boxhand API (see internal/api in the Go code).

export type BoxState = 'created' | 'starting' | 'running' | 'stopping' | 'exited' | 'failed' | 'quarantined';
export type ScriptState = 'pending' | 'starting' | 'running' | 'ready' | 'backoff' | 'exited' | 'broken';

export interface Limits {
	memory: number;
	cpu: number;
	pids: number;
	startCpu?: number;
}

export interface ExitStatus {
	at: string;
	reason: string;
	code: number;
	signal?: string;
	detail?: string;
}

export type HealthState = 'starting' | 'healthy' | 'unhealthy' | 'none';

export interface HealthStatus {
	state: HealthState;
	failingStreak: number;
	lastCheck?: string;
	lastError?: string;
}

/** Health check of a script as Boxhand sends it: durations as text like 30s, empty = default. */
export interface HealthConfig {
	interval?: string;
	timeout?: string;
	retries?: number;
	startPeriod?: string;
	onUnhealthy?: 'none' | 'restart';
}

export interface HealthCheckResult {
	script: string;
	/** ok, fail, none (no health() handler) or not_running */
	result: 'ok' | 'fail' | 'none' | 'not_running' | string;
	message?: string;
	tookMs?: number;
	health?: HealthStatus;
}

export interface ScriptStatus {
	name: string;
	state: ScriptState;
	restarts: number;
	started?: string;
	lastExit?: ExitStatus;
	sha256: string;
	/** log lines over the rate limit since the box was created */
	droppedLogLines?: number;
	/** health of the current run; missing if it is not checked */
	health?: HealthStatus;
}

export interface Box {
	sdks?: { name: string; grants?: Record<string, string[]> }[];
	/** reachable through the gateway of tsboxd at /<box>/ */
	expose?: boolean;
	/** endpoints the running scripts serve ("" = /<box>/, "admin" = /<box>/admin/) */
	endpoints?: string[];
	name: string;
	driver: string;
	/** JavaScript runtime of the running box (tsbox 0.10+) */
	runtime?: string;
	isolated: boolean;
	state: BoxState;
	error?: string;
	started?: string;
	limits: Limits;
	labels?: Record<string, string>;
	profile: string;
	scripts: ScriptStatus[];
	created: string;
	autoRemove?: boolean;
	desired: string;
	loaded: boolean;
}

export interface Inspect extends Box {
	spec: unknown;
	dir: string;
	logDir: string;
	envSecrets?: string[];
}

export interface ScriptStats {
	name: string;
	rss: number;
	cpuCores: number;
	threads: number;
	heapUsed: number;
}

export interface StatsEntry {
	box: string;
	state: BoxState;
	started: string;
	limits: Limits;
	rssLimits?: Record<string, number>;
	scripts: ScriptStatus[];
	stats: {
		at: string;
		memory: number;
		memoryPeak: number;
		cpuCores: number;
		pids: number;
		oomKills: number;
		scripts: ScriptStats[];
	};
	error?: string;
}

export interface LogLine {
	seq: number;
	at: string;
	box: string;
	script: string;
	level: string;
	msg: string;
}

export interface TsboxEvent {
	at: string;
	kind: string;
	box: string;
	script?: string;
	exit?: ExitStatus;
	detail?: string;
	/** script_message: the data the script sent (the topic is in detail) */
	payload?: unknown;
}

export interface DaemonInfo {
	version: string;
	api: number;
	build: string;
	pid: number;
	mode: 'user' | 'system';
	autostarted: boolean;
	idle?: string;
	/** drivers of the daemon's platform and whether boxes can use them; every box names its own */
	drivers?: DriverInfo[];
	/** JavaScript runtimes of the image and which ones boxes may choose (tsbox 0.10+) */
	runtimes?: RuntimeInfo[];
	stateDir: string;
	socket: string;
	running: number;
	boxes: number;
}

export interface RuntimeInfo {
	name: string;
	installed: boolean;
	allowed: boolean;
	default?: boolean;
	/** web platform features it does not provide */
	missing?: string[];
}

export interface DriverInfo {
	name: string;
	isolated: boolean;
	available: boolean;
	error?: string;
	note?: string;
}

export interface Info {
	version: string;
	os: string;
	arch: string;
	cli: string;
	cliFound: boolean;
	drivers: string[];
	listen: string;
	loopbackOnly: boolean;
	tls: boolean;
	accounts: boolean;
	dataDir: string;
}

export interface Settings {
	defaultEnv: string;
	refreshSeconds: number;
	logTail: number;
	confirmDestructive: boolean;
}

export type EnvKind = 'auto' | 'host' | 'managed' | 'remote';

export interface EnvConfig {
	id: string;
	name: string;
	kind: EnvKind;
	host?: string;
	stateDir?: string;
	keepAlive?: boolean;
	tags?: string[];
	/** remote: address of the other Boxhand */
	url?: string;
	/** remote: API token of the other Boxhand; only sent, never returned */
	token?: string;
	/** remote: environment ID on the other Boxhand */
	remoteEnv?: string;
	/** remote with https: SHA-256 fingerprint of the agent certificate */
	fingerprint?: string;
}

export interface Env extends EnvConfig {
	hosts: string[];
	daemon: DaemonInfo | null;
	daemonHost?: string;
	error?: string;
}

export interface DashEnv extends Env {
	counts: {
		running: number;
		stopped: number;
		failed: number;
		degraded: number;
		starting: number;
		total: number;
		scripts: number;
		restarts: number;
		projects: number;
		sdks: number;
	};
	problems: string[];
	cpu: number;
	cpuLimit: number;
	memory: number;
	memoryLimit: number;
	eventsToday: number;
	events24h: number;
	recent: TsboxEvent[];
	top: { box: string; cpu: number; memory: number }[];
	boxes: Box[];
	usage: Record<string, { box: string; cpu: number; memory: number }>;
}

export interface FileEntry {
	path: string;
	size: number;
	editable: boolean;
}

export interface SDK {
	name: string;
	version: string;
	import: string;
	provider: string;
	source: string;
}

/** The folder a box is built from (its tsbox.json directory or the folder of the script). */
export interface BoxFolder {
	root: string;
	/** entry file of the script, relative to root */
	entry: string;
	files: FileEntry[];
}

/** The entry file of a script of a box. */
export interface BoxScript {
	script: string;
	path: string;
	content: string;
	editable: boolean;
}

/** In-place change of a box (tsbox update); empty fields stay. params: script name → JSON text ("" removes). */
export interface BoxUpdate {
	memory?: string;
	cpu?: number;
	pids?: number;
	params?: Record<string, string>;
	/** new health check per script; null removes it */
	health?: Record<string, HealthConfig | null>;
}

export interface RunRequest {
	entry: string;
	name?: string;
	memory?: string;
	cpu?: number;
	pids?: number;
	restart?: string;
	sdks?: string[];
	hosts?: string[];
	/** schedules of the cron SDK, [name=]expression */
	cron?: string[];
	/** reachable through the gateway of tsboxd at /<box>/ */
	expose?: boolean;
	params?: string;
	timeout?: string;
	driver?: string;
	/** JavaScript runtime; missing = default of the daemon */
	runtime?: string;
	rm?: boolean;
	/** turns the health check on (empty fields = defaults) */
	health?: HealthConfig;
}

export interface ActivityEntry {
	at: string;
	source: 'ui' | 'schedule';
	action: string;
	env?: string;
	target?: string;
	ok: boolean;
	detail?: string;
	remote?: string;
	user?: string;
	duration?: string;
}

export interface Schedule {
	id: string;
	name: string;
	cron: string;
	action: 'box.start' | 'box.stop' | 'box.restart' | 'project.up' | 'project.down';
	env?: string;
	target: string;
	enabled: boolean;
	lastRun?: string;
	lastOk?: boolean;
	lastResult?: string;
	next?: string;
}

export interface StorageArea {
	storage: string;
	script: string;
	size: number;
	keys: number;
	modified: string;
	usedBy: string[];
}

export interface Channel {
	id: string;
	name: string;
	type: 'ntfy' | 'discord' | 'slack' | 'gotify' | 'webhook';
	url: string;
	token?: string;
	events: string[];
	envs?: string[];
	enabled: boolean;
}

export interface CliResult {
	command: string[];
	output: string;
	exitCode: number;
	duration: string;
}

export interface Project {
	id: string;
	file: string;
	env: string;
	added: string;
	name: string;
	dir: string;
	exists: boolean;
	content?: string;
	boxes: Box[];
}

export interface ApiToken {
	id: string;
	name: string;
	owner: string;
	role: Role;
	created: string;
	used?: string;
}

export interface ProjectVersion {
	id: string;
	path: string;
	at: string;
	user: string;
	size: number;
}

export type Role = 'admin' | 'viewer';

export interface UserInfo {
	id: string;
	name: string;
	role: Role;
	disabled: boolean;
	created: string;
}

export interface AuthStatus {
	enabled: boolean;
	needsSetup: boolean;
	codeRequired: boolean;
	user: UserInfo | null;
}

export class ApiError extends Error {
	constructor(
		public status: number,
		public code: string,
		message: string
	) {
		super(message);
	}
}

/** The environment that box, stats, log and event calls go to (set by the app state). */
let currentEnv = '';
export function setApiEnv(id: string) {
	currentEnv = id;
}

/** Adds ?env=<current> to a path. */
export function withEnv(path: string, env = currentEnv): string {
	if (!env) return path;
	return path + (path.includes('?') ? '&' : '?') + 'env=' + encodeURIComponent(env);
}

/** Called when the server says that the session is gone. */
let onSessionLost: () => void = () => {};
export function setSessionLostHandler(fn: () => void) {
	onSessionLost = fn;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
	const headers: Record<string, string> = {};
	if (method !== 'GET') headers['X-Boxhand'] = '1';
	if (body !== undefined) headers['Content-Type'] = 'application/json';
	const res = await fetch('/api' + path, {
		method,
		headers,
		body: body === undefined ? undefined : JSON.stringify(body)
	});
	if (res.status === 204) return undefined as T;
	const text = await res.text();
	let data: any = undefined;
	try {
		data = text ? JSON.parse(text) : undefined;
	} catch {
		/* not JSON */
	}
	if (!res.ok) {
		if (res.status === 401 && ['unauthorized', 'setup_required'].includes(data?.error?.code)) onSessionLost();
		throw new ApiError(res.status, data?.error?.code ?? 'http', data?.error?.message ?? text ?? res.statusText);
	}
	return data as T;
}

const enc = encodeURIComponent;

export const api = {
	authStatus: () => request<AuthStatus>('GET', '/auth/status'),
	login: (name: string, password: string) => request<UserInfo>('POST', '/auth/login', { name, password }),
	logout: () => request<void>('POST', '/auth/logout'),
	authSetup: (name: string, password: string, code: string) => request<UserInfo>('POST', '/auth/setup', { name, password, code }),
	changePassword: (current: string, next: string) => request<void>('POST', '/auth/password', { current, new: next }),
	users: () => request<UserInfo[]>('GET', '/users'),
	addUser: (name: string, password: string, role: Role) => request<UserInfo>('POST', '/users', { name, password, role }),
	updateUser: (id: string, patch: { role?: Role; disabled?: boolean; password?: string }) => request<UserInfo>('PUT', `/users/${enc(id)}`, patch),
	removeUser: (id: string) => request<void>('DELETE', `/users/${enc(id)}`),
	tokens: () => request<ApiToken[]>('GET', '/tokens'),
	addToken: (name: string, role: Role) => request<ApiToken & { secret: string }>('POST', '/tokens', { name, role }),
	removeToken: (id: string) => request<void>('DELETE', `/tokens/${enc(id)}`),

	info: () => request<Info>('GET', '/info'),
	settings: () => request<Settings>('GET', '/settings'),
	channels: () => request<{ channels: Channel[]; kinds: string[]; types: string[] }>('GET', '/notifications'),
	saveChannel: (c: Partial<Channel>) =>
		c.id ? request<Channel>('PUT', `/notifications/${enc(c.id)}`, c) : request<Channel>('POST', '/notifications', c),
	removeChannel: (id: string) => request<void>('DELETE', `/notifications/${enc(id)}`),
	testChannel: (id: string) => request<void>('POST', `/notifications/${enc(id)}/test`),
	saveSettings: (s: Settings) => request<Settings>('PUT', '/settings', s),

	dashboard: () => request<DashEnv[]>('GET', '/dashboard'),
	envs: () => request<Env[]>('GET', '/envs'),
	setEnvTags: (id: string, tags: string[]) => request<Env>('PUT', `/envs/${enc(id)}/tags`, { tags }),
	addEnv: (c: Partial<EnvConfig>) => request<Env>('POST', '/envs', c),
	updateEnv: (id: string, c: Partial<EnvConfig>) => request<Env>('PUT', `/envs/${enc(id)}`, c),
	removeEnv: (id: string) => request<void>('DELETE', `/envs/${enc(id)}`),
	startDaemon: (id: string) => request<CliResult>('POST', `/envs/${enc(id)}/start`),
	stopDaemon: (id: string) => request<void>('POST', `/envs/${enc(id)}/stop`),
	doctor: (id: string) => request<CliResult>('GET', `/envs/${enc(id)}/doctor`),

	boxes: (all = true) => request<Box[]>('GET', withEnv(`/boxes?all=${all ? 1 : 0}`)),
	inspect: (name: string) => request<Inspect>('GET', withEnv(`/boxes/${enc(name)}`)),
	action: (name: string, action: 'start' | 'stop' | 'restart', env?: string) =>
		request<Box>('POST', withEnv(`/boxes/${enc(name)}/${action}`, env)),
	updateBox: (name: string, patch: BoxUpdate) => request<Box>('PUT', withEnv(`/boxes/${enc(name)}`), patch),
	boxScript: (name: string, script: string) => request<BoxScript>('GET', withEnv(`/boxes/${enc(name)}/script?script=${enc(script)}`)),
	boxFiles: (name: string, script: string) => request<BoxFolder>('GET', withEnv(`/boxes/${enc(name)}/files?script=${enc(script)}`)),
	readBoxFile: (name: string, script: string, path: string) =>
		request<{ path: string; content: string }>('GET', withEnv(`/boxes/${enc(name)}/file?script=${enc(script)}&path=${enc(path)}`)),
	writeBoxFile: (name: string, script: string, path: string, content: string, create = false) =>
		request<{ path: string }>('PUT', withEnv(`/boxes/${enc(name)}/file?script=${enc(script)}&path=${enc(path)}`), { content, create }),
	writeBoxScript: (name: string, script: string, content: string) =>
		request<void>('PUT', withEnv(`/boxes/${enc(name)}/script?script=${enc(script)}`), { content }),
	checkHealth: (name: string, script?: string) =>
		request<{ results: HealthCheckResult[] }>('POST', withEnv(`/boxes/${enc(name)}/health${script ? `?script=${enc(script)}` : ''}`)),
	emit: (name: string, msg: { topic: string; data?: string; script?: string }) =>
		request<{ delivered: number }>('POST', withEnv(`/boxes/${enc(name)}/emit`), msg),
	remove: (name: string, force = false, env?: string) =>
		request<void>('DELETE', withEnv(`/boxes/${enc(name)}?force=${force ? 1 : 0}`, env)),

	projects: () => request<Project[]>('GET', '/projects'),
	project: (id: string) => request<Project>('GET', `/projects/${enc(id)}`),
	addProject: (path: string, env: string, content = '') => request<Project>('POST', '/projects', { path, env, content }),
	saveProject: (id: string, patch: { content?: string; env?: string }) => request<Project>('PUT', `/projects/${enc(id)}`, patch),
	removeProject: (id: string) => request<void>('DELETE', `/projects/${enc(id)}`),
	files: (id: string) => request<FileEntry[]>('GET', `/projects/${enc(id)}/files`),
	readFile: (id: string, path: string) => request<{ path: string; content: string }>('GET', `/projects/${enc(id)}/file?path=${enc(path)}`),
	writeFile: (id: string, path: string, content: string, create = false) =>
		request<{ path: string }>('PUT', `/projects/${enc(id)}/file?path=${enc(path)}`, { content, create }),

	run: (req: RunRequest) => request<CliResult>('POST', withEnv('/run'), req),
	sdks: () => request<SDK[]>('GET', withEnv('/sdks')),
	sdkInfo: (name: string) => request<CliResult>('GET', withEnv(`/sdks/${enc(name)}`)),

	projectAction: (id: string, action: 'up' | 'down') => request<CliResult>('POST', `/projects/${enc(id)}/${action}`),
	checkProject: (id: string) => request<CliResult>('POST', `/projects/${enc(id)}/check`),
	history: (id: string) => request<ProjectVersion[]>('GET', `/projects/${enc(id)}/history`),
	historyVersion: (id: string, version: string) => request<{ content: string }>('GET', `/projects/${enc(id)}/history/${enc(version)}`),
	restoreVersion: (id: string, version: string) => request<void>('POST', `/projects/${enc(id)}/history/${enc(version)}/restore`),

	activity: (limit = 500) => request<ActivityEntry[]>('GET', `/activity?limit=${limit}`),
	schedules: () => request<Schedule[]>('GET', '/schedules'),
	saveSchedule: (s: Partial<Schedule>) =>
		s.id ? request<Schedule>('PUT', `/schedules/${enc(s.id)}`, s) : request<Schedule>('POST', '/schedules', s),
	removeSchedule: (id: string) => request<void>('DELETE', `/schedules/${enc(id)}`),
	runSchedule: (id: string) => request<Schedule>('POST', `/schedules/${enc(id)}/run`),
	storage: () => request<StorageArea[]>('GET', withEnv('/storage')),
	network: () => request<NetworkView>('GET', withEnv('/network')),
	storageData: (storage: string, script: string) =>
		request<{ key: string; value: unknown; size: number }[]>('GET', withEnv(`/storage/${enc(storage)}/${enc(script)}`))
};

/**
 * Subscribes to an SSE stream of the API (the current environment is added). Reconnects after errors (with
 * backoff) until the returned function is called. onStatus reports "live", "reconnecting", "ended" or an error.
 */
export function subscribe<T>(
	path: string | (() => string),
	onItem: (item: T) => void,
	opts: { onStatus?: (s: string) => void; onEnd?: () => void; reconnect?: boolean } = {}
): () => void {
	let es: EventSource | null = null;
	let closed = false;
	let delay = 1000;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const env = currentEnv;

	const open = () => {
		if (closed) return;
		es = new EventSource('/api' + withEnv(typeof path === 'function' ? path() : path, env));
		es.onopen = () => {
			delay = 1000;
			opts.onStatus?.('live');
		};
		es.onmessage = (e) => {
			try {
				onItem(JSON.parse(e.data));
			} catch {
				/* ignore */
			}
		};
		es.addEventListener('end', () => {
			es?.close();
			opts.onStatus?.('ended');
			opts.onEnd?.();
		});
		es.addEventListener('error', (e) => {
			const data = (e as MessageEvent).data;
			es?.close();
			if (data) {
				try {
					opts.onStatus?.(JSON.parse(data).message);
				} catch {
					opts.onStatus?.('error');
				}
			} else {
				opts.onStatus?.('reconnecting');
			}
			if (opts.reconnect !== false && !closed) {
				timer = setTimeout(open, delay);
				delay = Math.min(delay * 2, 15000);
			}
		});
	};
	open();
	return () => {
		closed = true;
		clearTimeout(timer);
		es?.close();
	};
}

/** The gateway and the exposed boxes of an environment, with the hosts the boxes may reach (GET /api/network). */
export interface NetworkView {
	/** address of the gateway (tsbox daemon --gateway); absent if it is off */
	gateway?: string;
	routes: { box: string; project?: string; state: string; path: string; endpoints: string[] }[];
	outgoing: { box: string; project?: string; state: string; hosts: string[] }[];
}
