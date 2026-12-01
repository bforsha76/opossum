-- OPOSSUM CORE: rollback-only Inventory foundation regression.
-- Run using psql from the local development database, before applying 015.
-- This file temporarily installs migration 015 and rolls it back with all fixtures.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
DO $$
BEGIN
    IF current_database() <> 'opossum_dev'
        OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet THEN
        RAISE EXCEPTION 'SAFETY CHECK FAILED: Local development database required.';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relname LIKE 'inventory\_%' ESCAPE '\') THEN
        RAISE EXCEPTION 'Inventory objects already exist; this pre-install test requires a clean baseline.';
    END IF;
    RAISE NOTICE 'PASS: Local database and pre-install baseline verified.';
END $$;
\ir ../database/migrations/015_inventory_foundation.sql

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

DO $test$
DECLARE
    w uuid := gen_random_uuid();
    w2 uuid := gen_random_uuid();
    actor uuid := gen_random_uuid();
    outsider uuid := gen_random_uuid();
    cat uuid := gen_random_uuid();
    cat2 uuid := gen_random_uuid();
    u uuid := gen_random_uuid();
    u2 uuid := gen_random_uuid();
    wh uuid := gen_random_uuid();
    wh2 uuid := gen_random_uuid();
    loc uuid := gen_random_uuid();
    loc2 uuid := gen_random_uuid();
    prof uuid := gen_random_uuid();
    item uuid := gen_random_uuid();
    item2 uuid := gen_random_uuid();
    bad_identity uuid := gen_random_uuid();
    lot uuid := gen_random_uuid();
    other_lot uuid := gen_random_uuid();
    bal uuid := gen_random_uuid();
    mv uuid := gen_random_uuid();
    ref text;
    delta numeric;
    cost numeric;
BEGIN
    INSERT INTO public.workspaces(id,name,slug) VALUES
        (w,'Inventory regression A','inv-test-'||w), (w2,'Inventory regression B','inv-test-'||w2);
    INSERT INTO public.users(id,email,display_name) VALUES
        (actor,actor||'@example.invalid','Inventory QA'), (outsider,outsider||'@example.invalid','Other QA');
    INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES
        (w,actor,'owner'), (w2,outsider,'owner');
    INSERT INTO public.inventory_categories(id,workspace_id,name) VALUES
        (cat,w,'Lumber'),(cat2,w2,'Lumber');
    INSERT INTO public.inventory_units(id,workspace_id,code,name) VALUES
        (u,w,'board ft','Board feet'),(u2,w,'each','Each');
    INSERT INTO public.inventory_warehouses(id,workspace_id,code,name) VALUES
        (wh,w,'MAIN','Main'),(wh2,w2,'MAIN','Main');
    INSERT INTO public.inventory_locations(id,workspace_id,warehouse_id,code,name) VALUES
        (loc,w,wh,'A','Rack A'),(loc2,w2,wh2,'A','Rack A');
    INSERT INTO public.opossum_records(id,workspace_id,module_key,record_type,created_by) VALUES
        (prof,w,'inventory','material_profile',actor),
        (item,w,'inventory','item',actor),
        (item2,w,'inventory','item',actor),
        (bad_identity,w,'knowledge','knowledge',actor);
    INSERT INTO public.inventory_material_profiles(record_id,workspace_id,name) VALUES (prof,w,'Rough lumber');
    INSERT INTO public.inventory_material_profile_versions(workspace_id,profile_id,version_number,profile_name_snapshot,category_id,output_unit_id,field_definitions,formula) VALUES
        (w,prof,1,'Rough lumber',cat,u,'[{"key":"A","label":"Thickness","unit":"in","required":true},{"key":"B","label":"Width","unit":"in","required":true},{"key":"C","label":"Length","unit":"ft","required":true}]','A * B * C / 12'),
        (w,prof,2,'Rough lumber',cat,u,'[{"key":"A","label":"Quantity","unit":"board ft","required":true}]','A');
    INSERT INTO public.inventory_items(record_id,workspace_id,name,sku,category_id,unit_id,unit_cost,material_profile_id,material_profile_version,measurement_snapshot)
        VALUES(item,w,'Cedar elm','LUM-001',cat,u,2.345678,prof,1,'{"pieces":1,"formula":"A * B * C / 12"}') RETURNING reference_number INTO ref;
    INSERT INTO public.inventory_items(record_id,workspace_id,name,sku,category_id,unit_id) VALUES(item2,w,'Other lumber','LUM-002',cat,u);
    IF ref !~ '^INV-[0-9]+$' OR NOT EXISTS (SELECT 1 FROM public.inventory_items i WHERE i.record_id=item AND i.material_profile_version=1 AND i.unit_cost=2.345678) THEN
        RAISE EXCEPTION 'FAIL: reference, profile version or precision';
    END IF;
    RAISE NOTICE 'PASS: Item registration, generated reference, six-decimal cost and historical profile version.';
    INSERT INTO public.inventory_lots(id,workspace_id,item_id,lot_code) VALUES (lot,w,item,'LOT-A'),(other_lot,w,item2,'LOT-A');
    -- Direct balance/ledger inserts are fixture setup only; not the future posting API.
    INSERT INTO public.inventory_stock_balances(id,workspace_id,item_id,unit_id,location_id,quantity) VALUES(bal,w,item,u,loc,3.125000);
    INSERT INTO public.inventory_stock_balances(workspace_id,item_id,unit_id,location_id,lot_id) VALUES(w,item,u,loc,lot);
    INSERT INTO public.inventory_stock_movements(id,workspace_id,balance_id,item_id,unit_id,location_id,item_name_snapshot,unit_code_snapshot,kind,quantity_before,quantity_after,reason,purchase_unit_cost,purchase_currency_code,actor_user_id)
        VALUES(mv,w,bal,item,u,loc,'Cedar elm','board ft','received',0,3.125,'QA receipt',2.345678,'USD',actor)
        RETURNING quantity_change,purchase_total_cost INTO delta,cost;
    IF delta IS DISTINCT FROM 3.125::numeric OR cost IS DISTINCT FROM 7.33::numeric THEN
        RAISE EXCEPTION 'FAIL: generated receipt change or cost (% / %)',delta,cost;
    END IF;
    RAISE NOTICE 'PASS: Exact generated receipt quantity and rounded USD purchase cost.';

    PERFORM pg_temp.expect_rejection('Category duplicate within workspace','23505',format('INSERT INTO public.inventory_categories(workspace_id,name) VALUES(%L,%L)',w,' lumber '));
    PERFORM pg_temp.expect_rejection('Unit duplicate within workspace','23505',format('INSERT INTO public.inventory_units(workspace_id,code,name) VALUES(%L,%L,%L)',w,' BOARD FT ','Duplicate'));
    PERFORM pg_temp.expect_rejection('Cross-workspace warehouse location','23503',format('INSERT INTO public.inventory_locations(workspace_id,warehouse_id,code,name) VALUES(%L,%L,%L,%L)',w,wh2,'B','Invalid'));
    PERFORM pg_temp.expect_rejection('Wrong central record module/type','23503',format('INSERT INTO public.inventory_items(record_id,workspace_id,name,category_id,unit_id) VALUES(%L,%L,%L,%L,%L)',bad_identity,w,'Invalid',cat,u));
    PERFORM pg_temp.expect_rejection('Cross-workspace category','23503',format('UPDATE public.inventory_items SET category_id=%L WHERE record_id=%L',cat2,item));
    PERFORM pg_temp.expect_rejection('Case-insensitive duplicate SKU','23505',format('UPDATE public.inventory_items SET sku=%L WHERE record_id=%L',' lum-001 ',item2));
    PERFORM pg_temp.expect_rejection('Negative unit cost','23514',format('UPDATE public.inventory_items SET unit_cost=-1 WHERE record_id=%L',item));
    PERFORM pg_temp.expect_rejection('NaN unit cost','23514',format('UPDATE public.inventory_items SET unit_cost=%L WHERE record_id=%L','NaN',item));
    PERFORM pg_temp.expect_rejection('Negative reorder level','23514',format('UPDATE public.inventory_items SET reorder_level=-1 WHERE record_id=%L',item));
    PERFORM pg_temp.expect_rejection('Missing profile version','23503',format('UPDATE public.inventory_items SET material_profile_version=999 WHERE record_id=%L',item));
    PERFORM pg_temp.expect_rejection('Profile requires measurement snapshot','23514',format('UPDATE public.inventory_items SET measurement_snapshot=NULL WHERE record_id=%L',item));
    PERFORM pg_temp.expect_rejection('Wrong profile output unit','23503',format('UPDATE public.inventory_items SET unit_id=%L WHERE record_id=%L',u2,item));
    PERFORM pg_temp.expect_rejection('Profile version update prohibited','55000',format('UPDATE public.inventory_material_profile_versions SET formula=%L WHERE profile_id=%L AND version_number=1','B',prof));
    PERFORM pg_temp.expect_rejection('Profile version delete prohibited','55000',format('DELETE FROM public.inventory_material_profile_versions WHERE profile_id=%L AND version_number=2',prof));
    PERFORM pg_temp.expect_rejection('Duplicate untracked stock balance','23505',format('INSERT INTO public.inventory_stock_balances(workspace_id,item_id,unit_id,location_id) VALUES(%L,%L,%L,%L)',w,item,u,loc));
    PERFORM pg_temp.expect_rejection('Lot belonging to another item','23503',format('INSERT INTO public.inventory_stock_balances(workspace_id,item_id,unit_id,location_id,lot_id) VALUES(%L,%L,%L,%L,%L)',w,item,u,loc,other_lot));
    PERFORM pg_temp.expect_rejection('Cross-workspace stock location','23503',format('INSERT INTO public.inventory_stock_balances(workspace_id,item_id,unit_id,location_id) VALUES(%L,%L,%L,%L)',w,item,u,loc2));
    PERFORM pg_temp.expect_rejection('Negative stock','23514',format('UPDATE public.inventory_stock_balances SET quantity=-1 WHERE id=%L',bal));
    PERFORM pg_temp.expect_rejection('NaN stock','23514',format('UPDATE public.inventory_stock_balances SET quantity=%L WHERE id=%L','NaN',bal));
    PERFORM pg_temp.expect_rejection('Movement actor outside workspace','23503',format('INSERT INTO public.inventory_stock_movements(workspace_id,balance_id,item_id,unit_id,location_id,item_name_snapshot,unit_code_snapshot,kind,quantity_before,quantity_after,reason,actor_user_id) VALUES(%L,%L,%L,%L,%L,%L,%L,%L,3.125,4,%L,%L)',w,bal,item,u,loc,'Cedar elm','board ft','received','QA',outsider));
    PERFORM pg_temp.expect_rejection('Receipt cannot reduce stock','23514',format('INSERT INTO public.inventory_stock_movements(workspace_id,balance_id,item_id,unit_id,location_id,item_name_snapshot,unit_code_snapshot,kind,quantity_before,quantity_after,reason,actor_user_id) VALUES(%L,%L,%L,%L,%L,%L,%L,%L,3.125,2,%L,%L)',w,bal,item,u,loc,'Cedar elm','board ft','received','QA',actor));
    PERFORM pg_temp.expect_rejection('Consumption cannot increase stock','23514',format('INSERT INTO public.inventory_stock_movements(workspace_id,balance_id,item_id,unit_id,location_id,item_name_snapshot,unit_code_snapshot,kind,quantity_before,quantity_after,reason,actor_user_id) VALUES(%L,%L,%L,%L,%L,%L,%L,%L,3.125,4,%L,%L)',w,bal,item,u,loc,'Cedar elm','board ft','consumed','QA',actor));
    PERFORM pg_temp.expect_rejection('Movement update prohibited','55000',format('UPDATE public.inventory_stock_movements SET reason=%L WHERE id=%L','changed',mv));
    PERFORM pg_temp.expect_rejection('Movement delete prohibited','55000',format('DELETE FROM public.inventory_stock_movements WHERE id=%L',mv));
    PERFORM pg_temp.expect_rejection('Movement truncate prohibited','55000','TRUNCATE public.inventory_stock_movements');
    PERFORM pg_temp.expect_rejection('Balance with movement cannot be deleted','23503',format('DELETE FROM public.inventory_stock_balances WHERE id=%L',bal));
    PERFORM pg_temp.expect_rejection('Item with protected stock cannot be deleted','23503',format('DELETE FROM public.inventory_items WHERE record_id=%L',item));
    PERFORM pg_temp.expect_rejection('Central identity with item cannot be deleted','23503',format('DELETE FROM public.opossum_records WHERE id=%L',item));
    IF NOT EXISTS (SELECT 1 FROM public.inventory_stock_movements m WHERE m.id=mv AND m.quantity_change=3.125 AND m.purchase_total_cost=7.33 AND m.reason='QA receipt')
       OR NOT EXISTS (SELECT 1 FROM public.inventory_stock_balances b WHERE b.id=bal AND b.quantity=3.125) THEN
        RAISE EXCEPTION 'FAIL: Protected fixture values changed';
    END IF;
    RAISE NOTICE 'PASS: Protected fixture stock and ledger remain unchanged.';
    RAISE NOTICE 'PASS: Migration 015 schema regression assertions completed.';
END $test$;
ROLLBACK;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relname LIKE 'inventory\_%' ESCAPE '\') THEN
        RAISE EXCEPTION 'FAIL: Inventory objects remain after rollback';
    END IF;
    RAISE NOTICE 'PASS: Inventory schema and test fixtures rolled back.';
END $$;
