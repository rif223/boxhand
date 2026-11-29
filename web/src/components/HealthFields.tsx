// Health check of a script (tsbox: health() handler of @tsbox/core): on/off and its settings.
import { Checkbox, NumberInput, Select, SimpleGrid, Stack, TextInput } from '@mantine/core';
import type { HealthConfig } from '../lib/api';
import { t } from '../lib/i18n';

const units: Record<string, number> = { ns: 1, us: 1e3, µs: 1e3, ms: 1e6, s: 1e9, m: 60e9, h: 3600e9 };

/** "1m30s" → nanoseconds, NaN if it is not a Go duration; "" → 0. */
export function durationNs(v: string | undefined): number {
	const s = (v ?? '').trim();
	if (!s || s === '0') return 0;
	if (!/^(\d+(\.\d+)?(ns|us|µs|ms|s|m|h))+$/.test(s)) return NaN;
	let n = 0;
	for (const m of s.matchAll(/(\d+(?:\.\d+)?)(ns|us|µs|ms|s|m|h)/g)) n += Number(m[1]) * units[m[2]];
	return Math.round(n);
}

/** Nanoseconds → the shortest text like 30s, 5m or 1500ms. */
export function durationText(ns: number | undefined): string {
	if (!ns) return '';
	for (const [u, f] of [['h', 3600e9], ['m', 60e9], ['s', 1e9], ['ms', 1e6]] as const) if (ns % f === 0) return `${ns / f}${u}`;
	return `${ns}ns`;
}

/** The check as the box specification of tsboxd reports it (durations in nanoseconds). */
export type SpecHealth = { interval?: number; timeout?: number; retries?: number; startPeriod?: number; onUnhealthy?: string } | null | undefined;

export function healthFromSpec(h: SpecHealth): HealthConfig | null {
	if (!h) return null;
	const out: HealthConfig = {};
	if (h.interval) out.interval = durationText(h.interval);
	if (h.timeout) out.timeout = durationText(h.timeout);
	if (h.retries) out.retries = h.retries;
	if (h.startPeriod) out.startPeriod = durationText(h.startPeriod);
	if (h.onUnhealthy === 'restart' || h.onUnhealthy === 'none') out.onUnhealthy = h.onUnhealthy;
	return out;
}

/** One text per meaning, with the defaults of tsbox filled in, so {} and {interval: "30s"} compare equal. */
export function healthKey(h: HealthConfig | null | undefined): string {
	if (!h) return '';
	const interval = durationNs(h.interval) || 30e9;
	return JSON.stringify([interval, durationNs(h.timeout) || Math.min(5e9, interval), h.retries || 3, durationNs(h.startPeriod), h.onUnhealthy || 'none']);
}

/** An error message for invalid settings, else null. */
export function healthError(h: HealthConfig | null | undefined): string | null {
	if (!h) return null;
	const interval = durationNs(h.interval);
	const timeout = durationNs(h.timeout);
	if (Number.isNaN(interval) || (interval && interval < 1e9)) return t('health.badInterval');
	if (Number.isNaN(timeout) || timeout > (interval || 30e9)) return t('health.badTimeout');
	if (Number.isNaN(durationNs(h.startPeriod))) return t('health.badStart');
	if (h.retries !== undefined && !(Number.isInteger(h.retries) && h.retries >= 1 && h.retries <= 100)) return t('health.badRetries');
	return null;
}

/** Drops empty fields (they mean the default). */
export function cleanHealth(h: HealthConfig): HealthConfig {
	const out: HealthConfig = {};
	for (const k of ['interval', 'timeout', 'startPeriod'] as const) if (h[k]?.trim()) out[k] = h[k]!.trim();
	if (h.retries) out.retries = h.retries;
	if (h.onUnhealthy && h.onUnhealthy !== 'none') out.onUnhealthy = h.onUnhealthy;
	return out;
}

export function HealthFields({ value, onChange, label }: { value: HealthConfig | null; onChange: (v: HealthConfig | null) => void; label?: string }) {
	const err = healthError(value);
	const set = (patch: Partial<HealthConfig>) => onChange({ ...value, ...patch });
	return (
		<Stack gap="xs">
			<Checkbox label={label ?? t('health.enable')} checked={!!value} onChange={(e) => onChange(e.currentTarget.checked ? {} : null)} />
			{value && (
				<SimpleGrid cols={{ base: 2, sm: 5 }} spacing="xs">
					<TextInput size="xs" label={t('health.interval')} classNames={{ input: 'bh-mono' }} spellCheck={false} placeholder="30s" value={value.interval ?? ''} onChange={(e) => set({ interval: e.currentTarget.value })} />
					<TextInput size="xs" label={t('health.timeout')} classNames={{ input: 'bh-mono' }} spellCheck={false} placeholder="5s" value={value.timeout ?? ''} onChange={(e) => set({ timeout: e.currentTarget.value })} />
					<NumberInput size="xs" label={t('health.retries')} min={1} max={100} allowDecimal={false} placeholder="3" value={value.retries ?? ''} onChange={(v) => set({ retries: v === '' ? undefined : Number(v) })} />
					<TextInput size="xs" label={t('health.startPeriod')} classNames={{ input: 'bh-mono' }} spellCheck={false} placeholder="0s" value={value.startPeriod ?? ''} onChange={(e) => set({ startPeriod: e.currentTarget.value })} />
					<Select
						size="xs"
						label={t('health.onUnhealthy')}
						allowDeselect={false}
						data={[
							{ value: 'none', label: t('health.action.none') },
							{ value: 'restart', label: t('health.action.restart') }
						]}
						value={value.onUnhealthy ?? 'none'}
						onChange={(v) => set({ onUnhealthy: (v as 'none' | 'restart') ?? 'none' })}
					/>
				</SimpleGrid>
			)}
			{err && (
				<span role="alert" style={{ color: 'var(--mantine-color-error)', fontSize: 'var(--mantine-font-size-xs)' }}>
					{err}
				</span>
			)}
		</Stack>
	);
}
