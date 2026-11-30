import { describe, expect, it } from "vitest";

import { createMockApi, STAGE } from "./mockApi";

const REQ = { requestId: "r", destination: "오사카", styles: [], companion: null };

describe("createMockApi (단계적 결과 흉내)", () => {
  it("영상 고름 → 구간 진행·확인 중 칩 → 1차 결과 → 보강 → FINAL 순서로 바뀐다", async () => {
    let t = 0; // 논리 초 = ms (secondMs: 1)
    const api = createMockApi({ secondMs: 1, now: () => t });
    const { jobId, guestAccessToken, status } = await api.createJob(REQ);
    expect(status).toBe("QUEUED");
    expect(guestAccessToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const access = { guestAccessToken: guestAccessToken! };

    let job = await api.getJob(jobId, access);
    expect(job.videos).toEqual([]);
    expect(job.result).toBeNull();

    t = 15;
    job = await api.getJob(jobId, access);
    expect(job.status).toBe("RUNNING");
    expect(job.videos).toHaveLength(5);
    expect(job.videos.every((v) => v.state === "ANALYZING")).toBe(true);
    expect(job.videos[0].segments!.done).toBeGreaterThan(0);
    expect(job.videos[0].segments!.done).toBeLessThan(6);
    expect(job.videos.some((v) => (v.previewNames ?? []).length > 0)).toBe(true);
    expect(job.result).toBeNull();

    t = STAGE.firstResult;
    job = await api.getJob(jobId, access);
    expect(job.resultStage).toBe("PARTIAL_LIVE");
    const first = job.result!;
    const pending = first.places.filter((p) => p.pendingEnrichment);
    expect(pending.length).toBeGreaterThan(0);
    expect(pending.every((p) => Object.keys(p.ratings).length === 0 && p.revision === 0)).toBe(true);
    expect(job.videos.map((v) => v.quality)).toEqual(["FULL", "FULL", "PREVIEW", "PREVIEW", "PREVIEW"]);

    t = 60;
    job = await api.getJob(jobId, access);
    const enriched = job.result!.places.filter((p) => p.revision === 1).length;
    expect(enriched).toBeGreaterThan(first.places.filter((p) => p.revision === 1).length);

    t = STAGE.final;
    job = await api.getJob(jobId, access);
    expect(job.status).toBe("SUCCEEDED");
    expect(job.resultStage).toBe("FINAL");
    expect(job.result!.places.every((p) => !p.pendingEnrichment)).toBe(true);
  });

  it("결과의 방문 채널 수는 분모를 넘지 않는다", async () => {
    const api = createMockApi({ secondMs: 0 });
    const result = (await api.getJob("unknown", { guestAccessToken: "t" })).result!;
    for (const p of result.places) {
      expect(p.channels.visited).toBeLessThanOrEqual(p.channels.denominator);
      expect(p.channels.denominator).toBe(result.analyzedChannels);
    }
  });

  it("로그인 작업은 게스트 토큰이 없고, 켜 둔 관심사로 찾은 장소에 themes가 붙는다", async () => {
    const api = createMockApi({ secondMs: 0 });
    await api.importYoutube("id", "access");
    await api.updatePreferences("id", { styles: [], referenceChannelIds: [], hiddenInterests: ["건축"] });

    const created = await api.createJob(REQ, "id");
    expect(created.guestAccessToken).toBeUndefined();
    const places = (await api.getJob(created.jobId, { idToken: "id" })).result!.places;
    const themes = Object.fromEntries(places.filter((p) => p.themes).map((p) => [p.name, p.themes]));
    expect(themes).toEqual({ 오사카성: ["역사"], "겟토타니마치 · 타니마치": ["구독 채널"] }); // 건축은 껐다

    const guest = await api.createJob(REQ);
    const guestPlaces = (await api.getJob(guest.jobId, { guestAccessToken: guest.guestAccessToken! })).result!.places;
    expect(guestPlaces.some((p) => p.themes)).toBe(false);
  });

  it("유튜브 연결: 근거 제목은 연결 직후 응답에만, 25일이 지나면 만료, 해제하면 비운다", async () => {
    let t = Date.UTC(2026, 10, 26);
    const api = createMockApi({ now: () => t });
    expect((await api.getMe("id")).youtubeLinked).toBe(false);

    const imported = await api.importYoutube("id", "access");
    expect(imported.interests[0].evidenceTitles.length).toBeGreaterThan(0);
    const me = await api.getMe("id");
    expect(me.youtubeLinked).toBe(true);
    expect(me.interests.every((i) => i.evidenceTitles.length === 0)).toBe(true);

    t += 25 * 86_400_000;
    expect((await api.getMe("id")).youtubeExpired).toBe(true);
    expect((await api.disconnectYoutube("id")).interests).toEqual([]);
  });

  it("signIn: 처음과 만료 뒤에만 분석하고, reimport면 다시 분석한다", async () => {
    let t = Date.UTC(2026, 10, 26);
    const api = createMockApi({ now: () => t });
    const first = await api.signIn("code");
    expect(first.idToken.split(".")).toHaveLength(3);
    expect(first.imported).toBeDefined();
    expect(first.me.youtubeLinked).toBe(true);

    expect((await api.signIn("code")).imported).toBeUndefined();
    expect((await api.signIn("code", true)).imported).toBeDefined();

    t += 26 * 86_400_000;
    expect((await api.signIn("code")).imported).toBeDefined();
  });
});
