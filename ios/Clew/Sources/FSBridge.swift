// The window.webkit.messageHandlers.clew bridge: promise RPC from the JS
// platform layer (src/shim/native-bridge.js documents the method surface).
import Foundation
import WebKit
import UIKit
import UniformTypeIdentifiers

final class FSBridge: NSObject, WKScriptMessageHandlerWithReply {
	private let vaults: VaultStore
	private let folderPicker = FolderPicker()
	/// "Export notes as PDF (reading view)": its own picker, so a vault pick
	/// and a batch's never cancel each other; the folders chosen, by id, each
	/// held security-scoped until the batch releases it; the last one, for
	/// Show in Files.
	private let exportFolderPicker = FolderPicker()
	private var exportFolders: [String: (url: URL, scoped: Bool)] = [:]
	/// Folders picked in "Deleted notes…" for their Replaced PDFs.
	private var replacedFolders: [String: (url: URL, scoped: Bool)] = [:]
	private var lastExportFolder: URL?
	private let quickLook = QuickLookPresenter()
	private let printer = PdfPrinter()
	private let colonBackups = ColonBackupStore(root: ColonBackupStore.deviceRoot())
	private let scanner = DocumentScanner()
	/// The export host (ExportHost.swift), shared with the scheme handler,
	/// which routes its page's requests.
	let exportHost: ExportHost

	init(vaults: VaultStore, exportHost: ExportHost) {
		self.vaults = vaults
		self.exportHost = exportHost
	}

	func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
		replyHandler: @escaping (Any?, String?) -> Void) {
		// Only the app page may call the bridge. WebKit defines
		// window.webkit.messageHandlers.clew in EVERY frame — the note
		// previews, and any iframe a note embeds, sandboxed or remote — so
		// without this guard an embedded page could write, trash or open
		// anything (measured: a sandbox="allow-scripts" srcdoc frame inside a
		// note got replies). Desktop's preload only reaches the main frame.
		guard message.frameInfo.isMainFrame,
			message.frameInfo.securityOrigin.protocol == "clew-app" else {
			return replyHandler(nil, "the bridge answers the app page only")
		}
		guard let body = message.body as? [String: Any],
			let method = body["method"] as? String else {
			return replyHandler(nil, "malformed bridge call")
		}
		let params = body["params"] as? [String: Any] ?? [:]
		do {
			try handle(method: method, params: params, webView: message.webView, reply: replyHandler)
		} catch {
			replyHandler(nil, error.localizedDescription)
		}
	}

	/// Run a file operation off the main thread (coordinated writes can
	/// block on file providers) and reply on main with its result or error.
	private func performIO(_ reply: @escaping (Any?, String?) -> Void, _ work: @escaping () throws -> Any?) {
		vaults.ioQueue.async {
			do {
				let result = try work()
				DispatchQueue.main.async { reply(result, nil) }
			} catch {
				DispatchQueue.main.async { reply(nil, error.localizedDescription) }
			}
		}
	}

	private func handle(method: String, params: [String: Any], webView: WKWebView?,
		reply: @escaping (Any?, String?) -> Void) throws {
		switch method {
		case "vaultBootstrap":
			performIO(reply) { ["path": self.vaults.bootstrapVaultPath()] }

		case "vaultOpen":
			guard let path = params["path"] as? String else { throw ClewError.badPayload }
			// Every opening is a new session (a random sid and caller token),
			// minted here on the main thread, where the scheme handler reads
			// them. The reply is the only way out: the bridge answers the app
			// page alone.
			vaults.newSession()
			let session: [String: Any] = ["sessionId": vaults.sessionId, "callerToken": vaults.callerToken]
			// The snapshot reads every text file — off the main thread.
			performIO(reply) { try self.vaults.openVault(path: path).merging(session) { _, minted in minted } }

		case "write":
			guard let rel = params["rel"] as? String else { throw ClewError.badPayload }
			if params["text"] == nil, let base64 = params["base64"] as? String {
				// Exact bytes (the colon conversion's undo), never guarded.
				guard let bytes = Data(base64Encoded: base64) else { throw ClewError.badPayload }
				performIO(reply) { try self.vaults.write(rel: rel, bytes: bytes); return nil }
				return
			}
			guard let text = params["text"] as? String else { throw ClewError.badPayload }
			// A `guard`ed write (an editor's save) is refused when the file
			// changed elsewhere since last seen: {conflict, disk, mtimeMs};
			// `force` is "keep mine".
			let guarded = params["guard"] as? Bool ?? false
			let force = params["force"] as? Bool ?? false
			performIO(reply) { try self.vaults.write(rel: rel, text: text, guarded: guarded, force: force) }

		case "readNoteBytes":
			guard let rel = params["rel"] as? String else { throw ClewError.badPayload }
			performIO(reply) { try self.vaults.readBytes(rel: rel).base64EncodedString() }

		// "Convert this vault" (ColonConversion.swift; the converter is
		// src/shim/colon-conversion.js).
		case "colonPrepare":
			let empty = (params["empty"] as? [String]) ?? []
			performIO(reply) { try self.vaults.colonPrepare(empty: empty) }

		case "colonBackupWrite":
			guard let path = params["path"] as? String, let base64 = params["base64"] as? String,
				let data = Data(base64Encoded: base64) else { throw ClewError.badPayload }
			performIO(reply) { try self.colonBackups.write(path, data: data); return nil }

		case "colonBackupManifests":
			guard let folder = params["folder"] as? String else { throw ClewError.badPayload }
			performIO(reply) { try self.colonBackups.manifests(folder: folder) }

		case "colonBackupNotes":
			guard let folder = params["folder"] as? String, let id = params["id"] as? String,
				let paths = params["paths"] as? [String] else { throw ClewError.badPayload }
			performIO(reply) { try self.colonBackups.notes(folder: folder, id: id, paths: paths).mapValues { $0.base64EncodedString() } }

		case "markSeen":
			guard let rel = params["rel"] as? String, let mtimeMs = params["mtimeMs"] as? Double else {
				throw ClewError.badPayload
			}
			performIO(reply) { try self.vaults.markSeen(rel: rel, mtimeMs: mtimeMs); return nil }

		case "cloudConflictVersions":
			guard let rel = params["rel"] as? String else { throw ClewError.badPayload }
			performIO(reply) { try self.vaults.cloudConflictVersions(rel: rel) }

		case "resolveCloudConflict":
			guard let rel = params["rel"] as? String else { throw ClewError.badPayload }
			let other = params["keepOther"] as? Int
			performIO(reply) { try self.vaults.resolveCloudConflict(rel: rel, keepOther: other); return nil }

		case "writeBinary":
			guard let rel = params["rel"] as? String, let base64 = params["base64"] as? String else {
				throw ClewError.badPayload
			}
			performIO(reply) { try self.vaults.writeBinary(rel: rel, base64: base64) }

		case "updateBinary":
			// Overwrite-in-place for existing vault files (PDF annotation
			// saves) — writeBinary's dedupe would fork "name 1.pdf" copies.
			guard let rel = params["rel"] as? String, let base64 = params["base64"] as? String else {
				throw ClewError.badPayload
			}
			performIO(reply) { try self.vaults.updateBinary(rel: rel, base64: base64); return nil }

		case "mkdir":
			guard let rel = params["rel"] as? String else { throw ClewError.badPayload }
			performIO(reply) { try self.vaults.mkdir(rel: rel); return nil }

		case "rename":
			guard let rel = params["rel"] as? String, let newRel = params["newRel"] as? String else {
				throw ClewError.badPayload
			}
			performIO(reply) { try self.vaults.rename(rel: rel, newRel: newRel); return nil }

		case "trash":
			guard let rel = params["rel"] as? String else { throw ClewError.badPayload }
			performIO(reply) { try self.vaults.trash(rel: rel); return nil }

		// The vault's own trash (VaultTrash.swift): "Deleted notes…".
		case "trashList":
			performIO(reply) { try self.vaults.trashList() }

		case "trashRestore":
			guard let id = params["id"] as? String else { throw ClewError.badPayload }
			performIO(reply) { try self.vaults.trashRestore(id: id) }

		case "trashPurge":
			guard let id = params["id"] as? String else { throw ClewError.badPayload }
			performIO(reply) { try self.vaults.trashPurge(id: id); return nil }

		case "trashEmpty":
			performIO(reply) { ["count": try self.vaults.trashEmpty()] }

		// "Deleted before this update" (EarlierTrash.swift): Documents/.Trash.
		case "earlierList":
			performIO(reply) { self.vaults.earlierList() }

		case "earlierRestore":
			guard let id = params["id"] as? String else { throw ClewError.badPayload }
			let choice = params["choice"] as? Int
			performIO(reply) { try self.vaults.earlierRestore(id: id, choice: choice) }

		case "earlierPurge":
			guard let id = params["id"] as? String else { throw ClewError.badPayload }
			performIO(reply) { try self.vaults.earlierPurge(id: id); return nil }

		case "earlierEmpty":
			performIO(reply) { ["count": try self.vaults.earlierEmpty()] }

		case "setMtime":
			guard let rel = params["rel"] as? String, let mtimeMs = params["mtimeMs"] as? Double else {
				throw ClewError.badPayload
			}
			performIO(reply) { try self.vaults.setMtime(rel: rel, mtimeMs: mtimeMs); return nil }

		case "remove":
			guard let rel = params["rel"] as? String else { throw ClewError.badPayload }
			performIO(reply) { try self.vaults.remove(rel: rel); return nil }

		case "rescan":
			vaults.rescan { diff in reply(diff ?? [:], nil) }

		case "openExternal":
			if let urlString = params["url"] as? String, let url = URL(string: urlString),
				["http", "https", "mailto"].contains(url.scheme ?? "") {
				UIApplication.shared.open(url)
			}
			reply(nil, nil)

		case "shareText":
			guard let name = params["name"] as? String, let text = params["text"] as? String else {
				throw ClewError.badPayload
			}
			shareFile(named: name, data: Data(text.utf8), from: webView)
			reply(nil, nil)

		case "printPdf":
			// "Export as PDF (reading view)": the note's preview document,
			// printed once it has settled (PrintPDF.swift), into the share
			// sheet. The scripts that say what "settled" means come from the
			// JS side, so they are upstream's.
			guard let urlString = params["url"] as? String, let url = URL(string: urlString),
				url.scheme == "clew-preview",
				let name = params["name"] as? String,
				let arm = params["arm"] as? String, let probe = params["probe"] as? String,
				let lightTheme = params["lightTheme"] as? String else { throw ClewError.badPayload }
			guard let webView, let window = webView.window,
				let handler = webView.configuration.urlSchemeHandler(forURLScheme: "clew-preview") else {
				return reply(nil, "no window to print from")
			}
			let request = PdfPrinter.Request(url: url, paperSize: params["paperSize"] as? String ?? "a4",
				armScript: arm, readyProbe: probe, lightThemeScript: lightTheme, callerToken: vaults.callerToken)
			printer.print(request, schemeHandler: handler, in: window) { result in
				switch result {
				case .success(let data):
					self.shareFile(named: name, data: data, from: webView)
					reply(["bytes": data.count], nil)
				case .failure(let error):
					reply(nil, error.localizedDescription)
				}
			}

		case "snapshotHtml":
			// "Export as HTML": the same settled preview document as the PDF,
			// serialized by html-share.js's script in a content world of its
			// own (PrintPDF.swift#snapshot), and handed back for the shim's
			// own check before it is shared.
			guard let urlString = params["url"] as? String, let url = URL(string: urlString),
				url.scheme == "clew-preview",
				let arm = params["arm"] as? String, let probe = params["probe"] as? String,
				let lightTheme = params["lightTheme"] as? String,
				let script = params["script"] as? String else { throw ClewError.badPayload }
			guard let webView, let window = webView.window,
				let handler = webView.configuration.urlSchemeHandler(forURLScheme: "clew-preview") else {
				return reply(nil, "no window to export from")
			}
			let request = PdfPrinter.Request(url: url, paperSize: "a4", armScript: arm, readyProbe: probe,
				lightThemeScript: lightTheme, callerToken: vaults.callerToken)
			let arguments: [String: Any] = [
				"maxImage": params["maxImage"] as? Int ?? 2 * 1024 * 1024,
				"maxTotal": params["maxTotal"] as? Int ?? 10 * 1024 * 1024,
			]
			printer.snapshot(request, .init(script: script, arguments: arguments), schemeHandler: handler, in: window) { result in
				switch result {
				case .success(let page): reply(page, nil)
				case .failure(let error): reply(nil, error.localizedDescription)
				}
			}

		case "exportRun":
			// One export in the export host (UPSTREAM-LATEX-EXPORT-PLAN.md §3):
			// the job is the JSON string the app page built
			// (src/shim/export-job.js), run in the host's own web view; the
			// answer names the folder its outputs were written into, kept
			// until exportShare's sheet closes, exportDiscard, or the next
			// export; and carries the .tex, from which the app page decides
			// what the share needs beside it (export-references.js).
			guard let job = params["job"] as? String, !job.isEmpty else { throw ClewError.badPayload }
			guard let webView, let window = webView.window,
				let handler = webView.configuration.urlSchemeHandler(forURLScheme: "clew-preview") else {
				return reply(nil, "no window to export from")
			}
			// A trusted vault's export keeps the figures it draws for the next
			// (ExportJobs.swift#ExportCache); a restricted one's do not outlive
			// it. The device's trust decides, never the page.
			let trusted = vaults.refreshAccess()["trusted"] as? Bool == true
			let cacheVault = trusted ? vaults.currentVaultPath.map { vaults.trust.identity(URL(fileURLWithPath: $0, isDirectory: true)) } : nil
			exportHost.run(job: Data(job.utf8), cacheVault: cacheVault, schemeHandler: handler, in: window) { result in
				switch result {
				case .success(let done):
					let tex = done.output.lowercased().hasSuffix(".tex") && (done.files[done.output] ?? 0) <= 16 * 1024 * 1024
						? (try? Data(contentsOf: done.folder.appendingPathComponent(done.output))).map { String(decoding: $0, as: UTF8.self) }
						: nil
					reply([
						"folder": done.folder.lastPathComponent,
						"output": done.output,
						"files": done.files.keys.sorted().map { ["rel": $0, "bytes": done.files[$0] ?? 0] },
						"warnings": done.warnings,
						"ms": done.ms,
						"tex": tex ?? "",
					], nil)
				case .failure(let error):
					reply(nil, error.localizedDescription)
				}
			}

		case "exportDiscard":
			guard let folder = params["folder"] as? String else { throw ClewError.badPayload }
			reply(["removed": exportHost.jobs.discard(folderName: folder)], nil)

		case "exportShare":
			// A finished export into the share sheet (L2): the .tex alone, or a
			// zip of it, its figures, and the vault files and bibliographies
			// the app page read from the .tex (ExportJobs.share). Each is
			// clamped to the vault here and read coordinated (an iCloud vault's
			// evicted file is downloaded first). The folder goes when the sheet
			// closes.
			guard let folder = params["folder"] as? String, let name = params["name"] as? String,
				let output = params["output"] as? String else { throw ClewError.badPayload }
			let include = params["include"] as? [String] ?? []
			let bibs = (params["bibs"] as? [[String: Any]] ?? []).compactMap { bib -> (rel: String, as: String)? in
				guard let rel = bib["rel"] as? String, let named = bib["as"] as? String else { return nil }
				return (rel: rel, as: named)
			}
			guard let webView, webView.window != nil else { return reply(nil, "no window to share from") }
			let jobs = exportHost.jobs
			guard let folderURL = jobs.finishedFolder(named: folder) else { throw ExportJobs.Failure.noSuchFolder }
			performIO(reply) {
				let shared = try ExportJobs.share(in: folderURL, name: name, output: output, include: include, bibs: bibs) { rel, dest in
					guard let source = self.vaults.materialize(rel: rel, timeout: 15) else { return false }
					var coordinationError: NSError?
					var copied = false
					NSFileCoordinator().coordinate(readingItemAt: source, options: [], error: &coordinationError) { url in
						copied = (try? FileManager.default.copyItem(at: url, to: dest)) != nil
					}
					return copied
				}
				DispatchQueue.main.async {
					self.shareURL(shared.url, from: webView) { jobs.discard(folderName: folder) }
				}
				return [
					"kind": shared.kind, "name": shared.url.lastPathComponent, "bytes": shared.bytes,
					"entries": shared.entries, "skipped": shared.skipped,
				]
			}

		case "shareBase64":
			guard let name = params["name"] as? String, let base64 = params["base64"] as? String,
				let data = Data(base64Encoded: base64) else { throw ClewError.badPayload }
			shareFile(named: name, data: data, from: webView)
			reply(nil, nil)

		case "quickLook":
			// The system viewer for vault files WebKit renders poorly inline
			// (PDFs especially). Materialize handles evicted iCloud items.
			guard let rel = params["rel"] as? String else { throw ClewError.badPayload }
			vaults.ioQueue.async {
				let url = self.vaults.materialize(rel: rel, timeout: 15)
				DispatchQueue.main.async {
					guard let url, let root = webView?.window?.rootViewController else {
						return reply(nil, "file not available")
					}
					self.quickLook.present(url: url, from: root)
					reply(nil, nil)
				}
			}

		case "demoVaultPath":
			performIO(reply) { ["path": self.vaults.demoVaultPath()] }

		// ---- switching vaults (the shim's vault switcher) -----------------
		// A switch is a fresh page: the shim settles the open vault, names
		// the next one, and reloads; the boot opens it like any launch.

		case "vaultStatus":
			// Remembered vaults' standing, for the switcher's list.
			guard let paths = params["paths"] as? [String] else { throw ClewError.badPayload }
			performIO(reply) { paths.prefix(50).map { self.vaults.vaultStatus($0) } }

		case "setNextVault":
			guard let path = params["path"] as? String else { throw ClewError.badPayload }
			performIO(reply) { self.vaults.setNextVault(path) }

		case "removeEmptyVault":
			// A vault created for a switch the user then cancelled.
			guard let path = params["path"] as? String else { throw ClewError.badPayload }
			performIO(reply) { ["removed": self.vaults.removeEmptyVault(path)] }

		case "forgetVault":
			guard let path = params["path"] as? String else { throw ClewError.badPayload }
			performIO(reply) { self.vaults.forgetVault(path); return nil }

		case "noteFonts":
			// The face → file map behind `font=note` figures, built from
			// CoreText on first call (NoteFonts.swift) and served under
			// __clew_assets__/notefonts/. The JS side puts it in the engine
			// worker's env before the first standby spawns.
			performIO(reply) {
				let p = NoteFonts.shared.ensure()
				return ["family": p.family, "faces": p.faces, "dir": p.dir.path]
			}

		case "revealGlobalPlugins":
			// "Open global plugin folder": Documents/Plugins in the Files app —
			// the iOS reveal (shell.openPath upstream), created on the way as
			// upstream does. The Files app's own URL scheme opens a folder.
			let folder = try vaults.ensureGlobalPluginsFolder()
			let encoded = folder.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? folder
			if let url = URL(string: "shareddocuments://" + encoded) {
				UIApplication.shared.open(url)
			}
			reply(["path": folder], nil)

		case "createVault":
			// The welcome screen's "Create new vault…". A native sheet asks
			// the name (WKWebView has no prompt() without a UI delegate for
			// it); the folder lands in Documents, like desktop's default of
			// ~/Documents/My Vault.
			guard let root = webView?.window?.rootViewController else {
				return reply(nil, "no view controller to present from")
			}
			let alert = UIAlertController(title: "Create a new vault",
				message: "A folder in this app's Documents, visible in the Files app.", preferredStyle: .alert)
			alert.addTextField { field in
				field.placeholder = "Vault name"
				field.text = "My Vault"
				field.clearButtonMode = .whileEditing
			}
			alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in reply(nil, nil) })
			alert.addAction(UIAlertAction(title: "Create Vault", style: .default) { _ in
				let name = alert.textFields?.first?.text ?? ""
				do {
					reply(["path": try self.vaults.createVault(named: name)], nil)
				} catch {
					reply(nil, error.localizedDescription)
				}
			})
			root.present(alert, animated: true)

		case "officeThumbnail":
			// Quick Look renders the thumbnail; may wait on an evicted iCloud
			// document first, so off main; QL completes on its own queue.
			guard let rel = params["rel"] as? String else { throw ClewError.badPayload }
			vaults.ioQueue.async {
				OfficeThumbs.thumbnail(rel: rel, in: self.vaults) { result in
					DispatchQueue.main.async { reply(result, nil) }
				}
			}

		case "pdfThumbnail":
			// A PDF's first page, from Quick Look, cached like office thumbs at
			// the mirrored .clew/cache/pdf-thumbs/<rel>.png (pdf-unification §2).
			guard let rel = params["rel"] as? String else { throw ClewError.badPayload }
			vaults.ioQueue.async {
				OfficeThumbs.pdfThumbnail(rel: rel, in: self.vaults) { result in
					DispatchQueue.main.async { reply(result, nil) }
				}
			}

		// ---- web PDFs (RemotePdfStore; pdf-unification §4, §8) ----------
		// Only the app page reaches these (the bridge refuses every other
		// frame), so only a render can register a URL.
		case "registerRemotePdfs":
			guard let urls = params["urls"] as? [String] else { throw ClewError.badPayload }
			reply(RemotePdfStore.shared.register(Array(urls.prefix(200))), nil)

		case "openRemotePdf":
			// Open in browser (the viewer's strip and its failure box, via the
			// app page's pdf-save.js): the viewer names the HASH; the URL is
			// this session's own registration, never taken from a message
			// (Clew-app ipc.js REMOTE_PDF_OPEN).
			guard let hash = params["hash"] as? String else { throw ClewError.badPayload }
			guard let url = RemotePdfStore.shared.url(for: hash), ["http", "https"].contains(url.scheme?.lowercased() ?? "") else {
				throw ClewError.message("Not a web PDF open in this window")
			}
			UIApplication.shared.open(url)
			reply(["url": url.absoluteString], nil)

		case "saveRemotePdfCopy":
			guard let hash = params["hash"] as? String else { throw ClewError.badPayload }
			let folder = params["folder"] as? String ?? "Attachments"
			performIO(reply) { try RemotePdfStore.shared.saveCopy(hash, folder: folder, into: self.vaults) }

		// ---- vault trust (VaultTrust.swift, frame-bridge.md §4) -----------
		// The CURRENT vault's standing and what it may run, for the trust
		// prompt, Settings → This vault and Settings → Trusted vaults. Only
		// the app page reaches these.
		case "vaultTrustGet":
			guard let path = vaults.currentVaultPath else { return reply(["open": false, "trusted": false], nil) }
			let root = URL(fileURLWithPath: path, isDirectory: true)
			let access = vaults.refreshAccess()
			var answer: [String: Any] = [
				"open": true, "trusted": access["trusted"] as? Bool == true,
				"decided": access["decided"] as? Bool == true, "identity": vaults.trust.identity(root), "access": access,
			]
			// Once, for a store from before the full design: what changed.
			if vaults.trust.takeNotice() { answer["notice"] = ["restricted": [String]()] }
			reply(answer, nil)

		case "vaultTrustSet":
			guard let trusted = params["trusted"] as? Bool, let path = vaults.currentVaultPath else { throw ClewError.badPayload }
			let root = URL(fileURLWithPath: path, isDirectory: true)
			if trusted {
				let enable = (params["enable"] as? [String: Any]).map { VaultTrustStore.Enable.normalize($0, scripts: true) }
				vaults.trust.trust(root, source: "user", enable: enable)
			} else {
				vaults.trust.revoke(root)
			}
			let access = vaults.refreshAccess()
			reply(["open": true, "trusted": access["trusted"] as? Bool == true, "decided": true,
				"identity": vaults.trust.identity(root), "access": access], nil)

		case "vaultAccessGet":
			guard let path = vaults.currentVaultPath else { return reply(NSNull(), nil) }
			let root = URL(fileURLWithPath: path, isDirectory: true)
			reply(["access": vaults.refreshAccess(), "enable": vaults.trust.enablements(root).dictionary,
				"requests": VaultStore.readRequests(root).map { $0 as Any } ?? NSNull()], nil)

		case "vaultAccessSet":
			guard let key = params["key"] as? String, VaultTrustStore.enableKeys.contains(key),
				let path = vaults.currentVaultPath else { throw ClewError.badPayload }
			let root = URL(fileURLWithPath: path, isDirectory: true)
			vaults.trust.setEnable(root, patch: [key: params["value"] ?? NSNull()])
			reply(["access": vaults.refreshAccess(), "enable": vaults.trust.enablements(root).dictionary], nil)

		// ---- apps in notes: the device's grants (Application Support) -----
		// The shim runs the grant logic (app-grants.js); the file is the
		// device's, never the vault's — a vault sent on arrives with none.
		// The PDF save contract over the bridge (base64): the Node harness's
		// path, and a fallback; the app page sends the bytes as a binary POST
		// (SchemeHandler `__clew_pdf_save__`).
		case "writePdf":
			guard let rel = params["rel"] as? String, let base64 = params["base64"] as? String,
				let data = Data(base64Encoded: base64) else { throw ClewError.badPayload }
			let base = params["base"] as? String
			let force = params["force"] as? Bool ?? false
			let create = params["create"] as? Bool ?? false
			performIO(reply) { try self.vaults.writePdf(rel: rel, data: data, base: base, force: force, create: create) }

		// A conflict's version from the PDF's history, over the PDF ("Keep
		// mine") or to a new path ("Keep both"), when its viewer is gone.
		case "pdfVersionRestore":
			guard let rel = params["rel"] as? String, let name = params["name"] as? String else { throw ClewError.badPayload }
			let to = params["to"] as? String
			let create = params["create"] as? Bool ?? false
			performIO(reply) {
				guard let bytes = try self.vaults.pdfVersion(rel: rel, name: name) else {
					throw ClewError.message("No such version of \(rel): \(name)")
				}
				return try self.vaults.writePdf(rel: to ?? rel, data: bytes, base: nil, force: !create, create: create)
			}

		// An app's copy (the `clipboard` capability; apps.js): onto the
		// system pasteboard, so it pastes anywhere.
		case "clipboardWrite":
			guard let text = params["text"] as? String, text.utf8.count < 1_000_000 else { throw ClewError.badPayload }
			UIPasteboard.general.string = text
			reply(nil, nil)

		case "appGrantsRead":
			performIO(reply) { (try? String(contentsOf: Self.appGrantsFile, encoding: .utf8)) ?? "" }

		case "appGrantsWrite":
			guard let text = params["text"] as? String, text.utf8.count < 4_000_000 else { throw ClewError.badPayload }
			performIO(reply) {
				try FileManager.default.createDirectory(at: Self.appGrantsFile.deletingLastPathComponent(), withIntermediateDirectories: true)
				try AtomicFile.write(Data(text.utf8), to: Self.appGrantsFile)
				return nil
			}

		case "trustedVaultsList":
			reply(trustedVaultsList(), nil)

		// Apps' secrets (AppSecrets.swift, `app.secrets`): the shim scopes
		// each call to the app behind the port; here the vault must be the
		// open one. Values travel in the reply only, never in an error.
		case "appSecretGet", "appSecretSet", "appSecretDelete", "appSecretNames", "appSecretsClearApp":
			guard let vault = params["vault"] as? String, let app = params["app"] as? String,
				let path = vaults.currentVaultPath,
				vault == vaults.trust.identity(URL(fileURLWithPath: path, isDirectory: true)) else { throw ClewError.badPayload }
			let store = AppSecretStore.shared
			let name = params["name"] as? String ?? ""
			switch method {
			case "appSecretGet":
				performIO(reply) { try store.get(vault: vault, app: app, name: name) ?? NSNull() }
			case "appSecretSet":
				guard let value = params["value"] as? String, value.utf8.count <= 8 * 1024 else { throw ClewError.badPayload }
				performIO(reply) { try store.set(vault: vault, app: app, name: name, value: value); return true }
			case "appSecretDelete":
				performIO(reply) { try store.delete(vault: vault, app: app, name: name) }
			case "appSecretNames":
				performIO(reply) { try store.names(vault: vault, app: app) }
			default:
				performIO(reply) { try store.clearApp(vault: vault, app: app) }
			}

		case "appSecretCounts":
			guard let vault = params["vault"] as? String else { throw ClewError.badPayload }
			performIO(reply) { try AppSecretStore.shared.counts(vault: vault) }

		case "trustedVaultsSet":
			guard let key = params["key"] as? String, let action = params["action"] as? String else { throw ClewError.badPayload }
			if action == "forget" {
				vaults.trust.forgetKey(key)
				// Forgetting a vault forgets what its apps kept secret here too.
				vaults.ioQueue.async { _ = try? AppSecretStore.shared.clearVault(key) }
			} else if let root = vaults.trust.rootURL(forKey: key) {
				if action == "trust" { vaults.trust.trust(root) } else if action == "revoke" { vaults.trust.revoke(root) }
			}
			vaults.refreshAccess()
			reply(["list": trustedVaultsList()], nil)

		case "pdfLeakCount":
			// PDFs that reached a frame directly and were cancelled
			// (WebHost's navigation-response check) — the sweep asserts zero.
			reply(PdfLeaks.count, nil)

		case "takeQuickAction":
			reply(["action": QuickActions.shared.take() as Any? ?? NSNull()], nil)

		case "scanDocument":
			// Scan into a note: the document camera, then OCR and (unless
			// `pdf` is false) one PDF written as a NEW file at `rel`, deduped.
			// Answers {rel?, size?, pages, text} or {cancelled: true}.
			let rel = params["rel"] as? String
			let wantPdf = params["pdf"] as? Bool ?? true
			if wantPdf, rel == nil { throw ClewError.badPayload }
			let process: ([UIImage]) -> Void = { images in
				DispatchQueue.global(qos: .userInitiated).async {
					let pages = images.map { (image: $0, lines: ScanPDF.recognize($0)) }
					let text = pages.map { ScanPDF.text(of: $0.lines) }.joined(separator: "\n\n")
					var result: [String: Any] = ["pages": pages.count, "text": text]
					guard wantPdf, let rel else { return DispatchQueue.main.async { reply(result, nil) } }
					let data = ScanPDF.pdf(pages: pages)
					self.performIO(reply) {
						let written = try self.vaults.writeNewBinary(data, rel: rel)
						result.merge(written) { _, new in new }
						return result
					}
				}
			}
			#if DEBUG
			if let fixture = UserDefaults.standard.string(forKey: "ClewScanFixture") {
				return process(ScanPDF.fixturePages(fixture))
			}
			#endif
			guard DocumentScanner.isSupported else {
				throw ClewError.message("Scanning needs a camera, and this device has none Clew can use.")
			}
			guard var top = webView?.window?.rootViewController else {
				return reply(nil, "no view controller to present from")
			}
			while let presented = top.presentedViewController { top = presented }
			scanner.present(from: top) { outcome in
				switch outcome {
				case .failure(let error): reply(nil, error.localizedDescription)
				case .success(nil): reply(["cancelled": true], nil)
				case .success(let images?): process(images)
				}
			}

		// ---- "Export notes as PDF (reading view)" (Clew-app 393d482) --------
		// The shim's driver (src/shim/export-notes.js) runs upstream's
		// print-batch.js; this gives it the folder, what is in it already,
		// the one question about it, each PDF and the Files app. Nothing in
		// the folder is ever written over (NotesExportFolder.swift); Replace
		// moves an old PDF aside first (rule (A): the Trash for iCloud,
		// "Replaced PDFs" for a local folder; ReplacedPDFs.swift).

		case "exportFolderPick":
			// The document picker, as the Mac's one-folder dialog, opening on
			// the notes' common folder where that is the vault's own.
			guard let root = webView?.window?.rootViewController else {
				return reply(nil, "no view controller to present from")
			}
			#if DEBUG
			// The simulator's checks (tools/sim-export-notes-checks.mjs): a
			// folder under Documents in place of the picker, as Clew-app's
			// CLEW_SMOKE_EXPORT_DIR stands in for its dialog.
			if let smoke = UserDefaults.standard.string(forKey: "ClewSmokeExportDir"), !smoke.isEmpty {
				let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
				let url = docs.appendingPathComponent(smoke, isDirectory: true)
				try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
				return reply(addExportFolder(url, scoped: false), nil)
			}
			#endif
			var start: URL?
			if let rel = params["start"] as? String, let vault = vaults.currentVaultPath {
				let url = URL(fileURLWithPath: vault, isDirectory: true).appendingPathComponent(rel, isDirectory: true)
				var isDir: ObjCBool = false
				if FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue { start = url }
			}
			exportFolderPicker.present(from: root, startingAt: start) { url in
				guard let url else { return reply(nil, nil) }
				let scoped = url.startAccessingSecurityScopedResource()
				reply(self.addExportFolder(url, scoped: scoped), nil)
			}

		case "exportFolderList":
			guard let id = params["id"] as? String, let dirs = params["dirs"] as? [String] else { throw ClewError.badPayload }
			guard let folder = exportFolders[id]?.url else { throw NotesExportFolder.Failure.noSuchFolder }
			performIO(reply) { ["files": NotesExportFolder.list(in: folder, dirs: dirs)] }

		case "exportFolderAsk":
			// The one question about PDFs already there, in the shim's words
			// (export-notes.js#existingQuestion); its buttons, by id.
			guard let title = params["title"] as? String, let message = params["message"] as? String,
				let buttons = params["buttons"] as? [[String: Any]], !buttons.isEmpty else { throw ClewError.badPayload }
			#if DEBUG
			if let smoke = UserDefaults.standard.string(forKey: "ClewSmokeExisting"), !smoke.isEmpty {
				return reply(["answer": smoke], nil)
			}
			#endif
			guard let root = webView?.window?.rootViewController else {
				return reply(nil, "no view controller to present from")
			}
			let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
			for button in buttons {
				guard let id = button["id"] as? String, let label = button["label"] as? String else { continue }
				alert.addAction(UIAlertAction(title: label, style: button["cancel"] as? Bool == true ? .cancel : .default) { _ in
					reply(["answer": id], nil)
				})
			}
			root.present(alert, animated: true)

		case "exportPrintToFolder":
			// One note's reading-view PDF, by the single note's printer, into
			// the folder as `name` — never over a file there.
			guard let id = params["id"] as? String, let name = params["name"] as? String,
				let urlString = params["url"] as? String, let url = URL(string: urlString), url.scheme == "clew-preview",
				let arm = params["arm"] as? String, let probe = params["probe"] as? String,
				let lightTheme = params["lightTheme"] as? String else { throw ClewError.badPayload }
			guard let folder = exportFolders[id]?.url else { throw NotesExportFolder.Failure.noSuchFolder }
			_ = try NotesExportFolder.target(in: folder, name: name)
			let replace = params["replace"] as? Bool == true
			guard let webView, let window = webView.window,
				let handler = webView.configuration.urlSchemeHandler(forURLScheme: "clew-preview") else {
				return reply(nil, "no window to print from")
			}
			let request = PdfPrinter.Request(url: url, paperSize: params["paperSize"] as? String ?? "a4",
				armScript: arm, readyProbe: probe, lightThemeScript: lightTheme, callerToken: vaults.callerToken)
			printer.print(request, schemeHandler: handler, in: window) { result in
				switch result {
				case .success(let data):
					self.performIO(reply) {
						// Replace (the batch's answer): the old PDF goes only now
						// that its new one is made, as on the Mac — an iCloud
						// folder's to the Trash, a local one's (or one the Trash
						// refuses) to "Replaced PDFs"; never deleted.
						var answer: [String: Any] = ["bytes": data.count]
						let target = try NotesExportFolder.target(in: folder, name: name)
						if replace, VaultPaths.entryExists(target.path) {
							var trashed = false
							if self.isICloud(folder) {
								trashed = (try? FileManager.default.trashItem(at: target, resultingItemURL: nil)) != nil
							}
							if trashed {
								answer["replaced"] = "trash"
							} else {
								let aside = try ReplacedPDFs.moveAside(name: name, in: folder)
								answer["replaced"] = "folder"
								answer["aside"] = "\(ReplacedPDFs.folderName)/\(aside.file)"
								answer["recordFailed"] = aside.recordFailed
							}
						}
						try NotesExportFolder.writeNew(data, as: name, in: folder)
						return answer
					}
				case .failure(let error):
					reply(nil, error.localizedDescription)
				}
			}

		case "exportFolderRelease":
			guard let id = params["id"] as? String else { throw ClewError.badPayload }
			if let held = exportFolders.removeValue(forKey: id) {
				if held.scoped { held.url.stopAccessingSecurityScopedResource() }
				lastExportFolder = held.url
			}
			reply(nil, nil)

		case "exportFolderReveal":
			// Show in Files: the Files app's own URL scheme opens a folder, as
			// "Open global plugin folder" does.
			guard let folder = lastExportFolder else { return reply(["opened": false], nil) }
			let path = folder.path
			let encoded = path.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? path
			guard let url = URL(string: "shareddocuments://" + encoded) else { return reply(["opened": false], nil) }
			UIApplication.shared.open(url) { opened in reply(["opened": opened], nil) }

		// ---- "Replaced PDFs" (ReplacedPDFs.swift): "Deleted notes…"'s section.
		// A folder is the vault's (`folder`, its vault path) or one picked in
		// this sheet (`id`); nothing is written outside it.
		case "replacedList":
			let folder = try replacedFolder(params)
			performIO(reply) { ReplacedPDFs.list(in: folder).map(\.dictionary) }

		case "replacedRestore":
			guard let file = params["file"] as? String else { throw ClewError.badPayload }
			let folder = try replacedFolder(params)
			performIO(reply) {
				let restored = try ReplacedPDFs.restore(file: file, in: folder)
				return ["to": restored.to, "folderGone": restored.folderGone]
			}

		case "replacedPick":
			guard let root = webView?.window?.rootViewController else {
				return reply(nil, "no view controller to present from")
			}
			#if DEBUG
			if let smoke = UserDefaults.standard.string(forKey: "ClewSmokeReplacedDir"), !smoke.isEmpty {
				let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
				return reply(addReplacedFolder(docs.appendingPathComponent(smoke, isDirectory: true), scoped: false), nil)
			}
			#endif
			exportFolderPicker.present(from: root, startingAt: nil) { url in
				guard let url else { return reply(nil, nil) }
				let scoped = url.startAccessingSecurityScopedResource()
				reply(self.addReplacedFolder(url, scoped: scoped), nil)
			}

		case "replacedRelease":
			guard let id = params["id"] as? String else { throw ClewError.badPayload }
			if let held = replacedFolders.removeValue(forKey: id), held.scoped { held.url.stopAccessingSecurityScopedResource() }
			reply(nil, nil)

		case "pickFolder":
			// Anywhere Files can reach: iCloud Drive, Working Copy, other
			// providers, or the app's own Documents. External folders get a
			// security-scoped bookmark so relaunches reopen them in place.
			guard let root = webView?.window?.rootViewController else {
				return reply(nil, "no view controller to present from")
			}
			folderPicker.present(from: root) { url in
				guard let url else { return reply(nil, nil) }
				reply(["path": self.vaults.registerExternalVault(url)], nil)
			}

		default:
			throw ClewError.unknownMethod(method)
		}
	}

	/// Whether `url` is in iCloud (rule (A)).
	private func isICloud(_ url: URL) -> Bool {
		(try? url.resourceValues(forKeys: [.isUbiquitousItemKey]))?.isUbiquitousItem == true
	}

	/// The folder a "Replaced PDFs" call means: the open vault's `folder`
	/// (its path there, resolved inside the vault), or one picked (`id`).
	private func replacedFolder(_ params: [String: Any]) throws -> URL {
		if let id = params["id"] as? String {
			guard let url = replacedFolders[id]?.url else { throw NotesExportFolder.Failure.noSuchFolder }
			return url
		}
		guard let rel = params["folder"] as? String else { throw ClewError.badPayload }
		guard let vault = vaults.currentVaultPath else { throw ClewError.noVault }
		return rel.isEmpty ? URL(fileURLWithPath: vault, isDirectory: true) : try vaults.resolve(rel)
	}

	/// A folder picked for its Replaced PDFs, held (security-scoped) until
	/// the sheet lets it go. Picking "Replaced PDFs" itself is said: its
	/// PDFs go back to the folder above it, which the pick does not reach.
	private func addReplacedFolder(_ url: URL, scoped: Bool) -> [String: Any] {
		let id = UUID().uuidString
		replacedFolders[id] = (url: url, scoped: scoped)
		return ["id": id, "name": url.lastPathComponent, "isReplacedFolder": url.lastPathComponent == ReplacedPDFs.folderName]
	}

	/// A folder chosen for a batch: its id for the calls that follow, its name
	/// as Files shows it, and its path in the open vault when it is in it.
	private func addExportFolder(_ url: URL, scoped: Bool) -> [String: Any] {
		let id = UUID().uuidString
		exportFolders[id] = (url: url, scoped: scoped)
		var inVault: Any = NSNull()
		if let vault = vaults.currentVaultPath {
			let root = URL(fileURLWithPath: vault, isDirectory: true).resolvingSymlinksInPath().path
			let path = url.resolvingSymlinksInPath().path
			if path == root { inVault = "" } else if path.hasPrefix(root + "/") { inVault = String(path.dropFirst(root.count + 1)) }
		}
		// Rule (A), the owner's: Replace sends an iCloud folder's old PDFs to
		// the system's Trash, a local one's to "Replaced PDFs" (ReplacedPDFs.swift).
		let iCloud = (try? url.resourceValues(forKeys: [.isUbiquitousItemKey]))?.isUbiquitousItem == true
		return ["id": id, "name": url.lastPathComponent, "inVault": inVault, "iCloud": iCloud]
	}

	private func shareFile(named name: String, data: Data, from webView: WKWebView?) {
		let sanitized = name.replacingOccurrences(of: "/", with: "-")
		let url = FileManager.default.temporaryDirectory.appendingPathComponent(sanitized)
		try? data.write(to: url)
		shareURL(url, from: webView)
	}

	/// The share sheet for a file there already; `closed` runs when it is
	/// dismissed, shared or not.
	private func shareURL(_ url: URL, from webView: WKWebView?, closed: (() -> Void)? = nil) {
		let sanitized = url.lastPathComponent
		let controller = UIActivityViewController(activityItems: [url], applicationActivities: nil)
		controller.completionWithItemsHandler = { _, _, _, _ in closed?() }
		guard let webView, let root = webView.window?.rootViewController else { closed?(); return }
		// On iPad the share sheet is a popover and needs somewhere to point:
		// anchored to the WHOLE web view (the old sourceView-only setup) it had
		// nowhere to go and was never shown — measured. A point in the middle
		// with no arrow presents it centred, the way a sheet would be.
		if let popover = controller.popoverPresentationController {
			popover.sourceView = webView
			popover.sourceRect = CGRect(x: webView.bounds.midX, y: webView.bounds.midY, width: 1, height: 1)
			popover.permittedArrowDirections = []
		}
		root.present(controller, animated: true)
		#if DEBUG
		DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
			NSLog("CLEWJS share sheet presented=%d (%@)", root.presentedViewController != nil ? 1 : 0, sanitized)
		}
		#endif
	}
}

extension FSBridge {
	static var appGrantsFile: URL {
		FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
			.appendingPathComponent("app-grants.json")
	}

	/// Settings → Trusted vaults: every vault this device has decided on,
	/// newest decision first, with whether it is the one open.
	func trustedVaultsList() -> [[String: Any]] {
		let open = vaults.currentVaultPath.map { vaults.trust.identity(URL(fileURLWithPath: $0, isDirectory: true)) }
		return vaults.trust.entries()
			.map { key, entry -> [String: Any] in
				let root = vaults.trust.rootURL(forKey: key)
				return [
					"key": key,
					"name": root?.lastPathComponent ?? key,
					"trusted": entry.trusted,
					"decided": entry.decided != false,
					"source": entry.source,
					"at": entry.at,
					"exists": root.map { FileManager.default.fileExists(atPath: $0.path) } ?? false,
					"open": key == open,
				]
			}
			.sorted { ($0["at"] as? String ?? "") > ($1["at"] as? String ?? "") }
	}
}

/// Presents the system folder picker and hands back the chosen URL.
/// Retained by FSBridge; the delegate must outlive the presentation.
final class FolderPicker: NSObject, UIDocumentPickerDelegate {
	private var completion: ((URL?) -> Void)?

	func present(from controller: UIViewController, startingAt start: URL? = nil, completion: @escaping (URL?) -> Void) {
		// A second pick while one is open cancels the first cleanly.
		self.completion?(nil)
		self.completion = completion
		let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
		picker.directoryURL = start
		picker.delegate = self
		picker.allowsMultipleSelection = false
		controller.present(picker, animated: true)
	}

	func documentPicker(_ picker: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
		completion?(urls.first)
		completion = nil
	}

	func documentPickerWasCancelled(_ picker: UIDocumentPickerViewController) {
		completion?(nil)
		completion = nil
	}
}
