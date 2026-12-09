import { AdvancedMarker, Map, useMap } from "@vis.gl/react-google-maps";
import { useEffect, useRef, useState } from "react";

import { cameraFor, type Camera } from "../mapCamera";
import type { ResultPlace } from "../types";
import { MAPS_KEY } from "./MapsProvider";
import RouteLayer from "./RouteLayer";
import type { RoutePlan } from "../route";

interface Props {
  places: ResultPlace[]; // 지도에 찍을 장소
  fitPlaces: ResultPlace[]; // 범위를 맞출 장소(아직 하나씩 나오는 중인 것 포함)
  easeIn: boolean; // 처음 맞출 때 부드럽게 옮기기
  selectedId: string | null;
  freshIds: ReadonlySet<string>;
  // 이 값이 바뀔 때만 지도 범위를 다시 맞춘다(필터 변경). 진행 중 핀이 늘어날 때는 사용자가 움직인 대로 둔다.
  fitKey: string;
  onSelect: (placeId: string) => void;
  /** 동선 보기(결정 0017): 장소 핀 대신 날짜별 동선을 그린다. */
  route?: { plan: RoutePlan; day: number | null; focusId: string | null } | null;
}

// Advanced Marker에 필요한 지도 ID. 콘솔에서 만든 ID가 있으면 VITE_GOOGLE_MAPS_MAP_ID로 바꾼다.
const MAP_ID = (import.meta.env.VITE_GOOGLE_MAPS_MAP_ID as string | undefined) || "DEMO_MAP_ID";

// 장소가 나오기 전: 어느 도시도 가리키지 않는 넓은 지도
const WIDE = { center: { lat: 25, lng: 120 }, zoom: 3 };
const FOCUS_ZOOM = 15; // 고른 장소는 겹친 핀이 어느 정도 풀리되 주변 동네가 보일 만큼만 가까이
const FADE_MS = 280;

/** 넓은 지도를 잠깐 흐리고 도시로 옮긴 뒤, 지도 조각이 다 오면 다시 보인다(중간 확대 단계의 뿌연 조각을 감춘다). */
function moveWithFade(map: google.maps.Map, to: Camera) {
  const { style } = map.getDiv() as HTMLElement;
  style.transition = `opacity ${FADE_MS}ms ease`;
  style.opacity = "0";
  setTimeout(() => {
    const show = () => {
      style.opacity = "1";
    };
    google.maps.event.addListenerOnce(map, "tilesloaded", show);
    setTimeout(show, 1200); // 느린 망에서도 핀은 보이게
    map.moveCamera(to);
  }, FADE_MS);
}

function FitAndFocus({ fitPlaces, places, selectedId, fitKey, easeIn }: Omit<Props, "freshIds" | "onSelect" | "route">) {
  const map = useMap();
  const fittedFor = useRef<string | null>(null);
  const coords = JSON.stringify(fitPlaces.map((p) => [p.lat, p.lng]));

  useEffect(() => {
    const points = JSON.parse(coords) as [number, number][];
    if (!map || points.length === 0 || fittedFor.current === fitKey) return;
    const firstFit = fittedFor.current === null;
    fittedFor.current = fitKey;
    const { clientWidth: w, clientHeight: h } = map.getDiv() as HTMLElement;
    const to = cameraFor(points, w, h, { top: 56, right: 48, bottom: 48, left: 48 });
    if (firstFit && easeIn) moveWithFade(map, to);
    else map.moveCamera(to);
  }, [map, coords, fitKey, easeIn]);

  // 고를 때 한 번만 옮긴다(진행 중 새 응답이 와도 사용자가 움직인 지도를 되돌리지 않게)
  const focused = useRef<string | null>(null);
  useEffect(() => {
    if (!map || focused.current === selectedId) return;
    focused.current = selectedId;
    const p = places.find((x) => x.placeId === selectedId);
    if (!p) return;
    const center = { lat: p.lat, lng: p.lng };
    if ((map.getZoom() ?? 0) < FOCUS_ZOOM) map.moveCamera({ center, zoom: FOCUS_ZOOM });
    else map.panTo(center);
  }, [map, places, selectedId]);

  return null;
}

// APIProvider는 MapsProvider(ResultView)에 있다: 숙소 자동완성과 지도 JS를 같이 쓴다
export default function MapPanel({ places, fitPlaces, easeIn, selectedId, freshIds, fitKey, onSelect, route }: Props) {
  // 렌더마다 새 객체를 넘기면 카메라가 초기값으로 돌아가므로 처음 한 번만 만든다
  const [initial] = useState<Camera>(() =>
    fitPlaces[0]
      ? { center: { lat: fitPlaces[0].lat, lng: fitPlaces[0].lng }, zoom: 13 }
      : WIDE,
  );

  if (!MAPS_KEY) {
    return (
      <div className="flex h-full items-center justify-center bg-map p-6 text-center text-sm text-stone-700">
        지도 키가 없습니다. frontend/.env.local에 VITE_GOOGLE_MAPS_API_KEY를 넣으면 Google 지도가 표시됩니다.
      </div>
    );
  }

  return (
      <Map mapId={MAP_ID} defaultCenter={initial.center} defaultZoom={initial.zoom} gestureHandling="greedy" mapTypeControl={false} streetViewControl={false} fullscreenControl={false} cameraControl={false} zoomControl clickableIcons={false} className="h-full w-full">
        {route && <RouteLayer plan={route.plan} places={fitPlaces} day={route.day} focusId={route.focusId} />}
        {!route && places.map((p) => {
          const on = p.placeId === selectedId;
          const fresh = freshIds.has(p.placeId);
          // 상위 10곳만 큰 핀, 나머지는 작게: 도톤보리처럼 몰린 곳에서 겹침을 줄이고 순위가 먼저 읽히게
          const major = p.rank <= 10;
          return (
            <AdvancedMarker
              key={p.placeId}
              position={{ lat: p.lat, lng: p.lng }}
              title={`${p.rank}. ${p.name}`}
              zIndex={on ? 1000 : (fresh ? 500 : 100) - p.rank}
              onClick={() => onSelect(p.placeId)}
            >
              {/* Pin 컴포넌트는 만든 뒤 색·크기 변경이 반영되지 않아 직접 그린다 */}
              <span
                className={`pin-drop flex items-center justify-center rounded-full font-bold shadow-[0_2px_8px_rgba(0,0,0,0.22)] transition-all duration-200 hover:scale-110 ${
                  on
                    ? "h-10 min-w-10 scale-110 bg-ink px-2 text-base text-white"
                    : fresh
                      ? "h-8 min-w-8 bg-fresh px-1.5 text-sm text-white"
                      : major
                        ? "h-8 min-w-8 border-2 border-ink bg-white px-1.5 text-sm text-ink"
                        : "h-6 min-w-6 border-[1.5px] border-ink/70 bg-white px-1 text-[11px] text-ink"
                }`}
              >
                {p.rank}
              </span>
            </AdvancedMarker>
          );
        })}
        {/* 동선을 보는 동안에는 장소 범위 맞추기를 쉬고, 돌아오면(fitKey가 바뀌어) 다시 맞춘다 */}
        <FitAndFocus places={route ? [] : places} fitPlaces={route ? [] : fitPlaces} easeIn={easeIn} selectedId={selectedId} fitKey={route ? "route" : fitKey} />
      </Map>
  );
}
