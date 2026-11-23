// Earlier versions of the project's files: compare with the current file and put one back.
import { useEffect, useRef, useState } from 'react';
import { Box, Button, Group, Paper, ScrollArea, Select, Text, UnstyledButton } from '@mantine/core';
import { api, type ProjectVersion } from '../lib/api';
import { diffLines } from '../lib/diff';
import { dateTime } from '../lib/format';
import { t } from '../lib/i18n';
import { act, confirmIf } from '../lib/state';
import { Icon } from './Icon';
import { Loading } from './ui';

export function ProjectHistory({ id, projectFile = 'tsbox.json', active = false, current = '', locked = false, onRestored }: { id: string; projectFile?: string; active?: boolean; current?: string; locked?: boolean; onRestored?: () => void }) {
	const [versions, setVersions] = useState<ProjectVersion[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [file, setFile] = useState('');
	const [selected, setSelected] = useState<ProjectVersion | null>(null);
	const [content, setContent] = useState<string | null>(null);
	const [now, setNow] = useState<string | null>(null); // the file as it is today; null = it no longer exists
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const sel = useRef<ProjectVersion | null>(null);

	const pathOf = (v: ProjectVersion) => v.path || projectFile;
	const paths = [...new Set(versions.map(pathOf))].sort((x, y) => (x === projectFile ? -1 : y === projectFile ? 1 : x.localeCompare(y)));
	const shown = versions.filter((v) => pathOf(v) === file);

	async function select(v: ProjectVersion) {
		sel.current = v;
		setSelected(v);
		setContent(null);
		try {
			const [old, today] = await Promise.all([api.historyVersion(id, v.id), api.readFile(id, pathOf(v)).catch(() => null)]);
			if (sel.current?.id === v.id) {
				setNow(today?.content ?? null);
				setContent(old.content);
			}
		} catch (e) {
			setError((e as Error).message);
		}
	}

	async function load(keepFile = file) {
		try {
			const list = await api.history(id);
			setVersions(list);
			setError(null);
			const names = new Set(list.map(pathOf));
			const f = names.has(keepFile) ? keepFile : names.has(projectFile) ? projectFile : ([...names][0] ?? '');
			setFile(f);
			const forFile = list.filter((v) => pathOf(v) === f);
			const prev = sel.current;
			if (prev && forFile.some((v) => v.id === prev.id)) await select(prev);
			else if (forFile.length) await select(forFile[0]);
			else {
				sel.current = null;
				setSelected(null);
				setContent(null);
			}
		} catch (e) {
			setError((e as Error).message);
		}
		setLoaded(true);
	}
	// Reloads when the tab opens and after every change of the project file.
	useEffect(() => {
		if (active) load();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [active, current]);

	async function chooseFile(path: string) {
		setFile(path);
		const first = versions.find((v) => pathOf(v) === path);
		if (first) await select(first);
	}

	// What restoring would change in the current file.
	const diff = content === null ? null : diffLines(now ?? '', content);
	const changes = diff?.filter((l) => l.kind !== 'same').length ?? 0;

	async function restore() {
		if (!selected || locked) return;
		if (!(await confirmIf(t('history.confirm', { file, at: dateTime(selected.at) })))) return;
		const v = selected;
		setBusy(true);
		const ok = await act(t('history.restored'), async () => {
			await api.restoreVersion(id, v.id);
			return true;
		});
		setBusy(false);
		if (ok) {
			sel.current = null;
			setSelected(null);
			setContent(null);
			await load();
			onRestored?.();
		}
	}

	if (!loaded) return <Loading />;
	if (error)
		return (
			<Text size="sm" c="red">
				{error}
			</Text>
		);
	if (versions.length === 0)
		return (
			<Paper withBorder radius="md" p="xl">
				<Text c="dimmed" ta="center" size="sm">
					{t('history.empty')}
				</Text>
			</Paper>
		);

	return (
		<Box style={{ display: 'grid', gridTemplateColumns: 'minmax(190px, 240px) 1fr', gap: 12, height: '100%', minHeight: 352 }}>
			<Paper withBorder radius="md" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 0 }}>
				<Box p={6} style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
					<Select size="xs" classNames={{ input: 'bh-mono' }} aria-label={t('history.file')} allowDeselect={false} data={paths} value={file} onChange={(v) => v && chooseFile(v)} />
				</Box>
				<ScrollArea style={{ flex: 1 }} p={4}>
					{shown.map((v) => (
						<UnstyledButton key={v.id} className="bh-file" data-active={selected?.id === v.id || undefined} onClick={() => select(v)} aria-current={selected?.id === v.id} style={{ display: 'block' }}>
							<Text size="xs" fw={500}>
								{dateTime(v.at)}
							</Text>
							<Text size="11px" c="dimmed" truncate>
								{v.user || t('history.noUser')}
							</Text>
						</UnstyledButton>
					))}
				</ScrollArea>
			</Paper>
			<Paper withBorder radius="md" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 0 }}>
				<Group gap="sm" px="sm" py={6} style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
					<Text size="xs" c="dimmed">
						{changes ? t('history.changes', { n: changes }) : t('history.same')}
					</Text>
					{locked && (
						<Text size="xs" c="orange">
							{t('history.locked')}
						</Text>
					)}
					<Button size="compact-sm" ml="auto" leftSection={<Icon name="history" size={14} />} disabled={content === null || !changes || locked} loading={busy} onClick={restore}>
						{t('history.restore')}
					</Button>
				</Group>
				<Box ff="monospace" fz={12} lh="20px" py={6} style={{ flex: 1, minHeight: 0, overflow: 'auto', background: 'var(--bh-code-bg)' }}>
					{content === null ? (
						<Text c="dimmed" p="md" size="sm">
							{t('common.loading')}
						</Text>
					) : diff === null ? (
						<Box component="pre" px="sm" m={0} style={{ whiteSpace: 'pre-wrap' }}>
							{content}
						</Box>
					) : (
						diff.map((l, i) => (
							<div key={i} className={l.kind === 'add' ? 'bh-diff-add' : l.kind === 'del' ? 'bh-diff-del' : undefined} style={{ display: 'flex', gap: 8, padding: '0 12px' }}>
								<span aria-hidden style={{ width: 12, flexShrink: 0, color: 'var(--mantine-color-dimmed)' }}>
									{l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '}
								</span>
								<span style={{ whiteSpace: 'pre-wrap' }}>{l.text}</span>
							</div>
						))
					)}
				</Box>
			</Paper>
		</Box>
	);
}
