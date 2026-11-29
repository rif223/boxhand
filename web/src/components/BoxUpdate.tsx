// Limits and script parameters of a box without a project file, changed in place (tsbox update): the old box
// keeps running until the new specification is built and checked.
import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react';
import { Autocomplete, Button, Group, NumberInput, Paper, SimpleGrid, Stack, Text, Textarea } from '@mantine/core';
import { api, type HealthConfig, type Inspect } from '../lib/api';
import { act } from '../lib/state';
import { t } from '../lib/i18n';
import { Icon } from './Icon';
import { ToneBadge } from './ui';
import type { Discardable } from './BoxSites';
import { HealthFields, cleanHealth, healthError, healthFromSpec, healthKey, type SpecHealth } from './HealthFields';

type Script = { name: string; params?: unknown; health?: SpecHealth };
type Form = { memory: string; cpu: number; pids: number; params: Record<string, string>; health: Record<string, HealthConfig | null> };

const toBytes = (v: string) => {
	const m = /^(\d+)(Ki|Mi|Gi)?$/.exec(v.trim());
	return m ? Number(m[1]) * ({ Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3 }[m[2] ?? ''] ?? 1) : NaN;
};
/** 268435456 → "256Mi" (whole units only, else bytes). */
const toSize = (n: number) => {
	for (const [u, f] of [['Gi', 1024 ** 3], ['Mi', 1024 ** 2], ['Ki', 1024]] as const) if (n >= f && n % f === 0) return `${n / f}${u}`;
	return String(n);
};
/** JSON text in one canonical form, so formatting alone is no change. */
const canon = (v: string) => {
	try {
		return v.trim() ? JSON.stringify(JSON.parse(v)) : '';
	} catch {
		return v.trim();
	}
};
const paramsText = (p: unknown) => (p === undefined || p === null ? '' : JSON.stringify(p, null, 2));

function fromBox(box: Inspect): Form {
	const scripts: Script[] = (box.spec as { scripts?: Script[] })?.scripts ?? [];
	return {
		memory: box.limits.memory ? toSize(box.limits.memory) : '',
		cpu: box.limits.cpu,
		pids: box.limits.pids,
		params: Object.fromEntries(scripts.map((s) => [s.name, paramsText(s.params)])),
		health: Object.fromEntries(scripts.map((s) => [s.name, healthFromSpec(s.health)]))
	};
}

function jsonError(text: string): string | null {
	if (!text.trim()) return null;
	try {
		JSON.parse(text);
		return null;
	} catch (e) {
		return (e as Error).message;
	}
}

export const BoxUpdate = forwardRef<Discardable, { box: Inspect; onDirty?: (d: boolean) => void; onDone?: () => void }>(function BoxUpdate({ box, onDirty, onDone }, ref) {
	const current = useMemo(() => fromBox(box), [box]);
	const key = JSON.stringify(current);
	const [form, setForm] = useState<Form>(current);
	const [base, setBase] = useState(key);
	const [saving, setSaving] = useState(false);

	// Takes over a changed box (e.g. after an update), never what is being edited.
	useEffect(() => {
		if (JSON.stringify(form) === base) setForm(current);
		setBase(key);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key]);
	useImperativeHandle(ref, () => ({ discard: () => setForm(current) }));

	const changedParams = Object.keys(form.params).filter((n) => canon(form.params[n]) !== canon(current.params[n] ?? ''));
	const changedHealth = Object.keys(form.health).filter((n) => healthKey(form.health[n]) !== healthKey(current.health[n]));
	const memoryChanged = toBytes(form.memory) !== box.limits.memory;
	const changed = memoryChanged || +form.cpu !== current.cpu || +form.pids !== current.pids || changedParams.length > 0 || changedHealth.length > 0;
	useEffect(() => onDirty?.(changed), [changed]); // eslint-disable-line react-hooks/exhaustive-deps

	let invalid: string | null = null;
	if (!(toBytes(form.memory) >= 32 * 1024 ** 2)) invalid = t('limits.badMemory');
	else if (!(+form.cpu >= 0.1 && +form.cpu <= 64)) invalid = t('limits.badCpu');
	else if (!(Number.isInteger(+form.pids) && +form.pids >= 8 && +form.pids <= 4096)) invalid = t('limits.badPids');
	const paramErrors = Object.fromEntries(Object.entries(form.params).map(([n, v]) => [n, jsonError(v)]));
	const anyParamError = Object.values(paramErrors).some(Boolean) || Object.values(form.health).some((h) => healthError(h));

	async function save() {
		if (invalid || anyParamError) return;
		setSaving(true);
		const ok = await act(t('box.updated', { name: box.name }), () =>
			api.updateBox(box.name, {
				memory: memoryChanged ? form.memory.trim() : undefined,
				cpu: +form.cpu !== current.cpu ? +form.cpu : undefined,
				pids: +form.pids !== current.pids ? +form.pids : undefined,
				params: changedParams.length ? Object.fromEntries(changedParams.map((n) => [n, form.params[n]])) : undefined,
				health: changedHealth.length ? Object.fromEntries(changedHealth.map((n) => [n, form.health[n] ? cleanHealth(form.health[n]!) : null])) : undefined
			})
		);
		setSaving(false);
		if (ok) onDone?.();
	}

	const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));
	return (
		<Stack gap="sm" maw={760}>
			<Paper withBorder radius="md" p="md">
				<Group gap="xs" mb="sm">
					<Text size="sm" fw={600}>
						{t('box.tab.limits')}
					</Text>
					{changed && <ToneBadge tone="warn">{t('projects.unsaved')}</ToneBadge>}
				</Group>
				<SimpleGrid cols={{ base: 1, sm: 3 }}>
					<Autocomplete label={t('run.memory')} classNames={{ input: 'bh-mono' }} spellCheck={false} data={['128Mi', '256Mi', '512Mi', '1Gi', '2Gi']} value={form.memory} onChange={(v) => set({ memory: v })} />
					<NumberInput label={t('run.cpu')} min={0.1} max={64} step={0.05} decimalScale={2} value={form.cpu} onChange={(v) => set({ cpu: Number(v) })} />
					<NumberInput label={t('run.pids')} min={8} max={4096} allowDecimal={false} value={form.pids} onChange={(v) => set({ pids: Number(v) })} />
				</SimpleGrid>
				{invalid && (
					<Text size="xs" c="red" mt="sm" role="alert">
						{invalid}
					</Text>
				)}
			</Paper>
			{Object.keys(form.params).length > 0 && (
				<Paper withBorder radius="md" p="md">
					<Text size="sm" fw={600} mb="sm">
						{t('run.params')}
					</Text>
					<Stack gap="sm">
						{Object.keys(form.params).map((n) => (
							<Textarea
								key={n}
								label={Object.keys(form.params).length > 1 ? n : undefined}
								classNames={{ input: 'bh-mono' }}
								autosize
								minRows={3}
								maxRows={12}
								spellCheck={false}
								value={form.params[n]}
								onChange={(e) => {
									const v = e.currentTarget.value;
									setForm((f) => ({ ...f, params: { ...f.params, [n]: v } }));
								}}
								placeholder='{"n": 1}'
								error={paramErrors[n]}
							/>
						))}
					</Stack>
				</Paper>
			)}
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
				<Button variant="default" disabled={!changed || saving} onClick={() => setForm(current)}>
					{t('common.cancel')}
				</Button>
				<Button leftSection={<Icon name="save" size={14} />} disabled={!changed || !!invalid || anyParamError} loading={saving} onClick={save}>
					{t('box.update')}
				</Button>
			</Group>
		</Stack>
	);
});
