"use client";

// 화면 구성에 필요한 기능과 공유 자료 형식 읽음
import * as React from "react";
import type { ReviewAssistView } from "@replay/shared-types";
import { Footer } from "../../components/Footer";
import { Header } from "../../components/Header";
import { ReviewAssistPanel } from "../../components/ReviewAssistPanel";

// 독립 판례와 규정 아카이브 화면 구성
export function ArchiveView({ assist }: Readonly<{ assist: ReviewAssistView }>) {
    // 공통 상단과 아카이브 본문 및 푸터 조합 반환
    return (
        <div className="archive-page">
            {/* 상단 이동 헤더 표시 */}
            <Header mode="analysis" />
            {/* 판례·규정 아카이브 본문 표시 */}
            <main className="archive-main">
                {/* 페이지 제목과 분석 진입 링크 표시 */}
                <header className="archive-title">
                    <div>
                        <p>Decision archive</p>
                        <h1>판정 일관성 아카이브</h1>
                    </div>
                    <a href="/analyze">영상 분석하기</a>
                </header>
                {/* 공식 판례 비교와 IFAB 2025-26과 2026-27 체크 기준 표시 */}
                <ReviewAssistPanel assist={assist} standalone />
            </main>
            {/* 공통 푸터 표시 */}
            <Footer />
        </div>
    );
}
