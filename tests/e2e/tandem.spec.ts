import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

async function registerViaUi(
  page: Page,
  displayName: string,
  email: string,
  password: string
): Promise<void> {
  await page.goto('/register');
  await page.getByLabel('Display name').fill(displayName);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Boards' })).toBeVisible();
}

async function createColumnAndCard(
  page: Page,
  boardTitle: string,
  columns: string[],
  firstColCards: string[]
): Promise<string> {
  await page.getByLabel('New board title').fill(boardTitle);
  await page.getByRole('button', { name: 'Create board' }).click();
  await expect(page).toHaveURL(/\/boards\/[0-9a-f-]+$/);
  const boardUrl = page.url();

  for (const colTitle of columns) {
    await page.getByRole('button', { name: 'Add column' }).click();
    await page.getByLabel('Column title').fill(colTitle);
    await page.getByRole('button', { name: 'Add column' }).click();
    await expect(page.locator(`[aria-label="${colTitle}"]`)).toBeVisible();
  }

  const todoSection = page.locator(`[aria-label="${columns[0]}"]`);
  for (const cardTitle of firstColCards) {
    await todoSection.getByRole('button', { name: 'Add card' }).click();
    await todoSection.getByLabel('Card title').fill(cardTitle);
    await todoSection.getByRole('button', { name: 'Add card' }).click();
    await expect(todoSection.getByText(cardTitle)).toBeVisible();
  }

  return boardUrl;
}

async function createInviteUrl(page: Page): Promise<string> {
  await page.getByRole('button', { name: 'Invite people' }).first().click();
  await page.getByRole('button', { name: 'Create invite link' }).click();
  const inviteBox = page.locator('.tandem-invite-link-box');
  await expect(inviteBox).toBeVisible();
  const url = (await inviteBox.innerText()).trim();
  await page.getByRole('button', { name: 'Close drawer' }).click();
  return url;
}

async function setupTwoMemberBoard(
  browser: Browser,
  boardTitle: string,
  cards: string[]
): Promise<{
  ctxA: BrowserContext;
  ctxB: BrowserContext;
  pageA: Page;
  pageB: Page;
}> {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();

  const uid = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  await registerViaUi(pageA, 'Sid E2E', `sid-${uid}@example.com`, 'tandempass123');
  await createColumnAndCard(pageA, boardTitle, ['To do', 'In progress', 'Review'], cards);
  const inviteUrl = await createInviteUrl(pageA);

  await registerViaUi(pageB, 'Maya E2E', `maya-${uid}@example.com`, 'tandempass123');
  await pageB.goto(inviteUrl);
  await expect(pageB).toHaveURL(/\/boards\/[0-9a-f-]+$/);
  await expect(pageB.locator('[aria-label="To do"]')).toBeVisible();

  await expect(
    pageA.locator('[aria-label="Board members"] [aria-label="Maya E2E (online)"]')
  ).toBeVisible();
  await expect(
    pageB.locator('[aria-label="Board members"] [aria-label="Sid E2E (online)"]')
  ).toBeVisible();

  return { ctxA, ctxB, pageA, pageB };
}

test.describe('Tandem end-to-end suite', () => {
  test('visitor can open Try the demo, see Maya (bot) labeled, and watch automatic moves', async ({
    page
  }) => {
    await page.goto('/login');
    const signInAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      signInAxe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
    ).toEqual([]);

    await page.getByRole('button', { name: 'Try the demo' }).click();
    await expect(page).toHaveURL(/\/boards\/[0-9a-f-]+$/);
    await expect(page.getByRole('heading', { name: 'Launch sprint' })).toBeVisible();
    await expect(page.locator('[aria-label="To do"]').getByText('Draft pricing page')).toBeVisible();
    await expect(page.locator('.tandem-bot-chip')).toContainText('Maya (bot)');
    await expect(page.locator('.tandem-activity-rail')).toContainText('Maya (bot) moved', {
      timeout: 15_000
    });
  });

  test('syncs moves live between two contexts, passes keyboard-only moves, and passes axe', async ({
    browser
  }) => {
    const { ctxA, ctxB, pageA, pageB } = await setupTwoMemberBoard(browser, 'Live Sync E2E', [
      'Keyboard card',
      'Drag card'
    ]);

    try {
      const boardAxe = await new AxeBuilder({ page: pageA })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(
        boardAxe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
      ).toEqual([]);

      await pageA.getByRole('button', { name: 'Keyboard card', exact: true }).click();
      await expect(pageA.locator('[aria-modal="true"]')).toBeVisible();
      const drawerAxe = await new AxeBuilder({ page: pageA })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(
        drawerAxe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
      ).toEqual([]);
      await pageA.keyboard.press('Escape');
      await expect(pageA.locator('[aria-modal="true"]')).toHaveCount(0);

      const handle = pageA.locator('[aria-label="Drag Keyboard card"]');
      await handle.focus();
      await pageA.keyboard.press('Space');
      await expect(pageA.locator('[id^="DndLiveRegion"]')).toContainText('Keyboard card');
      await pageA.keyboard.press('ArrowRight');
      await expect(pageA.locator('[id^="DndLiveRegion"]')).toContainText('In progress');
      await pageA.keyboard.press('Space');

      const doingColA = pageA.locator('[aria-label="In progress"]');
      const doingColB = pageB.locator('[aria-label="In progress"]');
      await expect(doingColA.getByText('Keyboard card')).toBeVisible();
      await expect(doingColB.getByText('Keyboard card')).toBeVisible();

      const cardBox = await pageA.locator('[aria-label="To do"] .tandem-card__handle').first().boundingBox();
      const reviewDrop = await pageA.locator('[aria-label="Review"] [data-column-drop-tail]').boundingBox();
      if (!cardBox || !reviewDrop) {
        throw new Error('Missing drag coordinates');
      }
      await pageA.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
      await pageA.mouse.down();
      await pageA.mouse.move(reviewDrop.x + reviewDrop.width / 2, reviewDrop.y + 18, { steps: 10 });
      await pageA.mouse.up();

      await expect(pageB.locator('[aria-label="Review"]').getByText('Drag card')).toBeVisible();
      await expect(pageB.getByTestId('board-announcer')).toContainText('Sid E2E moved Drag card to Review');
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test('resyncs offline queue cleanly and rolls back rejected deleted-card moves with message', async ({
    browser
  }) => {
    const { ctxA, ctxB, pageA, pageB } = await setupTwoMemberBoard(browser, 'Offline E2E', [
      'Surviving card',
      'Deleted victim'
    ]);

    try {
      await ctxB.setOffline(true);
      await expect(pageB.getByRole('status').filter({ hasText: 'Connection lost.' })).toBeVisible();

      const reviewColA = pageA.locator('[aria-label="Review"]');
      await reviewColA.getByRole('button', { name: 'Add card' }).click();
      await reviewColA.getByLabel('Card title').fill('Online arrival');
      await reviewColA.getByRole('button', { name: 'Add card' }).click();
      await expect(reviewColA.getByText('Online arrival')).toBeVisible();

      await pageA
        .locator('[aria-label="To do"]')
        .getByRole('button', { name: 'Deleted victim', exact: true })
        .click();
      await pageA.getByRole('button', { name: 'Delete card' }).click();
      await expect(pageA.locator('[aria-label="To do"]').getByText('Deleted victim')).toHaveCount(0);

      const victimCardB = pageB.locator('[aria-label="To do"] [data-card-id]').filter({
        hasText: 'Deleted victim'
      });
      await victimCardB.getByRole('button', { name: 'Move to' }).click();
      await pageB.locator('[role="dialog"]').getByRole('button', { name: 'In progress' }).click();
      await expect(
        pageB.locator('[aria-label="In progress"]').getByText('Deleted victim')
      ).toBeVisible();

      const survivingCardB = pageB.locator('[aria-label="To do"] [data-card-id]').filter({
        hasText: 'Surviving card'
      });
      await survivingCardB.getByRole('button', { name: 'Move to' }).click();
      await pageB.locator('[role="dialog"]').getByRole('button', { name: 'Review' }).click();

      await ctxB.setOffline(false);
      await expect(pageB.getByRole('status').filter({ hasText: 'Connection lost.' })).toHaveCount(0, {
        timeout: 15_000
      });

      await expect(pageB.locator('.tandem-board-notice[role="alert"]')).toContainText(
        "Couldn't move 'Deleted victim'"
      );
      await expect(
        pageB.locator('[aria-label="In progress"]').getByText('Deleted victim')
      ).toHaveCount(0);
      await expect(reviewColA.getByText('Surviving card')).toBeVisible();
      await expect(pageB.locator('[aria-label="Review"]').getByText('Online arrival')).toBeVisible();
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });
});
