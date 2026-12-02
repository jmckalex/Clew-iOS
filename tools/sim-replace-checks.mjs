// Replace in "Export notes as PDF (reading view)", a LOCAL folder (rule (A):
// "Replaced PDFs" with a hidden record; ReplacedPDFs.swift), and restoring
// from "Deleted notes…", measured in the simulator: two exports into a
// vault folder already holding PDFs of those names, Replace answered by the
// Debug build's smoke default; then two restores from the Replaced PDFs
// folder's "Restore PDFs…". The folder is copied off the simulator and read
// here: which PDF is which (bytes and pdftotext), and the record.
//
//   node tools/sim-replace-checks.mjs <Clew.app> [--out <dir>]
// Headless; ends with the app uninstalled and the simulator shut down.
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const appPath = args[0];
const OUT = args.includes('--out') ? args[args.indexOf('--out') + 1] : fs.mkdtempSync(path.join(os.tmpdir(), 'clew-sim-replace-'));
if (!appPath) {
	console.error('usage: node tools/sim-replace-checks.mjs <Clew.app> [--out <dir>]');
	process.exit(2);
}
const pdftotext = ['/opt/homebrew/bin', '/usr/local/bin', '/Library/TeX/texbin'].map((d) => path.join(d, 'pdftotext')).find((f) => fs.existsSync(f));
const VAULT = 'Replace Notes';
const essay = (who) => `# ${who}'s essay\n\nThe essay by ${who}, KEPT-${who.toUpperCase()}.\n`;
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-replace-fixture-'));
fs.mkdirSync(path.join(fixture, 'Essays', 'Week 2'), { recursive: true });
fs.mkdirSync(path.join(fixture, 'PDFs', 'Week 2'), { recursive: true });
fs.writeFileSync(path.join(fixture, 'Essays', 'Ann.md'), essay('Ann'));
fs.writeFileSync(path.join(fixture, 'Essays', 'Bob.md'), essay('Bob'));
fs.writeFileSync(path.join(fixture, 'Essays', 'Week 2', 'Cy.md'), essay('Cy'));
// What was there before: an older Ann.pdf and Week 2/Cy.pdf.
const old = fs.readFileSync(path.join(root, 'seed-vault', 'Attachments', 'sample.pdf'));
fs.writeFileSync(path.join(fixture, 'PDFs', 'Ann.pdf'), old);
fs.writeFileSync(path.join(fixture, 'PDFs', 'Week 2', 'Cy.pdf'), old);
const md5 = (b) => crypto.createHash('md5').update(b).digest('hex');
// A folder outside the vault, as an export elsewhere left it: one PDF aside,
// its record saying it came from Sub/Old.pdf.
const outsideSeed = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-replace-outside-'));
fs.mkdirSync(path.join(outsideSeed, 'Replaced PDFs'), { recursive: true });
fs.writeFileSync(path.join(outsideSeed, 'Replaced PDFs', 'Old.pdf'), old);
fs.writeFileSync(path.join(outsideSeed, 'Replaced PDFs', '.replaced.json'), JSON.stringify({ format: 'clew-replaced-pdfs', version: 1,
	entries: [{ file: 'Old.pdf', from: 'Sub/Old.pdf', replaced: '2026-11-30T10:00:00Z' }] }));

const run = spawnSync(process.execPath, [path.join(root, 'tools', 'sim-smoke.mjs'), appPath, path.join(root, 'tools', 'sim-scenarios', 'replace-scenario.js'),
	'--fixture', fixture, '--name', VAULT, '--seconds', '300', '--out', OUT,
	'--collect', `Documents/${VAULT}/PDFs`, '--collect', 'Documents/Outside', '--collect', `Documents/${VAULT}`,
	'--seed', `${outsideSeed}=Documents/Outside`, '--default', 'ClewSmokeReplacedDir=Outside',
	'--default', `ClewSmokeExportDir=${VAULT}/PDFs`, '--default', 'ClewSmokeExisting=replace'], { encoding: 'utf8' });
fs.rmSync(fixture, { recursive: true, force: true });
fs.rmSync(outsideSeed, { recursive: true, force: true });
process.stdout.write(run.stdout);
const lines = run.stdout.split('\n').filter((l) => l.startsWith('smoke-replace: ')).map((l) => l.slice(15));
const line = (head) => lines.find((l) => l.startsWith(head + ' ')) ?? '';
const pdfs = path.join(OUT, 'collected', 'Documents', VAULT, 'PDFs');
const bytes = (rel) => (fs.existsSync(path.join(pdfs, rel)) ? fs.readFileSync(path.join(pdfs, rel)) : null);
const text = (rel) => (bytes(rel) && pdftotext ? execFileSync(pdftotext, [path.join(pdfs, rel), '-'], { encoding: 'utf8' }).replace(/\s+/g, ' ').trim() : null);

const verdicts = [];
const verdict = (name, ok, detail) => {
	verdicts.push({ name, ok: Boolean(ok), detail });
	console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const INTO = 'of the same name went to “Replaced PDFs” in this folder.';
verdict('the first export, Replace: 3 PDFs, the 2 older ones said to be in “Replaced PDFs”, in the explorer at once',
	line('first').startsWith('first state=done') && line('first').includes('Exported 3 PDFs to PDFs.') && line('first').includes(`2 older PDFs ${INTO}`)
	&& line('first').endsWith('has=[true,true,true]'), line('first'));
verdict('the second: the first export\'s 3 aside too, the older Ann numbered',
	line('second').includes(`3 older PDFs ${INTO}`) && line('second').endsWith('has=[true]'), line('second'));
const rowsLine = line('rows');
const rows = (() => { try { return JSON.parse(rowsLine.slice(rowsLine.lastIndexOf(' ["') + 1)); } catch { return []; } })();
verdict('"Restore PDFs…" on the Replaced PDFs folder opens its rows, each going back where it came from',
	rowsLine.includes('"Restore PDFs…"') && rowsLine.includes('open=true') && rowsLine.includes('group="Replaced PDFs in PDFs"')
	&& JSON.stringify([...rows].sort()) === JSON.stringify(['Ann 2.pdf | back to the folder’s top', 'Ann.pdf | back to the folder’s top', 'Bob.pdf | back to the folder’s top', 'Cy 2.pdf | back to Week 2', 'Cy.pdf | back to Week 2']),
	rowsLine);
verdict('Restore beside the newest: numbered, said',
	line('restore') === 'restore status="Restored “Ann.pdf” to the folder’s top, as “Ann 2.pdf”: “Ann.pdf” is there." has=[true]', line('restore'));
verdict('the record\'s place for a numbered one ("Ann 2.pdf" came from Ann.pdf): "Ann 3.pdf", not "Ann 2 2.pdf"',
	line('restore2') === 'restore2 status="Restored “Ann 2.pdf” to the folder’s top, as “Ann 3.pdf”: “Ann.pdf” is there." has=[true]', line('restore2'));
const leftRows = (() => { try { return JSON.parse(line('left').replace(/^left rows=/, '').replace(/ folder=\w+$/, '')); } catch { return []; } })();
verdict('what stays aside is still listed (newest first)', JSON.stringify([...leftRows].sort()) === JSON.stringify(['Bob.pdf | back to the folder’s top', 'Cy 2.pdf | back to Week 2', 'Cy.pdf | back to Week 2'])
	&& line('left').endsWith('folder=true'), line('left'));
// The folder, off the simulator.
const record = (() => { try { return JSON.parse(fs.readFileSync(path.join(pdfs, 'Replaced PDFs', '.replaced.json'), 'utf8')); } catch { return null; } })();
const entries = (record?.entries ?? []).map((e) => `${e.file}←${e.from}`).sort();
verdict('the PDFs: the original old Ann back as "Ann 2.pdf", byte for byte; the newest Ann where it was; the first export\'s Ann as "Ann 3.pdf"',
	bytes('Ann 2.pdf') && md5(bytes('Ann 2.pdf')) === md5(old) && /KEPT-ANN/.test(text('Ann.pdf') ?? '') && /KEPT-ANN/.test(text('Ann 3.pdf') ?? '')
	&& bytes('Week 2/Cy.pdf') && /KEPT-CY/.test(text('Week 2/Cy.pdf') ?? ''),
	`Ann 2.pdf ${bytes('Ann 2.pdf') ? md5(bytes('Ann 2.pdf')) : 'missing'} vs old ${md5(old)}`);
verdict('the record: hidden in Replaced PDFs, the three left, each with where it came from; no temp left',
	record?.format === 'clew-replaced-pdfs' && JSON.stringify(entries) === JSON.stringify(['Bob.pdf←Bob.pdf', 'Week 2/Cy 2.pdf←Week 2/Cy.pdf', 'Week 2/Cy.pdf←Week 2/Cy.pdf'])
	&& !fs.readdirSync(path.join(pdfs, 'Replaced PDFs')).some((n) => n.includes('tmp'))
	&& md5(bytes('Replaced PDFs/Week 2/Cy.pdf') ?? Buffer.alloc(0)) === md5(old),
	JSON.stringify(entries));
const outsideDir = path.join(OUT, 'collected', 'Documents', 'Outside');
const vaultFiles = (() => {
	const walk = (d, r = '') => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name), r + e.name + '/') : [r + e.name]));
	try { return walk(path.join(OUT, 'collected', 'Documents', VAULT)); } catch { return []; }
})();
verdict('another folder, picked: its group; a restore goes back where its record says, inside the folder picked — nothing written outside it',
	line('another') === 'another groups=["Replaced PDFs in PDFs","Replaced PDFs in “Outside”"] rows=1 status="Restored “Old.pdf” to Sub."'
	&& fs.existsSync(path.join(outsideDir, 'Sub', 'Old.pdf')) && md5(fs.readFileSync(path.join(outsideDir, 'Sub', 'Old.pdf'))) === md5(old)
	&& !fs.existsSync(path.join(outsideDir, 'Replaced PDFs')) && !vaultFiles.some((f) => f.endsWith('Old.pdf')),
	`${line('another')} | Outside holds ${JSON.stringify(fs.existsSync(outsideDir) ? fs.readdirSync(outsideDir) : [])}`);
const failed = verdicts.filter((v) => !v.ok).length;
fs.writeFileSync(path.join(OUT, 'verdicts.json'), JSON.stringify(verdicts, null, '\t'));
console.log(`${verdicts.length - failed}/${verdicts.length} passed; results in ${OUT}`);
process.exitCode = failed || run.status ? 1 : 0;
