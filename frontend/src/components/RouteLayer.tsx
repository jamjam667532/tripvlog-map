// 지도 위 동선(결정 0017): 날짜별 번호 핀, 경로 선(서버가 준 encodedPolyline), 숙소 핀.
// 경로가 없는 구간(estimated)은 직선 점선으로. 좌표는 지도에만 쓰고 로그에 남기지 않는다.
import { AdvancedMarker, Polyline, useMap } from "@vis.gl/react-google-maps";
import { Fragment, useEffect, useMemo, useRef } from "react";

import { cameraFor } from "../mapCamera";
import type { ResultPlace } from "../types";
import { dayColor, dayVar } from "../ui";
import { HouseIcon } from "./HotelPicker";
import type { RoutePlan } from "../route";

interface Props {
  plan: RoutePlan;
  places: ResultPlace[];
  day: number | null; // null = 전체
  focusId: string | null;
}

type LatLng = google.maps.LatLngLiteral;
const FOCUS_ZOOM = 15;

/** 점선: 선 자체는 숨기고 짧은 선분 아이콘을 반복한다. */
const dashed = (color: string): google.maps.IconSequence[] => [
  { icon: { path: "M 0,-1 0,1", strokeOpacity: 0.9, strokeColor: color, scale: 3 }, offset: "0", repeat: "12px" },
];

export default function RouteLayer({ plan, places, day, focusId }: Props) {
  const map = useMap();
  const coords = useMemo(() => new Map(places.map((p) => [p.placeId, { lat: p.lat, lng: p.lng }])), [places]);
  const shown = useMemo(
    () => plan.response.days.filter((d) => day === null || d.day === day || plan.response.days.length === 1),
    [plan, day],
  );

  // 보는 날이 바뀌거나 새 동선을 받으면 그 범위로 맞춘다
  useEffect(() => {
    if (!map) return;
    const pts: [number, number][] = [];
    for (const d of shown) {
      const h = plan.hotels[d.hotelIndex];
      if (h) pts.push([h.lat, h.lng]);
      d.stops.forEach((s) => {
        const c = coords.get(s.placeId);
        if (c) pts.push([c.lat, c.lng]);
      });
    }
    if (!pts.length) return;
    const { clientWidth: w, clientHeight: h } = map.getDiv() as HTMLElement;
    map.moveCamera(cameraFor(pts, w, h, { top: 56, right: 48, bottom: 48, left: 48 }));
  }, [map, shown, plan, coords]);

  const focused = useRef<string | null>(null);
  useEffect(() => {
    if (!map || !focusId || focused.current === focusId) return;
    focused.current = focusId;
    const c = coords.get(focusId);
    if (!c) return;
    if ((map.getZoom() ?? 0) < FOCUS_ZOOM) map.moveCamera({ center: c, zoom: FOCUS_ZOOM });
    else map.panTo(c);
  }, [map, focusId, coords]);

  const hotelIdx = [...new Set(shown.map((d) => d.hotelIndex))];

  return (
    <>
      {shown.map((d) => {
        const color = dayColor(d.day);
        const hotel = plan.hotels[d.hotelIndex];
        const at = (id: string | undefined): LatLng | undefined => (id ? coords.get(id) : hotel && { lat: hotel.lat, lng: hotel.lng });
        return d.legs.map((leg, i) => {
          if (leg.encodedPolyline && !leg.estimated) {
            // 흰 테두리를 깔아 지도 위 도로·철도 선과 구분한다
            return (
              <Fragment key={`${d.day}-${i}-line`}>
                <Polyline encodedPath={leg.encodedPolyline} strokeColor="white" strokeOpacity={0.9} strokeWeight={9} />
                <Polyline encodedPath={leg.encodedPolyline} strokeColor={color} strokeOpacity={1} strokeWeight={5} />
              </Fragment>
            );
          }
          const a = at(leg.fromPlaceId);
          const b = at(leg.toPlaceId);
          if (!a || !b) return null;
          return <Polyline key={`${d.day}-${i}-est`} path={[a, b]} strokeOpacity={0} icons={dashed(color)} />;
        });
      })}

      {hotelIdx.map((i) => {
        const h = plan.hotels[i];
        if (!h) return null;
        return (
          <AdvancedMarker key={`hotel-${i}`} position={{ lat: h.lat, lng: h.lng }} title={h.name} zIndex={900}>
            <span className="flex h-9 w-9 items-center justify-center rounded-full border-2 border-white bg-ink text-white shadow-md">
              <HouseIcon className="h-4 w-4" />
            </span>
          </AdvancedMarker>
        );
      })}

      {shown.map((d) =>
        d.stops.map((s, i) => {
          const c = coords.get(s.placeId);
          if (!c) return null;
          const on = s.placeId === focusId;
          return (
            <AdvancedMarker key={`${d.day}-${s.placeId}`} position={c} title={`${d.day}일차 ${i + 1}. ${s.name}`} zIndex={on ? 1000 : 500 - i}>
              <span
                className={`flex items-center justify-center rounded-full border-2 border-white font-bold text-white shadow-md transition-all ${on ? "h-10 w-10 text-base" : "h-8 w-8 text-sm"}`}
                style={{ background: dayVar(d.day) }}
              >
                {i + 1}
              </span>
            </AdvancedMarker>
          );
        }),
      )}
    </>
  );
}
