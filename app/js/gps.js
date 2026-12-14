// GPS position and compass heading, published through store.js (`gps`).
// Nothing here touches the map, so lists and routing work the same whether or not the map is open.

import { gps, setGps, emit, getPref, setPref } from './store.js';
import { toast } from './components.js';

const HELP = {
  denied: 'Location is blocked. Allow it for this site in your browser settings, then try again.',
  unsupported: "This browser can't share a location.",
};

let watchId = null;
let compassOn = false;

/** Starts tracking. Call from a tap: iOS only shows its permission prompts reliably that way. */
export function startGps() {
  startCompass();
  if (watchId != null) return;
  if (!navigator.geolocation) {
    setGps({ error: 'denied' });
    return toast(HELP.unsupported);
  }
  setGps({ active: true, error: null });
  watchId = navigator.geolocation.watchPosition(onFix, onError, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
}

function onFix({ coords }) {
  if (!getPref('gpsOk')) setPref('gpsOk', true); // location worked once: later launches start it without a tap (resumeGps)
  setGps({ error: null, position: { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy } });
}

/** At launch: once location has worked on this phone, start it straight away, so Home and Nearby are sorted without a tap. */
export function resumeGps() {
  if (getPref('gpsOk') && navigator.geolocation) startGps();
}

function onError(err) {
  console.warn('GPS error:', err.code, err.message);
  if (err.code === err.PERMISSION_DENIED) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
    setGps({ position: null, active: false, error: 'denied' });
    return toast(HELP.denied);
  }
  // "Unavailable" and "timeout" are usually momentary (indoors, between buildings).
  // The watch keeps running and the last known position stays in use.
  setGps({ error: 'searching' });
}

/** Compass heading for the direction cone on the blue dot. iOS asks for permission once. */
function startCompass() {
  const Orientation = window.DeviceOrientationEvent;
  if (compassOn || !Orientation) return;
  const listen = () => {
    compassOn = true;
    window.addEventListener('ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation', onOrientation);
  };
  if (typeof Orientation.requestPermission === 'function') {
    Orientation.requestPermission().then((state) => state === 'granted' && listen()).catch(() => {});
  } else listen();
}

function onOrientation(e) {
  const heading = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? 360 - e.alpha : null);
  if (heading == null) return;
  if (gps.heading != null && Math.abs(heading - gps.heading) < 3) return; // ignore jitter
  gps.heading = heading;
  emit('heading', heading);
}
