import type { CraterCircuit } from '../track/circuit';

const topoCache = new Map<string, string>();

interface WorldTopoTheme {
  low: [number, number, number];
  mid: [number, number, number];
  high: [number, number, number];
  peak: [number, number, number];
  contour: [number, number, number];
  majorContour: [number, number, number];
  bgAlpha: number;
}

function getTopoTheme(circuit: CraterCircuit): WorldTopoTheme {
  const env = circuit.config.environment;
  if (env === 'frontier') {
    return {
      low: [30, 20, 14],
      mid: [110, 68, 38],
      high: [182, 126, 76],
      peak: [232, 202, 162],
      contour: [216, 178, 128],
      majorContour: [248, 228, 198],
      bgAlpha: 0.94,
    };
  }
  if (env === 'mdx') {
    return {
      low: [42, 18, 10],
      mid: [118, 48, 22],
      high: [192, 98, 46],
      peak: [232, 168, 108],
      contour: [240, 192, 136],
      majorContour: [255, 232, 196],
      bgAlpha: 0.94,
    };
  }
  if (env === 'mars') {
    return {
      low: [28, 12, 8],
      mid: [88, 36, 20],
      high: [164, 78, 42],
      peak: [228, 146, 94],
      contour: [238, 180, 128],
      majorContour: [255, 224, 180],
      bgAlpha: 0.94,
    };
  }
  if (env === 'europa') {
    return {
      low: [8, 22, 42],
      mid: [20, 62, 102],
      high: [72, 148, 204],
      peak: [208, 236, 255],
      contour: [130, 208, 255],
      majorContour: [228, 246, 255],
      bgAlpha: 0.95,
    };
  }
  // Lunar circuits (subtle per-map tint from Mare Canyon amber vs Tycho cool silver)
  if (circuit.mapId === 'mare_canyon') {
    return {
      low: [14, 11, 12],
      mid: [56, 38, 32],
      high: [122, 84, 62],
      peak: [212, 168, 134],
      contour: [224, 152, 98],
      majorContour: [248, 212, 174],
      bgAlpha: 0.94,
    };
  }
  if (circuit.mapId === 'tycho_ridge') {
    return {
      low: [14, 20, 30],
      mid: [54, 64, 78],
      high: [128, 140, 154],
      peak: [224, 234, 245],
      contour: [148, 198, 244],
      majorContour: [236, 244, 255],
      bgAlpha: 0.94,
    };
  }
  return {
    low: [16, 13, 12],
    mid: [52, 46, 40],
    high: [118, 108, 92],
    peak: [212, 200, 178],
    contour: [214, 198, 168],
    majorContour: [242, 224, 184],
    bgAlpha: 0.94,
  };
}

function lerp3(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  const k = Math.max(0, Math.min(1, t));
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
}

/**
 * Generates (and caches per map + viewport bounds) a high-craft NASA/Mars-Surveyor style
 * hillshaded topographic contour raster matching the real 3D heightmap 1:1.
 * Runs only in browser environments; returns null cleanly during SSR/Node tests.
 */
export function getTopoReliefDataUrl(
  circuit: CraterCircuit,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  resW: number,
  resH: number
): string | null {
  if (typeof document === 'undefined') return null;
  const key = `${circuit.mapId}:${Math.round(minX)}:${Math.round(maxX)}:${Math.round(minZ)}:${Math.round(maxZ)}:${resW}x${resH}`;
  const cached = topoCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = resW;
  canvas.height = resH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(resW, resH);
  const data = img.data;
  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const stepX = spanX / Math.max(1, resW - 1);
  const stepZ = spanZ / Math.max(1, resH - 1);

  // Sample terrainHeightAt on a lean <=64x64 grid (~9x fewer calls than 192x192!),
  // blur cleanly at grid resolution, then bilinearly interpolate at full pixel resolution
  // so hillshading and anti-aliased contours stay razor-sharp with zero frame-1 hitch.
  const gridW = Math.max(2, Math.min(resW, 64));
  const gridH = Math.max(2, Math.min(resH, 64));
  const gridHeights = new Float32Array(gridW * gridH);
  const gStepX = spanX / Math.max(1, gridW - 1);
  const gStepZ = spanZ / Math.max(1, gridH - 1);

  for (let gy = 0; gy < gridH; gy++) {
    const wz = minZ + gy * gStepZ;
    const row = gy * gridW;
    for (let gx = 0; gx < gridW; gx++) {
      gridHeights[row + gx] = circuit.terrainHeightAt(minX + gx * gStepX, wz);
    }
  }

  // Smooth out micro-frequency surface speckle via 3-pass separable box blur for clean orbital topo contours!
  const blurTmp = new Float32Array(gridW * gridH);
  for (let pass = 0; pass < 3; pass++) {
    for (let gy = 0; gy < gridH; gy++) {
      const row = gy * gridW;
      for (let gx = 0; gx < gridW; gx++) {
        const x0 = Math.max(0, gx - 1);
        const x1 = Math.min(gridW - 1, gx + 1);
        blurTmp[row + gx] = (gridHeights[row + x0] + gridHeights[row + gx] * 2 + gridHeights[row + x1]) * 0.25;
      }
    }
    for (let gy = 0; gy < gridH; gy++) {
      const y0 = Math.max(0, gy - 1) * gridW;
      const ym = gy * gridW;
      const y1 = Math.min(gridH - 1, gy + 1) * gridW;
      for (let gx = 0; gx < gridW; gx++) {
        gridHeights[ym + gx] = (blurTmp[y0 + gx] + blurTmp[ym + gx] * 2 + blurTmp[y1 + gx]) * 0.25;
      }
    }
  }

  let hMin = Infinity;
  let hMax = -Infinity;
  for (let i = 0; i < gridHeights.length; i++) {
    if (gridHeights[i] < hMin) hMin = gridHeights[i];
    if (gridHeights[i] > hMax) hMax = gridHeights[i];
  }

  const heights = new Float32Array(resW * resH);
  const scaleX = (gridW - 1) / Math.max(1, resW - 1);
  const scaleY = (gridH - 1) / Math.max(1, resH - 1);
  for (let py = 0; py < resH; py++) {
    const fy = py * scaleY;
    const y0 = Math.min(gridH - 1, fy | 0);
    const y1 = Math.min(gridH - 1, y0 + 1);
    const ty = fy - y0;
    const row0 = y0 * gridW;
    const row1 = y1 * gridW;
    const outRow = py * resW;
    for (let px = 0; px < resW; px++) {
      const fx = px * scaleX;
      const x0 = Math.min(gridW - 1, fx | 0);
      const x1 = Math.min(gridW - 1, x0 + 1);
      const tx = fx - x0;
      const h0 = gridHeights[row0 + x0] + (gridHeights[row0 + x1] - gridHeights[row0 + x0]) * tx;
      const h1 = gridHeights[row1 + x0] + (gridHeights[row1 + x1] - gridHeights[row1 + x0]) * tx;
      heights[outRow + px] = h0 + (h1 - h0) * ty;
    }
  }

  const hRange = Math.max(20, hMax - hMin);
  // Directional raking sunlight matching map's dramatic Apollo low-sun azimuth
  const sx = circuit.config.sunOffset.x;
  const sy = Math.max(40, circuit.config.sunOffset.y * 1.4);
  const sz = circuit.config.sunOffset.z;
  const sLen = Math.hypot(sx, sy, sz) || 1;
  const lx = sx / sLen;
  const ly = sy / sLen;
  const lz = sz / sLen;

  const theme = getTopoTheme(circuit);
  const contourStep = hRange > 140 ? 20 : hRange > 75 ? 12 : 8;
  const majorEvery = 3;

  for (let py = 0; py < resH; py++) {
    const py0 = Math.max(0, py - 1);
    const py1 = Math.min(resH - 1, py + 1);
    for (let px = 0; px < resW; px++) {
      const idx = py * resW + px;
      const h = heights[idx];
      const normH = Math.max(0, Math.min(1, (h - hMin) / hRange));

      // Hypsometric 4-stop elevation color ramp
      const base =
        normH < 0.32
          ? lerp3(theme.low, theme.mid, normH / 0.32)
          : normH < 0.7
            ? lerp3(theme.mid, theme.high, (normH - 0.32) / 0.38)
            : lerp3(theme.high, theme.peak, (normH - 0.7) / 0.3);

      // Finite-difference slope hillshade from neighbor samples
      const px0 = Math.max(0, px - 1);
      const px1 = Math.min(resW - 1, px + 1);
      const dhdx = (heights[py * resW + px1] - heights[py * resW + px0]) / (stepX * 2);
      const dhdz = (heights[py1 * resW + px] - heights[py0 * resW + px]) / (stepZ * 2);
      const nLen = Math.hypot(-dhdx, 1.0, -dhdz) || 1;
      const nx = -dhdx / nLen;
      const ny = 1.0 / nLen;
      const nz = -dhdz / nLen;
      const ndotl = Math.max(0, nx * lx + ny * ly + nz * lz);
      const shade = 0.42 + ndotl * 0.86;

      let r = base[0] * shade;
      let g = base[1] * shade;
      let b = base[2] * shade;

      // Smooth anti-aliased topographic contour lines via continuous distance to level set
      const dhMag = Math.max(0.05, Math.hypot(dhdx * stepX, dhdz * stepZ));
      const bandCoord = h / contourStep;
      const bandIdx = Math.floor(bandCoord);
      const frac = bandCoord - bandIdx;
      const distPx = Math.min(frac, 1 - frac) * contourStep / dhMag;
      const isMajor = Math.abs(Math.round(bandCoord)) % majorEvery === 0;
      const lineW = isMajor ? 1.15 : 0.72;
      if (distPx < lineW) {
        const edge = 1 - Math.max(0, Math.min(1, distPx / lineW));
        const lc = isMajor ? theme.majorContour : theme.contour;
        const alpha = (isMajor ? 0.62 : 0.30) * edge * edge;
        r = r * (1 - alpha) + lc[0] * alpha;
        g = g * (1 - alpha) + lc[1] * alpha;
        b = b * (1 - alpha) + lc[2] * alpha;
      }

      // Soft circular radar vignette toward outer map corners for crisp framing
      const ux = (px / resW) * 2 - 1;
      const uz = (py / resH) * 2 - 1;
      const edgeFade = Math.max(0.55, 1 - Math.max(0, Math.hypot(ux, uz) - 0.82) * 0.72);

      const o = idx * 4;
      data[o] = Math.max(0, Math.min(255, Math.round(r * edgeFade)));
      data[o + 1] = Math.max(0, Math.min(255, Math.round(g * edgeFade)));
      data[o + 2] = Math.max(0, Math.min(255, Math.round(b * edgeFade)));
      data[o + 3] = Math.round(255 * theme.bgAlpha);
    }
  }

  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL('image/png');
  topoCache.set(key, url);
  return url;
}

/**
 * Deterministic landmark pins projected straight from track-known world coordinates
 * (domes, cooling towers, cranes, landers, reactors, rock arches) for 2D preview/tactical maps.
 */
export function getCircuitLandmarkPins(circuit: CraterCircuit): Array<{
  key: string;
  x: number;
  z: number;
  kind: 'dome' | 'tower' | 'crane' | 'lander' | 'reactor' | 'arch' | 'shed';
}> {
  const pins: Array<{
    key: string;
    x: number;
    z: number;
    kind: 'dome' | 'tower' | 'crane' | 'lander' | 'reactor' | 'arch' | 'shed';
  }> = circuit.config.environment === 'mdx'
    ? circuit.config.streamCrossing
      ? [{ key: 'mdx_stream', x: circuit.config.streamCrossing.x, z: circuit.config.streamCrossing.z, kind: 'arch' }]
      : []
    : circuit.config.environment === 'frontier'
      ? (() => {
          const bridgeSmp = circuit.getSampleAtS(circuit.totalLength * 0.468);
          const bunkerMid = circuit.getSampleAtS(circuit.totalLength * 0.41);
          const gyTank = circuit.getSampleAtS(circuit.totalLength * 0.555);
          return [
            { key: 'fr_oasis', x: 0, z: -118, kind: 'arch' as const },
            { key: 'fr_refinery', x: 420, z: -340, kind: 'reactor' as const },
            { key: 'fr_bunker', x: bunkerMid.position.x, z: bunkerMid.position.z, kind: 'shed' as const },
            { key: 'fr_bridge', x: bridgeSmp.position.x, z: bridgeSmp.position.z, kind: 'arch' as const },
            { key: 'fr_graveyard', x: gyTank.position.x, z: gyTank.position.z, kind: 'crane' as const },
            { key: 'fr_scrap_tower', x: -45, z: 625, kind: 'tower' as const },
            { key: 'fr_depot', x: -215, z: -295, kind: 'dome' as const },
            { key: 'fr_radar', x: -240, z: 360, kind: 'crane' as const },
          ];
        })()
      : [
    { key: 'tw0', x: -78, z: -112, kind: 'tower' },
    { key: 'tw1', x: 86, z: -158, kind: 'tower' },
    { key: 'cr0', x: -64, z: -44, kind: 'crane' },
    { key: 'cr1', x: 70, z: -78, kind: 'crane' },
    { key: 'dm0', x: -46, z: -58, kind: 'dome' },
    { key: 'dm1', x: 50, z: -98, kind: 'dome' },
    { key: 'dm2', x: -48, z: -195, kind: 'dome' },
    { key: 'dm3', x: 46, z: -245, kind: 'dome' },
    { key: 'dm4', x: -46, z: 130, kind: 'dome' },
    { key: 'ld0', x: 29.5, z: -38, kind: 'lander' },
    { key: 'ld1', x: -31, z: -112, kind: 'lander' },
    { key: 'ld2', x: 415, z: 20, kind: 'lander' },
    { key: 'ld3', x: 485, z: 210, kind: 'lander' },
    { key: 'ld4', x: 250, z: -300, kind: 'lander' },
    { key: 'ar1', x: -210, z: -295, kind: 'arch' },
    { key: 'ar2', x: 315, z: -560, kind: 'arch' },
    { key: 'ar3', x: 680, z: 140, kind: 'arch' },
    { key: 'ar4', x: -780, z: 620, kind: 'arch' },
    { key: 'ar5', x: 960, z: -340, kind: 'arch' },
    { key: 'ar6', x: 110, z: 980, kind: 'arch' },
  ];
  if (circuit.config.environment === 'mdx' || circuit.config.environment === 'frontier') {
    return pins;
  }
  for (const [frac, side] of [
    [0.24, 1],
    [0.37, 1],
    [0.50, -1],
    [0.64, -1],
    [0.82, 1],
  ] as Array<[number, number]>) {
    const smp = circuit.getSampleAtS(circuit.totalLength * frac);
    const off = smp.halfWidth + 8.5;
    pins.push({
      key: `rx_${frac}`,
      x: smp.position.x + smp.right.x * side * off,
      z: smp.position.z + smp.right.z * side * off,
      kind: 'reactor',
    });
  }
  return pins;
}

export interface MapPoi {
  key: string;
  label: string;
  subtitle: string;
  x: number;
  z: number;
  yaw?: number;
  kind: 'dome' | 'tower' | 'crane' | 'lander' | 'reactor' | 'arch' | 'shed' | 'start';
}

/**
 * Full named Points of Interest across the track and interior infield,
 * used by the Explore HUD nearest-landmark readout & clickable Full-Map Fast-Travel.
 */
export function getCircuitPois(circuit: CraterCircuit): MapPoi[] {
  const s0 = circuit.samples[0];
  const startYaw = Math.atan2(-s0.tangent.x, -s0.tangent.z);
  if (circuit.config.environment === 'frontier') {
    const bridgeSmp = circuit.getSampleAtS(circuit.totalLength * 0.468);
    const bunkerMid = circuit.getSampleAtS(circuit.totalLength * 0.41);
    const gySmp = circuit.getSampleAtS(circuit.totalLength * 0.555);
    const jumpLip = circuit.samples[circuit.jumpLipIndex];
    return [
      { key: 'poi_start', label: 'ALKALI OASIS', subtitle: 'Start / Mirror Stream', x: 0, z: -24, yaw: startYaw, kind: 'start' },
      { key: 'poi_depot', label: 'HELIPAD DEPOT', subtitle: 'Interior Fuel Silos', x: -215, z: -295, yaw: -Math.PI * 0.5, kind: 'dome' },
      { key: 'poi_refinery', label: 'BURNING REFINERY', subtitle: 'Flare Complex Core', x: 420, z: -340, yaw: 0.4, kind: 'reactor' },
      { key: 'poi_bunker', label: 'BUNKER TUNNEL', subtitle: 'Sector 04 Interior', x: bunkerMid.position.x, z: bunkerMid.position.z, yaw: Math.atan2(-bunkerMid.tangent.x, -bunkerMid.tangent.z), kind: 'shed' },
      { key: 'poi_bridge', label: 'BLACK CANYON', subtitle: 'Bridge Ruin Crossing', x: bridgeSmp.position.x, z: bridgeSmp.position.z, yaw: Math.atan2(-bridgeSmp.tangent.x, -bridgeSmp.tangent.z), kind: 'arch' },
      { key: 'poi_graveyard', label: 'IRON GRAVEYARD', subtitle: 'Containers & Tanker', x: gySmp.position.x, z: gySmp.position.z, yaw: Math.atan2(-gySmp.tangent.x, -gySmp.tangent.z), kind: 'crane' },
      { key: 'poi_jump', label: 'SCRAPYARD LEAP', subtitle: '+24M Ravine Vault', x: jumpLip.position.x + jumpLip.tangent.x * -28, z: jumpLip.position.z, yaw: Math.atan2(-jumpLip.tangent.x, -jumpLip.tangent.z), kind: 'tower' },
      { key: 'poi_radar', label: 'RADAR ARRAY', subtitle: 'Interior Relay Dish', x: -240, z: 360, yaw: 0.0, kind: 'crane' },
    ];
  }
  const jumpLip = circuit.samples[circuit.jumpLipIndex];
  const bowlSmp = circuit.getSampleAtS(circuit.totalLength * 0.25);
  const canyonSmp = circuit.getSampleAtS(circuit.totalLength * 0.46);
  const retSmp = circuit.getSampleAtS(circuit.totalLength * 0.85);
  return [
    { key: 'poi_start', label: circuit.getSectionLabel('scrap_colony_start'), subtitle: 'Start / Finish Grid', x: s0.position.x, z: s0.position.z, yaw: startYaw, kind: 'start' },
    { key: 'poi_bowl', label: circuit.getSectionLabel('crater_bowl'), subtitle: 'High-Banked Bowl', x: bowlSmp.position.x, z: bowlSmp.position.z, yaw: Math.atan2(-bowlSmp.tangent.x, -bowlSmp.tangent.z), kind: 'reactor' },
    { key: 'poi_canyon', label: circuit.getSectionLabel('bone_pass'), subtitle: 'Canyon Switchbacks', x: canyonSmp.position.x, z: canyonSmp.position.z, yaw: Math.atan2(-canyonSmp.tangent.x, -canyonSmp.tangent.z), kind: 'arch' },
    { key: 'poi_jump', label: circuit.getSectionLabel('the_jump'), subtitle: 'Launch Ramp', x: jumpLip.position.x, z: jumpLip.position.z, yaw: Math.atan2(-jumpLip.tangent.x, -jumpLip.tangent.z), kind: 'tower' },
    { key: 'poi_straight', label: circuit.getSectionLabel('earthrise_straight'), subtitle: 'Return Nitro Sprint', x: retSmp.position.x, z: retSmp.position.z, yaw: Math.atan2(-retSmp.tangent.x, -retSmp.tangent.z), kind: 'lander' },
  ];
}
