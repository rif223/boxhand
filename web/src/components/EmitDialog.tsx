// Sends an inbox message (tsbox emit) to the scripts of a running box.
import { useEffect, useState } from 'react';
import { Button, Group, Modal, Select, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { api } from '../lib/api';
import { act } from '../lib/state';
import { t } from '../lib/i18n';
import { Icon } from './Icon';

export function EmitDialog({ box, scripts, open, onClose }: { box: string; scripts: string[]; open: boolean; onClose: () => void }) {
	const [topic, setTopic] = useState('');
	const [data, setData] = useState('');
	const [script, setScript] = useState('');
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		if (open) setScript('');
	}, [open]);

	let dataError: string | null = null;
	if (data.trim()) {
		try {
			JSON.parse(data);
		} catch (e) {
			dataError = (e as Error).message;
		}
	}
	const topicOk = topic.trim().length > 0 && topic.trim().length <= 64;

	async function submit(e: React.FormEvent) {
		e.preventDefault();
		if (!topicOk || dataError) return;
		setBusy(true);
		let delivered = 0;
		const r = await act(t('emit.sent'), async () => {
			const res = await api.emit(box, { topic: topic.trim(), data: data.trim() || undefined, script: script || undefined });
			delivered = res.delivered;
			if (delivered === 0) throw new Error(t('emit.noSubscriber'));
			return res;
		});
		setBusy(false);
		if (r && delivered > 0) onClose();
	}

	return (
		<Modal
			opened={open}
			onClose={onClose}
			centered
			zIndex={400}
			title={
				<Group gap="xs">
					<Icon name="send" size={18} />
					<Text fw={600}>{t('emit.title')}</Text>
					<Text size="xs" c="dimmed" ff="monospace">
						{box}
					</Text>
				</Group>
			}
		>
			<form onSubmit={submit}>
				<Stack>
					<TextInput label={t('emit.topic')} required classNames={{ input: 'bh-mono' }} maxLength={64} spellCheck={false} value={topic} onChange={(e) => setTopic(e.currentTarget.value)} placeholder="ping" data-autofocus />
					<Textarea label={t('emit.data')} classNames={{ input: 'bh-mono' }} autosize minRows={2} maxRows={10} spellCheck={false} value={data} onChange={(e) => setData(e.currentTarget.value)} placeholder='{"n": 1}' error={dataError} />
					{scripts.length > 1 && (
						<Select
							label={t('emit.script')}
							allowDeselect={false}
							data={[{ value: '', label: t('emit.allScripts') }, ...scripts.map((s) => ({ value: s, label: s }))]}
							value={script}
							onChange={(v) => setScript(v ?? '')}
						/>
					)}
					<Group justify="flex-end">
						<Button variant="default" onClick={onClose}>
							{t('common.cancel')}
						</Button>
						<Button type="submit" leftSection={<Icon name="send" size={14} />} loading={busy} disabled={!topicOk || !!dataError}>
							{t('emit.submit')}
						</Button>
					</Group>
				</Stack>
			</form>
		</Modal>
	);
}
