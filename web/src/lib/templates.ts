// Ready-made projects for the "New project" dialog. Every script keeps its box running until replaced.
import type { Key } from './i18n';

export interface ProjectTemplate {
	id: string;
	label: Key;
	hint: Key;
	boxes: Record<string, unknown>;
	files: Record<string, string>;
}

const limits = { memory: '128Mi', cpu: 0.5, pids: 64 };

export const templates: ProjectTemplate[] = [
	{
		id: 'starter',
		label: 'tpl.starter',
		hint: 'tpl.starterHint',
		boxes: {
			main: { limits, restart: 'on-failure:5', sdks: { log: {} }, scripts: { main: { entry: 'main/main.ts' } } }
		},
		files: {}
	},
	{
		id: 'counter',
		label: 'tpl.counter',
		hint: 'tpl.counterHint',
		boxes: {
			counter: { limits, restart: 'on-failure:5', sdks: { kv: {}, log: {} }, scripts: { counter: { entry: 'counter/main.ts' } } }
		},
		files: {
			'counter/main.ts': `// Counts upwards and keeps the value in kv, so it survives restarts.
import { kv } from "@tsbox/kv";
import { log } from "@tsbox/log";

let n = (await kv.get<number>("count")) ?? 0;
log.info("counter started", { n });

setInterval(async () => {
  n++;
  await kv.set("count", n);
  log.info("tick", { n });
}, 10_000);
`
		}
	},
	{
		id: 'monitor',
		label: 'tpl.monitor',
		hint: 'tpl.monitorHint',
		boxes: {
			monitor: {
				limits,
				restart: 'on-failure:5',
				sdks: { log: {}, http: { grants: { host: ['example.com'] } } },
				scripts: { monitor: { entry: 'monitor/main.ts' } }
			}
		},
		files: {
			'monitor/main.ts': `// Checks a website once a minute. Allow other sites in the Websites tab of the box.
import { fetch } from "@tsbox/http";
import { log } from "@tsbox/log";

const url = "https://example.com/";

async function check() {
  try {
    const r = await fetch(url, { method: "HEAD" });
    if (r.ok) log.info("site is up", { url, status: r.status });
    else log.warn("site answers with an error", { url, status: r.status });
  } catch (e) {
    log.error("site not reachable", { url, error: String(e) });
  }
}

await check();
setInterval(check, 60_000);
`
		}
	},
	{
		id: 'pair',
		label: 'tpl.pair',
		hint: 'tpl.pairHint',
		boxes: {
			api: { limits, restart: 'always', sdks: { log: {} }, scripts: { api: { entry: 'api/main.ts' } } },
			worker: {
				limits: { memory: '128Mi', cpu: 0.25, pids: 32 },
				restart: 'on-failure:5',
				sdks: { log: {} },
				scripts: { worker: { entry: 'worker/main.ts' } }
			}
		},
		files: {
			'api/main.ts': `import { log } from "@tsbox/log";

log.info("api started");
setInterval(() => log.info("api is running"), 30_000);
`,
			'worker/main.ts': `import { log } from "@tsbox/log";

let jobs = 0;
log.info("worker started");
setInterval(() => log.info("job done", { jobs: ++jobs }), 15_000);
`
		}
	}
];

export function templateJson(t: ProjectTemplate, name: string, driver = '') {
	return withDriver(JSON.stringify({ name, boxes: t.boxes }, null, 2), driver);
}

/** Gives every box of a project file without a driver this one (a box needs one). Invalid JSON stays as it is. */
export function withDriver(json: string, driver: string) {
	if (!driver) return json;
	try {
		const j = JSON.parse(json);
		const boxes = j?.boxes;
		if (!boxes || typeof boxes !== 'object') return json;
		let changed = false;
		for (const k of Object.keys(boxes)) {
			const b = boxes[k];
			if (b && typeof b === 'object' && !b.driver) {
				boxes[k] = { driver, ...b };
				changed = true;
			}
		}
		return changed ? JSON.stringify(j, null, 2) : json;
	} catch {
		return json;
	}
}
