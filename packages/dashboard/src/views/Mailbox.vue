<template>
  <div class="flex h-screen">
    <Sidebar />
    <div class="flex-1 flex flex-col min-w-0">
      <Header />
      <!-- No margin below sm: on a phone the screens that are one card --
           the list, the search, a message, its source, the contacts -- go
           from edge to edge, with no frame, and as far down as the page. The
           grey round them took 34 of 448px and told nothing apart. Settings
           keeps a margin of its own. edgeToEdge.test.ts. -->
      <main class="flex-1 overflow-y-auto sm:p-4 min-w-0">
        <!-- A fresh screen for every path. The screens read their message,
             folder or mailbox when first shown, and the router reuses a
             screen when only the path's ids change: a notification for
             another message left the open one showing, and a reply, move or
             delete then went to it. Keyed by the path, not the query, so a
             search being typed is not a new screen. -->
        <router-view v-slot="{ Component, route: shown }">
          <component :is="Component" :key="shown.path" />
        </router-view>
      </main>
    </div>
    <ComposeEmail />
  </div>
</template>

<script setup lang="ts">
import { watch } from "vue";
import { useRoute } from "vue-router";
import ComposeEmail from "@/components/ComposeEmail.vue";
import Header from "@/components/Header.vue";
import Sidebar from "@/components/Sidebar.vue";
import { useContactStore } from "@/stores/contacts";
import { useMailboxStore } from "@/stores/mailboxes";

const mailboxStore = useMailboxStore();
const contactStore = useContactStore();
const route = useRoute();

// Whenever the mailbox in the path changes, not only when this frame is first
// shown. A tapped notification for another mailbox is routed inside the page
// (main.ts), which reuses this frame: loaded once, the next mailbox's message
// sat inside the last one, and a reply went out as the wrong mailbox.
watch(
	() => route.params.mailboxId as string,
	(id) => {
		if (!id) return;
		mailboxStore.fetchMailbox(id).catch(() => {});
		// Before anybody asks, so that an open message knows whether its
		// sender is a contact and the first tap on "To" has names to offer.
		// A failure is said on the contacts' own screen, and the composer asks
		// again each time it opens.
		contactStore.fetchContacts(id).catch(() => {});
	},
	{ immediate: true },
);
</script>
