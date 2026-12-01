import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { onSuccessRef, paymentPropsRef } = vi.hoisted(() => ({
  onSuccessRef: { current: null as null | ((id: string) => void) },
  paymentPropsRef: { current: null as null | Record<string, unknown> },
}));

vi.mock('@/lib/stripe', () => ({ STRIPE_CONFIG: { publishableKey: 'pk_test' } }));
vi.mock('@stripe/stripe-js', () => ({ loadStripe: vi.fn(() => Promise.resolve(null)) }));
vi.mock('@stripe/react-stripe-js', () => ({ Elements: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/GoogleAnalytics', () => ({ trackBeginCheckout: vi.fn(), formatGAItem: vi.fn() }));
vi.mock('@/components/checkout/PaymentForm', () => ({
  default: (props: { onSuccess: (id: string) => void }) => {
    onSuccessRef.current = props.onSuccess;
    paymentPropsRef.current = props;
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

describe('solar panel delivery options', () => {
  beforeEach(() => {
    sessionStorage.setItem('payoffsolar-checkout-form', JSON.stringify({
      data: { address: '1 Main St', city: 'Orem', state: 'UT', zip: '84057' }, updatedAt: 1,
    }));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        containsSolarPanels: true,
        methods: [
          { name: 'Warehouse Pickup', type: 'local_pickup', cost: 0, warehouses: [{ id: 'w1', name: 'West Jordan' }] },
          { name: 'Pallet Freight Delivery', type: 'pallet_freight', cost: 255 },
        ],
      }),
    }));
  });

  it('requires a delivery option only for delivery and adds its surcharge to shipping', async () => {
    render(<CheckoutPage />);

    const delivery = await screen.findByRole('radio', { name: /Pallet Freight Delivery/ });
    expect(screen.queryByText(/commercial address with a loading dock/)).not.toBeInTheDocument();

    await userEvent.click(delivery);
    expect(screen.getByText('No additional cost')).toBeInTheDocument();
    expect(screen.getAllByRole('radio', { name: /delivery address I have provided|shipping terminal/ })).toHaveLength(5);
    // Residential liftgate is preselected
    expect(screen.getByRole('radio', { name: /residential or limited access area/ })).toBeChecked();
    expect(paymentPropsRef.current).toMatchObject({
      shippingCost: 405, deliveryOptionRequired: true, deliveryOption: expect.objectContaining({ id: 'liftgate_residential' }),
    });
    expect(screen.getByText('Includes $150.00 liftgate delivery')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('radio', { name: /commercial address with a loading dock/ }));
    await waitFor(() => expect(paymentPropsRef.current).toMatchObject({
      shippingCost: 255, deliveryOption: expect.objectContaining({ id: 'loading_dock' }),
    }));
    expect(screen.queryByText(/liftgate delivery$/)).not.toBeInTheDocument();

    // Opening the limited access info doesn't change the selected option
    await userEvent.click(screen.getByRole('button', { name: 'What is a limited access location?' }));
    expect(screen.getByRole('dialog', { name: 'Limited access locations' })).toHaveTextContent('Amazon and other restricted fulfillment facilities');
    expect(screen.getByRole('radio', { name: /commercial address with a loading dock/ })).toBeChecked();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('radio', { name: /Warehouse Pickup/ }));
    expect(screen.queryByText('No additional cost')).not.toBeInTheDocument();
    expect(paymentPropsRef.current).toMatchObject({ shippingCost: 0, deliveryOptionRequired: false, deliveryOption: undefined });
  });
});
