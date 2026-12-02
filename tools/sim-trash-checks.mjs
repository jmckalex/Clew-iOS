// Delete in a local vault, and "Deleted notes…" (the owner's answer "iPad
// trash folder", 2026-12-01; VaultTrash.swift, src/shim/vault-trash.js),
// measured in the simulator: tools/sim-scenarios/trash-scenario.js through
// tools/sim-smoke.mjs, on an empty vault in the app's Documents (a local
// folder: no system Trash), then the vault itself, copied off the simulator
// (--collect: the app's whole data container), read here — where a deleted
// note went, or that it went nowhere at all.
//
//   node tools/sim-trash-checks.mjs <Clew.app> [--out <dir>]
// Headless; ends with the app uninstalled and the simulator shut down.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const appPath = args[0];
const OUT = args.includes('--out') ? args[args.indexOf('--out') + 1] : fs.mkdtempSync(path.join(os.tmpdir(), 'clew-sim-trash-'));
if (!appPath) {
	console.error('usage: node tools/sim-trash-checks.mjs <Clew.app> [--out <dir>]');
	process.exit(2);
}
const VAULT = 'Documents/Smoke Vault';
const run = spawnSync(process.execPath, [path.join(root, 'tools', 'sim-smoke.mjs'), appPath, path.join(root, 'tools', 'sim-scenarios', 'trash-scenario.js'),
	'--seconds', '200', '--out', OUT, '--collect', '.'], { encoding: 'utf8' });
process.stdout.write(run.stdout);
const lines = run.stdout.split('\n').filter((l) => l.startsWith('smoke-trash: ')).map((l) => l.slice(13));
const line = (head) => lines.find((l) => l.startsWith(head + ' ') || l.startsWith(head + '=')) ?? '';

/** Every file under the collected vault, relative, dot names included. */
const container = path.join(OUT, 'collected', '.');
const vault = path.join(container, VAULT);
const walk = (dir, rel = '') => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
	const r = rel ? `${rel}/${e.name}` : e.name;
	return e.isDirectory() ? walk(path.join(dir, e.name), r) : [r];
}) : []);
const files = walk(vault);
const read = (rel) => { try { return fs.readFileSync(path.join(vault, rel), 'utf8'); } catch { return null; } };
// Anywhere in the app's whole data container (Documents, Library, tmp —
// where a Trash of the app's own would be): every copy of Left.md, by name
// or by its words.
const LEFT = '# Left\n\nLeft in the trash.\n';
const everywhere = walk(container).filter((f) => {
	if (path.basename(f) === 'Left.md') return true;
	try { const st = fs.statSync(path.join(container, f)); return st.size < 1e6 && fs.readFileSync(path.join(container, f), 'utf8').includes('Left in the trash.'); } catch { return false; }
});

const verdicts = [];
const verdict = (name, ok, detail) => {
	verdicts.push({ name, ok: Boolean(ok), detail });
	console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};
const SEEN = 'row=true index=true backlinks=1 search=1';
const GONE = 'row=false index=false backlinks=0 search=0';

verdict('before: Ann.md in the explorer, the index (switcher, backlinks) and search', line('seen ann') === `seen ann ${SEEN}`, line('seen ann'));
verdict('Delete, from the row\'s long-press menu', line('deleted ann') === 'deleted ann deleted', line('deleted ann'));
verdict('deleted: out of the explorer, the index and search, [[Ann]] unresolved', line('deleted-seen ann') === `deleted-seen ann ${GONE} link=unresolved`, line('deleted-seen ann'));
const sheet = line('sheet');
verdict('"Deleted notes…" on the explorer\'s menu, its sheet listing Ann.md where it was',
	sheet.includes('"Deleted notes…"') && sheet.includes('open=true') && sheet.endsWith('rows=["Ann.md | in Essays"]'), sheet);
verdict('Restore: said, and Ann.md back everywhere, as it was, [[Ann]] resolving again',
	line('restore').startsWith('restore status="Restored “Ann.md”." rows=[]')
	&& line('restored-seen ann') === `restored-seen ann ${SEEN} link=Essays/Ann.md text=${JSON.stringify('# Ann\n\nAnn’s essay on the zebracorn.\n')}`,
	`${line('restore')} | ${line('restored-seen ann')}`);
verdict('Restore over a name taken now: numbered beside it, said; the new note kept',
	line('clash') === `clash status="Restored as “Ann 2.md”: “Ann.md” is taken." new=${JSON.stringify('# Ann\n\nA new Ann.\n')} old=${JSON.stringify('# Ann\n\nAnn’s essay on the zebracorn.\n')}`, line('clash'));
verdict('a folder: deleted whole, listed as a folder, restored whole',
	line('folder deleted') === 'folder deleted deleted row=false'
	&& line('folder rows').includes('"Lone | Folder, in the vault’s top folder"')
	&& line('folder status') === 'folder status="Restored “Lone”."'
	// Old.md: in the explorer, the index and search again (nothing links to it).
	&& line('folder-seen') === `folder-seen row=true index=true backlinks=0 search=1 older=${JSON.stringify('# Older\n')}`,
	[line('folder deleted'), line('folder rows'), line('folder status'), line('folder-seen')].join(' | '));
verdict('Delete Now: asked in the row first, then gone', line('purge') === 'purge asked="Delete “Gone.md” for good?" status="“Gone.md” deleted for good." rows=[]', line('purge'));
verdict('Empty Trash: asked first, then nothing left',
	line('empty') === 'empty before=["Bob.md | in Essays","Also gone.md | in the vault’s top folder"] asked="Delete all 2 items for good? They can’t be restored." status="2 items deleted for good." none="Nothing deleted in this vault."', line('empty'));

// The vault itself, off the simulator.
const trashed = files.filter((f) => f.startsWith('.trash/'));
const leftAt = trashed.find((f) => /^\.trash\/\d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.\d{2}( \d+)?\/Left\.md$/.test(f));
const record = leftAt ? JSON.parse(read(leftAt.replace(/Left\.md$/, '.clew-deleted.json')) ?? 'null') : null;
verdict('the vault: Left.md (deleted last) is in .trash/<when>/Left.md, with its record — nowhere else',
	!files.includes('Left.md') && leftAt && record?.path === 'Left.md' && record?.kind === 'file' && read(leftAt) === '# Left\n\nLeft in the trash.\n'
	&& files.filter((f) => f.endsWith('/Left.md') || f === 'Left.md').length === 1,
	`Left.md at ${JSON.stringify(files.filter((f) => f.endsWith('Left.md')))}; .trash holds ${JSON.stringify(trashed)}`);
verdict('the container: Left.md\'s only copy is that one — kept, not erased',
	everywhere.length === 1 && everywhere[0] === `${VAULT}/${leftAt}`, `copies in the whole container: ${JSON.stringify(everywhere)}`);
verdict('the vault: what Delete Now and Empty took is gone; what was restored is where it was',
	!files.some((f) => /(^|\/)(Gone|Also gone|Bob)\.md$/.test(f))
	&& ['Essays/Ann.md', 'Essays/Ann 2.md', 'Lone/Old.md', 'Lone/Older.md', 'Links.md'].every((f) => files.includes(f))
	&& trashed.length === 2,
	JSON.stringify(files.filter((f) => !f.startsWith('.clew/'))));
const failed = verdicts.filter((v) => !v.ok).length;
fs.writeFileSync(path.join(OUT, 'verdicts.json'), JSON.stringify(verdicts, null, '\t'));
fs.writeFileSync(path.join(OUT, 'container-files.txt'), walk(container).join('\n') + '\n');
// The container's copy is large (WebKit's caches): only its file list is kept.
fs.rmSync(path.join(OUT, 'collected'), { recursive: true, force: true });
console.log(`${verdicts.length - failed}/${verdicts.length} passed; results in ${OUT}`);
process.exitCode = failed || run.status ? 1 : 0;
