import type { ReactNode } from 'react';
import type { FrameBoostMode, MapId, PlayerVehicleId } from '../game/types';
import { getCircuitVectorLoop, getVehiclePiBadge } from './horizonUi';

export type HorizonTopTab = 'campaign' | 'garage' | 'explore' | 'online' | 'settings';

export const FRAME_BOOST_SHORT: Record<FrameBoostMode, string> = {
  off: 'OFF',
  balanced: 'BAL',
  turbo: 'TURBO',
  max: 'MAX',
};

export function IconStar({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-current`} aria-hidden="true">
      <polygon points="12,2.5 14.9,8.7 21.7,9.5 16.6,14.1 18,20.9 12,17.4 6,20.9 7.4,14.1 2.3,9.5 9.1,8.7" />
    </svg>
  );
}

export function IconBolt({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-current`} aria-hidden="true">
      <polygon points="13,2 4,14 11,14 10,22 20,10 13,10" />
    </svg>
  );
}

export function WhiteVectorTrack({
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
        stroke="rgba(0,0,0,0.48)"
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
        <g
          transform={`translate(${loop.startX.toFixed(1)},${loop.startY.toFixed(1)}) rotate(${loop.arrowAngleDeg.toFixed(1)})`}
        >
          <polygon points="6,0 -4,-4.5 -1.8,0 -4,4.5" fill="#FFFFFF" stroke="rgba(0,0,0,0.5)" strokeWidth="0.9" />
        </g>
      )}
    </svg>
  );
}

export function HorizonPiBadge({ vehicleId }: { vehicleId: PlayerVehicleId | string }) {
  const pi = getVehiclePiBadge(vehicleId);
  return (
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
  );
}

interface HorizonTopNavProps {
  activeTab: HorizonTopTab;
  credits?: number;
  driverLevel?: number;
  frameBoost?: FrameBoostMode;
  onSelectTab: (tab: HorizonTopTab) => void;
  onCycleFrameBoost?: () => void;
  onOpenControls?: () => void;
  rightActionLabel?: string;
  onRightAction?: () => void;
}

const NAV_ITEMS: Array<{ id: HorizonTopTab; label: string }> = [
  { id: 'campaign', label: 'CAMPAIGN' },
  { id: 'garage', label: 'GARAGE' },
  { id: 'explore', label: 'EXPLORE' },
  { id: 'online', label: 'ONLINE' },
  { id: 'settings', label: 'SETTINGS' },
];

export function HorizonTopNav({
  activeTab,
  credits = 50000,
  driverLevel = 1,
  frameBoost = 'balanced',
  onSelectTab,
  onCycleFrameBoost,
  onOpenControls,
  rightActionLabel = 'SETTINGS',
  onRightAction,
}: HorizonTopNavProps) {
  return (
    <header className="relative z-10 hz-enter-nav flex items-start justify-between gap-4 shrink-0">
      <nav
        aria-label="Primary menu"
        className="pointer-events-auto flex items-center gap-3 sm:gap-5 pt-0.5 pb-2 whitespace-nowrap overflow-x-auto az-mobile-scroll"
      >
        <span className="hz-bumper hidden sm:inline-flex" aria-hidden="true">
          LB
        </span>
        {NAV_ITEMS.map((item) => {
          const isActive = item.id === activeTab;
          return (
            <button
              key={item.id}
              type="button"
              data-active={isActive ? 'true' : 'false'}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelectTab(item.id)}
              className={`hz-nav-tab font-mono-hud text-[12px] sm:text-[13px] tracking-[0.09em] ${
                isActive ? 'font-bold text-white' : 'font-medium text-white/74 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          );
        })}
        <span className="hz-bumper hidden sm:inline-flex" aria-hidden="true">
          RB
        </span>
      </nav>

      <div className="az-title-utils pointer-events-auto flex flex-col items-end gap-1.5 shrink-0">
        <div className="flex items-center gap-2.5 text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] font-mono-hud text-[13px] sm:text-[14px] font-bold tracking-[0.04em] tabular-nums">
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

        <div className="flex items-center gap-2.5 text-[10px] font-mono-hud font-semibold tracking-[0.11em] text-white/94 bg-black/52 border border-white/14 px-2.5 py-1 rounded-[4px] shadow-md">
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
          {onOpenControls && (
            <button type="button" onClick={onOpenControls} className="inline-flex items-center gap-1.5 hover:text-white">
              <span className="hz-btn-glyph border border-[#E8C536] text-[#E8C536] bg-black/55">Y</span>
              <span className="hidden sm:inline">CONTROLS</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => (onRightAction ? onRightAction() : onSelectTab('settings'))}
            className="inline-flex items-center gap-1.5 hover:text-white"
          >
            <span className="hz-btn-glyph border border-[#4EA8FF] text-[#4EA8FF] bg-black/55">X</span>
            <span className="hidden sm:inline">{rightActionLabel}</span>
          </button>
        </div>
      </div>
    </header>
  );
}

export interface LegendItem {
  key: string;
  color: string;
  label: string;
  onClick?: () => void;
}

export function HorizonFooter({
  items,
  rightContent,
}: {
  items: LegendItem[];
  rightContent?: ReactNode;
}) {
  return (
    <footer className="relative z-10 hz-enter-strip flex items-end justify-between gap-4 pt-1 shrink-0">
      <div className="pointer-events-auto flex flex-wrap items-center gap-3 sm:gap-4 text-[10px] sm:text-[10.5px] font-mono-hud font-semibold tracking-[0.11em] text-white/90 drop-shadow-[0_1px_6px_rgba(0,0,0,0.92)]">
        {items.map((it) => {
          const isWide = it.key.length > 1;
          const badge = (
            <span
              className={`hz-btn-glyph border bg-black/50 ${isWide ? '!w-auto px-1.5 text-[8.5px]' : ''}`}
              style={{ borderColor: it.color, color: it.color }}
            >
              {it.key}
            </span>
          );
          return it.onClick ? (
            <button
              key={it.label}
              type="button"
              onClick={it.onClick}
              className="inline-flex items-center gap-1.5 hover:text-white active:scale-95 transition-transform duration-100"
            >
              {badge}
              {it.label}
            </button>
          ) : (
            <span key={it.label} className="inline-flex items-center gap-1.5 opacity-88">
              {badge}
              {it.label}
            </span>
          );
        })}
      </div>
      {rightContent && <div className="pointer-events-auto flex items-center gap-2.5 shrink-0">{rightContent}</div>}
    </footer>
  );
}
