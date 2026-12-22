import { describe, expect, it } from "vitest";
import { isScalar, isSeq, parse, parseDocument, visit } from "yaml";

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
 * The same holds for `trustPolicy: no-downgrade`, which refuses a release
 * published with weaker evidence of where it came from than one before it:
 * the setting itself, `trustPolicyIgnoreAfter` (which stops checking every
 * release older than it), and exclusions, each an exact release the
 * lockfile still pins and explained beside it -- a line left for a release
 * that has gone would let that release back in unexamined.
 *
 * What is written there is not all pnpm reads. A merge key, which pnpm's
 * parser follows and the one here does not, an alias, and a pnpmfile, whose
 * `updateConfig` hook can rewrite any setting, are refused whole.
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

const lockfileSource = readOne(
	import.meta.glob<string>("../../../../pnpm-lock.yaml", {
		query: "?raw",
		import: "default",
		eager: true,
	}),
);

const workflows = import.meta.glob<string>(
	"../../../../.github/workflows/*.yml",
	{ query: "?raw", import: "default", eager: true },
);

/** A pnpmfile at the root, which pnpm loads without being told to. */
const pnpmfiles = Object.keys(
	import.meta.glob("../../../../.pnpmfile.{cjs,mjs,js}", { query: "?raw" }),
);

const WEEK_IN_MINUTES = 7 * 24 * 60;

/** A version policy entry that names exact releases: `name@1.2.3 || 1.2.4`. */
const EXACT_RELEASES =
	/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*@\d+\.\d+\.\d+(-[\w.]+)?( \|\| \d+\.\d+\.\d+(-[\w.]+)?)*$/;

/** A GitHub advisory's id, as the exclusion's comment has to name it. */
const ADVISORY = /GHSA(-[23456789cfghjmpqrvwx]{4}){3}/;

type Settings = Record<string, unknown>;

/**
 * A list's entries with the comments written beside them or on the lines
 * above. The parser puts a comment above the first entry on the list itself,
 * so that one is read from there.
 */
function entriesWithNotes(
	source: string,
	key: string,
): { entry: unknown; note: string }[] {
	const list = parseDocument(source).get(key, true);
	if (list == null) return [];
	if (!isSeq(list))
		return [{ entry: isScalar(list) ? list.value : list, note: "" }];
	return list.items.map((item, index) => ({
		entry: isScalar(item) ? item.value : item,
		note: [
			index === 0 ? list.commentBefore : "",
			isScalar(item) ? item.commentBefore : "",
			isScalar(item) ? item.comment : "",
		].join(" "),
	}));
}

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
	for (const { entry, note } of entriesWithNotes(
		source,
		"minimumReleaseAgeExclude",
	)) {
		if (!ADVISORY.test(note)) {
			problems.push(`${String(entry)} names no advisory beside it`);
		}
	}
	return problems;
}

/** The releases a lockfile pins, as `name@version`. */
function lockedReleases(source: string): Set<string> {
	return new Set(Object.keys(asSettings(asSettings(parse(source)).packages)));
}

/** What pnpm takes from pnpm-workspace.yaml for the evidence of publishing. */
function trustProblems(source: string, locked: Set<string>): string[] {
	const settings = asSettings(parse(source));
	const problems: string[] = [];
	if (settings.trustPolicy !== "no-downgrade") {
		problems.push(`trustPolicy is ${String(settings.trustPolicy)}`);
	}
	if ("trustPolicyIgnoreAfter" in settings) {
		problems.push("trustPolicyIgnoreAfter stops checking older releases");
	}
	for (const { entry, note } of entriesWithNotes(
		source,
		"trustPolicyExclude",
	)) {
		if (typeof entry !== "string" || !EXACT_RELEASES.test(entry)) {
			problems.push(`${String(entry)} is not an exact release`);
			continue;
		}
		const at = entry.indexOf("@", 1);
		for (const version of entry.slice(at + 1).split(" || ")) {
			const release = `${entry.slice(0, at)}@${version}`;
			if (!locked.has(release)) {
				problems.push(`${release} is not in the lockfile`);
			}
		}
		if (note.trim() === "") {
			problems.push(`${entry} says nothing beside it of why`);
		}
	}
	return problems;
}

/** The ways to a setting that reading the settings would not show. */
function hiddenSettings(source: string): string[] {
	const problems: string[] = [];
	visit(parseDocument(source), {
		Alias: () => {
			problems.push("an alias");
		},
		Pair: (_, pair) => {
			if (isScalar(pair.key) && pair.key.value === "<<") {
				problems.push("a merge key");
			}
		},
	});
	for (const key of ["pnpmfile", "globalPnpmfile", "configDependencies"]) {
		if (key in asSettings(parse(source))) {
			problems.push(`${key} loads hooks that can change the settings`);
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
const LOOSENING_FLAG =
	/trust[-_]?lockfile|trust[-_]?policy|minimum[-_]?release[-_]?age/i;

describe("the week a release waits", () => {
	it("is read from the files it is set in", () => {
		expect(workspaceSource).toContain("packages:");
		expect(dependabotSource).toContain("package-ecosystem:");
		expect(Object.keys(workflows).length).toBeGreaterThan(0);
	});

	it("keeps pnpm from installing anything younger than a week", () => {
		expect(releaseAgeProblems(workspaceSource)).toEqual([]);
	});

	it("keeps pnpm from taking a release published with weaker evidence", () => {
		const locked = lockedReleases(lockfileSource);
		expect(locked.size).toBeGreaterThan(100);
		expect(trustProblems(workspaceSource, locked)).toEqual([]);
	});

	it("sets nothing where the checks above would not see it", () => {
		expect(hiddenSettings(workspaceSource)).toEqual([]);
		expect(pnpmfiles).toEqual([]);
		// pnpm writes this into the lockfile when a pnpmfile is in use.
		expect(asSettings(parse(lockfileSource))).not.toHaveProperty(
			"pnpmfileChecksum",
		);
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

	it("reads an advisory written above the first exclusion", () => {
		expect(
			releaseAgeProblems(
				`${week}minimumReleaseAgeExclude:\n  # GHSA-37g9-w4hg-h9qr\n  - 'ws@8.23.2'\n`,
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

	it("refuses a trust policy that is off, partial or excludes too much", () => {
		const locked = new Set(["semver@6.3.1", "chokidar@4.0.3", "ws@8.23.1"]);
		const on = "trustPolicy: no-downgrade\n";
		expect(trustProblems(on, locked)).toEqual([]);
		expect(
			trustProblems(
				`${on}trustPolicyExclude:\n  # 6.x never had provenance\n  - semver@6.3.1\n  - 'chokidar@4.0.3' # compared with 4.0.1\n`,
				locked,
			),
		).toEqual([]);
		for (const settings of [
			"",
			"trustPolicy: off\n",
			`${on}trustPolicyIgnoreAfter: 525600\n`,
			`${on}trustPolicyExclude:\n  # why\n  - semver\n`,
			`${on}trustPolicyExclude:\n  # why\n  - '@cloudflare/*'\n`,
			`${on}trustPolicyExclude:\n  # why\n  - semver@^6.3.1\n`,
			`${on}trustPolicyExclude: semver\n`,
			`${on}trustPolicyExclude:\n  # why\n  - chokidar@4.0.2\n`,
			`${on}trustPolicyExclude:\n  # why\n  - semver@6.3.1 || 6.3.0\n`,
			`${on}trustPolicyExclude:\n  - semver@6.3.1\n`,
		]) {
			expect(trustProblems(settings, locked), settings).not.toEqual([]);
		}
	});

	it("refuses a setting brought in from elsewhere", () => {
		expect(hiddenSettings("trustPolicy: no-downgrade\n")).toEqual([]);
		for (const settings of [
			"<<: {trustPolicyIgnoreAfter: 1}\n",
			"a: &a {minimumReleaseAgeStrict: false}\n<<: *a\n",
			"a: &a ws\nminimumReleaseAgeExclude: [*a]\n",
			"pnpmfile: tools/hooks.cjs\n",
			"globalPnpmfile: /tmp/hooks.cjs\n",
			"configDependencies:\n  pnpm-plugin-x: 1.0.0\n",
		]) {
			expect(hiddenSettings(settings), settings).not.toEqual([]);
		}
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
