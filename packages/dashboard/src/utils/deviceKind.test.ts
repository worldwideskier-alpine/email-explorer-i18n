import { describe, expect, it } from "vitest";
import { deviceKind } from "./deviceKind";

/** A phone's sign-in is kept while it is used; a computer's is not. */
describe("what the dashboard says it is open on", () => {
	const on = (userAgent: string, maxTouchPoints = 0) =>
		deviceKind({ userAgent, maxTouchPoints });

	it.each([
		[
			"Chrome on Android",
			"Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
			5,
		],
		[
			"an Android tablet",
			"Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
			5,
		],
		[
			"Firefox on Android",
			"Mozilla/5.0 (Android 15; Mobile; rv:142.0) Gecko/142.0 Firefox/142.0",
			5,
		],
		[
			"an iPhone",
			"Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1",
			5,
		],
		[
			"an iPad, which says it is a Macintosh",
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15",
			5,
		],
	])("is a phone: %s", (_name, userAgent, touches) => {
		expect(on(userAgent, touches)).toBe("phone");
	});

	it.each([
		[
			"a Mac",
			"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15",
			0,
		],
		[
			"a Windows laptop with a touch screen",
			"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
			10,
		],
		[
			"Linux",
			"Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
			10,
		],
		[
			"a Chromebook",
			"Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
			10,
		],
	])("is a computer: %s", (_name, userAgent, touches) => {
		expect(on(userAgent, touches)).toBe("computer");
	});
});
