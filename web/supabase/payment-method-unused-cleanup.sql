begin;
set local lock_timeout = '5s';

-- 운영에서 확인한 3개 및 원장 참조 0건과 달라졌으면 삭제하지 않고 다시 확인합니다.
do $$
declare
  target_ids bigint[];
  target record;
  before_rows jsonb;
  after_rows jsonb;
begin
  lock table ymoney.tb_mon_payment_method, ymoney.tb_mon_transaction in share row exclusive mode;
  select array_agg(payment_method_id) into target_ids
  from ymoney.tb_mon_payment_method
  where not is_active
    and not ((method_type = 'CARD' and method_name = '기타 카드')
          or (method_type = 'CASH' and method_name = '기타 현금'));
  if cardinality(target_ids) is distinct from 3
    or exists (select 1 from ymoney.tb_mon_transaction where payment_method_id = any(target_ids))
  then raise exception '미사용 결제수단 정리 범위가 달라졌습니다.'; end if;

  select jsonb_agg(to_jsonb(t) order by t.transaction_id) into before_rows
  from ymoney.tb_mon_transaction t;
  for target in
    select ledger_id, payment_method_id from ymoney.tb_mon_payment_method
    where payment_method_id = any(target_ids) order by ledger_id, payment_method_id
  loop
    perform ymoney.fn_mon_remove_payment_method(target.ledger_id, target.payment_method_id);
  end loop;

  select jsonb_agg(to_jsonb(t) order by t.transaction_id) into after_rows
  from ymoney.tb_mon_transaction t;
  if before_rows is distinct from after_rows
    or exists (select 1 from ymoney.tb_mon_payment_method where payment_method_id = any(target_ids))
  then raise exception '결제수단 정리 결과를 확인하지 못했습니다.'; end if;
end;
$$;

commit;
