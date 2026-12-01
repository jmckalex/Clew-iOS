// Clew — an Obsidian-style note app built on the jmarkdown engine.
// Copyright © 2026 J. McKenzie Alexander <jmckalex@gmail.com> · https://jmckalex.org
//
// This file is part of Clew, free software released under the GNU General
// Public License, version 3 or later. Clew is distributed in the hope that it
// will be useful, but WITHOUT ANY WARRANTY. See LICENSE at the repository
// root, or <https://www.gnu.org/licenses/>.
//
// SPDX-License-Identifier: GPL-3.0-or-later

// <clew-settings-view>: a settings tab — a sidebar of pages (the owner's
// ask 2026-11-29: General, Editor, Live edit, Reading, Export & PDF, Files &
// Diary, Callouts, Office documents, Shell, Hotkeys; then this vault's page
// and Trusted vaults), each a title, a line saying what it holds, and its
// settings under headings; a search box over them all (settings-search.js);
// the hotkey editor records chords straight into settings overrides.
import { ClewElement } from '../base/clew-element.js';
import { settingsStore } from '../../state/settings-store.js';
import { vaultStore } from '../../state/vault-store.js';
import { vaultSettingsStore } from '../../state/vault-settings-store.js';
import { allCommands, chordOf, recordKeys } from '../../commands/registry.js';
import { debounce } from '../../lib/debounce.js';
import { invalidateNoteApiGate } from '../../note-api.js';
import { ipc, CH } from '../../ipc.js';
import { liveEmbeds } from '../../app-host.js';
import { createCodeEditor } from '../../editor/mini-editor.js';
import { fragmentKey } from '../../../engine/tex-fragments.js';
import { TOOLBAR_GROUPS } from '../../editor/toolbar/toolbar-spec.js';
import { calloutsSection } from './settings-callouts.js';
import { LATEX_ENGINE_SETTING } from '../../../shared/latex-engine-setting.js';
import { DEVICE } from '../../lib/device-name.js';
import { settingsPage, rememberSettingsPage, onSettingsPageRequest } from '../../settings-page.js';
import { searchTerms, matchesAll, matchRanges, searchUnits } from './settings-search.js';

const isMac = navigator.platform.startsWith('Mac');
/** The CSS highlight a settings search paints its words with (panels.css). */
const HIGHLIGHT = 'clew-settings-match';

export function prettyChord(chord) {
	return chord
		.replace('Ctrl', isMac ? '⌃' : 'Ctrl') // before Mod→Ctrl on non-mac
		.replace('Mod', isMac ? '⌘' : 'Ctrl')
		.replace('Alt', isMac ? '⌥' : 'Alt')
		.replace('Shift', '⇧')
		.replace('ArrowLeft', '←')
		.replace('ArrowRight', '→')
		.replace('ArrowUp', '↑')
		.replace('ArrowDown', '↓')
		.replaceAll('-', isMac ? '' : '+');
}

class ClewSettingsView extends ClewElement {
	#recordingId = null;
	#filter = '';
	/** Every mini editor on screen — this component destroys what it made. */
	#fragmentEditors = [];
	/** scope → { entries, refresh }, so each group can see the other's names. */
	#fragmentScopes = new Map();
	/** Settings → Callouts (settings-callouts.js), disposed with the DOM. */
	#callouts = null;
	/** The pages: { id, label, group?, intro, sections, el, item, count }. */
	#pages = [];
	/** The page showing (settings-page.js remembers it). */
	#page = null;
	/** What the search box holds, and the hotkeys' share of it. */
	#query = '';
	#hotkeyTerms = null;
	#searchInput = null;
	#main = null;
	#scroll = null;

	subscribe() {
		// A page asked for (actions.openSettings(page)) while this is open.
		this.listen({ on: (_event, fn) => onSettingsPageRequest(fn) }, 'request', (id) => this.#show(id));
		this.listen(settingsStore, 'settings-changed', () => {
			// Re-render only when not mid-edit in a text field.
			if (!this.contains(document.activeElement) || this.#recordingId) return;
		});
	}

	render() {
		// A re-render replaces the DOM wholesale; the mini editors in it are
		// this component's to free (mini-editor.js is not the pool).
		this.#dropFragmentEditors();
		this.classList.add('settings-view');
		this.replaceChildren();
		const mod = isMac ? '⌘' : 'Ctrl+';
		const general = [
			this.#group('Appearance', [
				this.#selectRow('Theme', 'theme', [['dark', 'Dark'], ['light', 'Light']]),
			]),
			this.#group('Opening', [
				this.#selectRow('New note tabs open in', 'newTabMode',
					[['source', 'Source mode'], ['live', 'Live edit'], ['reading', 'Reading mode']]),
				this.#selectRow('Explorer click opens files', 'explorerOpenMode',
					[['new-tab', 'In a new tab'], ['replace', 'In the current tab (Obsidian-style)']]),
			]),
			this.#group('Updates', [
				this.#selectRow('Check for updates once a day', 'updateCheck', [['on', 'On'], ['off', 'Off']]),
				this.#hint('Clew asks clew-app.com whether a newer version exists and, if so, says so, '
					+ 'with a link to download it. Nothing is sent but the request itself, and nothing '
					+ 'is installed for you. Help → Check for Updates… asks at any time.'),
			]),
		];
		const editor = [
			this.#group('Text', [
				this.#numberRow('Editor font size (px)', 'editorFontSize', 16, 10, 28),
				this.#numberRow('Editor line width (em)', 'editorLineWidth', 44, 20, 120),
				this.#numberRow('Fill column (hard-wrap)', 'fillColumn', 72, 40, 120),
				this.#checkRow('Auto-fill while typing', 'autoFill'),
			]),
			this.#group('Spelling', this.#spellRows()),
			this.#group('Links', [
				this.#selectRow('Link previews on hover', 'linkPreview',
					[['hover', 'Always'], ['mod', isMac ? 'With ⌘ held' : 'With Ctrl held'], ['off', 'Off']]),
				this.#selectRow('Links followed from a link preview open', 'linkPreviewOpens',
					[['new-tab', 'In a new tab'], ['this-tab', 'In the current tab']]),
				this.#hint(`Its Open button, its “No note called …” card, and a link clicked inside it. `
					+ `${isMac ? '⌘' : 'Ctrl'}-click does the other; a PDF opens as a PDF link does.`),
			]),
			this.#group('Maths and diagrams', [
				this.#selectRow('Live preview of maths and diagrams while editing', 'previewPane',
					[['on', 'On'], ['off', 'Off']]),
			]),
			this.#group('Toolbar', [
				this.#selectRow('Show the toolbar', 'editorToolbar',
					[['live', 'In live edit'], ['always', 'In live edit and source mode'], ['never', 'Never']]),
				this.#checkRow('Selection bubble over selected text', 'selectionBubble'),
				this.#checkRow('// menu: type // for the Format menu', 'slashCommands'),
				this.#toolbarGroupsRow(),
			]),
		];
		const liveEdit = [this.#group(null, [
			this.#selectRow(`${mod}E returns from reading mode to`, 'defaultEditMode',
				[['source', 'Source mode'], ['live', 'Live edit']]),
			this.#selectRow('Reveal syntax for', 'liveReveal',
				[['construct', 'The construct under the cursor'], ['line', 'The whole line']]),
			this.#checkRow('Typeset math in place', 'liveRenderMath'),
			this.#checkRow('Render diagram and query fences in place', 'liveRenderFences'),
			this.#checkRow('Render embeds and media in place', 'liveRenderEmbeds'),
			this.#numberRow('Rendered blocks kept alive (advanced)', 'liveFrameCap', 16, 4, 64),
		])];
		const reading = [this.#group(null, [
			this.#selectRow('Paragraphs', 'readingParagraphs',
				[['spaced', 'Spaced'], ['indented', 'Indented (book style)']]),
			this.#hint('How paragraphs are set apart in reading view, its PDF and live edit: by a line of space, '
				+ 'or, as in a book, by indenting each new one — the first after a heading, a list or another block not.'),
			this.#selectRow('Footnotes in the margin (sidenotes)', 'sidenotes',
				[['auto', 'When the pane is wide enough'], ['on', 'Always'], ['off', 'Never']]),
		])];
		const exports = [
			this.#group('PDF', [
				this.#selectRow('PDF paper size (reading-view export)', 'printPaperSize',
					[['a4', 'A4'], ['letter', 'US Letter'], ['legal', 'US Legal'], ['tabloid', 'Tabloid']]),
			]),
			this.#group('LaTeX', [
				this.#selectRow(LATEX_ENGINE_SETTING.label, 'latexEngine',
					[['auto', 'Automatic'], ['pdflatex', 'pdfLaTeX'], ['lualatex', 'LuaLaTeX'], ['xelatex', 'XeLaTeX']]),
				this.#hint('Automatic reads the exported document: one that loads fontspec, unicode-math, '
					+ 'polyglossia or Lua code (a \\setmainfont in your jmarkdown config, say) is compiled with '
					+ 'LuaLaTeX, anything else with pdfLaTeX. Choose an engine here for what that cannot see.'),
				this.#selectRow('Style of LaTeX and PDF via LaTeX exports', 'latexExportStyle',
					[['clew', 'Clew (EB Garamond)'], ['none', 'Your jmarkdown configuration only']]),
				this.#hint('Clew\'s style sets the document in EB Garamond with matching maths, 12pt on A4 '
					+ '(US Letter where your Mac\'s region uses it), with smart quotes and the language\'s '
					+ 'hyphenation — on top of your jmarkdown configuration, whose packages and macros still '
					+ 'apply; its fonts win over a font your configuration sets. A note\'s own header keys '
					+ '(Class options, Geometry, LaTeX preamble, …) win over the style. It needs LuaLaTeX or '
					+ 'XeLaTeX, so with pdfLaTeX chosen above it is left out; a TeX installation without the '
					+ 'EB Garamond fonts keeps its default face.'),
				this.#selectRow('TikZ and MetaPost figures in exports', 'exportFigureEngine',
					[['auto', 'Clew\'s built-in TeX'], ['external', 'Your TeX installation']]),
				this.#hint('For a note or book exported as HTML, LaTeX or PDF. Clew\'s built-in TeX is the '
					+ 'one the preview draws with, and needs no TeX installed; a figure it cannot draw — one '
					+ 'naming a font it cannot find, or needing a package it lacks (siunitx, for one) — goes '
					+ 'to your installation instead, and the export says so. In a vault '
					+ `${DEVICE} does not trust, HTML and LaTeX exports always draw figures with the built-in `
					+ 'TeX, and there is no PDF via LaTeX — it would run your TeX installation over the '
					+ 'vault\'s own TeX; the reading-view PDF needs no TeX.'),
			]),
			this.#texFragmentsSection(),
			this.#group('PDF viewer', [...this.#cjkFontRow()]),
		];
		const files = [
			this.#group('Files', [
				this.#textRow('Attachment folder', 'attachmentFolder', 'Attachments'),
				this.#textRow('Templates folder', 'templatesFolder', 'Templates'),
			]),
			this.#group('Diary', [
				this.#selectRow('Mode', 'diaryMode',
					[['files', 'One note per day'], ['log', 'Single log note']]),
				this.#textRow('Log note (log mode)', 'diaryLogFile', 'Diary.md'),
				this.#textRow('Folder (per-day mode)', 'dailyNoteFolder', 'Daily'),
				this.#textRow('Date format', 'dailyNoteFormat', 'YYYY-MM-DD'),
				this.#textRow('Template note (optional)', 'dailyNoteTemplate', ''),
			]),
		];
		this.#callouts = calloutsSection((title, rows) => this.#section(title, rows));
		const office = [this.#group(null, [...this.#officeEngineRow()])];
		const shell = [this.#group(null, [
			this.#textRow('Shell panel font', 'shellFont', 'e.g. MesloLGS NF — blank for the default'),
			this.#hint('A monospace family for the shell panel — your terminal\'s, say. Blank uses '
				+ 'Clew\'s monospace font. Prompt symbols (Powerline and Nerd Font glyphs) come from '
				+ 'the common Nerd Font and Powerline families, tried after the monospace face when '
				+ 'installed; name any other such font here.'),
		])];
		const vaultName = vaultStore.vault?.name ?? 'No vault open';
		this.#pages = [
			{ id: 'general', label: 'General', intro: 'How Clew looks and opens things, and whether it looks for updates.', sections: general },
			{ id: 'editor', label: 'Editor', intro: 'Writing in source mode and live edit.', sections: editor },
			{ id: 'live-edit', label: 'Live edit', intro: 'What live edit draws in place, and how much of the source it shows.', sections: liveEdit },
			{ id: 'reading', label: 'Reading', intro: 'Reading view and its PDF.', sections: reading },
			{ id: 'export', label: 'Export & PDF', intro: 'Exports to HTML, LaTeX and PDF, the TeX they use, and the PDF viewer.', sections: exports },
			{ id: 'files', label: 'Files & Diary', intro: 'Where new attachments and templates go, and the diary.', sections: files },
			{ id: 'callouts', label: 'Callouts', intro: 'More kinds of callout than the built-in ones, for every vault or for this one.', sections: [this.#callouts.element] },
			{ id: 'office', label: 'Office documents', intro: 'Word, Excel and PowerPoint documents, opened and edited in Clew.', sections: office },
			{ id: 'shell', label: 'Shell', intro: `The shell panel (${isMac ? '⌃`' : 'Ctrl+`'}).`, sections: shell },
			{ id: 'hotkeys', label: 'Hotkeys', intro: 'Every command and its keys.', sections: [this.#hotkeysSection()] },
			{ id: 'vault', label: vaultName, group: 'vault', intro: `This vault’s own settings, kept in it, and what ${DEVICE} lets it run.`, sections: [this.#vaultSection()] },
			{ id: 'trusted-vaults', label: 'Trusted vaults', group: 'vault', intro: `Which vaults may run their own code on ${DEVICE}.`, sections: [this.#trustedVaultsSection()] },
		];

		const nav = document.createElement('nav');
		nav.className = 'settings-nav';
		nav.setAttribute('aria-label', 'Settings');
		const search = document.createElement('div');
		search.className = 'settings-search';
		search.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">'
			+ '<circle cx="7" cy="7" r="5"/><path d="M11 11l3.5 3.5"/></svg>';
		const input = document.createElement('input');
		input.type = 'search';
		input.placeholder = 'Search settings';
		input.spellcheck = false;
		input.setAttribute('aria-label', 'Search settings');
		input.value = this.#query;
		input.addEventListener('input', () => this.#search(input.value));
		input.addEventListener('keydown', (e) => {
			e.stopPropagation();
			if (e.key === 'Escape' && input.value) { e.preventDefault(); input.value = ''; this.#search(''); }
		});
		search.append(input);
		nav.append(search);
		this.#searchInput = input;
		const main = document.createElement('div');
		main.className = 'settings-main';
		const scroll = document.createElement('div');
		scroll.className = 'settings-scroll';
		main.append(scroll);
		this.#main = main;
		this.#scroll = scroll;
		const results = document.createElement('h1');
		results.className = 'settings-results-title';
		const none = document.createElement('p');
		none.className = 'settings-no-results';
		scroll.append(results, none);
		let groupLabel = null;
		for (const page of this.#pages) {
			const heading = page.group === 'vault' ? 'This vault' : 'Clew';
			if (heading !== groupLabel) {
				const h = document.createElement('div');
				h.className = 'settings-nav-group';
				h.textContent = heading;
				nav.append(h);
				groupLabel = heading;
			}
			const item = document.createElement('button');
			item.type = 'button';
			item.className = 'settings-nav-item';
			item.dataset.page = page.id;
			const name = document.createElement('span');
			name.className = 'settings-nav-label';
			name.textContent = page.label;
			const count = document.createElement('span');
			count.className = 'settings-nav-count';
			item.append(name, count);
			item.addEventListener('click', () => {
				if (this.#query) { input.value = ''; this.#search(''); }
				this.#show(page.id);
			});
			nav.append(item);
			page.item = item;
			page.count = count;
			const el = document.createElement('div');
			el.className = 'settings-page';
			el.dataset.page = page.id;
			const title = document.createElement('h1');
			title.className = 'settings-page-title';
			title.textContent = page.label;
			const intro = document.createElement('p');
			intro.className = 'settings-page-intro';
			intro.textContent = page.intro;
			el.append(title, intro);
			for (const section of page.sections) {
				// A section whose heading is the page's own (Callouts, Hotkeys,
				// the vault's, Trusted vaults) shows none; in a search its crumb
				// is the page's name alone.
				const h2 = section.querySelector(':scope > h2');
				const group = h2 && page.sections.length > 1 ? h2.textContent : '';
				if (h2 && !group) h2.classList.add('settings-heading-page');
				const crumb = document.createElement('p');
				crumb.className = 'settings-crumb';
				crumb.innerHTML = '<b></b>';
				crumb.firstChild.textContent = page.label;
				if (group) crumb.append(` › ${group}`);
				section.prepend(crumb);
				section.dataset.group = group;
				el.append(section);
			}
			page.el = el;
			scroll.append(el);
		}
		this.append(nav, main);
		const wanted = this.#page ?? settingsPage();
		this.#activate(this.#pages.some((p) => p.id === wanted) ? wanted : this.#pages[0].id);
		if (this.#query) this.#search(this.#query);
	}

	/** A group of rows under a heading (none for a page of one group). */
	#group(title, rows) {
		if (title) return this.#section(title, rows);
		const section = document.createElement('section');
		section.className = 'settings-section';
		section.append(...rows);
		return section;
	}

	/** Show page `id` (the sidebar, or a request — settings-page.js),
	 *  ending a search, from its top. */
	#show(id) {
		if (!this.#pages.some((p) => p.id === id)) return;
		if (this.#query && this.#searchInput) { this.#searchInput.value = ''; this.#search(''); }
		this.#activate(id);
		if (this.#main) this.#main.scrollTop = 0;
	}

	/** Mark page `id` as the one showing. */
	#activate(id) {
		const page = this.#pages.find((p) => p.id === id);
		if (!page) return;
		this.#page = id;
		rememberSettingsPage(id);
		for (const p of this.#pages) {
			p.el.classList.toggle('is-active', p === page);
			p.item.classList.toggle('is-active', p === page);
			if (p === page) p.item.setAttribute('aria-current', 'page');
			else p.item.removeAttribute('aria-current');
		}
	}

	/**
	 * Filter every page by the words typed (settings-search.js): a setting
	 * shows when its label, its value's names or its hints hold them all, a
	 * whole group when its heading or its page's name does; each shown group
	 * under "Page › Group", the sidebar counting each page's and dimming the
	 * rest, the words highlighted. Hotkeys are the commands whose names
	 * match. Empty: the page as it was.
	 */
	#search(query) {
		this.#query = query;
		const terms = searchTerms(query);
		const searching = terms.length > 0;
		this.classList.toggle('is-searching', searching);
		this.#hotkeyTerms = null;
		let total = 0;
		for (const page of this.#pages ?? []) {
			let n = 0;
			const pageHit = searching && matchesAll(page.label, terms);
			for (const section of page.sections) {
				if (!searching) continue;
				const groupHit = pageHit || matchesAll(section.dataset.group, terms);
				let shown = 0;
				if (section.dataset.search === 'hotkeys') {
					// The commands whose names hold the words (all of them when
					// the page's name does), and the list's own filter hidden.
					this.#hotkeyTerms = groupHit ? null : terms;
					this.#renderHotkeyList(section.querySelector('.hotkey-list'));
					shown = section.querySelectorAll('.hotkey-row').length;
					section.querySelector('.hotkey-filter')?.classList.toggle('search-miss', !groupHit);
				} else {
					const { lead, units } = searchUnits(section.children);
					for (const el of lead) el.classList.toggle('search-miss', !groupHit);
					for (const unit of units) {
						const hidden = unit[0].hidden;
						const hit = !hidden && (groupHit || matchesAll(unit.map((el) => el.textContent).join(' '), terms));
						for (const el of unit) el.classList.toggle('search-miss', !hit);
						if (hit) shown++;
					}
				}
				section.classList.toggle('search-miss', shown === 0);
				n += shown;
			}
			page.el.classList.toggle('search-miss', searching && n === 0);
			page.count.textContent = searching && n ? String(n) : '';
			page.item.classList.toggle('is-dim', searching && n === 0);
			total += n;
		}
		if (!searching) {
			const hotkeys = this.querySelector('.hotkey-list');
			if (hotkeys) this.#renderHotkeyList(hotkeys);
		}
		const title = this.querySelector('.settings-results-title');
		const none = this.querySelector('.settings-no-results');
		if (title) title.textContent = searching ? `Settings matching “${query.trim()}”` : '';
		if (none) {
			none.textContent = searching && !total ? 'No setting matches. Try fewer or shorter words.' : '';
			none.hidden = !(searching && !total);
		}
		this.#highlight(searching ? terms : []);
		if (this.#main) this.#main.scrollTop = 0;
	}

	/** The words, highlighted where a search shows them (the CSS Custom
	 *  Highlight API: no text of the settings is rewritten). */
	#highlight(terms) {
		const highlights = globalThis.CSS?.highlights;
		if (!highlights || typeof Highlight !== 'function') return;
		if (!terms.length || !this.#scroll) { highlights.delete(HIGHLIGHT); return; }
		const ranges = [];
		const walker = document.createTreeWalker(this.#scroll, NodeFilter.SHOW_TEXT, {
			acceptNode: (node) => {
				const el = node.parentElement;
				if (!el || el.closest('select, option, input, textarea, script, style, .cm-editor, .settings-results-title')) return NodeFilter.FILTER_REJECT;
				return el.closest('.search-miss') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
			},
		});
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			for (const [from, to] of matchRanges(node.data, terms)) {
				const range = document.createRange();
				range.setStart(node, from);
				range.setEnd(node, to);
				ranges.push(range);
			}
		}
		highlights.set(HIGHLIGHT, new Highlight(...ranges));
	}

	// ---- per-vault settings (.clew/vault-settings.json) --------------------

	#vaultSection() {
		const section = this.#section(`This vault (${vaultStore.vault?.name ?? '…'})`, []);
		section.append(...this.#trustRow());
		section.append(
			...this.#vaultToggle('jmarkdownProject',
				'jmarkdown project: render own-line [[file.md]] links as inclusions',
				'For vaults that are jmarkdown manuscripts (a book folder, say): '
				+ 'reading mode transcludes [[chapter.md]] lines the way the CLI does. '
				+ 'Own-line wikilinks stop being plain links while this is on. '
				+ 'Open previews re-render when toggled.'),
			...this.#vaultToggle('normalSyntax',
				'Standard Markdown syntax: disable the jmarkdown inline dialect',
				'By default the dialect means *strong*, **intense**, /italic/, '
				+ '==highlight==, ~strikethrough~, and TeX-style sub/superscripts. '
				+ 'With this on, the engine reverts those to normal Markdown '
				+ '(*italic*, **bold**, etc.) while keeping everything else — math, '
				+ 'citations, diagrams, theorems. Renders and exports both honor it. '
				+ 'The editor highlighting still assumes the dialect for now.'),
			...this.#vaultToggle('history',
				'Note history: keep snapshots of notes as they change',
				'Before a save displaces an existing note (or canvas), the old text '
				+ 'is copied into .clew/history/ — at most one snapshot per five '
				+ 'minutes of editing, capped per note at 40 versions and 60 days '
				+ '(the newest always survives). Browse and restore with "View note '
				+ 'history…" in the palette or the File menu; the snapshots are '
				+ 'plain files you could also recover by hand.',
				{ defaultOn: true }),
		);
		section.append(
			...this.#vaultTextRow('bibliography',
				'Bibliography file (vault-wide)',
				'refs.bib — a path from the vault root, or an absolute path',
				'Every note resolves \\cite commands against this BibTeX file, '
				+ 'with no per-note properties needed — in reading view and in '
				+ 'exports. A note\'s own Bibliography: property ADDS to it (where '
				+ 'both hold a key, the note\'s entry wins); "Bibliography mode: '
				+ 'replace" in a note uses its own alone. @bibliography blocks keep '
				+ 'their full jmarkdown behaviour (sections, scopes, styles). Clear '
				+ 'the field to turn vault-wide citations off.'),
			...this.#vaultTextRow('bibliographyStyle',
				'Bibliography style',
				'chicago (default) — a style name or a .csl file path',
				'Named styles ship with the engine: apa, chicago, harvard1, '
				+ 'vancouver, bjps, ajp, econometrica, ergo. Anything else is '
				+ 'read as a path to a custom CSL file (from the vault root, or '
				+ 'absolute). Notes can override with a Bibliography style: '
				+ 'property.',
				['apa', 'chicago', 'harvard1', 'vancouver', 'bjps', 'ajp', 'econometrica', 'ergo']),
			...this.#vaultTextRow('excalidrawFormat',
				'New Excalidraw drawings are saved as',
				'markdown — Obsidian\'s convention (default)',
				'Leave empty or set "markdown" for Obsidian\'s .excalidraw.md, which '
				+ 'is what a vault shared with Obsidian should contain: its plugin '
				+ 'only indexes markdown, so the wrapper is what gives a drawing '
				+ 'backlinks, tags and searchable text THERE. Set "json" for a plain '
				+ '.excalidraw, which is the honest extension for a vault Clew has to '
				+ 'itself. Clew reads and indexes both identically — it reads the '
				+ 'words out of the drawing itself — so the choice costs you nothing '
				+ 'here, only in Obsidian.',
				['markdown', 'json']),
			...this.#vaultToggle('pandocCitations',
				'Pandoc citations: read [@key] and @key as citations',
				'For vaults whose notes were written for pandoc — Zotero and '
				+ 'Better BibTeX export this style. [@key] becomes a parenthetical '
				+ 'citation, @key a textual one, [-@key] a bare year; they mix '
				+ 'freely with \\cite commands and resolve against the same '
				+ 'bibliography. Off by default because @ is jmarkdown\'s '
				+ 'directive sigil: with this on, a bare @word that is not a '
				+ 'registered directive is read as a citation key, so an email '
				+ 'address or an @mention in prose will change how it renders.'),
			...this.#vaultListRow('unindexed',
				'Listed but not indexed',
				'**/libs\n**/node_modules',
				'Folders here stay in the file explorer and open normally, but Clew '
				+ 'does not index or watch them: no backlinks, tags, search hits or '
				+ 'quick-switcher entries, and a change made by another program will '
				+ 'not refresh on its own. This is for the large folders that are not '
				+ 'notes — a presentation library, a build directory, a font pack. '
				+ 'One pattern per line: a path means that folder and everything under '
				+ 'it, * matches within one folder name, ** matches any depth — '
				+ 'prefer **/libs over */libs unless you really mean the top level only.'),
			...this.#vaultListRow('hidden',
				'Hidden entirely',
				'Archive/2019',
				'As if the folder were not in the vault at all: not listed, not opened, '
				+ 'not indexed, not watched, and not published by a website export. '
				+ 'Same pattern syntax. (.clew, .git, .obsidian, node_modules and '
				+ '.trash are always hidden, whatever these lists say.)'),
			...this.#vaultToggle('bibliographyPanel',
				'References panel: show the bibliography in the right sidebar',
				'Adds a Refs tab beside Links/Out/Tags showing the active note\'s '
				+ 'formatted references — even while the note is in source mode. '
				+ 'Notes never need an inline @bibliography block for it; authoring '
				+ 'one anyway still renders inline as usual.'),
		);
		// Plugins, then Apps — each in a place made now, so whichever list
		// answers first, the order on screen is this one.
		const plugins = document.createElement('div');
		plugins.className = 'settings-plugins';
		section.append(plugins);
		this.#pluginRows(plugins);
		// Apps, a subsection of its own: the refusal an app shows, the demo's
		// Flashcards and the guide all send the reader to "Settings → This
		// vault → Apps".
		const apps = document.createElement('div');
		apps.className = 'settings-apps';
		apps.dataset.settingsSubsection = 'apps';
		const subhead = document.createElement('h3');
		subhead.className = 'settings-subhead';
		subhead.textContent = 'Apps';
		apps.append(subhead);
		section.append(apps);
		this.#appRows(apps);
		return section;
	}

	/** Apps in notes (frame-bridge.md §9): every app this vault carries, what
	 *  this device lets it do, and Revoke — which forgets the app here, so its
	 *  frames reload and it asks again. */
	#appRows(section) {
		ipc.invoke(CH.APPS_LIST).then((apps) => {
			if (!apps?.length) {
				const none = document.createElement('p');
				none.className = 'settings-hint';
				none.textContent = 'No apps in this vault. An app is a folder holding clew-app.json, '
					+ 'embedded in a note with @app[folder].';
				section.append(none);
				return;
			}
			const heading = document.createElement('p');
			heading.className = 'settings-hint';
			heading.textContent = 'Apps in this vault (folders holding clew-app.json, embedded with '
				+ '@app[…]). Each runs on an origin of its own and reaches only what you allowed, on '
				+ 'this device.';
			section.append(heading);
			for (const app of apps) {
				const state = app.duplicate ? `refused: ${app.folders.length} folders say they are "${app.id}"`
					: app.missing ? 'no longer in the vault'
						: app.runDenied ? 'not allowed to run'
							: app.granted.length ? `allowed: ${app.granted.join(', ')}`
								: app.run ? 'allowed to run' : 'not asked yet';
				const revoke = document.createElement('button');
				revoke.className = 'hotkey-button';
				revoke.textContent = 'Revoke';
				revoke.disabled = !(app.granted.length || app.denied.length || app.run || app.runDenied);
				revoke.addEventListener('click', () => {
					revoke.disabled = true;
					ipc.invoke(CH.APP_REVOKE, { id: app.id }).catch(() => {});
				});
				// Its live embeds (§9): the notes it is open in now, in this window.
				const live = [...new Set(liveEmbeds().filter((e) => e.key === app.key).map((e) => (e.notePath ?? '?').replace(/\.(md|jmd)$/i, '')))];
				const row = this.#row(`${app.id} (${app.folders.join(', ') || '—'}) — ${state}${app.pinned ? ' · pinned to its approved code' : ''}${live.length ? ` · live in ${live.join(', ')}` : ''}`, revoke);
				row.dataset.appId = app.id;
				section.append(row);
			}
		}).catch(() => {});
	}

	/** Every plugin available here — this vault's (.clew/plugins/) and the
	 *  globally installed ones — each with its per-vault enable. */
	#pluginRows(section) {
		ipc.invoke(CH.PLUGINS_LIST).then(({ plugins, switchedOn, enabled, trusted, globalDir }) => {
			const heading = document.createElement('p');
			heading.className = 'settings-hint';
			heading.textContent = plugins.length
				? 'Plugins available here: this vault\'s own (.clew/plugins/) and '
					+ 'the ones installed globally, marked below. Installing is '
					+ 'global; enabling is per vault, on this device — a plugin is '
					+ 'arbitrary code, so enable only what you trust. This vault\'s own '
					+ 'plugins run only while the vault is trusted; your global ones '
					+ 'run wherever you enable them. Notes already open re-render; '
					+ 'reopen them if a preview plugin doesn\'t appear.'
				: 'No plugins found. A plugin is a folder with a manifest.json, '
					+ 'either in this vault\'s .clew/plugins/ or in the global '
					+ 'folder — install it once there and it is offered in every '
					+ 'vault, still off until you enable it here.';
			section.append(heading);
			// The global folder, and a way to reach it (it may not exist yet).
			const openButton = document.createElement('button');
			openButton.className = 'hotkey-button';
			openButton.textContent = 'Open global plugin folder';
			openButton.addEventListener('click', () => {
				ipc.invoke(CH.PLUGINS_REVEAL_GLOBAL).catch(() => {});
			});
			const folderRow = this.#row('Global plugins', openButton);
			folderRow.title = globalDir ?? '';
			section.append(folderRow);

			const onSet = new Set(switchedOn ?? enabled);
			for (const plugin of plugins) {
				const box = document.createElement('input');
				box.type = 'checkbox';
				const held = plugin.scope === 'vault' && !trusted;
				box.checked = onSet.has(plugin.id) && !held;
				box.disabled = held;
				const surfaces = Object.keys(plugin.surfaces).join(', ') || 'no surfaces';
				const where = plugin.scope === 'global' ? 'global' : 'this vault';
				const row = this.#row(
					`${plugin.name} (${plugin.version}) — ${surfaces} · ${where}${held ? ' · off while this vault is restricted' : ''}`, box);
				box.addEventListener('change', () => {
					if (box.checked) onSet.add(plugin.id);
					else onSet.delete(plugin.id);
					box.disabled = true;
					ipc.invoke(CH.VAULT_ACCESS_SET, { key: 'plugins', value: [...onSet] })
						.finally(() => { box.disabled = false; });
				});
				section.append(row);
				if (plugin.description) {
					const hint = document.createElement('p');
					hint.className = 'settings-hint';
					hint.textContent = plugin.description;
					section.append(hint);
				}
			}
		}).catch(() => {});
	}

	/**
	 * A per-vault list, one entry per line — the exclusion globs. A textarea
	 * rather than a text input because these are lists people grow, and
	 * because a glob with a comma in it should not have to be escaped.
	 */
	#vaultListRow(key, label, placeholder, hintText) {
		const box = document.createElement('textarea');
		box.className = 'settings-list-input';
		box.rows = 3;
		box.placeholder = placeholder;
		box.spellcheck = false;
		box.disabled = true;
		const row = this.#row(label, box);
		row.classList.add('settings-row-stacked');
		const hint = document.createElement('p');
		hint.className = 'settings-hint';
		hint.textContent = hintText;
		ipc.invoke(CH.VAULT_SETTINGS_GET).then((vaultSettings) => {
			const list = Array.isArray(vaultSettings?.[key]) ? vaultSettings[key] : [];
			box.value = list.join('\n');
			box.disabled = false;
		}).catch(() => {});
		// Long, because saving re-walks the vault: tree, watcher and index.
		const save = debounce(() => {
			const value = box.value.split('\n').map((line) => line.trim()).filter(Boolean);
			vaultSettingsStore.set(key, value).catch(() => {});
		}, 900);
		box.addEventListener('input', save);
		box.addEventListener('blur', () => save.flush());
		box.addEventListener('keydown', (e) => e.stopPropagation());
		return [row, hint];
	}

	#vaultTextRow(key, label, placeholder, hintText, suggestions = []) {
		const input = document.createElement('input');
		input.type = 'text';
		input.placeholder = placeholder;
		input.disabled = true;
		const row = this.#row(label, input);
		if (suggestions.length > 0) {
			const list = document.createElement('datalist');
			list.id = `vault-${key}-suggestions`;
			for (const value of suggestions) {
				const option = document.createElement('option');
				option.value = value;
				list.append(option);
			}
			input.setAttribute('list', list.id);
			row.append(list);
		}
		const hint = document.createElement('p');
		hint.className = 'settings-hint';
		hint.textContent = hintText;
		ipc.invoke(CH.VAULT_SETTINGS_GET).then((vaultSettings) => {
			input.value = typeof vaultSettings?.[key] === 'string' ? vaultSettings[key] : '';
			input.disabled = false;
		}).catch(() => {});
		const save = debounce(() => {
			vaultSettingsStore.set(key, input.value.trim()).catch(() => {});
		}, 500);
		input.addEventListener('input', save);
		input.addEventListener('blur', () => save.flush());
		input.addEventListener('keydown', (e) => e.stopPropagation());
		return [row, hint];
	}

	// Trust is this DEVICE's (main/vault-trust.js), not a vault setting, so it
	// has its own channel rather than #vaultToggle's vault-settings.json —
	// and so has every switch over what the vault's code may do (§4.6): the
	// device's enablement, gated by trust, with the vault's own ask beside it.
	#trustRow() {
		const box = document.createElement('input');
		box.type = 'checkbox';
		box.disabled = true;
		box.className = 'settings-trust-switch';
		const row = this.#row('Trusted on this device: this vault may run its code', box);
		const hint = document.createElement('p');
		hint.className = 'settings-hint';
		hint.textContent = 'A vault\'s code is its scripts (.clew/scripts), its own plugins, '
			+ 'the scripts in its notes (and the code a note can make the engine run — script '
			+ 'blocks, Mathematica, the Load … header keys), dataviewjs and the Note API. In a '
			+ 'vault this device has not trusted none of it runs, and what a note asked for is '
			+ 'refused by name where it stands; everything Clew itself does still works. Kept on '
			+ 'this device, never in the vault. Changing it reloads the window.';
		const sync = () => ipc.invoke(CH.VAULT_TRUST_GET).then((state) => {
			box.checked = state?.trusted === true;
			box.disabled = false;
		}).catch(() => {});
		sync();
		box.addEventListener('change', () => {
			box.disabled = true;
			ipc.invoke(CH.VAULT_TRUST_SET, { trusted: box.checked }).finally(sync);
		});
		return [row, hint,
			...this.#accessToggle('scripts', 'Vault scripts: run .clew/scripts in every note',
				'The vault\'s own scripts, loaded into every rendered note. On by default in a '
				+ 'trusted vault. Changing it reloads the window.'),
			...this.#accessToggle('noteApi', 'Note API: scripts in rendered notes may control Clew',
				'Gives <script> tags in reading mode a window.clew API: open notes, search, read '
				+ 'and write notes and frontmatter, run commands, and share state in clewdata.json '
				+ '(which travels with the vault). See the Note API guide note.'),
			...this.#accessToggle('dataviewJs', 'Run dataviewjs blocks in this vault',
				'Obsidian\'s ```dataviewjs blocks are JavaScript, not queries, so there is no way '
				+ 'to tell in advance what one will do. Clew gives those blocks a `dv` object over '
				+ 'its own index: dv.pages, dv.current, dv.table, dv.list, dv.taskList and dv.view '
				+ 'all work; dv.app, dv.io and dv.luxon say so by name. Plain ```dataview queries '
				+ 'always run and need no setting.'),
			...this.#accessToggle('network', 'Network: let this vault\'s scripts reach other hosts',
				'Off, a note\'s scripts cannot fetch from or post to another host (images, maps '
				+ 'and embedded pages still load) — what keeps a script you trusted from sending '
				+ 'your notes anywhere. Vaults this device knew before Clew asked about trust have '
				+ 'it on. Changing it reloads the window.'),
		];
	}

	/** One of the device's enablements for this vault (§4.6). Off and
	 *  disabled while the vault is restricted: trust gates every one. */
	#accessToggle(key, label, hintText) {
		const box = document.createElement('input');
		box.type = 'checkbox';
		box.disabled = true;
		box.dataset.access = key;
		const row = this.#row(label, box);
		const hint = document.createElement('p');
		hint.className = 'settings-hint';
		hint.textContent = hintText;
		const sync = () => ipc.invoke(CH.VAULT_ACCESS_GET).then((access) => {
			if (!access) return;
			box.checked = access.trusted && access.enable?.[key] === true;
			box.disabled = !access.trusted;
			const asked = access.requests?.[key] === true;
			row.title = access.trusted ? (asked ? 'This vault asks for it' : '') : 'Off while this vault is restricted on this device';
		}).catch(() => {});
		sync();
		box.addEventListener('change', () => {
			box.disabled = true;
			ipc.invoke(CH.VAULT_ACCESS_SET, { key, value: box.checked })
				.catch(() => {})
				.finally(() => {
					invalidateNoteApiGate();
					sync();
				});
		});
		return [row, hint];
	}

	// Every vault this device has decided about (§4.6): revoke, trust again,
	// or forget (its next open asks afresh). A vault open in a window goes
	// through that window, which reloads.
	#trustedVaultsSection() {
		const section = this.#section('Trusted vaults', []);
		const hint = document.createElement('p');
		hint.className = 'settings-hint';
		hint.textContent = 'Every vault this device has decided about. Trusted vaults run their own '
			+ 'code; restricted ones run none of it. Forgetting a vault makes its next opening a '
			+ 'first opening, which asks again when it contains code.';
		const list = document.createElement('div');
		list.className = 'settings-trusted-vaults';
		section.append(hint, list);
		const draw = (entries) => {
			list.replaceChildren();
			if (!entries?.length) {
				const none = document.createElement('p');
				none.className = 'settings-hint';
				none.textContent = 'No vault yet.';
				list.append(none);
				return;
			}
			for (const entry of entries) {
				const state = document.createElement('span');
				state.className = 'settings-trust-state';
				state.textContent = entry.trusted ? 'Trusted' : (entry.decided ? 'Restricted' : 'Not decided');
				const act = (label, action) => {
					const button = document.createElement('button');
					button.className = 'hotkey-button';
					button.textContent = label;
					button.addEventListener('click', () => {
						button.disabled = true;
						ipc.invoke(CH.TRUSTED_VAULTS_SET, { key: entry.key, action })
							.then((result) => draw(result?.list ?? entries))
							.catch(() => { button.disabled = false; });
					});
					return button;
				};
				const controls = document.createElement('span');
				controls.className = 'settings-trust-controls';
				controls.append(state,
					entry.trusted ? act('Revoke', 'revoke') : act('Trust', 'trust'),
					act('Forget', 'forget'));
				const row = this.#row(`${entry.name}${entry.open ? ' (open)' : ''}${entry.exists ? '' : ' — not on disk'}`, controls);
				row.title = entry.key;
				list.append(row);
			}
		};
		ipc.invoke(CH.TRUSTED_VAULTS_LIST).then(draw).catch(() => draw([]));
		return section;
	}

	#vaultToggle(key, label, hintText, { defaultOn = false } = {}) {
		const box = document.createElement('input');
		box.type = 'checkbox';
		box.disabled = true;
		const row = this.#row(label, box);
		const hint = document.createElement('p');
		hint.className = 'settings-hint';
		hint.textContent = hintText;
		ipc.invoke(CH.VAULT_SETTINGS_GET).then((vaultSettings) => {
			box.checked = defaultOn
				? vaultSettings?.[key] !== false
				: vaultSettings?.[key] === true;
			box.disabled = false;
		}).catch(() => {});
		box.addEventListener('change', () => {
			box.disabled = true;
			vaultSettingsStore.set(key, box.checked)
				.catch(() => {})
				.finally(() => {
					box.disabled = false;
					invalidateNoteApiGate();
				});
		});
		return [row, hint];
	}

	// ---- TeX fragments -----------------------------------------------------
	// Named preamble text a ```latex / ```tex / ```tikz block asks for by
	// name — `clew-fragments='math macros, colours'` — instead of carrying
	// its own copy (src/engine/figures.js#applyTexFragments).
	//
	// Two scopes, because both answers to "where should these live" are
	// right: the GLOBAL list is yours on this machine and offered in every
	// vault, THIS VAULT's list travels with the vault to another machine or
	// another person. A vault fragment SHADOWS a global one of the same
	// name — the plugins arrangement. engine/tex-fragments.js owns that rule
	// and the worker applies it; this view imports the same fragmentKey so
	// what it calls a clash is what the worker calls a shadow.

	#texFragmentsSection() {
		const section = this.#section('TeX fragments', []);
		const hint = document.createElement('p');
		hint.className = 'settings-hint';
		hint.textContent = 'Preamble text your figures can share. Name a fragment here, then '
			+ 'ask for it on a figure\'s first line — ```latex clew-fragments=\'math macros, '
			+ 'colours\' — and its text is inserted into that figure\'s preamble, after the '
			+ '\\documentclass Clew writes. Several names are separated by commas, and are '
			+ 'inserted in the order you list them. A name nothing here defines is refused by '
			+ 'name rather than typeset without it. Figures using a fragment re-typeset as '
			+ 'you edit it.';
		section.append(hint);
		section.append(this.#fragmentGroup('global'));
		if (vaultStore.vault) {
			section.append(this.#fragmentGroup('vault'));
		} else {
			const none = document.createElement('p');
			none.className = 'settings-hint';
			none.textContent = 'Open a vault to give it fragments of its own.';
			section.append(none);
		}
		return section;
	}

	/** Anything stored → the shape the rows edit. */
	#fragmentEntries(list) {
		return (Array.isArray(list) ? list : [])
			.filter((entry) => entry && typeof entry === 'object')
			.map((entry) => ({ name: String(entry.name ?? ''), text: String(entry.text ?? '') }));
	}

	/** Repaint every group's per-row notes (a rename in one scope changes the other's). */
	#refreshFragmentHints() {
		for (const group of this.#fragmentScopes.values()) group.refresh();
	}

	#fragmentGroup(scope) {
		const group = document.createElement('div');
		group.className = 'tex-fragment-group';
		const subhead = document.createElement('h3');
		subhead.className = 'settings-subhead';
		subhead.textContent = scope === 'global'
			? `Global — every vault on ${DEVICE}`
			: `This vault (${vaultStore.vault?.name ?? '…'}) — travels with the vault`;
		const list = document.createElement('div');
		list.className = 'tex-fragment-list';
		const add = document.createElement('button');
		add.className = 'hotkey-button';
		add.textContent = 'Add fragment';
		group.append(subhead, list, add);

		const entries = [];
		const rows = [];

		// Long, because every save respawns the render worker and re-renders
		// the previews using a fragment: a keystroke is not a change of mind.
		const persist = debounce(() => {
			const value = entries.map(({ name, text }) => ({ name, text }));
			if (scope === 'global') settingsStore.set('texFragments', value);
			else vaultSettingsStore.set('texFragments', value).catch(() => {});
		}, 900);

		const refresh = () => {
			const globalEntries = this.#fragmentScopes.get('global')?.entries
				?? this.#fragmentEntries(settingsStore.get('texFragments'));
			const shadowed = new Set(globalEntries.map((e) => fragmentKey(e.name)).filter(Boolean));
			const counts = new Map();
			for (const { entry } of rows) {
				const key = fragmentKey(entry.name);
				if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
			}
			for (const { entry, note } of rows) {
				const key = fragmentKey(entry.name);
				if (!key) note.textContent = 'Unnamed: a figure cannot ask for it yet.';
				// The attribute is a comma list, so a comma in a name makes the
				// fragment unaskable — better said here than discovered as a
				// refusal on a figure.
				else if (key.includes(',')) note.textContent = 'A comma in the name: a figure could not ask for this one.';
				else if (counts.get(key) > 1) note.textContent = 'Named twice here — the last row wins.';
				else if (scope === 'vault' && shadowed.has(key)) note.textContent = 'Shadows the global fragment of this name.';
				else note.textContent = '';
			}
		};
		this.#fragmentScopes.set(scope, { entries, refresh, persist });

		const addRow = (entry, { focus = false } = {}) => {
			const row = document.createElement('div');
			row.className = 'tex-fragment-row';
			const side = document.createElement('div');
			side.className = 'tex-fragment-side';
			const name = document.createElement('input');
			name.type = 'text';
			name.placeholder = 'math macros';
			name.value = entry.name;
			const note = document.createElement('p');
			note.className = 'tex-fragment-note';
			const del = document.createElement('button');
			del.className = 'tex-fragment-delete';
			del.textContent = 'Delete';
			side.append(name, note, del);

			const host = document.createElement('div');
			host.className = 'tex-fragment-editor';
			const editor = createCodeEditor({
				doc: entry.text,
				language: 'latex',
				placeholder: '\\usepackage{mathtools}\n\\newcommand{\\R}{\\mathbb{R}}',
				onChange: (text) => { entry.text = text; persist(); },
			});
			host.append(editor.dom);
			this.#fragmentEditors.push(editor);

			name.addEventListener('input', () => {
				entry.name = name.value;
				this.#refreshFragmentHints();
				persist();
			});
			name.addEventListener('blur', () => persist.flush());
			editor.view.dom.addEventListener('focusout', () => persist.flush());
			name.addEventListener('keydown', (e) => e.stopPropagation());

			// Two steps, because a settings row has no undo and a fragment
			// some note names is not something to lose to a stray click.
			let armed = null;
			const disarm = () => {
				clearTimeout(armed);
				armed = null;
				del.textContent = 'Delete';
				del.classList.remove('is-armed');
			};
			del.addEventListener('click', () => {
				if (!armed && (entry.name.trim() || editor.text().trim())) {
					del.textContent = 'Delete?';
					del.classList.add('is-armed');
					armed = setTimeout(disarm, 4000);
					return;
				}
				disarm();
				const at = entries.indexOf(entry);
				if (at >= 0) entries.splice(at, 1);
				const rowAt = rows.findIndex((r) => r.entry === entry);
				if (rowAt >= 0) rows.splice(rowAt, 1);
				this.#fragmentEditors = this.#fragmentEditors.filter((e) => e !== editor);
				editor.destroy();
				row.remove();
				this.#refreshFragmentHints();
				persist();
				persist.flush();
			});

			row.append(side, host);
			list.append(row);
			rows.push({ entry, note });
			if (focus) name.focus();
		};

		const load = (stored) => {
			entries.push(...this.#fragmentEntries(stored));
			for (const entry of entries) addRow(entry);
			this.#refreshFragmentHints();
		};
		if (scope === 'global') load(settingsStore.get('texFragments'));
		else ipc.invoke(CH.VAULT_SETTINGS_GET).then((vs) => load(vs?.texFragments)).catch(() => {});

		add.addEventListener('click', () => {
			const entry = { name: '', text: '' };
			entries.push(entry);
			addRow(entry, { focus: true });
			this.#refreshFragmentHints();
		});
		return group;
	}

	#section(title, rows) {
		const section = document.createElement('section');
		section.className = 'settings-section';
		const heading = document.createElement('h2');
		heading.textContent = title;
		section.append(heading, ...rows);
		return section;
	}

	/**
	 * The optional CJK font download. A PDF that uses Chinese, Japanese or
	 * Korean text without embedding its fonts needs the reader to supply them,
	 * and the four Noto packs are 139 MB — too much to put in every installer
	 * for the minority who need them, and not something to fetch from a CDN
	 * mid-render. So: an explicit, one-time, app-global download.
	 */
	#cjkFontRow() {
		const button = document.createElement('button');
		const hint = document.createElement('p');
		hint.className = 'settings-hint';

		const EXPLAIN = 'Downloaded once from the EmbedPDF font packages and kept locally — '
			+ 'nothing is fetched while you read. Only needed for PDFs that use CJK text '
			+ 'without embedding their own fonts.';
		const mb = (bytes) => `${Math.round(bytes / 1048576)} MB`;
		let polling = null;

		const paint = (status) => {
			const on = settingsStore.get('pdfCjkFonts') === true;
			if (status.downloading) {
				const p = status.progress ?? { done: 0, total: 0 };
				button.textContent = 'Downloading…';
				button.disabled = true;
				hint.textContent = `Downloading ${p.pack ?? ''} — file ${p.done} of ${p.total}. `
					+ 'You can leave this screen; it continues in the background.';
			} else if (status.installed) {
				button.textContent = on ? 'Remove' : 'Switch on';
				button.disabled = false;
				hint.textContent = (on
					? `Installed (${mb(status.bytesOnDisk)}). CJK PDFs can use them now. `
					: `Downloaded (${mb(status.bytesOnDisk)}) but switched off. `) + EXPLAIN;
			} else {
				button.textContent = `Download (${mb(status.totalBytes)})`;
				button.disabled = false;
				hint.textContent = 'Not downloaded — a CJK PDF that does not embed its fonts '
					+ 'may render blank. ' + EXPLAIN;
			}
			if (status.downloading && !polling) polling = setInterval(refresh, 700);
			if (!status.downloading && polling) { clearInterval(polling); polling = null; }
		};

		const refresh = () => ipc.invoke(CH.PDF_FONTS_STATUS).then(paint).catch(() => {});

		button.addEventListener('click', async () => {
			const status = await ipc.invoke(CH.PDF_FONTS_STATUS);
			if (status.installed && settingsStore.get('pdfCjkFonts') === true) {
				settingsStore.set('pdfCjkFonts', false);
				paint(await ipc.invoke(CH.PDF_FONTS_REMOVE));
				return;
			}
			settingsStore.set('pdfCjkFonts', true);
			if (status.installed) { refresh(); return; }
			button.disabled = true;
			button.textContent = 'Downloading…';
			polling ??= setInterval(refresh, 700);
			paint(await ipc.invoke(CH.PDF_FONTS_DOWNLOAD));
		});

		refresh();
		// Row + hint as siblings, the way the vault rows do it: .settings-row is
		// a two-column flex and a third child would squeeze the label to shreds.
		return [this.#row('Chinese, Japanese and Korean fonts', button), hint];
	}

	/**
	 * The LibreOffice engine download — the same shape as the CJK fonts:
	 * off the installer, fetched once by explicit choice, removable. The
	 * pin-verification story lives in src/main/zeta-assets.js.
	 */
	#officeEngineRow() {
		const button = document.createElement('button');
		const hint = document.createElement('p');
		hint.className = 'settings-hint';

		const EXPLAIN = 'Word, Excel and PowerPoint documents open and edit in tabs using '
			+ 'LibreOffice (ZetaOffice), downloaded once and verified against pinned '
			+ 'checksums — nothing is fetched while you work.';
		const mb = (bytes) => `${Math.round((bytes ?? 0) / 1048576)} MB`;
		let polling = null;

		const paint = (status) => {
			if (status.downloading) {
				const p = status.progress ?? {};
				button.textContent = 'Downloading…';
				button.disabled = true;
				hint.textContent = `Downloading ${p.file ?? ''} — ${mb(p.received)}`
					+ `${p.expected ? ` of ${mb(p.expected)}` : ''} (file ${Math.min(p.done + 1, p.total)} of ${p.total}). `
					+ 'You can leave this screen; it continues in the background.';
			} else if (status.installed) {
				button.textContent = status.managed ? 'Remove' : 'Installed';
				button.disabled = !status.managed; // dev tree: hand-installed
				hint.textContent = `Installed (${mb(status.bytesOnDisk)} on disk). ` + EXPLAIN;
			} else {
				button.textContent = `Download (${mb(status.wireBytes)})`;
				button.disabled = false;
				hint.textContent = (status.lastError
					? `The last download did not finish: ${status.lastError} `
					: 'Not downloaded — office documents show a download offer when opened. ') + EXPLAIN;
			}
			if (status.downloading && !polling) polling = setInterval(refresh, 700);
			if (!status.downloading && polling) { clearInterval(polling); polling = null; }
		};

		const refresh = () => ipc.invoke(CH.OFFICE_ENGINE_STATUS).then(paint).catch(() => {});

		button.addEventListener('click', async () => {
			const status = await ipc.invoke(CH.OFFICE_ENGINE_STATUS);
			if (status.installed && status.managed) {
				paint(await ipc.invoke(CH.OFFICE_ENGINE_REMOVE));
				return;
			}
			button.disabled = true;
			button.textContent = 'Downloading…';
			polling ??= setInterval(refresh, 700);
			paint(await ipc.invoke(CH.OFFICE_ENGINE_DOWNLOAD));
		});

		refresh();
		return [this.#row('LibreOffice engine', button), hint];
	}

	/**
	 * Spell checking (renderer/editor/spellcheck.js, main/spellcheck.js):
	 * the switch, and — where this host lets the dictionaries be chosen
	 * (Windows and Linux, SPELL_INFO's `chooseLanguages`) — their languages.
	 * A host that does not answer (or a Mac) shows the switch alone.
	 */
	#spellRows() {
		const mod = navigator.platform.startsWith('Mac');
		const hint = this.#hint(mod
			? 'macOS’s own spell checker, in the languages chosen in System Settings → Keyboard → Text Input. '
				+ 'Right-click a marked word for suggestions or Learn Spelling. Code, maths, citations, link targets, '
				+ 'directives and the front matter are not checked.'
			: 'Right-click a marked word for suggestions or Add to Dictionary. Code, maths, citations, link targets, '
				+ 'directives and the front matter are not checked. The dictionaries are downloaded from Google’s '
				+ 'servers the first time a language is used; nothing you type is sent.');
		const input = document.createElement('input');
		input.type = 'text';
		input.spellcheck = false;
		input.className = 'settings-spell-languages';
		const row = this.#row('Spelling languages', input);
		const languagesHint = this.#hint('');
		row.hidden = true;
		languagesHint.hidden = true;
		const show = (info) => {
			if (!info?.chooseLanguages || !this.isConnected) return;
			row.hidden = false;
			languagesHint.hidden = false;
			const chosen = settingsStore.get('spellcheckLanguages');
			input.value = Array.isArray(chosen) ? chosen.join(', ') : '';
			input.placeholder = info.fromSystem ? `${info.languages.join(', ')} (your system’s)` : '';
			languagesHint.textContent = (info.unknown.length ? `Not available: ${info.unknown.join(', ')}. ` : '')
				+ 'Language codes separated by commas; empty for your system’s language. Available: '
				+ `${info.available.join(', ')}.`;
		};
		const ask = () => ipc.invoke(CH.SPELL_INFO).then(show, () => {});
		input.addEventListener('change', () => {
			settingsStore.set('spellcheckLanguages', input.value.split(/[,\s]+/).filter(Boolean));
			ask();
		});
		ask();
		const autoHint = this.#hint('As a word is finished — by the space or Enter after it, past any punctuation — '
			+ 'a near miss the spell checker marks (one letter wrong, missing or extra, or two swapped) becomes its '
			+ 'first suggestion. Never in code, maths, citations, links, file names or paths, nor a capitalised word '
			+ 'except at a sentence’s start. '
			+ `${mod ? '⌘' : 'Ctrl+'}Z undoes a correction; Backspace straight after one puts back what you typed, `
			+ `and that word is left alone for the rest of the session (${mod ? 'Learn Spelling' : 'Add to Dictionary'}, `
			+ 'on its right-click menu, keeps it for good). Needs Check spelling.');
		return [this.#checkRow('Check spelling', 'spellcheck'), hint, row, languagesHint,
			this.#checkRow('Correct spelling automatically', 'autocorrect'), autoHint];
	}

	/** A settings-hint paragraph under the row before it. */
	#hint(text) {
		const hint = document.createElement('p');
		hint.className = 'settings-hint';
		hint.textContent = text;
		return hint;
	}

	#row(label, control) {
		const row = document.createElement('div');
		row.className = 'settings-row';
		const labelEl = document.createElement('label');
		labelEl.textContent = label;
		row.append(labelEl, control);
		return row;
	}

	#textRow(label, key, placeholder) {
		const input = document.createElement('input');
		input.type = 'text';
		input.placeholder = placeholder;
		input.value = settingsStore.get(key) ?? '';
		const save = debounce(() => settingsStore.set(key, input.value.trim()), 400);
		input.addEventListener('input', save);
		input.addEventListener('blur', () => save.flush());
		input.addEventListener('keydown', (e) => e.stopPropagation());
		return this.#row(label, input);
	}

	/** The toolbar's groups: shown or not, and their order (▲▼). (The mode
	 *  switch is in the tab strip, not the toolbar.) */
	#toolbarGroupsRow() {
		const wrap = document.createElement('div');
		wrap.className = 'settings-row settings-row-stacked toolbar-groups-setting';
		const all = TOOLBAR_GROUPS;
		const draw = () => {
			const saved = settingsStore.get('editorToolbarGroups');
			const order = Array.isArray(saved) ? saved.filter((id) => all.some((g) => g.id === id)) : all.map((g) => g.id);
			const hidden = all.filter((g) => !order.includes(g.id)).map((g) => g.id);
			const rows = [...order, ...hidden].map((id, i, list) => {
				const group = all.find((g) => g.id === id);
				const row = document.createElement('div');
				row.className = 'toolbar-group-row';
				row.dataset.group = id;
				const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: order.includes(id) });
				const name = Object.assign(document.createElement('span'), { textContent: group.label });
				const up = Object.assign(document.createElement('button'), { textContent: '▲', title: 'Move up', disabled: i === 0 });
				const down = Object.assign(document.createElement('button'), { textContent: '▼', title: 'Move down', disabled: i === list.length - 1 });
				const save = (next) => { settingsStore.set('editorToolbarGroups', next); draw(); };
				box.addEventListener('change', () => save(box.checked ? [...order, id] : order.filter((x) => x !== id)));
				const move = (d) => {
					const next = [...list];
					[next[i], next[i + d]] = [next[i + d], next[i]];
					save(next.filter((x) => order.includes(x)));
				};
				up.addEventListener('click', () => move(-1));
				down.addEventListener('click', () => move(1));
				row.append(box, name, up, down);
				return row;
			});
			const reset = Object.assign(document.createElement('button'), { textContent: 'Reset', className: 'toolbar-groups-reset' });
			reset.addEventListener('click', () => { settingsStore.set('editorToolbarGroups', null); draw(); });
			const label = Object.assign(document.createElement('div'), { className: 'settings-label', textContent: 'Groups, in order' });
			wrap.replaceChildren(label, ...rows, reset);
		};
		draw();
		return wrap;
	}

	#numberRow(label, key, fallback, min, max) {
		const input = document.createElement('input');
		input.type = 'number';
		input.min = min;
		input.max = max;
		input.value = settingsStore.get(key) ?? fallback;
		input.addEventListener('change', () => {
			const value = Math.max(min, Math.min(max, Number(input.value) || fallback));
			input.value = value;
			settingsStore.set(key, value);
		});
		input.addEventListener('keydown', (e) => e.stopPropagation());
		return this.#row(label, input);
	}

	#checkRow(label, key) {
		const box = document.createElement('input');
		box.type = 'checkbox';
		box.checked = settingsStore.get(key) === true;
		box.addEventListener('change', () => settingsStore.set(key, box.checked));
		return this.#row(label, box);
	}

	#selectRow(label, key, options) {
		const select = document.createElement('select');
		for (const [value, text] of options) {
			const option = document.createElement('option');
			option.value = value;
			option.textContent = text;
			select.append(option);
		}
		select.value = settingsStore.get(key) ?? options[0][0];
		select.addEventListener('change', () => settingsStore.set(key, select.value));
		return this.#row(label, select);
	}

	// ---- hotkeys ----------------------------------------------------------

	#hotkeysSection() {
		const section = document.createElement('section');
		section.className = 'settings-section';
		section.dataset.search = 'hotkeys';
		const heading = document.createElement('h2');
		heading.textContent = 'Hotkeys';
		const filter = document.createElement('input');
		filter.type = 'text';
		filter.className = 'hotkey-filter';
		filter.placeholder = 'Filter commands…';
		filter.value = this.#filter;
		filter.addEventListener('keydown', (e) => e.stopPropagation());
		const list = document.createElement('div');
		list.className = 'hotkey-list';
		filter.addEventListener('input', () => {
			this.#filter = filter.value;
			this.#renderHotkeyList(list);
		});
		section.append(heading, filter, list);
		this.#renderHotkeyList(list);
		return section;
	}

	#chordsFor(command, overrides) {
		return overrides[command.id] ?? command.hotkeys ?? [];
	}

	#renderHotkeyList(list) {
		const overrides = settingsStore.get('hotkeys') ?? {};
		const commands = allCommands()
			.filter((c) => (this.#hotkeyTerms ? matchesAll(c.name, this.#hotkeyTerms)
				: !this.#filter || c.name.toLowerCase().includes(this.#filter.toLowerCase())))
			.sort((a, b) => a.name.localeCompare(b.name));

		// Conflicts: any chord claimed by more than one command's EFFECTIVE set.
		const claims = new Map();
		for (const command of allCommands()) {
			for (const chord of this.#chordsFor(command, overrides)) {
				claims.set(chord, (claims.get(chord) ?? 0) + 1);
			}
		}

		list.replaceChildren(...commands.map((command) => {
			const row = document.createElement('div');
			row.className = 'hotkey-row';

			const name = document.createElement('span');
			name.className = 'hotkey-name';
			name.textContent = command.name;

			const chords = document.createElement('span');
			chords.className = 'hotkey-chords';
			const effective = this.#chordsFor(command, overrides);
			if (this.#recordingId === command.id) {
				chords.textContent = 'Press a shortcut… (esc cancels)';
				chords.classList.add('is-recording');
			} else if (effective.length === 0) {
				chords.textContent = '—';
			} else {
				chords.replaceChildren(...effective.map((chord) => {
					const kbd = document.createElement('kbd');
					kbd.textContent = prettyChord(chord);
					if ((claims.get(chord) ?? 0) > 1) kbd.classList.add('is-conflict');
					return kbd;
				}));
			}
			if (command.id in overrides) chords.classList.add('is-custom');

			const setButton = document.createElement('button');
			setButton.className = 'hotkey-button';
			setButton.textContent = this.#recordingId === command.id ? 'Cancel' : 'Set';
			setButton.addEventListener('click', () => {
				if (this.#recordingId === command.id) this.#stopRecording(list);
				else this.#startRecording(command.id, list);
			});

			const resetButton = document.createElement('button');
			resetButton.className = 'hotkey-button';
			resetButton.textContent = 'Reset';
			resetButton.disabled = !(command.id in overrides);
			resetButton.addEventListener('click', () => {
				const next = { ...settingsStore.get('hotkeys') };
				delete next[command.id];
				settingsStore.set('hotkeys', next);
				this.#renderHotkeyList(list);
			});

			row.append(name, chords, setButton, resetButton);
			return row;
		}));
	}

	#recorderCleanup = null;

	#startRecording(commandId, list) {
		this.#stopRecording(list);
		this.#recordingId = commandId;
		const onKey = (event) => {
			event.preventDefault();
			event.stopPropagation();
			if (event.key === 'Escape') {
				this.#stopRecording(list);
				return;
			}
			const chord = chordOf(event);
			if (!chord || !chord.includes('-')) return; // wait for a full chord
			settingsStore.set('hotkeys', {
				...(settingsStore.get('hotkeys') ?? {}),
				[commandId]: [chord],
			});
			this.#stopRecording(list);
		};
		// Through the dispatcher, which hands it every key while recording —
		// a listener of our own would come second, after the command a bound
		// chord runs (registry.js#recordKeys).
		this.#recorderCleanup = recordKeys(onKey);
		this.#renderHotkeyList(list);
	}

	#stopRecording(list) {
		this.#recorderCleanup?.();
		this.#recorderCleanup = null;
		this.#recordingId = null;
		this.#renderHotkeyList(list);
	}

	cleanup() {
		this.#recorderCleanup?.();
		this.#dropFragmentEditors();
		globalThis.CSS?.highlights?.delete(HIGHLIGHT);
	}

	#dropFragmentEditors() {
		// A fragment edited in the last 900ms has a save pending; the tab
		// closing (or the vault changing) must not be what loses it.
		for (const group of this.#fragmentScopes.values()) group.persist.flush();
		this.#callouts?.dispose();
		this.#callouts = null;
		for (const editor of this.#fragmentEditors) editor.destroy();
		this.#fragmentEditors = [];
		this.#fragmentScopes.clear();
	}
}

customElements.define('clew-settings-view', ClewSettingsView);
