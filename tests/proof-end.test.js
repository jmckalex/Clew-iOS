// Clew — an Obsidian-style note app built on the jmarkdown engine.
// Copyright © 2026 J. McKenzie Alexander <jmckalex@gmail.com> · https://jmckalex.org
//
// This file is part of Clew, free software released under the GNU General
// Public License, version 3 or later. Clew is distributed in the hope that it
// will be useful, but WITHOUT ANY WARRANTY. See LICENSE at the repository
// root, or <https://www.gnu.org/licenses/>.
//
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Clew-iOS: upstream's test at Clew-app 80d99df, each note built by the
// iPad's preview engine (engineHtml below) in place of desktop's watch-worker.

// A proof's ∎ on its own last line (the owner's "Fix the ∎", 2026-12-01):
// preview.css places the engine's `span.qed` by WHERE the engine puts it —
// inside the last paragraph when a proof ends in one (left alone), after the
// last block otherwise, after the display in a display's own paragraph. So
// the rule's selectors are held here to the real engine's HTML over proofs
// ending in each way: which marks each one positions, and that the one in a
// proof ending in ordinary text is touched by none. The layout itself is
// smoke/proof-end-scenario.js's (reading view and the PDF, measured).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-proof-end-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
// The engine's own cheerio (vendor/jmarkdown's lockfile install, scripts/engine-deps.js).
const cheerio = createRequire(new URL('../vendor/jmarkdown/package.json', import.meta.url))('cheerio');
const harness = new URL('../tools/render-note.mjs', import.meta.url).pathname;

/** `note` built to HTML by the iPad's preview engine, as reading view builds it
 *  (src/shim/engine-config.js: a fenced header, Joined quotes on, Clew's
 *  extensions — Meta Bind among them). Clew-iOS: in place of desktop's Node
 *  watch-worker, which the iPad does not have. */
function engineHtml(note) {
	fs.mkdirSync(root, { recursive: true });
	fs.writeFileSync(path.join(root, 'Note.md'), note);
	return new Promise((resolve, reject) => {
		const worker = fork(harness, [root, 'Note.md'], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
		let out = '';
		let err = '';
		worker.stdout.on('data', (d) => { out += d; });
		worker.stderr.on('data', (d) => { err += d; });
		worker.on('error', reject);
		worker.on('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(err || `render-note exited ${code}`))));
	});
}

// One proof for each way a proof can end; its first word names it.
const fence = '```';
const NOTE = `@begin(proof)
Text. It ends in an ordinary paragraph.
@end(proof)

After.

@begin(proof)
List. It ends in a list:

- one
- two
@end(proof)

After.

@begin(proof)
Numbered. It ends in a numbered list:

1. one
2. two
@end(proof)

After.

@begin(proof)
Nested. It ends in a list inside a list:

- one
  - inner
@end(proof)

After.

@begin(proof)
Display. It ends in display maths:

$$
x^2 = y
$$
@end(proof)

After.

@begin(proof)
Code. It ends in a code block:

${fence}
let x = 1;
${fence}
@end(proof)

After.

@begin(proof)
Equation. It ends in a numbered equation:

@begin(equation)
a = b
@end(equation)
@end(proof)

After.
`;

/** preview.css's rules for a proof's end: [selector list, declarations]. */
const ALL_RULES = (() => {
	const css = fs.readFileSync(path.join(here, '..', 'vendor', 'clew', 'engine', 'preview.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, body]) => [sel.trim(), body.trim()]);
})();
const RULES = ALL_RULES.filter(([sel]) => /\.proof-env/.test(sel));

/** A rule's declarations as { property: value }. */
const declarations = (body) => Object.fromEntries(body.split(';').map((d) => d.trim()).filter(Boolean)
	.map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]));
/** The declarations of the one rule whose selector list is exactly `sel`. */
const ruleFor = (sel, rules = RULES) => {
	const found = rules.filter(([s]) => s.replace(/\s+/g, ' ') === sel);
	assert.equal(found.length, 1, `one rule for ${sel}`);
	return declarations(found[0][1]);
};

/** The room a list's last item and a code block keep for the mark: the ∎ is
 *  some 0.6em wide in the reading face, and this leaves a clear gap beside it
 *  (smoke/proof-end-scenario.js: `reserved=true`, the mark clear of the words). */
const ROOM = '1.5em';

/** The page as reading view has it once MathJax has run: a display's `$$…$$`
 *  is an `<mjx-container display="true">` (MathJax's own element). */
async function page() {
	const $ = cheerio.load(await engineHtml(NOTE));
	$('.proof-env p').each((_, p) => {
		const $p = $(p);
		const text = $p.contents().filter((_, n) => n.type === 'text').text();
		if (/^\s*\$\$[\s\S]*\$\$\s*$/.test(text)) {
			$p.contents().filter((_, n) => n.type === 'text').remove();
			$p.prepend('<mjx-container class="MathJax" jax="SVG" display="true"><svg></svg></mjx-container>');
		}
	});
	return $;
}

const caseOf = ($, el) => $(el).closest('.proof-env').text().replace(/^\s*Proof\.\s*/, '').split(/[\s.]/)[0];
/** The cases whose elements a selector list matches, in document order. */
const matched = ($, sel, what = (el) => el) => [...new Set($(sel).toArray().map((el) => caseOf($, what(el))))];
const rulesSetting = (decl) => RULES.filter(([, body]) => body.includes(decl)).map(([sel]) => sel);

test('the engine ends each proof where the rule expects its mark', async () => {
	const $ = await page();
	const where = $('.qed').toArray().map((el) => {
		const parent = $(el).parent();
		const prev = $(el).prev();
		return `${caseOf($, el)}:${parent.is('p') ? `p${prev.is('mjx-container') ? '+display' : ''}` : `after-${prev.prop('tagName').toLowerCase()}${prev.is('.equation') ? '.equation' : ''}`}`;
	});
	assert.deepEqual(where, [
		'Text:p', 'List:after-ul', 'Numbered:after-ol', 'Nested:after-ul', 'Display:p+display', 'Code:after-pre', 'Equation:after-div.equation',
	]);
});

test('the rule places every mark but a paragraph\'s, and each in a box of its proof', async () => {
	const $ = await page();
	const absolute = rulesSetting('position: absolute').join(', ');
	assert.deepEqual(matched($, absolute), ['List', 'Numbered', 'Nested', 'Display', 'Code', 'Equation'], 'positioned');
	for (const [sel, body] of RULES) {
		if (!/\.qed(:last-child)?\s*$/.test(sel.split(',').at(-1))) continue;
		assert.ok(!matched($, sel).includes('Text'), `a proof ending in text is left alone: ${sel} { ${body} }`);
	}
	// Each positioned mark's parent is a containing block the rule makes.
	const relative = rulesSetting('position: relative').join(', ');
	const holders = new Set($(relative).toArray());
	for (const el of $(absolute).toArray()) assert.ok(holders.has($(el).parent()[0]), `${caseOf($, el)}: its parent is positioned`);
});

test('a code block\'s mark sits in its padding, a numbered equation\'s on a line of its own', async () => {
	const $ = await page();
	assert.deepEqual(matched($, rulesSetting('bottom: 12px').join(', ')), ['Code']);
	assert.deepEqual(matched($, rulesSetting('position: static').join(', ')), ['Equation']);
});

test('a list\'s last item and a code block keep room for the mark', async () => {
	const $ = await page();
	const room = rulesSetting('padding-right');
	const items = room.filter((sel) => /li:last-child\s*$/.test(sel)).join(', ');
	assert.deepEqual(matched($, items), ['List', 'Numbered', 'Nested']);
	// The OUTER list's last item: the inner list is inside it, the mark beside it.
	assert.deepEqual($(items).toArray().map((li) => $(li).children().length ? 'outer-with-inner' : $(li).text().trim()), ['two', 'two', 'outer-with-inner']);
	assert.deepEqual(matched($, room.filter((sel) => /pre:has/.test(sel)).join(', ')), ['Code']);
});

test('the rule\'s numbers: the mark at the proof\'s bottom right, a code block\'s by its padding, the same room for both', () => {
	assert.deepEqual(ruleFor('.proof-env > .qed, .proof-env > p > mjx-container[display=\'true\'] ~ .qed:last-child'),
		{ float: 'none', position: 'absolute', right: '0', bottom: '0' }, 'the bottom right of what the mark follows');
	assert.deepEqual(ruleFor('.proof-env:has(> .qed), .proof-env > p:has(> mjx-container[display=\'true\'] ~ .qed:last-child)'),
		{ position: 'relative' });
	assert.deepEqual(ruleFor('.proof-env > .equation + .qed'), { position: 'static', display: 'block', 'text-align': 'right' });
	// A code block's mark stands on its last line: as far in, and as far up, as
	// the block's own padding (`pre`'s rule, top/bottom then left/right).
	const [padY, padX] = ruleFor('pre', ALL_RULES).padding.split(/\s+/);
	assert.deepEqual(ruleFor('.proof-env > pre + .qed'), { right: padX, bottom: padY });
	assert.deepEqual(ruleFor('.proof-env > :is(ul, ol):has(+ .qed) > li:last-child'), { 'padding-right': ROOM });
	assert.deepEqual(ruleFor('.proof-env > pre:has(+ .qed)'), { 'padding-right': `calc(${padX} + ${ROOM})` });
});
