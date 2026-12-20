import * as THREE from 'three';

export type GeoProviderKind = 'auto' | 'osm' | 'google-3dtiles' | 'cesium-ion';
export type DemProviderKind = 'terrarium' | 'open-elevation' | 'flat';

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
      if (tags['roof:shape']) building.roofShape = tags['roof:shape'];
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

export function buildBuildingGeometry(
  footprint: Array<[number, number]>,
  heightMeters: number,
  minHeightMeters = 0,
  baseElevation = 0,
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
  const wallH = y1 - y0;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // 1) Perimeter walls with split per-face vertices and outward normals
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

    const baseV = positions.length / 3;
    // b0, b1, t1, t0
    positions.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y1, az);
    normals.push(nx, 0, nz, nx, 0, nz, nx, 0, nz, nx, 0, nz);
    uvs.push(uCursor, 0, uCursor + edgeLen, 0, uCursor + edgeLen, wallH, uCursor, wallH);
    uCursor += edgeLen;

    indices.push(baseV, baseV + 2, baseV + 1, baseV, baseV + 3, baseV + 2);
  }

  // 2) Triangulated roof (+Y) and base (-Y) caps
  const contour = pts.map(([x, z]) => new THREE.Vector2(x, z));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  if (tris.length > 0) {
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

    const roofBaseV = positions.length / 3;
    for (const [x, z] of pts) {
      positions.push(x, y1, z);
      normals.push(0, 1, 0);
      uvs.push((x - minX) / spanX, (z - minZ) / spanZ);
    }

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
        // 2D CCW maps to -Y in 3D (x, y, z): reverse for +Y roof cap, keep for -Y base cap
        indices.push(roofBaseV + ia, roofBaseV + ic, roofBaseV + ib);
        indices.push(floorBaseV + ia, floorBaseV + ib, floorBaseV + ic);
      } else {
        indices.push(roofBaseV + ia, roofBaseV + ib, roofBaseV + ic);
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

function buildRoadRibbonGeometry(
  road: GeoRoadFeature,
  sampleElevation: (x: number, z: number) => number,
): THREE.BufferGeometry {
  const raw = road.points;
  if (raw.length < 2) return createEmptyIndexedGeometry();

  // Subdivide segments > 8m so ribbons hug undulating terrain
  const dense: Array<[number, number]> = [];
  for (let i = 0; i < raw.length - 1; i++) {
    const [ax, az] = raw[i];
    const [bx, bz] = raw[i + 1];
    const dist = Math.hypot(bx - ax, bz - az);
    const steps = Math.max(1, Math.ceil(dist / 8));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      dense.push([ax + (bx - ax) * t, az + (bz - az) * t]);
    }
  }
  dense.push(raw[raw.length - 1]);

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

// ============================================================================
// Context Assembly
// ============================================================================

export function createGeoContext(
  data: GeoContextData,
  opts: GeoContextBuildOptions = {},
): GeoContextHandle {
  const ownedGeometries: THREE.BufferGeometry[] = [];
  const ownedMaterials: THREE.Material[] = [];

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
  const buildingCastShadow = opts.castShadow ?? true;
  const buildingReceiveShadow = opts.receiveShadow ?? true;
  const buildingMaterialCache = new Map<string, THREE.MeshStandardMaterial>();
  let defaultBuildingMat: THREE.MeshStandardMaterial | null = null;

  const getBuildingMaterial = (hexColor?: string): THREE.Material => {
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

  for (const building of data.buildings) {
    const groundY = sampleElevation(building.centroid[0], building.centroid[1]);
    const baseY = groundY - sinkMeters;
    const bGeo = buildBuildingGeometry(
      building.footprint,
      building.heightMeters + sinkMeters,
      building.minHeightMeters,
      baseY,
    );
    const pos = bGeo.getAttribute('position');
    if (!pos || pos.count === 0) {
      bGeo.dispose();
      continue;
    }
    ownedGeometries.push(bGeo);

    const mesh = new THREE.Mesh(bGeo, getBuildingMaterial(building.color));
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
    ownedGeometries.length = 0;
    ownedMaterials.length = 0;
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
