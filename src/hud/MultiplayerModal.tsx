import { useState } from 'react';
import { TRACK_MAPS, type MapId } from '../game/types';
import {
  normalizeRoomCode,
  type MultiplayerMode,
  type RoomSnapshot,
} from '../multiplayer/roomManager';

interface MultiplayerModalProps {
  room: RoomSnapshot;
  defaultMapId: MapId;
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

export function MultiplayerModal({
  room,
  defaultMapId,
  onHostRoom,
  onJoinRoom,
  onChangeLobbyOptions,
  onStartRace,
  onLeaveRoom,
  onClose,
}: MultiplayerModalProps) {
  const [tab, setTab] = useState<'host' | 'join'>('host');
  const [mode, setMode] = useState<MultiplayerMode>('1v1');
  const [mapId, setMapId] = useState<MapId>(defaultMapId);
  const [fillBots, setFillBots] = useState(true);
  const [playerName, setPlayerName] = useState(room.localName || 'DRIVER');
  const [joinCode, setJoinCode] = useState('');
  const [copied, setCopied] = useState(false);

  const inLobby = room.status === 'lobby';
  const busy = room.status === 'creating' || room.status === 'joining';
  const isHost = room.role === 'host';
  const activeMap = TRACK_MAPS.find((m) => m.id === (inLobby ? room.mapId : mapId)) ?? TRACK_MAPS[0];

  const handleCopy = () => {
    if (!room.code) return;
    navigator.clipboard?.writeText(room.code).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-[#07080A]/86"
      role="dialog"
      aria-modal="true"
      aria-label="Multiplayer lobby"
      onClick={onClose}
    >
      <div
        className="modal-enter az-modal-compact az-panel corner-ticks w-full max-w-lg max-h-[94dvh] overflow-y-auto border border-[#EDE8DF]/26 p-4 sm:p-6 flex flex-col gap-3 sm:gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#EDE8DF]/14 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-display font-black text-4xl leading-none tracking-wide text-[#EDE8DF]">
                MULTIPLAYER
              </h2>
              <span className="font-mono-hud text-[9px] font-bold tracking-[0.16em] px-2 py-0.5 bg-[#F2C200]/15 border border-[#F2C200]/60 text-[#F2C200]">
                1V1 · 1V6
              </span>
            </div>
            <p className="font-mono-hud text-[10px] tracking-[0.14em] text-[#EDE8DF]/62 mt-1">
              LIVE P2P ROOM CODE · NO SERVER NEEDED
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close multiplayer modal"
            className="wasteland-btn w-8 h-8 bg-[#14171D] border border-[#EDE8DF]/24 hover:border-[#F2C200] text-[#EDE8DF] flex items-center justify-center shrink-0"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2.2" aria-hidden="true">
              <path d="M5 5l14 14M19 5L5 19" />
            </svg>
          </button>
        </div>

        {/* Active Room Lobby View */}
        {inLobby ? (
          <div className="flex flex-col gap-4">
            <div className="bg-[#08090C] border border-[#F2C200]/55 p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-mono-hud text-[9px] tracking-[0.2em] text-[#F2C200] font-bold">
                  ROOM CODE · {room.mode.toUpperCase()} ({room.players.length}/{room.maxPlayers})
                </div>
                <div className="font-mono-hud text-3xl sm:text-4xl font-bold tracking-[0.26em] text-[#EDE8DF] leading-tight mt-0.5 select-all">
                  {room.code}
                </div>
              </div>
              <button
                type="button"
                onClick={handleCopy}
                className="wasteland-btn px-4 py-2 bg-[#F2C200] text-[#08090C] font-mono-hud text-[10px] font-bold tracking-[0.14em]"
              >
                {copied ? 'COPIED!' : 'COPY CODE'}
              </button>
            </div>

            {/* Mode & Circuit (editable by host, read-only for guest) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="bg-[#0B0D11] border border-[#EDE8DF]/14 p-2.5">
                <div className="font-mono-hud text-[9px] tracking-[0.16em] text-[#EDE8DF]/58 mb-1.5">
                  RACE FORMAT
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {(['1v1', '1v6'] as MultiplayerMode[]).map((m) => {
                    const active = room.mode === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        disabled={!isHost}
                        onClick={() => onChangeLobbyOptions({ mode: m })}
                        className={`wasteland-btn py-1.5 border font-display font-black text-lg leading-none ${
                          active
                            ? 'bg-[#F2C200] border-[#F2C200] text-[#08090C]'
                            : 'bg-[#12141A] border-[#EDE8DF]/18 text-[#EDE8DF]/72 disabled:opacity-50'
                        }`}
                      >
                        {m.toUpperCase()}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="bg-[#0B0D11] border border-[#EDE8DF]/14 p-2.5">
                <div className="font-mono-hud text-[9px] tracking-[0.16em] text-[#EDE8DF]/58 mb-1.5">
                  CIRCUIT
                </div>
                {isHost ? (
                  <select
                    value={room.mapId}
                    onChange={(e) => onChangeLobbyOptions({ mapId: e.target.value as MapId })}
                    className="w-full bg-[#12141A] border border-[#EDE8DF]/24 px-2 py-1.5 font-mono-hud text-[11px] text-[#EDE8DF] outline-none focus:border-[#F2C200]"
                  >
                    {TRACK_MAPS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.lengthLabel})
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="font-display font-black text-lg text-[#EDE8DF] leading-tight">
                    {activeMap.name}
                  </div>
                )}
              </div>
            </div>

            {room.mode === '1v6' && isHost && (
              <label className="flex items-center justify-between gap-3 px-3 py-2 bg-[#0B0D11] border border-[#EDE8DF]/14 cursor-pointer">
                <span className="font-mono-hud text-[10px] tracking-[0.12em] text-[#EDE8DF]/84">
                  FILL EMPTY SLOTS WITH AI BOTS (7-CAR PACK)
                </span>
                <input
                  type="checkbox"
                  checked={room.fillBots}
                  onChange={(e) => onChangeLobbyOptions({ fillBots: e.target.checked })}
                  className="accent-[#F2C200] w-4 h-4"
                />
              </label>
            )}

            {/* Live Player Roster */}
            <div className="flex flex-col gap-1.5">
              <div className="font-mono-hud text-[9px] tracking-[0.18em] text-[#EDE8DF]/58">
                DRIVERS IN ROOM
              </div>
              <div className="grid grid-cols-1 gap-1.5 max-h-[168px] overflow-y-auto">
                {room.players.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 bg-[#111318] border border-[#EDE8DF]/14"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-3 h-4 shrink-0 border border-[#EDE8DF]/30"
                        style={{ backgroundColor: p.color }}
                      />
                      <span className="font-display font-bold text-lg leading-none text-[#EDE8DF] truncate">
                        {p.name}
                      </span>
                      {p.id === room.localId && (
                        <span className="font-mono-hud text-[8.5px] font-bold px-1.5 py-0.5 bg-[#F2C200] text-[#08090C]">
                          YOU
                        </span>
                      )}
                      {p.isHost && (
                        <span className="font-mono-hud text-[8.5px] font-bold px-1.5 py-0.5 border border-[#D96B27] text-[#D96B27]">
                          HOST
                        </span>
                      )}
                    </div>
                    <span className="font-mono-hud text-[10px] text-[#EDE8DF]/62 tabular-nums">
                      P{p.slot + 1} · #{p.number}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Actions */}
            <div className="flex items-center gap-2 pt-2 border-t border-[#EDE8DF]/14">
              <button
                type="button"
                onClick={onLeaveRoom}
                className="wasteland-btn px-4 py-2.5 bg-[#12141A] border border-[#EDE8DF]/24 hover:border-[#D93829] text-[#EDE8DF]/86 font-display font-bold text-lg leading-none"
              >
                LEAVE
              </button>
              {isHost ? (
                <button
                  type="button"
                  onClick={onStartRace}
                  className="wasteland-btn flex-1 py-2.5 bg-[#F2C200] hover:bg-[#ffd11a] text-[#08090C] font-display font-black text-2xl leading-none tracking-[0.12em]"
                >
                  START {room.mode.toUpperCase()} RACE
                </button>
              ) : (
                <div className="flex-1 py-2.5 bg-[#111318] border border-[#EDE8DF]/16 text-center font-mono-hud text-[10.5px] tracking-[0.16em] text-[#F2C200]">
                  WAITING FOR HOST TO START...
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Host / Join Setup View */
          <div className="flex flex-col gap-3.5">
            {/* Driver Name */}
            <div>
              <label className="block font-mono-hud text-[9.5px] tracking-[0.18em] text-[#EDE8DF]/68 mb-1">
                DRIVER NAME
              </label>
              <input
                type="text"
                maxLength={12}
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value.toUpperCase())}
                placeholder="YOUR NAME"
                className="w-full bg-[#08090C] border border-[#EDE8DF]/24 px-3 py-2 font-mono-hud text-sm tracking-[0.14em] text-[#EDE8DF] outline-none focus:border-[#F2C200]"
              />
            </div>

            {/* Tab Switch: HOST | JOIN */}
            <div className="grid grid-cols-2 gap-1.5">
              {(['host', 'join'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={tab === t}
                  onClick={() => setTab(t)}
                  className={`wasteland-btn py-2 border font-display font-black text-xl leading-none tracking-[0.12em] ${
                    tab === t
                      ? 'bg-[#1D2129] border-[#F2C200] text-[#F2C200]'
                      : 'bg-[#0B0D11] border-[#EDE8DF]/18 text-[#EDE8DF]/68 hover:text-[#EDE8DF]'
                  }`}
                >
                  {t === 'host' ? 'CREATE ROOM' : 'JOIN WITH CODE'}
                </button>
              ))}
            </div>

            {tab === 'host' ? (
              <div className="flex flex-col gap-3">
                <div>
                  <div className="font-mono-hud text-[9.5px] tracking-[0.18em] text-[#EDE8DF]/68 mb-1.5">
                    MODE
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        { id: '1v1', title: '1V1 DUEL', sub: '2 cars · Head-to-head' },
                        { id: '1v6', title: '1V6 PACK', sub: 'Up to 7 cars · Bots optional' },
                      ] as const
                    ).map((opt) => {
                      const active = mode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setMode(opt.id)}
                          className={`wasteland-btn text-left p-2.5 border ${
                            active
                              ? 'bg-[#1A1D24] border-[#F2C200] text-[#EDE8DF]'
                              : 'bg-[#0B0D11] border-[#EDE8DF]/18 text-[#EDE8DF]/76 hover:border-[#EDE8DF]/45'
                          }`}
                        >
                          <div className={`font-display font-black text-xl leading-none ${active ? 'text-[#F2C200]' : ''}`}>
                            {opt.title}
                          </div>
                          <div className="font-mono-hud text-[9px] text-[#EDE8DF]/58 mt-1">
                            {opt.sub}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block font-mono-hud text-[9.5px] tracking-[0.18em] text-[#EDE8DF]/68 mb-1">
                    CIRCUIT
                  </label>
                  <select
                    value={mapId}
                    onChange={(e) => setMapId(e.target.value as MapId)}
                    className="w-full bg-[#08090C] border border-[#EDE8DF]/24 px-3 py-2 font-mono-hud text-xs text-[#EDE8DF] outline-none focus:border-[#F2C200]"
                  >
                    {TRACK_MAPS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} · {m.lengthLabel}
                      </option>
                    ))}
                  </select>
                </div>

                {mode === '1v6' && (
                  <label className="flex items-center justify-between gap-2 px-3 py-2 bg-[#0B0D11] border border-[#EDE8DF]/14 cursor-pointer">
                    <span className="font-mono-hud text-[10px] tracking-[0.1em] text-[#EDE8DF]/82">
                      FILL EMPTY SLOTS WITH BOTS
                    </span>
                    <input
                      type="checkbox"
                      checked={fillBots}
                      onChange={(e) => setFillBots(e.target.checked)}
                      className="accent-[#F2C200] w-4 h-4"
                    />
                  </label>
                )}

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onHostRoom({ mode, mapId, fillBots, playerName })}
                  className="wasteland-btn w-full py-3 bg-[#F2C200] hover:bg-[#ffd11a] disabled:opacity-55 text-[#08090C] font-display font-black text-2xl leading-none tracking-[0.12em]"
                >
                  {busy ? 'CREATING ROOM...' : `CREATE ${mode.toUpperCase()} ROOM`}
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <div>
                  <label className="block font-mono-hud text-[9.5px] tracking-[0.18em] text-[#EDE8DF]/68 mb-1">
                    ENTER 6-CHARACTER ROOM CODE
                  </label>
                  <input
                    type="text"
                    maxLength={6}
                    value={joinCode}
                    onChange={(e) => setJoinCode(normalizeRoomCode(e.target.value))}
                    placeholder="EX: A7K9P2"
                    className="w-full bg-[#08090C] border border-[#EDE8DF]/28 px-3 py-2.5 font-mono-hud text-2xl text-center font-bold tracking-[0.28em] text-[#F2C200] outline-none focus:border-[#F2C200]"
                  />
                </div>
                <button
                  type="button"
                  disabled={busy || joinCode.length < 4}
                  onClick={() => onJoinRoom({ code: joinCode, playerName })}
                  className="wasteland-btn w-full py-3 bg-[#D96B27] hover:bg-[#e57b37] disabled:opacity-50 text-[#08090C] font-display font-black text-2xl leading-none tracking-[0.12em]"
                >
                  {busy ? 'CONNECTING...' : 'JOIN RACE'}
                </button>
              </div>
            )}

            {room.error && (
              <div
                role="alert"
                className="px-3 py-2 bg-[#D93829]/20 border border-[#D93829] font-mono-hud text-[10px] text-[#EDE8DF]"
              >
                {room.error}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
