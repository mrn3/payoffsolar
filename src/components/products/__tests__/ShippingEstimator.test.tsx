import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/components/ui/GooglePlacesAddressInput', () => ({
  default: ({ onAddressSelect }: { onAddressSelect: (parts: object) => void }) => (
    <button onClick={() => onAddressSelect({ address: '1 Main St', city: 'Honolulu', state: 'HI', zip: '96813' })}>
      Pick Honolulu
    </button>
  ),
}));

import ShippingEstimator from '../ShippingEstimator';

const fetchMock = vi.fn();
const estimate = {
  methods: [{ name: 'Pallet Freight Delivery', cost: 2516, type: 'pallet_freight' }],
  palletShipping: {
    zoneLabel: 'Hawaii',
    lines: [{ pallets: 2, firstPalletCost: 1480, additionalPalletCost: 1036, cost: 2516 }],
  },
};

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, json: async () => estimate });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const requestBody = () => JSON.parse(fetchMock.mock.calls.at(-1)![1].body);

describe('product page shipping estimate', () => {
  it('estimates from a Google lookup and saves the city, state and ZIP for checkout', async () => {
    render(<ShippingEstimator productId="panel-1" quantity={62} isPallet />);
    await userEvent.click(screen.getByRole('button', { name: 'Pick Honolulu' }));

    expect(await screen.findByText('$2,516.00')).toBeInTheDocument();
    expect(screen.getByText(/Hawaii pallet rate/)).toBeInTheDocument();
    expect(screen.getByText(/\$1,480\.00 for the first pallet/)).toBeInTheDocument();
    expect(requestBody()).toEqual({
      productId: 'panel-1', quantity: 62, isPallet: true,
      location: { city: 'Honolulu', state: 'HI', zip: '96813' },
    });
    expect(JSON.parse(localStorage.getItem('payoffsolar-shipping-location')!)).toMatchObject({
      city: 'Honolulu', state: 'HI', zip: '96813',
    });
  });

  it('accepts a ZIP code alone and re-estimates a saved location on load', async () => {
    localStorage.setItem('payoffsolar-shipping-location', JSON.stringify({ city: '', state: '', zip: '84101', updatedAt: 1 }));
    render(<ShippingEstimator productId="panel-1" quantity={3} isPallet={false} />);

    expect(screen.getByRole('textbox', { name: 'ZIP code' })).toHaveValue('84101');
    await screen.findByText('$2,516.00');
    expect(requestBody()).toMatchObject({ quantity: 3, isPallet: false, location: { zip: '84101' } });
  });

  it('asks for a state or ZIP before estimating', async () => {
    render(<ShippingEstimator productId="panel-1" quantity={1} isPallet={false} />);
    await userEvent.type(screen.getByRole('textbox', { name: 'City' }), 'Provo');
    await userEvent.click(screen.getByRole('button', { name: 'Estimate' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Enter a state or a 5-digit ZIP code');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows errors returned by the estimate endpoint', async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: 'Enter a state or a valid 5-digit ZIP code' }) });
    render(<ShippingEstimator productId="panel-1" quantity={1} isPallet={false} />);
    await userEvent.type(screen.getByRole('textbox', { name: 'State' }), 'ZZ');
    await userEvent.click(screen.getByRole('button', { name: 'Estimate' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Enter a state or a valid 5-digit ZIP code');
  });
});
