import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { osakaDemoResult } from "../mock/osakaDemo";
import type { JobResult } from "../types";
import ResultView from "./ResultView";

vi.mock("./MapPanel", () => ({ default: () => <div data-testid="map" /> }));

// 장소 사진(결정 0014)이 TanStack Query를 쓴다
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

const ALL_NAMES = osakaDemoResult("j").places.map((p) => p.name);
// 카드 버튼 순서대로 장소 이름만 (순위 숫자·배지는 바뀔 수 있다)
const names = () =>
  screen
    .getAllByRole("button", { name: /^\d+/ })
    .map((b) => ALL_NAMES.find((n) => (b.textContent ?? "").includes(n)) ?? "?");

function live(base: JobResult, keep: number): JobResult {
  // 앞쪽 장소 일부만, 평가 보강 중으로
  return {
    ...base,
    places: base.places.slice(0, keep).map((p) => ({ ...p, ratings: {}, pendingEnrichment: true, revision: 0 })),
  };
}

describe("ResultView 진행 중 결과", () => {
  it("새 결과가 와도 보던 순서를 지키고, 평가가 붙으면 '새 평가 N개'를 띄운다", () => {
    const full = osakaDemoResult("j");
    const first = live(full, 3);
    const { rerender } = render(<ResultView result={first} stage="PARTIAL_LIVE" videos={[]} demo={false} onReset={() => {}} />, { wrapper });
    expect(screen.getAllByText("평가 보강 중")).toHaveLength(3);
    expect(screen.getAllByText(/지금까지 분석한 5개 채널 중/).length).toBe(3);

    // 순위가 뒤집힌 응답 + 새 장소 + 첫 장소 평가 반영
    const second: JobResult = {
      ...full,
      places: [
        { ...full.places[1], rank: 3, pendingEnrichment: false, revision: 1 },
        { ...first.places[0], rank: 1 },
        { ...first.places[2], rank: 2 },
        { ...full.places[3], pendingEnrichment: true, revision: 0 },
      ],
    };
    const before = names();
    rerender(<ResultView result={second} stage="PARTIAL_LIVE" videos={[]} demo={false} onReset={() => {}} />);
    expect(names().slice(0, 3)).toEqual(before);
    expect(names()).toHaveLength(4);
    expect(screen.getByRole("button", { name: /새 평가 1개/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /새 평가 1개/ }));
    expect(screen.queryByRole("button", { name: /새 평가/ })).toBeNull();

    // FINAL이면 순위대로
    rerender(<ResultView result={{ ...second }} stage="FINAL" videos={[]} demo={false} onReset={() => {}} />);
    expect(names()[0]).toBe(first.places[0].name);
    expect(screen.getByText("완료")).toBeInTheDocument();
  });

  it("진행 화면에서 시작해 1위가 늦게 들어와도 최종 결과에서 순위대로 정렬한다", () => {
    const full = osakaDemoResult("j");
    // 결과 전: 진행 화면(result 없음, stage 없음)
    const { rerender } = render(<ResultView result={null} stage={undefined} videos={[]} demo={false} onReset={() => {}} />, {
      wrapper,
    });
    // 첫 중간 결과에는 1위가 없다
    const partial: JobResult = { ...full, places: full.places.slice(1, 4) };
    rerender(<ResultView result={partial} stage="PARTIAL_LIVE" videos={[]} demo={false} onReset={() => {}} />);
    expect(names()[0]).toBe(full.places[1].name);
    // 최종 결과에서 1위가 들어오면 한 번 순위대로
    const final: JobResult = { ...full, places: full.places.slice(0, 4) };
    rerender(<ResultView result={final} stage="FINAL" videos={[]} demo={false} onReset={() => {}} />);
    expect(names()[0]).toBe(full.places[0].name);
  });

  it("종류 칩으로 카페만 본다", () => {
    render(<ResultView result={osakaDemoResult("j")} stage={undefined} videos={[]} demo={false} onReset={() => {}} />, { wrapper });
    fireEvent.click(screen.getByRole("button", { name: /^카페 \d+$/ }));
    expect(names().every((n) => /커피|아일랜드/.test(n))).toBe(true);
  });

  it("태그 칩과 이름 있는 동네로 거른다", () => {
    render(<ResultView result={osakaDemoResult("j")} stage={undefined} videos={[]} demo={false} onReset={() => {}} />, { wrapper });
    fireEvent.click(screen.getByRole("button", { name: "#디저트" }));
    expect(names()).toEqual(["모토커피 · 기타하마"]);
    fireEvent.click(screen.getByRole("button", { name: "#디저트" }));

    fireEvent.change(screen.getByLabelText("동네"), { target: { value: "신세카이" } });
    expect(names()).toEqual(["야에카츠 · 신세카이"]);
  });

  it("근거 영상은 채널 이름으로, 없으면 '영상 N'으로 표시한다", () => {
    const result = osakaDemoResult("j");
    const videos = [
      { videoId: "vghwtv344yI", state: "DONE" as const, channelTitle: "먹방 채널" },
      { videoId: "j310ARBk0G4", state: "DONE" as const },
    ];
    render(<ResultView result={result} stage={undefined} videos={videos} demo={false} onReset={() => {}} />, { wrapper });
    fireEvent.click(screen.getByRole("button", { name: /겟토타니마치/ }));
    expect(screen.getAllByRole("link", { name: /^먹방 채널 · 영상 \d+:\d+ 지점/ }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /큐슈라멘/ }));
    expect(screen.getAllByRole("link", { name: /^영상 2 · 영상 \d+:\d+ 지점/ }).length).toBeGreaterThan(0);
  });

  it("끝났는데 확정 장소가 없으면 없다고 보여 준다", () => {
    const empty = { ...osakaDemoResult("j"), places: [] };
    render(<ResultView result={empty} stage="FINAL" videos={[]} demo={false} onReset={() => {}} />, { wrapper });
    expect(screen.getByText(/지점을 확정한 장소가 없어요/)).toBeInTheDocument();
  });

  it("분석 중인 영상의 띠만 움직이고 탭 제목에 실제 진행을 적는다", () => {
    const job = {
      jobId: "j",
      status: "RUNNING" as const,
      progress: { total: 3, analyzed: 1, failed: 0 },
      videos: [
        { videoId: "a", state: "DONE" as const },
        { videoId: "b", state: "ANALYZING" as const },
        { videoId: "c", state: "PENDING" as const },
      ],
      result: null,
    };
    const strips = () => [...document.querySelectorAll<HTMLElement>(".film-strip")].map((e) => e.style.animationPlayState);
    const view = (timedOut: boolean) => (
      <ResultView result={null} stage={undefined} videos={job.videos} job={job} timedOut={timedOut} demo={false} onReset={() => {}} />
    );
    const { rerender, unmount } = render(view(false), { wrapper });
    expect(strips()).toEqual(["paused", "running", "paused"]);
    expect(document.title).toContain("1/3편 분석");
    rerender(view(true));
    expect(strips()).not.toContain("running");
    unmount();
    expect(document.title).not.toContain("편 분석");
  });

  it("기다리던 화면에서는 장소가 순서대로 하나씩 나오고, 저장된 결과는 바로 전부 나온다", () => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    try {
      const full = osakaDemoResult("j");
      const result = { ...full, places: full.places.slice(0, 3) };
      const props = { stage: "PARTIAL_LIVE" as const, videos: [], demo: true, onReset: () => {} };
      const { rerender, unmount } = render(<ResultView {...props} result={null} />, { wrapper });
      rerender(<ResultView {...props} result={result} />);
      act(() => vi.advanceTimersByTime(0));
      expect(names()).toEqual([result.places[0].name]);
      act(() => vi.advanceTimersByTime(1400));
      expect(names()).toHaveLength(2);
      act(() => vi.advanceTimersByTime(450));
      expect(names()).toEqual(result.places.map((p) => p.name));
      unmount();
      render(<ResultView {...props} result={result} />, { wrapper });
      expect(names()).toHaveLength(3);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it("한 줄 평은 접힌 카드에 따옴표·출처와 함께 보이고, 없으면 줄이 없다", () => {
    const full = osakaDemoResult("j");
    const highlight = { text: "커피가 무척 저렴했어요", channelId: "UC1", videoId: "abc", startSec: 858 };
    const result = { ...full, places: [{ ...full.places[0], highlight }, { ...full.places[1], highlight: undefined }] };
    const videos = [{ videoId: "abc", state: "DONE" as const, channelTitle: "먹방 채널" }];
    render(<ResultView result={result} stage="FINAL" videos={videos} demo onReset={() => {}} />, { wrapper });
    const [withLine, without] = screen.getAllByRole("button", { name: /^\d+/ });
    expect(withLine).toHaveAttribute("aria-expanded", "false");
    expect(withLine.querySelector("q")).toHaveTextContent("커피가 무척 저렴했어요");
    expect(withLine).toHaveTextContent("먹방 채널 · 영상 14:18 지점");
    expect(without.querySelector("q")).toBeNull();
  });
});
