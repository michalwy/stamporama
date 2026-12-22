-- A card scan is also stored in pieces (#3578). Null on every scan that has none, which is all of them now.
ALTER TABLE "scan_sheet" ADD COLUMN "piecesBytes" INTEGER,
ADD COLUMN "piecesOrientation" INTEGER;
