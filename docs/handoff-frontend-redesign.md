# 프론트 개편 인수인계 (2026-12-01)

받는 쪽: 프론트 개편을 맡을 Claude Code 세션. 백엔드는 배포되어 동작 중이고, 이 작업에서는 **`frontend/`만 고친다.**
백엔드가 주지 않는 값이 필요하면 지어내지 말고 "백엔드에 필요한 것"(아래 7절)에 적어 사람에게 넘긴다.

먼저 읽을 것: 루트 `CLAUDE.md`(확정 결정·하지 말 것), `AGENTS.md`(브랜치 규칙), 이 문서.

## 1. 시작 위치

- 브랜치: **`feature/youtube-taste`** (로컬이 원격보다 앞서 있음. 같은 컴퓨터면 로컬 브랜치를 그대로 쓴다).
  새 작업은 여기서 `feature/frontend-redesign`을 따서 한다.
- 스택: React 19 + Vite + TypeScript, Tailwind v4, TanStack Query v5, `@vis.gl/react-google-maps`. 프레임워크는 바꾸지 않는다.
- 명령(`frontend/`에서): `npm ci`, `npm run dev`(localhost:5173), `npx tsc`, `npx eslint .`, `npx vitest run`, `npm run build`.
- **시연 모드:** `VITE_API_BASE`가 없으면 `src/mock/mockApi.ts`(가짜 API, 오사카 데모), `VITE_GOOGLE_CLIENT_ID`가 없으면 가짜 로그인.
  개편은 시연 모드로 개발하고, 실제 API로 한 번 확인한다.
- 실제 API로 띄우기: `VITE_API_BASE=https://dp4nohrcak.execute-api.ap-northeast-2.amazonaws.com VITE_GOOGLE_CLIENT_ID=1093196926075-918nuiptie53fgdookiqhmn9q1vps879.apps.googleusercontent.com npm run dev`
  (CORS와 Google 승인 원본에 `http://localhost:5173`이 등록되어 있다). 지도 키는 `frontend/.env.local`의 `VITE_GOOGLE_MAPS_API_KEY`(값을 출력·커밋하지 않는다).

## 2. 지금 프론트 구조

| 파일 | 역할 | 개편 때 |
| --- | --- | --- |
| `src/api.ts` | 모든 HTTP 호출. `Api` 인터페이스(실제/가짜 공통) | **계약 그대로 유지.** 화면만 바꾼다 |
| `src/types.ts` | 백엔드 스키마와 같은 TS 타입 | 백엔드와 맞춰 둔 것. 필드 이름 바꾸지 않는다 |
| `src/googleAuth.ts`, `src/useAuth.ts` | GIS 로그인(코드 클라이언트 popup), ID 토큰 보관·갱신 | 로직 유지. 버튼 모양만 바꿔도 된다 |
| `src/session.ts` | 진행 중 작업을 sessionStorage에 | 유지 |
| `src/queryKeys.ts` | `["me", sub]`, `["youtubeImport", sub]` | 유지 |
| `src/App.tsx` | 화면 전환(검색 → 진행 → 결과), 로그인 흐름 | 재구성 대상 |
| `src/components/JobForm.tsx` | 목적지·스타일 11개·동행 | 재디자인 |
| `src/components/JobProgress.tsx` | 진행 화면 | 재디자인 |
| `src/components/ResultView.tsx`, `PlaceCard.tsx`, `MapPanel.tsx` | 결과 목록·카드·지도 | **주 개편 대상** |
| `src/components/TastePanel.tsx` | "이렇게 분석했어요"(관심사·끄기·연결 해제) | 재디자인 |
| `src/liveResult.ts`, `src/format.ts` | 진행 중 결과 병합, 표시 문구 | 규칙은 유지(테스트 있음) |

## 3. 백엔드 구조 (화면이 알아야 할 만큼)

```
브라우저 ── API Gateway(HTTP API) ──┬ /public/*            → Lambda api-public (게스트, 인증 없음)
                                    ├ /public/auth/google  → Lambda api-me (로그인 시작, 인증 없음)
                                    ├ /jobs, /jobs/*       → Lambda api-jobs (Google ID 토큰 JWT 필수)
                                    └ /me/*                → Lambda api-me   (Google ID 토큰 JWT 필수)
작업 접수 → Step Functions: collect(영상 고르기) → 영상마다 claim → observe(Gemini) → interpret(Bedrock) → match(Places)
          → aggregate(규칙으로 집계·순위) → 결과 JSON(S3). 진행 중에는 끝난 영상만으로 중간 결과를 만든다.
```

- 처음 보는 도시는 Gemini가 영상을 새로 봐서 **수 분** 걸린다. 분석된 영상은 재사용되어 빠르다. 진행 화면이 이 시간을 버텨야 한다.
- AI는 관찰·해석만 하고, 순위·집계는 규칙 코드가 한다. 화면은 받은 값을 **그대로 보여 주고 추측해서 채우지 않는다.**

## 4. API 계약

모든 응답은 camelCase JSON. **null 필드는 빠진 채로 온다**(서버 `exclude_none`) → 선택 필드는 없을 수 있다고 가정.
오류 본문: `{"error": {"code": "...", "message": "..."}, "jobId"?: "..."}`. 단, JWT 거절(401)과 스로틀(429)은 API Gateway가
`{"message": "Unauthorized" | "Too Many Requests"}`로 준다(`api.ts`의 `parseError`가 처리).

### 4.1 게스트
| 요청 | 성공 | 주요 오류 |
| --- | --- | --- |
| `POST /public/jobs` `{requestId(uuid4), destination(1~50자), styles(≤3), companion\|null}` | **202** `{jobId, guestAccessToken, status:"QUEUED"}` | 400 INVALID_REQUEST, 409 DUPLICATE_REQUEST, 429, 503 START_FAILED |
| `GET /public/jobs/{jobId}` 헤더 `X-Guest-Access-Token` | 200 `GetJobResponse` | 404 NOT_FOUND(토큰 불일치도 404) |

### 4.2 로그인 (결정 0012: Google 창 한 번에 로그인 + 유튜브 분석)
| 요청 | 성공 | 주요 오류 |
| --- | --- | --- |
| `POST /public/auth/google` `{code, reimport?}` — GIS 코드 클라이언트가 준 일회용 코드 | 200 `{idToken, me: MeResponse, imported?: YoutubeImportResponse, youtubeError?}` | 401 INVALID_CODE, 501 LOGIN_NOT_CONFIGURED |
| `POST /jobs` (본문은 게스트와 같음) 헤더 `Authorization: Bearer <idToken>` | 202 `{jobId, status}` (guestAccessToken 없음) | 401, 400, 409, 503 |
| `GET /jobs/{jobId}` | 200 `GetJobResponse` | 404(남의 작업도 404) |
| `POST /jobs/{jobId}/rerank` `{styles, companion}` | 200 `GetJobResponse`(순위만 다시, 저장 안 함, AI 호출 없음) | 409 NOT_FINISHED |
| `GET /me/preferences` | 200 `MeResponse` | 401 |
| `PATCH /me/preferences` — **전체 `UserPreferences`를 보낸다**(부분 수정 아님) | 200 `MeResponse` | 400 UNKNOWN_CHANNEL |
| `DELETE /me/youtube/connection` | 200 `MeResponse` | |

- `youtubeError`(로그인은 성공, 유튜브 단계만 실패): `YOUTUBE_NOT_GRANTED`(동의 창에서 YouTube 체크 해제), `YOUTUBE_API_DISABLED`,
  `YOUTUBE_NO_CHANNEL`, `YOUTUBE_TOKEN_REJECTED`. 문구는 `TastePanel.tsx`의 `youtubeErrorMessage`.
- 유튜브 분석은 `/public/auth/google` 안에서 끝난다(최대 ~30초). 연결이 25일 안이면 분석을 건너뛴다. "다시 분석"은 `reimport: true`.
- ID 토큰은 1시간. `useAuth`가 만료 5분 전 GIS로 조용히 갱신, 401이면 토큰을 버린다. **`/me/youtube/import`는 쓰지 않는다**(예전 경로).
- 코드 클라이언트 팝업은 **클릭 핸들러 안에서 바로** 열어야 한다(비동기 뒤에 열면 브라우저가 막는다).

### 4.3 `GetJobResponse` (2초마다 폴링, 종료 상태면 멈춤)
```jsonc
{
  "jobId": "uuid", "status": "QUEUED|RUNNING|SUCCEEDED|PARTIAL|FAILED",
  "progress": {"total": 5, "analyzed": 3, "failed": 0},
  "videos": [{"videoId": "abc", "state": "PENDING|ANALYZING|DONE|FAILED|SKIPPED",
              "title"?: "오사카 3박4일", "channelTitle"?: "여행하는 건축가"}],   // 제목·채널 이름은 캐시가 있을 때만
  "result": JobResult,            // 없을 수 있음
  "resultStage": "PARTIAL_LIVE|FINAL"   // 진행 중 중간 결과 / 최종
}
```
**주의:** 실제 백엔드의 `videos[]`에는 `videoId`, `state`와 (2026-12-01부터) `title`, `channelTitle`이 있다. 제목·채널 이름은
YouTube 캐시(25일)에서 붙이므로 **없을 수 있다**. `types.ts`의 `segments`, `previewNames`, `quality`와 장소의 `pendingEnrichment`,
`revision`은 **가짜 API에만 있는 제안 필드**다. 실제 화면은 이것들이 없어도 동작해야 한다.
근거(`evidence[].videoId`)의 채널 이름은 `videos[]`에서 같은 `videoId`를 찾아 `channelTitle`을 쓴다.
썸네일은 `https://i.ytimg.com/vi/{videoId}/mqdefault.jpg`로 만든다.

### 4.4 `JobResult`와 장소
```jsonc
{
  "jobId": "...", "destination": "교토", "analyzedChannels": 5, "failedVideos": 0,
  "places": [{
    "placeId": "ChIJ...", "name": "이치란 · 도톤보리",      // 영상 기반 표기(Google 이름 아님)
    "category": "RESTAURANT|CAFE|ATTRACTION|OTHER",
    "lat": 34.6, "lng": 135.5,                              // 지도 표시용(저장 금지)
    "areaGroup": "도톤보리",                                // 2 km 격자 묶음. 영상 표기의 동네 이름, 없으면 "지역 N"
    "rank": 1, "matchStatus": "CONFIRMED",
    "channels": {"visited": 2, "denominator": 5},           // "분석 성공 5개 채널 중 2개 방문"
    "ratings": {"taste": {"positive":1,"negative":0,"mixed":0}, "price": {...}, "wait": {...}, "service": {...}},  // 있는 항목만
    "timeEvidence": [{"kind":"SCENE|STATED_TIME|WAIT_EXPERIENCE|CREATOR_TIP","situation":"OPENING|MORNING|LUNCH_PEAK|AFTERNOON|EVENING|NIGHT|SUNSET|DAY|OTHER","channels":1,"recommend":false}],
    "evidence": [{"channelId":"UC..","videoId":"abc","startSec":858,"text":"영상 속 말·자막 원문"}],
    "themes": ["건축", "구독 채널"],                         // 로그인 작업만: 이 장소를 찾게 한 관심사. "구독 채널" = 구독 여행 채널 영상
    "tags": ["야경", "시장·길거리", "커플"]                  // 영상 근거로 붙은 장소 태그(결정 0013). 없을 수 있음
  }],
  "unconfirmed": [{"names": ["스시로"], "reason": "MULTIPLE_BRANCHES"}]   // 지점을 못 정한 후보(지도에 없음)
}
```
- 장소 태그 값: `시장·길거리 쇼핑 디저트 술집·바 자연·공원 체험 야경` + 동행 `혼자 커플 친구 가족`.
- 스타일 11개(`types.ts STYLES`): `맛집 카페·포토스팟 관광·역사 쇼핑 가성비 시장·길거리 디저트 술집·바 자연·공원 체험 야경`, 최대 3개.
- 목적지에서 50 km 넘는 장소는 서버가 이미 뺐다.

### 4.5 `MeResponse`
```jsonc
{
  "preferences": {"styles": [], "companion": null, "referenceChannelIds": [], "hiddenInterests": ["애니"]},
  "youtubeLinked": true, "youtubeExpired": false,          // 25일 지나면 expired → "다시 연결" 안내
  "syncedAt": "...", "resyncDueAt": "...",
  "travelChannelIds": ["UC.."],                             // 구독 여행 채널(ID만)
  "styleProfileCandidate": {"맛집": 0.25, "가성비": 0.5},
  "interests": [{"label":"건축","weight":0.17,"searchTerms":["건축 투어"],"evidenceTitles":[],"hidden":false}]
}
```
`evidenceTitles`(근거 채널·영상 제목)는 **분석 직후 응답(`imported.interests`)에만** 있다. 서버가 제목을 저장하지 않기 때문이다.
그래서 `TastePanel`은 `["youtubeImport", sub]` 캐시의 값을 우선 보여 준다. 제목에 해시태그가 많으니 화면에서 `#태그`를 지우고 한 줄로 자른다.

## 5. 지켜야 할 것 (CLAUDE.md 요약 — 화면 관점)

- **일정·동선·경로·방문 순서·기간 입력 UI를 만들지 않는다.** 대신 "방문 시간대 근거"를 보여 준다.
- 영상 재생 위치(`startSec`, "영상 14:18 지점")와 실제 방문 시각을 섞어 쓰지 않는다.
- 조회수·좋아요·구독자 수를 보여 주거나 순위 근거로 쓰지 않는다.
- 근거가 없으면 "평가 없음", "시간 정보 없음"처럼 **없다고** 보여 준다. 추측 문구 금지.
- 표본 수를 함께 보여 준다("분석 성공 5개 채널 중 2개 방문"). 퍼센트·별점으로 바꾸지 않는다.
- 유튜브 연결 화면에 "구독 채널·좋아요 영상의 제목·설명을 학교 AI 게이트웨이로 보낸다" 안내를 유지한다(결정 0011).
- 토큰·좌표를 콘솔에 찍지 않는다. ID 토큰 외의 Google 토큰을 브라우저에 두지 않는다.

## 6. 개편 목표 (사람과 합의한 방향)

| 지금 | 바꾸면 |
| --- | --- |
| 지도 옆 좁은 목록, 위에 필터 3줄 | 지도가 화면 대부분, 접을 수 있는 결과 패널(모바일은 아래 시트) |
| 식당/카페/관광지 탭 + "지역 1~13" 버튼 | 칩 한 줄: 종류(식당·카페·관광) + 태그(#야경 …). "지역 N" 버튼은 없앤다 |
| 카드에 정보가 다 펼쳐짐 | 카드는 이름·종류·방문 채널 수·태그·관심사, 누르면 근거 영상·평가·시간대 |
| "채널 A·채널 D" | `videos[].channelTitle`로 실제 채널 이름(없으면 썸네일·“영상 N”) |
| 첫 화면이 세로로 김(취향 패널 + 폼) | 큰 검색창 하나, 스타일·동행은 접히는 "세부 조건", 취향은 별도 "내 취향" 화면 |
| 관심사 근거에 해시태그 긴 제목 | 해시태그 제거, 한 줄 말줄임 |

- 진행 화면: 처음 보는 도시는 몇 분 걸린다는 안내, 중간 결과(`PARTIAL_LIVE`)는 장소가 생기면 바로 지도에.
- 로그인 사용자는 결과 화면에서 스타일·동행을 바꾸면 `POST /jobs/{id}/rerank`로 순위만 다시 받을 수 있다(지금 화면에 없음).
- 시안을 먼저 사람에게 보여 주고 확인받은 뒤 코드를 바꾼다.

## 7. 백엔드에 없는 것 (지어내지 말 것)

| 필요 | 지금 | 화면에서 할 일 |
| --- | --- | --- |
| 채널 이름, 영상 제목 | **진행 응답 `videos[]`에 있음**(2026-12-01). 결과 JSON에는 없음 | `videos[]`에서 `videoId`로 찾아 쓴다. 없으면 “영상 N” |
| 지역 이름 | `areaGroup`은 영상 표기의 동네 이름(예: 도톤보리), 표기가 없으면 "지역 N"(2026-12-01) | 이름 있는 지역만 필터로 보여 주거나 지도 확대로 대체 |
| 장소 사진 | 없음(Google 응답 저장 금지) | **결정 0014(2026-12-02, `feature/frontend-redesign`)로 바뀜:** 프론트가 브라우저에서 Places API(New)로 첫 사진 1장을 카드가 보일 때 조회, 저장 없음, 촬영자 표시. **지도 전용 키**(웹사이트 제한)에 Places API (New) 허용이 필요하다(아래) |
| 주소·영업시간 | 없음(Google 응답 저장 금지) | 넣지 않는다. 지도 마커 클릭 시 Google 지도 링크(`https://www.google.com/maps/place/?q=place_id:{placeId}`)는 가능 |

**키 (2026-12-02 분리):** 화면 키 `VITE_GOOGLE_MAPS_API_KEY`는 서버 키와 **다른 지도 전용 키**다(웹사이트 제한: CloudFront 주소·localhost:5173). 허용 API는 Maps JavaScript API, 결정 0014 사진을 쓰려면 Places API (New)도 이 키에 허용해야 한다(사람이 콘솔에서). 서버 키(YouTube·Places)는 화면에 쓰지 않는다.

백엔드 변경이 필요하면 `docs/memo-frontend-needs.md`에 적고 사람에게 알린다(백엔드 세션이 처리).

## 8. 테스트·배포

- 기존 테스트(`App.test.tsx`, `ResultView.test.tsx`, `mockApi.test.ts`, `format.test.ts`, `liveResult.test.ts`, `googleAuth.test.ts`)는
  화면 문구가 바뀌면 같이 고친다. 계약·규칙 테스트(`mockApi`, `format`, `liveResult`)는 의미를 유지한다.
- 배포(사람이 한다): `VITE_API_BASE=… VITE_GOOGLE_CLIENT_ID=… npm run build` → `frontend/dist` **안의 내용**을 S3 `sgu-clicktotrip-web`에
  업로드 → CloudFront에서 `/index.html` 무효화. 사용자 브라우저는 Cmd+Shift+R.
- 커밋은 Conventional Commits, 끝에 `Co-Authored-By` 줄. push·PR은 사람이 요청할 때만.
