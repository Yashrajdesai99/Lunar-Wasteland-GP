import { useState } from 'react';
import { formatRaceTime } from '../game/raceState';
import {
  DIFFICULTIES,
  FRAME_BOOST_MODES,
  GRAPHICS_PRESETS,
  QUALITY_TIERS,
  TRACK_MAPS,
  type DifficultyId,
  type DrawDistanceLevel,
  type FpsCapOption,
  type FrameBoostMode,
  type GraphicsPresetMode,
  type GraphicsSettings,
  type ParticleQualityLevel,
  type PersistedSettings,
  type QualityTier,
  type ShadowQualityLevel,
} from '../game/types';
import { CIRCUIT_SHORT_LABEL } from './horizonUi';
import { HorizonFooter, HorizonTopNav, type HorizonTopTab } from './HorizonChrome';

type SettingsCategory =
  | 'difficulty'
  | 'video'
  | 'audio'
  | 'controls'
  | 'hud'
  | 'records';

interface DetailInfo {
  title: string;
  body: string;
}

interface SettingsScreenProps {
  settings: PersistedSettings;
  activeQuality: QualityTier;
  fps?: number;
  backend: 'webgpu' | 'webgl2';
  onUpdate: (partial: Partial<PersistedSettings>) => void;
  onUpdateGraphics: (partial: Partial<GraphicsSettings>) => void;
  onSelectPreset: (preset: GraphicsPresetMode) => void;
  onClearRecords: () => void;
  onSelectTab: (tab: HorizonTopTab) => void;
  onOpenControls: () => void;
  onClose: () => void;
}

function StepperRow({
  label,
  valueLabel,
  active,
  onFocus,
  onPrev,
  onNext,
}: {
  label: string;
  valueLabel: string;
  active: boolean;
  onFocus: () => void;
  onPrev: () => void;
  onNext: () => void;
}) {
  return (
    <div
      onMouseEnter={onFocus}
      onFocus={onFocus}
      className={`flex items-center justify-between gap-3 px-4 py-2.5 border-b border-white/10 last:border-b-0 transition-colors ${
        active
          ? 'bg-gradient-to-r from-[#E85A24]/92 via-[#D9531E]/76 to-[#5B2714]/70'
          : 'hover:bg-white/6'
      }`}
    >
      <span className="font-mono-hud text-[11px] sm:text-[11.5px] font-semibold tracking-[0.09em] text-white uppercase">
        {label}
      </span>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onPrev}
          aria-label={`Previous ${label}`}
          className="w-6 h-6 flex items-center justify-center text-white/85 hover:text-white text-sm font-bold rounded-[2px] hover:bg-black/25"
        >
          ‹
        </button>
        <span className="min-w-[84px] text-center font-mono-hud text-[11px] font-bold tracking-[0.08em] text-white uppercase tabular-nums">
          {valueLabel}
        </span>
        <button
          type="button"
          onClick={onNext}
          aria-label={`Next ${label}`}
          className="w-6 h-6 flex items-center justify-center text-white/85 hover:text-white text-sm font-bold rounded-[2px] hover:bg-black/25"
        >
          ›
        </button>
      </div>
    </div>
  );
}

function RangeRow({
  label,
  value,
  min,
  max,
  step,
  display,
  active,
  onFocus,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  active: boolean;
  onFocus: () => void;
  onChange: (v: number) => void;
}) {
  return (
    <div
      onMouseEnter={onFocus}
      onFocus={onFocus}
      className={`flex items-center justify-between gap-4 px-4 py-2.5 border-b border-white/10 last:border-b-0 transition-colors ${
        active
          ? 'bg-gradient-to-r from-[#E85A24]/88 via-[#C94D1B]/68 to-[#4A2010]/68'
          : 'hover:bg-white/6'
      }`}
    >
      <span className="font-mono-hud text-[11px] sm:text-[11.5px] font-semibold tracking-[0.09em] text-white uppercase shrink-0">
        {label}
      </span>
      <div className="flex items-center gap-2.5 w-[48%] min-w-[140px]">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-label={label}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          className="hz-slider flex-1"
        />
        <span className="w-10 text-right font-mono-hud text-[11px] font-bold text-white tabular-nums">
          {display}
        </span>
      </div>
    </div>
  );
}

function cycle<T>(arr: readonly T[], current: T, delta: 1 | -1): T {
  const idx = arr.indexOf(current);
  const start = idx < 0 ? 0 : idx;
  return arr[(start + delta + arr.length) % arr.length];
}

const CATEGORIES: Array<{ id: SettingsCategory; label: string }> = [
  { id: 'difficulty', label: 'DIFFICULTY & ASSISTS' },
  { id: 'video', label: 'VIDEO & GRAPHICS' },
  { id: 'audio', label: 'AUDIO' },
  { id: 'controls', label: 'CONTROLS & INPUT' },
  { id: 'hud', label: 'HUD & GAMEPLAY' },
  { id: 'records', label: 'SYSTEM & RECORDS' },
];

export function SettingsScreen({
  settings,
  activeQuality,
  fps = 60,
  backend,
  onUpdate,
  onUpdateGraphics,
  onSelectPreset,
  onClearRecords,
  onSelectTab,
  onOpenControls,
  onClose,
}: SettingsScreenProps) {
  const [cat, setCat] = useState<SettingsCategory>('video');
  const [focusedKey, setFocusedKey] = useState<string>('preset');
  const [detail, setDetail] = useState<DetailInfo>({
    title: 'GRAPHICS PRESET',
    body: 'Adjusts overall visual fidelity across shadows, terrain mesh, volumetric dust, and physical rust shaders. Changes apply immediately.',
  });

  const g = settings.graphics ?? GRAPHICS_PRESETS.high;
  const presets: readonly GraphicsPresetMode[] = ['auto', ...QUALITY_TIERS];
  const fpsCaps: readonly FpsCapOption[] = [0, 30, 60, 90, 120, 144];
  const shadowLevels: readonly ShadowQualityLevel[] = ['off', 'low', 'medium', 'high', 'ultra'];
  const drawLevels: readonly DrawDistanceLevel[] = ['near', 'normal', 'far', 'ultra', 'extreme'];
  const particleLevels: readonly ParticleQualityLevel[] = ['off', 'low', 'medium', 'high', 'ultra', 'extreme'];
  const diffOrder: readonly DifficultyId[] = ['rookie', 'pro', 'warlord'];

  const setFocus = (key: string, title: string, body: string) => {
    setFocusedKey(key);
    setDetail({ title, body });
  };

  const resPct = Math.round(g.resolutionScale * 100);
  const meterPct = Math.max(8, Math.min(100, (g.resolutionScale / 1.5) * 100));

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col justify-between px-4 sm:px-7 md:px-10 py-3.5 sm:py-5 overflow-hidden select-none bg-[#120F0D]/84"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
    >
      <div
        className="pointer-events-none fixed inset-0 -z-10"
        style={{
          background:
            'radial-gradient(ellipse at 70% 50%, rgba(28,22,18,0.42) 0%, rgba(12,10,8,0.88) 76%, rgba(8,7,6,0.96) 100%)',
        }}
      />

      <HorizonTopNav
        activeTab="settings"
        credits={settings.credits ?? 50000}
        driverLevel={settings.driverLevel ?? 1}
        frameBoost={g.frameBoost ?? 'balanced'}
        onSelectTab={onSelectTab}
        onCycleFrameBoost={() => onUpdateGraphics({ frameBoost: cycle(FRAME_BOOST_MODES, g.frameBoost ?? 'balanced', 1) })}
        onOpenControls={onOpenControls}
        rightActionLabel="DEFAULTS"
        onRightAction={() => onSelectPreset('high')}
      />

      <div className="flex-1 min-h-0 flex flex-col justify-center gap-3 py-2 overflow-y-auto md:overflow-hidden">
        <div className="hz-enter-hero">
          <span className="inline-block px-2 py-0.5 bg-[#E85A24] text-white font-mono-hud text-[9px] font-bold tracking-[0.14em] rounded-[2px]">
            APEX DIVISION // SYSTEM
          </span>
          <h1 className="font-display italic font-black text-[clamp(2.4rem,4.8vw,3.8rem)] leading-[0.86] text-white mt-1">
            SETTINGS
          </h1>
        </div>

        {/* 3-Column Forza Settings Grid */}
        <div className="hz-enter-card grid grid-cols-1 md:grid-cols-[200px_1fr_256px] lg:grid-cols-[224px_1fr_280px] gap-3.5 md:gap-4 min-h-0 max-h-[540px]">
          {/* Left Category Tabs */}
          <nav className="flex md:flex-col gap-1.5 overflow-x-auto md:overflow-visible az-mobile-scroll" aria-label="Settings categories">
            {CATEGORIES.map((c) => {
              const active = c.id === cat;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCat(c.id)}
                  className={`shrink-0 text-left px-3.5 py-2.5 sm:py-3 rounded-[5px] font-mono-hud text-[10.5px] font-bold tracking-[0.08em] transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#F4F3EE] text-[#141518] shadow-md'
                      : 'bg-[#1D1917]/82 border border-white/14 text-white/82 hover:border-white/55 hover:text-white'
                  }`}
                >
                  {c.label}
                </button>
              );
            })}
          </nav>

          {/* Center Option Rows */}
          <div className="hz-card rounded-[6px] overflow-y-auto">
            <div key={cat} className="hz-panel-swap">
            {cat === 'video' && (
              <div>
                <StepperRow
                  label="GRAPHICS PRESET"
                  valueLabel={settings.quality === 'auto' ? `AUTO (${activeQuality.toUpperCase()})` : settings.quality.toUpperCase()}
                  active={focusedKey === 'preset'}
                  onFocus={() =>
                    setFocus(
                      'preset',
                      'GRAPHICS PRESET',
                      'Adjusts overall visual fidelity across shadows, terrain mesh, dust plumes, and physical rust shaders. AUTO tracks your live GPU tier.'
                    )
                  }
                  onPrev={() => onSelectPreset(cycle(presets, settings.quality, -1))}
                  onNext={() => onSelectPreset(cycle(presets, settings.quality, 1))}
                />
                <StepperRow
                  label="FRAME BOOST"
                  valueLabel={(g.frameBoost ?? 'off').toUpperCase()}
                  active={focusedKey === 'frameBoost'}
                  onFocus={() =>
                    setFocus(
                      'frameBoost',
                      'FRAME BOOST ENGINE',
                      'Press [F] anytime during a race to switch dynamic resolution scaling and post-process load for locked frame pacing.'
                    )
                  }
                  onPrev={() => onUpdateGraphics({ frameBoost: cycle(FRAME_BOOST_MODES, g.frameBoost ?? 'off', -1) as FrameBoostMode })}
                  onNext={() => onUpdateGraphics({ frameBoost: cycle(FRAME_BOOST_MODES, g.frameBoost ?? 'off', 1) as FrameBoostMode })}
                />
                <StepperRow
                  label="FRAME RATE"
                  valueLabel={g.fpsCap === 0 ? 'UNLIMITED' : `${g.fpsCap} FPS`}
                  active={focusedKey === 'fpsCap'}
                  onFocus={() =>
                    setFocus('fpsCap', 'FRAME RATE LIMIT', 'Sets the maximum frame pacing ceiling. Lower caps reduce heat and stabilize laptops or mobile GPUs.')
                  }
                  onPrev={() => onUpdateGraphics({ fpsCap: cycle(fpsCaps, g.fpsCap, -1) })}
                  onNext={() => onUpdateGraphics({ fpsCap: cycle(fpsCaps, g.fpsCap, 1) })}
                />
                <RangeRow
                  label="RESOLUTION SCALE"
                  value={g.resolutionScale}
                  min={0.5}
                  max={1.5}
                  step={0.05}
                  display={`${resPct}%`}
                  active={focusedKey === 'res'}
                  onFocus={() =>
                    setFocus('res', 'RESOLUTION SCALE', 'Scales internal 3D render target resolution relative to your display while keeping UI text razor sharp.')
                  }
                  onChange={(v) => onUpdateGraphics({ resolutionScale: v })}
                />
                <StepperRow
                  label="SHADOW QUALITY"
                  valueLabel={(g.shadows ? g.shadowQuality : 'off').toUpperCase()}
                  active={focusedKey === 'shadows'}
                  onFocus={() =>
                    setFocus('shadows', 'DYNAMIC SHADOWS', 'Controls soft Vogel-disk grazing sunlight shadow cascades under cars, boulders, and canyon walls.')
                  }
                  onPrev={() => {
                    const next = cycle(shadowLevels, g.shadows ? g.shadowQuality : 'off', -1);
                    onUpdateGraphics({ shadowQuality: next, shadows: next !== 'off' });
                  }}
                  onNext={() => {
                    const next = cycle(shadowLevels, g.shadows ? g.shadowQuality : 'off', 1);
                    onUpdateGraphics({ shadowQuality: next, shadows: next !== 'off' });
                  }}
                />
                <StepperRow
                  label="DRAW DISTANCE"
                  valueLabel={g.drawDistance.toUpperCase()}
                  active={focusedKey === 'draw'}
                  onFocus={() =>
                    setFocus('draw', 'DRAW DISTANCE', 'Adjusts culling distance for distant canyon arches, dunes, rocks, and dust plumes.')
                  }
                  onPrev={() => onUpdateGraphics({ drawDistance: cycle(drawLevels, g.drawDistance, -1) })}
                  onNext={() => onUpdateGraphics({ drawDistance: cycle(drawLevels, g.drawDistance, 1) })}
                />
                <StepperRow
                  label="VOLUMETRIC DUST"
                  valueLabel={(g.particles ? g.particleQuality : 'off').toUpperCase()}
                  active={focusedKey === 'particles'}
                  onFocus={() =>
                    setFocus('particles', 'VOLUMETRIC DUST & FX', 'Controls density of regolith rooster tails, exhaust smoke, debris, and drift spark bursts.')
                  }
                  onPrev={() => {
                    const next = cycle(particleLevels, g.particles ? g.particleQuality : 'off', -1);
                    onUpdateGraphics({ particleQuality: next, particles: next !== 'off' });
                  }}
                  onNext={() => {
                    const next = cycle(particleLevels, g.particles ? g.particleQuality : 'off', 1);
                    onUpdateGraphics({ particleQuality: next, particles: next !== 'off' });
                  }}
                />
                <StepperRow
                  label="MOTION BLUR"
                  valueLabel={g.motionBlur ? 'ON' : 'OFF'}
                  active={focusedKey === 'blur'}
                  onFocus={() =>
                    setFocus('blur', 'MOTION BLUR', 'Radial velocity blur that intensifies above 85 km/h and during nitro boost surges.')
                  }
                  onPrev={() => onUpdateGraphics({ motionBlur: !g.motionBlur })}
                  onNext={() => onUpdateGraphics({ motionBlur: !g.motionBlur })}
                />
                <RangeRow
                  label="FIELD OF VIEW"
                  value={g.fovOffset}
                  min={-10}
                  max={15}
                  step={1}
                  display={`${g.fovOffset >= 0 ? '+' : ''}${g.fovOffset}°`}
                  active={focusedKey === 'fov'}
                  onFocus={() =>
                    setFocus('fov', 'FIELD OF VIEW OFFSET', 'Widens or narrows the base chase/hood camera angle. Wider FOV accentuates speed sensation.')
                  }
                  onChange={(v) => onUpdateGraphics({ fovOffset: v })}
                />
              </div>
            )}

            {cat === 'difficulty' && (
              <div>
                <StepperRow
                  label="AI PACK AGGRESSION"
                  valueLabel={DIFFICULTIES[settings.difficulty].label}
                  active={focusedKey === 'diff'}
                  onFocus={() =>
                    setFocus('diff', 'AI PACK AGGRESSION', 'Scales rival speed, drafting, blocking, and ramming aggression across Rookie, Pro, and Warlord packs.')
                  }
                  onPrev={() => onUpdate({ difficulty: cycle(diffOrder, settings.difficulty, -1) })}
                  onNext={() => onUpdate({ difficulty: cycle(diffOrder, settings.difficulty, 1) })}
                />
                <StepperRow
                  label="CAMERA SHAKE & ROLL"
                  valueLabel={g.cameraShake ? 'ON' : 'OFF'}
                  active={focusedKey === 'shake'}
                  onFocus={() =>
                    setFocus('shake', 'CAMERA SHAKE & ROLL', 'Dynamic impact jolts, curb rumble buzz, landing dips, and corner banking Dutch-roll.')
                  }
                  onPrev={() => onUpdateGraphics({ cameraShake: !g.cameraShake })}
                  onNext={() => onUpdateGraphics({ cameraShake: !g.cameraShake })}
                />
                <StepperRow
                  label="NITRO SPEED LINES"
                  valueLabel={g.speedLines ? 'ON' : 'OFF'}
                  active={focusedKey === 'lines'}
                  onFocus={() =>
                    setFocus('lines', 'NITRO SPEED LINES', 'Displays crisp radial speed streaks around the viewport edges during nitro acceleration.')
                  }
                  onPrev={() => onUpdateGraphics({ speedLines: !g.speedLines })}
                  onNext={() => onUpdateGraphics({ speedLines: !g.speedLines })}
                />
                <RangeRow
                  label="BRIGHTNESS"
                  value={g.brightness}
                  min={0.75}
                  max={1.35}
                  step={0.01}
                  display={`${Math.round(g.brightness * 100)}%`}
                  active={focusedKey === 'bright'}
                  onFocus={() => setFocus('bright', 'EXPOSURE / BRIGHTNESS', 'Balances global scene exposure for daylight desert or high-contrast lunar night stages.')}
                  onChange={(v) => onUpdateGraphics({ brightness: v })}
                />
                <RangeRow
                  label="CONTRAST"
                  value={g.contrast}
                  min={0.9}
                  max={1.2}
                  step={0.005}
                  display={`${Math.round(g.contrast * 100)}%`}
                  active={focusedKey === 'contrast'}
                  onFocus={() => setFocus('contrast', 'DISPLAY CONTRAST', 'Fine-tunes shadow depth and sunlit highlight punch across all 5 planetary environments.')}
                  onChange={(v) => onUpdateGraphics({ contrast: v })}
                />
              </div>
            )}

            {cat === 'audio' && (
              <div>
                <StepperRow
                  label="MASTER AUDIO"
                  valueLabel={settings.muted ? 'MUTED' : 'ON'}
                  active={focusedKey === 'mute'}
                  onFocus={() =>
                    setFocus('mute', 'HELMET & ENGINE AUDIO', 'Controls V8/rotary engine synth, sequential shift pops, turbo flutter, drift chimes, impacts, and war drums.')
                  }
                  onPrev={() => onUpdate({ muted: !settings.muted })}
                  onNext={() => onUpdate({ muted: !settings.muted })}
                />
              </div>
            )}

            {cat === 'controls' && (
              <div className="p-4 space-y-2.5">
                {[
                  ['WASD / ARROWS', 'Drive, brake/reverse & steer'],
                  ['SHIFT / CTRL', 'Handbrake power slide (charges slingshot)'],
                  ['SPACE', 'Nitro boost (230 km/h)'],
                  ['C', 'Cycle Chase Close / Chase Wide / Hood Blower'],
                  ['TAB', 'Interactive full-map explorer'],
                  ['F', 'Cycle Frame Boost (OFF / BAL / TURBO / MAX)'],
                  ['R / M / P', 'Reset to track / Mute / Pause'],
                ].map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between gap-3 border-b border-white/10 pb-2 last:border-b-0">
                    <kbd className="font-mono-hud text-[10px] font-bold px-2 py-0.5 bg-black/50 border border-white/22 text-[#E85A24] shrink-0">
                      {k}
                    </kbd>
                    <span className="font-mono-hud text-[10px] text-white/86 text-right">{v}</span>
                  </div>
                ))}
              </div>
            )}

            {cat === 'hud' && (
              <div>
                <StepperRow
                  label="FPS & TIER BADGE"
                  valueLabel={g.showFps ? 'ON' : 'OFF'}
                  active={focusedKey === 'fps'}
                  onFocus={() => setFocus('fps', 'SHOW FPS COUNTER', 'Displays live FPS and active Frame Boost tier directly in the racing HUD.')}
                  onPrev={() => onUpdateGraphics({ showFps: !g.showFps })}
                  onNext={() => onUpdateGraphics({ showFps: !g.showFps })}
                />
                <StepperRow
                  label="TIRE TRACKS"
                  valueLabel={g.tireTracks ? 'ON' : 'OFF'}
                  active={focusedKey === 'tracks'}
                  onFocus={() => setFocus('tracks', 'LUNAR TIRE TRACKS', 'Leaves persistent 4-wheel chevron tread marks in dust, sand, and regolith.')}
                  onPrev={() => onUpdateGraphics({ tireTracks: !g.tireTracks })}
                  onNext={() => onUpdateGraphics({ tireTracks: !g.tireTracks })}
                />
                <StepperRow
                  label="HDR BLOOM"
                  valueLabel={g.bloom ? 'ON' : 'OFF'}
                  active={focusedKey === 'bloom'}
                  onFocus={() => setFocus('bloom', 'HDR BLOOM', 'Adds crisp glow around exhaust flames, brake rotors, and sunlit sky cores.')}
                  onPrev={() => onUpdateGraphics({ bloom: !g.bloom })}
                  onNext={() => onUpdateGraphics({ bloom: !g.bloom })}
                />
                <RangeRow
                  label="BLOOM INTENSITY"
                  value={g.bloomIntensity}
                  min={0}
                  max={1.5}
                  step={0.05}
                  display={`${Math.round(g.bloomIntensity * 100)}%`}
                  active={focusedKey === 'bloomAmt'}
                  onFocus={() => setFocus('bloomAmt', 'BLOOM INTENSITY', 'Controls strength of HDR highlight halos without blurring terrain detail.')}
                  onChange={(v) => onUpdateGraphics({ bloomIntensity: v, bloom: v > 0.01 })}
                />
                <StepperRow
                  label="AMBIENT OCCLUSION"
                  valueLabel={g.ambientOcclusion ? 'ON' : 'OFF'}
                  active={focusedKey === 'ao'}
                  onFocus={() => setFocus('ao', 'AMBIENT OCCLUSION', 'Depth-aware contact shading under tires, rocks, and canyon crevices.')}
                  onPrev={() => onUpdateGraphics({ ambientOcclusion: !g.ambientOcclusion })}
                  onNext={() => onUpdateGraphics({ ambientOcclusion: !g.ambientOcclusion })}
                />
                <StepperRow
                  label="COLOR GRADING"
                  valueLabel={g.colorGrading ? 'ON' : 'OFF'}
                  active={focusedKey === 'grade'}
                  onFocus={() => setFocus('grade', 'WASTELAND COLOR GRADE', 'Filmic split-tone LUT keeping obsidian darks rich and sunlit dust warm.')}
                  onPrev={() => onUpdateGraphics({ colorGrading: !g.colorGrading })}
                  onNext={() => onUpdateGraphics({ colorGrading: !g.colorGrading })}
                />
                <StepperRow
                  label="HEAT HAZE & FLARE"
                  valueLabel={g.heatHaze ? 'ON' : 'OFF'}
                  active={focusedKey === 'haze'}
                  onFocus={() => setFocus('haze', 'EXHAUST HEAT HAZE', 'Refractive mirage shimmer behind zoomie pipes and nitro burners.')}
                  onPrev={() => onUpdateGraphics({ heatHaze: !g.heatHaze, anamorphicFlare: !g.heatHaze })}
                  onNext={() => onUpdateGraphics({ heatHaze: !g.heatHaze, anamorphicFlare: !g.heatHaze })}
                />
                <StepperRow
                  label="FILM GRAIN"
                  valueLabel={g.filmGrain ? 'ON' : 'OFF'}
                  active={focusedKey === 'grain'}
                  onFocus={() => setFocus('grain', 'FILM GRAIN', 'Subtle animated cinema grain texture layered lightly over post-processing.')}
                  onPrev={() => onUpdateGraphics({ filmGrain: !g.filmGrain })}
                  onNext={() => onUpdateGraphics({ filmGrain: !g.filmGrain })}
                />
              </div>
            )}

            {cat === 'records' && (
              <div className="p-4 space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  {TRACK_MAPS.map((m) => {
                    const rec = settings.bestRecordsByMap?.[m.id];
                    return (
                      <div key={m.id} className="px-3 py-2 rounded-[4px] bg-black/45 border border-white/12 flex items-center justify-between font-mono-hud text-[10px]">
                        <span className="text-white/88 font-bold">{CIRCUIT_SHORT_LABEL[m.id]}</span>
                        <span className="text-[#F2C200] tabular-nums">
                          {rec?.raceTime ? formatRaceTime(rec.raceTime) : '--:--'}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2 pt-2 border-t border-white/12">
                  <button
                    type="button"
                    onClick={onClearRecords}
                    className="px-4 py-2 rounded-[4px] bg-[#9A2E1A]/40 border border-[#E85A24] hover:bg-[#9A2E1A]/70 font-mono-hud text-[10px] font-bold tracking-[0.1em] text-white"
                  >
                    CLEAR RECORDS
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectPreset('high')}
                    className="px-4 py-2 rounded-[4px] bg-black/45 border border-white/24 hover:border-white font-mono-hud text-[10px] font-bold tracking-[0.1em] text-white"
                  >
                    RESET DEFAULTS
                  </button>
                </div>
              </div>
            )}
          </div>
          </div>

          {/* Right Contextual Detail Card + Real Live Telemetry */}
          <aside className="hidden md:flex hz-card rounded-[6px] p-4 flex-col justify-between gap-4 h-fit">
            <div key={focusedKey} className="hz-hero-swap">
              <h2 className="font-display font-black text-2xl leading-none text-white tracking-wide">
                {detail.title}
              </h2>
              <p className="font-mono-hud text-[10px] leading-relaxed text-white/74 mt-2.5">
                {detail.body}
              </p>
            </div>

            <div className="border-t border-white/12 pt-3 space-y-1.5">
              <div className="flex items-center justify-between font-mono-hud text-[9.5px] font-bold tracking-[0.08em]">
                <span className="text-white/80">RENDER SCALE</span>
                <span className="text-white tabular-nums">{resPct}%</span>
              </div>
              <div className="h-2.5 w-full bg-white/12 rounded-[2px] overflow-hidden">
                <div
                  className="hz-bar-gpu h-full w-full bg-[#E85A24]"
                  style={{ transform: `scaleX(${Math.max(0.05, meterPct / 100)})` }}
                />
              </div>
              <div className="flex items-center justify-between font-mono-hud text-[9px] text-white/62 pt-0.5 tabular-nums">
                <span>{backend.toUpperCase()} · {activeQuality.toUpperCase()}</span>
                <span className="text-[#6EE7A8] font-bold">{Math.round(fps)} FPS</span>
              </div>
            </div>
          </aside>
        </div>
      </div>

      <HorizonFooter
        items={[
          { key: 'A', color: '#4CD964', label: 'DONE', onClick: onClose },
          { key: 'B', color: '#FF5E57', label: 'BACK', onClick: onClose },
          { key: 'X', color: '#4EA8FF', label: 'RESET DEFAULTS', onClick: () => onSelectPreset('high') },
          { key: 'Y', color: '#E8C536', label: 'CONTROLS', onClick: onOpenControls },
        ]}
      />
    </div>
  );
}
