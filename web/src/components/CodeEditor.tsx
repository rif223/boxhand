// CodeMirror 6 editor: line numbers, syntax highlighting, JSON lint, Ctrl+S, colors from CSS variables.
import { useEffect, useRef } from 'react';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from '@codemirror/view';
import { EditorState, Compartment } from '@codemirror/state';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, indentOnInput, syntaxHighlighting, HighlightStyle, foldGutter } from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { json, jsonParseLinter } from '@codemirror/lang-json';
import { javascript } from '@codemirror/lang-javascript';
import { linter, lintGutter } from '@codemirror/lint';
import { tags } from '@lezer/highlight';

const highlight = HighlightStyle.define([
	{ tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword], color: 'var(--cm-keyword)' },
	{ tag: [tags.string, tags.special(tags.string)], color: 'var(--cm-string)' },
	{ tag: [tags.number, tags.bool, tags.null], color: 'var(--cm-number)' },
	{ tag: [tags.propertyName], color: 'var(--cm-property)' },
	{ tag: [tags.comment, tags.lineComment, tags.blockComment], color: 'var(--mantine-color-dimmed)', fontStyle: 'italic' },
	{ tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--cm-function)' },
	{ tag: [tags.typeName, tags.className], color: 'var(--cm-type)' },
	{ tag: [tags.operator, tags.punctuation, tags.bracket], color: 'var(--mantine-color-dimmed)' }
]);

const theme = EditorView.theme({
	'&': { height: '100%', fontSize: '12.5px', backgroundColor: 'var(--bh-code-bg)', color: 'var(--mantine-color-text)' },
	'.cm-scroller': { fontFamily: 'var(--mantine-font-family-monospace)', lineHeight: '1.6' },
	'.cm-gutters': { backgroundColor: 'var(--bh-code-bg)', color: 'var(--mantine-color-dimmed)', border: 'none' },
	'.cm-activeLine': { backgroundColor: 'var(--mantine-color-default-hover)' },
	'.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--mantine-color-text)' },
	'.cm-cursor': { borderLeftColor: 'var(--mantine-primary-color-filled)' },
	'&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
		backgroundColor: 'color-mix(in srgb, var(--mantine-primary-color-filled) 25%, transparent) !important'
	},
	'.cm-matchingBracket': { backgroundColor: 'color-mix(in srgb, var(--mantine-primary-color-filled) 20%, transparent)', outline: 'none' },
	'&.cm-focused': { outline: 'none' },
	'.cm-tooltip': { backgroundColor: 'var(--mantine-color-body)', border: '1px solid var(--mantine-color-default-border)', color: 'var(--mantine-color-text)' },
	'.cm-panels': { backgroundColor: 'var(--mantine-color-body)', color: 'var(--mantine-color-text)' }
});

export type Lang = 'json' | 'ts' | 'text';

function langExt(l: Lang) {
	if (l === 'json') return [json(), linter(jsonParseLinter(), { delay: 300 }), lintGutter()];
	if (l === 'ts') return [javascript({ typescript: true })];
	return [];
}

export function CodeEditor({ value, onChange, language = 'text', readOnly = false, onSave }: { value: string; onChange: (v: string) => void; language?: Lang; readOnly?: boolean; onSave?: () => void }) {
	const host = useRef<HTMLDivElement>(null);
	const view = useRef<EditorView | null>(null);
	const lang = useRef(new Compartment());
	const ro = useRef(new Compartment());
	const cb = useRef({ onChange, onSave });
	cb.current = { onChange, onSave };

	useEffect(() => {
		const v = new EditorView({
			parent: host.current!,
			state: EditorState.create({
				doc: value,
				extensions: [
					lineNumbers(),
					foldGutter(),
					highlightActiveLineGutter(),
					highlightActiveLine(),
					drawSelection(),
					history(),
					indentOnInput(),
					bracketMatching(),
					closeBrackets(),
					highlightSelectionMatches(),
					syntaxHighlighting(highlight),
					EditorState.tabSize.of(2),
					keymap.of([
						{ key: 'Mod-s', preventDefault: true, run: () => (cb.current.onSave?.(), true) },
						...closeBracketsKeymap,
						...defaultKeymap,
						...historyKeymap,
						...searchKeymap,
						indentWithTab
					]),
					theme,
					lang.current.of(langExt(language)),
					ro.current.of(EditorState.readOnly.of(readOnly)),
					EditorView.updateListener.of((u) => {
						if (u.docChanged) cb.current.onChange(u.state.doc.toString());
					})
				]
			})
		});
		view.current = v;
		return () => v.destroy();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// Outside changes (another file loaded) replace the document.
	useEffect(() => {
		const v = view.current;
		if (v && value !== v.state.doc.toString()) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
	}, [value]);
	useEffect(() => {
		view.current?.dispatch({ effects: lang.current.reconfigure(langExt(language)) });
	}, [language]);
	useEffect(() => {
		view.current?.dispatch({ effects: ro.current.reconfigure(EditorState.readOnly.of(readOnly)) });
	}, [readOnly]);

	return <div ref={host} style={{ height: '100%', minHeight: 0, overflow: 'hidden' }} />;
}
