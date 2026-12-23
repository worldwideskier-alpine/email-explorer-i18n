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

/**
 * A message as plain text, with `-- ` above the signature in place of the
 * drawn line when nothing follows it.
 *
 * Two hyphens and a space, alone on a line, is how mail has long marked a
 * signature (RFC 3676, 4.3). Clients act on it: Thunderbird greys what comes
 * after and leaves it out of the quote when somebody replies. That is also
 * why a reply or a forward keeps the drawn line: the signature stands above
 * the original there, which would be taken for part of it and dropped.
 *
 * Asked of the text rather than of what is being written, so a message
 * resumed from a draft is read as it was the first time. A lone `--` is this
 * line after a draft: the space at its end does not come through HTML.
 */
export function toPlainText(
	html: string,
	signature?: SignatureSettings,
): string {
	const text = htmlToPlainText(html);
	const own = htmlToPlainText(signatureBlock(signature)).replace(
		/^-{40}\n+/,
		"",
	);
	if (!own || !text.endsWith(own)) return text;
	const above = text.slice(0, -own.length);
	const line = /(?:^|\n)(-{40}|--)\n+$/.exec(above);
	if (!line) return text;
	const start = above.lastIndexOf(line[1] as string);
	return `${above.slice(0, start)}-- \n${own}`;
}

/** A message that opens on a blank line, left there to write on. */
const BLANK_TOP = /^\s*(?:<br\b|<p\b[^>]*>\s*(?:<br\b|<\/p>))/i;

/**
 * The same, to go on writing in.
 *
 * The conversion drops the blank lines a message opens with, which is right
 * for one that is finished and wrong here: the signature, the quote or the
 * forwarded message was then on line one, with nowhere to write above it.
 */
export function toPlainTextDraft(
	html: string,
	signature?: SignatureSettings,
): string {
	const text = toPlainText(html, signature);
	return text && (BLANK_TOP.test(html) || text.startsWith(">"))
		? `\n\n${text}`
		: text;
}
