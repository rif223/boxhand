// Quarantined boxes never restart on their own, so this says why they stopped and offers the way back.
import { useState } from 'react';
import { Alert, Button, Group, Text } from '@mantine/core';
import { api } from '../lib/api';
import { app, useApp } from '../lib/state';
import { t } from '../lib/i18n';
import { Icon } from './Icon';

export function QuarantineBanner({ boxes, env, envName = '', onChange }: { boxes: { name: string; state: string }[]; env: string; envName?: string; onChange?: () => void }) {
	const a = useApp();
	const [busy, setBusy] = useState(false);
	const names = boxes.filter((b) => b.state === 'quarantined').map((b) => b.name);
	if (!names.length) return null;

	async function restartAll() {
		setBusy(true);
		const failed: string[] = [];
		for (const name of names) {
			try {
				await api.action(name, 'start', env);
			} catch {
				failed.push(name);
			}
		}
		setBusy(false);
		if (failed.length) app.toast(t('quarantine.failed', { n: failed.length, total: names.length, names: failed.join(', ') }), 'bad');
		else app.toast(t('quarantine.done', { n: names.length }));
		onChange?.();
	}

	return (
		<Alert color="red" variant="light" mb="md" icon={<Icon name="alert" size={18} />} role="status">
			<Group justify="space-between" wrap="nowrap" gap="md">
				<div style={{ minWidth: 0 }}>
					<Text size="sm" fw={600}>
						{t('quarantine.title', { n: names.length })}
						{envName && (
							<Text span c="dimmed" fw={400}>
								{' '}
								· {envName}
							</Text>
						)}
					</Text>
					<Text size="xs" c="dimmed" ff="monospace" truncate title={names.join(', ')}>
						{names.join(', ')}
					</Text>
				</div>
				{a.canEdit && (
					<Button color="red" size="xs" leftSection={<Icon name="restart" size={14} />} loading={busy} onClick={restartAll}>
						{t('quarantine.restart')}
					</Button>
				)}
			</Group>
		</Alert>
	);
}
