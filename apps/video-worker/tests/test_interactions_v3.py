"""확장 상호작용 관측 판본 3 단위 시험"""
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
    METHOD_V3,
    SCHEMA_V1,
    SCHEMA_V2,
    SCHEMA_V3,
    SIGNED_MEASUREMENTS,
    SPACE_V1,
    SPACE_V2,
    UNITS_V3,
    validation,
)
from replay_video.infrastructure.interactions import enrichment

# 원본 해시 상수 정의
SOURCE_SHA = "a" * 64

# 단일 공 검출 사전 생성
def ballDetection(detection_id, cx, cy, score=0.9, radius=6):
    # 중심 좌표와 반지름으로 공 검출 사전 반환
    return {
        "detectionId": detection_id,
        "trackId": None,
        "label": "sports ball",
        "box": [cx - radius, cy - radius, cx + radius, cy + radius],
        "score": score,
    }

# 상체·하체 관절과 카메라·공 정보를 포함한 판본 3 시험 프레임 생성
def richFrame(
    ms=0,
    *,
    a_x=0,
    b_x=100,
    a_y=0,
    b_y=0,
    a_wrist_dx=0,
    b_wrist_dx=0,
    a_ankle_dx=0,
    a_ankle_dy=0,
    b_ankle_dx=0,
    b_ankle_dy=0,
    balls=None,
    camera=None,
    continuity=0,
):
    # 두 참여자의 사람 검출 사각형 구성
    detections = [
        {
            "detectionId": 0,
            "trackId": "t1",
            "label": "person",
            "box": [a_x, a_y, a_x + 100, a_y + 200],
            "score": 0.95,
        },
        {
            "detectionId": 1,
            "trackId": "t2",
            "label": "person",
            "box": [b_x, b_y, b_x + 100, b_y + 200],
            "score": 0.94,
        },
    ]
    # 추가 공 검출 목록 병합
    if balls:
        detections.extend(balls)
    # 두 참여자의 전신 관절 좌표 구성
    poses = [
        {
            "detectionId": 0,
            "sourceBox": detections[0]["box"],
            "keypoints": [
                {"name": "L_Shoulder", "x": a_x + 20, "y": a_y + 40, "score": 0.9},
                {"name": "R_Shoulder", "x": a_x + 80, "y": a_y + 40, "score": 0.9},
                {"name": "L_Elbow", "x": a_x + 40, "y": a_y + 60, "score": 0.9},
                {"name": "R_Elbow", "x": a_x + 60, "y": a_y + 60, "score": 0.9},
                {"name": "L_Wrist", "x": a_x + 60 + a_wrist_dx, "y": a_y + 80, "score": 0.9},
                {"name": "R_Wrist", "x": a_x + 80 + a_wrist_dx, "y": a_y + 80, "score": 0.9},
                {"name": "L_Hip", "x": a_x + 20, "y": a_y + 120, "score": 0.9},
                {"name": "R_Hip", "x": a_x + 80, "y": a_y + 120, "score": 0.9},
                {"name": "L_Knee", "x": a_x + 20, "y": a_y + 160, "score": 0.9},
                {"name": "R_Knee", "x": a_x + 80, "y": a_y + 160, "score": 0.9},
                {
                    "name": "L_Ankle",
                    "x": a_x + 20 + a_ankle_dx,
                    "y": a_y + 200 + a_ankle_dy,
                    "score": 0.9,
                },
                {
                    "name": "R_Ankle",
                    "x": a_x + 80 + a_ankle_dx,
                    "y": a_y + 200 + a_ankle_dy,
                    "score": 0.9,
                },
            ],
        },
        {
            "detectionId": 1,
            "sourceBox": detections[1]["box"],
            "keypoints": [
                {"name": "L_Shoulder", "x": b_x + 20, "y": b_y + 40, "score": 0.9},
                {"name": "R_Shoulder", "x": b_x + 80, "y": b_y + 40, "score": 0.9},
                {"name": "L_Elbow", "x": b_x + 40, "y": b_y + 60, "score": 0.9},
                {"name": "R_Elbow", "x": b_x + 60, "y": b_y + 60, "score": 0.9},
                {"name": "L_Wrist", "x": b_x + 20 + b_wrist_dx, "y": b_y + 80, "score": 0.9},
                {"name": "R_Wrist", "x": b_x + 40 + b_wrist_dx, "y": b_y + 80, "score": 0.9},
                {"name": "L_Hip", "x": b_x + 20, "y": b_y + 120, "score": 0.9},
                {"name": "R_Hip", "x": b_x + 80, "y": b_y + 120, "score": 0.9},
                {"name": "L_Knee", "x": b_x + 20, "y": b_y + 160, "score": 0.9},
                {"name": "R_Knee", "x": b_x + 80, "y": b_y + 160, "score": 0.9},
                {
                    "name": "L_Ankle",
                    "x": b_x + 20 + b_ankle_dx,
                    "y": b_y + 200 + b_ankle_dy,
                    "score": 0.9,
                },
                {
                    "name": "R_Ankle",
                    "x": b_x + 80 + b_ankle_dx,
                    "y": b_y + 200 + b_ankle_dy,
                    "score": 0.9,
                },
            ],
        },
    ]
    # 원본 프레임과 상호작용 후보 묶음 구성
    record = {
        "kind": "FRAME",
        "sourceSha256": SOURCE_SHA,
        "continuityId": continuity,
        "frame": {
            "decodedIndex": ms // 100,
            "timestampSource": "DECODER_PTS",
            "timestampMs": ms,
            "pts": ms,
            "timeBase": {"numerator": 1, "denominator": 1000},
            "originPts": 0,
            "originTimeBase": {"numerator": 1, "denominator": 1000},
            "width": 600,
            "height": 400,
            "streamIndex": 0,
        },
        "detections": detections,
        "poses": poses,
        "interactions": [
            {"id": "upstream", "actorTrackIds": ["t2", "t1"], "startMs": 0, "endMs": ms}
        ],
    }
    # 카메라 정합 블록이 있으면 첨부
    if camera is not None:
        record["camera"] = camera
    return record

# 원시 관측 압축 파일과 산출물 메타데이터 구성
def rawArchive(root, name, rows):
    # 원시 관측 파일 경로 구성
    path = root / name
    # 줄 단위 압축 JSONL 기록
    with gzip.open(path, "wb") as packed:
        for row in rows:
            packed.write((json.dumps(row, separators=(",", ":")) + "\n").encode())
    # 파일 내용 해시 계산
    file_sha = hashlib.sha256(path.read_bytes()).hexdigest()
    # 확장기 입력 메타데이터 반환
    return {
        "path": name,
        "contentType": "application/gzip",
        "contentSha256": file_sha,
        "sizeBytes": path.stat().st_size,
    }

# 압축된 확장 산출물에서 전체 행 목록 읽음
def archiveRows(path):
    # 압축 해제 후 줄별 JSON 파싱 결과 반환
    with gzip.open(path, "rt", encoding="utf-8") as packed:
        return [json.loads(line) for line in packed]

# 판본 3의 전체 47개 측정 항목·단위·정적 기하 계산 확인
def test_v3_schema_and_geometry():
    # 확장 판본 관측기 생성
    engine = InteractionObservations(SOURCE_SHA, compensated=True, rich=True)
    # 첫 표본에 공과 상승 발목 및 구부린 무릎 설정
    first_frame = richFrame(
        0,
        a_x=0,
        b_x=100,
        a_ankle_dy=-30,
        balls=[ballDetection(2, 95, 190, score=0.92)],
    )
    # 첫 참여자 오른쪽 무릎을 90도로 굽힌 발목 좌표 조정
    for kp in first_frame["poses"][0]["keypoints"]:
        if kp["name"] == "R_Ankle":
            kp["x"], kp["y"] = 110, 160
    # 둘째 참여자 몸통을 수평 90도 기울인 좌표 조정
    for kp in first_frame["poses"][1]["keypoints"]:
        if kp["name"] in ("L_Hip", "R_Hip"):
            kp["x"] += 80
            kp["y"] = 40
    # 관측 생성과 구조 계약 검증
    row = engine.update(first_frame, "shot-0")[0]
    validation(row)
    assert row["schemaVersion"] == SCHEMA_V3
    assert row["coordinateSpace"] == SPACE_V2
    assert row["method"]["id"] == METHOD_V3
    measurements = row["measurements"]
    # 전체 47개 측정 항목과 단위 일치 확인
    assert len(measurements) == len(UNITS_V3) == 47
    assert {name: item["unit"] for name, item in measurements.items()} == UNITS_V3
    # 상자 높이 확인
    assert measurements["aBoxHeight"]["value"] == pytest.approx(200.0)
    assert measurements["bBoxHeight"]["value"] == pytest.approx(200.0)
    # 팔 신전 거리 확인
    assert measurements["aLeftArmReach"]["value"] == pytest.approx(56.56854249)
    assert measurements["aRightArmReach"]["value"] == pytest.approx(40.0)
    # 몸통 기울기 각도 확인
    assert measurements["aTorsoTiltAngle"]["value"] == pytest.approx(0.0)
    assert measurements["bTorsoTiltAngle"]["value"] == pytest.approx(90.0)
    # 직선 왼쪽 무릎 180도와 90도 굽힌 오른쪽 무릎 및 기울인 둘째 무릎 각도 확인
    assert measurements["aLeftKneeAngle"]["value"] == pytest.approx(180.0)
    assert measurements["aRightKneeAngle"]["value"] == pytest.approx(90.0)
    assert measurements["bLeftKneeAngle"]["value"] == pytest.approx(146.30993247)
    # 바닥선 200 기준 상승 발목 높이 확인
    assert measurements["aMaxAnkleHeight"]["value"] == pytest.approx(40.0)
    assert measurements["bMaxAnkleHeight"]["value"] == pytest.approx(0.0)
    # 하체 간격과 비대칭 대상 엉덩이 포함 확인
    assert measurements["aLowerLimbToBGap"]["value"] == pytest.approx(10.0)
    assert measurements["bLowerLimbToAGap"]["value"] == pytest.approx(10.0)
    # 발목과 공 중심 최소 거리 확인
    assert measurements["aFootToBallDistance"]["value"] == pytest.approx(33.54101966)
    assert measurements["bFootToBallDistance"]["value"] == pytest.approx(26.92582404)

# 참여자 중심·손목·발목의 부호 있는 카메라 보정 방향 속도 확인
def test_v3_signed_radial_speeds():
    # 확장 판본 관측기 생성
    engine = InteractionObservations(SOURCE_SHA, rich=True)
    # 첫 표본 입력
    engine.update(
        richFrame(0, a_x=50, b_x=200, balls=[ballDetection(2, 160, 200, score=0.9)]),
        "shot-0",
    )
    # 카메라 가로 20픽셀 패닝 중 A는 B로 10픽셀 접근하고 B는 A에서 15픽셀 이탈
    # A 왼손목은 추가로 5픽셀 전진하고 B 오른손목은 5픽셀 후퇴하며 A 발목은 공으로 8픽셀 접근
    second_frame = richFrame(
        100,
        a_x=80,
        b_x=235,
        a_wrist_dx=5,
        b_wrist_dx=5,
        a_ankle_dx=8,
        b_ankle_dx=6,
        balls=[ballDetection(2, 180, 200, score=0.9)],
        camera={
            "state": "MEASURED",
            "fromTimestampMs": 0,
            "affine": [1.0, 0.0, 20.0, 0.0, 1.0, 0.0],
        },
    )
    row = engine.update(second_frame, "shot-0")[0]
    m = row["measurements"]
    # A는 B 방향으로 순수 +10픽셀 이동해 +100 px_per_s 확인
    assert m["aCompensatedRadialSpeedTowardB"]["value"] == pytest.approx(100.0)
    # B는 A 반대 방향으로 순수 +15픽셀 이동해 -150 px_per_s 확인
    assert m["bCompensatedRadialSpeedTowardA"]["value"] == pytest.approx(-150.0)
    # A 왼손목은 순수 +15픽셀 수평 접근으로 양수 투영 속도 확인
    assert m["aLeftWristRadialSpeedTowardB"]["value"] == pytest.approx(150.0)
    # B 오른손목은 A 몸통 반대 방향으로 순수 +20픽셀 이동해 음수 투영 속도 확인
    assert m["bRightWristRadialSpeedTowardA"]["value"] == pytest.approx(-200.0)
    # A 가까운 오른쪽 발목은 공 방향으로 순수 +18픽셀 접근해 +180 px_per_s 확인
    assert m["aFootApproachSpeedToBall"]["value"] == pytest.approx(180.0)
    # B 가까운 왼쪽 발목은 공 반대 방향으로 순수 +21픽셀 이탈해 -210 px_per_s 확인
    assert m["bFootApproachSpeedToBall"]["value"] == pytest.approx(-210.0)
    # 카메라 패닝만큼만 이동한 공의 보정 속력 영 확인
    assert m["ballSpeed"]["value"] == pytest.approx(0.0)
    assert m["ballDirectionChange"]["state"] == "UNKNOWN"
    assert m["ballDirectionChange"]["reasons"] == ["PREVIOUS_BALL_VELOCITY_UNAVAILABLE"]

# 단일 공 선택·복수 공 모호성·미검출 및 공 속력·방향 꺾임 각도 확인
def test_v3_ball_selection_and_deflection():
    # 확장 판본 관측기 생성
    engine = InteractionObservations(SOURCE_SHA, compensated=True, rich=True)
    # 공이 없는 표본에서 미검출 사유 확인
    no_ball = engine.update(richFrame(0, balls=[]), "shot-0")[0]["measurements"]
    for key in (
        "aFootToBallDistance",
        "bFootToBallDistance",
        "ballSpeed",
        "ballDirectionChange",
        "aFootApproachSpeedToBall",
        "bFootApproachSpeedToBall",
    ):
        assert no_ball[key]["state"] == "UNKNOWN"
        assert no_ball[key]["reasons"] == ["BALL_NOT_DETECTED"]
    # 점수 격차가 0.15 미만인 복수 공 표본에서 모호 사유 확인
    ambiguous = engine.update(
        richFrame(
            100,
            balls=[
                ballDetection(2, 100, 100, score=0.82),
                ballDetection(3, 200, 100, score=0.72),
            ],
            camera={"state": "MEASURED", "fromTimestampMs": 0, "affine": [1, 0, 0, 0, 1, 0]},
        ),
        "shot-0",
    )[0]["measurements"]
    assert ambiguous["ballSpeed"]["reasons"] == ["BALL_AMBIGUOUS"]
    assert ambiguous["aFootToBallDistance"]["reasons"] == ["BALL_AMBIGUOUS"]
    # 점수 격차가 충분한 복수 공에서 상위 점수 공 선택 및 첫 기준 위치 기록
    f2 = engine.update(
        richFrame(
            200,
            balls=[
                ballDetection(2, 100, 150, score=0.92),
                ballDetection(3, 300, 150, score=0.60),
            ],
            camera={"state": "MEASURED", "fromTimestampMs": 100, "affine": [1, 0, 0, 0, 1, 0]},
        ),
        "shot-0",
    )[0]["measurements"]
    assert f2["aFootToBallDistance"]["state"] == "MEASURED"
    assert f2["ballSpeed"]["reasons"] == ["PREVIOUS_SAMPLE_UNAVAILABLE"]
    assert f2["ballDirectionChange"]["reasons"] == ["PREVIOUS_BALL_VELOCITY_UNAVAILABLE"]
    # 다음 표본에서 공이 오른쪽으로 20픽셀 이동해 속력 200 확인
    f3 = engine.update(
        richFrame(
            300,
            balls=[ballDetection(2, 120, 150, score=0.90)],
            camera={"state": "MEASURED", "fromTimestampMs": 200, "affine": [1, 0, 0, 0, 1, 0]},
        ),
        "shot-0",
    )[0]["measurements"]
    assert f3["ballSpeed"]["value"] == pytest.approx(200.0)
    assert f3["ballDirectionChange"]["reasons"] == ["PREVIOUS_BALL_VELOCITY_UNAVAILABLE"]
    # 다음 표본에서 공이 아래쪽으로 20픽셀 꺾여 90도 방향 변화 확인
    f4 = engine.update(
        richFrame(
            400,
            balls=[ballDetection(2, 120, 170, score=0.90)],
            camera={"state": "MEASURED", "fromTimestampMs": 300, "affine": [1, 0, 0, 0, 1, 0]},
        ),
        "shot-0",
    )[0]["measurements"]
    assert f4["ballSpeed"]["value"] == pytest.approx(200.0)
    assert f4["ballDirectionChange"]["state"] == "MEASURED"
    assert f4["ballDirectionChange"]["value"] == pytest.approx(90.0)
    # 저속 이동 표본에서 방향 변화 불가 사유 확인
    f5 = engine.update(
        richFrame(
            500,
            balls=[ballDetection(2, 120.4, 170, score=0.90)],
            camera={"state": "MEASURED", "fromTimestampMs": 400, "affine": [1, 0, 0, 0, 1, 0]},
        ),
        "shot-0",
    )[0]["measurements"]
    assert f5["ballSpeed"]["value"] == pytest.approx(4.0)
    assert f5["ballDirectionChange"]["state"] == "UNKNOWN"
    assert f5["ballDirectionChange"]["reasons"] == ["BALL_VELOCITY_TOO_LOW"]
    # 수동 초기화 뒤 이전 공 이력이 제거되는지 확인
    engine.reset()
    f6 = engine.update(
        richFrame(
            600,
            balls=[ballDetection(2, 150, 170, score=0.90)],
            camera={"state": "MEASURED", "fromTimestampMs": 500, "affine": [1, 0, 0, 0, 1, 0]},
        ),
        "shot-0",
    )[0]["measurements"]
    assert f6["ballSpeed"]["reasons"] == ["PREVIOUS_SAMPLE_UNAVAILABLE"]
    assert f6["ballDirectionChange"]["reasons"] == ["PREVIOUS_BALL_VELOCITY_UNAVAILABLE"]

# 퇴화 관절·하체 누락·판본 1과 판본 2 호환 유지 확인
def test_v3_edge_cases_and_v1_v2_compatibility():
    # 판본 1과 판본 2 출력이 기존과 동일하게 유지됨 확인
    v1_row = InteractionObservations(SOURCE_SHA).update(richFrame(0), "shot-0")[0]
    v2_row = InteractionObservations(SOURCE_SHA, compensated=True).update(
        richFrame(0), "shot-0"
    )[0]
    assert v1_row["schemaVersion"] == SCHEMA_V1
    assert v1_row["coordinateSpace"] == SPACE_V1
    assert v1_row["method"]["id"] == METHOD
    assert len(v1_row["measurements"]) == 15
    assert v2_row["schemaVersion"] == SCHEMA_V2
    assert v2_row["coordinateSpace"] == SPACE_V2
    assert v2_row["method"]["id"] == METHOD_V2
    assert len(v2_row["measurements"]) == 19
    # 몸통 중점 겹침과 하체 관절 전체 누락의 미확인 처리 확인
    broken = richFrame(0)
    for kp in broken["poses"][0]["keypoints"]:
        if kp["name"] in ("L_Hip", "R_Hip"):
            kp["y"] = 40
    broken["poses"][0]["keypoints"] = [
        kp
        for kp in broken["poses"][0]["keypoints"]
        if kp["name"] not in ("L_Knee", "R_Knee", "L_Ankle", "R_Ankle")
    ]
    row = InteractionObservations(SOURCE_SHA, rich=True).update(broken, "shot-0")[0]
    m = row["measurements"]
    assert m["aTorsoTiltAngle"]["state"] == "UNKNOWN"
    assert m["aTorsoTiltAngle"]["reasons"] == ["DEGENERATE_JOINT_GEOMETRY"]
    assert m["aLowerLimbToBGap"]["state"] == "UNKNOWN"
    assert m["aLowerLimbToBGap"]["reasons"] == ["KEYPOINT_NOT_AVAILABLE"]
    assert m["aMaxAnkleHeight"]["state"] == "UNKNOWN"
    assert m["aMaxAnkleHeight"]["reasons"] == ["KEYPOINT_NOT_AVAILABLE"]

# 부호 있는 측정의 음수 허용과 비부호 측정의 음수 거부 확인
def test_v3_signed_and_unsigned_validation():
    # 부호 있는 값이 모두 실측되는 둘째 표본 생성
    engine = InteractionObservations(SOURCE_SHA, rich=True)
    engine.update(
        richFrame(0, a_x=50, b_x=200, balls=[ballDetection(2, 160, 200)]),
        "shot-0",
    )
    row = engine.update(
        richFrame(
            100,
            a_x=40,
            b_x=210,
            a_wrist_dx=-10,
            b_wrist_dx=10,
            a_ankle_dx=-10,
            b_ankle_dx=10,
            balls=[ballDetection(2, 165, 200)],
            camera={"state": "MEASURED", "fromTimestampMs": 0, "affine": [1, 0, 0, 0, 1, 0]},
        ),
        "shot-0",
    )[0]
    # 모든 부호 있는 측정 항목에 음수 값을 넣어도 검증 통과 확인
    signed_row = deepcopy(row)
    for name in SIGNED_MEASUREMENTS:
        if name not in signed_row["measurements"]:
            continue
        signed_row["measurements"][name] = {
            **signed_row["measurements"][name],
            "state": "MEASURED",
            "value": -42.5,
            "reasons": [],
        }
    validation(signed_row)
    # 비부호 측정 항목에 음수 값을 넣으면 검증 거부 확인
    for name in (
        "aBoxHeight",
        "aLeftArmReach",
        "aTorsoTiltAngle",
        "aLowerLimbToBGap",
        "aLeftKneeAngle",
        "aMaxAnkleHeight",
        "aFootToBallDistance",
        "ballSpeed",
        "ballDirectionChange",
    ):
        bad = deepcopy(row)
        bad["measurements"][name] = {
            **bad["measurements"][name],
            "state": "MEASURED",
            "value": -1.0,
            "reasons": [],
        }
        with pytest.raises(ValueError, match="OBSERVATION_MEASUREMENT_INVALID"):
            validation(bad)
    # 각도 항목이 180도를 초과하면 검증 거부 확인
    over_deg = deepcopy(row)
    over_deg["measurements"]["aTorsoTiltAngle"] = {
        **over_deg["measurements"]["aTorsoTiltAngle"],
        "state": "MEASURED",
        "value": 181.0,
        "reasons": [],
    }
    with pytest.raises(ValueError, match="OBSERVATION_MEASUREMENT_INVALID"):
        validation(over_deg)

# 확장 어댑터의 rich 플래그와 카메라 유무별 판본 분기 확인
def test_enrichment_rich_flag(tmp_path):
    # 단일 샷과 두 연속 프레임 준비
    shots = [SimpleNamespace(index=0, start_ms=0, end_ms=1000)]
    f0 = richFrame(
        0,
        balls=[ballDetection(2, 120, 180)],
        camera={"state": "UNKNOWN", "reason": "FIRST_FRAME"},
    )
    f1 = richFrame(
        100,
        a_x=25,
        b_x=120,
        balls=[ballDetection(2, 145, 180)],
        camera={"state": "MEASURED", "fromTimestampMs": 0, "affine": [1, 0, 20, 0, 1, 0]},
    )
    # 카메라 포함 산출물에 rich=True 적용 시 판본 3 게시 확인
    rich_dir = tmp_path / "rich"
    rich_dir.mkdir()
    rich_artifact = rawArchive(
        rich_dir,
        "raw-rich.jsonl.gz",
        [{"kind": "HEADER", "sourceSha256": SOURCE_SHA}, f0, f1],
    )
    published = enrichment(rich_dir, rich_artifact, SOURCE_SHA, shots, [], rich=True)
    rows = archiveRows(rich_dir / published["path"])
    header = next(r for r in rows if r["kind"] == "INTERACTION_OBSERVATION_HEADER")
    observations = [r for r in rows if r["kind"] == "INTERACTION_OBSERVATION"]
    assert header["schemaVersion"] == SCHEMA_V3
    assert header["method"] == METHOD_V3
    assert len(observations) == 2
    assert all(obs["schemaVersion"] == SCHEMA_V3 for obs in observations)
    assert all(obs["coordinateSpace"] == SPACE_V2 for obs in observations)
    assert all(len(obs["measurements"]) == 47 for obs in observations)
    assert observations[1]["measurements"]["aCompensatedRadialSpeedTowardB"][
        "value"
    ] == pytest.approx(50.0)
    assert observations[1]["measurements"]["ballSpeed"]["value"] == pytest.approx(50.0)
    # 카메라 없는 산출물에 rich=True 전달 시 판본 1 유지 확인
    v1_dir = tmp_path / "v1"
    v1_dir.mkdir()
    v1_artifact = rawArchive(
        v1_dir,
        "raw-v1.jsonl.gz",
        [
            {"kind": "HEADER", "sourceSha256": SOURCE_SHA},
            richFrame(0),
            richFrame(100, a_x=10),
        ],
    )
    published_v1 = enrichment(v1_dir, v1_artifact, SOURCE_SHA, shots, [], rich=True)
    v1_rows = archiveRows(v1_dir / published_v1["path"])
    v1_header = next(r for r in v1_rows if r["kind"] == "INTERACTION_OBSERVATION_HEADER")
    v1_obs = [r for r in v1_rows if r["kind"] == "INTERACTION_OBSERVATION"]
    assert v1_header["schemaVersion"] == SCHEMA_V1
    assert v1_header["method"] == METHOD
    assert all(len(obs["measurements"]) == 15 for obs in v1_obs)
