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
// Clew-iOS: upstream's test at Clew-app b2d0ffa, its sources at vendor/clew.


// Settings' pages by host (components/views/settings-pages.js): the desktop's
// word for word as before (it lacks nothing — its preload names no part),
// and a host without a part of Clew (lib/host.js#hostLacks) gets no page and
// no words for it — the iPad's Office documents, Shell, update check and CJK
// font download, which Clew-iOS patched out of its build until 2026-12-02.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { settingsPages } from '../vendor/clew/renderer/components/views/settings-pages.js';
import { hostLacks, HOST_PARTS } from '../vendor/clew/renderer/lib/host.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MAC = { mac: true, device: 'this Mac', vaultName: 'vault' };

/** The pages, as `id: intro`. */
const lines = (host) => settingsPages(host).map((p) => `${p.id}${p.group ? `[${p.group}]` : ''} ${p.label}: ${p.intro}`);

test('the desktop: every page, as the Mac drew it before', () => {
	// As smoke/settings-dump-scenario.js logged them at 533386f.
	assert.deepEqual(lines({ ...MAC, lacks: [] }), [
		'general General: How Clew looks and opens things, and whether it looks for updates.',
		'editor Editor: Writing in source mode and live edit.',
		'live-edit Live edit: What live edit draws in place, and how much of the source it shows.',
		'reading Reading: Reading view and its PDF.',
		'export Export & PDF: Exports to HTML, LaTeX and PDF, the TeX they use, and the PDF viewer.',
		'files Files & Diary: Where new attachments and templates go, and the diary.',
		'callouts Callouts: More kinds of callout than the built-in ones, for every vault or for this one.',
		'office Office documents: Word, Excel and PowerPoint documents, opened and edited in Clew.',
		'shell Shell: The shell panel (⌃`).',
		'hotkeys Hotkeys: Every command and its keys.',
		'vault[vault] vault: This vault’s own settings, kept in it, and what this Mac lets it run.',
		'trusted-vaults[vault] Trusted vaults: Which vaults may run their own code on this Mac.',
	]);
	assert.deepEqual(lines({ ...MAC }), lines({ ...MAC, lacks: [] }), 'lacking nothing is the default');
	assert.match(lines({ ...MAC, mac: false }).find((l) => l.startsWith('shell')), /\(Ctrl\+`\)/);
});

test('a host without a part: no page and no words for it', () => {
	const ipad = settingsPages({ ...MAC, device: 'this iPad', lacks: HOST_PARTS });
	assert.deepEqual(ipad.map((p) => p.id), ['general', 'editor', 'live-edit', 'reading', 'export', 'files', 'callouts', 'hotkeys', 'vault', 'trusted-vaults']);
	assert.equal(ipad.find((p) => p.id === 'general').intro, 'How Clew looks and opens things.');
	assert.equal(ipad.find((p) => p.id === 'export').intro, 'Exports to HTML, LaTeX and PDF, and the TeX they use.');
	// Each part alone changes its own page or line, and nothing else.
	const desk = lines({ ...MAC });
	const changed = (part) => {
		const one = lines({ ...MAC, lacks: [part] });
		return [...desk.filter((l) => !one.includes(l)), ...one.filter((l) => !desk.includes(l))].map((l) => l.split(' ')[0]);
	};
	assert.deepEqual(changed('office'), ['office']);
	assert.deepEqual(changed('shell'), ['shell']);
	assert.deepEqual(changed('updates'), ['general', 'general']);
	assert.deepEqual(changed('pdf-fonts'), ['export', 'export']);
	assert.deepEqual(changed('something-else'), []);
});

test('hostLacks reads the host\'s own list, and the desktop names none', () => {
	const saved = globalThis.window;
	after(() => { globalThis.window = saved; });
	globalThis.window = { clew: {} };
	assert.deepEqual(HOST_PARTS.filter(hostLacks), []);
	globalThis.window = { clew: { host: { touchFirst: true, lacks: ['office', 'shell'] } } };
	assert.deepEqual(HOST_PARTS.filter(hostLacks), ['office', 'shell']);
	globalThis.window = { clew: { host: { lacks: 'office' } } };
	assert.equal(hostLacks('office'), false, 'a list, or nothing');
});

test('the view asks the host: its pages from settingsPages, the two groups by hostLacks, the office rows only for its page', () => {
	const view = fs.readFileSync(path.join(root, 'vendor', 'clew', 'renderer', 'components', 'views', 'clew-settings-view.js'), 'utf8');
	assert.match(view, /this\.#pages = settingsPages\(host\)\.map\(/);
	assert.match(view, /lacks: HOST_PARTS\.filter\(hostLacks\)/);
	assert.match(view, /hostLacks\('updates'\) \? \[\] : \[this\.#group\('Updates'/);
	assert.match(view, /hostLacks\('pdf-fonts'\) \? \[\] : \[this\.#group\('PDF viewer'/);
	// The office rows ask main for the engine: built inside the page's own
	// builder alone, so a host without the page never asks.
	assert.deepEqual([...view.matchAll(/^.*#officeEngineRow\(\)\].*$/gm)].map((m) => m[0].trim()),
		['office: () => [this.#group(null, [...this.#officeEngineRow()])],']);
	assert.doesNotMatch(view, /intro: '/, 'no page line of its own');
});
