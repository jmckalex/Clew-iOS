// A proof's ∎ on the proof's own last line (Clew-app 39d49bd, preview.css;
// the owner's "Fix the ∎", 2026-12-01), measured in the simulator with
// Clew-app's OWN scenario and frame script, verbatim:
//   smoke/proof-end-scenario.js   opens Proofs.md in reading view and prints
//                                 it (clew:export-notes-print)
//   smoke/proof-end-frame.js      run in the reading view's document once
//                                 the scenario has ended (tools/sim-smoke.mjs
//                                 --frame-script, WebHost.swift's
//                                 ClewSmokeFrameJS): one `smoke-qed-frame:`
//                                 line a proof
// over Proofs.md from Clew-app's smoke/make-proof-end-vault.mjs. Each line is
// held to the values smoke/README.md records for the Mac, field by field (the
// README quotes the fields each case is about, not whole lines); the printed
// PDF is read on the Mac with `pdftotext -bbox`: each ∎ on the line of its
// proof's last words, the equation's on a line of its own under "(1)".
//
//   node tools/sim-proof-checks.mjs <Clew.app> <Clew-app dir> [--out <dir>]
// Headless; ends with the app uninstalled and the simulator shut down.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const [appPath, upstream] = args;
const OUT = args.includes('--out') ? args[args.indexOf('--out') + 1] : fs.mkdtempSync(path.join(os.tmpdir(), 'clew-sim-proof-'));
if (!appPath || !upstream) {
	console.error('usage: node tools/sim-proof-checks.mjs <Clew.app> <Clew-app dir> [--out <dir>]');
	process.exit(2);
}
const pdftotext = ['/opt/homebrew/bin', '/usr/local/bin', '/Library/TeX/texbin'].map((d) => path.join(d, 'pdftotext')).find((f) => fs.existsSync(f));
const VAULT = 'Proof Notes';
// make-proof-end-vault.mjs makes the folder itself (it refuses one that exists).
const fixtureParent = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-proof-fixture-'));
const fixture = path.join(fixtureParent, 'vault');
execFileSync(process.execPath, [path.join(upstream, 'smoke', 'make-proof-end-vault.mjs'), fixture]);
fs.mkdirSync(path.join(fixture, 'PDFs'));

const run = spawnSync(process.execPath, [path.join(root, 'tools', 'sim-smoke.mjs'), appPath, path.join(upstream, 'smoke', 'proof-end-scenario.js'),
	'--fixture', fixture, '--name', VAULT, '--seconds', '150', '--out', OUT,
	'--frame-script', path.join(upstream, 'smoke', 'proof-end-frame.js'), '--frame-match', 'Proofs.md',
	'--default', `ClewSmokeExportDir=${VAULT}/PDFs`, '--collect', `Documents/${VAULT}/PDFs`], { encoding: 'utf8' });
fs.rmSync(fixtureParent, { recursive: true, force: true });
process.stdout.write(run.stdout);

const verdicts = [];
const verdict = (name, ok, detail) => {
	verdicts.push({ name, ok: Boolean(ok), detail });
	console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

// The reading view: the frame script's lines, by case.
const frameLines = run.stdout.split('\n').filter((l) => l.startsWith('smoke-qed-frame: ')).map((l) => l.slice('smoke-qed-frame: '.length));
const cases = Object.fromEntries(frameLines.map((l) => {
	const [label, ...fields] = l.split(' ');
	return [label, Object.fromEntries(fields.map((f) => f.split(/=(.*)/s).slice(0, 2)))];
}));
/** Every field the README records for a case, as it records it — `dy`, the
 *  ∎'s bottom less its line's, within a pixel: the iPad's fonts are not the
 *  Mac's Chromium's (said in the detail when it is not the Mac's exactly). */
const holds = (label, want) => {
	const got = cases[label];
	if (!got) return [false, `${label}: no line`];
	const same = (k, v) => (k === 'dy' ? Math.abs(Number(got[k]) - Number(v)) <= 1 : got[k] === v);
	const wrong = Object.entries(want).filter(([k, v]) => !same(k, v)).map(([k, v]) => `${k}=${got[k]} (Mac ${v})`);
	const pixel = Object.entries(want).filter(([k, v]) => same(k, v) && got[k] !== v).map(([k, v]) => `${k}=${got[k]} (Mac ${v}, a font pixel)`);
	const said = Object.entries(want).filter(([k, v]) => got[k] === v).map(([k, v]) => `${k}=${v}`);
	return [!wrong.length, `${label} ${[...wrong, ...pixel, ...said].join(' ')}`];
};
verdict('the frame script ran in the reading view of Proofs.md, one line a proof',
	run.stdout.includes('smoke-frames: 1 matching Proofs.md') && frameLines.length === 7, `${frameLines.length} lines`);
const EVERY = { 'into-next': 'false', 'over-content': 'false' };
const README = {
	Text: { parent: 'p', 'on-last-line': 'true', dy: '2', right: '0', float: 'right' },
	List: { 'on-last-line': 'true', dy: '2', right: '0', reserved: 'true' },
	Long: { 'on-last-line': 'true', dy: '2', right: '0', reserved: 'true' },
	Numbered: { 'on-last-line': 'true', dy: '2', right: '0', reserved: 'true' },
	Display: { 'on-last-line': 'true', dy: '0' },
	Code: { 'on-last-line': 'true', dy: '4', right: '14', reserved: 'true' },
	Equation: { 'on-last-line': 'false', 'over-number': 'false' },
};
for (const [label, want] of Object.entries(README)) {
	const [ok, detail] = holds(label, { ...EVERY, ...want });
	verdict(`reading view, ${label}: as the README records for the Mac`, ok, detail);
}

// The PDF: words and their boxes, page by page.
const printed = (() => {
	const line = run.stdout.split('\n').find((l) => l.startsWith('smoke-qed: printed ')) ?? '';
	try { return JSON.parse(line.slice('smoke-qed: printed '.length)); } catch { return null; }
})();
const pdfDir = path.join(OUT, 'collected', 'Documents', VAULT, 'PDFs');
const pdf = fs.existsSync(pdfDir) ? fs.readdirSync(pdfDir).find((n) => n.endsWith('.pdf')) : null;
verdict('printed: one PDF', pdf && Array.isArray(printed) && printed.length === 1, JSON.stringify(printed));
const words = [];
if (pdf && pdftotext) {
	const xml = execFileSync(pdftotext, ['-bbox', path.join(pdfDir, pdf), '-'], { encoding: 'utf8' });
	let page = 0;
	for (const m of xml.matchAll(/<page |<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)) {
		if (m[0] === '<page ') { page++; continue; }
		words.push({ page, x0: +m[1], y0: +m[2], x1: +m[3], y1: +m[4], text: m[5].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>') });
	}
}
/** The words on the ∎'s line (same page, overlapping vertically), in order.
 *  MathJax draws a formula as paths, so a display's line has no words but
 *  the ∎: that case is read by where the ∎ lies instead (below). */
const lineOf = (w) => words.filter((o) => o.page === w.page && o.y0 < w.y1 - 1 && w.y0 < o.y1 - 1).sort((a, b) => a.x0 - b.x0).map((o) => o.text).join(' ');
const marks = words.filter((w) => w.text === '∎');
const lines = marks.map(lineOf);
fs.writeFileSync(path.join(OUT, 'qed-lines.json'), JSON.stringify(lines, null, '\t'));
verdict('the PDF: seven ∎', marks.length === 7, JSON.stringify(lines));
const PDF_LINES = [
	['Text', (l) => /wraps onto a second line\. ∎$/.test(l)],
	['List', (l) => /the second point ∎$/.test(l)],
	['Long', (l) => /goes ∎$/.test(l) && !/After/.test(l)],
	['Numbered', (l) => /2\. the second step ∎$/.test(l)],
	['Display', (l) => l === '∎'],
	['Code', (l) => /let total = 1; ∎$/.test(l)],
	['Equation', (l) => l === '∎'],
];
PDF_LINES.forEach(([label, ok], i) => verdict(`the PDF, ${label}: the ∎ on its line, never the next paragraph's`, lines[i] !== undefined && ok(lines[i]), JSON.stringify(lines[i])));
/** The first word of a line that starts with `text`, as {page, y0, y1}. */
const lineStarting = (text) => {
	const [first, ...rest] = text.split(' ');
	return words.find((w, i) => w.text === first && rest.every((t, j) => words[i + 1 + j]?.text === t));
};
const at = (w) => (w ? `p${w.page} y=${w.y0.toFixed(1)}–${w.y1.toFixed(1)} x1=${w.x1.toFixed(1)}` : 'missing');
// The display's ∎: below the line before the display, above the paragraph
// after the proof, at the column's right like the text case's — on the
// formula's line, which pdftotext cannot read.
const intro = lineStarting('Display case.');
const afterDisplay = lineStarting('After the display case.');
const dMark = marks[4];
verdict('the PDF, Display: the ∎ between the display\'s first line and the paragraph after the proof, at the right',
	intro && afterDisplay && dMark && dMark.page === afterDisplay.page && dMark.y0 > intro.y1 && dMark.y1 <= afterDisplay.y0 + 0.5 && Math.abs(dMark.x1 - marks[0].x1) < 1,
	`intro ${at(intro)}; ∎ ${at(dMark)}; after ${at(afterDisplay)}; the text case's ∎ x1=${marks[0]?.x1.toFixed(1)}`);
// The equation's ∎ under its number: below "(1)", at the column's right (the
// text case's ∎'s right edge), above the paragraph after the proof.
const one = words.find((w) => w.text === '(1)');
const eqMark = marks[6];
const afterEq = lineStarting('After the equation case.');
verdict('the PDF, Equation: a line of its own under "(1)", inside the proof',
	one && eqMark && afterEq && eqMark.page === one.page && eqMark.y0 >= one.y1 - 0.5 && eqMark.y1 <= afterEq.y0 + 0.5 && Math.abs(eqMark.x1 - marks[0].x1) < 1,
	`(1) ${at(one)}; ∎ ${at(eqMark)}; after ${at(afterEq)}; the text case's ∎ x1=${marks[0]?.x1.toFixed(1)}`);

const failed = verdicts.filter((v) => !v.ok).length;
fs.writeFileSync(path.join(OUT, 'verdicts.json'), JSON.stringify(verdicts, null, '\t'));
console.log(`${verdicts.length - failed}/${verdicts.length} passed; results in ${OUT}`);
process.exitCode = failed || run.status ? 1 : 0;
