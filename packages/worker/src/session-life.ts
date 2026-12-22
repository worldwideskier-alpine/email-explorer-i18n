/**
 * How long a sign-in lasts, by what it was made on.
 *
 * On a computer, thirty days from signing in, and nothing moves it: a shared
 * machine has no lock of its own to stand in for the password. On a phone or
 * a tablet, a year from when the app was last opened, moved on each time it
 * is (MailboxDO.keepSession), so a phone in use is never asked to sign in
 * again merely because time passed. The phone's own lock guards it, and one
 * that is lost is shut out as before: a password change ends its session.
 *
 * Which it is, is the dashboard's word (KIND_HEADER), and the server takes it
 * once: at sign-in, where saying nothing is a computer, or, for a session
 * from before this, the first time it is said. Said again later it changes nothing, so a token copied from a
 * computer cannot be made to last by calling itself a phone. Not a security
 * boundary beyond that -- whoever signs in may say either, and whoever knows
 * the password could sign in again anyway.
 */
export type DeviceKind = "phone" | "computer";

/** Sent by the dashboard with a sign-in and with /auth/me. */
export const KIND_HEADER = "X-Device-Kind";

const DAY_MS = 24 * 60 * 60 * 1000;
export const COMPUTER_SESSION_MS = 30 * DAY_MS;
/** Under the four hundred days a browser keeps a cookie at most. */
export const PHONE_SESSION_MS = 365 * DAY_MS;
/** A phone's session is moved on at most this often: one write a day. */
export const KEEP_EVERY_MS = DAY_MS;

/** What the request says it was sent from; null when it does not say. */
export function deviceKindOf(request: Request): DeviceKind | null {
	const said = request.headers.get(KIND_HEADER);
	return said === "phone" || said === "computer" ? said : null;
}

/**
 * Whether a session of this kind is moved on by use. Never root's: root can
 * delete everybody's account, so its sign-in runs out wherever it was made.
 */
export const outlastsAMonth = (kind: unknown, isRoot: boolean): boolean =>
	kind === "phone" && !isRoot;
