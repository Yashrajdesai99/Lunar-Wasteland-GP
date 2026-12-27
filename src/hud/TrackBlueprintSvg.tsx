import { useMemo, useRef, useState } from 'react';
import type { TrackSectionId } from '../game/types';
import type { CraterCircuit } from '../track/circuit';
import { getCircuitLandmarkPins, getCircuitPois, getTopoReliefDataUrl, type MapPoi } from './topoMapCanvas';

export interface BlueprintRacer {
  id: string;
  name?: string;
  x: number;
  z: number;
  yaw: number;
  color: string;
  isPlayer: boolean;
  s?: number;
}

interface TrackBlueprintSvgProps {
  circuit: CraterCircuit;
  variant?: 'thumb' | 'preview' | 'tactical';
  racers?: BlueprintRacer[];
  showElevation?: boolean;
  showLabels?: boolean;
  showCraters?: boolean;
  showBoosts?: boolean;
  showPois?: boolean;
  interactive?: boolean;
  onSelectPoi?: (poi: MapPoi) => void;
  className?: string;
}

const SECTION_ORDER: readonly TrackSectionId[] = [
  'scrap_colony_start',
  'crater_bowl',
  'bone_pass',
  'the_jump',
  'earthrise_straight',
];

export function TrackBlueprintSvg({
  circuit,
  variant = 'preview',
  racers,
  showElevation = false,
  showLabels = false,
  showCraters = true,
  showBoosts = true,
  showPois = false,
  interactive = false,
  onSelectPoi,
  className = '',
}: TrackBlueprintSvgProps) {
  const accent = circuit.config.accentHex;
  const secondary = circuit.config.secondaryHex;
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{ active: boolean; x: number; y: number; px: number; py: number }>({
    active: false,
    x: 0,
    y: 0,
    px: 0,
    py: 0,
  });

  const data = useMemo(() => {
    const viewW = variant === 'thumb' ? 120 : variant === 'tactical' ? 680 : 320;
    const viewH = variant === 'thumb' ? 88 : variant === 'tactical' ? 400 : 176;
    const padX = variant === 'thumb' ? 12 : variant === 'tactical' ? 86 : 30;
    const padY = variant === 'thumb' ? 10 : variant === 'tactical' ? 46 : 22;

    const { minX, maxX, minZ, maxZ } = circuit.bounds;
    const spanX = Math.max(1, maxX - minX);
    const spanZ = Math.max(1, maxZ - minZ);
    const scale = Math.min((viewW - padX * 2) / spanX, (viewH - padY * 2) / spanZ);
    const ox = (viewW - spanX * scale) * 0.5;
    const oz = (viewH - spanZ * scale) * 0.5;

    const toSvg = (x: number, z: number) => ({
      sx: (x - minX) * scale + ox,
      sy: (z - minZ) * scale + oz,
    });

    // Exact world-coordinate extents covered by SVG viewport so raster relief aligns 1:1!
    const wMinX = minX - ox / scale;
    const wMaxX = wMinX + viewW / scale;
    const wMinZ = minZ - oz / scale;
    const wMaxZ = wMinZ + viewH / scale;
    const topoUrl =
      variant === 'thumb'
        ? getTopoReliefDataUrl(circuit, wMinX, wMaxX, wMinZ, wMaxZ, 96, 70)
        : variant === 'tactical'
          ? getTopoReliefDataUrl(circuit, wMinX, wMaxX, wMinZ, wMaxZ, 360, 212)
          : getTopoReliefDataUrl(circuit, wMinX, wMaxX, wMinZ, wMaxZ, 192, 108);
    const scaleBarPx = Math.max(24, Math.min(110, 500 * scale));
    const landmarks =
      variant === 'thumb'
        ? []
        : getCircuitLandmarkPins(circuit)
            .map((l) => {
              const p = toSvg(l.x, l.z);
              return { ...l, sx: p.sx, sy: p.sy };
            })
            .filter((l) => l.sx >= 10 && l.sx <= viewW - 10 && l.sy >= 10 && l.sy <= viewH - 10);

    const step = variant === 'thumb' ? 6 : variant === 'tactical' ? 2 : 3;
    const pts = circuit.samples
      .filter((_, i) => i % step === 0)
      .map((s) => {
        const p = toSvg(s.position.x, s.position.z);
        return `${p.sx.toFixed(1)},${p.sy.toFixed(1)}`;
      })
      .join(' ');

    // Build section highlight polylines + label midpoints pushed outward from circuit centroid
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const sectionPaths: Array<{
      id: TrackSectionId;
      label: string;
      d: string;
      color: string;
      lx: number;
      ly: number;
      anchorX: number;
      anchorY: number;
      textAnchor: 'start' | 'middle' | 'end';
    }> = [];

    for (const sec of SECTION_ORDER) {
      const indices: number[] = [];
      for (let i = 0; i < circuit.samples.length; i += step) {
        if (circuit.samples[i].section === sec) indices.push(i);
      }
      if (indices.length < 2) continue;

      // Keep contiguous segments cleanly (break across wrap-around seams so zero chord lines cross map!)
      const segParts: string[] = [];
      for (let k = 0; k < indices.length; k++) {
        const s = circuit.samples[indices[k]];
        const p = toSvg(s.position.x, s.position.z);
        const isJump = k === 0 || indices[k] - indices[k - 1] > step * 2;
        segParts.push(`${isJump ? 'M' : 'L'} ${p.sx.toFixed(1)} ${p.sy.toFixed(1)}`);
      }

      const midSample = circuit.samples[indices[Math.floor(indices.length * 0.5)]];
      const anchor = toSvg(midSample.position.x, midSample.position.z);
      const outX = midSample.position.x - cx;
      const outZ = midSample.position.z - cz;
      const outLen = Math.max(1, Math.hypot(outX, outZ));
      const push = variant === 'tactical' ? 44 : 18;
      let lx = anchor.sx + (outX / outLen) * push;
      let ly = anchor.sy + (outZ / outLen) * push;
      if (sec === 'scrap_colony_start') {
        lx = anchor.sx;
        ly = anchor.sy - (variant === 'tactical' ? 28 : 14);
      } else if (sec === 'the_jump') {
        ly = Math.min(viewH - 18, anchor.sy + (variant === 'tactical' ? 30 : 14));
      }
      lx = Math.max(58, Math.min(viewW - 58, lx));
      ly = Math.max(18, Math.min(viewH - 14, ly));
      const textAnchor: 'start' | 'middle' | 'end' =
        sec === 'scrap_colony_start' || sec === 'the_jump'
          ? 'middle'
          : outX > 30
            ? 'start'
            : outX < -30
              ? 'end'
              : 'middle';

      const color =
        sec === 'crater_bowl'
          ? accent
          : sec === 'bone_pass'
            ? '#E05232'
            : sec === 'the_jump'
              ? secondary
              : sec === 'earthrise_straight'
                ? '#7CC4FA'
                : '#EFE6D4';

      sectionPaths.push({
        id: sec,
        label: circuit.getSectionLabel(sec),
        d: segParts.join(' '),
        color,
        lx,
        ly,
        anchorX: anchor.sx,
        anchorY: anchor.sy,
        textAnchor,
      });
    }

    // Gap trench highlight polyline
    const gapPts = circuit.samples.filter((s) => s.isGap);
    const gapD =
      gapPts.length >= 2
        ? gapPts
            .map((s, i) => {
              const p = toSvg(s.position.x, s.position.z);
              return `${i === 0 ? 'M' : 'L'} ${p.sx.toFixed(1)} ${p.sy.toFixed(1)}`;
            })
            .join(' ')
        : '';

    const lipSmp = circuit.samples[circuit.jumpLipIndex];
    const lipPt = toSvg(lipSmp.position.x, lipSmp.position.z);
    const lipNext = circuit.samples[(circuit.jumpLipIndex + 2) % circuit.samples.length];
    const lipN = toSvg(lipNext.position.x, lipNext.position.z);
    const lipAngleDeg = (Math.atan2(lipN.sy - lipPt.sy, lipN.sx - lipPt.sx) * 180) / Math.PI;

    // Start/finish checkered bar
    const s0 = toSvg(circuit.samples[0].position.x, circuit.samples[0].position.z);
    const s1 = toSvg(circuit.samples[3].position.x, circuit.samples[3].position.z);
    const startAngleDeg = (Math.atan2(s1.sy - s0.sy, s1.sx - s0.sx) * 180) / Math.PI;

    // Boost zone markers
    const boosts = circuit.config.boostSpots.map((bs, idx) => {
      const smp = circuit.getSampleAtS(circuit.totalLength * bs.frac);
      const p = toSvg(smp.position.x, smp.position.z);
      const ahead = circuit.getSampleAtS(circuit.totalLength * bs.frac + 14);
      const p2 = toSvg(ahead.position.x, ahead.position.z);
      return {
        key: `b_${idx}`,
        sx: p.sx,
        sy: p.sy,
        angleDeg: (Math.atan2(p2.sy - p.sy, p2.sx - p.sx) * 180) / Math.PI,
      };
    });

    // Topographic crater contour rings projected from actual circuit.craters
    const craters = circuit.craters
      .map((c, idx) => {
        const p = toSvg(c.x, c.z);
        const r = c.radius * scale;
        return { key: `c_${idx}`, sx: p.sx, sy: p.sy, r };
      })
      .filter(
        (c) =>
          c.r >= 5 &&
          c.sx + c.r > -20 &&
          c.sx - c.r < viewW + 20 &&
          c.sy + c.r > -20 &&
          c.sy - c.r < viewH + 20
      );

    // Elevation profile sparkline (normalized across s: 0..totalLength)
    const elevW = 300;
    const elevH = 44;
    const { minY, maxY, rangeY } = circuit.elevationStats;
    const elevSamples = 72;
    const elevCoords: Array<[number, number]> = [];
    for (let i = 0; i <= elevSamples; i++) {
      const s = (i / elevSamples) * circuit.totalLength;
      const smp = circuit.getSampleAtS(s);
      const x = (i / elevSamples) * elevW;
      const normY = (smp.position.y - minY) / rangeY;
      const y = elevH - 5 - normY * (elevH - 12);
      elevCoords.push([x, y]);
    }
    const elevLine = elevCoords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
    const elevArea = `${elevLine} L ${elevW} ${elevH} L 0 ${elevH} Z`;
    const jumpNormS = circuit.samples[circuit.jumpLipIndex].s / circuit.totalLength;
    const jumpElevX = jumpNormS * elevW;
    const jumpElevY =
      elevH - 5 - ((circuit.samples[circuit.jumpLipIndex].position.y - minY) / rangeY) * (elevH - 12);

    // Covered interior tunnel highlight polylines
    const tunnelPaths = (circuit.config.tunnelRanges ?? []).map((tr, idx) => {
      const startS = circuit.totalLength * tr.startFrac;
      const endS = circuit.totalLength * tr.endFrac;
      const parts: string[] = [];
      for (let k = 0; k <= 28; k++) {
        const smp = circuit.getSampleAtS(startS + ((endS - startS) * k) / 28);
        const p = toSvg(smp.position.x, smp.position.z);
        parts.push(`${k === 0 ? 'M' : 'L'} ${p.sx.toFixed(1)} ${p.sy.toFixed(1)}`);
      }
      const mid = circuit.getSampleAtS((startS + endS) * 0.5);
      const mp = toSvg(mid.position.x, mid.position.z);
      return { key: `tn_${idx}`, d: parts.join(' '), label: tr.label, lx: mp.sx, ly: mp.sy };
    });

    // Clickable named POIs across track & interior infield
    const pois =
      variant === 'tactical' || showPois
        ? getCircuitPois(circuit).map((poi) => {
            const p = toSvg(poi.x, poi.z);
            return { ...poi, sx: p.sx, sy: p.sy };
          })
        : [];

    return {
      viewW,
      viewH,
      topoUrl,
      scaleBarPx,
      landmarks,
      tunnelPaths,
      pois,
      pts,
      toSvg,
      sectionPaths,
      gapD,
      lipPt,
      lipAngleDeg,
      startPt: s0,
      startAngleDeg,
      boosts,
      craters,
      elevW,
      elevH,
      elevLine,
      elevArea,
      minY,
      maxY,
      jumpElevX,
      jumpElevY,
    };
  }, [circuit, variant, accent, secondary, showPois]);

  const strokeCasing = variant === 'thumb' ? 6.8 : variant === 'tactical' ? 14 : 9.5;
  const strokeRoad = variant === 'thumb' ? 3.2 : variant === 'tactical' ? 8.2 : 5.4;
  const strokeRibbon = variant === 'thumb' ? 1.5 : variant === 'tactical' ? 2.8 : 2.1;

  const effZoom = interactive ? zoom : 1;
  const vbW = data.viewW / effZoom;
  const vbH = data.viewH / effZoom;
  const maxPanX = Math.max(0, (data.viewW - vbW) * 0.55);
  const maxPanY = Math.max(0, (data.viewH - vbH) * 0.55);
  const clampedPanX = interactive ? Math.max(-maxPanX, Math.min(maxPanX, pan.x)) : 0;
  const clampedPanY = interactive ? Math.max(-maxPanY, Math.min(maxPanY, pan.y)) : 0;
  const vbX = (data.viewW - vbW) * 0.5 + clampedPanX;
  const vbY = (data.viewH - vbH) * 0.5 + clampedPanY;

  return (
    <div className={`flex flex-col ${className}`}>
      {interactive && (
        <div className="flex items-center justify-between gap-2 mb-1.5 font-mono-hud text-[9.5px] tracking-[0.14em] text-[#EDE8DF]/72">
          <span className="truncate">
            DRAG TO PAN · SCROLL TO ZOOM {onSelectPoi ? '· CLICK POI TO TRAVEL' : ''}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(1, Math.round((z - 0.5) * 10) / 10))}
              className="wasteland-btn px-2 py-0.5 bg-[#121419] border border-[#EDE8DF]/24 hover:border-[#F2C200] text-[#EDE8DF]"
            >
              -
            </button>
            <span className="px-1.5 text-[#F2C200] tabular-nums min-w-[38px] text-center">
              {zoom.toFixed(1)}×
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.5) * 10) / 10))}
              className="wasteland-btn px-2 py-0.5 bg-[#121419] border border-[#EDE8DF]/24 hover:border-[#F2C200] text-[#EDE8DF]"
            >
              +
            </button>
            {zoom > 1 && (
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                className="wasteland-btn px-2 py-0.5 bg-[#121419] border border-[#EDE8DF]/24 hover:border-[#F2C200] text-[#EDE8DF]"
              >
                RESET
              </button>
            )}
          </div>
        </div>
      )}
      <svg
        viewBox={`${vbX.toFixed(1)} ${vbY.toFixed(1)} ${vbW.toFixed(1)} ${vbH.toFixed(1)}`}
        className={`w-full h-auto overflow-hidden select-none rounded-[2px] border border-[#EDE8DF]/14 ${
          interactive ? 'cursor-grab active:cursor-grabbing touch-none' : ''
        }`}
        role="img"
        aria-label={`${circuit.config.name} track map`}
        onWheel={
          interactive
            ? (e) => {
                e.preventDefault();
                setZoom((z) => {
                  const next = Math.max(1, Math.min(4, z + (e.deltaY < 0 ? 0.35 : -0.35)));
                  if (next <= 1.02) setPan({ x: 0, y: 0 });
                  return Math.round(next * 100) / 100;
                });
              }
            : undefined
        }
        onPointerDown={
          interactive
            ? (e) => {
                dragRef.current = {
                  active: true,
                  x: e.clientX,
                  y: e.clientY,
                  px: pan.x,
                  py: pan.y,
                };
              }
            : undefined
        }
        onPointerMove={
          interactive
            ? (e) => {
                if (!dragRef.current.active || zoom <= 1) return;
                const dx = (e.clientX - dragRef.current.x) * (vbW / Math.max(1, e.currentTarget.clientWidth));
                const dy = (e.clientY - dragRef.current.y) * (vbH / Math.max(1, e.currentTarget.clientHeight));
                setPan({ x: dragRef.current.px - dx, y: dragRef.current.py - dy });
              }
            : undefined
        }
        onPointerUp={
          interactive
            ? () => {
                dragRef.current.active = false;
              }
            : undefined
        }
        onPointerLeave={
          interactive
            ? () => {
                dragRef.current.active = false;
              }
            : undefined
        }
      >
        {/* NASA/Mars-Surveyor hillshaded topographic contour terrain raster */}
        {data.topoUrl && (
          <image
            href={data.topoUrl}
            x="0"
            y="0"
            width={data.viewW}
            height={data.viewH}
            preserveAspectRatio="none"
          />
        )}

        {/* Solid landmark pins (domes, cooling towers, cranes, landers, reactors, rock arches) */}
        {data.landmarks.map((l) => (
          <g key={l.key} transform={`translate(${l.sx.toFixed(1)}, ${l.sy.toFixed(1)})`} aria-hidden="true">
            {l.kind === 'dome' && (
              <circle
                r={variant === 'tactical' ? '5.2' : '3.2'}
                fill="#0D0A08"
                fillOpacity="0.72"
                stroke="#EFE6D4"
                strokeOpacity="0.75"
                strokeWidth="0.9"
              />
            )}
            {l.kind === 'tower' && (
              <rect
                x={variant === 'tactical' ? '-4' : '-2.5'}
                y={variant === 'tactical' ? '-4' : '-2.5'}
                width={variant === 'tactical' ? '8' : '5'}
                height={variant === 'tactical' ? '8' : '5'}
                fill="#C75B21"
                stroke="#0D0A08"
                strokeWidth="0.8"
              />
            )}
            {l.kind === 'crane' && (
              <path
                d={variant === 'tactical' ? 'M-4,3 L0,-4 L4,3' : 'M-2.5,2 L0,-2.5 L2.5,2'}
                fill="none"
                stroke="#F2C200"
                strokeWidth="1.05"
              />
            )}
            {l.kind === 'reactor' && (
              <polygon
                points={variant === 'tactical' ? '0,-4.5 4.2,0 0,4.5 -4.2,0' : '0,-2.8 2.6,0 0,2.8 -2.6,0'}
                fill="#F2C200"
                stroke="#0D0A08"
                strokeWidth="0.75"
              />
            )}
            {l.kind === 'arch' && (
              <path
                d={variant === 'tactical' ? 'M-6,2 Q0,-6 6,2' : 'M-3.8,1.5 Q0,-3.8 3.8,1.5'}
                fill="none"
                stroke="#EFE6D4"
                strokeOpacity="0.82"
                strokeWidth={variant === 'tactical' ? '1.8' : '1.2'}
              />
            )}
            {l.kind === 'lander' && (
              <polygon
                points={variant === 'tactical' ? '0,-3.6 3.4,2.8 -3.4,2.8' : '0,-2.2 2.2,1.8 -2.2,1.8'}
                fill="#EFE6D4"
                fillOpacity="0.82"
                stroke="#0D0A08"
                strokeWidth="0.6"
              />
            )}
          </g>
        ))}

        {/* Subtle Apollo coordinate grid on preview / tactical views */}
        {variant !== 'thumb' && (
          <g stroke="#EFE6D4" strokeOpacity={variant === 'tactical' ? 0.08 : 0.055} strokeWidth="0.7" aria-hidden="true">
            {Array.from({ length: 5 }).map((_, i) => {
              const x = ((i + 1) / 6) * data.viewW;
              return <line key={`vx_${i}`} x1={x} y1="0" x2={x} y2={data.viewH} strokeDasharray="3 6" />;
            })}
            {Array.from({ length: 3 }).map((_, i) => {
              const y = ((i + 1) / 4) * data.viewH;
              return <line key={`hy_${i}`} x1="0" y1={y} x2={data.viewW} y2={y} strokeDasharray="3 6" />;
            })}
          </g>
        )}

        {/* Topographic lunar crater contour rings */}
        {showCraters &&
          variant !== 'thumb' &&
          data.craters.map((c) => (
            <g key={c.key} opacity={variant === 'tactical' ? 0.28 : 0.2} aria-hidden="true">
              <circle
                cx={c.sx.toFixed(1)}
                cy={c.sy.toFixed(1)}
                r={c.r.toFixed(1)}
                fill="none"
                stroke="#EFE6D4"
                strokeWidth="0.75"
                strokeDasharray="3 5"
              />
              <circle
                cx={c.sx.toFixed(1)}
                cy={c.sy.toFixed(1)}
                r={(c.r * 0.68).toFixed(1)}
                fill="none"
                stroke={accent}
                strokeWidth="0.6"
                strokeOpacity="0.65"
              />
            </g>
          ))}

        {/* Outer accent casing */}
        <polygon
          points={data.pts}
          fill="none"
          stroke={accent}
          strokeOpacity={variant === 'thumb' ? 0.36 : 0.34}
          strokeWidth={strokeCasing}
          strokeLinejoin="round"
        />

        {/* Dark obsidian roadbed */}
        <polygon
          points={data.pts}
          fill="none"
          stroke="#15120F"
          strokeWidth={strokeRoad}
          strokeLinejoin="round"
        />

        {/* Color-coded section ribbons */}
        {data.sectionPaths.map((sp) => (
          <path
            key={sp.id}
            d={sp.d}
            fill="none"
            stroke={sp.color}
            strokeWidth={strokeRibbon}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity={variant === 'thumb' ? 0.95 : 0.88}
          />
        ))}

        {/* Interior covered tunnel amber highlight */}
        {data.tunnelPaths.map((tp) => (
          <g key={tp.key}>
            <path
              d={tp.d}
              fill="none"
              stroke="#F2C200"
              strokeWidth={variant === 'thumb' ? 2.6 : variant === 'tactical' ? 6.8 : 4.2}
              strokeOpacity="0.92"
              strokeDasharray={variant === 'thumb' ? '2 1.5' : '6 3.5'}
              strokeLinecap="round"
            />
            {variant === 'tactical' && showLabels && (
              <text
                x={tp.lx.toFixed(1)}
                y={(tp.ly - 12).toFixed(1)}
                textAnchor="middle"
                fill="#F2C200"
                fontFamily="'JetBrains Mono', ui-monospace, monospace"
                fontSize="8.2"
                fontWeight="700"
                letterSpacing="1"
                stroke="#08090C"
                strokeWidth="3"
                paintOrder="stroke fill"
              >
                TUNNEL INTERIOR
              </text>
            )}
          </g>
        ))}

        {/* Hatched trench marker across the jump gap */}
        {data.gapD && variant !== 'thumb' && (
          <path
            d={data.gapD}
            fill="none"
            stroke="#0D0A08"
            strokeWidth={strokeRoad * 0.72}
            strokeDasharray="2.5 2.5"
          />
        )}

        {/* Jump launch lip chevron */}
        {variant !== 'thumb' && (
          <g
            transform={`translate(${data.lipPt.sx.toFixed(1)}, ${data.lipPt.sy.toFixed(1)}) rotate(${data.lipAngleDeg.toFixed(1)})`}
            aria-hidden="true"
          >
            <polygon
              points={variant === 'tactical' ? '9,0 -5,-6 -2,0 -5,6' : '6.5,0 -3.5,-4.5 -1.4,0 -3.5,4.5'}
              fill={secondary}
              stroke="#0D0A08"
              strokeWidth="1"
            />
          </g>
        )}

        {/* Cadmium / map-accent boost zone ticks */}
        {showBoosts &&
          variant !== 'thumb' &&
          data.boosts.map((b) => (
            <g
              key={b.key}
              transform={`translate(${b.sx.toFixed(1)}, ${b.sy.toFixed(1)}) rotate(${b.angleDeg.toFixed(1)})`}
              aria-hidden="true"
            >
              <polygon
                points={variant === 'tactical' ? '5,0 -3,-3.8 -1,0 -3,3.8' : '3.6,0 -2.2,-2.7 -0.8,0 -2.2,2.7'}
                fill="#F2C200"
                fillOpacity="0.92"
              />
            </g>
          ))}

        {/* Checkered Start / Finish gantry tick */}
        <g
          transform={`translate(${data.startPt.sx.toFixed(1)}, ${data.startPt.sy.toFixed(1)}) rotate(${data.startAngleDeg.toFixed(1)})`}
        >
          <rect
            x={variant === 'thumb' ? '-1.4' : '-2.5'}
            y={variant === 'thumb' ? '-5.2' : variant === 'tactical' ? '-9.5' : '-6.5'}
            width={variant === 'thumb' ? '2.8' : '5'}
            height={variant === 'thumb' ? '10.4' : variant === 'tactical' ? '19' : '13'}
            fill="#0D0A08"
            stroke="#EFE6D4"
            strokeWidth="0.6"
          />
          <rect
            x={variant === 'thumb' ? '-1.2' : '-2.2'}
            y={variant === 'thumb' ? '-4.8' : variant === 'tactical' ? '-9' : '-6'}
            width={variant === 'thumb' ? '1.2' : '2.2'}
            height={variant === 'thumb' ? '2.4' : variant === 'tactical' ? '4.5' : '3'}
            fill="#EFE6D4"
          />
          <rect
            x="0"
            y={variant === 'thumb' ? '0' : '0'}
            width={variant === 'thumb' ? '1.2' : '2.2'}
            height={variant === 'thumb' ? '2.4' : variant === 'tactical' ? '4.5' : '3'}
            fill="#EFE6D4"
          />
          <rect
            x={variant === 'thumb' ? '-1.4' : '-2.5'}
            y={variant === 'thumb' ? '-6.8' : variant === 'tactical' ? '-12' : '-8.6'}
            width={variant === 'thumb' ? '2.8' : '5'}
            height={variant === 'thumb' ? '1.6' : '2.2'}
            fill={accent}
          />
        </g>

        {/* Horizon Planet / Moon Orientation Marker + Tactical Scale Bar */}
        {variant === 'tactical' && (
          <>
            <g transform={`translate(${data.viewW - 44}, 20)`} aria-hidden="true">
              <circle r="15" fill="#0D0A08" fillOpacity="0.62" stroke="#EFE6D4" strokeOpacity="0.24" strokeWidth="0.8" />
              <polygon points="0,-10 -5,2 5,2" fill={accent} />
              <text
                x="0"
                y="10.5"
                textAnchor="middle"
                fill="#EFE6D4"
                fontFamily="'JetBrains Mono', ui-monospace, monospace"
                fontSize="6.4"
                fontWeight="700"
                letterSpacing="1.1"
              >
                {circuit.config.horizonLabel ?? 'EARTH'}
              </text>
            </g>
            {/* 500M Ground Scale Bar */}
            <g transform={`translate(18, ${data.viewH - 18})`} aria-hidden="true">
              <rect x="-6" y="-11" width={data.scaleBarPx + 48} height="17" fill="#0D0A08" fillOpacity="0.68" />
              <line x1="0" y1="0" x2={data.scaleBarPx.toFixed(1)} y2="0" stroke="#EFE6D4" strokeWidth="2" />
              <line x1="0" y1="-4" x2="0" y2="2" stroke="#EFE6D4" strokeWidth="1.4" />
              <line x1={data.scaleBarPx.toFixed(1)} y1="-4" x2={data.scaleBarPx.toFixed(1)} y2="2" stroke="#EFE6D4" strokeWidth="1.4" />
              <text
                x={(data.scaleBarPx + 6).toFixed(1)}
                y="2.5"
                fill="#EFE6D4"
                fontFamily="'JetBrains Mono', ui-monospace, monospace"
                fontSize="8"
                fontWeight="700"
                letterSpacing="1"
              >
                500M
              </text>
            </g>
          </>
        )}

        {/* Sector callout labels (tactical view) */}
        {showLabels &&
          variant === 'tactical' &&
          data.sectionPaths.map((sp) => (
            <g key={`lbl_${sp.id}`} aria-hidden="true">
              <line
                x1={sp.anchorX.toFixed(1)}
                y1={sp.anchorY.toFixed(1)}
                x2={sp.lx.toFixed(1)}
                y2={sp.ly.toFixed(1)}
                stroke={sp.color}
                strokeOpacity="0.45"
                strokeWidth="0.9"
                strokeDasharray="2 3"
              />
              <circle cx={sp.anchorX.toFixed(1)} cy={sp.anchorY.toFixed(1)} r="2.2" fill={sp.color} />
              <text
                x={sp.lx.toFixed(1)}
                y={(sp.ly + (sp.id === 'scrap_colony_start' ? -4 : sp.id === 'the_jump' ? 11 : 3)).toFixed(1)}
                textAnchor={sp.textAnchor}
                fill="#EFE6D4"
                fontFamily="'JetBrains Mono', ui-monospace, monospace"
                fontSize="9.5"
                fontWeight="700"
                letterSpacing="1.2"
              >
                {sp.label}
              </text>
            </g>
          ))}

        {/* Clickable interior & circuit POI markers */}
        {showPois &&
          variant === 'tactical' &&
          data.pois.map((poi) => (
            <g
              key={poi.key}
              transform={`translate(${poi.sx.toFixed(1)}, ${poi.sy.toFixed(1)})`}
              className={onSelectPoi ? 'cursor-pointer' : ''}
              onClick={
                onSelectPoi
                  ? (e) => {
                      e.stopPropagation();
                      onSelectPoi(poi);
                    }
                  : undefined
              }
            >
              <circle r="7.2" fill="#08090C" fillOpacity="0.88" stroke="#F2C200" strokeWidth="1.2" />
              <circle r="2.6" fill="#F2C200" />
              <text
                x="10"
                y="3"
                fill="#F2C200"
                fontFamily="'JetBrains Mono', ui-monospace, monospace"
                fontSize="7.4"
                fontWeight="700"
                stroke="#08090C"
                strokeWidth="2.8"
                paintOrder="stroke fill"
              >
                {poi.label}
              </text>
            </g>
          ))}

        {/* Live rival markers (smart label decluttering prevents stacked overlapping text on starting grid!) */}
        {(() => {
          const rivals = (racers ?? []).filter((r) => !r.isPlayer).map((r) => ({ ...r, p: data.toSvg(r.x, r.z) }));
          return rivals.map((r, idx) => {
            const tooClose = rivals.some((other, oi) => oi < idx && Math.hypot(other.p.sx - r.p.sx, other.p.sy - r.p.sy) < 18);
            return (
              <g key={r.id} transform={`translate(${r.p.sx.toFixed(1)}, ${r.p.sy.toFixed(1)})`}>
                <circle r={variant === 'tactical' ? '7.5' : '5'} fill="#0D0A08" fillOpacity="0.82" />
                <circle
                  r={variant === 'tactical' ? '5' : '3.4'}
                  fill={r.color}
                  stroke="#EFE6D4"
                  strokeWidth="1"
                  strokeOpacity="0.8"
                />
                {variant === 'tactical' && r.name && !tooClose && (
                  <text
                    x="10"
                    y="3"
                    fill="#EFE6D4"
                    fillOpacity="0.85"
                    fontFamily="'JetBrains Mono', ui-monospace, monospace"
                    fontSize="8.2"
                    fontWeight="600"
                    stroke="#0D0A08"
                    strokeWidth="2.5"
                    paintOrder="stroke fill"
                  >
                    {r.name.replace('THE ', '')}
                  </text>
                )}
              </g>
            );
          });
        })()}

        {/* Live player marker with radar halo */}
        {racers
          ?.filter((r) => r.isPlayer)
          .map((r) => {
            const p = data.toSvg(r.x, r.z);
            const deg = (-r.yaw * 180) / Math.PI;
            return (
              <g key={r.id} transform={`translate(${p.sx.toFixed(1)}, ${p.sy.toFixed(1)})`}>
                <circle
                  className="radar-halo"
                  r={variant === 'tactical' ? '10' : '6.5'}
                  fill="none"
                  stroke="#F2C200"
                  strokeWidth="1.4"
                />
                <g transform={`rotate(${deg.toFixed(1)})`}>
                  <polygon
                    points={variant === 'tactical' ? '0,-11 7.2,7.5 0,3.6 -7.2,7.5' : '0,-8 5.2,5.4 0,2.5 -5.2,5.4'}
                    fill="#F2C200"
                    stroke="#0D0A08"
                    strokeWidth="1.5"
                  />
                </g>
              </g>
            );
          })}
      </svg>

      {/* Elevation profile sparkline strip */}
      {showElevation && (
        <div className="mt-1.5 pt-1.5 border-t border-[#EFE6D4]/12">
          <div className="flex items-center justify-between font-mono-hud text-[9px] tracking-[0.14em] text-[#EFE6D4]/62 mb-0.5">
            <span>ELEVATION PROFILE</span>
            <span className="tabular-nums text-[#EFE6D4]/80">
              {Math.round(data.minY)}M → +{Math.round(data.maxY)}M
            </span>
          </div>
          <svg
            viewBox={`0 0 ${data.elevW} ${data.elevH}`}
            className="w-full h-9 overflow-visible"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id={`elev-grad-${circuit.mapId}-${variant}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={accent} stopOpacity="0.45" />
                <stop offset="100%" stopColor={accent} stopOpacity="0.02" />
              </linearGradient>
            </defs>
            <line x1="0" y1={data.elevH - 1} x2={data.elevW} y2={data.elevH - 1} stroke="#EFE6D4" strokeOpacity="0.18" strokeWidth="1" />
            <path d={data.elevArea} fill={`url(#elev-grad-${circuit.mapId}-${variant})`} />
            <path d={data.elevLine} fill="none" stroke={accent} strokeWidth="1.8" strokeLinejoin="round" />
            {/* Jump apex peak dot */}
            <circle cx={data.jumpElevX.toFixed(1)} cy={data.jumpElevY.toFixed(1)} r="3" fill={secondary} stroke="#0D0A08" strokeWidth="1" />
            {/* Optional live racer elevation ticks */}
            {racers?.map((r) => {
              if (r.s === undefined) return null;
              const norm = ((r.s % circuit.totalLength) + circuit.totalLength) % circuit.totalLength / circuit.totalLength;
              const smp = circuit.getSampleAtS(norm * circuit.totalLength);
              const ex = norm * data.elevW;
              const ey =
                data.elevH -
                5 -
                ((smp.position.y - data.minY) / Math.max(1, data.maxY - data.minY)) * (data.elevH - 12);
              return (
                <circle
                  key={`el_${r.id}`}
                  cx={ex.toFixed(1)}
                  cy={ey.toFixed(1)}
                  r={r.isPlayer ? '3.8' : '2.4'}
                  fill={r.isPlayer ? '#F2C200' : r.color}
                  stroke="#0D0A08"
                  strokeWidth="0.9"
                />
              );
            })}
          </svg>
        </div>
      )}
    </div>
  );
}
