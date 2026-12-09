// 아카이브 자료 조립 함수 가져옴
import { archiveAssist } from "../../bootstrap/archive";
// 아카이브 페이지 화면 가져옴
import { ArchiveView } from "../../views/Archive";

// 판정 일관성 아카이브와 규정 가이드 라우트 구성
export default function ArchivePage() {
    // 서버에서 조립한 공식 판례와 병기 규정 기준 전달
    return <ArchiveView assist={archiveAssist()} />;
}
