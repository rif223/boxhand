// File tree + editor for the folder of one tsbox.json, or for the folder of a box (source).
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ActionIcon, Box, Button, Group, Paper, ScrollArea, Text, Tooltip } from '@mantine/core';
import { api, type FileEntry } from '../lib/api';
import { act, app } from '../lib/state';
import { ask, promptText } from '../lib/dialogs';
import { bytes } from '../lib/format';
import { t } from '../lib/i18n';
import { Icon } from './Icon';
import { CodeEditor, type Lang } from './CodeEditor';
import { Dot } from './ui';

/** Where the files come from; default: the project with the id. */
export interface FileSource {
	files: () => Promise<FileEntry[]>;
	read: (path: string) => Promise<{ content: string }>;
	write: (path: string, content: string, create?: boolean) => Promise<unknown>;
}

const projectSource = (id: string): FileSource => ({
	files: () => api.files(id),
	read: (path) => api.readFile(id, path),
	write: (path, content, create) => api.writeFile(id, path, content, create)
});

export interface FilesHandle {
	save: () => Promise<boolean>;
	discard: () => void;
	reload: () => Promise<void>;
}

const fileIcon = (p: string) => (/\.jsonc?$/.test(p) ? 'braces' : /\.(m?ts|tsx|m?js)$/.test(p) ? 'code' : 'file');

export const ProjectFiles = forwardRef<
	FilesHandle,
	{ id: string; source?: FileSource; projectFile?: string; initial?: string; highlight?: string[]; newPrefix?: string; onDirty?: (d: boolean) => void }
>(function ProjectFiles({ id, source, projectFile = 'tsbox.json', initial = '', highlight = [], newPrefix = '', onDirty }, ref) {
	const src = source ?? projectSource(id);
	const [files, setFiles] = useState<FileEntry[]>([]);
	const [current, setCurrent] = useState('');
	const [content, setContent] = useState('');
	const [saved, setSaved] = useState('');
	// The latest values for the async handlers.
	const s = useRef({ current, content, saved });
	s.current = { current, content, saved };

	const dirty = content !== saved;
	useEffect(() => onDirty?.(dirty), [dirty]); // eslint-disable-line react-hooks/exhaustive-deps
	const entry = files.find((f) => f.path === current);
	const readOnly = !!entry && !entry.editable;
	const language: Lang = /\.jsonc?$/.test(current) ? 'json' : /\.(m?ts|tsx|m?js)$/.test(current) ? 'ts' : 'text';
	let jsonError: string | null = null;
	if (current === projectFile) {
		try {
			JSON.parse(content);
		} catch (e) {
			jsonError = (e as Error).message;
		}
	}

	async function loadFiles() {
		try {
			const f = await src.files();
			setFiles(f);
			return f;
		} catch {
			setFiles([]);
			return [];
		}
	}

	async function openFile(path: string, force = false) {
		const cur = s.current;
		if (!force && path === cur.current) return;
		if (!force && cur.content !== cur.saved && !(await ask(t('files.switchUnsaved', { path: cur.current })))) return;
		try {
			const f = await src.read(path);
			setCurrent(path);
			setContent(f.content);
			setSaved(f.content);
		} catch (e) {
			app.toast((e as Error).message, 'bad');
		}
	}

	useEffect(() => {
		(async () => {
			const list = await loadFiles();
			const first = initial && list.some((f) => f.path === initial) ? initial : list.some((f) => f.path === projectFile) ? projectFile : (list[0]?.path ?? '');
			if (!first) return;
			await openFile(first, true);
		})();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [id]);

	/** Saves the open file. False means it is not safe to go on (invalid project file or failed write). */
	async function save() {
		const { current: path, content: text, saved: was } = s.current;
		if (path === projectFile) {
			try {
				JSON.parse(text);
			} catch (e) {
				app.toast(t('projects.invalidFile', { file: path, error: (e as Error).message }), 'bad');
				return false;
			}
		}
		const ro = files.find((f) => f.path === path)?.editable === false;
		if (text === was || ro) return true;
		const r = await act(t('projects.saved'), () => src.write(path, text));
		if (!r) return false;
		// Keeps anything typed while the request was running marked as unsaved.
		if (s.current.current === path) setSaved(text);
		loadFiles();
		return true;
	}

	useImperativeHandle(ref, () => ({
		save,
		discard: () => setContent(s.current.saved),
		reload: async () => {
			await loadFiles();
			const cur = s.current;
			if (cur.current && cur.content === cur.saved) await openFile(cur.current, true);
		}
	}));

	async function newFile() {
		const path = await promptText(t('files.newPrompt'), newPrefix);
		if (!path || path.endsWith('/')) return;
		const starter = /\.(m?ts|js)$/.test(path) ? `import { log } from "@tsbox/log";\n\nlog.info("hello from ${path.split('/').pop()}");\n` : '';
		const r = await act(t('files.created', { path }), () => src.write(path, starter, true));
		if (r) {
			await loadFiles();
			await openFile(path, true);
		}
	}

	const groups = new Map<string, FileEntry[]>();
	for (const f of files) {
		const i = f.path.lastIndexOf('/');
		const dir = i < 0 ? '' : f.path.slice(0, i);
		if (!groups.has(dir)) groups.set(dir, []);
		groups.get(dir)!.push(f);
	}
	const tree = [...groups.entries()].sort(([x], [y]) => x.localeCompare(y));

	return (
		<Box style={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 230px) 1fr', gap: 12, height: '100%', minHeight: 384 }}>
			<Paper withBorder radius="md" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 0 }}>
				<Group justify="space-between" px="sm" py={6} style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
					<Text size="xs" fw={600}>
						{t('files.title')}
					</Text>
					<Tooltip label={t('files.new')}>
						<ActionIcon size="sm" variant="subtle" color="gray" aria-label={t('files.new')} onClick={newFile}>
							<Icon name="plus" size={14} />
						</ActionIcon>
					</Tooltip>
				</Group>
				<ScrollArea style={{ flex: 1 }} p={4}>
					{tree.map(([dir, entries]) => (
						<div key={dir}>
							{dir && (
								<Group gap={6} px={8} pt={8} pb={2} c="dimmed">
									<Icon name="folder" size={13} />
									<Text size="xs">{dir}/</Text>
								</Group>
							)}
							{entries.map((f) => (
								<button
									key={f.path}
									className="bh-file"
									data-active={f.path === current || undefined}
									style={{ paddingLeft: dir ? 24 : 8, opacity: f.editable ? 1 : 0.55 }}
									onClick={() => openFile(f.path)}
									title={`${f.path} · ${bytes(f.size)}`}
								>
									<Box c="dimmed" style={{ display: 'flex' }}>
										<Icon name={fileIcon(f.path)} size={14} />
									</Box>
									<Text span size="sm" truncate fw={highlight.includes(f.path) ? 600 : undefined}>
										{f.path.split('/').pop()}
									</Text>
									<Box ml="auto" style={{ display: 'flex' }}>
										{f.path === current && dirty ? <Dot tone="warn" /> : highlight.includes(f.path) ? <Dot tone="busy" /> : null}
									</Box>
								</button>
							))}
						</div>
					))}
				</ScrollArea>
			</Paper>

			<Paper withBorder radius="md" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 0 }}>
				<Group gap="sm" px="sm" py={6} wrap="nowrap" style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
					<Text size="sm" fw={500} ff="monospace" truncate>
						{current}
					</Text>
					{readOnly && (
						<Text size="xs" c="dimmed">
							{t('files.readonly')}
						</Text>
					)}
					{dirty && (
						<Text size="xs" c="orange">
							{t('projects.unsaved')}
						</Text>
					)}
					{jsonError && (
						<Text size="xs" c="red" truncate title={jsonError}>
							{jsonError}
						</Text>
					)}
					<Button size="compact-sm" variant="default" ml="auto" leftSection={<Icon name="save" size={14} />} disabled={!dirty || !!jsonError || readOnly} onClick={save} title={t('projects.saveTitle')}>
						{t('common.save')}
					</Button>
				</Group>
				<Box style={{ flex: 1, minHeight: 0 }}>
					<CodeEditor value={content} onChange={setContent} language={language} readOnly={readOnly} onSave={save} />
				</Box>
			</Paper>
		</Box>
	);
});
