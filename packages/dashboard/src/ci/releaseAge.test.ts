import { describe, expect, it } from "vitest";

/**
 * Nothing published less than a week ago is installed, and Dependabot offers
 * nothing younger either. The weekly check-in takes minors and patches
 * without asking the owner (CLAUDE.md, "依存の更新"), so this week is what
 * stands between a hijacked release and production: such a release is
 * usually found and pulled within days.
 *
 * pnpm holds it on every install, CI's included, by checking each entry of
 * the lockfile -- so what has to be held here is only the settings, which
 * one line can quietly loosen: a smaller number, or a package excluded by
 * name, which excludes every release of it from then on rather than the one
 * fix a reviewed advisory named.
 *
 * Read with import.meta.glob rather than node:fs for the reason
 * formContrast.test.ts documents: src/ is type-checked without Node types.
 */

function readOne(glob: Record<string, string>): string {
	return Object.values(glob)[0] ?? "";
}

const workspace = readOne(
	import.meta.glob<string>("../../../../pnpm-workspace.yaml", {
		query: "?raw",
		import: "default",
		eager: true,
	}),
);

const dependabot = readOne(
	import.meta.glob<string>("../../../../.github/dependabot.yml", {
		query: "?raw",
		import: "default",
		eager: true,
	}),
);

const WEEK_IN_MINUTES = 7 * 24 * 60;

/** The lines of a YAML file as its parser reads them, comments left out. */
function codeLines(source: string): string[] {
	return source
		.replace(/\r\n/g, "\n")
		.split("\n")
		.filter((line) => line.trim() !== "" && !line.trim().startsWith("#"));
}

/** The items of a top-level block list, e.g. `key:` then `  - "a"`. */
function topLevelList(source: string, key: string): string[] | undefined {
	const lines = codeLines(source);
	const start = lines.findIndex((line) => line.startsWith(`${key}:`));
	if (start < 0) return undefined;
	const inline = lines[start].slice(key.length + 1).trim();
	if (inline !== "") return [inline];
	const items: string[] = [];
	for (const line of lines.slice(start + 1)) {
		if (!/^\s/.test(line)) break;
		items.push(
			line
				.trim()
				.replace(/^-\s*/, "")
				.replace(/^["']|["']$/g, ""),
		);
	}
	return items;
}

/** A version policy entry that names exact releases: `name@1.2.3 || 1.2.4`. */
const EXACT_RELEASES =
	/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*@\d+\.\d+\.\d+(-[\w.]+)?( \|\| \d+\.\d+\.\d+(-[\w.]+)?)*$/;

describe("the week a release waits", () => {
	it("is read from the files it is set in", () => {
		expect(workspace).toContain("packages:");
		expect(dependabot).toContain("package-ecosystem:");
	});

	it("keeps pnpm from installing anything younger than a week", () => {
		const settings = codeLines(workspace).filter((line) =>
			line.startsWith("minimumReleaseAge:"),
		);
		expect(settings).toHaveLength(1);
		const minutes = Number(settings[0].split(":")[1].trim());
		expect(minutes).toBeGreaterThanOrEqual(WEEK_IN_MINUTES);
	});

	it("excludes only exact releases, never a whole package", () => {
		const excluded = topLevelList(workspace, "minimumReleaseAgeExclude") ?? [];
		for (const entry of excluded) {
			expect(entry).toMatch(EXACT_RELEASES);
		}
	});

	it("tells an exact release from a package, as the rule above means", () => {
		expect("ws@8.23.2").toMatch(EXACT_RELEASES);
		expect("@intlify/core-base@11.4.22 || 11.4.23").toMatch(EXACT_RELEASES);
		expect("ws").not.toMatch(EXACT_RELEASES);
		expect("@cloudflare/*").not.toMatch(EXACT_RELEASES);
		expect("ws@^8.23.2").not.toMatch(EXACT_RELEASES);
		expect("ws@8.x").not.toMatch(EXACT_RELEASES);
	});

	it("makes Dependabot wait the same week, for every ecosystem", () => {
		const entries = dependabot
			.replace(/\r\n/g, "\n")
			.split(/\n {2}- package-ecosystem:/)
			.slice(1);
		expect(entries.length).toBeGreaterThan(0);
		for (const entry of entries) {
			const ecosystem = entry.split("\n")[0].trim();
			const lines = codeLines(entry);
			const cooldown = lines.indexOf("    cooldown:");
			expect(cooldown, ecosystem).toBeGreaterThanOrEqual(0);
			const days = lines
				.slice(cooldown + 1)
				.find((line) => /^ {6}default-days:/.test(line));
			expect(days, ecosystem).toBeDefined();
			expect(
				Number(days?.split(":")[1].trim()),
				ecosystem,
			).toBeGreaterThanOrEqual(7);
		}
	});
});
