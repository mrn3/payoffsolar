import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CartProvider, useCart } from '../CartContext';
import type { AffiliateCode, CartItem } from '@/lib/types';

vi.mock('@/components/GoogleAnalytics', () => ({
  trackAddToCart: vi.fn(),
  trackRemoveFromCart: vi.fn(),
  formatGAItem: vi.fn(),
}));

const savedItem: CartItem = {
  product_id: 'panel-1', product_name: 'Solar Panel', product_sku: 'PANEL',
  product_price: 80, product_tax_percentage: 0, quantity: 2,
  product_image_url: '/panel.jpg',
};
const currentItem: CartItem = {
  ...savedItem, product_price: 100, product_tax_percentage: 7.5,
};
const affiliateCode: AffiliateCode = {
  id: 'affiliate-1', code: 'SOLAR', discount_type: 'percentage', discount_value: 10,
  is_active: true, created_at: '', updated_at: '',
};

function CartControls() {
  const { state, addItem, removeItem, updateQuantity, updateItemPrices, getTotalPrice, getTotalDiscount, getTotalTax } = useCart();
  return (
    <>
      <output data-testid="items">{JSON.stringify(state.items)}</output>
      <output data-testid="subtotal">{getTotalPrice()}</output>
      <output data-testid="discount">{getTotalDiscount()}</output>
      <output data-testid="tax">{getTotalTax()}</output>
      <button onClick={() => updateItemPrices([currentItem])}>Refresh prices</button>
      <button onClick={() => addItem(currentItem, 3)}>Add current product</button>
      <button onClick={() => updateQuantity(savedItem.product_id, 5)}>Change quantity</button>
      <button onClick={() => removeItem(savedItem.product_id)}>Remove product</button>
    </>
  );
}

const renderCart = () => render(<CartProvider><CartControls /></CartProvider>);
const storedItems = (): CartItem[] => JSON.parse(localStorage.getItem('payoffsolar-cart') || '[]');

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('payoffsolar-cart', JSON.stringify([savedItem]));
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('saved cart repricing', () => {
  it('updates and persists prices and tax without losing cart quantities or images', async () => {
    renderCart();
    await userEvent.click(screen.getByRole('button', { name: 'Refresh prices' }));

    await waitFor(() => {
      expect(storedItems()).toEqual([currentItem]);
    });
    expect(screen.getByTestId('subtotal')).toHaveTextContent('200');
    expect(screen.getByTestId('tax')).toHaveTextContent('15');
  });

  it('does not replace a newer quantity with the quantity in a pricing response', async () => {
    renderCart();
    await userEvent.click(screen.getByRole('button', { name: 'Change quantity' }));
    await userEvent.click(screen.getByRole('button', { name: 'Refresh prices' }));

    await waitFor(() => {
      expect(storedItems()).toEqual([{ ...currentItem, quantity: 5 }]);
    });
  });

  it('does not restore products removed while a price check was running', async () => {
    renderCart();
    await userEvent.click(screen.getByRole('button', { name: 'Remove product' }));
    await userEvent.click(screen.getByRole('button', { name: 'Refresh prices' }));

    expect(screen.getByTestId('items')).toHaveTextContent('[]');
    expect(storedItems()).toEqual([]);
  });

  it('refreshes an existing product price when the same product is added again', async () => {
    renderCart();
    await userEvent.click(screen.getByRole('button', { name: 'Add current product' }));

    await waitFor(() => {
      expect(storedItems()).toEqual([{ ...currentItem, quantity: 5 }]);
    });
  });

  it('recalculates affiliate discounts and tax using refreshed prices', async () => {
    localStorage.setItem('payoffsolar-affiliate-code', JSON.stringify(affiliateCode));
    renderCart();
    await userEvent.click(screen.getByRole('button', { name: 'Refresh prices' }));

    expect(screen.getByTestId('subtotal')).toHaveTextContent('180');
    expect(screen.getByTestId('discount')).toHaveTextContent('20');
    expect(screen.getByTestId('tax')).toHaveTextContent('13.5');
    expect(localStorage.getItem('payoffsolar-affiliate-code')).toBe(JSON.stringify(affiliateCode));
  });
});
