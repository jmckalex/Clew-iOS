// Clew — an Obsidian-style note app built on the jmarkdown engine.
// Copyright © 2026 J. McKenzie Alexander <jmckalex@gmail.com> · https://jmckalex.org
//
// This file is part of Clew, free software released under the GNU General
// Public License, version 3 or later. Clew is distributed in the hope that it
// will be useful, but WITHOUT ANY WARRANTY. See LICENSE at the repository
// root, or <https://www.gnu.org/licenses/>.
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Settings' pages for a host (clew-settings-view.js attaches each page's
// sections): their ids, names and the line saying what each holds. A host
// without a part of Clew (lib/host.js#hostLacks — the iPad has no LibreOffice,
// no terminal, no update check of Clew's own, no CJK font download) gets no
// page for it and no words about it: Office documents and Shell go, General's
// line no longer names the update check, Export & PDF's no longer the PDF
// viewer — whose groups the view leaves out the same way. Clew-iOS patched
// these into its build until 2026-12-02. Pure — tests/settings-pages.test.js.

/**
 * @param {{ lacks?: string[], mac?: boolean, device?: string, vaultName?: string }} host
 *   what the host lacks (HOST_PARTS' names), whether it is a Mac (the
 *   shell's key), what it calls itself ("this Mac", lib/device-name.js) and
 *   the open vault's name
 * @returns {{ id: string, label: string, intro: string, group?: string }[]}
 */
export function settingsPages({ lacks = [], mac = false, device = 'this device', vaultName = 'No vault open' } = {}) {
	const has = (part) => !lacks.includes(part);
	return [
		{ id: 'general', label: 'General', intro: has('updates')
			? 'How Clew looks and opens things, and whether it looks for updates.'
			: 'How Clew looks and opens things.' },
		{ id: 'editor', label: 'Editor', intro: 'Writing in source mode and live edit.' },
		{ id: 'live-edit', label: 'Live edit', intro: 'What live edit draws in place, and how much of the source it shows.' },
		{ id: 'reading', label: 'Reading', intro: 'Reading view and its PDF.' },
		{ id: 'export', label: 'Export & PDF', intro: has('pdf-fonts')
			? 'Exports to HTML, LaTeX and PDF, the TeX they use, and the PDF viewer.'
			: 'Exports to HTML, LaTeX and PDF, and the TeX they use.' },
		{ id: 'files', label: 'Files & Diary', intro: 'Where new attachments and templates go, and the diary.' },
		{ id: 'callouts', label: 'Callouts', intro: 'More kinds of callout than the built-in ones, for every vault or for this one.' },
		has('office') && { id: 'office', label: 'Office documents', intro: 'Word, Excel and PowerPoint documents, opened and edited in Clew.' },
		has('shell') && { id: 'shell', label: 'Shell', intro: `The shell panel (${mac ? '⌃`' : 'Ctrl+`'}).` },
		{ id: 'hotkeys', label: 'Hotkeys', intro: 'Every command and its keys.' },
		{ id: 'vault', label: vaultName, group: 'vault', intro: `This vault’s own settings, kept in it, and what ${device} lets it run.` },
		{ id: 'trusted-vaults', label: 'Trusted vaults', group: 'vault', intro: `Which vaults may run their own code on ${device}.` },
	].filter(Boolean);
}
