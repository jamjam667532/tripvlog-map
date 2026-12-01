// 첫 화면의 "이렇게 찾아요" 3단계. 지어낸 내용 없이 시연 데이터(실제 공개 영상·실제 관찰 문장)를 예시로 쓴다.
import type { ReactNode } from "react";

import { formatChannelSample, formatVideoPosition, thumbnailUrl } from "../format";
import { DEMO_VIDEOS } from "../mock/osakaDemo";

// 예시 근거: 오사카 시연 데이터의 실제 관찰 원문(mock/osakaDemo.ts 카미나리 스시)
const EXAMPLE = { videoId: "ec6YBcndc4w", startSec: 150, text: "참치 기름기 차원이 달라 .." };

function Step({ n, title, body, children }: { n: string; title: string; body: string; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-3">
      <div className="flex h-24 items-center" aria-hidden="true">
        {children}
      </div>
      <p className="text-[15px] font-semibold text-ink">
        <span className="mr-2 text-accent-strong tabular-nums">{n}</span>
        {title}
      </p>
      <p className="text-sm leading-relaxed text-stone-700">{body}</p>
    </li>
  );
}

export default function HowItWorks() {
  return (
    <section aria-labelledby="how" className="flex w-full flex-col gap-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="how" className="text-[15px] font-bold text-ink">
          이렇게 찾아요
        </h2>
        <span className="text-xs text-stone-600">예시 · 오사카 시연 데이터</span>
      </div>
      <ol className="grid grid-cols-1 gap-8 sm:grid-cols-3">
        <Step n="01" title="브이로그 5편 고르기" body="같은 채널은 한 편만. 서로 다른 채널의 한국어 여행 브이로그를 골라요.">
          <span className="flex">
            {DEMO_VIDEOS.slice(0, 5).map((v, i) => (
              <img
                key={v.videoId}
                src={thumbnailUrl(v.videoId)}
                alt=""
                loading="lazy"
                className={`aspect-video w-[72px] rounded-sm bg-stone-200 object-cover ring-2 ring-white ${i ? "-ml-5" : ""}`}
              />
            ))}
          </span>
        </Step>

        <Step n="02" title="영상 속 말·자막 기록" body="AI는 들린 말과 화면 글자를 재생 위치와 함께 원문 그대로 적기만 해요.">
          <span className="flex flex-col gap-1 border-l-2 border-ink pl-3.5">
            <span className="text-[17px] font-semibold text-ink">“{EXAMPLE.text}”</span>
            <span className="text-[13px] text-stone-600">{formatVideoPosition(EXAMPLE.startSec)}</span>
          </span>
        </Step>

        <Step n="03" title="여러 채널이 들른 곳만 지도에" body="지점이 하나로 확인된 곳만 핀을 찍고, 몇 개 채널이 갔는지 함께 보여 줘요.">
          <span className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-md bg-accent text-sm font-bold text-white">1</span>
            <span className="flex flex-col gap-0.5">
              <span className="font-semibold text-ink">글리코 사인</span>
              <span className="text-sm font-bold text-accent-strong">{formatChannelSample(4, 5)}</span>
            </span>
          </span>
        </Step>
      </ol>
    </section>
  );
}
