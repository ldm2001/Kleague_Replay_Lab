// 화면 구성에 필요한 기능과 공유 자료 형식 읽음
import * as React from "react";
import "./style.css";

// 푸터 안내 문구 속성 정의
type FooterProps = Readonly<{
    disclaimer?: string;
}>;

// 공통 푸터 반환
export function Footer({
    disclaimer = "공식 판정이 아닌 기술적 보조 의견입니다"
}: FooterProps) {
    // 공통 하단 정보 구성 반환
    return (
        <footer className="site-footer">
            {/* 하단 서비스 소개 영역 표시 */}
            <div className="footer-inner">
                {/* 서비스 이름과 설명의 화면 묶음 표시 */}
                <div className="footer-brand">
                    {/* 하단 브랜드 장식의 짧은 문구 표시 */}
                    <span className="site-mark" aria-hidden="true">
                        {/* 하단 메뉴의 짧은 문구 표시 */}
                        <span />
                    </span>
                    {/* 하단 메뉴의 강조 문구 표시 */}
                    <strong>K LEAGUE Replay Lab</strong>
                    {/* 영상 근거와 공개 규정을 비교하는 판정 보조 시스템의 안내 문구 표시 */}
                    <p>영상 근거와 공개 규정을 비교하는 판정 보조 시스템</p>
                </div>
            </div>
            {/* 공식 판정 아님 안내와 저작권의 화면 묶음 표시 */}
            <div className="footer-bottom">
                {/* 하단 고지 문구 표시 */}
                <small>{disclaimer}</small>
                {/* 저작권 안내의 보조 문구 표시 */}
                <small>Copyright © Lee Dong Min. All Rights Reserved.</small>
            </div>
        </footer>
    );
}
