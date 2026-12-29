-- A text size of its own for the sender on an envelope (#3742); "textSize" stays the recipient's. Until now one
-- size held for both, so what is saved is carried over and no print changes.
--
-- Additive: one column with a default, filled from the one beside it; nothing saved is changed. The previous
-- release names its columns in every statement, so it works on this schema: it goes on printing both addresses
-- at "textSize", and a row it writes has the sender at the default.

ALTER TABLE "envelope_settings" ADD COLUMN "senderTextSize" TEXT NOT NULL DEFAULT 'normal';

UPDATE "envelope_settings" SET "senderTextSize" = "textSize" WHERE "textSize" <> 'normal';
