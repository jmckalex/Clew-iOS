// "Export notes as PDF (reading view)" on the iPad (Clew-app 393d482): many
// notes, a PDF each, into one folder — the owner's ask of 2026-11-24, a
// folder of marked essays, each to go back to its writer.
//
// Upstream's sheet (vendor renderer/export-notes.js) runs as it is, and so
// do its plan and its loop (vendor main/print-batch.js: batchPdfNames,
// runPrintBatch). This is the iPad's twin of export.js#exportNotesPrint, the
// Mac's driver, around the iPad's own pieces (FSBridge.swift):
//   - the folder: the document picker, as the Mac's one-folder dialog
//     (Clew-boss: no design round); held security-scoped for the batch;
//   - what is there already: the names in the folders the batch writes into,
//     so a clash is asked about once, and Keep Both numbers past them;
//   - each PDF: the single note's reading-view printer (PrintPDF.swift, the
//     note's own clew-preview document, settled by upstream's probe), one
//     at a time, written into the folder by NotesExportFolder.swift, which
//     never changes a file already there;
//   - Show in Files: the Files app at the folder.
// Replace (the owner's answers of 2026-12-01/02, rule (A)): each old PDF
// goes aside only once its new one is made, as on the Mac — an iCloud
// folder's to the Trash, a local folder's into "Replaced PDFs" at the top of
// the chosen folder with a hidden record of where each came from
// (ReplacedPDFs.swift), restored from "Deleted notes…". Never deleted.
import { isPrintableNote, commonFolder, batchPdfNames, runPrintBatch } from '../../vendor/clew/main/print-batch.js';
import { CH } from '../../vendor/clew/shared/channels.js';
import { ARM_SCRIPT, READY_PROBE, lightThemeScript, PAPER_SIZES } from './print-pdf.js';

/**
 * The one question about PDFs already in the folder — export.js#askExisting's
 * words and buttons (Replace, Keep Both, Cancel), Replace said for where the
 * old ones go by rule (A): the Trash for an iCloud folder, "Replaced PDFs"
 * in it for a local one.
 * @param {string} folder - the folder's name, as Files shows it
 * @param {string[]} names - the batch's names already taken there
 * @param {{ iCloud?: boolean }} [where]
 */
export function existingQuestion(folder, names, { iCloud = false } = {}) {
	const one = names.length === 1;
	const shown = names.slice(0, 6).map((n) => `• ${n}`);
	if (names.length > shown.length) shown.push(`• and ${names.length - shown.length} more`);
	const old = one ? 'one' : 'ones';
	const replace = iCloud
		? `Replace moves the old ${old} to the Trash.`
		: `Replace moves the old ${old} into “Replaced PDFs” in this folder, where Deleted notes… can put ${one ? 'it' : 'them'} back.`;
	return {
		title: one ? `"${names[0]}" already exists in "${folder}".` : `${names.length} of these PDFs already exist in "${folder}".`,
		message: `${shown.join('\n')}\n\n${replace} Keep Both numbers the new ${old}.`,
		buttons: [{ id: 'replace', label: 'Replace' }, { id: 'keep', label: 'Keep Both' }, { id: 'cancel', label: 'Cancel', cancel: true }],
	};
}

/** Where a batch's replaced PDFs went, in the sheet's words. */
export function replacedWhere(kinds) {
	if (kinds.has('trash') && kinds.has('folder')) return 'the Trash, or “Replaced PDFs” in this folder';
	return kinds.has('folder') ? '“Replaced PDFs” in this folder' : 'the Trash';
}

/** The folder a batch name is written into ('' for the chosen folder itself). */
const dirOf = (name) => (name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '');

/**
 * @param {{ vaults: { resolve: (rel: string) => string, sessionId: string },
 *   bridgeCall: (method: string, params?: object) => Promise<any>,
 *   send: (channel: string, payload: object) => void,
 *   paperSize: () => string,
 *   paragraphs?: () => string,
 *   intoVault?: (rels: string[]) => Promise<void> }} deps
 *   `paragraphs` is the setting `readingParagraphs`: each PDF's paragraphs
 *   as reading view sets them (main/print-pdf.js, Clew-app f474784).
 *   `intoVault` hears the vault paths of the PDFs a batch wrote into the
 *   open vault, so the explorer shows them now (the Mac's refreshIfInside;
 *   the iPad's rescan diffs text files only).
 */
export function createNotesExport({ vaults, bridgeCall, send, paperSize, paragraphs = () => 'spaced', intoVault = async () => {} }) {
	let batch = null;

	/** EXPORT_NOTES_PRINT: export.js#exportNotesPrint's contract and answers. */
	async function print({ paths } = {}) {
		if (batch) throw new Error('an export of notes is already running in this window');
		const job = batch = { stop: false };
		let folder = null;
		try {
			const notes = [...new Set(Array.isArray(paths) ? paths : [])].filter(isPrintableNote);
			if (!notes.length) throw new Error('no notes to export');
			// Every one the vault's own (a restricted vault's realpath clamp).
			for (const rel of notes) vaults.resolve(rel);

			folder = await bridgeCall('exportFolderPick', { start: commonFolder(notes) });
			if (!folder?.id) return { canceled: true };

			let plan = batchPdfNames(notes);
			const listed = await bridgeCall('exportFolderList', { id: folder.id, dirs: [...new Set(plan.map((p) => dirOf(p.name)))] });
			// Case aside, as the Mac's disk and iCloud take names: a clash is
			// asked about, never written over.
			const there = new Set((listed?.files ?? []).map((f) => String(f).toLowerCase()));
			const taken = (name) => there.has(name.toLowerCase());
			const clash = plan.filter((p) => taken(p.name));
			let replace = false;
			if (clash.length) {
				const answer = (await bridgeCall('exportFolderAsk', existingQuestion(folder.name, clash.map((p) => p.name), { iCloud: folder.iCloud === true })))?.answer;
				if (answer !== 'replace' && answer !== 'keep') return { canceled: true };
				if (answer === 'keep') plan = batchPdfNames(notes, { taken });
				replace = answer === 'replace';
			}
			let replaced = 0;
			const kinds = new Set();
			const asides = [];
			let recordFailed = false;

			const paper = String(paperSize() ?? 'a4').toLowerCase();
			const lightTheme = lightThemeScript(paragraphs());
			const result = await runPrintBatch({
				plan,
				stopped: () => job.stop,
				progress: (p) => send(CH.EV_EXPORT_NOTES_PROGRESS, p),
				print: async (item) => {
					const encoded = item.path.split('/').map(encodeURIComponent).join('/');
					const done = await bridgeCall('exportPrintToFolder', {
						id: folder.id,
						name: item.name,
						replace,
						url: `clew-preview://vault/${encodeURIComponent(vaults.sessionId)}/${encoded}.html`,
						paperSize: PAPER_SIZES.includes(paper) ? paper : 'a4',
						arm: ARM_SCRIPT,
						probe: READY_PROBE,
						lightTheme,
					});
					if (done?.replaced) {
						replaced += 1;
						kinds.add(done.replaced);
						if (done.aside) asides.push(done.aside);
						if (done.recordFailed) recordFailed = true;
					}
				},
			});
			if (typeof folder.inVault === 'string' && (result.written.length || asides.length)) {
				const base = folder.inVault ? `${folder.inVault}/` : '';
				await intoVault([...result.written, ...asides].map((name) => base + name)).catch(() => {});
			}
			// What the sheet says it wrote to: the folder inside the vault by
			// its path there, any other by its name — never a device path.
			return {
				outDir: folder.inVault || folder.name, ...result, replaced,
				...(replaced ? { replacedTo: replacedWhere(kinds) } : {}),
				...(recordFailed ? { recordFailed: true } : {}),
			};
		} finally {
			if (folder?.id) await bridgeCall('exportFolderRelease', { id: folder.id }).catch(() => {});
			batch = null;
		}
	}

	return {
		print,
		/** EXPORT_NOTES_STOP: after the note being printed. */
		stop() {
			if (batch) batch.stop = true;
			return Boolean(batch);
		},
		/** EXPORT_NOTES_REVEAL: the last batch's folder, in the Files app. */
		async reveal() {
			return Boolean((await bridgeCall('exportFolderReveal'))?.opened);
		},
	};
}
