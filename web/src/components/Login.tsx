// Full-page login, or the setup of the first admin when Boxhand is reachable from the network.
import { useState } from 'react';
import { Alert, Button, Center, Group, Paper, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core';
import { api } from '../lib/api';
import { useApp } from '../lib/state';
import { t } from '../lib/i18n';

const MIN = 10;

export function Login() {
	const a = useApp();
	const setup = !!a.auth?.needsSetup;
	const [name, setName] = useState('');
	const [password, setPassword] = useState('');
	const [confirmPw, setConfirmPw] = useState('');
	const [code, setCode] = useState('');
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);

	async function submit(e: React.FormEvent) {
		e.preventDefault();
		setError(null);
		if (setup && password.length < MIN) return setError(t('auth.minLength', { n: MIN }));
		if (setup && password !== confirmPw) return setError(t('auth.mismatch'));
		setBusy(true);
		try {
			if (setup) await api.authSetup(name.trim(), password, code.trim());
			else await api.login(name.trim(), password);
			location.reload(); // every page starts fresh with the new rights
		} catch (err) {
			setError((err as Error).message);
			setPassword('');
			setConfirmPw('');
			setBusy(false);
		}
	}

	return (
		<Center mih="100vh" p="md">
			<Paper withBorder radius="lg" p="xl" w="100%" maw={380} shadow="sm">
				<form onSubmit={submit}>
					<Group gap="sm" mb="lg">
						<img src="/favicon.svg" alt="" width={36} height={36} />
						<div>
							<Title order={4}>{setup ? t('auth.setupTitle') : t('auth.loginTitle')}</Title>
							<Text size="xs" c="dimmed" ff="monospace">
								Boxhand
							</Text>
						</div>
					</Group>
					<Stack gap="sm">
						{setup && a.auth?.codeRequired && (
							<TextInput label={t('auth.code')} required autoComplete="off" classNames={{ input: 'bh-mono' }} value={code} onChange={(e) => setCode(e.currentTarget.value)} />
						)}
						<TextInput label={t('auth.name')} required autoFocus autoComplete="username" maxLength={32} value={name} onChange={(e) => setName(e.currentTarget.value)} />
						<PasswordInput
							label={t('auth.password')}
							required
							autoComplete={setup ? 'new-password' : 'current-password'}
							value={password}
							onChange={(e) => setPassword(e.currentTarget.value)}
						/>
						{setup && (
							<PasswordInput label={t('auth.confirm')} required autoComplete="new-password" value={confirmPw} onChange={(e) => setConfirmPw(e.currentTarget.value)} />
						)}
						{error && (
							<Alert color="red" variant="light" p="xs" role="alert">
								{error}
							</Alert>
						)}
						<Button type="submit" fullWidth mt="sm" loading={busy}>
							{setup ? t('auth.create') : t('auth.login')}
						</Button>
					</Stack>
				</form>
			</Paper>
		</Center>
	);
}
