import type { Translate } from './config'
import { useConfig } from './config'
import { getConceptFilters } from '@data-fair/lib-vue/concept-filters.js'
import reactiveSearchParams from '@data-fair/lib-vue/reactive-search-params-global.js'
import { useFetch } from '@data-fair/lib-vue/fetch'
import { ref, computed, watch, toRaw } from 'vue'
import { useDebounce } from '@vueuse/core'
import chroma from 'chroma-js'
import { useUiNotif } from '@data-fair/lib-vue/ui-notif.js'
import { parseOpeningHours } from '@/utils/opening-hours'
import { occurrenceKey, parseExceptions, findException } from '@/utils/recurrence'
import { getLocaleDayjs } from '@data-fair/lib-vue/locale-dayjs.js'
import { filters2params } from '@data-fair/lib-utils/filters'

function normalizeFilters (filters: any[]) {
  return filters.map(f => {
    if (!f) return f
    if (typeof f.field === 'string') return { ...f, field: { key: f.field } }
    return f
  })
}

export const timestamp = ref(new Date().getTime())

export function useCalendarData (t: Translate) {
  const { config, color, dataset: mainDataset, startDateField, endDateField, dateField, labelField, openingHoursField, exceptionsField, layout, startDateType, endDateType, notFoundDatasetUrl } = useConfig()
  const { dayjs } = getLocaleDayjs()
  const { sendUiNotif } = useUiNotif()

  const { data: categoriesData, error: categoriesError } = useFetch(
    computed(() => color.value?.type === 'multicolor' && color.value?.field
      ? `${mainDataset.value?.href}/values/${color.value.field}?size=100`
      : null
    ),
    {
      query: computed(() => layout.value !== 'simple'
        ? { t: timestamp.value }
        : { finalizedAt: mainDataset.value?.finalizedAt }
      ),
      notifError: false
    }
  )

  const colorPalette = computed(() => {
    if (color.value?.type !== 'multicolor') return null
    const palette: Record<string, string> = {}
    if (!color.value?.colors) return null
    const colors = color.value.colors

    if (colors.type === 'palette') {
      const categories = (categoriesData.value as unknown as string[]) || []
      const nbColors = Math.max(categories.length, 12)
      const cPalette = chroma.scale(colors.name).mode('lch').colors(nbColors)
      categories.forEach((cat, i) => {
        palette[cat] = cPalette[(i + (colors.offset ?? 0)) % nbColors]
      })
    } else {
      colors.categories.forEach((cat: { value: string; color?: string }) => {
        palette[cat.value] = `${cat.color}`
      })
    }
    return palette
  })
  watch(categoriesError, (e) => {
    if (e?.status === 404) notFoundDatasetUrl.value = mainDataset.value?.href
    else if (e) sendUiNotif({ type: 'error', msg: t('errors.colorsLoadError'), error: e })
  })

  const eventsQueryRaw = computed(() => {
    if (!reactiveSearchParams.start || !reactiveSearchParams.end) return {}
    const params: Record<string, unknown> = {
      ...getConceptFilters(reactiveSearchParams, mainDataset.value?.id),
      _c_date_match: decodeURIComponent(reactiveSearchParams.start) + ',' + decodeURIComponent(reactiveSearchParams.end),
      size: 1000,
      select: '_id,' + labelField.value
    }
    if (layout.value !== 'simple') params.t = timestamp.value
    else params.finalizedAt = mainDataset.value?.finalizedAt
    const staticFilters = config.value.staticFilters
    if (staticFilters?.length) {
      Object.assign(params, filters2params(normalizeFilters(staticFilters)))
    }
    if (color.value?.type === 'multicolor') params.select += ',' + color.value.field
    if (startDateField.value && endDateField.value) params.select += ',' + startDateField.value + ',' + endDateField.value
    else if (startDateField.value) params.select += ',' + startDateField.value
    else if (dateField.value) params.select += ',' + dateField.value
    if (openingHoursField.value) params.select += ',' + openingHoursField.value
    if (exceptionsField.value) params.select += ',' + exceptionsField.value
    return params
  })

  const eventsQuery = useDebounce(eventsQueryRaw, 300)

  const { data: eventsData, error: eventsError, loading } = useFetch(
    // no range yet (planning view opened first): nothing to fetch, and the opening hours
    // expansion below needs start/end
    computed(() => mainDataset.value?.href && reactiveSearchParams.start && reactiveSearchParams.end ? `${mainDataset.value.href}/lines` : null),
    { query: eventsQuery, notifError: false }
  )

  const events = computed(() => {
    if (!eventsData.value) return []
    const response = eventsData.value as { results: Record<string, unknown>[] }

    if (!labelField.value) return []

    const result = ([] as Record<string, unknown>[]).concat(...response.results.map(event => {
      const baseEvent : { editable: boolean, id: string, originalId: string, title: string, colorFieldValue: string | false, openingHours?: string } = {
        editable: layout.value === 'admin',
        id: event._id as string,
        originalId: event._id as string,
        title: event[labelField.value!] as string,
        colorFieldValue: color.value?.type === 'multicolor' && event[color.value?.field] as string | false,
      }

      if (openingHoursField.value && event[openingHoursField.value]) {
        baseEvent.openingHours = event[openingHoursField.value] as string
        const openingHours = parseOpeningHours(baseEvent.openingHours)

        if (!startDateField.value || !endDateField.value) return []
        let start = dayjs(reactiveSearchParams.start.localeCompare(event[startDateField.value] as string) > 0 ? reactiveSearchParams.start : event[startDateField.value] as string)
        const end = dayjs(reactiveSearchParams.end.localeCompare(event[endDateField.value] as string) < 0 ? reactiveSearchParams.end : event[endDateField.value] as string)
        if (!start.isValid() || !end.isValid()) return []
        const evts = []
        const exceptions = exceptionsField.value ? parseExceptions(event[exceptionsField.value]) : []
        const generated = new Set<string>()
        const rangeStart = dayjs(reactiveSearchParams.start)
        const rangeEnd = dayjs(reactiveSearchParams.end)

        while (!start.isAfter(end)) {
          for (const hour of openingHours[start.day()] ?? []) {
            const slotStart = start.hour(hour.from[0]).minute(hour.from[1])
            const slotEnd = start.hour(hour.to[0]).minute(hour.to[1])
            const key = occurrenceKey(slotStart)
            const exception = findException(exceptions, key)
            if (exception?.cancelled) continue
            const values = exception?.values ?? {}
            const colorField = color.value?.type === 'multicolor' ? color.value.field : undefined
            const title = (labelField.value && values[labelField.value] != null ? values[labelField.value] : baseEvent.title) as string
            const colorFieldValue = colorField && values[colorField] !== undefined
              ? values[colorField] as string | false
              : baseEvent.colorFieldValue
            generated.add(key)
            evts.push({
              ...baseEvent,
              title,
              colorFieldValue,
              id: slotStart.toISOString() + baseEvent.id,
              start: (values[startDateField.value] ?? slotStart.toISOString()) as string,
              end: (values[endDateField.value] ?? slotEnd.toISOString()) as string,
              recurrenceStart: key,
              recurrenceEnd: occurrenceKey(slotEnd),
              allDay: false
            })
          }
          start = start.add(1, 'day').startOf('day')
        }

        // an occurrence moved into the period from outside it is not generated by the loop
        for (const exception of exceptions) {
          if (exception.cancelled || !exception.values || generated.has(exception.occurrence)) continue
          const movedStartStr = exception.values[startDateField.value] as string | undefined
          if (!movedStartStr) continue
          const movedStart = dayjs(movedStartStr)
          if (!movedStart.isValid() || movedStart.isBefore(rangeStart) || movedStart.isAfter(rangeEnd)) continue

          const original = dayjs(exception.occurrence)
          const slot = (openingHours[original.day()] ?? []).find(
            s => s.from[0] === original.hour() && s.from[1] === original.minute()
          )
          const movedEnd = exception.values[endDateField.value] as string | undefined
          const fallbackEnd = slot ? original.hour(slot.to[0]).minute(slot.to[1]) : movedStart
          const colorField = color.value?.type === 'multicolor' ? color.value.field : undefined
          const values = exception.values
          const title = (labelField.value && values[labelField.value] != null ? values[labelField.value] : baseEvent.title) as string
          const colorFieldValue = colorField && values[colorField] !== undefined
            ? values[colorField] as string | false
            : baseEvent.colorFieldValue
          evts.push({
            ...baseEvent,
            title,
            colorFieldValue,
            id: exception.occurrence + baseEvent.id,
            start: movedStartStr,
            end: movedEnd ?? fallbackEnd.toISOString(),
            recurrenceStart: exception.occurrence,
            recurrenceEnd: slot ? occurrenceKey(original.hour(slot.to[0]).minute(slot.to[1])) : undefined,
            allDay: false
          })
        }
        return evts
      } else {
        const startKey = (startDateField.value || dateField.value) as string
        const endKey = endDateField.value as string
        const startValue = startKey ? event[startKey] as string | undefined : undefined
        const endValue = endKey ? event[endKey] as string | undefined : undefined
        const effectiveStart = startValue || endValue
        const effectiveHasStartAndEnd = !!(startValue && endValue && startDateField.value && endDateField.value)
        return [{
          ...baseEvent,
          start: effectiveStart,
          end: effectiveHasStartAndEnd ? (endDateType.value !== 'date-time' ? dayjs(endValue!).add(1, 'day').format('YYYY-MM-DD') : endValue) : undefined,
          allDay: !effectiveHasStartAndEnd || (startDateType.value === 'date' && endDateType.value === 'date') || (new Date(endValue!).getTime() - new Date(startValue!).getTime() > 2 * 24 * 60 * 60 * 1000)
        }]
      }
    }))
    return result
  })
  watch(eventsError, (e) => {
    if (e?.status === 404) notFoundDatasetUrl.value = mainDataset.value?.href
    else if (e) sendUiNotif({ type: 'error', msg: t('errors.eventsLoadError'), error: e })
  })

  // also loading while the debounced query catches up, the previous period stays shown meanwhile
  const loadingEvents = computed(() => loading.value || toRaw(eventsQuery.value) !== eventsQueryRaw.value)

  return { events, colorPalette, loading: loadingEvents }
}
