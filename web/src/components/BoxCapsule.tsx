// A box as a card: state, resources and one row per script.
import type { ReactNode } from 'react';
import { Anchor, Box, Group, Paper, SimpleGrid, Stack, Text } from '@mantine/core';
import type { Box as BoxT } from '../lib/api';
import { bytes, cores, isFailure, since, stateTone } from '../lib/format';
import { t, tx } from '../lib/i18n';
import { Dot, HealthBadge, Meter, Tag, ToneBadge, boxHealth, toneVar, type Tone } from './ui';
import { DriverLabel } from './BoxDetails';

export function BoxCapsule({ box, cpu, memory, now = Date.now(), onOpen, maxScripts = 6, selected = false, actions }: { box: BoxT; cpu?: number; memory?: number; now?: number; onOpen?: () => void; maxScripts?: number; selected?: boolean; actions?: ReactNode }) {
	const running = box.state === 'running';
	let tone: Tone = stateTone(box.state);
	if (tone === 'ok' && box.scripts.some((s) => s.state === 'broken' || s.state === 'backoff' || s.health?.state === 'unhealthy')) tone = 'warn';
	const health = running ? boxHealth(box.scripts) : undefined;
	const memPct = memory && box.limits.memory ? Math.min(100, (memory / box.limits.memory) * 100) : 0;
	const cpuPct = cpu !== undefined && box.limits.cpu ? Math.min(100, (cpu / box.limits.cpu) * 100) : 0;
	const project = box.labels?.['tsbox.project'];

	return (
		<Paper
			withBorder
			radius="lg"
			p="sm"
			pl="md"
			style={{
				position: 'relative',
				overflow: 'hidden',
				borderColor: selected ? 'var(--mantine-primary-color-filled)' : undefined,
				boxShadow: `inset 3px 0 0 ${toneVar(tone)}`
			}}
		>
			<Group gap="xs" wrap="nowrap">
				<Anchor component="button" fw={600} c="var(--mantine-color-text)" truncate style={{ flex: 1, textAlign: 'left' }} onClick={onOpen}>
					{box.name}
				</Anchor>
				<HealthBadge health={health} />
				<ToneBadge tone={tone} dot>
					{tx('state', box.state)}
				</ToneBadge>
			</Group>
			{(project || running || box.driver) && (
				<Group gap={8} mt={4}>
					{project && <Tag name={project} />}
					{box.driver && <DriverLabel driver={box.driver} isolated={box.isolated} />}
					{running && (
						<Text size="11px" c="dimmed" ff="monospace">
							{since(box.started, now)}
						</Text>
					)}
				</Group>
			)}
			{running && (cpu !== undefined || memory !== undefined) && (
				<SimpleGrid cols={2} spacing="sm" mt="sm">
					<Meter label="CPU" value={cores(cpu)} pct={cpuPct} />
					<Meter label="RAM" value={bytes(memory)} pct={memPct} />
				</SimpleGrid>
			)}
			<Stack gap={2} mt="sm">
				{box.scripts.slice(0, maxScripts).map((s) => {
					const st = stateTone(s.state);
					return (
						<Group key={s.name} gap={8} wrap="nowrap" px={6} py={2} style={{ borderRadius: 6, background: 'var(--mantine-color-default-hover)' }}>
							<Dot tone={st} />
							<Text size="xs" ff="monospace" truncate style={{ flex: 1 }}>
								{s.name}
							</Text>
							{s.health?.state === 'unhealthy' && (
								<Text size="10px" c="red" title={s.health.lastError}>
									{t('health.unhealthy')}
								</Text>
							)}
							<Text size="11px" c={st === 'ok' ? 'dimmed' : toneVar(st)}>
								{tx('state', s.state)}
							</Text>
							{s.restarts > 0 && (
								<Text size="10px" c="orange" ff="monospace">
									↻{s.restarts}
								</Text>
							)}
							{s.lastExit && isFailure(s.lastExit.reason) && s.state !== 'running' && s.state !== 'ready' && (
								<Text size="10px" c="red" ff="monospace">
									{tx('reason', s.lastExit.reason)}
								</Text>
							)}
						</Group>
					);
				})}
				{box.scripts.length === 0 && (
					<Text size="11px" c="dimmed">
						{t('cap.noScripts')}
					</Text>
				)}
				{box.scripts.length > maxScripts && (
					<Text size="11px" c="dimmed">
						{t('cap.more', { n: box.scripts.length - maxScripts })}
					</Text>
				)}
			</Stack>
			{actions && (
				<Box mt="sm" pt={6} style={{ borderTop: '1px dashed var(--mantine-color-default-border)' }}>
					<Group gap={2} justify="flex-end">
						{actions}
					</Group>
				</Box>
			)}
		</Paper>
	);
}
