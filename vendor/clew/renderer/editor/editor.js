// Clew — an Obsidian-style note app built on the jmarkdown engine.
// Copyright © 2026 J. McKenzie Alexander <jmckalex@gmail.com> · https://jmckalex.org
//
// This file is part of Clew, free software released under the GNU General
// Public License, version 3 or later. Clew is distributed in the hope that it
// will be useful, but WITHOUT ANY WARRANTY. See LICENSE at the repository
// root, or <https://www.gnu.org/licenses/>.
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Editor assembly: one function that builds a CodeMirror EditorView for a
// note. M1 uses stock lang-markdown; the jmarkdown dialect overlay and the
// wikilink/tag completion sources land in M3.
import { EditorState, Compartment } from '@codemirror/state';
import {
	EditorView, drawSelection, dropCursor, highlightActiveLine,
} from '@codemirror/view';
import { history } from '@codemirror/commands';
import { indentOnInput, bracketMatching } from '@codemirror/language';
import { autocompletion, closeBrackets } from '@codemirror/autocomplete';
import { search } from '@codemirror/search';
import { noteKeys } from './note-keys.js';
import { envNameEntry } from './env-insert.js';
import { clewEditorTheme, clewHighlighting } from './theme.js';
import { wikilinkCompletions } from './complete/wikilinks.js';
import { slashCompletions } from './complete/slash-commands.js';
import { crossrefCompletions } from './complete/crossrefs.js';
import { tagCompletions } from './complete/tags.js';
import { wikilinkClick } from './wikilink-click.js';
import { linkHover } from './link-hover.js';
import { previewPanePlugin } from './preview-pane-plugin.js';
import { figureErrorField } from './figure-error-mark.js';
import { codeHighlight } from './code-highlight.js';
import { attachments } from './attachments.js';
import { citationCompletions } from './complete/citations.js';
import { jmdOverlay } from './jmd/overlay.js';
import { noteMarkdown } from './jmd/markdown-config.js';
import { liveCompartment } from './live/index.js';
import { jmdFolding } from './jmd/folding.js';
import { autoFillHandler } from './fill.js';
import { noteSpellcheck, noteAutocorrect } from './spellcheck.js';
import { settingsStore } from '../state/settings-store.js';

/**
 * The markdown language lives in a Compartment so a vault's `normalSyntax`
 * flip reconfigures an open editor in place — undo history and all —
 * instead of rebuilding its state: `view.dispatch({ effects:
 * markdownCompartment.reconfigure(noteMarkdown({ normalSyntax })) })`.
 */
export const markdownCompartment = new Compartment();

/**
 * Build an EditorState for a note. `handlerRef` is a mutable `{fn}` box the
 * update listener reads through — so a cached state (per-path undo history,
 * see editor/pool.js) can be re-adopted by a different tab later and have its
 * events rebound by assigning `handlerRef.fn`, without rebuilding the state.
 *
 * @param {string} doc
 * @param {{fn?: Function}} handlerRef
 * @param {{ normalSyntax?: boolean }} [options] - the vault's dialect switch
 */
export function makeNoteState(doc, handlerRef, { normalSyntax = false } = {}) {
	const onUpdate = (update) => handlerRef.fn?.(update);
	return EditorState.create({
		doc,
		extensions: [
			history(),
			drawSelection(),
			dropCursor(),
			highlightActiveLine(),
			indentOnInput(),
			bracketMatching(),
			closeBrackets(),
			// The dialect's grammar corrections and fence languages
			// (jmd/markdown-config.js).
			markdownCompartment.of(noteMarkdown({ normalSyntax })),
			// Live edit (editor/live/): empty in source mode; the pool swaps
			// the bundle in (editorPool.setMode).
			liveCompartment.of([]),
			clewHighlighting,
			clewEditorTheme,
			jmdOverlay(),
			jmdFolding(),
			autocompletion({ override: [wikilinkCompletions, tagCompletions, citationCompletions, crossrefCompletions, slashCompletions] }),
			wikilinkClick(),
			// Hover a link to preview it (link-hover.js; both modes).
			linkHover(),
			// The rendering of the formula or diagram being edited, beside it
			// (preview-pane-plugin.js; both modes).
			previewPanePlugin,
			figureErrorField,
			// Fences highlighted as reading mode highlights them (highlight.js).
			codeHighlight,
			attachments(),
			// Reads the settings per keystroke: the toggle applies live and
			// cached EditorStates (pool undo cache) need no rebuild.
			autoFillHandler(() => ({
				enabled: settingsStore.get('autoFill') === true,
				column: settingsStore.get('fillColumn') ?? 72,
			})),
			// The platform's spell checker, kept off what is not prose
			// (spellcheck.js; the setting applies live), and autocorrect by
			// it (autocorrect.js; its own setting, off by default).
			noteSpellcheck(),
			noteAutocorrect(),
			search({ top: true }),
			// The keys, in order (note-keys.js — lang-markdown's keymap among
			// them, after Enter in a list item).
			noteKeys(),
			// ⌥⌘E's name field: its Enter, Tab and Esc ahead of every key
			// above while it is open (env-insert.js).
			envNameEntry(),
			EditorView.lineWrapping,
			EditorView.updateListener.of((update) => onUpdate?.(update)),
		],
	});
}
