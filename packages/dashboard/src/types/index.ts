export interface SignatureSettings {
	enabled: boolean;
	text: string;
	html?: string;
}

export interface SpamFilterSettings {
	claudeApiKey?: string;
	claudeApiKeyConfigured?: boolean;
	/**
	 * The stored key as the API console lists it (`sk-ant-api03-SCW...0gAA`),
	 * so the one in the mailbox can be told apart from the ones in the console.
	 * Server-computed; never sent up.
	 */
	claudeApiKeyMasked?: string;
}

export interface MailboxSettings {
	fromName?: string;
	/** Absent means locked, matching the server's isDeletionLocked. */
	deletionLocked?: boolean;
	forwarding?: { enabled: boolean; email: string };
	signature?: SignatureSettings;
	autoReply?: { enabled: boolean; subject: string; message: string };
	spamFilter?: SpamFilterSettings;
	autoBackup?: AutoBackupSettings;
	spamRetention?: SpamRetentionSettings;
}

/**
 * Automatic deletion of old mail from the spam folder.
 *
 * `days` may be raised or lowered freely, unlike AutoBackupSettings.keep --
 * what this deletes is spam, and the scheduled pass backs up before it purges,
 * so what it removes is in the most recent archive.
 *
 * `lastRunAt` and `lastResult` are written by the scheduled run and ignored
 * when they arrive from here.
 */
export interface SpamRetentionSettings {
	enabled?: boolean;
	days?: number;
	lastRunAt?: string;
	lastResult?: {
		at: string;
		ok: boolean;
		deleted?: number;
		error?: string;
	};
}

/**
 * `keep` may rise and never fall: rotation is the only thing that deletes an
 * archive, so lowering it would delete on the next scheduled run. The server
 * refuses a lower value; see mergeMailboxSettings.
 *
 * `lastRunAt` and `lastResult` are written by the scheduled run and ignored
 * when they arrive from here, so a failing backup cannot be papered over.
 */
export interface AutoBackupSettings {
	enabled?: boolean;
	frequency?: "daily" | "weekly" | "monthly";
	keep?: number;
	lastRunAt?: string;
	lastResult?: {
		at: string;
		ok: boolean;
		messages?: number;
		bytes?: number;
		removed?: number;
		error?: string;
		/** Set when the reason is one the screen words itself. */
		reason?: "out-of-time";
	};
}

export interface Mailbox {
	id: string;
	email: string;
	name: string;
	settings?: MailboxSettings;
}

export interface Email {
	id: string;
	subject: string;
	sender: string;
	// Comma-separated address lists, the form the To:/Cc: headers use. The
	// list endpoints do not select cc and bcc, so they are absent there.
	recipient: string;
	cc?: string | null;
	bcc?: string | null;
	date: string;
	read: boolean;
	starred: boolean;
	body?: string | null;
	attachments?: Attachment[];
	/**
	 * The folder the message is in, as the server has it. What decides how
	 * the message is treated -- shown as spam, deleted for good -- rather
	 * than the folder the screen was opened from, which a search result or a
	 * late response can get wrong.
	 */
	folder_id?: string;
	/** For a draft: the message it replies to, if it is a reply. */
	draft_reply_to?: string | null;
	/** When a reply to it last left from here; absent or null if never. */
	replied_at?: string | null;
	/** When it was last forwarded from here; absent or null if never. */
	forwarded_at?: string | null;
}

export interface Attachment {
	id: string;
	filename: string;
	mimetype: string;
	size: number;
	content_id?: string;
	disposition?: string;
	/**
	 * The Worker serves it to be shown -- a PDF or a picture, and nothing
	 * else (attachment-inline.ts) -- so it can be opened in a tab of its own.
	 */
	opensInline?: boolean;
}

export interface Folder {
	id: string;
	name: string;
	unreadCount: number;
}

export interface Contact {
	id: number;
	/** Null for one made without a name. */
	name: string | null;
	email: string;
}
