#!/usr/bin/env bash
# 한 줄 배포 (AWS CloudShell, 서울). GitHub 공개 저장소에서 코드를 받아 빌드하고 올린다.
#
#   bash deploy.sh                      # 백엔드 + 화면, 브랜치 main
#   bash deploy.sh backend              # Lambda 코드만
#   bash deploy.sh web                  # 화면만
#   BRANCH=feature/youtube-taste bash deploy.sh
#
# 처음 1번: 설정 버킷에 화면 빌드용 web.env를 올린다(지도 키). 내용 예:
#   VITE_GOOGLE_MAPS_API_KEY=...
# 키 값은 이 스크립트·로그에 나오지 않는다. API 주소·Client ID는 공개 값이라 아래 기본값에 둔다.
#
# 학교 계정이라 GitHub Actions에서 AWS로 바로 배포할 수 없다(Access Key·OIDC 역할 없음, 결정 0007).
set -euo pipefail

P=sgu-clicktotrip
export AWS_DEFAULT_REGION=ap-northeast-2
WHAT=${1:-all}
BRANCH=${BRANCH:-main}
REPO=${REPO:-https://github.com/jamjam667532/tripvlog-map.git}
API_BASE=${API_BASE:-https://dp4nohrcak.execute-api.ap-northeast-2.amazonaws.com}
CLIENT_ID=${CLIENT_ID:-1093196926075-918nuiptie53fgdookiqhmn9q1vps879.apps.googleusercontent.com}
WEB_DOMAIN=${WEB_DOMAIN:-d1iehbeyllkxs5.cloudfront.net}
SRC=${SRC:-$HOME/tripvlog-map}
FUNCTIONS="collect claim observe interpret match aggregate cleanup api-public api-jobs api-me"

case "$WHAT" in all | backend | web) ;; *) echo "사용법: bash deploy.sh [all|backend|web]" >&2; exit 2 ;; esac

echo "── 코드 받기 ($BRANCH)"
if [ -d "$SRC/.git" ]; then
  git -C "$SRC" fetch -q origin "$BRANCH"
  git -C "$SRC" checkout -q -B "$BRANCH" "origin/$BRANCH"
else
  git clone -q --branch "$BRANCH" "$REPO" "$SRC"
fi
cd "$SRC"
VERSION=$(git rev-parse --short HEAD)
echo "  $VERSION $(git log -1 --format=%s)"

deploy_backend() {
  echo "── Lambda zip 만들기"
  rm -rf /tmp/ctt-build && mkdir -p /tmp/ctt-build
  # Lambda는 Python 3.12(리눅스 x86_64). CloudShell 파이썬 버전과 상관없이 그 바이너리를 받는다
  python3 -m pip install -q --target /tmp/ctt-build --platform manylinux2014_x86_64 \
    --python-version 3.12 --implementation cp --only-binary=:all: pydantic google-genai
  cp -r backend/functions backend/shared /tmp/ctt-build/
  find /tmp/ctt-build -name "__pycache__" -prune -exec rm -rf {} +
  find /tmp/ctt-build -type d -name tests -prune -exec rm -rf {} +
  rm -f /tmp/backend.zip && (cd /tmp/ctt-build && zip -qr /tmp/backend.zip .)
  echo "  $(du -h /tmp/backend.zip | cut -f1)"

  echo "── Lambda 10개 갱신"
  local fail=0
  for f in $FUNCTIONS; do
    if aws lambda update-function-code --function-name "$P-$f" --zip-file fileb:///tmp/backend.zip \
      --query LastModified --output text >/dev/null; then
      echo "  ✓ $P-$f"
    else
      echo "  ✗ $P-$f"; fail=$((fail + 1))
    fi
  done

  echo "── 상태 머신 정의"
  local account
  account=$(aws sts get-caller-identity --query Account --output text)
  sed "s/\${account}/$account/g" infra/asl/analyze.asl.json >/tmp/asl.json
  aws stepfunctions update-state-machine \
    --state-machine-arn "arn:aws:states:ap-northeast-2:$account:stateMachine:$P-analyze" \
    --definition file:///tmp/asl.json >/dev/null && echo "  ✓ $P-analyze" || { echo "  ✗ $P-analyze"; fail=$((fail + 1)); }
  [ "$fail" -eq 0 ] || { echo "백엔드 실패 $fail개" >&2; return 1; }
}

ensure_node() {  # Vite는 Node 20.19+ 또는 22.12+. 낮으면 홈 폴더에 Node 22를 받아 둔다(한 번만)
  local major
  major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
  if [ "$major" -ge 22 ]; then return; fi
  local dir=$HOME/.node22
  if [ ! -x "$dir/bin/node" ]; then
    echo "  Node 22 설치(처음 1번)"
    local ver
    ver=$(curl -fsSL https://nodejs.org/dist/index.json | python3 -c "import json,sys;print(next(v['version'] for v in json.load(sys.stdin) if v['version'].startswith('v22.')))")
    mkdir -p "$dir" && curl -fsSL "https://nodejs.org/dist/$ver/node-$ver-linux-x64.tar.gz" | tar -xz -C "$dir" --strip-components=1
  fi
  export PATH=$dir/bin:$PATH
}

deploy_web() {
  echo "── 화면 빌드"
  ensure_node
  aws s3 cp --only-show-errors "s3://$P-config/web.env" frontend/.env.local \
    || { echo "  s3://$P-config/web.env가 없습니다(지도 키). 맨 위 설명을 보세요." >&2; return 1; }
  (cd frontend && npm ci --silent --no-audit --no-fund &&
    VITE_API_BASE=$API_BASE VITE_GOOGLE_CLIENT_ID=$CLIENT_ID npm run build --silent >/dev/null)
  rm -f frontend/.env.local  # 지도 키를 디스크에 남기지 않는다

  echo "── S3 올리기"
  # assets 파일 이름에 해시가 붙어 있어 오래 캐시해도 된다. index.html만 매번 새로 받게 한다
  aws s3 sync frontend/dist/assets "s3://$P-web/assets" --only-show-errors --cache-control "public,max-age=31536000,immutable"
  aws s3 cp frontend/dist/index.html "s3://$P-web/index.html" --only-show-errors --cache-control "no-cache"
  echo "  ✓ $(ls frontend/dist/assets | tr '\n' ' ')"

  echo "── CloudFront 무효화"
  local id
  id=$(aws cloudfront list-distributions --query "DistributionList.Items[?DomainName=='$WEB_DOMAIN'].Id | [0]" --output text)
  aws cloudfront create-invalidation --distribution-id "$id" --paths /index.html --query Invalidation.Id --output text >/dev/null \
    && echo "  ✓ /index.html (1~2분 뒤 반영)"
}

[ "$WHAT" = web ] || deploy_backend
[ "$WHAT" = backend ] || deploy_web
echo "완료: $VERSION ($BRANCH, $WHAT)"
