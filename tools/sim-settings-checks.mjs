// Settings on the iPad after Clew-app 56b13f5 (a sidebar of pages, with
// search), the editor's autocorrect attribute (ad09075), and link previews
// with a trackpad's hover (5046097, 23eb983), measured in the simulator. Runs tools/sim-scenarios/settings-scenario.js through
// tools/sim-smoke.mjs on an empty vault and judges its lines; the
// scenario's screenshots (upstream's sidebar at full width and in a narrow
// pane, and a mock-up of the narrow layout the owner is asked about) are
// left in --out for the owner's Q1.
//
//   node tools/sim-settings-checks.mjs <Clew.app> [--out <dir>]
// Headless; ends with the app uninstalled and the simulator shut down.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const appPath = args[0];
const OUT = args.includes('--out') ? args[args.indexOf('--out') + 1] : fs.mkdtempSync(path.join(os.tmpdir(), 'clew-sim-settings-'));
if (!appPath) {
	console.error('usage: node tools/sim-settings-checks.mjs <Clew.app> [--out <dir>]');
	process.exit(2);
}
const run = spawnSync(process.execPath, [path.join(root, 'tools', 'sim-smoke.mjs'), appPath, path.join(root, 'tools', 'sim-scenarios', 'settings-scenario.js'),
	'--seconds', '150', '--out', OUT], { encoding: 'utf8' });
process.stdout.write(run.stdout);
const lines = run.stdout.split('\n').filter((l) => l.startsWith('smoke-settings: ')).map((l) => l.slice(16));
const line = (head) => lines.find((l) => l.startsWith(head + ' ')) ?? '';

const verdicts = [];
const verdict = (name, ok, detail) => {
	verdicts.push({ name, ok: Boolean(ok), detail });
	console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const PAGES = ['general', 'editor', 'live-edit', 'reading', 'export', 'files', 'callouts', 'hotkeys', 'vault', 'trusted-vaults'];
verdict('pages: upstream\'s, less Office documents and Shell', line('pages') === `pages ${JSON.stringify(PAGES)}`, line('pages'));
verdict('general: Appearance and Opening, no Updates; the intro said for the iPad',
	line('general') === 'general groups=["Appearance","Opening"] intro="How Clew looks and opens things."', line('general'));
const exp = line('export');
verdict('export: paper size, the LaTeX style, TeX fragments; no engine row, no TikZ row, no PDF viewer',
	/rows=\[[^\]]*PDF paper size/.test(exp) && exp.includes('Style of LaTeX and PDF via LaTeX exports') && exp.includes('TeX fragments')
	&& !/Automatic|TikZ|PDF viewer|CJK/.test(exp) && exp.endsWith('intro="Exports to HTML, LaTeX and PDF, and the TeX they use."'), exp);
const sp = line('spelling');
verdict('spelling: the two switches, the iPad\'s hints, no languages row',
	sp.startsWith('spelling rows=["Check spelling","Correct spelling automatically"]')
	&& sp.includes('iPadOS’s own spell checker, in the languages of your keyboards.') && sp.includes('Lets the keyboard correct a word as you finish it')
	&& !/Spelling languages|macOS|Right-click/.test(sp), sp);
verdict('search: "spell" finds the Editor page\'s two rows', line('search spell').startsWith('search spell counts=["editor:2"] rows=["Check spelling","Correct spelling automatically"]'), line('search spell'));
verdict('search: "zzqx" finds nothing, every page dimmed', line('search zzqx') === `search zzqx counts=[] none="No setting matches. Try fewer or shorter words." dim=${PAGES.length}`, line('search zzqx'));
verdict('request: openSettings(\'trusted-vaults\') shows that page', line('request') === 'request active=trusted-vaults', line('request'));
// The attribute follows the setting at the editor's next update, not at
// once (autocorrect.js subscribes to nothing; an upstream candidate).
verdict('attr: autocorrect="off" until the setting is on (at the editor\'s next update), off without spell checking, off again',
	/^attr off=off on=\w+ on-after-update=on spell-off=off back=\w+ back-after-update=off$/.test(line('attr')), line('attr'));
verdict('preview: a trackpad\'s hover shows the preview; Open goes to a new tab, Hover.md kept',
	line('preview new-tab') === 'preview new-tab shown=true title="Open in a new tab (⌘-click: in this tab)" active=Note.md tabs=2 kept=Hover.md', line('preview new-tab'));
verdict('preview: with linkPreviewOpens \'this-tab\', Open goes in place',
	/^preview this-tab shown=true title="Open \(⌘-click: in a new tab\)" active=Note\.md tabs=1 /.test(line('preview this-tab')), line('preview this-tab'));
verdict('narrow: the screenshots for Q1 were taken', ['settings-full-editor', 'settings-narrow-upstream', 'settings-narrow-mock-b-list', 'settings-narrow-mock-b-page']
	.every((n) => fs.existsSync(path.join(OUT, `${n}.png`))), line('narrow'));
const failed = verdicts.filter((v) => !v.ok).length;
fs.writeFileSync(path.join(OUT, 'verdicts.json'), JSON.stringify(verdicts, null, '\t'));
console.log(`${verdicts.length - failed}/${verdicts.length} passed; results in ${OUT}`);
process.exitCode = failed || run.status ? 1 : 0;
