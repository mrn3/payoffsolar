'use client';

import React, { useEffect, useRef } from 'react';
import { FaInfoCircle, FaTimes } from 'react-icons/fa';

export const LIMITED_ACCESS_PANEL_ID = 'limited-access-info';

const LIMITED_ACCESS_LOCATIONS = [
  'Airports',
  'Amazon and other restricted fulfillment facilities',
  'Automotive repair shops',
  'Auto body shops',
  'Banks',
  'Campgrounds',
  'Car dealerships',
  'Car washes',
  'Churches and other places of worship',
  'Colleges and universities',
  'Construction sites',
  'Country clubs',
  'Daycare centers',
  'Fairgrounds and carnivals',
  'Farms and ranches',
  'Fire stations',
  'Funeral homes',
  'Gas stations',
  'Gated or secured businesses',
  'Golf courses',
  'Government facilities',
  'Hospitals',
  'Hotels, motels and resorts',
  'Medical offices',
  'Military installations',
  'Mines and oil fields',
  'National parks',
  'Nursing homes',
  'Ports and secured terminals',
  'Postal facilities',
  'Power plants',
  'Prisons and jails',
  'Public libraries',
  'Restaurants',
  'Schools',
  'Self-storage facilities',
  'Shopping malls',
  'Stadiums and arenas',
  'Strip malls and shopping centers',
  'Veterinary hospitals',
  'Businesses without regular public access',
  'Businesses with restricted truck access',
];

export function LimitedAccessButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      data-limited-access-toggle
      aria-label="What is a limited access location?"
      aria-expanded={open}
      aria-controls={LIMITED_ACCESS_PANEL_ID}
      onClick={(event) => {
        // The button sits inside the option's label; don't let the click select the radio
        event.preventDefault();
        onToggle();
      }}
      className="inline-flex align-middle mx-1 text-green-600 hover:text-green-700 focus:outline-none focus:ring-2 focus:ring-green-500 rounded-full"
    >
      <FaInfoCircle className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

export function LimitedAccessPanel({ onClose }: { onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const handlePointer = (event: MouseEvent) => {
      const target = event.target as Element;
      if (!panelRef.current?.contains(target) && !target.closest?.('[data-limited-access-toggle]')) onClose();
    };
    document.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handlePointer);
    return () => {
      document.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handlePointer);
    };
  }, [onClose]);

  return (
    <div
      ref={panelRef}
      id={LIMITED_ACCESS_PANEL_ID}
      role="dialog"
      aria-labelledby={`${LIMITED_ACCESS_PANEL_ID}-title`}
      className="relative mt-2 ml-6 rounded-lg border border-gray-200 bg-white p-4 shadow-lg"
    >
      <span
        aria-hidden="true"
        className="absolute -top-2 left-6 h-4 w-4 rotate-45 border-l border-t border-gray-200 bg-white"
      />
      <div className="flex items-start justify-between gap-4">
        <h4 id={`${LIMITED_ACCESS_PANEL_ID}-title`} className="text-sm font-semibold text-gray-900">
          Limited access locations
        </h4>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="text-gray-400 hover:text-gray-600 focus:outline-none focus:ring-2 focus:ring-green-500 rounded"
        >
          <FaTimes className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      <p className="mt-2 text-xs text-gray-700">
        The following locations may be subject to limited access pickup or delivery charges. A commercial
        address, loading dock or forklift does not automatically exempt a location.
      </p>
      <ul className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 list-disc pl-5 text-xs text-gray-700">
        {LIMITED_ACCESS_LOCATIONS.map(location => (
          <li key={location}>{location}</li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-gray-500">
        This list is illustrative, not exhaustive. Some carriers expressly list particular facility types; others
        assess charges based on access or receiving conditions.
      </p>
    </div>
  );
}
