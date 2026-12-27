/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import { LunarGameEngine } from './engine/gameEngine';
import type { TransitionStatus } from './engine/transitionPipeline';
import { loadSettings, saveSettings } from './game/storage';
import {
  type BootProgress,
  type DifficultyId,
  type GamePhase,
  type GraphicsSettings,
  type HudSnapshot,
  type InputState,
  type MapId,
  type PersistedSettings,
  type PlayerPaintId,
  type RaceResultsSnapshot,
  GRAPHICS_PRESETS,
  TRACK_MAPS,
  matchGraphicsPreset,
} from './game/types';
import {
  HowToPlayModal,
  LoadingScreen,
  PauseModal,
  ResultsModal,
  SelectOverlay,
  SettingsModal,
  TitleOverlay,
} from './hud/Menus';
import { RacingHud } from './hud/RacingHud';

const INITIAL_HUD: HudSnapshot = {
  phase: 'title',
  mapId: 'crater_circuit',
  mapName: 'CRATER CIRCUIT',
  countdownValue: 3,
  position: 5,
  totalRacers: 6,
  lap: 1,
  totalLaps: 3,
  raceTime: 0,
  currentLapTime: 0,
  bestLapTime: null,
  speedKmh: 0,
  gear: '1',
  boost: 35,
  boosting: false,
  drifting: false,
  drafting: false,
  driftCharge: 0,
  shunts: 0,
  airborne: false,
  airTime: 0,
  wrongWay: false,
  offTrack: false,
  damageStage: 0,
  finalLap: false,
  sectionLabel: 'SCRAP COLONY START',
  toastText: '',
  rendererBackend: 'webgl2',
  qualityTier: 'high',
  graphicsPreset: 'auto',
  showFps: false,
  speedLinesEnabled: true,
  cameraMode: 'chase_close',
  fps: 60,
  muted: false,
  launchQuality: '',
  impactFlash: 0,
  rivalMarkers: [],
  minimapRacers: [],
};

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<LunarGameEngine | null>(null);

  const [settings, setSettings] = useState<PersistedSettings>(() => loadSettings());
  const [phase, setPhase] = useState<GamePhase>('title');
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [results, setResults] = useState<RaceResultsSnapshot | null>(null);
  const [showHowTo, setShowHowTo] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [selectInitialTab, setSelectInitialTab] = useState<'circuit' | 'garage'>('circuit');
  const [bootError, setBootError] = useState<string | null>(null);
  const [vehicleStatus, setVehicleStatus] = useState<{
    loading: boolean;
    progress: number;
    error: string | null;
  }>({ loading: false, progress: 0, error: null });
  const [transition, setTransition] = useState<TransitionStatus>({
    active: false,
    kind: 'boot',
    label: '',
    pct: 0,
    error: null,
  });
  const [boot, setBoot] = useState<BootProgress>({
    stage: 'INITIALIZING SYSTEMS',
    pct: 0,
    done: false,
  });
  const [showLoading, setShowLoading] = useState(true);

  useEffect(() => {
    if (!boot.done) return;
    const t = window.setTimeout(() => setShowLoading(false), 450);
    return () => window.clearTimeout(t);
  }, [boot.done]);

  // Mount Three.js engine ONCE (never tears down canvas on HUD updates!)
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const initial = loadSettings();
    const params = new URLSearchParams(window.location.search);
    const autostart = params.get('autostart') === '1';

    const engine = new LunarGameEngine(container, {
      onPhaseChange: (nextPhase) => {
        setPhase(nextPhase);
      },
      onHudUpdate: (snapshot) => {
        setHud(snapshot);
      },
      onResults: (snap) => {
        setResults(snap);
      },
      onVehicleStatus: (status) => {
        setVehicleStatus(status);
      },
      onTransitionStatus: (status) => {
        setTransition(status);
      },
      onBootProgress: (progress) => {
        setBoot(progress);
      },
      onResolvedQuality: (_tier, resolvedGraphics) => {
        setSettings((prev) =>
          prev.quality === 'auto' ? { ...prev, graphics: resolvedGraphics } : prev
        );
      },
      onContextLoss: (lost) => {
        setBootError(lost ? 'WebGL graphics context was lost. Attempting to restore...' : null);
      },
      onBestRecord: (raceTime, lapTime, finishedMapId) => {
        setSettings((prev) => {
          const prevRec = prev.bestRecordsByMap?.[finishedMapId] ?? { raceTime: null, bestLap: null };
          const nextRec = {
            raceTime:
              raceTime !== null && (prevRec.raceTime === null || raceTime < prevRec.raceTime)
                ? raceTime
                : prevRec.raceTime,
            bestLap:
              lapTime !== null && (prevRec.bestLap === null || lapTime < prevRec.bestLap)
                ? lapTime
                : prevRec.bestLap,
          };
          const bestRecordsByMap = {
            ...prev.bestRecordsByMap,
            [finishedMapId]: nextRec,
          };
          const activeRec = bestRecordsByMap[prev.mapId];
          const updated: PersistedSettings = {
            ...prev,
            bestRecordsByMap,
            bestRaceTime: activeRec?.raceTime ?? null,
            bestLapTime: activeRec?.bestLap ?? null,
          };
          saveSettings(updated);
          return updated;
        });
      },
    });
    engineRef.current = engine;

    engine
      .init({
        mapId: initial.mapId,
        difficulty: initial.difficulty,
        paint: initial.paint,
        vehicle: initial.vehicle,
        quality: initial.quality,
        graphics: initial.graphics,
        muted: initial.muted,
        autostart,
      })
      .catch((err) => {
        setBootError(err instanceof Error ? err.message : 'Unable to initialize 3D renderer.');
      });

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const updateSettings = (partial: Partial<PersistedSettings>) => {
    setSettings((prev) => {
      const next: PersistedSettings = { ...prev, ...partial };
      if (partial.mapId) {
        const rec = next.bestRecordsByMap?.[partial.mapId];
        next.bestRaceTime = rec?.raceTime ?? null;
        next.bestLapTime = rec?.bestLap ?? null;
      }
      saveSettings(next);
      if (partial.mapId) engineRef.current?.setMap(partial.mapId);
      if (partial.difficulty) engineRef.current?.setDifficulty(partial.difficulty);
      if (partial.paint) engineRef.current?.setPaint(partial.paint);
      if (partial.vehicle) engineRef.current?.setVehicle(partial.vehicle);
      if (partial.graphics && !partial.quality) {
        const matched = matchGraphicsPreset(partial.graphics);
        next.quality = matched;
        saveSettings(next);
        engineRef.current?.setGraphicsSettings(partial.graphics, matched);
      } else if (partial.quality) {
        engineRef.current?.setQuality(partial.quality, next.graphics);
      }
      if (partial.muted !== undefined) engineRef.current?.setMuted(partial.muted);
      return next;
    });
  };

  const updateGraphics = (partial: Partial<GraphicsSettings>) => {
    setSettings((prev) => {
      const nextGraphics: GraphicsSettings = { ...prev.graphics, ...partial };
      const keys = Object.keys(partial);
      const prefOnly =
        keys.length > 0 && keys.every((k) => k === 'showFps' || k === 'fpsCap');
      const matched =
        prefOnly && prev.quality === 'auto'
          ? 'auto'
          : matchGraphicsPreset(nextGraphics);
      const next: PersistedSettings = {
        ...prev,
        graphics: nextGraphics,
        quality: matched,
      };
      saveSettings(next);
      engineRef.current?.setGraphicsSettings(nextGraphics, matched);
      return next;
    });
  };

  const selectPreset = (preset: PersistedSettings['quality']) => {
    setSettings((prev) => {
      const nextGraphics: GraphicsSettings =
        preset === 'auto' || preset === 'custom'
          ? { ...prev.graphics }
          : {
              ...GRAPHICS_PRESETS[preset],
              showFps: prev.graphics.showFps,
              fpsCap: prev.graphics.fpsCap,
            };
      const next: PersistedSettings = {
        ...prev,
        quality: preset,
        graphics: nextGraphics,
      };
      saveSettings(next);
      engineRef.current?.setQuality(preset, nextGraphics);
      return next;
    });
  };

  const nextMapMeta = (() => {
    const idx = TRACK_MAPS.findIndex((m) => m.id === settings.mapId);
    return TRACK_MAPS[(idx + 1) % TRACK_MAPS.length];
  })();

  const handleSelectMap = (mapId: MapId) => {
    engineRef.current?.setMap(mapId);
    setSettings((prev) => {
      const rec = prev.bestRecordsByMap?.[mapId];
      const next: PersistedSettings = {
        ...prev,
        mapId,
        bestRaceTime: rec?.raceTime ?? null,
        bestLapTime: rec?.bestLap ?? null,
      };
      saveSettings(next);
      return next;
    });
  };

  const handleLaunchNextMap = () => {
    const nextId = nextMapMeta.id;
    engineRef.current?.setMap(nextId);
    setSettings((prev) => {
      const rec = prev.bestRecordsByMap?.[nextId];
      const next: PersistedSettings = {
        ...prev,
        mapId: nextId,
        bestRaceTime: rec?.raceTime ?? null,
        bestLapTime: rec?.bestLap ?? null,
      };
      saveSettings(next);
      return next;
    });
    engineRef.current?.startRace(false);
  };

  const handleTouch = (key: keyof InputState, value: number | boolean) => {
    engineRef.current?.setTouchControl(key, value);
  };

  return (
    <main className="relative w-full h-full overflow-hidden bg-[#0D0A08]">
      {/* Isolated WebGPU / WebGL2 mount container */}
      <div
        ref={mountRef}
        data-testid="game-canvas-mount"
        className="fixed inset-0 w-full h-full z-0"
      />

      {bootError && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0D0A08] p-6">
          <div className="max-w-md border-2 border-[#C75B21] p-6 bg-[#161210]">
            <h1 className="font-display font-black text-4xl text-[#EFE6D4] mb-2">
              RENDERER UNAVAILABLE
            </h1>
            <p className="text-sm text-[#EFE6D4]/80 mb-4">{bootError}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="wasteland-btn px-6 py-2 bg-[#C75B21] text-[#0D0A08] font-display font-black text-xl"
            >
              RETRY
            </button>
          </div>
        </div>
      )}

      {showLoading && !bootError && <LoadingScreen progress={boot} />}

      {!showLoading && !bootError && (transition.active || transition.error) && (
        <div
          className="fixed top-4 left-1/2 -translate-x-1/2 z-40 w-[min(92vw,340px)] pointer-events-none"
          role="status"
          aria-live="polite"
        >
          <div className="border border-[#C75B21]/80 bg-[#0D0A08]/92 px-3 py-2 shadow-lg pointer-events-auto">
            <div className="flex items-center justify-between gap-2 text-[10px] font-mono tracking-[0.18em] text-[#EFE6D4] uppercase">
              <span className={transition.error ? 'text-[#FF7A45]' : ''}>
                {transition.error ? `FAILED · ${transition.label}` : transition.label}
              </span>
              {transition.error ? (
                <button
                  type="button"
                  onClick={() => setTransition((prev) => ({ ...prev, error: null }))}
                  className="text-[#C75B21] hover:text-[#EFE6D4] font-bold"
                >
                  DISMISS
                </button>
              ) : (
                <span className="tabular-nums text-[#F2C200]">{transition.pct}%</span>
              )}
            </div>
            {transition.error ? (
              <p className="mt-1 text-[11px] font-mono text-[#EFE6D4]/80">{transition.error}</p>
            ) : (
              <div className="mt-1.5 h-1 w-full bg-[#EFE6D4]/15 overflow-hidden">
                <div
                  className="h-full bg-[#C75B21] transition-[width] duration-100"
                  style={{ width: `${Math.max(4, transition.pct)}%` }}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {phase === 'title' && boot.done && !bootError && (
        <TitleOverlay
          mapId={settings.mapId}
          onSelectMap={handleSelectMap}
          onOpenSelect={(tab = 'circuit') => {
            setSelectInitialTab(tab);
            engineRef.current?.openSelect();
          }}
          onQuickRace={() => engineRef.current?.startRace(false)}
          onOpenHowTo={() => setShowHowTo(true)}
          onOpenSettings={() => setShowSettings(true)}
          bestRaceTime={settings.bestRecordsByMap?.[settings.mapId]?.raceTime ?? settings.bestRaceTime}
        />
      )}

      {phase === 'select' && !bootError && (
        <SelectOverlay
          mapId={settings.mapId}
          bestRecordsByMap={settings.bestRecordsByMap}
          initialTab={selectInitialTab}
          difficulty={settings.difficulty}
          paint={settings.paint}
          vehicle={settings.vehicle}
          vehicleLoading={vehicleStatus.loading}
          vehicleProgress={vehicleStatus.progress}
          vehicleError={vehicleStatus.error}
          onSelectMap={handleSelectMap}
          onSelectDifficulty={(id: DifficultyId) => updateSettings({ difficulty: id })}
          onSelectPaint={(id: PlayerPaintId) => updateSettings({ paint: id })}
          onSelectVehicle={(id) => updateSettings({ vehicle: id })}
          onLaunch={() => engineRef.current?.startRace(false)}
          onBack={() => engineRef.current?.backToTitle()}
        />
      )}

      {(phase === 'countdown' || phase === 'playing' || phase === 'paused') && !bootError && (
        <RacingHud
          hud={hud}
          circuit={engineRef.current?.getCircuit() ?? null}
          onTogglePause={() => engineRef.current?.togglePause()}
          onCycleCamera={() => engineRef.current?.cycleCamera()}
          onToggleMute={() => updateSettings({ muted: !settings.muted })}
          onResetTrack={() => engineRef.current?.triggerReset()}
          onTouchControl={handleTouch}
        />
      )}

      {phase === 'paused' && !showSettings && (
        <PauseModal
          mapName={hud.mapName}
          onResume={() => engineRef.current?.togglePause()}
          onRestart={() => engineRef.current?.startRace(false)}
          onSwitchCircuit={() => {
            setSelectInitialTab('circuit');
            engineRef.current?.openSelect();
          }}
          onSettings={() => setShowSettings(true)}
          onMainMenu={() => engineRef.current?.backToTitle()}
        />
      )}

      {phase === 'results' && results && (
        <ResultsModal
          results={results}
          onRestart={() => engineRef.current?.startRace(false)}
          onNextMap={handleLaunchNextMap}
          nextMapName={`NEXT: ${nextMapMeta.shortName}`}
          onMenu={() => engineRef.current?.backToTitle()}
        />
      )}

      {showHowTo && <HowToPlayModal onClose={() => setShowHowTo(false)} />}

      {showSettings && (
        <SettingsModal
          settings={settings}
          activeQuality={hud.qualityTier}
          fps={hud.fps}
          backend={hud.rendererBackend}
          onUpdate={updateSettings}
          onUpdateGraphics={updateGraphics}
          onSelectPreset={selectPreset}
          onClearRecords={() =>
            updateSettings({ bestRaceTime: null, bestLapTime: null, bestRecordsByMap: {} })
          }
          onClose={() => setShowSettings(false)}
        />
      )}
    </main>
  );
}
