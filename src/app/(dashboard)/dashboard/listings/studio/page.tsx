import { permanentRedirect } from 'next/navigation';

export default function ListingStudioRedirect() {
  permanentRedirect('/dashboard/listings');
}
