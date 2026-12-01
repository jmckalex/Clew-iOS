// Clew — an Obsidian-style note app built on the jmarkdown engine.
// Copyright © 2026 J. McKenzie Alexander <jmckalex@gmail.com> · https://jmckalex.org
//
// This file is part of Clew, free software released under the GNU General
// Public License, version 3 or later. Clew is distributed in the hope that it
// will be useful, but WITHOUT ANY WARRANTY. See LICENSE at the repository
// root, or <https://www.gnu.org/licenses/>.
//
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Clew-iOS: upstream's test at Clew-app 6341c9e; each note is built by the
// iPad's preview engine (engineHtml below) in place of desktop's watch-worker.

// A quote ends at its first line without `>` in the editor's markdown tree
// (src/renderer/editor/jmd/joined-quotes.js), as the engine ends it with
// `Joined quotes` on: every line of one note is held to the real engine's HTML
// — how many quotes (a <blockquote> or a callout) its text sits in there, and
// how many Blockquote nodes it sits in here — and the text after a quote is
// never coloured as the quote (the owner's report, 2026-11-30: source mode and
// live edit drew it in the quote's colour, reading view as the paragraph).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { createRequire } from 'node:module';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { highlightTree, tagHighlighter, tags } from '@lezer/highlight';
import { noteMarkdown } from '../vendor/clew/renderer/editor/jmd/markdown-config.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-joined-quotes-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
// The engine's own cheerio (vendor/jmarkdown's lockfile install, scripts/engine-deps.js).
const cheerio = createRequire(new URL('../vendor/jmarkdown/package.json', import.meta.url))('cheerio');
const harness = new URL('../tools/render-note.mjs', import.meta.url).pathname;

/** `note` built to HTML by the iPad's preview engine, as reading view builds it
 *  (src/shim/engine-config.js: a fenced header, Joined quotes on). Clew-iOS:
 *  in place of desktop's Node watch-worker, which the iPad does not have. */
function engineHtml(note) {
	fs.mkdirSync(root, { recursive: true });
	fs.writeFileSync(path.join(root, 'Note.md'), note);
	return new Promise((resolve, reject) => {
		const worker = fork(harness, [root, 'Note.md'], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
		let out = '';
		let err = '';
		worker.stdout.on('data', (d) => { out += d; });
		worker.stderr.on('data', (d) => { err += d; });
		worker.on('error', reject);
		worker.on('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(err || `render-note exited ${code}`))));
	});
}

// Every line's words are its own, so each is found once in the engine's text.
const NOTE = `Before a quote:
> one quoted line,
> and another.
After it, the paragraph goes on.

> A quote alone.

> A quote joined only below,
and the text after it.

> [!note] A callout
> its body
and the paragraph after the callout.

> > An inner quote,
> > still inner.
> back in the outer quote,
and out of both.

- an item
  > a quote in the item
  and the item goes on.

> - a list in a quote
> lazy text in the item

Last.
`;

/** A line's words: past its `>`s, a list marker and a callout's type. */
const words = (line) => line.replace(/^[\s>]*(?:[-*]\s+)?(?:\[![\w-]+\]\s*)?/, '');

/** How many quotes the text holding `text` sits in, in the engine's HTML. */
function readingDepths(html, lines) {
	const $ = cheerio.load(html);
	const texts = [];
	$('body *').contents().each((_, n) => {
		if (n.type === 'text' && n.data.trim()) texts.push(n);
	});
	const depth = (n) => $(n).parents('blockquote, .callout').length;
	return lines.map((line) => {
		const w = words(line);
		const hits = texts.filter((n) => n.data.replace(/\s+/g, ' ').includes(w));
		assert.equal(hits.length, 1, `the engine's text holds ${JSON.stringify(w)} once`);
		return depth(hits[0]);
	});
}

function editorState(doc) {
	const state = EditorState.create({ doc, extensions: [noteMarkdown({})] });
	ensureSyntaxTree(state, doc.length, 5000);
	return state;
}

/** How many Blockquote nodes the words of line `n` sit in, in the editor's tree. */
function editorDepth(state, n) {
	const line = state.doc.line(n);
	const at = line.from + line.text.indexOf(words(line.text));
	let depth = 0;
	for (let node = ensureSyntaxTree(state, state.doc.length).resolveInner(at, 1); node; node = node.parent) {
		if (node.name === 'Blockquote') depth += 1;
	}
	return depth;
}

test("a quote ends where the engine ends it: at its first line without `>`", async () => {
	const html = await engineHtml(NOTE);
	assert.ok(/jmd-continued/.test(html), 'the engine joined quotes (jmarkdown 8ce758d)');
	const state = editorState(NOTE);
	const numbers = NOTE.split('\n').map((_, i) => i + 1).filter((n) => words(state.doc.line(n).text).trim());
	const reading = readingDepths(html, numbers.map((n) => state.doc.line(n).text));
	const wrong = numbers.map((n, i) => ({ n, reading: reading[i], editor: editorDepth(state, n) }))
		.filter((r) => r.reading !== r.editor)
		.map((r) => `${r.n} ${JSON.stringify(state.doc.line(r.n).text)}: reading ${r.reading}, editor ${r.editor}`);
	assert.deepEqual(wrong, []);
	// The cases the owner's report is about, said outright.
	const lineOf = (text) => NOTE.split('\n').indexOf(text) + 1;
	assert.equal(editorDepth(state, lineOf('After it, the paragraph goes on.')), 0);
	assert.equal(editorDepth(state, lineOf('and the paragraph after the callout.')), 0);
	assert.equal(editorDepth(state, lineOf('> back in the outer quote,')), 1, 'out of the inner quote, still in the outer');
	assert.equal(editorDepth(state, lineOf('  and the item goes on.')), 0, "a quote in a list item ends; the item goes on");
	assert.equal(editorDepth(state, lineOf('> lazy text in the item')), 1, "a list item's lazy line inside a quote is still the item's");
});

test("the text after a quote is not coloured as the quote", () => {
	const doc = 'However, she does write:\n> one quoted line,\n> and another.\nThe paragraph goes on here.\n\n> A second quote\nand its paragraph after it.\n';
	const state = editorState(doc);
	const quoted = [];
	highlightTree(ensureSyntaxTree(state, doc.length), tagHighlighter([{ tag: tags.quote, class: 'q' }]), (from, to, cls) => {
		if (cls.split(' ').includes('q')) quoted.push(doc.slice(from, to));
	});
	const text = quoted.join('');
	assert.ok(text.includes('one quoted line,') && text.includes('A second quote'), 'the quotes are quotes');
	assert.ok(!text.includes('The paragraph goes on'), 'the line after the first quote');
	assert.ok(!text.includes('and its paragraph'), 'the line after the second quote');
	assert.ok(!text.includes('However'), 'the line before');
});
