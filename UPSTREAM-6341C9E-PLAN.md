# Upstream sync to Clew-app 6341c9e (2026-12-01)

Clew-boss's brief relayed the owner's words, spoken to the voice session at
12:38 on 1 December and confirmed at the keyboard: "Hey Claude, can you
please ask Clew-iOS to bring the iOS version of the app up to date with all
of the new features?"

- **The range:** c37ce1c..6341c9e, 50 commits and 150 files, read by sha with
  `git archive`.
- **The chain:** off origin/main 8e20535. Everything here is local and
  `[ci skip]`, for ONE TestFlight push once Clew-boss has verified the
  chain. Clew-boss accepted the plan, and p2 in principle.
- **Not part of this sync:** Replace in "Export notes as PDF", and Delete in
  a local vault. Both wait on the owner's answers of 24 November.

## The range, read for the iPad

- **Engine:** jmarkdown 794cc9c becomes 8ce758d, passing fd9df17 and 85eefad.
  - @begin/@end pairing skips fenced code, and reads fences as marked does.
  - New: quote-joins.js and the `Joined quotes` option, which is off in the
    engine.
- **Pins unchanged:** mp-tikz-wasm, zeta, EmbedPDF.
- **New npm dependencies:** none.
- **New IPC:** SPELL_INFO only.
- **New preload API:** `window.clew.spelling`. It is desktop's, and the
  iPad has none, by design (autocorrect.js).
- **The sync by itself:**
  - The first build at 6341c9e fails in one file: the iPad's patches to the
    rewritten Settings view.
  - The other patched files the range touches still match: builtin.js,
    clew-canvas-view.js, indexer.js.
  - indexer.js's CACHE_VERSION goes from 5 to 7, so the iPad re-indexes
    once, as the Mac does.

## The chain

| Phase | Branch | Commit | Vendor at |
|---|---|---|---|
| p1 | `sync-6341c9e-p1-engine` | d538a13 | 42762c1 |
| p2 | `sync-6341c9e-p2-engine-deps` | bd53c5e | 42762c1 |
| p3 | `sync-6341c9e-p3-reading` | 740bcda | a2a0e7b |
| p4 | `sync-6341c9e-p4-settings` | f35ce30 | 6341c9e |
| p6 | `sync-6341c9e-p6-record` | this record and HANDOVER | |

Notes on the chain:
- p1's branch keeps the name it was created under; the plan called it
  `-p1-env`.
- p5, the narrow Settings layout, waits on Q1.

### p1: environments in live edit (Clew-app 4505906..42762c1)

**Upstream:**
- ┌/└ rules per level;
- bodies drawn without the indentation the engine strips;
- pairing and numbering by name;
- the clew-only head;
- ⌥⌘E with the name typed once;
- an environment's two names linked (live edit only);
- one rule for fenced code;
- jmarkdown fd9df17 and 85eefad.

**No host code.**
- ⌥⌘E's touch route is the toolbar's "Block…" and the `//` menu, both built
  from format-spec.js's Block group, which now has "Environment".
- In portrait with both sidebars open, "Block…" is in the toolbar's "…"
  overflow. The check goes through it.

**Tests:**
- jmarkdown-constructs, numbering and live-model are upstream's at
  42762c1. The iPad's numbering and live-model had each fallen a test
  behind.
- Upstream's new code-fences, env-rules, env-insert, env-link,
  live-env-dedent and env-pairing.
- env-pairing builds each note with the iPad's preview engine
  (tools/render-note.mjs) in place of desktop's Node watch-worker. It fails
  when the engine's environments are hidden from it.

**Export notes as PDF into the vault's root (4505906):**
- The iPad's batch already tells the explorer about a folder at the vault's
  top (export-notes.js, `inVault` '').
- Now measured: Keep Both over an Essay.pdf already on disk writes
  "Essay 2.pdf". It is in the explorer at once, and the old file is as it
  was.
- Found on the way: the iPad's NOTE_WRITE answers once the mirror has the
  note, and the disk write follows.
  - So a batch run within moments of Clew writing a same-named PDF does
    not see that PDF in its clash check.
  - The exclusive rename still refuses it, and nothing is overwritten.
  - It is pre-existing and by design. The scenario flushes the write
    first.

### p2: the engine's dependencies as the Mac ships them (Clew-app efab71a)

**The gap:** the iPad bundled the engine with Clew-iOS's ROOT lockfile. 59
of the engine's production packages were at other versions:

| Package | iPad | Mac |
|---|---|---|
| marked | 16.4.2 | 16.2.1 |
| marked-footnote | 1.4.0 | 1.2.4 |
| highlight.js | 11.12.0 | 11.11.1 |
| mathjs | 14.9.1 | 14.4.0 |
| cheerio | 1.2.0 | 1.0.0 |

**Measured, the Mac's output the reference:**
- The seed vault and Clew-app's study vault, 78 notes, went through the
  iPad's preview engine (HTML) and its LaTeX export, with each set.
- **Every file is identical.** A second run of the old set was identical
  to the first, so nothing varies from run to run.
- So no note differs. The change is for parity, as Clew-boss asked.

**Built:**
- vendor/jmarkdown/package-lock.json is Clew-app's; sync-upstream copies it.
- scripts/engine-deps.js (`npm run engine-deps`):
  - installs it into vendor/jmarkdown/node_modules with Clew-app's
    command;
  - `npm ci` only, with no fallback;
  - stamps the install.
- That folder is never committed (.gitignore's `node_modules`).
- ios/ci_scripts/ci_post_clone.sh runs it after `npm ci`. A failure fails
  the cloud build.
- scripts/build.js:
  - refuses to bundle the engine unless the stamp says this package.json
    and lockfile were installed by `npm ci`;
  - resolves src/worker/shims/require-registry.js's imports (highlight.js,
    citation-js) from the engine's node_modules;
  - refuses an engine or export bundle that carries a package twice, or
    takes one of the engine's from the root.

**Found on the way:**
- Installed naively, the lockfile put highlight.js (and moo) into the
  bundle twice: the registry's copy from the root, the engine's own from
  its lockfile.
- figures.js's MetaPost grammar would then have gone to a copy
  marked-highlight never asks, so ```metapost show=code would come out
  unhighlighted, silently.
- tests/engine-worker.test.js now renders that block through the iPad's
  worker, and fails on a two-copy bundle (mutation checked). The guard
  refuses such a build (mutation checked).

**Bundle sizes:**

| Bundle | Before | After |
|---|---|---|
| engine-worker.js | 3,822,775 | 3,705,247 |
| export-worker.js | 3,725,038 | 3,607,541 |
| app | 1,716,278 | 1,716,278 (unchanged) |

- entities is no longer in the bundle twice.
- No package is carried twice now.

### p3: reading and writing (Clew-app 5046097..a2a0e7b)

**Upstream:**
- link previews open in a new tab, and a link inside one is followed;
- spell checking in the editor;
- `{{name}}` chips;
- paragraphs spaced or indented;
- a callout's box ends at its last `>` line;
- jmarkdown 8ce758d, with Joined quotes on.

**The iPad's work:**
- **src/shim/settings.js:** upstream's new keys and defaults:
  - `spellcheck: true`;
  - `spellcheckLanguages: []`;
  - `linkPreviewOpens: 'new-tab'`;
  - `readingParagraphs: 'spaced'`.

  Link previews stay off by default, because touch has no hover.
- **SPELL_INFO** answers `chooseLanguages: false`. Settings shows the switch
  alone, as on a Mac.
- **Settings → Spelling's hint, in iPad words** (scripts/build.js):
  - An iPad's web view gives "MacIntel", so the Mac's hint would show.
  - The patch says only what the simulator shows. How a marked word's
    suggestions are reached waits for a device.
- **src/shim/engine-config.js:** `'Joined quotes': true`, render-service.js's
  line, before the note's header. A note's own `false` still wins. The
  LaTeX export takes it from export-config.js.
- **src/shim/print-pdf.js#lightThemeScript carries `paragraphs`,** as
  main/print-pdf.js now does. That covers:
  - the note's reading-view PDF;
  - the book's print;
  - the HTML share;
  - Export notes as PDF.

  Correcting the plan: the HTML share prints from the same hidden page as
  the PDF, not from the page drawn on screen, so it needed this too.

**Tests:**
- link-at and live-model are upstream's at a2a0e7b.
- Upstream's new header-vars and paragraph-indents run on the iPad's
  preview engine.
- Also upstream's new spell-ranges and export-config.
- New: joined-quotes-config, the iPad's HTML and LaTeX, and a note's
  `false`.
- services: the defaults, SPELL_INFO, the hint, and paragraphs in each
  printer call.
- export-notes.
- Three mutations, each caught:
  - Joined quotes off;
  - paragraphs ignored;
  - no hint patch.

### p4: Settings, autocorrect, Ctrl-L (Clew-app ad09075..6341c9e)

**Settings as pages, with search:**
- Upstream's sidebar is the baseline.
- scripts/build.js still drops:
  - the update check;
  - the LaTeX engine row;
  - "TikZ and MetaPost figures in exports";
  - the PDF viewer (CJK) group.
- **Pages dropped:**
  - **Office documents:** there is no LibreOffice.
  - **Shell:** there is no PTY. Its font row had shown on the iPad before,
    unnoticed, in the old LaTeX section.
- **Two intros said for the iPad:**
  - General: "How Clew looks and opens things."
  - Export & PDF: "Exports to HTML, LaTeX and PDF, and the TeX they use."

**Autocorrect:** `autocorrect: false`, upstream's default.
- On the iPad it is the KEYBOARD's. With no `window.clew.spelling`,
  autocorrect.js sets `autocorrect="on"` on the editor, where CodeMirror's
  own is `"off"`.
- So the row is a real switch here. Its hint says so, and says the
  keyboard may correct inside code and maths too.
- Shown or hidden is Q2.
- **Measured:** the attribute follows the setting at the editor's next
  update (any transaction; a tap's selection is one), not at once.
  - autocorrect.js subscribes to nothing, where spellcheck.js subscribes to
    its own setting.
  - It is an upstream candidate below, and left for Q2's answer.

**Ctrl-L** is bound on the iPad too, for a hardware keyboard, because
navigator.platform is "MacIntel".

**Tests:**
- autocorrect, joined-quotes (on the iPad's preview engine),
  settings-search and tex-fragments are upstream's at 6341c9e.
- services checks the pages, intros and hints in the bundle, and fails with
  the Office page put back. It also checks the autocorrect default.

## Checks at the tip (f35ce30)

Run once more, whole, at the tip: every count below is that run's.

- **npm test:** 953 pass, 2 skipped.
- **Swift:** 517 pass. No Swift changed.
- **The Release build compiles,** and its binary has no smoke strings.
- **Every build.js patch anchor holds.**

### Simulator (iPad Pro 11" M4, headless)

Every run ended with the app uninstalled and the simulator shut down.

**Synthetic input, and its limits:**
- tools/sim-smoke.mjs now emulates a Clew-app scenario's `__clewSmokeInput`
  queue in the page:
  - keys with real keyCodes, through CodeMirror's own iOS key path for
    Enter and Backspace;
  - execCommand typing;
  - pointer and mouse events, a press focusing what it lands on.
- That is not the touch screen, the on-screen keyboard or a hardware
  keyboard.
- Clicks inside a preview's frame are not emulated.

**Clew-app's scenarios run verbatim** (tools/sim-upstream-scenarios.mjs,
judged against the Mac's values in smoke/README.md):
- **Every line the README quotes matches:**
  - live-env-dedent, live-env-spaces, live-env-nesting, env-insert,
    env-link, paragraphs and live-vars;
  - joined-quote (MATCH~: the README elides its live line).
  - paragraphs' `from=` and `printed` lines, and joined-quote's `done`, are
    ones the README does not quote.
  - The README writes a no-break space as a space, and `|` as `\|`.
  - The reading-view half of paragraphs and live-vars is a frame script on
    the Mac. The iPad's harness does not run one in the cross-origin
    preview, so paragraphs is measured in the iPad's own PDFs instead
    (below).
- **live-clew-only:** head, nested, frame and table match.
  - "typed" matches once `\|` is read as `|`.
  - "box" is 7 lines, foot=6, as on the Mac. The bottom is 283 px against
    162, because the iPad's narrower pane wraps the text.
  - "revealed" is foot=25 against 26, a font-metric pixel.
- **settings-nav:**
  - steps 1, 2, 4, 6 and 9 match;
  - steps 5, 8, 10 and 11 are MATCH~ (the README quotes only their head);
  - step 3 differs by design: dim=9 and highlights=6 against 11 and 9,
    because the iPad has 10 pages, not 12, and its hints say "spell" fewer
    times;
  - step 7 likewise: dim=10 against 12.
- **recenter:** the line goes to the pane's middle (0 and 1 px against the
  Mac's 0), with the cursor kept and nothing selected. The distance before
  is 465 px against 343: the pane's height.
- **link-preview-open:** its queue could not be replayed here. Every hover
  waited 15 s for a preview that never came. Measured instead, in the
  settings checks (below):
  - a mousemove over a link, as a trackpad gives, shows the preview;
  - Open goes to a new tab and keeps Hover.md;
  - with 'this-tab' it goes in place.

**The iPad's own checks:**
- **tools/sim-explorer-checks.mjs:** 12/12.
- **sim-clew-only-checks:** 5/5.
- **sim-export-notes-checks:** 12/12, the vault's root included.
- **sim-env-checks:** 7/7.
  - The toolbar's route: "…" → "Block…" → "Environment".
  - The name typed once is in both lines, and Return goes to the body.
  - Live edit draws it as "Lemma 1".
  - An `@end(theorem)` in a fence closes nothing, in reading view and
    live edit.
- **sim-reading-checks:** 8/8.
  - **Spelling:** `spellcheck="true"` on the editor in both modes. Prose is
    checked. A code span, maths, a link's target and a citation are
    `spellcheck="false"` or drawn as a widget. The setting off and on works.
  - **Paragraphs, read from the iPad's own PDFs (pdftotext -bbox):**
    - Spaced: every paragraph at x=43.2, with a 32.8-pt step between
      paragraphs against a 20-pt line pitch.
    - Indented: the paragraph after the heading at 43.2; the next ones at
      62.4; the step exactly the line pitch.
  - **HTML share:** indented, its page says `data-paragraphs="indented"`.
  - **Callout:** it ends at its last `>` line, in reading view and live
    edit.
- **sim-settings-checks:** 11/11.
  - The pages, less Office documents and Shell.
  - General and Export & PDF as above.
  - Spelling: the two switches with the iPad's hints, and no languages row.
  - Search: "spell" finds the Editor page's two rows; "zzqx" finds
    nothing, every page dimmed.
  - openSettings('trusted-vaults') opens that page.
  - The autocorrect attribute.
  - Link previews with a trackpad's hover.
  - The Q1 screenshots.

## Questions for the owner (through Clew-boss)

**Q1: Settings on the iPad.**
- Upstream's sidebar is clamp(150px, 24%, 216px). At the iPad's full width
  it reads well. In a narrow pane it does not: measured with both sidebars
  open, the pane is 276 px, the sidebar 150 and the page 126, one word to a
  line, with the controls cut off.
- **(A)** Upstream's sidebar everywhere.
- **(B) Recommended:**
  - the sidebar from about 600 px;
  - below that, the iPad's list-and-page pattern: the page list with the
    search at its top, where a tap opens the page under "‹ Settings".
- **(C)** Something else.
- Screenshots in scratchpad/s16/q1-settings/:
  1. upstream's sidebar at full width;
  2. upstream's sidebar in the narrow pane, option A;
  3. option B mocked up, the list;
  4. option B mocked up, a page.

**Q2: "Correct spelling automatically" on the iPad.**
- **(A) Recommended:** shown, off by default, in the words above.
- **(B)** Hidden.
- If (A): autocorrect.js's refresh (below), and a device measurement of the
  keyboard in code and maths before release.

## Upstream candidates

Each patch can go once its candidate lands; the patch lines are in
scripts/build.js.

1. **The Spelling hints could read renderer/lib/host.js#touchFirst** in
   place of navigator.platform. The two hint patches then go.
2. **The settings view could ask the host which pages it has** (Office
   documents, Shell). The six page and intro patches then go.
3. **autocorrect.js could refresh its attribute when `autocorrect`
   changes,** as spellcheck.js refreshes for `spellcheck`. On the Mac the
   attribute is never set, so only the iPad sees the lag.

## Not measured

- WKWebView's spelling marks and the way to their suggestions.
- The keyboard's autocorrection, in prose, code and maths.
- ⌥⌘E and Ctrl-L on a real hardware keyboard.
- Link previews with a real trackpad.
- Settings in real Split View and Slide Over. The narrow pane measured is
  Clew's own, with both sidebars open.
- A real iPad, for all of this.
