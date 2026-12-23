/**
 * Noticing that the deployment has moved on, and catching up.
 *
 * Why this exists, plainly: a fix was deployed, verified against production
 * byte for byte, and the person who reported the fault saw no change at all.
 * The application was on their home screen. A page opened that way is never
 * closed -- tapping the icon resumes the document that is already running --
 * so the browser had no occasion to ask for index.html again, and the phone
 * went on running the build it had loaded days earlier. Nothing was broken;
 * the repair simply could not reach the screen.
 *
 * That is not a mail bug, but it decides whether any mail bug can ever be
 * said to be fixed, so it is handled here rather than by asking somebody to
 * force-close an app.
 *
 * What it does not do: poll. It looks when the application comes back to the
 * front, which is exactly the moment a resumed page may be stale, and not
 * more than once a minute.
 *
 * And what it will not do is reload over somebody's writing. A reload throws
 * away an unsent message, and a new build is never worth that -- so when
 * anything is being typed the check simply does nothing and the next resume
 * tries again.
 */

/** Not more than once a minute, however often the app is switched to. */
const QUIET_PERIOD_MS = 60_000;

let lastLookedAt = 0;

/**
 * The entry scripts a page names, as the page itself spells them.
 *
 * Only `<script type="module">`: those are written into index.html at build
 * time and stay put. Locale catalogues and other chunks arrive later as
 * dynamic imports and add `<link rel="modulepreload">` elements to the
 * running document that the served file knows nothing about -- comparing
 * those would report a new build every time somebody changed language.
 */
export function moduleScriptsIn(html: string): string[] {
	const scripts: string[] = [];
	for (const tag of html.match(/<script\b[^>]*>/gi) ?? []) {
		if (!/\btype\s*=\s*["']?module\b/i.test(tag)) continue;
		const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
		if (src) scripts.push(src);
	}
	return scripts.sort();
}

/** The same question asked of the document this code is running in. */
export function moduleScriptsOf(doc: Document): string[] {
	return [...doc.querySelectorAll('script[type="module"][src]')]
		.map((script) => script.getAttribute("src") ?? "")
		.filter(Boolean)
		.sort();
}

/**
 * Whether these are the same build.
 *
 * Vite puts a hash of the contents in each file name, so a different name is
 * a different build and the same name is the same bytes. An empty list on
 * either side means the question could not be answered -- a dev server, an
 * error page, a captive portal -- and an unanswered question must not be read
 * as "out of date", or the app would reload itself forever.
 */
export function looksLikeANewBuild(
	running: string[],
	served: string[],
): boolean {
	if (running.length === 0 || served.length === 0) return false;
	return running.join(",") !== served.join(",");
}

/**
 * Whether reloading right now would take something away from someone.
 *
 * Deliberately broad: a cursor in any field counts, and so does any text
 * left in a box or in the message editor, focused or not. The cost of being
 * wrong in this direction is that the update waits until the next time the
 * app is opened; the cost of being wrong in the other direction is a message
 * somebody had written.
 */
export function somethingIsBeingWritten(doc: Document): boolean {
	if (holds > 0) return true;
	const active = doc.activeElement;
	if (
		(active instanceof HTMLInputElement ||
			active instanceof HTMLTextAreaElement ||
			(active instanceof HTMLElement && active.isContentEditable)) &&
		!active.closest(NOT_WRITING)
	) {
		return true;
	}
	for (const field of doc.querySelectorAll("textarea")) {
		if (field.closest(NOT_WRITING)) continue;
		if (field.value.trim()) return true;
	}
	for (const editor of doc.querySelectorAll('[contenteditable="true"]')) {
		if (editor.closest(NOT_WRITING)) continue;
		if ((editor.textContent ?? "").trim()) return true;
	}
	// A filled box is writing too: the composer's To is an input, and so is
	// a picked attachment. Only boxes someone can type into --
	// a disabled one showing a stored value is not being written.
	for (const field of doc.querySelectorAll("input")) {
		if (field.disabled || field.readOnly || field.closest(NOT_WRITING)) {
			continue;
		}
		if (field.type === "file") {
			if (field.files && field.files.length > 0) return true;
		} else if (TYPED.has(field.type) && field.value.trim()) {
			return true;
		}
	}
	return false;
}

/**
 * A box whose text is not somebody's writing: the header's search box keeps
 * the query after the search has run, and the settings screen's name and
 * signature arrive filled in with what is stored. Counted, it held on every screen that
 * has the header, so a session that ended there never reached sign-in and a
 * new build was never picked up. The sign-in, registration and reset-request
 * forms are the same: a browser fills them itself, and puts it back after a
 * reload -- counted, a sign-in page left open over a deploy kept the old
 * build, and showed an old Turnstile widget after the fix had shipped.
 */
const NOT_WRITING = "[data-not-writing]";

/**
 * Input types somebody types words into.
 *
 * Not a password box. The browser fills a current-password box itself, on
 * every screen that has one, and fills it again after a reload -- counted,
 * /account and /admin were always "being written", and a tab left on either
 * kept the old build for good. What is in one costs nothing to type again.
 * A focused one still counts, like any field being typed into.
 */
const TYPED = new Set(["text", "email", "search", "url", "tel"]);

let holds = 0;

/**
 * Keeps the page from reloading until the returned function is called, for
 * work in progress that shows in no field -- a restore feeding messages to
 * the server one at a time, which a reload would cut off halfway.
 */
export function holdReload(): () => void {
	holds += 1;
	let released = false;
	return () => {
		if (released) return;
		released = true;
		holds -= 1;
	};
}

/**
 * What answered when the page was asked for: the page itself, a redirect
 * (something in front of the site wants the browser to go elsewhere), or
 * nothing worth reading.
 */
type Served = { page: string } | "redirected" | null;

/**
 * Asks the server what the page says now, without going through the cache
 * and without following a redirect.
 *
 * `/` and not `/index.html`: under this deployment's asset settings
 * `/index.html` answers with a redirect to `/` (measured, with
 * auto-trailing-slash), so asking for it would read as "redirected" every
 * time.
 */
async function servedPage(): Promise<Served> {
	try {
		const response = await fetch("/", {
			cache: "no-store",
			redirect: "manual",
		});
		if (response.type === "opaqueredirect") return "redirected";
		if (!response.ok) return null;
		return { page: await response.text() };
	} catch {
		// Offline, or the request was refused. Not knowing is not a reason to
		// do anything.
		return null;
	}
}

/**
 * Whether the server now answers with a build other than the one running.
 * False when that cannot be known -- offline, a redirect, or a page with no
 * module scripts to compare.
 */
export async function aNewBuildIsServed(): Promise<boolean> {
	const running = moduleScriptsOf(document);
	if (running.length === 0) return false;

	const served = await servedPage();
	if (served === null || served === "redirected") return false;

	return looksLikeANewBuild(running, moduleScriptsIn(served.page));
}

/** How the page reloads; a test watches it rather than jsdom. */
export const reloading = {
	now() {
		window.location.reload();
	},
};

/** When the page last reloaded to go through a redirect; see mayGoThrough. */
const WENT_THROUGH = "reloadsThroughARedirect";
const HOUR_MS = 60 * 60 * 1000;
const THROUGH_PER_HOUR = 2;

/**
 * Whether the page may reload to go through a redirect now, and if so,
 * counts it. Twice an hour at most: a reload that comes back to the same
 * redirect -- a sign-in an installed app cannot finish, say -- must not
 * become a loop. With storage that cannot be read or written the count
 * cannot be kept, so the answer is no.
 */
function mayGoThrough(now: number): boolean {
	let stored: string | null;
	try {
		stored = localStorage.getItem(WENT_THROUGH);
	} catch {
		return false;
	}
	let recent: number[] = [];
	try {
		const parsed: unknown = JSON.parse(stored ?? "[]");
		if (Array.isArray(parsed)) {
			recent = parsed.filter(
				(at): at is number =>
					typeof at === "number" && at <= now && now - at < HOUR_MS,
			);
		}
	} catch {
		// Not ours to read: counted as none.
	}
	if (recent.length >= THROUGH_PER_HOUR) return false;
	try {
		localStorage.setItem(WENT_THROUGH, JSON.stringify([...recent, now]));
	} catch {
		return false;
	}
	return true;
}

/**
 * Has the browser look for a new sw.js, the script that shows notifications.
 *
 * A browser looks for one when a page is loaded, and a resumed page is not.
 * The reload below covers a deploy that changed the page's own scripts and
 * no other: one that changed sw.js alone names the same build, so a phone
 * kept its old notifications until something else shipped (measured in
 * Chromium: a page left open kept the old worker through a resume, and had
 * the new one after this). It reloads nothing, so writing is no reason to
 * wait. Offline, or behind a lapsed sign-in, it fails and the worker there
 * is stays.
 */
async function lookForANewServiceWorker(): Promise<void> {
	try {
		const registered = await navigator.serviceWorker?.getRegistration();
		await registered?.update();
	} catch {
		// The next resume asks again.
	}
}

/**
 * Looks once, when the app comes back to the front.
 *
 * A redirect where the page should be is something in front of the site --
 * Cloudflare Access, its sign-in lapsed -- that wants the browser to come to
 * it. A request from script cannot go there (measured in Chromium against a
 * stand-in that redirects: a request the dashboard sends ends as a network
 * error with no answer, and the session is kept), so every request the app
 * made failed and nothing said why, and a device whose notifications had
 * stopped stayed that way. A reload is a navigation, which can. Whether
 * Access itself answers this request with a redirect is not measured here;
 * every deploy asks it and says (access-door.mjs in the Worker). It is the
 * same request this check already made, so nothing more is asked of the
 * server on a resume.
 */
export async function checkOnce(): Promise<void> {
	const now = Date.now();
	if (now - lastLookedAt < QUIET_PERIOD_MS) return;
	lastLookedAt = now;
	void lookForANewServiceWorker();

	const running = moduleScriptsOf(document);
	if (running.length === 0) return;
	const served = await servedPage();
	if (served === null) return;
	if (served === "redirected") {
		if (somethingIsBeingWritten(document)) return;
		if (mayGoThrough(now)) reloading.now();
		return;
	}
	if (!looksLikeANewBuild(running, moduleScriptsIn(served.page))) return;
	if (somethingIsBeingWritten(document)) return;

	reloading.now();
}

/**
 * Starts watching. Safe to call once, from the entry point.
 *
 * `visibilitychange` covers switching back to the app; `pageshow` with
 * `persisted` covers a document restored from the back/forward cache, which
 * is a resumed page that fires no load event at all.
 *
 * Neither fires on a first load, which is deliberate: a page that has just
 * been fetched cannot be out of date, and asking anyway would spend a request
 * at every start and put the app inside its own quiet period for the first
 * minute -- exactly the minute in which somebody who just reopened it might
 * switch away and back.
 */
export function watchForANewBuild(): void {
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "visible") void checkOnce();
	});
	window.addEventListener("pageshow", (event) => {
		if (event.persisted) void checkOnce();
	});
}
