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
from replay_video.infrastructure import interactions
from replay_video.infrastructure.interactions import enrichment
from fixtures.interaction import frame

# 역할 이월로 이어진 쌍의 행에만 붙는 표지
FLAG = "CARRIED_PAIR_NOT_JUDGED"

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

# 세 사람이 있는 표본에 기존 근접 쌍과 이월 쌍 구성
def crowd(ms, pairs=(), carried=None, pose=2):
    value = frame(ms)
    # 셋째 사람의 검출 추가
    box = [200, 0, 300, 200]
    value["detections"].append(
        {"detectionId": 2, "trackId": "t3", "label": "person", "box": box}
    )

    # 두 사람을 잇는 원시 근접 기록 생성
    def record(pair, kind):
        return {
            "id": f"{kind}-{ms}-{'-'.join(pair)}",
            "actorTrackIds": list(pair),
            "startMs": 0,
            "endMs": ms,
        }

    value["interactions"] = [record(pair, "interaction") for pair in pairs]
    # 이월 정보가 없는 이전 원시 파일의 표본 반환
    if carried is None:
        return value
    # 이월 쌍에서 자세가 없는 사람의 추가 자세 구성
    source = value["detections"][pose]["box"]
    value["carryPairs"] = [record(pair, "carry") for pair in carried]
    value["carryPoses"] = [
        {**deepcopy(value["poses"][1]), "detectionId": pose, "sourceBox": source}
    ]
    value["carryStatus"] = {"state": "COMPLETED", "omittedPairCount": 0, "reason": None}
    return value

# 기존 쌍 두 행과 이월 쌍 세 행이 나오는 세 표본 구성
def crowds(keys=True, pose=2):
    first, second = ("t1", "t2"), ("t2", "t3")
    plan = (((first,), ()), ((first,), (second,)), ((), (first, second)))
    return [
        crowd(index * 100, pairs, carried if keys else None, pose)
        for index, (pairs, carried) in enumerate(plan)
    ]

# 원시 표본을 확장한 뒤 기존 행과 이월 행과 요약으로 분리
def extension(root, frames, media=(), **options):
    root.mkdir()
    header = {"kind": "HEADER", "sourceSha256": "a" * 64}
    artifact = rawArchive(root, "raw.jsonl.gz", [header, *frames])
    shots = [SimpleNamespace(index=0, start_ms=0, end_ms=10_000)]
    published = enrichment(root, artifact, "a" * 64, shots, media, **options)
    rows = archiveRows(root / published["path"])
    found = [row for row in rows if row["kind"] == "INTERACTION_OBSERVATION"]
    # 이월 행이 모두 기존 행 뒤와 요약 앞에 있는지 확인
    assert rows[-1]["kind"] == "INTERACTION_OBSERVATION_SUMMARY"
    flags = [FLAG in row["actionType"]["reasons"] for row in found]
    assert flags == sorted(flags)
    if True in flags:
        assert rows[-1 - flags.count(True):-1] == found[flags.index(True):]
    base = [row for row, flag in zip(found, flags) if not flag]
    return base, found[len(base):], rows[-1]

# 관측 행을 시각과 두 추적 조각으로 축약
def places(rows):
    return [
        (row["endMs"], row["participantA"]["trackId"], row["participantB"]["trackId"])
        for row in rows
    ]

# 이월 쌍의 행에만 표지가 붙고 이력과 출처가 이어지는지 확인
def test_carried_rows(tmp_path):
    # 둘째 표본의 시각에만 맞는 재사용 프레임 근거 준비
    image = SimpleNamespace(
        kind="FRAME",
        start_ms=100,
        end_ms=100,
        timestamp_ms=100,
        object_key="stored/frame.jpg",
        content_sha256="b" * 64,
    )
    base, carried, summary = extension(tmp_path / "run", crowds(), [image])
    # 같은 표본의 같은 쌍은 기존 행과 이월 행 가운데 한쪽에만 존재
    assert places(base) == [(0, "t1", "t2"), (100, "t1", "t2")]
    assert places(carried) == [(100, "t2", "t3"), (200, "t1", "t2"), (200, "t2", "t3")]
    # 기존 사유를 지우지 않고 끝에 붙인 표지 확인
    for row in carried:
        assert row["actionType"] == {
            "state": "UNKNOWN",
            "value": None,
            "reasons": ["ACTION_TYPE_METHOD_UNAVAILABLE", FLAG],
        }
    # 기존 기록에서 시작된 쌍의 이월 행이 첫 시각과 후보 식별자를 이어 쓰는지 확인
    assert carried[1]["startMs"] == 0
    assert carried[1]["candidateId"] == base[0]["candidateId"]
    assert carried[1]["measurements"]["participantASpeed"]["state"] == "MEASURED"
    assert len({row["observationId"] for row in (*base, *carried)}) == 5
    # 기존 행과 같은 방식의 원시 행 출처와 미디어 근거 확인
    assert [row["upstream"]["lineNumber"] for row in carried] == [3, 4, 4]
    assert carried[0]["upstream"] == base[1]["upstream"]
    assert carried[0]["evidence"] == base[1]["evidence"] != []
    assert carried[0]["evidenceReasons"] == []
    assert carried[1]["evidenceReasons"] == ["MEDIA_EVIDENCE_NOT_LINKED"]
    # 합계는 두 종류를 더하고 이월 수는 새 항목으로 분리
    assert summary["observationCount"] == 5
    assert summary["carriedObservationCount"] == 3
    assert summary["carriedOmittedCount"] == 0
    assert summary["carriedReason"] is None

# 이월 정보가 있어도 기존 행과 기존 집계가 그대로인지 확인
def test_carried_base(tmp_path):
    plain, none, before = extension(tmp_path / "plain", crowds(keys=False))
    base, carried, after = extension(tmp_path / "carry", crowds())
    # 원시 파일의 해시가 들어가는 출처를 뺀 기존 행 비교
    strip = lambda rows: [{**row, "upstream": None} for row in rows]
    assert strip(base) == strip(plain)
    assert none == [] and len(carried) == 3
    # 이월 정보가 없는 이전 원시 파일의 요약에는 새 항목이 없는지 확인
    assert not [key for key in before if key.startswith("carried")]
    # 행 합계를 뺀 기존 집계가 이월 행에 영향받지 않는지 확인
    assert {key: after[key] for key in before if key != "observationCount"} == {
        key: before[key] for key in before if key != "observationCount"
    }

# 한 표본의 두 목록에 함께 있는 쌍은 기존 행만 남는지 확인
def test_carried_duplicate(tmp_path):
    pair = ("t2", "t1")
    base, carried, summary = extension(tmp_path / "run", [crowd(0, [pair], [pair])])
    assert places(base) == [(0, "t1", "t2")]
    assert carried == []
    assert (summary["observationCount"], summary["carriedObservationCount"]) == (1, 0)

# 상한에 닿으면 이월 행부터 생략하고 기존 집계는 이월 생략과 무관한지 확인
@pytest.mark.parametrize(
    ("limits", "counts"),
    [
        # 기존 행이 쓰고 남은 한 행만 이월 행에 배정
        ({"BUDGET_ROWS": 3}, (2, 0, 1, 2)),
        # 기존 행이 상한을 정확히 채우면 이월 행 전부 생략
        ({"BUDGET_ROWS": 2}, (2, 0, 0, 3)),
        # 기존 행도 넘치면 기존 생략 표시와 이월 전부 생략
        ({"BUDGET_ROWS": 1}, (1, 1, 0, 3)),
        # 바이트 상한도 기존 행이 먼저 사용
        ({"BUDGET_BYTES": 1}, (0, 2, 0, 3)),
        # 한 행 상한을 넘는 이월 행은 기존 행과 같은 규칙으로 생략
        ({"MAX_OBSERVATION_BYTES": 16}, (0, 2, 0, 3)),
    ],
)
def test_carried_budget(tmp_path, monkeypatch, limits, counts):
    for name, value in limits.items():
        monkeypatch.setattr(interactions, name, value)
    base, carried, summary = extension(tmp_path / "run", crowds())
    seen, omitted, extra, dropped = counts
    assert (len(base), len(carried)) == (seen, extra)
    # 이월 행만 생략된 경우 기존 생략 표시가 켜지지 않는지 확인
    assert (summary["omittedObservationCount"], summary["truncated"]) == (omitted, omitted > 0)
    assert summary["observationCount"] == seen + extra
    assert (summary["carriedObservationCount"], summary["carriedOmittedCount"]) == (extra, dropped)

# 전체 출력 상한이 가까우면 확장을 실패시키지 않고 이월 행만 생략하는지 확인
def test_carried_output(tmp_path, monkeypatch):
    # 기존 행까지의 비압축 크기를 재고 한 행 상한만큼의 여유를 뺀 상한 설정
    base, _, _ = extension(tmp_path / "plain", crowds(keys=False))
    packed = tmp_path / "plain" / "interaction-observations.jsonl.gz"
    size = len(gzip.decompress(packed.read_bytes()))
    monkeypatch.setattr(interactions, "MAX_ROW_BYTES", 65_536)
    monkeypatch.setattr(interactions, "MAX_RAW_BYTES", size + 65_536)
    kept, carried, summary = extension(tmp_path / "run", crowds())
    assert places(kept) == places(base)
    assert carried == []
    assert summary["carriedOmittedCount"] == 3

# 둘째 측정기의 오류가 이월 행만 버리고 기존 행 기록을 막지 않는지 확인
def test_carried_fault(tmp_path):
    plain, _, _ = extension(tmp_path / "plain", crowds(keys=False))
    # 마지막 표본의 추가 자세가 기존 자세와 겹치는 계약 위반 구성
    frames = [*crowds()[:2], crowds(pose=1)[2]]
    base, carried, summary = extension(tmp_path / "run", frames)
    strip = lambda rows: [{**row, "upstream": None} for row in rows]
    assert strip(base) == strip(plain)
    assert carried == []
    # 오류 전에 모은 한 행은 생략 수로 남고 실패 사유 보존
    assert summary["observationCount"] == 2
    assert summary["carriedObservationCount"] == 0
    assert summary["carriedOmittedCount"] == 1
    assert summary["carriedReason"] == "POSE_ASSOCIATION_INVALID"

# 이월 정보가 있는 파일에서도 취소가 격리되지 않고 위로 전달되는지 확인
def test_carried_stop(tmp_path):
    calls = []

    # 마지막 표본을 읽는 시점의 작업 취소 재현
    def cancellation():
        calls.append(None)
        if len(calls) == 8:
            raise RuntimeError("cancelled")

    with pytest.raises(RuntimeError, match="cancelled"):
        extension(tmp_path / "run", crowds(), check_cancelled=cancellation)
    assert not (tmp_path / "run" / "interaction-observations.jsonl.gz").exists()

# 실패 기록을 지나면 두 측정기의 이력이 함께 초기화되는지 확인
def test_carried_reset(tmp_path):
    frames = crowds()
    frames.insert(2, {"kind": "FRAME_FAILURE", "code": "DECODE_FAILED"})
    _, carried, _ = extension(tmp_path / "run", frames)
    assert places(carried)[1] == (200, "t1", "t2")
    assert carried[1]["startMs"] == 200

# 둘째 측정기가 기존 측정기와 같은 판본과 팀 구분을 쓰는지 확인
def test_carried_settings(tmp_path):
    frames = crowds()
    for value in frames[1:]:
        value["camera"] = {
            "state": "MEASURED",
            "fromTimestampMs": value["frame"]["timestampMs"] - 100,
            "affine": [1.0, 0.0, 0.0, 0.0, 1.0, 0.0],
        }
    teams = {"t1": "B", "t2": "A", "t3": "A"}
    base, carried, _ = extension(tmp_path / "run", frames, rich=True, track_teams=teams)
    # 같은 팀인 둘째와 셋째 사람의 이월 쌍 제외
    assert places(carried) == [(200, "t1", "t2")]
    assert {row["schemaVersion"] for row in (*base, *carried)} == {"interaction-observation-v3"}
    assert {row["method"]["id"] for row in carried} == {row["method"]["id"] for row in base}

# 샷의 마지막 프레임 시각이 닫힌 구간으로 매핑되어 미연결 사유가 붙지 않음 확인
def test_shot_end_inclusive(tmp_path):
    source_sha = "a" * 64
    shots = [
        SimpleNamespace(index=0, start_ms=0, end_ms=1000),
        SimpleNamespace(index=1, start_ms=1033, end_ms=2000),
    ]
    rows = [
        {"kind": "HEADER", "sourceSha256": source_sha},
        frame(900),
        frame(1000),
        frame(2000),
    ]
    artifact = rawArchive(tmp_path, "shot-end.jsonl.gz", rows)
    published = enrichment(tmp_path, artifact, source_sha, shots, [])
    found = [
        row
        for row in archiveRows(tmp_path / published["path"])
        if row["kind"] == "INTERACTION_OBSERVATION"
    ]
    assert len(found) == 3
    for row in found:
        assert "SHOT_MAPPING_UNAVAILABLE" not in row["evidenceReasons"]
    assert found[1]["candidateId"] == found[0]["candidateId"]
    assert found[2]["candidateId"] != found[1]["candidateId"]
