// Clew — an Obsidian-style note app built on the jmarkdown engine.
// Copyright © 2026 J. McKenzie Alexander <jmckalex@gmail.com> · https://jmckalex.org
//
// This file is part of Clew, free software released under the GNU General
// Public License, version 3 or later. Clew is distributed in the hope that it
// will be useful, but WITHOUT ANY WARRANTY. See LICENSE at the repository
// root, or <https://www.gnu.org/licenses/>.
//
// SPDX-License-Identifier: GPL-3.0-or-later

// A quote ends at its first line without `>`, as the engine reads it with
// `Joined quotes` on (jmarkdown 8ce758d; Clew turns it on in reading view and
// every export): the line after it is the paragraph going on, set outside the
// quote. CommonMark — and lezer's markdown with it — reads such a line as the
// quote's own paragraph going on (a "lazy continuation line"), so source mode
// and live edit drew the text after a quote in the quote's colour, and
// everything that reads the tree took it for part of the quote (the owner's
// report, 2026-11-30). Here a paragraph (or any other leaf block) inside a
// quote ends at a line that carries fewer `>` than the quotes around it;
// lezer then closes those quotes and reads the line afresh.
//
// What it cannot change: lezer continues a quote on any `>` line, however far
// it is indented, where the engine wants at most three spaces before it
// (`^ {0,3}>`); live/paragraph-indents.js keeps that case. And a note's own
// `Joined quotes: false` is not read: the editor follows Clew's setting.

/** Whether `line` leaves a quote the block being read is inside: fewer of
 *  its `>` were matched than there are quotes around the block. */
function leavesQuote(cx, line) {
	let quotes = 0;
	for (let d = 1; d < cx.depth; d += 1) if (cx.parentType(d).name === 'Blockquote') quotes += 1;
	if (!quotes) return false;
	const { types } = cx.parser.nodeSet;
	let marks = 0;
	for (const m of line.markers) if (types[m.type].name === 'QuoteMark') marks += 1;
	return marks < quotes;
}

/** @type {import('@lezer/markdown').MarkdownConfig} */
export const jmdJoinedQuotes = {
	parseBlock: [{ name: 'JoinedQuotes', endLeaf: leavesQuote }],
};
