// Allowed websites of one box: the host grants of its http SDK in tsbox.json, which tsbox enforces.
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Alert, Button, Group, Paper, Pill, Stack, Text, TextInput } from '@mantine/core';
import { normalizeHost } from '../lib/hosts';
import { useApp } from '../lib/state';
import { t } from '../lib/i18n';
import { Icon } from './Icon';
import { ToneBadge } from './ui';

type Sdk = { grants?: Record<string, string[]>; config?: Record<string, unknown> };
type Def = { sdks?: Record<string, Sdk> };

export interface Discardable {
	discard: () => void;
}

function parse(content?: string): { boxes?: Record<string, Def> } | null {
	try {
		const j = JSON.parse(content ?? '');
		return j && typeof j === 'object' ? j : null;
	} catch {
		return null;
	}
}
const same = (a: string[] = [], b: string[] = []) => [...a].sort().join('\n') === [...b].sort().join('\n');

export const BoxSites = forwardRef<
	Discardable,
	{
		content?: string;
		boxKey: string;
		/** Hosts the running box uses; null if it does not run. */
		running?: string[] | null;
		isolated?: boolean;
		busy?: boolean;
		onSave: (text: string, thenUp: boolean) => Promise<boolean>;
		onDirty?: (dirty: boolean) => void;
	}
>(function BoxSites({ content, boxKey, running = null, isolated, busy = false, onSave, onDirty }, ref) {
	const a = useApp();
	const defined = useMemo(() => [...(parse(content)?.boxes?.[boxKey]?.sdks?.http?.grants?.host ?? [])], [content, boxKey]);
	const [draft, setDraft] = useState<string[]>(defined);
	const [input, setInput] = useState('');
	const [error, setError] = useState('');
	const [saving, setSaving] = useState(false);
	const changed = !same(draft, defined);
	const needsUp = running !== null && !same(running, defined);

	useEffect(() => onDirty?.(changed), [changed]); // eslint-disable-line react-hooks/exhaustive-deps

	// Takes over changes from the file, but never overwrites what is being edited.
	const last = useRef<string[] | null>(null);
	useEffect(() => {
		const prev = last.current;
		if (prev && same(prev, defined)) return;
		if (!prev || same(draft, prev)) setDraft([...defined]);
		last.current = defined;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [defined]);

	useImperativeHandle(ref, () => ({
		discard: () => {
			setDraft([...defined]);
			setInput('');
			setError('');
		}
	}));

	function add(e: React.FormEvent) {
		e.preventDefault();
		setError('');
		if (!input.trim()) return;
		const v = normalizeHost(input);
		if (!v) setError(t('sites.invalid'));
		else if (draft.includes(v)) setError(t('sites.duplicate', { host: v }));
		else {
			setDraft([...draft, v]);
			setInput('');
		}
	}

	async function save(thenUp: boolean) {
		const j = parse(content);
		const box = j?.boxes?.[boxKey];
		if (!j || !box) return;
		setError('');
		if (draft.length) {
			box.sdks ??= {};
			box.sdks.http ??= {};
			box.sdks.http.grants = { ...box.sdks.http.grants, host: draft };
		} else if (Object.keys(box.sdks?.http?.config ?? {}).length) {
			// The http SDK needs at least one host; removing it here would silently drop its settings.
			setError(t('sites.hasConfig'));
			return;
		} else if (box.sdks) {
			delete box.sdks.http;
		}
		setSaving(true);
		await onSave(JSON.stringify(j, null, 2) + (content?.endsWith('\n') ? '\n' : ''), thenUp);
		setSaving(false);
	}

	return (
		<Stack gap="sm" maw={760}>
			{isolated === false && (
				<Alert color="orange" variant="light" icon={<Icon name="alert" size={16} />} p="sm">
					<Text size="xs">{t('sites.devWarning')}</Text>
				</Alert>
			)}
			<Paper withBorder radius="md" p="md">
				<Group gap="xs" mb="sm">
					<Text size="sm" fw={600}>
						{t('sites.title')}
					</Text>
					{changed ? <ToneBadge tone="warn">{t('projects.unsaved')}</ToneBadge> : needsUp ? <ToneBadge tone="warn">{t('sites.needsUp')}</ToneBadge> : null}
				</Group>
				{draft.length ? (
					<Group gap={6}>
						{draft.map((host) => (
							<Pill
								key={host}
								withRemoveButton
								ff="monospace"
								removeButtonProps={{ 'aria-label': t('sites.remove', { host }) }}
								onRemove={() => {
									setError('');
									setDraft(draft.filter((h) => h !== host));
								}}
							>
								{host}
							</Pill>
						))}
					</Group>
				) : (
					<Text size="xs" c="dimmed">
						{t('sites.none')}
					</Text>
				)}
				<form onSubmit={add}>
					<Group gap="xs" mt="sm" wrap="nowrap">
						<TextInput
							size="xs"
							style={{ flex: 1 }}
							classNames={{ input: 'bh-mono' }}
							aria-label={t('sites.add')}
							spellCheck={false}
							placeholder="api.example.com, *.example.org"
							value={input}
							onChange={(e) => setInput(e.currentTarget.value)}
							error={error || undefined}
						/>
						<Button size="xs" variant="default" type="submit" leftSection={<Icon name="plus" size={14} />}>
							{t('sites.add')}
						</Button>
					</Group>
				</form>
			</Paper>
			<Group justify="flex-end" gap="xs">
				{needsUp && !changed && (
					<Text size="xs" c="orange" mr="auto">
						{t('sites.pending')}
					</Text>
				)}
				<Button variant="default" leftSection={<Icon name="save" size={14} />} disabled={!changed || saving || busy} onClick={() => save(false)}>
					{t('common.save')}
				</Button>
				<Button
					leftSection={<Icon name="up" size={14} />}
					disabled={(!changed && !needsUp) || saving || busy || !a.info?.cliFound}
					onClick={() => (changed ? save(true) : onSave(content ?? '', true))}
				>
					{changed ? t('projects.saveUp') : t('projects.up')}
				</Button>
			</Group>
		</Stack>
	);
});
