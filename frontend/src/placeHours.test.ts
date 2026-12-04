import { describe, expect, it, vi } from "vitest";

import { fetchOpeningHours } from "./placeHours";

describe("fetchOpeningHours", () => {
  it("regularOpeningHours만 요청하고 요일별 문장을 돌려준다", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ regularOpeningHours: { weekdayDescriptions: ["월요일: 휴무일"] } })));
    expect(await fetchOpeningHours("abc", { key: "k", fetchFn })).toEqual(["월요일: 휴무일"]);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/places/abc?languageCode=ko");
    expect((init.headers as Record<string, string>)["X-Goog-FieldMask"]).toBe("regularOpeningHours");
  });

  it("키가 없으면 부르지 않고, 정보가 없거나 실패하면 null", async () => {
    const fetchFn = vi.fn(async () => new Response("{}"));
    expect(await fetchOpeningHours("abc", { key: "", fetchFn })).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
    expect(await fetchOpeningHours("abc", { key: "k", fetchFn })).toBeNull();
    const fail = vi.fn(async () => new Response("no", { status: 403 }));
    expect(await fetchOpeningHours("abc", { key: "k", fetchFn: fail })).toBeNull();
  });
});
