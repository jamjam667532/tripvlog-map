import { describe, expect, it } from "vitest";

import { cameraFor } from "./mapCamera";

const none = { top: 0, right: 0, bottom: 0, left: 0 };

describe("cameraFor", () => {
  it("한 곳이면 그 자리를 가장 가까운 확대로 본다", () => {
    const c = cameraFor([[34.7, 135.5]], 1000, 800, none);
    expect(c.zoom).toBe(15);
    expect(c.center.lat).toBeCloseTo(34.7);
    expect(c.center.lng).toBeCloseTo(135.5);
  });

  it("왼쪽 패널만큼 중심을 서쪽으로, 아래 시트만큼 남쪽으로 옮긴다", () => {
    const c = cameraFor([[34.7, 135.5]], 1000, 800, { ...none, left: 460, bottom: 300 });
    expect(c.center.lng).toBeLessThan(135.5);
    expect(c.center.lat).toBeLessThan(34.7);
  });

  it("멀리 떨어질수록 더 넓게 본다", () => {
    const near = cameraFor([[34.7, 135.5], [34.6, 135.4]], 1000, 800, none);
    const far = cameraFor([[34.7, 135.5], [35.7, 139.7]], 1000, 800, none);
    expect(far.zoom).toBeLessThan(near.zoom);
  });
});
