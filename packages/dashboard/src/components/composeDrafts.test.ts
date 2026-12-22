import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, h, nextTick } from "vue";
import { createI18n } from "vue-i18n";
import { createMemoryHistory, createRouter, RouterView } from "vue-router";

/**
 * What a draft keeps: its line breaks when written as plain text, and which
 * message it answers when it is a reply.
 */

const saveDraft = vi.fn(async () => ({ data: { id: "d1" } }));
const updateDraft = vi.fn(async () => ({ data: { id: "d1" } }));
const replyToEmail = vi.fn(async () => ({ data: {} }));
const sendEmail = vi.fn(async () => ({ data: {} }));

vi.mock("@/services/api", () => ({
	default: {
		saveDraft: (...a: unknown[]) => saveDraft(...(a as [])),
		updateDraft: (...a: unknown[]) => updateDraft(...(a as [])),
		replyToEmail: (...a: unknown[]) => replyToEmail(...(a as [])),
		sendEmail: (...a: unknown[]) => sendEmail(...(a as [])),
		forwardEmail: vi.fn(async () => ({ data: {} })),
		deleteEmail: vi.fn(async () => ({})),
	},
}));

let host: HTMLElement;
let unmount = () => {};

beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	for (const fn of [saveDraft, updateDraft, replyToEmail, sendEmail]) {
		fn.mockClear();
	}
});
afterEach(() => {
	unmount();
	host.remove();
});

const settle = async () => {
	for (let i = 0; i < 5; i++) {
		await new Promise((r) => setTimeout(r, 0));
		await nextTick();
	}
};

const PARENT = {
	id: "parent-1",
	subject: "Question",
	sender: "them@example.org",
	recipient: "m@example.com",
	date: "2026-09-01T00:00:00.000Z",
	read: true,
	starred: false,
	folder_id: "inbox",
	body: "<p>Can you?</p>",
};

async function openComposer(options: object) {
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
	// Navigate before the router is installed; installed first, it resolved
	// the memory history's empty start, matched nothing and warned.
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
		settings: {},
	} as never;
	const { useUIStore } = await import("@/stores/ui");
	useUIStore().openComposeModal(options as never);
	await settle();
}

const press = async (label: string) => {
	const button = [...host.querySelectorAll("button")].find((b) =>
		b.textContent?.includes(label),
	) as HTMLButtonElement;
	expect(button, label).toBeTruthy();
	button.click();
	await settle();
};

describe("a draft written as plain text", () => {
	/**
	 * Saved as it was, it came back through the rich editor as one paragraph:
	 * every line break gone.
	 */
	it("is saved as HTML that keeps its lines", async () => {
		await openComposer({ mode: "new", originalEmail: null });
		const plain = host.querySelector(
			'input[type="checkbox"]',
		) as HTMLInputElement;
		plain.click();
		await settle();
		const box = host.querySelector(
			"textarea:not(#subject)",
		) as HTMLTextAreaElement;
		box.value = "line one\nline two";
		box.dispatchEvent(new Event("input"));
		await nextTick();

		await press("compose.saveDraft");

		const sent = (saveDraft.mock.calls[0] as unknown[])[1] as { html: string };
		expect(sent.html).not.toBe("line one\nline two");
		const doc = new DOMParser().parseFromString(sent.html, "text/html");
		expect(doc.body.innerText ?? doc.body.textContent).toMatch(
			/line one[\s\S]*line two/,
		);
		expect(sent.html).toMatch(/line one(<br>|<\/p>)/);
	});
});

/**
 * The subject is a box that grows, so a long one is read whole; what is typed
 * into it is still one line, as in the field it was.
 */
describe("the subject", () => {
	const box = () => host.querySelector("#subject") as HTMLTextAreaElement;

	it("keeps no line break pasted into it", async () => {
		await openComposer({ mode: "new", originalEmail: null });
		box().value = "one\r\n  two\nthree";
		box().dispatchEvent(new Event("input"));
		await nextTick();
		expect(box().value).toBe("one two three");
		await press("compose.saveDraft");
		expect((saveDraft.mock.calls[0] as unknown[])[1]).toMatchObject({
			subject: "one two three",
		});
	});

	it.each([
		["one\r\n  two\nthree", "one two three"],
		["Title\r\n", "Title"],
		["\n", ""],
	])("takes no line break from what is pasted: %j", async (text, line) => {
		await openComposer({ mode: "new", originalEmail: null });
		const typed = vi.fn(() => true);
		document.execCommand = typed as never;
		const event = Object.assign(new Event("paste", { cancelable: true }), {
			clipboardData: { getData: () => text },
		});
		box().dispatchEvent(event);
		expect(event.defaultPrevented).toBe(true);
		expect(typed.mock.calls).toEqual(line ? [["insertText", false, line]] : []);
	});

	const enter = (init: KeyboardEventInit = {}) => {
		const event = new KeyboardEvent("keydown", {
			key: "Enter",
			keyCode: 13,
			cancelable: true,
			...init,
		});
		box().dispatchEvent(event);
		return event.defaultPrevented;
	};

	it.each([
		["one still composing", { isComposing: true }],
		["Safari's, which ends the composition first", { keyCode: 229 }],
	])("leaves an input method its Enter: %s", async (_name, init) => {
		await openComposer({ mode: "reply", originalEmail: PARENT });
		expect(enter(init)).toBe(false);
		await settle();
		expect(replyToEmail).not.toHaveBeenCalled();
	});

	/**
	 * Enter used to do nothing while the button was disabled. Asked for by
	 * requestSubmit(), each press sent the mail again.
	 */
	it("sends once on Enter, however often it is pressed", async () => {
		await openComposer({ mode: "reply", originalEmail: PARENT });
		let sent = () => {};
		replyToEmail.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					sent = () => resolve({ data: {} });
				}),
		);
		expect(enter({ repeat: true })).toBe(true);
		await settle();
		expect(replyToEmail).not.toHaveBeenCalled();
		expect(enter()).toBe(true);
		await settle();
		enter();
		await settle();
		expect(replyToEmail).toHaveBeenCalledTimes(1);
		sent();
		await settle();
	});

	it("goes on to the message on a phone, and sends nothing", async () => {
		vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
			"Mozilla/5.0 (Linux; Android 10; K) Chrome/140.0.0.0 Mobile",
		);
		try {
			await openComposer({ mode: "reply", originalEmail: PARENT });
			(
				host.querySelector('input[type="checkbox"]') as HTMLInputElement
			).click();
			await settle();
			expect(box().getAttribute("enterkeyhint")).toBe("next");
			box().focus();
			expect(enter()).toBe(true);
			await settle();
			expect(document.activeElement).toBe(
				host.querySelector("textarea:not(#subject)"),
			);
			expect(replyToEmail).not.toHaveBeenCalled();
		} finally {
			vi.restoreAllMocks();
		}
	});
});

describe("a reply saved as a draft", () => {
	it("records the message it answers", async () => {
		await openComposer({ mode: "reply", originalEmail: PARENT });
		await press("compose.saveDraft");
		expect((saveDraft.mock.calls[0] as unknown[])[1]).toMatchObject({
			replyTo: "parent-1",
		});
	});

	/**
	 * Resumed, it used to go out as a new message -- no In-Reply-To, no
	 * References, a thread of its own on the other side.
	 */
	it("is sent as a reply when resumed", async () => {
		await openComposer({
			mode: "draft",
			originalEmail: {
				...PARENT,
				id: "d1",
				folder_id: "draft",
				recipient: "them@example.org",
				subject: "Re: Question",
				draft_reply_to: "parent-1",
			},
		});
		(host.querySelector("form") as HTMLFormElement).dispatchEvent(
			new Event("submit"),
		);
		await settle();

		expect(sendEmail).not.toHaveBeenCalled();
		expect(replyToEmail).toHaveBeenCalledOnce();
		expect((replyToEmail.mock.calls[0] as unknown[])[1]).toBe("parent-1");
	});
});

describe("a draft that is gone when it is saved", () => {
	/**
	 * Sent or deleted elsewhere, its save is answered 404 "Draft not found",
	 * and that sentence was shown as it came: English in every language.
	 */
	it("says so through the catalogue", async () => {
		const { i18n } = await import("@/i18n");
		const { englishWith } = await import("@/testing/english");
		i18n.global.setLocaleMessage("en", englishWith({}) as never);
		i18n.global.locale.value = "en" as never;
		updateDraft.mockRejectedValueOnce({
			response: { status: 404, data: { error: "Draft not found" } },
		});
		await openComposer({
			mode: "draft",
			originalEmail: {
				...PARENT,
				id: "d1",
				folder_id: "draft",
				subject: "Kept",
			},
		});
		await press("compose.saveDraft");
		expect(updateDraft).toHaveBeenCalledOnce();
		expect(document.body.textContent).toContain("This draft no longer exists.");
		expect(document.body.textContent).not.toContain("Draft not found");
	});
});

describe("reply-all", () => {
	/** A `Set` kept `A@x` and `a@x` both, and the same person twice. */
	it("names each person once, without regard to case", async () => {
		await openComposer({
			mode: "reply-all",
			originalEmail: {
				...PARENT,
				sender: "Them@Example.org",
				recipient: "m@example.com, them@example.org, Other@example.org",
				cc: "other@example.org, third@example.org, THIRD@example.org",
			},
		});
		// Split: an email field with `multiple` drops the spaces after commas.
		const list = (id: string) =>
			(host.querySelector(`#${id}`) as HTMLInputElement).value.split(/,\s*/);
		expect(list("to")).toEqual(["Them@Example.org", "Other@example.org"]);
		expect(list("cc")).toEqual(["third@example.org"]);
	});
});

describe("the subject of a reply", () => {
	/** `AW:` came back as `Re: AW: ...`; see subjectPrefix.ts. */
	it("does not stack Re: on a German AW:", async () => {
		await openComposer({
			mode: "reply",
			originalEmail: { ...PARENT, subject: "AW: Question" },
		});
		expect((host.querySelector("#subject") as HTMLInputElement).value).toBe(
			"AW: Question",
		);
	});
});

describe("a reply with nothing to reply to", () => {
	/**
	 * Its own reason was thrown translated and then dropped by a catch that
	 * read only the server's answer -- "an unexpected error".
	 */
	it("says why", async () => {
		await openComposer({ mode: "reply", originalEmail: null });
		(host.querySelector("form") as HTMLFormElement).dispatchEvent(
			new Event("submit"),
		);
		await settle();
		expect(replyToEmail).not.toHaveBeenCalled();
		expect(host.textContent).toContain("compose.originalEmailNotFound");
		expect(host.textContent).not.toContain("compose.unexpectedError");
	});
});
