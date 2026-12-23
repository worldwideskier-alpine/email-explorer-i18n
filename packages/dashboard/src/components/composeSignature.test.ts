import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, h, nextTick } from "vue";
import { createI18n } from "vue-i18n";
import { createMemoryHistory, createRouter, RouterView } from "vue-router";
import {
	signatureBlock,
	toPlainText,
	toPlainTextDraft,
} from "@/utils/signature";

/**
 * The line between what is written and the signature.
 *
 * It was the top border of a `<div>`, which the editor has no element for:
 * never drawn, and gone from the message at the first letter typed. A reply
 * sent with nothing typed did carry it, so these type before they send.
 */

const replyToEmail = vi.fn(async (..._a: unknown[]) => ({ data: {} }));
const forwardEmail = vi.fn(async (..._a: unknown[]) => ({ data: {} }));
const sendEmail = vi.fn(async (..._a: unknown[]) => ({ data: {} }));

vi.mock("@/services/api", () => ({
	default: {
		replyToEmail: (...a: unknown[]) => replyToEmail(...a),
		forwardEmail: (...a: unknown[]) => forwardEmail(...a),
		sendEmail: (...a: unknown[]) => sendEmail(...a),
		listContacts: vi.fn(async () => ({ data: [] })),
	},
}));

let host: HTMLElement;
let unmount = () => {};

beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	for (const fn of [replyToEmail, forwardEmail, sendEmail]) fn.mockClear();
});
afterEach(() => {
	unmount();
	host.remove();
});

const settle = async () => {
	for (let i = 0; i < 8; i++) {
		await new Promise((r) => setTimeout(r, 0));
		await nextTick();
	}
};

const PARENT = {
	id: "parent-1",
	subject: "Dates",
	sender: "them@example.org",
	recipient: "m@example.com",
	date: "2026-09-01T00:00:00.000Z",
	folder_id: "inbox",
	body: "<p>The original</p>",
	attachments: [],
};

async function openComposer(options: object, html = "<p>Sample Shop</p>") {
	const pinia = createPinia();
	setActivePinia(pinia);
	const { default: ComposeEmail } = await import("./ComposeEmail.vue");
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{
				path: "/mailbox/:mailboxId/emails/:folder",
				component: { render: () => h("div") },
			},
		],
	});
	const app = createApp({ render: () => [h(RouterView), h(ComposeEmail)] });
	await router.push("/mailbox/m%40example.com/emails/inbox");
	await router.isReady();
	app
		.use(pinia)
		.use(router)
		.use(
			createI18n({
				legacy: false,
				locale: "en",
				messages: { en: {} },
				missingWarn: false,
				fallbackWarn: false,
			}),
		);
	app.mount(host);
	unmount = () => app.unmount();

	const { useMailboxStore } = await import("@/stores/mailboxes");
	useMailboxStore().currentMailbox = {
		id: "m@example.com",
		email: "m@example.com",
		name: "Mine",
		settings: { signature: { enabled: true, text: "", html } },
	} as never;
	const { useUIStore } = await import("@/stores/ui");
	useUIStore().openComposeModal(options as never);
	await settle();
}

/** Types at the top of the message, through the editor itself. */
async function type(text: string) {
	const box = host.querySelector(".ProseMirror") as HTMLElement & {
		editor: { commands: { insertContentAt: (at: number, t: string) => void } };
	};
	box.editor.commands.insertContentAt(1, text);
	await settle();
}

async function send() {
	for (const [box, value] of [
		["#to", "friend@example.net"],
		["#subject", "Dates"],
	]) {
		const field = host.querySelector(box) as HTMLInputElement;
		field.value = value;
		field.dispatchEvent(new Event("input"));
	}
	await nextTick();
	const button = [...host.querySelectorAll("button")].find((b) =>
		b.textContent?.includes("compose.send"),
	);
	button?.click();
	await settle();
	const [call] = [replyToEmail, forwardEmail, sendEmail].flatMap(
		(fn) => fn.mock.calls,
	);
	return (call as unknown[]).at(-1) as { html: string; text: string };
}

describe("the line above the signature", () => {
	it.each([
		["a new message", { mode: "new" }],
		["a reply", { mode: "reply", originalEmail: PARENT }],
		["a reply to all", { mode: "reply-all", originalEmail: PARENT }],
		["a forward", { mode: "forward", originalEmail: PARENT }],
	])("is in the editor and in what is sent, in %s", async (name, options) => {
		await openComposer(options);
		expect(host.querySelectorAll(".ProseMirror > hr").length).toBe(1);
		await type("Hello");
		const { html, text } = await send();
		expect(html).toMatch(/^<p>Hello.*?<\/p><hr><p>Sample Shop<\/p>/);
		if (name === "a new message") {
			expect(text).toBe("Hello\n\n-- \nSample Shop");
		} else {
			expect(text).toMatch(/^Hello\n\n-{40}\n\nSample Shop\n\n/);
		}
	});

	it("opens the text sent with no blank lines", async () => {
		await openComposer({ mode: "new" });
		expect((await send()).text).toBe("-- \nSample Shop");
	});

	it("is not doubled for a signature that begins with one", async () => {
		await openComposer({ mode: "new" }, "<hr><p>Sample Shop</p>");
		await type("Hello");
		expect((await send()).html.match(/<hr>/g)).toHaveLength(1);
	});
});

describe("written as plain text", () => {
	const openPlain = async (options: object) => {
		await openComposer(options);
		(host.querySelector('input[type="checkbox"]') as HTMLInputElement).click();
		await settle();
		return host.querySelector("textarea:not(#subject)") as HTMLTextAreaElement;
	};

	it.each([
		["a new message", { mode: "new" }, "\n\n-- \nSample Shop"],
		[
			"a reply",
			{ mode: "reply", originalEmail: PARENT },
			`\n\n${"-".repeat(40)}\n\nSample Shop\n\n> `,
		],
		[
			"a forward",
			{ mode: "forward", originalEmail: PARENT },
			`\n\n${"-".repeat(40)}\n\nSample Shop\n\ncompose.forwarded`,
		],
	])("leaves room above the signature, in %s", async (_name, options, top) => {
		const box = await openPlain(options);
		expect(box.value.slice(0, top.length)).toBe(top);
	});

	it("sends the mark as it stands, its space included", async () => {
		const box = await openPlain({ mode: "new" });
		box.value = `Hello${box.value}`;
		box.dispatchEvent(new Event("input"));
		expect((await send()).text).toBe("Hello\n\n-- \nSample Shop");
	});
});

describe("the mark above a signature in the text", () => {
	const sign = (html: string) => ({ enabled: true, text: "", html });
	const shop = sign("<p>Ann</p><p>Sample Shop<br>1-2-3</p>");
	const written = `<p>Hello</p>${signatureBlock(shop)}`;

	it("is there for a signature of several lines", () => {
		expect(toPlainText(written, shop)).toBe(
			"Hello\n\n-- \nAnn\n\nSample Shop\n1-2-3",
		);
	});

	it("takes the place of a line the signature begins with", () => {
		const own = sign("<hr><p>Ann</p>");
		expect(toPlainText(`<p>Hello</p>${signatureBlock(own)}`, own)).toBe(
			"Hello\n\n-- \nAnn",
		);
	});

	it("gets its space back in a draft that lost it", () => {
		const resumed = "<p>Hello<br><br>--<br>Ann<br><br>Sample Shop<br>1-2-3</p>";
		expect(toPlainText(resumed, shop)).toBe(
			"Hello\n\n-- \nAnn\n\nSample Shop\n1-2-3",
		);
	});

	it("is not put where the signature is not what ends the message", () => {
		const line = "-".repeat(40);
		expect(toPlainText(`${written}<p>PS</p>`, shop)).toContain(
			`Hello\n\n${line}\n\nAnn`,
		);
		// A line somebody drew, in a message with no signature of theirs left.
		expect(toPlainText("<p>Hello</p><hr><p>More</p>", shop)).toBe(
			`Hello\n\n${line}\n\nMore`,
		);
		expect(toPlainText(written, { ...shop, enabled: false })).toContain(line);
	});

	it("is not made of words that merely end like the signature", () => {
		const ann = sign("<p>Ann</p>");
		expect(toPlainText("<p>-- To Ann</p>", ann)).toBe("-- To Ann");
		expect(toPlainText("<p>Regards,</p><p>Ann</p>", ann)).toBe(
			"Regards,\n\nAnn",
		);
	});

	it("loses and changes no words of the message", () => {
		const ann = sign("<p>Ann</p>");
		const line = "-".repeat(40);
		expect(toPlainText("<p>A</p><hr><p>B</p><hr><p>Ann</p>", ann)).toBe(
			`A\n\n${line}\n\nB\n\n-- \nAnn`,
		);
		expect(toPlainText("<p>Hi</p><hr><p>Bob</p>", ann)).toBe(
			`Hi\n\n${line}\n\nBob`,
		);
		expect(toPlainText("<p>Call me --</p><p>Ann</p>", ann)).toBe(
			"Call me --\n\nAnn",
		);
	});

	it("leaves room above what a message opens with, only to write in", () => {
		const blank = `<p></p>${signatureBlock(shop)}`;
		expect(toPlainTextDraft(blank, shop)).toMatch(/^\n\n-- \n/);
		expect(toPlainText(blank, shop)).toMatch(/^-- \n/);
		expect(toPlainTextDraft("<blockquote><p>Q</p></blockquote>")).toBe(
			"\n\n> Q",
		);
	});

	it("leaves no room where there is writing at the top, or nothing", () => {
		expect(toPlainTextDraft(written, shop)).toMatch(/^Hello/);
		expect(toPlainTextDraft("<p></p>")).toBe("");
	});
});

describe("signatureBlock", () => {
	const on = (html: string, text = "") =>
		signatureBlock({ enabled: true, html, text });

	it("is nothing when the signature is off, absent or empty", () => {
		expect(signatureBlock(undefined)).toBe("");
		expect(signatureBlock({ enabled: false, text: "a", html: "a" })).toBe("");
		for (const html of ["", "<p></p>", "<p><br></p><p> </p>"]) {
			expect(on(html), html).toBe("");
		}
	});

	it("adds no second line where blank lines come before its own", () => {
		const own = "<p></p><p><br></p><hr><p>Sample Shop</p>";
		expect(on(own)).toBe(own);
		// Words before the line are not blank: that line divides the signature.
		const divided = "<p>Ann</p><hr><p>Sample Shop</p>";
		expect(on(divided)).toBe(`<hr>${divided}`);
	});

	it("keeps a signature that is only a picture", () => {
		const picture = '<p><img src="https://example.com/logo.png"></p>';
		expect(on(picture)).toBe(`<hr>${picture}`);
	});

	it("shows a signature stored as text as words, not as markup", () => {
		expect(on("", "Ann <ann@example.com>")).toBe(
			"<hr>Ann &lt;ann@example.com&gt;",
		);
	});
});
