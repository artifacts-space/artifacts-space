-- The inbox an email address reaches, the SQL twin of mailboxKey in
-- src/lib/auth/mailbox-key-rules.ts (mailbox-key.db.test.ts keeps them in
-- step). gmail.com and googlemail.com: the part before the last @ lowercased,
-- every dot and anything from the first + dropped, at gmail.com. Every other
-- address: lowercased, nothing else changed. IMMUTABLE, so generated columns
-- and indexes can use it. Adding a function changes no data and nothing the
-- old code reads.
-- Changing the rule later is not a CREATE OR REPLACE alone: the stored
-- mailbox_key columns keep the keys computed when each row was written, so
-- drop and re-add those columns (and their indexes) in the same migration to
-- recompute every row, and change mailboxKey in the same pull request.
CREATE OR REPLACE FUNCTION mailbox_key(address text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT CASE
    WHEN position('@' in address) > 0
      AND lower(substring(address from '@([^@]*)$')) IN ('gmail.com', 'googlemail.com')
    THEN replace(split_part(lower(substring(address from '^(.*)@[^@]*$')), '+', 1), '.', '') || '@gmail.com'
    ELSE lower(address)
  END
$$;
