import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import '@mantine/spotlight/styles.css';
import './app.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, Navigate, RouterProvider, useParams, useSearchParams } from 'react-router';
import { MantineProvider, createTheme, localStorageColorSchemeManager } from '@mantine/core';
import { ModalsProvider } from '@mantine/modals';
import { Notifications } from '@mantine/notifications';
import { Shell } from './Shell';
import { Dashboard } from './pages/Dashboard';
import { Projects } from './pages/Projects';
import { Logs } from './pages/Logs';
import { Schedules } from './pages/Schedules';
import { Activity } from './pages/Activity';
import { Storage } from './pages/Storage';
import { Network } from './pages/Network';
import { Sdks } from './pages/Sdks';
import { SettingsPage } from './pages/Settings';

const theme = createTheme({
	primaryColor: 'brand',
	primaryShade: { light: 7, dark: 5 },
	autoContrast: true,
	luminanceThreshold: 0.3,
	colors: {
		brand: ['#e8fbf2', '#c8f4df', '#9eebc7', '#6fdfab', '#52d79b', '#3ecf8e', '#2fb67a', '#21985f', '#18784b', '#0f5a37'],
		dark: ['#ededf0', '#c4c4cc', '#8a8a96', '#5c5c66', '#2e2e36', '#1b1b20', '#141417', '#111114', '#0c0c0e', '#09090b']
	},
	defaultRadius: 'md',
	radius: { md: '8px', lg: '12px' },
	fontFamily: "'Geist Variable', Inter, system-ui, sans-serif",
	fontFamilyMonospace: "'Geist Mono Variable', ui-monospace, Consolas, monospace",
	headings: { fontFamily: "'Geist Variable', system-ui, sans-serif", fontWeight: '600' },
	fontSizes: { xs: '12px', sm: '13px', md: '14px', lg: '16px', xl: '20px' },
	cursorType: 'pointer',
	components: {
		Tooltip: { defaultProps: { withArrow: true } },
		Modal: { defaultProps: { radius: 'lg', overlayProps: { backgroundOpacity: 0.6, blur: 2 } } },
		Paper: { defaultProps: { radius: 'lg' } },
		Button: { defaultProps: { radius: 'md', variant: 'filled' } },
		Table: { defaultProps: { verticalSpacing: 'sm', horizontalSpacing: 'md' } }
	}
});

const colorSchemeManager = localStorageColorSchemeManager({ key: 'boxhand.theme' });

// Old links: boxes are listed under their projects; a box or project opens as a dialog there.
function BoxesRedirect() {
	const [q] = useSearchParams();
	return <Navigate to={`/projects${q.size ? `?${q}` : ''}`} replace />;
}
function BoxRedirect() {
	const { name = '' } = useParams();
	const [q] = useSearchParams();
	const next = new URLSearchParams({ box: name });
	const tab = q.get('tab');
	if (tab) next.set('tab', tab);
	return <Navigate to={`/projects?${next}`} replace />;
}
function ProjectRedirect() {
	const { id = '' } = useParams();
	return <Navigate to={`/projects?project=${encodeURIComponent(id)}`} replace />;
}

const router = createBrowserRouter([
	{
		element: <Shell />,
		children: [
			{ path: '/', element: <Dashboard /> },
			{ path: '/projects', element: <Projects /> },
			{ path: '/projects/:id', element: <ProjectRedirect /> },
			{ path: '/boxes', element: <BoxesRedirect /> },
			{ path: '/boxes/:name', element: <BoxRedirect /> },
			{ path: '/logs', element: <Logs /> },
			{ path: '/schedules', element: <Schedules /> },
			{ path: '/activity', element: <Activity /> },
			{ path: '/storage', element: <Storage /> },
			{ path: '/network', element: <Network /> },
			{ path: '/sdks', element: <Sdks /> },
			{ path: '/settings', element: <SettingsPage /> },
			{ path: '*', element: <Navigate to="/" replace /> }
		]
	}
]);

createRoot(document.getElementById('root')!).render(
	<StrictMode>
		<MantineProvider theme={theme} defaultColorScheme="dark" colorSchemeManager={colorSchemeManager}>
			<ModalsProvider>
				<Notifications position="bottom-right" zIndex={1000} />
				<RouterProvider router={router} />
			</ModalsProvider>
		</MantineProvider>
	</StrictMode>
);
