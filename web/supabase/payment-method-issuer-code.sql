do $migration$
declare
  methods_before jsonb;
  transactions_before jsonb;
  seeded_count integer;
begin
  perform set_config('lock_timeout', '5s', true);
  -- 열 추가와 전후 대조 사이에 두 테이블의 데이터가 바뀌지 않도록 잠급니다.
  lock table ymoney.tb_mon_payment_method in access exclusive mode;
  lock table ymoney.tb_mon_transaction in share mode;

  select jsonb_agg(to_jsonb(p) order by p.payment_method_id) into methods_before
  from ymoney.tb_mon_payment_method p;
  select jsonb_agg(to_jsonb(t) order by t.transaction_id) into transactions_before
  from ymoney.tb_mon_transaction t;

  -- 금융결제원 금융기관 기관코드 부여현황(2026-11-09)의 대표코드입니다.
  -- 카카오뱅크·토스뱅크 등 은행 발급 카드에는 해당 발급기관의 대표코드를 씁니다.
  alter table ymoney.tb_mon_payment_method add column issuer_code text;
  alter table ymoney.tb_mon_payment_method
    add constraint mon_payment_method_issuer_code_check
    check (issuer_code is null or issuer_code in (
      '041', '090', '092', '361', '364', '365', '366', '367',
      '368', '369', '370', '371', '372', '373', '374', '381'
    ));
  comment on column ymoney.tb_mon_payment_method.issuer_code
    is '금융결제원 금융기관 대표코드 3자리. 카드 발급기관에 사용하며 NULL은 미지정.';
  grant update (issuer_code) on ymoney.tb_mon_payment_method to authenticated;

  -- 이름이 분명한 카드만 채웁니다. 괄호가 붙은 짧은 별칭은 아이콘도 같은 경우에 한정합니다.
  with issuer_map(code, names, short_name, icon) as (
    values
      ('041', array['우리카드', '우리카드복지'], '우리', 'woori'),
      ('365', array['삼성카드', '삼성스토어카드'], '삼성', 'samsung'),
      ('366', array['신한카드'], '신한', 'shinhan'),
      ('367', array['현대카드', '현대네이버카드'], '현대', 'hyundai'),
      ('368', array['롯데카드'], '롯데', 'lotte'),
      ('374', array['하나카드'], '하나', 'hana')
  )
  update ymoney.tb_mon_payment_method p
  set issuer_code = m.code
  from issuer_map m
  where p.method_type = 'CARD' and p.issuer_code is null
    and (
      btrim(p.method_name) = any(m.names)
      or (p.icon_key = m.icon and starts_with(btrim(p.method_name), m.short_name || '(')
          and right(btrim(p.method_name), 1) = ')')
    );
  get diagnostics seeded_count = row_count;

  if methods_before is distinct from (
    select jsonb_agg(to_jsonb(p) - 'issuer_code' order by p.payment_method_id)
    from ymoney.tb_mon_payment_method p
  ) then raise exception '기존 결제수단 데이터가 변경되었습니다.'; end if;

  if transactions_before is distinct from (
    select jsonb_agg(to_jsonb(t) order by t.transaction_id)
    from ymoney.tb_mon_transaction t
  ) then raise exception '기존 원장 데이터가 변경되었습니다.'; end if;

  raise notice '카드사 코드 입력 %건. 기존 결제수단 %건과 원장 %건 일치.',
    seeded_count, coalesce(jsonb_array_length(methods_before), 0),
    coalesce(jsonb_array_length(transactions_before), 0);
end;
$migration$;
