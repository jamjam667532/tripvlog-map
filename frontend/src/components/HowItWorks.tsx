// 첫 화면의 "이렇게 찾아요" 3단계. 지어낸 내용 없이 시연 데이터(실제 공개 영상·실제 관찰 문장)를 예시로 쓴다.
import type { ReactNode } from "react";

import { formatChannelSample, formatVideoPosition, thumbnailUrl } from "../format";
import { DEMO_VIDEOS } from "../mock/osakaDemo";

// 예시 근거: 오사카 시연 데이터의 실제 관찰 원문(mock/osakaDemo.ts 카미나리 스시)
const EXAMPLE = { videoId: "ec6YBcndc4w", startSec: 150, text: "참치 기름기 차원이 달라 .." };

// 카드 위쪽은 보여 주는 칸(사진 자리), 아래는 제목·설명. 순서는 왼쪽→오른쪽 배치로만 읽히게 한다
function Step({ title, body, children }: { title: string; body: string; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-3">
      <div className="flex aspect-[4/3] items-center justify-center rounded-2xl bg-paper px-6" aria-hidden="true">
        {children}
      </div>
      <div className="flex flex-col gap-1 px-0.5">
        <p className="text-[15px] font-semibold text-ink">{title}</p>
        <p className="text-sm leading-relaxed text-stone-600">{body}</p>
      </div>
    </li>
  );
}

export default function HowItWorks() {
  return (
    <section aria-labelledby="how" className="flex w-full flex-col gap-5">
      <h2 id="how" className="text-[22px] font-bold tracking-[-0.02em] text-ink">
        이렇게 찾아요
      </h2>
      <ol className="grid grid-cols-1 gap-6 sm:grid-cols-3">
        <Step title="브이로그 5편 고르기" body="같은 채널은 한 편만. 서로 다른 채널의 한국어 여행 브이로그를 골라요.">
          <span className="flex">
            {DEMO_VIDEOS.slice(0, 5).map((v, i) => (
              <img
                key={v.videoId}
                src={thumbnailUrl(v.videoId)}
                alt=""
                loading="lazy"
                className={`aspect-video w-[76px] rounded-lg bg-stone-200 object-cover shadow-md ring-2 ring-white ${i ? "-ml-6" : ""}`}
              />
            ))}
          </span>
        </Step>

        <Step title="영상 속 말·자막 기록" body="AI는 들린 말과 화면 글자를 재생 위치와 함께 원문 그대로 적기만 해요.">
          <span className="flex flex-col gap-1 rounded-2xl bg-white px-4 py-3 shadow-md">
            <span className="text-[17px] font-semibold text-ink">“{EXAMPLE.text}”</span>
            <span className="flex items-center gap-1.5 text-[13px] text-stone-600">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              {formatVideoPosition(EXAMPLE.startSec)}
            </span>
          </span>
        </Step>

        <Step title="여러 채널이 들른 곳만 지도에" body="지점이 하나로 확인된 곳만 핀을 찍고, 몇 개 채널이 갔는지 함께 보여 줘요.">
          <span className="flex items-center gap-3 rounded-2xl bg-white py-3 pr-5 pl-3 shadow-md">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-ink text-sm font-bold text-white">1</span>
            <span className="flex flex-col gap-0.5">
              <span className="font-semibold text-ink">글리코 사인</span>
              <span className="text-sm font-semibold text-stone-700">{formatChannelSample(4, 5)}</span>
            </span>
          </span>
        </Step>
      </ol>
    </section>
  );
}
