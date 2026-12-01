// Reading and writing on the iPad after Clew-app 5046097…a2a0e7b, in the app.
// tools/sim-reading-checks.mjs runs this through tools/sim-smoke.mjs and
// reads what the app printed (pdftotext -bbox, on the Mac).
//   1. Spell checking (9bcd744): the editor's content carries
//      spellcheck="true", and what is not prose — a code span, maths, a
//      wikilink's target, a citation — spellcheck="false", in source mode
//      and live edit; the setting off takes the attribute away. (WKWebView's
//      own marks and suggestions are a device's to show.)
//   2. Paragraphs (f474784) in the iPad's own printers: the same note printed
//      spaced (ParaS.pdf) and indented (ParaI.pdf) by "Export note as PDF
//      (reading view)", and shared as HTML indented — each into tmp/ for the
//      share sheet.
//   3. A callout ends at its last `>` line (dbc20f2): reading view sets the
//      line after it as a paragraph after the box, and live edit draws it
//      outside the box.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { workspaceStore, editorPool, settingsStore, ipc } = window.__clew;
const log = (s) => console.log('smoke-reading: ' + s);
const until = async (test, ms = 8000) => {
	for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(50)) if (test()) return true;
	return false;
};

// 1. Spell checking.
await ipc.invoke('clew:note-write', { path: 'Spell.md', content: '# Spell\n\nA wrod in prose with `inlnecode`, maths $betta$, a link [[tagret]] and \\cite{Smithh}.\n\nLast line.\n' });
const WORDS = ['wrod', 'inlnecode', 'betta', 'tagret', 'Smithh'];
/** Each word's spellcheck as the DOM gives it: the nearest attribute above its text. */
const checked = (view) => WORDS.map((w) => {
	const walker = document.createTreeWalker(view.contentDOM, NodeFilter.SHOW_TEXT);
	for (let n = walker.nextNode(); n; n = walker.nextNode()) {
		if (!n.data.includes(w)) continue;
		// Inside a widget (a chip, contenteditable=false) nothing is checked.
		if (n.parentElement.closest('[contenteditable="false"]')) return `${w}=widget`;
		return `${w}=${n.parentElement.closest('[spellcheck]')?.getAttribute('spellcheck') ?? 'none'}`;
	}
	return `${w}=drawn`;
}).join(' ');
const tab = workspaceStore.openNote('Spell.md', { newTab: true, defaultMode: 'source' });
for (const mode of ['source', 'live']) {
	workspaceStore.setTabMode(tab.id, mode);
	await until(() => editorPool.get(tab.id)?.view);
	await sleep(1200);
	const view = editorPool.get(tab.id).view;
	view.dispatch({ selection: { anchor: view.state.doc.length } });
	await sleep(600);
	log(`spell ${mode} attr=${view.contentDOM.getAttribute('spellcheck')} ${checked(view)}`);
}
settingsStore.set('spellcheck', false);
await sleep(800);
log(`spell off attr=${editorPool.get(tab.id).view.contentDOM.getAttribute('spellcheck')}`);
settingsStore.set('spellcheck', true);
await sleep(800);
log(`spell on-again attr=${editorPool.get(tab.id).view.contentDOM.getAttribute('spellcheck')}`);

// 2. Paragraphs in the printers.
const PARAS = '# Paragraphs\n\nFirstword after the heading. It runs on for a while so that it wraps onto a second line in reading view, which is where an indent would show.\n\nSecondword paragraph, after the first. In the book style it is indented and has no space above it.\n\nThirdword paragraph, the last.\n';
await ipc.invoke('clew:note-write', { path: 'ParaS.md', content: PARAS });
await ipc.invoke('clew:note-write', { path: 'ParaI.md', content: PARAS });
await window.__clewNative.flush();
settingsStore.set('readingParagraphs', 'spaced');
const s = await ipc.invoke('clew:export-note', { path: 'ParaS.md', format: 'print-pdf' }).catch((e) => ({ error: String(e) }));
log(`print spaced ${JSON.stringify(s)}`);
await sleep(1500);
settingsStore.set('readingParagraphs', 'indented');
const i = await ipc.invoke('clew:export-note', { path: 'ParaI.md', format: 'print-pdf' }).catch((e) => ({ error: String(e) }));
log(`print indented ${JSON.stringify(i)}`);
await sleep(1500);
const h = await ipc.invoke('clew:export-note', { path: 'ParaI.md', format: 'html' }).catch((e) => ({ error: String(e) }));
log(`html indented ${JSON.stringify({ shared: h.shared, error: h.error })}`);
await sleep(1500);
settingsStore.set('readingParagraphs', 'spaced');

// 3. A callout ends at its last `>` line.
await ipc.invoke('clew:note-write', { path: 'Callout.md', content: '# Callout\n\n> [!note] A title\n> The body, INSIDE.\nAfter the callout, OUTSIDE.\n\nLast line.\n' });
const html = await window.__clewNative.renderNote('Callout.md');
const doc = new DOMParser().parseFromString(html, 'text/html');
const box = doc.querySelector('.callout');
const after = [...doc.querySelectorAll('p')].find((p) => p.textContent.includes('OUTSIDE'));
log(`callout reading box=${Boolean(box)} inside=${Boolean(box?.textContent.includes('INSIDE'))} outside-in-box=${Boolean(box?.textContent.includes('OUTSIDE'))} after-is-p=${Boolean(after && !after.closest('.callout'))}`);
const ctab = workspaceStore.openNote('Callout.md', { newTab: true, defaultMode: 'live' });
workspaceStore.setTabMode(ctab.id, 'live');
await until(() => editorPool.get(ctab.id)?.view);
await sleep(1500);
const cview = editorPool.get(ctab.id).view;
cview.dispatch({ selection: { anchor: cview.state.doc.length } });
await sleep(800);
const lines = [...cview.contentDOM.querySelectorAll('.cm-line')];
const outside = lines.find((l) => l.textContent.includes('OUTSIDE'));
const inside = [...cview.contentDOM.querySelectorAll('*')].find((el) => el.childElementCount === 0 && el.textContent.includes('INSIDE'));
log(`callout live inside-boxed=${Boolean(inside?.closest('[class*="le-callout"]'))} outside-boxed=${Boolean(outside?.closest('[class*="le-callout"]') || outside?.className.includes('le-callout'))} outside-line=${Boolean(outside)}`);
await window.__clewSmokeShot('reading-callout');
