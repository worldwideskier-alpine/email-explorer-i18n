import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, h, nextTick, reactive, ref } from "vue";
import EmailIframe from "@/components/EmailIframe.vue";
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

	it("ends the transitions its own resizing starts, before it reads", () => {
		let laidOut = false;
		const running = ["transition", "animation"].map((kind) => {
			const each = {
				finished: false,
				finish: () => {
					each.finished = laidOut;
				},
			};
			return kind === "transition"
				? Object.assign(each, { transitionProperty: "min-height" })
				: each;
		});
		const doc = messageOf({
			// The old height, until the transition is over.
			scrollHeight: () => (running[0].finished ? 198 : 3000),
			clientHeight: () => {
				laidOut = true;
				return 150;
			},
		});
		doc.getAnimations = () => running as never;
		expect(messageHeight(frameHolding(doc).frame)).toBe(198);
		// The sender's own animations are none of ours.
		expect(running[1].finished).toBe(false);
	});

	it("leaves out the lines a scrollbar beside it wrapped", () => {
		let frame: HTMLIFrameElement;
		const small = () => frame.style.height === "150px";
		const doc = messageOf({ scrollHeight: () => 1100 });
		give(doc.documentElement, "clientWidth", () => (small() ? 585 : 600));
		give(doc.documentElement, "offsetHeight", () => (small() ? 1100 : 1000));
		frame = frameHolding(doc).frame;
		give(frame, "offsetWidth", () => 600);
		expect(messageHeight(frame)).toBe(1000);
	});

	it("puts the frame back when a message cannot be measured", () => {
		const { holder, frame } = frameHolding(
			messageOf({
				scrollHeight: () => {
					throw new Error("a message in the way");
				},
			}),
		);
		frame.style.height = "700px";
		expect(() => messageHeight(frame)).toThrow("in the way");
		expect(frame.style.height).toBe("700px");
		expect(frame.style.minHeight).toBe("");
		expect(holder.style.minHeight).toBe("");
	});
});

describe("the frame of a message", () => {
	async function show(first: Document, grows = true) {
		const state = reactive({ grows, message: "one" });
		let doc = first;
		const app = createApp({
			setup() {
				const frame = ref<HTMLIFrameElement | null>(null);
				useMessageHeight(
					frame,
					() => state.grows,
					() => state.message,
				);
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
			becomes: (next: Document) => {
				doc = next;
			},
		};
	}

	it("is as tall as its message before the pictures are in", async () => {
		const blank = document.implementation.createHTMLDocument("");
		const { frame, becomes } = await show(blank);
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
		// Past what a browser lays out, nothing after it could be reached.
		height = 40_000_000;
		for (const told of resized) told();
		expect(frame.style.height).toBe("1000000px");
	});

	it("fills the room it has where the message does not scroll whole", async () => {
		const { frame, state } = await show(
			messageOf({ scrollHeight: () => 900 }),
			false,
		);
		paint();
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

		// Turned to a size that scrolls whole, the message is written again: the
		// one still in the frame is not the one to measure.
		state.grows = false;
		await nextTick();
		state.grows = true;
		state.message = "three";
		await nextTick();
		paint();
		expect(frame.style.height).toBe("");
		becomes(messageOf({ scrollHeight: () => 400 }));
		paint();
		expect(frame.style.height).toBe("400px");
	});

	it("is let go of when the screen is left", async () => {
		const { card, state } = await show(messageOf({ scrollHeight: () => 900 }));
		const gone = vi.spyOn(card, "removeEventListener");
		state.message = "two";
		await nextTick();
		expect(resized).toHaveLength(1);
		const looking = frames.length;
		expect(looking).toBeGreaterThan(0);
		unmount();
		unmount = () => {};
		expect(resized).toEqual([]);
		expect(gone).toHaveBeenCalledWith("scroll", expect.any(Function));
		paint();
		expect(frames).toEqual([]);
	});

	it("keeps the line being read where it is when a picture arrives above", async () => {
		const doc = messageOf({ scrollHeight: () => 3000 });
		let within = 0;
		give(doc, "scrollingElement", () => ({ scrollTop: within }));
		const line = doc.querySelectorAll("p")[1] as HTMLElement;
		let down = 600;
		line.getBoundingClientRect = () => ({ top: down }) as DOMRect;
		doc.elementFromPoint = () => line;
		const { frame, card, becomes } = await show(doc);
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

		// What is left to scroll inside the frame moves the line, not its place.
		within = 40;
		down = 1160;
		for (const told of resized) told();
		expect(scrolled).toBe(1300);

		// With the next message in the frame, the last one's lines measure 0.
		becomes(messageOf({ scrollHeight: () => 3000 }));
		down = 0;
		card.dispatchEvent(new Event("scroll"));
		expect(scrolled).toBe(1300);
	});

	it("goes by the line at the top, not by the block it is in", async () => {
		const doc = messageOf({ scrollHeight: () => 3000 });
		const [block, text] = [doc.body, doc.querySelector("p")?.firstChild];
		let down = 600;
		const caret = {
			startContainer: text,
			getClientRects: () => [1],
			getBoundingClientRect: () => ({ top: down }),
		};
		Object.assign(doc, {
			caretRangeFromPoint: () => caret,
			elementFromPoint: () => block,
		});
		const { frame, card } = await show(doc);
		card.scrollTop = 800;
		card.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;
		frame.getBoundingClientRect = () => ({ top: -500, width: 400 }) as DOMRect;
		card.dispatchEvent(new Event("scroll"));
		down = 1086;
		for (const told of resized) told();
		expect(card.scrollTop).toBe(1286);
	});
});

describe("the frame on the screen", () => {
	it("takes its message's height when it is told to, and only then", async () => {
		const state = reactive({ grows: true });
		const app = createApp({
			render: () =>
				h(EmailIframe, { body: "<p>words</p>", grows: state.grows }),
		});
		app.mount(host);
		unmount = () => app.unmount();
		const frame = host.querySelector("iframe") as HTMLIFrameElement;
		let doc = messageOf({ scrollHeight: () => 900 });
		give(frame, "contentDocument", () => doc);
		paint();
		expect(frame.style.height).toBe("900px");
		// A short message still fills the card.
		expect([...frame.classList]).toContain("min-h-full");
		// Under a root with no height of its own, `height: 100%` fits.
		expect(frame.srcdoc).toContain("height: auto !important");

		state.grows = false;
		await nextTick();
		doc = messageOf({ scrollHeight: () => 900 });
		paint();
		expect(frame.style.height).toBe("");
		expect([...frame.classList]).not.toContain("min-h-full");
		expect(frame.srcdoc).not.toContain("height: auto");
	});
});
