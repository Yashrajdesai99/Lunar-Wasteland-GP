import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { formatRaceTime } from '../game/raceState';
import { TRACK_MAPS, type FrameBoostMode, type HudSnapshot, type InputState } from '../game/types';
import type { CraterCircuit } from '../track/circuit';
import { MinimapSvg } from './MinimapSvg';
import { getCircuitPois } from './topoMapCanvas';
import { TouchControls } from './TouchControls';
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
  onTouchControl: (key: keyof InputState, value: number | boolean) => void;
}

/* ── Horizon-Style Translucent Circular Arc Tachometer ── */

const FH_CX = 92;
const FH_CY = 92;
const FH_R = 76;
const FH_START_DEG = 138;
const FH_END_DEG = 402; // 264° circular sweep
const FH_SPAN_DEG = FH_END_DEG - FH_START_DEG;
const FH_REDLINE_NORM = 0.80;

function polar(cx: number, cy: number, r: number, deg: number) {
  const rad = (deg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const p0 = polar(cx, cy, r, startDeg);
  const p1 = polar(cx, cy, r, endDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${p0.x.toFixed(1)} ${p0.y.toFixed(1)} A ${r} ${r} 0 ${largeArc} 1 ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
}

const FH_TICKS = Array.from({ length: 25 }).map((_, i) => {
  const frac = i / 24;
  const deg = FH_START_DEG + frac * FH_SPAN_DEG;
  const major = i % 4 === 0;
  const pIn = polar(FH_CX, FH_CY, major ? FH_R - 11 : FH_R - 6, deg);
  const pOut = polar(FH_CX, FH_CY, FH_R - 1.5, deg);
  return { idx: i, x1: pIn.x, y1: pIn.y, x2: pOut.x, y2: pOut.y, major, red: frac >= FH_REDLINE_NORM };
});

const FH_MAIN_ARC = describeArc(FH_CX, FH_CY, FH_R, FH_START_DEG, FH_START_DEG + FH_SPAN_DEG * FH_REDLINE_NORM);
const FH_RED_ARC = describeArc(FH_CX, FH_CY, FH_R, FH_START_DEG + FH_SPAN_DEG * FH_REDLINE_NORM, FH_END_DEG);

const CompactMobileTach = memo(function CompactMobileTach({
  speedKmh,
  gear,
  boosting,
  boostPct,
}: {
  speedKmh: number;
  gear: string;
  boosting: boolean;
  boostPct: number;
}) {
  const rpmNorm = useMemo(() => {
    if (gear === 'R') return Math.min(1, speedKmh / 54);
    const g = Number(gear) || 1;
    const blend = ((speedKmh % 44) / 44) * 0.52 + (g / 5) * 0.44 + (boosting ? 0.28 : 0);
    return Math.max(0.04, Math.min(1, speedKmh < 2 ? 0.05 : blend));
  }, [speedKmh, gear, boosting]);

  const r = 38;
  const circ = 2 * Math.PI * r;
  const sweep = 0.72 * circ;
  const dash = Math.max(2, sweep * rpmNorm);
  const needleRad = ((-220 + rpmNorm * 260) * Math.PI) / 180;
  const nx = 46 + Math.cos(needleRad) * 32;
  const ny = 46 + Math.sin(needleRad) * 32;
  const strokeCol = boosting ? '#F2C200' : rpmNorm > 0.84 ? '#D93829' : '#EDE8DF';

  return (
    <div className="flex items-center gap-2 select-none">
      {/* Slim curved/vertical Nitro bar */}
      <div className="flex flex-col items-center gap-1">
        <span className="font-mono-hud text-[7.5px] font-bold tracking-[0.12em] text-[#F2C200] hud-text-shadow">
          {boostPct}%
        </span>
        <div className="relative w-1.5 h-14 rounded-full bg-[#08090C]/55 border border-[#EDE8DF]/25 overflow-hidden flex items-end">
          <div
            className="w-full origin-bottom transition-transform duration-100 rounded-full"
            style={{
              height: '100%',
              transform: `scaleY(${Math.max(0, Math.min(100, boostPct)) / 100})`,
              background: boosting ? '#EDE8DF' : 'linear-gradient(to top, #D96B27, #F2C200)',
            }}
          />
        </div>
      </div>

      {/* Crisp minimal circular tachometer dial */}
      <div className="relative w-[92px] h-[92px] rounded-full bg-[#08090C]/48 border border-[#EDE8DF]/28 flex items-center justify-center">
        <svg viewBox="0 0 92 92" className="absolute inset-0 w-full h-full" aria-hidden="true">
          <circle
            cx="46"
            cy="46"
            r={r}
            fill="none"
            stroke="rgba(237,232,223,0.18)"
            strokeWidth="3.5"
            strokeDasharray={`${sweep.toFixed(1)} ${circ.toFixed(1)}`}
            strokeLinecap="round"
            transform="rotate(140 46 46)"
          />
          <circle
            cx="46"
            cy="46"
            r={r}
            fill="none"
            stroke={strokeCol}
            strokeWidth="3.5"
            strokeDasharray={`${dash.toFixed(1)} ${circ.toFixed(1)}`}
            strokeLinecap="round"
            transform="rotate(140 46 46)"
          />
          <line
            x1="46"
            y1="46"
            x2={nx.toFixed(1)}
            y2={ny.toFixed(1)}
            stroke={boosting ? '#F2C200' : '#D93829'}
            strokeWidth="1.8"
            strokeLinecap="round"
            opacity="0.85"
          />
        </svg>
        <div className="relative flex flex-col items-center justify-center leading-none pt-1">
          <span
            className={`font-mono-hud text-[9.5px] font-bold px-1.5 py-[1px] rounded-[2px] mb-0.5 ${
              boosting ? 'bg-[#F2C200] text-[#08090C]' : 'bg-[#EDE8DF]/18 text-[#F2C200]'
            }`}
          >
            {gear === 'R' || gear === 'N' ? gear : gear}
          </span>
          <span className="font-display font-black text-[1.9rem] leading-[0.86] text-[#EDE8DF] tabular-nums hud-text-shadow">
            {speedKmh}
          </span>
          <span className="font-mono-hud text-[7px] tracking-[0.14em] text-[#EDE8DF]/68 mt-0.5">
            KM/H
          </span>
        </div>
      </div>
    </div>
  );
});

const TachometerGauge = memo(function TachometerGauge({
  speedKmh,
  gear,
  boosting,
  drifting,
}: {
  speedKmh: number;
  gear: string;
  boosting: boolean;
  drifting: boolean;
}) {
  const rpmNorm = useMemo(() => {
    if (gear === 'R') return Math.min(1, speedKmh / 54);
    const g = Number(gear) || 1;
    const gearBlend = ((speedKmh % 44) / 44) * 0.52 + (g / 5) * 0.44 + (boosting ? 0.28 : 0);
    return Math.max(0.03, Math.min(1, speedKmh < 2 ? 0.04 : gearBlend));
  }, [speedKmh, gear, boosting]);

  const activeEndDeg = FH_START_DEG + rpmNorm * FH_SPAN_DEG;
  const activeArc = describeArc(FH_CX, FH_CY, FH_R, FH_START_DEG, Math.max(FH_START_DEG + 1.5, activeEndDeg));
  const needleIn = polar(FH_CX, FH_CY, 44, activeEndDeg);
  const needleOut = polar(FH_CX, FH_CY, FH_R + 4, activeEndDeg);
  const needleCol = boosting ? '#35D9FA' : rpmNorm >= FH_REDLINE_NORM ? '#FF2B4A' : '#FFFFFF';
  const clamped = Math.max(0, Math.min(999, Math.round(speedKmh)));
  const padded = String(clamped).padStart(3, '0');
  const firstActive = clamped === 0 ? 3 : padded.search(/[^0]/);
  const leadingZeros = padded.slice(0, firstActive);
  const activeDigits = clamped === 0 ? '0' : padded.slice(firstActive);
  const zeroLead = clamped === 0 ? '00' : leadingZeros;

  return (
    <div className="relative w-[184px] h-[168px] fh-tach-halo rounded-full select-none flex items-center justify-center">
      <svg viewBox="0 0 184 184" className="w-full h-full overflow-visible" aria-hidden="true">
        {/* Crisp translucent outer dial hairline */}
        <path d={FH_MAIN_ARC} fill="none" stroke="rgba(255,255,255,0.34)" strokeWidth="2.4" strokeLinecap="round" />
        {/* Redline arc band */}
        <path d={FH_RED_ARC} fill="none" stroke="#FF2B4A" strokeWidth="3.2" strokeLinecap="round" opacity="0.9" />
        {/* Active RPM sweep glow */}
        <path
          d={activeArc}
          fill="none"
          stroke={needleCol}
          strokeWidth="3.8"
          strokeLinecap="round"
          opacity={boosting ? 0.98 : 0.9}
        />
        {/* Radial tick marks */}
        {FH_TICKS.map((t) => (
          <line
            key={t.idx}
            x1={t.x1.toFixed(1)}
            y1={t.y1.toFixed(1)}
            x2={t.x2.toFixed(1)}
            y2={t.y2.toFixed(1)}
            stroke={t.red ? '#FF2B4A' : '#FFFFFF'}
            strokeOpacity={t.major ? 0.78 : 0.36}
            strokeWidth={t.major ? 1.6 : 1}
          />
        ))}
        {/* Sleek floating tachometer needle */}
        <line
          x1={needleIn.x.toFixed(1)}
          y1={needleIn.y.toFixed(1)}
          x2={needleOut.x.toFixed(1)}
          y2={needleOut.y.toFixed(1)}
          stroke={needleCol}
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </svg>

      {/* Frameless centered gear + huge italic Horizon speed readout */}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pt-5">
        <div className="flex items-center gap-1.5 leading-none mb-0.5">
          <span
            className={`font-display italic font-black text-xl leading-none fh-text-shadow ${
              drifting
                ? 'text-[#F51B7C]'
                : boosting
                  ? 'text-[#35D9FA]'
                  : 'text-white'
            }`}
          >
            {gear === 'R' || gear === 'N' ? gear : gear}
          </span>
          <span className="font-mono-hud text-[8px] font-semibold tracking-[0.14em] text-white/62">
            KM/H
          </span>
        </div>
        <div className="font-display italic font-black text-[4.35rem] leading-[0.82] tracking-[-0.02em] tabular-nums fh-text-shadow">
          <span className="text-white/28">{zeroLead}</span>
          <span className={boosting ? 'text-[#35D9FA]' : 'text-white'}>{activeDigits}</span>
        </div>
      </div>
    </div>
  );
});

/* ── Main Racing HUD ── */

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
  onTouchControl,
}: RacingHudProps) {
  const isTouch = useIsTouchDevice();
  const [mapOpen, setMapOpen] = useState(false);
  const [mapShowPois, setMapShowPois] = useState(true);
  const [mapShowLabels, setMapShowLabels] = useState(true);
  const [mapShowCraters, setMapShowCraters] = useState(true);
  const [mapShowBoosts, setMapShowBoosts] = useState(true);
  const mapPois = useMemo(() => (circuit ? getCircuitPois(circuit) : []), [circuit]);
  const fbMode = hud.frameBoost ?? 'off';
  const isExplore = Boolean(hud.exploreMode);

  // Toggle full-screen Apollo Tactical Map with Tab (Esc closes when open)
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

  // Real reactive trailing ghost bar for smooth boost drain readout
  const [ghostBoost, setGhostBoost] = useState(hud.boost);
  useEffect(() => {
    if (hud.boost === ghostBoost) return;
    if (hud.boost > ghostBoost) {
      setGhostBoost(hud.boost);
      return;
    }
    const id = window.setTimeout(() => {
      setGhostBoost(hud.boost);
    }, 240);
    return () => window.clearTimeout(id);
  }, [hud.boost, ghostBoost]);

  // Subtle sector transition toast pill when crossing into a new named sector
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
      const id = window.setTimeout(() => setSectorPill(''), 2000);
      return () => window.clearTimeout(id);
    }
  }, [hud.sectionLabel, hud.phase]);

  const boostPct = Math.max(0, Math.min(100, hud.boost));
  const ghostPct = Math.max(boostPct, Math.min(100, ghostBoost));
  const boostFull = boostPct >= 98;
  const armorRemaining = Math.max(0, 3 - hud.damageStage);
  const armorCritical = armorRemaining === 1;
  const countdownText =
    hud.countdownValue > 0 ? String(hud.countdownValue) : hud.phase === 'countdown' ? 'GO!' : '';

  const boostLabel = hud.boosting
    ? 'OVERDRIVE'
    : hud.drifting
      ? hud.driftCharge >= 0.72
        ? 'SLINGSHOT READY'
        : 'DRIFT CHARGE'
      : hud.drafting
        ? 'SLIPSTREAM'
        : boostFull
          ? 'NITRO READY'
          : 'NITRO [SPACE]';

  return (
    <div
      className={`pointer-events-none fixed inset-0 z-20 flex flex-col justify-between ${
        isTouch
          ? 'pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))]'
          : 'p-3 sm:p-5'
      }`}
    >
      {/* Edge grit vignette flash on heavy shunts / hard landings (center stays crystal clear) */}
      {hud.impactFlash > 0.03 && (
        <div
          className="pointer-events-none fixed inset-0 -z-10"
          style={{
            background: `radial-gradient(ellipse at center, rgba(13,10,8,0) 48%, rgba(154,46,26,${(hud.impactFlash * 0.58).toFixed(3)}) 84%, rgba(199,91,33,${(hud.impactFlash * 0.85).toFixed(3)}) 100%)`,
            boxShadow: `inset 0 0 88px rgba(154,46,26,${(hud.impactFlash * 0.65).toFixed(3)})`,
          }}
        />
      )}

      {/* Subtle amber/titanium overdrive speed-lines (framing edges only, car stays crystal clear) */}
      {hud.boosting && hud.speedLinesEnabled && (
        <>
          <div
            className="pointer-events-none fixed inset-0 -z-10"
            style={{
              background:
                'radial-gradient(ellipse at center, rgba(242,194,0,0) 64%, rgba(217,107,39,0.08) 88%, rgba(242,194,0,0.16) 100%)',
              boxShadow: 'inset 0 0 56px rgba(242,194,0,0.14)',
            }}
          />
          <div
            className="nitro-speed-lines pointer-events-none fixed inset-0 -z-10"
            style={{
              background:
                'repeating-conic-gradient(from 0deg at 50% 50%, rgba(237,232,223,0.34) 0deg 0.6deg, transparent 0.6deg 10deg, rgba(242,194,0,0.28) 10deg 10.5deg, transparent 10.5deg 20deg)',
              WebkitMaskImage: 'radial-gradient(ellipse at center, transparent 58%, black 96%)',
              maskImage: 'radial-gradient(ellipse at center, transparent 58%, black 96%)',
            }}
          />
        </>
      )}

      {/* World-to-screen rival diamonds (clean Horizon floating tags) */}
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        {hud.rivalMarkers.map((m) => (
          <div
            key={m.id}
            className="absolute flex flex-col items-center -translate-x-1/2 -translate-y-full"
            style={{ left: `${m.sx.toFixed(1)}px`, top: `${m.sy.toFixed(1)}px` }}
          >
            <div
              className={`px-1.5 py-[2px] flex items-center gap-1.5 whitespace-nowrap rounded-[2px] ${
                m.revenge
                  ? 'bg-[#F51B7C]/90 text-white revenge-pulse'
                  : 'bg-white/88 text-[#0A0D12]'
              }`}
            >
              <span
                className="w-1.5 h-1.5 rotate-45 shrink-0"
                style={{ backgroundColor: m.revenge ? '#FFFFFF' : m.color }}
              />
              <span className="font-mono-hud text-[8.5px] font-bold tracking-[0.08em]">
                {m.revenge ? `${m.label} · REVENGE` : m.label}
              </span>
              <span className={`font-mono-hud text-[8.5px] font-bold tabular-nums ${m.revenge ? 'text-white' : 'text-[#0A0D12]/62'}`}>
                {m.dist}M
              </span>
            </div>
            <svg viewBox="0 0 12 8" className="w-2 h-1.5 mt-[1px]" aria-hidden="true">
              <polygon
                points="6,7.5 1,1 11,1"
                fill={m.revenge ? '#F51B7C' : 'rgba(255,255,255,0.88)'}
              />
            </svg>
          </div>
        ))}
      </div>

      {/* ── TOP ROW: Circular Minimap + Minimal Stats (Left) & Compact Tachometer / Controls (Right) ── */}
      {isTouch ? (
        <div className="flex items-start justify-between gap-2">
          {/* Top-left: Compact circular minimap + clean borderless telemetry */}
          <div className="flex items-center gap-2.5">
            <MemoMinimapSvg
              circuit={circuit}
              racers={hud.minimapRacers}
              onExpand={() => setMapOpen((prev) => !prev)}
              size={84}
              compact
            />
            <div className="flex flex-col leading-tight hud-text-shadow">
              {isExplore ? (
                <>
                  <span className="font-display font-black text-xl tracking-wide text-[#EDE8DF] leading-none">
                    {compassLabel(hud.headingDeg ?? 0)}{' '}
                    <span className="font-mono-hud text-[11px] font-semibold text-[#F2C200] tabular-nums">
                      {String(hud.headingDeg ?? 0).padStart(3, '0')}°
                    </span>
                  </span>
                  <span className="font-mono-hud text-[9.5px] font-semibold text-[#EDE8DF]/86 truncate max-w-[140px] mt-0.5">
                    {hud.nearestLandmark || activeMapMeta.shortName}
                  </span>
                  <span className="font-mono-hud text-[9px] text-[#EDE8DF]/72 tabular-nums">
                    {hud.nearestLandmarkDist ?? 0}M · ALT {hud.altitudeM ?? 0}M
                  </span>
                </>
              ) : (
                <>
                  <span className="font-display font-black text-xl tracking-wide text-[#EDE8DF] leading-none tabular-nums">
                    POS <span className={hud.position === 1 ? 'text-[#F2C200]' : ''}>{hud.position}</span>
                    <span className="text-[#EDE8DF]/60 text-base">/{hud.totalRacers}</span>
                  </span>
                  <span className="font-mono-hud text-[10px] font-semibold text-[#EDE8DF]/88 tabular-nums mt-0.5">
                    {hud.finalLap ? 'FINAL LAP' : `LAP ${hud.lap}/${hud.totalLaps}`}
                  </span>
                  <span className="font-mono-hud text-[9.5px] font-medium text-[#EDE8DF]/76 tabular-nums">
                    {formatRaceTime(hud.raceTime)}
                  </span>
                </>
              )}
            </div>
          </div>

          {/* Top-right: Micro FPS/Boost + Pause/Cam/Reset + Minimal circular tachometer */}
          <div className="flex items-start gap-2">
            <div className="pointer-events-auto flex flex-col items-end gap-1.5">
              <div className="flex items-center gap-1.5">
                {onCycleFrameBoost && (
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onCycleFrameBoost();
                    }}
                    aria-label="Cycle Frame Booster"
                    className={`h-7 px-2 rounded-full border text-[8.5px] font-mono-hud font-bold tracking-[0.1em] tabular-nums ${
                      fbMode !== 'off'
                        ? 'bg-[#08090C]/52 border-[#48B87E]/75 text-[#48B87E]'
                        : 'bg-[#08090C]/45 border-[#EDE8DF]/28 text-[#EDE8DF]/80'
                    }`}
                  >
                    {hud.fps} · {FRAME_BOOST_LABEL[fbMode]}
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
                  className="w-7 h-7 rounded-full bg-[#08090C]/45 border border-[#EDE8DF]/30 text-[#EDE8DF] flex items-center justify-center"
                >
                  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="2" aria-hidden="true">
                    <path d="M23 7l-7 5 7 5V7z" />
                    <rect x="1" y="5" width="15" height="14" />
                  </svg>
                </button>
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onResetTrack();
                  }}
                  aria-label="Reset car to track"
                  className="w-7 h-7 rounded-full bg-[#08090C]/45 border border-[#EDE8DF]/30 text-[#EDE8DF] flex items-center justify-center"
                >
                  <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="2" aria-hidden="true">
                    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                    <path d="M3 3v5h5" />
                  </svg>
                </button>
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onTogglePause();
                  }}
                  aria-label="Pause race"
                  className="w-7 h-7 rounded-full bg-[#08090C]/55 border border-[#F2C200]/65 text-[#F2C200] flex items-center justify-center"
                >
                  <svg viewBox="0 0 24 24" className="w-3 h-3 fill-current" aria-hidden="true">
                    <rect x="6" y="4" width="4" height="16" />
                    <rect x="14" y="4" width="4" height="16" />
                  </svg>
                </button>
              </div>
              <CompactMobileTach
                speedKmh={hud.speedKmh}
                gear={hud.gear}
                boosting={hud.boosting}
                boostPct={boostPct}
              />
            </div>
          </div>
        </div>
      ) : (
      <div className="flex items-start justify-between gap-4">
        {/* TOP-LEFT: Horizon-style stacked translucent metric strips (grey + vivid magenta) */}
        <div className="flex flex-col items-start gap-1">
          {isExplore ? (
            <>
              <div className="fh-strip-muted w-[196px] px-2.5 py-[3px] flex items-baseline justify-between">
                <span className="font-mono-hud text-[9px] font-bold tracking-[0.14em] text-white/82">
                  HEADING
                </span>
                <span className="font-display italic font-extrabold text-[15px] leading-none text-white tabular-nums">
                  {compassLabel(hud.headingDeg ?? 0)} {String(hud.headingDeg ?? 0).padStart(3, '0')}°
                </span>
              </div>
              <div className="fh-strip-magenta w-[196px] px-2.5 py-[3px] flex items-baseline justify-between">
                <span className="font-mono-hud text-[9px] font-bold tracking-[0.14em] text-white/95">
                  ALT
                </span>
                <span className="font-display italic font-extrabold text-[15px] leading-none text-white tabular-nums">
                  {hud.altitudeM ?? 0}M
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 fh-text-shadow">
                <span className="w-3.5 h-3.5 rounded-full bg-[#F2C200] text-[#0A0D12] text-[8px] font-black flex items-center justify-center shrink-0">
                  !
                </span>
                <span className="font-mono-hud text-[10px] font-semibold tracking-[0.06em] text-white/92 truncate max-w-[210px]">
                  {hud.nearestLandmark || activeMapMeta.shortName} · {hud.nearestLandmarkDist ?? 0}M
                </span>
              </div>
            </>
          ) : (
            <>
              <div className="fh-strip-muted w-[196px] px-2.5 py-[3px] flex items-baseline justify-between">
                <span className="font-mono-hud text-[9px] font-bold tracking-[0.14em] text-white/82">
                  BEST
                </span>
                <span className="font-display italic font-extrabold text-[15px] leading-none text-white tabular-nums">
                  {formatRaceTime(hud.bestLapTime)}
                </span>
              </div>
              <div className="fh-strip-magenta w-[196px] px-2.5 py-[3px] flex items-baseline justify-between">
                <span className="font-mono-hud text-[9px] font-bold tracking-[0.14em] text-white/95">
                  {hud.finalLap ? 'FINAL LAP' : `LAP ${hud.lap}/${hud.totalLaps}`}
                </span>
                <span className="font-display italic font-extrabold text-[15px] leading-none text-white tabular-nums">
                  {formatRaceTime(hud.raceTime)}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 fh-text-shadow">
                <span className="w-3.5 h-3.5 rounded-full bg-[#F2C200] text-[#0A0D12] text-[8.5px] font-black flex items-center justify-center shrink-0">
                  ▸
                </span>
                <span className="font-mono-hud text-[10px] font-semibold tracking-[0.06em] text-white/92 uppercase">
                  {activeMapMeta.shortName} · {hud.sectionLabel}
                </span>
              </div>
            </>
          )}

          {onCycleFrameBoost ? (
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onCycleFrameBoost();
              }}
              title="Cycle Frame Booster [F]"
              className={`pointer-events-auto mt-0.5 flex items-center gap-1.5 px-2 py-[2px] rounded-full text-[8.5px] font-mono-hud font-bold tracking-[0.1em] tabular-nums transition-colors ${
                fbMode !== 'off'
                  ? 'bg-[#48B87E]/25 border border-[#48B87E]/65 text-[#66E5A3]'
                  : 'bg-[#0A0D12]/38 border border-white/18 text-white/80 hover:border-white/50'
              }`}
            >
              <span>{hud.fps} FPS</span>
              <span className="opacity-45">·</span>
              <span>{hud.effectiveResPct ? `${hud.effectiveResPct}%` : FRAME_BOOST_LABEL[fbMode]}</span>
            </button>
          ) : hud.showFps ? (
            <div className="mt-0.5 px-2 py-[2px] rounded-full bg-[#0A0D12]/38 border border-white/18 font-mono-hud text-[8.5px] font-bold tracking-[0.1em] text-white/82 tabular-nums">
              {hud.fps} FPS
            </div>
          ) : null}
        </div>

        {/* TOP-RIGHT: Frameless italic Horizon POSITION 2/6 + sleek ghost utility icons */}
        <div className={isTouch ? 'hidden' : 'flex flex-col items-end gap-1.5'}>
          {!isExplore && (
            <div className="flex items-baseline gap-1.5 leading-none fh-text-shadow pr-0.5">
              <span className="font-mono-hud text-[10px] font-bold tracking-[0.14em] text-white/88 uppercase">
                POSITION
              </span>
              <span
                className={`font-display italic font-black text-[3.1rem] leading-[0.82] tabular-nums ${
                  hud.position === 1 ? 'text-[#F2C200]' : 'text-white'
                }`}
              >
                {hud.position}
              </span>
              <span className="font-display italic font-bold text-[1.95rem] leading-[0.85] text-white/62 tabular-nums">
                /{hud.totalRacers}
              </span>
            </div>
          )}

          <div className="pointer-events-auto flex items-center gap-1">
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                setMapOpen((prev) => !prev);
              }}
              aria-label="Toggle tactical map (Tab)"
              aria-pressed={mapOpen}
              title="Tactical Map [TAB]"
              className={`w-7 h-7 rounded-full flex items-center justify-center ${
                mapOpen ? 'bg-[#35D9FA] text-[#080A0E]' : 'fh-ghost-icon'
              }`}
            >
              <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="2" aria-hidden="true">
                <polygon points="3,6 9,3 15,6 21,3 21,18 15,21 9,18 3,21" />
                <line x1="9" y1="3" x2="9" y2="18" />
                <line x1="15" y1="6" x2="15" y2="21" />
              </svg>
            </button>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onCycleCamera();
              }}
              aria-label="Cycle camera view (C)"
              title="Camera [C]"
              className="fh-ghost-icon w-7 h-7 rounded-full flex items-center justify-center"
            >
              <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="2" aria-hidden="true">
                <path d="M23 7l-7 5 7 5V7z" />
                <rect x="1" y="5" width="15" height="14" />
              </svg>
            </button>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onResetTrack();
              }}
              aria-label="Reset car to track (R)"
              title="Reset [R]"
              className="fh-ghost-icon w-7 h-7 rounded-full flex items-center justify-center"
            >
              <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="2" aria-hidden="true">
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                <path d="M3 3v5h5" />
              </svg>
            </button>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleMute();
              }}
              aria-label={hud.muted ? 'Unmute audio (M)' : 'Mute audio (M)'}
              title="Mute [M]"
              className="fh-ghost-icon w-7 h-7 rounded-full flex items-center justify-center"
            >
              {hud.muted ? (
                <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-[#F51B7C]" strokeWidth="2" aria-hidden="true">
                  <path d="M11 5L6 9H2v6h4l5 4V5z" />
                  <path d="M22 9l-6 6M16 9l6 6" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="2" aria-hidden="true">
                  <path d="M11 5L6 9H2v6h4l5 4V5z" />
                  <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                  <path d="M18.8 5.2a9.5 9.5 0 0 1 0 13.6" />
                </svg>
              )}
            </button>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onTogglePause();
              }}
              aria-label="Pause race (P)"
              title="Pause [P]"
              className="fh-ghost-icon w-7 h-7 rounded-full flex items-center justify-center"
            >
              <svg viewBox="0 0 24 24" className="w-3 h-3 fill-current" aria-hidden="true">
                <rect x="6" y="4" width="4" height="16" />
                <rect x="14" y="4" width="4" height="16" />
              </svg>
            </button>
          </div>
        </div>
      </div>
      )}

      {/* ── CENTER CONTEXTUAL ALERTS (High above windshield sightline) ── */}
      <div className="pointer-events-none fixed inset-x-0 top-20 sm:top-20 flex flex-col items-center gap-2 px-4">
        {/* Animated Countdown Slam */}
        {countdownText && (
          <div className="flex flex-col items-center mt-4 sm:mt-6">
            <div
              key={countdownText}
              className={`countdown-slam font-display font-black leading-none hud-text-shadow tabular-nums ${
                hud.countdownValue === 0
                  ? 'text-8xl sm:text-[9.5rem] text-[#F2C200]'
                  : 'text-8xl sm:text-[9.5rem] text-[#EDE8DF]'
              }`}
            >
              {countdownText}
            </div>
            {hud.countdownValue > 0 && (
              <div className="mt-2 az-skew bg-[#D96B27] px-4 py-1 font-mono-hud text-[11px] font-bold tracking-[0.2em] text-[#08090C]">
                <span className="az-unskew block">HOLD W / GAS TO LAUNCH</span>
              </div>
            )}
          </div>
        )}

        {/* Wrong-Way Alert Banner */}
        {hud.wrongWay && (
          <div className="wrong-way-blink az-skew bg-[#D93829] px-6 py-2 border border-[#F2C200] shadow-[0_12px_32px_rgba(217,56,41,0.45)]">
            <div className="az-unskew flex items-center gap-2.5">
              <svg viewBox="0 0 24 24" className="w-6 h-6 text-[#F2C200] fill-none stroke-current shrink-0" strokeWidth="2.4" aria-hidden="true">
                <polygon points="12,3 22,20 2,20" />
                <path d="M12 9v5M12 17h.01" />
              </svg>
              <span className="font-display font-black text-3xl tracking-[0.10em] text-[#EDE8DF] leading-none">
                WRONG WAY · PRESS R
              </span>
            </div>
          </div>
        )}

        {!hud.wrongWay && hud.launchQuality === 'PERFECT' && (
          <div className="toast-enter az-skew bg-[#F2C200] text-[#08090C] px-5 py-1 font-display font-black text-2xl tracking-[0.10em] shadow-[0_8px_24px_rgba(242,194,0,0.4)]">
            <span className="az-unskew flex items-center gap-2">
              <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
                <polygon points="13,2 4,14 11,14 10,22 20,10 13,10" />
              </svg>
              PERFECT LAUNCH
            </span>
          </div>
        )}

        {!hud.wrongWay && hud.airborne && hud.airTime > 0.35 && (
          <div className="az-skew bg-[#EDE8DF] text-[#08090C] px-4 py-1 font-mono-hud text-xs font-black tracking-[0.18em] tabular-nums shadow-[0_8px_20px_rgba(0,0,0,0.45)]">
            <span className="az-unskew flex items-center gap-2">
              AIRTIME · {hud.airTime.toFixed(1)}S
            </span>
          </div>
        )}

        {!hud.wrongWay && hud.drafting && !hud.airborne && (
          <div className="az-skew az-tile border-l-[3px] !border-l-[#F2C200] px-4 py-1 font-mono-hud text-xs font-bold tracking-[0.18em] text-[#F2C200]">
            <span className="az-unskew block">SLIPSTREAM · +NITRO</span>
          </div>
        )}

        {/* Off-track caution */}
        {!hud.wrongWay && hud.offTrack && !hud.airborne && (
          <div className="az-skew az-tile border-l-[3px] !border-l-[#D96B27] px-3.5 py-0.5">
            <span className="az-unskew block font-mono-hud text-[11px] font-bold tracking-[0.20em] text-[#D96B27]">
              OFF ROAD
            </span>
          </div>
        )}

        {/* Game toast pill */}
        {hud.toastText && (
          <div
            key={hud.toastText}
            className="toast-enter obsidian-glass border border-[#C75B21] px-4 py-1 font-display font-extrabold text-2xl tracking-[0.12em] text-[#EFE6D4]"
          >
            {hud.toastText}
          </div>
        )}

        {/* Sleek sector transition pill (yields silently if toast/wrong-way active) */}
        {!hud.wrongWay && !hud.toastText && sectorPill && (
          <div
            key={sectorPill}
            className="toast-enter obsidian-glass border border-[#EFE6D4]/28 px-3.5 py-1 flex items-center gap-2"
          >
            <span className="w-1.5 h-1.5 bg-[#F2C200] shrink-0" aria-hidden="true" />
            <span className="font-mono-hud text-[11px] font-bold tracking-[0.2em] text-[#EFE6D4]">
              {sectorPill}
            </span>
          </div>
        )}
      </div>

      {/* ── BOTTOM ROW: Translucent Circular Minimap + Slim Armor (Left) & Frameless Arc Tachometer (Right) ── */}
      {!isTouch && (
      <div className="flex items-end justify-between gap-4">
        <div className="flex flex-col items-start gap-2.5">
          <MemoMinimapSvg
            circuit={circuit}
            racers={hud.minimapRacers}
            onExpand={() => setMapOpen((prev) => !prev)}
            size={150}
          />
          <div className="flex items-center gap-2.5 fh-text-shadow pl-1">
            <div className="flex items-center gap-1.5">
              <span className="font-mono-hud text-[8.5px] font-bold tracking-[0.16em] text-white/74">
                ARMOR
              </span>
              <div className="flex items-center gap-1" aria-label={`Armor ${armorRemaining} of 3`}>
                {[0, 1, 2].map((i) => {
                  const intact = i < armorRemaining;
                  return (
                    <span
                      key={i}
                      className={`w-5 h-1.5 rounded-full transition-colors ${
                        intact
                          ? armorCritical
                            ? 'bg-[#FF2B4A] armor-critical'
                            : 'bg-white/90'
                          : 'bg-white/20'
                      }`}
                    />
                  );
                })}
              </div>
            </div>
            {hud.shunts > 0 && (
              <span className="px-1.5 py-[1px] rounded-[2px] bg-[#F51B7C]/88 font-mono-hud text-[8.5px] font-bold tracking-[0.12em] text-white tabular-nums">
                SHUNTS {hud.shunts}
              </span>
            )}
            {isExplore && (
              <span className="font-mono-hud text-[8.5px] tracking-[0.1em] text-white/68 tabular-nums">
                {hud.playerX ?? 0}, {hud.playerZ ?? 0}
              </span>
            )}
          </div>
        </div>

        {/* Frameless Floating Circular Tachometer + Slim Nitro Bar */}
        <div className="flex flex-col items-center origin-bottom-right scale-[0.86] sm:scale-[0.94] lg:scale-100">
          <TachometerGauge
            speedKmh={hud.speedKmh}
            gear={hud.gear}
            boosting={hud.boosting}
            drifting={hud.drifting}
          />

          <div className="w-[152px] -mt-2 flex flex-col gap-1 fh-text-shadow">
            <div
              className={`relative w-full h-1.5 rounded-full bg-white/20 overflow-hidden ${
                boostFull ? 'boost-full-ready ring-1 ring-[#35D9FA]' : ''
              }`}
              role="progressbar"
              aria-valuenow={boostPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Nitro boost meter"
            >
              <div
                className="az-progress-gpu absolute inset-0 bg-white/38"
                style={{ transform: `scaleX(${ghostPct / 100})` }}
              />
              <div
                className={`az-progress-gpu absolute inset-0 ${
                  hud.boosting
                    ? 'bg-gradient-to-r from-[#35D9FA] to-white'
                    : hud.drifting && hud.driftCharge >= 0.72
                      ? 'bg-[#F51B7C]'
                      : 'bg-gradient-to-r from-[#35D9FA] to-[#F2C200]'
                }`}
                style={{ transform: `scaleX(${boostPct / 100})` }}
              />
            </div>

            <div className="flex items-center justify-between text-[8.5px] font-mono-hud tracking-[0.14em]">
              <span
                className={`font-bold ${
                  hud.boosting
                    ? 'text-[#35D9FA] boost-active-pulse'
                    : hud.drifting
                      ? 'text-[#F51B7C]'
                      : hud.drafting || boostFull
                        ? 'text-[#F2C200]'
                        : 'text-white/68'
                }`}
              >
                {boostLabel}
              </span>
              <span className="text-white/88 font-bold tabular-nums">{boostPct}%</span>
            </div>

            {/* Subtle slingshot drift charge filament when drifting */}
            {hud.drifting && (
              <div className="h-[3px] w-full rounded-full bg-white/15 overflow-hidden" aria-hidden="true">
                <div
                  className={`h-full transition-[width] duration-75 ${
                    hud.driftCharge >= 0.72 ? 'bg-[#35D9FA]' : 'bg-[#F51B7C]'
                  }`}
                  style={{ width: `${Math.min(100, Math.round(hud.driftCharge * 100))}%` }}
                />
              </div>
            )}
          </div>
        </div>
      </div>
      )}

      {/* Tactile minimal translucent outline touch controls (real touch devices only) */}
      <TouchControls
        onControl={onTouchControl}
        boostPct={boostPct}
        boosting={hud.boosting}
        drifting={hud.drifting}
      />

      {/* Interactive Full-World & Interior Tactical Map Explorer (Tab or click minimap/map button) */}
      {mapOpen && circuit && (
        <div
          className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center p-3 sm:p-6 bg-[#07080A]/86"
          role="dialog"
          aria-modal="false"
          aria-label={`${activeMapMeta.name} full interior track map`}
          onClick={() => setMapOpen(false)}
        >
          <div
            className="modal-enter az-panel corner-ticks border border-[#EDE8DF]/26 w-full max-w-5xl max-h-[94dvh] overflow-y-auto p-4 sm:p-6 flex flex-col gap-3"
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
                  {activeMapMeta.lengthLabel} · {activeMapMeta.bankDeg}° MAX BANK · {activeMapMeta.elevationM}M CLIMB · POS ({hud.playerX ?? 0}, {hud.playerZ ?? 0}) · ALT {hud.altitudeM ?? 0}M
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
                  CLOSE [TAB]
                </button>
              </div>
            </div>

            {/* Layer Toggle Chips */}
            <div className="flex flex-wrap items-center gap-1.5 font-mono-hud text-[9px] tracking-[0.14em]">
              {[
                { label: 'POIS & FAST TRAVEL', active: mapShowPois, toggle: () => setMapShowPois((v) => !v) },
                { label: 'SECTOR LABELS', active: mapShowLabels, toggle: () => setMapShowLabels((v) => !v) },
                { label: 'CONTOUR RINGS', active: mapShowCraters, toggle: () => setMapShowCraters((v) => !v) },
                { label: 'BOOST PADS', active: mapShowBoosts, toggle: () => setMapShowBoosts((v) => !v) },
              ].map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  aria-pressed={chip.active}
                  onClick={chip.toggle}
                  className={`wasteland-btn px-2.5 py-1 border ${
                    chip.active
                      ? 'bg-[#F2C200]/16 border-[#F2C200] text-[#F2C200]'
                      : 'bg-[#08090C]/70 border-[#EDE8DF]/18 text-[#EDE8DF]/58 hover:text-[#EDE8DF]'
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

              {/* Named Interior & Track POI Fast-Travel Sidebar */}
              <div className="bg-[#08090C]/75 border border-[#EDE8DF]/14 p-2.5 flex flex-col gap-1.5">
                <div className="font-mono-hud text-[9.5px] font-bold tracking-[0.18em] text-[#F2C200] pb-1.5 border-b border-[#EDE8DF]/12">
                  INTERIOR &amp; TRACK POIS
                </div>
                <div className="flex flex-col gap-1 max-h-[340px] overflow-y-auto pr-0.5">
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
                        className="wasteland-btn text-left px-2.5 py-2 bg-[#111318] border border-[#EDE8DF]/12 hover:border-[#F2C200] flex flex-col gap-0.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display font-bold text-base leading-none text-[#EDE8DF] truncate">
                            {poi.label}
                          </span>
                          <span className="font-mono-hud text-[8.5px] text-[#F2C200] tabular-nums shrink-0">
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

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#EDE8DF]/14 font-mono-hud text-[9.5px] tracking-[0.14em] text-[#EDE8DF]/72">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-[#F2C200] inline-block" /> YOU
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 inline-block border border-[#08090C]" style={{ backgroundColor: activeMapMeta.accentHex }} /> BANKED BOWL
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-[#D96B27] inline-block" /> CANYON / INTERIOR
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-4 h-[3px] border-t-2 border-dashed border-[#F2C200] inline-block" /> TUNNEL
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-[#8EC5EB] inline-block" /> STRAIGHT
                </span>
              </div>
              <span className="text-[#F2C200] tabular-nums">
                {hud.speedKmh} KM/H · {hud.fps} FPS
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
