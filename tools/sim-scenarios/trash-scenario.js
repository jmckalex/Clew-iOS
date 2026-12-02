// Delete in a local vault, and "Deleted notes…" (the owner's answer "iPad
// trash folder", 2026-12-01; VaultTrash.swift, src/shim/vault-trash.js). Run
// by tools/sim-trash-checks.mjs through tools/sim-smoke.mjs, on an empty
// vault in the app's Documents — a local folder, with no system Trash.
// Everything through the app's own surfaces: the explorer's long-press
// menus (ios-ui.js turns a long press into contextmenu), the sheet's
// buttons. Each line says what the app shows:
//   seen     a note's row in the explorer, the index (quick switcher,
//            backlinks), search, and whether [[Ann]] resolves
//   deleted  the same after the explorer's Delete
//   sheet    the sheet's rows, as drawn
//   restore  a Restore: the sheet's words, and the note seen again
//   clash    a Restore whose name is taken now: numbered, the new one kept
//   folder   a folder deleted and restored whole
//   purge    Delete Now, asked first
//   empty    Empty Trash, asked first
//   left     one note deleted last, left in the trash for the Mac to read
// On a build without the vault's trash (before 2026-12-02), the sheet's
// lines say `sheet=none`; the container the checks read says the rest.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { workspaceStore, vaultStore, ipc } = window.__clew;
const log = (s) => console.log('smoke-trash: ' + s);
const flush = () => window.__clewNative?.flush?.();
const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

workspaceStore.setSidebar('left', { open: true, activeTool: 'files' });
workspaceStore.setSidebar('right', { open: false });
const write = async (rel, content) => { await ipc.invoke('clew:note-write', { path: rel, content }); };
await write('Essays/Ann.md', '# Ann\n\nAnn’s essay on the zebracorn.\n');
await write('Essays/Bob.md', '# Bob\n\nBob’s essay.\n');
await write('Links.md', '# Links\n\nSee [[Ann]].\n');
await write('Lone/Old.md', '# Old\n\nAn old note, quokkafish.\n');
await write('Lone/Older.md', '# Older\n');
await write('Gone.md', '# Gone\n');
await write('Also gone.md', '# Also gone\n');
await write('Left.md', '# Left\n\nLeft in the trash.\n');
await flush();
await sleep(2500);

const explorer = () => document.querySelector('clew-file-explorer');
const rowFor = (p) => explorer()?.querySelector('.tree-item[data-path="' + CSS.escape(p) + '"]');
const openFolder = async (p) => {
	if (!workspaceStore.expandedFolders.includes(p)) rowFor(p)?.click();
	await sleep(500);
};
const menuItems = () => [...document.querySelectorAll('.clew-menu .menu-item')];
const pick = async (label) => {
	const item = menuItems().find((b) => b.textContent === label);
	item?.click();
	await sleep(600);
	return Boolean(item);
};
/** The explorer's Delete, through a row's long-press menu. */
const del = async (p) => {
	const parent = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
	if (parent) await openFolder(parent);
	const row = rowFor(p);
	if (!row) return 'no-row';
	const r = row.getBoundingClientRect();
	row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 5 }));
	await sleep(300);
	const ok = await pick('Delete');
	await flush();
	await sleep(1200);
	return ok ? 'deleted' : 'no-delete-item';
};
const searchHits = async (q) => {
	const res = await ipc.invoke('clew:search', { query: q });
	return Array.isArray(res) ? res.length : (res?.results?.length ?? res?.files?.length ?? -1);
};
const seen = async (p, word) => {
	const parent = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
	if (parent && rowFor(parent)) await openFolder(parent);
	const name = p.slice(p.lastIndexOf('/') + 1).replace(/\.md$/, '');
	return `row=${Boolean(rowFor(p))} index=${vaultStore.resolveNoteName(name) === p} backlinks=${(vaultStore.backlinksFor(p) ?? []).length} search=${await searchHits(word)}`;
};

log(`seen ann ${await seen('Essays/Ann.md', 'zebracorn')}`);
log(`deleted ann ${await del('Essays/Ann.md')}`);
log(`deleted-seen ann ${await seen('Essays/Ann.md', 'zebracorn')} link=${vaultStore.resolveNoteName('Ann') ?? 'unresolved'}`);

// The sheet, from the explorer's menu on its empty space.
const sheetBox = () => document.querySelector('.ios-sheet.ios-trash');
const openSheet = async () => {
	const ex = explorer();
	// The tree's background (its sizer, under windowing): the vault root's menu.
	const area = ex?.querySelector('.file-tree-sizer') ?? ex;
	const r = area.getBoundingClientRect();
	area.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 30, clientY: r.bottom - 30 }));
	await sleep(300);
	const items = menuItems().map((b) => b.textContent);
	const ok = await pick('Deleted notes…');
	if (!ok) document.querySelector('.clew-menu')?.remove();
	await sleep(500);
	return { items, ok: ok && Boolean(sheetBox()) };
};
const rows = () => [...(sheetBox()?.querySelectorAll('.ios-trash-row') ?? [])].map((row) => `${text(row.querySelector('.ios-vault-name'))} | ${text(row.querySelector('.ios-vault-where')).replace(/ · deleted .*/, '')}`);
const rowNamed = (name) => [...(sheetBox()?.querySelectorAll('.ios-trash-row') ?? [])].find((row) => text(row.querySelector('.ios-vault-name')) === name);
const tapIn = async (row, selector) => { row?.querySelector(selector)?.click(); await sleep(900); };
const status = () => text(sheetBox()?.querySelector('.ios-vault-status'));
const closeSheet = async () => { sheetBox()?.querySelector('.ios-sheet-done')?.click(); await sleep(400); };

const first = await openSheet();
log(`sheet menu=${JSON.stringify(first.items.filter((t) => t))} open=${first.ok} rows=${JSON.stringify(rows())}`);
if (first.ok) await window.__clewSmokeShot('trash-sheet');

if (first.ok) {
	await tapIn(rowNamed('Ann.md'), '.is-restore');
	log(`restore status=${JSON.stringify(status())} rows=${JSON.stringify(rows())}`);
	await closeSheet();
	await sleep(800);
	log(`restored-seen ann ${await seen('Essays/Ann.md', 'zebracorn')} link=${vaultStore.resolveNoteName('Ann') ?? 'unresolved'} text=${JSON.stringify(await ipc.invoke('clew:note-read', { path: 'Essays/Ann.md' }))}`);

	// Its name taken now: numbered beside it.
	await del('Essays/Ann.md');
	await write('Essays/Ann.md', '# Ann\n\nA new Ann.\n');
	await flush();
	await sleep(1200);
	await openSheet();
	await tapIn(rowNamed('Ann.md'), '.is-restore');
	log(`clash status=${JSON.stringify(status())} new=${JSON.stringify(await ipc.invoke('clew:note-read', { path: 'Essays/Ann.md' }))} old=${JSON.stringify(await ipc.invoke('clew:note-read', { path: 'Essays/Ann 2.md' }).catch(() => null))}`);
	await closeSheet();

	// A folder, whole.
	log(`folder deleted ${await del('Lone')} row=${Boolean(rowFor('Lone'))}`);
	await openSheet();
	log(`folder rows=${JSON.stringify(rows())}`);
	await tapIn(rowNamed('Lone'), '.is-restore');
	log(`folder status=${JSON.stringify(status())}`);
	await closeSheet();
	await sleep(800);
	log(`folder-seen ${await seen('Lone/Old.md', 'quokkafish')} older=${JSON.stringify(await ipc.invoke('clew:note-read', { path: 'Lone/Older.md' }).catch(() => null))}`);

	// Delete Now: asked in the row, then gone for good.
	await del('Gone.md');
	await openSheet();
	await tapIn(rowNamed('Gone.md'), '.is-purge');
	const asked = text(rowNamed('Gone.md')?.querySelector('.ios-trash-ask span'));
	await window.__clewSmokeShot('trash-ask');
	await tapIn(rowNamed('Gone.md'), '.is-confirm');
	log(`purge asked=${JSON.stringify(asked)} status=${JSON.stringify(status())} rows=${JSON.stringify(rows())}`);
	await closeSheet();

	// Empty: asked at the foot; every entry gone.
	await del('Also gone.md');
	await del('Essays/Bob.md');
	await openSheet();
	const before = rows();
	sheetBox()?.querySelector('.is-empty')?.click();
	await sleep(400);
	const askedEmpty = text(sheetBox()?.querySelector('.ios-trash-foot .ios-trash-ask span'));
	sheetBox()?.querySelector('.ios-trash-foot .is-confirm')?.click();
	await sleep(1000);
	log(`empty before=${JSON.stringify(before)} asked=${JSON.stringify(askedEmpty)} status=${JSON.stringify(status())} none=${JSON.stringify(text(sheetBox()?.querySelector('.ios-trash-none')))}`);
	await closeSheet();
}

// One left in the trash, for the checks to find in the container.
log(`left ${await del('Left.md')}`);
