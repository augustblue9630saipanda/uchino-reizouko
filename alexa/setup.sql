begin;
create schema if not exists fridge_voice;
revoke all on schema fridge_voice from public,anon,authenticated;
alter table public.ingredients add column if not exists remaining_count integer check(remaining_count between 1 and 999);
create table if not exists fridge_voice.links(
 token_hash bytea primary key, family uuid not null references public.households(id) on delete cascade
);
create table if not exists fridge_voice.operations(
 family uuid references public.households(id) on delete cascade,
 rid text, result text, previous_row jsonb, at_time timestamptz default now(), primary key(family,rid)
);
create or replace function fridge_voice.food(s text) returns text language sql immutable
set search_path='' as $$
 select case when n in ('玉子','たまご','タマゴ') then '卵'
 when n in ('ぎゅうにゅう','ギュウニュウ') then '牛乳'
 when n in ('マヨ','まよ','まよねーず') then 'マヨネーズ' else n end
 from (select lower(regexp_replace(normalize(s,NFKC),'[[:space:]　]+','','g')) n) t
$$;
create or replace function public.voice_pantry(token text,rid text,op text,food text,amount integer)
returns text language plpgsql security definer set search_path='' as $$
declare
 h uuid; n text; answer text; old_row jsonb; matches int; added boolean:=false;
begin
 select family into h from fridge_voice.links where token_hash=sha256(convert_to(token,'UTF8'));
 if h is null or length(token)<48 then raise exception 'denied'; end if;
 n:=fridge_voice.food(food);
 if n is null or length(n) not between 1 and 50 or n ~ '[[:cntrl:]<>]'
 or rid is null or length(rid) not between 1 and 256 or op is null or op not in ('Buy','Out','Count')
 or (op='Count' and (amount is null or amount not between 1 and 999)) then raise exception 'invalid'; end if;
 perform pg_advisory_xact_lock(hashtextextended(h::text,0));
 select o.result into answer from fridge_voice.operations o where o.family=h and o.rid=$2;
 if found then return answer; end if;
 if op <> 'Buy' then
   perform 1 from public.ingredients i where i.household_id=h and fridge_voice.food(i.name)=n for update;
   get diagnostics matches = row_count;
   if matches=1 then
     select to_jsonb(i) into old_row from public.ingredients i where i.household_id=h and fridge_voice.food(i.name)=n;
   end if;
 end if;
 if op='Count' then
   if matches>1 then answer:='同名の在庫が複数あります。アプリで個数を変更してください。';
   else
     if matches=1 then
       update public.ingredients i set remaining_count=amount where i.household_id=h and i.id=(old_row->>'id')::uuid;
     else
       insert into public.ingredients(household_id,name,category,quantity_level,remaining_count)
       values(h,n,case when n='卵' then '卵・乳製品' else 'その他' end,'normal',amount);
     end if;
     answer:=n||'は残り'||amount||'個と記録しました。';
   end if;
 else
   if not exists(select 1 from public.shopping_items s where s.household_id=h and s.purchased=false and fridge_voice.food(s.name)=n) then
     insert into public.shopping_items(household_id,name,quantity,unit,purchased) values(h,n,'','',false);
     added:=true;
   end if;
   answer:=n||case when added then 'を買い物リストに追加しました。' else 'はすでに買い物リストにあります。' end;
   if op='Out' then
     if matches=1 then
       delete from public.ingredients i where i.household_id=h and i.id=(old_row->>'id')::uuid;
       answer:=answer||'在庫から外しました。';
     elsif matches>1 then answer:=answer||'同名の在庫が複数あるので、在庫は変更していません。';
     else answer:=answer||'同じ名前の在庫はありませんでした。'; end if;
   end if;
 end if;
 delete from fridge_voice.operations o where o.family=h and o.at_time<now()-interval '7 days';
 insert into fridge_voice.operations(family,rid,result,previous_row) values(h,$2,answer,old_row);
 return answer;
end $$;
revoke all on function public.voice_pantry(text,text,text,text,integer) from public, authenticated;
grant execute on function public.voice_pantry(text,text,text,text,integer) to anon;
commit;
