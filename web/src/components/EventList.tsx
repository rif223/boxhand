import { Anchor, Group, Stack, Text } from '@mantine/core';
import { Link } from 'react-router';
import type { TsboxEvent } from '../lib/api';
import { dateTime, eventTone } from '../lib/format';
import { t, tx, txDetail } from '../lib/i18n';
import { Dot, ToneBadge } from './ui';

export function EventList({ events, showBox = true }: { events: TsboxEvent[]; showBox?: boolean }) {
	if (events.length === 0)
		return (
			<Text c="dimmed" ta="center" p="xl" size="sm">
				{t('events.empty')}
			</Text>
		);
	return (
		<Stack gap={0}>
			{events.map((e, i) => {
				const tone = eventTone(e.kind, e.exit?.reason);
				return (
					<Group key={i + e.at + e.kind} gap="md" wrap="nowrap" align="flex-start" px="md" py="sm" style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
						<div style={{ paddingTop: 6 }}>
							<Dot tone={tone} />
						</div>
						<div style={{ flex: 1, minWidth: 0 }}>
							<Group gap="xs">
								<Text size="sm" fw={500}>
									{tx('event', e.kind)}
								</Text>
								{showBox && (
									<Anchor component={Link} to={`/projects?box=${encodeURIComponent(e.box)}`} size="xs" ff="monospace">
										{e.box}
									</Anchor>
								)}
								{e.script && (
									<Text size="xs" c="dimmed" ff="monospace">
										/ {e.script}
									</Text>
								)}
								{e.exit && (
									<ToneBadge tone={tone === 'bad' ? 'bad' : 'idle'}>
										{tx('reason', e.exit.reason)}
										{e.exit.code ? ` · ${t('events.code', { n: e.exit.code })}` : ''}
										{e.exit.signal ? ` · ${e.exit.signal}` : ''}
									</ToneBadge>
								)}
							</Group>
							{(e.detail || e.exit?.detail) && (
								<Text size="xs" c="dimmed" ff="monospace" mt={4} style={{ wordBreak: 'break-all' }}>
									{txDetail(e.detail || e.exit?.detail || '')}
								</Text>
							)}
							{e.payload !== undefined && (
								<Text size="xs" ff="monospace" mt={4} style={{ wordBreak: 'break-all' }}>
									{JSON.stringify(e.payload)}
								</Text>
							)}
						</div>
						<Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>
							{dateTime(e.at)}
						</Text>
					</Group>
				);
			})}
		</Stack>
	);
}
