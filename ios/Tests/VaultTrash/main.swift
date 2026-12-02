// Unit tests for ios/Clew/Sources/VaultTrash.swift — the vault's own trash
// (the owner's answer of 2026-12-01: "iPad trash folder", hidden .trash,
// never emptied by itself): what goes in and where, what the sheet lists,
// putting back (numbered, never over anything), and that nothing outside
// the trash is ever deleted. Temp directories only.
//   npm run test:swift
import Foundation

var passed = 0
var failed = 0
func check(_ condition: Bool, _ name: String, line: Int = #line) {
	if condition { passed += 1 } else { failed += 1; print("FAIL [\(line)] \(name)") }
}
func throwsFailure(_ name: String, line: Int = #line, _ body: () throws -> Void) -> VaultTrash.Failure? {
	do { try body(); check(false, "\(name): did not throw", line: line); return nil } catch let f as VaultTrash.Failure {
		passed += 1
		return f
	} catch {
		check(false, "\(name): threw \(error)", line: line)
		return nil
	}
}

let fm = FileManager.default
let scratch = fm.temporaryDirectory.appendingPathComponent("vault-trash-tests-\(UUID().uuidString)", isDirectory: true)
defer { try? fm.removeItem(at: scratch) }
var vaultCount = 0
/// A fresh vault with `files` (rel → text).
func vault(_ files: [String: String] = [:]) -> URL {
	vaultCount += 1
	let root = scratch.appendingPathComponent("Vault \(vaultCount)", isDirectory: true)
	try! fm.createDirectory(at: root, withIntermediateDirectories: true)
	for (rel, text) in files {
		let url = root.appendingPathComponent(rel)
		try! fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
		try! text.write(to: url, atomically: true, encoding: .utf8)
	}
	return root
}
/// The vault's path check, as VaultStore.resolve does it lexically.
func resolver(_ root: URL) -> (String) throws -> URL {
	{ rel in
		let url = root.appendingPathComponent(rel).standardizedFileURL
		guard url.path.hasPrefix(root.standardizedFileURL.path + "/") else { throw VaultTrash.Failure.refused(rel) }
		return url
	}
}
func read(_ root: URL, _ rel: String) -> String? { try? String(contentsOf: root.appendingPathComponent(rel), encoding: .utf8) }
func exists(_ root: URL, _ rel: String) -> Bool { fm.fileExists(atPath: root.appendingPathComponent(rel).path) }
func names(_ url: URL) -> [String] { ((try? fm.contentsOfDirectory(atPath: url.path)) ?? []).sorted() }
let utc = TimeZone(identifier: "UTC")!
let t0 = Date(timeIntervalSince1970: 1_764_601_462) // 2025-12-01 15.04.22 UTC

// MARK: - Names

check(VaultTrash.stamp(t0, timeZone: utc) == "2025-12-01 15.04.22", "a deletion's folder: its local date and time, no colon")
check(VaultTrash.date(ofStamp: "2025-12-01 15.04.22", timeZone: utc) == t0, "read back")
check(VaultTrash.date(ofStamp: "2025-12-01 15.04.22 3", timeZone: utc) == t0, "read back, numbered")
for not in ["Old notes", "2025-12-01", "2025-12-01 15:04:22", "x2025-12-01 15.04.22"] {
	check(VaultTrash.date(ofStamp: not) == nil, "not a deletion's folder: \(not)")
}
for good in ["Ann.md", "Essays/Ann.md", "Essays", ".clew/snippets/x.css", "a b/é.md", ".trashy/x.md"] {
	check(VaultTrash.isVaultPath(good), "a vault path: \(good)")
}
for bad in ["", ".trash", ".trash/x.md", "/Ann.md", "../Ann.md", "a/../../b", "a//b", "./a", "a/./b", "a\\b", "a\0b", "Essays/"] {
	check(!VaultTrash.isVaultPath(bad), "not a vault path: \(bad.debugDescription)")
}
for good in [".trash/2025-12-01 15.04.22", ".trash/2025-12-01 15.04.22 2", ".trash/Old"] {
	check(VaultTrash.isEntryId(good), "an entry id: \(good)")
}
for bad in [".trash", ".trash/", ".trash/a/b", "Notes/2025-12-01 15.04.22", ".trash/..", ".trash/.hidden", "../.trash/x", ".trash/a\0"] {
	check(!VaultTrash.isEntryId(bad), "not an entry id: \(bad.debugDescription)")
}
check(VaultTrash.numbered("Ann.md", 2, isFolder: false) == "Ann 2.md", "a note numbered")
check(VaultTrash.numbered("Essays/Ann.md", 3, isFolder: false) == "Essays/Ann 3.md", "in its folder")
check(VaultTrash.numbered("Essays", 2, isFolder: true) == "Essays 2", "a folder numbered whole")
check(VaultTrash.numbered("v1.2", 2, isFolder: true) == "v1.2 2", "a folder's dot is no extension")
check(VaultTrash.numbered(".bashrc", 2, isFolder: false) == ".bashrc 2", "a dot name keeps its dot")

// MARK: - Into the trash

do {
	let root = vault(["Essays/Ann.md": "Ann's essay", "Essays/Bob.md": "Bob's", "Top.md": "top"])
	let id = try! VaultTrash.move(rel: "Essays/Ann.md", in: root, at: t0, resolve: resolver(root))
	let stamp = VaultTrash.stamp(t0)
	check(id == ".trash/\(stamp)", "the entry id: \(id)")
	check(!exists(root, "Essays/Ann.md"), "gone from where it was")
	check(read(root, ".trash/\(stamp)/Essays/Ann.md") == "Ann's essay", "under its date, at its own path, as it was")
	check(read(root, "Essays/Bob.md") == "Bob's", "its neighbour untouched")
	let record = (try? JSONSerialization.jsonObject(with: Data(contentsOf: root.appendingPathComponent(".trash/\(stamp)/.clew-deleted.json")))) as? [String: Any]
	check(record?["path"] as? String == "Essays/Ann.md" && record?["kind"] as? String == "file" && record?["format"] as? String == "clew-deleted",
		"its record: \(String(describing: record))")

	// The same second again: its own folder.
	let id2 = try! VaultTrash.move(rel: "Top.md", in: root, at: t0, resolve: resolver(root))
	check(id2 == ".trash/\(stamp) 2", "two deletions in one second: \(id2)")
	// A folder, whole.
	let id3 = try! VaultTrash.move(rel: "Essays", in: root, at: t0.addingTimeInterval(60), resolve: resolver(root))
	check(read(root, "\(id3)/Essays/Bob.md") == "Bob's", "a folder moves whole")
	let rec3 = (try? JSONSerialization.jsonObject(with: Data(contentsOf: root.appendingPathComponent("\(id3)/.clew-deleted.json")))) as? [String: Any]
	check(rec3?["kind"] as? String == "folder", "recorded as a folder")

	// The sheet's list: newest first, each where it was.
	let list = VaultTrash.list(in: root)
	check(list.map(\.path) == ["Essays", "Top.md", "Essays/Ann.md"], "newest first: \(list.map(\.path))")
	check(list.map(\.isFolder) == [true, false, false] && list.allSatisfy(\.hasRecord), "folders and records")
	check(list.last?.deletedMs == (t0.timeIntervalSince1970 * 1000).rounded(), "when, from the record")
}

// The trash and what is in it are never moved into it; nothing that is not there.
do {
	let root = vault(["A.md": "a"])
	try! VaultTrash.move(rel: "A.md", in: root, at: t0, resolve: resolver(root))
	check(throwsFailure("the trash itself") { try VaultTrash.move(rel: ".trash", in: root, resolve: resolver(root)) } == .refused(".trash"), "refused: .trash")
	let inside = ".trash/\(VaultTrash.stamp(t0))/A.md"
	check(throwsFailure("in the trash") { try VaultTrash.move(rel: inside, in: root, resolve: resolver(root)) } == .refused(inside), "refused: inside it")
	check(throwsFailure("missing") { try VaultTrash.move(rel: "Gone.md", in: root, resolve: resolver(root)) } == .notFound("Gone.md"), "a missing item")
	check(throwsFailure("escaping") { try VaultTrash.move(rel: "../x.md", in: root, resolve: resolver(root)) } == .refused("../x.md"), "refused: outside")
	check(names(root.appendingPathComponent(".trash")).count == 1, "no folder left by a refusal")
}

// A .trash that is a link is never used: nothing goes through it.
do {
	let root = vault(["A.md": "a"])
	let elsewhere = scratch.appendingPathComponent("Elsewhere \(UUID().uuidString)", isDirectory: true)
	try! fm.createDirectory(at: elsewhere, withIntermediateDirectories: true)
	try! fm.createSymbolicLink(at: root.appendingPathComponent(".trash"), withDestinationURL: elsewhere)
	check(throwsFailure("linked trash") { try VaultTrash.move(rel: "A.md", in: root, resolve: resolver(root)) } == .linkedTrash, "refused: .trash is a link")
	check(read(root, "A.md") == "a" && names(elsewhere).isEmpty, "the note stays, nothing written through the link")
	check(VaultTrash.list(in: root).isEmpty, "a linked trash lists nothing")
	check(throwsFailure("purge through a link") { try VaultTrash.purge(id: ".trash/x", in: root) } == .linkedTrash, "purge refused through a link")
}

// MARK: - Putting back

do {
	let root = vault(["Essays/Ann.md": "old Ann", "Essays/Bob.md": "Bob", "Notes/Keep.md": "keep"])
	let ann = try! VaultTrash.move(rel: "Essays/Ann.md", in: root, at: t0, resolve: resolver(root))
	// Free: back where it was.
	check(try! VaultTrash.restore(id: ann, in: root, resolve: resolver(root)) == "Essays/Ann.md", "back at its own path")
	check(read(root, "Essays/Ann.md") == "old Ann", "as it was")
	check(!exists(root, ann), "its dated folder gone once only the record was left")

	// Taken now: numbered beside it, the new one untouched.
	let ann2 = try! VaultTrash.move(rel: "Essays/Ann.md", in: root, at: t0.addingTimeInterval(1), resolve: resolver(root))
	try! "new Ann".write(to: root.appendingPathComponent("Essays/Ann.md"), atomically: true, encoding: .utf8)
	check(try! VaultTrash.restore(id: ann2, in: root, resolve: resolver(root)) == "Essays/Ann 2.md", "a name taken: numbered")
	check(read(root, "Essays/Ann.md") == "new Ann" && read(root, "Essays/Ann 2.md") == "old Ann", "never over the one there")

	// Its folder gone meanwhile: made again.
	let bob = try! VaultTrash.move(rel: "Essays/Bob.md", in: root, at: t0.addingTimeInterval(2), resolve: resolver(root))
	try! fm.removeItem(at: root.appendingPathComponent("Essays"))
	check(try! VaultTrash.restore(id: bob, in: root, resolve: resolver(root)) == "Essays/Bob.md", "its folder made again")
	check(read(root, "Essays/Bob.md") == "Bob", "and the note in it")

	// A folder over a folder of that name: numbered whole, never merged.
	let notes = try! VaultTrash.move(rel: "Notes", in: root, at: t0.addingTimeInterval(3), resolve: resolver(root))
	try! fm.createDirectory(at: root.appendingPathComponent("Notes"), withIntermediateDirectories: true)
	try! "other".write(to: root.appendingPathComponent("Notes/Other.md"), atomically: true, encoding: .utf8)
	check(try! VaultTrash.restore(id: notes, in: root, resolve: resolver(root)) == "Notes 2", "a folder numbered whole")
	check(read(root, "Notes 2/Keep.md") == "keep" && names(root.appendingPathComponent("Notes")) == ["Other.md"], "not merged")

	// Gone, or not an entry: said.
	check(throwsFailure("restored twice") { _ = try VaultTrash.restore(id: notes, in: root, resolve: resolver(root)) } == .notFound(notes), "an entry already restored")
	check(throwsFailure("bad id") { _ = try VaultTrash.restore(id: ".trash/../Notes", in: root, resolve: resolver(root)) } == .badEntry(".trash/../Notes"), "a bad id")
	check(VaultTrash.list(in: root).isEmpty, "nothing left to list")
}

// Something else left in a dated folder (put there in Files): the folder
// stays after a restore, with it.
do {
	let root = vault(["A.md": "a"])
	let a = try! VaultTrash.move(rel: "A.md", in: root, at: t0, resolve: resolver(root))
	try! "stray".write(to: root.appendingPathComponent("\(a)/Stray.txt"), atomically: true, encoding: .utf8)
	check(try! VaultTrash.restore(id: a, in: root, resolve: resolver(root)) == "A.md", "restored")
	check(read(root, "\(a)/Stray.txt") == "stray", "the stray file kept, and its folder")
	check(exists(root, "\(a)/.clew-deleted.json"), "and its record: nothing of the folder is removed while anything else is in it")
}

// With no record: read down to where it branches; a record whose item is
// gone (moved by hand) lists nothing; another app's items are left out.
do {
	let root = vault(["Old.md": "obsidian's"])
	let trash = root.appendingPathComponent(".trash")
	try! fm.createDirectory(at: trash, withIntermediateDirectories: true)
	try! fm.moveItem(at: root.appendingPathComponent("Old.md"), to: trash.appendingPathComponent("Old.md")) // Obsidian's, flat
	let bare = trash.appendingPathComponent("2025-11-30 09.00.00/Week 1/Essays", isDirectory: true)
	try! fm.createDirectory(at: bare, withIntermediateDirectories: true)
	try! "a".write(to: bare.appendingPathComponent("A.md"), atomically: true, encoding: .utf8)
	try! "b".write(to: bare.appendingPathComponent("B.md"), atomically: true, encoding: .utf8)
	let lone = trash.appendingPathComponent("2025-11-30 10.00.00/Drafts", isDirectory: true)
	try! fm.createDirectory(at: lone, withIntermediateDirectories: true)
	try! "c".write(to: lone.appendingPathComponent("C.md"), atomically: true, encoding: .utf8)
	let moved = try! VaultTrash.move(rel: "Gone.md".isEmpty ? "" : { try! "g".write(to: root.appendingPathComponent("Gone.md"), atomically: true, encoding: .utf8); return "Gone.md" }(),
		in: root, at: t0, resolve: resolver(root))
	try! fm.removeItem(at: root.appendingPathComponent("\(moved)/Gone.md")) // taken out by hand in Files
	let list = VaultTrash.list(in: root)
	check(list.map(\.path) == ["Drafts/C.md", "Week 1/Essays"], "read down, newest first; the emptied one and Obsidian's left out: \(list.map(\.path))")
	check(list.allSatisfy { !$0.hasRecord }, "said to have no record")
	check(list.first?.deletedMs == (VaultTrash.date(ofStamp: "2025-11-30 10.00.00")!.timeIntervalSince1970 * 1000).rounded(), "when, from the folder's name")
	check(try! VaultTrash.restore(id: list[1].id, in: root, resolve: resolver(root)) == "Week 1/Essays", "restored by its folders")
	check(read(root, "Week 1/Essays/B.md") == "b", "whole")
	// Empty: Clew's entries (the listed one and the emptied one), not Obsidian's.
	check(try! VaultTrash.empty(in: root) == 2, "Empty: Clew's two")
	check(names(trash) == ["Old.md"], "Obsidian's item left: \(names(trash))")
	check(read(root, "Old.md") == nil && read(root, "Week 1/Essays/A.md") == "a", "nothing outside the trash touched")
}

// A file appearing between restore's look and its move (Clew-boss's gap,
// 2026-12-02): numbered past, never written over — the move is exclusive
// (EEXIST); FileManager's own refusal (Cocoa's fileWriteFileExists) would end
// the restore with an error instead.
do {
	let root = vault(["Essays/Ann.md": "old Ann"])
	let ann = try! VaultTrash.move(rel: "Essays/Ann.md", in: root, at: t0, resolve: resolver(root))
	var planted = false
	VaultTrash.beforeRestoreMoveForTesting = { target in
		guard !planted else { return }
		planted = true
		try! "arrived meanwhile".write(to: target, atomically: false, encoding: .utf8)
	}
	let got = try? VaultTrash.restore(id: ann, in: root, resolve: resolver(root))
	VaultTrash.beforeRestoreMoveForTesting = nil
	check(planted && got == "Essays/Ann 2.md", "a file arriving meanwhile: numbered past: \(String(describing: got))")
	check(read(root, "Essays/Ann.md") == "arrived meanwhile" && read(root, "Essays/Ann 2.md") == "old Ann", "the arrival untouched")
	// The move itself: exclusive refuses an existing target with EEXIST.
	let from = root.appendingPathComponent("From.md"), to = root.appendingPathComponent("To.md")
	try! "from".write(to: from, atomically: true, encoding: .utf8)
	try! "to".write(to: to, atomically: true, encoding: .utf8)
	var code = 0
	do { try VaultTrash.coordinatedMove(from, to: to, exclusive: true) } catch let e as NSError where e.domain == NSPOSIXErrorDomain { code = e.code } catch {}
	check(code == Int(EEXIST) && read(root, "To.md") == "to" && read(root, "From.md") == "from", "exclusive: EEXIST, nothing overwritten, nothing moved")
}

// MARK: - Rule (A): by where the vault is

do {
	let root = vault(["Local.md": "local", "Cloud.md": "cloud", "Fails.md": "fails"])
	var asked: [String] = []
	// A local vault: straight into its .trash; the system's Trash never asked.
	let local = try! VaultTrash.delete(rel: "Local.md", in: root, isUbiquitous: false, at: t0,
		systemTrash: { asked.append($0.lastPathComponent) }, resolve: resolver(root))
	check(local == .vault(".trash/\(VaultTrash.stamp(t0))") && asked.isEmpty, "local: the vault's .trash, the system never asked (\(local), \(asked))")
	check(read(root, ".trash/\(VaultTrash.stamp(t0))/Local.md") == "local", "local: there")
	// An iCloud vault: the system's Trash.
	let systemBin = scratch.appendingPathComponent("System Trash \(UUID().uuidString)", isDirectory: true)
	try! fm.createDirectory(at: systemBin, withIntermediateDirectories: true)
	let cloud = try! VaultTrash.delete(rel: "Cloud.md", in: root, isUbiquitous: true, at: t0,
		systemTrash: { try fm.moveItem(at: $0, to: systemBin.appendingPathComponent($0.lastPathComponent)) }, resolve: resolver(root))
	check(cloud == .system && !exists(root, "Cloud.md") && names(systemBin) == ["Cloud.md"], "iCloud: the system's Trash")
	check(VaultTrash.list(in: root).map(\.path) == ["Local.md"], "iCloud: nothing in the vault's .trash")
	// An iCloud vault whose Trash refuses: the vault's own, never erased.
	let fails = try! VaultTrash.delete(rel: "Fails.md", in: root, isUbiquitous: true, at: t0,
		systemTrash: { _ in throw CocoaError(.featureUnsupported) }, resolve: resolver(root))
	check(fails == .vault(".trash/\(VaultTrash.stamp(t0)) 2") && read(root, "\(".trash/\(VaultTrash.stamp(t0)) 2")/Fails.md") == "fails", "iCloud, Trash refusing: the vault's .trash")
	check(throwsFailure("rule A: the trash") { _ = try VaultTrash.delete(rel: ".trash", in: root, isUbiquitous: false, systemTrash: { _ in }, resolve: resolver(root)) } == .refused(".trash"), "refused: the trash, either branch")
	check(throwsFailure("rule A: the trash, iCloud") { _ = try VaultTrash.delete(rel: ".trash", in: root, isUbiquitous: true, systemTrash: { _ in }, resolve: resolver(root)) } == .refused(".trash"), "refused: the trash, iCloud")
}

// The record: written whole (no temp left); one that cannot be written never
// stops the delete; an unreadable one is kept aside when its item comes back.
do {
	let root = vault(["Essays/Ann.md": "a", "Essays/Bob.md": "b", "Cal.md": "c"])
	let a = try! VaultTrash.move(rel: "Essays/Ann.md", in: root, at: t0, resolve: resolver(root))
	check(names(root.appendingPathComponent(a)) == [".clew-deleted.json", "Essays"], "the record and the item, no temp left: \(names(root.appendingPathComponent(a)))")
	VaultTrash.failRecordWritesForTesting = true
	let b = try? VaultTrash.move(rel: "Essays/Bob.md", in: root, at: t0.addingTimeInterval(1), resolve: resolver(root))
	VaultTrash.failRecordWritesForTesting = false
	check(b != nil && !exists(root, "Essays/Bob.md") && read(root, "\(b ?? "")/Essays/Bob.md") == "b", "no record written: the delete still happened")
	let listed = VaultTrash.list(in: root).first { $0.id == b }
	check(listed?.path == "Essays/Bob.md" && listed?.hasRecord == false, "listed from its layout: \(String(describing: listed))")
	// An unreadable record.
	let c = try! VaultTrash.move(rel: "Cal.md", in: root, at: t0.addingTimeInterval(2), resolve: resolver(root))
	try! "{not json".write(to: root.appendingPathComponent("\(c)/.clew-deleted.json"), atomically: true, encoding: .utf8)
	check(VaultTrash.list(in: root).first { $0.id == c }?.hasRecord == false, "an unreadable record: the layout read instead")
	check(try! VaultTrash.restore(id: c, in: root, resolve: resolver(root)) == "Cal.md", "restored by its layout")
	let aside = names(root.appendingPathComponent(c))
	check(aside.count == 1 && aside[0].hasPrefix(".clew-deleted.json.bad-"), "the unreadable record kept aside, its folder kept: \(aside)")
	check(VaultTrash.list(in: root).allSatisfy { $0.id != c }, "and no longer listed")
	check(try! VaultTrash.restore(id: b!, in: root, resolve: resolver(root)) == "Essays/Bob.md", "a record-less one restored where it was")
}

// MARK: - Deleting for good: an entry of the trash, and nothing else

do {
	let root = vault(["A.md": "a", "Keep/B.md": "b"])
	let a = try! VaultTrash.move(rel: "A.md", in: root, at: t0, resolve: resolver(root))
	try! VaultTrash.purge(id: a, in: root)
	check(!exists(root, a) && VaultTrash.list(in: root).isEmpty, "Delete Now: gone")
	for bad in ["Keep", ".trash", ".trash/../Keep", "Keep/B.md", ".trash/.clew-deleted.json"] {
		check(throwsFailure("purge \(bad)") { try VaultTrash.purge(id: bad, in: root) } == .badEntry(bad), "refused: \(bad)")
	}
	try! fm.createDirectory(at: root.appendingPathComponent(".trash/Obsidian folder"), withIntermediateDirectories: true)
	check(throwsFailure("not Clew's") { try VaultTrash.purge(id: ".trash/Obsidian folder", in: root) } == .badEntry(".trash/Obsidian folder"), "refused: not Clew's")
	check(throwsFailure("missing entry") { try VaultTrash.purge(id: ".trash/2025-01-01 00.00.00", in: root) } == .notFound(".trash/2025-01-01 00.00.00"), "a missing entry")
	check(read(root, "Keep/B.md") == "b", "nothing outside the trash touched")
}

print("VaultTrash: \(passed) passed, \(failed) failed")
exit(failed == 0 ? 0 : 1)
