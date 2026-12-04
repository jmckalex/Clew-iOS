# Upstream sync to Clew-app c40bdb7 (2026-12-04)

Clew-boss's notice of 4 December: "please start the next upstream sync, to
Clew-app c40bdb7. It's pushed, and GitHub's CI is green: 1568 tests, 0
fail."

- **The range:** 6341c9e..c40bdb7, 15 commits and 588 files, read by sha
  with `git archive`. 543 of the files are vendor/material-icons/: 542 new
  folder SVGs and VENDOR.md.
- **The chain:** off origin/main 9fe9ebe, the owner's iPad answers, pushed
  2026-12-02. Every commit is local and `[ci skip]`, for ONE TestFlight push
  on Clew-boss's word once it has verified the chain.
- **This commit (p0)** holds the plan and corrects HANDOVER §1, which still
  called the iPad-answers chain "LOCAL".

## The range, read for the iPad

| Commits | What | On the iPad |
|---|---|---|
| 9744480, 1eb84ca, 2d65b55 | Guide/Widgets.md, a reference page with every widget live; the demo history | seed-vault, by the sync |
| 17af136 | Live edit and source mode take a Meta Bind widget whole: engine/meta-bind-syntax.js, jmd/meta-bind-parser.js | no host code |
| 39d49bd, 2429a0a | A proof's ∎ on the proof's own last line (preview.css), with its test | the reading view, its PDF and the HTML share all load engine-assets/preview.css |
| 80d99df | The paragraph-indents test reads the whole syntax tree | the iPad's copy of the test takes the change |
| 03a08c5 | Folder icons by name: 542 SVGs, folderNames in file-icons-data.js | see "Named folders", below |
| 533386f | `MetaBind` joins NO_SPELL_NODES | no host code |
| af9f319, f4725a4, 20fdba6, b2d0ffa | The iPad items (a)–(d), upstreamed | build.js patches retired; the shim names what it lacks |
| 3557a93, c40bdb7 | jmarkdown main@003f319: `Joined quotes` on by default, jmarkdown.css's own ∎ rule; Clew-app's CLAUDE.md names `main` | see p4 |

- **Pins unchanged:** mp-tikz-wasm 0.5.1, zeta and EmbedPDF.
- **New npm dependencies:** none.
- **New IPC channels:** none.
- **New preload API:** `window.clew.host.lacks`, the host's to set.
- **The engine:** Clew-app's vendor/jmarkdown/src is identical to
  jmarkdown's own `git archive 003f319`, file for file. Its package files are
  identical too. VENDOR.md's "(dirty tree)" is in the previous sync's as
  well.

## The dry run (vendor at c40bdb7, at once)

- **The build fails in two files, the patches upstream absorbed:**
  clew-settings-view.js and spellcheck.js. Every other patched file still
  matches, including narrowSettingsPatch's five anchors and the explorer's
  menu (explorerTrashPatch).
- **With items (a)–(d) retired and the shim's `lacks` set, the build
  passes.**
- **npm:** 957 pass, 4 fail, 18 skipped. The skips came from mptikz-assets/
  not being staged yet; it is now staged from the pinned release. The four
  failures are tests of the retired patches:
  - tests/autocorrect-subscribe.test.js tests p2's patch, which is now
    upstream's.
  - tests/file-icons.test.js calls `folderIconName(open)`. Its signature is
    now `(name, open)`.
  - Two tests in tests/services.test.js read the patched words in
    bundle.js. Upstream's settings-pages.js and spell-hint.js now pick
    those words at run time from `window.clew.host`.

## The patches retired

Numbered against scripts/build.js at 9fe9ebe (Clew-boss's numbers were as at
f0849c2):

- **(a) af9f319:** 608–621, the Spelling hint. Upstream's
  lib/spell-hint.js reads `touchFirst()`.
- **(b) f4725a4:**
  - 529–530, the PDF viewer group;
  - 531–549, the Office documents and Shell pages;
  - 550–556, the two intros;
  - 597–607, the Updates group;
  - the comment at 515–526, rewritten for what stays.
  The shim sets `window.clew.host = { touchFirst: true, lacks: ['office',
  'shell', 'updates', 'pdf-fonts'] }`, frozen, in src/shim/ipc.js.
- **(c) 20fdba6:** 77–131, autocorrectSubscribePatch and
  noteAutocorrectSubscribePatch, and the two onLoad hooks at 646–654.
  tests/autocorrect-subscribe.test.js goes with them.
- **(d) b2d0ffa:** 622–641, the autocorrect hint. Upstream's iPad words
  are the iPad's word for word.
- **Staying the iPad's** (Clew-boss's 429–434, 443–449, 457–468):
  - 557–564, the LaTeX engine row;
  - 565–579, the two style-hint patches;
  - 580–596, the TikZ and MetaPost figures row;
  - 642–643, the narrow layout (p1 of the iPad answers).

## The chain

| Phase | Branch | Vendor at | What |
|---|---|---|---|
| p0 | `sync-c40bdb7-p0-plan` | 6341c9e | this plan; HANDOVER §1 corrected |
| p1 | `sync-c40bdb7-p1-widgets` | 80d99df | Widgets page, Meta Bind whole in the editor, the ∎ rule, the indents test |
| p2 | `sync-c40bdb7-p2-icons` | 533386f | folder icons by name; MetaBind not prose |
| p3 | `sync-c40bdb7-p3-host` | b2d0ffa | items (a)–(d) retired; `host.lacks` |
| p4 | `sync-c40bdb7-p4-engine` | c40bdb7 | jmarkdown main@003f319 |
| p5 | `sync-c40bdb7-p5-record` | | the results, HANDOVER, README |

For each phase:
- vendor from that sha's archive and run `diff -rq` against it;
- build; then a clean-copy `npm test` and `npm run test:swift`;
- hidden simulator runs only (sim-smoke, headless), with the app
  uninstalled and the simulator shut down afterwards;
- send it to Clew-boss with its checks.

The icon PNG that sync-upstream.js regenerates is never staged.

### p1: Widgets, Meta Bind whole, the ∎ (vendor at 80d99df)

- **Tests:**
  - upstream's meta-bind-syntax.test.js and proof-end.test.js, paths
    pointed at vendor/clew;
  - where a test forks desktop's watch-worker, the note is built by the
    iPad's own preview engine (tools/render-note.mjs), as
    paragraph-indents.test.js and env-pairing.test.js already do;
  - paragraph-indents.test.js takes 80d99df's change.
- **Simulator:**
  - meta-bind-live, verbatim, on make-meta-bind-vault.mjs's vault
    (tools/sim-upstream-scenarios.mjs). It is judged by the Mac's lines,
    for example `guide rows=37 as-source=37`.
  - **The ∎:** proof-end's frame script runs in the cross-origin preview,
    which the iPad's harness does not reach. So the ∎ is measured in the
    iPad's own reading-view PDF of make-proof-end-vault.mjs's Proofs.md,
    with `pdftotext -bbox`: each case's ∎ on its proof's last line, the
    equation's on a line of its own. This is the README's PDF half.
  - Before and after, on the build without and with the vendor.

### p2: folder icons by name; MetaBind not prose (vendor at 533386f)

- **Named folders:** the iPad draws upstream's explorer.
  - Its icon line is unpatched: explorerTrashPatch only adds two menu
    items.
  - stageStatic copies vendor/material-icons/ whole to file-icons/ beside
    the app page.
  - So a folder gets the icon its name gives on the Mac: Attachments, src,
    images, docs, test and so on. It shows the `-open` icon while expanded,
    and a `_light` variant on a light page where the set has one. Any
    other name gets the plain folder, as before.
  - **Expected, to be measured:** Clew-docs' callout "On iPad … the explorer
    looks the same" holds for the icons. The rows' size and spacing are as
    before this range.
  - sim-explorer-checks.mjs gains a vault of named folders. For each, it
    checks the icon's URL, that the image loaded (naturalWidth > 0), and
    the open icon. Screenshots of both themes go to Clew-docs.
- **Size:**
  - 542 new SVGs, 359,974 bytes;
  - zipped one by one, as an IPA holds them, 276,157 bytes, so the download
    grows by about 0.3 MB;
  - on the device each file takes at least a 4 KB block, so about 2.2 MB
    installed;
  - file-icons-data.js goes from 101,666 to 248,512 bytes of source, before
    minifying.
  - p2 measures the built .app and its zip before and after, and the
    bundle.js growth.
- **Tests:**
  - tests/file-icons.test.js: the new signature, every folderNames icon and
    its `-open` beside index.html, and named folders in the lookup as the
    app bundles it;
  - spell-ranges.test.js: the MetaBind case.
- **meta-bind-spell:** its Mac lines need macOS's checker and real
  clicks. The iPad has neither; its keyboard corrects. Measured instead in
  the simulator: the widget's words are under `spellcheck="false"` and the
  prose is not.

### p3: the host says what it lacks (vendor at b2d0ffa)

- The patches above are retired, and the shim's `lacks` is set.
- **Tests:**
  - upstream's settings-pages.test.js and spell-hint.test.js, at
    vendor/clew;
  - upstream's autocorrect.test.js additions (SettingWatch);
  - services.test.js's two Settings tests rewritten: the shim's host
    object, read by upstream's own settingsPages, spellHint and
    autocorrectHint, gives the iPad's ten pages, intros and hints. The LaTeX
    engine and TikZ rows are still absent from the bundle.
- **Simulator:**
  - **settings-dump, verbatim:** run on the build before p3 and on p3, and
    the two `smoke-settings:` dumps diffed. They must be word for word the
    same, as the README asks of this change.
  - sim-settings-checks.mjs: 22/22, its autocorrect `attr` check now on
    upstream's SettingWatch.

### p4: the engine at jmarkdown main@003f319 (vendor at c40bdb7)

- **`Joined quotes` on by default:** no change on the iPad.
  src/shim/engine-config.js:85 sets it true for every build, as Clew-app's
  export-config.js:72 does on the Mac. Nothing on the iPad sets it false.
- **jmarkdown.css's ∎ rule:** the same selectors as preview.css, which a
  Clew page loads after it, so Clew's values win in the reading view and
  its PDF. The re-measure from p1 must not move.
- **The HTML share:** what it carries of jmarkdown.css is checked.
- No host code is expected.

### p5: the record

- This plan's results;
- HANDOVER;
- README, where Settings and the explorer are described;
- memory: jmarkdown's master branch is `main` now (`at-migration` is
  retired).

## For the device, after the push

- The folder icons under a finger, both themes.
- A Meta Bind widget in live edit on the device.
- The ∎ in a reading-view PDF printed on the device.
