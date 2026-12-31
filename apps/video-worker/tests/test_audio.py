from __future__ import annotations
import json
import os
import subprocess
import sys
import tempfile
from dataclasses import asdict
from pathlib import Path
import numpy as np
import pytest
from replay_video import sound
from replay_video.infrastructure import audio
from replay_video.infrastructure.audio import (
    AudioFrameMeasures,
    AudioScanStatus,
    UnsupportedAudioError,
    WhistleCueDetector,
    frameMeasures,
    audioCues,
    pcmScan,
)


# 음향 표본률을 시험 조건에 맞춰 고정
SAMPLE_RATE = 48_000

# 정상 종료 코드와 파형 출력이 있어도 디코더 오류를 실패로 분류
@pytest.mark.parametrize("size", [32, 200_000])
def test_decoder_stderr(tmp_path, monkeypatch, size):
    # 실제 파이프를 사용하는 자식 실행기 보관
    original = audio.subprocess.Popen
    # 프레임 경계 이후 오류와 파이프 용량 초과 오류를 생성하는 자식 코드 구성
    code = (
        "import os; os.write(1, bytes(19200)); os.close(1); "
        f"os.write(2, b'E' * {size})"
    )

    # 디코더 대신 같은 출력 계약의 실제 자식 프로세스 생성
    def decoder(command, **kwargs):
        return original([sys.executable, "-c", code], **kwargs)

    # 디코더 출력 처리만 격리하고 메타데이터 추정 제외
    monkeypatch.setattr(audio.subprocess, "Popen", decoder)
    metadata = audio._MediaAudioMetadata(1, 48000, 1, 0, 0, 100)
    scan = pcmScan(tmp_path / "source", metadata)
    # 부분 파형을 완료 관측이나 정상 무음으로 공개하지 않음 확인
    assert scan.status is AudioScanStatus.FAILED
    assert scan.reason == "DECODE_FAILED"
    assert scan.cues == ()
    assert scan.scanned_start_ms is None
    assert scan.scanned_end_ms is None

# 빈 파형과 잘린 실수 표본의 완료 오인 방지 확인
@pytest.mark.parametrize("size", [0, 3])
def test_incomplete_pcm(tmp_path, monkeypatch, size):
    # 정상 종료하지만 파형이 없거나 표본 바이트가 잘린 자식 실행기 준비
    original = audio.subprocess.Popen

    # 실제 파이프에서 불완전한 실수 표본 출력 재현
    def decoder(command, **kwargs):
        return original([
            sys.executable, "-c", f"import os; os.write(1, bytes({size}))"
        ], **kwargs)

    monkeypatch.setattr(audio.subprocess, "Popen", decoder)
    metadata = audio._MediaAudioMetadata(1, 48000, 1, 0, 0, 100)
    scan = pcmScan(tmp_path / "source", metadata)
    # 실제 표본이 없는 성공 응답을 정상 무음으로 오인하지 않음 확인
    assert scan.status is AudioScanStatus.FAILED
    assert scan.reason == "DECODE_FAILED"

# 출력 없는 디코더의 시간 제한과 취소 이후 자식 프로세스 회수 확인
@pytest.mark.parametrize("cancel", [False, True])
def test_decoder_pipes(tmp_path, monkeypatch, cancel):
    # 실제 자식 프로세스의 종료 상태를 확인할 목록 준비
    original = audio.subprocess.Popen
    children = []

    # 양쪽 파이프를 열어둔 채 대기하는 디코더 생성
    def decoder(command, **kwargs):
        child = original([sys.executable, "-c", "import time; time.sleep(60)"], **kwargs)
        children.append(child)
        return child

    # 짧은 대기 한도로 시험 시간을 제한
    monkeypatch.setattr(audio.subprocess, "Popen", decoder)
    monkeypatch.setattr(audio, "PROCESS_TIMEOUT_SECONDS", 0.05)
    metadata = audio._MediaAudioMetadata(1, 48000, 1, 0, 0, 100)
    cancellation = RuntimeError("test cancellation")

    # 자식 생성 이후의 취소 요청 재현
    def checkpoint():
        if children:
            raise cancellation

    if cancel:
        # 취소를 디코딩 실패로 바꾸지 않고 동일 예외로 전달 확인
        with pytest.raises(RuntimeError) as caught:
            pcmScan(tmp_path / "source", metadata, checkpoint)
        assert caught.value is cancellation
    else:
        # 출력 없는 디코더의 기한 초과 상태 확인
        scan = pcmScan(tmp_path / "source", metadata)
        assert scan.status is AudioScanStatus.FAILED
        assert scan.reason == "DECODE_TIMEOUT"
    # 실패와 취소 모두 자식 프로세스와 파이프 해제 확인
    assert children[0].poll() is not None
    assert children[0].stdout.closed
    assert children[0].stderr.closed

# 시험용 음 프레임 반환
def toneFrame(*frequencies_hz: float, sample_rate_hz: int = SAMPLE_RATE) -> np.ndarray:
    # 한 프레임에 해당하는 100밀리초 표본 시각 배열 계산
    time = np.arange(sample_rate_hz // 10, dtype=np.float64) / sample_rate_hz
    # 여러 주파수의 사인파를 겹쳐 시험 파형 생성
    waveform = sum(np.sin(2 * np.pi * frequency * time) for frequency in frequencies_hz)
    # 음 개수에 따라 진폭을 정규화하고 단일 채널 배열로 반환
    return (0.2 * waveform / max(len(frequencies_hz), 1))[:, None]

# 휘슬 대역 두세 음의 감사 가능한 양성 프레임 확인
@pytest.mark.parametrize("frequencies", [(3_700, 4_100), (3_650, 4_000, 4_350)])
def test_whistle_tones(frequencies):
    # 음향 프레임의 전력과 다중 주파수 특성 측정
    measures = frameMeasures(toneFrame(*frequencies), SAMPLE_RATE)

    # 휘슬 유사 신호 여부가 참이거나 비어 있지 않은지 확인
    assert measures.is_whistle_like
    # 음향 실효 진폭이 허용 경계 조건을 만족하는지 확인
    assert measures.rms >= 1e-4
    # 분석 대역 전력 비율이 허용 경계 조건을 만족하는지 확인
    assert measures.band_power_ratio >= 0.15
    # 정규화된 주파수 엔트로피가 허용 경계 조건을 만족하는지 확인
    assert measures.normalized_spectral_entropy <= 0.65
    # 주요 주파수 목록의 개수가 합성 주파수 목록의 개수와 일치하는지 확인
    assert len(measures.peak_frequencies_hz) == len(frequencies)
    # 주요 주파수 목록이 예상 계약과 일치하는지 확인
    assert measures.peak_frequencies_hz == pytest.approx(frequencies, abs=12)

# 무음·대역 밖·단일 음의 양성 제외 확인
@pytest.mark.parametrize(
    "waveform",
    [
        np.zeros((4_800, 1), dtype=np.float64),
        toneFrame(2_000),
        toneFrame(4_000),
    ],
    ids=["silence", "outside-band-tone", "single-band-tone"],
)
def test_negative_tones(waveform):
    # 휘슬 유사 신호 여부가 거짓이거나 비어 있는지 확인
    assert not frameMeasures(waveform, SAMPLE_RATE).is_whistle_like

# 백색·대역 제한 잡음의 다중 음 단서 제외 확인
def test_noise_rejection():
    # 잡음 시험을 재현할 고정 시드 난수 생성기 준비
    random = np.random.default_rng(20260909)
    # 평균이 영인 백색 잡음으로 넓은 주파수 에너지 분포 재현
    white = random.normal(0, 0.1, (4_800, 1))
    # 주파수별 복소 진폭 배열을 지정 크기와 자료형의 시험 배열로 생성
    spectrum = np.zeros(2_401, dtype=np.complex128)
    # 표본률에 대응하는 양의 주파수 축 계산
    frequencies = np.fft.rfftfreq(4_800, 1 / SAMPLE_RATE)
    # 휘슬 분석 범위인 3500에서 4500헤르츠의 주파수만 선택
    band = (frequencies >= 3_500) & (frequencies <= 4_500)
    # 선택 대역의 실수부와 허수부에 독립 잡음 배치
    spectrum[band] = random.normal(size=band.sum()) + 1j * random.normal(size=band.sum())
    # 시험 주파수 성분을 시간축 잡음 파형으로 복원 결과을 후속 비교에 사용할 값으로 보관
    band_noise = np.fft.irfft(spectrum, n=4_800)[:, None]

    # 휘슬 유사 신호 여부가 거짓이거나 비어 있는지 확인
    assert not frameMeasures(white, SAMPLE_RATE).is_whistle_like
    # 음향 프레임의 전력과 다중 주파수 특성 측정
    band_measures = frameMeasures(band_noise, SAMPLE_RATE)
    # 분석 대역 전력 비율이 허용 경계 조건을 만족하는지 확인
    assert band_measures.band_power_ratio >= 0.15
    # 휘슬 유사 신호 여부가 거짓이거나 비어 있는지 확인
    assert not band_measures.is_whistle_like

# 역위상 스테레오의 파형 상쇄 대신 채널 전력 사용 확인
def test_antiphase_power():
    # 지정 주파수를 겹친 시험 음향 프레임 생성
    mono = toneFrame(3_700, 4_100)
    # 서로 반대 위상인 파형을 두 채널로 결합
    stereo = np.column_stack((mono[:, 0], -mono[:, 0]))

    # 휘슬 유사 신호 여부가 참이거나 비어 있지 않은지 확인
    assert frameMeasures(stereo, SAMPLE_RATE).is_whistle_like

# 24킬로헤르츠 입력의 100밀리초 프레임과 동일 주파수 대역 확인
def test_24khz_band():
    # 음향 프레임의 전력과 다중 주파수 특성 측정
    measures = frameMeasures(toneFrame(3_700, 4_100, sample_rate_hz=24_000), 24_000)

    # 휘슬 유사 신호 여부가 참이거나 비어 있지 않은지 확인
    assert measures.is_whistle_like
    # 주요 주파수 목록이 예상 계약과 일치하는지 확인
    assert measures.peak_frequencies_hz == pytest.approx((3_700, 4_100), abs=12)

# 단일 프레임 충격 제거 확인
def test_impulse_filter():
    # 단일 충격 파형을 지정 크기와 자료형의 시험 배열로 생성
    impulse = np.zeros((4_800, 1), dtype=np.float64)
    # 단일 충격 파형을 시험 조건에 맞춰 고정
    impulse[2_400, 0] = 1.0

    # 휘슬 유사 신호 여부가 거짓이거나 비어 있는지 확인
    assert not frameMeasures(impulse, SAMPLE_RATE).is_whistle_like

# 잘못된 형태·타입·비유한 프레임 값 거부 확인
@pytest.mark.parametrize(
    "waveform",
    [
        np.zeros(4_800),
        np.zeros((4_800, 0)),
        np.zeros((4_799, 1)),
        np.zeros((4_800, 1), dtype=np.complex128),
        np.array([[np.nan]] * 4_800),
        np.array([[np.inf]] * 4_800),
        np.array([["audio"]] * 4_800),
    ],
)
def test_invalid_waveforms(waveform):
    # 잘못된 형태·타입·비유한 프레임 값 거부를 위한 예상 예외 확인
    with pytest.raises(ValueError):
        # 음향 프레임의 전력과 다중 주파수 특성 측정
        frameMeasures(waveform, SAMPLE_RATE)

# 전체 분석 대역 미포함 표본률의 미지원 확인
def test_low_sample_rate():
    # 전체 분석 대역 미포함 표본률의 미지원을 위한 예상 예외 확인
    with pytest.raises(UnsupportedAudioError):
        # 음향 프레임의 전력과 다중 주파수 특성 측정
        frameMeasures(np.zeros((800, 1)), 8_000)

# 프레임 측정값 반환
def stubMeasures(positive: bool, rms: float = 0.1) -> AudioFrameMeasures:
    # 실제 주파수 계산 대신 양성 여부가 정해진 측정값 반환
    return AudioFrameMeasures(
        is_whistle_like=positive,
        rms=rms,
        band_power_ratio=0.9 if positive else 0.0,
        normalized_spectral_entropy=0.2 if positive else 1.0,
        peak_frequencies_hz=(3_700.0, 4_100.0) if positive else (),
        local_peak_count=2 if positive else 0,
    )

# 음향 단서 수집
def cueSequence(sequence: list[bool], *, offset_ms: int = 0, end_ms: int | None = None):
    # 연속 프레임으로 음향 단서를 묶는 검출기 생성
    detector = WhistleCueDetector(media_end_ms=end_ms)
    # 관측 단서 목록을 누적할 빈 자료 구조 준비
    cues = []
    # 양성·음성 순서에 100밀리초 간격을 붙여 검출기에 전달
    for index, positive in enumerate(sequence):
        # 단서 검출기에 입력을 반영하여 상태 갱신
        cue = detector.frame(stubMeasures(positive), offset_ms + index * 100)
        # 검출기가 종료된 단서를 내놓은 경우에만 수집
        if cue is not None:
            # 관측 단서 목록에 이번 항목 추가
            cues.append(cue)
    # 입력이 끝날 때 아직 열린 양성 구간 마감
    final = detector.finalCue()
    # 마감 과정에서 마지막 단서가 생겼는지 분기
    if final is not None:
        # 관측 단서 목록에 이번 항목 추가
        cues.append(final)
    # 관측 단서 목록을 호출자에게 반환
    return cues

# 연속 양성 두 프레임의 원본 범위 단서 생성 확인
def test_contiguous_cue():
    # 연속 양성 프레임을 음향 단서 구간으로 집계
    cues = cueSequence([False, True, True, False], offset_ms=1_000)

    # 관측 단서 목록이 예상 계약과 일치하는지 확인
    assert [asdict(cue) for cue in cues] == [{
        "start_ms": 1_100,
        "end_ms": 1_300,
        "peak_frequencies_hz": (3_700.0, 4_100.0),
        "frame_count": 2,
        "kind": "WHISTLE_LIKE_AUDIO",
        "method": "spectral-multitone-v1",
    }]

# 비양성 프레임의 양성 구간 연결 차단과 짧은 구간 제거 확인
def test_cue_gaps():
    # 연속 양성 프레임을 음향 단서 구간으로 집계
    cues = cueSequence([True, False, True, True, False, True])

    # 시작 시각 · 종료 시각 목록이 예상 계약과 일치하는지 확인
    assert [(cue.start_ms, cue.end_ms) for cue in cues] == [(200, 400)]

# 단서 종료의 메타데이터 종료 범위 제한 확인
def test_cue_upper_bound():
    # 연속 양성 프레임을 음향 단서 구간으로 집계
    cues = cueSequence([True, True, True], offset_ms=900, end_ms=1_150)

    # 시작 시각 · 종료 시각 · 프레임 수 목록이 예상 계약과 일치하는지 확인
    assert [(cue.start_ms, cue.end_ms, cue.frame_count) for cue in cues] == [(900, 1_150, 3)]

# 단서 시작의 영상 원점 제한 확인
def test_cue_origin_bound():
    # 연속 양성 프레임을 음향 단서 구간으로 집계
    cues = cueSequence([True, True, True], offset_ms=-100)

    # 시작 시각 · 종료 시각 · 프레임 수 목록이 예상 계약과 일치하는지 확인
    assert [(cue.start_ms, cue.end_ms, cue.frame_count) for cue in cues] == [(0, 200, 3)]

# 영상 시작의 200밀리초 미만 구간의 단서 승격 방지 확인
def test_short_lead_cue():
    # 연속 양성 프레임을 음향 단서 구간으로 집계 결과이 빈 값으로 유지되는지 확인
    assert cueSequence([True, True], offset_ms=-150) == []

# 영상 끝의 200밀리초 미만 구간의 단서 승격 방지 확인
def test_short_tail_cue():
    # 연속 양성 프레임을 음향 단서 구간으로 집계 결과이 빈 값으로 유지되는지 확인
    assert cueSequence([True, True], offset_ms=900, end_ms=1_050) == []

# 미디어 명령 실행
def ffmpegTool(*arguments: str) -> None:
    # 시험 미디어 명령을 실행하고 종료 상태와 출력을 수집
    result = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *arguments],
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )
    # 외부 명령 종료 코드가 0과 일치하는지 확인
    assert result.returncode == 0, result.stderr

# 음향 지연 영상 구성
def offsetMedia(path: Path) -> None:
    # 합성 신호 생성식을 시험 조건에 맞춰 고정
    expression = "0.12*(sin(2*PI*3700*t)+sin(2*PI*4100*t))"
    # 외부 미디어 도구로 합성 시험 파일 생성
    ffmpegTool(
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=64x64:r=10:d=1",
        "-itsoffset",
        "0.3",
        "-f",
        "lavfi",
        "-i",
        f"aevalsrc={expression}:s=48000:d=0.4",
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-c:v",
        "ffv1",
        "-c:a",
        "pcm_s16le",
        str(path),
    )

# 무음 트랙 영상 구성
def silentMedia(path: Path) -> None:
    # 외부 미디어 도구로 합성 시험 파일 생성
    ffmpegTool(
        # 검은 화면 반 초 영상 입력
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=64x64:r=10:d=0.5",
        # 무음 스테레오 반 초 음성 입력
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=24000:cl=stereo:d=0.5",
        # 영상과 음성을 한 줄기씩 골라 짧은 쪽 길이에 맞춤
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-shortest",
        # 무손실 영상과 비압축 음성으로 기록
        "-c:v",
        "ffv1",
        "-c:a",
        "pcm_s16le",
        str(path),
    )

# 영상 시간축의 음향 시각 차이 보존 확인
def test_audio_offset(tmp_path):
    # 입력 영상을 시험용 기준 경로에서 구성
    source = tmp_path / "delayed.mkv"
    # 영상보다 소리가 늦게 시작하는 시험 파일 생성
    offsetMedia(source)

    # 원본 시간축으로 음향 단서 탐색
    scan = audioCues(source)

    # 처리 상태가 예상 계약과 일치하는지 확인
    assert scan.status is AudioScanStatus.COMPLETE
    # 사유가 비어 있는지 확인
    assert scan.reason is None
    # 원본 음향 표본률이 48000과 일치하는지 확인
    assert scan.source_audio_sample_rate_hz == 48_000
    # 원본 음향 채널 수가 1과 일치하는지 확인
    assert scan.source_audio_channels == 1
    # 영상 대비 음향 시각 차이가 300과 일치하는지 확인
    assert scan.audio_offset_ms == 300
    # 음향 탐색 시작 시각이 300과 일치하는지 확인
    assert scan.scanned_start_ms == 300
    # 음향 탐색 종료 시각이 700과 일치하는지 확인
    assert scan.scanned_end_ms == 700
    # 시작 시각 · 종료 시각 목록이 예상 계약과 일치하는지 확인
    assert [(cue.start_ms, cue.end_ms) for cue in scan.cues] == [(300, 700)]

# 영상 끝까지 이어진 음향의 시각 보정 중복 방지 확인
def test_tail_offset(tmp_path):
    # 입력 영상을 시험용 기준 경로에서 구성
    source = tmp_path / "delayed-to-end.mkv"
    # 합성 신호 생성식을 시험 조건에 맞춰 고정
    expression = "0.12*(sin(2*PI*3700*t)+sin(2*PI*4100*t))"
    # 외부 미디어 도구로 합성 시험 파일 생성
    ffmpegTool(
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=64x64:r=10:d=1",
        "-itsoffset",
        "0.6",
        "-f",
        "lavfi",
        "-i",
        f"aevalsrc={expression}:s=48000:d=0.4",
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-c:v",
        "ffv1",
        "-c:a",
        "pcm_s16le",
        str(source),
    )

    # 원본 시간축으로 음향 단서 탐색
    scan = audioCues(source)

    # 처리 상태가 예상 계약과 일치하는지 확인
    assert scan.status is AudioScanStatus.COMPLETE
    # 영상 대비 음향 시각 차이가 600과 일치하는지 확인
    assert scan.audio_offset_ms == 600
    # 음향 탐색 시작 시각이 600과 일치하는지 확인
    assert scan.scanned_start_ms == 600
    # 음향 탐색 종료 시각이 1000과 일치하는지 확인
    assert scan.scanned_end_ms == 1_000
    # 시작 시각 · 종료 시각 목록이 예상 계약과 일치하는지 확인
    assert [(cue.start_ms, cue.end_ms) for cue in scan.cues] == [(600, 1_000)]

# 패킷 시각 공백의 무음 보충 확인
def test_pts_gap(tmp_path):
    # 입력 영상을 시험용 기준 경로에서 구성
    source = tmp_path / "packet-gap.mkv"
    # 합성 신호 생성식을 시험 조건에 맞춰 고정
    expression = "0.12*(sin(2*PI*3700*t)+sin(2*PI*4100*t))"
    # 외부 미디어 도구로 합성 시험 파일 생성
    ffmpegTool(
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=64x64:r=10:d=1",
        "-f",
        "lavfi",
        "-i",
        f"aevalsrc={expression}:s=48000:n=4800:d=0.4",
        "-filter_complex",
        "[1:a]asetpts=PTS+gte(N\\,9600)*0.5/TB[a]",
        "-map",
        "0:v:0",
        "-map",
        "[a]",
        "-c:v",
        "ffv1",
        "-c:a",
        "pcm_s16le",
        str(source),
    )

    # 원본 시간축으로 음향 단서 탐색
    scan = audioCues(source)

    # 처리 상태가 예상 계약과 일치하는지 확인
    assert scan.status is AudioScanStatus.COMPLETE
    # 음향 탐색 시작 시각이 0과 일치하는지 확인
    assert scan.scanned_start_ms == 0
    # 음향 탐색 종료 시각이 900과 일치하는지 확인
    assert scan.scanned_end_ms == 900
    # 시작 시각 · 종료 시각 목록이 예상 계약과 일치하는지 확인
    assert [(cue.start_ms, cue.end_ms) for cue in scan.cues] == [(0, 200), (700, 900)]

# 100밀리초 패킷 시각 간격의 정확한 보존 확인
def test_exact_pts_gap(tmp_path):
    # 입력 영상을 시험용 기준 경로에서 구성
    source = tmp_path / "packet-gap-100ms.mkv"
    # 합성 신호 생성식을 시험 조건에 맞춰 고정
    expression = "0.12*(sin(2*PI*3700*t)+sin(2*PI*4100*t))"
    # 외부 미디어 도구로 합성 시험 파일 생성
    ffmpegTool(
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=64x64:r=10:d=1",
        "-f",
        "lavfi",
        "-i",
        f"aevalsrc={expression}:s=48000:n=4800:d=0.4",
        "-filter_complex",
        "[1:a]asetpts=PTS+gte(N\\,9600)*0.1/TB[a]",
        "-map",
        "0:v:0",
        "-map",
        "[a]",
        "-c:v",
        "ffv1",
        "-c:a",
        "pcm_s16le",
        str(source),
    )

    # 원본 시간축으로 음향 단서 탐색
    scan = audioCues(source)

    # 처리 상태가 예상 계약과 일치하는지 확인
    assert scan.status is AudioScanStatus.COMPLETE
    # 디코딩한 프레임 수가 5과 일치하는지 확인
    assert scan.decoded_frame_count == 5
    # 음향 탐색 종료 시각이 500과 일치하는지 확인
    assert scan.scanned_end_ms == 500
    # 시작 시각 · 종료 시각 목록이 예상 계약과 일치하는지 확인
    assert [(cue.start_ms, cue.end_ms) for cue in scan.cues] == [(0, 200), (300, 500)]

# 무음 음향의 단서 없는 완료 보고 확인
def test_silent_scan(tmp_path):
    # 입력 영상을 시험용 기준 경로에서 구성
    source = tmp_path / "silent.mkv"
    # 소리 트랙은 있으나 진폭이 없는 시험 영상 생성
    silentMedia(source)

    # 원본 시간축으로 음향 단서 탐색
    scan = audioCues(source)

    # 처리 상태가 예상 계약과 일치하는지 확인
    assert scan.status is AudioScanStatus.COMPLETE
    # 관측 단서 목록이 빈 값으로 유지되는지 확인
    assert scan.cues == ()
    # 디코딩한 프레임 수가 5과 일치하는지 확인
    assert scan.decoded_frame_count == 5

# 음향 없는 영상의 부재 상태 보고 확인
def test_absent_audio(tmp_path):
    # 입력 영상을 시험용 기준 경로에서 구성
    source = tmp_path / "video-only.mkv"
    # 외부 미디어 도구로 합성 시험 파일 생성
    ffmpegTool(
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=64x64:r=10:d=0.3",
        "-an",
        "-c:v",
        "ffv1",
        str(source),
    )

    # 원본 시간축으로 음향 단서 탐색
    scan = audioCues(source)

    # 처리 상태가 예상 계약과 일치하는지 확인
    assert scan.status is AudioScanStatus.ABSENT
    # 사유가 예상 계약과 일치하는지 확인
    assert scan.reason == "AUDIO_STREAM_ABSENT"

# 잘못된 미디어의 빈 완료 대신 실패 보고 확인
def test_invalid_media(tmp_path):
    # 입력 영상을 시험용 기준 경로에서 구성
    source = tmp_path / "invalid.mp4"
    # 입력 영상에 시험 내용을 기록
    source.write_text("not media", encoding="utf-8")

    # 원본 시간축으로 음향 단서 탐색
    scan = audioCues(source)

    # 처리 상태가 예상 계약과 일치하는지 확인
    assert scan.status is AudioScanStatus.FAILED
    # 사유가 예상 계약과 일치하는지 확인
    assert scan.reason == "PROBE_FAILED"
    # 관측 단서 목록이 빈 값으로 유지되는지 확인
    assert scan.cues == ()

# 디코더 부재의 빈 완료 대신 실패 보고 확인
def test_absent_decoder(tmp_path, monkeypatch):
    # 입력 영상을 시험용 기준 경로에서 구성
    source = tmp_path / "video-only.mkv"
    # 외부 미디어 도구로 합성 시험 파일 생성
    ffmpegTool(
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=64x64:r=10:d=0.3",
        "-an",
        "-c:v",
        "ffv1",
        str(source),
    )
    # 실행 환경 변수를 고정하여 주변 환경 영향 차단
    monkeypatch.setenv("PATH", "/definitely-no-media-tools")

    # 원본 시간축으로 음향 단서 탐색
    scan = audioCues(source)

    # 처리 상태가 예상 계약과 일치하는지 확인
    assert scan.status is AudioScanStatus.FAILED
    # 사유가 예상 계약과 일치하는지 확인
    assert scan.reason == "DECODER_UNAVAILABLE"

# 실행 불가 조회 도구의 권한 예외 대신 실패 보고 확인
def test_meta_permission(tmp_path, monkeypatch):
    # 입력 영상을 시험용 기준 경로에서 구성
    source = tmp_path / "existing.media"
    # 입력 영상에 시험 내용을 기록
    source.write_bytes(b"probe is denied before contents are read")

    # 권한 거부 모형
    def permissionFault(*args, **kwargs):
        # 권한 거부 모형 경로를 재현하는 예외 발생
        raise PermissionError("ffprobe is not executable")

    # 음향 입력의 성공·실패 조건을 고정하도록 관측 대역 연결
    monkeypatch.setattr("replay_video.infrastructure.audio.subprocess.run", permissionFault)

    # 원본 시간축으로 음향 단서 탐색
    scan = audioCues(source)

    # 처리 상태가 예상 계약과 일치하는지 확인
    assert scan.status is AudioScanStatus.FAILED
    # 사유가 예상 계약과 일치하는지 확인
    assert scan.reason == "DECODER_UNAVAILABLE"

# 조회 프로세스 생성 오류의 실패 보고 확인
def test_spawn_fault(tmp_path, monkeypatch):
    # 입력 영상을 시험용 기준 경로에서 구성
    source = tmp_path / "existing.media"
    # 입력 영상에 시험 내용을 기록
    source.write_bytes(b"probe process cannot start")

    # 프로세스 생성 실패 모형
    def spawnFault(*args, **kwargs):
        # 프로세스 생성 실패 모형 경로를 재현하는 예외 발생
        raise OSError("resource temporarily unavailable")

    # 음향 입력의 성공·실패 조건을 고정하도록 관측 대역 연결
    monkeypatch.setattr("replay_video.infrastructure.audio.subprocess.run", spawnFault)

    # 원본 시간축으로 음향 단서 탐색
    scan = audioCues(source)

    # 처리 상태가 예상 계약과 일치하는지 확인
    assert scan.status is AudioScanStatus.FAILED
    # 사유가 예상 계약과 일치하는지 확인
    assert scan.reason == "PROBE_FAILED"

# 미확인 스트림 원점의 정렬 추정 대신 미지원 확인
@pytest.mark.parametrize("missing_stream_start", ["video", "audio"])
def test_absent_origin(
    tmp_path,
    monkeypatch,
    missing_stream_start,
):
    # 입력 영상을 시험용 기준 경로에서 구성
    source = tmp_path / "unknown-origin.media"
    # 입력 영상에 시험 내용을 기록
    source.write_bytes(b"probe payload supplied by the test")
    # 시험 매개변수 종류로 고를 스트림 정보를 종류별 고정 시험 자료로 구성
    streams = {
        # 시험 영상 정보를 비교에 사용할 고정 시험 자료로 구성
        "video": {
            "index": 0,
            "codec_type": "video",
            "start_time": "0.000",
            "duration": "1.000",
            "disposition": {"attached_pic": 0},
        },
        # 음향 관측 정보를 비교에 사용할 고정 시험 자료로 구성
        "audio": {
            "index": 1,
            "codec_type": "audio",
            "start_time": "0.000",
            "duration": "1.000",
            "sample_rate": "48000",
            "channels": 1,
        },
    }
    # 영상 또는 음향의 시작 시각을 제거하여 원점 미확인 상황 재현
    del streams[missing_stream_start]["start_time"]
    # 전송 본문을 비교에 사용할 고정 시험 자료로 구성
    payload = {"streams": list(streams.values()), "format": {"start_time": "0.000"}}

    # 원점 없는 스트림 조회 모형
    def originlessPayload(*args, **kwargs):
        # 외부 명령을 실행하지 않고 조회 결과를 담은 응답 결과 반환
        return subprocess.CompletedProcess(args[0], 0, stdout=json.dumps(payload), stderr="")

    # 음향 입력의 성공·실패 조건을 고정하도록 관측 대역 연결
    monkeypatch.setattr(
        "replay_video.infrastructure.audio.subprocess.run", originlessPayload
    )

    # 원본 시간축으로 음향 단서 탐색
    scan = audioCues(source)

    # 처리 상태가 예상 계약과 일치하는지 확인
    assert scan.status is AudioScanStatus.UNSUPPORTED
    # 사유가 예상 계약과 일치하는지 확인
    assert scan.reason == "TIMELINE_ORIGIN_UNAVAILABLE"

# 시간 범위 없는 미디어의 미지원 보고 확인
def test_unbounded_media(tmp_path, monkeypatch):
    # 입력 영상을 시험용 기준 경로에서 구성
    source = tmp_path / "unknown-duration.media"
    # 입력 영상에 시험 내용을 기록
    source.write_bytes(b"probe payload supplied by the test")
    # 전송 본문을 비교에 사용할 고정 시험 자료로 구성
    payload = {
        "streams": [
            {
                "index": 0,
                "codec_type": "video",
                "start_time": "0.000",
                "disposition": {"attached_pic": 0},
            },
            {
                "index": 1,
                "codec_type": "audio",
                "start_time": "0.000",
                "sample_rate": "48000",
                "channels": 1,
            },
        ],
        "format": {},
    }

    # 길이 없는 조회 모형
    def durationlessPayload(*args, **kwargs):
        # 외부 명령을 실행하지 않고 조회 결과를 담은 응답 결과 반환
        return subprocess.CompletedProcess(args[0], 0, stdout=json.dumps(payload), stderr="")

    # 음향 입력의 성공·실패 조건을 고정하도록 관측 대역 연결
    monkeypatch.setattr("replay_video.infrastructure.audio.subprocess.run", durationlessPayload)

    # 원본 시간축으로 음향 단서 탐색
    scan = audioCues(source)

    # 처리 상태가 예상 계약과 일치하는지 확인
    assert scan.status is AudioScanStatus.UNSUPPORTED
    # 사유가 예상 계약과 일치하는지 확인
    assert scan.reason == "NO_TIME_TARGET"

# 명령행 보고서의 관측 범위와 심판 판단 분리 확인
def test_cli_scope(tmp_path):
    # 입력 영상을 시험용 기준 경로에서 구성
    source = tmp_path / "silent.mkv"
    # 분석 보고서를 시험용 기준 경로에서 구성
    report = tmp_path / "audio-report.json"
    # 소리 트랙은 있으나 진폭이 없는 시험 영상 생성
    silentMedia(source)
    # 시험 미디어 명령을 실행하고 종료 상태와 출력을 수집
    result = subprocess.run(
        [
            sys.executable,
            "-m",
            'replay_video.sound',
            str(source),
            str(report),
        ],
        cwd=Path(__file__).parents[1],
        env={**os.environ, "PYTHONPATH": "src"},
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )

    # 외부 명령 종료 코드가 0과 일치하는지 확인
    assert result.returncode == 0, result.stderr
    # 저장된 문자열을 구조화된 자료로 읽음
    payload = json.loads(report.read_text(encoding="utf-8"))
    # 처리 상태가 예상 계약과 일치하는지 확인
    assert payload["status"] == "COMPLETE"
    # 음향 단서 수가 0과 일치하는지 확인
    assert payload["cueCount"] == 0
    # 평가 범위가 예상 계약과 일치하는지 확인
    assert payload["scope"] == "OBSERVED_AUDIO_CUE_ONLY"
    # 미평가 항목이 예상 계약과 일치하는지 확인
    assert payload["notAssessed"] == ["SOURCE_IDENTITY", "REFEREE_DECISION", "RESTART_TYPE"]
    # 시간축 정규화 정보가 예상 계약과 일치하는지 확인
    assert (
        payload["method"]["timelineNormalization"]
        == "FIRST_AUDIO_PTS_TO_ZERO_GAPS_FILLED_WITH_SILENCE"
    )
    # 합성 비교를 실제 원본 음향 관측으로 오인하지 않도록 한계 명시 확인
    assert any("not observed source audio" in limitation for limitation in payload["limitations"])
    # 휘슬 분석 주파수 대역의 경계 한계가 보고서에 남는지 확인
    assert any("band edges" in limitation for limitation in payload["limitations"])
    # 명령행 요약에 완료 상태와 영 개 단서 및 보고서 경로가 나오는지 확인
    assert f"status=COMPLETE cues=0 report={report}" in result.stdout

# 동시 생성된 보고서 대상의 덮어쓰기 방지 확인
def test_publication_race(
    tmp_path, monkeypatch
):
    # 분석 보고서를 시험용 기준 경로에서 구성
    report = tmp_path / "audio-report.json"
    # 경합 상황을 주입한 뒤 실제 게시를 이어갈 원래 연결 함수 보관
    real_link = os.link

    # 동시 파일 연결 모형
    def linkRace(source, destination, *args, **kwargs):
        # 시험에 사용할 파일 경로 구성 결과에 시험 내용을 기록
        Path(destination).write_text("concurrent owner", encoding="utf-8")
        # 경합 파일 생성 이후 실제 파일 연결 동작으로 복귀
        return real_link(source, destination, *args, **kwargs)

    # 게시 직전에 다른 실행이 파일을 만드는 경합 대역 연결
    monkeypatch.setattr(sound.os, "link", linkRace)

    # 동시 생성된 보고서 대상의 덮어쓰기 방지을 위한 예상 예외 확인
    with pytest.raises(FileExistsError):
        # 기존 파일을 덮어쓰지 않는 보고서 게시 시도
        sound.publication(report, {"status": "COMPLETE"})

    # 분석 보고서의 내용이 예상 계약과 일치하는지 확인
    assert report.read_text(encoding="utf-8") == "concurrent owner"

# 직접 생성하지 않은 임시 파일의 삭제 방지 확인
def test_temp_preservation(tmp_path, monkeypatch):
    # 분석 보고서를 시험용 기준 경로에서 구성
    report = tmp_path / "audio-report.json"
    # 다른 프로세스가 이미 만들었을 법한 임시 파일 경로 구성
    preexisting = report.with_name(f".{report.name}.{os.getpid()}.tmp")
    # 다른 실행이 만든 임시 파일에 시험 내용을 기록
    preexisting.write_text("another process", encoding="utf-8")

    # 임시 파일 생성 실패 모형
    def tempCollision(*args, **kwargs):
        # 임시 파일 생성 실패 모형 경로를 재현하는 예외 발생
        raise FileExistsError("simulated temporary collision")

    # 임시 파일 생성 실패를 주입하여 타인 파일 보존 경로 실행
    monkeypatch.setattr(tempfile, "NamedTemporaryFile", tempCollision)

    # 직접 생성하지 않은 임시 파일의 삭제 방지을 위한 예상 예외 확인
    with pytest.raises(FileExistsError):
        # 기존 파일을 덮어쓰지 않는 보고서 게시 시도
        sound.publication(report, {"status": "COMPLETE"})

    # 다른 실행이 만든 임시 파일의 내용이 예상 계약과 일치하는지 확인
    assert preexisting.read_text(encoding="utf-8") == "another process"
    # 분석 보고서의 존재 여부가 거짓이거나 비어 있는지 확인
    assert not report.exists()

# 출력이 원본 경로여도 기존 파일 보존 확인
def test_existing_output(tmp_path):
    # 원본과 출력이 겹치는 파일 경로를 시험용 기준 경로에서 구성
    source_and_report = tmp_path / "source.mp4"
    # 원본과 출력이 겹치는 파일 경로에 시험 내용을 기록
    source_and_report.write_bytes(b"original media bytes")

    # 출력이 원본 경로여도 기존 파일 보존을 위한 예상 예외 확인
    with pytest.raises(FileExistsError):
        # 기존 파일을 덮어쓰지 않는 보고서 게시 시도
        sound.publication(source_and_report, {"status": "COMPLETE"})

    # 원본과 출력이 겹치는 파일 경로의 내용이 예상 계약과 일치하는지 확인
    # 출력이 원본 경로여도 기존 파일 보존 확인
    assert source_and_report.read_bytes() == b"original media bytes"

# 강한 저주파 군중 잡음 속 다중음 휘슬과 트릴 휘슬 포착 및 장시간 경적 제외 확인
def test_broadband_and_warble_whistle_detection() -> None:
    rng = np.random.default_rng(20261229)
    n_samples = SAMPLE_RATE // 10
    time_axis = np.arange(n_samples, dtype=np.float64) / SAMPLE_RATE
    # 저주파에 집중된 함성·해설 배경 잡음 합성
    raw_noise = rng.normal(0.0, 1.0, n_samples)
    spec = np.fft.rfft(raw_noise)
    freqs = np.fft.rfftfreq(n_samples, d=1 / SAMPLE_RATE)
    spec *= np.where(freqs < 1_500, 1.8, 0.08)
    crowd = np.fft.irfft(spec, n=n_samples)
    crowd = crowd / max(np.std(crowd), 1e-9) * 0.25

    # 함성 속 2.8kHz+3.3kHz 다중음 휘슬(전체 대역 비중 약 5.5퍼센트) 포착 확인
    multi_whistle = 0.06 * (np.sin(2 * np.pi * 2_800 * time_axis) + np.sin(2 * np.pi * 3_300 * time_axis))
    multi_measures = frameMeasures((crowd + multi_whistle)[:, None], SAMPLE_RATE)
    assert multi_measures.is_whistle_like
    assert multi_measures.band_power_ratio < 0.15

    # 3.1kHz에 40Hz 진폭 트릴이 실린 구슬 휘슬 포착 확인
    trill_env = 0.55 + 0.45 * np.sin(2 * np.pi * 40 * time_axis)
    warble_whistle = 0.13 * trill_env * np.sin(2 * np.pi * 3_100 * time_axis)
    warble_measures = frameMeasures((crowd + warble_whistle)[:, None], SAMPLE_RATE)
    assert warble_measures.is_whistle_like

    # 약한 2.45kHz 배음·저에너지 톤 배제 확인
    weak_vocal = 0.02 * (np.sin(2 * np.pi * 2_450 * time_axis) + np.sin(2 * np.pi * 2_900 * time_axis))
    assert not frameMeasures((crowd + weak_vocal)[:, None], SAMPLE_RATE).is_whistle_like

    # 2.5초 초과 연속 사이렌·경적은 휘슬 단서에서 제외
    long_cues = cueSequence([True] * 30, offset_ms=0)
    assert long_cues == []

# 470Hz 관악기 배음열 배제와 실제 주심 휘슬 유지 확인
def test_brass_harmonic_comb_rejection() -> None:
    n_samples = SAMPLE_RATE // 10
    time_axis = np.arange(n_samples, dtype=np.float64) / SAMPLE_RATE
    # 470Hz 기본음의 1~8차 등간격 배음열(2820·3290·3760Hz 포함) 합성
    horn = sum((0.08 / (k**0.6)) * np.sin(2 * np.pi * 470.0 * k * time_axis) for k in range(1, 9))
    assert not frameMeasures(horn[:, None], SAMPLE_RATE).is_whistle_like

    # 3580·4130Hz 실제 주심 구슬 휘슬 대역과 저역 함성 속 광대역 휘슬 유지 확인
    assert frameMeasures(toneFrame(3_580, 4_130), SAMPLE_RATE).is_whistle_like
    rng = np.random.default_rng(20261230)
    raw_noise = rng.normal(0.0, 1.0, n_samples)
    spec = np.fft.rfft(raw_noise)
    freqs = np.fft.rfftfreq(n_samples, d=1 / SAMPLE_RATE)
    spec *= np.where(freqs < 1_500, 1.8, 0.08)
    crowd = np.fft.irfft(spec, n=n_samples)
    crowd = crowd / max(np.std(crowd), 1e-9) * 0.25
    broad = 0.06 * (np.sin(2 * np.pi * 2_800 * time_axis) + np.sin(2 * np.pi * 3_300 * time_axis))
    assert frameMeasures((crowd + broad)[:, None], SAMPLE_RATE).is_whistle_like
