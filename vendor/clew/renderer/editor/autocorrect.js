// Clew — an Obsidian-style note app built on the jmarkdown engine.
// Copyright © 2026 J. McKenzie Alexander <jmckalex@gmail.com> · https://jmckalex.org
//
// This file is part of Clew, free software released under the GNU General
// Public License, version 3 or later. Clew is distributed in the hope that it
// will be useful, but WITHOUT ANY WARRANTY. See LICENSE at the repository
// root, or <https://www.gnu.org/licenses/>.
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Autocorrect while typing (the owner's ask, 2026-11-29; setting
// `autocorrect`, off by default, Settings → Editor → "Correct spelling
// automatically"). Chromium has none on the desktop — the HTML `autocorrect`
// attribute only reaches a phone's or a tablet's keyboard — so Clew does it:
// when a typed space or line break finishes a word in prose — looked back at
// past its punctuation, never at the `.` itself (autocorrect-rules.js); prose
// by spell-ranges.js's rule, as for the underlines — the host's checker is
// asked about the word (`window.clew.spelling`, the preload's — the checker
// that marks words) and its first suggestion put in where the rules allow
// (autocorrect-rules.js: a near miss, never a name or a word put back).
//   - The correction is its own undo step: ⌘Z undoes it alone, the
//     character typed after it kept.
//   - Backspace straight after it — nothing typed, the cursor not moved —
//     puts back what was typed, and the word is not corrected again this
//     session; nor is a word whose correction ⌘Z undid.
//   - A host with no checker to ask (Clew-iOS) gets `autocorrect="on"`
//     instead, and its keyboard corrects as it does everywhere else — on or
//     off the moment the setting changes (SettingWatch), not at the editor's
//     next update.
import { EditorView, ViewPlugin, keymap } from '@codemirror/view';
import { Transaction, Prec, StateEffect } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import { isolateHistory } from '@codemirror/commands';
import { scanFor } from './jmd/scan-cache.js';
import { noSpellRanges, NO_SPELL_NODES } from './spell-ranges.js';
import { wordBefore, wordEndBefore, startsSentence, chooseCorrection, TRIGGER } from './autocorrect-rules.js';

/** The user event a correction carries, and its undoing by Backspace. */
export const CORRECTION_EVENT = 'input.autocorrect';
const REVERT_EVENT = 'input.autocorrect.revert';
/** The words put back this session (lower case), in every editor of the window. */
const reverted = new Set();
/** How many recent corrections are watched for an undo. */
const WATCHED = 20;

/** Whether [from, to) is prose: no code, maths, link target, … over it. */
export function isProse(state, from, to) {
	const line = state.doc.lineAt(from);
	const nodes = [];
	syntaxTree(state).iterate({
		from, to,
		enter: (n) => {
			if (!NO_SPELL_NODES.has(n.name)) return undefined;
			nodes.push({ name: n.name, from: n.from, to: n.to });
			return false;
		},
	});
	const ranges = noSpellRanges(scanFor(state.doc), nodes, (a, b) => state.doc.sliceString(a, b), { from: line.from, to: line.to });
	return !ranges.some(([a, b]) => a < to && b > from);
}

/** Whether a transaction is the user typing (Enter included), not pasting,
 *  completing, composing or anything a command did. */
function typed(tr) {
	const event = tr.annotation(Transaction.userEvent);
	if (event === 'input') return true;
	return tr.isUserEvent('input.type') && !tr.isUserEvent('input.type.compose');
}

/**
 * The correction a transaction calls for, or null.
 *
 * @param {Transaction} tr
 * @param {{ misspelled: (w: string) => boolean, suggestions: (w: string) => string[] }} spelling
 * @param {Set<string>} [put] - the words put back (lower case)
 * @returns {{ from: number, to: number, insert: string, original: string }|null}
 */
export function correctionAfter(tr, spelling, put = reverted) {
	if (!tr.docChanged || !typed(tr)) return null;
	const { state } = tr;
	const sel = state.selection;
	if (sel.ranges.length !== 1 || !sel.main.empty) return null;
	// Where the word's punctuation ends: before the text just typed when that
	// begins with a space or line break (Enter's newline and the list marker
	// after it), else before the space just behind the cursor (auto-fill
	// rewrites the line around the space it was typed with).
	let end = null;
	let count = 0;
	tr.changes.iterChanges((_fA, _tA, fromB, _tB, inserted) => {
		count++;
		const text = inserted.toString();
		if (text && TRIGGER.test(text[0])) end = fromB;
	});
	if (count !== 1) return null;
	const head = sel.main.head;
	if (end == null && head > 0 && TRIGGER.test(state.sliceDoc(head - 1, head))) end = head - 1;
	if (end == null || end <= 0) return null;
	const line = state.doc.lineAt(end);
	const found = wordBefore(line.text, wordEndBefore(line.text, end - line.from));
	if (!found) return null;
	const from = line.from + found.start;
	const to = line.from + found.end;
	if (!isProse(state, from, to)) return null;
	const previous = line.number > 1 ? state.doc.line(line.number - 1).text : '';
	const insert = chooseCorrection(found.word, {
		misspelled: spelling.misspelled,
		suggestions: spelling.suggestions,
		sentenceStart: startsSentence(line.text, found.start, previous),
		reverted: put,
	});
	return insert ? { from, to, insert, original: found.word } : null;
}

/** The transaction spec that makes a correction (or puts a word back). */
export function correctionSpec(fix, event = CORRECTION_EVENT) {
	return {
		changes: { from: fix.from, to: fix.to, insert: fix.insert },
		annotations: [Transaction.userEvent.of(event), isolateHistory.of('full')],
	};
}

/** The setting changed: the content attributes are read again (a no-op
 *  otherwise — CodeMirror reads a function source on every update). */
export const AUTOCORRECT_REFRESH = StateEffect.define();

/**
 * A host with no checker to ask is told through the `autocorrect` attribute,
 * which CodeMirror reads at an update: until 2026-12-02 a flip of the setting
 * reached the iPad's keyboard only at the next keystroke. This hears the
 * setting (`subscribe`, as spellcheck.js does) and, where the attribute
 * depends on it — no checker, `!spelling()` — dispatches AUTOCORRECT_REFRESH
 * the moment `enabled` flips. A host with a checker (the Mac) never gets the
 * attribute, so nothing is dispatched there. Clew-iOS's shape (iPad item (c)).
 */
export class SettingWatch {
	constructor(view, { enabled, spelling, subscribe }) {
		this.view = view;
		this.enabled = enabled;
		this.was = enabled(view.state);
		this.off = subscribe?.(() => {
			const now = enabled(this.view.state);
			if (now === this.was) return;
			this.was = now;
			if (!spelling()) this.view.dispatch({ effects: AUTOCORRECT_REFRESH.of(null) });
		});
	}

	update(u) { this.was = this.enabled(u.state); }

	destroy() { this.off?.(); }
}

/**
 * @param {{ enabled: (state: import('@codemirror/state').EditorState) => boolean,
 *   spelling?: () => ({ misspelled: Function, suggestions: Function }|null|undefined),
 *   subscribe?: (fn: () => void) => (() => void) }} options -
 *   whether to correct (read on every update), the host's checker, and how
 *   to hear the setting change
 * @returns {import('@codemirror/state').Extension}
 */
export function autocorrect({ enabled, spelling = () => globalThis.window?.clew?.spelling, subscribe }) {
	const plugin = ViewPlugin.fromClass(class {
		constructor(view) {
			this.view = view;
			/** The last correction, while nothing has changed since: Backspace's. */
			this.last = null;
			/** Recent corrections, their ranges mapped along, for ⌘Z to be heard. */
			this.recent = [];
		}

		update(u) {
			const ours = u.transactions.some((tr) => tr.isUserEvent(CORRECTION_EVENT));
			// Backspace's put-back is for straight after a correction: anything
			// else typed, or the cursor moved, ends it.
			if (!ours && (u.docChanged || u.selectionSet)) this.last = null;
			if (!u.docChanged) return;
			this.watchUndo(u);
			if (u.view.composing || !enabled(u.state)) return;
			const sp = spelling();
			if (!sp?.misspelled || !sp.suggestions) return;
			const tr = u.transactions[u.transactions.length - 1];
			const fix = correctionAfter(tr, sp);
			if (!fix) return;
			const doc = u.state.doc;
			// Not from inside an update: once it is over, and only if nothing
			// came between.
			queueMicrotask(() => {
				const { view } = this;
				if (view.state.doc !== doc) return;
				view.dispatch(correctionSpec(fix));
				const to = fix.from + fix.insert.length;
				this.last = { doc: view.state.doc, head: view.state.selection.main.head, from: fix.from, to, original: fix.original };
				this.recent = [...this.recent.slice(1 - WATCHED), { from: fix.from, to, original: fix.original }];
			});
		}

		/** A correction ⌘Z undid: its word is put back, and stays so. */
		watchUndo(u) {
			if (!this.recent.length) return;
			const undo = u.transactions.some((tr) => tr.isUserEvent('undo'));
			const kept = [];
			for (const c of this.recent) {
				const from = u.changes.mapPos(c.from, -1);
				const to = u.changes.mapPos(c.to, 1);
				if (undo && u.state.sliceDoc(from, from + c.original.length) === c.original
					&& to === from + c.original.length) {
					reverted.add(c.original.toLowerCase());
					continue;
				}
				if (to > from) kept.push({ from, to, original: c.original });
			}
			this.recent = kept;
		}

		/** Backspace straight after a correction: the word as typed. */
		revert() {
			const { view, last } = this;
			const sel = view.state.selection;
			if (!last || view.state.doc !== last.doc || sel.ranges.length !== 1
				|| !sel.main.empty || sel.main.head !== last.head) return false;
			this.last = null;
			reverted.add(last.original.toLowerCase());
			this.recent = this.recent.filter((c) => c.from !== last.from);
			view.dispatch(correctionSpec({ from: last.from, to: last.to, insert: last.original }, REVERT_EVENT));
			return true;
		}
	});
	return [
		plugin,
		ViewPlugin.define((view) => new SettingWatch(view, { enabled, spelling, subscribe })),
		Prec.highest(keymap.of([{ key: 'Backspace', run: (view) => view.plugin(plugin)?.revert() ?? false }])),
		// A host whose keyboard corrects (the iPad's) is asked to.
		EditorView.contentAttributes.of((view) => (enabled(view.state) && !spelling() ? { autocorrect: 'on' } : null)),
	];
}

/** For tests: forget the words put back. */
export function forgetReverted() { reverted.clear(); }
