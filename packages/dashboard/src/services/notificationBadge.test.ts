import { describe, expect, it } from "vitest";

/**
 * Android's status bar takes only a badge's opacity and paints it in one
 * colour. The badge was the app's icon, opaque from edge to edge, so new
 * mail showed as a blank white square. What the service worker names has to
 * be a shape on nothing: that is read here from the picture's own pixels.
 */
const swSource = Object.values(
	import.meta.glob<string>("../../public/sw.js", {
		query: "?raw",
		import: "default",
		eager: true,
	}),
)[0];

const pictures = import.meta.glob<string>("../../public/*.png", {
	query: "?inline",
	import: "default",
	eager: true,
});

/** The options the service worker shows a push with. */
async function shownWith(): Promise<{ icon: string; badge: string }> {
	const listeners: Record<string, (event: unknown) => void> = {};
	let options: unknown;
	const self = {
		location: { origin: "https://mail.example.test" },
		addEventListener: (name: string, fn: (event: unknown) => void) => {
			listeners[name] = fn;
		},
		registration: {
			showNotification: async (_title: string, given: unknown) => {
				options = given;
			},
		},
	};
	new Function("self", swSource)(self);
	let done: Promise<unknown> = Promise.resolve();
	listeners.push({
		data: { json: () => ({ title: "Someone", body: "Hello", tag: "e1" }) },
		waitUntil: (p: Promise<unknown>) => {
			done = p;
		},
	});
	await done;
	return options as { icon: string; badge: string };
}

/** The opacity of each pixel of an 8-bit RGBA PNG, row by row. */
async function opacityOf(path: string): Promise<number[][]> {
	const inlined = pictures[`../../public${path}`];
	expect(inlined, `${path} is in public/`).toMatch(/^data:image\/png;base64,/);
	const png = Uint8Array.from(atob(inlined.split(",")[1]), (c) =>
		c.charCodeAt(0),
	);
	const view = new DataView(png.buffer);
	const [width, height] = [view.getUint32(16), view.getUint32(20)];
	// Bit depth 8, colour type 6 (RGBA), not interlaced.
	expect([png[24], png[25], png[28]]).toEqual([8, 6, 0]);

	const packed: number[] = [];
	for (let at = 8; at < png.length; ) {
		const length = view.getUint32(at);
		const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
		if (type === "IDAT") packed.push(...png.subarray(at + 8, at + 8 + length));
		at += length + 12;
	}
	const inflate = new DecompressionStream("deflate");
	const writer = inflate.writable.getWriter();
	void writer.write(new Uint8Array(packed));
	void writer.close();
	const raw = new Uint8Array(
		await new Response(inflate.readable).arrayBuffer(),
	);

	const stride = width * 4;
	const before = new Uint8Array(stride);
	const rows: number[][] = [];
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)];
		const line = raw.slice(y * (stride + 1) + 1, (y + 1) * (stride + 1));
		for (let x = 0; x < stride; x++) {
			const left = x < 4 ? 0 : line[x - 4];
			const up = before[x];
			const corner = x < 4 ? 0 : before[x - 4];
			const guess = left + up - corner;
			const [a, b, c] = [left, up, corner].map((v) => Math.abs(guess - v));
			const paeth = a <= b && a <= c ? left : b <= c ? up : corner;
			line[x] += [0, left, up, (left + up) >> 1, paeth][filter];
		}
		before.set(line);
		rows.push(Array.from({ length: width }, (_, x) => line[x * 4 + 3]));
	}
	return rows;
}

describe("the badge a notification has in Android's status bar", () => {
	it("is an envelope on nothing, so its opacity alone says mail", async () => {
		const rows = await opacityOf((await shownWith()).badge);
		const size = rows.length;
		const at = (x: number, y: number) =>
			rows[Math.round(y * (size - 1))][Math.round(x * (size - 1))];

		// Nothing above and below it...
		expect(Math.max(...rows[0], ...rows[size - 1])).toBe(0);
		// ...its paper, on both sides of the flap...
		expect(at(0.5, 0.3)).toBe(255);
		expect(at(0.5, 0.75)).toBe(255);
		// ...and the flap's fold, cut out of it.
		expect(at(0.5, 0.56)).toBe(0);
	});

	it("is not the picture shown beside the message, which is in colour", async () => {
		const { icon, badge } = await shownWith();
		expect(badge).not.toBe(icon);
		// What a blank square looks like to the test above.
		const rows = await opacityOf(icon);
		expect(rows[96][96]).toBe(255);
		expect(rows[2][96]).toBe(255);
	});
});
