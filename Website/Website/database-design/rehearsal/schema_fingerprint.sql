-- REPLICA rehearsal · structural fingerprint (read-only)
-- Compares two databases built from the same migrations: one md5 per object category, plus counts.
-- Data-independent: only catalog definitions are hashed.
WITH
cols AS (SELECT string_agg(format('%s.%s:%s:%s:%s:%s:%s', table_name, column_name, data_type, coalesce(character_maximum_length::text, ''),
                                  coalesce(numeric_precision::text, '') || ',' || coalesce(numeric_scale::text, ''), is_nullable,
                                  coalesce(column_default, '') || coalesce(generation_expression, '') || is_identity), '|'
                           ORDER BY table_name, ordinal_position) s, count(*) n
         FROM information_schema.columns WHERE table_schema = 'public'),
cons AS (SELECT string_agg(conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) || ':' || condeferrable::text, '|'
                           ORDER BY conrelid::regclass::text, conname) s, count(*) n
         FROM pg_constraint WHERE connamespace = 'public'::regnamespace),
idx AS (SELECT string_agg(indexname || ':' || indexdef, '|' ORDER BY indexname) s, count(*) n
        FROM pg_indexes WHERE schemaname = 'public'),
fns AS (SELECT string_agg(pg_get_functiondef(oid) || ':' || prosecdef::text || ':' || coalesce(array_to_string(proconfig, ','), '')
                          || ':' || coalesce(array_to_string(proacl, ','), ''), '|' ORDER BY proname) s,
               count(*) n, count(*) FILTER (WHERE prosecdef) secdef
        FROM pg_proc WHERE pronamespace = 'public'::regnamespace),
trg AS (SELECT string_agg(pg_get_triggerdef(t.oid) || ':' || t.tgenabled::text, '|' ORDER BY c.relname, t.tgname) s, count(*) n
        FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal),
pol AS (SELECT string_agg(format('%s.%s:%s:%s:%s:%s:%s', tablename, policyname, permissive, roles::text, cmd,
                                 coalesce(qual, ''), coalesce(with_check, '')), '|' ORDER BY tablename, policyname) s,
               count(*) n, count(*) FILTER (WHERE policyname LIKE '%\_backup\_read') backup_n
        FROM pg_policies WHERE schemaname = 'public'),
rel AS (SELECT string_agg(relname || ':' || relkind::text || ':' || relrowsecurity::text || ':' || relforcerowsecurity::text
                          || ':' || coalesce(array_to_string(reloptions, ','), '') || ':' || coalesce(array_to_string(relacl, ','), '')
                          || ':' || coalesce(obj_description(oid, 'pg_class'), ''), '|' ORDER BY relname) s,
               count(*) FILTER (WHERE relkind = 'r') tables, count(*) FILTER (WHERE relkind = 'v') views,
               count(*) FILTER (WHERE relkind = 'r' AND relrowsecurity) rls_tables
        FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'v', 'S')),
colacl AS (SELECT string_agg(c.relname || '.' || a.attname || ':' || array_to_string(a.attacl, ','), '|' ORDER BY c.relname, a.attnum) s, count(*) n
           FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
           WHERE c.relnamespace = 'public'::regnamespace AND a.attacl IS NOT NULL),
coldesc AS (SELECT string_agg(c.relname || '.' || a.attname || ':' || col_description(c.oid, a.attnum), '|' ORDER BY c.relname, a.attnum) s, count(*) n
            FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
            WHERE c.relnamespace = 'public'::regnamespace AND col_description(c.oid, a.attnum) IS NOT NULL),
viewdef AS (SELECT string_agg(viewname || ':' || definition, '|' ORDER BY viewname) s FROM pg_views WHERE schemaname = 'public')
SELECT current_database() AS db,
       rel.tables, rel.views, rel.rls_tables, pol.n AS policies, pol.backup_n AS backup_policies, trg.n AS triggers,
       fns.n AS functions, fns.secdef AS security_definer, cons.n AS constraints, idx.n AS indexes, cols.n AS columns,
       colacl.n AS column_acl_entries, coldesc.n AS column_comments,
       md5(rel.s) AS md5_relations, md5(cols.s) AS md5_columns, md5(cons.s) AS md5_constraints, md5(idx.s) AS md5_indexes,
       md5(fns.s) AS md5_functions, md5(trg.s) AS md5_triggers, md5(pol.s) AS md5_policies, md5(colacl.s) AS md5_column_acl,
       md5(coldesc.s) AS md5_column_comments, md5(viewdef.s) AS md5_view,
       md5(concat_ws('#', rel.s, cols.s, cons.s, idx.s, fns.s, trg.s, pol.s, colacl.s, coldesc.s, viewdef.s)) AS md5_all
FROM rel, cols, cons, idx, fns, trg, pol, colacl, coldesc, viewdef;
