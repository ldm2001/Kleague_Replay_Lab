-- 2단계 백그라운드 모델·음향 보강 작업 종류 추가
ALTER TYPE job_type ADD VALUE IF NOT EXISTS 'ENRICH_PERCEPTION';
