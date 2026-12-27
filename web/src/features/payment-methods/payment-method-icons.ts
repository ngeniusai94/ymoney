import { payment_issuers } from './payment-issuer'
import type { PaymentIssuerCode } from './payment-issuer'
import hyundai_card from './assets/hyundai-card.svg'
import samsung_card from './assets/samsung-card.svg'
import shinhan_card from './assets/shinhan-card.svg'
import kb_card from './assets/kb-card.svg'
import woori_card from './assets/woori-card.svg'
import lotte_card from './assets/lotte-card.svg'
import hana_card from './assets/hana-card.svg'
import nh_card from './assets/nh-card.svg'
import kakao_card from './assets/kakao-card.svg'
import toss_card from './assets/toss-card.svg'
import bc_card from './assets/bc-card.svg'

/** 배열 순서가 기본 표시 순서입니다. 키워드는 결제수단 이름의 일부와 비교합니다. */
export const card_icons = [
  { key: 'hyundai', issuer_code: '367', label: '현대카드', src: hyundai_card, keywords: ['현대', 'hyundae', 'hyundai'] },
  { key: 'samsung', issuer_code: '365', label: '삼성카드', src: samsung_card, keywords: ['삼성', 'samsung'] },
  { key: 'shinhan', issuer_code: '366', label: '신한카드', src: shinhan_card, keywords: ['신한', 'shinhan'] },
  { key: 'kb', issuer_code: '381', label: 'KB국민카드', src: kb_card, keywords: ['국민', 'kb', 'koomin'] },
  { key: 'woori', issuer_code: '041', label: '우리카드', src: woori_card, keywords: ['우리카드', '우리 카드', '우리(', 'woori', '위비'] },
  { key: 'lotte', issuer_code: '368', label: '롯데카드', src: lotte_card, keywords: ['롯데', 'lotte'] },
  { key: 'hana', issuer_code: '374', label: '하나카드', src: hana_card, keywords: ['하나카드', '하나 카드', '하나(', 'hana'] },
  { key: 'nh', issuer_code: '371', label: 'NH농협카드', src: nh_card, keywords: ['농협', 'nh'] },
  { key: 'kakao', issuer_code: '090', label: '카카오뱅크카드', src: kakao_card, keywords: ['카카오뱅크', '카카오 뱅크', 'kakaobank'] },
  { key: 'toss', issuer_code: '092', label: '토스뱅크', src: toss_card, keywords: ['토스뱅크', '토스 뱅크', 'tossbank'] },
  { key: 'bc', issuer_code: '361', label: 'BC카드', src: bc_card, keywords: ['비씨', 'bc카드', 'bc 카드'] },
]

type CardIconOption = {
  issuer_code: PaymentIssuerCode
  key: string | null
  label: string
  src: string | null
  keywords: readonly string[]
}

// 공식 카드사에 전용 이미지가 없으면 동일한 기본 카드 그림을 사용합니다.
const card_icon_options: CardIconOption[] = payment_issuers.map(issuer => {
  const icon = card_icons.find(item => item.issuer_code === issuer.code)
  return {
    issuer_code: issuer.code,
    key: icon?.key ?? null,
    label: issuer.name,
    src: icon?.src ?? null,
    keywords: icon?.keywords ?? [issuer.name],
  }
})

export function get_ordered_card_icons(method_name: string) {
  const name = method_name.toLowerCase()
  const recommended: CardIconOption[] = []
  const remaining: CardIconOption[] = []
  const other = card_icon_options.find(option => option.issuer_code === '999')

  for (const option of card_icon_options) {
    // 신원이 확인되지 않은 카드는 사용자가 기타를 직접 선택해야 합니다.
    if (option === other) continue
    const matches = option.keywords.some(keyword => name.includes(keyword.toLowerCase()))
    if (matches) recommended.push(option)
    else remaining.push(option)
  }

  const ordered = [...recommended, ...remaining]
  if (other && recommended.length > 0) ordered.push(other)
  else if (other) ordered.unshift(other)
  return { ordered, recommended: recommended[0] ?? null }
}
