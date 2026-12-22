import { onBeforeUnmount, onMounted, type Ref, watch } from "vue";

/**
 * Makes the message's frame as tall as its message, so that a finger on the
 * message moves the whole card -- subject, actions and all -- instead of
 * scrolling the frame under a header that never leaves. On a phone that
 * header took half the screen, and a long subject nearly all of it.
 *
 * Only sizes are read from the frame, and nothing in it is changed: what the
 * message may do was settled before it was parsed (utils/messageFrame.ts).
 */

/**
 * The height the message is measured at, always the same. A message can size
 * itself by its frame (`100vh`, `height: 100%`), and measured at the height it
 * was last given such a one came out taller each time, without end.
 */
const MEASURED_AT = 150;

/**
 * As tall as the frame is ever made. A browser stops laying a page out at
 * 33,554,428px, and a message that asked for more left nothing after it that
 * could be reached; past this the rest scrolls inside the frame.
 */
const TALLEST = 1_000_000;

/**
 * Ends the transitions that resizing the frame has just started. Under
 * `transition: all`, a box sized by `100vh` still had its old height when it
 * was measured, so that each measurement added to the last, without end.
 * They start only once the new size has been laid out, hence the read.
 */
function settle(doc: Document) {
	void doc.documentElement.clientHeight;
	for (const running of doc.getAnimations?.() ?? []) {
		if ("transitionProperty" in running) running.finish();
	}
}

/** What the frame needs to show all of its message, up to down. */
export function messageHeight(frame: HTMLIFrameElement): number {
	const doc = frame.contentDocument;
	const holder = frame.parentElement;
	if (!doc?.body || !holder) return 0;
	const root = doc.documentElement;
	// The card is as tall as what is in it: were it shorter for a moment, the
	// browser would pull its scroll position back with it.
	const { height, minHeight } = frame.style;
	holder.style.minHeight = `${holder.offsetHeight}px`;
	frame.style.minHeight = "0";
	try {
		frame.style.height = `${MEASURED_AT}px`;
		settle(doc);
		// A table wider than the screen brings a scrollbar, which takes room
		// where it is not drawn over the page.
		const under = Math.max(0, MEASURED_AT - root.clientHeight);
		// A body that hides what overflows it (`height: 100%; overflow: hidden`)
		// keeps the rest of the message out of the root's height.
		const { marginTop, marginBottom } = getComputedStyle(doc.body);
		const margins =
			(Number.parseFloat(marginTop) || 0) +
			(Number.parseFloat(marginBottom) || 0);
		const body = () => doc.body.scrollHeight + margins;
		const needed = Math.max(root.scrollHeight, body()) + under;
		// The scrollbar beside a message measured in a small frame takes width
		// from its lines, and will not be there once the frame has its height.
		if (root.clientWidth >= frame.offsetWidth) return needed;
		frame.style.height = `${needed}px`;
		settle(doc);
		return Math.min(needed, Math.max(root.offsetHeight, body()) + under);
	} finally {
		frame.style.height = height;
		frame.style.minHeight = minHeight;
		holder.style.minHeight = "";
	}
}

/** The line or picture at a point of the message, if there is one there. */
function whatIsAt(doc: Document, x: number, y: number): Range | Element | null {
	const caret = (
		doc as Document & {
			caretRangeFromPoint?: (x: number, y: number) => Range | null;
		}
	).caretRangeFromPoint?.(x, y);
	if (
		caret?.startContainer.nodeType === Node.TEXT_NODE &&
		caret.getClientRects().length > 0
	) {
		return caret;
	}
	const element = doc.elementFromPoint?.(x, y);
	return element && element !== doc.body && element !== doc.documentElement
		? element
		: null;
}

function scrollerOf(frame: HTMLElement): HTMLElement | null {
	for (let at = frame.parentElement; at; at = at.parentElement) {
		if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
	}
	return null;
}

export function useMessageHeight(
	frame: Ref<HTMLIFrameElement | null>,
	grows: () => boolean,
	message: () => string,
) {
	let shown: Document | null = null;
	let sizes: ResizeObserver | null = null;
	let scroller: HTMLElement | null = null;
	let waiting = 0;
	// What is being read, and how far down the message it was.
	let reading: { what: Range | Element; at: number } | null = null;

	/** False once another message is in the frame and not yet taken up. */
	const isShown = () => frame.value?.contentDocument === shown;

	/** How far down the message, whatever scrolled. */
	const depthOf = (what: Range | Element) =>
		what.getBoundingClientRect().top +
		(shown?.scrollingElement?.scrollTop ?? 0);

	/**
	 * A picture that arrives above what is being read pushes it down. The
	 * browser makes up for that inside one page, but not from a page to a frame
	 * in it.
	 */
	function keepPlace() {
		if (!reading || !scroller || !isShown()) return;
		const now = depthOf(reading.what);
		const moved = now - reading.at;
		if (Math.abs(moved) < 1) return;
		reading.at = now;
		scroller.scrollTop += moved;
	}

	function notePlace() {
		keepPlace();
		reading = null;
		const el = frame.value;
		if (!el || !scroller || !shown || !isShown()) return;
		const box = el.getBoundingClientRect();
		const top = scroller.getBoundingClientRect().top - box.top;
		// The header is still in sight: nothing has to be held in place.
		if (top <= 0) return;
		for (const below of [8, 40, 80, 160]) {
			const what = whatIsAt(shown, box.width / 2, top + below);
			if (what) {
				reading = { what, at: depthOf(what) };
				return;
			}
		}
	}

	function resize() {
		const el = frame.value;
		if (!el || !shown || !isShown()) return;
		const height = `${Math.min(TALLEST, Math.ceil(messageHeight(el)))}px`;
		if (el.style.height !== height) el.style.height = height;
		settle(shown);
		keepPlace();
	}

	function letGo() {
		cancelAnimationFrame(waiting);
		sizes?.disconnect();
		sizes = null;
		shown?.removeEventListener("load", resize, true);
		shown = null;
		scroller?.removeEventListener("scroll", notePlace);
		scroller = null;
		reading = null;
	}

	function take(doc: Document) {
		letGo();
		const el = frame.value;
		if (!el) return;
		shown = doc;
		scroller = scrollerOf(el);
		scroller?.addEventListener("scroll", notePlace, { passive: true });
		// `load` does not bubble, and is caught on its way down: a picture may
		// arrive in a box whose own size does not change.
		doc.addEventListener("load", resize, true);
		sizes = new ResizeObserver(resize);
		sizes.observe(doc.documentElement);
		sizes.observe(doc.body);
		resize();
	}

	/**
	 * The iframe's own `load` waits for every picture in the message, seconds
	 * after its words can be read, so the message is looked for at each repaint
	 * until it is there.
	 */
	function lookFor(previous: Document | null) {
		cancelAnimationFrame(waiting);
		const look = () => {
			const doc = frame.value?.contentDocument;
			if (doc && doc !== previous && doc.URL === "about:srcdoc" && doc.body) {
				take(doc);
			} else {
				waiting = requestAnimationFrame(look);
			}
		};
		look();
	}

	onMounted(() => {
		if (grows()) lookFor(null);
	});
	// Before the page is drawn again: the last message is in the frame until the
	// next one has been parsed, and is not to be taken for it.
	watch([grows, message], ([now, text], [, before]) => {
		if (now) {
			lookFor(text === before ? null : (frame.value?.contentDocument ?? null));
			return;
		}
		letGo();
		if (frame.value) frame.value.style.height = "";
	});
	onBeforeUnmount(letGo);
}
