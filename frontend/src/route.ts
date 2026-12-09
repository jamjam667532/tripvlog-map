// 동선 추천(결정 0017) 화면이 같이 쓰는 타입·상수·문구. 숙소·경로는 저장하지 않는다(화면 메모리에만).
import { ApiError } from "./api";
import type { RouteLeg, RouteRequest, RouteResponse, TravelMode } from "./types";

/** 자동완성에서 고른 숙소. 좌표는 지도 핀에만 쓰고 서버에는 장소 ID만 보낸다. */
export interface Hotel {
  placeId: string;
  name: string;
  lat: number;
  lng: number;
}

// 서버 규칙(backend/shared/rules/route.py)과 같은 값. 안내 문구에만 쓴다
export const PER_DAY_MAX = 6;
export const PER_DAY_DEFAULT = 6; // 장소를 고르지 않으면 순위 상위부터 하루 상한까지
/** 숙소에서 이보다 멀면(직선, km) 서버가 동선에서 뺀다(farPlaceIds). */
export const FAR_KM: Record<TravelMode, number> = { TRANSIT: 15, DRIVE: 15, WALK: 4 };
export const MAX_DAYS = 7;
export const MAX_PICK = 30;

/** 동선을 받은 결과와 그때 고른 숙소(지도 핀용 좌표). */
export interface RoutePlan {
  response: RouteResponse;
  hotels: Hotel[];
}

export interface RouteControls {
  run: (req: RouteRequest, hotels: Hotel[]) => void;
  pending: boolean;
  error: unknown;
  plan: RoutePlan | null;
}


export function routeErrorMessage(err: unknown): string | null {
  if (!err) return null;
  if (err instanceof ApiError) {
    if (err.code === "HOTEL_NOT_FOUND") return "숙소를 찾지 못했어요. 숙소를 다시 골라 주세요.";
    if (err.code === "PLACES_UNAVAILABLE") return "지금은 숙소 위치를 확인할 수 없어요. 잠시 후 다시 시도해 주세요.";
    if (err.code === "ROUTE_LIMIT" || err.status === 429) return "오늘 동선 요청 횟수를 다 썼어요. 내일 다시 만들어 주세요.";
    if (err.code === "NOT_FINISHED") return "분석이 끝난 뒤에 동선을 만들 수 있어요.";
    if (err.code === "NO_PLACES") return "동선에 넣을 장소가 없어요.";
    if (err.status === 404) return "작업을 찾을 수 없어요. 새로 검색해 주세요.";
    if (err.status === 400) return "입력을 다시 확인해 주세요.";
  }
  return "동선을 만들지 못했어요. 잠시 후 다시 눌러 주세요.";
}


const MODE_WORD: Record<TravelMode, string> = { TRANSIT: "대중교통", WALK: "도보", DRIVE: "차" };

/**
 * 요청한 수단의 경로를 못 받아 다른 수단으로 바꾼 구간이 있으면 안내 한 줄.
 * 예: 일본은 Google이 대중교통 경로를 주지 않아 서버가 도보(2km 이하)·차 경로로 바꿔 준다.
 */
export function modeFallbackNotice(requested: TravelMode, legs: RouteLeg[]): string | null {
  const got = legs.filter((l) => !l.estimated && l.travelMode).map((l) => l.travelMode!);
  const others = [...new Set(got.filter((m) => m !== requested))];
  if (!others.length) return null;
  const order: TravelMode[] = ["TRANSIT", "WALK", "DRIVE"];
  const words = order.filter((m) => others.includes(m)).map((m) => MODE_WORD[m]).join("·");
  const asWhat = `${words}로`;
  return got.includes(requested)
    ? `${MODE_WORD[requested]} 경로가 없는 구간은 ${asWhat} 표시했어요.`
    : `이 도시는 ${MODE_WORD[requested]} 경로를 받을 수 없어 ${asWhat} 표시했어요.`;
}
