// Clew — an Obsidian-style note app built on the jmarkdown engine.
// Copyright © 2026 J. McKenzie Alexander <jmckalex@gmail.com> · https://jmckalex.org
//
// This file is part of Clew, free software released under the GNU General
// Public License, version 3 or later. Clew is distributed in the hope that it
// will be useful, but WITHOUT ANY WARRANTY. See LICENSE at the repository
// root, or <https://www.gnu.org/licenses/>.
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Live edit pairs `@begin(name)` and `@end(name)` as the ENGINE does (the
// owner's rule, 2026-11-27: by name, nested like well-formed parentheses —
// `@end(b)` never closes `@begin(a)`, and what pairs with nothing is text).
// Each note here is built by the real watch-worker, the preview's engine; the
// environments that form in its HTML — name, opener line, depth — must be the
// ones the scanner (jmd/jmarkdown-scan.js, which live edit draws from) pairs.
//
// Clew-iOS: upstream's test at Clew-app 42762c1, with one change. The engine
// that builds each note is the iPad's preview engine (dist/engine-worker.js
// under tools/render-note.mjs, with src/shim/engine-config.js), not desktop's
// Node watch-worker, which the iPad does not have.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { scanJmarkdown } from '../vendor/clew/renderer/editor/jmd/jmarkdown-scan.js';

globalThis.window ??= { clew: { invoke: async () => null, on: () => () => {} }, addEventListener() {}, removeEventListener() {} };
const { numberDocument } = await import('../vendor/clew/renderer/editor/live/numbering.js');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-env-pairing-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const harness = new URL('../tools/render-note.mjs', import.meta.url).pathname;

/** `note` built to HTML by the iPad's preview engine, in a vault of its own. */
function engineHtml(name, note) {
	const dir = path.join(root, name);
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(path.join(dir, 'Note.md'), note);
	return new Promise((resolve, reject) => {
		const worker = fork(harness, [dir, 'Note.md'], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
		let out = '';
		let err = '';
		worker.stdout.on('data', (d) => { out += d; });
		worker.stderr.on('data', (d) => { err += d; });
		worker.on('error', reject);
		worker.on('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(err || `render-note exited ${code}`))));
	});
}

/** The engine's environments: each generic `<div class="name">` with its
 *  opener's line, how many such divs hold it, and the line of the first
 *  element after it (where it ENDS: a closer has no element of its own). */
function engineEnvironments(html) {
	const body = html.slice(html.indexOf('<body'), html.lastIndexOf('</body>'));
	const out = [];
	const open = [];
	let ended = [];
	for (const m of body.matchAll(/<[a-z][a-z0-9]*\b[^>]*?data-source-line="(\d+)"[^>]*>|<div\b[^>]*>|<\/div>/g)) {
		if (m[0] === '</div>') {
			const env = open.pop();
			if (env) ended.push(env);
			continue;
		}
		if (m[1]) {
			for (const env of ended) env[3] = Number(m[1]);
			ended = [];
		}
		const generic = /^<div data-source-line="(\d+)" class="([a-z]+)">$/.exec(m[0]);
		if (!m[0].startsWith('<div')) continue;
		const env = generic ? [generic[2], Number(generic[1]), open.filter(Boolean).length, null] : null;
		if (env) out.push(env);
		open.push(env);
	}
	return out;
}

/** The scanner's: each environment's name, opener line, how many hold it,
 *  and the first line after its closer that is neither blank nor a closer. */
function scannerEnvironments(note) {
	const lines = note.split('\n');
	const line = (o) => note.slice(0, o).split('\n').length;
	const envs = scanJmarkdown(note).constructs.filter((c) => c.kind === 'environment' && c.close);
	const closers = new Set(envs.map((c) => line(c.close.start)));
	return envs.map((c) => {
		let next = line(c.close.start) + 1;
		while (next <= lines.length && (!lines[next - 1].trim() || closers.has(next))) next += 1;
		return [note.slice(c.name.start, c.name.end), line(c.start),
			envs.filter((o) => o !== c && o.start < c.start && o.end >= c.end).length, next <= lines.length ? next : null];
	});
}

const NOTES = {
	// live-env-nesting-scenario.js's note, the cases the owner's rule decides.
	nesting: [
		'# Nesting', '',
		'@begin(aa)', 'one', '@begin(bb)', 'two', '@end(aa)', 'three', '@end(bb)', '',
		'four', '',
		'@begin(aa)', 'five', '@end(bb)', 'six', '',
		'@begin(aa)', 'seven', '@begin(aa)', 'eight', '@end(aa)', 'nine', '',
		'@begin(aa)', 'ten', '@begin(bb)', 'eleven', '@begin(aa)', 'twelve', '@end(bb)', 'thirteen', '@end(aa)', 'fourteen', '@end(aa)', '',
		'fifteen', '',
	],
	// Well nested, same names nested, spaces and sigils, a closer in fenced
	// code (code, not a closer — the engine's too since jmarkdown fd9df17,
	// the owner's ask 2026-11-27; until then it closed there and broke the
	// fence), a closer with text after it (none).
	nested: [
		'# Nested', '',
		'@begin(aa)', 'one', '@begin(bb)', 'two', '@begin(cc)', 'three', '@end(cc)', '@end(bb)', '@end(aa)', '',
		'@begin( aa )', 'four', '@begin(.aa)', 'five', '@end( aa )', '@end(aa)', '',
		'@begin(bb)', '', '```', '@end(bb)', '```', '', '@end(bb)', '',
		'@begin(cc)', 'six', '@end(cc) and more', '', 'seven', '',
	],
};

for (const [name, lines] of Object.entries(NOTES)) {
	test(`the scanner pairs as the engine does: ${name}`, async () => {
		const note = lines.join('\n');
		const engine = engineEnvironments(await engineHtml(name, note));
		assert.ok(engine.length > 0, 'the engine drew environments');
		assert.deepEqual(scannerEnvironments(note), engine);
	});
}

// Live edit's numbers (live/numbering.js) are the engine's where openers pair
// with nothing (the owner's yes, 2026-11-27: shared/env-pairing.js) — each
// numbered environment's line and number, from the engine's HTML
// (`data-source-line` with `data-xref-number`) and from numberDocument.
const NUMBER_NOTES = {
	// Openers that pair with nothing: a stray one, a crossed pair, two openers
	// and one closer, a closer with text after it.
	unpaired: [
		'# Numbers', '',
		'@begin(theorem){#stray}', 'Never closed.', '',
		'@begin(theorem){#t}', 'A claim.', '@end(theorem)', '',
		'@begin(lemma){#l}', '@begin(corollary)', 'Crossed.', '@end(lemma)', '@end(corollary)', '',
		'@begin(theorem)', 'Two openers,', '@begin(theorem)', 'one closer.', '@end(theorem)', '',
		'@begin(corollary){#c}', 'x', '@end(theorem) and more', '@end(corollary)', '',
	],
	// Code is code (shared/code-fences.js, the engine's rule since fd9df17): a
	// closer in a fence, theorem syntax in an INDENTED fence and in a ````
	// fence holding ``` lines — until 2026-11-27 live edit's numbering read
	// the last two as prose and counted them (Clew-boss's catch).
	fences: [
		'# Fences', '',
		'@begin(theorem){#t1}', 'A', '```', '@end(theorem)', '```', 'B', '@end(theorem)', '',
		'@begin(lemma){#l1}', 'x', '@end(lemma)', '',
		'@begin(proof)', '  ```', '  @begin(theorem)', '  y', '  @end(theorem)', '  ```', '@end(proof)', '',
		'````markdown', '```', '@begin(theorem)', 'z', '@end(theorem)', '```', '````', '',
		// An inline code span of four backticks starting a paragraph is no
		// fence, and "```js" closes none (marked's rule; the engine's pairing
		// reads them alike since jmarkdown 85eefad — before it, this theorem
		// never closed).
		'@begin(theorem){#t2}', '```` ```q ```` filters notes.', '@end(theorem)', '',
		'@begin(lemma){#l2}', '```', '@end(lemma)', '```js', '```', '@end(lemma)', '',
		'@begin(corollary){#c1}', 'w', '@end(corollary)', '',
	],
};

for (const [name, lines] of Object.entries(NUMBER_NOTES)) test(`live edit numbers environments as the engine does: ${name}`, async () => {
	const note = lines.join('\n');
	const html = await engineHtml(`numbers-${name}`, note);
	const engine = [...html.matchAll(/<[a-z]+\b[^>]*data-source-line="(\d+)"[^>]*data-xref-number="([^"]+)"/g)].map((m) => [Number(m[1]), m[2]]);
	assert.ok(engine.length >= 3, `the engine numbered them: ${JSON.stringify(engine)}`);
	const clew = [...numberDocument(note).lines.entries()].filter(([, e]) => e.kind !== 'heading').map(([line, e]) => [line, e.number]);
	assert.deepEqual(clew, engine);
});
