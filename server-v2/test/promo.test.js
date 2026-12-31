// Unit tests for the promotion engine rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { offerOpen, discountFor, usageKey } from '../src/promo.js';
import { monthKey } from '../src/util.js';

const base = { status: 'live', valid_from: 0, valid_to: 9e15, plans: 'family,friends', days_mask: 127, hour_from: 0, hour_to: 24, max_discount: 20000, min_bill: 0 };
// 2027-01-01 21:30 UTC = 2027-01-02 00:30 in Baghdad (a Saturday)
const t = Date.UTC(2027, 0, 1, 21, 30);

test('days and hours follow Baghdad time, not the server clock', () => {
  assert.equal(monthKey(Date.UTC(2026, 11, 31, 22, 0)), '2027-01'); // 1 am on Jan 1 in Baghdad
  assert.equal(offerOpen({ ...base, days_mask: 1 << 6 }, 'family', t), null);           // Saturday only
  assert.equal(offerOpen({ ...base, days_mask: 1 << 5 }, 'family', t), 'offer_wrong_day');
  assert.equal(offerOpen({ ...base, hour_from: 17, hour_to: 24 }, 'family', t), 'offer_wrong_hour');
  assert.equal(offerOpen({ ...base, plans: 'family' }, 'friends', t), 'offer_not_in_plan');
  assert.equal(offerOpen({ ...base, status: 'paused' }, 'family', t), 'offer_not_live');
  assert.equal(offerOpen({ ...base, valid_to: t - 1 }, 'family', t), 'offer_out_of_dates');
});

test('discount: buy one get one, percent and fixed, each capped and never above the bill', () => {
  assert.deepEqual(discountFor({ ...base, kind: 'bogo' }, 30000, 12000), { discount: 12000 });
  assert.equal(discountFor({ ...base, kind: 'bogo' }, 30000).error, 'item_value_required');
  assert.equal(discountFor({ ...base, kind: 'bogo' }, 20000, 12000).error, 'item_value_too_high');
  assert.deepEqual(discountFor({ ...base, kind: 'percent', percent: 30 }, 50000), { discount: 15000 });
  assert.deepEqual(discountFor({ ...base, kind: 'percent', percent: 30 }, 100000), { discount: 20000 });
  assert.deepEqual(discountFor({ ...base, kind: 'fixed', fixed_amount: 5000 }, 3000), { discount: 3000 });
  assert.equal(discountFor({ ...base, kind: 'fixed', fixed_amount: 5000, min_bill: 10000 }, 3000).error, 'below_min_bill');
});

test('usage key: a family outing is one use; friends count per person', () => {
  assert.equal(usageKey('family', { groupId: 'g', outingId: 'o', jti: 'j' }), 'f:g:o');
  assert.equal(usageKey('family', { groupId: 'g', jti: 'j' }), 'f:g:j');
  assert.equal(usageKey('friends', { userId: 'u', groupId: 'g', outingId: 'o' }), 'u:u');
});
