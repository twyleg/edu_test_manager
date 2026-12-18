import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { mockGoogleUi } from './googleMock';

test('creates a rasterized exam and matching key from the template', async ({ page }) => {
  const template = await readFile('resources/TEMPLATE_Klausur.pdf');
  await mockGoogleUi(page, true);
  await page.route('https://www.googleapis.com/drive/v3/files/source-pdf**', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('fields') === 'size') {
      return route.fulfill({ json: { size: String(template.length) } });
    }
    return route.fulfill({ contentType: 'application/pdf', body: template });
  });
  await page.goto('/');
  await page.locator('#connect').click();
  await page.getByRole('tab', { name: 'Anonymize exams' }).click();
  await page.getByRole('button', { name: 'Choose PDF from Drive' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Drive exam.pdf' }).click();
  await dialog.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('button', { name: 'Create PDFs' }).click();
  await expect(page.getByText('QR markers found on pages 1.')).toBeVisible();
  const examDownload = page.waitForEvent('download');
  await page.getByText('Download anonymized PDF').click();
  const exam = await PDFDocument.load(await readFile(await (await examDownload).path()));
  expect(exam.getPageCount()).toBe(1);
  const keyDownload = page.waitForEvent('download');
  await page.getByText('Download matching file').click();
  const key = await PDFDocument.load(await readFile(await (await keyDownload).path()));
  expect(key.getPageCount()).toBe(1);
});

test('refuses to create output if the first page has no QR marker', async ({ page }) => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const blank = Buffer.from(await pdf.save());
  await mockGoogleUi(page, true);
  await page.route('https://www.googleapis.com/drive/v3/files/source-pdf**', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('fields') === 'size') {
      return route.fulfill({ json: { size: String(blank.length) } });
    }
    return route.fulfill({ contentType: 'application/pdf', body: blank });
  });
  await page.goto('/');
  await page.locator('#connect').click();
  await page.getByRole('tab', { name: 'Anonymize exams' }).click();
  await page.getByRole('button', { name: 'Choose PDF from Drive' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Drive exam.pdf' }).click();
  await dialog.getByRole('button', { name: 'Select', exact: true }).click();
  await page.getByRole('button', { name: 'Create PDFs' }).click();
  await expect(page.getByRole('alert')).toContainText('No QR marker found on page 1');
  await expect(page.getByText('Download anonymized PDF')).toHaveCount(0);
});
