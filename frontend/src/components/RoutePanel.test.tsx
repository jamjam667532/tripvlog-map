import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { ApiError } from "../api";
import { DEMO_HOTELS, mockRoute } from "../mock/mockRoute";
import { osakaDemoResult } from "../mock/osakaDemo";
import type { RouteControls } from "../route";
import ResultView from "./ResultView";

vi.mock("./MapPanel", () => ({ default: () => <div data-testid="map" /> }));

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);
const result = osakaDemoResult("j");
const controls = (over: Partial<RouteControls> = {}): RouteControls => ({ run: vi.fn(), pending: false, error: null, plan: null, ...over });
const view = (route: RouteControls | undefined, stage: "FINAL" | "PARTIAL_LIVE" = "FINAL") => (
  <ResultView result={result} stage={stage} videos={[]} demo onReset={() => {}} route={route} />
);
const openRoute = () => fireEvent.click(screen.getByRole("tab", { name: "동선 만들기" }));
const make = () => screen.getByRole("button", { name: "동선 만들기" });

describe("동선 만들기 (결정 0017)", () => {
  it("분석이 끝난 결과에서만 동선 탭이 보인다", () => {
    const { rerender } = render(view(controls(), "PARTIAL_LIVE"), { wrapper });
    expect(screen.queryByRole("tab", { name: "동선 만들기" })).toBeNull();
    rerender(view(undefined));
    expect(screen.queryByRole("tab", { name: "동선 만들기" })).toBeNull();
    rerender(view(controls()));
    expect(screen.getByRole("tab", { name: "동선 만들기" })).toBeInTheDocument();
  });

  it("숙소를 골라야 만들 수 있고, 기본은 장소를 보내지 않는다(서버가 상위를 고름)", () => {
    const route = controls();
    render(view(route), { wrapper });
    openRoute();
    expect(screen.getByText(/영업시간은 방문 전 확인 필요/)).toBeInTheDocument();
    expect(make()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: DEMO_HOTELS[0].name }));
    fireEvent.click(screen.getByRole("button", { name: "3일" }));
    fireEvent.click(screen.getByRole("button", { name: "도보" }));
    fireEvent.click(make());
    expect(route.run).toHaveBeenCalledWith({ days: 3, hotelPlaceIds: [DEMO_HOTELS[0].placeId], travelMode: "WALK" }, [DEMO_HOTELS[0]]);
  });

  it("날짜마다 다른 숙소를 켜면 날짜 수만큼 받고, 직접 고른 장소는 순위 순으로 보낸다", () => {
    const route = controls();
    render(view(route), { wrapper });
    openRoute();
    fireEvent.click(screen.getByRole("checkbox", { name: "날짜마다 다른 숙소" }));
    // 기본 2일 → 숙소 칸 2개, 둘 다 골라야 한다
    const picks = screen.getAllByRole("button", { name: DEMO_HOTELS[1].name });
    expect(picks).toHaveLength(2);
    fireEvent.click(picks[0]);
    expect(make()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: DEMO_HOTELS[0].name }));

    fireEvent.click(screen.getByRole("radio", { name: "직접 고르기" }));
    expect(make()).toBeDisabled();
    const ranked = [...result.places].sort((a, b) => a.rank - b.rank);
    const box = (i: number) => screen.getByRole("checkbox", { name: new RegExp(ranked[i].name.split(" · ")[0].replace(/[()]/g, ".")) });
    fireEvent.click(box(2));
    fireEvent.click(box(0));
    fireEvent.click(make());
    expect(route.run).toHaveBeenCalledWith(
      { days: 2, hotelPlaceIds: [DEMO_HOTELS[1].placeId, DEMO_HOTELS[0].placeId], travelMode: "TRANSIT", placeIds: [ranked[0].placeId, ranked[2].placeId] },
      [DEMO_HOTELS[1], DEMO_HOTELS[0]],
    );
  });

  it("결과: 날짜 탭, 동네 순서·이동 합계·설명, 어림 구간은 '약', 빠진 장소 안내", () => {
    // 2일차 숙소는 시연 목록에 없는 숙소 → 숙소 구간은 어림(점선, "약")
    const response = mockRoute(result, {
      days: 2,
      hotelPlaceIds: [DEMO_HOTELS[0].placeId, "ChIJunknown"],
      placeIds: result.places.map((p) => p.placeId),
    });
    const hotels = [DEMO_HOTELS[0], { placeId: "ChIJunknown", name: "다른 숙소", lat: 34.7, lng: 135.5 }];
    render(view(controls({ plan: { response, hotels } })), { wrapper });
    openRoute();
    expect(screen.getByRole("tab", { name: "전체" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "1일차" })).toHaveAttribute("aria-selected", "true");
    const day1 = screen.getByRole("region", { name: "1일차" });
    expect(within(day1).getByText(response.days[0].areas.join(" → "))).toBeInTheDocument();
    expect(within(day1).getByText(/이동 합계/)).toBeInTheDocument();
    expect(within(day1).getByText(response.days[0].summary!)).toBeInTheDocument();
    expect(within(day1).getByText(/난바역 근처 숙소 \(시연\)에서 출발/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "2일차" })).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "전체" }));
    const day2 = screen.getByRole("region", { name: "2일차" });
    expect(within(day2).getAllByText(/약 \d+분 · 경로를 못 받아 직선거리로 어림/).length).toBeGreaterThan(0);
    expect(screen.getByText(/하루 상한\(6곳\)으로 빠진 장소 \d+곳/)).toBeInTheDocument();
    expect(screen.getByText(/영업시간은 방문 전 확인 필요/)).toBeInTheDocument();
    // 시각표(몇 시)는 없다
    for (const r of screen.getAllByRole("region", { name: /일차/ })) expect(r.textContent).not.toMatch(/\d+:\d\d|오전|오후/);
  });

  it("대중교통이 없는 도시: 구간은 받은 수단(도보·차로)으로, 위에 안내 한 줄", () => {
    const response = mockRoute(result, { days: 1, hotelPlaceIds: [DEMO_HOTELS[0].placeId] });
    render(view(controls({ plan: { response, hotels: [DEMO_HOTELS[0]] } })), { wrapper });
    openRoute();
    expect(screen.getByText(/^이 도시는 대중교통 경로를 받을 수 없어 도보(·차)?로 표시했어요\.$/)).toBeInTheDocument();
    const day1 = screen.getByRole("region", { name: "1일차" });
    expect(within(day1).getAllByText(/^(도보|차로) \d+분/).length).toBe(response.days[0].legs.length);
    expect(within(day1).queryByText(/^대중교통 /)).toBeNull();
  });

  it("대중교통이 있으면 안내 없이 '대중교통 N분'", () => {
    const response = mockRoute(result, { days: 1, hotelPlaceIds: [DEMO_HOTELS[0].placeId] }, { transit: true });
    render(view(controls({ plan: { response, hotels: [DEMO_HOTELS[0]] } })), { wrapper });
    openRoute();
    expect(screen.queryByText(/경로를 받을 수 없어|경로가 없는 구간은/)).toBeNull();
    expect(within(screen.getByRole("region", { name: "1일차" })).getAllByText(/^대중교통 \d+분/).length).toBeGreaterThan(0);
  });

  it("먼 장소는 따로 안내하고(도보 4km), 장소 없는 날도 깨지지 않는다", () => {
    const response = mockRoute(result, { days: 2, hotelPlaceIds: [DEMO_HOTELS[0].placeId], placeIds: ["demo-gorichan"], travelMode: "WALK" });
    render(view(controls({ plan: { response, hotels: [DEMO_HOTELS[0]] } })), { wrapper });
    openRoute();
    expect(screen.getByText(/숙소에서 멀어\(4km 넘게\) 뺀 장소 1곳: 오니기리 고리짱/)).toBeInTheDocument();
    expect(screen.queryByText(/하루 상한/)).toBeNull();
    expect(within(screen.getByRole("region", { name: "1일차" })).getByText(/이 날 넣을 장소가 없어요/)).toBeInTheDocument();
  });

  it("예전 서버(travelMode·farPlaceIds 없음)도 그대로 보인다", () => {
    const fresh = mockRoute(result, { days: 1, hotelPlaceIds: [DEMO_HOTELS[0].placeId] }, { transit: true });
    const { farPlaceIds: _far, ...rest } = fresh;
    void _far;
    const old = { ...rest, days: rest.days.map((d) => ({ ...d, legs: d.legs.map(({ travelMode: _m, ...l }) => (void _m, l)) })) };
    render(view(controls({ plan: { response: old, hotels: [DEMO_HOTELS[0]] } })), { wrapper });
    openRoute();
    expect(within(screen.getByRole("region", { name: "1일차" })).getAllByText(/^대중교통 \d+분/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/숙소에서 멀어/)).toBeNull();
  });

  it.each([
    [new ApiError(400, "HOTEL_NOT_FOUND", ""), "숙소를 다시 골라 주세요"],
    [new ApiError(503, "PLACES_UNAVAILABLE", ""), "잠시 후 다시 시도해 주세요"],
    [new ApiError(429, "ROUTE_LIMIT", ""), "오늘 동선 요청 횟수를 다 썼어요"],
    [new ApiError(409, "NO_PLACES", ""), "넣을 장소가 없어요"],
    [new Error("network"), "동선을 만들지 못했어요"],
  ])("오류 %#: 원인마다 다른 안내", (error, text) => {
    render(view(controls({ error })), { wrapper });
    openRoute();
    expect(screen.getByRole("alert")).toHaveTextContent(text);
  });

  it("기다리는 동안 버튼을 막는다", () => {
    render(view(controls({ pending: true })), { wrapper });
    openRoute();
    expect(make()).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("이동 시간을 계산하고 있어요");
  });
});

describe("App에서 동선 요청", () => {
  it("연타해도 요청은 한 번만 가고, 받은 동선을 보여 준다", async () => {
    const { default: App } = await import("../App");
    const { createMockApi } = await import("../mock/mockApi");
    sessionStorage.clear();
    const api = createMockApi({ secondMs: 0 });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const original = api.planRoute.bind(api);
    const spy = vi.fn(async (...args: Parameters<typeof api.planRoute>) => {
      await gate;
      return original(...args);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <App api={{ ...api, planRoute: spy, getJob: api.getJob.bind(api) }} auth={null} />
      </QueryClientProvider>,
    );
    fireEvent.change(screen.getByLabelText("여행할 도시"), { target: { value: "오사카" } });
    fireEvent.click(screen.getByRole("button", { name: "찾기" }));
    await screen.findByRole("tab", { name: "동선 만들기" });
    openRoute();
    fireEvent.click(screen.getByRole("button", { name: DEMO_HOTELS[0].name }));
    const button = make();
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.submit(button.closest("form")!);
    release();
    expect(await screen.findByRole("region", { name: "1일차" })).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });
});
