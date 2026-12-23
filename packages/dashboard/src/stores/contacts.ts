import { defineStore } from "pinia";
import api from "@/services/api";
import type { Contact } from "@/types";

/** Which request for contacts is the latest; see fetchContacts. */
let latestContacts = 0;

export interface ContactDetails {
	name: string;
	email: string;
}

export const useContactStore = defineStore("contacts", {
	state: () => ({
		contacts: [] as Contact[],
		/** The mailbox whose contacts these are; null until some have loaded. */
		loadedFor: null as string | null,
		/** The mailbox last asked about, whether or not it has answered. */
		askedFor: null as string | null,
	}),
	getters: {
		/**
		 * By name in the reader's language, and by address where there is no
		 * name. The Worker gives them in the order they were made.
		 */
		sorted(state): (locale: string) => Contact[] {
			return (locale) => {
				const { compare } = new Intl.Collator(locale, { numeric: true });
				const by = (contact: Contact) => contact.name || contact.email;
				return [...state.contacts].sort(
					(a, b) => compare(by(a), by(b)) || compare(a.email, b.email),
				);
			};
		},
		/** The contact with this address, however either is capitalised. */
		withAddress(state): (address: string) => Contact | undefined {
			return (address) => {
				const wanted = address.trim().toLowerCase();
				return state.contacts.find(
					(contact) => contact.email.toLowerCase() === wanted,
				);
			};
		},
	},
	actions: {
		async fetchContacts(mailboxId: string) {
			// Dropped first, so a failed load does not leave another
			// mailbox's contacts on screen under this one. This mailbox's own
			// stay while they are asked for again.
			if (this.loadedFor !== mailboxId) {
				this.contacts = [];
				this.loadedFor = null;
			}
			// And only the latest answer is kept: moving to another mailbox
			// while this one's list was on its way let it land afterwards,
			// under the other mailbox's name.
			const request = ++latestContacts;
			this.askedFor = mailboxId;
			const response = await api.listContacts(mailboxId);
			if (request !== latestContacts) return;
			this.contacts = response.data;
			this.loadedFor = mailboxId;
		},
		async saveContact(mailboxId: string, details: ContactDetails, id?: number) {
			const { data } =
				id === undefined
					? await api.createContact(mailboxId, details)
					: await api.updateContact(mailboxId, id, details);
			this.settle(mailboxId, (contacts) => [
				...contacts.filter((contact) => contact.id !== data.id),
				data,
			]);
		},
		async deleteContact(mailboxId: string, id: number) {
			await api.deleteContact(mailboxId, id);
			this.settle(mailboxId, (contacts) =>
				contacts.filter((contact) => contact.id !== id),
			);
		},
		/**
		 * A change that has been made, shown at once and then asked for again:
		 * a list asked for before the change may still be on its way, and
		 * would put it back as it was. Asking again is the latest request, so
		 * that one is dropped; its failing takes nothing from the change.
		 */
		settle(mailboxId: string, change: (contacts: Contact[]) => Contact[]) {
			if (this.askedFor !== mailboxId) return;
			if (this.loadedFor === mailboxId) this.contacts = change(this.contacts);
			void this.fetchContacts(mailboxId).catch(() => {});
		},
	},
});
