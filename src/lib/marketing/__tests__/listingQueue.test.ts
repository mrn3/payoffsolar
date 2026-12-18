import { describe, expect, it } from 'vitest';
import { getListingAction, sortByQueue, type ChannelListing, type QueueProduct } from '../listingQueue';

const now = new Date('2026-12-18T12:00:00Z');

function product(overrides: Partial<QueueProduct> = {}, listing?: Partial<ChannelListing>): QueueProduct {
  return {
    id: 'p1',
    name: 'SunPlus 445 Watt Bifacial Solar Panel',
    price: 130,
    category_name: 'Solar Panels',
    pallet_quantity: 37,
    is_active: true,
    stock_quantity: 80,
    revenue_180d: 1000,
    updated_at: '2026-12-01T00:00:00Z',
    listings: listing
      ? [{ channel: 'facebook_marketplace', status: 'active', listing_url: null, posted_at: '2026-12-15T00:00:00Z', price: 120, ...listing }]
      : [],
    ...overrides,
  };
}

describe('getListingAction', () => {
  it('asks to post sellable products that are not listed, and ignores ones that are out of stock', () => {
    expect(getListingAction(product(), 'facebook_marketplace', now)).toMatchObject({ kind: 'post', todo: true });
    expect(getListingAction(product({ stock_quantity: 0 }), 'facebook_marketplace', now)).toMatchObject({
      kind: 'idle',
      label: 'Out of stock',
      todo: false,
    });
  });

  it('asks to take down live listings for products that ran out or were deactivated', () => {
    expect(getListingAction(product({ stock_quantity: 0 }, {}), 'facebook_marketplace', now)).toMatchObject({
      kind: 'take_down',
      label: 'Out of stock: take down',
    });
    expect(getListingAction(product({ is_active: 0 }, {}), 'facebook_marketplace', now).label).toBe('Inactive: take down');
  });

  it('flags a price change only when the catalog was edited after posting', () => {
    const repriced = product({ price: 140, updated_at: '2026-12-16T00:00:00Z' }, { price: 120 });
    expect(getListingAction(repriced, 'facebook_marketplace', now)).toMatchObject({ kind: 'update_price' });
    expect(getListingAction(repriced, 'facebook_marketplace', now).detail).toContain('Listed at $120; the catalog price is now $140 / $130.');

    const customPrice = product({ updated_at: '2026-12-01T00:00:00Z' }, { price: 99 });
    expect(getListingAction(customPrice, 'facebook_marketplace', now).kind).toBe('live');

    const stillPalletPrice = product({ updated_at: '2026-12-16T00:00:00Z' }, { price: 120 });
    expect(getListingAction(stillPalletPrice, 'facebook_marketplace', now).kind).toBe('live');
  });

  it('asks to renew Marketplace listings after 7 days and KSL after 30', () => {
    const old = { posted_at: '2026-12-08T12:00:00Z' };
    expect(getListingAction(product({}, old), 'facebook_marketplace', now)).toMatchObject({ kind: 'renew', todo: true });
    expect(getListingAction(product({}, { ...old, channel: 'ksl' }), 'ksl', now)).toMatchObject({
      kind: 'live',
      label: 'Live · 10d',
      todo: false,
    });
  });

  it('suggests reposting ended listings once the product is back in stock', () => {
    expect(getListingAction(product({}, { status: 'ended' }), 'facebook_marketplace', now).label).toBe('Repost');
  });
});

describe('sortByQueue', () => {
  it('puts take-downs first, then renewals, then new posts by revenue, then live listings', () => {
    const queue = sortByQueue(
      [
        product({ id: 'live', revenue_180d: 9000 }, {}),
        product({ id: 'post-small', revenue_180d: 10 }),
        product({ id: 'post-big', revenue_180d: 5000 }),
        product({ id: 'renew' }, { posted_at: '2026-12-01T00:00:00Z' }),
        product({ id: 'take-down', stock_quantity: 0 }, {}),
      ],
      'facebook_marketplace',
      now
    );

    expect(queue.map(p => p.id)).toEqual(['take-down', 'renew', 'post-big', 'post-small', 'live']);
  });
});
