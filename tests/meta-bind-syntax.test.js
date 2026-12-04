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
// Clew-iOS: upstream's test at Clew-app 80d99df, each note built by the
// iPad's preview engine (engineHtml below) in place of desktop's watch-worker.

// Meta Bind's inline widgets in the editor are what the ENGINE takes
// (engine/meta-bind-syntax.js): the editor's markdown tree (`MetaBind`,
// jmd/meta-bind-parser.js) and the dialect scanner (`metaBind`) hold the same
// widgets as the real engine does over the same note — read off its HTML,
// where BUTTON[…] and a refused INPUT/VIEW print their source in a
// `.clew-mb-refused` — and nothing inside one is formatted: no superscript,
// subscript, emphasis, link, wikilink, tag, highlight or italic, in the tree,
// the scanner or live edit's model.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { noteMarkdown } from '../vendor/clew/renderer/editor/jmd/markdown-config.js';
import { scanJmarkdown } from '../vendor/clew/renderer/editor/jmd/jmarkdown-scan.js';
import { liveModel } from '../vendor/clew/renderer/editor/live/model.js';
import { metaBindAt, META_BIND_INLINE } from '../vendor/clew/engine/meta-bind-syntax.js';
import { metaBindInline } from '../vendor/clew/engine/meta-bind.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-meta-bind-syntax-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
// The engine's own cheerio (vendor/jmarkdown's lockfile install, scripts/engine-deps.js).
const cheerio = createRequire(new URL('../vendor/jmarkdown/package.json', import.meta.url))('cheerio');
const harness = new URL('../tools/render-note.mjs', import.meta.url).pathname;

/** `note` built to HTML by the iPad's preview engine, as reading view builds it
 *  (src/shim/engine-config.js: a fenced header, Joined quotes on, Clew's
 *  extensions — Meta Bind among them). Clew-iOS: in place of desktop's Node
 *  watch-worker, which the iPad does not have. */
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

// Every widget here prints its source in the engine's HTML: BUTTON is always
// refused, `INPUT[toggle]` has no bound property, `VIEW[{rating} * 2]` is
// more than a property. Generic words only.
const NOTE = `Plain BUTTON[x_1 ^y *z* ==h== /i/ {{v}} #t] after.

Glued xBUTTON[my_prop] after.

Under_BUTTON[u] after.

Link BUTTON[[[Some Note]]#p] after.

Two BUTTON[one] and BUTTON[two_2] after.

Open BUTTON[open [x] after.

Code \`BUTTON[c]\` after.

Maths $BUTTON[m_1]$ after.

Accent éBUTTON[a] after.

Lines BUTTON[one
two] after.

Unclosed BUTTON[never

Next] after.

Refused INPUT[toggle] and VIEW[{rating} * 2] after.

*Strong BUTTON[s_1] here* after.

# Head BUTTON[h_1]

> Quoted BUTTON[q_1] after.

- Item BUTTON[l_1] after.

| Name | Cell |
|---|---|
| one | BUTTON[t_1] |
| two | BUTTON[[[Some Note]]#t] |

Last.
`;

const EXPECTED = [
	'BUTTON[x_1 ^y *z* ==h== /i/ {{v}} #t]', 'BUTTON[[[Some Note]]#p]', 'BUTTON[one]', 'BUTTON[two_2]',
	'BUTTON[a]', 'BUTTON[one\ntwo]', 'INPUT[toggle]', 'VIEW[{rating} * 2]', 'BUTTON[s_1]', 'BUTTON[h_1]',
	'BUTTON[q_1]', 'BUTTON[l_1]', 'BUTTON[t_1]', 'BUTTON[[[Some Note]]#t]',
];

const treeOf = (text) => {
	const state = EditorState.create({ doc: text, extensions: [noteMarkdown()] });
	return { state, tree: ensureSyntaxTree(state, state.doc.length, 5000) };
};

/** Each tree node's name inside [from, to) — not one holding all of it (a
 *  table cell that is nothing but a widget). */
const nodesIn = (tree, from, to) => {
	const out = [];
	tree.iterate({ from, to, enter: (n) => {
		if (n.from >= from && n.to <= to && !(n.from === from && n.to === to)) out.push(n.name);
	} });
	return out;
};

test('the engine takes exactly the widgets the editor takes', async () => {
	const $ = cheerio.load(await engineHtml(NOTE));
	const engine = $('code.clew-mb-refused').map((_, el) => $(el).text().split(' — ')[0]).get();
	assert.deepEqual(engine, EXPECTED, 'the engine (fixture check)');

	const { state, tree } = treeOf(NOTE);
	const nodes = [];
	tree.iterate({ enter: (n) => { if (n.name === 'MetaBind') nodes.push(state.doc.sliceString(n.from, n.to)); } });
	assert.deepEqual(nodes, EXPECTED, 'the markdown tree');

	const scanned = scanJmarkdown(NOTE).constructs.filter((c) => c.kind === 'metaBind').map((c) => NOTE.slice(c.start, c.end));
	assert.deepEqual(scanned, EXPECTED, 'the scanner');
});

test('nothing inside a widget is formatted: tree, scanner, live model', () => {
	const { state, tree } = treeOf(NOTE);
	const widgets = [];
	tree.iterate({ enter: (n) => { if (n.name === 'MetaBind') widgets.push({ from: n.from, to: n.to }); } });
	assert.equal(widgets.length, EXPECTED.length, 'every widget looked inside');
	for (const w of widgets) {
		assert.deepEqual(nodesIn(tree, w.from, w.to), [], `tree inside ${NOTE.slice(w.from, w.to)}`);
	}
	const inside = (c) => widgets.some((w) => c.start >= w.from && c.end <= w.to);
	const scan = scanJmarkdown(NOTE);
	assert.deepEqual(scan.constructs.filter((c) => c.kind !== 'metaBind' && inside(c)).map((c) => c.kind), [], 'scanner constructs');
	assert.deepEqual(scan.captures.filter((c) => inside(c)).map((c) => c.face), [], 'scanner faces');
	const model = liveModel(state, { notePath: 'Note.md' });
	const drawn = model.filter((c) => widgets.some((w) => c.from >= w.from && c.to <= w.to));
	assert.deepEqual(drawn.map((c) => c.kind), [], 'live model');
});

test('the controls: code and maths keep a widget, a glued name is text', () => {
	const { tree } = treeOf(NOTE);
	/** Every node over the text `s`, those holding all of it too. */
	const names = (s) => {
		const from = NOTE.indexOf(s);
		const out = [];
		tree.iterate({ from, to: from + s.length, enter: (n) => { if (n.from >= from && n.to <= from + s.length) out.push(n.name); } });
		return out;
	};
	assert.ok(names('`BUTTON[c]`').includes('InlineCode'));
	assert.ok(names('$BUTTON[m_1]$').includes('JmdMath'));
	for (const s of ['`BUTTON[c]`', '$BUTTON[m_1]$']) assert.ok(!names(s).includes('MetaBind'), s);
	assert.ok(names('xBUTTON[my_prop]').includes('JmdSubscript'), 'a glued name is no widget: `_p` stays a subscript');
});

test('the engine reads the same rule: start, tokenizer, metaBindAt', () => {
	for (const s of ['BUTTON[a]', 'INPUT[toggle:[[N]]#p] x', 'VIEW[{a}]', 'INPUT[open [x]', 'BUTTON[]']) {
		const engine = metaBindInline.tokenizer(s)?.raw ?? '';
		assert.equal(s.slice(0, metaBindAt(s, 0)), engine, s);
		assert.equal(META_BIND_INLINE.exec(s)?.[0] ?? '', engine, s);
	}
	assert.equal(metaBindInline.start('xINPUT[a] INPUT[b]'), 10);
	assert.equal(metaBindAt('xINPUT[a]', 1), 0);
	assert.equal(metaBindAt('éINPUT[a]', 1), 'INPUT[a]'.length);
});
