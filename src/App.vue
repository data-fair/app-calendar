<script setup lang="ts">
import { computed, defineAsyncComponent, watch } from 'vue'
import DfApplicationError from '@data-fair/lib-vuetify/application-error.vue'
import { useConfig } from '@/composables/config'

const { error, missingField, datasetUrl, notFoundDatasetUrl } = useConfig()

const datasetNotFound = computed(() => !!datasetUrl.value && notFoundDatasetUrl.value === datasetUrl.value)
const cannotRender = computed(() => !!error.value || !!missingField.value || datasetNotFound.value)

watch(cannotRender, (value) => {
  if (!value) return
  // Unblocks the capture service even when there is no calendar to show
  // (otherwise every capture waits for the full df:capture-delay).
  window.triggerCapture?.(false)
}, { immediate: true })

// embedded, the app lets its host paint the background
const embedded = window.self !== window.top

const Calendar = defineAsyncComponent(() => import('./components/Calendar.vue'))
const SnackBar = defineAsyncComponent(() => import('./components/SnackBar.vue'))
</script>

<template>
  <!-- fixed height app (df:overflow false): it fills its viewport and scrolls inside -->
  <v-app :class="{ 'bg-transparent': embedded }">
    <v-main class="h-screen overflow-hidden">
      <template v-if="!cannotRender">
        <calendar />
        <snack-bar />
      </template>
      <df-application-error
        v-else-if="error"
        kind="incompleteConfig"
        :detail="error"
      />
      <df-application-error
        v-else-if="missingField"
        kind="fieldNotFound"
        :field="missingField"
      />
      <df-application-error
        v-else
        kind="datasetNotFound"
      />
    </v-main>
  </v-app>
</template>
