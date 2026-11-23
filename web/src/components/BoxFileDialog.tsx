// Opens an existing tsbox.json or creates a new one. mode 'none' = closed.
import { useEffect, useRef, useState } from 'react';
import { Accordion, Button, Group, Modal, Select, SimpleGrid, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { api, ApiError, type Project } from '../lib/api';
import { act, app, useApp } from '../lib/state';
import { ask } from '../lib/dialogs';
import { t } from '../lib/i18n';
import { templateJson, templates, withDriver } from '../lib/templates';
import { firstDriver } from '../lib/drivers';
import { Icon } from './Icon';

const DEFAULT_NAME = 'my-project';

/** A valid project name from a folder or file path. */
function nameFromPath(value: string) {
	const parts = value.trim().replace(/[\\/]+$/, '').split(/[\\/]/);
	const last = parts.at(-1) ?? '';
	const folder = last.toLowerCase().endsWith('.json') ? (parts.at(-2) ?? '') : last;
	return folder.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32).replace(/^-+|-+$/g, '');
}

/** Script entries of a project file inside its folder; withLog = every box using it has the log SDK. */
function entriesOf(json: string) {
	const found = new Map<string, boolean>();
	type Def = { sdks?: Record<string, unknown>; scripts?: Record<string, { entry?: unknown }> };
	const boxes = (JSON.parse(json) as { boxes?: Record<string, Def> }).boxes ?? {};
	for (const box of Object.values(boxes)) {
		for (const script of Object.values(box?.scripts ?? {})) {
			if (typeof script?.entry !== 'string') continue;
			const entry = script.entry.replace(/\\/g, '/').replace(/^(\.\/)+/, '');
			if (!/\.(m?ts|tsx|m?js)$/.test(entry) || /^([a-zA-Z]:|\/)/.test(entry) || entry.split('/').includes('..')) continue;
			const hasLog = !!box.sdks && 'log' in box.sdks;
			found.set(entry, (found.get(entry) ?? true) && hasLog);
		}
	}
	return [...found].map(([path, withLog]) => ({ path, withLog }));
}

/** A script that keeps its box running until the user replaces it. */
function starter(path: string, withLog: boolean) {
	const file = path.split('/').pop();
	const out = withLog ? 'log.info' : 'console.log';
	const head = withLog ? 'import { log } from "@tsbox/log";\n\n' : '';
	return `// Starter script created by Boxhand. Replace it with your own code.\n${head}${out}("${file} started");\n\nsetInterval(() => ${out}("${file} is running"), 60_000);\n`;
}

export function BoxFileDialog({ mode, onClose, onDone }: { mode: 'none' | 'open' | 'new'; onClose: () => void; onDone?: (p: Project) => void }) {
	const a = useApp();
	const [path, setPath] = useState('');
	const [env, setEnv] = useState(a.env?.id ?? '');
	const driver = firstDriver(a.envs.find((e) => e.id === env));
	const [content, setContent] = useState(() => templateJson(templates[0], DEFAULT_NAME, driver));
	const [name, setName] = useState(DEFAULT_NAME);
	const [templateId, setTemplateId] = useState(templates[0].id);
	const nameEdited = useRef(false); // once edited, the folder no longer decides the name
	const [projects, setProjects] = useState<Project[]>([]);
	const chosen = templates.find((x) => x.id === templateId) ?? templates[0];
	const isNew = mode === 'new';

	// The template may be made before the environments are known: boxes without a driver get it once it is.
	useEffect(() => {
		if (isNew) setContent((c) => withDriver(c, driver));
	}, [driver, isNew]);
	// Default to the current environment whenever the dialog opens.
	useEffect(() => {
		if (mode === 'none') return;
		setEnv(app.env?.id ?? '');
		if (mode === 'new') api.projects().then(setProjects).catch(() => setProjects([]));
	}, [mode]);

	/** Keeps the name in the JSON in step with the name field. */
	function applyName(value: string) {
		setName(value);
		try {
			const j = JSON.parse(content);
			if (j && typeof j === 'object' && !Array.isArray(j)) setContent(JSON.stringify({ ...j, name: value }, null, 2));
		} catch {
			/* shown as jsonError */
		}
	}
	function pathChanged(v: string) {
		setPath(v);
		if (isNew && !nameEdited.current) applyName(nameFromPath(v) || DEFAULT_NAME);
	}
	function contentChanged(v: string) {
		setContent(v);
		try {
			const n = JSON.parse(v)?.name;
			if (typeof n === 'string' && n !== name) {
				setName(n);
				nameEdited.current = true;
			}
		} catch {
			/* shown as jsonError */
		}
	}

	let jsonError: string | null = null;
	let nameError: string | null = null;
	if (isNew) {
		try {
			JSON.parse(content);
		} catch (e) {
			jsonError = (e as Error).message;
		}
		if (!/^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$/.test(name)) nameError = t('projects.nameInvalid');
		else if (projects.some((p) => p.env === env && p.name === name)) nameError = t('projects.nameTaken', { name });
	}

	/** Replaces the file with a template; asks first if the file was edited by hand. */
	async function chooseTemplate(id: string) {
		const next = templates.find((x) => x.id === id) ?? templates[0];
		if (content !== templateJson(chosen, name, driver) && !(await ask(t('tpl.confirm')))) return;
		setTemplateId(next.id);
		setContent(templateJson(next, name, driver));
	}

	/** Creates missing entry files. Existing files are never touched (create = fail if it exists). */
	async function createStarters(id: string, json: string) {
		let entries: { path: string; withLog: boolean }[] = [];
		const created: string[] = [];
		try {
			entries = entriesOf(json);
		} catch {
			return created;
		}
		const existing = new Set((await api.files(id).catch(() => [])).map((f) => f.path));
		for (const { path: file, withLog } of entries) {
			if (existing.has(file)) continue;
			try {
				await api.writeFile(id, file, chosen.files[file] ?? starter(file, withLog), true);
				created.push(file);
			} catch (err) {
				if (err instanceof ApiError && err.status === 409) continue;
				app.toast(t('common.failed', { label: file, error: (err as Error).message }), 'bad');
			}
		}
		return created;
	}

	async function submit(e: React.FormEvent) {
		e.preventDefault();
		if (isNew && (nameError || jsonError)) return;
		const text = isNew ? withDriver(content, driver) : '';
		const p = await act(isNew ? t('projects.created') : t('projects.added'), () => api.addProject(path.trim(), env, text));
		if (!p) return;
		if (isNew) {
			const created = await createStarters(p.id, text);
			if (created.length) app.toast(t('projects.startersCreated', { files: created.join(', ') }));
			setContent(templateJson(templates[0], DEFAULT_NAME, driver));
			setName(DEFAULT_NAME);
			nameEdited.current = false;
			setTemplateId(templates[0].id);
		}
		setPath('');
		onClose();
		onDone?.(p);
	}

	return (
		<Modal
			opened={mode !== 'none'}
			onClose={onClose}
			size="lg"
			centered
			title={
				<Group gap="xs">
					<Icon name={isNew ? 'plus' : 'folder'} size={18} />
					<Text fw={600}>{isNew ? t('projects.newTitle') : t('projects.openTitle')}</Text>
				</Group>
			}
		>
			<form onSubmit={submit}>
				<Stack>
					<SimpleGrid cols={{ base: 1, sm: 3 }}>
						<TextInput
							style={{ gridColumn: 'span 2' }}
							label={`${isNew ? t('projects.pathNew') : t('projects.pathOpen')} ${t('projects.pathHint')}`}
							required
							classNames={{ input: 'bh-mono' }}
							value={path}
							onChange={(e) => pathChanged(e.currentTarget.value)}
							placeholder={a.info?.os === 'windows' ? 'C:\\boxes\\my-project' : '/srv/boxes/my-project'}
						/>
						<Select label={t('projects.env')} allowDeselect={false} data={a.envs.map((e) => ({ value: e.id, label: e.name }))} value={env} onChange={(v) => v && setEnv(v)} />
					</SimpleGrid>
					{isNew && (
						<>
							<Select
								label={t('tpl.label')}
								allowDeselect={false}
								data={templates.map((x) => ({ value: x.id, label: t(x.label) }))}
								value={templateId}
								onChange={(v) => v && chooseTemplate(v)}
							/>
							<TextInput
								label={t('projects.name')}
								required
								maxLength={32}
								classNames={{ input: 'bh-mono' }}
								spellCheck={false}
								error={nameError}
								value={name}
								onChange={(e) => {
									nameEdited.current = true;
									applyName(e.currentTarget.value);
								}}
							/>
							<Accordion variant="contained" defaultValue={jsonError ? 'json' : null}>
								<Accordion.Item value="json">
									<Accordion.Control>
										<Text size="sm">{t('projects.advanced')}</Text>
									</Accordion.Control>
									<Accordion.Panel>
										<Textarea aria-label="tsbox.json" styles={{ input: { fontSize: 12, fontFamily: 'var(--mantine-font-family-monospace)' } }} autosize minRows={10} maxRows={18} spellCheck={false} value={content} onChange={(e) => contentChanged(e.currentTarget.value)} error={jsonError} />
									</Accordion.Panel>
								</Accordion.Item>
							</Accordion>
						</>
					)}
					<Group justify="flex-end">
						<Button variant="default" onClick={onClose}>
							{t('common.cancel')}
						</Button>
						<Button type="submit" disabled={!!nameError || !!jsonError}>
							{isNew ? t('projects.create') : t('projects.add')}
						</Button>
					</Group>
				</Stack>
			</form>
		</Modal>
	);
}
