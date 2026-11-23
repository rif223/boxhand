// Logs of several boxes at once: pick boxes on the left, one merged console on the right.
import { useRef, useState } from 'react';
import { Anchor, Box, Checkbox, Group, Paper, ScrollArea, Text, TextInput, Tooltip, UnstyledButton } from '@mantine/core';
import { api, type Box as BoxT } from '../lib/api';
import { app, useApp } from '../lib/state';
import { usePoll } from '../lib/stats';
import { t } from '../lib/i18n';
import { stateTone } from '../lib/format';
import { Icon } from '../components/Icon';
import { Dot, PageHeader } from '../components/ui';
import { LogViewer } from '../components/LogViewer';

const MAX_BOXES = 100; // same limit as the server

export function Logs() {
	const a = useApp();
	const [boxes, setBoxes] = useState<BoxT[]>([]);
	const [selected, setSelected] = useState<string[]>([]);
	const [query, setQuery] = useState('');
	const preselected = useRef(false);

	async function load() {
		if (!app.daemonUp) return;
		try {
			const list = await api.boxes(true);
			setBoxes(list);
			// Removed boxes drop out of the selection.
			const names = new Set(list.map((b) => b.name));
			setSelected((sel) => (sel.every((n) => names.has(n)) ? sel : sel.filter((n) => names.has(n))));
			// Start with all running boxes selected.
			if (!preselected.current) {
				preselected.current = true;
				setSelected(list.filter((b) => b.state === 'running').map((b) => b.name).slice(0, MAX_BOXES));
			}
		} catch {
			/* the layout shows the daemon state */
		}
	}
	usePoll(load, a.refreshMs, [a.daemonUp]);

	const toggle = (name: string) => setSelected(selected.includes(name) ? selected.filter((n) => n !== name) : [...selected, name].slice(-MAX_BOXES));
	const shown = [...boxes]
		.filter((b) => !query || [b.name, ...b.scripts.map((s) => s.name)].some((x) => x.toLowerCase().includes(query.toLowerCase())))
		.sort((x, y) => Number(y.state === 'running') - Number(x.state === 'running') || x.name.localeCompare(y.name));
	/** All boxes in the list, so an active filter narrows it down. Boxes picked before stay picked. */
	function selectAll() {
		const all = [...new Set([...selected, ...shown.map((b) => b.name)])];
		if (all.length > MAX_BOXES) app.toast(t('logsp.tooMany', { n: MAX_BOXES }), 'bad');
		setSelected(all.slice(0, MAX_BOXES));
	}

	return (
		<Box className="bh-page">
			<PageHeader title={t('logsp.title')} count={selected.length} />
			<Box className="bh-fill" style={{ display: 'grid', gridTemplateColumns: 'minmax(200px, 250px) 1fr', gap: 12, overflow: 'hidden' }}>
				<Paper withBorder radius="md" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 0 }}>
					<Box p={6} style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
						<TextInput size="xs" placeholder={t('logsp.filter')} leftSection={<Icon name="search" size={13} />} value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
					</Box>
					<ScrollArea style={{ flex: 1 }} p={4}>
						{query && shown.length === 0 && (
							<Text size="xs" c="dimmed" p="sm">
								{t('common.noMatch')}
							</Text>
						)}
						{shown.map((b) => {
							const on = selected.includes(b.name);
							return (
								<UnstyledButton key={b.name} className="bh-file" data-active={on || undefined} onClick={() => toggle(b.name)}>
									<Checkbox size="xs" checked={on} readOnly tabIndex={-1} aria-hidden style={{ pointerEvents: 'none' }} />
									<Dot tone={stateTone(b.state)} />
									<Box style={{ minWidth: 0, flex: 1 }}>
										<Text size="sm" truncate>
											{b.name}
										</Text>
										<Text size="10px" c="dimmed" ff="monospace" truncate>
											{b.scripts.map((s) => s.name).join(', ')}
										</Text>
									</Box>
								</UnstyledButton>
							);
						})}
					</ScrollArea>
					<Group justify="space-between" px="sm" py={6} style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}>
						<Text size="xs" c="dimmed">
							{t('logsp.selected', { n: selected.length })}
						</Text>
						<Group gap="xs">
							<Tooltip label={t('logsp.everythingHint')}>
								<Anchor component="button" size="xs" fw={600} onClick={selectAll}>
									{t('logsp.everything')}
								</Anchor>
							</Tooltip>
							<Anchor component="button" size="xs" onClick={() => setSelected(boxes.filter((b) => b.state === 'running').map((b) => b.name).slice(0, MAX_BOXES))}>
								{t('logsp.all')}
							</Anchor>
							<Anchor component="button" size="xs" c="dimmed" onClick={() => setSelected([])}>
								{t('logsp.clear')}
							</Anchor>
						</Group>
					</Group>
				</Paper>
				<Box style={{ minHeight: 0 }}>
					{selected.length === 0 ? (
						<Paper withBorder radius="md" h="100%" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
							<Text c="dimmed" size="sm">
								{t('logsp.none')}
							</Text>
						</Paper>
					) : (
						<LogViewer boxes={selected} height="100%" />
					)}
				</Box>
			</Box>
		</Box>
	);
}
