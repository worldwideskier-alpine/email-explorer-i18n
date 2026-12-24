import { AxiosError } from "axios";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, h, nextTick } from "vue";
import { createMemoryHistory, createRouter, RouterView } from "vue-router";
import { useToast } from "@/composables/useToast";
import { englishWith } from "@/testing/english";

/**
 * A send or a save that got no answer says that, and not "an unexpected
 * error".
 *
 * No answer is not a refusal: the mail may have gone and only the word of it
 * been lost. So the message does not say it was not sent -- pressed again it
 * would go twice -- and it names the way to find out that keeps what was
 * written: a draft first, since closing the dialog throws the text away.
 */

const sendEmail = vi.fn();
const saveDraft = vi.fn();

vi.mock("@/services/api", () => ({
	default: {
		sendEmail: (...a: unknown[]) => sendEmail(...a),
		saveDraft: (...a: unknown[]) => saveDraft(...a),
		updateDraft: vi.fn(async () => ({ data: { id: "d1" } })),
	},
}));

const offline = () => new AxiosError("Network Error", "ERR_NETWORK");
const refused = (error: string) =>
	Object.assign(new AxiosError("Refused"), {
		response: { status: 500, data: { error } },
	});

/** What was brought into view; jsdom scrolls nothing. */
const shown: Array<string | null> = [];
const had = Object.getOwnPropertyDescriptor(
	Element.prototype,
	"scrollIntoView",
);
let host: HTMLElement;
let unmount = () => {};
beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	sendEmail.mockReset();
	saveDraft.mockReset();
	shown.length = 0;
	useToast().toasts.value = [];
	Element.prototype.scrollIntoView = function (this: Element) {
		shown.push(this.textContent);
	};
});
afterEach(() => {
	if (had) Object.defineProperty(Element.prototype, "scrollIntoView", had);
	else delete (Element.prototype as Partial<Element>).scrollIntoView;
	unmount();
	host.remove();
});

const settle = async () => {
	for (let i = 0; i < 5; i++) {
		await new Promise((r) => setTimeout(r, 0));
		await nextTick();
	}
};

async function openComposer() {
	setActivePinia(createPinia());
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
	const { i18n } = await import("@/i18n");
	i18n.global.setLocaleMessage("en", englishWith({}) as never);
	i18n.global.locale.value = "en" as never;
	await router.push("/mailbox/m%40example.com/emails/inbox");
	await router.isReady();
	const app = createApp({ render: () => [h(RouterView), h(ComposeEmail)] });
	app.use(router).use(i18n);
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
	useUIStore().openComposeModal({ mode: "new" } as never);
	await settle();
	const subject = host.querySelector("#subject") as HTMLTextAreaElement;
	subject.value = "Kept";
	subject.dispatchEvent(new Event("input"));
	await settle();
}

const send = async () => {
	(host.querySelector("form") as HTMLFormElement).dispatchEvent(
		new Event("submit"),
	);
	await settle();
};
const save = async () => {
	labelled("Save Draft").click();
	await settle();
};
const banner = () => host.querySelector("form [role=alert]")?.textContent ?? "";
const labelled = (label: string) =>
	[...host.querySelectorAll("button")].find((b) =>
		b.textContent?.includes(label),
	) as HTMLButtonElement;
const NOT_KNOWN = "it is not known whether the email was sent";
const UNEXPECTED = "An unexpected error occurred.";

describe("a send with no answer", () => {
	it("says it may have gone, and how to find out", async () => {
		sendEmail.mockRejectedValue(offline());
		await openComposer();
		await send();
		expect(sendEmail).toHaveBeenCalledTimes(1);
		expect(host.textContent).toContain(
			"The server did not answer, so it is not known whether the email was sent.",
		);
		expect(host.textContent).toContain("press “Save Draft”");
		expect(host.textContent).toContain("look in “Sent”");
		expect(host.textContent).not.toContain(UNEXPECTED);
		expect((host.querySelector("#subject") as HTMLTextAreaElement).value).toBe(
			"Kept",
		);
		const submit = host.querySelector("form button[type=submit]");
		expect((submit as HTMLButtonElement).disabled).toBe(false);
		expect(labelled("Save Draft").disabled).toBe(false);
		// On a phone the banner is above what is being written.
		expect(shown.join()).toContain("The server did not answer");
	});

	/**
	 * The banner asks for a draft first; taken down by that very save, nothing
	 * was left to say that Send may send the mail twice.
	 */
	it("goes on saying so once the draft is saved, or is not", async () => {
		sendEmail.mockRejectedValue(offline());
		await openComposer();
		await send();
		for (const failure of [offline(), refused("No such thing")]) {
			saveDraft.mockRejectedValueOnce(failure);
			await save();
			expect(banner()).toContain(NOT_KNOWN);
		}
		saveDraft.mockResolvedValue({ data: { id: "d1" } });
		await save();
		expect(saveDraft).toHaveBeenCalledTimes(3);
		expect(banner()).toContain(NOT_KNOWN);
		// Sent again, it is the new answer that counts.
		sendEmail.mockRejectedValue(refused("No such thing"));
		await send();
		expect(banner()).toContain(UNEXPECTED);
		expect(banner()).not.toContain(NOT_KNOWN);
		// And that one goes with the next save, as any other does.
		await save();
		expect(banner()).toBe("");
	});

	it("is not said of the next message", async () => {
		let fail = (_: unknown) => {};
		sendEmail.mockReturnValue(
			new Promise((_resolve, reject) => {
				fail = reject;
			}),
		);
		await openComposer();
		await send();
		labelled("Cancel").click();
		await settle();
		const { useUIStore } = await import("@/stores/ui");
		useUIStore().openComposeModal({ mode: "new" } as never);
		await settle();
		fail(offline());
		await settle();
		expect(banner()).toBe("");
		expect(
			useToast().toasts.value.map(({ message }) =>
				typeof message === "string" ? message : message(),
			),
		).toEqual([expect.stringContaining(NOT_KNOWN)]);
		// Nor does it hold a banner of that message's own.
		saveDraft.mockRejectedValue(refused("No such thing"));
		await save();
		expect(banner()).toContain(UNEXPECTED);
	});

	it("says a draft leaves the attachments behind, when there are any", async () => {
		sendEmail.mockRejectedValue(offline());
		await openComposer();
		await send();
		expect(banner()).not.toContain("attachments");
		const picker = host.querySelector("input[type=file]") as HTMLInputElement;
		Object.defineProperty(picker, "files", {
			value: [new File(["x"], "a.txt", { type: "text/plain" })],
		});
		picker.dispatchEvent(new Event("change"));
		await settle();
		await settle();
		await send();
		expect(banner()).toContain(NOT_KNOWN);
		expect(banner()).toContain("A saved draft does not keep attachments.");
	});

	it("is told from a refusal and from a fault of our own", async () => {
		await openComposer();
		for (const failure of [refused("No such thing"), new TypeError("oops")]) {
			sendEmail.mockRejectedValue(failure);
			await send();
			expect(host.textContent).toContain(UNEXPECTED);
			expect(host.textContent).not.toContain("did not answer");
		}
	});
});

describe("a draft saved with no answer", () => {
	it("says it may not have been saved", async () => {
		saveDraft.mockRejectedValue(offline());
		await openComposer();
		await save();
		expect(host.textContent).toContain(
			"The server did not answer, so the draft may not have been saved.",
		);
		expect(host.textContent).not.toContain(UNEXPECTED);
		expect(shown.join()).toContain("The server did not answer");
	});

	it("is told from a refusal", async () => {
		saveDraft.mockRejectedValue(refused("No such thing"));
		await openComposer();
		await save();
		expect(host.textContent).toContain(UNEXPECTED);
		expect(host.textContent).not.toContain("did not answer");
	});
});
