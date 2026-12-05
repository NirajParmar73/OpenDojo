export type CurrencyCode = string

export type PaymentMethod = 'cash' | 'bank_transfer' | 'card' | 'other'
export const feeCategories = ['tuition', 'admission', 'membership', 'grading_exam', 'camp', 'tournament', 'seminar', 'transport', 'accommodation', 'uniform', 'equipment', 'miscellaneous'] as const
export type AdditionalFeeType = typeof feeCategories[number]
export const feeCategoryOptions = feeCategories.map(value => ({ value, label: ({ tuition: 'Tuition', admission: 'Admission', membership: 'Membership', grading_exam: 'Grading exam', camp: 'Camp / event', tournament: 'Tournament', seminar: 'Seminar', transport: 'Transport', accommodation: 'Accommodation', uniform: 'Uniform', equipment: 'Equipment', miscellaneous: 'Other / custom fee' })[value] }))

export type CollectionAllocation = { label: string, amount: number, chargeId?: number, paymentId?: number, eventId?: number, bookingId?: number, ledgerId?: number, gradingAttemptId?: number }

export interface PaymentFeeItem {
  type: AdditionalFeeType
  label: string
  amount: number
  chargeId?: number
  gradingAttemptId?: number
}

export interface PaymentBreakdown {
  tuitionAmount: number
  feeItems: PaymentFeeItem[]
  totalAmount: number
}
