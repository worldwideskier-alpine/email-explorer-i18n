import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, h, nextTick } from "vue";
import { createMemoryHistory, createRouter, RouterView } from "vue-router";
import { useContactStore } from "@/stores/contacts";
import { englishWith } from "@/testing/english";

/**
 * Restoring an archive that holds contacts, from the settings screen: they go
 * back with the messages, one already here is left alone and said to be, and
 * what became of them is counted apart from the mail.
 */

const calls: string[] = [];
const importEmail = vi.fn();
const createContact = vi.fn();
const listContacts = vi.fn();

vi.mock("@/services/api", () => ({
	default: {
		getMailbox: async () => ({
			data: {
				id: "m@example.com",
				email: "m@example.com",
				name: "Now",
				settings: { fromName: "Now", signature: { enabled: false, html: "" } },
			},
		}),
		listBackups: async () => ({ data: [] }),
		importEmail: (...a: unknown[]) => importEmail(...a),
		createContact: (...a: unknown[]) => createContact(...a),
		listContacts: (...a: unknown[]) => listContacts(...a),
		setAuthToken: vi.fn(),
		clearAuthToken: vi.fn(),
	},
}));

vi.mock("@/services/push", () => ({
	PushPermissionDenied: class extends Error {},
	isPushSupported: () => false,
	getExistingSubscription: async () => null,
	subscribeToPush: async () => {},
	unsubscribeFromPush: async () => {},
}));

let host: HTMLElement;
let unmount = () => {};

beforeEach(() => {
	calls.length = 0;
	host = document.createElement("div");
	document.body.appendChild(host);
	importEmail.mockReset().mockImplementation(async () => {
		calls.push("message");
		return { data: { status: "imported" } };
	});
	createContact.mockReset().mockImplementation(async (_box, contact) => {
		calls.push(`contact ${contact.email}`);
		return { data: contact };
	});
	listContacts.mockReset().mockResolvedValue({ data: [] });
});

afterEach(() => {
	unmount();
	host.remove();
	document.body.innerHTML = "";
});

const settle = async () => {
	for (let i = 0; i < 12; i++) {
		await new Promise((resolve) => setTimeout(resolve, 0));
		await nextTick();
	}
};

const MESSAGE =
	"From a@example.com Wed Dec 23 18:00:00 2026\r\nX-Email-Explorer-Id: one\r\nX-Email-Explorer-End: 1\r\nSubject: hi\r\n\r\nbody\r\n\r\n";

/** As renderContactsEntry in the Worker writes them. */
function contactsEntry(...cards: [name: string, email: string][]) {
	const vcf = cards
		.map(
			([name, email]) =>
				`BEGIN:VCARD\r\nVERSION:3.0\r\nN:${name};;;;\r\nFN:${name}\r\nEMAIL;TYPE=INTERNET:${email}\r\nEND:VCARD\r\n`,
		)
		.join("");
	return `From MAILER-DAEMON Wed Dec 23 18:00:00 2026\r\nX-Email-Explorer-Contacts: 1\r\nX-Email-Explorer-End: 1\r\nContent-Type: multipart/mixed; boundary="b"\r\n\r\n--b\r\nContent-Type: text/vcard; charset="utf-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${btoa(vcf)}\r\n--b--\r\n\r\n`;
}

/** Mounts the screen and restores this archive from it. */
async function restore(archive: string, askedFor = "m@example.com") {
	const pinia = createPinia();
	setActivePinia(pinia);
	const store = useContactStore();
	store.askedFor = askedFor;
	const { default: Settings } = await import("./Settings.vue");
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{ path: "/mailbox/:mailboxId/settings", component: Settings },
			{ path: "/:rest(.*)*", component: { render: () => h("div") } },
		],
	});
	const app = createApp({ render: () => h(RouterView) });
	const { i18n } = await import("@/i18n");
	i18n.global.setLocaleMessage("en", englishWith() as never);
	i18n.global.locale.value = "en" as never;
	await router.push("/mailbox/m%40example.com/settings");
	await router.isReady();
	app.use(pinia).use(router).use(i18n);
	app.mount(host);
	unmount = () => app.unmount();
	await settle();

	const input = host.querySelector<HTMLInputElement>('input[type="file"]');
	if (!input) throw new Error("no file field");
	const bytes = new TextEncoder().encode(archive);
	Object.defineProperty(input, "files", {
		configurable: true,
		value: [{ arrayBuffer: async () => bytes.buffer }],
	});
	input.dispatchEvent(new Event("change"));
	await settle();
	const button = [...host.querySelectorAll("button")].find(
		(b) => b.textContent?.trim() === "Restore",
	);
	button?.click();
	await settle();
}

const refusal = (status: number) => ({ response: { status } });

describe("restoring an archive with contacts in it", () => {
	it("puts them back, before the messages", async () => {
		await restore(
			contactsEntry(["Ann", "ann@example.com"], ["Bob", "bob@example.com"]) +
				MESSAGE,
		);
		expect(calls).toEqual([
			"contact ann@example.com",
			"contact bob@example.com",
			"message",
		]);
		expect(createContact).toHaveBeenCalledWith("m@example.com", {
			name: "Ann",
			email: "ann@example.com",
		});
		expect(host.textContent).toContain(
			"Contacts: 2 put back, 0 already here, 0 failed.",
		);
		expect(host.textContent).toContain(
			"Restored 1, skipped 0 already here, 0 failed.",
		);
	});

	it("says which were here already and which were refused", async () => {
		createContact
			.mockRejectedValueOnce(refusal(409))
			.mockRejectedValueOnce(refusal(400));
		await restore(
			contactsEntry(
				["Ann", "ann@example.com"],
				["Bob", "bob"],
				["Cat", "cat@example.com"],
			) + MESSAGE,
		);
		expect(host.textContent).toContain(
			"Contacts: 1 put back, 1 already here, 1 failed.",
		);
		// One refused does not end the restore.
		expect(importEmail).toHaveBeenCalledOnce();
	});

	it("counts them in how far it has got", async () => {
		let answer = () => {};
		createContact.mockImplementation(
			() =>
				new Promise((resolve) => {
					answer = () => resolve({ data: {} });
				}),
		);
		await restore(
			contactsEntry(["Ann", "ann@example.com"], ["Bob", "bob@example.com"]) +
				MESSAGE,
		);
		expect(host.textContent).toContain("0 / 3");
		answer();
		await settle();
		expect(host.textContent).toContain("1 / 3");
		answer();
		await settle();
	});

	it("loads the list again, for the screens that offer it", async () => {
		await restore(contactsEntry(["Ann", "ann@example.com"]));
		expect(listContacts).toHaveBeenCalledWith("m@example.com");
	});

	it("leaves another mailbox's list alone", async () => {
		await restore(
			contactsEntry(["Ann", "ann@example.com"]),
			"other@example.com",
		);
		expect(createContact).toHaveBeenCalledOnce();
		expect(listContacts).not.toHaveBeenCalled();
	});

	it("says nothing of contacts for an archive from before them", async () => {
		await restore(MESSAGE);
		expect(createContact).not.toHaveBeenCalled();
		expect(host.textContent).not.toContain("put back,");
		expect(host.textContent).toContain("Restored 1,");
	});
});
