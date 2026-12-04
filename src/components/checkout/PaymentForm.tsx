'use client';

import React, { useState, useEffect } from 'react';
import { useStripe, useElements, CardElement } from '@stripe/react-stripe-js';
import { useCart } from '@/contexts/CartContext';
import { trackPurchase, formatGAItem } from '@/components/GoogleAnalytics';
import toast from 'react-hot-toast';
import { FaSpinner, FaLock } from 'react-icons/fa';
import type { AffiliateCode, CartItem, Product } from '@/lib/types';
import { getPalletQuantity, getPalletUnitPrice, resolvePalletPricing } from '@/lib/utils/pallet';
import type { DeliveryOption } from '@/lib/utils/deliveryOptions';
import { isValidPhoneNumber } from '@/lib/utils/phone';

interface PaymentFormProps {
  customerInfo: {
    email: string;
    firstName: string;
    lastName: string;
    phone: string;
    address: string;
    city: string;
    state: string;
    zip: string;
  };
  shippingMethod: string;
  shippingCost: number;
  shippingMethods: Array<{
    name: string;
    cost: number;
    estimatedDays?: number;
    warehouses?: Array<{ id: string; name: string; address: string }>;
  }>;
  selectedWarehouse?: { id: string; name: string; address: string } | null;
  deliveryOption?: DeliveryOption | null;
  deliveryOptionRequired?: boolean;
  onSuccess: (paymentIntentId: string) => void;
  onValidationError: (message: string) => void;
}

interface PaymentIntentResponse {
  clientSecret?: string;
  amount?: number;
  items?: CartItem[];
  affiliateCode?: AffiliateCode;
  error?: string;
}

export default function PaymentForm({
  customerInfo, shippingMethod, shippingCost, shippingMethods, selectedWarehouse,
  deliveryOption, deliveryOptionRequired, onSuccess, onValidationError,
}: PaymentFormProps) {
  const stripe = useStripe();
  const elements = useElements();
  const { state, getTotalPrice, getTotalTax, clearCart, updateItemPrices, applyAffiliateCode } = useCart();
  const [isProcessing, setIsProcessing] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [isRefreshingPrices, setIsRefreshingPrices] = useState(true);
  const [priceRefreshError, setPriceRefreshError] = useState<string | null>(null);
  const [priceRefreshAttempt, setPriceRefreshAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const refreshPrices = async () => {
      setIsRefreshingPrices(true);
      setPriceRefreshError(null);
      try {
        const prices = await Promise.all(state.items.map(async item => {
          const response = await fetch(`/api/public/products/${encodeURIComponent(item.product_id)}`, {
            cache: 'no-store',
            signal: controller.signal,
          });
          if (!response.ok) {
            throw new Error(response.status === 404
              ? 'An item in your cart is no longer available. Please review your cart.'
              : 'Unable to check current prices. Please retry before paying.');
          }
          const { product }: { product: Product & { category_name?: string; category_slug?: string } } = await response.json();
          const price = Number(product.price);
          const taxPercentage = Number(product.tax_percentage ?? 0);
          if (product.price === null || !Number.isFinite(price) || price < 0 || !Number.isFinite(taxPercentage) || taxPercentage < 0) {
            throw new Error('Unable to check current prices. Please retry before paying.');
          }
          if (item.is_pallet) {
            const palletQuantity = getPalletQuantity(product, { name: product.category_name, slug: product.category_slug });
            if (!palletQuantity || item.quantity % palletQuantity !== 0) {
              throw new Error(`Full pallet pricing for ${product.name} has changed. Please remove it from your cart and add it again.`);
            }
            return {
              product_id: item.product_id,
              is_pallet: true,
              product_price: getPalletUnitPrice(price, resolvePalletPricing(product.pallet_pricing)),
              product_regular_price: price,
              product_tax_percentage: taxPercentage,
            };
          }
          return {
            product_id: item.product_id,
            product_price: price,
            product_tax_percentage: taxPercentage,
          };
        }));
        if (!controller.signal.aborted) {
          updateItemPrices(prices);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error('Error refreshing cart prices:', error);
          setPriceRefreshError(error instanceof Error ? error.message : 'Unable to check current prices.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsRefreshingPrices(false);
        }
      }
    };
    void refreshPrices();
    return () => controller.abort();
  }, [state.items, updateItemPrices, priceRefreshAttempt]);

  // Check if Stripe is properly configured
  const isStripeConfigured = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY &&
    process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY !== 'pk_test_your_stripe_publishable_key_here';

  const calculateShipping = () => {
    return shippingCost;
  };

  const calculateTotal = () => {
    return getTotalPrice() + calculateShipping() + getTotalTax();
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setPaymentError(null);

    if (isRefreshingPrices || priceRefreshError) {
      return;
    }

    if (!stripe || !elements) {
      setPaymentError('Stripe has not loaded yet. Please try again.');
      return;
    }

    const cardElement = elements.getElement(CardElement);
    if (!cardElement) {
      setPaymentError('Card element not found. Please refresh the page.');
      return;
    }

    // Validate required customer info
    if (!customerInfo.email || !customerInfo.firstName || !customerInfo.lastName) {
      const message = 'Please fill in all required customer information before proceeding with payment.';
      setPaymentError(message);
      onValidationError(message);
      return;
    }

    if (!isValidPhoneNumber(customerInfo.phone || '')) {
      const message = 'Please enter a valid phone number (a mobile number that can receive texts is preferred) before proceeding with payment.';
      setPaymentError(message);
      onValidationError(message);
      return;
    }

    // Check shipping method requirements
    const selectedMethod = shippingMethods.find(method =>
      method.name.toLowerCase().replace(/\s+/g, '-') === shippingMethod
    );
    const isLocalPickup = selectedMethod?.warehouses && selectedMethod.warehouses.length > 0;

    if (isLocalPickup) {
      // For local pickup, require warehouse selection
      if (!selectedWarehouse) {
        const message = 'Please select a pickup location before proceeding with payment.';
        setPaymentError(message);
        onValidationError(message);
        return;
      }
    } else {
      // For shipping, require address fields
      if (!customerInfo.address || !customerInfo.city || !customerInfo.state || !customerInfo.zip) {
        const message = 'Please fill in all required shipping address information before proceeding with payment.';
        setPaymentError(message);
        onValidationError(message);
        return;
      }
      if (deliveryOptionRequired && !deliveryOption) {
        const message = 'Please choose how you will receive your delivery before proceeding with payment.';
        setPaymentError(message);
        onValidationError(message);
        return;
      }
    }

    setIsProcessing(true);

    try {
      // Create payment intent
      const response = await fetch('/api/stripe/payment-intent', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          items: state.items,
          shipping: {
            method: shippingMethod,
            methodLabel: selectedMethod?.name || shippingMethod,
            cost: calculateShipping(),
            deliveryOption: deliveryOptionRequired ? deliveryOption?.id : undefined,
          },
          customerInfo,
          affiliateCode: state.affiliateCode,
        }),
      });

      const {
        clientSecret, amount, items: currentItems, affiliateCode: currentAffiliateCode, error,
      }: PaymentIntentResponse = await response.json();

      if (!response.ok || error) {
        throw new Error(error || 'Failed to create payment intent');
      }

      if (!clientSecret || typeof amount !== 'number' || !Number.isFinite(amount) || !Array.isArray(currentItems)) {
        throw new Error('Failed to create payment intent');
      }

      const pricesChanged = currentItems.some((item, index) => (
        item.product_price !== Number(state.items[index]?.product_price) ||
        item.product_tax_percentage !== Number(state.items[index]?.product_tax_percentage)
      )) || Math.round(amount * 100) !== Math.round(calculateTotal() * 100);

      updateItemPrices(currentItems);
      if (currentAffiliateCode) {
        applyAffiliateCode(currentAffiliateCode);
      }
      if (pricesChanged) {
        setPaymentError('Prices have changed. Your cart has been updated. Please review the new total and submit your payment again.');
        return;
      }

      // Confirm payment
      const { error: confirmError, paymentIntent } = await stripe.confirmCardPayment(clientSecret, {
        payment_method: {
          card: cardElement,
          billing_details: {
            name: `${customerInfo.firstName} ${customerInfo.lastName}`,
            email: customerInfo.email,
            phone: customerInfo.phone,
            address: {
              line1: customerInfo.address,
              city: customerInfo.city,
              state: customerInfo.state,
              postal_code: customerInfo.zip,
              country: 'US',
            },
          },
        },
      });

      if (confirmError) {
        throw new Error(confirmError.message || 'Payment failed');
      }

      if (paymentIntent?.status === 'succeeded') {
        // Track purchase in Google Analytics
        try {
          const items = currentItems.map(item => formatGAItem({
            id: item.product_id,
            sku: item.product_sku,
            name: item.product_name,
            price: item.product_price,
            category_name: 'Product'
          }, item.quantity));

          trackPurchase(paymentIntent.id, amount, 'USD', items);
        } catch (error) {
          console.error('Error tracking purchase:', error);
        }

        // Create order in database (backup to webhook)
        try {
          const orderResponse = await fetch('/api/orders/public', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              paymentIntentId: paymentIntent.id,
              customerInfo,
              items: currentItems,
              shipping: {
                method: shippingMethod,
                methodLabel: selectedMethod?.name || shippingMethod,
                cost: calculateShipping(),
              },
            }),
          });

          if (!orderResponse.ok) {
            const errorData = await orderResponse.json();
            console.error('Order creation failed:', errorData);
          } else {
            const orderData = await orderResponse.json();
            console.log('Order created successfully:', orderData);
          }
        } catch (error) {
          console.error('Error creating order:', error);
          // Don't fail the payment for this error - webhook should handle it
        }

        toast.success('Payment successful! Redirecting...');
        clearCart();
        onSuccess(paymentIntent.id);
      } else {
        throw new Error('Payment was not successful');
      }
    } catch (error) {
      console.error('Payment error:', error);
      setPaymentError(error instanceof Error ? error.message : 'An unexpected error occurred');
      toast.error('Payment failed. Please try again.');
    } finally {
      setIsProcessing(false);
    }
  };

  const cardElementOptions = {
    style: {
      base: {
        fontSize: '16px',
        color: '#424770',
        '::placeholder': {
          color: '#aab7c4',
        },
        fontFamily: 'system-ui, -apple-system, sans-serif',
      },
      invalid: {
        color: '#9e2146',
      },
    },
    hidePostalCode: true, // We collect this separately
  };

  // Show configuration message if Stripe is not set up
  if (!isStripeConfigured) {
    return (
      <div className="space-y-4">
        <div className="bg-yellow-50 border border-yellow-200 rounded-md p-4">
          <div className="flex items-center">
            <FaLock className="h-5 w-5 text-yellow-400 mr-2" />
            <h3 className="text-sm font-medium text-yellow-800">Stripe Configuration Required</h3>
          </div>
          <div className="mt-2 text-sm text-yellow-700">
            <p>To enable payments, please configure your Stripe API keys:</p>
            <ol className="list-decimal list-inside mt-2 space-y-1">
              <li>Sign up for a Stripe account at <a href="https://stripe.com" target="_blank" rel="noopener noreferrer" className="underline">stripe.com</a></li>
              <li>Get your test API keys from the Stripe dashboard</li>
              <li>Update your <code className="bg-yellow-100 px-1 rounded">.env.local</code> file with:</li>
            </ol>
            <pre className="mt-2 bg-yellow-100 p-2 rounded text-xs overflow-x-auto">
{`NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_your_key_here
STRIPE_SECRET_KEY=sk_test_your_key_here`}
            </pre>
          </div>
        </div>

        <div className="bg-gray-50 rounded-lg p-4">
          <div className="flex items-center justify-center text-sm text-gray-600 mb-2">
            <FaLock className="h-4 w-4 mr-2" />
            Payment form will appear here once configured
          </div>
        </div>

        <button
          type="button"
          disabled
          className="w-full bg-gray-300 text-gray-500 px-6 py-3 rounded-md font-medium cursor-not-allowed"
        >
          Complete Order - Configure Stripe First
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {isRefreshingPrices && (
        <p role="status" className="text-sm text-gray-600">Checking current prices...</p>
      )}
      {priceRefreshError && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-md p-3">
          <p className="text-sm text-red-600">{priceRefreshError}</p>
          <button
            type="button"
            onClick={() => setPriceRefreshAttempt(attempt => attempt + 1)}
            className="mt-2 text-sm text-red-700 underline"
          >
            Retry price check
          </button>
        </div>
      )}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-2">
          Card Information
        </label>
        <div className="border border-gray-300 rounded-md p-3 bg-white">
          <CardElement options={cardElementOptions} />
        </div>
      </div>

      {paymentError && (
        <div role="alert" className="bg-red-50 border border-red-200 rounded-md p-3">
          <p className="text-sm text-red-600">{paymentError}</p>
        </div>
      )}

      <div className="bg-gray-50 rounded-lg p-4">
        <div className="flex items-center justify-center text-sm text-gray-600 mb-2">
          <FaLock className="h-4 w-4 mr-2" />
          Your payment information is secure and encrypted
        </div>
        <p className="text-xs text-gray-500 text-center">
          Powered by Stripe. We never store your card details.
        </p>
      </div>

      <button
        type="submit"
        disabled={!stripe || isProcessing || isRefreshingPrices || !!priceRefreshError}
        className="w-full bg-green-500 text-white px-6 py-3 rounded-md hover:bg-green-600 transition-colors font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
      >
        {isProcessing ? (
          <>
            <FaSpinner className="animate-spin h-4 w-4 mr-2" />
            Processing Payment...
          </>
        ) : (
          `Complete Order - $${calculateTotal().toFixed(2)}`
        )}
      </button>
    </form>
  );
}
