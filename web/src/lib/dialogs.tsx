// Promise-based confirm and prompt dialogs (instead of window.confirm/prompt).
import { useState } from 'react';
import { modals } from '@mantine/modals';
import { Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { t } from './i18n';

export function ask(message: string, opts: { danger?: boolean; title?: string } = {}): Promise<boolean> {
	return new Promise((resolve) => {
		let done = false;
		const finish = (v: boolean) => {
			if (done) return;
			done = true;
			resolve(v);
		};
		modals.openConfirmModal({
			title: opts.title ?? t('common.confirm'),
			centered: true,
			zIndex: 400,
			children: <Text size="sm" style={{ whiteSpace: 'pre-line' }}>{message}</Text>,
			labels: { confirm: t('common.ok'), cancel: t('common.cancel') },
			confirmProps: { color: opts.danger ? 'red' : undefined },
			onConfirm: () => finish(true),
			onCancel: () => finish(false),
			onClose: () => finish(false)
		});
	});
}

function PromptForm({ label, initial, onDone }: { label: string; initial: string; onDone: (v: string | null) => void }) {
	const [value, setValue] = useState(initial);
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				onDone(value);
			}}
		>
			<Stack>
				<TextInput label={label} value={value} onChange={(e) => setValue(e.currentTarget.value)} data-autofocus classNames={{ input: 'bh-mono' }} />
				<Group justify="flex-end">
					<Button variant="default" onClick={() => onDone(null)}>
						{t('common.cancel')}
					</Button>
					<Button type="submit">{t('common.ok')}</Button>
				</Group>
			</Stack>
		</form>
	);
}

/** Asks for a line of text; null = cancelled. */
export function promptText(label: string, initial = ''): Promise<string | null> {
	return new Promise((resolve) => {
		let done = false;
		const id = modals.open({
			centered: true,
			zIndex: 400,
			withCloseButton: false,
			children: (
				<PromptForm
					label={label}
					initial={initial}
					onDone={(v) => {
						done = true;
						modals.close(id);
						resolve(v);
					}}
				/>
			),
			onClose: () => {
				if (!done) resolve(null);
			}
		});
	});
}
