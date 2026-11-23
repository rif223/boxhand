import { useState } from 'react';
import { Button, Group } from '@mantine/core';
import { api, type Box } from '../lib/api';
import { act, confirmIf } from '../lib/state';
import { t } from '../lib/i18n';
import { Icon } from './Icon';

export const isRunning = (b: { state: string }) => ['running', 'starting', 'stopping'].includes(b.state);

/** Start/stop, restart and remove of one box, as buttons. */
export function BoxActions({ box, env, onChange }: { box: Box; env?: string; onChange?: () => void }) {
	const [busy, setBusy] = useState(false);
	const running = isRunning(box);

	async function run(label: string, fn: () => Promise<unknown>) {
		setBusy(true);
		await act(label, fn);
		setBusy(false);
		onChange?.();
	}
	async function remove() {
		const msg = running ? t('box.confirmRemoveRunning', { name: box.name }) : t('box.confirmRemove', { name: box.name });
		if (!(await confirmIf(msg))) return;
		run(t('box.removed', { name: box.name }), () => api.remove(box.name, running, env));
	}

	return (
		<Group gap={6}>
			{running ? (
				<Button size="xs" variant="default" leftSection={<Icon name="stop" size={14} />} disabled={busy} onClick={() => run(t('box.stopped', { name: box.name }), () => api.action(box.name, 'stop', env))}>
					{t('common.stop')}
				</Button>
			) : (
				<Button size="xs" variant="default" leftSection={<Icon name="play" size={14} />} disabled={busy} onClick={() => run(t('box.started', { name: box.name }), () => api.action(box.name, 'start', env))}>
					{t('common.start')}
				</Button>
			)}
			<Button size="xs" variant="default" leftSection={<Icon name="restart" size={14} />} disabled={busy} onClick={() => run(t('box.restarted', { name: box.name }), () => api.action(box.name, 'restart', env))}>
				{t('common.restart')}
			</Button>
			<Button size="xs" color="red" variant="light" leftSection={<Icon name="trash" size={14} />} disabled={busy} onClick={remove}>
				{t('common.remove')}
			</Button>
		</Group>
	);
}
