// Clew — an Obsidian-style note app built on the jmarkdown engine.
// Copyright © 2026 J. McKenzie Alexander <jmckalex@gmail.com> · https://jmckalex.org
//
// This file is part of Clew, free software released under the GNU General
// Public License, version 3 or later. Clew is distributed in the hope that it
// will be useful, but WITHOUT ANY WARRANTY. See LICENSE at the repository
// root, or <https://www.gnu.org/licenses/>.
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Meta Bind's inline widget as TEXT: where one may start, and what it takes.
// The engine's tokenizer (meta-bind.js#metaBindInline) and the editor's
// readers of it (renderer/editor/jmd/meta-bind-parser.js, the markdown tree;
// jmarkdown-scan.js, the dialect scanner) all read it from here, so the
// editor never draws formatting inside what the engine takes whole — the
// block-refs.js arrangement. Imports nothing: the renderer loads it as is.

/** Where a widget may start in a run of text: a word boundary, its name, `[`. */
export const META_BIND_START = /\b(?:INPUT|VIEW|BUTTON)\[/;

/** A widget at the start of a string — its name and its inside, where a
 *  [[wikilink]] in a bind target carries brackets of its own. */
export const META_BIND_INLINE = /^(INPUT|VIEW|BUTTON)\[((?:[^[\]]|\[\[[^\]]*\]\])*)\]/;

/**
 * The length of the widget that starts at `at` in `text`, or 0. A word
 * character just before its name means none, as `\b` in META_BIND_START
 * stops the engine's run of text only at a boundary (`xINPUT[…]` is text).
 *
 * One case is the engine's alone: marked tries the tokenizer wherever ANY
 * token ends, so straight after a subscript or superscript written without a
 * space (`H_2INPUT[…]`) the engine takes a widget that this reads as text.
 *
 * @param {string} text
 * @param {number} at
 * @returns {number}
 */
export function metaBindAt(text, at) {
	const c = text.charCodeAt(at);
	if (c !== 73 /* I */ && c !== 86 /* V */ && c !== 66 /* B */) return 0;
	if (at > 0 && /\w/.test(text[at - 1])) return 0;
	if (!text.startsWith('INPUT[', at) && !text.startsWith('VIEW[', at) && !text.startsWith('BUTTON[', at)) return 0;
	const match = META_BIND_INLINE.exec(text.slice(at));
	return match ? match[0].length : 0;
}
