# Replay Lab 자체 2차 검증기 오프라인 도구 (`scripts/verifier`)

기존 승인 관측 파이프라인(`YOLO11m` · `ViTPose` · `PnLCalib` · `Lab 팀 군집` · `DSP 휘슬`)이 추출하는 51종 `UNITS_V4` 측정값에서 **44종 물리 정규화 피처**를 집계해, K리그 하이라이트 다경기 데이터셋 구축·키보드 라벨링·경기 단위 교차검증(LOMO-CV)·순수 JSON 트리 모델 내보내기를 수행한다.

- 영상·클립·라벨·모델은 저장소 밖(`~/.cache/replay-lab/verifier-data`)에만 저장한다.
- 운영 파이프라인(`apps/web`, `apps/video-worker`, `packages/perception`)과 `.venv-referee`를 변경하지 않는다.

## 1. 경기 영상에서 후보 클립·44종 피처 일괄 추출

```sh
# 단일 경기 추출 (놓친 실제 반칙 시각이 있다면 --add-ts 로 함께 주입)
./experiments/perception/.venv-referee/bin/python -m scripts.verifier.harvest \
  --video "/path/to/match.mp4" \
  --add-ts 01:24.7 --add-ts 06:52.5

# 폴더 내 K리그 하이라이트 10~20경기 일괄 추출 (이미 처리된 경기는 자동 스킵)
./experiments/perception/.venv-referee/bin/python -m scripts.verifier.harvest \
  --videos-dir "/path/to/kleague-highlights"

# 저장된 원시 관측에서 44종 피처만 1초 만에 재계산
./experiments/perception/.venv-referee/bin/python -m scripts.verifier.harvest --recompute-features
```

## 2. 로컬 키보드 라벨링 웹 UI 실행

```sh
./experiments/perception/.venv-referee/bin/python -m scripts.verifier.labeler --port 8765
```

브라우저에서 `http://127.0.0.1:8765` 열기:
- `1`: 문제 장면 (`INCIDENT_REVIEW`)
- `2`: 정상 경기 (`CLEAN_PLAY`)
- `3`: 애매·제외 (`AMBIGUOUS_SKIP`)
- `Space`: 재생/일시정지 · `S`: 배속(`1.0x`/`0.5x`/`0.25x`) · `R`: 처음부터 · `Z`/`←`: 이전 · `H`: 참고 수치 숨김(블라인드 모드)
- 선택 태그: `t` 태클 · `p` 밀기 · `h` 잡기 · `b` 핸드볼 · `g` GK충돌 · `s` 슈팅/선방오탐 · `c` 코너킥오탐

## 3. 경기 단위 교차검증(LOMO-CV) 학습 및 순수 JSON 모델 생성

```sh
# 10~20경기 라벨 완료 후 LOMO-CV 정식 학습·평가
./experiments/perception/.venv-referee/bin/python -m scripts.verifier.train

# 1경기 E2E 동작 확인용 스모크 실행 (운영 승격 불가)
./experiments/perception/.venv-referee/bin/python -m scripts.verifier.train --dry-run-single-match
```

## 4. 단위 테스트 실행

```sh
./experiments/perception/.venv-referee/bin/python -m unittest discover -s scripts/verifier/tests -v
```
