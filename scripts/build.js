// esbuild for the iOS web layer. Outputs into dist/ (staged into the Xcode
// app's WebRoot by scripts/stage-webroot.js):
//   dist/engine-worker.js   the jmarkdown engine, bundled for a Web Worker
//                           with Node-builtin shims (src/worker/shims/)
//   dist/renderer.js        the Clew renderer (vendor/clew/renderer) + the
//                           iOS platform shim providing window.clew
//   dist/preview-client/    client.js + api.js for rendered-note iframes
//   dist/index.html, styles/, engine assets — verbatim copies
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ENGINE_CSL_FILES } from '../src/shim/engine-config.js';
import { engineDepsProblem, ENGINE_DIR, ENGINE_MODULES } from './engine-deps.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dist = path.join(root, 'dist');
const shims = path.join(root, 'src', 'worker', 'shims');

const builtinAlias = {};
for (const [mod, file] of Object.entries({
	fs: 'fs.js', path: 'path.js', url: 'url.js', crypto: 'crypto.js',
	child_process: 'child_process.js', module: 'module.js', vm: 'vm.js',
	os: 'os.js', stream: 'stream.js', events: 'events.js', http: 'http.js',
	'fs/promises': 'fs-promises.js', process: 'process.js', util: 'util.js',
	perf_hooks: 'perf_hooks.js',
})) {
	builtinAlias[mod] = path.join(shims, file);
	builtinAlias[`node:${mod}`] = path.join(shims, file);
}

// Vendored files are patched by exact-string replacement; upstream syncs can
// change those lines. A patch that no longer matches must FAIL the build
// (silent no-ops resurrect the bugs the patches fix).
const patched = (file, source, find, replacement) => {
	if (!source.includes(find)) {
		throw new Error(`[build] patch no longer matches ${file}:\n  expected to find: ${find.slice(0, 90)}…\n  Upstream changed this line — update the patch in scripts/build.js.`);
	}
	return source.replace(find, replacement);
};

// Settings in a narrow pane (the owner's Q1 answer, "(B) Adapt", 2026-12-01):
// below 600 px of the view's own width, the list of pages and then a page
// under "‹ Settings" (src/shim/settings-narrow.js, the look in
// src/ios/styles/ios.css). Five calls into upstream's view: its width watched
// while connected; the Back button and the state after every render; a page
// shown; a page tapped while a search has hits on it (its results, the
// search kept); a search's "no match" said in the list. Exported for
// tests/settings-narrow.test.js. Upstream candidate: the view adapts itself.
export function narrowSettingsPatch(src) {
	const narrow = JSON.stringify(path.join(root, 'src', 'shim', 'settings-narrow.js'));
	src = patched('clew-settings-view.js', src,
		"import { searchTerms, matchesAll, matchRanges, searchUnits } from './settings-search.js';\n",
		"import { searchTerms, matchesAll, matchRanges, searchUnits } from './settings-search.js';\n"
		+ `import { watchSettingsWidth, adaptSettings, narrowShow, narrowTap, narrowSearched } from ${narrow};\n`);
	src = patched('clew-settings-view.js', src,
		"\t\tthis.listen({ on: (_event, fn) => onSettingsPageRequest(fn) }, 'request', (id) => this.#show(id));\n",
		"\t\tthis.listen({ on: (_event, fn) => onSettingsPageRequest(fn) }, 'request', (id) => this.#show(id));\n"
		+ "\t\tthis.listen({ on: () => watchSettingsWidth(this) }, 'width', null);\n");
	src = patched('clew-settings-view.js', src,
		"\t\tif (this.#query) this.#search(this.#query);\n\t}\n",
		"\t\tif (this.#query) this.#search(this.#query);\n\t\tadaptSettings(this);\n\t}\n");
	src = patched('clew-settings-view.js', src,
		"\t\tthis.#activate(id);\n\t\tif (this.#main) this.#main.scrollTop = 0;\n\t}\n",
		"\t\tthis.#activate(id);\n\t\tnarrowShow(this);\n\t\tif (this.#main) this.#main.scrollTop = 0;\n\t}\n");
	src = patched('clew-settings-view.js', src,
		"\t\t\titem.addEventListener('click', () => {\n\t\t\t\tif (this.#query) { input.value = ''; this.#search(''); }\n",
		"\t\t\titem.addEventListener('click', () => {\n"
		+ "\t\t\t\tif (narrowTap(this, page.id, Boolean(this.#query) && page.count.textContent !== '')) return;\n"
		+ "\t\t\t\tif (this.#query) { input.value = ''; this.#search(''); }\n");
	src = patched('clew-settings-view.js', src,
		"\t\tthis.#highlight(searching ? terms : []);\n",
		"\t\tnarrowSearched(this, searching && !total);\n\t\tthis.#highlight(searching ? terms : []);\n");
	return src;
}

// Autocorrect's attribute follows its setting AT ONCE (the owner's Q2 answer,
// "(A) Show it, off", 2026-12-01; Clew-boss: Clew-app builds this upstream to
// exactly this shape, its queued item (c), and the next sync drops the
// patch). Upstream's autocorrect.js gives `autocorrect="on"` through a
// function source, read only at the editor's next update, so turning the
// setting on or off changed nothing until something else did (measured:
// on=off, on-after-update=on). As spellcheck.js does for its own setting:
// autocorrect() takes `subscribe`; its plugin dispatches a no-op effect when
// enabled(state) flips, so the attributes are read again; noteAutocorrect
// subscribes to the settings store. Exported for tests/autocorrect-subscribe.test.js.
export function autocorrectSubscribePatch(src) {
	src = patched('autocorrect.js', src,
		"import { Transaction, Prec } from '@codemirror/state';\n",
		"import { Transaction, Prec, StateEffect } from '@codemirror/state';\n");
	src = patched('autocorrect.js', src,
		"const reverted = new Set();\n",
		"const reverted = new Set();\n"
		+ "/** The setting changed: re-read it. */\n"
		+ "const refresh = StateEffect.define();\n");
	src = patched('autocorrect.js', src,
		"export function autocorrect({ enabled, spelling = () => globalThis.window?.clew?.spelling }) {\n",
		"export function autocorrect({ enabled, spelling = () => globalThis.window?.clew?.spelling, subscribe }) {\n");
	src = patched('autocorrect.js', src,
		"\t\t\tthis.recent = [];\n\t\t}\n",
		"\t\t\tthis.recent = [];\n"
		+ "\t\t\t// The attribute below is a function source, read on every update,\n"
		+ "\t\t\t// so a flip applies at the next one — this makes one when the\n"
		+ "\t\t\t// setting changes.\n"
		+ "\t\t\tthis.was = enabled(view.state);\n"
		+ "\t\t\tthis.off = subscribe?.(() => {\n"
		+ "\t\t\t\tconst now = enabled(this.view.state);\n"
		+ "\t\t\t\tif (now !== this.was) { this.was = now; this.view.dispatch({ effects: refresh.of(null) }); }\n"
		+ "\t\t\t});\n"
		+ "\t\t}\n");
	src = patched('autocorrect.js', src,
		"\t\tupdate(u) {\n\t\t\tconst ours = ",
		"\t\tupdate(u) {\n\t\t\tthis.was = enabled(u.state);\n\t\t\tconst ours = ");
	src = patched('autocorrect.js', src,
		"\t\t\tview.dispatch(correctionSpec({ from: last.from, to: last.to, insert: last.original }, REVERT_EVENT));\n"
		+ "\t\t\treturn true;\n\t\t}\n\t});\n",
		"\t\t\tview.dispatch(correctionSpec({ from: last.from, to: last.to, insert: last.original }, REVERT_EVENT));\n"
		+ "\t\t\treturn true;\n\t\t}\n\n"
		+ "\t\tdestroy() { this.off?.(); }\n\t});\n");
	return src;
}

/** noteAutocorrect hears the settings store (autocorrectSubscribePatch). */
export function noteAutocorrectSubscribePatch(src) {
	return patched('spellcheck.js', src,
		"\tenabled: (state) => settingsStore.get('autocorrect') === true && settingsStore.get('spellcheck') !== false\n"
		+ "\t\t&& state.doc.length <= SPELL_MAX_DOC,\n});\n",
		"\tenabled: (state) => settingsStore.get('autocorrect') === true && settingsStore.get('spellcheck') !== false\n"
		+ "\t\t&& state.doc.length <= SPELL_MAX_DOC,\n"
		+ "\tsubscribe: (fn) => settingsStore.on('settings-changed', fn),\n});\n");
}

// "Deleted notes…" in the file explorer's menu on its empty space (the
// owner's answer "iPad trash folder", 2026-12-01), and "Restore PDFs…" on a
// "Replaced PDFs" folder's (Replace, rule (A)): where the vault has no
// Trash, Delete moves an item into the vault's hidden .trash
// (VaultTrash.swift), which the Files app does not show, so this is the way
// back (src/shim/vault-trash.js). Exported for tests/vault-trash.test.js.
export function explorerTrashPatch(src) {
	const trash = JSON.stringify(path.join(root, 'src', 'shim', 'vault-trash.js'));
	src = patched('clew-file-explorer.js', src,
		"import { ipc, CH } from '../../ipc.js';\n",
		"import { ipc, CH } from '../../ipc.js';\n"
		+ `import { openDeletedNotes } from ${trash};\n`);
	// Replace's "Replaced PDFs" (rule (A)): its folder's menu puts them back.
	src = patched('clew-file-explorer.js', src,
		"\t\t\t\t{ label: 'Export notes as PDF (reading view)…', click: () => exportNotesAsPdf({ folder: entry.path }) },\n\t\t\t\t{ separator: true },\n\t\t\t);\n",
		"\t\t\t\t{ label: 'Export notes as PDF (reading view)…', click: () => exportNotesAsPdf({ folder: entry.path }) },\n\t\t\t\t{ separator: true },\n\t\t\t);\n"
		+ "\t\t\tif (entry.path.split('/').pop() === 'Replaced PDFs') items.push({ label: 'Restore PDFs…', click: () => openDeletedNotes({ replaced: entry.path }) }, { separator: true });\n");
	return patched('clew-file-explorer.js', src,
		"\t\t\t{ label: 'Export notes as PDF (reading view)…', click: () => exportNotesAsPdf() },\n\t\t]);\n",
		"\t\t\t{ label: 'Export notes as PDF (reading view)…', click: () => exportNotesAsPdf() },\n"
		+ "\t\t\t{ separator: true },\n"
		+ "\t\t\t{ label: 'Deleted notes…', click: () => openDeletedNotes() },\n\t\t]);\n");
}

// Replace's result line on the iPad (rule (A), the owner's): the old PDFs
// went to the Trash (an iCloud folder) or into "Replaced PDFs" in the chosen
// folder (a local one), as the driver says in `replacedTo`
// (src/shim/export-notes.js); and when the record of where they came from
// could not be written, said. Upstream's line says the Trash, the Mac's only
// place. Exported for tests/export-notes.test.js. Upstream candidate: the
// host names where replaced PDFs went.
export function exportNotesReplacedPatch(src) {
	return patched('export-notes.js', src,
		"\tif (replaced) nodes.push(h('p', 'clew-sheet-explain', `${plural(replaced, 'older PDF')} of the same name went to the Trash.`));\n",
		"\tif (replaced) nodes.push(h('p', 'clew-sheet-explain', `${plural(replaced, 'older PDF')} of the same name went to ${result.replacedTo ?? 'the Trash'}.`));\n"
		+ "\tif (result.recordFailed) nodes.push(h('p', 'clew-sheet-explain', 'The note of where each came from could not be written; each goes back to its own place in the folder.'));\n");
}

// Engine patch: the config's "Extensions"/"Directives"/"Environments"
// entries load via runtime `await import(<absolute path>)` — impossible in
// a bundle. Redirect every dynamic import in metadata-header.js through a
// registry the worker entry fills with the pre-bundled Clew extensions.
// (Vendor stays untouched on disk; this is a build-time transform only.
// Upstream candidate: a registry hook in the engine itself.)
// The engine's dependencies are its own lockfile's (scripts/engine-deps.js;
// Clew-app efab71a): the engine bundles refuse to build from anything else,
// and refuse a bundle that takes one of the engine's packages from the root
// as well — two highlight.js would put figures.js's MetaPost grammar on a
// copy marked-highlight never asks (require-registry.js).
function assertEngineDeps() {
	const problem = engineDepsProblem();
	if (problem) throw new Error(`[build] ${problem}: run \`npm run engine-deps\` (scripts/engine-deps.js)`);
}
const engineOwn = () => new Set(fs.readdirSync(ENGINE_MODULES).flatMap((d) => (d.startsWith('@')
	? fs.readdirSync(path.join(ENGINE_MODULES, d)).map((n) => `${d}/${n}`) : d.startsWith('.') ? [] : [d])));
/** The packages a bundle carried twice, or from the root where the engine has its own. */
export function engineBundleProblems(metafile) {
	const own = engineOwn();
	const seen = new Map();
	const problems = [];
	for (const input of Object.keys(metafile.inputs)) {
		const abs = path.resolve(root, input);
		const m = /^(.*\/node_modules\/)((?:@[^/]+\/)?[^/]+)\//.exec(abs);
		if (!m) continue;
		const where = m[1];
		const name = m[2];
		const engines = where.startsWith(ENGINE_MODULES + '/');
		if (!engines && own.has(name)) problems.push(`${name} from ${path.relative(root, where) || where}, where the engine has its own`);
		const key = `${name}@${where}`;
		if (!seen.has(name)) seen.set(name, new Set());
		seen.get(name).add(key);
	}
	for (const [name, wheres] of seen) if (wheres.size > 1) problems.push(`${name} twice: ${[...wheres].map((w) => path.relative(root, w.slice(name.length + 1))).join(', ')}`);
	return [...new Set(problems)];
}
function assertEngineBundle(label, result) {
	const problems = engineBundleProblems(result.metafile);
	if (problems.length) throw new Error(`[build] ${label}: ${problems.join('; ')}`);
	return result;
}

const enginePatches = {
	name: 'clew-engine-patches',
	setup(builder) {
		const vendorSrc = path.join(root, 'vendor', 'jmarkdown', 'src');
		// The engine's require() surface (src/worker/shims/require-registry.js:
		// highlight.js, citation-js) is the ENGINE's: what it hands out comes
		// from the engine's node_modules, the copies the engine's own imports
		// take, as `require` does on the Mac.
		const registry = path.join(shims, 'require-registry.js');
		builder.onResolve({ filter: /^[^./]/ }, (args) => (args.importer === registry && !args.pluginData?.engine
			? builder.resolve(args.path, { resolveDir: ENGINE_DIR, kind: args.kind, pluginData: { engine: true } })
			: undefined));
		builder.onLoad({ filter: /vendor\/jmarkdown\/src\/metadata-header\.js$/ }, (args) => {
			let source = fs.readFileSync(args.path, 'utf8');
			if (!source.includes('await import(')) {
				throw new Error('[build] patch no longer matches metadata-header.js: no `await import(` sites found');
			}
			source = source.replaceAll('await import(', 'await __jmdImport(');
			// Vault plugins' engine surfaces are config-named absolute vault
			// paths with no module behind them in the bundle; the worker
			// supplies their SOURCE from the vfs (__jmdImportSource) and it is
			// imported as a blob module — data: fallback because Node (the
			// render-note harness) cannot import blob: URLs, and WebKit is
			// happier with blob:. Both environments hit the same code path.
			const helper = 'const __jmdImportText = async (text) => {\n'
				+ '\ttry {\n'
				+ "\t\tconst url = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));\n"
				+ '\t\ttry { return await import(url); } finally { URL.revokeObjectURL(url); }\n'
				+ '\t} catch {\n'
				+ "\t\treturn import('data:text/javascript;base64,' + btoa(unescape(encodeURIComponent(text))));\n"
				+ '\t}\n'
				+ '};\n'
				+ 'const __jmdImport = (p) => {\n'
				+ '\tconst hit = globalThis.__jmdExtensionRegistry?.[p];\n'
				+ '\tif (hit) return Promise.resolve(hit);\n'
				+ '\tconst text = globalThis.__jmdImportSource?.(p);\n'
				+ '\treturn text != null ? __jmdImportText(text) : import(p);\n'
				+ '};\n';
			return { contents: helper + source, loader: 'js' };
		});
		// A failed Mathematica run says jmarkdown's own words (794cc9c's
		// failureMessage), never the error's message: on a Mac that is the
		// command line, naming the user's folders. On iOS the run never starts,
		// and the words were "ENOENT"; the shim's error carries what the iPad
		// says instead (src/worker/shims/misc.js#noProcesses, `hostMessage`).
		// In the block's "Show Error Log" and the export's warning alike.
		// (Upstream candidate: failureMessage reads a host's own words.)
		builder.onLoad({ filter: /vendor\/jmarkdown\/src\/mathematica\.js$/ }, (args) => ({
			contents: patched('mathematica.js', fs.readFileSync(args.path, 'utf8'),
				'function failureMessage(error) {\n',
				'function failureMessage(error) {\n\tif (typeof error?.hostMessage === \'string\') return error.hostMessage; // iOS (scripts/build.js)\n'),
			loader: 'js',
		}));
		// algebra.js's expressions.js assigns `Term = function …` without a
		// declaration — a sloppy-mode global under real Node CJS, a
		// ReferenceError inside the (strict) bundle. Declare it.
		builder.onLoad({ filter: /node_modules\/algebra\.js\/src\/expressions\.js$/ }, (args) => ({
			contents: 'var Term;\n' + fs.readFileSync(args.path, 'utf8'),
			loader: 'js',
		}));
		// Dead-in-worker modules; stubbing removes chokidar/http/commander.
		builder.onResolve({ filter: /^commander$/ }, () => ({ path: path.join(root, 'src', 'worker', 'stubs.js') }));
		builder.onResolve({ filter: /^\.\/watch\.js$/ }, (args) => (
			args.resolveDir === vendorSrc ? { path: path.join(root, 'src', 'worker', 'stubs.js') } : undefined
		));
	},
};

export async function buildEngineWorker({ minify = true } = {}) {
	assertEngineDeps();
	const result = await build({
		entryPoints: [path.join(root, 'src', 'worker', 'engine-worker.js')],
		bundle: true,
		platform: 'browser',
		format: 'esm',
		target: 'safari16',
		outfile: path.join(dist, 'engine-worker.js'),
		alias: builtinAlias,
		inject: [path.join(shims, 'globals.js')],
		// processFile derives 'Jmarkdown app directory' from import.meta.url on
		// every build; pinning it makes template/css reads resolve to /engine
		// in the vfs regardless of where the worker script is served from.
		define: {
			'process.env.NODE_ENV': '"production"',
			'import.meta.url': '"file:///engine/engine-worker.js"',
		},
		plugins: [enginePatches],
		minify,
		sourcemap: false,
		logLevel: 'warning',
		metafile: true,
	});
	return assertEngineBundle('engine-worker.js', result);
}

// ---- the export host (UPSTREAM-LATEX-EXPORT-PLAN.md §3, L1) ---------------

// Its worker is the render worker's engine with the figure engine on, `wasm`
// only, so a MetaPost figure in a .tex is a PDF. figure-engine.js imports
// the library from a dist FOLDER by file URL (`MP-TikZ dist`); here it is the
// app's own copy, by the URL the build message names. (Upstream candidate:
// jmarkdown J1, a library the host supplies, which retires this patch.)
const exportEnginePatches = {
	name: 'clew-export-engine-patches',
	setup(builder) {
		builder.onLoad({ filter: /vendor\/jmarkdown\/src\/figure-engine\.js$/ }, (args) => ({
			contents: patched('figure-engine.js', fs.readFileSync(args.path, 'utf8'),
				"lib ??= await import(pathToFileURL(path.join(distDir(), 'index.js')).href);",
				"lib ??= await import(globalThis.__clewMpTikzUrl ?? pathToFileURL(path.join(distDir(), 'index.js')).href);"),
			loader: 'js',
		}));
	},
};

export async function buildExportWorker({ minify = true } = {}) {
	assertEngineDeps();
	return assertEngineBundle('export-worker.js', await build({
		entryPoints: [path.join(root, 'src', 'export', 'export-worker.js')],
		bundle: true,
		platform: 'browser',
		format: 'esm',
		target: 'safari16',
		outfile: path.join(dist, 'export-worker.js'),
		alias: builtinAlias,
		inject: [path.join(shims, 'globals.js')],
		// As the render worker: the engine's app directory is /engine in the vfs.
		define: {
			'process.env.NODE_ENV': '"production"',
			'import.meta.url': '"file:///engine/export-worker.js"',
		},
		plugins: [enginePatches, exportEnginePatches],
		minify,
		sourcemap: false,
		logLevel: 'warning',
		metafile: true,
	}));
}

/** The host page's script: plain browser code, no engine. */
export async function buildExportHost({ minify = true } = {}) {
	return build({
		entryPoints: [path.join(root, 'src', 'export', 'host.js')],
		bundle: true,
		platform: 'browser',
		format: 'esm',
		target: 'safari16',
		outfile: path.join(dist, 'webroot', 'export', 'host.js'),
		minify,
		sourcemap: false,
		logLevel: 'warning',
		metafile: true,
	});
}

// ---- the app bundle + webroot ---------------------------------------------

const webroot = path.join(dist, 'webroot');

// Renderer patches for touch devices — build-time transforms of vendored
// files (vendor stays untouched on disk; upstream candidates).
// "Convert this vault" (vendor/clew/main/colon-conversion.js) runs verbatim in
// the app page (src/shim/colon-conversion.js), which has neither of the two
// Node globals its pacing reads. Both the app bundle and the services test
// bundle take these, so the tests run the code the iPad runs.
//   setImmediate   its slices yield with it. A MessageChannel message yields
//                  as promptly (setTimeout(0) is clamped to 4 ms once nested,
//                  which would idle a third of every 8 ms slice); where
//                  setImmediate exists (Node), it is used.
//   process        its peak RSS: 0 where there is no process (the iPad's is
//                  measured natively, on the host).
//   SLICE_MS       8 → 4: the page it shares is the window's (below).
const colonPatches = {
	name: 'clew-colon-conversion-patches',
	setup(builder) {
		builder.onLoad({ filter: /vendor\/clew\/main\/colon-conversion\.js$/ }, (args) => {
			let source = patched('colon-conversion.js', fs.readFileSync(args.path, 'utf8'),
				'const tick = () => new Promise((resolve) => setImmediate(resolve));',
				'// iOS: no setImmediate in the app page (scripts/build.js colonPatches).\n'
				+ 'let yieldPort = null;\n'
				+ 'const yielded = [];\n'
				+ 'const tick = () => new Promise((resolve) => {\n'
				+ '\tif (typeof setImmediate === \'function\') { setImmediate(resolve); return; }\n'
				+ '\tif (!yieldPort) {\n'
				+ '\t\tconst channel = new MessageChannel();\n'
				+ '\t\tchannel.port1.onmessage = () => yielded.shift()?.();\n'
				+ '\t\tyieldPort = channel.port2;\n'
				+ '\t}\n'
				+ '\tyielded.push(resolve);\n'
				+ '\tyieldPort.postMessage(0);\n'
				+ '});');
			// Its slices: 8 ms on desktop, where main is not the window's
			// thread. Here it is: an 8 ms slice straddling a vsync held a frame
			// to ~24 ms (measured on 5,006 notes); 4 ms keeps every frame whole.
			source = patched('colon-conversion.js', source, 'const SLICE_MS = 8;', 'const SLICE_MS = 4; // iOS: the page is the window\'s (scripts/build.js colonPatches)');
			const reads = source.split('process.memoryUsage().rss').length - 1;
			if (reads !== 3) {
				throw new Error(`[build] colon-conversion.js reads process.memoryUsage().rss ${reads}× (expected 3) — upstream changed its pacing; update colonPatches in scripts/build.js.`);
			}
			source = source.split('process.memoryUsage().rss').join('(globalThis.process?.memoryUsage?.().rss ?? 0)');
			return { contents: source, loader: 'js' };
		});
	},
};

// The index cache's save (vendor/clew/main/indexer.js, Clew-app ef5f7f2) builds
// its JSON in slices that yield with setImmediate, and logs for the desktop's
// smoke through `process.env` — two Node globals the app page lacks, as in
// colonPatches above.
//   setImmediate   a MessageChannel message where there is none (never a
//                  microtask, which would yield to nothing).
//   budget         8 → 4 ms, colonPatches' SLICE_MS: the page is the window's.
//   process        read through globalThis.process?., so it is undefined here.
// The write itself goes through fs-utils.js#writeFileAtomicAsync, which the
// vfs's fs.promises serves (src/worker/shims/fs-promises.js).
const indexerPatches = {
	name: 'clew-indexer-patches',
	setup(builder) {
		builder.onLoad({ filter: /vendor\/clew\/main\/indexer\.js$/ }, (args) => {
			let source = patched('indexer.js', fs.readFileSync(args.path, 'utf8'),
				'\t\t\tawait new Promise((resolve) => setImmediate(resolve));',
				'\t\t\tawait pageTick(); // iOS: no setImmediate in the app page (scripts/build.js indexerPatches)');
			source = patched('indexer.js', source,
				'if (written && process.env.CLEW_SMOKE_INDEX_SAVE) {',
				'if (written && globalThis.process?.env?.CLEW_SMOKE_INDEX_SAVE) {');
			const left = [...source.matchAll(/(?<![\w$.?])(process|setImmediate)(?=\s*[.([])/g)].length;
			if (left) {
				throw new Error(`[build] indexer.js still reads process or setImmediate ${left}× — upstream changed its save; update indexerPatches in scripts/build.js.`);
			}
			source = patched('indexer.js', source,
				'export async function indexCacheJson(version, notes, stale = () => false, budget = 8) {',
				'let tickPort = null;\n'
				+ 'const ticked = [];\n'
				+ 'const pageTick = () => new Promise((resolve) => {\n'
				+ '\tif (typeof setImmediate === \'function\') { setImmediate(resolve); return; }\n'
				+ '\tif (!tickPort) {\n'
				+ '\t\tconst channel = new MessageChannel();\n'
				+ '\t\tchannel.port1.onmessage = () => ticked.shift()?.();\n'
				+ '\t\ttickPort = channel.port2;\n'
				+ '\t}\n'
				+ '\tticked.push(resolve);\n'
				+ '\ttickPort.postMessage(0);\n'
				+ '});\n'
				+ 'export async function indexCacheJson(version, notes, stale = () => false, budget = 4) { // iOS: 4 ms slices (scripts/build.js indexerPatches)');
			return { contents: source, loader: 'js' };
		});
	},
};

const rendererPatches = {
	name: 'clew-renderer-patches',
	setup(builder) {
		// Auto-focusing the editor pops the on-screen keyboard on every note
		// open; on coarse-pointer devices a tap focuses deliberately instead.
		builder.onLoad({ filter: /vendor\/clew\/renderer\/components\/workspace\/clew-editor-view\.js$/ }, (args) => ({
			contents: patched('clew-editor-view.js', fs.readFileSync(args.path, 'utf8'),
				'entry.view.focus();',
				"if (!matchMedia('(pointer: coarse)').matches) entry.view.focus();"),
			loader: 'js',
		}));
		// Touch drags must scroll, not drag: the explorer's file-move drag and
		// the tab-bar drag arm on ANY pointerdown, so a slow touch drag fed
		// them instead of scrolling (the tree lit up as a drop target — the
		// only working scroll was a flick fast enough for WebKit's scroll
		// recognizer to pointercancel the row first). Gate both drags to
		// non-touch pointers; touch keeps tap-to-open, long-press menus, and
		// native scrolling, and moves stay available via drag with a
		// trackpad/mouse or on desktop.
		builder.onLoad({ filter: /vendor\/clew\/renderer\/components\/panels\/clew-file-explorer\.js$/ }, (args) => ({
			contents: explorerTrashPatch(patched('clew-file-explorer.js', fs.readFileSync(args.path, 'utf8'),
				"row.addEventListener('pointerdown', (e) => this.#maybeStartDrag(e, entry, row));",
				"row.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch') this.#maybeStartDrag(e, entry, row); });")),
			loader: 'js',
		}));
		builder.onLoad({ filter: /vendor\/clew\/renderer\/workspace\/tab-drag\.js$/ }, (args) => ({
			contents: patched('tab-drag.js', fs.readFileSync(args.path, 'utf8'),
				'if (e.button !== 0) return;',
				"if (e.button !== 0 || e.pointerType === 'touch') return;"),
			loader: 'js',
		}));
		// Canvas web nodes use Electron's <webview> (an unknown element in
		// WKWebView — the spinner never clears). Swap in the sandboxed
		// <iframe> shape the preview client already uses for canvas embeds,
		// adapting Electron's did-*-loading events onto load/error. reload()
		// is absent on iframes, so the existing try/catch falls back to a src
		// reset. Sites that refuse framing (X-Frame-Options) show blank —
		// same limitation as embedded canvases in previews.
		builder.onLoad({ filter: /vendor\/clew\/renderer\/canvas\/node-content\.js$/ }, (args) => ({
			contents: patched('node-content.js', fs.readFileSync(args.path, 'utf8'),
				"const webview = document.createElement('webview');\n"
				+ "\t\twebview.className = 'canvas-webview';\n"
				+ "\t\twebview.setAttribute('partition', 'persist:clew-canvas');\n"
				+ "\t\twebview.setAttribute('src', node.url);",
				"const webview = document.createElement('iframe');\n"
				+ "\t\twebview.className = 'canvas-webview';\n"
				+ "\t\twebview.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');\n"
				+ "\t\twebview.setAttribute('referrerpolicy', 'no-referrer');\n"
				+ "\t\twebview.setAttribute('src', node.url);\n"
				+ "\t\twebview.addEventListener('load', () => webview.dispatchEvent(new Event('did-stop-loading')));\n"
				+ "\t\twebview.addEventListener('error', () => webview.dispatchEvent(new Event('did-fail-load')));"),
			loader: 'js',
		}));
		// Two settings sections offer downloads with nothing behind them on
		// iOS: "PDF viewer" (a 139 MB CJK fallback-font pack) and "Office
		// documents" (the LibreOffice-in-wasm engine). The channels answer
		// "not available" (src/shim/ipc.js) and each would dead-end at a
		// button that never finishes. Drop both sections rather than ship a
		// control that lies. A native URLSession font downloader is a
		// possible later feature; the office engine is the owner's call.
		// Likewise the "LaTeX engine (PDF via LaTeX export)" row and its hint
		// (Clew-app 0b4b7a4): the iPad has one TeX, built in (mp-tikz-wasm),
		// which picks pdfLaTeX or LuaLaTeX from the document itself
		// (typeset.js#chooseLatexEngine), so there is no engine to choose.
		// And the Updates section (below).
		builder.onLoad({ filter: /vendor\/clew\/renderer\/components\/views\/clew-settings-view\.js$/ }, (args) => {
			let src = fs.readFileSync(args.path, 'utf8');
			src = patched('clew-settings-view.js', src,
				"\t\t\tthis.#group('PDF viewer', [...this.#cjkFontRow()]),\n", '');
			// The Settings pages (Clew-app 56b13f5) the iPad has nothing for: Office
			// documents (no LibreOffice; Quick Look stands in) and Shell (no PTY,
			// the panel is stubbed). Their rows are never built. Upstream
			// candidate (UPSTREAM-6341C9E-PLAN.md): the view asks the host which
			// it has, and these patches go.
			src = patched('clew-settings-view.js', src,
				"\t\tconst office = [this.#group(null, [...this.#officeEngineRow()])];\n", '');
			src = patched('clew-settings-view.js', src,
				"\t\t\t{ id: 'office', label: 'Office documents', intro: 'Word, Excel and PowerPoint documents, opened and edited in Clew.', sections: office },\n", '');
			src = patched('clew-settings-view.js', src,
				"\t\tconst shell = [this.#group(null, [\n"
				+ "\t\t\tthis.#textRow('Shell panel font', 'shellFont', 'e.g. MesloLGS NF — blank for the default'),\n"
				+ "\t\t\tthis.#hint('A monospace family for the shell panel — your terminal\\'s, say. Blank uses '\n"
				+ "\t\t\t\t+ 'Clew\\'s monospace font. Prompt symbols (Powerline and Nerd Font glyphs) come from '\n"
				+ "\t\t\t\t+ 'the common Nerd Font and Powerline families, tried after the monospace face when '\n"
				+ "\t\t\t\t+ 'installed; name any other such font here.'),\n"
				+ "\t\t])];\n", '');
			src = patched('clew-settings-view.js', src,
				"\t\t\t{ id: 'shell', label: 'Shell', intro: `The shell panel (${isMac ? '⌃`' : 'Ctrl+`'}).`, sections: shell },\n", '');
			// Two pages' intros name what the iPad leaves out (the update check,
			// the PDF viewer's CJK fonts).
			src = patched('clew-settings-view.js', src,
				"intro: 'How Clew looks and opens things, and whether it looks for updates.'",
				"intro: 'How Clew looks and opens things.'");
			src = patched('clew-settings-view.js', src,
				"intro: 'Exports to HTML, LaTeX and PDF, the TeX they use, and the PDF viewer.'",
				"intro: 'Exports to HTML, LaTeX and PDF, and the TeX they use.'");
			src = patched('clew-settings-view.js', src,
				"\t\t\t\tthis.#selectRow(LATEX_ENGINE_SETTING.label, 'latexEngine',\n"
				+ "\t\t\t\t\t[['auto', 'Automatic'], ['pdflatex', 'pdfLaTeX'], ['lualatex', 'LuaLaTeX'], ['xelatex', 'XeLaTeX']]),\n"
				+ "\t\t\t\tthis.#hint('Automatic reads the exported document: one that loads fontspec, unicode-math, '\n"
				+ "\t\t\t\t\t+ 'polyglossia or Lua code (a \\\\setmainfont in your jmarkdown config, say) is compiled with '\n"
				+ "\t\t\t\t\t+ 'LuaLaTeX, anything else with pdfLaTeX. Choose an engine here for what that cannot see.'),\n",
				'');
			// "Style of LaTeX and PDF via LaTeX exports" (Clew-app 3bfc0b6,
			// 41f8713): the iPad's LaTeX export applies it too
			// (UPSTREAM-LATEX-EXPORT-PLAN.md L2: export-job.js, latexStyleWanted).
			// Its hint is the Mac's in two places, said for the iPad: the region
			// is this device's, and with no engine row above, what leaves the
			// style out is a note's header asking for pdfLaTeX
			// (latex-style.js#latexStyleConfig).
			src = patched('clew-settings-view.js', src,
				"\t\t\t\t\t+ '(US Letter where your Mac\\'s region uses it), with smart quotes and the language\\'s '\n",
				"\t\t\t\t\t+ `(US Letter where ${DEVICE}'s region uses it), with smart quotes and the language's `\n");
			src = patched('clew-settings-view.js', src,
				"\t\t\t\t\t+ '(Class options, Geometry, LaTeX preamble, …) win over the style. It needs LuaLaTeX or '\n"
				+ "\t\t\t\t\t+ 'XeLaTeX, so with pdfLaTeX chosen above it is left out; a TeX installation without the '\n",
				"\t\t\t\t\t+ '(Class options, Geometry, LaTeX preamble, …) win over the style. It needs LuaLaTeX or '\n"
				+ "\t\t\t\t\t+ 'XeLaTeX, so a note whose header asks for pdfLaTeX is left without it; a TeX installation without the '\n");
			// "TikZ and MetaPost figures in exports" (Clew-app 2cc6d89; the
			// built-in TeX the default since step C, 3267bf5, and the hint
			// reworded in 72af6a2 and 0520b2c) picks what draws figures in desktop's note
			// and book exports: the installed TeX tools or mp-tikz-wasm. The
			// iPad has neither an installation nor those exports, so the row
			// and its hint go.
			src = patched('clew-settings-view.js', src,
				"\t\t\t\tthis.#selectRow('TikZ and MetaPost figures in exports', 'exportFigureEngine',\n"
				+ "\t\t\t\t\t[['auto', 'Clew\\'s built-in TeX'], ['external', 'Your TeX installation']]),\n"
				+ "\t\t\t\tthis.#hint('For a note or book exported as HTML, LaTeX or PDF. Clew\\'s built-in TeX is the '\n"
				+ "\t\t\t\t\t+ 'one the preview draws with, and needs no TeX installed; a figure it cannot draw — one '\n"
				+ "\t\t\t\t\t+ 'naming a font it cannot find, or needing a package it lacks (siunitx, for one) — goes '\n"
				+ "\t\t\t\t\t+ 'to your installation instead, and the export says so. In a vault '\n"
				+ "\t\t\t\t\t+ `${DEVICE} does not trust, HTML and LaTeX exports always draw figures with the built-in `\n"
				+ "\t\t\t\t\t+ 'TeX, and there is no PDF via LaTeX — it would run your TeX installation over the '\n"
				+ "\t\t\t\t\t+ 'vault\\'s own TeX; the reading-view PDF needs no TeX.'),\n",
				'');
			// The daily update check (Clew-app 036befe) asks clew-app.com for
			// a newer desktop build; the iPad's updates are the App Store's
			// (UPDATE_CHECK answers 'off'), so the section goes.
			src = patched('clew-settings-view.js', src,
				"\t\t\tthis.#group('Updates', [\n"
				+ "\t\t\t\tthis.#selectRow('Check for updates once a day', 'updateCheck', [['on', 'On'], ['off', 'Off']]),\n"
				+ "\t\t\t\tthis.#hint('Clew asks clew-app.com whether a newer version exists and, if so, says so, '\n"
				+ "\t\t\t\t\t+ 'with a link to download it. Nothing is sent but the request itself, and nothing '\n"
				+ "\t\t\t\t\t+ 'is installed for you. Help → Check for Updates… asks at any time.'),\n"
				+ "\t\t\t]),\n",
				'');
			// Spell checking (Clew-app 9bcd744): the checker is the system's, as
			// WKWebView draws it, but an iPad's web view says its platform is
			// "MacIntel", so the hint would name macOS's System Settings and
			// its right-click menu. Said for the iPad instead — only what the
			// simulator shows (the editor's non-prose spans); how a marked
			// word's suggestions are reached is a device's to show first.
			// Upstream candidate (UPSTREAM-6341C9E-PLAN.md): the hint reads
			// renderer/lib/host.js#touchFirst, and this patch goes.
			src = patched('clew-settings-view.js', src,
				"\t\t\t? 'macOS’s own spell checker, in the languages chosen in System Settings → Keyboard → Text Input. '\n"
				+ "\t\t\t\t+ 'Right-click a marked word for suggestions or Learn Spelling. Code, maths, citations, link targets, '\n"
				+ "\t\t\t\t+ 'directives and the front matter are not checked.'\n",
				"\t\t\t? 'iPadOS’s own spell checker, in the languages of your keyboards. Code, maths, citations, link targets, '\n"
				+ "\t\t\t\t+ 'directives and the front matter are not checked.'\n");
			// Autocorrect (Clew-app ad09075, 477a306) on the iPad is the
			// KEYBOARD's: with no checker to ask (window.clew.spelling is the
			// Mac's preload), autocorrect.js sets autocorrect="on" on the editor,
			// where CodeMirror's own is "off" — so the row is a real switch here,
			// off by default. Its hint says what the keyboard does, not the Mac's
			// corrector: the keyboard's traits are the whole editor's, so the
			// per-word ranges that keep the Mac's out of code and maths cannot
			// reach it (expected; a device's to confirm). Shown or hidden on the
			// iPad is the owner's question (Q2, UPSTREAM-6341C9E-PLAN.md).
			src = patched('clew-settings-view.js', src,
				"\t\tconst autoHint = this.#hint('As a word is finished — by the space or Enter after it, past any punctuation — '\n"
				+ "\t\t\t+ 'a near miss the spell checker marks (one letter wrong, missing or extra, or two swapped) becomes its '\n"
				+ "\t\t\t+ 'first suggestion. Never in code, maths, citations, links, file names or paths, nor a capitalised word '\n"
				+ "\t\t\t+ 'except at a sentence’s start. '\n"
				+ "\t\t\t+ `${mod ? '⌘' : 'Ctrl+'}Z undoes a correction; Backspace straight after one puts back what you typed, `\n"
				+ "\t\t\t+ `and that word is left alone for the rest of the session (${mod ? 'Learn Spelling' : 'Add to Dictionary'}, `\n"
				+ "\t\t\t+ 'on its right-click menu, keeps it for good). Needs Check spelling.');\n",
				"\t\tconst autoHint = this.#hint('Lets the keyboard correct a word as you finish it, as it does elsewhere on '\n"
				+ "\t\t\t+ 'the iPad (with Auto-Correction on in Settings → General → Keyboard). The keyboard may correct inside '\n"
				+ "\t\t\t+ 'code and maths too. Off, what you type in a note stays as typed. Needs Check spelling.');\n");
			// The narrow layout's calls (narrowSettingsPatch, above).
			src = narrowSettingsPatch(src);
			return { contents: src, loader: 'js' };
		});
		// Autocorrect's attribute at once (autocorrectSubscribePatch, above).
		builder.onLoad({ filter: /vendor\/clew\/renderer\/editor\/autocorrect\.js$/ }, (args) => ({
			contents: autocorrectSubscribePatch(fs.readFileSync(args.path, 'utf8')),
			loader: 'js',
		}));
		builder.onLoad({ filter: /vendor\/clew\/renderer\/editor\/spellcheck\.js$/ }, (args) => ({
			contents: noteAutocorrectSubscribePatch(fs.readFileSync(args.path, 'utf8')),
			loader: 'js',
		}));
		// An office document's tab: upstream offers the LibreOffice download
		// (and, with a desktop LibreOffice, a PDF preview); iOS has neither,
		// and the download button would spin forever on an engine that never
		// arrives. Say what iOS does instead — Quick Look — and label the
		// "open externally" button for what it opens.
		builder.onLoad({ filter: /vendor\/clew\/renderer\/components\/views\/clew-file-view\.js$/ }, (args) => ({
			contents: patched('clew-file-view.js',
				patched('clew-file-view.js', fs.readFileSync(args.path, 'utf8'),
					"\t\ttext.textContent = 'Editing Word, Excel and PowerPoint documents in Clew uses LibreOffice, '\n"
					+ "\t\t\t+ `a one-time ${mb(engine.wireBytes)} download. Nothing is fetched until you ask.`;\n"
					+ "\t\tif (engine.lastError) {\n"
					+ "\t\t\tdetail.textContent = `The last download did not finish: ${engine.lastError}`;\n"
					+ "\t\t}\n"
					+ "\t\tconst button = document.createElement('button');\n"
					+ "\t\tbutton.textContent = `Download LibreOffice (${mb(engine.wireBytes)})`;\n"
					+ "\t\tbutton.addEventListener('click', () => officeDock.downloadEngine());\n"
					+ "\t\tpanel.append(button);\n",
					"\t\ttext.textContent = 'Word, Excel and PowerPoint documents open read-only in Quick Look on iOS; '\n"
					+ "\t\t\t+ 'editing them in place needs the desktop app.';\n"),
				"external.textContent = engine.soffice ? 'Open in LibreOffice' : 'Open in default app';",
				"external.textContent = engine.soffice ? 'Open in LibreOffice' : 'Open in Quick Look';"),
			loader: 'js',
		}));
		// One transform on the canvas view. (Patches 2–4 — an engaged node
		// draws no handles or anchors — landed upstream as 45dffd7.)
		builder.onLoad({ filter: /vendor\/clew\/renderer\/components\/views\/clew-canvas-view\.js$/ }, (args) => {
			let src = fs.readFileSync(args.path, 'utf8');
			// 1. A canvas office node's context menu offers a LIVE LibreOffice
			// per node; with no engine that is a blank frame. Drop the choice
			// (the node stays a Quick Look thumbnail; a `live` flag set on
			// desktop is simply not honoured here).
			src = patched('clew-canvas-view.js', src,
				"\t\tif (node.type === 'file' && fileKind(node.file ?? '') === 'office') {\n"
				+ "\t\t\t// Thumbnail vs live editor. Live boots a LibreOffice PER NODE\n"
				+ "\t\t\t// (~1.6 GB) \u2014 an explicit, per-node opt-in, stored under the clew\n"
				+ "\t\t\t// key so Obsidian ignores it.\n"
				+ "\t\t\titems.push(\n"
				+ "\t\t\t\t{ separator: true },\n"
				+ "\t\t\t\t{ choices: true, label: 'Office', current: nstyle.office ?? null, options: [\n"
				+ "\t\t\t\t\t{ value: null, label: 'Thumb', title: 'static thumbnail (refreshes when the file changes)' },\n"
				+ "\t\t\t\t\t{ value: 'live', label: 'Live', title: 'live LibreOffice editor (boots one per node, ~1.6 GB)' },\n"
				+ "\t\t\t\t], onPick: (v) => this.#applyNodeStyle({ office: v }) },\n"
				+ "\t\t\t);\n"
				+ "\t\t}\n",
				'');
			return { contents: src, loader: 'js' };
		});
		// Books (Clew-app 5abf52d): the iPad builds a book only as its reading
		// view's print (EXPORT_BOOK `print`); PDF, LaTeX and HTML need TeX and
		// a Node fork. So the Book panel offers Print PDF alone, and the line
		// above a chapter's reading view offers the print that numbers it as
		// the book does, where desktop offers the HTML build. Upstream
		// candidate: a platform's build formats, asked of the host.
		builder.onLoad({ filter: /vendor\/clew\/renderer\/components\/panels\/clew-book\.js$/ }, (args) => {
			let src = fs.readFileSync(args.path, 'utf8');
			src = patched('clew-book.js', src,
				"for (const [format, label] of [['pdf', 'PDF'], ['latex', 'LaTeX'], ['html', 'HTML'], ['print', 'Print PDF']]) {",
				"for (const [format, label] of [['print', 'Print PDF']]) {");
			// The print goes to the share sheet here, not into build/.
			src = patched('clew-book.js', src,
				"'Print the book as reading view draws it — each chapter from a new page, no TeX — into build/ beside its master'",
				"'Print the book as reading view draws it — each chapter from a new page — and share the PDF'");
			// Proof this chapter (Clew-app ef22b0b) typesets one chapter with
			// LaTeX's \\includeonly; the iPad has no LaTeX, so the row is not
			// offered (EXPORT_BOOK refuses `proof` by name besides).
			src = patched('clew-book.js', src,
				"\t\tconst at = active && active !== master ? resolved.indexOf(active) : -1;\n",
				"\t\tconst at = -1; // iOS: no proof without LaTeX (scripts/build.js)\n");
			return { contents: src, loader: 'js' };
		});
		builder.onLoad({ filter: /vendor\/clew\/renderer\/books\.js$/ }, (args) => {
			let src = fs.readFileSync(args.path, 'utf8');
			src = patched('books.js', src, "\tbuild.textContent = 'Build';\n", "\tbuild.textContent = 'Print PDF';\n");
			src = patched('books.js', src, "\tbuild.title = `Build “${book.title}” as HTML pages`;\n",
				"\tbuild.title = `Print “${book.title}” as one PDF, each chapter numbered as the book numbers it`;\n");
			src = patched('books.js', src, "\tbuild.addEventListener('click', () => buildBook(book.master, 'html'));\n",
				"\tbuild.addEventListener('click', () => buildBook(book.master, 'print'));\n");
			// The palette's book exports that need TeX and a Node fork (PDF via
			// LaTeX, LaTeX, HTML) only ever refused here; the palette offers
			// the print alone, as the Book panel does. EXPORT_BOOK still
			// refuses the others by name.
			src = patched('books.js', src,
				"\tfor (const format of ['pdf', 'latex', 'html', 'print']) {\n",
				"\tfor (const format of ['print']) {\n");
			// And Proof this chapter's palette command, for the same reason.
			src = patched('books.js', src,
				"\tregisterCommand({\n"
				+ "\t\tid: 'export:book-proof',\n"
				+ "\t\tname: 'Proof this chapter (PDF via LaTeX)',\n"
				+ "\t\twhen: (ctx) => chapterToProof(ctx.notePath) !== null,\n"
				+ "\t\trun: (ctx) => {\n"
				+ "\t\t\tconst at = chapterToProof(ctx?.notePath ?? workspaceStore.activeTab()?.path);\n"
				+ "\t\t\tif (at) buildBook(at.master, 'proof', { chapter: at.chapter });\n"
				+ "\t\t},\n"
				+ "\t});\n",
				'');
			return { contents: src, loader: 'js' };
		});
		// "Export notes as PDF (reading view)" (Clew-app 393d482): the sheet's
		// last button shows the batch's folder in the Mac's file browser; on
		// the iPad it opens the Files app there (src/shim/export-notes.js
		// #reveal). Upstream names it by navigator.platform, which an iPad's
		// web view gives as the Mac's (measured: "MacIntel"), so it would say
		// Finder. (Upstream candidate: the host names its file browser.)
		builder.onLoad({ filter: /vendor\/clew\/renderer\/export-notes\.js$/ }, (args) => ({
			contents: exportNotesReplacedPatch(patched('export-notes.js', fs.readFileSync(args.path, 'utf8'),
				"navigator.platform.startsWith('Mac') ? 'Show in Finder' : 'Show in Folder'",
				"'Show in Files'")),
			loader: 'js',
		}));
		// The shell panel cannot exist on iOS (no PTY), so its command — and
		// with it the Ctrl-` chord and the palette entry — is dropped from the
		// registry. The panel element stays in the DOM, closed (ipc.js forces
		// `shell.open = false` on WORKSPACE_LOAD), and its xterm imports
		// resolve to src/shim/xterm-stub.js.
		builder.onLoad({ filter: /vendor\/clew\/renderer\/commands\/builtin\.js$/ }, (args) => ({
			contents: patched('builtin.js', fs.readFileSync(args.path, 'utf8'),
				"\t\t{ id: 'shell:toggle', name: 'Toggle shell panel', hotkeys: ['Ctrl-`'], when: needsVault,\n"
				+ "\t\t\trun: () => {\n"
				+ "\t\t\t\tconst open = !workspaceStore.shell.open;\n"
				+ "\t\t\t\tworkspaceStore.setShell({ open });\n"
				+ "\t\t\t\tif (open) {\n"
				+ "\t\t\t\t\t// Opening it should put the caret in it; nobody toggles a\n"
				+ "\t\t\t\t\t// terminal open in order to keep typing somewhere else.\n"
				+ "\t\t\t\t\trequestAnimationFrame(() => document.querySelector('clew-shell-panel')?.focusTerminal());\n"
				+ "\t\t\t\t}\n"
				+ "\t\t\t} },\n",
				''),
			loader: 'js',
		}));
	},
};

// The vendored main-process modules the app bundle runs (indexer, kv-store,
// rename-links) write through fs-utils.js#writeFileAtomic, which spells
// `Buffer`. Only that identifier is injected — the worker's globals.js also
// installs process/global, which the app page must never see.
const bufferInject = [path.join(shims, 'buffer-inject.js')];
const xtermStub = path.join(root, 'src', 'shim', 'xterm-stub.js');

// The app page has no `process` (see bufferInject), so a vendored module
// that reads it at load time throws before the shim installs — the app
// boots to nothing. A reference is fine only behind `typeof process`
// (Lezer's LOG check is the one today; fs-utils.js reads
// `globalThis.process?.env`, which is not a bare reference, since Clew-app
// 5306e93 retired our define); any other fails the BUILD, naming the code,
// rather than the boot on a device.
function assertNoBareProcess(file) {
	const text = fs.readFileSync(file, 'utf8');
	const bare = [];
	for (const m of text.matchAll(/(?<![\w$.])process(?=\s*[.[])/g)) {
		if (!text.slice(Math.max(0, m.index - 80), m.index).includes('typeof process')) {
			bare.push(text.slice(Math.max(0, m.index - 60), m.index + 60));
		}
	}
	if (bare.length) {
		throw new Error(`[build] the app bundle reads \`process\` unguarded (${bare.length}×) — it has no process, so it would fail at boot:\n  `
			+ bare.join('\n  ') + '\n  Guard it upstream (globalThis.process?.…), or give it a `define` in buildAppBundle (scripts/build.js).');
	}
}

export async function buildAppBundle({ minify = true } = {}) {
	// The renderer runs unmodified; the entry evaluates the shim first. The
	// vendored main-process services (indexer, search, kv-store, …) resolve
	// node:fs/node:path onto the same vfs the shim's VaultManager fills.
	const result = await build({
		entryPoints: [path.join(root, 'src', 'shim', 'entry.js')],
		bundle: true,
		platform: 'browser',
		format: 'esm',
		target: 'safari16',
		outfile: path.join(webroot, 'bundle.js'),
		// The shell panel's terminal emulator is aliased to an inert stub: a
		// PTY cannot exist on iOS, and clew-shell-panel.js imports both
		// packages at module scope (see src/shim/xterm-stub.js).
		alias: { ...builtinAlias, '@xterm/xterm': xtermStub, '@xterm/addon-fit': xtermStub, '@xterm/addon-unicode11': xtermStub },
		inject: bufferInject,
		plugins: [rendererPatches, colonPatches, indexerPatches],
		minify,
		sourcemap: false,
		logLevel: 'warning',
		metafile: true,
	});
	assertNoBareProcess(path.join(webroot, 'bundle.js'));
	return result;
}

// The one iOS-only addition to the preview-side bundles, from src/preview/,
// appended so it runs in the document it belongs to: embed-scroll.js, in
// client.js — a note embedded in a canvas node cannot scroll its root
// scroller under the canvas's scale transform, so on request it scrolls its
// body instead. (The Pencil convention and the viewer handles went upstream
// as preview-client/pdf-pen.js and pdf-handles.js, 12b1734; scene PDFs
// through pdf-page.html, 71180c6; a PDF embed one page tall, with sizes in
// its link, as pdf-size.js, ed6ffb0.)
const iosEmbedScroll = fs.readFileSync(path.join(root, 'src', 'preview', 'embed-scroll.js'), 'utf8');

const previewClientPatches = {
	name: 'clew-preview-client-patches',
	setup(builder) {
		builder.onLoad({ filter: /vendor\/clew\/preview-client\/client\.js$/ }, (args) => ({
			contents: fs.readFileSync(args.path, 'utf8') + iosEmbedScroll,
			loader: 'js',
		}));
	},
};

export async function buildPreviewClients({ minify = true } = {}) {
	// Classic <script> injections into rendered-note documents — the same
	// bundles the desktop build produces. pdf-page.js is the standalone
	// viewer page's bundle (loaded by pdf-page.html in an iframe).
	const results = [];
	// clew-bridge.js is window.clew inside an app frame (frame-bridge.md §7),
	// served by the clew-frame handler at /__clew_bridge__.js.
	for (const name of ['client.js', 'api.js', 'site-client.js', 'pdf-page.js', 'clew-bridge.js']) {
		results.push(await build({
			entryPoints: [path.join(root, 'vendor', 'clew', 'preview-client', name)],
			bundle: true,
			format: 'iife',
			target: 'safari16',
			outfile: path.join(webroot, 'preview-client', name),
			plugins: [previewClientPatches],
			minify,
			logLevel: 'warning',
			metafile: true,
		}));
	}
	// Web Awesome components for Meta Bind widgets, plus their design
	// tokens: served as /__clew_preview__/wa.{js,css} (SchemeHandler's
	// closed set) and loaded LAZILY by preview-client/meta-bind.js only
	// when a rendered note contains a widget. Always minified, like
	// upstream: 650 KB of library nobody debugs here.
	results.push(await build({
		entryPoints: [path.join(root, 'vendor', 'clew', 'preview-client', 'wa-bundle.js')],
		bundle: true,
		format: 'iife',
		target: 'safari16',
		outfile: path.join(webroot, 'preview-client', 'wa.js'),
		minify: true,
		logLevel: 'warning',
		metafile: true,
	}));
	results.push(await build({
		entryPoints: [path.join(root, 'vendor', 'clew', 'preview-client', 'wa-styles.css')],
		bundle: true,
		outfile: path.join(webroot, 'preview-client', 'wa.css'),
		minify: true,
		logLevel: 'warning',
		metafile: true,
	}));
	return results;
}

// The Excalidraw editor page — the ONLY bundle in the project that contains
// React. It is loaded in an iframe when a drawing is opened, so the app's own
// renderer never carries a framework and React is parsed only by someone who
// owns a drawing. Config mirrors upstream's bundle entry exactly; nothing of
// ours is inside it, so upgrading is `npm install @excalidraw/excalidraw` and
// a rebuild.
//
// Runs AFTER stageStatic (which wipes preview-assets/) because it writes into
// preview-assets/clewex — page.js, the page.css esbuild emits from
// Excalidraw's index.css import, and the font/image files the loaders below
// turn into separate assets.
export async function buildExcalidrawPage({ minify = true } = {}) {
	return build({
		entryPoints: [path.join(root, 'vendor', 'clew', 'excalidraw', 'page.js')],
		outfile: path.join(webroot, 'preview-assets', 'clewex', 'page.js'),
		bundle: true,
		format: 'iife',
		target: 'safari16',
		jsx: 'automatic',
		// Excalidraw's exports map offers only development/production
		// conditions — no default — so without this neither its entry point nor
		// its stylesheet resolves.
		conditions: ['production'],
		// Always minified, like upstream: React plus Excalidraw is ~14 MB
		// unminified, and there is nothing of ours in here to debug.
		minify: true,
		loader: { '.woff2': 'file', '.ttf': 'file', '.png': 'file', '.svg': 'file' },
		define: { 'process.env.NODE_ENV': '"production"' },
		logLevel: 'warning',
		metafile: true,
	});
}

// Font Awesome Free's icons as one table — `family:name` → [width, height,
// path] — for custom callout types (Clew-app's scripts/build.js
// #writeIconTable, the same format): the shim resolves the names a
// definition uses from it and hands the worker only those paths, and
// Settings' icon picker loads it on demand. Never on a render path. Built
// from the package's own svgs/ (CC BY 4.0), which do not ship in the app.
function writeIconTable() {
	const base = path.join(root, 'node_modules/@fortawesome/fontawesome-free');
	const icons = {};
	for (const family of ['solid', 'regular', 'brands']) {
		const dir = path.join(base, 'svgs', family);
		if (!fs.existsSync(dir)) continue;
		for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.svg')).sort()) {
			const svg = fs.readFileSync(path.join(dir, file), 'utf8');
			const box = /viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/.exec(svg);
			const paths = [...svg.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((m) => m[1]);
			if (!box || !paths.length) continue;
			icons[`${family}:${file.slice(0, -4)}`] = [Number(box[1]), Number(box[2]), paths.join(' ')];
		}
	}
	const { version } = JSON.parse(fs.readFileSync(path.join(base, 'package.json'), 'utf8'));
	fs.mkdirSync(webroot, { recursive: true });
	fs.writeFileSync(path.join(webroot, 'fa-icons.json'), JSON.stringify({ version, icons }));
}

export function stageStatic() {
	writeIconTable();
	const copy = (from, to) => {
		fs.rmSync(to, { recursive: true, force: true });
		fs.mkdirSync(path.dirname(to), { recursive: true });
		fs.cpSync(from, to, { recursive: true });
	};
	copy(path.join(root, 'src', 'ios', 'index.html'), path.join(webroot, 'index.html'));
	copy(path.join(root, 'vendor', 'clew', 'renderer', 'styles'), path.join(webroot, 'styles'));
	copy(path.join(root, 'src', 'ios', 'styles', 'ios.css'), path.join(webroot, 'styles', 'ios.css'));
	// The file explorer's icons: renderer/lib/file-icons.js asks for
	// file-icons/<icon>.svg relative to the app page, so they sit beside
	// index.html, as desktop's staticDirs puts them beside its page (Clew-app
	// cd39a81). Material Icon Theme's SVGs, with the set's LICENSE (MIT).
	// Without them a row's icon hides and leaves its slot empty.
	copy(path.join(root, 'vendor', 'material-icons'), path.join(webroot, 'file-icons'));
	// Engine template assets the render service snapshots into each worker.
	for (const [name, source] of Object.entries({
		'default-template.html.mustache': 'vendor/jmarkdown/src/default-template.html.mustache',
		'default-template.tex.mustache': 'vendor/jmarkdown/src/default-template.tex.mustache',
		'Biblify.js.mustache': 'vendor/jmarkdown/src/Biblify.js.mustache',
		'jmarkdown.css': 'vendor/jmarkdown/src/jmarkdown.css',
		'clew-template.html': 'vendor/clew/engine/clew-template.html',
	})) {
		copy(path.join(root, source), path.join(webroot, 'engine', name));
	}
	for (const name of ENGINE_CSL_FILES) {
		copy(path.join(root, 'vendor', 'jmarkdown', 'src', 'csl', name), path.join(webroot, 'engine', 'csl', name));
	}
	copy(path.join(dist, 'engine-worker.js'), path.join(webroot, 'engine-worker.js'));
	// The export host: its page and its worker (buildExportHost writes host.js
	// beside them). Served only to the export host's own web view, under
	// /__clew_export__/ (SchemeHandler.swift).
	copy(path.join(root, 'src', 'export', 'host.html'), path.join(webroot, 'export', 'host.html'));
	copy(path.join(dist, 'export-worker.js'), path.join(webroot, 'export', 'export-worker.js'));
	// Preview iframe assets, laid out like the desktop packaged app
	// (protocol.js assetRoots → Swift scheme handler).
	copy(path.join(root, 'vendor', 'clew', 'engine'), path.join(webroot, 'engine-assets'));
	// Wipe the tree rather than overwriting entry by entry: an asset REMOVED
	// from the map below (PDF.js, when EmbedPDF became the only PDF stack)
	// otherwise lingers forever in an incremental dist and ships in the app.
	fs.rmSync(path.join(webroot, 'preview-assets'), { recursive: true, force: true });
	const assets = {
		'mathjax/es5': 'node_modules/mathjax/es5',
		'mermaid/dist/mermaid.min.js': 'node_modules/mermaid/dist/mermaid.min.js',
		'highlight.js/styles': 'node_modules/highlight.js/styles',
		'@fortawesome/fontawesome-free/js/all.min.js': 'node_modules/@fortawesome/fontawesome-free/js/all.min.js',
		'jquery/dist/jquery.min.js': 'node_modules/jquery/dist/jquery.min.js',
		'leaflet/dist': 'node_modules/leaflet/dist',
		// Excalidraw's own fonts, locale data and subsetting worker chunks.
		// page.js sets window.EXCALIDRAW_ASSET_PATH to this root so the editor
		// never reaches unpkg — a note app has to open a drawing on a train.
		// Staged whole, exactly as upstream's protocol.js maps dist/prod: the
		// editor fetches from here lazily and by name, and guessing at the
		// subset is how a font silently stops loading. (12 MB of the 17 is the
		// Xiaolai CJK face — a candidate prune if app size ever matters more
		// than CJK handwriting.)
		'excalidraw': 'node_modules/@excalidraw/excalidraw/dist/prod',
	};
	// EmbedPDF (MIT) — Pdfium-in-wasm viewer with the full annotation suite,
	// and now the ONLY PDF stack in the app: one ESM bundle + hashed chunks +
	// pdfium.wasm, all inside the viewer's dist; staged whole, then pruned of
	// maps / types the app should not ship. Since upstream de45fe7 this is
	// the owner's OCG build (layers fork) from the committed vendor mirror,
	// not the @embedpdf/snippet npm package.
	assets['embedpdf'] = 'vendor/embedpdf/dist';
	// The stamp tool's library (vendor/default-stamps, MIT; upstream 88b6dd2):
	// pdf-core.js asks for __clew_assets__/stamps/{locale}/manifest.json, so
	// no viewer ever fetches it from jsdelivr.
	assets['default-stamps'] = 'vendor/default-stamps';

	for (const [to, from] of Object.entries(assets)) {
		copy(path.join(root, from), path.join(webroot, 'preview-assets', to));
	}
	// mp-tikz-wasm — the wasm MetaPost/TeX engines and their TeX bundles
	// (74 MB, 3,600 files), staged into the gitignored mptikz-assets/ by
	// scripts/stage-mptikz.js and served whole as the `mptikz` asset root:
	// a first figure reads the bundles by the dozen through kpathsea, so the
	// tree must stay unpacked and complete, exactly as upstream ships it
	// under Resources/mptikz. A missing tree is a warning here and a refusal
	// in CI (stage-mptikz --require), never a silent build: without it every
	// figure shows "No TikZ/MetaPost engine installed" in its own place.
	const mptikzSrc = path.join(root, 'mptikz-assets');
	if (fs.existsSync(path.join(mptikzSrc, 'index.js'))) {
		fs.cpSync(mptikzSrc, path.join(webroot, 'preview-assets', 'mptikz'), {
			recursive: true,
			filter: (src) => !/\.(js\.map|d\.ts)$/.test(src) && path.basename(src) !== '.cache',
		});
	} else {
		console.warn('[build] mptikz-assets/ is not staged (node scripts/stage-mptikz.js) — figures will not typeset in this build');
	}
	const embedPdfDir = path.join(webroot, 'preview-assets', 'embedpdf');
	for (const name of fs.readdirSync(embedPdfDir)) {
		if (/\.(pdf|map|d\.ts)$/.test(name) || name === 'index.html') {
			fs.rmSync(path.join(embedPdfDir, name), { recursive: true, force: true });
		}
	}
	// The standalone viewer page, beside the pdf-page.js bundle that
	// buildPreviewClients writes — together they are the `clewpdf` asset root
	// (SchemeHandler.assetRoots), which is where preview-url.js's
	// pdfViewerUrl() points the file tab and canvas PDF nodes.
	copy(path.join(root, 'vendor', 'clew', 'preview-client', 'pdf-page.html'),
		path.join(webroot, 'preview-client', 'pdf-page.html'));
	// Likewise the Excalidraw editor's host page, beside the page.js/page.css
	// buildExcalidrawPage writes — the `clewex` asset root.
	copy(path.join(root, 'vendor', 'clew', 'excalidraw', 'page.html'),
		path.join(webroot, 'preview-assets', 'clewex', 'page.html'));
}

export async function buildServicesTestBundle() {
	// The services layer with node builtins aliased to the shims, importable
	// from node --test (which otherwise would resolve node:fs to the real fs).
	return build({
		entryPoints: [path.join(root, 'src', 'shim', 'ipc.js')],
		bundle: true,
		platform: 'neutral',
		mainFields: ['module', 'main'],
		format: 'esm',
		outfile: path.join(dist, 'test', 'services.js'),
		alias: builtinAlias,
		inject: bufferInject,
		plugins: [colonPatches, indexerPatches],
		logLevel: 'warning',
		metafile: true,
	});
}

const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
	const minify = !process.argv.includes('--dev');
	fs.mkdirSync(dist, { recursive: true });
	const outputs = [];
	outputs.push(await buildEngineWorker({ minify }));
	outputs.push(await buildExportWorker({ minify }));
	stageStatic();
	outputs.push(await buildExportHost({ minify }));
	outputs.push(await buildExcalidrawPage({ minify }));
	outputs.push(await buildAppBundle({ minify }));
	outputs.push(...await buildPreviewClients({ minify }));
	outputs.push(await buildServicesTestBundle());
	for (const result of outputs) {
		for (const [file, out] of Object.entries(result.metafile.outputs)) {
			if (out.bytes > 1024) console.log(`${file}  ${(out.bytes / 1024 / 1024).toFixed(2)} MB`);
		}
	}
}
