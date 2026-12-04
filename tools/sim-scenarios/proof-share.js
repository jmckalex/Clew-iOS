// The HTML share of a note with proofs (Clew-app's smoke/make-proof-end-vault.mjs
// vault, Proofs.md), run for real as the share's command runs it: the file it
// writes into tmp/ carries the page's stylesheets inlined, jmarkdown.css's
// (in the template's <style>) and preview.css's, each with the ∎ rule
// (Clew-app 39d49bd; jmarkdown 003f319, the sync to c40bdb7's p4). Run by
// tools/sim-smoke.mjs with --collect tmp; the Mac reads the file.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { workspaceStore, ipc } = window.__clew;
const log = (s) => console.log('smoke-proofshare: ' + s);
const tab = workspaceStore.openNote('Proofs.md', { newTab: true, defaultMode: 'reading' });
workspaceStore.setTabMode(tab.id, 'reading');
await sleep(4000);
try {
	const r = await ipc.invoke('clew:export-note', { path: 'Proofs.md', format: 'html' });
	log(`html ok ${JSON.stringify(r).slice(0, 300)}`);
} catch (err) {
	log(`html failed ${String(err?.message ?? err)}`);
}
await sleep(1500);
log('done');
