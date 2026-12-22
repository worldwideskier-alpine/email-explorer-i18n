/**
 * What this dashboard is open on. The Worker keeps a phone's sign-in going
 * for as long as it is used, and a computer's for thirty days
 * (packages/worker/src/session-life.ts).
 *
 * Decided here and not from the User-Agent there: an iPad asks for desktop
 * sites by default, and then says it is a Macintosh. A Macintosh has no touch
 * screen, so one that reports several touches at once is an iPad (or an
 * iPhone showing the desktop site). An Android phone showing the desktop
 * site says nothing that tells it from a Linux laptop, and counts as a
 * computer.
 */
export type DeviceKind = "phone" | "computer";

export function deviceKind(
	browser: Pick<Navigator, "userAgent" | "maxTouchPoints"> = navigator,
): DeviceKind {
	const { userAgent, maxTouchPoints } = browser;
	if (/Android|iPhone|iPad|iPod|Mobi/.test(userAgent)) return "phone";
	if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return "phone";
	return "computer";
}
