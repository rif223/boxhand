// A large dialog over a list (a box or a project), with its own header and tabs.
import type { ReactNode } from 'react';
import { Modal } from '@mantine/core';

export function BigDialog({ opened, onClose, title, children }: { opened: boolean; onClose: () => void; title: string; children: ReactNode }) {
	return (
		<Modal
			opened={opened}
			onClose={onClose}
			withCloseButton={false}
			size="min(1240px, 96vw)"
			centered
			padding={0}
			title={undefined}
			aria-label={title}
			styles={{
				content: { height: 'min(900px, 90vh)', display: 'flex', flexDirection: 'column' },
				body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', padding: 0 }
			}}
		>
			{children}
		</Modal>
	);
}
