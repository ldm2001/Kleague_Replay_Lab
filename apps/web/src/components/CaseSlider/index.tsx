// 화면 구성에 필요한 기능과 공유 자료 형식 읽음
import * as React from "react";
import "./style.css";

// 검토 범위 카드 한 건의 읽기 전용 자료 형식 정의
type CaseItem = Readonly<{
    // 카드 제목 형식 정의
    title: string;
    // 카드 설명 형식 정의
    text: string;
    // 카드 색상 구분 형식 정의
    tone: string;
    // 카드 이미지 주소 형식 정의
    image: string;
}>;

// 화면 구성에 필요한 읽기 전용 입력 속성 형식 정의
type Props = Readonly<{ items: readonly CaseItem[] }>;

// 검토 범위 고정 4열 카드 묶음
export function CaseSlider({ items }: Props) {
    // 검토 범위 고정 격자 반환
    return (
        <div className="case-slider">
            {/* 검토 범위 카드 목록의 화면 묶음 표시 */}
            <div className="case-grid" role="list">
                {items.map((item) => (
                    <article className={`case-card ${item.tone}`} key={item.title} role="listitem">
                        {/* 검토 예시 이미지의 화면 묶음 표시 */}
                        <div className="case-art">
                            {/* 검토 범위의 이미지 표시 */}
                            <img
                                // 표시할 영상이나 이미지 주소 연결
                                src={item.image}
                                // 이미지를 볼 수 없을 때 사용할 설명 연결
                                alt={`${item.title} 판정 예시`}
                                // 화면 접근 시 필요한 이미지를 늦게 읽도록 지정
                                loading="lazy"
                                // 이미지 해독으로 화면 갱신이 막히지 않도록 지정
                                decoding="async"
                            />
                        </div>
                        {/* 검토 범위의 항목 제목 표시 */}
                        <h3>{item.title}</h3>
                        {/* 검토 범위의 안내 문구 표시 */}
                        <p>{item.text}</p>
                    </article>
                ))}
            </div>
        </div>
    );
}
