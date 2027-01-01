import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { MainScene } from '../apps/frontend/src/game/scenes/MainScene';
import { crash, elapsed, flyRun, goOnline, openGame, playFor, put, startQuietRun, startRun, state, test } from './helpers';

test('a run starts, the ship steers, and the HUD follows', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  const shipX = () => page.evaluate(() => (window.__scr.game.scene.getScene('MainScene') as MainScene).sim!.shipX);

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

test('pickups and hits show in the HUD', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  await put(page, 'Data cache');
  await expect(page.locator('.hud-dashboard-center')).toContainText('30');
  await put(page, 'Shield');
  await expect(page.locator('.powerup-pill')).toContainText('Shield');
  await expect(page.getByText('100/100 HP')).toBeVisible();
  await playFor(page, 9100);
  await expect(page.locator('.powerup-pill')).toBeHidden();
  await put(page, 'Asteroid');
  await expect(page.getByText('75/100 HP')).toBeVisible();
});

test('things are drawn where the rules say they are', async ({ page }) => {
  await openGame(page);
  await startRun(page);
  await playFor(page, 6000);
  const offsets = await page.evaluate(() => {
    const scene = window.__scr.game.scene.getScene('MainScene') as MainScene;
    return new Promise<number[]>((done) => {
      const check = () => {
        const { sim } = scene;
        if (!sim?.entities.length) return;
        scene.events.off('postupdate', check);
        const drawn = (Reflect.get(scene, 'items') as Phaser.GameObjects.Image[]).filter((item) => item.visible);
        done([
          Math.abs(scene.ship.x - sim.shipX), Math.abs(drawn.length - sim.entities.length) * 1000,
          ...sim.entities.map((entity, i) => Math.hypot(drawn[i].x - entity.x, drawn[i].y - entity.y)),
        ]);
      };
      scene.events.on('postupdate', check);
    });
  });
  // The picture is at most one tick behind: 1/60 s at no more than 16 px per tick.
  expect(Math.max(...offsets)).toBeLessThan(17);
});

/** Counts the graphics programs that the game builds, without those of the hangar. */
async function countPrograms(page: Page) {
  await page.addInitScript(() => {
    for (const { prototype } of [WebGLRenderingContext, WebGL2RenderingContext]) {
      const { linkProgram } = prototype;
      prototype.linkProgram = function link(program) {
        const inDock = this.canvas instanceof HTMLCanvasElement && this.canvas.closest('.dock');
        if (!inDock) Reflect.set(window, 'programs', (Reflect.get(window, 'programs') ?? 0) + 1);
        linkProgram.call(this, program);
      };
    }
  });
  return () => page.evaluate(() => Reflect.get(window, 'programs') as number);
}

test('a slow device builds its graphics programs behind the menu, too', async ({ page }) => {
  const programs = await countPrograms(page);
  // Every picture seems to take 400 ms longer than it does.
  await page.addInitScript(() => {
    const next = window.requestAnimationFrame.bind(window);
    let late = 0;
    window.requestAnimationFrame = (draw) => next((time) => draw(time + (late += 400)));
  });
  await openGame(page);
  await expect.poll(programs).toBeGreaterThan(1);
});

test('a run needs no new graphics programs, which would stop it for a moment', async ({ page }) => {
  const programs = await countPrograms(page);
  await openGame(page);
  await expect.poll(programs, 'they are built behind the menu').toBeGreaterThan(1);
  const before = await programs();
  await startQuietRun(page);
  for (const kind of ['Cargo', 'Data cache', 'Fuel', 'Magnet', 'Mine'] as const) await put(page, kind);
  await put(page, 'Asteroid', -300, -300);
  await put(page, 'Debris', 300, -300);
  await playFor(page, 300);
  expect(await programs()).toBe(before);
});

test('a fast screen shows the same movement, only smoother', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  // The launch out of the hangar has to be over, or the hangar moves the ship.
  await playFor(page, 1500);
  const seen = await page.evaluate(() => {
    const scene = window.__scr.game.scene.getScene('MainScene') as MainScene;
    const camera = scene.cameras.main;
    /** How many different places there are in `pictures` pictures of one length. */
    const places = (pictures: number, ms: number, draw: (ms: number) => unknown) => {
      const found = new Set();
      for (let i = 0; i < pictures; i += 1) found.add(draw(ms));
      return found.size;
    };
    const shake = (ms: number) => {
      camera.shakeEffect.update(0, ms);
      return Reflect.get(camera.shakeEffect, '_offsetX');
    };
    // Back to the start of the run, where the ship comes up from below.
    scene.sim!.tick = 0;
    Reflect.set(scene, 'fromHangar', false);
    const arriving = places(24, 1000 / 360, (ms) => {
      scene.update(0, ms);
      return scene.ship.y;
    });
    camera.shake(5000, 0.02, true);
    const at60 = places(60, 1000 / 60, shake);
    camera.shake(5000, 0.02, true);
    return { arriving, at60, at360: places(360, 1000 / 360, shake) };
  });
  expect(seen.arriving, 'a new place in every picture').toBeGreaterThan(20);
  expect(seen.at60).toBeGreaterThan(55);
  expect(seen.at360, 'the shake is not faster').toBeLessThan(65);
});

test('pausing stops the clock', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  await playFor(page, 500);
  await page.keyboard.press('p');
  await expect(page.getByRole('heading', { name: 'Paused' })).toBeVisible();
  const before = await elapsed(page);
  await page.waitForTimeout(1500);
  expect(await elapsed(page)).toBe(before);
  const resumed = Date.now();
  await page.getByRole('main').getByRole('button', { name: 'Resume' }).click();
  await playFor(page, 100);
  // The pause itself would add 1500 ms.
  const played = (await elapsed(page)) - before;
  expect(played).toBeLessThan(Date.now() - resumed + 500);
});

test('holding Space or Escape counts once, and does not press the button that was clicked last', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  const now = () => state(page, ({ gameState, soundEnabled }) => ({ gameState, soundEnabled }));
  const hold = async (key: string) => {
    await page.keyboard.down(key);
    for (let i = 0; i < 3; i += 1) {
      await page.waitForTimeout(50);
      await page.keyboard.down(key); // key repeat
    }
    await page.keyboard.up(key);
  };
  await page.getByRole('button', { name: 'Sound off' }).click();
  await hold('Space');
  expect(await now()).toEqual({ gameState: 'PAUSED', soundEnabled: false });
  await hold('Escape');
  expect(await now()).toEqual({ gameState: 'PLAYING', soundEnabled: false });
});

test('on the pause screen, Space presses the focused button and nothing else', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  await page.keyboard.press('KeyP');
  await page.getByRole('button', { name: 'Sound off' }).focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Sound on' })).toBeVisible();
  expect(await state(page, (s) => s.gameState)).toBe('PAUSED');
});

test('a pause holds when more keys follow in the same frame', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  await page.evaluate(() => {
    for (const [type, key, keyCode] of [['keydown', ' ', 32], ['keyup', ' ', 32], ['keydown', 'ArrowLeft', 37]] as const) {
      const event = new KeyboardEvent(type, { key, bubbles: true, cancelable: true });
      document.body.dispatchEvent(Object.defineProperty(event, 'keyCode', { value: keyCode }));
    }
  });
  expect(await state(page, (s) => s.gameState)).toBe('PAUSED');
});

test('the page gets its keys back in the moment a run is paused', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  // In one go, so the game cannot draw a frame in between.
  const swallowed = await page.evaluate(() => {
    const arrow = () => {
      const event = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
      document.body.dispatchEvent(Object.defineProperty(event, 'keyCode', { value: 40 }));
      return event.defaultPrevented;
    };
    const { setGameState } = window.__scr.store.getState();
    const playing = arrow();
    setGameState('PAUSED');
    const paused = arrow();
    setGameState('PLAYING');
    return { playing, paused, playingAgain: arrow() };
  });
  expect(swallowed).toEqual({ playing: true, paused: false, playingAgain: true });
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

test('the name box takes spaces and the letter P, also after a run', async ({ page }) => {
  await openGame(page);
  await goOnline(page);
  await startQuietRun(page);
  // During a run the corner belongs to the display.
  await expect(page.locator('.pilot-name')).toBeHidden();
  await crash(page);
  await page.locator('.pilot-name').click();

  const name = `Pip ${Date.now().toString(36)}`;
  const input = page.getByRole('textbox', { name: 'Pilot name' });
  await input.press('Control+a');
  await input.pressSequentially(name);
  await expect(input).toHaveValue(name);
  expect(await state(page, (s) => s.gameState)).toBe('GAME_OVER');

  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.locator('.pilot-name')).toHaveText(name);
});

test('the ship is back to normal after a crash, in the menu and in the next run', async ({ page }) => {
  await openGame(page);
  const ship = () =>
    page.evaluate(() => {
      const scene = window.__scr.game.scene.getScene('MainScene') as MainScene;
      const items = Reflect.get(scene, 'items') as Phaser.GameObjects.Image[];
      return { width: Math.round(scene.ship.displayWidth), alpha: scene.ship.alpha, x: scene.ship.x, rocks: items.filter((item) => item.visible).length };
    });
  const fresh = await ship();
  await startQuietRun(page);
  await put(page, 'Asteroid', -300, -300);
  await crash(page);
  await expect.poll(ship).toMatchObject({ alpha: 0, rocks: 1 });

  await page.getByRole('button', { name: 'Return to menu' }).click();
  await expect.poll(ship).toEqual(fresh);

  await startRun(page);
  await playFor(page, 100);
  expect((await ship()).width).toBe(fresh.width);
});

test('a locked ship does not light up under the mouse, as if it could be picked', async ({ page }) => {
  await openGame(page);
  await page.getByRole('button', { name: 'Hangar' }).click();
  const locked = page.locator('.skin-card:disabled').first();
  const look = () => locked.evaluate((card) => {
    const { backgroundColor, color, transform } = getComputedStyle(card);
    return { backgroundColor, color, transform };
  });
  const before = await look();
  await locked.hover();
  await page.waitForTimeout(400);
  expect(await look()).toEqual(before);
});

test('a slow device plays at full speed, not in slow motion', async ({ page }) => {
  // About ten pictures a second.
  await page.addInitScript(() => {
    const next = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (draw) => window.setTimeout(() => next(draw), 90);
  });
  await openGame(page);
  await startQuietRun(page);
  const speed = await page.evaluate(async () => {
    const { sim } = window.__scr.game.scene.getScene('MainScene') as MainScene;
    const [began, flown] = [performance.now(), sim!.elapsedMs];
    await new Promise((done) => setTimeout(done, 2500));
    return (sim!.elapsedMs - flown) / (performance.now() - began);
  });
  // Frames of more than 200 ms may slow it down, and the computers of the tests have some.
  expect(speed).toBeGreaterThan(0.5);
  expect(speed).toBeLessThan(1.2);
});

test('a resize during a run shows the whole field, and the next run fits the window', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  /** The corners of the playing field and the ship, in window pixels. */
  const look = () =>
    page.evaluate(() => {
      const scene = window.__scr.game.scene.getScene('MainScene') as MainScene;
      const { zoom, midPoint } = scene.cameras.main;
      const { width, height } = scene.sim!.setup;
      const at = (x: number, y: number) => [Math.round((x - midPoint.x) * zoom + innerWidth / 2), Math.round((y - midPoint.y) * zoom + innerHeight / 2)];
      return { size: [width, height], corners: [at(0, 0), at(width, height)], ship: at(scene.ship.x, scene.ship.y) };
    });
  // It arrives from below.
  await expect.poll(look).toEqual({ size: [1280, 800], corners: [[0, 0], [1280, 800]], ship: [640, 700] });

  await page.setViewportSize({ width: 800, height: 450 });
  await expect.poll(look).toEqual({ size: [1280, 800], corners: [[40, 0], [760, 450]], ship: [400, 394] });

  await crash(page);
  await page.getByRole('button', { name: 'Play again' }).click();
  // A low window gets a field of the same shape that is high enough to play on.
  await expect.poll(look).toEqual({ size: [1138, 640], corners: [[0, 0], [800, 450]], ship: [400, 380] });

  // In the menu a larger window also gets a larger sky.
  await crash(page);
  await page.getByRole('button', { name: 'Return to menu' }).click();
  const stars = () => page.evaluate(() => Reflect.get(window.__scr.game.scene.getScene('MainScene'), 'stars') as number);
  await expect.poll(stars).toBeLessThan(200);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await expect.poll(stars).toBeGreaterThan(300);
});

test('a real run ends with a report that adds up', async ({ page }) => {
  await openGame(page);
  const run = await flyRun(page);
  expect(run.score).toBe(run.distance + run.coins * 10 + run.cargoCollected * 25 + run.timeSurvived);
  await expect(page.locator('.run-summary-grid')).toContainText(String(run.score));
  await expect(page.locator('.failure-reason')).toHaveText(/^Run ended: (hull at zero|out of fuel)/);
});

test('a mine that takes the last fuel is named as that, although the hull is fine', async ({ page }) => {
  await openGame(page);
  await startQuietRun(page);
  await page.evaluate(() => {
    (window.__scr.game.scene.getScene('MainScene') as MainScene).sim!.fuel = 40;
  });
  await put(page, 'Mine');
  await expect(page.locator('.failure-reason')).toHaveText('Run ended: out of fuel, a mine took the last of it.');
});
