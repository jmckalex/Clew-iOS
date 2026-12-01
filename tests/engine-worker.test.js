// M1: the jmarkdown engine, bundled for a Web Worker with the Node shims,
// renders real demo-vault notes. Each case spawns tools/render-note.mjs in
// a child process (the bundle installs its own `process` global, which must
// not clobber the test runner's) and asserts on the emitted HTML.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const renderIn = (vault, note, ...flags) => execFileSync(
	process.execPath, [path.join(root, 'tools', 'render-note.mjs'), vault, note, ...flags],
	{ encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const render = (note, ...flags) => renderIn(path.join(root, 'seed-vault'), note, ...flags);

/** Collapse the pretty-printed HTML so assertions can span its line breaks. */
const flat = (html) => html.replace(/\s+/g, ' ');

test('worker bundle exists (run scripts/build.js first)', () => {
	assert.ok(fs.existsSync(path.join(root, 'dist', 'engine-worker.js')));
});

test('Welcome.md: full document with resolved wikilinks and source lines', () => {
	const html = render('Welcome.md');
	assert.match(html, /<!DOCTYPE html>/i);
	assert.match(html, /class="internal-link" href="#" data-href="Editing"/);
	assert.match(html, /data-source-line="\d+"/);
	assert.ok(!html.includes('internal-link unresolved'), 'no unresolved links in the demo vault hub');
});

test('dialect: /italics/, *strong*, **intense**, ==highlight== render', () => {
	const html = render('Projects/Dialect Demo.md');
	assert.match(html, /<em[^>]*>italics<\/em>/);
	assert.match(html, /<strong[^>]*>strong<\/strong>/);
	assert.match(html, /class="intense">intense/);
	assert.match(html, /class="highlight">highlighted/);
	// Math survives marked untouched, for browser-side MathJax.
	assert.ok(html.includes('e^{i\\pi}+1=0'));
});

test('citations: citation-js resolves \\cite forms and the bibliography (chicago, from the note header)', () => {
	// Before citation-js was in the worker's require registry, every cite
	// rendered as an empty <span> and the bibliography as an empty <div>.
	const html = flat(render('Features/Citations.md'));
	assert.match(html, /A plain citation <span[^>]*>Lewis \(1969\)<\/span>/);
	assert.match(html, /<span[^>]*>\(Skyrms 1996\)<\/span>/);
	assert.match(html, /<span[^>]*>\(Maynard Smith and Price 1973, p\. ?17\)<\/span>/);
	// chicago is one of the engine's five bundled CSL files (/engine/csl/).
	assert.match(html, /class="csl-bib-body biblify-chicago-template"/);
	assert.match(html, /class="csl-entry">Lewis, David\. 1969\. <i>Convention: A Philosophical Study<\/i>/);
	assert.ok(!html.includes('<span class="biblify-cite" data-cite-cmd="\\cite{lewis1969}"></span>'), 'no unresolved placeholder');
});

test('citations: a vault-wide bibliography in a bundled CSL style (ajp)', () => {
	const html = flat(render('Projects/Dialect Demo.md',
		'--vault-options', JSON.stringify({ bibliography: 'Features/refs.bib', bibliographyStyle: 'ajp' })));
	assert.match(html, /<span[^>]*data-bibtex="alexander2023"[^>]*>Alexander \(2023\)<\/span>/);
	assert.match(html, /class="csl-bib-body biblify-ajp-template"/);
	assert.match(html, /class="csl-entry">Alexander, J McKenzie \(2023\) <i>The Open Society as an Enemy<\/i>/);
});

test('tabbing: the ```tabbing fence and @begin(tabbing) both render through the worker\'s registry', () => {
	const html = flat(render('Guide/Tabbing.md'));
	const blocks = html.match(/<div[^>]*class="clew-tabbing"/g) ?? [];
	// Five real fences (a sixth sits inside a ````markdown example) and one
	// @begin(tabbing) — the Environments line names the same file.
	assert.equal(blocks.length, 6, 'every fence and the environment');
	assert.match(html, /<div data-source-line="102" class="clew-tabbing"/, 'the @begin(tabbing) environment');
	assert.ok(!html.includes('@begin(tabbing)\n'), 'no environment left raw');
});

test('query fences scan the vault at render time', () => {
	const html = render('Features/Queries.md');
	assert.match(html, /clew-query/);
	assert.match(html, /<table/);
});

test('embeds: media embeds and block transclusion markup', () => {
	assert.match(render('Guide/Links and Embeds.md'), /internal-media/);
	assert.match(render('Welcome.md'), /internal-embed|internal-media/);
});

test('fragment mode: body-only render (canvas cards)', () => {
	const html = render('Welcome.md', '--fragment');
	assert.ok(!/<!DOCTYPE html>/i.test(html), 'fragment has no document shell');
	assert.match(html, /internal-link/);
});

// ---- upstream 0.8 arcs, through the real worker bundle + registry ----------
// The upstream suites cover these modules directly; what only this repo can
// check is that the four new extensions are actually REACHED — that the
// generated config names them and the worker's __jmdExtensionRegistry answers.
// Every one of these rendered as plain markdown before the registry entries
// landed, silently and with no error anywhere.

test('callouts: > [!type] becomes a typed box, foldables become <details>', () => {
	const html = render('Guide/Callouts.md');
	const types = [...html.matchAll(/data-callout="([a-z]+)"/g)].map((m) => m[1]);
	assert.ok(types.length >= 10, `expected the whole callout family, saw ${types.length}`);
	assert.ok(types.includes('note') && types.includes('warning') && types.includes('quote'));
	// `-` starts collapsed, `+` starts expanded; both are native <details>, so
	// folding survives a re-render and an exported site with no JavaScript.
	assert.match(html, /<details class="callout[^"]*is-collapsible"[^>]*data-callout="question"/);
	assert.match(html, /<details[^>]*data-callout="example"[^>]*open=""/);
	// No leftover blockquote carrying the raw marker.
	assert.ok(!/<p[^>]*>\s*\[!note\]/.test(html), 'the [!note] marker was consumed');
});

test('block refs: anchors emit ids and ![[Note#^id]] transcludes the block', () => {
	const html = flat(render('Guide/Links and Embeds.md'));
	assert.match(html, /<span class="block-anchor" id="\^what-a-block-ref-is" data-block-id="what-a-block-ref-is">/);
	// The transclusion is resolved by the ENGINE, not the preview client: the
	// referenced paragraph's own text has to be inside the embed.
	assert.match(html, /class="internal-embed" data-href="Links and Embeds#\^what-a-block-ref-is"/);
	assert.match(html, /<div class="embed-content">\s*<p[^>]*>A heading link points at a section/);
});

test('dataview: a TABLE query scans the vault and resolves links', () => {
	const html = flat(render('Features/Queries.md'));
	assert.match(html, /class="clew-query clew-dataview">\s*<thead>/);
	// Real rows from real notes — an empty table would also match a <table>.
	assert.match(html, /clew-dataview">.*?<a class="internal-link" href="#" data-href="Projects\/Clew Design"/);
	assert.match(html, /data-edit-path="Projects\/Clew Design\.md" data-edit-field="status"/);
});

test('bases: a ```base fence renders the view with its display names', () => {
	const html = flat(render('Features/Queries.md'));
	assert.match(html, /class="clew-query clew-base">\s*<thead>/);
	// `displayName: Project` from the fence's YAML, not the raw property name.
	assert.match(html, /clew-base">.*?<th>Project<\/th>/);
});

test('dataviewjs is gated per vault, and executes when the vault opts in', (t) => {
	// `new Function` inside the worker bundle — the one portability question
	// the audit could not settle from reading. (The worker already runs
	// vm.runInThisContext as indirect eval, gated by the same CSP class.)
	const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-dvjs-'));
	t.after(() => fs.rmSync(vault, { recursive: true, force: true }));
	fs.writeFileSync(path.join(vault, 'Run.md'),
		'# Run\n\n```dataviewjs\ndv.paragraph("DVJS-RAN:" + (2 + 3));\n```\n');

	const off = renderIn(vault, 'Run.md');
	assert.ok(!off.includes('DVJS-RAN:5'), 'must not run without the vault opt-in');
	assert.match(off, /dataviewjs is not run in this vault/);

	const on = renderIn(vault, 'Run.md', '--vault-options', '{"dataviewJs":true}');
	assert.match(on, /DVJS-RAN:5/);
});

test('a plugin ENGINE surface loads from the vault snapshot (charts)', () => {
	// The one render path unit tests cannot reach: the config names the
	// plugin by absolute vault path, the snapshot carries its source, and
	// the worker imports it at runtime (__jmdImportSource → blob/data URL).
	// The harness reads seed-vault's own vault-settings, so this render runs
	// exactly the config the app ships with — charts enabled.
	const html = flat(render('Guide/Charts.md'));
	assert.match(html, /<div class="clew-chart" data-chart="/);
	// Six charts: five ```chart fences plus the dataviewjs renderChart one —
	// the bridge through global.clewCharts only exists because the plugin
	// module actually executed in the worker.
	assert.ok((html.match(/<div class="clew-chart"/g) ?? []).length >= 6,
		'expected all six charts, fences and renderChart alike');
	// Disabled ⇒ the fence must fall back to a plain code block, not crash.
	const off = render('Guide/Charts.md', '--vault-options', '{}');
	assert.ok(!off.includes('clew-chart'), 'no placeholders without the plugin');
	assert.match(off, /language-chart/);
});

test('a kanban-plugin board note renders as a board', () => {
	const html = flat(render('Features/Project Board.md'));
	assert.match(html, /clew-kanban clew-kanban-note/);
	// Cards keep their true source lines — the checkbox write path.
	assert.match(html, /data-source-line="\d+"[^>]*data-source-path="Features\/Project Board\.md"|data-task-path|type="checkbox"/);
});

// ---- the live-edit sync: @reveal and TeX fragments through the worker -----

test('@reveal[…]: the Environments registry entry serves a vault deck as an iframe', () => {
	const html = flat(render('Guide/Links and Embeds.md'));
	// The seed vault's demo deck (Attachments/demo-deck/index.html): a
	// folder target resolves to its index, session-scoped like every vault
	// URL, with the author's height.
	assert.match(html, /<iframe class="reveal-embed"[^>]*src="[^"]*Attachments\/demo-deck\/index\.html"/);
	assert.match(html, /height:\s*260px/);
	// Not in the vault → refused BY NAME, never a blank frame.
	const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-reveal-'));
	fs.writeFileSync(path.join(vault, 'Deck.md'), '# Deck\n\n@reveal[Talks/nowhere]\n');
	const missing = renderIn(vault, 'Deck.md');
	assert.ok(!missing.includes('<iframe'), 'no frame for a target that is not there');
	assert.match(missing, /nowhere/);
	fs.rmSync(vault, { recursive: true, force: true });
});

test('TeX fragments: CLEW_TEX_FRAGMENTS reaches figures.js — the vault list, the global list, and the refusal', () => {
	// The seed vault's Diagrams note asks for `math macros` (a ```latex
	// snippet) and `math macros, diagram colours` (a ```tikz); its
	// vault-settings.json defines both, so with the harness's default
	// options the fragments' text lands in the figures' preambles.
	const html = flat(render('Features/Diagrams.md'));
	assert.match(html, /newcommand\{\\R\}\{\\mathbb\{R\}\}/, 'the vault fragment reached a figure');
	assert.match(html, /definecolor\{clewink\}/, 'and the second one');
	assert.ok(!html.includes('clew-figure-refused'), 'nothing refused when every name is defined');
	// No fragments anywhere: refused by name, in place, everything else renders.
	const bare = flat(render('Features/Diagrams.md', '--vault-options', '{}'));
	assert.match(bare, /clew-figure-refused[^<]*TeX fragment not defined here: “math macros”/);
	assert.match(bare, /TeX fragments not defined here: “math macros”, “diagram colours”/);
	assert.ok(!bare.includes('definecolor{clewink}'));
	// The global scope alone satisfies both — the env carries both lists and
	// tex-fragments.js resolves them (a vault fragment would shadow it).
	const globals = JSON.stringify([
		{ name: 'Math Macros', text: '\\newcommand{\\R}{\\mathbb{R}}\\newcommand{\\E}{\\mathbb{E}}\\DeclareMathOperator*{\\argmax}{arg\\,max}' },
		{ name: 'diagram colours', text: '\\definecolor{clewink}{HTML}{6C5CE7}' },
	]);
	const viaGlobal = flat(render('Features/Diagrams.md', '--vault-options', '{}', '--global-fragments', globals));
	assert.ok(!viaGlobal.includes('clew-figure-refused'), 'the global list is consulted (case-insensitive names)');
	assert.match(viaGlobal, /definecolor\{clewink\}/);
});

test('the figure engine (jmarkdown 21dee42) stays off: the iPad\'s config names none, and figures go to the preview', async () => {
	// figure-engine.js runs TikZ and MetaPost through mp-tikz-wasm IN the
	// engine when `Figure engine` is auto or wasm and `MP-TikZ dist` names a
	// release dist/ (config or host only; desktop sets it for exports). The
	// iPad's preview draws figures itself (preview-client/figures.js), so its
	// config sets neither, and the worker never imports the library.
	const { engineConfig } = await import('../src/shim/engine-config.js');
	const config = engineConfig({ vaultOptions: { jmarkdownProject: true, pandocCitations: true } });
	assert.ok(!('Figure engine' in config) && !('MP-TikZ dist' in config), 'no figure engine in the generated config');
	const html = render('Features/Diagrams.md');
	assert.equal((html.match(/<tikz-diagram\b/g) ?? []).length, 9, 'each TikZ figure is the preview\'s');
	assert.equal((html.match(/<metapost-diagram\b/g) ?? []).length, 2, 'and each MetaPost one');
	assert.ok(!/Figure engine|mp-tikz-wasm would not load/.test(html), 'nothing names the figure engine');
});

test('the Inserts\' @ forms (Clew-app acd9c27, jmarkdown 851e8e8) draw through the worker', async (t) => {
	// Phase 1 of the colon directives' retirement: every Insert writes the
	// engine's @ form. The iPad's toolbar runs the same commands, so each
	// block, today's date and a theorem must draw here as they do on desktop.
	const { BLOCK_INSERTS, TODAY_INSERT } = await import('../vendor/clew/shared/format-spec.js');
	const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-inserts-'));
	t.after(() => fs.rmSync(vault, { recursive: true, force: true }));
	const blocks = Object.values(BLOCK_INSERTS).map((b) => `${b.header}\n${b.body}\n${b.footer}\n`);
	fs.writeFileSync(path.join(vault, 'Inserts.md'),
		`# Inserts\n\n${blocks.join('\n')}\nSigned ${TODAY_INSERT}.\n\n@begin(theorem)\nA claim.\n@end(theorem)\n`);
	const html = flat(renderIn(vault, 'Inserts.md'));
	assert.equal((html.match(/<tikz-diagram\b/g) ?? []).length, 1, 'TiKZ: the preview\'s figure');
	assert.match(html, /class="mermaid/, 'Mermaid');
	assert.match(html, /data-jmd-refused="Mathematica"/, 'Mathematica: refused by name (note code is off)');
	assert.equal((html.match(/<td class="payoffs">/g) ?? []).length, 4, 'game: the 2×2 game, not one column of rows');
	assert.match(html, /markdown-demo-container/, 'markdown-demo');
	assert.ok(!html.includes('LaTeX-only content'), 'TeX: LaTeX only');
	assert.match(html, /Web-only content/, 'HTML: web only');
	assert.match(html, /Abstract text\./, 'abstract');
	assert.match(html, /title-box/, 'title-box');
	assert.ok(!html.includes('Editorial note'), 'comment: not drawn');
	assert.match(html, /<name\b[^>]*>\s*(<p[^>]*>)?\s*Content/, 'a custom element');
	assert.match(html, /Signed <span class="date">/, '@today');
	assert.match(html, /Theorem 1/, 'the theorem, numbered');
	assert.ok(!/@(begin|end)\(|@today/.test(html.slice(html.indexOf('<body'))), 'no @ form left as text');
});

// What a note sees when jmarkdown reaches for a program of the desktop's own
// (src/worker/shims/misc.js#noProcesses): the program by name, and that the
// iPad runs none. MetaPost, TikZ and PDF via LaTeX run on Clew's own TeX,
// so the message must not say they cannot be rendered (Clew-docs, 875e177).
test('an external program on iOS: named, and said truly (child_process shim)', async () => {
	const { execFileSync: shimExecFile, execSync: shimExec } = await import('../src/worker/shims/misc.js');
	const said = (fn) => { try { fn(); } catch (err) { return err; } assert.fail('the shim threw nothing'); };
	const wolfram = said(() => shimExecFile('wolframscript', ['-code', '1+1']));
	assert.equal(wolfram.code, 'ENOENT', 'the callers\' "not installed" check still works');
	assert.match(wolfram.message, /^\[clew-ios\] wolframscript cannot run on iOS: Clew runs no external programs there/);
	assert.match(wolfram.message, /MetaPost, TikZ and PDF via LaTeX run on Clew's own TeX instead\./);
	assert.doesNotMatch(wolfram.message, /cannot be rendered here/, 'never the old claim that MetaPost and TikZ cannot be drawn');
	assert.match(said(() => shimExec('"mmdc" "-i" "a.mmd" "-o" "a.pdf"')).message, /^\[clew-ios\] mmdc cannot run on iOS/, 'a shell line: its program, unquoted');
});

test('a Mathematica block in a vault this device trusts: its error log says wolframscript cannot run on iOS (jmarkdown 794cc9c says a failed run in its own words; scripts/build.js has them be the iPad\'s)', (t) => {
	const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-mathematica-'));
	t.after(() => fs.rmSync(vault, { recursive: true, force: true }));
	fs.writeFileSync(path.join(vault, 'Wolfram.md'), '# Wolfram\n\n@begin(Mathematica)\nPlot[Sin[x], {x, 0, Pi}]\n@end(Mathematica)\n');
	const html = renderIn(vault, 'Wolfram.md', '--note-code');
	assert.doesNotMatch(html, /data-jmd-refused="Mathematica"/, 'note code on: the block runs, and fails');
	const logs = [...html.matchAll(/data-log="([A-Za-z0-9+/=]+)"/g)].map((m) => Buffer.from(m[1], 'base64').toString('utf8'));
	assert.ok(logs.length >= 1, 'the block\'s "Show Error Log" carries a log');
	assert.ok(logs.some((log) => /wolframscript cannot run on iOS: Clew runs no external programs there/.test(log)), `what the user reads: ${logs.join(' | ').slice(0, 300)}`);
	assert.ok(logs.every((log) => !/\[clew-ios\]|^ENOENT$/.test(log)), 'the sentence alone: no log prefix, and never the bare code');
	assert.ok(logs.every((log) => !/cannot be rendered here/.test(log)));
});

test('Obsidian\'s %% comments (Clew-app 42bb9c8, the owner\'s C1): reading view hides them, never inside code; an unclosed %% stays', (t) => {
	const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-comments-'));
	t.after(() => fs.rmSync(vault, { recursive: true, force: true }));
	fs.writeFileSync(path.join(vault, 'Comments.md'),
		'# Comments\n\nBefore %%an inline secret%% after.\n\n%%\na block secret\n%%\n\nIn code `x %%kept%% y` it stays.\n\nAn unclosed %% stays too.\n');
	const html = flat(renderIn(vault, 'Comments.md'));
	assert.ok(!html.includes('an inline secret') && !html.includes('a block secret'), 'both comments hidden');
	assert.match(html, /Before\s+after\./, 'the text around the inline one kept');
	assert.match(html, /<code>x %%kept%% y<\/code>/, 'never inside code');
	assert.match(html, /An unclosed %% stays too\./, 'an unclosed %% is text');
});

test('```metapost show=code is highlighted by the engine\'s own highlight.js: the one require-registry.js hands figures.js (scripts/engine-deps.js)', () => {
	// figures.js registers its MetaPost grammar on the highlight.js that
	// require('highlight.js') answers; marked-highlight highlights with the
	// one the engine imports. Two copies in the bundle (the registry's from
	// the root, the engine's from its own lockfile) would leave this block
	// unhighlighted. scripts/build.js refuses such a bundle; this is the
	// rendered proof.
	const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-mp-show-'));
	try {
		fs.writeFileSync(path.join(vault, 'Mp.md'), '---\nTitle: MP\n---\n\n```metapost show=code\nbeginfig(1);\ndraw fullcircle scaled 20;\nendfig;\n```\n');
		const html = renderIn(vault, 'Mp.md', '--fragment');
		assert.match(html, /<code class="hljs language-metapost"><span class="hljs-keyword">beginfig<\/span>/);
	} finally {
		fs.rmSync(vault, { recursive: true, force: true });
	}
});
