import { expect, test } from '@playwright/test';
import type { MainScene } from '../apps/frontend/src/game/scenes/MainScene';
import { finishRun, goOnline, openGame, playFor, startQuietRun, state } from './helpers';

test('a run starts, the ship steers, and the HUD follows', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  const shipX = () => page.evaluate(() => (window.__scr.game.scene.getScene('MainScene') as MainScene).ship.x);

  const start = await shipX();
  await page.keyboard.down('ArrowLeft');
  await playFor(page, 400);
  await page.keyboard.up('ArrowLeft');
  const left = await shipX();
  expect(left).toBeLessThan(start - 50);

  await page.keyboard.down('d');
  await playFor(page, 400);
  await page.keyboard.up('d');
  expect(await shipX()).toBeGreaterThan(left + 50);

  await playFor(page, 1200);
  await expect(page.locator('.hud-dashboard-center')).toContainText(/[1-9]\d*m/);
  await expect(page.getByText('/100 EU')).toBeVisible();
});

test('cargo gives credits and score, and twice the credits with the multiplier', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  const [plain, doubled] = await page.evaluate(() => {
    const scene = window.__scr.game.scene.getScene('MainScene') as MainScene;
    const { store } = window.__scr;
    // Through the real overlap: put a crate on the ship and let the physics step find it.
    const grab = () =>
      new Promise<number>((resolve) => {
        const before = store.getState().cargoCollected;
        scene.spawnCargo(0);
        const crate = scene.cargoGroup.getChildren().at(-1) as Phaser.Physics.Arcade.Sprite;
        const worth: number = crate.getData('score');
        const coins = store.getState().coinsCollected;
        crate.setPosition(scene.ship.x, scene.ship.y);
        const timer = setInterval(() => {
          if (store.getState().cargoCollected === before) return;
          clearInterval(timer);
          resolve((store.getState().coinsCollected - coins) / worth);
        }, 10);
      });
    return grab().then(async (first) => {
      scene.powerUpEnds.set('Double Score', scene.elapsedMs + 5000);
      return [first, await grab()];
    });
  });
  expect(plain).toBe(1);
  expect(doubled).toBe(2);
});

test('the ship can be hurt again after a shield has ended', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  const hit = () =>
    page.evaluate(() => {
      const scene = window.__scr.game.scene.getScene('MainScene') as MainScene;
      const rock = scene.obstacles.create(scene.ship.x, scene.ship.y, 'asteroid') as Phaser.Physics.Arcade.Sprite;
      rock.setData({ kind: 'Asteroid', damage: 25 });
      scene.hitObstacle(rock);
      return window.__scr.store.getState().health;
    });

  // The order matters: a shield picked up right after a hit used to make the ship invincible for good.
  expect(await hit()).toBe(75);
  await page.evaluate(() => {
    const scene = window.__scr.game.scene.getScene('MainScene') as MainScene;
    scene.powerUpEnds.set('Shield', scene.elapsedMs + 1500);
  });
  await playFor(page, 1200);
  expect(await hit()).toBe(75); // the shield holds
  await playFor(page, 500);
  expect(await hit()).toBe(50);
  expect(await hit()).toBe(50); // a short grace period after each hit
  await playFor(page, 1100);
  expect(await hit()).toBe(25);
});

test('hitboxes sit in the middle of what you see', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  const offsets = await page.evaluate(async () => {
    const scene = window.__scr.game.scene.getScene('MainScene') as MainScene;
    const nextFrame = () => new Promise((done) => scene.events.once('postupdate', done));
    for (let i = 0; i < 12; i += 1) {
      scene.spawnCargo(100 + i * 60);
      scene.spawnPowerUp(100 + i * 60);
    }
    Reflect.get(scene, 'spawnFuel').call(scene, 300);
    Reflect.get(scene, 'spawnObstacle').call(scene, 500, 0);
    await nextFrame();
    await nextFrame();
    const sprites = [scene.ship, ...[scene.cargoGroup, scene.powerUps, scene.fuelTanks, scene.obstacles].flatMap((group) => group.getChildren())];
    return (sprites as Phaser.Physics.Arcade.Sprite[]).map((sprite) => {
      const body = sprite.body as Phaser.Physics.Arcade.Body;
      return Math.hypot(body.center.x - sprite.x, body.center.y - sprite.y);
    });
  });
  expect(offsets.length).toBeGreaterThan(20);
  // Up to one frame of movement is fine; the old boxes were about 20 px off.
  expect(Math.max(...offsets)).toBeLessThan(12);
});

test('pausing stops the clock', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  await playFor(page, 500);
  await page.keyboard.press('p');
  await expect(page.getByRole('heading', { name: 'Paused' })).toBeVisible();
  const elapsed = () => page.evaluate(() => (window.__scr.game.scene.getScene('MainScene') as MainScene).elapsedMs);
  const before = await elapsed();
  await page.waitForTimeout(1500);
  expect(await elapsed()).toBe(before);
  await page.getByRole('main').getByRole('button', { name: 'Resume' }).click();
  await playFor(page, 100);
  expect(await elapsed()).toBeLessThan(before + 1200);
});

test('holding Space pauses once, and Escape resumes', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  await page.keyboard.down('Space');
  for (let i = 0; i < 4; i += 1) await page.keyboard.down('Space'); // key repeat
  await page.keyboard.up('Space');
  await expect.poll(() => state(page, (s) => s.gameState)).toBe('PAUSED');
  await page.keyboard.press('Escape');
  await expect.poll(() => state(page, (s) => s.gameState)).toBe('PLAYING');
});

test('leaving the tab pauses the run', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => state(page, (s) => s.gameState)).toBe('PAUSED');
});

test('the name box takes spaces and the letter P, also during a run', async ({ page }) => {
  await openGame(page);
  await goOnline(page);
  await startQuietRun(page);
  await page.locator('.pilot-name').click();
  await expect.poll(() => state(page, (s) => s.gameState)).toBe('PAUSED');

  const name = `Pip ${Date.now().toString(36)}`;
  const input = page.getByRole('textbox', { name: 'Pilot name' });
  await input.press('Control+a');
  await input.pressSequentially(name);
  await expect(input).toHaveValue(name);
  expect(await state(page, (s) => s.gameState)).toBe('PAUSED');

  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.locator('.pilot-name')).toHaveText(name);
});

test('the ship is back to normal after a crash, in the menu and in the next run', async ({ page }) => {
  await openGame(page);
  const ship = () =>
    page.evaluate(() => {
      const scene = window.__scr.game.scene.getScene('MainScene') as MainScene;
      return { width: Math.round(scene.ship.displayWidth), alpha: scene.ship.alpha, rocks: scene.obstacles.getLength() };
    });
  const fresh = await ship();
  await startQuietRun(page);
  await page.evaluate(() => {
    const scene = window.__scr.game.scene.getScene('MainScene') as MainScene;
    scene.obstacles.create(50, 50, 'asteroid');
  });
  await finishRun(page);
  await page.waitForTimeout(400);
  expect((await ship()).alpha).toBe(0);

  await page.getByRole('button', { name: 'Return to menu' }).click();
  await expect.poll(ship).toEqual(fresh);

  await page.getByRole('button', { name: 'Start engine' }).click();
  await playFor(page, 100);
  expect((await ship()).width).toBe(fresh.width);
});

test('the ship stays on screen when the window changes size', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  await page.setViewportSize({ width: 800, height: 450 });
  const shipIsVisible = () =>
    page.evaluate(() => {
      const { ship } = window.__scr.game.scene.getScene('MainScene') as MainScene;
      return ship.x > 0 && ship.x < innerWidth && ship.y > 0 && ship.y < innerHeight;
    });
  await expect.poll(shipIsVisible).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(() => page.evaluate(() => (window.__scr.game.scene.getScene('MainScene') as MainScene).ship.y)).toBe(700);
});

test('real play: hazards end the run and the report adds up', async ({ page }) => {
  await openGame(page);
  await page.getByRole('button', { name: 'Start engine' }).click();
  // Rocks fall for real here. One credit of hull left makes the first hit the last.
  await page.waitForFunction(() => (window.__scr.game.scene.getScene('MainScene') as MainScene).isPlaying);
  await page.evaluate(() => {
    window.__scr.store.setState({ health: 1 });
    const scene = window.__scr.game.scene.getScene('MainScene') as MainScene;
    scene.events.on('postupdate', () => {
      const rock = scene.obstacles.getChildren()[0] as Phaser.Physics.Arcade.Sprite | undefined;
      if (rock && scene.elapsedMs > 2500) scene.ship.x = rock.x;
    });
  });
  await expect(page.getByRole('heading', { name: 'Critical failure' })).toBeVisible({ timeout: 30_000 });
  const run = await state(page, (s) => s.lastRun);
  expect(run?.score).toBe(run!.distance + run!.coins * 10 + run!.cargoCollected * 25 + run!.timeSurvived);
  await expect(page.locator('.run-summary-grid')).toContainText(String(run!.score));
});
