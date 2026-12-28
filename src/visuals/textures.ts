import * as THREE from 'three';
import {
  buildDustSpriteSuite,
  buildEarthSuite,
  buildPaintWearSuite,
  buildRegolithSuite,
  buildRustPlateSuite,
  buildTrackSuite,
  buildTrimSheetSuite,
  type CanvasFactory,
  type TextureSuiteId,
} from './textureSuites';
import {
  rawImagesToCanvases,
  runTextureJobsInWorkers,
  supportsTextureWorkers,
} from './textureWorkerPool';
import {
  loadCachedSuiteCanvases,
  saveCachedSuiteFromCanvases,
} from './indexedDbTextureCache';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mixHexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  const n = parseInt(clean.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

type TexSource = HTMLCanvasElement | ImageBitmap;

function createConfiguredTexture(
  source: TexSource,
  colorSpace: THREE.ColorSpace,
  anisotropy: number,
  wrapS: THREE.Wrapping,
  wrapT: THREE.Wrapping,
  repeatX = 1,
  repeatY = 1,
  disposables?: THREE.Texture[],
  bitmaps?: ImageBitmap[]
): THREE.Texture {
  const isBitmap = typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap;
  const tex = isBitmap
    ? new THREE.Texture(source)
    : new THREE.CanvasTexture(source as HTMLCanvasElement);
  tex.flipY = !isBitmap;
  tex.colorSpace = colorSpace;
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  if (disposables) disposables.push(tex);
  if (isBitmap && bitmaps) bitmaps.push(source);
  return tex;
}

export interface ProceduralTexturePack {
  regolithMap: THREE.Texture;
  regolithNormal: THREE.Texture;
  regolithRoughness: THREE.Texture;
  regolithBump: THREE.Texture;
  trackMap: THREE.Texture;
  trackBump: THREE.Texture;
  earthMap: THREE.Texture;
  earthCloudMap: THREE.Texture;
  dustSprite: THREE.Texture;
  tireTrackMap: THREE.Texture;
  contactShadow: THREE.Texture;
  rustPlateMap: THREE.Texture;
  rustNormal: THREE.Texture;
  rustRoughness: THREE.Texture;
  rustMetalness: THREE.Texture;
  rustAO: THREE.Texture;
  rustBump: THREE.Texture;
  paintWearMap: THREE.Texture;
  paintWearNormal: THREE.Texture;
  paintWearRoughness: THREE.Texture;
  paintWearMetalness: THREE.Texture;
  paintWearAO: THREE.Texture;
  burntExhaustMap: THREE.Texture;
  burntExhaustRoughness: THREE.Texture;
  burntExhaustMetalness: THREE.Texture;
  burntExhaustBump: THREE.Texture;
  oilStainDecal: THREE.Texture;
  trimSheetMap?: THREE.Texture;
  trimSheetNormal?: THREE.Texture;
  trimSheetRoughness?: THREE.Texture;
  trimSheetMetalness?: THREE.Texture;
  colonyLightmap?: THREE.Texture;
  warFlagMap: (accentHex: string) => THREE.Texture;
  colonySignMap: (label: string, accentHex?: string) => THREE.Texture;
  carNumberDecal: (num: string, bgHex: string, accentHex: string) => {
    map: THREE.Texture;
    roughnessMap: THREE.Texture;
  };
  dispose: () => void;
}

interface SuiteSources {
  regolith: TexSource[];
  track: TexSource[];
  earth: TexSource[];
  dust: TexSource[];
  rust: TexSource[];
  paint: TexSource[];
  trim: TexSource[];
}

function assembleProceduralPack(maxAnisotropy: number, suites: SuiteSources): ProceduralTexturePack {
  const disposables: THREE.Texture[] = [];
  const bitmaps: ImageBitmap[] = [];
  const aniso = Math.min(16, Math.max(1, maxAnisotropy));

  const [regCanvas, regNormCanvas, regRoughCanvas, regBumpCanvas] = suites.regolith;
  const regolithMap = createConfiguredTexture(regCanvas, THREE.SRGBColorSpace, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 1, 1, disposables, bitmaps);
  const regolithNormal = createConfiguredTexture(regNormCanvas, THREE.NoColorSpace, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 1, 1, disposables, bitmaps);
  const regolithRoughness = createConfiguredTexture(regRoughCanvas, THREE.NoColorSpace, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 1, 1, disposables, bitmaps);
  const regolithBump = createConfiguredTexture(regBumpCanvas, THREE.NoColorSpace, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 1, 1, disposables, bitmaps);

  const [trCanvas, trBumpCanvas] = suites.track;
  const trackMap = createConfiguredTexture(trCanvas, THREE.SRGBColorSpace, aniso, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping, 1, 168, disposables, bitmaps);
  const trackBump = createConfiguredTexture(trBumpCanvas, THREE.NoColorSpace, aniso, THREE.ClampToEdgeWrapping, THREE.RepeatWrapping, 1, 168, disposables, bitmaps);

  const [eCanvas, ecCanvas] = suites.earth;
  const earthMap = createConfiguredTexture(eCanvas, THREE.SRGBColorSpace, aniso, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, 1, 1, disposables, bitmaps);
  const earthCloudMap = createConfiguredTexture(ecCanvas, THREE.SRGBColorSpace, aniso, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, 1, 1, disposables, bitmaps);

  const [dCanvas] = suites.dust;
  const dustSprite = createConfiguredTexture(dCanvas, THREE.SRGBColorSpace, 1, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, 1, 1, disposables, bitmaps);

  // ---------------------------------------------------------------------------
  // 4b. CHEVRON-LUGGED TIRE TRACK IMPRINT (256x512, feathered ends)
  // ---------------------------------------------------------------------------
  const TTW = 256;
  const TTH = 512;
  const [ttCanvas, ttctx] = makeCanvas(TTW, TTH);
  ttctx.clearRect(0, 0, TTW, TTH);

  // Recessed shadowed trough framed by crisp sunlit raised bone-dust side berms
  const trough = ttctx.createLinearGradient(0, 0, TTW, 0);
  trough.addColorStop(0.0, 'rgba(218, 206, 186, 0)');
  trough.addColorStop(0.08, 'rgba(232, 222, 202, 0.56)');
  trough.addColorStop(0.16, 'rgba(202, 190, 170, 0.32)');
  trough.addColorStop(0.24, 'rgba(22, 16, 12, 0.62)');
  trough.addColorStop(0.5, 'rgba(14, 10, 8, 0.76)');
  trough.addColorStop(0.76, 'rgba(22, 16, 12, 0.62)');
  trough.addColorStop(0.84, 'rgba(202, 190, 170, 0.32)');
  trough.addColorStop(0.92, 'rgba(232, 222, 202, 0.56)');
  trough.addColorStop(1.0, 'rgba(218, 206, 186, 0)');
  ttctx.fillStyle = trough;
  ttctx.fillRect(0, 0, TTW, TTH);

  // Central rubber rib groove dividing chevron lug halves
  ttctx.fillStyle = 'rgba(8, 6, 4, 0.65)';
  ttctx.fillRect(122, 0, 12, TTH);

  // Sharp deep alternating off-road chevron lugs + raised sunlit trailing dust ridges
  for (let y = 18; y < TTH - 10; y += 44) {
    // Left lug cavity
    ttctx.fillStyle = 'rgba(10, 7, 5, 0.92)';
    ttctx.beginPath();
    ttctx.moveTo(42, y + 18);
    ttctx.lineTo(118, y - 4);
    ttctx.lineTo(118, y + 16);
    ttctx.lineTo(42, y + 38);
    ttctx.closePath();
    ttctx.fill();

    // Right staggered lug cavity
    ttctx.beginPath();
    ttctx.moveTo(214, y + 30);
    ttctx.lineTo(138, y + 8);
    ttctx.lineTo(138, y + 28);
    ttctx.lineTo(214, y + 50);
    ttctx.closePath();
    ttctx.fill();

    // Crisp outer shoulder notches biting into raised dust berm
    ttctx.fillStyle = 'rgba(14, 10, 7, 0.78)';
    ttctx.fillRect(28, y + 16, 16, 18);
    ttctx.fillRect(212, y + 28, 16, 18);

    // Highlighted bone-dust trailing rim behind each compacted lug
    ttctx.strokeStyle = 'rgba(236, 226, 204, 0.44)';
    ttctx.lineWidth = 4;
    ttctx.beginPath();
    ttctx.moveTo(44, y + 40);
    ttctx.lineTo(116, y + 18);
    ttctx.moveTo(140, y + 30);
    ttctx.lineTo(212, y + 52);
    ttctx.stroke();
  }

  // Grit speckle along raised berms so tread never looks sterile
  const ttRng = mulberry32(2049);
  for (let i = 0; i < 620; i++) {
    const isLeft = ttRng() > 0.5;
    const bx = isLeft ? 16 + ttRng() * 34 : 206 + ttRng() * 34;
    const by = ttRng() * TTH;
    const sz = 1.5 + ttRng() * 2.5;
    ttctx.fillStyle = ttRng() > 0.4 ? 'rgba(238, 228, 208, 0.4)' : 'rgba(22, 16, 12, 0.45)';
    ttctx.fillRect(bx, by, sz, sz);
  }

  // Smooth vertical feather so stamped track segments blend seamlessly
  ttctx.globalCompositeOperation = 'destination-in';
  const fadeV = ttctx.createLinearGradient(0, 0, 0, TTH);
  fadeV.addColorStop(0.0, 'rgba(0,0,0,0)');
  fadeV.addColorStop(0.14, 'rgba(0,0,0,1)');
  fadeV.addColorStop(0.86, 'rgba(0,0,0,1)');
  fadeV.addColorStop(1.0, 'rgba(0,0,0,0)');
  ttctx.fillStyle = fadeV;
  ttctx.fillRect(0, 0, TTW, TTH);
  ttctx.globalCompositeOperation = 'source-over';

  const tireTrackMap = createConfiguredTexture(
    ttCanvas,
    THREE.SRGBColorSpace,
    aniso,
    THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping,
    1,
    1,
    disposables
  );

  // ---------------------------------------------------------------------------
  // 5. TIGHT DARK AMBIENT-OCCLUSION CONTACT SHADOW (256x256)
  // ---------------------------------------------------------------------------
  const CSS = 256;
  const [csCanvas, csCtx] = makeCanvas(CSS, CSS);
  csCtx.clearRect(0, 0, CSS, CSS);

  // Tight obsidian underbody AO core
  const csOuter = csCtx.createRadialGradient(128, 128, 18, 128, 128, 114);
  csOuter.addColorStop(0.0, 'rgba(6, 4, 3, 0.98)');
  csOuter.addColorStop(0.42, 'rgba(8, 5, 4, 0.84)');
  csOuter.addColorStop(0.7, 'rgba(10, 7, 5, 0.34)');
  csOuter.addColorStop(1.0, 'rgba(10, 7, 5, 0)');
  csCtx.fillStyle = csOuter;
  csCtx.fillRect(0, 0, CSS, CSS);

  // Subtle tighter chassis rectangle + 4 corner wheel shadow anchors
  csCtx.save();
  csCtx.translate(128, 128);
  const wheelOffsets = [
    [-58, -74],
    [58, -74],
    [-58, 74],
    [58, 74],
  ];
  for (const [wx, wy] of wheelOffsets) {
    const wg = csCtx.createRadialGradient(wx, wy, 4, wx, wy, 36);
    wg.addColorStop(0, 'rgba(4, 3, 2, 0.85)');
    wg.addColorStop(0.55, 'rgba(6, 4, 3, 0.4)');
    wg.addColorStop(1, 'rgba(6, 4, 3, 0)');
    csCtx.fillStyle = wg;
    csCtx.beginPath();
    csCtx.arc(wx, wy, 36, 0, Math.PI * 2);
    csCtx.fill();
  }
  csCtx.restore();

  const contactShadow = createConfiguredTexture(
    csCanvas,
    THREE.SRGBColorSpace,
    1,
    THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping,
    1,
    1,
    disposables
  );


  const [mCanvas, mnCanvas, mrCanvas, mmCanvas, maCanvas, mbCanvas] = suites.rust;
  const rustPlateMap = createConfiguredTexture(mCanvas, THREE.SRGBColorSpace, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 1, 1, disposables, bitmaps);
  const rustNormal = createConfiguredTexture(mnCanvas, THREE.NoColorSpace, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 1, 1, disposables, bitmaps);
  const rustRoughness = createConfiguredTexture(mrCanvas, THREE.NoColorSpace, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 1, 1, disposables, bitmaps);
  const rustMetalness = createConfiguredTexture(mmCanvas, THREE.NoColorSpace, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 1, 1, disposables, bitmaps);
  const rustAO = createConfiguredTexture(maCanvas, THREE.NoColorSpace, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 1, 1, disposables, bitmaps);
  const rustBump = createConfiguredTexture(mbCanvas, THREE.NoColorSpace, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 1, 1, disposables, bitmaps);

  const [pwCanvas, pwnCanvas, pwrCanvas, pwmCanvas, pwaCanvas] = suites.paint;
  const paintWearMap = createConfiguredTexture(pwCanvas, THREE.SRGBColorSpace, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 0.45, 0.45, disposables, bitmaps);
  const paintWearNormal = createConfiguredTexture(pwnCanvas, THREE.NoColorSpace, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 0.45, 0.45, disposables, bitmaps);
  const paintWearRoughness = createConfiguredTexture(pwrCanvas, THREE.NoColorSpace, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 0.45, 0.45, disposables, bitmaps);
  const paintWearMetalness = createConfiguredTexture(pwmCanvas, THREE.NoColorSpace, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 0.45, 0.45, disposables, bitmaps);
  const paintWearAO = createConfiguredTexture(pwaCanvas, THREE.NoColorSpace, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 0.45, 0.45, disposables, bitmaps);
  paintWearAO.channel = 0;

  const PSIZE = 512;
  // 6c. HEAT-BLUED / VIOLET / STRAW TITANIUM EXHAUST SUITE (512x512)
  // ---------------------------------------------------------------------------
  const [beCanvas, bectx] = makeCanvas(PSIZE, PSIZE);
  const [berCanvas, berctx] = makeCanvas(PSIZE, PSIZE);
  const [bemCanvas, bemctx] = makeCanvas(PSIZE, PSIZE);
  const [bebCanvas, bebctx] = makeCanvas(PSIZE, PSIZE);

  // Authentic titanium/inconel thermal temper spectrum along pipe axis Y
  const beGrad = bectx.createLinearGradient(0, 0, 0, PSIZE);
  beGrad.addColorStop(0.0, '#120E0D'); // carbon soot mouth
  beGrad.addColorStop(0.14, '#1B1A22'); // heat-charred dark slate
  beGrad.addColorStop(0.28, '#233868'); // electric cobalt heat-blue
  beGrad.addColorStop(0.42, '#532864'); // iridescent violet-magenta temper
  beGrad.addColorStop(0.56, '#9B481E'); // burnt copper-rust
  beGrad.addColorStop(0.72, '#C89B4E'); // heat-straw gold
  beGrad.addColorStop(0.88, '#918A80'); // brushed titanium
  beGrad.addColorStop(1.0, '#6F6A64'); // raw header steel
  bectx.fillStyle = beGrad;
  bectx.fillRect(0, 0, PSIZE, PSIZE);

  const berGrad = berctx.createLinearGradient(0, 0, 0, PSIZE);
  berGrad.addColorStop(0.0, '#ECECEC'); // matte carbon soot ~0.92
  berGrad.addColorStop(0.18, '#9C9C9C');
  berGrad.addColorStop(0.32, '#343434'); // glossy heat-blued titanium ~0.20
  berGrad.addColorStop(0.68, '#3A3A3A'); // satin straw gold ~0.23
  berGrad.addColorStop(1.0, '#5E5E5E');
  berctx.fillStyle = berGrad;
  berctx.fillRect(0, 0, PSIZE, PSIZE);

  const bemGrad = bemctx.createLinearGradient(0, 0, 0, PSIZE);
  bemGrad.addColorStop(0.0, '#1D1D1D'); // soot non-metallic
  bemGrad.addColorStop(0.22, '#F0F0F0'); // pure tempered titanium/steel
  bemGrad.addColorStop(1.0, '#E8E8E8');
  bemctx.fillStyle = bemGrad;
  bemctx.fillRect(0, 0, PSIZE, PSIZE);

  bebctx.fillStyle = '#808080';
  bebctx.fillRect(0, 0, PSIZE, PSIZE);

  const berng = mulberry32(9103);
  // Circumferential lathe brushed micro-grain
  for (let y = 0; y < PSIZE; y += 2) {
    const light = berng() > 0.48;
    bectx.fillStyle = light ? 'rgba(255,244,225,0.06)' : 'rgba(14,10,12,0.08)';
    bectx.fillRect(0, y, PSIZE, 1);
    bebctx.fillStyle = light ? 'rgba(218,218,218,0.24)' : 'rgba(48,48,48,0.24)';
    bebctx.fillRect(0, y, PSIZE, 1);
  }
  // Authentic stacked-dime TIG weld bead rings with rainbow HAZ halos
  for (const wy of [118, 266, 398]) {
    const haz = bectx.createLinearGradient(0, wy - 20, 0, wy + 20);
    haz.addColorStop(0.0, 'rgba(200, 155, 78, 0)');
    haz.addColorStop(0.28, 'rgba(83, 40, 100, 0.36)');
    haz.addColorStop(0.5, 'rgba(35, 56, 104, 0.56)');
    haz.addColorStop(0.72, 'rgba(155, 72, 30, 0.36)');
    haz.addColorStop(1.0, 'rgba(200, 155, 78, 0)');
    bectx.fillStyle = haz;
    bectx.fillRect(0, wy - 20, PSIZE, 40);

    for (let x = 0; x < PSIZE; x += 10) {
      bectx.fillStyle = 'rgba(220, 212, 198, 0.34)';
      bectx.beginPath();
      bectx.ellipse(x, wy, 5.2, 6.2, 0.25, 0, Math.PI * 2);
      bectx.fill();
      bebctx.fillStyle = '#E8E8E8';
      bebctx.beginPath();
      bebctx.ellipse(x, wy, 5.0, 5.8, 0.25, 0, Math.PI * 2);
      bebctx.fill();
    }
    berctx.fillStyle = '#6E6E6E';
    berctx.fillRect(0, wy - 6, PSIZE, 12);
  }
  // Heavy carbon soot speckles blowing back from exhaust mouth
  for (let i = 0; i < 320; i++) {
    const sx = berng() * PSIZE;
    const sy = Math.pow(berng(), 1.6) * 210;
    const r = 1.5 + berng() * 7.5;
    bectx.fillStyle = `rgba(14, 10, 8, ${0.14 + berng() * 0.32})`;
    bectx.beginPath();
    bectx.arc(sx, sy, r, 0, Math.PI * 2);
    bectx.fill();
    berctx.fillStyle = 'rgba(238, 238, 238, 0.5)';
    berctx.fillRect(sx - r, sy - r, r * 2, r * 2);
  }

  const burntExhaustMap = createConfiguredTexture(
    beCanvas,
    THREE.SRGBColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    1,
    1,
    disposables
  );
  const burntExhaustRoughness = createConfiguredTexture(
    berCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    1,
    1,
    disposables
  );
  const burntExhaustMetalness = createConfiguredTexture(
    bemCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    1,
    1,
    disposables
  );
  const burntExhaustBump = createConfiguredTexture(
    bebCanvas,
    THREE.NoColorSpace,
    aniso,
    THREE.RepeatWrapping,
    THREE.RepeatWrapping,
    1,
    1,
    disposables
  );

  // ---------------------------------------------------------------------------
  // 6d. FEATHERED GLOSSY OIL SEEPAGE DECAL (512x512)
  // ---------------------------------------------------------------------------
  const [oilCanvas, octx] = makeCanvas(PSIZE, PSIZE);
  octx.clearRect(0, 0, PSIZE, PSIZE);
  const orng = mulberry32(3109);

  // Amber-rust dusty outer absorption halo
  const oilHalo = octx.createRadialGradient(256, 224, 24, 256, 236, 188);
  oilHalo.addColorStop(0.0, 'rgba(12, 8, 5, 0.88)');
  oilHalo.addColorStop(0.42, 'rgba(26, 17, 10, 0.62)');
  oilHalo.addColorStop(0.74, 'rgba(72, 42, 18, 0.24)');
  oilHalo.addColorStop(1.0, 'rgba(72, 42, 18, 0)');
  octx.fillStyle = oilHalo;
  octx.beginPath();
  octx.arc(256, 236, 190, 0, Math.PI * 2);
  octx.fill();

  // Organic thick oil blotches + subtle iridescent sheen crescent
  for (let i = 0; i < 26; i++) {
    const ox = 165 + orng() * 182;
    const oy = 152 + orng() * 144;
    const rr = 22 + orng() * 54;
    const bg = octx.createRadialGradient(ox, oy, 4, ox, oy, rr);
    bg.addColorStop(0, 'rgba(10, 7, 5, 0.78)');
    bg.addColorStop(0.6, 'rgba(24, 15, 8, 0.36)');
    bg.addColorStop(1, 'rgba(24, 15, 8, 0)');
    octx.fillStyle = bg;
    octx.beginPath();
    octx.arc(ox, oy, rr, 0, Math.PI * 2);
    octx.fill();
  }
  const sheen = octx.createRadialGradient(224, 200, 12, 224, 200, 86);
  sheen.addColorStop(0.0, 'rgba(46, 78, 92, 0.14)');
  sheen.addColorStop(0.45, 'rgba(126, 72, 118, 0.11)');
  sheen.addColorStop(0.78, 'rgba(164, 116, 46, 0.08)');
  sheen.addColorStop(1.0, 'rgba(164, 116, 46, 0)');
  octx.fillStyle = sheen;
  octx.beginPath();
  octx.arc(224, 200, 86, 0, Math.PI * 2);
  octx.fill();

  // Weeping gravity drip trails & splash droplets
  for (let d = 0; d < 11; d++) {
    const dx = 148 + d * 21 + (orng() - 0.5) * 14;
    const len = 64 + orng() * 165;
    const w = 5 + orng() * 6;
    const dg = octx.createLinearGradient(dx, 232, dx, 232 + len);
    dg.addColorStop(0, 'rgba(12, 8, 5, 0.78)');
    dg.addColorStop(0.7, 'rgba(22, 14, 8, 0.42)');
    dg.addColorStop(1, 'rgba(22, 14, 8, 0)');
    octx.fillStyle = dg;
    octx.fillRect(dx - w * 0.5, 232, w, len);
  }
  for (let s = 0; s < 38; s++) {
    const ang = orng() * Math.PI * 2;
    const dist = 105 + orng() * 112;
    const sx = 256 + Math.cos(ang) * dist;
    const sy = 236 + Math.sin(ang) * dist;
    octx.fillStyle = `rgba(14, 10, 6, ${0.25 + orng() * 0.42})`;
    octx.beginPath();
    octx.arc(sx, sy, 2 + orng() * 6.5, 0, Math.PI * 2);
    octx.fill();
  }

  const oilStainDecal = createConfiguredTexture(
    oilCanvas,
    THREE.SRGBColorSpace,
    aniso,
    THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping,
    1,
    1,
    disposables
  );


  // 7. DYNAMIC FACTORY TEXTURES: colonySignMap, carNumberDecal, warFlagMap
  // ---------------------------------------------------------------------------
  const colonySignCache = new Map<string, THREE.Texture>();
  const carNumberCache = new Map<string, { map: THREE.Texture; roughnessMap: THREE.Texture }>();
  const warFlagCache = new Map<string, THREE.Texture>();

  const colonySignMap = (label: string, accentHex = '#F2C200'): THREE.Texture => {
    const cacheKey = `${label}|${accentHex}`;
    const hit = colonySignCache.get(cacheKey);
    if (hit) return hit;
    const W = 1024;
    const H = 256;
    const [c, ctx] = makeCanvas(W, H);

    // Base brutalist riveted obsidian-iron panel with subtle brushed grain
    ctx.fillStyle = '#15110E';
    ctx.fillRect(0, 0, W, H);
    const srng = mulberry32(label.length * 131 + label.charCodeAt(0) * 19);
    for (let y = 0; y < H; y += 2) {
      ctx.fillStyle = srng() > 0.5 ? 'rgba(239,230,212,0.03)' : 'rgba(0,0,0,0.08)';
      ctx.fillRect(0, y, W, 1);
    }

    // Center plate seam
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, H * 0.5 - 2, W, 4);

    // Bold diagonal cadmium/accent hazard chevrons along top & bottom rails
    ctx.fillStyle = accentHex;
    for (let x = -50; x < W + 60; x += 58) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 28, 0);
      ctx.lineTo(x + 4, 34);
      ctx.lineTo(x - 24, 34);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(x, H - 34);
      ctx.lineTo(x + 28, H - 34);
      ctx.lineTo(x + 4, H);
      ctx.lineTo(x - 24, H);
      ctx.closePath();
      ctx.fill();
    }

    // Distressed rust-red outer steel frame
    ctx.strokeStyle = '#C75B21';
    ctx.lineWidth = 9;
    ctx.strokeRect(4.5, 4.5, W - 9, H - 9);
    ctx.strokeStyle = '#0D0A08';
    ctx.lineWidth = 4;
    ctx.strokeRect(11, 11, W - 22, H - 22);

    // Bold brutalist stencil typography with subtle drop shadow & stencil hairline cuts
    ctx.save();
    ctx.font = '900 112px "Barlow Condensed", "Arial Narrow", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillText(label, W * 0.5 + 4, H * 0.5 + 6, 900);
    ctx.fillStyle = '#EFE6D4';
    ctx.fillText(label, W * 0.5, H * 0.5 + 2, 900);
    ctx.restore();

    // Fine vertical rust/chip weather streaks across letters & frame
    for (let i = 0; i < 68; i++) {
      const fx = srng() * W;
      const fy = srng() * H;
      const fw = 6 + srng() * 26;
      const fh = 4 + srng() * 16;
      if (fx > 120 && fx < W - 120 && fy > 64 && fy < H - 64 && srng() > 0.34) continue;
      ctx.fillStyle = srng() > 0.38 ? 'rgba(138, 56, 22, 0.62)' : 'rgba(22, 17, 13, 0.72)';
      ctx.fillRect(fx, fy, fw, fh);
    }

    // Corner + mid-span steel bolt heads with weeping vertical rust drips
    const bolts = [
      [34, 48],
      [W - 34, 48],
      [W * 0.5, 48],
      [34, H - 48],
      [W - 34, H - 48],
      [W * 0.5, H - 48],
    ];
    for (const [bx, by] of bolts) {
      const dripLen = by < H * 0.5 ? 64 + srng() * 112 : 28 + srng() * 34;
      const dg = ctx.createLinearGradient(bx, by, bx, by + dripLen);
      dg.addColorStop(0, 'rgba(156, 62, 22, 0.74)');
      dg.addColorStop(0.65, 'rgba(104, 40, 14, 0.36)');
      dg.addColorStop(1, 'rgba(104, 40, 14, 0)');
      ctx.fillStyle = dg;
      ctx.fillRect(bx - 5, by, 10, dripLen);

      ctx.fillStyle = '#0D0A08';
      ctx.beginPath();
      ctx.arc(bx, by, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#8F877D';
      ctx.beginPath();
      ctx.arc(bx, by, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#C8C0B4';
      ctx.beginPath();
      ctx.arc(bx - 2, by - 2, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Lower lunar dust film
    const dust = ctx.createLinearGradient(0, H * 0.55, 0, H);
    dust.addColorStop(0, 'rgba(202, 190, 168, 0)');
    dust.addColorStop(1, 'rgba(202, 190, 168, 0.24)');
    ctx.fillStyle = dust;
    ctx.fillRect(0, H * 0.55, W, H * 0.45);

    const signTex = createConfiguredTexture(
      c,
      THREE.SRGBColorSpace,
      aniso,
      THREE.ClampToEdgeWrapping,
      THREE.ClampToEdgeWrapping,
      1,
      1,
      disposables
    );
    colonySignCache.set(cacheKey, signTex);
    return signTex;
  };

  const carNumberDecal = (num: string, bgHex: string, accentHex: string) => {
    const cacheKey = `${num}|${bgHex}|${accentHex}`;
    const hit = carNumberCache.get(cacheKey);
    if (hit) return hit;
    const W = 512;
    const H = 256;
    const [c, ctx] = makeCanvas(W, H);
    const [rc, rctx] = makeCanvas(W, H);

    // Base weathered paint plate roughness (~0.62)
    rctx.fillStyle = '#9E9E9E';
    rctx.fillRect(0, 0, W, H);

    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, W, H);

    // Subtle dark outer bolted panel shadow rim
    ctx.strokeStyle = 'rgba(13, 10, 8, 0.72)';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, W - 8, H - 8);

    // Twin diagonal Apollo racing stripes
    ctx.save();
    ctx.fillStyle = accentHex;
    ctx.beginPath();
    ctx.moveTo(46, 0);
    ctx.lineTo(136, 0);
    ctx.lineTo(76, H);
    ctx.lineTo(-14, H);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#EFE6D4';
    ctx.beginPath();
    ctx.moveTo(152, 0);
    ctx.lineTo(174, 0);
    ctx.lineTo(114, H);
    ctx.lineTo(92, H);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Sun-bleached chalk fade top + lunar regolith splash bottom
    const sunWash = ctx.createLinearGradient(0, 0, 0, H);
    sunWash.addColorStop(0.0, 'rgba(239, 230, 212, 0.22)');
    sunWash.addColorStop(0.5, 'rgba(239, 230, 212, 0.04)');
    sunWash.addColorStop(1.0, 'rgba(196, 184, 162, 0.36)');
    ctx.fillStyle = sunWash;
    ctx.fillRect(0, 0, W, H);

    // Crisp stenciled number with dark under-shadow for instant track readability
    ctx.save();
    ctx.font = '900 176px "Barlow Condensed", "Arial Narrow", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(13, 10, 8, 0.58)';
    ctx.fillText(num, 314, 140);
    ctx.fillStyle = '#EFE6D4';
    ctx.fillText(num, 308, 134);
    ctx.restore();

    // Multi-layer peeling paint chips: bright bare steel rim around deep rust craters!
    const drng = mulberry32(num.charCodeAt(0) * 97 + num.charCodeAt(num.length - 1) * 31);
    for (let i = 0; i < 64; i++) {
      const fx = drng() * W;
      const fy = drng() * H;
      const fw = 8 + drng() * 26;
      const fh = 6 + drng() * 18;
      const isEdge = fx < 72 || fx > W - 72 || fy < 46 || fy > H - 46;
      if (!isEdge && drng() > 0.32) continue;

      // Outer exposed bare brushed steel halo
      ctx.fillStyle = 'rgba(198, 194, 186, 0.85)';
      ctx.fillRect(fx - 2.5, fy - 2, fw + 5, fh + 4);
      rctx.fillStyle = '#383838'; // shiny bare metal rim
      rctx.fillRect(fx - 2.5, fy - 2, fw + 5, fh + 4);

      // Inner deep matte rust crater
      ctx.fillStyle = drng() > 0.4 ? 'rgba(138, 56, 22, 0.9)' : 'rgba(64, 34, 20, 0.9)';
      ctx.fillRect(fx, fy, fw, fh);
      rctx.fillStyle = '#EBEBEB'; // matte oxidized pit
      rctx.fillRect(fx, fy, fw, fh);
    }

    // Crisp metal-on-metal horizontal battle scrapes
    for (let s = 0; s < 18; s++) {
      const sx = drng() * W;
      const sy = drng() * H;
      const ex = sx + (drng() - 0.5) * 210;
      const ey = sy + (drng() - 0.5) * 38;
      ctx.strokeStyle = s % 2 === 0 ? 'rgba(218, 214, 206, 0.82)' : 'rgba(20, 15, 11, 0.72)';
      ctx.lineWidth = 1.6 + drng() * 3.0;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      rctx.strokeStyle = '#323232';
      rctx.lineWidth = 2.8;
      rctx.beginPath();
      rctx.moveTo(sx, sy);
      rctx.lineTo(ex, ey);
      rctx.stroke();
    }

    // Corner steel rivets with weeping oil/rust trails
    for (const [rx, ry] of [
      [22, 22],
      [W - 22, 22],
      [22, H - 22],
      [W - 22, H - 22],
      [W * 0.5, 18],
    ]) {
      const dripLen = ry < H * 0.5 ? 42 + drng() * 110 : 0;
      if (dripLen > 0) {
        const og = ctx.createLinearGradient(rx, ry, rx, ry + dripLen);
        og.addColorStop(0, 'rgba(18, 12, 8, 0.68)');
        og.addColorStop(1, 'rgba(18, 12, 8, 0)');
        ctx.fillStyle = og;
        ctx.fillRect(rx - 4, ry, 8, dripLen);
        rctx.fillStyle = '#2B2B2B';
        rctx.fillRect(rx - 3, ry, 6, dripLen * 0.65);
      }
      ctx.fillStyle = '#1C1612';
      ctx.beginPath();
      ctx.arc(rx, ry, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#C4BEB4';
      ctx.beginPath();
      ctx.arc(rx - 1, ry - 1, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    const map = createConfiguredTexture(
      c,
      THREE.SRGBColorSpace,
      aniso,
      THREE.ClampToEdgeWrapping,
      THREE.ClampToEdgeWrapping,
      1,
      1,
      disposables
    );
    const roughnessMap = createConfiguredTexture(
      rc,
      THREE.NoColorSpace,
      aniso,
      THREE.ClampToEdgeWrapping,
      THREE.ClampToEdgeWrapping,
      1,
      1,
      disposables
    );
    const pair = { map, roughnessMap };
    carNumberCache.set(cacheKey, pair);
    return pair;
  };

  const warFlagMap = (accentHex: string): THREE.Texture => {
    const hit = warFlagCache.get(accentHex);
    if (hit) return hit;
    const W = 512;
    const H = 256;
    const [c, ctx] = makeCanvas(W, H);
    ctx.clearRect(0, 0, W, H);
    const [ar, ag, ab] = mixHexToRgb(accentHex);

    // Torn notched lunar scrap-racing pennant silhouette (pole attached along left x=0)
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 12);
    ctx.lineTo(486, 30);
    ctx.lineTo(392, 66);
    ctx.lineTo(506, 108);
    ctx.lineTo(348, 152);
    ctx.lineTo(474, 198);
    ctx.lineTo(378, 224);
    ctx.lineTo(0, 244);
    ctx.closePath();
    ctx.clip();

    // Base dark charcoal-obsidian canvas tinted subtly toward team accent along tail
    const baseGrad = ctx.createLinearGradient(0, 0, W, 0);
    baseGrad.addColorStop(0.0, '#191411');
    baseGrad.addColorStop(0.42, '#221C17');
    baseGrad.addColorStop(1.0, `rgb(${Math.round(lerp(34, ar, 0.42))}, ${Math.round(lerp(28, ag, 0.42))}, ${Math.round(lerp(23, ab, 0.42))})`);
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, W, H);

    // Woven heavy canvas warp/weft grain
    for (let y = 0; y < H; y += 4) {
      ctx.fillStyle = y % 8 === 0 ? 'rgba(239, 230, 212, 0.06)' : 'rgba(13, 10, 8, 0.14)';
      ctx.fillRect(0, y, W, 2);
    }
    for (let x = 0; x < W; x += 6) {
      ctx.fillStyle = x % 12 === 0 ? 'rgba(239, 230, 212, 0.04)' : 'rgba(13, 10, 8, 0.1)';
      ctx.fillRect(x, 0, 2, H);
    }

    // Thin top/bottom team-accent trim rails (keeps bot identities distinct cleanly)
    ctx.fillStyle = `rgb(${ar}, ${ag}, ${ab})`;
    ctx.fillRect(28, 14, W, 18);
    ctx.fillRect(28, H - 30, W, 14);

    // Off-center vertical checkered finish strip (Bone #EFE6D4 / Obsidian #0D0A08)
    const chkX = 44;
    const chkCols = 3;
    const chkCell = 28;
    const chkRows = Math.ceil(H / chkCell);
    for (let r = 0; r < chkRows; r++) {
      for (let col = 0; col < chkCols; col++) {
        ctx.fillStyle = (r + col) % 2 === 0 ? '#EFE6D4' : '#0D0A08';
        ctx.fillRect(chkX + col * chkCell, r * chkCell, chkCell, chkCell);
      }
    }
    // Crisp dark pinstripe separating finish strip from hazard field
    ctx.fillStyle = '#0D0A08';
    ctx.fillRect(chkX + chkCols * chkCell, 0, 6, H);

    // Bold slanted cadmium hazard chevrons (#F2C200) pointing into the wind
    ctx.fillStyle = '#F2C200';
    for (let k = 0; k < 3; k++) {
      const cx = 166 + k * 54;
      ctx.beginPath();
      ctx.moveTo(cx, 54);
      ctx.lineTo(cx + 28, 54);
      ctx.lineTo(cx + 66, 128);
      ctx.lineTo(cx + 28, 202);
      ctx.lineTo(cx, 202);
      ctx.lineTo(cx + 38, 128);
      ctx.closePath();
      ctx.fill();
    }

    // Crisp Apollo crescent-moon-over-crater silhouette tucked on the upper tail
    const moonX = 374;
    const moonY = 92;
    ctx.save();
    ctx.fillStyle = '#EFE6D4';
    ctx.beginPath();
    ctx.arc(moonX, moonY, 34, 0, Math.PI * 2);
    ctx.fill();
    // Carve crescent shadow seamlessly using the exact canvas base gradient
    ctx.fillStyle = baseGrad;
    ctx.beginPath();
    ctx.arc(moonX + 15, moonY - 9, 29, 0, Math.PI * 2);
    ctx.fill();
    // Minimal crater horizon bar underneath crescent
    ctx.fillStyle = '#EFE6D4';
    ctx.beginPath();
    ctx.moveTo(moonX - 38, 146);
    ctx.lineTo(moonX - 18, 134);
    ctx.lineTo(moonX + 2, 142);
    ctx.lineTo(moonX + 24, 132);
    ctx.lineTo(moonX + 42, 146);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Scorched soot grime & lunar dust weathering along lower trailing hem
    const grime = ctx.createLinearGradient(0, H * 0.62, 0, H);
    grime.addColorStop(0, 'rgba(13, 10, 8, 0)');
    grime.addColorStop(1, 'rgba(13, 10, 8, 0.56)');
    ctx.fillStyle = grime;
    ctx.fillRect(0, H * 0.62, W, H * 0.38);

    const burn = ctx.createRadialGradient(432, 140, 12, 432, 140, 165);
    burn.addColorStop(0, 'rgba(13, 10, 8, 0.58)');
    burn.addColorStop(1, 'rgba(13, 10, 8, 0)');
    ctx.fillStyle = burn;
    ctx.fillRect(240, 0, W - 240, H);

    // Subtle weathered dust speckles across checkered strip & chevrons
    const frng = mulberry32(ar * 17 + ag * 31 + ab * 13);
    for (let s = 0; s < 42; s++) {
      ctx.fillStyle = frng() > 0.45 ? 'rgba(26, 20, 15, 0.36)' : 'rgba(218, 206, 184, 0.22)';
      ctx.fillRect(36 + frng() * 380, 18 + frng() * 218, 4 + frng() * 14, 2 + frng() * 8);
    }

    // Reinforced stitched canvas sleeve along flagpole edge
    ctx.fillStyle = 'rgba(13, 10, 8, 0.58)';
    ctx.fillRect(0, 0, 32, H);
    ctx.strokeStyle = 'rgba(239, 230, 212, 0.38)';
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(34, 14);
    ctx.lineTo(34, H - 14);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Shrapnel / bullet pinholes punched cleanly through the cloth
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    const hrng = mulberry32(ar * 23 + ag * 11 + ab * 37);
    for (let h = 0; h < 6; h++) {
      ctx.beginPath();
      ctx.arc(200 + hrng() * 230, 52 + hrng() * 150, 3 + hrng() * 5.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    const flagTex = createConfiguredTexture(
      c,
      THREE.SRGBColorSpace,
      aniso,
      THREE.ClampToEdgeWrapping,
      THREE.ClampToEdgeWrapping,
      1,
      1,
      disposables
    );
    warFlagCache.set(accentHex, flagTex);
    return flagTex;
  };


  const [tsMapC, tsNormC, tsRoughC, tsMetalC] = suites.trim;
  const trimSheetMap = createConfiguredTexture(tsMapC, THREE.SRGBColorSpace, aniso, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, 1, 1, disposables, bitmaps);
  const trimSheetNormal = createConfiguredTexture(tsNormC, THREE.NoColorSpace, aniso, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, 1, 1, disposables, bitmaps);
  const trimSheetRoughness = createConfiguredTexture(tsRoughC, THREE.NoColorSpace, aniso, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, 1, 1, disposables, bitmaps);
  const trimSheetMetalness = createConfiguredTexture(tsMetalC, THREE.NoColorSpace, aniso, THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, 1, 1, disposables, bitmaps);

  // 9. BAKED STATIC COLONY GROUND LIGHTMAP (512x512, additive-safe black edge)
  //    Warm sodium/amber gantry floodlight pools, cool sapphire Earthshine
  //    corner fill, projected truss shadows, and dark tire-oil center bays.
  // ---------------------------------------------------------------------------
  const LM = 512;
  const [lmCanvas, lmCtx] = makeCanvas(LM, LM);
  lmCtx.fillStyle = '#000000';
  lmCtx.fillRect(0, 0, LM, LM);

  // Cool sapphire Earthshine grazing outer diagonal corners (subtle, zero glare blowout)
  for (const [ex, ey] of [
    [92, 92],
    [420, 420],
  ]) {
    const eg = lmCtx.createRadialGradient(ex, ey, 16, ex, ey, 210);
    eg.addColorStop(0.0, 'rgba(46, 98, 178, 0.12)');
    eg.addColorStop(0.5, 'rgba(26, 56, 112, 0.05)');
    eg.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    lmCtx.fillStyle = eg;
    lmCtx.fillRect(0, 0, LM, LM);
  }

  // Additive warm sodium/amber gantry floodlight pools across launch lanes (grounded & rich)
  lmCtx.save();
  lmCtx.globalCompositeOperation = 'lighter';
  const pools: Array<[number, number, number, string]> = [
    [138, 226, 150, 'rgba(255, 176, 82, 0.30)'],
    [374, 226, 150, 'rgba(255, 176, 82, 0.30)'],
    [164, 336, 120, 'rgba(224, 126, 40, 0.18)'],
    [348, 336, 120, 'rgba(224, 126, 40, 0.18)'],
    [256, 256, 170, 'rgba(182, 96, 32, 0.14)'],
  ];
  for (const [px, py, rad, col] of pools) {
    const pg = lmCtx.createRadialGradient(px, py, 10, px, py, rad);
    pg.addColorStop(0.0, col);
    pg.addColorStop(0.45, 'rgba(199, 91, 33, 0.24)');
    pg.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    lmCtx.fillStyle = pg;
    lmCtx.beginPath();
    lmCtx.arc(px, py, rad, 0, Math.PI * 2);
    lmCtx.fill();
  }
  lmCtx.restore();

  // Projected diagonal gantry truss shadow strips slicing across sodium pools
  lmCtx.save();
  lmCtx.translate(256, 240);
  lmCtx.rotate(-0.19);
  lmCtx.fillStyle = 'rgba(0, 0, 0, 0.62)';
  lmCtx.fillRect(-260, -18, 520, 12);
  lmCtx.fillRect(-260, 18, 520, 12);
  lmCtx.strokeStyle = 'rgba(0, 0, 0, 0.56)';
  lmCtx.lineWidth = 7;
  for (let bx = -220; bx <= 220; bx += 44) {
    lmCtx.beginPath();
    lmCtx.moveTo(bx, -16);
    lmCtx.lineTo(bx + 22, 26);
    lmCtx.lineTo(bx + 44, -16);
    lmCtx.stroke();
  }
  lmCtx.restore();

  // Dark tire-oil center bay darkening along starting grid slots
  for (const [bx, by] of [
    [214, 212],
    [298, 212],
    [214, 304],
    [298, 304],
    [214, 386],
    [298, 386],
  ]) {
    const og = lmCtx.createRadialGradient(bx, by, 6, bx, by, 40);
    og.addColorStop(0.0, 'rgba(0, 0, 0, 0.72)');
    og.addColorStop(0.65, 'rgba(0, 0, 0, 0.34)');
    og.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    lmCtx.fillStyle = og;
    lmCtx.beginPath();
    lmCtx.arc(bx, by, 40, 0, Math.PI * 2);
    lmCtx.fill();
  }

  // Smooth elliptical falloff to pure #000000 edges (zero quad border under AdditiveBlending)
  const edgeMask = lmCtx.createRadialGradient(256, 256, 130, 256, 256, 252);
  edgeMask.addColorStop(0.0, 'rgba(0, 0, 0, 0)');
  edgeMask.addColorStop(0.7, 'rgba(0, 0, 0, 0.32)');
  edgeMask.addColorStop(1.0, 'rgba(0, 0, 0, 1)');
  lmCtx.fillStyle = edgeMask;
  lmCtx.fillRect(0, 0, LM, LM);

  const colonyLightmap = createConfiguredTexture(
    lmCanvas,
    THREE.SRGBColorSpace,
    aniso,
    THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping,
    1,
    1,
    disposables
  );


  return {
    regolithMap,
    regolithNormal,
    regolithRoughness,
    regolithBump,
    trackMap,
    trackBump,
    earthMap,
    earthCloudMap,
    dustSprite,
    tireTrackMap,
    contactShadow,
    rustPlateMap,
    rustNormal,
    rustRoughness,
    rustMetalness,
    rustAO,
    rustBump,
    paintWearMap,
    paintWearNormal,
    paintWearRoughness,
    paintWearMetalness,
    paintWearAO,
    burntExhaustMap,
    burntExhaustRoughness,
    burntExhaustMetalness,
    burntExhaustBump,
    oilStainDecal,
    trimSheetMap,
    trimSheetNormal,
    trimSheetRoughness,
    trimSheetMetalness,
    colonyLightmap,
    warFlagMap,
    colonySignMap,
    carNumberDecal,
    dispose: () => {
      for (let i = 0; i < disposables.length; i++) {
        disposables[i].dispose();
      }
      disposables.length = 0;
      for (let i = 0; i < bitmaps.length; i++) {
        bitmaps[i].close?.();
      }
      bitmaps.length = 0;
    },
  };
}

export function createProceduralTextures(maxAnisotropy = 4): ProceduralTexturePack {
  const cf: CanvasFactory = makeCanvas;
  return assembleProceduralPack(maxAnisotropy, {
    regolith: buildRegolithSuite(cf),
    track: buildTrackSuite(cf),
    earth: buildEarthSuite(cf),
    dust: buildDustSpriteSuite(cf),
    rust: buildRustPlateSuite(cf),
    paint: buildPaintWearSuite(cf),
    trim: buildTrimSheetSuite(cf),
  });
}

const WORKER_SUITES: readonly TextureSuiteId[] = [
  'earth',
  'regolith',
  'trim',
  'track',
  'rust',
  'paint',
  'dust',
];

const SUITE_COUNTS: Record<TextureSuiteId, number> = {
  regolith: 4,
  track: 2,
  earth: 2,
  dust: 1,
  rust: 6,
  paint: 5,
  trim: 4,
};

export async function createProceduralTexturesAsync(
  maxAnisotropy = 4,
  onProgress?: (completed: number, total: number) => void
): Promise<ProceduralTexturePack> {
  if (!supportsTextureWorkers()) {
    return createProceduralTextures(maxAnisotropy);
  }
  try {
    const bySuite = new Map<TextureSuiteId, HTMLCanvasElement[]>();
    const missing: TextureSuiteId[] = [];
    let completed = 0;

    // 1. Check versioned IndexedDB cache first (skips worker CPU baking on repeat visits!)
    await Promise.all(
      WORKER_SUITES.map(async (suite) => {
        const hit = await loadCachedSuiteCanvases(suite, SUITE_COUNTS[suite]);
        if (hit) {
          bySuite.set(suite, hit);
          completed++;
          onProgress?.(completed, WORKER_SUITES.length);
        } else {
          missing.push(suite);
        }
      })
    );

    // 2. Bake only uncached suites in parallel Web Workers (raw RGBA -> HTMLCanvasElement, zero flipY bug!)
    if (missing.length > 0) {
      const baseDone = completed;
      const raw = await runTextureJobsInWorkers(
        missing.map((suite) => ({ suite })),
        (done) => onProgress?.(baseDone + done, WORKER_SUITES.length)
      );
      const newlyBaked: Array<[TextureSuiteId, HTMLCanvasElement[]]> = [];
      for (let i = 0; i < missing.length; i++) {
        const canvases = rawImagesToCanvases(raw[i]);
        bySuite.set(missing[i], canvases);
        newlyBaked.push([missing[i], canvases]);
      }
      // Persist newly baked suites in background after boot settles (never stalls boot/countdown)
      if (typeof window !== 'undefined') {
        window.setTimeout(() => {
          void (async () => {
            for (const [suite, canvases] of newlyBaked) {
              await saveCachedSuiteFromCanvases(suite, canvases);
            }
          })();
        }, 2000);
      }
    }

    return assembleProceduralPack(maxAnisotropy, {
      regolith: bySuite.get('regolith')!,
      track: bySuite.get('track')!,
      earth: bySuite.get('earth')!,
      dust: bySuite.get('dust')!,
      rust: bySuite.get('rust')!,
      paint: bySuite.get('paint')!,
      trim: bySuite.get('trim')!,
    });
  } catch {
    return createProceduralTextures(maxAnisotropy);
  }
}
