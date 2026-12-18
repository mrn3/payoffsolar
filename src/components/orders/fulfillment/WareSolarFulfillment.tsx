'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { FaCheck, FaCheckCircle, FaCopy, FaEnvelope, FaExclamationTriangle, FaExternalLinkAlt, FaSms, FaSpinner } from 'react-icons/fa';
import {
  WARE_SOLAR_CHECKOUT_EMAIL,
  WARE_SOLAR_COST_CATEGORY,
  buildWareSolarCheckoutUrl,
  buildWareSolarPlan,
  splitName,
  type WareSolarOrderItem,
  type WareSolarProductMapping,
  type WareSolarShippingAddress,
} from '@/lib/fulfillment/wareSolar';
import { buildShipmentNotice, buildSmsHref } from '@/lib/fulfillment/shipmentNotice';
import { getStateCode } from '@/lib/utils/states';

interface WareSolarSetup {
  order: { id: string; total: number };
  contact: { name: string; email: string; phone: string; address: string; city: string; state: string; zip: string };
  items: WareSolarOrderItem[];
  mappings: WareSolarProductMapping[];
  previousOrders: Array<{ orderNumber: string | null; price: number | null; created_at: string }>;
}

const inputClass =
  'block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-green-500 focus:outline-none focus:ring-1 focus:ring-green-500';
const primaryButton =
  'inline-flex items-center justify-center rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50';
const secondaryButton =
  'inline-flex items-center justify-center rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50';

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data as T;
}

function toProvince(state: string): string {
  const value = state.trim();
  if (/^[a-z]{2}$/i.test(value)) return value.toUpperCase();
  return getStateCode(value) || value;
}

function addressFromContact(contact: WareSolarSetup['contact']): WareSolarShippingAddress {
  const { firstName, lastName } = splitName(contact.name);
  return {
    firstName,
    lastName,
    address1: contact.address,
    address2: '',
    city: contact.city,
    province: toProvince(contact.state),
    zip: contact.zip,
    country: 'US',
    phone: contact.phone,
  };
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="ml-2 inline-flex items-center text-xs text-gray-500 hover:text-gray-800"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <FaCheck className="mr-1 h-3 w-3 text-green-600" /> : <FaCopy className="mr-1 h-3 w-3" />}
      {copied ? 'Copied' : `Copy ${label}`}
    </button>
  );
}

function MappingForm({
  productId,
  mapping,
  onSaved,
  onCancel,
}: {
  productId: string;
  mapping: WareSolarProductMapping | null;
  onSaved: (mapping: WareSolarProductMapping) => void;
  onCancel: () => void;
}) {
  const [url, setUrl] = useState(mapping?.product_url || '');
  const [code, setCode] = useState(mapping?.discount_code || '');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const data = await api<{ mapping: WareSolarProductMapping }>('/api/fulfillment/ware-solar/products', {
        method: 'PUT',
        body: JSON.stringify({ productId, productUrl: url, discountCode: code || null }),
      });
      toast.success('ware.solar product saved');
      onSaved(data.mapping);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-2 grid grid-cols-1 gap-2 rounded-md bg-gray-50 p-3 sm:grid-cols-6">
      <input
        className={`${inputClass} sm:col-span-4`}
        placeholder="https://ware.solar/products/…"
        value={url}
        onChange={e => setUrl(e.target.value)}
        aria-label="ware.solar product link"
      />
      <input
        className={`${inputClass} sm:col-span-2`}
        placeholder="Promo code"
        value={code}
        onChange={e => setCode(e.target.value)}
        aria-label="Promo code"
      />
      <div className="flex gap-2 sm:col-span-6">
        <button type="button" className={primaryButton} onClick={save} disabled={saving || !url.trim()}>
          {saving && <FaSpinner className="mr-2 h-3 w-3 animate-spin" />}
          Save
        </button>
        <button type="button" className={secondaryButton} onClick={onCancel} disabled={saving}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export default function WareSolarFulfillment({ orderId }: { orderId: string }) {
  const router = useRouter();
  const [setup, setSetup] = useState<WareSolarSetup | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mappings, setMappings] = useState<WareSolarProductMapping[]>([]);
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [address, setAddress] = useState<WareSolarShippingAddress | null>(null);

  const [orderNumber, setOrderNumber] = useState('');
  const [totalPaid, setTotalPaid] = useState('');
  const [shippingPaid, setShippingPaid] = useState('');
  const [saving, setSaving] = useState(false);
  const [recorded, setRecorded] = useState<{ orderNumber: string; profit: number | null } | null>(null);
  const [emailing, setEmailing] = useState(false);
  // Apple's Messages app separates the sms: body differently from other platforms.
  const [apple] = useState(() => typeof navigator === 'undefined' || /Mac|iPhone|iPad/i.test(navigator.userAgent));

  useEffect(() => {
    let cancelled = false;
    api<WareSolarSetup>(`/api/orders/${orderId}/fulfillment/ware-solar`)
      .then(data => {
        if (cancelled) return;
        setSetup(data);
        setMappings(data.mappings);
        setAddress(addressFromContact(data.contact));
      })
      .catch(e => !cancelled && setLoadError(e instanceof Error ? e.message : 'Could not load the order'));
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  const plan = useMemo(() => (setup ? buildWareSolarPlan(setup.items, mappings) : null), [setup, mappings]);
  const checkoutUrl = useMemo(() => {
    if (!plan?.cart.length || !address) return null;
    return buildWareSolarCheckoutUrl(plan.cart, plan.discountCodes, address);
  }, [plan, address]);

  if (loadError) {
    return <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{loadError}</div>;
  }
  if (!setup || !plan || !address) {
    return (
      <div className="flex items-center text-sm text-gray-500">
        <FaSpinner className="mr-2 h-4 w-4 animate-spin" /> Loading order…
      </div>
    );
  }

  const missingAddress = (['lastName', 'address1', 'city', 'province', 'zip'] as const).filter(key => !address[key].trim());
  const setField = (key: keyof WareSolarShippingAddress) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setAddress({ ...address, [key]: e.target.value });

  const saveMapping = (mapping: WareSolarProductMapping) => {
    setMappings(prev => [...prev.filter(m => m.product_id !== mapping.product_id), mapping]);
    setEditingProductId(null);
  };

  const record = async () => {
    if (!checkoutUrl) return;
    setSaving(true);
    try {
      const data = await api<{ profit: number | null }>(`/api/orders/${orderId}/fulfillment/ware-solar`, {
        method: 'POST',
        body: JSON.stringify({
          orderNumber,
          totalPaid: Number(totalPaid),
          shippingPaid: Number(shippingPaid || 0),
          cart: plan.cart.map(line => ({ variant_id: line.variant_id, quantity: line.quantity })),
          discountCodes: plan.discountCodes,
        }),
      });
      setRecorded({ orderNumber: orderNumber.trim().replace(/^#/, ''), profit: data.profit });
      toast.success('ware.solar order saved');
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save the order');
    } finally {
      setSaving(false);
    }
  };

  const emailCustomer = async () => {
    setEmailing(true);
    try {
      const data = await api<{ sentTo: string }>(`/api/orders/${orderId}/shipment-notice`, {
        method: 'POST',
        body: JSON.stringify({ kind: 'placed' }),
      });
      toast.success(`Emailed ${data.sentTo}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not send the email');
    } finally {
      setEmailing(false);
    }
  };

  if (recorded) {
    const placedText = buildShipmentNotice({ kind: 'placed', customerName: setup.contact.name }).text;
    return (
      <div className="space-y-4 text-sm">
        <div className="flex items-start rounded-md border border-green-200 bg-green-50 p-3 text-green-800">
          <FaCheckCircle className="mr-2 mt-0.5 h-4 w-4 flex-shrink-0" />
          <div>
            Saved ware.solar order #{recorded.orderNumber}. The cost is on the order&apos;s breakdown
            {recorded.profit !== null && <> and profit is now ${recorded.profit.toFixed(2)}</>}.
          </div>
        </div>
        <div>
          <p className="mb-2 font-medium text-gray-900">Let {setup.contact.name || 'the customer'} know it&apos;s ordered</p>
          <p className="mb-3 rounded-md bg-gray-50 p-3 text-gray-700">{placedText}</p>
          <div className="flex flex-wrap gap-2">
            {setup.contact.phone && (
              <a href={buildSmsHref(setup.contact.phone, placedText, apple)} className={secondaryButton}>
                <FaSms className="mr-2 h-4 w-4" /> Text from my phone
              </a>
            )}
            {setup.contact.email && (
              <button type="button" className={secondaryButton} onClick={emailCustomer} disabled={emailing}>
                {emailing ? <FaSpinner className="mr-2 h-3 w-3 animate-spin" /> : <FaEnvelope className="mr-2 h-4 w-4" />}
                Email {setup.contact.email}
              </button>
            )}
          </div>
        </div>
        <p className="text-gray-600">
          When ware.solar emails you the tracking number, paste it (or the whole email) into this order&apos;s
          <strong> Tracking</strong> card and send it to the customer from there. It links straight to UPS, no Shop app needed.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 text-sm">
      {setup.previousOrders.length > 0 && (
        <div className="flex items-start rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-800">
          <FaExclamationTriangle className="mr-2 mt-0.5 h-4 w-4 flex-shrink-0" />
          <span>
            Already ordered on ware.solar for this order:{' '}
            {setup.previousOrders.map(o => `#${o.orderNumber}${o.price != null ? ` ($${o.price.toFixed(2)})` : ''}`).join(', ')}.
            Only continue if something is still missing.
          </span>
        </div>
      )}

      <section>
        <h4 className="mb-2 font-medium text-gray-900">1. What to order</h4>
        <ul className="divide-y divide-gray-100 rounded-md border border-gray-200">
          {plan.lines.map((line, index) => (
            <li key={`${line.product_id}-${index}`} className="px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-medium text-gray-900">{line.quantity} × {line.product_name}</span>
                  {line.from_bundle && <span className="ml-2 text-xs text-gray-500">from {line.from_bundle}</span>}
                </div>
                {line.mapping ? (
                  <div className="flex items-center gap-2">
                    {line.mapping.discount_code && (
                      <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800">
                        {line.mapping.discount_code}
                      </span>
                    )}
                    <a href={line.mapping.product_url} target="_blank" rel="noopener noreferrer" className="text-xs text-blue-600 hover:text-blue-800">
                      ware.solar <FaExternalLinkAlt className="inline h-2.5 w-2.5" />
                    </a>
                    <button type="button" className="text-xs text-gray-500 hover:text-gray-800" onClick={() => setEditingProductId(line.product_id)}>
                      Edit
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-gray-500">Not from ware.solar</span>
                    <button type="button" className="text-xs text-blue-600 hover:text-blue-800" onClick={() => setEditingProductId(line.product_id)}>
                      Buy from ware.solar
                    </button>
                  </div>
                )}
              </div>
              {editingProductId === line.product_id && (
                <MappingForm
                  productId={line.product_id}
                  mapping={line.mapping}
                  onSaved={saveMapping}
                  onCancel={() => setEditingProductId(null)}
                />
              )}
            </li>
          ))}
          {!plan.lines.length && <li className="px-3 py-2 text-gray-500">This order has no products.</li>}
        </ul>
        {plan.discountCodes.length > 0 && (
          <p className="mt-2 text-gray-600">Promo codes applied automatically: {plan.discountCodes.join(', ')}</p>
        )}
      </section>

      <section>
        <h4 className="mb-2 font-medium text-gray-900">2. Ship to</h4>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-6">
          <input className={`${inputClass} sm:col-span-3`} value={address.firstName} onChange={setField('firstName')} placeholder="First name" aria-label="First name" />
          <input className={`${inputClass} sm:col-span-3`} value={address.lastName} onChange={setField('lastName')} placeholder="Last name" aria-label="Last name" />
          <input className={`${inputClass} col-span-2 sm:col-span-4`} value={address.address1} onChange={setField('address1')} placeholder="Address" aria-label="Address" />
          <input className={`${inputClass} col-span-2 sm:col-span-2`} value={address.address2} onChange={setField('address2')} placeholder="Apt, suite (optional)" aria-label="Apartment or suite" />
          <input className={`${inputClass} sm:col-span-3`} value={address.city} onChange={setField('city')} placeholder="City" aria-label="City" />
          <input className={`${inputClass} sm:col-span-1`} value={address.province} onChange={setField('province')} placeholder="State" aria-label="State" />
          <input className={`${inputClass} sm:col-span-2`} value={address.zip} onChange={setField('zip')} placeholder="ZIP" aria-label="ZIP code" />
        </div>
        {address.phone && (
          <p className="mt-2 text-gray-600">
            Phone (checkout can&apos;t prefill it): {address.phone}
            <CopyButton text={address.phone} label="phone" />
          </p>
        )}
        {missingAddress.length > 0 && (
          <p className="mt-2 text-amber-700">Fill in the missing address fields before checking out.</p>
        )}
      </section>

      <section>
        <h4 className="mb-2 font-medium text-gray-900">3. Check out on ware.solar</h4>
        {checkoutUrl ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {missingAddress.length ? (
                <button type="button" className={primaryButton} disabled>
                  Open ware.solar checkout
                </button>
              ) : (
                <>
                  <a href={checkoutUrl} target="_blank" rel="noopener noreferrer" className={primaryButton}>
                    Open ware.solar checkout <FaExternalLinkAlt className="ml-2 h-3 w-3" />
                  </a>
                  <CopyButton text={checkoutUrl} label="link (to open in Safari)" />
                </>
              )}
            </div>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-gray-600">
              <li>The cart, promo codes and shipping address are filled in. Order emails go to {WARE_SOLAR_CHECKOUT_EMAIL}.</li>
              <li>
                <strong>Check “Ship to” says {address.firstName} {address.lastName}, {address.city}.</strong> If you&apos;re signed in to
                Shop it can swap in your own saved address.
              </li>
              <li>
                Pay with Apple Pay in <strong>Safari</strong> (Touch ID, no phone scan), or with the card your browser or password
                manager saves. Your card is never stored in this app.
              </li>
            </ul>
          </>
        ) : (
          <p className="text-gray-500">Nothing on this order is bought from ware.solar yet. Use “Buy from ware.solar” above.</p>
        )}
      </section>

      {checkoutUrl && (
        <section>
          <h4 className="mb-2 font-medium text-gray-900">4. After paying, save the ware.solar order</h4>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block">
              <span className="text-gray-500">Order number</span>
              <input className={inputClass} value={orderNumber} onChange={e => setOrderNumber(e.target.value)} placeholder="e.g. 3349" />
            </label>
            <label className="block">
              <span className="text-gray-500">Total paid</span>
              <input className={inputClass} value={totalPaid} onChange={e => setTotalPaid(e.target.value)} inputMode="decimal" placeholder="345.23" />
            </label>
            <label className="block">
              <span className="text-gray-500">Shipping (part of the total)</span>
              <input className={inputClass} value={shippingPaid} onChange={e => setShippingPaid(e.target.value)} inputMode="decimal" placeholder="16.84" />
            </label>
          </div>
          <p className="mt-2 text-gray-500">
            Items go on {WARE_SOLAR_COST_CATEGORY} and shipping on Shipping, replacing the checkout estimates, and profit is rebalanced.
          </p>
          <button
            type="button"
            className={`${primaryButton} mt-3`}
            onClick={record}
            disabled={saving || !orderNumber.trim() || !(Number(totalPaid) > 0)}
          >
            {saving && <FaSpinner className="mr-2 h-3 w-3 animate-spin" />}
            Save ware.solar order
          </button>
        </section>
      )}
    </div>
  );
}
