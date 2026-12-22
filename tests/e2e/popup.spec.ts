import { test, expect } from '@playwright/test';

test.describe('Unsubscribe Shield Popup Interface', () => {
  test.beforeEach(async ({ page }) => {
    // Inject mock chrome.runtime API into page environment and record every sent message
    await page.addInitScript(() => {
      (window as any).__sentMessages = [];
      (window as any).chrome = {
        runtime: {
          lastError: null,
          sendMessage: (msg: any, callback: (res: any) => void) => {
            (window as any).__sentMessages.push(JSON.parse(JSON.stringify(msg)));
            if (msg.action === 'CHECK_MAILSTRIPPER_HEALTH') {
              callback({ online: true, status: 200 });
            } else if (msg.action === 'EXECUTE_STERILE_UNSUBSCRIBE') {
              if (!msg.payload?.userConfirmed) {
                callback({ success: false, error: 'User confirmation required.' });
              } else {
                callback({
                  success: true,
                  status: 200,
                  targetUri: msg.payload.targetUri,
                  executedAt: '2026-11-10T20:20:00.000Z',
                  warningDisclosed: true,
                });
              }
            }
          },
        },
      };
    });
  });

  test('renders popup shell, status indicator, and inspect button', async ({ page }) => {
    await page.goto('/src/popup/index.html');

    await expect(page.locator('h1')).toHaveText('Unsubscribe Shield');
    await expect(page.locator('#inspect-btn')).toBeVisible();
    await expect(page.locator('#service-status')).toHaveText('mailStripper Online (:5001)');
    await expect(page.locator('#service-status')).toHaveClass(/online/);
  });

  test('confirms reconnaissance warning dialog appears before execution', async ({ page }) => {
    // Intercept the sample newsletter inspection fetch with a realistic OneClickPostCandidate payload
    await page.route('http://localhost:5001/api/strip/sample/newsletter', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          unsubscribe: {
            classification: 'OneClickPostCandidate',
            provenance: 'TrustedReceivingMx',
            summaryVerdict: 'RFC 8058 One-Click Candidate',
            reconWarning: 'Executing this contacts remote host.',
            primaryTargetHost: 'unsub.example.com',
            sterileCurlCommand: 'curl -X POST https://unsub.example.com/one-click',
            candidates: [
              {
                scheme: 'https',
                source: 'HeaderListUnsubscribe',
                sanitizedUri: 'https://unsub.example.com/one-click',
              },
            ],
          },
        }),
      });
    });

    await page.goto('/src/popup/index.html');

    // Drive real popup inspection flow instead of mutating DOM classes manually
    await page.click('#inspect-btn');
    await expect(page.locator('#report-view')).toBeVisible();
    await expect(page.locator('#action-section')).toBeVisible();
    await expect(page.locator('#verdict-badge')).toHaveText('OneClickPostCandidate');
    await expect(page.locator('#recon-warning-card')).toBeVisible();

    const getExecuteMessages = () =>
      page.evaluate(() =>
        ((window as any).__sentMessages || []).filter(
          (m: any) => m.action === 'EXECUTE_STERILE_UNSUBSCRIBE'
        )
      );

    // Clicking execute must open confirmation modal and send ZERO execution messages
    await page.click('#execute-btn');
    await expect(page.locator('#confirm-modal')).toBeVisible();
    await expect(page.locator('#confirm-modal h3')).toHaveText('Confirm Remote Contact');
    expect(await getExecuteMessages()).toHaveLength(0);

    // Canceling modal dismisses it and still sends ZERO execution messages
    await page.click('#modal-cancel-btn');
    await expect(page.locator('#confirm-modal')).toBeHidden();
    expect(await getExecuteMessages()).toHaveLength(0);

    // Re-opening and confirming dispatches exactly ONE execution message with userConfirmed: true
    await page.click('#execute-btn');
    await expect(page.locator('#confirm-modal')).toBeVisible();
    await page.click('#modal-confirm-btn');
    await expect(page.locator('#confirm-modal')).toBeHidden();

    const execMessages = await getExecuteMessages();
    expect(execMessages).toHaveLength(1);
    expect(execMessages[0]).toEqual({
      action: 'EXECUTE_STERILE_UNSUBSCRIBE',
      payload: {
        targetUri: 'https://unsub.example.com/one-click',
        userConfirmed: true,
      },
    });
    await expect(page.locator('#execution-result')).toBeVisible();
    await expect(page.locator('#execution-result')).toContainText('Sterile Opt-Out Succeeded');
  });
});