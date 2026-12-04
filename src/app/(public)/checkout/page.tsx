'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useCart } from '@/contexts/CartContext';
import Breadcrumb from '@/components/ui/Breadcrumb';
import { trackBeginCheckout, formatGAItem } from '@/components/GoogleAnalytics';
import toast from 'react-hot-toast';
import { FaArrowLeft, FaImage, FaLock, FaTag } from 'react-icons/fa';
import { loadStripe } from '@stripe/stripe-js';
import { Elements } from '@stripe/react-stripe-js';
import { STRIPE_CONFIG } from '@/lib/stripe';
import PaymentForm from '@/components/checkout/PaymentForm';
import { LimitedAccessButton, LimitedAccessPanel } from '@/components/checkout/LimitedAccessInfo';
import { describePalletLine, getCartItemKey } from '@/lib/utils/pallet';
import { clearCheckoutForm, restoreCheckoutForm, saveCheckoutForm } from '@/lib/utils/checkoutStorage';
import { DELIVERY_OPTIONS, getDeliveryOption, isDeliveryMethod } from '@/lib/utils/deliveryOptions';
import { isValidPhoneNumber } from '@/lib/utils/phone';
// Removed direct import of ShippingService to avoid client-side Node.js module issues

interface CheckoutFormData {
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  shippingMethod: string;
  isLocalPickup?: boolean;
  selectedWarehouse?: string;
  deliveryOption?: string;
}

const LIMITED_ACCESS_TERM = 'limited access area';

const EMPTY_CHECKOUT_FORM: CheckoutFormData = {
  email: '',
  firstName: '',
  lastName: '',
  phone: '',
  address: '',
  city: '',
  state: '',
  zip: '',
  shippingMethod: 'standard',
  // Most freight deliveries are to homes without a dock or equipment to unload the pallet
  deliveryOption: 'liftgate_residential',
};

// Initialize Stripe
const stripePromise = loadStripe(STRIPE_CONFIG.publishableKey);

export default function CheckoutPage() {
  const { state, getTotalPrice, getTotalDiscount, getTotalTax } = useCart();
  // Restores what the customer already entered (e.g. after using the back button) and the
  // city/state/ZIP from a product-page shipping estimate. The form only renders once the
  // cart has loaded on the client, so restoring from storage here can't cause a hydration mismatch.
  const [formData, setFormData] = useState<CheckoutFormData>(() => restoreCheckoutForm(EMPTY_CHECKOUT_FORM));

  const [shippingMethods, setShippingMethods] = useState<Array<{
    name: string;
    cost: number;
    type?: string;
    palletShippingCost?: number;
    estimatedDays?: number;
    warehouses?: Array<{
      id: string;
      name: string;
      address?: string;
      city?: string;
      state?: string;
      zip?: string;
    }>;
  }>>([]);
  const [shippingCost, setShippingCost] = useState(0);
  const [loadingShipping, setLoadingShipping] = useState(false);
  const [selectedWarehouse, setSelectedWarehouse] = useState<string>(() => formData.selectedWarehouse || '');
  const [shippingError, setShippingError] = useState<string | null>(null);
  const [palletShipping, setPalletShipping] = useState<{
    zoneLabel?: string;
    totalCost: number;
    error?: string;
    lines: Array<{ productId: string; productName: string; pallets: number; firstPalletCost: number; additionalPalletCost: number; cost: number }>;
  } | null>(null);
  const [containsSolarPanels, setContainsSolarPanels] = useState(false);
  const [showLimitedAccess, setShowLimitedAccess] = useState(false);
  const closeLimitedAccess = useCallback(() => setShowLimitedAccess(false), []);
  const hasPalletItems = state.items.some(item => item.is_pallet);
  const selectedShippingMethod = shippingMethods.find(method =>
    method.name.toLowerCase().replace(/\s+/g, '-') === formData.shippingMethod
  ) || shippingMethods[0];
  // Solar panels ship by freight, so the customer must say how the pallet will be received
  const requiresDeliveryOption = containsSolarPanels && isDeliveryMethod(selectedShippingMethod);
  const selectedDeliveryOption = requiresDeliveryOption ? getDeliveryOption(formData.deliveryOption) : undefined;
  const totalShippingCost = Math.round((shippingCost + (selectedDeliveryOption?.surcharge || 0)) * 100) / 100;

  useEffect(() => {
    saveCheckoutForm({ ...formData, selectedWarehouse });
  }, [formData, selectedWarehouse]);

  // Track begin checkout event when page loads
  useEffect(() => {
    if (state.items.length > 0) {
      try {
        const items = state.items.map(item => formatGAItem({
          id: item.product_id,
          sku: item.product_sku,
          name: item.product_name,
          price: item.product_price,
          category_name: 'Product'
        }, item.quantity));

        trackBeginCheckout('USD', getTotalPrice(), items);
      } catch (error) {
        console.error('Error tracking begin checkout:', error);
      }
    }
  }, [state.items, getTotalPrice]);

  // Calculate shipping when address changes
  useEffect(() => {
    const calculateShippingCosts = async () => {
      setShippingError(null);
      if (state.items.length === 0) {
        setShippingMethods([]);
        setShippingCost(0);
        setPalletShipping(null);
        setContainsSolarPanels(false);
        return;
      }

      // Check if we have any products with local pickup options
      const hasLocalPickupOptions = state.items.some(item => {
        // This would need to be enhanced to check actual product shipping methods
        // For now, we'll always try to calculate shipping
        return false;
      });

      // If no address is provided and we don't have local pickup, don't calculate
      if (!hasLocalPickupOptions && (!formData.address || !formData.city || !formData.state || !formData.zip)) {
        setShippingMethods([]);
        setShippingCost(0);
        setPalletShipping(null);
        return;
      }

      setLoadingShipping(true);
      try {
        const cartItems = state.items.map(item => ({
          productId: item.product_id,
          quantity: item.quantity,
          isPallet: !!item.is_pallet
        }));

        const shippingAddress = formData.address && formData.city && formData.state && formData.zip ? {
          address: formData.address,
          city: formData.city,
          state: formData.state,
          zip: formData.zip
        } : null;

        // Call the cart shipping calculation API
        const response = await fetch('/api/shipping/calculate-cart', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            items: cartItems,
            shippingAddress: shippingAddress
          })
        });

        if (!response.ok) {
          const errorData = await response.json().catch(() => null);
          throw new Error(errorData?.error || `HTTP error! status: ${response.status}`);
        }

        const result = await response.json();
        setShippingMethods(result.methods);
        setPalletShipping(result.palletShipping || null);
        setContainsSolarPanels(!!result.containsSolarPanels);

        // Set the cost of the selected method or the cheapest one
        const selectedMethod = result.methods.find(m =>
          m.name.toLowerCase().replace(/\s+/g, '-') === formData.shippingMethod
        );
        const defaultMethod = selectedMethod || result.methods[0];
        setShippingCost(defaultMethod?.cost || 0);

      } catch (error) {
        console.error('Error calculating shipping:', error);
        // Pallet freight can't be estimated from the per-product fallbacks below
        if (state.items.some(item => item.is_pallet)) {
          setShippingMethods([]);
          setShippingCost(0);
          setPalletShipping(null);
          setShippingError(error instanceof Error && !error.message.startsWith('HTTP error')
            ? error.message
            : 'Unable to calculate pallet shipping right now. Please try again.');
          return;
        }
        // Try to get shipping methods from products directly as fallback
        try {
          const fallbackMethods = [];

          // Get shipping methods from each product in cart
          for (const item of state.items) {
            const response = await fetch(`/api/shipping/calculate?productId=${item.product_id}&quantity=${item.quantity}`);
            if (response.ok) {
              const data = await response.json();
              if (data.product?.shipping_methods?.length > 0) {
                // Product has custom shipping methods
                data.product.shipping_methods.forEach(method => {
                  const existingMethod = fallbackMethods.find(m => m.name === method.name);
                  if (!existingMethod) {
                    fallbackMethods.push({
                      name: method.name,
                      cost: method.cost || 0,
                      estimatedDays: method.type === 'free' ? 7 :
                                   method.cost === 49.99 ? 1 :
                                   method.cost === 29.99 ? 2 : 5
                    });
                  }
                });
              } else {
                // Product uses default methods - add them if not already present
                const defaultMethods = [
                  { name: 'Free Shipping', cost: 0, estimatedDays: 7 },
                  { name: 'Standard Shipping', cost: 9.99, estimatedDays: 5 },
                  { name: 'Express Shipping', cost: 29.99, estimatedDays: 2 },
                  { name: 'Overnight Shipping', cost: 49.99, estimatedDays: 1 }
                ];

                defaultMethods.forEach(method => {
                  const existingMethod = fallbackMethods.find(m => m.name === method.name);
                  if (!existingMethod) {
                    fallbackMethods.push(method);
                  }
                });
              }
            }
          }

          if (fallbackMethods.length > 0) {
            setShippingMethods(fallbackMethods);
            // Set the cost of the selected method or the first one
            const selectedMethod = fallbackMethods.find(m =>
              m.name.toLowerCase().replace(/\s+/g, '-') === formData.shippingMethod
            );
            const defaultMethod = selectedMethod || fallbackMethods[0];
            setShippingCost(defaultMethod?.cost || 0);
          } else {
            // Ultimate fallback to default methods
            const defaultMethods = [
              { name: 'Free Shipping', cost: 0, estimatedDays: 7 },
              { name: 'Standard Shipping', cost: 9.99, estimatedDays: 5 },
              { name: 'Express Shipping', cost: 29.99, estimatedDays: 2 },
              { name: 'Overnight Shipping', cost: 49.99, estimatedDays: 1 }
            ];
            setShippingMethods(defaultMethods);
            // Set the cost of the selected method or the first one
            const selectedMethod = defaultMethods.find(m =>
              m.name.toLowerCase().replace(/\s+/g, '-') === formData.shippingMethod
            );
            const defaultMethod = selectedMethod || defaultMethods[0];
            setShippingCost(defaultMethod?.cost || 0);
          }
        } catch (fallbackError) {
          console.error('Fallback shipping calculation also failed:', fallbackError);
          // Ultimate fallback to default methods
          const ultimateFallbackMethods = [
            { name: 'Free Shipping', cost: 0, estimatedDays: 7 },
            { name: 'Standard Shipping', cost: 9.99, estimatedDays: 5 },
            { name: 'Express Shipping', cost: 29.99, estimatedDays: 2 },
            { name: 'Overnight Shipping', cost: 49.99, estimatedDays: 1 }
          ];
          setShippingMethods(ultimateFallbackMethods);
          // Set the cost of the selected method or the first one
          const selectedMethod = ultimateFallbackMethods.find(m =>
            m.name.toLowerCase().replace(/\s+/g, '-') === formData.shippingMethod
          );
          const defaultMethod = selectedMethod || ultimateFallbackMethods[0];
          setShippingCost(defaultMethod?.cost || 0);
        }
      } finally {
        setLoadingShipping(false);
      }
    };

    // Debounce the calculation
    const timeoutId = setTimeout(calculateShippingCosts, 500);
    return () => clearTimeout(timeoutId);
  }, [formData.address, formData.city, formData.state, formData.zip, formData.shippingMethod, state.items]);

  // Set initial shipping cost when shipping methods are loaded
  useEffect(() => {
    if (shippingMethods.length > 0 && !formData.shippingMethod) {
      // Auto-select the first method (usually the cheapest)
      const firstMethod = shippingMethods[0];
      const methodValue = firstMethod.name.toLowerCase().replace(/\s+/g, '-');
      setFormData(prev => ({ ...prev, shippingMethod: methodValue }));
      setShippingCost(firstMethod.cost);
    }
  }, [shippingMethods, formData.shippingMethod]);

  const formatPrice = (price: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
    }).format(price);
  };

  const calculateShipping = () => {
    return totalShippingCost;
  };

  const calculateTotal = () => {
    return getTotalPrice() + calculateShipping() + getTotalTax();
  };

  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const validateForm = () => {
    const errors: Record<string, string> = {};

    if (!formData.email) errors.email = 'Email is required';
    if (!formData.firstName) errors.firstName = 'First name is required';
    if (!formData.lastName) errors.lastName = 'Last name is required';
    if (!formData.phone.trim()) errors.phone = 'Phone number is required';
    else if (!isValidPhoneNumber(formData.phone)) errors.phone = 'Enter a 10-digit US phone number';

    // Check shipping method requirements
    const selectedMethod = shippingMethods.find(method =>
      method.name.toLowerCase().replace(/\s+/g, '-') === formData.shippingMethod
    );
    const isLocalPickup = selectedMethod?.warehouses && selectedMethod.warehouses.length > 0;

    if (isLocalPickup) {
      // For local pickup, require warehouse selection
      if (!selectedWarehouse) {
        errors.selectedWarehouse = 'Please select a pickup location';
      }
    } else {
      // For shipping, require address fields
      if (!formData.address) errors.address = 'Address is required';
      if (!formData.city) errors.city = 'City is required';
      if (!formData.state) errors.state = 'State is required';
      if (!formData.zip) errors.zip = 'ZIP code is required';
      if (requiresDeliveryOption && !selectedDeliveryOption) {
        errors.deliveryOption = 'Please choose how you will receive your delivery';
      }
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));

    // Update shipping cost when method changes
    if (name === 'shippingMethod') {
      const selectedMethod = shippingMethods.find(method =>
        method.name.toLowerCase().replace(/\s+/g, '-') === value
      );
      if (selectedMethod) {
        setShippingCost(selectedMethod.cost);
        // Reset warehouse selection when changing shipping methods
        setSelectedWarehouse('');
        setFormData(prev => ({ ...prev, selectedWarehouse: '' }));
      }
    }

    // Clear error when user starts typing
    if (formErrors[name]) {
      setFormErrors(prev => ({ ...prev, [name]: '' }));
    }
  };

  const handleValidationError = (message: string) => {
    // Scroll to top to show validation errors
    window.scrollTo({ top: 0, behavior: 'smooth' });
    validateForm(); // This will set the form errors for display
  };

  const handlePaymentSuccess = (paymentIntentId: string) => {
    clearCheckoutForm();
    // Redirect to success page
    window.location.href = `/checkout/success?payment_intent=${paymentIntentId}`;
  };

  if (state.items.length === 0) {
    return (
      <div className="min-h-screen bg-gray-50">
        <div className="container mx-auto px-4 py-8">
          <div className="bg-white rounded-lg shadow-lg p-8 text-center">
            <h1 className="text-2xl font-bold text-gray-900 mb-4">Your cart is empty</h1>
            <p className="text-gray-600 mb-6">
              You need to add items to your cart before you can checkout.
            </p>
            <Link
              href="/products"
              className="inline-flex items-center bg-green-500 text-white px-6 py-3 rounded-md hover:bg-green-600 transition-colors font-medium"
            >
              <FaArrowLeft className="mr-2 h-4 w-4" />
              Continue Shopping
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="container mx-auto px-4 py-8">
        {/* Breadcrumb */}
        <Breadcrumb
          items={[
            { label: 'Cart', href: '/cart' },
            { label: 'Checkout' }
          ]}
          className="mb-6"
        />

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* Checkout Form */}
          <div className="bg-white rounded-lg shadow-lg p-6">
            <div className="flex items-center mb-6">
              <FaLock className="h-5 w-5 text-green-500 mr-2" />
              <h1 className="text-2xl font-bold text-gray-900">Secure Checkout</h1>
            </div>

            <div className="space-y-6">
              {/* Contact Information */}
              <div>
                <h2 className="text-lg font-semibold text-gray-900 mb-4">Contact Information</h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="email" className="block text-sm font-medium text-gray-700 mb-1">
                      Email Address *
                    </label>
                    <input
                      type="email"
                      id="email"
                      name="email"
                      required
                      autoComplete="email"
                      aria-describedby="email-help"
                      value={formData.email}
                      onChange={handleInputChange}
                      className={`w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent ${
                        formErrors.email ? 'border-red-300 bg-red-50' : 'border-gray-300'
                      }`}
                    />
                    {formErrors.email ? (
                      <p className="mt-1 text-sm text-red-600">{formErrors.email}</p>
                    ) : (
                      <p id="email-help" className="mt-1 text-xs text-gray-500">
                        We&apos;ll send delivery notifications here, and you can use it to log in to see your order history.
                      </p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="phone" className="block text-sm font-medium text-gray-700 mb-1">
                      Phone Number *
                    </label>
                    <input
                      type="tel"
                      id="phone"
                      name="phone"
                      required
                      autoComplete="tel"
                      inputMode="tel"
                      placeholder="Mobile number preferred"
                      aria-describedby="phone-help"
                      value={formData.phone}
                      onChange={handleInputChange}
                      className={`w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent ${
                        formErrors.phone ? 'border-red-300 bg-red-50' : 'border-gray-300'
                      }`}
                    />
                    {formErrors.phone ? (
                      <p className="mt-1 text-sm text-red-600">{formErrors.phone}</p>
                    ) : (
                      <p id="phone-help" className="mt-1 text-xs text-gray-500">
                        Please use a mobile number that can receive texts so we can send order and delivery updates.
                      </p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="firstName" className="block text-sm font-medium text-gray-700 mb-1">
                      First Name *
                    </label>
                    <input
                      type="text"
                      id="firstName"
                      name="firstName"
                      required
                      value={formData.firstName}
                      onChange={handleInputChange}
                      className={`w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent ${
                        formErrors.firstName ? 'border-red-300 bg-red-50' : 'border-gray-300'
                      }`}
                    />
                    {formErrors.firstName && (
                      <p className="mt-1 text-sm text-red-600">{formErrors.firstName}</p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="lastName" className="block text-sm font-medium text-gray-700 mb-1">
                      Last Name *
                    </label>
                    <input
                      type="text"
                      id="lastName"
                      name="lastName"
                      required
                      value={formData.lastName}
                      onChange={handleInputChange}
                      className={`w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent ${
                        formErrors.lastName ? 'border-red-300 bg-red-50' : 'border-gray-300'
                      }`}
                    />
                    {formErrors.lastName && (
                      <p className="mt-1 text-sm text-red-600">{formErrors.lastName}</p>
                    )}
                  </div>
                </div>
              </div>

              {/* Shipping Address */}
              <div>
                <h2 className="text-lg font-semibold text-gray-900 mb-4">Shipping Address</h2>
                <div className="space-y-4">
                  <div>
                    <label htmlFor="address" className="block text-sm font-medium text-gray-700 mb-1">
                      Street Address *
                    </label>
                    <input
                      type="text"
                      id="address"
                      name="address"
                      required
                      value={formData.address}
                      onChange={handleInputChange}
                      className={`w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent ${
                        formErrors.address ? 'border-red-300 bg-red-50' : 'border-gray-300'
                      }`}
                    />
                    {formErrors.address && (
                      <p className="mt-1 text-sm text-red-600">{formErrors.address}</p>
                    )}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label htmlFor="city" className="block text-sm font-medium text-gray-700 mb-1">
                        City *
                      </label>
                      <input
                        type="text"
                        id="city"
                        name="city"
                        required
                        value={formData.city}
                        onChange={handleInputChange}
                        className={`w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent ${
                          formErrors.city ? 'border-red-300 bg-red-50' : 'border-gray-300'
                        }`}
                      />
                      {formErrors.city && (
                        <p className="mt-1 text-sm text-red-600">{formErrors.city}</p>
                      )}
                    </div>
                    <div>
                      <label htmlFor="state" className="block text-sm font-medium text-gray-700 mb-1">
                        State *
                      </label>
                      <input
                        type="text"
                        id="state"
                        name="state"
                        required
                        value={formData.state}
                        onChange={handleInputChange}
                        className={`w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent ${
                          formErrors.state ? 'border-red-300 bg-red-50' : 'border-gray-300'
                        }`}
                      />
                      {formErrors.state && (
                        <p className="mt-1 text-sm text-red-600">{formErrors.state}</p>
                      )}
                    </div>
                    <div>
                      <label htmlFor="zip" className="block text-sm font-medium text-gray-700 mb-1">
                        ZIP Code *
                      </label>
                      <input
                        type="text"
                        id="zip"
                        name="zip"
                        required
                        value={formData.zip}
                        onChange={handleInputChange}
                        className={`w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-green-500 focus:border-transparent ${
                          formErrors.zip ? 'border-red-300 bg-red-50' : 'border-gray-300'
                        }`}
                      />
                      {formErrors.zip && (
                        <p className="mt-1 text-sm text-red-600">{formErrors.zip}</p>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Shipping Method */}
              <div>
                <h2 className="text-lg font-semibold text-gray-900 mb-4">Shipping Method</h2>
                {loadingShipping ? (
                  <div className="text-gray-500 text-center py-4">
                    Calculating shipping costs...
                  </div>
                ) : shippingMethods.length > 0 ? (
                  <div className="space-y-3">
                    {shippingMethods.map((method, index) => {
                      const methodValue = method.name.toLowerCase().replace(/\s+/g, '-');
                      const isLocalPickup = method.warehouses && method.warehouses.length > 0;
                      const isSelected = formData.shippingMethod === methodValue || (index === 0 && !shippingMethods.some(m => m.name.toLowerCase().replace(/\s+/g, '-') === formData.shippingMethod));

                      return (
                        <div key={index} className="border border-gray-200 rounded-lg p-4">
                          <label className="flex items-center">
                            <input
                              type="radio"
                              name="shippingMethod"
                              value={methodValue}
                              checked={isSelected}
                              onChange={handleInputChange}
                              className="mr-3"
                            />
                            <span className="flex-1">
                              <span className="text-gray-900">{method.name}</span>
                              {method.estimatedDays && (
                                <span className="text-gray-700 text-sm ml-1">
                                  ({method.estimatedDays} business day{method.estimatedDays !== 1 ? 's' : ''})
                                </span>
                              )}
                            </span>
                            <span className="font-medium text-gray-900">{formatPrice(method.cost)}</span>
                          </label>
                          {!!method.palletShippingCost && method.type !== 'pallet_freight' && (
                            <p className="mt-1 ml-6 text-xs text-gray-600">
                              Includes {formatPrice(method.palletShippingCost)} pallet freight
                            </p>
                          )}

                          {/* Warehouse selection for local pickup */}
                          {isLocalPickup && isSelected && (
                            <div className="mt-4 ml-6 space-y-2">
                              <h4 className="text-sm font-medium text-gray-900">Select Pickup Location:</h4>
                              {method.warehouses!.map((warehouse) => {
                                const warehouseAddress = [warehouse.address, warehouse.city, warehouse.state, warehouse.zip]
                                  .filter(Boolean)
                                  .join(', ');

                                return (
                                  <label key={warehouse.id} className="flex items-start">
                                    <input
                                      type="radio"
                                      name="selectedWarehouse"
                                      value={warehouse.id}
                                      checked={selectedWarehouse === warehouse.id}
                                      onChange={(e) => {
                                        setSelectedWarehouse(e.target.value);
                                        setFormData(prev => ({ ...prev, selectedWarehouse: e.target.value }));
                                      }}
                                      className="mr-3 mt-1"
                                    />
                                    <div className="flex-1">
                                      <div className="text-sm font-medium text-gray-900">{warehouse.name}</div>
                                      {warehouseAddress && (
                                        <div className="text-xs text-gray-600">{warehouseAddress}</div>
                                      )}
                                    </div>
                                  </label>
                                );
                              })}
                              {formErrors.selectedWarehouse && (
                                <div className="mt-2 text-sm text-red-600">{formErrors.selectedWarehouse}</div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : shippingError || palletShipping?.error ? (
                  <div role="alert" className="text-red-600 text-sm">
                    {shippingError || palletShipping?.error}
                  </div>
                ) : (
                  <div className="text-gray-500 text-sm">
                    Enter your shipping address to see available shipping options.
                  </div>
                )}

                {!loadingShipping && requiresDeliveryOption && (
                  <fieldset className="mt-4 border border-gray-200 rounded-lg p-4">
                    <legend className="px-1 text-sm font-semibold text-gray-900">Delivery Details *</legend>
                    <p className="text-sm text-gray-600 mb-3">
                      Solar panels ship on a pallet by freight truck. Please choose how you will receive your delivery:
                    </p>
                    {[...new Set(DELIVERY_OPTIONS.map(option => option.surcharge))].map(surcharge => (
                      <div key={surcharge} className="mb-3 last:mb-0">
                        <h3 className="text-sm font-medium text-gray-900 mb-2">
                          {surcharge === 0 ? 'No additional cost' : `Additional ${formatPrice(surcharge)}`}
                        </h3>
                        <div className="space-y-2">
                          {DELIVERY_OPTIONS.filter(option => option.surcharge === surcharge).map(option => {
                            const termEnd = option.description.indexOf(LIMITED_ACCESS_TERM) + LIMITED_ACCESS_TERM.length;
                            const hasLimitedAccess = termEnd >= LIMITED_ACCESS_TERM.length;
                            return (
                              <div key={option.id}>
                                <label className="flex items-start">
                                  <input
                                    type="radio"
                                    name="deliveryOption"
                                    value={option.id}
                                    checked={formData.deliveryOption === option.id}
                                    onChange={handleInputChange}
                                    className="mr-3 mt-1"
                                  />
                                  <span className="flex-1 text-sm text-gray-700">
                                    {hasLimitedAccess ? (
                                      <>
                                        {option.description.slice(0, termEnd)}
                                        <LimitedAccessButton
                                          open={showLimitedAccess}
                                          onToggle={() => setShowLimitedAccess(open => !open)}
                                        />
                                        {option.description.slice(termEnd)}
                                      </>
                                    ) : option.description}
                                  </span>
                                </label>
                                {hasLimitedAccess && showLimitedAccess && (
                                  <LimitedAccessPanel onClose={closeLimitedAccess} />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                    {formErrors.deliveryOption && (
                      <p className="mt-2 text-sm text-red-600">{formErrors.deliveryOption}</p>
                    )}
                  </fieldset>
                )}

                {!loadingShipping && hasPalletItems && palletShipping && palletShipping.lines.length > 0 && !!selectedShippingMethod?.palletShippingCost && (
                  <div className="mt-4 bg-gray-50 border border-gray-200 rounded-md p-3 text-sm text-gray-700">
                    <p className="font-medium text-gray-900">
                      Pallet freight{palletShipping.zoneLabel ? ` · ${palletShipping.zoneLabel}` : ''}
                    </p>
                    <ul className="mt-1 space-y-1">
                      {palletShipping.lines.map(line => (
                        <li key={line.productId} className="flex justify-between gap-4">
                          <span>
                            {line.productName}: {line.pallets} pallet{line.pallets === 1 ? '' : 's'}
                            {line.pallets > 1 && (
                              <span className="text-gray-500">
                                {' '}({formatPrice(line.firstPalletCost)} + {line.pallets - 1} × {formatPrice(line.additionalPalletCost)})
                              </span>
                            )}
                          </span>
                          <span>{formatPrice(line.cost)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* Payment Section */}
              <div>
                <h2 className="text-lg font-semibold text-gray-900 mb-4">Payment Information</h2>
                <Elements stripe={stripePromise}>
                  <PaymentForm
                    customerInfo={formData}
                    shippingMethod={formData.shippingMethod}
                    shippingCost={totalShippingCost}
                    shippingMethods={shippingMethods}
                    selectedWarehouse={selectedWarehouse}
                    deliveryOption={selectedDeliveryOption}
                    deliveryOptionRequired={requiresDeliveryOption}
                    onSuccess={handlePaymentSuccess}
                    onValidationError={handleValidationError}
                  />
                </Elements>
              </div>
            </div>
          </div>

          {/* Order Summary */}
          <div className="bg-white rounded-lg shadow-lg p-6 h-fit sticky top-8">
            <h2 className="text-lg font-semibold text-gray-900 mb-4">Order Summary</h2>
            
            {/* Cart Items */}
            <div className="space-y-4 mb-6">
              {state.items.map((item) => (
                <div key={getCartItemKey(item)} className="flex items-center space-x-3">
                  <div className="flex-shrink-0 w-12 h-12 bg-gray-200 rounded-md overflow-hidden">
                    {item.product_image_url ? (
                      <img
                        src={item.product_image_url}
                        alt={item.product_name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <FaImage className="h-4 w-4 text-gray-400" />
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-gray-900 truncate">
                      {item.product_name}
                    </p>
                    <p className="text-xs text-gray-500">
                      {item.is_pallet ? `Full pallet · ${describePalletLine(item)}` : `Qty: ${item.quantity}`}
                    </p>
                  </div>
                  <div className="text-right">
                    {state.affiliateCode ? (
                      <div>
                        <p className="text-xs text-gray-500 line-through">
                          {formatPrice(item.product_price * item.quantity)}
                        </p>
                        <p className="text-sm font-medium text-green-600">
                          {formatPrice(state.affiliateCode.discount_type === 'percentage'
                            ? (item.product_price - (item.product_price * state.affiliateCode.discount_value / 100)) * item.quantity
                            : Math.max(0, item.product_price - state.affiliateCode.discount_value) * item.quantity
                          )}
                        </p>
                      </div>
                    ) : (
                      <p className="text-sm font-medium text-gray-900">
                        {formatPrice(item.product_price * item.quantity)}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Totals */}
            <div className="space-y-3 border-t pt-4">
              <div className="flex justify-between text-gray-600">
                <span>Subtotal</span>
                <span>{formatPrice(getTotalPrice())}</span>
              </div>
              {state.affiliateCode && getTotalDiscount() > 0 && (
                <div className="flex justify-between text-green-600">
                  <span className="flex items-center gap-1">
                    <FaTag className="h-3 w-3" />
                    Discount ({state.affiliateCode.code})
                  </span>
                  <span>-{formatPrice(getTotalDiscount())}</span>
                </div>
              )}
              <div className="flex justify-between text-gray-600">
                <span>Shipping</span>
                <span>{formatPrice(calculateShipping())}</span>
              </div>
              {!!selectedDeliveryOption?.surcharge && (
                <p className="-mt-2 text-xs text-gray-500">
                  Includes {formatPrice(selectedDeliveryOption.surcharge)} liftgate delivery
                </p>
              )}
              {getTotalTax() > 0 && (
                <div className="flex justify-between text-gray-600">
                  <span>Tax</span>
                  <span>{formatPrice(getTotalTax())}</span>
                </div>
              )}
              <div className="border-t pt-3">
                <div className="flex justify-between text-lg font-semibold text-gray-900">
                  <span>Total</span>
                  <span>{formatPrice(calculateTotal())}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
