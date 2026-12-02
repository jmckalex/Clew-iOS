// Unit tests for ios/Clew/Sources/ReplacedPDFs.swift — Replace's "Replaced
// PDFs" in a local folder (the owner's D3: one folder at the top, a hidden
// record so a PDF goes back to its subfolder): the move aside, the record
// (atomic, confined, a bad one kept aside, never blocking), what is listed
// when record and folder disagree, and restore (numbered, never over
// anything; the folder gone only when nothing but its record is left).
// Temp directories only.   npm run test:swift
import Foundation

var passed = 0
var failed = 0
func check(_ condition: Bool, _ name: String, line: Int = #line) {
	if condition { passed += 1 } else { failed += 1; print("FAIL [\(line)] \(name)") }
}
func throwsFailure(_ name: String, line: Int = #line, _ body: () throws -> Void) -> ReplacedPDFs.Failure? {
	do { try body(); check(false, "\(name): did not throw", line: line); return nil } catch let f as ReplacedPDFs.Failure {
		passed += 1
		return f
	} catch {
		check(false, "\(name): threw \(error)", line: line)
		return nil
	}
}

let fm = FileManager.default
let scratch = fm.temporaryDirectory.appendingPathComponent("replaced-pdfs-tests-\(UUID().uuidString)", isDirectory: true)
defer { try? fm.removeItem(at: scratch) }
var count = 0
func folder(_ files: [String: String] = [:]) -> URL {
	count += 1
	let url = scratch.appendingPathComponent("Marked essays \(count)", isDirectory: true)
	try! fm.createDirectory(at: url, withIntermediateDirectories: true)
	for (rel, text) in files { put(url, rel, text) }
	return url
}
func put(_ root: URL, _ rel: String, _ text: String) {
	let url = root.appendingPathComponent(rel)
	try! fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
	try! text.write(to: url, atomically: true, encoding: .utf8)
}
func read(_ root: URL, _ rel: String) -> String? { try? String(contentsOf: root.appendingPathComponent(rel), encoding: .utf8) }
func exists(_ root: URL, _ rel: String) -> Bool { fm.fileExists(atPath: root.appendingPathComponent(rel).path) }
func names(_ url: URL) -> [String] { ((try? fm.contentsOfDirectory(atPath: url.path)) ?? []).sorted() }
func record(_ f: URL) -> [String: Any]? {
	(try? JSONSerialization.jsonObject(with: Data(contentsOf: f.appendingPathComponent("Replaced PDFs/.replaced.json")))) as? [String: Any]
}
let t0 = Date(timeIntervalSince1970: 1_764_601_462)

// MARK: - Aside, and the record

do {
	let f = folder(["Ann.pdf": "old ann", "Week 1/Ann.pdf": "old week ann"])
	let a = try! ReplacedPDFs.moveAside(name: "Ann.pdf", in: f, at: t0)
	check(a == ReplacedPDFs.Aside(file: "Ann.pdf", recordFailed: false) && !exists(f, "Ann.pdf") && read(f, "Replaced PDFs/Ann.pdf") == "old ann", "aside: \(a)")
	let w = try! ReplacedPDFs.moveAside(name: "Week 1/Ann.pdf", in: f, at: t0.addingTimeInterval(1))
	check(w.file == "Week 1/Ann.pdf" && read(f, "Replaced PDFs/Week 1/Ann.pdf") == "old week ann", "its subfolder kept beneath")
	// A second replace of the same name: numbered.
	put(f, "Ann.pdf", "newer ann")
	let a2 = try! ReplacedPDFs.moveAside(name: "Ann.pdf", in: f, at: t0.addingTimeInterval(2))
	check(a2.file == "Ann 2.pdf" && read(f, "Replaced PDFs/Ann.pdf") == "old ann" && read(f, "Replaced PDFs/Ann 2.pdf") == "newer ann", "numbered, never over the first")
	let entries = (record(f)?["entries"] as? [[String: Any]]) ?? []
	check(record(f)?["format"] as? String == "clew-replaced-pdfs" && entries.count == 3, "the record: \(entries)")
	check(entries.contains { $0["file"] as? String == "Ann 2.pdf" && $0["from"] as? String == "Ann.pdf" }, "a numbered one's place recorded")
	check(names(f.appendingPathComponent("Replaced PDFs")).filter { $0.contains("tmp") }.isEmpty, "no temp left")
	// Listed newest first, each with where it goes back.
	let list = ReplacedPDFs.list(in: f)
	check(list.map(\.file) == ["Ann 2.pdf", "Week 1/Ann.pdf", "Ann.pdf"] && list.map(\.from) == ["Ann.pdf", "Week 1/Ann.pdf", "Ann.pdf"] && list.allSatisfy(\.hasRecord), "listed: \(list.map(\.file))")

	// MARK: Restore
	put(f, "Ann.pdf", "newest ann") // the new one sits where it came from
	let r = try! ReplacedPDFs.restore(file: "Ann 2.pdf", in: f)
	check(r == ReplacedPDFs.Restored(to: "Ann 2.pdf", folderGone: false) && read(f, "Ann.pdf") == "newest ann" && read(f, "Ann 2.pdf") == "newer ann", "beside the new one, numbered: \(r)")
	try! fm.removeItem(at: f.appendingPathComponent("Week 1"))
	let rw = try! ReplacedPDFs.restore(file: "Week 1/Ann.pdf", in: f)
	check(rw.to == "Week 1/Ann.pdf" && read(f, "Week 1/Ann.pdf") == "old week ann", "its subfolder made again: \(rw)")
	let last = try! ReplacedPDFs.restore(file: "Ann.pdf", in: f)
	check(last.to == "Ann 3.pdf" && last.folderGone && !exists(f, "Replaced PDFs"), "the last one: numbered, and the folder gone with only its record left: \(last)")
	check(throwsFailure("restored twice") { _ = try ReplacedPDFs.restore(file: "Ann.pdf", in: f) } == .notFound("Replaced PDFs"), "nothing left")
}

// MARK: - When the record and the folder disagree

do {
	let f = folder(["A.pdf": "a", "B.pdf": "b", "Sub/C.pdf": "c"])
	for n in ["A.pdf", "B.pdf", "Sub/C.pdf"] { _ = try! ReplacedPDFs.moveAside(name: n, in: f, at: t0) }
	// B deleted by hand in Files: not listed, pruned at the next write.
	try! fm.removeItem(at: f.appendingPathComponent("Replaced PDFs/B.pdf"))
	// One dropped in by hand: listed with no record, back to its own path.
	put(f, "Replaced PDFs/Stray.pdf", "stray")
	let list = ReplacedPDFs.list(in: f)
	check(Set(list.map(\.file)) == ["A.pdf", "Sub/C.pdf", "Stray.pdf"], "a hand-deleted one not listed: \(list.map(\.file))")
	check(list.first { $0.file == "Stray.pdf" }.map { !$0.hasRecord && $0.from == "Stray.pdf" } == true, "no record: its own path")
	put(f, "D.pdf", "d")
	_ = try! ReplacedPDFs.moveAside(name: "D.pdf", in: f, at: t0)
	let files = Set(((record(f)?["entries"] as? [[String: Any]]) ?? []).compactMap { $0["file"] as? String })
	check(files == ["A.pdf", "Sub/C.pdf", "D.pdf"], "pruned at the next write: \(files)")
	// A record that is not one: kept aside, read as empty, the export goes on.
	try! "{nope".write(to: f.appendingPathComponent("Replaced PDFs/.replaced.json"), atomically: true, encoding: .utf8)
	check(ReplacedPDFs.list(in: f).allSatisfy { !$0.hasRecord }, "a bad record: every PDF by its own path")
	let bad = names(f.appendingPathComponent("Replaced PDFs")).filter { $0.hasPrefix(".replaced.json.bad-") }
	check(bad.count == 1, "kept aside: \(bad)")
	put(f, "E.pdf", "e")
	check((try? ReplacedPDFs.moveAside(name: "E.pdf", in: f, at: t0)) != nil, "a bad record never blocks an export")
	check(((record(f)?["entries"] as? [[String: Any]]) ?? []).count == 1, "a fresh record")
	// A record write that fails: the move happened, said.
	put(f, "F.pdf", "f")
	ReplacedPDFs.failRecordWritesForTesting = true
	let ff = try? ReplacedPDFs.moveAside(name: "F.pdf", in: f, at: t0)
	ReplacedPDFs.failRecordWritesForTesting = false
	check(ff?.recordFailed == true && read(f, "Replaced PDFs/F.pdf") == "f", "the record could not be written: the PDF still went aside, and it says so")
	// Entries naming anything outside: ignored.
	let poison: [String: Any] = ["format": "clew-replaced-pdfs", "version": 1, "entries": [
		["file": "A.pdf", "from": "../../escape.pdf"], ["file": "../x.pdf", "from": "x.pdf"], ["file": "Sub/C.pdf", "from": "Replaced PDFs/C.pdf"], ["file": "D.pdf", "from": ".hidden/D.pdf"],
	]]
	try! JSONSerialization.data(withJSONObject: poison).write(to: f.appendingPathComponent("Replaced PDFs/.replaced.json"))
	let safe = ReplacedPDFs.list(in: f)
	check(safe.allSatisfy { !$0.hasRecord && $0.from == $0.file }, "entries naming outside the folder, or into Replaced PDFs, ignored: \(safe.map { "\($0.file)←\($0.from)" })")
	let back = try! ReplacedPDFs.restore(file: "A.pdf", in: f)
	check(back.to == "A.pdf" && read(f, "A.pdf") == "a" && !fm.fileExists(atPath: scratch.appendingPathComponent("escape.pdf").path), "restored inside, never outside")
	// The folder stays while anything but the record is in it (a .bad, a stray).
	for file in ReplacedPDFs.list(in: f).map(\.file) { _ = try! ReplacedPDFs.restore(file: file, in: f) }
	check(exists(f, "Replaced PDFs") && names(f.appendingPathComponent("Replaced PDFs")).contains { $0.hasPrefix(".replaced.json.bad-") }, "a .bad keeps the folder")
	check(exists(f, "Replaced PDFs/.replaced.json"), "and its record: nothing of the folder is removed while anything else is in it")
}

// Refusals.
do {
	let f = folder(["A.pdf": "a"])
	for bad in ["", "../A.pdf", "/A.pdf", ".h/A.pdf", "a\\b.pdf", "A.md", "Replaced PDFs/A.pdf"] {
		check(throwsFailure("aside \(bad)") { _ = try ReplacedPDFs.moveAside(name: bad, in: f) } == .badName(bad), "refused: \(bad.debugDescription)")
	}
	check(throwsFailure("missing") { _ = try ReplacedPDFs.moveAside(name: "Gone.pdf", in: f) } == .notFound("Gone.pdf"), "a PDF not there")
	let elsewhere = scratch.appendingPathComponent("Elsewhere \(UUID().uuidString)", isDirectory: true)
	try! fm.createDirectory(at: elsewhere, withIntermediateDirectories: true)
	try! fm.createSymbolicLink(at: f.appendingPathComponent("Replaced PDFs"), withDestinationURL: elsewhere)
	check(throwsFailure("linked") { _ = try ReplacedPDFs.moveAside(name: "A.pdf", in: f) } == .linkedFolder, "a linked Replaced PDFs: refused")
	check(read(f, "A.pdf") == "a" && names(elsewhere).isEmpty && ReplacedPDFs.list(in: f).isEmpty, "nothing through the link")
}

// A file appearing between restore's look and its move: numbered past.
do {
	let f = folder(["Ivy.pdf": "old ivy"])
	_ = try! ReplacedPDFs.moveAside(name: "Ivy.pdf", in: f, at: t0)
	var planted = false
	VaultTrash.beforeRestoreMoveForTesting = { target in
		guard !planted else { return }
		planted = true
		try! "arrived".write(to: target, atomically: false, encoding: .utf8)
	}
	let got = try? ReplacedPDFs.restore(file: "Ivy.pdf", in: f)
	VaultTrash.beforeRestoreMoveForTesting = nil
	check(planted && got?.to == "Ivy 2.pdf" && read(f, "Ivy.pdf") == "arrived" && read(f, "Ivy 2.pdf") == "old ivy", "never over a file that arrived: \(String(describing: got))")
}

print("ReplacedPDFs: \(passed) passed, \(failed) failed")
exit(failed == 0 ? 0 : 1)
