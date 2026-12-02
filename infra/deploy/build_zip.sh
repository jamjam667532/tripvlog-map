#!/usr/bin/env bash
# Lambda 공통 zip 만들기(저장소 루트에서 실행, uv 필요): backend 코드 + 의존성(리눅스용 바이너리).
# 의존성은 uv.lock에 고정된 버전을 그대로 쓴다(CI 보안 검사와 배포본의 버전을 맞추기 위해).
set -euo pipefail
rm -rf build dist && mkdir -p build dist

# boto3·botocore·s3transfer는 Lambda 런타임에 기본으로 있어 넣지 않는다
uv export --frozen --no-default-groups --no-emit-project \
  --no-emit-package boto3 --no-emit-package botocore --no-emit-package s3transfer \
  -q -o dist/requirements.txt
uv pip install -q --target build --python-platform x86_64-manylinux2014 --python-version 3.12 \
  --only-binary :all: --no-deps --require-hashes -r dist/requirements.txt

cp -r backend/functions backend/shared build/
find build -name "__pycache__" -prune -exec rm -rf {} +
find build -type d -name tests -prune -exec rm -rf {} +   # 라이브러리 자체 테스트는 필요 없다

# 지금 배포된 zip이 어느 커밋인지 확인용(Lambda 콘솔에서 파일을 열어 보거나 zip을 받아 확인)
sha="${GITHUB_SHA:-$(git rev-parse HEAD)}"
dirty=""
if [ -z "${GITHUB_SHA:-}" ] && [ -n "$(git status --porcelain -- backend uv.lock)" ]; then
  dirty=" (uncommitted changes)"
fi
{
  echo "commit=${sha}${dirty}"
  echo "built_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  if [ -n "${GITHUB_RUN_ID:-}" ]; then echo "built_by=github-actions run ${GITHUB_RUN_ID}"; else echo "built_by=local"; fi
  echo "uv_lock_sha256=$(shasum -a 256 uv.lock | cut -d' ' -f1)"
} > build/BUILD_INFO
cp build/BUILD_INFO dist/BUILD_INFO

(cd build && zip -qr ../dist/backend.zip .)
ls -lh dist/backend.zip
cat dist/BUILD_INFO
