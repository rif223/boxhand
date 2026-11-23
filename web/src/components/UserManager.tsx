// Accounts (admins only). The first account is created on the setup page.
import { useEffect, useState } from 'react';
import { Box, Alert, Button, Group, Modal, Paper, PasswordInput, Select, Stack, Table, Text, TextInput, Tooltip } from '@mantine/core';
import { api, type Role, type UserInfo } from '../lib/api';
import { act, app, confirmIf, useApp } from '../lib/state';
import { ask } from '../lib/dialogs';
import { dateTime } from '../lib/format';
import { t } from '../lib/i18n';
import { Icon } from './Icon';
import { Act, Loading, Status, ToneBadge } from './ui';

const MIN = 10;
type Mode = 'add' | 'password';

export function UserManager() {
	const a = useApp();
	const [users, setUsers] = useState<UserInfo[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [mode, setMode] = useState<Mode | null>(null);
	const [target, setTarget] = useState<UserInfo | null>(null);
	const [name, setName] = useState('');
	const [role, setRole] = useState<Role>('viewer');
	const [password, setPassword] = useState('');
	const [confirmPw, setConfirmPw] = useState('');
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const meId = a.auth?.user?.id;
	const activeAdmins = users.filter((u) => u.role === 'admin' && !u.disabled).length;
	const lastAdmin = (u: UserInfo) => u.role === 'admin' && !u.disabled && activeAdmins <= 1;

	async function load() {
		try {
			setUsers(await api.users());
		} catch (e) {
			app.toast((e as Error).message, 'bad');
		}
		setLoaded(true);
	}
	useEffect(() => {
		load();
	}, []);

	function openDialog(m: Mode, u: UserInfo | null = null) {
		setMode(m);
		setTarget(u);
		setName('');
		setRole('viewer');
		setPassword('');
		setConfirmPw('');
		setError(null);
	}

	async function submit(e: React.FormEvent) {
		e.preventDefault();
		setError(null);
		if (password.length < MIN) return setError(t('auth.minLength', { n: MIN }));
		if (password !== confirmPw) return setError(t('auth.mismatch'));
		setBusy(true);
		try {
			if (mode === 'add') {
				await api.addUser(name.trim(), password, role);
				app.toast(t('users.created', { name: name.trim() }));
			} else if (target) {
				await api.updateUser(target.id, { password });
				app.toast(t('auth.passwordChanged'));
				if (target.id === meId) return location.reload(); // the change ended this session too
			}
			setMode(null);
			await load();
		} catch (err) {
			setError((err as Error).message);
		}
		setBusy(false);
	}

	/** Changing one's own account ends the session, so that gets a warning. */
	async function change(u: UserInfo, patch: { role?: Role; disabled?: boolean }) {
		const self = u.id === meId;
		if (self && !(await ask(t('users.confirmSelf')))) return load();
		const r = await act(t('users.saved'), () => api.updateUser(u.id, patch));
		if (r && self) return location.reload();
		await load();
	}

	async function remove(u: UserInfo) {
		if (!(await confirmIf(t('users.confirmRemove', { name: u.name })))) return;
		const ok = await act(t('users.removed', { name: u.name }), async () => {
			await api.removeUser(u.id);
			return true;
		});
		if (ok && u.id === meId) return location.reload();
		await load();
	}

	if (!loaded) return <Loading />;
	return (
		<Box className="bh-col">
			<Group justify="flex-end" mb="sm">
				<Button leftSection={<Icon name="plus" size={14} />} onClick={() => openDialog('add')}>
					{t('users.add')}
				</Button>
			</Group>
			<Paper withBorder radius="md" className="bh-fill bh-cq">
				<Table className="bh-table bh-t-usr" verticalSpacing="xs">
					<Table.Thead>
						<Table.Tr>
							<Table.Th>{t('auth.name')}</Table.Th>
							<Table.Th>{t('users.role')}</Table.Th>
							<Table.Th>{t('users.status')}</Table.Th>
							<Table.Th>{t('users.created_at')}</Table.Th>
							<Table.Th ta="right">{t('boxes.col.actions')}</Table.Th>
						</Table.Tr>
					</Table.Thead>
					<Table.Tbody>
						{users.map((u) => (
							<Table.Tr key={u.id} style={{ opacity: u.disabled ? 0.6 : 1 }}>
								<Table.Td>
									<Group gap="xs">
										<Text size="sm" fw={500}>
											{u.name}
										</Text>
										{u.id === meId && <ToneBadge tone="busy">{t('users.you')}</ToneBadge>}
									</Group>
								</Table.Td>
								<Table.Td>
									<Tooltip label={t('users.lastAdmin')} disabled={!lastAdmin(u)}>
										<Select
											size="xs"
											w={150}
											allowDeselect={false}
											aria-label={t('users.role')}
											disabled={lastAdmin(u)}
											value={u.role}
											onChange={(v) => v && v !== u.role && change(u, { role: v as Role })}
											data={[
												{ value: 'admin', label: t('role.admin') },
												{ value: 'viewer', label: t('role.viewer') }
											]}
										/>
									</Tooltip>
								</Table.Td>
								<Table.Td>
									{u.disabled ? <Status tone="idle">{t('users.disabled')}</Status> : <Status tone="ok">{t('users.active')}</Status>}
								</Table.Td>
								<Table.Td>
									<Text size="xs" c="dimmed">
										{dateTime(u.created)}
									</Text>
								</Table.Td>
								<Table.Td>
									<Group gap={2} justify="flex-end" wrap="nowrap">
										<Act icon="key" label={t('users.setPassword')} onClick={() => openDialog('password', u)} />
										<Act icon={u.disabled ? 'play' : 'stop'} label={u.disabled ? t('users.enable') : t('users.disable')} disabled={lastAdmin(u)} onClick={() => change(u, { disabled: !u.disabled })} />
										<Act icon="trash" label={lastAdmin(u) ? t('users.lastAdmin') : t('common.remove')} color="red" disabled={lastAdmin(u)} onClick={() => remove(u)} />
									</Group>
								</Table.Td>
							</Table.Tr>
						))}
					</Table.Tbody>
				</Table>
			</Paper>

			<Modal opened={mode !== null} onClose={() => setMode(null)} title={mode === 'add' ? t('users.add') : t('users.passwordFor', { name: target?.name ?? '' })} size="sm" centered>
				<form onSubmit={submit}>
					<Stack gap="sm">
						{mode === 'add' && (
							<>
								<TextInput label={t('auth.name')} required maxLength={32} autoComplete="off" value={name} onChange={(e) => setName(e.currentTarget.value)} />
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
							</>
						)}
						<PasswordInput label={t('auth.new')} required autoComplete="new-password" value={password} onChange={(e) => setPassword(e.currentTarget.value)} />
						<PasswordInput label={t('auth.confirm')} required autoComplete="new-password" value={confirmPw} onChange={(e) => setConfirmPw(e.currentTarget.value)} />
						{error && (
							<Alert color="red" variant="light" p="xs" role="alert">
								{error}
							</Alert>
						)}
						<Group justify="flex-end">
							<Button variant="default" onClick={() => setMode(null)}>
								{t('common.cancel')}
							</Button>
							<Button type="submit" loading={busy}>
								{mode === 'password' ? t('common.save') : t('auth.create')}
							</Button>
						</Group>
					</Stack>
				</form>
			</Modal>
		</Box>
	);
}
