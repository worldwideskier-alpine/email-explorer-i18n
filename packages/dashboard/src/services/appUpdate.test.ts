import { afterEach, describe, expect, it, vi } from "vitest";
import {
	aNewBuildIsServed,
	looksLikeANewBuild,
	moduleScriptsIn,
	moduleScriptsOf,
	somethingIsBeingWritten,
} from "./appUpdate";

/**
 * A deployed fix that never reaches the screen is not a fix.
 *
 * What happened, and what this is here to stop happening again: a link fault
 * was repaired, the deployment was verified against production byte for byte,
 * and the phone that reported it saw no change whatever. The application was
 * on a home screen, and a page opened that way is resumed rather than loaded
 * -- so it went on running the build it had started with, and nothing in the
 * application could tell.
 *
 * The rules below are the whole of the judgement: what counts as a different
 * build, what counts as not knowing, and when a reload would cost somebody
 * something.
 */

const PAGE = `<!doctype html><html><head>
	<script type="module" crossorigin src="/assets/index-AAA111.js"></script>
	<link rel="stylesheet" href="/assets/index-BBB222.css">
	<link rel="modulepreload" href="/assets/shared-CCC333.js">
	<script src="/some-analytics.js"></script>
	</head><body><div id="app"></div></body></html>`;

/** A page as the running document has it: preloads the server never sent. */
function runningDocument(): Document {
	const doc = document.implementation.createHTMLDocument("app");
	const script = doc.createElement("script");
	script.type = "module";
	script.setAttribute("src", "/assets/index-AAA111.js");
	doc.head.appendChild(script);
	// What a dynamic import leaves behind. The catalogue for whichever
	// language was chosen is loaded this way, and the served file says
	// nothing about it.
	const preload = doc.createElement("link");
	preload.rel = "modulepreload";
	preload.href = "/assets/ja-DDD444.js";
	doc.head.appendChild(preload);
	return doc;
}

describe("which build a page is", () => {
	/**
	 * Only `<script type="module">`, and the fixture carries the two things
	 * that must not be counted: a preload, and an ordinary script. Both would
	 * otherwise make two pages of the same build look different.
	 */
	it("is the module scripts it names, and nothing else on the page", () => {
		expect(moduleScriptsIn(PAGE)).toEqual(["/assets/index-AAA111.js"]);
	});

	it("reads the same way from a live document", () => {
		expect(moduleScriptsOf(runningDocument())).toEqual([
			"/assets/index-AAA111.js",
		]);
	});

	/**
	 * The two sides have to agree, which is the whole point: the running
	 * document has collected preloads that the served file has never heard
	 * of, and if either side counted them the app would decide it was out of
	 * date every time somebody changed language -- and reload, and decide it
	 * again.
	 */
	it("says the served page and the running one are the same build", () => {
		expect(
			looksLikeANewBuild(
				moduleScriptsOf(runningDocument()),
				moduleScriptsIn(PAGE),
			),
		).toBe(false);
	});
});

describe("whether to reload", () => {
	it("reloads when the name has changed, which means the bytes have", () => {
		expect(
			looksLikeANewBuild(
				["/assets/index-AAA111.js"],
				["/assets/index-ZZZ999.js"],
			),
		).toBe(true);
	});

	it("does nothing when it is the same build", () => {
		expect(
			looksLikeANewBuild(
				["/assets/index-AAA111.js"],
				["/assets/index-AAA111.js"],
			),
		).toBe(false);
	});

	/**
	 * The dangerous direction. A captive portal, an error page, a dev server
	 * with no built assets: none of those mean "out of date", and reading them
	 * that way would put the app in a reload loop against a page that never
	 * satisfies it.
	 */
	it("treats not knowing as no", () => {
		expect(looksLikeANewBuild([], ["/assets/index-AAA111.js"])).toBe(false);
		expect(looksLikeANewBuild(["/assets/index-AAA111.js"], [])).toBe(false);
		expect(looksLikeANewBuild([], [])).toBe(false);
		expect(moduleScriptsIn("<html><body>login required</body></html>")).toEqual(
			[],
		);
	});
});

describe("what a reload would cost", () => {
	const page = () => {
		document.body.innerHTML = "";
		return document.body;
	};

	it("waits while a message is being written", () => {
		const body = page();
		body.innerHTML = '<div contenteditable="true">お世話になっております</div>';
		expect(somethingIsBeingWritten(document)).toBe(true);
	});

	it("waits while there is text in a box, focused or not", () => {
		const body = page();
		const area = document.createElement("textarea");
		area.value = "half a reply";
		body.appendChild(area);
		expect(somethingIsBeingWritten(document)).toBe(true);
	});

	it("waits while the cursor is in a field, even an empty one", () => {
		const body = page();
		const input = document.createElement("input");
		body.appendChild(input);
		input.focus();
		expect(somethingIsBeingWritten(document)).toBe(true);
	});

	it("goes ahead when nothing is being written", () => {
		const body = page();
		body.innerHTML =
			'<div contenteditable="true">   </div><textarea></textarea><p>読むだけ</p>';
		(document.activeElement as HTMLElement | null)?.blur?.();
		expect(somethingIsBeingWritten(document)).toBe(false);
	});
});

describe("whether a newer build is served", () => {
	const running = document.createElement("script");
	running.type = "module";
	running.setAttribute("src", "/assets/index-AAA111.js");
	const served = (entry: string) =>
		new Response(`<script type="module" src="/assets/${entry}"></script>`);

	afterEach(() => {
		running.remove();
		vi.unstubAllGlobals();
	});

	it("says yes when the served page names another build, and no when it names this one", async () => {
		document.head.appendChild(running);
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => served("index-ZZZ999.js")),
		);
		expect(await aNewBuildIsServed()).toBe(true);
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => served("index-AAA111.js")),
		);
		expect(await aNewBuildIsServed()).toBe(false);
	});

	it("says no when it cannot ask", async () => {
		document.head.appendChild(running);
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => {
				throw new TypeError("offline");
			}),
		);
		expect(await aNewBuildIsServed()).toBe(false);
	});
});

/**
 * A deploy that changed only sw.js -- the badge a notification has -- left
 * the page's scripts as they were, so a resumed app saw nothing new and went
 * on showing notifications the old way.
 */
describe("the script that shows notifications", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		Reflect.deleteProperty(navigator, "serviceWorker");
		document.body.innerHTML = "";
		document.head.innerHTML = "";
	});

	/** The app coming back to the front, with a build of its own loaded. */
	async function resumeWith(update: () => Promise<unknown>) {
		Object.defineProperty(navigator, "serviceWorker", {
			configurable: true,
			value: { getRegistration: async () => ({ update }) },
		});
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(PAGE)),
		);
		// A module of its own, so that its quiet period has not begun.
		vi.resetModules();
		const { checkOnce, reloading } = await import("./appUpdate");
		const reload = vi.spyOn(reloading, "now").mockImplementation(() => {});
		return { checkOnce, reload };
	}

	it("is asked for on a resume, though the page's build is the same", async () => {
		document.head.innerHTML =
			'<script type="module" src="/assets/index-AAA111.js"></script>';
		const update = vi.fn(async () => undefined);
		const { checkOnce, reload } = await resumeWith(update);

		await checkOnce();
		await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1));
		expect(reload).not.toHaveBeenCalled();

		// Not more than once a minute, like the rest of the check.
		await checkOnce();
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(update).toHaveBeenCalledTimes(1);
	});

	it("is asked for while a message is being written", async () => {
		document.body.innerHTML = "<textarea></textarea>";
		(document.querySelector("textarea") as HTMLTextAreaElement).value = "Dear";
		const update = vi.fn(async () => undefined);
		const { checkOnce } = await resumeWith(update);
		await checkOnce();
		await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(1));
	});

	it("leaves a new build to be picked up when it cannot be had", async () => {
		document.head.innerHTML =
			'<script type="module" src="/assets/index-OLD000.js"></script>';
		const { checkOnce, reload } = await resumeWith(async () => {
			throw new TypeError("offline");
		});
		await checkOnce();
		expect(reload).toHaveBeenCalledTimes(1);
	});
});
