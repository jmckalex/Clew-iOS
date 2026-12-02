// Settings in a narrow pane on the iPad (src/shim/settings-narrow.js; the
// owner's Q1 answer "(B) Adapt", 2026-12-01): which layout a width gets,
// what a tap, a request, Back and a resize do, and that the build patches
// the view (the calls, the stylesheet's rules). The layout as drawn is the
// simulator's to measure (tools/sim-settings-checks.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { reduce, INITIAL, NARROW_BELOW } from '../src/shim/settings-narrow.js';
import { narrowSettingsPatch } from '../scripts/build.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const run = (events, from = INITIAL) => events.reduce(reduce, from);

test('the threshold is the view\'s 600 px: below it narrow, at it wide', () => {
	assert.equal(NARROW_BELOW, 600);
	assert.equal(run([{ type: 'measure', width: 599 }]).narrow, true);
	assert.equal(run([{ type: 'measure', width: 600 }]).narrow, false);
	assert.equal(run([{ type: 'measure', width: 1180 }]).narrow, false);
});

test('opened narrow: the list; opened narrow for a page asked for: that page', () => {
	assert.deepEqual(run([{ type: 'measure', width: 276 }]), { narrow: true, showing: 'list', only: null });
	assert.deepEqual(run([{ type: 'measure', width: 276, requested: true }]), { narrow: true, showing: 'page', only: null });
	// A page shown before the first measure (a request heard while the tab
	// was hidden) is kept.
	assert.equal(run([{ type: 'show' }, { type: 'measure', width: 276 }]).showing, 'page');
});

test('a hidden tab (width 0) changes nothing', () => {
	const s = run([{ type: 'measure', width: 276 }, { type: 'show' }]);
	assert.equal(reduce(s, { type: 'measure', width: 0 }), s);
	assert.equal(reduce(INITIAL, { type: 'measure', width: 0 }), INITIAL);
});

test('a tap shows the page; Back the list; a request while open the page', () => {
	const list = run([{ type: 'measure', width: 276 }]);
	const page = reduce(list, { type: 'show' });
	assert.equal(page.showing, 'page');
	assert.equal(reduce(page, { type: 'back' }).showing, 'list');
	assert.equal(reduce(reduce(page, { type: 'back' }), { type: 'show' }).showing, 'page');
});

test('a page tapped while a search has hits on it: its results alone, until Back or a page shown', () => {
	const list = run([{ type: 'measure', width: 276 }]);
	const hits = reduce(list, { type: 'tap-hits', page: 'editor' });
	assert.deepEqual(hits, { narrow: true, showing: 'page', only: 'editor' });
	assert.deepEqual(reduce(hits, { type: 'back' }), { narrow: true, showing: 'list', only: null });
	assert.equal(reduce(hits, { type: 'show' }).only, null);
	// Wide, a tap is upstream's (the search ended, the page shown).
	const wide = run([{ type: 'measure', width: 900 }]);
	assert.equal(reduce(wide, { type: 'tap-hits', page: 'editor' }), wide);
});

test('crossing the threshold keeps the page: wide → narrow shows it, narrow → wide drops a one-page filter', () => {
	const wide = run([{ type: 'measure', width: 900 }]);
	assert.deepEqual(reduce(wide, { type: 'measure', width: 400 }), { narrow: true, showing: 'page', only: null });
	const narrowList = run([{ type: 'measure', width: 400 }]);
	const back = reduce(reduce(narrowList, { type: 'measure', width: 900 }), { type: 'measure', width: 400 });
	assert.equal(back.showing, 'page', 'the page the sidebar showed, not the list');
	const filtered = reduce(narrowList, { type: 'tap-hits', page: 'editor' });
	assert.equal(reduce(filtered, { type: 'measure', width: 900 }).only, null);
});

test('the build patches upstream\'s view: five calls, each where it belongs', () => {
	const vendor = fs.readFileSync(path.join(root, 'vendor', 'clew', 'renderer', 'components', 'views', 'clew-settings-view.js'), 'utf8');
	const src = narrowSettingsPatch(vendor);
	assert.match(src, /import \{ watchSettingsWidth, adaptSettings, narrowShow, narrowTap, narrowSearched \} from ".*src\/shim\/settings-narrow\.js";\n/);
	assert.match(src, /'request', \(id\) => this\.#show\(id\)\);\n\t\tthis\.listen\(\{ on: \(\) => watchSettingsWidth\(this\) \}, 'width', null\);/);
	assert.match(src, /if \(this\.#query\) this\.#search\(this\.#query\);\n\t\tadaptSettings\(this\);\n\t\}/, 'the last thing render() does');
	assert.match(src, /this\.#activate\(id\);\n\t\tnarrowShow\(this\);/, 'in #show, not #activate (render activates without showing)');
	assert.match(src, /item\.addEventListener\('click', \(\) => \{\n\t\t\t\tif \(narrowTap\(this, page\.id, Boolean\(this\.#query\) && page\.count\.textContent !== ''\)\) return;\n\t\t\t\tif \(this\.#query\) \{ input\.value = ''; this\.#search\(''\); \}/,
		'before upstream ends the search');
	assert.match(src, /narrowSearched\(this, searching && !total\);\n\t\tthis\.#highlight/);
	// Nothing else changed: take the five calls out and it is upstream's again.
	const undone = src
		.replace(/import \{ watchSettingsWidth[^\n]*\n/, '')
		.replace("\t\tthis.listen({ on: () => watchSettingsWidth(this) }, 'width', null);\n", '')
		.replace('\t\tadaptSettings(this);\n', '')
		.replace('\t\tnarrowShow(this);\n', '')
		.replace("\t\t\t\tif (narrowTap(this, page.id, Boolean(this.#query) && page.count.textContent !== '')) return;\n", '')
		.replace('\t\tnarrowSearched(this, searching && !total);\n', '');
	assert.equal(undone, vendor);
});

test('the stylesheet has the narrow rules', () => {
	const css = fs.readFileSync(path.join(root, 'src', 'ios', 'styles', 'ios.css'), 'utf8');
	assert.match(css, /\.settings-view\.is-narrow:not\(\.is-narrow-page\) \.settings-main \{ display: none; \}/);
	assert.match(css, /\.settings-view\.is-narrow\.is-narrow-page \.settings-nav \{ display: none; \}/);
	assert.match(css, /\.settings-view\.is-narrow\.is-searching \.settings-page\.narrow-other \{ display: none; \}/);
	assert.match(css, /\.settings-back \{ display: none; \}/, 'Back only in a narrow page');
});

// The wiring, on the BUILT bundle (dist/webroot/bundle.js, after build.js):
// the patch above is only worth anything if the bundler applies it (Clew-boss,
// 2026-12-02: the onLoad call commented out failed no node test). Each of the
// module's five functions is found by its own body, minified, and must be
// called with the view; and the module is in the bundle at all.
test('the built app carries the narrow layout: each of the five calls, with the view', () => {
	const bundle = fs.readFileSync(path.join(root, 'dist', 'webroot', 'bundle.js'), 'utf8');
	assert.ok(bundle.includes('"aria-label","Back to Settings"'), 'settings-narrow.js is bundled');
	const named = {
		watchSettingsWidth: /function ([\w$]+)\([\w$]+\)\{if\(typeof ResizeObserver!="function"\)/,
		adaptSettings: /function ([\w$]+)\([\w$]+\)\{let [\w$]+=[\w$]+\.querySelector\(":scope > \.settings-main"\)/,
		narrowShow: /function ([\w$]+)\([\w$]+\)\{[\w$]+=!1,[\w$]+\([\w$]+,\{type:"show"\}\)\}/,
		narrowTap: /function ([\w$]+)\([\w$]+,[\w$]+,[\w$]+\)\{return![\w$]+\|\|/,
		narrowSearched: /function ([\w$]+)\([\w$]+,[\w$]+\)\{let [\w$]+=[\w$]+\.querySelector\("\.settings-nav-none"\)/,
	};
	for (const [fn, re] of Object.entries(named)) {
		const name = re.exec(bundle)?.[1];
		assert.ok(name, `${fn} is in the bundle`);
		assert.ok(bundle.includes(`${name}(this`), `the settings view calls ${fn} (${name})`);
	}
	assert.match(bundle, /this\.listen\(\{on:\(\)=>[\w$]+\(this\)\},"width",null\)/, 'the width watched while connected');
	assert.match(bundle, /[\w$]+\(this,[\w$]+\.id,!!this\.#[\w$]+&&[\w$]+\.count\.textContent!==""\)\|\|/, 'a tap asks the narrow layout before upstream ends the search');
});
