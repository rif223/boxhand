// The entry file of a script of a box without a project file: view, edit and rebuild the box from it.
import { useEffect, useState } from 'react';
import { Box, Button, Group, Modal, Text } from '@mantine/core';
import { api, type BoxScript } from '../lib/api';
import { act, app } from '../lib/state';
import { ask } from '../lib/dialogs';
import { t } from '../lib/i18n';
import { CodeEditor, type Lang } from './CodeEditor';
import { Icon } from './Icon';
import { Loading } from './ui';

const langOf = (path: string): Lang => (/\.(json|jsonc)$/i.test(path) ? 'json' : /\.(m?[jt]sx?)$/i.test(path) ? 'ts' : 'text');

export function BoxScriptDialog({ box, script, onClose, onUpdated }: { box: string; script: string | null; onClose: () => void; onUpdated?: () => void }) {
	const [file, setFile] = useState<BoxScript | null>(null);
	const [content, setContent] = useState('');
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const dirty = !!file && content !== file.content;

	useEffect(() => {
		setFile(null);
		setError(null);
		if (script === null) return;
		api.boxScript(box, script)
			.then((f) => {
				setFile(f);
				setContent(f.content);
			})
			.catch((e) => setError((e as Error).message));
	}, [box, script]);

	async function close() {
		if (dirty && !(await ask(t('projects.confirmDiscard')))) return;
		onClose();
	}

	async function save(thenUpdate: boolean) {
		if (!file) return;
		setBusy(true);
		if (dirty) {
			const ok = await act(t('projects.saved'), () => api.writeBoxScript(box, file.script, content).then(() => true));
			if (!ok) return setBusy(false);
			setFile({ ...file, content });
		}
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
			size="xl"
			centered
			zIndex={400}
			styles={{ title: { minWidth: 0, flex: 1 } }}
			title={
				<Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
					<Icon name="code" size={18} />
					<Text fw={600} style={{ flexShrink: 0 }}>{file?.script ?? script}</Text>
					<Text size="xs" c="dimmed" ff="monospace" truncate="start" style={{ minWidth: 0 }} title={file?.path}>
						{file?.path}
					</Text>
				</Group>
			}
		>
			{error ? (
				<Text c="red" size="sm">
					{error}
				</Text>
			) : !file ? (
				<Loading />
			) : (
				<>
					<Box h="60vh" style={{ border: '1px solid var(--mantine-color-default-border)', borderRadius: 'var(--mantine-radius-sm)', overflow: 'hidden' }}>
						<CodeEditor value={content} onChange={setContent} language={langOf(file.path)} readOnly={!file.editable} onSave={() => save(false)} />
					</Box>
					<Group justify="flex-end" mt="md" gap="xs">
						<Button variant="default" onClick={close}>
							{t('common.cancel')}
						</Button>
						{file.editable && (
							<>
								<Button variant="default" leftSection={<Icon name="save" size={14} />} disabled={!dirty || busy} onClick={() => save(false)}>
									{t('common.save')}
								</Button>
								<Button leftSection={<Icon name="restart" size={14} />} loading={busy} onClick={() => save(true)}>
									{dirty ? t('box.saveUpdate') : t('box.update')}
								</Button>
							</>
						)}
					</Group>
				</>
			)}
		</Modal>
	);
}
