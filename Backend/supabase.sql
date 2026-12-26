begin;
-- Run once in a dedicated Supabase project via SQL Editor.
create extension if not exists vector with schema extensions;
create schema if not exists repolens;
revoke all on schema repolens from public, anon, authenticated;

create table if not exists repolens.chunks (
  owner_id bigint not null, snapshot text not null, position integer not null,
  path text not null, content text not null, embedding extensions.vector(768) not null,
  created_at timestamptz default now(), primary key(owner_id, snapshot, position)
);
create index if not exists chunks_age on repolens.chunks(created_at);
create table if not exists repolens.usage (
  owner_id bigint, action text, bucket date, calls int,
  primary key(owner_id,action,bucket)
);

-- No client policies: RLS defaults to deny. Only the backend role has access.
alter table repolens.chunks enable row level security;
alter table repolens.usage enable row level security;
revoke all on repolens.chunks, repolens.usage from public, anon, authenticated;
grant usage on schema extensions, repolens to service_role;
grant select, insert, update on repolens.chunks, repolens.usage to service_role;

create or replace function public.rl_allow(uid bigint, operation text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare total integer;
begin
  insert into repolens.usage as u values(uid,operation,current_date,1)
    on conflict(owner_id,action,bucket) do update set calls=u.calls+1
    returning calls into total;
  return total <= case when operation='index' then 5 else 25 end;
end $$;

create or replace function public.rl_store(uid bigint, idx text, items jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  insert into repolens.chunks(owner_id,snapshot,position,path,content,embedding)
  select uid,idx,ord,item->>'path',item->>'content',(item->>'embedding')::extensions.vector
  from jsonb_array_elements(items) with ordinality as rows(item,ord)
  on conflict(owner_id,snapshot,position) do update set created_at=now(),
    path=excluded.path, content=excluded.content, embedding=excluded.embedding;
end $$;

create or replace function public.rl_match(uid bigint, idx text, query_vector text)
returns table(path text, content text, score double precision)
language sql stable security invoker set search_path = '' as $$
  select c.path,c.content,1 - (c.embedding operator(extensions.<=>) query_vector::extensions.vector)
  from repolens.chunks c where c.owner_id=uid and c.snapshot=idx
    and c.created_at >= now() - interval '7 days'
  order by c.embedding operator(extensions.<=>) query_vector::extensions.vector limit 5
$$;

revoke execute on function public.rl_allow(bigint,text), public.rl_store(bigint,text,jsonb),
  public.rl_match(bigint,text,text) from public, anon, authenticated;
grant execute on function public.rl_allow(bigint,text), public.rl_store(bigint,text,jsonb),
  public.rl_match(bigint,text,text) to service_role;
commit;

