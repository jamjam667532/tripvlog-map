// 동선 추천(결정 0017): 입력(며칠·숙소·이동 수단·넣을 장소)과 날짜별 결과.
// 이동 시간·순서만 보여 준다. 몇 시에 어디 가는지(시각표)는 만들지 않는다.
// 숙소·경로·영업시간은 이 화면의 메모리에만 둔다(저장 없음).
import { useMemo, useState } from "react";

import { CATEGORY_SHORT, formatDistance, formatDuration, TRAVEL_MODE_LABEL } from "../format";
import {
  FAR_KM,
  MAX_DAYS,
  MAX_PICK,
  modeFallbackNotice,
  PER_DAY_DEFAULT,
  PER_DAY_MAX,
  routeErrorMessage,
  type Hotel,
  type RouteControls,
} from "../route";

const MODES: TravelMode[] = ["TRANSIT", "WALK", "DRIVE"];
import { hoursAvailable, useOpeningHours } from "../placeHours";
import { nameLabels, useOfficialName } from "../placePhoto";
import type { ResultPlace, RouteDay, RouteLeg, TravelMode } from "../types";
import { chipClass, dayVar } from "../ui";
import HotelPicker, { HouseIcon } from "./HotelPicker";

const shortName = (name: string) => name.split(" · ")[0];

/** 공식 상호(있으면). fetch가 false면 부르지 않고 이미 받아 둔 값만 쓴다(목록이 호출을 늘리지 않게). */
function PlaceName({ placeId, name, fetch, short = false }: { placeId: string; name: string; fetch: boolean; short?: boolean }) {
  const official = useOfficialName(placeId, fetch);
  return <>{official ?? (short ? shortName(name) : name)}</>;
}

/** 동선 장소 이름: 공식 상호 + 다르면 영상 표기. */
function StopName({ placeId, name, fetch }: { placeId: string; name: string; fetch: boolean }) {
  const label = nameLabels(name, useOfficialName(placeId, fetch));
  return (
    <>
      {label.title}
      {label.vlog && <span className="block text-xs font-normal text-stone-600">영상 표기: {label.vlog}</span>}
    </>
  );
}

function Hours({ placeId, enabled }: { placeId: string; enabled: boolean }) {
  const [open, setOpen] = useState(false);
  const hours = useOpeningHours(placeId, enabled && open);
  if (!enabled) return null;
  return (
    <details className="mt-1 text-xs" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer text-fresh">영업시간 보기</summary>
      {hours.isLoading ? (
        <p className="mt-1 text-stone-600">불러오는 중…</p>
      ) : hours.data ? (
        <ul className="mt-1 flex flex-col gap-0.5 text-stone-700">
          {hours.data.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-stone-600">Google에 영업시간 정보가 없어요.</p>
      )}
    </details>
  );
}

// 구간 문구의 수단: "차로 12분"처럼 읽히게(입력 칩은 TRAVEL_MODE_LABEL "차")
const LEG_MODE: Record<TravelMode, string> = { TRANSIT: "대중교통", WALK: "도보", DRIVE: "차로" };

function LegLine({ leg, mode }: { leg: RouteLeg; mode: TravelMode }) {
  const time = leg.durationSec !== undefined ? formatDuration(leg.durationSec) : null;
  const dist = leg.distanceM !== undefined ? formatDistance(leg.distanceM) : null;
  return (
    <div className="flex items-center gap-2 py-1 pl-[11px] text-xs text-stone-600">
      <span aria-hidden="true" className={`h-5 border-l-2 ${leg.estimated ? "border-dashed border-stone-400" : "border-stone-300"}`} />
      <span>
        {/* 실제로 받은 경로의 수단(대중교통이 없으면 도보·차). 예전 서버·어림이면 요청한 수단 */}
        {leg.estimated ? TRAVEL_MODE_LABEL[mode] : LEG_MODE[leg.travelMode ?? mode]} {time ? (leg.estimated ? `약 ${time}` : time) : "시간 모름"}
        {dist && ` · ${dist}`}
        {leg.estimated && " · 경로를 못 받아 직선거리로 어림"}
      </span>
    </div>
  );
}

function DayRoute({
  day,
  mode,
  hotel,
  placeById,
  hours,
  onFocus,
}: {
  day: RouteDay;
  mode: TravelMode;
  hotel: Hotel | undefined;
  placeById: Map<string, ResultPlace>;
  hours: boolean;
  onFocus: (placeId: string) => void;
}) {
  const color = dayVar(day.day);
  const hotelRow = (text: string) => (
    <div className="flex items-center gap-2 text-sm text-stone-700">
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-ink text-white">
        <HouseIcon />
      </span>
      {text}
    </div>
  );
  return (
    <section aria-label={`${day.day}일차`} className="flex flex-col gap-2 px-5 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="flex items-center gap-2 text-base font-bold text-ink">
          <span aria-hidden="true" className="h-3 w-3 rounded-full" style={{ background: color }} />
          {day.day}일차
        </h3>
        {day.stops.length > 0 && (
          <span className="text-xs text-stone-600">
            장소 {day.stops.length}곳 · 이동 합계 {formatDuration(day.totalSec)}
            {day.legs.some((l) => l.estimated) && " (어림 포함)"}
          </span>
        )}
      </div>
      {day.areas.length > 0 && <p className="text-sm font-semibold text-stone-800">{day.areas.join(" → ")}</p>}
      {day.summary && <p className="text-sm leading-snug text-stone-700">{day.summary}</p>}
      {day.stops.length === 0 ? (
        <p className="text-sm text-stone-600">이 날 넣을 장소가 없어요. 자유롭게 보내세요.</p>
      ) : (
        <ol className="mt-1 flex flex-col">
          <li>{hotelRow(`${hotel?.name ?? "숙소"}에서 출발`)}</li>
          {day.stops.map((s, i) => {
            const place = placeById.get(s.placeId);
            return (
              <li key={s.placeId}>
                {day.legs[i] && <LegLine leg={day.legs[i]} mode={mode} />}
                <div className="flex items-start gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white" style={{ background: color }}>
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <button type="button" onClick={() => onFocus(s.placeId)} className="text-left text-sm font-semibold text-ink hover:underline">
                      <StopName placeId={s.placeId} name={s.name} fetch={hours} />
                    </button>
                    <p className="text-xs text-stone-600">
                      {[place && CATEGORY_SHORT[place.category], s.areaGroup].filter(Boolean).join(" · ")}
                      {s.slot === "EARLY" && " · 영상에서 아침에 들른 곳"}
                      {s.slot === "LATE" && " · 영상에서 저녁·밤에 들른 곳"}
                    </p>
                    <Hours placeId={s.placeId} enabled={hours} />
                  </div>
                </div>
              </li>
            );
          })}
          <li>
            {day.legs[day.stops.length] && <LegLine leg={day.legs[day.stops.length]} mode={mode} />}
            {hotelRow("숙소로 돌아오기")}
          </li>
        </ol>
      )}
    </section>
  );
}

interface Props {
  places: ResultPlace[]; // 순위 순
  route: RouteControls;
  demo: boolean;
  day: number | null; // 보고 있는 날(null = 전체)
  onDay: (day: number | null) => void;
  onFocus: (placeId: string) => void;
}

export default function RoutePanel({ places, route, demo, day, onDay, onFocus }: Props) {
  const [days, setDays] = useState(2);
  const [perDay, setPerDay] = useState(false); // 날짜마다 다른 숙소
  const [hotels, setHotels] = useState<(Hotel | null)[]>([null]);
  const [mode, setMode] = useState<TravelMode>("TRANSIT");
  const [choose, setChoose] = useState(false); // 장소 직접 고르기
  const [picked, setPicked] = useState<string[]>([]);
  const [editing, setEditing] = useState(true);

  const ranked = useMemo(() => [...places].sort((a, b) => a.rank - b.rank), [places]);
  const placeById = useMemo(() => new Map(places.map((p) => [p.placeId, p])), [places]);
  const near = useMemo(() => {
    if (!places.length) return null;
    const lat = places.reduce((s, p) => s + p.lat, 0) / places.length;
    const lng = places.reduce((s, p) => s + p.lng, 0) / places.length;
    return { lat, lng };
  }, [places]);

  const hotelSlots = perDay ? days : 1;
  const slots = Array.from({ length: hotelSlots }, (_, i) => hotels[i] ?? null);
  const ready = slots.every((h) => h !== null) && (!choose || picked.length > 0);

  const submit = () => {
    if (!ready || route.pending) return; // 연타해도 한 번만(Google 요금·하루 횟수 제한)
    const chosen = slots as Hotel[];
    route.run(
      {
        days,
        hotelPlaceIds: chosen.map((h) => h.placeId),
        travelMode: mode,
        ...(choose ? { placeIds: ranked.filter((p) => picked.includes(p.placeId)).map((p) => p.placeId) } : {}),
      },
      chosen,
    );
    setEditing(false);
  };

  const plan = route.plan;
  const error = routeErrorMessage(route.error);
  const showForm = editing || (!plan && !route.pending) || !!error;
  const hours = !demo && hoursAvailable();
  const far = plan?.response.farPlaceIds ?? [];
  const fallback = plan ? modeFallbackNotice(plan.response.travelMode, plan.response.days.flatMap((d) => d.legs)) : null;

  return (
    <div className="flex flex-col">
      <p className="border-b border-stone-100 bg-paper px-5 py-2 text-xs text-stone-700">
        영상에 나온 곳만 묶은 동선이에요. 영업시간은 방문 전 확인 필요.
      </p>

      {showForm ? (
        <form
          className="flex flex-col gap-4 border-b border-stone-100 px-5 py-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm font-semibold text-ink">여행 일수</legend>
            <div className="flex flex-wrap gap-1.5">
              {Array.from({ length: MAX_DAYS }, (_, i) => i + 1).map((n) => (
                <button key={n} type="button" aria-pressed={days === n} className={chipClass(days === n)} onClick={() => setDays(n)}>
                  {n}일
                </button>
              ))}
            </div>
            <span className="text-xs text-stone-600">{days > 1 ? `${days - 1}박 ${days}일` : "당일"} · 하루 {PER_DAY_MAX}곳까지</span>
          </fieldset>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1.5 text-sm font-semibold text-ink">숙소</legend>
            {slots.map((h, i) => (
              <div key={i} className="flex flex-col gap-1">
                {perDay && <span className="text-xs font-semibold" style={{ color: dayVar(i + 1) }}>{i + 1}일차 숙소</span>}
                <HotelPicker
                  label={perDay ? `${i + 1}일차 숙소` : "숙소"}
                  hotel={h}
                  near={near}
                  demo={demo}
                  onChange={(next) => setHotels((cur) => Array.from({ length: Math.max(cur.length, i + 1) }, (_, k) => (k === i ? next : (cur[k] ?? null))))}
                />
              </div>
            ))}
            <label className="flex min-h-9 items-center gap-2 text-sm text-stone-700">
              <input
                type="checkbox"
                checked={perDay}
                onChange={(e) => {
                  setPerDay(e.target.checked);
                  // 날짜별로 바꾸면 첫 숙소를 1일차에 둔다
                  setHotels((cur) => (e.target.checked ? cur : [cur[0] ?? null]));
                }}
              />
              날짜마다 다른 숙소
            </label>
          </fieldset>

          <fieldset>
            <legend className="mb-1.5 text-sm font-semibold text-ink">이동 수단</legend>
            <div className="flex flex-wrap gap-1.5">
              {MODES.map((m) => (
                <button key={m} type="button" aria-pressed={mode === m} className={chipClass(mode === m)} onClick={() => setMode(m)}>
                  {TRAVEL_MODE_LABEL[m]}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-sm font-semibold text-ink">넣을 장소</legend>
            <label className="flex min-h-9 items-center gap-2 text-sm text-stone-700">
              <input type="radio" name="route-places" checked={!choose} onChange={() => setChoose(false)} />
              순위 높은 곳부터 하루 {PER_DAY_DEFAULT}곳까지
            </label>
            <label className="flex min-h-9 items-center gap-2 text-sm text-stone-700">
              <input type="radio" name="route-places" checked={choose} onChange={() => setChoose(true)} />
              직접 고르기
            </label>
            {choose && (
              <div className="flex flex-col gap-1 rounded-md border border-line p-2">
                <span className="px-1 text-xs text-stone-600">
                  {picked.length}곳 골랐어요
                  {picked.length > days * PER_DAY_MAX && ` · 하루 ${PER_DAY_MAX}곳이 넘는 ${picked.length - days * PER_DAY_MAX}곳은 순위가 낮은 것부터 빠져요`}
                </span>
                <ul className="flex max-h-56 flex-col overflow-y-auto">
                  {ranked.map((p) => {
                    const on = picked.includes(p.placeId);
                    return (
                      <li key={p.placeId}>
                        <label className="flex min-h-9 items-center gap-2 px-1 text-sm text-stone-800">
                          <input
                            type="checkbox"
                            checked={on}
                            disabled={!on && picked.length >= MAX_PICK}
                            onChange={() => setPicked((cur) => (on ? cur.filter((id) => id !== p.placeId) : [...cur, p.placeId]))}
                          />
                          <span className="text-stone-500">{p.rank}</span>
                          <PlaceName placeId={p.placeId} name={p.name} fetch={false} short />
                          <span className="text-xs text-stone-500">{CATEGORY_SHORT[p.category]}</span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </fieldset>

          <div className="flex flex-col gap-2">
            <button type="submit" disabled={!ready || route.pending} className="min-h-11 rounded-md bg-accent px-4 font-bold text-white disabled:opacity-50">
              동선 만들기
            </button>
            <span className="text-xs text-stone-600">
              {slots.some((h) => !h) ? "숙소를 골라 주세요. " : choose && !picked.length ? "장소를 하나 이상 골라 주세요. " : ""}
              이동 시간을 계산하느라 20초쯤 걸릴 수 있어요. 저장되지 않아요.
            </span>
            {error && (
              <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            )}
          </div>
        </form>
      ) : null}

      {route.pending && (
        <div role="status" className="flex flex-col gap-2 px-5 py-6">
          <p className="text-sm font-semibold text-ink">숙소에서 각 장소까지 이동 시간을 계산하고 있어요…</p>
          <p className="text-xs text-stone-600">Google 경로를 받는 중이라 20초쯤 걸릴 수 있어요. 창을 닫지 마세요.</p>
          <div aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-stone-100">
            <div className="route-wait h-full w-1/3 rounded-full bg-accent" />
          </div>
        </div>
      )}

      {plan && !route.pending && !error && (
        <>
          {!showForm && (
            <div className="flex items-center justify-between gap-2 border-b border-stone-100 px-5 py-2.5 text-sm text-stone-700">
              <span>
                {plan.response.days.length}일 · {TRAVEL_MODE_LABEL[plan.response.travelMode]} · 숙소 {new Set(plan.hotels.map((h) => h.placeId)).size}곳
              </span>
              <button type="button" onClick={() => setEditing(true)} className="min-h-9 text-sm font-semibold text-fresh underline">
                조건 바꾸기
              </button>
            </div>
          )}
          <div role="tablist" aria-label="날짜" className="flex gap-1.5 overflow-x-auto border-b border-stone-100 px-5 py-2.5 [scrollbar-width:none]">
            {plan.response.days.length > 1 && (
              <button type="button" role="tab" aria-selected={day === null} className={chipClass(day === null)} onClick={() => onDay(null)}>
                전체
              </button>
            )}
            {plan.response.days.map((d) => {
              const on = day === d.day || plan.response.days.length === 1;
              return (
                <button
                  key={d.day}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => onDay(d.day)}
                  className={`flex min-h-9 shrink-0 items-center gap-1.5 rounded-md border px-3 text-sm transition ${on ? "font-bold text-white" : "border-stone-300 bg-white text-stone-700"}`}
                  style={on ? { background: dayVar(d.day), borderColor: dayVar(d.day) } : undefined}
                >
                  {!on && <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ background: dayVar(d.day) }} />}
                  {d.day}일차
                </button>
              );
            })}
          </div>
          {fallback && (
            <p className="mx-5 mt-3 rounded-md bg-accent-soft px-3 py-2 text-sm text-stone-800">{fallback}</p>
          )}
          <div className="flex flex-col divide-y divide-stone-100">
            {plan.response.days
              .filter((d) => day === null || d.day === day || plan.response.days.length === 1)
              .map((d) => (
                <DayRoute
                  key={d.day}
                  day={d}
                  mode={plan.response.travelMode}
                  hotel={plan.hotels[d.hotelIndex]}
                  placeById={placeById}
                  hours={hours}
                  onFocus={onFocus}
                />
              ))}
          </div>
          {plan.response.skippedPlaceIds.length > 0 && (
            <p className="mx-5 my-4 rounded-md bg-paper px-3 py-2 text-sm text-stone-700">
              하루 상한({PER_DAY_MAX}곳)으로 빠진 장소 {plan.response.skippedPlaceIds.length}곳:{" "}
              {plan.response.skippedPlaceIds.map((id) => (placeById.get(id) ? shortName(placeById.get(id)!.name) : "결과에 없는 장소")).join(", ")}
              . 일수를 늘리면 넣을 수 있어요.
            </p>
          )}
          {far.length > 0 && (
            <p className="mx-5 my-4 rounded-md bg-paper px-3 py-2 text-sm text-stone-700">
              숙소에서 멀어({FAR_KM[plan.response.travelMode]}km 넘게) 뺀 장소 {far.length}곳:{" "}
              {far.map((id) => (placeById.get(id) ? shortName(placeById.get(id)!.name) : "결과에 없는 장소")).join(", ")}
            </p>
          )}
        </>
      )}
    </div>
  );
}
