// Autocorrect's attribute follows its setting at once (scripts/build.js
// #autocorrectSubscribePatch; the owner's Q2 answer "(A) Show it, off",
// 2026-12-01; Clew-app's queued item (c), to this shape). Upstream's
// `autocorrect="on"` is a function source, read at the editor's next update
// only; the patch subscribes, as spellcheck.js does for its own setting. Here:
// the patch is that and nothing else, and the patched plugin — bundled from
// the vendored file — makes an update when, and only when, enabled() flips,
// and unsubscribes when destroyed. The attribute on a real editor is the
// simulator's to measure (tools/sim-settings-checks.mjs, `attr`).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import { EditorState } from '@codemirror/state';
import { autocorrectSubscribePatch, noteAutocorrectSubscribePatch } from '../scripts/build.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const editorDir = path.join(root, 'vendor', 'clew', 'renderer', 'editor');
const vendorAutocorrect = fs.readFileSync(path.join(editorDir, 'autocorrect.js'), 'utf8');
const vendorSpellcheck = fs.readFileSync(path.join(editorDir, 'spellcheck.js'), 'utf8');

let patchedModule;
before(async () => {
	// The patched file, bundled into dist/check (git-ignored) so its packages
	// resolve to the ones this test uses — not dist/test, whose files a bare
	// `node --test` would run as tests (Clew-boss found the count move by one).
	const outfile = path.join(root, 'dist', 'check', 'autocorrect-patched.mjs');
	await esbuild.build({
		stdin: { contents: autocorrectSubscribePatch(vendorAutocorrect), resolveDir: editorDir, sourcefile: 'autocorrect.js', loader: 'js' },
		bundle: true, format: 'esm', platform: 'neutral', packages: 'external', outfile, logLevel: 'silent',
	});
	patchedModule = await import(pathToFileURL(outfile).href);
});

test('the patch: a `subscribe` option, a no-op effect on a flip, unsubscribed when destroyed — and nothing else', () => {
	const src = autocorrectSubscribePatch(vendorAutocorrect);
	assert.match(src, /import \{ Transaction, Prec, StateEffect \} from '@codemirror\/state';/);
	assert.match(src, /const refresh = StateEffect\.define\(\);/);
	assert.match(src, /export function autocorrect\(\{ enabled, spelling = \(\) => globalThis\.window\?\.clew\?\.spelling, subscribe \}\)/);
	assert.match(src, /this\.off = subscribe\?\.\(\(\) => \{\n\t\t\t\tconst now = enabled\(this\.view\.state\);\n\t\t\t\tif \(now !== this\.was\) \{ this\.was = now; this\.view\.dispatch\(\{ effects: refresh\.of\(null\) \}\); \}/);
	assert.match(src, /\t\tdestroy\(\) \{ this\.off\?\.\(\); \}\n\t\}\);/);
	const undone = src
		.replace('Prec, StateEffect }', 'Prec }')
		.replace("/** The setting changed: re-read it. */\nconst refresh = StateEffect.define();\n", '')
		.replace(', subscribe })', ' })')
		.replace(/\t\t\t\/\/ The attribute below is a function source[\s\S]*?\t\t\t\}\);\n/, '')
		.replace('\t\t\tthis.was = enabled(u.state);\n', '')
		.replace('\n\t\tdestroy() { this.off?.(); }\n', '');
	assert.equal(undone, vendorAutocorrect);
});

test('noteAutocorrect subscribes to the settings store, as noteSpellcheck does — and nothing else', () => {
	const src = noteAutocorrectSubscribePatch(vendorSpellcheck);
	assert.match(src, /export const noteAutocorrect = \(\) => autocorrect\(\{\n\tenabled: [^\n]*\n[^\n]*\n\tsubscribe: \(fn\) => settingsStore\.on\('settings-changed', fn\),\n\}\);/);
	// noteSpellcheck's own line is the same; the added one is the last.
	const line = "\tsubscribe: (fn) => settingsStore.on('settings-changed', fn),\n";
	const at = src.lastIndexOf(line);
	assert.equal(src.slice(0, at) + src.slice(at + line.length), vendorSpellcheck);
});

/** The patched extension over a stand-in view: what it dispatches. */
function rig({ subscribe = true } = {}) {
	const rigState = { on: false, listener: null, unsubscribed: false, dispatched: [] };
	const ext = patchedModule.autocorrect({
		enabled: () => rigState.on,
		spelling: () => null, // the iPad: no checker, the keyboard corrects
		subscribe: subscribe ? (fn) => { rigState.listener = fn; return () => { rigState.unsubscribed = true; }; } : undefined,
	});
	const view = { state: EditorState.create({ doc: 'Some prose.' }), dispatch: (spec) => rigState.dispatched.push(spec) };
	const plugin = ext[0].create(view);
	const attributes = () => ext[2].value(view);
	return { rigState, plugin, attributes };
}

test('a flip of the setting makes an update at once; no flip, none', () => {
	const { rigState, attributes } = rig();
	assert.equal(attributes(), null, 'off: CodeMirror\'s own autocorrect="off" stands');
	rigState.listener();
	assert.equal(rigState.dispatched.length, 0, 'a settings change that leaves it off: nothing');
	rigState.on = true;
	rigState.listener();
	assert.equal(rigState.dispatched.length, 1, 'turned on: one update');
	assert.ok(rigState.dispatched[0].effects && !rigState.dispatched[0].changes, 'an effect, no change to the note');
	assert.deepEqual(attributes(), { autocorrect: 'on' }, 'which reads the attribute again: on');
	rigState.listener();
	assert.equal(rigState.dispatched.length, 1, 'another settings change, still on: nothing');
	rigState.on = false;
	rigState.listener();
	assert.equal(rigState.dispatched.length, 2, 'turned off: one update');
	assert.equal(attributes(), null);
});

test('destroyed: unsubscribed; with no `subscribe` (upstream\'s other callers) nothing changes', () => {
	const { rigState, plugin } = rig();
	plugin.destroy();
	assert.equal(rigState.unsubscribed, true);
	const bare = rig({ subscribe: false });
	assert.equal(bare.rigState.listener, null);
	assert.doesNotThrow(() => bare.plugin.destroy());
});

// The wiring, on the BUILT bundle (dist/webroot/bundle.js, after build.js):
// the patches above are only worth anything if the bundler applies them
// (Clew-boss, 2026-12-02). The autocorrect plugin subscribes, keeps `was`
// on each update, unsubscribes; noteAutocorrect passes the settings store.
test('the built app carries the subscription: the plugin\'s and noteAutocorrect\'s', () => {
	const bundle = fs.readFileSync(path.join(root, 'dist', 'webroot', 'bundle.js'), 'utf8');
	assert.match(bundle, /this\.recent=\[\],this\.was=[\w$]+\([\w$]+\.state\),this\.off=[\w$]+\?\.\(\(\)=>\{let [\w$]+=[\w$]+\(this\.view\.state\);[\w$]+!==this\.was&&\(this\.was=[\w$]+,this\.view\.dispatch\(\{effects:[\w$]+\.of\(null\)\}\)\)\}\)\}/,
		'the constructor subscribes, and a flip dispatches an effect');
	assert.match(bundle, /\}\)\}update\([\w$]+\)\{if\(this\.was=[\w$]+\([\w$]+\.state\),/, 'each update keeps `was`');
	assert.match(bundle, /this\.recent=this\.recent\.filter\([^]{0,160}?,!0\)\}destroy\(\)\{this\.off\?\.\(\)\}\}\);return\[/, 'destroyed: unsubscribed');
	assert.match(bundle, /get\("autocorrect"\)===!0&&[\w$]+\.get\("spellcheck"\)!==!1&&[\w$]+\.doc\.length<=[\w$]+,subscribe:([\w$]+)=>[\w$]+\.on\("settings-changed",\1\)\}/,
		'noteAutocorrect subscribes to the settings store');
});
