// Settings in a narrow pane on the iPad — the owner's answer to Q1
// (2026-12-01, "(B) Adapt"): upstream's sidebar of pages (Clew-app 56b13f5)
// while the view is wide enough; below that, the iPad's own pattern — the
// list of pages with its search box, a tap opening the page across the whole
// pane, "‹ Settings" going back. Measured before: a 276 px pane (both
// sidebars open) gave the sidebar 150 px and the page 126 px, one word a line
// (UPSTREAM-6341C9E-PLAN.md, Q1).
//
// The view is upstream's, untouched on disk; scripts/build.js patches four
// calls into it (watchSettingsWidth in subscribe(), adaptSettings at the end
// of render(), narrowShow in #show, narrowTap in a page's click, and
// narrowSearched at the end of #search). Everything else is here, and the
// look is src/ios/styles/ios.css (`.settings-view.is-narrow`). Upstream
// candidate: the view adapts by its own width on every host.
//
// What decides the layout is the VIEW's width (a ResizeObserver), not the
// window's: Split View, Slide Over and the two sidebars all narrow it.
import { onSettingsPageRequest } from '../../vendor/clew/renderer/settings-page.js';

/** Below this width (CSS px) the view is a list, then a page. */
export const NARROW_BELOW = 600;

/**
 * The layout's state, one per view:
 *   narrow   null until measured, then whether the view is below NARROW_BELOW
 *   showing  'list' | 'page' (what a narrow view shows); null until decided
 *   only     a page id: a search's results shown for that page alone
 * @typedef {{ narrow: boolean|null, showing: 'list'|'page'|null, only: string|null }} NarrowState
 */
export const INITIAL = Object.freeze({ narrow: null, showing: null, only: null });

/**
 * What an event does to the state (pure, for tests).
 *   { type: 'measure', width, requested }  the view's width; `requested`: a
 *       page was asked for (openSettings(page)) before this view was drawn
 *   { type: 'show' }                       a page shown (a tap with no
 *       search, or a request while open)
 *   { type: 'tap-hits', page }             a page tapped while a search
 *       has hits on it: its results, the search kept
 *   { type: 'back' }                       "‹ Settings"
 * A width of 0 (the tab hidden) changes nothing.
 * @param {NarrowState} state
 * @returns {NarrowState}
 */
export function reduce(state, event) {
	switch (event.type) {
		case 'measure': {
			if (!(event.width > 0)) return state;
			const narrow = event.width < NARROW_BELOW;
			if (narrow === state.narrow) return state;
			if (!narrow) return { ...state, narrow: false, only: null };
			// Into narrow from wide: the page that was showing stays. A first
			// measure: the list — or the page asked for, or one already shown.
			const showing = state.narrow === false ? 'page' : (state.showing ?? (event.requested ? 'page' : 'list'));
			return { narrow: true, showing, only: null };
		}
		case 'show': return { ...state, showing: 'page', only: null };
		case 'tap-hits': return state.narrow ? { ...state, showing: 'page', only: event.page } : state;
		case 'back': return { ...state, showing: 'list', only: null };
		default: return state;
	}
}

const states = new WeakMap();
const navScroll = new WeakMap();
// A page asked for while no settings view was open: the view about to be
// drawn opens on that page, not the list. One open while the request comes
// shows it itself (#show → narrowShow).
let requested = false;
onSettingsPageRequest(() => {
	if (!globalThis.document?.querySelector('clew-settings-view')) requested = true;
});

const stateOf = (view) => states.get(view) ?? INITIAL;

function dispatch(view, event) {
	const before = stateOf(view);
	const after = reduce(before, event);
	if (event.type === 'measure' && before.narrow === null && after.narrow !== null) requested = false;
	if (after === before) return;
	const nav = view.querySelector(':scope > .settings-nav');
	// The list's scroll is kept while a page covers it (display: none would
	// lose it).
	if (nav && before.narrow && before.showing === 'list' && after.showing === 'page') navScroll.set(view, nav.scrollTop);
	states.set(view, after);
	apply(view);
	if (nav && after.narrow && after.showing === 'list' && before.showing === 'page') nav.scrollTop = navScroll.get(view) ?? 0;
	if (after.showing === 'page' && before.showing !== 'page') {
		const main = view.querySelector(':scope > .settings-main');
		if (main) main.scrollTop = 0;
	}
	if (!paneShown(before) && paneShown(after)) repaintHighlights();
}

/** Whether the page pane is drawn: wide, or narrow showing a page. */
const paneShown = (s) => s.narrow !== true || s.showing === 'page';

// WebKit draws a custom highlight only over text that was laid out when the
// highlight was set: a search typed in the narrow list (the page pane hidden)
// left its words unmarked once a page was shown (measured: 6 ranges set,
// none drawn). Setting the same Highlight again draws nothing; a NEW one over
// the same ranges does (measured) — so, once the pane is drawn, that.
const HIGHLIGHT = 'clew-settings-match';
function repaintHighlights() {
	const highlights = globalThis.CSS?.highlights;
	if (!highlights?.has(HIGHLIGHT) || typeof Highlight !== 'function') return;
	requestAnimationFrame(() => {
		const h = highlights.get(HIGHLIGHT);
		if (!h) return;
		highlights.delete(HIGHLIGHT);
		highlights.set(HIGHLIGHT, new Highlight(...h));
	});
}

/** The state's classes on the view and its pages. */
function apply(view) {
	const { narrow, showing, only } = stateOf(view);
	view.classList.toggle('is-narrow', narrow === true);
	view.classList.toggle('is-narrow-page', narrow === true && showing === 'page');
	for (const page of view.querySelectorAll('.settings-page')) {
		page.classList.toggle('narrow-other', Boolean(only) && page.dataset.page !== only);
	}
}

/**
 * Watch the view's width while it is connected (patched into subscribe(),
 * through ClewElement#listen: the returned function stops it).
 * @param {HTMLElement} view
 * @returns {() => void}
 */
export function watchSettingsWidth(view) {
	if (typeof ResizeObserver !== 'function') return () => {};
	const observer = new ResizeObserver(() => dispatch(view, { type: 'measure', width: view.getBoundingClientRect().width, requested }));
	observer.observe(view);
	return () => observer.disconnect();
}

/**
 * At the end of every render() (which replaces the view's DOM): "‹ Settings"
 * at the top of the page pane, the list's "no match" line, the state's
 * classes again, and a first measure (no wide frame before the list).
 * @param {HTMLElement} view
 */
export function adaptSettings(view) {
	const main = view.querySelector(':scope > .settings-main');
	if (main && !main.querySelector(':scope > .settings-back')) {
		const back = document.createElement('button');
		back.type = 'button';
		back.className = 'settings-back';
		back.setAttribute('aria-label', 'Back to Settings');
		back.innerHTML = '<svg viewBox="0 0 10 16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">'
			+ '<path d="M8 2L2 8l6 6"/></svg><span>Settings</span>';
		back.addEventListener('click', () => dispatch(view, { type: 'back' }));
		main.prepend(back);
	}
	const search = view.querySelector(':scope > .settings-nav > .settings-search');
	if (search && !search.nextElementSibling?.classList.contains('settings-nav-none')) {
		const none = document.createElement('p');
		none.className = 'settings-nav-none';
		none.hidden = true;
		search.after(none);
	}
	apply(view);
	dispatch(view, { type: 'measure', width: view.getBoundingClientRect().width, requested });
}

/** #show: a page shown — a narrow view shows it across the pane. */
export function narrowShow(view) {
	requested = false;
	dispatch(view, { type: 'show' });
}

/**
 * A page tapped in the list. While a search has hits on it, a narrow view
 * shows that page's results (the words highlighted, the search kept for
 * "‹ Settings"); returns true, and upstream's handler (end the search, show
 * the page) is skipped. Otherwise false, and upstream's runs.
 * @param {HTMLElement} view
 * @param {string} page
 * @param {boolean} hits
 */
export function narrowTap(view, page, hits) {
	if (!hits || stateOf(view).narrow !== true) return false;
	dispatch(view, { type: 'tap-hits', page });
	return true;
}

/**
 * The end of #search: upstream says "No setting matches" in the page pane,
 * which a narrow list hides, so the list says it under its search box.
 * @param {HTMLElement} view
 * @param {boolean} none - a search with no matches anywhere
 */
export function narrowSearched(view, none) {
	const line = view.querySelector('.settings-nav-none');
	if (!line) return;
	line.textContent = none ? 'No setting matches. Try fewer or shorter words.' : '';
	line.hidden = !none;
}

/** For tests: the state a view has. */
export function narrowStateOf(view) { return stateOf(view); }
