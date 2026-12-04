// One source of truth for the two things every path into the engine worker
// has to agree on: which vault files are TEXT (and so enter the vfs snapshot
// with their bytes), and the jmarkdown config the worker reads at import time.
//
// This module is deliberately free of the app — no bridge, no vfs, no DOM;
// its one import is a pure vendored module — so the Node-side harness
// (tools/render-note.mjs, and the test battery it backs) imports exactly
// what the app runs. Before this existed the harness carried its own
// hand-copied config, which silently went stale: the 0.8 sync added four
// engine extensions and the harness rendered notes without them, reporting
// green while callouts, dataview, bases and block refs did nothing.
//
// Mirrors vendor/clew/main/render-service.js #writeEngineConfig +
// #biblifyConfig (whose body is the vendored, pure
// shared/citation-files.js#vaultBiblify, imported here). Extension paths here are REGISTRY KEYS, not filesystem
// paths: the build patches the engine's dynamic-import loader to consult
// globalThis.__jmdExtensionRegistry, which src/worker/engine-worker.js fills
// with the pre-bundled modules. Adding an extension means editing BOTH.

import { vaultBiblify } from '../../vendor/clew/shared/citation-files.js';

// `excalidraw` (plain-JSON drawings) and `base` (Obsidian Bases) are text:
// without them a drawing or a base mirrors as a binary stub — unindexed,
// unrenderable, unwritable through the vfs. (`.excalidraw.md` is already
// covered by `md`.)
export const TEXT_EXT = /\.(md|jmd|bib|canvas|json|css|js|mjs|txt|csl|xml|yaml|yml|svg|html|gpx|geojson|tex|bibtex|org|csv|excalidraw|base)$/i;

export const isTextPath = (rel) => TEXT_EXT.test(rel);

// Those five CSL files (biblify-compile.js#BUNDLED_TEMPLATES reads them from
// '<Jmarkdown app directory>/csl/', i.e. /engine/csl/ in the worker's vfs).
// The build copies them to webroot/engine/csl/ and the render service
// snapshots them into every worker, alongside the templates.
export const ENGINE_CSL_FILES = [
	'chicago-author-date-16th-edition.xml',
	'australasian-journal-of-philosophy.xml',
	'the-british-journal-for-the-philosophy-of-science.xml',
	'econometrica.csl',
	'ergo.csl',
];

// Vault-wide bibliography (vault-settings `bibliography` +
// `bibliographyStyle`), resolved against the mirror root — the vault's
// .bib/.csl files are text, so the snapshot already carries them. Per-note
// `Bibliography:` metadata still wins: headers run after the config file.
// The decision is desktop's own (shared/citation-files.js#vaultBiblify,
// U3), which an export is handed too.
function biblifyConfig(vaultRoot, vaultOptions) {
	const biblify = vaultBiblify(vaultOptions, vaultRoot);
	return biblify ? { 'Biblify': biblify } : {};
}

/**
 * The generated `.jmarkdown/config.json` contents, as an object.
 *
 * `engineExtensions` are enabled vault plugins' engine surfaces —
 * "exportA, exportB from <vaultRoot>/.clew/plugins/<id>/<file>" strings.
 * Both callers compute them with vendor/clew/main/plugins.js
 * #engineExtensionEntries (the app over the aliased vfs-backed fs, the Node
 * harness over the real one) so manifest reading has one implementation;
 * they are parameters here because this module stays free of the app.
 * `noteCode` is whether a note may make the engine run code — the
 * device's trust in the vault (VaultTrust.swift), never the vault's own
 * setting. Off unless the caller says so, as desktop's render service
 * starts.
 * @param {{vaultRoot?: string, vaultOptions?: Record<string, any>,
 *          engineExtensions?: string[], noteCode?: boolean}} opts
 */
export function engineConfig({ vaultRoot = '/vault', vaultOptions = {}, engineExtensions = [], noteCode = false } = {}) {
	return {
		// "jmarkdown project" vaults (the book manuscript case) re-enable the
		// engine's own-line [[file.md]] inclusion in previews.
		'File inclusion': vaultOptions.jmarkdownProject === true,
		// Pandoc-style [@key] / @key citations. Off unless the vault asks: @ is
		// the engine's directive sigil, so with this on a bare @word that is
		// not a registered directive becomes a citation key.
		'Pandoc citations': vaultOptions.pandocCitations === true,
		'Header style': 'fenced',
		// A quote ends at its first line without `>`, and one with no blank
		// line between it and a paragraph belongs to that paragraph — the
		// text after it marked a continuation (jmarkdown 8ce758d; the owner's
		// choice 2026-11-28; render-service.js's line, Clew-app a2a0e7b). The
		// iPad's exports get it from export-config.js. Set here, before the
		// note's header: a note's own `Joined quotes: false` still wins. The
		// engine's own default too since jmarkdown 003f319 (Clew-app
		// 3557a93); render-service.js still sets it, and so does this.
		'Joined quotes': true,
		// Whether a note may make the engine run code: script blocks,
		// Math.…(…) and calc(…) in prose, math.…(, Mathematica, and the
		// Load …/Extension … header keys. Off, each is refused by name in
		// place (jmarkdown note-code.js) — the interim guard, desktop's
		// render-service.js#writeEngineConfig word for word.
		'Run note code': noteCode === true,
		'Template': '/engine/clew-template.html',
		'Extensions': [
			// wikiembedImage (Clew-app 1406ffc): an image embedded within a line,
			// `![[a.png]] ![[b.png]]`, drawn in place, as live edit and an
			// export draw it; before, the first showed as "!" and a link.
			'wikiembed, wikiembedImage, wikilink from /engine-assets/wikilinks.js',
			'mermaidFence, leafletFence from /engine-assets/obsidian-fences.js',
			// TikZ, MetaPost, LaTeX and plain TeX typeset by mp-tikz-wasm in the
			// preview document (vendor/clew/engine/figures.js): the four fences
			// and the :::TiKZ directive. Listed here, i.e. loaded after the
			// engine's own rules, which is what lets the directive win.
			'tikzFence, metapostFence, latexFence, texFence, tikzDirective from /engine-assets/figures.js',
			'queryFence, tasksFence, kanbanFence from /engine-assets/query-fences.js',
			// (```tabbing and @begin(tabbing) are the ENGINE's since jmarkdown
			// 4ab3d6a; preview-client/tabbing.js lays them out with the
			// engine's own layoutTabbing.)
			'tableBeforeAnchor, blockAnchorLine, blockAnchor from /engine-assets/block-refs.js',
			// Obsidian's Dataview, for vaults that arrive carrying it.
			'dataviewFence, dataviewJsFence, dataviewInline from /engine-assets/dataview.js',
			// Obsidian Bases. The `![[X.base]]` embed path lives in
			// wikilinks.js; this registers the inline ```base fence.
			'baseFence from /engine-assets/bases.js',
			// The Admonition plugin's ```ad-* fences (pre-callout vaults),
			// mapped onto callout tokens so the engine's callouts render them.
			'admonitionFence from /engine-assets/admonitions.js',
			// Meta Bind's INPUT[…]/VIEW[…] widgets — editable cells that
			// live in prose, on the same field-edit write path.
			'metaBindInline, metaBindFence from /engine-assets/meta-bind.js',
			// Obsidian's `%%…%%` comments, hidden — never inside code or maths
			// (Clew-app 42bb9c8, the owner's C1). Every export registers the
			// same two (export-config.js#EXPORT_EXTENSIONS, the export worker).
			'obsidianComment, obsidianInlineComment from /engine-assets/obsidian-comments.js',
			// (Callouts are the ENGINE's since jmarkdown a7de8c6 — callouts.js,
			// registered after its own GFM-alert rule; the shim hands it the
			// custom types through CLEW_CALLOUTS, engineEnv.)
			// After callouts (so it is offered first): a note whose
			// frontmatter declares `kanban-plugin` IS a board, and this
			// claims the whole body before any other rule can render it
			// as prose. Inert for every other note.
			'kanbanBoard from /engine-assets/kanban-board.js',
			// Enabled vault plugins' engine surfaces (custom syntax), named by
			// absolute vault path. The worker loads them from its vfs snapshot
			// (__jmdImportSource): they must be SELF-CONTAINED modules — a
			// blob/data import cannot resolve relative siblings, unlike
			// desktop's real-disk dynamic import.
			...engineExtensions,
		],
		// @begin(TiKZ) / @begin(metapost) are block ENVIRONMENTS: the engine
		// keys them by name and loads this line after its own registrations,
		// so these handlers replace the ones that shell out to a local TeX.
		// The engine's environment loader goes through the same patched
		// __jmdImport as Extensions, so the registry answers this key too.
		'Environments': [
			'TiKZ, metapost from /engine-assets/figures.js',
			// @reveal[…] — a presentation in an iframe. One registry entry
			// serves the inline, block and @begin forms (reveal-embed.js).
			'reveal from /engine-assets/reveal-embed.js',
			// @app[…] — an app in a note (app-embed.js marks the place; the
			// shim resolves it as the document is served).
			'app from /engine-assets/app-embed.js',
			// @begin(clew-only) — Clew's own views only: drawn in reading view
			// and live edit inside a `.clew-only` box that preview.css hides
			// from print, so the reading-view PDF, a book's print and a batch's
			// PDFs leave it out (Clew-app c37ce1c). A bare path, as upstream's
			// render-service.js: its default export, by name. Every export
			// registers its own (src/export/export-worker.js), and the HTML
			// share removes the box (html-share.js).
			'/engine-assets/clew-only.js',
		],
		...biblifyConfig(vaultRoot, vaultOptions),
		'MathJax': { 'src': '/__clew_assets__/mathjax/tex-svg.js' },
		'Mermaid': '/__clew_assets__/mermaid/mermaid.min.js',
		'Fontawesome': '/__clew_assets__/fontawesome/all.min.js',
		'Highlight src': '/__clew_assets__/highlight/atom-one-dark.min.css',
	};
}

/**
 * The env every engine worker spawns with. `CLEW_DATAVIEW_JS` is safe as
 * spawn-time env because reconfigure() discards the warm standby whenever
 * vault options or the session's access change. `access` is the session's
 * effective access ({trusted, plugins, dataviewJs}: desktop's
 * vault-trust.js#effectiveAccess), never the vault's own settings.
 *
 * `globalTexFragments` is the app-level `texFragments` setting (the
 * vault's own list rides in `vaultOptions`).
 *
 * `noteFonts` is the face → file map behind `font=note` figures
 * (vendor/clew/engine/figures.js#noteFontFaces reads it from
 * process.env.CLEW_NOTE_FONTS, upstream's own fallback for a worker with
 * no globals): the names must be exactly what the scheme handler serves
 * under __clew_assets__/notefonts/, because they land verbatim in the
 * figure's \setmainfont / \font lines. On iOS the bridge builds them from
 * CoreText (NoteFonts.swift); an empty map means fontspec's Latin Modern.
 */
export function engineEnv({
	vaultRoot = '/vault', sessionId = '', vaultOptions = {}, noteFonts = null, globalTexFragments = [],
	callouts = '', access = { trusted: false, plugins: [], dataviewJs: false },
} = {}) {
	return {
		CLEW_VAULT_ROOT: vaultRoot,
		// Where the vault ends (engine/vault-bounds.js): a restricted vault's
		// links are not followed out of it by the extensions. (Native never
		// mirrors a link leaving the vault anyway: VaultPaths.swift.)
		CLEW_VAULT_RESTRICTED: access?.trusted === true ? '' : '1',
		CLEW_SESSION_ID: sessionId ?? '',
		// ```dataviewjs runs only where the DEVICE enabled it, and only in a
		// trusted vault; 'restricted' makes the block's refusal say why
		// (engine/dataview.js) — desktop's render-service.js word for word.
		CLEW_DATAVIEW_JS: access?.dataviewJs === true ? '1' : (access?.trusted === true ? '' : 'restricted'),
		CLEW_NOTE_FONTS: noteFonts && Object.keys(noteFonts).length ? JSON.stringify(noteFonts) : '',
		// Named TeX fragments for `clew-fragments=` (engine/figures.js): both
		// scopes as they are stored, because engine/tex-fragments.js owns the
		// rule that a vault fragment shadows a global one — resolving it here
		// would be a second copy of that rule (upstream render-service.js,
		// verbatim). Editing either list reconfigures, which respawns the
		// standby so the env lands.
		CLEW_TEX_FRAGMENTS: JSON.stringify({
			global: Array.isArray(globalTexFragments) ? globalTexFragments : [],
			vault: Array.isArray(vaultOptions.texFragments) ? vaultOptions.texFragments : [],
		}),
		// Custom callout types, both scopes RESOLVED (the shim's calloutsEnv,
		// as desktop's callout-types.js): names, titles, colours and only the
		// icon paths they use; '' when none are defined. The worker applies
		// it at init (engine-worker.js).
		CLEW_CALLOUTS: callouts || '',
	};
}
