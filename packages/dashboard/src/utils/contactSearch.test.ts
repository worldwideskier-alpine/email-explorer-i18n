import { describe, expect, it } from "vitest";
import { calledName, initialOf, matchingContacts } from "./contactSearch";

const people = [
	{ id: 1, name: "Joanna Bell", email: "jb@example.org" },
	{ id: 2, name: "Anna Reed", email: "reed@example.org" },
	{ id: 3, name: null, email: "anna.k@example.com" },
	{ id: 4, name: "ﾀﾅｶ 見本", email: "t@example.org" },
];
const found = (query: string) =>
	matchingContacts(people, query).map(({ id }) => id);

describe("looking for a contact", () => {
	it("finds by name or address, those that begin with it first", () => {
		expect(found("anna")).toEqual([2, 3, 1]);
		expect(found("EXAMPLE.COM")).toEqual([3]);
		expect(found("nobody")).toEqual([]);
	});
	it("gives everybody, in order, when nothing is asked", () => {
		expect(found("  ")).toEqual([1, 2, 3, 4]);
	});
	it("wants every word, wherever it is", () => {
		expect(found("reed anna")).toEqual([2]);
	});
	it("reads full-width and half-width as one", () => {
		expect(found("タナカ")).toEqual([4]);
		expect(found("ｒｅｅｄ")).toEqual([2]);
	});
	it("calls one without a name by the address", () => {
		expect(calledName(people[2])).toBe("anna.k@example.com");
		expect(initialOf(people[2])).toBe("A");
		expect(initialOf({ name: "😀 x", email: "" })).toBe("😀");
	});
});
