-- 점수판 관측을 분석 기록에 보존하는 열 추가
ALTER TABLE analyses
  ADD COLUMN scoreboard jsonb;
