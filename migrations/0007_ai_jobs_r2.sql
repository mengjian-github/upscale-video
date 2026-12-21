-- 0007_ai_jobs_r2.sql — the cloud AI jobs keep their source and output as
-- objects in the VIDEO_BUCKET R2 bucket (backend-contract.md): a job row now
-- names the object's key instead of holding the bytes.

ALTER TABLE ai_jobs ADD COLUMN source_key TEXT;
ALTER TABLE ai_jobs ADD COLUMN output_key TEXT;
