do $migration$
declare
  methods_before jsonb;
  transactions_before jsonb;
  other_card_ids bigint[];
  updated_count integer;
begin
  perform set_config('lock_timeout', '5s', true);
  lock table ymoney.tb_mon_payment_method in access exclusive mode;
  lock table ymoney.tb_mon_transaction in share mode;

  if exists (select 1 from ymoney.tb_mon_payment_method where issuer_code = '999') then
    raise exception '카드사 코드 999가 이미 사용 중입니다.';
  end if;

  select array_agg(payment_method_id order by payment_method_id) into other_card_ids
  from ymoney.tb_mon_payment_method
  where method_type = 'CARD' and issuer_code is null
    and btrim(method_name) ~ '^기타( 카드|카드|\([^()]+\))?$';

  -- 대상 외에는 카드사 코드를 포함해 모든 필드가 동일해야 합니다.
  select jsonb_agg(
    case when p.payment_method_id = any(other_card_ids) then to_jsonb(p) - 'issuer_code'
         else to_jsonb(p) end order by payment_method_id
  ) into methods_before from ymoney.tb_mon_payment_method p;
  select jsonb_agg(to_jsonb(t) order by transaction_id) into transactions_before
  from ymoney.tb_mon_transaction t;

  -- 999는 금융결제원 코드가 아닌 가계부톡톡의 기타 카드 값입니다.
  alter table ymoney.tb_mon_payment_method
    drop constraint mon_payment_method_issuer_code_check,
    add constraint mon_payment_method_issuer_code_check
    check (issuer_code is null or issuer_code in (
      '041', '090', '092', '361', '364', '365', '366', '367',
      '368', '369', '370', '371', '372', '373', '374', '381', '999'
    ));
  comment on column ymoney.tb_mon_payment_method.issuer_code
    is '카드 발급기관의 금융결제원 대표코드 3자리. 999는 앱의 기타 카드, NULL은 미지정.';

  update ymoney.tb_mon_payment_method set issuer_code = '999'
  where payment_method_id = any(other_card_ids);
  get diagnostics updated_count = row_count;

  if updated_count <> coalesce(cardinality(other_card_ids), 0) or methods_before is distinct from (
    select jsonb_agg(
      case when p.payment_method_id = any(other_card_ids) then to_jsonb(p) - 'issuer_code'
           else to_jsonb(p) end order by payment_method_id
    ) from ymoney.tb_mon_payment_method p
  ) then raise exception '기존 결제수단 정보가 변경되었습니다.'; end if;

  if transactions_before is distinct from (
    select jsonb_agg(to_jsonb(t) order by transaction_id) from ymoney.tb_mon_transaction t
  ) then raise exception '기존 원장 정보가 변경되었습니다.'; end if;

  raise notice '기타 카드 코드를 %건에 입력했습니다.', updated_count;
end;
$migration$;
