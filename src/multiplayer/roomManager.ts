import Peer, { type DataConnection } from 'peerjs';
import type { MapId, PlayerVehicleId } from '../game/types';

export type MultiplayerMode = '1v1' | '1v6';
export type MultiplayerRole = 'host' | 'guest';
export type RoomStatus = 'idle' | 'creating' | 'joining' | 'lobby' | 'racing' | 'error';

export interface RoomPlayerInfo {
  id: string;
  name: string;
  number: string;
  color: string;
  accent: string;
  vehicle: PlayerVehicleId;
  isHost: boolean;
  slot: number;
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
}

export interface MultiplayerSession {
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
  | { type: 'hello'; player: Omit<RoomPlayerInfo, 'isHost' | 'slot'> }
  | { type: 'welcome'; playerId: string }
  | {
      type: 'lobby';
      mode: MultiplayerMode;
      mapId: MapId;
      fillBots: boolean;
      players: RoomPlayerInfo[];
    }
  | {
      type: 'start';
      mode: MultiplayerMode;
      mapId: MapId;
      fillBots: boolean;
      players: RoomPlayerInfo[];
    }
  | { type: 'state'; car: CarNetState }
  | { type: 'world_state'; cars: CarNetState[] }
  | { type: 'rejected'; reason: string }
  | { type: 'leave'; playerId: string };

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PEER_PREFIX = 'apexzero-gp-room-';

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

export interface RoomManagerCallbacks {
  onUpdate: (snapshot: RoomSnapshot) => void;
  onRaceStart: (session: MultiplayerSession) => void;
  onRemoteStates: (cars: CarNetState[]) => void;
}

export class MultiplayerRoomManager {
  private peer: Peer | null = null;
  private hostConn: DataConnection | null = null;
  private guestConns = new Map<string, DataConnection>();
  private latestCarStates = new Map<string, CarNetState>();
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

  public leave(): void {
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
    this.snap = {
      ...this.snap,
      status: 'idle',
      code: '',
      role: null,
      localId: '',
      players: [],
      error: null,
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
          this.snap.players = this.snap.players.filter((p) => p.id !== pid);
          this.reassignSlots();
          this.broadcastLobby();
          this.emit();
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
    };
    this.emit();

    const peer = new Peer({ debug: 0 });
    this.peer = peer;

    peer.on('open', (myId) => {
      if (this.peer !== peer) return;
      this.snap.localId = myId;
      const conn = peer.connect(`${PEER_PREFIX}${cleanCode}`, { reliable: false });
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
      });

      conn.on('data', (raw) => {
        window.clearTimeout(failTimer);
        this.handleGuestIncoming(raw as WireMessage);
      });

      conn.on('close', () => {
        window.clearTimeout(failTimer);
        if (this.snap.status === 'lobby' || this.snap.status === 'racing') {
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

  public startRace(): void {
    if (this.snap.role !== 'host' || this.snap.status !== 'lobby') return;
    const msg: WireMessage = {
      type: 'start',
      mode: this.snap.mode,
      mapId: this.snap.mapId,
      fillBots: this.snap.fillBots,
      players: this.snap.players,
    };
    this.broadcast(msg);
    this.snap.status = 'racing';
    this.emit();
    this.callbacks.onRaceStart(this.buildSession());
  }

  public sendLocalState(car: CarNetState, hostBotCars?: CarNetState[]): void {
    if (this.snap.status !== 'racing') return;
    if (this.snap.role === 'host') {
      this.latestCarStates.set(car.id, car);
      const list = Array.from(this.latestCarStates.values());
      if (hostBotCars) {
        for (let i = 0; i < hostBotCars.length; i++) {
          list.push(hostBotCars[i]);
        }
      }
      this.broadcast({ type: 'world_state', cars: list });
    } else if (this.hostConn?.open) {
      try {
        this.hostConn.send({ type: 'state', car } satisfies WireMessage);
      } catch {
        // ignore transient frame send errors
      }
    }
  }

  private buildSession(): MultiplayerSession {
    const me = this.snap.players.find((p) => p.id === this.snap.localId);
    return {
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
        });
        this.reassignSlots();
      }
      conn.send({ type: 'welcome', playerId: msg.player.id } satisfies WireMessage);
      this.broadcastLobby();
      this.emit();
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
      this.snap.players = this.snap.players.filter((p) => p.id !== msg.playerId);
      this.reassignSlots();
      this.broadcastLobby();
      this.emit();
    }
  }

  private handleGuestIncoming(msg: WireMessage): void {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'rejected') {
      this.snap.status = 'error';
      this.snap.error = msg.reason;
      this.emit();
      return;
    }
    if (msg.type === 'lobby') {
      this.snap.status = 'lobby';
      this.snap.mode = msg.mode;
      this.snap.maxPlayers = getMaxPlayersForMode(msg.mode);
      this.snap.mapId = msg.mapId;
      this.snap.fillBots = msg.fillBots;
      this.snap.players = msg.players;
      this.snap.error = null;
      this.emit();
      return;
    }
    if (msg.type === 'start') {
      this.snap.mode = msg.mode;
      this.snap.maxPlayers = getMaxPlayersForMode(msg.mode);
      this.snap.mapId = msg.mapId;
      this.snap.fillBots = msg.fillBots;
      this.snap.players = msg.players;
      this.snap.status = 'racing';
      this.emit();
      this.callbacks.onRaceStart(this.buildSession());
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
