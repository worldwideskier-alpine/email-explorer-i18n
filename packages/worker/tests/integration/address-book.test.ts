import {
	createExecutionContext,
	env,
	runInDurableObject,
} from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { asContactName } from "../../src/sender-name";
import {
	authenticatedFetch,
	createMailbox,
	mailboxId,
	testAuthBeforeAll,
} from "./utils";

/**
 * What the address book's screens rest on: a contact is an address mail can
 * be sent to, kept once however it is spelled, and the form that adds a
 * message's sender is given the name they wrote.
 */

const API = "http://local.test/api/v1";
const contacts = `${API}/mailboxes/${mailboxId}/contacts`;

const send = (method: string, url: string, body?: object) =>
	authenticatedFetch(url, {
		method,
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
const listed = async () =>
	(await authenticatedFetch(contacts)).json<
		{ id: number; name: string | null; email: string }[]
	>();
const mailbox = () => env.MAILBOX.get(env.MAILBOX.idFromName(mailboxId));

beforeEach(async () => {
	await testAuthBeforeAll();
	await createMailbox();
});

describe("a contact's address", () => {
	it("is kept trimmed and in lower case", async () => {
		const made = await send("POST", contacts, {
			name: "  A  ",
			email: " Ann@Example.org ",
		});
		expect(made.status).toBe(201);
		expect(await listed()).toMatchObject([
			{ name: "A", email: "ann@example.org" },
		]);
		const { id } = (await listed())[0];
		await send("PUT", `${contacts}/${id}`, { email: "Bea@Example.org" });
		expect((await listed())[0].email).toBe("bea@example.org");
	});

	it("is one mail can be sent to", async () => {
		for (const email of ["", "ann", "ann@", "a@example.org, b@example.org"]) {
			expect(
				(await send("POST", contacts, { name: "x", email })).status,
				JSON.stringify(email),
			).toBe(400);
		}
		expect(await listed()).toEqual([]);
	});

	it("is one contact however an earlier one was spelled", async () => {
		// As a contact made before addresses were lowercased is stored.
		await mailbox().createContact({ name: "Old", email: "Ann@Example.org" });
		await mailbox().createContact({ name: "B", email: "bea@example.org" });
		expect(
			(await send("POST", contacts, { email: "ann@example.org" })).status,
		).toBe(409);
		const [old, bea] = await listed();
		expect(
			(await send("PUT", `${contacts}/${bea.id}`, { email: "ann@example.org" }))
				.status,
		).toBe(409);
		// Its own address is not another's.
		expect(
			(
				await send("PUT", `${contacts}/${old.id}`, {
					name: "New",
					email: "ann@example.org",
				})
			).status,
		).toBe(200);
		expect(await listed()).toMatchObject([
			{ name: "New", email: "ann@example.org" },
			{ name: "B", email: "bea@example.org" },
		]);
	});

	it("does not keep two from before that differ in capitals from changing", async () => {
		await mailbox().createContact({ name: "a", email: "Dup@example.org" });
		await runInDurableObject(mailbox(), (_, state) => {
			state.storage.sql.exec(
				"INSERT INTO contacts (name, email) VALUES ('b', 'dup@example.org')",
			);
		});
		const [, second] = await listed();
		expect(
			(
				await send("PUT", `${contacts}/${second.id}`, {
					name: "c",
					email: "dup@example.org",
				})
			).status,
		).toBe(200);
	});

	it("says which it is when the contact to delete is gone", async () => {
		const res = await send("DELETE", `${contacts}/77`);
		expect(res.status).toBe(404);
		expect(await res.json()).toEqual({ error: "Contact not found" });
	});
});

describe("the name of a message's sender", () => {
	const deliver = async (from: string) => {
		const worker = await import("../../dev/index");
		const raw = [
			`From: ${from}`,
			`To: ${mailboxId}`,
			"Subject: hello",
			"",
			"From: Somebody Else <else@example.org>",
			"",
		].join("\r\n");
		await worker.default.email(
			{
				raw: new Blob([raw]).stream(),
				rawSize: raw.length,
				to: mailboxId,
				from: "ann@example.org",
				headers: new Headers(),
				setReject: () => {},
			} as never,
			env as never,
			createExecutionContext(),
		);
		const rows = await (
			await authenticatedFetch(`${API}/mailboxes/${mailboxId}/emails`)
		).json<{ id: string }[]>();
		return rows[0].id;
	};
	const nameOf = async (id: string) => {
		const res = await authenticatedFetch(
			`${API}/mailboxes/${mailboxId}/emails/${id}/sender-name`,
		);
		expect(res.status).toBe(200);
		return (await res.json<{ name: string }>()).name;
	};

	it("is read from its From header", async () => {
		// "見本 花子" in UTF-8.
		const id = await deliver(
			"=?UTF-8?B?6KaL5pysIOiKseWtkA==?= <ann@example.org>",
		);
		expect(await nameOf(id)).toBe("見本 花子");
	});

	it("is empty when there is none", async () => {
		expect(await nameOf(await deliver("ann@example.org"))).toBe("");
	});

	it("is empty when it is only the address again", async () => {
		expect(
			await nameOf(await deliver('"Ann@example.org" <ann@example.org>')),
		).toBe("");
	});

	it("is empty when the original is not kept", async () => {
		const id = await deliver("Ann <ann@example.org>");
		await (env as unknown as { BUCKET: R2Bucket }).BUCKET.delete(
			`raw/${id}.eml`,
		);
		expect(await nameOf(id)).toBe("");
	});

	it("is not found for a message the mailbox does not have", async () => {
		const res = await authenticatedFetch(
			`${API}/mailboxes/${mailboxId}/emails/nope/sender-name`,
		);
		expect(res.status).toBe(404);
	});

	it("holds nothing that would not show in the field", () => {
		expect(asContactName("Ann\r\nBcc: x\u0000\t y")).toBe("Ann Bcc: x y");
		expect(asContactName("\u202emoc.knab\u202c Ann")).toBe("moc.knab Ann");
		expect(asContactName("\u200b\u2060\ufeff")).toBe("");
		expect(asContactName("\u061cAnn")).toBe("Ann");
		expect(asContactName("👩\u200d🚀")).toBe("👩\u200d🚀");
		const long = asContactName("😀".repeat(500));
		expect(long.length).toBeLessThanOrEqual(200);
		expect(long).toBe("😀".repeat(100));
	});
});
