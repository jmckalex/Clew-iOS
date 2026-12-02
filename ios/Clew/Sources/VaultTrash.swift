// The vault's own trash — the owner's answers of 2026-12-01/02: "iPad trash
// folder", D1 hidden .trash, D2 never emptied by itself, and rule (A) "by
// where the vault is". A LOCAL vault (not in iCloud: its root's
// isUbiquitousItem false) sends Delete straight here; an iCloud vault keeps
// the system's Trash (FileManager.trashItem: Files' Recently Deleted), with
// this as the fallback. delete(rel:…) is that rule, the system trash injected.
//
// Why not trashItem for a local vault (measured in the app, 2026-12-02): it
// works there, but into the app container's own Documents/.Trash — flat, the
// note's folder lost, shared by every vault, shown by neither Clew nor the
// Files app's browsing (whether Files' Recently Deleted lists it is a device
// check). Before this, VaultStore.trash fell back to removeItem whenever
// trashItem failed.
//
// Where a deleted item goes: <vault>/.trash/<when>/<its vault path>, e.g.
// .trash/2026-12-01 15.04.22/Essays/Ann.md, with a hidden record beside it,
// .trash/<when>/.clew-deleted.json, naming its full original path and when
// it went (the owner: "a hidden metadata file which noted the full path, in
// the Vault, from where each file came from"). One record per deletion,
// written once, atomically (a hidden temp renamed into place): no
// read-modify-write, and a bad one costs one item. Without a readable record
// the path under the dated folder is read down to where it branches, which
// restores to the same place; a record that cannot be written never stops a
// delete, and an unreadable one is kept aside (.clew-deleted.json.bad-<when>)
// when its item is restored. `.trash` because every Clew walk already leaves
// it out — the Mac's (vault-excludes.js BUILTIN_HIDDEN, vault-model.js,
// vault-files.js) and the iPad's (VaultStore.walk skips dot names) — and it
// is Obsidian's own vault trash.
//
// What it never does: delete anything outside the trash (purge and empty take
// an entry of `.trash/` only), follow a `.trash` that is a link, put a
// restored item over another (an exclusive rename, numbered as Keep Both
// numbers), or empty itself. Pure Foundation, so its rules are tested on the
// Mac (ios/Tests/VaultTrash, scripts/test-swift.sh); VaultStore gives it the
// vault, its path check and the system's Trash.
import Foundation

enum VaultTrash {
	static let folder = ".trash"
	static let recordName = ".clew-deleted.json"

	enum Failure: LocalizedError, Equatable {
		case refused(String)
		case notFound(String)
		case linkedTrash
		case badEntry(String)

		var errorDescription: String? {
			switch self {
			case .refused(let rel): return "“\(rel)” can’t be moved to the vault’s trash"
			case .notFound(let rel): return "“\(rel)” is no longer in the vault’s trash"
			case .linkedTrash: return "the vault’s .trash is a link, so nothing is moved into it or deleted from it"
			case .badEntry(let id): return "“\(id)” is not an item of the vault’s trash"
			}
		}
	}

	/// One deletion, as the "Deleted notes…" sheet lists it.
	struct Entry: Equatable {
		/// ".trash/<when>": what restore and purge are given.
		let id: String
		/// Where it was in the vault (and goes back to).
		let path: String
		/// When it was deleted, ms since 1970.
		let deletedMs: Double
		let isFolder: Bool
		/// False: no readable record, the path read from the folders.
		let hasRecord: Bool

		var dictionary: [String: Any] {
			["id": id, "path": path, "deleted": deletedMs, "folder": isFolder, "record": hasRecord]
		}
	}

	// MARK: - Names

	/// The dated folder's name for a deletion at `date`: "2026-12-01 15.04.22",
	/// the device's local time (as Files names things), no `:` (a separator
	/// on the Mac's side of a synced folder).
	static func stamp(_ date: Date, timeZone: TimeZone = .current) -> String {
		let f = DateFormatter()
		f.locale = Locale(identifier: "en_US_POSIX")
		f.timeZone = timeZone
		f.dateFormat = "yyyy-MM-dd HH.mm.ss"
		return f.string(from: date)
	}

	/// A dated folder's name, read back (with " 2", " 3" … for two in one second).
	static func date(ofStamp name: String, timeZone: TimeZone = .current) -> Date? {
		guard let m = name.range(of: #"^\d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.\d{2}( \d+)?$"#, options: .regularExpression) else { return nil }
		let f = DateFormatter()
		f.locale = Locale(identifier: "en_US_POSIX")
		f.timeZone = timeZone
		f.dateFormat = "yyyy-MM-dd HH.mm.ss"
		return f.date(from: String(name[m].prefix(19)))
	}

	/// A vault path an item may have been, or be put back at: relative,
	/// '/'-separated, no empty, `.` or `..` part, no NUL or backslash, and
	/// not the trash or anything in it.
	static func isVaultPath(_ rel: String) -> Bool {
		let parts = rel.split(separator: "/", omittingEmptySubsequences: false)
		guard !rel.isEmpty, !rel.contains("\0"), !rel.contains("\\"),
			parts.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." }) else { return false }
		return parts[0] != Substring(folder)
	}

	/// An entry id: ".trash/<name>", one level, a name that is no dot name.
	static func isEntryId(_ id: String) -> Bool {
		let parts = id.split(separator: "/", omittingEmptySubsequences: false)
		return parts.count == 2 && parts[0] == Substring(folder) && !parts[1].isEmpty && !parts[1].hasPrefix(".")
			&& !id.contains("\0") && !id.contains("\\")
	}

	/// `rel` numbered as Keep Both numbers (print-batch.js#batchPdfNames):
	/// "Ann 2.md", "Essays 2", "archive 2.tar" — the extension of a file kept.
	static func numbered(_ rel: String, _ n: Int, isFolder: Bool) -> String {
		let slash = rel.lastIndex(of: "/")
		let dir = slash.map { String(rel[...$0]) } ?? ""
		let name = slash.map { String(rel[rel.index(after: $0)...]) } ?? rel
		if !isFolder, let dot = name.lastIndex(of: "."), dot != name.startIndex {
			return "\(dir)\(name[..<dot]) \(n)\(name[dot...])"
		}
		return "\(dir)\(name) \(n)"
	}

	/// Where a Delete went.
	enum Destination: Equatable {
		/// The system's Trash (an iCloud vault: Files' Recently Deleted).
		case system
		/// The vault's own: the entry id, ".trash/<when>".
		case vault(String)
	}

	/// Delete vault path `rel` by rule (A): a local vault (`isUbiquitous`
	/// false) straight into its .trash, the system's Trash never asked; an
	/// iCloud vault into `systemTrash`, and into its .trash if that fails.
	static func delete(rel: String, in root: URL, isUbiquitous: Bool, at date: Date = Date(),
		systemTrash: (URL) throws -> Void, resolve: (String) throws -> URL) throws -> Destination {
		guard isVaultPath(rel) else { throw Failure.refused(rel) }
		if isUbiquitous {
			do {
				try systemTrash(try resolve(rel))
				return .system
			} catch let failure as Failure {
				throw failure
			} catch {
				// No Trash for it after all: the vault's own.
			}
		}
		return .vault(try move(rel: rel, in: root, at: date, resolve: resolve))
	}

	// MARK: - Moving in

	/// Move vault path `rel` into the trash: `.trash/<when>/<rel>`, its record
	/// written first. Returns the entry id. `resolve` is the vault's path
	/// check (VaultStore.resolve: inside, no link leaving it).
	@discardableResult
	static func move(rel: String, in root: URL, at date: Date = Date(),
		resolve: (String) throws -> URL) throws -> String {
		guard isVaultPath(rel) else { throw Failure.refused(rel) }
		let source = try resolve(rel)
		var st = stat()
		guard lstat(source.path, &st) == 0 else { throw Failure.notFound(rel) }
		let isFolder = (st.st_mode & S_IFMT) == S_IFDIR
		let trash = try trashFolder(in: root, create: true)
		// The dated folder, claimed by creating it (two deletions in one
		// second: " 2", " 3" …).
		let base = stamp(date)
		var name = base
		var entryURL = trash.appendingPathComponent(name, isDirectory: true)
		var n = 2
		while true {
			do {
				try FileManager.default.createDirectory(at: entryURL, withIntermediateDirectories: false)
				break
			} catch CocoaError.fileWriteFileExists {
				name = "\(base) \(n)"
				n += 1
				entryURL = trash.appendingPathComponent(name, isDirectory: true)
				guard n < 10_000 else { throw Failure.refused(rel) }
			}
		}
		do {
			// The record first; one that cannot be written never stops the
			// delete (the layout still says where the item was).
			do {
				try writeRecord(path: rel, date: date, isFolder: isFolder, in: entryURL)
			} catch {
				NSLog("clew: no record for %@ in the vault's trash: %@", rel, error.localizedDescription)
			}
			var target = entryURL
			for part in rel.split(separator: "/") { target.appendPathComponent(String(part)) }
			try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
			try coordinatedMove(source, to: target)
		} catch {
			// Nothing of a failed move is left: the dated folder holds only
			// what was made for it.
			try? FileManager.default.removeItem(at: entryURL)
			throw error
		}
		return "\(folder)/\(name)"
	}

	// MARK: - Listing

	/// Clew's entries in the vault's trash, newest first. Anything else there
	/// (Obsidian's flat items) is left out.
	static func list(in root: URL) -> [Entry] {
		guard let trash = try? trashFolder(in: root, create: false),
			let names = try? FileManager.default.contentsOfDirectory(atPath: trash.path) else { return [] }
		var entries: [Entry] = []
		for name in names where !name.hasPrefix(".") {
			if let entry = entry(named: name, in: trash) { entries.append(entry) }
		}
		return entries.sorted { $0.deletedMs != $1.deletedMs ? $0.deletedMs > $1.deletedMs : $0.id > $1.id }
	}

	/// The entry a dated folder holds, or nil (not Clew's, or nothing left in it).
	private static func entry(named name: String, in trash: URL) -> Entry? {
		let dir = trash.appendingPathComponent(name, isDirectory: true)
		guard isRealDirectory(dir) else { return nil }
		let record = readRecord(in: dir)
		let stampDate = date(ofStamp: name)
		guard record != nil || stampDate != nil else { return nil }
		let path: String
		var hasRecord = false
		if let record, itemExists(dir, record.path) {
			path = record.path
			hasRecord = true
		} else if let read = readDown(dir) {
			path = read
		} else {
			return nil
		}
		let item = itemURL(dir, path)
		let ms = (record?.date ?? stampDate ?? modified(dir)).timeIntervalSince1970 * 1000
		return Entry(id: "\(folder)/\(name)", path: path, deletedMs: ms.rounded(), isFolder: isRealDirectory(item), hasRecord: hasRecord)
	}

	/// With no record: down from the dated folder while there is one thing
	/// in it and that thing is a folder; where it branches (or ends) is the
	/// item. A deleted folder holding one note reads as that note, which
	/// restores to the same place.
	private static func readDown(_ dir: URL) -> String? {
		var parts: [String] = []
		var at = dir
		while true {
			let names = ((try? FileManager.default.contentsOfDirectory(atPath: at.path)) ?? []).filter { !$0.hasPrefix(".") }
			if parts.isEmpty && names.isEmpty { return nil }
			guard names.count == 1 else { break }
			let next = at.appendingPathComponent(names[0])
			parts.append(names[0])
			guard isRealDirectory(next) else { break }
			at = next
		}
		guard !parts.isEmpty else { return nil }
		let rel = parts.joined(separator: "/")
		return isVaultPath(rel) ? rel : nil
	}

	// MARK: - Restoring

	/// Put entry `id` back where it was in the vault — or, when that name is
	/// taken now, numbered beside it ("Ann 2.md", "Essays 2"); never over
	/// anything, never merged. Missing folders are made. Returns the vault
	/// path it got. The dated folder goes once nothing but its record is left.
	static func restore(id: String, in root: URL, resolve: (String) throws -> URL) throws -> String {
		guard isEntryId(id) else { throw Failure.badEntry(id) }
		let trash = try trashFolder(in: root, create: false)
		let name = String(id.split(separator: "/")[1])
		guard let entry = entry(named: name, in: trash) else { throw Failure.notFound(id) }
		let dir = trash.appendingPathComponent(name, isDirectory: true)
		keepAsideBadRecord(in: dir)
		let source = itemURL(dir, entry.path)
		var rel = entry.path
		var n = 2
		while true {
			let target = try resolve(rel)
			try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
			var st = stat()
			if lstat(target.path, &st) != 0 {
				beforeRestoreMoveForTesting?(target)
				do {
					try coordinatedMove(source, to: target, exclusive: true)
					break
				} catch let error as NSError where error.domain == NSPOSIXErrorDomain && error.code == Int(EEXIST) {
					// Taken between the look and the move: the next number.
				}
			}
			rel = numbered(entry.path, n, isFolder: entry.isFolder)
			n += 1
			guard n < 10_000 else { throw Failure.refused(entry.path) }
		}
		removeIfOnlyRecord(dir)
		return rel
	}

	/// The dated folder, gone if all it holds is its record and empty folders.
	private static func removeIfOnlyRecord(_ dir: URL) {
		let fm = FileManager.default
		guard let walker = fm.enumerator(atPath: dir.path) else { return }
		var folders: [String] = []
		while let rel = walker.nextObject() as? String {
			let url = dir.appendingPathComponent(rel)
			if isRealDirectory(url) { folders.append(rel); continue }
			if rel == recordName { continue }
			return // something else is still there: the folder stays
		}
		for rel in folders.sorted(by: { $0.count > $1.count }) { _ = rmdir(dir.appendingPathComponent(rel).path) }
		_ = unlink(dir.appendingPathComponent(recordName).path)
		_ = rmdir(dir.path)
	}

	// MARK: - Deleting for good

	/// Delete entry `id` for good — the "Deleted notes…" sheet's Delete Now,
	/// asked first. An entry of the vault's `.trash`, one level, only.
	static func purge(id: String, in root: URL) throws {
		guard isEntryId(id) else { throw Failure.badEntry(id) }
		let trash = try trashFolder(in: root, create: false)
		let dir = trash.appendingPathComponent(String(id.split(separator: "/")[1]), isDirectory: true)
		guard dir.deletingLastPathComponent().standardizedFileURL.path == trash.standardizedFileURL.path,
			isRealDirectory(dir) else { throw Failure.notFound(id) }
		guard readRecord(in: dir) != nil || date(ofStamp: dir.lastPathComponent) != nil else { throw Failure.badEntry(id) }
		var coordinationError: NSError?
		var failure: Error?
		NSFileCoordinator().coordinate(writingItemAt: dir, options: .forDeleting, error: &coordinationError) { url in
			do { try FileManager.default.removeItem(at: url) } catch { failure = error }
		}
		if let coordinationError { throw coordinationError }
		if let failure { throw failure }
	}

	/// Every entry of Clew's, for good (Empty, asked first): the dated
	/// folders, listed or left empty. Returns how many went.
	@discardableResult
	static func empty(in root: URL) throws -> Int {
		guard let trash = try? trashFolder(in: root, create: false),
			let names = try? FileManager.default.contentsOfDirectory(atPath: trash.path) else { return 0 }
		var count = 0
		for name in names where !name.hasPrefix(".") {
			let dir = trash.appendingPathComponent(name, isDirectory: true)
			guard isRealDirectory(dir), readRecord(in: dir) != nil || date(ofStamp: name) != nil else { continue }
			try purge(id: "\(folder)/\(name)", in: root)
			count += 1
		}
		return count
	}

	// MARK: - Pieces

	/// <root>/.trash, a real folder (never a link), made when asked.
	private static func trashFolder(in root: URL, create: Bool) throws -> URL {
		let url = root.appendingPathComponent(folder, isDirectory: true)
		var st = stat()
		if lstat(url.path, &st) == 0 {
			guard (st.st_mode & S_IFMT) == S_IFDIR else { throw Failure.linkedTrash }
			return url
		}
		guard create else { throw Failure.notFound(folder) }
		try FileManager.default.createDirectory(at: url, withIntermediateDirectories: false)
		return url
	}

	static func isRealDirectory(_ url: URL) -> Bool {
		var st = stat()
		return lstat(url.path, &st) == 0 && (st.st_mode & S_IFMT) == S_IFDIR
	}

	private static func itemURL(_ dir: URL, _ rel: String) -> URL {
		var url = dir
		for part in rel.split(separator: "/") { url.appendPathComponent(String(part)) }
		return url
	}

	private static func itemExists(_ dir: URL, _ rel: String) -> Bool {
		var st = stat()
		return lstat(itemURL(dir, rel).path, &st) == 0
	}

	private static func modified(_ url: URL) -> Date {
		(try? FileManager.default.attributesOfItem(atPath: url.path)[.modificationDate] as? Date) ?? Date(timeIntervalSince1970: 0)
	}

	private struct Record { let path: String; let date: Date? }

	/// For tests: called between a restore's look at its target and its
	/// move — a file appearing there then must be numbered past, never
	/// written over (the move is exclusive: EEXIST, not Cocoa's own error).
	static var beforeRestoreMoveForTesting: ((URL) -> Void)?

	/// For tests: every record write fails (a full or read-only volume).
	static var failRecordWritesForTesting = false

	/// The record, whole or not at all: a hidden temp beside it, renamed
	/// into place exclusively, under coordination.
	private static func writeRecord(path: String, date: Date, isFolder: Bool, in dir: URL) throws {
		if failRecordWritesForTesting { throw CocoaError(.fileWriteNoPermission) }
		let iso = ISO8601DateFormatter()
		let body: [String: Any] = ["format": "clew-deleted", "version": 1, "path": path,
			"deleted": iso.string(from: date), "kind": isFolder ? "folder" : "file"]
		let data = try JSONSerialization.data(withJSONObject: body, options: [.prettyPrinted, .sortedKeys])
		let target = dir.appendingPathComponent(recordName)
		let temp = dir.appendingPathComponent(".\(recordName).tmp-\(UUID().uuidString)")
		defer { try? FileManager.default.removeItem(at: temp) }
		try data.write(to: temp, options: .withoutOverwriting)
		try coordinatedMove(temp, to: target, exclusive: true)
	}

	/// A record that is there but unreadable, kept aside (never deleted)
	/// before its item is restored: .clew-deleted.json.bad-<when>.
	private static func keepAsideBadRecord(in dir: URL) {
		let record = dir.appendingPathComponent(recordName)
		var st = stat()
		guard lstat(record.path, &st) == 0, readRecord(in: dir) == nil else { return }
		let aside = dir.appendingPathComponent("\(recordName).bad-\(stamp(Date()))")
		_ = renamex_np(record.path, aside.path, UInt32(RENAME_EXCL))
	}

	/// The record, if it is one and names a vault path; anything else, nil.
	private static func readRecord(in dir: URL) -> Record? {
		guard let data = try? Data(contentsOf: dir.appendingPathComponent(recordName)),
			let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
			json["format"] as? String == "clew-deleted",
			let path = json["path"] as? String, isVaultPath(path) else { return nil }
		let date = (json["deleted"] as? String).flatMap { ISO8601DateFormatter().date(from: $0) }
		return Record(path: path, date: date)
	}

	/// A coordinated move; `exclusive`: never onto anything (RENAME_EXCL
	/// where the volume has it, else FileManager's move, which refuses an
	/// existing destination) — EEXIST when taken.
	static func coordinatedMove(_ from: URL, to: URL, exclusive: Bool = false) throws {
		var coordinationError: NSError?
		var failure: Error?
		let coordinator = NSFileCoordinator()
		coordinator.coordinate(writingItemAt: from, options: .forMoving, writingItemAt: to, options: .forReplacing,
			error: &coordinationError) { src, dst in
			do {
				if exclusive {
					if renamex_np(src.path, dst.path, UInt32(RENAME_EXCL)) != 0 {
						let code = errno
						guard code == ENOTSUP || code == EINVAL else {
							throw NSError(domain: NSPOSIXErrorDomain, code: Int(code), userInfo: [NSFilePathErrorKey: dst.path])
						}
						var st = stat()
						if lstat(dst.path, &st) == 0 { throw NSError(domain: NSPOSIXErrorDomain, code: Int(EEXIST), userInfo: [NSFilePathErrorKey: dst.path]) }
						try FileManager.default.moveItem(at: src, to: dst)
					}
				} else {
					try FileManager.default.moveItem(at: src, to: dst)
				}
				coordinator.item(at: src, didMoveTo: dst)
			} catch {
				failure = error
			}
		}
		if let coordinationError { throw coordinationError }
		if let failure { throw failure }
	}
}
