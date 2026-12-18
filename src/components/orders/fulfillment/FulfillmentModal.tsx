'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { format, parseISO } from 'date-fns';
import toast from 'react-hot-toast';
import { FaArrowLeft, FaCheckCircle, FaExclamationTriangle, FaExternalLinkAlt, FaPlus, FaSpinner, FaSyncAlt, FaTimes, FaTrash, FaTruck } from 'react-icons/fa';
import { FULFILLMENT_PROVIDERS, type FulfillmentProviderId } from '@/lib/fulfillment/providers';
import { getCarrierTrackingUrl } from '@/lib/fulfillment/carrierTracking';
import {
  DEFAULT_INXPRESS_NOTIFICATIONS,
  INXPRESS_ACCESSORIALS,
  formatSenderLabel,
  freightLinesForPanels,
  matchPackageType,
  partialPalletHandlingCost,
  type InxpressAccessorial,
  type InxpressAddress,
  type InxpressCityOption,
  type InxpressFreightLine,
  type InxpressNotificationSettings,
  type InxpressPackageType,
  type InxpressQuoteOption,
  type InxpressSenderOption,
} from '@/lib/fulfillment/inxpress';
import type { InxpressFulfillmentSetup, SuggestedFreightLine } from '@/lib/services/fulfillment/inxpressFulfillment';
import WareSolarFulfillment from './WareSolarFulfillment';

type Step = 'provider' | 'configure' | 'quotes' | 'review' | 'done' | 'ware_solar';

interface BookingResponse {
  shipmentId: string;
  bolNumber: string;
  proNumber: string;
  pickupNumber: string;
  carrierName: string;
  shippingCost: number;
  warnings: string[];
}

interface FulfillmentModalProps {
  orderId: string;
  suggestedProvider: FulfillmentProviderId | null;
  onClose: () => void;
}

const TIME_OPTIONS = Array.from({ length: 27 }, (_, i) => {
  const minutes = 6 * 60 + i * 30;
  const value = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  const hour12 = ((Math.floor(minutes / 60) + 11) % 12) + 1;
  const label = `${hour12}:${String(minutes % 60).padStart(2, '0')} ${minutes < 12 * 60 ? 'AM' : 'PM'}`;
  return { value, label };
});

const timeLabel = (value: string) => TIME_OPTIONS.find(t => t.value === value)?.label || value;
const money = (value: number) => `$${value.toFixed(2)}`;
const prettyDate = (value: string) => {
  try {
    return format(parseISO(value), 'EEE, MMM d, yyyy');
  } catch {
    return value;
  }
};

const inputClass =
  'block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-green-500 focus:outline-none focus:ring-1 focus:ring-green-500';
const primaryButton =
  'inline-flex items-center justify-center rounded-md bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50';
const secondaryButton =
  'inline-flex items-center justify-center rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50';

const describePallets = (l: InxpressFreightLine) => {
  const kind = l.partial ? 'partial pallet' : 'full pallet';
  const count = `${l.pallets} ${kind}${l.pallets === 1 ? '' : 's'}`;
  const panels = l.panels ? `${l.panels} panels, ` : '';
  return `${count} (${panels}${l.weight} lb, ${l.length}×${l.width}×${l.height} in)`;
};

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data as T;
}

export default function FulfillmentModal({ orderId, suggestedProvider, onClose }: FulfillmentModalProps) {
  const router = useRouter();
  const [step, setStep] = useState<Step>('provider');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [setup, setSetup] = useState<InxpressFulfillmentSetup | null>(null);
  const [zip, setZip] = useState('');
  const [cityOptions, setCityOptions] = useState<InxpressCityOption[]>([]);
  const [destination, setDestination] = useState<InxpressCityOption | null>(null);
  const [lines, setLines] = useState<SuggestedFreightLine[]>([]);
  const [accessorials, setAccessorials] = useState<InxpressAccessorial[]>([]);
  const [pickupDate, setPickupDate] = useState('');
  // null ships from the account's default sender (American Warehouse Services)
  const [senderId, setSenderId] = useState<number | null>(null);

  const [quotes, setQuotes] = useState<InxpressQuoteOption[]>([]);
  const [selectedQuoteId, setSelectedQuoteId] = useState<string | null>(null);

  const [receiver, setReceiver] = useState<InxpressAddress | null>(null);
  const [readyTime, setReadyTime] = useState('11:00');
  const [closeTime, setCloseTime] = useState('16:00');
  const [reference, setReference] = useState('');
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [notifications, setNotifications] = useState<InxpressNotificationSettings>(DEFAULT_INXPRESS_NOTIFICATIONS);
  const [confirmed, setConfirmed] = useState(false);

  const [result, setResult] = useState<BookingResponse | null>(null);

  const selectedQuote = quotes.find(q => q.id === selectedQuoteId) || null;
  const packageTypes = useMemo(() => setup?.packageTypes ?? [], [setup]);
  const senders = useMemo(() => setup?.senders ?? [], [setup]);
  const defaultSender = senders.find(s => s.isDefault) ?? null;
  const selectedSender = senders.find(s => s.id === senderId) ?? defaultSender;
  const shipFrom = senders.find(sender => sender.id === senderId)?.address ?? setup?.sender ?? null;
  const shipsFromWarehouse = senderId === null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const startInxpress = async () => {
    setError(null);
    setBusy('Loading order and InXpress account details…');
    try {
      const data = await api<InxpressFulfillmentSetup>(`/api/orders/${orderId}/fulfillment/inxpress`);
      setSetup(data);
      setZip(data.destinationZip);
      setCityOptions(data.cityOptions);
      setDestination(data.destination);
      setLines(data.lines);
      setAccessorials(data.accessorials);
      setPickupDate(data.pickupDate);
      setSenderId(null);
      setReceiver(data.receiver);
      setReadyTime(data.readyTime);
      setCloseTime(data.closeTime);
      setReference(data.reference);
      setStep('configure');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const lookupZip = async () => {
    if (!/^\d{5}$/.test(zip)) {
      setError('Enter a 5-digit ZIP code');
      return;
    }
    setError(null);
    setBusy('Looking up ZIP code…');
    try {
      const { options } = await api<{ options: InxpressCityOption[] }>(`/api/fulfillment/inxpress/postal-codes?zip=${zip}`);
      setCityOptions(options);
      setDestination(options[0] || null);
      if (options.length === 0) setError(`No cities found for ZIP ${zip}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const reloadPackageTypes = async () => {
    setError(null);
    setBusy('Refreshing InXpress package types…');
    try {
      const { packageTypes: fresh } = await api<{ packageTypes: InxpressPackageType[] }>('/api/fulfillment/inxpress/package-types', {
        method: 'POST',
      });
      setSetup(prev => (prev ? { ...prev, packageTypes: fresh } : prev));
      let matched = 0;
      const nextLines = lines.map(line => {
        if (line.packageTypeId && fresh.some(p => p.id === line.packageTypeId)) return line;
        const pkg = matchPackageType(line.label, fresh);
        if (pkg) matched++;
        return { ...line, packageTypeId: pkg?.id ?? null };
      });
      setLines(nextLines);
      toast.success(`Loaded ${fresh.length} package types${matched ? `, matched ${matched} line${matched === 1 ? '' : 's'}` : ''}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const reloadSenders = async () => {
    setError(null);
    setBusy('Refreshing WebshipX address book…');
    try {
      const { senders: fresh } = await api<{ senders: InxpressSenderOption[] }>('/api/fulfillment/inxpress/senders', { method: 'POST' });
      setSetup(prev => (prev ? { ...prev, senders: fresh } : prev));
      if (senderId !== null && !fresh.some(s => s.id === senderId)) {
        setSenderId(null);
        toast('The selected address is no longer in WebshipX, so the default was restored');
      } else {
        toast.success(`Loaded ${fresh.length} address${fresh.length === 1 ? '' : 'es'}`);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const updateLine = (key: string, patch: Partial<SuggestedFreightLine>) => {
    setLines(prev => prev.map(line => (line.key === key ? { ...line, ...patch } : line)));
  };

  const changePackageType = (line: SuggestedFreightLine, packageTypeId: number | null) => {
    const pkg = packageTypes.find(p => p.id === packageTypeId);
    updateLine(line.key, {
      packageTypeId,
      // Extra lines default to one full pallet of the chosen panel
      panels: line.quantity > 0 ? line.quantity : pkg?.panelsPerPallet || line.panels,
    });
  };

  const addLine = () => {
    setLines(prev => [...prev, { key: `extra-${Date.now()}`, label: 'Additional pallet', quantity: 0, packageTypeId: null, panels: 0, pallets: 1 }]);
  };

  const freightLinesFor = (line: SuggestedFreightLine): InxpressFreightLine[] => {
    const pkg = packageTypes.find(p => p.id === line.packageTypeId);
    return pkg ? freightLinesForPanels(pkg, { panels: line.panels, pallets: line.pallets }) : [];
  };

  const shipmentPayload = () => ({
    destination,
    lines: lines.map(l => ({ packageTypeId: l.packageTypeId, panels: l.panels, pallets: l.pallets, label: l.label })),
    accessorials,
    pickupDate,
    senderId: senderId ?? undefined,
  });

  const getQuotes = async () => {
    if (!destination) {
      setError('Choose the destination city');
      return;
    }
    if (lines.length === 0 || lines.some(l => !l.packageTypeId)) {
      setError('Choose an InXpress package type for every line');
      return;
    }
    if (lines.some(l => packageTypes.find(p => p.id === l.packageTypeId)?.panelsPerPallet && !(l.panels >= 1))) {
      setError('Enter how many panels to ship on every line');
      return;
    }
    setError(null);
    setBusy('Getting quotes from LTL carriers… this usually takes 5–15 seconds');
    try {
      const data = await api<{ quotes: InxpressQuoteOption[] }>(`/api/orders/${orderId}/fulfillment/inxpress/quotes`, {
        method: 'POST',
        body: JSON.stringify(shipmentPayload()),
      });
      setQuotes(data.quotes);
      setSelectedQuoteId(data.quotes[0]?.id ?? null);
      if (data.quotes.length === 0) setError('No carriers returned a quote for this shipment.');
      setStep('quotes');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const goToReview = () => {
    if (!selectedQuote) return;
    setConfirmed(false);
    setError(null);
    setStep('review');
  };

  const book = async () => {
    if (!selectedQuote || !receiver || !destination) return;
    setError(null);
    setBusy(`Booking ${selectedQuote.carrierName} pickup…`);
    try {
      const data = await api<BookingResponse>(`/api/orders/${orderId}/fulfillment/inxpress/book`, {
        method: 'POST',
        body: JSON.stringify({
          shipment: shipmentPayload(),
          quote: selectedQuote,
          receiver: { ...receiver, city: destination.city, stateCode: destination.stateCode, postalCode: destination.postalCode },
          readyTime,
          closeTime,
          reference,
          specialInstructions,
          notifications,
        }),
      });
      setResult(data);
      setStep('done');
      toast.success('Shipment booked');
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const toggleAccessorial = (code: InxpressAccessorial) => {
    setAccessorials(prev => (prev.includes(code) ? prev.filter(c => c !== code) : [...prev, code]));
  };

  const setNotify = (key: 'pickedUp' | 'inTransit' | 'delivered', who: 'sender' | 'receiver', value: boolean) => {
    setNotifications(prev => ({ ...prev, [key]: { ...prev[key], [who]: value } }));
  };

  const packageTypeName = (id: number | null) => packageTypes.find(p => p.id === id)?.name || '—';
  const handlingCost = partialPalletHandlingCost(lines.flatMap(freightLinesFor));

  const title: Record<Step, string> = {
    provider: 'Fulfill Order',
    configure: 'Ship with InXpress – Shipment',
    quotes: 'Ship with InXpress – Choose a Quote',
    review: 'Ship with InXpress – Review & Book',
    done: 'Shipment Booked',
    ware_solar: 'Order from ware.solar',
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="fulfillment-title">
      <div className="flex min-h-screen items-start justify-center px-4 pt-10 pb-20">
        <div className="fixed inset-0 bg-gray-500 bg-opacity-75" onClick={() => !busy && onClose()} />
        <div className="relative w-full max-w-4xl rounded-lg bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
            <h3 id="fulfillment-title" className="flex items-center text-lg font-medium text-gray-900">
              <FaTruck className="mr-2 h-5 w-5 text-green-600" />
              {title[step]}
            </h3>
            <button type="button" onClick={onClose} disabled={!!busy} className="text-gray-400 hover:text-gray-600" aria-label="Close">
              <FaTimes className="h-5 w-5" />
            </button>
          </div>

          <div className="max-h-[75vh] overflow-y-auto px-6 py-5">
            {error && (
              <div className="mb-4 flex items-start rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                <FaExclamationTriangle className="mr-2 mt-0.5 h-4 w-4 flex-shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {busy && (
              <div className="mb-4 flex items-center rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-blue-700">
                <FaSpinner className="mr-2 h-4 w-4 animate-spin" />
                {busy}
              </div>
            )}

            {step === 'ware_solar' && <WareSolarFulfillment orderId={orderId} />}

            {step === 'provider' && (
              <div className="space-y-3">
                <p className="text-sm text-gray-600">How should this order be fulfilled?</p>
                {FULFILLMENT_PROVIDERS.map(provider => (
                  <div
                    key={provider.id}
                    className={`flex items-center justify-between rounded-lg border p-4 ${
                      provider.id === suggestedProvider ? 'border-green-400 bg-green-50' : 'border-gray-200'
                    }`}
                  >
                    <div>
                      <div className="flex items-center text-sm font-medium text-gray-900">
                        {provider.name}
                        {provider.id === suggestedProvider && (
                          <span className="ml-2 rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800">Suggested</span>
                        )}
                        {!provider.implemented && (
                          <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-600">Coming soon</span>
                        )}
                      </div>
                      <p className="mt-1 text-sm text-gray-500">{provider.description}</p>
                    </div>
                    {provider.implemented ? (
                      <button
                        type="button"
                        className={primaryButton}
                        onClick={provider.id === 'ware_solar' ? () => setStep('ware_solar') : startInxpress}
                        disabled={!!busy}
                      >
                        Start
                      </button>
                    ) : (
                      <a href={provider.url} target="_blank" rel="noopener noreferrer" className={secondaryButton}>
                        Open site <FaExternalLinkAlt className="ml-2 h-3 w-3" />
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}

            {step === 'configure' && setup && (
              <div className="space-y-6">
                {setup.fulfillments.length > 0 && (
                  <div className="rounded-md border border-yellow-200 bg-yellow-50 p-3 text-sm text-yellow-800">
                    This order already has {setup.fulfillments.length} booked shipment{setup.fulfillments.length === 1 ? '' : 's'}. Booking
                    again creates an additional pickup.
                  </div>
                )}

                <section>
                  <div className="mb-2 flex items-center justify-between">
                    <h4 className="text-sm font-semibold text-gray-900">Ship from</h4>
                    {senders.length > 0 && (
                      <button
                        type="button"
                        onClick={reloadSenders}
                        disabled={!!busy}
                        className="inline-flex items-center text-xs font-medium text-gray-600 hover:text-gray-900 disabled:opacity-50"
                        title="Reload the address book from WebshipX"
                      >
                        <FaSyncAlt className={`mr-1 h-3 w-3 ${busy?.startsWith('Refreshing WebshipX') ? 'animate-spin' : ''}`} />
                        Refresh addresses
                      </button>
                    )}
                  </div>
                  {senders.length > 0 ? (
                    <select
                      className={inputClass}
                      value={selectedSender?.id ?? ''}
                      onChange={e => {
                        const id = Number(e.target.value);
                        setSenderId(id === defaultSender?.id ? null : id);
                        setQuotes([]);
                        setSelectedQuoteId(null);
                      }}
                      aria-label="Ship from"
                    >
                      {!defaultSender && <option value="">{formatSenderLabel(setup.sender)}</option>}
                      {senders.map(s => (
                        <option key={s.id} value={s.id}>
                          {formatSenderLabel(s.address)}
                          {s.isDefault ? ' (default)' : ''}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="text-sm text-gray-600">{formatSenderLabel(setup.sender)}</p>
                  )}
                </section>

                <section>
                  <h4 className="mb-2 text-sm font-semibold text-gray-900">Ship to</h4>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-gray-500">ZIP code</label>
                      <input
                        className={inputClass}
                        value={zip}
                        maxLength={5}
                        onChange={e => setZip(e.target.value.replace(/\D/g, ''))}
                        onBlur={() => zip !== destination?.postalCode && zip.length === 5 && lookupZip()}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-xs font-medium text-gray-500">City / State</label>
                      <select
                        className={inputClass}
                        value={destination ? `${destination.city}|${destination.stateCode}` : ''}
                        onChange={e => setDestination(cityOptions.find(o => `${o.city}|${o.stateCode}` === e.target.value) || null)}
                      >
                        {cityOptions.length === 0 && <option value="">Enter a ZIP code</option>}
                        {cityOptions.map(o => (
                          <option key={`${o.city}|${o.stateCode}`} value={`${o.city}|${o.stateCode}`}>
                            {o.city}, {o.stateCode} {o.postalCode}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {cityOptions.length > 1 && (
                    <p className="mt-1 text-xs text-gray-500">This ZIP covers {cityOptions.length} cities – double-check the right one is selected.</p>
                  )}
                </section>

                <section>
                  <div className="mb-2 flex items-center justify-between">
                    <h4 className="text-sm font-semibold text-gray-900">Pallets</h4>
                    <div className="flex items-center gap-4">
                      <button
                        type="button"
                        onClick={reloadPackageTypes}
                        disabled={!!busy}
                        title="Reload package types from InXpress, e.g. after adding one in WebshipX"
                        className="inline-flex items-center text-sm text-gray-600 hover:text-gray-900 disabled:opacity-50"
                      >
                        <FaSyncAlt className="mr-1 h-3 w-3" /> Refresh package types
                      </button>
                      <button type="button" onClick={addLine} className="inline-flex items-center text-sm text-green-700 hover:text-green-900">
                        <FaPlus className="mr-1 h-3 w-3" /> Add line
                      </button>
                    </div>
                  </div>
                  {lines.length === 0 && <p className="text-sm text-gray-500">No solar panels found on this order. Add a line to ship pallets anyway.</p>}
                  <div className="space-y-3">
                    {lines.map(line => {
                      const pkg = packageTypes.find(p => p.id === line.packageTypeId);
                      const byPanel = !!pkg?.panelsPerPallet;
                      const breakdown = line.panels >= 1 || !byPanel ? freightLinesFor(line) : [];
                      return (
                        <div key={line.key} className="rounded-md border border-gray-200 p-3">
                          <div className="mb-2 flex items-center justify-between text-sm">
                            <span className="font-medium text-gray-900">
                              {line.label}
                              {line.quantity > 0 && <span className="ml-1 text-gray-500">× {line.quantity}</span>}
                            </span>
                            <button
                              type="button"
                              onClick={() => setLines(prev => prev.filter(l => l.key !== line.key))}
                              className="text-red-500 hover:text-red-700"
                              aria-label="Remove line"
                            >
                              <FaTrash className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                            <div className="sm:col-span-3">
                              <label className="mb-1 block text-xs font-medium text-gray-500">InXpress package type</label>
                              <select
                                className={inputClass}
                                value={line.packageTypeId ?? ''}
                                onChange={e => changePackageType(line, e.target.value ? Number(e.target.value) : null)}
                              >
                                <option value="">Select package type…</option>
                                {packageTypes.map(p => (
                                  <option key={p.id} value={p.id}>
                                    {p.name} ({p.length}×{p.width}×{p.height} in, {p.weight} lb)
                                  </option>
                                ))}
                              </select>
                            </div>
                            {byPanel ? (
                              <div>
                                <label className="mb-1 block text-xs font-medium text-gray-500">Panels</label>
                                <input
                                  type="number"
                                  min={1}
                                  className={inputClass}
                                  value={line.panels || ''}
                                  onChange={e => updateLine(line.key, { panels: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
                                />
                              </div>
                            ) : (
                              <div>
                                <label className="mb-1 block text-xs font-medium text-gray-500">Full pallets</label>
                                <input
                                  type="number"
                                  min={1}
                                  className={inputClass}
                                  value={line.pallets}
                                  onChange={e => updateLine(line.key, { pallets: Math.max(1, Number(e.target.value) || 1) })}
                                />
                              </div>
                            )}
                          </div>
                          {breakdown.length > 0 && (
                            <ul className="mt-2 space-y-0.5 text-xs text-gray-600">
                              {breakdown.map((l, i) => (
                                <li key={i}>
                                  {describePallets(l)}
                                  {l.partial && <span className="text-gray-500"> · commodity &ldquo;{l.commodity}&rdquo;, class {l.classCode}, NMFC {l.nmfcCode}</span>}
                                </li>
                              ))}
                            </ul>
                          )}
                          {byPanel && line.quantity > 0 && line.panels >= 1 && line.panels !== line.quantity && (
                            <p className="mt-1 text-xs text-yellow-700">
                              Shipping {line.panels} panel{line.panels === 1 ? '' : 's'}; the order has {line.quantity}.
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {setup.otherItems.length > 0 && (
                    <p className="mt-2 text-xs text-gray-500">
                      Not on the pallet quote: {setup.otherItems.map(i => `${i.label} × ${i.quantity}`).join(', ')}
                    </p>
                  )}
                </section>

                <section className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                  <div>
                    <h4 className="mb-2 text-sm font-semibold text-gray-900">Pickup date</h4>
                    <input type="date" className={inputClass} value={pickupDate} onChange={e => setPickupDate(e.target.value)} />
                    <p className="mt-1 text-xs text-gray-500">Defaults to today, or the next weekday after 3 pm.</p>
                  </div>
                  <div>
                    <h4 className="mb-2 text-sm font-semibold text-gray-900">Accessorials</h4>
                    <div className="space-y-2">
                      {INXPRESS_ACCESSORIALS.map(a => (
                        <label key={a.code} className="flex items-center text-sm text-gray-700">
                          <input
                            type="checkbox"
                            className="mr-2 h-4 w-4 rounded border-gray-300 text-green-600"
                            checked={accessorials.includes(a.code)}
                            onChange={() => toggleAccessorial(a.code)}
                          />
                          {a.label}
                        </label>
                      ))}
                    </div>
                  </div>
                </section>
              </div>
            )}

            {step === 'quotes' && (
              <div className="space-y-2">
                <p className="mb-3 text-sm text-gray-600">
                  {quotes.length} quote{quotes.length === 1 ? '' : 's'} for pickup {prettyDate(pickupDate)} to {destination?.city}, {destination?.stateCode}.
                  Cheapest first.
                </p>
                {quotes.map(quote => (
                  <label
                    key={quote.id}
                    className={`flex cursor-pointer items-center justify-between rounded-lg border p-3 ${
                      quote.id === selectedQuoteId ? 'border-green-500 bg-green-50' : 'border-gray-200 hover:bg-gray-50'
                    }`}
                  >
                    <div className="flex items-center">
                      <input
                        type="radio"
                        name="quote"
                        className="mr-3 h-4 w-4 text-green-600"
                        checked={quote.id === selectedQuoteId}
                        onChange={() => setSelectedQuoteId(quote.id)}
                      />
                      {quote.carrierLogo && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={quote.carrierLogo} alt="" className="mr-3 h-8 w-20 object-contain" />
                      )}
                      <div>
                        <div className="text-sm font-medium text-gray-900">{quote.carrierName}</div>
                        <div className="text-xs text-gray-500">
                          {quote.serviceDescription} · {quote.transitTime ? `${quote.transitTime} business day${quote.transitTime === '1' ? '' : 's'}` : 'Transit time n/a'}
                        </div>
                      </div>
                    </div>
                    <div className="text-right text-base font-semibold text-gray-900">{money(quote.price)}</div>
                  </label>
                ))}
              </div>
            )}

            {step === 'review' && setup && selectedQuote && receiver && destination && (
              <div className="space-y-6">
                <div className="flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 p-4">
                  <div>
                    <div className="text-sm font-semibold text-gray-900">
                      {selectedQuote.carrierName} – {selectedQuote.serviceDescription}
                    </div>
                    <div className="text-xs text-gray-500">
                      Pickup {prettyDate(pickupDate)}, {timeLabel(readyTime)}–{timeLabel(closeTime)} · Est. transit {selectedQuote.transitTime || '?'} business days
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-xl font-semibold text-gray-900">{money(selectedQuote.price)}</div>
                    <div className="text-xs text-gray-500">
                      {setup.fulfillments.length > 0 ? 'Adds' : 'Records'} ${Math.round(selectedQuote.price)} {setup.fulfillments.length > 0 ? 'to the' : 'as the'} Shipping cost and rebalances Matt Profit
                    </div>
                    {handlingCost > 0 && shipsFromWarehouse && (
                      <div className="text-xs text-gray-500">Adds ${handlingCost} to American Warehouse for packing the partial pallet</div>
                    )}
                    {setup.localDeliveryCost > 0 && (
                      <div className="text-xs text-gray-500">Removes the ${setup.localDeliveryCost} Joseph Yokshas local delivery cost</div>
                    )}
                  </div>
                </div>

                <section className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                  <div>
                    <h4 className="mb-2 text-sm font-semibold text-gray-900">Sender</h4>
                    <div className="text-sm leading-6 text-gray-700">
                      <div>{shipFrom!.companyName}</div>
                      <div>{shipFrom!.address1}</div>
                      <div>
                        {shipFrom!.city}, {shipFrom!.stateCode} {shipFrom!.postalCode}
                      </div>
                      <div className="mt-2">{shipFrom!.contactName}</div>
                      <div>{shipFrom!.email}</div>
                      <div>{shipFrom!.phone}</div>
                    </div>
                  </div>
                  <div>
                    <h4 className="mb-2 text-sm font-semibold text-gray-900">Receiver</h4>
                    <div className="space-y-2">
                      {(
                        [
                          ['companyName', 'Company'],
                          ['address1', 'Address line 1'],
                          ['address2', 'Address line 2'],
                          ['contactName', 'Contact name'],
                          ['email', 'Email'],
                          ['phone', 'Phone'],
                        ] as const
                      ).map(([field, label]) => (
                        <div key={field}>
                          <label className="block text-xs font-medium text-gray-500">{label}</label>
                          <input
                            className={inputClass}
                            value={receiver[field]}
                            onChange={e => setReceiver({ ...receiver, [field]: e.target.value })}
                          />
                        </div>
                      ))}
                      <p className="text-sm text-gray-700">
                        {destination.city}, {destination.stateCode} {destination.postalCode}
                      </p>
                    </div>
                  </div>
                </section>

                <section>
                  <h4 className="mb-2 text-sm font-semibold text-gray-900">Shipment</h4>
                  <ul className="mb-3 list-disc pl-5 text-sm text-gray-700">
                    {lines.flatMap(l =>
                      freightLinesFor(l).map((f, i) => (
                        <li key={`${l.key}-${i}`}>
                          {describePallets(f)} – {f.partial ? f.commodity : packageTypeName(l.packageTypeId)}
                        </li>
                      ))
                    )}
                  </ul>
                  <p className="mb-3 text-sm text-gray-700">
                    Accessorials: {accessorials.length ? INXPRESS_ACCESSORIALS.filter(a => accessorials.includes(a.code)).map(a => a.label).join(', ') : 'None'}
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                    <div>
                      <label className="block text-xs font-medium text-gray-500">Ready time</label>
                      <select className={inputClass} value={readyTime} onChange={e => setReadyTime(e.target.value)}>
                        {TIME_OPTIONS.map(t => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-500">Close time</label>
                      <select className={inputClass} value={closeTime} onChange={e => setCloseTime(e.target.value)}>
                        {TIME_OPTIONS.map(t => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-gray-500">Reference</label>
                      <input className={inputClass} value={reference} onChange={e => setReference(e.target.value)} />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-xs font-medium text-gray-500">Special delivery instructions</label>
                      <input className={inputClass} value={specialInstructions} onChange={e => setSpecialInstructions(e.target.value)} />
                    </div>
                  </div>
                </section>

                <section>
                  <h4 className="mb-2 text-sm font-semibold text-gray-900">Notifications</h4>
                  <div className="grid grid-cols-1 gap-3 text-sm text-gray-700 sm:grid-cols-3">
                    {(
                      [
                        ['pickedUp', 'Picked up'],
                        ['inTransit', 'In transit'],
                        ['delivered', 'Delivered'],
                      ] as const
                    ).map(([key, label]) => (
                      <div key={key}>
                        <div className="mb-1 font-medium">{label}</div>
                        {(['sender', 'receiver'] as const).map(who => (
                          <label key={who} className="mr-4 inline-flex items-center capitalize">
                            <input
                              type="checkbox"
                              className="mr-1 h-4 w-4 rounded border-gray-300 text-green-600"
                              checked={notifications[key][who]}
                              onChange={e => setNotify(key, who, e.target.checked)}
                            />
                            {who}
                          </label>
                        ))}
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 space-y-1 text-sm text-gray-700">
                    <label className="flex items-center">
                      <input
                        type="checkbox"
                        className="mr-2 h-4 w-4 rounded border-gray-300 text-green-600"
                        checked={notifications.emailDocumentsToSender}
                        onChange={e => setNotifications({ ...notifications, emailDocumentsToSender: e.target.checked })}
                      />
                      Email BOL &amp; label to sender
                    </label>
                    <label className="flex items-center">
                      <input
                        type="checkbox"
                        className="mr-2 h-4 w-4 rounded border-gray-300 text-green-600"
                        checked={notifications.emailDocumentsToReceiver}
                        onChange={e => setNotifications({ ...notifications, emailDocumentsToReceiver: e.target.checked })}
                      />
                      Email BOL &amp; label to receiver
                    </label>
                  </div>
                </section>

                <section>
                  <h4 className="mb-2 text-sm font-semibold text-gray-900">Charges</h4>
                  <table className="w-full text-sm">
                    <tbody>
                      {[...selectedQuote.charges]
                        .sort((a, b) => Number(b.code === 'LNH') - Number(a.code === 'LNH'))
                        .map(c => (
                          <tr key={c.code}>
                            <td className="py-1 text-gray-700">{c.description}</td>
                            <td className="py-1 text-right text-gray-700">${c.displayChargeAmount}</td>
                          </tr>
                        ))}
                      <tr className="border-t border-gray-200 font-semibold text-gray-900">
                        <td className="py-1">Total</td>
                        <td className="py-1 text-right">{money(selectedQuote.price)}</td>
                      </tr>
                    </tbody>
                  </table>
                </section>

                <label className="flex items-start rounded-md border border-yellow-300 bg-yellow-50 p-3 text-sm text-yellow-900">
                  <input
                    type="checkbox"
                    className="mr-2 mt-0.5 h-4 w-4 rounded border-gray-300 text-green-600"
                    checked={confirmed}
                    onChange={e => setConfirmed(e.target.checked)}
                  />
                  I&apos;ve checked everything above. Booking dispatches a real {selectedQuote.carrierName} pickup for {money(selectedQuote.price)} and agrees to
                  the InXpress terms &amp; conditions.
                </label>
              </div>
            )}

            {step === 'done' && result && selectedQuote && (
              <div className="space-y-4">
                <div className="flex items-center text-green-700">
                  <FaCheckCircle className="mr-2 h-6 w-6" />
                  <span className="text-base font-medium">
                    {selectedQuote.carrierName} pickup booked for {prettyDate(pickupDate)}.
                  </span>
                </div>
                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  {(
                    [
                      ['BOL #', result.bolNumber],
                      ['PRO #', result.proNumber],
                      ['Pickup #', result.pickupNumber],
                      ['InXpress shipment', result.shipmentId],
                    ] as const
                  ).map(([label, value]) => (
                    <div key={label} className="rounded-md border border-gray-200 p-3">
                      <dt className="text-xs text-gray-500">{label}</dt>
                      <dd className="mt-1 font-medium text-gray-900">{value || 'Pending'}</dd>
                    </div>
                  ))}
                </dl>
                <p className="text-sm text-gray-700">${result.shippingCost} was recorded as the order&apos;s Shipping cost, and Matt Profit was adjusted so the cost breakdown matches the order total.</p>
                {getCarrierTrackingUrl(result.carrierName, result.proNumber) && (
                  <a
                    href={getCarrierTrackingUrl(result.carrierName, result.proNumber)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center text-sm text-blue-600 hover:text-blue-800"
                  >
                    Track on {result.carrierName} <FaExternalLinkAlt className="ml-1 h-3 w-3" />
                  </a>
                )}
                {result.warnings.map(w => (
                  <div key={w} className="rounded-md border border-yellow-200 bg-yellow-50 p-3 text-sm text-yellow-800">
                    {w}
                  </div>
                ))}
                <a
                  href="https://uswebshipx.inxpress.com/history"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center text-sm text-blue-600 hover:text-blue-800"
                >
                  View in InXpress history <FaExternalLinkAlt className="ml-1 h-3 w-3" />
                </a>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-gray-200 bg-gray-50 px-6 py-3">
            <div>
              {(step === 'configure' || step === 'ware_solar') && (
                <button type="button" className={secondaryButton} onClick={() => setStep('provider')} disabled={!!busy}>
                  <FaArrowLeft className="mr-2 h-3 w-3" /> Back
                </button>
              )}
              {step === 'quotes' && (
                <button type="button" className={secondaryButton} onClick={() => setStep('configure')} disabled={!!busy}>
                  <FaArrowLeft className="mr-2 h-3 w-3" /> Edit shipment
                </button>
              )}
              {step === 'review' && (
                <button type="button" className={secondaryButton} onClick={() => setStep('quotes')} disabled={!!busy}>
                  <FaArrowLeft className="mr-2 h-3 w-3" /> Back to quotes
                </button>
              )}
            </div>
            <div className="flex space-x-3">
              {step !== 'done' && (
                <button type="button" className={secondaryButton} onClick={onClose} disabled={!!busy}>
                  {step === 'ware_solar' ? 'Close' : 'Cancel'}
                </button>
              )}
              {step === 'configure' && (
                <button type="button" className={primaryButton} onClick={getQuotes} disabled={!!busy}>
                  Get Quotes
                </button>
              )}
              {step === 'quotes' && (
                <button type="button" className={primaryButton} onClick={goToReview} disabled={!selectedQuote || !!busy}>
                  Continue
                </button>
              )}
              {step === 'review' && selectedQuote && (
                <button type="button" className={primaryButton} onClick={book} disabled={!confirmed || !!busy}>
                  Book Shipment – {money(selectedQuote.price)}
                </button>
              )}
              {step === 'done' && (
                <button type="button" className={primaryButton} onClick={onClose}>
                  Done
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
