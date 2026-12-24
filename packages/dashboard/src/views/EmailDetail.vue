<template>
  <!-- overflow-y-auto, not overflow-hidden: the card is held to the height of
       the page, and the message frame below the header will not shrink under
       150px, so the header, that and the attachments did not fit on a phone
       or a short window. A card that hid its overflow cut the attachments off
       where nobody could scroll to them -- every download button at 320x568,
       even with one file, and 8-12 of 20 on short desktop windows -- and at
       568x320 the message itself showed 0px. Anywhere they fit, the frame
       takes up the difference and this does not scroll -- on a computer, that
       is: on a phone the frame is as tall as its message (scrollsWhole), and
       this scrolls whenever that is more than there is room for. Sideways it still hides
       what overflows: the row of actions is cut off by the card rather than
       scrolled (emailActionRow.test.ts). color-scheme in dark mode, so that a
       scrollbar that takes room (Windows) is drawn dark too. See
       detailReach.test.ts. -->
  <div v-if="email" class="bg-white dark:bg-gray-800 sm:shadow-xl sm:rounded-2xl overflow-x-hidden overflow-y-auto dark:[color-scheme:dark] flex flex-col h-full sm:border border-gray-200 dark:border-gray-700">
    <div class="p-4 sm:p-8 border-b border-gray-200 dark:border-gray-700 flex-shrink-0 bg-gradient-to-br from-white to-gray-50 dark:from-gray-800 dark:to-gray-900/50">
      <!-- The subject is shown whole, however long: it wraps, and never gives
           up a letter to the actions. Where Back, the subject on one line and
           the actions fit side by side they are; anywhere else the row wraps
           and the subject has the width of the card, with the actions on the
           line under it. The subject's group asks for its own width and may
           not be pressed below what it holds, so Back is never drawn under
           Reply, as it was at 768-828px when the group could shrink to
           nothing. A phone always stacks the two. -->
      <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 mb-6">
        <div class="flex items-start gap-3 max-w-full max-sm:w-full">
          <button @click="router.back()" class="p-2.5 text-gray-500 hover:text-indigo-600 dark:text-gray-400 dark:hover:text-indigo-400 rounded-xl hover:bg-indigo-50 dark:hover:bg-gray-700/50 transition-all duration-200 group relative cursor-pointer flex-shrink-0" :title="t('emailDetail.back')">
            <div class="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-gray-900 dark:bg-gray-700 text-white text-xs rounded whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none z-20">{{ t("emailDetail.back") }}</div>
            <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 rtl:-scale-x-100" viewBox="0 0 20 20" fill="currentColor">
              <path fill-rule="evenodd" d="M12.707 5.293a1 1 0 010 1.414L9.414 10l3.293 3.293a1 1 0 01-1.414 1.414l-4-4a1 1 0 010-1.414l4-4a1 1 0 011.414 0z" clip-rule="evenodd" />
            </svg>
          </button>
          <h1 class="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white min-w-0 flex-1 break-words pt-1.5 sm:pt-1">{{ email.subject }}</h1>
        </div>
        <!-- Nine actions on one row, never two: wrapped, the ninth went to a
             line of its own under the other eight.
             On a phone the row is the width of the card and the actions share
             it: `flex-1` sizes each to the space there is -- 24px at its
             smallest, on a 320px phone -- rather than a fixed size that fits
             one width only. From `sm` up they are the 40px a desktop has
             always had, except from md to lg, where the sidebar takes its
             width from the card and nine of 40px need more than it has: there
             they give up padding (6px, 32px each) and gap.
             Scrolling the overflow instead is not open to us -- the
             move-to-folder menu hangs out of this container, and a scroll
             container would clip it. -->
        <div class="flex items-center gap-0.5 sm:gap-2 md:max-lg:gap-0.5 flex-nowrap max-sm:relative max-sm:w-full sm:ms-auto">
          <button @click="handleReply" class="flex flex-1 items-center justify-center p-0.5 sm:p-2.5 md:max-lg:p-1.5 text-gray-500 hover:text-indigo-600 dark:text-gray-400 dark:hover:text-indigo-400 rounded-xl hover:bg-indigo-50 dark:hover:bg-gray-700/50 transition-all duration-200 group relative cursor-pointer" :title="t('emailDetail.reply')">
            <div class="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-gray-900 dark:bg-gray-700 text-white text-xs rounded whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none z-20">{{ t("emailDetail.reply") }}</div>
            <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path fill-rule="evenodd" d="M7.707 3.293a1 1 0 010 1.414L5.414 7H11a7 7 0 017 7v2a1 1 0 11-2 0v-2a5 5 0 00-5-5H5.414l2.293 2.293a1 1 0 11-1.414 1.414l-4-4a1 1 0 010-1.414l4-4a1 1 0 011.414 0z" clip-rule="evenodd" />
            </svg>
          </button>
          <button @click="handleReplyAll" class="flex flex-1 items-center justify-center p-0.5 sm:p-2.5 md:max-lg:p-1.5 text-gray-500 hover:text-indigo-600 dark:text-gray-400 dark:hover:text-indigo-400 rounded-xl hover:bg-indigo-50 dark:hover:bg-gray-700/50 transition-all duration-200 group relative cursor-pointer" :title="t('emailDetail.replyAll')">
            <div class="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-gray-900 dark:bg-gray-700 text-white text-xs rounded whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none z-20">{{ t("emailDetail.replyAll") }}</div>
            <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path d="M2 5a2 2 0 012-2h7a2 2 0 012 2v4a2 2 0 01-2 2H9l-3 3v-3H4a2 2 0 01-2-2V5z" />
              <path d="M15 7v2a4 4 0 01-4 4H9.828l-1.766 1.767c.28.149.599.233.938.233h2l3 3v-3h2a2 2 0 002-2V9a2 2 0 00-2-2h-1z" />
            </svg>
          </button>
          <button @click="handleForward" class="flex flex-1 items-center justify-center p-0.5 sm:p-2.5 md:max-lg:p-1.5 text-gray-500 hover:text-indigo-600 dark:text-gray-400 dark:hover:text-indigo-400 rounded-xl hover:bg-indigo-50 dark:hover:bg-gray-700/50 transition-all duration-200 group relative cursor-pointer" :title="t('emailDetail.forward')">
            <div class="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-gray-900 dark:bg-gray-700 text-white text-xs rounded whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none z-20">{{ t("emailDetail.forward") }}</div>
            <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path fill-rule="evenodd" d="M12.293 3.293a1 1 0 011.414 0l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414-1.414L14.586 9H7a5 5 0 00-5 5v2a1 1 0 11-2 0v-2a7 7 0 017-7h7.586l-2.293-2.293a1 1 0 010-1.414z" clip-rule="evenodd" />
            </svg>
          </button>
          <button @click="toggleReadStatus" class="flex flex-1 items-center justify-center p-0.5 sm:p-2.5 md:max-lg:p-1.5 text-gray-500 hover:text-indigo-600 dark:text-gray-400 dark:hover:text-indigo-400 rounded-xl hover:bg-indigo-50 dark:hover:bg-gray-700/50 transition-all duration-200 group relative cursor-pointer" :title="email.read ? t('emailList.markUnread') : t('emailList.markRead')">
            <div class="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-gray-900 dark:bg-gray-700 text-white text-xs rounded whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none z-20">{{ email.read ? t('emailList.markUnread') : t('emailList.markRead') }}</div>
            <svg v-if="email.read" xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
            </svg>
            <svg v-else xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path d="M2.003 5.884L10 9.882l7.997-3.998A2 2 0 0016 4H4a2 2 0 00-1.997 1.884z" />
              <path d="M18 8.118l-8 4-8-4V14a2 2 0 002 2h12a2 2 0 002-2V8.118z" />
            </svg>
          </button>
          <button @click="toggleStarStatus" class="flex flex-1 items-center justify-center p-0.5 sm:p-2.5 md:max-lg:p-1.5 text-gray-500 hover:text-yellow-500 dark:text-gray-400 dark:hover:text-yellow-400 rounded-xl hover:bg-yellow-50 dark:hover:bg-gray-700/50 transition-all duration-200 group relative cursor-pointer" :class="{'text-yellow-500 dark:text-yellow-400 bg-yellow-50 dark:bg-yellow-900/20': email.starred}" :title="email.starred ? t('emailList.unstar') : t('emailList.star')">
            <div class="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-gray-900 dark:bg-gray-700 text-white text-xs rounded whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none z-20">{{ email.starred ? t('emailList.unstar') : t('emailList.star') }}</div>
            <svg v-if="email.starred" xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
            </svg>
            <svg v-else xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.783-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
            </svg>
          </button>
          <!-- The menu hangs from its button, but on a phone from the end of
               the row: the button is mid-row there, and the menu, wider than
               the row up to it, was cut off by the card at 320px. -->
          <div class="flex-1 sm:relative" ref="moveMenu">
            <button @click="isMoveMenuOpen = !isMoveMenuOpen" class="flex w-full items-center justify-center p-0.5 sm:p-2.5 md:max-lg:p-1.5 text-gray-500 hover:text-indigo-600 dark:text-gray-400 dark:hover:text-indigo-400 rounded-xl hover:bg-indigo-50 dark:hover:bg-gray-700/50 transition-all duration-200 group relative cursor-pointer" :title="t('emailDetail.moveToFolder')">
              <div class="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-gray-900 dark:bg-gray-700 text-white text-xs rounded whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none z-20">{{ t("emailDetail.moveToFolder") }}</div>
              <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                <path d="M2 6a2 2 0 012-2h5l2 2h5a2 2 0 012 2v6a2 2 0 01-2 2H4a2 2 0 01-2-2V6z" />
              </svg>
            </button>
            <div v-if="isMoveMenuOpen" class="absolute end-0 mt-2 w-52 bg-white dark:bg-gray-800 rounded-xl shadow-xl z-10 border border-gray-200 dark:border-gray-700 overflow-hidden">
              <button v-for="folder in moveToFolders" :key="folder.id" @click="handleMove(folder.id)" class="block w-full text-left px-4 py-3 text-sm text-gray-700 dark:text-gray-200 hover:bg-indigo-50 dark:hover:bg-gray-700/50 transition-all duration-200 font-medium">
                {{ folder.name }}
              </button>
            </div>
          </div>
          <router-link
            :to="{ name: 'EmailSource', params: { id: email.id } }"
            class="flex flex-1 items-center justify-center p-0.5 sm:p-2.5 md:max-lg:p-1.5 text-gray-500 hover:text-indigo-600 dark:text-gray-400 dark:hover:text-indigo-400 rounded-xl hover:bg-indigo-50 dark:hover:bg-gray-700/50 transition-all duration-200 group relative cursor-pointer"
            :title="t('emailDetail.viewSource')"
          >
            <div class="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-gray-900 dark:bg-gray-700 text-white text-xs rounded whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none z-20">{{ t("emailDetail.viewSource") }}</div>
            <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 20l4-16M6 8l-4 4 4 4M18 8l4 4-4 4" />
            </svg>
          </router-link>
          <button
            v-if="currentFolder === 'spam'"
            @click="handleMarkNotSpam"
            class="flex flex-1 items-center justify-center p-0.5 sm:p-2.5 md:max-lg:p-1.5 text-gray-500 hover:text-green-600 dark:text-gray-400 dark:hover:text-green-400 rounded-xl hover:bg-green-50 dark:hover:bg-gray-700/50 transition-all duration-200 group relative cursor-pointer"
            :title="t('emailDetail.markNotSpam')"
          >
            <div class="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-gray-900 dark:bg-gray-700 text-white text-xs rounded whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none z-20">{{ t("emailDetail.markNotSpam") }}</div>
            <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
            </svg>
          </button>
          <!-- Not for this mailbox's own mail: the verdict is on the sender,
               and in Sent or Drafts that is this mailbox. -->
          <button
            v-else-if="currentFolder !== 'sent' && currentFolder !== 'draft'"
            @click="handleMarkSpam"
            class="flex flex-1 items-center justify-center p-0.5 sm:p-2.5 md:max-lg:p-1.5 text-gray-500 hover:text-orange-600 dark:text-gray-400 dark:hover:text-orange-400 rounded-xl hover:bg-orange-50 dark:hover:bg-gray-700/50 transition-all duration-200 group relative cursor-pointer"
            :title="t('emailDetail.markSpam')"
          >
            <div class="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-gray-900 dark:bg-gray-700 text-white text-xs rounded whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none z-20">{{ t("emailDetail.markSpam") }}</div>
            <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
            </svg>
          </button>
          <button @click="handleDelete" class="flex flex-1 items-center justify-center p-0.5 sm:p-2.5 md:max-lg:p-1.5 text-gray-500 hover:text-red-600 dark:text-gray-400 dark:hover:text-red-400 rounded-xl hover:bg-red-50 dark:hover:bg-gray-700/50 transition-all duration-200 group relative cursor-pointer" :title="t('emailList.delete')">
            <div class="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-gray-900 dark:bg-gray-700 text-white text-xs rounded whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none z-20">{{ t("emailList.delete") }}</div>
            <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path fill-rule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm4 0a1 1 0 012 0v6a1 1 0 11-2 0V8z" clip-rule="evenodd" />
            </svg>
          </button>
        </div>
      </div>
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-0 mt-6">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-12 h-12 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white font-bold text-lg shadow-md flex-shrink-0">
            {{ email.sender.charAt(0).toUpperCase() }}
          </div>
          <div class="min-w-0">
            <p class="text-base font-semibold text-gray-900 dark:text-gray-100 truncate">{{ email.sender }}</p>
            <button
              v-if="canAddSender"
              type="button"
              @click="addSender"
              class="flex items-center gap-1 py-1.5 text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              <svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4" />
              </svg>
              {{ t("contacts.addTo") }}
            </button>
            <p class="text-sm text-gray-600 dark:text-gray-400 truncate">{{ t("emailDetail.to") }}{{ email.recipient }}</p>
            <p v-if="email.cc" class="text-sm text-gray-600 dark:text-gray-400 truncate">{{ t("emailDetail.cc") }}{{ email.cc }}</p>
            <!-- Only sent mail carries a bcc, and only its sender ever sees
                 this view of it. Inbound mail has no bcc to show. -->
            <p v-if="email.bcc" class="text-sm text-gray-600 dark:text-gray-400 truncate">{{ t("emailDetail.bcc") }}{{ email.bcc }}</p>
          </div>
        </div>
        <div class="flex items-center gap-3 flex-shrink-0">
          <p class="text-sm text-gray-500 dark:text-gray-400 font-medium">{{ formatFullDate(email.date) }}</p>
          <!-- Where the whole message scrolls, its attachments are at the end
               of it: said here, so that nobody has to get there to know. -->
          <button v-if="scrollsWhole && visibleAttachments.length > 0" type="button" @click="showAttachments" class="flex items-center gap-1 px-2 py-1 -my-1 rounded-lg text-sm font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-gray-700/50 cursor-pointer" :title="t('emailDetail.attachments')" :aria-label="`${t('emailDetail.attachments')} (${visibleAttachments.length})`" data-test="to-attachments">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
            </svg>
            {{ visibleAttachments.length }}
          </button>
        </div>
      </div>
    </div>
    <div class="flex-grow">
      <EmailIframe
        :body="emailBodyWithInlineImages"
        :disable-links="blocksRemoteContent"
        :block-remote-content="blocksRemoteContent"
        :grows="scrollsWhole"
      />
    </div>
    <div v-if="visibleAttachments.length > 0" ref="attachmentsBox" tabindex="-1" class="p-6 sm:p-8 border-t border-gray-200 dark:border-gray-700 flex-shrink-0 bg-gray-50 dark:bg-gray-900/30">
      <h2 class="text-xl font-bold text-gray-900 dark:text-white mb-5 flex items-center gap-2">
        <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
        </svg>
        {{ t("emailDetail.attachments") }}
      </h2>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        <div v-for="attachment in visibleAttachments" :key="attachment.id" class="group bg-white dark:bg-gray-800 rounded-xl p-4 flex items-center justify-between border border-gray-200 dark:border-gray-700 hover:border-indigo-500 dark:hover:border-indigo-400 hover:shadow-lg transition-all duration-200">
          <div class="w-0 flex-grow me-4 min-w-0">
            <p class="text-sm font-semibold text-gray-900 dark:text-white truncate">{{ attachment.filename }}</p>
            <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">{{ formatBytes(attachment.size) }}</p>
          </div>
          <a v-if="opensInTab(attachment)" :href="getAttachmentUrl(attachment.id)" target="_blank" rel="noopener noreferrer" class="flex-shrink-0 p-2.5 text-gray-500 hover:text-indigo-600 dark:text-gray-400 dark:hover:text-indigo-400 rounded-lg hover:bg-indigo-50 dark:hover:bg-gray-700/50 transition-all duration-200 group relative cursor-pointer" :title="t('emailDetail.openInNewTab')" :aria-label="t('emailDetail.openInNewTab')" data-test="open-in-new-tab">
            <div class="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-gray-900 dark:bg-gray-700 text-white text-xs rounded whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none z-20">{{ t("emailDetail.openInNewTab") }}</div>
            <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
            </svg>
          </a>
          <button type="button" @click="downloadAttachment(attachment)" :disabled="downloadingId === attachment.id" class="flex-shrink-0 p-2.5 text-gray-500 hover:text-indigo-600 dark:text-gray-400 dark:hover:text-indigo-400 rounded-lg hover:bg-indigo-50 dark:hover:bg-gray-700/50 transition-all duration-200 group relative cursor-pointer disabled:opacity-50" :title="t('emailDetail.download')">
            <div class="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-2 py-1 bg-gray-900 dark:bg-gray-700 text-white text-xs rounded whitespace-nowrap opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none z-20">{{ t("emailDetail.download") }}</div>
            <svg v-if="downloadingId === attachment.id" class="h-5 w-5 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
              <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
            </svg>
            <svg v-else xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path fill-rule="evenodd" d="M3 17a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm3.293-7.707a1 1 0 011.414 0L9 10.586V3a1 1 0 112 0v7.586l1.293-1.293a1 1 0 111.414 1.414l-3 3a1 1 0 01-1.414 0l-3-3a1 1 0 010-1.414z" clip-rule="evenodd" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  </div>

  <div v-else-if="isLoading" class="bg-white dark:bg-gray-800 max-sm:min-h-full sm:shadow-xl sm:rounded-2xl sm:border border-gray-200 dark:border-gray-700 p-16 flex items-center justify-center">
    <svg class="w-6 h-6 animate-spin text-gray-400 dark:text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
      <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
    </svg>
  </div>

  <!-- Not the panel below: a message that could not be asked for, with no
       network say, was told to its reader as deleted. -->
  <div v-else-if="loadFailed" class="bg-white dark:bg-gray-800 max-sm:min-h-full sm:shadow-xl sm:rounded-2xl sm:border border-gray-200 dark:border-gray-700 p-16 max-sm:px-4 text-center" role="alert">
    <p class="text-gray-700 dark:text-gray-300 mb-4">{{ t("common.loadFailed") }}</p>
    <div class="flex flex-wrap justify-center gap-2">
      <button ref="retryButton" type="button" @click="tryAgain" class="px-4 py-2 bg-indigo-600 text-white rounded-md hover:bg-indigo-700">
        {{ t("common.retry") }}
      </button>
      <button type="button" @click="goToList" class="px-4 py-2 text-indigo-700 bg-indigo-50 rounded-md hover:bg-indigo-100 dark:text-indigo-300 dark:bg-gray-700 dark:hover:bg-gray-600">
        {{ t("emailDetail.notFoundBackToList") }}
      </button>
    </div>
  </div>

  <!-- Reached by opening a message that has since been deleted, typically via
       the browser's back button. -->
  <div v-else class="bg-white dark:bg-gray-800 max-sm:min-h-full sm:shadow-xl sm:rounded-2xl sm:border border-gray-200 dark:border-gray-700 p-16 text-center">
    <div class="w-20 h-20 mx-auto mb-6 rounded-full bg-gradient-to-br from-gray-100 to-gray-200 dark:from-gray-700 dark:to-gray-800 flex items-center justify-center">
      <svg class="w-10 h-10 text-gray-400 dark:text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
      </svg>
    </div>
    <h2 class="text-xl font-bold text-gray-900 dark:text-white mb-2">{{ t("emailDetail.notFoundTitle") }}</h2>
    <p class="text-gray-600 dark:text-gray-400 mb-6">{{ t("emailDetail.notFoundMessage") }}</p>
    <button @click="goToList" class="px-4 py-2 bg-indigo-600 text-white rounded-md hover:bg-indigo-700">
      {{ t("emailDetail.notFoundBackToList") }}
    </button>
  </div>

  <!-- Beside the message and not in it: a session that ends takes the message
       off the screen, and would take what is typed here with it. -->
  <ContactDialog
    v-if="newContact"
    :mailbox-id="mailboxId"
    :name="newContact.name"
    :email="newContact.email"
    @close="newContact = null"
  />
</template>

<script setup lang="ts">
import { storeToRefs } from "pinia";
import {
	computed,
	nextTick,
	onBeforeUnmount,
	onMounted,
	ref,
	watch,
} from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import ContactDialog from "@/components/ContactDialog.vue";
import EmailIframe from "@/components/EmailIframe.vue";
import { useDateFormat } from "@/composables/useDateFormat";
import { useToast } from "@/composables/useToast";
import api from "@/services/api";
import { useContactStore } from "@/stores/contacts";
import { useEmailStore } from "@/stores/emails";
import { useFolderStore } from "@/stores/folders";
import { useUIStore } from "@/stores/ui";
import { translateApiError } from "@/utils/apiError";
import { attachmentPath, substituteInlineImages } from "@/utils/inlineImages";

const { t } = useI18n();
const { error: showErrorToast } = useToast();
const { formatFullDate } = useDateFormat();
const emailStore = useEmailStore();
const { currentEmail: email } = storeToRefs(emailStore);
const folderStore = useFolderStore();
const { folders } = storeToRefs(folderStore);
const uiStore = useUIStore();
const route = useRoute();
const router = useRouter();

const contactStore = useContactStore();
const mailboxId = computed(() => route.params.mailboxId as string);

/**
 * Whether the sender can be put in the contacts: not one already there, not
 * this mailbox itself, and not from the spam folder, where nothing should
 * suggest that the sender is somebody to write to. Not said until the
 * contacts are known, or it would be offered for somebody who is in them.
 */
const canAddSender = computed(() => {
	const sender = email.value?.sender;
	return Boolean(
		sender &&
			!["spam", "sent", "draft"].includes(currentFolder.value) &&
			contactStore.loadedFor === mailboxId.value &&
			sender.toLowerCase() !== mailboxId.value.toLowerCase() &&
			!contactStore.withAddress(sender),
	);
});

/** The sender being added, with the name they wrote, which is on its way. */
const newContact = ref<{ name: Promise<string>; email: string } | null>(null);

const addSender = () => {
	if (!email.value) return;
	const { id, sender } = email.value;
	newContact.value = {
		name: api.getSenderName(mailboxId.value, id).then(({ data }) => data.name),
		email: sender,
	};
};

const isMoveMenuOpen = ref(false);
const moveMenu = ref<HTMLElement | null>(null);

/**
 * On a phone, held either way, the message scrolls as one: subject, actions,
 * message, attachments. Held in place there, the header left the message half
 * the screen, and a long subject left it next to nothing. A computer has the
 * room, and keeps the actions and the attachments in sight.
 */
const phoneSized = window.matchMedia?.(
	"(max-width: 639px), (max-height: 500px)",
);
const scrollsWhole = ref(phoneSized?.matches ?? false);
const onScreenChange = (now: MediaQueryListEvent) => {
	scrollsWhole.value = now.matches;
};
phoneSized?.addEventListener?.("change", onScreenChange);

const attachmentsBox = ref<HTMLElement | null>(null);
// Focus goes too, or a keyboard would still have the message to get through.
const showAttachments = () => {
	attachmentsBox.value?.scrollIntoView({ block: "start" });
	attachmentsBox.value?.focus({ preventScroll: true });
};

const handleClickOutside = (event: MouseEvent) => {
	if (moveMenu.value && !moveMenu.value.contains(event.target as Node)) {
		isMoveMenuOpen.value = false;
	}
};

watch(isMoveMenuOpen, (isOpen) => {
	if (isOpen) {
		document.addEventListener("click", handleClickOutside);
	} else {
		document.removeEventListener("click", handleClickOutside);
	}
});

onBeforeUnmount(() => {
	phoneSized?.removeEventListener?.("change", onScreenChange);
	document.removeEventListener("click", handleClickOutside);
});

/** Where the reader came from, which is where "back" goes. */
const fromFolder = computed(
	() => (route.query.fromFolder as string) || "inbox",
);

/**
 * Where the message actually is, which is what decides how it is treated.
 *
 * It used to be `fromFolder`, the query parameter, and a search result links
 * here without one -- so a spam message opened from search was shown as if
 * from the inbox: every image fetched, every link live. The message says
 * which folder it is in; the parameter only stands in until it has loaded,
 * and nothing is rendered before then.
 */
const currentFolder = computed(
	() => email.value?.folder_id ?? fromFolder.value,
);

/**
 * Spam is read with nothing loaded: no images, no stylesheets, no media.
 * The frame is told so and the body is stripped before it gets there, since
 * a tracking pixel turns "I looked at this to see whether it was spam" into
 * a confirmation to the sender that the address is live.
 */
const blocksRemoteContent = computed(() => currentFolder.value === "spam");

// Not into Draft: a message there opens in the composer, which is part of
// this page with images on -- a spam message moved there loaded its trackers,
// and sending "the draft" deleted the received message. The Worker refuses
// that move too.
const moveToFolders = computed(() =>
	folders.value.filter(
		(folder) => folder.id !== currentFolder.value && folder.id !== "draft",
	),
);

/**
 * The body with its `cid:` references pointing at the attachments, and which
 * attachments that put on screen; see substituteInlineImages.
 */
const renderedBody = computed<{ html: string; inlineIds: Set<string> }>(() => {
	const inlineIds = new Set<string>();

	if (!email.value || !email.value.body) {
		return { html: "", inlineIds };
	}

	const html = email.value.body;

	// In the spam folder nothing in the body is loaded, an inline attachment
	// included, so its cid: reference is left alone. Substituting it would put
	// an address in the body that is then stripped again -- and, worse, mark
	// the attachment as already on screen, so it would vanish from the list
	// below as well. Left unsubstituted it shows up there, and a reader who
	// wants to see it can ask for it.
	if (blocksRemoteContent.value) return { html, inlineIds };

	return substituteInlineImages(
		html,
		email.value.attachments ?? [],
		getAttachmentUrl,
	);
});

const emailBodyWithInlineImages = computed(() => renderedBody.value.html);

/** Attachments worth offering as downloads: everything not already on screen. */
const visibleAttachments = computed(() =>
	(email.value?.attachments ?? []).filter(
		(attachment) => !renderedBody.value.inlineIds.has(attachment.id),
	),
);

const downloadingId = ref<string | null>(null);

/**
 * Whether an attachment gets "open in a new tab": one the Worker serves to be
 * shown (a PDF or a picture), and not inside the installed app.
 *
 * The tab is a plain link to the attachment, signed in by the session cookie
 * that reading an attachment accepts. The installed app opens it in another
 * browsing context that sends no cookie -- measured for downloads by link,
 * which came back {"error":"Unauthorized"} -- so there it is not offered, and
 * the download, which goes through this page, is.
 */
const installedApp =
	typeof window !== "undefined" &&
	(window.matchMedia?.("(display-mode: standalone)").matches ||
		(navigator as { standalone?: boolean }).standalone === true);

const opensInTab = (attachment: { opensInline?: boolean }) =>
	attachment.opensInline === true && !installedApp;

/**
 * Downloads through the authenticated API client rather than by following a
 * link. A link opens a new browsing context that sends neither the bearer
 * token nor -- from the installed PWA -- the session cookie, so the file came
 * back as {"error":"Unauthorized"}. The response is handed to the browser as
 * an object URL so it still arrives as a normal file download.
 */
const downloadAttachment = async (attachment: {
	id: string;
	filename: string;
}) => {
	if (downloadingId.value) return;
	downloadingId.value = attachment.id;
	try {
		const response = await api.downloadAttachment(
			route.params.mailboxId as string,
			route.params.id as string,
			attachment.id,
		);
		const url = URL.createObjectURL(response.data as Blob);
		const link = document.createElement("a");
		link.href = url;
		link.download = attachment.filename || "attachment";
		document.body.appendChild(link);
		link.click();
		// Revoked on a later tick: releasing the object URL in the same one
		// can cut the download off before the browser has taken the data.
		setTimeout(() => {
			link.remove();
			URL.revokeObjectURL(url);
		}, 1000);
	} catch {
		alert(t("emailDetail.downloadFailed"));
	} finally {
		downloadingId.value = null;
	}
};

const getAttachmentUrl = (attachmentId: string) =>
	attachmentPath(
		route.params.mailboxId as string,
		route.params.id as string,
		attachmentId,
	);

const formatBytes = (bytes: number, decimals = 2) => {
	if (bytes === 0) return "0 Bytes";
	const k = 1024;
	const dm = decimals < 0 ? 0 : decimals;
	const sizes = ["Bytes", "KB", "MB", "GB", "TB", "PB", "EB", "ZB", "YB"];
	const i = Math.floor(Math.log(bytes) / Math.log(k));
	return `${Number.parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
};

const isLoading = ref(true);
/** The message could not be asked for, which is not that it is gone. */
const loadFailed = ref(false);

/**
 * Leaves this message behind without adding a history entry, so the browser's
 * back button can't return to a message that was just filed away or deleted.
 */
const goToList = () => {
	router.replace({
		name: "EmailList",
		params: { mailboxId: route.params.mailboxId, folder: fromFolder.value },
	});
};

const load = async () => {
	const mailboxId = route.params.mailboxId as string;
	const emailId = route.params.id as string;

	isLoading.value = true;
	loadFailed.value = false;
	try {
		await emailStore.fetchEmail(mailboxId, emailId);
	} catch (e: any) {
		// Deleted since it was last opened: fetchEmail has already cleared the
		// previous message, so the not-found panel takes over. Only a 404 says
		// so; with any other answer, or none, the message may well be there.
		loadFailed.value = e?.response?.status !== 404;
	} finally {
		isLoading.value = false;
	}
	// The folders are the sidebar's to load, per mailbox (Sidebar.vue); asked
	// again here, a refusal was an unhandled rejection on every message.

	// Not something the reader asked for, so a refusal is not reported: the
	// message stays unread and is marked the next time it is opened.
	if (email.value && !email.value.read) {
		emailStore.updateEmail(mailboxId, emailId, { read: true }).catch(() => {});
	}
};
onMounted(load);

const retryButton = ref<HTMLButtonElement | null>(null);
/** The spinner takes the button away while it asks, and the keyboard's place
 * with it: given back when the button is there again. */
const tryAgain = async () => {
	await load();
	await nextTick();
	retryButton.value?.focus();
};

/**
 * Runs an action on this message and says so when it fails. These used to be
 * fired and forgotten: the screen went back to the list as though the move or
 * delete had happened, and the message was still there next time.
 */
const act = async (action: () => Promise<unknown>, then?: () => void) => {
	try {
		await action();
		then?.();
	} catch (e: any) {
		const fromApi = e?.response?.data?.error;
		showErrorToast(() =>
			translateApiError(fromApi, t("compose.unexpectedError")),
		);
	}
};

const toggleReadStatus = () => {
	if (email.value) {
		const { id, read } = email.value;
		void act(() =>
			emailStore.updateEmail(route.params.mailboxId as string, id, {
				read: !read,
			}),
		);
	}
};

const toggleStarStatus = () => {
	if (email.value) {
		const { id, starred } = email.value;
		void act(() =>
			emailStore.updateEmail(route.params.mailboxId as string, id, {
				starred: !starred,
			}),
		);
	}
};

const handleMove = async (folderId: string) => {
	if (!email.value) return;
	const id = email.value.id;
	isMoveMenuOpen.value = false;
	await act(
		() => emailStore.moveEmail(route.params.mailboxId as string, id, folderId),
		goToList,
	);
};

const handleMarkSpam = async () => {
	if (!email.value) return;
	const id = email.value.id;
	const mailboxId = route.params.mailboxId as string;
	await act(
		() => emailStore.setEmailSpamVerdict(mailboxId, id, "spam"),
		goToList,
	);
};

const handleMarkNotSpam = async () => {
	if (!email.value) return;
	const id = email.value.id;
	const mailboxId = route.params.mailboxId as string;
	await act(
		() => emailStore.setEmailSpamVerdict(mailboxId, id, "not-spam"),
		goToList,
	);
};

const handleDelete = async () => {
	if (!email.value) return;
	const id = email.value.id;
	const mailboxId = route.params.mailboxId as string;
	const isPermanent = emailStore.deletesPermanently(id);

	if (isPermanent && !confirm(t("emailList.confirmPermanentDelete"))) {
		return;
	}

	await act(() => emailStore.deleteOrTrashEmail(mailboxId, id), goToList);
};

const handleReply = () => {
	if (email.value) {
		uiStore.openComposeModal({ mode: "reply", originalEmail: email.value });
	}
};

const handleReplyAll = () => {
	if (email.value) {
		uiStore.openComposeModal({ mode: "reply-all", originalEmail: email.value });
	}
};

const handleForward = () => {
	if (email.value) {
		uiStore.openComposeModal({ mode: "forward", originalEmail: email.value });
	}
};
</script>
