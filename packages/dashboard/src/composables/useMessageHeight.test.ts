import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, h, nextTick, reactive, ref } from "vue";
import { messageHeight, useMessageHeight } from "./useMessageHeight";

/**
 * The message's frame as tall as its message, on a phone.
 *
 * Measured in Chromium with real touches, in Japanese, a message of sixty
 * lines, how much of the message was in sight after one swipe, before ->
 * after: 411x810 with a subject of 28 characters 418 -> 647px, 100 characters
 * 250 -> 601, 200 characters 55 -> 405; 360x640 with 100 characters
 * 53 -> 326. A picture that arrived 486px tall above the line being read left
 * that line where it was, and turning the phone kept it too.
 *
 * jsdom lays nothing out, so sizes are given here and what is held is what is
 * done with them.
 */

type Sized = { scrollHeight: () => number; clientHeight?: () => number };

const give = (on: object, name: string, get: () => unknown) =>
	Object.defineProperty(on, name, { configurable: true, get });

function messageOf(root: Sized, body = 0): Document {
	const doc = document.implementation.createHTMLDocument("");
	doc.body.innerHTML = "<p>first</p><p>second</p>";
	give(doc, "URL", () => "about:srcdoc");
	give(doc.documentElement, "scrollHeight", root.scrollHeight);
	give(doc.documentElement, "clientHeight", root.clientHeight ?? (() => 150));
	give(doc.body, "scrollHeight", () => body);
	return doc;
}

let host: HTMLElement;
let unmount = () => {};
let resized: (() => void)[] = [];
let frames: (() => void)[] = [];

beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	resized = [];
	frames = [];
	vi.stubGlobal(
		"ResizeObserver",
		class {
			constructor(private readonly told: () => void) {}
			observe() {
				if (!resized.includes(this.told)) resized.push(this.told);
			}
			disconnect() {
				resized = resized.filter((each) => each !== this.told);
			}
		},
	);
	vi.stubGlobal("requestAnimationFrame", (next: () => void) =>
		frames.push(next),
	);
	vi.stubGlobal("cancelAnimationFrame", (id: number) => {
		if (id) frames[id - 1] = () => {};
	});
});
afterEach(() => {
	unmount();
	host.remove();
	vi.unstubAllGlobals();
});

const paint = () => {
	const due = frames;
	frames = [];
	for (const next of due) next();
};

function frameHolding(doc: Document) {
	const holder = document.createElement("div");
	const frame = document.createElement("iframe");
	holder.appendChild(frame);
	host.appendChild(holder);
	give(frame, "contentDocument", () => doc);
	return { holder, frame };
}

describe("the height a message needs", () => {
	it("does not grow with the frame it is measured in", () => {
		let frame: HTMLIFrameElement;
		// `min-height: 100vh` and 48px around it.
		const doc = messageOf({
			scrollHeight: () => Number.parseFloat(frame.style.height) + 48,
		});
		frame = frameHolding(doc).frame;
		for (let i = 0; i < 3; i++) {
			frame.style.height = `${messageHeight(frame)}px`;
			expect(frame.style.height).toBe("198px");
		}
	});

	it("keeps the card as tall as it was while it is measured", () => {
		let held = "";
		let least = "";
		const { holder, frame } = frameHolding(
			messageOf({
				scrollHeight: () => {
					held = holder.style.minHeight;
					least = frame.style.minHeight;
					return 900;
				},
			}),
		);
		give(holder, "offsetHeight", () => 3544);
		frame.style.height = "3544px";
		expect(messageHeight(frame)).toBe(900);
		expect(held).toBe("3544px");
		// The frame is told to fill its room; not while it is measured.
		expect(least).toBe("0px");
		expect(holder.style.minHeight).toBe("");
		expect(frame.style.minHeight).toBe("");
		expect(frame.style.height).toBe("3544px");
	});

	it("counts what a clipped body hides, and a scrollbar under it", () => {
		const clipped = messageOf({ scrollHeight: () => 200 }, 3000);
		vi.stubGlobal("getComputedStyle", () => ({
			marginTop: "8px",
			marginBottom: "8px",
		}));
		expect(messageHeight(frameHolding(clipped).frame)).toBe(3016);
		const wide = messageOf({
			scrollHeight: () => 900,
			clientHeight: () => 135,
		});
		expect(messageHeight(frameHolding(wide).frame)).toBe(915);
	});
});

describe("the frame of a message", () => {
	async function show(first: Document, grows = true) {
		const state = reactive({ grows, message: "one" });
		let doc = first;
		let loaded = () => {};
		const app = createApp({
			setup() {
				const frame = ref<HTMLIFrameElement | null>(null);
				loaded = useMessageHeight(
					frame,
					() => state.grows,
					() => state.message,
				).loaded;
				return () =>
					h("section", { style: "overflow-y: auto" }, [
						h("div", [
							h("iframe", {
								ref: frame,
								onVnodeBeforeMount: (node: { el: unknown }) =>
									give(node.el as object, "contentDocument", () => doc),
							}),
						]),
					]);
			},
		});
		app.mount(host);
		unmount = () => app.unmount();
		await nextTick();
		const frame = host.querySelector("iframe") as HTMLIFrameElement;
		const card = host.querySelector("section") as HTMLElement;
		return {
			state,
			frame,
			card,
			loaded: () => loaded(),
			becomes: (next: Document) => {
				doc = next;
			},
		};
	}

	it("is as tall as its message before the pictures are in", async () => {
		const blank = document.implementation.createHTMLDocument("");
		const { frame, becomes, loaded } = await show(blank);
		paint();
		expect(frame.style.height).toBe("");
		let height = 900;
		becomes(messageOf({ scrollHeight: () => height }));
		paint();
		expect(frame.style.height).toBe("900px");
		height = 1400;
		for (const told of resized) told();
		expect(frame.style.height).toBe("1400px");
		// A picture in a box whose size does not change.
		height = 1500;
		frame.contentDocument?.querySelector("p")?.dispatchEvent(new Event("load"));
		expect(frame.style.height).toBe("1500px");
		height = 1600;
		loaded();
		expect(frame.style.height).toBe("1600px");
	});

	it("fills the room it has where the message does not scroll whole", async () => {
		const { frame, state, loaded } = await show(
			messageOf({ scrollHeight: () => 900 }),
			false,
		);
		paint();
		loaded();
		expect(frame.style.height).toBe("");
		state.grows = true;
		await nextTick();
		expect(frame.style.height).toBe("900px");
		state.grows = false;
		await nextTick();
		expect(frame.style.height).toBe("");
		expect(resized).toEqual([]);
	});

	it("waits for the next message rather than measuring the last", async () => {
		const { frame, state, becomes } = await show(
			messageOf({ scrollHeight: () => 900 }),
		);
		expect(frame.style.height).toBe("900px");
		state.message = "two";
		await nextTick();
		paint();
		becomes(messageOf({ scrollHeight: () => 300 }));
		paint();
		expect(frame.style.height).toBe("300px");
		expect(resized).toHaveLength(1);
	});

	it("keeps the line being read where it is when a picture arrives above", async () => {
		const doc = messageOf({ scrollHeight: () => 3000 });
		const line = doc.querySelectorAll("p")[1] as HTMLElement;
		let down = 600;
		line.getBoundingClientRect = () => ({ top: down }) as DOMRect;
		doc.elementFromPoint = () => line;
		const { frame, card } = await show(doc);
		let scrolled = 0;
		Object.defineProperty(card, "scrollTop", {
			configurable: true,
			get: () => scrolled,
			set: (to: number) => {
				scrolled = to;
			},
		});
		card.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;
		frame.getBoundingClientRect = () =>
			({ top: 300 - scrolled, width: 400 }) as DOMRect;

		// With the header in sight nothing is held.
		card.dispatchEvent(new Event("scroll"));
		down = 700;
		for (const told of resized) told();
		expect(scrolled).toBe(0);

		scrolled = 800;
		card.dispatchEvent(new Event("scroll"));
		down = 1186;
		for (const told of resized) told();
		expect(scrolled).toBe(1286);

		// A finger still moving asks first, before the sizes are told.
		down = 1200;
		card.dispatchEvent(new Event("scroll"));
		expect(scrolled).toBe(1300);
	});
});
