import { describe, expect, it } from "vitest";

import { ApiError } from "../api";
import { modeFallbackNotice, PER_DAY_MAX } from "../route";
import { createMockApi, STAGE } from "./mockApi";
import { DEMO_HOTELS, encodePolyline, mockRoute } from "./mockRoute";
import { osakaDemoResult } from "./osakaDemo";

const result = osakaDemoResult("j");
const hotel = DEMO_HOTELS[0].placeId;

describe("encodePolyline", () => {
  it("Google 문서 예시와 같은 문자열을 만든다", () => {
    expect(encodePolyline([[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]])).toBe("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
  });
});

describe("mockRoute (시연용 동선)", () => {
  it("숙소에서 나가 숙소로 돌아오는 구간을 날짜마다 만든다", () => {
    const r = mockRoute(result, { days: 2, hotelPlaceIds: [hotel] });
    expect(r.days.map((d) => d.day)).toEqual([1, 2]);
    expect(r.days.flatMap((d) => d.stops)).toHaveLength(2 * PER_DAY_MAX); // 고르지 않으면 하루 상한까지
    for (const d of r.days) {
      expect(d.stops.length).toBeLessThanOrEqual(PER_DAY_MAX);
      expect(d.legs).toHaveLength(d.stops.length + 1);
      expect(d.legs[0].fromPlaceId).toBeUndefined();
      expect(d.legs.at(-1)!.toPlaceId).toBeUndefined();
      expect(d.totalSec).toBe(d.legs.reduce((s, l) => s + (l.durationSec ?? 0), 0));
    }
  });

  it("하루 상한을 넘거나 결과에 없는 장소는 skippedPlaceIds로", () => {
    const ids = result.places.map((p) => p.placeId);
    const r = mockRoute(result, { days: 1, hotelPlaceIds: [hotel], placeIds: [...ids, "nope"] });
    expect(r.days[0].stops).toHaveLength(PER_DAY_MAX);
    expect(r.skippedPlaceIds).toHaveLength(ids.length - PER_DAY_MAX + 1);
    expect(r.skippedPlaceIds).toContain("nope");
  });

  it("날짜별 숙소는 hotelIndex로 가리키고, 모르는 숙소 구간은 어림(경로 선 없음)", () => {
    const r = mockRoute(result, { days: 2, hotelPlaceIds: [hotel, "ChIJreal"], travelMode: "WALK" });
    expect(r.days.map((d) => d.hotelIndex)).toEqual([0, 1]);
    const first = r.days[1].legs[0];
    expect(first.estimated).toBe(true);
    expect(first.encodedPolyline).toBeUndefined();
  });

  it("숙소 수가 맞지 않거나 못 찾으면 400", () => {
    expect(() => mockRoute(result, { days: 3, hotelPlaceIds: [hotel, hotel] })).toThrow(ApiError);
    try {
      mockRoute(result, { days: 1, hotelPlaceIds: ["bad-hotel"] });
    } catch (e) {
      expect((e as ApiError).code).toBe("HOTEL_NOT_FOUND");
    }
  });
});

describe("createMockApi.planRoute", () => {
  it("끝나지 않은 작업은 409 NOT_FINISHED, 끝나면 동선", async () => {
    let t = 0;
    const api = createMockApi({ secondMs: 1, now: () => t });
    const { jobId, guestAccessToken } = await api.createJob({ requestId: "r", destination: "오사카", styles: [], companion: null });
    const access = { guestAccessToken: guestAccessToken! };
    await expect(api.planRoute(jobId, access, { days: 1, hotelPlaceIds: [hotel] })).rejects.toMatchObject({ status: 409, code: "NOT_FINISHED" });
    t = STAGE.final;
    const r = await api.planRoute(jobId, access, { days: 1, hotelPlaceIds: [hotel] });
    expect(r.jobId).toBe(jobId);
    expect(r.travelMode).toBe("TRANSIT");
  });
});

describe("대중교통 경로가 없는 도시와 먼 장소 (PR #19)", () => {
  it("일본처럼 대중교통이 없으면 2km 이하는 도보, 넘으면 차 경로. 어림 구간에는 수단이 없다", () => {
    const r = mockRoute(result, { days: 2, hotelPlaceIds: [hotel, "ChIJreal"] });
    const legs = r.days.flatMap((d) => d.legs);
    const real = legs.filter((l) => !l.estimated);
    expect(real.every((l) => l.travelMode === (l.distanceM! <= 2000 ? "WALK" : "DRIVE"))).toBe(true);
    expect(legs.filter((l) => l.estimated).every((l) => l.travelMode === undefined)).toBe(true);
    expect(modeFallbackNotice("TRANSIT", legs)).toMatch(/^이 도시는 대중교통 경로를 받을 수 없어 도보(·차)?로 표시했어요\.$/);
  });

  it("대중교통이 있는 도시는 요청한 수단 그대로, 안내 없음", () => {
    const r = mockRoute(result, { days: 1, hotelPlaceIds: [hotel] }, { transit: true });
    const legs = r.days.flatMap((d) => d.legs);
    expect(legs.every((l) => l.travelMode === "TRANSIT")).toBe(true);
    expect(modeFallbackNotice("TRANSIT", legs)).toBeNull();
  });

  it("일부 구간만 다르면 '경로가 없는 구간은' 안내", () => {
    const legs = [
      { estimated: false, travelMode: "TRANSIT" as const },
      { estimated: false, travelMode: "WALK" as const },
      { estimated: true },
    ];
    expect(modeFallbackNotice("TRANSIT", legs)).toBe("대중교통 경로가 없는 구간은 도보로 표시했어요.");
    expect(modeFallbackNotice("TRANSIT", [legs[0], { estimated: false, travelMode: "DRIVE" as const }, legs[1]])).toBe(
      "대중교통 경로가 없는 구간은 도보·차로 표시했어요.",
    );
  });

  it("도보는 숙소에서 4km 넘는 장소를 farPlaceIds로 빼고, 하루 상한 초과(skipped)와 섞지 않는다", () => {
    const ids = result.places.map((p) => p.placeId);
    const r = mockRoute(result, { days: 1, hotelPlaceIds: [hotel], placeIds: ids, travelMode: "WALK" });
    expect(r.farPlaceIds).toContain("demo-gorichan"); // 나카자키초: 난바에서 약 4.6km
    const inRoute = r.days.flatMap((d) => d.stops.map((s) => s.placeId));
    for (const id of r.farPlaceIds!) {
      expect(inRoute).not.toContain(id);
      expect(r.skippedPlaceIds).not.toContain(id);
    }
    // 대중교통(15km)이면 같은 장소를 빼지 않는다
    expect(mockRoute(result, { days: 3, hotelPlaceIds: [hotel], placeIds: ids }).farPlaceIds).toEqual([]);
  });

  it("전부 멀어서 빠지면 장소 없는 날이 그대로 온다", () => {
    const r = mockRoute(result, { days: 2, hotelPlaceIds: [hotel], placeIds: ["demo-gorichan"], travelMode: "WALK" });
    expect(r.farPlaceIds).toEqual(["demo-gorichan"]);
    expect(r.days.every((d) => d.stops.length === 0 && d.legs.length === 0)).toBe(true);
  });
});
