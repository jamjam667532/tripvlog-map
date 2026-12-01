// 결정 0014: 장소 사진을 브라우저에서 Places API(New)로 실시간 조회한다.
// 서버·저장소에 남기지 않고, 이 탭의 메모리(TanStack Query 캐시)에만 둔다. 사진은 근거가 아니라 "어떤 곳인지" 보는 용도.
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

const KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
const PLACES = "https://places.googleapis.com/v1";

export interface PlacePhoto {
  src: string;
  author: { name: string; uri?: string } | null; // Google 정책: 사진과 함께 촬영자 표시
}

interface PlacesPhotoResponse {
  photos?: { name: string; authorAttributions?: { displayName?: string; uri?: string }[] }[];
}

/** 장소의 첫 사진 하나. 사진이 없으면 null. 키가 없으면 부르지 않는다. */
export async function fetchPlacePhoto(
  placeId: string,
  { key = KEY, width = 480, fetchFn = fetch }: { key?: string; width?: number; fetchFn?: typeof fetch } = {},
): Promise<PlacePhoto | null> {
  if (!key) return null;
  const res = await fetchFn(`${PLACES}/places/${encodeURIComponent(placeId)}`, {
    headers: { "X-Goog-Api-Key": key, "X-Goog-FieldMask": "photos" },
  });
  if (!res.ok) return null; // 사진은 있으면 좋은 것: 실패해도 화면은 영상 썸네일로
  const body = (await res.json()) as PlacesPhotoResponse;
  const photo = body.photos?.[0];
  if (!photo) return null;
  const a = photo.authorAttributions?.[0];
  return {
    src: `${PLACES}/${photo.name}/media?maxWidthPx=${width}&key=${encodeURIComponent(key)}`,
    author: a?.displayName ? { name: a.displayName, uri: a.uri } : null,
  };
}

export const photosAvailable = () => !!KEY && typeof IntersectionObserver !== "undefined";

/** 요소가 한 번이라도 화면에 들어오면 true(그 뒤로는 계속 true). 화면 밖 카드의 사진은 부르지 않는다. */
export function useSeenOnce<T extends Element>(): [(el: T | null) => void, boolean] {
  const [el, setEl] = useState<T | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!el || seen || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setSeen(true);
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [el, seen]);
  return [setEl, seen];
}

export function usePlacePhoto(placeId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["placePhoto", placeId],
    queryFn: () => fetchPlacePhoto(placeId),
    enabled,
    staleTime: Infinity, // 탭 안에서만 재사용(새로고침하면 사라진다)
    retry: false,
  }).data;
}
