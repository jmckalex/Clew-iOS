// Unit tests for ios/Clew/Sources/EarlierTrash.swift — "Deleted before this
// update": what Documents/.Trash holds from before rule (A), matched against
// the vaults' note history (name, gone now, EXACT or LIKELY text), the owner
// picking on a tie, and that nothing outside Documents/.Trash is deleted and
// nothing is restored outside a vault. Temp directories only.
//   npm run test:swift
import Foundation

var passed = 0
var failed = 0
func check(_ condition: Bool, _ name: String, line: Int = #line) {
	if condition { passed += 1 } else { failed += 1; print("FAIL [\(line)] \(name)") }
}
func throwsFailure(_ name: String, line: Int = #line, _ body: () throws -> Void) -> EarlierTrash.Failure? {
	do { try body(); check(false, "\(name): did not throw", line: line); return nil } catch let f as EarlierTrash.Failure {
		passed += 1
		return f
	} catch {
		check(false, "\(name): threw \(error)", line: line)
		return nil
	}
}

let fm = FileManager.default
let scratch = fm.temporaryDirectory.appendingPathComponent("earlier-trash-tests-\(UUID().uuidString)", isDirectory: true)
defer { try? fm.removeItem(at: scratch) }
func put(_ root: URL, _ rel: String, _ text: String) {
	let url = root.appendingPathComponent(rel)
	try! fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
	try! text.write(to: url, atomically: true, encoding: .utf8)
}
func read(_ root: URL, _ rel: String) -> String? { try? String(contentsOf: root.appendingPathComponent(rel), encoding: .utf8) }
func exists(_ root: URL, _ rel: String) -> Bool { fm.fileExists(atPath: root.appendingPathComponent(rel).path) }
/// A snapshot of `note` in `vault`'s history, as history.js names it.
func snapshot(_ vault: URL, _ note: String, _ stamp: String, _ text: String) {
	let ext = (note as NSString).pathExtension
	put(vault, ".clew/history/\(note)/\(stamp).\(ext)", text)
}

let essay = "# Ann\n\nThe first paragraph of Ann's essay.\n\nThe second paragraph.\n\nThe third paragraph.\n"
let essayEdited = "# Ann\n\nThe first paragraph of Ann's essay.\n\nThe second paragraph, longer now.\n\nThe third paragraph.\n"

var documentsCount = 0
/// A fresh Documents: vaults A and B (each with a .clew), and its .Trash.
func documents() -> (docs: URL, a: URL, b: URL, trash: URL) {
	documentsCount += 1
	let docs = scratch.appendingPathComponent("Documents \(documentsCount)", isDirectory: true)
	let a = docs.appendingPathComponent("Vault A", isDirectory: true)
	let b = docs.appendingPathComponent("Vault B", isDirectory: true)
	put(a, ".clew/workspace.json", "{}")
	put(b, ".clew/workspace.json", "{}")
	let trash = docs.appendingPathComponent(".Trash", isDirectory: true)
	try! fm.createDirectory(at: trash, withIntermediateDirectories: true)
	return (docs, a, b, trash)
}

// MARK: - Names

check(EarlierTrash.namesFor("Ann.md", isFolder: false) == ["Ann.md"], "a name")
check(EarlierTrash.namesFor("Ann 2.md", isFolder: false) == ["Ann 2.md", "Ann.md"], "iOS's second: also the name less its number")
check(EarlierTrash.namesFor("Lone 3", isFolder: true) == ["Lone 3", "Lone"], "a folder's")
check(EarlierTrash.namesFor("2026.md", isFolder: false) == ["2026.md"], "a number alone is the name")
for bad in ["", ".x", "a/b", "..", "a\0b"] { check(!EarlierTrash.isItemName(bad), "not an item name: \(bad.debugDescription)") }

// MARK: - Matching

do {
	let (docs, a, b, trash) = documents()
	// EXACT: the trashed text is a snapshot's (a note restored, then deleted).
	snapshot(a, "Essays/Ann.md", "2026-11-01 10.00.00", essay)
	put(trash, "Ann.md", essay)
	// LIKELY: the newest snapshot is the version before the last save.
	snapshot(a, "Notes/Bob.md", "2026-11-01 10.00.00", "# Bob\n\nold\n")
	snapshot(a, "Notes/Bob.md", "2026-11-02 10.00.00", essay.replacingOccurrences(of: "Ann", with: "Bob"))
	put(trash, "Bob.md", essayEdited.replacingOccurrences(of: "Ann", with: "Bob"))
	// No history.
	put(trash, "Cat.md", "# Cat\n")
	// Two candidates, equally strong: the same name, from two folders.
	snapshot(a, "X/Dan.md", "2026-11-01 10.00.00", "# Dan\n\nshared line\n")
	snapshot(a, "Y/Dan.md", "2026-11-01 10.00.00", "# Dan\n\nshared line\n")
	put(trash, "Dan.md", "# Dan\n\nshared line\n")
	// Another vault's history.
	snapshot(b, "Eve.md", "2026-11-01 10.00.00", "# Eve\n")
	put(trash, "Eve.md", "# Eve\n")
	// iOS's "Ann 2.md": the name less its number matches.
	snapshot(a, "Other/Gus.md", "2026-11-01 10.00.00", "# Gus\n")
	put(trash, "Gus 2.md", "# Gus\n")
	// Not gone: the note is still there, so it is not where this came from.
	snapshot(a, "Fay.md", "2026-11-01 10.00.00", "# Fay\n")
	put(a, "Fay.md", "# Fay\n")
	put(trash, "Fay.md", "# Fay\n")
	// A name with different text: no match.
	snapshot(a, "Hal.md", "2026-11-01 10.00.00", "# Hal\n\nsomething else entirely\n")
	put(trash, "Hal.md", "# Hal is here\n\nnothing in common\n")
	// A line or so in common is not a likely match: under half of each.
	snapshot(a, "Ken.md", "2026-11-01 10.00.00", "# Ken\n\none\n\ntwo\n\nthree\n")
	put(trash, "Ken.md", "# Ken\n\nfour\n\nfive\n\nsix\n")
	// A short note whose every line is in a much longer snapshot: under half
	// of the snapshot's lines, so not LIKELY (Clew-boss's gap, 2026-12-02).
	snapshot(a, "Joe.md", "2026-11-01 10.00.00", "# Joe\n\none\n\ntwo\n\nthree\n\nfour\n\nfive\n\nsix\n")
	put(trash, "Joe.md", "# Joe\n\none\n")
	// A folder whose place is still there in the vault: not where it came from.
	snapshot(a, "Kept/Note.md", "2026-11-01 10.00.00", "# Note\n")
	put(a, "Kept/Other.md", "still here")
	put(trash, "Kept/Note.md", "# Note\n")
	// A folder, by its notes.
	snapshot(a, "Archive/Lone/Old.md", "2026-11-01 10.00.00", "# Old\n")
	snapshot(a, "Archive/Lone/Older.md", "2026-11-01 10.00.00", "# Older\n")
	put(trash, "Lone/Old.md", "# Old\n")
	put(trash, "Lone/Older.md", "# Older\n")
	put(trash, "Lone/picture.png", "png")
	// Not a note: no history.
	put(trash, "Scan.pdf", "%PDF")

	let vaults = EarlierTrash.vaults(in: docs)
	check(vaults.map(\.lastPathComponent) == ["Vault A", "Vault B"], "the Documents vaults: \(vaults.map(\.lastPathComponent))")
	let items = Dictionary(uniqueKeysWithValues: EarlierTrash.list(documents: docs, vaults: vaults).map { ($0.name, $0) })
	let said = { (name: String) in items[name]?.candidates.map { "\($0.vaultName):\($0.path):\($0.strength.word):\($0.matched)" } ?? ["missing"] }
	check(said("Ann.md") == ["Vault A:Essays/Ann.md:exact:1"], "exact: \(said("Ann.md"))")
	check(said("Bob.md") == ["Vault A:Notes/Bob.md:likely:1"], "likely, by the newest snapshot: \(said("Bob.md"))")
	check(said("Cat.md") == [], "no history: none")
	check(said("Dan.md") == ["Vault A:X/Dan.md:exact:1", "Vault A:Y/Dan.md:exact:1"], "a tie: both offered: \(said("Dan.md"))")
	check(said("Eve.md") == ["Vault B:Eve.md:exact:1"], "another vault's history: \(said("Eve.md"))")
	check(said("Gus 2.md") == ["Vault A:Other/Gus.md:exact:1"], "iOS's numbered copy: \(said("Gus 2.md"))")
	check(said("Fay.md") == [], "a note still there is no candidate")
	check(said("Hal.md") == [], "the name, but not the text: none")
	check(said("Ken.md") == [], "a heading in common, under half the lines: none")
	check(said("Joe.md") == [], "all its lines in a longer snapshot, under half of the snapshot's: none")
	check(said("Kept") == [], "a folder whose place is still there: none")
	check(said("Lone") == ["Vault A:Archive/Lone:exact:2"] && items["Lone"]?.isFolder == true, "a folder, by its notes: \(said("Lone"))")
	check(said("Scan.pdf") == [], "a PDF: no history")

	// MARK: Restoring
	let open = b
	let ann = try! EarlierTrash.restore(name: "Ann.md", choice: 0, documents: docs, vaults: vaults, openVault: open)
	check(ann == EarlierTrash.Restored(vault: a, rel: "Essays/Ann.md", matched: true), "exact: back where it was, in its vault (not the open one): \(ann)")
	check(read(a, "Essays/Ann.md") == essay && !exists(trash, "Ann.md"), "the folder remade, the text as it was")
	let dan = try! EarlierTrash.restore(name: "Dan.md", choice: 1, documents: docs, vaults: vaults, openVault: open)
	check(dan.rel == "Y/Dan.md" && dan.vault == a, "a tie: the one picked: \(dan)")
	let cat = try! EarlierTrash.restore(name: "Cat.md", choice: nil, documents: docs, vaults: vaults, openVault: open)
	check(cat == EarlierTrash.Restored(vault: open, rel: "Cat.md", matched: false) && read(b, "Cat.md") == "# Cat\n", "no match: the open vault's top folder")
	put(a, "Notes/Bob.md", "a new Bob")
	check(throwsFailure("Bob's candidate is no longer gone") { _ = try EarlierTrash.restore(name: "Bob.md", choice: 0, documents: docs, vaults: vaults, openVault: open) } == .badChoice("Bob.md"),
		"a candidate no longer offered (its note is back) is refused, never put over it")
	let bobTop = try! EarlierTrash.restore(name: "Bob.md", choice: nil, documents: docs, vaults: vaults, openVault: a)
	check(bobTop.rel == "Bob.md" && read(a, "Notes/Bob.md") == "a new Bob", "then the top folder, the new one kept")
	put(b, "Eve.md", "a newer Eve")
	let eve = try? EarlierTrash.restore(name: "Eve.md", choice: nil, documents: docs, vaults: vaults, openVault: b)
	check(eve?.rel == "Eve 2.md" && read(b, "Eve 2.md") == "# Eve\n" && read(b, "Eve.md") == "a newer Eve", "a clash: numbered, never over it: \(String(describing: eve))")
	let lone = try! EarlierTrash.restore(name: "Lone", choice: 0, documents: docs, vaults: vaults, openVault: open)
	check(lone.rel == "Archive/Lone" && read(a, "Archive/Lone/Older.md") == "# Older\n" && read(a, "Archive/Lone/picture.png") == "png", "a folder whole, where it was")
	check(throwsFailure("bad choice") { _ = try EarlierTrash.restore(name: "Gus 2.md", choice: 5, documents: docs, vaults: vaults, openVault: open) } == .badChoice("Gus 2.md"), "a choice not offered")
	check(throwsFailure("gone") { _ = try EarlierTrash.restore(name: "Ann.md", choice: 0, documents: docs, vaults: vaults, openVault: open) } == .notFound("Ann.md"), "restored already")
	for bad in ["../Vault A/Fay.md", ".hidden", "a/b"] {
		check(throwsFailure("restore \(bad)") { _ = try EarlierTrash.restore(name: bad, choice: nil, documents: docs, vaults: vaults, openVault: open) } == .badItem(bad), "refused: \(bad)")
	}

	// MARK: Deleting for good: Documents/.Trash's own items only
	try! EarlierTrash.purge(name: "Hal.md", documents: docs)
	check(!exists(trash, "Hal.md"), "Delete Now")
	for bad in ["../Vault A", ".", "..", "Vault A/Fay.md", ".DS_Store"] {
		check(throwsFailure("purge \(bad)") { try EarlierTrash.purge(name: bad, documents: docs) } == .badItem(bad), "refused: \(bad)")
	}
	check(throwsFailure("purge missing") { try EarlierTrash.purge(name: "Nobody.md", documents: docs) } == .notFound("Nobody.md"), "a missing item")
	let left = (try! fm.contentsOfDirectory(atPath: trash.path)).filter { !$0.hasPrefix(".") }.sorted()
	check(try! EarlierTrash.empty(documents: docs) == left.count, "Empty: every item (\(left))")
	check((try! fm.contentsOfDirectory(atPath: trash.path)).filter { !$0.hasPrefix(".") }.isEmpty, "the trash empty")
	check(read(a, "Fay.md") == "# Fay\n" && read(a, "Essays/Ann.md") == essay && read(b, "Cat.md") == "# Cat\n", "nothing in a vault touched")
}

// A file appearing between the look and the move: numbered past, untouched.
do {
	let (docs, a, _, trash) = documents()
	put(trash, "Ivy.md", "# Ivy\n")
	var planted = false
	VaultTrash.beforeRestoreMoveForTesting = { target in
		guard !planted else { return }
		planted = true
		try! "arrived".write(to: target, atomically: false, encoding: .utf8)
	}
	let got = try? EarlierTrash.restore(name: "Ivy.md", choice: nil, documents: docs, vaults: [a], openVault: a)
	VaultTrash.beforeRestoreMoveForTesting = nil
	check(planted && got?.rel == "Ivy 2.md" && read(a, "Ivy.md") == "arrived" && read(a, "Ivy 2.md") == "# Ivy\n", "numbered past, never over: \(String(describing: got))")
}

// A .Trash that is a link is never read from or deleted through.
do {
	let (docs, a, _, trash) = documents()
	try! fm.removeItem(at: trash)
	let elsewhere = scratch.appendingPathComponent("Elsewhere \(UUID().uuidString)", isDirectory: true)
	put(elsewhere, "Keep.md", "keep")
	try! fm.createSymbolicLink(at: trash, withDestinationURL: elsewhere)
	check(EarlierTrash.list(documents: docs, vaults: [a]).isEmpty, "a linked trash lists nothing")
	check(throwsFailure("purge through a link") { try EarlierTrash.purge(name: "Keep.md", documents: docs) } == .linkedTrash, "purge refused")
	check(throwsFailure("restore through a link") { _ = try EarlierTrash.restore(name: "Keep.md", choice: nil, documents: docs, vaults: [a], openVault: a) } == .linkedTrash, "restore refused")
	check(read(elsewhere, "Keep.md") == "keep", "untouched")
}

// No .Trash at all: nothing listed.
do {
	let (docs, a, _, trash) = documents()
	try! fm.removeItem(at: trash)
	check(EarlierTrash.list(documents: docs, vaults: [a]).isEmpty && (try? EarlierTrash.empty(documents: docs)) == 0, "no trash: nothing")
}

print("EarlierTrash: \(passed) passed, \(failed) failed")
exit(failed == 0 ? 0 : 1)
