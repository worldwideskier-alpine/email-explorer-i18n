import { contentJson, fromHono, OpenAPIRoute } from "chanfana";
import { type Context, Hono } from "hono";
import PostalMime from "postal-mime";
import { z } from "zod";
import { getResendKeySource, setResendApiKey } from "./app-settings";
import { opensInline } from "./attachment-inline";
import { backupKeyPrefix } from "./auto-backup";
import { listBackups } from "./backup-writer";
import { classifyWithClaude } from "./claude-spam-filter";
import {
	ACCESS_CHECK_HEADER,
	checkAccess,
	NO_TOKEN,
} from "./cloudflare-access";
import { repairedOnOpen, subjectsRepairedInList } from "./decoding-repair";
import { recoveryFromEmail } from "./deployment-config";
import { ingestEmailIntoMailbox } from "./email-ingest";
import { ensureLegacyMailboxGrants } from "./legacy-grants";
import { deviceCookie, deviceHash, newDeviceToken } from "./login-device";
import { buildPasswordResetEmail, MAIL_LOCALES } from "./mail-templates";
import { personHoldsMailbox, sendsAsMailbox } from "./mailbox-access";
import { deletedMailboxKey, holdsMailOrArchives } from "./mailbox-destroy";
import { listMailboxes } from "./mailbox-records";
import {
	getClaudeApiKey,
	isDeletionLocked,
	mergeMailboxSettings,
	recordSenderVerdict,
	redactMailboxSettings,
} from "./mailbox-settings";
import type { ExportedContact } from "./mbox";
import { renderContactsEntry, renderMboxEntry, safeMediaType } from "./mbox";
import { plainTextToHtml } from "./plain-text-to-html";
import { dismissEmailNotification } from "./push-notify";
import { rewriteJson } from "./r2-json";
import { formatAddressList } from "./recipients";
import { sendEmail } from "./resend";
import { roleOf } from "./roles";
import {
	ATTACHMENT_PATH,
	DeleteOwnLogin,
	GetMe,
	GetUsers,
	PostAdminRegister,
	PostChangeEmail,
	PostChangePassword,
	PostConfirmEmailChange,
	PostLogin,
	PostLogout,
	PostRegister,
	proveCurrentPassword,
	sessionTokenOf,
} from "./routes/auth";
import { PostDraftEmail, PutDraftEmail } from "./routes/drafts";
import { PostImportEmail } from "./routes/import";
import {
	GetVapidPublicKey,
	PostPushSubscribe,
	PostPushUnsubscribe,
} from "./routes/push";
import { PostForwardEmail, PostReplyEmail } from "./routes/reply-forward";
import {
	DeleteAccount,
	DeleteTurnstile,
	GetAccounts,
	GetAttachmentSweep,
	GetMaintenance,
	GetMaintenanceHistory,
	GetRecoverySender,
	GetTurnstile,
	PostAccount,
	PostAccountLock,
	PostAccountPassword,
	PostAttachmentPurge,
	PostAttachmentRepair,
	PostTurnstileVerify,
	PutRecoverySender,
	PutTurnstile,
} from "./routes/root";
import { firingOf, runScheduledMaintenance } from "./scheduled-run";
import { CONTACT_NAME_MAX, senderNameFromOriginal } from "./sender-name";
import { keepSentCopy, prepareAttachments } from "./sent-copy";
import { slugify } from "./slugify";
import { recheckObject } from "./spam-recheck";
import { spamStagesOf } from "./spam-stages";
import {
	clientIp,
	passwordResetThrottleRules,
	retryAfterSeconds,
} from "./throttle";
import { storedTurnstile, turnstileRefusal } from "./turnstile";
import type { EmailExplorerOptions, Env, Session } from "./types";

type AppContext = Context<{ Bindings: Env; Variables: { session?: Session } }>;

export { MailboxDO } from "./durableObject";

import { MAILBOX_CLOSED } from "./durableObject";

// Schemas
const MailboxSchema = z.object({
	id: z.string(),
	email: z.string(),
	name: z.string(),
});

const MailboxDetailsSchema = z.object({
	id: z.string(),
	email: z.string(),
	name: z.string(),
	settings: z.record(z.string(), z.any()),
	/**
	 * Whether the second-stage spam check is still working. Timestamps and a
	 * reason code -- never the API key, and never the upstream error text.
	 * The detail is the one exception and a narrow one: it is the classifier's
	 * own reply, and only when that reply could not be read as a verdict.
	 */
	spamCheck: z.object({
		lastSuccessAt: z.string().nullable(),
		/**
		 * Who answered the last check that worked, and from where. Here so the
		 * colo of a check that worked can be set beside the colo of one that was
		 * refused; see ClassifyResult.via.
		 */
		lastSuccessVia: z.string().nullable(),
		lastFailureAt: z.string().nullable(),
		lastFailureReason: z.string().nullable(),
		lastFailureDetail: z.string().nullable(),
		/**
		 * Messages of the last two weeks the check never judged, still in the
		 * inbox; null when that could not be asked. See MailboxDO.leftUnjudged.
		 */
		leftUnjudged: z.number().nullable(),
	}),
});

const UpdateMailboxRequestSchema = z.object({
	settings: z.record(z.string(), z.any()),
});

/**
 * One mailbox, as every route that returns one returns it.
 *
 * Built in one place because the client treats these responses as
 * interchangeable: it replaces its whole copy of the mailbox with whatever a
 * save hands back. When the save left `spamCheck` out -- it was optional in
 * the schema, so nothing complained -- saving the key blanked the health line
 * on screen and the line came back on reload, because the record had never
 * changed. A response that describes the same thing has to carry the same
 * fields, and the way to keep that true is to have only one of them.
 */
async function mailboxResponse(
	env: Env,
	mailboxId: string,
	settings: { fromName?: string } | null | undefined,
) {
	const mailbox = env.MAILBOX.get(env.MAILBOX.idFromName(mailboxId));
	const [health, leftUnjudged] = await Promise.all([
		mailbox.getSpamCheckHealth(),
		// A number beside the mailbox, never the reason it cannot be opened:
		// an object still on the code from before a deploy has no such method.
		mailbox.leftUnjudged(mailboxId).catch(() => null),
	]);
	return {
		id: mailboxId,
		name: settings?.fromName || mailboxId,
		email: mailboxId,
		settings: redactMailboxSettings(settings),
		// How the second-stage spam check has been going. It fails open, so
		// without this the screen shows a configured key whether the check is
		// working or has been rejected on every message for a week.
		spamCheck: { ...health, leftUnjudged },
	};
}

const CreateMailboxRequestSchema = z.object({
	email: z.string().email(),
	name: z.string().min(1),
	settings: z.record(z.string(), z.any()).optional(),
});

const ErrorResponseSchema = z.object({
	error: z.string(),
});

const ForgotPasswordRequestSchema = z.object({
	email: z.string().email(),
	// Which language to write the recovery mail in. The dashboard sends the
	// locale it is currently displaying, so MAIL_LOCALES has to cover every
	// language the picker offers: a code missing from it is rejected here with
	// a 400 and no mail is sent at all. Anything else -- an older cached page,
	// a direct API call -- falls back (see resolveMailLocale).
	locale: z.enum(MAIL_LOCALES).optional(),
	// From the Turnstile widget, when root has turned it on; see turnstile.ts.
	turnstileToken: z.string().optional(),
});

const ResetPasswordRequestSchema = z.object({
	token: z.string(),
	newPassword: z.string().min(8),
});

const AppSettingsResponseSchema = z.object({
	auth: z.object({
		registerEnabled: z.boolean(),
	}),
	accountRecovery: z.object({
		enabled: z.boolean(),
	}),
	// The site key the sign-in forms render the widget with, or null when
	// root has not turned Turnstile on. Public by nature: it is in the page.
	turnstile: z.object({
		siteKey: z.string().nullable(),
	}),
	// Which version of the Worker answered, so the deploy can ask whether the
	// one it published is the one running; null where there is no binding.
	version: z.string().nullable(),
});

const EmailMetadataSchema = z.object({
	id: z.string(),
	subject: z.string(),
	sender: z.string(),
	recipient: z.string(),
	cc: z.string().nullable().optional(),
	bcc: z.string().nullable().optional(),
	date: z.string(),
	read: z.boolean(),
	starred: z.boolean(),
	in_reply_to: z.string().nullable().optional(),
	email_references: z.string().nullable().optional(),
	thread_id: z.string().nullable().optional(),
	replied_at: z.string().nullable().optional(),
	forwarded_at: z.string().nullable().optional(),
});

const AttachmentSchema = z.object({
	id: z.string(),
	filename: z.string(),
	mimetype: z.string(),
	size: z.number(),
	content_id: z.string().optional(),
	disposition: z.string().optional(),
	/** Served to be shown in the browser; see attachment-inline.ts. */
	opensInline: z.boolean(),
});

const EmailSchema = EmailMetadataSchema.extend({
	body: z.string().nullable(),
	attachments: z.array(AttachmentSchema),
});

const SendEmailRequestSchema = z
	.object({
		// At least one address: the array form would otherwise let an empty
		// list through, which the single-string form never could.
		to: z.union([z.string().email(), z.array(z.string().email()).min(1)]),
		cc: z.union([z.string().email(), z.array(z.string().email())]).optional(),
		bcc: z.union([z.string().email(), z.array(z.string().email())]).optional(),
		from: z.string().email(),
		subject: z.string(),
		html: z.string().optional(),
		text: z.string().optional(),
		attachments: z
			.array(
				z.object({
					content: z.string(), // base64 encoded
					filename: z.string(),
					type: z.string(),
					disposition: z.enum(["attachment", "inline"]),
					contentId: z.string().optional(),
				}),
			)
			.optional(),
		in_reply_to: z.string().optional(),
		references: z.array(z.string()).optional(),
		thread_id: z.string().optional(),
	})
	.refine((data) => data.html || data.text, {
		message: "Either 'html' or 'text' must be provided",
	});

const SendEmailResponseSchema = z.object({
	id: z.string(),
	status: z.string(),
	/** False when the message left but its copy in Sent could not be kept. */
	saved: z.boolean().optional(),
});

const UpdateEmailStatusRequestSchema = z.object({
	read: z.boolean().optional(),
	starred: z.boolean().optional(),
});

const MoveEmailRequestSchema = z.object({
	folderId: z.string(),
});

const SpamVerdictRequestSchema = z.object({
	verdict: z.enum(["spam", "not-spam"]),
});

const SuccessResponseSchema = z.object({
	status: z.string(),
});

const FolderSchema = z.object({
	id: z.string(),
	name: z.string(),
	unreadCount: z.number(),
});

const CreateFolderRequestSchema = z.object({
	name: z.string(),
});

const UpdateFolderRequestSchema = z.object({
	name: z.string(),
});

const ContactSchema = z.object({
	id: z.number(),
	name: z.string().nullable(),
	email: z.string(),
});

/**
 * A contact is somebody to write to, so its address is one the send routes
 * take, in the one spelling every address here has: stored as typed, `A@x`
 * and `a@x` were two contacts, and "not an address" was one.
 */
const ContactEmail = z.string().trim().toLowerCase().max(320).email();
const ContactName = z.string().trim().max(CONTACT_NAME_MAX);

const CreateContactRequestSchema = z.object({
	name: ContactName.optional(),
	email: ContactEmail,
});

const UpdateContactRequestSchema = z.object({
	name: ContactName.optional(),
	email: ContactEmail.optional(),
});

// Routes
class GetMailboxes extends OpenAPIRoute {
	schema = {
		summary: "List all mailboxes",
		operationId: "listMailboxes",
		tags: ["Mailboxes"],
		responses: {
			"200": {
				description: "List of mailboxes",
				...contentJson(z.array(MailboxSchema)),
			},
		},
	};

	async handle(c: AppContext) {
		const session = c.get("session");

		const summary = (id: string, settings: { fromName?: string } | null) => ({
			id,
			name: settings?.fromName || id,
			email: id,
		});

		// Before answering, make sure every mailbox that predates the grant
		// model has an owner. This is the screen where a missing grant would
		// first be visible, and now that the administrator bypass below is
		// gone it is the only thing standing between a deployment upgrading
		// into this and an empty mailbox list. Runs once; see legacy-grants.
		await ensureLegacyMailboxGrants(c.env);

		// Unreachable today -- the gate in fetch() answers 401 first -- and
		// it used to list every mailbox in the deployment, "authentication
		// switched off" being an option that no longer exists. A route that
		// loses its gate should show nothing, not everything.
		if (!session) {
			return c.json({ error: "Unauthorized" }, 401);
		}

		// Otherwise: the mailboxes this person holds. It used to be
		// "everything, if the account carries the admin flag", which reads as
		// one person's own estate only while the deployment holds one person
		// -- a second person made administrator saw the first one's mail.
		//
		// Read from the person's grants rather than by listing every mailbox
		// in the deployment and filtering: that read one settings object per
		// mailbox of every person on every call, and a single listing stops
		// at 1000 keys, past which people's mailboxes silently disappeared.
		// A grant whose mailbox has no settings object is a deleted mailbox,
		// and is left out.
		const authDO = c.env.MAILBOX.get(c.env.MAILBOX.idFromName("AUTH"));
		const held = await authDO.getPersonMailboxes(session.userId);
		const found = await Promise.all(
			held.map(async (id) => {
				const stored = await c.env.BUCKET.get(`mailboxes/${id}.json`);
				return stored
					? summary(id, await stored.json<{ fromName?: string }>())
					: null;
			}),
		);
		return c.json(
			found
				.filter((m): m is NonNullable<typeof m> => m !== null)
				.sort((x, y) => x.id.localeCompare(y.id)),
		);
	}
}

class GetMailbox extends OpenAPIRoute {
	schema = {
		summary: "Get a single mailbox",
		operationId: "getMailbox",
		tags: ["Mailboxes"],
		request: {
			params: z.object({
				mailboxId: z.string(),
			}),
		},
		responses: {
			"200": {
				description: "Mailbox details",
				...contentJson(MailboxDetailsSchema),
			},
			"404": { description: "Not found", ...contentJson(ErrorResponseSchema) },
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId } = data.params;
		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.get(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}
		const settings = await obj.json<{ fromName?: string }>();

		return c.json(await mailboxResponse(c.env, mailboxId, settings));
	}
}

class PutMailbox extends OpenAPIRoute {
	schema = {
		summary: "Update a mailbox",
		operationId: "updateMailbox",
		tags: ["Mailboxes"],
		request: {
			params: z.object({
				mailboxId: z.string(),
			}),
			body: contentJson(UpdateMailboxRequestSchema),
		},
		responses: {
			"200": {
				description: "Updated mailbox",
				...contentJson(MailboxDetailsSchema),
			},
			"404": { description: "Not found", ...contentJson(ErrorResponseSchema) },
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId } = data.params;
		const { settings: incomingSettings } = data.body;
		const key = `mailboxes/${mailboxId}.json`;

		// Conditional on the object being the one merged onto: a verdict or the
		// nightly run writing the same object in between used to be erased.
		const mergedSettings = await rewriteJson<Record<string, any>>(
			c.env.BUCKET,
			key,
			(existing) =>
				existing ? mergeMailboxSettings(existing, incomingSettings) : undefined,
		);
		if (!mergedSettings) {
			return c.json({ error: "Not found" }, 404);
		}

		return c.json(await mailboxResponse(c.env, mailboxId, mergedSettings));
	}
}

/** R2 delete accepts up to 1000 keys per call. */
const R2_DELETE_BATCH = 1000;

async function deleteKeysInBatches(
	bucket: R2Bucket,
	keys: string[],
): Promise<void> {
	for (let i = 0; i < keys.length; i += R2_DELETE_BATCH) {
		await bucket.delete(keys.slice(i, i + R2_DELETE_BATCH));
	}
}

/**
 * Removes every R2 object belonging to the given emails: the stored raw
 * message and any attachments.
 *
 * Attachment keys are `attachments/{emailId}/{attachmentId}/{filename}`, so
 * they're found by scanning the prefix once and keeping the ones whose email
 * id belongs to this mailbox -- listing per email instead would burn one
 * subrequest per message.
 */
async function deleteEmailObjects(
	bucket: R2Bucket,
	emailIds: string[],
): Promise<{ rawDeleted: number; attachmentsDeleted: number }> {
	const ids = new Set(emailIds);

	const rawKeys = emailIds.map((id) => `raw/${id}.eml`);
	await deleteKeysInBatches(bucket, rawKeys);

	const attachmentKeys: string[] = [];
	let cursor: string | undefined;
	do {
		const listed = await bucket.list({ prefix: "attachments/", cursor });
		for (const obj of listed.objects) {
			const emailId = obj.key.split("/")[1];
			if (emailId && ids.has(emailId)) attachmentKeys.push(obj.key);
		}
		cursor = listed.truncated ? listed.cursor : undefined;
	} while (cursor);
	await deleteKeysInBatches(bucket, attachmentKeys);

	return {
		rawDeleted: rawKeys.length,
		attachmentsDeleted: attachmentKeys.length,
	};
}

class DeleteMailbox extends OpenAPIRoute {
	schema = {
		summary: "Delete a mailbox",
		operationId: "deleteMailbox",
		tags: ["Mailboxes"],
		request: {
			params: z.object({
				mailboxId: z.string(),
			}),
			query: z.object({
				// Opt-in: also destroy the stored mail. Without it the mailbox
				// is only unlisted, exactly as before, and the messages stay
				// recoverable by recreating the mailbox.
				purge: z.enum(["true", "false"]).optional(),
			}),
		},
		responses: {
			"204": { description: "Deleted successfully" },
			"404": { description: "Not found", ...contentJson(ErrorResponseSchema) },
			"423": {
				description: "Mailbox is protected from deletion",
				...contentJson(ErrorResponseSchema),
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId } = data.params;
		const purge = data.query?.purge === "true";
		const key = `mailboxes/${mailboxId}.json`;

		const obj = await c.env.BUCKET.get(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		const settings = await obj.json<Record<string, any>>();
		if (isDeletionLocked(settings)) {
			return c.json({ error: "Mailbox is protected from deletion" }, 423);
		}

		if (purge) {
			const ns = c.env.MAILBOX;
			const stub = ns.get(ns.idFromName(mailboxId));

			// Closed before the ids are read, so that nothing delivered after
			// the read is left behind by the wipe. See 12_mailbox_closed.
			await stub.closeMailbox();
			// Collect the ids first: destroying the DO takes the only record
			// of which R2 objects belonged to this mailbox with it.
			const emailIds = await stub.listAllEmailIds();
			await deleteEmailObjects(c.env.BUCKET, emailIds);
			await stub.destroyMailbox();
		}

		// What this does not remove, purged or not, is the archives and who
		// holds the mailbox. The archives survive on purpose: they are how
		// mail destroyed from a stolen session comes back (see
		// auto-backup.ts). The holder survives with them, because the
		// archives are theirs -- this used to revoke the grant, which left
		// the archives belonging to nobody, and PostMailbox then gave the
		// address, archives and all, to whoever registered it next.
		//
		// The settings are kept too, for the holder to have back when they
		// recreate the address. Without them the backup count -- which may
		// only rise -- came back at the minimum, and the next nightly run
		// rotated the archives down to it.
		await c.env.BUCKET.put(
			deletedMailboxKey(mailboxId),
			JSON.stringify(settings),
		);
		await c.env.BUCKET.delete(key);

		return c.body(null, 204);
	}
}

class PostMailbox extends OpenAPIRoute {
	schema = {
		summary: "Create a new mailbox",
		operationId: "createMailbox",
		tags: ["Mailboxes"],
		request: {
			body: contentJson(CreateMailboxRequestSchema),
		},
		responses: {
			"201": {
				description: "Mailbox created successfully",
				...contentJson(MailboxDetailsSchema),
			},
			"400": {
				description: "Bad request",
				...contentJson(ErrorResponseSchema),
			},
			"409": {
				description: "Mailbox already exists",
				...contentJson(ErrorResponseSchema),
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { name, settings } = data.body;
		// One spelling per address. Stored as typed, `Alice@x` and `alice@x`
		// were two mailboxes: the holder checks below compare exactly, so a
		// second person could register a capitalised copy of an address that
		// was not theirs -- and sending, which compares without case, then let
		// them send as the original. Inbound mail is filed by the lowercased
		// envelope recipient, so a capitalised mailbox also received nothing.
		const email = data.body.email.trim().toLowerCase();

		const key = `mailboxes/${email}.json`;

		// Check if mailbox already exists
		const existing = await c.env.BUCKET.head(key);
		if (existing) {
			return c.json({ error: "Mailbox already exists" }, 409);
		}

		// An address with no settings object is not necessarily free. A
		// mailbox deleted without purge keeps its mail and its holder, and
		// this route used to give it to whoever asked next: measured, a
		// second administrator registered the address and read the first
		// one's mail, and the first went on reading the second's. Only the
		// person who holds it may bring it back; and an address nobody holds
		// that still has mail or archives -- left from before grants existed
		// -- is given to nobody, because nothing says whose it was.
		const session = c.get("session");
		if (!session) return c.json({ error: "Unauthorized" }, 401);
		await ensureLegacyMailboxGrants(c.env);
		const authDO = c.env.MAILBOX.get(c.env.MAILBOX.idFromName("AUTH"));
		const holders = await authDO.getUserIdsForMailbox(email);
		if (holders.length > 0 && !holders.includes(session.userId)) {
			return c.json({ error: "Mailbox already exists" }, 409);
		}
		if (holders.length === 0 && (await holdsMailOrArchives(c.env, email))) {
			return c.json({ error: "Mailbox already exists" }, 409);
		}

		// Default settings
		const defaultSettings = {
			fromName: name,
			// New mailboxes start protected; deleting one is a deliberate
			// two-step (unlock, then delete). See isDeletionLocked.
			deletionLocked: true,
			forwarding: {
				enabled: false,
				email: "",
			},
			signature: {
				enabled: false,
				text: "",
			},
			autoReply: {
				enabled: false,
				subject: "",
				message: "",
			},
		};

		// What was there before it was deleted, if anything, is the base; the
		// caller's settings go through the same merge as an update, so a
		// create cannot lower the backup count or write a run history.
		const kept = await c.env.BUCKET.get(deletedMailboxKey(email));
		const base = kept
			? { ...defaultSettings, ...(await kept.json<Record<string, any>>()) }
			: defaultSettings;
		const finalSettings = mergeMailboxSettings(base, { ...base, ...settings });

		// Whoever registered it holds it -- the person, not the login, so it
		// stays theirs when they change which address they sign in with.
		// Claimed before anything is written, in one step inside the auth
		// object: the checks above are several awaits old by now, and two
		// people creating the same new address at once both passed them.
		// It also refuses somebody else's sign-in address, whose reset link
		// this mailbox would receive; see claimMailboxForPersonOf.
		if (!(await authDO.claimMailboxForPersonOf(session.userId, email))) {
			return c.json({ error: "Mailbox already exists" }, 409);
		}

		// Save mailbox settings to R2
		await c.env.BUCKET.put(key, JSON.stringify(finalSettings));

		// Initialize the durable object for this mailbox
		const ns = c.env.MAILBOX;
		const id = ns.idFromName(email);
		const stub = ns.get(id);

		// Trigger first run of the durable object to initialize database, and
		// take mail again if an earlier deletion closed it.
		await stub.reopenMailbox();

		if (kept) await c.env.BUCKET.delete(deletedMailboxKey(email));

		// The same shape as the other two, even though a mailbox created a
		// moment ago has nothing to report: one shape is what keeps a client
		// from losing a field by taking one response for another.
		return c.json(await mailboxResponse(c.env, email, finalSettings), 201);
	}
}

class GetEmails extends OpenAPIRoute {
	schema = {
		summary: "List emails in a mailbox",
		operationId: "listEmails",
		tags: ["Emails"],
		request: {
			params: z.object({
				mailboxId: z.string(),
			}),
			query: z.object({
				folder: z.string().optional(),
				// Bounded: SQLite reads LIMIT -1 as no limit at all, so an
				// unbounded integer here returned a whole mailbox in one go.
				page: z.number().int().min(1).optional(),
				limit: z.number().int().min(1).max(5000).optional(),
				sortColumn: z
					.enum([
						"id",
						"subject",
						"sender",
						"recipient",
						"date",
						"read",
						"starred",
					])
					.optional(),
				sortDirection: z.enum(["ASC", "DESC"]).optional(),
				filter: z.string().optional(),
			}),
		},
		responses: {
			"200": {
				description: "List of email metadata",
				...contentJson(z.array(EmailMetadataSchema)),
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId } = data.params;
		const { folder, page, limit, sortColumn, sortDirection } = data.query;

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		const ns = c.env.MAILBOX;
		const id = ns.idFromName(mailboxId);
		const stub = ns.get(id);

		const emails = await stub.getEmails({
			folder,
			page,
			limit,
			sortColumn,
			sortDirection,
		});

		// Once per mailbox, its last week of unread inbox is offered to the
		// spam recheck schedule (spam-recheck.ts, offerRecentForRecheck),
		// behind the answer: started by its holder reading the list rather
		// than by anything the deploy would have to do. Free after the first
		// time -- one stored flag in the mailbox's own object.
		c.executionCtx.waitUntil(
			stub
				.offerRecentForRecheck(mailboxId)
				.catch((e) => console.error("Could not offer recent mail:", e)),
		);

		// A subject stored before a fix to how mail is decoded is put right
		// from its original's header; see decoding-repair.ts.
		return c.json(await subjectsRepairedInList(c.env, stub, emails));
	}
}

class PostEmail extends OpenAPIRoute {
	schema = {
		summary: "Send an email",
		operationId: "sendEmail",
		tags: ["Emails"],
		request: {
			params: z.object({
				mailboxId: z.string(),
			}),
			body: contentJson(SendEmailRequestSchema),
		},
		responses: {
			"201": {
				description: "Email sent successfully",
				...contentJson(SendEmailResponseSchema),
			},
			"400": {
				description: "Bad request",
				...contentJson(ErrorResponseSchema),
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId } = data.params;
		const {
			to,
			cc,
			bcc,
			from,
			subject,
			html,
			text,
			attachments,
			in_reply_to,
			references,
			thread_id,
		} = data.body;

		if (!sendsAsMailbox(from, mailboxId)) {
			return c.json({ error: "The sender must be this mailbox" }, 403);
		}

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		// Asked before the message leaves; see sent-copy.ts.
		const prepared = prepareAttachments(attachments);
		if (!prepared) {
			return c.json({ error: "An attachment is not valid base64" }, 400);
		}

		try {
			await sendEmail(
				c.env,
				{
					from,
					to,
					cc,
					bcc,
					subject,
					text,
					html,
					attachments: attachments?.map((att) => ({
						filename: att.filename,
						content: att.content,
						type: att.type,
						disposition: att.disposition,
						contentId: att.contentId,
					})),
					inReplyTo: in_reply_to,
					references: references,
				},
				// Sent by whoever holds this mailbox, and billed to their key.
				c.get("session")?.personId,
			);
		} catch (e) {
			return c.json({ error: (e as Error).message }, 500);
		}

		const messageId = crypto.randomUUID();

		const ns = c.env.MAILBOX;
		const id = ns.idFromName(mailboxId);
		const stub = ns.get(id);

		const saved = await keepSentCopy(
			c.env,
			stub,
			messageId,
			{
				subject,
				sender: from,
				recipient: formatAddressList(to) ?? "",
				cc: formatAddressList(cc),
				bcc: formatAddressList(bcc),
				date: new Date().toISOString(),
				body: html || (text ? plainTextToHtml(text) : ""),
				in_reply_to: in_reply_to || null,
				email_references: references ? JSON.stringify(references) : null,
				thread_id: thread_id || in_reply_to || messageId,
			},
			prepared,
		);

		// Sent either way: a 500 here would invite a second send.
		return c.json({ id: messageId, status: "sent", saved }, 201);
	}
}

class GetEmail extends OpenAPIRoute {
	schema = {
		summary: "Get a single email",
		operationId: "getEmail",
		tags: ["Emails"],
		request: {
			params: z.object({
				mailboxId: z.string(),
				id: z.string(),
			}),
		},
		responses: {
			"200": { description: "Email details", ...contentJson(EmailSchema) },
			"404": { description: "Not found", ...contentJson(ErrorResponseSchema) },
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId, id } = data.params;

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		const ns = c.env.MAILBOX;
		const doId = ns.idFromName(mailboxId);
		const stub = ns.get(doId);

		const stored = await stub.getEmail(id);

		if (!stored) {
			return c.json({ error: "Email not found" }, 404);
		}

		// Stored before a fix to how mail is decoded, a message is read again
		// from its original here and put right; see decoding-repair.ts.
		const email = await repairedOnOpen(c.env, stub, id, stored);

		// The screen offers "open in a new tab" for exactly what the
		// attachment route serves inline, so it is decided in one place.
		return c.json({
			...email,
			attachments: email.attachments.map(
				(attachment: { mimetype?: string | null }) => ({
					...attachment,
					opensInline: opensInline(attachment.mimetype),
				}),
			),
		});
	}
}

class PutEmail extends OpenAPIRoute {
	schema = {
		summary: "Update an email",
		operationId: "updateEmail",
		tags: ["Emails"],
		request: {
			params: z.object({
				mailboxId: z.string(),
				id: z.string(),
			}),
			body: contentJson(UpdateEmailStatusRequestSchema),
		},
		responses: {
			"200": {
				description: "Updated email metadata",
				...contentJson(EmailMetadataSchema),
			},
			"404": { description: "Not found", ...contentJson(ErrorResponseSchema) },
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId, id } = data.params;
		const { read, starred } = data.body;

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		const ns = c.env.MAILBOX;
		const doId = ns.idFromName(mailboxId);
		const stub = ns.get(doId);

		const email = await stub.updateEmail(id, { read, starred });

		if (!email) {
			return c.json({ error: "Email not found" }, 404);
		}

		if (read === true && (await stub.takeNotified(id))) {
			await dismissEmailNotification(c.env, mailboxId, id);
		}

		return c.json(email);
	}
}

class DeleteEmail extends OpenAPIRoute {
	schema = {
		summary: "Delete an email",
		operationId: "deleteEmail",
		tags: ["Emails"],
		request: {
			params: z.object({
				mailboxId: z.string(),
				id: z.string(),
			}),
		},
		responses: {
			"204": { description: "Deleted successfully" },
			"404": { description: "Not found", ...contentJson(ErrorResponseSchema) },
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId, id } = data.params;

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		const ns = c.env.MAILBOX;
		const doId = ns.idFromName(mailboxId);
		const stub = ns.get(doId);

		// The R2 keys below carry the email id and no mailbox, so they are
		// this mailbox's to delete only if the message is. Without asking,
		// anyone holding a mailbox deleted another's original by its id.
		if (!(await stub.getEmail(id))) {
			return c.json({ error: "Not found" }, 404);
		}

		const announced = await stub.takeNotified(id);
		const attachments = (await stub.deleteEmail(id)) ?? [];

		if (attachments.length > 0) {
			const keys = attachments.map(
				(att) => `attachments/${id}/${att.id}/${att.filename}`,
			);
			await c.env.BUCKET.delete(keys);
		}
		await c.env.BUCKET.delete(`raw/${id}.eml`);

		// The message is gone for good, so a notification pointing at it would
		// only lead nowhere. Clear it from every device.
		if (announced) await dismissEmailNotification(c.env, mailboxId, id);

		return c.body(null, 204);
	}
}

class PostMoveEmail extends OpenAPIRoute {
	schema = {
		summary: "Move an email to a folder",
		operationId: "moveEmail",
		tags: ["Emails"],
		request: {
			params: z.object({
				mailboxId: z.string(),
				id: z.string(),
			}),
			body: contentJson(MoveEmailRequestSchema),
		},
		responses: {
			"200": {
				description: "Moved successfully",
				...contentJson(SuccessResponseSchema),
			},
			"400": {
				description: "Bad request",
				...contentJson(ErrorResponseSchema),
			},
			"404": { description: "Not found", ...contentJson(ErrorResponseSchema) },
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId, id } = data.params;
		const { folderId } = data.body;

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		const ns = c.env.MAILBOX;
		const doId = ns.idFromName(mailboxId);
		const stub = ns.get(doId);

		// Drafts are written, not received: a message moved there opens in the
		// composer (outside the sandboxed frame, images on) and is deleted
		// when "sent". Only the draft routes put anything in that folder.
		if (folderId === "draft") {
			return c.json({ error: "Cannot move a message into drafts" }, 400);
		}

		const moved = await stub.moveEmail(id, folderId);

		if (moved === "no-folder") {
			return c.json({ error: "Folder not found" }, 400);
		}
		if (moved === "no-message") {
			return c.json({ error: "Not found" }, 404);
		}

		// Binning or filing something as spam means the user has dealt with it,
		// so the notification should go even though the mail stays unread.
		// Other destinations (archive, custom folders) are left alone for now.
		if (
			(folderId === "trash" || folderId === "spam") &&
			(await stub.takeNotified(id))
		) {
			await dismissEmailNotification(c.env, mailboxId, id);
		}

		return c.json({ status: "moved" });
	}
}

class PostEmailSpamVerdict extends OpenAPIRoute {
	schema = {
		summary:
			"Mark an email's sender as spam or not-spam, and move the email accordingly",
		operationId: "setEmailSpamVerdict",
		tags: ["Emails"],
		request: {
			params: z.object({
				mailboxId: z.string(),
				id: z.string(),
			}),
			body: contentJson(SpamVerdictRequestSchema),
		},
		responses: {
			"200": {
				description: "Verdict recorded and email moved",
				...contentJson(SuccessResponseSchema),
			},
			"404": { description: "Not found", ...contentJson(ErrorResponseSchema) },
			"409": {
				description: "The message is this mailbox's own (Sent or Drafts)",
				...contentJson(ErrorResponseSchema),
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId, id } = data.params;
		const { verdict } = data.body;

		const ns = c.env.MAILBOX;
		const doId = ns.idFromName(mailboxId);
		const stub = ns.get(doId);

		const email = (await stub.getEmail(id)) as any;
		if (!email) {
			return c.json({ error: "Email not found" }, 404);
		}

		// The verdict is recorded against the sender, and this mailbox's own
		// mail has this mailbox as its sender: "spam" on a sent message put the
		// mailbox's own address on its block list, which filed every later
		// message from it as spam and moved the sent copy where the purge
		// deletes. The screen does not offer it; this is for a request that
		// does not come from the screen.
		const own =
			email.folder_id === "sent" ||
			email.folder_id === "draft" ||
			String(email.sender ?? "")
				.trim()
				.toLowerCase() === mailboxId.toLowerCase();
		if (own) {
			return c.json(
				{ error: "This mailbox's own mail has no spam verdict" },
				409,
			);
		}

		const senderVerdict = verdict === "spam" ? "spam" : "inbox";
		await recordSenderVerdict(c.env, mailboxId, email.sender, senderVerdict);
		await stub.moveEmail(id, senderVerdict);

		if (verdict === "spam" && (await stub.takeNotified(id))) {
			// The mail has been dealt with, so drop the notification still
			// sitting on the phone. Read state is deliberately left alone: it
			// stays unread in the spam folder.
			await dismissEmailNotification(c.env, mailboxId, id);
		}

		return c.json({ status: "moved" });
	}
}

class GetFolders extends OpenAPIRoute {
	schema = {
		summary: "List all folders",
		operationId: "listFolders",
		tags: ["Folders"],
		request: {
			params: z.object({
				mailboxId: z.string(),
			}),
		},
		responses: {
			"200": {
				description: "List of folders",
				...contentJson(z.array(FolderSchema)),
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId } = data.params;

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		const ns = c.env.MAILBOX;
		const id = ns.idFromName(mailboxId);
		const stub = ns.get(id);

		const folders = await stub.getFolders();

		return c.json(folders);
	}
}

class PostFolder extends OpenAPIRoute {
	schema = {
		summary: "Create a folder",
		operationId: "createFolder",
		tags: ["Folders"],
		request: {
			params: z.object({
				mailboxId: z.string(),
			}),
			body: contentJson(CreateFolderRequestSchema),
		},
		responses: {
			"201": { description: "Folder created", ...contentJson(FolderSchema) },
			"400": {
				description: "Bad request",
				...contentJson(ErrorResponseSchema),
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId } = data.params;
		const { name } = data.body;

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		const ns = c.env.MAILBOX;
		const doId = ns.idFromName(mailboxId);
		const stub = ns.get(doId);

		const slug = slugify(name);
		const newFolder = await stub.createFolder(slug, name);

		if (!newFolder) {
			return c.json({ error: "Folder with this name already exists" }, 409);
		}

		return c.json(newFolder, 201);
	}
}

class PutFolder extends OpenAPIRoute {
	schema = {
		summary: "Update a folder",
		operationId: "updateFolder",
		tags: ["Folders"],
		request: {
			params: z.object({
				mailboxId: z.string(),
				id: z.string(),
			}),
			body: contentJson(UpdateFolderRequestSchema),
		},
		responses: {
			"200": { description: "Updated folder", ...contentJson(FolderSchema) },
			"404": { description: "Not found", ...contentJson(ErrorResponseSchema) },
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId, id } = data.params;
		const { name } = data.body;

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		const ns = c.env.MAILBOX;
		const doId = ns.idFromName(mailboxId);
		const stub = ns.get(doId);

		const updatedFolder = await stub.updateFolder(id, name);

		if (updatedFolder === "taken") {
			return c.json({ error: "Folder with this name already exists" }, 409);
		}
		if (!updatedFolder) {
			return c.json({ error: "Folder not found" }, 404);
		}

		return c.json(updatedFolder);
	}
}

class DeleteFolder extends OpenAPIRoute {
	schema = {
		summary: "Delete a folder",
		operationId: "deleteFolder",
		tags: ["Folders"],
		request: {
			params: z.object({
				mailboxId: z.string(),
				id: z.string(),
			}),
		},
		responses: {
			"204": { description: "Deleted successfully" },
			"400": {
				description: "Bad request",
				...contentJson(ErrorResponseSchema),
			},
			"404": { description: "Not found", ...contentJson(ErrorResponseSchema) },
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId, id } = data.params;

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		const ns = c.env.MAILBOX;
		const doId = ns.idFromName(mailboxId);
		const stub = ns.get(doId);

		const success = await stub.deleteFolder(id);

		if (success === "not-empty") {
			return c.json({ error: "Folder is not empty" }, 409);
		}
		if (!success) {
			return c.json({ error: "Folder not found or cannot be deleted" }, 400);
		}

		return c.body(null, 204);
	}
}

class GetContacts extends OpenAPIRoute {
	schema = {
		summary: "List all contacts",
		operationId: "listContacts",
		tags: ["Contacts"],
		request: {
			params: z.object({
				mailboxId: z.string(),
			}),
		},
		responses: {
			"200": {
				description: "List of contacts",
				...contentJson(z.array(ContactSchema)),
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId } = data.params;

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		const ns = c.env.MAILBOX;
		const id = ns.idFromName(mailboxId);
		const stub = ns.get(id);

		const contacts = await stub.getContacts();

		return c.json(contacts);
	}
}

class PostContact extends OpenAPIRoute {
	schema = {
		summary: "Create a contact",
		operationId: "createContact",
		tags: ["Contacts"],
		request: {
			params: z.object({
				mailboxId: z.string(),
			}),
			body: contentJson(CreateContactRequestSchema),
		},
		responses: {
			"201": { description: "Contact created", ...contentJson(ContactSchema) },
			"400": {
				description: "Bad request",
				...contentJson(ErrorResponseSchema),
			},
			"409": {
				description: "Another contact has this address",
				...contentJson(ErrorResponseSchema),
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId } = data.params;
		const { name, email } = data.body;

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		const ns = c.env.MAILBOX;
		const id = ns.idFromName(mailboxId);
		const stub = ns.get(id);

		const newContact = await stub.createContact({ name, email });
		if (!newContact) {
			return c.json({ error: "Contact already exists" }, 409);
		}

		return c.json(newContact, 201);
	}
}

/**
 * A contact's id as the path carries it: digits only. `parseInt` read
 * `12abc` as 12, so a mangled path changed or deleted somebody's contact.
 */
const ContactIdParam = z.string().regex(/^[1-9][0-9]{0,14}$/);

class PutContact extends OpenAPIRoute {
	schema = {
		summary: "Update a contact",
		operationId: "updateContact",
		tags: ["Contacts"],
		request: {
			params: z.object({
				mailboxId: z.string(),
				id: ContactIdParam,
			}),
			body: contentJson(UpdateContactRequestSchema),
		},
		responses: {
			"200": { description: "Updated contact", ...contentJson(ContactSchema) },
			"404": { description: "Not found", ...contentJson(ErrorResponseSchema) },
			"409": {
				description: "Another contact has this address",
				...contentJson(ErrorResponseSchema),
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId, id } = data.params;
		const { name, email } = data.body;

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		const ns = c.env.MAILBOX;
		const doId = ns.idFromName(mailboxId);
		const stub = ns.get(doId);

		const updatedContact = await stub.updateContact(Number(id), {
			name,
			email,
		});

		if (!updatedContact) {
			return c.json({ error: "Contact not found" }, 404);
		}
		if (updatedContact === "taken") {
			return c.json({ error: "Contact already exists" }, 409);
		}

		return c.json(updatedContact);
	}
}

class DeleteContact extends OpenAPIRoute {
	schema = {
		summary: "Delete a contact",
		operationId: "deleteContact",
		tags: ["Contacts"],
		request: {
			params: z.object({
				mailboxId: z.string(),
				id: ContactIdParam,
			}),
		},
		responses: {
			"204": { description: "Deleted successfully" },
			"404": { description: "Not found", ...contentJson(ErrorResponseSchema) },
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId, id } = data.params;

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		const ns = c.env.MAILBOX;
		const doId = ns.idFromName(mailboxId);
		const stub = ns.get(doId);

		// Awaited: unawaited, every delete answered 204 before it had run --
		// for an id that did not exist too -- and a failure went nowhere.
		if (!(await stub.deleteContact(Number(id)))) {
			return c.json({ error: "Contact not found" }, 404);
		}

		return c.body(null, 204);
	}
}

class GetSearch extends OpenAPIRoute {
	schema = {
		summary: "Search for emails",
		operationId: "searchEmails",
		tags: ["Search"],
		request: {
			params: z.object({
				mailboxId: z.string(),
			}),
			query: z.object({
				query: z.string(),
				folder: z.string().optional(),
				from: z.string().optional(),
				to: z.string().optional(),
				date_start: z.string().datetime().optional(),
				date_end: z.string().datetime().optional(),
			}),
		},
		responses: {
			"200": {
				description: "List of matching emails",
				...contentJson(z.array(EmailMetadataSchema)),
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId } = data.params;
		const { query, folder, from, to, date_start, date_end } = data.query;

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		const ns = c.env.MAILBOX;
		const id = ns.idFromName(mailboxId);
		const stub = ns.get(id);

		const emails = await stub.searchEmails({
			query,
			folder,
			from,
			to,
			date_start,
			date_end,
		});

		return c.json(await subjectsRepairedInList(c.env, stub, emails));
	}
}

class GetAttachment extends OpenAPIRoute {
	schema = {
		summary: "Get an email attachment",
		operationId: "getAttachment",
		tags: ["Emails"],
		request: {
			params: z.object({
				mailboxId: z.string(),
				emailId: z.string(),
				attachmentId: z.string(),
			}),
		},
		responses: {
			"200": {
				description: "Attachment file",
				content: {
					"application/octet-stream": {
						schema: z.string().openapi({ format: "binary" }),
					},
				},
			},
			"404": { description: "Not found", ...contentJson(ErrorResponseSchema) },
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId, emailId, attachmentId } = data.params ?? {};

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		const ns = c.env.MAILBOX;
		const doId = ns.idFromName(mailboxId);
		const stub = ns.get(doId);

		const attachment = await stub.getAttachment(attachmentId);

		// The row names the object -- every reader rebuilds the key from it
		// (AGENTS.md). The email id in the path has to be that row's, not just
		// any id the caller put there.
		if (!attachment || attachment.email_id !== emailId) {
			return c.json({ error: "Attachment not found" }, 404);
		}

		const attachmentKey = `attachments/${attachment.email_id}/${attachmentId}/${attachment.filename}`;
		const attachmentObj = await c.env.BUCKET.get(attachmentKey);

		if (!attachmentObj) {
			return c.json({ error: "Attachment file not found" }, 404);
		}

		/*
		 * The type and the name are the sender's text, and both were put into
		 * response headers as they stood -- the same interpolation the mbox
		 * writer had. A quote in the name ends the parameter early, so the
		 * browser saves the file under whatever the sender left before it.
		 *
		 * RFC 6266 rather than an encoded word: this is HTTP, not mail. The
		 * quoted form is the ASCII fallback and `filename*` carries the real
		 * name, which is what every current browser reads.
		 */
		const downloadName = attachment.filename.replace(/[\r\n]+/g, " ");
		const asciiName = downloadName.replace(/[^\x20-\x7e]|["\\]/g, "_");
		const headers = new Headers();
		headers.set("Content-Type", safeMediaType(attachment.mimetype));
		// A PDF or a picture is shown, and anything else saved; see
		// attachment-inline.ts for why no other type is.
		const disposition = opensInline(attachment.mimetype)
			? "inline"
			: "attachment";
		headers.set(
			"Content-Disposition",
			`${disposition}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
		);
		// The type is the sender's too, and without this a browser may read
		// the bytes as something else -- an attachment that says text/plain
		// but is script, loaded by a page of this origin.
		headers.set("X-Content-Type-Options", "nosniff");

		return new Response(attachmentObj.body, {
			headers,
		});
	}
}

class GetEmailSource extends OpenAPIRoute {
	schema = {
		summary: "Get the raw original message source (headers included)",
		operationId: "getEmailSource",
		tags: ["Emails"],
		request: {
			params: z.object({
				mailboxId: z.string(),
				emailId: z.string(),
			}),
		},
		responses: {
			"200": {
				description: "Raw email source",
				content: {
					"text/plain": {
						schema: z.string(),
					},
				},
			},
			"404": { description: "Not found", ...contentJson(ErrorResponseSchema) },
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId, emailId } = data.params ?? {};

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		// `raw/{id}.eml` is named by the email id alone, so the message has to
		// be this mailbox's before its original is: without asking, anyone
		// holding a mailbox read another's by its id.
		const ns = c.env.MAILBOX;
		const stub = ns.get(ns.idFromName(mailboxId));
		if (!(await stub.getEmail(emailId))) {
			return c.json({ error: "Not found" }, 404);
		}

		const rawObj = await c.env.BUCKET.get(`raw/${emailId}.eml`);
		if (!rawObj) {
			return c.json({ error: "Original source not available" }, 404);
		}

		const headers = new Headers();
		headers.set("Content-Type", "text/plain; charset=utf-8");
		headers.set("Content-Disposition", `inline; filename="${emailId}.eml"`);

		return new Response(rawObj.body, { headers });
	}
}

/**
 * The name a message's sender gave themselves, for the form that adds them to
 * the contacts. Ingest keeps the address alone, so it is read from the
 * original's header block, and only when somebody asks to add the sender: on
 * every opening it would be a read of the bucket for each message.
 */
class GetSenderName extends OpenAPIRoute {
	schema = {
		summary: "The display name in a message's From header",
		operationId: "getSenderName",
		tags: ["Emails"],
		request: {
			params: z.object({
				mailboxId: z.string(),
				emailId: z.string(),
			}),
		},
		responses: {
			"200": {
				description: "The name, empty when there is none to be read",
				...contentJson(z.object({ name: z.string() })),
			},
			"404": { description: "Not found", ...contentJson(ErrorResponseSchema) },
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId, emailId } = data.params;
		if (!(await c.env.BUCKET.head(`mailboxes/${mailboxId}.json`))) {
			return c.json({ error: "Not found" }, 404);
		}
		// This mailbox's own message first, as for its source: the original is
		// named by the id alone.
		const ns = c.env.MAILBOX;
		const stub = ns.get(ns.idFromName(mailboxId));
		if (!(await stub.getEmail(emailId))) {
			return c.json({ error: "Not found" }, 404);
		}
		return c.json({ name: await senderNameFromOriginal(c.env, emailId) });
	}
}

class GetMailboxExport extends OpenAPIRoute {
	schema = {
		summary: "Download the whole mailbox as an mbox file",
		operationId: "exportMailbox",
		tags: ["Mailboxes"],
		request: {
			params: z.object({ mailboxId: z.string() }),
		},
		responses: {
			"200": {
				description: "mbox archive",
				content: {
					"application/mbox": { schema: z.string() },
				},
			},
			"404": {
				description: "Mailbox not found",
				...contentJson(ErrorResponseSchema),
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId } = data.params ?? {};

		if (!(await c.env.BUCKET.head(`mailboxes/${mailboxId}.json`))) {
			return c.json({ error: "Not found" }, 404);
		}

		const stub = c.env.MAILBOX.get(c.env.MAILBOX.idFromName(mailboxId));
		const ids = await stub.listEmailIdsByDate();

		// Read once, up front: a folder the user made has a uuid for an id, so
		// the row alone cannot say where the message sat in a way that means
		// anything after a restore. Five to a few dozen rows, so holding the
		// map costs nothing next to streaming the mail itself.
		const folderNames = new Map<string, string>();
		for (const folder of await stub.getFolders()) {
			folderNames.set(String(folder.id), String(folder.name));
		}

		// As in the nightly archive: the contacts first, if there are any.
		let contacts = renderContactsEntry(
			mailboxId,
			(await stub.getContacts()) as unknown as ExportedContact[],
			new Date(),
		);

		// Streamed one message at a time rather than assembled first: a
		// mailbox can be far larger than a Worker may hold in memory, and the
		// download starts immediately instead of after the last message.
		let index = 0;
		const body = new ReadableStream({
			async pull(controller) {
				if (contacts) {
					controller.enqueue(contacts);
					contacts = null;
					return;
				}
				// A message deleted since the ids were listed comes back as
				// nothing, and is passed over here rather than by returning: a
				// pull that hands over no chunk is not necessarily followed by
				// another, and the runtime ended the download as hung.
				let email: Awaited<ReturnType<typeof stub.getEmail>> = null;
				while (!email) {
					if (index >= ids.length) {
						controller.close();
						return;
					}
					const id = ids[index++];
					email = id === undefined ? null : await stub.getEmail(id);
				}
				const folderId = String(
					(email as { folder_id?: string }).folder_id ?? "inbox",
				);
				// Already bytes. Encoding it here as text would undo the whole
				// point: a message is not necessarily UTF-8, and a round trip
				// through a string replaces every byte that is not.
				controller.enqueue(
					await renderMboxEntry(
						c.env,
						email as never,
						folderNames.get(folderId) ?? folderId,
					),
				);
			},
		});

		const stamp = new Date().toISOString().slice(0, 10);
		return new Response(body, {
			headers: {
				// No charset: the file holds whole messages, each declaring
				// its own, and naming one here would be a claim about all of
				// them -- and the wrong one for any message that is not UTF-8.
				"Content-Type": "application/mbox",
				"Content-Disposition": `attachment; filename="${mailboxId}-${stamp}.mbox"`,
			},
		});
	}
}

const StoredBackupSchema = z.object({
	name: z.string(),
	at: z.string(),
	size: z.number(),
});

const SpamFilterCheckSchema = z.object({
	ok: z.boolean(),
	failure: z.string().optional(),
	detail: z.string().optional(),
});

/**
 * Puts the stored key to the API once, now, and says what came back.
 *
 * Without this the only thing that exercises a key is inbound mail, so the
 * answer to "is this key working?" arrives whenever the next message does --
 * which, on a quiet mailbox, is hours. Saving a key that the API refuses
 * therefore looks exactly like saving one that works, and the screen goes on
 * showing a green badge until something happens to arrive.
 *
 * It is the real call: same model, same headers, same request shape, so a
 * refusal here is the refusal mail would have met. Two things it cannot
 * promise. It leaves from wherever this request landed, and inbound mail
 * leaves from wherever that message landed, so a refusal aimed at one address
 * and not another will not necessarily show up in both. And it says nothing
 * about the next call -- only about this one.
 *
 * Deliberately not recorded in spam_check_health: that line is the history of
 * what happened to actual mail, and writing a manual test into it would clear
 * a standing warning without a single message having been classified.
 */
class PostSpamFilterCheck extends OpenAPIRoute {
	schema = {
		summary: "Check the stored Claude API key against the API",
		operationId: "checkSpamFilterKey",
		tags: ["Mailboxes"],
		request: { params: z.object({ mailboxId: z.string() }) },
		responses: {
			"200": {
				description: "What the API said",
				...contentJson(SpamFilterCheckSchema),
			},
			"404": {
				description: "Mailbox not found, or no key stored",
				...contentJson(ErrorResponseSchema),
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId } = data.params ?? {};

		const apiKey = await getClaudeApiKey(c.env, mailboxId);
		if (!apiKey) {
			return c.json({ error: "Not found" }, 404);
		}

		// A message of the shape the classifier is given, standing in for one.
		// Its verdict is thrown away -- what is being tested is whether the
		// call is allowed to happen at all.
		const result = await classifyWithClaude({
			apiKey,
			subject: "Test",
			from: "postmaster@example.com",
			text: "This message exists only to check that the key works.",
		});

		return c.json({
			ok: !result.failure,
			failure: result.failure,
			detail: result.detail,
		});
	}
}

/**
 * The archives kept for this mailbox, newest first.
 *
 * There is no companion route that deletes one, and that is the point:
 * rotation inside the scheduled run is the only thing that removes a backup.
 * Someone who takes over an account here can destroy the mail but not the
 * copies of it. Adding a delete endpoint would quietly undo that.
 */
class GetMailboxBackups extends OpenAPIRoute {
	schema = {
		summary: "List the automatic backups kept for a mailbox",
		operationId: "listMailboxBackups",
		tags: ["Mailboxes"],
		request: { params: z.object({ mailboxId: z.string() }) },
		responses: {
			"200": {
				description: "Stored backups, newest first",
				...contentJson(z.array(StoredBackupSchema)),
			},
			"404": {
				description: "Mailbox not found",
				...contentJson(ErrorResponseSchema),
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId } = data.params ?? {};

		if (!(await c.env.BUCKET.head(`mailboxes/${mailboxId}.json`))) {
			return c.json({ error: "Not found" }, 404);
		}

		return c.json(await listBackups(c.env, mailboxId));
	}
}

class GetMailboxBackup extends OpenAPIRoute {
	schema = {
		summary: "Download one stored backup",
		operationId: "getMailboxBackup",
		tags: ["Mailboxes"],
		request: {
			params: z.object({ mailboxId: z.string(), name: z.string() }),
		},
		responses: {
			"200": {
				description: "The archive",
				content: { "application/mbox": { schema: z.string() } },
			},
			"404": {
				description: "No such backup",
				...contentJson(ErrorResponseSchema),
			},
		},
	};

	async handle(c: AppContext) {
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId, name } = data.params ?? {};

		// A sanity check on the name, not the thing that makes this safe: R2
		// keys are literal, so a "../" in one is part of the key rather than a
		// step up, and the router will not match a path parameter across a
		// slash anyway. Both were measured rather than assumed. The check
		// stays because it costs nothing and says what a name is allowed to
		// be, but it is not load-bearing.
		if (!/^[\w.-]+\.mbox$/.test(name)) {
			return c.json({ error: "Not found" }, 404);
		}

		const object = await c.env.BUCKET.get(
			`${backupKeyPrefix(mailboxId)}${name}`,
		);
		if (!object) {
			return c.json({ error: "Not found" }, 404);
		}

		return new Response(object.body, {
			headers: {
				// No charset: the file holds whole messages, each declaring
				// its own, and naming one here would be a claim about all of
				// them -- and the wrong one for any message that is not UTF-8.
				"Content-Type": "application/mbox",
				"Content-Disposition": `attachment; filename="${mailboxId}-${name}"`,
			},
		});
	}
}

const PutEmailSourceRequestSchema = z.object({
	rawEmailBase64: z.string(),
});

class PutEmailSource extends OpenAPIRoute {
	schema = {
		summary:
			"Attach the raw original message source to an already-imported email (the mailbox's holder; backfill)",
		operationId: "putEmailSource",
		tags: ["Admin"],
		request: {
			params: z.object({
				mailboxId: z.string(),
				emailId: z.string(),
			}),
			body: contentJson(PutEmailSourceRequestSchema),
		},
		responses: {
			"204": { description: "Source stored" },
			"400": {
				description: "Bad request",
				...contentJson(ErrorResponseSchema),
			},
			"401": {
				description: "Unauthorized",
				...contentJson(ErrorResponseSchema),
			},
			"403": {
				description: "Forbidden - not this mailbox's holder",
				...contentJson(ErrorResponseSchema),
			},
			"404": { description: "Not found", ...contentJson(ErrorResponseSchema) },
		},
	};

	async handle(c: AppContext) {
		const session = c.get("session");
		if (!session) {
			return c.json({ error: "Unauthorized" }, 401);
		}
		const data = await this.getValidatedData<typeof this.schema>();
		const { mailboxId, emailId } = data.params ?? {};
		if (!(await personHoldsMailbox(c.env, session, mailboxId))) {
			return c.json({ error: "You don't have access to this mailbox" }, 403);
		}
		const { rawEmailBase64 } = data.body;

		const key = `mailboxes/${mailboxId}.json`;
		const obj = await c.env.BUCKET.head(key);
		if (!obj) {
			return c.json({ error: "Not found" }, 404);
		}

		const ns = c.env.MAILBOX;
		const doId = ns.idFromName(mailboxId);
		const stub = ns.get(doId);

		const email = await stub.getEmail(emailId);
		if (!email) {
			return c.json({ error: "Email not found" }, 404);
		}

		let rawEmail: Uint8Array;
		try {
			rawEmail = Uint8Array.from(atob(rawEmailBase64), (ch) =>
				ch.charCodeAt(0),
			);
		} catch {
			return c.json({ error: "rawEmailBase64 is not valid base64" }, 400);
		}

		await c.env.BUCKET.put(`raw/${emailId}.eml`, rawEmail);

		return c.body(null, 204);
	}
}

/**
 * Stores a reset token for this login and mails the link, through the key of
 * the person being reset. Run after the answer; see PostForgotPassword.
 */
async function sendPasswordReset(
	env: Env,
	fromEmail: string,
	user: { id: string; email: string },
	to: string,
	locale: Parameters<typeof buildPasswordResetEmail>[0],
	origin: string,
): Promise<void> {
	try {
		await storeAndSendPasswordReset(env, fromEmail, user, to, locale, origin);
	} catch (e) {
		// Nobody is waiting to be told, and telling them would re-open the
		// enumeration the route closes. The operator sees it in the logs.
		console.error("Failed to send recovery email:", e);
	}
}

async function storeAndSendPasswordReset(
	env: Env,
	fromEmail: string,
	user: { id: string; email: string },
	to: string,
	locale: Parameters<typeof buildPasswordResetEmail>[0],
	origin: string,
): Promise<void> {
	const authStub = env.MAILBOX.get(env.MAILBOX.idFromName("AUTH"));
	// Bound to the password and to the address the link is mailed to, in
	// the step that asks whether somebody else holds that address as a
	// mailbox; see passwordResetStamp, and resetPasswordWithStamp for the
	// other end. Refused, there is no token and no mail, and the answer has
	// already gone, the same as for any address.
	const bound = await authStub.passwordResetStamp(user.id, to);
	if ("refused" in bound) {
		if (bound.refused === "mailbox") {
			// The log names no address.
			console.warn(
				"Password reset not sent: the address is another person's mailbox",
			);
		}
		return;
	}
	const { stamp } = bound;
	// Valid for an hour.
	const token = crypto.randomUUID();
	const expiresAt = Date.now() + 3600000;
	await env.BUCKET.put(
		`recovery-tokens/${token}.json`,
		JSON.stringify({ userId: user.id, email: user.email, expiresAt, stamp }),
		{ customMetadata: { expiresAt: expiresAt.toString() } },
	);

	const message = buildPasswordResetEmail(
		locale,
		`${origin}/reset-password?token=${token}`,
	);
	// The reset belongs to the person being reset, so it goes through their
	// key. Somebody with no key cannot be sent one -- which is a service that
	// has stopped, not a lockout: root sets a password directly, with no mail
	// involved at all.
	await sendEmail(
		env,
		{
			from: fromEmail,
			to,
			subject: message.subject,
			html: message.html,
			text: message.text,
		},
		await authStub.getPersonId(user.id),
	);
}

class PostForgotPassword extends OpenAPIRoute {
	schema = {
		summary: "Request password reset email",
		operationId: "forgotPassword",
		tags: ["Auth"],
		request: {
			body: contentJson(ForgotPasswordRequestSchema),
		},
		responses: {
			"200": {
				description: "Password reset email sent",
				...contentJson(SuccessResponseSchema),
			},
			"400": {
				description: "Bad request",
				...contentJson(ErrorResponseSchema),
			},
			"403": {
				description: "The bot check failed",
				...contentJson(ErrorResponseSchema),
			},
			"429": {
				description: "Too many requests",
				...contentJson(ErrorResponseSchema),
			},
			"503": {
				description: "Account recovery disabled",
				...contentJson(ErrorResponseSchema),
			},
		},
	};

	async handle(c: AppContext) {
		const fromEmail = await recoveryFromEmail(c.env);
		if (!fromEmail) {
			return c.json({ error: "Account recovery is not enabled" }, 503);
		}

		const data = await this.getValidatedData<typeof this.schema>();
		const { email, locale, turnstileToken } = data.body;

		// Before the throttle; see turnstileRefusal.
		const refused = await turnstileRefusal(c.env, c.req.raw, turnstileToken);
		if (refused) return refused;

		const ns = c.env.MAILBOX;
		const authId = ns.idFromName("AUTH");
		const authStub = ns.get(authId);

		const rules = passwordResetThrottleRules(email, clientIp(c.req.raw));
		// Counted before the lookup, so the limit applies to addresses that
		// exist and addresses that don't alike -- otherwise the rate at which
		// requests are accepted would itself answer "does this account exist".
		// Never settled: every request that gets past here may send mail.
		const retryAfterMs = await authStub.throttleTake(rules);
		if (retryAfterMs > 0) {
			c.header("Retry-After", String(retryAfterSeconds(retryAfterMs)));
			return c.json({ error: "Too many requests" }, 429);
		}

		// Deliberately the same response for an address with an account and
		// one without, and at the same moment: telling the caller which
		// addresses have accounts hands an attacker the list of names worth
		// guessing passwords for. The answer used to come straight back for an
		// unknown address and only after the token was stored and the mail
		// sent for a known one -- a difference of a Resend round trip, which
		// answered the question as plainly as the words would have. So the
		// work is done after the answer, for the address that has it.
		const user = await authStub.getUserByEmail(email);
		if (user) {
			const origin = new URL(c.req.url).origin;
			c.executionCtx.waitUntil(
				sendPasswordReset(c.env, fromEmail, user, email, locale, origin),
			);
		}

		return c.json({ status: "Password reset email sent" });
	}
}

class PostResetPassword extends OpenAPIRoute {
	schema = {
		summary: "Reset password with token",
		operationId: "resetPassword",
		tags: ["Auth"],
		request: {
			body: contentJson(ResetPasswordRequestSchema),
		},
		responses: {
			"200": {
				description: "Password reset successfully",
				...contentJson(SuccessResponseSchema),
			},
			"400": {
				description: "Bad request",
				...contentJson(ErrorResponseSchema),
			},
			"401": {
				description: "Invalid or expired token",
				...contentJson(ErrorResponseSchema),
			},
			"503": {
				description: "Account recovery disabled",
				...contentJson(ErrorResponseSchema),
			},
		},
	};

	async handle(c: AppContext) {
		const fromEmail = await recoveryFromEmail(c.env);
		if (!fromEmail) {
			return c.json({ error: "Account recovery is not enabled" }, 503);
		}

		const data = await this.getValidatedData<typeof this.schema>();
		const { token, newPassword } = data.body;

		// Verify token
		const tokenKey = `recovery-tokens/${token}.json`;
		const tokenObj = await c.env.BUCKET.get(tokenKey);

		if (!tokenObj) {
			return c.json({ error: "Invalid or expired token" }, 401);
		}

		const tokenData = await tokenObj.json<{
			userId: string;
			email: string;
			expiresAt: number;
			stamp?: string;
		}>();

		// A link from before links were bound has nothing to be checked
		// against, and is an hour old at most: asked for again, it is bound.
		if (tokenData.expiresAt < Date.now() || !tokenData.stamp) {
			await c.env.BUCKET.delete(tokenKey);
			return c.json({ error: "Token has expired" }, 401);
		}

		// Update password
		const ns = c.env.MAILBOX;
		const authId = ns.idFromName("AUTH");
		const authStub = ns.get(authId);

		// Deleted first, so the link works once however it is raced.
		await c.env.BUCKET.delete(tokenKey);

		// Every session of the account ends, and the push subscriptions they
		// registered with them. A reset is what somebody does when they think
		// somebody else has their password, and a reset that leaves the
		// sessions that somebody already holds has reset nothing.
		//
		// And only if the login is as it was when the link went out: see
		// resetPasswordWithStamp, which is also what makes a second use of
		// the same link fail when both arrive at once. The browser that
		// finished it is the one this login trusts afterwards (login-device.ts).
		const deviceToken = newDeviceToken();
		let result: "ok" | "stale";
		try {
			result = await authStub.resetPasswordWithStamp(
				tokenData.userId,
				newPassword,
				tokenData.stamp,
				await deviceHash(deviceToken),
			);
		} catch (e) {
			return c.json({ error: "Failed to update password" }, 500);
		}
		if (result === "stale") {
			return c.json({ error: "Invalid or expired token" }, 401);
		}

		c.header("Set-Cookie", deviceCookie(deviceToken), { append: true });
		return c.json({ status: "Password reset successfully" });
	}
}

/**
 * The signed-in person's own Resend API key -- an administrator's on /admin,
 * root's on /root. The path says admin for history's sake; the gate is a
 * session, and each person only ever sees and sets their own.
 *
 * The key is never returned -- only whether one is set and where it came
 * from. That is all the screen needs in order to be useful, and it means a
 * stolen session cannot be turned into a stolen key.
 *
 * Deliberately not part of GET /api/v1/settings: that route is public (see
 * PUBLIC_ROUTES), and whether outbound mail is configured is not something to
 * tell someone who cannot sign in.
 */
class GetResendSettings extends OpenAPIRoute {
	schema = {
		summary: "Whether your own outbound mail API key is configured",
		operationId: "getResendSettings",
		tags: ["Admin"],
		responses: {
			"200": {
				description: "Key status, never the key",
				...contentJson(z.object({ source: z.enum(["stored", "none"]) })),
			},
			"401": {
				description: "Unauthorized",
				...contentJson(ErrorResponseSchema),
			},
		},
	};

	async handle(c: AppContext) {
		const session = c.get("session");
		if (!session) {
			return c.json({ error: "Unauthorized" }, 401);
		}
		// Your own key. Every signed-in person has one to look at, root
		// included -- root's sends root's own mail and stands behind nobody
		// else's, which is what keeps the deployment out of its customers'
		// sending costs.
		return c.json({
			source: await getResendKeySource(c.env, session.personId),
		});
	}
}

class PutResendSettings extends OpenAPIRoute {
	schema = {
		summary: "Set or clear your own outbound mail API key",
		operationId: "putResendSettings",
		tags: ["Admin"],
		request: {
			body: contentJson(
				z.object({
					apiKey: z.string(),
					// Asked for when a key is set; see handle().
					currentPassword: z.string().optional(),
				}),
			),
		},
		responses: {
			"200": {
				description: "Stored",
				...contentJson(z.object({ source: z.enum(["stored", "none"]) })),
			},
			"401": {
				description: "Unauthorized",
				...contentJson(ErrorResponseSchema),
			},
			"403": {
				description: "The current password is wrong",
				...contentJson(ErrorResponseSchema),
			},
			"429": {
				description: "Too many attempts at the current password",
				...contentJson(ErrorResponseSchema),
			},
			"409": {
				description: "The account belongs to no person",
				...contentJson(ErrorResponseSchema),
			},
		},
	};

	async handle(c: AppContext) {
		const session = c.get("session");
		if (!session) {
			return c.json({ error: "Unauthorized" }, 401);
		}
		if (!session.personId) {
			return c.json({ error: "Account has no person" }, 409);
		}

		const data = await this.getValidatedData<typeof this.schema>();
		// Setting a key asks for the password, as adding a sign-in address
		// does. With a session alone, a thief put in a key of their own: this
		// person's mail then went out through the thief's Resend account,
		// whose dashboard shows every message sent -- recipients, subject and
		// body -- for as long as nobody noticed. Taking a key away sends
		// nothing anywhere, and is left to the session.
		if (data.body.apiKey) {
			const refused = await proveCurrentPassword(
				c,
				session,
				data.body.currentPassword ?? "",
			);
			if (refused) return refused;
		}
		// An empty string clears the stored key rather than storing an empty
		// one, which would send `Bearer ` and fail every message.
		await setResendApiKey(c.env, session.personId, data.body.apiKey || null);
		return c.json({
			source: await getResendKeySource(c.env, session.personId),
		});
	}
}

class GetAppSettings extends OpenAPIRoute {
	schema = {
		summary: "Get application settings",
		operationId: "getAppSettings",
		tags: ["Settings"],
		responses: {
			"200": {
				description: "Application settings",
				...contentJson(AppSettingsResponseSchema),
			},
		},
	};

	async handle(c: AppContext) {
		const config = c.env.config || {};

		// Check if there are any users in the system
		let userCount = 0;
		const ns = c.env.MAILBOX;
		const authStub = ns.get(ns.idFromName("AUTH"));
		try {
			userCount = (await authStub.hasUsers()) ? 1 : 0;
		} catch {
			// Unknown reads as "somebody is registered": the safe answer,
			// since the other one opens the first registration -- root.
			userCount = 1;
		}

		// Registration is enabled if:
		// 1. Explicitly enabled in config, OR
		// 2. Not explicitly disabled AND there are 0 users (fresh app)
		const registerEnabled =
			config.auth?.registerEnabled === true ||
			(config.auth?.registerEnabled !== false && userCount === 0);

		// Account recovery is on exactly when a from-address is configured,
		// from either source. See recoveryFromEmail.
		const accountRecoveryEnabled =
			(await recoveryFromEmail(c.env)) !== undefined;

		return c.json({
			auth: {
				registerEnabled,
			},
			accountRecovery: {
				enabled: accountRecoveryEnabled,
			},
			turnstile: {
				siteKey: (await storedTurnstile(c.env))?.siteKey ?? null,
			},
			version: c.env.CF_VERSION_METADATA?.id ?? null,
		});
	}
}

// Helper function to validate session
/**
 * The session a request carries, null when it carries none that is valid,
 * or "unanswered" when the auth object could not be asked.
 *
 * The last used to be null as well, and a 401 is what the dashboard signs
 * out on: a deploy restarting the object, or any moment it did not answer,
 * signed out everybody who happened to make a request just then -- and a
 * sign-out while writing loses nothing only because the composer holds on.
 */
async function validateSession(
	request: Request,
	env: Env,
): Promise<Session | null | "unanswered"> {
	const token = sessionTokenOf(request);
	if (!token) return null;

	const authId = env.MAILBOX.idFromName("AUTH");
	const authDO = env.MAILBOX.get(authId);

	try {
		const session = await authDO.validateSession(token);
		if (!session) return null;
		// The one place every authenticated request passes through. Deciding
		// the role anywhere else would mean a route that forgot to ask.
		const [personId, rootPersonId] = await Promise.all([
			authDO.getPersonId(session.userId),
			authDO.getRootPersonId(),
		]);
		return {
			...session,
			personId: personId ?? undefined,
			role: roleOf(personId, rootPersonId),
		};
	} catch (e) {
		console.error("Could not validate a session:", e);
		return "unanswered";
	}
}

/**
 * The endpoints that may be reached without a session.
 *
 * Matched exactly, never by prefix: a prefix match makes every future path
 * that happens to start with one of these strings public too, which is the
 * kind of hole nobody notices until it is being used. The API docs are not
 * here on purpose -- they enumerate every route and its schema, and there is
 * no reason for that to be readable by someone who cannot log in.
 */
const PUBLIC_ROUTES = new Set([
	"/api/v1/auth/register",
	"/api/v1/auth/login",
	"/api/v1/auth/forgot-password",
	"/api/v1/auth/reset-password",
	// Reached from a link in the confirmation mail, possibly on a device that
	// has never signed in. The token is the credential, and issuing one
	// already required the session and the current password.
	"/api/v1/auth/confirm-email-change",
	"/api/v1/settings",
	// Signing out ends the session it names, run out or not. Behind the gate,
	// a sign-out that arrived after the session ran out was refused for want
	// of the very session it ended, and the device went on being told about
	// new mail. One arrives late when it is tried again the next time the
	// dashboard opens: after the browser was offline, or after an Access
	// sign-in that had lapsed has been made again -- Access is checked before
	// this list (checkAccess in fetch), and a sign-out sent behind a lapsed
	// one never gets here. The token is the credential, and it is read only
	// from the header (sessionTokenOf), so a cookie a page sends along signs
	// nobody out.
	"/api/v1/auth/logout",
]);

// Helper function to check if route is public
function isPublicRoute(pathname: string): boolean {
	return PUBLIC_ROUTES.has(pathname);
}

const app = new Hono<{ Bindings: Env; Variables: { session?: Session } }>();
const openapi = fromHono(app);

// Auth endpoints
openapi.post("/api/v1/auth/register", PostRegister);
openapi.post("/api/v1/auth/login", PostLogin);
openapi.post("/api/v1/auth/logout", PostLogout);
openapi.get("/api/v1/auth/me", GetMe);
openapi.post("/api/v1/auth/forgot-password", PostForgotPassword);
openapi.post("/api/v1/auth/reset-password", PostResetPassword);
openapi.post("/api/v1/auth/change-password", PostChangePassword);
openapi.post("/api/v1/auth/change-email", PostChangeEmail);
openapi.post("/api/v1/auth/confirm-email-change", PostConfirmEmailChange);
openapi.post("/api/v1/auth/admin/register", PostAdminRegister);
openapi.get("/api/v1/auth/admin/users", GetUsers);
openapi.delete("/api/v1/auth/admin/users/:userId", DeleteOwnLogin);

// Root: the account list, and nothing that returns mail. See routes/root.ts.
openapi.get("/api/v1/root/accounts", GetAccounts);
openapi.get("/api/v1/root/maintenance", GetMaintenance);
openapi.get("/api/v1/root/maintenance/history", GetMaintenanceHistory);
openapi.post("/api/v1/root/accounts", PostAccount);
openapi.post("/api/v1/root/accounts/:userId/password", PostAccountPassword);
openapi.post("/api/v1/root/accounts/:personId/lock", PostAccountLock);
openapi.delete("/api/v1/root/accounts/:personId", DeleteAccount);
openapi.get("/api/v1/root/settings/account-recovery", GetRecoverySender);
openapi.put("/api/v1/root/settings/account-recovery", PutRecoverySender);
openapi.get("/api/v1/root/settings/turnstile", GetTurnstile);
openapi.put("/api/v1/root/settings/turnstile", PutTurnstile);
openapi.delete("/api/v1/root/settings/turnstile", DeleteTurnstile);
openapi.post("/api/v1/root/settings/turnstile/verify", PostTurnstileVerify);
openapi.get("/api/v1/root/attachments", GetAttachmentSweep);
openapi.post("/api/v1/root/attachments/repair", PostAttachmentRepair);
openapi.post("/api/v1/root/attachments/purge", PostAttachmentPurge);
openapi.post("/api/v1/admin/mailboxes/:mailboxId/import", PostImportEmail);

// Push notification endpoints
openapi.get("/api/v1/push/vapid-public-key", GetVapidPublicKey);
openapi.post("/api/v1/push/subscribe", PostPushSubscribe);
openapi.post("/api/v1/push/unsubscribe", PostPushUnsubscribe);

// Settings endpoints
openapi.get("/api/v1/settings", GetAppSettings);
openapi.get("/api/v1/admin/settings/resend", GetResendSettings);
openapi.put("/api/v1/admin/settings/resend", PutResendSettings);

// Existing endpoints
openapi.get("/api/v1/mailboxes", GetMailboxes);
openapi.post("/api/v1/mailboxes", PostMailbox);
openapi.get("/api/v1/mailboxes/:mailboxId", GetMailbox);
openapi.put("/api/v1/mailboxes/:mailboxId", PutMailbox);
openapi.delete("/api/v1/mailboxes/:mailboxId", DeleteMailbox);
openapi.get("/api/v1/mailboxes/:mailboxId/export", GetMailboxExport);
// Listing and downloading only. There is deliberately no delete route:
// rotation in the scheduled run is the only thing that removes a backup.
openapi.post(
	"/api/v1/mailboxes/:mailboxId/spam-filter/check",
	PostSpamFilterCheck,
);
openapi.get("/api/v1/mailboxes/:mailboxId/backups", GetMailboxBackups);
openapi.get("/api/v1/mailboxes/:mailboxId/backups/:name", GetMailboxBackup);
openapi.get("/api/v1/mailboxes/:mailboxId/emails", GetEmails);
openapi.post("/api/v1/mailboxes/:mailboxId/emails", PostEmail);
openapi.get("/api/v1/mailboxes/:mailboxId/emails/:id", GetEmail);
openapi.put("/api/v1/mailboxes/:mailboxId/emails/:id", PutEmail);
openapi.delete("/api/v1/mailboxes/:mailboxId/emails/:id", DeleteEmail);
openapi.post("/api/v1/mailboxes/:mailboxId/emails/:id/move", PostMoveEmail);
openapi.post(
	"/api/v1/mailboxes/:mailboxId/emails/:id/spam-verdict",
	PostEmailSpamVerdict,
);
openapi.post("/api/v1/mailboxes/:mailboxId/emails/:id/reply", PostReplyEmail);
openapi.post(
	"/api/v1/mailboxes/:mailboxId/emails/:id/forward",
	PostForwardEmail,
);
openapi.post("/api/v1/mailboxes/:mailboxId/drafts", PostDraftEmail);
openapi.put("/api/v1/mailboxes/:mailboxId/drafts/:id", PutDraftEmail);
openapi.get("/api/v1/mailboxes/:mailboxId/folders", GetFolders);
openapi.post("/api/v1/mailboxes/:mailboxId/folders", PostFolder);
openapi.put("/api/v1/mailboxes/:mailboxId/folders/:id", PutFolder);
openapi.delete("/api/v1/mailboxes/:mailboxId/folders/:id", DeleteFolder);
openapi.get("/api/v1/mailboxes/:mailboxId/contacts", GetContacts);
openapi.post("/api/v1/mailboxes/:mailboxId/contacts", PostContact);
openapi.put("/api/v1/mailboxes/:mailboxId/contacts/:id", PutContact);
openapi.delete("/api/v1/mailboxes/:mailboxId/contacts/:id", DeleteContact);
openapi.get("/api/v1/mailboxes/:mailboxId/search", GetSearch);
openapi.get(
	"/api/v1/mailboxes/:mailboxId/emails/:emailId/attachments/:attachmentId",
	GetAttachment,
);
openapi.get(
	"/api/v1/mailboxes/:mailboxId/emails/:emailId/sender-name",
	GetSenderName,
);
openapi.get(
	"/api/v1/mailboxes/:mailboxId/emails/:emailId/source",
	GetEmailSource,
);
openapi.put(
	"/api/v1/mailboxes/:mailboxId/emails/:emailId/source",
	PutEmailSource,
);

async function streamToArrayBuffer(stream: ReadableStream, streamSize: number) {
	const result = new Uint8Array(streamSize);
	let bytesRead = 0;
	const reader = stream.getReader();
	while (true) {
		const { done, value } = await reader.read();
		if (done) {
			break;
		}
		result.set(value, bytesRead);
		bytesRead += value.length;
	}
	return result;
}

async function receiveEmail(
	event: {
		raw: ReadableStream;
		rawSize: number;
		to?: string;
		setReject?: (reason: string) => void;
	},
	env: Env,
	_ctx: ExecutionContext,
) {
	// Which mailbox this belongs to is decided by the envelope recipient --
	// the address Cloudflare Email Routing actually delivered to -- and never
	// by the "To:" header. The header is written by the sender and routinely
	// names somebody else (Bcc, mailing lists, forwarded mail), so trusting it
	// filed our mail under addresses that were never ours.
	const mailboxId = event.to?.trim().toLowerCase();
	if (!mailboxId) {
		throw new Error("received email with no envelope recipient");
	}

	// Deliver only into a mailbox that already exists. Creating one on arrival
	// meant any address could become a mailbox nobody watches: no push
	// notification, no unread badge, and the message effectively lost.
	const mailboxExists = await env.BUCKET.head(`mailboxes/${mailboxId}.json`);
	if (!mailboxExists) {
		const reason = `No mailbox exists for ${mailboxId}`;
		console.error(`Rejected incoming email: ${reason}`);
		event.setReject?.(reason);
		return;
	}

	const rawEmail = await streamToArrayBuffer(event.raw, event.rawSize);
	const parser = new PostalMime();
	const parsedEmail = await parser.parse(rawEmail);

	// Where it goes before the second stage, and what that stage is asked;
	// decided in one place with the recheck that asks again later
	// (spam-stages.ts).
	const stages = await spamStagesOf(env, mailboxId, parsedEmail);
	let folder: "inbox" | "spam" = stages.folder;
	let unanswered: string | undefined;
	if (stages.ask) {
		// Asked of the mailbox's Durable Object rather than done here, and
		// that is the whole point: this handler runs wherever the message
		// was received, which follows the sender, so the call to Anthropic
		// was leaving from a different place for every message -- Hong Kong
		// for one, Frankfurt for the next. The Durable Object is in one
		// place. See MailboxDO.checkSpam.
		const ns = env.MAILBOX;
		const checked = await ns
			.get(ns.idFromName(mailboxId))
			.checkSpam(stages.ask);
		folder = checked.folder;
		unanswered = checked.failure;
		// How it went is recorded by checkSpam, in the same call: the
		// check fails open, so a rejected key looks exactly like a filter
		// finding nothing to catch, and a record written separately from
		// the check is a record that can be missed.
	}

	let emailId: string;
	try {
		emailId = await ingestEmailIntoMailbox(
			env,
			mailboxId,
			folder,
			parsedEmail,
			{
				notify: true,
				rawEmail,
			},
		);
	} catch (e) {
		// Deleted while this message was on its way in: the settings were
		// there when it was checked above, and are not now. Refused the same
		// way as mail for an address that never existed.
		if (String((e as Error)?.message).includes(MAILBOX_CLOSED)) {
			const reason = `No mailbox exists for ${mailboxId}`;
			console.error(`Rejected incoming email: ${reason} (deleted meanwhile)`);
			event.setReject?.(reason);
			return;
		}
		throw e;
	}

	// The check failed open, and the message is in the inbox unjudged: it is
	// written down, to be asked about again later for a failure that comes and
	// goes, and to be counted on the settings screen if it is never answered
	// (spam-recheck.ts). Never at the cost of the delivery, which has happened.
	if (unanswered) {
		await recheckObject(env)
			.queueSpamRecheck(mailboxId, emailId, unanswered)
			.catch((e) => console.error("Could not schedule a spam recheck:", e));
	}
}

/**
 * Whether a request is one this Worker answers, given what the browser says it
 * is for.
 *
 * A message is shown in a frame of this page's origin -- the inline pictures
 * reach the API with the reader's session cookie, which needs it -- so
 * anything a message names by a path here is fetched as the reader. Measured
 * in Chromium: `<img src="/api/v1/mailboxes/.../folders">` in an inbox message
 * went out with the session cookie and was answered. Fifty of them pointed at
 * the export would run fifty exports every time the message was opened.
 * Chasing every place markup can name an address is what the frame's rules
 * do for the spam folder; here the browser says it outright. The dashboard's
 * own calls are `fetch`es (`Sec-Fetch-Dest: empty`) and a person opening
 * `/docs` is a navigation (`document`); a picture, a stylesheet, a font or
 * anything else a page loads on its own is refused, except an attachment,
 * which is what an inline picture is. A browser that does not send the header
 * is let through as before.
 */
function loadableAs(request: Request, pathname: string): boolean {
	const dest = request.headers.get("Sec-Fetch-Dest");
	if (!dest || dest === "empty" || dest === "document") return true;
	return (
		request.method === "GET" &&
		ATTACHMENT_PATH.test(pathname) &&
		ATTACHMENT_LOADABLE_AS.has(dest)
	);
}

/**
 * What an attachment is loaded as by a page: a picture in a message, or its
 * sound or film. Not as a script, a stylesheet or a worker -- the bytes are
 * the sender's, and this origin running them as code was one missing header
 * away. A download is a fetch (`empty`) and opening one is a navigation.
 */
const ATTACHMENT_LOADABLE_AS = new Set(["image", "audio", "video", "track"]);

const defaultOptions: EmailExplorerOptions = {
	auth: {
		registerEnabled: undefined, // Smart mode: the first account becomes root, then registration closes
	},
};

export function EmailExplorer(_options: EmailExplorerOptions = {}) {
	// Merge user options with defaults
	// Only the options there are. A configuration written for an older
	// version may still pass `auth.enabled: false`; it is dropped here
	// rather than carried along, so nothing can read it as a switch.
	const options: EmailExplorerOptions = {
		..._options,
		auth: {
			...defaultOptions.auth,
			registerEnabled: _options.auth?.registerEnabled,
		},
	};

	return {
		async email(
			event: {
				raw: ReadableStream;
				rawSize: number;
				to?: string;
				setReject?: (reason: string) => void;
			},
			env: Env,
			context: ExecutionContext,
		) {
			await receiveEmail(event, env, context);
		},
		/**
		 * The cron fires once a day for the whole Worker; each mailbox's own
		 * settings decide what happens to it. It starts every mailbox's night
		 * in that mailbox's own object, all at once (mailbox-night.ts), and
		 * waits to write down how they went (scheduled-run.ts).
		 *
		 * Awaited rather than handed to waitUntil: the nights would run
		 * without it, but the record of them is written here, and returning
		 * early would leave it half written.
		 *
		 * Nothing else runs first. The legacy grant backfill used to, awaited
		 * here with no limit and before the night's record was written -- so
		 * an auth object that did not answer held the whole night, and one
		 * that threw ended it with no record at all. The passes read the
		 * mailboxes from the bucket and need no grant; the backfill runs from
		 * the first request that asks who holds a mailbox.
		 */
		async scheduled(
			event: { cron: string; scheduledTime: number },
			env: Env,
			_context: ExecutionContext,
		) {
			env.config = options;
			await runScheduledMaintenance(
				env,
				firingOf(event.scheduledTime),
				{},
				event.scheduledTime,
			);
		},
		async fetch(request: Request, env: Env, context: ExecutionContext) {
			// Make options available to routes via env
			env.config = options;

			// Create a new request with context for middleware
			const url = new URL(request.url);

			// Before anything else: a request Access did not let through goes
			// no further, sign-in included. See cloudflare-access.ts.
			const access = await checkAccess(request, env);
			if ("status" in access) {
				return new Response(JSON.stringify({ error: "Forbidden" }), {
					status: access.status,
					headers: {
						"Content-Type": "application/json",
						...(access.status === 503 ? { "Retry-After": "5" } : {}),
						...(access.noToken ? { [ACCESS_CHECK_HEADER]: NO_TOKEN } : {}),
					},
				});
			}

			if (!loadableAs(request, url.pathname)) {
				return new Response(
					JSON.stringify({ error: "Not loadable from a page" }),
					{ status: 403, headers: { "Content-Type": "application/json" } },
				);
			}

			// Everything but the exact public routes needs a session. There is
			// no option that says otherwise: see EmailExplorerOptions.
			if (!isPublicRoute(url.pathname)) {
				const session = await validateSession(request, env);
				if (session === "unanswered") {
					return new Response(
						JSON.stringify({ error: "Try again in a moment" }),
						{
							status: 503,
							headers: {
								"Content-Type": "application/json",
								"Retry-After": "5",
							},
						},
					);
				}
				if (!session) {
					return new Response(JSON.stringify({ error: "Unauthorized" }), {
						status: 401,
						headers: { "Content-Type": "application/json" },
					});
				}

				// Create new Hono app with session in context
				const authApp = new Hono<{
					Bindings: Env;
					Variables: { session?: Session };
				}>();

				// Middleware to inject session
				authApp.use("*", async (c, next) => {
					c.set("session", session);
					await next();
				});

				// Middleware to check mailbox access. The admin flag used to
				// skip this entirely; now the question is whether the mailbox
				// belongs to this person, through any of their logins.
				//
				// Asked through personHoldsMailbox rather than by querying the
				// Durable Object here, so that this gate and the ones inside
				// the routes are the same question with the same precondition.
				// Asking it directly skipped the legacy backfill, so on a
				// deployment upgrading into the ownership model this refused
				// every mailbox -- the one screen that would have repaired it
				// being the mailbox list, which nobody reaches without first
				// getting past here.
				const checkMailboxAccess = async (c: any, next: any) => {
					const mailboxId = c.req.param("mailboxId");
					if (!mailboxId) {
						await next();
						return;
					}
					if (!(await personHoldsMailbox(env, session, mailboxId))) {
						return c.json(
							{ error: "You don't have access to this mailbox" },
							403,
						);
					}
					// A grant outlives the mailbox's deletion (that is what keeps
					// the address its holder's), so holding it is not enough to
					// act on it. Deleted means deleted until its holder creates it
					// again: a spam verdict on a message the Durable Object still
					// held used to write a fresh settings object, which brought
					// the mailbox back with none of its settings -- the backup
					// count at the minimum, and inbound mail accepted again.
					if (!(await env.BUCKET.head(`mailboxes/${mailboxId}.json`))) {
						return c.json({ error: "Mailbox not found" }, 404);
					}
					await next();
				};
				authApp.use("/api/v1/mailboxes/:mailboxId", checkMailboxAccess);
				authApp.use("/api/v1/mailboxes/:mailboxId/*", checkMailboxAccess);

				// Mount the main app
				authApp.route("/", app);

				return authApp.fetch(request, env, context);
			}

			return app.fetch(request, env, context);
		},
	};
}
