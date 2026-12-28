import { useState } from 'react';
import { formatRaceTime } from '../game/raceState';
import {
  DIFFICULTIES,
  PLAYER_PAINTS,
  PLAYER_VEHICLES,
  TRACK_MAPS,
  type CarFinishSettings,
  type DifficultyId,
  type FrameBoostMode,
  type MapId,
  type MapRecord,
  type PlayerPaintId,
  type PlayerVehicleId,
} from '../game/types';
import { VEHICLE_DISPLAY_SPECS } from '../visuals/carMaterials';
import { CIRCUIT_ART_URL, CIRCUIT_SHORT_LABEL, getVehiclePiBadge } from './horizonUi';
import {
  HorizonFooter,
  HorizonTopNav,
  type HorizonTopTab,
} from './HorizonChrome';

type GarageView = 'overview' | 'cars' | 'paints' | 'wear' | 'tuning' | 'collection';

interface GarageScreenProps {
  mapId: MapId;
  bestRecordsByMap?: Partial<Record<MapId, MapRecord>>;
  difficulty: DifficultyId;
  paint: PlayerPaintId;
  vehicle: PlayerVehicleId;
  carFinish: CarFinishSettings;
  credits: number;
  driverLevel: number;
  frameBoost: FrameBoostMode;
  vehicleLoading?: boolean;
  vehicleProgress?: number;
  vehicleError?: string | null;
  onSelectMap: (id: MapId) => void;
  onSelectDifficulty: (id: DifficultyId) => void;
  onSelectPaint: (id: PlayerPaintId) => void;
  onSelectVehicle: (id: PlayerVehicleId) => void;
  onChangeCarFinish: (partial: Partial<CarFinishSettings>) => void;
  onSelectTab: (tab: HorizonTopTab) => void;
  onCycleFrameBoost?: () => void;
  onOpenControls: () => void;
  onLaunch: () => void;
  onExplore: () => void;
  onBack: () => void;
}

function IconWrenchSmall({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2" aria-hidden="true">
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
    </svg>
  );
}

function IconSpray({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="1.9" aria-hidden="true">
      <rect x="6" y="9" width="9" height="12" rx="1.5" />
      <path d="M8.5 9V6.5h4V9" />
      <path d="M10.5 6.5V4" />
      <circle cx="17.5" cy="5.5" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="20" cy="4" r="0.7" fill="currentColor" stroke="none" />
      <circle cx="20" cy="7" r="0.7" fill="currentColor" stroke="none" />
    </svg>
  );
}

function IconArmor({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="1.9" aria-hidden="true">
      <path d="M12 3l8 3v6c0 5-3.4 8.4-8 9-4.6-.6-8-4-8-9V6l8-3z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  );
}

function IconCollection({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="1.9" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M7 9h4M7 13h10M7 17h6" />
    </svg>
  );
}

export function GarageScreen({
  mapId,
  bestRecordsByMap = {},
  difficulty,
  paint,
  vehicle,
  carFinish,
  credits,
  driverLevel,
  frameBoost,
  vehicleLoading = false,
  vehicleProgress = 0,
  vehicleError = null,
  onSelectMap,
  onSelectDifficulty,
  onSelectPaint,
  onSelectVehicle,
  onChangeCarFinish,
  onSelectTab,
  onCycleFrameBoost,
  onOpenControls,
  onLaunch,
  onExplore,
  onBack,
}: GarageScreenProps) {
  const [view, setView] = useState<GarageView>('overview');
  const activeVehicle = PLAYER_VEHICLES.find((v) => v.id === vehicle) ?? PLAYER_VEHICLES[0];
  const specs = VEHICLE_DISPLAY_SPECS[activeVehicle.id] ?? VEHICLE_DISPLAY_SPECS.war_rig;
  const pi = getVehiclePiBadge(activeVehicle.id);
  const activeMap = TRACK_MAPS.find((m) => m.id === mapId) ?? TRACK_MAPS[0];
  const clampedProgress = Math.max(0, Math.min(100, Math.round(vehicleProgress)));

  const derivedMetrics = [
    { label: 'SPEED', val: (specs.topSpeed / 10).toFixed(1), pct: specs.topSpeed },
    { label: 'HANDLING', val: (((specs.topSpeed * 0.45 + specs.torque * 0.45) / 10)).toFixed(1), pct: Math.min(100, specs.topSpeed * 0.45 + specs.torque * 0.45) },
    { label: 'ACCELERATION', val: (specs.torque / 10).toFixed(1), pct: specs.torque },
    { label: 'LAUNCH', val: (Math.min(100, specs.torque * 0.85 + 12) / 10).toFixed(1), pct: Math.min(100, specs.torque * 0.85 + 12) },
    { label: 'BRAKING', val: (Math.min(100, 100 - specs.armor * 0.25) / 10).toFixed(1), pct: Math.min(100, 100 - specs.armor * 0.25) },
    { label: 'OFFROAD', val: (Math.min(100, specs.armor * 0.55 + specs.torque * 0.42) / 10).toFixed(1), pct: Math.min(100, specs.armor * 0.55 + specs.torque * 0.42) },
  ];

  const handleBackAction = () => {
    if (view !== 'overview') setView('overview');
    else onBack();
  };

  return (
    <div className="az-select-shell pointer-events-none fixed inset-0 z-20 flex flex-col justify-between px-4 sm:px-7 md:px-10 py-3.5 sm:py-5 overflow-y-auto select-none">
      {/* Warm left-half scrim keeps right 50% live 3D car showroom gleaming & draggable! */}
      <div
        className="pointer-events-none fixed inset-y-0 left-0 w-[64%] -z-10"
        style={{
          background:
            'linear-gradient(90deg, rgba(16,12,10,0.80) 0%, rgba(18,14,11,0.52) 56%, rgba(18,14,11,0) 100%)',
        }}
      />
      <div
        className="pointer-events-none fixed inset-x-0 top-0 h-24 -z-10"
        style={{
          background: 'linear-gradient(180deg, rgba(8,8,10,0.72) 0%, rgba(8,8,10,0) 100%)',
        }}
      />
      <div
        className="pointer-events-none fixed inset-x-0 bottom-0 h-24 -z-10"
        style={{
          background: 'linear-gradient(0deg, rgba(8,8,10,0.74) 0%, rgba(8,8,10,0) 100%)',
        }}
      />

      <HorizonTopNav
        activeTab="garage"
        credits={credits}
        driverLevel={driverLevel}
        frameBoost={frameBoost}
        onSelectTab={onSelectTab}
        onCycleFrameBoost={onCycleFrameBoost}
        onOpenControls={onOpenControls}
      />

      {/* Left-Half Showroom Deck (Right ~50% open for live 3D orbit!) */}
      <div className="pointer-events-auto w-full max-w-[540px] flex flex-col justify-center my-auto py-2 gap-2.5">
        <div className="hz-enter-hero">
          <span className="inline-block px-2 py-0.5 bg-[#E85A24] text-white font-mono-hud text-[9px] font-bold tracking-[0.14em] rounded-[2px]">
            APEX DIVISION // FESTIVAL OUTPOST
          </span>
          <h1 className="font-display italic font-black text-[clamp(2.5rem,4.9vw,3.9rem)] leading-[0.86] text-white drop-shadow-[0_4px_18px_rgba(0,0,0,0.7)] mt-1">
            GARAGE
          </h1>
          <p className="font-mono-hud text-[9.5px] tracking-[0.11em] text-white/74 mt-1">
            MANAGE, CUSTOMIZE, AND UPGRADE YOUR WASTELAND FLEET
          </p>
        </div>

        {/* Live Vehicle Spec Card */}
        <div className="hz-enter-card hz-card rounded-[6px] p-3.5 sm:p-4">
          <div key={activeVehicle.id} className="hz-hero-swap flex items-start justify-between gap-2 pb-2 border-b border-white/12">
            <div className="min-w-0">
              <div className="font-display font-black text-2xl sm:text-[1.72rem] leading-none text-white truncate">
                {activeVehicle.label}
              </div>
              <div className="font-mono-hud text-[8.5px] tracking-[0.12em] text-white/64 mt-1">
                {specs.classLabel} // #{activeVehicle.number}
              </div>
            </div>
            <div className="hz-pi-badge inline-flex items-stretch overflow-hidden rounded-[2px] border border-white/55 shrink-0">
              <span
                className="px-2 py-0.5 font-display font-black italic text-lg leading-none text-white flex items-center"
                style={{ backgroundColor: pi.tierBg }}
              >
                {pi.tier}
              </span>
              <span className="px-2.5 py-0.5 bg-[#F4F3EE] font-display font-black text-lg leading-none text-[#141518] tabular-nums flex items-center">
                {pi.score}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-5 gap-y-1.5 pt-2.5">
            {derivedMetrics.map((m) => (
              <div key={m.label} className="space-y-0.5">
                <div className="flex items-center justify-between font-mono-hud text-[8.5px] tracking-[0.08em]">
                  <span className="text-white/70">{m.label}</span>
                  <span className="text-white font-bold tabular-nums">{m.val}</span>
                </div>
                <div className="h-[3px] w-full bg-white/14 overflow-hidden">
                  <div
                    className="hz-bar-gpu h-full w-full bg-[#F4F3EE]"
                    style={{ transform: `scaleX(${Math.max(0.02, m.pct / 100)})` }}
                  />
                </div>
              </div>
            ))}
          </div>

          {vehicleLoading && (
            <div className="mt-2.5 pt-2 border-t border-white/12">
              <div className="flex items-center justify-between font-mono-hud text-[9px] text-[#F2C200] mb-1">
                <span>LOADING 3D MODEL</span>
                <span className="tabular-nums">{clampedProgress}%</span>
              </div>
              <div className="h-1.5 bg-white/12 overflow-hidden rounded-[1px]">
                <div
                  className="hz-bar-gpu h-full w-full bg-[#E85A24]"
                  style={{ transform: `scaleX(${Math.max(0.04, clampedProgress / 100)})` }}
                />
              </div>
            </div>
          )}

          {!vehicleLoading && vehicleError && (
            <div role="alert" className="mt-2.5 px-2.5 py-1.5 bg-[#9A2E1A]/40 border border-[#E85A24] font-mono-hud text-[9.5px] text-white">
              {vehicleError}
            </div>
          )}
        </div>

        {/* Overview Tiles OR Active Customization Panel */}
        <div key={view} className="hz-panel-swap">
        {view === 'overview' && (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setView('cars')}
                className="hz-card ring-1 ring-white/80 rounded-[6px] p-3 text-left flex flex-col justify-between h-[108px] hover:ring-[#E85A24] transition-shadow relative overflow-hidden"
              >
                <img
                  src={CIRCUIT_ART_URL[activeMap.id]}
                  alt=""
                  aria-hidden="true"
                  className="absolute inset-0 w-full h-full object-cover opacity-26 pointer-events-none"
                />
                <span className="relative font-display font-black text-2xl leading-none text-white">
                  MY CARS
                </span>
                <span className="relative inline-flex items-center gap-1.5 font-mono-hud text-[9px] font-bold tracking-[0.1em] text-white/90">
                  <span className="hz-btn-glyph border border-[#4CD964] text-[#4CD964] bg-black/55">A</span>
                  {PLAYER_VEHICLES.length} CARS READY
                </span>
              </button>

              <button
                type="button"
                onClick={() => setView('tuning')}
                className="hz-tile-dark rounded-[6px] p-3 text-left flex flex-col justify-between h-[108px]"
              >
                <div className="flex justify-end">
                  <IconWrenchSmall className="w-6 h-6 text-white/90" />
                </div>
                <div>
                  <div className="font-display font-black text-xl leading-none text-white">
                    UPGRADES &amp; TUNING
                  </div>
                  <div className="font-mono-hud text-[8px] tracking-[0.08em] text-white/62 mt-0.5">
                    {DIFFICULTIES[difficulty].label} PACK · {CIRCUIT_SHORT_LABEL[activeMap.id]}
                  </div>
                </div>
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setView('paints')}
                className="hz-tile-dark rounded-[6px] p-2.5 text-left flex flex-col justify-between h-[84px]"
              >
                <div className="flex justify-end">
                  <IconSpray className="w-5 h-5 text-white/88" />
                </div>
                <div>
                  <div className="font-display font-black text-[1.08rem] leading-none text-white">
                    DESIGNS &amp; PAINTS
                  </div>
                  <div className="font-mono-hud text-[7.5px] tracking-[0.06em] text-white/62 mt-0.5 truncate">
                    {PLAYER_PAINTS.find((p) => p.id === paint)?.label ?? 'PAINT'}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setView('wear')}
                className="hz-tile-dark rounded-[6px] p-2.5 text-left flex flex-col justify-between h-[84px]"
              >
                <div className="flex justify-end">
                  <IconArmor className="w-5 h-5 text-white/88" />
                </div>
                <div>
                  <div className="font-display font-black text-[1.08rem] leading-none text-white">
                    RUST &amp; MUD WEAR
                  </div>
                  <div className="font-mono-hud text-[7.5px] tracking-[0.06em] text-white/62 mt-0.5 tabular-nums">
                    R{Math.round(carFinish.rustLevel * 100)} · M{Math.round(carFinish.mudLevel * 100)} · G{Math.round(carFinish.glossLevel * 100)}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setView('collection')}
                className="hz-tile-dark rounded-[6px] p-2.5 text-left flex flex-col justify-between h-[84px]"
              >
                <div className="flex justify-end">
                  <IconCollection className="w-5 h-5 text-white/88" />
                </div>
                <div>
                  <div className="font-display font-black text-[1.08rem] leading-none text-white">
                    CAR COLLECTION
                  </div>
                  <div className="font-mono-hud text-[7.5px] tracking-[0.06em] text-white/62 mt-0.5">
                    ALL {PLAYER_VEHICLES.length} BUILDS
                  </div>
                </div>
              </button>
            </div>
          </div>
        )}

        {view === 'cars' && (
          <div className="hz-card rounded-[6px] p-3 space-y-2.5">
            <div className="flex items-center justify-between border-b border-white/12 pb-1.5">
              <span className="font-mono-hud text-[10px] font-bold tracking-[0.14em] text-[#E85A24]">
                MY CARS ({PLAYER_VEHICLES.length})
              </span>
              <button
                type="button"
                onClick={() => setView('overview')}
                className="font-mono-hud text-[9.5px] text-white/75 hover:text-white"
              >
                ← OVERVIEW
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5 max-h-[188px] overflow-y-auto pr-0.5">
              {PLAYER_VEHICLES.map((v) => {
                const active = v.id === vehicle;
                const vPi = getVehiclePiBadge(v.id);
                return (
                  <button
                    key={v.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSelectVehicle(v.id)}
                    className={`rounded-[4px] p-2 border text-left transition-colors ${
                      active
                        ? 'bg-[#F4F3EE] border-white text-[#141518]'
                        : 'bg-black/45 border-white/16 text-white hover:border-white/55'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-display font-black text-[1rem] leading-none truncate">
                        {v.shortLabel}
                      </span>
                      <span
                        className="font-mono-hud text-[7.5px] font-bold px-1 rounded-[2px] text-white"
                        style={{ backgroundColor: vPi.tierBg }}
                      >
                        {vPi.tier}
                      </span>
                    </div>
                    <div className={`font-mono-hud text-[8px] mt-1 truncate ${active ? 'text-[#141518]/72' : 'text-white/58'}`}>
                      {v.tag}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {view === 'paints' && (
          <div className="hz-card rounded-[6px] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between border-b border-white/12 pb-1.5">
              <span className="font-mono-hud text-[10px] font-bold tracking-[0.14em] text-[#E85A24]">
                DESIGNS &amp; METALLIC PAINTS
              </span>
              <button type="button" onClick={() => setView('overview')} className="font-mono-hud text-[9.5px] text-white/75 hover:text-white">
                ← OVERVIEW
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {PLAYER_PAINTS.map((p) => {
                const active = p.id === paint;
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSelectPaint(p.id)}
                    className={`rounded-[4px] p-2 border text-left transition-colors ${
                      active
                        ? 'bg-[#F4F3EE] border-white text-[#141518]'
                        : 'bg-black/45 border-white/18 text-white hover:border-white/55'
                    }`}
                  >
                    <div className="flex w-full h-6 rounded-[2px] overflow-hidden border border-black/25">
                      <span className="flex-1 metal-chip-sheen" style={{ backgroundColor: p.bodyHex }} />
                      <span className="w-2.5" style={{ backgroundColor: p.stripeHex }} />
                      <span className="w-3" style={{ backgroundColor: p.accentHex }} />
                    </div>
                    <div className="font-mono-hud text-[9px] font-bold tracking-[0.06em] mt-1.5 truncate">
                      {p.label}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {view === 'wear' && (
          <div className="hz-card rounded-[6px] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between border-b border-white/12 pb-1.5">
              <span className="font-mono-hud text-[10px] font-bold tracking-[0.14em] text-[#E85A24]">
                RUST, MUD &amp; CLEARCOAT SHADER
              </span>
              <button type="button" onClick={() => setView('overview')} className="font-mono-hud text-[9.5px] text-white/75 hover:text-white">
                ← OVERVIEW
              </button>
            </div>
            {([
              { key: 'rustLevel' as const, label: 'RUST & OXIDE', val: carFinish.rustLevel, presets: [{ l: 'CLEAN', v: 0.1 }, { l: 'WORN', v: 0.62 }, { l: 'HEAVY', v: 1.0 }] },
              { key: 'mudLevel' as const, label: 'TIRE MUD & CLAY', val: carFinish.mudLevel, presets: [{ l: 'DRY', v: 0.12 }, { l: 'TRAIL', v: 0.65 }, { l: 'CAKED', v: 1.0 }] },
              { key: 'glossLevel' as const, label: 'CLEARCOAT REFL', val: carFinish.glossLevel, presets: [{ l: 'MATTE', v: 0.18 }, { l: 'SATIN', v: 0.6 }, { l: 'MIRROR', v: 1.0 }] },
            ]).map((ctrl) => (
              <div key={ctrl.key} className="space-y-1">
                <div className="flex items-center justify-between font-mono-hud text-[9px]">
                  <span className="text-white/86">{ctrl.label}</span>
                  <div className="flex items-center gap-1">
                    {ctrl.presets.map((pr) => (
                      <button
                        key={pr.l}
                        type="button"
                        onClick={() => onChangeCarFinish({ [ctrl.key]: pr.v })}
                        className={`px-1.5 py-0.5 text-[7.5px] rounded-[2px] border ${
                          Math.abs(ctrl.val - pr.v) < 0.08
                            ? 'bg-[#E85A24] border-[#E85A24] text-white font-bold'
                            : 'bg-black/45 border-white/16 text-white/72 hover:text-white'
                        }`}
                      >
                        {pr.l}
                      </button>
                    ))}
                    <span className="w-8 text-right text-white font-bold tabular-nums">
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
                  onChange={(e) => onChangeCarFinish({ [ctrl.key]: parseFloat(e.target.value) })}
                  className="hz-slider"
                />
              </div>
            ))}
          </div>
        )}

        {view === 'tuning' && (
          <div className="hz-card rounded-[6px] p-3.5 space-y-3">
            <div className="flex items-center justify-between border-b border-white/12 pb-1.5">
              <span className="font-mono-hud text-[10px] font-bold tracking-[0.14em] text-[#E85A24]">
                RACE SETUP &amp; CIRCUIT
              </span>
              <button type="button" onClick={() => setView('overview')} className="font-mono-hud text-[9.5px] text-white/75 hover:text-white">
                ← OVERVIEW
              </button>
            </div>
            <div>
              <div className="font-mono-hud text-[9px] text-white/62 mb-1.5">AI PACK AGGRESSION</div>
              <div className="grid grid-cols-3 gap-1.5">
                {(['rookie', 'pro', 'warlord'] as DifficultyId[]).map((id) => {
                  const active = difficulty === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onSelectDifficulty(id)}
                      className={`py-2 rounded-[4px] font-display font-black text-lg tracking-wide border ${
                        active ? 'bg-[#F4F3EE] border-white text-[#141518]' : 'bg-black/45 border-white/18 text-white/84'
                      }`}
                    >
                      {DIFFICULTIES[id].label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <div className="font-mono-hud text-[9px] text-white/62 mb-1.5">ACTIVE CIRCUIT</div>
              <div className="grid grid-cols-4 gap-1">
                {TRACK_MAPS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onSelectMap(m.id)}
                    className={`py-1.5 rounded-[3px] font-mono-hud text-[8.5px] font-bold border ${
                      m.id === mapId
                        ? 'bg-[#E85A24] border-[#E85A24] text-white'
                        : 'bg-black/45 border-white/16 text-white/78 hover:text-white'
                    }`}
                  >
                    {CIRCUIT_SHORT_LABEL[m.id]}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {view === 'collection' && (
          <div className="hz-card rounded-[6px] p-3.5 space-y-2">
            <div className="flex items-center justify-between border-b border-white/12 pb-1.5">
              <span className="font-mono-hud text-[10px] font-bold tracking-[0.14em] text-[#E85A24]">
                CIRCUIT RECORDS ({TRACK_MAPS.filter((m) => bestRecordsByMap[m.id]?.raceTime).length}/{TRACK_MAPS.length})
              </span>
              <button type="button" onClick={() => setView('overview')} className="font-mono-hud text-[9.5px] text-white/75 hover:text-white">
                ← OVERVIEW
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5 max-h-[168px] overflow-y-auto">
              {TRACK_MAPS.map((m) => {
                const rec = bestRecordsByMap[m.id];
                return (
                  <div key={m.id} className="px-2.5 py-1.5 rounded-[4px] bg-black/42 border border-white/12 flex items-center justify-between font-mono-hud text-[9px]">
                    <span className="text-white/88 font-bold">{CIRCUIT_SHORT_LABEL[m.id]}</span>
                    <span className="text-[#F2C200] tabular-nums">
                      {rec?.raceTime ? formatRaceTime(rec.raceTime) : '--:--'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Action Bar */}
        </div>
        <div className="hz-enter-strip grid grid-cols-4 gap-2 pt-0.5">
          <button
            type="button"
            onClick={handleBackAction}
            className="hz-tile-dark rounded-[4px] py-2 font-mono-hud text-[10px] font-bold tracking-[0.1em] text-white"
          >
            {view === 'overview' ? 'BACK' : 'MENU'}
          </button>
          <button
            type="button"
            onClick={onExplore}
            className="hz-tile-dark rounded-[4px] py-2 font-mono-hud text-[10px] font-bold tracking-[0.1em] text-white"
          >
            EXPLORE
          </button>
          <button
            type="button"
            data-start="true"
            onClick={onLaunch}
            className="hz-cta-orange col-span-2 rounded-[4px] py-2 bg-[#E85A24] hover:bg-[#F36B36] text-white font-mono-hud text-[11px] font-bold tracking-[0.12em] flex items-center justify-center gap-1.5"
          >
            <span className="hz-btn-glyph bg-white/18 border border-white/85 text-white">A</span>
            RACE {CIRCUIT_SHORT_LABEL[activeMap.id]}
          </button>
        </div>
      </div>

      <HorizonFooter
        items={[
          { key: 'A', color: '#4CD964', label: 'SELECT', onClick: () => (view === 'overview' ? setView('cars') : onLaunch()) },
          { key: 'B', color: '#FF5E57', label: 'BACK', onClick: handleBackAction },
          { key: 'X', color: '#4EA8FF', label: 'PAINTS', onClick: () => setView('paints') },
          { key: 'Y', color: '#E8C536', label: 'CONTROLS', onClick: onOpenControls },
          { key: 'DRAG', color: '#FFFFFF', label: 'ROTATE CAMERA' },
        ]}
      />
    </div>
  );
}
