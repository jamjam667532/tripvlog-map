# CloudShell 배포 스크립트

## 반복 배포: `deploy.sh` (지금 쓰는 것)

CloudShell에서 한 줄로 GitHub 코드를 받아 Lambda 10개·상태 머신·화면(S3 + CloudFront 무효화)을 갱신한다.

```bash
curl -fsSLO https://raw.githubusercontent.com/jamjam667532/tripvlog-map/main/infra/deploy/deploy.sh
bash deploy.sh                 # 전부(main)
bash deploy.sh backend         # Lambda만
bash deploy.sh web             # 화면만
BRANCH=feature/x bash deploy.sh
```

- 처음 1번: 설정 버킷에 `web.env`(`VITE_GOOGLE_MAPS_API_KEY=...`)를 올린다. 스크립트가 빌드할 때만 내려받고 지운다.
- GitHub에 push된 코드만 배포된다. 로컬에서만 고친 것은 반영되지 않는다.
- 학교 계정은 Access Key·OIDC 역할이 없어 GitHub Actions에서 바로 배포할 수 없다(결정 0007). 담당자가 OIDC 역할을 허락하면 push 즉시 배포로 바꿀 수 있다.
- 새 Lambda·경로 생성은 하지 않는다(그건 `create_functions.sh`, `m8_setup.sh`).

## 예전 초안 (보류)


결정 0007-5. **지금은 쓰지 않는다.** 첫 배포는 사람이 콘솔에서 직접 한다(2026-10-25 팀 결정). 콘솔 작업이 익숙해진 뒤 반복 배포가 번거로우면 이 스크립트로 바꾼다.

- 실행해 본 적 없음(`bash -n` 문법 검사만).
- `create.sh`: 처음 1번 리소스 생성. `update.sh`: 코드 변경 반영. `build_zip.sh`: Lambda 공통 zip.
- 쓰기 전에 필요한 것: `infra/asl/analyze.asl.json`, `scripts/create_tables.py --region` 옵션, 학교 계정 권한 확인.
