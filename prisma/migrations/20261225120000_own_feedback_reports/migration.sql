-- A person reads the reports about the app they have sent themselves (#3638; ADR-0095).
--
-- Additive: two policies, for reading only. No table, column or row is touched, and the previous release
-- neither needs them nor sees anything through them: it reads these tables as `administration` alone.
--
-- Until now only the administration read a report. A report sent without signing in has no `userId`, so it
-- is nobody's here. Adding one stays with the task `feedback`, and changing one with `administration`.

CREATE POLICY "person_scope" ON "feedback_report" FOR SELECT
    USING ("userId" = (SELECT current_setting('stamporama.person_id', true)));

CREATE POLICY "person_scope" ON "feedback_attachment" FOR SELECT
    USING (EXISTS (SELECT 1 FROM "feedback_report" p WHERE p."id" = "feedback_attachment"."feedbackReportId"
                   AND p."userId" = (SELECT current_setting('stamporama.person_id', true))));
