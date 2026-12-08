import * as THREE from 'three';
import { mergeIndexedGeometries } from './geomUtils';
import {
  ALLEY_HALF_WIDTH,
  FLIGHT1_END_Z,
  FLIGHT1_START_Z,
  FLIGHT2_END_Z,
  FLIGHT2_START_Z,
  LOWER_Y,
  MID_Y,
  STOREFRONT_BAYS,
  UPPER_Y,
  getSmoothAlleyElevation,
  getSteps,
} from './alleyLayout';
import {
  createAndonTexture,
  createCobblestoneTextures,
  createNeonSignTexture,
  createNorenTexture,
  createRoofTileTextures,
  createShojiWindowTextures,
  createTimberTextures,
} from './textures';

interface SwayingNoren {
  pivot: THREE.Group;
  phase: number;
}

interface NeonPulse {
  material: THREE.MeshBasicMaterial;
  halo: THREE.Sprite;
  baseOpacity: number;
  phase: number;
  flicker: boolean;
}

export class AlleyArchitecture {
  public readonly group = new THREE.Group();
  private readonly norens: SwayingNoren[] = [];
  private readonly neons: NeonPulse[] = [];

  constructor(softGlowTex: THREE.CanvasTexture) {
    this.group.name = 'AlleyArchitecture';

    // Shared procedural PBR texture sets
    const cobbleLandingTex = createCobblestoneTextures(2.4, 3.0);
    const cobbleStepTex = createCobblestoneTextures(2.4, 0.45);
    const timberTex = createTimberTextures(2, 2);
    const roofTex = createRoofTileTextures(3, 1.2);
    const shojiTex = createShojiWindowTextures();

    // Shared wet materials
    const cobbleLandingMat = new THREE.MeshPhysicalMaterial({
      map: cobbleLandingTex.map,
      bumpMap: cobbleLandingTex.bumpMap,
      bumpScale: 0.055,
      roughnessMap: cobbleLandingTex.roughnessMap,
      roughness: 0.48,
      metalness: 0.06,
      clearcoat: 0.82,
      clearcoatRoughness: 0.18,
    });

    const cobbleStepMat = new THREE.MeshPhysicalMaterial({
      map: cobbleStepTex.map,
      bumpMap: cobbleStepTex.bumpMap,
      bumpScale: 0.068,
      roughnessMap: cobbleStepTex.roughnessMap,
      roughness: 0.54,
      metalness: 0.06,
      clearcoat: 0.72,
      clearcoatRoughness: 0.25,
    });

    const wetGraniteMat = new THREE.MeshPhysicalMaterial({
      color: 0x323740,
      bumpMap: cobbleStepTex.bumpMap,
      bumpScale: 0.025,
      roughness: 0.34,
      metalness: 0.08,
      clearcoat: 0.88,
      clearcoatRoughness: 0.14,
    });

    const plinthStoneMat = new THREE.MeshStandardMaterial({
      color: 0x1c2026,
      bumpMap: cobbleLandingTex.bumpMap,
      bumpScale: 0.04,
      roughness: 0.62,
      metalness: 0.05,
    });

    const darkTimberMat = new THREE.MeshStandardMaterial({
      map: timberTex.map,
      bumpMap: timberTex.bumpMap,
      bumpScale: 0.04,
      roughnessMap: timberTex.roughnessMap,
      roughness: 0.72,
      metalness: 0.04,
    });

    const beamTimberMat = new THREE.MeshStandardMaterial({
      color: 0x1d1612,
      bumpMap: timberTex.bumpMap,
      bumpScale: 0.025,
      roughness: 0.65,
      metalness: 0.05,
    });

    const roofTileMat = new THREE.MeshPhysicalMaterial({
      map: roofTex.map,
      bumpMap: roofTex.bumpMap,
      bumpScale: 0.075,
      roughnessMap: roofTex.roughnessMap,
      roughness: 0.28,
      metalness: 0.16,
      clearcoat: 0.92,
      clearcoatRoughness: 0.12,
    });

    const darkMetalMat = new THREE.MeshStandardMaterial({
      color: 0x171b22,
      roughness: 0.38,
      metalness: 0.72,
    });

    const crateWoodMat = new THREE.MeshStandardMaterial({
      color: 0x423020,
      bumpMap: timberTex.bumpMap,
      bumpScale: 0.02,
      roughness: 0.82,
      metalness: 0.02,
    });

    const ceramicMat = new THREE.MeshPhysicalMaterial({
      color: 0x263442,
      roughness: 0.25,
      metalness: 0.05,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
    });

    this.buildWalkwayAndSteps(cobbleLandingMat, cobbleStepMat, wetGraniteMat, darkMetalMat);
    this.buildStorefronts(
      darkTimberMat,
      beamTimberMat,
      plinthStoneMat,
      roofTileMat,
      darkMetalMat,
      crateWoodMat,
      ceramicMat,
      shojiTex
    );
    this.buildOverheadWires(darkMetalMat);
    this.buildDistantNeonBackdrop(darkTimberMat, cobbleLandingMat, softGlowTex);
  }

  private buildWalkwayAndSteps(
    cobbleLandingMat: THREE.Material,
    cobbleStepMat: THREE.Material,
    wetGraniteMat: THREE.Material,
    darkMetalMat: THREE.Material
  ): void {
    const walkwayWidth = ALLEY_HALF_WIDTH * 2 + 0.5;

    // Upper landing (z = 4.5 to 11.5)
    const upperLen = 7.0;
    const upperMesh = new THREE.Mesh(
      new THREE.BoxGeometry(walkwayWidth, 1.2, upperLen),
      cobbleLandingMat
    );
    upperMesh.position.set(0, UPPER_Y - 0.6, FLIGHT1_START_Z + upperLen * 0.5);
    upperMesh.receiveShadow = true;
    this.group.add(upperMesh);

    // Mid landing (z = -0.3 to -5.7)
    const midLen = FLIGHT1_END_Z - FLIGHT2_START_Z; // 5.4
    const midMesh = new THREE.Mesh(
      new THREE.BoxGeometry(walkwayWidth, 1.2, midLen),
      cobbleLandingMat
    );
    midMesh.position.set(0, MID_Y - 0.6, (FLIGHT1_END_Z + FLIGHT2_START_Z) * 0.5);
    midMesh.receiveShadow = true;
    this.group.add(midMesh);

    // Lower alley & distant cross-street floor (z = -10.5 to -30.5)
    const lowerLen = 20.0;
    const lowerMesh = new THREE.Mesh(
      new THREE.BoxGeometry(walkwayWidth + 14.0, 1.0, lowerLen),
      cobbleLandingMat
    );
    lowerMesh.position.set(0, LOWER_Y - 0.5, FLIGHT2_END_Z - lowerLen * 0.5);
    lowerMesh.receiveShadow = true;
    this.group.add(lowerMesh);

    // Individual cobbled stone steps with gleaming wet granite nosing edges (instanced!)
    const steps = getSteps();
    const stepNosingGeom = new THREE.BoxGeometry(walkwayWidth - 0.35, 0.065, 0.14);
    const nosingMatrices: THREE.Matrix4[] = [];
    const tmpM = new THREE.Matrix4();

    // Top landing edges
    nosingMatrices.push(tmpM.makeTranslation(0, UPPER_Y - 0.025, FLIGHT1_START_Z + 0.04).clone());
    nosingMatrices.push(tmpM.makeTranslation(0, MID_Y - 0.025, FLIGHT2_START_Z + 0.04).clone());

    for (const s of steps) {
      const depth = s.zStart - s.zEnd;
      const zMid = (s.zStart + s.zEnd) * 0.5;
      const blockH = 0.85;
      const stepMesh = new THREE.Mesh(
        new THREE.BoxGeometry(walkwayWidth, blockH, depth + 0.06),
        cobbleStepMat
      );
      stepMesh.position.set(0, s.y - blockH * 0.5, zMid);
      stepMesh.receiveShadow = true;
      this.group.add(stepMesh);

      nosingMatrices.push(tmpM.makeTranslation(0, s.y - 0.025, s.zEnd + 0.05).clone());
    }

    const nosingInst = new THREE.InstancedMesh(stepNosingGeom, wetGraniteMat, nosingMatrices.length);
    nosingMatrices.forEach((m, i) => nosingInst.setMatrixAt(i, m));
    nosingInst.instanceMatrix.needsUpdate = true;
    nosingInst.receiveShadow = true;
    this.group.add(nosingInst);

    // Side granite curbs & iron drainage grates (instanced!)
    const curbGeom = new THREE.BoxGeometry(0.28, 0.38, 1.65);
    const grateGeom = new THREE.BoxGeometry(0.24, 0.025, 0.55);
    const curbMatrices: THREE.Matrix4[] = [];
    const grateMatrices: THREE.Matrix4[] = [];

    for (const side of [-1, 1] as const) {
      for (let z = 10.0; z >= -20.0; z -= 1.6) {
        const y = getSmoothAlleyElevation(z);
        curbMatrices.push(tmpM.makeTranslation(side * (ALLEY_HALF_WIDTH - 0.08), y - 0.06, z).clone());
      }

      for (const gz of [6.5, -1.5, -4.6, -12.0, -16.5]) {
        const gy = getSmoothAlleyElevation(gz);
        grateMatrices.push(tmpM.makeTranslation(side * (ALLEY_HALF_WIDTH - 0.34), gy + 0.008, gz).clone());
      }
    }

    const curbInst = new THREE.InstancedMesh(curbGeom, wetGraniteMat, curbMatrices.length);
    curbMatrices.forEach((m, i) => curbInst.setMatrixAt(i, m));
    curbInst.instanceMatrix.needsUpdate = true;
    curbInst.receiveShadow = true;
    this.group.add(curbInst);

    const grateInst = new THREE.InstancedMesh(grateGeom, darkMetalMat, grateMatrices.length);
    grateMatrices.forEach((m, i) => grateInst.setMatrixAt(i, m));
    grateInst.instanceMatrix.needsUpdate = true;
    this.group.add(grateInst);
  }

  private buildStorefronts(
    darkTimberMat: THREE.Material,
    beamTimberMat: THREE.Material,
    plinthStoneMat: THREE.Material,
    roofTileMat: THREE.Material,
    darkMetalMat: THREE.Material,
    crateWoodMat: THREE.Material,
    ceramicMat: THREE.Material,
    shojiTex: { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture }
  ): void {
    // Shared reusable geometries (detailed slatted crate + andon signboard frame)
    const postGeom = new THREE.BoxGeometry(0.18, 1.0, 0.18);
    const slatGeom = new THREE.BoxGeometry(0.05, 1.65, 0.055);
    const rafterGeom = new THREE.BoxGeometry(1.0, 0.075, 0.085);
    const pipeGeom = new THREE.CylinderGeometry(0.038, 0.038, 1.0, 8);
    const jarGeom = new THREE.CylinderGeometry(0.14, 0.11, 0.48, 12);

    // Crafted slatted wooden sake crate (merged into 1 geometry)
    const buildSlattedCrate = (): THREE.BufferGeometry => {
      const parts: THREE.BufferGeometry[] = [];
      const core = new THREE.BoxGeometry(0.46, 0.34, 0.36);
      parts.push(core);
      for (const sx of [-0.23, 0.23]) {
        for (const sz of [-0.18, 0.18]) {
          const corner = new THREE.BoxGeometry(0.055, 0.38, 0.055);
          corner.translate(sx, 0, sz);
          parts.push(corner);
        }
      }
      for (const sy of [-0.14, 0, 0.14]) {
        const railF = new THREE.BoxGeometry(0.52, 0.06, 0.03);
        railF.translate(0, sy, 0.195);
        parts.push(railF);
        const railB = new THREE.BoxGeometry(0.52, 0.06, 0.03);
        railB.translate(0, sy, -0.195);
        parts.push(railB);
        const railL = new THREE.BoxGeometry(0.03, 0.06, 0.41);
        railL.translate(-0.245, sy, 0);
        parts.push(railL);
        const railR = new THREE.BoxGeometry(0.03, 0.06, 0.41);
        railR.translate(0.245, sy, 0);
        parts.push(railR);
      }
      const merged = mergeIndexedGeometries(parts);
      parts.forEach((g) => g.dispose());
      return merged;
    };
    const crateGeom = buildSlattedCrate();

    // Crafted slim Japanese standing andon lantern-signboard frame (with pitched roof cap)
    const buildAndonFrame = (): THREE.BufferGeometry => {
      const parts: THREE.BufferGeometry[] = [];
      const base = new THREE.BoxGeometry(0.32, 0.07, 0.44);
      base.translate(0, 0.035, 0);
      parts.push(base);
      for (const sx of [-0.13, 0.13]) {
        for (const sz of [-0.19, 0.19]) {
          const leg = new THREE.BoxGeometry(0.038, 0.92, 0.038);
          leg.translate(sx, 0.48, sz);
          parts.push(leg);
        }
      }
      const roof = new THREE.ConeGeometry(0.34, 0.16, 4);
      roof.rotateY(Math.PI / 4);
      roof.scale(0.85, 1.0, 1.15);
      roof.translate(0, 1.0, 0);
      parts.push(roof);
      const merged = mergeIndexedGeometries(parts);
      parts.forEach((g) => g.dispose());
      return merged;
    };
    const andonFrameGeom = buildAndonFrame();
    const andonTex = createAndonTexture();
    const andonFaceGeom = new THREE.BoxGeometry(0.24, 0.64, 0.34);
    const andonFaceMat = new THREE.MeshStandardMaterial({
      map: andonTex.map,
      emissive: new THREE.Color(0xff9b3d),
      emissiveMap: andonTex.emissiveMap,
      emissiveIntensity: 1.35,
      roughness: 0.65,
    });

    // Collect instanced transforms for rafters, upper koshi slats, columns, and pipes
    const rafterMatrices: THREE.Matrix4[] = [];
    const slatMatrices: THREE.Matrix4[] = [];
    const postMatrices: THREE.Matrix4[] = [];
    const pipeMatrices: THREE.Matrix4[] = [];
    const tempMat = new THREE.Matrix4();
    const tempQuat = new THREE.Quaternion();
    const tempPos = new THREE.Vector3();
    const tempScale = new THREE.Vector3();
    const tempEuler = new THREE.Euler();

    for (const bay of STOREFRONT_BAYS) {
      const bayGroup = new THREE.Group();
      const wallX = bay.side * (ALLEY_HALF_WIDTH + 0.08);
      const inward = -bay.side; // points toward alley center (X=0)
      const buildingDepth = 3.2;
      const bodyCenterX = wallX + bay.side * (buildingDepth * 0.5);

      // 1. Stone foundation plinth extending deep below any neighboring step
      const plinthH = 1.6;
      const plinth = new THREE.Mesh(
        new THREE.BoxGeometry(buildingDepth + 0.12, plinthH, bay.width + 0.08),
        plinthStoneMat
      );
      plinth.position.set(bodyCenterX, bay.baseY - plinthH * 0.5 + 0.25, bay.zCenter);
      plinth.receiveShadow = true;
      bayGroup.add(plinth);

      // 2. Main two-story dark weathered timber building volume
      const mainBody = new THREE.Mesh(
        new THREE.BoxGeometry(buildingDepth, bay.height, bay.width),
        darkTimberMat
      );
      mainBody.position.set(bodyCenterX, bay.baseY + bay.height * 0.5 + 0.15, bay.zCenter);
      mainBody.castShadow = true;
      mainBody.receiveShadow = true;
      bayGroup.add(mainBody);

      // 3. Structural timber columns (instanced) & horizontal lintels along the facade
      for (const zOff of [-bay.width * 0.48, 0, bay.width * 0.48]) {
        tempPos.set(wallX + inward * 0.04, bay.baseY + bay.height * 0.5 + 0.15, bay.zCenter + zOff);
        tempQuat.identity();
        tempScale.set(1, bay.height + 0.2, 1);
        tempMat.compose(tempPos, tempQuat, tempScale);
        postMatrices.push(tempMat.clone());
      }

      // Horizontal fascia/beam bands
      for (const hOff of [bay.eaveHeight + 0.08, bay.height - 0.15]) {
        const beam = new THREE.Mesh(
          new THREE.BoxGeometry(0.22, 0.18, bay.width + 0.12),
          beamTimberMat
        );
        beam.position.set(wallX + inward * 0.05, bay.baseY + hOff, bay.zCenter);
        bayGroup.add(beam);
      }

      // 4. Ground-floor warm backlit shoji / lattice storefront window
      const winW = bay.width * 0.72;
      const winH = 2.05;
      const groundShojiMat = new THREE.MeshStandardMaterial({
        map: shojiTex.map,
        emissive: new THREE.Color(0xff9438),
        emissiveMap: shojiTex.emissiveMap,
        emissiveIntensity: bay.windowGlow * 0.92,
        roughness: 0.46,
        metalness: 0.02,
      });
      const groundWin = new THREE.Mesh(new THREE.PlaneGeometry(winW, winH), groundShojiMat);
      groundWin.position.set(wallX + inward * 0.025, bay.baseY + 1.28, bay.zCenter);
      groundWin.rotation.y = bay.side === -1 ? Math.PI / 2 : -Math.PI / 2;
      bayGroup.add(groundWin);

      // 5. Overhanging ground-floor tiled eave / awning with exposed rafters & gutter
      const eavePitch = 0.26; // radians sloped downward toward alley center
      const eaveSlopeLen = bay.eaveDepth / Math.cos(eavePitch) + 0.12;
      const eaveRoof = new THREE.Mesh(
        new THREE.BoxGeometry(eaveSlopeLen, 0.11, bay.width + 0.16),
        roofTileMat
      );
      const eaveMidX = wallX + inward * (bay.eaveDepth * 0.5);
      const eaveMidY = bay.baseY + bay.eaveHeight + 0.06;
      eaveRoof.position.set(eaveMidX, eaveMidY, bay.zCenter);
      eaveRoof.rotation.z = bay.side === -1 ? -eavePitch : eavePitch;
      eaveRoof.castShadow = true;
      eaveRoof.receiveShadow = true;
      bayGroup.add(eaveRoof);

      // Rain gutter along outer drip edge of eave
      const dripX = wallX + inward * (bay.eaveDepth + 0.04);
      const dripY = eaveMidY - Math.sin(eavePitch) * (eaveSlopeLen * 0.5) - 0.04;
      const gutter = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, 0.09, bay.width + 0.18),
        darkMetalMat
      );
      gutter.position.set(dripX, dripY, bay.zCenter);
      bayGroup.add(gutter);

      // Vertical metal downspout (instanced) on corner of each storefront
      const downspoutH = bay.eaveHeight + 0.4;
      tempPos.set(
        wallX + inward * 0.09,
        bay.baseY + downspoutH * 0.5 - 0.15,
        bay.zCenter + bay.width * 0.45
      );
      tempQuat.identity();
      tempScale.set(1, downspoutH, 1);
      tempMat.compose(tempPos, tempQuat, tempScale);
      pipeMatrices.push(tempMat.clone());

      // Instanced exposed wooden rafters under the eave
      const rafterCount = 7;
      for (let r = 0; r < rafterCount; r++) {
        const rz = bay.zCenter + ((r / (rafterCount - 1)) - 0.5) * (bay.width - 0.35);
        tempPos.set(eaveMidX, eaveMidY - 0.09, rz);
        tempEuler.set(0, 0, bay.side === -1 ? -eavePitch : eavePitch);
        tempQuat.setFromEuler(tempEuler);
        tempScale.set(eaveSlopeLen * 0.94, 1, 1);
        tempMat.compose(tempPos, tempQuat, tempScale);
        rafterMatrices.push(tempMat.clone());
      }

      // 6. Upper-story glowing window + wooden koshi lattice screen + upper overhanging roof eave
      const upperWinW = bay.width * 0.58;
      const upperWinH = 1.45;
      const upperShojiMat = new THREE.MeshStandardMaterial({
        map: shojiTex.map,
        emissive: new THREE.Color(0xff9238),
        emissiveMap: shojiTex.emissiveMap,
        emissiveIntensity: bay.upperWindowGlow * 1.15,
        roughness: 0.5,
      });
      const upperWin = new THREE.Mesh(new THREE.PlaneGeometry(upperWinW, upperWinH), upperShojiMat);
      const upperWinY = bay.baseY + bay.eaveHeight + 1.55;
      upperWin.position.set(wallX + inward * 0.025, upperWinY, bay.zCenter);
      upperWin.rotation.y = bay.side === -1 ? Math.PI / 2 : -Math.PI / 2;
      bayGroup.add(upperWin);

      // Vertical wooden koshi privacy slats & balcony sill in front of upper window
      const sill = new THREE.Mesh(
        new THREE.BoxGeometry(0.26, 0.1, upperWinW + 0.5),
        beamTimberMat
      );
      sill.position.set(wallX + inward * 0.14, upperWinY - upperWinH * 0.5 - 0.06, bay.zCenter);
      bayGroup.add(sill);

      const slatCount = 11;
      for (let s = 0; s < slatCount; s++) {
        const sz = bay.zCenter + ((s / (slatCount - 1)) - 0.5) * (upperWinW + 0.25);
        tempPos.set(wallX + inward * 0.16, upperWinY, sz);
        tempQuat.identity();
        tempScale.set(1, 1, 1);
        tempMat.compose(tempPos, tempQuat, tempScale);
        slatMatrices.push(tempMat.clone());
      }

      // Upper roofline overhanging eave framing the midnight sky slot
      const upperEaveDepth = bay.eaveDepth * 0.85;
      const upperEaveLen = upperEaveDepth / Math.cos(0.32) + 0.35;
      const upperRoof = new THREE.Mesh(
        new THREE.BoxGeometry(upperEaveLen, 0.14, bay.width + 0.2),
        roofTileMat
      );
      upperRoof.position.set(
        wallX + inward * (upperEaveDepth * 0.45),
        bay.baseY + bay.height + 0.12,
        bay.zCenter
      );
      upperRoof.rotation.z = bay.side === -1 ? -0.32 : 0.32;
      upperRoof.castShadow = true;
      bayGroup.add(upperRoof);

      // 7. Split fabric noren curtain hanging in doorway
      if (bay.hasNoren) {
        const norenTex = createNorenTexture(bay.norenColor, bay.norenCrest);
        const norenMat = new THREE.MeshStandardMaterial({
          map: norenTex,
          roughness: 0.92,
          side: THREE.DoubleSide,
        });
        const norenRodX = wallX + inward * 0.26;
        const norenRodY = bay.baseY + 2.22;
        const rod = new THREE.Mesh(
          new THREE.CylinderGeometry(0.022, 0.022, 1.85, 8),
          beamTimberMat
        );
        rod.rotation.x = Math.PI / 2;
        rod.position.set(norenRodX, norenRodY, bay.zCenter);
        bayGroup.add(rod);

        const panelGeom = new THREE.PlaneGeometry(0.52, 0.82);
        for (let p = -1; p <= 1; p++) {
          const pivot = new THREE.Group();
          pivot.position.set(norenRodX, norenRodY, bay.zCenter + p * 0.56);

          const panel = new THREE.Mesh(panelGeom, norenMat);
          panel.position.y = -0.42;
          panel.rotation.y = bay.side === -1 ? Math.PI / 2 : -Math.PI / 2;
          pivot.add(panel);

          bayGroup.add(pivot);
          this.norens.push({
            pivot,
            phase: bay.zCenter * 0.5 + p * 0.65 + bay.side,
          });
        }
      }

      // 8. Grounded alley props (wood signboard, stacked sake crates, ceramic umbrella jar)
      const propZ = bay.zCenter + bay.width * 0.31;
      const groundAtProp = getSmoothAlleyElevation(propZ);

      if (bay.hasSignboard) {
        const signGroup = new THREE.Group();
        signGroup.position.set(wallX + inward * 0.42, groundAtProp, propZ);
        signGroup.rotation.y = bay.side === -1 ? 0.2 : -0.2;

        const frame = new THREE.Mesh(andonFrameGeom, beamTimberMat);
        signGroup.add(frame);

        const face = new THREE.Mesh(andonFaceGeom, andonFaceMat);
        face.position.y = 0.52;
        signGroup.add(face);
        bayGroup.add(signGroup);
      }

      if (bay.hasCrates) {
        const crateZ = bay.zCenter - bay.width * 0.32;
        const groundAtCrate = getSmoothAlleyElevation(crateZ);
        const c1 = new THREE.Mesh(crateGeom, crateWoodMat);
        c1.position.set(wallX + inward * 0.38, groundAtCrate + 0.19, crateZ);
        c1.rotation.y = 0.08 * bay.side;
        c1.castShadow = true;
        c1.receiveShadow = true;
        bayGroup.add(c1);

        const c2 = new THREE.Mesh(crateGeom, crateWoodMat);
        c2.position.set(wallX + inward * 0.36, groundAtCrate + 0.57, crateZ + 0.04);
        c2.rotation.y = -0.14 * bay.side;
        c2.castShadow = true;
        bayGroup.add(c2);

        // Ceramic rain/umbrella jar beside the crates
        const jar = new THREE.Mesh(jarGeom, ceramicMat);
        jar.position.set(wallX + inward * 0.34, groundAtCrate + 0.24, crateZ - 0.42);
        bayGroup.add(jar);
      }

      this.group.add(bayGroup);
    }

    // Build InstancedMeshes for rafters, upper wooden koshi slats, columns, and pipes
    const rafterInst = new THREE.InstancedMesh(rafterGeom, beamTimberMat, rafterMatrices.length);
    rafterMatrices.forEach((m, i) => rafterInst.setMatrixAt(i, m));
    rafterInst.instanceMatrix.needsUpdate = true;
    this.group.add(rafterInst);

    const slatInst = new THREE.InstancedMesh(slatGeom, beamTimberMat, slatMatrices.length);
    slatMatrices.forEach((m, i) => slatInst.setMatrixAt(i, m));
    slatInst.instanceMatrix.needsUpdate = true;
    this.group.add(slatInst);

    const postInst = new THREE.InstancedMesh(postGeom, beamTimberMat, postMatrices.length);
    postMatrices.forEach((m, i) => postInst.setMatrixAt(i, m));
    postInst.instanceMatrix.needsUpdate = true;
    this.group.add(postInst);

    const pipeInst = new THREE.InstancedMesh(pipeGeom, darkMetalMat, pipeMatrices.length);
    pipeMatrices.forEach((m, i) => pipeInst.setMatrixAt(i, m));
    pipeInst.instanceMatrix.needsUpdate = true;
    this.group.add(pipeInst);
  }

  private buildOverheadWires(darkMetalMat: THREE.Material): void {
    const wireSpecs = [
      { z1: 6.5, y1: 6.8, z2: 4.8, y2: 6.5, sag: 0.45 },
      { z1: 3.0, y1: 6.1, z2: 1.4, y2: 5.9, sag: 0.55 },
      { z1: -1.2, y1: 5.6, z2: -2.9, y2: 5.75, sag: 0.62 },
      { z1: -5.8, y1: 5.1, z2: -4.3, y2: 5.25, sag: 0.48 },
      { z1: -9.5, y1: 4.8, z2: -11.2, y2: 4.6, sag: 0.52 },
      { z1: -14.2, y1: 4.9, z2: -16.0, y2: 5.1, sag: 0.6 },
    ];

    const halfX = ALLEY_HALF_WIDTH + 0.05;
    for (const w of wireSpecs) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        const x = THREE.MathUtils.lerp(-halfX, halfX, t);
        const z = THREE.MathUtils.lerp(w.z1, w.z2, t);
        const y = THREE.MathUtils.lerp(w.y1, w.y2, t) - Math.sin(t * Math.PI) * w.sag;
        pts.push(new THREE.Vector3(x, y, z));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 14, 0.014, 5, false), darkMetalMat);
      this.group.add(mesh);
    }
  }

  private buildDistantNeonBackdrop(
    darkTimberMat: THREE.Material,
    _cobbleMat: THREE.Material,
    softGlowTex: THREE.CanvasTexture
  ): void {
    const backdropGroup = new THREE.Group();
    backdropGroup.name = 'DistantNeonCrossStreet';

    const farBuildingMat = new THREE.MeshStandardMaterial({
      color: 0x0b0f18,
      roughness: 0.72,
      metalness: 0.12,
    });

    // Dark silhouetted urban buildings across the far cross-street (z = -24 to -28)
    const buildings = [
      { x: -4.8, y: 5.8, z: -25.5, w: 5.2, h: 12.2, d: 3.5 },
      { x: 0.3, y: 6.4, z: -26.4, w: 5.4, h: 13.5, d: 3.5 },
      { x: 5.2, y: 5.5, z: -25.2, w: 4.8, h: 11.6, d: 3.5 },
    ];

    for (const b of buildings) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), farBuildingMat);
      m.position.set(b.x, b.y, b.z);
      backdropGroup.add(m);
    }

    // Subtle dark timber gateway cross-beam near the lower exit framing the neon view
    const archBeam = new THREE.Mesh(new THREE.BoxGeometry(ALLEY_HALF_WIDTH * 2 + 0.6, 0.24, 0.26), darkTimberMat);
    archBeam.position.set(0, 4.95, -19.8);
    backdropGroup.add(archBeam);

    // Distant glowing Cyan & Magenta Neon Signs framed cleanly at the alley mouth
    const neonConfigs = [
      {
        x: -1.42,
        y: 3.1,
        z: -21.2,
        w: 0.88,
        h: 2.75,
        primary: '#1ae6ff',
        accent: '#78f5ff',
        glowColor: 0x18e0ff,
        seed: 101,
        vertical: true,
        flicker: false,
      },
      {
        x: 1.48,
        y: 3.35,
        z: -21.5,
        w: 0.92,
        h: 2.9,
        primary: '#ff2b95',
        accent: '#ff82c4',
        glowColor: 0xff2894,
        seed: 207,
        vertical: true,
        flicker: true,
      },
      {
        x: 0.0,
        y: 4.55,
        z: -22.2,
        w: 2.5,
        h: 0.95,
        primary: '#22d8ff',
        accent: '#ff3aa2',
        glowColor: 0x35c8ff,
        seed: 313,
        vertical: false,
        flicker: false,
      },
      {
        x: -0.55,
        y: 1.75,
        z: -22.4,
        w: 1.55,
        h: 0.65,
        primary: '#ff369e',
        accent: '#28ecff',
        glowColor: 0xff369e,
        seed: 419,
        vertical: false,
        flicker: false,
      },
    ];

    const housingMat = new THREE.MeshStandardMaterial({
      color: 0x090b10,
      roughness: 0.5,
      metalness: 0.6,
    });

    for (let i = 0; i < neonConfigs.length; i++) {
      const nc = neonConfigs[i];
      const tex = createNeonSignTexture(nc.primary, nc.accent, nc.seed, nc.vertical);

      const housing = new THREE.Mesh(new THREE.BoxGeometry(nc.w + 0.1, nc.h + 0.1, 0.16), housingMat);
      housing.position.set(nc.x, nc.y, nc.z - 0.09);
      backdropGroup.add(housing);

      const signMat = new THREE.MeshBasicMaterial({
        map: tex,
        color: new THREE.Color(1.45, 1.45, 1.45), // HDR boost for crisp wet puddle reflections
      });
      const signFace = new THREE.Mesh(new THREE.PlaneGeometry(nc.w, nc.h), signMat);
      signFace.position.set(nc.x, nc.y, nc.z);
      backdropGroup.add(signFace);

      // Atmospheric mist glow halo around each neon sign
      const haloMat = new THREE.SpriteMaterial({
        map: softGlowTex,
        color: nc.glowColor,
        transparent: true,
        opacity: 0.36,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const halo = new THREE.Sprite(haloMat);
      halo.position.set(nc.x, nc.y, nc.z + 0.25);
      halo.scale.set(Math.max(nc.w, nc.h) * 2.1, Math.max(nc.w, nc.h) * 2.1, 1);
      backdropGroup.add(halo);

      this.neons.push({
        material: signMat,
        halo,
        baseOpacity: 0.36,
        phase: i * 1.9,
        flicker: nc.flicker,
      });
    }

    // Subtle Cyan & Magenta PointLights washing the lower wet alley and steps
    const cyanLight = new THREE.PointLight(0x1ce6ff, 14.0, 19.0, 1.55);
    cyanLight.position.set(-2.0, 2.8, -19.8);
    backdropGroup.add(cyanLight);

    const magentaLight = new THREE.PointLight(0xff2c96, 14.0, 19.0, 1.55);
    magentaLight.position.set(2.1, 3.1, -20.5);
    backdropGroup.add(magentaLight);

    this.group.add(backdropGroup);
  }

  public update(elapsedTime: number): void {
    // Gentle breeze sway on doorway noren curtains
    const gust = 0.65 + 0.35 * Math.sin(elapsedTime * 0.55);
    for (const n of this.norens) {
      n.pivot.rotation.z = (0.04 + Math.sin(elapsedTime * 1.65 + n.phase) * 0.065) * gust;
    }

    // Subtle electrical hum & occasional tiny distant neon flicker
    for (const neon of this.neons) {
      let mult = 1.0 + Math.sin(elapsedTime * 2.1 + neon.phase) * 0.03;
      if (neon.flicker) {
        const cycle = Math.sin(elapsedTime * 1.7) * Math.sin(elapsedTime * 19.3);
        if (cycle > 0.93) {
          mult *= 0.68;
        }
      }
      neon.material.color.setScalar(1.45 * mult);
      (neon.halo.material as THREE.SpriteMaterial).opacity = neon.baseOpacity * mult;
    }
  }
}
