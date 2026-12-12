-- 2단계 보강 작업이 분석 식별자를 대상으로 가지도록 대상 제약 갱신
ALTER TABLE processing_jobs
  DROP CONSTRAINT processing_jobs_target_check;

ALTER TABLE processing_jobs
  ADD CONSTRAINT processing_jobs_target_check CHECK (
    (job_type IN ('VALIDATE_VIDEO', 'DELETE_VIDEO_ASSET') AND video_asset_id IS NOT NULL AND analysis_id IS NULL)
    OR
    (job_type IN ('ANALYZE_VIDEO', 'ENRICH_PERCEPTION', 'PURGE_ANALYSIS') AND analysis_id IS NOT NULL AND video_asset_id IS NULL)
  );
