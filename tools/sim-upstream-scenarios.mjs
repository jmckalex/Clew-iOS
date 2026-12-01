// Clew-app's own smoke scenarios, run VERBATIM in the simulator and judged by
// the values Clew-app recorded for the Mac. Each scenario goes through
// tools/sim-smoke.mjs on an empty vault (its input queue emulated there);
// then each `smoke-<name>:` line the iPad logged is looked up in the
// scenario's row of Clew-app's smoke/README.md, which quotes the Mac's lines
// in backticks:
//   MATCH      the README records exactly this line for the Mac
//   DIFF       the README records other values under the same head (the
//              row also quotes values from before a fix, which the iPad
//              must not match; one exact match is enough)
//   MATCH~     a recorded value that elides with `…` shows every part of
//              this line, in order, or this line begins with a recorded value
//              (the README quoting a line's head): read it to confirm it is the
//              current one
//   NO-RECORD  the README quotes nothing under this head: read it yourself
// A no-break space reads as a space (the README writes a chip's &#160; as
// one), and `\|` as `|`. A scenario passes when it finished and no line is a DIFF.
//
//   node tools/sim-upstream-scenarios.mjs <Clew.app> <Clew-app dir> <scenario>[=<fixture dir>]… [--out <dir>] [--seconds <n>] [-- <sim-smoke options>]
// <scenario> is the name before -scenario.js (live-env-nesting); a fixture
// dir is the vault it runs on (Clew-app's smoke/make-*-vault.mjs makes them;
// an empty vault otherwise). Options after `--` go to every sim-smoke run
// (`--default ClewSmokeExportDir=…`, `--collect …`). Headless; each run ends
// with the app uninstalled and the simulator shut down.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const passIndex = args.indexOf('--');
const passThrough = passIndex >= 0 ? args.splice(passIndex).slice(1) : [];
const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : fallback; };
const OUT = option('--out', fs.mkdtempSync(path.join(os.tmpdir(), 'clew-sim-upstream-')));
const SECONDS = option('--seconds', '150');
const [appPath, upstream, ...names] = args;
if (!appPath || !upstream || !names.length) {
	console.error('usage: node tools/sim-upstream-scenarios.mjs <Clew.app> <Clew-app dir> <scenario>[=<fixture dir>]… [--out <dir>] [--seconds <n>] [-- <sim-smoke options>]');
	process.exit(2);
}
const readme = fs.readFileSync(path.join(upstream, 'smoke', 'README.md'), 'utf8').split('\n');
const norm = (s) => s.replace(/\u00a0/g, ' ');

/** Each logged line against the README's row for `name`. */
function judge(name, lines) {
	const row = readme.find((l) => l.includes('`' + name + '-scenario.js`')) ?? '';
	// The row is a markdown table's: a `|` inside a quoted line is written `\|`.
	const recorded = [...row.matchAll(/`([^`]+)`/g)].map((m) => norm(m[1].replace(/\\\|/g, '|')));
	return lines.map((raw) => {
		const line = norm(raw.replace(/^smoke-[a-z0-9-]+: /, ''));
		const head = line.split(' ')[0];
		const candidates = recorded.filter((e) => e.split(' ')[0] === head && e.includes(' '));
		// A recorded value may elide with `…`: then every part it shows must
		// be there, in order, the line free to go on after it (MATCH~, for a
		// reader to confirm it is the Mac's current value, not one from before
		// a fix).
		const elided = (c) => c.includes('…') && new RegExp(`^${c.split('…').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}`, 's').test(line);
		const status = !candidates.length ? 'NO-RECORD' : candidates.includes(line) ? 'MATCH' : candidates.some((c) => elided(c) || line.startsWith(`${c} `)) ? 'MATCH~' : 'DIFF';
		return { head, status, line, candidates };
	});
}

let failed = 0;
for (const spec of names) {
	const [name, fixture] = spec.split(/=(.*)/s);
	const out = path.join(OUT, name);
	const run = spawnSync(process.execPath, [path.join(root, 'tools', 'sim-smoke.mjs'), appPath,
		path.join(upstream, 'smoke', `${name}-scenario.js`), '--out', out, '--seconds', SECONDS,
		...(fixture ? ['--fixture', fixture] : []), ...passThrough], { encoding: 'utf8' });
	const result = fs.existsSync(path.join(out, 'lines.json')) ? JSON.parse(fs.readFileSync(path.join(out, 'lines.json'), 'utf8')) : {};
	const lines = result.lines ?? [];
	const judged = judge(name, lines.filter((l) => !l.startsWith('smoke-input: ')));
	const finished = run.status === 0;
	const ok = finished && lines.length > 0 && !judged.some((j) => j.status === 'DIFF');
	if (!ok) failed++;
	console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${finished ? '' : '  (did not finish: ' + (result.error ?? run.stdout.split('\n').slice(-3).join(' ')) + ')'}`);
	for (const j of judged) {
		console.log(`      ${j.status.padEnd(9)} ${j.status === 'MATCH' ? j.head : j.line}`);
		if (j.status === 'DIFF') for (const c of j.candidates) console.log(`                mac: ${c}`);
	}
	for (const l of lines.filter((x) => x.startsWith('smoke-input: '))) console.log(`      ${l}`);
}
console.log(`${names.length - failed}/${names.length} passed; results in ${OUT}`);
process.exitCode = failed ? 1 : 0;
