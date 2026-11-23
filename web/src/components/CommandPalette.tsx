// Ctrl/Cmd+K: jump to pages, switch environments, open boxes of the current environment.
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Badge } from '@mantine/core';
import { Spotlight, spotlight } from '@mantine/spotlight';
import { api, type Box } from '../lib/api';
import { app, useApp } from '../lib/state';
import { t, type Key } from '../lib/i18n';
import { Icon } from './Icon';

type Item = { id: string; group: string; label: string; hint?: string; icon: string; run: () => void };

export function CommandPalette({ nav }: { nav: { href: string; label: Key; icon: string }[] }) {
	const a = useApp();
	const navigate = useNavigate();
	const [query, setQuery] = useState('');
	const [boxes, setBoxes] = useState<Box[]>([]);

	const q = query.trim().toLowerCase();
	const match = (s: string) => !q || s.toLowerCase().includes(q);
	const items: Item[] = [];
	for (const n of nav) if (match(t(n.label))) items.push({ id: 'n' + n.href, group: t('palette.navigation'), label: t(n.label), icon: n.icon, run: () => navigate(n.href) });
	for (const e of a.envs)
		if (e.id !== a.env?.id && match(e.name)) items.push({ id: 'e' + e.id, group: t('palette.envs'), label: e.name, icon: 'layers', run: () => app.selectEnv(e.id) });
	for (const b of boxes)
		if (q && match(b.name))
			items.push({ id: 'b' + b.name, group: t('palette.boxes'), label: b.name, hint: b.state, icon: 'box', run: () => navigate(`/projects?box=${encodeURIComponent(b.name)}`) });
	const shown = items.slice(0, 30);
	const groups = [...new Set(shown.map((i) => i.group))];

	// Ctrl/Cmd+K works everywhere, also inside the code editor and over open dialogs.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
				e.preventDefault();
				e.stopPropagation();
				spotlight.toggle();
			}
		};
		window.addEventListener('keydown', onKey, true);
		return () => window.removeEventListener('keydown', onKey, true);
	}, []);

	return (
		<Spotlight.Root
			query={query}
			onQueryChange={setQuery}
			shortcut={null}
			zIndex={500}
			scrollable
			maxHeight={380}
			onSpotlightOpen={() => {
				setQuery('');
				if (app.daemonUp) api.boxes(true).then(setBoxes).catch(() => setBoxes([]));
			}}
		>
			<Spotlight.Search placeholder={t('palette.placeholder')} leftSection={<Icon name="search" size={18} />} />
			<Spotlight.ActionsList>
				{groups.map((g) => (
					<Spotlight.ActionsGroup key={g} label={g}>
						{shown
							.filter((i) => i.group === g)
							.map((i) => (
								<Spotlight.Action
									key={i.id}
									label={i.label}
									leftSection={<Icon name={i.icon} size={16} />}
									rightSection={
										i.hint ? (
											<Badge variant="default" size="xs" ff="monospace">
												{i.hint}
											</Badge>
										) : undefined
									}
									onClick={i.run}
								/>
							))}
					</Spotlight.ActionsGroup>
				))}
				{shown.length === 0 && <Spotlight.Empty>{t('palette.empty')}</Spotlight.Empty>}
			</Spotlight.ActionsList>
		</Spotlight.Root>
	);
}
