import { useRef, useState } from 'react';
import type { InputState } from '../game/types';
import { useIsTouchDevice } from './useIsTouchDevice';

interface TouchControlsProps {
  onControl: (key: keyof InputState, value: number | boolean) => void;
}

/**
 * Machined tactile touch driving controls for mobile / tablet viewports.
 * Tracks overlapping left/right thumbs cleanly and supports slide-to-steer.
 */
export function TouchControls({ onControl }: TouchControlsProps) {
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
        // Synthetic or detached pointer fallback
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

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[max(0.65rem,env(safe-area-inset-bottom))] px-3 flex items-end justify-between z-30"
      aria-label="Touch driving controls"
    >
      {/* Left thumb: Steering paddles (supports slide-to-steer & thumb overlap) */}
      <div
        className="pointer-events-auto flex items-center gap-2 touch-none"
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
          className="touch-btn w-16 h-16 obsidian-glass border border-[#EFE6D4]/45 text-[#EFE6D4] flex items-center justify-center"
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
          <svg viewBox="0 0 24 24" className="w-7 h-7 fill-none stroke-current" strokeWidth="2.6" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" />
          </svg>
        </button>
        <button
          type="button"
          aria-label="Steer right"
          className="touch-btn w-16 h-16 obsidian-glass border border-[#EFE6D4]/45 text-[#EFE6D4] flex items-center justify-center"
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
          <svg viewBox="0 0 24 24" className="w-7 h-7 fill-none stroke-current" strokeWidth="2.6" aria-hidden="true">
            <path d="M9 5l7 7-7 7" />
          </svg>
        </button>
      </div>

      {/* Right thumb: Drift / Nitro + Brake / Gas pedals */}
      <div className="pointer-events-auto flex flex-col items-end gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Handbrake drift"
            className="touch-btn px-3 h-11 obsidian-glass border border-[#C75B21] text-[#EFE6D4] font-display text-sm tracking-[0.14em] font-extrabold flex items-center gap-1.5"
            {...bindBtn(
              'drift',
              () => onControl('drift', true),
              () => onControl('drift', false)
            )}
          >
            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="2.2" aria-hidden="true">
              <path d="M4 18c4-1 5-6 9-7 3-.7 5 1 7 2" />
              <path d="M16 10l4 3-4 2" />
            </svg>
            DRIFT
          </button>
          <button
            type="button"
            aria-label="Nitro boost"
            className="touch-btn px-3.5 h-11 obsidian-glass border border-[#F2C200] text-[#F2C200] font-display text-sm tracking-[0.14em] font-extrabold flex items-center gap-1.5"
            {...bindBtn(
              'boost',
              () => onControl('boost', true),
              () => onControl('boost', false)
            )}
          >
            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current" aria-hidden="true">
              <polygon points="13,2 4,14 11,14 10,22 20,10 13,10" />
            </svg>
            NITRO
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-label="Brake or reverse"
            className="touch-btn w-14 h-16 obsidian-glass border border-[#EFE6D4]/38 text-[#EFE6D4] flex flex-col items-center justify-center gap-1"
            {...bindBtn(
              'brake',
              () => onControl('brake', 1),
              () => onControl('brake', 0)
            )}
          >
            <svg viewBox="0 0 24 8" className="w-7 h-2 fill-none stroke-current opacity-65" strokeWidth="1.5" aria-hidden="true">
              <path d="M2 1h20M2 4h20M2 7h20" />
            </svg>
            <span className="font-display text-sm leading-none tracking-[0.1em] font-extrabold">BRK</span>
          </button>
          <button
            type="button"
            aria-label="Accelerate"
            className="touch-btn w-20 h-16 bg-[#C75B21]/82 border border-[#F2C200]/55 text-[#EFE6D4] flex flex-col items-center justify-center gap-1"
            {...bindBtn(
              'gas',
              () => onControl('throttle', 1),
              () => onControl('throttle', 0)
            )}
          >
            <svg viewBox="0 0 28 8" className="w-8 h-2 fill-none stroke-current opacity-75" strokeWidth="1.6" aria-hidden="true">
              <path d="M2 1h24M2 4h24M2 7h24" />
            </svg>
            <span className="font-display text-lg leading-none tracking-[0.14em] font-black">GAS</span>
          </button>
        </div>
      </div>
    </div>
  );
}
