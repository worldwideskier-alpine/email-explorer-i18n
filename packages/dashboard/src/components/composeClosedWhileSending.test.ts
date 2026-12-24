import { AxiosError } from "axios";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, h, nextTick } from "vue";
import { createMemoryHistory, createRouter, RouterView } from "vue-router";
import { useToast } from "@/composables/useToast";
import { useUIStore } from "@/stores/ui";
import { englishWith } from "@/testing/english";

/**
 * The dialog closed while its message is still on its way, and opened on
 * another one.
 *
 * It is one component for every message, so whatever the first request wrote
 * when it came back, it wrote into the second message: a send that finished
 * emptied and closed the dialog somebody was writing in, and deleted the
 * draft they had open; a save that finished gave the second message the
 * first one's draft, for its own next save to write over.
 */

/** A request that answers when it is told to. */
const held = () => {
	let answer = (_: unknown) => {};
	let fail = (_: unknown) => {};
	const promise = new Promise((resolve, reject) => {
		answer = resolve;
		fail = reject;
	});
	return { promise, answer, fail };
};

const api = vi.hoisted(() => ({
	sendEmail: vi.fn(),
	replyToEmail: vi.fn(),
	forwardEmail: vi.fn(),
	saveDraft: vi.fn(),
	updateDraft: vi.fn(),
	deleteEmail: vi.fn(),
	getAttachment: vi.fn(),
	listContacts: vi.fn(),
}));
vi.mock("@/services/api", () => ({ default: api }));

let host: HTMLElement;
let unmount = () => {};
beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	for (const fn of Object.values(api)) {
		fn.mockReset();
		fn.mockResolvedValue({ data: { id: "d-new" } });
	}
	api.listContacts.mockResolvedValue({ data: [] });
	useToast().toasts.value = [];
});
afterEach(() => {
	unmount();
	host.remove();
});

const settle = async () => {
	for (let i = 0; i < 6; i++) {
		await new Promise((r) => setTimeout(r, 0));
		await nextTick();
	}
};

async function mountComposer() {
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
}

const open = async (options: object = { mode: "new" }) => {
	useUIStore().openComposeModal(options as never);
	await settle();
};
const field = (id: string) =>
	host.querySelector(`#${id}`) as HTMLTextAreaElement;
const write = async (id: string, value: string) => {
	field(id).value = value;
	field(id).dispatchEvent(new Event("input"));
	await nextTick();
};
const button = (label: string) =>
	[...host.querySelectorAll("button")].find((b) =>
		b.textContent?.includes(label),
	) as HTMLButtonElement;
const press = async (label: string) => {
	button(label).click();
	await settle();
};
const sendButton = () =>
	host.querySelector("form button[type=submit]") as HTMLButtonElement;
const send = async () => {
	(host.querySelector("form") as HTMLFormElement).dispatchEvent(
		new Event("submit"),
	);
	await settle();
};
const attach = async (name: string, size = 1) => {
	const picker = host.querySelector("input[type=file]") as HTMLInputElement;
	const file = new File(["x"], name, { type: "text/plain" });
	Object.defineProperty(file, "size", { value: size });
	Object.defineProperty(picker, "files", {
		configurable: true,
		value: [file],
	});
	picker.dispatchEvent(new Event("change"));
	await settle();
	await settle();
};
const toasts = () =>
	useToast().toasts.value.map(({ message }) =>
		typeof message === "string" ? message : message(),
	);
const banner = () => host.querySelector("form [role=alert]")?.textContent ?? "";
const offline = () => new AxiosError("Network Error", "ERR_NETWORK");
const refused = () =>
	Object.assign(new AxiosError("Refused"), {
		response: { status: 404, data: { error: "Draft not found" } },
	});

const DRAFT = (id: string) => ({
	id,
	subject: `Subject of ${id}`,
	recipient: "them@example.org",
	body: `<p>Body of ${id}</p>`,
	folder_id: "draft",
	date: "2026-09-01T00:00:00.000Z",
});

const PARENT = {
	id: "parent-1",
	subject: "Question",
	sender: "them@example.org",
	recipient: "m@example.com",
	date: "2026-09-01T00:00:00.000Z",
	folder_id: "inbox",
	body: '<p>Look</p><img src="/api/v1/mailboxes/m%40example.com/emails/parent-1/attachments/a-1">',
};

describe("a send that finishes after its dialog was closed", () => {
	it("leaves the next message as it is being written", async () => {
		const first = held();
		api.sendEmail.mockReturnValueOnce(first.promise);
		await mountComposer();
		await open();
		await write("subject", "First");
		await send();
		await press("Cancel");
		await open();
		await write("subject", "Second");
		await attach("second.txt");
		first.answer({ data: {} });
		await settle();
		expect(useUIStore().isComposeModalOpen).toBe(true);
		expect(field("subject").value).toBe("Second");
		expect(host.textContent).toContain("second.txt");
		expect(toasts()).toEqual(["Email sent successfully!"]);
	});

	it("does not close, or hold, the next one's own send", async () => {
		const first = held();
		const second = held();
		api.sendEmail
			.mockReturnValueOnce(first.promise)
			.mockReturnValueOnce(second.promise);
		await mountComposer();
		await open();
		await write("subject", "First");
		await send();
		await press("Cancel");
		await open();
		await write("subject", "Second");
		expect(sendButton().disabled).toBe(false);
		await send();
		expect(api.sendEmail).toHaveBeenCalledTimes(2);
		// Still on its way: the first one's answer is not this one's.
		first.answer({ data: {} });
		await settle();
		expect(sendButton().disabled).toBe(true);
		await send();
		expect(api.sendEmail).toHaveBeenCalledTimes(2);
		second.answer({ data: {} });
		await settle();
		expect(useUIStore().isComposeModalOpen).toBe(false);
	});

	it("removes its own draft and not the one open by then", async () => {
		const first = held();
		api.sendEmail.mockReturnValueOnce(first.promise);
		await mountComposer();
		await open({ mode: "draft", originalEmail: DRAFT("d-1") });
		await send();
		await press("Cancel");
		await open({ mode: "draft", originalEmail: DRAFT("d-2") });
		first.answer({ data: {} });
		await settle();
		expect(api.deleteEmail.mock.calls).toEqual([["m@example.com", "d-1"]]);
		expect(field("subject").value).toBe("Subject of d-2");
	});

	it("does not remove a draft saved of the next one", async () => {
		const first = held();
		api.sendEmail.mockReturnValueOnce(first.promise);
		await mountComposer();
		await open();
		await send();
		await press("Cancel");
		await open();
		await press("Save Draft");
		first.answer({ data: {} });
		await settle();
		expect(api.saveDraft).toHaveBeenCalledTimes(1);
		expect(api.deleteEmail).not.toHaveBeenCalled();
	});

	it("says a refusal without a word in the next message", async () => {
		const first = held();
		api.sendEmail.mockReturnValueOnce(first.promise);
		await mountComposer();
		await open();
		await send();
		await press("Cancel");
		await open();
		first.fail(refused());
		await settle();
		expect(banner()).toBe("");
		expect(toasts()).toHaveLength(1);
	});

	it("does not take back what the next one's banner warns of", async () => {
		const first = held();
		api.sendEmail
			.mockReturnValueOnce(first.promise)
			.mockRejectedValueOnce(offline());
		await mountComposer();
		await open();
		await send();
		await press("Cancel");
		await open();
		await send();
		expect(banner()).toContain("it is not known");
		first.fail(offline());
		await settle();
		await press("Save Draft");
		expect(banner()).toContain("it is not known");
	});

	it("is refused for size without a word in the next message", async () => {
		const picture = held();
		api.getAttachment.mockReturnValueOnce(picture.promise);
		await mountComposer();
		await open({ mode: "reply", originalEmail: PARENT });
		// Too much only with the file, which the next message does not have.
		await attach("first.txt", 15 * 1024 * 1024);
		await send();
		await press("Cancel");
		await open();
		const huge = new Blob(["png"], { type: "image/png" });
		Object.defineProperty(huge, "size", { value: 6 * 1024 * 1024 });
		picture.answer({ data: huge, headers: {} });
		await settle();
		expect(api.replyToEmail).not.toHaveBeenCalled();
		expect(banner()).toBe("");
		expect(toasts()).toHaveLength(1);
	});

	it("removes a draft whose save was still going when Send was pressed", async () => {
		const save = held();
		const first = held();
		api.saveDraft.mockReturnValueOnce(save.promise);
		api.sendEmail.mockReturnValueOnce(first.promise);
		await mountComposer();
		await open();
		await press("Save Draft");
		await send();
		save.answer({ data: { id: "d-late" } });
		await settle();
		first.answer({ data: {} });
		await settle();
		expect(api.deleteEmail.mock.calls).toEqual([["m@example.com", "d-late"]]);
	});

	it("removes that late draft when its dialog was closed too", async () => {
		const save = held();
		const first = held();
		api.saveDraft.mockReturnValueOnce(save.promise);
		api.sendEmail.mockReturnValueOnce(first.promise);
		await mountComposer();
		await open();
		await press("Save Draft");
		await send();
		await press("Cancel");
		save.answer({ data: { id: "d-late" } });
		await settle();
		first.answer({ data: {} });
		await settle();
		expect(api.deleteEmail.mock.calls).toEqual([["m@example.com", "d-late"]]);
	});

	it("does not close the dialog of a mailbox entered since", async () => {
		const first = held();
		api.sendEmail.mockReturnValueOnce(first.promise);
		await mountComposer();
		const store = useUIStore();
		await open();
		await send();
		// The browser's Back, with the dialog open.
		unmount();
		expect(store.isComposeModalOpen).toBe(false);
		store.openComposeModal();
		first.answer({ data: {} });
		await settle();
		expect(store.isComposeModalOpen).toBe(true);
		unmount = () => {};
	});

	it("still empties and closes its own dialog", async () => {
		await mountComposer();
		await open({ mode: "draft", originalEmail: DRAFT("d-1") });
		await send();
		expect(useUIStore().isComposeModalOpen).toBe(false);
		expect(api.deleteEmail.mock.calls).toEqual([["m@example.com", "d-1"]]);
		await open();
		expect(field("subject").value).toBe("");
	});
});

/**
 * The same draft opened again is the same message. Free to be sent, it went
 * twice; saved, what was saved went with the draft when the send was done.
 */
describe("a draft opened again while it is being sent", () => {
	const reopened = async () => {
		const first = held();
		api.sendEmail.mockReturnValueOnce(first.promise);
		await mountComposer();
		await open({ mode: "draft", originalEmail: DRAFT("d-1") });
		await send();
		await press("Cancel");
		await open({ mode: "draft", originalEmail: DRAFT("d-1") });
		return first;
	};

	it("waits for that send, and closes with it", async () => {
		const first = await reopened();
		expect(sendButton().disabled).toBe(true);
		expect(button("Save Draft").disabled).toBe(true);
		await send();
		expect(api.sendEmail).toHaveBeenCalledTimes(1);
		first.answer({ data: {} });
		await settle();
		expect(useUIStore().isComposeModalOpen).toBe(false);
		expect(api.deleteEmail.mock.calls).toEqual([["m@example.com", "d-1"]]);
	});

	it("is told when that send fails, and can be sent again", async () => {
		const first = await reopened();
		first.fail(offline());
		await settle();
		expect(banner()).toContain("it is not known");
		expect(sendButton().disabled).toBe(false);
		await send();
		expect(api.sendEmail).toHaveBeenCalledTimes(2);
	});

	it("does not wait for a send that is over", async () => {
		const first = await reopened();
		first.fail(offline());
		await settle();
		await press("Cancel");
		await open({ mode: "draft", originalEmail: DRAFT("d-1") });
		expect(sendButton().disabled).toBe(false);
	});
});

/**
 * A quoted picture is fetched before the message goes, and everything else
 * of the message was read only after it: closed in between, the mail went
 * out with no subject, no text, no files and no thread, or with those of the
 * message open by then.
 */
describe("a message closed while its pictures are fetched", () => {
	it.each([
		["a reply", { mode: "reply", originalEmail: PARENT }, api.replyToEmail],
		["a forward", { mode: "forward", originalEmail: PARENT }, api.forwardEmail],
		[
			"a reply resumed from a draft",
			{
				mode: "draft",
				originalEmail: {
					...DRAFT("d-1"),
					body: PARENT.body,
					draft_reply_to: "parent-1",
				},
			},
			api.replyToEmail,
		],
	])(
		"goes out as it was when Send was pressed: %s",
		async (_what, options, route) => {
			const picture = held();
			api.getAttachment.mockReturnValueOnce(picture.promise);
			await mountComposer();
			await open(options);
			await write("to", "them@example.org");
			await write("subject", "The first");
			await attach("first.txt");
			await send();
			expect(api.getAttachment).toHaveBeenCalledTimes(1);
			await press("Cancel");
			// Another mailbox, and another message there as plain text.
			const { useMailboxStore } = await import("@/stores/mailboxes");
			const store = useMailboxStore();
			store.currentMailbox = {
				...store.currentMailbox,
				email: "other@example.com",
			} as never;
			await open();
			await write("subject", "Second");
			(host.querySelector("input[type=checkbox]") as HTMLInputElement).click();
			await settle();
			picture.answer({
				data: new Blob(["png"], { type: "image/png" }),
				headers: {},
			});
			await settle();
			expect(route).toHaveBeenCalledTimes(1);
			for (const other of [api.sendEmail, api.replyToEmail, api.forwardEmail]) {
				if (other !== route) expect(other).not.toHaveBeenCalled();
			}
			const [mailbox, original, mail] = route.mock.calls[0];
			expect([mailbox, original]).toEqual(["m@example.com", "parent-1"]);
			expect(mail.from).toBe("m@example.com");
			expect(mail.to).toEqual(["them@example.org"]);
			expect(mail.subject).toBe("The first");
			expect(mail.text).toContain("Look");
			expect(mail.html).toContain("cid:");
			expect(
				mail.attachments.map((a: { disposition: string }) => a.disposition),
			).toEqual(["attachment", "inline"]);
			expect(field("subject").value).toBe("Second");
		},
	);
});

describe("a draft saved after its dialog was closed", () => {
	it("is not the next message's draft", async () => {
		const first = held();
		api.saveDraft.mockReturnValueOnce(first.promise);
		await mountComposer();
		await open();
		await press("Save Draft");
		await press("Cancel");
		await open();
		await write("subject", "Second");
		expect(button("Save Draft").disabled).toBe(false);
		first.answer({ data: { id: "d-first" } });
		await settle();
		await press("Save Draft");
		expect(api.updateDraft).not.toHaveBeenCalled();
		expect(api.saveDraft).toHaveBeenCalledTimes(2);
	});

	it.each([
		["a refusal", refused],
		["no answer", offline],
	])("says %s without a word in the next message", async (_what, failure) => {
		const first = held();
		api.saveDraft.mockReturnValueOnce(first.promise);
		await mountComposer();
		await open();
		await press("Save Draft");
		await press("Cancel");
		await open();
		first.fail(failure());
		await settle();
		expect(banner()).toBe("");
		expect(toasts()).toHaveLength(1);
	});

	it("does not free the next one's own save", async () => {
		const first = held();
		api.saveDraft
			.mockReturnValueOnce(first.promise)
			.mockReturnValueOnce(held().promise);
		await mountComposer();
		await open();
		await press("Save Draft");
		await press("Cancel");
		await open();
		await press("Save Draft");
		first.answer({ data: { id: "d-first" } });
		await settle();
		// "Saving..." by then, so found beside Cancel and not by its words.
		expect(
			(button("Cancel").previousElementSibling as HTMLButtonElement).disabled,
		).toBe(true);
	});

	it("is the same message's draft while that stays open", async () => {
		await mountComposer();
		await open();
		await press("Save Draft");
		await press("Save Draft");
		expect(api.saveDraft).toHaveBeenCalledTimes(1);
		expect(api.updateDraft.mock.calls[0].slice(0, 2)).toEqual([
			"m@example.com",
			"d-new",
		]);
	});
});
