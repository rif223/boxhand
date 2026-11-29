// The folder of a box (the common directory of its entry files, like a service of docker compose) as a file
// tree with editor, the entry file of the script opened first. Save, then rebuild the box from the files.
// Boxes of a project in Boxhand go through the project files (with history); others through the daemon.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Button, Group, Modal, Text } from '@mantine/core';
import { api, type BoxFolder } from '../lib/api';
import { act, app } from '../lib/state';
import { ask } from '../lib/dialogs';
import { t } from '../lib/i18n';
import { Icon } from './Icon';
import { Loading } from './ui';
import { ProjectFiles, type FileSource, type FilesHandle } from './ProjectFiles';

export function BoxScriptDialog({
	box,
	script,
	project,
	onClose,
	onUpdated
}: {
	box: string;
	script: string | null;
	/** the box belongs to this project in Boxhand: its folder and the entry of the script, relative to the project */
	project?: { id: string; dir: string; folder: string; entry: string };
	onClose: () => void;
	onUpdated?: () => void;
}) {
	const [folder, setFolder] = useState<BoxFolder | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [dirty, setDirty] = useState(false);
	const [busy, setBusy] = useState(false);
	const files = useRef<FilesHandle>(null);

	useEffect(() => {
		setFolder(null);
		setError(null);
		setDirty(false);
		if (script === null) return;
		if (project) {
			const pre = project.folder ? project.folder + '/' : '';
			const root = project.dir.replace(/[\\/]+$/, '') + (project.folder ? '/' + project.folder : '');
			setFolder({ root, entry: project.entry.slice(pre.length), files: [] });
			return;
		}
		api.boxFiles(box, script)
			.then(setFolder)
			.catch((e) => setError((e as Error).message));
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [box, script, project?.id, project?.folder, project?.entry]);

	const source = useMemo<FileSource | undefined>(() => {
		if (script === null) return undefined;
		if (project) {
			const pre = project.folder ? project.folder + '/' : '';
			return {
				files: () => api.files(project.id).then((fs) => fs.filter((f) => f.path.startsWith(pre)).map((f) => ({ ...f, path: f.path.slice(pre.length) }))),
				read: (path) => api.readFile(project.id, pre + path),
				write: (path, content, create) => api.writeFile(project.id, pre + path, content, create)
			};
		}
		return {
			files: () => api.boxFiles(box, script).then((f) => f.files),
			read: (path) => api.readBoxFile(box, script, path),
			write: (path, content, create) => api.writeBoxFile(box, script, path, content, create)
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [box, script, project?.id, project?.folder]);

	async function close() {
		if (dirty && !(await ask(t('projects.confirmDiscard')))) return;
		onClose();
	}

	async function save(thenUpdate: boolean) {
		setBusy(true);
		if (!(await files.current?.save())) return setBusy(false);
		if (thenUpdate) {
			if (await act(t('box.updated', { name: box }), () => api.updateBox(box, {}))) {
				onUpdated?.();
				app.refresh();
			}
		}
		setBusy(false);
	}

	return (
		<Modal
			opened={script !== null}
			onClose={close}
			size="90rem"
			centered
			zIndex={400}
			styles={{ title: { minWidth: 0, flex: 1 } }}
			title={
				<Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
					<Icon name="code" size={18} />
					<Text fw={600} style={{ flexShrink: 0 }}>
						{box} · {script}
					</Text>
					<Text size="xs" c="dimmed" ff="monospace" truncate="start" style={{ minWidth: 0 }} title={folder?.root}>
						{folder?.root}
					</Text>
				</Group>
			}
		>
			{error ? (
				<Text c="red" size="sm">
					{error}
				</Text>
			) : !folder || !source ? (
				<Loading />
			) : (
				<>
					<Text size="xs" c="dimmed" mb="xs">
						{t('box.filesHint', { entry: folder.entry })}
					</Text>
					<Box h="62vh">
						<ProjectFiles
							ref={files}
							id={`${box}/${script}`}
							source={source}
							projectFile={!project && folder.files.some((f) => f.path === 'tsbox.json') ? 'tsbox.json' : ''}
							initial={folder.entry}
							highlight={[folder.entry]}
							newPrefix=""
							onDirty={setDirty}
						/>
					</Box>
					<Group justify="flex-end" mt="md" gap="xs">
						<Button variant="default" onClick={close}>
							{t('common.cancel')}
						</Button>
						<Button variant="default" leftSection={<Icon name="save" size={14} />} disabled={!dirty || busy} onClick={() => save(false)}>
							{t('common.save')}
						</Button>
						<Button leftSection={<Icon name="restart" size={14} />} loading={busy} onClick={() => save(true)}>
							{dirty ? t('box.saveUpdate') : t('box.update')}
						</Button>
					</Group>
				</>
			)}
		</Modal>
	);
}
