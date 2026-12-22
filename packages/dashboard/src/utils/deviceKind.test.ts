import { describe, expect, it } from "vitest";
import { deviceKind } from "./deviceKind";

/**
 * A phone's sign-in is kept while it is used; a computer's is not. A phone or
 * tablet showing desktop sites says it is a computer, and only
 * `window.orientation`, which a computer's browser does not have, says
 * otherwise.
 */
const MAC =
	"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15";
const LINUX =
	"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const ANDROID =
	"Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const IPHONE =
	"Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1";

describe("what the dashboard says it is open on", () => {
	it.each([
		[
			"Chrome on Android",
			{ orientation: 0, navigator: { userAgent: ANDROID } },
		],
		["an iPhone", { orientation: 0, navigator: { userAgent: IPHONE } }],
		[
			"a phone whose browser has no window.orientation",
			{ navigator: { userAgent: ANDROID } },
		],
		[
			"an iPad, which says it is a Macintosh",
			{ orientation: 90, navigator: { userAgent: MAC } },
		],
		[
			"Android showing desktop sites, which says it is Linux",
			{ orientation: 0, navigator: { userAgent: LINUX } },
		],
	])("is a phone: %s", (_name, page) => {
		expect(deviceKind(page)).toBe("phone");
	});

	it.each([
		[
			"a Mac, whatever its screen and its Safari have",
			{ navigator: { userAgent: MAC, maxTouchPoints: 5, standalone: false } },
		],
		["Linux", { navigator: { userAgent: LINUX, maxTouchPoints: 10 } }],
		[
			"a Windows laptop with a touch screen",
			{
				navigator: {
					userAgent:
						"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
					maxTouchPoints: 10,
				},
			},
		],
	])("is a computer: %s", (_name, page) => {
		expect(deviceKind(page)).toBe("computer");
	});
});
