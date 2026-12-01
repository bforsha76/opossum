-- OPOSSUM CORE | Migration 016 | rollback-only stock posting regression
-- Run with psql on the local opossum_dev database AFTER 015, BEFORE 016.
-- All fixture data, test functions, triggers and migration DDL are rolled back.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
DO $$
BEGIN
    IF current_database() <> 'opossum_dev'
       OR host(inet_server_addr()) IS DISTINCT FROM '127.0.0.1'
       OR inet_server_port() IS DISTINCT FROM 5432 THEN
        RAISE EXCEPTION 'SAFETY CHECK FAILED: local opossum_dev required.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.schema_migrations WHERE version='015')
       OR EXISTS (SELECT 1 FROM public.schema_migrations WHERE version='016')
       OR to_regclass('public.inventory_post_authorizations') IS NOT NULL
       OR EXISTS (SELECT 1 FROM public.inventory_stock_balances)
       OR EXISTS (SELECT 1 FROM public.inventory_stock_movements)
       OR EXISTS (SELECT 1 FROM public.workspaces WHERE slug LIKE 'inv016-qa-%') THEN
        RAISE EXCEPTION 'Expected installed 015, unapplied 016, empty stock, no QA workspaces.';
    END IF;
    RAISE NOTICE 'PASS: Local database and pre-install baseline verified.';
END $$;
\ir ../database/migrations/016_inventory_stock_posting.sql

CREATE FUNCTION pg_temp.expect_rejection(label text, expected_state text, stmt text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN
        EXECUTE stmt;
    EXCEPTION WHEN OTHERS THEN
        IF SQLSTATE <> expected_state THEN
            RAISE EXCEPTION 'FAIL: % expected %, received %: %', label, expected_state, SQLSTATE, SQLERRM;
        END IF;
        RAISE NOTICE 'PASS: % [%]', label, expected_state;
        RETURN;
    END;
    RAISE EXCEPTION 'FAIL: % unexpectedly succeeded', label;
END $$;

-- Construct calls with safely quoted fixture values for negative assertions.
CREATE FUNCTION pg_temp.post_sql(w uuid, a uuid, s uuid, req uuid, i uuid, loc uuid,
    lot uuid, kind text, amount numeric, reason text DEFAULT 'QA stock',
    supplier text DEFAULT '', ref text DEFAULT '', cost numeric DEFAULT NULL)
RETURNS text LANGUAGE sql AS $$
    SELECT format('SELECT public.post_inventory_stock(%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L,%L)',
                  w,a,s,req,i,loc,lot,kind,amount,reason,supplier,ref,cost);
$$;

-- Fault injection: reject just the designated test audit entry after the
-- posting function has already attempted its balance and ledger writes.
CREATE FUNCTION public.inventory_016_qa_fail_audit()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.module_key = 'inventory' AND NEW.new_data->>'reason' = 'QA force audit failure' THEN
        RAISE EXCEPTION 'QA forced audit failure' USING ERRCODE='P0001';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER inventory_016_qa_fail_audit
    BEFORE INSERT ON public.opossum_audit_log
    FOR EACH ROW EXECUTE FUNCTION public.inventory_016_qa_fail_audit();

DO $test$
DECLARE
    w uuid := gen_random_uuid(); w2 uuid := gen_random_uuid();
    actor uuid := gen_random_uuid(); member_user uuid := gen_random_uuid();
    viewer_user uuid := gen_random_uuid(); outsider uuid := gen_random_uuid();
    s uuid := gen_random_uuid(); sm uuid := gen_random_uuid();
    sv uuid := gen_random_uuid(); so uuid := gen_random_uuid();
    expired uuid := gen_random_uuid(); revoked uuid := gen_random_uuid();
    cat uuid := gen_random_uuid(); unit_key uuid := gen_random_uuid();
    wh uuid := gen_random_uuid(); wh2 uuid := gen_random_uuid();
    loc uuid := gen_random_uuid(); loc2 uuid := gen_random_uuid();
    empty_loc uuid := gen_random_uuid();
    item uuid := gen_random_uuid(); item2 uuid := gen_random_uuid();
    lot uuid := gen_random_uuid(); other_lot uuid := gen_random_uuid();
    req uuid := gen_random_uuid(); failed_req uuid := gen_random_uuid();
    result jsonb; receipt jsonb; replay jsonb; bal uuid; movement uuid;
    balances_before jsonb; ledger_before jsonb; audit_before jsonb;
BEGIN
    INSERT INTO public.workspaces(id,name,slug) VALUES
        (w,'Inventory 016 QA A','inv016-qa-'||w),(w2,'Inventory 016 QA B','inv016-qa-'||w2);
    INSERT INTO public.users(id,email,display_name) VALUES
        (actor,actor||'@example.invalid','QA owner'),
        (member_user,member_user||'@example.invalid','QA member'),
        (viewer_user,viewer_user||'@example.invalid','QA viewer'),
        (outsider,outsider||'@example.invalid','QA outsider');
    INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES
        (w,actor,'owner'),(w,member_user,'member'),(w,viewer_user,'viewer'),(w2,outsider,'owner');
    INSERT INTO public.user_sessions(id,user_id,token_hash,expires_at) VALUES
        (s,actor,md5(s::text)||md5(s::text),clock_timestamp()+interval '1 hour'),
        (sm,member_user,md5(sm::text)||md5(sm::text),clock_timestamp()+interval '1 hour'),
        (sv,viewer_user,md5(sv::text)||md5(sv::text),clock_timestamp()+interval '1 hour'),
        (so,outsider,md5(so::text)||md5(so::text),clock_timestamp()+interval '1 hour'),
        (revoked,actor,md5(revoked::text)||md5(revoked::text),clock_timestamp()+interval '1 hour');
    UPDATE public.user_sessions SET revoked_at=clock_timestamp() WHERE id=revoked;
    INSERT INTO public.user_sessions(id,user_id,token_hash,created_at,expires_at)
        VALUES(expired,actor,md5(expired::text)||md5(expired::text),
            clock_timestamp()-interval '2 hours',clock_timestamp()-interval '1 hour');
    INSERT INTO public.inventory_categories(id,workspace_id,name) VALUES(cat,w,'QA lumber');
    INSERT INTO public.inventory_units(id,workspace_id,code,name) VALUES(unit_key,w,'board ft','Board feet');
    INSERT INTO public.inventory_warehouses(id,workspace_id,code,name) VALUES
        (wh,w,'MAIN','Main'),(wh2,w2,'MAIN','Other');
    INSERT INTO public.inventory_locations(id,workspace_id,warehouse_id,code,name) VALUES
        (loc,w,wh,'A','Rack A'),(empty_loc,w,wh,'B','Rack B'),(loc2,w2,wh2,'A','Other rack');
    INSERT INTO public.opossum_records(id,workspace_id,module_key,record_type,created_by) VALUES
        (item,w,'inventory','item',actor),(item2,w,'inventory','item',actor);
    INSERT INTO public.inventory_items(record_id,workspace_id,name,sku,category_id,unit_id,unit_cost) VALUES
        (item,w,'QA Cedar elm','QA-001',cat,unit_key,2.345678),
        (item2,w,'QA other','QA-002',cat,unit_key,0);
    INSERT INTO public.inventory_lots(id,workspace_id,item_id,lot_code) VALUES
        (lot,w,item,'LOT-A'),(other_lot,w,item2,'LOT-A');

    receipt := public.post_inventory_stock(w,actor,s,req,item,loc,NULL,'received',3.125,
        ' QA receipt ',' QA supplier ',' QA invoice ',2.345678);
    bal := (receipt->>'balanceId')::uuid;
    movement := (receipt->>'movementId')::uuid;
    IF bal IS NULL OR movement IS NULL OR receipt->>'requestId' IS DISTINCT FROM req::text
       OR receipt->>'quantityBefore' IS DISTINCT FROM '0.000000'
       OR receipt->>'quantityAfter' IS DISTINCT FROM '3.125000'
       OR receipt->>'quantityChange' IS DISTINCT FROM '3.125000'
       OR receipt->>'purchaseUnitCost' IS DISTINCT FROM '2.345678'
       OR receipt->>'purchaseTotalCost' IS DISTINCT FROM '7.33'
       OR receipt->>'replayed' IS DISTINCT FROM 'false'
       OR NOT EXISTS (SELECT 1 FROM public.inventory_stock_balances b WHERE b.id=bal AND b.quantity=3.125)
       OR NOT EXISTS (SELECT 1 FROM public.inventory_stock_movements m WHERE m.id=movement
          AND m.balance_id=bal AND m.reason='QA receipt' AND m.supplier_name='QA supplier'
          AND m.purchase_reference='QA invoice' AND m.actor_user_id=actor AND m.purchase_total_cost=7.33)
       OR NOT EXISTS (SELECT 1 FROM public.opossum_audit_log a WHERE a.workspace_id=w AND a.record_id=item
          AND a.actor_user_id=actor AND a.action='inventory.stock.received'
          AND a.new_data->>'id'=movement::text AND (a.previous_data->>'quantity')::numeric=0) THEN
        RAISE EXCEPTION 'FAIL: receipt balance, movement, audit or exact decimal response';
    END IF;
    RAISE NOTICE 'PASS: Atomic receipt, exact decimals, normalized metadata and audit.';

    replay := public.post_inventory_stock(w,actor,s,req,item,loc,NULL,'received',3.125,
        'QA receipt','QA supplier','QA invoice',2.345678);
    IF replay IS DISTINCT FROM (receipt || '{"replayed":true}'::jsonb) THEN
        RAISE EXCEPTION 'FAIL: same request did not replay original receipt';
    END IF;
    RAISE NOTICE 'PASS: Identical request replay.';
    PERFORM pg_temp.expect_rejection('Request ID with changed amount','23505',
        pg_temp.post_sql(w,actor,s,req,item,loc,NULL,'received',4,'QA receipt','QA supplier','QA invoice',2.345678));
    PERFORM pg_temp.expect_rejection('Request ID with different actor','23505',
        pg_temp.post_sql(w,member_user,sm,req,item,loc,NULL,'received',3.125,'QA receipt','QA supplier','QA invoice',2.345678));

    result := public.post_inventory_stock(w,member_user,sm,gen_random_uuid(),item,loc,NULL,'consumed',1.000001,'QA consumption');
    IF result->>'quantityAfter' IS DISTINCT FROM '2.124999' OR result->>'quantityChange' IS DISTINCT FROM '-1.000001' THEN
        RAISE EXCEPTION 'FAIL: consumption precision';
    END IF;
    result := public.post_inventory_stock(w,actor,s,gen_random_uuid(),item,loc,NULL,'adjustment',5.000001,'QA count');
    IF result->>'quantityBefore' IS DISTINCT FROM '2.124999' OR result->>'quantityAfter' IS DISTINCT FROM '5.000001' THEN
        RAISE EXCEPTION 'FAIL: absolute count adjustment';
    END IF;
    replay := public.post_inventory_stock(w,actor,s,req,item,loc,NULL,'received',3.125,'QA receipt','QA supplier','QA invoice',2.345678);
    IF replay IS DISTINCT FROM (receipt || '{"replayed":true}'::jsonb) THEN RAISE EXCEPTION 'FAIL: replay changed after later postings'; END IF;
    result := public.post_inventory_stock(w,actor,s,gen_random_uuid(),item,loc,lot,'received',0.5,'QA lot receipt');
    IF result->>'lotId' IS DISTINCT FROM lot::text OR result->>'quantityAfter' IS DISTINCT FROM '0.500000'
       OR result->>'balanceId' IS NOT DISTINCT FROM bal::text THEN RAISE EXCEPTION 'FAIL: lot balance separation'; END IF;
    RAISE NOTICE 'PASS: Member consumption, owner adjustment, historical replay and separate lot balance.';

    SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id) INTO balances_before FROM public.inventory_stock_balances b WHERE b.workspace_id=w;
    SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) INTO ledger_before FROM public.inventory_stock_movements m WHERE m.workspace_id=w;
    SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) INTO audit_before FROM public.opossum_audit_log a WHERE a.workspace_id=w AND a.module_key='inventory';
    IF jsonb_array_length(balances_before) IS DISTINCT FROM 2 OR jsonb_array_length(ledger_before) IS DISTINCT FROM 4
       OR jsonb_array_length(audit_before) IS DISTINCT FROM 4 THEN RAISE EXCEPTION 'FAIL: duplicate or missing balance, movement or audit'; END IF;

    PERFORM pg_temp.expect_rejection('Viewer cannot post','42501',pg_temp.post_sql(w,viewer_user,sv,gen_random_uuid(),item,loc,NULL,'received',1));
    PERFORM pg_temp.expect_rejection('Member cannot adjust','42501',pg_temp.post_sql(w,member_user,sm,gen_random_uuid(),item,loc,NULL,'adjustment',1));
    PERFORM pg_temp.expect_rejection('Outsider cannot post','42501',pg_temp.post_sql(w,outsider,so,gen_random_uuid(),item,loc,NULL,'received',1));
    PERFORM pg_temp.expect_rejection('Missing session','28000',pg_temp.post_sql(w,actor,NULL,gen_random_uuid(),item,loc,NULL,'received',1));
    PERFORM pg_temp.expect_rejection('Session belongs to different user','28000',pg_temp.post_sql(w,actor,sm,gen_random_uuid(),item,loc,NULL,'received',1));
    PERFORM pg_temp.expect_rejection('Revoked session','28000',pg_temp.post_sql(w,actor,revoked,gen_random_uuid(),item,loc,NULL,'received',1));
    PERFORM pg_temp.expect_rejection('Expired session','28000',pg_temp.post_sql(w,actor,expired,gen_random_uuid(),item,loc,NULL,'received',1));
    UPDATE public.workspace_members SET status='suspended' WHERE workspace_id=w AND user_id=member_user;
    PERFORM pg_temp.expect_rejection('Suspended membership','42501',pg_temp.post_sql(w,member_user,sm,gen_random_uuid(),item,loc,NULL,'received',1));
    UPDATE public.workspace_members SET status='active' WHERE workspace_id=w AND user_id=member_user;
    UPDATE public.users SET status='disabled' WHERE id=member_user;
    PERFORM pg_temp.expect_rejection('Disabled actor','42501',pg_temp.post_sql(w,member_user,sm,gen_random_uuid(),item,loc,NULL,'received',1));
    UPDATE public.users SET status='active' WHERE id=member_user;
    UPDATE public.workspaces SET status='suspended' WHERE id=w;
    PERFORM pg_temp.expect_rejection('Suspended workspace','42501',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc,NULL,'received',1));
    UPDATE public.workspaces SET status='active' WHERE id=w;
    PERFORM pg_temp.expect_rejection('Cross-workspace item','P0002',pg_temp.post_sql(w2,outsider,so,gen_random_uuid(),item,loc2,NULL,'received',1));
    PERFORM pg_temp.expect_rejection('Cross-workspace location','55000',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc2,NULL,'received',1));
    PERFORM pg_temp.expect_rejection('Lot belongs to another item','55000',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc,other_lot,'received',1));
    PERFORM pg_temp.expect_rejection('Insufficient stock','23514',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc,NULL,'consumed',6));
    PERFORM pg_temp.expect_rejection('Consumption from nonexistent balance','23514',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,empty_loc,NULL,'consumed',1));
    PERFORM pg_temp.expect_rejection('Negative quantity','22023',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc,NULL,'received',-1));
    PERFORM pg_temp.expect_rejection('Zero receipt','22023',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc,NULL,'received',0));
    PERFORM pg_temp.expect_rejection('NaN quantity','22023',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc,NULL,'received','NaN'::numeric));
    PERFORM pg_temp.expect_rejection('Infinite quantity','22023',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc,NULL,'received','Infinity'::numeric));
    PERFORM pg_temp.expect_rejection('Excess quantity precision','22023',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc,NULL,'received',0.0000001));
    PERFORM pg_temp.expect_rejection('Excess unit-cost precision','22023',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc,NULL,'received',1,'QA stock','','',0.0000001));
    PERFORM pg_temp.expect_rejection('Balance overflow','22003',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc,NULL,'received',99999999999999.999999));
    PERFORM pg_temp.expect_rejection('Blank reason','22023',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc,NULL,'received',1,' '));
    PERFORM pg_temp.expect_rejection('Purchase details on consumption','22023',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc,NULL,'consumed',1,'QA stock','QA supplier'));
    UPDATE public.opossum_records SET lifecycle_status='archived', archived_at=clock_timestamp() WHERE id=item;
    PERFORM pg_temp.expect_rejection('Archived item rejects new posting','55000',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc,NULL,'received',1));
    UPDATE public.opossum_records SET lifecycle_status='active', archived_at=NULL WHERE id=item;
    UPDATE public.inventory_locations SET archived_at=clock_timestamp() WHERE id=loc;
    PERFORM pg_temp.expect_rejection('Archived location','55000',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc,NULL,'received',1));
    UPDATE public.inventory_locations SET archived_at=NULL WHERE id=loc;
    UPDATE public.inventory_warehouses SET archived_at=clock_timestamp() WHERE id=wh;
    PERFORM pg_temp.expect_rejection('Archived warehouse','55000',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc,NULL,'received',1));
    UPDATE public.inventory_warehouses SET archived_at=NULL WHERE id=wh;
    UPDATE public.inventory_units SET archived_at=clock_timestamp() WHERE id=unit_key;
    PERFORM pg_temp.expect_rejection('Archived unit','55000',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc,NULL,'received',1));
    UPDATE public.inventory_units SET archived_at=NULL WHERE id=unit_key;
    UPDATE public.inventory_lots SET archived_at=clock_timestamp() WHERE id=lot;
    PERFORM pg_temp.expect_rejection('Archived lot','55000',pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,loc,lot,'received',1));
    UPDATE public.inventory_lots SET archived_at=NULL WHERE id=lot;

    PERFORM pg_temp.expect_rejection('Direct balance insert','55000',format(
        'INSERT INTO public.inventory_stock_balances(workspace_id,item_id,unit_id,location_id,quantity) VALUES(%L,%L,%L,%L,1)',w,item,unit_key,empty_loc));
    PERFORM pg_temp.expect_rejection('Direct balance update','55000',format('UPDATE public.inventory_stock_balances SET quantity=999 WHERE id=%L',bal));
    PERFORM pg_temp.expect_rejection('Direct balance delete','55000',format('DELETE FROM public.inventory_stock_balances WHERE id=%L',bal));
    PERFORM pg_temp.expect_rejection('Direct movement insertion','55000',format(
        'INSERT INTO public.inventory_stock_movements(workspace_id,request_id,balance_id,item_id,unit_id,location_id,item_name_snapshot,unit_code_snapshot,kind,quantity_before,quantity_after,reason,actor_user_id) VALUES(%L,%L,%L,%L,%L,%L,''QA Cedar elm'',''board ft'',''received'',5.000001,6.000001,''QA forbidden'',%L)',w,gen_random_uuid(),bal,item,unit_key,loc,actor));
    PERFORM pg_temp.expect_rejection('Direct movement update','55000',format('UPDATE public.inventory_stock_movements SET reason=''changed'' WHERE id=%L',movement));
    PERFORM pg_temp.expect_rejection('Direct movement delete','55000',format('DELETE FROM public.inventory_stock_movements WHERE id=%L',movement));
    PERFORM pg_temp.expect_rejection('Direct stock truncate','55000','TRUNCATE public.inventory_stock_movements, public.inventory_stock_balances');
    PERFORM pg_temp.expect_rejection('Forced audit failure on existing balance','P0001',
        pg_temp.post_sql(w,actor,s,failed_req,item,loc,NULL,'received',1,'QA force audit failure'));
    PERFORM pg_temp.expect_rejection('Forced audit failure on new balance','P0001',
        pg_temp.post_sql(w,actor,s,gen_random_uuid(),item,empty_loc,NULL,'received',1,'QA force audit failure'));

    IF balances_before IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id) FROM public.inventory_stock_balances b WHERE b.workspace_id=w)
       OR ledger_before IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.inventory_stock_movements m WHERE m.workspace_id=w)
       OR audit_before IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.opossum_audit_log a WHERE a.workspace_id=w AND a.module_key='inventory')
       OR EXISTS (SELECT 1 FROM public.inventory_post_authorizations) THEN
        RAISE EXCEPTION 'FAIL: rejected transactions changed protected data or left authorization gates';
    END IF;
    RAISE NOTICE 'PASS: Failed transactions preserved complete balance, movement and audit snapshots; no gates remain.';
    -- Reuse the request that failed during audit; it must not be considered posted.
    result := public.post_inventory_stock(w,actor,s,failed_req,item,loc,NULL,'received',1,'QA retry after failed audit');
    IF result->>'replayed' IS DISTINCT FROM 'false' OR result->>'quantityAfter' IS DISTINCT FROM '6.000001'
       OR EXISTS (SELECT 1 FROM public.inventory_post_authorizations) THEN RAISE EXCEPTION 'FAIL: retry after rollback'; END IF;
    RAISE NOTICE 'PASS: Failed request can be retried successfully; gate cleaned.';
    RAISE NOTICE 'PASS: Migration 016 stock posting regression assertions completed.';
END $test$;
ROLLBACK;
DO $$
BEGIN
    IF to_regclass('public.inventory_post_authorizations') IS NOT NULL
       OR EXISTS (SELECT 1 FROM public.schema_migrations WHERE version='016')
       OR EXISTS (SELECT 1 FROM public.workspaces WHERE slug LIKE 'inv016-qa-%')
       OR EXISTS (SELECT 1 FROM public.inventory_stock_balances)
       OR EXISTS (SELECT 1 FROM public.inventory_stock_movements)
       OR to_regprocedure('public.inventory_016_qa_fail_audit()') IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: regression rollback baseline not restored';
    END IF;
    RAISE NOTICE 'PASS: Migration 016 and QA fixtures rolled back; installed 015 remains.';
END $$;
