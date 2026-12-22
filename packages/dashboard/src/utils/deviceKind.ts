/**
 * What this dashboard is open on. The Worker keeps a phone's sign-in going
 * for as long as it is used, and a computer's for thirty days
 * (packages/worker/src/session-life.ts).
 *
 * Decided here and not from the User-Agent there: an iPad asks for desktop
 * sites by default and then says it is a Macintosh, as a large Android tablet
 * says it is Linux. What gives them away is `window.orientation`, which the
 * three engines build for phones and tablets and leave out on a computer
 * (read in their sources, December 2026: WebKit's ORIENTATION_EVENTS,
 * Chromium's OrientationEvent, Gecko's MOZ_WIDGET_ANDROID). Not the touches a
 * device reports, nor `navigator.standalone`: a computer may have a touch
 * screen, and WebKit has the second on a Macintosh too. Either would keep a
 * shared computer signed in for a year.
 */
export type DeviceKind = "phone" | "computer";

export function deviceKind(
	page: { orientation?: unknown; navigator: { userAgent: string } } = window,
): DeviceKind {
	if ("orientation" in page) return "phone";
	return /Android|iPhone|iPad|iPod|Mobi/.test(page.navigator.userAgent)
		? "phone"
		: "computer";
}
