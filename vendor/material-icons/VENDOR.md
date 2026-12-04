# Material Icon Theme's file icons — DO NOT EDIT

The file explorer's icons (components/panels/clew-file-explorer.js,
lib/file-icons.js). Written by `node scripts/vendor-file-icons.js` from the
owner's copy of Material Icon Theme 5.35.0 (MIT, see LICENSE here; Material
Extensions, https://github.com/material-extensions/vscode-material-icon-theme),
vendored in jmacs. Only the icons a file or a folder can be given are here —
a file's by its name or extension, the generic folder and open folder, the
theme's per-name folder icons (`src`, `test`, `images`, …) open and
closed — with every `_light` variant of those. Each SVG is the theme's own
file, byte for byte; an icon the theme stores as `<icon>.clone.svg` is
written as `<icon>.svg`. Which name gets which icon is
src/renderer/lib/file-icons-data.js, written by the same script. Change the
script and re-run it; never edit this folder by hand.

scripts/build.js copies this folder to dist/renderer/file-icons/.
