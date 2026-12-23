<template>
  <div class="bg-white dark:bg-gray-800 shadow-md rounded-lg p-6 max-sm:m-4">
    <h1 class="text-xl font-semibold text-gray-900 dark:text-white mb-6">{{ t("settings.title") }}</h1>
    <!-- Shown once this screen's own request for the mailbox has answered,
         and not before: the same mailbox from an earlier visit is still in
         the store until then, and a save made from it wrote back what had
         been stored before. -->
    <div v-if="mailbox && mailboxState === 'loaded'">
      <!-- The name and signature arrive filled in; they are somebody's
           writing only once they are typed into. See profileTouched. -->
      <form
        @submit.prevent="updateSettings"
        @input="profileTouched = true"
        :data-not-writing="profileTouched ? undefined : ''"
        class="space-y-6"
      >
        <div>
          <label for="name" class="block text-sm font-medium text-gray-700 dark:text-gray-300">{{ t("settings.name") }}</label>
          <input type="text" id="name" v-model="nameInput" class="mt-1 block w-full bg-gray-50 dark:bg-gray-700 border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 rounded-md shadow-sm focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm p-3" />
        </div>
        <div>
          <label for="email" class="block text-sm font-medium text-gray-700 dark:text-gray-300">{{ t("settings.email") }}</label>
          <input type="email" id="email" v-model="mailbox.email" class="mt-1 block w-full bg-gray-200 dark:bg-gray-600 border-gray-300 dark:border-gray-500 text-gray-700 dark:text-gray-300 rounded-md shadow-sm sm:text-sm p-3" disabled />
        </div>

        <!-- Signature Section -->
        <div class="border-t border-gray-200 dark:border-gray-700 pt-6">
          <div class="flex items-center justify-between mb-4">
            <div>
              <h2 class="text-lg font-medium text-gray-900 dark:text-white">{{ t("settings.signatureTitle") }}</h2>
              <p class="text-sm text-gray-500 dark:text-gray-400">{{ t("settings.signatureDescription") }}</p>
            </div>
            <label class="relative inline-flex items-center cursor-pointer">
              <input type="checkbox" v-model="signatureEnabled" class="sr-only peer" />
              <div class="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-indigo-300 dark:peer-focus:ring-indigo-800 rounded-full peer dark:bg-gray-600 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:after:border-gray-600 peer-checked:bg-indigo-600"></div>
            </label>
          </div>
          <div v-if="signatureEnabled">
            <RichTextEditor v-model="signatureHtml" />
          </div>
        </div>

        <div class="flex items-center justify-end gap-3">
          <p v-if="profileError" class="text-sm text-red-600 dark:text-red-400" role="alert">{{ profileError }}</p>
          <p v-if="profileMessage" class="text-sm text-green-600 dark:text-green-400" role="status">{{ profileMessage }}</p>
          <button type="submit" :disabled="profileSaving" class="px-4 py-2 bg-indigo-600 text-white rounded-md hover:bg-indigo-700 disabled:opacity-50">{{ t("settings.save") }}</button>
        </div>
      </form>

      <!-- Push Notifications Section (device-wide, not per-mailbox) -->
      <div v-if="pushSupported" class="border-t border-gray-200 dark:border-gray-700 mt-6 pt-6">
        <div class="flex items-center justify-between mb-2">
          <div>
            <h2 class="text-lg font-medium text-gray-900 dark:text-white">{{ t("settings.pushTitle") }}</h2>
            <p class="text-sm text-gray-500 dark:text-gray-400">{{ t("settings.pushDescription") }}</p>
          </div>
          <ToggleSwitch
            :on="pushEnabled"
            :disabled="pushLoading"
            :label="t('settings.pushTitle')"
            @toggle="togglePush"
          />
        </div>
        <p v-if="pushError" class="text-sm text-red-600 dark:text-red-400">{{ pushError }}</p>
      </div>

      <!-- Spam Filter Section (Claude API key, per-mailbox) -->
      <div class="border-t border-gray-200 dark:border-gray-700 mt-6 pt-6">
        <div class="mb-4">
          <h2 class="text-lg font-medium text-gray-900 dark:text-white">{{ t("settings.spamFilterTitle") }}</h2>
          <p class="text-sm text-gray-500 dark:text-gray-400">{{ t("settings.spamFilterDescription") }}</p>
        </div>
        <div class="flex items-center gap-2 mb-3">
          <span class="text-sm font-medium text-gray-700 dark:text-gray-300">{{ t("settings.spamFilterApiKeyLabel") }}:</span>
          <span v-if="claudeApiKeyConfigured" class="px-2 py-0.5 text-xs font-semibold text-green-800 bg-green-100 dark:bg-green-900/40 dark:text-green-300 rounded-full">
            {{ t("settings.spamFilterApiKeyConfigured") }}
          </span>
          <span v-else class="px-2 py-0.5 text-xs font-semibold text-gray-600 bg-gray-100 dark:bg-gray-700 dark:text-gray-300 rounded-full">
            {{ t("settings.spamFilterApiKeyNotConfigured") }}
          </span>
          <!-- Which key, not just whether there is one. Printed the way the
               API console lists its keys so the two can be compared by eye:
               a key deleted upstream and a working one give the same badge. -->
          <span v-if="claudeApiKeyMasked" class="font-mono text-xs text-gray-500 dark:text-gray-400 break-all">
            {{ claudeApiKeyMasked }}
          </span>
        </div>
        <form @submit.prevent="saveApiKey" class="flex flex-col sm:flex-row gap-2">
          <SecretInput
            v-model="claudeApiKeyInput"
            :placeholder="claudeApiKeyConfigured ? t('settings.spamFilterApiKeyPlaceholderConfigured') : t('settings.spamFilterApiKeyPlaceholderEmpty')"
            class="flex-grow bg-gray-50 dark:bg-gray-700 border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 rounded-md shadow-sm focus:ring-indigo-500 focus:border-indigo-500 sm:text-sm p-3"
          />
          <button
            type="submit"
            :disabled="!claudeApiKeyInput.trim() || spamFilterLoading"
            class="px-4 py-2 bg-indigo-600 text-white rounded-md hover:bg-indigo-700 disabled:opacity-50 flex-shrink-0"
          >
            {{ t("settings.save") }}
          </button>
          <button
            v-if="claudeApiKeyConfigured"
            type="button"
            @click="removeApiKey"
            :disabled="spamFilterLoading"
            class="px-4 py-2 bg-red-600 text-white rounded-md hover:bg-red-700 disabled:opacity-50 flex-shrink-0"
          >
            {{ t("settings.spamFilterRemove") }}
          </button>
        </form>
        <p v-if="spamFilterMessage" class="text-sm text-green-600 dark:text-green-400 mt-2">{{ spamFilterMessage }}</p>
        <p v-if="spamFilterError" class="text-sm text-red-600 dark:text-red-400 mt-2" role="alert">{{ spamFilterError }}</p>
        <!-- What the API said to the key just saved. Without this the answer
             arrives whenever the next message does, which on a quiet mailbox
             is hours, and a refused key looks exactly like a working one until
             then. -->
        <p v-if="keyCheckFailure" class="text-sm text-amber-700 dark:text-amber-400 mt-2 break-words">
          <span class="font-semibold">{{ t("settings.spamFilterKeyRejected") }}</span>
          {{ t(spamCheckReasonKey(keyCheckFailure)) }}
          <span v-if="keyCheckDetail" class="text-gray-500 dark:text-gray-400">{{ t("settings.spamCheckDetail", { detail: keyCheckDetail }) }}</span>
        </p>

        <!-- Whether the check is actually running. It fails open, so a
             rejected key looks exactly like a filter finding nothing to
             catch, and the badge above stays green either way. -->
        <div v-if="claudeApiKeyConfigured" class="mt-3 text-sm">
          <p v-if="spamCheckFailing" class="text-amber-700 dark:text-amber-400">
            <span class="font-semibold">{{ t("settings.spamCheckFailing", { date: formatFullDate(spamCheck?.lastFailureAt) }) }}</span>
            {{ spamCheckReason }}
          </p>
          <!-- The classifier's own reply, when it could not be read as a
               verdict. Raw and untranslated because it is not our text; it is
               the only thing that says why. -->
          <p v-if="spamCheckDetailText" class="text-gray-500 dark:text-gray-400 mt-1 break-words">
            {{ t("settings.spamCheckDetail", { detail: spamCheckDetailText }) }}
          </p>
          <p v-if="spamCheckFailing" class="text-amber-700 dark:text-amber-400 mt-1">{{ t("settings.spamCheckFailNote") }}</p>
          <p v-if="spamCheck?.lastSuccessAt" class="text-gray-500 dark:text-gray-400" :class="{ 'mt-1': spamCheckFailing }">
            {{ t("settings.spamCheckOk", { date: formatFullDate(spamCheck?.lastSuccessAt) }) }}
          </p>
          <!-- Who answered that one, and from where. Same untranslated marker
               the refusal above carries, and here for the same reason it is
               there: so the two can be read against each other. -->
          <p v-if="spamCheckSuccessViaText" class="text-gray-500 dark:text-gray-400 break-words">
            {{ t("settings.spamCheckDetail", { detail: spamCheckSuccessViaText }) }}
          </p>
          <!-- Asked of the check, not of the marker above: a check that worked
               with nobody's name recorded was said never to have run, right
               under the date it last worked. -->
          <p v-if="!spamCheckFailing && !spamCheck?.lastSuccessAt" class="text-gray-500 dark:text-gray-400">{{ t("settings.spamCheckNeverRun") }}</p>
          <!-- What failing open left behind. Said whether or not the check
               works now: it is about mail already in the inbox. -->
          <p v-if="spamCheckUnjudged !== null" class="text-gray-500 dark:text-gray-400 mt-1">
            {{ t("settings.spamCheckLeftUnjudged", { count: spamCheckUnjudged }) }}
          </p>
        </div>
      </div>

      <!-- Emptying the back of the spam folder. Permanent, which is only
           safe because the scheduled pass backs up first and purges second;
           the note below says so, and says the opposite when the backup is
           switched off. -->
      <div class="border-t border-gray-200 dark:border-gray-700 mt-6 pt-6">
        <div class="flex items-center justify-between mb-2">
          <div class="pe-4">
            <h2 class="text-lg font-medium text-gray-900 dark:text-white">{{ t("settings.spamPurgeTitle") }}</h2>
            <p class="text-sm text-gray-500 dark:text-gray-400">{{ t("settings.spamPurgeDescription") }}</p>
          </div>
          <label class="relative inline-flex items-center cursor-pointer">
            <input type="checkbox" v-model="spamPurgeEnabled" :disabled="spamPurgeSaving" class="sr-only peer" />
            <div class="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-indigo-300 dark:peer-focus:ring-indigo-800 rounded-full peer dark:bg-gray-600 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:after:border-gray-600 peer-checked:bg-indigo-600 peer-disabled:opacity-50"></div>
          </label>
        </div>

        <!-- The save stands outside the enabled half: inside it, turning the
             switch off took the only button that stores "off" away with it,
             and the purge went on deleting every night. -->
        <div class="mt-4 space-y-4">
          <div v-if="spamPurgeEnabled">
            <label for="spamPurgeDays" class="block text-sm font-medium text-gray-700 dark:text-gray-300">{{ t("settings.spamPurgeDays") }}</label>
            <input
              id="spamPurgeDays"
              type="number"
              v-model.number="spamPurgeDays"
              min="1"
              max="365"
              class="mt-1 w-28 bg-gray-50 dark:bg-gray-700 border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 rounded-md shadow-sm sm:text-sm p-2"
            />
          </div>

          <p v-if="spamPurgeEnabled && !autoBackupEnabled" class="text-sm text-amber-700 dark:text-amber-400">{{ t("settings.spamPurgeNoBackupNote") }}</p>

          <button
            type="button"
            @click="saveSpamPurge"
            :disabled="spamPurgeSaving"
            class="px-4 py-2 bg-indigo-600 text-white rounded-md hover:bg-indigo-700 disabled:opacity-50"
          >
            {{ t("settings.save") }}
          </button>
          <p v-if="spamPurgeMessage" class="text-sm text-green-600 dark:text-green-400">{{ spamPurgeMessage }}</p>
          <p v-if="spamPurgeError" class="text-sm text-red-600 dark:text-red-400" role="alert">{{ spamPurgeError }}</p>

          <p v-if="spamPurgeEnabled" class="text-sm" :class="spamPurgeLastOk === false ? 'text-red-600 dark:text-red-400' : 'text-gray-600 dark:text-gray-400'">
            {{ spamPurgeLastLine }}
          </p>
        </div>
      </div>

      <!-- Backup: the only way to get the mail out of this system -->
      <div class="border-t border-gray-200 dark:border-gray-700 mt-6 pt-6">
        <h2 class="text-lg font-medium text-gray-900 dark:text-white mb-2">{{ t("settings.exportTitle") }}</h2>
        <p class="text-sm text-gray-600 dark:text-gray-400 mb-4">{{ t("settings.exportNote") }} <span class="block">{{ t("settings.contactsIncluded") }}</span></p>
        <button
          type="button"
          @click="exportMailbox"
          :disabled="exporting"
          class="px-4 py-2 bg-gray-800 dark:bg-gray-200 text-white dark:text-gray-900 rounded-lg font-medium hover:opacity-90 disabled:opacity-60"
        >
          {{ exporting ? t("settings.exporting") : t("settings.exportSubmit") }}
        </button>
      </div>

      <!-- Automatic backup. There is no delete control here, and that is the
           design: rotation is the only thing that removes an archive. -->
      <div class="border-t border-gray-200 dark:border-gray-700 mt-6 pt-6">
        <div class="flex items-center justify-between mb-2">
          <div class="pe-4">
            <h2 class="text-lg font-medium text-gray-900 dark:text-white">{{ t("settings.autoBackupTitle") }}</h2>
            <p class="text-sm text-gray-500 dark:text-gray-400">{{ t("settings.autoBackupDescription") }} <span class="block">{{ t("settings.contactsIncluded") }}</span></p>
          </div>
          <label class="relative inline-flex items-center cursor-pointer">
            <input type="checkbox" v-model="autoBackupEnabled" :disabled="autoBackupSaving" class="sr-only peer" />
            <div class="w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-indigo-300 dark:peer-focus:ring-indigo-800 rounded-full peer dark:bg-gray-600 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:after:border-gray-600 peer-checked:bg-indigo-600 peer-disabled:opacity-50"></div>
          </label>
        </div>

        <!-- Save outside the enabled half, as for the spam purge above. -->
        <div class="mt-4 space-y-4">
          <template v-if="autoBackupEnabled">
            <div class="flex flex-wrap gap-4">
              <div>
                <label for="backupFrequency" class="block text-sm font-medium text-gray-700 dark:text-gray-300">{{ t("settings.autoBackupFrequency") }}</label>
                <select
                  id="backupFrequency"
                  v-model="autoBackupFrequency"
                  class="mt-1 bg-gray-50 dark:bg-gray-700 border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 rounded-md shadow-sm sm:text-sm p-2"
                >
                  <option value="daily">{{ t("settings.autoBackupDaily") }}</option>
                  <option value="weekly">{{ t("settings.autoBackupWeekly") }}</option>
                  <option value="monthly">{{ t("settings.autoBackupMonthly") }}</option>
                </select>
              </div>
              <div>
                <label for="backupKeep" class="block text-sm font-medium text-gray-700 dark:text-gray-300">{{ t("settings.autoBackupKeep") }}</label>
                <input
                  id="backupKeep"
                  type="number"
                  v-model.number="autoBackupKeep"
                  :min="autoBackupKeepFloor"
                  max="365"
                  class="mt-1 w-28 bg-gray-50 dark:bg-gray-700 border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 rounded-md shadow-sm sm:text-sm p-2"
                />
              </div>
            </div>

            <p class="text-sm text-amber-700 dark:text-amber-400">{{ t("settings.autoBackupKeepNote", { keep: autoBackupKeepFloor }) }}</p>
            <p class="text-sm text-gray-600 dark:text-gray-400">{{ t("settings.autoBackupWindowNote") }}</p>
          </template>

          <button
            type="button"
            @click="saveAutoBackup"
            :disabled="autoBackupSaving"
            class="px-4 py-2 bg-indigo-600 text-white rounded-md hover:bg-indigo-700 disabled:opacity-50"
          >
            {{ t("settings.save") }}
          </button>
          <p v-if="autoBackupMessage" class="text-sm text-green-600 dark:text-green-400">{{ autoBackupMessage }}</p>
          <p v-if="autoBackupError" class="text-sm text-red-600 dark:text-red-400" role="alert">{{ autoBackupError }}</p>

          <p v-if="autoBackupEnabled" class="text-sm" :class="autoBackupLastOk === false ? 'text-red-600 dark:text-red-400' : 'text-gray-600 dark:text-gray-400'">
            {{ autoBackupLastLine }}
          </p>

          <!-- Whatever the switch says: archives already made are still
               there with it off, and this is the only way to them. And a
               list that could not be read is not an empty one. -->
          <div v-if="backupsState === 'failed'" class="flex flex-wrap items-center gap-3" role="alert">
            <span class="text-sm text-gray-700 dark:text-gray-300">{{ t("common.loadFailed") }}</span>
            <button
              type="button"
              @click="loadBackups"
              class="text-sm font-medium text-indigo-700 dark:text-indigo-300 hover:underline"
            >{{ t("common.retry") }}</button>
          </div>
          <div v-else-if="backups.length">
            <h3 class="text-base font-medium text-gray-900 dark:text-white mb-2">{{ t("settings.autoBackupStored") }}</h3>
            <ul class="divide-y divide-gray-200 dark:divide-gray-700 border border-gray-200 dark:border-gray-700 rounded-lg">
              <li v-for="backup in backups" :key="backup.name" class="flex items-center justify-between gap-4 px-4 py-2">
                <span class="text-sm text-gray-700 dark:text-gray-300 break-all">{{ backup.name }}</span>
                <span class="text-sm text-gray-500 dark:text-gray-400 whitespace-nowrap">{{ formatSize(backup.size) }}</span>
                <button
                  type="button"
                  @click="downloadBackup(backup.name)"
                  class="text-sm text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
                >
                  {{ t("settings.autoBackupDownload") }}
                </button>
              </li>
            </ul>
          </div>
          <p v-else-if="backupsState === 'loaded'" class="text-sm text-gray-500 dark:text-gray-400">{{ t("settings.autoBackupNone") }}</p>
        </div>
      </div>

      <!-- Restore: the other half of the backup, and shown to everyone who
           can open this screen.

           It used to be behind `isAdmin`, the legacy is_admin column, which
           belongs to exactly one account: the first one ever registered. Every
           administrator made since had no way to restore a backup and no way
           to tell that was deliberate -- the control simply was not there, and
           the endpoint refused them as well. Reaching this screen already
           means the mailbox is yours, which is the only question worth asking
           about writing mail into it, and the endpoint now asks the same one. -->
      <div class="border-t border-gray-200 dark:border-gray-700 mt-6 pt-6">
        <h2 class="text-lg font-medium text-gray-900 dark:text-white mb-2">{{ t("settings.restoreTitle") }}</h2>
        <p class="text-sm text-gray-600 dark:text-gray-400 mb-4">{{ t("settings.restoreNote") }} <span class="block">{{ t("settings.restoreContactsNote") }}</span></p>
        <div class="flex flex-wrap items-center gap-3">
          <input
            ref="restoreInput"
            type="file"
            accept=".mbox,message/rfc822,application/mbox,text/plain"
            :disabled="restoring"
            @change="onRestoreFileChosen"
            class="w-full min-w-0 text-sm text-gray-700 dark:text-gray-300 file:me-3 file:px-4 file:py-2 file:rounded-lg file:border-0 file:bg-gray-800 dark:file:bg-gray-200 file:text-white dark:file:text-gray-900 file:font-medium file:cursor-pointer disabled:opacity-60"
          />
          <button
            type="button"
            @click="restoreMailbox"
            :disabled="restoring || !restoreFile"
            class="px-4 py-2 bg-gray-800 dark:bg-gray-200 text-white dark:text-gray-900 rounded-lg font-medium hover:opacity-90 disabled:opacity-60"
          >
            {{ restoring ? t("settings.restoreRunning") : t("settings.restoreSubmit") }}
          </button>
        </div>
        <p v-if="restoring" class="text-sm text-gray-600 dark:text-gray-400 mt-3">
          {{ t("settings.restoreProgress", { done: restoreDone, total: restoreTotal }) }}
        </p>
        <p v-if="restoreSummary" class="text-sm text-green-600 dark:text-green-400 mt-3">{{ restoreSummary }}</p>
        <p v-if="restoreContactsSummary" class="text-sm text-green-600 dark:text-green-400 mt-3">{{ restoreContactsSummary }}</p>
        <p v-if="restoreError" class="text-sm text-red-600 dark:text-red-400 mt-3">{{ restoreError }}</p>
      </div>

      <!-- Danger zone: deletion lock and mailbox deletion -->
      <div class="border-t border-gray-200 dark:border-gray-700 mt-6 pt-6">
        <h2 class="text-lg font-medium text-red-700 dark:text-red-400 mb-4">{{ t("settings.dangerZoneTitle") }}</h2>

        <div class="flex items-center justify-between mb-4">
          <div class="pe-4">
            <h3 class="text-base font-medium text-gray-900 dark:text-white">{{ t("settings.deletionLockTitle") }}</h3>
            <p class="text-sm text-gray-500 dark:text-gray-400">{{ t("settings.deletionLockDescription") }}</p>
          </div>
          <ToggleSwitch
            :on="deletionLocked"
            :disabled="lockLoading"
            :label="t('settings.deletionLockTitle')"
            @toggle="toggleDeletionLock"
          />
        </div>

        <div class="rounded-md border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-900/10 p-4">
          <h3 class="text-base font-medium text-gray-900 dark:text-white">{{ t("settings.deleteMailboxTitle") }}</h3>
          <p class="text-sm text-gray-600 dark:text-gray-400 mt-1">{{ t("settings.deleteMailboxDescription") }}</p>

          <p v-if="deletionLocked" class="text-sm text-gray-600 dark:text-gray-400 mt-3 flex items-center gap-1.5">
            <svg class="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
            {{ t("settings.deleteMailboxLockedHint") }}
          </p>

          <div v-else class="mt-3 space-y-3">
            <label class="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300">
              <input type="checkbox" v-model="purgeEmails" class="mt-1 rounded border-gray-300 text-red-600 focus:ring-red-500" />
              <span>{{ t("settings.deleteMailboxPurgeLabel") }}</span>
            </label>
            <div>
              <label class="block text-sm text-gray-700 dark:text-gray-300 mb-1">
                {{ t("settings.deleteMailboxConfirmLabel", { email: mailbox.email }) }}
              </label>
              <input
                type="text"
                v-model="deleteConfirmInput"
                autocomplete="off"
                :placeholder="mailbox.email"
                class="block w-full bg-white dark:bg-gray-700 border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 rounded-md shadow-sm focus:ring-red-500 focus:border-red-500 sm:text-sm p-3"
              />
            </div>
            <button
              type="button"
              @click="deleteMailbox"
              :disabled="deleteConfirmInput.trim() !== mailbox.email || deleteLoading"
              class="px-4 py-2 bg-red-600 text-white rounded-md hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {{ deleteLoading ? t("settings.deleteMailboxDeleting") : t("settings.deleteMailboxButton") }}
            </button>
          </div>
          <p v-if="deleteError" class="text-sm text-red-600 dark:text-red-400 mt-2">{{ deleteError }}</p>
        </div>
      </div>
    </div>
    <!-- A mailbox that could not be loaded. It was an unhandled rejection
         and a screen with nothing under its title. -->
    <div v-else-if="mailboxState === 'failed'" class="flex flex-wrap items-center gap-3" role="alert">
      <span class="text-sm text-gray-700 dark:text-gray-300">{{ t("common.loadFailed") }}</span>
      <button
        type="button"
        @click="loadMailbox"
        class="text-sm font-medium text-indigo-700 dark:text-indigo-300 hover:underline"
      >{{ t("common.retry") }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { storeToRefs } from "pinia";
import { computed, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import RichTextEditor from "@/components/RichTextEditor.vue";
import SecretInput from "@/components/SecretInput.vue";
import ToggleSwitch from "@/components/ToggleSwitch.vue";
import { useDateFormat } from "@/composables/useDateFormat";
import { useLocalizedMessage } from "@/composables/useLocalizedMessage";
import api from "@/services/api";
import { holdReload } from "@/services/appUpdate";
import {
	getExistingSubscription,
	isPushSupported,
	PushPermissionDenied,
	subscribeToPush,
	unsubscribeFromPush,
} from "@/services/push";
import { useContactStore } from "@/stores/contacts";
import { useMailboxStore } from "@/stores/mailboxes";
import { translateApiError } from "@/utils/apiError";
import { htmlToPlainText } from "@/utils/htmlToPlainText";
import { type MboxContact, readMbox, toBase64 } from "@/utils/mbox";
import {
	isSpamCheckFailing,
	type SpamCheckHealth,
	spamCheckDetail,
	spamCheckLeftUnjudged,
	spamCheckReasonKey,
	spamCheckSuccessVia,
} from "@/utils/spamCheckHealth";

const { t } = useI18n();
const mailboxStore = useMailboxStore();
const contactStore = useContactStore();
const { currentMailbox: mailbox } = storeToRefs(mailboxStore);
const route = useRoute();
const router = useRouter();

const nameInput = ref("");
const signatureEnabled = ref(false);
const signatureHtml = ref("");

const pushSupported = isPushSupported();
const pushEnabled = ref(false);
const pushLoading = ref(false);
const pushError = useLocalizedMessage();

onMounted(async () => {
	if (!pushSupported) return;
	const subscription = await getExistingSubscription();
	pushEnabled.value = !!subscription;
});

const togglePush = async () => {
	pushError.value = "";
	pushLoading.value = true;
	try {
		if (pushEnabled.value) {
			try {
				await unsubscribeFromPush();
			} finally {
				// The browser has let go even when the Worker was not told
				// (unsubscribeFromPush), and the switch says what the browser
				// holds.
				pushEnabled.value = false;
			}
		} else {
			await subscribeToPush();
			pushEnabled.value = true;
		}
	} catch (e: any) {
		// The browser's own wording and ours were shown as they came, in
		// English whatever the language; a refused permission is the one
		// worth saying specifically, since only the reader can undo it.
		console.error("Push notification settings:", e);
		pushError.value =
			e instanceof PushPermissionDenied
				? () => t("settings.pushPermissionDenied")
				: () => t("settings.pushError");
	} finally {
		pushLoading.value = false;
	}
};

type LoadedMailbox = NonNullable<typeof mailbox.value>;
const fillers: ((m: LoadedMailbox) => void)[] = [];

/**
 * Fills a section's fields from the stored settings when this screen's
 * request for the mailbox answers -- and only then. These used to follow
 * every change to the mailbox, and every save replaces it, so saving one
 * section put back what was stored in all the others: an unsaved signature
 * vanished when the spam settings were saved. Displays derived from the
 * stored settings (the key badge, the lock, the last-run lines) still follow
 * every change; they are not being edited.
 *
 * From the answer, not from whatever the store held when the screen opened:
 * coming here from the same mailbox's inbox, the store still had the mailbox
 * as it was loaded then, the fields were filled from that, and the fresh
 * answer -- same id, so nothing seemed to change -- was never put in them.
 */
function whenOpened(fill: (m: LoadedMailbox) => void) {
	fillers.push(fill);
}

const mailboxState = ref<"loading" | "loaded" | "failed">("loading");

async function loadMailbox() {
	mailboxState.value = "loading";
	try {
		const fresh = await mailboxStore.fetchMailbox(
			route.params.mailboxId as string,
		);
		for (const fill of fillers) fill(fresh);
		mailboxState.value = "loaded";
	} catch {
		mailboxState.value = "failed";
	}
}

/**
 * The failure line a save shows. Every save used to fail in silence -- the
 * screen kept the values that had not been stored, and nothing said so.
 */
const saveFailed = (e: any) => {
	const fromApi = e?.response?.data?.error;
	return () => translateApiError(fromApi, t("admin.resend.failed"));
};

const profileSaving = ref(false);
/**
 * Whether the name or signature has been typed into since it was loaded or
 * saved. Filled in from the stored settings, they counted as writing the
 * whole time this screen was open (appUpdate.ts), so a session that ended
 * here never reached sign-in and a new build was never picked up.
 */
const profileTouched = ref(false);
const profileError = useLocalizedMessage();
// A save that worked said nothing at all, so it could not be told from one
// that had not been pressed.
const profileMessage = useLocalizedMessage();

whenOpened((m) => {
	// Not over what somebody has already started typing, as Root.vue's
	// recovery sender: an answer that arrives after they have would wipe it.
	if (profileTouched.value) return;
	if (m.settings?.signature) {
		signatureEnabled.value = m.settings.signature.enabled;
		signatureHtml.value =
			m.settings.signature.html || m.settings.signature.text || "";
	}
	// settings.fromName is the persisted field (see mergeMailboxSettings
	// server-side); mailbox.name is only a projection of it.
	nameInput.value = m.settings?.fromName || m.name || "";
	profileTouched.value = false;
});

const claudeApiKeyInput = ref("");
const claudeApiKeyConfigured = ref(false);
const claudeApiKeyMasked = ref("");
const spamFilterLoading = ref(false);
const spamFilterMessage = useLocalizedMessage();
const spamFilterError = useLocalizedMessage();
// What the API said to the key that was just saved. Held apart from the
// health line below, which is the history of what happened to actual mail:
// a manual test is not a message, and writing one into that history would
// clear a standing warning without anything having been classified.
const keyCheckFailure = ref<string | null>(null);
const keyCheckDetail = ref<string | null>(null);

const { formatFullDate } = useDateFormat();

// How the second-stage check has actually been going. The badge above says
// only whether a key is stored; see spamCheckHealth.ts for why that is not
// the same question.
const spamCheck = ref<SpamCheckHealth | null>(null);
const spamCheckFailing = computed(() => isSpamCheckFailing(spamCheck.value));
const spamCheckDetailText = computed(() => spamCheckDetail(spamCheck.value));
const spamCheckSuccessViaText = computed(() =>
	spamCheckSuccessVia(spamCheck.value),
);
const spamCheckUnjudged = computed(() =>
	spamCheckLeftUnjudged(spamCheck.value),
);
const spamCheckReason = computed(() =>
	t(spamCheckReasonKey(spamCheck.value?.lastFailureReason)),
);

watch(
	mailbox,
	(m) => {
		claudeApiKeyConfigured.value =
			!!m?.settings?.spamFilter?.claudeApiKeyConfigured;
		claudeApiKeyMasked.value =
			m?.settings?.spamFilter?.claudeApiKeyMasked ?? "";
		spamCheck.value =
			(m as { spamCheck?: SpamCheckHealth } | null)?.spamCheck ?? null;
	},
	{ immediate: true },
);

onMounted(() => {
	loadMailbox();
	loadBackups();
});

// Was `div.innerHTML = html` on a detached div. Even out of the document an
// <img src=x onerror=...> can fire, which made a signature able to run script
// in whoever opened these settings. DOMParser's document has no browsing
// context, so nothing in the markup runs or loads.
const exporting = ref(false);

/**
 * Fetched through the API client and handed over as a blob: the endpoint
 * needs the session, which a plain link would not carry. That does mean the
 * archive passes through browser memory, which is the practical ceiling on
 * how large a mailbox this can export in one go.
 */
async function exportMailbox() {
	if (exporting.value) return;
	exporting.value = true;
	// A new build reloading the page mid-download cut the export off, and
	// nothing on screen said so. The request is the long part; the hand-over
	// to the browser is held as well.
	const releaseReload = holdReload();
	try {
		const mailboxId = route.params.mailboxId as string;
		const response = await api.exportMailbox(mailboxId);
		const stamp = new Date().toISOString().slice(0, 10);
		await saveBlob(response.data as Blob, `${mailboxId}-${stamp}.mbox`);
	} catch {
		window.alert(t("settings.exportFailed"));
	} finally {
		releaseReload();
		exporting.value = false;
	}
}

/**
 * Hands a downloaded blob to the browser as a file, and resolves once the
 * object URL has been let go.
 *
 * Revoked on a later tick: releasing it in the same one can cut the download
 * off before the browser has taken the data -- and so can a reload in that
 * second, which is why the callers hold one until this resolves.
 */
function saveBlob(blob: Blob, filename: string): Promise<void> {
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename;
	document.body.appendChild(link);
	link.click();
	return new Promise((resolve) => {
		setTimeout(() => {
			link.remove();
			URL.revokeObjectURL(url);
			resolve();
		}, 1000);
	});
}

const autoBackupEnabled = ref(false);
const autoBackupFrequency = ref<"daily" | "weekly" | "monthly">("daily");
const autoBackupKeep = ref(7);
/**
 * The retention count may rise and never fall, because rotation is the only
 * thing that deletes an archive and lowering the count would delete on the
 * next run. The server enforces it; this is only so the field says so rather
 * than silently discarding what was typed.
 */
// The stored count, which the field may not go below. Follows the stored
// settings rather than the field, so it moves up only once a save has.
const autoBackupKeepFloor = computed(
	() => mailbox.value?.settings?.autoBackup?.keep ?? 1,
);
const autoBackupSaving = ref(false);
const autoBackupMessage = useLocalizedMessage();
const autoBackupError = useLocalizedMessage();
const backups = ref<{ name: string; at: string; size: number }[]>([]);

whenOpened((m) => {
	const backup = m.settings?.autoBackup;
	autoBackupEnabled.value = !!backup?.enabled;
	autoBackupFrequency.value = backup?.frequency ?? "daily";
	autoBackupKeep.value = backup?.keep ?? 7;
});

const autoBackupLastResult = computed(
	() => mailbox.value?.settings?.autoBackup?.lastResult,
);
const autoBackupLastOk = computed(() => autoBackupLastResult.value?.ok);

/**
 * Computed, not a ref written when the mailbox loads: this line stays on
 * screen for as long as the settings page is open, so it has to be produced at
 * render time or a language change leaves it behind in the old language.
 */
const autoBackupLastLine = computed(() => {
	const last = autoBackupLastResult.value;
	if (!last) return t("settings.autoBackupNeverRun");
	// Begun and stopped by the run's end: a slow night, not a broken call.
	if (!last.ok && last.reason === "out-of-time") {
		return t("settings.autoBackupOutOfTime", {
			at: new Date(last.at).toLocaleString(),
		});
	}
	return last.ok
		? t("settings.autoBackupLastOk", {
				at: new Date(last.at).toLocaleString(),
				messages: last.messages ?? 0,
			})
		: t("settings.autoBackupLastFailed", {
				at: new Date(last.at).toLocaleString(),
				error: last.error ?? "",
			});
});

const spamPurgeEnabled = ref(false);
const spamPurgeDays = ref(30);
const spamPurgeSaving = ref(false);
const spamPurgeMessage = useLocalizedMessage();
const spamPurgeError = useLocalizedMessage();

whenOpened((m) => {
	const retention = m.settings?.spamRetention;
	spamPurgeEnabled.value = !!retention?.enabled;
	spamPurgeDays.value = retention?.days ?? 30;
});

const spamPurgeLastResult = computed(
	() => mailbox.value?.settings?.spamRetention?.lastResult,
);
const spamPurgeLastOk = computed(() => spamPurgeLastResult.value?.ok);

// Computed for the same reason autoBackupLastLine is: a line stored as an
// already-translated string stays behind when the language changes.
const spamPurgeLastLine = computed(() => {
	const last = spamPurgeLastResult.value;
	if (!last) return t("settings.spamPurgeNeverRun");
	return last.ok
		? t("settings.spamPurgeLastOk", {
				at: new Date(last.at).toLocaleString(),
				deleted: last.deleted ?? 0,
			})
		: t("settings.spamPurgeLastFailed", {
				at: new Date(last.at).toLocaleString(),
				error: last.error ?? "",
			});
});

async function saveSpamPurge() {
	if (spamPurgeSaving.value) return;
	spamPurgeSaving.value = true;
	spamPurgeMessage.value = "";
	spamPurgeError.value = "";
	try {
		// This section alone: the server keeps what it does not send.
		await mailboxStore.updateMailbox(route.params.mailboxId as string, {
			spamRetention: {
				enabled: spamPurgeEnabled.value,
				days: spamPurgeDays.value,
			},
		});
		spamPurgeMessage.value = () => t("settings.spamPurgeSaved");
	} catch (e) {
		spamPurgeError.value = saveFailed(e);
	} finally {
		spamPurgeSaving.value = false;
	}
}

const formatSize = (bytes: number): string => {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/**
 * A failure is its own state rather than an empty list: shown as "no backups",
 * it told the person there was nothing to restore from.
 */
const backupsState = ref<"loading" | "loaded" | "failed">("loading");

async function loadBackups() {
	backupsState.value = "loading";
	try {
		const response = await api.listBackups(route.params.mailboxId as string);
		backups.value = response.data ?? [];
		backupsState.value = "loaded";
	} catch {
		backups.value = [];
		backupsState.value = "failed";
	}
}

async function saveAutoBackup() {
	if (autoBackupSaving.value) return;
	autoBackupSaving.value = true;
	autoBackupMessage.value = "";
	autoBackupError.value = "";
	try {
		await mailboxStore.updateMailbox(route.params.mailboxId as string, {
			autoBackup: {
				enabled: autoBackupEnabled.value,
				frequency: autoBackupFrequency.value,
				keep: autoBackupKeep.value,
			},
		});
		// What the server kept: the count can only rise, so a lower one sent
		// comes back as the stored one.
		autoBackupKeep.value =
			mailbox.value?.settings?.autoBackup?.keep ?? autoBackupKeep.value;
		await loadBackups();
		autoBackupMessage.value = () => t("settings.autoBackupSaved");
	} catch (e) {
		autoBackupError.value = saveFailed(e);
	} finally {
		autoBackupSaving.value = false;
	}
}

async function downloadBackup(name: string) {
	// Held for the same reason as the export: an archive is as large as the
	// mailbox, and a reload for a new build cut it off.
	const releaseReload = holdReload();
	try {
		const mailboxId = route.params.mailboxId as string;
		const response = await api.downloadBackup(mailboxId, name);
		await saveBlob(response.data as Blob, `${mailboxId}-${name}`);
	} catch {
		window.alert(t("settings.exportFailed"));
	} finally {
		releaseReload();
	}
}

const restoreInput = ref<HTMLInputElement | null>(null);
const restoreFile = ref<File | null>(null);
const restoring = ref(false);
const restoreDone = ref(0);
const restoreTotal = ref(0);
const restoreSummary = useLocalizedMessage();
const restoreContactsSummary = useLocalizedMessage();
const restoreError = useLocalizedMessage();

function onRestoreFileChosen(event: Event) {
	restoreFile.value = (event.target as HTMLInputElement).files?.[0] ?? null;
	restoreSummary.value = "";
	restoreContactsSummary.value = "";
	restoreError.value = "";
}

/**
 * Reads the archive here and posts one message at a time, rather than handing
 * the file to the Worker: an mbox is as large as the mailbox it came from,
 * which is more than a single request can carry, and a message at a time is
 * what lets this report progress and survive a failure partway.
 *
 * Running it twice is safe. Each message carries the id its backup recorded,
 * and the Worker answers "duplicate" without writing for one it already has,
 * so a restore interrupted halfway can simply be run again.
 */
async function restoreMailbox() {
	const file = restoreFile.value;
	if (!file || restoring.value) return;

	restoring.value = true;
	restoreSummary.value = "";
	restoreContactsSummary.value = "";
	restoreError.value = "";
	restoreDone.value = 0;
	restoreTotal.value = 0;
	// A reload for a new build would cut the restore off partway, with
	// nothing on screen to say how far it had got.
	const releaseReload = holdReload();

	try {
		const mailboxId = route.params.mailboxId as string;
		// Read as bytes, never as text. file.text() decodes as UTF-8, and a
		// message that is not -- 8-bit Shift_JIS, EUC-JP -- would arrive here
		// with U+FFFD where its bytes had been, and go back into the mailbox
		// that way, permanently.
		const { messages: entries, contacts } = readMbox(
			new Uint8Array(await file.arrayBuffer()),
		);
		restoreTotal.value = entries.length + contacts.length;

		// First, so that a restore cut off among the messages has them back.
		if (contacts.length > 0) await restoreContacts(mailboxId, contacts);

		let imported = 0;
		let skipped = 0;
		let failed = 0;

		for (const entry of entries) {
			try {
				const response = await api.importEmail(mailboxId, {
					rawEmailBase64: toBase64(entry.raw),
					folder: entry.folder,
					id: entry.id,
					date: entry.date,
					read: entry.read,
					starred: entry.starred,
				});
				if (response.data?.status === "duplicate") skipped += 1;
				else imported += 1;
			} catch {
				// One unreadable message must not end the restore: the rest of
				// the archive is still worth putting back, and the count says
				// how many did not make it.
				failed += 1;
			}
			restoreDone.value += 1;
		}

		restoreSummary.value = () =>
			t("settings.restoreDone", { imported, skipped, failed });
		await mailboxStore.fetchMailbox(mailboxId);
	} catch {
		restoreError.value = () => t("settings.restoreFailed");
	} finally {
		releaseReload();
		restoring.value = false;
		restoreFile.value = null;
		if (restoreInput.value) restoreInput.value.value = "";
	}
}

/**
 * Adds the archive's contacts that this mailbox does not have. One that is
 * here stays as it is, whatever the archive says of it: the Worker refuses a
 * second contact at an address, and that is the whole of what decides.
 */
async function restoreContacts(mailboxId: string, contacts: MboxContact[]) {
	let added = 0;
	let skipped = 0;
	let failed = 0;
	for (const contact of contacts) {
		try {
			await api.createContact(mailboxId, contact);
			added += 1;
		} catch (e) {
			const { status } =
				(e as { response?: { status?: number } }).response ?? {};
			if (status === 409) skipped += 1;
			else failed += 1;
		}
		restoreDone.value += 1;
	}
	restoreContactsSummary.value = () =>
		t("settings.restoreContactsDone", { added, skipped, failed });
	// What the compose dialog and the list offer is loaded once per mailbox.
	if (added > 0) contactStore.settle(mailboxId, (now) => now);
}

const stripHtml = (html: string): string => htmlToPlainText(html);

const updateSettings = async () => {
	if (!mailbox.value || profileSaving.value) return;
	profileSaving.value = true;
	profileError.value = "";
	profileMessage.value = "";
	try {
		await mailboxStore.updateMailbox(route.params.mailboxId as string, {
			fromName: nameInput.value.trim(),
			signature: {
				enabled: signatureEnabled.value,
				text: stripHtml(signatureHtml.value),
				html: signatureHtml.value,
			},
		});
		profileMessage.value = () => t("settings.profileSaved");
		profileTouched.value = false;
	} catch (e) {
		profileError.value = saveFailed(e);
	} finally {
		profileSaving.value = false;
	}
};

const saveApiKey = async () => {
	if (!mailbox.value || !claudeApiKeyInput.value.trim()) return;
	spamFilterLoading.value = true;
	spamFilterMessage.value = "";
	spamFilterError.value = "";
	keyCheckFailure.value = null;
	keyCheckDetail.value = null;
	try {
		try {
			await mailboxStore.updateMailbox(route.params.mailboxId as string, {
				spamFilter: {
					...mailbox.value.settings?.spamFilter,
					claudeApiKey: claudeApiKeyInput.value.trim(),
				},
			});
		} catch (e) {
			spamFilterError.value = saveFailed(e);
			return;
		}
		claudeApiKeyInput.value = "";

		// The key is stored either way; this only says whether it works. A
		// check that cannot be made at all is not evidence against the key,
		// so it leaves the plain "saved" message standing.
		try {
			const { data } = await api.checkSpamFilterKey(
				route.params.mailboxId as string,
			);
			if (data?.ok) {
				spamFilterMessage.value = () => t("settings.spamFilterKeyVerified");
			} else {
				spamFilterMessage.value = "";
				keyCheckFailure.value = data?.failure ?? "serverError";
				keyCheckDetail.value = data?.detail ?? null;
			}
		} catch {
			spamFilterMessage.value = () => t("settings.spamFilterSaved");
		}
	} finally {
		spamFilterLoading.value = false;
	}
};

// Deletion lock. An absent flag means locked -- the server decides the same
// way (isDeletionLocked), so a mailbox saved before this setting existed is
// protected rather than silently deletable.
const deletionLocked = ref(true);
const lockLoading = ref(false);
const purgeEmails = ref(false);
const deleteConfirmInput = ref("");
const deleteLoading = ref(false);
const deleteError = useLocalizedMessage();

watch(
	mailbox,
	(m) => {
		deletionLocked.value = m?.settings?.deletionLocked !== false;
	},
	{ immediate: true },
);

const toggleDeletionLock = async () => {
	if (!mailbox.value) return;
	const next = !deletionLocked.value;
	if (!next && !confirm(t("settings.deletionLockConfirmUnlock"))) return;

	lockLoading.value = true;
	deleteError.value = "";
	try {
		await mailboxStore.updateMailbox(route.params.mailboxId as string, {
			deletionLocked: next,
		});
		deletionLocked.value = next;
	} catch (e) {
		deleteError.value = saveFailed(e);
	} finally {
		lockLoading.value = false;
	}
};

const deleteMailbox = async () => {
	if (!mailbox.value) return;
	if (deleteConfirmInput.value.trim() !== mailbox.value.email) return;
	if (
		!confirm(
			purgeEmails.value
				? t("settings.deleteMailboxConfirmPurge")
				: t("settings.deleteMailboxConfirm"),
		)
	) {
		return;
	}

	deleteLoading.value = true;
	deleteError.value = "";
	try {
		await mailboxStore.deleteMailbox(
			route.params.mailboxId as string,
			purgeEmails.value,
		);
		router.push({ name: "Home" });
	} catch (e: any) {
		const fromApi = e.response?.data?.error;
		// Through the catalogue, not as the server's English. Refused for the
		// lock -- which the screen hides the button for, so a lock turned on
		// meanwhile -- says what to do about it.
		deleteError.value =
			e.response?.status === 423
				? () => t("settings.deleteMailboxLockedHint")
				: () => translateApiError(fromApi, t("settings.deleteMailboxFailed"));
	} finally {
		deleteLoading.value = false;
	}
};

const removeApiKey = async () => {
	if (!mailbox.value) return;
	if (!confirm(t("settings.spamFilterConfirmRemove"))) return;
	spamFilterLoading.value = true;
	spamFilterMessage.value = "";
	spamFilterError.value = "";
	// The refusal belonged to the key being removed.
	keyCheckFailure.value = null;
	keyCheckDetail.value = null;
	try {
		await mailboxStore.updateMailbox(route.params.mailboxId as string, {
			spamFilter: {
				...mailbox.value.settings?.spamFilter,
				claudeApiKey: "",
			},
		});
		claudeApiKeyInput.value = "";
	} catch (e) {
		spamFilterError.value = saveFailed(e);
	} finally {
		spamFilterLoading.value = false;
	}
};
</script>
