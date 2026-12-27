import { useMemo } from 'react';
import type { CraterCircuit } from '../track/circuit';

interface MinimapSvgProps {
  circuit: CraterCircuit | null;
  racers: Array<{ id: string; x: number; z: number; yaw: number; color: string; isPlayer: boolean }>;
  onExpand?: () => void;
}

export function MinimapSvg({ circuit, racers, onExpand }: MinimapSvgProps) {
  const mapData = useMemo(() => {
    if (!circuit || circuit.samples.length < 4) return null;
    const pad = 54;
    const { minX, maxX, minZ, maxZ } = circuit.bounds;
    const spanX = maxX - minX + pad * 2;
    const spanZ = maxZ - minZ + pad * 2;
    const size = 152;
    const scale = size / Math.max(spanX, spanZ);
    const ox = (size - spanX * scale) * 0.5;
    const oz = (size - spanZ * scale) * 0.5;

    const toSvg = (x: number, z: number) => ({
      sx: (x - minX + pad) * scale + ox,
      sy: (z - minZ + pad) * scale + oz,
    });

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

    // Crater contour rings projected from real map craters
    const craters = circuit.craters
      .map((c, i) => {
        const p = toSvg(c.x, c.z);
        return { key: `mc_${i}`, sx: p.sx, sy: p.sy, r: c.radius * scale };
      })
      .filter((c) => c.r >= 5 && c.sx + c.r > 0 && c.sx - c.r < size && c.sy + c.r > 0 && c.sy - c.r < size);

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

    return {
      size,
      pts,
      toSvg,
      startPt: s0,
      startAngleDeg,
      craters,
      boosts,
      lipPt,
      lipAngleDeg,
      gapD,
      accent: circuit.config.accentHex,
      secondary: circuit.config.secondaryHex,
      name: circuit.config.name,
    };
  }, [circuit]);

  if (!mapData) return null;

  const half = mapData.size * 0.5;
  const innerContent = (
    <>
      {/* Subtle header tag showing track name + Tab shortcut */}
      <div className="absolute top-1.5 left-2 right-2 flex items-center justify-between pointer-events-none z-10">
        <span className="font-mono-hud text-[8.5px] font-bold tracking-[0.14em] text-[#EFE6D4]/75 truncate">
          {mapData.name}
        </span>
        {onExpand && (
          <span className="font-mono-hud text-[8px] font-bold tracking-[0.1em] text-[#F2C200] bg-[#0D0A08]/85 border border-[#F2C200]/35 px-1 leading-tight group-hover:bg-[#F2C200] group-hover:text-[#0D0A08] transition-colors">
            TAB
          </span>
        )}
      </div>

      <svg viewBox={`0 0 ${mapData.size} ${mapData.size}`} className="w-full h-full overflow-visible pt-2">
        {/* Subtle Apollo radar crosshair reticle */}
        <g stroke="#EFE6D4" strokeOpacity="0.1" strokeWidth="0.7" aria-hidden="true">
          <line x1={half} y1="8" x2={half} y2={mapData.size - 8} strokeDasharray="3 4" />
          <line x1="8" y1={half} x2={mapData.size - 8} y2={half} strokeDasharray="3 4" />
          <circle cx={half} cy={half} r={half - 16} fill="none" strokeDasharray="2 5" />
        </g>

        {/* Earthrise orientation pip */}
        <g transform={`translate(${half}, 9)`} aria-hidden="true">
          <polygon points="0,-3.5 -2.8,1.5 2.8,1.5" fill="#7CC4FA" fillOpacity="0.85" />
        </g>

        {/* Topographic crater contour rings */}
        {mapData.craters.map((c) => (
          <circle
            key={c.key}
            cx={c.sx.toFixed(1)}
            cy={c.sy.toFixed(1)}
            r={c.r.toFixed(1)}
            fill="none"
            stroke="#EFE6D4"
            strokeOpacity="0.12"
            strokeWidth="0.6"
            strokeDasharray="2.5 4"
          />
        ))}

        {/* Outer accent casing */}
        <polygon
          points={mapData.pts}
          fill="none"
          stroke={mapData.accent}
          strokeOpacity="0.45"
          strokeWidth="10.2"
          strokeLinejoin="round"
        />
        {/* Basalt bed shadow track */}
        <polygon
          points={mapData.pts}
          fill="none"
          stroke="#1D1916"
          strokeWidth="7.8"
          strokeLinejoin="round"
        />
        {/* Crisp bone dust racing ribbon */}
        <polygon
          points={mapData.pts}
          fill="none"
          stroke="#EFE6D4"
          strokeWidth="2.9"
          strokeOpacity="0.9"
          strokeLinejoin="round"
        />

        {/* Jump trench dashed gap */}
        {mapData.gapD && (
          <path d={mapData.gapD} fill="none" stroke="#0D0A08" strokeWidth="5.4" strokeDasharray="2.2 2.2" />
        )}

        {/* Cadmium boost pips */}
        {mapData.boosts.map((b) => (
          <circle
            key={b.key}
            cx={b.sx.toFixed(1)}
            cy={b.sy.toFixed(1)}
            r="1.9"
            fill="#F2C200"
            stroke="#0D0A08"
            strokeWidth="0.6"
          />
        ))}

        {/* Jump lip marker */}
        <g
          transform={`translate(${mapData.lipPt.sx.toFixed(1)}, ${mapData.lipPt.sy.toFixed(1)}) rotate(${mapData.lipAngleDeg.toFixed(1)})`}
        >
          <polygon points="4.8,0 -2.6,-3.2 -1,0 -2.6,3.2" fill={mapData.secondary} stroke="#0D0A08" strokeWidth="0.6" />
        </g>

        {/* Oriented checkered start/finish tick */}
        <g transform={`translate(${mapData.startPt.sx.toFixed(1)}, ${mapData.startPt.sy.toFixed(1)}) rotate(${mapData.startAngleDeg.toFixed(1)})`}>
          <rect x="-2.2" y="-7" width="4.4" height="14" fill="#0D0A08" stroke="#EFE6D4" strokeWidth="0.6" />
          <rect x="-1.8" y="-6.6" width="1.8" height="3.3" fill="#EFE6D4" />
          <rect x="0" y="-3.3" width="1.8" height="3.3" fill="#EFE6D4" />
          <rect x="-1.8" y="0" width="1.8" height="3.3" fill="#EFE6D4" />
          <rect x="0" y="3.3" width="1.8" height="3.3" fill="#EFE6D4" />
          <rect x="-2.2" y="-9.2" width="4.4" height="2" fill={mapData.accent} />
        </g>

        {/* Rival markers drawn beneath player arrow */}
        {racers
          .filter((r) => !r.isPlayer)
          .map((r) => {
            const p = mapData.toSvg(r.x, r.z);
            return (
              <g key={r.id} transform={`translate(${p.sx.toFixed(1)}, ${p.sy.toFixed(1)})`}>
                <circle r="5" fill="#0D0A08" fillOpacity="0.72" />
                <circle r="3.4" fill={r.color} stroke="#EFE6D4" strokeOpacity="0.7" strokeWidth="0.85" />
              </g>
            );
          })}

        {/* Player directional chevron arrow with radar halo ring */}
        {racers
          .filter((r) => r.isPlayer)
          .map((r) => {
            const p = mapData.toSvg(r.x, r.z);
            const deg = (-r.yaw * 180) / Math.PI;
            return (
              <g
                key={r.id}
                transform={`translate(${p.sx.toFixed(1)}, ${p.sy.toFixed(1)})`}
              >
                <circle className="radar-halo" r="6.5" fill="none" stroke="#F2C200" strokeWidth="1.2" />
                <g transform={`rotate(${deg.toFixed(1)})`}>
                  <polygon
                    points="0,-8.5 5.6,5.8 0,2.8 -5.6,5.8"
                    fill="#F2C200"
                    stroke="#0D0A08"
                    strokeWidth="1.5"
                    strokeLinejoin="miter"
                  />
                </g>
              </g>
            );
          })}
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
        className="group relative obsidian-glass corner-ticks-subtle border border-[#EFE6D4]/25 p-1.5 text-left pointer-events-auto cursor-pointer hover:border-[#F2C200] transition-colors"
        style={{ width: 174, height: 174 }}
        aria-label={`Open tactical map for ${mapData.name} (Tab)`}
        title="Open tactical map [TAB]"
      >
        {innerContent}
      </button>
    );
  }

  return (
    <div
      className="relative obsidian-glass corner-ticks-subtle border border-[#EFE6D4]/25 p-1.5 text-left"
      style={{ width: 174, height: 174 }}
      aria-label="Track minimap"
    >
      {innerContent}
    </div>
  );
}
