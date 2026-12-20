import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  attachDirectorLens,
  attachWebGpuDirectorApi,
  createArch,
  createBranchingTree,
  createCascadedShadows,
  createForwardStage,
  createMaterialRecipe,
  createMolding,
  createPhysicalSky,
  createTslPbrMaterial,
  loadGeoContext,
  type CsmHandle,
  type PhysicalSkyHandle,
  type TslMaterialResult,
} from './stageblock/index';

async function initGeoShowcase(): Promise<void> {
  const container = document.getElementById('app') ?? document.body;

  // Opt-in WebGPU + TSL via ?renderer=webgpu; WebGL2 default remains unchanged.
  const forward = await createForwardStage({
    container,
    fov: 40,
    near: 0.3,
    far: 550,
    exposure: 1.02,
    msaaSamples: 4,
    gtao: false,
    bloom: false,
    shadows: true,
    antialias: true,
    powerPreference: 'high-performance',
  });

  const { stage, backend } = forward;
  const isWebGpu = backend === 'webgpu';

  // Materials branch cleanly between WebGL2 physical shaders and WebGPU TSL node graphs.
  let terrainTsl: TslMaterialResult | null = null;
  let marbleTsl: TslMaterialResult | null = null;
  let sky: PhysicalSkyHandle | null = null;
  let csm: CsmHandle | null = null;

  let terrainMat: THREE.Material;
  let marbleMat: THREE.Material;

  if (isWebGpu) {
    terrainTsl = await createTslPbrMaterial({
      color: '#6b7a5c',
      slopeTint: '#8d917e',
      weatheringStrength: 0.52,
      weatheringMinHeight: -6,
      weatheringMaxHeight: 16,
      slopeMin: 0.55,
      slopeMax: 0.92,
      roughness: 0.88,
      metalness: 0.02,
      name: 'civic_dem_terrain_tsl',
    });
    marbleTsl = await createTslPbrMaterial({
      color: '#eee6d8',
      slopeTint: '#d8ceb8',
      weatheringStrength: 0.18,
      weatheringMinHeight: 0,
      weatheringMaxHeight: 14,
      roughness: 0.3,
      metalness: 0.04,
      physical: true,
      clearcoat: 0.24,
      clearcoatRoughness: 0.2,
      name: 'monument_marble_tsl',
    });
    terrainMat = terrainTsl.material;
    marbleMat = marbleTsl.material;
  } else {
    terrainMat = new THREE.MeshStandardMaterial({
      color: '#6b7a5c',
      roughness: 0.9,
      metalness: 0.02,
      name: 'civic_dem_terrain',
    });
    marbleMat = createMaterialRecipe('polished-marble-sss', {
      color: '#eee6d8',
      roughness: 0.28,
      clearcoat: 0.24,
      clearcoatRoughness: 0.2,
      envMapIntensity: 0.92,
      name: 'monument_marble',
    });
  }

  const basaltMat = new THREE.MeshStandardMaterial({
    color: '#43474e',
    roughness: 0.62,
    metalness: 0.08,
    name: 'monument_basalt',
  });
  const slateMat = new THREE.MeshStandardMaterial({
    color: '#545860',
    roughness: 0.55,
    metalness: 0.12,
    side: THREE.DoubleSide,
    name: 'monument_cupola_slate',
  });
  const bronzeMat = new THREE.MeshStandardMaterial({
    color: '#d4a04e',
    roughness: 0.2,
    metalness: 0.9,
    envMapIntensity: 1.25,
    name: 'monument_bronze',
  });
  const amberCoreMat = new THREE.MeshStandardMaterial({
    color: '#f59e0b',
    emissive: new THREE.Color('#c26b12'),
    emissiveIntensity: 0.45,
    roughness: 0.18,
    metalness: 0.2,
    name: 'monument_amber_core',
  });

  // 1. Load pre-bundled offline OSM + DEM geospatial city context (tiles.ts)
  const geoCtx = await loadGeoContext({
    url: './assets/geo/civic_plaza.manifest.json',
    terrainName: 'civic_plaza_terrain',
    terrainMaterial: terrainMat,
    buildingSinkMeters: 0.5,
    castShadow: true,
    receiveShadow: true,
  });
  stage.scene.add(geoCtx.root);

  // 2. Build sculpted Civic Monument (heroRoot) grounded on the DEM plaza
  const heroRoot = new THREE.Group();
  heroRoot.name = 'civic_plaza_monument';

  const lowerPlinth = new THREE.Mesh(new THREE.BoxGeometry(9.8, 0.42, 9.8), basaltMat);
  lowerPlinth.position.y = 0.21;
  lowerPlinth.castShadow = false;
  lowerPlinth.receiveShadow = true;
  heroRoot.add(lowerPlinth);

  const upperTerrace = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.3, 8.2), marbleMat);
  upperTerrace.position.y = 0.57;
  upperTerrace.castShadow = false;
  upperTerrace.receiveShadow = true;
  heroRoot.add(upperTerrace);

  const deckTopY = 0.72;
  const pierOffset = 3.05;
  const pierHeight = 4.2;
  const pierCoords: Array<[number, number]> = [
    [-pierOffset, -pierOffset],
    [pierOffset, -pierOffset],
    [-pierOffset, pierOffset],
    [pierOffset, pierOffset],
  ];

  const pierBases = new THREE.InstancedMesh(new THREE.BoxGeometry(0.96, 0.28, 0.96), basaltMat, 4);
  const pierShafts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.74, pierHeight, 0.74), marbleMat, 4);
  const pierCaps = new THREE.InstancedMesh(new THREE.BoxGeometry(1.0, 0.24, 1.0), basaltMat, 4);
  pierBases.castShadow = false;
  pierBases.receiveShadow = true;
  pierShafts.castShadow = true;
  pierShafts.receiveShadow = true;
  pierCaps.castShadow = false;
  pierCaps.receiveShadow = true;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < pierCoords.length; i++) {
    const [px, pz] = pierCoords[i];
    dummy.position.set(px, deckTopY + 0.14, pz);
    dummy.updateMatrix();
    pierBases.setMatrixAt(i, dummy.matrix);

    dummy.position.set(px, deckTopY + 0.28 + pierHeight * 0.5, pz);
    dummy.updateMatrix();
    pierShafts.setMatrixAt(i, dummy.matrix);

    dummy.position.set(px, deckTopY + 0.28 + pierHeight + 0.12, pz);
    dummy.updateMatrix();
    pierCaps.setMatrixAt(i, dummy.matrix);
  }
  heroRoot.add(pierBases, pierShafts, pierCaps);

  const archSides: Array<{ pos: [number, number, number]; rotY: number }> = [
    { pos: [0, deckTopY, pierOffset], rotY: 0 },
    { pos: [0, deckTopY, -pierOffset], rotY: Math.PI },
    { pos: [pierOffset, deckTopY, 0], rotY: Math.PI / 2 },
    { pos: [-pierOffset, deckTopY, 0], rotY: -Math.PI / 2 },
  ];

  for (const side of archSides) {
    const arch = createArch({
      style: 'semicircular',
      span: 5.36,
      height: pierHeight + 0.56,
      depth: 0.58,
      thickness: 0.44,
      includePiers: true,
      includeKeystone: true,
      material: marbleMat,
    });
    delete arch.userData.stageblock;
    const keystone = arch.getObjectByName('arch_keystone') as THREE.Mesh | undefined;
    if (keystone) keystone.material = bronzeMat;
    const impL = arch.getObjectByName('arch_impost_left') as THREE.Mesh | undefined;
    const impR = arch.getObjectByName('arch_impost_right') as THREE.Mesh | undefined;
    if (impL) impL.castShadow = false;
    if (impR) impR.castShadow = false;
    arch.position.set(side.pos[0], side.pos[1], side.pos[2]);
    arch.rotation.y = side.rotY;
    heroRoot.add(arch);
  }

  const corniceY = deckTopY + pierHeight + 0.64;
  const roofDeck = new THREE.Mesh(new THREE.BoxGeometry(7.25, 0.32, 7.25), marbleMat);
  roofDeck.position.y = corniceY - 0.04;
  roofDeck.castShadow = false;
  roofDeck.receiveShadow = true;
  heroRoot.add(roofDeck);

  const cornice = createMolding({
    profile: 'cornice',
    width: 0.4,
    height: 0.38,
    path: [
      new THREE.Vector3(-3.65, 0, -3.65),
      new THREE.Vector3(3.65, 0, -3.65),
      new THREE.Vector3(3.65, 0, 3.65),
      new THREE.Vector3(-3.65, 0, 3.65),
    ],
    closed: true,
    material: marbleMat,
  });
  delete cornice.userData.stageblock;
  cornice.position.y = corniceY;
  heroRoot.add(cornice);

  // Octagonal drum plinth + circular drum + cupola + bronze spire
  const drumBase = new THREE.Mesh(new THREE.CylinderGeometry(3.25, 3.45, 0.34, 8), basaltMat);
  drumBase.position.y = corniceY + 0.28;
  drumBase.rotation.y = Math.PI / 8;
  drumBase.castShadow = false;
  drumBase.receiveShadow = true;
  heroRoot.add(drumBase);

  const drum = new THREE.Mesh(new THREE.CylinderGeometry(2.55, 3.05, 0.88, 24), marbleMat);
  drum.position.y = corniceY + 0.86;
  drum.castShadow = true;
  drum.receiveShadow = true;
  heroRoot.add(drum);

  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(2.42, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.52),
    slateMat,
  );
  dome.position.y = corniceY + 1.24;
  dome.castShadow = true;
  dome.receiveShadow = true;
  heroRoot.add(dome);

  const lanternRing = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.1, 12, 28), bronzeMat);
  lanternRing.rotation.x = Math.PI / 2;
  lanternRing.position.y = corniceY + 3.64;
  lanternRing.castShadow = false;
  heroRoot.add(lanternRing);

  const spireBase = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.42, 0.65, 12), bronzeMat);
  spireBase.position.y = corniceY + 3.94;
  spireBase.castShadow = true;
  heroRoot.add(spireBase);

  const spireNeedle = new THREE.Mesh(new THREE.ConeGeometry(0.12, 2.2, 12), bronzeMat);
  spireNeedle.position.y = corniceY + 5.34;
  spireNeedle.castShadow = true;
  heroRoot.add(spireNeedle);

  // Interior celestial armillary centerpiece
  const altarPedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 1.04, 0.96, 24), basaltMat);
  altarPedestal.position.y = deckTopY + 0.48;
  altarPedestal.castShadow = true;
  altarPedestal.receiveShadow = true;
  heroRoot.add(altarPedestal);

  const altarBronzeCap = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.84, 0.14, 24), bronzeMat);
  altarBronzeCap.position.y = deckTopY + 1.02;
  altarBronzeCap.castShadow = false;
  altarBronzeCap.receiveShadow = true;
  heroRoot.add(altarBronzeCap);

  const armillaryGroup = new THREE.Group();
  armillaryGroup.position.y = deckTopY + 2.05;
  heroRoot.add(armillaryGroup);

  const ringOuter = new THREE.Mesh(new THREE.TorusGeometry(0.74, 0.055, 16, 48), bronzeMat);
  const ringMid = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.044, 14, 42), bronzeMat);
  ringMid.rotation.set(0.65, 0.42, 0.2);
  const ringInner = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.032, 12, 36), bronzeMat);
  ringInner.rotation.set(-0.5, 0.8, 0.55);
  const coreOrb = new THREE.Mesh(new THREE.SphereGeometry(0.2, 24, 18), amberCoreMat);
  ringOuter.castShadow = true;
  ringMid.castShadow = true;
  ringInner.castShadow = true;
  armillaryGroup.add(ringOuter, ringMid, ringInner, coreOrb);

  heroRoot.userData.stageblock = {
    role: 'hero',
    relation: { kind: 'embeddedIn', targetName: 'civic_plaza_terrain', depth: 0.08 },
  };
  geoCtx.groundObject(heroRoot, 0, 0, 0.08);
  stage.scene.add(heroRoot);

  // 3. Plaza perimeter trees grounded cleanly on the DEM terrain (keeping SE hero sightline clear)
  const plazaTreeSpecs: Array<{ style: 'oak' | 'birch' | 'pine'; x: number; z: number; h: number; seed: number }> = [
    { style: 'oak', x: -13.5, z: -13.5, h: 6.4, seed: 111 },
    { style: 'birch', x: 13.5, z: -13.5, h: 5.8, seed: 222 },
    { style: 'birch', x: -13.5, z: 13.5, h: 6.0, seed: 333 },
    { style: 'oak', x: 15.8, z: -2.0, h: 6.2, seed: 444 },
    { style: 'pine', x: -28.0, z: -26.0, h: 8.5, seed: 555 },
    { style: 'pine', x: 28.0, z: -26.0, h: 8.8, seed: 666 },
  ];
  for (let i = 0; i < plazaTreeSpecs.length; i++) {
    const spec = plazaTreeSpecs[i];
    const tree = createBranchingTree({
      style: spec.style,
      seed: spec.seed,
      height: spec.h,
      levels: 3,
      branchFactor: 3,
      radialSegments: 7,
    });
    tree.name = `plaza_tree_${i}_${spec.style}`;
    const ty = geoCtx.sampleElevation(spec.x, spec.z);
    tree.position.set(spec.x, ty - 0.16, spec.z);
    tree.rotation.y = (spec.seed % 11) * 0.52;
    tree.userData.stageblock = {
      role: 'foliage',
      boundsShape: 'cylinder',
      relation: { kind: 'embeddedIn', targetName: 'civic_plaza_terrain', depth: 0.2 },
    };
    stage.scene.add(tree);
  }

  // 4. Sky, Atmosphere & Shadows (strictly isolated by backend)
  if (isWebGpu) {
    stage.scene.background = new THREE.Color('#8cb5dc');
    stage.scene.fog = new THREE.FogExp2('#b9cfe2', 0.0038);

    const hemi = new THREE.HemisphereLight('#dfeeff', '#5d584b', 0.95);
    const sun = new THREE.DirectionalLight('#fff0d6', 2.8);
    sun.position.set(48, 64, 38);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 220;
    sun.shadow.camera.left = -65;
    sun.shadow.camera.right = 65;
    sun.shadow.camera.top = 65;
    sun.shadow.camera.bottom = -65;
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.045;
    stage.scene.add(hemi, sun);
  } else {
    const webglStage = stage.webglStage!;
    sky = createPhysicalSky(webglStage, {
      time: 0.655,
      azimuthOffsetDeg: 18,
      envIntensity: 0.92,
      mistStartDist: 70,
      mistEndDist: 230,
      mistMaxOpacity: 0.34,
      mistHeightFalloff: 26,
      mistBaseY: -2,
      clouds: {
        enabled: true,
        style: 'volumetric',
        coverage: 0.46,
        density: 1.18,
        softness: 0.36,
        scale: 1.1,
        altitude: 0.25,
        thickness: 0.14,
        windSpeed: 0.018,
        silverLining: 0.76,
        tint: '#fff5e4',
      },
    });

    const appliedMist = new Set<THREE.Material>();
    geoCtx.root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mat = (obj as THREE.Mesh).material;
      const list = Array.isArray(mat) ? mat : [mat];
      for (const m of list) {
        if (
          m &&
          !appliedMist.has(m) &&
          (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhysicalMaterial)
        ) {
          appliedMist.add(m);
          sky!.applyAerialMist(m);
        }
      }
    });

    csm = createCascadedShadows(webglStage, {
      sourceLight: sky.sunLight,
      cascades: 3,
      maxFar: 160,
      mode: 'practical',
      shadowMapSize: 2048,
      shadowBias: -0.0003,
      shadowNormalBias: 0.025,
      shadowRadius: 2.0,
      fade: true,
      autoSetupScene: true,
      autoUpdate: false,
    });
  }

  // 5. Camera Framing, OrbitControls & Director API
  const groundY = geoCtx.sampleElevation(0, 0);
  stage.camera.position.set(14.6, groundY + 9.4, 21.4);
  stage.camera.lookAt(0, groundY + 4.4, 0);
  stage.camera.updateMatrixWorld();

  const domEl = stage.renderer.domElement;
  let controls: OrbitControls | null = null;
  if (domEl) {
    controls = new OrbitControls(stage.camera, domEl);
    controls.target.set(0, groundY + 4.4, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.maxPolarAngle = Math.PI * 0.482;
    controls.minDistance = 7;
    controls.maxDistance = 95;
    controls.update();
  }

  if (isWebGpu) {
    attachWebGpuDirectorApi(stage, { heroRoot });
  } else {
    attachDirectorLens(stage.webglStage!, { heroRoot });
  }

  stage.onTick((dt, elapsed) => {
    ringOuter.rotation.y = elapsed * 0.28;
    ringMid.rotation.x = 0.65 + elapsed * 0.36;
    ringInner.rotation.z = 0.55 + elapsed * 0.48;

    controls?.update();
    if (sky) sky.update(dt, elapsed);
    if (csm) csm.update();
  });

  stage.start();
}

void initGeoShowcase();
