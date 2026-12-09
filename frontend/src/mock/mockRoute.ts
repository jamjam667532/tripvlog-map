// 시연용 동선(결정 0017). 실제 규칙은 백엔드 rules/route.py: Google Routes 이동 시간으로 순서를 정한다.
// 여기서는 화면을 확인할 수 있을 만큼만 흉내 낸다: 동네로 묶고, 순위 순, 직선거리로 시간을 어림한다.
import { ApiError } from "../api";
import { FAR_KM, PER_DAY_DEFAULT, PER_DAY_MAX, type Hotel } from "../route";
import type { JobResult, ResultPlace, RouteDay, RouteLeg, RouteRequest, RouteResponse, RouteStop, TravelMode } from "../types";

/** 시연 모드에서 자동완성 대신 고르는 숙소(좌표는 근사값). */
export const DEMO_HOTELS: Hotel[] = [
  { placeId: "demo-hotel-namba", name: "난바역 근처 숙소 (시연)", lat: 34.6662, lng: 135.5005 },
  { placeId: "demo-hotel-umeda", name: "우메다역 근처 숙소 (시연)", lat: 34.7025, lng: 135.4959 },
];


/** Google 인코딩 폴리라인(정밀도 1e5). 시연 경로 선을 만들 때만 쓴다. */
export function encodePolyline(points: [number, number][]): string {
  let out = "";
  let prevLat = 0;
  let prevLng = 0;
  const enc = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    while (n >= 0x20) {
      out += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
      n >>= 5;
    }
    out += String.fromCharCode(n + 63);
  };
  for (const [lat, lng] of points) {
    const la = Math.round(lat * 1e5);
    const ln = Math.round(lng * 1e5);
    enc(la - prevLat);
    enc(ln - prevLng);
    prevLat = la;
    prevLng = ln;
  }
  return out;
}

function meters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * r * Math.asin(Math.sqrt(h)));
}

// 분당 이동 거리(m)와 갈아타기·기다림 몫(초). 어림이라 대충이면 된다
const SPEED: Record<TravelMode, [number, number]> = {
  WALK: [75, 0],
  TRANSIT: [350, 360],
  DRIVE: [450, 180],
};

/** 직선을 살짝 휘게 해서 경로처럼 보이게 한다. */
function bent(a: { lat: number; lng: number }, b: { lat: number; lng: number }): [number, number][] {
  const mid: [number, number] = [(a.lat + b.lat) / 2 + (b.lng - a.lng) * 0.15, (a.lng + b.lng) / 2 - (b.lat - a.lat) * 0.15];
  return [[a.lat, a.lng], mid, [b.lat, b.lng]];
}

const WALK_FALLBACK_M = 2000; // 대중교통 경로가 없을 때 이 거리 이하는 도보, 넘으면 차(서버 규칙과 같게)

function leg(
  from: { id?: string; at?: { lat: number; lng: number } },
  to: { id?: string; at?: { lat: number; lng: number } },
  mode: TravelMode,
  transit: boolean,
): RouteLeg {
  const base = { ...(from.id ? { fromPlaceId: from.id } : {}), ...(to.id ? { toPlaceId: to.id } : {}) };
  if (!from.at || !to.at) return { ...base, durationSec: 20 * 60, estimated: true }; // 모르는 숙소: 어림만(수단 없음)
  const m = meters(from.at, to.at);
  // 일본처럼 Google이 대중교통 경로를 주지 않는 도시: 서버가 도보·차 경로로 바꿔 받는다
  const got: TravelMode = mode === "TRANSIT" && !transit ? (m <= WALK_FALLBACK_M ? "WALK" : "DRIVE") : mode;
  const [perMin, wait] = SPEED[got];
  const durationSec = Math.round((m / perMin) * 60 + wait);
  return { ...base, durationSec, distanceM: m, estimated: false, travelMode: got, encodedPolyline: encodePolyline(bent(from.at, to.at)) };
}

/** 동네 묶음을 날짜에 나눈다: 큰 동네부터, 덜 찬 날에. 하루 상한보다 큰 동네는 나눈다. */
function splitDays(places: ResultPlace[], days: number): ResultPlace[][] {
  const groups = new Map<string, ResultPlace[]>();
  for (const p of places) {
    const key = p.areaGroup ?? p.placeId;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const out: ResultPlace[][] = Array.from({ length: days }, () => []);
  const sorted = [...groups.values()].sort((a, b) => b.length - a.length);
  for (const g of sorted) {
    let rest = g;
    while (rest.length) {
      const day = out.reduce((best, d, i) => (d.length < out[best].length ? i : best), 0);
      const room = PER_DAY_MAX - out[day].length;
      if (room <= 0) break;
      out[day].push(...rest.slice(0, room));
      rest = rest.slice(room);
    }
  }
  return out.map((d) => [...d].sort((a, b) => a.rank - b.rank));
}

/**
 * transit: 그 도시에서 Google이 대중교통 경로를 주는지. 시연 도시(오사카)는 일본이라 기본 false.
 */
export function mockRoute(result: JobResult, req: RouteRequest, { transit = false }: { transit?: boolean } = {}): RouteResponse {
  const { days } = req;
  if (!Number.isInteger(days) || days < 1 || days > 7) throw new ApiError(400, "INVALID_REQUEST", "days must be 1..7");
  if (![1, days].includes(req.hotelPlaceIds.length)) throw new ApiError(400, "INVALID_REQUEST", "hotelPlaceIds");
  if (req.hotelPlaceIds.some((id) => id.startsWith("bad"))) throw new ApiError(400, "HOTEL_NOT_FOUND", "hotel not found");
  if (result.places.length === 0) throw new ApiError(409, "NO_PLACES", "no places");

  const byId = new Map(result.places.map((p) => [p.placeId, p]));
  const ranked = [...result.places].sort((a, b) => a.rank - b.rank);
  const wanted = req.placeIds ? req.placeIds.map((id) => byId.get(id)) : ranked.slice(0, days * PER_DAY_DEFAULT);
  const missing = req.placeIds?.filter((id) => !byId.has(id)) ?? [];
  const mode = req.travelMode ?? "TRANSIT";
  const hotelAt = (id: string) => DEMO_HOTELS.find((h) => h.placeId === id);
  // 숙소(아는 것 중 가장 가까운 곳)에서 너무 먼 장소는 뺀다. 모르는 숙소뿐이면 거리를 몰라 빼지 않는다
  const known = req.hotelPlaceIds.map(hotelAt).filter((h): h is Hotel => !!h);
  const isFar = (p: ResultPlace) => known.length > 0 && Math.min(...known.map((h) => meters(h, p))) > FAR_KM[mode] * 1000;
  const found = wanted.filter((p): p is ResultPlace => !!p).sort((a, b) => a.rank - b.rank);
  const far = found.filter(isFar).map((p) => p.placeId);
  const near = found.filter((p) => !isFar(p));
  const kept = near.slice(0, days * PER_DAY_MAX);
  const skipped = [...near.slice(days * PER_DAY_MAX).map((p) => p.placeId), ...missing];

  const routeDays: RouteDay[] = splitDays(kept, days).map((stops, i) => {
    const hotelIndex = req.hotelPlaceIds.length === 1 ? 0 : i;
    const hotel = hotelAt(req.hotelPlaceIds[hotelIndex]);
    // 영상에서 밤에 들른 곳(야경)은 뒤로
    const late = (p: ResultPlace) => (p.tags ?? []).includes("야경");
    const order = [...stops.filter((p) => !late(p)), ...stops.filter(late)];
    const points = [
      { at: hotel },
      ...order.map((p) => ({ id: p.placeId, at: { lat: p.lat, lng: p.lng } })),
      { at: hotel },
    ];
    const legs = order.length ? points.slice(1).map((to, k) => leg(points[k], to, mode, transit)) : [];
    const areas = [...new Set(order.map((p) => p.areaGroup).filter((a): a is string => !!a))];
    const routeStops: RouteStop[] = order.map((p) => ({
      placeId: p.placeId,
      name: p.name,
      ...(p.areaGroup ? { areaGroup: p.areaGroup } : {}),
      ...(late(p) ? { slot: "LATE" as const } : {}),
    }));
    return {
      day: i + 1,
      hotelIndex,
      areas,
      stops: routeStops,
      legs,
      totalSec: legs.reduce((s, l) => s + (l.durationSec ?? 0), 0),
      ...(areas.length
        ? { summary: areas.length > 1 ? `${areas[0]}에서 시작해 ${areas.slice(1).join(", ")} 쪽으로 넘어가는 날이에요.` : `${areas[0]} 한 동네를 천천히 걷는 날이에요.` }
        : {}),
    };
  });

  return { jobId: result.jobId, travelMode: mode, days: routeDays, skippedPlaceIds: skipped, farPlaceIds: far };
}
