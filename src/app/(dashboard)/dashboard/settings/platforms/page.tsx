import { permanentRedirect } from 'next/navigation';

// Marketplace API credentials were retired; listings are managed from the Listings page.
export default function PlatformSettingsRedirect() {
  permanentRedirect('/dashboard/listings');
}
