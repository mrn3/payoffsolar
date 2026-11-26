import { afterEach, describe, expect, it, vi } from 'vitest';
import { restoreCheckoutForm, saveCheckoutForm, saveShippingLocation } from '../checkoutStorage';

const defaults = { email: '', address: '', city: '', state: '', zip: '' };

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});

const at = (time: number, fn: () => void) => {
  vi.useFakeTimers();
  vi.setSystemTime(time);
  fn();
  vi.useRealTimers();
};

describe('checkout form restore', () => {
  it('pre-fills city, state and ZIP from a product-page shipping estimate', () => {
    saveShippingLocation({ city: 'Honolulu', state: 'HI', zip: '96813' });

    expect(restoreCheckoutForm(defaults)).toEqual({ ...defaults, city: 'Honolulu', state: 'HI', zip: '96813' });
  });

  it('keeps what the customer entered at checkout over an older estimate', () => {
    at(1000, () => saveShippingLocation({ city: 'Ogden', state: 'UT', zip: '84401' }));
    at(2000, () => saveCheckoutForm({ ...defaults, email: 'a@b.test', address: '1 Main', city: 'Provo', state: 'UT', zip: '84601' }));

    expect(restoreCheckoutForm(defaults)).toEqual({
      ...defaults, email: 'a@b.test', address: '1 Main', city: 'Provo', state: 'UT', zip: '84601',
    });
  });

  it('applies a newer estimate without discarding the rest of the saved form, ignoring blank parts', () => {
    at(1000, () => saveCheckoutForm({ ...defaults, email: 'a@b.test', address: '1 Main', city: 'Provo', state: 'UT', zip: '84601' }));
    at(2000, () => saveShippingLocation({ city: '', state: 'FL', zip: '33602' }));

    expect(restoreCheckoutForm(defaults)).toEqual({
      ...defaults, email: 'a@b.test', address: '1 Main', city: 'Provo', state: 'FL', zip: '33602',
    });
  });
});
