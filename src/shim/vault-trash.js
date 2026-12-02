// "Deleted notes…" — the vault's own trash on the iPad (the owner's answer of
// 2026-12-01: "iPad trash folder"; D1 hidden .trash, D2 never emptied by
// itself). Where the vault has no system Trash ("On My iPad"), Delete moves a
// note or folder into <vault>/.trash (VaultTrash.swift); the Files app shows
// no dot folder, so this sheet is how it comes back: each deletion, newest
// first, with Restore (back where it was, or numbered beside it when that
// name is taken) and Delete Now; Empty Trash at the foot. The two that delete
// for good ask first, in the sheet itself.
//
// Below it, when there is any, "Deleted Before This Update": what Delete put
// in Clew's own Documents/.Trash before the vault's trash (EarlierTrash.swift),
// each with what the notes' history says of where it was — said before
// anything moves; one exact match restores there, anything less offers its
// places and this vault's top folder (the owner's "Recover via history").
//
// And "Replaced PDFs": what Replace in "Export notes as PDF" put aside in a
// local folder (ReplacedPDFs.swift, rule (A)) — every such folder in this
// vault, and another folder through the picker (nothing is written outside
// the folder picked) — each PDF back where it came from.
//
// Ways in: the file explorer's menu on its empty space (a build patch,
// scripts/build.js#explorerTrashPatch), "Restore PDFs…" on a "Replaced PDFs"
// folder's, and the palette's "Deleted notes…".
import { registerCommand } from '../../vendor/clew/renderer/commands/registry.js';
import { sheet, button } from './vault-switcher.js';
import { entryText, restoredText, earlierText, earlierChoices, restoredEarlierText, replacedGroupTitle, replacedText, restoredReplacedText } from './vault-trash-text.js';

const shim = () => window.__clewShim;

const dateInWords = (ms) => {
	try {
		return new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
	} catch {
		return new Date(ms).toISOString();
	}
};

let open = null;

/** The sheet; resolves once it is drawn (for the smoke scenario). */
export async function openDeletedNotes({ replaced: focus = null } = {}) {
	if (open) return open;
	const api = shim()?.vaultTrash;
	if (!api) return null;
	// Folders picked for their Replaced PDFs: held until the sheet closes.
	const picked = [];
	const { box, close } = sheet({ label: 'Deleted notes', onClose: () => {
		open = null;
		for (const p of picked) api.replaced?.release(p.id).catch(() => {});
	} });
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
	const earlierBox = document.createElement('div');
	earlierBox.className = 'ios-trash-earlier';
	const replacedBox = document.createElement('div');
	replacedBox.className = 'ios-trash-replaced';
	box.append(head, about, list, foot, earlierBox, replacedBox, status);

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

	/** One row: its name, its words, its buttons. */
	const row = (id, name, lines, buttons) => {
		const r = document.createElement('div');
		r.className = 'ios-trash-row';
		r.dataset.id = id;
		const text = document.createElement('div');
		text.className = 'ios-trash-text';
		const n = document.createElement('span');
		n.className = 'ios-vault-name';
		n.textContent = name;
		text.append(n);
		for (const [cls, words] of lines) {
			const d = document.createElement('span');
			d.className = cls;
			d.textContent = words;
			text.append(d);
		}
		const actions = document.createElement('div');
		actions.className = 'ios-trash-actions';
		actions.append(...buttons(actions));
		r.append(text, actions);
		return r;
	};
	const heading = (words) => {
		const h = document.createElement('div');
		h.className = 'ios-vault-section ios-trash-section';
		h.textContent = words;
		return h;
	};

	let render = async () => {
		const failed = (err) => { status.textContent = String(err?.message ?? err).replace(/^Error:\s*/, ''); return []; };
		const entries = await api.list().catch(failed);
		const earlier = (await api.earlier?.list().catch(failed)) ?? [];
		list.replaceChildren();
		foot.replaceChildren();
		if (!entries.length) {
			const none = document.createElement('p');
			none.className = 'ios-trash-none';
			none.textContent = 'Nothing deleted in this vault.';
			list.append(none);
		}
		for (const entry of entries) {
			const { name, detail } = entryText(entry, dateInWords);
			list.append(row(entry.id, name, [['ios-vault-where', detail]], (actions) => [
				button('Restore', 'ios-vault-button is-restore', () => run(async () => restoredText(entry, (await api.restore(entry.id)).rel))),
				button('Delete Now', 'ios-vault-button is-destructive is-purge', () => ask(actions, `Delete “${name}” for good?`, 'Delete',
					async () => { await api.purge(entry.id); return `“${name}” deleted for good.`; })),
			]));
		}
		if (entries.length) {
			foot.append(button('Empty Trash', 'ios-vault-button is-destructive is-empty', () => ask(foot,
				`Delete ${entries.length === 1 ? 'this item' : `all ${entries.length} items`} for good? They can’t be restored.`, 'Empty Trash',
				async () => { const n = await api.empty(); return `${n} ${n === 1 ? 'item' : 'items'} deleted for good.`; })));
		}
		// What Clew's own trash holds from before this update.
		earlierBox.replaceChildren();
		if (!earlier.length) return;
		const about = document.createElement('p');
		about.className = 'ios-trash-about';
		about.textContent = 'Before this version, Delete left notes in a hidden trash that iPadOS keeps for Clew, without their folders. '
			+ 'Where each came from is read from the notes’ history.';
		earlierBox.append(heading('Deleted Before This Update'), about);
		for (const item of earlier) {
			const { name, detail, found } = earlierText(item, dateInWords);
			earlierBox.append(row(item.id, name, [['ios-vault-where', detail], ['ios-trash-found', found]], (actions) => [
				...earlierChoices(item).map(({ label, choice }) => button(label, 'ios-vault-button is-restore', () => run(async () =>
					restoredEarlierText(item, await api.earlier.restore(item.id, choice))))),
				button('Delete Now', 'ios-vault-button is-destructive is-purge', () => ask(actions, `Delete “${name}” for good?`, 'Delete',
					async () => { await api.earlier.purge(item.id); return `“${name}” deleted for good.`; })),
			]));
		}
		const earlierFoot = document.createElement('div');
		earlierFoot.className = 'ios-trash-foot';
		earlierFoot.append(button('Delete All', 'ios-vault-button is-destructive is-empty-earlier', () => ask(earlierFoot,
			`Delete ${earlier.length === 1 ? 'this item' : `all ${earlier.length} items`} deleted before this update, for good? They can’t be restored.`, 'Delete All',
			async () => { const n = await api.earlier.empty(); return `${n} ${n === 1 ? 'item' : 'items'} deleted for good.`; })));
		earlierBox.append(earlierFoot);
	};

	/** Replace's "Replaced PDFs": this vault's, then any picked. */
	const renderReplaced = async () => {
		replacedBox.replaceChildren();
		if (!api.replaced) return;
		const failed = (err) => { status.textContent = String(err?.message ?? err).replace(/^Error:\s*/, ''); return []; };
		const groups = [];
		for (const folder of api.replaced.folders()) groups.push({ where: { folder }, title: replacedGroupTitle({ folder }), entries: await api.replaced.list({ folder }).catch(failed) });
		for (const p of picked) groups.push({ where: { id: p.id }, title: replacedGroupTitle({ name: p.name }), entries: await api.replaced.list({ id: p.id }).catch(failed) });
		replacedBox.append(heading('Replaced PDFs'));
		for (const group of groups) {
			if (!group.entries.length) continue;
			const h = document.createElement('p');
			h.className = 'ios-trash-group';
			h.dataset.folder = group.where.folder ?? '';
			h.textContent = group.title;
			replacedBox.append(h);
			for (const entry of group.entries) {
				const { name, detail } = replacedText(entry, dateInWords);
				replacedBox.append(row(entry.file, name, [['ios-vault-where', detail]], () => [
					button('Restore', 'ios-vault-button is-restore', () => run(async () =>
						restoredReplacedText(entry, (await api.replaced.restore(group.where, entry.file)).to))),
				]));
			}
		}
		if (!groups.some((g) => g.entries.length)) {
			const none = document.createElement('p');
			none.className = 'ios-trash-none';
			none.textContent = 'No replaced PDFs in this vault.';
			replacedBox.append(none);
		}
		const another = document.createElement('div');
		another.className = 'ios-trash-foot';
		another.append(button('Replaced PDFs in Another Folder…', 'ios-vault-button is-pick-replaced', () => run(async () => {
			const p = await api.replaced.pick();
			if (!p?.id) return '';
			if (p.isReplacedFolder) {
				api.replaced.release(p.id).catch(() => {});
				return 'Choose the folder that holds “Replaced PDFs”, not “Replaced PDFs” itself: its PDFs go back to that folder.';
			}
			picked.push(p);
			return '';
		})));
		replacedBox.append(another);
	};
	const draw = render;
	render = async () => { await draw(); await renderReplaced(); };
	await render();
	if (focus !== null) replacedBox.querySelector(`.ios-trash-group[data-folder="${CSS.escape(focus.replace(/\/?Replaced PDFs$/, ''))}"]`)?.scrollIntoView({ block: 'start' });
	return box;
}

registerCommand({ id: 'vault:deleted-notes', name: 'Deleted notes…', run: () => { openDeletedNotes(); } });
