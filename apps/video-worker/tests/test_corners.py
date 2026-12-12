import cv2
import numpy as np
from replay_video.infrastructure.corners import CornerRecognizer, geometry

# 시험용 경기장 반환
def field(ball=None, pole=True):
    # 시험 이미지를 지정 크기와 자료형의 시험 배열로 생성
    image = np.full((540, 960, 3), (45, 35, 35), dtype=np.uint8)
    # 두 경계선이 만나는 삼각형 잔디 영역 배치
    cv2.fillConvexPoly(image, np.array([(20, 170), (850, 350), (20, 530)]), (35, 115, 45))
    # 코너로 이어지는 첫 번째 흰 경계선 배치
    cv2.line(image, (20, 170), (850, 350), (230, 230, 230), 3)
    # 코너로 이어지는 두 번째 흰 경계선 배치
    cv2.line(image, (20, 530), (850, 350), (230, 230, 230), 3)
    # 깃대 유무 시험 조건에 따라 그리기 분기
    if pole:
        # 경계선 교점 바로 옆에 색이 있는 깃대 배치
        cv2.line(image, (854, 317), (854, 350), (20, 240, 200), 3)
    # 공 관측이 있는 경우에만 다음 단계 실행
    if ball:
        # 지정 좌표에 공 크기의 밝은 원 배치
        cv2.circle(image, ball, 4, (240, 240, 240), -1)
    # 시험 이미지를 호출자에게 반환
    return image

# 경계선과 깃대를 요구하는 코너 기하 확인
def test_corner_geometry():
    # 합성 경기장 경계와 깃대에서 코너 위치 추정
    observed = geometry(field())
    # 관측 결과가 존재하는지 확인
    assert observed is not None
    # 추정한 코너 수평 좌표가 실제 교점 근처인지 확인
    assert abs(observed.x - 850) < 12
    # 깃대 근거가 없으면 코너 기하를 인정하지 않는지 확인
    assert geometry(field(pole=False)) is None

# 경계 교점 밖 노란 사람의 코너 깃대 오인 방지 확인
def test_distant_pole():
    # 잘못된 위치의 깃대를 넣기 위한 화면 생성
    image = field(pole=False)
    # 실제 코너 교점과 떨어진 위치에 가짜 깃대 배치
    cv2.line(image, (820, 325), (820, 355), (20, 240, 200), 3)
    # 교점과 맞지 않는 깃대는 코너 근거에서 제외하는지 확인
    assert geometry(image) is None

# 급경사 골대의 경기장 경계 오인 방지 확인
def test_steep_goalpost():
    # 시험 이미지를 지정 크기와 자료형의 시험 배열로 생성
    image = np.full((540, 960, 3), (45, 35, 35), dtype=np.uint8)
    # 화면 한쪽에 별도의 큰 잔디 영역 배치
    cv2.rectangle(image, (0, 350), (550, 539), (35, 115, 45), -1)
    # 주 경기장과 분리된 삼각형 잔디 영역 배치
    cv2.fillConvexPoly(image, np.array([(684, 319), (950, 362), (750, 503)]), (35, 115, 45))
    # 분리된 영역에 가짜 첫 경계선 배치
    cv2.line(image, (684, 319), (950, 362), (230, 230, 230), 3)
    # 분리된 영역에 가짜 두 번째 경계선 배치
    cv2.line(image, (684, 319), (750, 503), (230, 230, 230), 3)
    # 분리 영역의 교점 옆에 가짜 깃대 배치
    cv2.line(image, (680, 286), (680, 319), (20, 240, 200), 3)
    # 주 경기장과 떨어진 가짜 코너 모양을 제외하는지 확인
    assert geometry(image) is None

# 정지된 예비 공의 코너 사건 생성 방지 확인
def test_static_ball():
    # 코너 기하와 공 출발 경로를 누적할 인식기 생성
    detector = CornerRecognizer()
    # 움직이지 않는 공을 여러 프레임에 걸쳐 관측
    for frame in range(12):
        # 코너 근처 정지 공만으로 재개 단서를 만들지 않는지 확인
        assert detector.frame(field((800, 340)), frame * 67, 0) is None

# 코너 출발과 실제 상태 전이 연결 확인
def test_corner_departure():
    # 코너 기하와 공 출발 경로를 누적할 인식기 생성
    detector = CornerRecognizer()
    # 발생 이력을 누적할 빈 자료 구조 준비
    events = []
    # 정지 뒤 출발하는 공의 짧은 관측 구간 구성
    for frame in range(12):
        # 처음 다섯 프레임은 정지시키고 이후 공을 경기장 안쪽으로 이동
        ball = (820, 337) if frame < 5 else (820 - (frame - 4) * 35, 337 - (frame - 4) * 8)
        # 단서 검출기에 입력을 반영하여 상태 갱신
        event = detector.frame(field(ball), frame * 67, 0)
        # 시험 사건이 있는 경우에만 다음 단계 실행
        if event:
            # 발생 이력에 이번 항목 추가
            events.append(event)
    # 발생 이력의 개수가 1과 일치하는지 확인
    assert len(events) == 1
    # 종류가 예상 계약과 일치하는지 확인
    assert events[0]["kind"] == "CORNER_KICK"
    # 처리 상태가 예상 계약과 일치하는지 확인
    assert events[0]["status"] == "OBSERVED"
    # 시작 시각이 허용 경계 조건을 만족하는지 확인
    assert events[0]["startMs"] < events[0]["restartMs"] < events[0]["endMs"]

# 긴 연속 준비 구간의 관측 공백 오인 방지 확인
def test_long_preparation():
    # 코너 기하와 공 출발 경로를 누적할 인식기 생성
    detector = CornerRecognizer()
    # 발생 이력을 누적할 빈 자료 구조 준비
    events = []
    # 긴 정지 구간 뒤 공이 출발하는 장면 구성
    for frame in range(82):
        # 긴 대기 이후의 짧은 출발 경로 계산
        ball = (820, 337) if frame < 75 else (820 - (frame - 74) * 35, 337 - (frame - 74) * 8)
        # 단서 검출기에 입력을 반영하여 상태 갱신
        event = detector.frame(field(ball), frame * 67, 0)
        # 시험 사건이 있는 경우에만 다음 단계 실행
        if event:
            # 발생 이력에 이번 항목 추가
            events.append(event)
    # 발생 이력의 개수가 1과 일치하는지 확인
    assert len(events) == 1
    # 시작 시각이 0과 일치하는지 확인
    assert events[0]["startMs"] == 0
    # 재개 시각이 5000보다 큰지 확인
    assert events[0]["restartMs"] > 5000

# 코너 기하 없는 공 이동의 사건 제외 확인
def test_geometry_absence():
    # 코너 기하와 공 출발 경로를 누적할 인식기 생성
    detector = CornerRecognizer()
    # 깃대 없는 화면에서 공 이동을 반복하는 구간 구성
    for frame in range(12):
        # 공이 움직여도 코너 기하 근거가 없으면 사건으로 만들지 않는지 확인
        assert (
            detector.frame(field((800 - frame * 35, 330 - frame * 8), pole=False), frame * 67, 0)
            is None
        )

# 정지 코너의 카메라 이동을 킥으로 오인하지 않음 확인
def test_static_pan():
    # 코너 기하와 공 출발 경로를 누적할 인식기 생성
    detector = CornerRecognizer()
    # 정지 공이 있는 코너 화면을 카메라 이동 기준으로 준비
    image = field((800, 340))
    # 화면 전체가 움직이는 열두 프레임 구성
    for frame in range(12):
        # 공 자체 이동 없이 화면 전체를 일정 폭만큼 이동
        moved = cv2.warpAffine(image, np.float32([[1, 0, frame * 2], [0, 1, 0]]), (960, 540))
        # 카메라 이동만으로 코너 재개 단서를 만들지 않는지 확인
        assert detector.frame(moved, frame * 67, 0) is None

# 화면 전환 뒤 무관한 이동과 준비 구간의 연결 차단 확인
def test_cut_isolation():
    # 코너 기하와 공 출발 경로를 누적할 인식기 생성
    detector = CornerRecognizer()
    # 화면 전환 전 정지 공의 관측 이력 누적
    for frame in range(5):
        # 전환 이전 정지 관측만으로 단서가 생기지 않는지 확인
        assert detector.frame(field((820, 337)), frame * 67, 0) is None
    # 화면 전환 이후의 공 이동 관측 구성
    for frame in range(5, 9):
        # 서로 다른 연속 구간을 이어 재개로 판정하지 않는지 확인
        assert (
            detector.frame(field((820 - (frame - 4) * 35, 337 - (frame - 4) * 8)), frame * 67, 1)
            is None
        )

# 지원 범위에 닿지 않는 깃대만 있는 화면의 선분 탐색 생략 확인
def test_unreachable_pole(monkeypatch):
    # 선분 탐색 호출 기록 목록 준비
    calls = []
    # 실제 선분 탐색 함수 보존
    real = cv2.HoughLinesP

    # 선분 탐색 호출을 기록하는 대역
    def lineSpy(*args, **kwargs):
        # 선분 탐색 호출 한 건 기록
        calls.append(1)
        # 실제 선분 탐색 결과 반환
        return real(*args, **kwargs)

    # 선분 탐색 호출 횟수를 관측하도록 대역 연결
    monkeypatch.setattr(cv2, "HoughLinesP", lineSpy)
    # 지원 범위의 깃대가 있는 화면에서 코너 기하를 찾는지 확인
    assert geometry(field()) is not None
    # 기록 대역이 실제 선분 탐색 경로에 연결됐는지 확인
    assert len(calls) == 1
    # 깃대 없는 코너 화면 생성
    image = field(pole=False)
    # 지원하지 않는 화면 중앙에 깃대 형태 후보 배치
    cv2.line(image, (480, 280), (480, 313), (20, 240, 200), 3)
    # 선분 탐색 없이 코너 기하를 보류하는지 확인
    assert geometry(image) is None
    # 선분 탐색을 추가로 호출하지 않았는지 확인
    assert len(calls) == 1

# 지원 범위 바깥 깃대와 범위 안 교점의 코너 기하 유지 확인
def test_pole_range_intersection():
    # 지원 가로 범위의 왼쪽 한계 계산
    left = 960 * 0.04
    # 지원 가로 범위 바깥이지만 근접 한계 안쪽인 깃대 가로 위치 지정
    pole = 36
    # 시험 이미지를 지정 크기와 자료형의 시험 배열로 생성
    image = np.full((540, 960, 3), (45, 35, 35), dtype=np.uint8)
    # 화면 왼쪽 가장자리에서 두 경계선이 만나는 삼각형 잔디 영역 배치
    cv2.fillConvexPoly(image, np.array([(940, 170), (48, 350), (940, 530)]), (35, 115, 45))
    # 코너로 이어지는 첫 번째 흰 경계선 배치
    cv2.line(image, (940, 170), (48, 350), (230, 230, 230), 3)
    # 코너로 이어지는 두 번째 흰 경계선 배치
    cv2.line(image, (940, 530), (48, 350), (230, 230, 230), 3)
    # 경계선 교점 왼쪽에 색이 있는 깃대 배치
    cv2.line(image, (pole, 317), (pole, 350), (20, 240, 200), 3)
    # 깃대 전체 폭이 지원 가로 범위 바깥인 시험 전제 확인
    assert pole + 2 < left
    # 합성 경기장 경계와 깃대에서 코너 위치 추정
    observed = geometry(image)
    # 범위 바깥 깃대가 지지하는 교점의 코너 기하를 유지하는지 확인
    assert observed is not None
    # 추정한 교점이 지원 가로 범위 안쪽인지 확인
    assert left < observed.x < 960 * 0.3

# 경기장 한가운데 노란 깃대 후보의 선분 탐색 생략 확인
def test_inner_yellow_pole(monkeypatch):
    # 선분 탐색 호출 기록 목록 준비
    calls = []
    # 실제 선분 탐색 함수 보존
    real = cv2.HoughLinesP

    # 선분 탐색 호출을 기록하는 대역
    def lineSpy(*args, **kwargs):
        # 선분 탐색 호출 한 건 기록
        calls.append(1)
        # 실제 선분 탐색 결과 반환
        return real(*args, **kwargs)

    # 선분 탐색 호출 횟수를 관측하도록 대역 연결
    monkeypatch.setattr(cv2, "HoughLinesP", lineSpy)
    # 화면 전체가 잔디로 채워진 경기장 중앙부 화면 생성
    image = np.full((540, 960, 3), (35, 115, 45), dtype=np.uint8)
    # 지원 가로 대역 안쪽이지만 경기장 경계가 없는 위치에 노란 선 배치
    cv2.line(image, (180, 260), (180, 293), (20, 240, 200), 3)
    # 경기장 안팎 경계가 없으므로 선분 탐색 없이 보류하는지 확인
    assert geometry(image) is None
    # 선분 탐색을 호출하지 않았는지 확인
    assert calls == []

# 저잔디와 무노랑 선게이트의 고해상도 변환 생략 확인
def test_corner_fast_gate(monkeypatch):
    # 코너 인식기 생성
    detector = CornerRecognizer()
    # 크기 변환 호출 횟수 기록 목록 준비
    resizes = []
    # 실제 크기 변환 함수 보존
    real_resize = cv2.resize

    # 크기 변환 호출을 기록하는 대역
    def resizeSpy(*args, **kwargs):
        resizes.append(1)
        return real_resize(*args, **kwargs)

    # 크기 변환 호출을 관측하도록 대역 연결
    monkeypatch.setattr(cv2, "resize", resizeSpy)
    # 고해상도 단색 화면 생성
    image = np.full((1080, 1920, 3), (45, 35, 35), dtype=np.uint8)
    # 잔디 비율 미만 표본에서 크기 변환 없이 보류하는지 확인
    assert detector.frame(image, 0, 0, grass_ratio=0.05) is None
    # 축소 색상 공간에 노란색 후보가 없을 때 크기 변환 없이 보류하는지 확인
    small_hsv = cv2.cvtColor(np.full((360, 640, 3), (35, 115, 45), dtype=np.uint8), cv2.COLOR_BGR2HSV)
    assert detector.frame(image, 67, 0, grass_ratio=0.8, small_hsv=small_hsv) is None
    # 두 선게이트 모두 크기 변환을 호출하지 않았는지 확인
    assert resizes == []
