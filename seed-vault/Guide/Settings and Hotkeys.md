---
tags: [guide]
---
# Settings and Hotkeys

**⌘,** opens Settings: a sidebar of pages, and above them a search box
that filters every page as you type — each match under its page and
heading, the words highlighted; Esc clears it. **General** has the theme
(dark/light), how new note tabs open (source, live edit or reading mode)
and the update check; **Editor** the font size and line width, the fill
column, spelling and autocorrect, link previews and the **toolbar** (when
it shows, the selection bubble, which groups and in what order); **Live
edit** where ⌘E returns to from reading mode, whether the cursor reveals
a construct or its whole line, whether maths, diagrams and embeds render
in place, and how many rendered blocks stay alive; **Reading** how
paragraphs are set apart, and sidenotes; **Export & PDF** the paper size,
the LaTeX engine and style, figures and **TeX fragments**; **Files &
Diary** the attachment and templates folders and the daily-note
folder/format/template. Then **Callouts**, **Office documents**,
**Shell**, and **Hotkeys** — the **hotkey editor**: filter to a command,
press **Set**, type the new chord. Custom bindings are marked, conflicts
show in red, and **Reset** restores the default. The command palette (⌘P)
always shows current bindings.

## This vault

Under **This vault** in the sidebar, the vault's own page — named after
it — holds per-vault settings (stored in `.clew/vault-settings.json`, so
they travel with the vault), and **Trusted vaults** lists every vault this
Mac has decided about. Among the vault's own:

- **Standard Markdown syntax** — disables the jmarkdown inline dialect so
  `*italic*` and `**bold**` behave like everywhere else, while keeping
  math, citations, diagrams, and theorems (renders, exports, live edit
  and the toolbar honor it; source mode's dialect colouring doesn't fully
  adapt yet).
- **jmarkdown project** — for vaults that are jmarkdown manuscripts, it
  re-enables the engine's own-line `[[file.md]]` inclusion, so reading
  mode transcludes chapters exactly the way the CLI build does. The
  trade-off: a wikilink alone on its own line stops being a plain link
  while it's on. Open previews re-render as soon as the box is toggled.
- **Note history**, the **Note API** gate, the **bibliography** file and
  style, and **dataviewjs**. This vault's own **TeX fragments** are on the
  **Export & PDF** page, beside the global ones (see [[Diagrams]]).
- **Listed but not indexed** and **Hidden entirely** — the two ways to
  tell Clew that part of a folder tree isn't notes. See
  [[Vaults and Files]].

## Default hotkeys

| Chord | Command |
|---|---|
| ⌘O / ⌘P | Quick switcher / command palette |
| ⌘N | New note |
| ⌘E | Toggle reading mode |
| ⌘⇧E | Toggle live edit / source |
| ⌥⇧T | Focus the editor toolbar |
| ⌘↩ | Next list item (Enter stays in the item) |
| ⌘L | Make this line a task, or tick / untick it |
| ⌘⇧F / ⌘F | Search vault / search note |
| ⌃L | Put the cursor's line in the middle of the pane |
| ⌘⌥← ⌘⌥→ | History back / forward |
| ⌘T ⌘W ⌃Tab | New / close / cycle tabs |
| ⌘\ ⌘⇧\ | Split right / down |
| ⌘⌥B ⌘⌥⇧B | Toggle left / right sidebar |
| ⌘B ⌘I ⌘U | Strong, italic, underline (⌘⇧B intense, ⌘⇧H highlight, ⌘⇧X strike, ⌘⇧C code, ⌘⇧M maths, ⌘⌥↓ ⌘⌥↑ sub/superscript) |
| ⌃\` | Toggle the shell panel (and put the caret in it) |
| ⌘G | Graph view |
| ⌘⇧D | Daily note |
| ⌘⌥T | Insert template |
| ⌘K | Insert wikilink |
| ⌘S | Save note now |
| ⌘, | Settings |

User CSS lives in `.clew/snippets/*.css` — see [[Theming]].
