import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite-pgvector';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const db=new PGlite({extensions:{vector}});
try{
await db.exec("create schema extensions; create role anon; create role authenticated; create role service_role bypassrls;");
await db.exec(fs.readFileSync("Backend/supabase.sql","utf8"));
await db.exec(fs.readFileSync("Backend/supabase.sql","utf8"));
assert.equal((await db.query("select count(*)::int as n from pg_class where relnamespace='repolens'::regnamespace and relrowsecurity")).rows[0].n,2);
await db.exec("set role service_role");
const v=Array(768).fill(0.01);
for(let i=1;i<=6;i++)assert.equal((await db.query("select rl_allow(1,'index') as ok")).rows[0].ok,i<=5);
await db.query("select rl_store(1,'snapshot',$1)",[JSON.stringify([{path:"a.js",content:"test",embedding:v}])]);
for(let uid of [1,2]) assert.equal((await db.query("select * from rl_match($1,'snapshot',$2)",[uid,JSON.stringify(v)])).rows.length,2-uid);
for (const role of ['anon','authenticated']) {
await db.exec("set role "+role);
for(const table of ['usage','chunks'])await assert.rejects(db.query("select * from repolens."+table),/permission denied/);
await assert.rejects(db.query("select rl_allow(1,'index')"),/permission denied/);
await db.exec("reset role");}

} catch(e){console.error(e.message,e.position);process.exitCode=1}
await db.close();
