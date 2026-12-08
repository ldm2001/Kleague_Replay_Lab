from __future__ import annotations
from collections.abc import Sequence
import math

# 역변환을 만들지 않는 행렬식 절대값 하한 정의
SINGULAR = 1e-9

# 여섯 값 변환 a·b·tx·c·d·ty의 형식 확인과 실수 튜플 반환
def affine(values: Sequence[float]) -> tuple[float, ...]:
    try:
        # 입력 값을 실수 튜플로 읽음
        items = tuple(float(value) for value in values)
    except (TypeError, ValueError):
        # 읽지 못한 입력은 아래 형식 확인에서 거부되도록 빈 튜플로 둠
        items = ()
    # 여섯 개의 유한한 값인지 확인
    if len(items) != 6 or not all(math.isfinite(item) for item in items):
        # 형식이 틀린 변환 거부
        raise ValueError("invalid-camera-affine")
    # 확인을 마친 여섯 값 반환
    return items

# 이전 화면의 점이 현재 화면에서 놓이는 좌표 반환
def point(values: Sequence[float], x: float, y: float) -> tuple[float, float]:
    # 변환의 선형부와 이동부 읽음
    a, b, tx, c, d, ty = affine(values)
    # 선형부와 이동부를 모두 적용한 좌표 반환
    return (a * x + b * y + tx, c * x + d * y + ty)

# 두 점의 차 벡터에 이동부를 뺀 선형부만 적용한 벡터 반환
def offset(values: Sequence[float], dx: float, dy: float) -> tuple[float, float]:
    # 변환의 선형부만 읽음
    a, b, _, c, d, _ = affine(values)
    # 선형부만 적용한 차 벡터 반환
    return (a * dx + b * dy, c * dx + d * dy)

# 분석 해상도 기준 변환을 원본 해상도 기준 변환으로 환산
def original(values: Sequence[float], kx: float, ky: float) -> tuple[float, ...]:
    # 변환의 선형부와 이동부 읽음
    a, b, tx, c, d, ty = affine(values)
    # 가로와 세로 배율이 유한한 양수인지 확인
    if not (
        math.isfinite(kx)
        and math.isfinite(ky)
        and kx > 0
        and ky > 0
    ):
        # 쓸 수 없는 배율 거부
        raise ValueError("invalid-camera-scale")
    # 축마다 다른 배율을 반영한 원본 좌표 변환 반환
    return (a, b * kx / ky, kx * tx, c * ky / kx, d, ky * ty)

# 첫 변환 뒤 둘째 변환을 적용하는 합성 변환 반환
def chain(first: Sequence[float], second: Sequence[float]) -> tuple[float, ...]:
    # 먼저 적용할 변환 읽음
    a1, b1, tx1, c1, d1, ty1 = affine(first)
    # 나중에 적용할 변환 읽음
    a2, b2, tx2, c2, d2, ty2 = affine(second)
    # 둘째 선형부를 첫 변환 전체에 적용하고 둘째 이동부를 더한 변환 반환
    return (
        a2 * a1 + b2 * c1,
        a2 * b1 + b2 * d1,
        a2 * tx1 + b2 * ty1 + tx2,
        c2 * a1 + d2 * c1,
        c2 * b1 + d2 * d1,
        c2 * tx1 + d2 * ty1 + ty2,
    )

# 현재 화면 좌표를 이전 화면 좌표로 되돌리는 역변환 반환
def inverse(values: Sequence[float]) -> tuple[float, ...] | None:
    # 변환의 선형부와 이동부 읽음
    a, b, tx, c, d, ty = affine(values)
    # 선형부의 행렬식 계산
    det = a * d - b * c
    # 되돌릴 수 없을 만큼 행렬식이 작은지 확인
    if abs(det) < SINGULAR:
        # 역변환이 없음을 빈 값으로 반환
        return None
    # 선형부의 역행렬 첫 행 계산
    p, q = d / det, -b / det
    # 선형부의 역행렬 둘째 행 계산
    r, s = -c / det, a / det
    # 역행렬과 그에 맞춰 되돌린 이동부 반환
    return (p, q, -(p * tx + q * ty), r, s, -(r * tx + s * ty))
