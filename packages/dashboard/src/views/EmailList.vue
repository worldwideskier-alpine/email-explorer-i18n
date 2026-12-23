<template>
  <div class="bg-white dark:bg-gray-800 max-sm:min-h-full sm:shadow-xl sm:rounded-2xl overflow-hidden sm:border border-gray-200 dark:border-gray-700">
    <div class="px-4 sm:px-6 py-1 sm:py-5 border-b border-gray-200 dark:border-gray-700 bg-gradient-to-r from-gray-50 to-white dark:from-gray-800 dark:to-gray-800/50 flex items-center justify-between">
      <h1 class="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white capitalize">{{ folderName }}</h1>
      <button
        @click="handleRefresh"
        :disabled="isRefreshing"
        class="p-2 text-gray-600 dark:text-gray-400 hover:text-indigo-600 dark:hover:text-indigo-400 rounded-lg hover:bg-indigo-50 dark:hover:bg-gray-700/50 transition-all duration-200 disabled:opacity-70 disabled:cursor-not-allowed"
        :title="isRefreshing ? t('emailList.refreshing') : t('emailList.refreshEmails')"
      >
        <svg v-if="!isRefreshing" class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
        </svg>
        <svg v-else class="w-5 h-5 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
          <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
        </svg>
      </button>
    </div>
    <ul v-if="emails.length > 0" class="divide-y divide-gray-100 dark:divide-gray-700/50">
      <li v-for="email in emails" :key="email.id" class="group relative transition-all duration-200" :class="{ 'bg-indigo-50/30 dark:bg-indigo-900/10': !email.read, 'hover:bg-gradient-to-r hover:from-indigo-50/50 hover:to-purple-50/30 dark:hover:from-indigo-900/10 dark:hover:to-purple-900/10': true }">
        <!-- `custom`, so the row decides before any navigation happens: with
             a plain router-link the link navigated first and this handler
             ran second, so opening a draft also opened the message screen
             behind the composer, marking the draft read. -->
        <router-link
          custom
          v-slot="{ href, navigate }"
          :to="{ name: 'EmailDetail', params: { id: email.id }, query: { fromFolder: folderId } }"
        >
        <a
          :href="href"
          class="block px-4 sm:px-6 pt-0.5 pb-2 sm:py-3"
          @click="handleRowClick($event, email, navigate)"
        >
          <!-- The sender beside the date or the buttons, and the subject on
               lines of its own under both, as wide as the row. Beside the
               buttons it was cut off at nine or ten characters on a phone.
               The first line is as tall as the buttons whether they are shown
               or not (min-h-9), and the subject's width does not depend on
               them, so hovering over a row moves nothing. That height is
               also all the room the sender needs above and below, so on a
               phone the row adds next to none of its own. -->
          <div class="flex items-center justify-between gap-4 min-h-9">
            <div class="flex items-center gap-2 min-w-0 flex-1">
              <div v-if="!email.read" class="w-2 h-2 bg-indigo-600 dark:bg-indigo-400 rounded-full flex-shrink-0"></div>
              <p class="text-sm font-semibold text-gray-900 dark:text-white truncate" :class="{'font-bold': !email.read}">{{ email.sender }}</p>
            </div>
            <div class="flex-shrink-0 flex items-center gap-2">
              <p class="text-xs text-gray-500 dark:text-gray-400 hidden sm:block sm:group-hover:hidden sm:group-focus-within:hidden sm:pointer-coarse:hidden whitespace-nowrap">{{ formatListDate(email.date) }}</p>
              <!-- Shown on hover, and also while the row has keyboard focus and on a
                   screen with no hover at all: hidden buttons cannot be
                   focused, so a keyboard never reached them, and a tablet
                   at 640px and up never showed them. -->
              <div class="flex sm:hidden sm:group-hover:flex sm:group-focus-within:flex sm:pointer-coarse:flex items-center gap-1">
                <button @click.prevent="toggleStarStatus(email)" class="p-2 text-gray-400 hover:text-yellow-500 dark:text-gray-500 dark:hover:text-yellow-400 rounded-lg hover:bg-yellow-50 dark:hover:bg-gray-700/50 transition-all duration-200" :class="{'text-yellow-500 dark:text-yellow-400': email.starred}" :title="email.starred ? t('emailList.unstar') : t('emailList.star')">
                  <svg v-if="email.starred" xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                    <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                  </svg>
                  <svg v-else xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.783-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
                  </svg>
                </button>
                <button @click.prevent="toggleReadStatus(email)" class="p-2 text-gray-400 hover:text-indigo-600 dark:text-gray-500 dark:hover:text-indigo-400 rounded-lg hover:bg-indigo-50 dark:hover:bg-gray-700/50 transition-all duration-200" :title="email.read ? t('emailList.markUnread') : t('emailList.markRead')">
                  <svg v-if="email.read" xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                  </svg>
                  <svg v-else xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                    <path d="M2.003 5.884L10 9.882l7.997-3.998A2 2 0 0016 4H4a2 2 0 00-1.997 1.884z" />
                    <path d="M18 8.118l-8 4-8-4V14a2 2 0 002 2h12a2 2 0 002-2V8.118z" />
                  </svg>
                </button>
                <button
                  v-if="hasSpamVerdict(email)"
                  @click.prevent="handleSpamVerdict(email)"
                  class="p-2 rounded-lg transition-all duration-200"
                  :class="isSpamRow(email)
                    ? 'text-gray-400 hover:text-green-600 dark:text-gray-500 dark:hover:text-green-400 hover:bg-green-50 dark:hover:bg-gray-700/50'
                    : 'text-gray-400 hover:text-orange-600 dark:text-gray-500 dark:hover:text-orange-400 hover:bg-orange-50 dark:hover:bg-gray-700/50'"
                  :title="isSpamRow(email) ? t('emailList.markNotSpam') : t('emailList.markSpam')"
                >
                  <svg v-if="isSpamRow(email)" xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                  </svg>
                  <svg v-else xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
                  </svg>
                </button>
                <button @click.prevent="handleDelete(email.id)" class="p-2 text-gray-400 hover:text-red-600 dark:text-gray-500 dark:hover:text-red-400 rounded-lg hover:bg-red-50 dark:hover:bg-gray-700/50 transition-all duration-200" :title="t('emailList.delete')">
                  <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                    <path fill-rule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm4 0a1 1 0 012 0v6a1 1 0 11-2 0V8z" clip-rule="evenodd" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
          <!-- Whole, wrapped. Twelve lines at most, which no subject people
               write comes to: it is the sender's to choose and has no limit,
               and one of a hundred lines would push every other message off
               the screen. The message itself shows it to the end. -->
          <div class="flex items-start gap-1.5">
            <SentOnMarks class="mt-1" :replied-at="email.replied_at" :forwarded-at="email.forwarded_at" />
            <p class="text-base text-gray-800 dark:text-gray-300 min-w-0 break-words line-clamp-12" :class="{'font-semibold': !email.read, 'font-normal': email.read}">{{ email.subject }}</p>
          </div>
        </a>
        </router-link>
      </li>
    </ul>
    <!-- Scroll sentinel: reaching it pulls in the next page. -->
    <div v-if="emails.length > 0 && hasMore" ref="loadMoreTrigger" class="py-6 flex items-center justify-center text-sm text-gray-500 dark:text-gray-400 gap-2">
      <svg class="w-4 h-4 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
        <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
      </svg>
      {{ t("emailList.loadingMore") }}
    </div>
    <div v-if="emails.length === 0 && loadFailed" class="p-16 text-center" role="alert">
      <p class="text-gray-700 dark:text-gray-300 mb-4">{{ t("common.loadFailed") }}</p>
      <button
        @click="handleRefresh"
        class="px-4 py-2 text-sm font-medium text-indigo-700 bg-indigo-50 rounded-lg hover:bg-indigo-100 dark:text-indigo-300 dark:bg-gray-700 dark:hover:bg-gray-600 transition-colors"
      >
        {{ t("common.retry") }}
      </button>
    </div>
    <div v-else-if="emails.length === 0" class="p-16 text-center">
      <div class="w-20 h-20 mx-auto mb-6 rounded-full bg-gradient-to-br from-gray-100 to-gray-200 dark:from-gray-700 dark:to-gray-800 flex items-center justify-center">
        <svg class="w-10 h-10 text-gray-400 dark:text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
        </svg>
      </div>
      <h2 class="text-xl font-bold text-gray-900 dark:text-white mb-2">{{ t("emailList.emptyTitle") }}</h2>
      <p class="text-gray-600 dark:text-gray-400">{{ t("emailList.emptyMessage") }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { storeToRefs } from "pinia";
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import SentOnMarks from "@/components/SentOnMarks.vue";
import { useDateFormat } from "@/composables/useDateFormat";
import { useToast } from "@/composables/useToast";
import api from "@/services/api";
import { useEmailStore } from "@/stores/emails";
import { useFolderStore } from "@/stores/folders";
import { useUIStore } from "@/stores/ui";
import type { Email } from "@/types";
import { translateApiError } from "@/utils/apiError";

const { t } = useI18n();
const { error: showErrorToast } = useToast();
const { formatListDate } = useDateFormat();
const emailStore = useEmailStore();
const { emails, isRefreshing, hasMore, loadFailed } = storeToRefs(emailStore);
const folderStore = useFolderStore();
const { folders } = storeToRefs(folderStore);
const uiStore = useUIStore();
const route = useRoute();

let refreshInterval: ReturnType<typeof setInterval> | null = null;

const folderId = computed(() => route.params.folder as string);

const defaultFolderNameKeys: Record<string, string> = {
	inbox: "sidebar.inbox",
	sent: "sidebar.sent",
	draft: "sidebar.draft",
	archive: "sidebar.archive",
	spam: "sidebar.spam",
	trash: "sidebar.trash",
};

const folderName = computed(() => {
	const key = defaultFolderNameKeys[folderId.value.toLowerCase()];
	if (key) return t(key);
	const foundFolder = folders.value.find((f) => f.id === folderId.value);
	return foundFolder ? foundFolder.name : folderId.value;
});

/**
 * Loads the list. A failure is not thrown on: the store records it and the
 * screen says so where the rows would be, instead of an unhandled rejection
 * and a folder that looked empty.
 */
const loadList = (folder: string) =>
	emailStore
		.fetchEmails(route.params.mailboxId as string, { folder })
		.catch(() => {});

const startAutoRefresh = () => {
	if (refreshInterval) clearInterval(refreshInterval);
	refreshInterval = setInterval(() => loadList(folderId.value), 30000);
};

const stopAutoRefresh = () => {
	if (refreshInterval) {
		clearInterval(refreshInterval);
		refreshInterval = null;
	}
};

const handleRefresh = () => loadList(folderId.value);

const loadMoreTrigger = ref<HTMLElement | null>(null);
let observer: IntersectionObserver | null = null;

/**
 * Pulls in the next page when the end of the list comes into view.
 *
 * After each page the sentinel is re-observed: a fresh observe() reports the
 * element's current state, so a sentinel still on screen (short page, tall
 * window) keeps loading instead of stalling until the reader scrolls again.
 */
const loadMore = async () => {
	// A page that did not arrive is asked for again when the sentinel is
	// next reached; it is not worth an unhandled rejection meanwhile.
	await emailStore
		.fetchMoreEmails(route.params.mailboxId as string, {
			folder: folderId.value,
		})
		.catch(() => {});
	await nextTick();
	const el = loadMoreTrigger.value;
	if (el && observer && hasMore.value) {
		observer.unobserve(el);
		observer.observe(el);
	}
};

watch(loadMoreTrigger, (el) => {
	observer?.disconnect();
	if (el) observer?.observe(el);
});

onMounted(() => {
	observer = new IntersectionObserver(
		(entries) => {
			if (entries.some((entry) => entry.isIntersecting)) loadMore();
		},
		// Start fetching just before the sentinel is reached, so the next page
		// is usually already there by the time it would come into view.
		{ rootMargin: "300px" },
	);
	loadList(folderId.value);
	startAutoRefresh();
});

onUnmounted(() => {
	stopAutoRefresh();
	observer?.disconnect();
	observer = null;
});

watch(folderId, (newFolderId) => loadList(newFolderId));

/** Runs a row action and says so when it fails, rather than nothing. */
const act = async (action: () => Promise<unknown>) => {
	try {
		await action();
	} catch (e: any) {
		const fromApi = e?.response?.data?.error;
		showErrorToast(() =>
			translateApiError(fromApi, t("compose.unexpectedError")),
		);
	}
};

const toggleReadStatus = (email: Email) =>
	act(() =>
		emailStore.updateEmail(route.params.mailboxId as string, email.id, {
			read: !email.read,
		}),
	);

const toggleStarStatus = (email: Email) =>
	act(() =>
		emailStore.updateEmail(route.params.mailboxId as string, email.id, {
			starred: !email.starred,
		}),
	);

// In the spam folder the button means "this isn't spam" and sends the message
// back to the inbox; everywhere else it files the message as spam. Either way
// the sender is remembered, so future mail from them is routed the same way.
//
// Which of the two is read from the row: the folder on screen can be wrong
// about where its rows came from while a switch is loading, and "not spam"
// on an inbox row recorded its sender as trusted.
const isSpamRow = (email: Email) =>
	(email.folder_id ?? folderId.value) === "spam";

/**
 * Spam or not-spam is a verdict on the sender, and in Sent or Drafts the
 * sender is this mailbox: the button used to be offered in Sent, and one
 * press put the mailbox's own address on its block list. Asked per row,
 * since a search lists mail from every folder.
 */
const hasSpamVerdict = (email: Email) =>
	!["sent", "draft"].includes(email.folder_id ?? folderId.value);

const handleSpamVerdict = (email: Email) =>
	act(() =>
		emailStore.setEmailSpamVerdict(
			route.params.mailboxId as string,
			email.id,
			isSpamRow(email) ? "not-spam" : "spam",
		),
	);

const handleRowClick = async (
	event: MouseEvent,
	email: Email,
	navigate: (e?: MouseEvent) => unknown,
) => {
	if ((email.folder_id ?? folderId.value) !== "draft") {
		navigate(event);
		return;
	}
	event.preventDefault();
	const mailboxId = route.params.mailboxId as string;
	await act(async () => {
		const response = await api.getEmail(mailboxId, email.id);
		uiStore.openComposeModal({ mode: "draft", originalEmail: response.data });
	});
};

const handleDelete = (emailId: string) => {
	const mailboxId = route.params.mailboxId as string;
	if (
		emailStore.deletesPermanently(emailId) &&
		!confirm(t("emailList.confirmPermanentDelete"))
	) {
		return;
	}
	return act(() => emailStore.deleteOrTrashEmail(mailboxId, emailId));
};
</script>
