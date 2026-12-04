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


// Settings → Editor → "Check spelling"'s hint names the host's checker
// (renderer/lib/spell-hint.js): iPadOS's on a touch-first host — whose web
// view says its platform is "MacIntel", so the platform alone named macOS's
// System Settings and its right-click menu there (Clew-iOS patched the hint
// in its build until 2026-12-02) — and, word for word as before, macOS's on a
// Mac and the downloaded dictionaries' elsewhere.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spellHint, autocorrectHint } from '../vendor/clew/renderer/lib/spell-hint.js';
import { touchFirst } from '../vendor/clew/renderer/lib/host.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const NOT_CHECKED = 'Code, maths, citations, link targets, directives and the front matter are not checked.';

test('a Mac and another desktop say what they said before', () => {
	assert.equal(spellHint({ touchFirst: false, mac: true }),
		'macOS’s own spell checker, in the languages chosen in System Settings → Keyboard → Text Input. '
		+ `Right-click a marked word for suggestions or Learn Spelling. ${NOT_CHECKED}`);
	assert.equal(spellHint({ touchFirst: false, mac: false }),
		`Right-click a marked word for suggestions or Add to Dictionary. ${NOT_CHECKED} `
		+ 'The dictionaries are downloaded from Google’s servers the first time a language is used; nothing you type is sent.');
});

test('a touch-first host names iPadOS\'s checker, whatever its platform says', () => {
	const ipad = `iPadOS’s own spell checker, in the languages of your keyboards. ${NOT_CHECKED}`;
	assert.equal(spellHint({ touchFirst: true, mac: true }), ipad, 'an iPad reports "MacIntel"');
	assert.equal(spellHint({ touchFirst: true, mac: false }), ipad);
	assert.doesNotMatch(ipad, /Right-click|System Settings|Google/);
});

test('the settings view asks the host, through lib/host.js', () => {
	const view = fs.readFileSync(path.join(root, 'vendor', 'clew', 'renderer', 'components', 'views', 'clew-settings-view.js'), 'utf8');
	assert.match(view, /const mod = navigator\.platform\.startsWith\('Mac'\);\n[^]*?spellHint\(\{ touchFirst: touchFirst\(\), mac: mod \}\)/);
	assert.doesNotMatch(view, /own spell checker/, 'no hint text of its own');
	// touchFirst() is the host's word alone: the desktop's preload sets none.
	const saved = globalThis.window;
	after(() => { globalThis.window = saved; });
	globalThis.window = { clew: {} };
	assert.equal(touchFirst(), false);
	globalThis.window = { clew: { host: { touchFirst: true } } };
	assert.equal(touchFirst(), true);
});

test('"Correct spelling automatically": the Mac and the others word for word, the keyboard\'s on a touch-first host', () => {
	const desktop = (cmd, menu) => 'As a word is finished — by the space or Enter after it, past any punctuation — '
		+ 'a near miss the spell checker marks (one letter wrong, missing or extra, or two swapped) becomes its '
		+ 'first suggestion. Never in code, maths, citations, links, file names or paths, nor a capitalised word '
		+ `except at a sentence’s start. ${cmd}Z undoes a correction; Backspace straight after one puts back what you typed, `
		+ `and that word is left alone for the rest of the session (${menu}, on its right-click menu, keeps it for good). `
		+ 'Needs Check spelling.';
	assert.equal(autocorrectHint({ touchFirst: false, mac: true }), desktop('⌘', 'Learn Spelling'));
	assert.equal(autocorrectHint({ touchFirst: false, mac: false }), desktop('Ctrl+', 'Add to Dictionary'));
	// The owner's "(A) Show it, off" (2026-12-01): shown on the iPad, saying
	// what the keyboard does — Clew-iOS's own words.
	const ipad = 'Lets the keyboard correct a word as you finish it, as it does elsewhere on the iPad (with '
		+ 'Auto-Correction on in Settings → General → Keyboard). The keyboard may correct inside code and maths too. '
		+ 'Off, what you type in a note stays as typed. Needs Check spelling.';
	assert.equal(autocorrectHint({ touchFirst: true, mac: true }), ipad, 'an iPad reports "MacIntel"');
	assert.equal(autocorrectHint({ touchFirst: true, mac: false }), ipad);
	const view = fs.readFileSync(path.join(root, 'vendor', 'clew', 'renderer', 'components', 'views', 'clew-settings-view.js'), 'utf8');
	assert.match(view, /autocorrectHint\(\{ touchFirst: touchFirst\(\), mac: mod \}\)/);
	assert.doesNotMatch(view, /As a word is finished/, 'no hint text of its own');
});
