// Clew — an Obsidian-style note app built on the jmarkdown engine.
// Copyright © 2026 J. McKenzie Alexander <jmckalex@gmail.com> · https://jmckalex.org
//
// This file is part of Clew, free software released under the GNU General
// Public License, version 3 or later. Clew is distributed in the hope that it
// will be useful, but WITHOUT ANY WARRANTY. See LICENSE at the repository
// root, or <https://www.gnu.org/licenses/>.
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Which page of Settings is showing (the sidebar, the owner's ask
// 2026-11-29): the settings view reads it when drawn and keeps it as the
// user moves, and `actions.openSettings(page)` asks for one — the trust
// notice's "Trusted vaults…", an app's "can edit notes" indicator. Kept for
// this window across closing and opening the tab, and in the page's own
// storage across launches (a convenience: without it, General).

const KEY = 'clew.settingsPage';
const listeners = new Set();
let current = null;

function stored() {
	try { return globalThis.localStorage?.getItem(KEY) ?? null; } catch { return null; }
}

/** The page to show: the last one chosen, else null (the view's first). */
export function settingsPage() {
	return current ?? stored();
}

/** Remember `id` as the page showing. */
export function rememberSettingsPage(id) {
	current = id;
	try { globalThis.localStorage?.setItem(KEY, id); } catch { /* a convenience only */ }
}

/** Ask for `id`: remembered, and shown at once by an open settings view. */
export function requestSettingsPage(id) {
	rememberSettingsPage(id);
	for (const fn of listeners) fn(id);
}

/** An open settings view hears requests; returns the unsubscriber. */
export function onSettingsPageRequest(fn) {
	listeners.add(fn);
	return () => listeners.delete(fn);
}
