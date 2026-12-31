// Promotion engine: pure rules, no database. The API calls these and enforces the result in SQL too.
import { localParts } from './util.js';

export const PLAN_RULES = {
  family:  { maxMembers: 7,  perOfferPerMonth: 2, counts: 'outing' },  // a whole outing counts as one use for the family
  friends: { maxMembers: 15, perOfferPerMonth: 1, counts: 'person', minSubscribers: 3 }
};
export const PRICES = { family: { month: 15000, year: 120000 }, friends: { month: 5000, year: 50000 } };

// Is the offer open right now, for this plan?
export function offerOpen(offer, plan, ts) {
  if (!offer || offer.status !== 'live') return 'offer_not_live';
  if (ts < offer.valid_from || ts > offer.valid_to) return 'offer_out_of_dates';
  if (!String(offer.plans).split(',').includes(plan)) return 'offer_not_in_plan';
  const { day, hour } = localParts(ts);
  if (!((offer.days_mask >> day) & 1)) return 'offer_wrong_day';
  if (hour < offer.hour_from || hour >= offer.hour_to) return 'offer_wrong_hour';
  return null;
}

// The real saving for one redemption, from what the cashier enters.
//   bogo:    the price of the free item (itemValue), capped
//   percent: percent of the bill, capped
//   fixed:   fixed amount, never more than the bill
export function discountFor(offer, billAmount, itemValue) {
  if (!Number.isInteger(billAmount) || billAmount < 0) return { error: 'bad_bill' };
  if (billAmount < (offer.min_bill || 0)) return { error: 'below_min_bill' };
  let d;
  if (offer.kind === 'bogo') {
    if (!Number.isInteger(itemValue) || itemValue <= 0) return { error: 'item_value_required' };
    if (itemValue * 2 > billAmount) return { error: 'item_value_too_high' }; // the bill must hold two items
    d = itemValue;
  } else if (offer.kind === 'percent') d = Math.floor(billAmount * offer.percent / 100);
  else if (offer.kind === 'fixed') d = offer.fixed_amount;
  else return { error: 'bad_offer' };
  d = Math.min(d, offer.max_discount, billAmount);
  return { discount: Math.max(0, d) };
}

// What the monthly quota counts. Family: one use per outing (or per token when used outside an outing).
export function usageKey(plan, { groupId, outingId, jti, userId }) {
  return plan === 'family' ? 'f:' + groupId + ':' + (outingId || jti) : 'u:' + userId;
}
