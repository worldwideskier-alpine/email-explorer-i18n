import { describe, expect, it } from "vitest";
import { isScalar, isSeq, parse, parseDocument } from "yaml";

/**
 * Nothing published less than a week ago is installed, and Dependabot's
 * version updates offer nothing younger either. The weekly check-in takes
 * minors and patches without asking the owner (CLAUDE.md, "依存の更新"), so
 * this week is the time a hijacked release has to be found and pulled before
 * it runs here.
 *
 * pnpm holds it by checking each entry of the lockfile whenever an install
 * has not yet verified that lockfile, CI's included -- so what has to be held
 * here is the settings, which one line can quietly loosen: a smaller number;
 * a package excluded by name, which excludes every release of it from then on
 * rather than the one fix a reviewed advisory named; `trustLockfile`, which
 * skips the check of the lockfile; `minimumReleaseAgeStrict: false`, which
 * lets an install take a young release and write it into the exclusions
 * itself; or a flag in a workflow that does either.
 *
 * The files are read with a YAML parser, as pnpm and Dependabot read them: a
 * reading line by line missed a list written without indentation, a quoted
 * key and an entry that did not start with `package-ecosystem`.
 *
 * Read with import.meta.glob rather than node:fs for the reason
 * formContrast.test.ts documents: src/ is type-checked without Node types.
 */

function readOne(glob: Record<string, string>): string {
	return Object.values(glob)[0] ?? "";
}

const workspaceSource = readOne(
	import.meta.glob<string>("../../../../pnpm-workspace.yaml", {
		query: "?raw",
		import: "default",
		eager: true,
	}),
);

const dependabotSource = readOne(
	import.meta.glob<string>("../../../../.github/dependabot.yml", {
		query: "?raw",
		import: "default",
		eager: true,
	}),
);

const workflows = import.meta.glob<string>(
	"../../../../.github/workflows/*.yml",
	{ query: "?raw", import: "default", eager: true },
);

const WEEK_IN_MINUTES = 7 * 24 * 60;

/** A version policy entry that names exact releases: `name@1.2.3 || 1.2.4`. */
const EXACT_RELEASES =
	/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*@\d+\.\d+\.\d+(-[\w.]+)?( \|\| \d+\.\d+\.\d+(-[\w.]+)?)*$/;

/** A GitHub advisory's id, as the exclusion's comment has to name it. */
const ADVISORY = /GHSA(-[23456789cfghjmpqrvwx]{4}){3}/;

type Settings = Record<string, unknown>;

function asSettings(value: unknown): Settings {
	return value !== null && typeof value === "object" ? (value as Settings) : {};
}

/** What pnpm takes from pnpm-workspace.yaml for the week's wait. */
function releaseAgeProblems(source: string): string[] {
	const settings = asSettings(parse(source));
	const problems: string[] = [];
	const age = settings.minimumReleaseAge;
	if (typeof age !== "number" || !(age >= WEEK_IN_MINUTES)) {
		problems.push(`minimumReleaseAge is ${String(age)}, not a week or more`);
	}
	if ("minimumReleaseAgeStrict" in settings) {
		if (settings.minimumReleaseAgeStrict !== true) {
			problems.push("minimumReleaseAgeStrict is set to something but true");
		}
	}
	if ("trustLockfile" in settings && settings.trustLockfile !== false) {
		problems.push("trustLockfile skips the check of the lockfile");
	}
	const excluded = settings.minimumReleaseAgeExclude;
	const entries =
		excluded === undefined || excluded === null
			? []
			: Array.isArray(excluded)
				? excluded
				: [excluded];
	for (const entry of entries) {
		if (typeof entry !== "string" || !EXACT_RELEASES.test(entry)) {
			problems.push(`${String(entry)} is not an exact release`);
		}
	}
	// pnpm writes an exclusion itself when an install is allowed to take a
	// young release (minimumReleaseAgeStrict false, in the file or in its
	// environment), appended to the list with no comment. So each one has to
	// name the advisory whose fix it is, beside it or on the line above.
	const list = parseDocument(source).get("minimumReleaseAgeExclude", true);
	const items = isSeq(list) ? list.items : list === undefined ? [] : [list];
	for (const item of items) {
		const note = isScalar(item)
			? `${item.commentBefore ?? ""} ${item.comment ?? ""}`
			: "";
		if (!ADVISORY.test(note)) {
			problems.push(`${String(item)} names no advisory beside it`);
		}
	}
	return problems;
}

const COOLDOWN_DAYS = [
	"default-days",
	"semver-major-days",
	"semver-minor-days",
	"semver-patch-days",
];

/** What Dependabot takes from dependabot.yml for the week's wait. */
function cooldownProblems(source: string): string[] {
	const updates = asSettings(parse(source)).updates;
	if (!Array.isArray(updates) || updates.length === 0) {
		return ["no updates are configured"];
	}
	const problems: string[] = [];
	for (const update of updates) {
		const entry = asSettings(update);
		const name = String(entry["package-ecosystem"]);
		const cooldown = asSettings(entry.cooldown);
		if (!(Number(cooldown["default-days"]) >= 7)) {
			problems.push(`${name}: default-days is not 7 or more`);
		}
		for (const key of COOLDOWN_DAYS) {
			if (key in cooldown && !(Number(cooldown[key]) >= 7)) {
				problems.push(`${name}: ${key} is under 7`);
			}
		}
		for (const key of ["include", "exclude"]) {
			if (key in cooldown) {
				problems.push(`${name}: the cooldown has an ${key} list`);
			}
		}
	}
	return problems;
}

/** A workflow line that would loosen the check from the command line. */
const LOOSENING_FLAG = /trust[-_]?lockfile|minimum[-_]?release[-_]?age/i;

describe("the week a release waits", () => {
	it("is read from the files it is set in", () => {
		expect(workspaceSource).toContain("packages:");
		expect(dependabotSource).toContain("package-ecosystem:");
		expect(Object.keys(workflows).length).toBeGreaterThan(0);
	});

	it("keeps pnpm from installing anything younger than a week", () => {
		expect(releaseAgeProblems(workspaceSource)).toEqual([]);
	});

	it("makes Dependabot wait the same week, for every ecosystem", () => {
		expect(cooldownProblems(dependabotSource)).toEqual([]);
	});

	it("is not loosened from a workflow", () => {
		for (const [path, source] of Object.entries(workflows)) {
			const lines = source
				.split("\n")
				.filter((line) => !line.trim().startsWith("#"));
			for (const line of lines) {
				expect(line, path).not.toMatch(LOOSENING_FLAG);
			}
		}
	});
});

describe("what the checks above refuse", () => {
	const week = "minimumReleaseAge: 10080\n";

	it("passes the settings as they are meant", () => {
		expect(releaseAgeProblems(week)).toEqual([]);
		expect(releaseAgeProblems(`${week}minimumReleaseAgeExclude: []\n`)).toEqual(
			[],
		);
		expect(
			releaseAgeProblems(
				`minimumReleaseAge: 10080 # a week\nminimumReleaseAgeStrict: true\nminimumReleaseAgeExclude:\n  - 'ws@8.23.2' # GHSA-37g9-w4hg-h9qr\n  # GHSA-9qc3-6rvc-p3mx, the fix\n  - "@intlify/core-base@11.4.22 || 11.4.23"\n`,
			),
		).toEqual([]);
	});

	it("refuses a shorter wait, or none", () => {
		expect(releaseAgeProblems("minimumReleaseAge: 1440\n")).not.toEqual([]);
		expect(releaseAgeProblems("# minimumReleaseAge: 10080\n")).not.toEqual([]);
		expect(releaseAgeProblems('minimumReleaseAge: "10080"\n')).not.toEqual([]);
	});

	it("refuses a whole package or a range, however the list is written", () => {
		for (const exclusion of [
			"minimumReleaseAgeExclude:\n  - ws\n",
			"minimumReleaseAgeExclude:\n- ws\n",
			"'minimumReleaseAgeExclude':\n  - ws\n",
			"minimumReleaseAgeExclude :\n  - ws\n",
			'minimumReleaseAgeExclude: ["ws"]\n',
			"minimumReleaseAgeExclude: ws\n",
			"minimumReleaseAgeExclude:\n  - '@cloudflare/*'\n",
			"minimumReleaseAgeExclude:\n  - ws@^8.23.2\n",
			"minimumReleaseAgeExclude:\n  - ws@8.x\n",
		]) {
			const problems = releaseAgeProblems(`${week}${exclusion}`);
			expect(
				problems.some((problem) => problem.endsWith("is not an exact release")),
				exclusion,
			).toBe(true);
		}
	});

	it("refuses an exclusion that names no advisory", () => {
		expect(
			releaseAgeProblems(
				`${week}minimumReleaseAgeExclude:\n  - 'ws@8.23.2' # GHSA-37g9-w4hg-h9qr\n  - '@cloudflare/workers-types@5.20261214.1'\n`,
			),
		).not.toEqual([]);
		expect(
			releaseAgeProblems(
				`${week}minimumReleaseAgeExclude:\n  - 'ws@8.23.2' # the fix\n`,
			),
		).not.toEqual([]);
	});

	it("refuses the settings that skip or soften the check", () => {
		expect(releaseAgeProblems(`${week}trustLockfile: true\n`)).not.toEqual([]);
		expect(
			releaseAgeProblems(`${week}minimumReleaseAgeStrict: false\n`),
		).not.toEqual([]);
	});

	it("refuses a cooldown that is missing, shorter or partial", () => {
		const entry = (cooldown: string) =>
			`version: 2\nupdates:\n  - package-ecosystem: "npm"\n    directory: "/"\n${cooldown}`;
		expect(
			cooldownProblems(entry("    cooldown:\n      default-days: 7\n")),
		).toEqual([]);
		for (const cooldown of [
			"",
			"    cooldown:\n      default-days: 3\n",
			"    cooldown:\n      default-days: 7\n      semver-patch-days: 0\n",
			'    cooldown:\n      default-days: 7\n      exclude: ["*"]\n',
			'    cooldown:\n      default-days: 7\n      include: ["hono"]\n',
		]) {
			expect(cooldownProblems(entry(cooldown)), cooldown).not.toEqual([]);
		}
		expect(
			cooldownProblems(
				'version: 2\nupdates:\n  - directory: "/"\n    package-ecosystem: "npm"\n',
			),
		).not.toEqual([]);
	});
});
