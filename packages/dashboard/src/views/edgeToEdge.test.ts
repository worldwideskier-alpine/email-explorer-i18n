import { describe, expect, it } from "vitest";

/**
 * On a phone a screen that is one card goes from edge to edge.
 *
 * The frame round the inbox -- a grey margin, a border, round corners and a
 * shadow -- took 34 of 448px, with 24px more inside it on each side. On a
 * computer it sets the card off from the page; on a phone the card is the
 * page. Reported by the owner on 2026-12-23, with the room above and below
 * the folder's name and each message.
 *
 * Measured in Chromium at 448x870, twenty made-up messages: subjects 366px
 * wide before and 416 after, the first message at 225px and at 176, and six
 * whole messages on the screen against eight. The buttons are 36px square as
 * they were. At 640 and 1280px every screen is the same to the pixel.
 *
 * Layout is not something vitest can see, so what is held here is the
 * arrangement: nothing below sm puts the frame back, and a screen added to
 * the mailbox frame has to say which kind it is.
 */

const views = import.meta.glob<string>("./*.vue", {
	query: "?raw",
	import: "default",
	eager: true,
});
const router = Object.values(
	import.meta.glob<string>("../router/index.ts", {
		query: "?raw",
		import: "default",
		eager: true,
	}),
)[0];

/** The screens shown inside the mailbox frame, by the router's own list. */
const framed = (() => {
	const from = router.indexOf("children: [");
	const block = router.slice(from, router.indexOf("\n\t\t\t],", from));
	return [...block.matchAll(/component: (\w+)/g)].map((found) => found[1]);
})();

/** Screens of several parts, which keep a margin and a card's look. */
const KEEPS_A_MARGIN = ["Settings"];
const edgeToEdge = framed.filter((name) => !KEEPS_A_MARGIN.includes(name));

/** The classes of each element a screen may have at its root. */
const roots = (name: string): string[][] => {
	const source = views[`./${name}.vue`];
	const template = source.slice(0, source.indexOf("\n</template>"));
	return [...template.matchAll(/^ {2}<div\b[^>]*?\sclass="([^"]*)"/gm)].map(
		(found) => found[1].split(/\s+/),
	);
};

/** Classes that apply on a phone: every width, or below sm. */
const onAPhone = (classes: string[]): string[] =>
	classes
		.filter((name) => !name.includes(":") || name.startsWith("max-sm:"))
		.map((name) => name.replace("max-sm:", ""));

/** The classes of the element whose tag holds `marker`. */
const classesAt = (source: string, marker: string): string[] => {
	const at = source.indexOf(marker);
	expect(at, marker).toBeGreaterThan(0);
	const tag = source.lastIndexOf("<", at);
	const own = source.indexOf('class="', tag) + 7;
	return source.slice(own, source.indexOf('"', own)).split(/\s+/);
};

/** Padding above and below on a phone, in px. */
const paddingUpAndDown = (classes: string[]): number =>
	onAPhone(classes).reduce((sum, name) => {
		const [, side, size] = /^p([ytb]?)-([\d.]+)$/.exec(name) ?? [];
		if (size === undefined) return sum;
		return sum + Number(size) * 4 * (side === "t" || side === "b" ? 1 : 2);
	}, 0);

describe("the mailbox's screens on a phone", () => {
	it("are the ones this test knows", () => {
		expect(framed).toHaveLength(6);
		for (const name of KEEPS_A_MARGIN) expect(framed).toContain(name);
	});

	it("are given no margin by the frame", () => {
		const main = classesAt(views["./Mailbox.vue"], "<main ");
		expect(onAPhone(main).filter((name) => /^[pm]\w?-/.test(name))).toEqual([]);
		expect(main).toContain("sm:p-4");
	});

	it.each(edgeToEdge)("go from edge to edge, to the foot: %s", (name) => {
		const cards = roots(name);
		expect(cards.length).toBeGreaterThan(0);
		for (const card of cards) {
			const here = onAPhone(card);
			expect(
				here.filter((it) =>
					/^(border|rounded|shadow|-?m\w?)(-(\d|\w?xl|lg|md|sm|full)|$)/.test(
						it,
					),
				),
			).toEqual([]);
			// Otherwise the grey page shows under a short list.
			expect(here.some((it) => it === "h-full" || it === "min-h-full")).toBe(
				true,
			);
			// The card's look is kept from sm up.
			expect(card.some((it) => it.startsWith("sm:rounded"))).toBe(true);
			expect(card.some((it) => it.startsWith("sm:shadow"))).toBe(true);
		}
	});

	it.each(KEEPS_A_MARGIN)("keep a margin of their own: %s", (name) => {
		for (const card of roots(name)) expect(card).toContain("max-sm:m-4");
	});

	it("give the folder's name and each message little room of their own", () => {
		const list = views["./EmailList.vue"];
		const heading = list.slice(0, list.indexOf("<h1"));
		expect(
			paddingUpAndDown(
				classesAt(list, heading.slice(heading.lastIndexOf("<div"))),
			),
		).toBeLessThanOrEqual(8);
		expect(
			paddingUpAndDown(classesAt(list, '@click="handleRowClick(')),
		).toBeLessThanOrEqual(10);
	});
});
