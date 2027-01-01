-- Edit support for split-group expenses and settlements.
--
-- Additive only: this migration creates two new RPCs and grants execute on
-- them. It does not alter any table, column, policy, or existing row, and it
-- does not replace any existing function, so applying it cannot change or
-- lose existing data and the currently deployed app keeps working unchanged.
-- Run this BEFORE deploying the edit UI; the old code simply never calls
-- these functions.
--
-- Each update runs inside one function call, so it is atomic: every
-- validation happens before any write, and if anything raises, the whole
-- update (including the split-share replacement) rolls back, leaving the
-- original entry exactly as it was. The passcode gate and group-ownership
-- checks mirror the add/delete RPCs from migration 015.

create or replace function public.update_split_group_expense(
  p_slug text,
  p_passcode text,
  p_expense_id uuid,
  p_description text,
  p_total numeric,
  p_paid_by text,
  p_date date,
  p_splits jsonb
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
  v_desc text := nullif(btrim(p_description), '');
  v_paid_by text := nullif(btrim(p_paid_by), '');
  v_split_total numeric := 0;
  v_split_count int := 0;
  rec record;
begin
  v_id := public.__resolve_split_group(p_slug, p_passcode);

  if v_desc is null then
    raise exception 'Description is required';
  end if;
  if p_total is null or p_total <= 0 then
    raise exception 'Amount must be greater than 0';
  end if;
  if v_paid_by is null then
    raise exception 'Payer is required';
  end if;

  -- Validate the new shares before touching anything.
  for rec in
    select * from jsonb_to_recordset(coalesce(p_splits, '[]'::jsonb)) as x(person text, amount numeric)
  loop
    if rec.amount is not null and rec.amount > 0 then
      if nullif(btrim(rec.person), '') is null then
        raise exception 'Split person is required';
      end if;
      v_split_total := v_split_total + round(rec.amount, 2);
      v_split_count := v_split_count + 1;
    end if;
  end loop;

  if v_split_count = 0 then
    raise exception 'Add at least one person''s share';
  end if;
  if abs(v_split_total - p_total) > 0.01 then
    raise exception 'Split shares must add up to the total amount';
  end if;

  -- Lock the row and confirm it belongs to this group. created_at and the
  -- expense id are deliberately left untouched so history order is stable.
  perform 1
  from public.split_group_expenses
  where id = p_expense_id and group_id = v_id
  for update;
  if not found then
    raise exception 'EXPENSE_NOT_FOUND';
  end if;

  update public.split_group_expenses
  set description = v_desc,
      total_amount = p_total,
      paid_by = v_paid_by,
      expense_date = coalesce(p_date, expense_date)
  where id = p_expense_id and group_id = v_id;

  delete from public.split_group_expense_splits
  where expense_id = p_expense_id;

  for rec in
    select * from jsonb_to_recordset(coalesce(p_splits, '[]'::jsonb)) as x(person text, amount numeric)
  loop
    if rec.amount is not null and rec.amount > 0 then
      insert into public.split_group_expense_splits (expense_id, person, amount)
      values (p_expense_id, btrim(rec.person), round(rec.amount, 2));
    end if;
  end loop;
end;
$$;

create or replace function public.update_split_group_settlement(
  p_slug text,
  p_passcode text,
  p_settlement_id uuid,
  p_from text,
  p_to text,
  p_amount numeric,
  p_date date
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_id uuid;
  v_from text := nullif(btrim(p_from), '');
  v_to text := nullif(btrim(p_to), '');
begin
  v_id := public.__resolve_split_group(p_slug, p_passcode);

  if v_from is null or v_to is null then
    raise exception 'Payer and receiver are required';
  end if;
  if v_from = v_to then
    raise exception 'Payer and receiver must be different';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than 0';
  end if;

  perform 1
  from public.split_group_settlements
  where id = p_settlement_id and group_id = v_id
  for update;
  if not found then
    raise exception 'SETTLEMENT_NOT_FOUND';
  end if;

  update public.split_group_settlements
  set from_person = v_from,
      to_person = v_to,
      amount = round(p_amount, 2),
      settled_date = coalesce(p_date, settled_date)
  where id = p_settlement_id and group_id = v_id;
end;
$$;

revoke all on function public.update_split_group_expense(text, text, uuid, text, numeric, text, date, jsonb) from public;
revoke all on function public.update_split_group_settlement(text, text, uuid, text, text, numeric, date) from public;

grant execute on function public.update_split_group_expense(text, text, uuid, text, numeric, text, date, jsonb) to anon, authenticated;
grant execute on function public.update_split_group_settlement(text, text, uuid, text, text, numeric, date) to anon, authenticated;
