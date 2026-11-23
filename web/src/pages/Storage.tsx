import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Badge, Box, Button, Group, Modal, Paper, Stack, Table, Text, TextInput, ThemeIcon, Tooltip } from '@mantine/core';
import { api, type StorageArea } from '../lib/api';
import { app, useApp } from '../lib/state';
import { bytes, dateTime, relative } from '../lib/format';
import { t } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { Loading, PageHeader } from '../components/ui';

const fmt = (v: unknown) => (typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v, null, 2));

export function Storage() {
	const a = useApp();
	const [areas, setAreas] = useState<StorageArea[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [selected, setSelected] = useState<StorageArea | null>(null);
	const [data, setData] = useState<{ key: string; value: unknown; size: number }[] | null>(null);
	const [query, setQuery] = useState('');
	const [filter, setFilter] = useState('');

	async function load() {
		try {
			setAreas(await api.storage());
			setError(null);
		} catch (e) {
			setError((e as Error).message);
		}
		setLoaded(true);
	}
	useEffect(() => {
		if (a.daemonUp) load();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [a.daemonUp]);

	async function select(s: StorageArea) {
		setSelected(s);
		setData(null);
		setQuery('');
		try {
			setData(await api.storageData(s.storage, s.script));
		} catch (e) {
			app.toast((e as Error).message, 'bad');
		}
	}

	const shownAreas = areas.filter((x) => !filter || [x.storage, x.script, ...x.usedBy].some((s) => s.toLowerCase().includes(filter.toLowerCase())));
	const total = areas.reduce((n, x) => n + x.size, 0);
	const shown = (data ?? []).filter((d) => !query || d.key.toLowerCase().includes(query.toLowerCase()));

	return (
		<Box className="bh-page">
			<PageHeader icon="database" title={t('store.title')} count={areas.length}>
				{areas.length > 0 && (
					<Text size="xs" c="dimmed" ff="monospace">
						{bytes(total)}
					</Text>
				)}
				<Button variant="default" leftSection={<Icon name="refresh" size={14} />} onClick={load}>
					{t('dash.refresh')}
				</Button>
			</PageHeader>
			{areas.length > 5 && <TextInput w={260} mb="sm" placeholder={t('common.filter')} leftSection={<Icon name="search" size={14} />} value={filter} onChange={(e) => setFilter(e.currentTarget.value)} />}
			<Paper withBorder radius="md" className="bh-fill bh-cq">
				{!loaded ? (
					<Loading />
				) : error ? (
					<Text c="red" p="lg" size="sm">
						{error}
					</Text>
				) : areas.length === 0 ? (
					<Text c="dimmed" ta="center" p="xl" size="sm">
						{t('store.empty')}
					</Text>
				) : shownAreas.length === 0 ? (
					<Text c="dimmed" ta="center" p="xl" size="sm">
						{t('common.noMatch')}
					</Text>
				) : (
					<Table className="bh-table bh-t-store" verticalSpacing="xs" highlightOnHover>
						<Table.Thead>
							<Table.Tr>
								<Table.Th>{t('store.col.area')}</Table.Th>
								<Table.Th>{t('store.col.script')}</Table.Th>
								<Table.Th>{t('store.col.usedBy')}</Table.Th>
								<Table.Th ta="right">{t('store.col.keys')}</Table.Th>
								<Table.Th ta="right">{t('store.col.size')}</Table.Th>
								<Table.Th>{t('store.col.modified')}</Table.Th>
								<Table.Th w={32} />
							</Table.Tr>
						</Table.Thead>
						<Table.Tbody>
							{shownAreas.map((x) => (
								<Table.Tr key={x.storage + '/' + x.script} className={a.canEdit ? 'bh-row-click' : undefined} onClick={() => a.canEdit && select(x)}>
									<Table.Td>
										<Group gap="xs" wrap="nowrap">
											<ThemeIcon variant="light" size="sm" radius="sm">
												<Icon name="database" size={13} />
											</ThemeIcon>
											<Text size="sm" fw={500} ff="monospace">
												{x.storage}
											</Text>
										</Group>
									</Table.Td>
									<Table.Td>
										<Text size="xs" ff="monospace">
											{x.script}
										</Text>
									</Table.Td>
									<Table.Td>
										<Group gap={4}>
											{x.usedBy.length ? (
												x.usedBy.map((b) => (
													<Badge key={b} component={Link} to={`/projects?box=${encodeURIComponent(b)}`} variant="default" tt="none" ff="monospace" style={{ cursor: 'pointer' }} onClick={(e: React.MouseEvent) => e.stopPropagation()}>
														{b}
													</Badge>
												))
											) : (
												<Text size="xs" c="dimmed">
													{t('store.unused')}
												</Text>
											)}
										</Group>
									</Table.Td>
									<Table.Td ta="right">{x.keys}</Table.Td>
									<Table.Td ta="right" ff="monospace" fz="xs">
										{bytes(x.size)}
									</Table.Td>
									<Table.Td>
										<Tooltip label={dateTime(x.modified)}>
											<Text size="xs" c="dimmed">
												{relative(x.modified)}
											</Text>
										</Tooltip>
									</Table.Td>
									<Table.Td c="dimmed">{a.canEdit && <Icon name="arrow" size={14} />}</Table.Td>
								</Table.Tr>
							))}
						</Table.Tbody>
					</Table>
				)}
			</Paper>

			<Modal
				opened={!!selected}
				onClose={() => setSelected(null)}
				size="xl"
				centered
				title={
					selected && (
						<Group gap="sm" wrap="nowrap">
							<ThemeIcon variant="light" size="lg">
								<Icon name="database" size={16} />
							</ThemeIcon>
							<div>
								<Text fw={600} ff="monospace">
									{selected.storage}
									<Text span c="dimmed" fw={400} inherit>
										{' '}
										/ {selected.script}
									</Text>
								</Text>
								<Text size="xs" c="dimmed">
									{t('store.keysCount', { n: selected.keys })} · {bytes(selected.size)} · {dateTime(selected.modified)}
								</Text>
							</div>
						</Group>
					)
				}
			>
				{(data?.length ?? 0) > 5 && <TextInput mb="sm" placeholder={t('common.search')} leftSection={<Icon name="search" size={14} />} value={query} onChange={(e) => setQuery(e.currentTarget.value)} />}
				{data === null ? (
					<Loading />
				) : (
					<Stack gap="sm">
						{shown.map((d) => (
							<div key={d.key}>
								<Group justify="space-between" gap="xs">
									<Text size="xs" fw={600} ff="monospace" c="var(--cm-property)" truncate>
										{d.key}
									</Text>
									<Text size="11px" c="dimmed" ff="monospace">
										{bytes(d.size)}
									</Text>
								</Group>
								<Box component="pre" className="bh-pre" mah={192} mt={4} mb={0}>
									{fmt(d.value)}
								</Box>
							</div>
						))}
					</Stack>
				)}
			</Modal>
		</Box>
	);
}
