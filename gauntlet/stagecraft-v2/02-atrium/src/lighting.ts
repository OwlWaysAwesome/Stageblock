import * as THREE from 'three';
import { place, setStagecraftMeta } from '@stagecraft/layout';
import { createCoupledRig, type CoupledRigHandle, type StageHandle } from './stagecraft';
import type { AtriumMaterials } from './materials';
import type { NicheMountInfo } from './architecture';
import { DAIS_CENTER_Z } from './monolith';

export interface AtriumLightingHandle {
  rig: CoupledRigHandle;
  update(dt: number, elapsed: number): void;
  dispose(): void;
}

const MIST_MOTE_COUNT = 220;

function createUplightFixture(
  name: string,
  width: number,
  height: number,
  depth: number,
  materials: AtriumMaterials,
  disposableGeos: THREE.BufferGeometry[],
): THREE.Group {
  const group = new THREE.Group();
  group.name = name;

  // Cast-bronze outer shielded architectural housing
  const bodyGeo = new THREE.BoxGeometry(width, height, depth);
  disposableGeos.push(bodyGeo);
  const body = new THREE.Mesh(bodyGeo, materials.darkBronzeTrim);
  body.name = `${name}_housing`;
  body.position.y = height * 0.5;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  // Recessed warm amber optical diffuser lens (flush proud by 2mm on top face)
  const lensGeo = new THREE.BoxGeometry(
    Math.max(0.06, width - 0.07),
    0.014,
    Math.max(0.05, depth - 0.07),
  );
  disposableGeos.push(lensGeo);
  const lens = new THREE.Mesh(lensGeo, materials.warmUplightLens);
  lens.name = `${name}_lens`;
  lens.position.y = height + 0.004;
  lens.castShadow = false;
  lens.receiveShadow = false;
  group.add(lens);

  return group;
}

function createMistMotes(
  scene: THREE.Scene,
  disposableGeos: THREE.BufferGeometry[],
): {
  points: THREE.Points;
  material: THREE.ShaderMaterial;
} {
  const positions = new Float32Array(MIST_MOTE_COUNT * 3);
  const phases = new Float32Array(MIST_MOTE_COUNT);
  const sizes = new Float32Array(MIST_MOTE_COUNT);

  // Deterministic PRNG for clean repeatable atmospheric mist distribution
  let seed = 2049017;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  for (let i = 0; i < MIST_MOTE_COUNT; i++) {
    positions[i * 3 + 0] = (rand() - 0.5) * 6.4;
    positions[i * 3 + 1] = 0.8 + rand() * 9.2;
    positions[i * 3 + 2] = -7.8 + rand() * 12.6;
    phases[i] = rand() * Math.PI * 2;
    sizes[i] = 16 + rand() * 24;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  disposableGeos.push(geo);

  const material = new THREE.ShaderMaterial({
    name: 'AtriumSkylightMistMotes',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color('#c8dced') },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      attribute float aSize;
      uniform float uTime;
      uniform float uPixelRatio;
      varying float vAlpha;

      void main() {
        vec3 p = position;
        float t = uTime * 0.22;
        p.x += sin(t + aPhase) * 0.28;
        p.z += cos(t * 0.85 + aPhase * 1.3) * 0.24;
        // Slow gentle descent cycling smoothly through skylight column [0.8 .. 10.0]
        float span = 9.2;
        float yNorm = fract((p.y - 0.8 - uTime * 0.08 + aPhase * 0.15) / span);
        p.y = 0.8 + yNorm * span;

        // Soft fade at floor waterline and ceiling skylight lip
        float edgeFade = smoothstep(0.0, 0.16, yNorm) * smoothstep(1.0, 0.82, yNorm);
        float twinkle = 0.72 + 0.28 * sin(uTime * 0.9 + aPhase * 3.1);

        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        float dist = max(-mvPosition.z, 1.0);
        gl_PointSize = clamp((aSize * uPixelRatio) / (dist * 0.42), 1.5, 16.0);
        vAlpha = edgeFade * twinkle * 0.16;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vAlpha;

      void main() {
        vec2 c = gl_PointCoord - vec2(0.5);
        float r2 = dot(c, c);
        if (r2 > 0.25) discard;
        float soft = exp(-r2 * 14.0);
        float a = soft * vAlpha;
        gl_FragColor = vec4(uColor * a, a);
      }
    `,
  });

  const points = new THREE.Points(geo, material);
  points.name = 'skylight_mist_motes';
  points.frustumCulled = false;
  points.renderOrder = 6;
  // Exclude drifting dust particles from planar reflector pass (layer 2)
  points.layers.set(2);
  setStagecraftMeta(points, {
    role: 'atmosphere',
    allowFloat: true,
    allowOverlap: true,
  });
  scene.add(points);

  return { points, material };
}

export function buildAtriumLighting(
  stage: StageHandle,
  materials: AtriumMaterials,
  daisUpper: THREE.Mesh,
  daisUplightCoords: Array<{ x: number; z: number }>,
  nicheMounts: NicheMountInfo[],
): AtriumLightingHandle {
  const disposableGeos: THREE.BufferGeometry[] = [];
  const addedObjects: THREE.Object3D[] = [];
  const warmLights: Array<{
    light: THREE.PointLight | THREE.SpotLight;
    baseIntensity: number;
    phase: number;
  }> = [];

  // Enable layer 2 on main perspective camera so mist motes show in HERO but stay out of reflector pass
  stage.camera.layers.enable(2);

  // 1) Coupled Overcast-Mist Rig driven by real CC0 Poly Haven overcast HDRI
  const rig = createCoupledRig(stage, {
    preset: 'overcast-mist',
    sunAzimuthDeg: 28,
    sunElevationDeg: 68,
    sunColor: '#e0eeff',
    sunIntensity: 3.8,
    hemiIntensity: 0.36,
    skyTopColor: '#66809c',
    skyHorizonColor: '#bfd0dc',
    groundColor: '#13191f',
    fogColor: '#0f161e',
    fogDensity: 0.0105,
    hdriUrl: '/assets/kloofendal_48d_partly_cloudy_puresky.hdr',
    hdriBackground: true,
    backgroundIntensity: 1.75,
    backgroundBlurriness: 0.03,
    envIntensity: 0.85,
    exposure: 1.08,
    shadowMapSize: 2048,
    shadowFrustumSize: 22,
  });

  // Tune PCFSoftShadowMap biases for crisp brutalist skylight shadow edges without acne
  rig.sunLight.shadow.bias = -0.00035;
  rig.sunLight.shadow.normalBias = 0.028;
  rig.sunLight.shadow.radius = 2.8;

  // 2) Sun-aligned cool overcast volumetric mist shafts descending diagonally from the skylight slot
  const computeShaftOrigin = (targetX: number, targetY: number, targetZ: number, topY: number): [number, number, number] => {
    const travel = (topY - targetY) / Math.max(rig.sunDirection.y, 0.25);
    return [
      targetX + rig.sunDirection.x * travel,
      topY,
      targetZ + rig.sunDirection.z * travel,
    ];
  };

  // Hero skylight mist shaft landing squarely onto the weathered bronze monolith & dais
  rig.addVolumetricShaft({
    origin: computeShaftOrigin(0, 0.9, DAIS_CENTER_Z, 11.2),
    length: 12.8,
    topRadius: 2.0,
    bottomRadius: 4.5,
    color: '#d4e8ff',
    opacity: 0.165,
    fresnelPower: 1.55,
  });

  // Rear skylight mist veil drifting behind the monolith toward the recessed North Apse
  rig.addVolumetricShaft({
    origin: computeShaftOrigin(0, 1.1, DAIS_CENTER_Z - 4.4, 11.2),
    length: 12.4,
    topRadius: 1.85,
    bottomRadius: 4.0,
    color: '#c9e0fa',
    opacity: 0.105,
    fresnelPower: 1.7,
  });

  // Foreground skylight mist veil softening the approach stepping stones
  rig.addVolumetricShaft({
    origin: computeShaftOrigin(0, 1.1, DAIS_CENTER_Z + 3.4, 11.2),
    length: 12.0,
    topRadius: 1.65,
    bottomRadius: 3.6,
    color: '#c9e0fa',
    opacity: 0.075,
    fresnelPower: 1.75,
  });

  // 3) Subtle drifting cool mist motes strictly inside the skylight beam
  const mist = createMistMotes(stage.scene, disposableGeos);

  // 4) Overhead Skylight Cool Overcast Soft Bounce Fill + Focused Monolith Crown Rim Spot
  const skylightFill = new THREE.PointLight('#c4e0fc', 18.0, 26.0, 1.35);
  skylightFill.name = 'skylight_cool_bounce_fill';
  skylightFill.position.set(0, 10.2, DAIS_CENTER_Z);
  stage.scene.add(skylightFill);
  addedObjects.push(skylightFill);

  const monolithCrownTarget = new THREE.Object3D();
  monolithCrownTarget.name = 'monolith_crown_target';
  monolithCrownTarget.position.set(0, 3.6, DAIS_CENTER_Z);
  stage.scene.add(monolithCrownTarget);
  addedObjects.push(monolithCrownTarget);

  const skylightCrownSpot = new THREE.SpotLight('#d4e9ff', 30.0, 18.0, 0.44, 0.88, 1.35);
  skylightCrownSpot.name = 'skylight_monolith_crown_spot';
  skylightCrownSpot.position.set(1.2, 10.4, DAIS_CENTER_Z + 1.8);
  skylightCrownSpot.target = monolithCrownTarget;
  skylightCrownSpot.castShadow = false;
  stage.scene.add(skylightCrownSpot);
  addedObjects.push(skylightCrownSpot);

  // 5) Grounded Dais Corner Architectural Uplight Fixtures + Motivated Upward SpotLights on Bronze Monolith
  const monolithTarget = new THREE.Object3D();
  monolithTarget.name = 'monolith_uplight_target';
  monolithTarget.position.set(0, 2.75, DAIS_CENTER_Z);
  stage.scene.add(monolithTarget);
  addedObjects.push(monolithTarget);

  for (let i = 0; i < daisUplightCoords.length; i++) {
    const coord = daisUplightCoords[i];
    const fixture = createUplightFixture(
      `dais_uplight_${i}`,
      0.26,
      0.085,
      0.26,
      materials,
      disposableGeos,
    );
    stage.scene.add(fixture);
    place(fixture).on(daisUpper, {
      x: coord.x,
      z: coord.z,
      sink: 0.003,
      role: 'prop',
    });
    addedObjects.push(fixture);

    // Motivated upward SpotLight anchored directly at each corner fixture, aimed up the weathered bronze monolith
    const baseIntensity = i < 2 ? 15.0 : 12.0;
    const spot = new THREE.SpotLight('#ff8b36', baseIntensity, 11.0, 0.58, 0.84, 1.6);
    spot.name = `dais_uplight_spot_${i}`;
    spot.position.set(coord.x, 0.62, coord.z);
    spot.target = monolithTarget;
    spot.castShadow = false;
    stage.scene.add(spot);
    addedObjects.push(spot);
    warmLights.push({ light: spot, baseIntensity, phase: i * 1.4 });
  }

  // 6) Grounded Recessed Niche Linear Architectural Uplight Bars + Warm Wall-Washer Lights
  for (let i = 0; i < nicheMounts.length; i++) {
    const m = nicheMounts[i];
    const bar = createUplightFixture(
      `niche_uplight_${m.id}`,
      m.barLength,
      0.065,
      0.16,
      materials,
      disposableGeos,
    );
    bar.rotation.y = m.rotationY;
    stage.scene.add(bar);
    place(bar).on(m.plinth, {
      x: m.lightX,
      z: m.lightZ,
      sink: 0.003,
      role: 'prop',
    });
    addedObjects.push(bar);

    if (m.hasPointLight) {
      const wash = new THREE.PointLight('#ff822e', m.washIntensity, 12.0, 1.72);
      wash.name = `niche_wash_light_${m.id}`;
      wash.position.set(m.washLightPos[0], m.washLightPos[1], m.washLightPos[2]);
      stage.scene.add(wash);
      addedObjects.push(wash);
      warmLights.push({
        light: wash,
        baseIntensity: m.washIntensity,
        phase: i * 0.85,
      });
    }
  }

  function update(_dt: number, elapsed: number): void {
    mist.material.uniforms.uTime.value = elapsed;
    // Ultra-subtle architectural ballast micro-shimmer (<2.5%) for living realism
    for (let i = 0; i < warmLights.length; i++) {
      const entry = warmLights[i];
      entry.light.intensity =
        entry.baseIntensity * (1.0 + 0.02 * Math.sin(elapsed * 1.15 + entry.phase));
    }
  }

  function dispose(): void {
    rig.dispose();
    mist.material.dispose();
    stage.scene.remove(mist.points);
    for (const obj of addedObjects) {
      stage.scene.remove(obj);
    }
    addedObjects.length = 0;
    for (const g of disposableGeos) {
      g.dispose();
    }
    disposableGeos.length = 0;
  }

  return {
    rig,
    update,
    dispose,
  };
}
