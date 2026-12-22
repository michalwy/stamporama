-- The database keeps one collection's rows from another: vocabularies, tags, faults, catalogues and
-- checklists (#3463; ADR-0095).
--
-- Row-level security on the tables below, as 20261222070000_act_for_one_collection began it: a row is
-- read or written only in a transaction that has said which collection it acts for, with the setting
-- `stamporama.collection_id`, which ends with the transaction. Not set, or empty, it is nobody's id.
--
--   * A table that says which collection a row is in compares that.
--   * One that does not belongs to its parent, and its rows go where the parent's go. The policies
--     look the parent up by its primary key, and through the parent's own collection.
--   * A link between two rows (a tag on a copy, a fault on a copy, a stamp on a checklist) belongs to
--     the tag, the fault and the checklist. Whether the other end is the same collection's is checked
--     where the link is written, as before.
--
-- Additive: no row, column or index is touched, and no role is made or named. The policies are enabled
-- and not forced, so they do not bind the owner of the tables. The app connects as the owner, and the
-- previous release works on this schema exactly as before. They do bind every other role that is
-- neither a superuser nor has BYPASSRLS: from here on it reads no row of these tables, and a `pg_dump`
-- run as such a role stops with an error.
--
-- Only the owner of the tables may do this, which is the account that has made them all.

-- ── Vocabularies, each with its names in other languages ──

ALTER TABLE "stamp_format" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_format"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "stamp_format_translation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_format_translation"
    USING (EXISTS (
        SELECT 1 FROM "stamp_format" p
        WHERE p."id" = "stamp_format_translation"."stampFormatId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "stamp_format" p
        WHERE p."id" = "stamp_format_translation"."stampFormatId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "stamp_subtype" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_subtype"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "stamp_subtype_translation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_subtype_translation"
    USING (EXISTS (
        SELECT 1 FROM "stamp_subtype" p
        WHERE p."id" = "stamp_subtype_translation"."stampSubtypeId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "stamp_subtype" p
        WHERE p."id" = "stamp_subtype_translation"."stampSubtypeId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "stamp_color" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_color"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "stamp_color_translation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_color_translation"
    USING (EXISTS (
        SELECT 1 FROM "stamp_color" p
        WHERE p."id" = "stamp_color_translation"."stampColorId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "stamp_color" p
        WHERE p."id" = "stamp_color_translation"."stampColorId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "stamp_watermark" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_watermark"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "stamp_watermark_translation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_watermark_translation"
    USING (EXISTS (
        SELECT 1 FROM "stamp_watermark" p
        WHERE p."id" = "stamp_watermark_translation"."stampWatermarkId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "stamp_watermark" p
        WHERE p."id" = "stamp_watermark_translation"."stampWatermarkId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "stamp_paper" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_paper"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "stamp_paper_translation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_paper_translation"
    USING (EXISTS (
        SELECT 1 FROM "stamp_paper" p
        WHERE p."id" = "stamp_paper_translation"."stampPaperId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "stamp_paper" p
        WHERE p."id" = "stamp_paper_translation"."stampPaperId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "stamp_printing" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_printing"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "stamp_printing_translation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_printing_translation"
    USING (EXISTS (
        SELECT 1 FROM "stamp_printing" p
        WHERE p."id" = "stamp_printing_translation"."stampPrintingId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "stamp_printing" p
        WHERE p."id" = "stamp_printing_translation"."stampPrintingId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "stamp_issue_format" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_issue_format"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "stamp_issue_format_translation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_issue_format_translation"
    USING (EXISTS (
        SELECT 1 FROM "stamp_issue_format" p
        WHERE p."id" = "stamp_issue_format_translation"."stampIssueFormatId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "stamp_issue_format" p
        WHERE p."id" = "stamp_issue_format_translation"."stampIssueFormatId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "stamp_size_preset" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_size_preset"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

-- ── Tags, and what carries them ──

ALTER TABLE "tag" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "tag"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "issue_tag" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "issue_tag"
    USING (EXISTS (
        SELECT 1 FROM "tag" p
        WHERE p."id" = "issue_tag"."tagId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "tag" p
        WHERE p."id" = "issue_tag"."tagId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "stamp_tag" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "stamp_tag"
    USING (EXISTS (
        SELECT 1 FROM "tag" p
        WHERE p."id" = "stamp_tag"."tagId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "tag" p
        WHERE p."id" = "stamp_tag"."tagId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "item_tag" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "item_tag"
    USING (EXISTS (
        SELECT 1 FROM "tag" p
        WHERE p."id" = "item_tag"."tagId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "tag" p
        WHERE p."id" = "item_tag"."tagId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "auction_lot_tag" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "auction_lot_tag"
    USING (EXISTS (
        SELECT 1 FROM "tag" p
        WHERE p."id" = "auction_lot_tag"."tagId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "tag" p
        WHERE p."id" = "auction_lot_tag"."tagId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- ── Faults, and the copies that have them ──

ALTER TABLE "fault" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "fault"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "fault_translation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "fault_translation"
    USING (EXISTS (
        SELECT 1 FROM "fault" p
        WHERE p."id" = "fault_translation"."faultId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "fault" p
        WHERE p."id" = "fault_translation"."faultId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "item_fault" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "item_fault"
    USING (EXISTS (
        SELECT 1 FROM "fault" p
        WHERE p."id" = "item_fault"."faultId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "fault" p
        WHERE p."id" = "item_fault"."faultId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- ── Catalogues: the publisher, its catalogues, their editions ──

ALTER TABLE "catalog_vendor" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "catalog_vendor"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "catalog_name" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "catalog_name"
    USING (EXISTS (
        SELECT 1 FROM "catalog_vendor" p
        WHERE p."id" = "catalog_name"."vendorId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "catalog_vendor" p
        WHERE p."id" = "catalog_name"."vendorId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "catalog_edition" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "catalog_edition"
    USING (EXISTS (
        SELECT 1 FROM "catalog_name" n
        JOIN "catalog_vendor" v ON v."id" = n."vendorId"
        WHERE n."id" = "catalog_edition"."catalogNameId" AND v."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "catalog_name" n
        JOIN "catalog_vendor" v ON v."id" = n."vendorId"
        WHERE n."id" = "catalog_edition"."catalogNameId" AND v."collectionId" = current_setting('stamporama.collection_id', true)
    ));

-- ── Checklists ──

ALTER TABLE "checklist" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "checklist"
    USING ("collectionId" = current_setting('stamporama.collection_id', true))
    WITH CHECK ("collectionId" = current_setting('stamporama.collection_id', true));

ALTER TABLE "checklist_translation" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "checklist_translation"
    USING (EXISTS (
        SELECT 1 FROM "checklist" p
        WHERE p."id" = "checklist_translation"."checklistId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "checklist" p
        WHERE p."id" = "checklist_translation"."checklistId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));

ALTER TABLE "checklist_stamp" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "collection_scope" ON "checklist_stamp"
    USING (EXISTS (
        SELECT 1 FROM "checklist" p
        WHERE p."id" = "checklist_stamp"."checklistId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ))
    WITH CHECK (EXISTS (
        SELECT 1 FROM "checklist" p
        WHERE p."id" = "checklist_stamp"."checklistId" AND p."collectionId" = current_setting('stamporama.collection_id', true)
    ));
