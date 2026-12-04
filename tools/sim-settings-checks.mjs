// Settings on the iPad after Clew-app 56b13f5 (a sidebar of pages, with
// search), the editor's autocorrect attribute (ad09075), and link previews
// with a trackpad's hover (5046097, 23eb983), and Settings in a narrow pane
// (the owner's Q1 answer, "(B) Adapt"; src/shim/settings-narrow.js),
// measured in the simulator. Runs tools/sim-scenarios/settings-scenario.js
// through tools/sim-smoke.mjs on an empty vault and judges its lines; the
// scenario's screenshots are left in --out.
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
	'--seconds', '200', '--out', OUT], { encoding: 'utf8' });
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
// The attribute follows the setting AT ONCE (Clew-app 20fdba6,
// autocorrect.js#SettingWatch, item (c) upstream; the iPad's build patched it
// in until 2026-12-04; before either: on=off, back=on, each right only after
// the editor's next update).
verdict('attr: autocorrect="off", "on" the moment the setting is on, off without spell checking, off the moment it is off',
	line('attr') === 'attr off=off on=on on-after-update=on spell-off=off back=off back-after-update=off', line('attr'));
verdict('preview: a trackpad\'s hover shows the preview; Open goes to a new tab, Hover.md kept',
	line('preview new-tab') === 'preview new-tab shown=true title="Open in a new tab (⌘-click: in this tab)" active=Note.md tabs=2 kept=Hover.md', line('preview new-tab'));
verdict('preview: with linkPreviewOpens \'this-tab\', Open goes in place',
	/^preview this-tab shown=true title="Open \(⌘-click: in a new tab\)" active=Note\.md tabs=1 /.test(line('preview this-tab')), line('preview this-tab'));
// Settings in a narrow pane (the owner's Q1 answer, "(B) Adapt"). Each
// `narrow …` line: pane, narrow, showing (sidebar | list | page), and the
// list's and the page pane's widths (0: not shown).
const lay = (head) => {
	const l = line(head);
	const m = /pane=(\d+) narrow=(\w+) showing=(\w+) list=(\d+) page=(\d+)/.exec(l);
	return m ? { l, pane: +m[1], narrow: m[2] === 'true', showing: m[3], list: +m[4], page: +m[5] } : { l };
};
const field = (l, key) => (new RegExp(`${key}=(\\S+)`).exec(l) ?? [])[1];
const fromWide = lay('narrow from-wide');
verdict('narrow: a narrow pane (under 600 px) shows the page that was showing, across the pane, with Back',
	fromWide.pane < 600 && fromWide.narrow && fromWide.showing === 'page' && fromWide.list === 0 && fromWide.page === fromWide.pane
	&& field(fromWide.l, 'active') === 'editor' && field(fromWide.l, 'back') === 'true', fromWide.l);
const list = lay('narrow back=true');
verdict('narrow: Back shows the list of pages across the pane, rows of at least 44 pt',
	list.narrow && list.showing === 'list' && list.list === list.pane && list.page === 0 && +field(list.l, 'item-height') >= 44, list.l);
const tapped = lay('narrow tap');
verdict('narrow: a tap opens the page across the pane (its rows wider than the old 126 px page)',
	tapped.showing === 'page' && tapped.page === tapped.pane && field(tapped.l, 'active') === 'export' && field(tapped.l, 'back') === 'true'
	&& +field(tapped.l, 'row-width') > 126, tapped.l);
const sr = lay('narrow search');
verdict('narrow: search in the list counts and dims the pages', sr.showing === 'list' && sr.l.includes('counts=["editor:2"]') && field(sr.l, 'dim') === String(PAGES.length - 1), sr.l);
const res = lay('narrow results');
verdict('narrow: a page with hits opens on its results alone, the words highlighted, the search kept',
	res.showing === 'page' && res.l.includes('pages=["editor"]') && res.l.includes('rows=["Check spelling","Correct spelling automatically"]')
	&& +field(res.l, 'highlights') > 0 && res.l.includes('title="Settings matching “spell”"'), res.l);
const rb = lay('narrow results-back');
verdict('narrow: Back from the results keeps the query and the counts', rb.showing === 'list' && rb.l.includes('query="spell"') && rb.l.includes('counts=["editor:2"]'), rb.l);
verdict('narrow: no match is said in the list', line('narrow none').includes('line="No setting matches. Try fewer or shorter words."'), line('narrow none'));
const rq = lay('narrow request');
verdict('narrow: openSettings(\'trusted-vaults\') from the list shows that page, with Back',
	rq.showing === 'page' && field(rq.l, 'active') === 'trusted-vaults' && field(rq.l, 'back') === 'true', rq.l);
const rw = lay('rewide');
verdict('wide again: the sidebar and the page kept, no Back',
	rw.pane >= 600 && !rw.narrow && rw.showing === 'sidebar' && rw.list >= 150 && field(rw.l, 'active') === 'trusted-vaults' && field(rw.l, 'back') === 'false', rw.l);
const op = lay('narrow open');
verdict('narrow: Settings opened in a narrow pane shows the list', op.narrow && op.showing === 'list', op.l);
const opp = lay('narrow open-page');
verdict('narrow: Settings opened for a page in a narrow pane shows that page', opp.narrow && opp.showing === 'page' && field(opp.l, 'active') === 'vault', opp.l);
verdict('screenshots: full width, the narrow list, a narrow page, a search\'s results', ['settings-full-editor', 'settings-narrow-list', 'settings-narrow-page', 'settings-narrow-results']
	.every((n) => fs.existsSync(path.join(OUT, `${n}.png`))), '');
const failed = verdicts.filter((v) => !v.ok).length;
fs.writeFileSync(path.join(OUT, 'verdicts.json'), JSON.stringify(verdicts, null, '\t'));
console.log(`${verdicts.length - failed}/${verdicts.length} passed; results in ${OUT}`);
process.exitCode = failed || run.status ? 1 : 0;
