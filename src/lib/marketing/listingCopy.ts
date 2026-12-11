// Generates ready-to-paste marketplace listing copy (Facebook Marketplace, KSL)
// from catalog products. Client-safe: no database imports.
import { getPalletQuantity, getPalletUnitPrice, resolvePalletPricing } from '@/lib/utils/pallet';
import { inferBrand, parseWatts } from '@/lib/marketing/catalog';

export type ListingChannel = 'facebook_marketplace' | 'ksl';
export type ListingAngle = 'deal' | 'backup' | 'savings' | 'diy' | 'offgrid';
export type ProductKind = 'panel' | 'battery' | 'inverter' | 'plugin_kit' | 'full_kit' | 'other';

export const LISTING_ANGLES: Array<{ key: ListingAngle; label: string; description: string }> = [
  { key: 'deal', label: 'Wholesale deal', description: 'Price-driven buyers comparing $/W' },
  { key: 'backup', label: 'Outage peace of mind', description: 'Families worried about outages and storms' },
  { key: 'savings', label: 'Beat rising bills', description: 'Homeowners tired of utility rate hikes' },
  { key: 'diy', label: 'DIY installer', description: 'Hands-on owners skipping installer markup' },
  { key: 'offgrid', label: 'Off-grid / cabin', description: 'Cabins, shops, homesteads, RV pads' },
];

export const CHANNEL_LIMITS: Record<ListingChannel, { title: number; photos: number; renewAfterDays: number }> = {
  // Marketplace shows ~65 title characters in the feed and expires listings after 7 days.
  facebook_marketplace: { title: 100, photos: 10, renewAfterDays: 7 },
  ksl: { title: 50, photos: 8, renewAfterDays: 30 },
};

export const DEFAULT_LOGISTICS = 'Pickup or local delivery in the Salt Lake City area. Freight shipping available nationwide.';

export interface ListingProduct {
  name: string;
  sku?: string | null;
  slug?: string | null;
  price: number | string;
  description?: string | null;
  category_name?: string | null;
  pallet_quantity?: number | null;
  pallet_pricing?: unknown;
  is_bundle?: boolean | number | null;
  components?: Array<{ name: string; quantity: number }>;
}

export interface ListingCopyOptions {
  channel: ListingChannel;
  angle: ListingAngle;
  siteUrl?: string;
  logistics?: string;
}

export interface ListingCopy {
  title: string;
  price: number;
  description: string;
}

export function getProductKind(product: ListingProduct): ProductKind {
  const category = (product.category_name || '').trim().toLowerCase();
  const isKit = category === 'kits' || Boolean(Number(product.is_bundle));
  if (isKit) return /plug-?\s?in|balcony/i.test(product.name) ? 'plugin_kit' : 'full_kit';
  if (/^solar panels?$/.test(category)) return 'panel';
  if (category === 'batteries') return 'battery';
  if (category === 'inverters') return 'inverter';
  return 'other';
}

/** Angles that fit the product, best first. */
export function suggestAngles(product: ListingProduct): ListingAngle[] {
  switch (getProductKind(product)) {
    case 'panel':
      return ['deal', 'diy', 'savings', 'offgrid'];
    case 'battery':
      return ['backup', 'savings', 'offgrid', 'deal'];
    case 'inverter':
      return ['backup', 'offgrid', 'diy', 'deal'];
    case 'plugin_kit':
      return ['savings', 'diy', 'deal'];
    case 'full_kit':
      return ['backup', 'savings', 'offgrid', 'deal'];
    default:
      return ['deal', 'diy'];
  }
}

function formatMoney(value: number): string {
  return `$${value.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function compactName(name: string): string {
  return name
    .replace(/\s*\|\s*/g, ' ')
    .replace(/(\d)\s*Watts?\b/gi, '$1W')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncateAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > max * 0.5 ? cut.slice(0, lastSpace) : text.slice(0, max)).trim();
}

/** Converts product HTML into plain-text lines that paste cleanly into marketplaces. */
export function htmlToPlainLines(html: string): string[] {
  return html
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<\/(p|div|h[1-6]|li|ul|ol)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .split('\n')
    .map(line => line.replace(/\s+/g, ' ').trim())
    .filter(line => line && line !== '•');
}

function parseKwh(name: string): string | null {
  const match = name.match(/(\d+(?:\.\d+)?)\s*kwh/i);
  return match ? `${match[1]} kWh` : null;
}

interface PriceFacts {
  unitPrice: number;
  palletQuantity: number | null;
  palletUnitPrice: number | null;
  watts: number | null;
}

function getPriceFacts(product: ListingProduct): PriceFacts {
  const unitPrice = Number(product.price) || 0;
  const palletQuantity = getPalletQuantity(product, { name: product.category_name });
  const palletUnitPrice = palletQuantity
    ? getPalletUnitPrice(unitPrice, resolvePalletPricing(product.pallet_pricing))
    : null;
  return { unitPrice, palletQuantity, palletUnitPrice, watts: parseWatts(product.name) };
}

function buildHook(product: ListingProduct, kind: ProductKind, angle: ListingAngle, facts: PriceFacts): string {
  const brand = inferBrand(product.name);
  const kwh = parseKwh(product.name);
  const bestPanelPrice = facts.palletUnitPrice ?? facts.unitPrice;
  const perWatt = facts.watts ? ` (${formatMoney(Math.round((bestPanelPrice / facts.watts) * 100) / 100)}/W)` : '';

  switch (angle) {
    case 'deal':
      if (kind === 'panel') {
        return `Brand-new ${facts.watts ? `${facts.watts}W ` : ''}${brand} panels at wholesale pallet pricing${perWatt}. Buy a few or a full pallet.`;
      }
      return `Brand-new ${brand} gear at wholesale pricing, the same equipment installers use without the installer markup.`;
    case 'backup':
      if (kind === 'battery') {
        return `${kwh ? `${kwh} of stored power on your wall. ` : ''}Next time the power goes out, your fridge, furnace fan, lights and Wi-Fi keep running. No generator noise, no gas cans.`;
      }
      return 'When the grid goes down, keep your fridge, furnace fan, lights and Wi-Fi running. Quiet, automatic backup with no gas cans.';
    case 'savings':
      if (kind === 'plugin_kit') {
        return 'Plug-in solar: set the panels in your yard or on a patio, plug in, and start offsetting your power bill the same afternoon.';
      }
      return 'Power rates keep climbing. Making your own electricity locks in your price for decades instead of paying whatever the utility charges next year.';
    case 'diy':
      return 'Do it yourself and keep the thousands an installer would charge. We help DIYers pick compatible parts every day, so just ask.';
    case 'offgrid':
      return 'Cabin, shop, RV pad or homestead: make your own power where the grid does not reach, or where hooking up costs a fortune.';
  }
}

function buildTitleSuffix(kind: ProductKind, angle: ListingAngle, facts: PriceFacts): string {
  switch (angle) {
    case 'deal':
      return kind === 'panel' && facts.palletUnitPrice !== null
        ? `${formatMoney(facts.palletUnitPrice)}/ea by Pallet`
        : 'New, Wholesale Price';
    case 'backup':
      return 'Home Backup Power';
    case 'savings':
      return 'Cut Your Power Bill';
    case 'diy':
      return 'DIY Solar';
    case 'offgrid':
      return 'Off-Grid Ready';
  }
}

function buildTitle(product: ListingProduct, kind: ProductKind, angle: ListingAngle, facts: PriceFacts, max: number): string {
  const base = compactName(product.name);
  const withSuffix = `${base} - ${buildTitleSuffix(kind, angle, facts)}`;
  if (withSuffix.length <= max) return withSuffix;
  return truncateAtWord(base, max);
}

function buildPriceLines(facts: PriceFacts): string[] {
  if (facts.palletQuantity && facts.palletUnitPrice !== null) {
    const palletTotal = Math.round(facts.palletQuantity * facts.palletUnitPrice * 100) / 100;
    const lines = [
      `💲 ${formatMoney(facts.unitPrice)} per panel, or ${formatMoney(facts.palletUnitPrice)} per panel by the pallet`,
      `📦 Full pallet: ${facts.palletQuantity} panels for ${formatMoney(palletTotal)}`,
    ];
    if (facts.watts) {
      const kw = Math.round((facts.palletQuantity * facts.watts) / 100) / 10;
      lines[1] += ` (${kw} kW)`;
    }
    return lines;
  }
  return [`💲 ${formatMoney(facts.unitPrice)}`];
}

function buildHighlights(product: ListingProduct, maxChars: number): string[] {
  const lines = htmlToPlainLines(product.description || '');
  const picked: string[] = [];
  let used = 0;
  for (const line of lines) {
    const text = line.startsWith('• ') ? line : `• ${line}`;
    if (used + text.length > maxChars) {
      if (!picked.length) picked.push(truncateAtWord(text, maxChars));
      break;
    }
    picked.push(text);
    used += text.length + 1;
  }
  return picked;
}

function productUrl(product: ListingProduct, siteUrl?: string): string | null {
  if (!siteUrl || !product.slug) return null;
  return `${siteUrl.replace(/\/+$/, '')}/product/${product.slug}`;
}

export function generateListingCopy(product: ListingProduct, options: ListingCopyOptions): ListingCopy {
  const kind = getProductKind(product);
  const facts = getPriceFacts(product);
  const limits = CHANNEL_LIMITS[options.channel];
  // Lead with the pallet price on deal listings so the price matches the headline.
  const price = options.angle === 'deal' && facts.palletUnitPrice !== null ? facts.palletUnitPrice : facts.unitPrice;

  const sections: string[] = [buildHook(product, kind, options.angle, facts), buildPriceLines(facts).join('\n')];

  if (product.components?.length) {
    sections.push(["What's included:", ...product.components.map(c => `• ${c.quantity} x ${c.name}`)].join('\n'));
  }

  const highlights = buildHighlights(product, 900);
  if (highlights.length) sections.push(['Highlights:', ...highlights].join('\n'));

  sections.push(`🚚 ${options.logistics?.trim() || DEFAULT_LOGISTICS}`);

  if (options.channel === 'ksl') {
    const url = productUrl(product, options.siteUrl);
    sections.push(
      [url ? `Full specs and datasheet: ${url}` : null, 'Questions? Text or message anytime. Happy to help you size a system.']
        .filter(Boolean)
        .join('\n')
    );
  } else {
    // Marketplace commerce policy discourages directing buyers off Facebook, so keep the CTA in Messenger.
    sections.push('Message me with your project and I will help you size a system. Spec sheets available on request.');
  }

  if (product.sku) sections.push(`Model: ${product.sku}`);

  return {
    title: buildTitle(product, kind, options.angle, facts, limits.title),
    price,
    description: sections.join('\n\n'),
  };
}

/** True when a posted listing is old enough that the channel expects a renewal. */
export function isRenewalDue(channel: ListingChannel, postedAt: string | Date | null | undefined, now = new Date()): boolean {
  if (!postedAt) return false;
  const posted = new Date(postedAt);
  if (Number.isNaN(posted.getTime())) return false;
  const ageDays = (now.getTime() - posted.getTime()) / 86_400_000;
  return ageDays >= CHANNEL_LIMITS[channel].renewAfterDays;
}
