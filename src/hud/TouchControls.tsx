import { useRef, useState } from 'react';
import type { InputState } from '../game/types';
import { useIsTouchDevice } from './useIsTouchDevice';

interface TouchControlsProps {
  onControl: (key: keyof InputState, value: number | boolean) => void;
  boostPct?: number;
  boosting?: boolean;
  drifting?: boolean;
}

/**
 * Minimal translucent outline mobile landscape driving controls:
 * - Bottom-left: circular Nitro lightning ring above < and > steering rings (slide-to-steer safe)
 * - Bottom-right: compact Drift ring, notched Brake pedal (-), and tall Gas pedal (^)
 */
export function TouchControls({
  onControl,
  boostPct = 0,
  boosting = false,
  drifting = false,
}: TouchControlsProps) {
  const isTouch = useIsTouchDevice();
  const [active, setActive] = useState<Record<string, boolean>>({});
  const steerState = useRef<{ left: boolean; right: boolean; last: -1 | 0 | 1 }>({
    left: false,
    right: false,
    last: 0,
  });

  if (!isTouch) return null;

  const emitSteer = () => {
    const { left, right, last } = steerState.current;
    const next = left && right ? last : right ? 1 : left ? -1 : 0;
    onControl('steer', next);
  };

  const setSteerDir = (dir: -1 | 1, pressed: boolean) => {
    const key = dir === -1 ? 'left' : 'right';
    steerState.current[key] = pressed;
    if (pressed) {
      steerState.current.last = dir;
    } else if (steerState.current.last === dir) {
      steerState.current.last = steerState.current.left ? -1 : steerState.current.right ? 1 : 0;
    }
    setActive((s) => ({ ...s, [key]: pressed }));
    emitSteer();
  };

  const bindBtn = (id: string, onDown: () => void, onUp: () => void) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic capture fallback
      }
      setActive((s) => ({ ...s, [id]: true }));
      onDown();
    },
    onPointerUp: (e: React.PointerEvent) => {
      e.preventDefault();
      setActive((s) => ({ ...s, [id]: false }));
      onUp();
    },
    onPointerCancel: () => {
      setActive((s) => ({ ...s, [id]: false }));
      onUp();
    },
    'data-active': active[id] ? 'true' : 'false',
  });

  const boostReady = boostPct >= 20;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.9rem,env(safe-area-inset-left))] pr-[max(0.9rem,env(safe-area-inset-right))] flex items-end justify-between z-30"
      aria-label="Touch driving controls"
    >
      {/* Left thumb cluster: Nitro ring stacked above minimal < > steering rings */}
      <div className="pointer-events-auto flex flex-col items-start gap-3">
        <button
          type="button"
          aria-label="Nitro boost"
          className={`mobile-ctrl-ring w-12 h-12 rounded-full flex items-center justify-center relative ml-1 ${
            boosting || active.boost
              ? 'border-[#F2C200] bg-[#F2C200]/28 text-[#F2C200] shadow-[0_0_16px_rgba(242,194,0,0.45)]'
              : boostReady
                ? 'border-[#EDE8DF]/82 bg-[#08090C]/32 text-[#EDE8DF]'
                : 'border-[#EDE8DF]/34 bg-[#08090C]/20 text-[#EDE8DF]/45'
          }`}
          {...bindBtn(
            'boost',
            () => onControl('boost', true),
            () => onControl('boost', false)
          )}
        >
          <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current" aria-hidden="true">
            <polygon points="13,2 4,14 11,14 10,22 20,10 13,10" />
          </svg>
        </button>

        <div
          className="flex items-center gap-3 touch-none"
          onPointerMove={(e) => {
            if (e.buttons === 0 && e.pointerType === 'mouse') return;
            if (!steerState.current.left && !steerState.current.right) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const midX = rect.left + rect.width * 0.5;
            const nextDir: -1 | 1 = e.clientX < midX ? -1 : 1;
            if (nextDir === -1 && !steerState.current.left) {
              steerState.current.left = true;
              steerState.current.right = false;
              steerState.current.last = -1;
              setActive((s) => ({ ...s, left: true, right: false }));
              emitSteer();
            } else if (nextDir === 1 && !steerState.current.right) {
              steerState.current.right = true;
              steerState.current.left = false;
              steerState.current.last = 1;
              setActive((s) => ({ ...s, left: false, right: true }));
              emitSteer();
            }
          }}
        >
          <button
            type="button"
            aria-label="Steer left"
            className="mobile-ctrl-ring w-[62px] h-[62px] rounded-full flex items-center justify-center border-[#EDE8DF]/58 bg-[#08090C]/22 text-[#EDE8DF]"
            onPointerDown={(e) => {
              e.preventDefault();
              setSteerDir(-1, true);
            }}
            onPointerUp={(e) => {
              e.preventDefault();
              setSteerDir(-1, false);
            }}
            onPointerCancel={() => setSteerDir(-1, false)}
            onPointerLeave={(e) => {
              if (e.pointerType === 'mouse' && e.buttons === 0) setSteerDir(-1, false);
            }}
            data-active={active.left ? 'true' : 'false'}
          >
            <svg viewBox="0 0 24 24" className="w-6 h-6 fill-none stroke-current" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M14.5 6L8.5 12l6 6" />
            </svg>
          </button>
          <button
            type="button"
            aria-label="Steer right"
            className="mobile-ctrl-ring w-[62px] h-[62px] rounded-full flex items-center justify-center border-[#EDE8DF]/58 bg-[#08090C]/22 text-[#EDE8DF]"
            onPointerDown={(e) => {
              e.preventDefault();
              setSteerDir(1, true);
            }}
            onPointerUp={(e) => {
              e.preventDefault();
              setSteerDir(1, false);
            }}
            onPointerCancel={() => setSteerDir(1, false)}
            onPointerLeave={(e) => {
              if (e.pointerType === 'mouse' && e.buttons === 0) setSteerDir(1, false);
            }}
            data-active={active.right ? 'true' : 'false'}
          >
            <svg viewBox="0 0 24 24" className="w-6 h-6 fill-none stroke-current" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9.5 6l6 6-6 6" />
            </svg>
          </button>
        </div>
      </div>

      {/* Right thumb cluster: Drift ring + minimal notched Brake & tall Gas pedals */}
      <div className="pointer-events-auto flex items-end gap-2.5">
        <div className="flex flex-col items-end gap-2.5 mb-0.5">
          <button
            type="button"
            aria-label="Handbrake drift"
            className={`mobile-ctrl-ring w-11 h-11 rounded-full flex items-center justify-center ${
              drifting || active.drift
                ? 'border-[#D96B27] bg-[#D96B27]/34 text-[#EDE8DF]'
                : 'border-[#EDE8DF]/50 bg-[#08090C]/22 text-[#EDE8DF]/86'
            }`}
            {...bindBtn(
              'drift',
              () => onControl('drift', true),
              () => onControl('drift', false)
            )}
          >
            <svg viewBox="0 0 24 24" className="w-5 h-5 fill-none stroke-current" strokeWidth="1.9" strokeLinecap="round" aria-hidden="true">
              <circle cx="12" cy="12" r="5" />
              <path d="M5 18c1.5-1.5 2-3.5 2-6M19 6c-1.5 1.5-2 3.5-2 6" />
            </svg>
          </button>

          <button
            type="button"
            aria-label="Brake or reverse"
            className="mobile-pedal mobile-pedal-brake w-[52px] h-[56px] flex flex-col items-center justify-between py-2.5 text-[#EDE8DF]"
            {...bindBtn(
              'brake',
              () => onControl('brake', 1),
              () => onControl('brake', 0)
            )}
          >
            <span className="w-4 h-[2px] bg-current opacity-80" />
            <span className="w-5 h-[2px] bg-current opacity-45" />
          </button>
        </div>

        <button
          type="button"
          aria-label="Accelerate"
          className="mobile-pedal mobile-pedal-gas w-[58px] h-[108px] flex flex-col items-center justify-between py-4 text-[#EDE8DF]"
          {...bindBtn(
            'gas',
            () => onControl('throttle', 1),
            () => onControl('throttle', 0)
          )}
        >
          <svg viewBox="0 0 24 14" className="w-5 h-3 fill-none stroke-current" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 11l8-8 8 8" />
          </svg>
          <svg viewBox="0 0 24 10" className="w-4 h-2.5 fill-none stroke-current opacity-55" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 8l7-6 7 6" />
          </svg>
        </button>
      </div>
    </div>
  );
}
