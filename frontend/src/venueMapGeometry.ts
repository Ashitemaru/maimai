export type MapPoint = { latitude: number; longitude: number };
export type MapView = MapPoint & { zoom: number };
export type MapSize = { width: number; height: number };
export type MapPixel = { x: number; y: number };
export type MapTileProvider = 'amap' | 'osm';

export const MIN_MAP_ZOOM = 2;
export const AMAP_MIN_ZOOM = 3;
export const AMAP_OVERSEAS_MAX_ZOOM = 9;
export const MAX_MAP_ZOOM = 18;

// Coarse polygon covering mainland China + Hong Kong + Macau + Taiwan where AMap
// provides detailed z>=10 street tiles (excludes Japan, Korea, SE Asia, etc.).
const AMAP_DETAIL_POLYGON: readonly [number, number][] = [
  [53.6, 121.0],
  [53.4, 125.0],
  [48.5, 135.2],
  [42.5, 130.6],
  [39.8, 124.4],
  [37.4, 122.9],
  [31.0, 122.5],
  [25.6, 122.3],
  [21.7, 121.6],
  [21.5, 114.6],
  [18.0, 110.6],
  [18.0, 108.4],
  [21.5, 107.8],
  [21.1, 100.0],
  [28.0, 97.5],
  [27.0, 88.5],
  [32.5, 78.5],
  [39.5, 73.5],
  [49.2, 87.0],
  [43.5, 96.5],
  [41.5, 106.0],
  [45.2, 111.5],
  [49.5, 119.5],
];

export function inAmapDetailRegion(point: MapPoint): boolean {
  let inside = false;
  const n = AMAP_DETAIL_POLYGON.length;
  for (let i = 0; i < n; i++) {
    const [y1, x1] = AMAP_DETAIL_POLYGON[i];
    const [y2, x2] = AMAP_DETAIL_POLYGON[(i + 1) % n];
    if (
      y1 > point.latitude !== y2 > point.latitude &&
      point.longitude < ((x2 - x1) * (point.latitude - y1)) / (y2 - y1) + x1
    ) {
      inside = !inside;
    }
  }
  return inside;
}

export function effectiveTileProvider(
  selected: MapTileProvider,
  centerWgs: MapPoint,
  zoom: number,
): MapTileProvider {
  if (selected === 'osm') return 'osm';
  if (Math.floor(zoom) > AMAP_OVERSEAS_MAX_ZOOM && !inAmapDetailRegion(centerWgs)) {
    return 'osm';
  }
  return 'amap';
}

export function minZoomFor(provider: MapTileProvider): number {
  return provider === 'amap' ? AMAP_MIN_ZOOM : MIN_MAP_ZOOM;
}
const MAX_LATITUDE = 85.05112878;
const TILE_SIZE = 256;
const WGS84_A = 6378245.0;
const WGS84_EE = 0.006693421622965943;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const wrap = (value: number, span: number) => ((value % span) + span) % span;

function outOfChina(latitude: number, longitude: number): boolean {
  return !(
    latitude >= 0.8293 &&
    latitude <= 55.8271 &&
    longitude >= 72.004 &&
    longitude <= 137.8347
  );
}

function gcj02Delta(latitude: number, longitude: number): { dlat: number; dlng: number } {
  const x = longitude - 105.0;
  const y = latitude - 35.0;
  let dlat =
    -100.0 +
    2.0 * x +
    3.0 * y +
    0.2 * y * y +
    0.1 * x * y +
    0.2 * Math.sqrt(Math.abs(x)) +
    ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0 +
    ((20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin((y / 3.0) * Math.PI)) * 2.0) / 3.0 +
    ((160.0 * Math.sin((y / 12.0) * Math.PI) + 320.0 * Math.sin((y * Math.PI) / 30.0)) * 2.0) / 3.0;
  let dlng =
    300.0 +
    x +
    2.0 * y +
    0.1 * x * x +
    0.1 * x * y +
    0.1 * Math.sqrt(Math.abs(x)) +
    ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0 +
    ((20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin((x / 3.0) * Math.PI)) * 2.0) / 3.0 +
    ((150.0 * Math.sin((x / 12.0) * Math.PI) + 300.0 * Math.sin((x / 30.0) * Math.PI)) * 2.0) / 3.0;
  const radlat = (latitude / 180.0) * Math.PI;
  let magic = Math.sin(radlat);
  magic = 1.0 - WGS84_EE * magic * magic;
  const sqrtmagic = Math.sqrt(magic);
  dlat = (dlat * 180.0) / (((WGS84_A * (1.0 - WGS84_EE)) / (magic * sqrtmagic)) * Math.PI);
  dlng = (dlng * 180.0) / ((WGS84_A / sqrtmagic) * Math.cos(radlat) * Math.PI);
  return { dlat, dlng };
}

export function wgs84ToGcj02(point: MapPoint): MapPoint {
  if (outOfChina(point.latitude, point.longitude)) return point;
  const { dlat, dlng } = gcj02Delta(point.latitude, point.longitude);
  return { latitude: point.latitude + dlat, longitude: point.longitude + dlng };
}

export function gcj02ToWgs84(point: MapPoint): MapPoint {
  if (outOfChina(point.latitude, point.longitude)) return point;
  let latitude = point.latitude;
  let longitude = point.longitude;
  for (let i = 0; i < 6; i++) {
    const est = wgs84ToGcj02({ latitude, longitude });
    latitude += point.latitude - est.latitude;
    longitude += point.longitude - est.longitude;
  }
  return { latitude, longitude };
}

export function toDisplayPoint(point: MapPoint, provider: MapTileProvider): MapPoint {
  return provider === 'amap' ? wgs84ToGcj02(point) : point;
}

export function fromDisplayPoint(point: MapPoint, provider: MapTileProvider): MapPoint {
  return provider === 'amap' ? gcj02ToWgs84(point) : point;
}

export function tileUrl(
  tile: { z: number; x: number; y: number },
  provider: MapTileProvider,
): string {
  if (provider === 'amap') {
    const shard = ((tile.x + tile.y) & 3) + 1;
    return `https://webrd0${shard}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x=${tile.x}&y=${tile.y}&z=${tile.z}`;
  }
  return `https://tile.openstreetmap.org/${tile.z}/${tile.x}/${tile.y}.png`;
}

export function isMapPoint(point: MapPoint | null | undefined): point is MapPoint {
  return (
    !!point &&
    Number.isFinite(point.latitude) &&
    Number.isFinite(point.longitude) &&
    Math.abs(point.latitude) <= 90 &&
    Math.abs(point.longitude) <= 180
  );
}

function projectPoint(point: MapPoint, zoom: number): MapPixel {
  const world = TILE_SIZE * 2 ** zoom;
  const latitude = (clamp(point.latitude, -MAX_LATITUDE, MAX_LATITUDE) * Math.PI) / 180;
  return {
    x: ((point.longitude + 180) / 360) * world,
    y: ((1 - Math.asinh(Math.tan(latitude)) / Math.PI) * world) / 2,
  };
}

function unprojectPoint(point: MapPixel, zoom: number): MapPoint {
  const world = TILE_SIZE * 2 ** zoom;
  return {
    longitude: (wrap(point.x, world) / world) * 360 - 180,
    latitude:
      (Math.atan(Math.sinh(Math.PI * (1 - 2 * clamp(point.y / world, 0, 1)))) * 180) / Math.PI,
  };
}

export function pointToScreen(point: MapPoint, view: MapView, size: MapSize): MapPixel {
  const projected = projectPoint(point, view.zoom);
  const center = projectPoint(view, view.zoom);
  const world = TILE_SIZE * 2 ** view.zoom;
  return {
    x: size.width / 2 + wrap(projected.x - center.x + world / 2, world) - world / 2,
    y: size.height / 2 + projected.y - center.y,
  };
}

export function screenToPoint(point: MapPixel, view: MapView, size: MapSize): MapPoint {
  const center = projectPoint(view, view.zoom);
  return unprojectPoint(
    { x: center.x + point.x - size.width / 2, y: center.y + point.y - size.height / 2 },
    view.zoom,
  );
}

export function panView(view: MapView, dx: number, dy: number): MapView {
  const center = projectPoint(view, view.zoom);
  return { ...unprojectPoint({ x: center.x - dx, y: center.y - dy }, view.zoom), zoom: view.zoom };
}

export function zoomView(
  view: MapView,
  zoom: number,
  anchor: MapPixel,
  size: MapSize,
  minZoom = MIN_MAP_ZOOM,
): MapView {
  const nextZoom = clamp(zoom, minZoom, MAX_MAP_ZOOM);
  const point = screenToPoint(anchor, view, size);
  const projected = projectPoint(point, nextZoom);
  return {
    ...unprojectPoint(
      { x: projected.x - anchor.x + size.width / 2, y: projected.y - anchor.y + size.height / 2 },
      nextZoom,
    ),
    zoom: nextZoom,
  };
}

export function fitMapPoints(
  points: MapPoint[],
  size: MapSize,
  padding = 80,
  minZoom = MIN_MAP_ZOOM,
): MapView {
  const valid = points.filter(isMapPoint);
  if (!valid.length) return { longitude: 116.4, latitude: 35, zoom: 4 };
  if (valid.length === 1) return { ...valid[0], zoom: 14 };
  const projected = valid.map((point) => projectPoint(point, 0));
  const xs = projected.map((point) => wrap(point.x, TILE_SIZE)).sort((a, b) => a - b);
  let gap = -1;
  let start = xs[0];
  for (let index = 0; index < xs.length; index++) {
    const next = index + 1 === xs.length ? xs[0] + TILE_SIZE : xs[index + 1];
    if (next - xs[index] > gap) {
      gap = next - xs[index];
      start = wrap(next, TILE_SIZE);
    }
  }
  const spanX = TILE_SIZE - gap;
  const minY = Math.min(...projected.map((point) => point.y));
  const maxY = Math.max(...projected.map((point) => point.y));
  const zoom = Math.min(
    Math.log2(Math.max(1, size.width - padding * 2) / Math.max(spanX, 0.001)),
    Math.log2(Math.max(1, size.height - padding * 2) / Math.max(maxY - minY, 0.001)),
  );
  return {
    ...unprojectPoint({ x: start + spanX / 2, y: (minY + maxY) / 2 }, 0),
    zoom: clamp(zoom, minZoom, 16),
  };
}

type MapTile = {
  key: string;
  z: number;
  x: number;
  y: number;
  left: number;
  top: number;
  size: number;
};

export function visibleMapTiles(view: MapView, size: MapSize): MapTile[] {
  const z = Math.floor(view.zoom);
  const scale = 2 ** (view.zoom - z);
  const tileSize = TILE_SIZE * scale;
  const center = projectPoint(view, view.zoom);
  const left = center.x - size.width / 2;
  const top = center.y - size.height / 2;
  const count = 2 ** z;
  const tiles: MapTile[] = [];
  for (let x = Math.floor(left / tileSize); x <= Math.floor((left + size.width) / tileSize); x++) {
    for (
      let y = Math.max(0, Math.floor(top / tileSize));
      y <= Math.min(count - 1, Math.floor((top + size.height) / tileSize));
      y++
    ) {
      tiles.push({
        key: `${z}/${x}/${y}`,
        z,
        x: wrap(x, count),
        y,
        left: x * tileSize - left,
        top: y * tileSize - top,
        size: tileSize,
      });
    }
  }
  return tiles;
}

export type MapCluster<T> = MapPixel & { items: T[] };

/** Screen-space connected components keep nearby jackets in one tappable stack. */
export function clusterMapPoints<T>(
  points: { item: T; x: number; y: number }[],
  radius = 82,
): MapCluster<T>[] {
  const parent = points.map((_, index) => index);
  function root(index: number): number {
    while (parent[index] !== index) {
      parent[index] = parent[parent[index]];
      index = parent[index];
    }
    return index;
  }
  for (let a = 0; a < points.length; a++) {
    for (let b = a + 1; b < points.length; b++) {
      if (Math.hypot(points[a].x - points[b].x, points[a].y - points[b].y) < radius)
        parent[root(b)] = root(a);
    }
  }
  const groups = new Map<number, MapCluster<T>>();
  points.forEach((point, index) => {
    const key = root(index);
    const group = groups.get(key) || { x: 0, y: 0, items: [] };
    group.x += point.x;
    group.y += point.y;
    group.items.push(point.item);
    groups.set(key, group);
  });
  return [...groups.values()].map((group) => ({
    ...group,
    x: group.x / group.items.length,
    y: group.y / group.items.length,
  }));
}
