import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {handler} from './index.js';
const db=new PGlite();
const family='00000000-0000-0000-0000-000000000001';
await db.exec(`create role anon; create role authenticated;
create table households(id uuid primary key);
insert into households values ('${family}'),(gen_random_uuid());
create table ingredients(id uuid primary key default gen_random_uuid(),household_id uuid,name text,category text,quantity_level text);
create table shopping_items(household_id uuid,name text,quantity text,unit text,purchased boolean);
insert into ingredients(household_id,name) select id,'牛乳' from households;`);
await db.exec(readFileSync(new URL('setup.sql',import.meta.url),'utf8'));
await db.exec(`insert into fridge_voice.links values(sha256(convert_to(repeat('x',64),'UTF8')),'${family}');set role anon;`);
Object.assign(process.env,{SKILL_ID:'skill',USER_ID:'owner',SUPABASE_URL:'https://test.supabase.co',VOICE_TOKEN:'x'.repeat(64),PUBLISHABLE_KEY:'test'});
global.fetch=async (_,options)=>{
 const {token,rid,op,food,amount}=JSON.parse(options.body);
 const result=await db.query('select public.voice_pantry($1,$2,$3,$4,$5) as reply',[token,rid,op,food,amount]);
 return Response.json(result.rows[0].reply);
};
let seq=0;
async function run(name,food,amount,userId='owner',requestId=String(++seq)){
 const e={context:{System:{application:{applicationId:'skill'},user:{userId}}},
 request:{type:'IntentRequest',requestId,intent:{name,slots:{food:{value:food},amount:{value:amount}}}}};
 return (await handler(e)).response.outputSpeech.text;
}
assert.match(await run('Buy','パン',null,'other'),/未連携|連携されて/);
assert.match(await run('Buy',''),/食材名/);
assert.match(await run('Count','卵','0'),/ゼロ/);
assert.match(await run('Out','ぎゅうにゅう'),/在庫から外し/);
assert.match(await run('Buy','牛乳'),/すでに/);
assert.match(await run('Buy','食パン'),/追加/);
assert.match(await run('Count','たまご','3','owner','a'),/3個/);
assert.match(await run('Count','卵','2'),/2個/);
assert.match(await run('Count','たまご','3','owner','a'),/3個/);
await db.exec(`reset role;insert into ingredients(household_id,name) values('${family}','豆腐'),('${family}','豆腐');set role anon`);
assert.match(await run('Out','豆腐'),/複数/);
process.env.VOICE_TOKEN='y'.repeat(64);
assert.match(await run('Buy','バナナ'),/確認できません/);
await db.exec('reset role');
const rows=async sql=>(await db.query(sql)).rows;
assert.deepEqual(await rows('select name from shopping_items order by name collate "C"'),['牛乳','豆腐','食パン'].map(name=>({name})));
assert.equal((await rows("select remaining_count from ingredients where name='卵'"))[0].remaining_count,2);
assert.equal((await rows("select * from ingredients where name='豆腐'")).length,2);
assert.equal((await rows("select * from ingredients where name='牛乳'")).length,1);
await db.close();
console.log('OK');
