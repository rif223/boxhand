// Small shared building blocks: badges, tags, headers, meters, sparklines, empty states.
import type { ReactNode } from 'react';
import { ActionIcon, Badge, Box, Center, Group, Paper, Progress, Stack, Text, ThemeIcon, Title, Tooltip, type MantineColor } from '@mantine/core';
import { stateTone } from '../lib/format';
import { t, tx } from '../lib/i18n';
import { Icon } from './Icon';

export type Tone = 'ok' | 'warn' | 'bad' | 'busy' | 'idle';

export const toneColor: Record<Tone, MantineColor> = { ok: 'teal', warn: 'orange', bad: 'red', busy: 'indigo', idle: 'gray' };
/** CSS color of a tone, for dots and text. */
export const toneVar = (tone: Tone) =>
	({ ok: 'var(--bh-ok)', warn: 'var(--bh-warn)', bad: 'var(--bh-bad)', busy: 'var(--mantine-primary-color-filled)', idle: 'var(--bh-faint)' })[tone];

export function ToneBadge({ tone = 'idle', dot = false, children, size = 'sm' }: { tone?: Tone; dot?: boolean; children: ReactNode; size?: 'xs' | 'sm' }) {
	return (
		<Badge color={toneColor[tone]} variant={dot ? 'dot' : 'light'} size={size} radius="sm" tt="none" fw={500} style={{ flexShrink: 0, borderColor: dot ? 'var(--bh-line-2)' : undefined }}>
			{children}
		</Badge>
	);
}

/** A status as a colored dot and plain text. */
export function Status({ tone, children }: { tone: Tone; children: ReactNode }) {
	return (
		<span className="bh-status">
			<Dot tone={tone} pulse={tone === 'busy'} />
			{children}
		</span>
	);
}

export function StateBadge({ state }: { state: string }) {
	return <Status tone={stateTone(state)}>{tx('state', state)}</Status>;
}

/** A small ring gauge (0..100). */
export function Ring({ pct, label, size = 48, tone }: { pct: number; label: string; size?: number; tone?: Tone }) {
	const p = Math.max(0, Math.min(100, pct));
	const color = tone ? toneVar(tone) : p >= 85 ? 'var(--bh-bad)' : p >= 65 ? 'var(--bh-warn)' : 'var(--mantine-primary-color-filled)';
	return (
		<Box
			title={label}
			style={{
				width: size,
				height: size,
				borderRadius: '50%',
				display: 'grid',
				placeItems: 'center',
				background: `conic-gradient(${color} 0 ${p}%, var(--bh-line) 0)`,
				flexShrink: 0
			}}
		>
			<Box
				style={{ width: size - 10, height: size - 10, borderRadius: '50%', background: 'var(--bh-panel)', display: 'grid', placeItems: 'center' }}
				ff="monospace"
				fz={size >= 48 ? 11 : 10}
			>
				{Math.round(p)}%
			</Box>
		</Box>
	);
}

/** A small label whose color is derived from its name, so a tag always looks the same. */
export function Tag({ name }: { name: string }) {
	const colors: MantineColor[] = ['pink', 'grape', 'blue', 'cyan', 'green', 'yellow', 'orange'];
	let color: MantineColor;
	if (name === 'prod' || name === 'production') color = 'pink';
	else if (name === 'dev' || name === 'development') color = 'yellow';
	else if (name === 'test' || name === 'staging') color = 'blue';
	else {
		let h = 0;
		for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
		color = colors[h % colors.length];
	}
	return (
		<Badge color={color} variant="light" size="xs" radius="sm" tt="none">
			{name}
		</Badge>
	);
}

export function Dot({ tone, pulse }: { tone: Tone; pulse?: boolean }) {
	return (
		<Box
			component="span"
			className={pulse ? 'bh-pulse' : undefined}
			style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 99, flexShrink: 0, background: toneVar(tone) }}
		/>
	);
}

export function PageHeader({ title, count, live, sub, children }: { icon?: string; title: string; count?: number | string; live?: boolean; sub?: ReactNode; children?: ReactNode }) {
	return (
		<Group justify="space-between" mb="lg" gap="sm" wrap="wrap" align="flex-end">
			<div style={{ minWidth: 0 }}>
				<Group gap={10} wrap="nowrap">
					<Title order={1} fz={22} fw={600} lh={1.2} style={{ letterSpacing: '-0.02em', whiteSpace: 'nowrap' }}>
						{title}
					</Title>
					{count !== undefined && (
						<Text c="dimmed" ff="monospace" fz="sm">
							{count}
						</Text>
					)}
					{live !== undefined && (
						<Tooltip label={live ? t('common.live') : t('common.reconnecting')}>
							<Box style={{ display: 'flex' }}>
								<Dot tone={live ? 'ok' : 'idle'} pulse={live} />
							</Box>
						</Tooltip>
					)}
				</Group>
				{sub && (
					<Text c="dimmed" fz="sm" mt={2}>
						{sub}
					</Text>
				)}
			</div>
			{children && (
				<Group gap="xs" wrap="wrap">
					{children}
				</Group>
			)}
		</Group>
	);
}

/** An icon button with a tooltip (the label is also its accessible name). */
export function Act({
	icon,
	label,
	onClick,
	disabled,
	color,
	active,
	loading
}: {
	icon: string;
	label: string;
	onClick?: () => void;
	disabled?: boolean;
	color?: MantineColor;
	active?: boolean;
	loading?: boolean;
}) {
	return (
		<Tooltip label={label} openDelay={300} withinPortal>
			<ActionIcon
				variant={active ? 'light' : 'subtle'}
				color={color ?? (active ? undefined : 'gray')}
				aria-label={label}
				onClick={onClick}
				disabled={disabled}
				loading={loading}
			>
				<Icon name={icon} size={16} />
			</ActionIcon>
		</Tooltip>
	);
}

export function Meter({ label, value, pct }: { label: string; value: string; pct: number }) {
	return (
		<div>
			<Group justify="space-between" gap={4}>
				<Text size="10px" c="dimmed" ff="monospace">
					{label}
				</Text>
				<Text size="10px" ff="monospace">
					{value}
				</Text>
			</Group>
			<Progress value={pct} size={4} mt={3} radius="xl" transitionDuration={400} />
		</div>
	);
}

/** Small area chart for live values. max = fixed upper bound (e.g. the limit); otherwise auto. */
export function Sparkline({ values, max = 0, height = 48, color = 'var(--mantine-primary-color-filled)', label = '' }: { values: number[]; max?: number; height?: number; color?: string; label?: string }) {
	const W = 300;
	const top = Math.max(max, ...values, 1e-9) * (max ? 1 : 1.15);
	let points = '';
	if (values.length >= 2) {
		const step = W / (values.length - 1);
		points = values.map((v, i) => `${(i * step).toFixed(1)},${(height - (v / top) * (height - 2) - 1).toFixed(1)}`).join(' ');
	}
	return (
		<svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" style={{ width: '100%', height, display: 'block' }} role="img" aria-label={label}>
			{points ? (
				<>
					<polygon points={`0,${height} ${points} ${W},${height}`} fill={color} opacity={0.15} />
					<polyline points={points} fill="none" stroke={color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
				</>
			) : (
				<line x1={0} x2={W} y1={height - 1} y2={height - 1} stroke="var(--mantine-color-default-border)" />
			)}
		</svg>
	);
}

export function Empty({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
	return (
		<Center p="xl">
			<Stack align="center" gap="xs">
				<ThemeIcon variant="light" color="gray" size={44} radius="xl">
					<Icon name={icon} size={22} />
				</ThemeIcon>
				<Text fw={500}>{title}</Text>
				{children}
			</Stack>
		</Center>
	);
}

export function Loading() {
	return (
		<Text c="dimmed" ta="center" p="xl">
			{t('common.loading')}
		</Text>
	);
}

/** A bordered surface. */
export function Card({ children, p = 'md', ...rest }: { children: ReactNode; p?: string | number; style?: React.CSSProperties; className?: string }) {
	return (
		<Paper withBorder radius="md" p={p} {...rest}>
			{children}
		</Paper>
	);
}

/** Preformatted command output. */
export function Output({ text, color, mah = 260 }: { text: string; color?: string; mah?: number | string }) {
	return (
		<Box component="pre" className="bh-pre" mah={mah} c={color} m={0}>
			{text}
		</Box>
	);
}
