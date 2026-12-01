// Joined quotes on the iPad (jmarkdown 8ce758d; Clew-app a2a0e7b, the owner's
// choice 2026-11-28): reading view's engine config turns the option on
// (src/shim/engine-config.js, render-service.js's line), the exports take it
// from export-config.js, and a note's own `Joined quotes: false` still wins.
// Through the iPad's own engines: dist/engine-worker.js under
// tools/render-note.mjs, dist/export-worker.js under tools/export-note.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineConfig } from '../src/shim/engine-config.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-joined-quotes-'));
after(() => fs.rmSync(vault, { recursive: true, force: true }));
const NOTE = 'Before the quote, a paragraph:\n> Quoted line.\nAfter the quote, JOINED.\n\n> A quote alone.\n\nA paragraph after a blank line.\n';
fs.writeFileSync(path.join(vault, 'Joined.md'), `---\nTitle: JQ\n---\n\n${NOTE}`);
fs.writeFileSync(path.join(vault, 'Off.md'), `---\nTitle: JQ\nJoined quotes: false\n---\n\n${NOTE}`);
const tool = (name, ...args) => execFileSync(process.execPath, [path.join(root, 'tools', name), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

test('the iPad\'s reading-view config turns Joined quotes on', () => {
	assert.equal(engineConfig()['Joined quotes'], true);
});

test('reading view: a quote ends at its first line without `>`, joined to the paragraphs either side', () => {
	const html = tool('render-note.mjs', vault, 'Joined.md', '--fragment');
	assert.match(html, /<blockquote class="jmd-joined-before jmd-joined-after">\s*<p>Quoted line\.<\/p>\s*<\/blockquote>\s*<p class="jmd-continued">After the quote, JOINED\.<\/p>/);
	assert.match(html, /<blockquote>\s*<p>A quote alone\.<\/p>/, 'a quote set apart by blank lines is joined to nothing');
});

test('a note\'s own `Joined quotes: false` wins: the line after the quote is the quote\'s, as before', () => {
	const html = tool('render-note.mjs', vault, 'Off.md', '--fragment');
	assert.match(html, /<blockquote>\s*<p>Quoted line\.\s*After the quote, JOINED\.<\/p>/);
	assert.doesNotMatch(html, /jmd-continued/);
});

test('the LaTeX export: the text after a joined quote goes on, with no paragraph break', () => {
	const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-joined-quotes-tex-'));
	try {
		const summary = JSON.parse(tool('export-note.mjs', vault, 'Joined.md', out));
		const tex = fs.readFileSync(path.join(out, summary.output), 'utf8');
		assert.match(tex, /\\begin\{quote\}\nQuoted line\.\n\\end\{quote\}\nAfter the quote, JOINED\./);
		assert.match(tex, /\\end\{quote\}\n\nA paragraph after a blank line\./, 'a quote alone ends its paragraph');
	} finally {
		fs.rmSync(out, { recursive: true, force: true });
	}
});
