-- Where the two addresses stand on an envelope (#3730): the recipient from the bottom right corner, the sender
-- from the top left one, in millimetres.
--
-- Additive: four columns with a default. The previous release names its columns in every statement, so it
-- works on this schema: a row it writes gets the defaults, and it goes on placing the addresses its own way.

ALTER TABLE "envelope_settings"
    ADD COLUMN "recipientRightMm" DECIMAL(4,1) NOT NULL DEFAULT 15,
    ADD COLUMN "recipientBottomMm" DECIMAL(4,1) NOT NULL DEFAULT 20,
    ADD COLUMN "senderLeftMm" DECIMAL(4,1) NOT NULL DEFAULT 10,
    ADD COLUMN "senderTopMm" DECIMAL(4,1) NOT NULL DEFAULT 10;
