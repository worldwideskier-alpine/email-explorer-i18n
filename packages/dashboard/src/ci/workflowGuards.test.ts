import { describe, expect, it } from "vitest";
import { parse } from "yaml";

/**
 * The properties of the deploy workflow that keep a pull request from
 * reaching production.
 *
 * This repository is public, `main` deploys on push, and anyone may open a
 * pull request. Nothing about that is wrong -- what would be wrong is a pull
 * request quietly changing the rules that make it safe. Those rules live in
 * four lines of YAML, they are easy to weaken by accident, and a diff that
 * weakens them looks like a diff that tidies them.
 *
 * So they are asserted here. This runs in `test-dashboard`, which runs on
 * every pull request, so a change that removes any of them fails the pull
 * request that carries it -- before anyone has to notice it by reading.
 *
 * It cannot stop somebody who edits this file in the same pull request. It is
 * not meant to: nobody can merge here but the repository's owner. It is meant
 * so that the weakening has to be deliberate and visible, instead of arriving
 * inside a diff about something else.
 *
 * Read with import.meta.glob rather than node:fs for the reason
 * formContrast.test.ts documents: src/ is type-checked without Node types.
 */

const workflows = import.meta.glob<string>(
	"../../../../.github/workflows/*.yml",
	{
		query: "?raw",
		import: "default",
		eager: true,
	},
);

const deploy = Object.entries(workflows).find(([path]) =>
	path.endsWith("deploy.yml"),
)?.[1];

/** A step of the deploy job by its name: from its `name:` to the next step. */
function stepNamed(name: string): string {
	return (
		(deploy ?? "")
			.split(/\n {6}- /)
			.find((one) => one.startsWith(`name: ${name}\n`)) ?? ""
	);
}

/**
 * The lines of a step's `run: |` block as bash reads them, one command or
 * keyword each: indentation, blank lines and comments left out.
 */
function runLines(step: string): string[] {
	const lines = step.split("\n");
	const start = lines.indexOf("        run: |");
	if (start < 0) return [];
	const body: string[] = [];
	for (const line of lines.slice(start + 1)) {
		if (line.trim() === "") continue;
		if (!line.startsWith(" ".repeat(10))) break;
		body.push(line.trim());
	}
	return body.filter((line) => !line.startsWith("#"));
}

/** A job of the deploy workflow: from its key to the next job's. */
function jobNamed(name: string): string {
	const source = deploy ?? "";
	const from = source.indexOf(`\n  ${name}:\n`);
	if (from < 0) return "";
	const rest = source.slice(from + 1);
	const next = rest.slice(1).search(/\n {2}[a-z-]+:\n/);
	return next < 0 ? rest : rest.slice(0, next + 2);
}

/** A job's steps, each from its `- ` to the next. */
function stepsOf(job: string): string[] {
	return job.split(/\n {6}- /).slice(1);
}

/** The lines of a text that are not YAML comments. */
function uncommented(text: string): string[] {
	return text.split("\n").filter((line) => !line.trim().startsWith("#"));
}

/**
 * The simple commands of a bash script, those inside `$(...)` included: what
 * stands between the separators, with quoted text left out and what may
 * precede a command -- a keyword, an assignment, `timeout`, `env -u` -- taken
 * off. It reads the bash these workflows use, and what it cannot read comes
 * out as a command nobody allowed.
 */
function commandsOf(script: string): string[] {
	const found: string[] = [];
	const read = (from: number, nested: boolean): number => {
		let text = "";
		let quoted = false;
		const end = () => {
			found.push(text);
			text = "";
		};
		let at = from;
		for (; at < script.length; at++) {
			const char = script[at];
			if (char === "\\") {
				at++;
				if (!quoted) text += script[at] === "\n" ? " " : "\\";
			} else if (char === '"') {
				quoted = !quoted;
				if (quoted) text += '""';
			} else if (char === "$" && script[at + 1] === "(") {
				at = read(at + 2, true);
			} else if (char === "`") {
				text += "`";
			} else if (quoted) {
			} else if (char === "'") {
				at = script.indexOf("'", at + 1);
				if (at < 0) return script.length;
				text += "''";
			} else if (char === "#" && /(^|\s)$/.test(text)) {
				while (at + 1 < script.length && script[at + 1] !== "\n") at++;
			} else if (char === ")" && nested) {
				break;
			} else if (
				char === "\n" ||
				char === ";" ||
				char === "|" ||
				(char === "&" && !text.endsWith(">"))
			) {
				end();
			} else {
				text += char;
			}
		}
		end();
		return at;
	};
	read(0, false);
	const before =
		/^(?:(?:if|then|else|elif|do|while|until|!)(?:\s+|$)|\w+=\S*(?:\s+|$)|timeout \d+\s+|env(?: -u \w+)+\s+)/;
	return found
		.map((command) => {
			let rest = command.trim();
			while (before.test(rest)) rest = rest.replace(before, "");
			return rest;
		})
		.filter((command) => command !== "");
}

/** What the job that holds the Cloudflare token may run, and nothing else. */
const DEPLOY_COMMANDS = [
	/^pnpm install --frozen-lockfile$/,
	/^pnpm run deploy-dev-worker 2>&1$/,
	/^npx --no-install wrangler\s/,
	/^node (?:\.\.|packages\/worker)\/scripts\/[\w-]+\.mjs(?:\s|$)/,
	/^(?:set|echo|printf|sleep|cat|tee|exit|for|\[\[?)\s/,
	/^(?:break|true|done|fi)$/,
];

type Step = Record<string, unknown> & { run?: string; uses?: string };

/** The deploy job's steps, read as Actions reads them. */
function deploySteps(): Step[] {
	return parse(deploy ?? "").jobs.deploy.steps;
}

/** Every package.json of the workspace, the root's among them. */
const manifests = import.meta.glob<string>(
	[
		"../../../../package.json",
		"../../../*/package.json",
		"../../../worker/dev/package.json",
	],
	{ query: "?raw", import: "default", eager: true },
);

const workspace = Object.values(
	import.meta.glob<string>("../../../../pnpm-workspace.yaml", {
		query: "?raw",
		import: "default",
		eager: true,
	}),
)[0];

const PUSH_KEY_STEP = "Give the Worker a push key if it has none";
const OLD_PUSH_KEY_STEP = "Say whether an old push key is still kept on GitHub";

describe("the deploy workflow", () => {
	it("is where this test thinks it is", () => {
		// A rename would otherwise turn every assertion below into a silent pass.
		expect(deploy, "deploy.yml not found").toBeTruthy();
	});

	/**
	 * The line that keeps a pull request from deploying. Without it, opening a
	 * pull request against this repository would run the deploy job -- and the
	 * deploy job holds the Cloudflare token.
	 */
	it("deploys only from main, on a push or a run started by hand", () => {
		const guard = /^\s*deploy:\n\s*if: (.*)$/m.exec(deploy ?? "")?.[1] ?? "";
		expect(guard).toBe(
			"github.ref == 'refs/heads/main' && (github.event_name == 'push' || github.event_name == 'workflow_dispatch')",
		);
		expect(guard).not.toContain("pull_request");
	});

	/**
	 * `pull_request_target` runs the *base* branch's workflow with the pull
	 * request's code checked out, and with secrets. It is the single most
	 * common way a public repository leaks its credentials, and there is no
	 * use for it here.
	 */
	it("uses no trigger that would hand secrets to a pull request", () => {
		for (const [path, source] of Object.entries(workflows)) {
			expect(source, path).not.toContain("pull_request_target");
		}
	});

	/**
	 * The jobs that run on pull requests must not carry any secret. Even
	 * without one, a fork's pull request does not receive them -- but a
	 * deployment that relied on that alone would be one settings change away
	 * from handing them over.
	 */
	it("keeps every secret out of the jobs that pull requests run", () => {
		const jobs = deploy?.slice(deploy.indexOf("\njobs:\n"));
		const checks = jobs?.slice(0, jobs.indexOf("\n  deploy:"));
		expect(checks).toMatch(/\n {2}lint-and-build:\n/);
		expect(checks).toMatch(/\n {2}test-worker:\n/);
		expect(checks).toMatch(/\n {2}test-dashboard:\n/);
		expect(checks).not.toContain("secrets.");
	});

	/**
	 * The checks run side by side, and the deploy waits for every one of
	 * them. A check left out of `needs` would still run -- and production
	 * would be deployed whatever it said.
	 */
	it("deploys only after every check has passed", () => {
		const needs = /^\s*deploy:\n(?:.*\n)*?\s*needs: \[(.*)\]$/m.exec(
			deploy ?? "",
		)?.[1];
		expect(needs?.split(/,\s*/).sort()).toEqual([
			"advisories",
			"lint-and-build",
			"test-dashboard",
			"test-worker",
		]);
		const step = (job: string) => {
			const from = (deploy ?? "").slice(
				(deploy ?? "").indexOf(`\n  ${job}:\n`) + 1,
			);
			const next = from.slice(1).search(/\n {2}[a-z-]+:\n/);
			return next < 0 ? from : from.slice(0, next + 1);
		};
		expect(step("lint-and-build")).toMatch(/run: pnpm run lint\n/);
		expect(step("lint-and-build")).toMatch(/run: pnpm run build\n/);
		expect(step("test-worker")).toMatch(/run: pnpm test-worker\n/);
		expect(step("test-dashboard")).toMatch(/run: pnpm test-dashboard\n/);
		expect(step("advisories")).toMatch(
			/run: node packages\/worker\/scripts\/check-advisories\.mjs\n/,
		);
	});

	/**
	 * The advisory check holds a token and runs on every pull request. It
	 * reads a public database, so the token Actions gives every job -- read
	 * only, by the workflow's permissions -- is enough, and only the step
	 * that asks gets it. It installs nothing: a package's install script
	 * would run beside the token.
	 */
	it("asks GitHub's advisory database with the job's own token, installing nothing", () => {
		const from = (deploy ?? "").indexOf("\n  advisories:\n");
		const job = (deploy ?? "").slice(
			from,
			(deploy ?? "").indexOf("\n  deploy:\n", from),
		);
		expect(job).not.toBe("");
		expect(job).not.toMatch(/pnpm|npm (?:install|ci)|secrets\./);
		const steps = job.split(/\n {6}- /).slice(1);
		const holding = steps.filter((one) => one.includes("GITHUB_TOKEN"));
		expect(holding).toHaveLength(1);
		expect(holding[0]).toContain("GITHUB_TOKEN: ${{ github.token }}");
		expect(holding[0]).toContain(
			"run: node packages/worker/scripts/check-advisories.mjs",
		);
		expect(job.split("\n    steps:")[0]).not.toContain("env:");
	});

	/**
	 * The token goes to the steps that run wrangler and to nothing else. Set
	 * on the job, every step had it -- third-party actions and every install
	 * and build script included.
	 */
	it("hands the Cloudflare token only to the steps that use it", () => {
		const job = deploy?.slice(deploy.indexOf("\n  deploy:")) ?? "";
		const jobEnv = job.slice(
			job.indexOf("    env:"),
			job.indexOf("    steps:"),
		);
		expect(jobEnv).toBeTruthy();
		expect(jobEnv).not.toContain("CLOUDFLARE_API_TOKEN");

		const steps = job.split(/\n {6}- /).slice(1);
		const holding = steps.filter((step) =>
			step.includes("secrets.CLOUDFLARE_API_TOKEN"),
		);
		expect(holding.length).toBeGreaterThan(0);
		for (const step of holding) {
			expect(step, step.split("\n")[0]).toMatch(/wrangler|deploy-dev-worker/);
		}
	});

	/**
	 * wrangler decides what to print: the address it deployed to, and -- when
	 * a token is refused -- the email of the account that owns it. A fork that
	 * has not set PRODUCTION_URL has nothing masking the first, and the first
	 * account to register becomes root; the second is somebody's address in a
	 * public log. Only one step filtered the one and one the other. Now every
	 * command a token-holding step runs goes through withhold.mjs (tested in
	 * the worker's log-redaction.test.ts), except one whose output is thrown
	 * away, and under pipefail so that a failed wrangler still fails.
	 */
	it("keeps every address out of what wrangler prints", () => {
		const job = deploy?.slice(deploy.indexOf("\n  deploy:")) ?? "";
		const steps = job
			.split(/\n {6}- /)
			.filter((step) => step.includes("secrets.CLOUDFLARE_API_TOKEN"));
		expect(steps.length).toBeGreaterThanOrEqual(4);
		for (const step of steps) {
			const name = step.split("\n")[0];
			const script = step
				.slice(step.indexOf("run: |"))
				.replace(/\\\n\s*/g, " ");
			const commands = script
				.split("\n")
				.filter((line) => !line.trim().startsWith("#"))
				.filter((line) => /wrangler|deploy-dev-worker/.test(line));
			expect(commands.length, name).toBeGreaterThan(0);
			for (const command of commands) {
				if (/> \/dev\/null 2>&1/.test(command)) continue;
				// A copy into a file of the runner's own may come first: tee
				// prints only what goes on down the pipe, to the filter.
				expect(command, name).toMatch(
					/2>&1\s+\|\s+(?:tee "\$RUNNER_TEMP\/[\w.-]+"\s+\|\s+)?node \S*withhold\.mjs/,
				);
				// Its failure matters unless it says it does not.
				if (!/\|\| true/.test(command)) {
					expect(script, name).toContain("set -o pipefail");
				}
			}
		}
	});

	/**
	 * The push key is made on the runner when the Worker has none, and goes
	 * to the Worker's secrets and nowhere else (scripts/push-key.mjs). It
	 * used to be a GitHub secret uploaded on every deploy; that copy is read
	 * by nothing now, and a step that took its value again could put it back
	 * over the Worker's own key. Only whether it is still set reaches a step,
	 * so that the deploy can say it should be deleted.
	 */
	it("hands no step the old GitHub copy of the push key, only whether it is set", () => {
		const mentions = Object.values(workflows).flatMap((source) =>
			[...source.matchAll(/\$\{\{[^}]*VAPID_PRIVATE_KEY[^}]*\}\}/g)].map(
				([expression]) => expression,
			),
		);
		expect(mentions).toEqual(["${{ secrets.VAPID_PRIVATE_KEY != '' }}"]);
		const step =
			(deploy ?? "")
				.split(/\n {6}- /)
				.find((one) => one.includes("secrets.VAPID_PRIVATE_KEY")) ?? "";
		expect(step).toMatch(/^name: Say whether an old push key/);
		expect(step).not.toContain("CLOUDFLARE_API_TOKEN");
		expect(step).not.toContain("wrangler");
		// The expression reaches the step as the string "true" or "false",
		// neither of them empty: a `-n` test would warn on every deploy,
		// whether the secret is there or not.
		expect(runLines(stepNamed(OLD_PUSH_KEY_STEP))).toEqual([
			'if [ "$OLD_PUSH_KEY_ON_GITHUB" = "true" ]; then',
			expect.stringMatching(
				/^echo "::warning::The VAPID_PRIVATE_KEY repository secret is no longer used/,
			),
			"fi",
		]);
	});

	/**
	 * The step that gives the Worker a push key asks first, and puts one only
	 * on "generate": a key put over an existing one quietly stops every
	 * device subscribed under it. The key it makes is held in one variable
	 * and handed to `wrangler secret put` on its stdin -- never echoed,
	 * written to a file, teed or exported, because it is not a GitHub secret
	 * and nothing would mask it in this public log. And only once it is not
	 * empty: `secret put` takes an empty stdin as the value, and the next
	 * deploy would find that key present and leave it.
	 */
	it("makes a push key only for a Worker without one, and hands it only to the Worker", () => {
		const step =
			(deploy ?? "")
				.split(/\n {6}- /)
				.find((one) =>
					one.startsWith("name: Give the Worker a push key if it has none"),
				) ?? "";
		expect(step, "the push key step is missing").toBeTruthy();
		const script = step
			.slice(step.indexOf("run: |"))
			.replace(/\\\n\s*/g, " ")
			.split("\n")
			.filter((line) => !line.trim().startsWith("#"))
			.map((line) => line.trim())
			.join("\n");
		const at = (text: string) => script.indexOf(text);
		expect(at("wrangler secret list --format json")).toBeGreaterThan(-1);
		expect(at("push-key-step.mjs decide")).toBeGreaterThan(
			at("wrangler secret list --format json"),
		);
		// Everything but "generate" ends the step before the key is made.
		const deciding = script.slice(
			at("push-key-step.mjs decide"),
			at("push-key-step.mjs generate"),
		);
		expect(deciding).toMatch(
			/if \[ "\$verdict" != "generate" \]; then\n(?:.*\n)*?exit 0\nfi/,
		);
		expect(at("wrangler secret put VAPID_PRIVATE_KEY")).toBeGreaterThan(
			at("push-key-step.mjs generate"),
		);

		// The key, line by line: made into one variable, checked, handed over.
		const generated = script
			.split("\n")
			.filter((line) => line.includes("push-key-step.mjs generate"));
		expect(generated).toEqual([
			'push_key="$(node ../scripts/push-key-step.mjs generate)" || push_key=""',
		]);
		const uses = script.split("\n").filter((line) => /push_key/.test(line));
		for (const line of uses) {
			if (line === generated[0]) continue;
			if (line === 'if [ -z "$push_key" ]; then') continue;
			expect(line).toMatch(
				/^if printf '%s' "\$push_key" \| (?:timeout \d+ )?npx --no-install wrangler secret put VAPID_PRIVATE_KEY 2>&1 \| node \S*withhold\.mjs; then$/,
			);
		}
		expect(uses).toHaveLength(3);
		expect(at('if [ -z "$push_key" ]; then')).toBeLessThan(
			at("wrangler secret put"),
		);
		expect(script).not.toMatch(/\btee\b|>\s*[^&\s]|>\s+\S|add-mask/);
		expect(script).not.toMatch(/GITHUB_(?:ENV|OUTPUT|STEP_SUMMARY)/);
	});

	/**
	 * Bash's trace prints each command before it runs, variables expanded,
	 * and the key is not a GitHub secret, so nothing masks it in this public
	 * log. Measured, with the step run under `bash -e` as GitHub runs it: one
	 * `set -o xtrace` added to it put the key's private part in the log three
	 * times -- as it was assigned, as it was checked for being empty, and as
	 * it was handed to `secret put`. A trace is turned on in more
	 * spellings than `set -x` -- `set -ex`, `set -euxo pipefail`, `set -o
	 * xtrace` -- and from outside the script too: a step's `shell: bash -ex
	 * {0}`, or the job's or the workflow's `defaults`.
	 */
	it("never traces the step that holds the push key", () => {
		const step = stepNamed(PUSH_KEY_STEP);
		expect(step, "the push key step is missing").toBeTruthy();
		const said = step
			.split("\n")
			.filter((line) => !line.trim().startsWith("#"))
			.join("\n");
		// A short option with an x in it, wherever it is given.
		expect(said).not.toMatch(/(?:^|\s)-[A-Za-z]*x[A-Za-z]*(?=\s|$)/m);
		expect(said).not.toMatch(/xtrace|BASH_XTRACEFD|SHELLOPTS|BASHOPTS/);
		expect(said).not.toMatch(/^\s*shell:/m);
		const shells = (deploy ?? "")
			.split("\n")
			.filter((line) => /^\s*shell:/.test(line));
		for (const shell of shells) {
			expect(shell).not.toMatch(/\s-[A-Za-z]*x|xtrace/);
		}
	});

	/**
	 * Neither push-key step may fail the run. Both come after the deploy, so
	 * a failed step would roll back new code that is live and working for
	 * the sake of a key; a Worker still without one is asked again on the
	 * next deploy. GitHub runs a `run:` block under `bash -e`, which ends the
	 * step at the first command that fails outside an `if` or an `||` -- so
	 * every line has to be one of the shapes that cannot: a keyword, `exit
	 * 0`, a fixed message, the list printed back, or an assignment that
	 * falls back to empty when what it ran failed.
	 */
	it("lets neither push-key step fail the run", () => {
		const cannotFail = [
			/^set -o pipefail$/,
			/^if .+; then$/,
			/^(?:then|else|fi)$/,
			/^exit 0$/,
			/^echo "[^"$`\\]*"$/,
			/^printf '%s\\n' "\$listed"$/,
			/^(\w+)="\$\(.+\)" \|\| \1=""$/,
		];
		for (const name of [OLD_PUSH_KEY_STEP, PUSH_KEY_STEP]) {
			const lines = runLines(stepNamed(name));
			expect(lines.length, name).toBeGreaterThan(0);
			for (const line of lines) {
				expect(
					cannotFail.some((shape) => shape.test(line)),
					`${name}: ${line}`,
				).toBe(true);
			}
		}
	});

	/**
	 * Creating a bucket that is already there is an error, and the step
	 * printed it on every deploy: an [ERROR] in every log that meant nothing.
	 * It asks first now, and keeps what the question prints out of the log.
	 */
	it("creates the bucket only when it is not there", () => {
		const step =
			(deploy ?? "")
				.split(/\n {6}- /)
				.find((s) => s.startsWith("name: Ensure R2 bucket exists")) ?? "";
		const asked = step.indexOf("r2 bucket info");
		const created = step.indexOf("r2 bucket create");
		expect(asked, "no r2 bucket info").toBeGreaterThan(-1);
		expect(created).toBeGreaterThan(asked);
		expect(step).toMatch(/r2 bucket info "\$bucket" > \/dev\/null 2>&1/);
	});

	/**
	 * Every job reads the repository and nothing more. The job that checks
	 * had no permissions of its own and ran with the repository's default
	 * token, while running every install and build script there is; a token
	 * that could write could push to main, which deploys.
	 */
	/**
	 * A hung install or test held a runner for GitHub's six hours; a whole
	 * run takes minutes.
	 */
	it("gives every job an end", () => {
		const section = (deploy ?? "").slice((deploy ?? "").indexOf("\njobs:\n"));
		const jobs = section.split(/\n {2}(?=[a-z-]+:\n)/).slice(1);
		expect(jobs.length).toBeGreaterThanOrEqual(2);
		for (const job of jobs) {
			expect(job, job.split("\n")[0]).toMatch(/\n {4}timeout-minutes: \d+/);
		}
	});

	/**
	 * The page and its bundle prove the assets only. The check is handed the
	 * version wrangler says is live, and asks the Worker whether it is that
	 * one -- and the bucket step asks the config for the bucket, rather than
	 * repeating a default of its own.
	 */
	it("asks the Worker for the version it published, and the config for the bucket", () => {
		const step = (name: string) =>
			(deploy ?? "")
				.split(/\n {6}- /)
				.find((one) => one.startsWith(`name: ${name}`)) ?? "";
		expect(step("Report the version that is live")).toContain("id: live");
		expect(step("Report the version that is live")).toContain(
			"live-version.mjs",
		);
		expect(step("Check the deployment serves this build")).toContain(
			"EXPECTED_WORKER_VERSION: ${{ steps.live.outputs.version }}",
		);
		// Asked whether or not PRODUCTION_URL is set: the address is read
		// from what the deploy printed, kept whole in a file the log never
		// shows. Behind an `if` on the secret, deleting it turned the check
		// off, and the rollback with it.
		expect(step("Check the deployment serves this build")).not.toMatch(
			/\n {8}if:/,
		);
		expect(runLines(step("Deploy Worker"))).toContain(
			'| tee "$RUNNER_TEMP/deploy-output.txt" \\',
		);
		expect(step("Ensure R2 bucket exists")).toContain(
			'bucket="$(node ../scripts/bucket-name.mjs)"',
		);
		expect(step("Ensure R2 bucket exists")).not.toMatch(/R2_BUCKET_NAME:-/);
	});

	it("gives every job a token that can only read", () => {
		for (const [path, source] of Object.entries(workflows)) {
			const top = /^permissions:\n((?: {2}.*\n)+)/m.exec(source)?.[1];
			expect(top?.trim(), path).toBe("contents: read");
			expect(source, path).not.toMatch(/:\s*write\b/);
			expect(source, path).not.toMatch(/permissions:\s*write-all/);
		}
	});

	it("leaves no token behind in a checkout", () => {
		for (const [path, source] of Object.entries(workflows)) {
			const checkouts = source.split("uses: actions/checkout@").slice(1);
			expect(checkouts.length, path).toBeGreaterThan(0);
			for (const checkout of checkouts) {
				expect(checkout.split("\n      - ")[0], path).toContain(
					"persist-credentials: false",
				);
			}
		}
	});

	/**
	 * Cloudflare's API fails a read now and then: on 2026-10-20 it answered
	 * the read after the deploy with "Internal authentication error [code:
	 * 10500]", and behind Access that read is the whole of the check, so the
	 * deploy was checked by nothing. Both reads of the live version are made
	 * again when they fail, three times in all, and stop at the first that
	 * answers.
	 */
	it("asks again for the live version when Cloudflare fails the read", () => {
		const steps = (deploy ?? "").split(/\n {6}- /);
		for (const name of [
			"Note the version that is live now",
			"Report the version that is live",
		]) {
			const lines = runLines(
				steps.find((one) => one.startsWith(`name: ${name}`)) ?? "",
			);
			const loop = lines.indexOf("for wait in 0 10 30; do");
			expect(loop, name).toBeGreaterThanOrEqual(0);
			expect(lines[loop + 1], name).toBe('sleep "$wait"');
			expect(lines[loop + 2], name).toBe(
				"if timeout 90 npx --no-install wrangler deployments status 2>&1 \\",
			);
			const then = lines.indexOf("break", loop);
			expect(lines[then - 1], name).toMatch(
				/\| tee "\$RUNNER_TEMP\/[\w.-]+"; then$/,
			);
			expect(lines[then + 1], name).toBe("fi");
			expect(lines.indexOf("done", loop), name).toBeGreaterThan(then);
		}
	});

	/**
	 * A deploy that fails after it went live is put back. The version to go
	 * back to has to be read before the deploy -- afterwards it is gone from
	 * `deployments status` -- and the step that uses it has to run on a
	 * failure, which a step without `failure()` never does.
	 */
	it("rolls a failed deploy back to the version live before it", () => {
		const steps = (deploy ?? "").split(/\n {6}- /);
		const at = (name: string) =>
			steps.findIndex((one) => one.startsWith(`name: ${name}`));
		const before = steps[at("Note the version that is live now")] ?? "";
		expect(before).toContain("id: before");
		expect(before).toContain("live-version.mjs");
		expect(at("Note the version that is live now")).toBeLessThan(
			at("Deploy Worker"),
		);
		const back = steps.at(-1) ?? "";
		expect(back).toMatch(
			/^name: Roll back to the version that was live before/,
		);
		expect(back).toContain(
			"if: failure() && steps.before.outputs.version != ''",
		);
		expect(back).toContain('wrangler rollback "$BEFORE"');
		expect(back).toContain("BEFORE: ${{ steps.before.outputs.version }}");
	});

	/**
	 * The Worker's Access settings are written from the redirect the deployed
	 * address answers with (scripts/access-door.mjs). After the deploy, so the
	 * address is the one just deployed to; never failing the run, since the
	 * code is live by then and a failure rolls it back; and the probe, which
	 * talks to the deployment, is run without the Cloudflare token.
	 */
	it("writes the Worker's Access settings from the deployment's own answer", () => {
		const steps = (deploy ?? "").split(/\n {6}- /);
		const at = (name: string) =>
			steps.findIndex((one) => one.startsWith(`name: ${name}`));
		const name = "Tell the Worker which Access team stands in front";
		expect(at(name)).toBeGreaterThan(at("Deploy Worker"));
		expect(at(name)).toBeLessThan(at("Check the deployment serves this build"));
		const step = steps[at(name)] ?? "";
		expect(step).not.toMatch(/\n {8}if:/);
		const lines = runLines(step);
		expect(lines).toContain(
			"env -u CLOUDFLARE_API_TOKEN -u CLOUDFLARE_ACCOUNT_ID node ../scripts/access-door.mjs || true",
		);
		// Under `bash -e`, every line one that cannot end the step.
		const cannotFail = [
			/^set -o pipefail$/,
			/^(?:if|elif) .+; then$/,
			/^(?:else|fi)$/,
			/^echo "[^"$`\\]*"$/,
			/^(\w+)="\$\(.+\)" \|\| \1=""$/,
			/^env -u CLOUDFLARE_API_TOKEN -u CLOUDFLARE_ACCOUNT_ID node \S+ \|\| true$/,
		];
		for (const line of lines) {
			expect(
				cannotFail.some((shape) => shape.test(line)),
				line,
			).toBe(true);
		}
		const r2 = lines.filter((line) => line.includes("wrangler r2"));
		expect(r2).toHaveLength(2);
		for (const line of r2) {
			expect(line).toContain('"$bucket/settings/access.json"');
			expect(line).toContain("--remote");
			expect(line).toMatch(
				/^if timeout \d+ npx --no-install wrangler r2 object /,
			);
		}
		expect(r2[0]).toContain('--file "$RUNNER_TEMP/access.json"');
		expect(r2[1]).toMatch(/wrangler r2 object delete /);
	});

	/**
	 * Whatever runs earlier in a job can reach the token later in it -- by
	 * rewriting the wrangler on disk, or through $GITHUB_ENV -- so the
	 * deploy job runs only what the token's steps need: pnpm there installs
	 * from the lockfile and deploys, and builds and tests nothing. No job
	 * takes pnpm's store from the cache, which pnpm trusts file by file and
	 * whichever check job got there first saved, test packages and all. npx
	 * may not fetch a wrangler the lockfile did not pin, which it does
	 * without asking when none is installed. And the job's actions are the
	 * four it needs, so a fifth comes in only by changing this test.
	 */
	it("runs nothing in the token's job that the token's steps do not need", () => {
		const job = jobNamed("deploy");
		expect(job).not.toBe("");
		const steps = deploySteps();
		const commands = steps.flatMap((step) => commandsOf(step.run ?? ""));
		expect(commands.filter((one) => /^pnpm\b/.test(one))).toEqual([
			"pnpm install --frozen-lockfile",
			"pnpm run deploy-dev-worker 2>&1",
		]);
		expect(
			commands.filter(
				(one) => !DEPLOY_COMMANDS.some((allowed) => allowed.test(one)),
			),
		).toEqual([]);
		// `shell:` would run a step's lines through a program of its choosing.
		for (const step of steps) {
			expect([
				"name",
				"id",
				"if",
				"uses",
				"with",
				"run",
				"env",
				"working-directory",
			]).toEqual(expect.arrayContaining(Object.keys(step)));
		}
		const actions = [...job.matchAll(/uses:\s*([^@\s]+)@/g)].map(
			([, action]) => action,
		);
		expect(actions).toEqual([
			"actions/checkout",
			"pnpm/action-setup",
			"actions/setup-node",
			"actions/download-artifact",
		]);
		for (const [path, source] of Object.entries(workflows)) {
			for (const line of uncommented(source)) {
				expect(line, path).not.toMatch(/^\s*cache:|actions\/cache[@/]/);
				// npx by its other names, which --no-install below does not reach.
				expect(line, path).not.toMatch(
					/\b(?:pnx|pnpx|dlx|bunx)\b|\bnpm\s+(?:exec|x)\b/,
				);
				for (const [npx] of line.matchAll(/\bnpx\b(?:\s+\S+){0,2}/g)) {
					expect(npx, path).toMatch(/^npx --no-install wrangler$/);
				}
			}
		}
	});

	/**
	 * What pnpm and wrangler run on the job's behalf, which no line of the
	 * workflow shows: an install runs every workspace project's own install
	 * and prepare scripts, `pnpm run` the pre and post scripts beside the one
	 * named, and `wrangler deploy` the config's `build` command. Any of them
	 * could put a build package back beside the token.
	 */
	it("lets nothing else run through the install or the deploy command", () => {
		expect(parse(workspace ?? "").packages).toEqual([
			"packages/*",
			"packages/worker/dev",
		]);
		const scripts = Object.entries(manifests).map(
			([path, source]) =>
				[path, JSON.parse(source).scripts ?? {}] as [
					string,
					Record<string, string>,
				],
		);
		expect(scripts).toHaveLength(4);
		for (const [path, own] of scripts) {
			expect(
				Object.keys(own).filter((name) =>
					/^(?:pre|post)?(?:install|prepare|prepublish|deploy|deploy-dev-worker)$|^pnpm:/.test(
						name,
					),
				),
				path,
			).toEqual(
				path.endsWith("worker/dev/package.json")
					? ["deploy"]
					: path === "../../../../package.json"
						? ["deploy-dev-worker"]
						: [],
			);
		}
		const all = Object.assign({}, ...scripts.map(([, own]) => own));
		expect(all["deploy-dev-worker"]).toBe(
			"pnpm run --filter email-explorer-dev-worker deploy",
		);
		expect(all.deploy).toBe("wrangler deploy");
		expect(wrangler).toContain('"main"');
		expect(wrangler).not.toMatch(/["']?\bbuild\b["']?\s*:/);
	});

	it("reads the commands of a script as bash does", () => {
		expect(
			commandsOf(
				`set -o pipefail\n# npm run no\nif ! a="$(timeout 90 npx x y 2>&1 | node z.mjs)"; then\n  echo "it's; fine" && npm run build || true\nfi\nb="" pn \\\n  run build\n`,
			),
		).toEqual([
			"set -o pipefail",
			"npx x y 2>&1",
			"node z.mjs",
			'echo ""',
			"npm run build",
			"true",
			"fi",
			"pn    run build",
		]);
	});

	/**
	 * The dashboard reaches the deploy one way: as lint-and-build built it,
	 * uploaded before the lint runs, taken by the number of that upload, and
	 * unpacked into the one directory the deployment's assets come from. By
	 * name, any job of the run could replace it. Unpacked anywhere else, a
	 * file in it could stand in for wrangler.jsonc or a script the token's
	 * steps run; fetched from another run (`run-id`, `github-token`), it could
	 * be a pull request's. Nothing else passes between the jobs: the number is
	 * the one output, and the deploy stops when there is none.
	 */
	it("hands the deploy only the dashboard, as lint-and-build built it", () => {
		const transfer = (job: string, action: string) =>
			stepsOf(jobNamed(job)).filter((step) =>
				step.includes(`uses: actions/${action}@`),
			);
		const withOf = (step: string) =>
			(step.split("\n        with:\n")[1] ?? "")
				.split("\n")
				.filter((line) => /^ {10}[^\s#]/.test(line))
				.map((line) => line.trim());
		const [upload, ...moreUploads] = transfer(
			"lint-and-build",
			"upload-artifact",
		);
		expect(moreUploads).toEqual([]);
		expect(withOf(upload ?? "")).toEqual([
			"name: dashboard",
			"path: packages/worker/dashboard",
			"if-no-files-found: error",
			"retention-days: 3",
		]);
		const built = stepsOf(jobNamed("lint-and-build"));
		const index = (text: string) => {
			const found = built.findIndex((step) => step.includes(text));
			expect(found, text).toBeGreaterThanOrEqual(0);
			return found;
		};
		expect(index("run: pnpm run build\n")).toBeLessThan(
			index("upload-artifact@"),
		);
		expect(index("upload-artifact@")).toBeLessThan(
			index("run: pnpm run lint\n"),
		);
		const [download, ...moreDownloads] = transfer(
			"deploy",
			"download-artifact",
		);
		expect(moreDownloads).toEqual([]);
		expect(withOf(download ?? "")).toEqual([
			"artifact-ids: ${{ needs.lint-and-build.outputs.dashboard }}",
			"path: packages/worker/dashboard",
		]);
		const source = deploy ?? "";
		expect(source.match(/upload-artifact@/g)).toHaveLength(1);
		expect(source.match(/download-artifact@/g)).toHaveLength(1);
		expect(upload).toMatch(/\n {8}id: dashboard\n/);
		const { jobs } = parse(source);
		expect(
			Object.entries<{ outputs?: unknown }>(jobs).flatMap(([name, job]) =>
				job.outputs === undefined ? [] : [[name, job.outputs]],
			),
		).toEqual([
			[
				"lint-and-build",
				{ dashboard: "${{ steps.dashboard.outputs.artifact-id }}" },
			],
		]);
		expect(
			uncommented(source)
				.join("\n")
				.match(/\bneeds\b(?!:)/g),
		).toHaveLength(2);
		// Read twice: by the download, and before it by the step that stops
		// when there is no number, which the download takes for "all of them".
		const steps = stepsOf(jobNamed("deploy"));
		const guard = steps[steps.indexOf(download ?? "") - 1] ?? "";
		expect(runLines(guard)[0]).toBe(
			'if ! [[ "$DASHBOARD" =~ ^[0-9]+$ ]]; then',
		);
		expect(runLines(guard).slice(2)).toEqual(["exit 1", "fi"]);
		expect(guard).toContain(
			"          DASHBOARD: ${{ needs.lint-and-build.outputs.dashboard }}\n",
		);
		expect(guard).not.toMatch(/\n {8}(?:if|continue-on-error):/);
	});

	/** A tag can be moved to code nobody here has read; a commit cannot. */
	it("runs actions pinned to a commit", () => {
		for (const [path, source] of Object.entries(workflows)) {
			for (const [, action] of source.matchAll(/uses:\s*(\S+)/g)) {
				expect(action, path).toMatch(/@[0-9a-f]{40}$/);
			}
		}
	});
});

const nightCheck = Object.entries(workflows).find(([path]) =>
	path.endsWith("night-check.yml"),
)?.[1];

const wrangler = Object.values(
	import.meta.glob<string>("../../../worker/dev/wrangler.jsonc", {
		query: "?raw",
		import: "default",
		eager: true,
	}),
)[0];

/**
 * The evening check of the nightly run (scripts/night-check.mjs). It holds
 * the Cloudflare token and writes into a public log, and it is only worth
 * anything if it asks after the run has had its time.
 */
describe("the night check workflow", () => {
	it("is where this test thinks it is", () => {
		expect(nightCheck, "night-check.yml not found").toBeTruthy();
		expect(wrangler, "wrangler.jsonc not found").toBeTruthy();
	});

	it("asks half an hour after the Worker's own cron", () => {
		const cron = /"crons":\s*\["(\d+) (\d+) \* \* \*"\]/.exec(wrangler ?? "");
		const asks = /\n {4}- cron: '(\d+) (\d+) \* \* \*'/.exec(
			withoutComments(nightCheck),
		);
		expect(cron, "the Worker's cron is not a daily one").toBeTruthy();
		expect(asks, "the check's cron is not a daily one").toBeTruthy();
		const minutes = (m: RegExpExecArray) => Number(m[2]) * 60 + Number(m[1]);
		expect(
			minutes(asks as RegExpExecArray) - minutes(cron as RegExpExecArray),
		).toBe(30);
	});

	it("hands the token only to the step that reads, and filters what it prints", () => {
		const steps = (nightCheck ?? "").split(/\n {6}- /).slice(1);
		const holding = steps.filter((step) =>
			step.includes("secrets.CLOUDFLARE_API_TOKEN"),
		);
		expect(holding).toHaveLength(1);
		const step = (holding[0] ?? "").replace(/\\\n\s*/g, " ");
		expect(step).toMatch(/^name: Read last night's run/);
		expect(step).toContain("set -o pipefail");
		expect(step).toMatch(/check-night\.mjs 2>&1\s+\|\s+node \S*withhold\.mjs/);
		const jobEnv = (nightCheck ?? "").slice(
			(nightCheck ?? "").indexOf("    env:"),
			(nightCheck ?? "").indexOf("    steps:"),
		);
		expect(jobEnv).not.toContain("secrets.");
	});
});

const weeklyAdvisories = Object.entries(workflows).find(([path]) =>
	path.endsWith("advisories.yml"),
)?.[1];

/**
 * A workflow as GitHub reads it: lines that are only a comment taken out,
 * so a schedule commented out, or a time named in a comment, is not read as
 * one -- and line ends made one kind.
 */
function withoutComments(source: string | undefined): string {
	return (source ?? "")
		.replace(/\r\n/g, "\n")
		.split("\n")
		.filter((line) => !/^\s*#/.test(line))
		.join("\n");
}

/** A workflow's `advisories` job, comments out, up to what follows it. */
function advisoriesJob(source: string | undefined): string {
	const text = withoutComments(source);
	const from = text.indexOf("\n  advisories:\n");
	if (from < 0) return "";
	// It ends at the next line indented as the job itself is: another job.
	const next = text.slice(from + 1).search(/\n {2}\S/);
	return next < 0 ? text.slice(from) : text.slice(from, from + 1 + next);
}

/** The owner's weekly check-in: Tuesday 11:06 in Japan. */
const CHECK_IN_JAPAN = { day: 2, hour: 11, minute: 6 };

/**
 * The weekly advisory check (advisories.yml). deploy.yml asks only when
 * something is pushed, and in December 2026 nine alerts stood for nine days
 * with nothing pushed. The owner's weekly check-in starts this workflow by
 * hand and reads that run -- GitHub starts scheduled runs late, by hours --
 * so it has to be startable by hand; its own schedule is the fallback, after
 * the check-in has had time to put a fix live; and it has to be the same
 * check as the deploy's, or it passes something the deploy would stop.
 */
describe("the weekly advisory workflow", () => {
	it("is where this test thinks it is", () => {
		expect(weeklyAdvisories, "advisories.yml not found").toBeTruthy();
	});

	it("can be started by hand, which is how the check-in asks", () => {
		expect(withoutComments(weeklyAdvisories)).toMatch(
			/\non:\n(?: {2}.*\n)* {2}workflow_dispatch:/,
		);
	});

	it("asks by itself once a week, a few hours after the check-in", () => {
		const text = withoutComments(weeklyAdvisories);
		const schedule = /\n {2}schedule:\n((?: {4}.*\n)+)/.exec(text);
		expect(schedule, "no schedule").toBeTruthy();
		const entries = (schedule?.[1] ?? "").trimEnd().split("\n");
		expect(entries).toHaveLength(1);
		const cron = /^ {4}- cron: '(\d+) (\d+) \* \* (\d)'$/.exec(
			entries[0] ?? "",
		);
		expect(cron, "the schedule is not one weekly time").toBeTruthy();
		const [minute, hour, day] = (cron ?? []).slice(1).map(Number);
		// Minutes into the week from Sunday 00:00, in Japan (UTC+9, no summer
		// time). Long enough after the check-in for its fix to be live, and
		// still the same day there.
		const japan = (day * 24 + hour + 9) * 60 + minute;
		const checkIn =
			(CHECK_IN_JAPAN.day * 24 + CHECK_IN_JAPAN.hour) * 60 +
			CHECK_IN_JAPAN.minute;
		expect(japan - checkIn).toBeGreaterThanOrEqual(180);
		expect(japan - checkIn).toBeLessThanOrEqual(480);
	});

	it("runs the deploy's advisories job, step for step, and nothing else", () => {
		const weekly = advisoriesJob(weeklyAdvisories);
		expect(weekly).not.toBe("");
		expect(weekly.trimEnd()).toBe(advisoriesJob(deploy).trimEnd());
		expect(weeklyAdvisories).not.toMatch(/secrets\./);
		const text = withoutComments(weeklyAdvisories);
		expect(text.match(/^\S[^:]*:/gm)).toEqual([
			"name:",
			"on:",
			"permissions:",
			"jobs:",
		]);
		expect(text.split("\njobs:\n")[1]?.match(/^ {2}\S[^:]*:/gm)).toEqual([
			"  advisories:",
		]);
	});
});

/**
 * The addresses the deployment answers on. workers.dev is where it is used;
 * a preview address per uploaded version would be one more way in for
 * Access, should it stand in front again, to have to cover, so there are
 * none.
 */
describe("the deployment's addresses", () => {
	it("answers on workers.dev and on no preview address", () => {
		expect(wrangler).toMatch(/\n\t"workers_dev": true,\n/);
		expect(wrangler).toMatch(/\n\t"preview_urls": false,\n/);
	});
});
