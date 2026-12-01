import { describe, expect, it, vi } from "vitest";

import { fetchPlacePhoto } from "./placePhoto";

const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));

describe("fetchPlacePhoto", () => {
  it("첫 사진과 촬영자를 돌려준다(사진 필드만 요청)", async () => {
    const fetchFn = vi.fn(() =>
      ok({ photos: [{ name: "places/P1/photos/A", authorAttributions: [{ displayName: "홍길동", uri: "https://maps.google.com/x" }] }] }),
    );
    const photo = await fetchPlacePhoto("P1", { key: "k", width: 320, fetchFn: fetchFn as unknown as typeof fetch });
    expect(photo).toEqual({
      src: "https://places.googleapis.com/v1/places/P1/photos/A/media?maxWidthPx=320&key=k",
      author: { name: "홍길동", uri: "https://maps.google.com/x" },
    });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://places.googleapis.com/v1/places/P1");
    expect((init.headers as Record<string, string>)["X-Goog-FieldMask"]).toBe("photos");
  });

  it("사진이 없거나 실패하면 null(화면은 영상 썸네일로)", async () => {
    const empty = vi.fn(() => ok({}));
    expect(await fetchPlacePhoto("P", { key: "k", fetchFn: empty as unknown as typeof fetch })).toBeNull();
    const denied = vi.fn(() => Promise.resolve(new Response("{}", { status: 403 })));
    expect(await fetchPlacePhoto("P", { key: "k", fetchFn: denied as unknown as typeof fetch })).toBeNull();
  });

  it("키가 없으면 부르지 않는다", async () => {
    const fetchFn = vi.fn();
    expect(await fetchPlacePhoto("P", { key: "", fetchFn: fetchFn as unknown as typeof fetch })).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
