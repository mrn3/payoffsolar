import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PaymentForm from '../PaymentForm';
import { CartProvider } from '@/contexts/CartContext';
import type { AffiliateCode, CartItem } from '@/lib/types';

const { confirmCardPayment, getElement, trackPurchase } = vi.hoisted(() => ({
  confirmCardPayment: vi.fn(),
  getElement: vi.fn(),
  trackPurchase: vi.fn(),
}));
vi.mock('@stripe/react-stripe-js', () => ({
  useStripe: () => ({ confirmCardPayment }),
  useElements: () => ({ getElement }),
  CardElement: () => <div data-testid="card-element" />,
}));
vi.mock('@/components/GoogleAnalytics', () => ({
  trackAddToCart: vi.fn(),
  trackRemoveFromCart: vi.fn(),
  trackPurchase,
  formatGAItem: (product: { id: string; price: number }, quantity: number) => ({
    item_id: product.id, price: product.price, quantity,
  }),
}));
vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

const savedItem: CartItem = {
  product_id: 'panel-1', product_name: 'Solar Panel', product_sku: 'PANEL',
  product_price: 80, product_tax_percentage: 0, quantity: 2,
};
const affiliateCode: AffiliateCode = {
  id: 'affiliate-1', code: 'SOLAR', discount_type: 'percentage', discount_value: 10,
  is_active: true, created_at: '', updated_at: '',
};
const customerInfo = {
  email: 'customer@example.test', firstName: 'Solar', lastName: 'Buyer', phone: '801-555-0123',
  address: '123 Main St', city: 'Orem', state: 'UT', zip: '84057',
};
const fetchMock = vi.fn();
const onSuccess = vi.fn();
let catalogPrice: number;
let catalogTax: number;
let paymentPrice: number;
let paymentTax: number;

const jsonResponse = (data: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => data,
});
const renderPayment = (props: Partial<React.ComponentProps<typeof PaymentForm>> = {}) => render(
  <CartProvider>
    <PaymentForm
      customerInfo={customerInfo}
      shippingMethod="standard"
      shippingCost={10}
      shippingMethods={[{ name: 'Standard', cost: 10 }]}
      onSuccess={onSuccess}
      onValidationError={vi.fn()}
      {...props}
    />
  </CartProvider>
);
const readyButton = async (total = '225.00') => {
  const button = await screen.findByRole('button', { name: `Complete Order - $${total}` });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'pk_test_checkout');
  localStorage.clear();
  localStorage.setItem('payoffsolar-cart', JSON.stringify([savedItem]));
  catalogPrice = paymentPrice = 100;
  catalogTax = paymentTax = 7.5;
  getElement.mockReturnValue({});
  confirmCardPayment.mockResolvedValue({
    paymentIntent: { id: 'pi_current', status: 'succeeded' },
  });
  fetchMock.mockImplementation(async (url: string, options?: RequestInit) => {
    if (url.startsWith('/api/public/products/')) {
      return jsonResponse({ product: { id: savedItem.product_id, price: catalogPrice, tax_percentage: catalogTax } });
    }
    if (url === '/api/stripe/payment-intent') {
      const request: { affiliateCode?: AffiliateCode } = JSON.parse(String(options?.body));
      const discountedPrice = request.affiliateCode ? paymentPrice * 0.9 : paymentPrice;
      return jsonResponse({
        clientSecret: 'secret_current',
        amount: Math.round((discountedPrice * 2 * (1 + paymentTax / 100) + 10) * 100) / 100,
        items: [{ ...savedItem, product_price: paymentPrice, product_tax_percentage: paymentTax }],
        ...(request.affiliateCode ? { affiliateCode } : {}),
      });
    }
    if (url === '/api/orders/public') {
      return jsonResponse({ success: true });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  localStorage.clear();
});

describe('checkout current pricing', () => {
  it('refreshes a saved cart before allowing payment and persists current prices', async () => {
    renderPayment();
    await readyButton();

    expect(fetchMock).toHaveBeenCalledWith('/api/public/products/panel-1', expect.objectContaining({
      cache: 'no-store', signal: expect.any(AbortSignal),
    }));
    expect(JSON.parse(localStorage.getItem('payoffsolar-cart')!)).toEqual([
      { ...savedItem, product_price: 100, product_tax_percentage: 7.5 },
    ]);
    expect(confirmCardPayment).not.toHaveBeenCalled();
  });

  it('disables payment while current prices are loading', async () => {
    let resolveProduct: ((value: ReturnType<typeof jsonResponse>) => void) | undefined;
    fetchMock.mockImplementationOnce(() => new Promise(resolve => {
      resolveProduct = resolve;
    }));
    renderPayment();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: /Complete Order/ })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Checking current prices');

    await act(async () => {
      resolveProduct?.(jsonResponse({ product: { price: 100, tax_percentage: 7.5 } }));
    });
    await readyButton();
  });

  it.each([
    { price: 150, total: '332.50' },
    { price: 60, total: '139.00' },
  ])('requires review before charging when the price changes to $price', async ({ price, total }) => {
    renderPayment();
    const button = await readyButton();
    catalogPrice = paymentPrice = price;

    await userEvent.click(button);

    expect(await screen.findByRole('alert')).toHaveTextContent('Prices have changed');
    expect(confirmCardPayment).not.toHaveBeenCalled();
    await userEvent.click(await readyButton(total));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('pi_current'));
    expect(confirmCardPayment).toHaveBeenCalledOnce();
    expect(confirmCardPayment).toHaveBeenCalledWith('secret_current', expect.any(Object));
    expect(trackPurchase).toHaveBeenCalledWith('pi_current', Number(total), 'USD', [
      { item_id: savedItem.product_id, price, quantity: 2 },
    ]);
    const orderRequest = fetchMock.mock.calls.find(([url]) => url === '/api/orders/public');
    expect(JSON.parse(String(orderRequest?.[1]?.body)).items[0].product_price).toBe(price);
  });

  it('requires review for changed line prices even when the final total is unchanged', async () => {
    renderPayment();
    const button = await readyButton();
    catalogPrice = paymentPrice = 107.5;
    catalogTax = paymentTax = 0;

    await userEvent.click(button);

    expect(await screen.findByRole('alert')).toHaveTextContent('Prices have changed');
    expect(confirmCardPayment).not.toHaveBeenCalled();
    await readyButton();
  });

  it('continues straight to payment when displayed prices are still current', async () => {
    renderPayment();
    await userEvent.click(await readyButton());

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('pi_current'));
    expect(confirmCardPayment).toHaveBeenCalledOnce();
    expect(trackPurchase).toHaveBeenCalledWith('pi_current', 225, 'USD', [
      { item_id: savedItem.product_id, price: 100, quantity: 2 },
    ]);
  });

  it('refreshes a changed affiliate discount and requires review before confirming', async () => {
    localStorage.setItem('payoffsolar-affiliate-code', JSON.stringify({
      ...affiliateCode, discount_value: 50,
    }));
    renderPayment();
    await userEvent.click(await readyButton('117.50'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Prices have changed');
    expect(confirmCardPayment).not.toHaveBeenCalled();
    await userEvent.click(await readyButton('203.50'));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledWith('pi_current'));
    expect(confirmCardPayment).toHaveBeenCalledOnce();
    expect(trackPurchase).toHaveBeenCalledWith('pi_current', 203.5, 'USD', expect.any(Array));
  });

  it('shows a price refresh failure and allows a retry rather than using saved prices', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'Catalog unavailable' }, 503));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderPayment();

    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to check current prices');
    expect(screen.getByRole('button', { name: /Complete Order/ })).toBeDisabled();
    expect(log).toHaveBeenCalled();
    expect(confirmCardPayment).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Retry price check' }));
    await readyButton();
  });

  it('blocks checkout for a product that is no longer available', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'Product not found' }, 404));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    renderPayment();

    expect(await screen.findByRole('alert')).toHaveTextContent('no longer available');
    expect(screen.getByRole('button', { name: /Complete Order/ })).toBeDisabled();
    expect(confirmCardPayment).not.toHaveBeenCalled();
  });

  it('surfaces payment endpoint failures without confirming a charge', async () => {
    renderPayment();
    const button = await readyButton();
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'Failed to create payment intent' }, 500));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await userEvent.click(button);

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to create payment intent');
    expect(confirmCardPayment).not.toHaveBeenCalled();
  });

  it('requires a delivery option for solar panel deliveries before creating a payment', async () => {
    renderPayment({ deliveryOptionRequired: true });

    await userEvent.click(await readyButton());

    expect(screen.getByRole('alert')).toHaveTextContent('choose how you will receive your delivery');
    expect(fetchMock).not.toHaveBeenCalledWith('/api/stripe/payment-intent', expect.anything());
  });

  it('requires a valid phone number before creating a payment', async () => {
    renderPayment({ customerInfo: { ...customerInfo, phone: '' } });

    await userEvent.click(await readyButton());

    expect(screen.getByRole('alert')).toHaveTextContent('valid phone number');
    expect(fetchMock).not.toHaveBeenCalledWith('/api/stripe/payment-intent', expect.anything());
  });
});
