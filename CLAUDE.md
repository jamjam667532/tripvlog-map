# CLAUDE.md — tripvlog-map

이 파일은 Claude Code가 세션마다 가장 먼저 읽는 프로젝트 규칙이다. 처리 흐름 요약은 `docs/pipeline.md`(코드의 `[1]`, `[2-2]` 같은 단계 번호), 상세 명세는 `docs/implementation-spec.md`, 기획 배경은 `docs/기획서.md`, 결정 기록은 `docs/decisions/`에 있다. 규칙이 충돌하면 이 파일 → implementation-spec → 기획서 순서로 따른다.

## 프로젝트 한 줄 요약

목적지(해외 도시)를 입력하면 한국어 여행 브이로그를 자동으로 골라 Gemini로 관찰하고 Bedrock으로 해석해, 여러 채널에서 확인된 장소 방문·평가·방문 시간대 근거를 Google 지도에 보여주는 서버리스 웹 서비스. 2인 팀 졸업 프로젝트(AWS Bedrock 활용 필수).

## 확정된 결정 (되돌리지 말 것)

1. **동선은 있고 시간표는 없음(결정 0017).** 며칠·숙소를 받아 결과 장소를 동네별·날짜별 방문 순서로 묶는다. 순서는 규칙 코드가 Google Routes 실제 이동 시간으로 정하고, Bedrock은 날짜별 설명만 한다. 몇 시에 어디 가는지(시각표)는 만들지 않는다. 숙소·경로는 저장하지 않는다.
2. **로그인은 선택.** 비로그인은 `/public/*` 경로, 로그인은 Google ID 토큰 JWT(HTTP API JWT Authorizer)가 걸린 `/jobs`, `/me/*` 경로(M8). 1단계는 게스트만. 한 경로에서 "인증 선택"을 하지 않는다.
3. **Google OAuth 토큰 미저장.** "Google로 시작하기" 한 번에 받은 일회용 코드를 Lambda가 교환해 유튜브를 요청 중 1회 조회하고 버린다(결정 0012). refresh 토큰·KMS 보관 없음.
4. **스택은 서울(ap-northeast-2), Bedrock은 학교 LLM 게이트웨이**(OpenAI 호환, 모델 별칭 `bedrock-haiku` 등)로 호출한다. 모델 ID·별칭은 하드코딩하지 말고 설정값으로 둔다(결정 0007).
5. **영상은 내려받지 않는다.** Gemini에는 공개 YouTube URL만 넘긴다.
6. **Places 응답은 Bedrock에 넘기지 않는다.** 지점 매칭은 일반 코드(규칙)로 한다.
7. **첫 버전 범위:** 해외 도시 1곳, 요청당 서로 다른 채널 영상 최대 5개, 식당·카페·관광지.

## 기술 스택

- 프론트: React + Vite + TypeScript, Tailwind CSS, TanStack Query, `@vis.gl/react-google-maps`
- 백엔드: Python 3.12 Lambda(공통 zip 하나), Pydantic v2, boto3, google-genai
- 오케스트레이션: Step Functions Standard (Inline Map)
- 저장: DynamoDB 온디맨드 6개 테이블, S3(결과 JSON), 설정 버킷 `sgu-clicktotrip-config/keys.json`(서버 키)
- 인증: Google ID 토큰 + API Gateway HTTP API JWT Authorizer (Cognito 없음, M8)
- 인프라: 콘솔 수동 배포(`docs/setup-backend.md`, `docs/deploy-runbook.md`), 모든 리소스 이름 `sgu-clicktotrip-` 접두사, 역할은 `SafeRole-sgu-clicktotrip`만 / CI: GitHub Actions(테스트·zip 빌드) / 로컬: Docker Compose + DynamoDB Local
- 테스트: pytest, moto, Vitest

## 저장소 구조

```
frontend/                 React 앱
backend/functions/<name>/ Lambda 핸들러 (api_public, api_jobs, api_me, collect, observe, interpret, match, aggregate, cleanup)
backend/shared/           schemas/ (Pydantic), repos/ (DynamoDB·S3), clients/ (youtube, gemini, bedrock, places), rules/ (matching, aggregation, time_evidence, ranking)
backend/tests/            unit/, integration/, fixtures/
infra/                    config.py(설정값 목록), asl/(Step Functions 정의), deploy/(CloudShell 스크립트 초안, 보류)
experiments/              정답셋 라벨, 규칙 vs Bedrock 비교 스크립트, 결과
docs/                     기획서, implementation-spec, decisions/
```

## 코딩 규칙

- 모든 외부 입출력(API 요청·응답, AI 출력, DynamoDB 아이템)은 `backend/shared/schemas`의 Pydantic 모델로 검증한다. dict를 그대로 흘려보내지 않는다.
- 외부 API 호출은 `backend/shared/clients`에만 둔다. 핸들러는 clients·repos·rules를 조합만 한다.
- 비즈니스 규칙(매칭, 집계, 시간대, 순위)은 순수 함수로 `backend/shared/rules`에 두고 단위 테스트를 반드시 붙인다.
- AI가 결론을 내리게 하지 않는다. Gemini는 관찰만, Bedrock은 해석만, 확정·집계·순위는 규칙 코드가 한다.
- 근거가 없으면 `null` 또는 `UNKNOWN`으로 둔다. 추측으로 채우지 않는다. 이 원칙은 프롬프트와 코드 양쪽에 적용한다.
- 영상 재생 위치(`videoTimeRange`, 초)와 실제 방문 시각(`visitTimeEvidence.localClockTime`)을 섞지 않는다.
- 로그에 토큰, guestAccessToken 원문, Google Places 원문 응답, 좌표를 남기지 않는다.
- 요청 본문의 userId를 신뢰하지 않는다. 사용자는 JWT의 `sub`로만 결정한다.
- Step Functions 단계 사이에는 ID·상태·S3 키만 넘긴다(256 KiB 제한).
- 커밋은 Conventional Commits(`feat:`, `fix:`, `test:`, `docs:`, `refactor:`, `ci:`).

## 하지 말 것

- 시각표(몇 시에 어디)를 만들지 않는다. 숙소 위치·경로·영업시간을 저장하거나 로그에 남기지 않는다(결정 0017).
- 조회수·좋아요 수·구독자 수·업로드일을 장소 점수에 쓰지 않는다(검색 정렬에만 사용 가능).
- Google 응답의 이름·주소·카테고리를 DB에 저장하지 않는다(장소 ID와 25일 임시 좌표만).
- yt-dlp 등으로 영상을 내려받지 않는다.
- 쿠버네티스·젠킨스·EC2 상시 서버를 추가하지 않는다.
- 실제 유료 API(Gemini, Places, Bedrock)를 테스트에서 호출하지 않는다. fixture와 mock을 쓴다.

## 작업 방식

- 여러 에이전트·팀원이 함께 작업한다. 현재 상태, 브랜치·PR 규칙, 작업 분담은 `AGENTS.md`를 따른다.
- 마일스톤 순서는 `docs/implementation-spec.md`의 "구현 순서"를 따른다. 한 번에 한 마일스톤만 진행하고, 완료 조건(테스트 통과)을 확인한 뒤 다음으로 간다.
- 명세에 없는 결정이 필요하면 임의로 정하지 말고 `docs/decisions/`에 제안 파일을 만들고 사람에게 묻는다.
- 모델 ID, 리전, 한도 값처럼 콘솔에서 확인해야 하는 값은 `infra/config.py`와 환경 변수로 빼고 TODO로 표시한다.
- 명령: `make test` (pytest + vitest), `make lint` (ruff, mypy, eslint, tsc), `make local` (docker compose up).
