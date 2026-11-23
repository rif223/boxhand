import { Fragment, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Alert, Box, Button, Divider, Group, List, Paper, SegmentedControl, Select, SimpleGrid, Switch, Tabs, Text, ThemeIcon, Title, useMantineColorScheme, type MantineColorScheme } from '@mantine/core';
import { api, type CliResult, type Settings } from '../lib/api';
import { act, app, useApp } from '../lib/state';
import { i18n, locales, t, type Key, type Locale } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { PageHeader, ToneBadge } from '../components/ui';
import { EnvManager } from '../components/EnvManager';
import { NotifyManager } from '../components/NotifyManager';
import { UserManager } from '../components/UserManager';
import { TokenManager } from '../components/TokenManager';

const allTabs: [string, string, Key][] = [
	['general', 'settings', 'set.tab.general'],
	['envs', 'layers', 'set.tab.envs'],
	['notify', 'bell', 'set.tab.notify'],
	['users', 'users', 'set.tab.users'],
	['tokens', 'key', 'set.tab.tokens'],
	['security', 'shield', 'set.tab.security'],
	['about', 'info', 'set.tab.about']
];

function Section({ icon, title, children }: { icon: string; title: string; children: React.ReactNode }) {
	return (
		<Paper withBorder radius="md" p="lg">
			<Group gap="xs" mb="sm">
				<ThemeIcon variant="light" size="md">
					<Icon name={icon} size={15} />
				</ThemeIcon>
				<Title order={6}>{title}</Title>
			</Group>
			{children}
		</Paper>
	);
}

function Row({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
	return (
		<>
			<Divider />
			<Group justify="space-between" py="sm" gap="md" wrap="wrap">
				<Text size="sm" fw={500}>
					{label}
				</Text>
				{children}
			</Group>
		</>
	);
}

function General() {
	const a = useApp();
	const { colorScheme, setColorScheme } = useMantineColorScheme();
	const [form, setForm] = useState<Settings>({ ...a.settings });
	const saved = JSON.stringify(a.settings);
	useEffect(() => setForm(JSON.parse(saved)), [saved]);
	const dirty = JSON.stringify(form) !== saved;
	const set = (patch: Partial<Settings>) => setForm((f) => ({ ...f, ...patch }));
	async function save() {
		const s = await act(t('set.saved'), () => api.saveSettings(form));
		if (s) app.setSettings(s);
	}

	return (
		<SimpleGrid cols={{ base: 1, lg: 2 }} style={{ alignItems: 'start' }}>
			<Section icon="monitor" title={t('set.browser')}>
				<Row label={t('lang.label')}>
					<SegmentedControl value={i18n.locale} onChange={(v) => i18n.set(v as Locale)} data={locales.map((l) => ({ value: l.id, label: l.label }))} />
				</Row>
				<Row label={t('theme.label')}>
					<SegmentedControl
						value={colorScheme}
						onChange={(v) => setColorScheme(v as MantineColorScheme)}
						data={(
							[
								['auto', 'monitor', 'theme.system'],
								['light', 'sun', 'theme.light'],
								['dark', 'moon', 'theme.dark']
							] as [string, string, Key][]
						).map(([value, icon, label]) => ({
							value,
							label: (
								<Group gap={6} wrap="nowrap">
									<Icon name={icon} size={14} />
									{t(label)}
								</Group>
							)
						}))}
					/>
				</Row>
			</Section>
			{a.canEdit && (
				<Section icon="layers" title={t('set.shared')}>
					<Row label={t('set.defaultEnv')}>
						<Select w={240} allowDeselect={false} value={form.defaultEnv} onChange={(v) => set({ defaultEnv: v ?? '' })} data={[{ value: '', label: t('set.firstEnv') }, ...a.envs.map((e) => ({ value: e.id, label: e.name }))]} />
					</Row>
					<Row label={t('set.refresh')}>
						<Select w={240} allowDeselect={false} value={String(form.refreshSeconds)} onChange={(v) => set({ refreshSeconds: Number(v) })} data={[2, 5, 10, 30, 60].map((n) => ({ value: String(n), label: t('set.seconds', { n }) }))} />
					</Row>
					<Row label={t('set.logTail')}>
						<Select w={240} allowDeselect={false} value={String(form.logTail)} onChange={(v) => set({ logTail: Number(v) })} data={['100', '500', '2000', '5000']} />
					</Row>
					<Row label={t('set.confirm')}>
						<Switch checked={form.confirmDestructive} onChange={(e) => set({ confirmDestructive: e.currentTarget.checked })} aria-label={t('set.confirm')} />
					</Row>
					<Group justify="flex-end" mt="sm">
						<Button variant="default" disabled={!dirty} onClick={() => setForm({ ...a.settings })}>
							{t('common.cancel')}
						</Button>
						<Button leftSection={<Icon name="save" size={14} />} disabled={!dirty} onClick={save}>
							{t('common.save')}
						</Button>
					</Group>
				</Section>
			)}
		</SimpleGrid>
	);
}

function Security() {
	const a = useApp();
	const info = a.info;
	return (
		<SimpleGrid cols={{ base: 1, lg: 2 }} style={{ alignItems: 'start' }}>
			<Section icon="wifi" title={t('sec.access')}>
				<Row label={t('sec.listen')}>
					<Group gap="xs">
						<Text size="sm" ff="monospace">
							{info?.listen}
						</Text>
						{info?.loopbackOnly ? <ToneBadge tone="ok">{t('sec.localOnly')}</ToneBadge> : <ToneBadge tone="warn">{t('sec.network')}</ToneBadge>}
					</Group>
				</Row>
				<Row label={t('sec.accounts')}>{a.auth?.enabled ? <ToneBadge tone="ok">{t('sec.on')}</ToneBadge> : <ToneBadge tone={info?.loopbackOnly ? 'idle' : 'bad'}>{t('sec.off')}</ToneBadge>}</Row>
				<Row label="HTTPS">{info?.tls ? <ToneBadge tone="ok">{t('sec.on')}</ToneBadge> : <ToneBadge tone={info?.loopbackOnly ? 'idle' : 'warn'}>{t('sec.off')}</ToneBadge>}</Row>
			</Section>
			<Section icon="shield" title={t('sec.protections')}>
				<List
					spacing={6}
					size="sm"
					icon={
						<Box c="teal" style={{ display: 'flex' }}>
							<Icon name="check" size={15} />
						</Box>
					}
				>
					{(['sec.hostCheck', 'sec.csrf', 'sec.paths'] as const).map((k) => (
						<List.Item key={k}>{t(k)}</List.Item>
					))}
				</List>
				<Alert color="orange" variant="light" mt="md" p="sm" icon={<Icon name="alert" size={16} />}>
					<Text size="xs">{t('sec.root')}</Text>
				</Alert>
			</Section>
			<Section icon="save" title={t('backup.title')}>
				<Text size="xs" c="orange">
					{t('backup.warning')}
				</Text>
				<Button component="a" href="/api/backup" download mt="sm" leftSection={<Icon name="down" size={14} />}>
					{t('backup.download')}
				</Button>
			</Section>
		</SimpleGrid>
	);
}

function About() {
	const a = useApp();
	const [doctor, setDoctor] = useState<CliResult | null>(null);
	const [running, setRunning] = useState(false);
	const [doctorError, setDoctorError] = useState<string | null>(null);
	const bh = a.info;
	async function runDoctor() {
		if (!a.env) return;
		setRunning(true);
		setDoctorError(null);
		try {
			setDoctor(await api.doctor(a.env.id));
		} catch (e) {
			setDoctorError((e as Error).message);
		}
		setRunning(false);
	}
	const rows: [string, React.ReactNode][] = bh
		? [
				[t('system.version'), bh.version],
				[t('system.platform'), <Text span ff="monospace" size="sm">{`${bh.os}/${bh.arch}`}</Text>],
				[
					t('system.cli'),
					<Group gap="xs">
						<Text span ff="monospace" size="xs" style={{ wordBreak: 'break-all' }}>
							{bh.cli}
						</Text>
						{!bh.cliFound && <ToneBadge tone="bad">{t('system.notFound')}</ToneBadge>}
					</Group>
				],
				[t('about.data'), <Text span ff="monospace" size="xs" style={{ wordBreak: 'break-all' }}>{bh.dataDir}</Text>]
			]
		: [];
	return (
		<Box style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
			<Paper withBorder radius="md" p="lg">
				<Title order={6} mb="sm">
					Boxhand
				</Title>
				<Box style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 24, rowGap: 8 }}>
					{rows.map(([k, v]) => (
						<Fragment key={k}>
							<Text size="sm" c="dimmed">
								{k}
							</Text>
							<Box fz="sm">{v}</Box>
						</Fragment>
					))}
				</Box>
			</Paper>
			<Paper withBorder radius="md" style={{ overflow: 'hidden' }}>
				<Group justify="space-between" px="lg" py="sm" style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
					<Title order={6}>
						{t('system.doctor')} · {a.env?.name}
					</Title>
					{a.canEdit && (
						<Button leftSection={<Icon name="activity" size={14} />} loading={running} disabled={!bh?.cliFound} onClick={runDoctor}>
							{t('system.runDoctor')}
						</Button>
					)}
				</Group>
				{doctorError ? (
					<Text c="red" p="lg" size="sm">
						{doctorError}
					</Text>
				) : (
					doctor && (
						<Box component="pre" className="bh-pre" m="md">
							{doctor.output}
						</Box>
					)
				)}
			</Paper>
		</Box>
	);
}

export function SettingsPage() {
	const a = useApp();
	const [params, setParams] = useSearchParams();
	// Read-only accounts only get their browser settings and the version info.
	const tabs = allTabs.filter(([id]) => a.canEdit || id === 'general' || id === 'about');
	const want = params.get('tab') ?? 'general';
	const tab = tabs.some(([id]) => id === want) ? want : 'general';

	return (
		<Box className="bh-page">
			<PageHeader icon="settings" title={t('settings.title')} />
			<Tabs value={tab} onChange={(v) => setParams({ tab: v ?? 'general' }, { replace: true })} keepMounted={false} className="bh-fill" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
				<Box mb="lg" className="bh-cq">
					<Tabs.List className="bh-settabs" style={{ flexWrap: 'nowrap' }}>
						{tabs.map(([id, icon, label]) => (
							<Tabs.Tab key={id} value={id} title={t(label)} aria-label={t(label)} leftSection={<Icon name={icon} size={15} />}>
								{t(label)}
							</Tabs.Tab>
						))}
					</Tabs.List>
				</Box>
				<Tabs.Panel value="general" className="bh-col" style={{ overflow: 'auto' }}>
					<General />
				</Tabs.Panel>
				{a.canEdit && (
					<>
						<Tabs.Panel value="envs" className="bh-col" style={{ overflow: 'auto' }}>
							<EnvManager />
						</Tabs.Panel>
						<Tabs.Panel value="notify" className="bh-col" style={{ overflow: 'auto' }}>
							<NotifyManager />
						</Tabs.Panel>
						<Tabs.Panel value="users" className="bh-col" style={{ overflow: 'auto' }}>
							<UserManager />
						</Tabs.Panel>
						<Tabs.Panel value="tokens" className="bh-col" style={{ overflow: 'auto' }}>
							<TokenManager />
						</Tabs.Panel>
						<Tabs.Panel value="security" className="bh-col" style={{ overflow: 'auto' }}>
							<Security />
						</Tabs.Panel>
					</>
				)}
				<Tabs.Panel value="about" className="bh-col" style={{ overflow: 'auto' }}>
					<About />
				</Tabs.Panel>
			</Tabs>
		</Box>
	);
}
