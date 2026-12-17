// supabase/migrations/*.sql 을 번호 순서로 이어 붙여 supabase/install_all.sql 을 만든다.
// 새 Supabase 프로젝트에 한 번에 붙여 넣어 실행하는 용도. 마이그레이션을 더하면 다시 돌린다: node tools/make-install-sql.mjs
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
const dir = 'supabase/migrations';
const files = readdirSync(dir).filter(f => /^\d{4}_.*\.sql$/.test(f)).sort();
let out = `-- 모두의 결재: 새 Supabase 프로젝트 설치용 SQL (${files[0]} ~ ${files.at(-1)} 을 이어 붙임)\n-- SQL Editor 에 이 파일 전체를 붙여 넣고 Run 을 누르세요. 새 프로젝트에 한 번만 실행합니다.\n\n`;
for (const f of files) out += `-- ===== ${f} =====\n${readFileSync(`${dir}/${f}`, 'utf8').replace(/^﻿/, '')}\n\n`;
out += `-- 확인: 아래 결과에 '설치 완료'가 보이면 성공입니다.\nselect '설치 완료: 표 ' || (select count(*) from pg_tables where schemaname='public')::text || '개, 기관 ' || (select count(*) from public.org_units)::text || '곳' as 결과;\n`;
writeFileSync('supabase/install_all.sql', out);
console.log('supabase/install_all.sql', files.length, 'files', out.length, 'chars');
