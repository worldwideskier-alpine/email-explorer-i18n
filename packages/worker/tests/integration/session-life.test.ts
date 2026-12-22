import {
	createExecutionContext,
	env,
	runInDurableObject,
	SELF,
	waitOnExecutionContext,
} from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { EmailExplorer } from "../../src";
import { sessionTokenFrom } from "../../src/routes/auth";

/**
 * How long a sign-in lasts: thirty days on a computer, and on a phone a year
 * from when the app was last opened, so a phone in use is not asked to sign
 * in again because time passed. Root's never lasts longer than the month.
 */

const API = "http://local.test/api/v1/auth";
const DAY = 24 * 60 * 60 * 1000;
const PASSWORD = "correct-horse-battery-staple";
const ROOT = "root@example.com";
const OWNER = "owner@example.com";

const auth = () => env.MAILBOX.get(env.MAILBOX.idFromName("AUTH"));

const kind = (said?: string): Record<string, string> =>
	said === undefined ? {} : { "X-Device-Kind": said };

const signIn = (email: string, said?: string) =>
	SELF.fetch(`${API}/login`, {
		method: "POST",
		headers: { "Content-Type": "application/json", ...kind(said) },
		body: JSON.stringify({ email, password: PASSWORD }),
	});

const opened = (token: string, said?: string, cookie?: string) =>
	SELF.fetch(`${API}/me`, {
		headers: {
			Authorization: `Bearer ${token}`,
			...kind(said),
			...(cookie ? { Cookie: `session=${cookie}` } : {}),
		},
	});

const idOf = async (res: Response) => ((await res.json()) as { id: string }).id;

/** Days until a session runs out, as the object holds it. */
async function daysLeft(id: string): Promise<number> {
	const at = await runInDurableObject(auth(), (_i, state) =>
		Number(
			state.storage.sql
				.exec("SELECT expires_at FROM sessions WHERE id = ?", id)
				.one().expires_at,
		),
	);
	return (at - Date.now()) / DAY;
}

const runsOutIn = (id: string, days: number) =>
	runInDurableObject(auth(), (_i, state) => {
		state.storage.sql.exec(
			"UPDATE sessions SET expires_at = ? WHERE id = ?",
			Date.now() + days * DAY,
			id,
		);
	});

/** The session cookie an answer sets: whose, and for how many days. */
function cookieSet(res: Response): { id: string; days: number } | null {
	const line = res.headers
		.getSetCookie()
		.find((cookie) => cookie.startsWith("session="));
	if (!line) return null;
	return {
		id: sessionTokenFrom(null, line) ?? "",
		days: Number(/Max-Age=(\d+)/.exec(line)?.[1]) / (DAY / 1000),
	};
}

beforeEach(async () => {
	await SELF.fetch(`${API}/register`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ email: ROOT, password: PASSWORD }),
	});
	await auth().register(OWNER, PASSWORD, false);
});

describe("a sign-in", () => {
	it("lasts a year on a phone and thirty days on a computer, cookie and all", async () => {
		for (const [said, days] of [
			["phone", 365],
			["computer", 30],
			[undefined, 30],
			["fridge", 30],
		] as const) {
			const res = await signIn(OWNER, said);
			const cookie = cookieSet(res);
			const id = await idOf(res);
			expect(await daysLeft(id), said).toBeCloseTo(days, 1);
			expect(cookie?.id).toBe(id);
			expect(cookie?.days, said).toBeCloseTo(days, 1);
		}
	});

	it("lasts a year on the phone that registered, where anybody may", async () => {
		const open = EmailExplorer({ auth: { registerEnabled: true } });
		const ctx = createExecutionContext();
		const res = await open.fetch(
			new Request(`${API}/register`, {
				method: "POST",
				headers: { "Content-Type": "application/json", ...kind("phone") },
				body: JSON.stringify({ email: "new@example.com", password: PASSWORD }),
			}),
			{ ...env },
			ctx,
		);
		await waitOnExecutionContext(ctx);
		expect(res.status).toBe(201);
		expect(cookieSet(res)?.days).toBeCloseTo(365, 1);
	});

	it("lasts thirty days for root, on a phone too, opened or not", async () => {
		const res = await signIn(ROOT, "phone");
		expect(cookieSet(res)?.days).toBeCloseTo(30, 1);
		const id = await idOf(res);
		expect(await daysLeft(id)).toBeCloseTo(30, 1);

		await runsOutIn(id, 3);
		const me = await opened(id, "phone");
		expect(me.status).toBe(200);
		expect(cookieSet(me)).toBeNull();
		expect(await daysLeft(id)).toBeCloseTo(3, 1);
	});

	it("is root's by the person, so on root's spare address as well", async () => {
		const person = await auth().getRootPersonId();
		await auth().register("spare@example.com", PASSWORD, false, person ?? "");
		const id = await idOf(await signIn("spare@example.com", "phone"));
		expect(await daysLeft(id)).toBeCloseTo(30, 1);
	});
});

describe("opening the app", () => {
	it("moves a phone's session on, tells the dashboard, and renews the cookie", async () => {
		const id = await idOf(await signIn(OWNER, "phone"));
		await runsOutIn(id, 3);

		const me = await opened(id, "phone", id);
		const { expiresAt } = (await me.json()) as { expiresAt: number };
		expect(await daysLeft(id)).toBeCloseTo(365, 1);
		expect((expiresAt - Date.now()) / DAY).toBeCloseTo(365, 1);
		expect(cookieSet(me)).toEqual({ id, days: expect.closeTo(365, 1) });
	});

	it("leaves a computer's session when it was, whatever is said later", async () => {
		const id = await idOf(await signIn(OWNER, "computer"));
		await runsOutIn(id, 3);
		for (const said of ["computer", "phone", undefined]) {
			const me = await opened(id, said, id);
			expect(me.status).toBe(200);
			expect(cookieSet(me)).toBeNull();
		}
		expect(await daysLeft(id)).toBeCloseTo(3, 1);
	});

	it("does not let a sign-in that said nothing be called a phone later", async () => {
		const id = await idOf(await signIn(OWNER));
		await runsOutIn(id, 3);
		await opened(id, "phone");
		expect(await daysLeft(id)).toBeCloseTo(3, 1);
	});

	it("tells a session from before what it is on, the first time it is said", async () => {
		const phone = await idOf(await signIn(OWNER));
		const computer = await idOf(await signIn(OWNER));
		await runInDurableObject(auth(), (_i, state) => {
			state.storage.sql.exec("UPDATE sessions SET device_kind = NULL");
		});
		await runsOutIn(phone, 3);
		await runsOutIn(computer, 3);

		await opened(phone);
		expect(await daysLeft(phone)).toBeCloseTo(3, 1);
		await opened(phone, "phone");
		expect(await daysLeft(phone)).toBeCloseTo(365, 1);

		await opened(computer, "computer");
		await opened(computer, "phone");
		expect(await daysLeft(computer)).toBeCloseTo(3, 1);
	});

	it("writes at most once a day", async () => {
		const id = await idOf(await signIn(OWNER, "phone"));
		await runsOutIn(id, 364.5);
		expect(cookieSet(await opened(id, "phone", id))).toBeNull();
		expect(await daysLeft(id)).toBeCloseTo(364.5, 2);
		await runsOutIn(id, 363.9);
		await opened(id, "phone");
		expect(await daysLeft(id)).toBeCloseTo(365, 2);
	});

	it("is the only thing that does: another request leaves it", async () => {
		const id = await idOf(await signIn(OWNER, "phone"));
		await runsOutIn(id, 3);
		const res = await SELF.fetch("http://local.test/api/v1/mailboxes", {
			headers: { Authorization: `Bearer ${id}`, ...kind("phone") },
		});
		expect(res.status).toBe(200);
		expect(await daysLeft(id)).toBeCloseTo(3, 1);
	});

	it("does not bring back a session that has run out, or was ended", async () => {
		const lapsed = await idOf(await signIn(OWNER, "phone"));
		await runsOutIn(lapsed, -1);
		expect((await opened(lapsed, "phone")).status).toBe(401);
		expect(await auth().keepSession(lapsed, "phone")).toBeNull();
		expect(await daysLeft(lapsed)).toBeCloseTo(-1, 1);

		const ended = await idOf(await signIn(OWNER, "phone"));
		await auth().logout(ended);
		expect((await opened(ended, "phone")).status).toBe(401);
		expect(await auth().keepSession(ended, "phone")).toBeNull();
	});

	it("leaves the cookie of somebody else signed in here, and replaces a dead one", async () => {
		const mine = await idOf(await signIn(OWNER, "phone"));
		const theirs = await idOf(await signIn(ROOT, "phone"));
		expect(cookieSet(await opened(mine, "phone", theirs))).toBeNull();
		await auth().logout(theirs);
		expect(cookieSet(await opened(mine, "phone", theirs))?.id).toBe(mine);
		expect(cookieSet(await opened(mine, "phone"))?.id).toBe(mine);
	});
});

describe("a phone that is lost", () => {
	it("is shut out by a password change made elsewhere", async () => {
		const phone = await idOf(await signIn(OWNER, "phone"));
		const computer = await idOf(await signIn(OWNER, "computer"));
		const res = await SELF.fetch(`${API}/change-password`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${computer}`,
			},
			body: JSON.stringify({
				currentPassword: PASSWORD,
				newPassword: "another-password-entirely",
			}),
		});
		expect(res.status).toBe(200);
		expect((await opened(phone, "phone")).status).toBe(401);
		expect((await opened(computer, "computer")).status).toBe(200);
	});
});
