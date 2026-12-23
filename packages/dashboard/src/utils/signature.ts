import type { SignatureSettings } from "@/types";
import { htmlToPlainText } from "@/utils/htmlToPlainText";

const escapeHtml = (text: string) =>
	text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A line of its own at the top, under blank paragraphs or not. */
const OWN_LINE = /^(?:\s|<p>(?:\s|<br>)*<\/p>)*<hr\b/i;

/**
 * The mailbox's signature as it goes into a message being written: a line,
 * then the signature.
 *
 * The line is an `<hr>` because the editor keeps one. It used to be the top
 * border of a `<div>`, which the editor has no element for: it was never
 * drawn there, and the first letter typed put the editor's own HTML in place
 * of ours, so no message anybody had written in carried it.
 *
 * Nothing for a signature with nothing in it -- the editor stores `<p></p>`
 * for one written and then deleted -- which would be a line above nothing,
 * and no second line for one that begins with its own.
 */
export function signatureBlock(signature?: SignatureSettings): string {
	if (!signature?.enabled) return "";
	const content = signature.html || escapeHtml(signature.text ?? "");
	if (!/<(img|hr)\b/i.test(content) && !htmlToPlainText(content).trim()) {
		return "";
	}
	return OWN_LINE.test(content) ? content : `<hr>${content}`;
}
