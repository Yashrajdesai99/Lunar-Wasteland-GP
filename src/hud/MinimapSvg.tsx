import { useMemo } from 'react';
import type { CraterCircuit } from '../track/circuit';
import { getCircuitLandmarkPins, getTopoReliefDataUrl } from './topoMapCanvas';

interface MinimapSvgProps {
  circuit: CraterCircuit | null;
  racers: Array<{ id: string; x: number; z: number; yaw: number; color: string; isPlayer: boolean }>;
  onExpand?: () => void;
  size?: number;
  compact?: boolean;
}

export function MinimapSvg({ circuit, racers, onExpand, size: ringSize = 148, compact = false }: MinimapSvgProps) {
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

    // Tunnel ranges (e.g., Interior Bunker Tunnel on Frontier)
    const tunnelPolylines = (circuit.config.tunnelRanges ?? []).map((tr, idx) => {
      const startS = circuit.totalLength * tr.startFrac;
      const endS = circuit.totalLength * tr.endFrac;
      const ptsArr: string[] = [];
      for (let k = 0; k <= 24; k++) {
        const sVal = startS + ((endS - startS) * k) / 24;
        const smp = circuit.getSampleAtS(sVal);
        const p = toSvg(smp.position.x, smp.position.z);
        ptsArr.push(`${k === 0 ? 'M' : 'L'} ${p.sx.toFixed(1)} ${p.sy.toFixed(1)}`);
      }
      return { key: `mt_${idx}`, d: ptsArr.join(' ') };
    });

    const scaleBarPx = Math.max(18, Math.min(48, 500 * scale));

    return {
      size,
      topoUrl,
      pts,
      tunnelPolylines,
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
      {!compact && (
        <div className="absolute -top-2.5 left-1/2 -translate-x-1/2 pointer-events-none z-20 flex items-center gap-1 bg-[#101218]/66 border border-white/25 rounded-full px-2 py-[2px] leading-none">
          <span className="w-1.5 h-1.5 rounded-full bg-[#35D9FA]" aria-hidden="true" />
          <span className="font-mono-hud text-[7.5px] font-bold tracking-[0.12em] text-white/92 whitespace-nowrap tabular-nums">
            {playerAlt >= 0 ? `+${playerAlt}` : playerAlt}M
          </span>
        </div>
      )}

      {!compact && onExpand && (
        <div className="absolute -bottom-2 left-1/2 -translate-x-1/2 flex items-center gap-1 pointer-events-none z-20 bg-[#101218]/62 border border-white/22 rounded-full px-2 py-[1.5px] leading-none font-mono-hud text-[7px] font-bold tracking-[0.12em] text-white/82 whitespace-nowrap">
          <span>TAB</span>
          <span className="text-[#35D9FA]">MAP</span>
        </div>
      )}

      <svg
        viewBox={`0 0 ${mapData.size} ${mapData.size}`}
        className="w-full h-full overflow-hidden rounded-full"
      >
        {/* Subtle translucent hillshaded terrain backdrop */}
        {mapData.topoUrl && (
          <image
            href={mapData.topoUrl}
            x="0"
            y="0"
            width={mapData.size}
            height={mapData.size}
            preserveAspectRatio="none"
            opacity="0.34"
          />
        )}

        {/* Delicate Horizon-style radar ring & crosshair */}
        <g stroke="#FFFFFF" strokeOpacity="0.18" strokeWidth="0.6" aria-hidden="true">
          <line x1={half} y1="12" x2={half} y2={mapData.size - 12} strokeDasharray="2 4" />
          <line x1="12" y1={half} x2={mapData.size - 12} y2={half} strokeDasharray="2 4" />
          <circle cx={half} cy={half} r={half - 14} fill="none" strokeOpacity="0.14" />
        </g>

        {/* Minimal cardinal/horizon orientation pip */}
        <g transform={`translate(${half}, 15)`} aria-hidden="true">
          <polygon points="0,-3.2 -2.3,1.2 2.3,1.2" fill="#FFFFFF" fillOpacity="0.82" />
          <text
            x="0"
            y="6.8"
            textAnchor="middle"
            fill="#FFFFFF"
            fillOpacity="0.68"
            fontFamily="'JetBrains Mono', ui-monospace, monospace"
            fontSize="4.8"
            fontWeight="700"
            letterSpacing="0.8"
          >
            {mapData.horizonLabel}
          </text>
        </g>

        {/* Subtle crater rim arcs */}
        {mapData.craters.map((c) => (
          <circle
            key={c.key}
            cx={c.sx.toFixed(1)}
            cy={c.sy.toFixed(1)}
            r={c.r.toFixed(1)}
            fill="none"
            stroke="#FFFFFF"
            strokeOpacity="0.14"
            strokeWidth="0.55"
            strokeDasharray="2 3.5"
          />
        ))}

        {/* Solid landmark micro-icons */}
        {mapData.landmarks.map((l) => (
          <g key={l.key} transform={`translate(${l.sx.toFixed(1)}, ${l.sy.toFixed(1)})`} aria-hidden="true">
            {l.kind === 'dome' && (
              <circle r="2" fill="#0B0D12" fillOpacity="0.65" stroke="#FFFFFF" strokeOpacity="0.58" strokeWidth="0.6" />
            )}
            {l.kind === 'tower' && (
              <rect x="-1.4" y="-1.4" width="2.8" height="2.8" fill="#FFFFFF" fillOpacity="0.7" stroke="#0B0D12" strokeWidth="0.4" />
            )}
            {l.kind === 'arch' && (
              <line x1="-2.2" y1="0" x2="2.2" y2="0" stroke="#FFFFFF" strokeOpacity="0.65" strokeWidth="1.1" />
            )}
            {l.kind === 'lander' && (
              <polygon points="0,-1.8 1.8,1.5 -1.8,1.5" fill="#F2C200" fillOpacity="0.72" />
            )}
          </g>
        ))}

        {/* Soft outer cyan GPS glow */}
        <polygon
          points={mapData.pts}
          fill="none"
          stroke="#2ED8F8"
          strokeOpacity="0.22"
          strokeWidth="9.0"
          strokeLinejoin="round"
        />
        {/* Crisp translucent dark road casing */}
        <polygon
          points={mapData.pts}
          fill="none"
          stroke="#0A0D12"
          strokeOpacity="0.78"
          strokeWidth="6.0"
          strokeLinejoin="round"
        />
        {/* Bright Horizon cyan/aqua GPS route highlight */}
        <polygon
          points={mapData.pts}
          fill="none"
          stroke="#35D9FA"
          strokeWidth="3.0"
          strokeOpacity="0.96"
          strokeLinejoin="round"
        />
        {/* Covered Interior Bunker Tunnel highlight */}
        {mapData.tunnelPolylines.map((tp) => (
          <path
            key={tp.key}
            d={tp.d}
            fill="none"
            stroke="#F2C200"
            strokeWidth="4.0"
            strokeOpacity="0.9"
            strokeDasharray="3.5 1.8"
            strokeLinecap="round"
          />
        ))}

        {/* Jump trench dashed gap */}
        {mapData.gapD && (
          <path d={mapData.gapD} fill="none" stroke="#0A0D12" strokeWidth="4.4" strokeDasharray="2 2" />
        )}

        {/* Boost zone pips */}
        {mapData.boosts.map((b) => (
          <circle
            key={b.key}
            cx={b.sx.toFixed(1)}
            cy={b.sy.toFixed(1)}
            r="1.7"
            fill="#F51B7C"
            stroke="#FFFFFF"
            strokeWidth="0.6"
          />
        ))}

        {/* Jump lip marker */}
        <g
          transform={`translate(${mapData.lipPt.sx.toFixed(1)}, ${mapData.lipPt.sy.toFixed(1)}) rotate(${mapData.lipAngleDeg.toFixed(1)})`}
        >
          <polygon points="4.6,0 -2.4,-3 -0.9,0 -2.4,3" fill="#FFFFFF" stroke="#0A0D12" strokeWidth="0.6" />
        </g>

        {/* Oriented checkered start/finish tick */}
        <g
          transform={`translate(${mapData.startPt.sx.toFixed(1)}, ${mapData.startPt.sy.toFixed(1)}) rotate(${mapData.startAngleDeg.toFixed(1)})`}
        >
          <rect x="-2" y="-6.2" width="4" height="12.4" fill="#0A0D12" stroke="#FFFFFF" strokeWidth="0.55" />
          <rect x="-1.6" y="-5.8" width="1.6" height="2.9" fill="#FFFFFF" />
          <rect x="0" y="-2.9" width="1.6" height="2.9" fill="#FFFFFF" />
          <rect x="-1.6" y="0" width="1.6" height="2.9" fill="#FFFFFF" />
          <rect x="0" y="2.9" width="1.6" height="2.9" fill="#FFFFFF" />
          <rect x="-2" y="-8" width="4" height="1.8" fill="#F51B7C" />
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
                <circle r="4.4" fill="#0A0D12" fillOpacity="0.72" />
                <circle r="2.9" fill="#FFFFFF" fillOpacity="0.92" stroke={r.color} strokeWidth="0.9" />
              </g>
            );
          })}

        {/* Crisp white Horizon player arrow with cyan radar halo */}
        {player && (() => {
          const p = mapData.toSvg(player.x, player.z);
          const sx = Math.max(7, Math.min(mapData.size - 7, p.sx));
          const sy = Math.max(7, Math.min(mapData.size - 7, p.sy));
          const deg = (-player.yaw * 180) / Math.PI;
          return (
            <g key={player.id} transform={`translate(${sx.toFixed(1)}, ${sy.toFixed(1)})`}>
              <circle className="radar-halo" r="6.2" fill="none" stroke="#35D9FA" strokeWidth="1.2" />
              <g transform={`rotate(${deg.toFixed(1)})`}>
                <polygon
                  points="0,-8.5 5.4,5.6 0,2.4 -5.4,5.6"
                  fill="#FFFFFF"
                  stroke="#0A0D12"
                  strokeWidth="1.4"
                  strokeLinejoin="round"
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
        className={`group relative rounded-full p-[2px] text-left pointer-events-auto cursor-pointer hover:border-[#35D9FA] transition-colors shrink-0 ${
          compact ? 'bg-[#0A0D12]/48 border border-white/42' : 'az-minimap-ring'
        }`}
        style={{ width: ringSize, height: ringSize }}
        aria-label={`Open tactical map for ${mapData.name} (Tab)`}
        title="Open full interior map [TAB]"
      >
        {innerContent}
      </button>
    );
  }

  return (
    <div
      className={`relative rounded-full p-[2px] text-left shrink-0 ${
        compact ? 'bg-[#0A0D12]/48 border border-white/42' : 'az-minimap-ring'
      }`}
      style={{ width: ringSize, height: ringSize }}
      aria-label="Track minimap"
    >
      {innerContent}
    </div>
  );
}
