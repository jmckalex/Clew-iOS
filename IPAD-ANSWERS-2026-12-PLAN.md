# The owner's iPad answers (2026-12-01/02): the record

The owner answered the iPad questions in Clew-boss's window on
2026-12-01 (typed, through the question dialog), and the follow-ups on
2026-12-02. This chain builds them, off origin/main f0849c2 (the sync to
Clew-app 6341c9e), one `[ci skip]` commit per phase, each measured in the
simulator on the build before it and on its own. Clew-boss verified every
phase on clean archives, with mutants of its own, before the next one
began. Nothing is pushed until Clew-boss checks the tip.

| Phase | Branch | Commit | What |
|---|---|---|---|
| p1 | `ipad-answers-p1-settings` | 0ee2c53 | Settings in a narrow pane |
| p2 | `ipad-answers-p2-autocorrect` | 8757498 | Autocorrect's attribute at once |
| p4 | `ipad-answers-p4-trash` | e7c1fce | Delete by where the vault is; the vault's trash |
| p5 | `ipad-answers-p5-earlier` | 989e045 | "Deleted Before This Update" |
| p5b | `ipad-answers-p5b-fixes` | 2c18fed | Two matching tests, the intro's words |
| p3 | `ipad-answers-p3-replace` | ab37572 | Replace in "Export notes as PDF" |
| p6 | `ipad-answers-p6-record` | this | This record, HANDOVER; `npm test` names its files |

## The questions and the answers

1. **Settings in a narrow pane: "(B) Adapt".** The sidebar of pages where the
   view is wide enough; below that, the iPad's own pattern — a list of
   pages with search, a tap opening the page, and Back.
2. **"Correct spelling automatically": "(A) Show it, off".** As the 6341c9e
   sync built it, off by default, its hint saying the keyboard may correct
   inside code and maths. Clew-boss's condition for the attribute lag
   (finding 1 of that sync): fix it on the iPad if the owner chose (A) and
   Clew-app had not — both held, so p2, in the shape Clew-app then built
   upstream (its item (c), 20fdba6).
3. **Replace in "Export notes as PDF": "Replaced PDFs folder"**, then D3:
   "One folder at the top, with additional metadata stored in a hidden file
   so that if a PDF is restored it goes back to the correct subfolder".
4. **Delete in a local vault: "iPad trash folder"**, then D1 "Hidden .trash"
   (with "Deleted notes…" to restore from), D2 "Never" (no automatic
   emptying), and — on restoring — "I thought I asked to store, in .Trash,
   a hidden metadata file which noted the full path, in the Vault, from
   where each file came from, so it could be restored to its original
   location, rather than just the top folder."
5. **After the measurement below:** rule "(A) By where the vault is", and
   for what was already deleted, "Recover via history".

## The measurement that changed the plan

The plan rested on "iOS has no Trash for a local folder: trashItem fails
with 3328". That was measured in a probe binary spawned with `simctl` —
not in the app. Measured in the app (p4's before run,
tools/sim-trash-checks.mjs, the whole data container read on the Mac):
`FileManager.trashItem` **succeeds** in Clew's Documents and moves the item
into the container's own `Documents/.Trash` — flat (its folder lost),
shared by every vault, shown neither by Clew nor by the Files app's
browsing. So Delete had never erased a note there; it hid it. Whether the
Files app's Recently Deleted lists `Documents/.Trash` is a device check.

The owner's rule (A) follows: decide by where the vault (or the export
folder) is — its root's `URLResourceKey.isUbiquitousItemKey` — not by
whether trashItem succeeds.

Two more measurements, in the app, shaped p5:

- iOS names a second item in `Documents/.Trash` as Keep Both does
  ("Ann.md", "Ann 2.md"); a folder keeps its tree.
- Clew's note history (upstream's history.js, `.clew/history/<note
  path>/<stamp><ext>`) is the version BEFORE each save: a note saved v1, then
  v2, then deleted, is v2 in the trash and v1 in history. The text as
  deleted is normally not in history, so a match on exact content alone
  would almost never be found.

## p1 — Settings in a narrow pane (0ee2c53)

- `src/shim/settings-narrow.js`: the state per view (a ResizeObserver on the
  VIEW, so Split View and the sidebars count; below 600 px narrow), Back,
  a search's results for the one page tapped, "No setting matches" in the
  list, a page asked for (openSettings) shown, Settings opened narrow on the
  list. A pure reducer, tested.
- `scripts/build.js#narrowSettingsPatch`: five calls into upstream's view,
  tested to be the only change, and found in the built bundle.
- WebKit: a CSS custom highlight set while its text was hidden draws
  nothing once shown; setting the same Highlight again does not help, a
  new `Highlight` over the same ranges does (measured).
- Simulator (`sim-settings-checks.mjs`, a 276 px pane): before 12/22 (a
  150 px sidebar beside a 126 px page), after 22/22 (list and page 276 px,
  rows 44 px).
- Upstream candidate: the view adapts by its own width on every host.

## p2 — autocorrect's attribute at once (8757498)

- `scripts/build.js#autocorrectSubscribePatch` and
  `#noteAutocorrectSubscribePatch`: `autocorrect()` takes `subscribe`; its
  plugin dispatches a no-op effect when `enabled(state)` flips;
  `noteAutocorrect` passes the settings store — spellcheck.js's own way.
- Simulator (`attr`): before on=off (right only after the next update),
  21/22; after on=on, back=off, 22/22.
- **Retired by the next sync:** Clew-app 20fdba6 has it upstream (the
  refresh only where there is no checker — the iPad).

## p4 — Delete by where the vault is; the vault's trash (e7c1fce)

- `VaultTrash.swift`: `delete(rel:in:isUbiquitous:systemTrash:resolve:)` —
  a local vault straight into `<vault>/.trash/<when>/<its path>`, trashItem
  never asked; iCloud: trashItem, the vault's .trash when that fails; never
  removeItem. A hidden record per deletion, `.clew-deleted.json`
  `{format, version, path, kind, deleted}`, written atomically (a temp
  renamed in, coordinated); one that cannot be written never stops a
  delete (the layout is read instead); an unreadable one kept aside as
  `.bad-<when>` when its item is restored. Restore: back where it was,
  folders remade, Keep Both numbering, an exclusive rename (never over
  anything, never merged). Purge and Empty: Clew's entries of .trash only; a
  .trash that is a link is never used.
- `.trash` because every Clew walk already leaves it out (the Mac's
  vault-excludes.js, vault-model.js, vault-files.js; the iPad's walk skips
  dot names) and it is Obsidian's vault trash. One record per deletion
  rather than one shared file: written once, a bad one costs one item.
- The shim: the device moves first, then the mirror (a failed move leaves
  the note shown — the mirror went first before); a restore into the mirror
  and the explorer at once, binaries too. "Deleted notes…" on the
  explorer's empty space and the palette; Delete Now and Empty ask in the
  sheet.
- Simulator (`sim-trash-checks.mjs`): before 3/12 (Delete hid notes in
  `Documents/.Trash`); after 12/12, the only copy of a deleted note in the
  whole container the vault's `.trash/<when>/` one, beside its record.

## p5 — "Deleted Before This Update" (989e045, 2c18fed)

- `EarlierTrash.swift`: `Documents/.Trash`'s items, each matched against
  the Documents vaults' history — a NAME (or less iOS's " 2"), GONE NOW at
  that path, and EXACT (a snapshot's sha256) or LIKELY (half the non-blank
  lines of each, item and newest snapshot); a folder by its notes. The
  strongest wins; equals are offered (up to three), the owner picks. A
  single LIKELY match says "likely" plainly beside the top folder. Restore
  there — in that vault, another vault too — or the open vault's top
  folder; Purge and Empty only `Documents/.Trash`'s own items. No device
  path leaves Swift.
- Simulator (`sim-earlier-checks.mjs`, `Documents/.Trash` seeded as an older
  build leaves it, two vaults' history): before 0/9, after 9/9.
- 2c18fed: two cases Clew-boss's mutants found untested (a short note's
  lines all in a longer snapshot is not LIKELY; a folder whose place still
  exists is not offered), and the intro said for what it is.

## p3 — Replace in "Export notes as PDF" (ab37572)

- `ReplacedPDFs.swift`: a local folder's old PDF to `<folder>/Replaced
  PDFs/<its batch path>` (numbered, never over anything), with the record
  `Replaced PDFs/.replaced.json` `{format "clew-replaced-pdfs", version,
  entries [{file, from, replaced}]}`: written whole, pruned of PDFs gone,
  its names held to NotesExportFolder's rules and `from` never under
  Replaced PDFs; a non-record kept aside as `.bad-<when>` and read as empty;
  a write that fails never blocks the export (said). Restore: back where
  the record says (numbered, folders remade); the folder goes only when
  nothing but its record is left (a stray or a `.bad` keeps it and the
  record).
- FSBridge: `exportPrintToFolder`'s `replace` — after the new PDF is made,
  an iCloud folder's old one to the Trash, a local one's (or a refusing
  Trash's) aside. `replacedPick` holds a picked folder for the sheet;
  nothing is written outside it.
- The driver: Replace, Keep Both, Cancel, worded for where the old ones go;
  the result's `replacedTo` and `recordFailed`; the shared sheet's line
  patched (`exportNotesReplacedPatch`). "Deleted notes…" gains "Replaced
  PDFs" (this vault's folders, another through the picker); a Replaced PDFs
  folder's menu, "Restore PDFs…".
- Simulator (`sim-replace-checks.mjs`): before 0/9 (Replace not offered),
  after 9/9 — including the original old PDF back byte for byte, the
  record's place for a numbered one, and a picked folder outside the vault
  restored inside itself.

## Checks at the tip

- npm: 981 pass, 2 skipped — the same on a first run and every run after.
  Until p6, `npm test` was a bare `node --test`, whose default glob runs
  `**/test/**/*.{js,mjs}` too: the build's own dist/test/services.js
  counted on every run, and p2's bundle of the patched autocorrect.js
  (written into dist/test/) on every run after the first — 978 on a clean
  first run, 979 later (Clew-boss found it by diffing the two runs' test
  names). Now the script names `tests/*.test.js`, and the bundle is written
  to dist/check/.
- Swift (`npm run test:swift`): all 12 suites — VaultTrash 128,
  EarlierTrash 66, ReplacedPDFs 44, DemoSync 50 among them.
- Simulator, on the tip's build: settings 22/22, explorer 12/12, trash
  12/12, earlier 9/9, replace 9/9, export-notes 12/12.
- Mutants: Clew-boss's and mine; each that survived was closed by a test
  (the lists are in each phase's report to Clew-boss).

## Not measured, for the owner's device

- Does the Files app's Recently Deleted list Clew's `Documents/.Trash`?
- Does trashItem work in an iCloud vault (Delete), and in an iCloud export
  folder (Replace)? The simulator has no iCloud.
- "deleted <date>" for an earlier item is the item's ctime, the move into
  the trash on a device (the seeding time in the simulator).
- The keyboard's autocorrect inside code and maths (before the 0.12.1 App
  Store release).
- Settings in Split View and Slide Over (p1 measured the sidebars only).

## For the next sync

Clew-app has upstreamed what retires these patches (Clew-boss, 2026-12-02;
numbered as in scripts/build.js at f0849c2):

- (a) af9f319: 487–492, the Spelling hint (needs `host.touchFirst`).
- (b) f4725a4: 400–401, 407–408, 409–410, 411–418, 419–420, 423–425,
  426–428, 471–478 (the shim sets `window.clew.host = { touchFirst: true,
  lacks: ['office', 'shell', 'updates', 'pdf-fonts'] }`).
- (c) 20fdba6: p2's patches, whole.
- (d) b2d0ffa: 502–512, the autocorrect hint.
- Still the iPad's: 429–434, 443–449, 457–468.

Upstream candidates from this chain: Settings adapting by its own width
(p1's patch); the export sheet naming where replaced PDFs went (p3's).
