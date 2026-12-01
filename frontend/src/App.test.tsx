import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import App from "./App";
import { createMockAuth } from "./googleAuth";
import { createMockApi } from "./mock/mockApi";

// jsdom에서는 Google 지도를 띄우지 않는다
vi.mock("./components/MapPanel", () => ({ default: () => <div data-testid="map" /> }));

function renderApp(secondMs: number, auth: ReturnType<typeof createMockAuth> | null = null) {
  sessionStorage.clear();
  localStorage.clear();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <App api={createMockApi({ secondMs })} auth={auth} />
    </QueryClientProvider>,
  );
}

const search = (city: string) => {
  fireEvent.change(screen.getByLabelText("여행할 도시"), { target: { value: city } });
  fireEvent.click(screen.getByRole("button", { name: "찾기" }));
};

// 결과 목록의 장소 카드 버튼(순위 숫자로 시작하고 펼침 상태가 있는 버튼), 화면 순서대로
const cardNames = () =>
  within(screen.getByRole("complementary", { name: "결과 목록" }))
    .getAllByRole("button")
    .filter((b) => b.hasAttribute("aria-expanded") && /^\d+/.test(b.textContent ?? ""));

describe("App", () => {
  it("목적지를 입력해야 찾을 수 있다", () => {
    renderApp(1);
    const submit = screen.getByRole("button", { name: "찾기" });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("여행할 도시"), { target: { value: "오사카" } });
    expect(submit).toBeEnabled();
  });

  it("세부 조건은 접혀 있고, 스타일은 최대 3개까지 고를 수 있다", () => {
    renderApp(1);
    expect(screen.queryByRole("button", { name: "맛집" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /세부 조건/ }));
    for (const s of ["맛집", "카페·포토스팟", "관광·역사", "쇼핑"]) {
      fireEvent.click(screen.getByRole("button", { name: s }));
    }
    expect(screen.getByRole("button", { name: "쇼핑" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "맛집" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /세부 조건/ })).toHaveTextContent("맛집 · 카페·포토스팟 · 관광·역사");
  });

  it("작업이 끝나면 표본 수와 함께 결과를 보여 주고, 카드를 펼치면 근거가 나온다", async () => {
    renderApp(0);
    search("오사카");

    await screen.findByRole("complementary", { name: "결과 목록" }); // 첫 화면 예시에도 같은 문구가 있다
    expect(screen.getByText("분석 성공 5개 채널 중 4개 방문")).toBeInTheDocument();
    // 접힌 카드에는 평가·시간대가 없다
    expect(screen.queryByText("오픈 직후 추천 · 채널 1곳")).toBeNull();

    // 카드를 펼치면 시간대 근거와 재생 위치 링크
    fireEvent.click(screen.getByRole("button", { name: /겟토타니마치/ }));
    expect(screen.getByText("오픈 직후 추천 · 채널 1곳")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /영상 14:18 지점/ });
    expect(link).toHaveAttribute("href", "https://youtu.be/vghwtv344yI?t=858");
    expect(screen.getByRole("link", { name: /Google 지도에서 보기/ })).toHaveAttribute(
      "href",
      "https://www.google.com/maps/place/?q=place_id:demo-gettotanimachi",
    );

    // 근거가 없으면 없다고
    fireEvent.click(screen.getByRole("button", { name: /글리코 사인/ }));
    expect(screen.getByText("시간 정보 없음")).toBeInTheDocument();
    expect(screen.getByText("평가 없음")).toBeInTheDocument();

    // 동네로 거르기
    fireEvent.change(screen.getByLabelText("동네"), { target: { value: "기타하마" } });
    expect(screen.queryByText("글리코 사인 · 도톤보리")).toBeNull();
    expect(screen.getByText("모토커피 · 기타하마")).toBeInTheDocument();
  });

  it("Google로 시작하기 한 번에 로그인과 유튜브 분석이 끝나 내 취향 화면을 보여 주고, 관심사를 끄고 검색하면 관심사로 찾은 장소가 표시된다", async () => {
    renderApp(0, createMockAuth());
    expect(screen.getByText(/지금은 체험 모드예요/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Google로 시작하기/ }));
    // 별도의 "유튜브 연결" 단계 없이 바로 분석 결과(근거 제목 포함)
    expect(await screen.findByText("이렇게 분석했어요")).toBeInTheDocument();
    expect(screen.getByText(/근거: 건축가의 도시 산책/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Google로 시작하기/ })).toBeNull();

    const history = screen.getByRole("switch", { name: "역사 관심사 추천에 반영" });
    fireEvent.click(history);
    await waitFor(() => expect(history).toHaveAttribute("aria-checked", "false"));

    fireEvent.click(screen.getByRole("button", { name: "검색" }));
    search("오사카");
    expect(await screen.findByText("구독 채널 영상에서 찾음")).toBeInTheDocument();
    expect(screen.getByText("건축 관심사로 찾음")).toBeInTheDocument();
    expect(screen.queryByText("역사 관심사로 찾음")).toBeNull(); // 끈 관심사

    // 로그아웃하면 로그인 작업은 닫고 처음 화면으로
    fireEvent.click(screen.getByRole("button", { name: "로그아웃" }));
    expect(await screen.findByText(/지금은 체험 모드예요/)).toBeInTheDocument();
  });

  it("연결이 해제된 상태에서는 게이트웨이 안내와 함께 다시 연결할 수 있다", async () => {
    renderApp(0, createMockAuth());
    fireEvent.click(screen.getByRole("button", { name: /Google로 시작하기/ }));
    fireEvent.click(await screen.findByRole("button", { name: "연결 해제" }));
    expect(await screen.findByText("유튜브로 내 취향 반영하기")).toBeInTheDocument();
    expect(screen.getByText(/학교 AI 게이트웨이/)).toBeInTheDocument(); // 결정 0011 안내

    fireEvent.click(screen.getByRole("button", { name: "유튜브 연결 (읽기 전용)" }));
    expect(await screen.findByText("이렇게 분석했어요")).toBeInTheDocument();
  });

  it("로그인 작업이 끝나면 조건을 바꿔 순위만 다시 받는다", async () => {
    renderApp(0, createMockAuth());
    fireEvent.click(screen.getByRole("button", { name: /Google로 시작하기/ }));
    await screen.findByText("이렇게 분석했어요");
    fireEvent.click(screen.getByRole("button", { name: "검색" }));
    search("오사카");
    await screen.findByRole("complementary", { name: "결과 목록" });
    expect(cardNames()[0]).toHaveTextContent("글리코 사인");

    fireEvent.click(screen.getByText("조건 바꿔 순위 다시 보기"));
    fireEvent.click(screen.getByRole("button", { name: "카페·포토스팟" }));
    fireEvent.click(screen.getByRole("button", { name: "이 조건으로 순위 보기" }));
    await waitFor(() => expect(cardNames()[0]).toHaveTextContent(/커피|아일랜드/));
  });

  it("게스트 결과에는 순위 다시 보기가 없다", async () => {
    renderApp(0);
    search("오사카");
    await screen.findByRole("complementary", { name: "결과 목록" });
    expect(screen.queryByText("조건 바꿔 순위 다시 보기")).toBeNull();
  });
});
