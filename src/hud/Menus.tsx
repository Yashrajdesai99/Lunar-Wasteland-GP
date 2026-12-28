import { useState } from 'react';
import { formatRaceTime } from '../game/raceState';
import {
  DIFFICULTIES,
  FRAME_BOOST_MODES,
  GRAPHICS_PRESETS,
  PLAYER_PAINTS,
  PLAYER_VEHICLES,
  QUALITY_TIERS,
  TRACK_MAPS,
  type CarFinishSettings,
  type DifficultyId,
  type DrawDistanceLevel,
  type FpsCapOption,
  type FrameBoostMode,
  type GraphicsPresetMode,
  type GraphicsSettings,
  type MapId,
  type MapRecord,
  type ParticleQualityLevel,
  type PersistedSettings,
  type PlayerPaintId,
  type PlayerVehicleId,
  type QualityTier,
  type RaceResultsSnapshot,
  type ShadowQualityLevel,
} from '../game/types';
import { VEHICLE_DISPLAY_SPECS } from '../visuals/carMaterials';
import { getPreviewCircuit } from '../track/circuit';
import { TrackBlueprintSvg } from './TrackBlueprintSvg';
import {
  CIRCUIT_ART_URL,
  CIRCUIT_SHORT_LABEL,
  TITLE_CIRCUIT_ORDER,
  getCircuitVectorLoop,
  getVehiclePiBadge,
} from './horizonUi';

/* ── Shared crisp single-stroke SVG icons ── */

function IconPlay({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
      <polygon points="6,4 20,12 6,20" />
    </svg>
  );
}

function IconGrid({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2" aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" />
      <rect x="14" y="3" width="7" height="7" />
      <rect x="3" y="14" width="7" height="7" />
      <rect x="14" y="14" width="7" height="7" />
    </svg>
  );
}

function IconClose({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2.2" aria-hidden="true">
      <path d="M5 5l14 14M19 5L5 19" />
    </svg>
  );
}

function IconHelp({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9a2.5 2.5 0 0 1 5 .4c0 1.6-2.5 2-2.5 3.6" />
      <path d="M12 17h.01" />
    </svg>
  );
}

function IconSliders({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2" aria-hidden="true">
      <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
      <rect x="14" y="4" width="4" height="4" />
      <rect x="8" y="10" width="4" height="4" />
      <rect x="16" y="16" width="4" height="4" />
    </svg>
  );
}

function IconTrophy({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2" aria-hidden="true">
      <path d="M7 4h10v6a5 5 0 0 1-10 0V4z" />
      <path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3" />
      <path d="M12 15v5M8 20h8" />
    </svg>
  );
}

function IconCheck({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2.8" aria-hidden="true">
      <path d="M4 12.5l5.5 5.5L20 6.5" />
    </svg>
  );
}

function IconRotateCcw({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  );
}

function IconHome({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2" aria-hidden="true">
      <path d="M3 11l9-7 9 7" />
      <path d="M5 10v10h14V10" />
    </svg>
  );
}

function IconOrbit360({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="1.8" aria-hidden="true">
      <ellipse cx="12" cy="12" rx="9" ry="4.2" />
      <path d="M17.2 8.7l3 1.4-2.2 2.4" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  );
}

function IconVolume({ muted, className = 'w-4 h-4' }: { muted: boolean; className?: string }) {
  return muted ? (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2" aria-hidden="true">
      <path d="M11 5L6 9H2v6h4l5 4V5z" />
      <path d="M22 9l-6 6M16 9l6 6" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2" aria-hidden="true">
      <path d="M11 5L6 9H2v6h4l5 4V5z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7" />
      <path d="M18.8 5.2a9.5 9.5 0 0 1 0 13.6" />
    </svg>
  );
}

function IconChevronLeft({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2.4" aria-hidden="true">
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}

function IconBolt({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-current`} aria-hidden="true">
      <polygon points="13,2 4,14 11,14 10,22 20,10 13,10" />
    </svg>
  );
}

function IconFlag({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2" aria-hidden="true">
      <path d="M5 3v18" />
      <path d="M5 4h13l-2.5 4.5L18 13H5" />
    </svg>
  );
}

function IconGauge({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2" aria-hidden="true">
      <path d="M4 17a9 9 0 1 1 16 0" />
      <path d="M12 13l4-4" />
    </svg>
  );
}

function IconCube3D({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2" aria-hidden="true">
      <polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5" />
      <path d="M12 12l8-4.5M12 12L4 7.5M12 12v9" />
    </svg>
  );
}

function IconMap({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2" aria-hidden="true">
      <polygon points="3,6 9,3 15,6 21,3 21,18 15,21 9,18 3,21" />
      <line x1="9" y1="3" x2="9" y2="18" />
      <line x1="15" y1="6" x2="15" y2="21" />
    </svg>
  );
}

function IconAlertTriangle({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2.2" aria-hidden="true">
      <polygon points="12,3 22,20 2,20" />
      <path d="M12 9v5M12 17h.01" />
    </svg>
  );
}

/* ── Razor-sharp brutalist Apollo-stencil wordmark ── */

function TitleLogoSvg() {
  return (
    <div className="flex flex-col items-start select-none" aria-label="APEX ZERO GP">
      <div className="az-title-eyebrow flex items-center gap-1.5 mb-1.5 whitespace-nowrap">
        <span className="px-2 py-0.5 bg-[#F2C200] text-[#08090C] font-mono-hud text-[8.5px] font-bold tracking-[0.18em]">
          APEX DIVISION
        </span>
        <span className="hidden sm:inline px-2 py-0.5 bg-[#0E1014]/90 border border-[#EDE8DF]/25 text-[#EDE8DF]/85 font-mono-hud text-[8.5px] font-semibold tracking-[0.14em]">
          5 WORLDS · {TRACK_MAPS.length} CIRCUITS
        </span>
      </div>
      <div className="az-title-wordmark font-display font-black text-[clamp(2.5rem,5.4vw,4.5rem)] leading-[0.84] tracking-[0.025em] text-[#EDE8DF] drop-shadow-[0_6px_24px_rgba(0,0,0,0.85)] whitespace-nowrap">
        APEX <span className="text-[#F2C200]">ZERO</span>{' '}
        <span className="text-[#D96B27] font-extrabold text-[0.72em] tracking-[0.06em]">GP</span>
      </div>
      <div className="az-title-logo-sub hidden lg:flex mt-1.5 items-center gap-2">
        <span className="h-[2.5px] w-14 bg-[#F2C200]" />
        <span className="h-[2.5px] w-7 bg-[#D96B27]" />
        <span className="font-mono-hud text-[9.5px] tracking-[0.22em] text-[#EDE8DF]/76 font-medium ml-1">
          ORBITAL &amp; WASTELAND GRAND PRIX
        </span>
      </div>
    </div>
  );
}

function IconWrench({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
    </svg>
  );
}

function IconCompass({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="1.9" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" />
      <polygon points="16.2,7.8 14,14 7.8,16.2 10,10" fill="currentColor" stroke="none" />
    </svg>
  );
}

function IconVersusCars({ className = 'w-6 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 20" className={`${className} fill-current`} aria-hidden="true">
      <path d="M4.5 9L6 5.5A1.5 1.5 0 0 1 7.4 4.5h6.2a1.5 1.5 0 0 1 1.4 1L16.5 9h1a1 1 0 0 1 1 1v4a.8.8 0 0 1-.8.8h-.9a1.6 1.6 0 0 1-3.1 0H7.3a1.6 1.6 0 0 1-3.1 0h-.9A.8.8 0 0 1 2.5 14v-4a1 1 0 0 1 1-1h1zm2.2-2.6L5.8 9h9.4l-.9-2.6H6.7z" opacity="0.65" transform="translate(8,-2)" />
      <path d="M4.5 9L6 5.5A1.5 1.5 0 0 1 7.4 4.5h6.2a1.5 1.5 0 0 1 1.4 1L16.5 9h1a1 1 0 0 1 1 1v4a.8.8 0 0 1-.8.8h-.9a1.6 1.6 0 0 1-3.1 0H7.3a1.6 1.6 0 0 1-3.1 0h-.9A.8.8 0 0 1 2.5 14v-4a1 1 0 0 1 1-1h1zm2.2-2.6L5.8 9h9.4l-.9-2.6H6.7z" transform="translate(0,2)" />
    </svg>
  );
}

function IconStar({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-current`} aria-hidden="true">
      <polygon points="12,2.5 14.9,8.7 21.7,9.5 16.6,14.1 18,20.9 12,17.4 6,20.9 7.4,14.1 2.3,9.5 9.1,8.7" />
    </svg>
  );
}

function WhiteVectorTrack({
  mapId,
  className = 'w-full h-full',
  strokeWidth = 3.2,
  showArrow = false,
}: {
  mapId: MapId;
  className?: string;
  strokeWidth?: number;
  showArrow?: boolean;
}) {
  const loop = getCircuitVectorLoop(mapId);
  return (
    <svg viewBox="0 0 120 84" className={className} aria-hidden="true">
      <path
        d={loop.d}
        fill="none"
        stroke="rgba(0,0,0,0.45)"
        strokeWidth={strokeWidth + 2.4}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path
        d={loop.d}
        fill="none"
        stroke="#FFFFFF"
        strokeWidth={strokeWidth}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {showArrow && (
        <g transform={`translate(${loop.startX.toFixed(1)},${loop.startY.toFixed(1)}) rotate(${loop.arrowAngleDeg.toFixed(1)})`}>
          <polygon points="6,0 -4,-4.5 -1.8,0 -4,4.5" fill="#FFFFFF" stroke="rgba(0,0,0,0.5)" strokeWidth="0.9" />
        </g>
      )}
    </svg>
  );
}

/* ── Title Screen Overlay (Forza Horizon-inspired motorsport hub) ── */

interface TitleOverlayProps {
  mapId: MapId;
  vehicle?: PlayerVehicleId;
  credits?: number;
  driverLevel?: number;
  frameBoost?: FrameBoostMode;
  onSelectMap: (id: MapId) => void;
  onCycleFrameBoost?: () => void;
  onOpenSelect: (initialTab?: 'circuit' | 'garage') => void;
  onQuickRace: () => void;
  onExploreMap?: () => void;
  onOpenMultiplayer?: () => void;
  onOpenHowTo: () => void;
  onOpenSettings: () => void;
  bestRaceTime: number | null;
}

const FRAME_BOOST_SHORT: Record<FrameBoostMode, string> = {
  off: 'OFF',
  balanced: 'BAL',
  turbo: 'TURBO',
  max: 'MAX',
};

export function TitleOverlay({
  mapId,
  vehicle = 'war_rig',
  credits = 50000,
  driverLevel = 1,
  frameBoost = 'off',
  onSelectMap,
  onCycleFrameBoost,
  onOpenSelect,
  onQuickRace,
  onExploreMap,
  onOpenMultiplayer,
  onOpenHowTo,
  onOpenSettings,
  bestRaceTime,
}: TitleOverlayProps) {
  const activeMap = TRACK_MAPS.find((m) => m.id === mapId) ?? TRACK_MAPS[0];
  const activeLabel = CIRCUIT_SHORT_LABEL[activeMap.id] ?? activeMap.shortName;
  const pi = getVehiclePiBadge(vehicle);
  const orderedMaps = TITLE_CIRCUIT_ORDER.map(
    (id) => TRACK_MAPS.find((m) => m.id === id) ?? TRACK_MAPS[0]
  );

  return (
    <div className="az-title-shell pointer-events-none fixed inset-0 z-20 flex flex-col justify-between px-4 sm:px-7 md:px-10 py-3.5 sm:py-5 overflow-y-auto select-none">
      {/* Subtle directional warm scrim on left only — keeps right 50% hero car bright & unobstructed! */}
      <div
        className="pointer-events-none fixed inset-y-0 left-0 w-[68%] -z-10"
        style={{
          background:
            'linear-gradient(90deg, rgba(14,11,9,0.72) 0%, rgba(16,13,11,0.48) 54%, rgba(16,13,11,0) 100%)',
        }}
      />
      <div
        className="pointer-events-none fixed inset-x-0 top-0 h-28 -z-10"
        style={{
          background: 'linear-gradient(180deg, rgba(8,8,10,0.72) 0%, rgba(8,8,10,0.28) 55%, rgba(8,8,10,0) 100%)',
        }}
      />
      <div
        className="pointer-events-none fixed inset-x-0 bottom-0 h-28 -z-10"
        style={{
          background: 'linear-gradient(0deg, rgba(8,8,10,0.72) 0%, rgba(8,8,10,0) 100%)',
        }}
      />

      {/* TOP NAV BAR: LB | CAMPAIGN · GARAGE · EXPLORE · ONLINE · SETTINGS | RB  +  CR / LV */}
      <header className="hz-enter-nav flex items-start justify-between gap-4">
        <nav
          aria-label="Primary menu"
          className="pointer-events-auto flex items-center gap-3 sm:gap-5 pt-0.5 pb-2 whitespace-nowrap overflow-x-auto az-mobile-scroll"
        >
          <span className="hz-bumper hidden sm:inline-flex" aria-hidden="true">LB</span>
          <button
            type="button"
            data-active="true"
            className="hz-nav-tab font-mono-hud text-[12px] sm:text-[13px] font-semibold tracking-[0.09em] text-white"
          >
            CAMPAIGN
          </button>
          <button
            type="button"
            onClick={() => onOpenSelect('garage')}
            className="hz-nav-tab font-mono-hud text-[12px] sm:text-[13px] font-medium tracking-[0.09em] text-white/74 hover:text-white"
          >
            GARAGE
          </button>
          {onExploreMap && (
            <button
              type="button"
              onClick={onExploreMap}
              className="hz-nav-tab font-mono-hud text-[12px] sm:text-[13px] font-medium tracking-[0.09em] text-white/74 hover:text-white"
            >
              EXPLORE
            </button>
          )}
          {onOpenMultiplayer && (
            <button
              type="button"
              onClick={onOpenMultiplayer}
              className="hz-nav-tab font-mono-hud text-[12px] sm:text-[13px] font-medium tracking-[0.09em] text-white/74 hover:text-white"
            >
              ONLINE
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSettings}
            className="hz-nav-tab font-mono-hud text-[12px] sm:text-[13px] font-medium tracking-[0.09em] text-white/74 hover:text-white"
          >
            SETTINGS
          </button>
          <span className="hz-bumper hidden sm:inline-flex" aria-hidden="true">RB</span>
        </nav>

        <div className="az-title-utils pointer-events-auto flex flex-col items-end gap-1.5 shrink-0">
          <div className="flex items-center gap-2.5 text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.8)] font-mono-hud text-[13px] sm:text-[14px] font-bold tracking-[0.04em] tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-white text-[#121316] text-[9px] font-black tracking-tight">
                CR
              </span>
              {credits.toLocaleString()}
            </span>
            <span className="text-white/40 text-xs">•</span>
            <span className="inline-flex items-center gap-1">
              <IconStar className="w-3.5 h-3.5 text-white" />
              LV {driverLevel}
            </span>
          </div>
          <div className="flex items-center gap-2.5 text-[10px] font-mono-hud font-semibold tracking-[0.11em] text-white/94 bg-black/48 border border-white/14 px-2.5 py-1 rounded-[4px] shadow-md">
            {onCycleFrameBoost && (
              <button
                type="button"
                onClick={onCycleFrameBoost}
                aria-label="Cycle Frame Booster mode"
                title="Boost FPS [F]"
                className={`hidden md:inline-flex items-center gap-1 hover:text-white ${
                  frameBoost !== 'off' ? 'text-[#6EE7A8]' : 'text-white/86'
                }`}
              >
                <IconBolt className="w-3 h-3" />
                {FRAME_BOOST_SHORT[frameBoost]}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenHowTo}
              className="inline-flex items-center gap-1.5 hover:text-white"
            >
              <span className="hz-btn-glyph border border-[#E8C536] text-[#E8C536] bg-black/55">Y</span>
              <span className="hidden sm:inline">CONTROLS</span>
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 hover:text-white"
            >
              <span className="hz-btn-glyph border border-[#4EA8FF] text-[#4EA8FF] bg-black/55">X</span>
              <span className="hidden sm:inline">SETTINGS</span>
            </button>
          </div>
        </div>
      </header>

      {/* LEFT-HALF HERO STACK: Eyebrow -> Italic Wordmark -> Featured Event Card -> 3 Action Tiles -> 7 Circuit Cards */}
      <div className="az-title-content pointer-events-auto w-full max-w-[560px] flex flex-col justify-center my-auto py-2">
        {/* Eyebrow */}
        <div className="hz-enter-hero az-title-eyebrow flex items-center gap-2.5 mb-1">
          <span className="px-2 py-0.5 bg-[#E85A24] text-white font-mono-hud text-[9.5px] font-bold tracking-[0.14em] rounded-[2px] shadow-sm">
            APEX DIVISION
          </span>
          <span className="font-mono-hud text-[10.5px] font-medium tracking-[0.14em] text-white/86 drop-shadow-[0_1px_6px_rgba(0,0,0,0.8)]">
            5 WORLDS · {TRACK_MAPS.length} CIRCUITS
          </span>
          {bestRaceTime !== null && (
            <span className="hidden sm:inline-flex items-center gap-1 text-[#F2C200] font-mono-hud text-[9.5px] font-bold tracking-[0.1em] tabular-nums ml-auto">
              <IconTrophy className="w-3 h-3" />
              {formatRaceTime(bestRaceTime)}
            </span>
          )}
        </div>

        {/* Iconic Slanted Italic Motorsport Title */}
        <h1 className="hz-enter-hero az-title-wordmark font-display italic font-black text-[clamp(2.85rem,5.8vw,4.7rem)] leading-[0.86] tracking-[0.015em] text-white drop-shadow-[0_6px_22px_rgba(0,0,0,0.72)] mb-3 sm:mb-4 whitespace-nowrap">
          APEX ZERO GP
        </h1>

        {/* Featured Split Hero Event Card */}
        <div className="hz-enter-card hz-card flex w-full rounded-[6px] overflow-hidden h-[148px] sm:h-[168px]">
          {/* Left: Photorealistic biome artwork */}
          <div className="relative w-[47%] h-full shrink-0 overflow-hidden bg-[#161311]">
            <img
              key={activeMap.id}
              src={CIRCUIT_ART_URL[activeMap.id]}
              alt={activeMap.name}
              className="hz-hero-swap w-full h-full object-cover"
              loading="eager"
            />
            <div
              className="pointer-events-none absolute inset-y-0 right-0 w-10"
              style={{
                background: 'linear-gradient(90deg, rgba(20,18,17,0) 0%, rgba(20,18,17,0.45) 100%)',
              }}
            />
          </div>

          {/* Right: Event info + exact white SVG circuit outline + vibrant orange Start bar */}
          <div className="w-[53%] h-full flex flex-col justify-between">
            <div key={activeMap.id} className="hz-hero-swap flex-1 flex flex-col justify-between px-3.5 sm:px-4 pt-3 pb-2 min-h-0">
              <div className="flex items-start justify-between gap-2 min-h-0">
                <div className="min-w-0">
                  <div className="font-display font-black uppercase text-[1.4rem] sm:text-[1.68rem] leading-[0.9] tracking-[0.02em] text-white">
                    RACE
                    <br />
                    {activeLabel}
                  </div>
                </div>
                <div className="w-[74px] sm:w-[98px] h-[52px] sm:h-[68px] shrink-0 -mr-1 -mt-0.5">
                  <WhiteVectorTrack mapId={activeMap.id} strokeWidth={3.6} showArrow />
                </div>
              </div>
              <div className="font-mono-hud text-[8.5px] sm:text-[9.5px] tracking-[0.06em] text-white/76 tabular-nums whitespace-nowrap overflow-hidden text-ellipsis">
                {activeMap.lengthLabel} · {activeMap.bankDeg}° BANK · {activeMap.elevationM}M CLIMB
              </div>
            </div>

            <button
              type="button"
              data-start="true"
              onClick={onQuickRace}
              className="hz-cta-orange w-full py-2 sm:py-2.5 px-3.5 sm:px-4 bg-[#E85A24] hover:bg-[#F36B36] text-white flex items-center gap-2 font-mono-hud text-[11px] sm:text-[11.5px] font-bold tracking-[0.12em] shrink-0"
            >
              <span className="hz-btn-glyph bg-white/18 border border-white/85 text-white">A</span>
              <span>START EVENT</span>
            </button>
          </div>
        </div>

        {/* 3-Tile Action Row: Solid White GARAGE + Dark Glass EXPLORE + Dark Glass 1V1 / 1V6 */}
        <div className="hz-enter-tiles az-title-ctas grid grid-cols-3 gap-2 sm:gap-2.5 mt-2.5 sm:mt-3">
          <button
            type="button"
            onClick={() => onOpenSelect('garage')}
            className="hz-tile-white rounded-[6px] p-3 sm:p-3.5 h-[82px] sm:h-[96px] flex flex-col justify-between text-left"
          >
            <div className="flex items-start justify-between gap-1">
              <span className="font-display font-black text-[1.25rem] sm:text-[1.42rem] leading-none tracking-[0.025em]">
                GARAGE
              </span>
              <IconWrench className="w-4 h-4 sm:w-[19px] sm:h-[19px] opacity-85 shrink-0" />
            </div>
            <span className="font-mono-hud text-[8.5px] sm:text-[9.5px] font-semibold tracking-[0.08em] text-[#141518]/78 whitespace-nowrap">
              TUNE &amp; UPGRADE
            </span>
          </button>

          <button
            type="button"
            onClick={() => onExploreMap?.()}
            className="hz-tile-dark rounded-[6px] p-3 sm:p-3.5 h-[82px] sm:h-[96px] flex flex-col justify-between text-left text-white"
          >
            <div className="flex items-start justify-between gap-1">
              <span className="font-display font-black text-[1.25rem] sm:text-[1.42rem] leading-none tracking-[0.025em]">
                EXPLORE
              </span>
              <IconCompass className="w-4 h-4 sm:w-[20px] sm:h-[20px] text-white/90 shrink-0" />
            </div>
            <span className="font-mono-hud text-[8.5px] sm:text-[9.5px] font-medium tracking-[0.08em] text-white/70 whitespace-nowrap">
              FREE ROAM
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenMultiplayer?.()}
            className="hz-tile-dark rounded-[6px] p-3 sm:p-3.5 h-[82px] sm:h-[96px] flex flex-col justify-between text-left text-white"
          >
            <div className="flex items-start justify-between gap-1">
              <span className="font-display font-black text-[1.18rem] sm:text-[1.36rem] leading-none tracking-[0.02em] whitespace-nowrap">
                1V1 / 1V6
              </span>
              <IconVersusCars className="w-5 h-4 sm:w-[24px] sm:h-[18px] text-white/92 shrink-0" />
            </div>
            <span className="font-mono-hud text-[8.5px] sm:text-[9.5px] font-medium tracking-[0.08em] text-white/70 whitespace-nowrap">
              ONLINE VERSUS
            </span>
          </button>
        </div>

        {/* 7-Circuit Compact Square Thumbnail Strip */}
        <div
          className="hz-enter-strip az-title-strip grid grid-cols-7 gap-1.5 sm:gap-2 mt-2.5 sm:mt-3"
          role="group"
          aria-label="Select track map"
        >
          {orderedMaps.map((m) => {
            const active = m.id === activeMap.id;
            const label = CIRCUIT_SHORT_LABEL[m.id] ?? m.shortName;
            return (
              <button
                key={m.id}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectMap(m.id)}
                className={`hz-track-card group relative rounded-[4px] overflow-hidden flex flex-col ${
                  active
                    ? 'hz-track-active -translate-y-0.5 z-10'
                    : 'border border-white/24 hover:border-white/75 hover:-translate-y-0.5'
                }`}
              >
                <div
                  className={`w-full px-1 py-0.5 text-left font-mono-hud text-[7px] sm:text-[8px] font-extrabold tracking-[0.04em] truncate ${
                    active ? 'bg-white text-[#121316]' : 'bg-[#1A1816]/88 text-white/92'
                  }`}
                >
                  {label}
                </div>
                <div className="relative w-full aspect-[1.05/1] bg-[#141210] overflow-hidden">
                  <img
                    src={CIRCUIT_ART_URL[m.id]}
                    alt=""
                    aria-hidden="true"
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-black/24" />
                  <div className="absolute inset-1 flex items-center justify-center">
                    <WhiteVectorTrack mapId={m.id} strokeWidth={4.2} />
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* BOTTOM BAR: Xbox-style Shortcut Legend + Slanted PI Class Rating Badge */}
      <footer className="hz-enter-strip flex items-end justify-between gap-4 pt-1">
        <div className="pointer-events-auto flex flex-wrap items-center gap-3 sm:gap-4 text-[10px] sm:text-[10.5px] font-mono-hud font-semibold tracking-[0.11em] text-white/88 drop-shadow-[0_1px_6px_rgba(0,0,0,0.9)]">
          <button type="button" onClick={onQuickRace} className="inline-flex items-center gap-1.5 hover:text-white">
            <span className="hz-btn-glyph border border-[#4CD964] text-[#4CD964] bg-black/45">A</span>
            SELECT
          </button>
          <button type="button" onClick={() => onOpenSelect('circuit')} className="inline-flex items-center gap-1.5 hover:text-white">
            <span className="hz-btn-glyph border border-[#FF5E57] text-[#FF5E57] bg-black/45">B</span>
            CIRCUITS
          </button>
          <button type="button" onClick={() => onOpenSelect('garage')} className="inline-flex items-center gap-1.5 hover:text-white">
            <span className="hz-btn-glyph border border-[#4EA8FF] text-[#4EA8FF] bg-black/45">X</span>
            CHANGE CAR
          </button>
          <button type="button" onClick={onOpenHowTo} className="inline-flex items-center gap-1.5 hover:text-white">
            <span className="hz-btn-glyph border border-[#E8C536] text-[#E8C536] bg-black/45">Y</span>
            CONTROLS
          </button>
        </div>

        {/* Slanted Forza-style Car Class / PI Badge */}
        <div
          className="hz-pi-badge inline-flex items-stretch overflow-hidden rounded-[2px] border border-white/65 shrink-0"
          aria-label={`Vehicle rating ${pi.tier} ${pi.score}`}
        >
          <span
            className="px-2.5 sm:px-3 py-1 font-display font-black italic text-xl sm:text-2xl leading-none text-white flex items-center"
            style={{ backgroundColor: pi.tierBg }}
          >
            {pi.tier}
          </span>
          <span className="px-2.5 sm:px-3.5 py-1 bg-[#F4F3EE] font-display font-black text-xl sm:text-2xl leading-none text-[#141518] tabular-nums flex items-center">
            {pi.score}
          </span>
        </div>
      </footer>
    </div>
  );
}

/* ── Live 3D Garage Select Loadout Rail (Right Desktop / Bottom Mobile) ── */

interface SelectOverlayProps {
  mapId: MapId;
  bestRecordsByMap?: Partial<Record<MapId, MapRecord>>;
  initialTab?: 'circuit' | 'garage';
  difficulty: DifficultyId;
  paint: PlayerPaintId;
  vehicle?: PlayerVehicleId;
  carFinish?: CarFinishSettings;
  onSelectMap: (id: MapId) => void;
  onSelectDifficulty: (id: DifficultyId) => void;
  onSelectPaint: (id: PlayerPaintId) => void;
  onSelectVehicle?: (id: PlayerVehicleId) => void;
  onChangeCarFinish?: (partial: Partial<CarFinishSettings>) => void;
  vehicleLoading?: boolean;
  vehicleProgress?: number;
  vehicleError?: string | null;
  onLaunch: () => void;
  onExplore?: () => void;
  onBack: () => void;
}

const DIFFICULTY_LEVELS: Record<DifficultyId, number> = {
  rookie: 1,
  pro: 2,
  warlord: 3,
};

export function SelectOverlay({
  mapId,
  bestRecordsByMap = {},
  initialTab = 'circuit',
  difficulty,
  paint,
  vehicle = 'war_rig',
  carFinish = { rustLevel: 0.62, mudLevel: 0.78, glossLevel: 0.86 },
  onSelectMap,
  onSelectDifficulty,
  onSelectPaint,
  onSelectVehicle,
  onChangeCarFinish,
  vehicleLoading = false,
  vehicleProgress = 0,
  vehicleError = null,
  onLaunch,
  onExplore,
  onBack,
}: SelectOverlayProps) {
  const [railTab, setRailTab] = useState<'circuit' | 'garage'>(initialTab);
  const activeMap = TRACK_MAPS.find((m) => m.id === mapId) ?? TRACK_MAPS[0];
  const activeMapCircuit = getPreviewCircuit(activeMap.id);
  const activeMapRecord = bestRecordsByMap[activeMap.id];
  const glbVehicles = PLAYER_VEHICLES.filter((v) => (v.category ? v.category === 'garage' : v.source === 'glb' && !v.tintable));
  const proceduralVehicles = PLAYER_VEHICLES.filter((v) => (v.category ? v.category === 'wasteland' : v.source === 'procedural' || v.tintable));
  const activeVehicle = PLAYER_VEHICLES.find((v) => v.id === vehicle) ?? PLAYER_VEHICLES[0];
  const vehicleSpecs = VEHICLE_DISPLAY_SPECS[activeVehicle.id] ?? VEHICLE_DISPLAY_SPECS.war_rig;
  const isGlb = activeVehicle.source === 'glb' && !activeVehicle.tintable;
  const clampedProgress = Math.max(0, Math.min(100, Math.round(vehicleProgress)));
  void isGlb;

  return (
    <div className="az-select-shell pointer-events-none fixed inset-0 z-20 flex flex-col sm:flex-row sm:items-center sm:justify-end justify-end p-3 sm:p-4 md:p-5">
      {/* Gentle narrow edge fade so hero car & reflections dominate the showroom */}
      <div
        className="pointer-events-none hidden sm:block fixed inset-y-0 right-0 w-[34%] -z-10"
        style={{
          background:
            'linear-gradient(270deg, rgba(6,8,11,0.70) 0%, rgba(6,8,11,0.22) 65%, rgba(6,8,11,0) 100%)',
        }}
      />

      {/* Top-Left Floating Showroom Hero Spec Plaque (visible on 640px+ including split-pane!) */}
      <div className="az-hero-plaque hidden sm:flex flex-col gap-1.5 md:gap-2 pointer-events-none fixed top-4 left-4 md:top-6 md:left-6 w-[216px] md:w-[256px] p-3 md:p-3.5 rounded-[4px]">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono-hud text-[9px] font-bold tracking-[0.2em] text-[#F2C200]">
            {vehicleSpecs.classLabel}
          </span>
          <span className="font-mono-hud text-[9px] text-[#EDE8DF]/60 tabular-nums">
            #{activeVehicle.number}
          </span>
        </div>
        <h2 className="font-display font-black text-3xl leading-[0.88] tracking-wide text-[#EDE8DF] truncate">
          {activeVehicle.label}
        </h2>
        <div className="space-y-1.5 pt-1 border-t border-white/10">
          {([
            { label: 'TOP SPD', val: vehicleSpecs.topSpeed, color: '#F2C200' },
            { label: 'TORQUE', val: vehicleSpecs.torque, color: '#D96B27' },
            { label: 'ARMOR', val: vehicleSpecs.armor, color: '#62D2D0' },
          ] as const).map((st) => (
            <div key={st.label} className="flex items-center gap-2 font-mono-hud text-[8.5px]">
              <span className="w-12 text-[#EDE8DF]/62 tracking-[0.12em]">{st.label}</span>
              <div className="flex-1 h-[3px] bg-white/12 overflow-hidden">
                <div
                  className="az-spec-bar h-full"
                  style={{ width: `${st.val}%`, backgroundColor: st.color }}
                />
              </div>
              <span className="w-6 text-right text-[#EDE8DF]/88 tabular-nums">{st.val}</span>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-1.5 pt-1.5 border-t border-white/10 font-mono-hud text-[8px] tracking-[0.1em] text-[#EDE8DF]/76 tabular-nums">
          <span className="px-1.5 py-0.5 bg-[#C75B21]/28 border border-[#C75B21]/55">
            RUST {Math.round(carFinish.rustLevel * 100)}%
          </span>
          <span className="px-1.5 py-0.5 bg-[#8B6D4E]/28 border border-[#A6845E]/55">
            MUD {Math.round(carFinish.mudLevel * 100)}%
          </span>
          <span className="px-1.5 py-0.5 bg-[#62D2D0]/20 border border-[#62D2D0]/50 text-[#9FEBE8]">
            GLOSS {Math.round(carFinish.glossLevel * 100)}%
          </span>
        </div>
      </div>

      {/* Interactive 360° orbit hint positioned safely away from the rail */}
      <div className="az-select-hint pointer-events-none fixed top-4 left-4 sm:top-auto sm:bottom-5 sm:left-4 md:bottom-6 md:left-6 flex items-center gap-2 px-2.5 py-1.5 rounded-[3px] az-dock-chip">
        <span className="orbit-hint-drift text-[#F2C200] flex items-center">
          <IconOrbit360 className="w-4 h-4" />
        </span>
        <span className="font-mono-hud text-[10px] tracking-[0.14em] text-[#EFE6D4]/92">
          DRAG TO ORBIT
          <span className="hidden md:inline text-[#EFE6D4]/62"> · SCROLL ZOOM</span>
        </span>
      </div>

      {/* Floating Obsidian-Glass Loadout Rail (right-side from 640px+ so car stays wide open!) */}
      <aside
        aria-label="Garage grid setup"
        className="az-select-rail pointer-events-auto obsidian-glass corner-ticks border border-[#EFE6D4]/28 w-full sm:w-[304px] md:w-[348px] lg:w-[404px] p-3 sm:p-3.5 md:p-4 pr-3.5 flex flex-col gap-2.5 max-h-[58dvh] sm:max-h-[calc(100dvh-1.75rem)] overflow-y-auto overflow-x-hidden"
      >
        {/* Rail heading */}
        <div className="shrink-0 border-b border-[#EFE6D4]/18 pb-2 flex items-end justify-between gap-2">
          <div className="min-w-0">
            <h1 className="font-display font-black text-4xl text-[#EFE6D4] leading-none tracking-wide">
              GRID SETUP
            </h1>
            <p className="font-mono-hud text-[10px] tracking-[0.15em] text-[#EFE6D4]/75 mt-1 truncate">
              {activeMap.shortName} · {activeVehicle.shortLabel} · {DIFFICULTIES[difficulty].label}
            </p>
          </div>
          <span
            className="font-mono-hud text-[9.5px] tracking-[0.18em] border px-2 py-0.5 tabular-nums shrink-0 font-bold"
            style={{ color: activeMap.accentHex, borderColor: activeMap.accentHex }}
          >
            {activeMap.lengthLabel}
          </span>
        </div>

        {/* Crisp Tab Switcher: CIRCUIT | GARAGE (shrink-0 prevents squishing over VEHICLE!) */}
        <div className="shrink-0 grid grid-cols-2 gap-1.5" role="tablist" aria-label="Grid setup tabs">
          <button
            type="button"
            role="tab"
            aria-selected={railTab === 'circuit'}
            onClick={() => setRailTab('circuit')}
            className={`wasteland-btn min-h-[38px] py-2 px-2.5 border flex items-center justify-center gap-1.5 font-display font-black text-base lg:text-lg tracking-[0.1em] leading-none whitespace-nowrap ${
              railTab === 'circuit'
                ? 'bg-[#2A2320] border-[#F2C200] text-[#F2C200]'
                : 'bg-[#0D0A08]/88 border-[#EFE6D4]/22 text-[#EFE6D4]/76 hover:border-[#EFE6D4]/55 hover:text-[#EFE6D4]'
            }`}
          >
            <IconMap className="w-3.5 h-3.5 shrink-0" />
            CIRCUIT ({TRACK_MAPS.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={railTab === 'garage'}
            onClick={() => setRailTab('garage')}
            className={`wasteland-btn min-h-[38px] py-2 px-2.5 border flex items-center justify-center gap-1.5 font-display font-black text-base lg:text-lg tracking-[0.1em] leading-none whitespace-nowrap ${
              railTab === 'garage'
                ? 'bg-[#2A2320] border-[#F2C200] text-[#F2C200]'
                : 'bg-[#0D0A08]/88 border-[#EFE6D4]/22 text-[#EFE6D4]/76 hover:border-[#EFE6D4]/55 hover:text-[#EFE6D4]'
            }`}
          >
            <IconCube3D className="w-3.5 h-3.5 shrink-0" />
            GARAGE (#{activeVehicle.number})
          </button>
        </div>

        {railTab === 'circuit' ? (
          <div className="flex flex-col gap-3">
            {/* 6 World / Circuit Selector Cards (3 Lunar + Mars + Europa + MDX Canyon) */}
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Choose circuit map">
              {TRACK_MAPS.map((m) => {
                const active = m.id === activeMap.id;
                const rec = bestRecordsByMap[m.id];
                const isAlien = m.environment !== 'lunar';
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSelectMap(m.id)}
                    className={`wasteland-btn text-left p-2 border flex flex-col gap-1 ${
                      active
                        ? 'bg-[#2A2320] border-[#F2C200] shadow-[0_0_0_1px_rgba(242,194,0,0.4)]'
                        : isAlien
                          ? 'bg-[#16110F]/85 border-[#EFE6D4]/32 hover:border-[#F2C200]/70'
                          : 'bg-[#0D0A08]/80 border-[#EFE6D4]/20 hover:border-[#EFE6D4]/55'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className="font-mono-hud text-[7.5px] font-bold tracking-[0.12em] px-1 border leading-tight"
                        style={{ color: m.accentHex, borderColor: m.accentHex }}
                      >
                        {m.planetLabel}
                      </span>
                      <span className="font-mono-hud text-[7.5px] text-[#EFE6D4]/55 tabular-nums">
                        {m.bankDeg}°
                      </span>
                    </div>
                    <TrackBlueprintSvg
                      circuit={getPreviewCircuit(m.id)}
                      variant="thumb"
                      showCraters={false}
                      showBoosts={false}
                    />
                    <div>
                      <div className="font-display font-black text-base leading-none tracking-[0.06em] text-[#EFE6D4] truncate">
                        {m.shortName}
                      </div>
                      <div className="font-mono-hud text-[8px] tracking-[0.08em] text-[#EFE6D4]/60 tabular-nums truncate mt-0.5">
                        {rec?.raceTime ? formatRaceTime(rec.raceTime) : m.lengthLabel}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Active Circuit Live Blueprint + Elevation Profile Card */}
            <div className="bg-[#0D0A08]/78 border border-[#EFE6D4]/22 p-3 flex flex-col gap-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="font-display font-black text-2xl leading-none text-[#EFE6D4] tracking-wide truncate">
                      {activeMap.name}
                    </h2>
                    <span
                      className="font-mono-hud text-[8.5px] font-bold tracking-[0.12em] px-1.5 py-0.5 border shrink-0"
                      style={{ color: activeMap.accentHex, borderColor: activeMap.accentHex }}
                    >
                      {activeMap.badgeText}
                    </span>
                  </div>
                  <p className="text-[12px] leading-tight text-[#EFE6D4]/72 mt-1">
                    {activeMap.subtitle}
                  </p>
                </div>
              </div>

              <TrackBlueprintSvg
                circuit={activeMapCircuit}
                variant="preview"
                showElevation
                showCraters
                showBoosts
              />

              {/* Crisp telemetry specs row */}
              <div className="grid grid-cols-4 gap-1.5 pt-2 border-t border-[#EFE6D4]/12 font-mono-hud">
                <div>
                  <div className="text-[8px] tracking-[0.12em] text-[#EFE6D4]/52">DIST</div>
                  <div className="text-[11px] font-bold text-[#EFE6D4] tabular-nums">{activeMap.lengthLabel}</div>
                </div>
                <div>
                  <div className="text-[8px] tracking-[0.12em] text-[#EFE6D4]/52">BANK</div>
                  <div className="text-[11px] font-bold text-[#EFE6D4] tabular-nums">{activeMap.bankDeg}°</div>
                </div>
                <div>
                  <div className="text-[8px] tracking-[0.12em] text-[#EFE6D4]/52">CLIMB</div>
                  <div className="text-[11px] font-bold tabular-nums" style={{ color: activeMap.secondaryHex }}>
                    {activeMap.elevationM}M
                  </div>
                </div>
                <div>
                  <div className="text-[8px] tracking-[0.12em] text-[#EFE6D4]/52">BEST</div>
                  <div className="text-[10.5px] font-bold text-[#F2C200] tabular-nums truncate">
                    {activeMapRecord?.raceTime ? formatRaceTime(activeMapRecord.raceTime) : '--:--'}
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {/* Vehicle Selector: 3D Garage GLB Showcase + Wasteland Procedural Rigs */}
            <div>
              <div className="font-mono-hud text-[10px] tracking-[0.2em] text-[#EFE6D4]/78 mb-1.5 flex items-center justify-between">
                <span>VEHICLE</span>
                <span className="text-[#EFE6D4]/62">
                  {isGlb ? '3D GARAGE' : 'BLENDER 3D RIG'}
                </span>
              </div>

              {/* Row 1: Standout 3D Garage Models (full readable names!) */}
              <div className="grid grid-cols-3 gap-1.5 mb-1.5">
                {glbVehicles.map((v) => {
                  const active = vehicle === v.id;
                  const shortCard = v.id === 'rx7_veilside' ? 'VEILSIDE' : v.shortLabel;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onSelectVehicle?.(v.id)}
                      className={`wasteland-btn text-left px-1.5 lg:px-2 py-2 border flex flex-col gap-0.5 rounded-[3px] min-w-0 ${
                        active
                          ? 'bg-[#2A2320] border-[#F2C200] text-[#EFE6D4] shadow-[0_0_0_1px_rgba(242,194,0,0.45)]'
                          : 'bg-[#0D0A08]/88 border-[#C75B21]/45 text-[#EFE6D4]/90 hover:border-[#F2C200]/75'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-0.5">
                        <span className="font-display font-black text-[0.95rem] lg:text-[1.08rem] leading-none tracking-[0.02em] whitespace-nowrap">
                          {shortCard}
                        </span>
                        <IconCube3D
                          className={`w-3 h-3 shrink-0 hidden lg:block ${active ? 'text-[#F2C200]' : 'text-[#C75B21]'}`}
                        />
                      </div>
                      <div
                        className={`font-mono-hud text-[7.5px] lg:text-[8px] tracking-[0.05em] tabular-nums whitespace-nowrap ${
                          active ? 'text-[#F2C200]' : 'text-[#EFE6D4]/58'
                        }`}
                      >
                        {v.tag}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Row 2: Wasteland Rigs (2 cols narrow / 3 cols wide so ZERO labels truncate!) */}
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-1.5">
                {proceduralVehicles.map((v) => {
                  const active = vehicle === v.id;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onSelectVehicle?.(v.id)}
                      className={`wasteland-btn text-left px-2 py-1.5 border rounded-[3px] min-w-0 ${
                        active
                          ? 'bg-[#2A2320] border-[#F2C200] text-[#EFE6D4]'
                          : 'bg-[#0D0A08]/86 border-[#EFE6D4]/20 text-[#EFE6D4]/85 hover:border-[#EFE6D4]/55'
                      }`}
                    >
                      <div className="font-display font-black text-[1rem] leading-none tracking-[0.03em] whitespace-nowrap">
                        {v.shortLabel}
                      </div>
                      <div
                        className={`font-mono-hud text-[8px] tracking-[0.06em] mt-0.5 whitespace-nowrap ${
                          active ? 'text-[#F2C200]' : 'text-[#EFE6D4]/62'
                        }`}
                      >
                        {v.tag}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Inline 3D GLB loading progress bar (non-blocking — user can switch freely) */}
              {vehicleLoading && (
                <div className="mt-2" role="status" aria-live="polite">
                  <div className="flex items-center justify-between font-mono-hud text-[9.5px] tracking-[0.14em] text-[#F2C200] mb-1">
                    <span>LOADING 3D MODEL</span>
                    <span className="tabular-nums">{clampedProgress}%</span>
                  </div>
                  <div
                    className="w-full h-1.5 bg-[#1D1916] border border-[#F2C200]/45 overflow-hidden"
                    role="progressbar"
                    aria-valuenow={clampedProgress}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label="Loading 3D vehicle model"
                  >
                    <div
                      className="h-full bg-[#F2C200] transition-[width] duration-150"
                      style={{ width: `${Math.max(4, clampedProgress)}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Clear recovery error message if a model fails to load */}
              {!vehicleLoading && vehicleError && (
                <div
                  role="alert"
                  className="mt-2 flex items-start gap-2 px-2.5 py-1.5 bg-[#9A2E1A]/28 border border-[#9A2E1A] text-[#EFE6D4]"
                >
                  <IconAlertTriangle className="w-3.5 h-3.5 text-[#F2C200] shrink-0 mt-0.5" />
                  <span className="font-mono-hud text-[9.5px] leading-snug tracking-[0.06em]">
                    {vehicleError}
                  </span>
                </div>
              )}
            </div>

            {/* War Paint Metallic Clearcoat Swatch Chips (6 Finishes — live-tints ALL 9 cars!) */}
            <div>
              <div className="font-mono-hud text-[10px] tracking-[0.2em] text-[#EFE6D4]/78 mb-1.5 flex items-center justify-between">
                <span>METALLIC PAINT</span>
                <span className="text-[#F2C200] text-[9px]">
                  {PLAYER_PAINTS.find((p) => p.id === paint)?.label ?? ''}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {PLAYER_PAINTS.map((p) => {
                  const active = paint === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={active}
                      title={p.label}
                      onClick={() => onSelectPaint(p.id)}
                      className={`wasteland-btn text-left p-1.5 border rounded-[3px] transition-colors ${
                        active
                          ? 'bg-[#2A2320] border-[#F2C200] shadow-[0_0_0_1px_rgba(242,194,0,0.45)]'
                          : 'bg-[#0D0A08]/80 border-[#EFE6D4]/20 hover:border-[#EFE6D4]/55'
                      }`}
                    >
                      <div className="relative flex w-full h-5 overflow-hidden border border-white/22 rounded-[2px]">
                        <span className="flex-1 metal-chip-sheen" style={{ backgroundColor: p.bodyHex }} />
                        <span className="w-2 metal-chip-sheen" style={{ backgroundColor: p.stripeHex }} />
                        <span className="w-2.5 metal-chip-sheen" style={{ backgroundColor: p.accentHex }} />
                        {active && (
                          <span className="absolute right-0.5 top-0.5 w-3 h-3 bg-[#0D0A08]/88 text-[#F2C200] flex items-center justify-center rounded-[1px]">
                            <IconCheck className="w-2.5 h-2.5" />
                          </span>
                        )}
                      </div>
                      <span className="block mt-1 font-mono-hud text-[9px] tracking-[0.08em] text-[#EFE6D4] truncate">
                        {p.label.split(' ')[0]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Live Surface & Wear Customizer (RUST / TIRE MUD / CLEARCOAT REFLECTIONS — applies to ALL 9 cars!) */}
            <div className="bg-[#080A0E]/82 border border-[#EFE6D4]/16 rounded-[3px] p-2.5 space-y-2.5">
              <div className="flex items-center justify-between border-b border-white/10 pb-1.5">
                <span className="font-mono-hud text-[9.5px] font-bold tracking-[0.18em] text-[#F2C200]">
                  SURFACE &amp; WEAR
                </span>
                <span className="font-mono-hud text-[8.5px] tracking-[0.12em] text-[#62D2D0]">
                  LIVE 3D SHADER
                </span>
              </div>
              {([
                {
                  key: 'rustLevel' as const,
                  label: 'RUST & OXIDE',
                  color: '#D96B27',
                  val: carFinish.rustLevel,
                  presets: [
                    { label: 'CLEAN', v: 0.1 },
                    { label: 'WORN', v: 0.62 },
                    { label: 'HEAVY', v: 1.0 },
                  ],
                },
                {
                  key: 'mudLevel' as const,
                  label: 'TIRE MUD & CLAY',
                  color: '#B58958',
                  val: carFinish.mudLevel,
                  presets: [
                    { label: 'DRY', v: 0.12 },
                    { label: 'TRAIL', v: 0.65 },
                    { label: 'CAKED', v: 1.0 },
                  ],
                },
                {
                  key: 'glossLevel' as const,
                  label: 'CLEARCOAT REFL',
                  color: '#62D2D0',
                  val: carFinish.glossLevel,
                  presets: [
                    { label: 'MATTE', v: 0.18 },
                    { label: 'SATIN', v: 0.6 },
                    { label: 'MIRROR', v: 1.0 },
                  ],
                },
              ]).map((ctrl) => (
                <div key={ctrl.key} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 font-mono-hud text-[9px]">
                    <span className="text-[#EDE8DF]/82 tracking-[0.12em]">{ctrl.label}</span>
                    <div className="flex items-center gap-1">
                      {ctrl.presets.map((pr) => {
                        const isMatch = Math.abs(ctrl.val - pr.v) < 0.08;
                        return (
                          <button
                            key={pr.label}
                            type="button"
                            onClick={() => onChangeCarFinish?.({ [ctrl.key]: pr.v })}
                            className={`px-1.5 py-0.5 text-[7.5px] tracking-[0.08em] border rounded-[2px] transition-colors ${
                              isMatch
                                ? 'bg-white/14 border-[#F2C200] text-[#F2C200] font-bold'
                                : 'bg-black/40 border-white/14 text-[#EDE8DF]/62 hover:text-[#EDE8DF]'
                            }`}
                          >
                            {pr.label}
                          </button>
                        );
                      })}
                      <span className="w-7 text-right tabular-nums font-bold" style={{ color: ctrl.color }}>
                        {Math.round(ctrl.val * 100)}%
                      </span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={ctrl.val}
                    aria-label={ctrl.label}
                    onChange={(e) => onChangeCarFinish?.({ [ctrl.key]: parseFloat(e.target.value) })}
                    className="wasteland-slider"
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Difficulty Selector Tiles (Shared across Circuit & Garage tabs) */}
        <div>
          <div className="font-mono-hud text-[10px] tracking-[0.2em] text-[#EFE6D4]/78 mb-1.5">
            PACK AGGRESSION
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {(['rookie', 'pro', 'warlord'] as DifficultyId[]).map((id) => {
              const cfg = DIFFICULTIES[id];
              const active = difficulty === id;
              const level = DIFFICULTY_LEVELS[id];
              const barColor =
                level === 3 ? '#9A2E1A' : level === 2 ? '#C75B21' : '#F2C200';
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectDifficulty(id)}
                  className={`wasteland-btn text-left px-2.5 py-2 border flex flex-col justify-between gap-1 ${
                    active
                      ? 'bg-[#2A2320] border-[#F2C200] text-[#EFE6D4]'
                      : 'bg-[#0D0A08]/78 border-[#EFE6D4]/20 text-[#EFE6D4]/85 hover:border-[#EFE6D4]/55'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-display font-black text-lg leading-none tracking-[0.06em]">
                      {cfg.label}
                    </span>
                    <div className="flex items-end gap-0.5 shrink-0 h-3" aria-hidden="true">
                      {[1, 2, 3].map((pip) => (
                        <span
                          key={pip}
                          className="w-1"
                          style={{
                            height: `${pip * 3 + 3}px`,
                            backgroundColor: pip <= level ? barColor : 'rgba(42, 35, 32, 0.85)',
                          }}
                        />
                      ))}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Launch / Explore / Back Controls */}
        <div className="flex items-center gap-2 pt-2 border-t border-[#EFE6D4]/15">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to title screen"
            className="wasteland-btn px-3 py-2.5 bg-[#0D0A08]/85 border border-[#EFE6D4]/32 hover:border-[#EFE6D4] text-[#EFE6D4] font-display font-bold text-lg leading-none tracking-wider flex items-center justify-center gap-1"
          >
            <IconChevronLeft className="w-4 h-4" />
            BACK
          </button>
          {onExplore && (
            <button
              type="button"
              onClick={onExplore}
              title="Free-roam interior & full map"
              className="wasteland-btn px-3.5 py-2.5 bg-[#171A20] border border-[#D96B27]/75 hover:border-[#F2C200] text-[#EDE8DF] font-display font-black text-lg leading-none tracking-[0.08em] flex items-center justify-center gap-1.5"
            >
              <IconMap className="w-3.5 h-3.5 text-[#D96B27]" />
              EXPLORE
            </button>
          )}
          <button
            type="button"
            data-start="true"
            onClick={onLaunch}
            className="wasteland-btn btn-machined group flex-1 py-2.5 bg-[#F2C200] hover:bg-[#ffcf1a] text-[#08090C] border border-[#F2C200] font-display font-black text-2xl leading-none tracking-[0.12em] flex items-center justify-center gap-2"
          >
            <IconPlay className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
            RACE
          </button>
        </div>
      </aside>
    </div>
  );
}

/* ── Shared Obsidian Glass Modal Frame ── */

interface ModalFrameProps {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}

function ModalFrame({ title, subtitle, onClose, children }: ModalFrameProps) {
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-3 sm:p-4 bg-[#0D0A08]/84"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="modal-enter az-modal-compact obsidian-glass corner-ticks w-full max-w-lg max-h-[94dvh] overflow-y-auto border border-[#EFE6D4]/30 p-5 sm:p-7">
        <div className="flex items-start justify-between gap-4 border-b border-[#EFE6D4]/20 pb-3.5 mb-5">
          <div>
            <h2 className="font-display font-black text-4xl sm:text-5xl text-[#EFE6D4] leading-none tracking-wide">
              {title}
            </h2>
            {subtitle && (
              <div className="font-mono-hud text-[11px] tracking-[0.18em] text-[#EFE6D4]/75 mt-1.5">
                {subtitle}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="wasteland-btn w-9 h-9 bg-[#2A2320]/90 border border-[#EFE6D4]/30 hover:border-[#F2C200] text-[#EFE6D4] hover:text-[#F2C200] flex items-center justify-center shrink-0"
          >
            <IconClose className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ── How To Play Modal ── */

export function HowToPlayModal({ onClose }: { onClose: () => void }) {
  const bindings = [
    { key: 'WASD / ARROWS', action: 'Drive & steer' },
    { key: 'SHIFT / CTRL', action: 'Handbrake power slide' },
    { key: 'SPACE', action: 'Nitro boost (230 km/h)' },
    { key: 'TAB', action: 'Interactive full-map explorer' },
    { key: 'F', action: 'Cycle Frame Booster (OFF/BAL/TURBO/MAX)' },
    { key: 'R / C / M / P', action: 'Reset / Camera / Mute / Pause' },
  ];

  return (
    <ModalFrame title="HOW TO PLAY" subtitle="SURVIVE THREE LAPS" onClose={onClose}>
      <div className="space-y-4">
        <div className="bg-[#0B0D11] border border-[#F2C200]/30 p-3 flex flex-col gap-1.5">
          <div className="font-mono-hud text-[9.5px] font-bold tracking-[0.16em] text-[#F2C200]">
            MOBILE LANDSCAPE CONTROLS
          </div>
          <p className="text-[13px] text-[#EDE8DF]/82 leading-snug">
            Use <strong>ARROWS</strong> (edge-slide analog), <strong>SLIDER</strong>, or <strong>TILT</strong> gyro steering on the left. Toggle <strong>AUTO GAS</strong> on the right to focus purely on drifting &amp; nitro — holding Brake temporarily overrides throttle.
          </p>
        </div>
        <div className="divide-y divide-[#EFE6D4]/12 border-b border-[#EFE6D4]/18">
          {bindings.map((row) => (
            <div key={row.key} className="flex items-center justify-between gap-4 py-2.5 text-sm">
              <kbd className="font-mono-hud text-[11px] font-bold tracking-[0.1em] text-[#F2C200] bg-[#2A2320]/80 border border-[#EFE6D4]/22 px-2 py-1 shrink-0">
                {row.key}
              </kbd>
              <span className="text-[#EFE6D4]/90 text-base text-right">{row.action}</span>
            </div>
          ))}
        </div>

        <ul className="space-y-2.5 text-[15px] leading-snug text-[#EFE6D4]/85">
          <li className="flex items-start gap-2.5">
            <IconBolt className="w-4 h-4 text-[#F2C200] shrink-0 mt-0.5" />
            <span>Power-sliding corners, clearing checkpoints, and close overtakes charge cadmium nitro.</span>
          </li>
          <li className="flex items-start gap-2.5">
            <IconFlag className="w-4 h-4 text-[#C75B21] shrink-0 mt-0.5" />
            <span>Clear all 8 checkpoints in order each lap. Cutting wide hits loose regolith drag.</span>
          </li>
          <li className="flex items-start gap-2.5">
            <IconGauge className="w-4 h-4 text-[#EFE6D4]/80 shrink-0 mt-0.5" />
            <span>Hold throttle right as the 3-2-1 countdown drops for a dust-launch surge off the grid.</span>
          </li>
        </ul>
      </div>

      <div className="mt-6 flex justify-end">
        <button
          type="button"
          onClick={onClose}
          className="wasteland-btn btn-machined px-8 py-2.5 bg-[#C75B21] hover:bg-[#DC6D2E] text-[#0D0A08] font-display font-black text-xl tracking-[0.14em]"
        >
          GOT IT
        </button>
      </div>
    </ModalFrame>
  );
}

/* ── AAA Graphics Settings Modal ── */

interface SettingsModalProps {
  settings: PersistedSettings;
  activeQuality: QualityTier;
  fps?: number;
  backend: 'webgpu' | 'webgl2';
  onUpdate: (partial: Partial<PersistedSettings>) => void;
  onUpdateGraphics: (partial: Partial<GraphicsSettings>) => void;
  onSelectPreset: (preset: GraphicsPresetMode) => void;
  onClearRecords: () => void;
  onClose: () => void;
}

const PRESET_META: Record<QualityTier, { label: string; tag: string; barColor: string }> = {
  smooth: { label: 'SMOOTH', tag: 'MAX FPS', barColor: '#EFE6D4' },
  low: { label: 'LOW', tag: 'FAST', barColor: '#9A9082' },
  medium: { label: 'MEDIUM', tag: 'BALANCED', barColor: '#C7BBA4' },
  high: { label: 'HIGH', tag: 'CRISP', barColor: '#F2C200' },
  ultra: { label: 'ULTRA', tag: 'CINEMATIC', barColor: '#C75B21' },
  extreme: { label: 'EXTREME', tag: 'OVERDRIVE', barColor: '#9A2E1A' },
};

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 border-b border-[#EFE6D4]/8 last:border-b-0">
      <div className="min-w-0">
        <div className="font-display text-[1.08rem] font-bold tracking-[0.04em] text-[#EFE6D4] leading-tight truncate">
          {label}
        </div>
        {hint && (
          <div className="font-mono-hud text-[9.5px] tracking-[0.06em] text-[#EFE6D4]/52 leading-tight truncate">
            {hint}
          </div>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={`${label} ${checked ? 'on' : 'off'}`}
        onClick={() => onChange(!checked)}
        className={`wasteland-btn relative shrink-0 w-[68px] h-7 border flex items-center px-1 font-mono-hud text-[9.5px] font-bold tracking-[0.12em] ${
          checked
            ? 'bg-[#D96B27] border-[#F2C200]/80 text-[#08090C]'
            : 'bg-[#08090C]/90 border-[#EDE8DF]/22 text-[#EDE8DF]/65 hover:border-[#EDE8DF]/50'
        }`}
      >
        <span className={`w-full text-center transition-all duration-150 ${checked ? 'pr-4' : 'pl-4'}`}>
          {checked ? 'ON' : 'OFF'}
        </span>
        <span
          className={`az-switch-thumb absolute left-1 w-4.5 h-4.5 ${
            checked ? 'translate-x-[39px] bg-[#08090C]' : 'translate-x-0 bg-[#EDE8DF]/55'
          }`}
        />
      </button>
    </div>
  );
}

function SegmentedRow<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (next: T) => void;
}) {
  return (
    <div className="py-1.5 border-b border-[#EFE6D4]/8 last:border-b-0">
      <div className="font-display text-[1.08rem] font-bold tracking-[0.04em] text-[#EFE6D4] leading-tight mb-1.5">
        {label}
      </div>
      <div
        className="grid gap-1"
        style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      >
        {options.map((opt) => {
          const active = value === opt.value;
          return (
            <button
              key={String(opt.value)}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(opt.value)}
              className={`wasteland-btn py-1 px-1 border font-mono-hud text-[9.5px] tracking-[0.08em] uppercase ${
                active
                  ? 'bg-[#F2C200] border-[#F2C200] text-[#0D0A08] font-bold'
                  : 'bg-[#0D0A08]/80 border-[#EFE6D4]/20 text-[#EFE6D4]/78 hover:border-[#EFE6D4]/55'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (next: number) => void;
}) {
  return (
    <div className="py-1.5 border-b border-[#EFE6D4]/8 last:border-b-0">
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="font-display text-[1.08rem] font-bold tracking-[0.04em] text-[#EFE6D4] leading-tight">
          {label}
        </span>
        <span className="font-mono-hud text-[10.5px] font-bold text-[#F2C200] tabular-nums">
          {display}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="wasteland-slider"
      />
    </div>
  );
}

function SectionCard({ title, badge, children }: { title: string; badge?: string; children: React.ReactNode }) {
  return (
    <div className="bg-[#0D0A08]/56 border border-[#EFE6D4]/16 p-3.5">
      <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-[#EFE6D4]/14">
        <span className="font-mono-hud text-[10px] font-bold tracking-[0.2em] text-[#C75B21]">
          {title}
        </span>
        {badge && (
          <span className="font-mono-hud text-[9px] tracking-[0.14em] text-[#EFE6D4]/60">
            {badge}
          </span>
        )}
      </div>
      <div>{children}</div>
    </div>
  );
}

export function SettingsModal({
  settings,
  activeQuality,
  fps = 60,
  backend,
  onUpdate,
  onUpdateGraphics,
  onSelectPreset,
  onClearRecords,
  onClose,
}: SettingsModalProps) {
  const [tab, setTab] = useState<'graphics' | 'audio'>('graphics');
  const g = settings.graphics ?? GRAPHICS_PRESETS.high;
  const presetLabel =
    settings.quality === 'auto'
      ? `AUTO (${activeQuality.toUpperCase()})`
      : settings.quality === 'custom'
        ? 'CUSTOM'
        : settings.quality.toUpperCase();

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-3 sm:p-4 bg-[#0D0A08]/86"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <div className="modal-enter obsidian-glass corner-ticks w-full max-w-4xl border border-[#EFE6D4]/32 flex flex-col max-h-[94dvh]">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#EFE6D4]/18 px-5 sm:px-6 pt-5 pb-3.5 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-display font-black text-4xl sm:text-5xl text-[#EFE6D4] leading-none tracking-wide">
                SETTINGS
              </h2>
              <span className="font-mono-hud text-[10px] font-bold tracking-[0.18em] px-2 py-0.5 bg-[#2A2320] border border-[#F2C200]/55 text-[#F2C200]">
                {presetLabel}
              </span>
            </div>
            <div className="font-mono-hud text-[10.5px] tracking-[0.16em] text-[#EFE6D4]/72 mt-1.5 tabular-nums">
              {backend.toUpperCase()} · {Math.round(fps)} FPS · RES {Math.round(g.resolutionScale * 100)}%
              {g.fpsCap > 0 ? ` · CAP ${g.fpsCap}` : ' · UNLIMITED'}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="wasteland-btn w-9 h-9 bg-[#2A2320]/90 border border-[#EFE6D4]/30 hover:border-[#F2C200] text-[#EFE6D4] hover:text-[#F2C200] flex items-center justify-center shrink-0"
          >
            <IconClose className="w-4 h-4" />
          </button>
        </div>

        {/* AAA Category Tabs */}
        <div className="flex items-center gap-2 px-5 sm:px-6 pt-3 border-b border-[#EFE6D4]/14 shrink-0">
          {([
            { id: 'graphics', label: 'GRAPHICS' },
            { id: 'audio', label: 'AUDIO & RECORDS' },
          ] as const).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-selected={active}
                onClick={() => setTab(item.id)}
                className={`wasteland-btn px-4 py-2 font-display font-black text-xl tracking-[0.12em] border-b-2 transition-colors ${
                  active
                    ? 'border-[#F2C200] text-[#F2C200] bg-[#2A2320]/55'
                    : 'border-transparent text-[#EFE6D4]/68 hover:text-[#EFE6D4]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Scrollable Body */}
        <div className="overflow-y-auto px-5 sm:px-6 py-4 space-y-4">
          {tab === 'graphics' ? (
            <>
              {/* Dedicated FRAME BOOSTER Engine Panel */}
              <div className="bg-[#0B0E12] border border-[#48B87E]/45 p-3.5 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <div className="flex items-center gap-2">
                    <IconBolt className="w-4 h-4 text-[#48B87E]" />
                    <span className="font-mono-hud text-[11px] font-bold tracking-[0.2em] text-[#48B87E]">
                      FRAME BOOSTER ENGINE
                    </span>
                    <span className="font-mono-hud text-[9px] tracking-[0.14em] px-1.5 py-0.5 border border-[#EDE8DF]/20 text-[#EDE8DF]/72">
                      HOTKEY [F]
                    </span>
                  </div>
                  <span className="font-mono-hud text-[10px] tracking-[0.14em] text-[#EDE8DF]/78 tabular-nums">
                    LIVE {Math.round(fps)} FPS · {(1000 / Math.max(1, fps)).toFixed(1)} MS
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {(
                    [
                      { id: 'off', title: 'OFF', desc: 'Native preset rendering' },
                      { id: 'balanced', title: 'BALANCED', desc: 'DRS · AO off · 1/2 refl' },
                      { id: 'turbo', title: 'TURBO', desc: '74% cap · Lean post' },
                      { id: 'max', title: 'MAX FPS', desc: '58% · Direct render' },
                    ] as const
                  ).map((opt) => {
                    const active = (g.frameBoost ?? 'off') === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          if (FRAME_BOOST_MODES.includes(opt.id)) {
                            onUpdateGraphics({ frameBoost: opt.id });
                          }
                        }}
                        className={`wasteland-btn text-left p-2 border flex flex-col gap-0.5 ${
                          active
                            ? opt.id === 'off'
                              ? 'bg-[#1D2026] border-[#F2C200] text-[#EDE8DF]'
                              : 'bg-[#11241B] border-[#48B87E] text-[#EDE8DF] shadow-[0_0_0_1px_rgba(72,184,126,0.35)]'
                            : 'bg-[#08090C]/85 border-[#EDE8DF]/18 text-[#EDE8DF]/78 hover:border-[#EDE8DF]/45'
                        }`}
                      >
                        <span
                          className={`font-display font-black text-lg leading-none tracking-[0.06em] ${
                            active && opt.id !== 'off' ? 'text-[#48B87E]' : ''
                          }`}
                        >
                          {opt.title}
                        </span>
                        <span className="font-mono-hud text-[8.5px] tracking-[0.06em] text-[#EDE8DF]/58 truncate">
                          {opt.desc}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Master Quality Presets: AUTO + SMOOTH / LOW / MEDIUM / HIGH / ULTRA / EXTREME */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="font-mono-hud text-[10.5px] font-bold tracking-[0.2em] text-[#EFE6D4]/82">
                    GRAPHICS QUALITY PRESET
                  </span>
                  {settings.quality === 'custom' && (
                    <span className="font-mono-hud text-[9.5px] tracking-[0.14em] text-[#F2C200]">
                      MANUAL OVERRIDE ACTIVE
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-1.5">
                  <button
                    type="button"
                    aria-pressed={settings.quality === 'auto'}
                    onClick={() => onSelectPreset('auto')}
                    className={`wasteland-btn p-2 border text-left flex flex-col justify-between min-h-[56px] ${
                      settings.quality === 'auto'
                        ? 'bg-[#2A2320] border-[#F2C200] text-[#EFE6D4] shadow-[0_0_0_1px_rgba(242,194,0,0.45)]'
                        : 'bg-[#0D0A08]/80 border-[#EFE6D4]/22 text-[#EFE6D4]/82 hover:border-[#EFE6D4]/55'
                    }`}
                  >
                    <span className="font-display font-black text-lg leading-none tracking-[0.06em]">
                      AUTO
                    </span>
                    <span className="font-mono-hud text-[8.5px] tracking-[0.1em] text-[#F2C200]">
                      {settings.quality === 'auto' ? activeQuality.toUpperCase() : 'ADAPTIVE'}
                    </span>
                  </button>

                  {QUALITY_TIERS.map((tier) => {
                    const meta = PRESET_META[tier];
                    const active = settings.quality === tier;
                    return (
                      <button
                        key={tier}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onSelectPreset(tier)}
                        className={`wasteland-btn p-2 border text-left flex flex-col justify-between min-h-[56px] ${
                          active
                            ? 'bg-[#2A2320] border-[#F2C200] text-[#EFE6D4] shadow-[0_0_0_1px_rgba(242,194,0,0.45)]'
                            : 'bg-[#0D0A08]/80 border-[#EFE6D4]/22 text-[#EFE6D4]/82 hover:border-[#EFE6D4]/55'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-display font-black text-lg leading-none tracking-[0.05em]">
                            {meta.label}
                          </span>
                        </div>
                        <div className="mt-1.5 space-y-1">
                          <span
                            className="block h-[3px] w-full"
                            style={{ backgroundColor: active ? meta.barColor : 'rgba(239,230,212,0.18)' }}
                          />
                          <span
                            className={`block font-mono-hud text-[8px] tracking-[0.1em] ${
                              active ? 'text-[#F2C200]' : 'text-[#EFE6D4]/55'
                            }`}
                          >
                            {meta.tag}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2-Column Customizable Graphics Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <SectionCard title="DISPLAY & PERFORMANCE" badge="REAL-TIME">
                  <SliderRow
                    label="RESOLUTION SCALE"
                    value={g.resolutionScale}
                    min={0.5}
                    max={1.5}
                    step={0.05}
                    display={`${Math.round(g.resolutionScale * 100)}%`}
                    onChange={(v) => onUpdateGraphics({ resolutionScale: v })}
                  />
                  <SegmentedRow<FpsCapOption>
                    label="FRAME RATE LIMIT"
                    value={g.fpsCap}
                    options={[
                      { value: 0, label: 'MAX' },
                      { value: 30, label: '30' },
                      { value: 60, label: '60' },
                      { value: 90, label: '90' },
                      { value: 120, label: '120' },
                      { value: 144, label: '144' },
                    ]}
                    onChange={(v) => onUpdateGraphics({ fpsCap: v })}
                  />
                  <SliderRow
                    label="EXPOSURE / BRIGHTNESS"
                    value={g.brightness}
                    min={0.75}
                    max={1.35}
                    step={0.01}
                    display={`${Math.round(g.brightness * 100)}%`}
                    onChange={(v) => onUpdateGraphics({ brightness: v })}
                  />
                  <SliderRow
                    label="CONTRAST"
                    value={g.contrast}
                    min={0.9}
                    max={1.2}
                    step={0.005}
                    display={`${Math.round(g.contrast * 100)}%`}
                    onChange={(v) => onUpdateGraphics({ contrast: v })}
                  />
                  <ToggleRow
                    label="SHOW FPS COUNTER"
                    hint="Live frame rate & tier badge in HUD"
                    checked={g.showFps}
                    onChange={(v) => onUpdateGraphics({ showFps: v })}
                  />
                </SectionCard>

                <SectionCard title="LIGHTING & WORLD" badge="CSM / LOD">
                  <ToggleRow
                    label="DYNAMIC SHADOWS"
                    hint="Harsh grazing Apollo sunlight cascades"
                    checked={g.shadows}
                    onChange={(v) =>
                      onUpdateGraphics({
                        shadows: v,
                        shadowQuality: v
                          ? g.shadowQuality === 'off'
                            ? 'high'
                            : g.shadowQuality
                          : 'off',
                      })
                    }
                  />
                  <SegmentedRow<ShadowQualityLevel>
                    label="SHADOW QUALITY"
                    value={g.shadows ? g.shadowQuality : 'off'}
                    options={[
                      { value: 'off', label: 'OFF' },
                      { value: 'low', label: 'LOW' },
                      { value: 'medium', label: 'MED' },
                      { value: 'high', label: 'HIGH' },
                      { value: 'ultra', label: 'ULTRA' },
                    ]}
                    onChange={(v) =>
                      onUpdateGraphics({
                        shadowQuality: v,
                        shadows: v !== 'off',
                      })
                    }
                  />
                  <ToggleRow
                    label="AMBIENT OCCLUSION"
                    hint="Depth-aware contact shadows under tires & rocks"
                    checked={g.ambientOcclusion}
                    onChange={(v) => onUpdateGraphics({ ambientOcclusion: v })}
                  />
                  <SegmentedRow<DrawDistanceLevel>
                    label="DRAW DISTANCE"
                    value={g.drawDistance}
                    options={[
                      { value: 'near', label: 'NEAR' },
                      { value: 'normal', label: 'NORM' },
                      { value: 'far', label: 'FAR' },
                      { value: 'ultra', label: 'ULTRA' },
                      { value: 'extreme', label: 'EXT' },
                    ]}
                    onChange={(v) => onUpdateGraphics({ drawDistance: v })}
                  />
                  <ToggleRow
                    label="DUST & PARTICLE FX"
                    hint="Regolith plumes, exhaust soot, sparks & debris"
                    checked={g.particles}
                    onChange={(v) =>
                      onUpdateGraphics({
                        particles: v,
                        particleQuality: v
                          ? g.particleQuality === 'off'
                            ? 'high'
                            : g.particleQuality
                          : 'off',
                      })
                    }
                  />
                  <SegmentedRow<ParticleQualityLevel>
                    label="PARTICLE DENSITY"
                    value={g.particles ? g.particleQuality : 'off'}
                    options={[
                      { value: 'off', label: 'OFF' },
                      { value: 'low', label: 'LOW' },
                      { value: 'medium', label: 'MED' },
                      { value: 'high', label: 'HIGH' },
                      { value: 'ultra', label: 'ULTRA' },
                      { value: 'extreme', label: 'EXT' },
                    ]}
                    onChange={(v) =>
                      onUpdateGraphics({
                        particleQuality: v,
                        particles: v !== 'off',
                      })
                    }
                  />
                  <ToggleRow
                    label="LUNAR TIRE TRACKS"
                    hint="Persistent 4-wheel chevron tracks in regolith"
                    checked={g.tireTracks}
                    onChange={(v) => onUpdateGraphics({ tireTracks: v })}
                  />
                </SectionCard>

                <SectionCard title="POST-PROCESSING" badge="HDR PIPELINE">
                  <ToggleRow
                    label="HDR BLOOM"
                    hint="Sun core, plasma exhaust, brake rotors & sparks"
                    checked={g.bloom}
                    onChange={(v) => onUpdateGraphics({ bloom: v })}
                  />
                  <SliderRow
                    label="BLOOM INTENSITY"
                    value={g.bloomIntensity}
                    min={0}
                    max={1.5}
                    step={0.05}
                    display={`${Math.round(g.bloomIntensity * 100)}%`}
                    onChange={(v) =>
                      onUpdateGraphics({
                        bloomIntensity: v,
                        bloom: v > 0.01,
                      })
                    }
                  />
                  <ToggleRow
                    label="ANAMORPHIC FLARE"
                    hint="Horizontal lens streaks on blinding highlights"
                    checked={g.anamorphicFlare}
                    onChange={(v) => onUpdateGraphics({ anamorphicFlare: v })}
                  />
                  <ToggleRow
                    label="EXHAUST HEAT HAZE"
                    hint="Refractive mirage behind boost pipes & horizon"
                    checked={g.heatHaze}
                    onChange={(v) => onUpdateGraphics({ heatHaze: v })}
                  />
                  <ToggleRow
                    label="MOTION BLUR"
                    hint="Radial speed blur during high-speed runs & nitro"
                    checked={g.motionBlur}
                    onChange={(v) => onUpdateGraphics({ motionBlur: v })}
                  />
                </SectionCard>

                <SectionCard title="OPTICS, CAMERA & HUD" badge="CUSTOMIZE">
                  <ToggleRow
                    label="WASTELAND COLOR GRADE"
                    hint="Obsidian, bone, rust & cadmium split-tone LUT"
                    checked={g.colorGrading}
                    onChange={(v) => onUpdateGraphics({ colorGrading: v })}
                  />
                  <ToggleRow
                    label="CHROMATIC ABERRATION"
                    hint="Subtle corner lens dispersion on boost & hits"
                    checked={g.chromaticAberration}
                    onChange={(v) => onUpdateGraphics({ chromaticAberration: v })}
                  />
                  <ToggleRow
                    label="FILM GRAIN"
                    hint="Animated silver-halide cinema texture"
                    checked={g.filmGrain}
                    onChange={(v) => onUpdateGraphics({ filmGrain: v })}
                  />
                  <ToggleRow
                    label="OPTICAL VIGNETTE"
                    hint="Edge darkening anchored in obsidian"
                    checked={g.vignette}
                    onChange={(v) => onUpdateGraphics({ vignette: v })}
                  />
                  <ToggleRow
                    label="CAMERA SHAKE & ROLL"
                    hint="Impact jolt, banking Dutch-roll & shockwaves"
                    checked={g.cameraShake}
                    onChange={(v) => onUpdateGraphics({ cameraShake: v })}
                  />
                  <ToggleRow
                    label="NITRO SPEED LINES"
                    hint="HUD radial speed lines when boosting"
                    checked={g.speedLines}
                    onChange={(v) => onUpdateGraphics({ speedLines: v })}
                  />
                  <SliderRow
                    label="CAMERA FOV OFFSET"
                    value={g.fovOffset}
                    min={-10}
                    max={15}
                    step={1}
                    display={`${g.fovOffset >= 0 ? '+' : ''}${g.fovOffset}°`}
                    onChange={(v) => onUpdateGraphics({ fovOffset: v })}
                  />
                </SectionCard>
              </div>
            </>
          ) : (
            <div className="space-y-5 py-2">
              <div className="flex items-center justify-between gap-4 bg-[#0D0A08]/56 border border-[#EFE6D4]/16 p-4">
                <div className="flex items-center gap-3">
                  <IconVolume muted={settings.muted} className={`w-5 h-5 ${settings.muted ? 'text-[#C75B21]' : 'text-[#F2C200]'}`} />
                  <div>
                    <div className="font-display text-2xl font-bold tracking-wide text-[#EFE6D4] leading-none">
                      HELMET &amp; WAR DRUM AUDIO
                    </div>
                    <div className="font-mono-hud text-[10px] tracking-[0.14em] text-[#EFE6D4]/62 mt-1">
                      ENGINE, BOOST, SHUNTS &amp; RADIO STATIC
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!settings.muted}
                  onClick={() => onUpdate({ muted: !settings.muted })}
                  className={`wasteland-btn relative w-20 h-9 border flex items-center px-1 font-mono-hud text-[10px] font-bold tracking-wider ${
                    !settings.muted
                      ? 'bg-[#C75B21] border-[#F2C200]/55 text-[#0D0A08] justify-start'
                      : 'bg-[#0D0A08]/85 border-[#EFE6D4]/30 text-[#EFE6D4]/80 justify-end'
                  }`}
                >
                  <span className="px-1.5">{settings.muted ? 'OFF' : 'ON'}</span>
                  <span
                    className={`w-6 h-6 transition-transform ${
                      !settings.muted ? 'bg-[#0D0A08] ml-auto' : 'bg-[#EFE6D4]/65 mr-auto order-first'
                    }`}
                  />
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 bg-[#0D0A08]/56 border border-[#EFE6D4]/16 p-4">
                <div className="flex items-center gap-8 font-mono-hud">
                  <div>
                    <div className="text-[10px] tracking-[0.18em] text-[#EFE6D4]/65">BEST RACE</div>
                    <div className="text-xl font-bold text-[#F2C200] tabular-nums">
                      {formatRaceTime(settings.bestRaceTime)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] tracking-[0.18em] text-[#EFE6D4]/65">BEST LAP</div>
                    <div className="text-xl font-bold text-[#F2C200] tabular-nums">
                      {formatRaceTime(settings.bestLapTime)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onClearRecords}
                  className="wasteland-btn px-4 py-2 bg-[#0D0A08]/85 border border-[#EFE6D4]/28 hover:border-[#9A2E1A] hover:text-[#EFE6D4] font-mono-hud text-[11px] tracking-[0.12em] text-[#EFE6D4]/85"
                >
                  CLEAR RECORDS
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 sm:px-6 py-3.5 border-t border-[#EFE6D4]/18 bg-[#0D0A08]/55 shrink-0">
          <div className="flex items-center gap-3">
            {tab === 'graphics' && (
              <button
                type="button"
                onClick={() => onSelectPreset('high')}
                className="wasteland-btn px-4 py-2 bg-[#0D0A08]/85 border border-[#EFE6D4]/28 hover:border-[#F2C200] text-[#EFE6D4]/85 hover:text-[#F2C200] font-mono-hud text-[10.5px] tracking-[0.14em]"
              >
                RESET DEFAULTS
              </button>
            )}
            <span className="hidden sm:inline font-mono-hud text-[10px] tracking-[0.12em] text-[#EFE6D4]/55">
              CHANGES APPLY LIVE · SAVED AUTOMATICALLY
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="wasteland-btn btn-machined px-8 py-2 bg-[#C75B21] hover:bg-[#DC6D2E] text-[#0D0A08] font-display font-black text-xl tracking-[0.14em]"
          >
            DONE
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Pause Modal ── */

interface PauseModalProps {
  mapName?: string;
  exploreMode?: boolean;
  onResume: () => void;
  onRestart: () => void;
  onToggleExplore?: () => void;
  onSwitchCircuit: () => void;
  onSettings: () => void;
  onMainMenu: () => void;
}

export function PauseModal({
  mapName,
  exploreMode = false,
  onResume,
  onRestart,
  onToggleExplore,
  onSwitchCircuit,
  onSettings,
  onMainMenu,
}: PauseModalProps) {
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-3 sm:p-4 bg-[#07080A]/84"
      role="dialog"
      aria-modal="true"
      aria-label="Game paused"
    >
      <div className="modal-enter az-modal-compact az-panel corner-ticks w-full max-w-md max-h-[94dvh] overflow-y-auto border border-[#EDE8DF]/24 p-5 sm:p-7">
        <div className="border-b border-[#EDE8DF]/16 pb-2.5 mb-4 flex items-baseline justify-between gap-2">
          <div>
            <h2 className="font-display font-black text-4xl sm:text-5xl text-[#EDE8DF] leading-none tracking-wide">
              PAUSED
            </h2>
            {mapName && (
              <div className="font-mono-hud text-[10px] tracking-[0.18em] text-[#F2C200] mt-1">
                {exploreMode ? `EXPLORE · ${mapName}` : mapName}
              </div>
            )}
          </div>
          <span className="hidden sm:inline font-mono-hud text-[10px] tracking-[0.2em] text-[#EDE8DF]/65 shrink-0">[P / ESC]</span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onResume}
            className="wasteland-btn btn-machined col-span-2 w-full py-3 bg-[#F2C200] hover:bg-[#ffd11a] text-[#08090C] font-display font-black text-2xl leading-none tracking-[0.12em] flex items-center justify-center gap-2.5"
          >
            <IconPlay className="w-4 h-4" />
            RESUME
          </button>
          <button
            type="button"
            onClick={onRestart}
            className="wasteland-btn btn-machined w-full py-2.5 bg-[#D96B27] hover:bg-[#e57b37] text-[#08090C] font-display font-black text-lg sm:text-xl leading-none tracking-[0.1em] flex items-center justify-center gap-2"
          >
            <IconRotateCcw className="w-4 h-4 shrink-0" />
            {exploreMode ? 'RESET' : 'RESTART'}
          </button>
          {onToggleExplore && (
            <button
              type="button"
              onClick={onToggleExplore}
              className="wasteland-btn w-full py-2.5 bg-[#171A20] border border-[#D96B27]/65 hover:border-[#F2C200] text-[#EDE8DF] font-display font-bold text-base sm:text-lg leading-none tracking-[0.08em] flex items-center justify-center gap-1.5"
            >
              <IconMap className="w-4 h-4 text-[#D96B27] shrink-0" />
              {exploreMode ? 'RACE MODE' : 'EXPLORE'}
            </button>
          )}
          <button
            type="button"
            onClick={onSwitchCircuit}
            className="wasteland-btn w-full py-2.5 bg-[#14171D] border border-[#EDE8DF]/22 hover:border-[#F2C200] text-[#EDE8DF] font-display font-bold text-base sm:text-lg leading-none tracking-[0.08em] flex items-center justify-center gap-1.5"
          >
            <IconGrid className="w-4 h-4 text-[#F2C200] shrink-0" />
            CIRCUITS
          </button>
          <button
            type="button"
            onClick={onSettings}
            className="wasteland-btn w-full py-2.5 bg-[#14171D] border border-[#EDE8DF]/22 hover:border-[#F2C200] text-[#EDE8DF] font-display font-bold text-base sm:text-lg leading-none tracking-[0.08em] flex items-center justify-center gap-1.5"
          >
            <IconSliders className="w-4 h-4 shrink-0" />
            SETTINGS
          </button>
          <button
            type="button"
            onClick={onMainMenu}
            className="wasteland-btn col-span-2 w-full py-2.5 bg-[#08090C]/90 border border-[#EDE8DF]/18 hover:border-[#EDE8DF]/55 text-[#EDE8DF]/82 font-display font-bold text-base sm:text-lg leading-none tracking-[0.12em] flex items-center justify-center gap-2"
          >
            <IconHome className="w-4 h-4" />
            MAIN MENU
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Results / Podium Modal ── */

interface ResultsModalProps {
  results: RaceResultsSnapshot;
  onRestart: () => void;
  onNextMap: () => void;
  nextMapName: string;
  onMenu: () => void;
}

function ordinal(n: number): string {
  if (n === 1) return '1ST';
  if (n === 2) return '2ND';
  if (n === 3) return '3RD';
  return `${n}TH`;
}

export function ResultsModal({ results, onRestart, onNextMap, nextMapName, onMenu }: ResultsModalProps) {
  const won = results.playerPosition === 1;
  const podium = results.playerPosition <= 3;

  // Identify overall fastest valid lap across all 6 rigs for gold/cadmium tag
  let overallBestLap: number | null = null;
  for (const r of results.standings) {
    if (r.bestLap !== null && (overallBestLap === null || r.bestLap < overallBestLap)) {
      overallBestLap = r.bestLap;
    }
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-3 sm:p-4 bg-[#0D0A08]/88"
      role="dialog"
      aria-modal="true"
      aria-label="Race results"
    >
      <div
        className={`modal-enter az-modal-compact obsidian-glass corner-ticks w-full max-w-2xl max-h-[94dvh] overflow-y-auto border p-4 sm:p-8 ${
          won ? 'border-[#F2C200] podium-first-border' : 'border-[#EFE6D4]/32'
        }`}
      >
        {/* Crisp typographic result header — zero eyebrow above heading */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#EFE6D4]/20 pb-4 mb-5">
          <div className="flex items-end gap-4">
            <h2
              className={`font-display font-black text-6xl sm:text-7xl leading-none tabular-nums ${
                won ? 'text-[#F2C200]' : podium ? 'text-[#EFE6D4]' : 'text-[#C75B21]'
              }`}
            >
              {ordinal(results.playerPosition)}
            </h2>
            <div className="pb-1.5 flex flex-col gap-1">
              <span
                className={`inline-flex items-center gap-1.5 font-mono-hud text-[11px] font-bold tracking-[0.2em] ${
                  won ? 'text-[#F2C200]' : 'text-[#EFE6D4]/90'
                }`}
              >
                {won && <IconTrophy className="w-3.5 h-3.5" />}
                {won ? 'CRATER CHAMPION' : podium ? 'PODIUM FINISH' : 'RACE COMPLETE'}
              </span>
              <span className="font-mono-hud text-[10px] tracking-[0.18em] text-[#EFE6D4]/68 uppercase">
                {results.mapName} · {results.difficulty} PACK
              </span>
            </div>
          </div>

          <div className="flex items-end gap-5">
            <div className="hidden sm:block w-20 opacity-85">
              <TrackBlueprintSvg circuit={getPreviewCircuit(results.mapId)} variant="thumb" showCraters={false} showBoosts={false} />
            </div>
            <div className="flex gap-5 font-mono-hud">
              <div>
                <div className="text-[10px] tracking-[0.2em] text-[#EFE6D4]/65">TOTAL</div>
                <div className="text-xl font-bold text-[#EFE6D4] tabular-nums">
                  {formatRaceTime(results.totalTime)}
                </div>
              </div>
              <div>
                <div className="text-[10px] tracking-[0.2em] text-[#EFE6D4]/65">BEST LAP</div>
                <div className="text-xl font-bold text-[#F2C200] tabular-nums">
                  {formatRaceTime(results.bestLap)}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Semantic 6-car finishing order table with hairline rules & zero nested cards */}
        <div className="overflow-x-auto mb-6">
          <table className="w-full border-collapse text-sm" aria-label="Race standings">
            <thead>
              <tr className="border-b border-[#EFE6D4]/18 font-mono-hud text-[10px] tracking-[0.18em] text-[#EFE6D4]/62 text-left">
                <th className="py-1.5 pl-2.5 pr-2 font-medium w-12">POS</th>
                <th className="py-1.5 pr-2 font-medium">RIG</th>
                <th className="py-1.5 px-2 font-medium text-right w-28">BEST LAP</th>
                <th className="py-1.5 pl-2 pr-2.5 font-medium text-right w-24">TOTAL</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFE6D4]/10">
              {results.standings.map((r) => {
                const isFastest =
                  overallBestLap !== null && r.bestLap !== null && Math.abs(r.bestLap - overallBestLap) < 0.001;
                const posColor =
                  r.position === 1
                    ? 'text-[#F2C200]'
                    : r.position === 2
                      ? 'text-[#EFE6D4]'
                      : r.position === 3
                        ? 'text-[#C75B21]'
                        : 'text-[#EFE6D4]/75';
                return (
                  <tr
                    key={r.id}
                    className={
                      r.isPlayer
                        ? 'bg-[#C75B21]/26 ring-1 ring-inset ring-[#F2C200]/75'
                        : 'hover:bg-[#2A2320]/45'
                    }
                  >
                    <td className={`py-2.5 pl-2.5 pr-2 font-display font-black text-xl tabular-nums ${posColor}`}>
                      P{r.position}
                    </td>
                    <td className="py-2.5 pr-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-2.5 h-4 shrink-0 border border-[#EFE6D4]/25"
                          style={{ backgroundColor: r.color }}
                        />
                        <span className="font-display font-bold text-lg text-[#EFE6D4] truncate">
                          {r.name}
                        </span>
                        {r.isPlayer && (
                          <span className="font-mono-hud text-[9px] font-bold tracking-[0.16em] px-1.5 py-0.5 bg-[#F2C200] text-[#0D0A08] shrink-0">
                            YOU
                          </span>
                        )}
                        <span className="hidden sm:inline font-mono-hud text-[10px] text-[#EFE6D4]/60 truncate">
                          {r.archetypeLabel}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono-hud text-xs tabular-nums">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {isFastest && (
                          <span className="font-mono-hud text-[9px] font-bold tracking-[0.1em] px-1 py-0.5 bg-[#F2C200]/20 border border-[#F2C200]/65 text-[#F2C200]">
                            BEST
                          </span>
                        )}
                        <span className={isFastest ? 'text-[#F2C200] font-bold' : 'text-[#EFE6D4]/85'}>
                          {formatRaceTime(r.bestLap)}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 pl-2 pr-2.5 text-right font-mono-hud text-xs text-[#EFE6D4] tabular-nums font-bold">
                      {r.finished ? formatRaceTime(r.totalTime) : 'RACING'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <button
            type="button"
            data-start="true"
            onClick={onRestart}
            className="wasteland-btn btn-machined group flex-1 py-3.5 bg-[#C75B21] hover:bg-[#DC6D2E] text-[#0D0A08] font-display font-black text-2xl leading-none tracking-[0.14em] flex items-center justify-center gap-2.5"
          >
            <IconRotateCcw className="w-4 h-4 transition-transform duration-150 group-hover:-rotate-12" />
            RACE AGAIN
          </button>
          <button
            type="button"
            onClick={onNextMap}
            className="wasteland-btn btn-machined flex-1 py-3.5 bg-[#F2C200] hover:bg-[#ffcf1a] text-[#0D0A08] font-display font-black text-2xl leading-none tracking-[0.12em] flex items-center justify-center gap-2"
          >
            <IconMap className="w-4 h-4" />
            {nextMapName}
          </button>
          <button
            type="button"
            onClick={onMenu}
            className="wasteland-btn px-6 py-3.5 bg-[#0D0A08]/85 border border-[#EFE6D4]/32 hover:border-[#EFE6D4] text-[#EFE6D4] font-display font-bold text-xl leading-none tracking-[0.14em] flex items-center justify-center gap-2"
          >
            <IconHome className="w-4 h-4" />
            MENU
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Professional Aerospace / Motorsport Loading Screen ── */

export interface LoadingScreenProps {
  progress: { stage: string; pct: number; done: boolean };
  mapName?: string;
  mapLength?: string;
  mapPlanet?: string;
}

export function LoadingScreen({
  progress,
  mapName = 'CRATER CIRCUIT',
  mapLength = '2.9 KM',
  mapPlanet = 'MOON',
}: LoadingScreenProps) {
  const clampedPct = Math.max(0, Math.min(100, Math.round(progress.pct)));
  const isComplete = progress.done || clampedPct >= 100;
  const stages = [
    { id: '01', label: 'GRAPHICS PIPELINE', minPct: 24 },
    { id: '02', label: 'TERRAIN & CIRCUIT', minPct: 50 },
    { id: '03', label: 'VEHICLES & PHYSICS', minPct: 72 },
    { id: '04', label: 'SYSTEMS CHECK', minPct: 96 },
  ];

  return (
    <div
      className={`loading-screen-shell fixed inset-0 z-50 flex flex-col justify-between bg-[#07080A] px-6 py-6 sm:px-10 sm:py-8 select-none overflow-hidden transition-all duration-500 ${
        progress.done ? 'opacity-0 scale-[1.015] pointer-events-none' : 'opacity-100 scale-100'
      }`}
      aria-hidden={progress.done}
      role="status"
      aria-live="polite"
    >
      {/* Subtle precision calibration grid & dark studio ambient light (ZERO pink/neon!) */}
      <div
        className="pointer-events-none fixed inset-0 opacity-[0.045]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(237,232,223,0.6) 1px, transparent 1px), linear-gradient(to bottom, rgba(237,232,223,0.6) 1px, transparent 1px)',
          backgroundSize: '64px 64px',
        }}
      />
      <div
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            'radial-gradient(ellipse 56% 44% at 50% 48%, rgba(217,107,39,0.09) 0%, rgba(7,8,10,0) 70%)',
        }}
      />

      {/* Minimal top aerospace bar */}
      <header className="relative z-10 flex items-center justify-between border-b border-[#EDE8DF]/10 pb-3.5 font-mono-hud text-[10px] tracking-[0.2em] text-[#EDE8DF]/58">
        <div className="flex items-center gap-2.5">
          <span
            className={`w-1.5 h-1.5 rounded-full transition-colors ${
              isComplete ? 'bg-[#48B87E]' : 'bg-[#F2C200] loading-status-pulse'
            }`}
          />
          <span className="text-[#EDE8DF]/86 font-semibold">APEX ZERO GP</span>
          <span className="hidden sm:inline text-[#EDE8DF]/30">/</span>
          <span className="hidden sm:inline">MOTORSPORT SIMULATION</span>
        </div>
        <span className="tabular-nums">WEBGL2 · ACES FILMIC</span>
      </header>

      {/* Clean centerpiece wordmark + ultra-smooth GPU progress rail */}
      <div className="relative z-10 my-auto mx-auto w-full max-w-[560px] flex flex-col items-start">
        <div className="flex items-center gap-3 mb-4">
          <svg viewBox="0 0 64 42" className="w-10 h-7 overflow-visible shrink-0" aria-hidden="true">
            <path
              className="az-mark-draw"
              d="M6 38 L28 4 L40 4 L18 38 Z M34 38 L46 18 L58 18 L46 38 Z"
              fill="none"
              stroke="#F2C200"
              strokeWidth="2.4"
              strokeLinejoin="miter"
            />
            <polygon points="10,36 29,6 37,6 18,36" fill="#D96B27" fillOpacity="0.92" />
          </svg>
          <div className="flex flex-col">
            <span className="font-mono-hud text-[9.5px] tracking-[0.24em] text-[#F2C200] font-semibold">
              {mapPlanet} · {mapLength}
            </span>
            <span className="font-mono-hud text-[11px] tracking-[0.16em] text-[#EDE8DF]/72">
              {mapName}
            </span>
          </div>
        </div>

        <h1 className="font-display font-black text-[clamp(3.6rem,8.5vw,5.8rem)] leading-[0.84] tracking-[0.03em] text-[#EDE8DF]">
          APEX <span className="text-[#F2C200]">ZERO</span>{' '}
          <span className="text-[#D96B27] font-extrabold text-[0.7em]">GP</span>
        </h1>

        <div className="w-full mt-10">
          <div className="flex items-baseline justify-between gap-4 mb-2.5">
            <span className="font-mono-hud text-[11px] tracking-[0.18em] text-[#EDE8DF]/82 uppercase truncate">
              {isComplete ? 'READY FOR LAUNCH' : progress.stage || 'INITIALIZING'}
            </span>
            <span className="font-mono-hud text-2xl font-bold text-[#EDE8DF] tabular-nums shrink-0 leading-none">
              {String(clampedPct).padStart(2, '0')}
              <span className="text-[#F2C200] text-sm ml-0.5">%</span>
            </span>
          </div>

          {/* Razor-thin GPU-composited progress rail */}
          <div
            className="relative w-full h-[3px] bg-[#1C2026] overflow-hidden"
            role="progressbar"
            aria-valuenow={clampedPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Loading progress"
          >
            <div
              className="az-progress-gpu absolute inset-0 bg-gradient-to-r from-[#D96B27] via-[#F2C200] to-[#EDE8DF]"
              style={{ transform: `scaleX(${clampedPct / 100})` }}
            />
          </div>

          {/* Clean 4-column phase indicator strip */}
          <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-[#EDE8DF]/10">
            {stages.map((st, idx) => {
              const done = clampedPct >= st.minPct || isComplete;
              const active = !done && (idx === 0 || clampedPct >= stages[idx - 1].minPct);
              return (
                <div key={st.id} className="flex flex-col gap-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`w-1.5 h-1.5 transition-colors duration-200 ${
                        done
                          ? 'bg-[#48B87E]'
                          : active
                            ? 'bg-[#F2C200] loading-status-pulse'
                            : 'bg-[#EDE8DF]/20'
                      }`}
                    />
                    <span
                      className={`font-mono-hud text-[9px] tracking-[0.14em] tabular-nums ${
                        done ? 'text-[#48B87E]' : active ? 'text-[#F2C200]' : 'text-[#EDE8DF]/38'
                      }`}
                    >
                      {st.id}
                    </span>
                  </div>
                  <span
                    className={`font-mono-hud text-[9px] tracking-[0.1em] truncate transition-colors duration-200 ${
                      done ? 'text-[#EDE8DF]/88' : active ? 'text-[#EDE8DF]' : 'text-[#EDE8DF]/36'
                    }`}
                  >
                    {st.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Minimal footer telemetry */}
      <footer className="relative z-10 flex items-center justify-between border-t border-[#EDE8DF]/10 pt-3.5 font-mono-hud text-[9.5px] tracking-[0.18em] text-[#EDE8DF]/45">
        <span>FRAME BOOSTER · [F]</span>
        <span className="hidden sm:inline">FULL INTERIOR MAP · [TAB]</span>
        <span>EXPLORE MODE · [E]</span>
      </footer>
    </div>
  );
}
