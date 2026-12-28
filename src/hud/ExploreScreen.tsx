import { useMemo, useState } from 'react';
import { formatRaceTime } from '../game/raceState';
import {
  TRACK_MAPS,
  type FrameBoostMode,
  type MapId,
  type MapRecord,
} from '../game/types';
import { getPreviewCircuit } from '../track/circuit';
import { CIRCUIT_ART_URL, CIRCUIT_SHORT_LABEL } from './horizonUi';
import {
  HorizonFooter,
  HorizonTopNav,
  WhiteVectorTrack,
  type HorizonTopTab,
} from './HorizonChrome';
import { TrackBlueprintSvg } from './TrackBlueprintSvg';

type WorldGroupId = 'frontier' | 'moon' | 'mars' | 'europa' | 'mexico';

const WORLD_TABS: Array<{ id: WorldGroupId; label: string; mapIds: MapId[] }> = [
  { id: 'frontier', label: 'FRONTIER', mapIds: ['frontier'] },
  { id: 'moon', label: 'MOON', mapIds: ['crater_circuit', 'mare_canyon', 'tycho_ridge'] },
  { id: 'mars', label: 'MARS', mapIds: ['mars_dustbowl'] },
  { id: 'europa', label: 'EUROPA', mapIds: ['europa_ice'] },
  { id: 'mexico', label: 'MEXICO', mapIds: ['mdx'] },
];

function worldForMap(mapId: MapId): WorldGroupId {
  if (mapId === 'frontier') return 'frontier';
  if (mapId === 'mars_dustbowl') return 'mars';
  if (mapId === 'europa_ice') return 'europa';
  if (mapId === 'mdx') return 'mexico';
  return 'moon';
}

interface ExploreScreenProps {
  mapId: MapId;
  bestRecordsByMap?: Partial<Record<MapId, MapRecord>>;
  credits: number;
  driverLevel: number;
  frameBoost: FrameBoostMode;
  onSelectMap: (id: MapId) => void;
  onSelectTab: (tab: HorizonTopTab) => void;
  onCycleFrameBoost?: () => void;
  onStartExplore: (mapId: MapId) => void;
  onStartRace: (mapId: MapId) => void;
  onOpenControls: () => void;
  onBack: () => void;
}

export function ExploreScreen({
  mapId,
  bestRecordsByMap = {},
  credits,
  driverLevel,
  frameBoost,
  onSelectMap,
  onSelectTab,
  onCycleFrameBoost,
  onStartExplore,
  onStartRace,
  onOpenControls,
  onBack,
}: ExploreScreenProps) {
  const [activeWorld, setActiveWorld] = useState<WorldGroupId>(() => worldForMap(mapId));
  const worldDef = WORLD_TABS.find((w) => w.id === activeWorld) ?? WORLD_TABS[0];
  const activeMap = useMemo(() => {
    if (worldDef.mapIds.includes(mapId)) {
      return TRACK_MAPS.find((m) => m.id === mapId) ?? TRACK_MAPS[0];
    }
    return TRACK_MAPS.find((m) => m.id === worldDef.mapIds[0]) ?? TRACK_MAPS[0];
  }, [mapId, worldDef]);

  const activeCircuit = useMemo(() => getPreviewCircuit(activeMap.id), [activeMap.id]);
  const rec = bestRecordsByMap[activeMap.id];
  const recordedCircuits = TRACK_MAPS.filter((m) => bestRecordsByMap[m.id]?.raceTime).length;
  const bestLapEver = useMemo(() => {
    let best: number | null = null;
    for (const m of TRACK_MAPS) {
      const l = bestRecordsByMap[m.id]?.bestLap;
      if (typeof l === 'number' && (best === null || l < best)) best = l;
    }
    return best;
  }, [bestRecordsByMap]);

  const pickWorld = (id: WorldGroupId) => {
    setActiveWorld(id);
    const w = WORLD_TABS.find((x) => x.id === id);
    if (w && !w.mapIds.includes(mapId)) {
      onSelectMap(w.mapIds[0]);
    }
  };

  return (
    <div
      className="fixed inset-0 z-30 flex flex-col justify-between px-4 sm:px-7 md:px-10 py-3.5 sm:py-5 overflow-hidden select-none bg-[#17120F]"
      role="dialog"
      aria-modal="true"
      aria-label="Explore world map"
    >
      {/* Subtle biome photo backdrop + warm cartographic tint */}
      <img
        src={CIRCUIT_ART_URL[activeMap.id]}
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-22 z-0"
      />
      <div
        className="pointer-events-none absolute inset-0 z-0"
        style={{
          background:
            'radial-gradient(circle at 66% 48%, rgba(28,22,18,0.34) 0%, rgba(16,13,11,0.88) 76%, rgba(12,10,8,0.96) 100%)',
        }}
      />

      <HorizonTopNav
        activeTab="explore"
        credits={credits}
        driverLevel={driverLevel}
        frameBoost={frameBoost}
        onSelectTab={onSelectTab}
        onCycleFrameBoost={onCycleFrameBoost}
        onOpenControls={onOpenControls}
      />

      {/* Main Split: Left Event/Stats Column + Right Interactive Topographic World Map */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col md:flex-row gap-4 md:gap-6 py-3 overflow-y-auto md:overflow-hidden">
        {/* Left Rail */}
        <aside className="w-full md:w-[340px] lg:w-[372px] shrink-0 flex flex-col justify-center gap-3">
          <div className="hz-enter-hero">
            <span className="inline-block px-2 py-0.5 bg-[#E85A24] text-white font-mono-hud text-[9px] font-bold tracking-[0.14em] rounded-[2px]">
              APEX DIVISION // WORLD MAP
            </span>
            <h1 className="font-display italic font-black text-[clamp(2.4rem,4.6vw,3.6rem)] leading-[0.86] text-white drop-shadow-[0_4px_18px_rgba(0,0,0,0.75)] mt-1.5">
              EXPLORE
            </h1>
          </div>

          {/* 5 World Filter Pills */}
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Choose world">
            {WORLD_TABS.map((w) => {
              const active = w.id === activeWorld;
              return (
                <button
                  key={w.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => pickWorld(w.id)}
                  className={`px-2.5 py-1 rounded-[3px] font-mono-hud text-[10px] font-bold tracking-[0.08em] transition-colors ${
                    active
                      ? 'bg-[#F4F3EE] text-[#141518] shadow-sm'
                      : 'bg-[#1D1917]/84 border border-white/18 text-white/80 hover:border-white/55 hover:text-white'
                  }`}
                >
                  {w.label}
                </button>
              );
            })}
          </div>

          {/* Lunar sub-circuit selector when Moon is active */}
          {worldDef.mapIds.length > 1 && (
            <div className="grid grid-cols-3 gap-1.5">
              {worldDef.mapIds.map((mid) => {
                const active = mid === activeMap.id;
                return (
                  <button
                    key={mid}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSelectMap(mid)}
                    className={`py-1.5 px-2 rounded-[3px] font-mono-hud text-[9.5px] font-bold tracking-[0.08em] border ${
                      active
                        ? 'bg-[#E85A24] border-[#E85A24] text-white'
                        : 'bg-black/45 border-white/18 text-white/78 hover:border-white/55'
                    }`}
                  >
                    {CIRCUIT_SHORT_LABEL[mid]}
                  </button>
                );
              })}
            </div>
          )}

          {/* Featured Map Location Card */}
          <div className="hz-enter-card hz-card rounded-[6px] overflow-hidden">
            <div key={activeMap.id} className="hz-hero-swap p-3.5 sm:p-4 flex flex-col gap-2.5">
              <div className="font-display font-black text-2xl sm:text-[1.85rem] leading-[0.9] text-white uppercase">
                {activeMap.name}
              </div>
              <div className="w-full h-[94px] sm:h-[112px] flex items-center justify-center bg-black/26 rounded-[4px] border border-white/10 p-2">
                <WhiteVectorTrack mapId={activeMap.id} className="h-full w-auto" strokeWidth={3.8} showArrow />
              </div>
              <div className="flex items-center justify-between gap-2 font-mono-hud text-[9.5px] tracking-[0.08em] text-white/78 tabular-nums">
                <span>
                  {activeMap.lengthLabel} · {activeMap.bankDeg}° BANK · {activeMap.elevationM}M
                </span>
                <span className="text-[#F2C200] font-bold">
                  {rec?.raceTime ? formatRaceTime(rec.raceTime) : '--:--.--'}
                </span>
              </div>
            </div>
            <div className="grid grid-cols-5 border-t border-white/10">
              <button
                type="button"
                onClick={() => onStartExplore(activeMap.id)}
                className="hz-cta-orange col-span-3 py-2.5 px-3 bg-[#E85A24] hover:bg-[#F36B36] text-white font-mono-hud text-[11px] font-bold tracking-[0.1em] flex items-center justify-center gap-1.5"
              >
                <span className="hz-btn-glyph bg-white/18 border border-white/85 text-white">A</span>
                FREE ROAM
              </button>
              <button
                type="button"
                onClick={() => onStartRace(activeMap.id)}
                className="wasteland-btn col-span-2 py-2.5 px-2 bg-[#F4F3EE] hover:bg-white text-[#141518] font-mono-hud text-[10.5px] font-bold tracking-[0.08em] flex items-center justify-center gap-1"
              >
                RACE
              </button>
            </div>
          </div>

          {/* 2x2 Real Stats Grid */}
          <div className="hz-enter-tiles grid grid-cols-2 gap-2">
            <div className="hz-tile-dark rounded-[5px] p-2.5 sm:p-3 flex items-center justify-between">
              <div>
                <div className="font-mono-hud text-[8.5px] tracking-[0.1em] text-white/62">CIRCUITS</div>
                <div className="font-display font-black text-2xl leading-none text-white tabular-nums mt-0.5">
                  {recordedCircuits}/{TRACK_MAPS.length}
                </div>
              </div>
              <span className="font-mono-hud text-[9px] text-[#E85A24] font-bold">BEST</span>
            </div>

            <div className="hz-tile-dark rounded-[5px] p-2.5 sm:p-3 flex items-center justify-between">
              <div>
                <div className="font-mono-hud text-[8.5px] tracking-[0.1em] text-white/62">BEST LAP</div>
                <div className="font-display font-black text-xl leading-none text-white tabular-nums mt-0.5">
                  {bestLapEver !== null ? formatRaceTime(bestLapEver) : '--:--'}
                </div>
              </div>
              <span className="font-mono-hud text-[9px] text-[#F2C200] font-bold">LAP</span>
            </div>

            <div className="hz-tile-dark rounded-[5px] p-2.5 sm:p-3">
              <div className="font-mono-hud text-[8.5px] tracking-[0.1em] text-white/62">BIOME</div>
              <div className="font-display font-black text-lg leading-tight text-white truncate mt-0.5">
                {activeMap.biomeLabel}
              </div>
            </div>

            <div className="hz-tile-dark rounded-[5px] p-2.5 sm:p-3">
              <div className="font-mono-hud text-[8.5px] tracking-[0.1em] text-white/62">ELEVATION</div>
              <div className="font-display font-black text-2xl leading-none text-white tabular-nums mt-0.5">
                {activeMap.elevationM}M
              </div>
            </div>
          </div>
        </aside>

        {/* Right Interactive Topographic Map */}
        <section className="hz-enter-card flex-1 min-w-0 min-h-[260px] flex flex-col justify-center hz-card rounded-[6px] p-3 sm:p-4 overflow-hidden">
          <div key={activeMap.id} className="hz-panel-swap w-full h-full flex flex-col justify-center">
            <TrackBlueprintSvg
              circuit={activeCircuit}
              variant="tactical"
              showElevation
              showLabels
              showCraters
              showBoosts
              showPois
              interactive
              onSelectPoi={() => onStartExplore(activeMap.id)}
              className="w-full h-full justify-center"
            />
          </div>
        </section>
      </div>

      <HorizonFooter
        items={[
          { key: 'A', color: '#4CD964', label: 'FREE ROAM', onClick: () => onStartExplore(activeMap.id) },
          { key: 'B', color: '#FF5E57', label: 'BACK', onClick: onBack },
          { key: 'X', color: '#4EA8FF', label: 'RACE CIRCUIT', onClick: () => onStartRace(activeMap.id) },
          { key: 'Y', color: '#E8C536', label: 'CONTROLS', onClick: onOpenControls },
        ]}
      />
    </div>
  );
}
