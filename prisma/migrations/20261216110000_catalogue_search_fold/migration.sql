-- Catalogue search without regard to case, diacritics or punctuation (#3274): `lodz` finds *Łódź*,
-- `zolty` finds *żółty* — with no PostgreSQL extension (no `unaccent`, no `pg_trgm`), only built-in
-- functions.
--
-- `search_fold(text)` is the fold; `src/lib/search-fold.ts` is the same fold for the text typed into
-- a search box, and `tests/integration/catalogue-search-fold.test.ts` asserts the two agree for
-- every character in their tables. Steps: the letters that fold to two (`ß` → `ss`) are replaced;
-- accented Latin letters are translated to their small base letter and separators to a space; the
-- rest is lower-cased; runs of spaces become one; the ends are trimmed.
--
-- The folded text is kept in a `searchName` column beside each searchable name — a stamp's, an
-- issue's, and their translations' — written by a trigger on every insert and update, so no write
-- in the app has to remember it and none can set it to anything else.
--
-- Additive: four nullable columns, one function, four triggers, and the folded value written once
-- into every existing row (derived from the name; the name itself is untouched). Nothing is dropped.

CREATE FUNCTION "search_fold"(t text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT btrim(regexp_replace(lower(translate(
    replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(t, 'ß', 'ss'), 'ẞ', 'ss'), 'Æ', 'ae'), 'æ', 'ae'), 'Œ', 'oe'), 'œ', 'oe'), 'Þ', 'th'), 'þ', 'th'), 'Ĳ', 'ij'), 'ĳ', 'ij'),
    'ÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝàáâãäåçèéêëìíîïðñòóôõöøùúûüýÿĀāĂăĄąĆćĈĉĊċČčĎďĐđĒēĔĕĖėĘęĚěĜĝĞğĠġĢģĤĥĦħĨĩĪīĬĭĮįİıĴĵĶķĹĺĻļĽľĿŀŁłŃńŅņŇňŌōŎŏŐőŔŕŖŗŘřŚśŜŝŞşŠšŢţŤťŦŧŨũŪūŬŭŮůŰűŲųŴŵŶŷŸŹźŻżŽžƀƗƚƠơƯưǍǎǏǐǑǒǓǔǕǖǗǘǙǚǛǜǞǟǠǡǦǧǨǩǪǫǬǭǰǴǵǸǹǺǻȀȁȂȃȄȅȆȇȈȉȊȋȌȍȎȏȐȑȒȓȔȕȖȗȘșȚțȞȟȦȧȨȩȪȫȬȭȮȯȰȱȲȳȽɃ'
        || '!"#$%&''()*+,-./:;<=>?@[\]^_`{|}~ «·»‐‑‒–—―‘’‚‛“”„‟•…' || chr(9) || chr(10) || chr(13),
    'aaaaaaceeeeiiiidnoooooouuuuyaaaaaaceeeeiiiidnoooooouuuuyyaaaaaaccccccccddddeeeeeeeeeegggggggghhhhiiiiiiiiiijjkkllllllllllnnnnnnoooooorrrrrrssssssssttttttuuuuuuuuuuuuwwyyyzzzzzzbiloouuaaiioouuuuuuuuuuaaaaggkkoooojggnnaaaaaaeeeeiiiioooorrrruuuusstthhaaeeooooooooyylb'
        || '                                                    ' || '   '
  )), ' +', ' ', 'g'))
$$;

CREATE FUNCTION "search_name_fill"() RETURNS trigger
  LANGUAGE plpgsql
AS $$
BEGIN
  NEW."searchName" := "search_fold"(NEW."name");
  RETURN NEW;
END;
$$;

ALTER TABLE "stamp" ADD COLUMN "searchName" TEXT;
ALTER TABLE "issue" ADD COLUMN "searchName" TEXT;
ALTER TABLE "stamp_translation" ADD COLUMN "searchName" TEXT;
ALTER TABLE "issue_translation" ADD COLUMN "searchName" TEXT;

CREATE TRIGGER "stamp_search_name" BEFORE INSERT OR UPDATE ON "stamp"
  FOR EACH ROW EXECUTE FUNCTION "search_name_fill"();
CREATE TRIGGER "issue_search_name" BEFORE INSERT OR UPDATE ON "issue"
  FOR EACH ROW EXECUTE FUNCTION "search_name_fill"();
CREATE TRIGGER "stamp_translation_search_name" BEFORE INSERT OR UPDATE ON "stamp_translation"
  FOR EACH ROW EXECUTE FUNCTION "search_name_fill"();
CREATE TRIGGER "issue_translation_search_name" BEFORE INSERT OR UPDATE ON "issue_translation"
  FOR EACH ROW EXECUTE FUNCTION "search_name_fill"();

-- Every existing row, once. Written directly rather than through the trigger's `SET name = name`,
-- which would read as an edit of the name.
UPDATE "stamp" SET "searchName" = "search_fold"("name");
UPDATE "issue" SET "searchName" = "search_fold"("name");
UPDATE "stamp_translation" SET "searchName" = "search_fold"("name");
UPDATE "issue_translation" SET "searchName" = "search_fold"("name");

-- Exact (quoted) searches compare the whole folded name, which these serve; a search for a part of a
-- name reads the column as it read the name before, without an index of its own.
CREATE INDEX "stamp_collectionId_searchName_idx" ON "stamp"("collectionId", "searchName");
CREATE INDEX "issue_collectionId_searchName_idx" ON "issue"("collectionId", "searchName");
