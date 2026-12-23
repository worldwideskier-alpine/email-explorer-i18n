<template>
  <span class="w-10 h-10 rounded-full bg-indigo-100 dark:bg-indigo-900 text-indigo-700 dark:text-indigo-200 flex items-center justify-center font-semibold flex-shrink-0" aria-hidden="true">{{ initialOf(contact) }}</span>
  <span class="flex-1 min-w-0 text-start">
    <!-- bdi, not dir="auto" on the line: that one also moves a Latin name to
         the other side of an Arabic row, away from its picture. -->
    <span class="block text-sm font-medium text-gray-900 dark:text-white wrap-anywhere"><bdi>{{ calledName(contact) }}</bdi></span>
    <!-- gray-600: gray-500 is 4.39:1 on the marked row's tint. -->
    <span v-if="contact.name" class="block text-sm text-gray-600 dark:text-gray-400 wrap-anywhere"><bdi>{{ contact.email }}</bdi></span>
  </span>
</template>

<script setup lang="ts">
import type { Contact } from "@/types";
import { calledName, initialOf } from "@/utils/contactSearch";

/** A contact as a row shows it: initial, name, address. */
defineProps<{ contact: Contact }>();
</script>
