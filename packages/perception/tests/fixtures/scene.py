# 원본 시간축의 정확한 분수 도구 읽음
from fractions import Fraction
# 영상 변환과 그림 표시 도구 읽음
import cv2
# 영상과 좌표의 수치 배열 도구 읽음
import numpy as np
# 시험에 필요한 인식 구현과 자료 계약 읽음
from replay_perception.frames import RecordedFrame
# 시험에 필요한 인식 구현과 자료 계약 읽음
from replay_perception.media import VideoSample
# 시험에 필요한 인식 구현과 자료 계약 읽음
from replay_perception.models import Detection
# 시험에 필요한 인식 구현과 자료 계약 읽음
from replay_perception.observations import (
    KEYPOINT_NAMES,
    Keypoint,
    PoseObservation,
    RoleHypothesis,
)

# 시험 장면 생성
def scene(ms=0, *, kind="flag", role="referee", boundary=True, continuity=0, changes=None):
    # 일정한 값으로 채운 시험 배열 생성
    rgb = np.full((360, 320, 3), (45, 130, 45), dtype=np.uint8)
    # 시험 장면 입력의 조건에 따른 분기
    if boundary:
        # 색상 영상 배열의 선택 항목의 시험 항목 구성
        rgb[282:] = (70, 60, 60)
        # 색상 영상 배열의 선택 항목의 시험 항목 구성
        rgb[279:282] = (245, 245, 245)
    # 검출 상자 좌표의 시험 항목 구성
    box = (100., 55., 180., 278.)
    # 좌표 배열의 조건별 항목 수집
    coordinates = {index: (140., 170.) for index in range(17)}
    # 좌표 배열에 현재 입력 반영
    coordinates.update(
        {
            # 왼쪽 어깨의 화면 좌표의 시험값 지정
            5: (120, 140),
            # 왼쪽 팔꿈치의 화면 좌표의 시험값 지정
            7: (120, 100),
            # 왼쪽 손목의 화면 좌표의 시험값 지정
            9: (120, 60),
            # 왼쪽 엉덩이의 화면 좌표의 시험값 지정
            11: (120, 220),
            # 오른쪽 어깨의 화면 좌표의 시험값 지정
            6: (160, 140),
            # 오른쪽 팔꿈치의 화면 좌표의 시험값 지정
            8: (160, 180),
            # 오른쪽 손목의 화면 좌표의 시험값 지정
            10: (160, 210),
            # 오른쪽 엉덩이의 화면 좌표의 시험값 지정
            12: (160, 220),
            15: (120, 276),
            16: (160, 276),
        }
    )
    # 관절 좌표 목록의 빈 누적 공간 생성
    points = []
    # 순번을 붙인 시험 자료의 항목별 순회
    for index, name in enumerate(KEYPOINT_NAMES):
        # 가로 좌표와 세로 좌표 준비
        x, y = coordinates[index]
        # 시험 값 목록의 시험 항목 구성
        values = {"x": x, "y": y, "score": .95, **(changes or {}).get(index, {})}
        # 관절 좌표 목록에 현재 관측 추가
        points.append(Keypoint(index, name, **values))
    # 원본 상자와 관절 좌표를 가진 자세 관측 생성
    pose = PoseObservation(0, box, tuple(points), ((1., 0., 0.), (0., 1., 0.)))
    # 관측 종류의 비교 결과별 분기
    if kind == "flag":
        # 기록 한 줄 실행
        cv2.line(rgb, (120, 60), (120, 20), (15, 15, 15), 2)
        # 색상 영상 배열의 선택 항목의 시험 항목 구성
        rgb[20:47, 122:142] = (245, 225, 15)
    # 관측 종류의 비교 결과별 분기
    elif kind in ("yellow", "red"):
        # 색상 영상 배열의 선택 항목의 시험 조건별 값 선택
        rgb[43:59, 116:126] = (245, 225, 15) if kind == "yellow" else (235, 20, 20)
    # 관측 종류의 비교 결과별 분기
    elif kind == "advert":
        # 색상 영상 배열의 선택 항목의 시험 항목 구성
        rgb[5:55, 210:300] = (245, 225, 15)
    # 상자와 점수를 가진 원시 검출 생성
    detection = Detection(0, "person", box, .9, "actor-1")
    # 원본 표시 시각과 픽셀을 가진 표본 생성
    sample = VideoSample(ms // 100, 0, ms, Fraction(1, 1000), 0, Fraction(1, 1000), ms, rgb)
    # 원본 표본과 검출을 묶은 기록 프레임 생성
    frame = RecordedFrame(sample, (detection,), continuity, ms // 100)
    # 원시 검출과 분리된 역할 가설 생성
    matched = RoleHypothesis(0, "MATCHED", role, .9, 1, .8)
    # 영상 프레임과 연결된 관측 반환
    return frame, (matched,), (pose,)
