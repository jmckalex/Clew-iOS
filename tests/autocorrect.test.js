// Clew — an Obsidian-style note app built on the jmarkdown engine.
// Copyright © 2026 J. McKenzie Alexander <jmckalex@gmail.com> · https://jmckalex.org
//
// This file is part of Clew, free software released under the GNU General
// Public License, version 3 or later. Clew is distributed in the hope that it
// will be useful, but WITHOUT ANY WARRANTY. See LICENSE at the repository
// root, or <https://www.gnu.org/licenses/>.
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Autocorrect (src/renderer/editor/autocorrect-rules.js, autocorrect.js; the
// owner's ask 2026-11-29): which word a keystroke finished, whether the
// checker's first suggestion is safe to put in, and the transaction that
// does it — over real CodeMirror states with the note's grammar. The checker
// is a stand-in holding macOS's answers for these words (measured through
// `window.clew.spelling`, 2026-11-29: "jmarkdown" → "markdown" among them).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { EditorState, EditorSelection } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { history, undo } from '@codemirror/commands';
import { noteMarkdown } from '../vendor/clew/renderer/editor/jmd/markdown-config.js';
import {
	wordBefore, openConstruct, startsSentence, oneEditApart, nearMiss, matchCase, chooseCorrection,
} from '../vendor/clew/renderer/editor/autocorrect-rules.js';
import { correctionAfter, correctionSpec, isProse, forgetReverted, autocorrect, SettingWatch, AUTOCORRECT_REFRESH } from '../vendor/clew/renderer/editor/autocorrect.js';
import { EditorView } from '@codemirror/view';
import { readFileSync } from 'node:fs';

/** macOS's answers (measured), first suggestion first. */
const GUESSES = {
	recieve: ['receive', 'relieve'], Recieve: ['Receive', 'Relieve'], wrod: ['word', 'wood', 'prod'],
	adn: ['and', 'add', 'Dan'], hte: ['the', 'ate', 'hate'], definately: ['definitely', 'defiantly'],
	occured: ['occurred'], becuase: ['because'], jmarkdown: ['markdown'], qzxw: [],
	recieves: ['receives'], fo: ['of'], abc1: ['abc'], wierd: ['weird'],
	exmaple: ['example'], editro: ['editor'],
	// Words of a URL or a path that a one-edit "fix" would wreck (none is
	// macOS's answer — each is here to be corrected if it is ever looked at).
	https: ['http'], src: ['sec'], com: ['come'], renderer: ['renderers'], docs: ['dock'],
};
const spelling = {
	misspelled: (w) => Object.hasOwn(GUESSES, w),
	suggestions: (w) => GUESSES[w] ?? [],
};
const fix = (word, opts = {}) => chooseCorrection(word, { ...spelling, ...opts });

beforeEach(() => forgetReverted());

test('one edit apart: a letter changed, added, taken away, or two neighbours swapped', () => {
	assert.equal(oneEditApart('definately', 'definitely'), true);
	assert.equal(oneEditApart('occured', 'occurred'), true);
	assert.equal(oneEditApart('occurred', 'occured'), true);
	assert.equal(oneEditApart('recieve', 'receive'), true);
	assert.equal(oneEditApart('wrod', 'word'), true);
	assert.equal(oneEditApart('word', 'word'), false);
	assert.equal(oneEditApart('wierdly', 'weird'), false);
	assert.equal(oneEditApart('abcd', 'badc'), false, 'two swaps are two edits');
	assert.equal(oneEditApart('abcd', 'axcy'), false);
});

test('a near miss keeps the first letter, unless the first two are the swapped pair', () => {
	assert.equal(nearMiss('jmarkdown', 'markdown'), false, "macOS's first guess for jmarkdown");
	assert.equal(nearMiss('hte', 'the'), true);
	assert.equal(nearMiss('recieve', 'receive'), true);
	assert.equal(nearMiss('xord', 'word'), false);
	assert.equal(nearMiss('Recieve', 'receive'), true, 'case ignored');
});

test('the word a terminator finishes, and what makes it no word to correct', () => {
	assert.deepEqual(wordBefore('I recieve', 9), { start: 2, end: 9, word: 'recieve' });
	assert.deepEqual(wordBefore("'recieve'", 9), { start: 1, end: 8, word: 'recieve' }, 'quotation marks are not the word');
	assert.deepEqual(wordBefore("dont", 4), { start: 0, end: 4, word: 'dont' });
	assert.deepEqual(wordBefore('well-knwon', 10), { start: 5, end: 10, word: 'knwon' }, "a compound's part");
	for (const text of ['\\recieve', '@recieve', '#recieve', 'x^recieve', 'x_recieve', '$recieve', '&recieve',
		'file.recieve', 'a:recieve', '{recieve', '<recieve', '|recieve', '12recieve']) {
		assert.equal(wordBefore(text, text.length), null, text);
	}
	assert.equal(wordBefore('see ', 4), null, 'no word before the cursor');
	// A `/` after anything but a space or an opening mark is a path's or a URL's.
	assert.equal(wordBefore('src/editro', 10), null);
	assert.equal(wordBefore('https://exmaple', 15), null);
	assert.equal(wordBefore('~/recieve', 9), null);
	assert.equal(wordBefore('see /recieve', 12)?.word, 'recieve', 'an italic opened after a space');
	assert.equal(wordBefore('/recieve', 8)?.word, 'recieve', 'at the line start');
	assert.equal(wordBefore('> (/recieve', 11)?.word, 'recieve', 'after an opening mark');
});

test('a construct still being typed: an unclosed code span, maths, brace, wikilink or tag', () => {
	assert.equal(openConstruct('a `code '), true);
	assert.equal(openConstruct('a `code` and '), false);
	assert.equal(openConstruct('cost \\$5 and '), false, 'an escaped dollar opens nothing');
	assert.equal(openConstruct('maths $x + '), true);
	assert.equal(openConstruct('\\cite{Smith, '), true);
	assert.equal(openConstruct('see [[Note '), true);
	assert.equal(openConstruct('see [[Note]] and '), false);
	assert.equal(openConstruct('a <span title="x '), true);
	assert.equal(openConstruct('a <b>bold</b> '), false);
	assert.equal(wordBefore('`code recieve', 13), null);
});

test('where a sentence starts — a capital elsewhere is most likely a name', () => {
	assert.equal(startsSentence('Recieve it.', 0, ''), true, 'a paragraph’s first word');
	assert.equal(startsSentence('It ends. Recieve', 9), true);
	assert.equal(startsSentence('It ends? “Recieve', 10), true);
	assert.equal(startsSentence('Ask Recieve', 4), false);
	assert.equal(startsSentence('Recieve', 0, 'a sentence that wraps'), false, 'a hard-wrapped line goes on');
	assert.equal(startsSentence('Recieve', 0, 'a sentence that ended.'), true);
	assert.equal(startsSentence('Recieve', 0, '# A heading'), true);
	assert.equal(startsSentence('# Recieve', 2, 'text'), true);
	assert.equal(startsSentence('- [ ] Recieve', 6, 'text'), true);
	assert.equal(startsSentence('1. Recieve', 3, 'text'), true);
	assert.equal(startsSentence('> Recieve', 2, '> a quote that wraps'), false);
	assert.equal(startsSentence('> Recieve', 2, '> a quote that ends.'), true);
});

test('what a finished word becomes', () => {
	assert.equal(fix('recieve'), 'receive');
	assert.equal(fix('hte'), 'the');
	assert.equal(fix('adn'), 'and');
	assert.equal(fix('word'), null, 'not misspelt');
	assert.equal(fix('jmarkdown'), null, 'its first guess drops the first letter');
	assert.equal(fix('qzxw'), null, 'no suggestion');
	assert.equal(fix('fo'), null, 'too short');
	assert.equal(fix('Recieve'), null, 'a capital mid-sentence');
	assert.equal(fix('Recieve', { sentenceStart: true }), 'Receive');
	assert.equal(fix('RECIEVE', { sentenceStart: true }), null, 'ALL CAPS');
	assert.equal(fix('reCieve'), null, 'mixedCase');
	assert.equal(fix('abc1'), null);
	assert.equal(fix('recieve', { reverted: new Set(['recieve']) }), null, 'a word put back');
	assert.equal(fix('wierd', { suggestions: () => ['weird2', 'weird'] }), null, 'the first suggestion only');
	assert.equal(matchCase('Hte', 'the'), 'The');
	assert.equal(matchCase('jhon', 'John'), 'John', "a suggestion's own capitals kept");
});

// ---- the editor's half ---------------------------------------------------------

function stateOf(doc, extensions = []) {
	const state = EditorState.create({ doc, selection: EditorSelection.cursor(doc.length), extensions: [noteMarkdown({}), ...extensions] });
	ensureSyntaxTree(state, doc.length, 5000);
	return state;
}

/** Type `text` at `at` (the end by default) as a keystroke would. */
function type(state, text, { at = state.doc.length, userEvent = 'input.type' } = {}) {
	const tr = state.update({ changes: { from: at, insert: text }, selection: EditorSelection.cursor(at + text.length), userEvent });
	ensureSyntaxTree(tr.state, tr.state.doc.length, 5000);
	return tr;
}

test('a space or Enter after a misspelt word in prose corrects it, past its punctuation', () => {
	for (const [doc, key] of [['I recieve', ' '], ['I recieve,', ' '], ['I recieve.', ' '], ['(recieve)', ' '], ['I /recieve/', ' '], ['I "recieve."', ' ']]) {
		const got = correctionAfter(type(stateOf(doc), key), spelling);
		assert.equal(got?.insert, 'receive', JSON.stringify(doc + key));
		assert.equal(got.original, 'recieve');
		assert.equal(doc.slice(got.from, got.to), 'recieve');
	}
	assert.equal(correctionAfter(type(stateOf('I recieve.'), '\n', { userEvent: 'input' }), spelling)?.insert, 'receive', 'Enter');
	assert.equal(correctionAfter(type(stateOf('I recieve'), 'd'), spelling), null, 'the word goes on');
	for (const key of ['.', ',', ':', ')', '/', '"', '?']) {
		assert.equal(correctionAfter(type(stateOf('I recieve'), key), spelling), null, `not at ${JSON.stringify(key)} itself`);
	}
});

/** Type `text` a key at a time, each correction made as the editor makes it
 *  (a newline is Enter's `input`). */
function typeAll(doc, text) {
	let state = stateOf(doc);
	for (const ch of text) {
		const tr = type(state, ch, { userEvent: ch === '\n' ? 'input' : 'input.type' });
		state = tr.state;
		const got = correctionAfter(tr, spelling);
		if (got) {
			state = state.update(correctionSpec(got)).state;
			ensureSyntaxTree(state, state.doc.length, 5000);
		}
	}
	return state.doc.toString();
}

test("URLs, paths, file names and domains are left as typed (Clew-boss's catch)", () => {
	for (const text of ['https://exmaple.com/recieve/page ', 'src/renderer/editro.js ', 'docs/recieve.md ',
		'editro.js ', 'exmaple.com ', 'www.exmaple.org ', 'e.g. ', 'see ./recieve and ~/recieve ']) {
		assert.equal(typeAll('See ', text), `See ${text}`, JSON.stringify(text));
	}
	assert.equal(typeAll('', ' see https://exmaple.com/recieve/page now '), ' see https://exmaple.com/recieve/page now ');
	assert.equal(typeAll('', ' src/renderer/editro.js and docs/recieve.md '), ' src/renderer/editro.js and docs/recieve.md ');
});

test('still corrected, typed a key at a time', () => {
	assert.equal(typeAll('', 'I recieve. '), 'I receive. ');
	assert.equal(typeAll('', 'I recieve, '), 'I receive, ');
	assert.equal(typeAll('', 'I recieve.\n'), 'I receive.\n');
	assert.equal(typeAll('', 'I /recieve/ '), 'I /receive/ ');
	assert.equal(typeAll('', '(recieve) '), '(receive) ');
	assert.equal(typeAll('', 'An exmaple of editro work. '), 'An example of editor work. ');
});

test('not when pasting, completing, composing, or with several cursors', () => {
	for (const userEvent of ['input.paste', 'input.complete', 'input.type.compose', 'move', null]) {
		assert.equal(correctionAfter(type(stateOf('I recieve'), ' ', { userEvent }), spelling), null, String(userEvent));
	}
	const state = stateOf('recieve\nrecieve');
	const tr = state.update({
		changes: [{ from: 7, insert: ' ' }, { from: 15, insert: ' ' }],
		selection: EditorSelection.create([EditorSelection.cursor(8), EditorSelection.cursor(17)]),
		userEvent: 'input.type',
	});
	assert.equal(correctionAfter(tr, spelling), null);
});

test('auto-fill: the line rewritten around the space typed with it', () => {
	const state = stateOf('a line long enough to wrap recieve');
	const insert = 'a line long enough to wrap\nrecieve ';
	const tr = state.update({ changes: { from: 0, to: state.doc.length, insert }, selection: EditorSelection.cursor(insert.length), userEvent: 'input.type' });
	ensureSyntaxTree(tr.state, tr.state.doc.length, 5000);
	assert.equal(correctionAfter(tr, spelling)?.insert, 'receive');
});

test('not inside a Meta Bind widget: its options are names, the prose around it is corrected', () => {
	// spell-ranges.js#NO_SPELL_NODES holds `MetaBind` (2026-12-02): a word in a
	// widget, after `(` where prose would be corrected, is left as typed.
	const doc = 'Pick INPUT[inlineSelect(option(recieve), option(other)):status] here.';
	const at = doc.indexOf('recieve') + 'recieve'.length;
	assert.equal(correctionAfter(type(stateOf(doc), ' ', { at }), spelling), null, 'an option in a widget');
	const prose = 'I recieve INPUT[toggle:done] here.';
	assert.equal(correctionAfter(type(stateOf(prose), ' ', { at: 9 }), spelling)?.insert, 'receive', 'the prose before a widget');
});

test('only in prose: no link target, front matter or code span', () => {
	assert.equal(correctionAfter(type(stateOf('[a](recieve)'), ' '), spelling), null, "a link's URL");
	assert.equal(correctionAfter(type(stateOf('[recieve](x)'), ' '), spelling), null, 'the last word is the URL’s');
	assert.equal(correctionAfter(type(stateOf('[recieve]'), ' '), spelling)?.insert, 'receive', "a link's text is prose");
	const header = '---\ntitle: recieve\n---\n\nText.';
	assert.equal(correctionAfter(type(stateOf(header), ' ', { at: header.indexOf('recieve') + 7 }), spelling), null, 'the front matter');
	const code = 'A `recieve tail` here.';
	const state = stateOf(code);
	const from = code.indexOf('recieve');
	assert.equal(isProse(state, from, from + 7), false, 'a code span');
	assert.equal(isProse(state, 0, 1), true);
	const fence = '```\nrecieve\n```';
	assert.equal(correctionAfter(type(stateOf(fence), ' ', { at: fence.indexOf('recieve') + 7 }), spelling), null, 'a fence');
});

test("a correction is its own undo step: ⌘Z gives back what was typed, the space kept", () => {
	let state = stateOf('I recieve', [history()]);
	const typed = type(state, ' ');
	state = typed.state;
	const got = correctionAfter(typed, spelling);
	state = state.update(correctionSpec(got)).state;
	assert.equal(state.doc.toString(), 'I receive ');
	assert.equal(state.selection.main.head, 10, 'the cursor after the space');
	let after = null;
	undo({ state, dispatch: (tr) => { after = tr.state; } });
	assert.equal(after.doc.toString(), 'I recieve ', 'one ⌘Z: the correction alone');
	undo({ state: after, dispatch: (tr) => { after = tr.state; } });
	assert.equal(after.doc.toString(), 'I recieve', 'a second: the typing');
});

test('typing straight after a correction is a step of its own: ⌘Z takes it, the correction stays', () => {
	let state = stateOf('I recieve', [history()]);
	const typed = type(state, ' ');
	state = typed.state.update(correctionSpec(correctionAfter(typed, spelling))).state;
	state = type(state, 'i').state;
	state = type(state, 't').state;
	let after = null;
	undo({ state, dispatch: (tr) => { after = tr.state; } });
	assert.equal(after.doc.toString(), 'I receive ', 'the letters typed after it, alone');
	undo({ state: after, dispatch: (tr) => { after = tr.state; } });
	assert.equal(after.doc.toString(), 'I recieve ');
});

test('an edit touching the corrected word (⌥⌫ straight after) is not joined to the correction', () => {
	const typed = type(stateOf('I recieve', [history()]), ' ');
	let state = typed.state.update(correctionSpec(correctionAfter(typed, spelling))).state;
	state = state.update({ changes: { from: 2, to: 10 }, selection: EditorSelection.cursor(2), userEvent: 'delete.group.backward' }).state;
	assert.equal(state.doc.toString(), 'I ');
	let after = null;
	undo({ state, dispatch: (tr) => { after = tr.state; } });
	assert.equal(after.doc.toString(), 'I receive ', 'the deletion undone alone');
});

// ---- the setting heard at once (iPad item (c), Clew-iOS's shape) -------------

/** A host's setting and its subscribers, as settingsStore.on gives them. */
function settingStub() {
	const listeners = new Set();
	return {
		on: false,
		listeners,
		subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
		flip(to) { this.on = to; for (const fn of listeners) fn(); },
	};
}
/** The content attributes CodeMirror reads from a state, as it reads them. */
const attributesOf = (state) => state.facet(EditorView.contentAttributes)
	.map((a) => (typeof a === 'function' ? a({ state }) : a)).filter(Boolean);

test('a host with no checker: the setting reaches the keyboard\'s attribute at once, with no editor update', () => {
	const setting = settingStub();
	const options = { enabled: () => setting.on, spelling: () => undefined, subscribe: setting.subscribe };
	const state = EditorState.create({ doc: 'Text.', extensions: [autocorrect(options)] });
	const sent = [];
	const watch = new SettingWatch({ state, dispatch: (spec) => sent.push(spec) }, options);
	assert.deepEqual(attributesOf(state), []);
	setting.flip(true);
	assert.equal(sent.length, 1, 'one refresh, the moment it flips');
	assert.ok(sent[0].effects.is(AUTOCORRECT_REFRESH));
	assert.equal(sent[0].changes, undefined, 'nothing in the note changes');
	assert.deepEqual(attributesOf(state), [{ autocorrect: 'on' }], 'what that refresh has CodeMirror read');
	setting.flip(true);
	assert.equal(sent.length, 1, 'a change that does not flip it sends nothing');
	setting.flip(false);
	assert.equal(sent.length, 2);
	assert.deepEqual(attributesOf(state), []);
	watch.destroy();
	assert.equal(setting.listeners.size, 0, 'unsubscribed with its view');
});

test('a host with a checker (the Mac): nothing is sent, and no attribute is set', () => {
	const setting = settingStub();
	const options = { enabled: () => setting.on, spelling: () => spelling, subscribe: setting.subscribe };
	const state = EditorState.create({ doc: 'Text.', extensions: [autocorrect(options)] });
	const sent = [];
	new SettingWatch({ state, dispatch: (spec) => sent.push(spec) }, options);
	setting.flip(true);
	setting.flip(false);
	setting.flip(true);
	assert.equal(sent.length, 0);
	assert.deepEqual(attributesOf(state), []);
});

test('the note editor\'s autocorrect hears its setting, as its spell checking does', () => {
	const src = readFileSync(new URL('../vendor/clew/renderer/editor/spellcheck.js', import.meta.url), 'utf8');
	const block = (name) => src.slice(src.indexOf(`export const ${name} = `)).split('\n});')[0];
	for (const name of ['noteSpellcheck', 'noteAutocorrect']) {
		assert.match(block(name), /subscribe: \(fn\) => settingsStore\.on\('settings-changed', fn\),/, name);
	}
});
