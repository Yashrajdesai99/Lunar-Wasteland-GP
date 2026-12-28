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
  type CarFinishSettings,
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
  TitleOverlay,
} from './hud/Menus';
import { ExploreScreen } from './hud/ExploreScreen';
import { GarageScreen } from './hud/GarageScreen';
import { SettingsScreen } from './hud/SettingsScreen';
import type { HorizonTopTab } from './hud/HorizonChrome';
import { RacingHud } from './hud/RacingHud';
import { MultiplayerModal } from './hud/MultiplayerModal';
import { useIsTouchDevice } from './hud/useIsTouchDevice';
import { MultiplayerRoomManager, type RoomSnapshot } from './multiplayer/roomManager';

function requestFullscreenLandscape(): void {
  try {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      fullscreenElement?: Element | null;
    };
    const rootEl = document.documentElement as HTMLElement & {
      requestFullscreen?: () => Promise<void>;
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    const inFs = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
    if (!inFs) {
      if (typeof rootEl.requestFullscreen === 'function') {
        void rootEl.requestFullscreen().catch(() => {});
      } else if (typeof rootEl.webkitRequestFullscreen === 'function') {
        void rootEl.webkitRequestFullscreen();
      }
    }
    const orient = screen.orientation as ScreenOrientation & {
      lock?: (orientation: 'landscape') => Promise<void>;
    };
    if (orient && typeof orient.lock === 'function') {
      void orient.lock('landscape').catch(() => {});
    }
  } catch {
    // Browser blocked fullscreen/orientation lock silently
  }
}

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
  frameTimeMs: 16.6,
  frameBoost: 'balanced',
  drsScale: 1.0,
  effectiveResPct: 100,
  exploreMode: false,
  playerX: 0,
  playerZ: 0,
  headingDeg: 0,
  altitudeM: 0,
  nearestLandmark: '',
  nearestLandmarkDist: 0,
  muted: false,
  launchQuality: '',
  impactFlash: 0,
  rivalMarkers: [],
  minimapRacers: [],
};

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<LunarGameEngine | null>(null);
  const isTouch = useIsTouchDevice();
  const [isPortrait, setIsPortrait] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false
  );
  const [dismissRotate, setDismissRotate] = useState(false);

  useEffect(() => {
    const onOrient = () => {
      setIsPortrait(window.innerHeight > window.innerWidth);
    };
    onOrient();
    window.addEventListener('resize', onOrient);
    window.addEventListener('orientationchange', onOrient);
    return () => {
      window.removeEventListener('resize', onOrient);
      window.removeEventListener('orientationchange', onOrient);
    };
  }, []);

  const [settings, setSettings] = useState<PersistedSettings>(() => loadSettings());
  const [phase, setPhase] = useState<GamePhase>('title');
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [results, setResults] = useState<RaceResultsSnapshot | null>(null);
  const [showHowTo, setShowHowTo] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showExplore, setShowExplore] = useState(false);
  const [showMultiplayer, setShowMultiplayer] = useState(false);
  const roomRef = useRef<MultiplayerRoomManager | null>(null);
  const [roomSnap, setRoomSnap] = useState<RoomSnapshot>({
    status: 'idle',
    code: '',
    mode: '1v1',
    role: null,
    mapId: 'crater_circuit',
    fillBots: true,
    localId: '',
    localName: 'DRIVER',
    players: [],
    error: null,
    maxPlayers: 2,
    pingMs: null,
  });

  useEffect(() => {
    const manager = new MultiplayerRoomManager({
      onUpdate: (snap) => setRoomSnap(snap),
      onPrepareRace: async (session) => {
        setShowMultiplayer(false);
        setSettings((prev) => ({ ...prev, mapId: session.mapId }));
        if (engineRef.current) {
          await engineRef.current.prepareMultiplayerRace(session, (local, hostBots) => {
            manager.sendLocalState(local, hostBots);
          });
        }
      },
      onStartAt: (localGoAtMs) => {
        engineRef.current?.beginSynchronizedCountdown(localGoAtMs);
      },
      onRemoteStates: (cars) => {
        engineRef.current?.ingestRemoteCarStates(cars);
      },
    });
    roomRef.current = manager;
    return () => {
      manager.leave();
      roomRef.current = null;
    };
  }, []);
  const [selectInitialTab, setSelectInitialTab] = useState<'circuit' | 'garage'>('circuit');
  void selectInitialTab;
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
        const pos = snap.playerPosition;
        const crReward = pos === 1 ? 50000 : pos === 2 ? 30000 : pos === 3 ? 20000 : 10000;
        setSettings((prev) => {
          const updated: PersistedSettings = {
            ...prev,
            credits: (prev.credits ?? 50000) + crReward,
            driverLevel: Math.min(999, (prev.driverLevel ?? 1) + 1),
          };
          saveSettings(updated);
          return updated;
        });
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
        carFinish: initial.carFinish,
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

  const updateCarFinish = (partial: Partial<CarFinishSettings>) => {
    setSettings((prev) => {
      const nextFinish: CarFinishSettings = {
        ...prev.carFinish,
        ...partial,
      };
      const next: PersistedSettings = { ...prev, carFinish: nextFinish };
      saveSettings(next);
      engineRef.current?.setCarFinish(nextFinish);
      return next;
    });
  };

  const updateGraphics = (partial: Partial<GraphicsSettings>) => {
    setSettings((prev) => {
      const nextGraphics: GraphicsSettings = { ...prev.graphics, ...partial };
      const keys = Object.keys(partial);
      const prefOnly =
        keys.length > 0 &&
        keys.every((k) => k === 'showFps' || k === 'fpsCap' || k === 'frameBoost');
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
      if (partial.frameBoost !== undefined) {
        engineRef.current?.setFrameBoost(partial.frameBoost);
      } else {
        engineRef.current?.setGraphicsSettings(nextGraphics, matched);
      }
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
              frameBoost: prev.graphics.frameBoost,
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

  const handleNavTab = (tab: HorizonTopTab) => {
    setShowHowTo(false);
    if (tab === 'campaign') {
      setShowSettings(false);
      setShowExplore(false);
      setShowMultiplayer(false);
      engineRef.current?.backToTitle();
    } else if (tab === 'garage') {
      setShowSettings(false);
      setShowExplore(false);
      setShowMultiplayer(false);
      setSelectInitialTab('garage');
      engineRef.current?.openSelect();
    } else if (tab === 'explore') {
      setShowSettings(false);
      setShowMultiplayer(false);
      setShowExplore(true);
    } else if (tab === 'online') {
      setShowSettings(false);
      setShowExplore(false);
      setShowMultiplayer(true);
    } else if (tab === 'settings') {
      setShowExplore(false);
      setShowMultiplayer(false);
      setShowSettings(true);
    }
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

      {showLoading && !bootError && (
        <LoadingScreen
          progress={boot}
          mapName={TRACK_MAPS.find((m) => m.id === settings.mapId)?.name}
          mapLength={TRACK_MAPS.find((m) => m.id === settings.mapId)?.lengthLabel}
          mapPlanet={TRACK_MAPS.find((m) => m.id === settings.mapId)?.planetLabel}
        />
      )}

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

      {phase === 'title' && boot.done && !bootError && !showExplore && !showMultiplayer && !showSettings && (
        <TitleOverlay
          mapId={settings.mapId}
          vehicle={settings.vehicle}
          credits={settings.credits}
          driverLevel={settings.driverLevel}
          frameBoost={hud.frameBoost ?? settings.graphics.frameBoost}
          onSelectMap={handleSelectMap}
          onCycleFrameBoost={() => {
            const next = engineRef.current?.cycleFrameBoost();
            if (next) updateGraphics({ frameBoost: next });
          }}
          onOpenSelect={(tab = 'circuit') => {
            setSelectInitialTab(tab);
            if (tab === 'circuit') setShowExplore(true);
            else engineRef.current?.openSelect();
          }}
          onQuickRace={() => {
            if (isTouch) requestFullscreenLandscape();
            engineRef.current?.exitMultiplayer();
            engineRef.current?.startRace(false);
          }}
          onExploreMap={() => setShowExplore(true)}
          onOpenMultiplayer={() => setShowMultiplayer(true)}
          onOpenHowTo={() => setShowHowTo(true)}
          onOpenSettings={() => setShowSettings(true)}
          bestRaceTime={settings.bestRecordsByMap?.[settings.mapId]?.raceTime ?? settings.bestRaceTime}
        />
      )}

      {phase === 'select' && !bootError && !showExplore && !showMultiplayer && !showSettings && (
        <GarageScreen
          mapId={settings.mapId}
          bestRecordsByMap={settings.bestRecordsByMap}
          difficulty={settings.difficulty}
          paint={settings.paint}
          vehicle={settings.vehicle}
          carFinish={settings.carFinish}
          credits={settings.credits ?? 50000}
          driverLevel={settings.driverLevel ?? 1}
          frameBoost={hud.frameBoost ?? settings.graphics.frameBoost}
          vehicleLoading={vehicleStatus.loading}
          vehicleProgress={vehicleStatus.progress}
          vehicleError={vehicleStatus.error}
          onSelectMap={handleSelectMap}
          onSelectDifficulty={(id: DifficultyId) => updateSettings({ difficulty: id })}
          onSelectPaint={(id: PlayerPaintId) => updateSettings({ paint: id })}
          onSelectVehicle={(id) => updateSettings({ vehicle: id })}
          onChangeCarFinish={updateCarFinish}
          onSelectTab={handleNavTab}
          onCycleFrameBoost={() => {
            const next = engineRef.current?.cycleFrameBoost();
            if (next) updateGraphics({ frameBoost: next });
          }}
          onOpenControls={() => setShowHowTo(true)}
          onLaunch={() => {
            if (isTouch) requestFullscreenLandscape();
            engineRef.current?.startRace(false);
          }}
          onExplore={() => {
            setShowExplore(true);
          }}
          onBack={() => engineRef.current?.backToTitle()}
        />
      )}

      {(phase === 'countdown' || phase === 'playing' || phase === 'paused') && !bootError && (
        <RacingHud
          hud={hud}
          circuit={engineRef.current?.getCircuit() ?? null}
          onTogglePause={() => engineRef.current?.togglePause()}
          onCycleCamera={() => engineRef.current?.cycleCamera()}
          onCycleFrameBoost={() => {
            const next = engineRef.current?.cycleFrameBoost();
            if (next) updateGraphics({ frameBoost: next });
          }}
          onToggleMute={() => updateSettings({ muted: !settings.muted })}
          onResetTrack={() => engineRef.current?.triggerReset()}
          onStartExplore={() => engineRef.current?.startExplore()}
          onStartRaceMode={() => engineRef.current?.startRace(false)}
          onTeleport={(x, z, yaw) => engineRef.current?.teleportTo(x, z, yaw)}
          onShiftUp={() => engineRef.current?.shiftUp()}
          onShiftDown={() => engineRef.current?.shiftDown()}
          onToggleAutoGear={() => engineRef.current?.toggleAutoGear()}
          onTouchControl={handleTouch}
        />
      )}

      {phase === 'paused' && !showSettings && (
        <PauseModal
          mapName={hud.mapName}
          exploreMode={Boolean(hud.exploreMode)}
          onResume={() => engineRef.current?.togglePause()}
          onRestart={() => (hud.exploreMode ? engineRef.current?.startExplore() : engineRef.current?.startRace(false))}
          onToggleExplore={() => (hud.exploreMode ? engineRef.current?.startRace(false) : engineRef.current?.startExplore())}
          onSwitchCircuit={() => {
            setSelectInitialTab('circuit');
            engineRef.current?.openSelect();
          }}
          onSettings={() => setShowSettings(true)}
          onMainMenu={() => {
            roomRef.current?.leave();
            engineRef.current?.exitMultiplayer();
            engineRef.current?.backToTitle();
          }}
        />
      )}

      {phase === 'results' && results && (
        <ResultsModal
          results={results}
          onRestart={() => engineRef.current?.startRace(false)}
          onNextMap={handleLaunchNextMap}
          nextMapName={`NEXT: ${nextMapMeta.shortName}`}
          onMenu={() => {
            roomRef.current?.leave();
            engineRef.current?.exitMultiplayer();
            engineRef.current?.backToTitle();
          }}
        />
      )}

      {showHowTo && <HowToPlayModal onClose={() => setShowHowTo(false)} />}

      {showExplore && (
        <ExploreScreen
          mapId={settings.mapId}
          bestRecordsByMap={settings.bestRecordsByMap}
          credits={settings.credits ?? 50000}
          driverLevel={settings.driverLevel ?? 1}
          frameBoost={hud.frameBoost ?? settings.graphics.frameBoost}
          onSelectMap={handleSelectMap}
          onSelectTab={handleNavTab}
          onCycleFrameBoost={() => {
            const next = engineRef.current?.cycleFrameBoost();
            if (next) updateGraphics({ frameBoost: next });
          }}
          onStartExplore={(targetMap) => {
            if (targetMap !== settings.mapId) handleSelectMap(targetMap);
            setShowExplore(false);
            if (isTouch) requestFullscreenLandscape();
            engineRef.current?.startExplore();
          }}
          onStartRace={(targetMap) => {
            if (targetMap !== settings.mapId) handleSelectMap(targetMap);
            setShowExplore(false);
            if (isTouch) requestFullscreenLandscape();
            engineRef.current?.exitMultiplayer();
            engineRef.current?.startRace(false);
          }}
          onOpenControls={() => setShowHowTo(true)}
          onBack={() => setShowExplore(false)}
        />
      )}

      {showMultiplayer && (
        <MultiplayerModal
          room={roomSnap}
          defaultMapId={settings.mapId}
          vehicle={settings.vehicle}
          credits={settings.credits ?? 50000}
          driverLevel={settings.driverLevel ?? 1}
          frameBoost={hud.frameBoost ?? settings.graphics.frameBoost}
          bestRecordsByMap={settings.bestRecordsByMap}
          onSelectTab={handleNavTab}
          onCycleFrameBoost={() => {
            const next = engineRef.current?.cycleFrameBoost();
            if (next) updateGraphics({ frameBoost: next });
          }}
          onOpenControls={() => setShowHowTo(true)}
          onHostRoom={({ mode, mapId, fillBots, playerName }) => {
            roomRef.current?.hostRoom({
              mode,
              mapId,
              fillBots,
              playerName,
              vehicle: settings.vehicle,
            });
          }}
          onJoinRoom={({ code, playerName }) => {
            roomRef.current?.joinRoom({
              code,
              playerName,
              vehicle: settings.vehicle,
            });
          }}
          onChangeLobbyOptions={(opts) => roomRef.current?.setLobbyOptions(opts)}
          onStartRace={() => {
            if (isTouch) requestFullscreenLandscape();
            roomRef.current?.startRace();
          }}
          onLeaveRoom={() => {
            roomRef.current?.leave();
            engineRef.current?.exitMultiplayer();
          }}
          onClose={() => setShowMultiplayer(false)}
        />
      )}

      {showSettings && (
        <SettingsScreen
          settings={{
            ...settings,
            graphics: {
              ...settings.graphics,
              frameBoost: hud.frameBoost ?? settings.graphics.frameBoost,
            },
          }}
          activeQuality={hud.qualityTier}
          fps={hud.fps}
          backend={hud.rendererBackend}
          onUpdate={updateSettings}
          onUpdateGraphics={updateGraphics}
          onSelectPreset={selectPreset}
          onClearRecords={() =>
            updateSettings({ bestRaceTime: null, bestLapTime: null, bestRecordsByMap: {} })
          }
          onSelectTab={handleNavTab}
          onOpenControls={() => setShowHowTo(true)}
          onClose={() => setShowSettings(false)}
        />
      )}

      {/* Minimal mobile portrait -> fullscreen landscape prompt */}
      {isTouch && isPortrait && !dismissRotate && !bootError && (
        <div
          className="fixed inset-0 z-[60] bg-[#07080A]/96 flex flex-col items-center justify-center p-6 text-center select-none"
          role="dialog"
          aria-modal="true"
          aria-label="Rotate device to landscape"
        >
          <div className="az-rotate-icon w-14 h-24 rounded-xl border-2 border-[#F2C200] flex items-center justify-center mb-5 relative">
            <span className="w-4 h-1 rounded-full bg-[#EDE8DF]/50 absolute bottom-2" />
            <svg viewBox="0 0 24 24" className="w-6 h-6 text-[#F2C200] fill-current" aria-hidden="true">
              <polygon points="8,6 18,12 8,18" />
            </svg>
          </div>
          <h2 className="font-display font-black text-4xl tracking-wide text-[#EDE8DF] leading-none">
            ROTATE FOR FULLSCREEN
          </h2>
          <p className="font-mono-hud text-[11px] tracking-[0.14em] text-[#EDE8DF]/65 mt-2 max-w-[28ch]">
            BEST PLAYED IN LANDSCAPE MODE
          </p>
          <button
            type="button"
            onClick={() => {
              requestFullscreenLandscape();
              setDismissRotate(true);
            }}
            className="wasteland-btn mt-6 px-6 py-2.5 bg-[#F2C200] text-[#08090C] font-display font-black text-xl tracking-[0.12em] rounded-[3px]"
          >
            FULLSCREEN LANDSCAPE
          </button>
          <button
            type="button"
            onClick={() => setDismissRotate(true)}
            className="mt-3 font-mono-hud text-[10px] tracking-[0.18em] text-[#EDE8DF]/52 hover:text-[#EDE8DF]"
          >
            CONTINUE ANYWAY
          </button>
        </div>
      )}
    </main>
  );
}
