import { test, expect, type Page } from '@playwright/test';
import { startOnlineServer } from './onlineServer';
import { waitForRiftide } from './trace';

function sample(page: Page) {
  return page.evaluate(() => {
    const api = window.__riftide!;
    const t = api.getTelemetry();
    const state = api.online!()!.getState();
    return {
      phase: t.phase, tick: t.tick, session: t.raidSession,
      actor: t.hero?.id, team: t.hero?.team, x: t.hero?.x, z: t.hero?.z,
      kit: Object.values(t.inventory?.wornItems ?? {}).map(it => it.uid).sort(),
      squad: state.squad.map(m => m.name).sort(),
      rejoining: state.rejoining, error: state.lastError, result: state.lastResultSummary,
      badge: document.querySelector('.net-badge')?.textContent,
      menu: document.querySelector('#pause-screen.show .pause-where')?.textContent,
    };
  });
}

test('SPEC-0021 AC-85 AC-86 AC-87 | a squad survives a raid and lobby interruption', async ({ browser }, info) => {
  test.setTimeout(180_000);
  const capture = Boolean(process.env.FEEL_CAPTURE);
  const srv = await startOnlineServer({ squads: 1, squadSize: 2 });
  const a = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, deviceScaleFactor: capture ? 0.75 : 0.45 });
  const b = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 0.32 });
  try {
    const alpha = await a.newPage();
    const bravo = await b.newPage();
    const errors: string[] = [];
    alpha.on('pageerror', e => errors.push(e.message));
    let cutRaid: () => Promise<void>;
    let cutLobby: () => Promise<void>;
    let hold = false;
    let block = false;
    let refused = 0;
    const frames: Array<() => void> = [];
    await alpha.routeWebSocket(/\/ws\/lobby/, socket => {
      const server = socket.connectToServer();
      cutLobby = async () => { await Promise.all([socket.close(), server.close()]); };
    });
    await alpha.routeWebSocket(/\/ws\/raid\//, socket => {
      if (block) {
        refused++;
        socket.onMessage(() => void socket.close());
        return;
      }
      const server = socket.connectToServer();
      cutRaid = async () => { await Promise.all([socket.close(), server.close()]); };
      server.onMessage(m => {
        if (hold) frames.push(() => socket.send(m));
        else socket.send(m);
      });
    });
    await Promise.all([alpha, bravo].map(async (p, i) => {
      await p.goto(srv.httpUrl + '/?trace=1' + (i ? '' : '&touch=1'));
      await waitForRiftide(p);
      await p.evaluate(([url, n]) => window.__riftide!.online!()!.connectLobby(url, n),
        [srv.lobbyUrl, i ? 'bravo' : 'alpha'] as const);
      await p.waitForFunction(() => window.__riftide!.online!()!.getState().status === 'connected');
    }));
    await alpha.evaluate(() => window.__riftide!.online!()!.invite('bravo'));
    await bravo.waitForFunction(() => window.__riftide!.online!()!.getState().invites.includes('alpha'));
    await bravo.evaluate(() => window.__riftide!.online!()!.acceptInvite('alpha'));
    for (const p of [alpha, bravo]) {
      await p.waitForFunction(() => window.__riftide!.online!()!.getState().squad.length === 2);
      await p.evaluate(() => window.__riftide!.online!()!.setReady(true, false, ''));
    }
    for (const p of [alpha, bravo]) {
      await p.waitForFunction(() => {
        const t = window.__riftide!.getTelemetry();
        return t.phase === 'playing' && t.hero && t.tick > 90;
      }, null, { timeout: 60_000 });
    }
    const before = await sample(alpha);
    const other = await sample(bravo);
    await alpha.keyboard.press('Escape');
    await alpha.locator('#pause-screen.show').waitFor();
    if (capture) await alpha.screenshot({ path: info.outputPath('menu.png') });
    const menu = await sample(alpha);
    const restart = await alpha.locator('#pause-restart-btn').isVisible();
    await alpha.keyboard.press('Escape');
    await alpha.locator('#pause-screen.show').waitFor({ state: 'hidden' });

    await cutRaid!();
    hold = true;
    await expect.poll(() => frames.length, { timeout: 12_000 }).toBeGreaterThan(2);
    await expect(alpha.locator('.net-badge[role="status"]')).toHaveText('Reconnecting…');
    await expect(alpha.locator('.hud-squad .squad-stat')).toHaveText(/^[1-9]\d* HP$/);
    const waiting = await sample(alpha);
    if (capture) await alpha.screenshot({ path: info.outputPath('reconnecting.png') });
    await alpha.keyboard.press('Escape');
    await alpha.locator('#pause-screen.show').waitFor({ timeout: 2000 });
    const during = await sample(alpha);
    if (capture) await alpha.screenshot({ path: info.outputPath('interrupted.png') });
    hold = false;
    for (const send of frames.splice(0)) send();
    const restored = () => alpha.waitForFunction(tick => {
      const t = window.__riftide!.getTelemetry();
      return t.phase === 'playing' && t.hero && t.tick > tick && !window.__riftide!.online!()!.getState().rejoining;
    }, before.tick + 10, { timeout: 18_000 });
    await restored();
    await expect(alpha.locator('#pause-screen.show #pause-where')).toHaveText(/Raid continues · (?!Reconnecting).+/);
    await expect(alpha.locator('.net-badge')).not.toContainText('Reconnecting');
    const joined = await sample(alpha);
    if (joined.menu) await alpha.keyboard.press('Escape');
    await alpha.locator('#pause-screen.show').waitFor({ state: 'hidden' });
    if (capture) await alpha.screenshot({ path: info.outputPath('resumed.png') });
    const ally = await sample(bravo);
    if (capture) console.log(JSON.stringify({ before, menu, waiting, during, joined, ally }));
    expect(menu.menu).toContain('Raid continues');
    expect(restart).toBe(false);
    expect(waiting.rejoining).toBe(true);
    expect(waiting.badge).toContain('Reconnecting');
    expect(waiting.kit).toEqual(before.kit);
    expect(waiting.actor).toBe(before.actor);
    expect(during.menu).toContain('Reconnecting');
    expect(joined.menu).toContain('Raid continues');
    expect(joined.session!.elapsedSec).toBeGreaterThanOrEqual(during.session!.elapsedSec);
    expect(before.kit.length).toBeGreaterThan(0);
    expect(joined).toMatchObject({ actor: before.actor, team: before.team, kit: before.kit, squad: before.squad });
    expect(ally.tick).toBeGreaterThan(other.tick);
    expect(ally.team).toBe(joined.team);
    await alpha.evaluate(() => window.__riftide!.scriptInput!({ moveX: 1 }));
    await expect.poll(async () => Math.abs((await sample(alpha)).x! - joined.x!), { timeout: 6000 }).toBeGreaterThan(0.25);
    await alpha.evaluate(() => window.__riftide!.scriptInput!(null));

    await Promise.all([cutLobby!(), cutRaid!()]);
    await alpha.waitForFunction(() => window.__riftide!.online!()!.getState().rejoining);
    await restored();
    await expect.poll(async () => (await sample(alpha)).squad).toEqual(before.squad);
    expect(await sample(alpha)).toMatchObject({ actor: before.actor, team: before.team, kit: before.kit });
    block = true;
    await cutRaid!();
    await expect.poll(() => refused, { timeout: 26_000 }).toBe(5);
    await expect(alpha.locator('.meta-notice-bar')).toBeVisible({ timeout: 8000 });
    await expect(alpha.locator('.meta-notice-bar')).toContainText('Raid connection lost');
    expect(refused).toBe(5);
    const failed = await sample(alpha);
    expect(failed.phase).toBe('pick');
    expect(errors).toEqual([]);
    expect(failed.result).toBe(before.result);
    expect(failed.error).toContain('lost');
    expect((await sample(bravo)).tick).toBeGreaterThan(ally.tick);
    if (capture) await alpha.screenshot({ path: info.outputPath('offline.png') });
  } finally {
    await Promise.all([a.close(), b.close()]);
    await srv.stop();
  }
});
