// Clew — an Obsidian-style note app built on the jmarkdown engine.
// Copyright © 2026 J. McKenzie Alexander <jmckalex@gmail.com> · https://jmckalex.org
//
// This file is part of Clew, free software released under the GNU General
// Public License, version 3 or later. Clew is distributed in the hope that it
// will be useful, but WITHOUT ANY WARRANTY. See LICENSE at the repository
// root, or <https://www.gnu.org/licenses/>.
//
// SPDX-License-Identifier: GPL-3.0-or-later

// What Settings → Editor → "Check spelling" says under its switch: whose
// checker marks the words, where its languages are chosen, how a marked
// word's suggestions are reached — the host's, so the host says which it is.
// So does "Correct spelling automatically": Clew's own corrector on a
// desktop, the keyboard's on the iPad (the owner's "(A) Show it, off",
// 2026-12-01).
// An iPad's web view reports its platform as "MacIntel", so the platform
// alone named macOS's System Settings and its right-click menu there:
// lib/host.js#touchFirst tells the iPad apart (Clew-iOS patched this hint in
// its build until 2026-12-02; the autocorrect hint too, item (d)). Pure —
// tests/spell-hint.test.js.

const NOT_CHECKED = 'Code, maths, citations, link targets, directives and the front matter are not checked.';

/**
 * @param {{ touchFirst: boolean, mac: boolean }} host - a touch-first host
 *   (the iPad), else a Mac or not
 * @returns {string}
 */
export function spellHint({ touchFirst, mac }) {
	if (touchFirst) {
		// iPadOS's checker draws its own suggestions; how they are reached is
		// the device's to show, so the hint does not say.
		return `iPadOS’s own spell checker, in the languages of your keyboards. ${NOT_CHECKED}`;
	}
	if (mac) {
		return 'macOS’s own spell checker, in the languages chosen in System Settings → Keyboard → Text Input. '
			+ `Right-click a marked word for suggestions or Learn Spelling. ${NOT_CHECKED}`;
	}
	return `Right-click a marked word for suggestions or Add to Dictionary. ${NOT_CHECKED} `
		+ 'The dictionaries are downloaded from Google’s servers the first time a language is used; nothing you type is sent.';
}

/**
 * What "Correct spelling automatically" says under its switch: what Clew's
 * corrector does (editor/autocorrect.js), with the desktop's keys and its
 * checker's menu — or, on a touch-first host, what the KEYBOARD does, which
 * Clew only switches on: its traits are the whole editor's, so the ranges
 * that keep Clew's corrector out of code and maths cannot reach it.
 *
 * @param {{ touchFirst: boolean, mac: boolean }} host
 * @returns {string}
 */
export function autocorrectHint({ touchFirst, mac }) {
	if (touchFirst) {
		return 'Lets the keyboard correct a word as you finish it, as it does elsewhere on '
			+ 'the iPad (with Auto-Correction on in Settings → General → Keyboard). The keyboard may correct inside '
			+ 'code and maths too. Off, what you type in a note stays as typed. Needs Check spelling.';
	}
	return 'As a word is finished — by the space or Enter after it, past any punctuation — '
		+ 'a near miss the spell checker marks (one letter wrong, missing or extra, or two swapped) becomes its '
		+ 'first suggestion. Never in code, maths, citations, links, file names or paths, nor a capitalised word '
		+ 'except at a sentence’s start. '
		+ `${mac ? '⌘' : 'Ctrl+'}Z undoes a correction; Backspace straight after one puts back what you typed, `
		+ `and that word is left alone for the rest of the session (${mac ? 'Learn Spelling' : 'Add to Dictionary'}, `
		+ 'on its right-click menu, keeps it for good). Needs Check spelling.';
}
