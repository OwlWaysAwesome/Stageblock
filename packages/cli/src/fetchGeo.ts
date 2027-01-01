import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {
  getNumberFlag,
  getSignedNumberFlag,
  getStringFlag,
  type ParsedArgs,
} from './args.js';
import { assertSafeRemoteUrl, readResponseBufferWithLimit } from './security.js';
import type {
  AssetManifest,
  DemProviderKind,
  FetchGeoOptions,
  FetchGeoResult,
  GeoBuildingFeature,
  GeoContextData,
  GeoDemGrid,
  GeoProviderKind,
  GeoRoadFeature,
  GeoTiles3dDescriptor,
  GeoWaterFeature,
} from './types.js';

const DEFAULT_OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const DEFAULT_TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const DEFAULT_OPEN_ELEVATION_URL = 'https://api.open-elevation.com/api/v1/lookup';
const GOOGLE_3DTILES_ROOT = 'https://tile.googleapis.com/v1/3dtiles/root.json';
const DEFAULT_CESIUM_ASSET_ID = 2275207;
const METERS_PER_DEG_LAT = 111320;

const VALID_GEO_PROVIDERS: readonly GeoProviderKind[] = [
  'auto',
  'osm',
  'google-3dtiles',
  'cesium-ion',
];
const VALID_DEM_PROVIDERS: readonly DemProviderKind[] = [
  'terrarium',
  'open-elevation',
  'flat',
];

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

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function sanitizeGeoId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^[._-]+|[._-]+$/g, '');
  return cleaned.length > 0 ? cleaned : 'geo_context';
}

function redactSecret(text: string, secret?: string): string {
  let out = text.replace(/([?&](?:key|accessToken|token|api_key|apiKey)=)[^&\s]+/gi, '$1REDACTED');
  if (secret && secret.length > 0) {
    out = out.split(secret).join('REDACTED');
  }
  return out;
}

export function sanitizeTiles3dUrl(rawUrl: string): string {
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
    if ((x - prev[0]) ** 2 + (z - prev[1]) ** 2 > 1e-8) {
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
        Array.isArray(raw.nodes) &&
        raw.nodes.length >= 3 &&
        raw.nodes[0] === raw.nodes[raw.nodes.length - 1];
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

function latLonToTileFloat(lat: number, lon: number, zoom: number): [number, number] {
  const n = Math.pow(2, zoom);
  const clampedLat = clamp(lat, -85.0511, 85.0511);
  const latRad = (clampedLat * Math.PI) / 180;
  const fx = ((lon + 180) / 360) * n;
  const fy = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return [fx, fy];
}

function sampleDemGridElevation(dem: GeoDemGrid, x: number, z: number): number {
  const n = Math.max(2, Math.floor(dem.gridSize));
  const extent = Math.max(1e-6, dem.extentMeters);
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

function buildDemGridFromAbsolute(
  provider: DemProviderKind,
  gridSize: number,
  extentMeters: number,
  absHeights: number[],
): GeoDemGrid {
  const tmpDem: GeoDemGrid = {
    provider,
    gridSize,
    extentMeters,
    minElevationMeters: 0,
    maxElevationMeters: 0,
    originElevationMeters: 0,
    heightsMeters: absHeights,
  };
  const originElevationMeters = sampleDemGridElevation(tmpDem, 0, 0);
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

function validateFetchGeoOptions(options: FetchGeoOptions): {
  lat: number;
  lon: number;
  radiusMeters: number;
  gridSize: number;
  zoom: number;
  provider: GeoProviderKind;
  demProvider: DemProviderKind;
} {
  const { lat, lon } = options;
  if (typeof lat !== 'number' || !Number.isFinite(lat) || lat < -85.0511 || lat > 85.0511) {
    throw new Error(`Invalid latitude "${lat}". Must be within [-85.0511, 85.0511].`);
  }
  if (typeof lon !== 'number' || !Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new Error(`Invalid longitude "${lon}". Must be within [-180, 180].`);
  }

  const radiusMeters = options.radiusMeters ?? 250;
  if (!Number.isFinite(radiusMeters) || radiusMeters < 25 || radiusMeters > 5000) {
    throw new Error(`Invalid radius "${radiusMeters}". Must be within [25, 5000] meters.`);
  }

  const gridSize = options.gridSize ?? 65;
  if (!Number.isInteger(gridSize) || gridSize < 9 || gridSize > 257) {
    throw new Error(`Invalid grid-size "${gridSize}". Must be an integer within [9, 257].`);
  }

  const zoom = options.zoom ?? 14;
  if (!Number.isInteger(zoom) || zoom < 8 || zoom > 16) {
    throw new Error(`Invalid zoom "${zoom}". Must be an integer within [8, 16].`);
  }

  const provider = options.provider ?? 'auto';
  if (!(VALID_GEO_PROVIDERS as readonly string[]).includes(provider)) {
    throw new Error(
      `Invalid provider "${provider}". Expected one of: ${VALID_GEO_PROVIDERS.join(', ')}.`,
    );
  }

  const demProvider = options.demProvider ?? 'terrarium';
  if (!(VALID_DEM_PROVIDERS as readonly string[]).includes(demProvider)) {
    throw new Error(
      `Invalid dem-provider "${demProvider}". Expected one of: ${VALID_DEM_PROVIDERS.join(', ')}.`,
    );
  }

  return { lat, lon, radiusMeters, gridSize, zoom, provider, demProvider };
}

export async function fetchGeo(options: FetchGeoOptions): Promise<FetchGeoResult> {
  const { lat, lon, radiusMeters, gridSize, zoom, provider, demProvider } =
    validateFetchGeoOptions(options);

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetchGeo requires global fetch or options.fetchImpl.');
  }
  const env = options.env ?? process.env;
  const timeoutMs = options.timeoutMs ?? 15000;
  const outDir = path.resolve(options.outDir ?? './assets');
  const id = sanitizeGeoId(options.name ?? `geo_${lat.toFixed(4)}_${lon.toFixed(4)}`);
  const warnings: string[] = [];

  const googleKey =
    options.googleApiKey ?? env.GOOGLE_3D_TILES_API_KEY ?? env.GOOGLE_MAPS_API_KEY;
  const cesiumToken = options.cesiumToken ?? env.CESIUM_ION_TOKEN;
  const cesiumAssetId = options.cesiumAssetId ?? DEFAULT_CESIUM_ASSET_ID;

  let activeProvider: GeoContextData['activeProvider'] = 'osm';
  let fallbackUsed = false;
  let tiles3d: GeoTiles3dDescriptor | undefined;

  if (provider === 'google-3dtiles' && !googleKey) {
    warnings.push(
      'Google 3D Tiles requested without GOOGLE_3D_TILES_API_KEY / GOOGLE_MAPS_API_KEY; falling back to keyless OSM + DEM.',
    );
    fallbackUsed = true;
    activeProvider = 'osm';
  } else if (provider === 'cesium-ion' && !cesiumToken) {
    warnings.push(
      'Cesium Ion requested without CESIUM_ION_TOKEN; falling back to keyless OSM + DEM.',
    );
    fallbackUsed = true;
    activeProvider = 'osm';
  } else if (provider === 'google-3dtiles' || (provider === 'auto' && googleKey)) {
    const probeUrl = `${GOOGLE_3DTILES_ROOT}?key=${encodeURIComponent(googleKey!)}`;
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
      const msg = redactSecret(err instanceof Error ? err.message : String(err), googleKey);
      warnings.push(`Google 3D Tiles probe error (${msg}); falling back to keyless OSM + DEM.`);
      fallbackUsed = true;
      activeProvider = 'osm';
      tiles3d = {
        provider: 'google-3dtiles',
        rootUrl: GOOGLE_3DTILES_ROOT,
        apiKeyEnvVar: 'GOOGLE_3D_TILES_API_KEY',
        validated: false,
      };
    }
  } else if (provider === 'cesium-ion' || (provider === 'auto' && cesiumToken)) {
    const endpointUrl = `https://api.cesium.com/v1/assets/${cesiumAssetId}/endpoint`;
    try {
      const probeRes = await fetchWithTimeout(
        fetchImpl,
        endpointUrl,
        { headers: { Authorization: `Bearer ${cesiumToken!}` } },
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
          assetId: cesiumAssetId,
          apiKeyEnvVar: 'CESIUM_ION_TOKEN',
          validated: true,
          attributions: Array.isArray(body.attributions)
            ? body.attributions
                .map((a) => (typeof a === 'string' ? a : a.html ?? ''))
                .filter(Boolean)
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
          assetId: cesiumAssetId,
          apiKeyEnvVar: 'CESIUM_ION_TOKEN',
          validated: false,
        };
      }
    } catch (err) {
      const msg = redactSecret(err instanceof Error ? err.message : String(err), cesiumToken);
      warnings.push(`Cesium Ion probe error (${msg}); falling back to keyless OSM + DEM.`);
      fallbackUsed = true;
      activeProvider = 'osm';
      tiles3d = {
        provider: 'cesium-ion',
        rootUrl: endpointUrl,
        assetId: cesiumAssetId,
        apiKeyEnvVar: 'CESIUM_ION_TOKEN',
        validated: false,
      };
    }
  }

  // 1) Keyless OSM Overpass fetch
  let buildings: GeoBuildingFeature[] = [];
  let roads: GeoRoadFeature[] = [];
  let water: GeoWaterFeature[] = [];
  const overpassUrl = options.overpassUrl ?? DEFAULT_OVERPASS_URL;
  assertSafeRemoteUrl(overpassUrl, {
    requireHttps: false,
    allowLoopback: true,
    allowPrivate: false,
    label: 'Overpass API URL',
  });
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
      warnings.push(`Overpass API returned HTTP ${osmRes.status}; emitting empty OSM arrays.`);
    } else {
      const osmJson = await osmRes.json();
      const parsed = parseOverpassGeoContext(osmJson, { lat, lon, radiusMeters });
      buildings = parsed.buildings;
      roads = parsed.roads;
      water = parsed.water;
    }
  } catch (err) {
    warnings.push(
      `Overpass API fetch failed (${err instanceof Error ? err.message : String(err)}); emitting empty OSM arrays.`,
    );
  }

  // 2) DEM heightmap fetch
  const extentMeters = radiusMeters * 2;
  let dem: GeoDemGrid;
  if (demProvider === 'flat') {
    dem = createFlatDemGrid(radiusMeters, gridSize, 'flat');
  } else if (demProvider === 'open-elevation') {
    const demUrl = options.demUrl ?? DEFAULT_OPEN_ELEVATION_URL;
    assertSafeRemoteUrl(demUrl, {
      requireHttps: false,
      allowLoopback: true,
      allowPrivate: false,
      label: 'DEM API URL',
    });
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
    const demTemplate = options.demUrl ?? DEFAULT_TERRARIUM_URL;
    const demProbe = demTemplate.replace(/\{[zxy]\}/g, '0');
    assertSafeRemoteUrl(demProbe, {
      requireHttps: false,
      allowLoopback: true,
      allowPrivate: false,
      label: 'DEM tile URL template',
    });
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

      interface DecodedTile {
        width: number;
        height: number;
        data: Buffer;
      }
      const tiles = new Map<string, DecodedTile>();
      for (let ty = minTy; ty <= maxTy; ty++) {
        for (let tx = minTx; tx <= maxTx; tx++) {
          const tileUrl = demTemplate
            .replace('{z}', String(zoom))
            .replace('{x}', String(tx))
            .replace('{y}', String(ty));
          const res = await fetchWithTimeout(fetchImpl, tileUrl, {}, timeoutMs);
          if (res.url) {
            assertSafeRemoteUrl(res.url, {
              requireHttps: false,
              allowLoopback: true,
              allowPrivate: false,
              label: 'Terrarium tile redirect URL',
            });
          }
          if (!res.ok) {
            throw new Error(`Terrarium tile ${zoom}/${tx}/${ty} HTTP ${res.status}`);
          }
          const pngBuf = await readResponseBufferWithLimit(
            res,
            16 * 1024 * 1024,
            'Terrarium DEM tile',
          );
          const { data, info } = await sharp(pngBuf)
            .ensureAlpha()
            .raw()
            .toBuffer({ resolveWithObject: true });
          tiles.set(`${tx}:${ty}`, { width: info.width, height: info.height, data });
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

  // 3) Assemble & persist .geo.json + .manifest.json (zero secrets persisted)
  const data: GeoContextData = {
    version: 1,
    id,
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
  if (tiles3d) data.tiles3d = tiles3d;
  if (warnings.length > 0) data.warnings = warnings;

  await fs.mkdir(outDir, { recursive: true });
  const geoFileName = `${id}.geo.json`;
  const geoPath = path.join(outDir, geoFileName);
  const manifestPath = path.join(outDir, `${id}.manifest.json`);

  const geoPayload = `${JSON.stringify(data, null, 2)}\n`;
  await fs.writeFile(geoPath, geoPayload, 'utf8');
  const totalBytes = Buffer.byteLength(geoPayload, 'utf8');

  const manifest: AssetManifest = {
    id,
    source: 'local',
    type: 'geo',
    license: 'custom',
    files: {
      geo: geoFileName,
    },
    metrics: {
      totalBytes,
    },
  };
  if (warnings.length > 0) {
    manifest.warnings = warnings;
  }

  await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  return {
    status: 'OK',
    id,
    outDir,
    geoPath,
    manifestPath,
    manifest,
    data,
    buildingCount: buildings.length,
    roadCount: roads.length,
    waterCount: water.length,
    activeProvider,
    fallbackUsed,
    demProvider: dem.provider,
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}

function parseGeoProvider(raw?: string): GeoProviderKind | undefined {
  if (!raw) return undefined;
  const norm = raw.trim().toLowerCase();
  if ((VALID_GEO_PROVIDERS as readonly string[]).includes(norm)) {
    return norm as GeoProviderKind;
  }
  throw new Error(
    `Invalid --provider "${raw}". Expected one of: ${VALID_GEO_PROVIDERS.join(', ')}`,
  );
}

function parseDemProvider(raw?: string): DemProviderKind | undefined {
  if (!raw) return undefined;
  const norm = raw.trim().toLowerCase();
  if ((VALID_DEM_PROVIDERS as readonly string[]).includes(norm)) {
    return norm as DemProviderKind;
  }
  throw new Error(
    `Invalid --dem-provider "${raw}". Expected one of: ${VALID_DEM_PROVIDERS.join(', ')}`,
  );
}

export async function runFetchGeoCommand(
  parsed: ParsedArgs,
  overrides?: { fetchImpl?: typeof fetch; env?: Record<string, string | undefined> },
): Promise<FetchGeoResult> {
  const { flags } = parsed;
  const lat = getSignedNumberFlag(flags, 'lat');
  const lon = getSignedNumberFlag(flags, 'lon');
  if (lat === undefined || lon === undefined) {
    throw new Error(
      'Missing --lat or --lon. Usage: stageblock fetch-geo --lat <deg> --lon <deg> [--radius <m>] [--out <dir>] [--name <id>]',
    );
  }

  const radiusMeters = getNumberFlag(flags, 'radius');
  const outDir = getStringFlag(flags, 'out') ?? './assets';
  const name = getStringFlag(flags, 'name');
  const provider = parseGeoProvider(getStringFlag(flags, 'provider'));
  const demProvider = parseDemProvider(getStringFlag(flags, 'dem-provider'));
  const zoom = getNumberFlag(flags, 'zoom');
  const gridSize = getNumberFlag(flags, 'grid-size');
  const overpassUrl = getStringFlag(flags, 'overpass-url');
  const demUrl = getStringFlag(flags, 'dem-url');
  const googleApiKey = getStringFlag(flags, 'google-api-key');
  const cesiumToken = getStringFlag(flags, 'cesium-token');
  const cesiumAssetId = getNumberFlag(flags, 'cesium-asset-id');
  const timeoutMs = getNumberFlag(flags, 'timeout-ms');

  return fetchGeo({
    lat,
    lon,
    radiusMeters,
    outDir,
    name,
    provider,
    demProvider,
    zoom,
    gridSize,
    overpassUrl,
    demUrl,
    googleApiKey,
    cesiumToken,
    cesiumAssetId,
    timeoutMs,
    fetchImpl: overrides?.fetchImpl,
    env: overrides?.env,
  });
}
