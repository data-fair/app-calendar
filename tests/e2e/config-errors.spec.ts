// What keeps the calendar from rendering: it is replaced by the shared error state, and
// the message is reported to data-fair (POST href/error).
import type { Page } from './fixtures'
import { test, expect, setupMocks, buildApplication, gotoApp, openApp, collectReports, trackCapture, datasets, jepConfig } from './fixtures'

async function expectError (page: Page, reports: string[], captured: () => Promise<boolean>, title: string, text: string) {
  await expect(page.locator('.v-empty-state__headline')).toHaveText(title)
  await expect(page.locator('.v-empty-state__text')).toHaveText(text)
  await expect(page.getByRole('button', { name: 'Suivant' })).toHaveCount(0)
  await expect.poll(() => reports).toEqual([`${title}. ${text}`])
  await expect.poll(captured).toBe(true)
}

for (const [name, configuration] of [['no configuration', undefined], ['no dataset', { datasets: [] }]] as const) {
  test(name, async ({ page }) => {
    const reports = collectReports(page)
    const captured = await trackCapture(page)
    await setupMocks(page, buildApplication(configuration as Record<string, unknown>))
    await gotoApp(page)
    await expectError(page, reports, captured, 'Configuration incomplète', 'Veuillez sélectionner une source de données')
  })
}

const missingColumns: Array<[string, Record<string, unknown>, string]> = [
  ['the label', { labelField: { key: 'nom', label: 'Nom' } }, 'Nom'],
  ['the colors', { color: { type: 'multicolor', field: 'theme', colors: { type: 'palette', name: 'Accent' } } }, 'theme'],
  ['a predefined filter', { staticFilters: [{ type: 'in', field: 'region', values: ['Bretagne'] }] }, 'region']
]
for (const [usage, config, label] of missingColumns) {
  test(`a column the dataset no longer has, used by ${usage}`, async ({ page }) => {
    const reports = collectReports(page)
    const captured = await trackCapture(page)
    await openApp(page, { config: { ...jepConfig, ...config, datasets: [datasets.jep] } })
    await expectError(page, reports, captured, "Cette visualisation ne peut pas s'afficher", `La colonne « ${label} » est introuvable dans le jeu de données.`)
  })
}

test('a missing additional column does not block the calendar', async ({ page }) => {
  const reports = collectReports(page)
  await openApp(page, { config: { ...jepConfig, additionalFields: ['region'], datasets: [datasets.jep] } })
  await expect(page.getByText('Visite du musée')).toBeVisible()
  expect(reports).toEqual([])
})

test.describe(() => {
  test.use({ expectedConsole: ['status of 404'] })

  for (const view of ['month', 'planning']) {
    test(`a deleted dataset, in the ${view} view`, async ({ page }) => {
      const reports = collectReports(page)
      const captured = await trackCapture(page)
      await openApp(page, { lines: { status: 404 }, query: `?view=${view}` })
      await expectError(page, reports, captured, "Cette visualisation ne peut pas s'afficher", 'Le jeu de données de cette visualisation est introuvable.')
      await expect(page.locator('.v-snackbar')).toHaveCount(0)
    })
  }
})
