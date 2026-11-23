import { useEffect, useState } from 'react';
import { Badge, Box, Button, Group, Modal, Paper, SimpleGrid, Table, Text, ThemeIcon, Title } from '@mantine/core';
import { api, type SDK } from '../lib/api';
import { t } from '../lib/i18n';
import { parseSdkInfo, type SdkInfo } from '../lib/sdkinfo';
import { Icon } from '../components/Icon';
import { Empty, Loading, PageHeader, ToneBadge } from '../components/ui';

const external = (s: SDK) => s.provider === 'external';

function SdkIcon({ s }: { s: SDK }) {
	return (
		<ThemeIcon variant="light" color={external(s) ? 'indigo' : 'teal'} size={36} radius="md">
			<Icon name="plug" size={18} />
		</ThemeIcon>
	);
}

function Section({ title }: { title: string }) {
	return (
		<Title order={6} mt="lg" mb="xs">
			{title}
		</Title>
	);
}

export function Sdks() {
	const [sdks, setSdks] = useState<SDK[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [error, setError] = useState<string | null>(null);
	// Details per SDK: parsed, or the raw text if it cannot be parsed.
	const [details, setDetails] = useState<Record<string, { info: SdkInfo | null; raw: string }>>({});
	const [selected, setSelected] = useState<SDK | null>(null);

	async function loadInfo(name: string) {
		try {
			const raw = (await api.sdkInfo(name)).output;
			setDetails((d) => ({ ...d, [name]: { info: parseSdkInfo(raw), raw } }));
		} catch (e) {
			setDetails((d) => ({ ...d, [name]: { info: null, raw: (e as Error).message } }));
		}
	}
	async function load() {
		let list: SDK[] = [];
		try {
			list = await api.sdks();
			setSdks(list);
			setError(null);
		} catch (e) {
			setError((e as Error).message);
		}
		setLoaded(true);
		for (const s of list) loadInfo(s.name);
	}
	useEffect(() => {
		load();
	}, []);

	const cur = selected ? details[selected.name] : undefined;
	const i = cur?.info;

	return (
		<Box className="bh-page">
			<PageHeader icon="plug" title={t('sdks.title')} count={sdks.length}>
				<Button variant="default" leftSection={<Icon name="refresh" size={14} />} onClick={load}>
					{t('dash.refresh')}
				</Button>
			</PageHeader>
			{!loaded ? (
				<Loading />
			) : error ? (
				<Paper withBorder radius="md" p="lg">
					<Text c="red" size="sm">
						{error}
					</Text>
				</Paper>
			) : sdks.length === 0 ? (
				<Paper withBorder radius="md">
					<Empty icon="plug" title={t('sdks.empty')} />
				</Paper>
			) : (
				<SimpleGrid cols={{ base: 1, sm: 2, lg: 3, xl: 4 }} className="bh-fill" style={{ alignContent: 'start' }}>
					{sdks.map((s) => {
						const info = details[s.name]?.info;
						return (
							<Paper key={s.name} withBorder radius="lg" p="md" component="button" onClick={() => setSelected(s)} style={{ textAlign: "left", display: "flex", flexDirection: "column", cursor: "pointer", color: "inherit", font: "inherit" }}>
								<Group gap="sm" wrap="nowrap">
									<SdkIcon s={s} />
									<Box style={{ flex: 1, minWidth: 0 }}>
										<Group gap={6} align="baseline">
											<Text fw={600} truncate>
												{s.name}
											</Text>
											<Text size="11px" c="dimmed" ff="monospace">
												{s.version}
											</Text>
										</Group>
										<Text size="xs" c="dimmed" ff="monospace" truncate>
											{s.import}
										</Text>
									</Box>
									<ToneBadge tone={external(s) ? 'busy' : 'ok'}>{s.provider}</ToneBadge>
								</Group>
								<Text size="sm" c="dimmed" mt="sm" lineClamp={2} mih={40}>
									{info?.description ?? ''}
								</Text>
								{info && (
									<Group gap={6} mt="sm">
										<Badge variant="default" size="sm" tt="none" fw={400}>
											{t('sdks.methodsCount', { n: info.methods.length })}
										</Badge>
										{info.rights.length > 0 && (
											<Badge variant="default" size="sm" tt="none" fw={400}>
												{t('sdks.rightsCount', { n: info.rights.length })}
											</Badge>
										)}
										{info.settings.length > 0 && (
											<Badge variant="default" size="sm" tt="none" fw={400}>
												{t('sdks.settingsCount', { n: info.settings.length })}
											</Badge>
										)}
									</Group>
								)}
							</Paper>
						);
					})}
				</SimpleGrid>
			)}

			<Modal
				opened={!!selected}
				onClose={() => setSelected(null)}
				size="min(1000px, 96vw)"
				centered
				title={
					selected && (
						<Group gap="sm" wrap="nowrap">
							<SdkIcon s={selected} />
							<div>
								<Group gap="xs">
									<Text fw={600}>{selected.name}</Text>
									<Text size="xs" c="dimmed" ff="monospace">
										{selected.version}
									</Text>
									<ToneBadge tone={external(selected) ? 'busy' : 'ok'}>{selected.provider}</ToneBadge>
								</Group>
								{i?.description && (
									<Text size="sm" c="dimmed">
										{i.description}
									</Text>
								)}
							</div>
						</Group>
					)
				}
			>
				{selected &&
					(!cur ? (
						<Loading />
					) : !i ? (
						<Box component="pre" className="bh-pre">
							{cur.raw}
						</Box>
					) : (
						<>
							<Table withRowBorders={false} verticalSpacing={2} fz="xs" w="auto">
								<Table.Tbody>
									{(
										[
											[t('sdks.col.import'), selected.import],
											[t('sdks.col.provider'), i.provider],
											[t('sdks.col.source'), i.source],
											['sha256', i.hash]
										] as [string, string][]
									).map(([k, v]) => (
										<Table.Tr key={k}>
											<Table.Td c="dimmed" pl={0} pr="lg">
												{k}
											</Table.Td>
											<Table.Td ff="monospace" style={{ wordBreak: 'break-all' }}>
												{v}
											</Table.Td>
										</Table.Tr>
									))}
								</Table.Tbody>
							</Table>

							<Section title={t('sdks.methods')} />
							<Table.ScrollContainer minWidth={700}>
								<Table className="bh-table" fz="xs" verticalSpacing={4} striped>
									<Table.Thead>
										<Table.Tr>
											<Table.Th>{t('sdks.col.name')}</Table.Th>
											<Table.Th>{t('sdks.col.rate')}</Table.Th>
											<Table.Th>{t('sdks.col.concurrent')}</Table.Th>
											<Table.Th>{t('sdks.col.params')}</Table.Th>
											<Table.Th>{t('sdks.col.result')}</Table.Th>
											<Table.Th>{t('sdks.col.timeout')}</Table.Th>
											<Table.Th>{t('sdks.col.right')}</Table.Th>
										</Table.Tr>
									</Table.Thead>
									<Table.Tbody ff="monospace">
										{i.methods.map((m) => (
											<Table.Tr key={m.name}>
												<Table.Td fw={600}>{m.name}</Table.Td>
												<Table.Td>{m.rate}</Table.Td>
												<Table.Td>{m.concurrent}</Table.Td>
												<Table.Td>{m.params}</Table.Td>
												<Table.Td>{m.result}</Table.Td>
												<Table.Td>{m.timeout}</Table.Td>
												<Table.Td>{m.right || '–'}</Table.Td>
											</Table.Tr>
										))}
									</Table.Tbody>
								</Table>
							</Table.ScrollContainer>

							{i.rights.length > 0 && (
								<>
									<Section title={t('sdks.rights')} />
									<Table fz="xs" verticalSpacing={4} striped>
										<Table.Thead>
											<Table.Tr>
												<Table.Th>{t('sdks.col.name')}</Table.Th>
												<Table.Th>{t('sdks.col.type')}</Table.Th>
												<Table.Th>{t('sdks.col.description')}</Table.Th>
											</Table.Tr>
										</Table.Thead>
										<Table.Tbody>
											{i.rights.map((r) => (
												<Table.Tr key={r.name}>
													<Table.Td ff="monospace" fw={600}>
														{r.name}
													</Table.Td>
													<Table.Td>
														<Group gap={4} wrap="nowrap">
															<Text span size="xs" ff="monospace">
																{r.type}
															</Text>
															{r.required && <ToneBadge tone="warn">{t('sdks.required')}</ToneBadge>}
															{r.repeatable && <ToneBadge>{t('sdks.repeatable')}</ToneBadge>}
														</Group>
													</Table.Td>
													<Table.Td fz="sm">{r.description}</Table.Td>
												</Table.Tr>
											))}
										</Table.Tbody>
									</Table>
								</>
							)}

							{i.settings.length > 0 && (
								<>
									<Section title={t('sdks.settings')} />
									<Table fz="xs" verticalSpacing={4} striped>
										<Table.Thead>
											<Table.Tr>
												<Table.Th>{t('sdks.col.name')}</Table.Th>
												<Table.Th>{t('sdks.col.type')}</Table.Th>
												<Table.Th>{t('sdks.col.default')}</Table.Th>
												<Table.Th>{t('sdks.col.description')}</Table.Th>
											</Table.Tr>
										</Table.Thead>
										<Table.Tbody>
											{i.settings.map((c) => (
												<Table.Tr key={c.name}>
													<Table.Td ff="monospace" fw={600}>
														{c.name}
													</Table.Td>
													<Table.Td ff="monospace">{c.type}</Table.Td>
													<Table.Td ff="monospace">{c.default || '–'}</Table.Td>
													<Table.Td fz="sm">{c.description}</Table.Td>
												</Table.Tr>
											))}
										</Table.Tbody>
									</Table>
								</>
							)}

							{i.events.length > 0 && (
								<>
									<Section title={t('sdks.events')} />
									<Table fz="xs" verticalSpacing={4} striped>
										<Table.Tbody>
											{i.events.map((ev) => (
												<Table.Tr key={ev.name}>
													<Table.Td ff="monospace" fw={600}>
														{ev.name}
													</Table.Td>
													<Table.Td fz="sm">{ev.description}</Table.Td>
												</Table.Tr>
											))}
										</Table.Tbody>
									</Table>
								</>
							)}
						</>
					))}
			</Modal>
		</Box>
	);
}
