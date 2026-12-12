// #23 and #81. Exercise the actual Market screen, ordered lobby messages and server saves.
import { expect, test, type Page } from '@playwright/test';
import { startOnlineServer } from './onlineServer';
import { waitForRiftide } from './trace';

const state = (page: Page) => page.evaluate(() => window.__riftide!.online!()!.getState());
const market = (page: Page) => page.locator('.meta-market-page');
const tab = (page: Page, id: string) => market(page).locator(`[data-tab="${id}"]`).click();
const confirm = (page: Page) => market(page).locator('.rc-ll__verb').click();

test('#23 #81: two players trade extracted gear and claim the item and taxed proceeds', async ({ browser }) => {
  const server = await startOnlineServer({ marketEncounter: true });
  const pages: Page[] = [];
  try {
    const enter = async (name: string) => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      pages.push(page);
      await page.goto(server.httpUrl + '/?trace=1');
      await waitForRiftide(page);
      await page.evaluate(([url, user]) => window.__riftide!.online!()!.connectLobby(url, user), [server.lobbyUrl, name]);
      await expect.poll(async () => (await state(page)).saveJson?.gold, { timeout: 15000 }).toBe(1000);
      return page;
    };
    const open = async (page: Page) => {
      await page.evaluate(() => window.__riftide!.openMetaTab!('market'));
      await expect.poll(async () => (await state(page)).marketJson?.mail).toEqual([]);
    };
    const seller = await enter('seller');
    const buyer = await enter('buyer');
    const gear = { id: 'arming_sword', uid: 4243, rarity: 5, perks: [3, 7, 0], mythic_passive_id: 2, dur: [2, 3] };
    expect((await state(seller)).saveJson?.stash).toContainEqual(expect.objectContaining(gear));
    await open(seller);
    await tab(seller, 'sell');
    await market(seller).locator('[data-row-id="stash:0"]').click();
    await market(seller).locator('input[data-input="price"]').fill('200');
    await confirm(seller);
    await expect.poll(async () => (await state(seller)).marketJson?.listings).toMatchObject([
      { own: true, price: 200, tax_bps: 1500 },
    ]);
    expect((await state(seller)).saveJson?.stash).not.toContainEqual(expect.objectContaining({ uid: gear.uid }));

    await open(buyer);
    await market(buyer).locator('[data-row-id^="listing-"]').click();
    await confirm(buyer);
    await expect.poll(async () => (await state(buyer)).marketJson?.mail).toMatchObject([
      { why: 'bought', item: gear.id, fir: false },
    ]);
    expect((await state(buyer)).marketJson?.listings).toEqual([]);
    expect((await state(buyer)).saveJson?.gold).toBe(800);
    await tab(buyer, 'mail');
    await expect(market(buyer).locator('[data-row-id^="mail-"]')).toContainText(/arming sword/i);
    await confirm(buyer);
    await expect.poll(async () => (await state(buyer)).marketJson?.mail).toEqual([]);
    expect((await state(buyer)).saveJson?.stash).toContainEqual(expect.objectContaining(gear));
    await tab(buyer, 'sell');
    await expect(market(buyer).locator('[data-row-id^="stash:"]')).toHaveCount(0);

    // Other accounts receive the proceeds when they request the latest market view.
    await seller.evaluate(() => window.__riftide!.openMetaTab!('market'));
    await tab(seller, 'mail');
    await expect(market(seller).locator('[data-row-id^="mail-"]')).toContainText('170');
    expect((await state(seller)).saveJson?.gold).toBe(1000);
    await confirm(seller);
    await expect.poll(async () => (await state(seller)).marketJson?.mail).toEqual([]);
    expect((await state(seller)).saveJson?.gold).toBe(1170);

    const guest = await enter('guest');
    await guest.evaluate(() => window.__riftide!.openMetaTab!('market'));
    await expect(market(guest).locator('.meta-market-lock')).toBeVisible();
    await expect(market(guest).locator('.rc-ll__verb')).not.toBeVisible();
  } finally {
    await Promise.all(pages.map(page => page.close()));
    await server.stop();
  }
});
