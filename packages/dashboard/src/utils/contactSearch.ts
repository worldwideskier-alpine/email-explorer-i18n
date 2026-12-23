import type { Contact } from "@/types";

/** Full-width and half-width, capital and small, read as one. */
const fold = (text: string) => text.normalize("NFKC").toLowerCase();

/**
 * The contacts whose name or address holds every word of `query`, those whose
 * name or address begins with it first and otherwise in the order given. All
 * of them for an empty one.
 */
export function matchingContacts(
	contacts: Contact[],
	query: string,
): Contact[] {
	const wanted = fold(query).trim();
	if (!wanted) return contacts;
	const words = wanted.split(/\s+/);
	const begins: Contact[] = [];
	const holds: Contact[] = [];
	for (const contact of contacts) {
		const name = fold(contact.name ?? "");
		const email = fold(contact.email);
		if (!words.every((word) => name.includes(word) || email.includes(word))) {
			continue;
		}
		const first = name.startsWith(wanted) || email.startsWith(wanted);
		(first ? begins : holds).push(contact);
	}
	return [...begins, ...holds];
}

/** What a contact is called: the name, or the address when it has none. */
export const calledName = (contact: { name: string | null; email: string }) =>
	contact.name || contact.email;

/** The letter in a contact's circle. */
export const initialOf = (contact: { name: string | null; email: string }) =>
	([...calledName(contact)][0] ?? "").toUpperCase();
