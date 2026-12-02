// "Export notes as PDF (reading view)" on the iPad (src/shim/export-notes.js,
// Clew-app 393d482): the iPad's driver around upstream's print-batch.js,
// against a fake bridge. What native does with each call — the picker, the
// folder writer that never changes a file there, the printer — is
// NotesExportFolder's Swift tests and the simulator's
// (tools/sim-export-notes-checks.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNotesExport, existingQuestion, replacedWhere } from '../src/shim/export-notes.js';
import { ARM_SCRIPT, READY_PROBE, lightThemeScript } from '../src/shim/print-pdf.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const deferred = () => {
	let resolve;
	const promise = new Promise((r) => { resolve = r; });
	return { promise, resolve };
};

/** A fake bridge: a folder with `files` in it, answers by method. */
function harness({ folder = { id: 'f1', name: 'Marked', inVault: null }, files = [], answer = 'keep', fail = [], onPrint = null, paragraphs, printed: reply = () => ({ bytes: 100 }) } = {}) {
	const calls = [];
	const events = [];
	const resolved = [];
	const into = [];
	const bridgeCall = async (method, params = {}) => {
		calls.push([method, params]);
		switch (method) {
			case 'exportFolderPick': return folder;
			case 'exportFolderList': return { files: files.filter((f) => params.dirs.includes(f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '')) };
			case 'exportFolderAsk': return { answer };
			case 'exportPrintToFolder':
				await onPrint?.(params);
				if (fail.includes(params.name)) throw new Error(`could not print ${params.name}`);
				return reply(params);
			case 'exportFolderRelease': return null;
			case 'exportFolderReveal': return { opened: true };
			default: throw new Error(`unexpected ${method}`);
		}
	};
	const vaults = { sessionId: 'sABC', resolve: (rel) => { if (rel.startsWith('../')) throw new Error('Path escapes vault'); resolved.push(rel); return `/vault/${rel}`; } };
	const exporter = createNotesExport({
		vaults, bridgeCall,
		send: (channel, payload) => events.push([channel, payload]),
		paperSize: () => 'Letter',
		...(paragraphs ? { paragraphs: () => paragraphs } : {}),
		intoVault: async (rels) => { into.push(rels); },
	});
	const printed = () => calls.filter(([m]) => m === 'exportPrintToFolder').map(([, p]) => p.name);
	return { exporter, calls, events, resolved, printed, into: () => into };
}

test('the question about PDFs already there: export.js#askExisting\'s words and buttons, Replace said for where the old ones go (rule (A))', () => {
	const one = existingQuestion('Marked', ['Ann.pdf']);
	assert.equal(one.title, '"Ann.pdf" already exists in "Marked".');
	assert.equal(one.message, '• Ann.pdf\n\nReplace moves the old one into “Replaced PDFs” in this folder, where Deleted notes… can put it back. Keep Both numbers the new one.');
	assert.deepEqual(one.buttons, [{ id: 'replace', label: 'Replace' }, { id: 'keep', label: 'Keep Both' }, { id: 'cancel', label: 'Cancel', cancel: true }], 'the Mac\'s three, in its order');
	const many = existingQuestion('Marked', ['a.pdf', 'b.pdf', 'c.pdf', 'd.pdf', 'e.pdf', 'f.pdf', 'g.pdf', 'h.pdf'], { iCloud: true });
	assert.equal(many.title, '8 of these PDFs already exist in "Marked".');
	assert.equal(many.message, '• a.pdf\n• b.pdf\n• c.pdf\n• d.pdf\n• e.pdf\n• f.pdf\n• and 2 more\n\nReplace moves the old ones to the Trash. Keep Both numbers the new ones.', 'an iCloud folder: the Mac\'s words');
	assert.equal(replacedWhere(new Set(['folder'])), '“Replaced PDFs” in this folder');
	assert.equal(replacedWhere(new Set(['trash'])), 'the Trash');
	assert.equal(replacedWhere(new Set(['trash', 'folder'])), 'the Trash, or “Replaced PDFs” in this folder');
});

test('a batch: the notes only (no drawing, no other file, no repeat), each the vault\'s own, a PDF each by the reading-view printer, progress as the Mac sends it', async () => {
	const h = harness();
	const result = await h.exporter.print({ paths: ['Essays/Ann.md', 'Essays/Bob.jmd', 'Essays/Ann.md', 'Essays/Sketch.excalidraw.md', 'Essays/essay.pdf', 'Essays/Week 2/Cy.md'] });
	assert.deepEqual(h.resolved, ['Essays/Ann.md', 'Essays/Bob.jmd', 'Essays/Week 2/Cy.md']);
	assert.deepEqual(h.calls[0], ['exportFolderPick', { start: 'Essays' }], 'the picker opens on the notes\' common folder');
	assert.deepEqual(h.calls[1], ['exportFolderList', { id: 'f1', dirs: ['', 'Week 2'] }], 'asked what is in the folders it writes into');
	assert.deepEqual(h.printed(), ['Ann.pdf', 'Bob.pdf', 'Week 2/Cy.pdf'], 'named from the common folder, subfolders kept');
	const first = h.calls.find(([m]) => m === 'exportPrintToFolder')[1];
	assert.deepEqual(first, {
		id: 'f1', name: 'Ann.pdf', replace: false, url: 'clew-preview://vault/sABC/Essays/Ann.md.html', paperSize: 'letter',
		arm: ARM_SCRIPT, probe: READY_PROBE, lightTheme: lightThemeScript('spaced'),
	}, 'the single note\'s printer and its scripts, the paper size the setting\'s');
	assert.equal(h.calls.find(([, p]) => p.name === 'Week 2/Cy.pdf')[1].url, 'clew-preview://vault/sABC/Essays/Week%202/Cy.md.html');
	assert.deepEqual(h.events, [
		['clew:ev-export-notes-progress', { done: 0, total: 3, path: 'Essays/Ann.md' }],
		['clew:ev-export-notes-progress', { done: 1, total: 3, path: 'Essays/Bob.jmd' }],
		['clew:ev-export-notes-progress', { done: 2, total: 3, path: 'Essays/Week 2/Cy.md' }],
		['clew:ev-export-notes-progress', { done: 3, total: 3, path: null }],
	]);
	assert.deepEqual(result, { outDir: 'Marked', written: ['Ann.pdf', 'Bob.pdf', 'Week 2/Cy.pdf'], failed: [], stopped: [], replaced: 0 });
	assert.deepEqual(h.calls.at(-1), ['exportFolderRelease', { id: 'f1' }], 'the folder let go at the end');
	assert.deepEqual(h.into(), [], 'not in the vault: nothing to show');
});

test('nothing to export, a note outside the vault, the picker cancelled', async () => {
	let h = harness();
	await assert.rejects(h.exporter.print({ paths: ['a.pdf', 'x.excalidraw.md'] }), /no notes to export/);
	await assert.rejects(h.exporter.print({}), /no notes to export/);
	assert.deepEqual(h.calls, [], 'no picker');
	await assert.rejects(h.exporter.print({ paths: ['../out.md'] }), /escapes/);
	assert.deepEqual(h.calls, [], 'refused before the picker');
	h = harness({ folder: null });
	assert.deepEqual(await h.exporter.print({ paths: ['a.md'] }), { canceled: true }, 'the sheet goes back to its list');
	assert.deepEqual(h.calls.map(([m]) => m), ['exportFolderPick'], 'nothing printed, nothing to let go');
});

test('PDFs already there: asked once; Cancel goes back to the list and prints nothing; Keep Both numbers past every name taken, case aside', async () => {
	let h = harness({ files: ['ann.PDF', 'Week 2/Cy.pdf', 'Notes.txt'], answer: 'cancel' });
	assert.deepEqual(await h.exporter.print({ paths: ['Ann.md', 'Bob.md', 'Week 2/Cy.md'] }), { canceled: true });
	const ask = h.calls.find(([m]) => m === 'exportFolderAsk');
	assert.equal(ask[1].title, '2 of these PDFs already exist in "Marked".');
	assert.match(ask[1].message, /^• Ann\.pdf\n• Week 2\/Cy\.pdf\n\n/);
	assert.deepEqual(h.printed(), [], 'nothing printed');
	assert.deepEqual(h.calls.at(-1), ['exportFolderRelease', { id: 'f1' }]);

	h = harness({ files: ['Ann.pdf', 'ann 2.pdf', 'Week 2/Cy.pdf'], answer: 'keep' });
	const kept = await h.exporter.print({ paths: ['Ann.md', 'Bob.md', 'Week 2/Cy.md'] });
	assert.deepEqual(h.printed(), ['Ann 3.pdf', 'Bob.pdf', 'Week 2/Cy 2.pdf'], 'numbered past "ann 2.pdf" too');
	assert.deepEqual(kept.written, ['Ann 3.pdf', 'Bob.pdf', 'Week 2/Cy 2.pdf']);
	assert.equal(kept.replaced, 0, 'nothing replaced, ever');
	assert.equal(h.calls.filter(([m]) => m === 'exportFolderAsk').length, 1, 'asked once for all');

	h = harness({ files: ['Other.pdf'] });
	await h.exporter.print({ paths: ['Ann.md'] });
	assert.equal(h.calls.filter(([m]) => m === 'exportFolderAsk').length, 0, 'no clash, no question');
});

test('Replace (rule (A)): every print asked to replace, the count and where they went said; a local folder\'s asides into the explorer too; a record not written said; a failed print replaces nothing', async () => {
	// A local folder in the vault: the old PDFs into "Replaced PDFs".
	const aside = (p) => ['Ann.pdf', 'Week 2/Cy.pdf'].includes(p.name) ? { bytes: 1, replaced: 'folder', aside: `Replaced PDFs/${p.name}`, recordFailed: p.name === 'Week 2/Cy.pdf' } : { bytes: 1 };
	let h = harness({ folder: { id: 'f5', name: 'PDFs', inVault: 'PDFs', iCloud: false }, files: ['Ann.pdf', 'Week 2/Cy.pdf'], answer: 'replace', printed: aside, fail: ['Bob.pdf'] });
	const r = await h.exporter.print({ paths: ['Ann.md', 'Bob.md', 'Week 2/Cy.md'] });
	assert.deepEqual(h.calls.filter(([m]) => m === 'exportPrintToFolder').map(([, p]) => [p.name, p.replace]), [['Ann.pdf', true], ['Bob.pdf', true], ['Week 2/Cy.pdf', true]], 'the names as planned, each asked to replace');
	assert.match(h.calls.find(([m]) => m === 'exportFolderAsk')[1].message, /into “Replaced PDFs” in this folder/, 'asked in a local folder\'s words');
	assert.deepEqual({ replaced: r.replaced, replacedTo: r.replacedTo, recordFailed: r.recordFailed, written: r.written }, {
		replaced: 2, replacedTo: '“Replaced PDFs” in this folder', recordFailed: true, written: ['Ann.pdf', 'Week 2/Cy.pdf'],
	});
	assert.deepEqual(h.into(), [['PDFs/Ann.pdf', 'PDFs/Week 2/Cy.pdf', 'PDFs/Replaced PDFs/Ann.pdf', 'PDFs/Replaced PDFs/Week 2/Cy.pdf']], 'the new PDFs and the old ones aside, in the explorer');
	// An iCloud folder: the Trash; nothing aside to show.
	h = harness({ folder: { id: 'f6', name: 'PDFs', inVault: null, iCloud: true }, files: ['Ann.pdf'], answer: 'replace', printed: () => ({ bytes: 1, replaced: 'trash' }) });
	const t = await h.exporter.print({ paths: ['Ann.md'] });
	assert.match(h.calls.find(([m]) => m === 'exportFolderAsk')[1].message, /to the Trash\./);
	assert.deepEqual({ replaced: t.replaced, replacedTo: t.replacedTo, recordFailed: t.recordFailed }, { replaced: 1, replacedTo: 'the Trash', recordFailed: undefined });
	// Keep Both: nothing replaced, nothing asked to.
	h = harness({ files: ['Ann.pdf'], answer: 'keep' });
	const k = await h.exporter.print({ paths: ['Ann.md'] });
	assert.equal(k.replaced, 0);
	assert.equal(k.replacedTo, undefined);
	assert.equal(h.calls.find(([m]) => m === 'exportPrintToFolder')[1].replace, false);
});

test('a note that fails is said and passed over; Stop ends it after the note being printed; one batch at a time', async () => {
	let h = harness({ fail: ['Bob.pdf'] });
	const result = await h.exporter.print({ paths: ['Ann.md', 'Bob.md', 'Cy.md'] });
	assert.deepEqual(result.written, ['Ann.pdf', 'Cy.pdf']);
	assert.deepEqual(result.failed, [{ path: 'Bob.md', error: 'could not print Bob.pdf' }]);

	const gate = deferred();
	const started = deferred();
	h = harness({ onPrint: async (p) => { if (p.name === 'Bob.pdf') { started.resolve(); await gate.promise; } } });
	assert.equal(h.exporter.stop(), false, 'nothing running');
	const running = h.exporter.print({ paths: ['Ann.md', 'Bob.md', 'Cy.md', 'Dee.md'] });
	await started.promise;
	await assert.rejects(h.exporter.print({ paths: ['Ann.md'] }), /already running/);
	assert.equal(h.exporter.stop(), true);
	gate.resolve();
	const stopped = await running;
	assert.deepEqual(stopped.written, ['Ann.pdf', 'Bob.pdf'], 'the note being printed finishes');
	assert.deepEqual(stopped.stopped, ['Cy.md', 'Dee.md']);
	assert.deepEqual(h.calls.at(-1), ['exportFolderRelease', { id: 'f1' }]);
	assert.deepEqual((await h.exporter.print({ paths: ['Ann.md'] })).written, ['Ann.pdf'], 'and the next batch may start');
});

test('a folder inside the vault: the explorer is told of each PDF written, by its vault path, and the sheet names the folder by its path there; Show in Files', async () => {
	let h = harness({ folder: { id: 'f2', name: 'PDFs', inVault: 'Marking/PDFs' }, fail: ['Bob.pdf'] });
	assert.equal((await h.exporter.print({ paths: ['Marking/Ann.md', 'Marking/Bob.md', 'Marking/Week 2/Cy.md'] })).outDir, 'Marking/PDFs');
	assert.deepEqual(h.into(), [['Marking/PDFs/Ann.pdf', 'Marking/PDFs/Week 2/Cy.pdf']], 'the ones written, once');
	h = harness({ folder: { id: 'f3', name: 'My Vault', inVault: '' } });
	assert.equal((await h.exporter.print({ paths: ['Ann.md'] })).outDir, 'My Vault', 'the vault\'s own top: its name');
	assert.deepEqual(h.into(), [['Ann.pdf']]);
	h = harness({ folder: { id: 'f4', name: 'PDFs', inVault: 'PDFs' }, fail: ['Ann.pdf'] });
	await h.exporter.print({ paths: ['Ann.md'] });
	assert.deepEqual(h.into(), [], 'nothing written: nothing to show');
	assert.equal(await h.exporter.reveal(), true);
	assert.deepEqual(h.calls.at(-1), ['exportFolderReveal', {}]);
});

test('each PDF\'s paragraphs as reading view sets them (the setting readingParagraphs; main/print-pdf.js, Clew-app f474784)', async () => {
	let h = harness({ paragraphs: 'indented' });
	await h.exporter.print({ paths: ['Ann.md', 'Bob.md'] });
	const themes = h.calls.filter(([m]) => m === 'exportPrintToFolder').map(([, p]) => p.lightTheme);
	assert.deepEqual(themes, [lightThemeScript('indented'), lightThemeScript('indented')]);
	assert.match(themes[0], /type: 'theme', theme: 'light', paragraphs: 'indented'/);
	h = harness();
	await h.exporter.print({ paths: ['Ann.md'] });
	assert.match(h.calls.find(([m]) => m === 'exportPrintToFolder')[1].lightTheme, /paragraphs: 'spaced'/, 'spaced unless told');
	assert.equal(lightThemeScript('nonsense'), lightThemeScript('spaced'), 'anything but indented is spaced, as main/print-pdf.js reads it');
});

// The shared sheet's result line on the iPad (scripts/build.js
// #exportNotesReplacedPatch): where the replaced PDFs went, and a record not
// written; the patch is only that, and it reaches the built app.
test('the sheet says where replaced PDFs went (the Trash, or "Replaced PDFs"), and a record not written — the patch, and the built app', async () => {
	const { exportNotesReplacedPatch } = await import('../scripts/build.js');
	const vendor = fs.readFileSync(path.join(root, 'vendor', 'clew', 'renderer', 'export-notes.js'), 'utf8');
	const src = exportNotesReplacedPatch(vendor);
	assert.ok(src.includes("went to ${result.replacedTo ?? 'the Trash'}.`));\n\tif (result.recordFailed)"));
	const undone = src.replace("went to ${result.replacedTo ?? 'the Trash'}.`", 'went to the Trash.`')
		.replace("\tif (result.recordFailed) nodes.push(h('p', 'clew-sheet-explain', 'The note of where each came from could not be written; each goes back to its own place in the folder.'));\n", '');
	assert.equal(undone, vendor);
	const bundle = fs.readFileSync(path.join(root, 'dist', 'webroot', 'bundle.js'), 'utf8');
	assert.match(bundle, /of the same name went to \$\{[\w$]+\.replacedTo\?\?"the Trash"\}\./, 'in the built app');
	assert.ok(bundle.includes('The note of where each came from could not be written'), 'and the record line');
});
