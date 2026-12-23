import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, h, nextTick, ref } from "vue";
import { i18n } from "@/i18n";
import { englishWith } from "@/testing/english";
import RecipientField from "./RecipientField.vue";

/**
 * The address fields offer the contacts, and take an address no more freely
 * than the `type="email" multiple` fields they replaced.
 *
 * What must not go wrong is who the mail goes to: Enter picks only what is
 * marked, nothing is marked beside a whole address, and a pick replaces the
 * entry being typed and no other.
 */

const contacts = [
	{ id: 1, name: "Ann Reed", email: "ann@example.com" },
	{ id: 2, name: "Bob Sample", email: "bob@example.org" },
	{ id: 3, name: null, email: "annex@example.org" },
];

let host: HTMLElement;
let unmount = () => {};
const value = ref("");
const people = ref(contacts);
let sent = 0;

beforeEach(async () => {
	host = document.createElement("div");
	document.body.appendChild(host);
	i18n.global.setLocaleMessage("en", englishWith() as never);
	i18n.global.locale.value = "en" as never;
	value.value = "";
	people.value = contacts;
	sent = 0;
	const app = createApp({
		render: () =>
			h("form", [
				h(RecipientField, {
					id: "to",
					required: true,
					contacts: people.value,
					modelValue: value.value,
					"onUpdate:modelValue": (now: string) => {
						value.value = now;
					},
				}),
			]),
	});
	app.use(i18n).mount(host);
	unmount = () => app.unmount();
	await nextTick();
});
afterEach(() => {
	unmount();
	host.remove();
});

const field = () => host.querySelector("input") as HTMLInputElement;
const options = () => [
	...host.querySelectorAll<HTMLElement>('[role="option"]'),
];
const names = () =>
	options().map((o) => o.querySelector("span span")?.textContent);
const marked = () =>
	options().findIndex((o) => o.getAttribute("aria-selected") === "true");
const settle = async () => {
	for (let i = 0; i < 4; i++) await nextTick();
};
async function type(text: string, caret = text.length) {
	field().focus();
	field().value = text;
	field().setSelectionRange(caret, caret);
	field().dispatchEvent(new Event("input"));
	await settle();
}
/** A key as a browser sends it; an Enter nobody took would send the form. */
async function press(key: string, init: KeyboardEventInit = {}) {
	const event = new KeyboardEvent("keydown", {
		key,
		cancelable: true,
		bubbles: true,
		...init,
	});
	field().dispatchEvent(event);
	if (key === "Enter" && !event.defaultPrevented) sent += 1;
	await settle();
	return event;
}

describe("the contacts an address field offers", () => {
	it("are all of them when it is tapped empty, and none is marked", async () => {
		field().focus();
		await settle();
		expect(names()).toEqual(["Ann Reed", "Bob Sample", "annex@example.org"]);
		expect(marked()).toBe(-1);
		expect(field().getAttribute("aria-expanded")).toBe("true");
	});

	it("are those that match what is being typed", async () => {
		await type("bob@example.org, ann");
		expect(names()).toEqual(["Ann Reed", "annex@example.org"]);
		await type("nobody");
		expect(options()).toHaveLength(0);
		expect(field().getAttribute("aria-expanded")).toBe("false");
	});

	it("leave out whoever is in the field already", async () => {
		await type("Bob@Example.org, ");
		expect(names()).toEqual(["Ann Reed", "annex@example.org"]);
	});

	it("go when the field is left, and on Escape alone", async () => {
		await type("ann");
		const event = await press("Escape");
		expect(event.defaultPrevented).toBe(true);
		expect(options()).toHaveLength(0);
		expect(value.value).toBe("ann");
		await type("ann");
		field().blur();
		await settle();
		expect(options()).toHaveLength(0);
	});

	it("do not take the focus when pressed, or they would close first", async () => {
		await type("ann");
		const down = new MouseEvent("mousedown", {
			bubbles: true,
			cancelable: true,
		});
		options()[0].dispatchEvent(down);
		expect(down.defaultPrevented).toBe(true);
	});
});

describe("picking one", () => {
	it("replaces the entry being typed and leaves room for the next", async () => {
		await type("bob@example.org, an");
		options()[0].click();
		await settle();
		expect(value.value).toBe("bob@example.org, ann@example.com, ");
		expect(document.activeElement).toBe(field());
		expect(field().selectionStart).toBe(value.value.length);
		expect(options()).toHaveLength(0);
	});

	it("leaves the entries after it alone", async () => {
		await type("an, bob@example.org", 2);
		options()[0].click();
		await settle();
		expect(value.value).toBe("ann@example.com, bob@example.org");
		expect(field().selectionStart).toBe("ann@example.com".length);
	});

	it("adds to whom the list was made for when the caret has moved since", async () => {
		// A tap on Bob whose click went elsewhere: the list is the next one's.
		await type("bob@example.org, ");
		field().setSelectionRange(5, 5);
		options()[0].click();
		await settle();
		expect(value.value).toBe("bob@example.org, ann@example.com, ");
	});

	it("is done with the arrows and Enter", async () => {
		await type("ann");
		expect(marked()).toBe(0);
		await press("ArrowDown");
		expect(marked()).toBe(1);
		expect(field().getAttribute("aria-activedescendant")).toBe(options()[1].id);
		await press("ArrowDown");
		expect(marked()).toBe(0);
		await press("ArrowUp");
		await press("Enter");
		expect(value.value).toBe("annex@example.org, ");
		expect(sent).toBe(0);
	});
});

describe("Enter", () => {
	it("does not swap somebody in for a whole address", async () => {
		// "ann@example.co" is an address of its own, and begins a contact's.
		await type("ann@example.co");
		expect(names()).toEqual(["Ann Reed"]);
		expect(marked()).toBe(-1);
		await press("Enter");
		expect(value.value).toBe("ann@example.co");
		expect(sent).toBe(1);
	});

	it("does not send the mail when pressed again after a pick", async () => {
		await type("ann");
		await press("Enter");
		await press("Enter", { repeat: true });
		await press("Enter");
		expect(value.value).toBe("ann@example.com, ");
		expect(sent).toBe(0);
	});

	it("does not send the mail when held down on a pick mid-list", async () => {
		await type("ann, bob@example.org", 3);
		await press("Enter");
		expect(value.value).toBe("ann@example.com, bob@example.org");
		await press("Enter", { repeat: true });
		await press("Enter");
		expect(sent).toBe(0);
		// Asked for again after something else was done here.
		await type("ann@example.com, bob@example.org");
		await press("Escape");
		await press("Enter");
		expect(sent).toBe(1);
	});

	it("is the input method's while it is composing", async () => {
		await type("ann");
		await press("Enter", { isComposing: true });
		await press("ArrowDown", { isComposing: true });
		expect(value.value).toBe("ann");
		expect(marked()).toBe(0);
	});
});

describe("what the field takes", () => {
	// jsdom's own type=email takes a trailing comma, so that half of this holds
	// nothing here: Chromium's does not (measured), which is why empty entries
	// are left out before one is asked.
	it("is what a type=email field takes, and a comma left at the end", async () => {
		for (const good of ["a@example.org", "a@example.org, b@example.org, "]) {
			await type(good);
			expect(field().checkValidity(), good).toBe(true);
		}
		for (const bad of [
			"",
			", ",
			"ann",
			"a@example.org, ann",
			"Ann <a@example.org>",
			"a@example.org b@example.org",
		]) {
			await type(bad);
			expect(field().checkValidity(), JSON.stringify(bad)).toBe(false);
		}
	});

	it("is asked before anything has been typed", () => {
		expect(field().checkValidity()).toBe(false);
	});
});
