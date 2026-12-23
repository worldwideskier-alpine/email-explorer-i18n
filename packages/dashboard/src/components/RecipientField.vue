<template>
  <div class="relative">
    <!-- A text field, not type="email": that one tells a script nothing of
         where the caret is, so what is being typed could not be told from the
         addresses beside it, and refuses the comma a picked address leaves.
         The keyboard stays the one for addresses (inputmode), and what is
         typed is held to what type="email" accepts, by asking one
         (complaintAbout). autocomplete="off": these are other people's
         addresses, and a field with no hint is one the browser fills with the
         sender's own -- the fault already seen on /admin. See
         autocompleteHints.test.ts.
         The placeholder is a literal: vue-i18n reads "@" in a message as the
         start of a linked key, so an example address in the catalogue fails
         to compile and takes the whole dialog with it. -->
    <input
      :id="id"
      ref="field"
      type="text"
      inputmode="email"
      autocomplete="off"
      autocapitalize="none"
      autocorrect="off"
      spellcheck="false"
      :value="modelValue"
      :required="required"
      role="combobox"
      aria-autocomplete="list"
      :aria-expanded="isOpen"
      :aria-controls="`${id}-contacts`"
      :aria-activedescendant="isOpen && active >= 0 ? `${id}-contact-${active}` : undefined"
      class="block w-full bg-gray-50 dark:bg-gray-900/50 border border-gray-300 dark:border-gray-600 rounded-xl shadow-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent dark:focus:ring-indigo-400 text-gray-900 dark:text-gray-100 px-4 py-3 transition-all duration-200"
      placeholder="recipient@example.com, another@example.com"
      @input="onInput"
      @focus="offer"
      @click="offer"
      @blur="isWanted = false"
      @keydown="onKey"
      @keyup.left="follow"
      @keyup.right="follow"
      @keyup.home="follow"
      @keyup.end="follow"
    />
    <!-- mousedown is prevented so that a press on the list leaves the field
         focused: losing it closes the list before the click lands. -->
    <ul
      v-if="isOpen"
      :id="`${id}-contacts`"
      ref="list"
      role="listbox"
      :aria-label="t('contacts.title')"
      :style="{ maxHeight: `${room}px` }"
      class="absolute inset-x-0 top-full mt-1 z-20 overflow-y-auto overscroll-contain bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-xl shadow-xl dark:[color-scheme:dark]"
      @mousedown.prevent
    >
      <li
        v-for="(contact, index) in offered"
        :id="`${id}-contact-${index}`"
        :key="contact.id"
        role="option"
        :aria-selected="index === active"
        class="flex items-center gap-3 px-3 py-2 min-h-14 cursor-pointer"
        :class="index === active ? 'bg-indigo-50 dark:bg-gray-700' : 'hover:bg-gray-50 dark:hover:bg-gray-700/50'"
        @click="pick(contact)"
      >
        <ContactLines :contact="contact" />
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import {
	computed,
	nextTick,
	onBeforeUnmount,
	onMounted,
	ref,
	watch,
} from "vue";
import { useI18n } from "vue-i18n";
import type { Contact } from "@/types";
import { addressAt, splitAddresses, withAddressAt } from "@/utils/addresses";
import { matchingContacts } from "@/utils/contactSearch";
import ContactLines from "./ContactLines.vue";

/**
 * An address field that offers the contacts: all of them when it is tapped
 * with nothing being typed, and those that match as something is.
 */
const props = defineProps<{
	id: string;
	modelValue: string;
	contacts: Contact[];
	required?: boolean;
}>();
const emit = defineEmits<{ "update:modelValue": [value: string] }>();
const { t } = useI18n();

const field = ref<HTMLInputElement | null>(null);
const list = ref<HTMLElement | null>(null);
const isWanted = ref(false);
const active = ref(-1);
/** The entry the caret is in: what is looked for, and what a pick replaces. */
const typed = ref("");
/**
 * Where that entry is. Not asked again at the pick: a tap can move the caret
 * after the list was made for where it was -- `focus` comes first, and the
 * field scrolling up to make room takes the click that would have told --
 * and the pick then replaced somebody already in the field, unsaid.
 */
let typedAt = 0;
/** A contact was picked, and nothing has been done here since. */
let justPicked = false;

/** More than anybody reads through: typing narrows it. */
const MOST_OFFERED = 50;

const offered = computed(() => {
	const there = new Set(
		splitAddresses(props.modelValue).map((address) => address.toLowerCase()),
	);
	return matchingContacts(props.contacts, typed.value)
		.filter((contact) => !there.has(contact.email.toLowerCase()))
		.slice(0, MOST_OFFERED);
});
const isOpen = computed(() => isWanted.value && offered.value.length > 0);

/** Where the caret is; the end of a selection, which is all of it on Tab. */
const caret = () => field.value?.selectionEnd ?? props.modelValue.length;

/** The whole of an address, dot and all: nobody else is meant by it. */
const WHOLE_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Looks for what the caret is in now. The first one found is marked for Enter
 * only while what is typed cannot be meant as it is: marked beside a whole
 * address, Enter swapped somebody else in for `ann@example.co` because
 * `ann@example.com` is a contact.
 */
function look(value: string) {
	justPicked = false;
	typedAt = caret();
	typed.value = addressAt(value, typedAt);
	active.value = typed.value && !WHOLE_ADDRESS.test(typed.value) ? 0 : -1;
}
function offer() {
	look(props.modelValue);
	isWanted.value = true;
}
/** The caret moved by the keyboard, maybe into another address. */
function follow() {
	if (isWanted.value) look(props.modelValue);
}
function onInput() {
	const value = field.value?.value ?? "";
	emit("update:modelValue", value);
	look(value);
	isWanted.value = true;
}

async function pick(contact: Contact) {
	const now = withAddressAt(props.modelValue, typedAt, contact.email);
	emit("update:modelValue", now.value);
	isWanted.value = false;
	await nextTick();
	const input = field.value;
	if (!input) return;
	input.focus();
	input.setSelectionRange(now.caret, now.caret);
	// The browser shows the caret when it is typed, not when it is put there.
	if (now.caret === now.value.length) input.scrollLeft = input.scrollWidth;
	// focus() offers again when it was not here already.
	isWanted.value = false;
	justPicked = true;
}

function onKey(event: KeyboardEvent) {
	// The input method's own keys while it is composing. Safari ends the
	// composition before it sends Enter, and marks that only by 229.
	if (event.isComposing || event.keyCode === 229) return;
	const count = offered.value.length;
	if (event.key === "ArrowDown" || event.key === "ArrowUp") {
		if (!isOpen.value) {
			offer();
			if (!count) return;
		} else {
			const step = event.key === "ArrowDown" ? 1 : -1;
			active.value =
				active.value < 0 && step < 0
					? count - 1
					: (active.value + step + count) % count;
			void showActive();
		}
		event.preventDefault();
	} else if (event.key === "Escape" && isOpen.value) {
		event.preventDefault();
		event.stopPropagation();
		isWanted.value = false;
	} else if (event.key === "Enter") {
		const contact = isOpen.value ? offered.value[active.value] : undefined;
		if (contact) {
			event.preventDefault();
			// A key held down picks one, not one after another.
			if (!event.repeat) void pick(contact);
		} else if (
			event.repeat ||
			justPicked ||
			(props.modelValue && !addressAt(props.modelValue, caret()))
		) {
			// Enter sends from here, as it did. Not just after one was picked
			// with that same key, nor where the next address would go: the
			// mail went with nothing written yet.
			event.preventDefault();
		}
	}
}

async function showActive() {
	await nextTick();
	list.value?.children[active.value]?.scrollIntoView?.({ block: "nearest" });
}
// A shorter list, or the contacts arriving, may leave the mark on nobody.
watch(offered, (now) => {
	if (active.value >= now.length) active.value = now.length - 1;
	if (list.value) list.value.scrollTop = 0;
});

/**
 * How tall the list may be: down to the end of what holds the field, or of
 * the window above a phone's keyboard, whichever comes first. Where that
 * leaves too little -- a phone held sideways, Bcc near the foot -- the field
 * is scrolled up as far as it stays in sight.
 */
const LEAST = 120;
/** One row. Held to more than there is, the last ones were out of reach. */
const ONE_ROW = 56;
const MOST = 288;
const room = ref(MOST);

function measure(): {
	left: number;
	above: number;
	holder: HTMLElement | null;
} {
	const input = field.value;
	if (!input) return { left: MOST, above: 0, holder: null };
	let holder = input.parentElement;
	while (holder && !/auto|scroll/.test(getComputedStyle(holder).overflowY)) {
		holder = holder.parentElement;
	}
	const at = input.getBoundingClientRect();
	const screen = window.visualViewport;
	const windowEnd = screen
		? screen.offsetTop + screen.height
		: window.innerHeight;
	const within = holder?.getBoundingClientRect();
	const end = Math.min(windowEnd, within?.bottom ?? windowEnd);
	const top = Math.max(screen?.offsetTop ?? 0, within?.top ?? 0);
	return { left: end - at.bottom - 12, above: at.top - top - 8, holder };
}
async function makeRoom() {
	if (!isOpen.value) return;
	await nextTick();
	const { left, above, holder } = measure();
	if (left < LEAST * 1.5 && above > 0 && holder) {
		holder.scrollTop += Math.min(above, LEAST * 1.5 - left);
	}
	room.value = Math.min(MOST, Math.max(ONE_ROW, measure().left));
}
watch(isOpen, makeRoom);

/**
 * What a `type="email" multiple` field would say of these addresses, in the
 * browser's words: "" when it would take them. Entries left empty are not
 * asked about, as they are not sent.
 */
function complaintAbout(value: string): string {
	const strict = document.createElement("input");
	strict.type = "email";
	strict.multiple = true;
	strict.required = props.required ?? false;
	strict.value = splitAddresses(value).join(",");
	return strict.validity.valid ? "" : strict.validationMessage || "?";
}
const hold = () =>
	field.value?.setCustomValidity(complaintAbout(props.modelValue));
watch(() => props.modelValue, hold, { flush: "post" });

onMounted(() => {
	hold();
	window.visualViewport?.addEventListener("resize", makeRoom);
});
onBeforeUnmount(() => {
	window.visualViewport?.removeEventListener("resize", makeRoom);
});
</script>
