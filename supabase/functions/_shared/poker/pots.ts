/**
 * Splitting a hand's chips into the main pot and side pots, and paying them out.
 * All amounts are integer chips (pence in real mode).
 */

export type Contribution = {
  id: string
  /** Everything this player put in during the hand (after any uncalled bet was returned) */
  amount: number
  folded: boolean
}

export type Pot = {
  amount: number
  /** Players who can win this pot: not folded and put in at least this pot's level */
  eligible: string[]
}

/**
 * Builds the main pot and side pots.
 * Each all-in level makes a new pot. Folded players' chips go into the pots but they can't win them.
 * Neighbouring levels with the same eligible players are merged into one pot.
 */
export function buildPots(contributions: readonly Contribution[]): Pot[] {
  for (const c of contributions) {
    if (!Number.isSafeInteger(c.amount) || c.amount < 0) throw new Error(`Bad contribution for ${c.id}: ${c.amount}`)
  }
  const levels = [...new Set(contributions.map((c) => c.amount).filter((a) => a > 0))].sort((a, b) => a - b)

  const pots: Pot[] = []
  let carried = 0 // chips from a level nobody live reached (shouldn't happen once uncalled bets are returned)
  let previous = 0
  for (const level of levels) {
    let amount = carried
    for (const c of contributions) amount += Math.min(c.amount, level) - Math.min(c.amount, previous)
    previous = level
    const eligible = contributions.filter((c) => !c.folded && c.amount >= level).map((c) => c.id)

    if (eligible.length === 0) {
      // Dead chips above every live player: give them to the pot below
      if (pots.length) pots[pots.length - 1].amount += amount
      else carried = amount
      continue
    }
    carried = 0
    const last = pots[pots.length - 1]
    if (last && sameMembers(last.eligible, eligible)) last.amount += amount
    else pots.push({ amount, eligible })
  }
  if (carried > 0) throw new Error('Chips with nobody able to win them')
  return pots
}

function sameMembers(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x))
}

export type PotResult = Pot & {
  winners: string[]
  /** What each winner gets from this pot */
  shares: Record<string, number>
}

/**
 * Pays out each pot to its best eligible hand(s).
 * @param scores hand score per player (higher wins); only needed for players eligible for a contested pot
 * @param oddChipOrder all player ids clockwise starting left of the button: leftover chips from a split go one each in this order
 */
export function awardPots(pots: readonly Pot[], scores: Record<string, number>, oddChipOrder: readonly string[]): PotResult[] {
  return pots.map((pot) => {
    let winners: string[]
    if (pot.eligible.length === 1) {
      winners = pot.eligible.slice()
    } else {
      for (const id of pot.eligible) if (scores[id] === undefined) throw new Error(`No hand score for ${id}`)
      const best = Math.max(...pot.eligible.map((id) => scores[id]))
      winners = pot.eligible.filter((id) => scores[id] === best)
    }
    // order winners by position so the odd chips go to the first ones left of the button
    winners.sort((a, b) => position(oddChipOrder, a) - position(oddChipOrder, b))

    const each = Math.floor(pot.amount / winners.length)
    let remainder = pot.amount - each * winners.length
    const shares: Record<string, number> = {}
    for (const w of winners) {
      shares[w] = each + (remainder > 0 ? 1 : 0)
      if (remainder > 0) remainder--
    }
    return { ...pot, winners, shares }
  })
}

function position(order: readonly string[], id: string): number {
  const i = order.indexOf(id)
  if (i < 0) throw new Error(`${id} missing from seat order`)
  return i
}
