import * as THREE from 'three';
import {
  createConcreteTextures,
  createContactShadowTexture,
  createOakBenchTextures,
  createOakFloorTextures,
  createPlasterTextures,
  createWallTitleTexture,
} from './textures';

export interface GalleryArchitecture {
  group: THREE.Group;
  concreteMaterial: THREE.MeshStandardMaterial;
  contactShadowTexture: THREE.CanvasTexture;
}

function createSkylightDiffuserTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not create skylight diffuser canvas');
  }

  // Soft diffused overcast daylight with subtle warm solar bias toward upper-right (+X, +Z)
  const grad = ctx.createLinearGradient(0, 0, 512, 512);
  grad.addColorStop(0.0, '#eef3f9');
  grad.addColorStop(0.55, '#f7f8fa');
  grad.addColorStop(1.0, '#fffaf0');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle architectural frosted glass mullion seams
  ctx.strokeStyle = 'rgba(210, 214, 218, 0.32)';
  ctx.lineWidth = 2;
  for (let i = 1; i < 4; i++) {
    const p = (i / 4) * 512;
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(512, p);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createTrackSpotlight(
  housingMat: THREE.Material,
  darkMat: THREE.Material,
  lensMat: THREE.Material,
  position: THREE.Vector3,
  target: THREE.Vector3
): THREE.Group {
  const fixture = new THREE.Group();
  fixture.position.copy(position);

  // Track adapter stem
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.09, 12), darkMat);
  stem.position.y = -0.045;
  fixture.add(stem);

  // Pivoting head group aimed at target
  const head = new THREE.Group();
  head.position.y = -0.105;

  // Cylindrical spotlight body (aligned along +Z so lookAt points the lens toward target)
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.165, 20), housingMat);
  body.rotation.x = Math.PI / 2;
  head.add(body);

  // Recessed black anti-glare snoot ring
  const snoot = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.02, 18), darkMat);
  snoot.rotation.x = Math.PI / 2;
  snoot.position.z = 0.078;
  head.add(snoot);

  // Warm luminous optical lens
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.031, 18), lensMat);
  lens.position.z = 0.084;
  head.add(lens);

  fixture.add(head);

  // Compute local target orientation
  const worldHeadPos = position.clone().add(new THREE.Vector3(0, -0.105, 0));
  head.lookAt(target.clone().sub(worldHeadPos).add(head.position));

  return fixture;
}

export function buildGalleryArchitecture(maxAnisotropy: number): GalleryArchitecture {
  const group = new THREE.Group();
  group.name = 'GalleryArchitecture';

  const oakFloorTex = createOakFloorTextures(maxAnisotropy);
  const oakBenchTex = createOakBenchTextures(maxAnisotropy);
  const plasterTex = createPlasterTextures(maxAnisotropy);
  const concreteTex = createConcreteTextures(maxAnisotropy);
  const contactShadowTexture = createContactShadowTexture();

  // Materials
  const floorMat = new THREE.MeshStandardMaterial({
    map: oakFloorTex.map,
    roughnessMap: oakFloorTex.roughnessMap,
    bumpMap: oakFloorTex.bumpMap,
    bumpScale: 0.008,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.65,
  });

  const plasterMat = new THREE.MeshStandardMaterial({
    color: 0xf1ede5,
    map: plasterTex.map,
    roughnessMap: plasterTex.roughnessMap,
    bumpMap: plasterTex.bumpMap,
    bumpScale: 0.006,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.4,
  });

  const ceilingPlasterMat = new THREE.MeshStandardMaterial({
    color: 0xf3f0e9,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.38,
  });

  const louverMat = new THREE.MeshStandardMaterial({
    color: 0xf2efe9,
    roughness: 0.86,
    metalness: 0.02,
    envMapIntensity: 0.45,
  });

  const concreteMaterial = new THREE.MeshStandardMaterial({
    color: 0xcbc7bf,
    map: concreteTex.map,
    roughnessMap: concreteTex.roughnessMap,
    bumpMap: concreteTex.bumpMap,
    bumpScale: 0.007,
    roughness: 1.0,
    metalness: 0.02,
    envMapIntensity: 0.5,
  });

  const benchOakMat = new THREE.MeshStandardMaterial({
    map: oakBenchTex.map,
    roughnessMap: oakBenchTex.roughnessMap,
    bumpMap: oakBenchTex.bumpMap,
    bumpScale: 0.006,
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.65,
  });

  const shadowRevealMat = new THREE.MeshStandardMaterial({
    color: 0x4d4740,
    roughness: 0.92,
    metalness: 0.05,
  });

  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x232325,
    roughness: 0.48,
    metalness: 0.78,
  });

  const trackHousingMat = new THREE.MeshStandardMaterial({
    color: 0xf2f0eb,
    roughness: 0.42,
    metalness: 0.15,
  });

  const spotLensMat = new THREE.MeshBasicMaterial({
    color: 0xfff5e4,
  });

  // Room dimensions (Z spans -5.5 to +7.1 for serene museum viewing depth)
  const roomW = 14.0; // X: -7 to +7
  const zBack = -5.5;
  const zFront = 7.1;
  const roomD = zFront - zBack; // 12.6m
  const zCenter = (zBack + zFront) / 2; // +0.8
  const roomH = 4.95;
  const shadowGapH = 0.024;

  // 1. Wide-plank pale oak floor (extending seamlessly into adjoining right alcove)
  const floorGeo = new THREE.PlaneGeometry(roomW + 3.4, roomD);
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(1.7, 0, zCenter);
  floor.receiveShadow = true;
  group.add(floor);

  // Subtle brushed-aluminum architectural linear floor diffuser near left wall
  const grilleMat = new THREE.MeshStandardMaterial({
    color: 0x9e9b95,
    roughness: 0.36,
    metalness: 0.72,
  });
  const grilleFrame = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.004, 1.85), grilleMat);
  grilleFrame.position.set(-6.52, 0.002, 0.4);
  grilleFrame.receiveShadow = true;
  group.add(grilleFrame);

  for (let i = -1; i <= 1; i++) {
    const slot = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.005, 1.76), shadowRevealMat);
    slot.position.set(-6.52 + i * 0.036, 0.0025, 0.4);
    group.add(slot);
  }

  // Helper to add a plaster wall panel elevated above the 3.6cm architectural shadow-gap reveal
  const addWallSegment = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    cast = true
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), plasterMat);
    mesh.position.set(x, y, z);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  const wallThick = 0.42;
  const elevatedH = roomH - shadowGapH;
  const elevatedY = shadowGapH + elevatedH / 2;

  // 2. Back exhibition wall (Z = -5.5)
  addWallSegment(roomW + wallThick * 2, elevatedH, wallThick, 0, elevatedY, zBack - wallThick / 2);
  // Shadow-gap recessed plinth strip behind back wall
  const backShadowStrip = new THREE.Mesh(
    new THREE.BoxGeometry(roomW + 0.1, shadowGapH, 0.04),
    shadowRevealMat
  );
  backShadowStrip.position.set(0, shadowGapH / 2, zBack - 0.025);
  group.add(backShadowStrip);

  // 3. Front wall behind camera (Z = +7.1)
  addWallSegment(roomW + wallThick * 2, elevatedH, wallThick, 0, elevatedY, zFront + wallThick / 2);
  const frontShadowStrip = new THREE.Mesh(
    new THREE.BoxGeometry(roomW + 0.1, shadowGapH, 0.04),
    shadowRevealMat
  );
  frontShadowStrip.position.set(0, shadowGapH / 2, zFront + 0.025);
  group.add(frontShadowStrip);

  // 4. Left exhibition wall (X = -7.0)
  addWallSegment(wallThick, elevatedH, roomD, -roomW / 2 - wallThick / 2, elevatedY, zCenter);
  const leftShadowStrip = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, shadowGapH, roomD + 0.1),
    shadowRevealMat
  );
  leftShadowStrip.position.set(-roomW / 2 - 0.025, shadowGapH / 2, zCenter);
  group.add(leftShadowStrip);

  // Minimalist exhibition typography decal on the left plaster wall
  const wallTitleTex = createWallTitleTexture(maxAnisotropy);
  const wallTitleMat = new THREE.MeshBasicMaterial({
    map: wallTitleTex,
    transparent: true,
    depthWrite: false,
  });
  const wallTitleMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.975), wallTitleMat);
  wallTitleMesh.rotation.y = Math.PI / 2;
  wallTitleMesh.position.set(-roomW / 2 + 0.004, 2.02, -1.8);
  group.add(wallTitleMesh);

  // 5. Right architectural wall (X = +7.0) with full-height museum portal opening into adjoining gallery alcove
  // Portal Z span: -3.4 to -1.1 (width 2.3m), height 3.65m
  const portalZMin = -3.4;
  const portalZMax = -1.1;
  const portalH = 3.65;
  const rightWallX = roomW / 2 + wallThick / 2;

  // Back pier (Z from zBack to -3.4)
  const backPierD = portalZMin - zBack;
  addWallSegment(wallThick, elevatedH, backPierD, rightWallX, elevatedY, zBack + backPierD / 2);
  const rightShadowBack = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, shadowGapH, backPierD),
    shadowRevealMat
  );
  rightShadowBack.position.set(roomW / 2 + 0.025, shadowGapH / 2, zBack + backPierD / 2);
  group.add(rightShadowBack);

  // Front pier (Z from -1.1 to zFront)
  const frontPierD = zFront - portalZMax;
  addWallSegment(wallThick, elevatedH, frontPierD, rightWallX, elevatedY, portalZMax + frontPierD / 2);
  const rightShadowFront = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, shadowGapH, frontPierD),
    shadowRevealMat
  );
  rightShadowFront.position.set(roomW / 2 + 0.025, shadowGapH / 2, portalZMax + frontPierD / 2);
  group.add(rightShadowFront);

  // Portal header lintel above doorway (Y from 3.65 to 5.2)
  const headerH = roomH - portalH;
  addWallSegment(
    wallThick,
    headerH,
    portalZMax - portalZMin,
    rightWallX,
    portalH + headerH / 2,
    (portalZMin + portalZMax) / 2
  );

  // Adjoining secondary gallery vestibule behind the right portal (adds architectural depth)
  const alcoveDepth = 2.6;
  const alcoveRightX = roomW / 2 + wallThick + alcoveDepth;
  const alcoveZMin = -5.5;
  const alcoveZMax = 1.2;
  const alcoveSpanZ = alcoveZMax - alcoveZMin;
  const alcoveCenterZ = (alcoveZMin + alcoveZMax) / 2;

  // Alcove far back wall
  addWallSegment(0.25, roomH, alcoveSpanZ + 0.4, alcoveRightX + 0.125, roomH / 2, alcoveCenterZ, false);
  // Alcove north & south returns
  addWallSegment(alcoveDepth + 0.4, roomH, 0.25, roomW / 2 + wallThick + alcoveDepth / 2, roomH / 2, alcoveZMin - 0.125, false);
  addWallSegment(alcoveDepth + 0.4, roomH, 0.25, roomW / 2 + wallThick + alcoveDepth / 2, roomH / 2, alcoveZMax + 0.125, false);
  // Alcove ceiling
  const alcoveCeiling = new THREE.Mesh(
    new THREE.BoxGeometry(alcoveDepth + 0.5, 0.2, alcoveSpanZ + 0.4),
    ceilingPlasterMat
  );
  alcoveCeiling.position.set(roomW / 2 + wallThick + alcoveDepth / 2, 4.45, alcoveCenterZ);
  alcoveCeiling.receiveShadow = true;
  group.add(alcoveCeiling);

  // 6. Coffered Architectural Skylight Ceiling (Y = 5.2)
  // Skylight opening: X in [-4.8, +4.8] (9.6m wide), Z in [-3.8, +2.8] (6.6m deep)
  const skyXMin = -4.8;
  const skyXMax = 4.8;
  const skyZMin = -3.8;
  const skyZMax = 2.8;
  const skyW = skyXMax - skyXMin;
  const skyD = skyZMax - skyZMin;
  const skyCenterX = (skyXMin + skyXMax) / 2;
  const skyCenterZ = (skyZMin + skyZMax) / 2;
  const slabThick = 0.28;
  const ceilingSlabY = roomH + slabThick / 2;

  const addCeilingSlab = (w: number, d: number, x: number, z: number): void => {
    const slab = new THREE.Mesh(new THREE.BoxGeometry(w, slabThick, d), ceilingPlasterMat);
    slab.position.set(x, ceilingSlabY, z);
    slab.castShadow = true;
    slab.receiveShadow = true;
    group.add(slab);
  };

  // North soffit (Z from zBack to -3.8)
  const northSoffitD = skyZMin - zBack;
  addCeilingSlab(roomW + 0.6, northSoffitD, 0, zBack + northSoffitD / 2);

  // South soffit (Z from +2.8 to zFront)
  const southSoffitD = zFront - skyZMax;
  addCeilingSlab(roomW + 0.6, southSoffitD, 0, skyZMax + southSoffitD / 2);

  // West soffit (X from -7.0 to -4.8, along skylight Z span)
  const westSoffitW = skyXMin - -roomW / 2;
  addCeilingSlab(westSoffitW, skyD, -roomW / 2 + westSoffitW / 2, skyCenterZ);

  // East soffit (X from +4.8 to +7.0, along skylight Z span)
  const eastSoffitW = roomW / 2 - skyXMax;
  addCeilingSlab(eastSoffitW, skyD, skyXMax + eastSoffitW / 2, skyCenterZ);

  // Hairline recessed architectural shadow-trim set strictly inside the skylight light-well (zero z-fighting)
  const trimT = 0.022;
  const trimH = 0.024;
  const trimY = roomH + trimH / 2 + 0.004;
  const trimNorth = new THREE.Mesh(new THREE.BoxGeometry(skyW - 0.004, trimH, trimT), darkMetalMat);
  trimNorth.position.set(skyCenterX, trimY, skyZMin + trimT / 2 + 0.002);
  group.add(trimNorth);

  const trimSouth = new THREE.Mesh(new THREE.BoxGeometry(skyW - 0.004, trimH, trimT), darkMetalMat);
  trimSouth.position.set(skyCenterX, trimY, skyZMax - trimT / 2 - 0.002);
  group.add(trimSouth);

  const trimWest = new THREE.Mesh(new THREE.BoxGeometry(trimT, trimH, skyD - trimT * 2 - 0.008), darkMetalMat);
  trimWest.position.set(skyXMin + trimT / 2 + 0.002, trimY, skyCenterZ);
  group.add(trimWest);

  const trimEast = new THREE.Mesh(new THREE.BoxGeometry(trimT, trimH, skyD - trimT * 2 - 0.008), darkMetalMat);
  trimEast.position.set(skyXMax - trimT / 2 - 0.002, trimY, skyCenterZ);
  group.add(trimEast);

  // Deep skylight light-well vertical walls (Y = 5.2 to 6.38)
  const wellH = 1.18;
  const wellY = roomH + wellH / 2;
  const wellWallThick = 0.16;

  const wellNorth = new THREE.Mesh(new THREE.BoxGeometry(skyW + 0.32, wellH, wellWallThick), ceilingPlasterMat);
  wellNorth.position.set(skyCenterX, wellY, skyZMin - wellWallThick / 2);
  wellNorth.castShadow = true;
  wellNorth.receiveShadow = true;
  group.add(wellNorth);

  const wellSouth = new THREE.Mesh(new THREE.BoxGeometry(skyW + 0.32, wellH, wellWallThick), ceilingPlasterMat);
  wellSouth.position.set(skyCenterX, wellY, skyZMax + wellWallThick / 2);
  wellSouth.castShadow = true;
  wellSouth.receiveShadow = true;
  group.add(wellSouth);

  const wellWest = new THREE.Mesh(new THREE.BoxGeometry(wellWallThick, wellH, skyD), ceilingPlasterMat);
  wellWest.position.set(skyXMin - wellWallThick / 2, wellY, skyCenterZ);
  wellWest.castShadow = true;
  wellWest.receiveShadow = true;
  group.add(wellWest);

  const wellEast = new THREE.Mesh(new THREE.BoxGeometry(wellWallThick, wellH, skyD), ceilingPlasterMat);
  wellEast.position.set(skyXMax + wellWallThick / 2, wellY, skyCenterZ);
  wellEast.castShadow = true;
  wellEast.receiveShadow = true;
  group.add(wellEast);

  // Crisp luminous diffused opal-glass skylight top plane
  const skyDiffuserMat = new THREE.MeshBasicMaterial({
    map: createSkylightDiffuserTexture(),
  });
  const skyDiffuser = new THREE.Mesh(new THREE.PlaneGeometry(skyW + 0.04, skyD + 0.04), skyDiffuserMat);
  skyDiffuser.rotation.x = Math.PI / 2;
  skyDiffuser.position.set(skyCenterX, roomH + wellH - 0.03, skyCenterZ);
  group.add(skyDiffuser);

  // Architectural skylight louver baffles (9 crisp matte-white acoustic/daylight blades)
  // Spaced evenly along X, gently tilted to create subtle architectural shadow play across the walls
  const louverCount = 9;
  const louverGeo = new THREE.BoxGeometry(0.032, 0.34, skyD - 0.04);
  for (let i = 0; i < louverCount; i++) {
    const t = (i + 1) / (louverCount + 1);
    const lx = skyXMin + t * skyW;
    const louver = new THREE.Mesh(louverGeo, louverMat);
    louver.position.set(lx, roomH + 0.38, skyCenterZ);
    louver.rotation.z = -0.14; // Subtle architectural angle catching grazing skylight
    louver.castShadow = true;
    louver.receiveShadow = true;
    group.add(louver);
  }

  // Two delicate horizontal cross tie-bars tying the louver array architecturally
  const tieBarGeo = new THREE.BoxGeometry(skyW, 0.025, 0.035);
  for (const tz of [-1.75, 0.75]) {
    const tie = new THREE.Mesh(tieBarGeo, louverMat);
    tie.position.set(skyCenterX, roomH + 0.56, tz);
    tie.castShadow = true;
    group.add(tie);
  }

  // 7. Recessed Museum Lighting Track Channels & Minimalist Cylindrical Spotlights
  // Flush recessed ceiling perimeter track slots in the solid north & south plaster soffits
  const frontTrackZ = 3.12;
  const backTrackZ = -4.28;
  for (const tz of [frontTrackZ, backTrackZ]) {
    const slot = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.01, 0.048), shadowRevealMat);
    slot.position.set(0, roomH - 0.005, tz);
    group.add(slot);
  }

  // Three minimalist matte-white cylindrical track spotlights mounted cleanly on the south soffit track
  const spotPairs: [THREE.Vector3, THREE.Vector3][] = [
    [new THREE.Vector3(-2.35, roomH - 0.01, frontTrackZ), new THREE.Vector3(-2.95, 1.52, -1.6)],
    [new THREE.Vector3(0.25, roomH - 0.01, frontTrackZ), new THREE.Vector3(0.0, 1.48, -2.1)],
    [new THREE.Vector3(2.65, roomH - 0.01, frontTrackZ), new THREE.Vector3(2.95, 1.48, -1.3)],
  ];
  for (const [pos, tgt] of spotPairs) {
    group.add(createTrackSpotlight(trackHousingMat, darkMetalMat, spotLensMat, pos, tgt));
  }

  // 8. Low Cantilevered Pale Oak Gallery Bench (centered in foreground viewing zone)
  const benchGroup = new THREE.Group();
  benchGroup.name = 'CantileveredOakBench';
  benchGroup.position.set(0.0, 0, 1.38);

  const benchW = 2.95;
  const benchD = 0.58;
  const benchTopH = 0.44;
  const slabH = 0.075;

  // Main cantilevered pale oak top slab
  const mainSlab = new THREE.Mesh(new THREE.BoxGeometry(benchW, slabH, benchD), benchOakMat);
  mainSlab.position.y = benchTopH - slabH / 2;
  mainSlab.castShadow = true;
  mainSlab.receiveShadow = true;
  benchGroup.add(mainSlab);

  // Subtle recessed chamfered underside oak reveal strip (creates crisp floating edge shadow)
  const underBevel = new THREE.Mesh(
    new THREE.BoxGeometry(benchW - 0.08, 0.018, benchD - 0.08),
    benchOakMat
  );
  underBevel.position.y = benchTopH - slabH - 0.009;
  underBevel.castShadow = true;
  benchGroup.add(underBevel);

  // Two recessed inset monolithic supports (inset 0.72m from ends for dramatic cantilever!)
  const pierOffset = 0.86;
  const pierW = 0.16;
  const pierD = 0.42;
  const collarH = 0.018;
  const pierH = benchTopH - slabH - 0.018 - collarH;

  for (const side of [-1, 1]) {
    const px = side * pierOffset;

    // Darkened steel shadow-reveal mounting plate beneath oak slab
    const collar = new THREE.Mesh(
      new THREE.BoxGeometry(pierW + 0.03, collarH, pierD + 0.03),
      darkMetalMat
    );
    collar.position.set(px, pierH + collarH / 2, 0);
    collar.castShadow = true;
    benchGroup.add(collar);

    // Matte honed concrete architectural pier matching the exhibition plinths
    const pier = new THREE.Mesh(new THREE.BoxGeometry(pierW, pierH, pierD), concreteMaterial);
    pier.position.set(px, pierH / 2, 0);
    pier.castShadow = true;
    pier.receiveShadow = true;
    benchGroup.add(pier);

    // Subtle soft contact ambient-occlusion shadow under each pier
    const pierShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(pierW + 0.36, pierD + 0.36),
      new THREE.MeshBasicMaterial({
        map: contactShadowTexture,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      })
    );
    pierShadow.rotation.x = -Math.PI / 2;
    pierShadow.position.set(px, 0.003, 0);
    benchGroup.add(pierShadow);
  }

  // Soft long diffuse floor shadow beneath the cantilevered oak span
  const spanShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(benchW + 0.4, benchD + 0.45),
    new THREE.MeshBasicMaterial({
      map: contactShadowTexture,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    })
  );
  spanShadow.rotation.x = -Math.PI / 2;
  spanShadow.position.set(0, 0.002, 0);
  benchGroup.add(spanShadow);

  group.add(benchGroup);

  return {
    group,
    concreteMaterial,
    contactShadowTexture,
  };
}
