// M2: the iOS services layer (window.clew channels over the vault mirror
// and vendored upstream services) against a real on-disk vault via a fake
// native bridge. Rendering is faked here — M1's engine tests cover it.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// ---- fake native bridge over a temp copy of the seed vault ----------------

const TEXT_EXT = /\.(md|jmd|bib|canvas|json|css|js|txt)$/i;
let vaultDir;
// The global plugin folder (Documents/Plugins on the device), snapshotted
// by the bridge beside the vault at open — see VaultStore.openVault.
let globalDir;

const listFiles = (dir, rel = '') => {
	const out = {};
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === '.DS_Store' || entry.name === '.git') continue;
		const childRel = rel ? `${rel}/${entry.name}` : entry.name;
		const abs = path.join(dir, entry.name);
		if (entry.isDirectory()) Object.assign(out, listFiles(abs, childRel));
		else {
			const stat = fs.statSync(abs);
			out[childRel] = TEXT_EXT.test(entry.name)
				? { text: fs.readFileSync(abs, 'utf8'), size: stat.size, mtimeMs: stat.mtimeMs }
				: { size: stat.size, mtimeMs: stat.mtimeMs };
		}
	}
	return out;
};

// The contract's atomic shape, exactly as VaultStore's AtomicFile produces
// it on the device: a FIXED dot-temp beside the target, then a rename —
// so the suite can assert that no write path ever leaves a `.clew-tmp`
// behind, and that the JS side never asks the bridge to write one.
const writeAtomic = (abs, data) => {
	const temp = path.join(path.dirname(abs), `.${path.basename(abs)}.clew-tmp`);
	fs.writeFileSync(temp, data);
	fs.renameSync(temp, abs);
};

// The session the fake native side minted last (sid + caller token).
let fakeOpens = 0;
let fakeSession = null;
// This device's trust in the vault, as VaultTrust.swift answers vaultOpen.
let fakeTrusted = true;
// The rest of this device's record for the vault (VaultTrust.swift v2):
// decided, and the enablements — the seed vault's plugins as a migrated
// vault would have them, the network on.
let fakeDecided = true;
let fakeAppGrants = '';
let fakePdfVersions = 0;
const fakeEnable = { scripts: true, plugins: ['charts', 'header'], noteApi: true, dataviewJs: false, network: true };
const fakeAccess = () => ({
	trusted: fakeTrusted, decided: fakeDecided,
	scripts: fakeTrusted && fakeEnable.scripts, plugins: [...fakeEnable.plugins],
	noteApi: fakeTrusted && fakeEnable.noteApi, dataviewJs: fakeTrusted && fakeEnable.dataviewJs,
	network: fakeTrusted && fakeEnable.network,
});
// Web PDFs the fake native side registered this session: hash → url.
const fakeRemote = new Map();
// Files another device changed since this app last saw them — what
// VaultStore.write's mtime guard detects on the device.
const behindUs = new Set();
const otherDevice = (rel, text) => {
	fs.writeFileSync(path.join(vaultDir, rel), text);
	behindUs.add(rel);
};
// iCloud's unresolved conflict versions (NSFileVersion), rel → versions.
const fakeCloud = new Map();
// The document camera's outcome ('cancel' or a scan), and a waiting quick action.
let fakeScan = 'scan';
let fakeQuickAction = null;
// What DemoSync.swift did as the vault opened, when it did anything.
let fakeDemoSync = null;
// The Keychain (AppSecrets.swift): vault US app US name → value. The open
// vault is 'documents:test'; a call scoped to another is refused, as native
// refuses it.
const fakeSecrets = new Map();
const secretAccount = (p) => [p.vault, p.app, p.name].join('\u001f');
const secretScope = (p) => {
	if (p.vault !== 'documents:test' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(p.app ?? '')) throw new Error('badPayload');
};
let fakeSnapshot = null;
let fakeExportTex = null;
let fakeShareFails = false;
// Delete where neither the system's Trash nor the vault's .trash takes it
// (VaultStore.trash throws), and the vault's trash as the sheet sees it
// (VaultTrash.swift): what the fake native side answers.
let fakeTrashFails = false;
let fakeTrash = { entries: [], restored: null, purged: [], emptied: 0, earlier: [], earlierRestored: null, earlierAsked: [], earlierPurged: [], replacedAsked: [] };
const fakeBridge = {
	calls: [],
	async call(method, params) {
		this.calls.push([method, params]);
		switch (method) {
			case 'vaultBootstrap': return { path: vaultDir };
			case 'vaultOpen':
				// A new session per opening, as VaultStore.swift#newSession.
				fakeSession = { sessionId: `s${(++fakeOpens).toString(16).padStart(32, '0')}`, callerToken: 'ab'.repeat(32) };
				fakeRemote.clear();
				return {
					...fakeSession,
					trusted: fakeTrusted,
					access: fakeAccess(),
					identity: 'documents:test',
					name: path.basename(params.path), path: params.path, files: listFiles(params.path),
					...(fakeDemoSync ? { demoSync: fakeDemoSync } : {}),
					...(globalDir && fs.existsSync(globalDir)
						? { globalPlugins: { path: globalDir, files: listFiles(globalDir) } } : {}),
				};
			case 'revealGlobalPlugins':
				fs.mkdirSync(globalDir, { recursive: true });
				return { path: globalDir };
			case 'printPdf':
				return { bytes: 1234 };
			case 'exportRun':
				// What ExportHost.swift answers once the host page said done, with
				// the .tex (a test may set what the build "wrote").
				return { folder: `clew-export-${'a'.repeat(32)}`, ...(JSON.parse(params.job).build.pdf
					? { output: 'X.pdf', files: [{ rel: 'X.pdf', bytes: 9 }] } : { output: 'X.tex', files: [{ rel: 'X.tex', bytes: 3 }] }),
					warnings: ['code: one warning', 'mermaid: "sequenceDiagram" left out of the LaTeX — mermaid-cli (mmdc) was not found; install @mermaid-js/mermaid-cli to render mermaid for print'],
					ms: 1, tex: fakeExportTex ?? '\\documentclass{article}' };
			case 'exportShare':
				// What FSBridge.swift answers once the share sheet is up.
				if (fakeShareFails) throw new Error('the zip could not be made');
				if (params.output.endsWith('.pdf')) return { kind: 'pdf', name: `${params.name}.pdf`, bytes: 9, entries: 1, skipped: [] };
				return { kind: 'zip', name: `${params.name}.zip`, bytes: 100, entries: 1 + params.include.length + params.bibs.length, skipped: [] };
			case 'exportDiscard':
				return { removed: true };
			case 'snapshotHtml':
				// What PrintPDF.swift#snapshot hands back: the page html-share.js
				// serialized (a test may set what the page "returned").
				return fakeSnapshot ?? { html: '<!DOCTYPE html>\n<html><head><meta charset="utf-8"></head><body><p>drawn</p></body></html>', stats: { bytes: 90, images: 0 } };
			case 'noteFonts':
				// What NoteFonts.swift answers once the four faces are built.
				return { family: 'Avenir Next', dir: '/fake/notefonts', faces: {
					Regular: 'NoteFont-Regular.ttf', Bold: 'NoteFont-Bold.ttf',
					Italic: 'NoteFont-Italic.ttf', BoldItalic: 'NoteFont-BoldItalic.ttf',
				} };
			case 'write': {
				const abs = path.join(params.vault, params.rel);
				// VaultStore.write's guard, opt-in (an editor's save): a user's
				// file changed behind us, and different, is not written over
				// unless forced.
				if (params.guard && !params.force && behindUs.has(params.rel) && fs.existsSync(abs)) {
					const disk = fs.readFileSync(abs, 'utf8');
					if (disk !== params.text) return { conflict: true, disk, mtimeMs: fs.statSync(abs).mtimeMs };
				}
				behindUs.delete(params.rel);
				fs.mkdirSync(path.dirname(abs), { recursive: true });
				writeAtomic(abs, params.text);
				return null;
			}
			case 'markSeen':
				behindUs.delete(params.rel);
				return null;
			case 'cloudConflictVersions':
				return fakeCloud.get(params.rel) ?? [];
			case 'resolveCloudConflict': {
				const versions = fakeCloud.get(params.rel) ?? [];
				if (Number.isInteger(params.keepOther) && versions[params.keepOther]) {
					writeAtomic(path.join(vaultDir, params.rel), versions[params.keepOther].text);
				}
				fakeCloud.delete(params.rel);
				return null;
			}
			case 'mkdir':
				fs.mkdirSync(path.join(params.vault, params.rel), { recursive: true });
				return null;
			case 'rename': {
				const to = path.join(params.vault, params.newRel);
				fs.mkdirSync(path.dirname(to), { recursive: true });
				fs.renameSync(path.join(params.vault, params.rel), to);
				return null;
			}
			case 'trash':
				if (fakeTrashFails) throw new Error('“' + params.rel + '” can’t be moved to the vault’s trash');
				fs.rmSync(path.join(params.vault, params.rel), { recursive: true, force: true });
				return null;
			case 'trashList':
				return fakeTrash.entries;
			case 'trashRestore': {
				// As VaultStore.trashRestore: the item back on disk, its files
				// answered as a vault opening gives them.
				const { rel, files } = fakeTrash.restored;
				for (const [fileRel, text] of Object.entries(files)) {
					fs.mkdirSync(path.dirname(path.join(params.vault, fileRel)), { recursive: true });
					fs.writeFileSync(path.join(params.vault, fileRel), text ?? Buffer.from([0x25, 0x50, 0x44, 0x46]));
				}
				const answer = {};
				for (const [fileRel, text] of Object.entries(files)) answer[fileRel] = text == null ? { size: 4, mtimeMs: 1 } : { text, size: text.length, mtimeMs: 1 };
				return { rel, folder: Object.keys(files).some((f) => f.startsWith(rel + '/')), files: answer };
			}
			case 'trashPurge':
				fakeTrash.purged.push(params.id);
				return null;
			case 'trashEmpty':
				return { count: fakeTrash.emptied };
			case 'earlierList':
				return fakeTrash.earlier;
			case 'earlierRestore': {
				// As VaultStore.earlierRestore: back on disk, the files answered
				// only when it came back into the open vault.
				const { rel, here, files } = fakeTrash.earlierRestored;
				fakeTrash.earlierAsked.push([params.id, params.choice]);
				if (!here) return { rel, vault: 'Vault B', here: false, matched: true };
				for (const [fileRel, text] of Object.entries(files)) {
					fs.mkdirSync(path.dirname(path.join(params.vault, fileRel)), { recursive: true });
					fs.writeFileSync(path.join(params.vault, fileRel), text);
				}
				const answer = {};
				for (const [fileRel, text] of Object.entries(files)) answer[fileRel] = { text, size: text.length, mtimeMs: 1 };
				return { rel, vault: path.basename(params.vault), here: true, matched: true, folder: false, files: answer };
			}
			case 'earlierPurge':
				fakeTrash.earlierPurged.push(params.id);
				return null;
			case 'earlierEmpty':
				return { count: 2 };
			case 'replacedList':
				fakeTrash.replacedAsked.push(['list', params.folder ?? null, params.id ?? null]);
				return [{ file: 'Ann.pdf', from: 'Ann.pdf', replaced: 1, record: true }];
			case 'replacedRestore':
				fakeTrash.replacedAsked.push(['restore', params.folder ?? null, params.id ?? null, params.file]);
				return { to: 'Ann 2.pdf', folderGone: true };
			case 'replacedPick':
				return { id: 'r1', name: 'Marked', isReplacedFolder: false };
			case 'replacedRelease':
				fakeTrash.replacedAsked.push(['release', params.id]);
				return null;
			case 'setMtime': {
				const date = new Date(params.mtimeMs);
				fs.utimesSync(path.join(params.vault, params.rel), date, date);
				return null;
			}
			case 'quickLook':
				return null;
			case 'officeThumbnail':
				return { ok: false, reason: 'no Quick Look under Node' };
			case 'pdfThumbnail':
				return { ok: true, path: `.clew/cache/pdf-thumbs/${params.rel}.png`, stamp: 1 };
			// RemotePdfStore.register: every http(s) URL, keyed sha256(url);
			// anything else refused by name.
			case 'registerRemotePdfs': {
				const registered = {};
				const refused = {};
				for (const url of params.urls) {
					if (!/^https?:\/\//i.test(url)) { refused[url] = 'bad-url'; continue; }
					const hash = createHash('sha256').update(url).digest('hex');
					fakeRemote.set(hash, url);
					registered[url] = hash;
				}
				return { registered, refused };
			}
			case 'openRemotePdf': {
				const url = fakeRemote.get(params.hash);
				if (!url) throw new Error('Not a web PDF open in this window');
				return { url };
			}
			case 'saveRemotePdfCopy': {
				if (!fakeRemote.has(params.hash)) throw new Error('bad payload');
				const rel = `${params.folder}/web.pdf`;
				fs.mkdirSync(path.join(vaultDir, params.folder), { recursive: true });
				fs.writeFileSync(path.join(vaultDir, rel), MINIMAL_PDF);
				return { rel, size: MINIMAL_PDF.length };
			}
			// The vault switcher (VaultStore.swift): reachability, the next
			// vault, forgetting one.
			case 'vaultStatus':
				// `<path>#moved` stands for a Documents vault remembered under a
				// container the app has since left: it resolves to `<path>`.
				return params.paths.map((p) => (p.endsWith('#moved') && fs.existsSync(p.slice(0, -6))
					? { path: p, ok: true, resolved: p.slice(0, -6), name: path.basename(p.slice(0, -6)), kind: 'documents' }
					: fs.existsSync(p)
					? { path: p, ok: true, resolved: p, name: path.basename(p), kind: 'external' }
					: { path: p, ok: false, name: path.basename(p), kind: 'external', reason: 'The folder can’t be found.' }));
			case 'appSecretGet': secretScope(params); return fakeSecrets.get(secretAccount(params)) ?? null;
			case 'appSecretSet': secretScope(params); fakeSecrets.set(secretAccount(params), params.value); return true;
			case 'appSecretDelete': secretScope(params); return fakeSecrets.delete(secretAccount(params));
			case 'appSecretNames': secretScope(params);
				return [...fakeSecrets.keys()].map((k) => k.split('\u001f')).filter(([v, a]) => v === params.vault && a === params.app).map(([, , n]) => n).sort();
			case 'appSecretsClearApp': secretScope(params);
				for (const k of [...fakeSecrets.keys()]) if (k.startsWith(`${params.vault}\u001f${params.app}\u001f`)) fakeSecrets.delete(k);
				return 0;
			case 'appSecretCounts': {
				const out = {};
				for (const k of fakeSecrets.keys()) { const [v, a] = k.split('\u001f'); if (v === params.vault) out[a] = (out[a] ?? 0) + 1; }
				return out;
			}
			case 'setNextVault':
				return fs.existsSync(params.path) ? { ok: true, path: params.path } : { ok: false, reason: 'The folder can’t be found.' };
			case 'forgetVault':
				return null;
			// DocumentScanner + VaultStore.writeNewBinary: a NEW file, deduped.
			case 'scanDocument': {
				if (fakeScan === 'cancel') return { cancelled: true };
				const answer = { pages: 2, text: 'Page one text\n\nPage two text' };
				if (!params.pdf) return answer;
				let rel = params.rel;
				for (let n = 1; fs.existsSync(path.join(vaultDir, rel)); n++) rel = params.rel.replace(/\.pdf$/, ` ${n}.pdf`);
				fs.mkdirSync(path.dirname(path.join(vaultDir, rel)), { recursive: true });
				fs.writeFileSync(path.join(vaultDir, rel), MINIMAL_PDF);
				return { ...answer, rel, size: MINIMAL_PDF.length };
			}
			case 'takeQuickAction': {
				const action = fakeQuickAction;
				fakeQuickAction = null;
				return { action };
			}
			// The device's app grants (Application Support): text in, text out.
			// VaultStore.writePdf (Clew-app 686232b's contract): guarded by the
			// SHA-1 the viewer loaded; both versions into history on a refusal.
			case 'writePdf': {
				const abs = path.join(vaultDir, params.rel);
				const bytes = Buffer.from(params.base64, 'base64');
				const sha = (b) => createHash('sha1').update(b).digest('hex');
				if (params.create) {
					if (fs.existsSync(abs)) throw new Error(`Already exists: ${params.rel}`);
					fs.mkdirSync(path.dirname(abs), { recursive: true });
					fs.writeFileSync(abs, bytes);
					return { ok: true, hash: sha(bytes), created: true };
				}
				if (!fs.existsSync(abs)) throw new Error(`No such vault file: ${params.rel}`);
				const disk = fs.readFileSync(abs);
				if (!params.force && params.base && sha(disk) !== params.base && sha(disk) !== sha(bytes)) {
					const dir = path.join(vaultDir, '.clew', 'history', params.rel);
					fs.mkdirSync(dir, { recursive: true });
					const keep = (b) => {
						const name = `2026-10-03 23.59.${String(++fakePdfVersions).padStart(2, '0')}.pdf`;
						fs.writeFileSync(path.join(dir, name), b);
						return name;
					};
					const theirs = keep(disk);
					const mine = keep(bytes);
					return { conflict: true, mine, theirs };
				}
				writeAtomic(abs, bytes);
				return { ok: true, hash: sha(bytes) };
			}
			case 'pdfVersionRestore': {
				const bytes = fs.readFileSync(path.join(vaultDir, '.clew', 'history', params.rel, params.name));
				return fakeBridge.call('writePdf', { rel: params.to ?? params.rel, base64: bytes.toString('base64'), force: !params.create, create: params.create });
			}
			case 'appGrantsRead':
				return fakeAppGrants;
			case 'appGrantsWrite':
				fakeAppGrants = params.text;
				return null;
			case 'vaultTrustGet':
				return { open: true, trusted: fakeTrusted, decided: fakeDecided, identity: 'documents:test', access: fakeAccess() };
			case 'vaultTrustSet':
				fakeTrusted = params.trusted === true;
				fakeDecided = true;
				if (params.enable) Object.assign(fakeEnable, params.enable);
				return { open: true, trusted: fakeTrusted, decided: true, identity: 'documents:test', access: fakeAccess() };
			case 'vaultAccessGet':
				return { access: fakeAccess(), enable: { ...fakeEnable }, requests: { plugins: [], noteApi: false, dataviewJs: false, network: false } };
			case 'vaultAccessSet':
				fakeEnable[params.key] = params.value;
				return { access: fakeAccess(), enable: { ...fakeEnable } };
			case 'trustedVaultsList':
				return [{ key: 'documents:test', name: 'test', trusted: fakeTrusted, decided: fakeDecided, source: 'migrated', at: '2026-10-03T00:00:00Z', exists: true, open: true }];
			case 'trustedVaultsSet':
				if (params.action === 'revoke') fakeTrusted = false;
				if (params.action === 'trust') fakeTrusted = true;
				return { list: [] };
			case 'demoVaultPath':
				return { path: vaultDir };
			case 'createVault': {
				// A fresh folder each time, deduped like VaultStore's.
				const base = path.join(os.tmpdir(), `clew-ios-test-created-${process.pid}`);
				let dir = path.join(base, 'My Vault');
				for (let n = 2; fs.existsSync(dir); n++) dir = path.join(base, `My Vault ${n}`);
				fs.mkdirSync(dir, { recursive: true });
				return { path: dir };
			}
			// VaultStore.removeEmptyVault: only while still empty.
			case 'removeEmptyVault': {
				const empty = fs.existsSync(params.path) && fs.readdirSync(params.path).length === 0;
				if (empty) fs.rmSync(params.path, { recursive: true });
				return { removed: empty };
			}
			case 'remove':
				// VaultStore.remove's refusal: only history pruning hard-deletes.
				if (!params.rel.startsWith('.clew/history/')) throw new Error(`Refused: ${params.rel}`);
				fs.rmSync(path.join(params.vault, params.rel), { recursive: true, force: true });
				return null;
			// Overwrite-in-place, like VaultStore.updateBinary: never creates,
			// never dedupes a name. The shim's own guards are what the tests
			// below exercise, but this mirrors the native refusal too.
			case 'updateBinary': {
				const abs = path.join(vaultDir, params.rel);
				if (!fs.existsSync(abs)) throw new Error(`No such file: ${params.rel}`);
				writeAtomic(abs, Buffer.from(params.base64, 'base64'));
				return null;
			}
			default:
				return null;
		}
	},
};

// A worker that answers ready + fake html (real rendering is M1-tested).
// Build messages are recorded so tests can assert on their payloads.
// `fakeHtml` is what every build answers; a test that needs other markup
// sets it and puts it back.
const FAKE_HTML = '<html>fake</html>';
let fakeHtml = FAKE_HTML;
const workerBuilds = [];
const workerInits = [];
const fakeWorkerFactory = () => {
	const worker = {
		onmessage: null,
		onerror: null,
		postMessage(msg) {
			if (msg.type === 'build') workerBuilds.push(msg);
			if (msg.type === 'init') workerInits.push(msg);
			queueMicrotask(() => {
				if (msg.type === 'init') worker.onmessage?.({ data: { type: 'ready' } });
				if (msg.type === 'build') worker.onmessage?.({ data: { type: 'done', output: msg.options.output, html: fakeHtml } });
			});
		},
		terminate() {},
	};
	return worker;
};

const CH = {
	VAULT_CURRENT: 'clew:vault-current',
	VAULT_TREE: 'clew:vault-tree',
	INDEX_GET: 'clew:index-get',
	SEARCH: 'clew:search',
	NOTE_READ: 'clew:note-read',
	NOTE_WRITE: 'clew:note-write',
	NOTE_CREATE: 'clew:note-create',
	FS_RENAME: 'clew:fs-rename',
	KV_SET: 'clew:kv-set',
	KV_GET: 'clew:kv-get',
	BIB_ENTRIES: 'clew:bib-entries',
	WORKSPACE_SAVE: 'clew:workspace-save',
	WORKSPACE_LOAD: 'clew:workspace-load',
	PDF_WRITE: 'clew:pdf-write',
	PDF_VERSION_RESTORE: 'clew:pdf-version-restore',
	PDF_FONTS_STATUS: 'clew:pdf-fonts-status',
	PDF_FONTS_DOWNLOAD: 'clew:pdf-fonts-download',
	EXCALIDRAW_LIB_GET: 'clew:excalidraw-lib-get',
	EXCALIDRAW_LIB_SET: 'clew:excalidraw-lib-set',
	VAULT_SETTINGS_SET: 'clew:vault-settings-set',
	HISTORY_LIST: 'clew:history-list',
	HISTORY_READ: 'clew:history-read',
	HISTORY_RESTORE: 'clew:history-restore',
	OFFICE_ENGINE_STATUS: 'clew:office-engine-status',
	OFFICE_ENGINE_DOWNLOAD: 'clew:office-engine-download',
	OFFICE_SLOT_ACQUIRE: 'clew:office-slot-acquire',
	OFFICE_WRITE: 'clew:office-write',
	OFFICE_OPEN_EXTERNAL: 'clew:office-open-external',
	OFFICE_THUMBNAIL: 'clew:office-thumbnail',
	CONFIRM_DISCARD: 'clew:confirm-discard',
	HISTORY_KEEP: 'clew:history-keep',
	VAULT_CREATE_DIALOG: 'clew:vault-create-dialog',
	VAULT_OPEN_DEMO: 'clew:vault-open-demo',
};

// A byte-for-byte valid, one-page PDF — small enough to inline, real enough
// that "we wrote a PDF" means something.
const MINIMAL_PDF = Buffer.from(
	'%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n'
	+ '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n'
	+ '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 99 99]>>endobj\n'
	+ 'trailer<</Root 1 0 R>>\n%%EOF\n', 'latin1');

let clew, native, services, shimApi, conflicts, capture;
// A stand-in for the WebRoot's fa-icons.json (`family:name` → [w, h, d]),
// and how often the shim fetched it.
const FAKE_ICONS = { version: 'test', icons: { 'solid:star': [576, 512, 'M0 0L10 10Z'], 'regular:star': [576, 512, 'M1 1Z'] } };
let iconLoads = 0;
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
// A note whose disk mtime is well in the past when the vault opens, so the
// history tests can see the interval gate and the content-time stamp.
const BACKDATED_NOTE = 'Colosseum.md';
const backdatedMs = Date.now() - 90 * 60_000;

before(async () => {
	vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-ios-test-'));
	fs.cpSync(path.join(root, 'seed-vault'), vaultDir, { recursive: true });
	fs.utimesSync(path.join(vaultDir, BACKDATED_NOTE), new Date(backdatedMs), new Date(backdatedMs));
	// A PDF for the annotation-save path, in place before the vault opens so
	// the mirror carries it as a binary stub, exactly as a real one would be.
	fs.mkdirSync(path.join(vaultDir, 'Attachments'), { recursive: true });
	fs.writeFileSync(path.join(vaultDir, 'Attachments', 'Paper.pdf'), MINIMAL_PDF);
	// Two global plugins: one of its own, and a decoy sharing the id of a
	// vault plugin (the vault's must win).
	globalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-ios-test-global-'));
	for (const [id, name] of [['hello-global', 'Hello Global'], ['header', 'Header (global decoy)']]) {
		const dir = path.join(globalDir, id);
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({
			id, name, version: '1.0.0', apiVersion: 1,
			surfaces: { engine: { file: 'engine.js', extensions: 'helloFence' }, preview: 'preview.js' },
		}));
		fs.writeFileSync(path.join(dir, 'engine.js'), 'export const helloFence = { name: "helloFence", level: "block" };\n');
		fs.writeFileSync(path.join(dir, 'preview.js'), 'document.body.dataset.helloGlobal = "loaded";\n');
	}
	globalThis.__clewBridgeImpl = fakeBridge;
	const { createClewShim } = await import(path.join(root, 'dist', 'test', 'services.js'));
	shimApi = createClewShim({
		workerFactory: fakeWorkerFactory,
		assetLoader: async () => '',
		iconTableLoader: async () => { iconLoads++; return FAKE_ICONS; },
	});
	({ clew, native, services, conflicts, capture } = shimApi);
	globalThis.window ??= globalThis; // renderer-free environment
});

test('vault auto-opens through the bridge and reports info', async () => {
	const vault = await clew.invoke(CH.VAULT_CURRENT);
	assert.equal(vault.name, path.basename(vaultDir));
	assert.equal(vault.sessionId, fakeSession.sessionId, 'the sid the native side minted');
});

test('caller token: VAULT_CURRENT and the vault-opened event carry it; the open handlers\' answers and `info` do not', async () => {
	const current = await clew.invoke(CH.VAULT_CURRENT);
	assert.equal(current.callerToken, fakeSession.callerToken, 'the app page\'s own vault, token included');
	let opened = null;
	const off = clew.on('clew:ev-vault-opened', (payload) => { opened = payload; });
	// Another vault (choosing the open one is a no-op since the vault
	// switcher), then back: each open mints a session. Headless, the switch
	// settles and opens in place.
	const second = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-ios-test-second-'));
	fs.writeFileSync(path.join(second, 'Second.md'), '# Second\n');
	await clew.invoke('clew:vault-open-path', { path: second });
	const answer = await clew.invoke('clew:vault-open-path', { path: vaultDir });
	await new Promise((r) => setTimeout(r, 10));
	off?.();
	assert.ok(opened, 'the vault-opened event fired');
	assert.equal(opened.vault.callerToken, fakeSession.callerToken, 'an in-app vault switch hands the renderer the NEW token');
	assert.equal(opened.vault.sessionId, fakeSession.sessionId, 'and the new sid');
	assert.equal(answer?.callerToken, undefined, 'the open handler answers with info, never the token');
	assert.equal(services.vaults.info.callerToken, undefined, '`info` never holds it');
	assert.equal(native.sessionId, fakeSession.sessionId, '__clewNative.sessionId follows the session');
	assert.equal(services.renderService.sessionId, fakeSession.sessionId, 'the render service writes the new sid into preview URLs');
});

test('tree walks the mirror (folders first, alphabetical)', async () => {
	const tree = await clew.invoke(CH.VAULT_TREE);
	const names = tree.map((e) => e.name);
	assert.ok(names.includes('Welcome.md'));
	assert.ok(names.includes('Guide'));
	assert.equal(tree[0].type, 'folder');
});

test('indexer resolves wikilinks across the vault', async () => {
	const index = await clew.invoke(CH.INDEX_GET);
	const welcome = index.notes['Welcome.md'];
	assert.ok(welcome, 'Welcome.md indexed');
	const resolved = welcome.links.filter((l) => l.resolved);
	assert.ok(resolved.length > 5, `resolved links: ${resolved.length}`);
});

// The cache's save went async upstream (Clew-app ef5f7f2): JSON built in
// slices, then fs-utils.js#writeFileAtomicAsync, which the vfs's fs.promises
// serves here (open, rename). The device gets one write of the cache, and
// no temp file.
test('the index cache is saved through fs.promises: .clew/cache.json on disk, no temp', async () => {
	const file = path.join(vaultDir, '.clew', 'cache.json');
	fs.rmSync(file, { force: true });
	await services.indexer.saveCache();
	await native.flush();
	const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
	assert.ok(kept.version, 'the cache version');
	assert.equal(Object.keys(kept.notes).length, services.indexer.notes.size);
	assert.ok(kept.notes['Welcome.md'], 'Welcome.md kept');
	assert.equal(fs.existsSync(path.join(vaultDir, '.clew', '.cache.json.clew-tmp')), false, 'no temp on disk');
});

test('search finds content with line-level matches', async () => {
	const results = await clew.invoke(CH.SEARCH, { query: 'wikilink' });
	assert.ok(results.length > 0);
	assert.ok(results[0].matches.length > 0);
	assert.ok(typeof results[0].matches[0].line === 'number');
});

test('note write persists through the bridge to disk', async () => {
	await clew.invoke(CH.NOTE_WRITE, { path: 'Inbox.md', content: '# Edited on iOS\n' });
	await native.flush();
	assert.equal(fs.readFileSync(path.join(vaultDir, 'Inbox.md'), 'utf8'), '# Edited on iOS\n');
});

test('note create dedupes names', async () => {
	const first = await clew.invoke(CH.NOTE_CREATE, { path: 'Fresh.md' });
	const second = await clew.invoke(CH.NOTE_CREATE, { path: 'Fresh.md' });
	assert.equal(first, 'Fresh.md');
	assert.equal(second, 'Fresh 1.md');
	await native.flush();
	assert.ok(fs.existsSync(path.join(vaultDir, 'Fresh 1.md')));
});

test('the explorer\'s New note, canvas, drawing and folder: the reply comes before the tree, so the new row is renamed (and, since Clew-app 0045b24, a closed folder above it opened)', async () => {
	// As clew-file-explorer.js does: the path to rename is set on the reply,
	// and read by the next tree-changed render.
	let pending = null;
	const seen = [];
	const off = clew.on('clew:ev-tree-changed', () => { seen.push(pending); pending = null; });
	pending = await clew.invoke(CH.NOTE_CREATE, { path: 'Untitled.md' });
	await settle();
	pending = await clew.invoke(CH.NOTE_CREATE, { path: 'Untitled.canvas' });
	await settle();
	// A drawing: created, its scaffold written, then marked.
	const drawing = await clew.invoke(CH.NOTE_CREATE, { path: 'Untitled.excalidraw.md' });
	await clew.invoke(CH.NOTE_WRITE, { path: drawing, content: '---\nexcalidraw-plugin: parsed\n---\n' });
	pending = drawing;
	await settle();
	await clew.invoke('clew:fs-create-folder', { path: 'New folder' });
	pending = 'New folder';
	await settle();
	off();
	// (Other trees may follow — the files landing on the device — with
	// nothing marked, as the renderer's render does nothing with them.)
	assert.deepEqual(seen.filter(Boolean), ['Untitled.md', 'Untitled.canvas', 'Untitled.excalidraw.md', 'New folder'],
		'each create\'s tree came after its reply, with the new row marked');
	for (const rel of ['Untitled.md', 'Untitled.canvas', 'Untitled.excalidraw.md']) await clew.invoke('clew:fs-trash', { path: rel });
	await clew.invoke('clew:fs-trash', { path: 'New folder' });
});

test('Delete: the device first — where nothing takes the note, it stays, in the mirror and the explorer (the owner\'s "iPad trash folder")', async () => {
	await clew.invoke(CH.NOTE_WRITE, { path: 'Keep me.md', content: 'kept\n' });
	await native.flush();
	fakeTrashFails = true;
	try {
		await assert.rejects(clew.invoke('clew:fs-trash', { path: 'Keep me.md' }), /can’t be moved to the vault’s trash/);
	} finally {
		fakeTrashFails = false;
	}
	assert.equal(await clew.invoke(CH.NOTE_READ, { path: 'Keep me.md' }), 'kept\n', 'still in the mirror');
	assert.ok(JSON.stringify(services.vaults.tree()).includes('Keep me.md'), 'still in the tree');
	assert.ok(fs.existsSync(path.join(vaultDir, 'Keep me.md')), 'and on the device');
	await clew.invoke('clew:fs-trash', { path: 'Keep me.md' });
	assert.equal(JSON.stringify(services.vaults.tree()).includes('Keep me.md'), false, 'moved: gone from the tree');
});

test('"Deleted notes…": the vault\'s trash listed, an item restored into the mirror and the explorer at once — a binary too — Delete Now and Empty passed through', async () => {
	const { vaultTrash } = shimApi;
	fakeTrash.entries = [{ id: '.trash/2026-12-02 10.00.00', path: 'Essays', deleted: 1, folder: true, record: true }];
	assert.deepEqual(await vaultTrash.list(), fakeTrash.entries);
	fakeTrash.restored = { rel: 'Essays 2', files: { 'Essays 2/Ann.md': 'Ann\'s essay\n', 'Essays 2/Ann.pdf': null } };
	let trees = 0;
	const off = clew.on('clew:ev-tree-changed', () => { trees++; });
	const answer = await vaultTrash.restore('.trash/2026-12-02 10.00.00');
	off();
	assert.deepEqual(answer, { rel: 'Essays 2', folder: true });
	assert.equal(await clew.invoke(CH.NOTE_READ, { path: 'Essays 2/Ann.md' }), 'Ann\'s essay\n', 'the note readable at once');
	const tree = JSON.stringify(services.vaults.tree());
	assert.ok(tree.includes('Ann.md') && tree.includes('Ann.pdf'), 'both in the tree, the PDF too (a rescan brings text only)');
	assert.ok(trees >= 1, 'the explorer told');
	assert.equal(fakeBridge.calls.filter(([m]) => m === 'writeText' || m === 'write').filter(([, p]) => p?.rel?.startsWith('Essays 2/')).length, 0,
		'nothing written back: the files are the device\'s already');
	await vaultTrash.purge('.trash/2026-12-02 10.00.00');
	assert.deepEqual(fakeTrash.purged, ['.trash/2026-12-02 10.00.00']);
	fakeTrash.emptied = 3;
	assert.equal(await vaultTrash.empty(), 3);
	for (const rel of ['Essays 2/Ann.md', 'Essays 2/Ann.pdf']) await clew.invoke('clew:fs-trash', { path: rel });
	await clew.invoke('clew:fs-trash', { path: 'Essays 2' });
});

test('"Deleted Before This Update": listed, a restore into this vault in the mirror at once, one into another vault left alone; the choice passed; Delete Now and Delete All passed through', async () => {
	const { earlier } = shimApi.vaultTrash;
	fakeTrash.earlier = [{ id: 'Ann.md', name: 'Ann.md', folder: false, deleted: 1, candidates: [{ vault: 'v', path: 'Essays/Ann.md', strength: 'exact', matched: 1, here: true }] }];
	assert.deepEqual(await earlier.list(), fakeTrash.earlier);
	fakeTrash.earlierRestored = { rel: 'Essays/Ann earlier.md', here: true, files: { 'Essays/Ann earlier.md': 'Ann, recovered\n' } };
	assert.deepEqual(await earlier.restore('Ann.md', 0), { rel: 'Essays/Ann earlier.md', vault: path.basename(vaultDir), here: true, matched: true });
	assert.equal(await clew.invoke(CH.NOTE_READ, { path: 'Essays/Ann earlier.md' }), 'Ann, recovered\n', 'in this vault\'s mirror at once');
	fakeTrash.earlierRestored = { rel: 'Eve.md', here: false };
	assert.deepEqual(await earlier.restore('Eve.md', null), { rel: 'Eve.md', vault: 'Vault B', here: false, matched: true });
	assert.equal(JSON.stringify(services.vaults.tree()).includes('"Eve.md"'), false, 'another vault\'s restore: not this vault\'s tree');
	assert.deepEqual(fakeTrash.earlierAsked, [['Ann.md', 0], ['Eve.md', null]], 'the choice passed, null for the top folder');
	await earlier.purge('Cat.md');
	assert.deepEqual(fakeTrash.earlierPurged, ['Cat.md']);
	assert.equal(await earlier.empty(), 2);
	await clew.invoke('clew:fs-trash', { path: 'Essays/Ann earlier.md' });
});

test('"Replaced PDFs": this vault\'s folders found in the mirror; a restore there moves the PDF in the mirror at once and the emptied folder goes; a picked folder\'s passed by id, never touching the mirror', async () => {
	const { replaced } = shimApi.vaultTrash;
	services.vaults.addedNatively('PDFs/Replaced PDFs/Ann.pdf');
	services.vaults.addedNatively('PDFs/Ann.pdf');
	assert.ok(replaced.folders().includes('PDFs'), `found: ${JSON.stringify(replaced.folders())}`);
	assert.deepEqual(await replaced.list({ folder: 'PDFs' }), [{ file: 'Ann.pdf', from: 'Ann.pdf', replaced: 1, record: true }]);
	assert.deepEqual(await replaced.restore({ folder: 'PDFs' }, 'Ann.pdf'), { to: 'Ann 2.pdf', folderGone: true });
	const tree = JSON.stringify(services.vaults.tree());
	assert.ok(tree.includes('"Ann 2.pdf"'), 'the restored PDF in the tree');
	assert.equal(tree.includes('Replaced PDFs'), false, 'the emptied folder gone from it');
	assert.deepEqual(replaced.folders().includes('PDFs'), false);
	const p = await replaced.pick();
	await replaced.restore({ id: p.id }, 'Ann.pdf');
	await replaced.release(p.id);
	assert.deepEqual(fakeTrash.replacedAsked, [['list', 'PDFs', null], ['restore', 'PDFs', null, 'Ann.pdf'], ['restore', null, 'r1', 'Ann.pdf'], ['release', 'r1']]);
	for (const rel of ['PDFs/Ann.pdf', 'PDFs/Ann 2.pdf']) await clew.invoke('clew:fs-trash', { path: rel }).catch(() => {});
});

test('"Export notes as PDF (reading view)" (Clew-app 393d482): the sheet\'s three channels answer, through the iPad\'s driver (export-notes.js)', async () => {
	assert.equal(await clew.invoke('clew:export-notes-stop'), false, 'no batch running');
	await assert.rejects(clew.invoke('clew:export-notes-print', { paths: ['Attachments/Paper.pdf'] }), /no notes to export/);
	await assert.rejects(clew.invoke('clew:export-notes-print', { paths: ['../Outside.md'] }), /escape|outside|vault/i, 'a note outside the vault, before any picker');
	// The sheet's last button opens the Files app, never "Finder" (scripts/build.js).
	const bundle = fs.readFileSync(path.join(root, 'dist', 'webroot', 'bundle.js'), 'utf8');
	assert.match(bundle, /["']Show in Files["']/);
	assert.ok(!bundle.includes('Show in Finder'));
});

test('rename propagates wikilinks and lands on disk', async () => {
	await settle();
	// rename-links.js#rewriteCanvasRefs consults `vaults.excludes.isUnindexed`
	// (upstream 1747269) on every walk that meets a .canvas — without the
	// excludes on the shim VaultManager this rename THROWS. The demo vault
	// ships one, so this test is also that guard.
	assert.ok(fs.existsSync(path.join(vaultDir, 'Projects', 'Demo Canvas.canvas')), 'a canvas is present');
	const result = await clew.invoke(CH.FS_RENAME, { path: 'Guide/Editing.md', newPath: 'Guide/Editing Notes.md' });
	assert.ok(result.rewrittenLinks > 0, `rewrote ${result.rewrittenLinks} links`);
	await native.flush();
	assert.ok(fs.existsSync(path.join(vaultDir, 'Guide', 'Editing Notes.md')));
	assert.ok(!fs.existsSync(path.join(vaultDir, 'Guide', 'Editing.md')));
	// Some note now links to the new name.
	const changed = fakeBridge.calls
		.filter(([m, p]) => m === 'write' && p.text.includes('[[Editing Notes'));
	assert.ok(changed.length > 0, 'a linking note was rewritten on disk');
});

test('kv store round-trips and lands in clewdata.json', async () => {
	await clew.invoke(CH.KV_SET, { key: 'test/answer', value: 42 });
	assert.equal(await clew.invoke(CH.KV_GET, { key: 'test/answer' }), 42);
	await new Promise((resolve) => setTimeout(resolve, 400)); // kv debounce
	await native.flush();
	const data = JSON.parse(fs.readFileSync(path.join(vaultDir, 'clewdata.json'), 'utf8'));
	assert.equal(data['test/answer'], 42);
});

test('bib entries surface for citation completion', async () => {
	const entries = await clew.invoke(CH.BIB_ENTRIES);
	assert.ok(Array.isArray(entries));
	// The demo vault ships references.bib; if present, entries have keys.
	if (entries.length) assert.ok(entries[0].key);
});

test('workspace state round-trips via .clew', async () => {
	await clew.invoke(CH.WORKSPACE_SAVE, { layout: { probe: true } });
	const loaded = await clew.invoke(CH.WORKSPACE_LOAD);
	assert.deepEqual(loaded, { layout: { probe: true } });
	await native.flush();
	assert.ok(fs.existsSync(path.join(vaultDir, '.clew', 'workspace.json')));
});

test('rendered html comes back through the render service', async () => {
	const html = await native.renderNote('Welcome.md');
	assert.equal(html, '<html>fake</html>');
	void services;
});

// ---- upstream 0.8 channels the iOS shim had to supply ---------------------

test('pdf write overwrites an existing PDF in place', async () => {
	const annotated = Buffer.concat([MINIMAL_PDF, Buffer.from('\n% annotated\n')]);
	const result = await clew.invoke(CH.PDF_WRITE, {
		path: 'Attachments/Paper.pdf',
		bytes: new Uint8Array(annotated),
	});
	assert.deepEqual(result, { ok: true, hash: createHash('sha1').update(annotated).digest('hex') }, 'no base: written, as every save was before');
	const onDisk = fs.readFileSync(path.join(vaultDir, 'Attachments', 'Paper.pdf'));
	assert.ok(onDisk.equals(annotated), 'the annotated bytes reached the vault file');
});

test('pdf write refuses anything that is not an existing vault PDF', async () => {
	const bytes = new Uint8Array(MINIMAL_PDF);
	// This channel is reachable from a PREVIEW document, which renders
	// vault-authored content — so its narrowness is the security argument.
	// Each of these must throw, not quietly create a file.
	await assert.rejects(
		() => clew.invoke(CH.PDF_WRITE, { path: 'Notes/Secret.md', bytes }),
		/Not a PDF/, 'non-PDF extension');
	await assert.rejects(
		() => clew.invoke(CH.PDF_WRITE, { path: '../Escape.pdf', bytes }),
		/Bad PDF path/, 'parent-directory segment');
	await assert.rejects(
		() => clew.invoke(CH.PDF_WRITE, { path: 'Attachments/Nope.pdf', bytes }),
		/No such PDF/, 'never creates a file that does not exist');
	await assert.rejects(
		() => clew.invoke(CH.PDF_WRITE, { path: 'Attachments/Paper.pdf', bytes: new Uint8Array(0) }),
		/Empty PDF payload/, 'empty payload');
	assert.ok(!fs.existsSync(path.join(vaultDir, 'Attachments', 'Nope.pdf')));
});

test('excalidraw shape library round-trips per vault', async () => {
	assert.deepEqual(await clew.invoke(CH.EXCALIDRAW_LIB_GET), []);
	const items = [{ id: 'lib-1', status: 'published', elements: [] }];
	assert.equal(await clew.invoke(CH.EXCALIDRAW_LIB_SET, { items }), true);
	assert.deepEqual(await clew.invoke(CH.EXCALIDRAW_LIB_GET), items);
	await native.flush();
	assert.ok(fs.existsSync(path.join(vaultDir, '.clew', 'excalidraw-library.json')));
});

test('CJK PDF fonts answer honestly instead of failing as unknown channels', async () => {
	const status = await clew.invoke(CH.PDF_FONTS_STATUS);
	assert.equal(status.installed, false);
	assert.equal(status.downloading, false);
	assert.deepEqual(status.packs, []);
	await assert.rejects(() => clew.invoke(CH.PDF_FONTS_DOWNLOAD), /not available on iOS/);
});

test('builds carry the CURRENT vault, not the standby snapshot', async () => {
	// Regression: standbys spawn with a warmup snapshot that predates recent
	// edits; the build message itself must resend fresh content (type in the
	// editor → toggle reading → the new text must render).
	await native.renderNote('Welcome.md'); // ensure at least one standby cycle
	await clew.invoke(CH.NOTE_WRITE, { path: 'Welcome.md', content: '# Freshness marker\n' });
	workerBuilds.length = 0;
	await native.renderNote('Welcome.md');
	const build = workerBuilds.find((b) => b.file.endsWith('Welcome.md'));
	assert.ok(build, 'a build ran for the edited note');
	assert.equal(build.replaceVault, true);
	assert.match(String(build.files['/vault/Welcome.md']?.data ?? ''), /Freshness marker/);
});

// ---- on-disk contracts shared with desktop --------------------------------

test('atomic writes: no .clew-tmp survives, and none is ever requested', async () => {
	await clew.invoke(CH.NOTE_WRITE, { path: 'Inbox.md', content: '# Written again\n' });
	await native.flush();
	const temps = [];
	const walk = (dir) => {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			const abs = path.join(dir, entry.name);
			if (entry.isDirectory()) walk(abs);
			else if (entry.name.endsWith('.clew-tmp')) temps.push(path.relative(vaultDir, abs));
		}
	};
	walk(vaultDir);
	assert.deepEqual(temps, [], 'every bridge write renamed its temp into place');
	const requested = fakeBridge.calls.filter(([m, p]) => m === 'write' && /\.clew-tmp$/.test(p.rel));
	assert.deepEqual(requested, [], 'the mirror never sends a temp path to the bridge');
	// The vendored modules (kv-store here) save through upstream's
	// writeFileAtomic — temp + rename inside the mirror — and that must
	// collapse to ONE bridge write of the target: Swift's AtomicFile already
	// gives every write that shape, and a temp must never leave the mirror.
	const mark = fakeBridge.calls.length;
	await clew.invoke(CH.KV_SET, { key: 'test/atomic', value: 'through writeFileAtomic' });
	await new Promise((resolve) => setTimeout(resolve, 400)); // kv debounce
	await native.flush();
	const since = fakeBridge.calls.slice(mark);
	const kvWrites = since.filter(([m, p]) => m === 'write' && p.rel === 'clewdata.json');
	assert.equal(kvWrites.length, 1, 'exactly one bridge write of the target');
	assert.match(kvWrites[0][1].text, /through writeFileAtomic/, 'carrying the committed bytes as text');
	assert.deepEqual(since.filter(([m]) => m === 'rename'), [], 'the temp→target rename never reaches the bridge');
	assert.equal(JSON.parse(fs.readFileSync(path.join(vaultDir, 'clewdata.json'), 'utf8'))['test/atomic'],
		'through writeFileAtomic');
});

const historyDir = (rel) => path.join(vaultDir, '.clew', 'history', rel);

test('history: overwriting a note snapshots the pre-image, stamped with its content time', async () => {
	const original = fs.readFileSync(path.join(vaultDir, BACKDATED_NOTE), 'utf8');
	await clew.invoke(CH.NOTE_WRITE, { path: BACKDATED_NOTE, content: original + '\nEdited on iOS.\n' });
	await native.flush();
	const names = fs.readdirSync(historyDir(BACKDATED_NOTE));
	assert.equal(names.length, 1);
	assert.match(names[0], /^\d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.\d{2}\.md$/, "upstream's stamp shape");
	assert.equal(fs.readFileSync(path.join(historyDir(BACKDATED_NOTE), names[0]), 'utf8'), original,
		'the PRE-write content, byte for byte');
	const mtime = fs.statSync(path.join(historyDir(BACKDATED_NOTE), names[0])).mtimeMs;
	assert.ok(Math.abs(mtime - backdatedMs) < 2000, `stamped for the content time on disk (${mtime} vs ${backdatedMs})`);
	const listed = await clew.invoke(CH.HISTORY_LIST, { path: BACKDATED_NOTE });
	assert.equal(listed.length, 1);
	assert.equal(listed[0].id, names[0]);
	assert.equal(await clew.invoke(CH.HISTORY_READ, { path: BACKDATED_NOTE, id: listed[0].id }), original);
});

test('history: restore writes the snapshot back and keeps what it displaced', async () => {
	const [snap] = await clew.invoke(CH.HISTORY_LIST, { path: BACKDATED_NOTE });
	const original = await clew.invoke(CH.HISTORY_READ, { path: BACKDATED_NOTE, id: snap.id });
	await clew.invoke(CH.HISTORY_RESTORE, { path: BACKDATED_NOTE, id: snap.id });
	await native.flush();
	assert.equal(fs.readFileSync(path.join(vaultDir, BACKDATED_NOTE), 'utf8'), original, 'restored on disk');
	const listed = await clew.invoke(CH.HISTORY_LIST, { path: BACKDATED_NOTE });
	assert.equal(listed.length, 2, 'the displaced edit was snapshotted despite the interval (force)');
	assert.match(await clew.invoke(CH.HISTORY_READ, { path: BACKDATED_NOTE, id: listed[0].id }), /Edited on iOS/);
	await assert.rejects(() => clew.invoke(CH.HISTORY_READ, { path: BACKDATED_NOTE, id: '../../Welcome.md' }),
		/Not a snapshot id/);
});

test('history: a rename carries the snapshots along', async () => {
	const moved = 'Projects/Colosseum Notes.md';
	await clew.invoke(CH.FS_RENAME, { path: BACKDATED_NOTE, newPath: moved });
	await native.flush();
	assert.ok(!fs.existsSync(historyDir(BACKDATED_NOTE)), 'old history directory gone');
	assert.equal(fs.readdirSync(historyDir(moved)).length, 2, 'both snapshots under the new name');
	assert.equal((await clew.invoke(CH.HISTORY_LIST, { path: moved })).length, 2);
});

test('history: pruning removes old snapshots from disk, never the newest', async () => {
	const rel = 'Projects/Colosseum Notes.md';
	await clew.invoke(CH.VAULT_SETTINGS_SET, { key: 'history', value: { minIntervalMinutes: 0, maxVersions: 2 } });
	for (const n of [1, 2, 3]) {
		await clew.invoke(CH.NOTE_WRITE, { path: rel, content: `version ${n}\n` });
	}
	await native.flush();
	assert.equal(fs.readdirSync(historyDir(rel)).length, 2, 'count cap enforced on disk');
	// Three saves inside one second share a stamp and differ by counter;
	// since upstream 0d17da7 a new snapshot takes the counter after the
	// highest, so the listing (newest first) tracks recency within the
	// second too.
	const listed = await clew.invoke(CH.HISTORY_LIST, { path: rel });
	const survivors = await Promise.all(listed.map((s) => clew.invoke(CH.HISTORY_READ, { path: rel, id: s.id })));
	assert.deepEqual(survivors, ['version 2\n', 'version 1\n'], 'the two most recent pre-images, newest first; the rest pruned');
	const removes = fakeBridge.calls.filter(([m]) => m === 'remove');
	assert.ok(removes.length >= 3, `pruning reached the bridge (${removes.length} removes)`);
	assert.ok(removes.every(([, p]) => p.rel.startsWith('.clew/history/')), 'only ever history paths');
});

test('history: false in vault-settings disables snapshots', async () => {
	const rel = 'Projects/Colosseum Notes.md';
	await clew.invoke(CH.VAULT_SETTINGS_SET, { key: 'history', value: false });
	const before = fs.readdirSync(historyDir(rel));
	await clew.invoke(CH.NOTE_WRITE, { path: rel, content: 'version 4\n' });
	await native.flush();
	assert.deepEqual(fs.readdirSync(historyDir(rel)), before, 'nothing new on disk');
	assert.equal(fs.readFileSync(path.join(vaultDir, rel), 'utf8'), 'version 4\n', 'the write itself still landed');
});

// ---- upstream 0.10: the office surfaces, without the office engine -------

test('office: the engine reports not installed and every office channel answers', async () => {
	const status = await clew.invoke(CH.OFFICE_ENGINE_STATUS);
	assert.equal(status.installed, false);
	assert.equal(status.downloading, false);
	assert.equal(status.soffice, false, 'no desktop LibreOffice rung either');
	await assert.rejects(() => clew.invoke(CH.OFFICE_ENGINE_DOWNLOAD), /not available on iOS/);
	await assert.rejects(() => clew.invoke(CH.OFFICE_WRITE, { path: 'Doc.docx', bytes: new Uint8Array(1) }),
		/read-only on iOS/);
	assert.deepEqual(await clew.invoke(CH.OFFICE_SLOT_ACQUIRE, { tabId: 't1', path: 'Doc.docx' }),
		{ ok: false, path: null });
	assert.equal(await clew.invoke(CH.CONFIRM_DISCARD, { message: 'Unsaved changes' }), 'cancel');
});

test('office: open-externally is Quick Look and thumbnails come from the bridge, both narrow', async () => {
	// A document that arrived from outside (Files app): the rescan diff
	// carries binaries as size-only stubs, exactly as the device does.
	fs.writeFileSync(path.join(vaultDir, 'Attachments', 'Memo.docx'), 'not really a docx');
	native.externalDiff({ changed: { 'Attachments/Memo.docx': { size: 17, mtimeMs: Date.now() } }, removed: [] });
	await clew.invoke(CH.OFFICE_OPEN_EXTERNAL, { path: 'Attachments/Memo.docx' });
	await settle();
	assert.ok(fakeBridge.calls.some(([m, p]) => m === 'quickLook' && p.rel === 'Attachments/Memo.docx'),
		'Quick Look was asked for the document');
	await assert.rejects(() => clew.invoke(CH.OFFICE_OPEN_EXTERNAL, { path: 'Welcome.md' }), /Not an office document/);
	await assert.rejects(() => clew.invoke(CH.OFFICE_THUMBNAIL, { path: '../Escape.docx' }), /Bad office path/);
	assert.deepEqual(await clew.invoke(CH.OFFICE_THUMBNAIL, { path: 'Attachments/Nope.docx' }),
		{ ok: false, reason: 'missing document' }, 'never asks native for a file the mirror lacks');
	const thumb = await clew.invoke(CH.OFFICE_THUMBNAIL, { path: 'Attachments/Memo.docx' });
	assert.equal(thumb.ok, false);
	assert.match(thumb.reason, /Quick Look/, "the bridge's answer passes through");
	assert.ok(fakeBridge.calls.some(([m, p]) => m === 'officeThumbnail' && p.rel === 'Attachments/Memo.docx'));
});

// Last: these swap the open vault.
test('first-run: create-vault and open-demo go through the bridge and open the result', async () => {
	const created = await clew.invoke(CH.VAULT_CREATE_DIALOG);
	assert.equal(created.name, 'My Vault');
	assert.ok(fs.existsSync(created.path), 'the folder exists on disk');
	const demo = await clew.invoke(CH.VAULT_OPEN_DEMO);
	assert.equal(demo.path, vaultDir);
	assert.equal(demo.name, path.basename(vaultDir));
});

test('demo vault: what its update did as it opened is said once, in desktop\'s words; an opening that did nothing says nothing', async () => {
	const notices = [];
	const off = clew.on('clew:ev-notice', (p) => notices.push(p));
	// Away to another vault and back: each return is an opening.
	const away = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-away-'));
	await clew.invoke('clew:vault-open-path', { path: away });
	fakeDemoSync = { added: ['Books/Signals/Signals.md', 'Books/Signals/Deception.md', 'Apps/Ticker/live.js'], updated: ['Apps/Ticker/app.js'] };
	try { await clew.invoke('clew:vault-open-path', { path: vaultDir }); } finally { fakeDemoSync = null; }
	await new Promise((resolve) => setTimeout(resolve, 1700));
	await clew.invoke('clew:vault-open-path', { path: away });
	await clew.invoke('clew:vault-open-path', { path: vaultDir });
	await new Promise((resolve) => setTimeout(resolve, 1700));
	fs.rmSync(away, { recursive: true, force: true });
	off();
	assert.deepEqual(notices, [{
		text: 'The demo vault is up to date with this version of Clew: added Books/Signals/Signals, Books/Signals/Deception, Apps/Ticker; updated Apps/Ticker. Notes you changed were left as they are.',
		ms: 12000,
	}]);
});

// ---- 0.11: global plugins, open externally ----------------------------------

test('global plugins: discovered beside the vault\'s own, shadowed by it, enabled per vault; reveal goes through the bridge', async () => {
	await clew.invoke('clew:vault-open-path', { path: vaultDir });
	const { plugins, enabled, globalDir: dir } = await clew.invoke('clew:plugins-list');
	const byId = Object.fromEntries(plugins.map((p) => [p.id, p]));
	assert.equal(byId['hello-global']?.scope, 'global', 'the global plugin is listed, and says so');
	assert.equal(byId['hello-global'].dir, '/global-plugins/hello-global', 'its dir is the mirror root, where plugins.js resolves surfaces');
	assert.equal(byId.header?.scope, 'vault', 'a vault plugin shadows a global one of the same id');
	assert.equal(plugins.filter((p) => p.id === 'header').length, 1, 'one id is one plugin');
	assert.ok(!enabled.includes('hello-global'), 'installing globally does not enable');
	assert.equal(dir, globalDir, 'the device path of the folder, for the settings row');
	const mark = fakeBridge.calls.length;
	assert.equal(await clew.invoke('clew:plugins-reveal-global'), globalDir);
	assert.ok(fakeBridge.calls.slice(mark).some(([m]) => m === 'revealGlobalPlugins'), 'reveal is the bridge\'s (the Files app)');
});

test('open externally: planOpen over the mirror, then Quick Look; refusals by name, by place and by kind', async () => {
	await clew.invoke('clew:vault-open-path', { path: vaultDir });
	const mark = fakeBridge.calls.length;
	assert.deepEqual(await clew.invoke('clew:shell-open-path', { path: 'Attachments/Paper.pdf' }), { ok: true });
	assert.ok(fakeBridge.calls.slice(mark).some(([m, p]) => m === 'quickLook' && p.rel === 'Attachments/Paper.pdf'),
		'a vault file opens in Quick Look — the iOS default app');
	const exe = await clew.invoke('clew:shell-open-path', { path: '.clew/plugins/word-count/app.js' });
	assert.equal(exe.ok, false);
	assert.match(exe.reason, /\.js/, 'executables are refused by name (upstream open-file.js)');
	const missing = await clew.invoke('clew:shell-open-path', { path: 'Nope.pdf' });
	assert.equal(missing.ok, false);
	assert.match(missing.reason, /Not found/);
	assert.equal((await clew.invoke('clew:shell-open-path', { path: '../outside.pdf' })).ok, false, 'clamped inside the vault');
	const folder = await clew.invoke('clew:shell-open-path', { path: 'Attachments' });
	assert.equal(folder.ok, false);
	assert.match(folder.reason, /Folders/, 'a folder has no viewer here');
	// file:// links: inside the open vault they are that vault file; anywhere
	// else is unreachable from the sandbox and says so.
	assert.deepEqual(await clew.invoke('clew:shell-open-path', { url: 'file://' + path.join(vaultDir, 'Attachments/Paper.pdf') }), { ok: true });
	const outside = await clew.invoke('clew:shell-open-path', { url: 'file:///etc/hosts' });
	assert.equal(outside.ok, false);
	assert.match(outside.reason, /inside the open vault/);
	assert.equal((await clew.invoke('clew:shell-open-path', { url: 'https://example.com/x.pdf' })).ok, false, 'not a file:// link');
	const quickLooks = fakeBridge.calls.slice(mark).filter(([m]) => m === 'quickLook').length;
	assert.equal(quickLooks, 2, 'exactly the two permitted opens reached the bridge');
});

test('the export host (UPSTREAM-LATEX-EXPORT-PLAN.md L1, L2): one LaTeX build over the vault as the render worker sees it, under the vault\'s own config, on desktop\'s decisions; native runs it', async () => {
	// A `<base>-figures/` folder at the output's place (a desktop export,
	// synced): never in the worker's vfs.
	fs.mkdirSync(path.join(vaultDir, 'Links and Embeds-figures'), { recursive: true });
	fs.writeFileSync(path.join(vaultDir, 'Links and Embeds-figures', 'stale.md'), 'stale');
	await clew.invoke('clew:vault-open-path', { path: vaultDir });
	const rel = 'Guide/Links and Embeds.md';
	const job = await services.exportHost.job(rel);
	assert.equal(job.base, 'Links and Embeds');
	assert.equal(job.build.file, `/vault/${rel}`);
	assert.deepEqual(job.build.options, {
		to: 'latex', output: '/vault/Links and Embeds.tex', normalSyntax: false, bibliography: [],
		cacheDir: '/export/cache', copyFigures: true, figureEngine: 'wasm', mpTikzDist: '/export/mptikz',
	}, 'at the vault\'s root, figures copied beside it, drawn by mp-tikz-wasm alone (export-config.js#noteExportOptions)');
	assert.deepEqual(job.build.latexStyle, { locale: Intl.DateTimeFormat().resolvedOptions().locale, platform: 'ios' },
		'Clew\'s style by default (latexStyleWanted), for a platform with no emoji face');
	assert.equal(job.build.biblify, null, 'no vault bibliography, no Biblify');
	assert.equal(typeof job.init.files[`/vault/${rel}`]?.data, 'string', 'the note is in the snapshot');
	assert.equal(typeof job.init.files['/engine/default-template.tex.mustache'], 'string', 'and the LaTeX template');
	assert.ok(!Object.keys(job.init.files).some((p) => p.startsWith('/vault/.clew/')), 'nothing of .clew: not the preview\'s generated config, nor plugin code');
	assert.ok(!Object.keys(job.init.files).some((p) => p.startsWith('/vault/Links and Embeds-figures/')), 'nor the vault\'s own folder at the figures\' place');
	assert.equal(job.init.env.CLEW_VAULT_ROOT, '/vault');
	const trusted = services.renderService.access.trusted === true;
	if (trusted) {
		assert.equal(job.init.cwd, '/vault/Guide', 'a trusted vault exports from the note\'s folder, as desktop');
	} else {
		assert.equal(job.init.cwd, '/export/restricted');
		assert.deepEqual(JSON.parse(job.init.files['/export/restricted/.jmarkdown/config.json']), { 'Run note code': false });
	}
	await assert.rejects(services.exportHost.job(rel, 'html'), /not an export the export host makes/);
	await assert.rejects(services.exportHost.job('../outside.md'), /not a note in this vault/);

	// The settings the job reads: the style off, the vault's bibliography on.
	await clew.invoke('clew:settings-set', { key: 'latexExportStyle', value: 'none' });
	await clew.invoke('clew:vault-settings-set', { key: 'bibliography', value: 'Features/refs.bib' });
	const job2 = await services.exportHost.job(rel);
	assert.equal(job2.build.latexStyle, null, '`none`: the user\'s jmarkdown configuration only');
	assert.deepEqual(job2.build.options.bibliography, ['/vault/Features/refs.bib'], 'the vault\'s bibliography, for this build');
	assert.deepEqual(job2.build.biblify, { bibliography: '/vault/Features/refs.bib', resolve: true }, 'vaultBiblify\'s object, for configureExportBuild');
	await clew.invoke('clew:settings-set', { key: 'latexExportStyle', value: 'clew' });

	const mark = fakeBridge.calls.length;
	const answer = await services.exportHost.run(rel);
	const [, params] = fakeBridge.calls.slice(mark).find(([m]) => m === 'exportRun') ?? [];
	assert.equal(typeof params?.job, 'string', 'the job goes to native as one string');
	assert.deepEqual(JSON.parse(params.job).build, (await services.exportHost.job(rel)).build);
	assert.equal(answer.folder, `clew-export-${'a'.repeat(32)}`);
	await services.exportHost.discard(answer.folder);
	assert.deepEqual(fakeBridge.calls.at(-1), ['exportDiscard', { folder: answer.folder }]);

	// "Export as LaTeX" (L2): the build, then the share of what its .tex names
	// and the vault has, decided here from the mirror.
	fakeExportTex = [
		'\\documentclass{article}',
		'\\includegraphics[max width=\\linewidth]{Attachments/Paper.pdf}',
		'\\includegraphics{Links and Embeds-figures/MetaPost/f-1.pdf}',
		'\\includegraphics{../outside.png}',
		'\\includegraphics{Attachments/nothere.png}',
		'% \\includegraphics{Attachments/commented.png}',
		'\\includegraphics{.clew/vault-settings.json}',
		'\\includegraphics{Welcome.md}',
		'\\bibliography{refs}',
	].join('\n');
	const shareMark = fakeBridge.calls.length;
	const result = await clew.invoke('clew:export-note', { path: rel, format: 'latex' });
	const calls = fakeBridge.calls.slice(shareMark).map(([m]) => m);
	assert.deepEqual(calls.filter((m) => m.startsWith('export')), ['exportRun', 'exportShare'], 'run, then share; the folder goes with the sheet');
	const [, share] = fakeBridge.calls.slice(shareMark).find(([m]) => m === 'exportShare');
	assert.deepEqual(share, {
		folder: `clew-export-${'a'.repeat(32)}`, name: 'Links and Embeds', output: 'X.tex',
		include: ['Attachments/Paper.pdf'], bibs: [{ rel: 'Features/refs.bib', as: 'refs.bib' }],
	}, 'the vault file it names, at its path; the vault\'s bibliography beside it; never its own figures, a path out, a comment, a hidden file or a note');
	assert.equal(result.shared, true);
	assert.equal(result.output, 'Links and Embeds.zip');
	assert.deepEqual(result.warnings, [
		'code: one warning',
		'mermaid: "sequenceDiagram" left out of the LaTeX — Mermaid diagrams are left out of LaTeX exports on the iPad, which cannot run the program that draws them for print; reading view still shows them.',
		'Attachments/nothere.png is named by the .tex but is not in this vault, so the share does not carry it',
		'.clew/vault-settings.json is named by the .tex but is in a hidden folder or is a hidden file, so the share does not carry it',
		'Welcome.md is named by the .tex but is not an image TeX can typeset (PDF, PNG, JPEG or EPS), so the share does not carry it',
	], 'the build\'s warnings, what the share lacks, and what it will not carry');

	// A share that fails leaves no folder.
	fakeShareFails = true;
	await assert.rejects(clew.invoke('clew:export-note', { path: rel, format: 'latex' }), /the zip could not be made/);
	assert.deepEqual(fakeBridge.calls.at(-1), ['exportDiscard', { folder: `clew-export-${'a'.repeat(32)}` }]);
	fakeShareFails = false;
	fakeExportTex = null;
	await clew.invoke('clew:vault-settings-set', { key: 'bibliography', value: '' });
	fs.rmSync(path.join(vaultDir, 'Links and Embeds-figures'), { recursive: true, force: true });

	// PDF via LaTeX (§4): the same build, typeset in the host; only the PDF shared.
	const pdfMark = fakeBridge.calls.length;
	const pdf = await clew.invoke('clew:export-note', { path: rel, format: 'pdf' });
	const pdfCalls = fakeBridge.calls.slice(pdfMark).filter(([m]) => m.startsWith('export'));
	assert.deepEqual(pdfCalls.map(([m]) => m), ['exportRun', 'exportShare']);
	const pdfJob = JSON.parse(pdfCalls[0][1].job);
	assert.equal(pdfJob.build.pdf, true, 'the worker typesets');
	assert.deepEqual(pdfJob.build.bibFiles, [], 'what TeX may be given as a bibliography (none named here)');
	assert.deepEqual(pdfCalls[1][1], { folder: `clew-export-${'a'.repeat(32)}`, name: 'Links and Embeds', output: 'X.pdf', include: [], bibs: [] },
		'the PDF alone: nothing of the vault beside it');
	assert.equal(pdf.output, 'Links and Embeds.pdf');
	await assert.rejects(clew.invoke('clew:export-note', { path: rel, format: 'docx' }), /not available on iOS/);
	await assert.rejects(clew.invoke('clew:export-note', { path: '../outside.md', format: 'latex' }), /escapes/i);
});

test('export as PDF (reading view): the bridge prints this session\'s own preview document with upstream\'s ready probe', async () => {
	await clew.invoke('clew:vault-open-path', { path: vaultDir });
	await clew.invoke('clew:settings-set', { key: 'printPaperSize', value: 'letter' });
	const mark = fakeBridge.calls.length;
	const result = await clew.invoke('clew:export-note', { path: 'Guide/Links and Embeds.md', format: 'print-pdf' });
	assert.deepEqual(result, { shared: true });
	const [, params] = fakeBridge.calls.slice(mark).find(([m]) => m === 'printPdf') ?? [];
	assert.ok(params, 'the bridge was asked to print');
	assert.equal(params.url, `clew-preview://vault/${fakeSession.sessionId}/Guide/Links%20and%20Embeds.md.html`, 'the same document the reading pane shows, under this session\'s sid');
	assert.equal(params.name, 'Links and Embeds.pdf');
	assert.equal(params.paperSize, 'letter', 'the printPaperSize setting, as upstream');
	assert.match(params.arm, /__clewPrintReady = true/, 'upstream\'s arm script');
	assert.match(params.probe, /__clewFiguresPending/, 'upstream\'s probe waits for figures too');
	assert.match(params.lightTheme, /theme: 'light'/, 'prints light whatever the app wears');
	assert.match(params.lightTheme, /paragraphs: 'spaced'/, 'paragraphs as reading view sets them: spaced by default');
	await clew.invoke('clew:settings-set', { key: 'readingParagraphs', value: 'indented' });
	await clew.invoke('clew:export-note', { path: 'Guide/Links and Embeds.md', format: 'print-pdf' });
	assert.match(fakeBridge.calls.at(-1)[1].lightTheme, /paragraphs: 'indented'/, 'book style when the setting says so (main/print-pdf.js)');
	await clew.invoke('clew:settings-set', { key: 'readingParagraphs', value: 'spaced' });
	await clew.invoke('clew:settings-set', { key: 'printPaperSize', value: 'nonsense' });
	await clew.invoke('clew:export-note', { path: 'Guide/Links and Embeds.md', format: 'print-pdf' });
	assert.equal(fakeBridge.calls.at(-1)[1].paperSize, 'a4', 'an unknown paper size falls back to A4');
	await assert.rejects(clew.invoke('clew:export-note', { path: '../outside.md', format: 'print-pdf' }), /escapes/i);
});

test('export as HTML: the drawn page, snapshotted from this session\'s own preview document; a page still carrying a script or an internal path is not shared', async () => {
	await clew.invoke('clew:vault-open-path', { path: vaultDir });
	const mark = fakeBridge.calls.length;
	const result = await clew.invoke('clew:export-note', { path: 'Guide/Links and Embeds.md', format: 'html' });
	assert.equal(result.shared, true);
	assert.equal(result.stats.bytes, 90, 'the snapshot\'s own account comes back');
	const calls = fakeBridge.calls.slice(mark);
	const [, snap] = calls.find(([m]) => m === 'snapshotHtml') ?? [];
	assert.ok(snap, 'the bridge was asked for a snapshot');
	assert.equal(snap.url, `clew-preview://vault/${fakeSession.sessionId}/Guide/Links%20and%20Embeds.md.html`, 'the document reading view shows');
	assert.match(snap.probe, /__clewFiguresPending/, 'settled as the PDF is: figures typeset first');
	assert.match(snap.lightTheme, /theme: 'light', paragraphs: 'spaced'/, 'its paragraphs as reading view sets them');
	assert.match(snap.script, /script-src 'none'/, 'html-share.js\'s script');
	assert.equal(snap.maxImage, 2 * 1024 * 1024);
	assert.equal(snap.maxTotal, 10 * 1024 * 1024);
	const [, share] = calls.find(([m]) => m === 'shareText') ?? [];
	assert.equal(share.name, 'Links and Embeds.html');
	assert.match(share.text, /<p>drawn<\/p>/, 'what is shared is the snapshot, not the engine\'s HTML');
	// The shim's own check, after the page's: nothing internal leaves.
	for (const [html, named] of [
		['<!DOCTYPE html><html><body><img src="clew-preview://vault/x/y.png"></body></html>', /a clew-preview: URL/],
		[`<!DOCTYPE html><html><body><img src="/${fakeSession.sessionId}/Attachments/x.png"></body></html>`, /the session id/],
		['<!DOCTYPE html><html><body><script>1</script></body></html>', /a script/],
		[`<!DOCTYPE html><html><body><p title="${vaultDir}/x.md">x</p></body></html>`, /the vault's path on this device/],
	]) {
		fakeSnapshot = { html, stats: {} };
		const before = fakeBridge.calls.length;
		await assert.rejects(clew.invoke('clew:export-note', { path: 'Guide/Links and Embeds.md', format: 'html' }), named);
		assert.ok(!fakeBridge.calls.slice(before).some(([m]) => m === 'shareText'), 'and nothing was shared');
	}
	fakeSnapshot = { html: '', stats: {} };
	await assert.rejects(clew.invoke('clew:export-note', { path: 'Guide/Links and Embeds.md', format: 'html' }), /could not be made/);
	fakeSnapshot = null;
	await assert.rejects(clew.invoke('clew:export-note', { path: '../outside.md', format: 'html' }), /escapes/i);
});

test('font=note: the bridge\'s face map reaches EVERY engine worker\'s env, the first standby included', async () => {
	assert.ok(workerInits.length > 0, 'workers were spawned');
	for (const init of workerInits) {
		const map = JSON.parse(init.env.CLEW_NOTE_FONTS || 'null');
		assert.deepEqual(map, {
			Regular: 'NoteFont-Regular.ttf', Bold: 'NoteFont-Bold.ttf',
			Italic: 'NoteFont-Italic.ttf', BoldItalic: 'NoteFont-BoldItalic.ttf',
		}, 'the file names the scheme handler serves, as figures.js#noteFontFaces reads them');
	}
	assert.ok(fakeBridge.calls.some(([m]) => m === 'noteFonts'), 'asked the bridge once');
	assert.equal(fakeBridge.calls.filter(([m]) => m === 'noteFonts').length, 1, 'built once, not per vault open');
});

// ---- the live-edit sync: exclusion lists, citations as objects, the shell,
// TeX fragments (UPSTREAM-LIVE-EDIT-PLAN.md §1, §2.8–2.9) ------------------

test('BIB_ENTRIES: upstream\'s object shape — the .bib each entry came from, and where its file field points', async () => {
	// A second .bib, written mid-session so the mirror and the disk both
	// carry it: one entry whose PDF is in the vault (Attachments/Paper.pdf,
	// planted in before()), one whose relative path exists nowhere, one
	// absolute — which on iOS is outside the sandbox by definition.
	await clew.invoke(CH.NOTE_WRITE, { path: 'Features/more.bib', content: [
		'@article{withpdf, title={Has a PDF}, author={A. Uthor}, year={2020},',
		'  file={:Attachments/Paper.pdf:PDF}}',
		'@article{missing, title={Gone}, author={B. Uthor}, year={2021}, file={papers/gone.pdf}}',
		'@article{outside, title={Elsewhere}, author={C. Uthor}, year={2022}, file={/Users/someone/Zotero/x.pdf}}',
		'@article{nofile, title={No file at all}, author={D. Uthor}, year={2023}}',
	].join('\n') + '\n' });
	const entries = await clew.invoke(CH.BIB_ENTRIES);
	const byKey = Object.fromEntries(entries.map((e) => [e.key, e]));
	assert.ok(byKey.alexander2023, 'the demo vault\'s refs.bib is still scanned');
	assert.equal(byKey.alexander2023.bib, 'Features/refs.bib', '`bib` is the .bib\'s vault path');
	assert.equal(byKey.withpdf.bib, 'Features/more.bib');
	// The old `file: <bib rel>` key is GONE: `file` is now the raw BibTeX field.
	assert.equal(byKey.alexander2023.file, '', 'no file field → empty string, never the .bib path');
	assert.deepEqual(byKey.withpdf.pdf, { path: 'Attachments/Paper.pdf', inVault: true, exists: true },
		'resolved against the vault root, vault-relative, found');
	assert.deepEqual(byKey.missing.pdf, { path: 'Features/papers/gone.pdf', inVault: true, exists: false },
		'the .bib\'s own folder is the first candidate for a relative path');
	assert.deepEqual(byKey.outside.pdf, { path: '/Users/someone/Zotero/x.pdf', inVault: false, exists: false },
		'an absolute path is reported as upstream would; nothing outside the sandbox exists here');
	assert.equal(byKey.nofile.pdf, null);
});

test('exclusion lists: `unindexed` keeps a folder in the tree but out of the index and the .bib scan', async () => {
	const before = await clew.invoke(CH.INDEX_GET);
	assert.ok(before.notes['Features/Diagrams.md'], 'Features is indexed to begin with');
	assert.ok((await clew.invoke(CH.BIB_ENTRIES)).some((e) => e.bib === 'Features/refs.bib'));

	await clew.invoke(CH.VAULT_SETTINGS_SET, { key: 'unindexed', value: ['Features'] });
	await settle();
	const tree = await clew.invoke(CH.VAULT_TREE);
	assert.ok(tree.some((e) => e.name === 'Features'), 'still listed — that is the difference from hidden');
	const index = await clew.invoke(CH.INDEX_GET);
	assert.ok(!Object.keys(index.notes).some((p) => p.startsWith('Features/')), 'no Features note in the index');
	assert.ok(!(await clew.invoke(CH.BIB_ENTRIES)).some((e) => e.bib.startsWith('Features/')),
		'a .bib inside an unindexed folder is that library\'s, not this vault\'s');
	// On disk, in vault-settings.json, the way desktop would read it.
	await native.flush();
	const saved = JSON.parse(fs.readFileSync(path.join(vaultDir, '.clew', 'vault-settings.json'), 'utf8'));
	assert.deepEqual(saved.unindexed, ['Features']);

	await clew.invoke(CH.VAULT_SETTINGS_SET, { key: 'unindexed', value: [] });
	await settle();
	assert.ok((await clew.invoke(CH.INDEX_GET)).notes['Features/Diagrams.md'], 'back in the index once admitted');
});

test('exclusion lists: `hidden` removes a folder from the tree, and the tree event fires', async () => {
	let trees = 0;
	const off = clew.on('clew:ev-tree-changed', () => { trees++; });
	await clew.invoke(CH.VAULT_SETTINGS_SET, { key: 'hidden', value: ['Projects', '**/Templates'] });
	await settle();
	const tree = await clew.invoke(CH.VAULT_TREE);
	const names = tree.map((e) => e.name);
	assert.ok(!names.includes('Projects'), 'hidden: not there at all');
	assert.ok(!names.includes('Templates'), 'a `**/` pattern matches at the root too');
	assert.ok(names.includes('Guide'));
	assert.ok(trees >= 1, 'reloadExcludes pushed a fresh tree');
	assert.ok(!(await clew.invoke(CH.INDEX_GET)).notes['Projects/Clew Design.md'], 'hidden implies unindexed');
	// The built-in rules hold regardless of the lists.
	assert.ok(!names.includes('.clew') && !names.includes('.obsidian'));
	off();
	await clew.invoke(CH.VAULT_SETTINGS_SET, { key: 'hidden', value: [] });
	await settle();
	assert.ok((await clew.invoke(CH.VAULT_TREE)).some((e) => e.name === 'Projects'));
});

test('the shell panel answers with upstream\'s refusal shapes and never throws', async () => {
	assert.deepEqual(await clew.invoke('clew:shell-open'), { ok: false, error: 'A shell is not available on iOS' });
	assert.deepEqual(await clew.invoke('clew:shell-write', { data: 'ls\n' }), { ok: false });
	assert.deepEqual(await clew.invoke('clew:shell-resize', { cols: 80, rows: 24 }), { ok: false });
	assert.deepEqual(await clew.invoke('clew:shell-close'), { ok: false });
});

test('WORKSPACE_LOAD forces a desktop-saved open shell panel closed, keeping its height', async () => {
	await clew.invoke(CH.WORKSPACE_SAVE, { layout: { probe: 2 }, shell: { open: true, height: 300 } });
	const loaded = await clew.invoke(CH.WORKSPACE_LOAD);
	assert.deepEqual(loaded.shell, { open: false, height: 300 });
	assert.deepEqual(loaded.layout, { probe: 2 }, 'nothing else is touched');
	// A workspace without a shell key at all (pre-shell desktop, or fresh)
	// passes through unchanged.
	await clew.invoke(CH.WORKSPACE_SAVE, { layout: { probe: 3 } });
	assert.deepEqual(await clew.invoke(CH.WORKSPACE_LOAD), { layout: { probe: 3 } });
});

test('TeX fragments: both scopes reach every engine worker\'s env, and editing either list respawns the standby', async () => {
	const last = () => JSON.parse(workerInits.at(-1).env.CLEW_TEX_FRAGMENTS);
	// The seed vault ships two fragments; the app-level list starts empty.
	assert.deepEqual(last().global, []);
	assert.deepEqual(last().vault.map((f) => f.name), ['math macros', 'diagram colours']);

	const spawns = workerInits.length;
	await clew.invoke('clew:settings-set', { key: 'texFragments', value: [{ name: 'colours', text: '\\usepackage{xcolor}' }] });
	await settle();
	assert.equal(workerInits.length, spawns + 1, 'a global fragment change retires the standby (reconfigure)');
	assert.deepEqual(last().global, [{ name: 'colours', text: '\\usepackage{xcolor}' }]);

	await clew.invoke(CH.VAULT_SETTINGS_SET, { key: 'texFragments', value: [{ name: 'math macros', text: '\\newcommand{\\R}{\\mathbb{R}}' }] });
	await settle();
	assert.equal(workerInits.length, spawns + 2, 'so does a vault fragment change');
	assert.deepEqual(last().vault, [{ name: 'math macros', text: '\\newcommand{\\R}{\\mathbb{R}}' }]);
	assert.deepEqual(last().global, [{ name: 'colours', text: '\\usepackage{xcolor}' }], 'the other scope is untouched');
	await native.flush();
	const saved = JSON.parse(fs.readFileSync(path.join(vaultDir, '.clew', 'vault-settings.json'), 'utf8'));
	assert.equal(saved.texFragments[0].name, 'math macros', 'on disk, where the desktop reads it');
});

test('the iOS settings defaults carry every key upstream defines, with the plan\'s overrides', async () => {
	const all = await clew.invoke('clew:settings-get');
	// Every key upstream's main/settings.js DEFAULTS defines, read from the
	// vendored file itself, so a key added upstream fails here until iOS
	// carries it (callouts and latexEngine arrived this way).
	const upstream = fs.readFileSync(path.join(root, 'vendor/clew/main/settings.js'), 'utf8');
	const block = upstream.slice(upstream.indexOf('const DEFAULTS = {'), upstream.indexOf('\n};', upstream.indexOf('const DEFAULTS = {')));
	const keys = [...block.matchAll(/^\t([a-zA-Z]+):/gm)].map((m) => m[1]);
	assert.ok(keys.length > 20, `read upstream's defaults (${keys.length} keys)`);
	for (const key of keys) assert.ok(key in all, `${key} is defined`);
	assert.equal(all.newTabMode, 'live');
	assert.equal(all.defaultEditMode, 'live');
	assert.equal(all.editorToolbar, 'always');
	assert.equal(all.liveFrameCap, 8);
	assert.equal(all.linkPreview, 'off');
	assert.equal(all.selectionBubble, false);
	assert.equal(all.updateCheck, 'off', 'the App Store updates the iPad');
	// Upstream's own defaults where the plan keeps them.
	assert.equal(all.liveReveal, 'construct');
	assert.equal(all.previewPane, 'on');
	assert.equal(all.sidenotes, 'auto');
	assert.equal(all.slashCommands, true);
});

/** `fn` given upstream's renderer/lib/host.js, with `window.clew` the shim's
 *  own object as install-shim.js installs it. */
async function asHost(fn) {
	const host = await import(path.join(root, 'vendor/clew/renderer/lib/host.js'));
	const had = Object.getOwnPropertyDescriptor(globalThis, 'window');
	globalThis.window = { clew };
	try {
		return fn(host);
	} finally {
		if (had) Object.defineProperty(globalThis, 'window', had);
		else delete globalThis.window;
	}
}

test('window.clew says the host is touch-first and what it lacks, as the renderer reads it (the toolbar\'s Next item; Settings\' pages, Clew-app f4725a4)', async () => {
	assert.equal(clew.host?.touchFirst, true);
	assert.ok(Object.isFrozen(clew.host), 'nothing in the page can turn it off');
	assert.ok(Object.isFrozen(clew.host.lacks), 'nor give the iPad a part it has not');
	// Upstream's own readers (renderer/lib/host.js, Clew-app 7eae0d0 and
	// f4725a4), over the shim's object as install-shim.js installs it.
	const { first, lacks } = await asHost(({ touchFirst, hostLacks, HOST_PARTS }) => ({ first: touchFirst(), lacks: HOST_PARTS.filter(hostLacks) }));
	assert.equal(first, true);
	assert.deepEqual(lacks, ['office', 'shell', 'updates', 'pdf-fonts'], 'every part upstream names: no LibreOffice, terminal, update check or CJK fonts');
});

// ---- live-edit block frames (plan §2.2): keys, sidecars, eviction ----------

test('renderBlock builds a FULL document from a temp note + .source sidecar in the fragments dir, keyed for reuse', async () => {
	const builds = workerBuilds.length;
	const hash = await native.renderBlock('# A block\n\nwith $x$', 'Guide/Editing Notes.md');
	assert.match(hash, /^[0-9a-f]+$/, 'a hex key, safe in a URL');
	assert.equal(await native.blockDocument(hash), '<html>fake</html>', 'served by key while cached');
	assert.equal(workerBuilds.length, builds + 1);
	const build = workerBuilds.at(-1);
	assert.equal(build.options.fragment, false, 'a block is a whole document (template, MathJax config)');
	assert.equal(build.file, `/vault/.clew/cache/fragments/${hash}.md`, 'where vault-model.js#currentFilePath looks');
	assert.equal(build.files[build.file], '# A block\n\nwith $x$');
	assert.equal(build.files[`/vault/.clew/cache/fragments/${hash}.source`], 'Guide/Editing Notes.md',
		'the sidecar that makes Dataview `this` the owning note');
	// Beside the fragment pair, the only .clew content in a snapshot is the
	// engine config and the enabled plugins' engine surfaces (#snapshot).
	assert.ok(!Object.keys(build.files).some((f) => f.startsWith('/vault/.clew/')
		&& !/\/\.clew\/(cache\/fragments|engine|plugins)\//.test(f)), 'nothing else under .clew rides along');
	// Same text, same note: the cached key, no build.
	assert.equal(await native.renderBlock('# A block\n\nwith $x$', 'Guide/Editing Notes.md'), hash);
	assert.equal(workerBuilds.length, builds + 1, 'served from the cache');
	// A different owning note is a different document (Dataview `this` differs).
	assert.notEqual(await native.renderBlock('# A block\n\nwith $x$', 'Welcome.md'), hash);
	// A canvas card of the same text is a fragment, not a document: its own key.
	await native.renderFragment('# A block\n\nwith $x$');
	const frag = workerBuilds.at(-1);
	assert.equal(frag.options.fragment, true);
	assert.ok(!Object.keys(frag.files).some((f) => f.endsWith('.source')), 'no sidecar without a source note');
	assert.notEqual(frag.file, build.file, 'frag and doc keys never collide');
});

test('a dependent block\'s key moves with every file change; an independent one\'s does not', async () => {
	const dependent = await native.renderBlock('![[Welcome]]', 'Inbox.md');
	const plain = await native.renderBlock('just *text*', 'Inbox.md');
	await clew.invoke(CH.NOTE_WRITE, { path: 'Tasks.md', content: '# Tasks\n\n- [ ] one\n' });
	await settle();
	assert.notEqual(await native.renderBlock('![[Welcome]]', 'Inbox.md'), dependent, 'an embed re-renders after any change');
	assert.equal(await native.renderBlock('just *text*', 'Inbox.md'), plain, 'plain text is content-addressed');
	assert.equal(await native.blockDocument(dependent), '<html>fake</html>', 'the old document stays served until evicted');
});

test('a block renders under its note\'s citation keys (upstream 707ed87): header prepended, dependent on the note', async () => {
	// Features/Citations.md's header names refs.bib (relative to Features/).
	const cited = await native.renderBlock('> [!note]\n> As \\citet{lewis1969} argued.\n', 'Features/Citations.md');
	const build = workerBuilds.at(-1);
	const text = build.files[build.file];
	assert.match(text, /^---\n/, 'a fenced header in front of the block');
	assert.match(text, /Bibliography: \/vault\/Features\/refs\.bib/, 'the bibliography path made absolute against the note\'s folder');
	assert.match(text, /\\citet\{lewis1969\}/, 'the block itself follows');
	// No source note, or a note without citation keys: no header.
	await native.renderBlock('> [!note]\n> plain\n', 'Inbox.md');
	assert.doesNotMatch(workerBuilds.at(-1).files[workerBuilds.at(-1).file], /^---\n/, 'nothing to prepend');
	// Dependent: a change to any file moves its key, as for an embed.
	await clew.invoke(CH.NOTE_WRITE, { path: 'Tasks.md', content: '# Tasks\n\n- [ ] two\n' });
	await settle();
	assert.notEqual(await native.renderBlock('> [!note]\n> As \\citet{lewis1969} argued.\n', 'Features/Citations.md'), cited);
});

test('RENDER_HTML answers a note\'s rendered HTML (the References panel\'s note feed); a path outside the vault is refused', async () => {
	const html = await clew.invoke('clew:render-html', { path: 'Welcome.md' });
	assert.equal(typeof html, 'string', 'the rendered document');
	await assert.rejects(clew.invoke('clew:render-html', { path: '../outside.md' }), 'a path escaping the vault');
});

test('a reconfigure retires every block: new keys, old documents gone', async () => {
	const before = await native.renderBlock('reconfigure me', 'Inbox.md');
	await clew.invoke(CH.VAULT_SETTINGS_SET, { key: 'normalSyntax', value: true });
	await settle();
	const after = await native.renderBlock('reconfigure me', 'Inbox.md');
	assert.notEqual(after, before, 'the configuration generation is in the key');
	assert.equal(await native.blockDocument(before), null, 'evicted — the handler answers 404 and the frame POSTs again');
	assert.equal(await native.blockDocument(after), '<html>fake</html>');
	assert.equal(await native.blockDocument('deadbeef'), null);
	await clew.invoke(CH.VAULT_SETTINGS_SET, { key: 'normalSyntax', value: false });
	await settle();
});

test('a block whose source note escapes the vault is refused', async () => {
	await assert.rejects(native.renderBlock('x', '../outside.md'), /escapes vault/);
	// No source note at all is fine (an anonymous block).
	assert.match(await native.renderBlock('anonymous', null), /^[0-9a-f]+$/);
});

// ---- sync #3: the trust guard, web PDFs, new files in the tree -----------

const configOf = (init) => JSON.parse(Object.entries(init.files).find(([k]) => k.endsWith('/.jmarkdown/config.json'))[1]);

test('trust: `Run note code` follows the device\'s trust; SET goes native, re-renders, and says so', async () => {
	// Opened trusted (the fake answers vaultOpen with trusted: true).
	assert.equal(configOf(workerInits.at(-1))['Run note code'], true, 'a trusted vault runs note code');
	assert.deepEqual(await clew.invoke('clew:vault-trust-get'), { trusted: true, decided: true, refused: [], notice: null, prompt: true });
	const changes = [];
	const off = clew.on('clew:ev-vault-trust-changed', (p) => changes.push(p));
	const inits = workerInits.length;
	assert.deepEqual(await clew.invoke('clew:vault-trust-set', { trusted: false }), { trusted: false });
	await settle();
	assert.deepEqual(fakeBridge.calls.findLast(([m]) => m === 'vaultTrustSet'), ['vaultTrustSet', { trusted: false }]);
	assert.deepEqual(changes, [{ trusted: false }]);
	assert.ok(workerInits.length > inits, 'reconfigured: a fresh standby');
	assert.equal(configOf(workerInits.at(-1))['Run note code'], false, 'revoked: the engine refuses note code');
	// A render that meets refused code reports it by name, and GET lists it.
	const refusedEvents = [];
	const offRefused = clew.on('clew:ev-note-code-refused', (p) => refusedEvents.push(p));
	fakeHtml = '<p><span class="jmd-refused" data-jmd-refused="script">…</span><span data-jmd-refused="Math.&quot;x&quot;"></span></p>';
	try {
		await native.renderNote('Guide/Tabbing.md');
		await settle();
	} finally {
		fakeHtml = FAKE_HTML;
	}
	assert.deepEqual(refusedEvents, [{ path: 'Guide/Tabbing.md', names: ['script', 'Math."x"'] }]);
	assert.deepEqual(await clew.invoke('clew:vault-trust-get'), { trusted: false, decided: true, refused: ['script', 'Math."x"'], notice: null, prompt: true });
	// Trust again: refusals forgotten, note code back on.
	assert.deepEqual(await clew.invoke('clew:vault-trust-set', { trusted: true }), { trusted: true });
	await settle();
	assert.equal(configOf(workerInits.at(-1))['Run note code'], true);
	assert.deepEqual(await clew.invoke('clew:vault-trust-get'), { trusted: true, decided: true, refused: [], notice: null, prompt: true });
	off();
	offRefused();
});

test('PDF frames: a note\'s own vault and web PDFs are served as Clew\'s viewer; web ones registered natively first', async () => {
	const sid = native.sessionId;
	fakeHtml = '<body><iframe src="Paper.pdf#page=2" width="600"></iframe>'
		+ '<embed src="https://example.org/papers/a.pdf" type="application/pdf">'
		+ '<object data="ftp://example.org/b.pdf"></object></body>';
	// A note in Attachments/, so the frame's relative target resolves there.
	await clew.invoke(CH.NOTE_WRITE, { path: 'Attachments/Note.md', content: '# x\n' });
	const registrations = fakeBridge.calls.filter(([m]) => m === 'registerRemotePdfs').length;
	let html;
	try {
		html = await native.renderNote('Attachments/Note.md');
	} finally {
		fakeHtml = FAKE_HTML;
	}
	// The vault PDF, relative to the note's folder, at its page, sizes kept.
	const viewer = `/__clew_assets__/clewpdf/pdf-page.html?src=${encodeURIComponent(`/${sid}/Attachments/Paper.pdf`)}&amp;page=2`;
	assert.ok(html.includes(`<iframe width="600" src="${viewer}" allow="fullscreen" data-clew-pdf="Attachments/Paper.pdf"></iframe>`), html);
	// The web PDF: registered with native BEFORE the HTML was answered, and
	// the viewer handed the hash, read-only — never a URL to fetch.
	const calls = fakeBridge.calls.filter(([m]) => m === 'registerRemotePdfs');
	assert.equal(calls.length, registrations + 1);
	assert.deepEqual(calls.at(-1)[1], { urls: ['https://example.org/papers/a.pdf'] });
	const hash = createHash('sha256').update('https://example.org/papers/a.pdf').digest('hex');
	assert.ok(html.includes(encodeURIComponent(`/${sid}/__clew_remote_pdf__/${hash}`)), 'the route by hash');
	assert.ok(html.includes('readonly=1') && html.includes(`data-clew-remote-pdf="${hash}"`));
	// Another scheme is not a web PDF: left exactly as written.
	assert.ok(html.includes('<object data="ftp://example.org/b.pdf"></object>'));
});

test('web PDFs: Open and Save a copy name the HASH; native finds the URL; the copy shows in the tree at once', async () => {
	const hash = createHash('sha256').update('https://example.org/papers/a.pdf').digest('hex');
	assert.deepEqual(await clew.invoke('clew:remote-pdf-open', { key: hash }), { url: 'https://example.org/papers/a.pdf' });
	await assert.rejects(clew.invoke('clew:remote-pdf-open', { key: 'f'.repeat(64) }), /Not a web PDF/);
	let trees = 0;
	const off = clew.on('clew:ev-tree-changed', () => { trees++; });
	const saved = await clew.invoke('clew:remote-pdf-save-copy', { key: hash });
	await settle();
	off();
	assert.deepEqual(saved, { path: 'Attachments/web.pdf' });
	assert.deepEqual(fakeBridge.calls.findLast(([m]) => m === 'saveRemotePdfCopy')[1], { hash, folder: 'Attachments' });
	assert.ok(trees >= 1, 'the explorer learns of the copy now');
	assert.ok((await clew.invoke(CH.VAULT_TREE)).find((e) => e.name === 'Attachments').children.some((c) => c.name === 'web.pdf'));
});

test('PDF thumbnails: upstream pdf-thumbs.js\'s refusals, then Quick Look through the bridge', async () => {
	assert.deepEqual(await clew.invoke('clew:pdf-thumbnail', { path: 'Welcome.md' }), { ok: false, reason: 'not a PDF: Welcome.md' });
	assert.deepEqual(await clew.invoke('clew:pdf-thumbnail', { path: 'Missing.pdf' }), { ok: false, reason: 'missing PDF' });
	assert.equal((await clew.invoke('clew:pdf-thumbnail', { path: '../x.pdf' })).ok, false);
	assert.deepEqual(await clew.invoke('clew:pdf-thumbnail', { path: 'Attachments/Paper.pdf' }),
		{ ok: true, path: '.clew/cache/pdf-thumbs/Attachments/Paper.pdf.png', stamp: 1 });
});

test('new files Clew writes show in the tree at once (Clew-app 5077207): a note write that creates, and clewdata.json', async () => {
	let trees = 0;
	const off = clew.on('clew:ev-tree-changed', () => { trees++; });
	await clew.invoke(CH.NOTE_WRITE, { path: 'Brand New.md', content: 'hello\n' });
	await settle();
	assert.equal(trees, 1, 'a write that creates the note refreshes the tree');
	await clew.invoke(CH.NOTE_WRITE, { path: 'Brand New.md', content: 'hello again\n' });
	await settle();
	assert.equal(trees, 1, 'an ordinary save does not');
	services.kvStore.onCreated();
	await settle();
	assert.equal(trees, 2, 'the kv store\'s first clewdata.json refreshes it too');
	off();
});

// ---- sync to 03bb33a: custom callouts, a .bib edit -----------------------

const configOf5 = (init) => JSON.parse(Object.entries(init.files).find(([k]) => k.endsWith('/.jmarkdown/config.json'))[1]);

test('custom callouts: resolved from both scopes, CLEW_CALLOUTS reaches the worker, the icon table only when needed', async () => {
	assert.deepEqual(await clew.invoke('clew:callouts-resolved'), { custom: {}, problems: [] });
	assert.equal(iconLoads, 0, 'no definitions: the icon table is never fetched');
	assert.equal(workerInits.at(-1).env.CLEW_CALLOUTS, '');
	assert.ok(!configOf5(workerInits.at(-1)).Extensions.some((e) => /callouts\.js/.test(e)), 'callouts are the engine\'s');
	const changes = [];
	const off = clew.on('clew:ev-callouts-changed', () => changes.push(1));
	const inits = workerInits.length;
	await clew.invoke('clew:settings-set', { key: 'callouts', value: [{ name: 'idea', icon: 'star', color: '#123456', title: 'Idea' }] });
	await settle();
	assert.equal(changes.length, 1, 'the editor is told');
	assert.ok(workerInits.length > inits, 'reconfigured: a fresh standby');
	const env = JSON.parse(workerInits.at(-1).env.CLEW_CALLOUTS);
	assert.equal(env.idea.label, 'Idea');
	assert.equal(env.idea.color, '#123456');
	assert.deepEqual(env.idea.icon, FAKE_ICONS.icons['solid:star'], 'only the icon paths it uses');
	assert.equal(iconLoads, 1);
	// The vault's own list merges in, and a bad entry is a problem by name.
	await clew.invoke('clew:vault-settings-set', { key: 'callouts', value: [{ name: 'quote2', aliases: ['q2'] }, { name: 'bad', icon: 'nope' }] });
	await settle();
	assert.equal(changes.length, 2);
	const resolved = await clew.invoke('clew:callouts-resolved');
	assert.ok(resolved.custom.idea && resolved.custom.quote2, 'both scopes');
	assert.ok(resolved.problems.some((p) => p.name === 'bad' && /icon/.test(p.reason)));
	assert.ok(JSON.parse(workerInits.at(-1).env.CLEW_CALLOUTS).quote2);
	// The picker's previews: only the names asked for, by their table key.
	const icons = await clew.invoke('clew:callout-icons', { names: ['star', 'nope'] });
	assert.deepEqual(Object.keys(icons.icons), ['star']);
	assert.equal(icons.icons.star.key, 'solid:star');
	assert.equal((await clew.invoke('clew:callout-icons')).version, 'test', 'whole for the picker');
	assert.equal(iconLoads, 1, 'fetched once');
	// Back to none.
	await clew.invoke('clew:settings-set', { key: 'callouts', value: [] });
	await clew.invoke('clew:vault-settings-set', { key: 'callouts', value: [] });
	await settle();
	assert.equal(workerInits.at(-1).env.CLEW_CALLOUTS, '');
	off();
});

test('reading mode follows a .bib edit (Clew-app a1d8de0): only the notes citing it re-render', async () => {
	await clew.invoke('clew:vault-settings-set', { key: 'bibliography', value: 'Sync5/refs.bib' });
	await clew.invoke(CH.NOTE_WRITE, { path: 'Sync5/refs.bib', content: '@book{lewis1969, title={Convention}, year={1969}}\n' });
	await clew.invoke(CH.NOTE_WRITE, { path: 'Sync5/Cites.md', content: 'As \\cite{lewis1969} argued.\n' });
	await clew.invoke(CH.NOTE_WRITE, { path: 'Sync5/Plain.md', content: 'No citations here.\n' });
	await clew.invoke('clew:render-subscribe', { path: 'Sync5/Cites.md' });
	await clew.invoke('clew:render-subscribe', { path: 'Sync5/Plain.md' });
	await native.renderNote('Sync5/Cites.md');
	await native.renderNote('Sync5/Plain.md');
	await new Promise((r) => setTimeout(r, 800));
	const built = (rel) => workerBuilds.filter((b) => b.file.endsWith(rel)).length;
	const cites = built('Sync5/Cites.md');
	const plain = built('Sync5/Plain.md');
	await clew.invoke(CH.NOTE_WRITE, { path: 'Sync5/refs.bib', content: '@book{lewis1969, title={Convention}, year={1970}}\n' });
	await new Promise((r) => setTimeout(r, 1000));
	assert.equal(built('Sync5/Cites.md'), cites + 1, 'the citing note re-rendered');
	assert.equal(built('Sync5/Plain.md'), plain, 'a note citing nothing did not');
	await clew.invoke('clew:render-unsubscribe', { path: 'Sync5/Cites.md' });
	await clew.invoke('clew:render-unsubscribe', { path: 'Sync5/Plain.md' });
	await clew.invoke('clew:vault-settings-set', { key: 'bibliography', value: '' });
	await settle();
});

test('custom callouts merge exactly as desktop\'s main/callout-types.js does, field by field', async () => {
	// Desktop's shareable resolver (Clew-app 17a06c5) over the same icon
	// table; the shim now runs this very function, so this also proves the
	// wiring: both scopes read, the table loaded only when a list exists.
	const { resolvedCallouts } = await import(path.join(root, 'vendor/clew/main/callout-types.js'));
	const globalList = [
		{ name: 'idea', icon: 'star', title: 'Global idea', color: '#111111', aliases: ['eureka'] },
		{ name: 'bad', icon: 'nope' },
	];
	const vaultList = [
		{ name: 'idea', color: '#222222' },       // the vault's colour over the global icon and title
		{ name: 'note', color: '#333333' },       // a vault entry recolouring a built-in
		{ name: '9lives', title: 'Not a name' },  // refused: not a callout name
	];
	const desktop = resolvedCallouts(globalList, vaultList, FAKE_ICONS);
	await clew.invoke('clew:settings-set', { key: 'callouts', value: globalList });
	await clew.invoke('clew:vault-settings-set', { key: 'callouts', value: vaultList });
	const ios = await clew.invoke('clew:callouts-resolved');
	assert.deepEqual(ios, desktop, 'the iPad resolves exactly as the desktop');
	// And what that merge IS, so the comparison cannot pass vacuously.
	assert.equal(ios.custom.idea.color, '#222222');
	assert.equal(ios.custom.idea.label, 'Global idea');
	assert.deepEqual(ios.custom.idea.icon, FAKE_ICONS.icons['solid:star']);
	assert.equal(ios.custom.note.color, '#333333');
	assert.ok(ios.problems.some((p) => p.name === 'bad' && p.skipped && /icon/.test(p.reason)), 'a refused entry, skipped, with its reason');
	assert.ok(ios.problems.some((p) => p.skipped && /not a callout name/.test(p.reason)));
	await clew.invoke('clew:settings-set', { key: 'callouts', value: [] });
	await clew.invoke('clew:vault-settings-set', { key: 'callouts', value: [] });
});

// ---- switching vaults (the iPad's one scene) ------------------------------

test('switching vaults: the close handshake can cancel; a switch settles this vault, names the next and reloads', async () => {
	const other = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-ios-test-other-'));
	fs.writeFileSync(path.join(other, 'Other.md'), '# Other\n');
	let reloads = 0;
	shimApi.vaultSwitch.reload = () => { reloads++; };
	const pending = (p, ms = 3000) => Promise.race([p.then((v) => ({ settled: v })), new Promise((r) => setTimeout(() => r('pending'), ms))]);
	const before = services.vaults.realPath;
	// The renderer's office dock answers the close question: Cancel first.
	let asked = 0;
	let answer = false;
	const off = clew.on('clew:ev-close-requested', () => {
		asked++;
		queueMicrotask(() => clew.invoke('clew:window-close-resolved', { proceed: 'pending' })
			.then(() => clew.invoke('clew:window-close-resolved', { proceed: answer })));
	});
	const nexts = () => fakeBridge.calls.filter(([m]) => m === 'setNextVault').length;
	const n0 = nexts();
	assert.deepEqual(await clew.invoke('clew:vault-open-path', { path: other }), null, 'cancelled: nothing changes');
	assert.equal(asked, 1);
	assert.equal(nexts(), n0, 'no next vault named');
	assert.equal(reloads, 0);
	assert.equal(services.vaults.realPath, before, 'still in the same vault');
	// The same vault again: nothing to do, no question.
	assert.equal((await clew.invoke('clew:vault-open-path', { path: before })).path, before);
	assert.equal(asked, 1);
	// Proceed: a write made just before lands in THIS vault, then the switch.
	answer = true;
	await clew.invoke(CH.NOTE_WRITE, { path: 'Switch Probe.md', content: 'written before the switch\n' });
	const result = await pending(clew.invoke('clew:vault-open-path', { path: other }));
	assert.equal(result, 'pending', 'the page is going: the call never answers');
	assert.equal(reloads, 1);
	assert.deepEqual(fakeBridge.calls.findLast(([m]) => m === 'setNextVault')[1], { path: other });
	assert.equal(fs.readFileSync(path.join(vaultDir, 'Switch Probe.md'), 'utf8'), 'written before the switch\n', 'saved into the vault being left');
	assert.ok(!fs.existsSync(path.join(other, 'Switch Probe.md')), 'nothing written into the next one');
	// A vault that cannot be opened is refused before anything is torn down.
	await assert.rejects(clew.invoke('clew:vault-open-path', { path: path.join(other, 'missing') }), /can’t be found/);
	off();
	assert.equal(services.vaults.realPath, before, 'the shim itself never switched in place');
	shimApi.vaultSwitch.reload = null; // headless again for the tests after
});

test('switching vaults: the remembered list says which can open and why not; removing one; never the open one', async () => {
	const keep = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-ios-test-keep-'));
	const gone = path.join(os.tmpdir(), `clew-ios-test-gone-${process.pid}`);
	services.settings.rememberVault(gone);
	services.settings.rememberVault(keep);
	services.settings.rememberVault(services.vaults.realPath); // the open one first, as at open
	const list = await shimApi.vaultSwitch.recent();
	const by = (p) => list.find((v) => v.path === p);
	assert.equal(by(services.vaults.realPath).current, true);
	assert.equal(by(keep).ok, true);
	assert.equal(by(gone).ok, false);
	assert.match(by(gone).reason, /can’t be found/);
	assert.equal(await shimApi.vaultSwitch.forget(services.vaults.realPath), false, 'the open vault stays');
	assert.equal(await shimApi.vaultSwitch.forget(gone), true);
	assert.deepEqual(fakeBridge.calls.findLast(([m]) => m === 'forgetVault')[1], { path: gone });
	assert.ok(!(await shimApi.vaultSwitch.recent()).some((v) => v.path === gone));
});

test('Save / Discard / Cancel: the app page\'s dialog answers; without one, Cancel', async () => {
	const saved = shimApi.ui.confirmDiscard;
	shimApi.ui.confirmDiscard = null;
	assert.equal(await clew.invoke('clew:confirm-discard', { message: 'Save?' }), 'cancel');
	shimApi.ui.confirmDiscard = async ({ message }) => (message === 'Save?' ? 'save' : 'discard');
	assert.equal(await clew.invoke('clew:confirm-discard', { message: 'Save?' }), 'save');
	assert.equal(await clew.invoke('clew:confirm-discard', { message: 'Other' }), 'discard');
	shimApi.ui.confirmDiscard = saved;
});

test('switching vaults: one row per vault, even when the container moved under a remembered path', async () => {
	const twin = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-ios-test-twin-'));
	services.settings.rememberVault(`${twin}#moved`); // the same vault, remembered in an old container
	services.settings.rememberVault(twin);
	services.settings.rememberVault(services.vaults.realPath);
	const list = await shimApi.vaultSwitch.recent();
	assert.equal(list.filter((v) => v.resolved === twin).length, 1, 'one row');
	assert.ok(!services.settings.get('recentVaults').includes(`${twin}#moved`), 'the list is rewritten to the current path');
	await shimApi.vaultSwitch.forget(twin);
});

test('switching vaults: a vault created for a cancelled switch is removed again, while still empty', async () => {
	const before = services.vaults.realPath;
	const off = clew.on('clew:ev-close-requested', () => {
		queueMicrotask(() => clew.invoke('clew:window-close-resolved', { proceed: false }));
	});
	const result = await clew.invoke(CH.VAULT_CREATE_DIALOG);
	off();
	assert.equal(result, null, 'cancelled');
	const asked = fakeBridge.calls.findLast(([m]) => m === 'removeEmptyVault')?.[1]?.path;
	assert.ok(asked, 'the folder it made is asked to go');
	assert.ok(!fs.existsSync(asked), 'and it is gone');
	assert.equal(services.vaults.realPath, before, 'still in the same vault');
	// Native leaves anything that is no longer empty alone (the fake mirrors it).
	const used = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-ios-test-used-'));
	fs.writeFileSync(path.join(used, 'Note.md'), 'x');
	assert.deepEqual(await fakeBridge.call('removeEmptyVault', { path: used }), { removed: false });
	assert.ok(fs.existsSync(path.join(used, 'Note.md')));
});

// ---- edit-conflict safety (conflicts.js, VaultStore.write's guard) --------

const historyTexts = (rel) => {
	const dir = path.join(vaultDir, '.clew', 'history', rel);
	return fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')) : [];
};
const conflictEvents = () => {
	const events = [];
	const off = conflicts.on((e) => events.push(e));
	return { events, off };
};
const today = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test('an editor\'s guarded save over another device\'s unseen edit is refused: {conflict, disk}, nothing written, the mirror holds the disk\'s', async () => {
	const rel = 'Conflict Save.md';
	await clew.invoke(CH.NOTE_WRITE, { path: rel, content: 'base\n' });
	await native.flush();
	otherDevice(rel, 'base\nfrom the Mac\n');
	const answer = await clew.invoke(CH.NOTE_WRITE, { path: rel, content: 'base\nfrom the iPad\n', guard: true });
	assert.deepEqual(answer, { conflict: true, disk: 'base\nfrom the Mac\n' });
	assert.equal(fs.readFileSync(path.join(vaultDir, rel), 'utf8'), 'base\nfrom the Mac\n', 'the Mac\'s version was NOT written over');
	assert.equal(await clew.invoke(CH.NOTE_READ, { path: rel }), 'base\nfrom the Mac\n', 'the mirror mirrors the disk');
	// HISTORY_KEEP: what pool.js#hold does with both versions.
	await clew.invoke(CH.HISTORY_KEEP, { path: rel, text: 'base\nfrom the Mac\n' });
	await clew.invoke(CH.HISTORY_KEEP, { path: rel, text: 'base\nfrom the iPad\n' });
	await native.flush();
	const kept = historyTexts(rel);
	assert.ok(kept.includes('base\nfrom the Mac\n') && kept.includes('base\nfrom the iPad\n'), `both versions in .clew/history (${kept.length})`);
	// Keep mine: forced.
	assert.equal(await clew.invoke(CH.NOTE_WRITE, { path: rel, content: 'base\nfrom the iPad\n', force: true }), null);
	assert.equal(fs.readFileSync(path.join(vaultDir, rel), 'utf8'), 'base\nfrom the iPad\n');
});

test('Keep theirs: reading the refused-over version marks it seen, so the next guarded save is not refused for it', async () => {
	const rel = 'Conflict Theirs.md';
	await clew.invoke(CH.NOTE_WRITE, { path: rel, content: 'base\n' });
	await native.flush();
	otherDevice(rel, 'theirs\n');
	assert.equal((await clew.invoke(CH.NOTE_WRITE, { path: rel, content: 'mine\n', guard: true }))?.conflict, true);
	assert.equal(await clew.invoke(CH.NOTE_READ, { path: rel }), 'theirs\n', 'what pool.resolveConflict(\'theirs\') reads');
	await native.flush();
	assert.ok(fakeBridge.calls.some(([m, p]) => m === 'markSeen' && p.rel === rel), 'seen natively');
	assert.equal(await clew.invoke(CH.NOTE_WRITE, { path: rel, content: 'theirs\nand more\n', guard: true }), null, 'not refused again');
	assert.equal(fs.readFileSync(path.join(vaultDir, rel), 'utf8'), 'theirs\nand more\n');
});

test('only an editor\'s save is guarded: other writes (templates, link rewrites) go through, as on the desktop', async () => {
	const rel = 'Conflict Unguarded.md';
	await clew.invoke(CH.NOTE_WRITE, { path: rel, content: 'base\n' });
	await native.flush();
	otherDevice(rel, 'from the Mac\n');
	assert.equal(await clew.invoke(CH.NOTE_WRITE, { path: rel, content: 'a template wrote this\n' }), null);
	await native.flush();
	assert.equal(fs.readFileSync(path.join(vaultDir, rel), 'utf8'), 'a template wrote this\n');
	behindUs.delete(rel);
});

test('a guarded save equal to the other device\'s version goes through (no conflict)', async () => {
	const rel = 'Conflict Same.md';
	await clew.invoke(CH.NOTE_WRITE, { path: rel, content: 'one\n' });
	await native.flush();
	otherDevice(rel, 'same\n');
	assert.equal(await clew.invoke(CH.NOTE_WRITE, { path: rel, content: 'same\n', guard: true }), null);
});

test('iCloud conflict versions: both kept in history BEFORE native marks them resolved; Keep Both and Keep Theirs', async () => {
	for (const [rel, choice] of [['Cloud Both.md', 'both'], ['Cloud Theirs.md', 'theirs']]) {
		await clew.invoke(CH.NOTE_WRITE, { path: rel, content: 'this iPad\n' });
		await native.flush();
		fakeCloud.set(rel, [{ index: 0, from: 'Jason’s MacBook', modifiedMs: Date.now() - 1000, text: 'the Mac\n' }]);
		const { events, off } = conflictEvents();
		native.externalDiff({ changed: {}, removed: [], cloudConflicts: [rel] });
		native.externalDiff({ changed: {}, removed: [], cloudConflicts: [rel] });
		off();
		assert.deepEqual(events.map((e) => [e.kind, e.rel]), [['cloud', rel]], 'announced once across rescans');
		const { current, versions } = await conflicts.cloudVersions(rel);
		assert.equal(current, 'this iPad\n');
		assert.equal(versions[0].text, 'the Mac\n');
		const mark = fakeBridge.calls.length;
		const result = await conflicts.resolveCloud(rel, choice, 0);
		const calls = fakeBridge.calls.slice(mark);
		const resolvedAt = calls.findIndex(([m]) => m === 'resolveCloudConflict');
		const historyWrites = calls.slice(0, resolvedAt).filter(([m, p]) => m === 'write' && p.rel.startsWith(`.clew/history/${rel}/`));
		assert.equal(historyWrites.length, 2, `${choice}: both versions written to history before resolving`);
		assert.deepEqual(calls[resolvedAt][1], { rel, ...(choice === 'theirs' ? { keepOther: 0 } : {}) });
		if (choice === 'both') {
			assert.equal(result, `Cloud Both (conflict ${today()}).md`);
			assert.equal(fs.readFileSync(path.join(vaultDir, result), 'utf8'), 'the Mac\n');
			assert.equal(fs.readFileSync(path.join(vaultDir, rel), 'utf8'), 'this iPad\n');
		} else {
			assert.equal(fs.readFileSync(path.join(vaultDir, rel), 'utf8'), 'the Mac\n');
			assert.equal(await clew.invoke(CH.NOTE_READ, { path: rel }), 'the Mac\n');
		}
	}
});

// ---- capture (FEATURE-IDEAS #9): the shim side of capture-ui.js ----------

test('scan: a NEW PDF in the attachment folder, in the mirror and the tree at once; the text comes back', async () => {
	let treeEvents = 0;
	const off = clew.on('clew:ev-tree-changed', () => { treeEvents++; });
	const first = await capture.scan({ name: 'Scan 2026-10-03 01.00.00.pdf' });
	const second = await capture.scan({ name: 'Scan 2026-10-03 01.00.00.pdf' });
	off?.();
	assert.equal(first.rel, 'Attachments/Scan 2026-10-03 01.00.00.pdf');
	assert.equal(second.rel, 'Attachments/Scan 2026-10-03 01.00.00 1.pdf', 'never overwrites');
	assert.equal(first.pages, 2);
	assert.match(first.text, /Page one text/);
	const tree = JSON.stringify(await clew.invoke(CH.VAULT_TREE));
	assert.ok(tree.includes('Scan 2026-10-03 01.00.00.pdf') && tree.includes('Scan 2026-10-03 01.00.00 1.pdf'), 'both in the tree');
	assert.ok(treeEvents >= 2, 'the explorer is told');
	const call = fakeBridge.calls.findLast(([m]) => m === 'scanDocument');
	assert.deepEqual(call[1], { rel: 'Attachments/Scan 2026-10-03 01.00.00.pdf', pdf: true });
});

test('scan: text only writes nothing; a cancelled camera answers null; a name cannot leave the folder', async () => {
	const mark = fakeBridge.calls.length;
	const text = await capture.scan({ pdf: false });
	assert.equal(text.rel, undefined);
	assert.deepEqual(fakeBridge.calls.slice(mark).find(([m]) => m === 'scanDocument')[1], { pdf: false });
	fakeScan = 'cancel';
	assert.equal(await capture.scan({ name: 'x.pdf' }), null);
	fakeScan = 'scan';
	const sneaky = await capture.scan({ name: '../../escape.pdf' });
	assert.ok(sneaky.rel.startsWith('Attachments/'), `stays in the folder: ${sneaky.rel}`);
	assert.ok(!sneaky.rel.slice('Attachments/'.length).includes('/'));
});

test('quick actions: the waiting one is taken once', async () => {
	fakeQuickAction = 'scan';
	assert.equal(await capture.takeQuickAction(), 'scan');
	assert.equal(await capture.takeQuickAction(), null);
});

// ---- vault trust v2 (frame-bridge.md §4; VaultTrust.swift) ----------------

test('trust v2: what runs is the DEVICE\'s record — a restricted vault runs no vault plugin, no dataviewjs, and its notes get the CSP', async () => {
	// Restrict (headless: in place).
	await clew.invoke('clew:vault-trust-set', { trusted: false });
	await settle();
	const list = await clew.invoke('clew:plugins-list');
	assert.equal(list.trusted, false);
	assert.ok(list.requested.includes('charts'), 'the vault still ASKS for charts');
	assert.ok(!list.enabled.includes('charts'), 'a vault plugin does not run in a restricted vault');
	const init = workerInits.at(-1);
	assert.equal(init.env.CLEW_VAULT_RESTRICTED, '1', 'links are not followed out of a restricted vault');
	assert.equal(init.env.CLEW_DATAVIEW_JS, 'restricted', 'dataviewjs refused, by name');
	assert.ok(!(configOf(init).Extensions ?? []).some((e) => e.includes('/.clew/plugins/')), 'no vault engine surface in the config');
	// The note CSP: Clew's own script URLs and the template's hashes only, no network.
	fakeHtml = '<html><head><script>window.MathJax = { tex: {} };</script></head><body></body></html>';
	let csp;
	try { csp = await native.noteCsp(); } finally { fakeHtml = FAKE_HTML; }
	assert.match(csp, /^script-src clew-preview:\/\/vault\/__clew_preview__\/ clew-preview:\/\/vault\/__clew_assets__\/ clew-preview:\/\/vault\/__clew_plugin_file__\/ 'sha256-[A-Za-z0-9+/=]+' 'wasm-unsafe-eval'/);
	assert.ok(!csp.includes("'unsafe-inline'"), 'a note\'s own inline script does not run');
	assert.match(csp, /connect-src 'self' blob: data:; form-action 'none'; worker-src 'self' blob:/);
	// Trusted again, with the network (as the migrated record has): no CSP at all.
	await clew.invoke('clew:vault-trust-set', { trusted: true });
	await settle();
	assert.equal(await native.noteCsp(), null, 'a trusted vault with the network: exactly what it had before');
	assert.ok((await clew.invoke('clew:plugins-list')).enabled.includes('charts'));
});

test('trust v2: VAULT_ACCESS_SET goes to the device and writes the vault\'s REQUEST; GET has the record and the request side by side', async () => {
	const events = [];
	const off = clew.on('clew:ev-vault-access-changed', (p) => events.push(p));
	const answer = await clew.invoke('clew:vault-access-set', { key: 'dataviewJs', value: true });
	off();
	assert.equal(answer.dataviewJs, true);
	assert.deepEqual(fakeBridge.calls.findLast(([m]) => m === 'vaultAccessSet')[1], { key: 'dataviewJs', value: true });
	assert.equal(events.length, 1, 'the renderer is told');
	assert.equal(workerInits.at(-1).env.CLEW_DATAVIEW_JS, '1', 'the worker gets it');
	const saved = JSON.parse(fs.readFileSync(path.join(vaultDir, '.clew', 'vault-settings.json'), 'utf8'));
	assert.equal(saved.dataviewJs, true, 'the vault keeps asking for it');
	const got = await clew.invoke('clew:vault-access-get');
	assert.equal(got.noteApi, true, 'the note API gate reads the device\'s noteApi');
	assert.ok(got.enable && got.requests, 'record and request');
	assert.equal(await clew.invoke('clew:vault-access-set', { key: 'evil', value: true }), null, 'only the five keys');
	await clew.invoke('clew:vault-access-set', { key: 'dataviewJs', value: false });
});

test('trust v2: the code summary counts what would run; trusted vaults list; the update check is the App Store\'s', async () => {
	const summary = await clew.invoke('clew:vault-code-summary');
	assert.deepEqual(summary.plugins.map((p) => p.id).sort(), ['charts', 'header', 'word-count']);
	assert.equal(summary.requests.noteApi, true);
	assert.equal(summary.empty, false);
	const list = await clew.invoke('clew:trusted-vaults-list');
	assert.equal(list[0].key, 'documents:test');
	assert.deepEqual(await clew.invoke('clew:update-check'), { status: 'off', reason: 'the App Store updates Clew on iPad' });
});

// ---- apps in notes (apps.js; frame-bridge.md §7–§10) -----------------------

test('apps: an @app embed is resolved as the note is served — its key from the DEVICE\'s identity and the manifest id', async () => {
	fakeHtml = '<body><clew-app-embed class="clew-app-embed" data-app="Apps/Flashcards" style="height: 320px"><span>App</span></clew-app-embed>'
		+ '<clew-app-embed data-app="Apps/Nowhere"></clew-app-embed></body>';
	let html;
	try { html = await native.renderNote('Guide/Apps in Notes.md'); } finally { fakeHtml = FAKE_HTML; }
	const key = createHash('sha256').update('documents:test\0flashcards', 'utf8').digest('hex').slice(0, 40);
	assert.ok(html.includes(`data-app-key="${key}"`), 'hash(identity, id)');
	assert.ok(html.includes(`data-app-src="clew-frame://${key}/index.html"`));
	assert.ok(html.includes('data-app-note="Guide/Apps in Notes.md"'));
	assert.match(html, /clew-embed-refused[^>]*>@app found nothing at &quot;Apps\/Nowhere&quot;/, 'a missing folder is refused by name');
});

test('apps: the clew-frame handler gets only the app\'s own files, with the app CSP; a restricted vault\'s app waits for its prompt', async () => {
	const key = createHash('sha256').update('documents:test\0flashcards', 'utf8').digest('hex').slice(0, 40);
	// Trusted (as opened): it may run at once; no network granted.
	const page = native.appServe(key, '/index.html');
	assert.deepEqual([page.rel, page.html], ['Apps/Flashcards/index.html', true]);
	assert.match(page.csp, /^default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:/);
	assert.match(page.csp, /form-action 'none'/);
	assert.ok(!/https:/.test(page.csp), 'no network');
	assert.equal(native.appServe(key, '/__clew_bridge__.js').bridge, true);
	assert.deepEqual(native.appServe(key, '/../../Welcome.md'), { status: 404 }, 'nothing outside its folder');
	assert.deepEqual(native.appServe('0'.repeat(40), '/index.html'), { status: 404 }, 'an unregistered key');
	// Restricted: 403 until the prompt is answered (R1, choice B).
	await clew.invoke('clew:vault-trust-set', { trusted: false });
	await settle();
	assert.equal(native.appServe(key, '/index.html').status, 403);
	const st = await clew.invoke('clew:app-status', { key });
	assert.equal(st.askRun, true);
	assert.equal(st.restricted, true);
	assert.deepEqual(st.ask, ['note.read', 'app.kv']);
	assert.equal(st.describe['note.read'], 'read this note');
	const after = await clew.invoke('clew:app-answer', { key, allow: true });
	assert.equal(after.mayRun, true);
	assert.deepEqual(after.granted, ['note.read', 'app.kv']);
	assert.equal(native.appServe(key, '/index.html').rel, 'Apps/Flashcards/index.html', 'runs once allowed');
	assert.ok(JSON.parse(fakeAppGrants).apps['documents:test'].flashcards.run, 'the grant is on the DEVICE');
	// Its calls: granted ones answer, others are denied by name.
	const read = await clew.invoke('clew:app-call', { key, notePath: 'Welcome.md', method: 'notes.read', params: {} });
	assert.equal(read.ok, true, JSON.stringify(read));
	assert.equal(read.result, await clew.invoke(CH.NOTE_READ, { path: 'Welcome.md' }), 'the note it is in');
	const denied = await clew.invoke('clew:app-call', { key, notePath: 'Welcome.md', method: 'notes.write', params: {} });
	assert.equal(denied.ok, false);
	// Settings → Apps lists it; Revoke forgets it, and the frames are told.
	const list = await clew.invoke('clew:apps-list');
	assert.ok(list.some((a) => a.id === 'flashcards'), `Flashcards among the demo vault's apps (${list.map((a) => a.id).join(', ')})`);
	const events = [];
	const off = clew.on('clew:ev-app-grants-changed', (p) => events.push(p));
	assert.equal(await clew.invoke('clew:app-revoke', { id: 'flashcards' }), true);
	off();
	assert.deepEqual(events, [{ key }]);
	assert.equal(native.appServe(key, '/index.html').status, 403, 'asks again');
	await clew.invoke('clew:vault-trust-set', { trusted: true });
	await settle();
});

test('apps: the Seminar Picker\'s copy reaches the system pasteboard; its paste reads Clew\'s own copy', async () => {
	fakeHtml = '<body><clew-app-embed class="clew-app-embed" data-app="Apps/Picker"></clew-app-embed></body>';
	try { await native.renderNote('Features/App Gallery.md'); } finally { fakeHtml = FAKE_HTML; }
	const key = createHash('sha256').update('documents:test\0seminar-picker', 'utf8').digest('hex').slice(0, 40);
	const call = (method, params = {}) => clew.invoke('clew:app-call', { key, notePath: 'Features/App Gallery.md', method, params });
	assert.equal((await call('clipboard.copy', { text: 'Ada' })).ok, false, 'not before its prompt');
	assert.equal((await clew.invoke('clew:app-answer', { key, allow: true })).granted.includes('clipboard'), true);
	const before = fakeBridge.calls.length;
	assert.equal((await call('clipboard.copy', { text: 'Ada Lovelace' })).ok, true);
	assert.deepEqual(fakeBridge.calls.slice(before).filter(([m]) => m === 'clipboardWrite'), [['clipboardWrite', { text: 'Ada Lovelace' }]]);
	assert.equal((await call('clipboard.paste')).result, 'Ada Lovelace');
	await clew.invoke('clew:app-revoke', { id: 'seminar-picker' });
});

test('apps: a network grant is bound to its origins — asked once, reached after Allow, and a host the manifest adds is asked for alone (Clew-app 917303b)', async () => {
	fakeHtml = '<body><clew-app-embed class="clew-app-embed" data-app="Apps/Ticker"></clew-app-embed></body>';
	// A note not rendered before: a render is cached.
	try { await native.renderNote('Guide/Books.md'); } finally { fakeHtml = FAKE_HTML; }
	const key = createHash('sha256').update('documents:test\0stock-ticker', 'utf8').digest('hex').slice(0, 40);
	const hosts = ['https://finnhub.io', 'https://api.frankfurter.dev'];
	const before = await clew.invoke('clew:app-status', { key });
	assert.ok(before.ask.includes('network'));
	assert.deepEqual([before.askNetwork, before.networkNow], [hosts, null]);
	assert.match(before.describe.network, /finnhub\.io/);
	assert.ok(!/https:/.test(native.appServe(key, '/index.html').csp), 'no network before its prompt');
	const after = await clew.invoke('clew:app-answer', { key, allow: true });
	assert.deepEqual(after.networkNow, hosts, 'what app-host.js compares to reload its frames');
	assert.deepEqual(after.ask, [], 'not asked again');
	assert.deepEqual(JSON.parse(fakeAppGrants).apps['documents:test']['stock-ticker'].networkOrigins, hosts, 'the origins are on the DEVICE');
	const csp = native.appServe(key, '/index.html').csp;
	for (const h of hosts) assert.ok(csp.includes(h), `${h} in the CSP`);
	// Its manifest names a new host (an edit from another device): the frames
	// are told to reload, and only that host is asked for.
	const manifest = 'Apps/Ticker/clew-app.json';
	const original = await clew.invoke(CH.NOTE_READ, { path: manifest });
	const wider = JSON.stringify({ ...JSON.parse(original), network: [...hosts, 'https://example.org'] });
	const events = [];
	const off = clew.on('clew:ev-app-grants-changed', (p) => events.push(p));
	native.externalDiff({ changed: { [manifest]: { text: wider, size: wider.length, mtimeMs: Date.now() + 1000 } }, removed: [] });
	await settle();
	off();
	assert.deepEqual(events, [{ key }]);
	const widened = await clew.invoke('clew:app-status', { key });
	assert.deepEqual([widened.ask, widened.askNetwork, widened.networkNow], [['network'], ['https://example.org'], hosts]);
	assert.ok(!native.appServe(key, '/index.html').csp.includes('example.org'), 'never the manifest alone');
	// Don't allow refuses that host only: the hosts granted before keep working.
	const declined = await clew.invoke('clew:app-answer', { key, allow: false });
	assert.deepEqual([declined.ask, declined.networkNow], [[], hosts]);
	assert.ok(declined.granted.includes('network'));
	const csp2 = native.appServe(key, '/index.html').csp;
	assert.ok(csp2.includes('https://finnhub.io') && !csp2.includes('example.org'));
	native.externalDiff({ changed: { [manifest]: { text: original, size: original.length, mtimeMs: Date.now() + 2000 } }, removed: [] });
	await clew.invoke('clew:app-revoke', { id: 'stock-ticker' });
});

test('apps: secrets kept on this device — granted first, scoped from the port, the shared limits, never in a vault file, cleared by Revoke (Clew-app 0cc8547)', async () => {
	fakeHtml = '<body><clew-app-embed class="clew-app-embed" data-app="Apps/Ticker"></clew-app-embed></body>';
	try { await native.renderNote('Guide/Panels.md'); } finally { fakeHtml = FAKE_HTML; }
	const key = createHash('sha256').update('documents:test\0stock-ticker', 'utf8').digest('hex').slice(0, 40);
	const call = (method, params = {}) => clew.invoke('clew:app-call', { key, notePath: 'Guide/Panels.md', method, params });
	const SECRET = 'fh-SECRET-0123456789';
	const denied = await call('secrets.set', { name: 'finnhub-key', value: SECRET });
	assert.deepEqual([denied.ok, denied.error.code], [false, 'denied'], 'not before its prompt');
	const st = await clew.invoke('clew:app-status', { key });
	assert.ok(st.ask.includes('app.secrets'));
	assert.match(st.describe['app.secrets'], /on this device only/);
	assert.ok((await clew.invoke('clew:app-answer', { key, allow: true })).granted.includes('app.secrets'));
	assert.deepEqual(await call('secrets.get', { name: 'finnhub-key' }), { ok: true, result: null });
	assert.deepEqual(await call('secrets.set', { name: 'finnhub-key', value: SECRET }), { ok: true, result: true });
	assert.deepEqual(await call('secrets.get', { name: 'finnhub-key' }), { ok: true, result: SECRET });
	assert.deepEqual([...fakeSecrets.keys()], ['documents:test\u001fstock-ticker\u001ffinnhub-key'], 'scoped to the device vault and the manifest id');
	// The shared limits (app-calls.js), with the Keychain behind them.
	assert.equal((await call('secrets.set', { name: 'bad name', value: 'x' })).error.code, 'bad-params');
	assert.equal((await call('secrets.set', { name: 'big', value: 'x'.repeat(8 * 1024 + 1) })).error.code, 'too-large');
	for (let i = 1; i < 32; i += 1) assert.equal((await call('secrets.set', { name: `n${i}`, value: 'v' })).ok, true);
	const many = await call('secrets.set', { name: 'one-too-many', value: 'v' });
	assert.equal(many.error.code, 'too-many');
	assert.ok(!JSON.stringify(many).includes(SECRET));
	assert.equal((await clew.invoke('clew:apps-list')).find((a) => a.id === 'stock-ticker').secrets, 32, 'Settings → Apps counts them');
	assert.deepEqual(await call('secrets.delete', { name: 'n1' }), { ok: true, result: true });
	assert.deepEqual(await call('secrets.delete', { name: 'n1' }), { ok: true, result: false });
	// Never in a vault file or the grants.
	await native.flush();
	const kvFile = path.join(vaultDir, 'clewdata.json');
	assert.ok(!fakeAppGrants.includes(SECRET), 'not in the grants');
	assert.ok(!fs.existsSync(kvFile) || !fs.readFileSync(kvFile, 'utf8').includes(SECRET), 'not in the kv store');
	assert.ok(!fs.readdirSync(vaultDir, { recursive: true }).some((f) => {
		const abs = path.join(vaultDir, f);
		return fs.statSync(abs).isFile() && fs.statSync(abs).size < 4_000_000 && fs.readFileSync(abs, 'utf8').includes(SECRET);
	}), 'in no file of the vault');
	// Revoke: it starts again with none.
	await clew.invoke('clew:app-revoke', { id: 'stock-ticker' });
	assert.equal(fakeSecrets.size, 0);
});

test('apps: a manifest that only asks for more is asked without a reload; a new host still reloads (Clew-app 93912fa, manifestNeed)', async () => {
	fakeHtml = '<body><clew-app-embed class="clew-app-embed" data-app="Apps/Picker"></clew-app-embed></body>';
	try { await native.renderNote('Guide/Search.md'); } finally { fakeHtml = FAKE_HTML; }
	const key = createHash('sha256').update('documents:test\0seminar-picker', 'utf8').digest('hex').slice(0, 40);
	await clew.invoke('clew:app-answer', { key, allow: true });
	assert.equal(native.appServe(key, '/index.html').rel, 'Apps/Picker/index.html', 'served once: its frames are running');
	const manifest = 'Apps/Picker/clew-app.json';
	const original = await clew.invoke(CH.NOTE_READ, { path: manifest });
	const parsed = JSON.parse(original);
	const events = [];
	const offAsk = clew.on('clew:ev-app-ask', (p) => events.push(['ask', p.key]));
	const offReload = clew.on('clew:ev-app-grants-changed', (p) => events.push(['reload', p.key]));
	const edit = (m, at) => {
		const text = JSON.stringify(m);
		native.externalDiff({ changed: { [manifest]: { text, size: text.length, mtimeMs: Date.now() + at } }, removed: [] });
	};
	edit({ ...parsed, capabilities: [...parsed.capabilities, 'notes.read'] }, 1000);
	await settle();
	edit({ ...parsed, capabilities: [...parsed.capabilities, 'notes.read', 'network'], network: ['https://example.org'] }, 2000);
	await settle();
	edit(parsed, 3000);
	await settle();
	offAsk(); offReload();
	assert.deepEqual(events, [['ask', key], ['reload', key]], 'a capability alone asks; a host reloads; back to what it was asks nothing');
	await clew.invoke('clew:app-revoke', { id: 'seminar-picker' });
});

test('books: a chapter\'s citation pills render under its BOOK\'s header when the request names the book; a path leaving the vault is refused (Clew-app 886e2e5)', async () => {
	const text = '\\citep{skyrms1996}';
	const chapter = 'Books/Signals/Conventions.md';
	const book = ['Books/Signals/Signals.md', 'Books/Signals/Senders and Receivers.md', chapter, 'Books/Signals/Deception.md'];
	const own = await native.renderBlock(text, chapter);
	const asBook = await native.renderBlock(text, chapter, book);
	assert.notEqual(asBook, own, 'another header, another document');
	assert.equal(await native.renderBlock(text, chapter, book), asBook, 'the same book, the same document');
	assert.equal(await native.renderBlock(text, chapter, []), own, 'an empty book is no book');
	await assert.rejects(() => native.renderBlock(text, chapter, ['Books/Signals/Signals.md', '../../escape.md']), /escapes vault/);
});

test('books: PDF, LaTeX, HTML and a chapter\'s proof refuse on the iPad with a sentence; the PRINT is the reading view, printed into the share sheet (Clew-app 5abf52d)', async () => {
	for (const format of ['pdf', 'latex', 'html']) {
		await assert.rejects(() => clew.invoke('clew:export-book', { master: 'Books/Signals/Signals.md', format }),
			/building a book needs Clew on a Mac/);
	}
	// Proof this chapter (Clew-app ef22b0b) is refused by its own name.
	await assert.rejects(() => clew.invoke('clew:export-book', { master: 'Books/Signals/Signals.md', format: 'proof', chapter: 'Books/Signals/Conventions.md' }),
		/Proof this chapter typesets with LaTeX, which the iPad does not have/);
	const mark = fakeBridge.calls.length;
	const result = await clew.invoke('clew:export-book', { master: 'Books/Signals/Signals.md', format: 'print' });
	assert.equal(result.output, 'Signals (reading view).pdf');
	assert.ok(Array.isArray(result.warnings));
	const print = fakeBridge.calls.slice(mark).find(([m]) => m === 'printPdf')?.[1];
	assert.match(print.url, /^clew-preview:\/\/vault\/s[0-9a-f]+\/Books\/Signals\/Signals\.md\.html\?book=1$/);
	assert.equal(print.name, 'Signals (reading view).pdf');
	assert.match(print.arm, /section\.jmd-chapter, section\.jmd-book-references, nav\.index \{ break-before: page; \}/);
	assert.match(print.arm, /__clewPrintReady/, 'the note print\'s arm follows');
	assert.equal(typeof await native.bookDocument('Books/Signals/Signals.md'), 'string', 'the book document, at the master\'s URL');
	await assert.rejects(() => native.bookDocument('Books/Signals/Conventions.md'), /no book document has been built/);
	await assert.rejects(() => clew.invoke('clew:export-book', { master: 'Welcome.md', format: 'print' }), /is not a book/);
});

// ---- PDF save safety (Clew-app 686232b; pdf-unification.md §7b) ------------

test('PDF save safety: a save over a version the viewer did not load is refused, both versions kept; force, create and restore', async () => {
	const rel = 'Attachments/Paper.pdf';
	const abs = path.join(vaultDir, rel);
	const sha = (b) => createHash('sha1').update(b).digest('hex');
	const loaded = fs.readFileSync(abs);
	const base = sha(loaded);
	const mine = Buffer.concat([loaded, Buffer.from('\n% mine\n')]);
	// The viewer's own version on disk: saved.
	assert.equal((await clew.invoke(CH.PDF_WRITE, { path: rel, bytes: new Uint8Array(mine), base })).ok, true);
	// Another device writes; the viewer (which loaded `mine`) saves again.
	const theirs = Buffer.concat([loaded, Buffer.from('\n% theirs, from the Mac\n')]);
	fs.writeFileSync(abs, theirs);
	const again = Buffer.concat([mine, Buffer.from('% more\n')]);
	const refused = await clew.invoke(CH.PDF_WRITE, { path: rel, bytes: new Uint8Array(again), base: sha(mine) });
	assert.equal(refused.conflict, true);
	assert.ok(fs.readFileSync(abs).equals(theirs), 'nothing written over theirs');
	const dir = path.join(vaultDir, '.clew', 'history', rel);
	assert.ok(fs.readFileSync(path.join(dir, refused.theirs)).equals(theirs) && fs.readFileSync(path.join(dir, refused.mine)).equals(again), 'both in history first');
	// The same bytes as the disk: nothing to refuse.
	assert.equal((await clew.invoke(CH.PDF_WRITE, { path: rel, bytes: new Uint8Array(theirs), base: sha(mine) })).ok, true);
	// Keep both: mine as a NEW file beside it — never over one.
	const copy = 'Attachments/Paper (conflict 2026-10-03).pdf';
	const made = await clew.invoke(CH.PDF_WRITE, { path: copy, bytes: new Uint8Array(again), create: true });
	assert.equal(made.ok, true);
	assert.ok(JSON.stringify(await clew.invoke(CH.VAULT_TREE)).includes('Paper (conflict 2026-10-03).pdf'), 'in the tree at once');
	await assert.rejects(() => clew.invoke(CH.PDF_WRITE, { path: copy, bytes: new Uint8Array(again), create: true }), /Already exists/);
	// Keep mine with the viewer gone: from history, over the PDF.
	const restored = await clew.invoke(CH.PDF_VERSION_RESTORE, { path: rel, name: refused.mine });
	assert.equal(restored.ok, true);
	assert.ok(fs.readFileSync(abs).equals(again), 'mine, from history');
	// Force: regardless.
	fs.writeFileSync(abs, theirs);
	assert.equal((await clew.invoke(CH.PDF_WRITE, { path: rel, bytes: new Uint8Array(mine), base, force: true })).ok, true);
	assert.ok(fs.readFileSync(abs).equals(mine));
	fs.rmSync(path.join(vaultDir, copy));
});

test('spell checking on the iPad: upstream\'s new settings and their defaults, and SPELL_INFO with no languages to choose (Clew-app 9bcd744, 23eb983, f474784)', async () => {
	const all = await clew.invoke('clew:settings-get');
	assert.equal(all.spellcheck, true, 'checking on, as on the Mac');
	assert.deepEqual(all.spellcheckLanguages, []);
	assert.equal(all.linkPreviewOpens, 'new-tab');
	assert.equal(all.readingParagraphs, 'spaced');
	assert.equal(all.linkPreview, 'off', 'previews still off on a touch screen');
	assert.deepEqual(await clew.invoke('clew:spell-info'), { chooseLanguages: false, platform: 'ios', available: [], languages: [], unknown: [], fromSystem: true });
	// Settings → Spelling says it in iPad words: an iPad's web view gives its
	// platform as "MacIntel", so the hint is chosen by the HOST (Clew-app
	// af9f319, lib/spell-hint.js), from the shim's window.clew.host — no
	// longer a build patch. Upstream's own reader over the shim's object.
	const { spellHint } = await import(path.join(root, 'vendor/clew/renderer/lib/spell-hint.js'));
	const hint = await asHost(({ touchFirst }) => spellHint({ touchFirst: touchFirst(), mac: true }));
	assert.equal(hint, 'iPadOS\u2019s own spell checker, in the languages of your keyboards. Code, maths, citations, link targets, '
		+ 'directives and the front matter are not checked.', 'the iPad\'s hint, word for word as the build patched it until 2026-12-04');
	assert.ok(!hint.includes('System Settings'), 'not the Mac\'s');
});

test('Settings as pages on the iPad (Clew-app 56b13f5, f4725a4, b2d0ffa): the host says what it lacks, so no Office documents or Shell page, no update check or PDF viewer group, the intros and the autocorrect hint said for the iPad; no LaTeX engine or TikZ rows (scripts/build.js)', async () => {
	const all = await clew.invoke('clew:settings-get');
	assert.equal(all.autocorrect, false, 'autocorrect off, upstream\'s default: the editor keeps autocorrect="off"');
	// The pages as upstream's settings-pages.js gives them to THIS host: its
	// lacks read by lib/host.js#hostLacks over the shim's own object, as
	// clew-settings-view.js reads them.
	const { settingsPages } = await import(path.join(root, 'vendor/clew/renderer/components/views/settings-pages.js'));
	const { autocorrectHint } = await import(path.join(root, 'vendor/clew/renderer/lib/spell-hint.js'));
	const { pages, hint } = await asHost(({ hostLacks, HOST_PARTS, touchFirst }) => ({
		pages: settingsPages({ lacks: HOST_PARTS.filter(hostLacks), mac: true, device: 'this iPad', vaultName: 'Notes' }),
		hint: autocorrectHint({ touchFirst: touchFirst(), mac: true }),
	}));
	assert.deepEqual(pages.map((p) => p.id), ['general', 'editor', 'live-edit', 'reading', 'export', 'files', 'callouts', 'hotkeys', 'vault', 'trusted-vaults'],
		'ten pages: no Office documents, no Shell');
	assert.equal(pages.find((p) => p.id === 'general').intro, 'How Clew looks and opens things.', 'General\'s intro: no update check');
	assert.equal(pages.find((p) => p.id === 'export').intro, 'Exports to HTML, LaTeX and PDF, and the TeX they use.', 'Export & PDF\'s intro: no PDF viewer');
	assert.equal(hint, 'Lets the keyboard correct a word as you finish it, as it does elsewhere on the iPad (with Auto-Correction on '
		+ 'in Settings \u2192 General \u2192 Keyboard). The keyboard may correct inside code and maths too. Off, what you type in a note '
		+ 'stays as typed. Needs Check spelling.', 'the autocorrect hint: the keyboard\'s, word for word as the build patched it until 2026-12-04');
	// What the build still takes out (scripts/build.js): rows the iPad has no
	// engine for, which no host part names.
	const bundle = fs.readFileSync(path.join(root, 'dist', 'webroot', 'bundle.js'), 'utf8');
	for (const gone of ['TikZ and MetaPost figures in exports', 'Automatic reads the exported document']) {
		assert.ok(!bundle.includes(gone), `not on the iPad: ${gone}`);
	}
	// And the bundle asks the host: the view's call into settings-pages.js
	// with the parts it lacks (minified names aside, the list of parts is
	// there to be filtered).
	assert.ok(bundle.includes('"office","shell","updates","pdf-fonts"'), 'HOST_PARTS in the bundle');
});
