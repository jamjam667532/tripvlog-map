// 동선 추천(결정 0017) 화면이 같이 쓰는 타입·상수·문구. 숙소·경로는 저장하지 않는다(화면 메모리에만).
import { ApiError } from "./api";
import type { RouteRequest, RouteResponse } from "./types";

/** 자동완성에서 고른 숙소. 좌표는 지도 핀에만 쓰고 서버에는 장소 ID만 보낸다. */
export interface Hotel {
  placeId: string;
  name: string;
  lat: number;
  lng: number;
}

// 서버 규칙(backend/shared/rules/route.py)과 같은 값. 안내 문구에만 쓴다
export const PER_DAY_MAX = 6;
export const PER_DAY_DEFAULT = 4;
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

