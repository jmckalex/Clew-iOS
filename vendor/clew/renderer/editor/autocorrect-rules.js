// Clew — an Obsidian-style note app built on the jmarkdown engine.
// Copyright © 2026 J. McKenzie Alexander <jmckalex@gmail.com> · https://jmckalex.org
//
// This file is part of Clew, free software released under the GNU General
// Public License, version 3 or later. Clew is distributed in the hope that it
// will be useful, but WITHOUT ANY WARRANTY. See LICENSE at the repository
// root, or <https://www.gnu.org/licenses/>.
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Autocorrect's rules (the owner's ask, 2026-11-29; editor/autocorrect.js
// applies them): which word a keystroke just finished, and what it becomes.
// A word is finished by the SPACE or line break typed after it, looked back
// at past any punctuation ("word." "word),") — never by the punctuation
// itself: at a `.` or a `:` nothing yet shows a file name, a domain or a path
// ("editro.js", "exmaple.com", "https:", Clew-boss's catch 2026-11-29), and
// at the space after one the word before it is "js", after a `.`.
// Pure — strings in, strings out — so they are tested under node and any
// host's editor can share them. The CHECKER decides what is misspelt and
// what it might be (the platform's, as for the underlines); these rules
// decide only whether its first suggestion is safe to put in unasked:
//   - a near miss: one letter wrong, missing or extra, or two neighbours
//     swapped, keeping the word's first letter unless the first two are the
//     swapped pair ("hte" → "the") — macOS's first guess for "jmarkdown" is
//     "markdown" (measured 2026-11-29), one letter away;
//   - words of three letters or more, all lower case, or capitalised only
//     where a sentence starts (elsewhere a capital is most likely a name);
//     ALL CAPS and mixedCase are left alone;
//   - never a word the user has put back this session;
//   - never after a character that makes the word something else — `\cmd`,
//     `@name`, `#tag`, `x^sup`, `x_sub`, `$`, `&entity`, `file.ext`, `12ab`,
//     and a `/` after anything but a space or an opening mark (`src/word`,
//     `//host`, a URL's path; ` /italic/` is prose) — nor inside a construct
//     still being typed: an unclosed code span, `$…`, `{…`, `[[…` or `<…`
//     (the parser's tree cannot see one yet).

/** A letter of a word: letters, marks, and the apostrophes inside one. */
const WORD_CHAR = /[\p{L}\p{M}'’]/u;
/** What finishes a word when typed after it: a space or a line break. */
export const TRIGGER = /\s/u;
/** Punctuation that may stand between a word and the space finishing it. */
const TRAILING = /[.,;:!?)\]}"”…/*=~]/u;
/** A character before a word that makes it a command, name, key or path. */
const NOT_A_WORD_AFTER = /[\\@#^_$&%.:;{<|+\d]/u;
/** The case shapes autocorrect touches. */
const LOWER = /^[^\p{Lu}]*$/u;
const CAPITALISED = /^\p{Lu}[^\p{Lu}]*$/u;
/** A whole word: letters, marks and apostrophes. */
const WORD = /^[\p{L}\p{M}'’]+$/u;
/** A suggestion it may put in: letters, apostrophes, a space or a hyphen. */
const SUGGESTION = /^[\p{L}\p{M}'’ -]+$/u;

/** Where the word before column `end` ends: back past its punctuation. */
export function wordEndBefore(text, end) {
	while (end > 0 && TRAILING.test(text[end - 1])) end--;
	return end;
}

/** What may stand before the `/` opening an italic: a space, a line's start
 *  or an opening mark (a quote's `>` among them) — never `~` or `.`, a
 *  home folder's or a relative path's. */
const BEFORE_ITALIC_SLASH = /[\s(["'“‘*>]/u;

/**
 * The word ending at `end` in a line's text, or null when there is none to
 * correct there.
 *
 * @param {string} text - the line's text
 * @param {number} end - where the word ends (the terminator's column)
 * @returns {{ start: number, end: number, word: string }|null}
 */
export function wordBefore(text, end) {
	let start = end;
	while (start > 0 && WORD_CHAR.test(text[start - 1])) start--;
	// Apostrophes at either end are quotation marks, not the word's.
	let a = start, b = end;
	while (a < b && /['’]/.test(text[a])) a++;
	while (b > a && /['’]/.test(text[b - 1])) b--;
	if (b <= a) return null;
	if (start > 0 && NOT_A_WORD_AFTER.test(text[start - 1])) return null;
	if (start > 1 && text[start - 1] === '/' && !BEFORE_ITALIC_SLASH.test(text[start - 2])) return null;
	if (openConstruct(text.slice(0, start))) return null;
	return { start: a, end: b, word: text.slice(a, b) };
}

/** Whether the text before a word leaves a code span, maths, a brace, a
 *  wikilink or a tag open — a construct the parser cannot see yet. */
export function openConstruct(before) {
	const unescaped = (ch) => (before.match(new RegExp(`(?<!\\\\)\\${ch}`, 'g')) ?? []).length;
	if (unescaped('`') % 2) return true;
	if (unescaped('$') % 2) return true;
	if (unescaped('{') > unescaped('}')) return true;
	if ((before.match(/\[\[/g) ?? []).length > (before.match(/\]\]/g) ?? []).length) return true;
	return before.lastIndexOf('<') > before.lastIndexOf('>');
}

/** A line's block markers: a quote's `>`s, a heading's `#`s, a list item's
 *  marker and its task box. */
const BLOCK_LEAD = /^\s*(?:>\s*)*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/;
/** What may stand between a sentence's end and its first word. */
const OPENERS = `["'“‘(\\[*_/=~]*`;
const ENDS_SENTENCE = new RegExp(`[.!?…]["'”’)\\]*_/=~]*\\s+${OPENERS}$`);
const ONLY_OPENERS = new RegExp(`^${OPENERS}$`);

/**
 * Whether the word at `start` begins a sentence: first on its line (after
 * the line's block markers) with the line before blank, a block of its own
 * or ending a sentence — a hard-wrapped line goes on with the sentence — or
 * after a full stop, `?`, `!` or `…`.
 *
 * @param {string} text - the line's text
 * @param {number} start - the word's column
 * @param {string} [previous] - the line before ('' for none)
 */
export function startsSentence(text, start, previous = '') {
	const before = text.slice(0, start);
	const lead = BLOCK_LEAD.exec(before)[0];
	const rest = before.slice(lead.length);
	if (!ONLY_OPENERS.test(rest)) return ENDS_SENTENCE.test(rest);
	// First on its line: a heading's or a list item's first word starts one;
	// a plain line (or a quote's) goes on from the line before, unless that
	// is blank, ends a sentence, or is a block a paragraph cannot continue.
	if (/[^\s>]/.test(lead)) return true;
	const prev = previous.replace(/^\s*(?:>\s*)*/, '').trimEnd();
	return prev === '' || /[.!?…:]["'”’)\]*_/=~]*$/.test(prev)
		|| /^(?:#{1,6}\s|\||```|~~~|@begin\(|@end\(|---|\*\*\*|___)/.test(prev);
}

/** Whether `b` is `a` with one letter changed, added or taken away, or two
 *  neighbouring letters swapped (case ignored). */
export function oneEditApart(a, b) {
	a = a.toLowerCase(); b = b.toLowerCase();
	if (a === b || Math.abs(a.length - b.length) > 1) return false;
	let i = 0;
	while (i < a.length && i < b.length && a[i] === b[i]) i++;
	if (a.length === b.length) {
		if (a.slice(i + 1) === b.slice(i + 1)) return true;
		return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
	}
	const [long, short] = a.length > b.length ? [a, b] : [b, a];
	return long.slice(i + 1) === short.slice(i);
}

/** A near miss autocorrect may fix: one edit apart, the first letter kept
 *  unless the first two letters are the pair swapped. */
export function nearMiss(word, suggestion) {
	if (!oneEditApart(word, suggestion)) return false;
	const a = word.toLowerCase(), b = suggestion.toLowerCase();
	return a[0] === b[0] || (a[0] === b[1] && a[1] === b[0] && a.slice(2) === b.slice(2));
}

/** The suggestion in the word's case: a capitalised word's first letter
 *  capitalised; a suggestion's own capitals (a name) kept. */
export function matchCase(word, suggestion) {
	if (CAPITALISED.test(word) && !/\p{Lu}/u.test(suggestion[0])) {
		return suggestion[0].toLocaleUpperCase() + suggestion.slice(1);
	}
	return suggestion;
}

/**
 * What a finished word becomes, or null to leave it.
 *
 * @param {string} word
 * @param {{ misspelled: (w: string) => boolean, suggestions: (w: string) => string[],
 *   sentenceStart?: boolean, reverted?: Set<string> }} ask - the checker, where
 *   the word stands, and the words put back this session (lower case)
 * @returns {string|null}
 */
export function chooseCorrection(word, { misspelled, suggestions, sentenceStart = false, reverted }) {
	if (!WORD.test(word) || [...word].length < 3) return null;
	if (!LOWER.test(word) && !(CAPITALISED.test(word) && sentenceStart)) return null;
	if (reverted?.has(word.toLowerCase())) return null;
	if (!misspelled(word)) return null;
	const first = suggestions(word)?.[0];
	if (typeof first !== 'string' || !SUGGESTION.test(first) || !nearMiss(word, first)) return null;
	const out = matchCase(word, first);
	return out === word ? null : out;
}
