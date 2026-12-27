import { useState } from 'react'
import { useStatusToast } from '../../../../components/StatusToast/useStatusToast'
import { useBottomSheetClose } from '../../../../lib/useBottomSheetClose'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../../auth/AuthProvider'
import { loadCurrentProfile } from '../../../auth/auth.api'
import { list_my_ledgers } from '../../../ledgers/ledgers.api'
import { create_payment_method, delete_payment_method, get_fallback_payment_name, get_payment_methods, save_payment_method_order, update_payment_method } from '../../payment-methods.api'
import type { ManagedPaymentMethod, PaymentMethodType } from '../../payment-methods.api'
import { get_ordered_card_icons } from '../../payment-method-icons'

/** 조회/입력 상태와 저장 이벤트는 훅이 담당하고 화면은 렌더링만 합니다. */
export function usePaymentMethodsPage() {
  const { session } = useAuth()
  const query_client = useQueryClient()
  const [chosen_ledger_id, set_chosen_ledger_id] = useState<string | null>(null)
  const [sheet_state, set_sheet_state] = useState<'closed' | 'create' | 'edit' | 'saving'>('closed')
  const sheet = useBottomSheetClose(() => set_sheet_state('closed'))
  const [editing_method, set_editing_method] = useState<ManagedPaymentMethod | null>(null)
  const [method_name, set_method_name] = useState('')
  const [method_type, set_method_type] = useState<PaymentMethodType | ''>('')
  const [icon_key, set_icon_key] = useState<string | null>(null)
  const [form_error, set_form_error] = useState('')
  const [is_reordering, set_is_reordering] = useState(false)
  const reorder_toast = useStatusToast()


  const ledger_query = useQuery({
    queryKey: ['payment-management', 'ledgers', session?.user.id ?? 'signed-out'],
    queryFn: async () => {
      if (!session) throw new Error('로그인이 필요합니다.')
      const profile = await loadCurrentProfile(session.user.id)
      if (!profile) throw new Error('회원정보를 확인하지 못했습니다.')
      return { profile, ledgers: await list_my_ledgers(profile.user_srno) }
    },
    enabled: Boolean(session),
  })
  const ledgers = ledger_query.data?.ledgers ?? []
  const default_ledger = ledgers.find((ledger) => ledger.ledger_type === 'PERSONAL') ?? ledgers[0]
  const ledger_id = chosen_ledger_id ?? default_ledger?.ledger_id ?? null
  const methods_query = useQuery({
    queryKey: ['payment-management', 'methods', session?.user.id ?? 'signed-out', ledger_id],
    queryFn: () => {
      if (!ledger_id) throw new Error('가계부를 선택해주세요.')
      return get_payment_methods(ledger_id)
    },
    enabled: Boolean(session && ledger_id),
  })
  const methods = methods_query.data ?? []

  let data_state: 'loading' | 'error' | 'no-ledger' | 'ready' = 'ready'
  if (ledger_query.isPending) data_state = 'loading'
  else if (ledger_query.isError) data_state = 'error'
  else if (ledgers.length === 0) data_state = 'no-ledger'
  else if (methods_query.isPending) data_state = 'loading'
  else if (methods_query.isError) data_state = 'error'

  let sheet_title = '결제수단 추가'
  if (editing_method) sheet_title = '결제수단 수정'
  let save_label = '저장'
  if (sheet_state === 'saving') save_label = '저장 중...'

  function choose_ledger(next_ledger_id: string) {
    if (sheet_state === 'saving' || is_reordering) return
    reorder_toast.clear()
    set_sheet_state('closed')
    set_editing_method(null)
    set_chosen_ledger_id(next_ledger_id)
  }

  function open_add_sheet() {
    set_editing_method(null)
    set_method_name('')
    set_method_type('')
    set_icon_key(null)
    set_form_error('')
    set_sheet_state('create')
  }

  function open_edit_sheet(method: ManagedPaymentMethod) {
    set_editing_method(method)
    set_method_name(method.method_name)
    set_method_type(method.method_type)
    set_icon_key(method.icon_key)
    set_form_error('')
    set_sheet_state('edit')
  }

  function close_sheet() {
    if (sheet_state === 'saving' || sheet_state === 'closed') return
    sheet.request_close()
  }

  function choose_method_type(next_type: PaymentMethodType) {
    set_method_type(next_type)
  }

  /** 입력/달력에서 오래된 결제수단 이름·활성 상태를 다시 조회하게 합니다. */
  async function refresh_methods() {
    await Promise.all([
      query_client.invalidateQueries({ queryKey: ['payment-management', 'methods', session?.user.id, ledger_id] }),
      query_client.invalidateQueries({ queryKey: ['expense-entry', 'options', session?.user.id, ledger_id] }),
      query_client.invalidateQueries({ queryKey: ['calendar', 'monthly-expenses', session?.user.id] }),
    ])
  }

  const is_fallback_method = editing_method !== null
    && editing_method.method_name === get_fallback_payment_name(editing_method.method_type)

  async function save_method() {
    if (!ledger_id || is_fallback_method || (sheet_state !== 'create' && sheet_state !== 'edit')) return
    const name = method_name.trim()
    if (!name || name.length > 30) {
      set_form_error('결제수단 이름을 1~30자로 입력해주세요.')
      return
    }
    if (!method_type) {
      set_form_error('카드 또는 현금을 선택해주세요.')
      return
    }
    if (name === get_fallback_payment_name(method_type)) {
      set_form_error('이 이름은 원장 보존용 기본 결제수단에 사용됩니다.')
      return
    }
    const duplicate = methods.some((method) => method.is_active && method.payment_method_id !== editing_method?.payment_method_id && method.method_type === method_type && method.method_name.trim() === name)
    if (duplicate) {
      set_form_error('같은 유형에 이미 사용 중인 이름입니다.')
      return
    }
    // 유형은 과거 거래가 참조하는 같은 행에 저장되어 있으므로 이동 영향을 확인합니다.
    if (editing_method && editing_method.method_type !== method_type) {
      if (!window.confirm('유형을 변경하면 기존 지출의 결제수단 분류와 필터도 변경됩니다. 계속할까요?')) return
    }
    const previous_state = sheet_state
    set_sheet_state('saving')
    set_form_error('')
    try {
      if (editing_method) {
        const input: Parameters<typeof update_payment_method>[0] = { ledger_id, payment_method_id: editing_method.payment_method_id, method_name: name, method_type, expected_is_active: editing_method.is_active }
        const next_icon_key = method_type === 'CARD' ? icon_key : null
        // 이름만 변경할 때는 DB의 기존 아이콘 값에 손대지 않습니다.
        if (next_icon_key !== editing_method.icon_key && (method_type === 'CARD' || editing_method.method_type !== method_type)) {
          input.icon_key = next_icon_key
        }
        await update_payment_method(input)
      } else {
        const sort_order = Math.max(-1, ...methods.filter((method) => method.method_type === method_type).map((method) => method.sort_order)) + 1
        await create_payment_method({ ledger_id, method_name: name, method_type, icon_key: method_type === 'CARD' ? icon_key : null, sort_order })
      }
      await refresh_methods()
      sheet.request_close()
    } catch (error) {
      set_form_error(error instanceof Error ? error.message : '결제수단을 저장하지 못했습니다.')
      set_sheet_state(previous_state)
    }
  }

  async function reorder_methods(type: PaymentMethodType, siblings: ManagedPaymentMethod[], from: number, to: number) {
    if (!ledger_id || is_reordering || sheet_state !== 'closed' || from === to || from < 0 || to < 0 || to >= siblings.length) return
    const expected_ids = siblings.map(method => method.payment_method_id)
    const ordered_ids = [...expected_ids]
    const [moved] = ordered_ids.splice(from, 1)
    ordered_ids.splice(to, 0, moved)

    reorder_toast.clear()
    set_is_reordering(true)
    try {
      await save_payment_method_order(ledger_id, type, expected_ids, ordered_ids)
      await refresh_methods()
    } catch (error) {
      reorder_toast.show(error instanceof Error ? error.message : '결제수단 순서를 저장하지 못했습니다.')
      await methods_query.refetch()
    } finally {
      set_is_reordering(false)
    }
  }

  async function remove_method() {
    if (!ledger_id || !editing_method || is_fallback_method || sheet_state !== 'edit') return
    const fallback_name = get_fallback_payment_name(editing_method.method_type)
    const message = `${editing_method.method_name} 결제수단을 삭제할까요?\n연결된 지출 내역은 같은 가계부의 ‘${fallback_name}’으로 이동합니다.`
    if (!window.confirm(message)) return
    set_sheet_state('saving')
    set_form_error('')
    try {
      await delete_payment_method(ledger_id, editing_method.payment_method_id)
      await Promise.all([
        refresh_methods(),
        query_client.invalidateQueries({ queryKey: ['calendar', 'filter-options', session?.user.id] }),
        query_client.invalidateQueries({ queryKey: ['expense-entry', 'record', session?.user.id] }),
      ])
      sheet.request_close()
    } catch (error) {
      set_form_error(error instanceof Error ? error.message : '결제수단을 삭제하지 못했습니다.')
      set_sheet_state('edit')
    }
  }

  async function retry() {
    if (ledger_query.isError) await ledger_query.refetch()
    else await methods_query.refetch()
  }

  const ordered_card_icons = get_ordered_card_icons(method_name)

  return { data_state, ledgers, ledger_id, nickname: ledger_query.data?.profile.nickname ?? null, methods, sheet_state, sheet_phase: sheet.phase, sheet_title, save_label, editing_method, method_name, method_type, icon_key, ordered_card_icons, set_icon_key, form_error, set_method_name, choose_method_type, choose_ledger, open_add_sheet, open_edit_sheet, close_sheet, save_method, remove_method, is_fallback_method, retry, is_reordering, reorder_toast, reorder_methods }
}
