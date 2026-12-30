import * as THREE from 'three';

export type GeoProviderKind = 'auto' | 'osm' | 'google-3dtiles' | 'cesium-ion';
export type DemProviderKind = 'terrarium' | 'open-elevation' | 'flat';
export type OsmRoofShape = 'flat' | 'gabled' | 'hipped' | 'pyramidal';
export type GeoBuildingStyle = 'massing' | 'procedural-facade';
export type FacadeBuildingCategory = 'residential' | 'commercial' | 'historic' | 'industrial';

export interface BuildingGeometryOptions {
  /** OSM roof profile (`'flat'` default). */
  roofShape?: OsmRoofShape | string;
  /** Optional roof rise in meters above the wall eave (clamped cleanly to building height). */
  roofHeightMeters?: number;
  /** Optional floor-to-floor story height in meters for story-scaled wall UVs. */
  storyHeightMeters?: number;
}

export interface GeoBuildingFeature {
  id: string;
  name?: string;
  buildingType?: string;
  footprint: Array<[number, number]>; // local [x, z] meters
  centroid: [number, number];
  heightMeters: number;
  minHeightMeters: number;
  levels?: number;
  color?: string;
  roofShape?: string;
  roofHeightMeters?: number;
}

export interface GeoRoadFeature {
  id: string;
  highway: string;
  name?: string;
  points: Array<[number, number]>; // local [x, z] meters
  widthMeters: number;
}

export interface GeoWaterFeature {
  id: string;
  kind: string;
  name?: string;
  points: Array<[number, number]>;
  closed: boolean;
}

export interface GeoDemGrid {
  provider: DemProviderKind | 'fallback-flat';
  gridSize: number; // N x N vertices, N >= 2
  extentMeters: number; // full width & depth = radiusMeters * 2
  minElevationMeters: number;
  maxElevationMeters: number;
  originElevationMeters: number;
  heightsMeters: number[]; // length gridSize * gridSize, row-major [row=z][col=x]
}

export interface GeoTiles3dDescriptor {
  provider: 'google-3dtiles' | 'cesium-ion';
  rootUrl: string;
  assetId?: number;
  apiKeyEnvVar?: string;
  validated: boolean;
  attributions?: string[];
}

export interface GeoContextData {
  version: 1;
  id: string;
  origin: {
    lat: number;
    lon: number;
    radiusMeters: number;
    elevationMeters: number;
  };
  activeProvider: 'osm' | 'google-3dtiles' | 'cesium-ion';
  fallbackUsed: boolean;
  dem: GeoDemGrid;
  buildings: GeoBuildingFeature[];
  roads: GeoRoadFeature[];
  water: GeoWaterFeature[];
  tiles3d?: GeoTiles3dDescriptor;
  warnings?: string[];
}

/** Self-contained manifest subset (avoids coupling to ./assets). */
export interface GeoManifest {
  id: string;
  source?: string;
  type: 'geo' | string;
  license?: string;
  files: {
    geo?: string;
    [key: string]: string | undefined;
  };
  metrics?: {
    totalBytes: number;
    [key: string]: unknown;
  };
  warnings?: string[];
}

export interface DecodedPngImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface GeoContextBuildOptions {
  terrainName?: string;
  terrainMaterial?: THREE.Material;
  buildingMaterial?: THREE.Material;
  roadMaterial?: THREE.Material;
  waterMaterial?: THREE.Material;
  buildingSinkMeters?: number;
  /** Building visual style: `'massing'` (default) or `'procedural-facade'` (procedural window/mullion/cornice textures). */
  buildingStyle?: GeoBuildingStyle;
  /** Add raised curb edges and dashed center lane markings on roads (default `false`). */
  roadCurbs?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

export interface GeoContextHandle {
  data: GeoContextData;
  root: THREE.Group;
  terrainMesh: THREE.Mesh;
  buildingsGroup: THREE.Group;
  roadsGroup: THREE.Group;
  tiles3dGroup: THREE.Group;
  waterGroup: THREE.Group;
  sampleElevation(x: number, z: number): number;
  groundObject(obj: THREE.Object3D, x: number, z: number, sink?: number): void;
  dispose(): void;
}

export interface LoadGeoContextOptions extends GeoContextBuildOptions {
  data?: GeoContextData;
  url?: string;
  lat?: number;
  lon?: number;
  radiusMeters?: number;
  id?: string;
  provider?: GeoProviderKind;
  demProvider?: DemProviderKind;
  zoom?: number;
  gridSize?: number;
  overpassUrl?: string;
  demUrl?: string;
  googleApiKey?: string;
  cesiumToken?: string;
  cesiumAssetId?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  decodePng?: (bytes: Uint8Array) => Promise<DecodedPngImage>;
}

const DEFAULT_OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const DEFAULT_TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const DEFAULT_OPEN_ELEVATION_URL = 'https://api.open-elevation.com/api/v1/lookup';
const GOOGLE_3DTILES_ROOT = 'https://tile.googleapis.com/v1/3dtiles/root.json';
const METERS_PER_DEG_LAT = 111320;

const RESIDENTIAL_BUILDING_TYPES = new Set([
  'house',
  'residential',
  'detached',
  'semidetached_house',
  'terrace',
  'bungalow',
  'cabin',
  'cottage',
]);

// ============================================================================
// Coordinate & Elevation Helpers
// ============================================================================

export function latLonToLocalMeters(
  lat: number,
  lon: number,
  originLat: number,
  originLon: number,
): [number, number] {
  const cosLat = Math.cos((originLat * Math.PI) / 180);
  const x = (lon - originLon) * METERS_PER_DEG_LAT * cosLat;
  const z = (originLat - lat) * METERS_PER_DEG_LAT;
  return [x, z];
}

export function localMetersToLatLon(
  x: number,
  z: number,
  originLat: number,
  originLon: number,
): [number, number] {
  const cosLat = Math.max(1e-6, Math.cos((originLat * Math.PI) / 180));
  const lat = originLat - z / METERS_PER_DEG_LAT;
  const lon = originLon + x / (METERS_PER_DEG_LAT * cosLat);
  return [lat, lon];
}

export function decodeTerrariumPixel(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function parseLengthMeters(raw?: string): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const mMatch = trimmed.match(/^([+-]?\d+(?:\.\d+)?)\s*(?:m|meters?|metres?)?$/i);
  if (mMatch) {
    const val = Number(mMatch[1]);
    return Number.isFinite(val) && val > 0 ? val : undefined;
  }
  const ftMatch = trimmed.match(/^([+-]?\d+(?:\.\d+)?)\s*(?:ft|feet|')$/i);
  if (ftMatch) {
    const val = Number(ftMatch[1]) * 0.3048;
    return Number.isFinite(val) && val > 0 ? val : undefined;
  }
  return undefined;
}

export function parseOsmBuildingHeight(tags?: Record<string, string>): number {
  if (!tags) return 9.6;
  const explicit = parseLengthMeters(tags.height);
  if (explicit !== undefined) return explicit;

  if (tags['building:levels']) {
    const levels = Number(tags['building:levels'].trim());
    if (Number.isFinite(levels) && levels > 0) {
      return Math.round(levels * 3.2 * 1000) / 1000;
    }
  }

  const bType = (tags.building ?? '').trim().toLowerCase();
  if (RESIDENTIAL_BUILDING_TYPES.has(bType)) {
    return 6.4;
  }
  return 9.6;
}

function signedArea2D(pts: ReadonlyArray<[number, number]>): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[(i + 1) % pts.length];
    sum += ax * bz - bx * az;
  }
  return sum * 0.5;
}

function dedupePointsXZ(
  pts: ReadonlyArray<[number, number]>,
  closed: boolean,
): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const [x, z] of pts) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    if (out.length === 0) {
      out.push([x, z]);
      continue;
    }
    const prev = out[out.length - 1];
    const d2 = (x - prev[0]) ** 2 + (z - prev[1]) ** 2;
    if (d2 > 1e-8) {
      out.push([x, z]);
    }
  }
  if (closed && out.length > 1) {
    const first = out[0];
    const last = out[out.length - 1];
    if ((first[0] - last[0]) ** 2 + (first[1] - last[1]) ** 2 <= 1e-8) {
      out.pop();
    }
  }
  return out;
}

function computePolygonCentroidXZ(pts: ReadonlyArray<[number, number]>): [number, number] {
  const n = pts.length;
  if (n === 0) return [0, 0];
  let area6 = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < n; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % n];
    const cross = x0 * z1 - x1 * z0;
    area6 += cross;
    cx += (x0 + x1) * cross;
    cz += (z0 + z1) * cross;
  }
  if (Math.abs(area6) > 1e-6) {
    return [cx / (3 * area6), cz / (3 * area6)];
  }
  let sx = 0;
  let sz = 0;
  for (const [x, z] of pts) {
    sx += x;
    sz += z;
  }
  return [sx / n, sz / n];
}

function highwayWidthMeters(highway: string): number {
  switch (highway.toLowerCase()) {
    case 'motorway':
    case 'trunk':
      return 14;
    case 'primary':
      return 11;
    case 'secondary':
      return 9;
    case 'tertiary':
      return 7.5;
    case 'residential':
    case 'unclassified':
    case 'living_street':
      return 6;
    case 'service':
      return 4;
    case 'footway':
    case 'path':
    case 'cycleway':
    case 'pedestrian':
    case 'steps':
      return 2.5;
    default:
      return 6;
  }
}

interface OverpassElement {
  type?: string;
  id?: number | string;
  lat?: number;
  lon?: number;
  nodes?: number[];
  geometry?: Array<{ lat: number; lon: number }>;
  tags?: Record<string, string>;
}

export function parseOverpassGeoContext(
  overpassJson: unknown,
  origin: { lat: number; lon: number; radiusMeters?: number },
): Pick<GeoContextData, 'buildings' | 'roads' | 'water'> {
  const buildings: GeoBuildingFeature[] = [];
  const roads: GeoRoadFeature[] = [];
  const water: GeoWaterFeature[] = [];

  if (!overpassJson || typeof overpassJson !== 'object') {
    return { buildings, roads, water };
  }
  const elements = (overpassJson as { elements?: unknown }).elements;
  if (!Array.isArray(elements)) {
    return { buildings, roads, water };
  }

  const nodeCoords = new Map<number, [number, number]>();
  for (const raw of elements as OverpassElement[]) {
    if (
      raw?.type === 'node' &&
      typeof raw.id === 'number' &&
      typeof raw.lat === 'number' &&
      typeof raw.lon === 'number'
    ) {
      nodeCoords.set(raw.id, [raw.lat, raw.lon]);
    }
  }

  for (const raw of elements as OverpassElement[]) {
    if (!raw || raw.type !== 'way' || !raw.tags) continue;
    const tags = raw.tags;
    const rawLatLon: Array<[number, number]> = [];
    if (Array.isArray(raw.geometry) && raw.geometry.length > 0) {
      for (const pt of raw.geometry) {
        if (typeof pt?.lat === 'number' && typeof pt?.lon === 'number') {
          rawLatLon.push([pt.lat, pt.lon]);
        }
      }
    } else if (Array.isArray(raw.nodes)) {
      for (const nodeId of raw.nodes) {
        const ll = nodeCoords.get(nodeId);
        if (ll) rawLatLon.push(ll);
      }
    }
    if (rawLatLon.length < 2) continue;

    const localPts = rawLatLon.map(([lat, lon]) =>
      latLonToLocalMeters(lat, lon, origin.lat, origin.lon),
    );
    const featureId = `way/${raw.id ?? buildings.length + roads.length + water.length + 1}`;

    if (tags.building) {
      const footprint = dedupePointsXZ(localPts, true);
      if (footprint.length < 3) continue;
      if (Math.abs(signedArea2D(footprint)) < 1e-4) continue;

      const heightMeters = parseOsmBuildingHeight(tags);
      const parsedMin = parseLengthMeters(tags.min_height);
      const parsedMinLevels = tags['building:min_level']
        ? Number(tags['building:min_level'])
        : NaN;
      let minHeightMeters =
        parsedMin ??
        (Number.isFinite(parsedMinLevels) && parsedMinLevels > 0
          ? parsedMinLevels * 3.2
          : 0);
      if (minHeightMeters >= heightMeters) {
        minHeightMeters = 0;
      }

      const parsedLevels = tags['building:levels'] ? Number(tags['building:levels']) : NaN;
      const building: GeoBuildingFeature = {
        id: featureId,
        footprint,
        centroid: computePolygonCentroidXZ(footprint),
        heightMeters,
        minHeightMeters,
      };
      if (tags.name) building.name = tags.name;
      if (tags.building !== 'yes') building.buildingType = tags.building;
      if (Number.isFinite(parsedLevels) && parsedLevels > 0) building.levels = parsedLevels;
      const colour = tags['building:colour'] ?? tags.colour;
      if (colour) building.color = colour;
      const rawRoofShape = tags['roof:shape']?.trim();
      if (rawRoofShape) building.roofShape = rawRoofShape;
      const parsedRoofHeight = parseLengthMeters(tags['roof:height']);
      if (parsedRoofHeight !== undefined) {
        building.roofHeightMeters = parsedRoofHeight;
      } else if (tags['roof:levels']) {
        const roofLevels = Number(tags['roof:levels'].trim());
        if (Number.isFinite(roofLevels) && roofLevels > 0) {
          building.roofHeightMeters = Math.round(roofLevels * 2.8 * 1000) / 1000;
        }
      }
      buildings.push(building);
    } else if (tags.highway) {
      const points = dedupePointsXZ(localPts, false);
      if (points.length < 2) continue;
      const road: GeoRoadFeature = {
        id: featureId,
        highway: tags.highway,
        points,
        widthMeters: highwayWidthMeters(tags.highway),
      };
      if (tags.name) road.name = tags.name;
      roads.push(road);
    } else if (tags.natural === 'water' || tags.waterway || tags.water) {
      const first = localPts[0];
      const last = localPts[localPts.length - 1];
      const isNodeClosed =
        Array.isArray(raw.nodes) && raw.nodes.length >= 3 && raw.nodes[0] === raw.nodes[raw.nodes.length - 1];
      const isGeomClosed = (first[0] - last[0]) ** 2 + (first[1] - last[1]) ** 2 <= 0.25;
      const closed = isNodeClosed || isGeomClosed;
      const points = dedupePointsXZ(localPts, closed);
      if (points.length < (closed ? 3 : 2)) continue;
      const wf: GeoWaterFeature = {
        id: featureId,
        kind: tags.water ?? tags.waterway ?? tags.natural ?? 'water',
        points,
        closed,
      };
      if (tags.name) wf.name = tags.name;
      water.push(wf);
    }
  }

  return { buildings, roads, water };
}

// ============================================================================
// Geometry Builders
// ============================================================================

function createEmptyIndexedGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
  geo.setIndex(new THREE.Uint32BufferAttribute([], 1));
  geo.boundingBox = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 0));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 0);
  return geo;
}

export function buildGeoTerrainGeometry(dem: GeoDemGrid): THREE.BufferGeometry {
  if (!Number.isFinite(dem.gridSize) || Math.trunc(dem.gridSize) !== dem.gridSize || dem.gridSize < 2) {
    throw new Error(
      `[stageblock/tiles] Invalid dem.gridSize ${dem.gridSize}; must be an integer >= 2.`,
    );
  }
  const n = dem.gridSize;
  const extent = Number.isFinite(dem.extentMeters) && dem.extentMeters > 0 ? dem.extentMeters : 1;
  const half = extent * 0.5;

  const vertCount = n * n;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = new Uint32Array((n - 1) * (n - 1) * 6);

  for (let row = 0; row < n; row++) {
    const v = row / (n - 1);
    const z = -half + v * extent;
    for (let col = 0; col < n; col++) {
      const u = col / (n - 1);
      const x = -half + u * extent;
      const idx = row * n + col;
      const rawY = dem.heightsMeters[idx];
      const y = Number.isFinite(rawY) ? rawY : 0;

      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;

      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = 1 - v;
    }
  }

  let ptr = 0;
  for (let row = 0; row < n - 1; row++) {
    for (let col = 0; col < n - 1; col++) {
      const a = row * n + col;
      const b = row * n + (col + 1);
      const c = (row + 1) * n + col;
      const d = (row + 1) * n + (col + 1);

      // (a, c, b) and (b, c, d) yield +Y upward normals in right-handed Three.js space
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

interface OrientedBBox2D {
  cx: number;
  cz: number;
  ux: number;
  uz: number;
  vx: number;
  vz: number;
  halfU: number;
  halfV: number;
}

type Pt2D = [number, number];
type Tri2D = [Pt2D, Pt2D, Pt2D];

function normalizeRoofShape(raw?: string): OsmRoofShape {
  if (!raw) return 'flat';
  const s = raw.trim().toLowerCase();
  if (s === 'gabled' || s === 'gable' || s === 'saltbox') return 'gabled';
  if (s === 'hipped' || s === 'hip' || s === 'half-hipped' || s === 'mansard' || s === 'gambrel') {
    return 'hipped';
  }
  if (s === 'pyramidal' || s === 'pyramid' || s === 'conical' || s === 'dome') {
    return 'pyramidal';
  }
  return 'flat';
}

function computeOrientedBBoxXZ(pts: ReadonlyArray<Pt2D>): OrientedBBox2D {
  let bestArea = Infinity;
  let bestUx = 1;
  let bestUz = 0;
  let bestVx = 0;
  let bestVz = 1;
  let bestMinU = 0;
  let bestMaxU = 0;
  let bestMinV = 0;
  let bestMaxV = 0;

  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[(i + 1) % n];
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;

    const ux = dx / len;
    const uz = dz / len;
    const vx = -uz;
    const vz = ux;

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (let j = 0; j < n; j++) {
      const [px, pz] = pts[j];
      const pu = px * ux + pz * uz;
      const pv = px * vx + pz * vz;
      if (pu < minU) minU = pu;
      if (pu > maxU) maxU = pu;
      if (pv < minV) minV = pv;
      if (pv > maxV) maxV = pv;
    }
    const area = (maxU - minU) * (maxV - minV);
    if (area < bestArea) {
      bestArea = area;
      bestUx = ux;
      bestUz = uz;
      bestVx = vx;
      bestVz = vz;
      bestMinU = minU;
      bestMaxU = maxU;
      bestMinV = minV;
      bestMaxV = maxV;
    }
  }

  let spanU = bestMaxU - bestMinU;
  let spanV = bestMaxV - bestMinV;
  let ux = bestUx;
  let uz = bestUz;
  let vx = bestVx;
  let vz = bestVz;
  let midU = (bestMinU + bestMaxU) * 0.5;
  let midV = (bestMinV + bestMaxV) * 0.5;

  // Ensure U is the long axis and V is the short axis
  if (spanV > spanU) {
    const tmpSpan = spanU;
    spanU = spanV;
    spanV = tmpSpan;
    const tmpMid = midU;
    midU = midV;
    midV = -tmpMid;
    const newUx = vx;
    const newUz = vz;
    vx = -ux;
    vz = -uz;
    ux = newUx;
    uz = newUz;
  }

  const cx = ux * midU + vx * midV;
  const cz = uz * midU + vz * midV;
  return {
    cx,
    cz,
    ux,
    uz,
    vx,
    vz,
    halfU: Math.max(1e-4, spanU * 0.5),
    halfV: Math.max(1e-4, spanV * 0.5),
  };
}

function isStarShapedAroundXZ(pts: ReadonlyArray<Pt2D>, cx: number, cz: number): boolean {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[(i + 1) % n];
    const cross = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (cross <= 1e-4) return false;
  }
  return true;
}

function triArea2DXZ(a: Pt2D, b: Pt2D, c: Pt2D): number {
  return Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * 0.5;
}

function clipTrianglesByLineXZ(
  tris: Tri2D[],
  evalLine: (x: number, z: number) => number,
): Tri2D[] {
  const EPS = 1e-6;
  const out: Tri2D[] = [];

  for (let tIdx = 0; tIdx < tris.length; tIdx++) {
    const tri = tris[tIdx];
    const d0 = evalLine(tri[0][0], tri[0][1]);
    const d1 = evalLine(tri[1][0], tri[1][1]);
    const d2 = evalLine(tri[2][0], tri[2][1]);

    const ds = [d0, d1, d2];
    const posIdx: number[] = [];
    const negIdx: number[] = [];
    const zeroIdx: number[] = [];
    for (let k = 0; k < 3; k++) {
      if (ds[k] > EPS) posIdx.push(k);
      else if (ds[k] < -EPS) negIdx.push(k);
      else zeroIdx.push(k);
    }

    if (posIdx.length === 0 || negIdx.length === 0) {
      out.push(tri);
      continue;
    }

    if (posIdx.length === 1 && negIdx.length === 1 && zeroIdx.length === 1) {
      const pZ = tri[zeroIdx[0]];
      const pP = tri[posIdx[0]];
      const pN = tri[negIdx[0]];
      const dP = ds[posIdx[0]];
      const dN = ds[negIdx[0]];
      const frac = dP / (dP - dN);
      const mid: Pt2D = [pP[0] + (pN[0] - pP[0]) * frac, pP[1] + (pN[1] - pP[1]) * frac];
      if (triArea2DXZ(pZ, pP, mid) > 1e-8) out.push([pZ, pP, mid]);
      if (triArea2DXZ(pZ, mid, pN) > 1e-8) out.push([pZ, mid, pN]);
      continue;
    }

    const soloIdx = posIdx.length === 1 ? posIdx[0] : negIdx[0];
    const otherA = (soloIdx + 1) % 3;
    const otherB = (soloIdx + 2) % 3;
    const p0 = tri[soloIdx];
    const p1 = tri[otherA];
    const p2 = tri[otherB];
    const s0 = ds[soloIdx];
    const s1 = ds[otherA];
    const s2 = ds[otherB];

    const f1 = s0 / (s0 - s1);
    const f2 = s0 / (s0 - s2);
    const m1: Pt2D = [p0[0] + (p1[0] - p0[0]) * f1, p0[1] + (p1[1] - p0[1]) * f1];
    const m2: Pt2D = [p0[0] + (p2[0] - p0[0]) * f2, p0[1] + (p2[1] - p0[1]) * f2];

    if (triArea2DXZ(p0, m1, m2) > 1e-8) out.push([p0, m1, m2]);
    if (triArea2DXZ(m1, p1, p2) > 1e-8) out.push([m1, p1, p2]);
    if (triArea2DXZ(m1, p2, m2) > 1e-8) out.push([m1, p2, m2]);
  }

  return out;
}

function pushFlatTriangle(
  positions: number[],
  normals: number[],
  uvs: number[],
  indices: number[],
  ax: number,
  ay: number,
  az: number,
  au: number,
  av: number,
  bx: number,
  by: number,
  bz: number,
  bu: number,
  bv: number,
  cx: number,
  cy: number,
  cz: number,
  cu: number,
  cv: number,
  hintNx: number,
  hintNy: number,
  hintNz: number,
): void {
  const e1x = bx - ax;
  const e1y = by - ay;
  const e1z = bz - az;
  const e2x = cx - ax;
  const e2y = cy - ay;
  const e2z = cz - az;

  let nx = e1y * e2z - e1z * e2y;
  let ny = e1z * e2x - e1x * e2z;
  let nz = e1x * e2y - e1y * e2x;
  const lenSq = nx * nx + ny * ny + nz * nz;
  if (lenSq <= 1e-10) return;

  const flip = nx * hintNx + ny * hintNy + nz * hintNz < 0;
  if (flip) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const invLen = 1 / Math.sqrt(lenSq);
  nx *= invLen;
  ny *= invLen;
  nz *= invLen;

  const base = positions.length / 3;
  if (flip) {
    positions.push(ax, ay, az, cx, cy, cz, bx, by, bz);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    uvs.push(au, av, cu, cv, bu, bv);
  } else {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    uvs.push(au, av, bu, bv, cu, cv);
  }
  indices.push(base, base + 1, base + 2);
}

export function buildBuildingGeometry(
  footprint: Array<[number, number]>,
  heightMeters: number,
  minHeightMeters = 0,
  baseElevation = 0,
  opts?: BuildingGeometryOptions,
): THREE.BufferGeometry {
  const cleaned = dedupePointsXZ(footprint, true);
  if (cleaned.length < 3) {
    return createEmptyIndexedGeometry();
  }

  const area = signedArea2D(cleaned);
  if (!Number.isFinite(area) || Math.abs(area) < 1e-4) {
    return createEmptyIndexedGeometry();
  }

  const pts = area < 0 ? [...cleaned].reverse() : cleaned;
  const safeMinH = Number.isFinite(minHeightMeters) && minHeightMeters > 0 ? minHeightMeters : 0;
  const safeH =
    Number.isFinite(heightMeters) && heightMeters > safeMinH ? heightMeters : safeMinH + 1.0;
  const y0 = baseElevation + safeMinH;
  const y1 = baseElevation + safeH;
  const totalH = y1 - y0;

  const storyHeight =
    opts?.storyHeightMeters !== undefined &&
    Number.isFinite(opts.storyHeightMeters) &&
    opts.storyHeightMeters > 0.2
      ? opts.storyHeightMeters
      : null;
  const uvScale = storyHeight ? 1 / storyHeight : 1;

  const requestedRoofShape = normalizeRoofShape(opts?.roofShape);
  const ombb = requestedRoofShape !== 'flat' ? computeOrientedBBoxXZ(pts) : null;

  let roofShape: OsmRoofShape = requestedRoofShape;
  let roofH = 0;
  if (roofShape !== 'flat' && totalH > 0.6 && ombb) {
    const defaultRise = clamp(ombb.halfV * 0.58, 0.6, Math.min(5.0, totalH * 0.42));
    const explicitRise =
      opts?.roofHeightMeters !== undefined &&
      Number.isFinite(opts.roofHeightMeters) &&
      opts.roofHeightMeters > 0
        ? opts.roofHeightMeters
        : defaultRise;
    roofH = clamp(explicitRise, 0.2, Math.max(0.2, totalH * 0.65));
  } else {
    roofShape = 'flat';
    roofH = 0;
  }

  const eaveY = y1 - roofH;

  // Build crease lines and continuous roof height function for pitched roof shapes
  const creaseLines: Array<(x: number, z: number) => number> = [];
  let roofHeightAt = (_x: number, _z: number): number => y1;
  let useStarPyramid = false;
  let starApex: Pt2D = [0, 0];

  if (roofShape === 'gabled' && ombb) {
    const lvFn = (x: number, z: number): number =>
      (x - ombb.cx) * ombb.vx + (z - ombb.cz) * ombb.vz;
    creaseLines.push(lvFn);
    roofHeightAt = (x: number, z: number): number => {
      const lv = Math.abs(lvFn(x, z));
      return eaveY + roofH * clamp(1 - lv / ombb.halfV, 0, 1);
    };
  } else if (roofShape === 'hipped' && ombb) {
    const luFn = (x: number, z: number): number =>
      (x - ombb.cx) * ombb.ux + (z - ombb.cz) * ombb.uz;
    const lvFn = (x: number, z: number): number =>
      (x - ombb.cx) * ombb.vx + (z - ombb.cz) * ombb.vz;
    const ridgeHalfU = Math.max(0, ombb.halfU - ombb.halfV);

    if (ridgeHalfU > 1e-4) {
      creaseLines.push(
        lvFn,
        (x, z) => luFn(x, z) - ridgeHalfU - lvFn(x, z),
        (x, z) => luFn(x, z) - ridgeHalfU + lvFn(x, z),
        (x, z) => -luFn(x, z) - ridgeHalfU - lvFn(x, z),
        (x, z) => -luFn(x, z) - ridgeHalfU + lvFn(x, z),
      );
    } else {
      creaseLines.push(
        (x, z) => luFn(x, z) - lvFn(x, z),
        (x, z) => luFn(x, z) + lvFn(x, z),
      );
    }

    roofHeightAt = (x: number, z: number): number => {
      const absU = Math.abs(luFn(x, z));
      const absV = Math.abs(lvFn(x, z));
      const d = Math.max(absV, Math.max(0, absU - ridgeHalfU));
      return eaveY + roofH * clamp(1 - d / ombb.halfV, 0, 1);
    };
  } else if (roofShape === 'pyramidal' && ombb) {
    const centroid = computePolygonCentroidXZ(pts);
    if (isStarShapedAroundXZ(pts, centroid[0], centroid[1])) {
      useStarPyramid = true;
      starApex = centroid;
      roofHeightAt = () => eaveY;
    } else {
      const luFn = (x: number, z: number): number =>
        (x - ombb.cx) * ombb.ux + (z - ombb.cz) * ombb.uz;
      const lvFn = (x: number, z: number): number =>
        (x - ombb.cx) * ombb.vx + (z - ombb.cz) * ombb.vz;
      creaseLines.push(
        (x, z) => ombb.halfV * luFn(x, z) - ombb.halfU * lvFn(x, z),
        (x, z) => ombb.halfV * luFn(x, z) + ombb.halfU * lvFn(x, z),
      );
      roofHeightAt = (x: number, z: number): number => {
        const dNorm = Math.max(
          Math.abs(luFn(x, z)) / ombb.halfU,
          Math.abs(lvFn(x, z)) / ombb.halfV,
        );
        return eaveY + roofH * clamp(1 - dNorm, 0, 1);
      };
    }
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // 1) Perimeter walls with split per-face vertices, gable/crease splits, and outward normals
  let uCursor = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[(i + 1) % n];
    const dx = bx - ax;
    const dz = bz - az;
    const edgeLen = Math.hypot(dx, dz);
    if (edgeLen < 1e-5) continue;

    // Because pts has positive signed area in (x, z), outward normal is (+dz, 0, -dx)
    const nx = dz / edgeLen;
    const nz = -dx / edgeLen;

    const splitParams: number[] = [0, 1];
    for (let li = 0; li < creaseLines.length; li++) {
      const fn = creaseLines[li];
      const fa = fn(ax, az);
      const fb = fn(bx, bz);
      if ((fa > 1e-6 && fb < -1e-6) || (fa < -1e-6 && fb > 1e-6)) {
        const t = fa / (fa - fb);
        if (t > 1e-5 && t < 1 - 1e-5) {
          splitParams.push(t);
        }
      }
    }
    splitParams.sort((a, b) => a - b);

    const uniqueParams: number[] = [0];
    for (let k = 1; k < splitParams.length; k++) {
      if (splitParams[k] - uniqueParams[uniqueParams.length - 1] > 1e-5) {
        uniqueParams.push(splitParams[k]);
      }
    }
    if (uniqueParams[uniqueParams.length - 1] < 1 - 1e-5) {
      uniqueParams.push(1);
    } else {
      uniqueParams[uniqueParams.length - 1] = 1;
    }

    for (let k = 0; k < uniqueParams.length - 1; k++) {
      const t0 = uniqueParams[k];
      const t1 = uniqueParams[k + 1];
      const px = ax + dx * t0;
      const pz = az + dz * t0;
      const qx = ax + dx * t1;
      const qz = az + dz * t1;
      const segLen = edgeLen * (t1 - t0);
      if (segLen < 1e-5) continue;

      const yTopP = roofHeightAt(px, pz);
      const yTopQ = roofHeightAt(qx, qz);
      const uA = uCursor * uvScale;
      const uB = (uCursor + segLen) * uvScale;
      const vTopP = (yTopP - y0) * uvScale;
      const vTopQ = (yTopQ - y0) * uvScale;
      uCursor += segLen;

      const baseV = positions.length / 3;
      // b0, b1, t1, t0
      positions.push(px, y0, pz, qx, y0, qz, qx, yTopQ, qz, px, yTopP, pz);
      normals.push(nx, 0, nz, nx, 0, nz, nx, 0, nz, nx, 0, nz);
      uvs.push(uA, 0, uB, 0, uB, vTopQ, uA, vTopP);

      indices.push(baseV, baseV + 2, baseV + 1, baseV, baseV + 3, baseV + 2);
    }
  }

  const wallIndexCount = indices.length;

  // 2) Roof (flat or synthesized pitched) and base (-Y) caps
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const spanX = Math.max(1e-3, maxX - minX);
  const spanZ = Math.max(1e-3, maxZ - minZ);

  const contour = pts.map(([x, z]) => new THREE.Vector2(x, z));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  if (tris.length > 0) {
    // 2a) Roof surface
    if (roofShape === 'flat') {
      const roofBaseV = positions.length / 3;
      for (const [x, z] of pts) {
        positions.push(x, y1, z);
        normals.push(0, 1, 0);
        uvs.push((x - minX) / spanX, (z - minZ) / spanZ);
      }

      for (const [ia, ib, ic] of tris) {
        const a = pts[ia];
        const b = pts[ib];
        const c = pts[ic];
        const cross2 = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (Math.abs(cross2) < 1e-10) continue;

        if (cross2 > 0) {
          indices.push(roofBaseV + ia, roofBaseV + ic, roofBaseV + ib);
        } else {
          indices.push(roofBaseV + ia, roofBaseV + ib, roofBaseV + ic);
        }
      }
    } else if (useStarPyramid) {
      const [cx, cz] = starApex;
      const apexU = (cx - minX) / spanX;
      const apexV = (cz - minZ) / spanZ;
      for (let i = 0; i < n; i++) {
        const [ax, az] = pts[i];
        const [bx, bz] = pts[(i + 1) % n];
        pushFlatTriangle(
          positions,
          normals,
          uvs,
          indices,
          ax,
          eaveY,
          az,
          (ax - minX) / spanX,
          (az - minZ) / spanZ,
          cx,
          y1,
          cz,
          apexU,
          apexV,
          bx,
          eaveY,
          bz,
          (bx - minX) / spanX,
          (bz - minZ) / spanZ,
          0,
          1,
          0,
        );
      }
    } else {
      let roofTris: Tri2D[] = [];
      for (const [ia, ib, ic] of tris) {
        const a = pts[ia];
        const b = pts[ib];
        const c = pts[ic];
        if (triArea2DXZ(a, b, c) > 1e-8) {
          roofTris.push([a, b, c]);
        }
      }
      for (let li = 0; li < creaseLines.length; li++) {
        roofTris = clipTrianglesByLineXZ(roofTris, creaseLines[li]);
      }
      for (let ti = 0; ti < roofTris.length; ti++) {
        const [a, b, c] = roofTris[ti];
        pushFlatTriangle(
          positions,
          normals,
          uvs,
          indices,
          a[0],
          roofHeightAt(a[0], a[1]),
          a[1],
          (a[0] - minX) / spanX,
          (a[1] - minZ) / spanZ,
          b[0],
          roofHeightAt(b[0], b[1]),
          b[1],
          (b[0] - minX) / spanX,
          (b[1] - minZ) / spanZ,
          c[0],
          roofHeightAt(c[0], c[1]),
          c[1],
          (c[0] - minX) / spanX,
          (c[1] - minZ) / spanZ,
          0,
          1,
          0,
        );
      }
    }

    // 2b) Base (-Y) floor cap
    const floorBaseV = positions.length / 3;
    for (const [x, z] of pts) {
      positions.push(x, y0, z);
      normals.push(0, -1, 0);
      uvs.push((x - minX) / spanX, (z - minZ) / spanZ);
    }

    for (const [ia, ib, ic] of tris) {
      const a = pts[ia];
      const b = pts[ib];
      const c = pts[ic];
      const cross2 = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(cross2) < 1e-10) continue;

      if (cross2 > 0) {
        indices.push(floorBaseV + ia, floorBaseV + ib, floorBaseV + ic);
      } else {
        indices.push(floorBaseV + ia, floorBaseV + ic, floorBaseV + ib);
      }
    }
  }

  if (indices.length === 0) {
    return createEmptyIndexedGeometry();
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.Uint32BufferAttribute(indices, 1));
  if (wallIndexCount > 0 && indices.length > wallIndexCount) {
    geo.addGroup(0, wallIndexCount, 0);
    geo.addGroup(wallIndexCount, indices.length - wallIndexCount, 1);
  }
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function sampleDemGridElevation(dem: GeoDemGrid, x: number, z: number): number {
  if (!Number.isFinite(dem.gridSize) || dem.gridSize < 2) {
    const fallback = dem.heightsMeters[0];
    return Number.isFinite(fallback) ? fallback : 0;
  }
  const n = Math.floor(dem.gridSize);
  const extent = Number.isFinite(dem.extentMeters) && dem.extentMeters > 1e-6 ? dem.extentMeters : 1e-6;
  const half = extent * 0.5;
  const u = clamp((x + half) / extent, 0, 1) * (n - 1);
  const v = clamp((z + half) / extent, 0, 1) * (n - 1);

  const c0 = Math.floor(u);
  const c1 = Math.min(n - 1, c0 + 1);
  const tx = u - c0;

  const r0 = Math.floor(v);
  const r1 = Math.min(n - 1, r0 + 1);
  const tz = v - r0;

  const h00 = dem.heightsMeters[r0 * n + c0] ?? 0;
  const h10 = dem.heightsMeters[r0 * n + c1] ?? 0;
  const h01 = dem.heightsMeters[r1 * n + c0] ?? 0;
  const h11 = dem.heightsMeters[r1 * n + c1] ?? 0;

  const h0 = h00 * (1 - tx) + h10 * tx;
  const h1 = h01 * (1 - tx) + h11 * tx;
  return h0 * (1 - tz) + h1 * tz;
}

function densifyRoadCenterline(raw: ReadonlyArray<Pt2D>, maxStepMeters = 8): Pt2D[] {
  const dense: Pt2D[] = [];
  if (raw.length < 2) return dense;
  for (let i = 0; i < raw.length - 1; i++) {
    const [ax, az] = raw[i];
    const [bx, bz] = raw[i + 1];
    const dist = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.ceil(dist / maxStepMeters));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      dense.push([ax + (bx - ax) * t, az + (bz - az) * t]);
    }
  }
  dense.push(raw[raw.length - 1]);
  return dense;
}

function buildRoadRibbonGeometry(
  road: GeoRoadFeature,
  sampleElevation: (x: number, z: number) => number,
): THREE.BufferGeometry {
  const dense = densifyRoadCenterline(road.points, 8);
  if (dense.length < 2) return createEmptyIndexedGeometry();

  const halfW = Math.max(0.5, road.widthMeters * 0.5);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let accDist = 0;

  for (let i = 0; i < dense.length; i++) {
    const prev = dense[Math.max(0, i - 1)];
    const next = dense[Math.min(dense.length - 1, i + 1)];
    const [cx, cz] = dense[i];
    if (i > 0) {
      accDist += Math.hypot(cx - dense[i - 1][0], cz - dense[i - 1][1]);
    }

    let tx = next[0] - prev[0];
    let tz = next[1] - prev[1];
    const tLen = Math.hypot(tx, tz);
    if (tLen < 1e-6) {
      tx = 1;
      tz = 0;
    } else {
      tx /= tLen;
      tz /= tLen;
    }

    // Left / right perpendicular in XZ plane (tangent x up = (-tz, tx))
    const rx = -tz;
    const rz = tx;
    const lx = cx - rx * halfW;
    const lz = cz - rz * halfW;
    const rpx = cx + rx * halfW;
    const rpz = cz + rz * halfW;

    const ly = sampleElevation(lx, lz) + 0.06;
    const ry = sampleElevation(rpx, rpz) + 0.06;

    positions.push(lx, ly, lz, rpx, ry, rpz);
    uvs.push(0, accDist, 1, accDist);
  }

  for (let i = 0; i < dense.length - 1; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    indices.push(a, b, d, a, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.Uint32BufferAttribute(indices, 1));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function buildRoadCurbsGeometry(
  roads: ReadonlyArray<GeoRoadFeature>,
  sampleElevation: (x: number, z: number) => number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const curbW = 0.24;
  const curbH = 0.14;

  for (const road of roads) {
    const dense = densifyRoadCenterline(road.points, 8);
    if (dense.length < 2) continue;

    const halfW = Math.max(0.5, road.widthMeters * 0.5);
    const tangents: Pt2D[] = [];
    const accDists: number[] = [0];

    for (let i = 0; i < dense.length; i++) {
      const prev = dense[Math.max(0, i - 1)];
      const next = dense[Math.min(dense.length - 1, i + 1)];
      if (i > 0) {
        accDists.push(
          accDists[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]),
        );
      }
      let tx = next[0] - prev[0];
      let tz = next[1] - prev[1];
      const tLen = Math.hypot(tx, tz);
      if (tLen < 1e-6) {
        tx = 1;
        tz = 0;
      } else {
        tx /= tLen;
        tz /= tLen;
      }
      tangents.push([tx, tz]);
    }

    for (const sideSign of [-1, 1] as const) {
      for (let i = 0; i < dense.length - 1; i++) {
        const [ax, az] = dense[i];
        const [bx, bz] = dense[i + 1];
        const [tx0, tz0] = tangents[i];
        const [tx1, tz1] = tangents[i + 1];
        const rx0 = -tz0 * sideSign;
        const rz0 = tx0 * sideSign;
        const rx1 = -tz1 * sideSign;
        const rz1 = tx1 * sideSign;

        const inAx = ax + rx0 * halfW;
        const inAz = az + rz0 * halfW;
        const outAx = ax + rx0 * (halfW + curbW);
        const outAz = az + rz0 * (halfW + curbW);

        const inBx = bx + rx1 * halfW;
        const inBz = bz + rz1 * halfW;
        const outBx = bx + rx1 * (halfW + curbW);
        const outBz = bz + rz1 * (halfW + curbW);

        const baseInA = sampleElevation(inAx, inAz) + 0.05;
        const baseOutA = sampleElevation(outAx, outAz) + 0.02;
        const topInA = baseInA + curbH;
        const topOutA = Math.max(baseOutA + curbH, topInA);

        const baseInB = sampleElevation(inBx, inBz) + 0.05;
        const baseOutB = sampleElevation(outBx, outBz) + 0.02;
        const topInB = baseInB + curbH;
        const topOutB = Math.max(baseOutB + curbH, topInB);

        const v0 = accDists[i];
        const v1 = accDists[i + 1];
        const midRx = (rx0 + rx1) * 0.5;
        const midRz = (rz0 + rz1) * 0.5;

        // Inner curb face (facing inward toward road centerline: -midR)
        pushFlatTriangle(
          positions, normals, uvs, indices,
          inAx, baseInA, inAz, 0, v0,
          inBx, baseInB, inBz, 0, v1,
          inBx, topInB, inBz, curbH, v1,
          -midRx, 0, -midRz,
        );
        pushFlatTriangle(
          positions, normals, uvs, indices,
          inAx, baseInA, inAz, 0, v0,
          inBx, topInB, inBz, curbH, v1,
          inAx, topInA, inAz, curbH, v0,
          -midRx, 0, -midRz,
        );

        // Top curb face (+Y)
        pushFlatTriangle(
          positions, normals, uvs, indices,
          inAx, topInA, inAz, 0, v0,
          outAx, topOutA, outAz, curbW, v0,
          outBx, topOutB, outBz, curbW, v1,
          0, 1, 0,
        );
        pushFlatTriangle(
          positions, normals, uvs, indices,
          inAx, topInA, inAz, 0, v0,
          outBx, topOutB, outBz, curbW, v1,
          inBx, topInB, inBz, 0, v1,
          0, 1, 0,
        );

        // Outer curb face (facing outward away from road: +midR)
        pushFlatTriangle(
          positions, normals, uvs, indices,
          outAx, baseOutA, outAz, 0, v0,
          outAx, topOutA, outAz, curbH, v0,
          outBx, topOutB, outBz, curbH, v1,
          midRx, 0, midRz,
        );
        pushFlatTriangle(
          positions, normals, uvs, indices,
          outAx, baseOutA, outAz, 0, v0,
          outBx, topOutB, outBz, curbH, v1,
          outBx, baseOutB, outBz, 0, v1,
          midRx, 0, midRz,
        );
      }
    }
  }

  if (indices.length === 0) {
    return createEmptyIndexedGeometry();
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.Uint32BufferAttribute(indices, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function buildRoadCenterMarkingsGeometry(
  roads: ReadonlyArray<GeoRoadFeature>,
  sampleElevation: (x: number, z: number) => number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const dashLen = 3.0;
  const cycleLen = 6.0;
  const halfStripeW = 0.08;

  for (const road of roads) {
    if (road.widthMeters < 5.0) continue;
    const dense = densifyRoadCenterline(road.points, 6);
    if (dense.length < 2) continue;

    let distCursor = 0;
    for (let i = 0; i < dense.length - 1; i++) {
      const [ax, az] = dense[i];
      const [bx, bz] = dense[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 1e-4) continue;

      const tx = dx / segLen;
      const tz = dz / segLen;
      const rx = -tz;
      const rz = tx;

      let localPos = 0;
      while (localPos < segLen - 1e-4) {
        const globalPos = distCursor + localPos;
        const phase = globalPos % cycleLen;
        if (phase < dashLen) {
          const remainDash = dashLen - phase;
          const step = Math.min(remainDash, segLen - localPos);
          if (step > 0.15) {
            const t0 = localPos / segLen;
            const t1 = (localPos + step) / segLen;
            const p0x = ax + dx * t0;
            const p0z = az + dz * t0;
            const p1x = ax + dx * t1;
            const p1z = az + dz * t1;

            const l0x = p0x - rx * halfStripeW;
            const l0z = p0z - rz * halfStripeW;
            const r0x = p0x + rx * halfStripeW;
            const r0z = p0z + rz * halfStripeW;
            const l1x = p1x - rx * halfStripeW;
            const l1z = p1z - rz * halfStripeW;
            const r1x = p1x + rx * halfStripeW;
            const r1z = p1z + rz * halfStripeW;

            const y0 = sampleElevation(p0x, p0z) + 0.085;
            const y1 = sampleElevation(p1x, p1z) + 0.085;

            pushFlatTriangle(
              positions, normals, uvs, indices,
              l0x, y0, l0z, 0, 0,
              r0x, y0, r0z, 1, 0,
              r1x, y1, r1z, 1, 1,
              0, 1, 0,
            );
            pushFlatTriangle(
              positions, normals, uvs, indices,
              l0x, y0, l0z, 0, 0,
              r1x, y1, r1z, 1, 1,
              l1x, y1, l1z, 0, 1,
              0, 1, 0,
            );
          }
          localPos += step;
        } else {
          const remainGap = cycleLen - phase;
          localPos += Math.max(1e-3, remainGap);
        }
      }
      distCursor += segLen;
    }
  }

  if (indices.length === 0) {
    return createEmptyIndexedGeometry();
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.Uint32BufferAttribute(indices, 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

// ============================================================================
// Procedural Architectural Facade Texture Synthesis (Browser Canvas w/ Node Fallback)
// ============================================================================

const HISTORIC_BUILDING_TYPES = new Set([
  'historic',
  'church',
  'cathedral',
  'chapel',
  'temple',
  'mosque',
  'synagogue',
  'castle',
  'palace',
  'monument',
  'museum',
  'theatre',
  'library',
]);

const INDUSTRIAL_BUILDING_TYPES = new Set([
  'industrial',
  'warehouse',
  'factory',
  'hangar',
  'silo',
  'garages',
  'garage',
  'storage_tank',
  'service',
  'utility',
  'train_station',
]);

const COMMERCIAL_BUILDING_TYPES = new Set([
  'commercial',
  'office',
  'retail',
  'supermarket',
  'mall',
  'kiosk',
  'bank',
  'civic',
  'public',
  'hospital',
  'school',
  'university',
  'hotel',
]);

function classifyBuildingFacadeCategory(building: GeoBuildingFeature): FacadeBuildingCategory {
  const raw = (building.buildingType ?? '').trim().toLowerCase();
  if (HISTORIC_BUILDING_TYPES.has(raw)) return 'historic';
  if (INDUSTRIAL_BUILDING_TYPES.has(raw)) return 'industrial';
  if (COMMERCIAL_BUILDING_TYPES.has(raw)) return 'commercial';
  if (RESIDENTIAL_BUILDING_TYPES.has(raw) || raw === 'apartments' || raw === 'dormitory') {
    return 'residential';
  }
  return building.heightMeters >= 15 ? 'commercial' : 'residential';
}

function facadeStoryHeightForCategory(category: FacadeBuildingCategory): number {
  switch (category) {
    case 'residential':
      return 3.0;
    case 'commercial':
      return 3.6;
    case 'historic':
      return 3.8;
    case 'industrial':
      return 4.4;
  }
}

interface ProceduralFacadePalette {
  wallBase: string;
  trim: string;
  mullion: string;
  glassDark: string;
  glassLit: string;
  roofBase: string;
  wallRough: number;
  glassRough: number;
  metalness: number;
}

const FACADE_PALETTES: Record<FacadeBuildingCategory, ProceduralFacadePalette> = {
  residential: {
    wallBase: '#d4c8b8',
    trim: '#ebe3d5',
    mullion: '#47433e',
    glassDark: '#263445',
    glassLit: '#c9a675',
    roofBase: '#7c4c3c',
    wallRough: 0.86,
    glassRough: 0.20,
    metalness: 0.04,
  },
  commercial: {
    wallBase: '#8a95a3',
    trim: '#626c78',
    mullion: '#2c333c',
    glassDark: '#2b4257',
    glassLit: '#7fa1b8',
    roofBase: '#696e75',
    wallRough: 0.56,
    glassRough: 0.14,
    metalness: 0.22,
  },
  historic: {
    wallBase: '#cfc3ae',
    trim: '#dfd5c3',
    mullion: '#3d3731',
    glassDark: '#232c38',
    glassLit: '#bfa174',
    roofBase: '#4d5259',
    wallRough: 0.88,
    glassRough: 0.22,
    metalness: 0.04,
  },
  industrial: {
    wallBase: '#8c8984',
    trim: '#6e6c68',
    mullion: '#36383b',
    glassDark: '#2c353d',
    glassLit: '#86949c',
    roofBase: '#5d6064',
    wallRough: 0.84,
    glassRough: 0.26,
    metalness: 0.16,
  },
};

function createProceduralFacadeCanvasTextures(
  category: FacadeBuildingCategory,
  tintHex?: string,
): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }

  const size = 256;
  let diffCanvas: HTMLCanvasElement;
  let roughCanvas: HTMLCanvasElement;
  let dCtx: CanvasRenderingContext2D | null;
  let rCtx: CanvasRenderingContext2D | null;
  try {
    diffCanvas = document.createElement('canvas');
    diffCanvas.width = size;
    diffCanvas.height = size;
    dCtx = diffCanvas.getContext('2d');

    roughCanvas = document.createElement('canvas');
    roughCanvas.width = size;
    roughCanvas.height = size;
    rCtx = roughCanvas.getContext('2d');
    if (!dCtx || !rCtx) return null;
  } catch {
    return null;
  }

  const pal = FACADE_PALETTES[category];
  let wallStyle = pal.wallBase;
  if (tintHex) {
    try {
      const c = new THREE.Color(tintHex);
      wallStyle = `#${c.getHexString()}`;
    } catch {
      wallStyle = pal.wallBase;
    }
  }

  const wallRoughByte = Math.round(clamp(pal.wallRough, 0.05, 1) * 255);
  const glassRoughByte = Math.round(clamp(pal.glassRough, 0.05, 1) * 255);
  const wallRoughStyle = `rgb(${wallRoughByte},${wallRoughByte},${wallRoughByte})`;
  const glassRoughStyle = `rgb(${glassRoughByte},${glassRoughByte},${glassRoughByte})`;

  dCtx.fillStyle = wallStyle;
  dCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = wallRoughStyle;
  rCtx.fillRect(0, 0, size, size);

  const cols = 4;
  const rows = 4;
  const cellW = size / cols;
  const cellH = size / rows;

  // Subtle horizontal masonry / spandrel courses
  for (let row = 0; row < rows; row++) {
    const y0 = row * cellH;
    // Floor stringcourse / cornice band at top of each story
    dCtx.fillStyle = pal.trim;
    dCtx.fillRect(0, y0, size, category === 'historic' ? 6 : 4);
    dCtx.fillStyle = 'rgba(0, 0, 0, 0.14)';
    dCtx.fillRect(0, y0 + (category === 'historic' ? 6 : 4), size, 2);

    if (category === 'historic') {
      // Ashlar stone course lines & subtle cornice dentils
      dCtx.fillStyle = 'rgba(0, 0, 0, 0.08)';
      dCtx.fillRect(0, y0 + cellH * 0.5, size, 1);
      for (let d = 2; d < size; d += 8) {
        dCtx.fillStyle = 'rgba(255, 255, 255, 0.20)';
        dCtx.fillRect(d, y0 + 1, 4, 3);
      }
    } else if (category === 'industrial') {
      // Vertical ribbed cladding seams
      dCtx.fillStyle = 'rgba(0, 0, 0, 0.07)';
      for (let x = 0; x < size; x += 16) {
        dCtx.fillRect(x, y0, 2, cellH);
      }
    }

    for (let col = 0; col < cols; col++) {
      const x0 = col * cellW;
      const hash = ((row * 31 + col * 17 + category.length * 13) % 11) / 11;
      const isLit = hash > 0.72;

      let winX: number;
      let winY: number;
      let winW: number;
      let winH: number;

      if (category === 'commercial') {
        // Curtain-wall wide ribbon windows
        winX = x0 + 4;
        winY = y0 + 10;
        winW = cellW - 8;
        winH = cellH - 18;
      } else if (category === 'industrial') {
        // High clerestory horizontal factory bays
        winX = x0 + 6;
        winY = y0 + 12;
        winW = cellW - 12;
        winH = cellH * 0.48;
      } else if (category === 'historic') {
        // Tall classical recessed windows
        winX = x0 + 14;
        winY = y0 + 13;
        winW = cellW - 28;
        winH = cellH - 22;
      } else {
        // Residential double-hung windows
        winX = x0 + 13;
        winY = y0 + 14;
        winW = cellW - 26;
        winH = cellH - 26;
      }

      // Outer frame / reveal shadow
      dCtx.fillStyle = pal.mullion;
      dCtx.fillRect(winX - 2, winY - 2, winW + 4, winH + 4);

      // Glazing pane with subtle sky-to-interior vertical gradient
      const grad = dCtx.createLinearGradient(0, winY, 0, winY + winH);
      grad.addColorStop(0, isLit ? pal.glassLit : pal.glassDark);
      grad.addColorStop(1, isLit ? pal.glassDark : '#161e28');
      dCtx.fillStyle = grad;
      dCtx.fillRect(winX, winY, winW, winH);

      rCtx.fillStyle = glassRoughStyle;
      rCtx.fillRect(winX, winY, winW, winH);

      // Mullions & muntins
      dCtx.fillStyle = pal.mullion;
      rCtx.fillStyle = wallRoughStyle;
      if (category === 'commercial') {
        const midX = winX + winW * 0.5;
        dCtx.fillRect(midX - 1, winY, 2, winH);
        rCtx.fillRect(midX - 1, winY, 2, winH);
      } else if (category === 'industrial') {
        const thirdW = winW / 3;
        dCtx.fillRect(winX + thirdW - 1, winY, 2, winH);
        dCtx.fillRect(winX + thirdW * 2 - 1, winY, 2, winH);
        dCtx.fillRect(winX, winY + winH * 0.5 - 1, winW, 2);
      } else {
        // Center vertical mullion + horizontal transom bar
        dCtx.fillRect(winX + winW * 0.5 - 1, winY, 2, winH);
        dCtx.fillRect(winX, winY + winH * 0.44 - 1, winW, 2);
        // Projecting lintel & sill
        dCtx.fillStyle = pal.trim;
        dCtx.fillRect(winX - 3, winY - 4, winW + 6, 3);
        dCtx.fillRect(winX - 3, winY + winH + 2, winW + 6, 3);
      }
    }
  }

  const map = new THREE.CanvasTexture(diffCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1 / cols, 1 / rows);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  map.needsUpdate = true;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(1 / cols, 1 / rows);
  roughnessMap.anisotropy = 4;
  roughnessMap.needsUpdate = true;

  return { map, roughnessMap };
}

// ============================================================================
// Context Assembly
// ============================================================================

export function createGeoContext(
  data: GeoContextData,
  opts: GeoContextBuildOptions = {},
): GeoContextHandle {
  const ownedGeometries: THREE.BufferGeometry[] = [];
  const ownedMaterials: THREE.Material[] = [];
  const ownedTextures: THREE.Texture[] = [];

  const root = new THREE.Group();
  root.name = `${data.id}_geo_context`;

  const terrainName = opts.terrainName ?? `${data.id}_terrain`;
  const terrainGeo = buildGeoTerrainGeometry(data.dem);
  ownedGeometries.push(terrainGeo);

  const terrainMat =
    opts.terrainMaterial ??
    new THREE.MeshStandardMaterial({
      color: 0x6f7b68,
      roughness: 0.92,
      metalness: 0.02,
    });
  if (!opts.terrainMaterial) ownedMaterials.push(terrainMat);

  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.name = terrainName;
  terrainMesh.receiveShadow = opts.receiveShadow ?? true;
  terrainMesh.castShadow = false;
  terrainMesh.userData.stageblock = { role: 'terrain' };
  root.add(terrainMesh);

  const sampleElevation = (x: number, z: number): number => sampleDemGridElevation(data.dem, x, z);

  // Buildings group: tag ONLY buildingsGroup (not individual child meshes)
  const buildingsGroup = new THREE.Group();
  buildingsGroup.name = `${data.id}_buildings`;
  buildingsGroup.userData.stageblock = {
    role: 'support',
    allowOverlap: true,
    relation: { kind: 'embeddedIn', targetName: terrainName, depth: 0.5 },
  };

  const sinkMeters = opts.buildingSinkMeters ?? 0.5;
  const buildingStyle: GeoBuildingStyle = opts.buildingStyle ?? 'massing';
  const buildingCastShadow = opts.castShadow ?? true;
  const buildingReceiveShadow = opts.receiveShadow ?? true;
  const buildingMaterialCache = new Map<string, THREE.MeshStandardMaterial>();
  const facadeMaterialCache = new Map<string, [THREE.MeshStandardMaterial, THREE.MeshStandardMaterial]>();
  let defaultBuildingMat: THREE.MeshStandardMaterial | null = null;

  const getMassingBuildingMaterial = (hexColor?: string): THREE.Material => {
    if (opts.buildingMaterial) return opts.buildingMaterial;
    if (hexColor) {
      const key = hexColor.trim().toLowerCase();
      const cached = buildingMaterialCache.get(key);
      if (cached) return cached;
      try {
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(hexColor),
          roughness: 0.85,
          metalness: 0.04,
        });
        buildingMaterialCache.set(key, mat);
        ownedMaterials.push(mat);
        return mat;
      } catch {
        // fall through to default building material on invalid OSM colour string
      }
    }
    if (!defaultBuildingMat) {
      defaultBuildingMat = new THREE.MeshStandardMaterial({
        color: 0xc9c2b8,
        roughness: 0.85,
        metalness: 0.04,
      });
      ownedMaterials.push(defaultBuildingMat);
    }
    return defaultBuildingMat;
  };

  const getProceduralFacadeMaterials = (
    building: GeoBuildingFeature,
  ): THREE.Material | THREE.Material[] => {
    if (opts.buildingMaterial) return opts.buildingMaterial;
    const category = classifyBuildingFacadeCategory(building);
    const colorKey = building.color ? building.color.trim().toLowerCase() : '';
    const cacheKey = `${category}|${colorKey}`;
    const cached = facadeMaterialCache.get(cacheKey);
    if (cached) return cached;

    const pal = FACADE_PALETTES[category];
    const texPair = createProceduralFacadeCanvasTextures(category, building.color);
    let wallColor = new THREE.Color(pal.wallBase);
    if (building.color) {
      try {
        wallColor = new THREE.Color(building.color);
      } catch {
        // keep category default
      }
    }

    const wallMat = new THREE.MeshStandardMaterial({
      color: texPair ? 0xffffff : wallColor,
      map: texPair?.map ?? null,
      roughnessMap: texPair?.roughnessMap ?? null,
      roughness: texPair ? 1.0 : pal.wallRough,
      metalness: pal.metalness,
    });
    wallMat.userData.stageblockFacadeCategory = category;

    const roofMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(pal.roofBase),
      roughness: 0.88,
      metalness: 0.04,
    });
    roofMat.userData.stageblockFacadeCategory = `${category}:roof`;

    if (texPair) {
      ownedTextures.push(texPair.map, texPair.roughnessMap);
    }
    ownedMaterials.push(wallMat, roofMat);

    const pair: [THREE.MeshStandardMaterial, THREE.MeshStandardMaterial] = [wallMat, roofMat];
    facadeMaterialCache.set(cacheKey, pair);
    return pair;
  };

  for (const building of data.buildings) {
    const groundY = sampleElevation(building.centroid[0], building.centroid[1]);
    const baseY = groundY - sinkMeters;
    const facadeCategory =
      buildingStyle === 'procedural-facade' ? classifyBuildingFacadeCategory(building) : null;
    const bGeoOpts: BuildingGeometryOptions | undefined =
      building.roofShape || building.roofHeightMeters !== undefined || facadeCategory
        ? {
            roofShape: building.roofShape,
            roofHeightMeters: building.roofHeightMeters,
            storyHeightMeters: facadeCategory
              ? facadeStoryHeightForCategory(facadeCategory)
              : undefined,
          }
        : undefined;

    const bGeo = buildBuildingGeometry(
      building.footprint,
      building.heightMeters + sinkMeters,
      building.minHeightMeters,
      baseY,
      bGeoOpts,
    );
    const pos = bGeo.getAttribute('position');
    if (!pos || pos.count === 0) {
      bGeo.dispose();
      continue;
    }
    ownedGeometries.push(bGeo);

    const bMat =
      buildingStyle === 'procedural-facade'
        ? getProceduralFacadeMaterials(building)
        : getMassingBuildingMaterial(building.color);

    const mesh = new THREE.Mesh(bGeo, bMat);
    mesh.name = building.name ?? building.id;
    mesh.castShadow = buildingCastShadow;
    mesh.receiveShadow = buildingReceiveShadow;
    buildingsGroup.add(mesh);
  }
  root.add(buildingsGroup);

  // Roads group
  const roadsGroup = new THREE.Group();
  roadsGroup.name = `${data.id}_roads`;
  roadsGroup.userData.stageblock = {
    role: 'terrain',
    excludeFromGtao: true,
    allowOverlap: true,
    allowFloat: true,
  };

  let roadMat: THREE.Material | null = opts.roadMaterial ?? null;
  for (const road of data.roads) {
    const rGeo = buildRoadRibbonGeometry(road, sampleElevation);
    const pos = rGeo.getAttribute('position');
    if (!pos || pos.count === 0) {
      rGeo.dispose();
      continue;
    }
    ownedGeometries.push(rGeo);
    if (!roadMat) {
      roadMat = new THREE.MeshStandardMaterial({
        color: 0x3b3f46,
        roughness: 0.9,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      ownedMaterials.push(roadMat);
    }
    const mesh = new THREE.Mesh(rGeo, roadMat);
    mesh.name = road.name ?? road.id;
    mesh.receiveShadow = true;
    roadsGroup.add(mesh);
  }

  if (opts.roadCurbs === true && data.roads.length > 0) {
    const curbsGeo = buildRoadCurbsGeometry(data.roads, sampleElevation);
    const curbPos = curbsGeo.getAttribute('position');
    if (curbPos && curbPos.count > 0) {
      ownedGeometries.push(curbsGeo);
      const curbMat = new THREE.MeshStandardMaterial({
        color: 0x9fa3a8,
        roughness: 0.88,
        metalness: 0.02,
      });
      ownedMaterials.push(curbMat);
      const curbMesh = new THREE.Mesh(curbsGeo, curbMat);
      curbMesh.name = `${data.id}_road_curbs`;
      curbMesh.receiveShadow = true;
      curbMesh.castShadow = opts.castShadow ?? true;
      roadsGroup.add(curbMesh);
    } else {
      curbsGeo.dispose();
    }

    const markingsGeo = buildRoadCenterMarkingsGeometry(data.roads, sampleElevation);
    const markPos = markingsGeo.getAttribute('position');
    if (markPos && markPos.count > 0) {
      ownedGeometries.push(markingsGeo);
      const markMat = new THREE.MeshStandardMaterial({
        color: 0xe4e0d5,
        roughness: 0.78,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      ownedMaterials.push(markMat);
      const markMesh = new THREE.Mesh(markingsGeo, markMat);
      markMesh.name = `${data.id}_road_markings`;
      markMesh.receiveShadow = true;
      roadsGroup.add(markMesh);
    } else {
      markingsGeo.dispose();
    }
  }
  root.add(roadsGroup);

  // Water group
  const waterGroup = new THREE.Group();
  waterGroup.name = `${data.id}_water`;
  if (data.water.length > 0) {
    waterGroup.userData.stageblock = {
      role: 'water',
      allowOverlap: true,
      allowFloat: true,
    };
    let waterMat: THREE.Material | null = opts.waterMaterial ?? null;
    for (const wf of data.water) {
      if (!wf.closed || wf.points.length < 3) continue;
      const avgX = wf.points.reduce((s, p) => s + p[0], 0) / wf.points.length;
      const avgZ = wf.points.reduce((s, p) => s + p[1], 0) / wf.points.length;
      const wy = sampleElevation(avgX, avgZ) - 0.15;
      const wGeo = buildBuildingGeometry(wf.points, 0.25, 0, wy);
      const pos = wGeo.getAttribute('position');
      if (!pos || pos.count === 0) {
        wGeo.dispose();
        continue;
      }
      ownedGeometries.push(wGeo);
      if (!waterMat) {
        waterMat = new THREE.MeshStandardMaterial({
          color: 0x2c6e91,
          roughness: 0.18,
          metalness: 0.05,
        });
        ownedMaterials.push(waterMat);
      }
      const wMesh = new THREE.Mesh(wGeo, waterMat);
      wMesh.name = wf.name ?? wf.id;
      wMesh.receiveShadow = true;
      waterGroup.add(wMesh);
    }
  }
  root.add(waterGroup);

  // 3D Tiles group (holds metadata cleanly without errors when 3D Tiles are absent)
  const tiles3dGroup = new THREE.Group();
  tiles3dGroup.name = `${data.id}_tiles3d`;
  tiles3dGroup.userData.tiles3d = data.tiles3d ?? null;
  root.add(tiles3dGroup);

  const groundObject = (obj: THREE.Object3D, x: number, z: number, sink = 0): void => {
    const groundY = sampleElevation(x, z);
    obj.position.set(x, obj.position.y, z);
    obj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(obj);
    if (!box.isEmpty() && Number.isFinite(box.min.y)) {
      obj.position.y += groundY - sink - box.min.y;
    } else {
      obj.position.y = groundY - sink;
    }
    obj.updateMatrixWorld(true);
  };

  const dispose = (): void => {
    for (const g of ownedGeometries) g.dispose();
    for (const m of ownedMaterials) m.dispose();
    for (const t of ownedTextures) t.dispose();
    ownedGeometries.length = 0;
    ownedMaterials.length = 0;
    ownedTextures.length = 0;
  };

  return {
    data,
    root,
    terrainMesh,
    buildingsGroup,
    roadsGroup,
    tiles3dGroup,
    waterGroup,
    sampleElevation,
    groundObject,
    dispose,
  };
}

// ============================================================================
// Portable PNG Decoder (Browser canvas + Web-standard DecompressionStream)
// ============================================================================

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

async function zlibDecompress(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('DecompressionStream is not available in this runtime.');
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const stream = new Blob([copy.buffer]).stream().pipeThrough(new DecompressionStream('deflate'));
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

async function decodePngViaDecompressionStream(bytes: Uint8Array): Promise<DecodedPngImage> {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 8) {
    throw new Error('Invalid PNG: buffer too short.');
  }
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== sig[i]) {
      throw new Error('Invalid PNG signature.');
    }
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let palette: Uint8Array | null = null;
  const idatChunks: Uint8Array[] = [];
  let totalIdatBytes = 0;

  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) break;

    if (type === 'IHDR') {
      width = view.getUint32(dataStart, false);
      height = view.getUint32(dataStart + 4, false);
      bitDepth = bytes[dataStart + 8];
      colorType = bytes[dataStart + 9];
      const compression = bytes[dataStart + 10];
      const filter = bytes[dataStart + 11];
      const interlace = bytes[dataStart + 12];
      if (bitDepth !== 8 || compression !== 0 || filter !== 0 || interlace !== 0) {
        throw new Error(
          `Unsupported PNG format (bitDepth=${bitDepth}, colorType=${colorType}, interlace=${interlace}).`,
        );
      }
    } else if (type === 'PLTE') {
      palette = bytes.subarray(dataStart, dataEnd);
    } else if (type === 'IDAT') {
      const chunk = bytes.subarray(dataStart, dataEnd);
      idatChunks.push(chunk);
      totalIdatBytes += chunk.length;
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || idatChunks.length === 0) {
    throw new Error('PNG missing IHDR or IDAT chunks.');
  }

  let channels = 4;
  if (colorType === 0 || colorType === 3) channels = 1;
  else if (colorType === 2) channels = 3;
  else if (colorType === 4) channels = 2;
  else if (colorType === 6) channels = 4;
  else throw new Error(`Unsupported PNG colorType=${colorType}.`);

  const idat = new Uint8Array(totalIdatBytes);
  let pos = 0;
  for (const c of idatChunks) {
    idat.set(c, pos);
    pos += c.length;
  }

  const raw = await zlibDecompress(idat);
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) {
    throw new Error('PNG decompressed scanline length mismatch.');
  }

  const unfiltered = new Uint8Array(height * stride);
  const prevRow = new Uint8Array(stride);

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filterType = raw[rowStart];
    const outStart = y * stride;

    for (let x = 0; x < stride; x++) {
      const filt = raw[rowStart + 1 + x];
      const a = x >= channels ? unfiltered[outStart + x - channels] : 0;
      const b = prevRow[x];
      const c = x >= channels ? prevRow[x - channels] : 0;
      let val = filt;
      if (filterType === 1) val = (filt + a) & 0xff;
      else if (filterType === 2) val = (filt + b) & 0xff;
      else if (filterType === 3) val = (filt + Math.floor((a + b) / 2)) & 0xff;
      else if (filterType === 4) val = (filt + paethPredictor(a, b, c)) & 0xff;
      unfiltered[outStart + x] = val;
    }

    prevRow.set(unfiltered.subarray(outStart, outStart + stride));
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const dst = i * 4;
    if (colorType === 6) {
      const src = i * 4;
      rgba[dst] = unfiltered[src];
      rgba[dst + 1] = unfiltered[src + 1];
      rgba[dst + 2] = unfiltered[src + 2];
      rgba[dst + 3] = unfiltered[src + 3];
    } else if (colorType === 2) {
      const src = i * 3;
      rgba[dst] = unfiltered[src];
      rgba[dst + 1] = unfiltered[src + 1];
      rgba[dst + 2] = unfiltered[src + 2];
      rgba[dst + 3] = 255;
    } else if (colorType === 0) {
      const g = unfiltered[i];
      rgba[dst] = g;
      rgba[dst + 1] = g;
      rgba[dst + 2] = g;
      rgba[dst + 3] = 255;
    } else if (colorType === 4) {
      const src = i * 2;
      const g = unfiltered[src];
      rgba[dst] = g;
      rgba[dst + 1] = g;
      rgba[dst + 2] = g;
      rgba[dst + 3] = unfiltered[src + 1];
    } else if (colorType === 3 && palette) {
      const pIdx = unfiltered[i] * 3;
      rgba[dst] = palette[pIdx] ?? 0;
      rgba[dst + 1] = palette[pIdx + 1] ?? 0;
      rgba[dst + 2] = palette[pIdx + 2] ?? 0;
      rgba[dst + 3] = 255;
    }
  }

  return { width, height, data: rgba };
}

async function defaultDecodePng(bytes: Uint8Array): Promise<DecodedPngImage> {
  if (typeof createImageBitmap === 'function') {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], { type: 'image/png' });
    if (typeof OffscreenCanvas !== 'undefined') {
      const bitmap = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        return { width: img.width, height: img.height, data: img.data };
      }
      bitmap.close();
    } else if (typeof document !== 'undefined') {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        return { width: img.width, height: img.height, data: img.data };
      }
      bitmap.close();
    }
  }
  return decodePngViaDecompressionStream(bytes);
}

// ============================================================================
// Live / URL Geo Context Loader
// ============================================================================

function resolveRelativeUrl(baseUrl: string, rel: string): string {
  if (/^https?:\/\//i.test(rel)) return rel;
  const slashIdx = baseUrl.lastIndexOf('/');
  const dir = slashIdx >= 0 ? baseUrl.slice(0, slashIdx + 1) : '';
  return `${dir}${rel.replace(/^\.\//, '')}`;
}

function latLonToTileFloat(lat: number, lon: number, zoom: number): [number, number] {
  const n = Math.pow(2, zoom);
  const clampedLat = clamp(lat, -85.0511, 85.0511);
  const latRad = (clampedLat * Math.PI) / 180;
  const fx = ((lon + 180) / 360) * n;
  const fy = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return [fx, fy];
}

function redactSecret(text: string, ...secrets: Array<string | undefined>): string {
  let out = text.replace(/([?&](?:key|accessToken|token|api_key|apiKey)=)[^&\s]+/gi, '$1REDACTED');
  for (const secret of secrets) {
    if (secret && secret.length > 0) {
      out = out.split(secret).join('REDACTED');
      const encoded = encodeURIComponent(secret);
      if (encoded !== secret) {
        out = out.split(encoded).join('REDACTED');
      }
    }
  }
  return out;
}

function sanitizeTiles3dUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    for (const key of ['key', 'accessToken', 'token', 'api_key', 'apiKey']) {
      u.searchParams.delete(key);
    }
    return u.toString();
  } catch {
    return rawUrl.split('?')[0];
  }
}

function createFlatDemGrid(
  radiusMeters: number,
  gridSize: number,
  provider: 'flat' | 'fallback-flat',
): GeoDemGrid {
  return {
    provider,
    gridSize,
    extentMeters: radiusMeters * 2,
    minElevationMeters: 0,
    maxElevationMeters: 0,
    originElevationMeters: 0,
    heightsMeters: new Array<number>(gridSize * gridSize).fill(0),
  };
}

function buildDemGridFromAbsolute(
  provider: DemProviderKind,
  gridSize: number,
  extentMeters: number,
  absHeights: number[],
): GeoDemGrid {
  const centerDem: GeoDemGrid = {
    provider,
    gridSize,
    extentMeters,
    minElevationMeters: 0,
    maxElevationMeters: 0,
    originElevationMeters: 0,
    heightsMeters: absHeights,
  };
  const originElevationMeters = sampleDemGridElevation(centerDem, 0, 0);
  let minElev = Infinity;
  let maxElev = -Infinity;
  const heightsMeters = new Array<number>(absHeights.length);
  for (let i = 0; i < absHeights.length; i++) {
    const abs = absHeights[i];
    if (abs < minElev) minElev = abs;
    if (abs > maxElev) maxElev = abs;
    heightsMeters[i] = abs - originElevationMeters;
  }
  return {
    provider,
    gridSize,
    extentMeters,
    minElevationMeters: Number.isFinite(minElev) ? minElev : 0,
    maxElevationMeters: Number.isFinite(maxElev) ? maxElev : 0,
    originElevationMeters,
    heightsMeters,
  };
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function loadGeoContext(opts: LoadGeoContextOptions): Promise<GeoContextHandle> {
  if (opts.data) {
    return createGeoContext(opts.data, opts);
  }

  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function' && !opts.data) {
    throw new Error('[stageblock/tiles] fetchImpl is required in environments without global fetch.');
  }
  const timeoutMs = opts.timeoutMs ?? 15000;

  if (opts.url) {
    const res = await fetchWithTimeout(fetchImpl, opts.url, {}, timeoutMs);
    if (!res.ok) {
      throw new Error(`[stageblock/tiles] Failed to load geo URL ${opts.url}: HTTP ${res.status}`);
    }
    const json = (await res.json()) as GeoContextData | GeoManifest;
    if (
      json &&
      typeof json === 'object' &&
      'files' in json &&
      json.files &&
      typeof json.files.geo === 'string'
    ) {
      const manifest = json as GeoManifest;
      const geoUrl = resolveRelativeUrl(opts.url, manifest.files.geo!);
      const geoRes = await fetchWithTimeout(fetchImpl, geoUrl, {}, timeoutMs);
      if (!geoRes.ok) {
        throw new Error(`[stageblock/tiles] Failed to load ${geoUrl}: HTTP ${geoRes.status}`);
      }
      const geoData = (await geoRes.json()) as GeoContextData;
      return createGeoContext(geoData, opts);
    }
    return createGeoContext(json as GeoContextData, opts);
  }

  if (opts.lat === undefined || opts.lon === undefined) {
    throw new Error('[stageblock/tiles] loadGeoContext requires opts.data, opts.url, or (opts.lat, opts.lon).');
  }

  const lat = opts.lat;
  const lon = opts.lon;
  if (!Number.isFinite(lat) || lat < -85.0511 || lat > 85.0511) {
    throw new Error(`[stageblock/tiles] Invalid latitude ${lat}; must be within [-85.0511, 85.0511].`);
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new Error(`[stageblock/tiles] Invalid longitude ${lon}; must be within [-180, 180].`);
  }

  const radiusMeters = opts.radiusMeters ?? 250;
  if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) {
    throw new Error(
      `[stageblock/tiles] Invalid radiusMeters ${radiusMeters}; must be a finite number > 0.`,
    );
  }
  const gridSize = opts.gridSize ?? 65;
  if (!Number.isFinite(gridSize) || Math.trunc(gridSize) !== gridSize || gridSize < 2) {
    throw new Error(
      `[stageblock/tiles] Invalid gridSize ${gridSize}; must be an integer >= 2.`,
    );
  }
  const zoom = opts.zoom ?? 14;
  if (!Number.isFinite(zoom) || Math.trunc(zoom) !== zoom || zoom < 0 || zoom > 22) {
    throw new Error(`[stageblock/tiles] Invalid zoom ${zoom}; must be an integer in [0, 22].`);
  }
  const warnings: string[] = [];
  const requestedProvider = opts.provider ?? 'auto';
  let activeProvider: GeoContextData['activeProvider'] = 'osm';
  let fallbackUsed = false;
  let tiles3d: GeoTiles3dDescriptor | undefined;

  if (requestedProvider === 'google-3dtiles' && !opts.googleApiKey) {
    warnings.push(
      'Google 3D Tiles requested without googleApiKey; falling back to keyless OSM + DEM.',
    );
    fallbackUsed = true;
    activeProvider = 'osm';
  } else if (requestedProvider === 'cesium-ion' && !opts.cesiumToken) {
    warnings.push(
      'Cesium Ion requested without cesiumToken; falling back to keyless OSM + DEM.',
    );
    fallbackUsed = true;
    activeProvider = 'osm';
  } else if (
    requestedProvider === 'google-3dtiles' ||
    (requestedProvider === 'auto' && opts.googleApiKey)
  ) {
    const probeUrl = `${GOOGLE_3DTILES_ROOT}?key=${encodeURIComponent(opts.googleApiKey!)}`;
    try {
      const probeRes = await fetchWithTimeout(fetchImpl, probeUrl, {}, timeoutMs);
      if (probeRes.ok) {
        activeProvider = 'google-3dtiles';
        tiles3d = {
          provider: 'google-3dtiles',
          rootUrl: GOOGLE_3DTILES_ROOT,
          apiKeyEnvVar: 'GOOGLE_3D_TILES_API_KEY',
          validated: true,
        };
      } else {
        warnings.push(
          `Google 3D Tiles probe failed (HTTP ${probeRes.status}); falling back to keyless OSM + DEM.`,
        );
        fallbackUsed = true;
        activeProvider = 'osm';
        tiles3d = {
          provider: 'google-3dtiles',
          rootUrl: GOOGLE_3DTILES_ROOT,
          apiKeyEnvVar: 'GOOGLE_3D_TILES_API_KEY',
          validated: false,
        };
      }
    } catch (err) {
      const msg = redactSecret(
        err instanceof Error ? err.message : String(err),
        opts.googleApiKey,
      );
      warnings.push(
        `Google 3D Tiles probe error (${msg}); falling back to keyless OSM + DEM.`,
      );
      fallbackUsed = true;
      activeProvider = 'osm';
      tiles3d = {
        provider: 'google-3dtiles',
        rootUrl: GOOGLE_3DTILES_ROOT,
        apiKeyEnvVar: 'GOOGLE_3D_TILES_API_KEY',
        validated: false,
      };
    }
  } else if (
    requestedProvider === 'cesium-ion' ||
    (requestedProvider === 'auto' && opts.cesiumToken)
  ) {
    const assetId = opts.cesiumAssetId ?? 2275207;
    const endpointUrl = `https://api.cesium.com/v1/assets/${assetId}/endpoint`;
    try {
      const probeRes = await fetchWithTimeout(
        fetchImpl,
        endpointUrl,
        { headers: { Authorization: `Bearer ${opts.cesiumToken!}` } },
        timeoutMs,
      );
      if (probeRes.ok) {
        const body = (await probeRes.json()) as {
          url?: string;
          attributions?: Array<{ html?: string } | string>;
        };
        activeProvider = 'cesium-ion';
        tiles3d = {
          provider: 'cesium-ion',
          rootUrl: sanitizeTiles3dUrl(body.url ?? endpointUrl),
          assetId,
          apiKeyEnvVar: 'CESIUM_ION_TOKEN',
          validated: true,
          attributions: Array.isArray(body.attributions)
            ? body.attributions.map((a) => (typeof a === 'string' ? a : a.html ?? '')).filter(Boolean)
            : undefined,
        };
      } else {
        warnings.push(
          `Cesium Ion probe failed (HTTP ${probeRes.status}); falling back to keyless OSM + DEM.`,
        );
        fallbackUsed = true;
        activeProvider = 'osm';
        tiles3d = {
          provider: 'cesium-ion',
          rootUrl: endpointUrl,
          assetId,
          apiKeyEnvVar: 'CESIUM_ION_TOKEN',
          validated: false,
        };
      }
    } catch (err) {
      const msg = redactSecret(
        err instanceof Error ? err.message : String(err),
        opts.cesiumToken,
      );
      warnings.push(
        `Cesium Ion probe error (${msg}); falling back to keyless OSM + DEM.`,
      );
      fallbackUsed = true;
      activeProvider = 'osm';
      tiles3d = {
        provider: 'cesium-ion',
        rootUrl: endpointUrl,
        assetId,
        apiKeyEnvVar: 'CESIUM_ION_TOKEN',
        validated: false,
      };
    }
  }

  // Fetch Overpass OSM context
  let buildings: GeoBuildingFeature[] = [];
  let roads: GeoRoadFeature[] = [];
  let water: GeoWaterFeature[] = [];
  const overpassUrl = opts.overpassUrl ?? DEFAULT_OVERPASS_URL;
  const overpassQuery = `[out:json][timeout:25];(way["building"](around:${radiusMeters},${lat},${lon});way["highway"](around:${radiusMeters},${lat},${lon});way["natural"="water"](around:${radiusMeters},${lat},${lon}););(._;>;);out body;`;
  try {
    const osmRes = await fetchWithTimeout(
      fetchImpl,
      overpassUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(overpassQuery)}`,
      },
      timeoutMs,
    );
    if (!osmRes.ok) {
      warnings.push(`Overpass API returned HTTP ${osmRes.status}; using empty OSM geometry.`);
    } else {
      const osmJson = await osmRes.json();
      const parsed = parseOverpassGeoContext(osmJson, { lat, lon, radiusMeters });
      buildings = parsed.buildings;
      roads = parsed.roads;
      water = parsed.water;
    }
  } catch (err) {
    warnings.push(
      `Overpass API fetch failed (${err instanceof Error ? err.message : String(err)}); using empty OSM geometry.`,
    );
  }

  // Fetch DEM
  const demProvider = opts.demProvider ?? 'terrarium';
  const extentMeters = radiusMeters * 2;
  let dem: GeoDemGrid;
  if (demProvider === 'flat') {
    dem = createFlatDemGrid(radiusMeters, gridSize, 'flat');
  } else if (demProvider === 'open-elevation') {
    const demUrl = opts.demUrl ?? DEFAULT_OPEN_ELEVATION_URL;
    try {
      const locations: Array<{ latitude: number; longitude: number }> = [];
      const half = extentMeters * 0.5;
      for (let row = 0; row < gridSize; row++) {
        const z = -half + (row / (gridSize - 1)) * extentMeters;
        for (let col = 0; col < gridSize; col++) {
          const x = -half + (col / (gridSize - 1)) * extentMeters;
          const [ptLat, ptLon] = localMetersToLatLon(x, z, lat, lon);
          locations.push({ latitude: ptLat, longitude: ptLon });
        }
      }
      const res = await fetchWithTimeout(
        fetchImpl,
        demUrl,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ locations }),
        },
        timeoutMs,
      );
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = (await res.json()) as { results?: Array<{ elevation?: number }> };
      const results = json.results;
      if (!Array.isArray(results) || results.length !== locations.length) {
        throw new Error('Open-Elevation response count mismatch');
      }
      const absHeights = results.map((r) => (typeof r.elevation === 'number' ? r.elevation : 0));
      dem = buildDemGridFromAbsolute('open-elevation', gridSize, extentMeters, absHeights);
    } catch (err) {
      warnings.push(
        `Open-Elevation DEM failed (${err instanceof Error ? err.message : String(err)}); falling back to flat terrain.`,
      );
      dem = createFlatDemGrid(radiusMeters, gridSize, 'fallback-flat');
    }
  } else {
    // Terrarium PNG tiles
    const demTemplate = opts.demUrl ?? DEFAULT_TERRARIUM_URL;
    const decodePng = opts.decodePng ?? defaultDecodePng;
    try {
      const half = extentMeters * 0.5;
      const [nwLat, nwLon] = localMetersToLatLon(-half, -half, lat, lon);
      const [seLat, seLon] = localMetersToLatLon(half, half, lat, lon);
      const [fx0, fy0] = latLonToTileFloat(nwLat, nwLon, zoom);
      const [fx1, fy1] = latLonToTileFloat(seLat, seLon, zoom);
      const minTx = Math.floor(Math.min(fx0, fx1));
      const maxTx = Math.floor(Math.max(fx0, fx1));
      const minTy = Math.floor(Math.min(fy0, fy1));
      const maxTy = Math.floor(Math.max(fy0, fy1));

      const tiles = new Map<string, DecodedPngImage>();
      for (let ty = minTy; ty <= maxTy; ty++) {
        for (let tx = minTx; tx <= maxTx; tx++) {
          const tileUrl = demTemplate
            .replace('{z}', String(zoom))
            .replace('{x}', String(tx))
            .replace('{y}', String(ty));
          const res = await fetchWithTimeout(fetchImpl, tileUrl, {}, timeoutMs);
          if (!res.ok) {
            throw new Error(`Terrarium tile ${zoom}/${tx}/${ty} HTTP ${res.status}`);
          }
          const bytes = new Uint8Array(await res.arrayBuffer());
          tiles.set(`${tx}:${ty}`, await decodePng(bytes));
        }
      }

      const sampleTileAt = (ptLat: number, ptLon: number): number => {
        const [fx, fy] = latLonToTileFloat(ptLat, ptLon, zoom);
        const tx = Math.floor(fx);
        const ty = Math.floor(fy);
        const tile = tiles.get(`${tx}:${ty}`) ?? tiles.values().next().value;
        if (!tile) return 0;
        const px = clamp((fx - tx) * tile.width - 0.5, 0, tile.width - 1);
        const py = clamp((fy - ty) * tile.height - 0.5, 0, tile.height - 1);
        const x0 = Math.floor(px);
        const y0 = Math.floor(py);
        const x1 = Math.min(tile.width - 1, x0 + 1);
        const y1 = Math.min(tile.height - 1, y0 + 1);
        const sx = px - x0;
        const sy = py - y0;

        const readElev = (ix: number, iy: number): number => {
          const idx = (iy * tile.width + ix) * 4;
          return decodeTerrariumPixel(tile.data[idx], tile.data[idx + 1], tile.data[idx + 2]);
        };
        const e00 = readElev(x0, y0);
        const e10 = readElev(x1, y0);
        const e01 = readElev(x0, y1);
        const e11 = readElev(x1, y1);
        const e0 = e00 * (1 - sx) + e10 * sx;
        const e1 = e01 * (1 - sx) + e11 * sx;
        return e0 * (1 - sy) + e1 * sy;
      };

      const absHeights = new Array<number>(gridSize * gridSize);
      for (let row = 0; row < gridSize; row++) {
        const z = -half + (row / (gridSize - 1)) * extentMeters;
        for (let col = 0; col < gridSize; col++) {
          const x = -half + (col / (gridSize - 1)) * extentMeters;
          const [ptLat, ptLon] = localMetersToLatLon(x, z, lat, lon);
          absHeights[row * gridSize + col] = sampleTileAt(ptLat, ptLon);
        }
      }
      dem = buildDemGridFromAbsolute('terrarium', gridSize, extentMeters, absHeights);
    } catch (err) {
      warnings.push(
        `Terrarium DEM failed (${err instanceof Error ? err.message : String(err)}); falling back to flat terrain.`,
      );
      dem = createFlatDemGrid(radiusMeters, gridSize, 'fallback-flat');
    }
  }

  const geoData: GeoContextData = {
    version: 1,
    id: opts.id ?? `geo_${lat.toFixed(4)}_${lon.toFixed(4)}`,
    origin: {
      lat,
      lon,
      radiusMeters,
      elevationMeters: dem.originElevationMeters,
    },
    activeProvider,
    fallbackUsed,
    dem,
    buildings,
    roads,
    water,
  };
  if (tiles3d) geoData.tiles3d = tiles3d;
  if (warnings.length > 0) geoData.warnings = warnings;

  return createGeoContext(geoData, opts);
}
