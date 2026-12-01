// Environments on the iPad (Clew-app 73b9d0e…42762c1), the parts Clew-app's
// own scenarios cannot show for a touch screen. tools/sim-env-checks.mjs runs
// this through tools/sim-smoke.mjs on an empty vault and judges its lines.
//   1. ⌥⌘E with no keyboard: the toolbar's "Block…" popover offers the
//      Format menu's "Environment" (format-spec.js), and it opens the same
//      name field. The name is typed (execCommand, as typing reaches
//      WebKit) and Return pressed (a keydown Enter, which CodeMirror holds
//      on iOS and runs through its keymap).
//   2. An `@end(theorem)` shown inside a code fence does not close the
//      theorem (jmarkdown fd9df17, 85eefad; shared/code-fences.js): in
//      reading view the theorem holds the fence and the line after it, and
//      live edit draws one environment with one number.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { workspaceStore, editorPool, ipc } = window.__clew;
const log = (s) => console.log('smoke-env: ' + s);
const until = async (test, ms = 8000) => {
	for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(50)) if (test()) return true;
	return false;
};
const tap = (el) => {
	const r = el.getBoundingClientRect();
	const at = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
	el.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerType: 'touch', isPrimary: true }));
	el.dispatchEvent(new PointerEvent('pointerup', { ...at, pointerType: 'touch', isPrimary: true }));
	el.dispatchEvent(new MouseEvent('click', at));
};

// 1. The toolbar's route.
await ipc.invoke('clew:note-write', { path: 'Touch.md', content: '# Touch\n\nA paragraph.\n' });
const tab = workspaceStore.openNote('Touch.md', { newTab: true, defaultMode: 'live' });
workspaceStore.setTabMode(tab.id, 'live');
await until(() => editorPool.get(tab.id)?.view);
const view = editorPool.get(tab.id).view;
const doc = () => view.state.doc.toString();
view.focus();
view.dispatch({ selection: { anchor: view.state.doc.length } });
await sleep(800);
// The toolbar's own route at this width: "Block…" on the bar, or, where
// the bar has no room for it, in the "…" overflow menu (as in portrait with
// both sidebars open).
let route = 'none';
const onBar = document.querySelector('clew-editor-toolbar .toolbar-button[data-popover="block"]');
if (onBar?.offsetParent) {
	route = 'bar';
	tap(onBar);
} else {
	const more = document.querySelector('clew-editor-toolbar .toolbar-more');
	if (more?.offsetParent) {
		tap(more);
		await until(() => document.querySelector('.clew-popover .popover-item'));
		const item = [...document.querySelectorAll('.clew-popover .popover-item')].find((b) => b.querySelector('.popover-label')?.textContent === 'Block…');
		if (item) { route = 'overflow'; tap(item); }
	}
}
log(`toolbar route=${route}`);
await sleep(300);
await until(() => document.querySelector('.clew-popover .popover-item'));
const items = [...document.querySelectorAll('.clew-popover .popover-item')].map((b) => b.querySelector('.popover-label')?.textContent ?? b.textContent);
log(`popover items=${JSON.stringify(items.slice(0, 4))}`);
const env = [...document.querySelectorAll('.clew-popover .popover-item')].find((b) => /^Environment/.test(b.textContent));
if (env) tap(env);
await until(() => doc().includes('@begin('));
await sleep(300);
const tail = (n) => JSON.stringify(doc().split('\n').slice(-n));
log(`field lines=${tail(3)} marks=${view.contentDOM.querySelectorAll('.cm-env-name, .cm-env-name-hint').length} focused=${view.hasFocus}`);
for (const ch of 'lemma') { document.execCommand('insertText', false, ch); await sleep(40); }
await sleep(300);
log(`typed lines=${tail(3)}`);
const enter = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true });
Object.defineProperty(enter, 'keyCode', { get: () => 13 });
view.contentDOM.dispatchEvent(enter);
await sleep(700);
const line = view.state.doc.lineAt(view.state.selection.main.head);
log(`entered line=${JSON.stringify(line.text)} number=${line.number} lines=${tail(3)} marks=${view.contentDOM.querySelectorAll('.cm-env-name').length}`);
view.dispatch({ selection: { anchor: 0 } });
await sleep(800);
log(`heads ${JSON.stringify([...view.contentDOM.querySelectorAll('.le-env-head')].map((h) => h.textContent))}`);
await window.__clewSmokeShot('env-toolbar');

// 2. An @end inside a fence.
await ipc.invoke('clew:note-write', { path: 'Fence.md', content: [
	'# Fence', '',
	'@begin(theorem)', 'The claim.', '', '```', '@end(theorem)', '```', '', 'After the fence, INSIDE.', '@end(theorem)', '',
	'@begin(theorem)', 'The second.', '@end(theorem)', '',
	'Outside.', '',
].join('\n') });
const html = await window.__clewNative.renderNote('Fence.md');
const holder = new DOMParser().parseFromString(html, 'text/html');
const theorems = [...holder.querySelectorAll('div[data-kind="theorem"]')];
log(`reading theorems=${theorems.length} first-holds-fence=${Boolean(theorems[0]?.querySelector('pre'))} first-holds-after=${Boolean(theorems[0]?.textContent.includes('INSIDE'))} outside-free=${!theorems.some((t) => t.textContent.includes('Outside.'))}`);
const fenceTab = workspaceStore.openNote('Fence.md', { newTab: true, defaultMode: 'live' });
workspaceStore.setTabMode(fenceTab.id, 'live');
await until(() => editorPool.get(fenceTab.id)?.view?.contentDOM.querySelector('.le-env-head'));
await sleep(800);
const fview = editorPool.get(fenceTab.id).view;
fview.dispatch({ selection: { anchor: fview.state.doc.length } });
await sleep(500);
log(`live heads=${JSON.stringify([...fview.contentDOM.querySelectorAll('.le-env-head')].map((h) => h.textContent))}`);
await window.__clewSmokeShot('env-fence');
