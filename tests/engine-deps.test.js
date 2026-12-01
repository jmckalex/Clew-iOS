// The engine's dependencies are its own lockfile's (scripts/engine-deps.js,
// Clew-app efab71a): the stamp's rule, what refuses a build, and the bundle
// guard — no engine package from the root, none twice (scripts/build.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stampIsCurrent, sourceHash, engineDepsProblem, ENGINE_DIR, ENGINE_MODULES } from '../scripts/engine-deps.js';
import { engineBundleProblems } from '../scripts/build.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

test('a stamp is current only for `npm ci`\'s install of this package.json and lockfile', () => {
	assert.equal(stampIsCurrent({ hash: 'h', how: 'ci' }, 'h'), true);
	assert.equal(stampIsCurrent({ hash: 'h', how: 'fallback' }, 'h'), false, 'no fallback is ever current');
	assert.equal(stampIsCurrent({ hash: 'old', how: 'ci' }, 'h'), false);
	assert.equal(stampIsCurrent(null, 'h'), false);
});

test('a build is refused without the lockfile, without the stamp, or with a stamp for another lockfile', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clew-engine-deps-'));
	try {
		fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"x"}');
		assert.match(engineDepsProblem(dir), /no package-lock\.json/);
		fs.writeFileSync(path.join(dir, 'package-lock.json'), '{"lockfileVersion":3}');
		assert.match(engineDepsProblem(dir), /not installed from its lockfile/);
		fs.mkdirSync(path.join(dir, 'node_modules'));
		fs.writeFileSync(path.join(dir, 'node_modules', '.clew-engine-deps.json'), JSON.stringify({ hash: sourceHash(dir), how: 'ci' }));
		assert.equal(engineDepsProblem(dir), null);
		fs.writeFileSync(path.join(dir, 'package-lock.json'), '{"lockfileVersion":3,"changed":true}');
		assert.match(engineDepsProblem(dir), /another package\.json or lockfile/);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test('this checkout\'s engine is installed from its lockfile, which is Clew-app\'s', () => {
	assert.equal(engineDepsProblem(ENGINE_DIR), null);
	const lock = JSON.parse(fs.readFileSync(path.join(ENGINE_DIR, 'package-lock.json'), 'utf8'));
	for (const name of ['marked', 'highlight.js', 'mathjs']) {
		const installed = JSON.parse(fs.readFileSync(path.join(ENGINE_MODULES, name, 'package.json'), 'utf8')).version;
		assert.equal(installed, lock.packages[`node_modules/${name}`].version, `${name} is the lockfile's`);
	}
});

test('the bundle guard: an engine package from the root, or one carried twice, is named', () => {
	const own = (p) => path.relative(root, path.join(ENGINE_MODULES, p));
	const rootMods = (p) => path.relative(root, path.join(root, 'node_modules', p));
	const meta = (inputs) => ({ inputs: Object.fromEntries(inputs.map((i) => [i, {}])) });
	assert.deepEqual(engineBundleProblems(meta([own('marked/lib/marked.esm.js'), own('highlight.js/lib/core.js'), 'src/worker/engine-worker.js'])), []);
	const twice = engineBundleProblems(meta([own('highlight.js/lib/core.js'), rootMods('highlight.js/lib/index.js')]));
	assert.ok(twice.some((p) => p.startsWith('highlight.js from ')), JSON.stringify(twice));
	assert.ok(twice.some((p) => p.startsWith('highlight.js twice')), JSON.stringify(twice));
	assert.deepEqual(engineBundleProblems(meta([rootMods('@codemirror/state/dist/index.js')])), [], 'a package the engine does not have is the root\'s to give');
});
