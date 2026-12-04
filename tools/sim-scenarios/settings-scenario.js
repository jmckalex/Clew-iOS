// Settings on the iPad after Clew-app 56b13f5 (a sidebar of pages, with
// search), and the editor's autocorrect attribute (ad09075). Run by
// tools/sim-settings-checks.mjs through tools/sim-smoke.mjs.
//   pages     the sidebar's pages: no Office documents, no Shell
//   general   General's groups (no Updates) and its intro
//   export    Export & PDF: paper size, the LaTeX style (no engine row, no
//             TikZ row), TeX fragments; no PDF viewer group; its intro
//   spelling  Editor → Spelling: the switch and its iPad hint, no languages
//             row, the autocorrect switch and its iPad hint
//   search    "spell": the Editor page's two rows; "zzqx": none
//   request   openSettings('trusted-vaults') shows that page
//   attr      a note's editor: autocorrect="off" (the setting off, as
//             CodeMirror has it), "on" with the setting on, "off" again with
//             spell checking off (autocorrect needs it)
//   narrow    Settings in a narrow pane (the owner's Q1 answer, "(B) Adapt";
//             src/shim/settings-narrow.js): the list of pages, a page across
//             the pane under "‹ Settings", search in the list, a request, the
//             pane widened and narrowed again, Settings opened narrow
// Screenshots: the sidebar at the iPad's full width; the narrow list, a
// narrow page, and a search's results for one page.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { workspaceStore, editorPool, settingsStore, ipc } = window.__clew;
const log = (s) => console.log('smoke-settings: ' + s);
const until = async (test, ms = 8000) => {
	for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(50)) if (test()) return true;
	return false;
};
const tap = (el) => el?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

workspaceStore.setSidebar('left', { open: false });
workspaceStore.setSidebar('right', { open: false });
const { actions } = window.__clew;
const open = (page) => actions.openSettings(page);
await ipc.invoke('clew:note-write', { path: 'Note.md', content: '# Note\n\nSome prose.\n' });
open();
await until(() => document.querySelector('clew-settings-view .settings-nav-item'));
await sleep(800);
const view = () => document.querySelector('clew-settings-view');
const show = async (id) => { tap(view().querySelector(`.settings-nav-item[data-page="${id}"]`)); await sleep(500); };
const active = () => view().querySelector('.settings-page.is-active');
const groups = () => [...active().querySelectorAll(':scope > .settings-section > h2')].map(text);
const rows = () => [...active().querySelectorAll('.settings-row')].filter((r) => !r.hidden).map((r) => text(r.querySelector('label, .settings-label, span')) || text(r).slice(0, 40));

log(`pages ${JSON.stringify([...view().querySelectorAll('.settings-nav-item')].map((b) => b.dataset.page))}`);
await show('general');
log(`general groups=${JSON.stringify(groups())} intro=${JSON.stringify(text(active().querySelector('.settings-page-intro')))}`);
await show('export');
log(`export groups=${JSON.stringify(groups())} rows=${JSON.stringify(rows())} intro=${JSON.stringify(text(active().querySelector('.settings-page-intro')))}`);
await show('editor');
const spelling = [...active().querySelectorAll(':scope > .settings-section')].find((s) => text(s.querySelector('h2')) === 'Spelling');
const hints = [...(spelling?.querySelectorAll('.settings-hint') ?? [])].filter((h) => !h.hidden).map(text);
const shownRows = [...(spelling?.querySelectorAll('.settings-row') ?? [])].filter((r) => !r.hidden && getComputedStyle(r).display !== 'none').map((r) => text(r).slice(0, 40));
log(`spelling rows=${JSON.stringify(shownRows)} hints=${JSON.stringify(hints)}`);
await window.__clewSmokeShot('settings-full-editor');

// Search.
const search = view().querySelector('.settings-search input');
search.focus();
search.value = 'spell';
search.dispatchEvent(new Event('input', { bubbles: true }));
await sleep(500);
const counts = () => [...view().querySelectorAll('.settings-nav-item')].map((b) => [b.dataset.page, text(b.querySelector('.settings-nav-count'))]).filter(([, n]) => n).map(([p, n]) => `${p}:${n}`);
const searchRows = () => [...view().querySelectorAll('.settings-page .settings-row')].filter((r) => !r.closest('.search-miss') && !r.hidden && getComputedStyle(r).display !== 'none').map((r) => text(r).slice(0, 40));
log(`search spell counts=${JSON.stringify(counts())} rows=${JSON.stringify(searchRows())} dim=${view().querySelectorAll('.settings-nav-item.is-dim').length} highlights=${globalThis.CSS?.highlights?.get('clew-settings-match')?.size ?? -1}`);
await window.__clewSmokeShot('settings-search-wide');
search.value = 'zzqx';
search.dispatchEvent(new Event('input', { bubbles: true }));
await sleep(400);
log(`search zzqx counts=${JSON.stringify(counts())} none=${JSON.stringify(text(view().querySelector('.settings-no-results')))} dim=${view().querySelectorAll('.settings-nav-item.is-dim').length}`);
search.value = '';
search.dispatchEvent(new Event('input', { bubbles: true }));
await sleep(300);

// A page asked for, as the trust notice asks.
open('trusted-vaults');
await sleep(600);
log(`request active=${active()?.dataset.page}`);

// The editor's autocorrect attribute.
const tab = workspaceStore.openNote('Note.md', { newTab: true, defaultMode: 'source' });
workspaceStore.setTabMode(tab.id, 'source');
await until(() => editorPool.get(tab.id)?.view);
await sleep(800);
const attr = () => editorPool.get(tab.id).view.contentDOM.getAttribute('autocorrect');
// Each setting change read twice: at once, and after the editor's next
// update (any transaction — a tap's selection is one). autocorrect.js's
// attribute is a function source, read on every update; upstream made no
// update when `autocorrect` itself changed, so the attribute lagged
// (on=off, on-after-update=on). Upstream's SettingWatch (Clew-app 20fdba6,
// item (c); the iPad's build patch until 2026-12-04) hears the setting, as
// spellcheck.js does: at once.
const update = async () => { const v = editorPool.get(tab.id).view; v.dispatch({ selection: v.state.selection }); await sleep(300); return attr(); };
const a0 = attr();
settingsStore.set('autocorrect', true);
await sleep(600);
const a1 = attr();
const a1u = await update();
settingsStore.set('spellcheck', false);
await sleep(600);
const a2 = attr();
settingsStore.set('spellcheck', true);
await sleep(300);
settingsStore.set('autocorrect', false);
await sleep(600);
const a3 = attr();
const a3u = await update();
log(`attr off=${a0} on=${a1} on-after-update=${a1u} spell-off=${a2} back=${a3} back-after-update=${a3u}`);

// Link previews with a trackpad's hover (Clew-app 5046097, 23eb983): the
// setting on, a mousemove over a link shows the preview, and its Open goes
// to a new tab (Hover.md kept) — or, with linkPreviewOpens 'this-tab', in
// place. Touch has no hover; the setting is off by default here.
settingsStore.set('linkPreview', 'hover');
await ipc.invoke('clew:note-write', { path: 'Hover.md', content: '# Hover\n\nSee [[Note]] and more text here.\n\nLast.\n' });
const htab = workspaceStore.openNote('Hover.md', { newTab: true, defaultMode: 'live' });
workspaceStore.setTabMode(htab.id, 'live');
await until(() => document.querySelector('.cm-editor.cm-live .le-wikilink'));
await sleep(800);
const tabs = () => workspaceStore.allGroups().flatMap((g) => g.tabs);
const previewOpen = async () => {
	// The pointer leaves the editor first, as a real one does between two
	// hovers: link-hover.js shows nothing for the link it last previewed.
	const hv = editorPool.get(htab.id).view;
	hv.dom.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false, cancelable: true }));
	window.__clew.linkPreview?.().hide?.();
	await sleep(500);
	hv.dispatch({ selection: { anchor: hv.state.doc.length } });
	await sleep(400);
	const r = document.querySelector('.cm-editor.cm-live .le-wikilink').getBoundingClientRect();
	const at = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
	document.elementFromPoint(at.x, at.y).dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, view: window }));
	await until(() => document.querySelector('clew-link-preview.shown .link-preview-open:not([hidden])'), 4000);
	const open = document.querySelector('clew-link-preview.shown .link-preview-open');
	const title = open?.title;
	open?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
	await sleep(1200);
	return `shown=${Boolean(open)} title=${JSON.stringify(title)} active=${workspaceStore.activeTab()?.path} tabs=${tabs().length} kept=${workspaceStore.findTab(htab.id)?.tab?.path}`;
};
for (const t of tabs()) if (t.id !== htab.id) { workspaceStore.closeTab(t.id, { force: true }); editorPool.close(t.id); }
log(`preview new-tab ${await previewOpen()}`);
for (const t of tabs()) if (t.id !== htab.id) { workspaceStore.closeTab(t.id, { force: true }); editorPool.close(t.id); }
workspaceStore.activateTab(htab.id);
if (workspaceStore.findTab(htab.id)?.tab?.path !== 'Hover.md') workspaceStore.navigate(htab.id, 'Hover.md');
settingsStore.set('linkPreviewOpens', 'this-tab');
await sleep(800);
log(`preview this-tab ${await previewOpen()}`);
settingsStore.set('linkPreviewOpens', 'new-tab');
settingsStore.set('linkPreview', 'off');

// Settings in a narrow pane (the owner's Q1 answer, "(B) Adapt";
// src/shim/settings-narrow.js). Both sidebars open narrow the view to
// ~276 px. Each line says the layout: narrow (the view's class), what shows
// (the list or a page), and the widths of the list and the page pane (0:
// not shown). Before the change: no narrow layout, the sidebar ~150 px and
// the page ~126 px beside it.
const w = (el) => (el ? Math.round(el.getBoundingClientRect().width) : 0);
const layout = () => {
	const v = view();
	const showing = !v.classList.contains('is-narrow') ? 'sidebar' : v.classList.contains('is-narrow-page') ? 'page' : 'list';
	return `pane=${w(v)} narrow=${v.classList.contains('is-narrow')} showing=${showing} list=${w(v.querySelector('.settings-nav'))} page=${w(v.querySelector('.settings-main'))}`;
};
const backButton = () => view().querySelector('.settings-back');
const back = async () => { const b = backButton(); if (b) tap(b); await sleep(400); return Boolean(b); };
const shownBack = () => { const b = backButton(); return Boolean(b) && getComputedStyle(b).display !== 'none' && w(b) > 0; };
const settingsTabs = () => workspaceStore.allGroups().flatMap((g) => g.tabs).filter((t) => t.kind === 'settings');
const typeSearch = async (q) => {
	const input = view().querySelector('.settings-search input');
	input.value = q;
	input.dispatchEvent(new Event('input', { bubbles: true }));
	await sleep(450);
};

open('editor');
await sleep(400);
log(`wide ${layout()} active=${active()?.dataset.page}`);
workspaceStore.setSidebar('left', { open: true, activeTool: 'files' });
workspaceStore.setSidebar('right', { open: true });
await sleep(1200);
// The page that was showing stays, across the pane.
log(`narrow from-wide ${layout()} active=${active()?.dataset.page} back=${shownBack()}`);
await window.__clewSmokeShot('settings-narrow-page');
const wentBack = await back();
const item = view().querySelector('.settings-nav-item[data-page="export"]');
log(`narrow back=${wentBack} ${layout()} item-height=${Math.round(item?.getBoundingClientRect().height ?? 0)} label-width=${w(item?.querySelector('.settings-nav-label'))}`);
await window.__clewSmokeShot('settings-narrow-list');
tap(item);
await sleep(500);
const firstRow = active()?.querySelector('.settings-row');
log(`narrow tap ${layout()} active=${active()?.dataset.page} back=${shownBack()} row-width=${w(firstRow)}`);
await back();
// A search in the list: its counts; a page with hits opens on its results
// alone, the words highlighted; Back keeps the search.
await typeSearch('spell');
log(`narrow search ${layout()} counts=${JSON.stringify(counts())} dim=${view().querySelectorAll('.settings-nav-item.is-dim').length}`);
tap(view().querySelector('.settings-nav-item[data-page="editor"]'));
await sleep(500);
const visiblePages = [...view().querySelectorAll('.settings-page')].filter((p) => getComputedStyle(p).display !== 'none').map((p) => p.dataset.page);
const marks = globalThis.CSS?.highlights?.get('clew-settings-match')?.size ?? -1;
log(`narrow results ${layout()} pages=${JSON.stringify(visiblePages)} rows=${JSON.stringify(searchRows())} highlights=${marks} title=${JSON.stringify(text(view().querySelector('.settings-results-title')))}`);
await window.__clewSmokeShot('settings-narrow-results');
await back();
log(`narrow results-back ${layout()} query=${JSON.stringify(view().querySelector('.settings-search input').value)} counts=${JSON.stringify(counts())}`);
await typeSearch('zzqx');
const listNone = view().querySelector('.settings-nav-none');
log(`narrow none ${layout()} line=${JSON.stringify(listNone && !listNone.hidden ? text(listNone) : '')}`);
await typeSearch('');
// A page asked for while the list shows (the trust notice's "Trusted vaults…").
open('trusted-vaults');
await sleep(600);
log(`narrow request ${layout()} active=${active()?.dataset.page} back=${shownBack()}`);
// Wide again (the sidebars closed): the sidebar, the page kept.
workspaceStore.setSidebar('left', { open: false });
workspaceStore.setSidebar('right', { open: false });
await sleep(1000);
log(`rewide ${layout()} active=${active()?.dataset.page} back=${shownBack()}`);
// Settings opened in a narrow pane: the list; opened for a page: that page.
const reopen = async (page) => {
	for (const t of settingsTabs()) workspaceStore.closeTab(t.id, { force: true });
	await sleep(400);
	workspaceStore.setSidebar('left', { open: true, activeTool: 'files' });
	workspaceStore.setSidebar('right', { open: true });
	await sleep(800);
	open(page);
	await until(() => view()?.querySelector('.settings-nav-item'));
	await sleep(900);
	return `${layout()} active=${active()?.dataset.page}`;
};
log(`narrow open ${await reopen()}`);
log(`narrow open-page ${await reopen('vault')}`);
workspaceStore.setSidebar('left', { open: false });
workspaceStore.setSidebar('right', { open: false });
await sleep(300);
