"""단일 선수·공 핸드볼 관측 및 집중 표본 간격 단위 시험"""
from copy import deepcopy
import gzip
import hashlib
import json
import pytest
from replay_video.domain.handball import (
    BallArmObservations,
    KEYPOINT_SCORE,
    MAX_FRAME_CANDIDATES,
    MAX_GAP_MS,
    METHOD,
    SCHEMA_V1,
    SIGNED_MEASUREMENTS,
    SPACE_V1,
    SPACE_V2,
    UNITS,
    polylineDistance,
    segmentDistance,
    validation,
)
from replay_video.domain.models import Evidence, Shot
from replay_video.infrastructure import handball as handball_infra
from replay_video.infrastructure.handball import enrichment
from replay_video.infrastructure.perception import BURST_SAMPLE_INTERVAL_MS, burstInterval

# 시험용 원본 해시 상수 정의
SOURCE_SHA = "a" * 64
# 웹 공유 계약과 일치해야 하는 열여섯 개 측정 항목·단위 표 정의
EXPECTED_UNITS = {
    "actorBoxHeight": "px",
    "ballToLeftPlayableArmDistance": "px",
    "ballToRightPlayableArmDistance": "px",
    "ballToLeftShoulderSafeDistance": "px",
    "ballToRightShoulderSafeDistance": "px",
    "ballSpeed": "px_per_s",
    "ballSpeedDelta": "px_per_s",
    "ballDirectionChange": "deg",
    "leftArmTowardBallSpeed": "px_per_s",
    "rightArmTowardBallSpeed": "px_per_s",
    "leftArmAbductionAngle": "deg",
    "rightArmAbductionAngle": "deg",
    "leftWristAboveShoulder": "px",
    "rightWristAboveShoulder": "px",
    "torsoTiltAngle": "deg",
    "actorCompensatedSpeed": "px_per_s",
}

# 단일 공 검출 사전 생성
def ballItem(detection_id, cx, cy, score=0.92, radius=6, track_id=None):
    # 중심 좌표와 반지름으로 공 검출 사전 반환
    return {
        "detectionId": detection_id,
        "trackId": track_id,
        "label": "sports ball",
        "box": [cx - radius, cy - radius, cx + radius, cy + radius],
        "score": score,
    }

# 단일 선수 검출과 자세 쌍 생성
def actorEntry(
    detection_id,
    track_id,
    x,
    y=40,
    *,
    width=100,
    height=200,
    left_arm=None,
    right_arm=None,
    torso=None,
    pose_present=True,
):
    # 선수 검출 사각형 구성
    box = [x, y, x + width, y + height]
    detection = {
        "detectionId": detection_id,
        "trackId": track_id,
        "label": "person",
        "box": box,
        "score": 0.95,
    }
    if not pose_present:
        return detection, None
    # 기본 직립 자세와 좌우 팔 관절 좌표 구성
    l_s, l_e, l_w = left_arm or ((x + 20, y + 40), (x + 20, y + 100), (x + 20, y + 160))
    r_s, r_e, r_w = right_arm or ((x + 80, y + 40), (x + 80, y + 100), (x + 80, y + 160))
    l_h, r_h = torso or ((x + 20, y + 120), (x + 80, y + 120))
    pose = {
        "detectionId": detection_id,
        "sourceBox": box,
        "keypoints": [
            {"name": "L_Shoulder", "x": l_s[0], "y": l_s[1], "score": 0.9},
            {"name": "R_Shoulder", "x": r_s[0], "y": r_s[1], "score": 0.9},
            {"name": "L_Elbow", "x": l_e[0], "y": l_e[1], "score": 0.9},
            {"name": "R_Elbow", "x": r_e[0], "y": r_e[1], "score": 0.9},
            {"name": "L_Wrist", "x": l_w[0], "y": l_w[1], "score": 0.9},
            {"name": "R_Wrist", "x": r_w[0], "y": r_w[1], "score": 0.9},
            {"name": "L_Hip", "x": l_h[0], "y": l_h[1], "score": 0.9},
            {"name": "R_Hip", "x": r_h[0], "y": r_h[1], "score": 0.9},
        ],
    }
    return detection, pose

# 핸드볼 관측 시험용 원본 프레임 생성
def sampleFrame(
    ms=0,
    *,
    actors=None,
    balls=None,
    camera=None,
    continuity=0,
    width=1280,
    height=720,
):
    # 기본 단일 선수와 공이 있는 프레임 구성
    entries = actors if actors is not None else [actorEntry(0, "p1", 200)]
    # 선수 검출과 자세를 나누고 공 검출 추가
    detections = [item for item, _ in entries]
    poses = [pose for _, pose in entries if pose is not None]
    if balls is not None:
        detections.extend(balls)
    else:
        detections.append(ballItem(100, 220, 140))
    # 복호기 시각 기준의 프레임 행 구성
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
            "width": width,
            "height": height,
            "streamIndex": 0,
        },
        "detections": detections,
        "poses": poses,
        "interactions": [],
    }
    # 카메라 관측은 주어졌을 때만 포함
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

# 열여섯 개 측정 항목·단위·방법·식별자 계약 일치 확인
def test_schema_units_parity():
    # 단위 표와 부호 허용 집합 일치 확인
    assert UNITS == EXPECTED_UNITS
    assert len(UNITS) == 16
    assert SIGNED_MEASUREMENTS == frozenset(
        {
            "ballSpeedDelta",
            "leftArmTowardBallSpeed",
            "rightArmTowardBallSpeed",
            "leftWristAboveShoulder",
            "rightWristAboveShoulder",
        }
    )
    # 기본 미보정 관측기 출력과 계약 검증 확인
    engine = BallArmObservations(SOURCE_SHA)
    rows = engine.update(sampleFrame(0), "shot-0")
    assert len(rows) == 1
    row = rows[0]
    validation(row)
    assert row["kind"] == "BALL_ARM_OBSERVATION"
    assert row["schemaVersion"] == SCHEMA_V1 == "ball-arm-observation-v1"
    assert row["candidateId"].startswith("ballarm-")
    assert len(row["candidateId"]) == len("ballarm-") + 64
    assert row["observationId"].startswith("observation-")
    assert row["coordinateSpace"] == SPACE_V1
    assert row["method"] == {
        "id": METHOD,
        "keypointScoreMinimum": KEYPOINT_SCORE,
        "maxGapMs": MAX_GAP_MS,
    }
    assert row["method"]["id"] == "ball-arm-image-measurements-v1"
    assert row["method"]["keypointScoreMinimum"] == 0.3
    assert row["method"]["maxGapMs"] == 250
    assert row["actionType"]["state"] == "UNKNOWN"
    assert row["contact"]["state"] == "UNKNOWN"
    assert row["goalCue"] == {"linkedGoalCandidateId": None, "deltaMs": None}
    assert {name: item["unit"] for name, item in row["measurements"].items()} == EXPECTED_UNITS
    assert row["measurements"]["actorBoxHeight"]["value"] == pytest.approx(200.0)

# 선분·꺾은선 순수 기하 함수와 소매 경계 거리 분별 확인
def test_sleeve_boundary_geometry():
    # 순수 선분 거리와 퇴화 선분 및 꺾은선 최단 거리 확인
    assert segmentDistance(5.0, 4.0, 0.0, 0.0, 10.0, 0.0) == pytest.approx(4.0)
    assert segmentDistance(-3.0, 4.0, 0.0, 0.0, 10.0, 0.0) == pytest.approx(5.0)
    assert segmentDistance(3.0, 4.0, 0.0, 0.0, 0.0, 0.0) == pytest.approx(5.0)
    assert polylineDistance(15.0, 3.0, [(0.0, 0.0), (10.0, 0.0), (20.0, 0.0)]) == pytest.approx(3.0)
    # 왼팔 수직 하강 배치로 어깨 100·소매 경계 135·팔꿈치 200·손목 300·손끝 325 구성
    left_arm = ((200.0, 100.0), (200.0, 200.0), (200.0, 300.0))
    # 공이 어깨 안전 구역 근처에 있을 때 안전 거리가 팔 구역 거리보다 작음 확인
    near_shoulder = sampleFrame(
        0,
        actors=[actorEntry(0, "p1", 180, y=60, height=280, left_arm=left_arm)],
        balls=[ballItem(10, 210, 110)],
    )
    m_shoulder = BallArmObservations(SOURCE_SHA).update(near_shoulder, "shot-0")[0]["measurements"]
    assert m_shoulder["ballToLeftShoulderSafeDistance"]["value"] == pytest.approx(10.0)
    assert m_shoulder["ballToLeftPlayableArmDistance"]["value"] == pytest.approx(
        (10.0**2 + 25.0**2) ** 0.5
    )
    assert (
        m_shoulder["ballToLeftShoulderSafeDistance"]["value"]
        < m_shoulder["ballToLeftPlayableArmDistance"]["value"]
    )
    # 공이 아래팔 구간 근처에 있을 때 팔 구역 거리가 어깨 안전 거리보다 작음 확인
    near_forearm = sampleFrame(
        0,
        actors=[actorEntry(0, "p1", 180, y=60, height=280, left_arm=left_arm)],
        balls=[ballItem(10, 210, 250)],
    )
    m_forearm = BallArmObservations(SOURCE_SHA).update(near_forearm, "shot-0")[0]["measurements"]
    assert m_forearm["ballToLeftPlayableArmDistance"]["value"] == pytest.approx(10.0)
    assert m_forearm["ballToLeftShoulderSafeDistance"]["value"] == pytest.approx(
        (10.0**2 + 115.0**2) ** 0.5
    )
    assert (
        m_forearm["ballToLeftPlayableArmDistance"]["value"]
        < m_forearm["ballToLeftShoulderSafeDistance"]["value"]
    )
    # 공이 손목 너머 손끝 연장 구간 근처에 있을 때 팔 구역 거리가 안전 거리보다 작음 확인
    near_hand = sampleFrame(
        0,
        actors=[actorEntry(0, "p1", 180, y=60, height=280, left_arm=left_arm)],
        balls=[ballItem(10, 210, 320)],
    )
    m_hand = BallArmObservations(SOURCE_SHA).update(near_hand, "shot-0")[0]["measurements"]
    assert m_hand["ballToLeftPlayableArmDistance"]["value"] == pytest.approx(10.0)
    assert (
        m_hand["ballToLeftPlayableArmDistance"]["value"]
        < m_hand["ballToLeftShoulderSafeDistance"]["value"]
    )

# 카메라 보정 공 속력·감속 변화량·구십도 굴절·손목 접근 속도·어깨 상방 높이·벌림 각도·득점 연계 확인
def test_motion_posture_goal_cue():
    # 카메라 보정 관측기와 득점 단서 목록 생성
    engine = BallArmObservations(SOURCE_SHA, compensated=True)
    cues = [
        {"candidateId": "goal-past", "startMs": 100, "endMs": 400},
        {"candidateId": "goal-near", "startMs": 5200, "endMs": 6000},
        {"candidateId": "goal-far", "startMs": 15000, "endMs": 16000},
    ]
    # 첫 표본에서 왼팔을 어깨보다 위로 올려 양수 상방 높이와 180도 벌림 각도 확인
    f0 = sampleFrame(
        0,
        actors=[
            actorEntry(
                0,
                "p1",
                100,
                y=100,
                left_arm=((120, 140), (120, 110), (120, 80)),
                right_arm=((180, 140), (220, 140), (260, 140)),
                torso=((120, 220), (180, 220)),
            )
        ],
        balls=[ballItem(10, 200, 140)],
        camera={"state": "UNKNOWN", "reason": "FIRST_FRAME"},
    )
    r0 = engine.update(f0, "shot-0", goal_cues=cues)[0]
    m0 = r0["measurements"]
    assert r0["coordinateSpace"] == SPACE_V2
    assert r0["goalCue"] == {"linkedGoalCandidateId": "goal-past", "deltaMs": 100}
    assert m0["leftWristAboveShoulder"]["value"] == pytest.approx(60.0)
    assert m0["rightWristAboveShoulder"]["value"] == pytest.approx(0.0)
    assert m0["leftArmAbductionAngle"]["value"] == pytest.approx(180.0)
    assert m0["rightArmAbductionAngle"]["value"] == pytest.approx(90.0)
    assert m0["torsoTiltAngle"]["value"] == pytest.approx(0.0)
    assert m0["ballSpeed"]["state"] == "UNKNOWN"
    assert m0["ballSpeedDelta"]["reasons"] == ["PREVIOUS_BALL_VELOCITY_UNAVAILABLE"]
    # 둘째 표본에서 가로 20픽셀 패닝 중 공이 추가로 오른쪽 30픽셀 이동하고 왼손목은 공으로 접근
    f1 = sampleFrame(
        100,
        actors=[
            actorEntry(
                0,
                "p1",
                125,
                y=100,
                left_arm=((145, 140), (155, 140), (160, 180)),
                right_arm=((205, 140), (245, 140), (285, 140)),
                torso=((145, 220), (205, 220)),
            )
        ],
        balls=[ballItem(10, 250, 140)],
        camera={"state": "MEASURED", "fromTimestampMs": 0, "affine": [1, 0, 20, 0, 1, 0]},
    )
    r1 = engine.update(f1, "shot-0", goal_cues=cues)[0]
    m1 = r1["measurements"]
    assert r1["candidateId"] == r0["candidateId"]
    assert r1["goalCue"] == {"linkedGoalCandidateId": "goal-past", "deltaMs": 0}
    # 패닝 20픽셀 제거 후 순수 공 이동 30픽셀로 속력 300 확인
    assert m1["ballSpeed"]["value"] == pytest.approx(300.0)
    assert m1["ballSpeedDelta"]["state"] == "UNKNOWN"
    assert m1["ballDirectionChange"]["state"] == "UNKNOWN"
    # 선수는 패닝 20 외 5픽셀 이동으로 보정 속력 50 확인
    assert m1["actorCompensatedSpeed"]["value"] == pytest.approx(50.0)
    # 왼손목이 어깨 아래로 내려가 음수 상방 높이 확인
    assert m1["leftWristAboveShoulder"]["value"] == pytest.approx(-40.0)
    # 왼손목 보정 속도의 공 방향 단위 벡터 투영 음수 확인
    assert m1["leftArmTowardBallSpeed"]["state"] == "MEASURED"
    assert m1["leftArmTowardBallSpeed"]["value"] < 0
    # 셋째 표본에서 패닝 없이 공이 아래쪽으로 10픽셀 꺾이며 감속해 음수 변화량과 90도 굴절 확인
    f2 = sampleFrame(
        200,
        actors=[
            actorEntry(
                0,
                "p1",
                125,
                y=100,
                left_arm=((145, 140), (165, 140), (190, 180)),
                right_arm=((205, 140), (245, 140), (285, 140)),
                torso=((145, 220), (205, 220)),
            )
        ],
        balls=[ballItem(10, 250, 150)],
        camera={"state": "MEASURED", "fromTimestampMs": 100, "affine": [1, 0, 0, 0, 1, 0]},
    )
    r2 = engine.update(f2, "shot-0", goal_cues=cues)[0]
    m2 = r2["measurements"]
    assert r2["goalCue"] == {"linkedGoalCandidateId": "goal-near", "deltaMs": 5000}
    assert m2["ballSpeed"]["value"] == pytest.approx(100.0)
    assert m2["ballSpeedDelta"]["state"] == "MEASURED"
    assert m2["ballSpeedDelta"]["value"] == pytest.approx(-200.0)
    assert m2["ballDirectionChange"]["state"] == "MEASURED"
    assert m2["ballDirectionChange"]["value"] == pytest.approx(90.0)
    # 왼손목이 공 쪽 오른쪽으로 30픽셀 이동해 양수 접근 속도 확인
    assert m2["leftArmTowardBallSpeed"]["state"] == "MEASURED"
    assert m2["leftArmTowardBallSpeed"]["value"] > 0
    # 득점 단서가 10초 초과 미래에만 있으면 빈 연계 확인
    late_row = BallArmObservations(SOURCE_SHA).update(
        sampleFrame(0),
        "shot-0",
        goal_cues=[{"candidateId": "goal-late", "startMs": 10001, "endMs": 11000}],
    )[0]
    assert late_row["goalCue"] == {"linkedGoalCandidateId": None, "deltaMs": None}

# 모호한 복수 공 검출과 공 미검출 시 빈 프레임 관측 및 이력 초기화 확인
def test_ambiguous_ball_skipped():
    engine = BallArmObservations(SOURCE_SHA, compensated=True)
    # 첫 정상 프레임 관측 생성
    first = engine.update(
        sampleFrame(0, balls=[ballItem(10, 220, 140, score=0.92)]),
        "shot-0",
    )
    assert len(first) == 1
    # 점수 격차가 기준 미만인 복수 공 프레임은 빈 목록 반환 확인
    ambiguous = engine.update(
        sampleFrame(
            100,
            balls=[
                ballItem(10, 220, 140, score=0.84),
                ballItem(11, 400, 140, score=0.72),
            ],
            camera={"state": "MEASURED", "fromTimestampMs": 0, "affine": [1, 0, 0, 0, 1, 0]},
        ),
        "shot-0",
    )
    assert ambiguous == []
    # 공이 없는 프레임도 빈 목록 반환 확인
    absent = engine.update(
        sampleFrame(
            200,
            balls=[],
            camera={"state": "MEASURED", "fromTimestampMs": 100, "affine": [1, 0, 0, 0, 1, 0]},
        ),
        "shot-0",
    )
    assert absent == []
    # 격차가 충분한 복수 공 재등장 시 새 후보로 시작하고 직전 속도 미확인 유지 확인
    resumed = engine.update(
        sampleFrame(
            300,
            balls=[
                ballItem(10, 220, 140, score=0.91),
                ballItem(11, 500, 140, score=0.60),
            ],
            camera={"state": "MEASURED", "fromTimestampMs": 200, "affine": [1, 0, 0, 0, 1, 0]},
        ),
        "shot-0",
    )
    assert len(resumed) == 1
    assert resumed[0]["candidateId"] != first[0]["candidateId"]
    assert resumed[0]["measurements"]["ballSpeed"]["state"] == "UNKNOWN"
    assert resumed[0]["measurements"]["ballSpeed"]["reasons"] == ["PREVIOUS_SAMPLE_UNAVAILABLE"]

# 근접 반경 필터와 프레임당 서른두 명 상한 유지 확인
def test_proximity_frame_cap():
    # 가까운 선수와 반경 밖 먼 선수 분리 확인
    near_actor = actorEntry(0, "near", 100, y=100, width=80, height=100)
    far_actor = actorEntry(1, "far", 900, y=100, width=80, height=100)
    rows = BallArmObservations(SOURCE_SHA).update(
        sampleFrame(0, actors=[near_actor, far_actor], balls=[ballItem(50, 200, 150)]),
        "shot-0",
    )
    assert [row["participant"]["trackId"] for row in rows] == ["near"]
    # 서른다섯 명 모두 반경 안에 있을 때 가까운 서른두 명만 기록됨 확인
    crowd = [
        actorEntry(idx, f"p{idx:02d}", 100 + idx * 5, y=100, width=60, height=200)
        for idx in range(MAX_FRAME_CANDIDATES + 3)
    ]
    capped_rows = BallArmObservations(SOURCE_SHA).update(
        sampleFrame(0, actors=crowd, balls=[ballItem(99, 130, 200)]),
        "shot-0",
    )
    assert len(capped_rows) == MAX_FRAME_CANDIDATES
    kept_tracks = {row["participant"]["trackId"] for row in capped_rows}
    assert "p00" in kept_tracks
    assert f"p{MAX_FRAME_CANDIDATES + 2:02d}" not in kept_tracks

# 구조 검증의 부호 허용·비부호 음수 거부·사실 주장 차단 확인
def test_validation_guards():
    row = BallArmObservations(SOURCE_SHA).update(sampleFrame(0), "shot-0")[0]
    validation(row)
    # 부호 있는 측정 항목에 음수 값을 넣으면 통과 확인
    signed_row = deepcopy(row)
    for name in SIGNED_MEASUREMENTS:
        signed_row["measurements"][name] = {
            **signed_row["measurements"][name],
            "state": "MEASURED",
            "value": -25.0,
            "reasons": [],
        }
    validation(signed_row)
    # 비부호 측정 항목 음수 거부 확인
    neg_unsigned = deepcopy(row)
    neg_unsigned["measurements"]["ballToLeftPlayableArmDistance"]["value"] = -0.5
    with pytest.raises(ValueError, match="OBSERVATION_MEASUREMENT_INVALID"):
        validation(neg_unsigned)
    # 각도 180도 초과 거부 확인
    over_deg = deepcopy(row)
    over_deg["measurements"]["torsoTiltAngle"]["value"] = 181.0
    with pytest.raises(ValueError, match="OBSERVATION_MEASUREMENT_INVALID"):
        validation(over_deg)
    # 접촉이나 행위 유형 확정 주장 거부 확인
    bad_claim = deepcopy(row)
    bad_claim["contact"] = {"state": "CONFIRMED", "value": True, "reasons": []}
    with pytest.raises(ValueError, match="OBSERVATION_CLAIM_INVALID"):
        validation(bad_claim)
    # 잘못된 후보 식별자 접두사 거부 확인
    bad_id = deepcopy(row)
    bad_id["candidateId"] = "candidate-" + "0" * 64
    with pytest.raises(ValueError, match="OBSERVATION_RECORD_INVALID"):
        validation(bad_id)

# 핸드볼 인프라 확장의 형제 파일 게시·근거 연결·헤더와 요약 기록 확인
def test_enrichment_archive_evidence(tmp_path):
    # 기존 상호작용 확장 파일이 있어도 건드리지 않음 확인용 기준 파일 준비
    sibling = tmp_path / "interaction-observations.jsonl.gz"
    sibling_bytes = b"existing-interaction-archive"
    sibling.write_bytes(sibling_bytes)
    # 카메라 보정이 포함된 두 연속 프레임으로 원시 관측 파일 생성
    f0 = sampleFrame(
        0,
        balls=[ballItem(10, 220, 140)],
        camera={"state": "UNKNOWN", "reason": "FIRST_FRAME"},
    )
    f1 = sampleFrame(
        100,
        actors=[actorEntry(0, "p1", 220)],
        balls=[ballItem(10, 260, 140)],
        camera={"state": "MEASURED", "fromTimestampMs": 0, "affine": [1, 0, 20, 0, 1, 0]},
    )
    artifact = rawArchive(
        tmp_path,
        "perception.jsonl.gz",
        [{"kind": "HEADER", "sourceSha256": SOURCE_SHA}, f0, f1],
    )
    raw_before = (tmp_path / "perception.jsonl.gz").read_bytes()
    # 실제 프레임과 클립 증거 파일 생성
    frame_img = tmp_path / "frame-100.jpg"
    clip_vid = tmp_path / "clip-0-200.mp4"
    frame_img.write_bytes(b"frame-bytes")
    clip_vid.write_bytes(b"clip-bytes")
    ev = (
        Evidence(0, "FRAME", frame_img, 100, 100, 100),
        Evidence(0, "CLIP", clip_vid, 100, 0, 200),
    )
    shots = (Shot(0, 0, 1000),)
    cues = [{"candidateId": "goal-1", "startMs": 2100, "endMs": 2600}]
    # 핸드볼 확장 실행
    published = enrichment(tmp_path, artifact, SOURCE_SHA, shots, ev, goal_cues=cues)
    # 형제 경로 게시와 원시·상호작용 파일 불변 확인
    assert published["path"] == "ball-arm-observations.jsonl.gz"
    assert published["contentType"] == "application/gzip"
    out_path = tmp_path / published["path"]
    assert published["contentSha256"] == hashlib.sha256(out_path.read_bytes()).hexdigest()
    assert published["sizeBytes"] == out_path.stat().st_size
    assert (tmp_path / "perception.jsonl.gz").read_bytes() == raw_before
    assert sibling.read_bytes() == sibling_bytes
    # 아카이브 내부 헤더·관측·요약 및 근거 연결 검증
    rows = archiveRows(out_path)
    header = next(r for r in rows if r["kind"] == "BALL_ARM_OBSERVATION_HEADER")
    observations = [r for r in rows if r["kind"] == "BALL_ARM_OBSERVATION"]
    summary = rows[-1]
    assert header["schemaVersion"] == SCHEMA_V1
    assert header["method"] == METHOD
    assert header["admission"] == "NOT_ADMITTED"
    assert header["upstreamArtifactSha256"] == artifact["contentSha256"]
    assert len(observations) == 2
    for obs in observations:
        validation(obs)
        assert obs["coordinateSpace"] == SPACE_V2
        assert obs["upstream"]["artifactSha256"] == artifact["contentSha256"]
    # 첫 관측은 클립만 연결되고 둘째 관측은 프레임과 클립 모두 연결됨 확인
    assert [e["kind"] for e in observations[0]["evidence"]] == ["CLIP"]
    assert observations[0]["evidence"][0]["coversMeasurementWindow"] is True
    assert [e["kind"] for e in observations[1]["evidence"]] == ["FRAME", "CLIP"]
    assert observations[1]["evidence"][0]["coversMeasurementWindow"] is False
    assert observations[1]["evidence"][1]["coversMeasurementWindow"] is True
    assert observations[1]["goalCue"] == {"linkedGoalCandidateId": "goal-1", "deltaMs": 2000}
    assert observations[1]["measurements"]["ballSpeed"]["value"] == pytest.approx(200.0)
    assert summary["kind"] == "BALL_ARM_OBSERVATION_SUMMARY"
    assert summary["frameCount"] == 2
    assert summary["candidateCount"] == 1
    assert summary["observationCount"] == 2
    assert summary["truncated"] is False
    assert summary["typedIncidentCount"] == 0

# 원시 프레임을 확장한 뒤 원시 파일 해시를 뺀 핸드볼 행만 읽음
def handballRows(root, frames):
    root.mkdir()
    header = {"kind": "HEADER", "sourceSha256": SOURCE_SHA}
    artifact = rawArchive(root, "perception.jsonl.gz", [header, *frames])
    published = enrichment(root, artifact, SOURCE_SHA, (Shot(0, 0, 1000),), ())
    hashes = ("upstream", "upstreamArtifactSha256")
    return [
        {key: value for key, value in row.items() if key not in hashes}
        for row in archiveRows(root / published["path"])
        if row["kind"].startswith("BALL_ARM_OBSERVATION")
    ]

# 이월 쌍·자세·상태 키가 더해져도 핸드볼 관측이 그대로인지 확인
def test_carried_keys_unread(tmp_path):
    # 공 옆에 있지만 기존 자세가 없는 둘째 선수를 가진 두 프레임 구성
    actors = [actorEntry(0, "p1", 200), actorEntry(1, "p2", 320, pose_present=False)]
    frames = [sampleFrame(ms, actors=actors, balls=[ballItem(10, 300, 140)]) for ms in (0, 100)]
    _, spare = actorEntry(1, "p2", 320)
    # 둘째 선수의 자세를 이월 자세로만 더한 프레임 구성
    extra = {
        "carryPairs": [{"participants": [{"trackId": "p1"}, {"trackId": "p2"}]}],
        "carryPoses": [spare],
        "carryStatus": {"state": "COMPLETED", "omittedPairCount": 0, "reason": None},
    }
    carried = [{**frame, **extra} for frame in frames]
    # 같은 자세를 기존 자세로 넣은 대조 프레임 구성
    posed = [{**frame, "poses": [*frame["poses"], spare]} for frame in frames]
    plain = handballRows(tmp_path / "plain", frames)
    # 대조 결과는 달라지고 이월 키만 더한 결과는 완전히 같음 확인
    assert [row["kind"] for row in plain].count("BALL_ARM_OBSERVATION") == 4
    assert handballRows(tmp_path / "posed", posed) != plain
    assert handballRows(tmp_path / "carried", carried) == plain

# 핸드볼 인프라 확장의 예산 절단과 중복 확장 차단 확인
def test_enrichment_budget_duplicate(tmp_path, monkeypatch):
    # 원시 관측 파일 생성
    artifact = rawArchive(
        tmp_path,
        "perception.jsonl.gz",
        [{"kind": "HEADER", "sourceSha256": SOURCE_SHA}, sampleFrame(0), sampleFrame(100)],
    )
    shots = (Shot(0, 0, 1000),)
    # 행 예산을 1로 줄여 절단 기록 확인
    monkeypatch.setattr(handball_infra, "BUDGET_ROWS", 1)
    published = enrichment(tmp_path, artifact, SOURCE_SHA, shots, ())
    rows = archiveRows(tmp_path / published["path"])
    summary = rows[-1]
    assert summary["observationCount"] == 1
    assert summary["omittedObservationCount"] == 1
    assert summary["truncated"] is True
    # 이미 생성된 확장 파일 덮어쓰기 차단 확인
    with pytest.raises(FileExistsError):
        enrichment(tmp_path, artifact, SOURCE_SHA, shots, ())
    # 이미 확장된 파일을 입력으로 넘기면 중복 확장 거부 확인
    dup_dir = tmp_path / "dup"
    dup_dir.mkdir()
    dup_path = dup_dir / "source.jsonl.gz"
    dup_path.write_bytes((tmp_path / published["path"]).read_bytes())
    dup_artifact = {
        "path": "source.jsonl.gz",
        "contentType": "application/gzip",
        "contentSha256": hashlib.sha256(dup_path.read_bytes()).hexdigest(),
        "sizeBytes": dup_path.stat().st_size,
    }
    with pytest.raises(ValueError, match="OBSERVATION_ALREADY_ENRICHED"):
        enrichment(dup_dir, dup_artifact, SOURCE_SHA, shots, ())

# 경합·휘슬 집중 표본 간격 도우미의 기본 유지 및 15fps 선택 확인
def test_burst_interval(monkeypatch):
    monkeypatch.delenv("WORKER_PERCEPTION_INTERVAL_MS", raising=False)
    windows = ((2000, 6900),)
    # 기본 모드에서는 후보 구간이 있어도 기본 100ms 유지 확인
    assert burstInterval(windows) == 100
    assert burstInterval(windows, burst=False) == 100
    # 집중 모드여도 후보 구간이 비어 있으면 기본 100ms 유지 확인
    assert burstInterval(None, burst=True) == 100
    assert burstInterval((), burst=True) == 100
    # 집중 모드와 후보 구간이 함께 있을 때 67ms 선택 확인
    assert BURST_SAMPLE_INTERVAL_MS == 67
    assert burstInterval(windows, burst=True) == 67
    assert burstInterval(windows, default_ms=150, burst=True) == 67
    # 이미 더 촘촘한 기본 간격은 느리게 만들지 않음 확인
    assert burstInterval(windows, default_ms=50, burst=True) == 50
    # 허용 범위 밖 기본 간격 거부 확인
    with pytest.raises(ValueError, match="WORKER_PERCEPTION_INTERVAL_MS_INVALID"):
        burstInterval(windows, default_ms=40, burst=True)

# 자세 누락·저신뢰 관절·후발 근접 선수·구간 경계 분리 확인
def test_pose_absence_boundaries():
    # 자세가 없는 선수도 상자 높이는 측정하고 팔 측정은 미확인 보존 확인
    no_pose = sampleFrame(0, actors=[actorEntry(0, "p1", 200, pose_present=False)])
    row = BallArmObservations(SOURCE_SHA).update(no_pose, "shot-0")[0]
    validation(row)
    assert row["measurements"]["actorBoxHeight"]["value"] == pytest.approx(200.0)
    assert row["measurements"]["ballToLeftPlayableArmDistance"]["reasons"] == ["POSE_NOT_AVAILABLE"]
    # 낮은 관절 점수는 영이 아닌 점수 부족 사유로 보존 확인
    low_score = sampleFrame(0)
    for kp in low_score["poses"][0]["keypoints"]:
        if kp["name"] == "L_Wrist":
            kp["score"] = 0.2
    low_row = BallArmObservations(SOURCE_SHA).update(low_score, "shot-0")[0]
    assert low_row["measurements"]["ballToLeftPlayableArmDistance"]["reasons"] == [
        "KEYPOINT_SCORE_INSUFFICIENT"
    ]
    assert low_row["measurements"]["leftWristAboveShoulder"]["reasons"] == [
        "KEYPOINT_SCORE_INSUFFICIENT"
    ]
    # 공만 먼저 추적되고 다음 표본에 선수가 진입해도 시작 시각 계약 유지 확인
    engine = BallArmObservations(SOURCE_SHA, compensated=True)
    engine.update(
        sampleFrame(
            0,
            actors=[actorEntry(0, "p1", 900)],
            balls=[ballItem(10, 200, 140)],
            camera={"state": "UNKNOWN", "reason": "FIRST_FRAME"},
        ),
        "shot-0",
    )
    entered = engine.update(
        sampleFrame(
            100,
            actors=[actorEntry(0, "p1", 180)],
            balls=[ballItem(10, 220, 140)],
            camera={"state": "MEASURED", "fromTimestampMs": 0, "affine": [1, 0, 0, 0, 1, 0]},
        ),
        "shot-0",
    )[0]
    validation(entered)
    assert entered["startMs"] == 100
    assert entered["measurements"]["ballSpeed"]["value"] == pytest.approx(200.0)
    assert entered["measurements"]["ballSpeed"]["startMs"] == 100
    # 샷 변경과 시간 공백 초과 시 새 후보 식별자 분리 확인
    shot_next = engine.update(
        sampleFrame(
            200,
            actors=[actorEntry(0, "p1", 180)],
            balls=[ballItem(10, 230, 140)],
            camera={"state": "MEASURED", "fromTimestampMs": 100, "affine": [1, 0, 0, 0, 1, 0]},
        ),
        "shot-1",
    )[0]
    assert shot_next["candidateId"] != entered["candidateId"]
    gap_next = engine.update(
        sampleFrame(
            500,
            actors=[actorEntry(0, "p1", 180)],
            balls=[ballItem(10, 240, 140)],
            camera={"state": "MEASURED", "fromTimestampMs": 200, "affine": [1, 0, 0, 0, 1, 0]},
        ),
        "shot-1",
    )[0]
    assert gap_next["candidateId"] != shot_next["candidateId"]
    assert gap_next["measurements"]["ballSpeed"]["state"] == "UNKNOWN"

