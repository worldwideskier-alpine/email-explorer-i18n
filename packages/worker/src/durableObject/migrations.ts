import type { Migration } from "workers-qb";

import { LEGACY_ADMIN_PERSON_ID } from "../people";

export const mailboxMigrations: Migration[] = [
	{
		name: "1_initial_setup",
		sql: `
            CREATE TABLE folders (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL UNIQUE,
                is_deletable INTEGER NOT NULL DEFAULT 1
            );

            INSERT INTO folders (id, name, is_deletable) VALUES
                ('inbox', 'Inbox', 0),
                ('sent', 'Sent', 0),
                ('trash', 'Trash', 0),
                ('archive', 'Archive', 0),
                ('spam', 'Spam', 0);

            CREATE TABLE emails (
                id TEXT PRIMARY KEY,
                folder_id TEXT NOT NULL,
                subject TEXT,
                sender TEXT,
                recipient TEXT,
                date TEXT,
                read INTEGER DEFAULT 0,
                starred INTEGER DEFAULT 0,
                body TEXT,
                FOREIGN KEY(folder_id) REFERENCES folders(id) ON DELETE CASCADE
            );

            CREATE TABLE contacts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT,
                email TEXT NOT NULL UNIQUE
            );

            CREATE TABLE attachments (
                id TEXT PRIMARY KEY,
                email_id TEXT NOT NULL,
                filename TEXT NOT NULL,
                mimetype TEXT NOT NULL,
                size INTEGER NOT NULL,
                content_id TEXT,
                disposition TEXT,
                FOREIGN KEY(email_id) REFERENCES emails(id) ON DELETE CASCADE
            );
        `,
	},
	{
		name: "2_add_email_threading",
		sql: `
            ALTER TABLE emails ADD COLUMN in_reply_to TEXT;
            ALTER TABLE emails ADD COLUMN email_references TEXT;
            ALTER TABLE emails ADD COLUMN thread_id TEXT;
            
            CREATE INDEX idx_emails_thread_id ON emails(thread_id);
            CREATE INDEX idx_emails_in_reply_to ON emails(in_reply_to);
        `,
	},
	{
		name: "3_add_draft_folder",
		sql: `
            INSERT INTO folders (id, name, is_deletable) VALUES ('draft', 'Draft', 0);
        `,
	},
	{
		// recipient, cc and bcc all hold a comma-separated address list, the
		// form the To:/Cc: headers already use. Existing rows carry a single
		// address, which is a valid list of one, so nothing needs migrating.
		//
		// bcc is stored on sent mail so the sender can see whom they blind
		// copied. It never reaches a recipient: Resend keeps it out of the
		// headers, and inbound mail has no bcc to record.
		name: "4_add_cc_bcc",
		sql: `
            ALTER TABLE emails ADD COLUMN cc TEXT;
            ALTER TABLE emails ADD COLUMN bcc TEXT;
        `,
	},
	{
		/**
		 * Whether the second-stage spam check is actually working.
		 *
		 * It fails open: a rejected key, a timeout, anything at all, and the
		 * message goes to the inbox with a line in the Worker log nobody
		 * reads. The settings screen meanwhile went on showing the key as
		 * configured, so a filter that had stopped running looked exactly like
		 * one finding nothing to catch.
		 *
		 * One row, held to one row by the CHECK. Kept here rather than in the
		 * mailbox's R2 settings object because this is written on every
		 * incoming message: the Durable Object serialises those writes, while
		 * a read-modify-write against R2 would race two arrivals against each
		 * other and could lose the API key or the sender rules stored beside
		 * it.
		 */
		name: "5_spam_check_health",
		sql: `
            CREATE TABLE spam_check_health (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                last_success_at TEXT,
                last_failure_at TEXT,
                last_failure_reason TEXT
            );

            INSERT INTO spam_check_health (id) VALUES (1);
        `,
	},
	{
		// A reason code says the reply could not be read; it cannot say what
		// the reply was. Without that, an unreadable reply is unfixable: it is
		// gone by the time anyone looks, and a Worker keeps no logs.
		name: "6_spam_check_failure_detail",
		sql: `
            ALTER TABLE spam_check_health ADD COLUMN last_failure_detail TEXT;
        `,
	},
	{
		// Who answered a check that worked, and from where. The failures already
		// carry that; without the same on the successes there is nothing to
		// compare them against, and the recurring refusal turns on a comparison
		// -- it was answered at Cloudflare's Hong Kong data centre, which is not
		// a region Anthropic lists as supported. One colo on one failure is not
		// a pattern. See ClassifyResult.via.
		name: "7_spam_check_success_via",
		sql: `
            ALTER TABLE spam_check_health ADD COLUMN last_success_via TEXT;
        `,
	},
	{
		/**
		 * When a message arrived here, apart from the date it carries.
		 *
		 * `date` is the arrival time for mail received, but for a restore it
		 * is whatever the imported message said -- years back, often. The
		 * spam purge deletes only what an archive already holds, and asking
		 * that of `date` let a message imported yesterday with a 2025 date
		 * count as archived when no archive had it.
		 *
		 * Rows already here are stamped with the moment this runs. That is
		 * later than their real arrival, which only ever makes the purge wait
		 * for the next archive -- one that certainly holds them.
		 */
		name: "8_received_at",
		sql: `
            ALTER TABLE emails ADD COLUMN received_at TEXT;
            UPDATE emails SET received_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
        `,
	},
	{
		/**
		 * Three things a message row could not say.
		 *
		 * `message_id` is the Message-ID the sender gave it. Replies used the
		 * row's own id for In-Reply-To and References, which names no message
		 * anyone else has: the other side's client could not thread the reply,
		 * and an internal id went out in the headers.
		 *
		 * `spam_since` is when it entered the spam folder. Retention was
		 * counted from the message's date, so an old message filed as spam
		 * today was deleted at the next nightly run. Rows already in spam keep
		 * the clock they had, which was their date.
		 *
		 * `notified` says a new-mail notification went out for it. Dismissals
		 * went to every device for every message read, deleted or filed --
		 * spam and restored mail included, which were never announced -- and a
		 * push that shows nothing is one a browser may answer by withdrawing
		 * the subscription.
		 */
		name: "9_message_id_spam_since_notified",
		sql: `
            ALTER TABLE emails ADD COLUMN message_id TEXT;
            ALTER TABLE emails ADD COLUMN spam_since TEXT;
            ALTER TABLE emails ADD COLUMN notified INTEGER NOT NULL DEFAULT 0;
            UPDATE emails SET spam_since = date WHERE folder_id = 'spam';
        `,
	},
	{
		/**
		 * Which message a draft answers. A reply saved as a draft came back as
		 * a new message: the composer had forgotten what it was replying to,
		 * so it was sent without In-Reply-To or References and started a
		 * thread of its own on the other side.
		 */
		name: "10_draft_reply_to",
		sql: `
            ALTER TABLE emails ADD COLUMN draft_reply_to TEXT;
        `,
	},
	{
		/*
		 * Every folder listing asked for one folder's mail and read the whole
		 * table to find it, and every message opened, deleted or archived
		 * asked for its attachments and read every attachment row there was.
		 * Deleting a message also cascades into attachments by email_id, so
		 * with no index there each delete -- the purge takes up to 99 at a
		 * time -- scanned the lot.
		 */
		name: "11_listing_indexes",
		sql: `
            CREATE INDEX IF NOT EXISTS idx_attachments_email_id ON attachments(email_id);
            CREATE INDEX IF NOT EXISTS idx_emails_folder_date ON emails(folder_id, date);
        `,
	},
	{
		/**
		 * A mailbox being destroyed takes no more mail. Delivery checks that
		 * the settings object exists and then writes here, sometimes seconds
		 * later (the spam check sits between); a deletion in that gap wiped
		 * the object and the message landed in it afterwards -- mail nobody
		 * held, which made the address impossible for anyone to create again.
		 * A row here is the object saying it is closed, asked in the same step
		 * as the write (createEmail). Recreating the mailbox takes it away.
		 */
		name: "12_mailbox_closed",
		sql: `
            CREATE TABLE IF NOT EXISTS mailbox_closed (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                closed_at INTEGER NOT NULL
            );
        `,
	},
	{
		/**
		 * When a message was last answered from here, for the list to mark it.
		 *
		 * Replies sent before this existed are found by the copy each left in
		 * Sent: its In-Reply-To names the message it answered -- by the
		 * sender's Message-ID now, and by our own row id before replies were
		 * threaded by Message-ID. A message whose reply copy was deleted, or
		 * never kept, stays unmarked; nothing else says it was answered.
		 */
		name: "13_replied_at",
		sql: `
            ALTER TABLE emails ADD COLUMN replied_at TEXT;
            UPDATE emails SET replied_at = (
                SELECT MAX(r.date) FROM emails r
                WHERE r.folder_id = 'sent'
                  AND r.in_reply_to IS NOT NULL
                  AND (r.in_reply_to = emails.message_id OR r.in_reply_to = emails.id)
            )
            WHERE folder_id != 'sent';
        `,
	},
	{
		/**
		 * When a message was last forwarded from here, for the list to mark it
		 * as it marks a reply. Nothing finds forwards from before: the copy a
		 * forward leaves in Sent names no message it came from.
		 */
		name: "14_forwarded_at",
		sql: `
            ALTER TABLE emails ADD COLUMN forwarded_at TEXT;
        `,
	},
	{
		/**
		 * When this mailbox's object first ran code that writes down a check
		 * that got no answer (spam-recheck.ts). Mail delivered before then may
		 * never have been judged, and nothing says which; mail delivered since
		 * has every unanswered check written down. The one-time pass over the
		 * recent inbox (offerRecentForRecheck) takes only the first kind --
		 * offered everything, it asked again about mail judged a minute ago.
		 */
		name: "15_spam_recheck_since",
		sql: `
            CREATE TABLE IF NOT EXISTS spam_recheck_since (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                at TEXT NOT NULL
            );
            INSERT OR IGNORE INTO spam_recheck_since (id, at)
            VALUES (1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
        `,
	},
];

export const authMigrations: Migration[] = [
	{
		name: "1_auth_setup",
		sql: `
            CREATE TABLE users (
                id TEXT PRIMARY KEY,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                is_admin INTEGER DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE user_mailboxes (
                user_id TEXT NOT NULL,
                mailbox_id TEXT NOT NULL,
                role TEXT NOT NULL,
                PRIMARY KEY (user_id, mailbox_id)
            );

            CREATE TABLE sessions (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                expires_at INTEGER NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE INDEX idx_sessions_user_id ON sessions(user_id);
            CREATE INDEX idx_sessions_expires_at ON sessions(expires_at);
            CREATE INDEX idx_user_mailboxes_user_id ON user_mailboxes(user_id);
            CREATE INDEX idx_user_mailboxes_mailbox_id ON user_mailboxes(mailbox_id);
        `,
	},
	{
		name: "2_add_push_subscriptions",
		sql: `
            CREATE TABLE push_subscriptions (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                endpoint TEXT NOT NULL UNIQUE,
                p256dh TEXT NOT NULL,
                auth TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE INDEX idx_push_subscriptions_user_id ON push_subscriptions(user_id);
        `,
	},
	{
		name: "3_add_auth_throttle",
		sql: `
            CREATE TABLE auth_throttle (
                bucket TEXT PRIMARY KEY,
                failures INTEGER NOT NULL,
                window_started_at INTEGER NOT NULL,
                locked_until INTEGER
            );

            CREATE INDEX idx_auth_throttle_window ON auth_throttle(window_started_at);
        `,
	},
	{
		/**
		 * Which account holds the root role.
		 *
		 * Here rather than in a deployment variable because this is software
		 * people fork and deploy: saying who administers their own mail must
		 * not require going to GitHub. A single row, so there is exactly one
		 * root or none at all.
		 */
		name: "4_root_account",
		sql: `
            CREATE TABLE app_roles (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                root_user_id TEXT
            );

            INSERT INTO app_roles (id) VALUES (1);
        `,
	},
	{
		/**
		 * The person a login belongs to.
		 *
		 * A row in `users` is a login, not a person. One person holds several
		 * of them -- a second address to sign in with, so that losing the
		 * first does not lock them out -- and they are equal: none is the
		 * original, the second was simply added later. What ties them
		 * together had nowhere to live until this column, so it did not exist
		 * at all, and the deployment made up for the gap with a flag: an
		 * account carrying `is_admin` saw every mailbox there was. That reads
		 * as one person's own estate only while the deployment holds one
		 * person, and fails the moment it holds two, because nothing in the
		 * stored data can tell them apart.
		 *
		 * The backfill:
		 *
		 *  - **Everyone who is an administrator today becomes one person.** In
		 *    a deployment used by one person with a spare login that is
		 *    exactly right, and it is the only rule that leaves what they can
		 *    see unchanged: the flag already treated them as one.
		 *  - Everybody else gets a person of their own.
		 *
		 * The first line is a migration, not a policy. It describes a
		 * deployment whose administrators are one person with several logins,
		 * which is the shape this fork is in and the shape the flag
		 * encouraged. A deployment where two different people had both been
		 * made administrators would be merged by it, and nothing stored can
		 * distinguish the two cases -- the link never existed to be read.
		 * Anyone in that position has to separate them afterwards.
		 */
		name: "5_people",
		sql: `
            ALTER TABLE users ADD COLUMN person_id TEXT;

            UPDATE users SET person_id = '${LEGACY_ADMIN_PERSON_ID}' WHERE is_admin = 1;
            UPDATE users SET person_id = 'person-' || id WHERE person_id IS NULL;

            CREATE INDEX idx_users_person_id ON users(person_id);
        `,
	},
	{
		/**
		 * Everything that was held against a login moves to the person.
		 *
		 * Two things were: which account is root, and which mailboxes an
		 * account may reach. Both belong to the person, for the same reason.
		 *
		 * **Root.** Held as a login id, the role dies with that login. The
		 * person holding it would have to be handed the role again by
		 * somebody -- and the only somebody is themselves, so the escape was
		 * a "transfer" button that could point at anyone. On software sold to
		 * customers that button is a way to hand a customer the whole
		 * deployment, and no seller wants one. Held against the person, the
		 * role survives losing a login, because the person keeps their other
		 * ones. Succession stops being a transfer and becomes the same spare
		 * login everybody else has.
		 *
		 * **Mailboxes.** A grant against a login means deleting that login
		 * takes its mailboxes' only claim with it, while the person's other
		 * logins go on existing and seeing nothing. Held against the person,
		 * a login can come and go and the mail stays reachable.
		 *
		 * The grant table is rebuilt rather than altered: its primary key is
		 * (user_id, mailbox_id), and two logins of one person collapse onto
		 * the same row once the person is the key. INSERT OR IGNORE on the
		 * copy is what merges them.
		 */
		name: "6_people_own",
		sql: `
            ALTER TABLE app_roles ADD COLUMN root_person_id TEXT;

            UPDATE app_roles
               SET root_person_id = (
                     SELECT person_id FROM users WHERE users.id = app_roles.root_user_id
                   )
             WHERE root_user_id IS NOT NULL;

            CREATE TABLE person_mailboxes (
                person_id TEXT NOT NULL,
                mailbox_id TEXT NOT NULL,
                PRIMARY KEY (person_id, mailbox_id)
            );

            INSERT OR IGNORE INTO person_mailboxes (person_id, mailbox_id)
                 SELECT u.person_id, um.mailbox_id
                   FROM user_mailboxes um
                   JOIN users u ON u.id = um.user_id
                  WHERE u.person_id IS NOT NULL;

            DROP TABLE user_mailboxes;

            CREATE INDEX idx_person_mailboxes_mailbox_id ON person_mailboxes(mailbox_id);
        `,
	},
	{
		/**
		 * Which session registered a push subscription.
		 *
		 * A subscription used to belong to the account alone, so it outlived
		 * every way of ending a session: signing out, changing the password,
		 * a reset. Whoever had once turned notifications on in a browser went
		 * on being told the sender and subject of every new message after the
		 * owner had changed the password to get rid of them.
		 *
		 * Rows from before this have no session. They are still delivered to,
		 * because nothing says which session they came from, and a browser
		 * binds its own row to its session the next time the dashboard loads;
		 * anything ending the account's other sessions removes them.
		 */
		name: "7_push_session",
		sql: `
            ALTER TABLE push_subscriptions ADD COLUMN session_id TEXT;
        `,
	},
	{
		/**
		 * Sign-in finds an account by address without regard to case (see
		 * "One spelling per address" in AGENTS.md), and the UNIQUE index on
		 * users.email compares as typed, so every sign-in, registration and
		 * address change read every login. A NOCASE index is what that
		 * question can use. And a session's push subscriptions are removed by
		 * session_id -- at sign-out, expiry and the sign-in sweep -- which had
		 * no index at all.
		 */
		name: "8_lookup_indexes",
		sql: `
            CREATE INDEX IF NOT EXISTS idx_users_email_nocase ON users(email COLLATE NOCASE);
            CREATE INDEX IF NOT EXISTS idx_push_subscriptions_session_id ON push_subscriptions(session_id);
        `,
	},
	{
		/**
		 * The browsers that have signed in to a login (login-device.ts),
		 * kept so that a stranger's failed sign-ins do not lock them out.
		 *
		 * Only the digest of the token is kept, never the token: a token is
		 * good for half a year, and a copy of this table -- an export, a
		 * dump made while debugging -- should not be a set of them.
		 * `stamp` is the login's credentialStamp when the standing was
		 * granted, so a password or address that has moved on since leaves
		 * the row inert even where nothing deleted it.
		 */
		name: "9_login_devices",
		sql: `
            CREATE TABLE login_devices (
                token_hash TEXT NOT NULL,
                user_id TEXT NOT NULL,
                stamp TEXT NOT NULL,
                failures INTEGER NOT NULL DEFAULT 0,
                granted_at INTEGER NOT NULL,
                PRIMARY KEY (token_hash, user_id)
            );
            CREATE INDEX idx_login_devices_user_id ON login_devices(user_id);
            CREATE INDEX idx_login_devices_granted_at ON login_devices(granted_at);
        `,
	},
	{
		/**
		 * What a device whose session ran out is told (push-notify.ts): the
		 * language to tell it in, and when it was last told, so new mail
		 * reminds it at most once a day.
		 *
		 * And the rows from before 7_push_session, which name no session.
		 * They were delivered sender and subject without end, because nothing
		 * said which session they came from. Each is marked lapsed here
		 * (`lapsed_at`), so it is a lapsed device like any other: told only to
		 * open the app, for as long as a lapsed session is kept, and swept
		 * after that. Deleting them instead is the silence a device whose
		 * session ran out used to fall into. Opening the app binds the row to
		 * a live session again.
		 *
		 * Marked, and nothing else changed: their `session_id` stays empty and
		 * no session is made for them, so a deploy rolled back after this has
		 * run -- the deploy's own last check wakes the auth object -- leaves
		 * the Worker before it reading them as it always did. A first version
		 * bound each to an expired session of its own, and that Worker
		 * delivers to a row naming no session and to nothing whose session
		 * has run out: rolled back, the rows would have fallen silent, and
		 * its next sign-in would have swept them for good.
		 */
		name: "10_push_lapsed",
		sql: `
            ALTER TABLE push_subscriptions ADD COLUMN locale TEXT;
            ALTER TABLE push_subscriptions ADD COLUMN notice_at INTEGER;
            ALTER TABLE push_subscriptions ADD COLUMN lapsed_at INTEGER;
            UPDATE push_subscriptions
               SET lapsed_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
             WHERE session_id IS NULL;
        `,
	},
	{
		/**
		 * What a session was made on, 'phone' or 'computer', which decides how
		 * long it lasts (session-life.ts). Empty on the rows from before, and
		 * on any the Worker before this one writes if it is rolled back to:
		 * the dashboard says it the next time it opens, and until then the
		 * session ends when it always would have. That Worker reads and
		 * writes its columns by name, so one more is nothing to it.
		 */
		name: "11_session_device_kind",
		sql: `
            ALTER TABLE sessions ADD COLUMN device_kind TEXT;
        `,
	},
];

/**
 * The one Durable Object that keeps the schedule of second-stage checks asked
 * again (spam-recheck.ts), and only that. Named apart from both sets above, so
 * that the migration list of a mailbox, which code from before this would
 * apply to the same object, never meets one of these names.
 */
export const recheckMigrations: Migration[] = [
	{
		name: "recheck_1_queue",
		sql: `
            CREATE TABLE IF NOT EXISTS spam_rechecks (
                mailbox_id TEXT NOT NULL,
                email_id TEXT NOT NULL,
                attempts INTEGER NOT NULL,
                first_at INTEGER NOT NULL,
                next_at INTEGER NOT NULL,
                last_failure TEXT,
                gave_up_at INTEGER,
                PRIMARY KEY (mailbox_id, email_id)
            );
            CREATE INDEX IF NOT EXISTS spam_rechecks_due
                ON spam_rechecks (gave_up_at, next_at);
        `,
	},
];
