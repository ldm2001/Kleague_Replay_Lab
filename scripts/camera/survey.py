from __future__ import annotations
from collections import Counter
from collections.abc import Iterable, Sequence
from hashlib import file_digest, sha256
import json
import math
import os
from pathlib import Path
import platform
import sys
import time
from typing import Any
import av
import cv2
import numpy as np
from replay_perception.continuity import AppearanceContinuity
from replay_perception.media import VideoReader
from replay_perception.operational import (
    MAX_PROCESSED_FRAMES,
    MAX_RUNTIME_SECONDS,
    SAMPLE_INTERVAL_MS,
)
from replay_video.domain.camera import chain, point
from replay_video.infrastructure.camera import CameraAdapter

# 측정 기록 형식의 판본 정의
VERSION = "camera-survey-v1"
# 원본 좌표 격자의 가로와 세로 위치 비율 정의
GRID = (0.1, 0.5, 0.9)
# 분포 요약에 쓰는 백분위 정의
PERCENTILES = (50, 90, 99)
# 합성 왜곡과 왕복 측정을 넣는 최소 표본 간격 정의
STRIDE = 10
# 합성 왜곡과 왕복 측정을 넣을 표본 수의 목표 정의
PROBES = 200
# 평행 이동 왜곡의 가로와 세로 이동량을 화면 크기 비율로 정의
SHIFT = (0.03, 0.015)
# 화면 중심 기준 배율 왜곡의 확대 비율 정의
ZOOM = 1.04
# 화면 중심 기준 회전 왜곡의 도 단위 각도 정의
TURN = 1.0
# 화면 중심 기준 원근 왜곡에서 좌우 끝 배율 차이의 비율 정의
TILT = 0.02
# 아무것도 옮기지 않는 동차 좌표 항등 행렬 정의
IDENTITY = np.eye(3)

# 영상과 출력 경로의 거부 사유 반환
def refusal(source: Path, output: Path) -> str | None:
    # 이 파일이 놓인 저장소의 최상위 경로 계산
    root = Path(__file__).resolve().parents[2]
    # 영상 파일이 없는지 확인
    if not source.is_file():
        # 영상 없음 사유 반환
        return "SOURCE_MISSING"
    # 영상이 저장소 안에 있는지 확인
    if source.resolve().is_relative_to(root):
        # 저장소 안 영상 사유 반환
        return "SOURCE_INSIDE_REPOSITORY"
    # 출력이 저장소 안을 가리키는지 확인
    if output.resolve().is_relative_to(root):
        # 저장소 안 출력 사유 반환
        return "OUTPUT_INSIDE_REPOSITORY"
    # 출력 경로가 이미 있는지 확인
    if output.exists() or output.is_symlink():
        # 기존 출력 사유 반환
        return "OUTPUT_EXISTS"
    # 출력 폴더가 없는지 확인
    if not output.parent.is_dir():
        # 출력 폴더 없음 사유 반환
        return "OUTPUT_DIRECTORY_MISSING"
    # 거부 사유 없음 반환
    return None

# 원본 영상의 sha256과 바이트 수 반환
def fingerprint(source: Path) -> dict[str, Any]:
    # 큰 파일도 나눠 읽는 해시 계산 구간 시작
    with source.open("rb") as handle:
        # 파일 전체 내용의 sha256 계산
        digest = file_digest(handle, "sha256").hexdigest()
    # 경로와 이름 없이 해시와 크기만 반환
    return {"sha256": digest, "bytes": source.stat().st_size}

# 컨테이너 길이로 예상한 표본 수 반환
def estimate(source: Path) -> int | None:
    # 길이만 읽고 닫는 컨테이너 열기
    with av.open(str(source)) as container:
        # 마이크로초 단위 컨테이너 길이 읽음
        duration = container.duration
    # 길이를 알 수 없는지 확인
    if duration is None:
        # 예상 불가를 빈 값으로 반환
        return None
    # 표본 간격으로 나눈 예상 표본 수 반환
    return int(duration) // 1000 // SAMPLE_INTERVAL_MS + 1

# 값 목록의 개수와 백분위와 최소와 최대와 평균 반환
def summary(values: list[float]) -> dict[str, Any]:
    # 값이 없는지 확인
    if not values:
        # 개수만 담은 요약 반환
        return {"count": 0}
    # 백분위를 한 번에 계산
    marks = np.percentile(values, PERCENTILES)
    # 개수와 분포 값을 실수로 묶어 반환
    return {
        "count": len(values),
        **{f"p{rank}": float(mark) for rank, mark in zip(PERCENTILES, marks)},
        "min": float(min(values)),
        "max": float(max(values)),
        "mean": float(np.mean(values)),
    }

# 사유 같은 문자열 값의 개수를 이름순으로 반환
def tally(values: Iterable[str]) -> dict[str, int]:
    # 값별 개수를 이름순 사전으로 반환
    return dict(sorted(Counter(values).items()))

# 원본 좌표 3×3 격자점 목록 반환
def grid(width: int, height: int) -> list[tuple[float, float]]:
    # 가로와 세로 비율을 곱한 격자점 반환
    return [(fx * width, fy * height) for fy in GRID for fx in GRID]

# 동차 좌표 행렬로 옮긴 점 반환
def projection(matrix: np.ndarray, x: float, y: float) -> tuple[float, float]:
    # 동차 좌표로 옮긴 점 계산
    u, v, w = matrix @ np.array([x, y, 1.0])
    # 동차 성분으로 나눈 화면 좌표 반환
    return (float(u / w), float(v / w))

# 추정 변환과 기준 행렬이 격자점을 옮긴 위치의 최대 거리 반환
def gap(
    values: Sequence[float],
    matrix: np.ndarray,
    points: Iterable[tuple[float, float]],
) -> float:
    # 격자점마다 두 위치의 거리를 계산한 최대값 반환
    return max(
        math.dist(point(values, x, y), projection(matrix, x, y))
        for x, y in points
    )

# 동차 좌표 평행 이동 행렬 반환
def move(dx: float, dy: float) -> np.ndarray:
    # 이동량을 셋째 열에 둔 행렬 반환
    return np.array([[1.0, 0.0, dx], [0.0, 1.0, dy], [0.0, 0.0, 1.0]])

# 화면 크기에 맞춘 알려진 왜곡 행렬 반환
def warps(width: int, height: int) -> dict[str, np.ndarray]:
    # 화면 중심을 원점에서 되돌리는 이동 행렬 구성
    centre = move(width / 2, height / 2)
    # 화면 중심을 원점으로 옮기는 이동 행렬 구성
    origin = move(-width / 2, -height / 2)
    # 회전 각도의 라디안 값 계산
    angle = math.radians(TURN)
    # 원점 기준 회전 행렬 구성
    turn = np.array(
        [
            [math.cos(angle), -math.sin(angle), 0.0],
            [math.sin(angle), math.cos(angle), 0.0],
            [0.0, 0.0, 1.0],
        ]
    )
    # 가로 위치에 따라 배율이 달라지는 원점 기준 원근 행렬 구성
    tilt = np.array([[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [TILT / width, 0.0, 1.0]])
    # 평행 이동과 화면 중심 기준 배율과 회전과 원근 왜곡 행렬 반환
    return {
        "shift": move(SHIFT[0] * width, SHIFT[1] * height),
        "zoom": centre @ np.diag([ZOOM, ZOOM, 1.0]) @ origin,
        "turn": centre @ turn @ origin,
        "tilt": centre @ tilt @ origin,
    }

# 새 어댑터에 두 화면을 같은 구간의 표본 쌍으로 넣은 기록 반환
def pair(first: np.ndarray, second: np.ndarray) -> dict[str, Any]:
    # 이전 상태가 없는 새 어댑터 생성
    adapter = CameraAdapter()
    # 첫 화면을 이전 표본으로 입력
    adapter.update(first, 0, 0)
    # 둘째 화면의 기록 반환
    return adapter.update(second, 0, SAMPLE_INTERVAL_MS)

# 실제 화면에 알려진 왜곡을 적용한 쌍의 격자점 최대 오차 반환
def probe(rgb: np.ndarray, matrix: np.ndarray) -> dict[str, Any]:
    # 화면의 세로와 가로 읽음
    height, width = rgb.shape[:2]
    # 알려진 왜곡을 적용하고 화면 밖은 검은색으로 채운 화면 생성
    warped = cv2.warpPerspective(
        rgb,
        matrix,
        (width, height),
        flags=cv2.INTER_LINEAR,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=0,
    )
    # 원본과 왜곡 화면의 기록 생성
    record = pair(rgb, warped)
    # 측정하지 못했는지 확인
    if record["state"] != "MEASURED":
        # 측정 불가 사유만 반환
        return {"reason": record["reason"], "value": None}
    # 추정 변환과 알려진 왜곡의 격자점 최대 거리 반환
    return {"reason": None, "value": gap(record["affine"], matrix, grid(width, height))}

# 순방향 변환과 거꾸로 추정한 변환을 합성한 왕복 오차 반환
def trip(
    previous: np.ndarray,
    current: np.ndarray,
    forward: Sequence[float],
) -> dict[str, Any]:
    # 화면의 세로와 가로 읽음
    height, width = previous.shape[:2]
    # 현재 화면을 이전 표본으로 둔 역방향 기록 생성
    record = pair(current, previous)
    # 측정하지 못했는지 확인
    if record["state"] != "MEASURED":
        # 측정 불가 사유만 반환
        return {"reason": record["reason"], "value": None}
    # 순방향과 역방향 합성이 격자점을 항등에서 벗어나게 한 최대 거리 반환
    return {
        "reason": None,
        "value": gap(chain(forward, record["affine"]), IDENTITY, grid(width, height)),
    }

# 시도 결과 목록의 측정 수와 사유와 오차 분포 반환
def outcome(items: list[dict[str, Any]]) -> dict[str, Any]:
    # 측정된 오차만 모음
    values = [item["value"] for item in items if item["reason"] is None]
    # 시도 수와 측정 수와 사유별 수와 원본 픽셀 오차 분포 반환
    return {
        "attempts": len(items),
        "measured": len(values),
        "reasons": tally(item["reason"] for item in items if item["reason"] is not None),
        "pixels": summary(values),
    }

# 이름과 주소 없이 처리 기계의 종류 반환
def machine() -> dict[str, Any]:
    # 구조와 운영체제와 처리기 수와 OpenCV 스레드 수 반환
    return {
        "architecture": platform.machine(),
        "system": platform.system(),
        "release": platform.release(),
        "cpus": os.cpu_count(),
        "opencvThreads": cv2.getNumThreads(),
    }

# 실제와 예상 표본 수와 측정 간격과 원본 크기와 분석 크기 분포 반환
def frames(
    rows: list[dict[str, Any]],
    count: int | None,
    stride: int,
    truncated: bool,
) -> dict[str, Any]:
    # 표본 수와 상한 도달 여부와 크기별 표본 수 반환
    return {
        "samples": len(rows),
        "expectedSamples": count,
        "probeStride": stride,
        "truncated": truncated,
        "sizes": tally(f"{row['width']}x{row['height']}" for row in rows),
        "analysis": tally(
            f"{row['analysis'][0]}x{row['analysis'][1]}"
            for row in rows
            if row["analysis"] is not None
        ),
    }

# 구간 첫 표본과 직전 표본이 있는 쌍을 나눈 측정 가용률 반환
def availability(rows: list[dict[str, Any]]) -> dict[str, Any]:
    # 직전 표본이 있는 쌍의 기록 모음
    pairs = [row["record"] for row in rows if row["record"]["fromTimestampMs"] is not None]
    # 구간 첫 표본의 기록 모음
    firsts = [row["record"] for row in rows if row["record"]["fromTimestampMs"] is None]
    # 측정된 쌍의 수 계산
    measured = sum(record["state"] == "MEASURED" for record in pairs)
    # 연속 구간별 집계 초기화
    segments: dict[int, dict[str, Any]] = {}
    # 표본마다 구간 집계 갱신
    for row in rows:
        # 구간의 첫 표본 시각과 빈 집계 생성
        entry = segments.setdefault(
            row["segment"],
            {"startMs": row["timestampMs"], "samples": 0, "pairs": 0, "measured": 0},
        )
        # 구간 표본 수 증가
        entry["samples"] += 1
        # 직전 표본이 있는 쌍인지 확인
        if row["record"]["fromTimestampMs"] is not None:
            # 구간 쌍 수 증가
            entry["pairs"] += 1
        # 측정된 표본인지 확인
        if row["record"]["state"] == "MEASURED":
            # 구간 측정 수 증가
            entry["measured"] += 1
    # 전체와 구간별 측정 수와 사유별 수 반환
    return {
        "samples": len(rows),
        "segments": len(segments),
        "firsts": len(firsts),
        "pairs": len(pairs),
        "measured": measured,
        "ratio": measured / len(pairs) if pairs else None,
        "reasons": tally(record["reason"] for record in pairs if record["reason"] is not None),
        "firstReasons": tally(
            record["reason"] for record in firsts if record["reason"] is not None
        ),
        "bySegment": [{"segment": key, **value} for key, value in segments.items()],
    }

# 측정된 쌍의 카메라 유발 속도 분포 반환
def speed(rows: list[dict[str, Any]]) -> dict[str, Any]:
    # 화면 중심 속도 목록 초기화
    centre: list[float] = []
    # 격자점 최대 속도 목록 초기화
    peak: list[float] = []
    # 표본마다 확인
    for row in rows:
        # 표본 기록 읽음
        record = row["record"]
        # 측정되지 않은 표본인지 확인
        if record["state"] != "MEASURED":
            # 측정 불가 표본은 0으로 세지 않고 건너뜀
            continue
        # 화면 높이와 두 표본 사이 초를 곱한 환산 기준 계산
        scale = row["height"] * (row["timestampMs"] - record["fromTimestampMs"]) / 1000
        # 화면 중심 좌표 계산
        x, y = row["width"] / 2, row["height"] / 2
        # 화면 중심이 움직인 거리를 초당 화면 높이로 환산해 기록
        centre.append(math.dist(point(record["affine"], x, y), (x, y)) / scale)
        # 격자점의 최대 이동 거리를 초당 화면 높이로 환산해 기록
        peak.append(gap(record["affine"], IDENTITY, grid(row["width"], row["height"])) / scale)
    # 화면 중심과 격자점 최대 속도 분포 반환
    return {"centre": summary(centre), "gridMax": summary(peak)}

# 같은 표본열을 넣은 두 어댑터 기록의 일치 결과 반환
def determinism(rows: list[dict[str, Any]]) -> dict[str, Any]:
    # 두 기록이 다른 표본 수 계산
    mismatches = sum(not row["same"] for row in rows)
    # 시각과 구간과 기록을 순서대로 이은 직렬화 문자열 생성
    text = json.dumps(
        [[row["timestampMs"], row["segment"], row["record"]] for row in rows],
        sort_keys=True,
        separators=(",", ":"),
    )
    # 비교 수와 불일치 수와 기록 전체 해시 반환
    return {
        "compared": len(rows),
        "mismatches": mismatches,
        "recordsSha256": sha256(text.encode("utf-8")).hexdigest(),
    }

# 어댑터 호출 시간 분포와 표본 상한 기준 예상 시간 반환
def cost(rows: list[dict[str, Any]]) -> dict[str, Any]:
    # 직전 표본이 있는 쌍의 호출 시간 모음
    pairs = [row["seconds"] for row in rows if row["record"]["fromTimestampMs"] is not None]
    # 구간 첫 표본의 호출 시간 모음
    firsts = [row["seconds"] for row in rows if row["record"]["fromTimestampMs"] is None]
    # 쌍당 평균 시간에 표본 상한을 곱한 예상 시간 계산
    projected = float(np.mean(pairs)) * MAX_PROCESSED_FRAMES if pairs else None
    # 시간 분포와 합계와 예상 시간과 비교할 실행 상한 반환
    return {
        "pairSeconds": summary(pairs),
        "firstSeconds": summary(firsts),
        "totalSeconds": float(sum(row["seconds"] for row in rows)),
        "projectedSecondsAtSampleCap": projected,
        "runtimeCapSeconds": MAX_RUNTIME_SECONDS,
    }

# 영상 하나의 카메라 보정 측정 기록 반환
def survey(source: Path) -> dict[str, Any]:
    # 읽기 전 원본 해시와 크기 계산
    origin = fingerprint(source)
    # 예상 표본 수 읽음
    count = estimate(source)
    # 길이를 모를 때 쓰는 최소 측정 간격 지정
    stride = STRIDE
    # 예상 표본 수를 아는지 확인
    if count is not None:
        # 표본 상한까지의 예상 표본을 목표 수로 고르게 나눈 측정 간격 계산
        stride = max(STRIDE, math.ceil(min(count, MAX_PROCESSED_FRAMES) / PROBES))
    # 측정 기록을 만들 어댑터 생성
    primary = CameraAdapter()
    # 결정성 비교용 둘째 어댑터 생성
    twin = CameraAdapter()
    # 인식 실행과 같은 연속 구간 판별기 생성
    continuity = AppearanceContinuity()
    # 인식 실행과 같은 간격의 영상 읽기 구성
    reader = VideoReader(source, start_ms=0, interval_ms=SAMPLE_INTERVAL_MS)
    # 표본별 기록 목록 초기화
    rows: list[dict[str, Any]] = []
    # 왜곡 종류별 합성 왜곡 결과 초기화
    probes: dict[str, list[dict[str, Any]]] = {}
    # 왕복 측정 결과 목록 초기화
    trips: list[dict[str, Any]] = []
    # 직전 표본 화면 초기화
    previous = None
    # 표본 상한 도달 여부 초기화
    truncated = False
    # 종료 시 디코더가 해제되는 영상 읽기 구간 시작
    with reader:
        # 표본을 순서대로 처리
        for index, sample in enumerate(reader):
            # 표본 상한에 닿았는지 확인
            if index >= MAX_PROCESSED_FRAMES:
                # 상한 도달 기록
                truncated = True
                # 나머지 표본 읽기 중단
                break
            # 표본의 연속 구간 번호 계산
            segment = continuity.update(sample.rgb)
            # 어댑터 호출 직전 시각 기록
            started = time.perf_counter()
            # 측정 어댑터의 기록 생성
            record = primary.update(sample.rgb, segment, sample.timestamp_ms)
            # 어댑터 호출 시간 계산
            seconds = time.perf_counter() - started
            # 비교 어댑터의 기록 생성
            mirror = twin.update(sample.rgb, segment, sample.timestamp_ms)
            # 화면의 세로와 가로 읽음
            height, width = sample.rgb.shape[:2]
            # 화면 없이 수치만 담은 표본 기록 추가
            rows.append(
                {
                    "timestampMs": sample.timestamp_ms,
                    "segment": segment,
                    "width": width,
                    "height": height,
                    "analysis": primary.analysis,
                    "seconds": seconds,
                    "record": record,
                    "same": record == mirror,
                }
            )
            # 합성 왜곡과 왕복 측정을 넣을 표본인지 확인
            if index % stride == 0:
                # 왜곡 종류마다 합성 왜곡 측정
                for kind, matrix in warps(width, height).items():
                    # 왜곡 종류별 결과 추가
                    probes.setdefault(kind, []).append(probe(sample.rgb, matrix))
                # 순방향 측정이 된 표본인지 확인
                if record["state"] == "MEASURED":
                    # 왕복 측정 결과 추가
                    trips.append(trip(previous, sample.rgb, record["affine"]))
            # 직전 표본 화면 교체
            previous = sample.rgb
    # 원본 해시와 출처와 측정 상수와 항목별 수치 반환
    return {
        "version": VERSION,
        "source": origin,
        "provenance": {
            "adapter": primary.provenance,
            "continuity": continuity.provenance,
            "surveySha256": sha256(Path(__file__).read_bytes()).hexdigest(),
            "python": platform.python_version(),
            "opencv": cv2.__version__,
            "numpy": np.__version__,
            "av": av.__version__,
            "machine": machine(),
        },
        "constants": {
            "sampleIntervalMs": SAMPLE_INTERVAL_MS,
            "sampleCap": MAX_PROCESSED_FRAMES,
            "grid": list(GRID),
            "percentiles": list(PERCENTILES),
            "minimumStride": STRIDE,
            "probeTarget": PROBES,
            "shift": list(SHIFT),
            "zoom": ZOOM,
            "turnDegrees": TURN,
            "tilt": TILT,
            "border": "CONSTANT_ZERO",
            "speedUnit": "SCREEN_HEIGHTS_PER_SECOND",
            "distanceUnit": "ORIGINAL_PIXELS",
        },
        "reader": reader.as_record(),
        "frames": frames(rows, count, stride, truncated),
        "availability": availability(rows),
        "speed": speed(rows),
        "accuracy": {kind: outcome(items) for kind, items in probes.items()},
        "roundTrip": outcome(trips),
        "determinism": determinism(rows),
        "cost": cost(rows),
    }

# 명령행 인자를 확인하고 측정 기록을 새 파일로 저장
def main(argv: list[str]) -> int:
    # 인자가 영상과 출력 두 개인지 확인
    if len(argv) != 2:
        # 사용법 출력
        print("usage: survey.py <video> <output.json>", file=sys.stderr)
        # 사용법 오류 종료 코드 반환
        return 2
    # 영상 경로 읽음
    source = Path(argv[0]).expanduser()
    # 출력 경로 읽음
    output = Path(argv[1]).expanduser()
    # 거부 사유 확인
    reason = refusal(source, output)
    # 거부 사유가 있는지 확인
    if reason is not None:
        # 경로 없이 거부 사유만 출력
        print(reason, file=sys.stderr)
        # 거부 종료 코드 반환
        return 2
    # 측정 기록 생성
    result = survey(source)
    # 이미 있는 파일을 덮어쓰지 않는 새 파일 열기
    with output.open("x", encoding="utf-8") as handle:
        # 측정 기록 저장
        json.dump(result, handle, ensure_ascii=False, indent=2)
        # 파일 끝 줄바꿈 추가
        handle.write("\n")
    # 가용률 요약 읽음
    counts = result["availability"]
    # 경로 없이 표본과 쌍과 측정 수와 상한 도달 여부 출력
    print(
        f"samples={counts['samples']} pairs={counts['pairs']} "
        f"measured={counts['measured']} truncated={result['frames']['truncated']}"
    )
    # 정상 종료 코드 반환
    return 0

# 파일의 직접 실행 여부 확인
if __name__ == "__main__":
    # 명령행 인자로 측정을 실행하고 종료 코드 반환
    raise SystemExit(main(sys.argv[1:]))
