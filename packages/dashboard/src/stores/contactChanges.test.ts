import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A contact made, changed or deleted shows at once and stays, whatever list
 * was on its way when it was done.
 */

type Answer = (value: { data: unknown }) => void;
let lists: { mailbox: string; answer: Answer; fail: () => void }[] = [];
const createContact = vi.fn();
const updateContact = vi.fn();
const deleteContact = vi.fn();
vi.mock("@/services/api", () => ({
	default: {
		listContacts: (mailbox: string) =>
			new Promise((answer, reject) => {
				lists.push({ mailbox, answer, fail: () => reject(new Error("off")) });
			}),
		createContact: (...a: unknown[]) => createContact(...a),
		updateContact: (...a: unknown[]) => updateContact(...a),
		deleteContact: (...a: unknown[]) => deleteContact(...a),
	},
}));
const { useContactStore } = await import("./contacts");

const ann = { id: 1, name: "Ann", email: "ann@example.org" };
const bob = { id: 2, name: "Bob", email: "bob@example.org" };
const settle = () => new Promise((r) => setTimeout(r, 0));

async function loaded(mailbox: string, data: unknown[]) {
	const store = useContactStore();
	const loading = store.fetchContacts(mailbox);
	lists[lists.length - 1].answer({ data });
	await loading;
	return store;
}

beforeEach(() => {
	setActivePinia(createPinia());
	lists = [];
	createContact.mockReset().mockResolvedValue({ data: bob });
	updateContact.mockReset();
	deleteContact.mockReset().mockResolvedValue({});
});

describe("a change to the contacts", () => {
	it("is not undone by a list asked for before it", async () => {
		const store = await loaded("m", [ann]);
		const stale = store.fetchContacts("m");
		await store.saveContact("m", { name: "Bob", email: bob.email });
		expect(store.contacts).toEqual([ann, bob]);
		lists[1].answer({ data: [ann] });
		await stale;
		expect(store.contacts).toEqual([ann, bob]);
		// And the list as the Worker has it now is asked for.
		lists[2].answer({ data: [ann, { ...bob, name: "Bobby" }] });
		await settle();
		expect(store.contacts[1].name).toBe("Bobby");
	});

	it("stands when the list cannot be asked for again", async () => {
		const store = await loaded("m", [ann, bob]);
		await store.deleteContact("m", 1);
		lists[1].fail();
		await settle();
		expect(store.contacts).toEqual([bob]);
		updateContact.mockResolvedValue({ data: { ...bob, name: "B" } });
		await store.saveContact("m", { name: "B", email: bob.email }, 2);
		expect(store.contacts).toEqual([{ ...bob, name: "B" }]);
	});

	it("is in the first list even when that was asked for before it", async () => {
		const store = useContactStore();
		const loading = store.fetchContacts("m");
		await store.saveContact("m", { name: "Bob", email: bob.email });
		lists[0].answer({ data: [ann] });
		await loading;
		expect(lists).toHaveLength(2);
		lists[1].answer({ data: [ann, bob] });
		await settle();
		expect(store.contacts).toEqual([ann, bob]);
	});

	it("does not land in another mailbox's list", async () => {
		const store = await loaded("m", [ann]);
		let answer: Answer = () => {};
		createContact.mockReturnValue(
			new Promise((r) => {
				answer = r;
			}),
		);
		const saving = store.saveContact("m", { name: "Bob", email: bob.email });
		await loaded("other", []);
		answer({ data: bob });
		await saving;
		expect(store.contacts).toEqual([]);
		expect(lists).toHaveLength(2);
	});
});

describe("the contacts of a mailbox", () => {
	it("stay while they are asked for again, and go with the mailbox", async () => {
		const store = await loaded("m", [ann]);
		void store.fetchContacts("m").catch(() => {});
		expect(store.contacts).toEqual([ann]);
		void store.fetchContacts("other").catch(() => {});
		expect(store.contacts).toEqual([]);
		expect(store.loadedFor).toBeNull();
	});

	it("are found by address however it is capitalised", async () => {
		const store = await loaded("m", [{ ...ann, email: "Ann@Example.org" }]);
		expect(store.withAddress(" ann@example.ORG ")?.id).toBe(1);
		expect(store.withAddress("an@example.org")).toBeUndefined();
	});

	it("are in the order of what they are called", async () => {
		const store = await loaded("m", [
			bob,
			{ id: 3, name: null, email: "aa@example.org" },
			ann,
		]);
		expect(store.sorted("en").map(({ id }) => id)).toEqual([3, 1, 2]);
	});
});
