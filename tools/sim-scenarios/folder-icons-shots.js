// The file explorer's named folders (Clew-app 03a08c5, the owner's "Folder
// icons by name", 2026-12-01) as the iPad draws them, for Clew-docs: over the
// vault Clew-app's smoke/make-folder-icons-vault.mjs makes, with the left
// sidebar open, two folders open (images, src) and the rest closed, a
// screenshot in the dark theme and one in the light. Run by
// tools/sim-smoke.mjs; the shots are dark.png and light.png in its --out.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { settingsStore, workspaceStore } = window.__clew;
const log = (s) => console.log('smoke-folder-shots: ' + s);
const explorer = document.querySelector('clew-file-explorer');
const rowOf = (path) => explorer.querySelector(`.tree-item.is-folder[data-path="${CSS.escape(path)}"]`);
const until = async (test, ms = 5000) => { for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(50)) if (test()) return true; return false; };
const theme = settingsStore.get('theme');
workspaceStore.setSidebar('left', { open: true });
workspaceStore.setSidebar('right', { open: false });
await until(() => rowOf('images') && rowOf('src'));
for (const f of ['images', 'src']) {
	if (!workspaceStore.expandedFolders.includes(f)) rowOf(f)?.click();
	await sleep(200);
}
await until(() => ['images', 'src'].every((f) => workspaceStore.expandedFolders.includes(f)));
for (const t of ['dark', 'light']) {
	settingsStore.set('theme', t);
	await sleep(800);
	const icons = [...explorer.querySelectorAll('.tree-item')].map((row) => `${row.dataset.path}=${row.querySelector('img.tree-icon')?.src.split('/').pop()}`);
	log(`${t} ${JSON.stringify(icons)}`);
	await window.__clewSmokeShot(t);
}
if (theme) settingsStore.set('theme', theme);
await sleep(300);
log('done');
