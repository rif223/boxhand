// App frame: sidebar with search, environment and navigation; login when needed.
import { useEffect, useState } from 'react';
import { Outlet, NavLink as RouterLink, useBlocker, useLocation, useNavigate, useSearchParams } from 'react-router';
import {
	ActionIcon, Alert, AppShell, Box, Burger, Button, Center, Code, Group, Kbd, Menu, Paper, ScrollArea, Stack, Text,
	Title, Tooltip, UnstyledButton, useMantineColorScheme
} from '@mantine/core';
import { useDisclosure, useLocalStorage, useMediaQuery } from '@mantine/hooks';
import { spotlight } from '@mantine/spotlight';
import { api } from './lib/api';
import { act, app, useApp } from './lib/state';
import { t, type Key } from './lib/i18n';
import { ask } from './lib/dialogs';
import { Icon } from './components/Icon';
import { Dot } from './components/ui';
import { Login } from './components/Login';
import { AccountMenu } from './components/AccountMenu';
import { CommandPalette } from './components/CommandPalette';

type NavItem = { href: string; label: Key; icon: string };
export const navGroups: { label: Key; items: NavItem[] }[] = [
	{
		label: 'nav.group.workloads',
		items: [
			{ href: '/', label: 'nav.dashboard', icon: 'grid' },
			{ href: '/projects', label: 'nav.projects', icon: 'folder' },
			{ href: '/logs', label: 'nav.logs', icon: 'logs' },
			{ href: '/schedules', label: 'nav.schedules', icon: 'clock' }
		]
	},
	{ label: 'nav.group.observe', items: [{ href: '/activity', label: 'nav.activity', icon: 'activity' }] },
	{
		label: 'nav.group.resources',
		items: [
			{ href: '/storage', label: 'nav.storage', icon: 'database' },
			{ href: '/network', label: 'nav.network', icon: 'network' },
			{ href: '/sdks', label: 'nav.sdks', icon: 'plug' }
		]
	}
];
const settingsItem: NavItem = { href: '/settings', label: 'nav.settings', icon: 'settings' };
export const nav = [...navGroups.flatMap((g) => g.items), settingsItem];

function Logo({ mini }: { mini?: boolean }) {
	return (
		<UnstyledButton component={RouterLink} to="/" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: mini ? 0 : '0 6px' }}>
			<Box
				style={{ width: 28, height: 28, borderRadius: 8, display: 'grid', placeItems: 'center', background: 'var(--mantine-primary-color-filled)', color: 'var(--mantine-primary-color-contrast)', flexShrink: 0 }}
			>
				<Icon name="box" size={17} stroke={2} />
			</Box>
			{!mini && (
				<Text fw={600} fz={15} style={{ letterSpacing: '-0.01em' }}>
					Boxhand
				</Text>
			)}
		</UnstyledButton>
	);
}

function EnvSwitcher({ mini }: { mini?: boolean }) {
	const a = useApp();
	const navigate = useNavigate();
	const env = a.env;
	const d = env?.daemon;
	return (
		<Menu position={mini ? 'right-start' : 'bottom-start'} width={240} shadow="md">
			<Menu.Target>
				{mini ? (
					<Tooltip label={env?.name ?? ''} position="right">
						<ActionIcon variant="default" size="lg" aria-label={t('top.switchEnv')}>
							<Dot tone={d ? 'ok' : 'idle'} />
						</ActionIcon>
					</Tooltip>
				) : (
					<UnstyledButton aria-label={t('top.switchEnv')} className="bh-env">
						<Box style={{ display: 'flex', boxShadow: d ? '0 0 0 3px color-mix(in srgb, var(--bh-ok) 25%, transparent)' : undefined, borderRadius: 9 }}>
							<Dot tone={d ? 'ok' : 'idle'} />
						</Box>
						<Text fz="sm" fw={500} truncate style={{ flex: 1 }}>
							{env?.name ?? '…'}
						</Text>
						{!d && (
							<Text fz="xs" c="dimmed">
								{t('env.down')}
							</Text>
						)}
						<Box c="dimmed" style={{ display: 'flex' }}>
							<Icon name="chevrons" size={14} />
						</Box>
					</UnstyledButton>
				)}
			</Menu.Target>
			<Menu.Dropdown>
				<Menu.Label>{t('top.switchEnv')}</Menu.Label>
				{a.envs.map((e) => (
					<Menu.Item
						key={e.id}
						leftSection={<Dot tone={e.daemon ? 'ok' : 'idle'} />}
						rightSection={e.id === env?.id ? <Icon name="check" size={14} color="var(--mantine-primary-color-filled)" /> : null}
						onClick={() => app.selectEnv(e.id)}
					>
						{e.name}
					</Menu.Item>
				))}
				{a.canEdit && (
					<>
						<Menu.Divider />
						<Menu.Item leftSection={<Icon name="layers" size={14} />} onClick={() => navigate('/settings?tab=envs')}>
							{t('top.manageEnvs')}
						</Menu.Item>
					</>
				)}
			</Menu.Dropdown>
		</Menu>
	);
}

function ThemeToggle() {
	const { colorScheme, setColorScheme } = useMantineColorScheme();
	const next = colorScheme === 'auto' ? 'light' : colorScheme === 'light' ? 'dark' : 'auto';
	const icon = colorScheme === 'auto' ? 'monitor' : colorScheme === 'light' ? 'sun' : 'moon';
	const label = `${t('common.theme')}: ${t(colorScheme === 'auto' ? 'theme.system' : colorScheme === 'light' ? 'theme.light' : 'theme.dark')}`;
	return (
		<Tooltip label={label}>
			<ActionIcon variant="subtle" color="gray" aria-label={label} onClick={() => setColorScheme(next)}>
				<Icon name={icon} size={16} />
			</ActionIcon>
		</Tooltip>
	);
}

function NoDaemon() {
	const a = useApp();
	const env = a.env!;
	const [starting, setStarting] = useState(false);
	async function start() {
		setStarting(true);
		await act(t('env.daemonStarted'), () => api.startDaemon(env.id));
		await app.refresh();
		setStarting(false);
	}
	return (
		<Center mt={60}>
			<Paper withBorder p="xl" maw={520} w="100%">
				<Stack align="center" gap="sm" ta="center">
					<Box c="dimmed">
						<Icon name="box" size={32} stroke={1.5} />
					</Box>
					<Title order={4}>{t('env.noDaemonTitle')}</Title>
					<Text c="dimmed" size="sm">
						{t('env.noDaemonTried', { name: env.name })}
					</Text>
					<Stack gap={2}>
						{env.hosts.map((h) => (
							<Code key={h}>{h}</Code>
						))}
					</Stack>
					{a.info?.cliFound && a.canEdit ? (
						<Button mt="sm" leftSection={<Icon name="play" size={14} />} loading={starting} onClick={start}>
							{t('env.startDaemon')}
						</Button>
					) : !a.info?.cliFound ? (
						<Text size="xs" c="dimmed">
							{t('env.cliMissing', { cli: a.info?.cli ?? 'tsbox', flag: '--tsbox' })}
						</Text>
					) : null}
					{env.error && (
						<Box component="details" w="100%" ta="left">
							<Text component="summary" size="xs" c="dimmed" style={{ cursor: 'pointer' }}>
								{t('env.details')}
							</Text>
							<Box component="pre" className="bh-pre" mt="xs">
								{env.error}
							</Box>
						</Box>
					)}
				</Stack>
			</Paper>
		</Center>
	);
}

/** Asks before leaving a page with unsaved edits. */
function UnsavedGuard() {
	const blocker = useBlocker(({ currentLocation, nextLocation }) => app.unsaved && currentLocation.pathname !== nextLocation.pathname);
	useEffect(() => {
		if (blocker.state !== 'blocked') return;
		ask(t('projects.confirmDiscard')).then((ok) => {
			if (ok) {
				app.unsaved = false;
				blocker.proceed();
			} else blocker.reset();
		});
	}, [blocker]);
	return null;
}

function NavItemLink({ n, active, mini }: { n: NavItem; active: boolean; mini: boolean }) {
	const link = (
		<RouterLink to={n.href} className={mini ? 'bh-nav bh-nav-mini' : 'bh-nav'} data-active={active || undefined} aria-label={mini ? t(n.label) : undefined} aria-current={active ? 'page' : undefined}>
			<Icon name={n.icon} size={17} />
			{!mini && t(n.label)}
		</RouterLink>
	);
	return mini ? (
		<Tooltip label={t(n.label)} position="right">
			{link}
		</Tooltip>
	) : (
		link
	);
}

export function Shell() {
	const a = useApp();
	const location = useLocation();
	const [params] = useSearchParams();
	const [mobileOpen, mobile] = useDisclosure(false);
	const [collapsed, setCollapsed] = useLocalStorage({ key: 'boxhand.sidebar', defaultValue: 'open' });
	const isPhone = useMediaQuery('(max-width: 48em)');
	const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
	const mini = collapsed === 'collapsed' && !isPhone;

	useEffect(() => {
		const env = params.get('env');
		if (env) app.selectEnv(env);
		return app.start();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);
	useEffect(() => mobile.close(), [location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

	const active = (href: string) => (href === '/' ? location.pathname === '/' : location.pathname.startsWith(href));
	const current = nav.find((n) => active(n.href));
	useEffect(() => {
		document.title = `${current ? `${t(current.label)} · ` : ''}Boxhand`;
	});

	if (!a.auth)
		return (
			<Center mih="100vh">
				<Text c="dimmed" size="sm">
					{t('common.loading')}
				</Text>
			</Center>
		);
	if (a.needsLogin) return <Login />;

	const env = a.env;
	const d = env?.daemon;
	const needsDaemon = ['/logs', '/storage', '/network'].some((p) => location.pathname.startsWith(p));
	const showNoDaemon = !a.loading && !!env && !d && needsDaemon;

	return (
		<AppShell header={{ height: 52, collapsed: !isPhone }} navbar={{ width: mini ? 64 : 236, breakpoint: 'sm', collapsed: { mobile: !mobileOpen } }} padding={0}>
			<UnsavedGuard />
			<CommandPalette nav={nav} />
			<AppShell.Header hiddenFrom="sm">
				<Group h="100%" px="md" gap="sm" wrap="nowrap">
					<Burger opened={mobileOpen} onClick={mobile.toggle} size="sm" aria-label={t('nav.menu')} />
					<Logo />
				</Group>
			</AppShell.Header>

			<AppShell.Navbar p={mini ? 10 : 12}>
				<Stack gap={14} mb={14} align={mini ? 'center' : 'stretch'}>
					<Box visibleFrom="sm" pt={4}>
						<Logo mini={mini} />
					</Box>
					{mini ? (
						<Tooltip label={t('top.search')} position="right">
							<ActionIcon variant="default" size="lg" aria-label={t('top.search')} onClick={() => spotlight.open()}>
								<Icon name="search" size={16} />
							</ActionIcon>
						</Tooltip>
					) : (
						<button className="bh-search" onClick={() => spotlight.open()}>
							<Icon name="search" size={15} />
							{t('top.search')}
							<Kbd size="xs" ml="auto">
								{isMac ? '⌘' : 'Ctrl'} K
							</Kbd>
						</button>
					)}
					<EnvSwitcher mini={mini} />
				</Stack>
				<AppShell.Section grow component={ScrollArea} scrollbarSize={6}>
					<Stack gap={14}>
						{navGroups.map((g) => (
							<div key={g.label}>
								{!mini && (
									<Text fz={11} c="var(--bh-faint)" px={8} mb={4}>
										{t(g.label)}
									</Text>
								)}
								<Stack gap={1}>
									{g.items.map((n) => (
										<NavItemLink key={n.href} n={n} active={active(n.href)} mini={mini} />
									))}
								</Stack>
							</div>
						))}
					</Stack>
				</AppShell.Section>
				<AppShell.Section>
					<Stack gap={1} mt="sm">
						<NavItemLink n={settingsItem} active={active('/settings')} mini={mini} />
						<Group justify={mini ? 'center' : 'space-between'} gap={4} mt={6} px={mini ? 0 : 4} wrap={mini ? 'wrap' : 'nowrap'}>
							<AccountMenu compact={mini} />
							<Group gap={2} wrap="nowrap" style={mini ? { flexDirection: 'column' } : undefined}>
								<ThemeToggle />
								<Tooltip label={mini ? t('nav.expand') : t('nav.collapse')} position="right">
									<ActionIcon variant="subtle" color="gray" visibleFrom="sm" aria-label={mini ? t('nav.expand') : t('nav.collapse')} onClick={() => setCollapsed(mini ? 'open' : 'collapsed')}>
										<Icon name={mini ? 'panel-open' : 'panel-close'} size={16} />
									</ActionIcon>
								</Tooltip>
							</Group>
						</Group>
					</Stack>
				</AppShell.Section>
			</AppShell.Navbar>

			<AppShell.Main>
				<Box px={{ base: 'md', sm: 28 }} py={{ base: 'md', sm: 24 }}>
					{showNoDaemon ? (
						<NoDaemon />
					) : (
						// Remount the page when the environment changes, so all streams reconnect.
						<Box key={a.envId} maw={1600} mx="auto">
							<Outlet />
						</Box>
					)}
				</Box>
			</AppShell.Main>

			{a.error && (
				<Alert
					role="alert"
					color="red"
					variant="filled"
					icon={<Icon name="alert" size={16} />}
					style={{ position: 'fixed', top: 10, left: '50%', transform: 'translateX(-50%)', zIndex: 900 }}
					py={6}
				>
					{t('common.connectionLost')}
				</Alert>
			)}
		</AppShell>
	);
}

