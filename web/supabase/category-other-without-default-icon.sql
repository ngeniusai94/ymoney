begin;

create or replace function ymoney.fn_mon_ensure_other_category(p_ledger_id bigint)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare
  other_id bigint;
begin
  insert into ymoney.tb_mon_category as c
    (ledger_id, trans_type, category_name, icon_key, sort_order, is_active)
  values (p_ledger_id, 'EXPENSE', '기타', null, 5, true)
  on conflict (ledger_id)
    where trans_type = 'EXPENSE' and parent_category_id is null and category_name = '기타'
  do update set is_active = true
  returning c.category_id into other_id;
  return other_id;
end;
$$;
revoke all on function ymoney.fn_mon_ensure_other_category(bigint) from public, anon, authenticated;

commit;
