-- Moonstash — accounts: everyone has a library of their own
-- (run in the Supabase SQL editor after 0001–0005, and after wipe.sql)
--
-- Signing in is Google's and Firebase's business; what is kept here is who
-- signed in, on which phones, and whose each row is. Every table with somebody's
-- things in it has an owner_id that can't be left out. fetch_cache doesn't: it
-- holds public pages, by address.

begin;

do $$
begin
  if exists (select from items) or exists (select from categories)
     or exists (select from feedback_events) then
    raise exception 'There are saves from before accounts in here. Run supabase/wipe.sql first.';
  end if;
end
$$;

create table users (
  id text primary key,                             -- the Firebase user id
  email text,
  name text,
  photo_url text,
  created_at timestamptz not null default now(),
  last_sign_in_at timestamptz not null default now()
);

-- One row per phone that is signed in. Signing out deletes it.
create table sessions (
  token_hash text primary key,                     -- sha256; the token itself is only on the phone
  user_id text not null references users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index on sessions (user_id);

alter table users    enable row level security;    -- no policies: server only, like the rest
alter table sessions enable row level security;

-- ---- whose is it ------------------------------------------------------------

alter table categories
  add column owner_id text not null references users(id) on delete cascade,
  drop constraint categories_name_key,
  add unique (owner_id, name),
  add unique (id, owner_id);

alter table items
  add column owner_id text not null references users(id) on delete cascade,
  drop constraint items_url_hash_key,
  add unique (owner_id, url_hash),
  -- a save can only be filed under a category of the same person
  drop constraint items_category_id_fkey,
  add constraint items_category_id_fkey
    foreign key (category_id, owner_id) references categories (id, owner_id)
    on delete set null (category_id),
  -- a save goes, those that looked like it stay
  drop constraint items_duplicate_of_fkey,
  add constraint items_duplicate_of_fkey
    foreign key (duplicate_of) references items(id) on delete set null;

alter table feedback_events
  add column owner_id text not null references users(id) on delete cascade;

create index on items (owner_id, created_at desc, id desc);
create index on items (duplicate_of);
create index on feedback_events (owner_id, created_at desc);

-- This one finds the nearest saves of everybody, and only then looks whose they
-- are, so a small library next to a big one would come up empty. Comparing with
-- all of one person's saves is exact, and quick enough for thousands of them.
drop index if exists items_embedding_idx;

-- ---- search and similar saves, within one library ---------------------------

drop function match_items(text, vector, int, text);
drop function related_items(uuid, int);

create function match_items(
  owner text,
  query_text text,
  query_embedding vector(768),
  match_count int default 10,
  filter_state text default null    -- inbox | saved | follow_up | archived | null = any
)
returns table (
  id uuid,
  url text,
  title text,
  summary text,
  platform text,
  category_id uuid,
  state text,
  created_at timestamptz,
  score double precision
)
language sql stable
as $$
  with semantic as (
    select id, row_number() over (order by embedding <=> query_embedding) as rank
    from items
    where owner_id = owner
      and embedding is not null
      and query_embedding is not null  -- no AI to ask: only words count
      and (filter_state is null or state = filter_state)
    order by embedding <=> query_embedding
    limit 24
  ),
  lexical as (
    select id, row_number() over (order by ts_rank_cd(search_tsv, q) desc) as rank
    from items, websearch_to_tsquery('english', query_text) q
    where owner_id = owner
      and search_tsv @@ q
      and (filter_state is null or state = filter_state)
    order by ts_rank_cd(search_tsv, q) desc
    limit 24
  ),
  rrf as (
    select id, 1.0 / (60 + rank) as s from semantic
    union all
    select id, 1.0 / (60 + rank) as s from lexical
  )
  select i.id, i.url, i.title, i.summary, i.platform,
         i.category_id, i.state, i.created_at,
         sum(r.s)::double precision as score
  from rrf r
  join items i on i.id = r.id
  group by i.id
  order by score desc
  limit match_count
$$;

create function related_items(
  owner text,
  source_item uuid,
  match_count int default 6
)
returns table (
  id uuid,
  title text,
  url text,
  platform text,
  category_id uuid,
  similarity double precision
)
language sql stable
as $$
  select i.id, i.title, i.url, i.platform, i.category_id,
         1 - (i.embedding <=> s.embedding) as similarity
  from items s, items i
  where s.id = source_item
    and s.owner_id = owner
    and i.owner_id = owner
    and i.id <> source_item
    and i.embedding is not null
    and s.embedding is not null
  order by i.embedding <=> s.embedding
  limit match_count
$$;

commit;

notify pgrst, 'reload schema';
