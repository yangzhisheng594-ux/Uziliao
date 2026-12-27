import { describe, expect, it } from 'vitest'
import { forAll, intBetween } from './propertyTestUtils'
import { swipeEnd, swipeMove, swipeStart, type SwipePoint, type SwipeState } from './timetableSwipe'

const p = (id: number, x: number, y = 0): SwipePoint => ({ id, x, y })

describe('课表多指滑动状态机：第二根手指按住只冻结，不重置、不弹走', () => {
  it('单指拖动后第二根手指按下：dx/dy 原样冻结，不被清零', () => {
    forAll(
      1028001,
      400,
      rng => {
        const startX = intBetween(rng, -500, 500)
        const drag = intBetween(rng, -300, 300)
        const secondX = intBetween(rng, -500, 500)
        return { startX, drag, secondX }
      },
      ({ startX, drag, secondX }) => {
        const s0 = swipeStart([p(1, startX)], null) as SwipeState
        const moved = swipeMove(s0, [p(1, startX + drag)])
        const before = moved.state
        const frozen = swipeStart([p(1, startX + drag), p(2, secondX)], before) as SwipeState
        expect(frozen.frozen).toBe(true)
        expect(frozen.dx).toBe(before.dx)
        expect(frozen.dy).toBe(before.dy)
      },
    )
  })

  it('多指按住期间怎么动都不改变 dx（画面定住）', () => {
    forAll(
      1028002,
      400,
      rng => {
        const x1 = intBetween(rng, -400, 400)
        const x2 = intBetween(rng, -400, 400)
        const moves = Array.from({ length: intBetween(rng, 1, 6) }, () => ({
          a: intBetween(rng, -400, 400),
          b: intBetween(rng, -400, 400),
          y: intBetween(rng, -50, 50),
        }))
        return { x1, x2, moves }
      },
      ({ x1, x2, moves }) => {
        let state = swipeStart([p(1, 0)], null) as SwipeState
        state = swipeMove(state, [p(1, x1)]).state
        state = swipeStart([p(1, x1), p(2, x2)], state) as SwipeState
        const frozenDx = state.dx
        const frozenDy = state.dy
        for (const move of moves) {
          const res = swipeMove(state, [p(1, move.a, move.y), p(2, move.b, move.y)])
          expect(res.moved).toBe(false)
          expect(res.state.frozen).toBe(true)
          expect(res.state.dx).toBe(frozenDx)
          expect(res.state.dy).toBe(frozenDy)
          state = res.state
        }
      },
    )
  })

  it('第二根手指抬起后从冻结位置继续：位移连续，不跳回 0', () => {
    forAll(
      1028003,
      400,
      rng => {
        const x1 = intBetween(rng, -200, 200)
        const x1b = x1 + intBetween(rng, -200, 200)
        const x2 = intBetween(rng, -300, 300)
        const k = intBetween(rng, -120, 120)
        return { x1, x1b, x2, k }
      },
      ({ x1, x1b, x2, k }) => {
        let state = swipeStart([p(1, 100)], null) as SwipeState
        state = swipeMove(state, [p(1, 100 + x1)]).state
        state = swipeStart([p(1, 100 + x1), p(2, x2)], state) as SwipeState
        state = swipeMove(state, [p(1, 100 + x1b), p(2, x2 + 77)]).state
        const frozenDx = state.dx
        // 抬起第二根手指
        const end = swipeEnd(state, [p(1, 100 + x1b)])
        expect(end.finished).toBe(false)
        expect(end.dx).toBe(frozenDx)
        state = end.state as SwipeState
        expect(state.frozen).toBe(false)
        const moved = swipeMove(state, [p(1, 100 + x1b + k)])
        expect(moved.moved).toBe(true)
        expect(moved.state.dx).toBe(frozenDx + k)
      },
    )
  })

  it('主手指抬起、另一根还按着：不结算，跟手权交接后位移仍连续', () => {
    forAll(
      1028004,
      400,
      rng => {
        const drag = intBetween(rng, -250, 250)
        const holdX = intBetween(rng, -300, 300)
        const k = intBetween(rng, -120, 120)
        return { drag, holdX, k }
      },
      ({ drag, holdX, k }) => {
        let state = swipeStart([p(1, 0)], null) as SwipeState
        state = swipeMove(state, [p(1, drag)]).state
        state = swipeStart([p(1, drag), p(2, holdX)], state) as SwipeState
        const frozenDx = state.dx
        const handover = swipeEnd(state, [p(2, holdX)])
        expect(handover.finished).toBe(false)
        expect(handover.dx).toBe(frozenDx)
        const next = handover.state as SwipeState
        expect(next.primaryId).toBe(2)
        const moved = swipeMove(next, [p(2, holdX + k)])
        expect(moved.state.dx).toBe(frozenDx + k)
      },
    )
  })

  it('所有手指都抬起才结算，结算位移等于冻结时的位移', () => {
    forAll(
      1028005,
      300,
      rng => {
        const drag = intBetween(rng, -250, 250)
        const end = swipeEnd(
          (() => {
            let s = swipeStart([p(1, 0)], null) as SwipeState
            s = swipeMove(s, [p(1, drag)]).state
            s = swipeStart([p(1, drag), p(2, 10)], s) as SwipeState
            return s
          })(),
          [],
        )
        return { drag, end }
      },
      ({ drag, end }) => {
        expect(end.finished).toBe(true)
        expect(end.state).toBeNull()
        expect(end.dx).toBe(drag)
      },
    )
  })
})