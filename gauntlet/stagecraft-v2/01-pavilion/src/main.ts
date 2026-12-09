import * as THREE from 'three';
import { createObstacleSafeOrbit, fitShadowFrustum, setStagecraftMeta } from '@stagecraft/layout';
import { attachDirectorLens, createCoupledRig, createStage } from './stagecraft';
import { createPavilionMaterials } from './materials';
import { PAVILION_DIMS } from './geometry/pavilionGeometry';
import { buildPavilion } from './scene/buildPavilion';
import { buildEnvironment } from './scene/buildEnvironment';

function createSunbeamDustMotes(sunDirection: THREE.Vector3): {
  points: THREE.Points;
  update: (elapsed: number) => void;
  dispose: () => void;
} {
  const count = 90;
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 3);

  const origin = new THREE.Vector3(0, PAVILION_DIMS.OCULUS_Y - 0.15, 0);
  const beamDir = sunDirection.clone().negate().normalize();
  const up = new THREE.Vector3(0, 1, 0);
  const tangentA = new THREE.Vector3().crossVectors(beamDir, up);
  if (tangentA.lengthSq() < 1e-4) tangentA.set(1, 0, 0);
  tangentA.normalize();
  const tangentB = new THREE.Vector3().crossVectors(beamDir, tangentA).normalize();

  // Deterministic LCG seeded PRNG
  let s = 13379;
  const rand = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  const beamLength = 7.9;
  const p = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const along = rand();
    const radius = Math.sqrt(rand()) * THREE.MathUtils.lerp(1.45, 2.05, along);
    const angle = rand() * Math.PI * 2;
    p.copy(origin)
      .addScaledVector(beamDir, along * beamLength)
      .addScaledVector(tangentA, Math.cos(angle) * radius)
      .addScaledVector(tangentB, Math.sin(angle) * radius);

    positions[i * 3] = p.x;
    positions[i * 3 + 1] = p.y;
    positions[i * 3 + 2] = p.z;

    seeds[i * 3] = rand() * Math.PI * 2;
    seeds[i * 3 + 1] = 0.6 + rand() * 0.9;
    seeds[i * 3 + 2] = 0.7 + rand() * 1.1;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));

  const mat = new THREE.ShaderMaterial({
    name: 'pavilion_sunbeam_dust_motes',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color('#ffd38a') },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aSeed;
      uniform float uTime;
      varying float vAlpha;

      void main() {
        vec3 pos = position;
        float t = uTime * 0.35 * aSeed.y + aSeed.x;
        pos.x += sin(t) * 0.14;
        pos.y += cos(t * 0.8 + aSeed.x) * 0.18;
        pos.z += sin(t * 0.65 - aSeed.x) * 0.14;

        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        float dist = max(-mvPos.z, 1.0);
        gl_PointSize = clamp((36.0 * aSeed.z) / dist, 1.5, 6.5);
        vAlpha = 0.32 + 0.28 * sin(uTime * 0.9 * aSeed.y + aSeed.x * 2.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vAlpha;

      void main() {
        vec2 c = gl_PointCoord - vec2(0.5);
        float r2 = dot(c, c);
        if (r2 > 0.25) discard;
        float soft = exp(-r2 * 16.0);
        gl_FragColor = vec4(uColor * (soft * vAlpha), soft * vAlpha);
      }
    `,
  });

  const points = new THREE.Points(geom, mat);
  points.name = 'pavilion_sunbeam_dust';
  points.renderOrder = 6;
  setStagecraftMeta(points, {
    role: 'atmosphere',
    allowFloat: true,
    allowOverlap: true,
  });

  return {
    points,
    update(elapsed: number) {
      mat.uniforms.uTime.value = elapsed;
    },
    dispose() {
      geom.dispose();
      mat.dispose();
    },
  };
}

async function main(): Promise<void> {
  const container = document.getElementById('app') ?? document.body;

  // 1) Boot Stagecraft rendering & post-processing stack (AgX, half-res GTAO, NaN-safe HDR bloom)
  const stage = createStage({
    container,
    fov: 38,
    near: 0.15,
    far: 400,
    exposure: 0.96,
    gtao: true,
    gtaoScale: 0.5,
    bloom: true,
    bloomThreshold: 1.06,
    bloomStrength: 0.27,
    bloomRadius: 0.48,
    shadows: true,
  });

  // Main camera sees layer 2 (distant hillside grass); the basin reflector excludes layer 2
  stage.camera.layers.enable(2);

  // 2) Physically coupled Golden-Hour lighting rig + CC0 Poly Haven HDRI (PMREM IBL)
  //    Luminous cobalt-to-golden-amber sunset sky behind the travertine dome while camdeboo_road.hdr
  //    drives real PMREM IBL on bronze, water, and stone.
  //    sunAzimuthDeg -48 (90 deg cross-light to +42 deg camera) & sunElevationDeg 72 send a bold
  //    diagonal shaft straight through the oculus onto the sunken bronze basin.
  const rig = createCoupledRig(stage, {
    preset: 'golden-hour',
    sunAzimuthDeg: -48,
    sunElevationDeg: 72,
    sunColor: '#ffa248',
    sunIntensity: 4.8,
    hemiIntensity: 0.26,
    skyTopColor: '#244a88',
    skyHorizonColor: '#ffb566',
    groundColor: '#291f17',
    fogColor: '#d99862',
    fogDensity: 0.0058,
    hdriUrl: '/assets/camdeboo_road.hdr',
    hdriBackground: false,
    exposure: 0.96,
    envIntensity: 0.5,
    shadowMapSize: 2048,
  });

  // 3) Materials with real CC0 Poly Haven 1K WebP PBR maps + Stagecraft surface weathering
  const materials = createPavilionMaterials(stage.renderer);

  // 4) Monumental Travertine Pavilion + Sunken Bronze Basin + Calm Reflective Pool
  const pavilion = buildPavilion(materials, rig);
  stage.scene.add(pavilion.heroRoot);
  stage.scene.add(pavilion.water.mesh);
  stage.scene.add(pavilion.oculusSpotLight);
  stage.scene.add(pavilion.oculusSpotLight.target);
  stage.scene.add(pavilion.bounceLight);

  // 5) Sun-aligned layered volumetric sunlight shafts descending from the central oculus
  //    directly onto the sunken bronze basin (100% locked to -rig.sunDirection!)
  rig.addVolumetricShaft({
    origin: [0, PAVILION_DIMS.OCULUS_Y + 0.08, 0],
    length: 8.75,
    topRadius: 1.62,
    bottomRadius: 2.28,
    color: '#ffae48',
    opacity: 0.36,
    fresnelPower: 1.2,
  });
  rig.addVolumetricShaft({
    origin: [0, PAVILION_DIMS.OCULUS_Y + 0.12, 0],
    length: 8.68,
    topRadius: 1.08,
    bottomRadius: 1.54,
    color: '#ffd482',
    opacity: 0.3,
    fresnelPower: 1.5,
  });
  rig.addVolumetricShaft({
    origin: [0, PAVILION_DIMS.OCULUS_Y + 0.16, 0],
    length: 8.6,
    topRadius: 0.56,
    bottomRadius: 0.88,
    color: '#fff2ca',
    opacity: 0.22,
    fresnelPower: 1.85,
  });

  const dustMotes = createSunbeamDustMotes(rig.sunDirection);
  stage.scene.add(dustMotes.points);

  // 6) Hilltop terrace, classical benches & urns, CC0 boulders, cypresses & scattered grass
  const env = await buildEnvironment(stage, materials, pavilion.heroRoot);
  stage.scene.add(env.environmentRoot);

  // Ensure world matrices & HDRI are settled before fitting shadows
  stage.scene.updateMatrixWorld(true);
  await rig.ready;

  // 7) Tight texel-snapped shadow frustum around the pavilion and courtyard architecture
  fitShadowFrustum(rig.sunLight, [pavilion.heroRoot, ...env.shadowTargets], {
    padding: 1.2,
    texelSnap: true,
  });

  // 8) Hero architectural framing (monumental slight low-angle through the front 45° archway,
  //    showing all 8 hero AABB corners cleanly + ribbed dome silhouetted against golden sky)
  stage.camera.position.set(17.6, 4.35, 19.4);
  const orbit = createObstacleSafeOrbit(stage.camera, stage.renderer.domElement, {
    target: { x: 0, y: 4.1, z: 0 },
    fov: 38,
    minFloorY: 1.15,
    minDistance: 4.5,
    maxDistance: 46,
    maxPolarAngle: Math.PI * 0.485,
    dampingFactor: 0.06,
    colliders: [pavilion.plinthMesh, env.courtyardTerrace, env.hilltopTerrain],
    clearance: 0.48,
  });

  // 9) Director's Lens (zero UI chrome & zero render overhead when ?lens is absent)
  const lens = attachDirectorLens(stage, {
    heroRoot: pavilion.heroRoot,
  });

  // 10) Smooth 60 FPS update loop
  const unsub = stage.onTick((dt, elapsed) => {
    orbit.update();
    pavilion.water.update(dt, elapsed);
    dustMotes.update(elapsed);
  });

  stage.start();

  // Clean teardown on page unload
  window.addEventListener('beforeunload', () => {
    unsub();
    lens.dispose();
    orbit.dispose();
    dustMotes.dispose();
    env.dispose();
    pavilion.dispose();
    materials.dispose();
    rig.dispose();
    stage.dispose();
  });
}

void main();
