import { expect, test } from '@playwright/test';
import { flyRun, goOnline, openGame, waitForScene } from './helpers';

// The other tests answer requests themselves, which the offline cache would get in the way of.
test.use({ serviceWorkers: 'allow' });

test('after one visit the game opens and plays without any connection', async ({ page, context }) => {
  await openGame(page);
  await goOnline(page);
  const cached = () => page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    return (await (await caches.open('scr-files')).keys()).map(({ url }) => new URL(url).pathname);
  });
  await expect.poll(async () => (await cached()).filter((file) => /PhaserGame|asteroid|\.css$/.test(file)).length).toBeGreaterThanOrEqual(3);
  expect((await cached()).filter((file) => /WalletLayer|WithdrawForm|AdminApp/.test(file))).toEqual([]);

  await context.setOffline(true);
  await page.reload();
  await waitForScene(page);
  await flyRun(page);
  await expect(page.getByText(/Saved on this device/)).toBeVisible();
});