# 세트피스 평가 자료

이 폴더는 실제 영상의 평가 기준과 라벨을 관리하는 위치다
원본 영상은 별도 로컬 저장소에 두고 git에 추가하지 않는다
충북청주 대 수원 하이라이트 한 편으로 원시 신호 진단을 진행했다
원본과 진단 결과 및 개발용 라벨은 별도 로컬 경로에 보관하며 전체 영상의 정답 주석은 아직 없다
코너개발.json에는 원본 해시와 직접 확인한 오탐 3구간 및 같은 코너의 두 영상 구간만 기록한다
원본을 REPLAY_CORNER_VIDEO로 지정하면 Worker 테스트에서 이 다섯 구간을 다시 검증한다
본방과 리플레이의 동일 event_id는 평가용 주석이며 현재 파이프라인이 자동 연결한 결과가 아니다

## 수집 범위

킥오프와 코너킥 및 페널티킥과 스로인 및 골킥과 프리킥을 포함한다
일반 플레이와 리플레이 및 화면 전환도 포함한다
코너 근처 스로인과 빠른 프리킥 및 재개를 보여주지 않는 편집 구간을 어려운 사례로 포함한다

## 사건 기록 필드

- match_id 경기 단위 분할 식별자
- source_id 원본 식별자와 파일 해시
- event_id 원본과 리플레이를 연결하는 사건 식별자
- kind 재개 종류 또는 UNKNOWN
- start_ms와 end_ms 준비부터 재개 직후까지 원본 파일 구간
- restart_ms 실제 재개를 관찰한 시각 또는 null
- visible_ball 공 위치 관찰 가능 여부
- visible_restart 재개 동작 관찰 가능 여부
- camera_continuity 카메라 전환과 편집 여부
- replay 본방송과 리플레이 및 미확인 구분
- ambiguity 혼동되는 다른 재개와 미확인 사유

이 라벨은 개발 평가용이며 제품 사용자에게 요구하는 입력이 아니다
경기 단위로 개발과 검증 및 최종 평가를 나누고 같은 사건의 리플레이가 다른 분할에 들어가지 않게 한다
모델이 찾은 후보만 표기하지 말고 전체 평가 구간의 사건과 비사건을 함께 확인한다

## 보고 지표

세트피스별 정밀도와 재현율 및 UNKNOWN 비율을 함께 기록한다
재개 시점 오차와 사건 전후 구간 보존율도 측정한다
원시 신호의 측정 가능 비율과 오차를 기록해 사건 인식 오류의 원인을 추적한다
합성 영상과 실제 영상 결과를 같은 성능 수치에 합치지 않는다
## 잡기 사실 단위 방법 검증 계약

`holding-labels.schema.json`과 `holding-predictions.schema.json` 및 `replay_video.validation`은 정답 파일과 방법 예측 파일을 따로 받아 결합한다. 실제 잡기 라벨은 아직 없으며 기존 코너 자료를 잡기 정답으로 변환하지 않는다. 테스트의 합성 문자열과 상태 조합은 지표 계산 시험일 뿐 실영상 성능 자료가 아니다.

```sh
PYTHONPATH=apps/video-worker/src python3 -m replay_video.validation \
    /path/to/developer-labels.json /path/to/method-predictions.json
```

정답과 예측을 한 파일에 담던 `holding-validation-v1`은 폐지했다. 한 문서에 정답과 예측과 방법 판본이 함께 있으면 해시가 하나로 결합돼 점수 변화의 원인을 정답과 방법으로 나눌 수 없고 방법을 비교할 때마다 정답을 복제해야 해서 두 사본이 어긋날 수 있었다.

### 정답 파일

입력은 `schemaVersion: holding-labels-v2`와 `cases`만 갖는다. 인물 대응 근거 필드가 없는 `holding-labels-v1`과 필수 필드 누락 사례는 모두 거부한다. 정답은 방법과 무관하므로 `producer`와 예측 상태를 두지 않는다. 각 사례는 한 개의 불리언 명제를 평가하며 필수 필드는 다음과 같다.

- `id`: 자료 안에서 유일한 사례 ID
- `sourceSha256`, `matchId`, `eventId`: 원본 해시와 전역 경기·사건 ID. `matchId`는 대회·날짜·팀을 담지 않는 경기별 불투명 식별자이고 `eventId`는 `<matchId>-<일련번호>`처럼 전역 유일하게 발급하며 리플레이에도 본방과 동일한 `eventId`를 재사용한다
- `split`: `DEVELOPMENT` 또는 `EVALUATION`
- `actorId`, `targetId`: 서로 다른 행위자와 대상의 불투명 익명 ID. 실명 같은 개인 식별 정보(PII)를 넣지 않는다
- `startMs`, `endMs`: 원본 시간축의 비음수 정수 밀리초이며 끝은 시작보다 커야 한다
- `referenceTimeMs`: 원본 시간축의 비음수 정수 밀리초이며 `startMs <= referenceTimeMs <= endMs` 범위의 기준 프레임 시각
- `actorBox`, `targetBox`: 검토자가 모델 상자와 예측 없이 원시 프레임에 직접 그린 `[x1, y1, x2, y2]` 네 수치 배열(`x1 >= 0`, `y1 >= 0`, `x2 > x1`, `y2 > y1`). 모델 검출 상자로 미리 채우지 않는다
- `factKey`: `observations.actionObserved`, `observations.directionObserved`, `observations.bodyOrEquipmentContact`, `observations.gripMaintained`, `observations.pulling`, `observations.movementImpeded` 중 하나
- `expected`: `CONFIRMED`, `REFUTED`, `UNKNOWN` 중 하나
- `provenance`: `{origin: DEVELOPMENT_REVIEW, reviewer: 비어 있지 않은 익명 문자열, evidenceSha256: 소문자 SHA256}`. `reviewer`에도 개인 식별 정보(PII)를 넣지 않는다

`actorId`·`targetId`·`provenance.reviewer`의 개인 식별 정보(PII) 금지 제약은 실행 검사가 기계적으로 판별하지 않고(실행 검사는 비어 있지 않고 앞뒤 공백이 없는 문자열 형식만 확인) 작성·검토 절차에서 수동 확인한다.

### 인물 대응 검증 규칙

인물 대응은 두 겹으로 검사한다.

1. 정답 파일 내부 일관성(`replay_video.validation.answers`): 같은 `(sourceSha256, referenceTimeMs, personId)` 조합이 행위자(`actorId`/`actorBox`)와 대상(`targetId`/`targetBox`)을 가로질러 여러 차례 등장할 때 허용 오차(`1e-6`)를 넘는 서로 다른 상자가 들어 있으면 `conflicting person box`로 입력을 거부한다. 서로 다른 두 인물(`actorId != targetId`)이 잡기 동작 중 겹치는 상자를 갖는 것은 허용한다.
2. 상자-추적 대응과 비대칭 규칙(`replay_video.validation.iou`, `replay_video.validation.correspondence`): 기준 시각 `referenceTimeMs`에 관측된 인식 추적 상자들과 `actorBox`·`targetBox` 각각의 IoU를 계산해 임계값 `0.4`(라벨 확보 뒤 다시 정하는 개발 가정) 이상인 유일 최상 추적을 찾는다.
   - 대응하는 인식 추적이 없거나(`IoU < 0.4`), 최상 IoU 동률이거나, 행위자와 대상이 같은 추적에 겹치면 사례를 정답에서 제외하지 않고 기권(`ABSTAIN`, 사실 지표에서는 `UNKNOWN` 기권)으로 보존한다.
   - 반대로 유일한 `(actorTrack, targetTrack)` 대응이 결정됐는데 결합 대상(`bound` 또는 판례 입력의 `tracks`)이 다른 추적을 묶었으면 결합 상대 오류로 `person correspondence mismatch` 입력을 거부한다.
   - `referenceTimeMs`·`actorBox`·`targetBox`가 빠진 사례는 정답 계약 누락으로 입력을 거부한다.

### 예측 파일

입력은 `schemaVersion: holding-predictions-v1`과 `producer: {id, version}`과 `predictions`를 갖는다. 예측 계약은 인물 대응 상자 필드를 추가하지 않고 기존 결합 키 일곱 개와 `predicted` 하나만 유지한다. producer는 모든 예측을 생성한 단일 방법과 정확한 판본이다. `id`와 `matchId`와 `split`과 `provenance` 및 인물 대응 상자는 정답이 소유하므로 예측에 두지 않으며 두 파일이 같은 명제의 분할이나 경기 소속을 다르게 주장할 수 없다.

### 결합 규칙

두 파일을 `sourceSha256`·`eventId`·`actorId`·`targetId`·`startMs`·`endMs`·`factKey`로 결합한다. 정답에 없는 명제의 예측은 거부해 다른 정답 집합용 예측 파일을 잘못 결합하는 것을 막는다. 같은 명제를 두 번 예측해도 거부한다. 반대로 정답에 있는 명제의 예측이 없으면 거부하지 않고 `UNKNOWN` 기권으로 집계하며 `counts.missingPrediction`에 센다. 산출하지 않은 명제를 빼면 coverage와 recall이 부풀려지므로 기권으로 보존한다. 개발 분할 정답에 대한 예측은 허용하되 사실별 지표에는 넣지 않는다.

사실 키는 웹 승인 계층이 비교하는 전체 키 문자열이며 대응표를 두지 않는다. 소유자는 `apps/web/src/shared/incident.ts`의 관측 키 상수이고 `npm run check:facts`가 이 문서와 두 스키마 및 실행 검사의 일치를 확인한다. 측정한 사실 키와 승인에 쓰이는 키가 달라 다른 사실의 성능으로 승인되는 일을 막기 위한 것이며 측정 완료가 승인을 뜻하지는 않는다.

`observations.actionObserved`는 이 구간에 잡기 동작이 관찰됐다는 명제다. `observations.directionObserved`는 명시한 actor에서 target으로의 잡기 행위 방향이 맞다는 명제다. 나머지는 각각 신체·장비 접촉, 잡기 유지, 당김, 해당 행위로 인한 이동 방해의 명제다. 방향과 유형을 다중 클래스 정확도로 해석하지 않는다. 근거 해시와 검토자는 입력자의 개발 라벨 출처 주장으로 보존하며 도구는 실제 근거 파일이나 영상·접촉·인과관계·검토 권한을 검증하지 않는다.

중복 사례 ID와 잘못된 해시·시간·상자·상태·사실 키를 거부한다. 사례 ID가 달라도 결합 키가 모두 같은 명제는 중복으로 거부한다. 동일 원본 또는 동일 경기 또는 동일 사건이 개발과 평가에 걸치면 거부한다. 이 분리의 정확도는 입력된 전역 ID의 정확도에 의존한다. 평가 후보만 골라 만든 자료로 전체 영상의 탐지 재현율을 주장할 수 없으며 전체 평가 구간의 양성과 음성 및 미확인을 별도로 준비해야 한다.

두 JSON 스키마는 해시의 길이 64와 문자열 끝의 공백·개행 거부를 명시하며 정답 스키마는 네 비음수 수치 배열 상자(`$defs/box`)를 정의한다. Python 실행 검사는 시간에 정수 토큰만 허용하므로 JSON Schema가 수학적 정수로 인정하는 `0.0`도 거부한다. 시간 순서(`endMs > startMs`, `startMs <= referenceTimeMs <= endMs`)와 상자 양의 크기(`x2 > x1`, `y2 > y1`)와 인물 ID 차이 및 동일 인물의 상자 일관성·중복·분할 누수와 두 파일의 결합도 JSON 스키마만으로 검사하지 않고 실행 검사를 추가 적용한다.

### 원본 보관·식별자·분할 설계

- 원본 보관과 해시 전용 참조: 원본 영상 파일, 개발·평가 라벨 JSON, 기준 프레임 원시 근거 파일은 모두 저장소 밖 별도 로컬 경로에 보관하며 git에 추가하지 않는다. 저장소에는 스키마·계약 문서·검증 코드만 두고 파일명이 아닌 64자리 소문자 SHA-256 해시(`sourceSha256`, `evidenceSha256`)로만 연결한다.
- 하이라이트와 전체 경기의 분할 경계: 공개 하이라이트 편집본과 클립 단위 공개 연구 자료는 개발 분할(`DEVELOPMENT`) 보조로만 사용하고 평가 분할(`EVALUATION`)에서 제외한다. 평가 분할(`EVALUATION`)은 사용 권한을 확인한 전체 경기 원본만 사용한다. 1차 목표는 개발 2편·평가 1편이며 첫 평가 경기 작성 뒤 사실별 양성 수와 Clopper-Pearson 95% 신뢰구간 폭으로 평가 편수를 재계산한다.
- 전역 `matchId`·`eventId` 발급과 본방·리플레이 재사용 절차:
  1. 경기마다 대회·날짜·팀을 담지 않는 불투명 전역 `matchId`를 발급한다.
  2. 전체 경기 원시 영상을 시간 순으로 검토하며 본방 사건이 처음 나타날 때 `<matchId>-<일련번호>`처럼 `matchId` 접두를 붙인 전역 유일 `eventId`를 새로 부여한다. 분할 누수 검사가 `eventId` 단독으로 분할을 대조하므로 경기 안 번호만 단독 쓰지 않는다.
  3. 뒤이어 나오는 리플레이 컷이 선수 배치·동작·전광판·경기 시각상 같은 플레이를 다시 보여 주면 새 `eventId`를 발급하지 않고 본방의 `eventId`를 그대로 재사용한다. 리플레이 사례에는 리플레이 원본 구간의 `startMs`·`endMs`·`referenceTimeMs`와 해당 프레임의 `actorBox`·`targetBox`를 따로 기록하며 본방과 같은 `split`에 둔다.

### 전체 구간 열거·가림·균형 정책

- 열거 범위와 단위: 전체 경기 원본에서 평가 범위를 세트피스 구간과 주심 휘슬 정지 직전 구간으로 한정하고, 모델 출력 없이 원시 프레임에서 검토자가 판단하는 팔이 닿는 거리의 근접 상대 선수 쌍을 전부 열거한다. 열거 단위는 사건 구간 하나 안의 근접 선수 쌍 하나이며 지표 보고 시 이 범위를 명시하고 전체 경기 재현율로 쓰지 않는다.
- 가림과 장면 누락의 `UNKNOWN` 고정: 선수 가림, 카메라 전환, 프레임 이탈, 심한 블러 등으로 원시 프레임에서 사실 성립 여부를 판단할 수 없으면 반드시 `UNKNOWN`으로 기록하고 절대 `REFUTED`(음성)로 바꾸지 않는다.
- 확정 수량과 음성·미확인 균형 지침: 개발 1차는 사실당 확정 정답 30건 이상을 목표로 두고, 운영 승인 검토는 사실당 양성(`CONFIRMED`) 100건 이상 확보 뒤에 진행한다. 모델이 찾은 양성 후보만 고르면 정밀도·재현율이 왜곡되므로 근접 선수 쌍 전수 열거에서 나오는 비잡기 근접 경합(`REFUTED`)을 삭제하지 않고 사실별 확정 표본에서 음성이 최소 1:1 이상(확정 표본의 50% 이상) 유지되도록 보존한다. `UNKNOWN`은 목표 비율을 채우기 위해 인위적으로 만들거나 버리지 않고 실제 가림·불일치 발생 비율을 그대로 남겨 보고서의 `unknownTruthCount`에 노출한다.

### 블라인드 작성·검토 절차와 근거 해시

- 블라인드 순서 고정: 라벨 작성과 검토가 끝나 정답 파일과 `labelSha256`이 확정되기 전에는 어떤 모델 검출 상자·추적 ID·자세 추정·사실 예측 결과도 검토자에게 표시하지 않는다. 최소 개발 도구는 모델 오버레이 없는 원시 프레임만 보여 주며 `actorBox`·`targetBox`는 검토자가 직접 그린다.
- `provenance.evidenceSha256` 생성 방법: 각 사례의 기준 시각 `referenceTimeMs`에 해당하는 모델 오버레이 없는 원시 프레임(무손실 PNG 등 원시 근거 파일)을 저장소 밖 외부 근거 경로에 저장하고, 그 파일 원문 바이트의 소문자 64자리 SHA-256 해시(`sha256sum` 또는 Python `hashlib.sha256(path.read_bytes()).hexdigest()`)를 기록한다. 라벨 상자나 모델 출력이 덧그려진 이미지는 근거 파일로 쓰지 않는다.
- 이중 검토와 불일치 처리: 검토자 2명이 서로의 답과 상자를 보지 않은 상태로 독립 입력하며, 두 검토자의 사실 판정이 불일치하는 명제는 한쪽을 임의로 고르지 않고 `UNKNOWN`으로 기록한다. 검토자를 1명만 확보한 경우에는 이전 입력을 비공개로 둔 채 충분한 시간 간격(최소 24시간 이상)을 두고 같은 검토자가 두 번 독립 입력해 불일치한 명제를 `UNKNOWN`으로 기록한다.
- 제품 사용자 경계: 이 문서의 라벨·인물 상자·사실 입력과 판례 입력은 모두 개발·평가 전용이며, 제품 최종 사용자에게는 대회·시즌·임계값·사실·인물 상자 입력이나 확인을 절대 요구하지 않는다.

### 보고서

출력은 `holding-validation-report-v2`이며 `method`, `labelSha256`, `predictionSha256`, `status`, `semanticValidation`, `counts`, `reasons`, `facts`를 갖는다. 두 해시는 각 파일의 키 정렬·공백 없는 JSON·UTF-8·비 ASCII 문자 보존을 기준으로 따로 계산한다. 그래서 같은 정답 파일에 두 방법의 예측을 각각 결합한 보고서의 `labelSha256`이 같고 방법 판본 변경은 `predictionSha256`만 바꾼다. 배열 순서는 유지한다. `counts`의 total과 development는 전체 정답 범위이고 evaluation과 scorable과 missingPrediction 및 사실별 지표는 평가 분할만 사용한다.

사실별 TP/FP/FN/TN과 정답 미확인 수·예측 미확인 수를 분리한다. 양성 정답의 UNKNOWN 예측은 FN에 포함하고 음성 정답의 UNKNOWN 예측은 TN으로 세지 않는다. UNKNOWN 정답은 혼동 행렬에서 제외한다. precision은 TP/(TP+FP), recall은 TP/(TP+FN)이다. coverage와 abstention은 미확인 정답을 제외한 사례 중 각각 확정 예측과 UNKNOWN 예측의 비율이며 분모가 없으면 null이다. unknownPredictionCount는 미확인 정답 사례와 예측이 없는 사례까지 포함하고 scorableAbstentionCount는 평가 가능한 정답의 기권만 센다.

평가 가능한 라벨이 없으면 `UNAVAILABLE`과 `NO_SCORABLE_EVALUATION_LABELS`를 반환한다. 그 외의 `MEASURED`도 입력 개발 라벨에 대한 계산 완료일 뿐이며 항상 `semanticValidation: NOT_APPROVED`다. 이 명령은 stdout에만 출력하고 원본·정답·예측을 덮어쓰거나 운영 승인 목록·임계값을 변경하지 않는다.

## 판례 입력

`agent-case-input-v1`은 규정 에이전트 진단 경로가 라벨 사건 하나를 다시 구성할 때 읽는 판례 입력임. 진단 입력이며 제품 사용자가 설정하거나 확인하는 값이 아님. 운영 승인 목록과 공개 결과 및 판본 연결을 바꾸지 않음. 판례 입력 파일은 저장소 밖에 보관하며 정확한 위치는 원본 출처와 이용 권한 결정과 함께 소유자 결정 대기임. 주심 판정과 공식 결론은 판례 입력에 넣지 않음.

필드는 다음 목록이 전부이며 목록 밖 필드와 판본 필드는 거부함.

- `schemaVersion`: `agent-case-input-v1`
- `caseId`: 판례 식별자
- `sourceSha256`, `artifactSha256`: 원본 영상과 관측 산출물의 64자리 소문자 16진 해시
- `match`: `matchId`, `competition`, `season`, `matchDate` 네 필드만 가짐. 하네스가 검증된 경기 정보를 만들 때 쓰는 사본이며 `matchDate`는 달력 날짜. `match.matchId`가 정답 파일 사례의 `matchId`와 다르면 채점 전 `AGENT_CASE_INVALID`
- `eventId`, `actorId`, `targetId`: 정답 파일 사례의 외부 대응 사건·행위자·대상 식별자이며 사건 기록의 내부 식별자와 별개. `actorId`와 `targetId`는 서로 다른 값
- `tracks`: `actor`와 `target`의 `{segmentId, trackId}`. 두 트랙은 같은 `segmentId`와 서로 다른 `trackId`
- `startMs`, `endMs`: 원본 시간축의 0 이상 안전 정수 밀리초이며 끝은 시작보다 큼
- `actionType`: `HOLDING_MOTION`만 허용
- `teams`: `actor`와 `target`의 `{teamId, state, source}`. `CONFIRMED`는 `teamId` 문자열과 `source` 필수이고 `UNKNOWN`은 `teamId`와 `source` 모두 null이며 그 밖 상태는 거부
- `facts`: `apps/web/src/shared/incident.ts`의 `INCIDENT_CONTEXT_KEYS` 9종 전부 필수. 각 항목은 `{state, source}`이며 상태는 `CONFIRMED`, `REFUTED`, `UNKNOWN` 중 하나. `UNKNOWN`은 `source` null이고 나머지 두 상태는 `source` 필수

`source`는 `{kind, reference}`이며 `kind`는 `OFFICIAL_RELEASE`, `MATCH_RECORD`, `HUMAN_LABEL` 중 하나. `reference`는 공백 제거 뒤 비어 있지 않은 문자열이며 길이 상한이 없고 사건 기록에 들어가지 않음. 식별자와 `teamId`와 `match` 네 필드는 사건 기록과 같은 문자열 규칙을 따라 공백 제거 뒤 비어 있지 않고 길이 256 이하.

`split`은 정답 파일이 소유하므로 판례 입력에 두지 않음. `split` 필드는 목록 밖 필드로 거부하며 채점은 정답 파일 사례의 `split`을 읽음. 예측 파일이 분할을 갖지 않는 이유와 같이 두 파일이 같은 사건의 분할을 다르게 주장하지 못하게 하는 장치임.

형식 검사는 `apps/web/src/shared/agent.ts`의 `agentCaseData`가 소유하며 실패하면 `AGENT_CASE_INVALID`. 별도 JSON 스키마 파일은 두지 않음.

## 다유형 반칙 라벨 계약 (밀기 · 태클 · 핸드볼)

밀기(`PUSHING_MOTION`)·태클(`TACKLE_MOTION`)·핸드볼(`HAND_ARM_BALL_CONTACT`) 사실 단위 검증은 `replay_video.validation --action <ACTION>`과 유형별 `*-labels.schema.json`·`*-predictions.schema.json`을 사용한다. 태클과 핸드볼 정답 사례는 선택 필드 `ballBox`(`null` 또는 4좌표 상자)를 허용하며, 핸드볼은 단일 행위자 계약으로 `targetId: null`을 요구하고 `targetBox`를 두지 않는다.

- `factKey (PUSHING_MOTION)`: `observations.actionObserved`, `observations.bodyContact`, `observations.extensionTowardOpponent`, `observations.opponentMotionChanged` 중 하나
- `factKey (TACKLE_MOTION)`: `observations.actionObserved`, `observations.opponentContact`, `observations.ballContact`, `observations.ballContactBeforeOpponent`, `observations.legExtended`, `observations.footRaised`, `observations.challengingForBall` 중 하나
- `factKey (HAND_ARM_BALL_CONTACT)`: `observations.actionObserved`, `observations.ballHandArmContact`, `observations.armMovesTowardBall`, `observations.armPositionObserved`, `observations.bodyMotionObserved`, `observations.directGoalByActor`, `observations.immediateGoalByActor` 중 하나
