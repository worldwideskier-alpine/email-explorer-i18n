import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick } from "vue";
import { createMemoryHistory, createRouter, RouterView } from "vue-router";
import { englishWith } from "@/testing/english";

/**
 * On a phone the message scrolls whole: subject, actions, message and
 * attachments (useMessageHeight.test.ts has what was measured). A computer
 * keeps the actions and the attachments in sight, and its frame scrolls.
 */

vi.mock("@/services/api", () => ({
	default: {
		getEmail: vi.fn(async () => ({
			data: {
				id: "e1",
				subject: "s",
				sender: "a@example.org",
				recipient: "m@example.com",
				date: "2026-09-01T00:00:00.000Z",
				read: true,
				starred: false,
				folder_id: "inbox",
				body: "<p>x</p>",
				attachments: [
					{
						id: "a1",
						filename: "plan.pdf",
						mimetype: "application/pdf",
						size: 10,
						opensInline: true,
					},
					{
						id: "a2",
						filename: "files.zip",
						mimetype: "application/zip",
						size: 10,
						opensInline: false,
					},
				],
			},
		})),
		updateEmail: vi.fn(async () => ({})),
		listFolders: vi.fn(async () => ({ data: [] })),
		setAuthToken: vi.fn(),
		clearAuthToken: vi.fn(),
	},
}));

vi.mock("@/components/EmailIframe.vue", () => ({
	default: defineComponent({
		props: { grows: Boolean },
		render() {
			return h("div", { "data-test": "frame", "data-grows": this.grows });
		},
	}),
}));

let host: HTMLElement;
let unmount = () => {};
beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
});
afterEach(() => {
	unmount();
	host.remove();
});

const settle = async () => {
	for (let i = 0; i < 6; i++) {
		await new Promise((r) => setTimeout(r, 0));
		await nextTick();
	}
};

async function openMessage() {
	setActivePinia(createPinia());
	const { default: EmailDetail } = await import("./EmailDetail.vue");
	const blank = { render: () => h("div") };
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [
			{
				path: "/mailbox/:mailboxId/email/:id",
				name: "EmailDetail",
				component: EmailDetail,
			},
			{
				path: "/mailbox/:mailboxId/emails/:folder",
				name: "EmailList",
				component: blank,
			},
			{
				path: "/mailbox/:mailboxId/email/:id/source",
				name: "EmailSource",
				component: blank,
			},
		],
	});
	const { i18n } = await import("@/i18n");
	i18n.global.setLocaleMessage("en", englishWith({}) as never);
	i18n.global.locale.value = "en" as never;
	await router.push("/mailbox/m%40example.com/email/e1?fromFolder=inbox");
	await router.isReady();
	const app = createApp({ render: () => h(RouterView) });
	app.use(router).use(i18n);
	app.mount(host);
	unmount = () => app.unmount();
	await settle();
}

/** What the page asks the screen, and a way to turn the phone. */
function screenThatIs(matches: boolean) {
	const told = new Set<(now: { matches: boolean }) => void>();
	const asked: string[] = [];
	vi.stubGlobal("matchMedia", (query: string) => {
		asked.push(query);
		const isSize = query.includes("max-height");
		return {
			matches: isSize && matches,
			addEventListener: (_: string, tell: never) => isSize && told.add(tell),
			removeEventListener: (_: string, tell: never) => told.delete(tell),
		};
	});
	return {
		asked,
		told,
		turn: async (now: boolean) => {
			for (const tell of told) tell({ matches: now });
			await nextTick();
		},
	};
}
afterEach(() => vi.unstubAllGlobals());

const frame = () => host.querySelector("[data-test=frame]") as HTMLElement;
const toAttachments = () =>
	host.querySelector("[data-test=to-attachments]") as HTMLButtonElement | null;

describe("an open message", () => {
	it("scrolls whole on a phone, held either way", async () => {
		const screen = screenThatIs(true);
		await openMessage();
		expect(frame().dataset.grows).toBe("true");
		expect(screen.asked).toContain("(max-width: 639px), (max-height: 500px)");
		await screen.turn(false);
		expect(frame().dataset.grows).toBe("false");
		await screen.turn(true);
		expect(frame().dataset.grows).toBe("true");
		unmount();
		unmount = () => {};
		expect(screen.told.size).toBe(0);
	});

	it("says beside the date how many attachments are at its end", async () => {
		screenThatIs(true);
		await openMessage();
		const button = toAttachments();
		expect(button?.textContent?.trim()).toBe("2");
		expect(button?.getAttribute("aria-label")).toBe("Attachments (2)");
		const shown: Element[] = [];
		Element.prototype.scrollIntoView = function () {
			shown.push(this);
		};
		button?.click();
		expect(shown).toHaveLength(1);
		expect(document.activeElement).toBe(shown[0]);
		expect(shown[0].querySelectorAll('button[title="Download"]')).toHaveLength(
			2,
		);
	});

	it("keeps both in sight on a computer, and says nothing", async () => {
		screenThatIs(false);
		await openMessage();
		expect(frame().dataset.grows).toBe("false");
		expect(toAttachments()).toBeNull();
	});
});
