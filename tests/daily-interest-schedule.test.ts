import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getVietnamTimeInfo } from '../src/services/dailyInterestService';

const ROOT = process.cwd();

test('Daily interest becomes eligible at exactly 09:00 Vietnam time', () => {
  const beforeCutoff = getVietnamTimeInfo(new Date('2026-12-30T01:59:59.000Z'));
  assert.equal(beforeCutoff.dateKey, '2026-12-30');
  assert.equal(beforeCutoff.timeLabel, '08:59');
  assert.equal(beforeCutoff.isAfterCutoff, false);
  assert.equal(beforeCutoff.nextRunLabel, '09:00 hôm nay (GMT+7)');

  const atCutoff = getVietnamTimeInfo(new Date('2026-12-30T02:00:00.000Z'));
  assert.equal(atCutoff.timeLabel, '09:00');
  assert.equal(atCutoff.isAfterCutoff, true);
  assert.equal(atCutoff.scheduledLabel, '09:00 (30/12/2026)');
  assert.equal(atCutoff.nextRunLabel, '09:00 ngày mai (GMT+7)');
});

test('Database migration schedules 09:00 processing retries and validates cutoff independently', () => {
  const migration = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/20261230132000_daily_interest_0900_cutoff.sql'),
    'utf8',
  );
  assert.match(migration, /'\*\/5 2 \* \* \*'/, 'Cron must run at 09:00 and retry every 5 minutes for an hour');
  assert.match(migration, /clock_timestamp\(\)/, 'Cutoff must use the database clock');
  assert.match(migration, /BEFORE UPDATE OR DELETE ON public\.interest_logs/i);
  assert.match(
    migration,
    /EXISTS \(SELECT 1 FROM public\.interest_logs WHERE user_id = v_user\.id\)/i,
    'Accounts with immutable interest history must be anonymized rather than deleted',
  );
  assert.match(migration, /vinclub-daily-interest-window/);
  assert.match(migration, /vinclub-daily-interest-0900/);
});
