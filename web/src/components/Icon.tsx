// One place that maps the app's icon names to Tabler icons.
import {
	IconActivity, IconAlertTriangle, IconArrowRight, IconBell, IconBox, IconBraces, IconCheck, IconChevronDown, IconChevronLeft, IconChevronRight,
	IconClock, IconCode, IconCpu, IconDatabase, IconDeviceDesktop, IconDownload, IconExternalLink, IconFile, IconFolder,
	IconHistory, IconInfoCircle, IconKey, IconLayoutGrid, IconLayoutList, IconLayoutSidebarLeftCollapse, IconLayoutSidebarLeftExpand,
	IconLogout, IconMenu2, IconMoon, IconPencil, IconPlayerPause, IconPlayerPlay, IconPlayerStop, IconPlug, IconPlus, IconRefresh,
	IconRocket, IconRotateClockwise, IconSearch, IconSelector, IconSend, IconSettings, IconShieldCheck, IconStack2, IconSun,
	IconTag, IconTerminal2, IconTextWrap, IconTrash, IconUpload, IconUser, IconUsers, IconWifi, IconX, IconDeviceFloppy, IconCapsule,
	IconHeartbeat, IconArrowDownLeft, IconArrowUpRight, IconNetwork, IconCopy,
	type Icon as TablerIcon
} from '@tabler/icons-react';

const map: Record<string, TablerIcon> = {
	activity: IconActivity, alert: IconAlertTriangle, arrow: IconArrowRight, bell: IconBell, box: IconBox, braces: IconBraces,
	check: IconCheck, back: IconChevronLeft, next: IconChevronRight, 'chev-down': IconChevronDown, clock: IconClock, code: IconCode, cpu: IconCpu,
	database: IconDatabase, monitor: IconDeviceDesktop, down: IconDownload, external: IconExternalLink, file: IconFile,
	folder: IconFolder, history: IconHistory, info: IconInfoCircle, key: IconKey, grid: IconLayoutGrid, list: IconLayoutList,
	'panel-close': IconLayoutSidebarLeftCollapse, 'panel-open': IconLayoutSidebarLeftExpand, logout: IconLogout, menu: IconMenu2,
	moon: IconMoon, pencil: IconPencil, pause: IconPlayerPause, play: IconPlayerPlay, stop: IconPlayerStop, plug: IconPlug,
	plus: IconPlus, refresh: IconRefresh, rocket: IconRocket, restart: IconRotateClockwise, search: IconSearch,
	chevrons: IconSelector, send: IconSend, settings: IconSettings, shield: IconShieldCheck, layers: IconStack2, sun: IconSun,
	tag: IconTag, logs: IconTerminal2, wrap: IconTextWrap, trash: IconTrash, up: IconUpload, user: IconUser, users: IconUsers,
	wifi: IconWifi, x: IconX, save: IconDeviceFloppy, capsule: IconCapsule,
	heartbeat: IconHeartbeat, inbound: IconArrowDownLeft, outbound: IconArrowUpRight, network: IconNetwork, copy: IconCopy
};

export function Icon({ name, size = 16, color, stroke = 1.75 }: { name: string; size?: number; color?: string; stroke?: number }) {
	const C = map[name] ?? IconBox;
	return <C size={size} stroke={stroke} color={color} style={{ flexShrink: 0 }} />;
}
