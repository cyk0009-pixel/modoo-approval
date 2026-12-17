// 서버를 끈 상태에서 개발 DB에 SQL 파일을 적용: node dev-supabase/apply-sql.mjs file.sql
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = process.env.DEV_SUPABASE_DATA || fileURLToPath(new URL('./.data/pg', import.meta.url));
const db = new PGlite(dir);
await db.exec(readFileSync(process.argv[2], 'utf8'));
await db.close();
console.log('applied');
