#!/usr/bin/env bash
# 결정 0013: 장소 태그·스타일 확장 배포. AWS CloudShell(서울)에서 실행한다.
#   1) CloudShell에 새 backend.zip, 이 파일, analyze.asl.json을 올린다
#      (올리기 전에 rm -f backend.zip m9_tags.sh analyze.asl.json)
#   2) bash m9_tags.sh
# 하는 일: Lambda 10개에 새 코드 + ANALYSIS_VERSION=v5-tags, OBSERVATION_VERSION=v4-seg190, THEME_SEARCHES=5(관심사 5개 모두 테마 검색).
#   분석 버전이 바뀌어 영상마다 Bedrock 해석을 다시 하지만, Gemini 관찰은 v4 결과를 재사용한다.

P=sgu-clicktotrip
export AWS_DEFAULT_REGION=ap-northeast-2
ZIP=${ZIP:-backend.zip}
[ -f "$ZIP" ] || { echo "$ZIP이 없습니다." >&2; exit 1; }
fail=0

with_env() {  # 함수 환경 변수에 KEY=VALUE를 더한 JSON(기존 값 유지)
  aws lambda get-function-configuration --function-name "$1" --query Environment --output json |
    python3 -c "import json,sys;e=json.load(sys.stdin) or {};v=e.setdefault('Variables',{});v.update(dict(a.split('=',1) for a in sys.argv[1:]));print(json.dumps({'Variables':v}))" "${@:2}"
}

echo "── Lambda 10개: 새 코드 + 분석 버전"
for f in collect claim observe interpret match aggregate cleanup api-public api-jobs api-me; do
  fn=$P-$f
  if aws lambda update-function-code --function-name "$fn" --zip-file "fileb://$ZIP" --query CodeSize --output text >/dev/null &&
     aws lambda wait function-updated-v2 --function-name "$fn" &&
     aws lambda update-function-configuration --function-name "$fn" \
       --environment "$(with_env "$fn" ANALYSIS_VERSION=v5-tags OBSERVATION_VERSION=v4-seg190 THEME_SEARCHES=5 GEMINI_RPM=7)" \
       --query LastUpdateStatus --output text >/dev/null &&
     aws lambda wait function-updated-v2 --function-name "$fn"; then
    echo "  ✓ $fn"
  else
    echo "  ✗ $fn"; fail=$((fail+1))
  fi
done
echo "── 상태 머신: 영상 2개 동시 분석(MaxConcurrency 2, Lambda당 모델별 분당 7회)"
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
if [ -f analyze.asl.json ]; then
  sed "s/\${account}/$ACCOUNT/g" analyze.asl.json > /tmp/asl.json
  aws stepfunctions update-state-machine \
    --state-machine-arn "arn:aws:states:ap-northeast-2:$ACCOUNT:stateMachine:$P-analyze" \
    --definition file:///tmp/asl.json >/dev/null && echo "  ✓ $P-analyze" || { echo "  ✗ 상태 머신"; fail=$((fail+1)); }
else
  echo "  · analyze.asl.json이 없어 건너뜀(같이 올리면 갱신)"
fi
echo "완료: 실패 $fail"
