// What connects the boxes of an environment with the outside: the gateway of tsboxd, which hands requests for
// /<box>/ to exposed boxes (incoming; the box itself has no network and no port), and the hosts their http SDK
// may reach (outgoing).
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Alert, Badge, Box, Button, CopyButton, Group, Paper, Stack, Table, Text, Title, Tooltip } from '@mantine/core';
import { api, type NetworkView } from '../lib/api';
import { useApp } from '../lib/state';
import { t } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { Act, Loading, PageHeader, StateBadge } from '../components/ui';
import { DirIcon } from '../components/BoxSites';

const boxLink = (name: string) => `/projects?box=${encodeURIComponent(name)}`;

/** Base URL of the gateway as seen from here: a wildcard bind address means the host of the environment. */
function gatewayBase(gateway: string, envUrl?: string): string {
	const i = gateway.lastIndexOf(':');
	const host = gateway.slice(0, i).replace(/^\[|\]$/g, '');
	const port = gateway.slice(i + 1);
	let h = host;
	if (!h || h === '0.0.0.0' || h === '::') {
		try {
			h = envUrl ? new URL(envUrl).hostname : window.location.hostname;
		} catch {
			h = window.location.hostname;
		}
	}
	return `http://${h.includes(':') ? `[${h}]` : h}:${port}`;
}

export function Network() {
	const a = useApp();
	const navigate = useNavigate();
	const [net, setNet] = useState<NetworkView | null>(null);
	const [error, setError] = useState<string | null>(null);

	async function load() {
		try {
			setNet(await api.network());
			setError(null);
		} catch (e) {
			const msg = (e as Error).message;
			setError(/404|not found/i.test(msg) ? t('net.oldDaemon') : msg);
		}
	}
	useEffect(() => {
		if (a.daemonUp) load();
		const id = setInterval(() => a.daemonUp && load(), 5000);
		return () => clearInterval(id);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [a.daemonUp, a.envId]);

	const routes = net?.routes ?? [];
	const gw = net?.gateway ? gatewayBase(net.gateway, a.env?.url) : null;
	const wildcard = !!net?.gateway && /^(0\.0\.0\.0|\[::\]|::|):/.test(net.gateway);

	return (
		<Box className="bh-page">
			<PageHeader icon="network" title={t('net.title')} count={routes.length}>
				<Button variant="default" leftSection={<Icon name="refresh" size={14} />} onClick={load}>
					{t('dash.refresh')}
				</Button>
			</PageHeader>
			{error ? (
				<Alert color="orange" variant="light" icon={<Icon name="alert" size={16} />}>
					{error}
				</Alert>
			) : !net ? (
				<Loading />
			) : (
				<Stack gap="md" className="bh-fill">
					<Text size="sm" c="dimmed" maw={760}>
						{t('net.intro')}
					</Text>

					{/* The one address for incoming HTTP. */}
					<Paper withBorder radius="md" p="md" maw={760}>
						<Group gap="xs" mb="xs">
							<Icon name="network" size={16} />
							<Text size="sm" fw={600}>
								{t('net.gateway')}
							</Text>
						</Group>
						{gw ? (
							<>
								<Text size="sm" ff="monospace">
									{gw}/&lt;box&gt;/
								</Text>
								{wildcard && (
									<Text size="xs" c="orange" mt="xs">
										{t('net.public')}
									</Text>
								)}
							</>
						) : (
							<Text size="sm" c="dimmed">
								{t('net.gatewayOff')}
							</Text>
						)}
					</Paper>

					{/* Incoming: exposed boxes and their endpoints. */}
					<Paper withBorder radius="md" className="bh-cq">
						<Group gap="xs" p="md" pb="xs">
							<DirIcon dir="inbound" />
							<Title order={5} fz="sm">
								{t('net.incoming')}
							</Title>
						</Group>
						{routes.length === 0 ? (
							<Text size="sm" c="dimmed" px="md" pb="md">
								{t('net.noRoutes')}
							</Text>
						) : (
							<Table className="bh-table" verticalSpacing={6} highlightOnHover>
								<Table.Thead>
									<Table.Tr>
										<Table.Th>{t('boxes.col.box')}</Table.Th>
										<Table.Th>{t('net.col.project')}</Table.Th>
										<Table.Th>{t('boxes.col.state')}</Table.Th>
										<Table.Th>{t('net.col.endpoints')}</Table.Th>
										<Table.Th>{gw ? t('net.col.url') : t('net.col.path')}</Table.Th>
										<Table.Th w={1} />
									</Table.Tr>
								</Table.Thead>
								<Table.Tbody>
									{routes.map((r) => {
										const url = gw ? `${gw}${r.path}` : r.path;
										return (
											<Table.Tr key={r.box}>
												<Table.Td>
													<Text component={Link} to={boxLink(r.box)} size="sm" fw={500} c="var(--mantine-color-text)">
														{r.box}
													</Text>
												</Table.Td>
												<Table.Td>
													<Text size="sm" c={r.project ? undefined : 'dimmed'}>
														{r.project || '–'}
													</Text>
												</Table.Td>
												<Table.Td>
													<StateBadge state={r.state} />
												</Table.Td>
												<Table.Td>
													{r.endpoints?.length ? (
														<Group gap={4}>
															{r.endpoints.map((e) => (
																<Badge key={e || '/'} variant="default" size="sm" radius="sm" tt="none" ff="monospace" fw={500} style={{ minWidth: 'max-content' }}>
																	{e ? `${r.path}${e}/` : r.path}
																</Badge>
															))}
														</Group>
													) : (
														<Tooltip label={t('net.noEndpointHint')}>
															<Text span size="sm" c="dimmed">
																{t('net.noEndpoint')}
															</Text>
														</Tooltip>
													)}
												</Table.Td>
												<Table.Td>
													<Text size="sm" ff="monospace" style={{ whiteSpace: 'nowrap' }}>
														{url}
													</Text>
												</Table.Td>
												<Table.Td>
													<Group gap={2} wrap="nowrap" justify="flex-end">
														{gw && (
															<CopyButton value={url}>
																{({ copied, copy }) => <Act icon={copied ? 'check' : 'copy'} label={copied ? t('net.copied') : t('net.copy')} onClick={copy} />}
															</CopyButton>
														)}
														<Act icon="external" label={t('boxes.details')} onClick={() => navigate(boxLink(r.box))} />
													</Group>
												</Table.Td>
											</Table.Tr>
										);
									})}
								</Table.Tbody>
							</Table>
						)}
					</Paper>

					{/* Outgoing: hosts the boxes may reach. */}
					<Paper withBorder radius="md">
						<Group gap="xs" p="md" pb="xs">
							<DirIcon dir="outbound" />
							<Title order={5} fz="sm">
								{t('net.outgoing')}
							</Title>
						</Group>
						{net.outgoing.length === 0 ? (
							<Text size="sm" c="dimmed" px="md" pb="md">
								{t('net.noOutgoing')}
							</Text>
						) : (
							<Table className="bh-table" verticalSpacing={6} highlightOnHover>
								<Table.Thead>
									<Table.Tr>
										<Table.Th>{t('boxes.col.box')}</Table.Th>
										<Table.Th>{t('net.col.project')}</Table.Th>
										<Table.Th>{t('boxes.col.state')}</Table.Th>
										<Table.Th>{t('net.col.hosts')}</Table.Th>
									</Table.Tr>
								</Table.Thead>
								<Table.Tbody>
									{net.outgoing.map((o) => (
										<Table.Tr key={o.box}>
											<Table.Td>
												<Text component={Link} to={boxLink(o.box)} size="sm" fw={500} c="var(--mantine-color-text)">
													{o.box}
												</Text>
											</Table.Td>
											<Table.Td>
												<Text size="sm" c={o.project ? undefined : 'dimmed'}>
													{o.project || '–'}
												</Text>
											</Table.Td>
											<Table.Td>
												<StateBadge state={o.state} />
											</Table.Td>
											<Table.Td>
												<Group gap={4}>
													{o.hosts.map((h) => (
														<Badge key={h} variant="default" size="sm" radius="sm" tt="none" ff="monospace" fw={500} style={{ minWidth: 'max-content' }}>
															{h}
														</Badge>
													))}
												</Group>
											</Table.Td>
										</Table.Tr>
									))}
								</Table.Tbody>
							</Table>
						)}
					</Paper>
				</Stack>
			)}
		</Box>
	);
}
