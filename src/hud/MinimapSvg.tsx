import { memo, useMemo } from 'react';
import type { CraterCircuit } from '../track/circuit';
import { getTopoReliefDataUrl } from './topoMapCanvas';

interface MinimapSvgProps {
  circuit: CraterCircuit | null;
  racers: Array<{ id: string; x: number; z: number; yaw: number; color: string; isPlayer: boolean }>;
  onExpand?: () => void;
  size?: number;
  compact?: boolean;
}

interface StaticMapData {
  size: number;
  topoUrl: string | null;
  pts: string;
  tunnelPolylines: Array<{ key: string; d: string }>;
  startPt: { sx: number; sy: number };
  startAngleDeg: number;
  craters: Array<{ key: string; sx: number; sy: number; r: number }>;
  wMinX: number;
  wMinZ: number;
  scale: number;
  name: string;
}

const MinimapStaticLayers = memo(function MinimapStaticLayers({ data }: { data: StaticMapData }) {
  return (
    <>
      {data.topoUrl && (
        <image
          href={data.topoUrl}
          x="0"
          y="0"
          width={data.size}
          height={data.size}
          preserveAspectRatio="none"
          opacity="0.22"
        />
      )}

      {/* Subtle translucent contour lines mimicking city side roads */}
      {data.craters.map((c) => (
        <circle
          key={c.key}
          cx={c.sx.toFixed(1)}
          cy={c.sy.toFixed(1)}
          r={c.r.toFixed(1)}
          fill="none"
          stroke="rgba(255,255,255,0.2)"
          strokeWidth="1.05"
        />
      ))}

      {/* Soft translucent road casing */}
      <polygon
        points={data.pts}
        fill="none"
        stroke="rgba(255,255,255,0.32)"
        strokeWidth="6.2"
        strokeLinejoin="round"
      />
      {/* Clean recessed lane groove */}
      <polygon
        points={data.pts}
        fill="none"
        stroke="rgba(12,16,22,0.58)"
        strokeWidth="4.2"
        strokeLinejoin="round"
      />
      {/* Crisp aqua GPS route line */}
      <polygon
        points={data.pts}
        fill="none"
        stroke="#62D2D0"
        strokeWidth="2.5"
        strokeOpacity="0.96"
        strokeLinejoin="round"
      />

      {/* Interior tunnel amber dashed highlight */}
      {data.tunnelPolylines.map((tp) => (
        <path
          key={tp.key}
          d={tp.d}
          fill="none"
          stroke="#F2C200"
          strokeWidth="3"
          strokeDasharray="3.2 1.8"
          strokeLinecap="round"
        />
      ))}

      {/* Crisp start/finish stripe */}
      <g
        transform={`translate(${data.startPt.sx.toFixed(1)}, ${data.startPt.sy.toFixed(1)}) rotate(${data.startAngleDeg.toFixed(1)})`}
      >
        <rect x="-1.5" y="-5.2" width="3" height="10.4" fill="#FFFFFF" stroke="#08090C" strokeWidth="0.6" />
      </g>
    </>
  );
});

/**
 * Smoked-glass circular radar minimap with memoized static track geometry
 * and GPU-interpolated player/rival markers for silky 60-120 Hz motion.
 */
export function MinimapSvg({
  circuit,
  racers,
  onExpand,
  size: ringSize = 134,
  compact = false,
}: MinimapSvgProps) {
  const mapData = useMemo<StaticMapData | null>(() => {
    if (!circuit || circuit.samples.length < 4) return null;
    const pad = 110;
    const { minX, maxX, minZ, maxZ } = circuit.bounds;
    const worldSpan = Math.max(maxX - minX + pad * 2, maxZ - minZ + pad * 2);
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const wMinX = cx - worldSpan * 0.5;
    const wMaxX = cx + worldSpan * 0.5;
    const wMinZ = cz - worldSpan * 0.5;
    const wMaxZ = cz + worldSpan * 0.5;

    const size = 160;
    const scale = size / worldSpan;

    const toSvg = (x: number, z: number) => ({
      sx: (x - wMinX) * scale,
      sy: (z - wMinZ) * scale,
    });

    const topoUrl = getTopoReliefDataUrl(circuit, wMinX, wMaxX, wMinZ, wMaxZ, 192, 192);

    const pts = circuit.samples
      .filter((_, i) => i % 3 === 0)
      .map((s) => {
        const p = toSvg(s.position.x, s.position.z);
        return `${p.sx.toFixed(1)},${p.sy.toFixed(1)}`;
      })
      .join(' ');

    const s0 = toSvg(circuit.samples[0].position.x, circuit.samples[0].position.z);
    const s1 = toSvg(circuit.samples[2].position.x, circuit.samples[2].position.z);
    const startAngleDeg = (Math.atan2(s1.sy - s0.sy, s1.sx - s0.sx) * 180) / Math.PI;

    const craters = circuit.craters
      .map((c, i) => {
        const p = toSvg(c.x, c.z);
        return { key: `mc_${i}`, sx: p.sx, sy: p.sy, r: c.radius * scale };
      })
      .filter((c) => c.r >= 5 && c.sx + c.r > 0 && c.sx - c.r < size && c.sy + c.r > 0 && c.sy - c.r < size);

    const tunnelPolylines = (circuit.config.tunnelRanges ?? []).map((tr, idx) => {
      const startS = circuit.totalLength * tr.startFrac;
      const endS = circuit.totalLength * tr.endFrac;
      const ptsArr: string[] = [];
      for (let k = 0; k <= 24; k++) {
        const smp = circuit.getSampleAtS(startS + ((endS - startS) * k) / 24);
        const p = toSvg(smp.position.x, smp.position.z);
        ptsArr.push(`${k === 0 ? 'M' : 'L'} ${p.sx.toFixed(1)} ${p.sy.toFixed(1)}`);
      }
      return { key: `mt_${idx}`, d: ptsArr.join(' ') };
    });

    return {
      size,
      topoUrl,
      pts,
      tunnelPolylines,
      startPt: s0,
      startAngleDeg,
      craters,
      wMinX,
      wMinZ,
      scale,
      name: circuit.config.name,
    };
  }, [circuit]);

  if (!mapData) return null;

  const clampPos = (x: number, z: number) => ({
    sx: Math.max(8, Math.min(mapData.size - 8, (x - mapData.wMinX) * mapData.scale)),
    sy: Math.max(8, Math.min(mapData.size - 8, (z - mapData.wMinZ) * mapData.scale)),
  });

  const player = racers.find((r) => r.isPlayer);

  const svgContent = (
    <svg
      viewBox={`0 0 ${mapData.size} ${mapData.size}`}
      className="w-full h-full overflow-hidden rounded-full"
    >
      <defs>
        <linearGradient id="cxSightCone" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor="rgba(98,210,208,0.42)" />
          <stop offset="100%" stopColor="rgba(98,210,208,0)" />
        </linearGradient>
      </defs>

      <MinimapStaticLayers data={mapData} />

      {/* Rival dots with smooth GPU transform interpolation */}
      {racers
        .filter((r) => !r.isPlayer)
        .map((r) => {
          const p = clampPos(r.x, r.z);
          return (
            <g
              key={r.id}
              className="cx-marker-gpu"
              style={{ transform: `translate(${p.sx.toFixed(1)}px, ${p.sy.toFixed(1)}px)` }}
            >
              <circle r="3.6" fill="#08090C" fillOpacity="0.82" />
              <circle r="2.4" fill={r.color || '#F2C200'} />
            </g>
          );
        })}

      {/* Directional player arrow + translucent forward sight cone */}
      {player &&
        (() => {
          const p = clampPos(player.x, player.z);
          const deg = (-player.yaw * 180) / Math.PI;
          return (
            <g
              key={player.id}
              className="cx-marker-gpu"
              style={{
                transform: `translate(${p.sx.toFixed(1)}px, ${p.sy.toFixed(1)}px) rotate(${deg.toFixed(1)}deg)`,
              }}
            >
              <polygon points="0,0 -13,-24 13,-24" fill="url(#cxSightCone)" />
              <polygon
                points="0,-9.2 6.2,6.2 0,2.7 -6.2,6.2"
                fill="#FFFFFF"
                stroke="#08090C"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
            </g>
          );
        })()}
    </svg>
  );

  const cls = `cx-minimap-glass relative rounded-full p-[1.5px] shrink-0 ${
    onExpand ? 'pointer-events-auto cursor-pointer hover:border-[#62D2D0] transition-colors' : ''
  }`;

  if (onExpand) {
    return (
      <button
        type="button"
        tabIndex={-1}
        onClick={(e) => {
          e.currentTarget.blur();
          onExpand();
        }}
        className={cls}
        style={{ width: ringSize, height: ringSize }}
        aria-label={`Open full map for ${mapData.name}`}
        title={compact ? 'Tap to expand map' : 'Full map [TAB]'}
      >
        {svgContent}
      </button>
    );
  }

  return (
    <div className={cls} style={{ width: ringSize, height: ringSize }} aria-label="Track minimap">
      {svgContent}
    </div>
  );
}
