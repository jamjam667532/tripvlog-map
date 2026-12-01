// 첫 화면의 "어떻게 찾나요" 3단계. 지어낸 내용 없이 시연 데이터(실제 공개 영상·실제 관찰 문장)를 예시로 쓴다.
import type { ReactNode } from "react";

import { formatVideoPosition, thumbnailUrl } from "../format";
import { DEMO_VIDEOS } from "../mock/osakaDemo";

// 예시 근거: 오사카 시연 데이터의 실제 관찰 원문(mock/osakaDemo.ts 카미나리 스시)
const EXAMPLE = { videoId: "ec6YBcndc4w", startSec: 150, text: "참치 기름기 차원이 달라 .." };

function Step({ n, title, body, children }: { n: number; title: string; body: string; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-3">
      <div className="flex h-36 items-center justify-center overflow-hidden rounded-2xl bg-ink">{children}</div>
      <div className="flex flex-col gap-1 px-1">
        <p className="text-sm font-bold text-ink">
          <span className="mr-1.5 text-accent-strong">{n}</span>
          {title}
        </p>
        <p className="text-sm leading-relaxed text-stone-700">{body}</p>
      </div>
    </li>
  );
}

export default function HowItWorks() {
  return (
    <section aria-labelledby="how" className="flex w-full max-w-4xl flex-col gap-4">
      <div className="flex items-baseline justify-between gap-3 px-1">
        <h2 id="how" className="text-base font-bold text-ink">
          이렇게 찾아요
        </h2>
        <span className="text-xs text-stone-600">예시 · 오사카 시연 데이터</span>
      </div>
      <ol className="grid grid-cols-1 gap-6 sm:grid-cols-3">
        <Step n={1} title="브이로그 5편 고르기" body="같은 채널은 한 편만. 서로 다른 채널의 한국어 여행 브이로그를 골라요.">
          <div className="flex max-w-[240px] flex-wrap justify-center gap-1.5 p-4" aria-hidden="true">
            {DEMO_VIDEOS.slice(0, 5).map((v) => (
              <img key={v.videoId} src={thumbnailUrl(v.videoId)} alt="" loading="lazy" className="aspect-video w-[72px] rounded-md bg-ink-soft object-cover" />
            ))}
          </div>
        </Step>

        <Step n={2} title="영상 속 말·자막 기록" body="AI는 들린 말과 화면 글자를 재생 위치와 함께 원문 그대로 적기만 해요.">
          <figure className="flex w-full items-center gap-3 px-4">
            <span className="relative shrink-0" aria-hidden="true">
              <img src={thumbnailUrl(EXAMPLE.videoId)} alt="" loading="lazy" className="aspect-video w-24 rounded-md bg-ink-soft object-cover" />
              <span className="absolute right-1 bottom-1 rounded bg-black/75 px-1 text-[10px] font-semibold text-white">2:30</span>
            </span>
            <blockquote className="flex flex-col gap-1">
              <p className="text-sm leading-snug font-semibold text-white">“{EXAMPLE.text}”</p>
              <figcaption className="text-xs text-ink-mute">{formatVideoPosition(EXAMPLE.startSec)}</figcaption>
            </blockquote>
          </figure>
        </Step>

        <Step n={3} title="여러 채널이 들른 곳만 지도에" body="지점이 하나로 확인된 곳만 핀을 찍고, 몇 개 채널이 갔는지 함께 보여 줘요.">
          <div className="relative h-full w-full" aria-hidden="true">
            <svg viewBox="0 0 240 144" className="absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid slice">
              <path d="M0 96 C 60 80, 120 110, 240 88" strokeWidth="14" fill="none" opacity="0.55" className="stroke-fresh" />
              <path d="M40 0 L 70 144 M 0 50 L 240 40 M 170 0 L 150 144" strokeWidth="5" className="stroke-ink-soft" />
            </svg>
            <span className="absolute top-[38%] left-[42%] flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-accent text-sm font-bold text-white">
              1
            </span>
            <span className="absolute top-[22%] left-[66%] flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-white/90 text-xs font-bold text-ink">
              2
            </span>
            <span className="absolute top-[62%] left-[22%] flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-white/90 text-xs font-bold text-ink">
              3
            </span>
            <span className="absolute right-3 bottom-3 rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-accent-strong">
              5개 채널 중 4개 방문
            </span>
          </div>
        </Step>
      </ol>
    </section>
  );
}
