// Reading and writing on the iPad after Clew-app 5046097…a2a0e7b, measured in
// the simulator. Runs tools/sim-scenarios/reading-scenario.js through
// tools/sim-smoke.mjs on an empty vault, then reads what the app wrote into
// tmp/ for the share sheet:
//   spell     source mode and live edit: the content spellcheck="true", a
//             misspelt word in prose checked, a code span, maths, a link's
//             target and a citation not (spellcheck="false", or drawn as a
//             widget, which nothing checks); the setting off and on again
//   spaced    ParaS.pdf (pdftotext -bbox): every paragraph at the margin,
//             space between paragraphs beyond the line pitch
//   indented  ParaI.pdf: the paragraph after the heading at the margin, the
//             next ones indented, no space beyond the line pitch
//   html      ParaI.html, shared indented: data-paragraphs="indented"
//   callout   a callout ends at its last `>` line, in reading view and live
//             edit
//
//   node tools/sim-reading-checks.mjs <Clew.app> [--out <dir>]
// Headless; ends with the app uninstalled and the simulator shut down.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const appPath = args[0];
const OUT = args.includes('--out') ? args[args.indexOf('--out') + 1] : fs.mkdtempSync(path.join(os.tmpdir(), 'clew-sim-reading-'));
if (!appPath) {
	console.error('usage: node tools/sim-reading-checks.mjs <Clew.app> [--out <dir>]');
	process.exit(2);
}
const pdftotext = ['/opt/homebrew/bin', '/usr/local/bin', '/Library/TeX/texbin'].map((d) => path.join(d, 'pdftotext')).find((f) => fs.existsSync(f));
const run = spawnSync(process.execPath, [path.join(root, 'tools', 'sim-smoke.mjs'), appPath, path.join(root, 'tools', 'sim-scenarios', 'reading-scenario.js'),
	'--seconds', '150', '--out', OUT, '--collect', 'tmp'], { encoding: 'utf8' });
process.stdout.write(run.stdout);
const lines = run.stdout.split('\n').filter((l) => l.startsWith('smoke-reading: ')).map((l) => l.slice(15));
const line = (head) => lines.find((l) => l.startsWith(head + ' ')) ?? '';

const verdicts = [];
const verdict = (name, ok, detail) => {
	verdicts.push({ name, ok: Boolean(ok), detail });
	console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const tmp = path.join(OUT, 'collected', 'tmp');
/** Each word's box, by its text, from pdftotext -bbox. */
const boxes = (file) => {
	if (!fs.existsSync(path.join(tmp, file))) return {};
	const xml = execFileSync(pdftotext, ['-bbox', path.join(tmp, file), '-'], { encoding: 'utf8' });
	const out = {};
	for (const m of xml.matchAll(/xMin="([\d.]+)" yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)">([^<]*)</g)) out[m[4]] ??= { x: +m[1], y: +m[2] };
	return out;
};
const NOT_PROSE = ['inlnecode', 'betta', 'tagret', 'Smithh'];
const spellOk = (l, mode) => l.startsWith(`spell ${mode} attr=true wrod=true `) && NOT_PROSE.every((w) => new RegExp(`${w}=(false|widget|drawn)`).test(l));
verdict('spell: source mode checks prose only', spellOk(line('spell source'), 'source'), line('spell source'));
verdict('spell: live edit checks prose only', spellOk(line('spell live'), 'live'), line('spell live'));
verdict('spell: the setting off and on again', line('spell off') === 'spell off attr=false' && line('spell on-again') === 'spell on-again attr=true', `${line('spell off')}; ${line('spell on-again')}`);

const S = boxes('ParaS.pdf');
const I = boxes('ParaI.pdf');
const pitch = (b) => (b.reading && b.Firstword ? b.reading.y - b.Firstword.y : NaN); // a wrapped paragraph's line pitch
const detail = (b) => ['Firstword', 'reading', 'Secondword', 'Thirdword'].map((w) => `${w}@${b[w]?.x},${b[w]?.y}`).join(' ');
verdict('spaced: the iPad\'s PDF has every paragraph at the margin, space between them (pdftotext -bbox)',
	S.Firstword && S.Secondword.x === S.Firstword.x && S.Thirdword.x === S.Firstword.x && S.Secondword.y - S.reading.y > pitch(S) + 4, detail(S));
verdict('indented: the paragraph after the heading at the margin, the next ones indented, no space between',
	I.Firstword && I.Secondword.x > I.Firstword.x + 8 && I.Thirdword.x === I.Secondword.x && Math.abs(I.Secondword.y - I.reading.y - pitch(I)) < 1, detail(I));
const html = fs.existsSync(path.join(tmp, 'ParaI.html')) ? fs.readFileSync(path.join(tmp, 'ParaI.html'), 'utf8') : '';
verdict('html: the HTML share, indented, says so', /<html[^>]*data-paragraphs="indented"/.test(html), (html.match(/<html[^>]*>/) ?? ['none'])[0]);
verdict('callout: reading view ends the box at its last `>` line', line('callout reading') === 'callout reading box=true inside=true outside-in-box=false after-is-p=true', line('callout reading'));
verdict('callout: live edit draws the line after it outside the box', line('callout live') === 'callout live inside-boxed=true outside-boxed=false outside-line=true', line('callout live'));
const failed = verdicts.filter((v) => !v.ok).length;
fs.writeFileSync(path.join(OUT, 'verdicts.json'), JSON.stringify(verdicts, null, '\t'));
console.log(`${verdicts.length - failed}/${verdicts.length} passed; results in ${OUT}`);
process.exitCode = failed || run.status ? 1 : 0;
