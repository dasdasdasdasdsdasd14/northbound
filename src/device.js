// Who is playing, and how much rendering their device can afford.
//
// The same build runs on a phone, an iPad and a computer: touch detection picks
// the on-screen controls, and the pixel-ratio budget keeps the frame rate at
// the display's refresh rate on the slowest of them (an iPad 9th gen draws a
// Retina-sized canvas over a 60 Hz panel, where every extra pixel costs).

export function detectDevice() {
  const ua = navigator.userAgent ?? '';
  const iPadOS = /iPad/.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints ?? 0) > 1);
  const iPhone = /iPhone|iPod/.test(ua);
  const android = /Android/i.test(ua);
  // A coarse pointer is the usual signal; the touch-point count covers web
  // views that report a desktop user agent on an iPad.
  const touch = window.matchMedia('(any-pointer: coarse)').matches
    || ((navigator.maxTouchPoints ?? 0) > 0 && (iPadOS || iPhone || android));
  const screenWidth = window.screen?.width ?? 1024;
  const screenHeight = window.screen?.height ?? 768;
  const screenShort = Math.min(screenWidth, screenHeight);
  const tablet = iPadOS || (android && screenShort >= 600);
  const phone = iPhone || (android && !tablet);
  const dpr = window.devicePixelRatio || 1;

  // Tablets are the pixel-heaviest touch devices: keep the drawing buffer near
  // two megapixels whatever the panel size, and start a little below that so
  // the opening seconds hold 60 Hz. The adaptive scaler climbs if frames come
  // easily. Nothing here ever exceeds the 2x cap.
  let maxPixelRatio = Math.min(dpr, 2);
  if (tablet) {
    const budget = Math.sqrt(2200000 / Math.max(1, screenWidth * screenHeight));
    maxPixelRatio = Math.min(maxPixelRatio, Math.max(1, budget));
  }
  const startPixelRatio = tablet ? Math.min(maxPixelRatio, 1.35) : maxPixelRatio;

  return {
    touch,
    tablet,
    phone,
    iPadOS,
    android,
    desktop: !touch,
    dpr,
    maxPixelRatio,
    startPixelRatio
  };
}
