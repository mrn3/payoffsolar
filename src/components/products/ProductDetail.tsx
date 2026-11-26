'use client';

import React, { useState, useEffect, useMemo, useSyncExternalStore } from 'react';
import {useSearchParams} from 'next/navigation';
import Link from 'next/link';
import type { ProductDetails } from '@/lib/catalog';
import ImageCarousel from '@/components/ui/ImageCarousel';
import Breadcrumb from '@/components/ui/Breadcrumb';
import RelatedProducts from '@/components/products/RelatedProducts';
import ShippingEstimator from '@/components/products/ShippingEstimator';
import { useCart } from '@/contexts/CartContext';
import { trackViewItem, formatGAItem } from '@/components/GoogleAnalytics';
import {FaArrowLeft, FaImage, FaMinus, FaPlus, FaShoppingCart, FaFilePdf, FaDownload, FaTag, FaBox} from 'react-icons/fa';
import toast from 'react-hot-toast';
import { createTextPreview } from '@/lib/utils/text';
import { isAndroid, isInAppBrowser } from '@/lib/utils/deviceDetection';
import {
  getPalletQuantity, getPalletUnitPrice, resolvePalletPricing, PALLET_SHIPPING_ZONES,
} from '@/lib/utils/pallet';
const subscribeToDevice = () => () => {};
const serverDeviceSnapshot = () => false;
const clientSnapshot = () => true;
export default function ProductDetail({ product }: { product: ProductDetails }) {
  const searchParams = useSearchParams();
  const { addItem, applyAffiliateCode, getDiscountedPrice, state } = useCart();

  const [quantity, setQuantity] = useState(1);
  const [purchaseType, setPurchaseType] = useState<'individual' | 'pallet'>('individual');
  const [pallets, setPallets] = useState(1);

  const palletQuantity = getPalletQuantity(product, { name: product.category_name, slug: product.category_slug });
  const palletConfig = useMemo(() => resolvePalletPricing(product.pallet_pricing), [product.pallet_pricing]);
  const palletUnitPrice = palletQuantity ? getPalletUnitPrice(product.price, palletConfig) : 0;
  const maxPallets = palletQuantity ? Math.floor((product.quantity_available || 0) / palletQuantity) : 0;
  const isPalletPurchase = purchaseType === 'pallet' && !!palletQuantity;
  const isAndroidDevice = useSyncExternalStore(subscribeToDevice, isAndroid, serverDeviceSnapshot);
  const isInAppBrowserDetected = useSyncExternalStore(subscribeToDevice, isInAppBrowser, serverDeviceSnapshot);
  const isClient = useSyncExternalStore(subscribeToDevice, clientSnapshot, serverDeviceSnapshot);

  useEffect(() => {
    const gaItem = formatGAItem({
      id: product.id,
      sku: product.sku,
      name: product.name,
      price: product.price,
      category_name: product.category_name || 'Product',
    }, 1);
    trackViewItem('USD', product.price, [gaItem]);
  }, [product]);

  // Check for affiliate code in URL
  useEffect(() => {
    const handleAffiliateCode = async (code: string) => {
      try {
        const response = await fetch(`/api/public/affiliate-codes/${encodeURIComponent(code)}`);
        if (response.ok) {
          const data = await response.json();
          applyAffiliateCode(data.affiliateCode);
          toast.success(`Discount code "${code}" applied!`);
        } else {
          console.warn('Invalid affiliate code:', code);
        }
      } catch (error) {
        console.error('Error applying affiliate code:', error);
      }
    };
    const affiliateCode = searchParams.get('ref');
    if (affiliateCode && !state.affiliateCode) {
      handleAffiliateCode(affiliateCode);
    }
  }, [searchParams, state.affiliateCode, applyAffiliateCode]);

  const formatPrice = (price: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
    }).format(price);
  };

  const handleAddToCart = () => {
    if (product) {
      const availableQuantity = product.quantity_available || 0;
      if (availableQuantity === 0) {
        toast.error('This product is currently out of stock');
        return;
      }
      if (isPalletPurchase && palletQuantity) {
        if (pallets < 1 || pallets > maxPallets) {
          toast.error(maxPallets === 0
            ? 'Not enough stock for a full pallet'
            : `Only ${maxPallets} full pallet${maxPallets === 1 ? '' : 's'} available`);
          return;
        }
        const units = pallets * palletQuantity;
        addItem({
          product_id: product.id,
          product_name: product.name,
          product_sku: product.sku,
          product_price: palletUnitPrice,
          product_regular_price: Number(product.price),
          product_image_url: product.images?.[0]?.image_url,
          product_tax_percentage: product.tax_percentage || 0,
          is_pallet: true,
          pallet_quantity: palletQuantity,
        }, units);
        toast.success(`Added ${pallets} pallet${pallets === 1 ? '' : 's'} (${units} panels) of ${product.name} to cart`);
        return;
      }
      if (quantity > availableQuantity) {
        toast.error(`Only ${availableQuantity} items available in stock`);
        return;
      }

      addItem({
        product_id: product.id,
        product_name: product.name,
        product_sku: product.sku,
        product_price: product.price,
        product_image_url: product.images?.[0]?.image_url,
        product_tax_percentage: product.tax_percentage || 0,
      }, quantity);
      toast.success(`Added ${quantity} ${product.name} to cart`);
    }
  };

  const handlePalletsChange = (delta: number) => {
    setPallets(prev => Math.max(1, Math.min(prev + delta, Math.max(1, maxPallets))));
  };

  const handleQuantityChange = (delta: number) => {
    const availableQuantity = product?.quantity_available || 0;
    setQuantity(prev => {
      const newQuantity = prev + delta;
      return Math.max(1, Math.min(newQuantity, availableQuantity));
    });
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="container mx-auto px-4 py-8">
        {/* Breadcrumb */}
        <Breadcrumb
          items={[
            { label: 'Products', href: '/products' },
            { label: product.name }
          ]}
          className="mb-6"
        />

        {/* Back Button */}
        <div className="mb-6">
          <Link
            href="/products"
            className="inline-flex items-center text-green-600 hover:text-green-700 transition-colors"
          >
            <FaArrowLeft className="h-4 w-4 mr-2" />
            Back to Products
          </Link>
        </div>

        <div className="bg-white rounded-lg shadow-lg overflow-hidden">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 p-8">
            {/* Product Images */}
            <div>
              {product.images && product.images.length > 0 ? (
                <ImageCarousel images={product.images} />
              ) : (
                <div className="aspect-square bg-gray-100 rounded-lg flex items-center justify-center">
                  <FaImage className="h-24 w-24 text-gray-400" />
                </div>
              )}
            </div>

            {/* Product Details */}
            <div>
              <div className="mb-4">
                {product.category_name && (
                  <span className="inline-block bg-green-100 text-green-800 text-sm px-3 py-1 rounded-full mb-2">
                    {product.category_name}
                  </span>
                )}
                <h1 className="text-3xl font-bold text-gray-900 mb-2">
                  {product.name}
                </h1>
                <p className="text-sm text-gray-500">SKU: {product.sku}</p>
                <p className="text-sm text-gray-500">
                  Quantity Available: {product.quantity_available || 0}
                </p>
                {palletQuantity && (
                  <p className="text-sm text-gray-500">
                    Pallet Quantity: {palletQuantity} panels per pallet
                  </p>
                )}
              </div>

              {/* Price */}
              <div className="mb-6">
                {state.affiliateCode ? (
                  <div>
                    <div className="flex items-center gap-2 mb-2">
                      <span className="text-lg text-gray-500 line-through">
                        {formatPrice(product.price)}
                      </span>
                      <span className="bg-green-100 text-green-800 text-sm px-2 py-1 rounded flex items-center gap-1">
                        <FaTag className="h-3 w-3" />
                        {state.affiliateCode.code}
                      </span>
                    </div>
                    <span className="text-3xl font-bold text-green-600">
                      {formatPrice(getDiscountedPrice(product.price))}
                    </span>
                  </div>
                ) : (
                  <span className="text-3xl font-bold text-gray-900">
                    {formatPrice(product.price)}
                  </span>
                )}
              </div>

              {/* Description */}
              {product.description && (
                <div className="mb-6">
                  <h3 className="text-lg font-semibold text-gray-900 mb-2">Description</h3>
                  <div
                    className="text-gray-700 prose prose-sm max-w-none"
                    dangerouslySetInnerHTML={{ __html: product.description }}
                  />
                </div>
              )}

              {/* Bundle Components */}
              {!!product.is_bundle && product.bundle_items && product.bundle_items.length > 0 && (
                <div className="mb-6">
                  <h3 className="text-lg font-semibold text-gray-900 mb-4 flex items-center">
                    <FaBox className="mr-2" />
                    Bundle Components
                  </h3>
                  <div className="bg-gray-50 rounded-lg overflow-hidden">
                    <table className="w-full">
                      <thead className="bg-gray-100">
                        <tr>
                          <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">Image</th>
                          <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">Product</th>
                          <th className="px-4 py-3 text-left text-sm font-medium text-gray-700">Description</th>
                          <th className="px-4 py-3 text-center text-sm font-medium text-gray-700">Quantity</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200">
                        {product.bundle_items.map((item) => (
                          <tr key={item.id} className="bg-white">
                            <td className="px-4 py-3">
                              {item.component_product_image_url ? (
                                <img
                                  src={item.component_product_image_url}
                                  alt={item.component_product_name || 'Component'}
                                  className="h-12 w-12 object-cover rounded border"
                                />
                              ) : (
                                <div className="h-12 w-12 bg-gray-100 rounded border flex items-center justify-center">
                                  <FaImage className="h-4 w-4 text-gray-400" />
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <div>
                                <p className="text-sm font-medium text-gray-900">
                                  {item.component_product_name || 'Unknown Product'}
                                </p>
                                {item.component_product_sku && (
                                  <p className="text-xs text-gray-500">
                                    SKU: {item.component_product_sku}
                                  </p>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <p className="text-sm text-gray-600">
                                {item.component_product_description
                                  ? createTextPreview(item.component_product_description, 100)
                                  : 'Component of this bundle package'
                                }
                              </p>
                            </td>
                            <td className="px-4 py-3 text-center">
                              <span className="text-sm font-medium text-gray-900">
                                {item.quantity}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Data Sheet Section */}
              {product.data_sheet_url && (
                <div className="mb-8">
                  <h3 className="text-lg font-semibold text-gray-900 mb-3">Documentation</h3>
                  <div className="border border-gray-200 rounded-lg p-4">
                    <div className="flex items-center justify-between mb-4">
                      <div className="flex items-center space-x-3">
                        <FaFilePdf className="text-red-500 text-xl" />
                        <div>
                          <p className="text-sm font-medium text-gray-900">
                            Product Data Sheet
                          </p>
                          <p className="text-xs text-gray-500">PDF Document</p>
                        </div>
                      </div>
                      <a
                        href={product.data_sheet_url}
                        {...(!isInAppBrowserDetected && {
                          target: "_blank",
                          rel: "noopener noreferrer"
                        })}
                        download
                        className="inline-flex items-center px-3 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 transition-colors"
                      >
                        <FaDownload className="mr-2 h-4 w-4" />
                        Download
                      </a>
                    </div>

                    {/* PDF Viewer - Hidden on Android to prevent auto-download */}
                    {!isAndroidDevice && (
                      <div className="w-full h-96 border border-gray-300 rounded-md overflow-hidden">
                        <iframe
                          src={`${product.data_sheet_url}#toolbar=1&navpanes=0&scrollbar=1`}
                          className="w-full h-full"
                          title="Product Data Sheet"
                        />
                      </div>
                    )}

                    {/* Android user message */}
                    {isAndroidDevice && (
                      <div className="bg-blue-50 border border-blue-200 rounded-md p-4 text-center">
                        <FaFilePdf className="mx-auto h-12 w-12 text-blue-500 mb-2" />
                        <p className="text-sm text-gray-700">
                          Click the Download button above to view the product data sheet
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Quantity and Add to Cart */}
              <div className="border-t pt-6">
                {palletQuantity && (
                  <fieldset className="mb-4">
                    <legend className="text-sm font-medium text-gray-700 mb-2">Purchase option</legend>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className={`flex items-start gap-3 border rounded-lg p-3 cursor-pointer ${
                        purchaseType === 'individual' ? 'border-green-600 bg-green-50' : 'border-gray-300'
                      }`}>
                        <input
                          type="radio"
                          name="purchaseType"
                          value="individual"
                          checked={purchaseType === 'individual'}
                          onChange={() => setPurchaseType('individual')}
                          className="mt-1"
                        />
                        <span>
                          <span className="block text-sm font-medium text-gray-900">Individual panels</span>
                          <span className="block text-sm text-gray-600">{formatPrice(getDiscountedPrice(Number(product.price)))} per panel</span>
                        </span>
                      </label>
                      <label className={`flex items-start gap-3 border rounded-lg p-3 ${
                        maxPallets === 0 ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                      } ${purchaseType === 'pallet' ? 'border-green-600 bg-green-50' : 'border-gray-300'}`}>
                        <input
                          type="radio"
                          name="purchaseType"
                          value="pallet"
                          checked={purchaseType === 'pallet'}
                          disabled={maxPallets === 0}
                          onChange={() => setPurchaseType('pallet')}
                          className="mt-1"
                        />
                        <span>
                          <span className="block text-sm font-medium text-gray-900">
                            Full pallets ({palletQuantity} panels each)
                          </span>
                          <span className="block text-sm text-gray-600">
                            {formatPrice(getDiscountedPrice(palletUnitPrice))} per panel
                          </span>
                          {palletConfig.discount_per_unit > 0 && (
                            <span className="block text-xs font-medium text-green-700">
                              Save {formatPrice(palletConfig.discount_per_unit)} per panel
                            </span>
                          )}
                          {maxPallets === 0 && (
                            <span className="block text-xs text-red-600">Not enough stock for a full pallet</span>
                          )}
                        </span>
                      </label>
                    </div>
                  </fieldset>
                )}

                {isPalletPurchase && palletQuantity ? (
                  <div className="mb-4">
                    <div className="flex items-center space-x-4 mb-2">
                      <label className="text-sm font-medium text-gray-700">Pallets:</label>
                      <div className="flex items-center border border-gray-300 rounded-md">
                        <button
                          onClick={() => handlePalletsChange(-1)}
                          className="p-2 text-gray-500 hover:text-gray-700 transition-colors"
                          disabled={pallets <= 1}
                          aria-label="Decrease pallets"
                        >
                          <FaMinus className="h-3 w-3" />
                        </button>
                        <span className="px-4 py-2 text-gray-900 font-medium min-w-[3rem] text-center border-x">
                          {pallets}
                        </span>
                        <button
                          onClick={() => handlePalletsChange(1)}
                          className="p-2 text-gray-500 hover:text-gray-700 transition-colors disabled:text-gray-300 disabled:cursor-not-allowed"
                          disabled={pallets >= maxPallets}
                          aria-label="Increase pallets"
                        >
                          <FaPlus className="h-3 w-3" />
                        </button>
                      </div>
                      <span className="text-sm text-gray-600">
                        = {pallets * palletQuantity} panels · {formatPrice(getDiscountedPrice(palletUnitPrice) * pallets * palletQuantity)}
                      </span>
                    </div>
                    <div className="bg-gray-50 border border-gray-200 rounded-md p-3 text-sm text-gray-700">
                      <p className="font-medium text-gray-900 mb-1">Pallet shipping (first pallet)</p>
                      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
                        {PALLET_SHIPPING_ZONES.map(zone => (
                          <li key={zone.key} className="flex justify-between">
                            <span>{zone.label}</span>
                            <span>{formatPrice(palletConfig.shipping_rates[zone.key])}</span>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-2 text-xs text-gray-600">
                        Each additional pallet ships for {palletConfig.additional_pallet_percentage}% of the first pallet rate.
                        Exact shipping is calculated at checkout from your address.
                      </p>
                    </div>
                  </div>
                ) : (
                <div className="flex items-center space-x-4 mb-4">
                  <label className="text-sm font-medium text-gray-700">Quantity:</label>
                  <div className="flex items-center border border-gray-300 rounded-md">
                    <button
                      onClick={() => handleQuantityChange(-1)}
                      className="p-2 text-gray-500 hover:text-gray-700 transition-colors"
                      disabled={quantity <= 1}
                      aria-label="Decrease quantity"
                    >
                      <FaMinus className="h-3 w-3" />
                    </button>
                    <span className="px-4 py-2 text-gray-900 font-medium min-w-[3rem] text-center border-x">
                      {quantity}
                    </span>
                    <button
                      onClick={() => handleQuantityChange(1)}
                      className="p-2 text-gray-500 hover:text-gray-700 transition-colors disabled:text-gray-300 disabled:cursor-not-allowed"
                      disabled={quantity >= (product.quantity_available || 0)}
                      aria-label="Increase quantity"
                    >
                      <FaPlus className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                )}

                <button
                  onClick={handleAddToCart}
                  disabled={(product.quantity_available || 0) === 0}
                  className="w-full bg-green-600 text-white px-6 py-3 rounded-md hover:bg-green-700 transition-colors font-medium flex items-center justify-center space-x-2 disabled:bg-gray-300 disabled:cursor-not-allowed"
                >
                  <FaShoppingCart className="h-4 w-4" />
                  <span>
                    {(product.quantity_available || 0) === 0
                      ? 'Out of Stock'
                      : isPalletPurchase ? `Add ${pallets} Pallet${pallets === 1 ? '' : 's'} to Cart` : 'Add to Cart'}
                  </span>
                </button>

                {/* Rendered client-side only because it restores the saved location from storage */}
                {isClient && (product.quantity_available || 0) > 0 && (
                  <ShippingEstimator
                    productId={product.id}
                    quantity={isPalletPurchase && palletQuantity ? pallets * palletQuantity : quantity}
                    isPallet={isPalletPurchase}
                  />
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Related Products */}
        {product.category_id && (
          <div className="mt-12">
            <RelatedProducts 
              categoryId={product.category_id} 
              currentProductId={product.id}
            />
          </div>
        )}
      </div>
    </div>
  );
}
