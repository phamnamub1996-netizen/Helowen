import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSupabaseProjectUrl } from '../src/lib/supabaseUrl';

test('normalizes a Supabase Project URL and removes the Data API suffix', () => {
  assert.equal(
    normalizeSupabaseProjectUrl(' https://project.supabase.co/rest/v1/ '),
    'https://project.supabase.co',
  );
  assert.equal(
    normalizeSupabaseProjectUrl('https://project.supabase.co/'),
    'https://project.supabase.co',
  );
});

test('preserves URLs with unrelated paths and malformed values for explicit failure', () => {
  assert.equal(
    normalizeSupabaseProjectUrl('https://project.supabase.co/functions/v1'),
    'https://project.supabase.co/functions/v1',
  );
  assert.equal(normalizeSupabaseProjectUrl('not a URL'), 'not a URL');
  assert.equal(normalizeSupabaseProjectUrl('  '), '');
});
