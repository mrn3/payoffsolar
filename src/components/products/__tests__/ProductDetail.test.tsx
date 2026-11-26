import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ProductDetails } from '@/lib/catalog';

const { addItem } = vi.hoisted(() => ({ addItem: vi.fn() }));

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/ui/ImageCarousel', () => ({ default: () => null }));
vi.mock('@/components/products/RelatedProducts', () => ({ default: () => null }));
vi.mock('@/components/products/ShippingEstimator', () => ({
  default: (props: { quantity: number; isPallet: boolean }) => (
    <output data-testid="estimator">{JSON.stringify(props)}</output>
  ),
}));
vi.mock('@/components/GoogleAnalytics', () => ({ trackViewItem: vi.fn(), formatGAItem: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/contexts/CartContext', () => ({
  useCart: () => ({
    addItem,
    applyAffiliateCode: vi.fn(),
    getDiscountedPrice: (price: number) => price,
    state: { items: [], isOpen: false },
  }),
}));

import ProductDetail from '../ProductDetail';

const panel: ProductDetails = {
  id: 'panel-1', name: 'Solar Panel', description: '', price: 70, sku: 'PANEL', tax_percentage: 0,
  is_bundle: false, bundle_pricing_type: 'fixed', bundle_discount_percentage: 0, is_active: true,
  created_at: '', updated_at: '', images: [], quantity_available: 100, pallet_quantity: 31,
  pallet_pricing: null, category_id: 'solar', category_name: 'Solar Panels', category_slug: 'solar-panels',
};

beforeEach(() => {
  addItem.mockClear();
});

afterEach(() => {
  cleanup();
});

describe('product page pallet purchasing', () => {
  it('shows the pallet quantity and adds full pallets at the discounted per-panel price', async () => {
    render(<ProductDetail product={panel} />);

    expect(screen.getByText('Pallet Quantity: 31 panels per pallet')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: /Full pallets/ }));
    expect(screen.getByText('Florida')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Increase pallets' }));
    expect(JSON.parse(screen.getByTestId('estimator').textContent!)).toMatchObject({ quantity: 62, isPallet: true });
    await userEvent.click(screen.getByRole('button', { name: 'Add 2 Pallets to Cart' }));

    expect(addItem).toHaveBeenCalledWith(expect.objectContaining({
      product_id: 'panel-1', product_price: 60, product_regular_price: 70, is_pallet: true, pallet_quantity: 31,
    }), 62);
  });

  it('only allows as many pallets as are in stock', async () => {
    render(<ProductDetail product={{ ...panel, quantity_available: 40 }} />);

    await userEvent.click(screen.getByRole('radio', { name: /Full pallets/ }));
    expect(screen.getByRole('button', { name: 'Increase pallets' })).toBeDisabled();
  });

  it('hides pallet purchasing outside the solar panels category', () => {
    render(<ProductDetail product={{ ...panel, category_name: 'Batteries', category_slug: 'batteries' }} />);

    expect(screen.queryByRole('radio', { name: /Full pallets/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Pallet Quantity/)).not.toBeInTheDocument();
  });
});
