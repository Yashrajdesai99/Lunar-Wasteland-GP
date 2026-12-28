import { useEffect, useRef, useState } from 'react';
import type { InputState } from '../game/types';
import { useIsTouchDevice } from './useIsTouchDevice';

export type TouchSteerMode = 'arrows' | 'wheel' | 'tilt';

const STEER_MODE_KEY = 'az_touch_steer_mode';
const AUTO_GAS_KEY = 'az_touch_auto_gas';

function pulseHaptic(ms: number | number[] = 7): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(ms);
    }
  } catch {
    // Ignore blocked vibration API
  }
}

export function loadTouchSteerMode(): TouchSteerMode {
  try {
    const v = window.localStorage.getItem(STEER_MODE_KEY);
    if (v === 'arrows' || v === 'wheel' || v === 'tilt') return v;
  } catch {
    // Ignore storage errors
  }
  return 'arrows';
}

export function loadTouchAutoGas(): boolean {
  try {
    return window.localStorage.getItem(AUTO_GAS_KEY) === '1';
  } catch {
    return false;
  }
}

interface TouchControlsProps {
  onControl: (key: keyof InputState, value: number | boolean) => void;
  boostPct?: number;
  boosting?: boolean;
  drifting?: boolean;
  driftCharge?: number;
  phase?: 'countdown' | 'playing' | 'paused';
  steerMode?: TouchSteerMode;
  autoGas?: boolean;
}

/**
 * Ultra-translucent frosted-outline mobile landscape controls with TRUE
 * independent multi-touch pointer tracking (zero dropped thumb switches!).
 * - Bottom-left: airy glass < / > steering chevrons + stacked Nitro & Handbrake rings
 * - Bottom-right: airy sculpted Gas (^^) & Brake (v) outline pedals
 */
export function TouchControls({
  onControl,
  boostPct = 0,
  boosting = false,
  drifting = false,
  driftCharge = 0,
  phase = 'playing',
  steerMode: externalSteerMode,
  autoGas: externalAutoGas,
}: TouchControlsProps) {
  const isTouch = useIsTouchDevice();
  const [internalSteerMode] = useState<TouchSteerMode>(loadTouchSteerMode);
  const [internalAutoGas] = useState<boolean>(loadTouchAutoGas);
  const steerMode = externalSteerMode ?? internalSteerMode;
  const autoGas = externalAutoGas ?? internalAutoGas;

  const [active, setActive] = useState<Record<string, boolean>>({});
  const [sliderPos, setSliderPos] = useState(0);
  const [wheelDragging, setWheelDragging] = useState(false);
  const [tiltPos, setTiltPos] = useState(0);

  // True independent multi-touch maps so rapid Left<->Right thumb switching NEVER drops inputs!
  const arrowPointersRef = useRef<Map<number, 'left' | 'right'>>(new Map());
  const pedalPointersRef = useRef<Map<number, 'gas' | 'brake'>>(new Map());
  const sliderPointerId = useRef<number | null>(null);
  const brakeHeldRef = useRef(false);
  const manualGasRef = useRef(false);
  const lastEmittedSteer = useRef(0);
  const prevDriftTierRef = useRef<0 | 1 | 2>(0);

  useEffect(() => {
    if (!isTouch) return;
    const tier: 0 | 1 | 2 = driftCharge >= 0.72 ? 2 : driftCharge >= 0.42 ? 1 : 0;
    if (tier > prevDriftTierRef.current) {
      pulseHaptic(tier === 2 ? [12, 24, 18] : 12);
    }
    prevDriftTierRef.current = tier;
  }, [isTouch, driftCharge]);

  const emitSteer = (val: number) => {
    const clamped = Math.max(-1, Math.min(1, val));
    if (Math.abs(clamped - lastEmittedSteer.current) > 0.008 || (clamped === 0 && lastEmittedSteer.current !== 0)) {
      lastEmittedSteer.current = clamped;
      onControl('steer', clamped);
    }
  };

  const syncArrowSteer = () => {
    let latest: 'left' | 'right' | null = null;
    for (const dir of arrowPointersRef.current.values()) {
      latest = dir;
    }
    const leftActive = Array.from(arrowPointersRef.current.values()).includes('left');
    const rightActive = Array.from(arrowPointersRef.current.values()).includes('right');
    setActive((s) => ({ ...s, left: leftActive, right: rightActive }));
    emitSteer(latest === 'left' ? -1 : latest === 'right' ? 1 : 0);
  };

  const syncPedals = () => {
    const vals = Array.from(pedalPointersRef.current.values());
    const hasGas = vals.includes('gas');
    const hasBrake = vals.includes('brake');
    manualGasRef.current = hasGas;
    brakeHeldRef.current = hasBrake;
    setActive((s) => ({ ...s, gas: hasGas, brake: hasBrake }));
    onControl('brake', hasBrake ? 1 : 0);
    if (hasBrake && autoGas) {
      onControl('throttle', hasGas ? 1 : 0);
    } else if (hasGas) {
      onControl('throttle', 1);
    } else if (autoGas && phase === 'playing') {
      onControl('throttle', 1);
    } else {
      onControl('throttle', 0);
    }
  };

  useEffect(() => {
    if (!isTouch) return;
    if (!autoGas || phase !== 'playing') {
      if (!manualGasRef.current) onControl('throttle', 0);
      return;
    }
    onControl('throttle', brakeHeldRef.current ? 0 : 1);
  }, [autoGas, phase, isTouch, onControl]);

  useEffect(() => {
    if (!isTouch || steerMode !== 'tilt' || phase === 'paused') return;
    const onOrient = (e: DeviceOrientationEvent) => {
      const orientAngle =
        typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number'
          ? screen.orientation.angle
          : (window as unknown as { orientation?: number }).orientation ?? 90;
      const beta = e.beta ?? 0;
      const gamma = e.gamma ?? 0;
      const rawAngle = orientAngle === 90 ? beta : orientAngle === -90 || orientAngle === 270 ? -beta : gamma;
      const dead = 2.2;
      const maxDeg = 20;
      const norm =
        Math.abs(rawAngle) <= dead
          ? 0
          : Math.sign(rawAngle) * Math.min(1, (Math.abs(rawAngle) - dead) / (maxDeg - dead));
      setTiltPos(norm);
      emitSteer(norm);
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => {
      window.removeEventListener('deviceorientation', onOrient);
      setTiltPos(0);
      emitSteer(0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTouch, steerMode, phase]);

  useEffect(() => {
    if (!isTouch) return;
    if (phase === 'paused') {
      arrowPointersRef.current.clear();
      pedalPointersRef.current.clear();
      sliderPointerId.current = null;
      brakeHeldRef.current = false;
      manualGasRef.current = false;
      lastEmittedSteer.current = 0;
      prevDriftTierRef.current = 0;
      onControl('steer', 0);
      onControl('throttle', 0);
      onControl('brake', 0);
      onControl('drift', false);
      onControl('boost', false);
      setActive({});
      setSliderPos(0);
      setWheelDragging(false);
    }
  }, [phase, isTouch, onControl]);

  if (!isTouch) return null;

  const bindBtn = (id: string, onDown: () => void, onUp: () => void, hapticMs = 6) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture fallback
      }
      pulseHaptic(hapticMs);
      setActive((s) => ({ ...s, [id]: true }));
      onDown();
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setActive((s) => ({ ...s, [id]: false }));
      onUp();
    },
    onPointerCancel: () => {
      setActive((s) => ({ ...s, [id]: false }));
      onUp();
    },
    'data-active': active[id] ? 'true' : 'false',
  });

  const dirFromArrowsX = (el: HTMLElement, clientX: number): 'left' | 'right' => {
    const rect = el.getBoundingClientRect();
    return clientX < rect.left + rect.width * 0.5 ? 'left' : 'right';
  };

  const pedalFromY = (el: HTMLElement, clientY: number): 'gas' | 'brake' => {
    const rect = el.getBoundingClientRect();
    return clientY < rect.top + rect.height * 0.54 ? 'gas' : 'brake';
  };

  const applyWheelPointer = (el: HTMLElement, clientX: number, clientY: number) => {
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const ang = Math.atan2(clientX - cx, -(clientY - cy)); // 0° = straight UP, +right, -left
    const maxRad = (115 * Math.PI) / 180;
    const norm = Math.max(-1, Math.min(1, ang / maxRad));
    const dead = 0.04;
    const val =
      Math.abs(norm) < dead ? 0 : Math.sign(norm) * Math.min(1, (Math.abs(norm) - dead) / (1 - dead));
    setSliderPos(val);
    emitSteer(val);
  };

  const nitroR = 23;
  const nitroCirc = 2 * Math.PI * nitroR;
  const nitroOffset = nitroCirc * (1 - Math.max(0, Math.min(100, boostPct)) / 100);
  const nitroReady = boostPct >= 95;

  const driftR = 25;
  const driftCirc = 2 * Math.PI * driftR;
  const driftOffset = driftCirc * (1 - Math.max(0, Math.min(1, driftCharge)));

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.95rem,env(safe-area-inset-left))] pr-[max(0.95rem,env(safe-area-inset-right))] flex items-end justify-between z-30 select-none"
      style={{ WebkitTouchCallout: 'none' }}
      aria-label="Touch driving controls"
    >
      {/* Left Cluster: Pure airy glass < / > steering chevrons + stacked Nitro & Handbrake rings */}
      <div className="pointer-events-auto flex items-end gap-3.5">
        {steerMode === 'arrows' && (
          <div
            className="flex items-center gap-2.5 touch-none"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore capture fallback
              }
              const dir = dirFromArrowsX(e.currentTarget, e.clientX);
              pulseHaptic(6);
              arrowPointersRef.current.set(e.pointerId, dir);
              syncArrowSteer();
            }}
            onPointerMove={(e) => {
              if (!arrowPointersRef.current.has(e.pointerId)) return;
              e.preventDefault();
              const prevDir = arrowPointersRef.current.get(e.pointerId);
              const nextDir = dirFromArrowsX(e.currentTarget, e.clientX);
              if (nextDir !== prevDir) {
                pulseHaptic(5);
                arrowPointersRef.current.set(e.pointerId, nextDir);
                syncArrowSteer();
              }
            }}
            onPointerUp={(e) => {
              e.preventDefault();
              e.stopPropagation();
              arrowPointersRef.current.delete(e.pointerId);
              syncArrowSteer();
            }}
            onPointerCancel={(e) => {
              arrowPointersRef.current.delete(e.pointerId);
              syncArrowSteer();
            }}
          >
            <button
              type="button"
              aria-label="Steer left"
              data-active={active.left ? 'true' : 'false'}
              className="pointer-events-none cx-pedal w-[76px] h-[94px] rounded-[16px] flex items-center justify-center text-white/88"
            >
              <svg
                viewBox="0 0 24 24"
                className="w-9 h-9 fill-none stroke-current drop-shadow-[0_1px_4px_rgba(0,0,0,0.65)]"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M15 5l-7 7 7 7" />
              </svg>
            </button>

            <button
              type="button"
              aria-label="Steer right"
              data-active={active.right ? 'true' : 'false'}
              className="pointer-events-none cx-pedal w-[76px] h-[94px] rounded-[16px] flex items-center justify-center text-white/88"
            >
              <svg
                viewBox="0 0 24 24"
                className="w-9 h-9 fill-none stroke-current drop-shadow-[0_1px_4px_rgba(0,0,0,0.65)]"
                strokeWidth="2.6"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M9 5l7 7-7 7" />
              </svg>
            </button>
          </div>
        )}

        {steerMode === 'wheel' && (
          <div
            role="slider"
            aria-label="Steering wheel"
            aria-valuemin={-100}
            aria-valuemax={100}
            aria-valuenow={Math.round(sliderPos * 100)}
            className="cx-circle-btn relative w-[112px] h-[112px] rounded-full flex items-center justify-center touch-none"
            onPointerDown={(e) => {
              e.preventDefault();
              if (sliderPointerId.current !== null) return;
              sliderPointerId.current = e.pointerId;
              setWheelDragging(true);
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore capture fallback
              }
              pulseHaptic(6);
              applyWheelPointer(e.currentTarget, e.clientX, e.clientY);
            }}
            onPointerMove={(e) => {
              if (sliderPointerId.current !== e.pointerId) return;
              e.preventDefault();
              applyWheelPointer(e.currentTarget, e.clientX, e.clientY);
            }}
            onPointerUp={(e) => {
              if (sliderPointerId.current !== e.pointerId) return;
              e.preventDefault();
              sliderPointerId.current = null;
              setWheelDragging(false);
              setSliderPos(0);
              emitSteer(0);
            }}
            onPointerCancel={() => {
              sliderPointerId.current = null;
              setWheelDragging(false);
              setSliderPos(0);
              emitSteer(0);
            }}
          >
            <svg
              viewBox="0 0 100 100"
              className={`w-[100px] h-[100px] pointer-events-none ${
                wheelDragging ? '' : 'transition-transform duration-150 ease-out'
              }`}
              style={{ transform: `rotate(${(sliderPos * 105).toFixed(1)}deg)` }}
              aria-hidden="true"
            >
              {/* Outer translucent steering wheel rim */}
              <circle cx="50" cy="50" r="42" fill="none" stroke="rgba(255,255,255,0.68)" strokeWidth="6.5" />
              {/* Top 12-o'clock motorsport center alignment marker */}
              <rect x="46" y="4.5" width="8" height="7" rx="1.5" fill="#F2C200" />
              {/* Sculpted 3 spokes */}
              <line x1="12" y1="53" x2="88" y2="53" stroke="rgba(255,255,255,0.62)" strokeWidth="6" strokeLinecap="round" />
              <line x1="50" y1="53" x2="50" y2="90" stroke="rgba(255,255,255,0.58)" strokeWidth="6.5" strokeLinecap="round" />
              {/* Center hub */}
              <circle cx="50" cy="50" r="10.5" fill="rgba(16,20,26,0.78)" stroke="rgba(255,255,255,0.72)" strokeWidth="2.2" />
              <circle cx="50" cy="50" r="3" fill="#62D2D0" />
            </svg>
          </div>
        )}

        {steerMode === 'tilt' && (
          <div className="cx-pedal relative w-[158px] h-[54px] rounded-full flex items-center justify-center pointer-events-none">
            <div className="absolute inset-x-5 h-[2px] bg-white/24 rounded-full" />
            <div
              className="w-7 h-7 rounded-full border-[1.6px] border-white/90 bg-white/22 absolute left-1/2 transition-transform duration-75 ease-out"
              style={{ transform: `translate(calc(-50% + ${(tiltPos * 50).toFixed(1)}px), 0)` }}
            />
          </div>
        )}

        {/* Stacked circular translucent Nitro & Handbrake buttons */}
        <div className="flex flex-col items-center gap-3 mb-0.5">
          <button
            type="button"
            aria-label="Nitro boost"
            className={`cx-circle-btn relative w-[52px] h-[52px] rounded-full flex items-center justify-center ${
              boosting || active.boost
                ? 'border-[#62D2D0] text-[#FFFFFF]'
                : nitroReady
                  ? 'cx-nitro-ready border-[#62D2D0]/90 text-[#62D2D0]'
                  : boostPct >= 18
                    ? 'text-white/90'
                    : 'text-white/38'
            }`}
            {...bindBtn(
              'boost',
              () => onControl('boost', true),
              () => onControl('boost', false),
              12
            )}
          >
            <svg viewBox="0 0 52 52" className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none" aria-hidden="true">
              <circle cx="26" cy="26" r={nitroR} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="2.3" />
              <circle
                cx="26"
                cy="26"
                r={nitroR}
                fill="none"
                stroke={boosting ? '#FFFFFF' : '#62D2D0'}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray={nitroCirc.toFixed(1)}
                strokeDashoffset={nitroOffset.toFixed(1)}
                className="cx-arc-smooth"
              />
            </svg>
            <svg viewBox="0 0 24 24" className="w-5 h-5 fill-current relative z-10 drop-shadow-[0_1px_4px_rgba(0,0,0,0.65)]" aria-hidden="true">
              <polygon points="13,2 4,14 11,14 10,22 20,10 13,10" />
            </svg>
          </button>

          <button
            type="button"
            aria-label="Handbrake drift"
            className={`cx-circle-btn relative w-[56px] h-[56px] rounded-full flex items-center justify-center ${
              drifting || active.drift ? 'border-[#F2C200] text-[#F2C200]' : 'text-white/86'
            }`}
            {...bindBtn(
              'drift',
              () => onControl('drift', true),
              () => onControl('drift', false),
              9
            )}
          >
            <svg viewBox="0 0 56 56" className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none" aria-hidden="true">
              <circle cx="28" cy="28" r={driftR} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="2.1" />
              {driftCharge > 0.02 && (
                <circle
                  cx="28"
                  cy="28"
                  r={driftR}
                  fill="none"
                  stroke={driftCharge >= 0.72 ? '#F2C200' : '#FFFFFF'}
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeDasharray={driftCirc.toFixed(1)}
                  strokeDashoffset={driftOffset.toFixed(1)}
                  className="cx-arc-smooth"
                />
              )}
            </svg>
            <svg viewBox="0 0 32 24" className="w-7 h-5 fill-current relative z-10 drop-shadow-[0_1px_4px_rgba(0,0,0,0.65)]" aria-hidden="true">
              <path d="M5 17h22v2.4H5z" opacity="0.72" />
              <path d="M8 14.5l13.5-5.6a2.2 2.2 0 0 1 2.9 1.2l.4 1.1-15.6 5.2-1.2-1.9z" />
              <circle cx="8.5" cy="16" r="2.2" />
            </svg>
          </button>
        </div>
      </div>

      {/* Right Cluster: Sculpted slide-capable translucent Gas (^^) & Brake (v) pedals */}
      <div
        className="pointer-events-auto flex flex-col items-end gap-2.5 touch-none"
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore capture fallback
          }
          const pedal = pedalFromY(e.currentTarget, e.clientY);
          pulseHaptic(7);
          pedalPointersRef.current.set(e.pointerId, pedal);
          syncPedals();
        }}
        onPointerMove={(e) => {
          if (!pedalPointersRef.current.has(e.pointerId)) return;
          e.preventDefault();
          const prevPedal = pedalPointersRef.current.get(e.pointerId);
          const nextPedal = pedalFromY(e.currentTarget, e.clientY);
          if (nextPedal !== prevPedal) {
            pulseHaptic(5);
            pedalPointersRef.current.set(e.pointerId, nextPedal);
            syncPedals();
          }
        }}
        onPointerUp={(e) => {
          e.preventDefault();
          e.stopPropagation();
          pedalPointersRef.current.delete(e.pointerId);
          syncPedals();
        }}
        onPointerCancel={(e) => {
          pedalPointersRef.current.delete(e.pointerId);
          syncPedals();
        }}
      >
        <button
          type="button"
          aria-label="Accelerate"
          data-active={active.gas ? 'true' : 'false'}
          className={`pointer-events-none cx-pedal cx-pedal-gas w-[78px] h-[82px] rounded-[16px] flex flex-col items-center justify-center ${
            autoGas && !brakeHeldRef.current && phase === 'playing'
              ? 'border-[#6EE7A8]/88 text-[#8CF4BC]'
              : 'text-white/90'
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            className="w-8 h-8 fill-none stroke-current drop-shadow-[0_1px_4px_rgba(0,0,0,0.65)]"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 13l7-7 7 7" />
            <path d="M5 19l7-7 7 7" opacity="0.58" />
          </svg>
        </button>

        <button
          type="button"
          aria-label="Brake or reverse"
          data-active={active.brake ? 'true' : 'false'}
          className="pointer-events-none cx-pedal cx-pedal-brake w-[78px] h-[68px] rounded-[16px] flex items-center justify-center text-white/82"
        >
          <svg
            viewBox="0 0 24 24"
            className="w-8 h-8 fill-none stroke-current drop-shadow-[0_1px_4px_rgba(0,0,0,0.65)]"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 9l7 7 7-7" />
          </svg>
        </button>
      </div>
    </div>
  );
}
