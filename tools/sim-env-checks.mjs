// Environments on the iPad (Clew-app 73b9d0e…42762c1), the parts Clew-app's
// scenarios (run verbatim by tools/sim-upstream-scenarios.mjs) cannot show
// for a touch screen. Runs tools/sim-scenarios/env-scenario.js through
// tools/sim-smoke.mjs on an empty vault and judges:
//   toolbar  the editor toolbar's "Block…" (on the bar, or in its "…"
//            overflow where the bar has no room) offers "Environment"
//   field    it opens ⌥⌘E's name field: @begin()/@end() round an indented
//            line, both names marked
//   typed    the name typed once is in the opener and the closer
//   entered  Return ends the field on the body line
//   heads    live edit draws it as Lemma 1
//   reading  an @end(theorem) inside a code fence closes nothing: the
//            theorem holds the fence and the line after it
//   live     and live edit draws the same two theorems
//
//   node tools/sim-env-checks.mjs <Clew.app> [--out <dir>]
// Headless; ends with the app uninstalled and the simulator shut down.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const appPath = args[0];
const OUT = args.includes('--out') ? args[args.indexOf('--out') + 1] : fs.mkdtempSync(path.join(os.tmpdir(), 'clew-sim-env-'));
if (!appPath) {
	console.error('usage: node tools/sim-env-checks.mjs <Clew.app> [--out <dir>]');
	process.exit(2);
}
const run = spawnSync(process.execPath, [path.join(root, 'tools', 'sim-smoke.mjs'), appPath, path.join(root, 'tools', 'sim-scenarios', 'env-scenario.js'),
	'--seconds', '120', '--out', OUT], { encoding: 'utf8' });
process.stdout.write(run.stdout);
const lines = run.stdout.split('\n').filter((l) => l.startsWith('smoke-env: ')).map((l) => l.slice(11));
const line = (head) => lines.find((l) => l.startsWith(head + ' ')) ?? '';

const verdicts = [];
const verdict = (name, ok, detail) => {
	verdicts.push({ name, ok: Boolean(ok), detail });
	console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
verdict('toolbar: "Block…" (on the bar or in its overflow) offers "Environment"',
	/^toolbar route=(bar|overflow)$/.test(line('toolbar')) && line('popover').startsWith('popover items=["Environment — @begin(…) … @end(…)"'), `${line('toolbar')}; ${line('popover')}`);
verdict('field: ⌥⌘E\'s name field, both names marked', line('field').startsWith('field lines=["@begin()","  ","@end()"] marks=2'), line('field'));
verdict('typed: the name typed once is in the opener and the closer', line('typed') === 'typed lines=["@begin(lemma)","  ","@end(lemma)"]', line('typed'));
verdict('entered: Return ends the field on the body line', line('entered').startsWith('entered line="  "') && line('entered').endsWith('marks=0'), line('entered'));
verdict('heads: live edit draws it as Lemma 1', line('heads') === 'heads ["Lemma 1"]', line('heads'));
verdict('reading: an @end inside a fence closes nothing', line('reading') === 'reading theorems=2 first-holds-fence=true first-holds-after=true outside-free=true', line('reading'));
verdict('live: live edit draws the same two theorems', line('live') === 'live heads=["Theorem 1","Theorem 2"]', line('live'));
const failed = verdicts.filter((v) => !v.ok).length;
fs.writeFileSync(path.join(OUT, 'verdicts.json'), JSON.stringify(verdicts, null, '\t'));
console.log(`${verdicts.length - failed}/${verdicts.length} passed; results in ${OUT}`);
process.exitCode = failed || run.status ? 1 : 0;
