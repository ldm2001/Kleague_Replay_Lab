// 밀리초를 분과 초 시각 문구로 변환
export const time = (value: number): string => {
    // 음수 시간을 0초로 보정
    const seconds = Math.max(0, Math.floor(value / 1000));
    // 분과 초 형식 생성
    return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
};

// 밀리초 구간 길이를 초 또는 분과 초 문구로 변환
export const duration = (value: number): string => {
    // 음수 길이를 0초로 보정
    const seconds = Math.max(0, Math.round(value / 1000));
    // 1분 미만 길이는 초만 표기
    if (seconds < 60) {
        return `${seconds}초`;
    }
    // 1분 이상 길이의 남은 초 계산
    const rest = seconds % 60;
    // 남은 초가 없으면 분만 표기
    return rest === 0
        ? `${Math.floor(seconds / 60)}분`
        : `${Math.floor(seconds / 60)}분 ${rest}초`;
};

// 장면 시작과 끝 시각 및 길이를 한 줄 문구로 조합
export const range = (start: number, end: number): string =>
    `${time(start)} ~ ${time(end)} · ${duration(end - start)}`;
