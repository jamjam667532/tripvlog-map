// 결정 0014: 장소 사진과 공식 상호를 브라우저에서 Places API(New)로 실시간 조회한다(요청 하나).
// 서버·저장소에 남기지 않고, 이 탭의 메모리(TanStack Query 캐시)에만 둔다(Google 약관: 장소 정보 저장 금지).
// 사진은 근거가 아니라 "어떤 곳인지" 보는 용도, 상호는 현지에서 찾기 쉽게. 영상 표기도 같이 보여 준다.
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

const KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
const PLACES = "https://places.googleapis.com/v1";

export interface PlacePhoto {
  src: string;
  author: { name: string; uri?: string } | null; // Google 정책: 사진과 함께 촬영자 표시
}

export interface PlaceDetails {
  photo: PlacePhoto | null;
  name: string | null; // Google 공식 상호(한국어가 있으면 한국어)
}

interface PlacesDetailsResponse {
  displayName?: { text?: string };
  photos?: { name: string; authorAttributions?: { displayName?: string; uri?: string }[] }[];
}

/** 장소의 첫 사진 하나와 공식 상호. 실패하면 null. 키가 없으면 부르지 않는다. */
export async function fetchPlaceDetails(
  placeId: string,
  { key = KEY, width = 480, fetchFn = fetch }: { key?: string; width?: number; fetchFn?: typeof fetch } = {},
): Promise<PlaceDetails | null> {
  if (!key) return null;
  const res = await fetchFn(`${PLACES}/places/${encodeURIComponent(placeId)}?languageCode=ko`, {
    headers: { "X-Goog-Api-Key": key, "X-Goog-FieldMask": "photos,displayName" },
  });
  if (!res.ok) return null; // 있으면 좋은 것: 실패해도 화면은 영상 썸네일·영상 표기로
  const body = (await res.json()) as PlacesDetailsResponse;
  const name = body.displayName?.text?.trim() || null;
  const photo = body.photos?.[0];
  const a = photo?.authorAttributions?.[0];
  return {
    name,
    photo: photo
      ? {
          src: `${PLACES}/${photo.name}/media?maxWidthPx=${width}&key=${encodeURIComponent(key)}`,
          author: a?.displayName ? { name: a.displayName, uri: a.uri } : null,
        }
      : null,
  };
}

export const photosAvailable = () => !!KEY && typeof IntersectionObserver !== "undefined";
export const detailsAvailable = () => !!KEY;

const squash = (s: string) => s.toLowerCase().replace(/[\s·・\-_.,'’()]/g, "");

/** 제목과 영상 표기. 공식 상호가 있으면 제목, 영상 표기("이름 · 지점")와 다를 때만 영상 표기를 따로 둔다. */
export function nameLabels(vlogName: string, official: string | null | undefined): { title: string; vlog: string | null } {
  if (!official) return { title: vlogName, vlog: null };
  const short = vlogName.split(" · ")[0];
  const same = squash(official) === squash(short) || squash(official) === squash(vlogName);
  return { title: official, vlog: same ? null : vlogName };
}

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

export function usePlaceDetails(placeId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["placeDetails", placeId],
    queryFn: () => fetchPlaceDetails(placeId),
    enabled,
    staleTime: Infinity, // 탭 안에서만 재사용(새로고침하면 사라진다)
    retry: false,
  }).data;
}

/** 공식 상호. enabled가 false면 부르지 않고, 이미 받아 둔 값(카드·동선이 받은 것)만 쓴다. */
export function useOfficialName(placeId: string, enabled: boolean): string | null {
  return usePlaceDetails(placeId, enabled)?.name ?? null;
}
