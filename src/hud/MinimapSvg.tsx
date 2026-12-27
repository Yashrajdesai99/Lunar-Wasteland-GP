import { useMemo } from 'react';
import type { CraterCircuit } from '../track/circuit';
import { getCircuitLandmarkPins, getTopoReliefDataUrl } from './topoMapCanvas';

interface MinimapSvgProps {
  circuit: CraterCircuit | null;
  racers: Array<{ id: string; x: number; z: number; yaw: number; color: string; isPlayer: boolean }>;
  onExpand?: () => void;
}

export function MinimapSvg({ circuit, racers, onExpand }: MinimapSvgProps) {
  const mapData = useMemo(() => {
    if (!circuit || circuit.samples.length < 4) return null;
    // Tight closed-circuit radar framing showing nearby craters, landmarks, and crisp racing loop
    const pad = 95;
    const { minX, maxX, minZ, maxZ } = circuit.bounds;
    const rawSpanX = maxX - minX + pad * 2;
    const rawSpanZ = maxZ - minZ + pad * 2;
    const worldSpan = Math.max(rawSpanX, rawSpanZ);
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

    // Crater contour highlights
    const craters = circuit.craters
      .map((c, i) => {
        const p = toSvg(c.x, c.z);
        return { key: `mc_${i}`, sx: p.sx, sy: p.sy, r: c.radius * scale };
      })
      .filter((c) => c.r >= 5 && c.sx + c.r > 0 && c.sx - c.r < size && c.sy + c.r > 0 && c.sy - c.r < size);

    // Real world landmark icons (domes, towers, arches, landers)
    const landmarks = getCircuitLandmarkPins(circuit)
      .map((l) => {
        const p = toSvg(l.x, l.z);
        return { ...l, sx: p.sx, sy: p.sy };
      })
      .filter((l) => l.sx >= 4 && l.sx <= size - 4 && l.sy >= 4 && l.sy <= size - 4 && l.kind !== 'reactor');

    // Boost zone pips
    const boosts = circuit.config.boostSpots.map((bs, idx) => {
      const smp = circuit.getSampleAtS(circuit.totalLength * bs.frac);
      const p = toSvg(smp.position.x, smp.position.z);
      return { key: `mb_${idx}`, sx: p.sx, sy: p.sy };
    });

    // Jump lip chevron
    const lip = circuit.samples[circuit.jumpLipIndex];
    const lipPt = toSvg(lip.position.x, lip.position.z);
    const lipNext = circuit.samples[(circuit.jumpLipIndex + 2) % circuit.samples.length];
    const lipN = toSvg(lipNext.position.x, lipNext.position.z);
    const lipAngleDeg = (Math.atan2(lipN.sy - lipPt.sy, lipN.sx - lipPt.sx) * 180) / Math.PI;

    // Gap trench dashed cut
    const gapSamples = circuit.samples.filter((s) => s.isGap);
    const gapD =
      gapSamples.length >= 2
        ? gapSamples
            .map((s, i) => {
              const p = toSvg(s.position.x, s.position.z);
              return `${i === 0 ? 'M' : 'L'} ${p.sx.toFixed(1)} ${p.sy.toFixed(1)}`;
            })
            .join(' ')
        : '';

    const scaleBarPx = Math.max(18, Math.min(48, 500 * scale));

    return {
      size,
      topoUrl,
      pts,
      toSvg,
      startPt: s0,
      startAngleDeg,
      craters,
      landmarks,
      boosts,
      lipPt,
      lipAngleDeg,
      gapD,
      scaleBarPx,
      accent: circuit.config.accentHex,
      secondary: circuit.config.secondaryHex,
      name: circuit.config.name,
      horizonLabel: circuit.config.horizonLabel ?? 'EARTH',
    };
  }, [circuit]);

  if (!mapData) return null;

  const half = mapData.size * 0.5;
  const player = racers.find((r) => r.isPlayer);
  const playerAlt = player && circuit ? Math.round(circuit.terrainHeightAt(player.x, player.z)) : 0;

  const innerContent = (
    <>
      {/* Subtle header tag showing track name + Tab shortcut */}
      <div className="absolute top-1.5 left-2 right-2 flex items-center justify-between pointer-events-none z-10">
        <span className="font-mono-hud text-[8.5px] font-bold tracking-[0.14em] text-[#EFE6D4]/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)] truncate">
          {mapData.name}
        </span>
        {onExpand && (
          <span className="font-mono-hud text-[8px] font-bold tracking-[0.1em] text-[#F2C200] bg-[#0D0A08]/90 border border-[#F2C200]/45 px-1 leading-tight group-hover:bg-[#F2C200] group-hover:text-[#0D0A08] transition-colors">
            TAB
          </span>
        )}
      </div>

      {/* Live elevation & scale footer */}
      <div className="absolute bottom-1.5 left-2 right-2 flex items-center justify-between pointer-events-none z-10 font-mono-hud text-[7.5px] tracking-[0.1em] text-[#EFE6D4]/80">
        <span className="bg-[#0D0A08]/75 px-1 tabular-nums">
          ALT {playerAlt >= 0 ? `+${playerAlt}` : playerAlt}M
        </span>
        <span className="flex items-center gap-1 bg-[#0D0A08]/75 px-1">
          <span
            className="inline-block h-[2px] bg-[#EFE6D4]/85"
            style={{ width: `${Math.round(mapData.scaleBarPx)}px` }}
          />
          500M
        </span>
      </div>

      <svg
        viewBox={`0 0 ${mapData.size} ${mapData.size}`}
        className="w-full h-full overflow-hidden rounded-[1px]"
      >
        {/* NASA/Mars-Surveyor hillshaded topographic contour terrain raster */}
        {mapData.topoUrl && (
          <image
            href={mapData.topoUrl}
            x="0"
            y="0"
            width={mapData.size}
            height={mapData.size}
            preserveAspectRatio="none"
          />
        )}

        {/* Subtle Apollo radar crosshair reticle */}
        <g stroke="#EFE6D4" strokeOpacity="0.14" strokeWidth="0.6" aria-hidden="true">
          <line x1={half} y1="14" x2={half} y2={mapData.size - 14} strokeDasharray="3 4" />
          <line x1="8" y1={half} x2={mapData.size - 8} y2={half} strokeDasharray="3 4" />
          <circle cx={half} cy={half} r={half - 16} fill="none" strokeDasharray="2 5" />
        </g>

        {/* Horizon planet orientation marker */}
        <g transform={`translate(${half}, 18)`} aria-hidden="true">
          <polygon points="0,-3.8 -2.8,1.5 2.8,1.5" fill={mapData.accent} />
          <text
            x="0"
            y="7.5"
            textAnchor="middle"
            fill="#EFE6D4"
            fillOpacity="0.72"
            fontFamily="'JetBrains Mono', ui-monospace, monospace"
            fontSize="5.2"
            fontWeight="700"
            letterSpacing="0.8"
          >
            {mapData.horizonLabel}
          </text>
        </g>

        {/* Highlighted crater rim arcs */}
        {mapData.craters.map((c) => (
          <circle
            key={c.key}
            cx={c.sx.toFixed(1)}
            cy={c.sy.toFixed(1)}
            r={c.r.toFixed(1)}
            fill="none"
            stroke="#EFE6D4"
            strokeOpacity="0.16"
            strokeWidth="0.55"
            strokeDasharray="2 3.5"
          />
        ))}

        {/* Solid landmark micro-icons (domes, towers, landers, arches) */}
        {mapData.landmarks.map((l) => (
          <g key={l.key} transform={`translate(${l.sx.toFixed(1)}, ${l.sy.toFixed(1)})`} aria-hidden="true">
            {l.kind === 'dome' && (
              <circle r="2.2" fill="#0D0A08" fillOpacity="0.72" stroke="#EFE6D4" strokeOpacity="0.65" strokeWidth="0.65" />
            )}
            {l.kind === 'tower' && (
              <rect x="-1.6" y="-1.6" width="3.2" height="3.2" fill="#C75B21" stroke="#0D0A08" strokeWidth="0.5" />
            )}
            {l.kind === 'arch' && (
              <line x1="-2.4" y1="0" x2="2.4" y2="0" stroke="#EFE6D4" strokeOpacity="0.75" strokeWidth="1.2" />
            )}
            {l.kind === 'lander' && (
              <polygon points="0,-2 2,1.6 -2,1.6" fill="#F2C200" fillOpacity="0.7" />
            )}
          </g>
        ))}

        {/* Outer accent casing */}
        <polygon
          points={mapData.pts}
          fill="none"
          stroke={mapData.accent}
          strokeOpacity="0.52"
          strokeWidth="8.2"
          strokeLinejoin="round"
        />
        {/* Basalt bed shadow track */}
        <polygon
          points={mapData.pts}
          fill="none"
          stroke="#120E0C"
          strokeWidth="5.8"
          strokeLinejoin="round"
        />
        {/* Crisp bone dust racing ribbon */}
        <polygon
          points={mapData.pts}
          fill="none"
          stroke="#EFE6D4"
          strokeWidth="2.35"
          strokeOpacity="0.94"
          strokeLinejoin="round"
        />

        {/* Jump trench dashed gap */}
        {mapData.gapD && (
          <path d={mapData.gapD} fill="none" stroke="#0D0A08" strokeWidth="4.4" strokeDasharray="2 2" />
        )}

        {/* Cadmium boost pips */}
        {mapData.boosts.map((b) => (
          <circle
            key={b.key}
            cx={b.sx.toFixed(1)}
            cy={b.sy.toFixed(1)}
            r="1.75"
            fill="#F2C200"
            stroke="#0D0A08"
            strokeWidth="0.55"
          />
        ))}

        {/* Jump lip marker */}
        <g
          transform={`translate(${mapData.lipPt.sx.toFixed(1)}, ${mapData.lipPt.sy.toFixed(1)}) rotate(${mapData.lipAngleDeg.toFixed(1)})`}
        >
          <polygon points="4.6,0 -2.4,-3 -0.9,0 -2.4,3" fill={mapData.secondary} stroke="#0D0A08" strokeWidth="0.55" />
        </g>

        {/* Oriented checkered start/finish tick */}
        <g
          transform={`translate(${mapData.startPt.sx.toFixed(1)}, ${mapData.startPt.sy.toFixed(1)}) rotate(${mapData.startAngleDeg.toFixed(1)})`}
        >
          <rect x="-2" y="-6.2" width="4" height="12.4" fill="#0D0A08" stroke="#EFE6D4" strokeWidth="0.55" />
          <rect x="-1.6" y="-5.8" width="1.6" height="2.9" fill="#EFE6D4" />
          <rect x="0" y="-2.9" width="1.6" height="2.9" fill="#EFE6D4" />
          <rect x="-1.6" y="0" width="1.6" height="2.9" fill="#EFE6D4" />
          <rect x="0" y="2.9" width="1.6" height="2.9" fill="#EFE6D4" />
          <rect x="-2" y="-8" width="4" height="1.8" fill={mapData.accent} />
        </g>

        {/* Rival markers drawn beneath player arrow */}
        {racers
          .filter((r) => !r.isPlayer)
          .map((r) => {
            const p = mapData.toSvg(r.x, r.z);
            const sx = Math.max(5, Math.min(mapData.size - 5, p.sx));
            const sy = Math.max(5, Math.min(mapData.size - 5, p.sy));
            return (
              <g key={r.id} transform={`translate(${sx.toFixed(1)}, ${sy.toFixed(1)})`}>
                <circle r="4.6" fill="#0D0A08" fillOpacity="0.82" />
                <circle r="3.1" fill={r.color} stroke="#EFE6D4" strokeOpacity="0.8" strokeWidth="0.8" />
              </g>
            );
          })}

        {/* Player directional chevron arrow with radar halo ring (clamped inside radar when way off-road!) */}
        {player && (() => {
          const p = mapData.toSvg(player.x, player.z);
          const sx = Math.max(7, Math.min(mapData.size - 7, p.sx));
          const sy = Math.max(7, Math.min(mapData.size - 7, p.sy));
          const deg = (-player.yaw * 180) / Math.PI;
          return (
            <g key={player.id} transform={`translate(${sx.toFixed(1)}, ${sy.toFixed(1)})`}>
              <circle className="radar-halo" r="6.2" fill="none" stroke="#F2C200" strokeWidth="1.2" />
              <g transform={`rotate(${deg.toFixed(1)})`}>
                <polygon
                  points="0,-8 5.2,5.4 0,2.5 -5.2,5.4"
                  fill="#F2C200"
                  stroke="#0D0A08"
                  strokeWidth="1.4"
                  strokeLinejoin="miter"
                />
              </g>
            </g>
          );
        })()}
      </svg>
    </>
  );

  if (onExpand) {
    return (
      <button
        type="button"
        tabIndex={-1}
        onClick={(e) => {
          e.currentTarget.blur();
          onExpand();
        }}
        className="group relative obsidian-glass corner-ticks-subtle border border-[#EFE6D4]/30 p-1 text-left pointer-events-auto cursor-pointer hover:border-[#F2C200] transition-colors"
        style={{ width: 178, height: 178 }}
        aria-label={`Open tactical map for ${mapData.name} (Tab)`}
        title="Open tactical map [TAB]"
      >
        {innerContent}
      </button>
    );
  }

  return (
    <div
      className="relative obsidian-glass corner-ticks-subtle border border-[#EFE6D4]/30 p-1 text-left"
      style={{ width: 178, height: 178 }}
      aria-label="Track minimap"
    >
      {innerContent}
    </div>
  );
}
