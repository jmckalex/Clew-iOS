// Clew — an Obsidian-style note app built on the jmarkdown engine.
// Copyright © 2026 J. McKenzie Alexander <jmckalex@gmail.com> · https://jmckalex.org
//
// This file is part of Clew, free software released under the GNU General
// Public License, version 3 or later. Clew is distributed in the hope that it
// will be useful, but WITHOUT ANY WARRANTY. See LICENSE at the repository
// root, or <https://www.gnu.org/licenses/>.
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Searching Settings (the sidebar's search box, the owner's ask 2026-11-29):
// what a query's words are, what a setting must hold to match, where the
// words stand in a text (for the highlight), and how a section's children
// fall into the units a search shows or hides. Pure — no DOM beyond an
// element's tag and classes — so tests/settings-search.test.js runs it under
// node.

/** A query's words, lower case, each once. */
export function searchTerms(query) {
	return [...new Set(String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean))];
}

/** Whether `text` holds every word (case ignored). */
export function matchesAll(text, terms) {
	if (!terms.length) return false;
	const lower = String(text ?? '').toLowerCase();
	return terms.every((t) => lower.includes(t));
}

/**
 * Where the words stand in `text`: [from, to) pairs, sorted and merged.
 * None where lower-casing changes the text's length (offsets would drift).
 */
export function matchRanges(text, terms) {
	const lower = String(text ?? '').toLowerCase();
	if (lower.length !== String(text ?? '').length) return [];
	const out = [];
	for (const t of terms) {
		for (let at = lower.indexOf(t); at >= 0; at = lower.indexOf(t, at + t.length)) out.push([at, at + t.length]);
	}
	out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	const merged = [];
	for (const r of out) {
		const last = merged[merged.length - 1];
		if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
		else merged.push([r[0], r[1]]);
	}
	return merged;
}

const is = (el, cls) => Boolean(el?.classList?.contains(cls));

/**
 * A section's children as a search sees them: its heading and crumb are
 * neither; a hint belongs to the row before it (a hint before any row is the
 * section's `lead`, its description); every other child — a settings row, a
 * list, a subsection — is a unit of its own.
 *
 * @param {Iterable<{tagName: string, classList: {contains: (c: string) => boolean}}>} children
 * @returns {{ lead: object[], units: object[][] }} each unit its element first, then its hints
 */
export function searchUnits(children) {
	const lead = [];
	const units = [];
	for (const el of children) {
		if (el.tagName === 'H2' || is(el, 'settings-crumb')) continue;
		if (is(el, 'settings-hint')) {
			if (units.length) units[units.length - 1].push(el);
			else lead.push(el);
			continue;
		}
		units.push([el]);
	}
	return { lead, units };
}
