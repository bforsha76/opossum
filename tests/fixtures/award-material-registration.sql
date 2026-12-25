CREATE TEMP TABLE registration_qa (

    workspace_a uuid NOT NULL,

    workspace_b uuid NOT NULL,

    workspace_c uuid NOT NULL,

    owner_id uuid NOT NULL,

    admin_id uuid NOT NULL,

    manager_id uuid NOT NULL,

    member_id uuid NOT NULL,

    viewer_id uuid NOT NULL,

    owner_session uuid NOT NULL,

    admin_session uuid NOT NULL,

    manager_session uuid NOT NULL,

    member_session uuid NOT NULL,

    viewer_session uuid NOT NULL,

    expired_session uuid NOT NULL,

    revoked_session uuid NOT NULL

);


INSERT INTO registration_qa

VALUES (

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid(),

    gen_random_uuid()

);


DO $$
DECLARE

    f registration_qa%ROWTYPE;

    v_user record;

BEGIN

    SELECT *

    INTO f

    FROM registration_qa;


    INSERT INTO public.workspaces (

        id,

        name,

        slug

    )

    VALUES

        (
            f.workspace_a,
            'Inventory 020 QA A',
            'inv020-qa-' || f.workspace_a::text
        ),

        (
            f.workspace_b,
            'Inventory 020 QA B',
            'inv020-qa-' || f.workspace_b::text
        ),

        (
            f.workspace_c,
            'Inventory 020 QA Uninitialized',
            'inv020-qa-' || f.workspace_c::text
        );


    FOR v_user IN

        SELECT *

        FROM (

            VALUES

                (
                    f.owner_id,
                    f.owner_session,
                    'owner'
                ),

                (
                    f.admin_id,
                    f.admin_session,
                    'admin'
                ),

                (
                    f.manager_id,
                    f.manager_session,
                    'manager'
                ),

                (
                    f.member_id,
                    f.member_session,
                    'member'
                ),

                (
                    f.viewer_id,
                    f.viewer_session,
                    'viewer'
                )

        ) AS users(user_id, session_id, role)

    LOOP

        INSERT INTO public.users (

            id,

            email,

            display_name

        )

        VALUES (

            v_user.user_id,

            v_user.user_id::text || '@example.invalid',

            'Inventory 020 QA ' || v_user.role

        );


        INSERT INTO public.workspace_members (

            workspace_id,

            user_id,

            role

        )

        VALUES (

            f.workspace_a,

            v_user.user_id,

            v_user.role

        );


        INSERT INTO public.user_sessions (

            id,

            user_id,

            token_hash,

            expires_at

        )

        VALUES (

            v_user.session_id,

            v_user.user_id,

            md5(v_user.session_id::text)

            || md5(v_user.session_id::text),

            clock_timestamp() + interval '2 hours'

        );

    END LOOP;


    INSERT INTO public.workspace_members (

        workspace_id,

        user_id,

        role

    )

    VALUES

        (f.workspace_b, f.owner_id, 'owner'),

        (f.workspace_c, f.owner_id, 'owner');


    INSERT INTO public.user_sessions (

        id,

        user_id,

        token_hash,

        created_at,

        last_seen_at,

        expires_at

    )

    VALUES (

        f.expired_session,

        f.owner_id,

        md5(f.expired_session::text)

        || md5(f.expired_session::text),

        clock_timestamp() - interval '2 hours',

        clock_timestamp() - interval '90 minutes',

        clock_timestamp() - interval '1 hour'

    );


    INSERT INTO public.user_sessions (

        id,

        user_id,

        token_hash,

        expires_at,

        revoked_at

    )

    VALUES (

        f.revoked_session,

        f.owner_id,

        md5(f.revoked_session::text)

        || md5(f.revoked_session::text),

        clock_timestamp() + interval '2 hours',

        clock_timestamp()

    );


    PERFORM public.initialize_inventory_workspace(

        f.workspace_a,

        f.owner_id,

        f.owner_session

    );


    PERFORM public.initialize_inventory_workspace(

        f.workspace_b,

        f.owner_id,

        f.owner_session

    );


    RAISE NOTICE
        'PASS: Fictional QA workspaces and user sessions created.';

END;
$$;
