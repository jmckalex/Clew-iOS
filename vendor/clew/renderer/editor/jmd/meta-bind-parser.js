// Clew — an Obsidian-style note app built on the jmarkdown engine.
// Copyright © 2026 J. McKenzie Alexander <jmckalex@gmail.com> · https://jmckalex.org
//
// This file is part of Clew, free software released under the GNU General
// Public License, version 3 or later. Clew is distributed in the hope that it
// will be useful, but WITHOUT ANY WARRANTY. See LICENSE at the repository
// root, or <https://www.gnu.org/licenses/>.
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Meta Bind's inline widgets — `INPUT[toggle:done]`, `VIEW[{rating}]`,
// `BUTTON[…]` — as ONE opaque node of the editor's markdown tree, `MetaBind`,
// like a code span. The engine's tokenizer (engine/meta-bind.js#
// metaBindInline) takes a widget whole before anything inside it is read, so
// a `^x`, a `_x`, a `*word*` or a `[[link]]` in one is the widget's text;
// lezer's CommonMark read `[toggle:^motto]` as a link label holding a
// superscript, and live edit drew "INPUT[toggle:ᵐotto]" (Clew-docs' finding
// in Guide/Widgets.md, 2026-12-01). Where one starts and what it takes are
// meta-bind-syntax.js's, which the engine reads too. The dialect scanner
// claims the same range (jmarkdown-scan.js#metaBinds), so no wikilink, tag,
// highlight or italic is drawn inside one either.

import { metaBindAt } from '../../../engine/meta-bind-syntax.js';

/** @type {import('@lezer/markdown').MarkdownConfig} */
export const jmdMetaBind = {
	defineNodes: ['MetaBind'],
	parseInline: [{
		name: 'MetaBind',
		before: 'Escape',
		parse(cx, next, pos) {
			if (next !== 73 /* I */ && next !== 86 /* V */ && next !== 66 /* B */) return -1;
			const length = metaBindAt(cx.text, pos - cx.offset);
			return length ? cx.addElement(cx.elt('MetaBind', pos, pos + length)) : -1;
		},
	}],
};
