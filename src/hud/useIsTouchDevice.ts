import { useEffect, useState } from 'react';

const TOUCH_MEDIA = '(hover: none) and (pointer: coarse)';

function isForcedTouchPreview(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('touch') === '1';
  } catch {
    return false;
  }
}

/**
 * Detects real touch/coarse-pointer devices so resized narrow desktop windows
 * keep crisp desktop HUD telemetry instead of showing mobile touch paddles.
 * Supports ?touch=1 strictly for QA preview on desktop browsers.
 */
export function useIsTouchDevice(): boolean {
  const [isTouch, setIsTouch] = useState<boolean>(() => {
    if (isForcedTouchPreview()) return true;
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia(TOUCH_MEDIA).matches;
  });

  useEffect(() => {
    if (isForcedTouchPreview()) {
      setIsTouch(true);
      return;
    }
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia(TOUCH_MEDIA);
    const update = () => setIsTouch(mq.matches);
    update();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', update);
      return () => mq.removeEventListener('change', update);
    }
    mq.addListener(update);
    return () => mq.removeListener(update);
  }, []);

  return isTouch;
}
