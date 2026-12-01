// The engine's production dependencies, installed from ITS OWN lockfile
// (vendor/jmarkdown/package-lock.json, which sync-upstream copies from
// Clew-app) into vendor/jmarkdown/node_modules — the set the Mac ships
// (Clew-app efab71a, scripts/engine-deps.js: one engine, one set of
// dependencies on every platform). esbuild resolves the engine's imports
// there before the root's, and scripts/build.js takes the engine's
// require() surface (src/worker/shims/require-registry.js) from there too.
//
// Until 2026-12-01 the iPad bundled the engine with Clew-iOS's ROOT lockfile
// instead: 59 of the engine's production packages at other versions
// (marked 16.4.2 for the Mac's 16.2.1, highlight.js 11.12.0 for 11.11.1,
// mathjs 14.9.1 for 14.4.0, …). Over the seed and study vaults' 78 notes the
// preview's HTML and the LaTeX export came out identical either way
// (UPSTREAM-6341C9E-PLAN.md, p2); the point is that nothing can drift.
//
// Clew-app's command and stamp, with one difference: NO `npm install`
// fallback. A lockfile `npm ci` refuses fails the install, and so the build
// (Clew-boss, 2026-12-01; Clew-app 42762c1 found a fallback install is never
// current). scripts/build.js refuses to bundle the engine unless the stamp
// says this exact package.json and lockfile were installed by `npm ci`.
//
//   node scripts/engine-deps.js [--force]      (npm run engine-deps)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const ENGINE_DIR = path.join(root, 'vendor', 'jmarkdown');
export const ENGINE_MODULES = path.join(ENGINE_DIR, 'node_modules');

// Clew-app's command, word for word (--legacy-peer-deps: marked-emoji's
// peer range trails the marked the engine uses).
export const ENGINE_DEPS_COMMAND = 'npm ci --omit=dev --ignore-scripts --no-audit --no-fund --legacy-peer-deps';
const STAMP = '.clew-engine-deps.json';

/** The hash of the manifest and lockfile the install is made from. */
export function sourceHash(dir = ENGINE_DIR) {
	const h = crypto.createHash('sha256');
	for (const file of ['package.json', 'package-lock.json']) {
		const p = path.join(dir, file);
		h.update(file).update(fs.existsSync(p) ? fs.readFileSync(p) : '');
	}
	return h.digest('hex');
}

/** Whether a stamp says node_modules is `npm ci`'s install of this hash. */
export function stampIsCurrent(stamp, hash) {
	return Boolean(stamp) && stamp.hash === hash && stamp.how === 'ci';
}

/** Why the engine's node_modules is not the lockfile's install, or null. */
export function engineDepsProblem(dir = ENGINE_DIR) {
	if (!fs.existsSync(path.join(dir, 'package-lock.json'))) return `${path.relative(root, dir)} has no package-lock.json (npm run sync-upstream copies it)`;
	let stamp = null;
	try { stamp = JSON.parse(fs.readFileSync(path.join(dir, 'node_modules', STAMP), 'utf8')); } catch { /* none */ }
	if (!stamp) return `${path.relative(root, dir)}/node_modules is not installed from its lockfile`;
	if (!stampIsCurrent(stamp, sourceHash(dir))) return `${path.relative(root, dir)}/node_modules was installed from another package.json or lockfile`;
	return null;
}

/** Install from the lockfile, unless the stamp says it is current. Throws if `npm ci` fails. */
export function installEngineDeps(dir = ENGINE_DIR, { force = false, log = console.log } = {}) {
	if (!force && !engineDepsProblem(dir)) {
		log(`engine-deps: ${path.relative(root, dir)} is current`);
		return 'current';
	}
	execSync(ENGINE_DEPS_COMMAND, { cwd: dir, stdio: 'inherit' });
	fs.writeFileSync(path.join(dir, 'node_modules', STAMP), `${JSON.stringify({ hash: sourceHash(dir), how: 'ci' })}\n`);
	log(`engine-deps: installed ${path.relative(root, dir)} from its lockfile`);
	return 'ci';
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	installEngineDeps(ENGINE_DIR, { force: process.argv.includes('--force') });
}
