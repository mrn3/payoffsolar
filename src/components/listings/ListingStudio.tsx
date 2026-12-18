'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FaCheck, FaCopy, FaDownload, FaExternalLinkAlt, FaSpinner } from 'react-icons/fa';
import {
  CHANNEL_LIMITS,
  DEFAULT_LOGISTICS,
  LISTING_ANGLES,
  LISTING_CHANNELS,
  generateListingCopy,
  suggestAngles,
  type ListingAngle,
  type ListingChannel,
} from '@/lib/marketing/listingCopy';
import {
  ACTION_BADGE_CLASSES,
  CHANNEL_INFO,
  getChannelListing,
  getListingAction,
  sortByQueue,
  type ListingActionKind,
  type QueueProduct,
} from '@/lib/marketing/listingQueue';

interface ListingsProduct extends QueueProduct {
  sku: string;
  first_image_url: string | null;
}

interface ListingsData {
  products: ListingsProduct[];
  siteUrl: string;
}

interface ProductDetails {
  description: string;
  images: string[];
  components: Array<{ name: string; quantity: number }>;
}

type QueueFilter = 'todo' | 'live' | 'all';

const LOGISTICS_STORAGE_KEY = 'listingStudio.logistics';

const PRIMARY_LABEL: Record<ListingActionKind, string> = {
  take_down: 'Mark ended',
  update_price: 'Mark price updated',
  renew: 'Mark renewed',
  post: 'Mark as posted',
  live: 'Mark renewed',
  idle: 'Mark as posted',
};

async function fetchListings(): Promise<ListingsData> {
  const response = await fetch('/api/listings');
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

export default function ListingStudio({
  initialProductId,
  initialChannel,
}: {
  initialProductId?: string;
  initialChannel?: ListingChannel;
}) {
  const [products, setProducts] = useState<ListingsProduct[]>([]);
  const [siteUrl, setSiteUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [channel, setChannel] = useState<ListingChannel>(initialChannel || 'facebook_marketplace');
  const [filter, setFilter] = useState<QueueFilter>('todo');
  const [search, setSearch] = useState('');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Copy is generated from the product as selected, so reloading the list after a save keeps edits.
  const [copySource, setCopySource] = useState<ListingsProduct | null>(null);
  const [details, setDetails] = useState<ProductDetails | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [angle, setAngle] = useState<ListingAngle>('deal');
  const [logistics, setLogistics] = useState(
    () => (typeof window !== 'undefined' && window.localStorage.getItem(LOGISTICS_STORAGE_KEY)) || DEFAULT_LOGISTICS
  );

  const [title, setTitle] = useState('');
  const [price, setPrice] = useState('');
  const [description, setDescription] = useState('');
  const [listingUrl, setListingUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const selected = products.find(p => p.id === selectedId) || null;
  const channelInfo = CHANNEL_INFO[channel];
  const limits = CHANNEL_LIMITS[channel];

  // Regenerates the editable copy whenever an input changes, replacing manual edits.
  const regenerate = (next: {
    source?: ListingsProduct | null;
    details?: ProductDetails | null;
    channel?: ListingChannel;
    angle?: ListingAngle;
    logistics?: string;
    siteUrl?: string;
  }) => {
    const source = next.source !== undefined ? next.source : copySource;
    const productDetails = next.details !== undefined ? next.details : details;
    if (!source || !productDetails) return;
    const copy = generateListingCopy(
      { ...source, description: productDetails.description, components: productDetails.components },
      {
        channel: next.channel || channel,
        angle: next.angle || angle,
        siteUrl: next.siteUrl ?? siteUrl,
        logistics: next.logistics ?? logistics,
      }
    );
    setTitle(copy.title);
    setPrice(String(copy.price));
    setDescription(copy.description);
  };

  const selectProduct = async (
    product: ListingsProduct,
    options: { channel?: ListingChannel; siteUrl?: string; notice?: string | null } = {}
  ) => {
    const productChannel = options.channel || channel;
    const productAngle = suggestAngles(product)[0];
    setSelectedId(product.id);
    setCopySource(product);
    setAngle(productAngle);
    setListingUrl(getChannelListing(product, productChannel)?.listing_url || '');
    setNotice(options.notice ?? null);
    setDetails(null);
    setDetailsLoading(true);
    try {
      const response = await fetch(`/api/listings/${product.id}`);
      if (!response.ok) throw new Error('Failed to load product details');
      const productDetails: ProductDetails = await response.json();
      setDetails(productDetails);
      regenerate({
        source: product,
        details: productDetails,
        angle: productAngle,
        channel: productChannel,
        siteUrl: options.siteUrl,
      });
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to load product details');
    } finally {
      setDetailsLoading(false);
    }
  };

  const applyData = useCallback((data: ListingsData) => {
    setProducts(data.products || []);
    setSiteUrl(data.siteUrl || '');
    setError(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchListings()
      .then(data => {
        if (cancelled) return;
        applyData(data);
        const initial = initialProductId && data.products.find(p => p.id === initialProductId);
        if (initial) selectProduct(initial, { siteUrl: data.siteUrl });
      })
      .catch(err => !cancelled && setError(err instanceof Error ? err.message : 'Failed to load products'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // Runs once on mount; selectProduct reads the initial state it needs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyData, initialProductId]);

  const changeChannel = (nextChannel: ListingChannel) => {
    setChannel(nextChannel);
    if (copySource) setListingUrl(getChannelListing(copySource, nextChannel)?.listing_url || '');
    regenerate({ channel: nextChannel });
  };

  const changeAngle = (nextAngle: ListingAngle) => {
    setAngle(nextAngle);
    regenerate({ angle: nextAngle });
  };

  const todoCounts = useMemo(
    () =>
      Object.fromEntries(
        LISTING_CHANNELS.map(c => [c, products.filter(p => getListingAction(p, c).todo).length])
      ) as Record<ListingChannel, number>,
    [products]
  );

  const counts = useMemo(
    () => ({
      todo: todoCounts[channel],
      live: products.filter(p => getChannelListing(p, channel)?.status === 'active').length,
      all: products.length,
    }),
    [products, channel, todoCounts]
  );

  const visibleProducts = useMemo(() => {
    const term = search.trim().toLowerCase();
    return sortByQueue(products, channel)
      .filter(p => !term || p.name.toLowerCase().includes(term) || p.sku?.toLowerCase().includes(term))
      .filter(p => {
        if (filter === 'todo') return getListingAction(p, channel).todo;
        if (filter === 'live') return getChannelListing(p, channel)?.status === 'active';
        return true;
      }) as ListingsProduct[];
  }, [products, search, filter, channel]);

  const recordListing = async (status: 'active' | 'ended') => {
    if (!selected) return;
    setSaving(true);
    setNotice(null);
    try {
      const response = await fetch('/api/listings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: selected.id,
          channel,
          status,
          listingUrl,
          ...(status === 'active' && { title, description, price }),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Failed to save');

      const data = await fetchListings();
      applyData(data);
      const savedMessage = `Saved ${selected.name} as ${status === 'active' ? 'live' : 'ended'}.`;
      const next = sortByQueue(data.products, channel).find(
        p => p.id !== selected.id && getListingAction(p, channel).todo
      ) as ListingsProduct | undefined;
      if (next) {
        await selectProduct(next, { notice: `${savedMessage} Next up:` });
      } else {
        setSelectedId(null);
        setCopySource(null);
        setNotice(`${savedMessage} Everything on ${channelInfo.label} is up to date.`);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Failed to save');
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

  const action = selected ? getListingAction(selected, channel) : null;
  const selectedListing = selected ? getChannelListing(selected, channel) : undefined;
  const isLive = selectedListing?.status === 'active';
  const openUrl = action?.kind === 'post' || action?.kind === 'idle' || !isLive
    ? channelInfo.postUrl
    : selectedListing?.listing_url || channelInfo.manageUrl;
  const suggested = selected ? suggestAngles(selected) : [];
  const orderedAngles = [
    ...LISTING_ANGLES.filter(a => suggested.includes(a.key)).sort((a, b) => suggested.indexOf(a.key) - suggested.indexOf(b.key)),
    ...LISTING_ANGLES.filter(a => !suggested.includes(a.key)),
  ];
  const photos = (details?.images || []).slice(0, limits.photos);
  const feedUrl = `${siteUrl}/api/feed/google-shopping`;

  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-md shadow-sm" role="group">
        {LISTING_CHANNELS.map((c, i) => (
          <button
            key={c}
            type="button"
            onClick={() => changeChannel(c)}
            className={`border px-4 py-2 text-sm font-medium ${i === 0 ? 'rounded-l-md' : '-ml-px rounded-r-md'} ${
              channel === c ? 'border-green-600 bg-green-600 text-white' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
            }`}
          >
            {CHANNEL_INFO[c].label}
            {todoCounts[c] > 0 && (
              <span className={`ml-2 rounded-full px-2 py-0.5 text-xs ${channel === c ? 'bg-white/20' : 'bg-gray-100'}`}>
                {todoCounts[c]}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <div className="space-y-4 lg:col-span-2">
          <div className="rounded-lg bg-white shadow">
            <div className="space-y-3 border-b border-gray-200 p-4">
              <div className="flex flex-wrap gap-2 text-sm">
                {([
                  ['todo', 'To do'],
                  ['live', 'Live'],
                  ['all', 'All products'],
                ] as Array<[QueueFilter, string]>).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilter(key)}
                    className={`rounded-full px-3 py-1 ${filter === key ? 'bg-green-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
                  >
                    {label} ({counts[key]})
                  </button>
                ))}
              </div>
              <input
                type="search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search products"
                className="block w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-900 focus:border-green-500 focus:ring-green-500"
              />
              <p className="text-xs text-gray-500">
                Take-downs first, then price changes, renewals, and new posts, with best sellers first.
              </p>
            </div>
            <ul className="max-h-[65vh] divide-y divide-gray-100 overflow-y-auto">
              {visibleProducts.map(product => {
                const rowAction = getListingAction(product, channel);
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
                          ${Number(product.price).toLocaleString()} · {product.stock_quantity} in stock · $
                          {Math.round(product.revenue_180d).toLocaleString()} sold (180d)
                        </p>
                      </div>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${ACTION_BADGE_CLASSES[rowAction.kind]}`}>
                        {rowAction.label}
                      </span>
                    </button>
                  </li>
                );
              })}
              {!visibleProducts.length && (
                <li className="px-4 py-8 text-center text-sm text-gray-500">
                  {filter === 'todo' ? `Nothing to do on ${channelInfo.label}. Nice work.` : 'No products match.'}
                </li>
              )}
            </ul>
          </div>

          <details className="rounded-lg bg-white p-4 text-sm text-gray-700 shadow">
            <summary className="cursor-pointer font-medium text-gray-900">Automatic channels (no posting needed)</summary>
            <p className="mt-2">
              Your catalog feed updates itself from your products, prices and stock. Add it once to each service and
              they re-read it on a schedule:
            </p>
            <div className="mt-2 flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded bg-gray-100 px-2 py-1 text-xs">{feedUrl}</code>
              <CopyButton text={feedUrl} label="URL" />
            </div>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-gray-600">
              <li>
                <strong>Google Merchant Center</strong> → Products → Add product source → scheduled file fetch: free
                listings on Google Shopping.
              </li>
              <li>
                <strong>Meta Commerce Manager</strong> → Catalog → Data sources → Scheduled feed: powers your Facebook &amp;
                Instagram shop and catalog ads. (Meta does not allow apps to post Marketplace listings, so those stay above.)
              </li>
            </ul>
          </details>
        </div>

        <div className="rounded-lg bg-white p-5 shadow lg:col-span-3">
          {notice && (
            <div className="mb-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{notice}</div>
          )}
          {!selected || !action ? (
            <div className="py-16 text-center text-sm text-gray-500">
              Pick a product to get a ready-to-post {channelInfo.label} listing.
            </div>
          ) : detailsLoading || !details ? (
            <div className="flex items-center justify-center py-16 text-gray-500">
              <FaSpinner className="mr-2 h-5 w-5 animate-spin" /> Preparing listing…
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold text-gray-900">{selected.name}</h2>
                  <p className="text-xs text-gray-500">
                    {selected.stock_quantity} in stock
                    {selectedListing?.listing_url && (
                      <>
                        {' · '}
                        <a href={selectedListing.listing_url} target="_blank" rel="noopener noreferrer" className="text-green-700 hover:underline">
                          view current listing
                        </a>
                      </>
                    )}
                  </p>
                </div>
                <a
                  href={openUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center rounded-md bg-green-600 px-3 py-2 text-sm font-medium text-white hover:bg-green-700"
                >
                  {isLive && action.kind !== 'post' ? 'Open listing on' : 'Post on'} {channelInfo.label}
                  <FaExternalLinkAlt className="ml-2 h-3 w-3" />
                </a>
              </div>

              {action.detail && (
                <div
                  className={`rounded-md px-3 py-2 text-sm ${
                    action.kind === 'take_down' ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'
                  }`}
                >
                  <strong>{action.label}.</strong> {action.detail}
                </div>
              )}

              {action.kind !== 'take_down' && (
                <>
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
                      Try a different angle when you renew and keep the ones that get messages.
                    </p>
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label htmlFor="studio-title" className="text-sm font-medium text-gray-700">
                        Title{' '}
                        <span className={`font-normal ${title.length > limits.title ? 'text-red-600' : 'text-gray-400'}`}>
                          ({title.length}/{limits.title})
                        </span>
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
                      <p className="text-sm text-amber-700">
                        No photos on this product yet. Add some on the product page; listings without photos rarely sell.
                      </p>
                    )}
                  </div>
                </>
              )}

              <div className="space-y-2 rounded-md bg-gray-50 p-4">
                <label htmlFor="studio-url" className="text-sm font-medium text-gray-700">
                  {action.kind === 'take_down'
                    ? `After removing it from ${channelInfo.label}, mark it ended`
                    : action.kind === 'update_price'
                      ? `After changing the price on ${channelInfo.label}, save`
                      : action.kind === 'renew' || action.kind === 'live'
                        ? `After renewing on ${channelInfo.label}, save`
                        : 'After posting, paste the listing link (optional) and save'}
                </label>
                {action.kind !== 'take_down' && (
                  <input
                    id="studio-url"
                    value={listingUrl}
                    onChange={e => setListingUrl(e.target.value)}
                    placeholder={channel === 'ksl' ? 'https://classifieds.ksl.com/listing/…' : 'https://www.facebook.com/marketplace/item/…'}
                    className="block w-full rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-green-500 focus:ring-green-500"
                  />
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => recordListing(action.kind === 'take_down' ? 'ended' : 'active')}
                    className="inline-flex items-center rounded-md bg-green-600 px-3 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50"
                  >
                    {saving ? <FaSpinner className="mr-2 h-3 w-3 animate-spin" /> : <FaCheck className="mr-2 h-3 w-3" />}
                    {PRIMARY_LABEL[action.kind]}
                  </button>
                  {isLive && action.kind !== 'take_down' && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => recordListing('ended')}
                      className="rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                    >
                      Mark ended / sold
                    </button>
                  )}
                </div>
                <p className="text-xs text-gray-500">
                  Saving moves you to the next item. {channelInfo.label} listings come back as “Renew due” after{' '}
                  {limits.renewAfterDays} days, and as “take down” automatically if the product runs out of stock.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
