from __future__ import annotations
from dataclasses import dataclass
from pathlib import Path
from unittest.mock import Mock
import cv2
import numpy as np
import pytest
from replay_video.domain.models import Candidate, Shot, VideoMetadata
from replay_video.infrastructure.candidates import candidates
from replay_video.infrastructure.evidence import evidence
from replay_video.infrastructure.hotspots import (
    EnergySample,
    PitchHotspot,
    bodiesSeparatedByGrass,
    frameEnergy,
    hotspotEpisodes,
    pitchHotspots,
    rawGrassMask,
)
from replay_video.infrastructure.perception import (
    EVIDENCE_REASON,
    REPLAY_SKIP_REASON,
    RESTART_KICK_REASON,
    PerceptionAdapter,
    candidateSpan,
    candidateWindows,
    hotspotCandidates,
    penaltyPrecedingCandidates,
)
from replay_video.infrastructure.pitch import (
    NON_PITCH_LABEL,
    PITCH_WIDE_LABEL,
    pitchShots,
    shotAngles,
    turfMask,
    turfRatio,
)
from replay_video.infrastructure.signals import Signal
from replay_video.infrastructure.tracking import goalPlaySpan, observations


@dataclass(frozen=True, slots=True)
class FakeDet:
    label: str
    box: tuple[float, float, float, float]


# 잔디색 바탕의 합성 경기장 화면 생성
def pitchFrame(width: int = 320, height: int = 180) -> np.ndarray:
    frame = np.zeros((height, width, 3), dtype=np.uint8)
    # 상단 관중석 어두운 배경과 하단 경기장 녹색 잔디 구성
    frame[:36, :] = (40, 30, 30)
    frame[36:, :] = (55, 150, 65)
    return frame

# 검정 단색의 비경기장 그래픽 화면 생성
def graphicFrame(width: int = 320, height: int = 180) -> np.ndarray:
    frame = np.zeros((height, width, 3), dtype=np.uint8)
    frame[:, :] = (160, 40, 20)
    return frame

# 테스트용 영상 메타데이터 생성
def sampleMeta(duration_ms: int = 600_000) -> VideoMetadata:
    return VideoMetadata(
        source=Path("sample.mp4"),
        duration_ms=duration_ms,
        width=1280,
        height=720,
        fps=30.0,
        frame_count=int(duration_ms * 30 / 1000),
        codec="h264",
    )

# 침식 잔디 마스크의 내부 보존과 상하단 가장자리 및 비경기 화면 차단 확인
def test_turf_mask() -> None:
    pitch = pitchFrame()
    interior, ratio, bbox = turfMask(pitch)
    assert ratio >= 0.70
    assert interior[100, 160] > 0
    # 화면 최상단과 최하단 여덟 줄은 침식 마스크에서 제외
    assert interior[2, 160] == 0
    assert interior[176, 160] == 0
    assert bbox[1] >= 30 and bbox[3] >= 170

    hsv = cv2.cvtColor(pitch, cv2.COLOR_BGR2HSV)
    assert turfRatio(hsv) >= 0.70

    graphic = graphicFrame()
    g_mask, g_ratio, _ = turfMask(graphic)
    assert g_ratio == 0.0
    assert int(np.count_nonzero(g_mask)) == 0
    assert turfRatio(cv2.cvtColor(graphic, cv2.COLOR_BGR2HSV)) == 0.0

# 샷별 잔디 비율 중앙값 분류와 비녹색 영상 안전 폴백 확인
def test_shot_angles() -> None:
    shot_list = (
        Shot(index=0, start_ms=0, end_ms=5_000),
        Shot(index=1, start_ms=5_000, end_ms=15_000),
        Shot(index=2, start_ms=15_000, end_ms=20_000),
    )
    samples = (
        (1_000, 0.05),
        (3_000, 0.08),
        (6_000, 0.55),
        (10_000, 0.62),
        (14_000, 0.48),
    )
    tagged = shotAngles(shot_list, samples)
    assert tagged[0].camera_angle == NON_PITCH_LABEL
    assert tagged[1].camera_angle == PITCH_WIDE_LABEL
    assert tagged[2].camera_angle is None
    assert tuple(item.index for item in pitchShots(tagged)) == (1,)

    # 녹색 샷이 전혀 없는 실내 영상은 전체 샷 유지
    indoor = shotAngles(shot_list, ((1_000, 0.0), (8_000, 0.0), (17_000, 0.0)))
    assert tuple(item.index for item in pitchShots(indoor)) == (0, 1, 2)

# 넓은 경기장 샷 존재 시 비경기장 변화 후보 제외와 미분류 영상 폴백 확인
def test_candidate_pitch_filter() -> None:
    meta = sampleMeta(30_000)
    raw_signals = (
        Signal(frame_index=60, timestamp_ms=2_000, score=0.80),
        Signal(frame_index=300, timestamp_ms=10_000, score=0.45),
    )
    tagged_shots = (
        Shot(index=0, start_ms=0, end_ms=5_000, camera_angle=NON_PITCH_LABEL),
        Shot(index=1, start_ms=5_000, end_ms=20_000, camera_angle=PITCH_WIDE_LABEL),
    )
    filtered = candidates(
        meta.source,
        meta,
        tagged_shots,
        sampler=lambda *_args, **_kw: raw_signals,
    )
    assert [item.anchor_ms for item in filtered] == [10_000]

    # 촬영 각도 미분류 샷은 기존 동작과 동일하게 모든 변화 후보 유지
    untagged_shots = (
        Shot(index=0, start_ms=0, end_ms=5_000),
        Shot(index=1, start_ms=5_000, end_ms=20_000),
    )
    fallback = candidates(
        meta.source,
        meta,
        untagged_shots,
        sampler=lambda *_args, **_kw: raw_signals,
    )
    assert [item.anchor_ms for item in fallback] == [2_000, 10_000]

# 격자 에너지의 클로즈업 차단과 벤치 착석 차단과 군중 상한과 실제 낙상 경합 포착 확인
def test_frame_energy_guards() -> None:
    mask, _, pbbox = turfMask(pitchFrame(320, 180))
    w, h = 640, 360

    # 클로즈업 선수(신장 40퍼센트)는 즉시 기각
    closeup = [
        FakeDet("person", (100, 100, 160, 260)),
        FakeDet("person", (220, 110, 280, 260)),
    ]
    e_close, _, _, _, prev_close = frameEnergy(closeup, mask, pbbox, w, h, None)
    assert e_close == 0.0 and prev_close is None

    # 벤치에 나란히 앉은 여러 사람(모두 가로로 넓고 서 있는 선수 없음)은 낙상 오탐 차단
    seated_only = [
        FakeDet("person", (180, 210, 230, 250)),
        FakeDet("person", (235, 210, 285, 250)),
        FakeDet("person", (290, 210, 340, 250)),
    ]
    e_bench, f_bench, _, _, _ = frameEnergy(seated_only, mask, pbbox, w, h, None)
    assert e_bench == 0.0 and f_bench == 0

    # 서 있는 선수 바로 옆 쓰러진 선수는 경합 낙상으로 정확히 포착
    fall_duel = [
        FakeDet("person", (260, 205, 310, 245)),
        FakeDet("person", (305, 190, 330, 248)),
        FakeDet("person", (420, 190, 445, 248)),
    ]
    e_fall, f_fall, _, _, _ = frameEnergy(fall_duel, mask, pbbox, w, h, None)
    assert e_fall >= 3.5 and f_fall >= 1

    # 서 있는 군중 8명 밀집은 공 근접이 있어도 격자 충돌 상한으로 폭증 차단
    crowd = [FakeDet("person", (280 + i * 3, 190, 305 + i * 3, 250)) for i in range(8)]
    crowd.append(FakeDet("sports ball", (296, 225, 304, 233)))
    e_crowd, _, b_crowd, c_crowd, _ = frameEnergy(crowd, mask, pbbox, w, h, None)
    assert e_crowd <= 6.5
    assert b_crowd >= 1 and c_crowd >= 1

    # 직전 프레임 대비 급접근하는 2인 충돌 포착 확인
    prev_pair = [(200.0, 190.0, 224.0, 248.0), (290.0, 190.0, 314.0, 248.0)]
    cur_pair = [
        FakeDet("person", (240, 190, 264, 248)),
        FakeDet("person", (262, 190, 286, 248)),
    ]
    e_clash, _, _, c_clash, _ = frameEnergy(cur_pair, mask, pbbox, w, h, prev_pair)
    assert e_clash >= 1.9 and c_clash >= 1

# 열점 병합의 다중 프레임 우선과 휘슬 가산과 샷 경계 및 12초 상한 제한 확인
def test_hotspot_episodes() -> None:
    shots = (
        Shot(index=1, start_ms=80_000, end_ms=92_000, camera_angle=PITCH_WIDE_LABEL),
        Shot(index=2, start_ms=100_000, end_ms=130_000, camera_angle=PITCH_WIDE_LABEL),
    )
    records = (
        # 단발 1프레임 스파이크
        EnergySample(ts_ms=105_000, shot_index=2, energy=4.5, falls=0, ball_duels=0, clashes=2),
        # 다중 프레임 낙상 및 휘슬 인접 사건
        EnergySample(ts_ms=84_000, shot_index=1, energy=3.6, falls=1, ball_duels=1, clashes=2),
        EnergySample(ts_ms=85_000, shot_index=1, energy=4.5, falls=1, ball_duels=1, clashes=3),
        EnergySample(ts_ms=86_000, shot_index=1, energy=3.8, falls=0, ball_duels=1, clashes=2),
    )
    whistles = [{"kind": "WHISTLE", "startMs": 88_000, "endMs": 88_600}]
    episodes = hotspotEpisodes(records, audio_cues=whistles, shots=shots, duration_ms=200_000)
    assert len(episodes) == 2
    assert episodes[0].shot_index == 1
    assert episodes[0].score > episodes[1].score
    assert "PITCH_HOTSPOT_FALL" in episodes[0].reasons
    assert "PITCH_HOTSPOT_BALL_DUEL" in episodes[0].reasons
    # 샷 경계 내부 클램프와 최대 길이 12초 이하 확인
    assert episodes[0].start_ms >= 80_000
    assert episodes[0].end_ms <= 92_000
    assert episodes[0].end_ms - episodes[0].start_ms <= 12_000

# 지연 득점 자막의 직전 넓은 경기장 샷 역추적과 앞선 샷 혼입 차단 확인
def test_goal_play_span() -> None:
    shots = (
        Shot(index=106, start_ms=500_000, end_ms=508_500, camera_angle=PITCH_WIDE_LABEL),
        Shot(index=107, start_ms=509_000, end_ms=520_000, camera_angle=PITCH_WIDE_LABEL),
        Shot(index=108, start_ms=520_500, end_ms=522_500, camera_angle=NON_PITCH_LABEL),
        Shot(index=109, start_ms=522_520, end_ms=526_000, camera_angle=PITCH_WIDE_LABEL),
        Shot(index=110, start_ms=526_020, end_ms=532_500, camera_angle=NON_PITCH_LABEL),
        Shot(index=126, start_ms=620_000, end_ms=628_000, camera_angle=NON_PITCH_LABEL),
        Shot(index=127, start_ms=629_000, end_ms=638_000, camera_angle=PITCH_WIDE_LABEL),
    )
    # 지연 자막(08:53)이 짧은 세리머니 컷을 건너뛰고 실제 골 샷(08:29~08:40)을 역추적 확인
    delayed_cue = {"startMs": 533_000, "endMs": 535_000}
    start_3, end_3, anchor_3 = goalPlaySpan(delayed_cue, shots, 740_000)
    assert start_3 == 509_000
    assert end_3 == 537_000
    assert 509_000 <= anchor_3 <= 520_000
    assert end_3 - start_3 <= 29_500

    # 10:43 자막이 shot 127(10:29~10:38) 경계에서 멈춰 무관한 앞선 샷(10:27) 미혼입 확인
    cue_4 = {"startMs": 643_000, "endMs": 645_000}
    start_4, end_4, anchor_4 = goalPlaySpan(cue_4, shots, 740_000)
    assert start_4 == 629_000
    assert end_4 == 647_000
    assert 629_000 <= anchor_4 <= 638_000

    # 샷 정보가 비어 있으면 기존 기본 오프셋 폴백 유지
    fb_start, fb_end, fb_anchor = goalPlaySpan(cue_4, (), 740_000)
    assert (fb_start, fb_end, fb_anchor) == (629_000, 647_000, 643_000)

    # observations 병합 결과에 샷 정렬 범위와 라이브 대표 시각 반영 확인
    meta = sampleMeta(740_000)
    merged = observations((), meta, {"broadcast_cues": [delayed_cue]}, shots=shots)
    assert len(merged) == 1
    assert merged[0].start_ms == 509_000
    assert merged[0].anchor_ms == anchor_3

# 열점 후보 우선순위 배치와 라이브 골 전개 관측 창과 비득점 영상 퍼널 연결 확인
def test_hotspot_funnel(tmp_path: Path) -> None:
    meta = sampleMeta(600_000)
    spots = (
        PitchHotspot(
            start_ms=83_000,
            end_ms=91_000,
            peak_ms=86_000,
            shot_index=1,
            score=10.5,
            max_energy=4.5,
            falls=2,
            ball_duels=1,
            clashes=3,
            reasons=("PITCH_HOTSPOT", "PITCH_HOTSPOT_FALL", "PITCH_HOTSPOT_BALL_DUEL"),
        ),
        PitchHotspot(
            start_ms=200_000,
            end_ms=206_000,
            peak_ms=203_000,
            shot_index=2,
            score=6.2,
            max_energy=3.0,
            falls=0,
            ball_duels=1,
            clashes=1,
            reasons=("PITCH_HOTSPOT", "PITCH_HOTSPOT_BALL_DUEL"),
        ),
    )
    motion_cand = Candidate(
        index=1,
        category="OTHER",
        start_ms=10_000,
        end_ms=13_000,
        anchor_ms=11_500,
        confidence=0.9,
        camera_sufficiency="MEDIUM",
        reasons=("motion_spike",),
        shot_indices=(0,),
    )
    goal_cand = Candidate(
        index=2,
        category="OTHER",
        start_ms=509_000,
        end_ms=537_000,
        anchor_ms=516_500,
        confidence=0.0,
        camera_sufficiency="MEDIUM",
        reasons=("broadcast_goal_graphic",),
        shot_indices=(107,),
        broadcast_cue={"startMs": 533_000, "endMs": 535_000},
    )
    combined = hotspotCandidates((motion_cand, goal_cand), spots, meta.duration_ms)
    fall_cand = next(item for item in combined if "PITCH_HOTSPOT_FALL" in item.reasons)
    duel_cand = next(
        item
        for item in combined
        if "PITCH_HOTSPOT_BALL_DUEL" in item.reasons and "PITCH_HOTSPOT_FALL" not in item.reasons
    )
    # 강한 낙상 열점은 클립 근거 사유를 보장하고 일반 공 경합은 2단계 검증 후 선별
    assert EVIDENCE_REASON in fall_cand.reasons
    assert EVIDENCE_REASON not in duel_cand.reasons

    # 샷 정렬된 득점 후보는 지연 자막이 아닌 라이브 전개 기준 시각 주변을 정밀 탐색
    goal_span = candidateSpan(goal_cand, meta.duration_ms, 1_500)
    assert goal_span == (512_500, 519_500)

    # 제한된 12초 예산에서 열점 낙상 후보가 단순 motion_spike보다 우선 선택됨 확인
    windows = candidateWindows(combined, meta.duration_ms, max_total_ms=12_000)
    assert windows == ((83_000, 91_000),)

    # 득점 자막이 전혀 없는 영상에서 PerceptionAdapter가 열점 탐색 구간을 정밀 관측에 전달 확인
    captured: dict[str, object] = {}
    artifact_file = tmp_path / "perception" / "raw.jsonl.gz"
    artifact_file.parent.mkdir(parents=True, exist_ok=True)
    artifact_file.write_bytes(b"gz")

    # 전달된 관측 구간 기록과 고정 실행 요약 반환
    def fakeObserve(source: Path, output: Path, **kwargs: object) -> dict[str, object]:
        captured["windows"] = kwargs.get("windows")
        return {
            "schemaVersion": "perception-run-v1",
            "sourceSha256": "a" * 64,
            "processingStatus": "COMPLETE",
            "coverage": {"processedSamples": 10, "expectedSamples": 10},
            "models": [],
            "artifact": {
                "path": str(artifact_file),
                "contentType": "application/gzip",
                "sizeBytes": 2,
                "contentSha256": "b" * 64,
            },
            "summary": {"truncated": False, "reasons": []},
            "links": [],
            "observations": [],
            "interactions": [],
        }

    shots = (Shot(index=1, start_ms=80_000, end_ms=95_000, camera_angle=PITCH_WIDE_LABEL),)
    adapter = PerceptionAdapter(
        observe=fakeObserve,
        scope="candidates",
        hotspot_scan=lambda *_args, **_kw: spots[:1],
    )
    out = adapter(meta.source, tmp_path, meta, (), shots)
    assert captured["windows"] == ((83_000, 91_000),)
    assert any("PITCH_HOTSPOT_FALL" in item.reasons for item in out.candidates)

# 짧은 단독 경합이 길게 이어지는 밀집 장면보다 앞서는 순위와 6초 창 상한 확인
def test_hotspot_duel_rank() -> None:
    shots = (
        Shot(index=1, start_ms=0, end_ms=20_000, camera_angle=PITCH_WIDE_LABEL),
        Shot(index=2, start_ms=30_000, end_ms=40_000, camera_angle=PITCH_WIDE_LABEL),
    )
    # 여러 선수가 계속 몰린 세트피스 밀집 표본 준비
    crowd = tuple(
        EnergySample(ts_ms=2_000 + 1_000 * step, shot_index=1, energy=5.0, falls=0, ball_duels=1, clashes=3)
        for step in range(8)
    )
    # 두 선수와 공만 얽힌 짧은 단독 경합 표본 준비
    duel = (
        EnergySample(ts_ms=33_000, shot_index=2, energy=5.0, falls=0, ball_duels=1, clashes=1),
        EnergySample(ts_ms=34_000, shot_index=2, energy=4.0, falls=0, ball_duels=1, clashes=0),
    )
    episodes = hotspotEpisodes((*crowd, *duel), shots=shots, duration_ms=60_000)
    assert len(episodes) == 2
    assert episodes[0].shot_index == 2
    assert all(item.end_ms - item.start_ms <= 6_000 for item in episodes)

# 지속 가중이 없는 점수 척도에서 낙상 열점의 클립 근거 보장 확인
def test_fall_hotspot_clip() -> None:
    meta = sampleMeta(600_000)
    spot = PitchHotspot(
        start_ms=552_600,
        end_ms=558_500,
        peak_ms=555_600,
        shot_index=115,
        score=6.5,
        max_energy=4.5,
        falls=2,
        ball_duels=2,
        clashes=1,
        reasons=("PITCH_HOTSPOT", "PITCH_HOTSPOT_FALL", "PITCH_HOTSPOT_BALL_DUEL", "PITCH_HOTSPOT_CLASH"),
    )
    result = hotspotCandidates((), (spot,), meta.duration_ms)
    assert len(result) == 1
    assert EVIDENCE_REASON in result[0].reasons

# 정밀 관측 표시가 없는 열점 후보의 클립 근거 보장 확인
def test_hotspot_clip_target(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    source = tmp_path / "source.mp4"
    meta = sampleMeta(600_000)
    # 기본 클립 예산을 모두 차지하는 관측 근거 필수 후보 아홉 개 준비
    marked = tuple(
        Candidate(
            index,
            "OTHER",
            index * 10_000,
            index * 10_000 + 4_000,
            index * 10_000 + 2_000,
            0.9,
            "MEDIUM",
            (EVIDENCE_REASON,),
            (),
        )
        for index in range(9)
    )
    # 요약 절단으로 정밀 관측 표시를 받지 못한 뒤쪽 낙상 열점 후보 준비
    spot = Candidate(
        9,
        "OTHER",
        409_412,
        415_412,
        412_000,
        0.39,
        "MEDIUM",
        ("PITCH_HOTSPOT", "PITCH_HOTSPOT_FALL"),
        (),
    )
    # 열점 사유가 없는 일반 변화 후보 준비
    plain = Candidate(10, "OTHER", 500_000, 504_000, 502_000, 0.95, "MEDIUM", (), ())
    # 실제 프레임 추출과 클립 인코딩 대신 호출 기록 대역 연결
    monkeypatch.setattr(
        "replay_video.infrastructure.evidence.frame",
        Mock(side_effect=lambda _source, _target, timestamp: timestamp),
    )
    monkeypatch.setattr("replay_video.infrastructure.evidence.clip", Mock())
    result = evidence(source, tmp_path / "result", meta, (*marked, spot, plain))
    clips = {item.candidate_index for item in result if item.kind == "CLIP"}
    # 열점 후보는 예산 소진과 무관하게 클립을 받고 일반 후보는 잔여 예산만 사용
    assert spot.index in clips
    assert plain.index not in clips

# 두 선수 몸 사이 녹색 잔디 분리 필터와 낙상 비율 강화 확인
def test_grass_separation_and_stricter_fall() -> None:
    bgr = pitchFrame(320, 180)
    green = rawGrassMask(bgr)
    mask, _, pbbox = turfMask(bgr)
    w, h = 640, 360
    # 상자가 가까워도 몸 사이가 녹색 잔디 띠로 분리된 비접촉 쌍 제외
    separated = [
        FakeDet("person", (200, 190, 224, 250)),
        FakeDet("person", (232, 190, 256, 250)),
    ]
    assert bodiesSeparatedByGrass(green, separated[0].box, separated[1].box, w, h) is True
    e_sep, _, _, c_sep, _ = frameEnergy(
        separated,
        mask,
        pbbox,
        w,
        h,
        [(160.0, 190.0, 184.0, 250.0), (272.0, 190.0, 296.0, 250.0)],
        raw_green=green,
    )
    assert c_sep == 0 and e_sep == 0.0

    # 상자 세로/가로 비 1.05인 살짝 숙인 자세는 FALL 제외
    bent_pass = [
        FakeDet("person", (260, 185, 320, 248)),
        FakeDet("person", (325, 190, 350, 248)),
    ]
    _, f_bent, _, _, _ = frameEnergy(bent_pass, mask, pbbox, w, h, None)
    assert f_bent == 0

# 리플레이 샷 제외와 장기 중단 뒤 PK 휘슬 역추적 및 Tier 0 예산 우선 배정 확인
def test_replay_skip_penalty_backtrack_and_budget(monkeypatch: pytest.MonkeyPatch) -> None:
    shots = (
        Shot(0, 0, 10_000, camera_angle=PITCH_WIDE_LABEL, is_replay=False),
        Shot(1, 10_000, 18_000, camera_angle=NON_PITCH_LABEL),
        Shot(2, 18_000, 28_000, camera_angle=PITCH_WIDE_LABEL, is_replay=False),
        Shot(3, 30_000, 40_000, camera_angle=PITCH_WIDE_LABEL, is_replay=True),
    )
    kick_cand = Candidate(1, "OTHER", 21_000, 25_000, 23_000, 0.7, "MEDIUM", ("WHISTLE_CUE",), (2,))
    replay_cand = Candidate(2, "OTHER", 31_000, 37_000, 34_000, 0.9, "MEDIUM", (REPLAY_SKIP_REASON, "PITCH_HOTSPOT_FALL"), (3,))
    var_cand = Candidate(3, "OTHER", 50_000, 62_000, 56_000, 0.75, "HIGH", ("BROADCAST_VAR_OVERLAY", EVIDENCE_REASON), (0,))
    backtracked = penaltyPrecedingCandidates(
        (kick_cand, replay_cand, var_cand),
        [{"kind": "WHISTLE_LIKE_AUDIO", "startMs": 23_000, "endMs": 23_400}],
        shots,
        100_000,
    )
    tagged_kick = next(item for item in backtracked if item.index == 1)
    assert RESTART_KICK_REASON in tagged_kick.reasons
    origin = next(item for item in backtracked if "PENALTY_PRECEDING_PLAY" in item.reasons)
    assert origin.start_ms == 0 and origin.end_ms == 10_000

    # 25초 예산에서 VAR과 PK 원인이 리플레이 후보보다 먼저 선택되는지 확인
    windows = candidateWindows(backtracked, 100_000, max_total_ms=25_000, padding_ms=0, shots=shots)
    assert windows is not None
    assert any(start <= 56_000 <= end for start, end in windows)
    assert any(start <= 5_000 <= end for start, end in windows)
    assert not any(start <= 34_000 <= end for start, end in windows)

    # 리플레이 샷이 제외되고 비리플레이 샷만 열점 샘플러로 전달되는지 확인
    seen_ranges: list[list[tuple[int, int, int]]] = []

    def spySamples(_av, _hw, _src, _meta, ranges, *_args):
        seen_ranges.append(list(ranges))
        return iter(())

    monkeypatch.setattr("replay_video.infrastructure.hotspots.optionalAv", lambda: (object(), None))
    monkeypatch.setattr("replay_video.infrastructure.hotspots.avSamples", spySamples)
    pitchHotspots(Path("dummy.mp4"), sampleMeta(45_000), (shots[0], shots[3]), Mock())
    assert seen_ranges == [[(0, 10_000, 0)]]
