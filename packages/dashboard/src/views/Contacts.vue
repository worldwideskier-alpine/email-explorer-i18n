<template>
  <div class="bg-white dark:bg-gray-800 max-sm:min-h-full sm:shadow-md sm:rounded-lg">
    <div class="ps-4 pe-2 py-1 sm:py-2 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between gap-2">
      <h1 class="text-xl font-semibold text-gray-900 dark:text-white min-w-0 break-words">{{ t("contacts.title") }}</h1>
      <button
        type="button"
        @click="editing = { name: '', email: '' }"
        class="flex items-center gap-1 min-h-11 px-3 rounded-lg text-sm font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-gray-700"
      >
        <svg class="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
        </svg>
        {{ t("contacts.add") }}
      </button>
    </div>
    <!-- Above a list from before as well: one that would not load again is
         said to be so, not passed off as the latest. -->
    <div v-if="loadFailed" class="p-8 text-center" role="alert">
      <p class="text-gray-700 dark:text-gray-300 mb-4">{{ t("common.loadFailed") }}</p>
      <button
        @click="loadContacts"
        class="px-4 py-2 text-sm font-medium text-indigo-700 bg-indigo-50 rounded-lg hover:bg-indigo-100 dark:text-indigo-300 dark:bg-gray-700 dark:hover:bg-gray-600 transition-colors"
      >
        {{ t("common.retry") }}
      </button>
    </div>
    <template v-if="isLoaded">
      <p v-if="contacts.length === 0 && !loadFailed" class="p-8 text-center text-gray-600 dark:text-gray-400">{{ t("contacts.empty") }}</p>
      <template v-else-if="contacts.length > 0">
        <div class="px-4 py-2 border-b border-gray-200 dark:border-gray-700">
          <!-- data-not-writing: a search left here holds back no reload. -->
          <input
            v-model="query"
            type="search"
            autocomplete="off"
            data-not-writing
            :aria-label="t('contacts.search')"
            :placeholder="t('contacts.search')"
            class="block w-full bg-gray-50 dark:bg-gray-900/50 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-indigo-500 focus:border-transparent dark:focus:ring-indigo-400 text-gray-900 dark:text-gray-100 px-4 py-2.5"
          />
        </div>
        <p v-if="shown.length === 0" class="p-8 text-center text-gray-600 dark:text-gray-400">{{ t("searchResults.noResults") }}</p>
        <ul v-else class="divide-y divide-gray-200 dark:divide-gray-700">
          <li v-for="contact in shown" :key="contact.id" class="flex items-center pe-2 hover:bg-gray-50 dark:hover:bg-gray-700/50">
            <button
              type="button"
              :title="t('sidebar.compose')"
              @click="writeTo(contact)"
              class="flex flex-1 min-w-0 items-center gap-3 ps-4 pe-2 py-2 min-h-14"
            >
              <ContactLines :contact="contact" />
            </button>
            <button
              type="button"
              :title="t('contacts.edit')"
              :aria-label="`${t('contacts.edit')}: ${calledName(contact)}`"
              @click="editing = contact"
              class="w-11 h-11 flex flex-shrink-0 items-center justify-center rounded-lg text-gray-500 hover:text-indigo-600 dark:text-gray-400 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-gray-700"
            >
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
              </svg>
            </button>
          </li>
        </ul>
      </template>
    </template>
    <ContactDialog
      v-if="editing"
      :key="editing.id ?? 'new'"
      :id="editing.id"
      :mailbox-id="mailboxId"
      :name="editing.name ?? ''"
      :email="editing.email"
      @close="editing = null"
    />
  </div>
</template>

<script setup lang="ts">
import { storeToRefs } from "pinia";
import { computed, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import ContactDialog from "@/components/ContactDialog.vue";
import ContactLines from "@/components/ContactLines.vue";
import { useContactStore } from "@/stores/contacts";
import { useUIStore } from "@/stores/ui";
import type { Contact } from "@/types";
import { calledName, matchingContacts } from "@/utils/contactSearch";

const { t, locale } = useI18n();
const contactStore = useContactStore();
const uiStore = useUIStore();
const { contacts } = storeToRefs(contactStore);
const route = useRoute();

const mailboxId = computed(() => route.params.mailboxId as string);
const isLoaded = computed(() => contactStore.loadedFor === mailboxId.value);
const query = ref("");
const shown = computed(() =>
	matchingContacts(contactStore.sorted(locale.value), query.value),
);

/** The contact whose form is open; without an id, one being added. */
const editing = ref<(Omit<Contact, "id"> & { id?: number }) | null>(null);

const writeTo = (contact: Contact) =>
	uiStore.openComposeModal({
		mode: "new",
		originalEmail: null,
		to: contact.email,
	});

/** A list that could not be fetched, rather than one with nobody in it. */
const loadFailed = ref(false);

const loadContacts = async () => {
	loadFailed.value = false;
	try {
		await contactStore.fetchContacts(mailboxId.value);
	} catch {
		loadFailed.value = true;
	}
};

// A list that has come since, after a contact was saved, is the latest again.
watch(contacts, () => {
	if (isLoaded.value) loadFailed.value = false;
});

onMounted(loadContacts);
</script>
