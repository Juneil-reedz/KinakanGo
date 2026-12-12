import { useCallback, useEffect, useState } from 'react';

// The phone's own location, through the browser's "Allow location" prompt.
// Customers, restaurants and riders use it so the map pins are where they
// really are, not a guess from the written address.
//
//   const { pos, state, message, ask } = useDeviceLocation({ auto: true });
//   state: 'idle' | 'asking' | 'ok' | 'denied' | 'unavailable'
//
// auto: true asks as soon as the page opens (the browser shows its prompt once;
// after the user answers it remembers). ask() asks again, e.g. from a button.
export default function useDeviceLocation({ auto = false } = {}) {
  const [pos, setPos]     = useState(null);
  const [state, setState] = useState('idle');

  const ask = useCallback(() => new Promise((resolve) => {
    if (!navigator.geolocation) { setState('unavailable'); resolve(null); return; }
    setState('asking');
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const p = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy };
        setPos(p); setState('ok'); resolve(p);
      },
      (err) => { setState(err?.code === 1 ? 'denied' : 'unavailable'); resolve(null); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  }), []);

  useEffect(() => { if (auto) ask(); }, [auto, ask]);

  const message = {
    asking:      'Getting your location…',
    denied:      'Location is blocked. Allow location for KinakanGo in your browser or phone settings, then tap Try again.',
    unavailable: 'Can’t get your location right now. Turn on GPS, then tap Try again.',
  }[state] || '';

  return { pos, state, message, ask };
}

// Same area the server accepts pins in (server/src/utils/devicePin.js)
export const inBongaoArea = ({ lat, lng }) => lat >= 4.85 && lat <= 5.25 && lng >= 119.55 && lng <= 120.0;
