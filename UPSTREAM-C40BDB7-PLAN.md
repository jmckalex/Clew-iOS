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

## Results (2026-12-04)

Every phase was verified by Clew-boss on its own clean archive before the
next began.

| Phase | Branch | Commit | npm (clean copy) | Swift |
|---|---|---|---|---|
| p0 | `sync-c40bdb7-p0-plan` | 8b9f5ad | — | — |
| p1 | `sync-c40bdb7-p1-widgets` | cc5540e | 992: 990 pass, 0 fail, 2 skipped | 12 suites, 758 |
| p2 | `sync-c40bdb7-p2-icons` | e606754 | 994: 992 pass, 0 fail, 2 skipped | 758 |
| p3 | `sync-c40bdb7-p3-host` | ae0ef61 | 1001: 999 pass, 0 fail, 2 skipped | 758 |
| p4 | `sync-c40bdb7-p4-engine` | a318ac6 | 1001: 999 pass, 0 fail, 2 skipped | 758 |
| p5 | `sync-c40bdb7-p5-record` | this commit | | |

The two skips are PDF via LaTeX's slow cases (L3's styled build and
p3f's), which run only with `CLEW_PDF_SLOW=1`. The simulator is the iPad
Pro 11" M4, portrait, headless; every run ended with the app uninstalled
and the simulator shut down.

### A new harness tool: preview documents (p1)

The plan said the iPad's harness cannot reach the cross-origin preview. p1
gave it the reach desktop's harness has, so Clew-app's frame scripts run
there nearly verbatim:

- **WebHost.swift, inside `#if DEBUG`:** with the defaults
  `ClewSmokeFrameJS` and `ClewSmokeFrameMatch` set, a user script in every
  frame acts only in `clew-preview:` and `clew-frame:` documents whose URL
  holds the match. It waits for `{ clewSmokeFrameRun: true }` from
  `window.top`, runs the script with `SMOKE_FRAME` (the URL's last part)
  and posts its lines back.
- **tools/sim-smoke.mjs `--frame-script <file> --frame-match <text>`:**
  after the scenario, it asks every iframe (through shadow roots), logs
  `smoke-frames: <n> matching <text>` as desktop does, and logs the
  frames' `smoke-` lines.
- **tools/sim-proof-checks.mjs:** proof-end's scenario and frame script
  over make-proof-end-vault.mjs's vault, judged field by field against
  its README, plus the reading-view PDF read with `pdftotext -bbox`.
- **The Release build** (p4's tree, `-configuration Release`): its binary
  holds none of `ClewSmoke`, `clewSmokeFrameRun`, `clewSmokeFrameLines`,
  `SMOKE_FRAME`, `smoke-frames` or `__clewSmoke`, and the app has no
  dylib. The Debug build's `Clew.debug.dylib` holds `ClewSmokeFrameJS`
  (the control). The commands, from the repo, with
  `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer`:

  ```sh
  xcodebuild -project ios/Clew.xcodeproj -scheme Clew -configuration Release \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath ../../dd-p4-release build
  B=../../dd-p4-release/Build/Products/Release-iphonesimulator/Clew.app/Clew
  for s in ClewSmoke clewSmokeFrameRun clewSmokeFrameLines SMOKE_FRAME smoke-frames __clewSmoke; do
    printf '%-22s %s\n' $s "$(strings -a $B | grep -c $s)"; done
  D=../../dd-p4/Build/Products/Debug-iphonesimulator/Clew.app
  for f in $D/Clew $D/Clew.debug.dylib; do
    printf 'Debug %-18s ClewSmokeFrameJS=%s\n' $(basename $f) "$(strings -a $f | grep -c ClewSmokeFrameJS)"; done
  find ../../dd-p4-release/Build/Products/Release-iphonesimulator/Clew.app -maxdepth 2 -name '*.dylib' | wc -l
  grep -c 'ClewSmoke\|clewSmokeFrame' ../../dd-p4-release/Build/Products/Release-iphonesimulator/Clew.app/WebRoot/*.js | grep -v ':0'
  ```

  The output (the xcodebuild log ends `** BUILD SUCCEEDED **`; the Release
  binary is 3,460,240 bytes):

  ```
  ClewSmoke              0
  clewSmokeFrameRun      0
  clewSmokeFrameLines    0
  SMOKE_FRAME            0
  smoke-frames           0
  __clewSmoke            0
  Debug Clew               ClewSmokeFrameJS=0
  Debug Clew.debug.dylib   ClewSmokeFrameJS=1
         0
  ```

  The last `grep` prints nothing: no file in WebRoot names a smoke hook.

### p1: Widgets, Meta Bind whole, the ∎

- **sim-proof-checks:** 19/19. Before p1 (the same build without the
  vendor), 5/19: only the Text case (a proof ending in a paragraph) held;
  every other ∎ fell to the next paragraph, in the frame and in the PDF,
  the README's "before".
  - The frame lines match the README's field by field. dy is 3 for the
    List and Numbered cases, where the Mac says 2, and 3 for Code where
    it says 4. The check allows a pixel, labelled "a font pixel".
  - In the PDF, all seven ∎ sit on their proofs' last lines. The
    equation's ∎ is on a line of its own under "(1)", inside the proof.
    The display's ∎ is judged by position, between the display's first
    line and the paragraph after the proof, at the right, because MathJax
    draws the formula as paths.
- **meta-bind-live, verbatim:** the Mac's values.
  - Source and live, Alpha to Iota and Pi: `same=true fmt=[]`.
  - Kappa, Rho and Sigma: `le-sub`, `le-code`, `le-math`.
  - Cells `same=true`, and `guide rows=37 as-source=37`.
  - **Before p1,** formatting inside every widget, `as-source=33`, and four
    guide-diff lines. I count 11 of 13 live lines drawn otherwise, where
    the README says 10 of 13. This is harmless (Clew-boss): the "before"
    only shows the fault the range fixes, and the "after" matches line
    for line.
- **Regressions:** reading 8/8, export-notes 12/12, environments 7/7.

### p2: folder icons by name; MetaBind not prose

- **folder-icons, verbatim** (make-folder-icons-vault.mjs):
  - dark closed is an exact MATCH;
  - light closed, light open and dark open are as the README words them:
    jinja's `_light` variants, the `-open` icons, Plain's
    `folder.svg`/`folder-open.svg`;
  - `loaded-ok=true`.
  - Before p2, every folder drew `folder.svg`/`folder-open.svg`, the
    README's "before".
- **sim-explorer-checks:** 12/12. Pictures now draws as `folder-images`.
- **Screenshots for Clew-docs** (tools/sim-scenarios/folder-icons-shots.js,
  both themes, images and src open):
  - Attachments: `folder-attachment`; docs: `folder-docs`; images:
    `folder-images-open`; jinja: `folder-jinja` (dark),
    `folder-jinja_light` (light); META-INF: `folder-config`; Plain:
    `folder`; src: `folder-src-open`; test: `folder-test`.
  - Clew-docs' callout "On iPad … the explorer looks the same" holds for
    the icons.
  - The shots also show `clewdata.json`. It is the vault's key-value
    store (kv-store.js), shown on the Mac too; the harness writes it, so
    every smoke vault has one.
- **meta-bind-spell, verbatim** (make-meta-bind-spell-vault.mjs):
  - the underline line is the Mac's exactly: `inlinSelect=skipped
    recieve=skipped othr=skipped statuss=skipped wrod=checked`. Before
    p2, every word was `checked`.
  - The three `typed` lines differ on both builds, as expected. The iPad
    has no corrector of Clew's own (`window.clew.spelling` is the Mac's
    preload), and the simulator's synthetic keys never reach the
    keyboard's autocorrect, so "recieve" stays as typed in the prose too.
    The keyboard's own corrections are a device check.
- **Regressions:** reading 8/8.

**Size** (Debug .app, p1 → p2; Clew-boss: acceptable):

| | p1 | p2 | change |
|---|---|---|---|
| files | 6,998 | 7,540 | +542 |
| bytes | 219,379,302 | 220,004,488 | +625,186 |
| SVGs in WebRoot/file-icons | 526,243 | 885,454 | +359,211 |
| `_CodeSignature/CodeResources` (a hash per new file) | | | +142,946 |
| bundle.js | 1,753,179 | 1,876,208 | +123,029 |
| `zip -r -9` of the .app | 104,914,291 | 105,276,403 | +362,112 |
| installed (`du`, APFS) | 230,740 KB | 233,168 KB | +2,428 KB |

The estimate of about 0.3 MB of download left out bundle.js and the
signature's hashes: the zip grows by 0.36 MB.

### p3: the host says what it lacks

- **Retired:** items (a)–(d), the line numbers above. Four `patched()`
  calls stay in the settings view's hook (the LaTeX engine row, the two
  style hints, the figures row), and so does narrowSettingsPatch.
- **Removed, not skipped:** tests/autocorrect-subscribe.test.js. Nothing
  in src, scripts, tests or tools names either retired patch.
- **Tests:**
  - upstream's settings-pages, spell-hint and autocorrect (SettingWatch)
    tests: 27, all pass.
  - services.test.js reads the pages, intros and both hints through
    upstream's settingsPages, spellHint and autocorrectHint over the
    shim's host object. The hints are checked word for word against what
    the patches gave.
  - The bundle has no "TikZ and MetaPost figures in exports" and no
    "Automatic reads the exported document" (the engine row's hint).
  - **Mutant:** a shim without `lacks`, rebuilt, fails two tests.
- **settings-dump, verbatim:** on p2's build and on p3's, fresh installs.
  - 285 `smoke-settings:` lines each, the same ten pages, and `diff` of
    the two is EMPTY.
  - Both have General's and Export & PDF's iPad intros and both iPad
    hints. Neither has Updates, PDF viewer, Office documents, Shell, the
    LaTeX engine or the TikZ row.
- **sim-settings-checks:** 22/22. `attr` is `off=off on=on
  on-after-update=on spell-off=off back=off back-after-update=off`, at
  once, now on upstream's SettingWatch.

### p4: jmarkdown main@003f319

- **The engine, file for file:**
  - every jmarkdown file the render worker and the export worker bundle
    (74 each, from esbuild's metafile) is byte for byte c40bdb7's
    vendor/jmarkdown/src;
  - so are the 9 engine assets in the built app's WebRoot/engine (the
    tenth is Clew's clew-template.html);
  - package.json and the lockfile are identical.
- **`Joined quotes`:** no change on the iPad. engine-config.js gets a
  note: the engine's default is now true too, and the iPad keeps setting
  it, as render-service.js does on the Mac.
- **sim-proof-checks:** 19/19. Its nine frame lines, the PDF's ∎
  positions and the verdicts are identical to p1's: the ∎ did not move.
- **The HTML share** (tools/sim-scenarios/proof-share.js, Proofs.md, run
  for real):
  - the file carries jmarkdown.css's new ∎ rule in the template's
    `<style>`, and preview.css's after it, so Clew's values win, as
    upstream's comment intends;
  - p3's share carries preview.css's rule only;
  - the share grows from 96,495 to 98,313 bytes.
- **esbuild's warning** about a duplicate "Highlight theme" key in
  config-manager.js was there before this range.
- **Regressions:** reading 8/8; joined-quotes and export-config tests pass.

## For the device, after the push

- The folder icons under a finger, both themes.
- A Meta Bind widget in live edit on the device.
- The ∎ in a reading-view PDF printed on the device.
- Whether the keyboard's autocorrect changes a Meta Bind widget's words,
  now under `spellcheck="false"` (p2's meta-bind-spell could not reach the
  keyboard).
