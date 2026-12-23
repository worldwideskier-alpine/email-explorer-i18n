<template>
  <!-- Drawn over the page from <body>: opened from a message, it would sit
       inside the card that scrolls it. -->
  <Teleport to="body">
    <div class="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <!-- Held to the window, with the form scrolling under the title, as the
           create-mailbox dialog is (createMailboxReach.test.ts). -->
      <div
        ref="box"
        role="dialog"
        aria-modal="true"
        aria-labelledby="contact-dialog-title"
        tabindex="-1"
        class="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-md max-h-full flex flex-col text-gray-900 dark:text-gray-100 border border-gray-200 dark:border-gray-700 overflow-hidden focus:outline-none"
      >
        <div class="flex justify-between items-center gap-3 bg-gradient-to-r from-indigo-600 to-purple-600 px-6 py-4 flex-shrink-0">
          <h2 id="contact-dialog-title" class="text-xl font-bold text-white min-w-0 break-words">{{ id === undefined ? t("contacts.addTo") : t("contacts.edit") }}</h2>
          <button type="button" @click="close" :title="t('compose.cancel')" class="text-white/80 hover:text-white hover:bg-white/10 rounded-lg p-2 transition-all duration-200 flex-shrink-0">
            <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <form @submit.prevent="save" class="p-6 overflow-x-hidden overflow-y-auto scroll-py-6 dark:[color-scheme:dark]">
          <div class="mb-5">
            <label for="contact-name" class="block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2">{{ t("settings.name") }}</label>
            <input
              id="contact-name"
              ref="nameField"
              type="text"
              autocomplete="off"
              maxlength="200"
              dir="auto"
              v-model="nameTyped"
              @input="nameTouched = true"
              class="block w-full bg-gray-50 dark:bg-gray-900/50 border border-gray-300 dark:border-gray-600 rounded-xl shadow-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent dark:focus:ring-indigo-400 text-gray-900 dark:text-gray-100 px-4 py-3 transition-all duration-200"
            />
          </div>
          <div class="mb-6">
            <label for="contact-email" class="block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2">{{ t("common.emailAddress") }}</label>
            <input
              id="contact-email"
              type="email"
              autocomplete="off"
              required
              v-model="emailTyped"
              class="block w-full bg-gray-50 dark:bg-gray-900/50 border border-gray-300 dark:border-gray-600 rounded-xl shadow-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent dark:focus:ring-indigo-400 text-gray-900 dark:text-gray-100 px-4 py-3 transition-all duration-200"
              placeholder="name@example.com"
            />
          </div>
          <!-- Beside the buttons, where whoever pressed one is looking. -->
          <p v-if="error" ref="errorLine" role="alert" class="bg-red-50 border-l-4 border-red-500 text-red-800 px-4 py-3 rounded-lg mb-6">{{ error }}</p>
          <div class="flex flex-wrap justify-end gap-3">
            <!-- Here and not in the list, where it would sit beside the row a
                 thumb is aiming at. -->
            <button
              v-if="id !== undefined"
              type="button"
              @click="remove"
              class="me-auto px-4 py-3 text-red-700 dark:text-red-400 rounded-xl hover:bg-red-50 dark:hover:bg-gray-700 font-semibold"
            >
              {{ t("emailList.delete") }}
            </button>
            <button
              type="button"
              @click="close"
              class="px-6 py-3 bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200 rounded-xl hover:bg-gray-300 dark:hover:bg-gray-600 font-semibold"
            >
              {{ t("compose.cancel") }}
            </button>
            <!-- Dimmed, not disabled, while it is saving: a disabled button
                 lets go of the focus. attempt() is what refuses a second. -->
            <button
              type="submit"
              :class="{ 'opacity-50': isBusy }"
              class="px-6 py-3 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 font-semibold"
            >
              {{ t("settings.save") }}
            </button>
          </div>
        </form>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useLocalizedMessage } from "@/composables/useLocalizedMessage";
import { useToast } from "@/composables/useToast";
import { useContactStore } from "@/stores/contacts";
import { translateApiError } from "@/utils/apiError";
import { calledName } from "@/utils/contactSearch";

/** Adds a contact, or with an `id` changes or deletes that one. */
const props = defineProps<{
	mailboxId: string;
	/** A sender's is read from their message, so it may be on its way. */
	name: string | Promise<string>;
	email: string;
	id?: number;
}>();
const emit = defineEmits<{ close: [] }>();

const { t } = useI18n();
const { success: showSuccessToast } = useToast();
const contactStore = useContactStore();

const nameTyped = ref(typeof props.name === "string" ? props.name : "");
const emailTyped = ref(props.email);
const nameTouched = ref(false);
/** Done when a name on its way is in the field, or will not be. */
const nameSettled = Promise.resolve(props.name).then(
	(name) => {
		// Not over one being typed.
		if (!nameTouched.value) nameTyped.value = name;
	},
	() => {
		// The field is left to be typed in.
	},
);
/** How long saving waits for that name; longer reads as a dead button. */
const NAME_WAIT_MS = 3000;

const isBusy = ref(false);
const error = useLocalizedMessage();
const box = ref<HTMLElement | null>(null);
const nameField = ref<HTMLInputElement | null>(null);
const errorLine = ref<HTMLElement | null>(null);

const openedFrom = document.activeElement as HTMLElement | null;
// aria-modal keeps nobody in: Shift+Tab went to the rows under the overlay,
// where Enter on another contact's pencil put that contact's id on what was
// typed here, and Save wrote it over them.
const page = document.getElementById("app");
onMounted(() => {
	page?.toggleAttribute("inert", true);
	// To the name when there is one to be typed. An existing contact opens
	// without a phone's keyboard over its buttons.
	(props.id === undefined ? nameField.value : box.value)?.focus();
});

const close = () => emit("close");

// Heard anywhere, since a tap beside a field leaves the focus on nothing in
// here. Not the Escape that ends an input method's composing, which Safari
// marks only by 229.
const onEscape = (event: KeyboardEvent) => {
	if (event.isComposing || event.keyCode === 229) return;
	if (event.key === "Escape") close();
};
document.addEventListener("keydown", onEscape);
onBeforeUnmount(() => {
	document.removeEventListener("keydown", onEscape);
	// Before the focus goes back: nothing in there can take it until then.
	page?.toggleAttribute("inert", false);
	openedFrom?.focus?.();
});

/** Does it once, closes when it is done, and says here why when it is not. */
async function attempt(work: () => Promise<void>, done: () => string) {
	if (isBusy.value) return;
	isBusy.value = true;
	error.value = null;
	try {
		await work();
		showSuccessToast(done);
		close();
	} catch (e: any) {
		const { status, data } = e.response ?? {};
		error.value = () =>
			status === 400
				? t("contacts.invalidAddress")
				: translateApiError(data?.error, t("compose.unexpectedError"));
		// Somebody was changed on another device, and the list behind this
		// form is from before.
		if (
			(status === 404 || status === 409) &&
			contactStore.loadedFor === props.mailboxId
		) {
			contactStore.fetchContacts(props.mailboxId).catch(() => {});
		}
		await nextTick();
		errorLine.value?.scrollIntoView?.({ block: "nearest" });
	} finally {
		isBusy.value = false;
	}
}

const save = () =>
	attempt(
		async () => {
			if (!nameTouched.value) {
				await Promise.race([
					nameSettled,
					new Promise((done) => setTimeout(done, NAME_WAIT_MS)),
				]);
			}
			await contactStore.saveContact(
				props.mailboxId,
				{ name: nameTyped.value.trim(), email: emailTyped.value.trim() },
				props.id,
			);
		},
		() => t("contacts.saved"),
	);

const remove = () => {
	const { id } = props;
	if (id === undefined) return;
	const name = calledName({
		name: typeof props.name === "string" ? props.name : null,
		email: props.email,
	});
	if (!confirm(t("contacts.confirmDelete", { name }))) return;
	void attempt(
		() => contactStore.deleteContact(props.mailboxId, id),
		() => t("contacts.deleted"),
	);
};
</script>
