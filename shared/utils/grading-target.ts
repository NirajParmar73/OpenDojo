type Rank = { id: number, systemId: number, order: number, system?: { programId?: number | null } }
type Student = { programId?: number | null, currentBeltRank?: { systemId: number, order: number } | null }

export function isValidGradingTarget(student: Student, rank: Rank) {
  if (student.currentBeltRank) return rank.systemId === student.currentBeltRank.systemId && rank.order > student.currentBeltRank.order
  return !student.programId || !rank.system?.programId || student.programId === rank.system.programId
}
