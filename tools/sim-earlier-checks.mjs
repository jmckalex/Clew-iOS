// "Deleted Before This Update" (EarlierTrash.swift; the owner's "Recover via
// history"), measured in the simulator. Seeds the app's data container as an
// older build left it — Documents/.Trash holding notes Delete put there,
// flat — with this vault's note history (.clew/history, as history.js keeps
// it: the version BEFORE each save) and another vault's, runs
// tools/sim-scenarios/earlier-scenario.js through tools/sim-smoke.mjs, then
// reads the container (--collect Documents) on the Mac.
//
//   node tools/sim-earlier-checks.mjs <Clew.app> [--out <dir>]
// Headless; ends with the app uninstalled and the simulator shut down.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const appPath = args[0];
const OUT = args.includes('--out') ? args[args.indexOf('--out') + 1] : fs.mkdtempSync(path.join(os.tmpdir(), 'clew-sim-earlier-'));
if (!appPath) {
	console.error('usage: node tools/sim-earlier-checks.mjs <Clew.app> [--out <dir>]');
	process.exit(2);
}
fs.mkdirSync(OUT, { recursive: true });

// ---- the seeds ----------------------------------------------------------------
const seed = path.join(OUT, 'seed');
fs.rmSync(seed, { recursive: true, force: true });
const put = (dir, rel, text) => {
	fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
	fs.writeFileSync(path.join(dir, rel), text);
};
const vault = path.join(seed, 'Smoke Vault');
const other = path.join(seed, 'Other Vault');
const trash = path.join(seed, 'Trash');
const essay = '# Ann\n\nThe first paragraph of Ann’s essay.\n\nThe second paragraph.\n\nThe third paragraph.\n';
const bobBefore = '# Bob\n\nBob’s first paragraph.\n\nBob’s second paragraph.\n\nBob’s third paragraph.\n';
const bobDeleted = '# Bob\n\nBob’s first paragraph.\n\nBob’s second paragraph, longer now.\n\nBob’s third paragraph.\n';
put(vault, 'Links.md', '# Links\n\nSee [[Ann]].\n');
put(vault, '.clew/history/Essays/Ann.md/2026-11-01 10.00.00.md', essay); // restored once, then deleted: exact
put(vault, '.clew/history/Notes/Bob.md/2026-11-02 10.00.00.md', bobBefore); // the version before the last save: likely
put(vault, '.clew/history/X/Dan.md/2026-11-01 10.00.00.md', '# Dan\n\nthe same\n');
put(vault, '.clew/history/Y/Dan.md/2026-11-01 10.00.00.md', '# Dan\n\nthe same\n');
put(other, '.clew/workspace.json', '{}');
put(other, '.clew/history/Eve.md/2026-11-01 10.00.00.md', '# Eve\n');
put(trash, 'Ann.md', essay);
put(trash, 'Bob.md', bobDeleted);
put(trash, 'Cat.md', '# Cat\n');
put(trash, 'Dan.md', '# Dan\n\nthe same\n');
put(trash, 'Eve.md', '# Eve\n');
put(trash, 'Fox.md', '# Fox\n');
put(trash, 'Gil.md', '# Gil\n');
put(trash, 'Hal.md', '# Hal\n');

const run = spawnSync(process.execPath, [path.join(root, 'tools', 'sim-smoke.mjs'), appPath, path.join(root, 'tools', 'sim-scenarios', 'earlier-scenario.js'),
	'--fixture', vault, '--seed', `${other}=Documents/Other Vault`, '--seed', `${trash}=Documents/.Trash`,
	'--seconds', '200', '--out', OUT, '--collect', 'Documents'], { encoding: 'utf8' });
process.stdout.write(run.stdout);
const lines = run.stdout.split('\n').filter((l) => l.startsWith('smoke-earlier: ')).map((l) => l.slice(15));
const line = (head) => lines.find((l) => l.startsWith(head + ' ')) ?? '';
const docs = path.join(OUT, 'collected', 'Documents');
const read = (rel) => { try { return fs.readFileSync(path.join(docs, rel), 'utf8'); } catch { return null; } };

const verdicts = [];
const verdict = (name, ok, detail) => {
	verdicts.push({ name, ok: Boolean(ok), detail });
	console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const TOP = 'Restore to This Vault’s Top Folder';
const NONE = 'No history found: it goes to this vault’s top folder.';
const rows = (() => { try { return JSON.parse(line('rows').replace(/^rows open=\w+ /, '')); } catch { return []; } })();
const expected = [
	`Ann.md | Matched by its history: Essays/Ann.md. | Restore`,
	`Bob.md | Likely from Notes/Bob.md: its history is similar, not the same. | Restore to Notes / ${TOP}`,
	`Cat.md | ${NONE} | ${TOP}`,
	`Dan.md | Its history matches 2 places: choose one. | Restore to X / Restore to Y / ${TOP}`,
	`Eve.md | Matched by its history: Eve.md in “Other Vault”. | Restore`,
	`Fox.md | ${NONE} | ${TOP}`,
	`Gil.md | ${NONE} | ${TOP}`,
	`Hal.md | ${NONE} | ${TOP}`,
];
verdict('the section lists what Clew\'s own trash holds, each with what its history found, before anything moves',
	line('rows').startsWith('rows open=true') && JSON.stringify([...rows].sort()) === JSON.stringify(expected), line('rows'));
verdict('exact: Restore puts Ann.md back in Essays, [[Ann]] resolving',
	line('exact') === `exact tapped=true status="Restored “Ann.md” to Essays." link=Essays/Ann.md text=${JSON.stringify(essay)}`, line('exact'));
verdict('likely: said so; "Restore to Notes" puts Bob.md there',
	line('likely') === `likely tapped=true status="Restored “Bob.md” to Notes." text=${JSON.stringify(bobDeleted)}`, line('likely'));
verdict('a tie: the place picked, the other left',
	line('tie') === 'tie tapped=true status="Restored “Dan.md” to Y." y="# Dan\\n\\nthe same\\n" x=null', line('tie'));
verdict('another vault\'s history: restored into that vault, not this one',
	line('other') === 'other tapped=true status="Restored “Eve.md” to the top folder of “Other Vault”." here=null' && read('Other Vault/Eve.md') === '# Eve\n',
	`${line('other')} | Other Vault/Eve.md=${JSON.stringify(read('Other Vault/Eve.md'))}`);
verdict('no history: this vault\'s top folder', line('none') === 'none tapped=true status="Restored “Cat.md” to the top folder." text="# Cat\\n"', line('none'));
verdict('Delete Now: asked first, then gone', line('purge') === 'purge asked="Delete “Fox.md” for good?" status="“Fox.md” deleted for good." rows=["Gil.md","Hal.md"]', line('purge'));
verdict('Delete All: asked first; the section gone',
	line('all') === 'all asked="Delete all 2 items deleted before this update, for good? They can’t be restored." status="2 items deleted for good." section=false', line('all'));
const left = fs.existsSync(path.join(docs, '.Trash')) ? fs.readdirSync(path.join(docs, '.Trash')).filter((n) => !n.startsWith('.')) : ['(no .Trash)'];
verdict('the container: Clew\'s own trash empty; each restored note where its row said',
	left.length === 0 && read('Smoke Vault/Essays/Ann.md') === essay && read('Smoke Vault/Notes/Bob.md') === bobDeleted
	&& read('Smoke Vault/Y/Dan.md') !== null && read('Smoke Vault/Cat.md') === '# Cat\n' && read('Other Vault/Eve.md') === '# Eve\n' && read('Smoke Vault/Eve.md') === null,
	`Documents/.Trash holds ${JSON.stringify(left)}`);
const failed = verdicts.filter((v) => !v.ok).length;
fs.writeFileSync(path.join(OUT, 'verdicts.json'), JSON.stringify(verdicts, null, '\t'));
console.log(`${verdicts.length - failed}/${verdicts.length} passed; results in ${OUT}`);
process.exitCode = failed || run.status ? 1 : 0;
