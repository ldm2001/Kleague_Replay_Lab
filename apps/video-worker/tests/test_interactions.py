from copy import deepcopy
import gzip
import hashlib
import json
from types import SimpleNamespace
import pytest
from replay_video.domain.interactions import (
    InteractionObservations,
    METHOD,
    METHOD_V2,
    SCHEMA_V1,
    SCHEMA_V2,
    SPACE_V1,
    SPACE_V2,
    validation,
)
from replay_video.infrastructure.interactions import enrichment
from fixtures.interaction import frame

# 측정 생성기 반환
def observer():
    # 관측과 사실 판단을 분리하는 상호작용 관측기 반환
    return InteractionObservations("a" * 64)

# 중립 관측 쌍과 역순 중복 제거 확인
def test_neutral_pair():
    # 화면 좌표 기반 참여자 관측기 생성
    engine = observer()
    # 동일 화면에 두 사람이 있는 정상 프레임 준비
    value = frame()
    # 상호작용 관측 목록에 이번 항목 추가
    value["interactions"].append({**value["interactions"][0], "actorTrackIds": ["t1", "t2"]})
    # 재개 상태 전이기에 입력을 반영하여 상태 갱신
    rows = engine.update(value, "shot-0")
    # 기록 행 목록의 개수가 1과 일치하는지 확인
    assert len(rows) == 1
    # 기록 행 목록의 선택 항목을 후속 비교에 사용할 값으로 보관
    row = rows[0]
    # 추적 식별자가 예상 계약과 일치하는지 확인
    assert row["participantA"]["trackId"] == "t1"
    # 추적 식별자가 예상 계약과 일치하는지 확인
    assert row["participantB"]["trackId"] == "t2"
    # 상태가 상태와 일치하는지 확인
    assert row["actionType"]["state"] == row["direction"]["state"] == "UNKNOWN"
    # 상태가 상태와 일치하는지 확인
    assert row["contact"]["state"] == row["movementImpeded"]["state"] == "UNKNOWN"
    # 상태가 예상 계약과 일치하는지 확인
    assert row["teamRelation"]["state"] == "UNKNOWN"

# 접촉 주장 없는 화면 거리·움직임·자세 측정 확인
def test_image_measurements():
    # 시간에 따른 거리와 속도를 계산할 관측기 생성
    engine = observer()
    # 첫 시각의 두 사람 위치를 기준 관측으로 입력
    first = engine.update(frame(), "shot-0")[0]
    # 다음 시각에 위치를 옮긴 관측으로 속도 측정
    row = engine.update(frame(100, shift=10), "shot-0")[0]
    # 변화 후보 식별자가 변화 후보 식별자와 일치하는지 확인
    assert row["candidateId"] == first["candidateId"]
    # 관측 식별자가 비교 대상과 구별되는지 확인
    assert row["observationId"] != first["observationId"]
    # 측정값 목록을 후속 비교에 사용할 값으로 보관
    measurements = row["measurements"]
    # 시험 값이 100과 일치하는지 확인
    assert measurements["centerDistance"]["value"] == 100
    # 시험 값이 100과 일치하는지 확인
    assert measurements["participantASpeed"]["value"] == 100
    # 측정 단위가 예상 계약과 일치하는지 확인
    assert measurements["participantASpeed"]["unit"] == "px_per_s"
    # 상태가 예상 계약과 일치하는지 확인
    assert measurements["aLeftWristToBTorso"]["state"] == "MEASURED"
    # 측정 좌표계가 예상 계약과 일치하는지 확인
    assert row["coordinateSpace"] == "SOURCE_IMAGE_PIXELS_UNCOMPENSATED"
    # 시험 값이 비어 있는지 확인
    assert row["movementImpeded"]["value"] is None

# 독립 관측 구간의 병합 방지 확인
@pytest.mark.parametrize("boundary", ["gap", "shot", "continuity", "absent"])
def test_episode_boundaries(boundary):
    # 연속성 경계 전후를 비교할 새 관측기 생성
    engine = observer()
    # 경계 이전 관측 식별자를 비교용으로 보관
    old = engine.update(frame(), "s0")[0]
    # 참여자가 사라지는 경계 사례 선택
    if boundary == "absent":
        # 참여자 목록을 비울 다음 시각 프레임 준비
        empty = frame(100)
        # 상호작용 관측 목록을 누적할 빈 자료 구조 준비
        empty["interactions"] = []
        # 재개 상태 전이기에 입력을 반영하여 상태 갱신
        engine.update(empty, "s0")
    # 경계 이후 재등장한 프레임에서 새 관측 생성
    new = engine.update(
        frame(400 if boundary == "gap" else 200, continuity=1 if boundary == "continuity" else 0),
        "s1" if boundary == "shot" else "s0",
    )[0]
    # 변화 후보 식별자가 비교 대상과 구별되는지 확인
    assert new["candidateId"] != old["candidateId"]
    # 상태가 예상 계약과 일치하는지 확인
    assert new["measurements"]["participantASpeed"]["state"] == "UNKNOWN"

# 자세 누락 시 가림 추정 없는 상자 측정 보존 확인
def test_absent_pose():
    # 자세 일부가 빠진 상황을 재현할 정상 프레임 준비
    value = frame()
    # 자세 관측 목록을 누적할 빈 자료 구조 준비
    value["poses"] = []
    # 불완전 자세로도 가능한 측정만 관측기로 계산
    row = observer().update(value, "s0")[0]
    # 상태가 예상 계약과 일치하는지 확인
    assert row["measurements"]["centerDistance"]["state"] == "MEASURED"
    # 사유 목록이 예상 계약과 일치하는지 확인
    assert row["measurements"]["aLeftWristToBTorso"]["reasons"] == ["POSE_NOT_AVAILABLE"]
    # 단순 자세 누락을 가림 확정으로 바꾸지 않는지 확인
    assert "OCCLU" not in str(row)

# 잘못된 입력 거부 확인
@pytest.mark.parametrize("bad", ["nan", "duplicate", "pts", "source"])
def test_invalid_frames(bad):
    # 잘못된 관측 필드를 주입하기 위한 정상 프레임 준비
    value = frame()
    # 비유한 검출 좌표 사례 선택
    if bad == "nan":
        # 숫자로 사용할 수 없는 좌표를 넣어 검증 실패 재현
        value["detections"][0]["box"][0] = float("nan")
    # 검출 식별자가 중복되는 사례 선택
    if bad == "duplicate":
        # 같은 검출을 복사하여 식별자 충돌 재현
        value["detections"].append(deepcopy(value["detections"][0]))
    # 시각 계약이 어긋나는 사례 선택
    if bad == "pts":
        # 표시 시각을 시험 조건에 맞춰 고정
        value["frame"]["pts"] = 50
    # 원본 지문 귀속이 어긋나는 사례 선택
    if bad == "source":
        # 다른 원본 지문으로 바꾸어 출처 불일치 재현
        value["sourceSha256"] = "b" * 64
    # 잘못된 입력 거부를 위한 예상 예외 확인
    with pytest.raises(ValueError): observer().update(value, "s0")

# 생성 기록의 저장 전 구조 검증 확인
def test_record_schema():
    # 검증 가능한 정상 측정 기록 생성
    row = observer().update(frame(), "s0")[0]
    # 변조 전 정상 측정 기록의 계약 검증
    validation(row)
    # 계산된 거리 값을 비유한 수로 바꾸어 사후 검증 실패 재현
    row["measurements"]["centerDistance"]["value"] = float("nan")
    # 생성 기록의 저장 전 구조 검증을 위한 예상 예외 확인
    with pytest.raises(ValueError): validation(row)

# 원시 관측 압축 파일과 산출물 메타데이터 구성
def rawArchive(root, name, rows):
    # 원시 관측 파일 경로 구성
    path = root / name
    # 줄 단위 압축 JSONL 기록
    with gzip.open(path, "wb") as packed:
        for row in rows:
            packed.write((json.dumps(row, separators=(",", ":")) + "\n").encode())
    # 파일 내용 해시 계산
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    # 확장기 입력 메타데이터 반환
    return {
        "path": name,
        "contentType": "application/gzip",
        "contentSha256": digest,
        "sizeBytes": path.stat().st_size,
    }

# 압축된 확장 산출물에서 전체 행 목록 읽음
def archiveRows(path):
    # 압축 해제 후 줄별 JSON 파싱 결과 반환
    with gzip.open(path, "rt", encoding="utf-8") as packed:
        return [json.loads(line) for line in packed]

# 순수 카메라 패닝에서 원시 속도는 높고 보정 속도는 영에 수렴함 확인
def test_camera_pan_compensation():
    # 카메라 보정 판본 관측기 생성
    engine = InteractionObservations("a" * 64, compensated=True)
    # 첫 표본 입력으로 직전 표본 부재 상태 확인
    first = engine.update(frame(0), "shot-0")[0]
    # 판본과 좌표계 및 방법 식별자 확인
    assert first["schemaVersion"] == SCHEMA_V2
    assert first["coordinateSpace"] == SPACE_V2
    assert first["method"]["id"] == METHOD_V2
    # 첫 표본의 보정 변위와 속도가 직전 표본 부재 미확인 상태인지 확인
    for key in (
        "participantACompensatedDisplacement",
        "participantACompensatedSpeed",
        "participantBCompensatedDisplacement",
        "participantBCompensatedSpeed",
    ):
        assert first["measurements"][key]["state"] == "UNKNOWN"
        assert first["measurements"][key]["value"] is None
        assert first["measurements"][key]["reasons"] == ["PREVIOUS_SAMPLE_UNAVAILABLE"]
    # 순수 가로 20픽셀 카메라 패닝만 있는 둘째 표본 준비
    second_frame = frame(100, shift=20)
    second_frame["camera"] = {
        "state": "MEASURED",
        "fromTimestampMs": 0,
        "affine": [1.0, 0.0, 20.0, 0.0, 1.0, 0.0],
    }
    # 둘째 표본 측정 계산
    second = engine.update(second_frame, "shot-0")[0]
    measurements = second["measurements"]
    # 원시 화면 속도는 높게 측정됨 확인
    assert measurements["participantADisplacement"]["value"] == pytest.approx(20.0)
    assert measurements["participantASpeed"]["value"] == pytest.approx(200.0)
    assert measurements["participantBDisplacement"]["value"] == pytest.approx(20.0)
    assert measurements["participantBSpeed"]["value"] == pytest.approx(200.0)
    # 카메라 보정 변위와 속도는 영에 수렴함 확인
    assert measurements["participantACompensatedDisplacement"]["state"] == "MEASURED"
    assert measurements["participantACompensatedDisplacement"]["value"] == pytest.approx(0.0)
    assert measurements["participantACompensatedDisplacement"]["unit"] == "px"
    assert measurements["participantACompensatedDisplacement"]["startMs"] == 0
    assert measurements["participantACompensatedSpeed"]["state"] == "MEASURED"
    assert measurements["participantACompensatedSpeed"]["value"] == pytest.approx(0.0)
    assert measurements["participantACompensatedSpeed"]["unit"] == "px_per_s"
    assert measurements["participantBCompensatedDisplacement"]["value"] == pytest.approx(0.0)
    assert measurements["participantBCompensatedSpeed"]["value"] == pytest.approx(0.0)
    # 패닝 20픽셀과 첫 참여자 추가 이동 5픽셀이 겹친 셋째 표본 준비
    third_frame = frame(200, shift=40)
    third_frame["detections"][0]["box"] = [45, 0, 145, 200]
    third_frame["poses"][0]["sourceBox"] = [45, 0, 145, 200]
    third_frame["camera"] = {
        "state": "MEASURED",
        "fromTimestampMs": 100,
        "affine": [1.0, 0.0, 20.0, 0.0, 1.0, 0.0],
    }
    # 셋째 표본 측정 계산
    third = engine.update(third_frame, "shot-0")[0]["measurements"]
    # 원시 이동 25픽셀에서 패닝 20픽셀이 제거된 순수 이동 5픽셀과 속도 50 확인
    assert third["participantADisplacement"]["value"] == pytest.approx(25.0)
    assert third["participantACompensatedDisplacement"]["value"] == pytest.approx(5.0)
    assert third["participantACompensatedSpeed"]["value"] == pytest.approx(50.0)
    # 정지한 둘째 참여자의 보정 이동이 영인지 확인
    assert third["participantBCompensatedDisplacement"]["value"] == pytest.approx(0.0)
    assert third["participantBCompensatedSpeed"]["value"] == pytest.approx(0.0)

# 카메라 정합 불가 또는 불일치 시 영 대신 미확인 상태 보존 확인
@pytest.mark.parametrize(
    ("camera", "reason"),
    [
        ({"state": "UNKNOWN", "reason": "LOW_GRASS_COVERAGE"}, "LOW_GRASS_COVERAGE"),
        (None, "CAMERA_MOTION_UNAVAILABLE"),
        ({"state": "UNKNOWN", "reason": ""}, "CAMERA_MOTION_UNAVAILABLE"),
        (
            {"state": "MEASURED", "fromTimestampMs": 50, "affine": [1.0, 0.0, 20.0, 0.0, 1.0, 0.0]},
            "CAMERA_TRANSFORM_MISMATCH",
        ),
        (
            {
                "state": "MEASURED",
                "fromTimestampMs": False,
                "affine": [1.0, 0.0, 20.0, 0.0, 1.0, 0.0],
            },
            "CAMERA_TRANSFORM_MISMATCH",
        ),
        (
            {"state": "MEASURED", "fromTimestampMs": 0, "affine": [1.0, 0.0, 20.0]},
            "CAMERA_TRANSFORM_MISMATCH",
        ),
        (
            {
                "state": "MEASURED",
                "fromTimestampMs": 0,
                "affine": [1.0, 0.0, float("nan"), 0.0, 1.0, 0.0],
            },
            "CAMERA_TRANSFORM_MISMATCH",
        ),
    ],
)
def test_camera_unavailable_unknown(camera, reason):
    # 카메라 보정 관측기 생성과 첫 표본 입력
    engine = InteractionObservations("a" * 64, compensated=True)
    engine.update(frame(0), "shot-0")
    # 카메라 정합 조건별 둘째 표본 준비
    second_frame = frame(100, shift=20)
    if camera is not None:
        second_frame["camera"] = camera
    # 둘째 표본 측정 계산
    measurements = engine.update(second_frame, "shot-0")[0]["measurements"]
    # 원시 속도는 계속 실측으로 유지됨 확인
    assert measurements["participantASpeed"]["state"] == "MEASURED"
    assert measurements["participantASpeed"]["value"] == pytest.approx(200.0)
    # 네 보정 측정은 절대 영이 아닌 미확인 상태와 사유를 유지함 확인
    for key in (
        "participantACompensatedDisplacement",
        "participantACompensatedSpeed",
        "participantBCompensatedDisplacement",
        "participantBCompensatedSpeed",
    ):
        assert measurements[key]["state"] == "UNKNOWN"
        assert measurements[key]["value"] is None
        assert measurements[key]["reasons"] == [reason]
        assert measurements[key]["startMs"] == 0
        assert measurements[key]["endMs"] == 100

# 판본 1과 판본 2의 혼합·불일치 구조 거부 확인
@pytest.mark.parametrize(
    "mutation",
    [
        "v2_with_v1_space",
        "v2_with_v1_method",
        "v2_missing_compensated",
        "v2_wrong_unit",
        "v2_negative_compensated",
        "v1_with_v2_space",
        "v1_with_v2_method",
        "v1_extra_compensated",
        "unknown_schema",
    ],
)
def test_v2_schema_validation(mutation):
    # 정상 판본 1과 판본 2 관측 기록 생성
    v1_row = observer().update(frame(0), "s0")[0]
    v2_engine = InteractionObservations("a" * 64, compensated=True)
    v2_engine.update(frame(0), "s0")
    pan = frame(100, shift=20)
    pan["camera"] = {
        "state": "MEASURED",
        "fromTimestampMs": 0,
        "affine": [1.0, 0.0, 20.0, 0.0, 1.0, 0.0],
    }
    v2_row = v2_engine.update(pan, "s0")[0]
    # 변조 전 두 정상 기록 통과 확인
    validation(v1_row)
    validation(v2_row)
    # 사례별 혼합·불일치 변조 적용
    target = deepcopy(v1_row if mutation.startswith("v1_") else v2_row)
    if mutation == "v2_with_v1_space":
        target["coordinateSpace"] = SPACE_V1
    if mutation == "v2_with_v1_method":
        target["method"]["id"] = METHOD
    if mutation == "v2_missing_compensated":
        del target["measurements"]["participantACompensatedSpeed"]
    if mutation == "v2_wrong_unit":
        target["measurements"]["participantACompensatedSpeed"]["unit"] = "px"
    if mutation == "v2_negative_compensated":
        target["measurements"]["participantACompensatedDisplacement"]["value"] = -1.0
    if mutation == "v1_with_v2_space":
        target["coordinateSpace"] = SPACE_V2
    if mutation == "v1_with_v2_method":
        target["method"]["id"] = METHOD_V2
    if mutation == "v1_extra_compensated":
        target["measurements"]["participantACompensatedDisplacement"] = deepcopy(
            v2_row["measurements"]["participantACompensatedDisplacement"]
        )
    if mutation == "unknown_schema":
        target["schemaVersion"] = "interaction-observation-v3"
    # 변조된 기록의 검증 거부 확인
    with pytest.raises(ValueError):
        validation(target)

# 확장 어댑터의 카메라 블록 유무별 판본 1·판본 2 자동 판별 확인
@pytest.mark.parametrize("mode", ["v1", "v2_all", "v2_second_only"])
def test_enrichment_auto_version(tmp_path, mode):
    # 원본 해시와 단일 샷 구간 준비
    source_sha = "a" * 64
    shots = [SimpleNamespace(index=0, start_ms=0, end_ms=1000)]
    # 두 연속 프레임 준비
    first_frame = frame(0)
    second_frame = frame(100, shift=20)
    if mode == "v2_all":
        first_frame["camera"] = {"state": "UNKNOWN", "reason": "FIRST_FRAME"}
    if mode in ("v2_all", "v2_second_only"):
        second_frame["camera"] = {
            "state": "MEASURED",
            "fromTimestampMs": 0,
            "affine": [1.0, 0.0, 20.0, 0.0, 1.0, 0.0],
        }
    # 원시 관측 파일 생성과 확장 실행
    artifact = rawArchive(
        tmp_path,
        f"raw-{mode}.jsonl.gz",
        [{"kind": "HEADER", "sourceSha256": source_sha}, first_frame, second_frame],
    )
    published = enrichment(tmp_path, artifact, source_sha, shots, [])
    rows = archiveRows(tmp_path / published["path"])
    # 확장 헤더와 관측 행 분리
    header = next(r for r in rows if r["kind"] == "INTERACTION_OBSERVATION_HEADER")
    observations = [r for r in rows if r["kind"] == "INTERACTION_OBSERVATION"]
    assert len(observations) == 2
    # 카메라 블록 유무에 따른 판본·방법·측정 수 확인
    if mode == "v1":
        assert header["schemaVersion"] == SCHEMA_V1
        assert header["method"] == METHOD
        assert all(obs["schemaVersion"] == SCHEMA_V1 for obs in observations)
        assert all(obs["coordinateSpace"] == SPACE_V1 for obs in observations)
        assert all(len(obs["measurements"]) == 15 for obs in observations)
    else:
        assert header["schemaVersion"] == SCHEMA_V2
        assert header["method"] == METHOD_V2
        assert all(obs["schemaVersion"] == SCHEMA_V2 for obs in observations)
        assert all(obs["coordinateSpace"] == SPACE_V2 for obs in observations)
        assert all(len(obs["measurements"]) == 19 for obs in observations)
        # 둘째 표본의 원시 속도와 카메라 보정 속도 확인
        second_measurements = observations[1]["measurements"]
        assert second_measurements["participantASpeed"]["value"] == pytest.approx(200.0)
        assert second_measurements["participantACompensatedSpeed"]["state"] == "MEASURED"
        assert second_measurements["participantACompensatedSpeed"]["value"] == pytest.approx(0.0)
