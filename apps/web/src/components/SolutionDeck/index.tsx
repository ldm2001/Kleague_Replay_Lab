// 화면 구성에 필요한 리액트 기능 읽음
import * as React from "react";
import "./style.css";

// 분석 파이프라인 요약 단계 목록 생성
const flowSteps = [
    { label: "하이라이트 영상", role: "io" },
    { label: "1. 화면·음향 탐색", role: "stage" },
    { label: "2. 선수·관절 추적", role: "stage" },
    { label: "3. 경기장 좌표 보정", role: "stage" },
    { label: "4. 교차 대조·규정 연결", role: "stage" },
    { label: "근거 영상·규정 결과", role: "io" },
] as const;

// 단계별 적용 기술과 쉬운 설명 목록 생성
const stages = [
    {
        number: "01",
        tag: "탐색",
        title: "어디를 봐야 할지 먼저 좁힙니다",
        description:
            "긴 하이라이트 영상에서 잔디 위 실제 경기 구간을 가려내고 리플레이를 분리합니다. 심판 휘슬 소리와 점수판·VAR 자막 변화를 함께 포착해 확인이 필요한 후보 구간만 추립니다.",
        tech: [
            "그라운드 마스크",
            "샷·리플레이 분할",
            "휘슬 DSP 음향 탐지",
            "점수판 · VAR 자막 관측",
        ],
    },
    {
        number: "02",
        tag: "추적",
        title: "선수와 공과 몸의 자세를 따라갑니다",
        description:
            "추린 후보 구간을 촘촘하게 다시 읽으며 선수와 공의 움직임을 프레임마다 이어 붙입니다. 가까운 경합에서는 17개 신체 관절의 위치를 추정해 자세 변화와 팔·다리 배치를 기록합니다.",
        tech: [
            "RT-DETR",
            "YOLO11m",
            "ByteTrack 추적",
            "ViTPose (17관절)",
        ],
    },
    {
        number: "03",
        tag: "좌표",
        title: "카메라 화면을 경기장 지도로 옮깁니다",
        description:
            "중계 화면은 각도에 따라 거리가 달라 보이므로 경기장 선과 기준점을 인식해 실제 105×68m 평면 좌표로 변환합니다. 선수 간 지면 거리와 페널티박스 안팎 위치를 계산합니다.",
        tech: [
            "PnLCalib (HRNetV2)",
            "105×68m 피치 호모그래피",
            "페널티박스 위치 계산",
        ],
    },
    {
        number: "04",
        tag: "검증",
        title: "오탐을 걸러내고 관련 규정을 연결합니다",
        description:
            "사후 교차 대조로 단순 패스나 세리머니 같은 오탐을 줄이고 맥락 설명을 보강합니다. 외부 대조가 지연되거나 실패해도 로컬 분석으로 이어지며 공개 규정을 함께 제시합니다.",
        tech: [
            "Gemini 사후 교차 대조",
            "로컬 폴백 안전장치",
            "IFAB · K리그 규정 엔진",
        ],
    },
] as const;

// 4단계 분석 기술 파이프라인 구성 반환
export function SolutionDeck() {
    // 요약 흐름과 기술 상세와 원칙 영역 반환
    return (
        <div className="tech-overview">
            {/* 분석 전체 흐름 요약 막대 표시 */}
            <ol className="tech-flow" aria-label="분석 단계 요약">
                {flowSteps.map((step) => (
                    <li
                        className={step.role === "io" ? "tech-flow-io" : "tech-flow-stage"}
                        key={step.label}
                    >
                        {step.label}
                    </li>
                ))}
            </ol>

            {/* 단계별 적용 기술 상세 목록 표시 */}
            <ol className="tech-stages" aria-label="적용 기술 상세">
                {stages.map((stage) => (
                    <li className="tech-stage-row" key={stage.number}>
                        {/* 단계 번호와 구분 이름 표시 */}
                        <div className="tech-stage-meta">
                            <span className="tech-stage-num" aria-hidden="true">
                                {stage.number}
                            </span>
                            <span className="tech-stage-tag">{stage.tag}</span>
                        </div>
                        {/* 단계 제목과 평이한 설명 표시 */}
                        <div className="tech-stage-body">
                            <h3>{stage.title}</h3>
                            <p>{stage.description}</p>
                        </div>
                        {/* 단계에서 사용하는 승인 기술 목록 표시 */}
                        <ul className="tech-chips" aria-label={`${stage.tag} 사용 기술`}>
                            {stage.tech.map((item) => (
                                <li key={item}>
                                    <span>{item}</span>
                                </li>
                            ))}
                        </ul>
                    </li>
                ))}
            </ol>

            {/* 기술 활용 경계와 규정 판본 원칙 안내 표시 */}
            <p className="tech-principle">
                <strong>원칙 · 반칙 단정 금지</strong>
                <span>
                    AI 관측과 교차 대조는 확인이 필요한 후보를 찾는 데까지만 사용하며 반칙이나
                    오심을 확정하지 않습니다. 검증된 대회 출처에 맞는 규정 판본을 대조하고 미확인
                    경기는 IFAB 2025-26 · 2026-27 두 판본을 함께 제시합니다.
                </span>
            </p>
        </div>
    );
}
