// 장소들이 패널에 가리지 않게 다 들어오는 지도 카메라(중심·확대)를 계산한다.
export interface Padding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}
export interface Camera {
  center: { lat: number; lng: number };
  zoom: number;
}

const TILE = 256;
const MAX_ZOOM = 15;

const toX = (lng: number) => ((lng + 180) / 360) * TILE;
const toY = (lat: number) => {
  const s = Math.sin((lat * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE;
};
const toLng = (x: number) => (x / TILE) * 360 - 180;
const toLat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / TILE))) * 180) / Math.PI;

export function cameraFor(points: readonly (readonly [number, number])[], width: number, height: number, pad: Padding): Camera {
  const xs = points.map((p) => toX(p[1]));
  const ys = points.map((p) => toY(p[0]));
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const w = Math.max(80, width - pad.left - pad.right);
  const h = Math.max(80, height - pad.top - pad.bottom);
  const zoom = Math.min(MAX_ZOOM, Math.floor(Math.min(Math.log2(w / (x1 - x0)), Math.log2(h / (y1 - y0)))));
  const scale = 2 ** zoom;
  return {
    // 패널이 가린 만큼 중심을 옮긴다
    center: {
      lat: toLat((y0 + y1) / 2 + (pad.bottom - pad.top) / 2 / scale),
      lng: toLng((x0 + x1) / 2 + (pad.right - pad.left) / 2 / scale),
    },
    zoom,
  };
}
