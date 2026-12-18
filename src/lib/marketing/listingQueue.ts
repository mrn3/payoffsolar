// Decides what (if anything) needs doing for each product's marketplace listing,
// so the Listings page can work as a single prioritized to-do queue.
import { CHANNEL_LIMITS, getListingPrices, type ListingChannel, type ListingProduct } from '@/lib/marketing/listingCopy';

export interface ChannelListing {
  channel?: ListingChannel;
  status: string;
  listing_url: string | null;
  /** When the listing was last posted, renewed, updated or ended. */
  posted_at: string | null;
  price: number | string | null;
}

export interface QueueProduct extends ListingProduct {
  id: string;
  is_active: boolean | number;
  stock_quantity: number;
  revenue_180d: number;
  updated_at: string | null;
  listings: ChannelListing[];
}

export type ListingActionKind = 'take_down' | 'update_price' | 'renew' | 'post' | 'live' | 'idle';

export const ACTION_BADGE_CLASSES: Record<ListingActionKind, string> = {
  take_down: 'bg-red-100 text-red-700',
  update_price: 'bg-amber-100 text-amber-800',
  renew: 'bg-amber-100 text-amber-800',
  post: 'bg-blue-100 text-blue-800',
  live: 'bg-green-100 text-green-800',
  idle: 'bg-gray-100 text-gray-600',
};

export interface ListingAction {
  kind: ListingActionKind;
  label: string;
  detail?: string;
  /** True when the product is on the to-do queue for this channel. */
  todo: boolean;
}

// Queue order: stop selling what we can't ship before anything else.
const PRIORITY: Record<ListingActionKind, number> = {
  take_down: 0,
  update_price: 1,
  renew: 2,
  post: 3,
  live: 4,
  idle: 5,
};

const DAY_MS = 86_400_000;

export const CHANNEL_INFO: Record<ListingChannel, { label: string; postUrl: string; manageUrl: string }> = {
  facebook_marketplace: {
    label: 'Facebook Marketplace',
    postUrl: 'https://www.facebook.com/marketplace/create/item',
    manageUrl: 'https://www.facebook.com/marketplace/you/selling',
  },
  ksl: {
    label: 'KSL Classifieds',
    postUrl: 'https://classifieds.ksl.com/sell',
    manageUrl: 'https://myaccount.ksl.com/listings?vertical=Classifieds',
  },
};

function toTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

function formatMoney(value: number): string {
  return `$${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

export function getChannelListing(product: QueueProduct, channel: ListingChannel): ChannelListing | undefined {
  return product.listings.find(l => l.channel === channel && (l.status === 'active' || l.status === 'ended'));
}

export function getListingAction(product: QueueProduct, channel: ListingChannel, now = new Date()): ListingAction {
  const listing = getChannelListing(product, channel);
  const sellable = Boolean(Number(product.is_active)) && Number(product.stock_quantity) > 0;
  const unavailableReason = Number(product.is_active) ? 'Out of stock' : 'Inactive';

  if (listing?.status !== 'active') {
    if (!sellable) return { kind: 'idle', label: listing ? 'Ended' : unavailableReason, todo: false };
    return { kind: 'post', label: listing ? 'Repost' : 'Not posted', todo: true };
  }

  if (!sellable) {
    return {
      kind: 'take_down',
      label: `${unavailableReason}: take down`,
      detail: `This product is ${unavailableReason.toLowerCase()} but still listed. Mark it sold or delete it, then mark it ended here.`,
      todo: true,
    };
  }

  const postedAt = toTime(listing.posted_at);
  const productUpdatedAt = toTime(product.updated_at);
  const listedPrice = listing.price === null ? null : Number(listing.price);
  const currentPrices = getListingPrices(product);
  // Only nag when the catalog changed after posting, so a deliberately custom price isn't flagged forever.
  const priceChanged =
    listedPrice !== null &&
    postedAt !== null &&
    productUpdatedAt !== null &&
    productUpdatedAt > postedAt &&
    !currentPrices.some(price => Math.abs(price - listedPrice) < 0.01);
  if (priceChanged) {
    return {
      kind: 'update_price',
      label: 'Price changed',
      detail: `Listed at ${formatMoney(listedPrice)}; the catalog price is now ${currentPrices.map(formatMoney).join(' / ')}.`,
      todo: true,
    };
  }

  const ageDays = postedAt === null ? null : Math.floor((now.getTime() - postedAt) / DAY_MS);
  if (ageDays !== null && ageDays >= CHANNEL_LIMITS[channel].renewAfterDays) {
    return {
      kind: 'renew',
      label: 'Renew due',
      detail: `Posted ${ageDays} days ago. Renew it (or repost with a new first photo) to stay near the top of search.`,
      todo: true,
    };
  }

  return { kind: 'live', label: ageDays === null ? 'Live' : `Live · ${ageDays}d`, todo: false };
}

/** To-do items first in priority order, then best sellers first within each group. */
export function sortByQueue(products: QueueProduct[], channel: ListingChannel, now = new Date()): QueueProduct[] {
  return products
    .map(product => ({ product, priority: PRIORITY[getListingAction(product, channel, now).kind] }))
    .sort(
      (a, b) =>
        a.priority - b.priority ||
        b.product.revenue_180d - a.product.revenue_180d ||
        a.product.name.localeCompare(b.product.name)
    )
    .map(entry => entry.product);
}
