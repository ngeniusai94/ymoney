begin;

-- 활성 상위 아래의 미사용 하위는 개별 삭제합니다.
-- 미사용 상위의 하위는 상위 삭제 호출에서 함께 처리합니다.
do $$
declare
  target record;
  moved_total integer := 0;
begin
  -- 정리 대상 조회 이후 분류 상태가 바뀌지 않도록 보호합니다.
  lock table ymoney.tb_mon_category in share row exclusive mode;
  for target in
    select c.ledger_id, c.category_id
    from ymoney.tb_mon_category c
    where c.trans_type = 'EXPENSE' and not c.is_active
      and not (c.parent_category_id is null and c.category_name = '기타')
      and not exists (
        select 1 from ymoney.tb_mon_category p
        where p.category_id = c.parent_category_id and p.ledger_id = c.ledger_id
          and p.trans_type = 'EXPENSE' and not p.is_active and p.category_name <> '기타'
      )
    order by c.ledger_id, c.category_id
  loop
    moved_total := moved_total + ymoney.fn_mon_remove_expense_category(target.ledger_id, target.category_id);
  end loop;
  raise notice '기타로 옮긴 원장 건수: %', moved_total;
end;
$$;

commit;
