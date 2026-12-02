// "Deleted before this update" — what Delete put in the app's own
// Documents/.Trash before rule (A) (2026-12-02): FileManager.trashItem moved
// a local vault's note there, flat (iOS numbers a second "Ann.md" as
// "Ann 2.md"; a folder keeps its tree), and nothing recorded where it came
// from. The owner's answer: "Recover via history" — find each item's place
// from Clew's note history, and put it back there.
//
// The history store is upstream's (vendor main/history.js, verbatim on the
// iPad over the mirror): <vault>/.clew/history/<note path>/<stamp><ext>, a
// copy of each note's text as it was BEFORE a save (measured 2026-12-02: a
// note saved v1 then v2 and deleted is v2 in the trash, v1 in history — the
// text as deleted is normally NOT there). So a match is:
//   - a NAME: a history folder for a note of the item's name (or its name
//     less iOS's " 2", " 3" …), in a vault in Clew's Documents;
//   - GONE NOW: that vault has nothing at that path any more;
//   - and its TEXT: EXACT when a snapshot's bytes are the item's (sha256),
//     LIKELY when at least half of the lines of each — the item and the
//     newest snapshot — are the other's (non-blank lines, as a set). A name
//     with neither is no match.
// A folder is matched by the notes inside it, each as above, under a folder
// of its name that is gone now. The strongest candidate wins (EXACT over
// LIKELY, then more notes matched); equals are a tie, which the owner picks
// from (Clew-boss: never a silent guess). Non-note files have no history.
//
// Restore puts the item at the chosen place in that vault — folders remade,
// Keep Both numbering on a clash, never over anything — or in the open
// vault's top folder. Delete Now and Empty act on Documents/.Trash's own
// entries only. Device paths never leave Swift: vaults are named, candidates
// numbered, and a restore recomputes them. Pure Foundation (+ CryptoKit),
// tested on the Mac (ios/Tests/EarlierTrash).
import CryptoKit
import Foundation

enum EarlierTrash {
	static let folder = ".Trash"

	enum Failure: LocalizedError, Equatable {
		case badItem(String)
		case notFound(String)
		case badChoice(String)
		case linkedTrash

		var errorDescription: String? {
			switch self {
			case .badItem(let name): return "“\(name)” is not an item of Clew’s own trash"
			case .notFound(let name): return "“\(name)” is no longer in Clew’s own trash"
			case .badChoice(let name): return "“\(name)” can’t be put back there"
			case .linkedTrash: return "Clew’s own trash is a link, so nothing is taken from it"
			}
		}
	}

	enum Strength: Int, Comparable {
		case likely = 1
		case exact = 2
		static func < (a: Strength, b: Strength) -> Bool { a.rawValue < b.rawValue }
		var word: String { self == .exact ? "exact" : "likely" }
	}

	/// A place an item may have come from.
	struct Candidate: Equatable {
		let vault: URL
		let vaultName: String
		/// Its path in that vault (a note's, or a folder's).
		let path: String
		let strength: Strength
		/// Notes matched (a folder's; 1 for a note).
		let matched: Int

		var dictionary: [String: Any] {
			["vault": vaultName, "path": path, "strength": strength.word, "matched": matched]
		}
	}

	/// One item of Documents/.Trash, as the sheet lists it.
	struct Item {
		let name: String
		let isFolder: Bool
		/// When it went in (the item's status change: the move), ms.
		let deletedMs: Double
		/// The place to offer: one, or the tied strongest (up to three); none.
		let candidates: [Candidate]

		var dictionary: [String: Any] {
			["id": name, "name": name, "folder": isFolder, "deleted": deletedMs,
			 "candidates": candidates.map(\.dictionary)]
		}
	}

	/// Clew's Documents vaults: its top-level folders with a .clew.
	static func vaults(in documents: URL) -> [URL] {
		let names = ((try? FileManager.default.contentsOfDirectory(atPath: documents.path)) ?? []).sorted()
		return names.filter { !$0.hasPrefix(".") }.map { documents.appendingPathComponent($0, isDirectory: true) }
			.filter { VaultTrash.isRealDirectory($0) && VaultTrash.isRealDirectory($0.appendingPathComponent(".clew", isDirectory: true)) }
	}

	// MARK: - Listing

	/// Documents/.Trash's items, newest first, each with what history says.
	static func list(documents: URL, vaults: [URL]) -> [Item] {
		guard let trash = try? trashFolder(documents),
			let names = try? FileManager.default.contentsOfDirectory(atPath: trash.path) else { return [] }
		let index = vaults.map { HistoryIndex(vault: $0) }
		var items: [Item] = []
		for name in names where !name.hasPrefix(".") {
			let url = trash.appendingPathComponent(name)
			var st = stat()
			guard lstat(url.path, &st) == 0, (st.st_mode & S_IFMT) != S_IFLNK else { continue }
			let isFolder = (st.st_mode & S_IFMT) == S_IFDIR
			let ms = (Double(st.st_ctimespec.tv_sec) * 1000 + Double(st.st_ctimespec.tv_nsec) / 1e6).rounded()
			items.append(Item(name: name, isFolder: isFolder, deletedMs: ms, candidates: offered(candidates(for: url, name: name, isFolder: isFolder, in: index))))
		}
		return items.sorted { $0.deletedMs != $1.deletedMs ? $0.deletedMs > $1.deletedMs : $0.name < $1.name }
	}

	/// The strongest, or the tied strongest (up to three).
	static func offered(_ all: [Candidate]) -> [Candidate] {
		let ranked = all.sorted { ($0.strength, $0.matched, $1.vaultName, $1.path) > ($1.strength, $1.matched, $0.vaultName, $0.path) }
		guard let best = ranked.first else { return [] }
		return Array(ranked.filter { $0.strength == best.strength && $0.matched == best.matched }.prefix(3))
	}

	/// The names an item of the trash may have had: its own, and less iOS's
	/// " 2", " 3" … before the extension (a folder's at its end).
	static func namesFor(_ name: String, isFolder: Bool) -> [String] {
		let ext = isFolder ? "" : (name as NSString).pathExtension
		let stem = ext.isEmpty ? name : String(name.dropLast(ext.count + 1))
		guard let r = stem.range(of: #" \d+$"#, options: .regularExpression) else { return [name] }
		let bare = String(stem[..<r.lowerBound]) + (ext.isEmpty ? "" : ".\(ext)")
		return bare.isEmpty ? [name] : [name, bare]
	}

	static func candidates(for url: URL, name: String, isFolder: Bool, in index: [HistoryIndex]) -> [Candidate] {
		var out: [Candidate] = []
		if !isFolder {
			guard HistoryIndex.isTracked(name), let data = try? Data(contentsOf: url) else { return [] }
			for history in index {
				for wanted in namesFor(name, isFolder: false) {
					for path in history.notes(named: wanted) where !VaultPaths.entryExists(history.vault.appendingPathComponent(path).path) {
						if let strength = history.strength(of: data, as: path) {
							out.append(Candidate(vault: history.vault, vaultName: history.vault.lastPathComponent, path: path, strength: strength, matched: 1))
						}
					}
				}
			}
			return dedupe(out)
		}
		// A folder: its notes, each matched under a folder of its name.
		let notes = (FileManager.default.enumerator(atPath: url.path)?.allObjects as? [String] ?? [])
			.filter { HistoryIndex.isTracked($0) && !$0.split(separator: "/").contains { $0.hasPrefix(".") } }
		for history in index {
			for wanted in namesFor(name, isFolder: true) {
				var places: [String: (Strength, Int)] = [:]
				for note in notes {
					guard let data = try? Data(contentsOf: url.appendingPathComponent(note)) else { continue }
					for path in history.notes(endingWith: "\(wanted)/\(note)") {
						let place = String(path.dropLast(note.count + 1))
						guard !VaultPaths.entryExists(history.vault.appendingPathComponent(place).path),
							let strength = history.strength(of: data, as: path) else { continue }
						let was = places[place] ?? (.likely, 0)
						places[place] = (max(was.0, strength), was.1 + 1)
					}
				}
				for (place, (strength, count)) in places {
					out.append(Candidate(vault: history.vault, vaultName: history.vault.lastPathComponent, path: place, strength: strength, matched: count))
				}
			}
		}
		return dedupe(out)
	}

	private static func dedupe(_ all: [Candidate]) -> [Candidate] {
		var seen = Set<String>()
		return all.filter { seen.insert("\($0.vault.path)\u{1f}\($0.path)").inserted }
	}

	// MARK: - Restoring

	/// Where a restore went.
	struct Restored: Equatable {
		let vault: URL
		let rel: String
		/// The history's place (false: the top folder).
		let matched: Bool
	}

	/// Put item `name` back: at candidate `choice` (an index into what list()
	/// offered, recomputed here), or — `choice` nil — in `openVault`'s top
	/// folder. Numbered on a clash; folders remade; never over anything.
	static func restore(name: String, choice: Int?, documents: URL, vaults: [URL], openVault: URL) throws -> Restored {
		guard isItemName(name) else { throw Failure.badItem(name) }
		let trash = try trashFolder(documents)
		let source = trash.appendingPathComponent(name)
		var st = stat()
		guard lstat(source.path, &st) == 0, (st.st_mode & S_IFMT) != S_IFLNK else { throw Failure.notFound(name) }
		let isFolder = (st.st_mode & S_IFMT) == S_IFDIR
		var vault = openVault
		var wanted = name
		var matched = false
		if let choice {
			let offered = offered(candidates(for: source, name: name, isFolder: isFolder, in: vaults.map { HistoryIndex(vault: $0) }))
			guard offered.indices.contains(choice) else { throw Failure.badChoice(name) }
			vault = offered[choice].vault
			wanted = offered[choice].path
			matched = true
		}
		guard VaultTrash.isVaultPath(wanted), let root = VaultPaths.realPath(vault.path) else { throw Failure.badChoice(name) }
		var rel = wanted
		var n = 2
		while true {
			let target = vault.appendingPathComponent(rel)
			switch VaultPaths.check(target.path, root: root) {
			case .escapes:
				throw Failure.badChoice(rel)
			case .inside:
				break // taken: the next number
			case .absent:
				try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
				VaultTrash.beforeRestoreMoveForTesting?(target)
				do {
					try VaultTrash.coordinatedMove(source, to: target, exclusive: true)
					return Restored(vault: vault, rel: rel, matched: matched)
				} catch let error as NSError where error.domain == NSPOSIXErrorDomain && error.code == Int(EEXIST) {
					// Taken between the look and the move: the next number.
				}
			}
			rel = VaultTrash.numbered(wanted, n, isFolder: isFolder)
			n += 1
			guard n < 10_000 else { throw Failure.badChoice(wanted) }
		}
	}

	// MARK: - Deleting for good

	/// Delete item `name` of Documents/.Trash for good (asked first).
	static func purge(name: String, documents: URL) throws {
		guard isItemName(name) else { throw Failure.badItem(name) }
		let trash = try trashFolder(documents)
		let url = trash.appendingPathComponent(name)
		guard VaultPaths.entryExists(url.path) else { throw Failure.notFound(name) }
		var coordinationError: NSError?
		var failure: Error?
		NSFileCoordinator().coordinate(writingItemAt: url, options: .forDeleting, error: &coordinationError) { at in
			do { try FileManager.default.removeItem(at: at) } catch { failure = error }
		}
		if let coordinationError { throw coordinationError }
		if let failure { throw failure }
	}

	/// Every item of Documents/.Trash for good (asked first). How many went.
	@discardableResult
	static func empty(documents: URL) throws -> Int {
		guard let trash = try? trashFolder(documents),
			let names = try? FileManager.default.contentsOfDirectory(atPath: trash.path) else { return 0 }
		var count = 0
		for name in names where isItemName(name) {
			try purge(name: name, documents: documents)
			count += 1
		}
		return count
	}

	// MARK: - Pieces

	/// An item's name: one component, no dot name, no NUL or slash.
	static func isItemName(_ name: String) -> Bool {
		!name.isEmpty && !name.hasPrefix(".") && !name.contains("/") && !name.contains("\0") && !name.contains("\\")
	}

	/// Documents/.Trash, a real folder (never a link).
	private static func trashFolder(_ documents: URL) throws -> URL {
		let url = documents.appendingPathComponent(folder, isDirectory: true)
		var st = stat()
		guard lstat(url.path, &st) == 0 else { throw Failure.notFound(folder) }
		guard (st.st_mode & S_IFMT) == S_IFDIR else { throw Failure.linkedTrash }
		return url
	}
}

/// One vault's note history (.clew/history/<note path>/<stamp><ext>), read once.
struct HistoryIndex {
	let vault: URL
	/// Note path → its snapshot files, newest last (stamps sort).
	let snapshots: [String: [URL]]

	static func isTracked(_ name: String) -> Bool {
		["md", "jmd", "canvas"].contains((name as NSString).pathExtension.lowercased())
	}

	init(vault: URL) {
		self.vault = vault
		let root = vault.appendingPathComponent(".clew/history", isDirectory: true)
		var found: [String: [URL]] = [:]
		let fm = FileManager.default
		if VaultTrash.isRealDirectory(root), let walker = fm.enumerator(atPath: root.path) {
			while let rel = walker.nextObject() as? String {
				let url = root.appendingPathComponent(rel)
				// A snapshot: a file whose folder is a note path (tracked name).
				guard !VaultTrash.isRealDirectory(url) else { continue }
				let note = (rel as NSString).deletingLastPathComponent
				guard !note.isEmpty, Self.isTracked(note) else { continue }
				found[note, default: []].append(url)
			}
		}
		snapshots = found.mapValues { $0.sorted { $0.lastPathComponent < $1.lastPathComponent } }
	}

	/// Note paths with history whose file name is `name`.
	func notes(named name: String) -> [String] {
		snapshots.keys.filter { ($0 as NSString).lastPathComponent == name }.sorted()
	}

	/// Note paths with history ending with `/suffix` (or equal to it).
	func notes(endingWith suffix: String) -> [String] {
		snapshots.keys.filter { $0 == suffix || $0.hasSuffix("/" + suffix) }.sorted()
	}

	/// EXACT: a snapshot's bytes are `data`'s; LIKELY: at least half of the
	/// non-blank lines of each — `data` and the newest snapshot — are the
	/// other's; else nil.
	func strength(of data: Data, as path: String) -> EarlierTrash.Strength? {
		guard let files = snapshots[path], !files.isEmpty else { return nil }
		let digest = SHA256.hash(data: data)
		for file in files where (try? Data(contentsOf: file)).map({ SHA256.hash(data: $0) == digest }) == true {
			return .exact
		}
		guard let newest = files.last.flatMap({ try? Data(contentsOf: $0) }) else { return nil }
		let a = Self.lines(data), b = Self.lines(newest)
		guard !a.isEmpty, !b.isEmpty else { return nil }
		let shared = Double(a.intersection(b).count)
		return shared / Double(a.count) >= 0.5 && shared / Double(b.count) >= 0.5 ? .likely : nil
	}

	static func lines(_ data: Data) -> Set<String> {
		let text = String(decoding: data, as: UTF8.self)
		return Set(text.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })
	}
}
