import assert from 'node:assert/strict';
import test from 'node:test';
import { blackoutRange, calendarFormatter } from '../src/lib/connectedProviderCalendar.ts';

test('an all-day blackout in Colombo respects both local midnights', () => {
  const colombo = calendarFormatter('Asia/Colombo');
  assert.deepEqual(blackoutRange(colombo, '2026-12-04'), {
    startsAt: '2026-12-03T18:30:00.000Z', endsAt: '2026-12-04T18:30:00.000Z',
  });
  assert.deepEqual(blackoutRange(colombo, '2026-12-04', { start: '08:15', end: '10:00' }), {
    startsAt: '2026-12-04T02:45:00.000Z', endsAt: '2026-12-04T04:30:00.000Z',
  });
});

test('all-day blackouts cover clock changes and specific times require an unambiguous instant', () => {
  const ny = calendarFormatter('America/New_York');
  assert.deepEqual(blackoutRange(ny, '2026-03-08'), {
    startsAt: '2026-03-08T05:00:00.000Z', endsAt: '2026-03-09T04:00:00.000Z',
  });
  assert.throws(() => blackoutRange(ny, '2026-03-08', { start: '02:30', end: '04:00' }), /clock change/);
  assert.throws(() => blackoutRange(ny, '2026-11-01', { start: '01:30', end: '04:00' }), /clock change/);
  const saoPaulo = calendarFormatter('America/Sao_Paulo');
  assert.deepEqual(blackoutRange(saoPaulo, '2018-11-04'), {
    startsAt: '2018-11-04T03:00:00.000Z', endsAt: '2018-11-05T02:00:00.000Z',
  });
});
