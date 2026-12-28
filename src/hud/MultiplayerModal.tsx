import { useState } from 'react';
import { formatRaceTime } from '../game/raceState';
import { TRACK_MAPS, type FrameBoostMode, type MapId, type MapRecord, type PlayerVehicleId } from '../game/types';
import {
  normalizeRoomCode,
  type MultiplayerMode,
  type RoomSnapshot,
} from '../multiplayer/roomManager';
import { CIRCUIT_ART_URL, CIRCUIT_SHORT_LABEL } from './horizonUi';
import {
  HorizonFooter,
  HorizonPiBadge,
  HorizonTopNav,
  type HorizonTopTab,
} from './HorizonChrome';

interface MultiplayerModalProps {
  room: RoomSnapshot;
  defaultMapId: MapId;
  vehicle?: PlayerVehicleId;
  credits?: number;
  driverLevel?: number;
  frameBoost?: FrameBoostMode;
  bestRecordsByMap?: Partial<Record<MapId, MapRecord>>;
  onSelectTab?: (tab: HorizonTopTab) => void;
  onCycleFrameBoost?: () => void;
  onOpenControls?: () => void;
  onHostRoom: (opts: {
    mode: MultiplayerMode;
    mapId: MapId;
    fillBots: boolean;
    playerName: string;
  }) => void;
  onJoinRoom: (opts: { code: string; playerName: string }) => void;
  onChangeLobbyOptions: (opts: {
    mode?: MultiplayerMode;
    mapId?: MapId;
    fillBots?: boolean;
  }) => void;
  onStartRace: () => void;
  onLeaveRoom: () => void;
  onClose: () => void;
}

function IconDualCars({ className = 'w-6 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 20" className={`${className} fill-current`} aria-hidden="true">
      <path d="M4.5 9L6 5.5A1.5 1.5 0 0 1 7.4 4.5h6.2a1.5 1.5 0 0 1 1.4 1L16.5 9h1a1 1 0 0 1 1 1v4a.8.8 0 0 1-.8.8h-.9a1.6 1.6 0 0 1-3.1 0H7.3a1.6 1.6 0 0 1-3.1 0h-.9A.8.8 0 0 1 2.5 14v-4a1 1 0 0 1 1-1h1z" opacity="0.6" transform="translate(8,-2)" />
      <path d="M4.5 9L6 5.5A1.5 1.5 0 0 1 7.4 4.5h6.2a1.5 1.5 0 0 1 1.4 1L16.5 9h1a1 1 0 0 1 1 1v4a.8.8 0 0 1-.8.8h-.9a1.6 1.6 0 0 1-3.1 0H7.3a1.6 1.6 0 0 1-3.1 0h-.9A.8.8 0 0 1 2.5 14v-4a1 1 0 0 1 1-1h1z" transform="translate(0,2)" />
    </svg>
  );
}

function IconConvoy({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-current`} aria-hidden="true">
      <circle cx="9" cy="8" r="3" />
      <circle cx="17" cy="9" r="2.3" />
      <path d="M3 19c0-3 2.7-5 6-5s6 2 6 5" />
      <path d="M15.5 14.2c2.8.2 5 1.9 5 4.8" />
    </svg>
  );
}

function IconTrophySmall({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2" aria-hidden="true">
      <path d="M7 4h10v6a5 5 0 0 1-10 0V4z" />
      <path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3" />
      <path d="M12 15v5M8 20h8" />
    </svg>
  );
}

function IconCalendarSmall({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} fill-none stroke-current`} strokeWidth="2" aria-hidden="true">
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </svg>
  );
}

export function MultiplayerModal({
  room,
  defaultMapId,
  vehicle = 'war_rig',
  credits = 50000,
  driverLevel = 1,
  frameBoost = 'balanced',
  bestRecordsByMap = {},
  onSelectTab,
  onCycleFrameBoost,
  onOpenControls,
  onHostRoom,
  onJoinRoom,
  onChangeLobbyOptions,
  onStartRace,
  onLeaveRoom,
  onClose,
}: MultiplayerModalProps) {
  const [subView, setSubView] = useState<'hub' | 'join' | 'records' | 'circuit'>('hub');
  const [mapId, setMapId] = useState<MapId>(defaultMapId);
  const [fillBots, setFillBots] = useState(true);
  const [playerName, setPlayerName] = useState(room.localName || 'DRIVER');
  const [joinCode, setJoinCode] = useState('');
  const [copied, setCopied] = useState(false);

  const inLobby = room.status === 'lobby' || room.status === 'preparing';
  const isPreparing = room.status === 'preparing';
  const busy = room.status === 'creating' || room.status === 'joining';
  const isHost = room.role === 'host';
  const activeMap = TRACK_MAPS.find((m) => m.id === (inLobby ? room.mapId : mapId)) ?? TRACK_MAPS[0];

  const handleCopy = () => {
    if (!room.code) return;
    navigator.clipboard?.writeText(room.code).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const navSelect = (tab: HorizonTopTab) => {
    if (tab === 'online') return;
    if (onSelectTab) onSelectTab(tab);
    else onClose();
  };

  return (
    <div
      className="fixed inset-0 z-30 flex flex-col justify-between px-4 sm:px-7 md:px-10 py-3.5 sm:py-5 overflow-y-auto select-none pointer-events-none"
      role="dialog"
      aria-modal="true"
      aria-label="Online multiplayer"
    >
      {/* Warm left-half scrim leaves right 50% live 3D car & rivals completely open! */}
      <div
        className="pointer-events-none fixed inset-y-0 left-0 w-[68%] -z-10"
        style={{
          background:
            'linear-gradient(90deg, rgba(16,12,10,0.82) 0%, rgba(18,14,11,0.52) 56%, rgba(18,14,11,0) 100%)',
        }}
      />
      <div
        className="pointer-events-none fixed inset-x-0 top-0 h-24 -z-10"
        style={{ background: 'linear-gradient(180deg, rgba(8,8,10,0.72) 0%, rgba(8,8,10,0) 100%)' }}
      />
      <div
        className="pointer-events-none fixed inset-x-0 bottom-0 h-24 -z-10"
        style={{ background: 'linear-gradient(0deg, rgba(8,8,10,0.74) 0%, rgba(8,8,10,0) 100%)' }}
      />

      <HorizonTopNav
        activeTab="online"
        credits={credits}
        driverLevel={driverLevel}
        frameBoost={frameBoost}
        onSelectTab={navSelect}
        onCycleFrameBoost={onCycleFrameBoost}
        onOpenControls={onOpenControls}
      />

      {/* Left-Half Online Hub / Lobby */}
      <div className="pointer-events-auto w-full max-w-[540px] flex flex-col justify-center my-auto py-2 gap-2.5">
        <div className="hz-enter-hero">
          <span className="inline-block px-2 py-0.5 bg-[#E85A24] text-white font-mono-hud text-[9px] font-bold tracking-[0.14em] rounded-[2px]">
            APEX DIVISION // MULTIPLAYER
          </span>
          <h1 className="font-display italic font-black text-[clamp(2.6rem,5.2vw,4.1rem)] leading-[0.86] text-white drop-shadow-[0_4px_20px_rgba(0,0,0,0.75)] mt-1">
            ONLINE
          </h1>
        </div>

        {inLobby ? (
          <div className="hz-panel-swap hz-card rounded-[6px] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/12">
              <div>
                <div className="font-mono-hud text-[9px] font-bold tracking-[0.14em] text-[#E85A24]">
                  CONVOY ROOM · {room.mode.toUpperCase()} ({room.players.length}/{room.maxPlayers})
                  {room.pingMs !== null && room.pingMs > 0 ? ` · ${room.pingMs} MS` : ''}
                </div>
                <div className="font-mono-hud text-3xl font-bold tracking-[0.26em] text-white leading-tight select-all">
                  {room.code}
                </div>
              </div>
              <button
                type="button"
                onClick={handleCopy}
                className="px-3.5 py-2 rounded-[4px] bg-[#F4F3EE] text-[#141518] font-mono-hud text-[10px] font-bold tracking-[0.12em]"
              >
                {copied ? 'COPIED!' : 'COPY CODE'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="bg-black/40 border border-white/12 rounded-[4px] p-2">
                <div className="font-mono-hud text-[8.5px] text-white/58 mb-1">FORMAT</div>
                <div className="grid grid-cols-2 gap-1">
                  {(['1v1', '1v6'] as MultiplayerMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      disabled={!isHost}
                      onClick={() => onChangeLobbyOptions({ mode: m })}
                      className={`py-1 rounded-[3px] font-display font-black text-base ${
                        room.mode === m ? 'bg-[#E85A24] text-white' : 'bg-black/45 text-white/65 disabled:opacity-50'
                      }`}
                    >
                      {m.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
              <div className="bg-black/40 border border-white/12 rounded-[4px] p-2">
                <div className="font-mono-hud text-[8.5px] text-white/58 mb-1">CIRCUIT</div>
                {isHost ? (
                  <select
                    value={room.mapId}
                    onChange={(e) => onChangeLobbyOptions({ mapId: e.target.value as MapId })}
                    className="w-full bg-[#151311] border border-white/22 px-2 py-1 font-mono-hud text-[10px] text-white outline-none rounded-[3px]"
                  >
                    {TRACK_MAPS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {CIRCUIT_SHORT_LABEL[m.id]} ({m.lengthLabel})
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="font-display font-black text-lg text-white">{CIRCUIT_SHORT_LABEL[activeMap.id]}</div>
                )}
              </div>
            </div>

            {room.mode === '1v6' && isHost && (
              <label className="flex items-center justify-between gap-2 px-3 py-1.5 bg-black/38 border border-white/12 rounded-[4px] cursor-pointer">
                <span className="font-mono-hud text-[9.5px] text-white/82">FILL EMPTY SLOTS WITH AI BOTS</span>
                <input
                  type="checkbox"
                  checked={room.fillBots}
                  onChange={(e) => onChangeLobbyOptions({ fillBots: e.target.checked })}
                  className="accent-[#E85A24] w-4 h-4"
                />
              </label>
            )}

            <div className="space-y-1 max-h-[148px] overflow-y-auto">
              {room.players.map((p) => (
                <div key={p.id} className="flex items-center justify-between px-3 py-1.5 rounded-[4px] bg-black/42 border border-white/12">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2.5 h-3.5 border border-white/30" style={{ backgroundColor: p.color }} />
                    <span className="font-display font-bold text-lg leading-none text-white truncate">{p.name}</span>
                    {p.id === room.localId && (
                      <span className="font-mono-hud text-[8px] font-bold px-1.5 py-0.5 bg-[#F4F3EE] text-[#141518] rounded-[2px]">
                        YOU
                      </span>
                    )}
                    {isPreparing && (
                      <span className={`font-mono-hud text-[8px] font-bold px-1.5 py-0.5 rounded-[2px] border ${p.ready ? 'border-[#4CD964] text-[#4CD964]' : 'border-[#F2C200] text-[#F2C200]'}`}>
                        {p.ready ? 'SYNCED' : 'LOADING'}
                      </span>
                    )}
                  </div>
                  <span className="font-mono-hud text-[9.5px] text-white/62 tabular-nums">
                    P{p.slot + 1} · #{p.number}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={onLeaveRoom}
                className="hz-tile-dark rounded-[4px] px-4 py-2 font-mono-hud text-[10px] font-bold text-white"
              >
                LEAVE
              </button>
              {isPreparing ? (
                <div className="flex-1 py-2 rounded-[4px] bg-[#16261C] border border-[#4CD964]/65 text-center font-mono-hud text-[10px] font-bold text-[#6EE7A8]">
                  SYNCING PLAYERS...
                </div>
              ) : isHost ? (
                <button
                  type="button"
                  onClick={onStartRace}
                  className="hz-cta-orange flex-1 py-2 rounded-[4px] bg-[#E85A24] hover:bg-[#F36B36] text-white font-mono-hud text-[11px] font-bold tracking-[0.12em] flex items-center justify-center gap-2"
                >
                  <span className="hz-btn-glyph bg-white/18 border border-white/85 text-white">A</span>
                  START {room.mode.toUpperCase()} RACE
                </button>
              ) : (
                <div className="flex-1 py-2 rounded-[4px] bg-black/45 border border-white/16 text-center font-mono-hud text-[10px] text-[#F2C200]">
                  WAITING FOR HOST...
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Featured 1V6 Card */}
            <div key={subView} className="hz-panel-swap hz-enter-card">
            {subView === 'hub' && (
              <div className="hz-card rounded-[6px] overflow-hidden ring-1 ring-white/55">
                <div className="relative h-[138px] sm:h-[152px] overflow-hidden bg-[#181311]">
                  <img
                    src={CIRCUIT_ART_URL[activeMap.id]}
                    alt=""
                    aria-hidden="true"
                    className="w-full h-full object-cover"
                  />
                  <div
                    className="absolute inset-0"
                    style={{
                      background:
                        'linear-gradient(180deg, rgba(16,13,11,0.72) 0%, rgba(16,13,11,0.28) 52%, rgba(16,13,11,0.90) 100%)',
                    }}
                  />
                  <div className="absolute inset-x-4 top-3">
                    <div className="font-display font-black text-2xl sm:text-[1.9rem] leading-[0.88] text-white drop-shadow-md">
                      1V6 WASTELAND
                      <br />
                      SHOWDOWN
                    </div>
                  </div>
                  <div className="absolute inset-x-4 bottom-2.5 font-mono-hud text-[9.5px] font-semibold tracking-[0.08em] text-white/84">
                    P2P SYNCED START · {CIRCUIT_SHORT_LABEL[activeMap.id]} · {fillBots ? 'BOTS ON' : 'HUMANS ONLY'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onHostRoom({ mode: '1v6', mapId, fillBots, playerName })}
                  className="hz-cta-orange w-full py-2.5 px-4 bg-[#E85A24] hover:bg-[#F36B36] disabled:opacity-60 text-white font-mono-hud text-[11px] font-bold tracking-[0.12em] flex items-center gap-2"
                >
                  <span className="hz-btn-glyph bg-white/18 border border-white/85 text-white">A</span>
                  {busy ? 'CREATING ROOM...' : 'HOST 1V6 SHOWDOWN'}
                </button>
              </div>
            )}

            {subView === 'join' && (
              <div className="hz-card rounded-[6px] p-4 space-y-2.5">
                <div className="flex items-center justify-between border-b border-white/12 pb-1.5">
                  <span className="font-mono-hud text-[10px] font-bold tracking-[0.12em] text-[#E85A24]">
                    JOIN CONVOY LOBBY
                  </span>
                  <button type="button" onClick={() => setSubView('hub')} className="font-mono-hud text-[9.5px] text-white/74 hover:text-white">
                    ← BACK
                  </button>
                </div>
                <input
                  type="text"
                  maxLength={12}
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value.toUpperCase())}
                  placeholder="DRIVER NAME"
                  className="w-full bg-black/50 border border-white/22 rounded-[4px] px-3 py-1.5 font-mono-hud text-xs tracking-[0.12em] text-white outline-none focus:border-[#E85A24]"
                />
                <input
                  type="text"
                  maxLength={6}
                  value={joinCode}
                  onChange={(e) => setJoinCode(normalizeRoomCode(e.target.value))}
                  placeholder="ROOM CODE (EX: A7K9P2)"
                  className="w-full bg-black/55 border border-white/28 rounded-[4px] px-3 py-2 font-mono-hud text-xl text-center font-bold tracking-[0.26em] text-[#F2C200] outline-none focus:border-[#E85A24]"
                />
                <button
                  type="button"
                  disabled={busy || joinCode.length < 4}
                  onClick={() => onJoinRoom({ code: joinCode, playerName })}
                  className="wasteland-btn w-full py-2.5 rounded-[4px] bg-[#E85A24] hover:bg-[#F36B36] disabled:opacity-50 text-white font-mono-hud text-[11px] font-bold tracking-[0.12em]"
                >
                  {busy ? 'CONNECTING...' : 'JOIN WITH CODE'}
                </button>
              </div>
            )}

            {subView === 'records' && (
              <div className="hz-card rounded-[6px] p-3.5 space-y-2">
                <div className="flex items-center justify-between border-b border-white/12 pb-1.5">
                  <span className="font-mono-hud text-[10px] font-bold tracking-[0.12em] text-[#E85A24]">
                    PERSONAL CIRCUIT RECORDS
                  </span>
                  <button type="button" onClick={() => setSubView('hub')} className="font-mono-hud text-[9.5px] text-white/74 hover:text-white">
                    ← BACK
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5 max-h-[146px] overflow-y-auto">
                  {TRACK_MAPS.map((m) => (
                    <div key={m.id} className="px-2.5 py-1.5 rounded-[4px] bg-black/42 border border-white/12 flex items-center justify-between font-mono-hud text-[9px]">
                      <span className="text-white/88 font-bold">{CIRCUIT_SHORT_LABEL[m.id]}</span>
                      <span className="text-[#F2C200] tabular-nums">
                        {bestRecordsByMap[m.id]?.raceTime ? formatRaceTime(bestRecordsByMap[m.id]!.raceTime) : '--:--'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {subView === 'circuit' && (
              <div className="hz-card rounded-[6px] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between border-b border-white/12 pb-1.5">
                  <span className="font-mono-hud text-[10px] font-bold tracking-[0.12em] text-[#E85A24]">
                    HOST CIRCUIT &amp; BOTS
                  </span>
                  <button type="button" onClick={() => setSubView('hub')} className="font-mono-hud text-[9.5px] text-white/74 hover:text-white">
                    ← BACK
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {TRACK_MAPS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setMapId(m.id)}
                      className={`py-1.5 rounded-[3px] font-mono-hud text-[9px] font-bold border ${
                        m.id === mapId ? 'bg-[#E85A24] border-[#E85A24] text-white' : 'bg-black/45 border-white/16 text-white/78'
                      }`}
                    >
                      {CIRCUIT_SHORT_LABEL[m.id]}
                    </button>
                  ))}
                </div>
                <label className="flex items-center justify-between px-2.5 py-1.5 bg-black/38 border border-white/12 rounded-[4px] cursor-pointer">
                  <span className="font-mono-hud text-[9px] text-white/82">FILL 1V6 WITH AI BOTS</span>
                  <input type="checkbox" checked={fillBots} onChange={(e) => setFillBots(e.target.checked)} className="accent-[#E85A24] w-4 h-4" />
                </label>
              </div>
            )}

            {/* 2x2 Action Tiles */}
            </div>
            <div className="hz-enter-tiles grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => onHostRoom({ mode: '1v1', mapId, fillBots: false, playerName })}
                className="hz-tile-white rounded-[6px] p-3 h-[86px] flex flex-col justify-between text-left"
              >
                <div className="flex items-start justify-between">
                  <span className="font-display font-black text-[1.45rem] leading-none">1V1 DUEL</span>
                  <IconDualCars className="w-6 h-5 opacity-85" />
                </div>
                <span className="font-mono-hud text-[8.5px] font-semibold tracking-[0.08em] text-[#141518]/78">
                  HEAD-TO-HEAD SPRINT
                </span>
              </button>

              <button
                type="button"
                onClick={() => setSubView('join')}
                className="hz-tile-dark rounded-[6px] p-3 h-[86px] flex flex-col justify-between text-left text-white"
              >
                <div className="flex items-start justify-between">
                  <span className="font-display font-black text-[1.35rem] leading-none">CONVOY LOBBY</span>
                  <IconConvoy className="w-5 h-5 text-white/90" />
                </div>
                <span className="font-mono-hud text-[8.5px] tracking-[0.08em] text-white/70">
                  JOIN WITH CODE
                </span>
              </button>

              <button
                type="button"
                onClick={() => setSubView('records')}
                className="hz-tile-dark rounded-[6px] p-3 h-[76px] flex flex-col justify-between text-left text-white"
              >
                <div className="flex items-start justify-between">
                  <span className="font-display font-black text-[1.2rem] leading-none">RIVALS &amp; RECORDS</span>
                  <IconTrophySmall className="w-4 h-4 text-white/88" />
                </div>
                <span className="font-mono-hud text-[8.5px] tracking-[0.08em] text-white/68">
                  {TRACK_MAPS.filter((m) => bestRecordsByMap[m.id]?.raceTime).length}/{TRACK_MAPS.length} CIRCUITS
                </span>
              </button>

              <button
                type="button"
                onClick={() => setSubView('circuit')}
                className="hz-tile-dark rounded-[6px] p-3 h-[76px] flex flex-col justify-between text-left text-white"
              >
                <div className="flex items-start justify-between">
                  <span className="font-display font-black text-[1.2rem] leading-none">CIRCUIT SELECT</span>
                  <IconCalendarSmall className="w-4 h-4 text-white/88" />
                </div>
                <span className="font-mono-hud text-[8.5px] tracking-[0.08em] text-white/68">
                  {CIRCUIT_SHORT_LABEL[activeMap.id]} · {activeMap.lengthLabel}
                </span>
              </button>
            </div>
          </>
        )}

        {room.error && (
          <div role="alert" className="px-3 py-2 rounded-[4px] bg-[#9A2E1A]/45 border border-[#E85A24] font-mono-hud text-[10px] text-white">
            {room.error}
          </div>
        )}
      </div>

      <HorizonFooter
        items={[
          { key: 'A', color: '#4CD964', label: 'HOST 1V6', onClick: () => !inLobby && onHostRoom({ mode: '1v6', mapId, fillBots, playerName }) },
          { key: 'B', color: '#FF5E57', label: 'BACK', onClick: onClose },
          { key: 'X', color: '#4EA8FF', label: 'JOIN CODE', onClick: () => !inLobby && setSubView('join') },
          { key: 'Y', color: '#E8C536', label: 'CIRCUIT', onClick: () => !inLobby && setSubView('circuit') },
        ]}
        rightContent={
          <>
            <HorizonPiBadge vehicleId={vehicle} />
            <div className="px-3 py-1.5 rounded-[3px] bg-black/58 border border-white/16 font-mono-hud text-[10px] font-bold tracking-[0.08em] text-white tabular-nums">
              P2P · {room.pingMs !== null && room.pingMs > 0 ? `${room.pingMs} MS` : 'READY'}
            </div>
          </>
        }
      />
    </div>
  );
}
