// API tokens for scripts and monitoring, for example Prometheus.
import { useEffect, useState } from 'react';
import { Alert, Box, Button, CopyButton, Group, Modal, Paper, Select, Stack, Table, Text, TextInput } from '@mantine/core';
import { api, type ApiToken, type Role } from '../lib/api';
import { act, app, confirmIf } from '../lib/state';
import { dateTime } from '../lib/format';
import { t } from '../lib/i18n';
import { Icon } from './Icon';
import { Act, Loading, ToneBadge } from './ui';

export function TokenManager() {
	const [tokens, setTokens] = useState<ApiToken[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [open, setOpen] = useState(false);
	const [name, setName] = useState('');
	const [role, setRole] = useState<Role>('viewer');
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [secret, setSecret] = useState<string | null>(null); // shown once, right after creating

	async function load() {
		try {
			setTokens(await api.tokens());
		} catch (e) {
			app.toast((e as Error).message, 'bad');
		}
		setLoaded(true);
	}
	useEffect(() => {
		load();
	}, []);

	function start() {
		setName('');
		setRole('viewer');
		setError(null);
		setSecret(null);
		setOpen(true);
	}
	// Closing the dialog drops the secret from memory.
	function close() {
		setOpen(false);
		setSecret(null);
	}
	async function create(e: React.FormEvent) {
		e.preventDefault();
		setBusy(true);
		setError(null);
		try {
			const r = await api.addToken(name.trim(), role);
			setSecret(r.secret);
			await load();
		} catch (err) {
			setError((err as Error).message);
		}
		setBusy(false);
	}
	async function remove(x: ApiToken) {
		if (!(await confirmIf(t('tokens.confirmRemove', { name: x.name })))) return;
		await act(t('tokens.removed', { name: x.name }), async () => {
			await api.removeToken(x.id);
			return true;
		});
		await load();
	}

	return (
		<Box className="bh-col">
			<Group justify="flex-end" mb="sm">
				<Button leftSection={<Icon name="plus" size={14} />} onClick={start}>
					{t('tokens.add')}
				</Button>
			</Group>
			<Paper withBorder radius="md" className="bh-fill bh-cq">
				{!loaded ? (
					<Loading />
				) : tokens.length === 0 ? (
					<Text c="dimmed" ta="center" p="xl" size="sm">
						{t('tokens.empty')}
					</Text>
				) : (
					<Table className="bh-table bh-t-tok" verticalSpacing="xs">
						<Table.Thead>
							<Table.Tr>
								<Table.Th>{t('tokens.name')}</Table.Th>
								<Table.Th>{t('users.role')}</Table.Th>
								<Table.Th>{t('tokens.owner')}</Table.Th>
								<Table.Th>{t('users.created_at')}</Table.Th>
								<Table.Th>{t('tokens.used')}</Table.Th>
								<Table.Th ta="right">{t('boxes.col.actions')}</Table.Th>
							</Table.Tr>
						</Table.Thead>
						<Table.Tbody>
							{tokens.map((x) => (
								<Table.Tr key={x.id}>
									<Table.Td fw={500}>{x.name}</Table.Td>
									<Table.Td>
										<ToneBadge tone={x.role === 'admin' ? 'warn' : 'idle'}>{x.role === 'admin' ? t('role.admin') : t('role.viewer')}</ToneBadge>
									</Table.Td>
									<Table.Td fz="xs">{x.owner || '–'}</Table.Td>
									<Table.Td fz="xs" c="dimmed">
										{dateTime(x.created)}
									</Table.Td>
									<Table.Td fz="xs" c="dimmed">
										{x.used ? dateTime(x.used) : t('common.never')}
									</Table.Td>
									<Table.Td>
										<Group justify="flex-end">
											<Act icon="trash" label={t('tokens.remove', { name: x.name })} color="red" onClick={() => remove(x)} />
										</Group>
									</Table.Td>
								</Table.Tr>
							))}
						</Table.Tbody>
					</Table>
				)}
			</Paper>
			<Paper withBorder radius="md" p="md" mt="md">
				<Text size="sm" fw={500} mb="xs">
					{t('tokens.metrics')}
				</Text>
				<Box component="pre" className="bh-pre" m={0}>{`curl -H "Authorization: Bearer <token>" ${location.origin}/api/metrics`}</Box>
			</Paper>

			<Modal opened={open} onClose={close} title={t('tokens.add')} size="md" centered>
				{secret ? (
					<Stack gap="sm">
						<Alert color="orange" variant="light" p="xs">
							{t('tokens.once')}
						</Alert>
						<TextInput readOnly aria-label={t('tokens.secret')} classNames={{ input: 'bh-mono' }} value={secret} onFocus={(e) => e.currentTarget.select()} />
						<Group justify="flex-end">
							<CopyButton value={secret}>
								{({ copied, copy }) => (
									<Button variant="default" leftSection={<Icon name={copied ? 'check' : 'file'} size={14} />} onClick={copy}>
										{copied ? t('tokens.copied') : t('tokens.copy')}
									</Button>
								)}
							</CopyButton>
							<Button onClick={close}>{t('tokens.done')}</Button>
						</Group>
					</Stack>
				) : (
					<form onSubmit={create}>
						<Stack gap="sm">
							<TextInput label={t('tokens.name')} required maxLength={40} placeholder="prometheus" value={name} onChange={(e) => setName(e.currentTarget.value)} />
							<Select
								label={t('users.role')}
								allowDeselect={false}
								value={role}
								onChange={(v) => setRole((v as Role) ?? 'viewer')}
								data={[
									{ value: 'viewer', label: t('role.viewer') },
									{ value: 'admin', label: t('role.admin') }
								]}
							/>
							{error && (
								<Alert color="red" variant="light" p="xs" role="alert">
									{error}
								</Alert>
							)}
							<Group justify="flex-end">
								<Button variant="default" onClick={close}>
									{t('common.cancel')}
								</Button>
								<Button type="submit" loading={busy}>
									{t('tokens.create')}
								</Button>
							</Group>
						</Stack>
					</form>
				)}
			</Modal>
		</Box>
	);
}
