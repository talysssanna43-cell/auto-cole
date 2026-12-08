const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

test('durable quotas are atomic across concurrent clients and private to service_role',
    { skip: !process.env.SECURITY_PG_HARNESS }, async () => {
    const { withDatabase } = await import(pathToFileURL(process.env.SECURITY_PG_HARNESS).href);
    await withDatabase(async pool => {
        await pool.query('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; GRANT USAGE ON SCHEMA public TO service_role;');
        const sql = fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261208080625_durable_application_rate_limits.sql'), 'utf8');
        await pool.query(sql);
        await pool.query('CREATE TABLE public.exam_requests(id int,student_email text,status text); CREATE TABLE public.contact_requests(email text,sujet text,status text); CREATE TABLE public.exam_results(student_email text,exam_date date);');
        await pool.query(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261208082039_atomic_pending_exam_requests.sql'), 'utf8'));
        for (const sql of ["INSERT INTO public.exam_requests VALUES(1,'pupil@example.invalid','pending')",
            "INSERT INTO public.contact_requests VALUES('pupil@example.invalid','Demande permis à planifier','exam_pending')",
            "INSERT INTO public.exam_results VALUES('pupil@example.invalid','2025-01-01')"]) {
            const attempted = await Promise.allSettled([pool.query(sql), pool.query(sql)]);
            assert.equal(attempted.filter(result => result.status === 'fulfilled').length, 1);
            assert.equal(attempted.find(result => result.status === 'rejected').reason.code, '23505');
        }
        const call = (keys, window = 3600) => pool.query('SELECT public.consume_application_rate_limit($1,$2) AS result', [JSON.stringify(keys), window]);
        const key = 'a'.repeat(64);
        const results = await Promise.all(Array.from({ length: 40 }, () => call([{ key, limit: 5 }])));
        assert.equal(results.filter(row => row.rows[0].result.allowed).length, 5);
        assert.equal((await call([{ key, limit: 5 }])).rows[0].result.allowed, false);
        const other = 'b'.repeat(64);
        assert.equal((await call([{ key: other, limit: 5 }])).rows[0].result.allowed, true);
        await pool.query('UPDATE public.application_rate_limits SET expires_at=now()-interval \'1 second\' WHERE key=$1', [key]);
        assert.equal((await call([{ key, limit: 5 }])).rows[0].result.allowed, true);
        for (const role of ['anon', 'authenticated']) {
            const client = await pool.connect();
            try {
                await client.query('SET ROLE ' + role);
                await assert.rejects(client.query('SELECT * FROM public.application_rate_limits'), /permission denied/);
                await assert.rejects(client.query('SELECT public.consume_application_rate_limit($1,3600)', [JSON.stringify([{ key, limit: 5 }])]), /permission denied/);
            } finally { await client.query('RESET ROLE'); client.release(); }
        }
        const client = await pool.connect();
        try {
            await client.query('SET ROLE service_role');
            assert.equal((await client.query('SELECT public.consume_application_rate_limit($1,3600) AS result',
                [JSON.stringify([{ key: 'c'.repeat(64), limit: 5 }])])).rows[0].result.allowed, true);
        } finally { await client.query('RESET ROLE'); client.release(); }
    });
});
