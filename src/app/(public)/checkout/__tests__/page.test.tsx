import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { onSuccessRef } = vi.hoisted(() => ({ onSuccessRef: { current: null as null | ((id: string) => void) } }));

vi.mock('@/lib/stripe', () => ({ STRIPE_CONFIG: { publishableKey: 'pk_test' } }));
vi.mock('@stripe/stripe-js', () => ({ loadStripe: vi.fn(() => Promise.resolve(null)) }));
vi.mock('@stripe/react-stripe-js', () => ({ Elements: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/GoogleAnalytics', () => ({ trackBeginCheckout: vi.fn(), formatGAItem: vi.fn() }));
vi.mock('@/components/checkout/PaymentForm', () => ({
  default: ({ onSuccess }: { onSuccess: (id: string) => void }) => {
    onSuccessRef.current = onSuccess;
    return null;
  },
}));
vi.mock('@/contexts/CartContext', () => ({
  useCart: () => ({
    state: {
      items: [{
        product_id: 'panel-1', product_name: 'Solar Panel', product_sku: 'PANEL',
        product_price: 60, product_tax_percentage: 0, quantity: 31, is_pallet: true, pallet_quantity: 31,
      }],
    },
    getTotalPrice: () => 1860,
    getTotalDiscount: () => 0,
    getTotalTax: () => 0,
  }),
}));

import CheckoutPage from '../page';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ methods: [] }) }));
  vi.stubGlobal('location', { ...window.location, href: '' });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

describe('checkout form persistence', () => {
  it('pre-fills the location from the product-page estimate and keeps entries after navigating away and back', async () => {
    localStorage.setItem('payoffsolar-shipping-location', JSON.stringify({ city: 'Honolulu', state: 'HI', zip: '96813', updatedAt: 1 }));

    const first = render(<CheckoutPage />);
    expect(screen.getByLabelText(/City/)).toHaveValue('Honolulu');
    expect(screen.getByLabelText(/State/)).toHaveValue('HI');
    expect(screen.getByLabelText(/ZIP Code/)).toHaveValue('96813');

    await userEvent.type(screen.getByLabelText(/Email Address/), 'buyer@example.test');
    await userEvent.type(screen.getByLabelText(/Street Address/), '1 Main St');
    first.unmount();

    render(<CheckoutPage />);
    expect(screen.getByLabelText(/Email Address/)).toHaveValue('buyer@example.test');
    expect(screen.getByLabelText(/Street Address/)).toHaveValue('1 Main St');
    expect(screen.getByLabelText(/City/)).toHaveValue('Honolulu');
  });

  it('forgets the entered details once payment succeeds', async () => {
    render(<CheckoutPage />);
    await userEvent.type(screen.getByLabelText(/Email Address/), 'buyer@example.test');

    onSuccessRef.current!('pi_123');
    cleanup();

    render(<CheckoutPage />);
    expect(screen.getByLabelText(/Email Address/)).toHaveValue('');
  });
});
