// "Deleted Before This Update" in "Deleted notes…" (EarlierTrash.swift; the
// owner's "Recover via history"). Run by tools/sim-earlier-checks.mjs, which
// seeds Clew's Documents/.Trash as an older build left it, this vault's note
// history, and another vault ("Other Vault") with its own. Each line says
// what the sheet shows and what a tap did:
//   rows      each earlier item: name | what its history found | its buttons
//   exact     Ann.md, matched exactly: Restore — back in Essays, [[Ann]] resolving
//   likely    Bob.md, a likely match said so: "Restore to Notes"
//   tie       Dan.md, two places: "Restore to Y"
//   other     Eve.md, matched in Other Vault: restored there, not here
//   none      Cat.md, no history: this vault's top folder
//   purge     Fox.md: Delete Now, asked first
//   all       the rest: Delete All, asked first; the section gone
// On a build without the section, `rows=[]` and nothing moves.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { workspaceStore, vaultStore, ipc } = window.__clew;
const log = (s) => console.log('smoke-earlier: ' + s);
const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

workspaceStore.setSidebar('left', { open: true, activeTool: 'files' });
await sleep(2500);
const explorer = () => document.querySelector('clew-file-explorer');
const sheetBox = () => document.querySelector('.ios-sheet.ios-trash');
const openSheet = async () => {
	const area = explorer()?.querySelector('.file-tree-sizer') ?? explorer();
	const r = area.getBoundingClientRect();
	area.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 30, clientY: r.bottom - 30 }));
	await sleep(300);
	const item = [...document.querySelectorAll('.clew-menu .menu-item')].find((b) => b.textContent === 'Deleted notes…');
	if (!item) { document.querySelector('.clew-menu')?.remove(); return false; }
	item.click();
	await sleep(900);
	return Boolean(sheetBox());
};
const earlierRows = () => [...(sheetBox()?.querySelectorAll('.ios-trash-earlier .ios-trash-row') ?? [])];
const rowNamed = (name) => earlierRows().find((r) => text(r.querySelector('.ios-vault-name')) === name);
const describe = (r) => `${text(r.querySelector('.ios-vault-name'))} | ${text(r.querySelector('.ios-trash-found'))} | ${[...r.querySelectorAll('.is-restore')].map(text).join(' / ')}`;
const status = () => text(sheetBox()?.querySelector('.ios-vault-status'));
const tapButton = async (name, label) => {
	const b = [...(rowNamed(name)?.querySelectorAll('button') ?? [])].find((x) => text(x) === label);
	b?.click();
	await sleep(1200);
	return Boolean(b);
};
const read = async (rel) => ipc.invoke('clew:note-read', { path: rel }).catch(() => null);

const opened = await openSheet();
log(`rows open=${opened} ${JSON.stringify(earlierRows().map(describe))}`);
if (opened && earlierRows().length) {
	await window.__clewSmokeShot('earlier-sheet');
	log(`exact tapped=${await tapButton('Ann.md', 'Restore')} status=${JSON.stringify(status())} link=${vaultStore.resolveNoteName('Ann') ?? 'unresolved'} text=${JSON.stringify(await read('Essays/Ann.md'))}`);
	log(`likely tapped=${await tapButton('Bob.md', 'Restore to Notes')} status=${JSON.stringify(status())} text=${JSON.stringify(await read('Notes/Bob.md'))}`);
	log(`tie tapped=${await tapButton('Dan.md', 'Restore to Y')} status=${JSON.stringify(status())} y=${JSON.stringify(await read('Y/Dan.md'))} x=${JSON.stringify(await read('X/Dan.md'))}`);
	log(`other tapped=${await tapButton('Eve.md', 'Restore')} status=${JSON.stringify(status())} here=${JSON.stringify(await read('Eve.md'))}`);
	log(`none tapped=${await tapButton('Cat.md', 'Restore to This Vault’s Top Folder')} status=${JSON.stringify(status())} text=${JSON.stringify(await read('Cat.md'))}`);
	await tapButton('Fox.md', 'Delete Now');
	const asked = text(rowNamed('Fox.md')?.querySelector('.ios-trash-ask span'));
	await tapButton('Fox.md', 'Delete');
	log(`purge asked=${JSON.stringify(asked)} status=${JSON.stringify(status())} rows=${JSON.stringify(earlierRows().map((r) => text(r.querySelector('.ios-vault-name'))))}`);
	sheetBox()?.querySelector('.is-empty-earlier')?.click();
	await sleep(400);
	const askedAll = text(sheetBox()?.querySelector('.ios-trash-earlier .ios-trash-foot .ios-trash-ask span'));
	sheetBox()?.querySelector('.ios-trash-earlier .ios-trash-foot .is-confirm')?.click();
	await sleep(1200);
	log(`all asked=${JSON.stringify(askedAll)} status=${JSON.stringify(status())} section=${Boolean(sheetBox()?.querySelector('.ios-trash-earlier .ios-trash-section'))}`);
}
sheetBox()?.querySelector('.ios-sheet-done')?.click();
await sleep(300);
