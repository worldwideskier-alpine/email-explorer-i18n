import { createRouter, createWebHistory } from "vue-router";
import { somethingIsBeingWritten } from "@/services/appUpdate";
import { useAuthStore } from "@/stores/auth";
import Account from "@/views/Account.vue";
import Admin from "@/views/Admin.vue";
import ConfirmEmailChange from "@/views/ConfirmEmailChange.vue";
import Contacts from "@/views/Contacts.vue";
import EmailDetail from "@/views/EmailDetail.vue";
import EmailList from "@/views/EmailList.vue";
import EmailSource from "@/views/EmailSource.vue";
import ForgotPassword from "@/views/ForgotPassword.vue";
import Home from "@/views/Home.vue";
import Login from "@/views/Login.vue";
import Mailbox from "@/views/Mailbox.vue";
import NotFound from "@/views/NotFound.vue";
import Register from "@/views/Register.vue";
import ResetPassword from "@/views/ResetPassword.vue";
import Root from "@/views/Root.vue";
import SearchResults from "@/views/SearchResults.vue";
import Settings from "@/views/Settings.vue";

const router = createRouter({
	history: createWebHistory(import.meta.env.BASE_URL),
	routes: [
		{
			path: "/login",
			name: "Login",
			component: Login,
			meta: { title: "Login", public: true },
		},
		{
			path: "/register",
			name: "Register",
			component: Register,
			meta: { title: "Register", public: true },
		},
		{
			path: "/forgot-password",
			name: "ForgotPassword",
			component: ForgotPassword,
			meta: { title: "Forgot Password", public: true },
		},
		{
			path: "/reset-password",
			name: "ResetPassword",
			component: ResetPassword,
			meta: { title: "Reset Password", public: true },
		},
		{
			// Opened from the link in the confirmation mail, which may well be
			// read on a device that has never signed in.
			path: "/confirm-email-change",
			name: "ConfirmEmailChange",
			component: ConfirmEmailChange,
			meta: { title: "Confirm Email Change", public: true },
		},
		{
			path: "/account",
			name: "Account",
			component: Account,
			meta: { title: "Account", requiresAuth: true, hasLanguageSwitcher: true },
		},
		{
			path: "/",
			name: "Home",
			component: Home,
			meta: { title: "Home", requiresAuth: true, hasLanguageSwitcher: true },
		},
		{
			path: "/root",
			name: "Root",
			component: Root,
			meta: {
				title: "Accounts",
				requiresAuth: true,
				requiresRoot: true,
				hasLanguageSwitcher: true,
			},
		},
		{
			path: "/admin",
			name: "Admin",
			component: Admin,
			// Signing in is the whole of the requirement. This screen is the
			// signed-in person's own logins and their own sending key, so
			// everybody has one to look at. It used to require the `isAdmin`
			// flag, which answered the wrong question in both directions: it
			// let half the deployment see the other half's accounts, and it
			// shut root out of its own settings.
			meta: {
				title: "Admin Panel",
				requiresAuth: true,
				hasLanguageSwitcher: true,
			},
		},
		{
			path: "/mailbox/:mailboxId",
			name: "Mailbox",
			component: Mailbox,
			// This view has a row of actions of its own (its Header) and puts
			// the language control in it. App.vue floats one on every route
			// without this flag; leaving it off here would show two.
			meta: { requiresAuth: true, hasLanguageSwitcher: true },
			redirect: (to) => {
				return {
					name: "EmailList",
					params: { mailboxId: to.params.mailboxId, folder: "inbox" },
				};
			},
			children: [
				{
					path: "emails/:folder",
					name: "EmailList",
					component: EmailList,
					meta: { title: "Emails" },
				},
				{
					path: "email/:id",
					name: "EmailDetail",
					component: EmailDetail,
					meta: { title: "Email" },
				},
				{
					path: "email/:id/source",
					name: "EmailSource",
					component: EmailSource,
					meta: { title: "Email Source" },
				},
				{
					path: "contacts",
					name: "Contacts",
					component: Contacts,
					meta: { title: "Contacts" },
				},
				{
					path: "settings",
					name: "Settings",
					component: Settings,
					meta: { title: "Settings" },
				},
				{
					path: "search",
					name: "SearchResults",
					component: SearchResults,
					meta: { title: "Search" },
				},
			],
		},
		{
			path: "/:pathMatch(.*)*",
			name: "NotFound",
			component: NotFound,
			meta: { title: "Not Found" },
		},
	],
});

// Navigation guard for authentication
/**
 * The stored session is asked about once per page load, and again once a day
 * in a page that stays open.
 *
 * It is written at sign-in and then trusted for as long as it lasts, which is
 * wrong in two ways that both bite. The role is the Worker's answer, and one stored
 * weeks ago is not asked again without this. And an account deleted by root
 * keeps a session that still looks valid here, so the screens render and
 * every request behind them fails.
 *
 * Not per navigation: this is a request, and moving between two screens is
 * not new information. Once a day because the question is also what keeps a
 * phone's session going (the Worker's session-life.ts), and an app left open
 * is used without ever being loaded again. The other exception is a session
 * whose stored time has passed, which is asked about at each navigation
 * until the server agrees.
 */
let sessionAskedAt: number | null = null;
const ASK_AGAIN_AFTER_MS = 24 * 60 * 60 * 1000;

const sessionIsDue = (expiresAt: number, loading: boolean) => {
	const now = Date.now();
	return (
		sessionAskedAt === null ||
		(!loading &&
			(expiresAt < now || now - sessionAskedAt >= ASK_AGAIN_AFTER_MS))
	);
};

/**
 * Where root may go besides its own screen: its password and sign-in address
 * (/account). Sending every other screen to /root used to include that one,
 * which left root no way to change its own password. /admin stays out: root's
 * spare addresses and its own sending key are on its own screen, so
 * Admin.vue sends it back to /root itself.
 */
const ROOT_MAY_OPEN = ["Root", "Account"];

// Returns where to go rather than calling `next`, which vue-router 5 has
// deprecated (VUE_ROUTER_R0025, printed on every navigation in development).
router.beforeEach(async (to) => {
	const authStore = useAuthStore();

	// Once per page, once a day after that, and again whenever the session's time has passed by
	// this device's clock -- which the server is asked about rather than
	// believed (checkAuth). The session is forgotten here, and not signed
	// out, if the server says it is gone: see sessionEndedByItself.
	const held = authStore.session;
	if (held && sessionIsDue(held.expiresAt, authStore.loading)) {
		sessionAskedAt = Date.now();
		await authStore.checkAuth();
		// Found gone just now, with something being written: the navigation
		// does not happen, so the text stays on screen to be copied, as it
		// does when a request finds the session gone (api.ts), and the next
		// navigation goes to sign-in. Going there now took the composer with
		// it -- a Back gesture over a half-written reply, and it was gone.
		if (!authStore.isAuthenticated && somethingIsBeingWritten(document)) {
			return false;
		}
	}
	const isPublicRoute = to.meta.public === true;
	const requiresAuth = to.meta.requiresAuth !== false; // Auth required by default
	const requiresRoot = to.meta.requiresRoot === true;

	if (!isPublicRoute && requiresAuth && !authStore.isAuthenticated) {
		// Redirect to login if not authenticated
		return { name: "Login", query: { redirect: to.fullPath } };
	}
	if (requiresRoot && !authStore.isRoot) {
		return { name: "Home" };
	}
	if (
		authStore.isRoot &&
		requiresAuth &&
		!isPublicRoute &&
		!ROOT_MAY_OPEN.includes(String(to.name))
	) {
		// Root owns no mailbox, so the mailbox list it would otherwise land on
		// is an empty screen saying it has none. Its home is the account list.
		return { name: "Root" };
	}
	if (
		isPublicRoute &&
		authStore.isAuthenticated &&
		(to.name === "Login" ||
			to.name === "Register" ||
			to.name === "ForgotPassword")
	) {
		// Redirect to home if already authenticated and trying to access login/register/forgot-password
		return { name: authStore.isRoot ? "Root" : "Home" };
	}
	return true;
});

router.afterEach((to) => {
	if (to.meta.title) {
		document.title = `${to.meta.title} - Email Explorer`;
	} else {
		document.title = "Email Explorer";
	}
});

export default router;
