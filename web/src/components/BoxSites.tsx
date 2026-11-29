// Websites of one box in tsbox.json, which tsbox enforces: outgoing the host grants of its http SDK, incoming
// whether the box is exposed through the gateway of tsboxd at /<box>/ (the box itself keeps no network).
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Group, Paper, Pill, Stack, Switch, Text, TextInput } from '@mantine/core';
import { normalizeHost } from '../lib/hosts';
import { useApp } from '../lib/state';
import { t } from '../lib/i18n';
import { Icon } from './Icon';
import { ToneBadge } from './ui';

type Sdk = { grants?: Record<string, string[]>; config?: Record<string, unknown> };
type Def = { sdks?: Record<string, Sdk>; expose?: boolean };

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
		/** Name of the box at tsboxd (its path at the gateway). */
		boxName: string;
		/** Hosts the running box uses; null if it does not run. */
		running?: string[] | null;
		/** Whether the running box is exposed; undefined if it does not run. */
		runningExpose?: boolean;
		isolated?: boolean;
		busy?: boolean;
		onSave: (text: string, thenUp: boolean) => Promise<boolean>;
		onDirty?: (dirty: boolean) => void;
	}
>(function BoxSites({ content, boxKey, boxName, running = null, runningExpose, isolated, busy = false, onSave, onDirty }, ref) {
	const a = useApp();
	const defined = useMemo(() => [...(parse(content)?.boxes?.[boxKey]?.sdks?.http?.grants?.host ?? [])], [content, boxKey]);
	const definedExpose = useMemo(() => !!parse(content)?.boxes?.[boxKey]?.expose, [content, boxKey]);
	const [draft, setDraft] = useState<string[]>(defined);
	const [expose, setExpose] = useState(definedExpose);
	const [input, setInput] = useState('');
	const [error, setError] = useState('');
	const [saving, setSaving] = useState(false);
	const hostsChanged = !same(draft, defined);
	const exposeChanged = expose !== definedExpose;
	const changed = hostsChanged || exposeChanged;
	const needsUp = running !== null && (!same(running, defined) || (runningExpose !== undefined && runningExpose !== definedExpose));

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

	// The same for "expose".
	const lastExpose = useRef<boolean | null>(null);
	useEffect(() => {
		const prev = lastExpose.current;
		if (prev === definedExpose) return;
		if (prev === null || expose === prev) setExpose(definedExpose);
		lastExpose.current = definedExpose;
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [definedExpose]);

	useImperativeHandle(ref, () => ({
		discard: () => {
			setDraft([...defined]);
			setExpose(definedExpose);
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
		if (expose) box.expose = true;
		else delete box.expose;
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
					<DirIcon dir="outbound" />
					<Text size="sm" fw={600}>
						{t('sites.outgoing')}
					</Text>
					{hostsChanged ? <ToneBadge tone="warn">{t('projects.unsaved')}</ToneBadge> : needsUp ? <ToneBadge tone="warn">{t('sites.needsUp')}</ToneBadge> : null}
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
			<Paper withBorder radius="md" p="md">
				<Group gap="xs" mb="sm">
					<DirIcon dir="inbound" />
					<Text size="sm" fw={600}>
						{t('sites.incoming')}
					</Text>
					{exposeChanged && <ToneBadge tone="warn">{t('projects.unsaved')}</ToneBadge>}
				</Group>
				<Switch
					checked={expose}
					onChange={(e) => setExpose(e.currentTarget.checked)}
					label={t('expose.label')}
					description={
						<>
							{t('expose.hint')}{' '}
							<Text span ff="monospace" fz="xs">
								/{boxName || boxKey}/
							</Text>
						</>
					}
				/>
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

/** Arrow for incoming or outgoing traffic. */
export function DirIcon({ dir }: { dir: 'inbound' | 'outbound' }) {
	return (
		<Box c="dimmed" style={{ display: 'flex' }}>
			<Icon name={dir} size={16} />
		</Box>
	);
}
