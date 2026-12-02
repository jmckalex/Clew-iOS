// Replace in "Export notes as PDF (reading view)" in a LOCAL folder (rule (A):
// the old PDFs into "Replaced PDFs" with a hidden record; ReplacedPDFs.swift),
// and putting them back from "Deleted notes…" (the Replaced PDFs folder's
// "Restore PDFs…"). Run by tools/sim-replace-checks.mjs: the picker and the
// question are the Debug build's smoke defaults (ClewSmokeExportDir,
// ClewSmokeExisting=replace). Lines:
//   first     the first export's report; what the explorer shows
//   second    the second: the first new Ann.pdf aside too, numbered
//   rows      the sheet's Replaced PDFs rows, from the folder's menu
//   restore   Ann.pdf (the oldest) back beside the newest: numbered
//   restore2  Ann 2.pdf — the record says it came from Ann.pdf: "Ann 3.pdf"
//   left      what stays aside (Week 2/Cy.pdf), for the checks to read
//   another   a folder outside the vault, picked: its group, a restore in it
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { workspaceStore, vaultStore } = window.__clew;
const log = (s) => console.log('smoke-replace: ' + s);
const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const until = async (test, ms = 10000) => {
	for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(100)) if (test()) return true;
	return false;
};
workspaceStore.setSidebar('left', { open: true, activeTool: 'files' });
await sleep(1500);
const row = (p) => document.querySelector(`clew-file-explorer .tree-item[data-path="${CSS.escape(p)}"]`);
const menuOn = async (p) => {
	const r = row(p).getBoundingClientRect();
	row(p).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 5 }));
	await sleep(300);
	return [...document.querySelectorAll('.clew-menu .menu-item')];
};
const exportEssays = async () => {
	(await menuOn('Essays')).find((b) => b.textContent === 'Export notes as PDF (reading view)…')?.click();
	await until(() => document.querySelector('.clew-print-sheet'));
	await sleep(500);
	const sheet = document.querySelector('.clew-print-sheet');
	sheet.querySelector('[data-print-action="export"]').click();
	await until(() => ['done', 'failed', 'canceled'].includes(sheet.dataset.state) || !sheet.isConnected, 120000);
	await sleep(500);
	const report = text(sheet.querySelector('.clew-sheet-body'));
	const state = sheet.isConnected ? sheet.dataset.state : 'closed';
	[...sheet.querySelectorAll('.clew-sheet-buttons button')].find((b) => b.textContent === 'Done')?.click();
	await sleep(500);
	return `state=${state} report=${JSON.stringify(report)}`;
};
const has = (paths) => JSON.stringify(paths.map((p) => vaultStore.pathExists(p)));

log(`first ${await exportEssays()} has=${has(['PDFs/Ann.pdf', 'PDFs/Replaced PDFs/Ann.pdf', 'PDFs/Replaced PDFs/Week 2/Cy.pdf'])}`);
log(`second ${await exportEssays()} has=${has(['PDFs/Replaced PDFs/Ann 2.pdf'])}`);

// The Replaced PDFs folder's own menu.
if (!workspaceStore.expandedFolders.includes('PDFs')) row('PDFs')?.click();
await sleep(600);
const items = row('PDFs/Replaced PDFs') ? (await menuOn('PDFs/Replaced PDFs')).map((b) => b.textContent) : [];
const restoreItem = [...document.querySelectorAll('.clew-menu .menu-item')].find((b) => b.textContent === 'Restore PDFs…');
restoreItem?.click();
if (!restoreItem) document.querySelector('.clew-menu')?.remove();
await sleep(1200);
const box = () => document.querySelector('.ios-sheet.ios-trash');
const rows = () => [...(box()?.querySelectorAll('.ios-trash-replaced .ios-trash-row') ?? [])];
const describe = (r) => `${text(r.querySelector('.ios-vault-name'))} | ${text(r.querySelector('.ios-vault-where')).replace(/ · replaced .*/, '')}`;
log(`rows menu=${JSON.stringify(items.filter((t) => t.startsWith('Restore') || t.startsWith('Export')))} open=${Boolean(box())} group=${JSON.stringify(text(box()?.querySelector('.ios-trash-group')))} ${JSON.stringify(rows().map(describe))}`);
if (box()) await window.__clewSmokeShot('replaced-sheet');
const restore = async (file) => {
	const r = rows().find((x) => x.dataset.id === file);
	r?.querySelector('.is-restore')?.click();
	await sleep(1500);
	return `status=${JSON.stringify(text(box()?.querySelector('.ios-vault-status')))}`;
};
log(`restore ${await restore('Ann.pdf')} has=${has(['PDFs/Ann 2.pdf'])}`);
log(`restore2 ${await restore('Ann 2.pdf')} has=${has(['PDFs/Ann 3.pdf'])}`);
log(`left rows=${JSON.stringify(rows().map(describe))} folder=${vaultStore.pathExists('PDFs/Replaced PDFs/Week 2/Cy.pdf')}`);
// Another folder, outside the vault, through the picker (the Debug build's
// ClewSmokeReplacedDir stands in for it): its group, a restore into it.
box()?.querySelector('.is-pick-replaced')?.click();
await sleep(1500);
const groups = [...(box()?.querySelectorAll('.ios-trash-group') ?? [])].map(text);
const outside = [...(box()?.querySelectorAll('.ios-trash-replaced .ios-trash-row') ?? [])].filter((r) => r.dataset.id === 'Old.pdf');
outside[0]?.querySelector('.is-restore')?.click();
await sleep(1500);
log(`another groups=${JSON.stringify(groups)} rows=${outside.length} status=${JSON.stringify(text(box()?.querySelector('.ios-vault-status')))}`);
box()?.querySelector('.ios-sheet-done')?.click();
await sleep(300);
