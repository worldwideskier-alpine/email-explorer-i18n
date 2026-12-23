import { headerOfOriginal } from "./decoding-repair";
import type { Env } from "./types";

/** The longest name a contact may have. */
export const CONTACT_NAME_MAX = 200;

/**
 * The name in a message's From header, or "" when there is none to be read.
 *
 * It is the sender's own text and goes into a field the reader sees before
 * saving it. What would not show there is taken out -- line breaks and other
 * controls, spaces of no width, and the marks that turn the direction of text round, with which a
 * name reads as another -- and it is cut to what a contact may hold. A name
 * that is only the address again is no name.
 *
 * Asks nothing about whose message it is: the caller has to have.
 */
export async function senderNameFromOriginal(
	env: Env,
	emailId: string,
): Promise<string> {
	const from = (await headerOfOriginal(env, emailId))?.from;
	const name = asContactName(from?.name ?? "");
	const address = from?.address ?? "";
	return name.toLowerCase() === address.toLowerCase() ? "" : name;
}

export function asContactName(name: string): string {
	const shown = name
		.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
		// Not the joiners (200c, 200d): Persian and emoji are written with them.
		.replace(/[\u00ad\u200b\u2060\ufeff]/g, "")
		.replace(/[\p{Cc}\s]+/gu, " ")
		.trim();
	// By code points, so that no character is cut in two, and half as many,
	// since one may be two of the units the limit counts.
	return [...shown].slice(0, CONTACT_NAME_MAX / 2).join("");
}
