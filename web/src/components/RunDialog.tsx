// Starts a single script as a new box (tsbox run -d) in the current environment.
import { useEffect, useState } from 'react';
import { Button, Checkbox, Chip, Group, Modal, NumberInput, Select, SimpleGrid, Stack, Text, TextInput, Textarea } from '@mantine/core';
import { api, type CliResult, type HealthConfig, type SDK } from '../lib/api';
import { actCli, app, useApp } from '../lib/state';
import { t } from '../lib/i18n';
import { normalizeHost } from '../lib/hosts';
import { usableDrivers } from '../lib/drivers';
import { choosableRuntimes, defaultRuntime } from '../lib/runtimes';
import { Icon } from './Icon';
import { Output } from './ui';
import { HealthFields, cleanHealth, healthError } from './HealthFields';

export function RunDialog({ open, onClose, onStarted }: { open: boolean; onClose: () => void; onStarted?: () => void }) {
	const a = useApp();
	const [entry, setEntry] = useState('');
	const [name, setName] = useState('');
	const [memory, setMemory] = useState('128Mi');
	const [cpu, setCpu] = useState<number>(0.5);
	const [pids, setPids] = useState<number>(64);
	const [restart, setRestart] = useState('no');
	const [timeout, setTimeoutText] = useState('');
	const [params, setParams] = useState('');
	const [rm, setRm] = useState(false);
	const [driver, setDriver] = useState('');
	const [runtime, setRuntime] = useState('');
	const [hostsText, setHostsText] = useState('');
	const [cronText, setCronText] = useState('');
	const [expose, setExpose] = useState(false);
	const [health, setHealth] = useState<HealthConfig | null>(null);
	const [selected, setSelected] = useState<string[]>(['log']);
	const [sdks, setSdks] = useState<SDK[]>([]);
	const [busy, setBusy] = useState(false);
	const [output, setOutput] = useState<CliResult | null>(null);
	const drivers = usableDrivers(a.env);
	const runtimes = choosableRuntimes(a.env).map((r) => r.name);
	const chosenRuntime = runtimes.includes(runtime) ? runtime : ''; // another environment may not have it

	useEffect(() => {
		if (!drivers.some((d) => d.name === driver)) setDriver(drivers[0]?.name ?? '');
	}, [drivers.map((d) => d.name).join(','), driver]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => {
		if (!open) return;
		setOutput(null);
		api.sdks().then(setSdks).catch(() => setSdks([]));
	}, [open]);

	let paramsError: string | null = null;
	if (params.trim()) {
		try {
			JSON.parse(params);
		} catch (e) {
			paramsError = (e as Error).message;
		}
	}
	const hostParts = hostsText.split(/[\s,]+/).filter(Boolean);
	const hosts = [...new Set(hostParts.map(normalizeHost).filter((h): h is string => !!h))];
	const wrong = hostParts.find((h) => !normalizeHost(h));
	const cron = selected.includes('cron') ? cronText.split('\n').map((l) => l.trim()).filter(Boolean) : [];
	const cronError = selected.includes('cron') && cron.length === 0 ? t('run.cronNeedsSchedule') : null;
	const hostsError = wrong ? t('run.hostsInvalid', { host: wrong }) : selected.includes('http') && hosts.length === 0 ? t('run.httpNeedsHost') : null;


	async function submit(e: React.FormEvent) {
		e.preventDefault();
		if (hostsError || cronError || healthError(health)) return;
		setBusy(true);
		setOutput(null);
		const r = await actCli(t('run.started'), () =>
			api.run({ entry: entry.trim(), name: name.trim(), memory, cpu, pids, restart, timeout: timeout.trim(), params, rm, driver, runtime: chosenRuntime || undefined, sdks: selected, hosts, cron, expose: expose || undefined, health: health ? cleanHealth(health) : undefined })
		);
		setBusy(false);
		if (!r) return;
		setOutput(r);
		if (r.exitCode === 0) {
			onStarted?.();
			app.refresh();
		}
	}

	return (
		<Modal
			opened={open}
			onClose={onClose}
			size="lg"
			centered
			title={
				<Group gap="xs">
					<Icon name="rocket" size={18} />
					<Text fw={600}>{t('run.title')}</Text>
					<Text size="xs" c="dimmed">
						{a.env?.name}
					</Text>
				</Group>
			}
		>
			<form onSubmit={submit}>
				<Stack>
					<TextInput label={t('run.entry')} required classNames={{ input: 'bh-mono' }} value={entry} onChange={(e) => setEntry(e.currentTarget.value)} placeholder={a.info?.os === 'windows' ? 'C:\\scripts\\hello.ts' : '/srv/scripts/hello.ts'} />
					<SimpleGrid cols={{ base: 1, sm: 3 }}>
						<TextInput label={t('run.name')} classNames={{ input: 'bh-mono' }} pattern="[a-z0-9\-]{1,48}" value={name} onChange={(e) => setName(e.currentTarget.value)} placeholder="hello" />
						<Select label={t('run.restart')} allowDeselect={false} data={['no', 'on-failure:5', 'always']} value={restart} onChange={(v) => setRestart(v ?? 'no')} />
						<Select label={t('run.driver')} required allowDeselect={false} data={drivers.map((d) => d.name)} value={driver || null} onChange={(v) => setDriver(v ?? '')} />
						{runtimes.length > 0 && (
						<Select
								label={t('run.runtime')}
								clearable
								placeholder={t('run.runtimeDefault', { name: defaultRuntime(a.env) })}
								data={runtimes}
								value={chosenRuntime || null}
								onChange={(v) => setRuntime(v ?? '')}
							/>
						)}
					</SimpleGrid>
					<SimpleGrid cols={3}>
						<Select label={t('run.memory')} allowDeselect={false} data={['64Mi', '128Mi', '256Mi', '512Mi', '1Gi', '2Gi']} value={memory} onChange={(v) => setMemory(v ?? '128Mi')} />
						<NumberInput label={t('run.cpu')} min={0.1} max={64} step={0.1} decimalScale={2} value={cpu} onChange={(v) => setCpu(Number(v))} />
						<NumberInput label={t('run.pids')} min={8} max={4096} allowDecimal={false} value={pids} onChange={(v) => setPids(Number(v))} />
					</SimpleGrid>
					<div>
						<Text size="sm" fw={500} mb={6}>
							{t('run.sdks')}
						</Text>
						<Chip.Group multiple value={selected} onChange={setSelected}>
							<Group gap={6}>
								{sdks.map((s) => (
									<Chip key={s.name} value={s.name} size="xs" ff="monospace">
										{s.name}
									</Chip>
								))}
							</Group>
						</Chip.Group>
					</div>
					<TextInput label={t('sites.title')} classNames={{ input: 'bh-mono' }} spellCheck={false} value={hostsText} onChange={(e) => setHostsText(e.currentTarget.value)} placeholder="api.example.com, *.example.org" error={hostsError} />
					{selected.includes('cron') && (
						<Textarea label={t('run.cron')} classNames={{ input: 'bh-mono' }} autosize minRows={2} maxRows={6} spellCheck={false} value={cronText} onChange={(e) => setCronText(e.currentTarget.value)} placeholder={'nightly=0 3 * * *\n@every 5m'} error={cronError} />
					)}
					{/* Ports belong to the box (like docker -p); a port activates its SDK, so no SDK has to be picked first. */}
					<Checkbox label={t('expose.label')} description={t('expose.hint') + ' /' + (name.trim() || '<box>') + '/'} checked={expose} onChange={(e) => setExpose(e.currentTarget.checked)} />
					<SimpleGrid cols={{ base: 1, sm: 2 }}>
						<TextInput label={t('run.timeout')} classNames={{ input: 'bh-mono' }} value={timeout} onChange={(e) => setTimeoutText(e.currentTarget.value)} placeholder="30s" />
						<Checkbox label={t('run.rm')} checked={rm} onChange={(e) => setRm(e.currentTarget.checked)} mt={{ sm: 30 }} />
					</SimpleGrid>
					<Textarea label={t('run.params')} classNames={{ input: 'bh-mono' }} autosize minRows={2} spellCheck={false} value={params} onChange={(e) => setParams(e.currentTarget.value)} placeholder='{"n": 1}' error={paramsError} />
					<HealthFields value={health} onChange={setHealth} />
					{output && <Output text={output.output || t('projects.noOutput')} color={output.exitCode === 0 ? undefined : 'red'} mah={190} />}
					<Group justify="flex-end">
						<Button variant="default" onClick={onClose}>
							{t('common.cancel')}
						</Button>
						<Button type="submit" leftSection={<Icon name="play" size={14} />} loading={busy} disabled={!driver || !!paramsError || !!hostsError || !!cronError || !!healthError(health) || !a.info?.cliFound}>
							{t('run.submit')}
						</Button>
					</Group>
				</Stack>
			</form>
		</Modal>
	);
}
