import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { formatRaceTime } from '../game/raceState';
import { TRACK_MAPS, type FrameBoostMode, type HudSnapshot, type InputState } from '../game/types';
import type { CraterCircuit } from '../track/circuit';
import { MinimapSvg } from './MinimapSvg';
import { getCircuitPois } from './topoMapCanvas';
import { TouchControls, loadTouchAutoGas, loadTouchSteerMode, type TouchSteerMode } from './TouchControls';
import { TrackBlueprintSvg } from './TrackBlueprintSvg';
import { useIsTouchDevice } from './useIsTouchDevice';

const MemoMinimapSvg = memo(MinimapSvg);

const FRAME_BOOST_LABEL: Record<FrameBoostMode, string> = {
  off: 'OFF',
  balanced: 'BAL',
  turbo: 'TURBO',
  max: 'MAX',
};

function compassLabel(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(deg / 45) % 8];
}

interface RacingHudProps {
  hud: HudSnapshot;
  circuit: CraterCircuit | null;
  onTogglePause: () => void;
  onCycleCamera: () => void;
  onCycleFrameBoost?: () => void;
  onToggleMute: () => void;
  onResetTrack: () => void;
  onStartExplore?: () => void;
  onStartRaceMode?: () => void;
  onTeleport?: (x: number, z: number, yaw?: number) => void;
  onShiftUp?: () => void;
  onShiftDown?: () => void;
  onToggleAutoGear?: () => void;
  onTouchControl: (key: keyof InputState, value: number | boolean) => void;
}

/* ── Classic Street Analog Sport Tachometer (matches reference screenshot!) ── */

const DIAL_CX = 92;
const DIAL_CY = 92;
const DIAL_R = 78;
const DIAL_START_DEG = 142; // 0 RPM
const DIAL_END_DEG = 398; // 10 RPM (256° sweep — leaves wide clean LCD opening)
const DIAL_SPAN_DEG = DIAL_END_DEG - DIAL_START_DEG;

function polar(cx: number, cy: number, r: number, deg: number) {
  const rad = (deg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const p0 = polar(cx, cy, r, startDeg);
  const p1 = polar(cx, cy, r, endDeg);
  const large = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${p0.x.toFixed(1)} ${p0.y.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
}

const DIAL_MAJOR_NUMS = Array.from({ length: 11 }).map((_, n) => {
  const frac = n / 10;
  const deg = DIAL_START_DEG + frac * DIAL_SPAN_DEG;
  const pOut = polar(DIAL_CX, DIAL_CY, DIAL_R - 2, deg);
  const pIn = polar(DIAL_CX, DIAL_CY, DIAL_R - 11, deg);
  const pTxt = polar(DIAL_CX, DIAL_CY, DIAL_R - 22, deg);
  return { n, x1: pIn.x, y1: pIn.y, x2: pOut.x, y2: pOut.y, tx: pTxt.x, ty: pTxt.y, red: n >= 8 };
});

const DIAL_MINOR_TICKS = Array.from({ length: 51 })
  .map((_, i) => i)
  .filter((i) => i % 5 !== 0)
  .map((i) => {
    const frac = i / 50;
    const deg = DIAL_START_DEG + frac * DIAL_SPAN_DEG;
    const pOut = polar(DIAL_CX, DIAL_CY, DIAL_R - 2, deg);
    const pIn = polar(DIAL_CX, DIAL_CY, DIAL_R - 6.5, deg);
    return { i, x1: pIn.x, y1: pIn.y, x2: pOut.x, y2: pOut.y, red: i >= 40 };
  });

const DIAL_RED_ARC = describeArc(DIAL_CX, DIAL_CY, DIAL_R - 2, DIAL_START_DEG + DIAL_SPAN_DEG * 0.8, DIAL_END_DEG);
const DIAL_SWEET_ARC = describeArc(
  DIAL_CX,
  DIAL_CY,
  DIAL_R - 11.5,
  DIAL_START_DEG + DIAL_SPAN_DEG * 0.52,
  DIAL_START_DEG + DIAL_SPAN_DEG * 0.8
);
const DIAL_FULL_ARC = describeArc(DIAL_CX, DIAL_CY, DIAL_R - 11.5, DIAL_START_DEG, DIAL_END_DEG);
const DIAL_FULL_LEN = (DIAL_R - 11.5) * ((DIAL_SPAN_DEG * Math.PI) / 180);

const NITRO_ARC_START = 156;
const NITRO_ARC_END = 224;
const NITRO_ARC_R = DIAL_R + 16;
const NITRO_ARC_BG = describeArc(DIAL_CX, DIAL_CY, NITRO_ARC_R, NITRO_ARC_START, NITRO_ARC_END);
const NITRO_ARC_LEN = NITRO_ARC_R * (((NITRO_ARC_END - NITRO_ARC_START) * Math.PI) / 180);
const NITRO_ICON_PT = polar(DIAL_CX, DIAL_CY, NITRO_ARC_R, NITRO_ARC_END + 10);

const TachStaticFace = memo(function TachStaticFace() {
  return (
    <>
      {/* Subtle chrome & inner bezel rings */}
      <circle cx={DIAL_CX} cy={DIAL_CY} r={DIAL_R + 1} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="0.9" />
      <circle cx={DIAL_CX} cy={DIAL_CY} r={DIAL_R - 15} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="0.8" />
      {/* Subtle RPM track groove */}
      <path d={DIAL_FULL_ARC} fill="none" stroke="rgba(255,255,255,0.09)" strokeWidth="5.2" strokeLinecap="butt" />
      {/* Redline arc band (8-10) */}
      <path d={DIAL_RED_ARC} fill="none" stroke="#E3392B" strokeWidth="4.6" strokeLinecap="butt" opacity="0.98" />

      {/* Minor ticks */}
      {DIAL_MINOR_TICKS.map((t) => (
        <line
          key={t.i}
          x1={t.x1.toFixed(1)}
          y1={t.y1.toFixed(1)}
          x2={t.x2.toFixed(1)}
          y2={t.y2.toFixed(1)}
          stroke={t.red ? '#E3392B' : '#FFFFFF'}
          strokeWidth="1.2"
          strokeOpacity="0.62"
        />
      ))}

      {/* Major ticks & crisp radial numerals 0..10 */}
      {DIAL_MAJOR_NUMS.map((m) => (
        <g key={m.n}>
          <line
            x1={m.x1.toFixed(1)}
            y1={m.y1.toFixed(1)}
            x2={m.x2.toFixed(1)}
            y2={m.y2.toFixed(1)}
            stroke={m.red ? '#FF4B3D' : '#FFFFFF'}
            strokeWidth="2.4"
          />
          <text
            x={m.tx.toFixed(1)}
            y={(m.ty + 4.2).toFixed(1)}
            textAnchor="middle"
            fill={m.red ? '#FF5244' : '#F4F6F6'}
            fontFamily="'Barlow Condensed', sans-serif"
            fontSize="14.5"
            fontWeight="700"
          >
            {m.n}
          </text>
        </g>
      ))}

      {/* Dial legend */}
      <text
        x={DIAL_CX}
        y="62"
        textAnchor="middle"
        fill="rgba(255,255,255,0.62)"
        fontFamily="'JetBrains Mono', monospace"
        fontSize="7.2"
        fontWeight="700"
        letterSpacing="0.8"
      >
        RPM x1000
      </text>
    </>
  );
});

const SHIFT_LEDS = Array.from({ length: 9 }).map((_, idx) => {
  const frac = idx / 8;
  const deg = 236 + frac * 68;
  const p = polar(DIAL_CX, DIAL_CY, DIAL_R + 7.5, deg);
  const threshold = 0.42 + frac * 0.54;
  const baseColor = idx < 3 ? '#48E596' : idx < 6 ? '#F2C200' : idx < 8 ? '#38BDF8' : '#FF4B3D';
  return { idx, x: p.x, y: p.y, threshold, baseColor };
});

const StreetTachometer = memo(function StreetTachometer({
  speedKmh,
  gear,
  engineRpm,
  boosting,
  drifting,
  supersonic = false,
  machLevel = 0,
  shiftLight = 'off',
  gearShiftPulse = 0,
  perfectShiftFlash = false,
  autoGear = true,
  boostPct,
  odoNum,
  launchRpm,
  onToggleAutoGear,
  onShiftUp,
  onShiftDown,
  compact = false,
}: {
  speedKmh: number;
  gear: string;
  engineRpm?: number;
  boosting: boolean;
  drifting: boolean;
  supersonic?: boolean;
  machLevel?: number;
  shiftLight?: 'off' | 'amber' | 'optimal' | 'redline';
  gearShiftPulse?: number;
  perfectShiftFlash?: boolean;
  autoGear?: boolean;
  boostPct: number;
  odoNum: number;
  launchRpm?: number;
  onToggleAutoGear?: () => void;
  onShiftUp?: () => void;
  onShiftDown?: () => void;
  compact?: boolean;
}) {
  const isLaunchMode = launchRpm !== undefined;
  const rpmNorm = useMemo(() => {
    if (launchRpm !== undefined) return Math.max(0.06, Math.min(0.99, launchRpm));
    if (typeof engineRpm === 'number' && Number.isFinite(engineRpm)) {
      return Math.max(0.06, Math.min(0.99, speedKmh < 2 ? 0.08 : engineRpm));
    }
    if (gear === 'R') return Math.min(1, speedKmh / 78);
    const g = Number(gear) || 1;
    const blend = ((speedKmh % 68) / 68) * 0.56 + (g / 7) * 0.36 + (boosting ? 0.18 : 0);
    return Math.max(0.05, Math.min(0.99, speedKmh < 2 ? 0.08 : blend));
  }, [speedKmh, gear, engineRpm, boosting, launchRpm]);
  const inSweetSpot = isLaunchMode && rpmNorm >= 0.5 && rpmNorm <= 0.82;

  const isRedline = rpmNorm >= 0.88 || shiftLight === 'redline';
  const isOptimal = shiftLight === 'optimal';
  const needleRotDeg = DIAL_START_DEG + rpmNorm * DIAL_SPAN_DEG - 270; // needle drawn pointing straight UP (270°)
  const needleCol = isRedline ? '#FF4B3D' : supersonic || boosting || isOptimal ? '#62D2D0' : '#E3392B';
  const rpmOffset = DIAL_FULL_LEN * (1 - rpmNorm);

  const nitroFrac = Math.max(0, Math.min(1, boostPct / 100));
  const nitroOffset = NITRO_ARC_LEN * (1 - nitroFrac);

  const dialPx = compact ? 116 : 154;
  const speedText = String(Math.max(0, Math.min(999, Math.round(speedKmh))));
  const odoText = String(Math.max(0, Math.min(999999, odoNum))).padStart(6, '0');
  const gearScale = 1 + Math.min(1, Math.max(0, gearShiftPulse)) * 0.32;

  return (
    <div className="flex flex-col items-end gap-1 select-none">
      <div className="relative flex items-start" style={{ width: dialPx + 22, height: dialPx + 6 }}>
      {/* Integrated curved left-rim NO2 arc (smooth stroke-dashoffset GPU transition) */}
      <svg
        viewBox="0 0 184 184"
        className="pointer-events-none absolute left-0 top-0 overflow-visible z-10"
        style={{ width: dialPx, height: dialPx }}
        aria-hidden="true"
      >
        {/* F1-style 9-LED Sequential Shift Light Arc */}
        {!isLaunchMode &&
          SHIFT_LEDS.map((led) => {
            const lit = rpmNorm >= led.threshold;
            const pulseHot = isRedline || (isOptimal && led.idx >= 6);
            return (
              <circle
                key={led.idx}
                cx={led.x.toFixed(1)}
                cy={led.y.toFixed(1)}
                r={lit ? 3.2 : 2.2}
                fill={lit ? (isRedline ? '#FF4B3D' : isOptimal ? '#7EF9FF' : led.baseColor) : 'rgba(255,255,255,0.16)'}
                fillOpacity={lit ? (pulseHot ? 1 : 0.92) : 0.55}
              />
            );
          })}
        <path
          d={NITRO_ARC_BG}
          fill="none"
          stroke="rgba(8,10,14,0.72)"
          strokeWidth="8.5"
          strokeLinecap="round"
        />
        <path
          d={NITRO_ARC_BG}
          fill="none"
          stroke="rgba(255,255,255,0.18)"
          strokeWidth="4.2"
          strokeLinecap="round"
        />
        <path
          d={NITRO_ARC_BG}
          fill="none"
          stroke={boosting || supersonic ? '#FFFFFF' : boostPct >= 20 ? '#62D2D0' : '#D96B27'}
          strokeWidth="4.4"
          strokeLinecap="round"
          strokeDasharray={NITRO_ARC_LEN.toFixed(1)}
          strokeDashoffset={nitroOffset.toFixed(1)}
          className="cx-arc-smooth"
        />
        {/* Sleek mini lightning glyph tucked smoothly at top end of NO2 arc */}
        <g transform={`translate(${(NITRO_ICON_PT.x - 5).toFixed(1)}, ${(NITRO_ICON_PT.y - 5).toFixed(1)})`}>
          <circle cx="5" cy="5" r="6" fill="rgba(10,14,18,0.74)" stroke="rgba(98,210,208,0.55)" strokeWidth="0.8" />
          <polygon
            points="5.8,1 2.2,5.6 5,5.6 4.4,9 8,4.4 5.2,4.4"
            fill={boosting || supersonic ? '#FFFFFF' : boostPct >= 20 ? '#62D2D0' : '#D96B27'}
          />
        </g>
      </svg>

      {/* Main Illuminated Analog Sport Dial */}
      <div
        className={`cx-tach-shell relative rounded-full flex items-center justify-center shrink-0 ${
          supersonic ? 'cx-tach-sonic' : isRedline ? 'cx-tach-redline' : ''
        }`}
        style={{ width: dialPx, height: dialPx }}
      >
        <svg viewBox="0 0 184 184" className="w-full h-full overflow-visible" aria-hidden="true">
          <defs>
            <linearGradient id="cxRpmGrad" x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#62D2D0" />
              <stop offset="72%" stopColor="#FFFFFF" />
              <stop offset="100%" stopColor="#FF3B30" />
            </linearGradient>
          </defs>

          <TachStaticFace />

          {/* Countdown launch sweet-spot arc (5.2 - 8.0 RPM) */}
          {isLaunchMode && (
            <path
              d={DIAL_SWEET_ARC}
              fill="none"
              stroke={inSweetSpot ? '#48E596' : '#F2C200'}
              strokeWidth="6.4"
              strokeLinecap="butt"
              strokeOpacity={inSweetSpot ? '0.96' : '0.68'}
            />
          )}

          {/* Sweeping live RPM progress arc gliding smoothly behind needle */}
          <path
            d={DIAL_FULL_ARC}
            fill="none"
            stroke={isRedline ? '#FF3B30' : supersonic || boosting ? '#62D2D0' : 'url(#cxRpmGrad)'}
            strokeWidth="4.6"
            strokeLinecap="butt"
            strokeOpacity="0.88"
            strokeDasharray={DIAL_FULL_LEN.toFixed(1)}
            strokeDashoffset={rpmOffset.toFixed(1)}
            className="cx-arc-smooth"
          />

          {/* APEX emblem */}
          <text
            x={DIAL_CX}
            y="78"
            textAnchor="middle"
            fill={supersonic ? '#8EF2FF' : boosting ? '#62D2D0' : isRedline ? '#FF5A4E' : '#E8ECF0'}
            fontFamily="'Big Shoulders Display', sans-serif"
            fontSize="14.5"
            fontWeight="900"
            fontStyle="italic"
            letterSpacing="1.8"
          >
            {supersonic ? 'MACH' : 'APEX'}
          </text>

          {/* GPU-rotated tapered sport needle (butter-smooth 60-120 Hz interpolation!) */}
          <g className="cx-needle-gpu" style={{ transform: `rotate(${needleRotDeg.toFixed(1)}deg)` }}>
            <polygon points="92,18 94.4,96 89.6,96" fill={needleCol} />
            <polygon points="92,20 92.9,92 91.1,92" fill="rgba(255,255,255,0.65)" />
          </g>

          {/* Machined gunmetal center cap */}
          <circle cx={DIAL_CX} cy={DIAL_CY} r="6.2" fill="#10141A" stroke="rgba(240,244,246,0.8)" strokeWidth="1.4" />
          <circle cx={DIAL_CX} cy={DIAL_CY} r="2.2" fill={needleCol} />
        </svg>

        {/* Classic mint-tinted digital LCD box: [ Gear | Speed ] + km/h + Mach / odometer */}
        <div
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 flex flex-col items-center"
          style={{ bottom: compact ? '15.5%' : '16.5%' }}
        >
          <div
            className={`cx-lcd rounded-[2px] flex items-baseline font-mono-hud font-bold leading-none ${
              perfectShiftFlash ? 'ring-2 ring-[#7EF9FF]' : ''
            }`}
            style={{
              padding: compact ? '1.5px 4px' : '1.5px 6px',
              gap: compact ? '3px' : '5px',
            }}
          >
            <span
              className={`border-r border-[#10201a]/30 inline-block origin-center transition-transform duration-100 ${
                perfectShiftFlash ? 'text-[#0b5c7a]' : isRedline ? 'text-[#B41E14]' : ''
              }`}
              style={{
                fontSize: compact ? '10px' : '14.5px',
                paddingRight: compact ? '3px' : '4px',
                transform: `scale(${gearScale.toFixed(2)})`,
              }}
            >
              {gear}
            </span>
            <span
              className="tabular-nums tracking-tight text-right"
              style={{
                fontSize: compact ? '10.5px' : '15.5px',
                minWidth: compact ? '2.4ch' : '2.6ch',
              }}
            >
              {speedText}
            </span>
            {!compact && (
              <span
                className="font-mono-hud text-[#10201a]/75 font-bold leading-none pl-[1px]"
                style={{ fontSize: '6px' }}
              >
                km/h
              </span>
            )}
          </div>
          <span
            className={`font-mono-hud tracking-[0.11em] tabular-nums mt-[2px] font-bold ${
              supersonic ? 'text-[#8EF2FF]' : 'text-white/86'
            }`}
            style={{ fontSize: compact ? '5.8px' : '7px' }}
          >
            {supersonic
              ? `MACH ${machLevel.toFixed(2)}`
              : compact
                ? `${odoText} km/h`
                : odoText}
          </span>
        </div>
      </div>

      {/* Subtle right-edge indicators: TC / DRF + Headlight beam */}
      <div className="flex flex-col items-center gap-1.5 -ml-2 mt-auto mb-1">
        <div
          className={`px-1 py-[1.5px] rounded-[3px] border font-mono-hud text-[7px] font-bold leading-none tracking-[0.06em] ${
            supersonic
              ? 'border-[#8EF2FF] text-[#8EF2FF] bg-[#08090C]/70'
              : drifting
                ? 'border-[#F2C200] text-[#F2C200] bg-[#08090C]/62'
                : 'border-white/38 text-white/80 bg-[#08090C]/32'
          }`}
        >
          {supersonic ? 'M1+' : drifting ? 'DRF' : 'TC'}
        </div>
        <svg
          viewBox="0 0 24 24"
          className={`w-4 h-4 ${supersonic || boosting ? 'text-[#62D2D0]' : 'text-white/80'}`}
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M9 7a5 5 0 0 0 0 10h2V7H9z" />
          <path d="M14 9l5-1M14 12l5 0M14 15l5 1" />
        </svg>
      </div>
      </div>

      {/* Compact Gearbox Controls: AUTO/MAN toggle [G] + manual paddle buttons when in MAN */}
      {!isLaunchMode && (onToggleAutoGear || onShiftUp || onShiftDown) && (
        <div className="pointer-events-auto flex items-center gap-1 pr-4">
          {!autoGear && onShiftDown && (
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onShiftDown();
              }}
              aria-label="Shift down"
              className="cx-micro-icon h-5 px-2 rounded-full font-mono-hud text-[9px] font-bold leading-none"
            >
              −
            </button>
          )}
          {onToggleAutoGear && (
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleAutoGear();
              }}
              aria-label={`Toggle transmission mode, currently ${autoGear ? 'automatic' : 'manual'}`}
              title="Toggle Gearbox [G] · Shift [Q/E]"
              className={`h-5 px-2 rounded-full border font-mono-hud text-[7.5px] font-bold tracking-[0.09em] transition-colors ${
                autoGear
                  ? 'cx-chip-subtle'
                  : 'bg-[#62D2D0]/26 border-[#8EF2FF]/90 text-[#8EF2FF]'
              }`}
            >
              {autoGear ? 'AUTO · G' : 'MAN · Q/E'}
            </button>
          )}
          {!autoGear && onShiftUp && (
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onShiftUp();
              }}
              aria-label="Shift up"
              className={`cx-micro-icon h-5 px-2 rounded-full font-mono-hud text-[9px] font-bold leading-none ${
                isOptimal ? 'border-[#7EF9FF] text-[#7EF9FF]' : ''
              }`}
            >
              +
            </button>
          )}
        </div>
      )}
    </div>
  );
});

/* ── Main Racing HUD (Unified CarX Street Layout for Mobile + Desktop) ── */

export function RacingHud({
  hud,
  circuit,
  onTogglePause,
  onCycleCamera,
  onCycleFrameBoost,
  onToggleMute,
  onResetTrack,
  onStartExplore,
  onStartRaceMode,
  onTeleport,
  onShiftUp,
  onShiftDown,
  onToggleAutoGear,
  onTouchControl,
}: RacingHudProps) {
  const isTouch = useIsTouchDevice();
  const [mapOpen, setMapOpen] = useState(false);
  const [steerMode, setSteerMode] = useState<TouchSteerMode>(loadTouchSteerMode);
  const [autoGas, setAutoGas] = useState<boolean>(loadTouchAutoGas);
  const [mapShowPois, setMapShowPois] = useState(true);
  const [mapShowLabels, setMapShowLabels] = useState(true);
  const [mapShowCraters, setMapShowCraters] = useState(true);
  const [mapShowBoosts, setMapShowBoosts] = useState(true);
  const mapPois = useMemo(() => (circuit ? getCircuitPois(circuit) : []), [circuit]);
  const fbMode = hud.frameBoost ?? 'balanced';
  const isExplore = Boolean(hud.exploreMode);

  const cycleSteerMode = async () => {
    const order: TouchSteerMode[] = ['arrows', 'wheel', 'tilt'];
    let next = order[(order.indexOf(steerMode) + 1) % order.length];
    if (next === 'tilt') {
      const doe = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (typeof window.DeviceOrientationEvent === 'undefined') {
        next = 'arrows';
      } else if (typeof doe?.requestPermission === 'function') {
        try {
          const res = await doe.requestPermission();
          if (res !== 'granted') next = 'arrows';
        } catch {
          next = 'arrows';
        }
      }
    }
    setSteerMode(next);
    try {
      window.localStorage.setItem('az_touch_steer_mode', next);
    } catch {
      // Ignore storage errors
    }
  };

  const toggleAutoGas = () => {
    setAutoGas((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('az_touch_auto_gas', next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Tab') {
        e.preventDefault();
        setMapOpen((prev) => !prev);
      } else if (e.code === 'Escape' && mapOpen) {
        setMapOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mapOpen]);

  const activeMapMeta = TRACK_MAPS.find((m) => m.id === hud.mapId) ?? TRACK_MAPS[0];

  // Live race progress % matching the reference flag + % readout.
  // Players spawn on the starting grid just behind s = 0 (rawLapFrac ~ 0.98),
  // so treat pre-start lap 1 grid position as 0% until crossing into the lap.
  const playerRacer = hud.minimapRacers.find((r) => r.isPlayer);
  const rawLapFrac =
    circuit && playerRacer?.s !== undefined
      ? Math.max(0, Math.min(1, playerRacer.s / Math.max(1, circuit.totalLength)))
      : 0;
  const crossedStartRef = useRef(false);
  if (hud.phase === 'countdown' || (hud.lap === 1 && hud.raceTime < 0.5)) {
    crossedStartRef.current = false;
  } else if (hud.lap > 1 || (rawLapFrac > 0.005 && rawLapFrac < 0.85)) {
    crossedStartRef.current = true;
  }
  const lapFrac = hud.lap === 1 && !crossedStartRef.current && rawLapFrac > 0.82 ? 0 : rawLapFrac;
  const racePct = Math.min(100, Math.round(((Math.max(1, hud.lap) - 1 + lapFrac) / Math.max(1, hud.totalLaps)) * 100));

  const odoNum = Math.round(
    circuit ? Math.max(0, (hud.lap - 1 + lapFrac) * circuit.totalLength) / 100 : hud.raceTime
  );

  // Subtle sector transition toast
  const prevSectionRef = useRef(hud.sectionLabel);
  const [sectorPill, setSectorPill] = useState('');
  useEffect(() => {
    if (hud.phase !== 'playing') {
      prevSectionRef.current = hud.sectionLabel;
      setSectorPill('');
      return;
    }
    if (hud.sectionLabel && hud.sectionLabel !== prevSectionRef.current) {
      prevSectionRef.current = hud.sectionLabel;
      setSectorPill(hud.sectionLabel);
      const id = window.setTimeout(() => setSectorPill(''), 1800);
      return () => window.clearTimeout(id);
    }
  }, [hud.sectionLabel, hud.phase]);

  const boostPct = Math.max(0, Math.min(100, hud.boost));
  const countdownText =
    hud.countdownValue > 0 ? String(hud.countdownValue) : hud.phase === 'countdown' ? 'GO!' : '';

  return (
    <div
      className={`pointer-events-none fixed inset-0 z-20 flex flex-col justify-between ${
        isTouch
          ? 'pt-[max(0.45rem,env(safe-area-inset-top))] pb-[max(0.45rem,env(safe-area-inset-bottom))] pl-[max(0.65rem,env(safe-area-inset-left))] pr-[max(0.65rem,env(safe-area-inset-right))]'
          : 'p-3.5 sm:p-4'
      }`}
    >
      {/* Subtle grit vignette flash on heavy impact */}
      {hud.impactFlash > 0.03 && (
        <div
          className="pointer-events-none fixed inset-0 -z-10"
          style={{
            background: `radial-gradient(ellipse at center, rgba(13,10,8,0) 48%, rgba(154,46,26,${(hud.impactFlash * 0.56).toFixed(3)}) 84%, rgba(199,91,33,${(hud.impactFlash * 0.82).toFixed(3)}) 100%)`,
          }}
        />
      )}

      {/* Supersonic & overdrive edge lines */}
      {(hud.boosting || hud.supersonic) && hud.speedLinesEnabled && (
        <div
          className="nitro-speed-lines pointer-events-none fixed inset-0 -z-10"
          style={{
            background: hud.supersonic
              ? 'repeating-conic-gradient(from 0deg at 50% 50%, rgba(255,255,255,0.34) 0deg 0.5deg, transparent 0.5deg 8deg, rgba(126,249,255,0.30) 8deg 8.5deg, transparent 8.5deg 16deg)'
              : 'repeating-conic-gradient(from 0deg at 50% 50%, rgba(237,232,223,0.28) 0deg 0.6deg, transparent 0.6deg 11deg, rgba(98,210,208,0.22) 11deg 11.5deg, transparent 11.5deg 22deg)',
            WebkitMaskImage: 'radial-gradient(ellipse at center, transparent 54%, black 98%)',
            maskImage: 'radial-gradient(ellipse at center, transparent 54%, black 98%)',
          }}
        />
      )}

      {/* Minimal translucent rival markers (NO dark pills — shows ACE / tactical AI intent!) */}
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        {hud.rivalMarkers.map((m) => {
          const distFade = m.dist <= 48 ? 1 : Math.max(0.2, 1 - (m.dist - 48) / 92);
          const distScale = m.dist <= 48 ? 1 : Math.max(0.7, 1 - (m.dist - 48) / 180);
          const intentTag =
            m.revenge
              ? 'REVENGE'
              : m.intent === 'ram'
                ? 'RAMMING'
                : m.intent === 'block'
                  ? 'BLOCKING'
                  : m.intent === 'overdrive'
                    ? 'OVERDRIVE'
                    : m.intent === 'draft'
                      ? 'DRAFT'
                      : '';
          return (
            <div
              key={m.id}
              className="absolute flex flex-col items-center -translate-x-1/2 -translate-y-full cx-text-shadow"
              style={{
                left: `${m.sx.toFixed(1)}px`,
                top: `${m.sy.toFixed(1)}px`,
                opacity: distFade,
                transform: `translate(-50%, -100%) scale(${distScale.toFixed(2)})`,
              }}
            >
              {(m.isAce || intentTag) && (
                <span
                  className={`font-mono-hud text-[7.5px] font-extrabold tracking-[0.14em] uppercase leading-none mb-[1px] ${
                    m.revenge || m.intent === 'ram'
                      ? 'text-[#FF5A4E] revenge-pulse'
                      : m.isAce
                        ? 'text-[#F2C200]'
                        : m.intent === 'block'
                          ? 'text-[#FFAE42]'
                          : 'text-[#8EF2FF]'
                  }`}
                >
                  {intentTag || '★ ACE'}
                </span>
              )}
              <span
                className={`font-mono-hud text-[9.5px] font-extrabold tracking-[0.12em] uppercase whitespace-nowrap ${
                  m.revenge ? 'text-[#FF5A4E] revenge-pulse' : m.isAce ? 'text-[#F2C200]' : 'text-white/92'
                }`}
              >
                {m.label}
              </span>
              <svg viewBox="0 0 12 7" className="w-2.5 h-1.5 mt-[1px]" aria-hidden="true">
                <polygon
                  points="6,7 0.5,0.5 11.5,0.5"
                  fill={m.revenge || m.intent === 'ram' ? '#FF4B3D' : m.isAce ? '#F2C200' : m.color || '#FFFFFF'}
                  fillOpacity="0.95"
                />
              </svg>
            </div>
          );
        })}
      </div>

      {/* ── TOP ROW (Clean Smoked-Glass Street Layout) ── */}
      <div className="flex items-start justify-between gap-2">
        {/* TOP-LEFT: Frosted Pause || + Circular Radar Minimap + Bare Position / % / Time */}
        <div className="flex items-start gap-2.5">
          <div className="flex flex-col items-start gap-1">
            {/* Pause || micro-circle right above minimap edge */}
            <div className="pointer-events-auto flex items-center gap-1.5">
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onTogglePause();
                }}
                aria-label="Pause race"
                className="cx-micro-icon w-6 h-5 rounded-full flex items-center justify-center"
              >
                <svg viewBox="0 0 16 16" className="w-2.5 h-2.5 fill-current" aria-hidden="true">
                  <rect x="3.2" y="2.5" width="3" height="11" rx="0.6" />
                  <rect x="9.8" y="2.5" width="3" height="11" rx="0.6" />
                </svg>
              </button>
              {isTouch && (
                <>
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      void cycleSteerMode();
                    }}
                    aria-label={`Steering mode ${steerMode}`}
                    className="cx-chip-subtle h-5 px-1.5 rounded-full font-mono-hud text-[7.5px] font-bold tracking-[0.08em] uppercase"
                  >
                    {steerMode === 'arrows' ? '<>' : steerMode === 'wheel' ? 'WHL' : 'TLT'}
                  </button>
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      toggleAutoGas();
                    }}
                    aria-pressed={autoGas}
                    aria-label={`Auto gas ${autoGas ? 'on' : 'off'}`}
                    className={`h-5 px-1.5 rounded-full border font-mono-hud text-[7.5px] font-bold tracking-[0.08em] uppercase transition-colors ${
                      autoGas
                        ? 'bg-[#48B87E]/28 border-[#6EE7A8]/80 text-[#8CF4BC]'
                        : 'cx-chip-subtle'
                    }`}
                  >
                    {autoGas ? 'AUTO' : 'MAN'}
                  </button>
                </>
              )}
            </div>

            <MemoMinimapSvg
              circuit={circuit}
              racers={hud.minimapRacers}
              onExpand={() => setMapOpen((prev) => !prev)}
              size={isTouch ? 98 : 134}
              compact={isTouch}
            />
          </div>

          {/* Bare crisp white telemetry stack beside minimap with subtle motorsport accent rule */}
          <div className="flex flex-col gap-1 pt-5 pl-2.5 border-l-2 border-white/25 cx-text-shadow leading-tight">
            {isExplore ? (
              <>
                <div className={`font-display font-extrabold text-white tracking-wide leading-none ${isTouch ? 'text-[18px]' : 'text-[23px]'}`}>
                  {compassLabel(hud.headingDeg ?? 0)}{' '}
                  <span className="font-mono-hud text-[11px] font-semibold text-[#62D2D0] tabular-nums">
                    {String(hud.headingDeg ?? 0).padStart(3, '0')}°
                  </span>
                </div>
                <div className="flex items-center gap-1.5 font-mono-hud text-[10.5px] font-bold text-white/92 truncate max-w-[165px]">
                  <span>{hud.nearestLandmark || activeMapMeta.shortName}</span>
                </div>
                <div className="font-mono-hud text-[10px] font-semibold text-white/80 tabular-nums">
                  {hud.nearestLandmarkDist ?? 0}m · ALT {hud.altitudeM ?? 0}m
                </div>
              </>
            ) : (
              <>
                <div className={`font-sans font-bold text-white tracking-tight leading-none tabular-nums ${isTouch ? 'text-[13.5px]' : 'text-[16.5px]'}`}>
                  Position: <span className={hud.position === 1 ? 'text-[#F2C200]' : 'text-white'}>{hud.position}/{hud.totalRacers}</span>
                </div>
                <div className={`flex items-center gap-1.5 font-mono-hud font-bold text-white/95 tabular-nums ${isTouch ? 'text-[11.5px]' : 'text-[13px]'}`}>
                  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current opacity-92 shrink-0" strokeWidth="2.1" aria-hidden="true">
                    <path d="M5 3v18" />
                    <path d="M5 4h13l-2.5 4.5L18 13H5" />
                  </svg>
                  <span>{racePct}%</span>
                  <span className="opacity-62 text-[10px]">L{hud.lap}/{hud.totalLaps}</span>
                </div>
                <div className={`flex items-center gap-1.5 font-mono-hud font-bold text-white/95 tabular-nums ${isTouch ? 'text-[11.5px]' : 'text-[13px]'}`}>
                  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current opacity-92 shrink-0" strokeWidth="2.1" aria-hidden="true">
                    <circle cx="12" cy="13" r="8" />
                    <path d="M12 9v4l2.5 2M9 2h6" />
                  </svg>
                  <span>{formatRaceTime(hud.raceTime)}</span>
                </div>
              </>
            )}

            {/* Whisper-subtle translucent FPS/Boost text toggle (zero clunky dark pill!) */}
            {onCycleFrameBoost && (
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onCycleFrameBoost();
                }}
                aria-label="Cycle Frame Booster"
                className={`pointer-events-auto mt-0.5 w-fit font-mono-hud text-[8.5px] font-semibold tracking-[0.1em] tabular-nums cx-text-shadow transition-colors ${
                  fbMode !== 'off' ? 'text-[#62D2D0]/92' : 'text-white/58 hover:text-white/88'
                }`}
              >
                {hud.fps} FPS · {FRAME_BOOST_LABEL[fbMode]}
              </button>
            )}
          </div>
        </div>

        {/* TOP-RIGHT: Subtle utility micro-icons + Classic CarX Street Analog Tachometer */}
        <div className="flex flex-col items-end gap-1">
          <div className="pointer-events-auto flex items-center gap-1.5 pr-1">
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onResetTrack();
              }}
              aria-label="Reset car to track"
              title="Reset [R]"
              className="cx-micro-icon w-6 h-6 rounded-full flex items-center justify-center"
            >
              <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="2.1" aria-hidden="true">
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                <path d="M3 3v5h5" />
              </svg>
            </button>
            {!isTouch && (
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.currentTarget.blur();
                  onToggleMute();
                }}
                aria-label={hud.muted ? 'Unmute audio' : 'Mute audio'}
                title="Mute [M]"
                className="cx-micro-icon w-6 h-6 rounded-full flex items-center justify-center"
              >
                {hud.muted ? (
                  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-[#E3392B]" strokeWidth="2" aria-hidden="true">
                    <path d="M11 5L6 9H2v6h4l5 4V5z" />
                    <path d="M22 9l-6 6M16 9l6 6" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="2" aria-hidden="true">
                    <path d="M11 5L6 9H2v6h4l5 4V5z" />
                    <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                  </svg>
                )}
              </button>
            )}
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onCycleCamera();
              }}
              aria-label="Cycle camera view"
              title="Camera [C]"
              className="cx-micro-icon w-6 h-6 rounded-full flex items-center justify-center"
            >
              <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="2" aria-hidden="true">
                <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
                <circle cx="12" cy="13" r="4" />
              </svg>
            </button>
          </div>

          <StreetTachometer
            speedKmh={hud.speedKmh}
            gear={hud.gear}
            engineRpm={hud.engineRpm}
            boosting={hud.boosting}
            drifting={hud.drifting}
            supersonic={hud.supersonic}
            machLevel={hud.machLevel}
            shiftLight={hud.shiftLight}
            gearShiftPulse={hud.gearShiftPulse}
            perfectShiftFlash={hud.perfectShiftFlash}
            autoGear={hud.autoGear}
            boostPct={boostPct}
            odoNum={odoNum}
            launchRpm={hud.phase === 'countdown' ? hud.launchRpm : undefined}
            onToggleAutoGear={onToggleAutoGear}
            onShiftUp={onShiftUp}
            onShiftDown={onShiftDown}
            compact={isTouch}
          />
        </div>
      </div>

      {/* ── CENTER CONTEXTUAL ALERTS (Clean minimal Street pills above car) ── */}
      <div className="pointer-events-none fixed inset-x-0 top-14 sm:top-16 flex flex-col items-center gap-1.5 px-4">
        {hud.mpWaiting && (
          <div className="mt-4 sm:mt-6 px-5 py-2 rounded-full bg-[#090C12]/90 border border-[#48B87E]/80 shadow-lg flex items-center gap-2.5">
            <span className="w-2 h-2 rounded-full bg-[#48B87E] loading-status-pulse" />
            <span className="font-display font-black text-xl sm:text-2xl tracking-[0.14em] text-[#EDE8DF] leading-none">
              SYNCING PLAYERS — HOLD
            </span>
          </div>
        )}

        {!hud.mpWaiting && countdownText && (
          <div className="flex flex-col items-center mt-4 sm:mt-6">
            <div
              key={countdownText}
              className={`countdown-slam font-display font-black leading-none cx-text-shadow tabular-nums ${
                hud.countdownValue === 0
                  ? 'text-7xl sm:text-[8.5rem] text-[#F2C200]'
                  : 'text-7xl sm:text-[8.5rem] text-white'
              }`}
            >
              {countdownText}
            </div>
          </div>
        )}

        {hud.wrongWay && (
          <div className="wrong-way-blink rounded-full bg-[#D93829]/95 px-5 py-1.5 border border-white/65 shadow-lg">
            <span className="font-display font-black text-2xl tracking-[0.12em] text-white leading-none">
              WRONG WAY · RESET
            </span>
          </div>
        )}

        {!hud.wrongWay && hud.launchQuality === 'PERFECT' && (
          <div className="toast-enter font-display font-black text-2xl sm:text-3xl tracking-[0.16em] text-[#6EE7A8] cx-text-shadow">
            PERFECT LAUNCH
          </div>
        )}

        {!hud.wrongWay && hud.launchQuality === 'BURNOUT' && (
          <div className="toast-enter font-display font-black text-xl sm:text-2xl tracking-[0.16em] text-[#F2C200] cx-text-shadow">
            LAUNCH SURGE
          </div>
        )}

        {!hud.wrongWay && hud.drafting && (
          <div className="font-mono-hud text-[10px] font-bold tracking-[0.22em] text-[#62D2D0] cx-text-shadow">
            SLIPSTREAM
          </div>
        )}

        {!hud.wrongWay && hud.airborne && hud.airTime > 0.35 && (
          <div className="font-mono-hud text-[11px] font-bold tracking-[0.18em] text-white cx-text-shadow tabular-nums">
            AIRTIME · {hud.airTime.toFixed(1)}S
          </div>
        )}

        {!hud.wrongWay && hud.drifting && hud.driftCharge >= 0.4 && (
          <div className="font-mono-hud text-[10.5px] font-bold tracking-[0.18em] text-[#F2C200] cx-text-shadow">
            {hud.driftCharge >= 0.72 ? 'SLINGSHOT READY' : 'DRIFT CHARGE'}
          </div>
        )}

        {!hud.wrongWay && hud.toastText && (
          <div
            key={hud.toastText}
            className="toast-enter font-display font-extrabold text-xl sm:text-2xl tracking-[0.16em] text-white cx-text-shadow"
          >
            {hud.toastText}
          </div>
        )}

        {!hud.wrongWay && !hud.toastText && sectorPill && (
          <div
            key={sectorPill}
            className="toast-enter font-mono-hud text-[10px] font-semibold tracking-[0.2em] text-white/86 cx-text-shadow"
          >
            {sectorPill}
          </div>
        )}

        {!hud.wrongWay && hud.supersonic && !hud.toastText && (
          <div className="font-mono-hud text-[10px] font-extrabold tracking-[0.24em] text-[#8EF2FF] cx-text-shadow">
            SUPERSONIC · MACH {(hud.machLevel ?? 1).toFixed(2)}
          </div>
        )}

        {!hud.wrongWay &&
          hud.phase === 'playing' &&
          !isExplore &&
          typeof hud.closestRivalGapM === 'number' &&
          hud.closestRivalLabel && (
            <div className="font-mono-hud text-[9.5px] font-bold tracking-[0.16em] cx-text-shadow tabular-nums flex items-center gap-1.5">
              <span
                className={
                  hud.closestRivalThreat === 'REVENGE' || hud.closestRivalThreat === 'RAMMING'
                    ? 'text-[#FF5A4E] revenge-pulse'
                    : hud.closestRivalThreat === 'ACE'
                      ? 'text-[#F2C200]'
                      : 'text-white/82'
                }
              >
                {hud.closestRivalThreat ? `${hud.closestRivalThreat} · ` : ''}
                {hud.closestRivalLabel}
              </span>
              <span className={hud.closestRivalGapM < 0 ? 'text-[#FFAE42]' : 'text-[#8EF2FF]'}>
                {hud.closestRivalGapM >= 0 ? `+${hud.closestRivalGapM}M AHEAD` : `${Math.abs(hud.closestRivalGapM)}M BEHIND`}
              </span>
            </div>
          )}
      </div>

      {/* Tiny subtle desktop bottom hint bar (leaves entire lower road wide open!) */}
      {!isTouch && (
        <div className="pointer-events-none flex items-end justify-between text-[9.5px] font-mono-hud tracking-[0.14em] text-white/70 cx-text-shadow">
          <span className="px-2 py-0.5 bg-black/32 border border-white/12 rounded-[2px]">
            {hud.damageStage > 0 ? `ARMOR ${Math.max(0, 3 - hud.damageStage)}/3` : activeMapMeta.shortName}
          </span>
          <span className="hidden md:inline px-2.5 py-0.5 bg-black/28 border border-white/10 rounded-[2px]">
            WASD DRIVE · Q/E SHIFT · G AUTO/MAN · SHIFT DRIFT · SPACE NITRO · TAB MAP · R RESET · C CAM
          </span>
          <span className="px-2 py-0.5 bg-black/32 border border-[#62D2D0]/30 rounded-[2px] tabular-nums text-[#7BEAE8] font-bold">
            NO2 {Math.round(boostPct)}%
          </span>
        </div>
      )}

      {/* Ultra-translucent frosted-outline mobile controls */}
      <TouchControls
        onControl={onTouchControl}
        boostPct={boostPct}
        boosting={hud.boosting}
        drifting={hud.drifting}
        driftCharge={hud.driftCharge}
        steerMode={steerMode}
        autoGas={autoGas}
        phase={hud.phase === 'countdown' || hud.phase === 'paused' ? hud.phase : 'playing'}
      />

      {/* Interactive Full-World & Interior Tactical Map Explorer (Tab or tap minimap) */}
      {mapOpen && circuit && (
        <div
          className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center p-3 sm:p-6 bg-[#07080A]/86"
          role="dialog"
          aria-modal="false"
          aria-label={`${activeMapMeta.name} full interior track map`}
          onClick={() => setMapOpen(false)}
        >
          <div
            className="modal-enter az-modal-compact az-panel corner-ticks border border-[#EDE8DF]/26 w-full max-w-5xl max-h-[94dvh] overflow-y-auto p-4 sm:p-6 flex flex-col gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#EDE8DF]/16 pb-3">
              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="font-display font-black text-3xl sm:text-4xl leading-none text-[#EDE8DF] tracking-wide">
                    {activeMapMeta.name}
                  </h2>
                  <span
                    className="font-mono-hud text-[9.5px] font-bold tracking-[0.14em] px-2 py-0.5 border"
                    style={{ color: activeMapMeta.accentHex, borderColor: activeMapMeta.accentHex }}
                  >
                    {isExplore ? 'EXPLORE MODE' : activeMapMeta.biomeLabel}
                  </span>
                  {circuit.config.tunnelRanges && circuit.config.tunnelRanges.length > 0 && (
                    <span className="font-mono-hud text-[9px] font-bold tracking-[0.14em] px-2 py-0.5 bg-[#F2C200]/16 border border-[#F2C200]/60 text-[#F2C200]">
                      INTERIOR TUNNEL
                    </span>
                  )}
                </div>
                <div className="font-mono-hud text-[10px] tracking-[0.15em] text-[#EDE8DF]/68 mt-1 tabular-nums">
                  {activeMapMeta.lengthLabel} · {activeMapMeta.bankDeg}° MAX BANK · {activeMapMeta.elevationM}M CLIMB · ALT {hud.altitudeM ?? 0}M
                </div>
              </div>
              <div className="flex items-center gap-2">
                {!isExplore && onStartExplore && (
                  <button
                    type="button"
                    onClick={() => {
                      onStartExplore();
                      setMapOpen(false);
                    }}
                    className="wasteland-btn px-3 py-1.5 bg-[#D96B27] hover:bg-[#e57b37] text-[#08090C] font-mono-hud text-[10px] font-bold tracking-[0.14em]"
                  >
                    EXPLORE INTERIOR
                  </button>
                )}
                {isExplore && onStartRaceMode && (
                  <button
                    type="button"
                    onClick={() => {
                      onStartRaceMode();
                      setMapOpen(false);
                    }}
                    className="wasteland-btn px-3 py-1.5 bg-[#F2C200] hover:bg-[#ffd11a] text-[#08090C] font-mono-hud text-[10px] font-bold tracking-[0.14em]"
                  >
                    START RACE
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMapOpen(false)}
                  className="wasteland-btn px-3 py-1.5 bg-[#171A20] border border-[#EDE8DF]/26 hover:border-[#F2C200] text-[#EDE8DF] font-mono-hud text-[10px] tracking-[0.16em]"
                >
                  CLOSE
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 font-mono-hud text-[9px] tracking-[0.14em]">
              {[
                { label: 'POIS', active: mapShowPois, toggle: () => setMapShowPois((v) => !v) },
                { label: 'LABELS', active: mapShowLabels, toggle: () => setMapShowLabels((v) => !v) },
                { label: 'CONTOURS', active: mapShowCraters, toggle: () => setMapShowCraters((v) => !v) },
                { label: 'BOOSTS', active: mapShowBoosts, toggle: () => setMapShowBoosts((v) => !v) },
              ].map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  aria-pressed={chip.active}
                  onClick={chip.toggle}
                  className={`wasteland-btn px-2.5 py-1 border ${
                    chip.active
                      ? 'bg-[#62D2D0]/18 border-[#62D2D0] text-[#62D2D0]'
                      : 'bg-[#08090C]/70 border-[#EDE8DF]/18 text-[#EDE8DF]/58'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[1fr_220px] gap-4 items-start">
              <TrackBlueprintSvg
                circuit={circuit}
                variant="tactical"
                racers={hud.minimapRacers}
                showElevation
                showLabels={mapShowLabels}
                showCraters={mapShowCraters}
                showBoosts={mapShowBoosts}
                showPois={mapShowPois}
                interactive
                onSelectPoi={
                  onTeleport
                    ? (poi) => {
                        onTeleport(poi.x, poi.z, poi.yaw);
                        setMapOpen(false);
                      }
                    : undefined
                }
              />

              <div className="bg-[#08090C]/75 border border-[#EDE8DF]/14 p-2.5 flex flex-col gap-1.5">
                <div className="font-mono-hud text-[9.5px] font-bold tracking-[0.18em] text-[#F2C200] pb-1.5 border-b border-[#EDE8DF]/12">
                  INTERIOR &amp; TRACK POIS
                </div>
                <div className="flex flex-col gap-1 max-h-[300px] overflow-y-auto pr-0.5">
                  {mapPois.map((poi) => {
                    const d = Math.round(Math.hypot((hud.playerX ?? 0) - poi.x, (hud.playerZ ?? 0) - poi.z));
                    return (
                      <button
                        key={poi.key}
                        type="button"
                        onClick={() => {
                          if (onTeleport) {
                            onTeleport(poi.x, poi.z, poi.yaw);
                            setMapOpen(false);
                          }
                        }}
                        className="wasteland-btn text-left px-2.5 py-2 bg-[#111318] border border-[#EDE8DF]/12 hover:border-[#62D2D0] flex flex-col gap-0.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display font-bold text-base leading-none text-[#EDE8DF] truncate">
                            {poi.label}
                          </span>
                          <span className="font-mono-hud text-[8.5px] text-[#62D2D0] tabular-nums shrink-0">
                            {d}M
                          </span>
                        </div>
                        <span className="font-mono-hud text-[8.5px] tracking-[0.06em] text-[#EDE8DF]/54 truncate">
                          {poi.subtitle}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
