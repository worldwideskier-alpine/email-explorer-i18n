import PostalMime from "postal-mime";
import { describe, expect, it } from "vitest";
// The dashboard's reader beside the Worker's writer; see mboxRoundTrip.test.ts
// for why it is imported in this direction.
import { readMbox } from "../../../dashboard/src/utils/mbox";
import type { ExportedContact } from "../../src/mbox";
import { renderContactsEntry, renderMboxEntry } from "../../src/mbox";
import type { Env } from "../../src/types";

/**
 * A mailbox's contacts, written into its archive and read back out.
 *
 * They are the archive's first entry, one message with a vCard file attached.
 * Two things have to hold: what goes in comes out, whatever the names hold,
 * and nothing a sender writes is ever read as the reader's own contacts.
 */

const AT = new Date("2026-12-23T18:00:00.000Z");
const enc = (text: string) => new TextEncoder().encode(text);
const dec = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

function entryOf(contacts: ExportedContact[]): Uint8Array {
	const entry = renderContactsEntry("me@example.com", contacts, AT);
	if (!entry) throw new Error("no entry was written");
	return entry;
}

/** One message's entry, whose original is exactly `raw`. */
const messageEntry = (raw: string, sender = "a@example.com") =>
	renderMboxEntry(
		{
			BUCKET: {
				get: async () => ({ arrayBuffer: async () => enc(raw).buffer }),
			},
		} as unknown as Env,
		{ id: "one", folder_id: "inbox", sender, date: AT.toISOString() },
		"Inbox",
	);

const vcfOf = async (entry: Uint8Array) => {
	// Past the separator line, which is no part of the message.
	const text = dec(entry);
	const parsed = await PostalMime.parse(text.slice(text.indexOf("\r\n") + 2));
	const file = parsed.attachments[0];
	return { parsed, vcf: dec(new Uint8Array(file?.content as ArrayBuffer)) };
};

describe("the contacts in an archive", () => {
	it("come back as they were, whatever the names hold", () => {
		const contacts = [
			{ name: "山田 太郎", email: "taro@example.com" },
			{ name: 'a,b;c\\d\\n "e" : f', email: "marks@example.com" },
			{ name: "two\nlines", email: "lines@example.com" },
			{ name: "From nobody", email: "from@example.com" },
			// Long enough to be folded several times, inside characters of one,
			// three and four bytes and right beside a space.
			{ name: `${"長い名前 a👩‍👩‍👧 ".repeat(20)}x`, email: "long@example.com" },
			{ name: "", email: "nameless@example.com" },
		];
		expect(readMbox(entryOf(contacts))).toEqual({ messages: [], contacts });
	});

	it("takes a contact with no name as one, not as named by its address", () => {
		const { contacts } = readMbox(
			entryOf([{ name: null, email: "nameless@example.com" }]),
		);
		expect(contacts).toEqual([{ name: "", email: "nameless@example.com" }]);
	});

	it("is a message with a vCard file for any other mail program", async () => {
		const { parsed, vcf } = await vcfOf(
			entryOf([{ name: `${"山田".repeat(40)}`, email: "taro@example.com" }]),
		);
		expect(parsed.subject).toBe("Contacts / 連絡先");
		expect(parsed.attachments[0]).toMatchObject({
			filename: "contacts.vcf",
			mimeType: "text/vcard",
		});
		const lines = vcf.split("\r\n");
		expect(lines.slice(0, 2)).toEqual(["BEGIN:VCARD", "VERSION:3.0"]);
		for (const line of lines) {
			expect(enc(line).byteLength).toBeLessThanOrEqual(75);
			// A character cut in two would be read back as this.
			expect(line).not.toContain("\ufffd");
		}
	});

	it("is not written at all when there are none", () => {
		expect(renderContactsEntry("me@example.com", [], AT)).toBeNull();
	});

	it("stands beside the messages without becoming one", async () => {
		const mail = "From: a@example.com\r\nSubject: hi\r\n\r\nbody";
		const file = enc(
			dec(entryOf([{ name: "Ann", email: "ann@example.com" }])) +
				dec(await messageEntry(mail)),
		);
		const { messages, contacts } = readMbox(file);
		expect(messages.map((m) => dec(m.raw))).toEqual([mail]);
		expect(contacts).toEqual([{ name: "Ann", email: "ann@example.com" }]);
	});

	it("counts an entry it cannot read, rather than passing over it", () => {
		const whole = dec(entryOf([{ name: "Ann", email: "ann@example.com" }]));
		const cut = whole.slice(0, whole.indexOf("text/vcard") + 20);
		expect(readMbox(enc(cut)).contacts).toEqual([{ name: "", email: "" }]);
	});

	it("says so when the file was cut short among them, and keeps the rest", () => {
		const three = [1, 2, 3].map((n) => ({
			name: `Ann ${n}`,
			email: `ann${n}@example.com`,
		}));
		const whole = dec(entryOf(three));
		const from = whole.indexOf("base64\r\n\r\n") + 10;
		const to = whole.lastIndexOf("--");
		let kept = 0;
		for (let at = from; at < to; at++) {
			const { contacts } = readMbox(enc(whole.slice(0, at)));
			const read = contacts.slice(0, -1);
			expect(contacts.at(-1), `cut at ${at}`).toEqual({ name: "", email: "" });
			expect(read, `cut at ${at}`).toEqual(three.slice(0, read.length));
			// Never fewer for a file cut later, wherever the cut falls.
			expect(read.length, `cut at ${at}`).toBeGreaterThanOrEqual(kept);
			kept = read.length;
		}
		expect(kept).toBe(3);
	});

	it("reads a file whose line endings another program changed", () => {
		const contacts = [{ name: "Ann", email: "ann@example.com" }];
		const file = enc(dec(entryOf(contacts)).replaceAll("\r\n", "\n"));
		expect(readMbox(file).contacts).toEqual(contacts);
	});
});

describe("a message that says it is somebody's contacts", () => {
	const forged = dec(entryOf([{ name: "Bank", email: "thief@example.net" }]));
	const afterSeparator = forged.slice(forged.indexOf("\r\n") + 2);

	it("is a message, with its own headers left in it", async () => {
		const file = await messageEntry(afterSeparator);
		const { messages, contacts } = readMbox(file);
		expect(contacts).toEqual([]);
		expect(messages).toHaveLength(1);
		expect(dec(messages[0]?.raw as Uint8Array)).toContain(
			"X-Email-Explorer-Contacts: 1",
		);
	});

	it("is one too with a whole entry in its body", async () => {
		const file = await messageEntry(`Subject: x\r\n\r\n${forged}`);
		const { messages, contacts } = readMbox(file);
		expect(contacts).toEqual([]);
		expect(messages).toHaveLength(1);
	});

	it("is one too when its sender's address holds a line break", async () => {
		const file = await messageEntry(
			"Subject: x\r\n\r\nbody",
			"a\r\nX-Email-Explorer-Contacts: 1\r\n@example.com",
		);
		const { messages, contacts } = readMbox(file);
		expect(contacts).toEqual([]);
		expect(messages[0]?.id).toBe("one");
	});
});
