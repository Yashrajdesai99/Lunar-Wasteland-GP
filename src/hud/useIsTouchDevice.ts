import { useEffect, useState } from 'react';

const TOUCH_MEDIA = '(hover: none) and (pointer: coarse)';

/**
 * Detects real touch/coarse-pointer devices so resized narrow desktop windows
 * keep crisp desktop HUD telemetry instead of showing mobile touch paddles.
 */
export function useIsTouchDevice(): boolean {
  const [isTouch, setIsTouch] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia(TOUCH_MEDIA).matches;
  });

  useEffect(() => {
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
