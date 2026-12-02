// "Replaced PDFs" — where Replace in "Export notes as PDF (reading view)"
// puts the old PDFs of a LOCAL folder (the owner's answers of 2026-12-01/02:
// "Replaced PDFs folder", D3 "One folder at the top, with additional metadata
// stored in a hidden file so that if a PDF is restored it goes back to the
// correct subfolder", and rule (A) "by where the folder is"). An iCloud
// folder's go to the system's Trash, as on the Mac, and here only when that
// fails (FSBridge exportPrintToFolder).
//
//   <chosen folder>/Replaced PDFs/<its batch path>   the old PDF, numbered
//                                                    as Keep Both numbers when taken
//   <chosen folder>/Replaced PDFs/.replaced.json     the record, hidden:
//     {"format":"clew-replaced-pdfs","version":1,
//      "entries":[{"file":"Week 1/Ann 2.pdf","from":"Week 1/Ann.pdf","replaced":"…Z"}]}
//
// `file` is the PDF's path inside Replaced PDFs, `from` its path in the
// chosen folder; both must be names a batch could have written
// (NotesExportFolder.target: relative, no dot or `..` part, `.pdf`), and
// `from` never under Replaced PDFs — anything else is ignored and dropped at
// the next write. The record is written whole (a hidden temp renamed over
// it, coordinated), after each move, entries whose PDF is gone pruned; it
// never blocks an export (a write that fails is said, and the folder's own
// layout still says where each came from). One that is not a record is kept
// aside, hidden (.replaced.json.bad-<when>), and treated as empty. A PDF
// with no entry goes back to its own path. Restore never writes over
// anything (an exclusive rename, numbered); the folder goes once it holds
// nothing but its record (Clew-boss: a stray file or a .bad keeps it).
// Pure Foundation, tested on the Mac (ios/Tests/ReplacedPDFs).
import Foundation

enum ReplacedPDFs {
	static let folderName = "Replaced PDFs"
	static let recordName = ".replaced.json"

	enum Failure: LocalizedError, Equatable {
		case badName(String)
		case notFound(String)
		case linkedFolder

		var errorDescription: String? {
			switch self {
			case .badName(let name): return "“\(name)” is not a PDF of “\(ReplacedPDFs.folderName)”"
			case .notFound(let name): return "“\(name)” is no longer in “\(ReplacedPDFs.folderName)”"
			case .linkedFolder: return "“\(ReplacedPDFs.folderName)” is a link here, so nothing is moved into or out of it"
			}
		}
	}

	struct Entry: Equatable {
		/// Its path inside Replaced PDFs.
		let file: String
		/// Where it goes back to, in the chosen folder.
		let from: String
		/// When it was replaced (ms), from the record; nil without one.
		let replacedMs: Double?
		let hasRecord: Bool

		var dictionary: [String: Any] {
			var d: [String: Any] = ["file": file, "from": from, "record": hasRecord]
			if let replacedMs { d["replaced"] = replacedMs }
			return d
		}
	}

	/// A name a batch could have written, for this folder's record.
	static func isBatchName(_ name: String) -> Bool {
		let probe = URL(fileURLWithPath: "/probe", isDirectory: true)
		return (try? NotesExportFolder.target(in: probe, name: name)) != nil
	}

	// MARK: - Moving aside

	/// What a move aside did: where the old PDF went (its path inside
	/// Replaced PDFs), and whether the record could not be written.
	struct Aside: Equatable { let file: String; let recordFailed: Bool }

	/// Move `<folder>/<name>` into `<folder>/Replaced PDFs/<name>` (numbered
	/// when taken, never over anything), then record it.
	static func moveAside(name: String, in folder: URL, at date: Date = Date()) throws -> Aside {
		guard isBatchName(name), !name.hasPrefix(folderName + "/") else { throw Failure.badName(name) }
		let source = try NotesExportFolder.target(in: folder, name: name)
		guard VaultPaths.entryExists(source.path) else { throw Failure.notFound(name) }
		let bin = try replacedFolder(folder, create: true)
		var file = name
		var n = 2
		while true {
			var target = bin
			for part in file.split(separator: "/") { target.appendPathComponent(String(part)) }
			try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
			if !VaultPaths.entryExists(target.path) {
				do {
					try VaultTrash.coordinatedMove(source, to: target, exclusive: true)
					break
				} catch let error as NSError where error.domain == NSPOSIXErrorDomain && error.code == Int(EEXIST) {
					// Taken meanwhile: the next number.
				}
			}
			file = VaultTrash.numbered(name, n, isFolder: false)
			n += 1
			guard n < 10_000 else { throw Failure.badName(name) }
		}
		var recordFailed = false
		do {
			var entries = readRecord(bin).filter { $0.file != file }
			entries.append(Entry(file: file, from: name, replacedMs: (date.timeIntervalSince1970 * 1000).rounded(), hasRecord: true))
			try writeRecord(entries, in: bin)
		} catch {
			NSLog("clew: the record of Replaced PDFs could not be written: %@", error.localizedDescription)
			recordFailed = true
		}
		return Aside(file: file, recordFailed: recordFailed)
	}

	// MARK: - Listing

	/// The PDFs in `<folder>/Replaced PDFs`, newest first: each with where it
	/// goes back to (the record's, else its own path), never a PDF the record
	/// names that is gone.
	static func list(in folder: URL) -> [Entry] {
		guard let bin = try? replacedFolder(folder, create: false) else { return [] }
		let recorded = Dictionary(readRecord(bin).map { ($0.file, $0) }, uniquingKeysWith: { _, b in b })
		var out: [Entry] = []
		for file in pdfs(in: bin) {
			out.append(recorded[file] ?? Entry(file: file, from: file, replacedMs: nil, hasRecord: false))
		}
		return out.sorted { ($0.replacedMs ?? 0, $1.file) > ($1.replacedMs ?? 0, $0.file) }
	}

	/// Every PDF under `bin`, relative, no dot name anywhere, links neither followed nor listed.
	private static func pdfs(in bin: URL) -> [String] {
		var out: [String] = []
		func walk(_ dir: URL, _ rel: String) {
			for name in ((try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []).sorted() where !name.hasPrefix(".") {
				let url = dir.appendingPathComponent(name)
				let r = rel.isEmpty ? name : "\(rel)/\(name)"
				var st = stat()
				guard lstat(url.path, &st) == 0 else { continue }
				switch st.st_mode & S_IFMT {
				case S_IFDIR: walk(url, r)
				case S_IFREG: if isBatchName(r) { out.append(r) }
				default: break
				}
			}
		}
		walk(bin, "")
		return out
	}

	// MARK: - Restoring

	/// What a restore did: where the PDF went in the chosen folder, and
	/// whether Replaced PDFs went with it (it held nothing but its record).
	struct Restored: Equatable { let to: String; let folderGone: Bool }

	/// Put `file` back where it came from — numbered beside a PDF there now,
	/// folders remade, never over anything.
	static func restore(file: String, in folder: URL) throws -> Restored {
		guard isBatchName(file) else { throw Failure.badName(file) }
		let bin = try replacedFolder(folder, create: false)
		guard let entry = list(in: folder).first(where: { $0.file == file }) else { throw Failure.notFound(file) }
		var source = bin
		for part in file.split(separator: "/") { source.appendPathComponent(String(part)) }
		var to = entry.from
		var n = 2
		while true {
			let target = try NotesExportFolder.target(in: folder, name: to)
			try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
			if !VaultPaths.entryExists(target.path) {
				VaultTrash.beforeRestoreMoveForTesting?(target)
				do {
					try VaultTrash.coordinatedMove(source, to: target, exclusive: true)
					break
				} catch let error as NSError where error.domain == NSPOSIXErrorDomain && error.code == Int(EEXIST) {
					// Taken meanwhile: the next number.
				}
			}
			to = VaultTrash.numbered(entry.from, n, isFolder: false)
			n += 1
			guard n < 10_000 else { throw Failure.badName(file) }
		}
		let left = readRecord(bin).filter { $0.file != file }
		try? writeRecord(left, in: bin)
		return Restored(to: to, folderGone: removeIfOnlyRecord(bin))
	}

	/// Replaced PDFs, gone if it holds nothing but its record (and empty
	/// folders). Anything else — a stray file, a .bad record — keeps it.
	private static func removeIfOnlyRecord(_ bin: URL) -> Bool {
		guard let walker = FileManager.default.enumerator(atPath: bin.path) else { return false }
		var folders: [String] = []
		while let rel = walker.nextObject() as? String {
			if VaultTrash.isRealDirectory(bin.appendingPathComponent(rel)) { folders.append(rel); continue }
			if rel == recordName { continue }
			return false
		}
		for rel in folders.sorted(by: { $0.count > $1.count }) { _ = rmdir(bin.appendingPathComponent(rel).path) }
		_ = unlink(bin.appendingPathComponent(recordName).path)
		return rmdir(bin.path) == 0
	}

	// MARK: - Pieces

	/// <folder>/Replaced PDFs, a real folder (never a link), made when asked.
	private static func replacedFolder(_ folder: URL, create: Bool) throws -> URL {
		let url = folder.appendingPathComponent(folderName, isDirectory: true)
		var st = stat()
		if lstat(url.path, &st) == 0 {
			guard (st.st_mode & S_IFMT) == S_IFDIR else { throw Failure.linkedFolder }
			return url
		}
		guard create else { throw Failure.notFound(folderName) }
		try FileManager.default.createDirectory(at: url, withIntermediateDirectories: false)
		return url
	}

	/// The record's entries: only well-formed ones, whose PDF is there. One
	/// that is not a record is kept aside (.bad-<when>) and read as empty.
	static func readRecord(_ bin: URL) -> [Entry] {
		let url = bin.appendingPathComponent(recordName)
		guard let data = try? Data(contentsOf: url) else { return [] }
		guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
			json["format"] as? String == "clew-replaced-pdfs", let raw = json["entries"] as? [[String: Any]] else {
			let aside = bin.appendingPathComponent("\(recordName).bad-\(VaultTrash.stamp(Date()))")
			_ = renamex_np(url.path, aside.path, UInt32(RENAME_EXCL))
			return []
		}
		let iso = ISO8601DateFormatter()
		return raw.compactMap { e in
			guard let file = e["file"] as? String, let from = e["from"] as? String,
				isBatchName(file), isBatchName(from), !from.hasPrefix(folderName + "/") else { return nil }
			var item = bin
			for part in file.split(separator: "/") { item.appendPathComponent(String(part)) }
			guard VaultPaths.entryExists(item.path) else { return nil }
			let ms = (e["replaced"] as? String).flatMap { iso.date(from: $0) }.map { ($0.timeIntervalSince1970 * 1000).rounded() }
			return Entry(file: file, from: from, replacedMs: ms, hasRecord: true)
		}
	}

	/// For tests: every record write fails.
	static var failRecordWritesForTesting = false

	/// The record, whole: a hidden temp beside it, renamed over it, coordinated.
	private static func writeRecord(_ entries: [Entry], in bin: URL) throws {
		if failRecordWritesForTesting { throw CocoaError(.fileWriteNoPermission) }
		let iso = ISO8601DateFormatter()
		let body: [String: Any] = ["format": "clew-replaced-pdfs", "version": 1, "entries": entries.map { e -> [String: Any] in
			var d: [String: Any] = ["file": e.file, "from": e.from]
			if let ms = e.replacedMs { d["replaced"] = iso.string(from: Date(timeIntervalSince1970: ms / 1000)) }
			return d
		}]
		let data = try JSONSerialization.data(withJSONObject: body, options: [.prettyPrinted, .sortedKeys])
		let target = bin.appendingPathComponent(recordName)
		let temp = bin.appendingPathComponent(".\(recordName).tmp-\(UUID().uuidString)")
		defer { try? FileManager.default.removeItem(at: temp) }
		try data.write(to: temp)
		var coordinationError: NSError?
		var failure: Error?
		NSFileCoordinator().coordinate(writingItemAt: target, options: .forReplacing, error: &coordinationError) { at in
			if rename(temp.path, at.path) != 0 { failure = NSError(domain: NSPOSIXErrorDomain, code: Int(errno)) }
		}
		if let coordinationError { throw coordinationError }
		if let failure { throw failure }
	}
}
