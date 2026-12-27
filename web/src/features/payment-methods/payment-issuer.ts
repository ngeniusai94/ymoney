/** 금융결제원 금융기관 기관코드 부여현황(2026-11-09) 대표코드 */
export const payment_issuers = [
  { code: '367', name: '현대카드' },
  { code: '365', name: '삼성카드' },
  { code: '366', name: '신한카드' },
  { code: '381', name: 'KB국민카드' },
  { code: '041', name: '우리카드' },
  { code: '368', name: '롯데카드' },
  { code: '374', name: '하나카드' },
  { code: '371', name: 'NH농협카드' },
  { code: '090', name: '카카오뱅크' },
  { code: '092', name: '토스뱅크' },
  { code: '361', name: 'BC카드' },
  { code: '364', name: '광주카드' },
  { code: '369', name: '수협카드' },
  { code: '370', name: '씨티카드' },
  { code: '372', name: '전북카드' },
  { code: '373', name: '제주카드' },
  { code: '999', name: '기타 카드사' },
] as const

export type PaymentIssuerCode = (typeof payment_issuers)[number]['code']
