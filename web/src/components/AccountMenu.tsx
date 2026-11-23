// Top-right menu of the logged-in user: role, change password, log out.
import { useState } from 'react';
import { Alert, Avatar, Button, Group, Menu, Modal, PasswordInput, Stack, Text, UnstyledButton } from '@mantine/core';
import { api } from '../lib/api';
import { app, useApp } from '../lib/state';
import { t } from '../lib/i18n';
import { Icon } from './Icon';

const MIN = 10;

export function AccountMenu({ compact = false }: { compact?: boolean }) {
	const a = useApp();
	const user = a.auth?.user;
	const [open, setOpen] = useState(false);
	const [current, setCurrent] = useState('');
	const [next, setNext] = useState('');
	const [confirmPw, setConfirmPw] = useState('');
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	if (!user) return null;

	function changePassword() {
		setCurrent('');
		setNext('');
		setConfirmPw('');
		setError(null);
		setOpen(true);
	}

	async function submit(e: React.FormEvent) {
		e.preventDefault();
		setError(null);
		if (next.length < MIN) return setError(t('auth.minLength', { n: MIN }));
		if (next !== confirmPw) return setError(t('auth.mismatch'));
		setBusy(true);
		try {
			await api.changePassword(current, next);
			setOpen(false);
			app.toast(t('auth.passwordChanged'));
		} catch (err) {
			setError((err as Error).message);
		}
		setBusy(false);
	}

	async function logout() {
		try {
			await api.logout();
		} finally {
			location.assign('/');
		}
	}

	return (
		<>
			<Menu position="top-start" width={220} shadow="md">
				<Menu.Target>
					<UnstyledButton aria-label={t('auth.account')} style={{ minWidth: 0, flex: compact ? undefined : 1 }}>
						<Group gap={8} wrap="nowrap">
							<Avatar size={26} radius="xl" color="brand" variant="light" fz={11}>
								{user.name.slice(0, 2).toUpperCase()}
							</Avatar>
							{!compact && (
								<Text fz="sm" truncate>
									{user.name}
								</Text>
							)}
						</Group>
					</UnstyledButton>
				</Menu.Target>
				<Menu.Dropdown>
					<Stack gap={0} px="sm" py={6}>
						<Text size="sm" fw={600} truncate>
							{user.name}
						</Text>
						<Text size="xs" c="dimmed">
							{user.role === 'admin' ? t('role.admin') : t('role.viewer')}
						</Text>
					</Stack>
					<Menu.Divider />
					<Menu.Item leftSection={<Icon name="key" size={14} />} onClick={changePassword}>
						{t('auth.changePassword')}
					</Menu.Item>
					<Menu.Item leftSection={<Icon name="logout" size={14} />} onClick={logout}>
						{t('auth.logout')}
					</Menu.Item>
				</Menu.Dropdown>
			</Menu>
			<Modal opened={open} onClose={() => setOpen(false)} title={t('auth.changePassword')} centered size="sm">
				<form onSubmit={submit}>
					<Stack gap="sm">
						<input hidden readOnly autoComplete="username" value={user.name} />
						<PasswordInput label={t('auth.current')} required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.currentTarget.value)} />
						<PasswordInput label={t('auth.new')} required autoComplete="new-password" value={next} onChange={(e) => setNext(e.currentTarget.value)} />
						<PasswordInput label={t('auth.confirm')} required autoComplete="new-password" value={confirmPw} onChange={(e) => setConfirmPw(e.currentTarget.value)} />
						{error && (
							<Alert color="red" variant="light" p="xs" role="alert">
								{error}
							</Alert>
						)}
						<Group justify="flex-end" mt="xs">
							<Button variant="default" onClick={() => setOpen(false)}>
								{t('common.cancel')}
							</Button>
							<Button type="submit" loading={busy}>
								{t('common.save')}
							</Button>
						</Group>
					</Stack>
				</form>
			</Modal>
		</>
	);
}
