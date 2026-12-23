import { DurableObject } from "cloudflare:workers";
import PostalMime from "postal-mime";
import { DOQB } from "workers-qb";
import { recordBackupNotRun } from "../backup-run";
import { abandonPausedBackup } from "../backup-writer";
import type { ClassifyInput, ClassifyResult } from "../claude-spam-filter";
import { classifyWithClaude } from "../claude-spam-filter";
import { within } from "../deadline";
import type { DeviceStanding } from "../login-device";
import {
	DEVICE_FAILURE_CAP,
	DEVICE_TTL_MS,
	MAX_PRESENTED_DEVICES,
} from "../login-device";
import type { NightStatus } from "../mailbox-night";
import {
	cutOff,
	NIGHT_LONGEST_MS,
	NIGHT_NOTE_LIMIT_MS,
	nightFor,
	partSettled,
	runMailboxNight,
} from "../mailbox-night";
import type { MailboxRecord } from "../mailbox-records";
import { getClaudeApiKey } from "../mailbox-settings";
import { recordNightEnd } from "../maintenance-record";
import { hashPassword, verifyNothing, verifyPassword } from "../password";
import { ANOTHER_PERSONS_MAILBOX } from "../people";
import { dismissEmailNotification } from "../push-notify";
import { getBytes } from "../r2-retry";
import {
	COMPUTER_SESSION_MS,
	type DeviceKind,
	KEEP_EVERY_MS,
	outlastsAMonth,
	PHONE_SESSION_MS,
} from "../session-life";
import {
	asksAgainLater,
	GIVE_UP_AFTER_MS,
	GIVEN_UP_KEPT_MS,
	LEFT_UNJUDGED_LIMIT_MS,
	nextRecheckAt,
	RECENT_MS,
	RECHECK_CALL_LIMIT_MS,
	RECHECK_OBJECT,
	RECHECK_RUN_MS,
	RECHECKS_PER_RUN,
	type RecheckOutcome,
	recheckObject,
} from "../spam-recheck";
import { spamStagesOf } from "../spam-stages";
import type { ThrottleRule } from "../throttle";
import { loginThrottleRules } from "../throttle";
import type { Env, Session, User } from "../types";
import {
	authMigrations,
	mailboxMigrations,
	recheckMigrations,
} from "./migrations";

/** Where a mailbox keeps tonight's night: see startNight. */
const NIGHT_KEY = "night";

/**
 * Set once a mailbox has offered its last week of inbox to the recheck
 * schedule (offerRecentForRecheck), so that it is done once.
 */
const RECENT_OFFERED_KEY = "spam-recheck-recent-offered";

export interface StoredNight {
	mailbox: MailboxRecord;
	status: NightStatus;
}

/**
 * Puts a night's status down -- only over that same night.
 *
 * On 2026-10-13 a night's alarm put its own night back over the one a second
 * call had just begun, at every step it reported, so the second call asked
 * fourteen minutes for a night that was not there. startNight no longer
 * replaces a night under way; this is the same rule held from the other side.
 * The read and the put are storage alone, so nothing comes in between.
 */
export async function keepOwnNight(
	storage: DurableObjectStorage,
	night: StoredNight,
): Promise<void> {
	const current = await storage.get<StoredNight>(NIGHT_KEY);
	if (current && current.status.night !== night.status.night) return;
	await storage.put(NIGHT_KEY, night);
}

const ALLOWED_SORT_COLUMNS = [
	"id",
	"subject",
	"sender",
	"recipient",
	"date",
	"read",
	"starred",
] as const;

type SortColumn = (typeof ALLOWED_SORT_COLUMNS)[number];

interface GetEmailsOptions {
	folder?: string;
	page?: number;
	limit?: number;
	sortColumn?: SortColumn;
	sortDirection?: "ASC" | "DESC";
}

interface EmailData {
	id: string;
	subject: string;
	sender: string;
	recipient: string;
	cc?: string | null;
	bcc?: string | null;
	date: string;
	body: string;
	read?: boolean;
	starred?: boolean;
	in_reply_to?: string | null;
	email_references?: string | null;
	thread_id?: string | null;
	/** The sender's Message-ID, brackets stripped; null for mail sent here. */
	message_id?: string | null;
	/** For a draft: the id of the message it replies to, in this mailbox. */
	draft_reply_to?: string | null;
	/** When a reply to it last left from here; null if never. */
	replied_at?: string | null;
	/** When it was last forwarded from here; null if never. */
	forwarded_at?: string | null;
}

/** The most results one search returns. */
const SEARCH_LIMIT = 500;

/**
 * The most variables one statement may bind. The runtime's limit is exactly
 * 100; a statement binding one per id went over it as soon as a caller asked
 * for 100 ids and bound anything else besides.
 */
const MAX_BOUND = 100;

/**
 * How long a session row is kept after it runs out.
 *
 * Not to sign anybody in: an expired session signs in nobody, kept or not
 * (validateSession). It is kept so that the push subscription bound to it is
 * still known as somebody's device for that long, and new mail can tell the
 * device to open the app (push-notify.ts). A session runs out on a device
 * nobody opens the app on (session-life.ts), and one that only ever showed
 * notifications fell silent that day with its switch still on, and nothing
 * anywhere said why. After this the row and its subscription go.
 */
export const LAPSED_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** How often a lapsed device is told about new mail: once a day at most. */
const LAPSED_NOTICE_EVERY_MS = 24 * 60 * 60 * 1000;

/** One push subscription, as a send needs it. */
export interface PushTarget {
	endpoint: string;
	p256dh: string;
	auth: string;
	/** The language its browser last displayed; null when it never said. */
	locale: string | null;
}

function targetOf(row: PushTarget): PushTarget {
	return {
		endpoint: row.endpoint,
		p256dh: row.p256dh,
		auth: row.auth,
		locale: row.locale,
	};
}

/** What createEmail answers for a mailbox being destroyed. */
export const MAILBOX_CLOSED = "Mailbox is closed";

/** A digest of a login's password hash and address; see emailChangeStamp. */
async function credentialStamp(row: {
	email: string;
	password_hash: string;
}): Promise<string> {
	const bytes = new TextEncoder().encode(
		`${row.password_hash}\n${row.email.toLowerCase()}`,
	);
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return [...new Uint8Array(digest)]
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
}

/** `items` in runs of at most `size`. */
function chunksOf<T>(items: readonly T[], size: number): T[][] {
	const out: T[][] = [];
	for (let from = 0; from < items.length; from += size) {
		out.push(items.slice(from, from + size));
	}
	return out;
}

interface AttachmentData {
	id: string;
	email_id: string;
	filename: string;
	mimetype: string;
	size: number;
	content_id?: string | null;
	disposition?: string | null;
}

export class MailboxDO extends DurableObject<Env> {
	declare __DURABLE_OBJECT_BRAND: never;
	#qb: DOQB;
	#isAuthDO: boolean;
	/** The one object keeping the schedule of rechecks; see spam-recheck.ts. */
	#isRecheckDO = false;

	constructor(state: DurableObjectState, env: Env) {
		super(state, env);
		this.#qb = new DOQB(this.ctx.storage.sql);
		// this.#qb.setDebugger(true);

		// Told by its name alone, every time: no mailbox is named this (a
		// mailbox is an address), and code from before it existed would have
		// taken it for a mailbox and given it a mailbox's tables, which is
		// harmless and is not what decides here.
		if (this.ctx.id.equals(env.MAILBOX.idFromName(RECHECK_OBJECT))) {
			this.#isAuthDO = false;
			this.#isRecheckDO = true;
			this.#qb.migrations({ migrations: recheckMigrations }).apply();
			return;
		}

		// Detect if this is the auth singleton
		// We use a marker in storage to identify the auth DO
		const authMarker = this.ctx.storage.sql
			.exec(
				"SELECT name FROM sqlite_master WHERE type='table' AND name='users'",
			)
			.toArray();
		const hasAuthTables = authMarker.length > 0;

		// Check if this is first initialization
		const isFirstInit =
			this.ctx.storage.sql
				.exec(
					"SELECT name FROM sqlite_master WHERE type='table' AND name='migrations'",
				)
				.toArray().length === 0;

		// If first init, check the ID to determine type
		// idFromName creates deterministic IDs, so we check if this ID matches the expected AUTH ID
		if (isFirstInit) {
			// Create a test ID to compare
			const testAuthId = env.MAILBOX.idFromName("AUTH");
			this.#isAuthDO = this.ctx.id.equals(testAuthId);
		} else {
			// On subsequent loads, check if auth tables exist
			this.#isAuthDO = hasAuthTables;
		}

		// Apply appropriate migrations
		if (this.#isAuthDO) {
			this.#qb.migrations({ migrations: authMigrations }).apply();
		} else {
			this.#qb.migrations({ migrations: mailboxMigrations }).apply();
		}
	}

	// Auth helper: generate session token
	#generateToken(): string {
		return crypto.randomUUID();
	}

	/**
	 * Whether anybody has an account yet: what the public settings ask, to say
	 * whether the first registration is open. One row, not the whole table --
	 * that endpoint is answered to anyone, and it used to fetch every login's
	 * address from the object that also holds the sessions and the throttle.
	 */
	async hasUsers(): Promise<boolean> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");
		return (
			this.ctx.storage.sql.exec("SELECT 1 FROM users LIMIT 1").toArray()
				.length > 0
		);
	}

	/**
	 * Sign-in addresses have one spelling: trimmed and lowercased on the way
	 * in, and looked up without case. They used to be stored as typed and
	 * matched exactly, so `Alice@x` could not sign in as `alice@x`, and two
	 * accounts could differ only by case -- while the per-address login limit,
	 * keyed on the lowercased address, was shared between them: a successful
	 * login to the look-alike reset the count of guesses at the real one.
	 */
	#takenBy(email: string, exceptUserId?: string): boolean {
		return (
			this.ctx.storage.sql
				.exec(
					"SELECT 1 FROM users WHERE email = ? COLLATE NOCASE AND id != ?",
					email,
					exceptUserId ?? "",
				)
				.toArray().length > 0
		);
	}

	/*
	 * An address is one person's, whichever kind of address it is.
	 *
	 * A sign-in address is where "forgot password" sends the link, and mail
	 * to an address is filed in the mailbox of that address -- so whoever
	 * holds the mailbox reads the link. A mailbox registered at somebody
	 * else's sign-in address was a way to take their account, root's
	 * included; a login made at somebody else's mailbox handed that mailbox's
	 * holder the login. Each side used to look only at its own table.
	 *
	 * Both tables are in this object, so the question is asked in the same
	 * synchronous step as the write it guards, as #takenBy is. `IS NOT`
	 * rather than `!=`: compared with a login that has no person, `!=` is
	 * NULL and would let every holder through.
	 *
	 * Without case on both sides, so that two spellings are one address, as
	 * they are to sign-in. On the login side that is what holds the rule:
	 * rows from before sign-in addresses were lowercased still carry
	 * capitals, and a reset sent to one is filed in the mailbox of the
	 * lowercased address. A grant with capitals names a mailbox that
	 * receives nothing -- inbound mail is filed by the lowercased recipient
	 * -- so on that side it only keeps the two questions agreeing.
	 */

	/** Whether a person other than this one holds the address as a mailbox, deleted or not. */
	#anotherPersonsMailbox(address: string, personId: string | null): boolean {
		return (
			this.ctx.storage.sql
				.exec(
					"SELECT 1 FROM person_mailboxes WHERE mailbox_id = ? COLLATE NOCASE AND person_id IS NOT ?",
					address.trim().toLowerCase(),
					personId,
				)
				.toArray().length > 0
		);
	}

	/** Whether a login of a person other than this one signs in with the address. */
	#anotherPersonsLogin(address: string, personId: string | null): boolean {
		return (
			this.ctx.storage.sql
				.exec(
					"SELECT 1 FROM users WHERE email = ? COLLATE NOCASE AND person_id IS NOT ?",
					address.trim().toLowerCase(),
					personId,
				)
				.toArray().length > 0
		);
	}

	#personOf(userId: string): string | null {
		const value = this.ctx.storage.sql
			.exec("SELECT person_id FROM users WHERE id = ?", userId)
			.toArray()[0]?.person_id;
		return value === null || value === undefined ? null : String(value);
	}

	/**
	 * Why this login may not be moved to the address, if it may not: another
	 * login has it, or another person holds it as a mailbox. Asked before the
	 * confirmation link goes out, so the link is not mailed into somebody
	 * else's mailbox; confirmEmailChange asks again and has the last word.
	 */
	async addressChangeRefusal(
		userId: string,
		address: string,
	): Promise<"login" | "mailbox" | null> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");
		if (this.#takenBy(address.trim().toLowerCase())) return "login";
		if (this.#anotherPersonsMailbox(address, this.#personOf(userId))) {
			return "mailbox";
		}
		return null;
	}

	/** The account for an address; an exact spelling first, for rows from before. */
	#userRowByEmail(email: string): Record<string, SqlStorageValue> | undefined {
		return this.ctx.storage.sql
			.exec(
				"SELECT * FROM users WHERE email = ? COLLATE NOCASE ORDER BY (email = ?) DESC LIMIT 1",
				email.trim(),
				email.trim(),
			)
			.toArray()[0];
	}

	// Auth operation: register a user
	async register(
		email: string,
		password: string,
		isFirstUser = false,
		personId?: string,
	): Promise<User> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		email = email.trim().toLowerCase();
		const userId = crypto.randomUUID();
		const passwordHash = await hashPassword(password);
		const now = Date.now();
		if (this.#takenBy(email)) {
			throw new Error("UNIQUE constraint failed: users.email");
		}
		// A spare at one's own mailbox is fine; at somebody else's, that
		// somebody would read its reset link.
		if (this.#anotherPersonsMailbox(email, personId ?? null)) {
			throw new Error(ANOTHER_PERSONS_MAILBOX);
		}

		// A login belongs to somebody. Registering makes a new person, because
		// that is what registering is: somebody who was not here before. The
		// other way a login comes into being -- a person adding a second
		// address to sign in with -- joins an existing person and is not this
		// call.
		this.#qb
			.insert({
				tableName: "users",
				data: {
					id: userId,
					email,
					password_hash: passwordHash,
					is_admin: isFirstUser ? 1 : 0,
					person_id: personId ?? `person-${crypto.randomUUID()}`,
					created_at: now,
					updated_at: now,
				},
			})
			.execute();

		return {
			id: userId,
			email,
			isAdmin: isFirstUser,
			createdAt: now,
			updatedAt: now,
		};
	}

	/**
	 * Auth operation: registration from the public form.
	 *
	 * Whether this is the first account, and so root, is decided in the same
	 * step that inserts it, after the only await (hashing). It used to be asked
	 * by the route in one call and acted on in the next, and a Durable Object
	 * runs other requests between them: two registrations sent at once to a new
	 * deployment were both told they were first, so both were marked admin, and
	 * with registration meant to close after the first account, the second got
	 * in anyway.
	 *
	 * `onlyFirst` is that closing: the form is open until somebody has used it.
	 * Returns "closed" when it is not open.
	 */
	async registerFromForm(
		email: string,
		password: string,
		onlyFirst: boolean,
	): Promise<User | "closed"> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		email = email.trim().toLowerCase();
		const countUsers = () =>
			Number(
				this.ctx.storage.sql.exec("SELECT COUNT(*) AS n FROM users").one().n,
			);
		// Asked before the hash as well as after it. The hash is 100,000
		// rounds of PBKDF2 in the object every sign-in waits on, and once root
		// exists a smart-mode form is closed: spent on a refusal, it was work
		// any stranger could order without limit.
		if (onlyFirst && countUsers() > 0) return "closed";
		const passwordHash = await hashPassword(password);

		// And again here, with nothing awaited between this count and the
		// insert, so two registrations at once cannot both be first.
		const count = countUsers();
		if (onlyFirst && count > 0) return "closed";
		if (this.#takenBy(email)) {
			throw new Error("UNIQUE constraint failed: users.email");
		}
		// A new person, so anybody holding the address as a mailbox is
		// somebody else.
		if (this.#anotherPersonsMailbox(email, null)) {
			throw new Error(ANOTHER_PERSONS_MAILBOX);
		}
		const isFirstUser = count === 0;

		const userId = crypto.randomUUID();
		const personId = `person-${crypto.randomUUID()}`;
		const now = Date.now();
		this.#qb
			.insert({
				tableName: "users",
				data: {
					id: userId,
					email,
					password_hash: passwordHash,
					is_admin: isFirstUser ? 1 : 0,
					person_id: personId,
					created_at: now,
					updated_at: now,
				},
			})
			.execute();

		// The first account to register is the root account, and that is the
		// only way one comes into being. Not a method anything else can call:
		// an endpoint that named root, however well guarded, would be
		// "somebody may take the tier above them" on every deployment of this
		// that exists. The IS NULL is there so that nothing, not even a bug in
		// the count above, replaces a root that exists.
		if (isFirstUser) {
			this.ctx.storage.sql.exec(
				"UPDATE app_roles SET root_person_id = ? WHERE id = 1 AND root_person_id IS NULL",
				personId,
			);
		}

		return {
			id: userId,
			email,
			isAdmin: isFirstUser,
			createdAt: now,
			updatedAt: now,
		};
	}

	/**
	 * Auth operation: login.
	 *
	 * `device` is the browser it came from (see loginTake): a failure is
	 * counted on its standing, and a success hands it a new one, here, in
	 * the call that verified the password. Granted by a later call, a
	 * password change landing between the two left browsers that had proved
	 * the old password trusted under the new one -- ten of ten, measured.
	 *
	 * `kind` is what the session is made on, which decides how long it lasts
	 * (session-life.ts). Always written: a session with none is one from
	 * before there were kinds, and only those may still be told theirs.
	 */
	async login(
		email: string,
		password: string,
		device?: DeviceStanding,
		kind: DeviceKind = "computer",
	): Promise<Session | null> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		const user = this.#userRowByEmail(email);
		if (!user) {
			await verifyNothing(password);
			return null;
		}
		const userId = String(user.id);
		const { valid, needsRehash } = await verifyPassword(
			password,
			String(user.password_hash),
		);

		if (!valid) {
			if (device?.trusted) this.#deviceFailed(device.trusted, userId);
			return null;
		}

		// Create session
		const sessionId = this.#generateToken();
		const now = Date.now();
		const expiresAt =
			now +
			(outlastsAMonth(kind, this.#isRootsLogin(userId))
				? PHONE_SESSION_MS
				: COMPUTER_SESSION_MS);

		// What the password was just verified against: the browser's standing
		// is bound to it, not to whatever the row holds by the time it is
		// written.
		const verified = {
			email: String(user.email),
			password_hash: String(user.password_hash),
		};

		// A correct password is the only moment the plaintext is available, so
		// it is also the only moment an account still on the old unsalted
		// SHA-256 can be moved onto PBKDF2. Doing it here means every account
		// upgrades on its own next login, with nobody asked to reset anything.
		if (needsRehash) {
			verified.password_hash = await hashPassword(password);
			this.#qb
				.update({
					tableName: "users",
					data: {
						password_hash: verified.password_hash,
						updated_at: now,
					},
					where: { conditions: "id = ?", params: [userId] },
				})
				.execute();
		}

		// A session is otherwise removed only when it is presented long after
		// it expired, and a browser that was cleared never presents it again
		// -- so the table, and the push rows bound to its sessions, grew for
		// ever. Every sign-in sweeps what has lapsed for longer than a lapsed
		// session is kept (LAPSED_WINDOW_MS). Sweeping at expiry, as this
		// used to, took the subscription of a device whose session had just
		// run out the moment anybody else signed in.
		const lapsedBefore = now - LAPSED_WINDOW_MS;
		this.ctx.storage.sql.exec(
			"DELETE FROM push_subscriptions WHERE session_id IN (SELECT id FROM sessions WHERE expires_at < ?)",
			lapsedBefore,
		);
		this.ctx.storage.sql.exec(
			"DELETE FROM sessions WHERE expires_at < ?",
			lapsedBefore,
		);
		// And the rows from before subscriptions named a session, once their
		// time as lapsed devices is up: they have no session row to be swept
		// through, so they go by the time 10_push_lapsed marked them.
		this.ctx.storage.sql.exec(
			"DELETE FROM push_subscriptions WHERE session_id IS NULL AND lapsed_at < ?",
			lapsedBefore,
		);
		// And any whose session is gone already: one ended on purpose, or a
		// subscribe that arrived after its session was ended. Nothing is
		// delivered to those (pushTargetsForNewMail); this is the tidying.
		this.ctx.storage.sql.exec(
			"DELETE FROM push_subscriptions WHERE session_id IS NOT NULL AND session_id NOT IN (SELECT id FROM sessions)",
		);

		this.#qb
			.insert({
				tableName: "sessions",
				data: {
					id: sessionId,
					user_id: userId,
					expires_at: expiresAt,
					created_at: now,
					device_kind: kind,
				},
			})
			.execute();

		if (device) await this.#grantDevice(userId, device, verified);

		return {
			id: sessionId,
			userId,
			email: String(user.email),
			isAdmin: user.is_admin === 1,
			expiresAt,
		};
	}

	// Auth operation: validate session
	async validateSession(sessionId: string): Promise<Session | null> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		const result = this.#qb
			.select("sessions")
			.fields(["id", "user_id", "expires_at"])
			.where("id = ?", sessionId)
			.one();

		if (!result.results) return null;

		const session = result.results;
		const expiresAt = Number(session.expires_at);

		// An expired session signs in nobody. Its row is kept for a while
		// all the same (LAPSED_WINDOW_MS): the device it belonged to is told
		// to open the app when new mail comes, and deleting the row here --
		// as this used to, on the first request the device made after the
		// lapse -- made that device a stranger with nothing to tell it.
		const now = Date.now();
		if (expiresAt <= now) {
			if (expiresAt < now - LAPSED_WINDOW_MS) {
				this.#qb
					.delete({
						tableName: "sessions",
						where: {
							conditions: "id = ?",
							params: [sessionId],
						},
					})
					.execute();
				// With its session, as signing out does. Left here, nothing
				// found it again: the sign-in sweep reaches push rows through
				// sessions.
				this.ctx.storage.sql.exec(
					"DELETE FROM push_subscriptions WHERE session_id = ?",
					sessionId,
				);
			}
			return null;
		}

		// Get user info
		const userResult = this.#qb
			.select("users")
			.fields(["email", "is_admin"])
			.where("id = ?", String(session.user_id))
			.one();

		if (!userResult.results) return null;

		return {
			id: String(session.id),
			userId: String(session.user_id),
			email: String(userResult.results.email),
			isAdmin: userResult.results.is_admin === 1,
			expiresAt,
		};
	}

	/** Whether this login is one of root's own. */
	#isRootsLogin(userId: string): boolean {
		return (
			this.ctx.storage.sql
				.exec(
					"SELECT 1 FROM users JOIN app_roles ON app_roles.id = 1 AND app_roles.root_person_id = users.person_id WHERE users.id = ?",
					userId,
				)
				.toArray().length > 0
		);
	}

	/**
	 * Auth operation: the app was opened with this session, on what it says.
	 *
	 * Moves a phone's session on to a year from now (session-life.ts), and
	 * answers when it runs out, whether use moves it, and whether this did;
	 * null when it is not a live session. `said` is taken only while the session has no kind.
	 *
	 * Asked for by /auth/me and by nothing else, so a session is kept by the
	 * app being opened and not by, say, a picture in a message. One step with
	 * nothing awaited in it: a session ended while this is on its way is
	 * gone, and is not put back.
	 */
	async keepSession(
		sessionId: string,
		said: DeviceKind | null,
	): Promise<{ expiresAt: number; movesOn: boolean; moved: boolean } | null> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		const now = Date.now();
		const row = this.ctx.storage.sql
			.exec(
				"SELECT user_id, expires_at, device_kind FROM sessions WHERE id = ? AND expires_at > ?",
				sessionId,
				now,
			)
			.toArray()[0];
		if (!row) return null;

		const kind = row.device_kind ?? said;
		if (kind !== row.device_kind) {
			this.ctx.storage.sql.exec(
				"UPDATE sessions SET device_kind = ? WHERE id = ?",
				kind,
				sessionId,
			);
		}
		const held = Number(row.expires_at);
		if (!outlastsAMonth(kind, this.#isRootsLogin(String(row.user_id)))) {
			return { expiresAt: held, movesOn: false, moved: false };
		}
		const kept = now + PHONE_SESSION_MS;
		if (kept - held < KEEP_EVERY_MS) {
			return { expiresAt: held, movesOn: true, moved: false };
		}
		this.ctx.storage.sql.exec(
			"UPDATE sessions SET expires_at = ? WHERE id = ?",
			kept,
			sessionId,
		);
		return { expiresAt: kept, movesOn: true, moved: true };
	}

	/**
	 * Auth operation: logout. Ends the session and its push subscription,
	 * whether it has run out or not: a sign-out that arrives late -- sent
	 * again once a browser that was offline, or behind an Access sign-in that
	 * had lapsed, reaches the Worker again -- is still somebody saying "not
	 * this device any more", and a lapsed session's device would otherwise
	 * go on being told to open the app.
	 */
	async logout(sessionId: string): Promise<boolean> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		this.#qb
			.delete({
				tableName: "sessions",
				where: {
					conditions: "id = ?",
					params: [sessionId],
				},
			})
			.execute();
		this.ctx.storage.sql.exec(
			"DELETE FROM push_subscriptions WHERE session_id = ?",
			sessionId,
		);

		return true;
	}

	/**
	 * Ends every session of a login except `keepSessionId`, and the push
	 * subscriptions they registered.
	 *
	 * The subscriptions go with them because a notification carries the
	 * sender and subject of each new message: a password changed to get rid
	 * of somebody who should not be signed in, that left their browser being
	 * told about every message, had not got rid of them. Rows with no session
	 * (registered before subscriptions recorded one) go too -- nothing says
	 * they are the kept session's.
	 */
	#endSessions(userId: string, keepSessionId: string | null): void {
		// And every browser's standing (login-device.ts): what proved the
		// old password proves nothing now. The browser that made the change,
		// if any, is handed a new one after this, in the same call.
		this.ctx.storage.sql.exec(
			"DELETE FROM login_devices WHERE user_id = ?",
			userId,
		);
		const keep = keepSessionId ?? "";
		this.ctx.storage.sql.exec(
			"DELETE FROM sessions WHERE user_id = ? AND id != ?",
			userId,
			keep,
		);
		this.ctx.storage.sql.exec(
			"DELETE FROM push_subscriptions WHERE user_id = ? AND (session_id IS NULL OR session_id != ?)",
			userId,
			keep,
		);
	}

	/**
	 * Auth operation: take one attempt, or say how long to wait for one.
	 *
	 * Returns 0 and counts the attempt against every rule, or returns the
	 * longest lock in force, in milliseconds, and counts nothing.
	 *
	 * Checking and counting are one call with no await between them, which is
	 * what makes the limit a limit. They used to be two calls with the work in
	 * between -- ask whether a key was locked, verify the password, record the
	 * failure -- and a Durable Object runs other requests while one awaits, so
	 * a thousand guesses sent at once all asked before any had recorded, and
	 * all were verified. Counting up front and handing back what a success
	 * should not have cost (throttleSettle) keeps the count honest under any
	 * concurrency.
	 */
	async throttleTake(rules: ThrottleRule[]): Promise<number> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");
		return this.#throttleTakeNow(rules);
	}

	/**
	 * Auth operation: take a sign-in attempt, deciding first which of the
	 * presented browsers (digests of their `login_device` tokens), if any,
	 * this login trusts -- the rules follow from that (loginThrottleRules).
	 *
	 * Trusted means a row for this login whose stamp is the login's
	 * credentialStamp as it is now, granted within DEVICE_TTL_MS. The stamp
	 * is awaited, so the row is read again after it and compared, as
	 * resetPasswordWithStamp does; from there to the count nothing is
	 * awaited, so the decision and the attempt it is counted on are one
	 * step. Without a cookie nothing is looked up, and the attempt is
	 * counted on the address as it always was.
	 */
	async loginTake(
		email: string,
		ip: string,
		deviceHashes: string[],
	): Promise<{
		retryAfterMs: number;
		rules: ThrottleRule[];
		trusted: string | null;
	}> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		let trusted: { tokenHash: string; userId: string } | undefined;
		const user = deviceHashes.length ? this.#userRowByEmail(email) : undefined;
		if (user) {
			const userId = String(user.id);
			const before = this.#loginCredentials(userId);
			const stamp = before ? await credentialStamp(before) : null;
			const after = this.#loginCredentials(userId);
			if (
				stamp &&
				after &&
				after.email === before?.email &&
				after.password_hash === before?.password_hash
			) {
				for (const tokenHash of deviceHashes.slice(0, MAX_PRESENTED_DEVICES)) {
					const hit = this.ctx.storage.sql
						.exec(
							"SELECT 1 FROM login_devices WHERE token_hash = ? AND user_id = ? AND stamp = ? AND granted_at > ?",
							tokenHash,
							userId,
							stamp,
							Date.now() - DEVICE_TTL_MS,
						)
						.toArray();
					if (hit.length > 0) {
						trusted = { tokenHash, userId };
						break;
					}
				}
			}
		}
		const rules = loginThrottleRules(email, ip, trusted);
		return {
			retryAfterMs: this.#throttleTakeNow(rules),
			rules,
			trusted: trusted?.tokenHash ?? null,
		};
	}

	/**
	 * A browser has just proved the password of this login: it is trusted,
	 * under the token `device.grant`, for the credentials it proved, and the
	 * token it presented, if trusted, is retired. A token is never handed out
	 * twice, so a copy of one stops working at the owner's next sign-in --
	 * which is also what makes the failure cap mean anything, since a
	 * success clears it.
	 *
	 * The stamp is awaited; if the login has moved on meanwhile (a password
	 * changed, an address moved) nothing is granted, because what was proved
	 * is not the login's any more.
	 */
	async #grantDevice(
		userId: string,
		device: DeviceStanding,
		proved: { email: string; password_hash: string },
	): Promise<void> {
		if (device.trusted && device.trusted !== device.grant) {
			this.ctx.storage.sql.exec(
				"DELETE FROM login_devices WHERE token_hash = ? AND user_id = ?",
				device.trusted,
				userId,
			);
		}
		const stamp = await credentialStamp(proved);
		const now = this.#loginCredentials(userId);
		if (
			!now ||
			now.email !== proved.email ||
			now.password_hash !== proved.password_hash
		) {
			return;
		}
		const at = Date.now();
		this.ctx.storage.sql.exec(
			`INSERT INTO login_devices (token_hash, user_id, stamp, failures, granted_at)
             VALUES (?, ?, ?, 0, ?)
             ON CONFLICT(token_hash, user_id) DO UPDATE SET
                 stamp = excluded.stamp,
                 failures = 0,
                 granted_at = excluded.granted_at`,
			device.grant,
			userId,
			stamp,
			at,
		);
		// A browser that was cleared never presents its token again, so the
		// rows would grow for ever; every grant sweeps what has lapsed, as
		// every sign-in sweeps lapsed sessions.
		this.ctx.storage.sql.exec(
			"DELETE FROM login_devices WHERE granted_at <= ?",
			at - DEVICE_TTL_MS,
		);
	}

	/** A wrong password from a trusted browser; see DEVICE_FAILURE_CAP. */
	#deviceFailed(tokenHash: string, userId: string): void {
		this.ctx.storage.sql.exec(
			"UPDATE login_devices SET failures = failures + 1 WHERE token_hash = ? AND user_id = ?",
			tokenHash,
			userId,
		);
		this.ctx.storage.sql.exec(
			"DELETE FROM login_devices WHERE token_hash = ? AND user_id = ? AND failures >= ?",
			tokenHash,
			userId,
			DEVICE_FAILURE_CAP,
		);
	}

	/** throttleTake, for a caller already inside the object. */
	#throttleTakeNow(rules: ThrottleRule[]): number {
		const now = Date.now();
		let longest = 0;
		for (const rule of rules) {
			const row = this.#qb
				.select("auth_throttle")
				.fields(["locked_until"])
				.where("bucket = ?", rule.key)
				.one().results;
			const lockedUntil = Number(row?.locked_until ?? 0);
			if (lockedUntil > now) longest = Math.max(longest, lockedUntil - now);
		}
		if (longest > 0) return longest;

		this.#throttleCount(rules, now);
		return 0;
	}

	/**
	 * Count one attempt against each rule, locking any key that crosses its
	 * limit.
	 *
	 * The window is a fixed one that restarts once it lapses, not a sliding
	 * one. That is deliberately the cheaper approximation: a sliding window
	 * needs a row per attempt, and the worst case here -- an attacker landing
	 * attempts either side of a window boundary -- buys them one extra batch,
	 * not an unbounded rate.
	 */
	#throttleCount(rules: ThrottleRule[], now: number): void {
		for (const rule of rules) {
			const row = this.#qb
				.select("auth_throttle")
				.fields(["failures", "window_started_at", "locked_until"])
				.where("bucket = ?", rule.key)
				.one().results;

			const windowLapsed =
				!row || now - Number(row.window_started_at) >= rule.windowMs;
			const failures = windowLapsed ? 1 : Number(row.failures) + 1;
			const windowStartedAt = windowLapsed
				? now
				: Number(row.window_started_at);
			const lockedUntil =
				failures >= rule.limit
					? now + rule.lockMs
					: (row?.locked_until ?? null);

			this.ctx.storage.sql.exec(
				`INSERT INTO auth_throttle (bucket, failures, window_started_at, locked_until)
                 VALUES (?, ?, ?, ?)
                 ON CONFLICT(bucket) DO UPDATE SET
                     failures = excluded.failures,
                     window_started_at = excluded.window_started_at,
                     locked_until = excluded.locked_until`,
				rule.key,
				failures,
				windowStartedAt,
				lockedUntil,
			);
		}

		// Buckets are created per address and per IP, so without this the table
		// would grow for the lifetime of the mailbox. Anything whose window and
		// lock have both lapsed carries no information.
		this.ctx.storage.sql.exec(
			`DELETE FROM auth_throttle
             WHERE window_started_at < ? AND (locked_until IS NULL OR locked_until < ?)`,
			now - 24 * 60 * 60 * 1000,
			now,
		);
	}

	/**
	 * Auth operation: an attempt taken with throttleTake succeeded; do to each
	 * rule what its `onSuccess` says.
	 *
	 * "reset" forgets the key's failures -- knowing the password clears the
	 * slate for that account. "refund" hands back only the attempt just taken,
	 * which is right for a key shared by many accounts: resetting the per-IP
	 * key on any success let whoever held one working account wipe the count
	 * of their guesses at every other account by logging into their own
	 * between batches. Anything else leaves the count as it stands.
	 */
	async throttleSettle(rules: ThrottleRule[]): Promise<void> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		for (const rule of rules) {
			if (rule.onSuccess === "reset") {
				this.ctx.storage.sql.exec(
					"DELETE FROM auth_throttle WHERE bucket = ?",
					rule.key,
				);
			} else if (rule.onSuccess === "refund") {
				// A lock this key carries was set by the attempt that reached the
				// limit; once that attempt is handed back the key is under it again.
				this.ctx.storage.sql.exec(
					`UPDATE auth_throttle
                     SET failures = MAX(failures - 1, 0),
                         locked_until = CASE WHEN failures - 1 < ? THEN NULL ELSE locked_until END
                     WHERE bucket = ?`,
					rule.limit,
					rule.key,
				);
			}
		}
	}

	/** Every login belonging to one person. */
	async listPersonLoginIds(personId: string): Promise<string[]> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		return this.ctx.storage.sql
			.exec("SELECT id FROM users WHERE person_id = ?", personId)
			.toArray()
			.map((row) => String(row.id));
	}

	/** The same, with the detail a screen needs. Oldest first: not a rank. */
	async listPersonLogins(personId: string): Promise<User[]> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		return this.ctx.storage.sql
			.exec(
				"SELECT id, email, is_admin, created_at, updated_at FROM users WHERE person_id = ? ORDER BY created_at",
				personId,
			)
			.toArray()
			.map((row) => ({
				id: String(row.id),
				email: String(row.email),
				isAdmin: row.is_admin === 1,
				createdAt: Number(row.created_at),
				updatedAt: Number(row.updated_at),
			}));
	}

	/**
	 * Everybody, one entry per person rather than per login.
	 *
	 * What root manages is people. A list of logins showed one person as two
	 * unrelated rows -- with a delete button on each, when deleting a person
	 * is a single act that takes all of it.
	 */
	async listPeople(): Promise<
		Array<{
			personId: string;
			emails: string[];
			logins: { id: string; email: string }[];
			createdAt: number;
		}>
	> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		const rows = this.ctx.storage.sql
			.exec(
				"SELECT id, person_id, email, created_at FROM users ORDER BY created_at",
			)
			.toArray();

		const byPerson = new Map<
			string,
			{
				personId: string;
				emails: string[];
				logins: { id: string; email: string }[];
				createdAt: number;
			}
		>();
		for (const row of rows) {
			const personId = String(row.person_id);
			const login = { id: String(row.id), email: String(row.email) };
			const entry = byPerson.get(personId);
			if (entry) {
				entry.emails.push(login.email);
				entry.logins.push(login);
			} else
				byPerson.set(personId, {
					personId,
					emails: [login.email],
					logins: [login],
					createdAt: Number(row.created_at),
				});
		}
		return Array.from(byPerson.values());
	}

	// Auth operation: get user by email
	async getUserByEmail(email: string): Promise<User | null> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		const user = this.#userRowByEmail(email);
		if (!user) return null;
		return {
			id: String(user.id),
			email: String(user.email),
			isAdmin: user.is_admin === 1,
			createdAt: Number(user.created_at),
			updatedAt: Number(user.updated_at),
		};
	}

	/**
	 * Auth operation: change a password, having proved the current one.
	 *
	 * Every other session belonging to the user is dropped. If the reason for
	 * changing the password is that somebody else knows it, leaving the
	 * session they are already holding alive would defeat the change.
	 */
	async changePassword(
		userId: string,
		currentPassword: string,
		newPassword: string,
		keepSessionId: string,
		grantDevice?: string,
	): Promise<boolean> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		const row = this.#loginCredentials(userId);
		if (!row) return false;

		const { valid } = await verifyPassword(currentPassword, row.password_hash);
		if (!valid) return false;

		const passwordHash = await hashPassword(newPassword);
		this.#qb
			.update({
				tableName: "users",
				data: {
					password_hash: passwordHash,
					updated_at: Date.now(),
				},
				where: { conditions: "id = ?", params: [userId] },
			})
			.execute();

		this.#endSessions(userId, keepSessionId);
		// The browser that changed it has just proved both passwords; it
		// keeps a standing under the new one, granted in this call so that
		// nothing can land between the change and the grant.
		if (grantDevice) {
			await this.#grantDevice(
				userId,
				{ trusted: null, grant: grantDevice },
				{ email: row.email, password_hash: passwordHash },
			);
		}
		return true;
	}

	/** Auth operation: check a user's password without issuing a session. */
	async verifyUserPassword(userId: string, password: string): Promise<boolean> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		const row = this.#qb
			.select("users")
			.fields(["password_hash"])
			.where("id = ?", userId)
			.one().results;
		if (!row) return false;
		return (await verifyPassword(password, String(row.password_hash))).valid;
	}

	/**
	 * What an address-change link is bound to: this login's password and
	 * address as they are now, digested so the token file in R2 does not
	 * carry the password hash itself.
	 *
	 * The link used to be a bare token, good for an hour whatever happened
	 * meanwhile. Somebody holding the password could ask for a change to an
	 * address of their own, and the owner changing or resetting the password
	 * did nothing to it -- the link went on to move the owner's login to the
	 * other address, and "forgot password" there handed over the account. A
	 * link bound to the password dies with it; bound to the address as well,
	 * an older link cannot put back an address a newer one moved away from.
	 */
	async emailChangeStamp(userId: string): Promise<string | null> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");
		const row = this.#loginCredentials(userId);
		return row ? await credentialStamp(row) : null;
	}

	/**
	 * What a reset link for this login, mailed to `to`, is bound to -- or why
	 * none may be made: the login is gone, it no longer signs in with `to`
	 * (or its password changed) since it was looked up, or somebody else
	 * holds `to` as a mailbox.
	 *
	 * The last is for collisions from before the rules at creation, which
	 * keep a new one from arising: mail to an address is filed in the
	 * mailbox of that address, so a link sent there is handed to its holder.
	 *
	 * One step, and bound to `to` itself. It was two calls -- "somebody
	 * else's mailbox?", then the stamp -- and between them the owner could
	 * confirm a move off `to`, which freed it for anybody to make a mailbox
	 * of, while the stamp then taken was of the new address and so went on
	 * matching: the link reached that mailbox and reset the owner's
	 * password. Now a move after this makes the link stale, and while `to`
	 * is the login's address nobody else can make it a mailbox.
	 */
	async passwordResetStamp(
		userId: string,
		to: string,
	): Promise<{ stamp: string } | { refused: "gone" | "moved" | "mailbox" }> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");
		const before = this.#loginCredentials(userId);
		if (!before) return { refused: "gone" };
		const stamp = await credentialStamp(before);
		// Read again after the await: from here to the answer is one step.
		const after = this.#loginCredentials(userId);
		if (!after) return { refused: "gone" };
		if (
			after.email !== before.email ||
			after.password_hash !== before.password_hash ||
			after.email.toLowerCase() !== to.trim().toLowerCase()
		) {
			return { refused: "moved" };
		}
		if (this.#anotherPersonsMailbox(to, this.#personOf(userId))) {
			return { refused: "mailbox" };
		}
		return { stamp };
	}

	/**
	 * Auth operation: move a login to the address its confirmation link
	 * names, if the login is still as it was when the link was issued.
	 *
	 * The digest is awaited, so the row is read again after it and compared:
	 * a password changed while this waited is refused here, and the check and
	 * the write that follows it are one synchronous step.
	 */
	async confirmEmailChange(
		userId: string,
		newEmail: string,
		stamp: string,
	): Promise<"changed" | "stale" | "taken" | "held"> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		const before = this.#loginCredentials(userId);
		if (!before) return "stale";
		const current = await credentialStamp(before);
		const after = this.#loginCredentials(userId);
		if (
			!after ||
			after.email !== before.email ||
			after.password_hash !== before.password_hash ||
			current !== stamp
		) {
			return "stale";
		}

		newEmail = newEmail.trim().toLowerCase();
		if (this.#takenBy(newEmail, userId)) return "taken";
		// Here as well as when the link was asked for: somebody may have
		// registered the address as a mailbox while the link was out.
		if (this.#anotherPersonsMailbox(newEmail, this.#personOf(userId))) {
			return "held";
		}
		try {
			this.ctx.storage.sql.exec(
				"UPDATE users SET email = ?, updated_at = ? WHERE id = ?",
				newEmail,
				Date.now(),
				userId,
			);
		} catch (e) {
			if (String(e).includes("UNIQUE")) return "taken";
			throw e;
		}
		// Every browser's standing goes with the old address (login-device.ts).
		// The stamp alone does not end it: a login moved away and back has its
		// old stamp again, and the browsers trusted before the first move were
		// trusted again without signing in.
		this.ctx.storage.sql.exec(
			"DELETE FROM login_devices WHERE user_id = ?",
			userId,
		);
		return "changed";
	}

	#loginCredentials(
		userId: string,
	): { email: string; password_hash: string } | null {
		const row = this.ctx.storage.sql
			.exec("SELECT email, password_hash FROM users WHERE id = ?", userId)
			.toArray()[0];
		return row
			? { email: String(row.email), password_hash: String(row.password_hash) }
			: null;
	}

	/*
	 * `setUserAdmin` used to sit here: grant or withdraw the `is_admin` flag,
	 * refusing to remove the last administrator so that nobody could lock the
	 * deployment out of its own administration.
	 *
	 * It is gone because the flag no longer decides anything. Who may reach a
	 * mailbox is whether their person holds it, and who may reach root's
	 * screen is the role in `app_roles` -- neither reads this column, and no
	 * route has called this since the screen that did was removed. What was
	 * left was a method that could still write a flag, carrying a guarantee
	 * ("never the last one") about a rule that no longer exists. The column
	 * itself stays: `register` still writes it and the login response still
	 * carries it, and dropping a column from a live deployment's users is a
	 * migration with nothing to gain. `legacy-admin-flag.test.ts` holds the
	 * part that matters -- that having it on buys nothing.
	 */

	/** The person holding the root role, or null when there is none yet. */
	async getRootPersonId(): Promise<string | null> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		const row = this.ctx.storage.sql
			.exec("SELECT root_person_id FROM app_roles WHERE id = 1")
			.toArray()[0];
		const value = row?.root_person_id;
		return value === null || value === undefined ? null : String(value);
	}

	/*
	 * There is deliberately no way to hand the role to somebody else.
	 *
	 * There used to be, as the handover and recovery path at once. It has to
	 * go: this is software somebody sells, and root's whole job is making and
	 * unmaking the accounts of the people who pay for it. A button that hands
	 * that to one of them is a button nobody wants to own, however carefully
	 * it is guarded, and its mere presence is the thing that is wrong.
	 *
	 * What replaces it is that the role is now held by a person rather than
	 * by one login. Losing the address you sign in with does not lose the
	 * role, because you add a second login the same way anybody else does.
	 * Recovery stops needing a way out of the hierarchy. Losing every login
	 * of the root person leaves the Cloudflare account, which is the line
	 * every other guarantee here is drawn on.
	 */

	/**
	 * Grants access; nothing happens if the person already holds it.
	 *
	 * A plain insert used to throw on the primary key, which made "assign this
	 * mailbox" a request that succeeded the first time and returned a 500 the
	 * second -- and there is no way for a caller to know which it is without
	 * reading the grants first. Assigning a mailbox to somebody who already
	 * has it is not an error; it is the same sentence said twice.
	 *
	 * Not at another person's sign-in address, though, which it answers with
	 * false: the holder would read that person's reset link. The legacy
	 * backfill is what calls this, and it hands over every unheld mailbox in
	 * the bucket without asking whose address each one is.
	 */
	async giveMailboxToPerson(
		personId: string,
		mailboxId: string,
	): Promise<boolean> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");
		if (this.#anotherPersonsLogin(mailboxId, personId)) return false;

		this.ctx.storage.sql.exec(
			"INSERT OR IGNORE INTO person_mailboxes (person_id, mailbox_id) VALUES (?, ?)",
			personId,
			mailboxId,
		);
		return true;
	}

	/**
	 * Claims an address for the person of a login, unless another person
	 * holds it. One step, so two people creating the same new address at once
	 * cannot both end up holding it: the route's own checks come several
	 * awaits earlier, and the grant table allows any number of holders.
	 *
	 * Nor at another person's sign-in address, unless the address is this
	 * person's already: a grant outlives the mailbox's deletion and keeps
	 * the address its holder's, and a collision from before this rule must
	 * not cost the holder their own mail and archives. The reset link that
	 * collision would carry is held back where it is sent.
	 */
	async claimMailboxForPersonOf(
		userId: string,
		mailboxId: string,
	): Promise<boolean> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");
		const personId = this.#personOf(userId);
		if (!personId) return false;
		const others = this.ctx.storage.sql
			.exec(
				"SELECT 1 FROM person_mailboxes WHERE mailbox_id = ? AND person_id != ?",
				mailboxId,
				personId,
			)
			.toArray();
		if (others.length > 0) return false;
		const theirsAlready =
			this.ctx.storage.sql
				.exec(
					"SELECT 1 FROM person_mailboxes WHERE mailbox_id = ? AND person_id = ?",
					mailboxId,
					personId,
				)
				.toArray().length > 0;
		if (!theirsAlready && this.#anotherPersonsLogin(mailboxId, personId)) {
			return false;
		}
		this.ctx.storage.sql.exec(
			"INSERT OR IGNORE INTO person_mailboxes (person_id, mailbox_id) VALUES (?, ?)",
			personId,
			mailboxId,
		);
		return true;
	}

	/**
	 * Removes a person from this side: every login they sign in with, every
	 * session, every push subscription, and their claim on their mailboxes.
	 *
	 * It returns the mailboxes so the caller can destroy them. Root deleting
	 * somebody means all of it -- the mail, the archives, the lot -- and the
	 * mail does not live here; see DeleteAccount for the rest of it.
	 *
	 * This used to keep the mailboxes, on the reasoning that mail outlives
	 * whoever read it. That is true between colleagues and false here: root
	 * is the person running the deployment and the people below are its
	 * customers, and "delete this customer" that leaves their mail sitting in
	 * the bucket has not deleted the customer. Half a deletion is worse than
	 * either whole: the data is still there, still costing, still readable
	 * from the Cloudflare account, and nothing on any screen says so.
	 *
	 * Root itself cannot be deleted. There is no one above it to put it back.
	 */
	async deletePerson(personId: string): Promise<{
		status: "ok" | "not-found" | "is-root";
		mailboxIds: string[];
	}> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		const logins = await this.listPersonLoginIds(personId);
		if (logins.length === 0) return { status: "not-found", mailboxIds: [] };
		if (personId === (await this.getRootPersonId())) {
			return { status: "is-root", mailboxIds: [] };
		}

		// Only the mailboxes nobody else holds go with them. Grants from before
		// the claim was atomic, and the legacy backfill, can name one mailbox
		// for two people; destroying it here took the other person's mail.
		const mailboxIds = this.ctx.storage.sql
			.exec(
				`SELECT mine.mailbox_id AS id
				   FROM person_mailboxes mine
				  WHERE mine.person_id = ?
				    AND NOT EXISTS (
				        SELECT 1 FROM person_mailboxes other
				         WHERE other.mailbox_id = mine.mailbox_id
				           AND other.person_id != mine.person_id)`,
				personId,
			)
			.toArray()
			.map((row) => String(row.id));

		for (const userId of logins) {
			this.ctx.storage.sql.exec(
				"DELETE FROM login_devices WHERE user_id = ?",
				userId,
			);
			this.ctx.storage.sql.exec(
				"DELETE FROM sessions WHERE user_id = ?",
				userId,
			);
			this.ctx.storage.sql.exec(
				"DELETE FROM push_subscriptions WHERE user_id = ?",
				userId,
			);
		}
		this.ctx.storage.sql.exec(
			"DELETE FROM person_mailboxes WHERE person_id = ?",
			personId,
		);
		this.ctx.storage.sql.exec(
			"DELETE FROM users WHERE person_id = ?",
			personId,
		);
		return { status: "ok", mailboxIds };
	}

	/**
	 * Removes one login, leaving the person and their mailboxes alone.
	 *
	 * This is how somebody replaces a spare: the addresses they sign in with
	 * are theirs to change. It refuses the last one, because a person with no
	 * way in is a person nobody can reach or delete.
	 */
	async deleteLogin(
		userId: string,
	): Promise<"ok" | "not-found" | "last-login"> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		const personId = await this.getPersonId(userId);
		if (!personId) return "not-found";
		if ((await this.listPersonLoginIds(personId)).length <= 1) {
			return "last-login";
		}

		this.ctx.storage.sql.exec(
			"DELETE FROM login_devices WHERE user_id = ?",
			userId,
		);
		this.ctx.storage.sql.exec("DELETE FROM sessions WHERE user_id = ?", userId);
		this.ctx.storage.sql.exec(
			"DELETE FROM push_subscriptions WHERE user_id = ?",
			userId,
		);
		this.ctx.storage.sql.exec("DELETE FROM users WHERE id = ?", userId);
		return "ok";
	}

	/**
	 * Sets an account's password without asking for the old one.
	 *
	 * Two callers: root, for whom it is what makes an in-system address usable
	 * as a login (a person whose recovery mail arrives in a mailbox they
	 * cannot open until they log in is otherwise locked out for good), and
	 * the emailed reset link, which has already proved who is asking.
	 *
	 * Every session of that account is dropped, with its push subscriptions. A password reset that leaves
	 * the old sessions alive resets nothing -- whoever prompted the reset
	 * keeps the access they already had.
	 */
	/**
	 * Auth operation: set the password a reset link was issued for, if the
	 * login is still as it was when the link went out.
	 *
	 * The link used to be a bare token: a password changed meanwhile, or the
	 * address moved, left it working for the rest of its hour, and two uses
	 * at once both got through (the route read the token, then deleted it).
	 * Bound to the stamp, the first use changes the password and with it the
	 * stamp, so the second is refused here -- the row is read again after
	 * every await and compared, and that check and the write are one step.
	 */
	async resetPasswordWithStamp(
		userId: string,
		password: string,
		stamp: string,
		grantDevice?: string,
	): Promise<"ok" | "stale"> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		const before = this.#loginCredentials(userId);
		if (!before) return "stale";
		const current = await credentialStamp(before);
		const hashed = await hashPassword(password);
		const after = this.#loginCredentials(userId);
		if (
			!after ||
			after.email !== before.email ||
			after.password_hash !== before.password_hash ||
			current !== stamp
		) {
			return "stale";
		}
		this.ctx.storage.sql.exec(
			"UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
			hashed,
			Date.now(),
			userId,
		);
		this.#endSessions(userId, null);
		// The browser that finished the reset has just shown it can read the
		// mail the link went to -- the one place the owner is known to be
		// (OWASP hands out a device cookie at a reset link for that reason).
		if (grantDevice) {
			await this.#grantDevice(
				userId,
				{ trusted: null, grant: grantDevice },
				{ email: after.email, password_hash: hashed },
			);
		}
		return "ok";
	}

	async setUserPassword(
		userId: string,
		password: string,
	): Promise<"ok" | "not-found"> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		const user = this.#qb
			.select<{ id: string }>("users")
			.fields(["id"])
			.where("id = ?", userId)
			.one().results;
		if (!user) return "not-found";

		this.ctx.storage.sql.exec(
			"UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
			await hashPassword(password),
			Date.now(),
			userId,
		);
		this.#endSessions(userId, null);
		return "ok";
	}

	/** Which person a login belongs to, or null if the login is gone. */
	async getPersonId(userId: string): Promise<string | null> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");
		return this.#personOf(userId);
	}

	/** The mailboxes a person holds. */
	async listPersonMailboxes(personId: string): Promise<string[]> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		return this.ctx.storage.sql
			.exec(
				"SELECT mailbox_id FROM person_mailboxes WHERE person_id = ?",
				personId,
			)
			.toArray()
			.map((row) => String(row.mailbox_id));
	}

	/**
	 * Every mailbox that somebody already holds, whoever that is.
	 *
	 * Asked by the legacy backfill, which repairs mailboxes that have no owner
	 * at all. Without this it could not tell the two apart, and a re-run handed
	 * the old person mailboxes other people had registered since.
	 */
	async listOwnedMailboxIds(): Promise<string[]> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		return this.ctx.storage.sql
			.exec("SELECT DISTINCT mailbox_id FROM person_mailboxes")
			.toArray()
			.map((row) => String(row.mailbox_id));
	}

	/**
	 * The mailboxes reachable from one login: the ones its person holds.
	 *
	 * This is what replaces "an administrator sees everything". A second
	 * login is not handed the estate; it reaches what its person already
	 * holds, which is the entire point of having a second one. Two different
	 * people share nothing, which a flag could not express.
	 */
	async getPersonMailboxes(userId: string): Promise<string[]> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		const personId = await this.getPersonId(userId);
		// A login with no person holds nothing. Answering "every mailbox
		// whose person is also unset" would put strangers together, which is
		// the failure this whole arrangement exists to prevent.
		if (!personId) return [];
		return this.listPersonMailboxes(personId);
	}

	/**
	 * Who to notify about mail arriving in a mailbox: every login of the
	 * person who holds it.
	 *
	 * It used to be "every administrator, plus anyone granted access", so a
	 * second person made an administrator was pushed notifications about the
	 * first person's mail -- the subject line of it, on their phone.
	 */
	async getUserIdsForMailbox(mailboxId: string): Promise<string[]> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		return this.ctx.storage.sql
			.exec(
				`SELECT u.id AS id
                 FROM users u
                 JOIN person_mailboxes pm ON pm.person_id = u.person_id
                 WHERE pm.mailbox_id = ?`,
				mailboxId,
			)
			.toArray()
			.map((row) => String(row.id));
	}

	/**
	 * Push operation: save a subscription (upsert by endpoint), bound to the
	 * session that registered it. It is told about new mail while that
	 * session lives, and only to open the app for a while after it runs out;
	 * see pushTargetsForNewMail.
	 *
	 * Deleted and inserted rather than updated, so a device that comes back
	 * starts afresh: no day's notice counted against it.
	 */
	async savePushSubscription(
		userId: string,
		sessionId: string,
		endpoint: string,
		keys: { p256dh: string; auth: string },
		locale: string | null = null,
	): Promise<void> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		this.#qb
			.delete({
				tableName: "push_subscriptions",
				where: { conditions: "endpoint = ?", params: [endpoint] },
			})
			.execute();

		this.#qb
			.insert({
				tableName: "push_subscriptions",
				data: {
					id: crypto.randomUUID(),
					user_id: userId,
					session_id: sessionId,
					endpoint,
					p256dh: keys.p256dh,
					auth: keys.auth,
					locale,
					created_at: Date.now(),
				},
			})
			.execute();
	}

	/**
	 * Push operation: forget an endpoint the push service says is gone (404 or
	 * 410), whoever registered it. The service is the authority on that, and
	 * nobody asks on the login's behalf.
	 */
	async forgetGonePushEndpoint(endpoint: string): Promise<void> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		this.ctx.storage.sql.exec(
			"DELETE FROM push_subscriptions WHERE endpoint = ?",
			endpoint,
		);
	}

	// Push operation: remove one of this login's subscriptions by endpoint
	async removePushSubscription(
		userId: string,
		endpoint: string,
	): Promise<void> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		this.#qb
			.delete({
				tableName: "push_subscriptions",
				where: {
					conditions: "endpoint = ? AND user_id = ?",
					params: [endpoint, userId],
				},
			})
			.execute();
	}

	/**
	 * Push operation: who to tell about a new message, and how.
	 *
	 * `live` are the devices whose session is still good: they are told the
	 * sender and subject. `lapsed` are those whose session ran out within
	 * LAPSED_WINDOW_MS and that have not been reminded in the last day: they
	 * are told only to open the app, and are marked reminded here, in the
	 * same call that picks them -- two messages arriving together send one
	 * reminder, since nothing else runs in the object between the two.
	 *
	 * A row whose session row is gone is neither. Ending a session on
	 * purpose deletes the row too, so such a row is a subscribe that landed
	 * after its session was ended, and is nobody's device any more. A row
	 * naming no session at all, from before subscriptions named one, is
	 * lapsed from the time 10_push_lapsed marked it (`lapsed_at`).
	 *
	 * This used to deliver to every live session and to rows naming no
	 * session, and to nothing whose session had run out -- which is how a
	 * phone that only ever showed notifications went silent thirty days
	 * after its sign-in, switch on, with nothing to say so.
	 */
	async pushTargetsForNewMail(userIds: string[]): Promise<{
		live: PushTarget[];
		lapsed: PushTarget[];
		/** What the lapsed were marked with; see lapsedNoticesNotSent. */
		noticeAt: number;
	}> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");
		const now = Date.now();
		const rows = this.#pushRows(userIds, now - LAPSED_WINDOW_MS);
		const live = rows.filter(
			(row) => row.expiresAt !== null && row.expiresAt > now,
		);
		const lapsed = rows.filter(
			(row) =>
				(row.expiresAt === null || row.expiresAt <= now) &&
				(row.noticeAt === null || row.noticeAt <= now - LAPSED_NOTICE_EVERY_MS),
		);
		// One variable goes on the time, so a run holds one id fewer.
		for (const chunk of chunksOf(lapsed, MAX_BOUND - 1)) {
			this.ctx.storage.sql.exec(
				`UPDATE push_subscriptions SET notice_at = ?
                  WHERE id IN (${chunk.map(() => "?").join(", ")})`,
				now,
				...chunk.map((row) => row.id),
			);
		}
		return {
			live: live.map(targetOf),
			lapsed: lapsed.map(targetOf),
			noticeAt: now,
		};
	}

	/**
	 * Push operation: gives back the day's notice to the lapsed devices whose
	 * push service did not take it, so the next message tries again. Marked
	 * before the send, as it has to be (pushTargetsForNewMail), a refusal or
	 * a timeout left the device the notice was for told nothing for a day.
	 *
	 * Only rows still carrying the mark of that send: a device that has come
	 * back since was saved afresh, and another send's mark is its own.
	 */
	async lapsedNoticesNotSent(
		endpoints: string[],
		noticeAt: number,
	): Promise<void> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");
		// One variable goes on the time, so a run holds one endpoint fewer.
		for (const chunk of chunksOf(endpoints, MAX_BOUND - 1)) {
			this.ctx.storage.sql.exec(
				`UPDATE push_subscriptions SET notice_at = NULL
                  WHERE notice_at = ?
                    AND endpoint IN (${chunk.map(() => "?").join(", ")})`,
				noticeAt,
				...chunk,
			);
		}
	}

	/**
	 * Push operation: the devices whose session is still good. A dismissal
	 * goes only to these: a device that has just come back may never have
	 * shown the message, and a push that shows nothing is what a browser
	 * withdraws a subscription over.
	 */
	async livePushTargets(userIds: string[]): Promise<PushTarget[]> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");
		const now = Date.now();
		return this.#pushRows(userIds, now)
			.filter((row) => row.expiresAt !== null)
			.map(targetOf);
	}

	/**
	 * The subscriptions of these logins whose session expires after `after`,
	 * and those naming no session that 10_push_lapsed marked lapsed after it.
	 *
	 * The second kind has no session to expire, so its `expiresAt` is null:
	 * lapsed, never live, whatever the clock. The mark is SQLite's clock and
	 * `now` the Worker's, which may be a moment behind it.
	 *
	 * A row whose session row is gone is neither: the join finds no time for
	 * it, and it names a session, so it is not one of the second kind.
	 */
	#pushRows(userIds: string[], after: number) {
		// Two variables go on the time, so a run holds two ids fewer.
		return chunksOf(userIds, MAX_BOUND - 2).flatMap((chunk) =>
			this.ctx.storage.sql
				.exec(
					`SELECT p.id, p.endpoint, p.p256dh, p.auth, p.locale, p.notice_at,
                            s.expires_at
                       FROM push_subscriptions p
                  LEFT JOIN sessions s ON s.id = p.session_id
                      WHERE p.user_id IN (${chunk.map(() => "?").join(", ")})
                        AND (s.expires_at > ?
                             OR (p.session_id IS NULL AND p.lapsed_at > ?))`,
					...chunk,
					after,
					after,
				)
				.toArray()
				.map((row) => ({
					id: String(row.id),
					endpoint: String(row.endpoint),
					p256dh: String(row.p256dh),
					auth: String(row.auth),
					locale: row.locale === null ? null : String(row.locale),
					noticeAt: row.notice_at === null ? null : Number(row.notice_at),
					expiresAt: row.expires_at === null ? null : Number(row.expires_at),
				})),
		);
	}

	/**
	 * A folder can be given either way round -- "inbox" is the row's id and
	 * "Inbox" its display name -- so it has to be looked up rather than compared
	 * to folder_id directly. Returns undefined when no such folder exists.
	 *
	 * This runs as its own query instead of being handed to where() as a
	 * subquery: workers-qb only accepts an async SelectBuilder as a parameter,
	 * and a Durable Object's builder is the synchronous one, so the subquery
	 * form stopped type-checking at workers-qb 1.15. Splitting it costs nothing
	 * here -- it is a lookup on a five-row table in the same SQLite instance.
	 */
	/**
	 * A folder by its id, or failing that by its name. Both were matched at
	 * once and the first row taken, and names are unique only as typed: a
	 * folder of one's own called "inbox" (the built-in one is "Inbox") was
	 * what "inbox" found, and the inbox listed that folder's mail.
	 */
	#resolveFolderId(folder: string): string | undefined {
		const resolved = this.ctx.storage.sql
			.exec<{ id: string }>(
				"SELECT id FROM folders WHERE id = ? OR name = ? ORDER BY (id = ?) DESC LIMIT 1",
				folder,
				folder,
				folder,
			)
			.toArray();
		return resolved[0]?.id;
	}

	async getEmails(options: GetEmailsOptions = {}) {
		const {
			folder,
			page = 1,
			limit = 25,
			sortColumn: rawSortColumn = "date",
			sortDirection: rawSortDirection = "DESC",
		} = options;
		// Checked here as the column is, not left to the route's schema: it
		// goes into the SQL as text, and this method is reachable from more
		// than one route.
		const sortDirection = rawSortDirection === "ASC" ? "ASC" : "DESC";

		const sortColumn: SortColumn = ALLOWED_SORT_COLUMNS.includes(
			rawSortColumn as SortColumn,
		)
			? rawSortColumn
			: "date";

		let query = this.#qb
			.select<EmailData>("emails")
			.fields([
				"id",
				"subject",
				"sender",
				"recipient",
				"date",
				"read",
				"starred",
				"in_reply_to",
				"email_references",
				"thread_id",
				"folder_id",
				"replied_at",
				"forwarded_at",
			]);

		const folderId = folder ? this.#resolveFolderId(folder) : undefined;
		if (folder && !folderId) return [];
		if (folderId) query = query.where("folder_id = ?", folderId);

		const offset = (page - 1) * limit;
		query = query
			.orderBy(`${sortColumn} ${sortDirection}`)
			.limit(limit)
			.offset(offset);

		const result = query.execute();

		return (
			result.results?.map((email) => ({
				...email,
				read: !!email.read,
				starred: !!email.starred,
			})) ?? []
		);
	}

	async getEmail(id: string) {
		const email = this.#qb
			.select("emails")
			.fields(["*"])
			.where("id = ?", id)
			.one();

		if (!email.results) {
			return null;
		}

		const attachments = this.#qb
			.select("attachments")
			.fields(["*"])
			.where("email_id = ?", id)
			.execute();

		return {
			...email.results,
			read: !!email.results.read,
			starred: !!email.results.starred,
			attachments: attachments.results || [],
		};
	}

	/**
	 * The same rows as `getEmail`, for many ids at once.
	 *
	 * The nightly backup used to ask for one message at a time. That is one
	 * round trip to this object per message, and on the live mailbox -- 1557
	 * messages -- it meant over 1500 of them inside a single invocation, on top
	 * of one R2 read per message for the raw source. The invocation stopped
	 * finishing: the maintenance record for 2026-09-04 has a `startedAt` and
	 * nothing else, which is what it looks like when the runtime cuts a run off
	 * inside the backup pass rather than the pass throwing.
	 *
	 * Two queries here regardless of how many ids are asked for, so a page of a
	 * hundred costs two instead of a hundred.
	 *
	 * Returned in the order the ids were given, not the order SQLite chose:
	 * the caller is writing an mbox in date order, and `IN (...)` makes no
	 * promise about either. Ids with no row are skipped, as `getEmail`
	 * returning null was skipped before.
	 */
	async getEmailsByIds(ids: string[]): Promise<
		(Record<string, unknown> & {
			read: boolean;
			starred: boolean;
			attachments: Record<string, unknown>[];
		})[]
	> {
		if (ids.length === 0) return [];

		const emails: Record<string, SqlStorageValue>[] = [];
		const attachments: Record<string, SqlStorageValue>[] = [];
		for (const chunk of chunksOf(ids, MAX_BOUND)) {
			const placeholders = chunk.map(() => "?").join(",");
			emails.push(
				...this.ctx.storage.sql
					.exec(`SELECT * FROM emails WHERE id IN (${placeholders})`, ...chunk)
					.toArray(),
			);
			attachments.push(
				...this.ctx.storage.sql
					.exec(
						`SELECT * FROM attachments WHERE email_id IN (${placeholders})`,
						...chunk,
					)
					.toArray(),
			);
		}

		const byEmail = new Map<string, Record<string, unknown>[]>();
		for (const row of attachments) {
			const key = String(row.email_id);
			const held = byEmail.get(key);
			if (held) held.push(row);
			else byEmail.set(key, [row]);
		}

		const rows = new Map(emails.map((row) => [String(row.id), row]));
		return ids
			.map((id) => rows.get(id))
			.filter((row) => row !== undefined)
			.map((row) => ({
				...row,
				read: !!row.read,
				starred: !!row.starred,
				attachments: byEmail.get(String(row.id)) ?? [],
			}));
	}

	async updateEmail(
		id: string,
		{ read, starred }: { read?: boolean; starred?: boolean },
	) {
		const data: { read?: number; starred?: number } = {};
		if (read !== undefined) {
			data.read = read ? 1 : 0;
		}
		if (starred !== undefined) {
			data.starred = starred ? 1 : 0;
		}

		if (Object.keys(data).length === 0) {
			return this.getEmail(id);
		}

		this.#qb
			.update({
				tableName: "emails",
				data,
				where: {
					conditions: "id = ?",
					params: [id],
				},
			})
			.execute();

		return this.getEmail(id);
	}

	async updateDraftContent(
		id: string,
		{
			subject,
			sender,
			recipient,
			cc,
			bcc,
			body,
			draft_reply_to,
		}: {
			subject: string;
			sender: string;
			recipient: string;
			cc: string | null;
			bcc: string | null;
			body: string;
			draft_reply_to?: string | null;
		},
	) {
		this.#qb
			.update({
				tableName: "emails",
				data: {
					subject,
					sender,
					recipient,
					cc,
					bcc,
					body,
					date: new Date().toISOString(),
					// Kept as it was unless the save says otherwise.
					...(draft_reply_to !== undefined ? { draft_reply_to } : {}),
				},
				where: {
					conditions: "id = ? AND folder_id = 'draft'",
					params: [id],
				},
			})
			.execute();

		// Null when that wrote nothing: the draft was sent or deleted after
		// the route looked, and the save must not be reported as made. Read
		// in the same turn as the write, so nothing can move it in between.
		const email = await this.getEmail(id);
		const folder = (email as { folder_id?: unknown } | null)?.folder_id;
		return folder === "draft" ? email : null;
	}

	/**
	 * Removes a message and returns its attachment rows, for the caller to
	 * remove the objects they name.
	 *
	 * `onlyIn` makes the removal conditional on the folder, and answers null
	 * when the message is not there. The spam purge lists its messages first
	 * and deletes them one call at a time; a message rescued from spam in
	 * between used to be deleted from the inbox all the same.
	 */
	async deleteEmail(id: string, onlyIn?: string) {
		if (onlyIn !== undefined) {
			const here = this.ctx.storage.sql
				.exec("SELECT 1 FROM emails WHERE id = ? AND folder_id = ?", id, onlyIn)
				.toArray();
			if (here.length === 0) return null;
		}
		const attachments = this.#qb
			.select("attachments")
			.fields(["id", "filename"])
			.where("email_id = ?", id)
			.execute();

		this.#qb
			.delete({
				tableName: "emails",
				where: {
					conditions: "id = ?",
					params: [id],
				},
			})
			.execute();

		return attachments.results || [];
	}

	/**
	 * Deletes, of the given messages, those still in `folder`, in one call,
	 * and says which went and what they had attached -- the R2 keys the caller
	 * then deletes. A message that has left the folder since the caller looked
	 * is kept, as `deleteEmail(id, folder)` keeps it.
	 *
	 * The spam purge made one call per message and deleted every object only
	 * after the last one: a run cut off partway -- the way the backup pass was
	 * -- left the objects of every row it had deleted with nothing naming them.
	 * In runs of at most 99 the caller deletes each run's objects straight
	 * after, so a cut leaves at most one run's behind.
	 */
	async deleteEmailsIn(
		ids: string[],
		folder: string,
	): Promise<
		{ id: string; attachments: { id: string; filename: string }[] }[]
	> {
		const out: {
			id: string;
			attachments: { id: string; filename: string }[];
		}[] = [];
		// One variable goes on the folder.
		for (const chunk of chunksOf(ids, MAX_BOUND - 1)) {
			const placeholders = chunk.map(() => "?").join(",");
			const here = this.ctx.storage.sql
				.exec(
					`SELECT id FROM emails WHERE folder_id = ? AND id IN (${placeholders})`,
					folder,
					...chunk,
				)
				.toArray()
				.map((row) => String(row.id));
			if (here.length === 0) continue;
			const marks = here.map(() => "?").join(",");
			const attached = this.ctx.storage.sql
				.exec(
					`SELECT id, email_id, filename FROM attachments WHERE email_id IN (${marks})`,
					...here,
				)
				.toArray();
			this.ctx.storage.sql.exec(
				`DELETE FROM emails WHERE id IN (${marks})`,
				...here,
			);
			for (const id of here) {
				out.push({
					id,
					attachments: attached
						.filter((row) => String(row.email_id) === id)
						.map((row) => ({
							id: String(row.id),
							filename: String(row.filename),
						})),
				});
			}
		}
		return out;
	}

	/**
	 * Every email id held by this mailbox. Purging a mailbox has to collect
	 * these *before* the storage is wiped: the R2 keys for raw messages and
	 * attachments are named after the email id alone, with no mailbox in the
	 * path, so once the database is gone there is nothing left to look them
	 * up by and they would sit in the bucket forever.
	 */
	async listAllEmailIds(): Promise<string[]> {
		const result = this.#qb
			.select<{ id: string }>("emails")
			.fields(["id"])
			.execute();
		return result.results?.map((row) => String(row.id)) ?? [];
	}

	/**
	 * Every attachment this mailbox claims, as the three parts its R2 key is
	 * built from. What the sweep in attachment-sweep.ts compares the bucket
	 * against: an object no row here names is reachable from nothing.
	 *
	 * The filename comes back as stored rather than as a finished key, because
	 * the row is the truth about the name and the key is assembled the same way
	 * in half a dozen places. Deciding here what the key should be would add a
	 * seventh.
	 */
	async listAttachmentRows(): Promise<
		{ emailId: string; attachmentId: string; filename: string }[]
	> {
		const rows = this.ctx.storage.sql
			.exec("SELECT id, email_id, filename FROM attachments")
			.toArray();
		return rows.map((row) => ({
			emailId: String(row.email_id),
			attachmentId: String(row.id),
			filename: String(row.filename),
		}));
	}

	/**
	 * The spam folder's messages with their stored dates, for the scheduled
	 * purge to decide which are past their retention.
	 *
	 * The decision is not made in SQL. Most of these dates are ISO timestamps
	 * in UTC and would compare correctly as text, but an imported message
	 * carries whatever its own Date header said -- an offset, or a format that
	 * sorts nowhere near where it belongs -- and comparing those as text would
	 * pick the wrong messages to delete. See expiredSpamIds.
	 */
	async listSpamEmailDates(): Promise<
		{
			id: string;
			date: string | null;
			receivedAt: string | null;
			spamSince: string | null;
		}[]
	> {
		const rows = this.ctx.storage.sql
			.exec(
				"SELECT id, date, received_at, spam_since FROM emails WHERE folder_id = 'spam'",
			)
			.toArray();
		const text = (value: unknown) =>
			value === null || value === undefined ? null : String(value);
		return rows.map((row) => ({
			id: String(row.id),
			date: text(row.date),
			receivedAt: text(row.received_at),
			spamSince: text(row.spam_since),
		}));
	}

	/**
	 * Ids only, oldest first -- the export streams one message at a time and
	 * fetches each body as it goes, so that a mailbox of any size costs one
	 * message worth of memory rather than all of them at once.
	 */
	async listEmailIdsByDate(): Promise<string[]> {
		const rows = this.ctx.storage.sql
			.exec("SELECT id FROM emails ORDER BY date ASC")
			.toArray();
		return rows.map((row) => String(row.id));
	}

	/**
	 * Wipes this mailbox's Durable Object -- emails, folders, contacts,
	 * attachment records. deleteAll() drops the SQLite tables themselves, not
	 * just their rows.
	 *
	 * The empty schema is then recreated. Migrations normally run in the
	 * constructor, but this instance is already live and would keep serving
	 * "no such table" to anything that touched the mailbox before it happened
	 * to be evicted. Re-applying leaves it exactly as a cold start would.
	 */
	async destroyMailbox(): Promise<void> {
		if (this.#isAuthDO) throw new Error("Refusing to destroy the auth DO");
		await this.ctx.storage.deleteAll();
		this.#qb.migrations({ migrations: mailboxMigrations }).apply();
		// Still closed afterwards: the wipe is not the end of the deletion's
		// window, only of what was in the object. See 12_mailbox_closed.
		this.#close();
	}

	/**
	 * Takes no more mail until reopened. Asked first by every deletion that
	 * destroys the mailbox, so that nothing written after it has read which
	 * messages to remove is left behind by it.
	 */
	async closeMailbox(): Promise<void> {
		if (this.#isAuthDO) throw new Error("Not a mailbox DO");
		this.#close();
	}

	/** Takes mail again; called when the mailbox is created. */
	async reopenMailbox(): Promise<void> {
		if (this.#isAuthDO) throw new Error("Not a mailbox DO");
		this.ctx.storage.sql.exec("DELETE FROM mailbox_closed");
	}

	#close(): void {
		this.ctx.storage.sql.exec(
			"INSERT OR REPLACE INTO mailbox_closed (id, closed_at) VALUES (1, ?)",
			Date.now(),
		);
	}

	// Auth operation: drop every claim on a mailbox that is going away.
	async revokeAllMailboxAccess(mailboxId: string): Promise<void> {
		if (!this.#isAuthDO) throw new Error("Not an auth DO");

		this.#qb
			.delete({
				tableName: "person_mailboxes",
				where: {
					conditions: "mailbox_id = ?",
					params: [mailboxId],
				},
			})
			.execute();
	}

	async getAttachment(id: string) {
		const result = this.#qb
			.select<AttachmentData>("attachments")
			.fields(["*"])
			.where("id = ?", id)
			.one();
		return result.results;
	}

	/**
	 * Runs the second-stage check, from here, and records how it went.
	 *
	 * The classification itself is not this object's business -- it is one
	 * HTTP call to Anthropic and nothing to do with storage. It is in here for
	 * one reason: **where the call leaves from.**
	 *
	 * It used to run in the `email()` handler. A Worker runs at the Cloudflare
	 * data centre that received the message, Email Routing's MX addresses are
	 * anycast, and so the receiving data centre follows the *sender*. Measured
	 * on the live mailbox, from the marker on each check:
	 *
	 *   refused  cf-ray=a354afa3a9618488-HKG  (Hong Kong), no request-id
	 *   worked   cf-ray=a358d46238e9fcd1-FRA  (Frankfurt), request-id present
	 *
	 * Two messages to one mailbox, answered on opposite sides of the world.
	 * Hong Kong is not on Anthropic's published list of the regions it
	 * supports access from; Germany is. So the check was passing or failing
	 * according to where the spam happened to be sent from -- and failing most
	 * for mail from exactly the places whose mail most needs checking. Nothing
	 * about the key, which is why every attempt to fix this at the key found
	 * nothing wrong with it.
	 *
	 * A Durable Object is a single instance in one place. Calling from here
	 * makes the outbound path the same for every message, whoever sent it.
	 * This does not choose *which* place -- that is not selectable -- so it
	 * removes the variance rather than guaranteeing the answer, and the marker
	 * recorded below is what says which place it settled on. If that place
	 * turns out to be an unsupported one, this trades an intermittent failure
	 * for a total one and must be reverted; the marker is how that is seen.
	 *
	 * The recording is here too so a check and its record cannot come apart.
	 */
	async checkSpam(input: ClassifyInput): Promise<ClassifyResult> {
		const result = await classifyWithClaude(input);
		await this.recordSpamCheck(
			new Date().toISOString(),
			result.failure,
			result.detail,
			result.via,
		);
		return result;
	}

	/**
	 * Remembers how the last second-stage spam check went, so a filter that
	 * has quietly stopped working can be seen on the settings screen.
	 *
	 * Success and failure are kept side by side rather than as one "last
	 * outcome": the useful question is not what happened most recently but
	 * whether it is still working, and "last succeeded three weeks ago" is the
	 * answer to that. Written on every checked message, which is why this is
	 * in the Durable Object -- its writes are serialised, an R2
	 * read-modify-write would not be.
	 */
	async recordSpamCheck(
		at: string,
		failure?: string,
		detail?: string,
		via?: string,
	): Promise<void> {
		this.#qb
			.update({
				tableName: "spam_check_health",
				data: failure
					? {
							last_failure_at: at,
							last_failure_reason: failure,
							// Written every time, including when there is nothing to
							// write: otherwise the detail of an older, different
							// failure would still be on screen beside the new reason.
							last_failure_detail: detail ?? null,
						}
					: {
							last_success_at: at,
							// Same rule, and the same reason: a stale marker beside a
							// fresh timestamp would be read as this check's, and this
							// column exists to be compared against the failure's.
							last_success_via: via || null,
						},
				where: { conditions: "id = 1" },
			})
			.execute();
	}

	async getSpamCheckHealth(): Promise<{
		lastSuccessAt: string | null;
		lastSuccessVia: string | null;
		lastFailureAt: string | null;
		lastFailureReason: string | null;
		lastFailureDetail: string | null;
	}> {
		const row = this.#qb
			.select<{
				last_success_at: string | null;
				last_success_via: string | null;
				last_failure_at: string | null;
				last_failure_reason: string | null;
				last_failure_detail: string | null;
			}>("spam_check_health")
			.fields([
				"last_success_at",
				"last_success_via",
				"last_failure_at",
				"last_failure_reason",
				"last_failure_detail",
			])
			.where("id = ?", 1)
			.one().results;

		return {
			lastSuccessAt: row?.last_success_at ?? null,
			lastSuccessVia: row?.last_success_via ?? null,
			lastFailureAt: row?.last_failure_at ?? null,
			lastFailureReason: row?.last_failure_reason ?? null,
			lastFailureDetail: row?.last_failure_detail ?? null,
		};
	}

	/**
	 * How many messages the second-stage check never judged, of the last two
	 * weeks, that are still this mailbox's reader's to judge; null when the
	 * schedule that knows did not answer, which is not the same as none.
	 *
	 * Only those still in the inbox and not starred, answered or forwarded,
	 * the rule asking again goes by (recheckSpam): anything else its reader
	 * has dealt with, and a count that stayed up after that would be a line
	 * nobody reads. It also keeps the count to mail this mailbox holds,
	 * since the schedule's entries outlive a purge and a message.
	 */
	async leftUnjudged(mailboxId: string): Promise<number | null> {
		if (this.#isAuthDO || this.#isRecheckDO) return null;
		try {
			const ids = await within(
				recheckObject(this.env).givenUpOn(mailboxId),
				LEFT_UNJUDGED_LIMIT_MS,
				"asking which messages were never judged",
			);
			if (ids.length === 0) return 0;
			// The ids as one value: a dead key can leave more of them than a
			// statement takes parameters.
			return this.ctx.storage.sql
				.exec<{ n: number }>(
					`SELECT COUNT(*) AS n FROM emails
					  WHERE id IN (SELECT value FROM json_each(?))
					    AND folder_id = 'inbox' AND starred = 0
					    AND replied_at IS NULL AND forwarded_at IS NULL`,
					JSON.stringify(ids),
				)
				.one().n;
		} catch (e) {
			console.error("Could not count messages left unjudged:", e);
			return null;
		}
	}

	/**
	 * Begins this mailbox's night, in an alarm of its own. See
	 * mailbox-night.ts for why each mailbox runs on its own rather than as a
	 * turn in one pass.
	 *
	 * Returns at once: the cron starts every mailbox's night this way and
	 * then asks each how it is going (nightStatus). Starting a night replaces
	 * whatever the last one left, which is a night ago -- and only that.
	 *
	 * The same night asked for again is left as it is: the runtime called the
	 * cron twice for one firing on 2026-10-13, and beginning the night again
	 * would abort the upload a paused backup is carrying on. A night not yet
	 * ended and begun less than NIGHT_LONGEST_MS before is left as well,
	 * whatever night is asked for: only a call for some other minute could
	 * ask that, and it is not a reason to give up a backup under way.
	 */
	async startNight(mailbox: MailboxRecord, night: string): Promise<void> {
		if (this.#isAuthDO) return;
		const previous = await this.ctx.storage.get<StoredNight>(NIGHT_KEY);
		if (previous?.status.night === night) {
			// Set going again only if its alarm was somehow lost.
			if (
				previous.status.state === "scheduled" &&
				(await this.ctx.storage.getAlarm()) === null
			) {
				await this.ctx.storage.setAlarm(Date.now());
			}
			return;
		}
		if (previous && previous.status.state !== "done") {
			if (
				Date.parse(night) - Date.parse(previous.status.night) <
				NIGHT_LONGEST_MS
			) {
				return;
			}
			// A night still carrying its backup on when the next one starts
			// is given up rather than written over: its upload is aborted,
			// and the cap on slices (MAX_SLICES) means this is a mailbox far
			// beyond any one night, not an ordinary one.
			await abandonPausedBackup(this.env, mailbox.id).catch(() => {});
			// Waiting on the bucket lets other calls in: one of them may
			// have begun this night meanwhile.
			const now = await this.ctx.storage.get<StoredNight>(NIGHT_KEY);
			if (now?.status.night === night) return;
		}
		const stored: StoredNight = {
			mailbox,
			status: nightFor(mailbox, new Date(night)),
		};
		await this.ctx.storage.put(NIGHT_KEY, stored);
		await this.ctx.storage.setAlarm(Date.now());
	}

	/** How the night begun for `night` is going, or null for any other. */
	async nightStatus(night: string): Promise<NightStatus | null> {
		const stored = await this.ctx.storage.get<StoredNight>(NIGHT_KEY);
		return stored?.status.night === night ? stored.status : null;
	}

	/**
	 * Runs the night startNight set up, a slice at a time: a night whose
	 * backup paused sets the next alarm and carries on in it. Never throws:
	 * a throw would have the runtime run it again, and each part records its
	 * own failure anyway.
	 */
	async alarm(): Promise<void> {
		// The recheck schedule's own alarm, and nothing to do with any night:
		// that object stores none (spam-recheck.ts).
		if (this.#isRecheckDO) {
			await this.runSpamRechecks().catch((e) =>
				console.error("Spam rechecks failed:", e),
			);
			return;
		}
		if (this.#isAuthDO) return;
		const stored = await this.ctx.storage.get<StoredNight>(NIGHT_KEY);
		if (!stored) return;
		if (stored.status.state === "done") {
			// Its end could not be written when it ended: once more, and
			// then it is let be.
			if (stored.status.unrecorded) {
				const { unrecorded: _, ...status } = stored.status;
				await within(
					recordNightEnd(this.env, status),
					NIGHT_NOTE_LIMIT_MS,
					"writing the maintenance record",
				).catch(() => {});
				await keepOwnNight(this.ctx.storage, {
					mailbox: stored.mailbox,
					status,
				}).catch(() => {});
			}
			return;
		}
		const { mailbox } = stored;
		const now = new Date(stored.status.night);
		const keep = (status: NightStatus) =>
			keepOwnNight(this.ctx.storage, { mailbox, status });

		// Under way already means the runtime ended an earlier attempt partway
		// and is trying again; see cutOff.
		if (stored.status.state === "running") {
			const ended = cutOff(stored.status);
			if (
				stored.status.backup.state === "running" ||
				stored.status.backup.state === "waiting"
			) {
				const why =
					"The night's run was ended by the runtime before this backup finished.";
				ended.backup.error = why;
				await abandonPausedBackup(this.env, mailbox.id).catch(() => {});
				await recordBackupNotRun(this.env, mailbox.id, now, why);
			}
			if (!partSettled(stored.status.purge.state)) {
				ended.purge.error =
					"The night's run was ended by the runtime before this purge finished.";
			}
			await keep(ended).catch(() => {});
			await within(
				recordNightEnd(this.env, ended),
				NIGHT_NOTE_LIMIT_MS,
				"writing the maintenance record",
			).catch(() => {});
			return;
		}

		const from =
			stored.status.state === "continuing" ? stored.status : undefined;
		try {
			const status = await runMailboxNight(
				this.env,
				mailbox,
				now,
				{},
				keep,
				this,
				from,
			);
			// Straight on: the slice has its whole budget, and the night has
			// a cron waiting on it.
			if (status.state === "continuing") {
				await this.ctx.storage.setAlarm(Date.now());
			}
			if (status.unrecorded) {
				await this.ctx.storage.setAlarm(Date.now() + 60_000);
			}
		} catch (e) {
			// runMailboxNight does not throw; if it ever does, the night is
			// over all the same, and saying so is better than a retry.
			const latest = await this.ctx.storage.get<StoredNight>(NIGHT_KEY);
			const before = latest?.status ?? stored.status;
			const ended = cutOff(before);
			const why = `The night's run failed: ${String(
				e instanceof Error ? e.message : e,
			).slice(0, 200)}`;
			if (!partSettled(before.backup.state)) ended.backup.error = why;
			if (!partSettled(before.purge.state)) ended.purge.error = why;
			await abandonPausedBackup(this.env, mailbox.id).catch(() => {});
			await keep(ended).catch(() => {});
			await within(
				recordNightEnd(this.env, ended),
				NIGHT_NOTE_LIMIT_MS,
				"writing the maintenance record",
			).catch(() => {});
		}
	}

	async getFolders() {
		const query = this.#qb.select("folders").fields(["id", "name"]);

		const result = query.execute();
		return result.results || [];
	}

	async createFolder(id: string, name: string) {
		try {
			const result = this.#qb
				.insert({
					tableName: "folders",
					data: { id, name },
					returning: ["id", "name"],
				})
				.execute();
			const newFolder = result.results;
			return { ...newFolder, unreadCount: 0 };
		} catch (e: any) {
			if (e.message.includes("UNIQUE constraint failed")) {
				return null;
			}
			throw e;
		}
	}

	/**
	 * Renames a folder the user made. Answers undefined for a folder that does
	 * not exist or is one of the fixed ones (inbox, spam, trash...), which
	 * delete already refused, and "taken" for a name another folder has: that
	 * was a UNIQUE failure escaping as a 500.
	 */
	async updateFolder(id: string, name: string) {
		const folder = this.ctx.storage.sql
			.exec("SELECT is_deletable FROM folders WHERE id = ?", id)
			.toArray()[0];
		if (!folder || folder.is_deletable === 0) return undefined;
		try {
			this.#qb
				.update({
					tableName: "folders",
					data: { name },
					where: {
						conditions: "id = ?",
						params: [id],
					},
				})
				.execute();
		} catch (e) {
			if (String(e).includes("UNIQUE")) return "taken" as const;
			throw e;
		}
		const query = this.#qb
			.select("folders")
			.fields(["id", "name"])
			.where("id = ?", id);
		const result = query.one();
		return result.results;
	}

	async deleteFolder(id: string) {
		const folder = this.#qb
			.select<{ is_deletable: number }>("folders")
			.fields(["is_deletable"])
			.where("id = ?", id)
			.one();

		if (!folder.results || folder.results.is_deletable === 0) {
			return false;
		}

		// The schema cascades a folder's deletion to its messages, and a
		// message removed that way leaves its original and attachments in the
		// bucket with nothing naming them. A folder with mail in it is not
		// deleted; the mail has to be moved out first.
		const holdsMail = this.ctx.storage.sql
			.exec("SELECT 1 FROM emails WHERE folder_id = ? LIMIT 1", id)
			.toArray();
		if (holdsMail.length > 0) return "not-empty" as const;

		this.#qb
			.delete({
				tableName: "folders",
				where: {
					conditions: "id = ?",
					params: [id],
				},
			})
			.execute();

		return true;
	}

	async getContacts() {
		const query = this.#qb.select("contacts").fields(["id", "name", "email"]);
		const result = query.execute();
		return result.results || [];
	}

	/**
	 * Whether another contact has this address, however it is spelled. The
	 * column is UNIQUE by its exact text, and contacts from before addresses
	 * were lowercased keep their capitals. For a contact being changed, the
	 * address it has already is its own even so: two from before may differ in
	 * capitals alone, and neither could be given another name.
	 */
	#addressTaken(email: string, exceptId = 0): boolean {
		return (
			this.ctx.storage.sql
				.exec(
					`SELECT 1 FROM contacts WHERE email = ? COLLATE NOCASE AND id <> ?
					 AND NOT EXISTS (SELECT 1 FROM contacts WHERE id = ? AND email = ?)
					 LIMIT 1`,
					email,
					exceptId,
					exceptId,
					email,
				)
				.toArray().length > 0
		);
	}

	/** Null when the address is already a contact. */
	async createContact(contact: { name?: string; email: string }) {
		if (this.#addressTaken(contact.email)) return null;
		try {
			const result = this.#qb
				.insert({
					tableName: "contacts",
					data: contact,
					returning: ["id", "name", "email"],
				})
				.execute();
			return result.results;
		} catch (e) {
			if (String(e).includes("UNIQUE")) return null;
			throw e;
		}
	}

	/**
	 * The contact as it now is, null when there is no such contact, or
	 * "taken" when another contact already has the address -- the same clash
	 * createContact answers with null, which here used to leave the object
	 * as an error and reach the person as a 500.
	 */
	async updateContact(id: number, contact: { name?: string; email?: string }) {
		// Only the fields given. A body with the address alone came through
		// with `name: undefined`, which set the name to NULL -- or, the column
		// being NOT NULL, answered 500 -- when it meant "leave the name".
		const given = Object.fromEntries(
			Object.entries(contact).filter(([, value]) => value !== undefined),
		);
		if (Object.keys(given).length > 0) {
			if (given.email && this.#addressTaken(given.email, id)) {
				return "taken" as const;
			}
			try {
				this.#qb
					.update({
						tableName: "contacts",
						data: given,
						where: {
							conditions: "id = ?",
							params: [id],
						},
					})
					.execute();
			} catch (e) {
				if (String(e).includes("UNIQUE")) return "taken" as const;
				throw e;
			}
		}
		const query = this.#qb
			.select("contacts")
			.fields(["id", "name", "email"])
			.where("id = ?", id);
		const result = query.one();
		return result.results;
	}

	/** Whether there was such a contact to delete. */
	async deleteContact(id: number) {
		const cursor = this.ctx.storage.sql.exec(
			"DELETE FROM contacts WHERE id = ?",
			id,
		);
		return cursor.rowsWritten > 0;
	}

	/**
	 * "moved", or what was missing: the folder or the message. A message
	 * that did not exist used to answer "moved" -- only the folder was
	 * checked, and the UPDATE below matched nothing and said so to nobody.
	 */
	async moveEmail(
		id: string,
		folderId: string,
	): Promise<"moved" | "no-folder" | "no-message"> {
		const folder = this.#qb
			.select("folders")
			.fields(["id"])
			.where("id = ?", folderId)
			.one();

		if (!folder.results) {
			return "no-folder";
		}

		// Retention runs from when a message became spam, not from its date:
		// an old message filed as spam today is not already expired. Moving
		// spam to spam keeps its clock; leaving spam stops it.
		const cursor = this.ctx.storage.sql.exec(
			`UPDATE emails
			    SET spam_since = CASE
			            WHEN ?1 != 'spam' THEN NULL
			            WHEN folder_id = 'spam' THEN spam_since
			            ELSE ?2
			        END,
			        folder_id = ?1
			  WHERE id = ?3`,
			folderId,
			new Date().toISOString(),
			id,
		);

		return cursor.rowsWritten > 0 ? "moved" : "no-message";
	}

	/** Records that a new-mail notification went out for this message. */
	async markNotified(id: string): Promise<void> {
		this.ctx.storage.sql.exec(
			"UPDATE emails SET notified = 1 WHERE id = ?",
			id,
		);
	}

	/**
	 * Whether this message's notification may still be on a device, clearing
	 * the answer in the same step: a notification is dismissed once. Only a
	 * message that was announced gets a dismissal -- the rest are pushes that
	 * show nothing, which browsers may punish by dropping the subscription.
	 */
	async takeNotified(id: string): Promise<boolean> {
		return (
			this.ctx.storage.sql.exec(
				"UPDATE emails SET notified = 0 WHERE id = ? AND notified = 1",
				id,
			).rowsWritten > 0
		);
	}

	/**
	 * Writes down a message whose second-stage check got no answer, to be
	 * asked again later (spam-recheck.ts). Only on the recheck object.
	 * `attempts` is 1: delivery asked once already.
	 *
	 * One that asking again would not answer -- a refused key, a reply that
	 * was no verdict -- is written down as given up from the start: never
	 * asked about again, and counted with the rest (leftUnjudged). Left out,
	 * the count would say nothing about the mail of a week with a dead key.
	 */
	async queueSpamRecheck(
		mailboxId: string,
		emailId: string,
		failure: string,
		at = Date.now(),
	): Promise<void> {
		if (!this.#isRecheckDO) throw new Error("Not the recheck object");
		const next = asksAgainLater(failure) ? nextRecheckAt(1, at, at) : null;
		this.ctx.storage.sql.exec(
			`INSERT OR IGNORE INTO spam_rechecks
			     (mailbox_id, email_id, attempts, first_at, next_at, last_failure, gave_up_at)
			 VALUES (?, ?, 1, ?, ?, ?, ?)`,
			mailboxId,
			emailId,
			at,
			next ?? at,
			failure,
			next === null ? at : null,
		);
		// Here as well as in a run: with nothing left to ask there is no run,
		// and a dead key's entries would pile up for as long as it was dead.
		this.#forgetOldGivenUp(at);
		await this.#armRecheckAlarm();
	}

	/** Drops the given-up entries whose two weeks as a record are over. */
	#forgetOldGivenUp(now: number): void {
		this.ctx.storage.sql.exec(
			"DELETE FROM spam_rechecks WHERE gave_up_at IS NOT NULL AND gave_up_at < ?",
			now - GIVEN_UP_KEPT_MS,
		);
	}

	/**
	 * The messages of this mailbox given up on in the last two weeks. Asked
	 * by the clock, not by what is stored: entries are dropped only when
	 * something is written down or asked again.
	 */
	async givenUpOn(mailboxId: string, now = Date.now()): Promise<string[]> {
		if (!this.#isRecheckDO) return [];
		return this.ctx.storage.sql
			.exec<{ email_id: string }>(
				"SELECT email_id FROM spam_rechecks WHERE mailbox_id = ? AND gave_up_at >= ?",
				mailboxId,
				now - GIVEN_UP_KEPT_MS,
			)
			.toArray()
			.map((row) => row.email_id);
	}

	/**
	 * Writes down messages to be asked about now, none of them asked yet by
	 * this schedule: the one-time pass over a mailbox's recent inbox
	 * (offerRecentForRecheck). A message already written down keeps its entry.
	 */
	async queueSpamRechecks(
		mailboxId: string,
		emailIds: string[],
		at = Date.now(),
	): Promise<void> {
		if (!this.#isRecheckDO) throw new Error("Not the recheck object");
		this.ctx.storage.transactionSync(() => {
			for (const emailId of emailIds) {
				this.ctx.storage.sql.exec(
					`INSERT OR IGNORE INTO spam_rechecks
					     (mailbox_id, email_id, attempts, first_at, next_at)
					 VALUES (?, ?, 0, ?, ?)`,
					mailboxId,
					emailId,
					at,
					at,
				);
			}
		});
		await this.#armRecheckAlarm();
	}

	/** What the schedule holds, given up on or not; for the tests. */
	async spamRecheckEntries(): Promise<
		{
			mailbox_id: string;
			email_id: string;
			attempts: number;
			first_at: number;
			next_at: number;
			last_failure: string | null;
			gave_up_at: number | null;
		}[]
	> {
		if (!this.#isRecheckDO) return [];
		return this.ctx.storage.sql
			.exec<{
				mailbox_id: string;
				email_id: string;
				attempts: number;
				first_at: number;
				next_at: number;
				last_failure: string | null;
				gave_up_at: number | null;
			}>(
				"SELECT mailbox_id, email_id, attempts, first_at, next_at, last_failure, gave_up_at FROM spam_rechecks ORDER BY next_at",
			)
			.toArray();
	}

	/**
	 * Asks again about every message whose time has come, a few at a time,
	 * each in the mailbox's own object (recheckSpam). `now` is the schedule's
	 * clock; the run's own limit is kept by the real one. Never throws.
	 */
	async runSpamRechecks(now = Date.now()): Promise<{
		asked: number;
		settled: number;
		again: number;
		gaveUp: number;
	}> {
		const tally = { asked: 0, settled: 0, again: 0, gaveUp: 0 };
		if (!this.#isRecheckDO) return tally;
		const began = Date.now();
		const due = this.ctx.storage.sql
			.exec<{
				mailbox_id: string;
				email_id: string;
				attempts: number;
				first_at: number;
			}>(
				`SELECT mailbox_id, email_id, attempts, first_at FROM spam_rechecks
				  WHERE gave_up_at IS NULL AND next_at <= ?
				  ORDER BY next_at LIMIT ?`,
				now,
				RECHECKS_PER_RUN,
			)
			.toArray();
		try {
			for (const entry of due) {
				if (Date.now() - began > RECHECK_RUN_MS) break;
				// Past its day without having been asked -- an alarm the code
				// before this took and did nothing with, while a deploy was
				// rolled back -- it is given up rather than asked: the day is
				// what was agreed, and a message days old may have been read
				// and judged by its reader in ways no column records.
				if (now - entry.first_at > GIVE_UP_AFTER_MS) {
					tally.gaveUp++;
					this.ctx.storage.sql.exec(
						`UPDATE spam_rechecks SET gave_up_at = ?
						  WHERE mailbox_id = ? AND email_id = ?`,
						now,
						entry.mailbox_id,
						entry.email_id,
					);
					continue;
				}
				tally.asked++;
				const mailbox = this.env.MAILBOX.get(
					this.env.MAILBOX.idFromName(entry.mailbox_id),
				);
				const asked = async (): Promise<RecheckOutcome> =>
					(await mailbox.recheckSpam(
						entry.mailbox_id,
						entry.email_id,
					)) as RecheckOutcome;
				const outcome: RecheckOutcome = await within(
					asked(),
					RECHECK_CALL_LIMIT_MS,
					"asking about a message again",
				).catch(() => ({ state: "again", failure: "unfinished" }) as const);
				if (outcome.state === "settled") {
					tally.settled++;
					this.ctx.storage.sql.exec(
						"DELETE FROM spam_rechecks WHERE mailbox_id = ? AND email_id = ?",
						entry.mailbox_id,
						entry.email_id,
					);
					continue;
				}
				const attempts = entry.attempts + 1;
				const next =
					outcome.state === "again"
						? nextRecheckAt(attempts, entry.first_at, now)
						: null;
				if (next === null) {
					tally.gaveUp++;
					this.ctx.storage.sql.exec(
						`UPDATE spam_rechecks
					    SET attempts = ?, last_failure = ?, gave_up_at = ?
					  WHERE mailbox_id = ? AND email_id = ?`,
						attempts,
						outcome.failure,
						now,
						entry.mailbox_id,
						entry.email_id,
					);
				} else {
					tally.again++;
					this.ctx.storage.sql.exec(
						`UPDATE spam_rechecks
					    SET attempts = ?, last_failure = ?, next_at = ?
					  WHERE mailbox_id = ? AND email_id = ?`,
						attempts,
						outcome.failure,
						next,
						entry.mailbox_id,
						entry.email_id,
					);
				}
			}
			// Given up on, and kept a while as the record that they were.
			this.#forgetOldGivenUp(now);
		} finally {
			// Set again for what is left, whatever happened above: an alarm
			// used up with nothing set after it is a schedule that stops.
			await this.#armRecheckAlarm().catch(() => {});
		}
		return tally;
	}

	/** The alarm at the earliest entry still to be asked, if it is earlier. */
	async #armRecheckAlarm(): Promise<void> {
		const [row] = this.ctx.storage.sql
			.exec<{ next: number | null }>(
				"SELECT MIN(next_at) AS next FROM spam_rechecks WHERE gave_up_at IS NULL",
			)
			.toArray();
		const next = row?.next;
		if (next === null || next === undefined) return;
		const current = await this.ctx.storage.getAlarm();
		if (current === null || current > next) {
			await this.ctx.storage.setAlarm(next);
		}
	}

	/**
	 * Asks the second stage again about one message of this mailbox, whose
	 * first check got no answer (spam-recheck.ts), and acts on a SPAM answer
	 * as the reader's own "spam" would: to the spam folder, its notification
	 * taken back. The sender's rules are not touched; they are the reader's.
	 *
	 * Only a message still in the inbox, and only one its reader has not
	 * starred, answered or forwarded -- a reader who did any of that has
	 * judged it, and the classifier does not overrule them. Asked twice: once
	 * before the check, so nothing is spent on a message that has gone, and
	 * again in the statement that moves it, after the check's wait, during
	 * which the reader may have done any of it.
	 */
	async recheckSpam(
		mailboxId: string,
		emailId: string,
	): Promise<RecheckOutcome> {
		if (this.#isAuthDO || this.#isRecheckDO) {
			return { state: "settled", why: "not a mailbox" };
		}
		const [row] = this.ctx.storage.sql
			.exec<{
				folder_id: string;
				starred: number;
				replied_at: string | null;
				forwarded_at: string | null;
			}>(
				"SELECT folder_id, starred, replied_at, forwarded_at FROM emails WHERE id = ?",
				emailId,
			)
			.toArray();
		if (!row) return { state: "settled", why: "gone" };
		if (row.folder_id !== "inbox") return { state: "settled", why: "moved" };
		if (row.starred || row.replied_at || row.forwarded_at) {
			return { state: "settled", why: "judged by its reader" };
		}
		let parsed: Awaited<ReturnType<PostalMime["parse"]>>;
		try {
			const raw = await getBytes(this.env.BUCKET, `raw/${emailId}.eml`);
			if (!raw) return { state: "settled", why: "no original" };
			parsed = await new PostalMime().parse(raw);
		} catch {
			return { state: "again", failure: "unfinished" };
		}
		const stages = await spamStagesOf(this.env, mailboxId, parsed).catch(
			() => null,
		);
		if (stages === null) return { state: "again", failure: "unfinished" };
		if (!stages.ask) return { state: "settled", why: "not asked" };

		const checked = await this.checkSpam(stages.ask);
		if (checked.failure) {
			return asksAgainLater(checked.failure)
				? { state: "again", failure: checked.failure }
				: { state: "give-up", failure: checked.failure };
		}
		if (checked.folder !== "spam") {
			return { state: "settled", verdict: "inbox", why: "answered" };
		}
		// One statement: whether it is still the reader's to judge and the
		// move, with nothing between them that could let the reader in.
		const moved =
			this.ctx.storage.sql.exec(
				`UPDATE emails
				    SET folder_id = 'spam', spam_since = ?
				  WHERE id = ? AND folder_id = 'inbox' AND starred = 0
				    AND replied_at IS NULL AND forwarded_at IS NULL`,
				new Date().toISOString(),
				emailId,
			).rowsWritten > 0;
		if (moved && (await this.takeNotified(emailId))) {
			await dismissEmailNotification(this.env, mailboxId, emailId);
		}
		return { state: "settled", verdict: "spam", moved, why: "answered" };
	}

	/**
	 * Once per mailbox: offers the last week of its inbox to the recheck
	 * schedule, to be asked about now. Those messages were delivered before
	 * an unanswered check was written down anywhere, so which of them were
	 * never judged cannot be told. Asked again, a message is judged afresh:
	 * temperature 0 makes the same answer likely, not certain, and one
	 * judged under an earlier prompt is judged under today's, as it would be
	 * if it arrived today.
	 *
	 * Only unread ones. A message the classifier filed as spam and its
	 * reader moved back with the folder menu -- not "not spam", which leaves
	 * a sender rule -- carries no mark of it, and asked again it would go
	 * back to spam. Rescuing a message means opening it. Only delivered
	 * ones: a message restored from an archive this week is stamped as
	 * received this week, and keeps its own date. And none at all for a
	 * mailbox with no key, whose mail was never meant to be judged.
	 *
	 * Called when the mailbox's list is read, behind the answer.
	 */
	async offerRecentForRecheck(
		mailboxId: string,
		now = Date.now(),
	): Promise<number> {
		if (this.#isAuthDO || this.#isRecheckDO) return 0;
		if (await this.ctx.storage.get(RECENT_OFFERED_KEY)) return 0;
		if (!(await getClaudeApiKey(this.env, mailboxId))) {
			await this.ctx.storage.put(RECENT_OFFERED_KEY, now);
			return 0;
		}
		const since = new Date(now - RECENT_MS).toISOString();
		// Mail delivered since this object first ran the code that writes
		// unanswered checks down needs no pass: anything of it that went
		// unanswered is on the schedule already (15_spam_recheck_since).
		const ids = this.ctx.storage.sql
			.exec<{ id: string }>(
				`SELECT id FROM emails
				  WHERE folder_id = 'inbox' AND read = 0
				    AND received_at >= ?1 AND date >= ?1
				    AND received_at < (SELECT at FROM spam_recheck_since WHERE id = 1)
				    AND starred = 0 AND replied_at IS NULL AND forwarded_at IS NULL`,
				since,
			)
			.toArray()
			.map((row) => row.id);
		if (ids.length > 0) {
			await recheckObject(this.env).queueSpamRechecks(mailboxId, ids, now);
		}
		// Written once the schedule has them: a failure above is offered
		// again at the next list.
		await this.ctx.storage.put(RECENT_OFFERED_KEY, now);
		return ids.length;
	}

	/**
	 * Puts back a message's subject and body as its original reads now
	 * (decoding-repair.ts), only if they are still what the caller read: the
	 * original is read and parsed outside this object, and a message changed
	 * meanwhile is left as it is rather than overwritten with a reading of
	 * what it was. `IS`, not `=`, so a null subject or body compares equal to
	 * a null one.
	 */
	async repairDecoding(
		id: string,
		before: { subject: string | null; body: string | null },
		after: { subject?: string; body?: string },
	): Promise<boolean> {
		return (
			this.ctx.storage.sql.exec(
				"UPDATE emails SET subject = ?, body = ? WHERE id = ? AND subject IS ? AND body IS ?",
				after.subject ?? before.subject,
				after.body ?? before.body,
				id,
				before.subject,
				before.body,
			).rowsWritten > 0
		);
	}

	/**
	 * Puts back a message's subject as its original's header reads now, from
	 * a list (decoding-repair.ts), only if it is still what the list read.
	 */
	async repairSubject(id: string, before: string, after: string) {
		return (
			this.ctx.storage.sql.exec(
				"UPDATE emails SET subject = ? WHERE id = ? AND subject = ?",
				after,
				id,
				before,
			).rowsWritten > 0
		);
	}

	/** Notes that a reply to this message has left, for the list to show. */
	async markReplied(id: string, at: string): Promise<void> {
		this.ctx.storage.sql.exec(
			"UPDATE emails SET replied_at = ? WHERE id = ?",
			at,
			id,
		);
	}

	/** Notes that this message has been forwarded, for the list to show. */
	async markForwarded(id: string, at: string): Promise<void> {
		this.ctx.storage.sql.exec(
			"UPDATE emails SET forwarded_at = ? WHERE id = ?",
			at,
			id,
		);
	}

	async searchEmails(options: {
		query: string;
		folder?: string;
		from?: string;
		to?: string;
		date_start?: string;
		date_end?: string;
	}) {
		const { query, folder, from, to, date_start, date_end } = options;
		let qb = this.#qb
			.select<EmailData>("emails")
			.fields([
				"id",
				"subject",
				"sender",
				"recipient",
				"date",
				"read",
				"starred",
				"in_reply_to",
				"email_references",
				"thread_id",
				"folder_id",
				"replied_at",
				"forwarded_at",
			]);

		const folderId = folder ? this.#resolveFolderId(folder) : undefined;
		// An unknown folder matches nothing. The subquery form this replaced
		// reached the same place by comparing folder_id against NULL.
		if (folder && !folderId) return [];
		if (folderId) qb = qb.where("folder_id = ?", folderId);

		// What was typed is looked for as typed: `%` and `_` in it were LIKE
		// wildcards, so "100%" matched every message containing "100".
		const like = (text: string) =>
			`%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

		if (from) {
			qb = qb.where("sender LIKE ? ESCAPE '\\'", like(from));
		}

		if (to) {
			qb = qb.where("recipient LIKE ? ESCAPE '\\'", like(to));
		}

		if (date_start) {
			qb = qb.where("date >= ?", date_start);
		}

		if (date_end) {
			qb = qb.where("date <= ?", date_end);
		}

		qb = qb.where("(subject LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')", [
			like(query),
			like(query),
		]);

		// Newest first and bounded: it used to return every match, which for a
		// short query on a large mailbox is the whole mailbox, bodies scanned
		// and all, in one response.
		const result = qb.orderBy("date DESC").limit(SEARCH_LIMIT).execute();

		return (
			result.results?.map((email) => ({
				...email,
				read: !!email.read,
				starred: !!email.starred,
			})) ?? []
		);
	}

	async createEmail(
		folder: string,
		email: EmailData,
		attachments: AttachmentData[],
	) {
		const now = new Date().toISOString();
		// One statement for every attachment row bound seven variables a row
		// and went over MAX_BOUND at the fifteenth: a message with that many
		// was refused after its email row was already written, so a sent one
		// had gone out and was missing from Sent, and a received one left its
		// attachment objects in R2 with no row to reach them by. So the rows go
		// in runs that fit, and the message and its rows are written together
		// or not at all.
		const columns = attachments[0] ? Object.keys(attachments[0]).length : 1;
		const perStatement = Math.max(1, Math.floor(MAX_BOUND / columns));
		// In the same step as the write -- nothing is awaited between them --
		// so a deletion cannot close the mailbox between the question and the
		// insert. Answered rather than thrown: the caller has bucket objects
		// to take back.
		if (
			this.ctx.storage.sql.exec("SELECT 1 FROM mailbox_closed").toArray()
				.length > 0
		) {
			return MAILBOX_CLOSED;
		}
		this.ctx.storage.transactionSync(() => {
			this.#qb
				.insert({
					tableName: "emails",
					data: {
						...email,
						folder_id: folder,
						received_at: now,
						spam_since: folder === "spam" ? now : null,
					},
				})
				.execute();

			for (const run of chunksOf(attachments, perStatement)) {
				this.#qb
					.insert({
						tableName: "attachments",
						data: run as any,
					})
					.execute();
			}
		});
	}
}
