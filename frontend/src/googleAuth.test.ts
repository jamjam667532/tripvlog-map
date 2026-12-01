import { describe, expect, it } from "vitest";

import { decodeIdToken, fakeIdToken, isFresh, loadSignedIn, saveSignedIn } from "./googleAuth";

describe("ID 토큰 (표시용 해석, 검증은 서버)", () => {
  it("sub·이름·만료를 읽고, 만료 1분 전부터는 쓰지 않는다", () => {
    const now = Date.UTC(2026, 10, 26);
    const user = decodeIdToken(fakeIdToken(now))!;
    expect(user).toMatchObject({ sub: "demo-user", name: "시연 사용자" });
    expect(isFresh(user, now)).toBe(true);
    expect(isFresh(user, now + 3540_000)).toBe(false);
  });

  it("형식이 깨진 토큰은 null", () => {
    expect(decodeIdToken("abc")).toBeNull();
    expect(decodeIdToken("a.e30.b")).toBeNull(); // sub·exp 없음
  });

  it("만료된 토큰은 저장돼 있어도 불러오지 않는다", () => {
    const now = Date.UTC(2026, 10, 26);
    saveSignedIn(decodeIdToken(fakeIdToken(now)));
    expect(loadSignedIn(now)?.sub).toBe("demo-user");
    expect(loadSignedIn(now + 3600_000)).toBeNull();
    saveSignedIn(null);
    expect(loadSignedIn(now)).toBeNull();
  });
});
