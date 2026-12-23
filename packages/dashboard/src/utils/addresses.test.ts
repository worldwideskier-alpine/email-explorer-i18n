import { describe, expect, it } from "vitest";
import {
	addressAt,
	splitAddresses,
	uniqueAddresses,
	withAddressAt,
} from "./addresses";

describe("an address field split into addresses", () => {
	it("splits at commas and drops the empty ones", () => {
		expect(splitAddresses(" a@example.com, b@example.com ,, ")).toEqual([
			"a@example.com",
			"b@example.com",
		]);
	});

	/**
	 * The Worker stores `"a,b"@example.com` with its quotes, so a reply-all
	 * offers it whole. Split at every comma, it became `"a` and
	 * `b"@example.com`.
	 */
	it("keeps a comma inside quotes in its address", () => {
		expect(splitAddresses('"a,b"@example.com, c@example.com')).toEqual([
			'"a,b"@example.com',
			"c@example.com",
		]);
		expect(splitAddresses('"q\\",x"@example.com, d@example.com')).toEqual([
			'"q\\",x"@example.com',
			"d@example.com",
		]);
	});

	it("keeps a pasted display name with a comma in one piece", () => {
		expect(
			splitAddresses('"Doe, John" <john@example.com>, e@example.com'),
		).toEqual(['"Doe, John" <john@example.com>', "e@example.com"]);
	});
});

describe("addresses made unique", () => {
	it("compares without case and keeps the first spelling", () => {
		expect(uniqueAddresses(["A@x.org", "b@x.org", "a@x.org"])).toEqual([
			"A@x.org",
			"b@x.org",
		]);
	});

	it("leaves out what is already elsewhere", () => {
		expect(uniqueAddresses(["C@x.org", "d@x.org"], ["c@x.org"])).toEqual([
			"d@x.org",
		]);
	});
});

describe("the address the caret is in", () => {
	const list = 'ann@example.org, "a,b"@example.org, ta';

	it("is the entry around it, commas inside quotes and all", () => {
		expect(addressAt(list, 3)).toBe("ann@example.org");
		expect(addressAt(list, 20)).toBe('"a,b"@example.org');
		expect(addressAt(list, list.length)).toBe("ta");
		expect(addressAt("ann@example.org, ", 17)).toBe("");
		expect(addressAt("", 0)).toBe("");
	});

	it("is replaced alone, with a comma after the last", () => {
		expect(withAddressAt(list, list.length, "tan@example.org")).toEqual({
			value: 'ann@example.org, "a,b"@example.org, tan@example.org, ',
			caret: 53,
		});
		expect(withAddressAt("an, bob@example.org", 2, "ann@example.org")).toEqual({
			value: "ann@example.org, bob@example.org",
			caret: 15,
		});
		expect(withAddressAt("", 0, "a@example.org").value).toBe("a@example.org, ");
	});
});
