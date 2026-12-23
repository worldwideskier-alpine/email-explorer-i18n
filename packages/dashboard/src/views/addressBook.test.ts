import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick } from "vue";
import { createMemoryHistory, createRouter, RouterView } from "vue-router";
import { englishWith } from "@/testing/english";

/**
 * The address book on its screens: found from the menu, kept on its own
 * screen, added to from a message, and offered to the composer.
 */

type Person = { id: number; name: string | null; email: string };
let people: Person[] = [];
let message: Record<string, unknown> = {};
const createContact = vi.fn();
const deleteContact = vi.fn();
const updateContact = vi.fn();
const getSenderName = vi.fn();
const saveDraft = vi.fn();
const listContacts = vi.fn();

vi.mock("@/services/api", () => ({
	default: {
		listContacts: (...a: unknown[]) => listContacts(...a),
		createContact: (...a: unknown[]) => createContact(...a),
		updateContact: (...a: unknown[]) => updateContact(...a),
		deleteContact: (...a: unknown[]) => deleteContact(...a),
		getSenderName: (...a: unknown[]) => getSenderName(...a),
		saveDraft: (...a: unknown[]) => saveDraft(...a),
		getEmail: vi.fn(async () => ({ data: message })),
		getMailbox: vi.fn(async () => ({
			data: { id: "m@example.com", email: "m@example.com", settings: {} },
		})),
		updateEmail: vi.fn(async () => ({})),
		listFolders: vi.fn(async () => ({ data: [] })),
		setAuthToken: vi.fn(),
		clearAuthToken: vi.fn(),
	},
}));
vi.mock("@/components/EmailIframe.vue", () => ({
	default: defineComponent({ render: () => h("div") }),
}));
vi.mock("@/components/Header.vue", () => ({
	default: defineComponent({ render: () => h("header") }),
}));

const settle = async () => {
	for (let i = 0; i < 8; i++) {
		await new Promise((r) => setTimeout(r, 0));
		await nextTick();
	}
};

let unmount = () => {};
beforeEach(() => {
	people = [
		{ id: 1, name: "Zoe Sample", email: "zoe@example.org" },
		{ id: 2, name: "Ann Sample", email: "ann@example.org" },
	];
	message = {
		id: "e1",
		subject: "s",
		sender: "new@example.org",
		recipient: "m@example.com",
		date: "2026-09-01T00:00:00.000Z",
		read: true,
		starred: false,
		folder_id: "inbox",
		body: "<p>x</p>",
		attachments: [],
	};
	listContacts.mockReset().mockImplementation(async () => ({ data: people }));
	createContact.mockReset().mockImplementation(async (_m, made) => {
		const data = { id: 9, ...(made as object) } as Person;
		people = [...people, data];
		return { data };
	});
	updateContact.mockReset();
	deleteContact.mockReset().mockImplementation(async (_m, id) => {
		people = people.filter((person) => person.id !== id);
	});
	getSenderName.mockReset().mockResolvedValue({ data: { name: "New Person" } });
	saveDraft.mockReset().mockResolvedValue({ data: { id: "d" } });
});
afterEach(() => {
	unmount();
	document.body.innerHTML = "";
	vi.unstubAllGlobals();
});

/** The mailbox's real frame, menu, composer and screens at `path`. */
async function at(path: string) {
	const pinia = createPinia();
	setActivePinia(pinia);
	const blank = { render: () => h("div") };
	const screen = {
		Mailbox: (await import("./Mailbox.vue")).default,
		Contacts: (await import("./Contacts.vue")).default,
		EmailDetail: (await import("./EmailDetail.vue")).default,
	};
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{
				path: "/mailbox/:mailboxId",
				component: screen.Mailbox,
				children: [
					{ path: "emails/:folder", name: "EmailList", component: blank },
					{ path: "email/:id/source", name: "EmailSource", component: blank },
					{
						path: "email/:id",
						name: "EmailDetail",
						component: screen.EmailDetail,
					},
					{
						path: "contacts",
						name: "Contacts",
						component: screen.Contacts,
					},
				],
			},
		],
	});
	const { i18n } = await import("@/i18n");
	i18n.global.setLocaleMessage("en", englishWith({}) as never);
	i18n.global.locale.value = "en" as never;
	await router.push(`/mailbox/m%40example.com/${path}`);
	await router.isReady();
	const host = document.createElement("div");
	host.id = "app";
	document.body.appendChild(host);
	const app = createApp({ render: () => h(RouterView) });
	app.use(pinia).use(router).use(i18n).mount(host);
	unmount = () => app.unmount();
	await settle();
	return router;
}

const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
	document.querySelector<T>(selector);
const button = (text: string, within = "body") =>
	[...document.querySelectorAll<HTMLElement>(`${within} button`)].find(
		(b) => b.textContent?.trim() === text,
	);
const rows = () =>
	[...document.querySelectorAll("main li")].map((li) =>
		[...li.querySelectorAll("span span")].map((s) => s.textContent).join(" "),
	);
async function fill(selector: string, text: string) {
	const input = $<HTMLInputElement>(selector) as HTMLInputElement;
	input.value = text;
	input.dispatchEvent(new Event("input"));
	await settle();
}
async function click(element: HTMLElement | null | undefined) {
	expect(element).toBeTruthy();
	element?.click();
	await settle();
}

describe("the contacts' screen", () => {
	it("is reached from the menu", async () => {
		const router = await at("emails/inbox");
		await click(
			[...document.querySelectorAll<HTMLElement>("aside a")].find(
				(a) => a.textContent?.trim() === "Contacts",
			),
		);
		expect(router.currentRoute.value.name).toBe("Contacts");
		expect(rows()).toEqual([
			"Ann Sample ann@example.org",
			"Zoe Sample zoe@example.org",
		]);
	});

	it("is narrowed by a search, and says when nobody matches", async () => {
		await at("contacts");
		await fill('main input[type="search"]', "zoe");
		expect(rows()).toEqual(["Zoe Sample zoe@example.org"]);
		await fill('main input[type="search"]', "nobody");
		expect($("main")?.textContent).toContain("No results found.");
	});

	it("says how to begin when there are none", async () => {
		people = [];
		await at("contacts");
		expect($("main")?.textContent).toContain("No contacts yet.");
	});

	it("does not call a list that would not load empty", async () => {
		listContacts.mockRejectedValue(new Error("offline"));
		await at("contacts");
		expect($("main")?.textContent).toContain("Could not load.");
		expect($("main")?.textContent).not.toContain("No contacts yet.");
	});

	it("starts a message to whoever is tapped", async () => {
		await at("contacts");
		await click($("main li button"));
		expect($<HTMLInputElement>("#to")?.value).toBe("ann@example.org");
	});

	it("adds one", async () => {
		await at("contacts");
		await click(button("Add", "main"));
		await fill("#contact-name", " Mia ");
		await fill("#contact-email", "mia@example.org");
		await click(button("Save", '[role="dialog"]'));
		expect(createContact).toHaveBeenCalledWith("m@example.com", {
			name: "Mia",
			email: "mia@example.org",
		});
		expect($('[role="dialog"]')).toBeNull();
		expect(rows()[1]).toBe("Mia mia@example.org");
	});

	it("keeps the form, and says why, when it is refused", async () => {
		await at("contacts");
		for (const [response, said] of [
			[
				{ status: 409, data: { error: "Contact already exists" } },
				"This address is already in your contacts.",
			],
			[
				{ status: 400, data: { success: false } },
				"Mail cannot be sent to this address. Check how it is written.",
			],
			[undefined, "An unexpected error occurred."],
		] as const) {
			updateContact.mockRejectedValueOnce({ response });
			if (!$('[role="dialog"]')) {
				await click($("main li button:last-child"));
				await fill("#contact-email", "zoe@example.org");
			}
			await click(button("Save", '[role="dialog"]'));
			expect($('[role="dialog"] [role="alert"]')?.textContent).toBe(said);
		}
		expect($<HTMLInputElement>("#contact-email")?.value).toBe(
			"zoe@example.org",
		);
		expect(updateContact).toHaveBeenLastCalledWith("m@example.com", 2, {
			name: "Ann Sample",
			email: "zoe@example.org",
		});
	});

	it("deletes one only once it is confirmed", async () => {
		const ask = vi.fn(() => false);
		vi.stubGlobal("confirm", ask);
		await at("contacts");
		await click($("main li button:last-child"));
		await click(button("Delete", '[role="dialog"]'));
		expect(ask).toHaveBeenCalledWith("Delete Ann Sample from your contacts?");
		expect(deleteContact).not.toHaveBeenCalled();
		ask.mockReturnValue(true);
		await click(button("Delete", '[role="dialog"]'));
		expect(deleteContact).toHaveBeenCalledWith("m@example.com", 2);
		expect(rows()).toEqual(["Zoe Sample zoe@example.org"]);
	});

	it("closes its form on Escape wherever the focus is", async () => {
		await at("contacts");
		await click(button("Add", "main"));
		(document.activeElement as HTMLElement).blur();
		const pressEscape = async (init: KeyboardEventInit) => {
			document.body.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "Escape",
					bubbles: true,
					...init,
				}),
			);
			await settle();
		};
		// The one that ends a conversion, as Safari and as the others send it.
		await pressEscape({ keyCode: 229 });
		await pressEscape({ isComposing: true });
		expect($('[role="dialog"]')).toBeTruthy();
		await pressEscape({});
		expect($('[role="dialog"]')).toBeNull();
	});

	it("keeps the page behind the form out of reach while it is open", async () => {
		await at("contacts");
		const pencil = $("main li button:last-child");
		pencil?.focus();
		await click(pencil);
		expect($("#app")?.hasAttribute("inert")).toBe(true);
		await click(button("Cancel", '[role="dialog"]'));
		expect($("#app")?.hasAttribute("inert")).toBe(false);
		expect(document.activeElement).toBe(pencil);
	});

	it("does not carry what was typed for one into another's form", async () => {
		await at("contacts");
		await click(button("Add", "main"));
		await fill("#contact-email", "carol@example.net");
		await click($("main li button:last-child"));
		expect($<HTMLInputElement>("#contact-email")?.value).toBe(
			"ann@example.org",
		);
	});

	it("shows the list as it is once told that it was behind", async () => {
		vi.stubGlobal("confirm", () => true);
		await at("contacts");
		await click($("main li button:last-child"));
		people = people.filter((person) => person.id !== 2);
		deleteContact.mockRejectedValue({
			response: { status: 404, data: { error: "Contact not found" } },
		});
		await click(button("Delete", '[role="dialog"]'));
		expect($('[role="dialog"] [role="alert"]')?.textContent).toBe(
			"That contact no longer exists.",
		);
		expect(rows()).toEqual(["Zoe Sample zoe@example.org"]);
	});

	it("does not go on saying the list would not load once it has", async () => {
		await at("emails/inbox");
		listContacts.mockRejectedValueOnce(new Error("offline"));
		await click(
			[...document.querySelectorAll<HTMLElement>("aside a")].find(
				(a) => a.textContent?.trim() === "Contacts",
			),
		);
		expect($("main")?.textContent).toContain("Could not load.");
		await click(button("Add", "main"));
		await fill("#contact-email", "mia@example.org");
		await click(button("Save", '[role="dialog"]'));
		expect($("main")?.textContent).not.toContain("Could not load.");
	});
});

describe("a message's sender", () => {
	const add = () => button("Add to contacts", "main");

	it("is added with the name they wrote, once it has been seen", async () => {
		await at("email/e1");
		await click(add());
		expect($<HTMLInputElement>("#contact-name")?.value).toBe("New Person");
		expect(createContact).not.toHaveBeenCalled();
		await click(button("Save", '[role="dialog"]'));
		expect(createContact).toHaveBeenCalledWith("m@example.com", {
			name: "New Person",
			email: "new@example.org",
		});
		expect(add()).toBeUndefined();
	});

	it("does not have a name typed over by one that comes later", async () => {
		let answer = (_: unknown) => {};
		getSenderName.mockReturnValue(
			new Promise((r) => {
				answer = r;
			}),
		);
		await at("email/e1");
		await click(add());
		await fill("#contact-name", "Mine");
		answer({ data: { name: "Theirs" } });
		await settle();
		expect($<HTMLInputElement>("#contact-name")?.value).toBe("Mine");
	});

	it("is saved with their name even when it comes after Save", async () => {
		let answer = (_: unknown) => {};
		getSenderName.mockReturnValue(
			new Promise((r) => {
				answer = r;
			}),
		);
		await at("email/e1");
		await click(add());
		await click(button("Save", '[role="dialog"]'));
		expect(createContact).not.toHaveBeenCalled();
		answer({ data: { name: "Late Person" } });
		await settle();
		expect(createContact).toHaveBeenCalledWith("m@example.com", {
			name: "Late Person",
			email: "new@example.org",
		});
	});

	it("is saved without a name that cannot be read", async () => {
		getSenderName.mockRejectedValue(new Error("offline"));
		await at("email/e1");
		await click(add());
		await click(button("Save", '[role="dialog"]'));
		expect(createContact).toHaveBeenCalledWith("m@example.com", {
			name: "",
			email: "new@example.org",
		});
	});

	it("stays in the form when the session ends and takes the message", async () => {
		await at("email/e1");
		await click(add());
		await fill("#contact-name", "Mine");
		const { useEmailStore } = await import("@/stores/emails");
		useEmailStore().$reset();
		await settle();
		expect($("main")?.textContent).not.toContain("new@example.org");
		expect($<HTMLInputElement>("#contact-name")?.value).toBe("Mine");
	});

	it("is not offered from spam, sent or drafts", async () => {
		for (const folder of ["spam", "sent", "draft"]) {
			message = { ...message, folder_id: folder };
			await at("email/e1");
			expect($("main")?.textContent, folder).toContain("new@example.org");
			expect(add(), folder).toBeUndefined();
			unmount();
			document.body.innerHTML = "";
		}
	});

	it("is not offered when they are a contact or this mailbox", async () => {
		for (const sender of ["ANN@example.org", "M@example.com"]) {
			message = { ...message, sender };
			await at("email/e1");
			expect(add(), sender).toBeUndefined();
			unmount();
			document.body.innerHTML = "";
		}
	});

	it("is not offered while the contacts are not known", async () => {
		listContacts.mockRejectedValue(new Error("offline"));
		await at("email/e1");
		expect(add()).toBeUndefined();
	});
});

describe("the composer", () => {
	it("offers the contacts in To, Cc and Bcc", async () => {
		await at("emails/inbox");
		await click(button("Compose", "aside"));
		await click(button("Add Cc / Bcc"));
		for (const id of ["to", "cc", "bcc"]) {
			$(`#${id}`)?.focus();
			await settle();
			expect(document.querySelectorAll(`#${id}-contacts li`), id).toHaveLength(
				2,
			);
		}
	});

	it("starts the next message to nobody", async () => {
		await at("contacts");
		await click($("main li button"));
		await click(button("Cancel", "form"));
		await click(button("Compose", "aside"));
		expect($<HTMLInputElement>("#to")?.value).toBe("");
	});

	it("saves a draft without the comma left for the next address", async () => {
		await at("emails/inbox");
		await click(button("Compose", "aside"));
		$("#to")?.focus();
		await settle();
		await click($("#to-contacts li"));
		expect($<HTMLInputElement>("#to")?.value).toBe("ann@example.org, ");
		await click(button("Save Draft"));
		expect(saveDraft.mock.calls[0][1]).toMatchObject({ to: "ann@example.org" });
	});
});
