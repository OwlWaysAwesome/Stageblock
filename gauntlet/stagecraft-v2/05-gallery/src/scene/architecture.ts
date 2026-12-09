import * as THREE from 'three';
import { setStagecraftMeta } from '@stagecraft/layout';
import type { GalleryMaterials } from './materials';

export interface GalleryArchitecture {
  floor: THREE.Mesh;
  shell: THREE.Group;
  skylightCenter: THREE.Vector3;
  dispose(): void;
}

export const GALLERY_DIMS = {
  width: 12.4, // X: -6.2 .. +6.2
  depth: 12.0, // Z: -6.0 .. +6.0
  height: 4.05, // Ceiling soffit Y (grand gallery proportion, visible in hero frame)
  cofferTopY: 4.88,
  wallThickness: 0.3,
  revealHeight: 0.032,
  topRevealHeight: 0.024,
  skylightMinX: -4.6,
  skylightMaxX: 4.6,
  skylightMinZ: -3.1,
  skylightMaxZ: 1.5,
} as const;

export function createGalleryArchitecture(materials: GalleryMaterials): GalleryArchitecture {
  const geometries: THREE.BufferGeometry[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  const addBox = (
    parent: THREE.Object3D,
    name: string,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    castShadow = true,
    receiveShadow = true,
  ): THREE.Mesh => {
    const geo = trackGeo(new THREE.BoxGeometry(w, h, d));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    parent.add(mesh);
    return mesh;
  };

  // --- 1. Warm Wide-Plank Pale Oak Floor (top flush at y = 0.0) ---
  const floorGeo = trackGeo(
    new THREE.BoxGeometry(GALLERY_DIMS.width + 0.8, 0.16, GALLERY_DIMS.depth + 0.8),
  );
  const floor = new THREE.Mesh(floorGeo, materials.oakFloor);
  floor.name = 'gallery_floor';
  floor.position.set(0, -0.08, 0);
  floor.castShadow = false;
  floor.receiveShadow = true;
  setStagecraftMeta(floor, { role: 'terrain' });

  // --- 2. Enclosing Architectural Shell ---
  const shell = new THREE.Group();
  shell.name = 'gallery_shell';
  setStagecraftMeta(shell, { role: 'support' });

  const {
    width: W,
    depth: D,
    height: H,
    cofferTopY,
    wallThickness: T,
    revealHeight: R,
    topRevealHeight: TR,
    skylightMinX,
    skylightMaxX,
    skylightMinZ,
    skylightMaxZ,
  } = GALLERY_DIMS;

  const halfW = W * 0.5;
  const halfD = D * 0.5;
  const wallH = H - R - TR;
  const wallCenterY = R + wallH * 0.5;
  const revealCenterY = R * 0.5;
  const topRevealY = H - TR * 0.5;

  // Back feature wall (Z = -halfD) — pure uninterrupted matte off-white plaster canvas for skylight shadow play
  addBox(
    shell,
    'wall_back_plaster',
    W + T * 2,
    wallH,
    T,
    0,
    wallCenterY,
    -halfD - T * 0.5,
    materials.plasterWall,
    true,
    true,
  );
  addBox(
    shell,
    'reveal_back_bot',
    W + 0.08,
    R,
    0.04,
    0,
    revealCenterY,
    -halfD - 0.04,
    materials.darkBronzeReveal,
    false,
    true,
  );
  addBox(
    shell,
    'reveal_back_top',
    W + 0.08,
    TR,
    0.04,
    0,
    topRevealY,
    -halfD - 0.04,
    materials.darkBronzeReveal,
    false,
    true,
  );

  // Front wall behind landing camera (Z = +halfD)
  addBox(
    shell,
    'wall_front_plaster',
    W + T * 2,
    wallH,
    T,
    0,
    wallCenterY,
    halfD + T * 0.5,
    materials.plasterWall,
    true,
    true,
  );
  addBox(
    shell,
    'reveal_front_bot',
    W + 0.08,
    R,
    0.04,
    0,
    revealCenterY,
    halfD + 0.04,
    materials.darkBronzeReveal,
    false,
    true,
  );
  addBox(
    shell,
    'reveal_front_top',
    W + 0.08,
    TR,
    0.04,
    0,
    topRevealY,
    halfD + 0.04,
    materials.darkBronzeReveal,
    false,
    true,
  );

  // Right wall (X = +halfW)
  addBox(
    shell,
    'wall_right_plaster',
    T,
    wallH,
    D,
    halfW + T * 0.5,
    wallCenterY,
    0,
    materials.plasterWall,
    true,
    true,
  );
  addBox(
    shell,
    'reveal_right_bot',
    0.04,
    R,
    D + 0.04,
    halfW + 0.04,
    revealCenterY,
    0,
    materials.darkBronzeReveal,
    false,
    true,
  );
  addBox(
    shell,
    'reveal_right_top',
    0.04,
    TR,
    D + 0.04,
    halfW + 0.04,
    topRevealY,
    0,
    materials.darkBronzeReveal,
    false,
    true,
  );

  // Left wall (X = -halfW) with recessed contemporary museum doorway portal (z in [-3.4, -1.5], h = 3.05m)
  const portalZMin = -3.4;
  const portalZMax = -1.5;
  const portalW = portalZMax - portalZMin;
  const portalCenterZ = (portalZMin + portalZMax) * 0.5;
  const portalH = 3.05;

  const leftNorthLen = portalZMin - -halfD;
  addBox(
    shell,
    'wall_left_north',
    T,
    wallH,
    leftNorthLen,
    -halfW - T * 0.5,
    wallCenterY,
    -halfD + leftNorthLen * 0.5,
    materials.plasterWall,
    true,
    true,
  );
  addBox(
    shell,
    'reveal_left_north',
    0.04,
    R,
    leftNorthLen,
    -halfW - 0.04,
    revealCenterY,
    -halfD + leftNorthLen * 0.5,
    materials.darkBronzeReveal,
    false,
    true,
  );

  const leftSouthLen = halfD - portalZMax;
  addBox(
    shell,
    'wall_left_south',
    T,
    wallH,
    leftSouthLen,
    -halfW - T * 0.5,
    wallCenterY,
    portalZMax + leftSouthLen * 0.5,
    materials.plasterWall,
    true,
    true,
  );
  addBox(
    shell,
    'reveal_left_south',
    0.04,
    R,
    leftSouthLen,
    -halfW - 0.04,
    revealCenterY,
    portalZMax + leftSouthLen * 0.5,
    materials.darkBronzeReveal,
    false,
    true,
  );

  const headerH = H - TR - portalH;
  addBox(
    shell,
    'wall_left_portal_header',
    T,
    headerH,
    portalW,
    -halfW - T * 0.5,
    portalH + headerH * 0.5,
    portalCenterZ,
    materials.plasterWall,
    true,
    true,
  );
  addBox(
    shell,
    'reveal_left_top',
    0.04,
    TR,
    D + 0.04,
    -halfW - 0.04,
    topRevealY,
    0,
    materials.darkBronzeReveal,
    false,
    true,
  );

  // Dark bronze shadow-jamb surround for doorway portal
  const jambThick = 0.032;
  addBox(
    shell,
    'portal_jamb_north',
    T + 0.01,
    portalH,
    jambThick,
    -halfW - T * 0.5,
    portalH * 0.5,
    portalZMin + jambThick * 0.5,
    materials.darkBronzeReveal,
    true,
    true,
  );
  addBox(
    shell,
    'portal_jamb_south',
    T + 0.01,
    portalH,
    jambThick,
    -halfW - T * 0.5,
    portalH * 0.5,
    portalZMax - jambThick * 0.5,
    materials.darkBronzeReveal,
    true,
    true,
  );
  addBox(
    shell,
    'portal_jamb_top',
    T + 0.01,
    jambThick,
    portalW - jambThick * 2,
    -halfW - T * 0.5,
    portalH - jambThick * 0.5,
    portalCenterZ,
    materials.darkBronzeReveal,
    true,
    true,
  );

  // Adjacent gallery vestibule alcove beyond the portal
  const alcoveDepth = 1.4;
  addBox(
    shell,
    'alcove_back_wall',
    0.2,
    portalH + 0.2,
    portalW + 0.4,
    -halfW - T - alcoveDepth,
    (portalH + 0.2) * 0.5,
    portalCenterZ,
    materials.plasterWall,
    false,
    true,
  );
  addBox(
    shell,
    'alcove_side_north',
    alcoveDepth,
    portalH + 0.2,
    0.2,
    -halfW - T - alcoveDepth * 0.5,
    (portalH + 0.2) * 0.5,
    portalZMin - 0.1,
    materials.plasterWall,
    false,
    true,
  );
  addBox(
    shell,
    'alcove_side_south',
    alcoveDepth,
    portalH + 0.2,
    0.2,
    -halfW - T - alcoveDepth * 0.5,
    (portalH + 0.2) * 0.5,
    portalZMax + 0.1,
    materials.plasterWall,
    false,
    true,
  );
  addBox(
    shell,
    'alcove_ceiling',
    alcoveDepth + 0.2,
    0.16,
    portalW + 0.4,
    -halfW - T - alcoveDepth * 0.5,
    portalH + 0.08,
    portalCenterZ,
    materials.plasterWall,
    false,
    true,
  );
  addBox(
    shell,
    'alcove_floor',
    alcoveDepth + T,
    0.16,
    portalW + 0.2,
    -halfW - (alcoveDepth + T) * 0.5,
    -0.08,
    portalCenterZ,
    materials.oakFloor,
    false,
    true,
  );

  // --- 3. Ceiling Perimeter Soffit + Deep Coffered Architectural Skylight ---
  const soffitThick = 0.24;
  const soffitY = H + soffitThick * 0.5;
  const skyW = skylightMaxX - skylightMinX;
  const skyD = skylightMaxZ - skylightMinZ;
  const skyCenterX = (skylightMinX + skylightMaxX) * 0.5;
  const skyCenterZ = (skylightMinZ + skylightMaxZ) * 0.5;

  const northSoffitD = skylightMinZ - -halfD + T;
  addBox(
    shell,
    'ceiling_soffit_north',
    W + T * 2,
    soffitThick,
    northSoffitD,
    0,
    soffitY,
    -halfD - T + northSoffitD * 0.5,
    materials.plasterWall,
    true,
    true,
  );
  const southSoffitD = halfD - skylightMaxZ + T;
  addBox(
    shell,
    'ceiling_soffit_south',
    W + T * 2,
    soffitThick,
    southSoffitD,
    0,
    soffitY,
    skylightMaxZ + southSoffitD * 0.5,
    materials.plasterWall,
    true,
    true,
  );
  const westSoffitW = skylightMinX - -halfW + T;
  addBox(
    shell,
    'ceiling_soffit_west',
    westSoffitW,
    soffitThick,
    skyD,
    -halfW - T + westSoffitW * 0.5,
    soffitY,
    skyCenterZ,
    materials.plasterWall,
    true,
    true,
  );
  const eastSoffitW = halfW - skylightMaxX + T;
  addBox(
    shell,
    'ceiling_soffit_east',
    eastSoffitW,
    soffitThick,
    skyD,
    skylightMaxX + eastSoffitW * 0.5,
    soffitY,
    skyCenterZ,
    materials.plasterWall,
    true,
    true,
  );

  // Skylight light-well coffer walls
  const cofferH = cofferTopY - (H + soffitThick);
  const cofferY = H + soffitThick + cofferH * 0.5;
  const cofferWallT = 0.18;
  addBox(
    shell,
    'skylight_coffer_north',
    skyW + cofferWallT * 2,
    cofferH,
    cofferWallT,
    skyCenterX,
    cofferY,
    skylightMinZ - cofferWallT * 0.5,
    materials.plasterWall,
    true,
    true,
  );
  addBox(
    shell,
    'skylight_coffer_south',
    skyW + cofferWallT * 2,
    cofferH,
    cofferWallT,
    skyCenterX,
    cofferY,
    skylightMaxZ + cofferWallT * 0.5,
    materials.plasterWall,
    true,
    true,
  );
  addBox(
    shell,
    'skylight_coffer_west',
    cofferWallT,
    cofferH,
    skyD,
    skylightMinX - cofferWallT * 0.5,
    cofferY,
    skyCenterZ,
    materials.plasterWall,
    true,
    true,
  );
  addBox(
    shell,
    'skylight_coffer_east',
    cofferWallT,
    cofferH,
    skyD,
    skylightMaxX + cofferWallT * 0.5,
    cofferY,
    skyCenterZ,
    materials.plasterWall,
    true,
    true,
  );

  // Architectural louvered daylight baffles inside skylight coffer
  const baffleCount = 11;
  const baffleH = 0.36;
  const baffleThick = 0.048;
  const baffleY = H + 0.22;
  for (let i = 0; i < baffleCount; i++) {
    const t = (i + 1) / (baffleCount + 1);
    const bx = skylightMinX + t * skyW;
    addBox(
      shell,
      `skylight_baffle_${i}`,
      baffleThick,
      baffleH,
      skyD - 0.02,
      bx,
      baffleY,
      skyCenterZ,
      materials.plasterWall,
      true,
      true,
    );
  }
  for (const rz of [skyCenterZ - 1.15, skyCenterZ + 1.15]) {
    addBox(
      shell,
      `skylight_tie_${rz < skyCenterZ ? 'n' : 's'}`,
      skyW - 0.02,
      0.085,
      0.045,
      skyCenterX,
      baffleY + 0.13,
      rz,
      materials.plasterWall,
      true,
      true,
    );
  }

  // Frosted luminous skylight diffuser glazing at top of coffer (castShadow = false so sunlight passes through)
  addBox(
    shell,
    'skylight_diffuser_glass',
    skyW,
    0.04,
    skyD,
    skyCenterX,
    cofferTopY - 0.02,
    skyCenterZ,
    materials.skylightDiffuser,
    false,
    false,
  );

  // --- 4. Minimalist Recessed Museum Track Rails & Cylindrical Fixtures ---
  const trackRailPositions = [-4.0, 2.35];
  const trackLength = 8.8;
  for (let r = 0; r < trackRailPositions.length; r++) {
    const tz = trackRailPositions[r];
    addBox(
      shell,
      `ceiling_track_rail_${r}`,
      trackLength,
      0.016,
      0.038,
      0,
      H - 0.008,
      tz,
      materials.matteBlackMetal,
      false,
      false,
    );
  }

  const spotHeadGeo = trackGeo(new THREE.CylinderGeometry(0.034, 0.034, 0.13, 18));
  const spotStemGeo = trackGeo(new THREE.CylinderGeometry(0.01, 0.01, 0.055, 10));
  const spotConfigs: Array<{ pos: [number, number, number]; aim: [number, number, number] }> = [
    { pos: [-2.75, H - 0.045, 2.35], aim: [-2.55, 1.3, -1.65] },
    { pos: [0.0, H - 0.045, 2.35], aim: [0.0, 1.35, -2.45] },
    { pos: [2.75, H - 0.045, 2.35], aim: [2.55, 1.35, -1.65] },
    { pos: [-2.55, H - 0.045, -4.0], aim: [-2.55, 1.2, -1.65] },
    { pos: [0.0, H - 0.045, -4.0], aim: [0.0, 1.3, -2.45] },
    { pos: [2.55, H - 0.045, -4.0], aim: [2.55, 1.3, -1.65] },
  ];

  const aimDir = new THREE.Vector3();
  const upVec = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < spotConfigs.length; i++) {
    const cfg = spotConfigs[i];
    const fixture = new THREE.Group();
    fixture.name = `track_fixture_${i}`;
    fixture.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2]);

    const stem = new THREE.Mesh(spotStemGeo, materials.matteBlackMetal);
    stem.position.y = 0.018;
    fixture.add(stem);

    const head = new THREE.Mesh(spotHeadGeo, materials.matteBlackMetal);
    head.position.y = -0.038;
    aimDir
      .set(cfg.aim[0] - cfg.pos[0], cfg.aim[1] - cfg.pos[1], cfg.aim[2] - cfg.pos[2])
      .normalize();
    head.quaternion.setFromUnitVectors(upVec, aimDir);
    head.castShadow = false;
    head.receiveShadow = false;
    fixture.add(head);

    shell.add(fixture);
  }

  return {
    floor,
    shell,
    skylightCenter: new THREE.Vector3(skyCenterX, cofferTopY - 0.08, skyCenterZ),
    dispose(): void {
      for (const g of geometries) {
        g.dispose();
      }
    },
  };
}
