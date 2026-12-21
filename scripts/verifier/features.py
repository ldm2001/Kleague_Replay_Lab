from __future__ import annotations
from collections.abc import Mapping, Sequence
import math
from typing import Any

# 44종 물리 정규화 시계열 피처의 고정 순서 정의
FEATURE_NAMES: tuple[str, ...] = (
    # A. 3D 피치·근접 밀도 (8)
    "close_frames",
    "close_ms",
    "min_pitch_m",
    "p10_pitch_m",
    "pitch_approach_mps",
    "min_gap_ratio",
    "overlap_frames",
    "pitch_valid_ratio",
    # B. 충돌 충격·급감속 (8)
    "max_speed_ratio",
    "max_decel_ratio",
    "max_radial_ratio",
    "speed_drop_a",
    "speed_drop_b",
    "asym_speed_drop",
    "min_dist_decel_lag_ms",
    "active_motion_ratio",
    # C. 접촉 연계 자세 붕괴 (8)
    "contact_tilt_deg",
    "post_contact_tilt_deg",
    "tilt_jump_deg",
    "height_drop_ratio",
    "pitch_at_max_tilt_m",
    "fall_frames",
    "both_tilt_deg",
    "tilt_asym_deg",
    # D. 상체·하체 동작 신호 (10)
    "min_wrist_torso_ratio",
    "wrist_near_frames",
    "min_elbow_deg",
    "max_arm_reach_ratio",
    "max_wrist_radial_ratio",
    "min_limb_gap_ratio",
    "min_knee_deg",
    "max_ankle_ratio",
    "holding_frames",
    "push_tackle_frames",
    # E. 공·위치·팀·음향 문맥 (10)
    "min_ball_ratio",
    "ball_speed_ratio",
    "ball_dir_change_deg",
    "ball_depart_ratio",
    "box_margin_m",
    "goal_line_dist_m",
    "has_outlier_team",
    "has_whistle",
    "whistle_offset_ms",
    "has_goal_cue",
)

# 피처별 한글 근거 설명 라벨 사전 정의
FEATURE_LABELS: dict[str, str] = {
    "close_frames": "근접 동시 프레임 수",
    "close_ms": "근접 지속 시간",
    "min_pitch_m": "최소 3D 피치 거리",
    "p10_pitch_m": "하위 10% 3D 거리",
    "pitch_approach_mps": "3D 급접근 속도",
    "min_gap_ratio": "최소 화면 간격 비율",
    "overlap_frames": "몸통 겹침 프레임 수",
    "pitch_valid_ratio": "피치 보정 신뢰 비율",
    "max_speed_ratio": "최대 이동 속도 비율",
    "max_decel_ratio": "최대 급감속 비율",
    "max_radial_ratio": "상대 방향 접근 속도",
    "speed_drop_a": "접촉 직후 선수A 감속",
    "speed_drop_b": "접촉 직후 선수B 감속",
    "asym_speed_drop": "양 선수 감속 비대칭",
    "min_dist_decel_lag_ms": "최근접·급감속 시차",
    "active_motion_ratio": "고속 전개 프레임 비율",
    "contact_tilt_deg": "근접 시 최대 상체 기울기",
    "post_contact_tilt_deg": "접촉 직후 최대 기울기",
    "tilt_jump_deg": "접촉 전후 기울기 급증",
    "height_drop_ratio": "접촉 직후 키 축소 비율",
    "pitch_at_max_tilt_m": "최대 기울기 시점 3D 거리",
    "fall_frames": "낙상 의심 프레임 수",
    "both_tilt_deg": "동반 기울기 최대값",
    "tilt_asym_deg": "기울기 비대칭 최대값",
    "min_wrist_torso_ratio": "손목-몸통 최소 거리 비율",
    "wrist_near_frames": "손목 근접 프레임 수",
    "min_elbow_deg": "최소 팔꿈치 각도",
    "max_arm_reach_ratio": "최대 팔 뻗음 비율",
    "max_wrist_radial_ratio": "손목 밀기 접근 속도",
    "min_limb_gap_ratio": "하체-상대 최소 간격",
    "min_knee_deg": "최소 무릎 각도",
    "max_ankle_ratio": "발목 상승 높이 비율",
    "holding_frames": "잡기 동작 프레임 수",
    "push_tackle_frames": "밀기·태클 동작 프레임 수",
    "min_ball_ratio": "발-공 최소 거리 비율",
    "ball_speed_ratio": "공 최대 속도 비율",
    "ball_dir_change_deg": "공 방향 꺾임 각도",
    "ball_depart_ratio": "접촉 직후 공 이탈 가속",
    "box_margin_m": "페널티박스 경계 여백",
    "goal_line_dist_m": "골라인까지 거리",
    "has_outlier_team": "GK·심판 이상치 참여",
    "has_whistle": "전후 휘슬 감지 여부",
    "whistle_offset_ms": "최근접 대비 휘슬 시차",
    "has_goal_cue": "득점 방송 단서 중첩",
}

# 신뢰할 수 있는 피치 재투영 오차 상한 정의
PITCH_REPROJ_MAX_PX = 10.0
# 표준 피치 길이 미터 정의
PITCH_LENGTH_M = 105.0

# 측정 항목 사전에서 유한 실측 수치 추출
def rowValue(row: Mapping[str, Any], key: str) -> float | None:
    measurements = row.get("measurements")
    if not isinstance(measurements, Mapping):
        return None
    # 측정 상태가 MEASURED인 항목만 채택
    item = measurements.get(key)
    if not isinstance(item, Mapping) or item.get("state") != "MEASURED":
        return None
    # 정수나 실수이면서 유한한 값만 반환
    val = item.get("value")
    if type(val) not in (int, float) or not math.isfinite(val):
        return None
    return float(val)

# 신뢰 재투영 오차 이내의 피치 측정값 추출
def pitchValue(row: Mapping[str, Any], key: str) -> float | None:
    # 재투영 오차가 없거나 허용 상한을 넘으면 미채택
    err = rowValue(row, "pitchReprojErrorPx")
    if err is None or err > PITCH_REPROJ_MAX_PX:
        return None
    return rowValue(row, key)

# 유한 값 목록에서 분위수 계산
def quantile(values: Sequence[float], q: float) -> float | None:
    if not values:
        return None
    # 정렬 뒤 인접한 두 값의 선형 보간
    ordered = sorted(values)
    idx = max(0.0, min(1.0, q)) * (len(ordered) - 1)
    lo = int(math.floor(idx))
    hi = int(math.ceil(idx))
    if lo == hi:
        return ordered[lo]
    frac = idx - lo
    return ordered[lo] * (1.0 - frac) + ordered[hi] * frac

# 유한 값 목록의 평균 반환
def meanValue(values: Sequence[float]) -> float | None:
    if not values:
        return None
    return sum(values) / len(values)

# 관측 한 행에서 두 참여자의 평균 바운딩박스 높이 산출
def boxHeight(row: Mapping[str, Any]) -> float | None:
    ha = rowValue(row, "aBoxHeight")
    hb = rowValue(row, "bBoxHeight")
    # 4픽셀 이하 높이는 잡음으로 제외
    vals = [v for v in (ha, hb) if v is not None and v > 4.0]
    if not vals:
        return None
    return sum(vals) / len(vals)

# 관측 한 행의 근접 접촉 여부 판단
def nearRow(row: Mapping[str, Any], ref_h: float | None) -> bool:
    # 피치 거리가 있으면 1.8미터 이하를 근접으로 판단
    p_dist = pitchValue(row, "pitchFootDistanceM")
    if p_dist is not None:
        return p_dist <= 1.8
    # 피치 거리가 없으면 상자 간격을 기준 키의 0.45배 또는 24픽셀과 비교
    gap = rowValue(row, "boxGap")
    if gap is None:
        return False
    if ref_h is not None and ref_h > 4.0:
        return gap <= 0.45 * ref_h
    return gap <= 24.0

# 두 추적 조각의 팀 라벨이 동일 팀인지 확인
def sameTeam(
    track_a: str | None,
    track_b: str | None,
    track_teams: Mapping[str, str] | None,
) -> bool:
    # 팀 배정이나 추적 식별자가 없으면 같은 팀으로 보지 않음
    if not track_teams or not track_a or not track_b:
        return False
    ta = track_teams.get(track_a)
    tb = track_teams.get(track_b)
    # 미배정과 이상치 라벨은 비교 제외
    if not ta or not tb or ta == "OUTLIER" or tb == "OUTLIER":
        return False
    return ta == tb

# 후보 구간 내 가장 핵심적인 상호작용 참여자 쌍 선별
def primaryPair(
    rows: Sequence[Mapping[str, Any]],
    track_teams: Mapping[str, str] | None,
) -> tuple[tuple[str, str] | None, list[Mapping[str, Any]]]:
    # 같은 팀을 뺀 추적 쌍별 관측 행 묶음 구성
    groups: dict[tuple[str, str], list[Mapping[str, Any]]] = {}
    for row in rows:
        pa = row.get("participantA")
        pb = row.get("participantB")
        if not isinstance(pa, Mapping) or not isinstance(pb, Mapping):
            continue
        ta = str(pa.get("trackId") or "")
        tb = str(pb.get("trackId") or "")
        if not ta or not tb:
            continue
        if sameTeam(ta, tb, track_teams):
            continue
        # 순서와 무관한 쌍 식별용 정렬 키 생성
        key = (ta, tb) if ta <= tb else (tb, ta)
        groups.setdefault(key, []).append(row)
    if not groups:
        return None, []
    # 근접 프레임·최소 피치 거리·최대 기울기·행 수로 쌍 점수 계산
    best_key: tuple[str, str] | None = None
    best_score = -1.0
    for key, pair_rows in groups.items():
        heights = [h for r in pair_rows if (h := boxHeight(r)) is not None]
        ref_h = meanValue(heights)
        close_n = sum(1 for r in pair_rows if nearRow(r, ref_h))
        p_dists = [d for r in pair_rows if (d := pitchValue(r, "pitchFootDistanceM")) is not None]
        min_p = min(p_dists) if p_dists else None
        tilts = [
            max(v for v in (rowValue(r, "aTorsoTiltAngle"), rowValue(r, "bTorsoTiltAngle")) if v is not None)
            for r in pair_rows
            if rowValue(r, "aTorsoTiltAngle") is not None or rowValue(r, "bTorsoTiltAngle") is not None
        ]
        max_tilt = max(tilts) if tilts else 0.0
        # 3미터 안쪽일수록 커지는 거리 가산점
        dist_bonus = max(0.0, 3.0 - min_p) * 3.0 if min_p is not None else 0.0
        score = close_n * 4.0 + dist_bonus + (max_tilt / 20.0) + min(len(pair_rows), 20) * 0.2
        if score > best_score:
            best_score = score
            best_key = key
    # 최고 점수 쌍의 행을 시각순으로 반환
    selected = sorted(groups[best_key], key=lambda item: int(item.get("endMs", 0)))
    return best_key, selected

# 한 관측 행에서 선수 A·B의 보정 속도 반환
def pairSpeeds(row: Mapping[str, Any]) -> tuple[float | None, float | None]:
    sa = rowValue(row, "participantACompensatedSpeed")
    sb = rowValue(row, "participantBCompensatedSpeed")
    # 보정 속도가 없으면 미보정 속도로 대체
    if sa is None:
        sa = rowValue(row, "participantASpeed")
    if sb is None:
        sb = rowValue(row, "participantBSpeed")
    return sa, sb

# 후보 구간 관측 행과 문맥에서 44종 물리 정규화 피처 딕셔너리 생성
def featureSet(
    rows: Sequence[Mapping[str, Any]],
    *,
    start_ms: int,
    end_ms: int,
    track_teams: Mapping[str, str] | None = None,
    whistle_times_ms: Sequence[int] = (),
    has_goal_cue: bool = False,
) -> tuple[dict[str, float | None], dict[str, Any]]:
    # 주 상호작용 쌍과 시각순 관측 행 선별
    pair_key, seq = primaryPair(rows, track_teams)
    # 후보 시각 중심을 기본 기준 시각으로 설정
    anchor_ms = (start_ms + end_ms) // 2
    # 주 쌍이 없으면 집계 피처는 0으로 두고 나머지는 결측으로 반환
    if not seq:
        # 구간 주변 휘슬 여부와 구간 중앙 대비 시각 차이 계산
        near_whistles = [w for w in whistle_times_ms if start_ms - 1_000 <= w <= end_ms + 4_000]
        has_w = 1.0 if near_whistles else 0.0
        w_off = float(min(near_whistles, key=lambda w: abs(w - anchor_ms)) - anchor_ms) if near_whistles else None
        empty: dict[str, float | None] = {name: None for name in FEATURE_NAMES}
        empty["close_frames"] = 0.0
        empty["close_ms"] = 0.0
        empty["overlap_frames"] = 0.0
        empty["pitch_valid_ratio"] = 0.0
        empty["active_motion_ratio"] = 0.0
        empty["fall_frames"] = 0.0
        empty["wrist_near_frames"] = 0.0
        empty["holding_frames"] = 0.0
        empty["push_tackle_frames"] = 0.0
        empty["has_outlier_team"] = 0.0
        empty["has_whistle"] = has_w
        empty["whistle_offset_ms"] = w_off
        empty["has_goal_cue"] = 1.0 if has_goal_cue else 0.0
        return empty, {"pair": None, "frameCount": 0, "peakMs": anchor_ms}

    # 기준 키는 평균 상자 높이이고 없으면 60픽셀 사용
    heights = [h for r in seq if (h := boxHeight(r)) is not None]
    ref_h = meanValue(heights) or 60.0
    n_seq = len(seq)

    # 최근접 기준 시각 결정
    scored_rows: list[tuple[float, int, Mapping[str, Any]]] = []
    for r in seq:
        t_ms = int(r.get("endMs", anchor_ms))
        p_d = pitchValue(r, "pitchFootDistanceM")
        gap = rowValue(r, "boxGap")
        # 피치 거리 우선이고 없으면 상자 간격을 키 대비 비율로 환산
        key_dist = p_d if p_d is not None else ((gap / ref_h) * 2.0 if gap is not None else 99.0)
        scored_rows.append((key_dist, t_ms, r))
    _, peak_ms, _ = min(scored_rows, key=lambda item: item[0])

    # A. 3D 피치·근접 밀도 계산
    close_ts = [int(r.get("endMs", 0)) for r in seq if nearRow(r, ref_h)]
    close_frames = float(len(close_ts))
    # 근접 지속 시간은 첫 근접과 마지막 근접의 차이이고 한 프레임이면 100밀리초
    close_ms = float(max(close_ts) - min(close_ts)) if len(close_ts) >= 2 else (100.0 if close_ts else 0.0)
    # 유효 피치 거리의 최소와 10퍼센트 분위 계산
    pitch_pairs = [
        (int(r.get("endMs", 0)), d)
        for r in seq
        if (d := pitchValue(r, "pitchFootDistanceM")) is not None
    ]
    pitch_vals = [d for _, d in pitch_pairs]
    min_pitch_m = min(pitch_vals) if pitch_vals else None
    p10_pitch_m = quantile(pitch_vals, 0.1)
    # 프레임 간격 0.02~0.6초 안의 거리 감소율로 접근 속도 계산
    pitch_rates: list[float] = []
    for idx in range(1, len(pitch_pairs)):
        dt_s = (pitch_pairs[idx][0] - pitch_pairs[idx - 1][0]) / 1000.0
        if 0.02 <= dt_s <= 0.6:
            pitch_rates.append((pitch_pairs[idx - 1][1] - pitch_pairs[idx][1]) / dt_s)
    pitch_approach_mps = max(pitch_rates) if pitch_rates else None
    # 상자 간격의 키 대비 비율과 겹침 프레임 수 계산
    gap_ratios = [
        g / (boxHeight(r) or ref_h)
        for r in seq
        if (g := rowValue(r, "boxGap")) is not None
    ]
    min_gap_ratio = min(gap_ratios) if gap_ratios else None
    overlap_frames = float(
        sum(1 for r in seq if (g := rowValue(r, "boxGap")) is not None and g <= 0.5)
    )
    # 피치 좌표가 유효한 프레임 비율 계산
    pitch_valid_ratio = float(len(pitch_pairs)) / float(n_seq)

    # B. 충돌 충격·급감속 계산
    speed_series: list[tuple[int, float | None, float | None, float]] = []
    radial_ratios: list[float] = []
    active_count = 0
    # 행별 키 대비 속도와 상대 접근 속도 수집
    for r in seq:
        t_ms = int(r.get("endMs", 0))
        h = boxHeight(r) or ref_h
        sa, sb = pairSpeeds(r)
        ra = sa / h if sa is not None else None
        rb = sb / h if sb is not None else None
        speed_series.append((t_ms, ra, rb, h))
        # 키 대비 속도 0.65 이상을 활동 프레임으로 집계
        if (ra is not None and ra >= 0.65) or (rb is not None and rb >= 0.65):
            active_count += 1
        for key in ("aCompensatedRadialSpeedTowardB", "bCompensatedRadialSpeedTowardA"):
            rv = rowValue(r, key)
            if rv is not None:
                radial_ratios.append(rv / h)

    all_speed_ratios = [v for _, ra, rb, _ in speed_series for v in (ra, rb) if v is not None]
    max_speed_ratio = max(all_speed_ratios) if all_speed_ratios else None
    max_radial_ratio = max(radial_ratios) if radial_ratios else None
    # 프레임 간격 0.02~0.5초 안의 속도 감소율로 급감속 수집
    decel_events: list[tuple[float, int]] = []
    for idx in range(1, len(speed_series)):
        t_prev, ra0, rb0, _ = speed_series[idx - 1]
        t_curr, ra1, rb1, _ = speed_series[idx]
        dt_s = (t_curr - t_prev) / 1000.0
        if not 0.02 <= dt_s <= 0.5:
            continue
        drops: list[float] = []
        if ra0 is not None and ra1 is not None:
            drops.append((ra0 - ra1) / dt_s)
        if rb0 is not None and rb1 is not None:
            drops.append((rb0 - rb1) / dt_s)
        if drops:
            decel_events.append((max(drops), t_curr))
    # 최대 급감속 값과 최근접 시각 대비 지연 계산
    if decel_events:
        best_decel, best_decel_ms = max(decel_events, key=lambda item: item[0])
        max_decel_ratio = best_decel
        min_dist_decel_lag_ms = float(best_decel_ms - peak_ms)
    else:
        max_decel_ratio = None
        min_dist_decel_lag_ms = None

    # 최근접 전 600밀리초와 후 700밀리초의 평균 속도 비교
    pre_a = [ra for t, ra, _, _ in speed_series if peak_ms - 600 <= t <= peak_ms and ra is not None]
    post_a = [ra for t, ra, _, _ in speed_series if peak_ms < t <= peak_ms + 700 and ra is not None]
    pre_b = [rb for t, _, rb, _ in speed_series if peak_ms - 600 <= t <= peak_ms and rb is not None]
    post_b = [rb for t, _, rb, _ in speed_series if peak_ms < t <= peak_ms + 700 and rb is not None]
    mean_pre_a = meanValue(pre_a)
    mean_post_a = meanValue(post_a)
    mean_pre_b = meanValue(pre_b)
    mean_post_b = meanValue(post_b)
    # 접촉 전 속도 대비 감소 비율과 두 선수 간 비대칭 계산
    speed_drop_a = (
        (mean_pre_a - mean_post_a) / max(mean_pre_a, 0.2)
        if mean_pre_a is not None and mean_post_a is not None
        else None
    )
    speed_drop_b = (
        (mean_pre_b - mean_post_b) / max(mean_pre_b, 0.2)
        if mean_pre_b is not None and mean_post_b is not None
        else None
    )
    asym_speed_drop = (
        abs(speed_drop_a - speed_drop_b)
        if speed_drop_a is not None and speed_drop_b is not None
        else None
    )
    # 활동 프레임 비율 계산
    active_motion_ratio = float(active_count) / float(n_seq)

    # C. 접촉 연계 자세 붕괴 계산
    contact_tilts: list[float] = []
    pre_tilts: list[float] = []
    post_tilts: list[float] = []
    both_tilts: list[float] = []
    asym_tilts: list[float] = []
    max_tilt_overall = -1.0
    pitch_at_max_tilt_m: float | None = None
    fall_frames = 0
    pre_heights: list[float] = []
    post_heights: list[float] = []
    # 행별 상체 기울기와 상자 높이를 최근접 전후로 분류
    for r in seq:
        t_ms = int(r.get("endMs", 0))
        ta = rowValue(r, "aTorsoTiltAngle")
        tb = rowValue(r, "bTorsoTiltAngle")
        t_vals = [v for v in (ta, tb) if v is not None]
        h_a = rowValue(r, "aBoxHeight")
        h_b = rowValue(r, "bBoxHeight")
        # 두 선수 중 낮은 상자 높이의 접촉 전후 수집
        h_min = min([v for v in (h_a, h_b) if v is not None and v > 4.0], default=None)
        if h_min is not None:
            if peak_ms - 600 <= t_ms <= peak_ms:
                pre_heights.append(h_min)
            elif peak_ms < t_ms <= peak_ms + 800:
                post_heights.append(h_min)
        if t_vals:
            # 두 선수 중 큰 기울기를 근접·접촉 전·접촉 후로 분류
            row_max_t = max(t_vals)
            if nearRow(r, ref_h):
                contact_tilts.append(row_max_t)
            if peak_ms - 600 <= t_ms < peak_ms:
                pre_tilts.append(row_max_t)
            elif peak_ms <= t_ms <= peak_ms + 800:
                post_tilts.append(row_max_t)
            # 38도 이상 기울기를 넘어짐 프레임으로 집계
            if row_max_t >= 38.0:
                fall_frames += 1
            # 최대 기울기 시점의 피치 거리 기록
            if row_max_t > max_tilt_overall:
                max_tilt_overall = row_max_t
                pitch_at_max_tilt_m = pitchValue(r, "pitchFootDistanceM")
        # 두 선수 동시 기울기와 최근접 앞뒤 800밀리초의 기울기 차이 수집
        if ta is not None and tb is not None:
            both_tilts.append(min(ta, tb))
            if abs(t_ms - peak_ms) <= 800:
                asym_tilts.append(abs(ta - tb))

    # 접촉 기울기와 접촉 후 기울기 상승폭 계산
    contact_tilt_deg = max(contact_tilts) if contact_tilts else None
    post_contact_tilt_deg = max(post_tilts) if post_tilts else None
    pre_tilt_mean = meanValue(pre_tilts)
    tilt_jump_deg = (
        post_contact_tilt_deg - pre_tilt_mean
        if post_contact_tilt_deg is not None and pre_tilt_mean is not None
        else None
    )
    # 접촉 전 평균 높이 대비 접촉 후 최소 높이의 하락 비율 계산
    pre_h_mean = meanValue(pre_heights)
    post_h_min = min(post_heights) if post_heights else None
    height_drop_ratio = (
        (pre_h_mean - post_h_min) / max(pre_h_mean, 4.0)
        if pre_h_mean is not None and post_h_min is not None
        else None
    )
    both_tilt_deg = max(both_tilts) if both_tilts else None
    tilt_asym_deg = max(asym_tilts) if asym_tilts else None

    # D. 상체·하체 동작 신호 계산
    wrist_torso_ratios: list[float] = []
    wrist_near_frames = 0
    elbows: list[float] = []
    arm_reaches: list[float] = []
    wrist_radials: list[float] = []
    limb_gaps: list[float] = []
    knees: list[float] = []
    ankles: list[float] = []
    holding_frames = 0
    push_tackle_frames = 0

    # 행별 손목·팔꿈치·팔 뻗기·하체 간격 신호 수집
    for r in seq:
        h = boxHeight(r) or ref_h
        # 손목과 상대 몸통 거리의 키 대비 비율과 0.45 이하 근접 프레임 집계
        wt_vals = [
            v / h
            for k in ("aLeftWristToBTorso", "aRightWristToBTorso", "bLeftWristToATorso", "bRightWristToATorso")
            if (v := rowValue(r, k)) is not None
        ]
        if wt_vals:
            row_wt = min(wt_vals)
            wrist_torso_ratios.append(row_wt)
            if row_wt <= 0.45:
                wrist_near_frames += 1
        else:
            row_wt = None

        # 팔꿈치 각도 수집
        row_elbows = [
            v
            for k in ("aLeftElbowAngle", "aRightElbowAngle", "bLeftElbowAngle", "bRightElbowAngle")
            if (v := rowValue(r, k)) is not None
        ]
        elbows.extend(row_elbows)

        # 팔 뻗기 길이의 키 대비 비율 수집
        row_reaches = [
            v / h
            for k in ("aLeftArmReach", "aRightArmReach", "bLeftArmReach", "bRightArmReach")
            if (v := rowValue(r, k)) is not None
        ]
        arm_reaches.extend(row_reaches)

        # 상대 방향 손목 접근 속도의 키 대비 비율 수집
        row_wrad = [
            v / h
            for k in (
                "aLeftWristRadialSpeedTowardB",
                "aRightWristRadialSpeedTowardB",
                "bLeftWristRadialSpeedTowardA",
                "bRightWristRadialSpeedTowardA",
            )
            if (v := rowValue(r, k)) is not None
        ]
        wrist_radials.extend(row_wrad)

        # 하체와 상대 간격의 키 대비 비율 수집
        row_lgaps = [
            v / h
            for k in ("aLowerLimbToBGap", "bLowerLimbToAGap")
            if (v := rowValue(r, k)) is not None
        ]
        limb_gaps.extend(row_lgaps)

        # 무릎 각도와 발목 높이 비율 수집
        for k in ("aLeftKneeAngle", "aRightKneeAngle", "bLeftKneeAngle", "bRightKneeAngle"):
            if (v := rowValue(r, k)) is not None:
                knees.append(v)
        for k in ("aMaxAnkleHeight", "bMaxAnkleHeight"):
            if (v := rowValue(r, k)) is not None:
                ankles.append(v / h)

        # 잡기는 근접 중 손목 거리 0.45 이하와 팔꿈치 125도 이하의 동시 충족 프레임 집계
        if nearRow(r, ref_h) and row_wt is not None and row_wt <= 0.45 and row_elbows and min(row_elbows) <= 125.0:
            holding_frames += 1
        # 밀기는 팔 뻗기 0.45 이상과 손목 접근 0.6 이상이고 태클은 근접 중 하체 간격 0.25 이하
        push_hit = bool(row_reaches and max(row_reaches) >= 0.45 and row_wrad and max(row_wrad) >= 0.6)
        tackle_hit = bool(row_lgaps and min(row_lgaps) <= 0.25 and nearRow(r, ref_h))
        if push_hit or tackle_hit:
            push_tackle_frames += 1

    # E. 공·위치·팀·음향 문맥 계산
    ball_series: list[tuple[int, float | None, float | None, float | None]] = []
    box_margins: list[float] = []
    goal_dists: list[float] = []
    # 행별 공 거리·공 속도·방향 변화와 페널티 구역 여유·골라인 거리 수집
    for r in seq:
        t_ms = int(r.get("endMs", 0))
        h = boxHeight(r) or ref_h
        # 두 선수 발과 공 사이 거리의 키 대비 최소 비율 계산
        fb_vals = [
            v / h
            for k in ("aFootToBallDistance", "bFootToBallDistance")
            if (v := rowValue(r, k)) is not None
        ]
        fb = min(fb_vals) if fb_vals else None
        bs = rowValue(r, "ballSpeed")
        bs_r = bs / h if bs is not None else None
        bd = rowValue(r, "ballDirectionChange")
        ball_series.append((t_ms, fb, bs_r, bd))
        bm = pitchValue(r, "penaltyBoxMarginM")
        if bm is not None:
            box_margins.append(bm)
        # 양쪽 골라인 중 가까운 쪽까지의 거리 계산
        px = pitchValue(r, "pitchMidX")
        if px is not None:
            goal_dists.append(min(max(0.0, px), max(0.0, PITCH_LENGTH_M - px)))

    # 공 최소 거리·최대 속도·최대 방향 변화 계산
    fb_valid = [(t, fb) for t, fb, _, _ in ball_series if fb is not None]
    min_ball_ratio = min((fb for _, fb in fb_valid), default=None)
    bs_valid = [bs for _, _, bs, _ in ball_series if bs is not None]
    ball_speed_ratio = max(bs_valid) if bs_valid else None
    bd_valid = [bd for _, _, _, bd in ball_series if bd is not None]
    ball_dir_change_deg = max(bd_valid) if bd_valid else None
    # 공 최소 접근 시점 직후 공 속도 증가 비율 계산 (슈팅·클리어링 이탈 포착)
    ball_depart_ratio: float | None = None
    if fb_valid:
        t_ball_min, _ = min(fb_valid, key=lambda item: item[1])
        pre_bs = [bs for t, _, bs, _ in ball_series if t_ball_min - 500 <= t <= t_ball_min and bs is not None]
        post_bs = [bs for t, _, bs, _ in ball_series if t_ball_min < t <= t_ball_min + 700 and bs is not None]
        m_pre_bs = meanValue(pre_bs)
        m_post_bs = meanValue(post_bs)
        if m_pre_bs is not None and m_post_bs is not None:
            ball_depart_ratio = (m_post_bs - m_pre_bs) / max(m_pre_bs, 0.5)

    # 페널티 구역 여유와 골라인 거리의 최솟값 계산
    box_margin_m = min(box_margins) if box_margins else None
    goal_line_dist_m = min(goal_dists) if goal_dists else None

    # 주 쌍에 이상치 팀 라벨이 있는지 확인
    outlier_flag = 0.0
    if pair_key is not None and track_teams:
        if track_teams.get(pair_key[0]) == "OUTLIER" or track_teams.get(pair_key[1]) == "OUTLIER":
            outlier_flag = 1.0

    # 구간 시작 1초 전부터 끝 4초 뒤까지의 휘슬 여부와 최근접 시각 대비 차이 계산
    near_whistles = [w for w in whistle_times_ms if start_ms - 1_000 <= w <= end_ms + 4_000]
    has_whistle = 1.0 if near_whistles else 0.0
    whistle_offset_ms = (
        float(min(near_whistles, key=lambda w: abs(w - peak_ms)) - peak_ms)
        if near_whistles
        else None
    )

    # 고정 이름의 44종 피처 사전 구성
    vector: dict[str, float | None] = {
        "close_frames": close_frames,
        "close_ms": close_ms,
        "min_pitch_m": min_pitch_m,
        "p10_pitch_m": p10_pitch_m,
        "pitch_approach_mps": pitch_approach_mps,
        "min_gap_ratio": min_gap_ratio,
        "overlap_frames": overlap_frames,
        "pitch_valid_ratio": pitch_valid_ratio,
        "max_speed_ratio": max_speed_ratio,
        "max_decel_ratio": max_decel_ratio,
        "max_radial_ratio": max_radial_ratio,
        "speed_drop_a": speed_drop_a,
        "speed_drop_b": speed_drop_b,
        "asym_speed_drop": asym_speed_drop,
        "min_dist_decel_lag_ms": min_dist_decel_lag_ms,
        "active_motion_ratio": active_motion_ratio,
        "contact_tilt_deg": contact_tilt_deg,
        "post_contact_tilt_deg": post_contact_tilt_deg,
        "tilt_jump_deg": tilt_jump_deg,
        "height_drop_ratio": height_drop_ratio,
        "pitch_at_max_tilt_m": pitch_at_max_tilt_m,
        "fall_frames": float(fall_frames),
        "both_tilt_deg": both_tilt_deg,
        "tilt_asym_deg": tilt_asym_deg,
        "min_wrist_torso_ratio": min(wrist_torso_ratios) if wrist_torso_ratios else None,
        "wrist_near_frames": float(wrist_near_frames),
        "min_elbow_deg": min(elbows) if elbows else None,
        "max_arm_reach_ratio": max(arm_reaches) if arm_reaches else None,
        "max_wrist_radial_ratio": max(wrist_radials) if wrist_radials else None,
        "min_limb_gap_ratio": min(limb_gaps) if limb_gaps else None,
        "min_knee_deg": min(knees) if knees else None,
        "max_ankle_ratio": max(ankles) if ankles else None,
        "holding_frames": float(holding_frames),
        "push_tackle_frames": float(push_tackle_frames),
        "min_ball_ratio": min_ball_ratio,
        "ball_speed_ratio": ball_speed_ratio,
        "ball_dir_change_deg": ball_dir_change_deg,
        "ball_depart_ratio": ball_depart_ratio,
        "box_margin_m": box_margin_m,
        "goal_line_dist_m": goal_line_dist_m,
        "has_outlier_team": outlier_flag,
        "has_whistle": has_whistle,
        "whistle_offset_ms": whistle_offset_ms,
        "has_goal_cue": 1.0 if has_goal_cue else 0.0,
    }
    # 주 쌍·프레임 수·최근접 시각·기준 키 부가 정보 구성
    meta = {
        "pair": list(pair_key) if pair_key else None,
        "frameCount": n_seq,
        "peakMs": peak_ms,
        "refHeightPx": round(ref_h, 2),
    }
    return vector, meta

# 피처 딕셔너리를 고정 순서의 실수 배열(결측은 NaN)로 변환
def featureVector(features: Mapping[str, float | None]) -> list[float]:
    result: list[float] = []
    for name in FEATURE_NAMES:
        # 결측과 비유한 값은 NaN으로 표기
        val = features.get(name)
        if val is None or not math.isfinite(val):
            result.append(math.nan)
        else:
            result.append(float(val))
    return result
