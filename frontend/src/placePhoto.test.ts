import { describe, expect, it, vi } from "vitest";

import { fetchPlaceDetails, nameLabels } from "./placePhoto";

const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
const asFetch = (f: unknown) => f as typeof fetch;

describe("fetchPlaceDetails", () => {
  it("첫 사진·촬영자와 공식 상호를 요청 하나로 받는다", async () => {
    const fetchFn = vi.fn(() =>
      ok({
        displayName: { text: "카메유 우유도넛" },
        photos: [{ name: "places/P1/photos/A", authorAttributions: [{ displayName: "홍길동", uri: "https://maps.google.com/x" }] }],
      }),
    );
    const got = await fetchPlaceDetails("P1", { key: "k", width: 320, fetchFn: asFetch(fetchFn) });
    expect(got).toEqual({
      name: "카메유 우유도넛",
      photo: {
        src: "https://places.googleapis.com/v1/places/P1/photos/A/media?maxWidthPx=320&key=k",
        author: { name: "홍길동", uri: "https://maps.google.com/x" },
      },
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://places.googleapis.com/v1/places/P1?languageCode=ko");
    expect((init.headers as Record<string, string>)["X-Goog-FieldMask"]).toBe("photos,displayName");
  });

  it("사진이 없어도 상호는 쓰고, 실패하면 null(화면은 영상 썸네일·영상 표기로)", async () => {
    const nameOnly = vi.fn(() => ok({ displayName: { text: "Kame Yiu" } }));
    expect(await fetchPlaceDetails("P", { key: "k", fetchFn: asFetch(nameOnly) })).toEqual({ name: "Kame Yiu", photo: null });
    const empty = vi.fn(() => ok({}));
    expect(await fetchPlaceDetails("P", { key: "k", fetchFn: asFetch(empty) })).toEqual({ name: null, photo: null });
    const denied = vi.fn(() => Promise.resolve(new Response("{}", { status: 403 })));
    expect(await fetchPlaceDetails("P", { key: "k", fetchFn: asFetch(denied) })).toBeNull();
  });

  it("키가 없으면 부르지 않는다", async () => {
    const fetchFn = vi.fn();
    expect(await fetchPlaceDetails("P", { key: "", fetchFn: asFetch(fetchFn) })).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("받은 상호를 브라우저 저장소에 남기지 않는다", async () => {
    const spy = vi.spyOn(Storage.prototype, "setItem");
    await fetchPlaceDetails("P", { key: "k", fetchFn: asFetch(vi.fn(() => ok({ displayName: { text: "가게" } }))) });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("nameLabels", () => {
  it("공식 상호가 있으면 제목으로, 영상 표기는 다를 때만 따로", () => {
    expect(nameLabels("우유도넛", "카메유 우유도넛")).toEqual({ title: "카메유 우유도넛", vlog: "우유도넛" });
    expect(nameLabels("이치란 · 도톤보리", "이치란")).toEqual({ title: "이치란", vlog: null });
    expect(nameLabels("Good good not bad Kyoto", "Good Good Not Bad  Kyoto")).toEqual({ title: "Good Good Not Bad  Kyoto", vlog: null });
  });

  it("공식 상호가 없으면(받기 전·실패·시연) 영상 표기 그대로", () => {
    expect(nameLabels("우유도넛", null)).toEqual({ title: "우유도넛", vlog: null });
    expect(nameLabels("우유도넛", undefined)).toEqual({ title: "우유도넛", vlog: null });
  });
});
