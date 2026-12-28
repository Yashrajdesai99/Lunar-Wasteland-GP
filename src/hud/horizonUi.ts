import { getPreviewCircuit } from '../track/circuit';
import type { MapId, PlayerVehicleId } from '../game/types';
import { VEHICLE_DISPLAY_SPECS } from '../visuals/carMaterials';

/** Visual ordering for the 7-card bottom strip (matches user reference). */
export const TITLE_CIRCUIT_ORDER: readonly MapId[] = [
  'frontier',
  'crater_circuit',
  'mare_canyon',
  'tycho_ridge',
  'mars_dustbowl',
  'europa_ice',
  'mdx',
] as const;

export const CIRCUIT_SHORT_LABEL: Record<MapId, string> = {
  frontier: 'FRONTIER',
  crater_circuit: 'CRATER',
  mare_canyon: 'CANYON',
  tycho_ridge: 'TYCHO',
  mars_dustbowl: 'MARS',
  europa_ice: 'EUROPA',
  mdx: 'APEX',
};

export const CIRCUIT_ART_URL: Record<MapId, string> = {
  frontier: '/assets/tracks/frontier.jpg',
  crater_circuit: '/assets/tracks/crater_circuit.jpg',
  mare_canyon: '/assets/tracks/mare_canyon.jpg',
  tycho_ridge: '/assets/tracks/tycho_ridge.jpg',
  mars_dustbowl: '/assets/tracks/mars_dustbowl.jpg',
  europa_ice: '/assets/tracks/europa_ice.jpg',
  mdx: '/assets/tracks/mdx.jpg',
};

export interface CarPiBadge {
  tier: 'A' | 'S1' | 'S2';
  score: number;
  tierBg: string;
}

/** Deterministic Forza-style Performance Index rating derived from real vehicle specs. */
export function getVehiclePiBadge(vehicleId: PlayerVehicleId | string): CarPiBadge {
  const sp = VEHICLE_DISPLAY_SPECS[vehicleId] ?? VEHICLE_DISPLAY_SPECS.war_rig;
  // Weighted motorsport PI: top speed & torque dominate, balanced by chassis armor mass
  const raw = 660 + sp.topSpeed * 2.1 + sp.torque * 1.15 - (sp.armor - 60) * 0.45;
  const score = Math.max(700, Math.min(998, Math.round(raw)));
  if (score >= 900) return { tier: 'S2', score, tierBg: '#1D62E8' };
  if (score >= 800) return { tier: 'S1', score, tierBg: '#E85A24' };
  return { tier: 'A', score, tierBg: '#D93829' };
}

export interface CircuitVectorLoop {
  d: string;
  startX: number;
  startY: number;
  arrowAngleDeg: number;
}

const vectorCache = new Map<MapId, CircuitVectorLoop>();

/** Computes a crisp normalized SVG path (120x84 viewBox) matching the exact 3D circuit geometry. */
export function getCircuitVectorLoop(mapId: MapId): CircuitVectorLoop {
  const hit = vectorCache.get(mapId);
  if (hit) return hit;

  const circuit = getPreviewCircuit(mapId);
  const w = 120;
  const h = 84;
  const padX = 14;
  const padY = 12;
  const { minX, maxX, minZ, maxZ } = circuit.bounds;
  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const scale = Math.min((w - padX * 2) / spanX, (h - padY * 2) / spanZ);
  const ox = (w - spanX * scale) * 0.5;
  const oz = (h - spanZ * scale) * 0.5;

  const toX = (x: number) => (x - minX) * scale + ox;
  const toY = (z: number) => (z - minZ) * scale + oz;

  const step = Math.max(1, Math.floor(circuit.samples.length / 72));
  const cmds: string[] = [];
  for (let i = 0; i < circuit.samples.length; i += step) {
    const s = circuit.samples[i];
    cmds.push(`${i === 0 ? 'M' : 'L'}${toX(s.position.x).toFixed(1)},${toY(s.position.z).toFixed(1)}`);
  }
  cmds.push('Z');

  const s0 = circuit.samples[0];
  const s1 = circuit.samples[Math.min(4, circuit.samples.length - 1)];
  const startX = toX(s0.position.x);
  const startY = toY(s0.position.z);
  const arrowAngleDeg = (Math.atan2(toY(s1.position.z) - startY, toX(s1.position.x) - startX) * 180) / Math.PI;

  const out: CircuitVectorLoop = { d: cmds.join(' '), startX, startY, arrowAngleDeg };
  vectorCache.set(mapId, out);
  return out;
}
