// What "Deleted notes…" (vault-trash.js) says — pure, so tests read it under
// Node without the sheet's DOM.

/** The last part of a vault path. */
const baseName = (rel) => rel.slice(rel.lastIndexOf('/') + 1);

/**
 * What a row says (pure, for tests): the item's name, where it was, when it
 * went.
 * @param {{ path: string, deleted: number, folder?: boolean }} entry
 * @param {(ms: number) => string} when - a date in words
 */
export function entryText(entry, when) {
	const slash = entry.path.lastIndexOf('/');
	const where = slash < 0 ? 'in the vault’s top folder' : `in ${entry.path.slice(0, slash)}`;
	return {
		name: baseName(entry.path),
		detail: `${entry.folder ? 'Folder, ' : ''}${where} · deleted ${when(entry.deleted)}`,
	};
}

/** What a restore says (pure): where it went, and why when renamed. */
export function restoredText(entry, rel) {
	if (rel === entry.path) return `Restored “${baseName(rel)}”.`;
	return `Restored as “${baseName(rel)}”: “${baseName(entry.path)}” is taken.`;
}

// ---- "Deleted before this update" (EarlierTrash.swift) ----------------------

/** The folder a candidate place puts an item in, in words: its folder, and
 *  the vault's name when it is another vault. */
export function placeWords(c) {
	const slash = c.path.lastIndexOf('/');
	const folder = slash < 0 ? 'the top folder' : c.path.slice(0, slash);
	return c.here ? folder : `${folder} of “${c.vault}”`;
}

/**
 * What an earlier item's row says (pure): its name, when it went, and what
 * its history found — before anything moves. One LIKELY match says
 * "likely" plainly (Clew-boss), so the top folder may be chosen instead.
 * @param {{ name: string, folder?: boolean, deleted: number,
 *   candidates?: { vault: string, path: string, strength: 'exact'|'likely', here?: boolean }[] }} item
 * @param {(ms: number) => string} when
 */
export function earlierText(item, when) {
	const cs = item.candidates ?? [];
	let found;
	if (!cs.length) found = 'No history found: it goes to this vault’s top folder.';
	else if (cs.length > 1) found = `Its history matches ${cs.length} places: choose one.`;
	else {
		const where = `${cs[0].path}${cs[0].here ? '' : ` in “${cs[0].vault}”`}`;
		found = cs[0].strength === 'exact'
			? `Matched by its history: ${where}.`
			: `Likely from ${where}: its history is similar, not the same.`;
	}
	return { name: item.name, detail: `${item.folder ? 'Folder, ' : ''}deleted ${when(item.deleted)}`, found };
}

/** An earlier item's Restore buttons, [{ label, choice }] (choice null: this
 *  vault's top folder). One exact match: Restore. Otherwise each place, and
 *  the top folder. */
export function earlierChoices(item) {
	const cs = item.candidates ?? [];
	if (cs.length === 1 && cs[0].strength === 'exact') return [{ label: 'Restore', choice: 0 }];
	return [...cs.map((c, i) => ({ label: `Restore to ${placeWords(c)}`, choice: i })), { label: 'Restore to This Vault’s Top Folder', choice: null }];
}

/** What an earlier restore says: where it went, and its name when that changed. */
export function restoredEarlierText(item, answer) {
	const slash = answer.rel.lastIndexOf('/');
	const folder = slash < 0 ? 'the top folder' : answer.rel.slice(0, slash);
	const where = answer.here ? folder : `${folder} of “${answer.vault}”`;
	const name = baseName(answer.rel);
	return `Restored “${item.name}” to ${where}${name !== item.name ? `, as “${name}”` : ''}.`;
}

// ---- Replace's "Replaced PDFs" (ReplacedPDFs.swift) ---------------------------

/** A path's folder in words, inside the chosen folder. */
const folderOf = (rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : 'the folder’s top');

/** A group's heading: this vault's folder by its path, a picked one by name. */
export function replacedGroupTitle({ folder, name }) {
	if (typeof folder === 'string') return folder ? `Replaced PDFs in ${folder}` : 'Replaced PDFs at the vault’s top';
	return `Replaced PDFs in “${name}”`;
}

/** A replaced PDF's row: its name, where it goes back to, when it was replaced. */
export function replacedText(entry, when) {
	return {
		name: baseName(entry.file),
		detail: entry.record
			? `back to ${folderOf(entry.from)} · replaced ${when(entry.replaced)}`
			: `no record: back to ${folderOf(entry.from)}`,
	};
}

/** What a restore of one says: where it went, and its name when that was taken. */
export function restoredReplacedText(entry, to) {
	const wanted = baseName(entry.from);
	const got = baseName(to);
	return `Restored “${baseName(entry.file)}” to ${folderOf(to)}${got !== wanted ? `, as “${got}”: “${wanted}” is there` : ''}.`;
}
