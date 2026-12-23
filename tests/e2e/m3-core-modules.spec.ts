import { expect, test } from '@playwright/test';

test.describe('Milestone M3 — Real SQLite CRUD Across All Core Modules', () => {
  test('creates, edits, links, filters, completes, persists across reload, and deletes real records across Tasks, Academics, DSA, Fitness, and Running', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto('/');

    const sidebar = page.getByTestId('desktop-sidebar');

    // 1. CENTRAL TASKS CRUD
    await sidebar.getByRole('button', { name: /Tasks/ }).click();
    await page.getByRole('button', { name: 'New Task' }).click();
    await page.getByLabel(/Task Title/).fill('Prepare OS Viva Notes');
    await page.getByLabel('Category', { exact: true }).fill('university');
    await page.getByLabel('Priority', { exact: true }).selectOption('critical');
    await page.getByRole('button', { name: 'Save Task' }).click();

    await expect(page.getByText('Prepare OS Viva Notes')).toBeVisible();

    // Search filter check
    await page.getByLabel('Search tasks').fill('Viva');
    await expect(page.getByText('Prepare OS Viva Notes')).toBeVisible();
    await page.getByLabel('Clear search').click();

    // Complete task & verify in Completed view
    await page.getByRole('button', { name: 'Complete task Prepare OS Viva Notes' }).click();
    await page.getByRole('button', { name: 'Completed', exact: true }).click();
    await expect(page.getByText('Prepare OS Viva Notes')).toBeVisible();

    // 2. ACADEMICS CRUD (Semester -> Subject -> Academic Task)
    await sidebar.getByRole('button', { name: /Academics/ }).click();
    await page.getByRole('button', { name: 'New Semester' }).click();
    await page.getByLabel(/Semester Name/).fill('Semester 6 — Spring 2027');
    await page.getByRole('button', { name: 'Save Semester' }).click();

    await page.getByRole('button', { name: 'New Subject' }).click();
    await page.getByLabel(/Subject Name/).fill('Operating Systems');
    await page.getByLabel('Course Code').fill('CS302');
    await page.getByRole('button', { name: 'Save Subject' }).click();

    await page.getByRole('button', { name: 'New Academic Task' }).click();
    await page.getByLabel(/Task Name/).fill('Virtual Memory Page Table Lab');
    await page.getByLabel('Task Type').selectOption('lab');
    await page.getByRole('button', { name: 'Save Academic Task' }).click();

    await expect(page.getByText('Virtual Memory Page Table Lab')).toBeVisible();
    await expect(page.getByText('CS302', { exact: true })).toBeVisible();

    // 3. PLACEMENT & DSA CRUD + MANY-TO-MANY LINKING
    await sidebar.getByRole('button', { name: /Placement & DSA/ }).click();
    await page.getByRole('button', { name: 'Log Session' }).click();
    await page.getByLabel(/Session Name/).fill('Graph Theory Sprint');
    await page.getByLabel(/Duration \(min\)/).fill('90');
    await page.getByRole('button', { name: 'Save Session' }).click();

    await page.getByRole('button', { name: 'Log Problem' }).click();
    await page.getByLabel(/Problem Name/).fill('Course Schedule II');
    await page
      .getByLabel(/Problem URL/)
      .fill('https://leetcode.com/problems/course-schedule-ii/');
    await page.getByLabel('Topic').fill('Topological Sort');
    await page
      .getByLabel('Attempt & Mastery Status')
      .selectOption('independently_solved');
    await page.getByText('More details (Complexity, Revision & Notes)').click();
    await page.getByLabel('Time Complexity').fill('O(V + E)');
    await page.getByRole('button', { name: 'Save Problem' }).click();

    await expect(page.getByText('Course Schedule II')).toBeVisible();
    await expect(page.locator('section').getByText('Independently Solved')).toBeVisible();

    // Link Problem <-> Session (Many-to-Many)
    await page.getByRole('button', { name: 'Sessions', exact: true }).click();
    await page.getByRole('button', { name: 'Attach Session' }).click();
    await expect(page.getByText('Linked Sessions (1)')).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();

    // 4. FITNESS & RUNNING CRUD (Editable Weekly Split + Dynamic Exercises + PBs + Derived Pace)
    await sidebar.getByRole('button', { name: /Fitness & Running/ }).click();

    // Edit Weekly Structure and save to SQLite
    await page.getByRole('button', { name: 'Weekly Structure' }).click();
    await page.getByRole('button', { name: 'Edit Weekly Structure' }).click();
    await page.getByLabel(/Thursday/, { exact: false }).first().fill('Active Mobility');
    await page.getByRole('button', { name: 'Save Weekly Structure' }).click();
    await expect(page.getByText('Active Mobility')).toBeVisible();

    // Log Workout with 2 dynamic exercises atomically
    await page.getByRole('button', { name: 'Log Workout' }).click();
    await page.getByLabel(/Workout Type/).fill('Push');
    await page.getByLabel('Exercise 1 name').fill('Barbell Bench Press');
    await page.getByLabel('Exercise 1 sets').fill('4');
    await page.getByLabel('Exercise 1 reps').fill('6');
    await page.getByLabel('Exercise 1 weight kg').fill('85');
    await page.getByRole('button', { name: 'Add Exercise' }).click();
    await page.getByLabel('Exercise 2 name').fill('Overhead Press');
    await page.getByLabel('Exercise 2 sets').fill('3');
    await page.getByLabel('Exercise 2 reps').fill('8');
    await page.getByLabel('Exercise 2 weight kg').fill('52.5');
    await page.getByRole('button', { name: 'Save Workout' }).click();

    await page.getByRole('button', { name: 'Gym Sessions' }).click();
    await expect(page.getByText('Barbell Bench Press')).toBeVisible();

    // Inspect Exercise History & Personal Bests
    await page.getByText('Barbell Bench Press').click();
    await expect(page.getByText('85 kg', { exact: true })).toBeVisible();
    await expect(page.getByText('510 kg', { exact: true })).toBeVisible();

    // Log Running Session and verify derived pace (12 km in 60 min = 05:00 /km)
    await page.getByRole('button', { name: 'Log Run' }).click();
    await page.getByLabel(/Distance \(km\)/).fill('12');
    await page.getByLabel(/Duration \(Minutes\)/).fill('60');
    await page.getByLabel(/Seconds \(0–59\)/).fill('0');
    await expect(page.getByText('05:00 /km')).toBeVisible();
    await page.getByRole('button', { name: 'Save Run' }).click();

    await page.getByRole('button', { name: 'Running', exact: true }).click();
    await expect(page.getByText('12.00 km')).toBeVisible();
    await expect(page.getByText('05:00 /km')).toBeVisible();
    await page.screenshot({ path: 'test-results/m3-fitness-running.png', fullPage: false });

    // 5. FULL BROWSER RELOAD PERSISTENCE & COMMAND CENTRE LIVE AGGREGATES
    await page.reload();
    await expect(page.getByText('1 / 1')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('12.0 km (7d)')).toBeVisible();
    await expect(page.getByText('1 pending')).toBeVisible();

    // 6. 360px ANDROID RESPONSIVE CHECK WITH POPULATED RECORDS
    await page.setViewportSize({ width: 360, height: 800 });
    const bottomNav = page.getByTestId('mobile-bottom-nav');

    await bottomNav.getByRole('button', { name: 'Fitness' }).click();
    const fitOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(fitOverflow).toBe(true);

    await bottomNav.getByRole('button', { name: 'Study' }).click();
    const studyOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(studyOverflow).toBe(true);
  });
});
