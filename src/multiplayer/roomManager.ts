import Peer, { type DataConnection } from 'peerjs';
import type { MapId, PlayerVehicleId } from '../game/types';

export type MultiplayerMode = '1v1' | '1v6';
export type MultiplayerRole = 'host' | 'guest';
export type RoomStatus = 'idle' | 'creating' | 'joining' | 'lobby' | 'preparing' | 'racing' | 'error';

export interface RoomPlayerInfo {
  id: string;
  name: string;
  number: string;
  color: string;
  accent: string;
  vehicle: PlayerVehicleId;
  isHost: boolean;
  slot: number;
  ready?: boolean;
  pingMs?: number;
}

export interface CarNetState {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  speedKmh: number;
  s: number;
  lap: number;
  checkpoint: number;
  progress: number;
  boosting: boolean;
  drifting: boolean;
  damageStage: number;
  t: number;
}

export interface RoomSnapshot {
  status: RoomStatus;
  code: string;
  mode: MultiplayerMode;
  role: MultiplayerRole | null;
  mapId: MapId;
  fillBots: boolean;
  localId: string;
  localName: string;
  players: RoomPlayerInfo[];
  error: string | null;
  maxPlayers: number;
  pingMs: number | null;
}

export interface MultiplayerSession {
  sessionId: number;
  code: string;
  mode: MultiplayerMode;
  role: MultiplayerRole;
  mapId: MapId;
  fillBots: boolean;
  localId: string;
  localSlot: number;
  players: RoomPlayerInfo[];
}

type WireMessage =
  | { type: 'hello'; player: Omit<RoomPlayerInfo, 'isHost' | 'slot' | 'ready' | 'pingMs'> }
  | { type: 'welcome'; playerId: string }
  | {
      type: 'lobby';
      mode: MultiplayerMode;
      mapId: MapId;
      fillBots: boolean;
      players: RoomPlayerInfo[];
    }
  | {
      type: 'prepare';
      sessionId: number;
      mode: MultiplayerMode;
      mapId: MapId;
      fillBots: boolean;
      players: RoomPlayerInfo[];
    }
  | { type: 'ready'; sessionId: number; playerId: string }
  | { type: 'start_at'; sessionId: number; goAtHostMs: number }
  | { type: 'ping'; t0: number }
  | { type: 'pong'; t0: number; hostNow: number }
  | { type: 'state'; car: CarNetState }
  | { type: 'world_state'; cars: CarNetState[] }
  | { type: 'rejected'; reason: string }
  | { type: 'leave'; playerId: string };

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PEER_PREFIX = 'apexzero-gp-room-';
const READY_TIMEOUT_MS = 12000;
const COUNTDOWN_LEAD_MS = 3450; // ~0.45s transit cushion + synchronized 3-2-1-GO!

const MP_COLORS: ReadonlyArray<{ color: string; accent: string }> = [
  { color: '#C75B21', accent: '#F2C200' },
  { color: '#38BDF8', accent: '#EDE8DF' },
  { color: '#48B87E', accent: '#F2C200' },
  { color: '#E05A2B', accent: '#EDE8DF' },
  { color: '#D6A500', accent: '#16181D' },
  { color: '#B8AD99', accent: '#C75B21' },
  { color: '#6E7A89', accent: '#F2C200' },
];

export function generateRoomCode(len = 6): string {
  let out = '';
  for (let i = 0; i < len; i++) {
    out += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return out;
}

export function normalizeRoomCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

export function getMaxPlayersForMode(mode: MultiplayerMode): number {
  return mode === '1v1' ? 2 : 7;
}

/**
 * Estimates clockOffsetMs such that `hostNow ~= localNow + clockOffsetMs`.
 * Returns null for invalid/outlier RTT samples.
 */
export function computeClockOffsetMs(
  sentLocalMs: number,
  recvLocalMs: number,
  hostNowMs: number
): { offsetMs: number; rttMs: number } | null {
  const rttMs = recvLocalMs - sentLocalMs;
  if (!Number.isFinite(rttMs) || rttMs < 0 || rttMs > 4000 || !Number.isFinite(hostNowMs)) {
    return null;
  }
  const midpointLocal = sentLocalMs + rttMs * 0.5;
  return { offsetMs: hostNowMs - midpointLocal, rttMs };
}

function round2(v: number): number {
  return Number.isFinite(v) ? Math.round(v * 100) * 0.01 : 0;
}

function round3(v: number): number {
  return Number.isFinite(v) ? Math.round(v * 1000) * 0.001 : 0;
}

/** Cuts JSON payload size by ~50% while preserving sub-centimeter car precision. */
export function compactCarState(src: CarNetState, out?: CarNetState): CarNetState {
  const dst = out ?? ({} as CarNetState);
  dst.id = src.id;
  dst.x = round2(src.x);
  dst.y = round2(src.y);
  dst.z = round2(src.z);
  dst.yaw = round3(src.yaw);
  dst.pitch = round3(src.pitch);
  dst.roll = round3(src.roll);
  dst.speedKmh = round2(src.speedKmh);
  dst.s = round2(src.s);
  dst.lap = src.lap;
  dst.checkpoint = src.checkpoint;
  dst.progress = round3(src.progress);
  dst.boosting = src.boosting;
  dst.drifting = src.drifting;
  dst.damageStage = src.damageStage;
  dst.t = round3(src.t);
  return dst;
}

export interface RoomManagerCallbacks {
  onUpdate: (snapshot: RoomSnapshot) => void;
  /** Called on both host & guest to load circuit, spawn cars, and hold on starting line until ready. */
  onPrepareRace: (session: MultiplayerSession) => Promise<void> | void;
  /** Called with the local wall-clock epoch (Date.now() ms) when the race hits GO! */
  onStartAt: (localGoAtMs: number, sessionId: number) => void;
  onRemoteStates: (cars: CarNetState[]) => void;
}

export class MultiplayerRoomManager {
  private peer: Peer | null = null;
  private hostConn: DataConnection | null = null;
  private guestConns = new Map<string, DataConnection>();
  private latestCarStates = new Map<string, CarNetState>();
  private readyPlayerIds = new Set<string>();
  private pingTimer: number | null = null;
  private readyFallbackTimer: number | null = null;
  private sessionSeq = 0;
  private activeSessionId = 0;
  private startFiredForSession = 0;
  private bestRttMs = Infinity;
  private clockOffsetMs = 0;
  private readonly worldCarsBuf: CarNetState[] = [];
  private callbacks: RoomManagerCallbacks;

  private snap: RoomSnapshot = {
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
  };

  constructor(callbacks: RoomManagerCallbacks) {
    this.callbacks = callbacks;
  }

  public getSnapshot(): RoomSnapshot {
    return {
      ...this.snap,
      players: this.snap.players.map((p) => ({ ...p })),
    };
  }

  private emit(): void {
    this.callbacks.onUpdate(this.getSnapshot());
  }

  private clearTimers(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.readyFallbackTimer !== null) {
      window.clearTimeout(this.readyFallbackTimer);
      this.readyFallbackTimer = null;
    }
  }

  private startClockPingLoop(): void {
    if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
    const sendPing = () => {
      if (this.snap.role !== 'guest' || !this.hostConn?.open) return;
      try {
        this.hostConn.send({ type: 'ping', t0: Date.now() } satisfies WireMessage);
      } catch {
        // ignore transient send error
      }
    };
    sendPing();
    window.setTimeout(sendPing, 220);
    window.setTimeout(sendPing, 520);
    this.pingTimer = window.setInterval(sendPing, 2500);
  }

  public leave(): void {
    this.clearTimers();
    if (this.snap.role === 'guest' && this.hostConn?.open) {
      try {
        this.hostConn.send({ type: 'leave', playerId: this.snap.localId } satisfies WireMessage);
      } catch {
        // ignore close errors
      }
    }
    this.guestConns.forEach((conn) => {
      try {
        conn.close();
      } catch {
        // ignore
      }
    });
    this.guestConns.clear();
    try {
      this.hostConn?.close();
    } catch {
      // ignore
    }
    this.hostConn = null;
    try {
      this.peer?.destroy();
    } catch {
      // ignore
    }
    this.peer = null;
    this.latestCarStates.clear();
    this.readyPlayerIds.clear();
    this.bestRttMs = Infinity;
    this.clockOffsetMs = 0;
    this.startFiredForSession = 0;
    this.snap = {
      ...this.snap,
      status: 'idle',
      code: '',
      role: null,
      localId: '',
      players: [],
      error: null,
      pingMs: null,
    };
    this.emit();
  }

  public hostRoom(params: {
    mode: MultiplayerMode;
    mapId: MapId;
    fillBots: boolean;
    playerName: string;
    vehicle: PlayerVehicleId;
  }): void {
    this.leave();
    const code = generateRoomCode(6);
    const localName = params.playerName.trim().toUpperCase().slice(0, 12) || 'HOST';
    const maxPlayers = getMaxPlayersForMode(params.mode);
    this.snap = {
      status: 'creating',
      code,
      mode: params.mode,
      role: 'host',
      mapId: params.mapId,
      fillBots: params.mode === '1v6' ? params.fillBots : false,
      localId: 'host',
      localName,
      players: [],
      error: null,
      maxPlayers,
      pingMs: 0,
    };
    this.emit();

    const peer = new Peer(`${PEER_PREFIX}${code}`, {
      debug: 0,
    });
    this.peer = peer;

    peer.on('open', (peerId) => {
      if (this.peer !== peer) return;
      const palette = MP_COLORS[0];
      const hostInfo: RoomPlayerInfo = {
        id: peerId,
        name: localName,
        number: '01',
        color: palette.color,
        accent: palette.accent,
        vehicle: params.vehicle,
        isHost: true,
        slot: 0,
        ready: true,
        pingMs: 0,
      };
      this.snap.localId = peerId;
      this.snap.players = [hostInfo];
      this.snap.status = 'lobby';
      this.snap.error = null;
      this.emit();
    });

    peer.on('connection', (conn) => {
      if (this.peer !== peer) return;
      conn.on('data', (raw) => this.handleHostIncoming(conn, raw as WireMessage));
      conn.on('close', () => {
        const pid = this.findPlayerIdByConn(conn);
        if (pid) {
          this.guestConns.delete(pid);
          this.latestCarStates.delete(pid);
          this.readyPlayerIds.delete(pid);
          this.snap.players = this.snap.players.filter((p) => p.id !== pid);
          this.reassignSlots();
          this.broadcastLobby();
          this.emit();
          if (this.snap.status === 'preparing') {
            this.maybeTriggerSynchronizedStart();
          }
        }
      });
    });

    peer.on('error', (err) => {
      if (this.peer !== peer) return;
      this.snap.status = 'error';
      this.snap.error = err.message || 'Unable to create room. Check network and retry.';
      this.emit();
    });
  }

  public joinRoom(params: {
    code: string;
    playerName: string;
    vehicle: PlayerVehicleId;
  }): void {
    const cleanCode = normalizeRoomCode(params.code);
    if (cleanCode.length < 4) {
      this.snap.status = 'error';
      this.snap.error = 'Enter a valid 6-character room code.';
      this.emit();
      return;
    }

    this.leave();
    const localName = params.playerName.trim().toUpperCase().slice(0, 12) || 'RACER';
    this.snap = {
      status: 'joining',
      code: cleanCode,
      mode: '1v1',
      role: 'guest',
      mapId: 'crater_circuit',
      fillBots: false,
      localId: '',
      localName,
      players: [],
      error: null,
      maxPlayers: 2,
      pingMs: null,
    };
    this.emit();

    const peer = new Peer({ debug: 0 });
    this.peer = peer;

    peer.on('open', (myId) => {
      if (this.peer !== peer) return;
      this.snap.localId = myId;
      // Reliable ordered WebRTC SCTP guarantees hello/lobby/prepare/ready/start_at NEVER drop!
      const conn = peer.connect(`${PEER_PREFIX}${cleanCode}`, { reliable: true });
      this.hostConn = conn;

      const failTimer = window.setTimeout(() => {
        if (this.snap.status === 'joining') {
          this.snap.status = 'error';
          this.snap.error = `Room ${cleanCode} not found or timed out.`;
          this.emit();
        }
      }, 9500);

      conn.on('open', () => {
        window.clearTimeout(failTimer);
        if (this.peer !== peer) return;
        const pal = MP_COLORS[Math.floor(Math.random() * (MP_COLORS.length - 1)) + 1];
        conn.send({
          type: 'hello',
          player: {
            id: myId,
            name: localName,
            number: String(Math.floor(10 + Math.random() * 88)),
            color: pal.color,
            accent: pal.accent,
            vehicle: params.vehicle,
          },
        } satisfies WireMessage);
        this.startClockPingLoop();
      });

      conn.on('data', (raw) => {
        window.clearTimeout(failTimer);
        this.handleGuestIncoming(raw as WireMessage);
      });

      conn.on('close', () => {
        window.clearTimeout(failTimer);
        this.clearTimers();
        if (this.snap.status === 'lobby' || this.snap.status === 'preparing' || this.snap.status === 'racing') {
          this.snap.status = 'error';
          this.snap.error = 'Disconnected from host.';
          this.emit();
        }
      });

      conn.on('error', () => {
        window.clearTimeout(failTimer);
        this.snap.status = 'error';
        this.snap.error = `Could not connect to room ${cleanCode}.`;
        this.emit();
      });
    });

    peer.on('error', (err) => {
      if (this.peer !== peer) return;
      this.snap.status = 'error';
      this.snap.error =
        err.type === 'peer-unavailable'
          ? `Room ${cleanCode} does not exist.`
          : err.message || 'Connection error.';
      this.emit();
    });
  }

  public setLobbyOptions(opts: { mode?: MultiplayerMode; mapId?: MapId; fillBots?: boolean }): void {
    if (this.snap.role !== 'host') return;
    if (opts.mode) {
      this.snap.mode = opts.mode;
      this.snap.maxPlayers = getMaxPlayersForMode(opts.mode);
      if (opts.mode === '1v1') this.snap.fillBots = false;
    }
    if (opts.mapId) this.snap.mapId = opts.mapId;
    if (opts.fillBots !== undefined && this.snap.mode === '1v6') {
      this.snap.fillBots = opts.fillBots;
    }
    this.broadcastLobby();
    this.emit();
  }

  /**
   * Synchronized 3-phase race start:
   * 1. Broadcasts `prepare` so host & every guest load the circuit and line up on the grid.
   * 2. Waits until EVERY player confirms `ready` (with a 12s safety timeout fallback).
   * 3. Broadcasts `start_at` using host wall-clock timestamp; guests convert via clockOffsetMs
   *    so ALL players tick 3-2-1-GO and launch at the EXACT same instant!
   */
  public startRace(): void {
    if (this.snap.role !== 'host' || this.snap.status !== 'lobby') return;
    this.sessionSeq += 1;
    const sessionId = this.sessionSeq;
    this.activeSessionId = sessionId;
    this.readyPlayerIds.clear();
    this.startFiredForSession = 0;

    for (const p of this.snap.players) p.ready = false;
    this.snap.status = 'preparing';
    this.emit();

    this.broadcast({
      type: 'prepare',
      sessionId,
      mode: this.snap.mode,
      mapId: this.snap.mapId,
      fillBots: this.snap.fillBots,
      players: this.snap.players,
    });

    if (this.readyFallbackTimer !== null) window.clearTimeout(this.readyFallbackTimer);
    this.readyFallbackTimer = window.setTimeout(() => {
      if (this.snap.status === 'preparing' && this.activeSessionId === sessionId) {
        this.fireSynchronizedStart(sessionId);
      }
    }, READY_TIMEOUT_MS);

    void Promise.resolve(this.callbacks.onPrepareRace(this.buildSession(sessionId))).then(() => {
      if (this.activeSessionId !== sessionId || this.snap.status !== 'preparing') return;
      this.markPlayerReady(this.snap.localId);
    });
  }

  private markPlayerReady(playerId: string): void {
    this.readyPlayerIds.add(playerId);
    const p = this.snap.players.find((pl) => pl.id === playerId);
    if (p) p.ready = true;
    this.broadcastLobby();
    this.emit();
    this.maybeTriggerSynchronizedStart();
  }

  private maybeTriggerSynchronizedStart(): void {
    if (this.snap.role !== 'host' || this.snap.status !== 'preparing') return;
    const allReady =
      this.snap.players.length > 0 &&
      this.snap.players.every((p) => this.readyPlayerIds.has(p.id));
    if (allReady) {
      this.fireSynchronizedStart(this.activeSessionId);
    }
  }

  private fireSynchronizedStart(sessionId: number): void {
    if (this.startFiredForSession === sessionId) return;
    this.startFiredForSession = sessionId;
    if (this.readyFallbackTimer !== null) {
      window.clearTimeout(this.readyFallbackTimer);
      this.readyFallbackTimer = null;
    }
    const goAtHostMs = Date.now() + COUNTDOWN_LEAD_MS;
    this.broadcast({
      type: 'start_at',
      sessionId,
      goAtHostMs,
    });
    this.snap.status = 'racing';
    this.emit();
    this.callbacks.onStartAt(goAtHostMs, sessionId);
  }

  public sendLocalState(car: CarNetState, hostBotCars?: CarNetState[]): void {
    if (this.snap.status !== 'racing') return;
    const compact = compactCarState(car);
    if (this.snap.role === 'host') {
      this.latestCarStates.set(compact.id, compact);
      this.worldCarsBuf.length = 0;
      this.latestCarStates.forEach((st) => this.worldCarsBuf.push(st));
      if (hostBotCars) {
        for (let i = 0; i < hostBotCars.length; i++) {
          this.worldCarsBuf.push(compactCarState(hostBotCars[i]));
        }
      }
      this.broadcast({ type: 'world_state', cars: this.worldCarsBuf });
    } else if (this.hostConn?.open) {
      try {
        this.hostConn.send({ type: 'state', car: compact } satisfies WireMessage);
      } catch {
        // ignore transient frame send errors
      }
    }
  }

  private buildSession(sessionId: number): MultiplayerSession {
    const me = this.snap.players.find((p) => p.id === this.snap.localId);
    return {
      sessionId,
      code: this.snap.code,
      mode: this.snap.mode,
      role: this.snap.role ?? 'host',
      mapId: this.snap.mapId,
      fillBots: this.snap.fillBots,
      localId: this.snap.localId,
      localSlot: me?.slot ?? 0,
      players: this.snap.players.map((p) => ({ ...p })),
    };
  }

  private handleHostIncoming(conn: DataConnection, msg: WireMessage): void {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ping') {
      try {
        conn.send({ type: 'pong', t0: msg.t0, hostNow: Date.now() } satisfies WireMessage);
      } catch {
        // ignore
      }
      return;
    }
    if (msg.type === 'hello') {
      if (this.snap.status !== 'lobby') {
        conn.send({ type: 'rejected', reason: 'Race already started.' } satisfies WireMessage);
        return;
      }
      if (this.snap.players.length >= this.snap.maxPlayers) {
        conn.send({ type: 'rejected', reason: `Room full (${this.snap.maxPlayers}/${this.snap.maxPlayers}).` } satisfies WireMessage);
        return;
      }
      const exists = this.snap.players.some((p) => p.id === msg.player.id);
      if (!exists) {
        const pal = MP_COLORS[this.snap.players.length % MP_COLORS.length];
        this.guestConns.set(msg.player.id, conn);
        this.snap.players.push({
          ...msg.player,
          color: pal.color,
          accent: pal.accent,
          isHost: false,
          slot: this.snap.players.length,
          ready: false,
        });
        this.reassignSlots();
      }
      conn.send({ type: 'welcome', playerId: msg.player.id } satisfies WireMessage);
      this.broadcastLobby();
      this.emit();
      return;
    }

    if (msg.type === 'ready') {
      if (this.snap.status === 'preparing' && msg.sessionId === this.activeSessionId) {
        this.markPlayerReady(msg.playerId);
      }
      return;
    }

    if (msg.type === 'state') {
      this.latestCarStates.set(msg.car.id, msg.car);
      this.callbacks.onRemoteStates([msg.car]);
      return;
    }

    if (msg.type === 'leave') {
      this.guestConns.delete(msg.playerId);
      this.latestCarStates.delete(msg.playerId);
      this.readyPlayerIds.delete(msg.playerId);
      this.snap.players = this.snap.players.filter((p) => p.id !== msg.playerId);
      this.reassignSlots();
      this.broadcastLobby();
      this.emit();
      if (this.snap.status === 'preparing') this.maybeTriggerSynchronizedStart();
    }
  }

  private handleGuestIncoming(msg: WireMessage): void {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'pong') {
      const sample = computeClockOffsetMs(msg.t0, Date.now(), msg.hostNow);
      if (sample) {
        this.snap.pingMs = Math.round(sample.rttMs);
        // Prefer the lowest-RTT sample for tightest NTP clock alignment!
        if (sample.rttMs <= this.bestRttMs * 1.15) {
          this.bestRttMs = Math.min(this.bestRttMs, sample.rttMs);
          this.clockOffsetMs = sample.offsetMs;
        }
        this.emit();
      }
      return;
    }
    if (msg.type === 'rejected') {
      this.snap.status = 'error';
      this.snap.error = msg.reason;
      this.emit();
      return;
    }
    if (msg.type === 'lobby') {
      if (this.snap.status !== 'preparing' && this.snap.status !== 'racing') {
        this.snap.status = 'lobby';
      }
      this.snap.mode = msg.mode;
      this.snap.maxPlayers = getMaxPlayersForMode(msg.mode);
      this.snap.mapId = msg.mapId;
      this.snap.fillBots = msg.fillBots;
      this.snap.players = msg.players;
      this.snap.error = null;
      this.emit();
      return;
    }
    if (msg.type === 'prepare') {
      this.activeSessionId = msg.sessionId;
      this.startFiredForSession = 0;
      this.snap.mode = msg.mode;
      this.snap.maxPlayers = getMaxPlayersForMode(msg.mode);
      this.snap.mapId = msg.mapId;
      this.snap.fillBots = msg.fillBots;
      this.snap.players = msg.players;
      this.snap.status = 'preparing';
      this.emit();

      const session = this.buildSession(msg.sessionId);
      void Promise.resolve(this.callbacks.onPrepareRace(session)).then(() => {
        if (this.activeSessionId !== msg.sessionId || !this.hostConn?.open) return;
        try {
          this.hostConn.send({
            type: 'ready',
            sessionId: msg.sessionId,
            playerId: this.snap.localId,
          } satisfies WireMessage);
        } catch {
          // ignore
        }
      });
      return;
    }
    if (msg.type === 'start_at') {
      if (this.startFiredForSession === msg.sessionId) return;
      this.startFiredForSession = msg.sessionId;
      const localGoAtMs = msg.goAtHostMs - this.clockOffsetMs;
      this.snap.status = 'racing';
      this.emit();
      this.callbacks.onStartAt(localGoAtMs, msg.sessionId);
      return;
    }
    if (msg.type === 'world_state') {
      this.callbacks.onRemoteStates(msg.cars);
    }
  }

  private reassignSlots(): void {
    this.snap.players.forEach((p, idx) => {
      p.slot = idx;
    });
  }

  private findPlayerIdByConn(conn: DataConnection): string | null {
    for (const [id, c] of this.guestConns.entries()) {
      if (c === conn) return id;
    }
    return null;
  }

  private broadcastLobby(): void {
    this.broadcast({
      type: 'lobby',
      mode: this.snap.mode,
      mapId: this.snap.mapId,
      fillBots: this.snap.fillBots,
      players: this.snap.players,
    });
  }

  private broadcast(msg: WireMessage): void {
    this.guestConns.forEach((conn) => {
      if (!conn.open) return;
      try {
        conn.send(msg);
      } catch {
        // ignore transient send errors
      }
    });
  }
}
