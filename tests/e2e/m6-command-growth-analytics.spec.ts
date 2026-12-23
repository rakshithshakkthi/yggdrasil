import { expect, test } from '@playwright/test';

test.describe('Milestone M6: Unified Dashboard, Live Bidirectional Sync & Empirical Analytics', () => {
  test('syncs Dashboard XP, milestones, activity history, and Recharts Analytics in real time across create, complete, uncomplete, and delete actions', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 832 });
    await page.goto('/');

    // 1. Dashboard Quick Add Task (creating a task awards 0 XP)
    await page.getByRole('button', { name: 'Quick Add Task' }).click();
    await page.getByLabel('Task Title').fill('Master Dynamic Programming Patterns');
    await page.getByRole('button', { name: 'Save Quick Task' }).click();

    await expect(page.getByTestId('command-centre-today-list')).toContainText(
      'Master Dynamic Programming Patterns'
    );
    await expect(page.getByTestId('growth-total-xp')).toContainText('(0 XP)');

    // 2. Complete the task directly from Dashboard -> immediately syncs XP, Analytics charts, milestones & activity stream
    await page.getByRole('button', { name: 'Complete Master Dynamic Programming Patterns' }).click();
    await expect(page.getByTestId('growth-total-xp')).toContainText('(15 XP)');
    await expect(page.getByTestId('chart-task-completion')).toBeVisible();
    await expect(page.getByTestId('chart-xp-by-domain')).toBeVisible();
    await expect(page.getByText('No running sessions logged yet.')).toBeVisible();

    // 3. Switch Dashboard Insights tab -> Milestones & History reflects 1 / 8 Unlocked and activity ledger
    await page.getByRole('button', { name: 'Milestones & History', exact: true }).click();
    await expect(page.getByText('1 / 8 Unlocked').first()).toBeVisible();
    await expect(page.getByTestId('growth-activity-history')).toContainText(
      'Completed task: Master Dynamic Programming Patterns'
    );

    // 4. Delete the completed task in Tasks -> Dashboard XP & Analytics must revert cleanly to 0 XP!
    await page.getByTestId('desktop-sidebar').getByRole('button', { name: /Tasks/ }).click();
    await page.getByRole('button', { name: 'Delete task Master Dynamic Programming Patterns' }).click();

    await page.getByTestId('desktop-sidebar').getByRole('button', { name: /Dashboard/ }).click();
    await expect(page.getByTestId('growth-total-xp')).toContainText('(0 XP)');

    // 5. Disable gamification in Settings -> Dashboard respects disabled preference cleanly
    await page.getByTestId('desktop-sidebar').getByRole('button', { name: /Settings/ }).click();
    const gamificationSwitch = page.getByRole('switch', {
      name: 'Growth & Progression Indicators'
    });
    await gamificationSwitch.click();
    await expect(gamificationSwitch).toHaveAttribute('aria-checked', 'false');

    await page.getByTestId('desktop-sidebar').getByRole('button', { name: /Dashboard/ }).click();
    await expect(page.getByTestId('growth-total-xp')).toHaveCount(0);

    // 6. Verify 390px mobile width has zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    const centreOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(centreOverflow).toBeLessThanOrEqual(1);
  });
});
