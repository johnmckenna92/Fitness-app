-- ==============================================================================
-- QA HOTFIX: COACH DOCUMENTS CLIENT STORAGE SELECT RLS
-- Manual execution ONLY in Supabase SQL Editor. Idempotent & safe to re-run.
-- Ensures active trainer-linked clients can sign/read both direct coach
-- documents ({trainer_id}/{client_id}/*) and Welcome Pack library PDFs
-- ({trainer_id}/library/{doc_id}.pdf) in the private coach-documents bucket.
-- ==============================================================================

DROP POLICY IF EXISTS "Clients can select own coach documents" ON storage.objects;
CREATE POLICY "Clients can select own coach documents"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'coach-documents'
    AND array_length(storage.foldername(name), 1) = 2
    AND (storage.foldername(name))[1] = public.get_my_active_trainer_id()::text
    AND (storage.foldername(name))[2] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Clients can select shared library coach documents" ON storage.objects;
CREATE POLICY "Clients can select shared library coach documents"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'coach-documents'
    AND array_length(storage.foldername(name), 1) = 2
    AND (storage.foldername(name))[1] = public.get_my_active_trainer_id()::text
    AND (storage.foldername(name))[2] = 'library'
    AND EXISTS (
      SELECT 1 FROM public.coach_documents cd
      WHERE cd.client_id = auth.uid()
        AND cd.trainer_id = public.get_my_active_trainer_id()
        AND cd.storage_path = storage.objects.name
    )
  );
