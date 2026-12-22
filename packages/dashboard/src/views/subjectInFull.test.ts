import { describe, expect, it } from "vitest";

/**
 * A subject is read whole on every screen that shows one.
 *
 * It was cut off with an ellipsis everywhere but the search results: on a
 * phone the list gave it what the four buttons left, nine or ten characters,
 * and the open message one line. Reported by the owner on 2026-12-22, from a
 * phone, where no screen said what "[Important] about the form that..." was.
 *
 * Measured in Chromium against the built stylesheet with a subject of sixty
 * Japanese characters, a 140-character address with nowhere to break, and one
 * of two letters, at 320, 360, 568, 768, 1023 and 1280px: nothing cut, no
 * sideways scroll, no action over the subject or over Back, and the row as
 * tall under a mouse as before it. Layout is not something vitest can see, so
 * what is held here is the arrangement that produced that.
 */

const sources = import.meta.glob(
	["./EmailList.vue", "./SearchResults.vue", "./EmailDetail.vue"],
	{ query: "?raw", import: "default", eager: true },
) as Record<string, string>;
const composer = Object.values(
	import.meta.glob("../components/ComposeEmail.vue", {
		query: "?raw",
		import: "default",
		eager: true,
	}) as Record<string, string>,
)[0];

/** The classes of the element that shows the subject. */
const shownWith = (source: string): string[] => {
	const at = source.indexOf(">{{ email.subject }}<");
	if (at < 0) throw new Error("the subject is no longer findable");
	const tag = source.lastIndexOf("<", at);
	const own = source.indexOf(' class="', tag);
	return source.slice(own + 8, source.indexOf('"', own + 8)).split(/\s+/);
};

describe("a subject", () => {
	it.each(Object.keys(sources))("wraps instead of being cut: %s", (file) => {
		const classes = shownWith(sources[file]);
		for (const cut of ["truncate", "whitespace-nowrap", "text-ellipsis"]) {
			expect(classes).not.toContain(cut);
		}
		// An address or a run of letters has nowhere to wrap of its own, and
		// a flex item is not pressed below it without min-w-0.
		expect(classes).toContain("break-words");
		expect(classes).toContain("min-w-0");
	});

	it("has the whole width of the row in the list, not what the buttons leave", () => {
		const list = sources["./EmailList.vue"];
		const subject = list.indexOf(">{{ email.subject }}<");
		const lastButton = list.indexOf('@click.prevent="handleDelete(email.id)"');
		const row = list.slice(
			list.indexOf("handleRowClick($event"),
			list.indexOf("</a>"),
		);
		expect(lastButton).toBeGreaterThan(0);
		expect(subject).toBeGreaterThan(lastButton);
		// The line the buttons are on is as tall without them, so hovering
		// over a row does not move the ones below it.
		expect(row).toMatch(/<div class="[^"]*\bmin-h-9\b[^"]*">/);
	});

	it("is limited in the lists only, and at twelve lines", () => {
		expect(shownWith(sources["./EmailList.vue"])).toContain("line-clamp-12");
		expect(shownWith(sources["./SearchResults.vue"])).toContain(
			"line-clamp-12",
		);
		expect(
			shownWith(sources["./EmailDetail.vue"]).filter((c) =>
				c.startsWith("line-clamp"),
			),
		).toEqual([]);
	});

	it("shares a line with the actions of an open message only where both fit", () => {
		const detail = sources["./EmailDetail.vue"];
		const header = detail.slice(0, detail.indexOf("</h1>"));
		const rows = [...header.matchAll(/<div class="([^"]*)"/g)].map((m) => m[1]);
		expect(rows.some((r) => /\bflex-wrap\b/.test(r))).toBe(true);
		// The one that holds Back: allowed to shrink, or given a basis of
		// nothing, it never wraps and Back is drawn under Reply.
		const beforeBack = header.slice(0, header.indexOf("router.back()"));
		const group = [...beforeBack.matchAll(/<div class="([^"]*)"/g)].at(-1);
		expect(group?.[1]).toMatch(/\bmax-w-full\b/);
		expect(group?.[1]).not.toMatch(/\b(min-w-0|flex-1)\b/);
	});

	it("is written in a box that grows, so a reply's is read whole", () => {
		const tag = /<textarea\s+id="subject"[\s\S]*?>/.exec(composer)?.[0] ?? "";
		expect(tag).toContain("field-sizing-content");
		expect(tag).toContain('rows="1"');
		expect(tag).not.toMatch(/\bmax-h-/);
	});
});
