---
done: false
rating: 6
pages: 12
headline: A page of widgets
summary: A widget is a view of the file.
status: drafting
priority: 2
due: 2026-09-15
start: "09:30"
stars: 3.5
ink: "#8b7ec8"
grade: 7
words: 48213
bytes: 1536000
url: https://clew-app.com
tags:
  - guide
---
# Widgets

A widget is a **live control in a rendered note, bound to something in a
file**. Flip a toggle and the note's header changes; change the header
and the widget follows on the next render. The file is always the truth:
a widget is a view of it, like an [[Queries|editable query cell]], and
it writes through the same machinery.

The syntax is the Obsidian Meta Bind plugin's, so a note that uses it
travels between the two apps. The controls are
[Web Awesome](https://webawesome.com) components (MIT licence, bundled
with Clew, loaded only when a note has a widget).

> [!tip] Reading this page
> Read it in reading view. The tables show the **source** on the left
> and, beside it, the **widget it makes**, live. They are bound to this note's own properties
> (the header in source mode, or the Properties panel), so using one
> edits this file. Once you have, the demo vault's updates leave this
> note as you made it.

## The shape of a widget

```
INPUT[type(argument, argument):target]
VIEW[kind:{property}]
```

- **type** names the widget. Case does not matter: `inlineSelect` and
  `inlineselect` are the same.
- **Arguments** are optional. They go in brackets after the type,
  separated by commas.
- **target** comes after the first colon outside the brackets. It is
  what the widget edits: a property of this note, a property of another
  note, or a block of text (see Bind targets, below).
- **VIEW** shows a property and edits nothing. The **kind** is optional.

In reading view, widgets are inline: they sit in a sentence, a list
item, a table cell or a callout. In backticks, as in the Source columns here, the text stays
source and draws nothing. A `meta-bind` code block holding one `INPUT`
or `VIEW` puts a widget on a line of its own:

````
```meta-bind
INPUT[toggle:done]
```
````

```meta-bind
INPUT[toggle:done]
```

## Input widgets

| Source | Live | Notes |
|---|---|---|
| `INPUT[toggle:done]` | INPUT[toggle:done] | Writes `true` or `false`. |
| `INPUT[slider(minValue(0), maxValue(10)):rating]` | INPUT[slider(minValue(0), maxValue(10)):rating] | Shows its number as you drag, and writes once, when you let go. |
| `INPUT[number:pages]` | INPUT[number:pages] | A number. Saves on Enter, or when you leave the field. |
| `INPUT[text:headline]` | INPUT[text:headline] | One line of text. Saves on Enter, or when you leave the field. |
| `INPUT[textArea:summary]` | INPUT[textArea:summary] | Several lines: Enter starts a new one. Saves when you leave the field. |
| `INPUT[inlineSelect(option(drafting), option(review), option(shipped)):status]` | INPUT[inlineSelect(option(drafting), option(review), option(shipped)):status] | A drop-down of the options. |
| `INPUT[select(option(1, Low), option(2, Medium), option(3, High)):priority]` | INPUT[select(option(1, Low), option(2, Medium), option(3, High)):priority] | The same drop-down: Clew draws `select` and `inlineSelect` alike. Here each option shows its label and writes its value. |
| `INPUT[datePicker:due]` | INPUT[datePicker:due] | A date, written as `2026-09-15`. |
| `INPUT[date:due]` | INPUT[date:due] | Another name for `datePicker`. |
| `INPUT[time:start]` | INPUT[time:start] | A time, shown as your system shows times and written in 24-hour form, in quotes: `"09:30"`. |
| `INPUT[rating(stepSize(0.5)):stars]` | INPUT[rating(stepSize(0.5)):stars] | Stars: five unless `maxValue` says otherwise. `stepSize(0.5)` allows half stars. Clew's own. |
| `INPUT[color:ink]` | INPUT[color:ink] | A colour, written as a hex code in quotes: `"#8b7ec8"`. Clew's own. |
| `INPUT[progressBar(minValue(0), maxValue(10)):rating]` | INPUT[progressBar(minValue(0), maxValue(10)):rating] | Read-only: shows where the value lies between `minValue` and `maxValue`. |

If a drop-down's property holds a value that is not among its options,
the drop-down adds it to the list, so nothing is lost by opening it; an
empty property shows as a dash.

## Arguments

| Argument | Used by | What it does |
|---|---|---|
| `option(value)` or `option(value, label)` | `inlineSelect`, `select` | One choice. The label is shown and the value written; without a label, the value is both. |
| `minValue(n)` | `slider`, `progressBar` | The low end: 0 if not given. |
| `maxValue(n)` | `slider`, `progressBar`, `rating` | The high end: 100 if not given, or 5 stars for `rating`. |
| `stepSize(n)` | `slider`, `rating` | The step: 1 if not given. For `rating`, 0.5 allows half stars. |
| `defaultValue(v)` | every widget bound to a property | Shown while the property is missing. Nothing is written until you change the widget. |
| `class(name)` | every widget | Puts your class on the control, so a vault's stylesheet (see [[Theming]]) can restyle or resize that one widget. Several names, or several `class(…)`, add several classes. |
| `locked` | every widget but `progressBar` | Clew's own: the widget ignores clicks and typing until you press its padlock. |

Any other argument Meta Bind knows (`addLabels`, say) is accepted and
ignored, so a note written for the plugin still draws its widgets.

| Source | Live | Notes |
|---|---|---|
| `INPUT[text(defaultValue(untitled)):nickname]` | INPUT[text(defaultValue(untitled)):nickname] | This note has no `nickname` property. Type a new one and press Enter, and it is added to the header. |
| `INPUT[number(class(narrow)):pages]` | INPUT[number(class(narrow)):pages] | Looks like any number widget until a stylesheet gives `.narrow` a rule. |

### Locked widgets

A value that must not change by accident, such as a grade or a signed-off
date, takes the `locked` argument. The widget shows its value but
ignores clicks and typing until you press the padlock beside it. It
locks again as soon as the edit is saved, when you move away, and
whenever the note renders again. Nothing is stored: a widget marked
`locked` always starts locked.

| Source | Live |
|---|---|
| `INPUT[number(locked):grade]` | INPUT[number(locked):grade] |
| `INPUT[toggle(locked):done]` | INPUT[toggle(locked):done] |

In Obsidian, Meta Bind skips an argument it does not know, so the same
note still works there, just without the lock.

## Bind targets

| Source | Live | Notes |
|---|---|---|
| `INPUT[toggle:done]` | INPUT[toggle:done] | A property of this note. |
| `INPUT[toggle:[[Widgets]]#done]` | INPUT[toggle:[[Widgets]]#done] | A property of another note: a wikilink, then `#`, then the property. This one names this very note, so it moves with the toggle above. |
| `INPUT[text:^example]` | INPUT[text:^example] | The text of the block marked `^example`, just below. Only `text` and `textArea` bind to a block. |

This paragraph is bound to a text widget. ^example

Edit that line from the widget, or the line in source mode, and the
other follows. Typing in the widget rewrites that exact block in the
file and keeps its marker. The widget holds the marked line as it is
written, so plain paragraphs are the natural targets: a blockquote's
`>` or a list item's `-` would come along. The value stays one block
(new lines are flattened), and a marker inside a code block is never a
target.

A property name is letters, digits, `_` and `-`, and starts with a
letter or `_`. A dotted path such as `book.title` is refused: widgets
edit top-level properties only. For anything more ambitious than a
property or a block, the [[Note API]] can rewrite whole notes from a
script.

## Displaying values: VIEW

| Source | Live | Notes |
|---|---|---|
| `VIEW[{rating}]` | VIEW[{rating}] | The value as text. |
| `VIEW[{tags}]` | VIEW[{tags}] | A list, its items separated by commas. |
| `VIEW[relativeTime:{due}]` | VIEW[relativeTime:{due}] | How long ago, or how soon. It keeps itself current. |
| `VIEW[formatDate:{due}]` | VIEW[formatDate:{due}] | The date, written out the way your system writes dates. |
| `VIEW[formatNumber:{words}]` | VIEW[formatNumber:{words}] | A number, its digits grouped the way your system groups them. |
| `VIEW[formatBytes:{bytes}]` | VIEW[formatBytes:{bytes}] | A count of bytes, as kB, MB or GB. |
| `VIEW[badge:{status}]` | VIEW[badge:{status}] | The value as a badge. |
| `VIEW[qr:{url}]` | VIEW[qr:{url}] | The value as a QR code. |

`VIEW` reads this note only: a wikilink in it is refused. Kind names
ignore case. With `relativeTime` or `formatDate`, a value that is not a
date shows as plain text; with `formatNumber` or `formatBytes`, one that
is not a number shows as 0. The kinds are Clew's own.

### `VIEW` or `{{name}}`?

A property can also be shown with jmarkdown's own `{{name}}`. Both follow
a widget, because after a widget writes, the whole note renders again.
They differ in what they print:

| Source | Live | Notes |
|---|---|---|
| `VIEW[{ink}]` | VIEW[{ink}] | The value, as Clew reads it from the header. |
| `{{ink}}` | {{ink}} | The header's own text, quotes and all. |

`{{name}}` prints the header's text exactly as the file has it: the
quotes around a value, the lines of a list, and any HTML in the value as
HTML. A widget puts quotes around every value it writes that contains a
comma, a colon, a `#` and similar characters, so `{{name}}` can turn
from `draft` into `"a, b"`. For a value a widget edits, use `VIEW`.

## How a widget writes

- **When:** a toggle, drop-down, date, time, rating or colour writes as
  soon as you choose. A slider writes when you let go. A text or number
  field writes on Enter or when you leave it; a text area writes when you
  leave it.
- **Numbers, true and false are recognised.** Whatever a widget writes
  that looks like a number is written as a number, and `true` or `false`
  as true or false, whatever the property held before. A list stays a
  list: a text widget bound to one shows its items separated by commas,
  and what you type is split at the commas.
- **A missing property is added** to the header.
- **Quotes where needed.** A value containing a comma, a colon, a `#`,
  quotes or similar characters, or starting or ending with a space, is
  written in double quotes. A text area's new
  lines are written as `\n` inside them.
- **A header Clew cannot safely rewrite is never touched.** Clew's
  writer handles plain values, numbers, true and false, and simple
  lists. Anything else in the header, such as a value continued on an
  indented line, nested properties or comments, makes every widget on
  the note refuse to write. The file stays as it was, and a notice
  says so: “Couldn't update headline in Widgets.md: frontmatter is
  outside the editable subset”.

## Where widgets work

- **Reading view:** anywhere in the text, tables, lists and callouts
  included.
- **Live edit** draws a `meta-bind` code block as its widget. A widget
  written inline shows there as its source, and draws in reading view.
- **Website export:** drawn, but disabled, since a static page has no
  file to write. A locked widget draws no padlock there.
- **LaTeX export, and PDF via LaTeX:** an `INPUT` or `VIEW` prints its
  value as text; a `meta-bind` code block prints nothing.
- **Obsidian:** Meta Bind reads the same syntax. `rating`, `color`,
  `locked` and the `VIEW` kinds are Clew's own; the plugin shows its
  unknown-type error for `rating` and `color`.

## What Clew refuses

Everything Clew cannot do is refused by name, where it stands, saying
why:

| Source | Live |
|---|---|
| `INPUT[toggle]` | INPUT[toggle] |
| `INPUT[list:items]` | INPUT[list:items] |
| `INPUT[text:book.title]` | INPUT[text:book.title] |
| `INPUT[toggle:^example]` | INPUT[toggle:^example] |
| `INPUT[text:^nowhere]` | INPUT[text:^nowhere] |
| `VIEW[{rating} * 2]` | VIEW[{rating} * 2] |
| `VIEW[sparkle:{rating}]` | VIEW[sparkle:{rating}] |
| `VIEW[qr:{nothing}]` | VIEW[qr:{nothing}] |
| `BUTTON[save]` | BUTTON[save] |

A binding to a note the vault does not have, such as
`INPUT[toggle:[[Nowhere]]#done]`, is refused the same way, with
`“[[Nowhere]]” is not in this vault`. Meta Bind's other input types (`list` above,
`suggester`, `editor` and the rest) are refused by name. So are the
plugin's buttons and its `meta-bind-button`, `meta-bind-embed`,
`meta-bind-js` and `meta-bind-js-view` code blocks: buttons run commands,
which is behaviour rather than data. In Clew that tier belongs to the
[[Note API]] and [[Plugins|plugins]].
