-- Called only by the verified Alexa webhook. No anonymous Data API access.
create or replace function public.alexa_lists(token text, rid text, target text, action text,
  item text, first_item integer, proof text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 h uuid; label text; n text; page text; total integer; hits integer;
 candidate uuid; fingerprint text; reply text; old_row jsonb;
begin
 if token is null or token !~ '^[a-f0-9]{64}$' or rid is null or length(rid) not between 1 and 256
    or target is null or target not in ('Stock','Shopping') or action is null
    or action not in ('List','Check','Prepare','Confirm') then raise exception 'invalid'; end if;
 select family into h from fridge_voice.links where token_hash=sha256(convert_to(token,'UTF8'));
 if h is null then return jsonb_build_object('text','未接続です。うちの冷蔵庫を開いて、と言ってください。'); end if;
 label:=case target when 'Stock' then '冷蔵庫' else '買い物リスト' end;
 if action='List' then
   if first_item is null or first_item<0 then raise exception 'invalid'; end if;
   with items as (
     select id,name,case when remaining_count is null then '' else remaining_count||'個' end qty
       from public.ingredients where target='Stock' and household_id=h
     union all
     select id,name,concat(quantity,unit) from public.shopping_items
       where target='Shopping' and household_id=h and not purchased
   ), numbered as (select *,row_number() over(order by name,id) pos from items)
   select count(*), string_agg(left(name,60)||left(qty,20),'、' order by pos)
     filter(where pos>first_item and pos<=first_item+6) into total,page from numbered;
   return jsonb_build_object('text',case when total=0 then label||'は空です。'
     when page is null then '続きはありません。'
     else case when first_item=0 then label||'には'||total||'件あります。' else '続きは、' end||page||'です。' end,
     'more',total>first_item+6);
 end if;
 n:=fridge_voice.food(item);
 if n is null or length(n) not between 1 and 50 or n ~ '[[:cntrl:]<>]' then raise exception 'invalid'; end if;
 if action='Confirm' then
   perform pg_advisory_xact_lock(hashtextextended(h::text,0));
   select o.result into reply from fridge_voice.operations o where o.family=h and o.rid=$2;
   if found then return jsonb_build_object('text',reply); end if;
 end if;
 -- Include identity and row version so edits, purchases and replacements invalidate a prompt.
 with candidates as (
   select id,xmin::text ver from public.ingredients
    where target='Stock' and household_id=h and fridge_voice.food(name)=n
   union all
   select id,xmin::text from public.shopping_items
    where target='Shopping' and household_id=h and not purchased and fridge_voice.food(name)=n
 )
 select count(*), (array_agg(id))[1],min(id::text||':'||ver) into hits,candidate,fingerprint from candidates;
 if hits=0 then return jsonb_build_object('text',label||'に'||n||'はありません。'); end if;
 if action='Check' then return jsonb_build_object('text',label||'に'||n||'があります。'); end if;
 if hits<>1 then return jsonb_build_object('text','同じ名前が複数あります。アプリで選んでください。'); end if;
 if action='Prepare' then
   return jsonb_build_object('text',label||'から'||n||'を削除しますか？','proof',fingerprint);
 end if;
 if proof=fingerprint then
   if target='Shopping' then
     delete from public.shopping_items s where s.household_id=h and s.id=candidate and not s.purchased
       and s.id::text||':'||s.xmin::text=proof and fridge_voice.food(s.name)=n returning to_jsonb(s) into old_row;
   else
     delete from public.ingredients i where i.household_id=h and i.id=candidate
       and i.id::text||':'||i.xmin::text=proof and fridge_voice.food(i.name)=n returning to_jsonb(i) into old_row;
   end if;
 end if;
 if old_row is null then return jsonb_build_object('text','内容が変わったので削除しませんでした。'); end if;
 reply:=label||'から'||n||'を削除しました。';
 insert into fridge_voice.operations(family,rid,result,previous_row) values(h,$2,reply,old_row);
 delete from fridge_voice.operations o where o.family=h and o.at_time<now()-interval '7 days';
 return jsonb_build_object('text',reply);
end $$;
revoke all on function public.alexa_lists(text,text,text,text,text,integer,text) from public,anon,authenticated;
grant execute on function public.alexa_lists(text,text,text,text,text,integer,text) to service_role;
