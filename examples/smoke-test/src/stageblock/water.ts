import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';

export type WaterMode = 'reflective-pool' | 'open-sea';

export interface WaterOptions {
  mode?: WaterMode;
  waterLevel?: number;
  size?: [number, number] | { radius: number };
  /**
   * Optional custom planar `BufferGeometry` in local XY (`+Z` normal, rotated onto world XZ at `waterLevel`)
   * so multi-channel pools (e.g. cruciform reflecting channels + central basins) share ONE `Reflector` pass.
   * Supports an optional `aEdgeDist` float attribute (meters from coping) for shallow turquoise edge tint & dark meniscus.
   */
  geometry?: THREE.BufferGeometry;
  /** Whether `dispose()` should also dispose a caller-supplied `geometry` (default `false` for custom geometry). */
  disposeGeometry?: boolean;
  /** Shallow turquoise edge transition distance in meters when `aEdgeDist` vertex attribute is present (default `0.85`). */
  edgeWidth?: number;
  /** Dark stone-contact meniscus width in meters when `aEdgeDist` is present (default `0.14`). */
  meniscusWidth?: number;
  /** Meniscus edge darkening factor in `[0, 1]` when `aEdgeDist` is present (default `0.42`). */
  meniscusDarken?: number;
  /** Optional custom uniforms merged into the water shader (e.g. physical aerial mist uniforms from `sky.ts`). */
  fogUniforms?: Record<string, THREE.IUniform<unknown>>;
  /** Optional GLSL declarations injected into the fragment header for custom aerial mist. */
  fogParsFragment?: string;
  /** Optional GLSL snippet replacing `#include <fog_fragment>` so custom aerial mist blends seamlessly with water. */
  fogFragment?: string;
  deepColor?: THREE.ColorRepresentation;
  shallowColor?: THREE.ColorRepresentation;
  roughness?: number;
  waveSpeed?: number;
  waveScale?: number;
  caustics?: boolean;
  shoreFoam?: boolean;
  /** Explicit square reflection texture size in pixels for `reflective-pool` (overrides `reflectionScale`). */
  reflectionTextureSize?: number;
  /** Viewport-relative resolution scale for `reflective-pool` clamped to `[128, 1024]` (default `0.5`; `0.25` when `secondary: true`). */
  reflectionScale?: number;
  /** Marks a secondary puddle/pool: defaults to `0.25x` reflection scale and throttles HERO updates to frame 0 + every 2nd HERO frame. */
  secondary?: boolean;
  /** Optional Three.js layer indices (`1..31`) disabled on the reflector virtual camera so heavy background geometry stays out of puddle passes. */
  reflectionExcludeLayers?: number[];
  /** Optional terrain/seabed object for `open-sea` shoreline depth masking (sampled on a fast 48x48 downward raycast grid). */
  terrain?: THREE.Object3D;
  /** Optional seabed elevation sampler `(worldX, worldZ) => terrainY` for `open-sea` shoreline depth masking. */
  depthSampler?: (x: number, z: number) => number;
  /** Maximum shoreline water depth in meters for `open-sea` lacy shore foam (default `1.2`). */
  foamDepth?: number;
  /** Optional sun direction vector (e.g. rig.sunDirection) for coupled specular glints. */
  sunDirection?: THREE.Vector3;
  /** Optional sun color for specular highlights. */
  sunColor?: THREE.ColorRepresentation;
  /** Optional sky horizon color for open-sea reflections. */
  skyHorizonColor?: THREE.ColorRepresentation;
  /** Optional sky zenith color for open-sea reflections. */
  skyTopColor?: THREE.ColorRepresentation;
  /** Surface opacity (default 0.96). */
  opacity?: number;
}

export interface WaterHandle {
  mesh: THREE.Mesh;
  update(dt: number, elapsed: number): void;
  dispose(): void;
}

function createSubdividedDiscGeometry(
  radius: number,
  rings = 36,
  segments = 64,
): THREE.BufferGeometry {
  const positions: number[] = [0, 0, 0];
  const normals: number[] = [0, 0, 1];
  const uvs: number[] = [0.5, 0.5];
  const indices: number[] = [];

  for (let r = 1; r <= rings; r++) {
    const frac = r / rings;
    const rad = radius * frac;
    for (let s = 0; s < segments; s++) {
      const theta = (s / segments) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      positions.push(cosT * rad, sinT * rad, 0);
      normals.push(0, 0, 1);
      uvs.push(0.5 + 0.5 * frac * cosT, 0.5 + 0.5 * frac * sinT);
    }
  }

  // Center fan
  for (let s = 0; s < segments; s++) {
    const next = (s + 1) % segments;
    indices.push(0, 1 + s, 1 + next);
  }

  // Concentric rings
  for (let r = 1; r < rings; r++) {
    const rowStart = 1 + (r - 1) * segments;
    const nextRowStart = 1 + r * segments;
    for (let s = 0; s < segments; s++) {
      const next = (s + 1) % segments;
      const a = rowStart + s;
      const b = rowStart + next;
      const c = nextRowStart + s;
      const d = nextRowStart + next;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

const SHARED_WATER_HELPERS = /* glsl */ `
float scWaterSanitize( float x ) {
  bool bad = !( x >= 0.0 || x < 0.0 ) || !( x > -65000.0 && x < 65000.0 );
  return bad ? 0.0 : clamp( x, 0.0, 20.0 );
}

float scWaterHash21( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}

float scWaterNoise2( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  float a = scWaterHash21( i );
  float b = scWaterHash21( i + vec2( 1.0, 0.0 ) );
  float c = scWaterHash21( i + vec2( 0.0, 1.0 ) );
  float d = scWaterHash21( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
}

float scWaterFbm2( vec2 p ) {
  mat2 rot = mat2( 0.80, -0.60, 0.60, 0.80 );
  float v = 0.0;
  float a = 0.5;
  v += a * scWaterNoise2( p ); p = rot * p * 2.03 + vec2( 13.7, 29.1 ); a *= 0.5;
  v += a * scWaterNoise2( p ); p = rot * p * 2.01 + vec2( 5.3, 17.9 ); a *= 0.5;
  v += a * scWaterNoise2( p );
  return v / 0.875;
}

float scLacyFoam( vec2 p, float t ) {
  vec2 q = vec2(
    scWaterFbm2( p * 0.55 + vec2( t * 0.12, -t * 0.09 ) ),
    scWaterFbm2( p * 0.55 + vec2( -t * 0.10, t * 0.14 ) + vec2( 7.2, 11.4 ) )
  );
  float n1 = scWaterFbm2( p * 1.15 + ( q - 0.5 ) * 1.65 + vec2( t * 0.16, t * 0.08 ) );
  float n2 = scWaterFbm2( p * 2.45 - ( q - 0.5 ) * 1.25 - vec2( t * 0.21, -t * 0.15 ) );
  return smoothstep( 0.42, 0.76, n1 * 0.65 + n2 * 0.35 );
}

// Organic domain-warped cellular caustics (no axis-aligned weave in top-down views)
float scWaterCausticPattern( vec2 p, float t ) {
  mat2 rot1 = mat2( 0.80, -0.60, 0.60, 0.80 );
  mat2 rot2 = mat2( -0.36, -0.93, 0.93, -0.36 );

  vec2 warp = vec2(
    scWaterNoise2( p * 0.65 + vec2( t * 0.14, -t * 0.11 ) ),
    scWaterNoise2( rot1 * p * 0.72 + vec2( -t * 0.12, t * 0.16 ) + vec2( 7.3, 13.1 ) )
  ) - 0.5;

  vec2 q1 = rot1 * ( p * 0.85 + warp * 1.15 ) + vec2( t * 0.19, -t * 0.13 );
  vec2 q2 = rot2 * ( p * 1.28 - warp * 0.95 ) + vec2( -t * 0.16, t * 0.21 );

  float n1 = scWaterNoise2( q1 );
  float n2 = scWaterNoise2( q2 + vec2( 19.7, 5.4 ) );
  float ridge1 = 1.0 - abs( n1 * 2.0 - 1.0 );
  float ridge2 = 1.0 - abs( n2 * 2.0 - 1.0 );
  float cell = ridge1 * ridge2;
  return pow( clamp( cell, 0.0001, 1.0 ), 3.2 );
}

// De-correlated multi-directional capillary ripples with irrational frequency/angle ratios
vec2 scRippleGrad( vec2 p, float t, float scale ) {
  vec2 g = vec2( 0.0 );
  float s = max( scale, 0.05 );

  // Subtle low-frequency phase warp breaks up any periodic diagonal banding
  float warp = ( scWaterNoise2( p * ( 0.35 * s ) + vec2( t * 0.08, -t * 0.06 ) ) - 0.5 ) * 2.4;

  vec2 d1 = vec2( 0.934, 0.357 );
  float ph1 = dot( p, d1 ) * ( 1.93 * s ) + t * 1.07 + warp;
  g += d1 * cos( ph1 ) * 0.014;

  vec2 d2 = vec2( -0.241, 0.970 );
  float ph2 = dot( p, d2 ) * ( 3.17 * s ) - t * 1.38 + warp * 0.8;
  g += d2 * cos( ph2 ) * 0.010;

  vec2 d3 = vec2( 0.618, -0.786 );
  float ph3 = dot( p, d3 ) * ( 5.41 * s ) + t * 1.79 - warp * 0.6;
  g += d3 * cos( ph3 ) * 0.0065;

  vec2 d4 = vec2( -0.874, -0.486 );
  float ph4 = dot( p, d4 ) * ( 8.73 * s ) - t * 2.17 + warp * 0.5;
  g += d4 * cos( ph4 ) * 0.004;

  vec2 d5 = vec2( 0.129, 0.992 );
  float ph5 = dot( p, d5 ) * ( 13.1 * s ) + t * 2.63;
  g += d5 * cos( ph5 ) * 0.0025;

  return g;
}
`;

function createReflectivePool(
  opts: WaterOptions,
  geometry: THREE.BufferGeometry,
  halfSize: [number, number],
  isCircle: boolean,
  ownsGeometry: boolean,
): WaterHandle {
  const waterLevel = opts.waterLevel ?? 0;
  const deepColor = new THREE.Color(opts.deepColor ?? '#0a2533');
  const shallowColor = new THREE.Color(opts.shallowColor ?? '#1b5c63');
  const roughness = THREE.MathUtils.clamp(opts.roughness ?? 0.08, 0.02, 0.85);
  const waveSpeed = opts.waveSpeed ?? 0.7;
  const waveScale = opts.waveScale ?? 1.0;
  const caustics = opts.caustics ?? false;
  const shoreFoam = opts.shoreFoam ?? false;
  const hasEdgeDist = Boolean(geometry.getAttribute('aEdgeDist'));
  const edgeWidth = Math.max(opts.edgeWidth ?? 0.85, 0.05);
  const meniscusWidth = Math.max(opts.meniscusWidth ?? 0.14, 0.005);
  const meniscusDarken = THREE.MathUtils.clamp(opts.meniscusDarken ?? 0.42, 0, 0.9);
  const isSecondary = opts.secondary ?? false;
  const hasExplicitTexSize = opts.reflectionTextureSize !== undefined;
  const reflectionScale = THREE.MathUtils.clamp(
    opts.reflectionScale ?? (isSecondary ? 0.25 : 0.5),
    0.1,
    1.0,
  );
  const initialBaseW =
    typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1024;
  const initialBaseH =
    typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 1024;
  const texWidth = hasExplicitTexSize
    ? Math.max(128, Math.round(opts.reflectionTextureSize!))
    : THREE.MathUtils.clamp(Math.round(initialBaseW * reflectionScale), 128, 1024);
  const texHeight = hasExplicitTexSize
    ? Math.max(128, Math.round(opts.reflectionTextureSize!))
    : THREE.MathUtils.clamp(Math.round(initialBaseH * reflectionScale), 128, 1024);
  const excludeLayers = (opts.reflectionExcludeLayers ?? []).filter(
    (layer) => Number.isInteger(layer) && layer >= 1 && layer <= 31,
  );
  const sunDir = (opts.sunDirection ?? new THREE.Vector3(0.5, 0.45, 0.7)).clone().normalize();
  const sunColor = new THREE.Color(opts.sunColor ?? '#fff4e0');
  const opacity = THREE.MathUtils.clamp(opts.opacity ?? 0.96, 0.1, 1.0);

  const fogParsFrag = opts.fogParsFragment ?? '';
  const fogFragReplacement = opts.fogFragment ?? '#include <fog_fragment>';

  const reflectorShader = {
    name: 'StageblockReflectivePoolShader',
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        color: { value: null },
        tDiffuse: { value: null },
        textureMatrix: { value: null },
        uTime: { value: 0 },
        uDeepColor: { value: deepColor },
        uShallowColor: { value: shallowColor },
        uSunDir: { value: sunDir },
        uSunColor: { value: sunColor },
        uWaveSpeed: { value: waveSpeed },
        uWaveScale: { value: waveScale },
        uRoughness: { value: roughness },
        uCaustics: { value: caustics ? 1.0 : 0.0 },
        uShoreFoam: { value: shoreFoam ? 1.0 : 0.0 },
        uHalfSize: { value: new THREE.Vector2(Math.max(halfSize[0], 0.1), Math.max(halfSize[1], 0.1)) },
        uIsCircle: { value: isCircle ? 1.0 : 0.0 },
        uEdgeWidth: { value: edgeWidth },
        uMeniscusWidth: { value: meniscusWidth },
        uMeniscusDarken: { value: meniscusDarken },
        uOpacity: { value: opacity },
      },
    ]),
    vertexShader: /* glsl */ `
      ${hasEdgeDist ? 'attribute float aEdgeDist; varying float vEdgeDist;' : ''}
      uniform mat4 textureMatrix;
      varying vec4 vReflectUv;
      varying vec3 vWorldPos;
      varying vec2 vLocalPos;

      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>

      void main() {
        ${hasEdgeDist ? 'vEdgeDist = aEdgeDist;' : ''}
        vLocalPos = position.xy;
        vReflectUv = textureMatrix * vec4( position, 1.0 );
        vec4 worldPosition = modelMatrix * vec4( position, 1.0 );
        vWorldPos = worldPosition.xyz;
        vec4 mvPosition = viewMatrix * worldPosition;
        gl_Position = projectionMatrix * mvPosition;

        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      ${hasEdgeDist ? 'varying float vEdgeDist;' : ''}
      uniform sampler2D tDiffuse;
      uniform vec3 color;
      uniform float uTime;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uWaveSpeed;
      uniform float uWaveScale;
      uniform float uRoughness;
      uniform float uCaustics;
      uniform float uShoreFoam;
      uniform vec2 uHalfSize;
      uniform float uIsCircle;
      uniform float uEdgeWidth;
      uniform float uMeniscusWidth;
      uniform float uMeniscusDarken;
      uniform float uOpacity;

      varying vec4 vReflectUv;
      varying vec3 vWorldPos;
      varying vec2 vLocalPos;

      #include <common>
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      ${fogParsFrag}

      ${SHARED_WATER_HELPERS}

      void main() {
        #include <logdepthbuf_fragment>

        float t = uTime * uWaveSpeed;
        vec2 grad = scRippleGrad( vWorldPos.xz, t, uWaveScale );
        float rippleAmp = 0.65 + uRoughness * 1.4;
        vec3 N = normalize( vec3( -grad.x * rippleAmp, 1.0, -grad.y * rippleAmp ) );

        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = max( length( toCam ), 0.0001 );
        vec3 V = toCam / camDist;

        // Perspective-safe, clamped planar reflection UV with grazing-weighted ripple perturbation
        // (keeps top-down / steep views crisp and organic without weave distortion)
        float safeW = max( abs( vReflectUv.w ), 0.0001 );
        vec2 baseUv = vReflectUv.xy / safeW;
        float distAtten = clamp( 1.0 / ( 1.0 + camDist * 0.02 ), 0.2, 1.0 );
        float steepDamp = mix( 1.0, 0.25, smoothstep( 0.45, 0.95, clamp( V.y, 0.0, 1.0 ) ) );
        vec2 distort = N.xz * ( 0.065 + uRoughness * 0.05 ) * distAtten * steepDamp;
        vec2 reflUv = clamp( baseUv + distort, vec2( 0.002 ), vec2( 0.998 ) );

        vec3 reflRaw = texture2D( tDiffuse, reflUv ).rgb;
        vec3 reflColor = vec3(
          scWaterSanitize( reflRaw.r ),
          scWaterSanitize( reflRaw.g ),
          scWaterSanitize( reflRaw.b )
        );

        // Edge proximity for shallow turquoise tint, dark stone-contact meniscus, & optional shore foam
        ${
          hasEdgeDist
            ? `float edgeNorm = 1.0 - smoothstep( 0.0, uEdgeWidth, max( vEdgeDist, 0.0 ) );
        float shallowFactor = edgeNorm;
        float meniscusMask = 1.0 - smoothstep( 0.0, uMeniscusWidth, max( vEdgeDist, 0.0 ) );`
            : `float edgeNorm = uIsCircle > 0.5
          ? clamp( length( vLocalPos ) / max( uHalfSize.x, 0.1 ), 0.0, 1.0 )
          : max( abs( vLocalPos.x ) / max( uHalfSize.x, 0.1 ), abs( vLocalPos.y ) / max( uHalfSize.y, 0.1 ) );
        float shallowFactor = smoothstep( 0.55, 1.0, edgeNorm );
        float meniscusMask = 0.0;`
        }

        vec3 waterBody = mix( uDeepColor, uShallowColor, shallowFactor * 0.7 + 0.15 );

        if ( uCaustics > 0.5 ) {
          float cPat = scWaterCausticPattern( vWorldPos.xz * uWaveScale, t );
          waterBody += uShallowColor * cPat * ( 0.14 + 0.22 * shallowFactor );
        }

        // Physical Schlick Fresnel attenuated by micro-roughness
        float ndotv = clamp( dot( N, V ), 0.0001, 1.0 );
        float fresnel = mix( 0.04, 0.92, pow( clamp( 1.0 - ndotv, 0.0001, 1.0 ), 5.0 ) );
        fresnel *= ( 1.0 - uRoughness * 0.55 );

        vec3 col = mix( waterBody, reflColor * color, fresnel );
        if ( meniscusMask > 0.001 ) {
          col *= ( 1.0 - meniscusMask * uMeniscusDarken );
        }

        // Coupled crisp sun specular highlight
        vec3 L = normalize( uSunDir );
        vec3 H = normalize( L + V );
        float ndoth = clamp( dot( N, H ), 0.0001, 1.0 );
        float specExp = mix( 320.0, 24.0, uRoughness );
        float specStrength = mix( 1.8, 0.25, uRoughness );
        float sunSpec = pow( ndoth, specExp ) * specStrength * step( 0.0, L.y );
        col += uSunColor * sunSpec;

        if ( uShoreFoam > 0.5 ) {
          float foamNoise = 0.5 + 0.5 * sin( vWorldPos.x * 4.5 + t * 1.4 ) * cos( vWorldPos.z * 4.2 - t * 1.1 );
          float foamMask = smoothstep( 0.90, 0.995, edgeNorm + foamNoise * 0.035 );
          col = mix( col, vec3( 0.86, 0.91, 0.94 ), foamMask * 0.55 );
        }

        gl_FragColor = vec4( max( col, vec3( 0.0 ) ), uOpacity );

        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        ${fogFragReplacement}
      }
    `,
  };

  const reflector = new Reflector(geometry, {
    color: 0xffffff,
    textureWidth: texWidth,
    textureHeight: texHeight,
    clipBias: 0.003,
    shader: reflectorShader,
    multisample: 0,
  });

  const mat = reflector.material as THREE.ShaderMaterial;
  // Attach live reference to custom fogUniforms AFTER Reflector clones shader uniforms
  if (opts.fogUniforms) {
    for (const [k, u] of Object.entries(opts.fogUniforms)) {
      mat.uniforms[k] = u;
    }
  }
  mat.fog = true;
  mat.transparent = opacity < 0.999;
  mat.depthWrite = true;

  // Skip planar reflection pass during ?lens=sheet / overrideMaterial (GTAO / clay) / ortho cameras.
  // In secondary mode, render first HERO frame and every 2nd HERO frame thereafter at 0.25x scale.
  const rawOnBeforeRender = reflector.onBeforeRender;
  const tmpCanvasSize = new THREE.Vector2();
  let curRtW = texWidth;
  let curRtH = texHeight;
  let heroFrameCounter = 0;
  let hasRenderedOnce = false;

  reflector.onBeforeRender = function (
    this: THREE.Object3D,
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    geom: THREE.BufferGeometry,
    material: THREE.Material,
    group: THREE.Group,
  ) {
    if (
      scene.userData.__stageblockSheetPass === true ||
      scene.overrideMaterial !== null ||
      !(camera as THREE.PerspectiveCamera).isPerspectiveCamera
    ) {
      return;
    }

    if (isSecondary) {
      const shouldRender = !hasRenderedOnce || heroFrameCounter % 2 === 0;
      heroFrameCounter++;
      if (!shouldRender) return;
    }

    if (!hasExplicitTexSize) {
      renderer.getSize(tmpCanvasSize);
      const targetW = THREE.MathUtils.clamp(Math.round(tmpCanvasSize.x * reflectionScale), 128, 1024);
      const targetH = THREE.MathUtils.clamp(Math.round(tmpCanvasSize.y * reflectionScale), 128, 1024);
      if (Math.abs(targetW - curRtW) > 16 || Math.abs(targetH - curRtH) > 16) {
        curRtW = targetW;
        curRtH = targetH;
        reflector.getRenderTarget().setSize(curRtW, curRtH);
      }
    }

    const prevCamMask = camera.layers.mask;
    for (let i = 0; i < excludeLayers.length; i++) {
      camera.layers.disable(excludeLayers[i]);
    }
    try {
      const reflCompat = reflector as Reflector & {
        camera?: THREE.PerspectiveCamera;
        getReflectionCamera?: (cam?: THREE.Camera) => THREE.PerspectiveCamera;
      };
      const virtualCam =
        typeof reflCompat.getReflectionCamera === 'function'
          ? reflCompat.getReflectionCamera(camera)
          : reflCompat.camera;
      if (virtualCam) {
        virtualCam.layers.mask = camera.layers.mask;
        for (let i = 0; i < excludeLayers.length; i++) {
          virtualCam.layers.disable(excludeLayers[i]);
        }
      }

      rawOnBeforeRender.call(this, renderer, scene, camera, geom, material, group);
    } finally {
      camera.layers.mask = prevCamMask;
    }
    hasRenderedOnce = true;
  };

  reflector.rotation.x = -Math.PI / 2;
  reflector.position.y = waterLevel;
  reflector.name = 'stageblock_reflective_pool';
  reflector.frustumCulled = true;
  reflector.receiveShadow = false;
  reflector.castShadow = false;
  reflector.userData.stageblock = {
    role: 'water',
    allowFloat: true,
    allowOverlap: true,
  };

  let simTime = 0;

  return {
    mesh: reflector,
    update(dt: number, elapsed: number) {
      simTime = elapsed > 0 ? elapsed : simTime + dt;
      mat.uniforms.uTime.value = simTime;
    },
    dispose() {
      if (ownsGeometry) {
        geometry.dispose();
      }
      reflector.dispose();
    },
  };
}

const TERRAIN_DEPTH_GRID_RES = 48;
const DEEP_WATER_SENTINEL = 20.0;

function populateOpenSeaDepthAttribute(
  geometry: THREE.BufferGeometry,
  halfSize: [number, number],
  waterLevel: number,
  foamDepth: number,
  opts: WaterOptions,
): boolean {
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const count = pos.count;
  const depths = new Float32Array(count);

  if (opts.depthSampler) {
    const sample = opts.depthSampler;
    for (let i = 0; i < count; i++) {
      // Geometry lies in local XY and is rotated -PI/2 around X -> world (x, waterLevel, -y)
      const wx = pos.getX(i);
      const wz = -pos.getY(i);
      const terrainY = sample(wx, wz);
      depths[i] = Number.isFinite(terrainY) ? waterLevel - terrainY : DEEP_WATER_SENTINEL;
    }
    geometry.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
    return true;
  }

  if (opts.terrain) {
    const terrain = opts.terrain;
    terrain.updateMatrixWorld(true);
    const terrainBox = new THREE.Box3().setFromObject(terrain);

    const halfW = Math.max(halfSize[0], 0.5);
    const halfD = Math.max(halfSize[1], 0.5);
    const margin = Math.max(foamDepth * 2.0, 4.0);

    let minX = -halfW;
    let maxX = halfW;
    let minZ = -halfD;
    let maxZ = halfD;
    let rayStartY = waterLevel + 200;

    if (!terrainBox.isEmpty()) {
      minX = Math.max(-halfW, terrainBox.min.x - margin);
      maxX = Math.min(halfW, terrainBox.max.x + margin);
      minZ = Math.max(-halfD, terrainBox.min.z - margin);
      maxZ = Math.min(halfD, terrainBox.max.z + margin);
      rayStartY = Math.max(waterLevel + 50, terrainBox.max.y + 50);
    }

    if (minX >= maxX || minZ >= maxZ) {
      depths.fill(DEEP_WATER_SENTINEL);
      geometry.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
      return true;
    }

    const gridN = TERRAIN_DEPTH_GRID_RES;
    const grid = new Float32Array(gridN * gridN);
    const raycaster = new THREE.Raycaster();
    const rayOrigin = new THREE.Vector3();
    const rayDir = new THREE.Vector3(0, -1, 0);
    const spanX = maxX - minX;
    const spanZ = maxZ - minZ;

    for (let iz = 0; iz < gridN; iz++) {
      const gz = minZ + (iz / (gridN - 1)) * spanZ;
      for (let ix = 0; ix < gridN; ix++) {
        const gx = minX + (ix / (gridN - 1)) * spanX;
        rayOrigin.set(gx, rayStartY, gz);
        raycaster.set(rayOrigin, rayDir);
        const hits = raycaster.intersectObject(terrain, true);
        grid[iz * gridN + ix] = hits.length > 0 ? waterLevel - hits[0].point.y : DEEP_WATER_SENTINEL;
      }
    }

    const invSpanX = (gridN - 1) / Math.max(spanX, 1e-4);
    const invSpanZ = (gridN - 1) / Math.max(spanZ, 1e-4);
    const maxIdx = gridN - 1;

    for (let i = 0; i < count; i++) {
      const wx = pos.getX(i);
      const wz = -pos.getY(i);
      if (wx < minX || wx > maxX || wz < minZ || wz > maxZ) {
        depths[i] = DEEP_WATER_SENTINEL;
        continue;
      }
      const fx = THREE.MathUtils.clamp((wx - minX) * invSpanX, 0, maxIdx);
      const fz = THREE.MathUtils.clamp((wz - minZ) * invSpanZ, 0, maxIdx);
      const x0 = Math.min(Math.floor(fx), maxIdx - 1);
      const z0 = Math.min(Math.floor(fz), maxIdx - 1);
      const tx = fx - x0;
      const tz = fz - z0;

      const d00 = grid[z0 * gridN + x0];
      const d10 = grid[z0 * gridN + (x0 + 1)];
      const d01 = grid[(z0 + 1) * gridN + x0];
      const d11 = grid[(z0 + 1) * gridN + (x0 + 1)];
      const dx0 = d00 + (d10 - d00) * tx;
      const dx1 = d01 + (d11 - d01) * tx;
      depths[i] = dx0 + (dx1 - dx0) * tz;
    }

    geometry.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
    return true;
  }

  depths.fill(-1.0);
  geometry.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
  return false;
}

function createOpenSea(
  opts: WaterOptions,
  geometry: THREE.BufferGeometry,
  halfSize: [number, number],
  isCircle: boolean,
  ownsGeometry: boolean,
): WaterHandle {
  const waterLevel = opts.waterLevel ?? 0;
  const deepColor = new THREE.Color(opts.deepColor ?? '#072035');
  const shallowColor = new THREE.Color(opts.shallowColor ?? '#15616d');
  const roughness = THREE.MathUtils.clamp(opts.roughness ?? 0.14, 0.03, 0.85);
  const waveSpeed = opts.waveSpeed ?? 1.0;
  const waveScale = opts.waveScale ?? 1.0;
  const caustics = opts.caustics ?? false;
  const shoreFoam = opts.shoreFoam ?? true;
  const foamDepth = Math.max(opts.foamDepth ?? 1.2, 0.05);
  const hasDepth = populateOpenSeaDepthAttribute(geometry, halfSize, waterLevel, foamDepth, opts);
  const sunDir = (opts.sunDirection ?? new THREE.Vector3(0.5, 0.45, 0.7)).clone().normalize();
  const sunColor = new THREE.Color(opts.sunColor ?? '#fff4e0');
  const skyHorizonColor = new THREE.Color(opts.skyHorizonColor ?? '#b7cde0');
  const skyTopColor = new THREE.Color(opts.skyTopColor ?? '#2f5b8c');
  const opacity = THREE.MathUtils.clamp(opts.opacity ?? 0.98, 0.1, 1.0);

  const fogParsFrag = opts.fogParsFragment ?? '';
  const fogFragReplacement = opts.fogFragment ?? '#include <fog_fragment>';

  const uniforms: Record<string, THREE.IUniform<unknown>> = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uTime: { value: 0 },
      uDeepColor: { value: deepColor },
      uShallowColor: { value: shallowColor },
      uSunDir: { value: sunDir },
      uSunColor: { value: sunColor },
      uSkyHorizonColor: { value: skyHorizonColor },
      uSkyTopColor: { value: skyTopColor },
      uWaveSpeed: { value: waveSpeed },
      uWaveScale: { value: waveScale },
      uRoughness: { value: roughness },
      uCaustics: { value: caustics ? 1.0 : 0.0 },
      uShoreFoam: { value: shoreFoam ? 1.0 : 0.0 },
      uFoamDepth: { value: foamDepth },
      uHasDepth: { value: hasDepth ? 1.0 : 0.0 },
      uHalfSize: { value: new THREE.Vector2(Math.max(halfSize[0], 0.1), Math.max(halfSize[1], 0.1)) },
      uIsCircle: { value: isCircle ? 1.0 : 0.0 },
      uOpacity: { value: opacity },
    },
  ]);
  if (opts.fogUniforms) {
    for (const [k, u] of Object.entries(opts.fogUniforms)) {
      uniforms[k] = u;
    }
  }

  const material = new THREE.ShaderMaterial({
    name: 'StageblockOpenSeaShader',
    fog: true,
    toneMapped: false,
    transparent: opacity < 0.999,
    depthWrite: true,
    uniforms,
    vertexShader: /* glsl */ `
      attribute float aDepth;

      uniform float uTime;
      uniform float uWaveSpeed;
      uniform float uWaveScale;
      uniform float uHasDepth;

      varying vec3 vWorldPos;
      varying vec3 vWaveNormal;
      varying float vCrest;
      varying vec2 vLocalPos;
      varying float vDepth;

      #include <common>
      #include <fog_pars_vertex>
      #include <logdepthbuf_pars_vertex>

      void main() {
        vLocalPos = position.xy;
        vDepth = aDepth;
        vec4 worldPos = modelMatrix * vec4( position, 1.0 );

        float t = uTime * uWaveSpeed;
        float k = max( uWaveScale, 0.1 ) * 0.22;

        // 4 layered Gerstner-inspired wave trains with analytical partial derivatives
        vec2 p = worldPos.xz;
        float h = 0.0;
        vec2 dh = vec2( 0.0 );

        vec2 d1 = normalize( vec2( 0.85, 0.52 ) );
        float ph1 = dot( p, d1 ) * ( 1.0 * k ) + t * 1.1;
        h += sin( ph1 ) * 0.24;
        dh += d1 * cos( ph1 ) * ( 0.24 * k );

        vec2 d2 = normalize( vec2( -0.45, 0.89 ) );
        float ph2 = dot( p, d2 ) * ( 1.65 * k ) - t * 1.35;
        h += sin( ph2 ) * 0.14;
        dh += d2 * cos( ph2 ) * ( 0.14 * 1.65 * k );

        vec2 d3 = normalize( vec2( 0.28, -0.96 ) );
        float ph3 = dot( p, d3 ) * ( 2.8 * k ) + t * 1.75;
        h += sin( ph3 ) * 0.07;
        dh += d3 * cos( ph3 ) * ( 0.07 * 2.8 * k );

        vec2 d4 = normalize( vec2( -0.93, -0.36 ) );
        float ph4 = dot( p, d4 ) * ( 4.3 * k ) - t * 2.1;
        h += sin( ph4 ) * 0.035;
        dh += d4 * cos( ph4 ) * ( 0.035 * 4.3 * k );

        // Gently damp swell amplitude right at the shoreline when real terrain depth is known
        float shoreDamp = uHasDepth > 0.5 ? mix( 0.18, 1.0, smoothstep( 0.0, 2.5, aDepth ) ) : 1.0;
        h *= shoreDamp;
        dh *= shoreDamp;

        worldPos.y += h;
        vWorldPos = worldPos.xyz;
        vWaveNormal = normalize( vec3( -dh.x, 1.0, -dh.y ) );
        vCrest = clamp( ( h + 0.15 ) / 0.65, 0.0, 1.0 );

        vec4 mvPosition = viewMatrix * worldPos;
        gl_Position = projectionMatrix * mvPosition;

        #include <logdepthbuf_vertex>
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyHorizonColor;
      uniform vec3 uSkyTopColor;
      uniform float uWaveSpeed;
      uniform float uWaveScale;
      uniform float uRoughness;
      uniform float uCaustics;
      uniform float uShoreFoam;
      uniform float uFoamDepth;
      uniform float uHasDepth;
      uniform vec2 uHalfSize;
      uniform float uIsCircle;
      uniform float uOpacity;

      varying vec3 vWorldPos;
      varying vec3 vWaveNormal;
      varying float vCrest;
      varying vec2 vLocalPos;
      varying float vDepth;

      #include <common>
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      ${fogParsFrag}

      ${SHARED_WATER_HELPERS}

      void main() {
        #include <logdepthbuf_fragment>

        float t = uTime * uWaveSpeed;
        vec2 microGrad = scRippleGrad( vWorldPos.xz, t, uWaveScale * 1.35 );
        vec3 baseN = normalize( vWaveNormal );
        vec3 N = normalize( vec3( baseN.x - microGrad.x * 1.6, max( baseN.y, 0.15 ), baseN.z - microGrad.y * 1.6 ) );

        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = max( length( toCam ), 0.0001 );
        vec3 V = toCam / camDist;
        vec3 L = normalize( uSunDir );

        // Analytical sky reflection with sun scatter
        vec3 R = reflect( -V, N );
        float skyT = pow( clamp( max( R.y, 0.0 ), 0.0001, 1.0 ), 0.55 );
        vec3 skyRefl = mix( uSkyHorizonColor, uSkyTopColor, skyT );
        float reflSun = pow( clamp( max( dot( R, L ), 0.0 ), 0.0001, 1.0 ), 24.0 );
        skyRefl += uSunColor * reflSun * 0.45;

        // Subsurface crest glow + real shallow-water tint near coastline
        float sss = pow( clamp( max( dot( V, -L + N * 0.45 ), 0.0 ), 0.0001, 1.0 ), 3.0 ) * vCrest;
        float shallowMix = uHasDepth > 0.5
          ? ( 1.0 - smoothstep( 0.0, uFoamDepth * 2.8, max( vDepth, 0.0 ) ) ) * 0.55
          : 0.0;
        vec3 waterBody = mix( uDeepColor, uShallowColor, clamp( vCrest * 0.45 + sss * 0.75 + shallowMix, 0.0, 1.0 ) );

        if ( uCaustics > 0.5 ) {
          float cPat = scWaterCausticPattern( vWorldPos.xz * uWaveScale * 0.65, t );
          waterBody += uShallowColor * cPat * ( 0.14 + 0.20 * shallowMix );
        }

        // Physical Fresnel
        float ndotv = clamp( dot( N, V ), 0.0001, 1.0 );
        float fresnel = mix( 0.03, 0.92, pow( clamp( 1.0 - ndotv, 0.0001, 1.0 ), 5.0 ) );
        fresnel *= ( 1.0 - uRoughness * 0.45 );

        vec3 col = mix( waterBody, skyRefl, fresnel );

        // Coupled sun glitter path
        vec3 H = normalize( L + V );
        float ndoth = clamp( dot( N, H ), 0.0001, 1.0 );
        float specExp = mix( 260.0, 22.0, uRoughness );
        float specStrength = mix( 2.2, 0.35, uRoughness );
        float sunSpec = pow( ndoth, specExp ) * specStrength * step( 0.0, L.y );
        col += uSunColor * sunSpec;

        if ( uShoreFoam > 0.5 ) {
          float lace = scLacyFoam( vWorldPos.xz * ( 0.85 * max( uWaveScale, 0.25 ) ), t );
          float shoreMask = 0.0;

          if ( uHasDepth > 0.5 ) {
            // Domain-warped lacy foam strictly masked to shallow shoreline depth 0 <= vDepth <= uFoamDepth
            float inShallow = smoothstep( -0.04, 0.02, vDepth ) * ( 1.0 - smoothstep( uFoamDepth * 0.15, uFoamDepth, vDepth ) );
            float contactLine = smoothstep( -0.02, 0.01, vDepth ) * ( 1.0 - smoothstep( 0.04, uFoamDepth * 0.28, vDepth ) );
            float surfPulse = 0.5 + 0.5 * sin( vDepth * ( 9.0 / max( uFoamDepth, 0.2 ) ) - t * 2.1 + lace * 2.8 );
            float lacySurf = inShallow * smoothstep( 0.36, 0.78, lace * 0.72 + surfPulse * 0.38 );
            shoreMask = clamp( max( contactLine * ( 0.55 + 0.45 * lace ), lacySurf * 0.82 ), 0.0, 0.9 );
          } else {
            // Smooth edge-only shoreline ribbon when no terrain/depthSampler is provided
            float edgeNorm = uIsCircle > 0.5
              ? clamp( length( vLocalPos ) / max( uHalfSize.x, 0.1 ), 0.0, 1.0 )
              : max( abs( vLocalPos.x ) / max( uHalfSize.x, 0.1 ), abs( vLocalPos.y ) / max( uHalfSize.y, 0.1 ) );
            float edgeBand = smoothstep( 0.92, 0.995, edgeNorm + ( lace - 0.5 ) * 0.04 );
            shoreMask = edgeBand * ( 0.35 + 0.65 * lace ) * 0.65;
          }

          // Subtle steep-crest whitecap wisps strictly at extreme wave crests (vCrest > 0.88)
          float crestWisps = smoothstep( 0.88, 0.99, vCrest ) * smoothstep( 0.52, 0.85, lace ) * 0.30;
          float foamMask = clamp( max( shoreMask, crestWisps ), 0.0, 0.9 );
          col = mix( col, vec3( 0.86, 0.91, 0.95 ), foamMask );
        }

        gl_FragColor = vec4( max( col, vec3( 0.0 ) ), uOpacity );

        ${fogFragReplacement}
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = waterLevel;
  mesh.name = 'stageblock_open_sea';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.stageblock = {
    role: 'water',
    allowFloat: true,
    allowOverlap: true,
  };

  let simTime = 0;

  return {
    mesh,
    update(dt: number, elapsed: number) {
      simTime = elapsed > 0 ? elapsed : simTime + dt;
      material.uniforms.uTime.value = simTime;
    },
    dispose() {
      if (ownsGeometry) {
        geometry.dispose();
      }
      material.dispose();
    },
  };
}

export function createWater(opts: WaterOptions = {}): WaterHandle {
  const mode: WaterMode = opts.mode ?? 'reflective-pool';
  const defaultSize: [number, number] = mode === 'reflective-pool' ? [20, 20] : [220, 220];
  const sizeSpec = opts.size ?? defaultSize;

  let geometry: THREE.BufferGeometry;
  let halfSize: [number, number];
  let isCircle = false;
  let ownsGeometry = true;

  if (opts.geometry) {
    geometry = opts.geometry;
    ownsGeometry = opts.disposeGeometry ?? false;
    if (!geometry.boundingBox) {
      geometry.computeBoundingBox();
    }
    if (geometry.boundingBox && !geometry.boundingBox.isEmpty()) {
      const bb = geometry.boundingBox;
      halfSize = [
        Math.max(0.5, (bb.max.x - bb.min.x) * 0.5),
        Math.max(0.5, (bb.max.y - bb.min.y) * 0.5),
      ];
    } else if (Array.isArray(sizeSpec)) {
      halfSize = [Math.max(sizeSpec[0], 0.5) * 0.5, Math.max(sizeSpec[1], 0.5) * 0.5];
    } else {
      halfSize = [Math.max(sizeSpec.radius, 0.5), Math.max(sizeSpec.radius, 0.5)];
    }
  } else if (Array.isArray(sizeSpec)) {
    const w = Math.max(sizeSpec[0], 0.5);
    const d = Math.max(sizeSpec[1], 0.5);
    halfSize = [w * 0.5, d * 0.5];
    geometry =
      mode === 'open-sea'
        ? new THREE.PlaneGeometry(w, d, 96, 96)
        : new THREE.PlaneGeometry(w, d, 1, 1);
  } else {
    const r = Math.max(sizeSpec.radius, 0.5);
    halfSize = [r, r];
    isCircle = true;
    geometry =
      mode === 'open-sea'
        ? createSubdividedDiscGeometry(r, 36, 64)
        : new THREE.CircleGeometry(r, 64);
  }

  if (mode === 'reflective-pool') {
    return createReflectivePool(opts, geometry, halfSize, isCircle, ownsGeometry);
  }
  return createOpenSea(opts, geometry, halfSize, isCircle, ownsGeometry);
}
