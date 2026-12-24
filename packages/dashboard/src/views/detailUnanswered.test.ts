import { AxiosError } from "axios";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick } from "vue";
import { createMemoryHistory, createRouter, RouterView } from "vue-router";
import { englishWith } from "@/testing/english";

/**
 * A message that could not be asked for is not a message that is gone.
 *
 * Opened with no network, one was told to its reader as deleted or moved:
 * every failure went to the panel for a message that no longer exists.
 */

const getEmail = vi.fn();
const updateEmail = vi.fn(async () => ({ data: { read: true } }));

vi.mock("@/services/api", () => ({
	default: {
		getEmail: (...a: unknown[]) => getEmail(...a),
		updateEmail: (...a: unknown[]) => updateEmail(...(a as [])),
		listContacts: vi.fn(async () => ({ data: [] })),
		setAuthToken: vi.fn(),
		clearAuthToken: vi.fn(),
	},
}));

vi.mock("@/components/EmailIframe.vue", () => ({
	default: defineComponent({ render: () => h("div") }),
}));

const MESSAGE = {
	id: "e1",
	subject: "Still here",
	sender: "a@example.org",
	recipient: "m@example.com",
	date: "2026-09-01T00:00:00.000Z",
	read: false,
	starred: false,
	folder_id: "inbox",
	body: "<p>x</p>",
	attachments: [],
};
const COULD_NOT = "Could not load. Check your connection and try again.";
const GONE = "deleted or moved";

let host: HTMLElement;
let unmount = () => {};
beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	getEmail.mockReset();
	updateEmail.mockClear();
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

async function open() {
	setActivePinia(createPinia());
	const { default: EmailDetail } = await import("./EmailDetail.vue");
	const blank = { render: () => h("div") };
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{
				path: "/mailbox/:mailboxId/email/:id",
				name: "EmailDetail",
				component: EmailDetail,
			},
			{
				path: "/mailbox/:mailboxId/emails/:folder",
				name: "EmailList",
				component: blank,
			},
			{
				path: "/mailbox/:mailboxId/email/:id/source",
				name: "EmailSource",
				component: blank,
			},
		],
	});
	const { i18n } = await import("@/i18n");
	i18n.global.setLocaleMessage("en", englishWith({}) as never);
	i18n.global.locale.value = "en" as never;
	await router.push("/mailbox/m%40example.com/email/e1?fromFolder=inbox");
	await router.isReady();
	const app = createApp({ render: () => h(RouterView) });
	app.use(router).use(i18n);
	app.mount(host);
	unmount = () => app.unmount();
	await settle();
	return router;
}

const button = (label: string) =>
	[...host.querySelectorAll("button")].find(
		(b) => b.textContent?.trim() === label,
	) as HTMLButtonElement;

describe("a message that does not load", () => {
	it.each([
		["no answer", new AxiosError("Network Error", "ERR_NETWORK")],
		["the server's trouble", { response: { status: 500, data: {} } }],
	])("is not called deleted: %s", async (_what, failure) => {
		getEmail.mockRejectedValue(failure);
		await open();
		expect(host.textContent).toContain(COULD_NOT);
		expect(host.textContent).not.toContain(GONE);
	});

	it("is called so when the server says it is gone", async () => {
		getEmail.mockRejectedValue({
			response: { status: 404, data: { error: "Not found" } },
		});
		await open();
		expect(host.textContent).toContain(GONE);
		expect(host.textContent).not.toContain(COULD_NOT);
	});

	it("opens on trying again, and is then marked read", async () => {
		getEmail.mockRejectedValueOnce(new AxiosError("Network Error"));
		getEmail.mockResolvedValue({ data: MESSAGE });
		await open();
		expect(updateEmail).not.toHaveBeenCalled();
		button("Try again").click();
		await settle();
		expect(host.textContent).toContain("Still here");
		expect(host.textContent).not.toContain(COULD_NOT);
		expect(updateEmail).toHaveBeenCalledTimes(1);
		// Nor is the failure kept for when the message leaves the screen.
		const { useEmailStore } = await import("@/stores/emails");
		useEmailStore().currentEmail = null;
		await settle();
		expect(host.textContent).not.toContain(COULD_NOT);
	});

	it("says it is gone when trying again finds that", async () => {
		getEmail.mockRejectedValueOnce(new AxiosError("Network Error"));
		getEmail.mockRejectedValue({ response: { status: 404 } });
		await open();
		button("Try again").click();
		await settle();
		expect(host.textContent).toContain(GONE);
		expect(host.textContent).not.toContain(COULD_NOT);
	});

	it("keeps the keyboard's place when trying again fails too", async () => {
		getEmail.mockRejectedValue(new AxiosError("Network Error"));
		await open();
		button("Try again").focus();
		button("Try again").click();
		await settle();
		expect(getEmail).toHaveBeenCalledTimes(2);
		expect(document.activeElement).toBe(button("Try again"));
	});

	it("leaves a way back to the list", async () => {
		getEmail.mockRejectedValue(new AxiosError("Network Error"));
		const router = await open();
		button("Back to the list").click();
		await settle();
		const { name, params } = router.currentRoute.value;
		expect(name).toBe("EmailList");
		expect(params).toEqual({ mailboxId: "m@example.com", folder: "inbox" });
	});
});
