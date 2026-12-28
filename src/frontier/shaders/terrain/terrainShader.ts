import * as THREE from 'three';
import { getWorldSssProfile, SSS_GLSL_HELPERS } from '../../../visuals/subsurfaceScattering';

export interface TerrainShaderTextures {
  sandMap: THREE.Texture;
  sandNormal: THREE.Texture;
  rockMap: THREE.Texture;
  rockNormal: THREE.Texture;
  saltMap: THREE.Texture;
  saltNormal: THREE.Texture;
  gravelMap: THREE.Texture;
  gravelNormal: THREE.Texture;
  detailNormal: THREE.Texture;
}

export interface TerrainShaderUniforms {
  uTime: { value: number };
  uLodDebug: { value: number };
  uLodColor: { value: THREE.Color };
}

/**
 * Configures a MeshStandardMaterial via onBeforeCompile so we inherit Three.js r188's
 * full physically based GGX BRDF, PCF shadows, PMREM IBL, FogExp2, and ACESFilmic tone mapping
 * while gaining:
 *  - World-space multi-scale anti-tiling texture blending (zero repetition!)
 *  - True triplanar sandstone/red-rock cliff projection (zero vertical UV stretching!)
 *  - Biome/slope/height/noise driven blending of sand, coarse sand, sandstone, red rock,
 *    gravel, cracked salt crust, dry mud, and scorched industrial dirt
 *  - Subtle close-range wind-rippled desert sand normal detail
 *  - Optional LOD tint visualization for the Developer Debug Panel
 */
export function patchTerrainStandardMaterial(
  mat: THREE.MeshStandardMaterial,
  tex: TerrainShaderTextures,
  lodColorHex = 0xffffff
): TerrainShaderUniforms {
  const uniforms: TerrainShaderUniforms = {
    uTime: { value: 0 },
    uLodDebug: { value: 0 },
    uLodColor: { value: new THREE.Color(lodColorHex) },
  };

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSandMap = { value: tex.sandMap };
    shader.uniforms.uSandNormal = { value: tex.sandNormal };
    shader.uniforms.uRockMap = { value: tex.rockMap };
    shader.uniforms.uRockNormal = { value: tex.rockNormal };
    shader.uniforms.uSaltMap = { value: tex.saltMap };
    shader.uniforms.uSaltNormal = { value: tex.saltNormal };
    shader.uniforms.uGravelMap = { value: tex.gravelMap };
    shader.uniforms.uGravelNormal = { value: tex.gravelNormal };
    shader.uniforms.uDetailNormal = { value: tex.detailNormal };
    shader.uniforms.uLodDebug = uniforms.uLodDebug;
    shader.uniforms.uLodColor = uniforms.uLodColor;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 aBiomeA;
        attribute vec4 aBiomeB;
        varying vec3 vLFWorldPos;
        varying vec3 vLFWorldNormal;
        varying vec4 vLFBiomeA;
        varying vec4 vLFBiomeB;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 lfWp = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          lfWp = instanceMatrix * lfWp;
        #endif
        lfWp = modelMatrix * lfWp;
        vLFWorldPos = lfWp.xyz;
        vLFWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );
        vLFBiomeA = aBiomeA;
        vLFBiomeB = aBiomeB;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uSandMap;
        uniform sampler2D uSandNormal;
        uniform sampler2D uRockMap;
        uniform sampler2D uRockNormal;
        uniform sampler2D uSaltMap;
        uniform sampler2D uSaltNormal;
        uniform sampler2D uGravelMap;
        uniform sampler2D uGravelNormal;
        uniform sampler2D uDetailNormal;
        uniform float uLodDebug;
        uniform vec3 uLodColor;
        varying vec3 vLFWorldPos;
        varying vec3 vLFWorldNormal;
        varying vec4 vLFBiomeA;
        varying vec4 vLFBiomeB;

        float lfHash2( vec2 p ) {
          return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453123 );
        }
        float lfNoise2( vec2 p ) {
          vec2 i = floor( p );
          vec2 f = fract( p );
          f = f * f * ( 3.0 - 2.0 * f );
          float a = lfHash2( i );
          float b = lfHash2( i + vec2( 1.0, 0.0 ) );
          float c = lfHash2( i + vec2( 0.0, 1.0 ) );
          float d = lfHash2( i + vec2( 1.0, 1.0 ) );
          return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
        }
        // Anti-tiled dual-scale rotated planar sample
        vec3 lfSampleDual( sampler2D s, vec2 wp, float sc1, float sc2 ) {
          vec2 uv1 = wp * sc1;
          vec2 uv2 = mat2( 0.80, -0.60, 0.60, 0.80 ) * ( wp * sc2 ) + vec2( 0.37, 0.71 );
          vec3 c1 = texture2D( s, uv1 ).rgb;
          vec3 c2 = texture2D( s, uv2 ).rgb;
          float n = lfNoise2( wp * 0.011 );
          return mix( c1, c2, 0.32 + 0.32 * n );
        }
        // True triplanar sampling for steep cliffs & rock formations
        vec3 lfSampleTriplanar( sampler2D s, vec3 wp, vec3 wn, float sc ) {
          vec3 w = pow( abs( wn ), vec3( 4.0 ) );
          w /= max( w.x + w.y + w.z, 0.0001 );
          vec3 cx = texture2D( s, wp.zy * sc ).rgb;
          vec3 cy = texture2D( s, wp.xz * sc ).rgb;
          vec3 cz = texture2D( s, wp.xy * sc ).rgb;
          return cx * w.x + cy * w.y + cz * w.z;
        }
        ${SSS_GLSL_HELPERS}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 lfWP = vLFWorldPos;
        vec3 lfWN = normalize( vLFWorldNormal );
        float lfSlope = clamp( 1.0 - lfWN.y, 0.0, 1.0 );
        float lfDist = length( cameraPosition - lfWP );
        float lfMacroN = lfNoise2( lfWP.xz * 0.0065 );
        float lfMedN = lfNoise2( lfWP.xz * 0.028 + 13.7 );
        float lfFineFade = 1.0 - smoothstep( 120.0, 950.0, lfDist );

        // Weights: A = (dunes, graveyard, canyon, refinery), B = (salt, roadMask, shoulderMask, riverMask)
        float wDunes = vLFBiomeA.x;
        float wGrave = vLFBiomeA.y;
        float wCanyon = vLFBiomeA.z;
        float wRefin = vLFBiomeA.w;
        float wSalt = vLFBiomeB.x;
        float wShoulder = vLFBiomeB.z;
        float wRiver = vLFBiomeB.w;

        // Multi-scale material layers (convert sRGB samples -> already decoded by Three.js texture)
        vec3 colSand = lfSampleDual( uSandMap, lfWP.xz, 0.055, 0.011 );
        vec3 colCoarseSand = colSand * vec3( 0.87, 0.78, 0.68 ) + ( lfMedN - 0.5 ) * 0.05;
        vec3 colRock = mix(
          lfSampleTriplanar( uRockMap, lfWP, lfWN, 0.042 ),
          lfSampleTriplanar( uRockMap, lfWP, lfWN, 0.012 ),
          0.38
        );
        vec3 colSalt = lfSampleDual( uSaltMap, lfWP.xz, 0.072, 0.019 ) * vec3( 0.86, 0.82, 0.74 );
        vec3 colGravel = lfSampleDual( uGravelMap, lfWP.xz, 0.085, 0.019 );

        // Geological sandstone stratification stripes ONLY on steep rocky walls (not sandy dune faces!)
        float strataFreq = lfWP.y * 0.17 + lfNoise2( lfWP.xz * 0.018 ) * 2.2;
        float strataBand = 0.5 + 0.5 * sin( strataFreq * 3.14159 );
        float strataBand2 = 0.5 + 0.5 * sin( strataFreq * 9.42 + 1.3 );
        vec3 strataTint = mix( vec3( 0.62, 0.39, 0.28 ), vec3( 0.90, 0.70, 0.54 ), strataBand * 0.65 + strataBand2 * 0.35 );
        colRock *= mix( vec3( 1.0 ), strataTint * 1.12, smoothstep( 0.22, 0.48, lfSlope ) );

        // High mountain elevation tinting (weathered dark basalt caps above 95m)
        float highMask = smoothstep( 65.0, 145.0, lfWP.y );
        colRock = mix( colRock, colRock * vec3( 0.72, 0.64, 0.60 ), highMask * 0.48 );

        // Regional surface composition (warm natural sand, avoiding chalky white!)
        vec3 cDune = mix( colSand * vec3( 0.94, 0.88, 0.80 ), colCoarseSand * vec3( 0.88, 0.80, 0.72 ), smoothstep( 0.34, 0.76, lfMacroN ) * 0.62 );
        // Subtle sunlit dune crest warmth & gentle leeward shading
        float crestHighlight = smoothstep( 10.0, 28.0, lfWP.y ) * ( 1.0 - lfSlope );
        cDune *= 0.93 + 0.10 * crestHighlight;
        // Exposed desert bedrock only on very steep dune cuts
        cDune = mix( cDune, colRock * vec3( 0.95, 0.88, 0.80 ), smoothstep( 0.34, 0.54, lfSlope ) * 0.65 );

        // Iron Graveyard: industrial dirt, rust-stained gravel & scorched patches
        float rustPatch = smoothstep( 0.56, 0.85, lfNoise2( lfWP.xz * 0.025 + 4.1 ) );
        vec3 cGrave = mix( colGravel, vec3( 0.34, 0.16, 0.10 ), rustPatch * 0.36 );
        cGrave = mix( cGrave, colCoarseSand * 0.78, smoothstep( 0.35, 0.72, lfMacroN ) * 0.42 );

        // Black Canyon: red sandstone + dusty canyon floor sand
        vec3 cCanyon = mix( colCoarseSand * vec3( 0.88, 0.72, 0.58 ), colRock, 0.52 + lfMedN * 0.24 );

        // Burning Refinery: dark oil-stained industrial dirt + weathered concrete/ash flecks
        float oilStain = smoothstep( 0.58, 0.88, lfNoise2( lfWP.xz * 0.032 - 6.3 ) );
        vec3 cRefin = mix( colGravel * 0.82, vec3( 0.10, 0.09, 0.08 ), oilStain * 0.52 );
        cRefin = mix( cRefin, colSalt * 0.72, smoothstep( 0.62, 0.92, lfMacroN ) * 0.24 );

        vec3 baseCol = cDune * wDunes + cGrave * wGrave + cCanyon * wCanyon + cRefin * wRefin;
        baseCol = mix( baseCol, colSalt, clamp( wSalt * 1.05, 0.0, 1.0 ) );

        // Dry riverbed silt & pale pebble wash
        baseCol = mix( baseCol, mix( colGravel, colSalt * 0.82, 0.38 ), wRiver * 0.65 );

        // Roadside gravel shoulders blend naturally onto terrain
        baseCol = mix( baseCol, colGravel * vec3( 1.05, 0.96, 0.84 ), wShoulder * 0.76 );

        // Steep cliff slope override -> weathered triplanar sandstone rock (prevents striped sand dunes!)
        float cliffBias = wDunes * 0.20;
        float cliffMask = smoothstep( 0.24 + cliffBias + ( lfMedN - 0.5 ) * 0.06, 0.44 + cliffBias, lfSlope );
        baseCol = mix( baseCol, colRock, cliffMask );

        // Subtle macro world-space tone variation to completely eliminate distant tiling
        baseCol *= 0.86 + 0.28 * lfNoise2( lfWP.xz * 0.0021 );
        // Close-range micro speckle contrast
        baseCol *= mix( 1.0, 0.91 + 0.18 * lfNoise2( lfWP.xz * 0.42 ), lfFineFade );

        // Ambient darkening inside crevices/steep gully walls
        float creviceAO = mix( 1.0, 0.74, smoothstep( 0.22, 0.65, lfSlope ) * ( 1.0 - smoothstep( 20.0, 90.0, lfWP.y ) * 0.35 ) );
        baseCol *= creviceAO;

        // Optional LOD debug tint overlay
        baseCol = mix( baseCol, mix( baseCol, uLodColor, 0.55 ), uLodDebug );

        diffuseColor.rgb = baseCol;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float lfRSlope = clamp( 1.0 - normalize( vLFWorldNormal ).y, 0.0, 1.0 );
        float lfRSalt = vLFBiomeB.x;
        float lfRRefin = vLFBiomeA.w;
        float lfRNoise = lfNoise2( vLFWorldPos.xz * 0.032 - 6.3 );
        // Sand ~0.92, rock ~0.88, salt flat crust ~0.68, oil patches ~0.58
        roughnessFactor = mix( 0.92, 0.85, smoothstep( 0.16, 0.42, lfRSlope ) );
        roughnessFactor = mix( roughnessFactor, 0.68, clamp( lfRSalt * 0.95, 0.0, 1.0 ) );
        roughnessFactor = mix( roughnessFactor, 0.58, lfRRefin * smoothstep( 0.60, 0.88, lfRNoise ) * 0.55 );`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        // World-space micro & wind-ripple normal perturbation (camera-distance attenuated)
        vec3 lfNWP = vLFWorldPos;
        float lfNDist = length( cameraPosition - lfNWP );
        float lfNStrength = ( 1.0 - smoothstep( 90.0, 520.0, lfNDist ) ) * 0.32;
        if ( lfNStrength > 0.005 ) {
          vec3 lfN1 = texture2D( uSandNormal, lfNWP.xz * 0.085 ).xyz * 2.0 - 1.0;
          vec3 lfN2 = texture2D( uDetailNormal, lfNWP.xz * 0.34 ).xyz * 2.0 - 1.0;
          vec3 lfNSalt = texture2D( uSaltNormal, lfNWP.xz * 0.11 ).xyz * 2.0 - 1.0;
          vec3 lfNRock = lfSampleTriplanar( uRockNormal, lfNWP, normalize( vLFWorldNormal ), 0.052 ) * 2.0 - 1.0;
          float lfNSlope = clamp( 1.0 - normalize( vLFWorldNormal ).y, 0.0, 1.0 );
          vec3 pert = mix( lfN1, lfNSalt, vLFBiomeB.x * ( 1.0 - smoothstep( 0.12, 0.32, lfNSlope ) ) * 0.8 );
          pert = mix( pert, lfNRock, smoothstep( 0.20, 0.42, lfNSlope ) );
          pert = normalize( pert + lfN2 * 0.45 );
          normal = normalize( normal + vec3( pert.x, pert.y, 0.0 ) * lfNStrength );
        }`
      )
      .replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>
        #if NUM_DIR_LIGHTS > 0
          vec3 lfSssN = normalize( normal );
          vec3 lfSssV = normalize( vViewPosition );
          vec3 lfSssL = normalize( directionalLights[ 0 ].direction );
          float lfSssSlope = clamp( 1.0 - normalize( vLFWorldNormal ).y, 0.0, 1.0 );
          float lfSssThick = clamp( ( 1.0 - smoothstep( 0.28, 0.65, lfSssSlope ) ) * ( 0.35 + 0.65 * clamp( vLFWorldPos.y * 0.03 + 0.5, 0.0, 1.0 ) ), 0.0, 1.0 );
          gl_FragColor.rgb += evalDualLobeSSS(
            lfSssN, lfSssV, lfSssL,
            vec3( ${getWorldSssProfile('frontier').tintRgb.map((c) => c.toFixed(3)).join(', ')} ),
            vec3( ${getWorldSssProfile('frontier').deepTintRgb.map((c) => c.toFixed(3)).join(', ')} ),
            lfSssThick,
            ${getWorldSssProfile('frontier').distortion.toFixed(3)},
            ${getWorldSssProfile('frontier').power.toFixed(3)},
            ${getWorldSssProfile('frontier').wrap.toFixed(3)},
            ${(getWorldSssProfile('frontier').intensity * 0.90).toFixed(3)}
          );
          float lfGlint = evalMicroGlint( vLFWorldPos, normalize( vLFWorldNormal ), normalize( cameraPosition - vLFWorldPos ), normalize( transformDirectionByInverseViewMatrix( lfSssL, viewMatrix ) ), length( cameraPosition - vLFWorldPos ) );
          gl_FragColor.rgb += vec3( 1.0, 0.88, 0.64 ) * ( lfGlint * ${getWorldSssProfile('frontier').glintStrength.toFixed(3)} * ( 1.0 - smoothstep( 0.25, 0.52, lfSssSlope ) ) );
        #endif`
      );
  };

  mat.customProgramCacheKey = () => 'the-last-frontier-terrain-v3-dlsss';
  return uniforms;
}
