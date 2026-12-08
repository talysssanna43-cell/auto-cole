begin;

create table if not exists public.accounting_fixed_expense_versions (
    id uuid not null,
    effective_month date not null check (
        effective_month >= date '1000-01-01' and extract(day from effective_month) = 1
    ),
    version uuid not null unique default gen_random_uuid(),
    label text not null check (char_length(btrim(label)) between 1 and 180),
    category text not null check (char_length(btrim(category)) between 1 and 80),
    amount numeric(12,2) not null check (amount >= 0 and amount <> 'NaN'::numeric),
    vendor text not null default '' check (char_length(vendor) <= 160),
    reference text not null default '' check (char_length(reference) <= 120),
    notes text not null default '' check (char_length(notes) <= 700),
    updated_by text,
    updated_at timestamptz not null default now(),
    primary key (id, effective_month)
);

alter table public.accounting_fixed_expense_versions enable row level security;
revoke all on table public.accounting_fixed_expense_versions from public, anon, authenticated;
grant select, insert, update on table public.accounting_fixed_expense_versions to service_role;

-- These are the charges that were previously hardcoded for every accounting month.
-- Starting on the first supported month preserves past dashboards until a dated adjustment.
insert into public.accounting_fixed_expense_versions (id, effective_month, version, label, category, amount)
values
    ('644f5b1d-b50a-4a33-a695-96d678c44d01', '1000-01-01', '644f5b1d-b50a-4a33-a695-96d678c44d01', 'Loyer local', 'Local', 670),
    ('644f5b1d-b50a-4a33-a695-96d678c44d02', '1000-01-01', '644f5b1d-b50a-4a33-a695-96d678c44d02', 'Assurance véhicules', 'Vehicules', 1500),
    ('644f5b1d-b50a-4a33-a695-96d678c44d03', '1000-01-01', '644f5b1d-b50a-4a33-a695-96d678c44d03', 'Entoria', 'Assurances', 300),
    ('644f5b1d-b50a-4a33-a695-96d678c44d04', '1000-01-01', '644f5b1d-b50a-4a33-a695-96d678c44d04', 'Mutuelle', 'Personnel', 150),
    ('644f5b1d-b50a-4a33-a695-96d678c44d05', '1000-01-01', '644f5b1d-b50a-4a33-a695-96d678c44d05', 'Organisme de formation', 'Pedagogie & reglementation', 700)
on conflict (id, effective_month) do nothing;

create or replace function public.save_accounting_fixed_expense(
    p_id uuid,
    p_expected_version uuid,
    p_effective_month date,
    p_category text,
    p_label text,
    p_amount numeric,
    p_vendor text,
    p_reference text,
    p_notes text,
    p_actor_email text,
    p_request_id uuid default null
) returns void
language plpgsql
set search_path = pg_catalog, public
as $$
declare
    charge_id uuid := coalesce(p_id, p_request_id, gen_random_uuid());
    original public.accounting_fixed_expense_versions%rowtype;
    current_version uuid;
begin
    if p_amount is null or p_amount < 0 or p_amount > 9999999999.99 or p_amount <> round(p_amount, 2)
        or (p_id is null and (p_amount = 0 or p_expected_version is not null))
        or (p_id is not null and (p_expected_version is null or p_request_id is not null)) then
        raise exception 'INVALID_FIXED_EXPENSE_DATA' using errcode = '22023';
    end if;

    -- The lock also protects a first write for a month that has no row yet.
    perform pg_advisory_xact_lock(hashtextextended('accounting-fixed-expense:' || charge_id::text, 0));
    if p_id is not null then
        select version into current_version
        from public.accounting_fixed_expense_versions
        where id = charge_id and effective_month <= p_effective_month
        order by effective_month desc
        limit 1;

        if not found then
            raise exception 'ACCOUNTING_FIXED_EXPENSE_NOT_FOUND';
        end if;
        if current_version is distinct from p_expected_version then
            raise exception 'ACCOUNTING_FIXED_EXPENSE_CONFLICT';
        end if;
    elsif p_request_id is not null then
        select * into original
        from public.accounting_fixed_expense_versions
        where id = charge_id
        order by effective_month
        limit 1;

        if found then
            if row(original.effective_month, original.category, original.label, original.amount,
                   original.vendor, original.reference, original.notes)
                is not distinct from row(p_effective_month, p_category, p_label, p_amount,
                    coalesce(p_vendor, ''), coalesce(p_reference, ''), coalesce(p_notes, '')) then
                return;
            end if;
            raise exception 'ACCOUNTING_FIXED_EXPENSE_CONFLICT';
        end if;
    end if;

    insert into public.accounting_fixed_expense_versions
        (id, effective_month, category, label, amount, vendor, reference, notes, updated_by)
    values
        (charge_id, p_effective_month, p_category, p_label, p_amount,
         coalesce(p_vendor, ''), coalesce(p_reference, ''), coalesce(p_notes, ''), p_actor_email)
    on conflict (id, effective_month) do update set
        version = excluded.version,
        category = excluded.category,
        label = excluded.label,
        amount = excluded.amount,
        vendor = excluded.vendor,
        reference = excluded.reference,
        notes = excluded.notes,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;
end;
$$;

revoke all on function public.save_accounting_fixed_expense(uuid, uuid, date, text, text, numeric, text, text, text, text, uuid)
    from public, anon, authenticated;
grant execute on function public.save_accounting_fixed_expense(uuid, uuid, date, text, text, numeric, text, text, text, text, uuid)
    to service_role;

notify pgrst, 'reload schema';
commit;
