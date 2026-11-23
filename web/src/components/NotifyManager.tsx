// Notification channels: table + dialog, with a test button per channel.
import { useEffect, useState } from 'react';
import { Box, Button, Checkbox, Chip, Group, Modal, Paper, PasswordInput, Select, SimpleGrid, Stack, Switch, Table, Text, TextInput } from '@mantine/core';
import { api, type Channel } from '../lib/api';
import { act, app, confirmIf, useApp } from '../lib/state';
import { t, type Key } from '../lib/i18n';
import { Icon } from './Icon';
import { Act, Empty, Loading, ToneBadge } from './ui';

const placeholder: Record<string, string> = {
	ntfy: 'https://ntfy.sh/my-boxhand',
	discord: 'https://discord.com/api/webhooks/…',
	slack: 'https://hooks.slack.com/services/…',
	gotify: 'https://gotify.example.com',
	webhook: 'https://example.com/hooks/boxhand'
};

export function NotifyManager() {
	const a = useApp();
	const [channels, setChannels] = useState<Channel[]>([]);
	const [kinds, setKinds] = useState<string[]>([]);
	const [types, setTypes] = useState<string[]>(['ntfy', 'discord', 'slack', 'gotify', 'webhook']);
	const [loaded, setLoaded] = useState(false);
	const [busy, setBusy] = useState<string | null>(null);
	const [editing, setEditing] = useState<Partial<Channel> | null>(null);

	async function load() {
		try {
			const r = await api.channels();
			setChannels(r.channels ?? []);
			setKinds(r.kinds);
			setTypes(r.types);
		} catch (e) {
			app.toast((e as Error).message, 'bad');
		}
		setLoaded(true);
	}
	useEffect(() => {
		load();
	}, []);

	const newChannel = () => setEditing({ name: '', type: 'ntfy', url: '', token: '', events: [...kinds], envs: [], enabled: true });
	const set = (patch: Partial<Channel>) => setEditing((e) => (e ? { ...e, ...patch } : e));
	async function save(e: React.FormEvent) {
		e.preventDefault();
		if (!editing) return;
		const r = await act(t('ntf.saved'), () => api.saveChannel(editing));
		if (r) {
			setEditing(null);
			load();
		}
	}
	async function test(c: Channel) {
		setBusy(c.id);
		await act(t('ntf.tested'), () => api.testChannel(c.id));
		setBusy(null);
	}
	async function toggle(c: Channel) {
		await act(t('ntf.saved'), () => api.saveChannel({ ...c, enabled: !c.enabled }));
		load();
	}
	async function remove(c: Channel) {
		if (!(await confirmIf(t('ntf.confirmRemove', { name: c.name })))) return;
		await act(t('ntf.removed'), () => api.removeChannel(c.id));
		load();
	}
	const kindLabel = (k: string) => t(`ntf.kind.${k}` as Key);
	const envName = (id: string) => a.envs.find((e) => e.id === id)?.name ?? id;

	return (
		<Box className="bh-col">
			<Group justify="flex-end" mb="sm">
				<Button leftSection={<Icon name="plus" size={14} />} onClick={newChannel}>
					{t('ntf.add')}
				</Button>
			</Group>
			<Paper withBorder radius="md" className="bh-fill bh-cq">
				{!loaded ? (
					<Loading />
				) : channels.length === 0 ? (
					<Empty icon="bell" title={t('ntf.none')}>
						<Button mt="xs" leftSection={<Icon name="plus" size={14} />} onClick={newChannel}>
							{t('ntf.add')}
						</Button>
					</Empty>
				) : (
					<Table className="bh-table bh-t-ntf" verticalSpacing="xs">
						<Table.Thead>
							<Table.Tr>
								<Table.Th>{t('ntf.col.name')}</Table.Th>
								<Table.Th>{t('ntf.col.type')}</Table.Th>
								<Table.Th>{t('ntf.col.events')}</Table.Th>
								<Table.Th>{t('ntf.col.envs')}</Table.Th>
								<Table.Th>{t('ntf.enabled')}</Table.Th>
								<Table.Th ta="right">{t('envs.col.actions')}</Table.Th>
							</Table.Tr>
						</Table.Thead>
						<Table.Tbody>
							{channels.map((c) => (
								<Table.Tr key={c.id} style={{ opacity: c.enabled ? 1 : 0.6 }}>
									<Table.Td>
										<Text size="sm" fw={500}>
											{c.name}
										</Text>
										<Text size="11px" c="dimmed" ff="monospace" truncate maw={280} title={c.url}>
											{c.url}
										</Text>
									</Table.Td>
									<Table.Td>
										<ToneBadge tone="busy">{c.type}</ToneBadge>
									</Table.Td>
									<Table.Td>
										<Text size="xs" truncate maw={300} title={c.events.map(kindLabel).join(', ')}>
											{c.events.length === kinds.length ? t('dash.all') : c.events.map(kindLabel).join(', ')}
										</Text>
									</Table.Td>
									<Table.Td>
										<Text size="xs">{c.envs?.length ? c.envs.map(envName).join(', ') : t('ntf.allEnvs')}</Text>
									</Table.Td>
									<Table.Td>
										<Switch size="sm" checked={c.enabled} onChange={() => toggle(c)} aria-label={t('ntf.enabled')} />
									</Table.Td>
									<Table.Td>
										<Group gap={2} justify="flex-end" wrap="nowrap">
											<Act icon="send" label={t('ntf.test')} loading={busy === c.id} onClick={() => test(c)} />
											<Act icon="pencil" label={t('ntf.edit')} onClick={() => setEditing({ ...c, envs: [...(c.envs ?? [])], events: [...c.events] })} />
											<Act icon="trash" label={t('common.remove')} color="red" onClick={() => remove(c)} />
										</Group>
									</Table.Td>
								</Table.Tr>
							))}
						</Table.Tbody>
					</Table>
				)}
			</Paper>

			<Modal opened={!!editing} onClose={() => setEditing(null)} title={editing?.id ? t('ntf.edit') : t('ntf.add')} size="lg" centered>
				{editing && (
					<form onSubmit={save}>
						<Stack>
							<SimpleGrid cols={{ base: 1, sm: 2 }}>
								<TextInput label={t('ntf.name')} required value={editing.name ?? ''} onChange={(e) => set({ name: e.currentTarget.value })} placeholder={t('ntf.namePlaceholder')} />
								<Select label={t('ntf.type')} allowDeselect={false} data={types} value={editing.type ?? 'ntfy'} onChange={(v) => set({ type: v as Channel['type'] })} />
							</SimpleGrid>
							<TextInput label={t('ntf.url')} required type="url" classNames={{ input: 'bh-mono' }} value={editing.url ?? ''} onChange={(e) => set({ url: e.currentTarget.value })} placeholder={placeholder[editing.type ?? 'webhook']} />
							{(editing.type === 'gotify' || editing.type === 'ntfy') && (
								<PasswordInput label={t('ntf.token')} autoComplete="off" required={editing.type === 'gotify'} value={editing.token ?? ''} onChange={(e) => set({ token: e.currentTarget.value })} />
							)}
							<div>
								<Text size="sm" fw={500} mb={6}>
									{t('ntf.events')}
								</Text>
								<Chip.Group multiple value={editing.events ?? []} onChange={(v) => set({ events: v })}>
									<Group gap={6}>
										{kinds.map((k) => (
											<Chip key={k} value={k} size="xs">
												{kindLabel(k)}
											</Chip>
										))}
									</Group>
								</Chip.Group>
							</div>
							<div>
								<Text size="sm" fw={500} mb={6}>
									{t('ntf.envs')}
								</Text>
								<Group gap={6}>
									<Chip size="xs" checked={!editing.envs?.length} onChange={() => set({ envs: [] })}>
										{t('ntf.allEnvs')}
									</Chip>
									<Chip.Group multiple value={editing.envs ?? []} onChange={(v) => set({ envs: v })}>
										{a.envs.map((e) => (
											<Chip key={e.id} value={e.id} size="xs">
												{e.name}
											</Chip>
										))}
									</Chip.Group>
								</Group>
							</div>
							<Checkbox label={t('ntf.enabled')} checked={!!editing.enabled} onChange={(e) => set({ enabled: e.currentTarget.checked })} />
							<Group justify="flex-end">
								<Button variant="default" onClick={() => setEditing(null)}>
									{t('common.cancel')}
								</Button>
								<Button type="submit" disabled={!editing.events?.length}>
									{t('common.save')}
								</Button>
							</Group>
						</Stack>
					</form>
				)}
			</Modal>
		</Box>
	);
}
