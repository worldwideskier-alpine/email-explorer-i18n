/**
 * The address fields hold what the user typed: a comma-separated list, which
 * is what `<input type="email" multiple>` validates and what a pasted list
 * from another mail client looks like. The send API wants the addresses as an
 * array, so the split happens here, on the way out.
 *
 * Empty entries are dropped rather than sent, because a trailing comma while
 * typing is normal and would otherwise fail validation on the server.
 */
export function splitAddresses(value: string): string[] {
	return commaSeparated(value)
		.map((address) => address.trim())
		.filter(Boolean);
}

/**
 * Split at the commas that separate addresses, not the ones inside them: a
 * quoted local part (`"a,b"@example.com`) or display name (`"Doe, J" <j@x>`)
 * may hold one. Split at every comma, `"a,b"@example.com` became `"a` and
 * `b"@example.com`.
 */
function commaSeparated(value: string): string[] {
	return partsOf(value).map(({ start, end }) => value.slice(start, end));
}

/** Where each part of a comma-separated list begins and ends. */
function partsOf(value: string): { start: number; end: number }[] {
	const parts: { start: number; end: number }[] = [];
	let start = 0;
	let quoted = false;
	for (let i = 0; i < value.length; i++) {
		const ch = value[i];
		if (quoted && ch === "\\") i++;
		else if (ch === '"') quoted = !quoted;
		else if (!quoted && ch === ",") {
			parts.push({ start, end: i });
			start = i + 1;
		}
	}
	parts.push({ start, end: value.length });
	return parts;
}

/** The entry of an address field that the caret is in, trimmed. */
export function addressAt(value: string, caret: number): string {
	const { start, end } = partAt(value, caret);
	return value.slice(start, end).trim();
}

/**
 * The field with the entry the caret is in replaced by `address`, and where
 * the caret goes. After the last one a comma follows, so that the next can be
 * typed or picked at once.
 */
export function withAddressAt(
	value: string,
	caret: number,
	address: string,
): { value: string; caret: number } {
	const { start, end } = partAt(value, caret);
	const before = `${value.slice(0, start)}${start > 0 ? " " : ""}${address}`;
	const after = value.slice(end);
	return after
		? { value: before + after, caret: before.length }
		: { value: `${before}, `, caret: before.length + 2 };
}

const partAt = (value: string, caret: number) => {
	const parts = partsOf(value);
	return parts.find(({ end }) => caret <= end) ?? parts[parts.length - 1];
};

/**
 * Each address once, the first spelling kept, and none that is in `already`.
 *
 * Compared without case, as mail servers do in practice: `A@x` and `a@x`
 * were both kept by a `Set`, and reply-all sent the same person two copies --
 * or one in To and another in Cc.
 */
export function uniqueAddresses(
	addresses: string[],
	already: string[] = [],
): string[] {
	const seen = new Set(already.map((a) => a.trim().toLowerCase()));
	const out: string[] = [];
	for (const address of addresses) {
		const key = address.trim().toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(address);
	}
	return out;
}
