// 결정 0017: 동선의 장소 영업시간을 사진(결정 0014)처럼 브라우저에서 Places API(New)로 불러와 보여 주기만 한다.
// 저장하지 않는다(이 탭의 TanStack Query 캐시에만). 영업시간은 바뀔 수 있어 "방문 전 확인" 안내를 항상 같이 둔다.
import { useQuery } from "@tanstack/react-query";

const KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
const PLACES = "https://places.googleapis.com/v1";

interface PlacesHoursResponse {
  regularOpeningHours?: { weekdayDescriptions?: string[] };
}

/** 요일별 영업시간 문장(예: "월요일: 오전 11:00~오후 9:00"). 정보가 없거나 실패하면 null. */
export async function fetchOpeningHours(
  placeId: string,
  { key = KEY, fetchFn = fetch }: { key?: string; fetchFn?: typeof fetch } = {},
): Promise<string[] | null> {
  if (!key) return null;
  const res = await fetchFn(`${PLACES}/places/${encodeURIComponent(placeId)}?languageCode=ko`, {
    headers: { "X-Goog-Api-Key": key, "X-Goog-FieldMask": "regularOpeningHours" },
  });
  if (!res.ok) return null;
  const body = (await res.json()) as PlacesHoursResponse;
  const lines = body.regularOpeningHours?.weekdayDescriptions;
  return lines?.length ? lines : null;
}

export const hoursAvailable = () => !!KEY;

export function useOpeningHours(placeId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["placeHours", placeId],
    queryFn: () => fetchOpeningHours(placeId),
    enabled,
    staleTime: Infinity, // 탭 안에서만 재사용
    retry: false,
  });
}
