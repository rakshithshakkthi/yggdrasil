import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeSqliteDatabaseAdapter } from './node.js';
import { initializeDatabaseRuntime } from './runtime.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Milestone M7 — Encrypted .yggbak Backup, Tamper Detection & 8-Stage Verified Restore', () => {
  it('creates an encrypted .yggbak archive, detects wrong passphrases & single-bit tampering, preserves pre-restore snapshot, and restores cleanly', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-m7-backup-'));
    tempDirs.push(dir);
    const adapter = new NodeSqliteDatabaseAdapter(path.join(dir, 'ygg.db'));
    const rtRes = await initializeDatabaseRuntime(adapter, 'macos', 'MacBook Air M2');
    expect(rtRes.ok).toBe(true);
    if (!rtRes.ok) return;
    const rt = rtRes.value;

    try {
      // 1. Seed real domain records before backup
      const t1 = await rt.tasks.createTask({
        title: 'Pre-Backup Critical Task',
        category: 'academics',
        dueDate: '2026-12-28',
        priority: 'critical',
        status: 'todo',
        isDailyFocus: true,
        dailyFocusDate: '2026-12-21',
        notes: 'Must survive restore'
      });
      expect(t1.ok).toBe(true);

      // 2. Reject short passphrases (< 12 chars)
      const shortRes = await rt.backup.createEncryptedBackup('short');
      expect(shortRes.ok).toBe(false);
      if (!shortRes.ok) {
        expect(shortRes.error.diagnosticCode).toBe('BACKUP_PASSPHRASE_TOO_SHORT');
      }

      // 3. Create encrypted .yggbak archive (fast kdfIterations for unit test speed)
      const passphrase = 'obsidian-alchemy-vault-passphrase';
      const created = await rt.backup.createEncryptedBackup(passphrase, {
        kdfIterations: 5000
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      expect(created.value.verifiedAfterWrite).toBe(true);
      expect(created.value.filename).toMatch(/^Yggdrasil-.*\.yggbak$/);
      expect(new TextDecoder().decode(created.value.archiveBytes.subarray(0, 8))).toBe('YGGBAK01');

      // Confirm backup history recorded
      const history = await rt.backup.listBackupHistory();
      expect(history.ok && history.value.length).toBe(1);

      // 4. Wrong passphrase fails AES-GCM authentication immediately
      const wrongPass = await rt.backup.verifyEncryptedBackup(
        created.value.archiveBytes,
        'wrong-passphrase-123456'
      );
      expect(wrongPass.ok).toBe(false);
      if (!wrongPass.ok) {
        expect(wrongPass.error.code).toBe('AUTHENTICATION_FAILURE');
      }

      // 5. Single-bit tamper in ciphertext fails AES-GCM authentication
      const tamperedCipher = new Uint8Array(created.value.archiveBytes);
      tamperedCipher[tamperedCipher.length - 5]! ^= 0x01;
      const tamperCipherRes = await rt.backup.verifyEncryptedBackup(tamperedCipher, passphrase);
      expect(tamperCipherRes.ok).toBe(false);

      // 6. Single-bit tamper in cleartext AAD header fails AES-GCM authentication
      const tamperedHeader = new Uint8Array(created.value.archiveBytes);
      tamperedHeader[20]! ^= 0x01;
      const tamperHeaderRes = await rt.backup.verifyEncryptedBackup(tamperedHeader, passphrase);
      expect(tamperHeaderRes.ok).toBe(false);

      // 7. Mutate live DB (delete original task + add a post-backup task)
      if (t1.ok) {
        await rt.tasks.softDeleteTask(t1.value.id);
      }
      await rt.tasks.createTask({
        title: 'Post-Backup Ephemeral Task',
        category: 'general',
        dueDate: null,
        priority: 'low',
        status: 'todo',
        isDailyFocus: false,
        dailyFocusDate: null,
        notes: ''
      });

      // 8. Verify backup preview without mutating live DB
      const preview = await rt.backup.verifyEncryptedBackup(created.value.archiveBytes, passphrase);
      expect(preview.ok).toBe(true);
      if (preview.ok) {
        expect(preview.value.manifest.tableRowCounts['tasks']).toBe(1);
      }

      // 9. Execute 8-stage verified restore
      const restoreRes = await rt.backup.restoreVerifiedBackup(
        created.value.archiveBytes,
        passphrase
      );
      expect(restoreRes.ok).toBe(true);
      if (restoreRes.ok) {
        expect(restoreRes.value.integrityCheckPassed).toBe(true);
        expect(restoreRes.value.foreignKeyCheckPassed).toBe(true);
      }

      // Pre-restore recovery snapshot was preserved automatically!
      const preSnap = rt.backup.getLastPreRestoreSnapshot();
      expect(preSnap).not.toBeNull();
      expect(preSnap?.bundle.manifest.tableRowCounts['tasks']).toBe(2);

      // Live DB now contains ONLY the pre-backup task, intact and undeleted!
      const afterRestoreTasks = await rt.tasks.listTasksPage({ view: 'all' });
      expect(afterRestoreTasks.ok && afterRestoreTasks.value.items.length).toBe(1);
      expect(afterRestoreTasks.ok && afterRestoreTasks.value.items[0]?.title).toBe(
        'Pre-Backup Critical Task'
      );

      // Local device identity preserved & next_local_seq remains strictly monotonic
      const idAfter = await rt.transactions.getLocalIdentity();
      expect(idAfter.ok && idAfter.value.deviceId).toBe(rt.identity.deviceId);
      expect(idAfter.ok && idAfter.value.nextLocalSeq).toBeGreaterThanOrEqual(3);
    } finally {
      await adapter.close();
    }
  });
});
