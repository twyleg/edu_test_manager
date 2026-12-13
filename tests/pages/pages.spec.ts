import { test, expect } from '@playwright/test';

test('version selector lists previews and navigates to the selected build', async ({ page }) => {
  await page.route('**/edu_test_manager/versions.json', (route) =>
    route.fulfill({
      json: {
        versions: [
          { label: 'Stable', basePath: '/edu_test_manager/' },
          { label: 'PR #7 — Preview', basePath: '/edu_test_manager/previews/pr-7/' },
        ],
      },
    }),
  );
  await page.goto('./?example=1#section');
  const selector = page.getByLabel('Application version');
  await expect(selector).toHaveValue('/edu_test_manager/');
  await selector.selectOption('/edu_test_manager/previews/pr-7/');
  await expect(page).toHaveURL(/\/previews\/pr-7\/\?example=1#section$/);
});
