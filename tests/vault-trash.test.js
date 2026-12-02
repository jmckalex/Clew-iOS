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
import { entryText, restoredText } from '../src/shim/vault-trash-text.js';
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

const explorer = fs.readFileSync(path.join(root, 'vendor', 'clew', 'renderer', 'components', 'panels', 'clew-file-explorer.js'), 'utf8');

test('the explorer\'s menu on its empty space gains "Deleted notes…", after Export — and nothing else changes', () => {
	const src = explorerTrashPatch(explorer);
	assert.match(src, /import \{ openDeletedNotes \} from ".*src\/shim\/vault-trash\.js";\n/);
	assert.match(src, /#rootMenu\(x, y\) \{[\s\S]*?\{ label: 'Export notes as PDF \(reading view\)…', click: \(\) => exportNotesAsPdf\(\) \},\n\t\t\t\{ separator: true \},\n\t\t\t\{ label: 'Deleted notes…', click: \(\) => openDeletedNotes\(\) \},\n\t\t\]\);/);
	const undone = src.replace(/import \{ openDeletedNotes \}[^\n]*\n/, '')
		.replace("\t\t\t{ separator: true },\n\t\t\t{ label: 'Deleted notes…', click: () => openDeletedNotes() },\n", '');
	assert.equal(undone, explorer);
});

// On the BUILT bundle (after build.js): the patch reaches the app (Clew-boss,
// 2026-12-02), the menu item calling the sheet's opener, which is the
// sheet's; and the palette's command.
test('the built app: the explorer\'s item opens the sheet, and the palette has it', () => {
	const bundle = fs.readFileSync(path.join(root, 'dist', 'webroot', 'bundle.js'), 'utf8');
	const name = /label:"Deleted notes(?:…|\\u2026)",click:\(\)=>([\w$]+)\(\)/.exec(bundle)?.[1];
	assert.ok(name, 'the explorer\'s menu item');
	assert.match(bundle, new RegExp(`async function ${name.replace(/\$/g, '\\$')}\\(\\)\\{[^]{0,400}?"ios-trash"`), 'calling the sheet\'s opener');
	assert.match(bundle, /id:"vault:deleted-notes",name:"Deleted notes(?:…|\\u2026)"/, 'the palette\'s command');
});
