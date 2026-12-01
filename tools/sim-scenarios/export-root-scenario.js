// "Export notes as PDF" into the VAULT'S OWN ROOT on the iPad (Clew-app
// 4505906: the Mac's explorer missed a PDF written into the root, which
// vault.js#refreshIfInside took for outside). The iPad's batch tells the
// explorer itself (export-notes.js: `inVault` '' for the vault's top), and
// FSBridge's picker answers `inVault` for a folder inside the open vault.
// tools/sim-export-notes-checks.mjs runs this with ClewSmokeExportDir set to
// the vault itself and ClewSmokeExisting=keep (Replace is held for the
// owner): Clew-app's print-batch-root-scenario.js, less its Replace.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { ipc, workspaceStore } = window.__clew;
const log = (s) => console.log('smoke-root: ' + s);
const row = (p) => Boolean(document.querySelector(`.tree-item[data-path="${CSS.escape(p)}"]`));
const rows = () => [...document.querySelectorAll('.tree-item[data-path]')].map((el) => el.dataset.path);
const until = async (test, ms = 10000) => {
	for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(20)) if (test()) return true;
	return false;
};

workspaceStore.setSidebar('left', { open: true, activeTool: 'files' });
await ipc.invoke('clew:note-write', { path: 'Essay.md', content: '# Essay\n\nA short essay, KEPT.\n' });
await ipc.invoke('clew:note-write', { path: 'Other.md', content: '# Other\n\nAnother, ALSO-KEPT.\n' });
await ipc.invoke('clew:note-write', { path: 'Essay.pdf', content: 'an older export (a stand-in)\n' });
// The iPad's note-write answers once the mirror has the note; the disk
// write follows (vault-manager.js). The stand-in must be on disk, as an
// older export is, before the batch asks native what the folder holds.
await window.__clewNative.flush();
await until(() => row('Essay.md') && row('Essay.pdf') && row('Other.md'));
log(`before rows=${JSON.stringify(rows())}`);

const kept = await ipc.invoke('clew:export-notes-print', { paths: ['Essay.md'] });
await sleep(50);
log(`keep outDir=${JSON.stringify(kept.outDir)} written=${JSON.stringify(kept.written)} failed=${JSON.stringify(kept.failed)} replaced=${kept.replaced} row=${row('Essay 2.pdf')}`);
const stand = await ipc.invoke('clew:note-read', { path: 'Essay.pdf' }).then((t) => String(t?.content ?? t), () => 'unreadable');
log(`stand-in unchanged=${stand === 'an older export (a stand-in)\n'}`);

const fresh = await ipc.invoke('clew:export-notes-print', { paths: ['Other.md'] });
await sleep(50);
log(`fresh written=${JSON.stringify(fresh.written)} failed=${JSON.stringify(fresh.failed)} row=${row('Other.pdf')}`);
await window.__clewSmokeShot('export-root');
