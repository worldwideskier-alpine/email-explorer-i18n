<template>
  <div v-if="isComposeModalOpen" class="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
    <!-- overflow-y-auto, not overflow-hidden: on a screen this short (320x256,
         a 1280x1024 one at 400%) the row of buttons, wrapped, is taller than
         what the header leaves, and a box that hid its overflow put Send out
         of reach in 51 of the 73 languages. Anywhere taller the middle takes
         up the difference and this never scrolls. -->
    <div ref="dialogBox" class="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl w-full max-w-3xl h-[85vh] text-gray-900 dark:text-gray-100 border border-gray-200 dark:border-gray-700 overflow-x-hidden overflow-y-auto transform transition-all flex flex-col">
      <div class="flex justify-between items-center bg-gradient-to-r from-indigo-600 to-purple-600 px-6 py-5 flex-shrink-0">
        <div class="flex items-center gap-3">
          <div class="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
            <svg class="w-6 h-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
            </svg>
          </div>
          <h2 class="text-xl font-bold text-white">{{ modalTitle }}</h2>
        </div>
        <button @click="closeModal" class="text-white/80 hover:text-white hover:bg-white/10 rounded-lg p-2 transition-all duration-200">
          <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
      <form @submit.prevent="send" class="flex flex-col flex-1 min-h-0">
        <div class="p-6 overflow-y-auto flex-1 min-h-0 flex flex-col">
          <div v-if="error" ref="errorBanner" class="bg-red-50 border-l-4 border-red-500 text-red-800 px-4 py-3 rounded-lg mb-6 flex items-start gap-3 flex-shrink-0" role="alert">
            <svg class="w-5 h-5 flex-shrink-0 mt-0.5" fill="currentColor" viewBox="0 0 20 20">
              <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clip-rule="evenodd" />
            </svg>
            <span class="block sm:inline">{{ error }}</span>
          </div>
          <div class="mb-5 flex-shrink-0">
            <div class="flex items-baseline justify-between mb-2">
              <label for="to" class="block text-sm font-semibold text-gray-700 dark:text-gray-300">{{ t("compose.to") }}</label>
              <button
                v-if="!showCcBcc"
                type="button"
                @click="showCcBcc = true"
                class="text-sm font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
              >{{ t("compose.addCcBcc") }}</button>
            </div>
            <RecipientField
              id="to"
              v-model="to"
              :contacts="contacts"
              required
            />
            <p class="mt-1.5 text-xs text-gray-500 dark:text-gray-400">{{ t("compose.recipientsHint") }}</p>
          </div>
          <div v-if="showCcBcc" class="mb-5 flex-shrink-0">
            <label for="cc" class="block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2">{{ t("compose.cc") }}</label>
            <RecipientField
              id="cc"
              v-model="cc"
              :contacts="contacts"
            />
          </div>
          <div v-if="showCcBcc" class="mb-5 flex-shrink-0">
            <label for="bcc" class="block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2">{{ t("compose.bcc") }}</label>
            <RecipientField
              id="bcc"
              v-model="bcc"
              :contacts="contacts"
            />
            <p class="mt-1.5 text-xs text-gray-500 dark:text-gray-400">{{ t("compose.bccHint") }}</p>
          </div>
          <div class="mb-5 flex-shrink-0">
            <label for="subject" class="block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2">{{ t("compose.subject") }}</label>
            <!-- A box that grows with what is in it, so a long subject is read
                 whole here too: a one-line field showed as much of a reply's
                 as fitted, twenty characters on a phone. No limit to its
                 height: the dialog's middle scrolls. Still one line to what is
                 written: Enter does what it did in the field (enterInSubject)
                 and a line break put in becomes a space. A browser without
                 `field-sizing` shows one line and scrolls it. -->
            <textarea
              id="subject"
              v-model="subject"
              rows="1"
              :enterkeyhint="onPhone ? 'next' : undefined"
              @keydown.enter="enterInSubject"
              @paste="pasteIntoSubject"
              @input="keepSubjectOnOneLine"
              class="block field-sizing-content resize-none w-full bg-gray-50 dark:bg-gray-900/50 border border-gray-300 dark:border-gray-600 rounded-xl shadow-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent dark:focus:ring-indigo-400 text-gray-900 dark:text-gray-100 px-4 py-3 transition-all duration-200"
              :placeholder="t('compose.subjectPlaceholder')"
              required
            ></textarea>
          </div>
          <!-- No min-h-0 here, and none may be added: told it may shrink, this
               wrapper shrank below the box's 300px when the fields and the
               attachments needed more than the dialog had, the middle never
               scrolled, and the attachments were painted over the message.
               See composeBodyRoom.test.ts. -->
          <div class="flex-1 flex flex-col">
            <div class="flex items-center justify-between mb-2 flex-shrink-0">
              <label for="body" class="block text-sm font-semibold text-gray-700 dark:text-gray-300">{{ t("compose.message") }}</label>
              <label class="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400 cursor-pointer select-none">
                <input type="checkbox" v-model="isPlainText" class="rounded border-gray-300 dark:border-gray-600 text-indigo-600 focus:ring-indigo-500" />
                {{ t("compose.plainTextMode") }}
              </label>
            </div>
            <!-- The editor's own overflow-hidden gives up the floor a flex item
                 has by default, so its floor is written down: 300px, as the
                 plain box has, toolbar included -- 105px of it to type in at
                 320px wide, where the toolbar takes three lines. contain-size
                 keeps a long message from raising the wrapper's floor with
                 it, so the text scrolls inside the editor under a toolbar
                 that stays in view. -->
            <RichTextEditor v-if="!isPlainText" v-model="body" class="flex-1 flex flex-col min-h-[300px] contain-size" />
            <textarea
              v-else
              v-model="plainBody"
              class="flex-1 min-h-[300px] resize-none block w-full bg-gray-50 dark:bg-gray-900/50 border border-gray-300 dark:border-gray-600 rounded-xl shadow-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent dark:focus:ring-indigo-400 text-gray-900 dark:text-gray-100 px-4 py-3 font-mono text-sm transition-all duration-200"
            ></textarea>
          </div>

          <!-- Attachments. The list is below the body rather than beside the
               address fields because it grows, and pushing the message down
               as files are added is less disruptive than reflowing the head
               of the form. -->
          <div ref="attachmentSection" class="mt-5 flex-shrink-0">
            <div class="flex items-center justify-between gap-4 mb-2">
              <label for="attachments" class="block text-sm font-semibold text-gray-700 dark:text-gray-300">{{ t("compose.attachments") }}</label>
              <span class="text-xs" :class="attachmentsTooLarge ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-gray-500 dark:text-gray-400'">
                {{ t("compose.attachmentTotal", { size: formatBytes(attachmentBytes), max: formatBytes(MAX_TOTAL_ATTACHMENT_BYTES) }) }}
              </span>
            </div>
            <input
              ref="attachmentInput"
              id="attachments"
              type="file"
              multiple
              :disabled="isLoading || isReadingAttachments"
              @change="onAttachmentsChosen"
              class="block w-full text-sm text-gray-700 dark:text-gray-300 file:me-3 file:px-4 file:py-2 file:rounded-lg file:border-0 file:bg-gray-800 dark:file:bg-gray-200 file:text-white dark:file:text-gray-900 file:font-medium file:cursor-pointer disabled:opacity-60"
            />
            <ul v-if="attachments.length" class="mt-3 divide-y divide-gray-200 dark:divide-gray-700 border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden">
              <li v-for="att in attachments" :key="att.id" class="flex items-center justify-between gap-3 px-4 py-2">
                <span class="text-sm text-gray-800 dark:text-gray-200 truncate">{{ att.filename }}</span>
                <span class="text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap">{{ formatBytes(att.size) }}</span>
                <button
                  type="button"
                  @click="removeAttachment(att.id)"
                  :disabled="isLoading"
                  class="text-sm text-red-600 dark:text-red-400 hover:underline whitespace-nowrap disabled:opacity-50"
                >
                  {{ t("compose.removeAttachment") }}
                </button>
              </li>
            </ul>
            <p v-if="attachmentsTooLarge" class="mt-2 text-sm text-red-600 dark:text-red-400">
              {{ t("compose.attachmentTooLarge", { max: formatBytes(MAX_TOTAL_ATTACHMENT_BYTES) }) }}
            </p>
            <!-- Said before a draft is saved rather than after, because the
                 loss is silent otherwise: the draft comes back without them. -->
            <p v-else-if="attachments.length" class="mt-2 text-xs text-gray-500 dark:text-gray-400">
              {{ t("compose.attachmentDraftNote") }}
            </p>
          </div>
        </div>
        <!-- flex-wrap: three buttons that shrink no further than their longest
             word, in a dialog that hid what overflowed, lost "Save Draft"
             entirely at 320px in English, and part of a button in 68 of the 73
             languages. Tighter below sm, so that a row that wraps takes less
             of a phone's dialog from the message: at full size it took three
             lines and 201px at 320px in English. -->
        <div class="flex flex-wrap justify-end gap-2 sm:gap-3 px-4 py-3 sm:px-6 sm:py-4 border-t border-gray-200 dark:border-gray-700 flex-shrink-0">
          <!-- Attaching starts here as well as above the list. The list is
               below the message, which the middle scrolls past, so at most
               sizes a dialog opened with nothing attached -- or with Cc and
               Bcc open, or a reply -- showed no way to attach at all. This row
               does not scroll. The paperclip alone, at every width, its name
               kept for screen readers and as a tooltip: with the name beside
               it the row took a second line at 1366x768 in 9 languages, 60px
               off the message. Not disabled while a file is read, as the
               picker is: a disabled button loses focus, and pressing this one
               then opens nothing, since the picker is disabled. -->
          <button
            ref="attachButton"
            type="button"
            @click="attachmentInput?.click()"
            :disabled="isLoading"
            :title="t('compose.attachments')"
            class="me-auto px-3 py-2 sm:px-4 sm:py-3 bg-gray-100 dark:bg-gray-700/60 text-gray-700 dark:text-gray-300 rounded-xl hover:bg-gray-200 dark:hover:bg-gray-600 font-semibold transition-all duration-200 flex items-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed"
          >
            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
            </svg>
            <span class="sr-only">{{ t("compose.attachments") }}</span>
          </button>
          <button
            type="button"
            @click="saveDraft"
            :disabled="isSavingDraft || isLoading"
            class="px-4 py-2 sm:px-6 sm:py-3 bg-gray-100 dark:bg-gray-700/60 text-gray-700 dark:text-gray-300 rounded-xl hover:bg-gray-200 dark:hover:bg-gray-600 font-semibold transition-all duration-200 disabled:opacity-70 disabled:cursor-not-allowed"
          >
            {{ isSavingDraft ? t('compose.savingDraft') : t('compose.saveDraft') }}
          </button>
          <button
            type="button"
            @click="closeModal"
            class="px-4 py-2 sm:px-6 sm:py-3 bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-200 rounded-xl hover:bg-gray-300 dark:hover:bg-gray-600 font-semibold transition-all duration-200"
          >
            {{ t("compose.cancel") }}
          </button>
          <button
            type="submit"
            :disabled="isLoading || isReadingAttachments"
            class="px-4 py-2 sm:px-6 sm:py-3 bg-gradient-to-r from-indigo-600 to-purple-600 text-white rounded-xl hover:from-indigo-700 hover:to-purple-700 font-semibold shadow-lg hover:shadow-xl transition-all duration-200 flex items-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed"
          >
            <svg v-if="!isLoading" class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
            </svg>
            <svg v-else class="w-5 h-5 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
              <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
            </svg>
            {{ isLoading ? t('compose.sending') : t('compose.send') }}
          </button>
        </div>
      </form>
    </div>
  </div>
</template>

<script setup lang="ts">
import { storeToRefs } from "pinia";
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from "vue-router";
import { useDateFormat } from "@/composables/useDateFormat";
import { useLocalizedMessage } from "@/composables/useLocalizedMessage";
import { useToast } from "@/composables/useToast";
import api from "@/services/api";
import { useContactStore } from "@/stores/contacts";
import { useEmailStore } from "@/stores/emails";
import { useMailboxStore } from "@/stores/mailboxes";
import { useUIStore } from "@/stores/ui";
import { splitAddresses, uniqueAddresses } from "@/utils/addresses";
import { gotNoAnswer, translateApiError } from "@/utils/apiError";
import {
	fileToAttachment,
	formatBytes,
	MAX_TOTAL_ATTACHMENT_BYTES,
	type PendingAttachment,
	totalAttachmentBytes,
} from "@/utils/attachments";
import { deviceKind } from "@/utils/deviceKind";
import {
	htmlToPlainText,
	plainTextToSimpleHtml,
} from "@/utils/htmlToPlainText";
import {
	asInlineAttachment,
	attachmentPath,
	type InlineCandidate,
	type OutgoingInline,
	quotedPictures,
	substituteInlineImages,
	withContentIds,
} from "@/utils/inlineImages";
import { plainTextToParagraphs, toQuotableHtml } from "@/utils/quotedBody";
import {
	signatureBlock,
	toPlainText,
	toPlainTextDraft,
} from "@/utils/signature";
import { forwardSubject, replySubject } from "@/utils/subjectPrefix";
import RecipientField from "./RecipientField.vue";
import RichTextEditor from "./RichTextEditor.vue";

const uiStore = useUIStore();
const { isComposeModalOpen, composeOptions } = storeToRefs(uiStore);
const emailStore = useEmailStore();
const mailboxStore = useMailboxStore();
const { currentMailbox } = storeToRefs(mailboxStore);
const route = useRoute();
const { success: showSuccessToast, error: showErrorToast } = useToast();
const { t, locale } = useI18n();

// Whom the address fields offer: this mailbox's contacts, and nobody while
// they are another's. A list that would not load leaves fields to type in.
const contactStore = useContactStore();
const contacts = computed(() =>
	contactStore.loadedFor === route.params.mailboxId
		? contactStore.sorted(locale.value)
		: [],
);

const to = ref("");
const cc = ref("");
const bcc = ref("");
// Cc and Bcc stay hidden until asked for, and stay open once a mode or a
// draft has put something in them.
const showCcBcc = ref(false);
const subject = ref("");

const onPhone = deviceKind() === "phone";

/**
 * Enter in the subject, as it was in the one-line field: on a computer it
 * sends; on a phone it goes on to the message, which is what Android's
 * keyboard did with a field that had another after it. A box that is not
 * told so gets the key itself, and would have sent the mail half written.
 */
function enterInSubject(event: KeyboardEvent) {
	// Enter also accepts what an input method is composing. Safari ends the
	// composition before it sends the key, and marks it only by 229.
	if (event.isComposing || event.keyCode === 229) return;
	event.preventDefault();
	const { form } = event.target as HTMLTextAreaElement;
	if (onPhone) {
		form
			?.querySelector<HTMLElement>(
				'textarea:not(#subject), [contenteditable="true"]',
			)
			?.focus();
	} else if (!event.repeat) {
		form?.requestSubmit();
	}
}

/** A subject is one line of the mail: breaks inside become a space. */
const onOneLine = (text: string) =>
	text
		.replace(/^\s*[\r\n]\s*|\s*[\r\n]\s*$/g, "")
		.replace(/\s*[\r\n]\s*/g, " ");

/** Pasted through the browser, so the caret and undo are what they were. */
function pasteIntoSubject(event: ClipboardEvent) {
	const text = event.clipboardData?.getData("text/plain") ?? "";
	if (!/[\r\n]/.test(text)) return;
	event.preventDefault();
	const line = onOneLine(text);
	if (line) document.execCommand("insertText", false, line);
}

/** What comes in another way: dropped, dictated, filled in. */
function keepSubjectOnOneLine() {
	if (/[\r\n]/.test(subject.value)) subject.value = onOneLine(subject.value);
}
const body = ref("");
const plainBody = ref("");
const isPlainText = ref(false);
// What the HTML body was when plain-text mode was switched on, and the text
// we produced from it, so an untouched round trip can be undone exactly.
const htmlBeforePlainText = ref<string | null>(null);
const generatedPlainText = ref<string | null>(null);
const draftId = ref<string | null>(null);
// The message a reply answers, kept through a draft: resumed without it, a
// reply was sent as a new message and lost its thread.
const replyToId = ref<string | null>(null);
const error = useLocalizedMessage();

const attachments = ref<PendingAttachment[]>([]);
const attachmentInput = ref<HTMLInputElement | null>(null);
const attachButton = ref<HTMLButtonElement | null>(null);
const attachmentSection = ref<HTMLElement | null>(null);
const dialogBox = ref<HTMLElement | null>(null);
const errorBanner = ref<HTMLElement | null>(null);
const isReadingAttachments = ref(false);
/**
 * Moves on each time the dialog opens or closes. The dialog can be closed
 * while a send, a save or a file being read is still going, and opened on
 * another message: this component is the same one for both, so what comes
 * back may write into it only while its own message is the one open.
 */
let composerGeneration = 0;
/**
 * The sends still going. `generation` is the dialog each may write into, and
 * `draftId` the draft it is of. That draft opened again meanwhile is the same
 * message and not another: free to be sent it went twice, and what was saved
 * in it was deleted with it when the first send was done. So the send is
 * given the new dialog, which waits for it as the first one did.
 */
const going = new Set<{
	startedIn: number;
	generation: number;
	draftId: string | null;
}>();
// Left with the dialog open -- the browser's Back, out of the mailbox -- it
// was opened again, empty, by the next mailbox; and a send going then closed
// whatever was open there, since both share the store.
onBeforeUnmount(() => {
	composerGeneration += 1;
	uiStore.closeComposeModal();
});
/**
 * A send from this dialog got no answer. The banner saying so stays through a
 * save, which is the very thing it asks for: taken down by it, nothing was
 * left to say that pressing Send again may send the mail twice.
 */
let mayHaveGone = false;
const attachmentBytes = computed(() => totalAttachmentBytes(attachments.value));
const attachmentsTooLarge = computed(
	() => attachmentBytes.value > MAX_TOTAL_ATTACHMENT_BYTES,
);

/**
 * A refusal about the attachments, said in the banner, and as a toast when
 * the banner is out of sight. The banner is at the top of the dialog's
 * middle, which scrolls: a file is picked from near the bottom of it, or
 * from the row of buttons below it, and a refusal shown only in the banner
 * was out of sight in 16 of 20 tries, at every size but the tallest -- the
 * file simply did not appear. Not a toast as well when the banner shows: on
 * a phone the toast sits on Send for three seconds.
 */
async function refuseAttachments(message: () => string) {
	error.value = message;
	await nextTick();
	if (!bannerInSight()) showErrorToast(message);
}

/**
 * A request that got no answer, said in the banner, and the banner brought
 * into view: what it says is needed for longer than a toast's three seconds.
 * On a phone the reader is down at the message when they press Send, the
 * banner is above it, and once the toast went nothing on the screen said the
 * mail might have gone -- only Send, to be pressed again.
 */
async function sayUnanswered(message: () => string, generation: number) {
	// The dialog was closed meanwhile, and may be open on another message,
	// which a banner here would be about.
	if (generation !== composerGeneration) {
		showErrorToast(message);
		return;
	}
	error.value = message;
	await nextTick();
	errorBanner.value?.scrollIntoView?.({ block: "start" });
	if (!bannerInSight()) showErrorToast(message);
}

/** Whether the banner is inside what the middle shows. Not laid out -- a
 * dialog not drawn yet, or jsdom -- counts as out of sight, so the refusal is
 * said one way or the other. */
function bannerInSight(): boolean {
	const banner = errorBanner.value;
	const middle = banner?.parentElement;
	if (!banner || !middle) return false;
	const seen = middle.getBoundingClientRect();
	if (!seen.height) return false;
	const at = banner.getBoundingClientRect();
	return at.top >= seen.top && at.bottom <= seen.bottom;
}

const tooLargeMessage = () =>
	t("compose.attachmentTooLarge", {
		max: formatBytes(MAX_TOTAL_ATTACHMENT_BYTES),
	});

/**
 * Scrolls the dialog's middle to show the files just added, with the note
 * under them. The list is below the message, which the middle scrolls past,
 * so a file just added was drawn out of sight at every size measured.
 *
 * Only while nobody is at work elsewhere in the dialog: reading a large file
 * takes seconds, and somebody who has gone back to the subject or the
 * message keeps their place -- by focus here, and by anything they did in
 * the dialog while the files were read (`touchedWhileReading`), since
 * pressing "Add Cc / Bcc" or turning the wheel leaves focus on nothing.
 * `nearest`, and not smooth, so it moves no more than it must and is done
 * before a hand on the wheel can meet it. Called with `?.`: jsdom has no
 * scrollIntoView, and nothing here may turn a file that was added into a
 * reported failure.
 */
async function showAddedAttachments() {
	await nextTick();
	const active = document.activeElement;
	if (
		active &&
		active !== document.body &&
		active !== attachmentInput.value &&
		active !== attachButton.value
	) {
		return;
	}
	attachmentSection.value?.lastElementChild?.scrollIntoView?.({
		block: "nearest",
	});
}

/**
 * Notes whether anybody presses, types, scrolls or touches anywhere in the
 * dialog from now until `stop`. Listened for on the way down, so a handler
 * that stops an event does not hide it.
 */
function touchedWhileReading(): { touched: () => boolean; stop: () => void } {
	const box = dialogBox.value;
	let touched = false;
	const note = () => {
		touched = true;
	};
	const kinds = ["pointerdown", "keydown", "wheel", "touchstart"];
	for (const kind of kinds) {
		box?.addEventListener(kind, note, { capture: true, passive: true });
	}
	return {
		touched: () => touched,
		stop: () => {
			for (const kind of kinds) {
				box?.removeEventListener(kind, note, { capture: true });
			}
		},
	};
}

/**
 * Files are read and encoded as they are picked, not at send time, so an
 * unreadable file is reported while the dialog is still open rather than
 * turning into a failed send.
 *
 * The input is cleared afterwards so that picking the same file again still
 * fires a change event -- a browser does not re-fire for an unchanged value,
 * and a person who removed a file by mistake would find they could not add it
 * back.
 */
async function onAttachmentsChosen(event: Event) {
	const input = event.target as HTMLInputElement;
	const picked = Array.from(input.files ?? []);
	if (!picked.length) return;

	// Refused on the size the browser already knows, before a byte is read:
	// the whole file is read and base64-encoded on this thread, and a file of
	// gigabytes froze the tab before the limit was ever looked at.
	const pickedBytes = totalAttachmentBytes(picked);
	if (attachmentBytes.value + pickedBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
		void refuseAttachments(tooLargeMessage);
		input.value = "";
		return;
	}

	// Which message these files were picked for. A read still running when
	// the dialog closed finished into the next message composed, and went to
	// whoever that was sent to.
	const generation = composerGeneration;
	isReadingAttachments.value = true;
	const reading = touchedWhileReading();
	let added = false;
	try {
		const read = await Promise.all(picked.map(fileToAttachment));
		if (generation !== composerGeneration) return;
		attachments.value = [...attachments.value, ...read];
		added = true;
	} catch {
		if (generation !== composerGeneration) return;
		void refuseAttachments(() => t("compose.attachmentReadFailed"));
	} finally {
		reading.stop();
		if (generation === composerGeneration) {
			isReadingAttachments.value = false;
			if (attachmentInput.value) attachmentInput.value.value = "";
		}
	}
	// After the try, not in it: the files are added by now, and a failure to
	// show them must not read as a failure to add them.
	if (added && !reading.touched()) await showAddedAttachments();
}

function removeAttachment(id: string) {
	attachments.value = attachments.value.filter((att) => att.id !== id);
}

function clearAttachments() {
	attachments.value = [];
	if (attachmentInput.value) attachmentInput.value.value = "";
}
const isLoading = ref(false);
const isSavingDraft = ref(false);

const modalTitle = computed(() => {
	switch (composeOptions.value.mode) {
		case "reply":
			return t("compose.modalTitle.reply");
		case "reply-all":
			return t("compose.modalTitle.replyAll");
		case "forward":
			return t("compose.modalTitle.forward");
		case "draft":
			return t("compose.modalTitle.draft");
		default:
			return t("compose.modalTitle.new");
	}
});

const { formatFullDate } = useDateFormat();

/**
 * The header above a quote, and the quote itself.
 *
 * Both halves used to be wrong. The date went in as whatever string the API
 * returned, so the reader was shown a raw ISO timestamp
 * ("2026-08-31T05:39:23.339Z") rather than a date in their own language; and
 * the body went in as stored, which for a plain-text message means a single
 * `<pre>` that the editor turns into one indivisible code block. See
 * toQuotableHtml.
 */
interface Quotable {
	id: string;
	date: string;
	sender: string;
	body: string;
	folder_id?: string;
	attachments?: InlineCandidate[];
}

/**
 * The original's body as it goes into the editor.
 *
 * The editor is not the sandboxed frame a message is read in: it is part of
 * this page, with images enabled, so an `<img>` quoted into it is fetched the
 * moment the reply opens. Replying to spam -- or forwarding it to report it --
 * therefore told the sender the address was live, which is what reading it in
 * the spam folder is careful never to do. From spam the quote is the words
 * alone.
 */
const quotedBody = (original: Quotable) => {
	if (original.folder_id === "spam") {
		return plainTextToParagraphs(htmlToPlainText(original.body));
	}
	// Its pictures by their addresses here, as when it is read: `cid:` loads
	// nothing on this page, so they were broken in the editor -- and in the
	// message sent, since nothing went with them. See outgoingPictures.
	const mailboxId = route.params.mailboxId as string;
	const { html } = substituteInlineImages(
		original.body,
		original.attachments ?? [],
		(attachmentId) => attachmentPath(mailboxId, original.id, attachmentId),
	);
	return toQuotableHtml(html);
};

/**
 * The sender, subject and header text are the sender's own words going into
 * HTML the editor parses, so a subject that is a tag becomes one -- an image
 * in a subject line was a tracker in every reply. The date is theirs too: one
 * that does not parse is shown as it came (formatFullDate).
 */
const escapeHtml = (text: string) =>
	text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");

const quoteHeader = (original: { date: string; sender: string }) =>
	t("compose.replyQuotePrefix", {
		date: formatFullDate(original.date),
		sender: original.sender,
	});

const quotedBlock = (original: Quotable) =>
	`<blockquote style="border-left: 2px solid #ccc; margin: 0; padding-left: 1em; color: #666;"><p>${escapeHtml(quoteHeader(original))}</p>${quotedBody(original)}</blockquote>`;

// Format quoted text for replies
const formatQuotedText = (text: string) => {
	return text
		.split("\n")
		.map((line) => `> ${line}`)
		.join("\n");
};

const closeModal = () => {
	error.value = null;
	to.value = "";
	cc.value = "";
	bcc.value = "";
	showCcBcc.value = false;
	subject.value = "";
	body.value = "";
	plainBody.value = "";
	isPlainText.value = false;
	htmlBeforePlainText.value = null;
	generatedPlainText.value = null;
	draftId.value = null;
	replyToId.value = null;
	uiStore.closeComposeModal();
};

// Watch for compose modal opening and pre-populate fields
watch(isComposeModalOpen, (isOpen) => {
	// What the message before is still doing is no longer this one's, and
	// does not hold this one's buttons either.
	composerGeneration += 1;
	mayHaveGone = false;
	isReadingAttachments.value = false;
	isLoading.value = false;
	isSavingDraft.value = false;
	if (isOpen) {
		// Again each time: one may have been added on another device.
		contactStore
			.fetchContacts(route.params.mailboxId as string)
			.catch(() => {});
		const options = composeOptions.value;
		const original = options.originalEmail;
		const sigBlock = signatureBlock(currentMailbox.value?.settings?.signature);

		isPlainText.value = false;
		plainBody.value = "";
		draftId.value = null;
		replyToId.value = null;
		cc.value = "";
		bcc.value = "";
		showCcBcc.value = false;
		// Files picked for the last message must never ride along on the next
		// one: an attachment sent to the wrong person cannot be recalled.
		clearAttachments();

		if (options.mode === "draft" && original) {
			to.value = original.recipient || "";
			cc.value = original.cc || "";
			bcc.value = original.bcc || "";
			// A draft that has either of them must show both fields, or the
			// addresses would be sent from a form that never displayed them.
			showCcBcc.value = Boolean(cc.value || bcc.value);
			subject.value = original.subject || "";
			body.value = original.body || "";
			draftId.value = original.id;
			for (const sending of going) {
				if (sending.draftId !== original.id) continue;
				sending.generation = composerGeneration;
				isLoading.value = true;
			}
			replyToId.value = original.draft_reply_to ?? null;
		} else if (options.mode === "reply" && original) {
			replyToId.value = original.id;
			to.value = original.sender;
			subject.value = replySubject(original.subject);
			body.value = `<p><br></p>${sigBlock}${quotedBlock(original)}`;
		} else if (options.mode === "reply-all" && original) {
			replyToId.value = original.id;
			// Everyone who saw the original, minus this mailbox: the sender and
			// the other To: addresses go to To, the original Cc: stays Cc. The
			// stored fields are comma-separated lists, so a message with
			// several recipients contributes several addresses here.
			const self = currentMailbox.value?.email;
			// Without case: an address written `Me@Example.com` in the original
			// is still this mailbox, and was left in To, replying to itself.
			const isOther = (address: string) =>
				address.trim().toLowerCase() !== (self ?? "").trim().toLowerCase();
			const toList = [
				original.sender,
				...splitAddresses(original.recipient || ""),
			].filter(isOther);
			const ccList = splitAddresses(original.cc || "").filter(isOther);
			const toUnique = uniqueAddresses(toList);
			to.value = toUnique.join(", ");
			cc.value = uniqueAddresses(ccList, toUnique).join(", ");
			showCcBcc.value = cc.value.length > 0;
			subject.value = replySubject(original.subject);
			body.value = `<p><br></p>${sigBlock}${quotedBlock(original)}`;
		} else if (options.mode === "forward" && original) {
			to.value = "";
			subject.value = forwardSubject(original.subject);
			body.value = `<p><br></p>${sigBlock}<div style="border: 1px solid #ddd; padding: 1em; background-color: #f9f9f9; margin: 1em 0;"><p><strong>${t("compose.forwardedMessage")}</strong><br><strong>${t("compose.forwardFrom")}</strong> ${escapeHtml(original.sender)}<br><strong>${t("compose.forwardDate")}</strong> ${escapeHtml(formatFullDate(original.date))}<br><strong>${t("compose.forwardSubject")}</strong> ${escapeHtml(original.subject)}</p>${quotedBody(original)}</div>`;
		} else {
			to.value = options.to ?? "";
			subject.value = "";
			body.value = sigBlock ? `<br><br>${sigBlock}` : "";
		}
	}
});

watch(isPlainText, (usePlainText) => {
	if (usePlainText) {
		htmlBeforePlainText.value = body.value;
		plainBody.value = toPlainTextDraft(
			body.value,
			currentMailbox.value?.settings?.signature,
		);
		generatedPlainText.value = plainBody.value;
		return;
	}

	// Going back the other way is lossy: formatting, the quote's blockquote
	// and the signature block are all gone once the body is plain text. If
	// the text is still exactly what we generated, the user only looked at
	// it, so hand back the original HTML rather than a flattened copy.
	if (
		htmlBeforePlainText.value !== null &&
		plainBody.value === generatedPlainText.value
	) {
		body.value = htmlBeforePlainText.value;
	} else {
		body.value = plainTextToSimpleHtml(plainBody.value);
	}
	htmlBeforePlainText.value = null;
	generatedPlainText.value = null;
});

const saveDraft = async () => {
	const generation = composerGeneration;
	if (!mayHaveGone) error.value = null;
	if (!currentMailbox.value) {
		error.value = () => t("compose.noMailboxSelected");
		return;
	}
	isSavingDraft.value = true;
	try {
		const mailboxId = route.params.mailboxId as string;
		// A draft keeps the raw text of each address field, unsplit, so a
		// half-typed address survives a save -- less the comma left waiting
		// for a next one, which the drafts list would show.
		const asTyped = (list: string) => list.replace(/[\s,]+$/, "");
		const draftData = {
			to: asTyped(to.value),
			cc: asTyped(cc.value),
			bcc: asTyped(bcc.value),
			from: currentMailbox.value.email,
			subject: subject.value,
			// As HTML either way. Plain text saved as it was came back through
			// the rich editor as one paragraph, its line breaks gone.
			html: isPlainText.value
				? plainTextToSimpleHtml(plainBody.value)
				: body.value,
			replyTo: replyToId.value ?? undefined,
		};

		if (draftId.value) {
			await api.updateDraft(mailboxId, draftId.value, draftData);
		} else {
			const response = await api.saveDraft(mailboxId, draftData);
			// Given to the message open by then, that one's own next save wrote
			// over this draft.
			if (generation === composerGeneration) {
				draftId.value = response.data.id;
			}
			// Sent before the save was done: this is the draft to remove then.
			for (const sending of going) {
				if (sending.startedIn === generation) {
					sending.draftId = response.data.id;
				}
			}
		}

		showSuccessToast(() => t("compose.draftSaved"));
	} catch (e: any) {
		if (gotNoAnswer(e)) {
			const unanswered = () => t("compose.draftUnanswered");
			if (mayHaveGone) showErrorToast(unanswered);
			else void sayUnanswered(unanswered, generation);
			return;
		}
		const fromApi = e.response?.data?.error;
		// Through the catalogue like every other refusal; it was the server's
		// English as it came ("Draft not found").
		const errorMessage = () =>
			translateApiError(fromApi, t("compose.unexpectedError"));
		if (generation === composerGeneration && !mayHaveGone) {
			error.value = errorMessage;
		}
		showErrorToast(errorMessage);
	} finally {
		if (generation === composerGeneration) isSavingDraft.value = false;
	}
};

const send = async () => {
	// Not while a picked file is still being read: its encoding lands in
	// `attachments` only when the read finishes, and a send before then went
	// out without it and said "sent". The button waits too; this is the same
	// for a form submitted from the keyboard.
	if (isReadingAttachments.value) return;
	// Nor while it is on its way: requestSubmit() does not ask whether the
	// button is disabled, and Enter pressed again sent the mail again.
	if (isLoading.value) return;
	mayHaveGone = false;
	error.value = null;
	if (!currentMailbox.value) {
		error.value = () => t("compose.noMailboxSelected");
		return;
	}
	// Refused here rather than sent and rejected: an oversized request would
	// come back as an error from Resend or the Worker, by which time the
	// whole encoded body has been uploaded for nothing.
	if (attachmentsTooLarge.value) {
		void refuseAttachments(tooLargeMessage);
		return;
	}
	isLoading.value = true;
	// The whole message as it is now, before anything is waited for. The
	// quoted pictures are fetched first, and what was read after them was the
	// dialog's by then: closed meanwhile, a mail went out with no subject and
	// no text, or with those of the message opened next.
	const { mode, originalEmail } = composeOptions.value;
	const sender = currentMailbox.value;
	const asPlainText = isPlainText.value;
	const written = {
		subject: subject.value,
		html: body.value,
		plain: plainBody.value,
		files: attachments.value,
		replyToId: replyToId.value,
	};
	const sending = {
		startedIn: composerGeneration,
		generation: composerGeneration,
		draftId: draftId.value,
	};
	going.add(sending);
	const stillOpen = () => sending.generation === composerGeneration;
	try {
		const mailboxId = route.params.mailboxId as string;
		// The API takes address lists as arrays; the fields hold the
		// comma-separated text the user typed.
		const recipients = {
			to: splitAddresses(to.value),
			cc: splitAddresses(cc.value),
			bcc: splitAddresses(bcc.value),
		};
		const { html, pictures } = asPlainText
			? { html: written.html, pictures: [] }
			: await outgoingPictures(mailboxId, written.html);
		if (
			totalAttachmentBytes(written.files) + totalAttachmentBytes(pictures) >
			MAX_TOTAL_ATTACHMENT_BYTES
		) {
			if (stillOpen()) {
				void refuseAttachments(tooLargeMessage);
			} else {
				showErrorToast(tooLargeMessage);
			}
			return;
		}
		// Omitted entirely rather than sent as [], which the API rejects.
		const attached =
			written.files.length || pictures.length
				? {
						attachments: [
							...written.files.map((att) => ({
								content: att.content,
								filename: att.filename,
								type: att.type,
								disposition: "attachment" as const,
							})),
							...pictures.map(({ size: _size, ...picture }) => picture),
						],
					}
				: {};

		const emailData = asPlainText
			? {
					...recipients,
					...attached,
					from: sender.email,
					subject: written.subject,
					text: written.plain,
				}
			: {
					...recipients,
					...attached,
					from: sender.email,
					subject: written.subject,
					html,
					text: toPlainText(written.html, sender.settings?.signature),
				};

		// Use appropriate API endpoint based on mode
		if (
			mode === "reply" ||
			mode === "reply-all" ||
			(mode === "draft" && written.replyToId)
		) {
			// A resumed reply draft answers what it was written to answer.
			const originalEmailId =
				mode === "draft" ? written.replyToId : originalEmail?.id;
			if (originalEmailId) {
				await api.replyToEmail(mailboxId, originalEmailId, emailData);
			} else {
				throw new ComposeError("compose.originalEmailNotFound");
			}
		} else if (mode === "forward") {
			const originalEmailId = originalEmail?.id;
			if (originalEmailId) {
				await api.forwardEmail(mailboxId, originalEmailId, emailData);
			} else {
				throw new ComposeError("compose.originalEmailNotFound");
			}
		} else {
			await emailStore.sendEmail(mailboxId, emailData);
		}

		// The mail has gone. Failing to tidy away its draft afterwards is not
		// a failed send: reported as one, the modal stayed open saying so and
		// the obvious next press sent it a second time. The draft is left
		// behind instead, to be deleted by hand.
		if (sending.draftId) {
			await api.deleteEmail(mailboxId, sending.draftId).catch((e) => {
				console.error("Sent, but the draft could not be removed:", e);
			});
		}

		// Closed by hand meanwhile, there is nothing here to empty, and what is
		// open by now is somebody writing another message.
		if (stillOpen()) {
			clearAttachments();
			closeModal();
		}
		showSuccessToast(() => t("compose.emailSentSuccess"));
	} catch (e: any) {
		// With no answer the mail may have gone all the same, so this does not
		// say it was not sent: pressed again, it would go twice. It sends the
		// reader to the Sent folder by way of a draft, since closing the
		// dialog to look there throws away what was written.
		if (gotNoAnswer(e)) {
			// And a draft comes back without its attachments, so that is said
			// where the draft is asked for.
			const attached = written.files.length > 0;
			if (stillOpen()) mayHaveGone = true;
			void sayUnanswered(() => {
				const unanswered = t("compose.sendUnanswered", {
					save: t("compose.saveDraft"),
					folder: t("sidebar.sent"),
				});
				return attached
					? `${unanswered} ${t("compose.attachmentDraftNote")}`
					: unanswered;
			}, sending.generation);
			return;
		}
		// A refusal from the server, or one of ours by its key. Ours used to
		// be thrown translated and then dropped here, which read only the
		// server's answer, so the reason became "an unexpected error".
		const fromApi = e.response?.data?.error;
		const ownKey = e instanceof ComposeError ? e.key : null;
		const errorMessage = () =>
			ownKey
				? t(ownKey)
				: translateApiError(fromApi, t("compose.unexpectedError"));
		if (stillOpen()) error.value = errorMessage;
		showErrorToast(errorMessage);
	} finally {
		going.delete(sending);
		if (stillOpen()) isLoading.value = false;
	}
};

/**
 * The pictures quoted from a message, as they leave: each address on this
 * deployment put back to a `cid:`, and the picture attached under it.
 *
 * Found in the HTML being sent rather than remembered from when the quote
 * was made, so a picture deleted from the quote is not sent, and a draft
 * saved and resumed sends its pictures too. An address of another
 * mailbox's attachment -- pasted in -- is put back to a `cid:` all the same
 * and sends nothing: the address would name that mailbox to the recipient,
 * and open nothing for them.
 */
async function outgoingPictures(
	mailboxId: string,
	html: string,
): Promise<{ html: string; pictures: OutgoingInline[] }> {
	const found = quotedPictures(html);
	if (!found.length) return { html, pictures: [] };
	const ours = found.filter(
		(picture, index) =>
			picture.mailboxId.toLowerCase() === mailboxId.toLowerCase() &&
			found.findIndex((p) => p.attachmentId === picture.attachmentId) === index,
	);
	let pictures: OutgoingInline[];
	try {
		pictures = await Promise.all(
			ours.map(async (picture) => {
				const response = await api.getAttachment(
					mailboxId,
					picture.emailId,
					picture.attachmentId,
				);
				return asInlineAttachment(
					picture,
					response.data as Blob,
					response.headers?.["content-disposition"],
				);
			}),
		);
	} catch {
		// Not sent without it: the message would go with a broken picture
		// in it, and nobody would know until the recipient said.
		throw new ComposeError("common.loadFailed");
	}
	return { html: withContentIds(html, found), pictures };
}

/** A send refused before it reached the server, named by its message key. */
class ComposeError extends Error {
	constructor(readonly key: string) {
		super(key);
	}
}
</script>
