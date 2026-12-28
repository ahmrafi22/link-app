-- Moonstash — empty the library. THIS CANNOT BE UNDONE.
-- Deletes every save, category, correction and cached page, for everybody.
-- People stay signed in, and keep what is on their phones.
--
-- Needed once, before 0006_accounts.sql: saves from before there were accounts
-- belong to nobody.

truncate items, categories, feedback_events, fetch_cache;
