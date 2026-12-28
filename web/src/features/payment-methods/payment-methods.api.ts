import { get_supabase_client } from '../../lib/supabase'
import type { PaymentIssuerCode } from './payment-issuer'

export type PaymentMethodType = 'CARD' | 'CASH'
export type ManagedPaymentMethod = {
  payment_method_id: string
  method_type: PaymentMethodType
  method_name: string
  icon_key: string | null
  sort_order: number
  is_active: boolean
}

export async function save_payment_method_order(ledger_id: string, type: PaymentMethodType, expected_ids: string[], ordered_ids: string[]): Promise<void> {
  const { error } = await get_supabase_client().schema('ymoney').rpc('fn_mon_reorder_payment_methods', {
    p_ledger_id: ledger_id,
    p_method_type: type,
    p_expected_ids: expected_ids,
    p_ordered_ids: ordered_ids,
  })
  if (error) throw new Error('결제수단 순서를 저장하지 못했습니다. 목록을 확인하고 다시 시도해주세요.')
}

/** 관리에서는 비활성 항목도 읽어 과거 사용 항목을 확인할 수 있게 합니다. */
export async function get_payment_methods(ledger_id: string): Promise<ManagedPaymentMethod[]> {
  const { data, error } = await get_supabase_client().schema('ymoney').from('tb_mon_payment_method')
    .select('payment_method_id, method_type, method_name, icon_key, sort_order, is_active')
    .eq('ledger_id', ledger_id).order('sort_order').order('payment_method_id')
  if (error) throw new Error('결제수단을 불러오지 못했습니다.')
  return (data ?? []).map((row) => ({ ...row, payment_method_id: String(row.payment_method_id) }))
}

/** 결제수단 관리에서만 카드사를 읽습니다. 운영 컬럼이 아직 없으면 기존 관리 동작을 유지합니다. */
export async function get_payment_management_data(ledger_id: string): Promise<{
  methods: (ManagedPaymentMethod & { issuer_code?: PaymentIssuerCode | null })[]
  supports_issuer: boolean
}> {
  const { data, error } = await get_supabase_client().schema('ymoney').from('tb_mon_payment_method')
    .select('payment_method_id, method_type, method_name, icon_key, sort_order, is_active, issuer_code')
    .eq('ledger_id', ledger_id).order('sort_order').order('payment_method_id')
  if (error?.code === '42703' && error.message.includes('issuer_code')) {
    return { methods: await get_payment_methods(ledger_id), supports_issuer: false }
  }
  if (error) throw new Error('결제수단을 불러오지 못했습니다.')
  return {
    methods: (data ?? []).map(row => ({
      ...row,
      payment_method_id: String(row.payment_method_id),
      issuer_code: row.method_type === 'CARD' ? row.issuer_code : null,
    })),
    supports_issuer: true,
  }
}

export async function create_payment_method(input: {
  ledger_id: string
  method_type: PaymentMethodType
  method_name: string
  icon_key: string | null
  issuer_code?: PaymentIssuerCode | null
  sort_order: number
}): Promise<void> {
  const { error } = await get_supabase_client().schema('ymoney').from('tb_mon_payment_method').insert(input)
  if (error) throw new Error('결제수단을 저장하지 못했습니다. 다시 시도해주세요.')
}

/** 분류 이동/이름 수정 시 기존 거래의 ID 연결은 유지합니다. */
export async function update_payment_method(input: {
  ledger_id: string
  payment_method_id: string
  method_type: PaymentMethodType
  method_name: string
  icon_key?: string | null
  issuer_code?: PaymentIssuerCode | null
  expected_is_active: boolean
}): Promise<void> {
  const changes = {
    method_type: input.method_type,
    method_name: input.method_name,
    updated_at: new Date().toISOString(),
    ...(input.issuer_code !== undefined && { issuer_code: input.issuer_code }),
    ...(input.icon_key !== undefined && { icon_key: input.icon_key }),
  }
  const { data, error } = await get_supabase_client().schema('ymoney').from('tb_mon_payment_method')
    .update(changes)
    .eq('ledger_id', input.ledger_id).eq('payment_method_id', input.payment_method_id)
    .eq('is_active', input.expected_is_active).select('payment_method_id').maybeSingle()
  if (error?.message === 'linked_card_name_inherited') {
    throw new Error('연결된 카드의 이름은 개인 가계부에서 수정해주세요.')
  }
  if (error?.code === '23505') {
    throw new Error('이름이 같은 결제수단이 있습니다. 다른 이름을 입력해주세요.')
  }
  if (error) throw new Error('결제수단을 수정하지 못했습니다. 다시 시도해주세요.')
  if (!data) throw new Error('수정할 결제수단이 없습니다. 목록을 새로고침해주세요.')
}

export function get_fallback_payment_name(type: PaymentMethodType): string {
  return type === 'CARD' ? '기타 카드' : '기타 현금'
}

/** 원장 이동과 결제수단 삭제를 한 DB 트랜잭션에서 처리합니다. */
export async function delete_payment_method(ledger_id: string, payment_method_id: string): Promise<void> {
  const { error } = await get_supabase_client().schema('ymoney').rpc('fn_mon_delete_payment_method', {
    p_ledger_id: ledger_id,
    p_payment_method_id: payment_method_id,
  })
  if (error) throw new Error('결제수단을 삭제하지 못했습니다. 목록을 확인하고 다시 시도해주세요.')
}

export type OwnCardForGroup = {
  payment_method_id: string
  method_name: string
  icon_key: string | null
  already_linked: boolean
}

/** 대상 그룹과 개인 카드의 소유권은 DB가 현재 로그인 세션으로 확인합니다. */
export async function list_own_cards_for_group(group_ledger_id: string): Promise<OwnCardForGroup[]> {
  const { data, error } = await get_supabase_client().schema('ymoney').rpc('fn_mon_list_own_cards_for_group', {
    p_group_ledger_id: group_ledger_id,
  })
  if (error?.code === 'PGRST202' || error?.code === '42883') {
    throw new Error('이 환경에는 내 카드 연결 기능이 아직 적용되지 않았습니다.')
  }
  if (error) throw new Error('개인 카드 목록을 불러오지 못했습니다.')
  return (data ?? []).map((row: OwnCardForGroup) => ({ ...row, payment_method_id: String(row.payment_method_id) }))
}

export async function link_own_card_to_group(group_ledger_id: string, card_id: string, group_name: string): Promise<void> {
  const { error } = await get_supabase_client().schema('ymoney').rpc('fn_mon_link_own_card_to_group', {
    p_group_ledger_id: group_ledger_id,
    p_personal_payment_method_id: card_id,
    p_group_method_name: group_name,
  })
  if (error?.code === '23505') throw new Error('공유 가계부에 같은 이름의 카드가 있습니다.')
  if (error?.code === '42501') throw new Error('공유 가계부 또는 개인 카드의 접근 권한을 다시 확인해주세요.')
  if (error?.code === '22023') throw new Error('공유 가계부 카드 이름을 확인해주세요.')
  if (error) throw new Error('카드를 연결하지 못했습니다. 다시 시도해주세요.')
}
