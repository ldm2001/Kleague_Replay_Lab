"""원시 기록·공개 전송 변경 없는 비공개 산출물 확장"""
from functools import partial
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
from ..domain.interactions import (
    InteractionObservations,
    METHOD,
    METHOD_V2,
    METHOD_V3,
    METHOD_V4,
    SCHEMA_V1,
    SCHEMA_V2,
    SCHEMA_V3,
    SCHEMA_V4,
)
from ..domain.models import frameTime

# 압축 해제된 전체 관측 자료의 바이트 상한 정의
MAX_RAW_BYTES = 512 * 1024 * 1024
# 압축 산출물의 바이트 상한 정의
MAX_COMPRESSED_BYTES = 128 * 1024 * 1024
# 단일 관측 행의 바이트 상한 정의
MAX_ROW_BYTES = 8 * 1024 * 1024
# 측정 확장에 사용할 최대 프레임 수 정의
MAX_FRAMES = 30_000
# 서버 비공개 색인 행 수 상한 10000보다 낮게 둔 관측 기록 행 예산 정의
BUDGET_ROWS = 8_000
# 서버 비공개 색인 바이트 상한 32MiB보다 낮게 둔 관측 기록 바이트 예산 정의
BUDGET_BYTES = 24 * 1024 * 1024
# 서버 비공개 색인의 관측 한 행 상한과 같은 관측 행 바이트 상한 정의
MAX_OBSERVATION_BYTES = 65_536
# 역할 이월로만 이어진 쌍의 행을 판별 대상과 구분할 표지 정의
CARRIED_REASON = "CARRIED_PAIR_NOT_JUDGED"
# 요약에 그대로 남길 수 있는 오류 부호 형식 정의
FAULT_CODE = re.compile(r"[A-Z][A-Z0-9_]{0,100}")

# 입력의 해시 식별값을 계산
def digest(path):
    # 내용 해시 계산을 위해 파일을 바이트 스트림으로 열기
    with path.open("rb") as stream:
        # 파일 바이트에서 계산한 비교용 해시 문자열 반환
        return hashlib.file_digest(stream, "sha256").hexdigest()

# 참조 파일이 허용된 출력 디렉터리 안에 있는지 확인
def boundPath(root, path):
    # 상대 참조와 심볼릭 링크를 실제 경로로 해석
    resolved = (root / path).resolve()
    # 실제 파일이 허용된 출력 경계 내부에 있는지 확인
    if not resolved.is_relative_to(root) or not resolved.is_file():
        # 출력 경계 밖 또는 없는 근거 파일 거부
        raise ValueError("OBSERVATION_FILE_INVALID")
    # 검증한 근거 파일의 실제 경로 반환
    return resolved

# 비유한 수치를 거부하며 기록 한 건을 줄 단위 바이트로 직렬화
def serial(value):
    # 구분 공백 없는 JSON 한 줄의 바이트 반환
    return (json.dumps(value, allow_nan=False, separators=(",", ":")) + "\n").encode()

# 측정 오류를 요약에 남길 짧은 사유로 변환
def faultCode(error):
    # 부호 형식이 아닌 오류 문구는 예외 종류 이름으로 대체
    text = str(error)
    return text if FAULT_CODE.fullmatch(text) else type(error).__name__

# 원시 행 출처와 시각이 맞는 미디어 근거를 연결한 관측 한 건의 바이트 생성
def linkedRow(observation, upstream, media, ms, mapped):
    # 원시 파일 해시와 행 번호 및 행 해시로 출처 연결
    observation["upstream"] = upstream
    # 시간 변화 측정을 포함한 가장 이른 근거 시각 계산
    earliest = min(m["startMs"] for m in observation["measurements"].values())
    # 현재 시각에 해당하는 프레임 또는 시간을 포함하는 클립 연결
    observation["evidence"] = [
        {
            **item,
            # 변위 계산에 필요한 직전 표본까지 클립이 포함하는지 기록
            "coversMeasurementWindow": item["kind"] == "CLIP"
            and item["startMs"] <= earliest
            and item["endMs"] >= ms,
        }
        for item in media
        if (item["kind"] == "FRAME" and item["timestampMs"] == ms)
        or (item["kind"] == "CLIP" and item["startMs"] <= ms <= item["endMs"])
    ]
    # 대응하는 미디어가 없으면 근거 누락 사유 보존
    observation["evidenceReasons"] = (
        [] if observation["evidence"] else ["MEDIA_EVIDENCE_NOT_LINKED"]
    )
    # 유일한 샷으로 연결되지 못한 시각인지 확인
    if not mapped:
        # 샷 연결 불가를 관측 부재와 구분해 기록
        observation["evidenceReasons"].append("SHOT_MAPPING_UNAVAILABLE")
    # 출처와 근거를 연결한 관측 한 건 직렬화
    return serial(observation)

# 기존 측정과 분리한 이월 쌍 측정과 기록 전 행 보관
class CarriedRows:
    # 기존 측정기와 설정이 같은 둘째 측정기와 빈 보관 목록 준비
    def __init__(self, engine):
        self.engine = engine
        # 직렬화를 마친 이월 행과 바이트 누계 초기화
        self.rows, self.size = [], 0
        # 생략한 이월 행 수와 실패 사유 초기화
        self.omitted, self.reason = 0, None
        # 이월 정보가 있는 표본을 읽은 적이 없는 상태로 시작
        self.present = False

    # 표본 하나의 이월 쌍 측정과 오류 격리
    def sample(self, row, segment, link):
        # 이월 정보가 없는 이전 원시 파일의 결과를 바꾸지 않도록 종료
        if "carryStatus" not in row:
            return
        self.present = True
        # 한 번 실패한 측정은 다시 시작하지 않음
        if self.reason is not None:
            return
        try:
            # 기존 쌍과 이월 쌍을 함께 읽어 끊기지 않은 이력으로 측정
            merged = {
                **row,
                "interactions": [*row["interactions"], *row["carryPairs"]],
                "poses": [*row["poses"], *row["carryPoses"]],
            }
            # 같은 표본에서 기존 측정기가 담당하는 쌍 읽음
            known = {tuple(sorted(item["actorTrackIds"])) for item in row["interactions"]}
            for observation in self.engine.update(merged, segment):
                pair = tuple(
                    observation[side]["trackId"] for side in ("participantA", "participantB")
                )
                # 기존 행이 담당하는 쌍의 중복 기록 방지
                if pair in known:
                    continue
                # 판별에서 제외할 이월 쌍 표지 추가
                observation["actionType"]["reasons"].append(CARRIED_REASON)
                data = link(observation)
                # 한 행 상한 또는 보관 상한을 넘는 이월 행 생략
                if (
                    len(data) > MAX_OBSERVATION_BYTES
                    or len(self.rows) >= BUDGET_ROWS
                    or self.size + len(data) > BUDGET_BYTES
                ):
                    self.omitted += 1
                    continue
                self.rows.append(data)
                self.size += len(data)
        except Exception as error:
            # 기존 행의 기록은 계속하도록 이월 행만 버리고 사유 보존
            self.omitted += len(self.rows)
            self.rows, self.size = [], 0
            self.reason = faultCode(error)

# 원시 관측의 카메라 보정 및 피치 호모그래피 블록 포함 여부 단일 순회 확인
def scanModes(path, check_cancelled=None):
    raw_bytes = 0
    has_camera = False
    has_pitch = False
    # 압축 관측 파일을 줄 단위로 읽으며 카메라와 피치 필드 존재 확인
    with gzip.open(path, "rb") as source:
        while line := source.readline(MAX_ROW_BYTES + 1):
            if check_cancelled:
                check_cancelled()
            # 줄 길이와 누적 크기 상한 확인
            raw_bytes += len(line)
            if len(line) > MAX_ROW_BYTES or raw_bytes > MAX_RAW_BYTES:
                raise ValueError("OBSERVATION_INPUT_LIMIT")
            # 두 키와 유니코드 이스케이프가 모두 없는 줄은 해석 없이 건너뜀
            if b'"camera"' not in line and b'"pitch"' not in line and b"\\u" not in line:
                continue
            # 프레임 행의 두 필드 존재 기록과 둘 다 확인된 시점의 조기 반환
            row = json.loads(line)
            if isinstance(row, dict) and row.get("kind") == "FRAME":
                if "camera" in row:
                    has_camera = True
                if "pitch" in row:
                    has_pitch = True
                if has_camera and has_pitch:
                    return True, True
    return has_camera, has_pitch

# 원시 산출물 검증과 상호작용 측정 확장 파일 게시
def enrichment(
    root,
    artifact,
    source_sha256,
    shots,
    evidence,
    check_cancelled=None,
    rich=False,
    track_teams=None,
    *,
    artifact_sha256=None,
):
    # 모든 근거 참조의 기준 출력 경로 정규화
    root = Path(root).resolve()
    # 확장할 원시 관측 파일의 출력 경계 확인
    path = boundPath(root, artifact["path"])
    # 압축 형식과 실제 크기 및 검증된 해시 확인
    expected_sha = artifact.get("contentSha256")
    verified_input = (
        artifact_sha256
        if isinstance(artifact_sha256, str) and artifact_sha256
        else None
    )
    if (
        artifact.get("contentType") != "application/gzip"
        or path.stat().st_size != artifact["sizeBytes"]
        or not 0 < path.stat().st_size <= MAX_COMPRESSED_BYTES
        or (verified_input if verified_input is not None else digest(path)) != expected_sha
    ):
        # 파일 내용과 참조 메타데이터가 일치하지 않는 산출물 거부
        raise ValueError("OBSERVATION_ARTIFACT_UNVERIFIED")
    # 원본을 덮어쓰지 않을 별도 측정 확장 파일 경로 생성
    target = path.with_name("interaction-observations.jsonl.gz")
    # 이전 측정 확장 산출물이 이미 존재하는지 확인
    if target.exists():
        # 기존 확장 결과를 덮어쓰지 않고 중단
        raise FileExistsError(target)
    # 측정과 연결할 검증된 프레임·클립 목록 생성
    media = []
    # 디스크 재검증이 필요한 로컬 신규 미디어 목록 생성
    local_media = []
    # 보고서 증거 번호를 유지하면서 각 파일 검증
    for index, item in enumerate(evidence):
        # 대량 파일 처리 중 취소 검사 함수 존재 여부 확인
        if check_cancelled:
            # 취소된 작업의 근거 확장 처리 중단
            check_cancelled()
        # 지원하는 증거 종류와 원본 시간 범위 확인
        if item.kind not in ("FRAME", "CLIP") or not 0 <= item.start_ms <= item.end_ms:
            # 잘못된 종류 또는 시간 범위의 미디어 근거 거부
            raise ValueError("OBSERVATION_MEDIA_INVALID")
        # 프레임의 실측 시각과 점 구간이 같은 정수인지 확인
        if item.kind == "FRAME" and not frameTime(
            item.timestamp_ms, item.start_ms, item.end_ms
        ):
            raise ValueError("OBSERVATION_MEDIA_INVALID")
        # 2단계 보강에서 1단계 불변 저장 자산을 재사용하는 항목 처리
        reused_key = getattr(item, "object_key", None)
        reused_sha = getattr(item, "content_sha256", None)
        if reused_key is not None or reused_sha is not None:
            if (
                not isinstance(reused_key, str)
                or not reused_key
                or not isinstance(reused_sha, str)
                or len(reused_sha) != 64
                or any(char not in "0123456789abcdef" for char in reused_sha)
            ):
                raise ValueError("OBSERVATION_MEDIA_INVALID")
            reused_name = Path(reused_key).name
            if not reused_name or reused_name in {".", ".."} or "/" in reused_name or "\\" in reused_name:
                raise ValueError("OBSERVATION_MEDIA_INVALID")
            media.append(
                {
                    "evidenceIndex": index,
                    "kind": item.kind,
                    "path": f"evidence/{reused_name}",
                    "timestampMs": item.timestamp_ms,
                    "startMs": item.start_ms,
                    "endMs": item.end_ms,
                    "contentSha256": reused_sha,
                }
            )
            continue
        # 증거 미디어의 실제 파일 위치와 출력 경계 확인
        media_path = boundPath(root, item.path)
        # 증거의 시간 범위와 파일 내용 해시를 검증 목록에 보존
        record = {
            "evidenceIndex": index,
            "kind": item.kind,
            "path": media_path.relative_to(root).as_posix(),
            "timestampMs": item.timestamp_ms,
            "startMs": item.start_ms,
            "endMs": item.end_ms,
            "contentSha256": digest(media_path),
        }
        media.append(record)
        local_media.append(record)
    # 원시 관측의 카메라 보정 및 피치 호모그래피 블록 포함 여부 자동 확인
    compensated, has_pitch = scanModes(path, check_cancelled)
    # 카메라 보정과 확장 요청이 모두 있을 때 판본 3 활성화
    rich_mode = bool(rich) and compensated
    # 확장 판본에 피치 호모그래피 블록이 함께 있을 때 판본 4 활성화
    pitch_mode = rich_mode and has_pitch
    # 원본 해시로 격리된 중립 화면 측정기와 같은 설정의 이월 쌍 측정기 생성
    engine, second = (
        InteractionObservations(
            source_sha256,
            compensated=compensated,
            rich=rich_mode,
            pitch=pitch_mode,
            track_teams=track_teams,
        )
        for _ in range(2)
    )
    carried = CarriedRows(second)
    # 완성 전 결과가 노출되지 않도록 같은 디렉터리에 임시 파일 생성
    fd, temporary = tempfile.mkstemp(prefix=".interaction-", dir=path.parent)
    # 임시 파일 이름을 경로 객체로 변환
    temporary = Path(temporary)
    # 고유 후보·관측·측정 성공·누락 사유·프레임 집계 초기화
    candidate_ids, count, measured, missing, frames = set(), 0, 0, {}, 0
    # 입력과 확장 출력의 비압축 바이트 누계 초기화
    raw_bytes = output_bytes = 0
    # 기록한 관측 행 바이트와 생략 관측 수 및 예산 소진 상태 초기화
    kept, omitted, full = 0, 0, False
    # 실패 여부와 무관하게 임시 파일을 정리할 보호 구간 시작
    try:
        # 임시 파일에 재현 가능한 시간 헤더의 빠른 압축 쓰기 스트림 열기
        raw_hasher = hashlib.sha256()
        out_hasher = hashlib.sha256()

        # 압축 파일에 기록하면서 출력 바이트 해시를 동시 누적하는 래퍼
        class HashingWriter:

            # 출력 파일 객체 보관
            def __init__(self, target_stream):
                self._stream = target_stream

            # 기록과 동시에 압축 출력 해시 갱신
            def write(self, chunk):
                out_hasher.update(chunk)
                return self._stream.write(chunk)

            # 내부 파일 오프셋 반환
            def tell(self):
                return self._stream.tell()

            # 내부 버퍼 비움 위임
            def flush(self):
                return self._stream.flush()

        with os.fdopen(fd, "wb") as output, gzip.GzipFile(
            fileobj=HashingWriter(output), mode="wb", compresslevel=1, mtime=0
        ) as packed:

            # 행 크기·총 용량 확인 후 확장 산출물에 직렬화된 한 줄 기록
            def entry(data):
                # 중첩 기록 함수에서 바깥쪽 출력 바이트 누계 사용
                nonlocal output_bytes
                # 확장된 전체 비압축 출력 크기 누적
                output_bytes += len(data)
                # 한 행과 전체 비압축·압축 출력의 크기 상한 확인
                if (
                    len(data) > MAX_ROW_BYTES
                    or output_bytes > MAX_RAW_BYTES
                    or output.tell() > MAX_COMPRESSED_BYTES
                ):
                    # 행 또는 전체 산출물 크기 상한 초과로 기록 중단
                    raise ValueError("OBSERVATION_OUTPUT_LIMIT")
                # 검사한 관측 행을 압축 스트림에 기록
                packed.write(data)

            # 원시 관측 압축 파일을 바이트 해시 누적과 함께 줄 단위로 읽음
            with path.open("rb") as raw_stream:

                # 읽기 도중 원시 압축 파일 해시를 동시에 누적하는 래퍼
                class HashingReader:

                    # 압축 파일 읽기 위임 및 해시 갱신
                    def read(self, size=-1):
                        chunk = raw_stream.read(size)
                        if chunk:
                            raw_hasher.update(chunk)
                        return chunk

                with gzip.GzipFile(fileobj=HashingReader(), mode="rb") as source:
                    # 원시 관측 출처 연결용 행 번호 초기화
                    line_number = 0
                    # 행 크기 초과를 탐지할 수 있는 범위까지만 압축 해제하여 읽음
                    while line := source.readline(MAX_ROW_BYTES + 1):
                        # 현재 원시 관측의 실제 행 번호 증가
                        line_number += 1
                        # 대량 파일 처리 중 취소 검사 함수 존재 여부 확인
                        if check_cancelled:
                            # 취소된 작업의 근거 확장 처리 중단
                            check_cancelled()
                        # 압축 해제하여 읽은 원시 자료 크기 누적
                        raw_bytes += len(line)
                        # 행 크기와 전체 압축 해제 크기 상한 확인
                        if len(line) > MAX_ROW_BYTES or raw_bytes > MAX_RAW_BYTES:
                            # 과도한 압축 해제 또는 거대 행 입력 거부
                            raise ValueError("OBSERVATION_INPUT_LIMIT")
                        # 현재 원시 관측 행을 구조화 자료로 읽음
                        row = json.loads(line)
                        # 파일 첫 행의 원본 출처와 확장 헤더 처리
                        if line_number == 1:
                            # 첫 행이 예상한 원본 영상의 헤더인지 확인
                            if row.get("kind") != "HEADER" or row.get("sourceSha256") != source_sha256:
                                # 잘못된 헤더 또는 다른 원본의 파일 거부
                                raise ValueError("OBSERVATION_HEADER_INVALID")
                        # 이미 측정이 추가된 산출물을 다시 확장하는지 확인
                        if str(row.get("kind", "")).startswith("INTERACTION_OBSERVATION"):
                            # 중복 측정 확장 거부
                            raise ValueError("OBSERVATION_ALREADY_ENRICHED")
                        # 원시 관측의 자료 내용을 유지한 채 확장 파일에 복사
                        entry(serial(row))
                        # 파일 첫 행의 원본 출처와 확장 헤더 처리
                        if line_number == 1:
                            # 확장 방법 출처 또는 최종 처리 집계를 별도 기록으로 추가
                            entry(serial(
                                {
                                    "kind": "INTERACTION_OBSERVATION_HEADER",
                                    "schemaVersion": (
                                        SCHEMA_V4
                                        if pitch_mode
                                        else (
                                            SCHEMA_V3
                                            if rich_mode
                                            else (SCHEMA_V2 if compensated else SCHEMA_V1)
                                        )
                                    ),
                                    "sourceSha256": source_sha256,
                                    "method": (
                                        METHOD_V4
                                        if pitch_mode
                                        else (
                                            METHOD_V3
                                            if rich_mode
                                            else (METHOD_V2 if compensated else METHOD)
                                        )
                                    ),
                                    "upstreamArtifactSha256": artifact["contentSha256"],
                                    # 이번 측정에 사용한 실제 구현 파일 해시 보존
                                    "implementationSha256": {
                                        "adapter": digest(Path(__file__)),
                                        "measurements": digest(
                                            Path(__file__).parent.parent / "domain/interactions.py"
                                        ),
                                    },
                                    # 규정 판단 사실로 승인되지 않은 측정임을 명시
                                    "admission": "NOT_ADMITTED",
                                }
                            ))
                        # 실패 기록으로 표본 연속성이 끊긴 경우 확인
                        if row.get("kind") in ("FRAME_FAILURE", "RUN_FAILURE"):
                            # 실패 구간을 가로질러 변위를 계산하지 않도록 이력 초기화
                            engine.reset()
                            carried.engine.reset()
                        # 화면 표본이 아닌 메타데이터와 실패 기록인지 확인
                        if row.get("kind") != "FRAME":
                            # 원시 기록은 보존하되 화면 측정 생성만 건너뜀
                            continue
                        # 측정 대상으로 읽은 프레임 수 누적
                        frames += 1
                        # 프레임 처리 상한 확인
                        if frames > MAX_FRAMES:
                            # 지나치게 많은 표본의 확장 처리 중단
                            raise ValueError("OBSERVATION_FRAME_LIMIT")
                        # 현재 프레임의 원본 상대 시각 읽음
                        ms = row["frame"]["timestampMs"]
                        # 닫힌 샷 구간으로 현재 시각을 매핑해 마지막 프레임 탈락 방지
                        matching = [s for s in shots if s.start_ms <= ms <= s.end_ms]
                        # 샷이 유일하면 샷 번호를 쓰고 모호하면 미연결 연속 구간 표시
                        segment = (
                            f"shot-{matching[0].index}"
                            if len(matching) == 1
                            else f"unmapped-{row['continuityId']}"
                        )
                        # 기존 행과 이월 행이 함께 쓰는 원시 행 출처와 근거 연결 준비
                        link = partial(
                            linkedRow,
                            # 원시 파일 해시와 행 번호 및 행 해시 묶음
                            upstream={
                                "artifactSha256": artifact["contentSha256"],
                                "lineNumber": line_number,
                                "rowSha256": hashlib.sha256(line).hexdigest(),
                            },
                            media=media,
                            ms=ms,
                            mapped=len(matching) == 1,
                        )
                        # 현재 표본의 참여자 쌍별 중립 측정 생성
                        for observation in engine.update(row, segment):
                            # 관측 기록 예산이 이미 소진됐는지 확인
                            if full:
                                # 직렬화 없이 생략 관측 수만 누적
                                omitted += 1
                                # 다음 관측으로 이동
                                continue
                            # 출처와 근거를 연결한 관측 한 건 직렬화
                            data = link(observation)
                            # 서버 색인의 관측 한 행 상한을 넘는지 확인
                            if len(data) > MAX_OBSERVATION_BYTES:
                                # 거대 관측 행은 기록하지 않고 생략 수만 누적
                                omitted += 1
                                # 다음 관측으로 이동
                                continue
                            # 관측 행 수 또는 바이트 예산 초과 여부 확인
                            if count >= BUDGET_ROWS or kept + len(data) > BUDGET_BYTES:
                                # 이후 관측을 모두 생략하도록 예산 소진 표시
                                full = True
                                # 예산을 넘은 관측의 생략 수 누적
                                omitted += 1
                                # 다음 관측으로 이동
                                continue
                            # 중복 없이 관측된 중립 후보 식별자 수집
                            candidate_ids.add(observation["candidateId"])
                            # 기록한 측정 관측 수 누적
                            count += 1
                            # 기록한 관측 행의 바이트 누계 증가
                            kept += len(data)
                            # 각 화면 측정의 성공과 누락 사유 집계
                            for value in observation["measurements"].values():
                                # 실제 수치가 생성된 측정만 성공 수에 합산
                                measured += value["state"] == "MEASURED"
                                # 측정 불가 사유별 빈도 누적
                                for reason in value["reasons"]:
                                    # 같은 측정 불가 사유의 발생 수 증가
                                    missing[reason] = missing.get(reason, 0) + 1
                            # 원시 행 출처와 미디어 근거를 연결한 중립 관측 기록
                            entry(data)
                        # 기존 행을 모두 측정한 뒤 이월 쌍의 행을 따로 보관
                        carried.sample(row, segment, link)
                    # 헤더조차 없는 빈 입력 파일인지 확인
                    if not line_number:
                        # 비어 있는 원시 관측 파일 거부
                        raise ValueError("OBSERVATION_HEADER_MISSING")
                    # gzip 트레일러까지 읽어 전체 원본 바이트 해시 완결
                    while tail := raw_stream.read(65536):
                        raw_hasher.update(tail)
            # 스트림으로 계산한 원시 관측 파일 해시 무결성 검증
            actual_raw_sha = raw_hasher.hexdigest()
            if actual_raw_sha != expected_sha:
                if verified_input is not None:
                    raise ValueError("OBSERVATION_ARTIFACT_UNVERIFIED")
                # 출처가 바뀐 원시 관측의 확장 결과 게시 중단
                raise ValueError("OBSERVATION_INPUT_CHANGED")
            # 연결에 사용한 모든 로컬 미디어 파일 무결성 재확인
            for item in local_media:
                # 처리 도중 근거 파일 위치 또는 내용이 변경되었는지 확인
                if digest(boundPath(root, item["path"])) != item["contentSha256"]:
                    # 변경된 미디어를 참조하는 측정 결과 게시 중단
                    raise ValueError("OBSERVATION_MEDIA_CHANGED")
            # 기존 행이 예산을 넘었으면 이월 행에 줄 자리가 없는 것으로 처리
            slots = 0 if full else BUDGET_ROWS - count
            # 요약 행의 여유를 남긴 전체 출력 상한과 기존 행이 쓰고 남은 예산 계산
            room = min(
                BUDGET_BYTES - kept,
                MAX_RAW_BYTES - MAX_ROW_BYTES - output_bytes,
                MAX_COMPRESSED_BYTES - MAX_ROW_BYTES - output.tell(),
            )
            # 기존 행 뒤에 기록한 이월 행 수 초기화
            extra = 0
            for data in carried.rows:
                # 남은 자리나 용량을 처음 넘는 이월 행부터 모두 생략
                if extra >= slots or len(data) > room:
                    break
                entry(data)
                extra += 1
                room -= len(data)
            # 기존 행만 센 집계와 두 종류를 합한 행 수 구성
            summary = {
                "kind": "INTERACTION_OBSERVATION_SUMMARY",
                "sourceSha256": source_sha256,
                "frameCount": frames,
                "candidateCount": len(candidate_ids),
                "observationCount": count + extra,
                # 예산 초과나 거대 행으로 기록하지 않은 관측의 존재와 수 표시
                "truncated": omitted > 0,
                "omittedObservationCount": omitted,
                "measuredValueCount": measured,
                "missingMeasurementReasons": missing,
                # 행동 유형을 분류한 사건이 없음을 측정 수와 별도로 기록
                "typedIncidentCount": 0,
                "reason": "ACTION_TYPE_AND_DIRECTION_METHODS_UNAVAILABLE",
            }
            # 이월 정보가 있는 원시 파일에만 이월 행의 별도 집계 추가
            if carried.present:
                summary["carriedObservationCount"] = extra
                summary["carriedOmittedCount"] = carried.omitted + len(carried.rows) - extra
                summary["carriedReason"] = carried.reason
            # 확장 방법 출처 또는 최종 처리 집계를 별도 기록으로 추가
            entry(serial(summary))
        # 압축 마무리 후 실제 최종 파일 크기 재확인
        if temporary.stat().st_size > MAX_COMPRESSED_BYTES:
            # 행 또는 전체 산출물 크기 상한 초과로 기록 중단
            raise ValueError("OBSERVATION_OUTPUT_LIMIT")
        # 게시할 확장 파일의 상대 경로·형식·해시·크기 구성
        result = {
            "path": target.relative_to(root).as_posix(),
            "contentType": "application/gzip",
            "contentSha256": out_hasher.hexdigest(),
            "sizeBytes": temporary.stat().st_size,
        }
        # 이미 존재하는 이름을 덮어쓰지 않고 완성된 파일만 공개
        os.link(temporary, target)  # 기존 산출물 교체 없이 원자적 게시
        # 원시 파일 대신 참조할 측정 확장 산출물 정보 반환
        return result
    # 성공 또는 실패와 관계없이 임시 이름 정리
    finally:
        # 게시된 파일 링크는 유지하고 임시 파일 이름 제거
        temporary.unlink(missing_ok=True)
