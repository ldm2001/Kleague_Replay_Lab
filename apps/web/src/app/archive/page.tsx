// 페이지 메타데이터 자료형 가져옴
import type { Metadata } from "next";
// 아카이브 자료 조립 함수 가져옴
import { archiveAssist } from "../../bootstrap/archive";
// 아카이브 페이지 화면 가져옴
import { ArchiveView } from "../../views/Archive";

// IFAB 규정 아카이브 메타데이터 정의
export const metadata: Metadata = {
    title: "IFAB 규정 아카이브 | K리그 판정 보조",
    description: "IFAB 2025-26 · 2026-27 경기규칙 공식 원문과 조항 요약 체크 기준"
};

// IFAB 규정 아카이브 라우트 구성
export default function ArchivePage() {
    // 서버에서 조립한 IFAB 병기 규정 인용 기준 전달
    return <ArchiveView assist={archiveAssist()} />;
}
