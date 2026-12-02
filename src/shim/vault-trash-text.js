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
