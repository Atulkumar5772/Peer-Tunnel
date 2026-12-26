// @ts-check
const { test, expect } = require('@playwright/test');
const crypto = require('crypto');
const fs = require('fs');

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHARE_LINK = /\/r\/([0-9a-f-]{36})#([A-Za-z0-9_-]+)$/;
const CHUNK_SIZE = 64 * 1024;

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

test('streams a multi-chunk file between two browser tabs and verifies bytes end-to-end', async ({ browser, baseURL }, testInfo) => {
  const context = await browser.newContext();
  const sender = await context.newPage();
  const receiver = await context.newPage();

  // Use the plain Blob download fallback (Firefox/Safari path) so the test can capture the
  // download deterministically instead of opening a native "Save as" dialog.
  await receiver.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: undefined });
  });

  // 4 chunks + 1 byte: exercises chunk framing, counter-IV sequencing, hashing and byte accounting.
  const payload = crypto.randomBytes(3 * CHUNK_SIZE + 12_345);
  const sourcePath = testInfo.outputPath('sample-demo.bin');
  fs.writeFileSync(sourcePath, payload);

  await sender.goto('/');
  await expect(sender.locator('#sender-pick-view')).toBeVisible();
  await sender.setInputFiles('#file-input', sourcePath);

  await expect(sender.locator('#sender-active-view')).toBeVisible();
  await expect(sender.locator('#s-file-name')).toHaveText('sample-demo.bin');

  const shareLinkEl = sender.locator('#share-link');
  await expect(shareLinkEl).toContainText(SHARE_LINK);
  const link = (await shareLinkEl.textContent()).trim();
  const parsed = new URL(link);
  expect(parsed.origin).toBe(baseURL);
  const roomId = parsed.pathname.split('/').pop();
  expect(roomId).toMatch(UUID_V4);
  expect(parsed.pathname).toBe(`/r/${roomId}`);
  // 32 random bytes encoded as unpadded Base64URL = 43 characters.
  expect(parsed.hash).toMatch(/^#[A-Za-z0-9_-]{43}$/);

  // Receiver opens /r/<roomId>#<key>; the key must be scrubbed from URL + history immediately.
  await receiver.goto(link);
  await expect(receiver.locator('#receiver-view')).toBeVisible();
  expect(receiver.url()).toBe(`${baseURL}/r/${roomId}`);
  expect(await receiver.evaluate(() => window.location.hash)).toBe('');

  const acceptBtn = receiver.locator('#btn-accept-download');
  await expect(acceptBtn).toBeVisible();
  await expect(receiver.locator('#r-file-name')).toHaveText('sample-demo.bin');
  await expect(sender.locator('#s-tunnel-wire')).toHaveClass(/is-live/);

  const downloadPromise = receiver.waitForEvent('download');
  await acceptBtn.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('sample-demo.bin');

  const received = fs.readFileSync(await download.path());
  expect(received.length).toBe(payload.length);
  expect(sha256(received)).toBe(sha256(payload));

  await expect(receiver.locator('#r-complete-alert')).toBeVisible();
  await expect(receiver.locator('#r-status-tag')).toHaveText('Downloaded & Verified');
  await expect(sender.locator('#s-complete-alert')).toBeVisible();
  await expect(sender.locator('#s-status-tag')).toHaveText('Transfer Complete & Verified');
  await expect(sender.locator('#btn-sender-cancel')).toHaveText('📤 Send Another File');

  await context.close();
});

test('rejects a receiver link with an invalid decryption key and scrubs the hash', async ({ page, baseURL }) => {
  const roomId = crypto.randomUUID();
  await page.goto(`/r/${roomId}#not-a-valid-key`);

  await expect(page.locator('#receiver-view')).toBeVisible();
  await expect(page.locator('#r-status-tag')).toHaveText('Invalid or incomplete link');
  await expect(page.locator('#error-banner')).toBeVisible();
  await expect(page.locator('#error-title')).toHaveText('Invalid Link:');
  expect(page.url()).toBe(`${baseURL}/r/${roomId}`);
  await expect(page.locator('#btn-accept-download')).toBeHidden();
});

test('reports a clear error when the tunnel room does not exist', async ({ page }) => {
  const roomId = crypto.randomUUID();
  const wellFormedKey = 'A'.repeat(43); // 32 zero bytes, valid Base64URL shape
  await page.goto(`/r/${roomId}#${wellFormedKey}`);

  await expect(page.locator('#receiver-view')).toBeVisible();
  await expect(page.locator('#error-banner')).toBeVisible();
  await expect(page.locator('#error-title')).toHaveText('Tunnel Error:');
  await expect(page.locator('#r-status-tag')).toHaveText('Tunnel not found');
  await expect(page.locator('#error-msg')).toContainText(/does not exist|sender disconnected/i);
});
