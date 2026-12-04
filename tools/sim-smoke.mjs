// Run one of Clew-app's smoke scenarios (or one of this port's) in the
// simulator, on a fixture vault of its own. Headless: simctl only, never
// Simulator.app, never a keystroke.
//
//   node tools/sim-smoke.mjs <Clew.app> <scenario.js> [--fixture <dir>]
//        [--name <vault name>] [--seconds <n>] [--sim <udid>] [--out <dir>]
//        [--collect <dir>]… [--default <key>=<value>]… [--seed <dir>=<path>]…
//        [--frame-script <file.js>] [--frame-match <substring>]
//
// The fixture folder is copied into the app's Documents as the vault (an
// empty one without --fixture) and opened by path, so it is untrusted, as
// Clew-app's smoke vaults are. The scenario runs as the app page's ClewSmokeJS
// (top-level await allowed), as Clew-app's own runs under CLEW_SMOKE:
//   - its `console.log('smoke-…')` lines are its results; they are collected
//     here and printed, in order;
//   - `await window.__clewSmokeShot('name')` screenshots the simulator into
//     --out as name.png (the Mac polls every 100 ms; the call returns after
//     2.5 s, the shot long taken);
//   - `window.__clewSmokeData` is the data container's Documents path, for a
//     scenario that checks what the app wrote.
// --collect copies a folder of the app's data container (`tmp`, where a
// share sheet's file is written; `Documents/Exports`) into --out/collected/
// before the app goes: what the app made, read on the Mac (pdftotext).
// --default sets one of the app's defaults (a Debug build's smoke answers,
// such as ClewSmokeExportDir) for the run, and removes it after.
// --seed <dir>=<container path> copies a folder into the data container
// (e.g. `Documents/.Trash`) after the fixture, before the scenario's launches.
// --frame-script runs a Clew-app frame script (smoke/*-frame.js) in the
// preview documents whose URL holds --frame-match, once the scenario has
// ended, as desktop's CLEW_SMOKE_FRAME_SCRIPT and CLEW_SMOKE_FRAME_MATCH do: a
// Debug build's ClewSmokeFrameJS (WebHost.swift) waits in each such document
// for the page's word, and its `smoke-…` lines join the scenario's, after
// `smoke-frames: <n> matching <match>` as on desktop.
// Writes lines.json (and the shots) into --out. Always ends with the app
// terminated and uninstalled, its defaults removed and the simulator shut
// down. Exit status 0 when the scenario finished, 1 otherwise; whether its
// lines say what they should is the caller's to judge.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const [appPath, scenarioPath] = args;
if (!appPath || !fs.existsSync(path.join(appPath, 'Info.plist')) || !scenarioPath || !fs.existsSync(scenarioPath)) {
	console.error('usage: node tools/sim-smoke.mjs <Clew.app> <scenario.js> [--fixture <dir>] [--name <vault>] [--seconds <n>] [--sim <udid>] [--out <dir>]');
	process.exit(2);
}
const SIM = option('--sim', '90DCB612-1B85-4E1A-A17A-DBEB98F6C36D');
const OUT = option('--out', fs.mkdtempSync(path.join(os.tmpdir(), 'clew-sim-smoke-')));
const FIXTURE = option('--fixture', null);
const VAULT_NAME = option('--name', 'Smoke Vault');
const SECONDS = Number(option('--seconds', '90'));
const COLLECT = args.flatMap((a, i) => (a === '--collect' ? [args[i + 1]] : []));
const DEFAULTS = args.flatMap((a, i) => (a === '--default' ? [args[i + 1].split(/=(.*)/s).slice(0, 2)] : []));
const SEEDS = args.flatMap((a, i) => (a === '--seed' ? [args[i + 1].split(/=(.*)/s).slice(0, 2)] : []));
const FRAME_SCRIPT = option('--frame-script', null);
const FRAME_MATCH = option('--frame-match', '');
if (FRAME_SCRIPT) DEFAULTS.push(['ClewSmokeFrameJS', fs.readFileSync(FRAME_SCRIPT, 'utf8')], ['ClewSmokeFrameMatch', FRAME_MATCH]);
const APP = 'org.jmckalex.clew.ios';
process.env.DEVELOPER_DIR ??= '/Applications/Xcode.app/Contents/Developer';
fs.mkdirSync(OUT, { recursive: true });

const simctl = (...a) => execFileSync('xcrun', ['simctl', ...a], { encoding: 'utf8' }).trim();
const quietly = (...a) => spawnSync('xcrun', ['simctl', ...a], { encoding: 'utf8' });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const container = () => simctl('get_app_container', SIM, APP, 'data');
const readKv = (vault) => {
	try { return JSON.parse(fs.readFileSync(path.join(vault, 'clewdata.json'), 'utf8')); } catch { return {}; }
};

/** One launch with `smoke` as ClewSmokeJS; `shot:<name>` phases are screenshots. */
async function launch(smoke, { vault, seconds }) {
	quietly('terminate', SIM, APP);
	const kv = readKv(vault);
	for (const key of Object.keys(kv)) if (key.startsWith('smoke/')) delete kv[key];
	if (fs.existsSync(path.join(vault, 'clewdata.json'))) fs.writeFileSync(path.join(vault, 'clewdata.json'), JSON.stringify(kv));
	simctl('spawn', SIM, 'defaults', 'write', APP, 'ClewSmokeJS', '-string', smoke);
	simctl('launch', SIM, APP);
	const t0 = Date.now();
	const seen = new Set();
	while (Date.now() - t0 < seconds * 1000) {
		const now = readKv(vault);
		const phase = now['smoke/phase'] ?? null;
		if (phase && !seen.has(phase)) {
			seen.add(phase);
			if (phase.startsWith('shot:')) {
				const name = phase.slice(5).split('#')[0];
				simctl('io', SIM, 'screenshot', path.join(OUT, `${name}.png`));
			}
			if (phase === 'done') break;
		}
		await sleep(100);
	}
	const kvEnd = readKv(vault);
	quietly('spawn', SIM, 'defaults', 'delete', APP, 'ClewSmokeJS');
	quietly('terminate', SIM, APP);
	return { phases: [...seen], lines: kvEnd['smoke/lines'] ?? null, error: kvEnd['smoke/error'] ?? null };
}

// A scenario's `window.__clewSmokeInput` queue (Clew-app's main.js runs it
// over CDP, real input through Chromium's pipeline), EMULATED in the page:
// the iPad's web view has no such door. What it is and is not:
//   - keys are synthetic KeyboardEvents at the focused element, with the
//     legacy keyCode a real key carries (CodeMirror reads it for ⌥ chords:
//     a Mac's ⌥⌘E is key "´" on code "KeyE"). Enter, Backspace and Delete
//     take CodeMirror's own iOS path — held as a pending key, then run
//     through the keymap — so each waits 300 ms after it;
//   - text is typed a character at a time with execCommand('insertText'),
//     which WebKit sends through beforeinput and input as typing does;
//   - clicks and moves are pointer and mouse events (pointerType 'mouse', a
//     trackpad's) at document.elementFromPoint, with modifiers and `hold`;
//     a press not prevented focuses the field it lands on, as a real one does.
// Not the touch screen, not the on-screen keyboard, not a hardware
// keyboard: what those do in WebKit's own input pipeline is a device's to
// show. Unsupported entries (a frame click, a native menu) are logged as
// `smoke-input: skipped …` and passed over, as is a target not found. After the queue, 500 ms, as the Mac waits.
const INPUT_EMULATION = `
window.__clewSmokeRunInput = async (queue) => {
	const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
	const NAMED = { Enter: 13, Tab: 9, Backspace: 8, Escape: 27, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, PageUp: 33, PageDown: 34, ' ': 32 };
	const PUNCT = { ';': 186, '=': 187, ',': 188, '-': 189, '.': 190, '/': 191, '\`': 192, '[': 219, ']': 221, "'": 222 };
	const keyCodeOf = (key, code) => {
		if (NAMED[key]) return NAMED[key];
		const m = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(code || '');
		if (m) return (m[1] || m[2]).charCodeAt(0);
		if (key.length === 1 && /[a-z0-9]/i.test(key)) return key.toUpperCase().charCodeAt(0);
		return PUNCT[key] || 0;
	};
	const mods = (m) => ({ altKey: Boolean(m & 1), ctrlKey: Boolean(m & 2), metaKey: Boolean(m & 4), shiftKey: Boolean(m & 8) });
	const key = (type, k, code, m) => {
		const e = new KeyboardEvent(type, { key: k, code: code || '', bubbles: true, cancelable: true, composed: true, ...mods(m) });
		const kc = keyCodeOf(k, code);
		Object.defineProperty(e, 'keyCode', { get: () => kc });
		Object.defineProperty(e, 'which', { get: () => kc });
		return e;
	};
	const focused = () => document.activeElement || document.body;
	const point = (at) => {
		if (at.selector) {
			const r = document.querySelector(at.selector)?.getBoundingClientRect();
			return r && r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
		}
		return at;
	};
	const mouse = (el, type, at, m, extra = {}) => {
		const init = { bubbles: true, cancelable: true, composed: true, clientX: at.x, clientY: at.y, view: window, ...mods(m), ...extra };
		const E = type.startsWith('pointer') ? PointerEvent : MouseEvent;
		return el.dispatchEvent(new E(type, type.startsWith('pointer') ? { pointerId: 1, pointerType: 'mouse', isPrimary: true, ...init } : init));
	};
	for (const ev of queue) {
		if (ev.wait) { await sleep(ev.wait); continue; }
		if (ev.until) {
			const t0 = Date.now();
			const ms = ev.until.ms ?? 15000;
			while (!document.querySelector(ev.until.selector) && Date.now() - t0 < ms) await sleep(50);
			if (!document.querySelector(ev.until.selector)) console.log('smoke-input: until found no ' + ev.until.selector + ' in ' + ms + ' ms');
			continue;
		}
		const at0 = ev.click || ev.tripleClick || ev.move;
		if (at0) {
			const at = point(at0);
			if (!at) { console.log('smoke-input: found no ' + at0.selector); continue; }
			const el = document.elementFromPoint(at.x, at.y);
			if (!el) { console.log('smoke-input: hit nothing at ' + at.x + ',' + at.y); continue; }
			const m = ev.modifiers || 0;
			mouse(el, 'pointerover', at, m); mouse(el, 'pointermove', at, m); mouse(el, 'mouseover', at, m); mouse(el, 'mousemove', at, m);
			if (!ev.move) {
				const button = ev.button === 'right' ? 2 : 0;
				for (let n = 1; n <= (ev.tripleClick ? 3 : 1); n++) {
					mouse(el, 'pointerdown', at, m, { button, buttons: 1 << button });
					// A press focuses what it lands on, unless a handler says no —
					// the browser's default action, which a synthetic press lacks.
					if (mouse(el, 'mousedown', at, m, { button, buttons: 1 << button, detail: n })) {
						const f = el.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""], [tabindex]');
						if (f && f !== document.activeElement) f.focus();
					}
					if (ev.hold) await sleep(ev.hold);
					mouse(el, 'pointerup', at, m, { button });
					mouse(el, 'mouseup', at, m, { button, detail: n });
					mouse(el, button === 2 ? 'contextmenu' : 'click', at, m, { button, detail: n });
				}
			}
		} else if (typeof ev.text === 'string') {
			for (const ch of ev.text) {
				const t = focused();
				const go = t.dispatchEvent(key('keydown', ch, '', 0));
				if (go) document.execCommand('insertText', false, ch);
				focused().dispatchEvent(key('keyup', ch, '', 0));
				await sleep(25);
			}
		} else if (ev.combo) {
			const { key: k, code, modifiers = 0, text } = ev.combo;
			const t = focused();
			const go = t.dispatchEvent(key('keydown', k, code, modifiers));
			if (go && text) document.execCommand('insertText', false, text === '\\r' ? '\\n' : text);
			focused().dispatchEvent(key('keyup', k, code, modifiers));
			if (k === 'Enter' || k === 'Backspace' || k === 'Delete') await sleep(300);
		} else {
			console.log('smoke-input: skipped ' + JSON.stringify(ev).slice(0, 80));
			continue;
		}
		await sleep(ev.delay ?? 30);
	}
	await sleep(500);
};
`;

// The frame: waits for the shim, opens the fixture vault if another is open
// (a fresh page follows; this launch ends there), and otherwise runs the
// scenario with console.log('smoke-…') collected, then its input queue.
const frame = (body, { vault, documents }) => `${INPUT_EMULATION}
const kv = async (key, value) => { await window.__clew.ipc.invoke('clew:kv-set', { key, value }); await window.__clewNative.flush(); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(async () => {
	const lines = [];
	const log = console.log;
	console.log = (...a) => { const s = a.map(String).join(' '); if (s.startsWith('smoke-')) lines.push(s); return log.apply(console, a); };
	let shots = 0;
	window.__clewSmokeShot = async (name) => {
		const phase = 'shot:' + name + '#' + (++shots);
		await kv('smoke/lines', lines);
		await kv('smoke/phase', phase);
		await sleep(2500);
	};
	window.__clewSmokeData = ${JSON.stringify(documents)};
	try {
		for (let i = 0; i < 150 && !window.__clewShim?.services?.vaults; i++) await sleep(100);
		const vaults = window.__clewShim.services.vaults;
		for (let i = 0; i < 150 && !window.__clew?.vaultStore?.vault; i++) await sleep(100);
		if (vaults.name !== ${JSON.stringify(VAULT_NAME)}) {
			await window.__clew.ipc.invoke('clew:vault-open-path', { path: ${JSON.stringify(vault)} });
			await sleep(60000);
			return;
		}
		await (async () => {
${body}
		})();
		if (Array.isArray(window.__clewSmokeInput)) await window.__clewSmokeRunInput(window.__clewSmokeInput);
		if (${JSON.stringify(Boolean(FRAME_SCRIPT))}) {
			// The frame script (--frame-script): every iframe, through shadow
			// roots too, is told to run it; the matching ones answer.
			const frames = [];
			const walk = (root) => { for (const el of root.querySelectorAll('*')) { if (el.tagName === 'IFRAME') frames.push(el); if (el.shadowRoot) walk(el.shadowRoot); } };
			walk(document);
			const answers = [];
			const hear = (event) => { if (Array.isArray(event.data?.clewSmokeFrameLines)) answers.push(event.data.clewSmokeFrameLines); };
			window.addEventListener('message', hear);
			for (const f of frames) { try { f.contentWindow.postMessage({ clewSmokeFrameRun: true }, '*'); } catch {} }
			for (let i = 0; i < 100 && !answers.length; i++) await sleep(100);
			await sleep(1500);
			window.removeEventListener('message', hear);
			if (${JSON.stringify(FRAME_MATCH)}) console.log('smoke-frames: ' + answers.length + ' matching ' + ${JSON.stringify(FRAME_MATCH)});
			for (const line of answers.flat()) if (line.startsWith('smoke-')) console.log(line);
		}
	} catch (err) {
		await kv('smoke/error', String(err?.stack ?? err));
	}
	await kv('smoke/lines', lines);
	await kv('smoke/phase', 'done');
}, 0);
'started';`;

let exitCode = 1;
try {
	simctl('bootstatus', SIM, '-b');
	quietly('uninstall', SIM, APP);
	simctl('install', SIM, appPath);
	// A first launch seeds the demo vault and opens it.
	simctl('launch', SIM, APP);
	let data = container();
	for (let i = 0; i < 300 && !fs.existsSync(path.join(data, 'Documents', 'Demo Vault', 'Welcome.md')); i++) await sleep(100);
	await sleep(3000);
	quietly('terminate', SIM, APP);
	data = container();
	const documents = path.join(data, 'Documents');
	const vault = path.join(documents, VAULT_NAME);
	fs.rmSync(vault, { recursive: true, force: true });
	if (FIXTURE) fs.cpSync(FIXTURE, vault, { recursive: true });
	else fs.mkdirSync(vault, { recursive: true });
	// --seed: more of the data container as a scenario needs it (another
	// vault in Documents, what an older build left in Documents/.Trash).
	for (const [from, rel] of SEEDS) fs.cpSync(from, path.join(data, rel), { recursive: true });
	const body = fs.readFileSync(scenarioPath, 'utf8');
	for (const [key, value] of DEFAULTS) simctl('spawn', SIM, 'defaults', 'write', APP, key, '-string', value);
	// The first launch switches to the fixture vault; the second runs.
	await launch(frame('', { vault, documents }), { vault, seconds: 20 });
	const run = await launch(frame(body, { vault, documents }), { vault, seconds: SECONDS });
	if (run.error) console.log(`ERROR ${run.error}`);
	for (const line of run.lines ?? []) console.log(line);
	fs.writeFileSync(path.join(OUT, 'lines.json'), JSON.stringify(run, null, '\t'));
	for (const rel of COLLECT) {
		const from = path.join(container(), rel);
		if (fs.existsSync(from)) fs.cpSync(from, path.join(OUT, 'collected', rel), { recursive: true });
	}
	exitCode = run.phases.includes('done') && !run.error ? 0 : 1;
	if (!run.phases.includes('done')) console.log(`the scenario did not finish in ${SECONDS} s (phases ${JSON.stringify(run.phases)})`);
} catch (err) {
	console.log(`the run itself failed: ${err?.stack ?? err}`);
} finally {
	quietly('spawn', SIM, 'defaults', 'delete', APP, 'ClewSmokeJS');
	for (const [key] of DEFAULTS) quietly('spawn', SIM, 'defaults', 'delete', APP, key);
	quietly('terminate', SIM, APP);
	quietly('uninstall', SIM, APP);
	quietly('shutdown', SIM);
	if (spawnSync('pgrep', ['-x', 'Simulator']).status === 0) spawnSync('killall', ['Simulator']);
	console.log(`results in ${OUT}`);
	process.exitCode = exitCode;
}
