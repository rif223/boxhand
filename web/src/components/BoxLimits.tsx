// CPU, memory, process, restart, driver, runtime and health check settings of one box, stored in tsbox.json.
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Autocomplete, Button, Group, NumberInput, Paper, Select, SimpleGrid, Stack, Text } from '@mantine/core';
import { useApp } from '../lib/state';
import { usableDrivers } from '../lib/drivers';
import { choosableRuntimes, defaultRuntime } from '../lib/runtimes';
import { t } from '../lib/i18n';
import { Icon } from './Icon';
import { ToneBadge } from './ui';
import type { Discardable } from './BoxSites';
import type { HealthConfig } from '../lib/api';
import { HealthFields, cleanHealth, healthError, healthFromSpec, healthKey, type SpecHealth } from './HealthFields';

type Limits = { memory?: string; cpu?: number; pids?: number };
type Def = { limits?: Limits; restart?: string; driver?: string; runtime?: string; scripts?: Record<string, { health?: HealthConfig }> };
export type Spec = {
	limits?: { memory?: number; cpu?: number; pids?: number };
	restart?: { mode?: string; maxFailures?: number };
	driver?: string;
	runtime?: string;
	scripts?: { name: string; health?: SpecHealth }[];
};
type Form = { memory: string; cpu: number; pids: number; mode: string; max: number; driver: string; runtime: string; health: Record<string, HealthConfig | null> };

function parse(content?: string): { boxes?: Record<string, Def> } | null {
	try {
		const j = JSON.parse(content ?? '');
		return j && typeof j === 'object' ? j : null;
	} catch {
		return null;
	}
}
function fromDef(d: Def | undefined): Form {
	const [mode, max] = (d?.restart ?? 'no').split(':');
	const health = Object.fromEntries(Object.entries(d?.scripts ?? {}).map(([n, sc]) => [n, sc && typeof sc === 'object' && sc.health && typeof sc.health === 'object' ? { ...sc.health } : null]));
	return { memory: d?.limits?.memory ?? '128Mi', cpu: d?.limits?.cpu ?? 0.5, pids: d?.limits?.pids ?? 64, mode, max: Number(max) || 5, driver: d?.driver ?? '', runtime: d?.runtime ?? '', health };
}
const toBytes = (v: string) => {
	const m = /^(\d+)(Ki|Mi|Gi)?$/.exec(v.trim());
	return m ? Number(m[1]) * ({ Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3 }[m[2] ?? ''] ?? 1) : NaN;
};
const restartOf = (f: Form) => (f.mode === 'on-failure' ? `on-failure:${f.max}` : f.mode);
const sameHealth = (a: Form['health'], b: Form['health']) => Object.keys({ ...a, ...b }).every((n) => healthKey(a[n]) === healthKey(b[n]) && !a[n] === !b[n]);
const same = (a: Form, b: Form) =>
	a.memory.trim() === b.memory && +a.cpu === b.cpu && +a.pids === b.pids && restartOf(a) === restartOf(b) && a.driver === b.driver && a.runtime === b.runtime && sameHealth(a.health, b.health);

export const BoxLimits = forwardRef<
	Discardable,
	{ content?: string; boxKey: string; spec?: Spec | null; busy?: boolean; onSave: (text: string, thenUp: boolean) => Promise<boolean>; onDirty?: (d: boolean) => void }
>(function BoxLimits({ content, boxKey, spec = null, busy = false, onSave, onDirty }, ref) {
	const a = useApp();
	const defined = useMemo(() => fromDef(parse(content)?.boxes?.[boxKey]), [content, boxKey]);
	const [form, setForm] = useState<Form>(defined);
	const [saving, setSaving] = useState(false);
	const drivers = usableDrivers(a.env);
	const changed = !same(form, defined);
	useEffect(() => onDirty?.(changed), [changed]); // eslint-disable-line react-hooks/exhaustive-deps

	// Takes over changes from the file, but never overwrites what is being edited.
	const last = useRef<Form | null>(null);
	useEffect(() => {
		const prev = last.current;
		if (prev && same(prev, defined)) return;
		if (!prev || same(form, prev)) setForm({ ...defined });
		last.current = defined;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [defined]);

	useImperativeHandle(ref, () => ({ discard: () => setForm({ ...defined }) }));

	let invalid: string | null = null;
	if (!(toBytes(form.memory) >= 32 * 1024 ** 2)) invalid = t('limits.badMemory');
	else if (!(+form.cpu >= 0.1 && +form.cpu <= 64)) invalid = t('limits.badCpu');
	else if (!(Number.isInteger(+form.pids) && +form.pids >= 8 && +form.pids <= 4096)) invalid = t('limits.badPids');
	else if (form.mode === 'on-failure' && !(Number.isInteger(+form.max) && +form.max >= 1 && +form.max <= 1000)) invalid = t('limits.badMax');
	else if (!form.driver) invalid = t('limits.noDriver');
	const healthInvalid = Object.values(form.health).some((h) => healthError(h));
	const lowMemory = !invalid && toBytes(form.memory) < 128 * 1024 ** 2;

	let needsUp = false;
	if (spec) {
		const d = defined;
		const r = spec.restart;
		const running = r?.mode === 'on-failure' && r.maxFailures ? `on-failure:${r.maxFailures}` : (r?.mode ?? 'no');
		const wanted = d.mode === 'on-failure' ? `on-failure:${d.max}` : d.mode;
		// A box keeps the driver it was created with.
		const driverChanged = !!spec.driver && !!d.driver && d.driver !== spec.driver;
		// tsboxd stores the default as the runtime of a box that chose none.
		const std = defaultRuntime(a.env);
		const runtimeChanged = d.runtime ? d.runtime !== spec.runtime : !!spec.runtime && !!std && spec.runtime !== std;
		const runningHealth = Object.fromEntries((spec.scripts ?? []).map((sc) => [sc.name, healthFromSpec(sc.health)]));
		const healthChanged = Object.keys(d.health).some((n) => n in runningHealth && healthKey(d.health[n]) !== healthKey(runningHealth[n]));
		needsUp = toBytes(d.memory) !== spec.limits?.memory || d.cpu !== spec.limits?.cpu || d.pids !== spec.limits?.pids || wanted !== running || driverChanged || runtimeChanged || healthChanged;
	}

	async function save(thenUp: boolean) {
		const j = parse(content);
		const box = j?.boxes?.[boxKey];
		if (!j || !box || invalid || healthInvalid) return;
		box.limits = { ...box.limits, memory: form.memory.trim(), cpu: +form.cpu, pids: +form.pids };
		box.restart = restartOf(form);
		box.driver = form.driver;
		if (form.runtime) box.runtime = form.runtime;
		else delete box.runtime;
		for (const [n, h] of Object.entries(form.health)) {
			const sc = box.scripts?.[n];
			if (!sc || typeof sc !== 'object') continue;
			if (h) sc.health = cleanHealth(h);
			else delete sc.health;
		}
		setSaving(true);
		await onSave(JSON.stringify(j, null, 2) + (content?.endsWith('\n') ? '\n' : ''), thenUp);
		setSaving(false);
	}

	const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
	const driverOptions = [...drivers.map((d) => d.name)];
	if (form.driver && !driverOptions.includes(form.driver)) driverOptions.push(form.driver);
	const runtimeOptions = choosableRuntimes(a.env).map((r) => r.name);
	if (form.runtime && !runtimeOptions.includes(form.runtime)) runtimeOptions.push(form.runtime);

	return (
		<Stack gap="sm" maw={760}>
			<Paper withBorder radius="md" p="md">
				<Group gap="xs" mb="sm">
					<Text size="sm" fw={600}>
						{t('limits.title')}
					</Text>
					{changed ? <ToneBadge tone="warn">{t('projects.unsaved')}</ToneBadge> : needsUp ? <ToneBadge tone="warn">{t('sites.needsUp')}</ToneBadge> : null}
				</Group>
				<SimpleGrid cols={{ base: 1, sm: 3 }}>
					<Autocomplete label={t('run.memory')} classNames={{ input: 'bh-mono' }} spellCheck={false} data={['128Mi', '256Mi', '512Mi', '1Gi', '2Gi']} value={form.memory} onChange={(v) => set({ memory: v })} />
					<NumberInput label={t('run.cpu')} min={0.1} max={64} step={0.05} decimalScale={2} value={form.cpu} onChange={(v) => set({ cpu: Number(v) })} />
					<NumberInput label={t('run.pids')} min={8} max={4096} allowDecimal={false} value={form.pids} onChange={(v) => set({ pids: Number(v) })} />
					<Select label={t('box.restartPolicy')} allowDeselect={false} data={['no', 'on-failure', 'always']} value={form.mode} onChange={(v) => set({ mode: v ?? 'no' })} />
					{form.mode === 'on-failure' && (
						<NumberInput label={t('limits.maxFailures')} min={1} max={1000} allowDecimal={false} value={form.max} onChange={(v) => set({ max: Number(v) })} />
					)}
					<Select label={t('run.driver')} allowDeselect={false} placeholder="–" data={driverOptions} value={form.driver || null} onChange={(v) => set({ driver: v ?? '' })} />
					{runtimeOptions.length > 0 && (
						<Select
							label={t('run.runtime')}
							clearable
							placeholder={t('run.runtimeDefault', { name: defaultRuntime(a.env) })}
							data={runtimeOptions}
							value={form.runtime || null}
							onChange={(v) => set({ runtime: v ?? '' })}
						/>
					)}
				</SimpleGrid>
				{invalid ? (
					<Text size="xs" c="red" mt="sm" role="alert">
						{invalid}
					</Text>
				) : lowMemory ? (
					<Text size="xs" c="orange" mt="sm">
						{t('limits.lowMemory')}
					</Text>
				) : null}
			</Paper>
			{Object.keys(form.health).length > 0 && (
				<Paper withBorder radius="md" p="md">
					<Text size="sm" fw={600} mb="sm">
						{t('health.title')}
					</Text>
					<Stack gap="md">
						{Object.keys(form.health).map((n) => (
							<HealthFields
								key={n}
								label={Object.keys(form.health).length > 1 ? `${t('health.enable')} · ${n}` : undefined}
								value={form.health[n]}
								onChange={(v) => setForm((f) => ({ ...f, health: { ...f.health, [n]: v } }))}
							/>
						))}
					</Stack>
				</Paper>
			)}
			<Group justify="flex-end" gap="xs">
				{needsUp && !changed && (
					<Text size="xs" c="orange" mr="auto">
						{t('limits.pending')}
					</Text>
				)}
				<Button variant="default" leftSection={<Icon name="save" size={14} />} disabled={!changed || !!invalid || healthInvalid || saving || busy} onClick={() => save(false)}>
					{t('common.save')}
				</Button>
				<Button
					leftSection={<Icon name="up" size={14} />}
					disabled={(!changed && !needsUp) || !!invalid || healthInvalid || saving || busy || !a.info?.cliFound}
					onClick={() => (changed ? save(true) : onSave(content ?? '', true))}
				>
					{changed ? t('projects.saveUp') : t('projects.up')}
				</Button>
			</Group>
		</Stack>
	);
});
