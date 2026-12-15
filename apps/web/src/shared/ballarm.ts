// 사건 관측 자료형과 구조 검증 기능 가져오기
import type { IncidentRecordV1 } from "./incident";
import { incidentRecordData } from "./schema";

// 미확인 상태와 사유의 자료 구조 정의
type Unknown = { state: "UNKNOWN"; value: null; reasons: readonly string[] };

// 행위 유형 가설의 자료 구조 정의
type ActionHypothesis =
    | Unknown
    | {
          // 현재 확인 상태
          state: "HYPOTHESIS";
          // 관찰 행위 유형
          value: "HAND_ARM_BALL_CONTACT";
          // 확인 또는 가설 사유 목록
          reasons: readonly string[];
          // 관측 또는 검사 방법
          method: { id: string; version: string };
          // 가설에 연결된 관측 식별자 목록
          observationIds: readonly string[];
      };

// 단일 인물 추적 조각의 자료 구조 정의
type Participant = {
    // 현재 연속 구간의 추적 식별자
    trackId: string;
    // 추적이 이어지는 구간 식별자
    continuityId: number;
    // 관측 영상 구간 식별자
    segmentId: string;
    // 실제 신원과 구분된 추적 상태
    identityState: "TRACK_FRAGMENT_ONLY";
};

// 공 검출 정보의 자료 구조 정의
type BallDetection = {
    // 프레임 안 공 검출 식별자
    detectionId: number;
    // 공 추적 식별자 또는 빈 값
    trackId: string | null;
    // 공 검출 사각형 좌표
    box: readonly [number, number, number, number];
    // 모델 검출 점수
    score: number;
};

// 득점 단서 연계 정보의 자료 구조 정의
type GoalCueLink = {
    // 연결된 득점 후보 식별자 또는 빈 값
    linkedGoalCandidateId: string | null;
    // 접촉 시각과 득점 단서 시각 차이
    deltaMs: number | null;
};

// 화면 좌표 측정값의 자료 구조 정의
type Measurement = {
    // 현재 확인 상태
    state: "MEASURED" | "UNKNOWN";
    // 값
    value: number | null;
    // 확인 불가 사유 목록
    reasons: readonly string[];
    // 측정값의 단위
    unit: "px" | "px_per_s" | "deg";
    // 원본 기준 시작 시각
    startMs: number;
    // 원본 기준 종료 시각
    endMs: number;
};

// 단일 인물 공 관측과 사건 기록의 출처 연결 자료 구조 정의
export interface BallArmRecordLink {
    // 후보 식별자
    candidateId: string;
    // 관측 식별자
    observationId: string;
    // 경합 사건 식별자
    incidentId: string;
    // 사건 안의 행위 식별자
    actionId: string;
}

// 단일 선수와 공의 비공개 중립 관측 계약의 자료 구조 정의
export interface BallArmObservationV1 {
    // 결과 종류
    kind: "BALL_ARM_OBSERVATION";
    // 전송 자료의 구조 버전
    schemaVersion: "ball-arm-observation-v1";
    // 일반 후보 식별자
    candidateId: string;
    // 시각별 관측 식별자
    observationId: string;
    // 원본 영상의 내용 해시
    sourceSha256: string;
    // 원본 기준 시작 시각
    startMs: number;
    // 원본 기준 종료 시각
    endMs: number;
    // 단일 참여자 추적 조각 정보
    participant: Participant;
    // 프레임 안 공 검출 정보
    ball: BallDetection;
    // 측정 좌표계와 카메라 보정 여부
    coordinateSpace:
        | "SOURCE_IMAGE_PIXELS_UNCOMPENSATED"
        | "SOURCE_IMAGE_PIXELS_WITH_CAMERA_COMPENSATION";
    // 해당 관측의 원본 프레임 정보
    frame: { timestampMs: number; width: number; height: number; [key: string]: unknown };
    // 화면 좌표에서 계산한 측정값
    measurements: Record<string, Measurement>;
    // 관찰된 행위 유형 가설
    actionType: ActionHypothesis;
    // 접촉 관측의 미확인 보존
    contact: Unknown;
    // 득점 단서 연계 정보
    goalCue: GoalCueLink;
    // 관측 또는 검사 방법
    method: {
        // 고유 식별자
        id: "ball-arm-image-measurements-v1";
        // 좌표 측정에 사용할 관절 점수의 최소값
        keypointScoreMinimum: number;
        // 같은 연속 관측으로 연결할 최대 시간 간격
        maxGapMs: number;
    };
    // 원시 입력 출처
    upstream: { artifactSha256: string; lineNumber: number; rowSha256: string };
    // 관련 영상 근거 목록
    evidence: readonly {
        // 증거 목록에서의 순서
        evidenceIndex: number;
        // 결과 종류
        kind: "FRAME" | "CLIP";
        // 파일 경로
        path: string;
        // 원본 기준 관측 시각
        timestampMs: number;
        // 원본 기준 시작 시각
        startMs: number;
        // 원본 기준 종료 시각
        endMs: number;
        // 파일 내용의 해시
        contentSha256: string;
        // 클립이 전후 측정 구간 전체를 포함하는지 여부
        coversMeasurementWindow: boolean;
    }[];
    // 증거 연결이 부족한 이유
    evidenceReasons: readonly string[];
    // 후보와 유형별 사건 기록의 출처 연결
    recordLinks: readonly BallArmRecordLink[];
}

// 핸드볼 관측 측정 항목별 허용 단위 정의
export const BALL_ARM_UNITS: Readonly<Record<string, Measurement["unit"]>> = Object.freeze({
    // 선수 검출 상자 높이 기록
    actorBoxHeight: "px",
    // 공 중심과 왼쪽 핸드볼 판정 팔 구역 최단 거리 기록
    ballToLeftPlayableArmDistance: "px",
    // 공 중심과 오른쪽 핸드볼 판정 팔 구역 최단 거리 기록
    ballToRightPlayableArmDistance: "px",
    // 공 중심과 왼쪽 비핸드볼 어깨 안전 구역 최단 거리 기록
    ballToLeftShoulderSafeDistance: "px",
    // 공 중심과 오른쪽 비핸드볼 어깨 안전 구역 최단 거리 기록
    ballToRightShoulderSafeDistance: "px",
    // 공의 카메라 보정 화면 속력 기록
    ballSpeed: "px_per_s",
    // 공의 직전 표본 대비 속력 변화량 기록
    ballSpeedDelta: "px_per_s",
    // 공의 이동 방향 굴절 각도 기록
    ballDirectionChange: "deg",
    // 왼손목의 공 방향 접근 속도 기록
    leftArmTowardBallSpeed: "px_per_s",
    // 오른손목의 공 방향 접근 속도 기록
    rightArmTowardBallSpeed: "px_per_s",
    // 왼쪽 팔 몸통 축 대비 벌림 각도 기록
    leftArmAbductionAngle: "deg",
    // 오른쪽 팔 몸통 축 대비 벌림 각도 기록
    rightArmAbductionAngle: "deg",
    // 왼손목의 어깨선 대비 상방 높이 기록
    leftWristAboveShoulder: "px",
    // 오른손목의 어깨선 대비 상방 높이 기록
    rightWristAboveShoulder: "px",
    // 선수 몸통 수직 기울기 각도 기록
    torsoTiltAngle: "deg",
    // 선수의 카메라 보정 화면 속력 기록
    actorCompensatedSpeed: "px_per_s"
});

// 음수 값을 허용하는 핸드볼 측정 항목 집합 정의
const SIGNED_BALL_ARM: ReadonlySet<string> = new Set([
    "ballSpeedDelta",
    "leftArmTowardBallSpeed",
    "rightArmTowardBallSpeed",
    "leftWristAboveShoulder",
    "rightWristAboveShoulder"
]);

// 검사 전 임의 객체의 자료 구조 정의
type Data = Record<string, unknown>;

// 객체 형식 확인
const obj = (v: unknown): v is Data => typeof v === "object" && v !== null && !Array.isArray(v);

// 필수 필드 확인
const keys = (v: unknown, names: readonly string[]): v is Data =>
    obj(v) && Object.keys(v).length === names.length && names.every((k) => Object.hasOwn(v, k));

// 문자열 범위 확인
const text = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 256;

// 해시 형식 확인
const sha = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);

// 시각 범위 확인
const time = (v: unknown): v is number =>
    typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

// 배열과 항목 수 제한 확인
const list = (v: unknown, maximum = 128): v is unknown[] =>
    Array.isArray(v) && v.length <= maximum && Object.keys(v).length === v.length;

// 문자열 목록 확인
const texts = (v: unknown): v is string[] => list(v, 32) && v.every(text);

// 유한 수치 확인
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

// 미확인 관측 확인
const unknownClaim = (v: unknown): boolean =>
    keys(v, ["state", "value", "reasons"]) &&
    v.state === "UNKNOWN" &&
    v.value === null &&
    texts(v.reasons) &&
    v.reasons.length > 0;

// 행위 유형 가설 확인
const actionClaim = (v: unknown, observationId: string): boolean =>
    unknownClaim(v) ||
    (keys(v, ["state", "value", "reasons", "method", "observationIds"]) &&
        v.state === "HYPOTHESIS" &&
        v.value === "HAND_ARM_BALL_CONTACT" &&
        texts(v.reasons) &&
        v.reasons.length > 0 &&
        keys(v.method, ["id", "version"]) &&
        text(v.method.id) &&
        text(v.method.version) &&
        texts(v.observationIds) &&
        v.observationIds.length === 1 &&
        v.observationIds[0] === observationId);

// 참여자 추적 정보 확인
const participantData = (v: unknown): v is Participant =>
    keys(v, ["trackId", "continuityId", "segmentId", "identityState"]) &&
    text(v.trackId) &&
    time(v.continuityId) &&
    text(v.segmentId) &&
    v.identityState === "TRACK_FRAGMENT_ONLY";

// 공 검출 정보 확인
const ballData = (v: unknown, width: number, height: number): boolean => {
    // 공 검출 필드와 점수 및 사각형 좌표 검사
    if (
        !keys(v, ["detectionId", "trackId", "box", "score"]) ||
        !time(v.detectionId) ||
        !(v.trackId === null || text(v.trackId)) ||
        !finite(v.score) ||
        v.score < 0 ||
        v.score > 1 ||
        !Array.isArray(v.box) ||
        v.box.length !== 4 ||
        !v.box.every(finite)
    ) {
        // 필수 조건 불충족 결과 반환
        return false;
    }
    // 사각형 좌표의 화면 경계 및 양수 크기 확인
    const [x1, y1, x2, y2] = v.box as [number, number, number, number];
    return x1 >= 0 && y1 >= 0 && x1 < x2 && x2 <= width && y1 < y2 && y2 <= height;
};

// 득점 단서 연계 정보 확인
const goalCueData = (v: unknown): boolean =>
    keys(v, ["linkedGoalCandidateId", "deltaMs"]) &&
    ((v.linkedGoalCandidateId === null && v.deltaMs === null) ||
        (text(v.linkedGoalCandidateId) &&
            typeof v.deltaMs === "number" &&
            Number.isSafeInteger(v.deltaMs)));

// 원본 프레임 정보 확인
const frameData = (v: unknown, endMs: number): boolean => {
    // 프레임 필수 필드와 해상도 및 시간축 검증
    if (
        !keys(v, [
            "decodedIndex",
            "streamIndex",
            "pts",
            "timeBase",
            "originPts",
            "originTimeBase",
            "timestampMs",
            "width",
            "height",
            "timestampSource"
        ]) ||
        !time(v.decodedIndex) ||
        !time(v.streamIndex) ||
        !time(v.width) ||
        !v.width ||
        !time(v.height) ||
        !v.height ||
        v.width * v.height > 4096 * 2160 ||
        v.timestampMs !== endMs ||
        v.timestampSource !== "DECODER_PTS" ||
        typeof v.pts !== "number" ||
        !Number.isSafeInteger(v.pts) ||
        typeof v.originPts !== "number" ||
        !Number.isSafeInteger(v.originPts) ||
        !keys(v.timeBase, ["numerator", "denominator"]) ||
        !keys(v.originTimeBase, ["numerator", "denominator"])
    ) {
        // 필수 조건 불충족 결과 반환
        return false;
    }
    // 유리수 시간 단위 참조
    const b = v.timeBase;
    const o = v.originTimeBase;
    // 분자와 분모 양의 정수 확인
    if (![b.numerator, b.denominator, o.numerator, o.denominator].every((n) => time(n) && n > 0)) {
        // 잘못된 시간 단위 거절
        return false;
    }
    // 원본 표시 시각 환산 분모와 분자 계산
    const denominator = BigInt(b.denominator as number) * BigInt(o.denominator as number);
    const numerator =
        (BigInt(v.pts) * BigInt(b.numerator as number) * BigInt(o.denominator as number) -
            BigInt(v.originPts) * BigInt(o.numerator as number) * BigInt(b.denominator as number)) *
        1000n;
    // 음수 시각 거절
    if (numerator < 0n) return false;
    // 반올림 시각 계산
    const whole = numerator / denominator;
    const remainder = numerator % denominator;
    const rounded =
        whole +
        (remainder * 2n > denominator || (remainder * 2n === denominator && whole % 2n === 1n)
            ? 1n
            : 0n);
    // 환산 시각과 기록 시각 일치 여부 반환
    return rounded === BigInt(endMs);
};

// 단일 인물과 공 관측 구조 검증
export function ballArmData(value: unknown): value is BallArmObservationV1 {
    // 직렬화 오류를 거절 결과로 변환하는 실행 구간
    try {
        // 최대 크기와 최상위 필드 계약 확인
        if (
            new TextEncoder().encode(JSON.stringify(value)).length > 1_000_000 ||
            !keys(value, [
                "kind",
                "schemaVersion",
                "candidateId",
                "observationId",
                "sourceSha256",
                "startMs",
                "endMs",
                "participant",
                "ball",
                "coordinateSpace",
                "frame",
                "measurements",
                "actionType",
                "contact",
                "goalCue",
                "method",
                "upstream",
                "evidence",
                "evidenceReasons",
                "recordLinks"
            ])
        ) {
            // 최상위 구조 불일치 반환
            return false;
        }
        // 검사 대상 객체 참조
        const v = value;
        // 판본과 식별자 및 참여자·프레임·공 계약 확인
        if (
            v.kind !== "BALL_ARM_OBSERVATION" ||
            v.schemaVersion !== "ball-arm-observation-v1" ||
            !text(v.candidateId) ||
            !/^ballarm-[a-f0-9]{64}$/.test(v.candidateId) ||
            !text(v.observationId) ||
            !/^observation-[a-f0-9]{64}$/.test(v.observationId) ||
            !sha(v.sourceSha256) ||
            !time(v.startMs) ||
            !time(v.endMs) ||
            v.startMs > v.endMs ||
            !participantData(v.participant) ||
            (v.coordinateSpace !== "SOURCE_IMAGE_PIXELS_UNCOMPENSATED" &&
                v.coordinateSpace !== "SOURCE_IMAGE_PIXELS_WITH_CAMERA_COMPENSATION") ||
            !frameData(v.frame, v.endMs) ||
            !ballData(v.ball, (v.frame as Data).width as number, (v.frame as Data).height as number) ||
            !actionClaim(v.actionType, v.observationId) ||
            !unknownClaim(v.contact) ||
            !goalCueData(v.goalCue) ||
            !keys(v.method, ["id", "keypointScoreMinimum", "maxGapMs"]) ||
            v.method.id !== "ball-arm-image-measurements-v1" ||
            v.method.keypointScoreMinimum !== 0.3 ||
            v.method.maxGapMs !== 250 ||
            !keys(v.upstream, ["artifactSha256", "lineNumber", "rowSha256"]) ||
            !sha(v.upstream.artifactSha256) ||
            !sha(v.upstream.rowSha256) ||
            !time(v.upstream.lineNumber) ||
            v.upstream.lineNumber === 0 ||
            !keys(v.measurements, Object.keys(BALL_ARM_UNITS)) ||
            !list(v.evidence) ||
            !texts(v.evidenceReasons) ||
            !list(v.recordLinks)
        ) {
            // 기본 계약 불충족 반환
            return false;
        }
        // 측정 항목별 상태·단위·범위 검증
        for (const [name, m] of Object.entries(v.measurements)) {
            // 측정 공통 필드와 시간 범위 확인
            if (
                !keys(m, ["state", "value", "unit", "startMs", "endMs", "reasons"]) ||
                m.unit !== BALL_ARM_UNITS[name] ||
                !texts(m.reasons) ||
                !time(m.startMs) ||
                !time(m.endMs) ||
                m.startMs < v.startMs ||
                m.endMs !== v.endMs ||
                m.startMs > m.endMs
            ) {
                // 잘못된 측정 항목 거절
                return false;
            }
            // 미확인 상태와 실측 상태 분기 확인
            if (m.state === "UNKNOWN") {
                if (m.value !== null || !m.reasons.length) return false;
            } else if (
                m.state !== "MEASURED" ||
                !finite(m.value) ||
                m.reasons.length ||
                (!SIGNED_BALL_ARM.has(name) && m.value < 0) ||
                (m.unit === "deg" && m.value > 180)
            ) {
                // 허용 범위 밖 측정값 거절
                return false;
            }
        }
        // 가장 이른 측정 시각 계산
        const earliest = Math.min(
            ...Object.values(v.measurements).map((m) => (m as Measurement).startMs)
        );
        // 증거 인덱스 중복 확인 집합 생성
        const indices = new Set<number>();
        // 근거 항목별 형식과 구간 포함 여부 확인
        for (const e of v.evidence) {
            if (
                !keys(e, [
                    "evidenceIndex",
                    "kind",
                    "path",
                    "timestampMs",
                    "startMs",
                    "endMs",
                    "contentSha256",
                    "coversMeasurementWindow"
                ]) ||
                !time(e.evidenceIndex) ||
                indices.has(e.evidenceIndex) ||
                !text(e.path) ||
                e.path.startsWith("/") ||
                e.path.split("/").includes("..") ||
                e.path.includes("\\") ||
                !sha(e.contentSha256) ||
                !time(e.startMs) ||
                !time(e.endMs) ||
                e.startMs > e.endMs ||
                !time(e.timestampMs) ||
                (e.kind === "FRAME"
                    ? e.timestampMs !== v.endMs ||
                      e.timestampMs < e.startMs ||
                      e.timestampMs > e.endMs
                    : e.kind !== "CLIP" || e.startMs > v.endMs || e.endMs < v.endMs) ||
                e.coversMeasurementWindow !==
                    (e.kind === "CLIP" && e.startMs <= earliest && e.endMs >= v.endMs)
            ) {
                // 잘못된 근거 항목 거절
                return false;
            }
            // 처리한 증거 순번 등록
            indices.add(e.evidenceIndex);
        }
        // 출처 연결 항목 일치 확인 결과 반환
        return v.recordLinks.every(
            (link) =>
                keys(link, ["candidateId", "observationId", "incidentId", "actionId"]) &&
                link.candidateId === v.candidateId &&
                link.observationId === v.observationId &&
                text(link.incidentId) &&
                text(link.actionId)
        );
    } catch {
        // 예외 발생 시 계약 불충족 반환
        return false;
    }
}

// 단일 인물과 공 관측과 사건 기록의 출처 연결 확인
export function ballArmLineage(
    observation: unknown,
    record: IncidentRecordV1,
    actionId: string
): BallArmRecordLink | null {
    // 구조와 원본 해시 및 핸드볼 유형 가설 확인
    if (
        !ballArmData(observation) ||
        !incidentRecordData(record) ||
        observation.sourceSha256 !== record.sourceSha256 ||
        observation.actionType.state !== "HYPOTHESIS"
    ) {
        // 연결 불가 빈 값 반환
        return null;
    }
    // 대상 행위 조회
    const action = record.actions.find((a) => a.id === actionId);
    // 핸드볼 유형과 시간 범위 및 대상 부재 확인
    if (
        !action ||
        action.type !== "HAND_ARM_BALL_CONTACT" ||
        action.targetActorId !== null ||
        action.startMs < observation.startMs ||
        action.endMs > observation.endMs
    ) {
        // 일치하지 않는 행위 빈 값 반환
        return null;
    }
    // 행위자 추적 조각 일치 확인
    const matched = record.actors
        .find((a) => a.id === action.actorId)
        ?.tracklets.some(
            (t) =>
                t.trackId === observation.participant.trackId &&
                t.continuityId === String(observation.participant.continuityId) &&
                t.segmentId === observation.participant.segmentId &&
                action.segmentId === observation.participant.segmentId
        );
    // 추적 불일치 빈 값 반환
    if (!matched) return null;
    // 출처 연결 반환
    return {
        candidateId: observation.candidateId,
        observationId: observation.observationId,
        incidentId: record.incidentId,
        actionId
    };
}
