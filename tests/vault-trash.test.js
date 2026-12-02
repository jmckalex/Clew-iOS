// "Deleted notes…" (src/shim/vault-trash.js; the owner's answer "iPad trash
// folder", 2026-12-01): what a row and a restore say, that the build puts the
// way in on the file explorer's menu — on the patched source and in the
// built app — and nothing else. The trash's own rules are Swift's
// (ios/Tests/VaultTrash); the shim's half is tests/services.test.js; the
// sheet as drawn is the simulator's (tools/sim-trash-checks.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { entryText, restoredText, earlierText, earlierChoices, restoredEarlierText, placeWords, replacedGroupTitle, replacedText, restoredReplacedText } from '../src/shim/vault-trash-text.js';
import { explorerTrashPatch } from '../scripts/build.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const when = (ms) => `t${ms}`;

test('a row: the name, the folder it was in, when it went', () => {
	assert.deepEqual(entryText({ path: 'Essays/Week 1/Ann.md', deleted: 5 }, when), { name: 'Ann.md', detail: 'in Essays/Week 1 · deleted t5' });
	assert.deepEqual(entryText({ path: 'Ann.md', deleted: 5 }, when), { name: 'Ann.md', detail: 'in the vault’s top folder · deleted t5' });
	assert.deepEqual(entryText({ path: 'Essays', deleted: 5, folder: true }, when), { name: 'Essays', detail: 'Folder, in the vault’s top folder · deleted t5' });
});

test('a restore says where it went, and why when the name was taken', () => {
	assert.equal(restoredText({ path: 'Essays/Ann.md' }, 'Essays/Ann.md'), 'Restored “Ann.md”.');
	assert.equal(restoredText({ path: 'Essays/Ann.md' }, 'Essays/Ann 2.md'), 'Restored as “Ann 2.md”: “Ann.md” is taken.');
});

// "Deleted Before This Update" (EarlierTrash.swift): what a row says before
// anything moves, and its buttons — one exact match restores there; one
// likely match says "likely" plainly and offers the top folder too
// (Clew-boss); a tie offers each place; none, the top folder.
const exact = { vault: 'Vault A', path: 'Essays/Ann.md', strength: 'exact', here: true };
const likely = { vault: 'Vault A', path: 'Notes/Bob.md', strength: 'likely', here: true };
const elsewhere = { vault: 'Vault B', path: 'Eve.md', strength: 'exact', here: false };

test('an earlier item says what its history found, before anything moves', () => {
	const t = (candidates, folder = false) => earlierText({ name: 'Ann.md', folder, deleted: 5, candidates }, when);
	assert.deepEqual(t([exact]), { name: 'Ann.md', detail: 'deleted t5', found: 'Matched by its history: Essays/Ann.md.' });
	assert.equal(t([likely]).found, 'Likely from Notes/Bob.md: its history is similar, not the same.');
	assert.equal(t([elsewhere]).found, 'Matched by its history: Eve.md in “Vault B”.');
	assert.equal(t([exact, likely]).found, 'Its history matches 2 places: choose one.');
	assert.equal(t([]).found, 'No history found: it goes to this vault’s top folder.');
	assert.equal(t([], true).detail, 'Folder, deleted t5');
});

test('its buttons: one exact, Restore; likely, the place and the top folder; a tie, each; none, the top folder', () => {
	const b = (candidates) => earlierChoices({ name: 'x', candidates });
	assert.deepEqual(b([exact]), [{ label: 'Restore', choice: 0 }]);
	assert.deepEqual(b([likely]), [{ label: 'Restore to Notes', choice: 0 }, { label: 'Restore to This Vault’s Top Folder', choice: null }]);
	assert.deepEqual(b([exact, { ...exact, path: 'Y/Ann.md' }]).map((c) => c.label), ['Restore to Essays', 'Restore to Y', 'Restore to This Vault’s Top Folder']);
	assert.deepEqual(b([]), [{ label: 'Restore to This Vault’s Top Folder', choice: null }]);
	assert.equal(placeWords(elsewhere), 'the top folder of “Vault B”');
});

test('an earlier restore says where it went, and the name when it changed', () => {
	assert.equal(restoredEarlierText({ name: 'Ann.md' }, { rel: 'Essays/Ann.md', here: true }), 'Restored “Ann.md” to Essays.');
	assert.equal(restoredEarlierText({ name: 'Eve.md' }, { rel: 'Eve.md', here: false, vault: 'Vault B' }), 'Restored “Eve.md” to the top folder of “Vault B”.');
	assert.equal(restoredEarlierText({ name: 'Gus 2.md' }, { rel: 'Other/Gus.md', here: true }), 'Restored “Gus 2.md” to Other, as “Gus.md”.');
	assert.equal(restoredEarlierText({ name: 'Cat.md' }, { rel: 'Cat 2.md', here: true }), 'Restored “Cat.md” to the top folder, as “Cat 2.md”.');
});

const explorer = fs.readFileSync(path.join(root, 'vendor', 'clew', 'renderer', 'components', 'panels', 'clew-file-explorer.js'), 'utf8');

test('the explorer\'s menus: "Deleted notes…" on its empty space, after Export; "Restore PDFs…" on a "Replaced PDFs" folder — and nothing else changes', () => {
	const src = explorerTrashPatch(explorer);
	assert.match(src, /import \{ openDeletedNotes \} from ".*src\/shim\/vault-trash\.js";\n/);
	assert.match(src, /#rootMenu\(x, y\) \{[\s\S]*?\{ label: 'Export notes as PDF \(reading view\)…', click: \(\) => exportNotesAsPdf\(\) \},\n\t\t\t\{ separator: true \},\n\t\t\t\{ label: 'Deleted notes…', click: \(\) => openDeletedNotes\(\) \},\n\t\t\]\);/);
	const restore = "\t\t\tif (entry.path.split('/').pop() === 'Replaced PDFs') items.push({ label: 'Restore PDFs…', click: () => openDeletedNotes({ replaced: entry.path }) }, { separator: true });\n";
	assert.ok(src.includes("exportNotesAsPdf({ folder: entry.path }) },\n\t\t\t\t{ separator: true },\n\t\t\t);\n" + restore), 'in a folder\'s menu, after its Export');
	const undone = src.replace(/import \{ openDeletedNotes \}[^\n]*\n/, '')
		.replace("\t\t\t{ separator: true },\n\t\t\t{ label: 'Deleted notes…', click: () => openDeletedNotes() },\n", '')
		.replace(restore, '');
	assert.equal(undone, explorer);
});

// "Replaced PDFs" (ReplacedPDFs.swift): what a row and a restore say.
test('a replaced PDF\'s row and restore: where it goes back, when it went; numbered when its name is there', () => {
	assert.equal(replacedGroupTitle({ folder: 'Marking/PDFs' }), 'Replaced PDFs in Marking/PDFs');
	assert.equal(replacedGroupTitle({ folder: '' }), 'Replaced PDFs at the vault’s top');
	assert.equal(replacedGroupTitle({ name: 'Marked essays' }), 'Replaced PDFs in “Marked essays”');
	assert.deepEqual(replacedText({ file: 'Week 1/Ann 2.pdf', from: 'Week 1/Ann.pdf', replaced: 5, record: true }, when), { name: 'Ann 2.pdf', detail: 'back to Week 1 · replaced t5' });
	assert.deepEqual(replacedText({ file: 'Stray.pdf', from: 'Stray.pdf', record: false }, when), { name: 'Stray.pdf', detail: 'no record: back to the folder’s top' });
	assert.equal(restoredReplacedText({ file: 'Week 1/Ann 2.pdf', from: 'Week 1/Ann.pdf' }, 'Week 1/Ann.pdf'), 'Restored “Ann 2.pdf” to Week 1.');
	assert.equal(restoredReplacedText({ file: 'Ann.pdf', from: 'Ann.pdf' }, 'Ann 2.pdf'), 'Restored “Ann.pdf” to the folder’s top, as “Ann 2.pdf”: “Ann.pdf” is there.');
});

// On the BUILT bundle (after build.js): the patches reach the app (Clew-boss,
// 2026-12-02), each menu item calling the sheet's opener, which is the
// sheet's; and the palette's command.
test('the built app: the explorer\'s items open the sheet, and the palette has it', () => {
	const bundle = fs.readFileSync(path.join(root, 'dist', 'webroot', 'bundle.js'), 'utf8');
	const name = /label:"Deleted notes(?:…|\\u2026)",click:\(\)=>([\w$]+)\(\)/.exec(bundle)?.[1];
	assert.ok(name, 'the explorer\'s menu item');
	const esc = name.replace(/\$/g, '\\$');
	assert.match(bundle, new RegExp(`async function ${esc}\\([^)]*\\)\\{[^]{0,600}?"ios-trash"`), 'calling the sheet\'s opener');
	assert.match(bundle, new RegExp(`label:"Restore PDFs(?:…|\\\\u2026)",click:\\(\\)=>${esc}\\(\\{replaced:`), 'a Replaced PDFs folder\'s item, the same opener');
	assert.match(bundle, /id:"vault:deleted-notes",name:"Deleted notes(?:…|\\u2026)"/, 'the palette\'s command');
});
