'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { FaCheck, FaCopy, FaDownload, FaExternalLinkAlt, FaSpinner } from 'react-icons/fa';
import {
  CHANNEL_LIMITS,
  DEFAULT_LOGISTICS,
  LISTING_ANGLES,
  generateListingCopy,
  isRenewalDue,
  suggestAngles,
  type ListingAngle,
  type ListingChannel,
} from '@/lib/marketing/listingCopy';

interface StudioListing {
  channel?: ListingChannel;
  status: string;
  listing_url: string | null;
  last_sync_at: string | null;
}

interface StudioProduct {
  id: string;
  name: string;
  sku: string;
  slug: string | null;
  price: number;
  pallet_quantity: number | null;
  pallet_pricing: unknown;
  is_bundle: number | boolean;
  category_name: string | null;
  first_image_url: string | null;
  stock_quantity: number;
  revenue_180d: number;
  listings: StudioListing[];
}

interface ProductDetails {
  description: string;
  images: string[];
  components: Array<{ name: string; quantity: number }>;
}

type StatusFilter = 'todo' | 'renew' | 'live' | 'all';
type ListingState = { label: string; tone: 'gray' | 'green' | 'amber' | 'red'; needsAction: boolean };

const CHANNELS: Array<{ key: ListingChannel; label: string; postUrl: string; manageUrl: string }> = [
  {
    key: 'facebook_marketplace',
    label: 'Facebook Marketplace',
    postUrl: 'https://www.facebook.com/marketplace/create/item',
    manageUrl: 'https://www.facebook.com/marketplace/you/selling',
  },
  {
    key: 'ksl',
    label: 'KSL Classifieds',
    postUrl: 'https://classifieds.ksl.com/sell',
    manageUrl: 'https://myaccount.ksl.com/listings?vertical=Classifieds',
  },
];

const LOGISTICS_STORAGE_KEY = 'listingStudio.logistics';

const TONE_CLASSES: Record<ListingState['tone'], string> = {
  gray: 'bg-gray-100 text-gray-700',
  green: 'bg-green-100 text-green-800',
  amber: 'bg-amber-100 text-amber-800',
  red: 'bg-red-100 text-red-700',
};

function getListingState(product: StudioProduct, channel: ListingChannel): ListingState {
  const listing = product.listings.find(l => l.channel === channel);
  if (!listing || (listing.status !== 'active' && listing.status !== 'ended')) {
    return { label: 'Not posted', tone: 'gray', needsAction: true };
  }
  if (listing.status === 'ended') return { label: 'Ended', tone: 'red', needsAction: true };
  if (isRenewalDue(channel, listing.last_sync_at)) return { label: 'Renew due', tone: 'amber', needsAction: true };
  const days = listing.last_sync_at
    ? Math.floor((Date.now() - new Date(listing.last_sync_at).getTime()) / 86_400_000)
    : null;
  return { label: days === null ? 'Live' : `Live · ${days}d`, tone: 'green', needsAction: false };
}

interface StudioData {
  products: StudioProduct[];
  siteUrl: string;
}

async function fetchStudioData(): Promise<StudioData> {
  const response = await fetch('/api/listing/studio');
  if (!response.ok) throw new Error('Failed to load products');
  return response.json();
}

function absoluteUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  return `${window.location.origin}${url.startsWith('/') ? '' : '/'}${url}`;
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="inline-flex items-center rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
    >
      {copied ? <FaCheck className="mr-1 h-3 w-3 text-green-600" /> : <FaCopy className="mr-1 h-3 w-3" />}
      {copied ? 'Copied' : `Copy ${label}`}
    </button>
  );
}

export default function ListingStudio() {
  const [products, setProducts] = useState<StudioProduct[]>([]);
  const [siteUrl, setSiteUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [channel, setChannel] = useState<ListingChannel>('facebook_marketplace');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('todo');
  const [inStockOnly, setInStockOnly] = useState(true);
  const [search, setSearch] = useState('');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Copy is generated from the product as selected, so reloading the list after a save keeps edits.
  const [copySource, setCopySource] = useState<StudioProduct | null>(null);
  const [details, setDetails] = useState<ProductDetails | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [angle, setAngle] = useState<ListingAngle>('deal');
  const [logistics, setLogistics] = useState(() =>
    (typeof window !== 'undefined' && window.localStorage.getItem(LOGISTICS_STORAGE_KEY)) || DEFAULT_LOGISTICS
  );

  const [title, setTitle] = useState('');
  const [price, setPrice] = useState('');
  const [description, setDescription] = useState('');
  const [listingUrl, setListingUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const applyStudioData = useCallback((data: StudioData) => {
    setProducts(data.products || []);
    setSiteUrl(data.siteUrl || '');
    setError(null);
  }, []);

  const loadProducts = useCallback(async () => {
    try {
      applyStudioData(await fetchStudioData());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load products');
    }
  }, [applyStudioData]);

  useEffect(() => {
    let cancelled = false;
    fetchStudioData()
      .then(data => !cancelled && applyStudioData(data))
      .catch(err => !cancelled && setError(err instanceof Error ? err.message : 'Failed to load products'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [applyStudioData]);

  const selected = products.find(p => p.id === selectedId) || null;
  const channelInfo = CHANNELS.find(c => c.key === channel)!;
  const limits = CHANNEL_LIMITS[channel];

  const visibleProducts = useMemo(() => {
    const term = search.trim().toLowerCase();
    return products
      .filter(p => !inStockOnly || p.stock_quantity > 0)
      .filter(p => !term || p.name.toLowerCase().includes(term) || p.sku?.toLowerCase().includes(term))
      .filter(p => {
        const state = getListingState(p, channel);
        if (statusFilter === 'todo') return state.needsAction;
        if (statusFilter === 'renew') return state.label === 'Renew due';
        if (statusFilter === 'live') return state.tone === 'green';
        return true;
      })
      .sort((a, b) => b.revenue_180d - a.revenue_180d || a.name.localeCompare(b.name));
  }, [products, inStockOnly, search, statusFilter, channel]);

  // Regenerates the editable copy whenever an input changes, replacing manual edits.
  const regenerate = (next: {
    source?: StudioProduct | null;
    details?: ProductDetails | null;
    channel?: ListingChannel;
    angle?: ListingAngle;
    logistics?: string;
  }) => {
    const source = next.source !== undefined ? next.source : copySource;
    const productDetails = next.details !== undefined ? next.details : details;
    if (!source || !productDetails) return;
    const copy = generateListingCopy(
      { ...source, description: productDetails.description, components: productDetails.components },
      {
        channel: next.channel || channel,
        angle: next.angle || angle,
        siteUrl,
        logistics: next.logistics ?? logistics,
      }
    );
    setTitle(copy.title);
    setPrice(String(copy.price));
    setDescription(copy.description);
  };

  const changeChannel = (nextChannel: ListingChannel) => {
    setChannel(nextChannel);
    if (copySource) setListingUrl(copySource.listings.find(l => l.channel === nextChannel)?.listing_url || '');
    regenerate({ channel: nextChannel });
  };

  const changeAngle = (nextAngle: ListingAngle) => {
    setAngle(nextAngle);
    regenerate({ angle: nextAngle });
  };

  const selectProduct = async (product: StudioProduct) => {
    const productAngle = suggestAngles(product)[0];
    setSelectedId(product.id);
    setCopySource(product);
    setAngle(productAngle);
    setListingUrl(product.listings.find(l => l.channel === channel)?.listing_url || '');
    setSaveMessage(null);
    setDetails(null);
    setDetailsLoading(true);
    try {
      const response = await fetch(`/api/listing/studio/${product.id}`);
      if (!response.ok) throw new Error('Failed to load product details');
      const productDetails: ProductDetails = await response.json();
      setDetails(productDetails);
      regenerate({ source: product, details: productDetails, angle: productAngle });
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : 'Failed to load product details');
    } finally {
      setDetailsLoading(false);
    }
  };

  const recordListing = async (status: 'active' | 'ended') => {
    if (!selected) return;
    setSaving(true);
    setSaveMessage(null);
    try {
      const response = await fetch('/api/listing/studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: selected.id, channel, status, listingUrl, title, description, price }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Failed to save');
      setSaveMessage(status === 'active' ? 'Saved as live. Renewal reminder reset.' : 'Marked as ended.');
      await loadProducts();
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const downloadImages = async (urls: string[]) => {
    for (const url of urls) {
      const link = document.createElement('a');
      link.href = absoluteUrl(url);
      link.download = url.split('/').pop() || 'photo';
      document.body.appendChild(link);
      link.click();
      link.remove();
      // Browsers drop rapid successive downloads, so space them out.
      await new Promise(resolve => setTimeout(resolve, 300));
    }
  };

  const counts = useMemo(() => {
    const states = products.filter(p => !inStockOnly || p.stock_quantity > 0).map(p => getListingState(p, channel));
    return {
      todo: states.filter(s => s.needsAction).length,
      renew: states.filter(s => s.label === 'Renew due').length,
      live: states.filter(s => s.tone === 'green').length,
      all: states.length,
    };
  }, [products, inStockOnly, channel]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16 text-gray-500">
        <FaSpinner className="mr-2 h-5 w-5 animate-spin" /> Loading products…
      </div>
    );
  }

  if (error) {
    return <div className="rounded-md bg-red-50 p-4 text-sm text-red-700">{error}</div>;
  }

  const suggested = selected ? suggestAngles(selected) : [];
  const orderedAngles = [
    ...LISTING_ANGLES.filter(a => suggested.includes(a.key)).sort((a, b) => suggested.indexOf(a.key) - suggested.indexOf(b.key)),
    ...LISTING_ANGLES.filter(a => !suggested.includes(a.key)),
  ];
  const photos = (details?.images || []).slice(0, limits.photos);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-md shadow-sm" role="group">
          {CHANNELS.map((c, i) => (
            <button
              key={c.key}
              type="button"
              onClick={() => changeChannel(c.key)}
              className={`border px-4 py-2 text-sm font-medium ${i === 0 ? 'rounded-l-md' : 'rounded-r-md -ml-px'} ${
                channel === c.key ? 'border-green-600 bg-green-600 text-white' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
        <a href={channelInfo.manageUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center text-sm text-green-700 hover:underline">
          My {channelInfo.label} listings <FaExternalLinkAlt className="ml-1 h-3 w-3" />
        </a>
        <Link href="/dashboard/listings" className="ml-auto text-sm text-gray-600 hover:underline">
          API listing status →
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="rounded-lg bg-white shadow lg:col-span-2">
          <div className="space-y-3 border-b border-gray-200 p-4">
            <div className="flex flex-wrap gap-2 text-sm">
              {([
                ['todo', 'Needs action'],
                ['renew', 'Renew due'],
                ['live', 'Live'],
                ['all', 'All'],
              ] as Array<[StatusFilter, string]>).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`rounded-full px-3 py-1 ${statusFilter === key ? 'bg-green-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
                >
                  {label} ({counts[key]})
                </button>
              ))}
            </div>
            <div className="flex items-center gap-3">
              <input
                type="search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search products"
                className="block w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-900 focus:border-green-500 focus:ring-green-500"
              />
              <label className="flex shrink-0 items-center text-sm text-gray-700">
                <input type="checkbox" checked={inStockOnly} onChange={e => setInStockOnly(e.target.checked)} className="mr-1.5 rounded border-gray-300" />
                In stock
              </label>
            </div>
            <p className="text-xs text-gray-500">Sorted by sales revenue over the last 180 days: list your best sellers first.</p>
          </div>
          <ul className="max-h-[70vh] divide-y divide-gray-100 overflow-y-auto">
            {visibleProducts.map(product => {
              const state = getListingState(product, channel);
              return (
                <li key={product.id}>
                  <button
                    type="button"
                    onClick={() => selectProduct(product)}
                    className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-gray-50 ${selectedId === product.id ? 'bg-green-50' : ''}`}
                  >
                    {product.first_image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={product.first_image_url} alt="" className="h-10 w-10 shrink-0 rounded object-cover" />
                    ) : (
                      <div className="h-10 w-10 shrink-0 rounded bg-gray-100" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-gray-900">{product.name}</p>
                      <p className="text-xs text-gray-500">
                        ${product.price.toLocaleString()} · {product.stock_quantity} in stock · ${Math.round(product.revenue_180d).toLocaleString()} sold
                      </p>
                    </div>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${TONE_CLASSES[state.tone]}`}>{state.label}</span>
                  </button>
                </li>
              );
            })}
            {!visibleProducts.length && <li className="px-4 py-8 text-center text-sm text-gray-500">Nothing here. Nice work.</li>}
          </ul>
        </div>

        <div className="rounded-lg bg-white p-5 shadow lg:col-span-3">
          {!selected ? (
            <div className="py-16 text-center text-sm text-gray-500">
              Pick a product to generate a ready-to-post {channelInfo.label} listing.
            </div>
          ) : detailsLoading || !details ? (
            <div className="flex items-center justify-center py-16 text-gray-500">
              <FaSpinner className="mr-2 h-5 w-5 animate-spin" /> Preparing listing…
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h2 className="text-lg font-semibold text-gray-900">{selected.name}</h2>
                <a
                  href={channelInfo.postUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center rounded-md bg-green-600 px-3 py-2 text-sm font-medium text-white hover:bg-green-700"
                >
                  Open {channelInfo.label} <FaExternalLinkAlt className="ml-2 h-3 w-3" />
                </a>
              </div>

              <div>
                <p className="mb-2 text-sm font-medium text-gray-700">Who is this listing for?</p>
                <div className="flex flex-wrap gap-2">
                  {orderedAngles.map(a => (
                    <button
                      key={a.key}
                      type="button"
                      title={a.description}
                      onClick={() => changeAngle(a.key)}
                      className={`rounded-full border px-3 py-1 text-sm ${
                        angle === a.key
                          ? 'border-green-600 bg-green-600 text-white'
                          : suggested.includes(a.key)
                            ? 'border-green-300 bg-white text-gray-800 hover:bg-green-50'
                            : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50'
                      }`}
                    >
                      {a.label}
                    </button>
                  ))}
                </div>
                <p className="mt-1 text-xs text-gray-500">
                  Post the same product with different angles over time and keep the ones that get messages.
                </p>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label htmlFor="studio-title" className="text-sm font-medium text-gray-700">
                    Title <span className={`font-normal ${title.length > limits.title ? 'text-red-600' : 'text-gray-400'}`}>({title.length}/{limits.title})</span>
                  </label>
                  <CopyButton text={title} label="title" />
                </div>
                <input
                  id="studio-title"
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  className="block w-full rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-green-500 focus:ring-green-500"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label htmlFor="studio-price" className="text-sm font-medium text-gray-700">Price</label>
                  <CopyButton text={price} label="price" />
                </div>
                <input
                  id="studio-price"
                  value={price}
                  onChange={e => setPrice(e.target.value)}
                  inputMode="decimal"
                  className="block w-40 rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-green-500 focus:ring-green-500"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label htmlFor="studio-description" className="text-sm font-medium text-gray-700">
                    Description <span className="font-normal text-gray-400">({description.length} chars; first ~200 show on mobile)</span>
                  </label>
                  <CopyButton text={description} label="description" />
                </div>
                <textarea
                  id="studio-description"
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  rows={14}
                  className="block w-full rounded-md border border-gray-300 px-3 py-2 font-mono text-xs text-gray-900 focus:border-green-500 focus:ring-green-500"
                />
                <details className="mt-2 text-xs text-gray-600">
                  <summary className="cursor-pointer">Pickup / delivery line</summary>
                  <input
                    value={logistics}
                    onChange={e => {
                      setLogistics(e.target.value);
                      window.localStorage.setItem(LOGISTICS_STORAGE_KEY, e.target.value);
                      regenerate({ logistics: e.target.value });
                    }}
                    className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-1.5 text-xs text-gray-900"
                  />
                </details>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-sm font-medium text-gray-700">
                    Photos <span className="font-normal text-gray-400">({photos.length}; {channelInfo.label} allows {limits.photos})</span>
                  </p>
                  {photos.length > 0 && (
                    <button
                      type="button"
                      onClick={() => downloadImages(photos)}
                      className="inline-flex items-center rounded-md border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
                    >
                      <FaDownload className="mr-1 h-3 w-3" /> Download all
                    </button>
                  )}
                </div>
                {photos.length ? (
                  <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
                    {photos.map(url => (
                      <a key={url} href={url} download className="group relative block aspect-square overflow-hidden rounded border border-gray-200">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={url} alt="" className="h-full w-full object-cover" />
                        <span className="absolute inset-0 hidden items-center justify-center bg-black/40 text-white group-hover:flex">
                          <FaDownload />
                        </span>
                      </a>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-amber-700">No photos on this product yet. Add some on the product page; listings without photos rarely sell.</p>
                )}
              </div>

              <div className="space-y-2 rounded-md bg-gray-50 p-4">
                <label htmlFor="studio-url" className="text-sm font-medium text-gray-700">
                  After posting, paste the listing link (optional) and save
                </label>
                <input
                  id="studio-url"
                  value={listingUrl}
                  onChange={e => setListingUrl(e.target.value)}
                  placeholder={channel === 'ksl' ? 'https://classifieds.ksl.com/listing/…' : 'https://www.facebook.com/marketplace/item/…'}
                  className="block w-full rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-green-500 focus:ring-green-500"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => recordListing('active')}
                    className="inline-flex items-center rounded-md bg-green-600 px-3 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50"
                  >
                    <FaCheck className="mr-2 h-3 w-3" />
                    {getListingState(selected, channel).tone === 'gray' ? 'Mark as posted' : 'Mark posted / renewed'}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => recordListing('ended')}
                    className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    Mark ended / sold
                  </button>
                  {saveMessage && <span className="text-sm text-gray-600">{saveMessage}</span>}
                </div>
                <p className="text-xs text-gray-500">
                  {channelInfo.label} listings show “Renew due” after {limits.renewAfterDays} days. Renewing (or re-posting with a fresh first photo) keeps them near the top of search.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
