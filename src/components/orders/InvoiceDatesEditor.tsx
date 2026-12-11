'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { FaSpinner } from 'react-icons/fa';

interface InvoiceDatesEditorProps {
  orderId: string;
  invoiceDate: string;
  dueDate: string;
}

const inputClass =
  'block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-green-500 focus:outline-none focus:ring-1 focus:ring-green-500';

export default function InvoiceDatesEditor({ orderId, invoiceDate, dueDate }: InvoiceDatesEditorProps) {
  const router = useRouter();
  const [saved, setSaved] = useState({ invoiceDate, dueDate });
  const [invoice, setInvoice] = useState(invoiceDate);
  const [due, setDue] = useState(dueDate);
  const [saving, setSaving] = useState(false);

  const dirty = invoice !== saved.invoiceDate || due !== saved.dueDate;
  const invalid = !invoice || !due || due < invoice;

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/orders/${orderId}/invoice`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invoice_date: invoice, due_date: due }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to save invoice dates');
      setSaved({ invoiceDate: data.invoice_date, dueDate: data.due_date });
      toast.success('Invoice dates saved');
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to save invoice dates');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-4 border-t border-gray-200 pt-4 space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="invoice-date" className="block text-sm font-medium text-gray-500">Invoice date</label>
          <input id="invoice-date" type="date" className={inputClass} value={invoice} onChange={e => setInvoice(e.target.value)} />
        </div>
        <div>
          <label htmlFor="invoice-due-date" className="block text-sm font-medium text-gray-500">Due date</label>
          <input id="invoice-due-date" type="date" className={inputClass} value={due} min={invoice || undefined} onChange={e => setDue(e.target.value)} />
        </div>
      </div>
      {invoice && due && due < invoice && (
        <p className="text-xs text-red-600">Due date cannot be before the invoice date.</p>
      )}
      <button
        type="button"
        onClick={save}
        disabled={!dirty || invalid || saving}
        className="inline-flex items-center rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {saving && <FaSpinner className="mr-2 h-3 w-3 animate-spin" />}
        Save dates
      </button>
    </div>
  );
}
