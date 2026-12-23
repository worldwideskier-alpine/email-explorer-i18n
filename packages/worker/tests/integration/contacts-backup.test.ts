import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { readMbox } from "../../../dashboard/src/utils/mbox";
import { stepMailboxBackup, writeMailboxBackup } from "../../src/backup-writer";
import {
	authenticatedFetch,
	createDummyMailbox,
	mailboxId,
	testAuthBeforeAll,
} from "./utils";

/**
 * The address book is in the nightly archive and in the one downloaded from
 * the settings screen, so a mailbox destroyed or damaged gets it back with
 * its mail. It used to be in neither, and contacts were the one thing a
 * restore could not bring back.
 */

const NOW = new Date();
const bucket = () => (env as unknown as { BUCKET: R2Bucket }).BUCKET;
const stub = () => env.MAILBOX.get(env.MAILBOX.idFromName(mailboxId));
const base = `http://local.test/api/v1/mailboxes/${mailboxId}`;

const ANN = { name: "Ann", email: "ann@example.com" };
const TARO = { name: "山田 太郎", email: "taro@example.com" };

const post = (contact: object) =>
	authenticatedFetch(`${base}/contacts`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(contact),
	});

const contactsHere = async () =>
	(
		(await (await authenticatedFetch(`${base}/contacts`)).json()) as {
			name: string;
			email: string;
		}[]
	).map(({ name, email }) => ({ name, email }));

async function seed(count: number) {
	const mailbox = stub() as unknown as {
		createEmail: (f: string, e: object, a: unknown[]) => Promise<unknown>;
	};
	for (let i = 0; i < count; i++) {
		const id = `m${String(i).padStart(3, "0")}`;
		await bucket().put(`raw/${id}.eml`, `Subject: s${i}\r\n\r\nbody ${i}`);
		await mailbox.createEmail(
			"inbox",
			{
				id,
				subject: `s${i}`,
				sender: "a@example.org",
				recipient: mailboxId,
				date: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
				body: "b",
			},
			[],
		);
	}
}

const bytesAt = async (key: string) =>
	new Uint8Array(
		await ((await bucket().get(key)) as R2ObjectBody).arrayBuffer(),
	);

const backUp = async () => {
	const result = await writeMailboxBackup(env as never, mailboxId, NOW, 7);
	return { result, file: await bytesAt(result.key) };
};

beforeEach(async () => {
	await testAuthBeforeAll();
	await createDummyMailbox();
});

describe("the contacts in a mailbox's archives", () => {
	it("are in the nightly one, and are not counted as mail", async () => {
		await seed(2);
		for (const one of [ANN, TARO]) expect((await post(one)).status).toBe(201);
		const { result, file } = await backUp();
		const { messages, contacts } = readMbox(file);
		expect(contacts).toEqual([ANN, TARO]);
		expect(messages.map((m) => m.id)).toEqual(["m000", "m001"]);
		expect(result.messages).toBe(2);
		expect(result.bytes).toBe(file.byteLength);
	});

	it("are in the one downloaded from the settings screen", async () => {
		await seed(2);
		await post(TARO);
		const res = await authenticatedFetch(`${base}/export`);
		const file = new Uint8Array(await res.arrayBuffer());
		const { messages, contacts } = readMbox(file);
		expect(contacts).toEqual([TARO]);
		expect(messages).toHaveLength(2);
	});

	it("are in the archive of a mailbox with no mail", async () => {
		await post(ANN);
		expect(readMbox((await backUp()).file)).toEqual({
			messages: [],
			contacts: [ANN],
		});
	});

	it("change nothing in it when there are none", async () => {
		await seed(1);
		const text = new TextDecoder().decode((await backUp()).file);
		expect(text.match(/^From /gm)).toHaveLength(1);
		expect(text).toMatch(/^From [^\r\n]*\r\nX-Email-Explorer-Id: m000\r\n/);
	});

	it("are written once however many slices the backup takes", async () => {
		await seed(30);
		await post(ANN);
		const whole = await backUp();
		await bucket().delete(whole.result.key);

		let slices = 0;
		let step: Awaited<ReturnType<typeof stepMailboxBackup>>;
		do {
			step = await stepMailboxBackup(
				env as never,
				mailboxId,
				NOW,
				7,
				undefined,
				undefined,
				{},
				undefined,
				{ bytes: 1, until: Date.now() + 60_000, resume: slices > 0 },
			);
			slices += 1;
		} while (step.kind === "paused");
		expect(slices).toBeGreaterThan(1);
		expect(step.result.bytes).toBe(whole.result.bytes);
		expect(await bytesAt(step.result.key)).toEqual(whole.file);
	});

	/** What the settings screen does with an archive: see restoreContacts. */
	it("go back only where the address has none", async () => {
		await post(ANN);
		await post(TARO);
		const { contacts } = readMbox((await backUp()).file);
		const { id } = (
			(await (await authenticatedFetch(`${base}/contacts`)).json()) as {
				id: number;
				email: string;
			}[]
		).find((c) => c.email === TARO.email) as { id: number };
		await authenticatedFetch(`${base}/contacts/${id}`, { method: "DELETE" });
		const [ann] = (await (
			await authenticatedFetch(`${base}/contacts`)
		).json()) as { id: number }[];
		await authenticatedFetch(`${base}/contacts/${ann?.id}`, {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ name: "Ann, since renamed" }),
		});

		const again = async () => {
			const statuses: number[] = [];
			for (const one of contacts) statuses.push((await post(one)).status);
			return statuses;
		};
		expect(await again()).toEqual([409, 201]);
		expect(await again()).toEqual([409, 409]);
		expect(await contactsHere()).toEqual([
			{ name: "Ann, since renamed", email: ANN.email },
			TARO,
		]);
	});
});
