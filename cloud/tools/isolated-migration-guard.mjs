// Lexical guard for reviewed, isolated-schema migrations; not a SQL sandbox.
import assert from 'node:assert/strict';
const safeHeader='CREATE OR REPLACE FUNCTION hub_assign_job_stream_seq() RETURNS trigger\nLANGUAGE plpgsql SET search_path = pg_catalog AS $$';
export function assertIsolatedMigration(file,sql){
 let clean=sql.replace(/\r\n/g,'\n').replace(/--[^\n]*/g,'').replace(/\/\*[\s\S]*?\*\//g,'');
 // Permit only the known function-level fixed search_path clause, never a
 // session-level SET, custom schema, or SECURITY DEFINER.
  if(file==='021_job_stream.sql')clean=clean.replace(safeHeader,'CREATE OR REPLACE FUNCTION hub_assign_job_stream_seq() RETURNS trigger\nLANGUAGE plpgsql AS $$');
 if(file==='022_stream_push.sql')clean=clean.replace(safeHeader.replace('hub_assign_job_stream_seq','hub_assign_partial_stream_seq'),'CREATE OR REPLACE FUNCTION hub_assign_partial_stream_seq() RETURNS trigger\nLANGUAGE plpgsql AS $$');
 assert(!/\b(?:public|auth|storage|vault|realtime|extensions)\s*\.|\b(?:ALTER\s+(?:ROLE|SYSTEM|DATABASE)|CREATE\s+(?:EXTENSION|ROLE|DATABASE|SCHEMA)|DROP\s+(?:SCHEMA|DATABASE)|SET\s+(?:LOCAL\s+)?search_path)\b|\bSECURITY\s+DEFINER\b/i.test(clean),'Unsafe isolated migration');
}
