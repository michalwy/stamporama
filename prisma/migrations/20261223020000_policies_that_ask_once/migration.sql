-- A policy asks once per statement whom the transaction acts for, not once per row (#3565; ADR-0095,
-- decisions 1 and 3).
--
-- `"collectionId" = current_setting('stamporama.collection_id', true)` calls the function for every row that is
-- read. A search that reads whole tables pays for that on each of them. In a sub-select of its own,
-- `(SELECT current_setting('stamporama.collection_id', true))`, PostgreSQL works it out once, before the first
-- row, and compares every row with the answer. No statement changes the setting while it runs, so a policy
-- lets through exactly what it did: a transaction that has said nothing, or has said it with an empty text,
-- still reaches nothing.
--
-- Every policy that asks for a setting gets this form, those of the ways through as well: PostgreSQL puts the
-- policies of one table together with OR, so one that asked for each row would keep the others slow. The
-- policy of `photo_cover` asks for none, since it goes by the photo's.
--
-- Each statement of a migration here is a transaction of its own, so one table at a time is locked, for as
-- long as it takes to write down its policy. No row is read or changed, a policy is altered in place, so there
-- is no moment without one, and no role is made or named. The policies stay enabled and not forced: they do
-- not bind the owner of the tables, as which the app connects.

-- One collection's rows.
ALTER POLICY "collection_scope" ON "agent_file_link"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "agent_import"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "agent_import_row"
    USING (EXISTS (SELECT 1 FROM "agent_import" p WHERE p."id" = "agent_import_row"."importId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "agent_import" p WHERE p."id" = "agent_import_row"."importId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "ai_batch"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "ai_batch_read"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "ai_catalogue_fill_run"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "ai_catalogue_proposal"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "ai_compare_run"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "ai_photo_read"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "ai_photo_read_candidate"
    USING (EXISTS (SELECT 1 FROM "ai_photo_read" p WHERE p."id" = "ai_photo_read_candidate"."readId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "ai_photo_read" p WHERE p."id" = "ai_photo_read_candidate"."readId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "ai_suggestion_settings"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "ai_usage"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "album"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "album_box_adjustment"
    USING (EXISTS (SELECT 1 FROM "album_entry" e JOIN "album" p ON p."id" = e."albumId" WHERE e."id" = "album_box_adjustment"."albumEntryId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "album_entry" e JOIN "album" p ON p."id" = e."albumId" WHERE e."id" = "album_box_adjustment"."albumEntryId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "album_chapter"
    USING (EXISTS (SELECT 1 FROM "album" p WHERE p."id" = "album_chapter"."albumId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "album" p WHERE p."id" = "album_chapter"."albumId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "album_chapter_area"
    USING (EXISTS (SELECT 1 FROM "album_chapter" c JOIN "album" p ON p."id" = c."albumId" WHERE c."id" = "album_chapter_area"."chapterId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "album_chapter" c JOIN "album" p ON p."id" = c."albumId" WHERE c."id" = "album_chapter_area"."chapterId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "album_entry"
    USING (EXISTS (SELECT 1 FROM "album" p WHERE p."id" = "album_entry"."albumId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "album" p WHERE p."id" = "album_entry"."albumId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "album_entry_stamp_order"
    USING (EXISTS (SELECT 1 FROM "album_entry" e JOIN "album" p ON p."id" = e."albumId" WHERE e."id" = "album_entry_stamp_order"."albumEntryId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "album_entry" e JOIN "album" p ON p."id" = e."albumId" WHERE e."id" = "album_entry_stamp_order"."albumEntryId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "album_free_page"
    USING (EXISTS (SELECT 1 FROM "album" p WHERE p."id" = "album_free_page"."albumId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "album" p WHERE p."id" = "album_free_page"."albumId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "album_free_page_element"
    USING (EXISTS (SELECT 1 FROM "album_free_page" f JOIN "album" p ON p."id" = f."albumId" WHERE f."id" = "album_free_page_element"."freePageId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "album_free_page" f JOIN "album" p ON p."id" = f."albumId" WHERE f."id" = "album_free_page_element"."freePageId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "album_ornament"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "album_picture"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "album_printed_page"
    USING (EXISTS (SELECT 1 FROM "album" p WHERE p."id" = "album_printed_page"."albumId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "album" p WHERE p."id" = "album_printed_page"."albumId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "album_printed_page_picture"
    USING (EXISTS (SELECT 1 FROM "album_printed_page" c JOIN "album" p ON p."id" = c."albumId" WHERE c."id" = "album_printed_page_picture"."albumPrintedPageId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "album_printed_page" c JOIN "album" p ON p."id" = c."albumId" WHERE c."id" = "album_printed_page_picture"."albumPrintedPageId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "album_printed_page_stamp"
    USING (EXISTS (SELECT 1 FROM "album_printed_page" c JOIN "album" p ON p."id" = c."albumId" WHERE c."id" = "album_printed_page_stamp"."albumPrintedPageId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "album_printed_page" c JOIN "album" p ON p."id" = c."albumId" WHERE c."id" = "album_printed_page_stamp"."albumPrintedPageId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "album_row_break"
    USING (EXISTS (SELECT 1 FROM "album_entry" e JOIN "album" p ON p."id" = e."albumId" WHERE e."id" = "album_row_break"."albumEntryId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "album_entry" e JOIN "album" p ON p."id" = e."albumId" WHERE e."id" = "album_row_break"."albumEntryId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "album_template"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "album_text_block"
    USING (EXISTS (SELECT 1 FROM "album" p WHERE p."id" = "album_text_block"."albumId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "album" p WHERE p."id" = "album_text_block"."albumId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "allegro_category_parameter_memory"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "allegro_code_flow"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "allegro_connection"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "allegro_device_flow"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "allegro_listing"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "allegro_listing_profile"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "allegro_order"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "allegro_order_line"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "allegro_sync_state"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "assistant_registration_code"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "assistant_token"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "auction_lot"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "auction_lot_line"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "auction_lot_line_condition"
    USING (EXISTS (SELECT 1 FROM "auction_lot_line" c JOIN "auction_lot" l ON l."id" = c."auctionLotId" JOIN "auction_sale" p ON p."id" = l."auctionSaleId" WHERE c."id" = "auction_lot_line_condition"."auctionLotLineId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "auction_lot_line" c JOIN "auction_lot" l ON l."id" = c."auctionLotId" JOIN "auction_sale" p ON p."id" = l."auctionSaleId" WHERE c."id" = "auction_lot_line_condition"."auctionLotLineId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "auction_lot_tag"
    USING (EXISTS (SELECT 1 FROM "tag" p WHERE p."id" = "auction_lot_tag"."tagId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "tag" p WHERE p."id" = "auction_lot_tag"."tagId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "auction_sale"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "buyer_invitation_template"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "carrier"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "carrier_service"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "carrier_service_supply"
    USING (EXISTS (SELECT 1 FROM "carrier_service" p WHERE p."id" = "carrier_service_supply"."serviceId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "carrier_service" p WHERE p."id" = "carrier_service_supply"."serviceId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "catalog_edition"
    USING (EXISTS (SELECT 1 FROM "catalog_name" n JOIN "catalog_vendor" v ON v."id" = n."vendorId" WHERE n."id" = "catalog_edition"."catalogNameId"
                   AND v."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "catalog_name" n JOIN "catalog_vendor" v ON v."id" = n."vendorId" WHERE n."id" = "catalog_edition"."catalogNameId"
                        AND v."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "catalog_name"
    USING (EXISTS (SELECT 1 FROM "catalog_vendor" p WHERE p."id" = "catalog_name"."vendorId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "catalog_vendor" p WHERE p."id" = "catalog_name"."vendorId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "catalog_vendor"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "certificate_preset"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "certificate_preset_step"
    USING (EXISTS (SELECT 1 FROM "certificate_preset" p WHERE p."id" = "certificate_preset_step"."presetId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "certificate_preset" p WHERE p."id" = "certificate_preset_step"."presetId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "certificate_status"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "certificate_status_translation"
    USING (EXISTS (SELECT 1 FROM "certificate_status" p WHERE p."id" = "certificate_status_translation"."certificateStatusId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "certificate_status" p WHERE p."id" = "certificate_status_translation"."certificateStatusId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "checklist"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "checklist_stamp"
    USING (EXISTS (SELECT 1 FROM "checklist" p WHERE p."id" = "checklist_stamp"."checklistId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "checklist" p WHERE p."id" = "checklist_stamp"."checklistId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "checklist_translation"
    USING (EXISTS (SELECT 1 FROM "checklist" p WHERE p."id" = "checklist_translation"."checklistId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "checklist" p WHERE p."id" = "checklist_translation"."checklistId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "collage_template"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "collecting_goal"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "collecting_goal_cert_step"
    USING (EXISTS (SELECT 1 FROM "collecting_goal" p WHERE p."id" = "collecting_goal_cert_step"."goalId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "collecting_goal" p WHERE p."id" = "collecting_goal_cert_step"."goalId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "collecting_goal_format"
    USING (EXISTS (SELECT 1 FROM "collecting_goal" p WHERE p."id" = "collecting_goal_format"."goalId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "collecting_goal" p WHERE p."id" = "collecting_goal_format"."goalId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "collecting_goal_format_row"
    USING (EXISTS (SELECT 1 FROM "collecting_goal" p WHERE p."id" = "collecting_goal_format_row"."goalId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "collecting_goal" p WHERE p."id" = "collecting_goal_format_row"."goalId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "collecting_goal_scope"
    USING (EXISTS (SELECT 1 FROM "collecting_goal" p WHERE p."id" = "collecting_goal_scope"."goalId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "collecting_goal" p WHERE p."id" = "collecting_goal_scope"."goalId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "collecting_goal_scope_format_row"
    USING (EXISTS (SELECT 1 FROM "collecting_goal_scope" m JOIN "collecting_goal" p ON p."id" = m."goalId" WHERE m."id" = "collecting_goal_scope_format_row"."scopeId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "collecting_goal_scope" m JOIN "collecting_goal" p ON p."id" = m."goalId" WHERE m."id" = "collecting_goal_scope_format_row"."scopeId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "collection"
    USING ("id" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("id" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "collection_area"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "collection_area_catalog"
    USING (EXISTS (SELECT 1 FROM "collection_area" p WHERE p."id" = "collection_area_catalog"."collectionAreaId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "collection_area" p WHERE p."id" = "collection_area_catalog"."collectionAreaId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "collection_area_translation"
    USING (EXISTS (SELECT 1 FROM "collection_area" p WHERE p."id" = "collection_area_translation"."collectionAreaId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "collection_area" p WHERE p."id" = "collection_area_translation"."collectionAreaId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "collection_area_value_snapshot"
    USING (EXISTS (SELECT 1 FROM "collection_value_snapshot" p WHERE p."id" = "collection_area_value_snapshot"."snapshotId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "collection_value_snapshot" p WHERE p."id" = "collection_area_value_snapshot"."snapshotId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "collection_area_vendor"
    USING (EXISTS (SELECT 1 FROM "collection_area" p WHERE p."id" = "collection_area_vendor"."collectionAreaId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "collection_area" p WHERE p."id" = "collection_area_vendor"."collectionAreaId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "collection_overview_area"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "collection_value_snapshot"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "colnect_catalog_mapping"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "colnect_condition_mapping"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "colnect_list_decision"
    USING (EXISTS (SELECT 1 FROM "colnect_list_mapping" p WHERE p."id" = "colnect_list_decision"."mappingId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "colnect_list_mapping" p WHERE p."id" = "colnect_list_decision"."mappingId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "colnect_list_done_mark"
    USING (EXISTS (SELECT 1 FROM "colnect_list_snapshot" s JOIN "colnect_list_mapping" p ON p."id" = s."mappingId" WHERE s."id" = "colnect_list_done_mark"."snapshotId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "colnect_list_snapshot" s JOIN "colnect_list_mapping" p ON p."id" = s."mappingId" WHERE s."id" = "colnect_list_done_mark"."snapshotId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "colnect_list_mapping"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "colnect_list_snapshot"
    USING (EXISTS (SELECT 1 FROM "colnect_list_mapping" p WHERE p."id" = "colnect_list_snapshot"."mappingId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "colnect_list_mapping" p WHERE p."id" = "colnect_list_snapshot"."mappingId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "colnect_list_snapshot_row"
    USING (EXISTS (SELECT 1 FROM "colnect_list_snapshot" s JOIN "colnect_list_mapping" p ON p."id" = s."mappingId" WHERE s."id" = "colnect_list_snapshot_row"."snapshotId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "colnect_list_snapshot" s JOIN "colnect_list_mapping" p ON p."id" = s."mappingId" WHERE s."id" = "colnect_list_snapshot_row"."snapshotId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "condition_preset"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "condition_preset_entry"
    USING (EXISTS (SELECT 1 FROM "condition_preset" p WHERE p."id" = "condition_preset_entry"."presetId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "condition_preset" p WHERE p."id" = "condition_preset_entry"."presetId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "contact"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "contact_facebook_profile"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "conversation_attachment"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "conversation_entry"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "delcampe_import_state"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "delcampe_listing"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "delcampe_listing_profile"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "duplicate_keep_all"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "exchange_rate"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "facebook_defaults"
    USING (EXISTS (SELECT 1 FROM "platform" p WHERE p."id" = "facebook_defaults"."platformId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "platform" p WHERE p."id" = "facebook_defaults"."platformId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "facebook_group"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "facebook_lot_photo"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "facebook_post"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "facebook_post_preview_token"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "fault"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "fault_translation"
    USING (EXISTS (SELECT 1 FROM "fault" p WHERE p."id" = "fault_translation"."faultId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "fault" p WHERE p."id" = "fault_translation"."faultId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "hawid_strip"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "issue"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "issue_catalog_number"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "issue_catalog_prefix"
    USING (EXISTS (SELECT 1 FROM "issue" p WHERE p."id" = "issue_catalog_prefix"."issueId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "issue" p WHERE p."id" = "issue_catalog_prefix"."issueId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "issue_member"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "issue_tag"
    USING (EXISTS (SELECT 1 FROM "tag" p WHERE p."id" = "issue_tag"."tagId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "tag" p WHERE p."id" = "issue_tag"."tagId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "issue_translation"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "item"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "item_candidate"
    USING (EXISTS (SELECT 1 FROM "item" p WHERE p."id" = "item_candidate"."itemId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "item" p WHERE p."id" = "item_candidate"."itemId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "item_fault"
    USING (EXISTS (SELECT 1 FROM "fault" p WHERE p."id" = "item_fault"."faultId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "fault" p WHERE p."id" = "item_fault"."faultId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "item_location_move"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "item_platform_exclusion"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "item_replacement"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "item_stamp"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "item_tag"
    USING (EXISTS (SELECT 1 FROM "tag" p WHERE p."id" = "item_tag"."tagId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "tag" p WHERE p."id" = "item_tag"."tagId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "item_variant_history"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "list_preset"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "location"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "lot_builder_preset"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "mail_message"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "offer"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "offer_generation_progress"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "offer_listed_variant"
    USING (EXISTS (SELECT 1 FROM "offer" p WHERE p."id" = "offer_listed_variant"."offerId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "offer" p WHERE p."id" = "offer_listed_variant"."offerId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "offer_photo_attachment"
    USING (EXISTS (SELECT 1 FROM "offer" p WHERE p."id" = "offer_photo_attachment"."offerId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "offer" p WHERE p."id" = "offer_photo_attachment"."offerId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "offer_photo_attachment_tile"
    USING (EXISTS (SELECT 1 FROM "offer_photo_attachment" a JOIN "offer" p ON p."id" = a."offerId" WHERE a."id" = "offer_photo_attachment_tile"."attachmentId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "offer_photo_attachment" a JOIN "offer" p ON p."id" = a."offerId" WHERE a."id" = "offer_photo_attachment_tile"."attachmentId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "offer_photo_entry"
    USING (EXISTS (SELECT 1 FROM "offer" p WHERE p."id" = "offer_photo_entry"."offerId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "offer" p WHERE p."id" = "offer_photo_entry"."offerId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "offer_photo_generation"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "offer_posting"
    USING (EXISTS (SELECT 1 FROM "offer" p WHERE p."id" = "offer_posting"."offerId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "offer" p WHERE p."id" = "offer_posting"."offerId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "offer_set"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "offer_set_item"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "offer_specification_share_token"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "packing_supply"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "photo"
    USING (("itemId" IS NOT NULL AND EXISTS (SELECT 1 FROM "item" p WHERE p."id" = "photo"."itemId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
           OR ("stampId" IS NOT NULL AND EXISTS (SELECT 1 FROM "stamp" p WHERE p."id" = "photo"."stampId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
           OR ("tileId" IS NOT NULL AND EXISTS (SELECT 1 FROM "scan_tile" p WHERE p."id" = "photo"."tileId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
           OR ("offerId" IS NOT NULL AND EXISTS (SELECT 1 FROM "offer" p WHERE p."id" = "photo"."offerId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
           OR ("purchaseId" IS NOT NULL AND EXISTS (SELECT 1 FROM "purchase" p WHERE p."id" = "photo"."purchaseId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true)))))
    WITH CHECK (("itemId" IS NOT NULL AND EXISTS (SELECT 1 FROM "item" p WHERE p."id" = "photo"."itemId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
                OR ("stampId" IS NOT NULL AND EXISTS (SELECT 1 FROM "stamp" p WHERE p."id" = "photo"."stampId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
                OR ("tileId" IS NOT NULL AND EXISTS (SELECT 1 FROM "scan_tile" p WHERE p."id" = "photo"."tileId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
                OR ("offerId" IS NOT NULL AND EXISTS (SELECT 1 FROM "offer" p WHERE p."id" = "photo"."offerId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
                OR ("purchaseId" IS NOT NULL AND EXISTS (SELECT 1 FROM "purchase" p WHERE p."id" = "photo"."purchaseId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true)))));
ALTER POLICY "collection_scope" ON "photo_upload"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "picture_job"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "platform"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "platform_category_lesson"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "platform_proposal_message"
    USING (EXISTS (SELECT 1 FROM "platform" p WHERE p."id" = "platform_proposal_message"."platformId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "platform" p WHERE p."id" = "platform_proposal_message"."platformId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "price_observation"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "pricing_strategy"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "proposal"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "proposal_share_token"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "purchase"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "purchase_expense"
    USING (EXISTS (SELECT 1 FROM "purchase" p WHERE p."id" = "purchase_expense"."purchaseId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "purchase" p WHERE p."id" = "purchase_expense"."purchaseId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "purchase_lot"
    USING (EXISTS (SELECT 1 FROM "purchase" p WHERE p."id" = "purchase_lot"."purchaseId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "purchase" p WHERE p."id" = "purchase_lot"."purchaseId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "purchase_noted_stamp"
    USING (EXISTS (SELECT 1 FROM "purchase" p WHERE p."id" = "purchase_noted_stamp"."purchaseId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "purchase" p WHERE p."id" = "purchase_noted_stamp"."purchaseId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "purchase_supply_line"
    USING (EXISTS (SELECT 1 FROM "purchase" p WHERE p."id" = "purchase_supply_line"."purchaseId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "purchase" p WHERE p."id" = "purchase_supply_line"."purchaseId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "ref_card_template"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "ref_scheme"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "sale"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "sale_attachment"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "sale_cancelled_line"
    USING (EXISTS (SELECT 1 FROM "sale" p WHERE p."id" = "sale_cancelled_line"."saleId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "sale" p WHERE p."id" = "sale_cancelled_line"."saleId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "sale_line"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "sale_line_item"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "sale_share_token"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "sale_status_event"
    USING (EXISTS (SELECT 1 FROM "sale" p WHERE p."id" = "sale_status_event"."saleId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "sale" p WHERE p."id" = "sale_status_event"."saleId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "sale_supply_line"
    USING (EXISTS (SELECT 1 FROM "sale" p WHERE p."id" = "sale_supply_line"."saleId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "sale" p WHERE p."id" = "sale_supply_line"."saleId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "sale_supply_use"
    USING (EXISTS (SELECT 1 FROM "purchase_supply_line" b JOIN "purchase" p ON p."id" = b."purchaseId" WHERE b."id" = "sale_supply_use"."batchId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "purchase_supply_line" b JOIN "purchase" p ON p."id" = b."purchaseId" WHERE b."id" = "sale_supply_use"."batchId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "scan_sheet"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "scan_tile"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "scan_tile_candidate"
    USING (EXISTS (SELECT 1 FROM "scan_tile" p WHERE p."id" = "scan_tile_candidate"."tileId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "scan_tile" p WHERE p."id" = "scan_tile_candidate"."tileId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "scan_tile_condition_read"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "scan_tile_fault"
    USING (EXISTS (SELECT 1 FROM "scan_tile" p WHERE p."id" = "scan_tile_fault"."tileId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "scan_tile" p WHERE p."id" = "scan_tile_fault"."tileId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "scan_tile_ruled_out"
    USING (EXISTS (SELECT 1 FROM "scan_tile" p WHERE p."id" = "scan_tile_ruled_out"."tileId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "scan_tile" p WHERE p."id" = "scan_tile_ruled_out"."tileId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "scan_tile_suggestion"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "scan_tile_tag"
    USING (EXISTS (SELECT 1 FROM "scan_tile" p WHERE p."id" = "scan_tile_tag"."tileId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "scan_tile" p WHERE p."id" = "scan_tile_tag"."tileId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "scan_upload"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "scanning_profile"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "share_link"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "share_link_visit"
    USING (EXISTS (SELECT 1 FROM "share_link" p WHERE p."id" = "share_link_visit"."shareLinkId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "share_link" p WHERE p."id" = "share_link_visit"."shareLinkId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "shipping_option"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "sidebar_pin"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "stamp"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "stamp_catalog_number"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "stamp_catalog_price"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "stamp_collection_area"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "stamp_color"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "stamp_color_translation"
    USING (EXISTS (SELECT 1 FROM "stamp_color" p WHERE p."id" = "stamp_color_translation"."stampColorId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "stamp_color" p WHERE p."id" = "stamp_color_translation"."stampColorId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "stamp_condition"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "stamp_condition_translation"
    USING (EXISTS (SELECT 1 FROM "stamp_condition" p WHERE p."id" = "stamp_condition_translation"."stampConditionId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "stamp_condition" p WHERE p."id" = "stamp_condition_translation"."stampConditionId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "stamp_format"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "stamp_format_factor"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "stamp_format_translation"
    USING (EXISTS (SELECT 1 FROM "stamp_format" p WHERE p."id" = "stamp_format_translation"."stampFormatId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "stamp_format" p WHERE p."id" = "stamp_format_translation"."stampFormatId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "stamp_issue_format"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "stamp_issue_format_translation"
    USING (EXISTS (SELECT 1 FROM "stamp_issue_format" p WHERE p."id" = "stamp_issue_format_translation"."stampIssueFormatId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "stamp_issue_format" p WHERE p."id" = "stamp_issue_format_translation"."stampIssueFormatId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "stamp_paper"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "stamp_paper_translation"
    USING (EXISTS (SELECT 1 FROM "stamp_paper" p WHERE p."id" = "stamp_paper_translation"."stampPaperId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "stamp_paper" p WHERE p."id" = "stamp_paper_translation"."stampPaperId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "stamp_printing"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "stamp_printing_translation"
    USING (EXISTS (SELECT 1 FROM "stamp_printing" p WHERE p."id" = "stamp_printing_translation"."stampPrintingId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "stamp_printing" p WHERE p."id" = "stamp_printing_translation"."stampPrintingId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "stamp_size_preset"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "stamp_subtype"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "stamp_subtype_translation"
    USING (EXISTS (SELECT 1 FROM "stamp_subtype" p WHERE p."id" = "stamp_subtype_translation"."stampSubtypeId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "stamp_subtype" p WHERE p."id" = "stamp_subtype_translation"."stampSubtypeId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "stamp_tag"
    USING (EXISTS (SELECT 1 FROM "tag" p WHERE p."id" = "stamp_tag"."tagId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "tag" p WHERE p."id" = "stamp_tag"."tagId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "stamp_translation"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "stamp_unsettled_price"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "stamp_watermark"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "stamp_watermark_translation"
    USING (EXISTS (SELECT 1 FROM "stamp_watermark" p WHERE p."id" = "stamp_watermark_translation"."stampWatermarkId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "stamp_watermark" p WHERE p."id" = "stamp_watermark_translation"."stampWatermarkId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "supply_own_use"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "supply_own_use_take"
    USING (EXISTS (SELECT 1 FROM "supply_own_use" p WHERE p."id" = "supply_own_use_take"."useId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "supply_own_use" p WHERE p."id" = "supply_own_use_take"."useId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "tag"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "trade"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "trade_colnect_list"
    USING (EXISTS (SELECT 1 FROM "trade_section" s JOIN "trade" p ON p."id" = s."tradeId" WHERE s."id" = "trade_colnect_list"."sectionId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "trade_section" s JOIN "trade" p ON p."id" = s."tradeId" WHERE s."id" = "trade_colnect_list"."sectionId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "trade_copy_block"
    USING (EXISTS (SELECT 1 FROM "trade" p WHERE p."id" = "trade_copy_block"."tradeId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "trade" p WHERE p."id" = "trade_copy_block"."tradeId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "trade_feedback"
    USING (EXISTS (SELECT 1 FROM "trade" p WHERE p."id" = "trade_feedback"."tradeId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "trade" p WHERE p."id" = "trade_feedback"."tradeId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "trade_fx_rate"
    USING (EXISTS (SELECT 1 FROM "trade" p WHERE p."id" = "trade_fx_rate"."tradeId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "trade" p WHERE p."id" = "trade_fx_rate"."tradeId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "trade_line"
    USING (EXISTS (SELECT 1 FROM "trade" p WHERE p."id" = "trade_line"."tradeId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "trade" p WHERE p."id" = "trade_line"."tradeId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "trade_line_valuation"
    USING (EXISTS (SELECT 1 FROM "trade_line" l JOIN "trade" p ON p."id" = l."tradeId" WHERE l."id" = "trade_line_valuation"."lineId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "trade_line" l JOIN "trade" p ON p."id" = l."tradeId" WHERE l."id" = "trade_line_valuation"."lineId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "trade_section"
    USING (EXISTS (SELECT 1 FROM "trade" p WHERE p."id" = "trade_section"."tradeId"
                   AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "trade" p WHERE p."id" = "trade_section"."tradeId"
                        AND p."collectionId" = (SELECT current_setting('stamporama.collection_id', true))));
ALTER POLICY "collection_scope" ON "trade_share_token"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));
ALTER POLICY "collection_scope" ON "valuation_method_role"
    USING ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)))
    WITH CHECK ("collectionId" = (SELECT current_setting('stamporama.collection_id', true)));

-- A person's own collections and connections.
ALTER POLICY "person_scope" ON "collection"
    USING ("ownerId" = (SELECT current_setting('stamporama.person_id', true)));
ALTER POLICY "person_scope" ON "oauth_authorization_code"
    USING ("userId" = (SELECT current_setting('stamporama.person_id', true)))
    WITH CHECK ("userId" = (SELECT current_setting('stamporama.person_id', true)));
ALTER POLICY "person_scope" ON "oauth_grant"
    USING ("userId" = (SELECT current_setting('stamporama.person_id', true)))
    WITH CHECK ("userId" = (SELECT current_setting('stamporama.person_id', true)));
ALTER POLICY "person_scope" ON "oauth_grant_collection"
    USING (EXISTS (SELECT 1 FROM "oauth_grant" p WHERE p."id" = "oauth_grant_collection"."grantId"
                   AND p."userId" = (SELECT current_setting('stamporama.person_id', true))))
    WITH CHECK (EXISTS (SELECT 1 FROM "oauth_grant" p WHERE p."id" = "oauth_grant_collection"."grantId"
                        AND p."userId" = (SELECT current_setting('stamporama.person_id', true))));

-- The one row whose stored hash is the one presented.
ALTER POLICY "credential" ON "agent_file_link"
    USING ("keyHash" = (SELECT current_setting('stamporama.credential', true)));
ALTER POLICY "credential" ON "allegro_code_flow"
    USING ("stateHash" = (SELECT current_setting('stamporama.credential', true)));
ALTER POLICY "credential" ON "assistant_registration_code"
    USING ("codeHash" = (SELECT current_setting('stamporama.credential', true)));
ALTER POLICY "credential" ON "assistant_token"
    USING ("tokenHash" = (SELECT current_setting('stamporama.credential', true)));
ALTER POLICY "credential" ON "facebook_post_preview_token"
    USING ("tokenHash" = (SELECT current_setting('stamporama.credential', true)));
ALTER POLICY "credential" ON "oauth_authorization_code"
    USING ("codeHash" = (SELECT current_setting('stamporama.credential', true)));
ALTER POLICY "credential" ON "oauth_grant"
    USING ((SELECT current_setting('stamporama.credential', true)) IN ("accessTokenHash", "refreshTokenHash", "previousRefreshTokenHash"));
ALTER POLICY "credential" ON "offer_specification_share_token"
    USING ("tokenHash" = (SELECT current_setting('stamporama.credential', true)));
ALTER POLICY "credential" ON "proposal_share_token"
    USING ("tokenHash" = (SELECT current_setting('stamporama.credential', true)));
ALTER POLICY "credential" ON "sale_share_token"
    USING ("tokenHash" = (SELECT current_setting('stamporama.credential', true)));
ALTER POLICY "credential" ON "share_link"
    USING ("tokenHash" = (SELECT current_setting('stamporama.credential', true)));
ALTER POLICY "credential" ON "trade_share_token"
    USING ("tokenHash" = (SELECT current_setting('stamporama.credential', true)));

-- What waits for the background work.
ALTER POLICY "background_work" ON "ai_batch"
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');
ALTER POLICY "background_work" ON "ai_batch_read"
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');
ALTER POLICY "background_work" ON "ai_catalogue_fill_run"
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');
ALTER POLICY "background_work" ON "ai_compare_run"
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');
ALTER POLICY "background_work" ON "ai_photo_read"
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');
ALTER POLICY "background_work" ON "allegro_code_flow"
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');
ALTER POLICY "background_work" ON "allegro_connection"
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');
ALTER POLICY "background_work" ON "allegro_device_flow"
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');
ALTER POLICY "background_work" ON "collection"
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');
ALTER POLICY "background_work" ON "facebook_lot_photo"
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');
ALTER POLICY "background_work" ON "mail_message"
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');
ALTER POLICY "background_work" ON "offer_photo_generation"
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');
ALTER POLICY "background_work" ON "picture_job"
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');
ALTER POLICY "background_work" ON "scan_tile_condition_read"
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');
ALTER POLICY "background_work" ON "scan_tile_suggestion"
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');
ALTER POLICY "background_work" ON "scan_upload"
    USING ((SELECT current_setting('stamporama.task', true)) = 'background_work');

-- The administrator's lists.
ALTER POLICY "administration" ON "collection"
    USING ((SELECT current_setting('stamporama.task', true)) = 'administration');
ALTER POLICY "administration" ON "feedback_attachment"
    USING ((SELECT current_setting('stamporama.task', true)) = 'administration')
    WITH CHECK ((SELECT current_setting('stamporama.task', true)) = 'administration');
ALTER POLICY "administration" ON "feedback_report"
    USING ((SELECT current_setting('stamporama.task', true)) = 'administration')
    WITH CHECK ((SELECT current_setting('stamporama.task', true)) = 'administration');

-- Sending a report.
ALTER POLICY "feedback" ON "feedback_attachment"
    WITH CHECK ((SELECT current_setting('stamporama.task', true)) = 'feedback');
ALTER POLICY "feedback" ON "feedback_report"
    WITH CHECK ((SELECT current_setting('stamporama.task', true)) = 'feedback');
