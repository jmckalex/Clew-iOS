// "Deleted notes…" — the vault's own trash on the iPad (the owner's answer of
// 2026-12-01: "iPad trash folder"; D1 hidden .trash, D2 never emptied by
// itself). Where the vault has no system Trash ("On My iPad"), Delete moves a
// note or folder into <vault>/.trash (VaultTrash.swift); the Files app shows
// no dot folder, so this sheet is how it comes back: each deletion, newest
// first, with Restore (back where it was, or numbered beside it when that
// name is taken) and Delete Now; Empty Trash at the foot. The two that delete
// for good ask first, in the sheet itself.
//
// Ways in: the file explorer's menu on its empty space (a build patch,
// scripts/build.js#explorerTrashPatch) and the palette's "Deleted notes…".
import { registerCommand } from '../../vendor/clew/renderer/commands/registry.js';
import { sheet, button } from './vault-switcher.js';

const shim = () => window.__clewShim;

import { entryText, restoredText } from './vault-trash-text.js';

const dateInWords = (ms) => {
	try {
		return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
	} catch {
		return new Date(ms).toISOString();
	}
};

let open = null;

/** The sheet; resolves once it is drawn (for the smoke scenario). */
export async function openDeletedNotes() {
	if (open) return open;
	const api = shim()?.vaultTrash;
	if (!api) return null;
	const { box, close } = sheet({ label: 'Deleted notes', onClose: () => { open = null; } });
	open = box;
	box.classList.add('ios-trash');
	const head = document.createElement('div');
	head.className = 'ios-sheet-head';
	const title = document.createElement('span');
	title.className = 'ios-sheet-title';
	title.textContent = 'Deleted Notes';
	head.append(title, button('Done', 'ios-sheet-done', close));
	const about = document.createElement('p');
	about.className = 'ios-trash-about';
	about.textContent = 'Notes and folders deleted in this vault, kept until you delete them for good. '
		+ 'In a vault in iCloud Drive, they are in the Files app’s Recently Deleted instead.';
	const list = document.createElement('div');
	list.className = 'ios-trash-list';
	const foot = document.createElement('div');
	foot.className = 'ios-trash-foot';
	const status = document.createElement('p');
	status.className = 'ios-vault-status';
	status.setAttribute('aria-live', 'polite');
	box.append(head, about, list, foot, status);

	let busy = false;
	const run = async (fn) => {
		if (busy) return;
		busy = true;
		box.classList.add('is-busy');
		try {
			status.textContent = (await fn()) ?? '';
		} catch (err) {
			status.textContent = String(err?.message ?? err).replace(/^Error:\s*/, '');
		} finally {
			busy = false;
			box.classList.remove('is-busy');
		}
		await render();
	};
	/** A question in place of `row`'s buttons: Cancel, or the red one. */
	const ask = (holder, question, label, act) => {
		const strip = document.createElement('div');
		strip.className = 'ios-trash-ask';
		const q = document.createElement('span');
		q.textContent = question;
		const was = [...holder.childNodes];
		strip.append(q,
			button('Cancel', 'ios-vault-button', () => { holder.replaceChildren(...was); }),
			button(label, 'ios-vault-button is-destructive is-confirm', () => run(act)));
		holder.replaceChildren(strip);
		strip.querySelector('.is-confirm').focus({ preventScroll: true });
	};

	const render = async () => {
		let entries = [];
		try {
			entries = await api.list();
		} catch (err) {
			status.textContent = String(err?.message ?? err).replace(/^Error:\s*/, '');
		}
		list.replaceChildren();
		foot.replaceChildren();
		if (!entries.length) {
			const none = document.createElement('p');
			none.className = 'ios-trash-none';
			none.textContent = 'Nothing deleted in this vault.';
			list.append(none);
			return;
		}
		for (const entry of entries) {
			const { name, detail } = entryText(entry, dateInWords);
			const row = document.createElement('div');
			row.className = 'ios-trash-row';
			row.dataset.id = entry.id;
			const text = document.createElement('div');
			text.className = 'ios-trash-text';
			const n = document.createElement('span');
			n.className = 'ios-vault-name';
			n.textContent = name;
			const d = document.createElement('span');
			d.className = 'ios-vault-where';
			d.textContent = detail;
			text.append(n, d);
			const actions = document.createElement('div');
			actions.className = 'ios-trash-actions';
			actions.append(
				button('Restore', 'ios-vault-button is-restore', () => run(async () => restoredText(entry, (await api.restore(entry.id)).rel))),
				button('Delete Now', 'ios-vault-button is-destructive is-purge', () => ask(actions, `Delete “${name}” for good?`, 'Delete',
					async () => { await api.purge(entry.id); return `“${name}” deleted for good.`; })),
			);
			row.append(text, actions);
			list.append(row);
		}
		const empty = button('Empty Trash', 'ios-vault-button is-destructive is-empty', () => ask(foot,
			`Delete ${entries.length === 1 ? 'this item' : `all ${entries.length} items`} for good? They can’t be restored.`, 'Empty Trash',
			async () => { const n = await api.empty(); return `${n} ${n === 1 ? 'item' : 'items'} deleted for good.`; }));
		foot.append(empty);
	};
	await render();
	return box;
}

registerCommand({ id: 'vault:deleted-notes', name: 'Deleted notes…', run: () => { openDeletedNotes(); } });
