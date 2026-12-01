// Clew — an Obsidian-style note app built on the jmarkdown engine.
// Copyright © 2026 J. McKenzie Alexander <jmckalex@gmail.com> · https://jmckalex.org
//
// This file is part of Clew, free software released under the GNU General
// Public License, version 3 or later. Clew is distributed in the hope that it
// will be useful, but WITHOUT ANY WARRANTY. See LICENSE at the repository
// root, or <https://www.gnu.org/licenses/>.
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Searching Settings (src/renderer/components/views/settings-search.js; the
// sidebar's search box, the owner's ask 2026-11-29): a query's words, what
// matches, where the words stand, and a section's children as units.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchTerms, matchesAll, matchRanges, searchUnits } from '../vendor/clew/renderer/components/views/settings-search.js';

test("a query's words: lower case, each once, spaces anywhere", () => {
	assert.deepEqual(searchTerms('  Spell   CHECK spell '), ['spell', 'check']);
	assert.deepEqual(searchTerms(''), []);
	assert.deepEqual(searchTerms(null), []);
	assert.deepEqual(searchTerms('\t\n'), []);
});

test('a setting matches when it holds every word, case ignored', () => {
	assert.equal(matchesAll('Correct spelling automatically', ['spell', 'auto']), true);
	assert.equal(matchesAll('Check spelling', ['spell', 'auto']), false, 'every word, not any');
	assert.equal(matchesAll('Theme Dark Light', ['dark']), true, "a value's name counts");
	assert.equal(matchesAll('anything', []), false, 'no words match nothing');
	assert.equal(matchesAll(undefined, ['x']), false);
});

test('where the words stand: every occurrence, merged where they touch or overlap', () => {
	assert.deepEqual(matchRanges('Spell checks spelling', ['spell']), [[0, 5], [13, 18]]);
	assert.deepEqual(matchRanges('autocorrect', ['auto', 'tocor']), [[0, 7]], 'overlapping words, one range');
	assert.deepEqual(matchRanges('abab', ['ab']), [[0, 4]], 'touching ranges merge');
	// One word's match inside another's ("spelling pell"): the longer range
	// stands — merging must keep the larger end, not the later one's.
	assert.deepEqual(matchRanges('Check spelling', ['spelling', 'pell']), [[6, 14]], 'a match inside another keeps the outer range');
	assert.deepEqual(matchRanges('Nothing here', ['spell']), []);
	assert.deepEqual(matchRanges('İstanbul spell', ['spell']), [], 'none where lower case changes the length');
});

const el = (tag, ...classes) => ({ tagName: tag, classList: { contains: (c) => classes.includes(c) }, name: `${tag}.${classes.join('.')}` });

test("a section's children as units: a hint belongs to the row before it, a hint before any row is the section's lead", () => {
	const crumb = el('P', 'settings-crumb');
	const h2 = el('H2');
	const lead = el('P', 'settings-hint');
	const row1 = el('DIV', 'settings-row');
	const hint1 = el('P', 'settings-hint');
	const hint1b = el('P', 'settings-hint');
	const row2 = el('DIV', 'settings-row');
	const list = el('DIV', 'hotkey-list');
	const got = searchUnits([crumb, h2, lead, row1, hint1, hint1b, row2, list]);
	assert.deepEqual(got.lead, [lead]);
	assert.deepEqual(got.units, [[row1, hint1, hint1b], [row2], [list]]);
	assert.deepEqual(searchUnits([]), { lead: [], units: [] });
});
