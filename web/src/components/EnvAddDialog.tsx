// Form for a new environment or, with `edit`, for changing one; used on the dashboard and in the settings.
import { useEffect, useState } from 'react';
import { Button, Checkbox, Group, Modal, PasswordInput, Radio, SimpleGrid, Stack, Text, TextInput } from '@mantine/core';
import { api, type Env, type EnvKind } from '../lib/api';
import { act, app, useApp } from '../lib/state';
import { t, type Key } from '../lib/i18n';

const kinds: { id: EnvKind; label: Key; hint: Key }[] = [
	{ id: 'remote', label: 'envs.kind.remote', hint: 'envs.kind.remoteHint' },
	{ id: 'host', label: 'envs.kind.host', hint: 'envs.kind.hostHint' },
	{ id: 'auto', label: 'envs.kind.auto', hint: 'envs.kind.autoHint' },
	{ id: 'managed', label: 'envs.kind.managed', hint: 'envs.kind.managedHint' }
];

export function EnvAddDialog({ open, onClose, edit = null, onDone }: { open: boolean; onClose: () => void; edit?: Env | null; onDone?: (e: Env) => void }) {
	const a = useApp();
	const [name, setName] = useState('');
	const [kind, setKind] = useState<EnvKind>('remote');
	const [host, setHost] = useState('');
	const [stateDir, setStateDir] = useState('');
	const [keepAlive, setKeepAlive] = useState(true);
	const [tags, setTags] = useState('');
	const [url, setUrl] = useState('');
	const [token, setToken] = useState('');
	const [remoteEnv, setRemoteEnv] = useState('local');
	const [fingerprint, setFingerprint] = useState('');
	const https = url.trim().toLowerCase().startsWith('https://');

	// Fill the form when a dialog opens (the token is never sent to the page).
	useEffect(() => {
		if (!open) return;
		setName(edit?.name ?? '');
		setKind(edit?.kind ?? 'remote');
		setHost(edit?.host ?? '');
		setStateDir('');
		setKeepAlive(edit ? !!edit.keepAlive : true);
		setTags((edit?.tags ?? []).join(', '));
		setUrl(edit?.url ?? '');
		setFingerprint(edit?.fingerprint ?? '');
		setRemoteEnv(edit?.remoteEnv || 'local');
		setToken('');
	}, [open, edit]);

	async function submit(e: React.FormEvent) {
		e.preventDefault();
		const remote = kind === 'remote' ? { url: url.trim(), token: token.trim(), remoteEnv: remoteEnv.trim(), fingerprint: https ? fingerprint.trim() : '' } : {};
		const done = edit
			? await act(t('envs.updated'), () => api.updateEnv(edit.id, { name: name.trim(), host: host.trim(), keepAlive, tags: tags.split(','), ...remote }))
			: await act(t('envs.created'), () =>
					api.addEnv({ name: name.trim(), kind, host: host.trim(), stateDir: stateDir.trim(), keepAlive, tags: tags.split(','), ...remote })
				);
		setToken(''); // never kept in the page longer than needed
		if (done) {
			onClose();
			await app.refresh();
			onDone?.(done);
		}
	}

	return (
		<Modal opened={open} onClose={onClose} title={t(edit ? 'envs.edit' : 'envs.add')} size="lg" centered>
			<form onSubmit={submit}>
				<Stack>
					{!edit && (
						<Radio.Group value={kind} onChange={(v) => setKind(v as EnvKind)}>
							<SimpleGrid cols={{ base: 1, sm: 2 }} spacing="xs">
								{kinds.map((k) => (
									<Radio.Card key={k.id} value={k.id} p="sm" radius="md">
										<Group wrap="nowrap" align="flex-start" gap="sm">
											<Radio.Indicator />
											<div>
												<Text size="sm" fw={500}>
													{t(k.label)}
												</Text>
												<Text size="xs" c="dimmed">
													{t(k.hint)}
												</Text>
											</div>
										</Group>
									</Radio.Card>
								))}
							</SimpleGrid>
						</Radio.Group>
					)}
					<SimpleGrid cols={{ base: 1, sm: 2 }}>
						<TextInput label={t('envs.name')} required value={name} onChange={(e) => setName(e.currentTarget.value)} placeholder={kind === 'managed' ? 'sandbox' : 'server'} />
						<TextInput label={t('envs.tags')} value={tags} onChange={(e) => setTags(e.currentTarget.value)} placeholder="prod, test" />
					</SimpleGrid>
					{kind === 'managed' && !edit && (
						<TextInput label={t('envs.stateDir')} classNames={{ input: 'bh-mono' }} value={stateDir} onChange={(e) => setStateDir(e.currentTarget.value)} />
					)}
					{kind === 'managed' && <Checkbox label={t('envs.keepAlive')} checked={keepAlive} onChange={(e) => setKeepAlive(e.currentTarget.checked)} />}
					{kind === 'host' && (
						<TextInput
							label={t('envs.host')}
							required
							classNames={{ input: 'bh-mono' }}
							value={host}
							onChange={(e) => setHost(e.currentTarget.value)}
							placeholder={a.info?.os === 'windows' ? 'npipe://\\\\.\\pipe\\tsboxd-…' : 'unix:///run/tsbox/tsboxd.sock'}
						/>
					)}
					{kind === 'remote' && (
						<>
							<TextInput label={t('envs.url')} required type="url" classNames={{ input: 'bh-mono' }} value={url} onChange={(e) => setUrl(e.currentTarget.value)} placeholder="https://192.168.1.10:9001" />
							{https && (
								<TextInput label={t('envs.fingerprint')} required spellCheck={false} classNames={{ input: 'bh-mono' }} value={fingerprint} onChange={(e) => setFingerprint(e.currentTarget.value)} placeholder="AB:CD:EF:…" />
							)}
							<SimpleGrid cols={{ base: 1, sm: 2 }}>
								<PasswordInput
									label={t('envs.token')}
									required={!edit}
									autoComplete="off"
									value={token}
									onChange={(e) => setToken(e.currentTarget.value)}
									placeholder={edit ? t('envs.tokenUnchanged') : undefined}
								/>
								<TextInput label={t('envs.remoteEnv')} required pattern="[a-z0-9][a-z0-9\-]{0,31}" classNames={{ input: 'bh-mono' }} value={remoteEnv} onChange={(e) => setRemoteEnv(e.currentTarget.value)} />
							</SimpleGrid>
						</>
					)}
					<Group justify="flex-end">
						<Button variant="default" onClick={onClose}>
							{t('common.cancel')}
						</Button>
						<Button type="submit">{t(edit ? 'common.save' : 'envs.add')}</Button>
					</Group>
				</Stack>
			</form>
		</Modal>
	);
}
