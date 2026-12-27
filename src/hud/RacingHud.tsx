import { useEffect, useMemo, useRef, useState } from 'react';
import { formatRaceTime } from '../game/raceState';
import { TRACK_MAPS, type HudSnapshot, type InputState } from '../game/types';
import type { CraterCircuit } from '../track/circuit';
import { MinimapSvg } from './MinimapSvg';
import { TouchControls } from './TouchControls';
import { TrackBlueprintSvg } from './TrackBlueprintSvg';
import { useIsTouchDevice } from './useIsTouchDevice';

interface RacingHudProps {
  hud: HudSnapshot;
  circuit: CraterCircuit | null;
  onTogglePause: () => void;
  onCycleCamera: () => void;
  onToggleMute: () => void;
  onResetTrack: () => void;
  onTouchControl: (key: keyof InputState, value: number | boolean) => void;
}

/* ── SVG Segmented Arc Tachometer (210° visor sweep) ── */

const ARC_SEGMENTS = 18;
const ARC_CX = 104;
const ARC_CY = 88;
const ARC_R_IN = 66;
const ARC_R_OUT = 78;
const ARC_START_DEG = -196;
const ARC_END_DEG = 16;

function polar(cx: number, cy: number, r: number, deg: number) {
  const rad = (deg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function segmentPath(startDeg: number, endDeg: number, rIn: number, rOut: number): string {
  const p1 = polar(ARC_CX, ARC_CY, rOut, startDeg);
  const p2 = polar(ARC_CX, ARC_CY, rOut, endDeg);
  const p3 = polar(ARC_CX, ARC_CY, rIn, endDeg);
  const p4 = polar(ARC_CX, ARC_CY, rIn, startDeg);
  return `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} A ${rOut} ${rOut} 0 0 1 ${p2.x.toFixed(1)} ${p2.y.toFixed(1)} L ${p3.x.toFixed(1)} ${p3.y.toFixed(1)} A ${rIn} ${rIn} 0 0 0 ${p4.x.toFixed(1)} ${p4.y.toFixed(1)} Z`;
}

const TACH_SEGMENTS = Array.from({ length: ARC_SEGMENTS }).map((_, i) => {
  const span = ARC_END_DEG - ARC_START_DEG;
  const step = span / ARC_SEGMENTS;
  const gap = 2.4;
  return {
    idx: i,
    d: segmentPath(ARC_START_DEG + i * step + gap * 0.5, ARC_START_DEG + (i + 1) * step - gap * 0.5, ARC_R_IN, ARC_R_OUT),
    redline: i >= 14,
    amber: i >= 11 && i < 14,
  };
});

function TachometerGauge({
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

  const activeCount = Math.round(rpmNorm * ARC_SEGMENTS);
  const needleDeg = ARC_START_DEG + rpmNorm * (ARC_END_DEG - ARC_START_DEG);
  const nInner = polar(ARC_CX, ARC_CY, 56, needleDeg);
  const nOuter = polar(ARC_CX, ARC_CY, 83, needleDeg);
  const needleColor = boosting ? '#F2C200' : rpmNorm > 0.8 ? '#C75B21' : '#EFE6D4';

  return (
    <div className="relative w-[208px] h-[112px] select-none">
      <svg viewBox="0 0 208 112" className="w-full h-full overflow-visible" aria-hidden="true">
        {/* Subtle inner baseline track */}
        <path
          d={`M ${polar(ARC_CX, ARC_CY, 60, ARC_START_DEG).x.toFixed(1)} ${polar(ARC_CX, ARC_CY, 60, ARC_START_DEG).y.toFixed(1)} A 60 60 0 0 1 ${polar(ARC_CX, ARC_CY, 60, ARC_END_DEG).x.toFixed(1)} ${polar(ARC_CX, ARC_CY, 60, ARC_END_DEG).y.toFixed(1)}`}
          fill="none"
          stroke="rgba(239,230,212,0.18)"
          strokeWidth="1.2"
        />

        {/* Segmented RPM blocks with redline heat shift to #C75B21 / #9A2E1A */}
        {TACH_SEGMENTS.map((seg) => {
          const lit = seg.idx < activeCount;
          const fill = !lit
            ? 'rgba(42, 35, 32, 0.75)'
            : boosting
              ? seg.redline
                ? '#EFE6D4'
                : '#F2C200'
              : seg.redline
                ? '#9A2E1A'
                : seg.amber
                  ? '#C75B21'
                  : '#EFE6D4';
          return <path key={seg.idx} d={seg.d} fill={fill} />;
        })}

        {/* Kinetic needle indicator sweeping smoothly along arc */}
        <line
          x1={nInner.x.toFixed(1)}
          y1={nInner.y.toFixed(1)}
          x2={nOuter.x.toFixed(1)}
          y2={nOuter.y.toFixed(1)}
          stroke={needleColor}
          strokeWidth="2.4"
          strokeLinecap="square"
        />
      </svg>

      {/* Centered Speed + Gear Readout tucked cleanly beneath arc crest */}
      <div className="absolute inset-x-0 bottom-0 flex flex-col items-center">
        <div
          className={`font-display font-black text-[3.5rem] leading-[0.86] tabular-nums hud-text-shadow ${
            boosting ? 'text-[#F2C200]' : 'text-[#EFE6D4]'
          }`}
        >
          {speedKmh}
        </div>
        <div className="mt-1 flex items-center gap-2 font-mono-hud text-[10px] tracking-[0.18em]">
          <span className="text-[#EFE6D4]/75">KM/H</span>
          <span className="w-px h-2.5 bg-[#EFE6D4]/30" />
          <span
            className={`px-1.5 py-0.5 border leading-none font-bold ${
              drifting
                ? 'border-[#C75B21] text-[#EFE6D4] bg-[#C75B21]/45'
                : boosting
                  ? 'border-[#F2C200] text-[#0D0A08] bg-[#F2C200]'
                  : 'border-[#EFE6D4]/30 text-[#F2C200] bg-[#0D0A08]/80'
            }`}
          >
            {gear === 'R' || gear === 'N' ? gear : `G${gear}`}
          </span>
        </div>
      </div>
    </div>
  );
}

/* ── Main Racing HUD ── */

export function RacingHud({
  hud,
  circuit,
  onTogglePause,
  onCycleCamera,
  onToggleMute,
  onResetTrack,
  onTouchControl,
}: RacingHudProps) {
  const isTouch = useIsTouchDevice();
  const [mapOpen, setMapOpen] = useState(false);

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
    <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-3 sm:p-5">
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

      {/* Radial nitro speed-lines hugging outer edges when boosting (wide-open windshield!) */}
      {hud.boosting && hud.speedLinesEnabled && (
        <div
          className="nitro-speed-lines pointer-events-none fixed inset-0 -z-10"
          style={{
            background:
              'repeating-conic-gradient(from 0deg at 50% 50%, rgba(239,230,212,0.5) 0deg 0.85deg, transparent 0.85deg 11deg, rgba(242,194,0,0.42) 11deg 11.6deg, transparent 11.6deg 22deg)',
            WebkitMaskImage: 'radial-gradient(ellipse at center, transparent 48%, black 92%)',
            maskImage: 'radial-gradient(ellipse at center, transparent 48%, black 92%)',
          }}
        />
      )}

      {/* World-to-screen rival diamonds with archetype tint & crisp directional pointer */}
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        {hud.rivalMarkers.map((m) => (
          <div
            key={m.id}
            className="absolute flex flex-col items-center -translate-x-1/2 -translate-y-full"
            style={{ left: `${m.sx.toFixed(1)}px`, top: `${m.sy.toFixed(1)}px` }}
          >
            <div
              className={`bg-[#0D0A08]/92 px-1.5 py-0.5 flex items-center gap-1.5 whitespace-nowrap border ${
                m.revenge ? 'border-[#C75B21] revenge-pulse' : 'border-[#EFE6D4]/28'
              }`}
            >
              <span
                className="w-2 h-2 rotate-45 shrink-0"
                style={{ backgroundColor: m.revenge ? '#F2C200' : m.color }}
              />
              <span className="font-mono-hud text-[9px] font-bold tracking-[0.1em] text-[#EFE6D4]">
                {m.revenge ? `${m.label} · REVENGE` : m.label}
              </span>
              <span className="font-mono-hud text-[9px] text-[#F2C200] tabular-nums">{m.dist}M</span>
            </div>
            <svg viewBox="0 0 12 8" className="w-2.5 h-2 mt-0.5" aria-hidden="true">
              <polygon
                points="6,7.5 1,1 11,1"
                fill={m.revenge ? '#C75B21' : m.color}
                stroke="#0D0A08"
                strokeWidth="1"
              />
            </svg>
          </div>
        ))}
      </div>

      {/* ── TOP ROW: Position / Lap / Sector (Left) & Clock / Utility Controls (Right) ── */}
      <div className="flex flex-wrap items-start justify-between gap-2 sm:gap-4">
        <div className="flex items-center gap-2.5 sm:gap-5 bg-[#0D0A08]/84 border border-[#EFE6D4]/18 px-2.5 sm:px-4 py-1 sm:py-1.5 corner-ticks-subtle">
          <div className="flex flex-col">
            <span className="text-[10px] font-mono-hud tracking-[0.22em] text-[#EFE6D4]/70 leading-none">
              POS
            </span>
            <div className="font-display font-black leading-none hud-text-shadow flex items-baseline gap-0.5 mt-0.5">
              <span className="text-4xl sm:text-5xl text-[#F2C200] tabular-nums">{hud.position}</span>
              <span className="text-xl sm:text-2xl text-[#EFE6D4]/70 tabular-nums">/{hud.totalRacers}</span>
            </div>
          </div>

          <span className="w-px h-9 bg-[#EFE6D4]/20" aria-hidden="true" />

          <div className="flex flex-col">
            <span
              className={`text-[10px] font-mono-hud tracking-[0.2em] leading-none ${
                hud.finalLap ? 'text-[#F2C200] font-bold' : 'text-[#EFE6D4]/70'
              }`}
            >
              {hud.finalLap ? 'FINAL' : 'LAP'}
            </span>
            <div className="font-display font-black leading-none hud-text-shadow flex items-baseline gap-0.5 mt-0.5">
              <span
                className={`text-4xl sm:text-5xl tabular-nums ${
                  hud.finalLap ? 'text-[#C75B21]' : 'text-[#EFE6D4]'
                }`}
              >
                {hud.lap}
              </span>
              <span className="text-xl sm:text-2xl text-[#EFE6D4]/65 tabular-nums">/{hud.totalLaps}</span>
            </div>
          </div>

          <span className="hidden md:block w-px h-9 bg-[#EFE6D4]/20" aria-hidden="true" />

          <div className="hidden md:flex flex-col max-w-[168px]">
            <span className="text-[10px] font-mono-hud tracking-[0.2em] text-[#C75B21] leading-none">
              SECTOR
            </span>
            <span className="font-display text-lg font-bold tracking-wider text-[#EFE6D4] hud-text-shadow leading-tight mt-1 truncate">
              {hud.sectionLabel}
            </span>
          </div>
        </div>

        {/* Right: FPS Counter (optional) + Race Clock + Crisp Single-Stroke Utility Buttons */}
        <div className="flex items-start gap-2.5 sm:gap-4">
          {hud.showFps && (
            <div className="flex flex-col items-end bg-[#0D0A08]/86 border border-[#F2C200]/35 px-2.5 py-1.5">
              <span className="text-[9px] font-mono-hud tracking-[0.2em] text-[#EFE6D4]/68 leading-none">
                {hud.qualityTier.toUpperCase()}
              </span>
              <div className="flex items-baseline gap-1 mt-0.5 leading-none">
                <span className="font-mono-hud text-lg font-bold text-[#F2C200] tabular-nums">
                  {hud.fps}
                </span>
                <span className="font-mono-hud text-[9px] text-[#EFE6D4]/65">FPS</span>
              </div>
            </div>
          )}
          <div className="flex flex-col items-end bg-[#0D0A08]/84 border border-[#EFE6D4]/18 px-2 sm:px-3 py-1 sm:py-1.5">
            <div className="flex items-baseline gap-1.5 sm:gap-2">
              <span className="hidden sm:inline text-[10px] font-mono-hud tracking-[0.18em] text-[#EFE6D4]/68">RACE</span>
              <span className="font-mono-hud text-sm sm:text-lg font-bold text-[#EFE6D4] tabular-nums leading-none">
                {formatRaceTime(hud.raceTime)}
              </span>
            </div>
            <div className="hidden sm:flex items-baseline gap-2 mt-1">
              <span className="text-[10px] font-mono-hud tracking-[0.18em] text-[#EFE6D4]/62">BEST</span>
              <span className="font-mono-hud text-xs font-bold text-[#F2C200] tabular-nums leading-none">
                {formatRaceTime(hud.bestLapTime)}
              </span>
            </div>
          </div>

          <div className="pointer-events-auto flex items-center gap-1.5">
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
              className={`wasteland-btn w-9 h-9 border flex items-center justify-center ${
                mapOpen
                  ? 'bg-[#F2C200] border-[#F2C200] text-[#0D0A08]'
                  : 'bg-[#0D0A08]/88 border-[#EFE6D4]/28 hover:border-[#F2C200] text-[#EFE6D4] hover:text-[#F2C200]'
              }`}
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2" aria-hidden="true">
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
              className="wasteland-btn w-9 h-9 bg-[#0D0A08]/88 border border-[#EFE6D4]/28 hover:border-[#F2C200] text-[#EFE6D4] hover:text-[#F2C200] flex items-center justify-center"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2" aria-hidden="true">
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
              className="wasteland-btn w-9 h-9 bg-[#0D0A08]/88 border border-[#EFE6D4]/28 hover:border-[#F2C200] text-[#EFE6D4] hover:text-[#F2C200] flex items-center justify-center"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2" aria-hidden="true">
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
              className="wasteland-btn w-9 h-9 bg-[#0D0A08]/88 border border-[#EFE6D4]/28 hover:border-[#F2C200] text-[#EFE6D4] hover:text-[#F2C200] flex items-center justify-center"
            >
              {hud.muted ? (
                <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-[#C75B21]" strokeWidth="2" aria-hidden="true">
                  <path d="M11 5L6 9H2v6h4l5 4V5z" />
                  <path d="M22 9l-6 6M16 9l6 6" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2" aria-hidden="true">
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
              className="wasteland-btn w-9 h-9 bg-[#0D0A08]/88 border border-[#EFE6D4]/28 hover:border-[#F2C200] text-[#EFE6D4] hover:text-[#F2C200] flex items-center justify-center"
            >
              <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
                <rect x="6" y="4" width="4" height="16" />
                <rect x="14" y="4" width="4" height="16" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* ── CENTER CONTEXTUAL ALERTS (High above windshield sightline) ── */}
      <div className="pointer-events-none fixed inset-x-0 top-20 sm:top-20 flex flex-col items-center gap-2 px-4">
        {/* Animated Countdown Slam (no eyebrow above numeral!) */}
        {countdownText && (
          <div className="flex flex-col items-center mt-4 sm:mt-6">
            <div
              key={countdownText}
              className={`countdown-slam font-display font-black leading-none hud-text-shadow tabular-nums ${
                hud.countdownValue === 0
                  ? 'text-8xl sm:text-[9rem] text-[#F2C200]'
                  : 'text-8xl sm:text-[9.5rem] text-[#EFE6D4]'
              }`}
            >
              {countdownText}
            </div>
            {hud.countdownValue > 0 && (
              <div className="mt-2 px-3 py-1 bg-[#0D0A08]/78 border border-[#EFE6D4]/22 font-mono-hud text-[11px] tracking-[0.2em] text-[#F2C200]">
                HOLD W / GAS TO LAUNCH
              </div>
            )}
          </div>
        )}

        {/* Brutalist Apollo Caution-Stripe Wrong-Way Hazard Banner */}
        {hud.wrongWay && (
          <div className="wrong-way-blink flex flex-col items-stretch border border-[#F2C200] bg-[#9A2E1A]/95 shadow-[0_10px_28px_rgba(13,10,8,0.65)]">
            <div className="apollo-hazard-oxide h-2 w-full" />
            <div className="px-5 py-1.5 flex items-center gap-2.5">
              <svg viewBox="0 0 24 24" className="w-6 h-6 text-[#F2C200] fill-none stroke-current shrink-0" strokeWidth="2.2" aria-hidden="true">
                <polygon points="12,3 22,20 2,20" />
                <path d="M12 9v5M12 17h.01" />
              </svg>
              <span className="font-display font-black text-3xl tracking-[0.12em] text-[#EFE6D4] leading-none">
                WRONG WAY · PRESS R
              </span>
            </div>
            <div className="apollo-hazard-oxide h-2 w-full" />
          </div>
        )}

        {!hud.wrongWay && hud.launchQuality === 'PERFECT' && (
          <div className="toast-enter bg-[#F2C200] text-[#0D0A08] px-4 py-1 flex items-center gap-2 font-display font-black text-2xl tracking-[0.12em]">
            <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
              <polygon points="13,2 4,14 11,14 10,22 20,10 13,10" />
            </svg>
            PERFECT LAUNCH
          </div>
        )}

        {!hud.wrongWay && hud.airborne && hud.airTime > 0.35 && (
          <div className="bg-[#0D0A08]/86 border border-[#F2C200] px-3.5 py-1 flex items-center gap-2 font-mono-hud text-xs tracking-[0.2em] text-[#F2C200] tabular-nums">
            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="2.2" aria-hidden="true">
              <path d="M12 19V5M6 11l6-6 6 6" />
            </svg>
            LOW-G AIR · {hud.airTime.toFixed(1)}S
          </div>
        )}

        {!hud.wrongWay && hud.drafting && !hud.airborne && (
          <div className="bg-[#0D0A08]/88 border border-[#F2C200]/75 px-3.5 py-0.5 flex items-center gap-1.5 font-mono-hud text-xs tracking-[0.2em] text-[#F2C200]">
            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-none stroke-current" strokeWidth="2.2" aria-hidden="true">
              <path d="M3 8h13a3 3 0 1 0-3-3M3 12h17M3 16h10a2.5 2.5 0 1 1-2.5 2.5" />
            </svg>
            DRAFTING · +NITRO
          </div>
        )}

        {/* Off-track caution chevron indicator */}
        {!hud.wrongWay && hud.offTrack && !hud.airborne && (
          <div className="flex items-center gap-2 bg-[#0D0A08]/82 border border-[#C75B21]/75 px-3 py-0.5">
            <span className="apollo-hazard-caution w-5 h-2.5 shrink-0" aria-hidden="true" />
            <span className="font-mono-hud text-[11px] font-bold tracking-[0.22em] text-[#EFE6D4]">
              LOOSE REGOLITH
            </span>
            <span className="apollo-hazard-caution w-5 h-2.5 shrink-0" aria-hidden="true" />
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

      {/* ── BOTTOM ROW (Desktop / non-touch, scales smoothly on narrow panes): Armor + Minimap & Tachometer + Nitro ── */}
      {!isTouch && (
      <div className="flex items-end justify-between gap-3 sm:gap-4">
        <div className="flex flex-col gap-2 origin-bottom-left scale-[0.8] sm:scale-[0.88] lg:scale-100">
          {/* Upgraded Armor Integrity Pip Strip + Shunt Tally */}
          <div className="flex items-center gap-2">
            <div className="obsidian-glass border border-[#EFE6D4]/22 px-2.5 py-1.5 flex items-center gap-2.5 w-fit">
              <svg
                viewBox="0 0 24 24"
                className={`w-3.5 h-3.5 fill-none stroke-current ${
                  armorCritical ? 'text-[#9A2E1A] armor-critical' : 'text-[#C75B21]'
                }`}
                strokeWidth="2.2"
                aria-hidden="true"
              >
                <path d="M12 3l8 3.5v5.5c0 5-3.4 8.5-8 10-4.6-1.5-8-5-8-10V6.5L12 3z" />
              </svg>
              <span className="font-mono-hud text-[10px] tracking-[0.18em] text-[#EFE6D4]/78">
                ARMOR
              </span>
              <div className="flex items-center gap-1" aria-label={`Armor ${armorRemaining} of 3`}>
                {[0, 1, 2].map((i) => {
                  const intact = i < armorRemaining;
                  return (
                    <span
                      key={i}
                      className={`w-6 h-2.5 border transition-colors ${
                        intact
                          ? armorCritical
                            ? 'bg-[#9A2E1A] border-[#F2C200] armor-critical'
                            : 'bg-[#C75B21] border-[#EFE6D4]/75'
                          : 'bg-[#1D1916]/85 border-[#EFE6D4]/18'
                      }`}
                    />
                  );
                })}
              </div>
            </div>

            {hud.shunts > 0 && (
              <div className="bg-[#9A2E1A]/90 border border-[#EFE6D4]/32 px-2.5 py-1.5 font-mono-hud text-[10px] font-bold tracking-[0.18em] text-[#EFE6D4] tabular-nums">
                SHUNTS {hud.shunts}
              </div>
            )}
          </div>

          <MinimapSvg
            circuit={circuit}
            racers={hud.minimapRacers}
            onExpand={() => setMapOpen((prev) => !prev)}
          />
        </div>

        {/* Kinetic SVG Arc Tachometer & Boost Gauge Pod */}
        <div className="obsidian-glass corner-ticks-subtle border border-[#EFE6D4]/25 px-3.5 pt-2 pb-3 flex flex-col items-center min-w-[238px] origin-bottom-right scale-[0.78] sm:scale-[0.86] lg:scale-100">
          <TachometerGauge
            speedKmh={hud.speedKmh}
            gear={hud.gear}
            boosting={hud.boosting}
            drifting={hud.drifting}
          />

          {/* Nitro Boost Meter with trailing ghost drain + notched scale marks */}
          <div className="w-full mt-2.5 pt-2 border-t border-[#EFE6D4]/14">
            <div className="flex items-center justify-between text-[10px] font-mono-hud tracking-[0.18em] mb-1">
              <span
                className={`font-bold ${
                  hud.boosting
                    ? 'text-[#F2C200] boost-active-pulse'
                    : hud.drifting
                      ? 'text-[#C75B21]'
                      : hud.drafting || boostFull
                        ? 'text-[#F2C200]'
                        : 'text-[#EFE6D4]/78'
                }`}
              >
                {boostLabel}
              </span>
              <span className="text-[#EFE6D4] font-bold tabular-nums">{boostPct}%</span>
            </div>

            <div
              className={`relative w-full h-3.5 bg-[#1D1916] border overflow-hidden ${
                boostFull ? 'boost-full-ready border-[#F2C200]' : 'border-[#EFE6D4]/30'
              }`}
              role="progressbar"
              aria-valuenow={boostPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Nitro boost meter"
            >
              {/* Trailing ghost drain bar */}
              <div
                className="absolute inset-y-0 left-0 bg-[#EFE6D4]/45 transition-[width] duration-200 ease-out"
                style={{ width: `${ghostPct}%` }}
              />
              {/* Live fill */}
              <div
                className={`absolute inset-y-0 left-0 transition-[width] duration-75 ${
                  hud.boosting ? 'bg-[#EFE6D4]' : hud.drifting && hud.driftCharge >= 0.72 ? 'bg-[#C75B21]' : 'bg-[#F2C200]'
                }`}
                style={{ width: `${boostPct}%` }}
              />
              {/* Quarter notch dividers */}
              <span className="absolute inset-y-0 left-1/4 w-px bg-[#0D0A08]/65 pointer-events-none" />
              <span className="absolute inset-y-0 left-1/2 w-px bg-[#0D0A08]/65 pointer-events-none" />
              <span className="absolute inset-y-0 left-3/4 w-px bg-[#0D0A08]/65 pointer-events-none" />
            </div>

            {/* Subtle slingshot drift charge filament when drifting */}
            {hud.drifting && (
              <div className="mt-1 h-1 w-full bg-[#2A2320] overflow-hidden" aria-hidden="true">
                <div
                  className={`h-full transition-[width] duration-75 ${
                    hud.driftCharge >= 0.72 ? 'bg-[#F2C200]' : 'bg-[#C75B21]'
                  }`}
                  style={{ width: `${Math.min(100, Math.round(hud.driftCharge * 100))}%` }}
                />
              </div>
            )}
          </div>
        </div>
      </div>
      )}

      {/* Compact mobile numeric speed, gear, armor & boost strip safely above touch controls (touch devices only) */}
      {isTouch && (
      <div className="fixed bottom-[132px] inset-x-3 flex items-end justify-between pointer-events-none">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-1" aria-label={`Armor ${armorRemaining} of 3`}>
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className={`w-4 h-1.5 border ${
                  i < armorRemaining
                    ? armorCritical
                      ? 'bg-[#9A2E1A] border-[#F2C200]'
                      : 'bg-[#C75B21] border-[#EFE6D4]/75'
                    : 'bg-[#1D1916]/85 border-[#EFE6D4]/20'
                }`}
              />
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <div className="obsidian-glass border border-[#EFE6D4]/26 px-2.5 py-1 flex items-baseline gap-1.5">
              <span
                className={`font-display font-black text-3xl leading-none tabular-nums ${
                  hud.boosting ? 'text-[#F2C200]' : 'text-[#EFE6D4]'
                }`}
              >
                {hud.speedKmh}
              </span>
              <span className="font-mono-hud text-[9px] text-[#EFE6D4]/75">KM/H</span>
              <span className="font-mono-hud text-[10px] font-bold text-[#F2C200]">
                {hud.gear === 'R' || hud.gear === 'N' ? hud.gear : `G${hud.gear}`}
              </span>
            </div>
            {hud.shunts > 0 && (
              <div className="bg-[#9A2E1A]/90 border border-[#EFE6D4]/30 px-1.5 py-1 font-mono-hud text-[10px] font-bold text-[#EFE6D4] tabular-nums">
                {hud.shunts} SH
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col items-end gap-1">
          {hud.drifting && hud.driftCharge >= 0.72 && (
            <span className="font-mono-hud text-[9px] font-bold tracking-[0.16em] text-[#F2C200] hud-text-shadow">
              SLINGSHOT
            </span>
          )}
          <div
            className={`relative w-32 h-3 bg-[#1D1916] border overflow-hidden ${
              boostFull ? 'border-[#F2C200] boost-full-ready' : 'border-[#F2C200]/65'
            }`}
            role="progressbar"
            aria-valuenow={boostPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Nitro boost meter"
          >
            <div
              className="absolute inset-y-0 left-0 bg-[#EFE6D4]/45 transition-[width] duration-200 ease-out"
              style={{ width: `${ghostPct}%` }}
            />
            <div
              className={`absolute inset-y-0 left-0 ${hud.boosting ? 'bg-[#EFE6D4]' : 'bg-[#F2C200]'}`}
              style={{ width: `${boostPct}%` }}
            />
          </div>
        </div>
      </div>
      )}

      {/* Tactile touch driving controls (real touch devices only) */}
      <TouchControls onControl={onTouchControl} />

      {/* Expandable Apollo Tactical Full-Map Overlay (Tab or click minimap/map button) */}
      {mapOpen && circuit && (
        <div
          className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center p-4 sm:p-8 bg-[#0D0A08]/84"
          role="dialog"
          aria-modal="false"
          aria-label={`${activeMapMeta.name} tactical track map`}
          onClick={() => setMapOpen(false)}
        >
          <div
            className="modal-enter obsidian-glass corner-ticks border border-[#EFE6D4]/32 w-full max-w-3xl p-5 sm:p-6 flex flex-col gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#EFE6D4]/18 pb-3">
              <div>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="font-display font-black text-3xl sm:text-4xl leading-none text-[#EFE6D4] tracking-wide">
                    {activeMapMeta.name}
                  </h2>
                  <span
                    className="font-mono-hud text-[9.5px] font-bold tracking-[0.14em] px-2 py-0.5 border"
                    style={{ color: activeMapMeta.accentHex, borderColor: activeMapMeta.accentHex }}
                  >
                    {activeMapMeta.biomeLabel}
                  </span>
                </div>
                <div className="font-mono-hud text-[10px] tracking-[0.16em] text-[#EFE6D4]/70 mt-1 tabular-nums">
                  {activeMapMeta.lengthLabel} · {activeMapMeta.bankDeg}° MAX BANK · {activeMapMeta.elevationM}M CLIMB · LAP {hud.lap}/{hud.totalLaps} · P{hud.position}/{hud.totalRacers}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMapOpen(false)}
                className="wasteland-btn px-3 py-1.5 bg-[#2A2320]/90 border border-[#EFE6D4]/30 hover:border-[#F2C200] text-[#EFE6D4] font-mono-hud text-[10px] tracking-[0.16em]"
              >
                CLOSE [TAB]
              </button>
            </div>

            <TrackBlueprintSvg
              circuit={circuit}
              variant="tactical"
              racers={hud.minimapRacers}
              showElevation
              showLabels
              showCraters
              showBoosts
            />

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#EFE6D4]/14 font-mono-hud text-[9.5px] tracking-[0.14em] text-[#EFE6D4]/75">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-[#F2C200] inline-block" /> YOU
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 inline-block border border-[#0D0A08]" style={{ backgroundColor: activeMapMeta.accentHex }} /> BANKED BOWL
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-[#E05232] inline-block" /> CANYON PINCH
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-0 h-0 border-l-[5px] border-l-transparent border-r-[5px] border-r-transparent border-b-[8px] border-b-[#F2C200]" /> BOOST / JUMP
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 bg-[#7CC4FA] inline-block" /> {activeMapMeta.planetLabel} STRAIGHT
                </span>
              </div>
              <span className="text-[#F2C200] tabular-nums">{hud.speedKmh} KM/H</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
