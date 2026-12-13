-- The want list is retired (#3133; ADR-0088, superseding ADR-0032). Collecting goals (#3123,
-- ADR-0087) answer *what am I looking for* from a rule, so the stored want rows and the named
-- acceptance profiles that seeded them go.
--
-- **Destructive, and decided by the owner** (2026-12-13, recorded in #3133): the eight tables are
-- dropped with their rows, and nothing is exported first. No other table references a want or a
-- profile — a want was never pointed at, only read — so nothing else changes: the conditions,
-- certificate statuses, formats and stamps the acceptance rows named stay as they are.
--
-- The acceptance tables go before the table they hang off. No `CASCADE`: a dependent object this
-- migration does not know about should stop it, not vanish with it.

DROP TABLE "want_condition";
DROP TABLE "want_certificate_status";
DROP TABLE "want_format";
DROP TABLE "want";

DROP TABLE "acceptance_profile_condition";
DROP TABLE "acceptance_profile_certificate_status";
DROP TABLE "acceptance_profile_format";
DROP TABLE "acceptance_profile";
