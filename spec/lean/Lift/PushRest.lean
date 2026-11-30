/-!
# The planner's "push the rest of the day" (`shift_day`)

`pushRest` in `convex/planner/engine.ts`, line for line: `shift_day` and `extend_block`
(`convex/core/planner.ts`) call it with the day's blocks, the cutoff `from` and `delta`, both
snapped to five minutes. Minutes are integers here, as snapped minutes are in the code.
`spec/lean/agree.test.ts` runs this model and the TypeScript on the same generated days.
-/
namespace Lift

inductive Status where
  | planned
  | done
  | skipped
  deriving DecidableEq, Repr

/-- The fields `pushRest` reads or writes; `key` stands for the rest. -/
structure Block where
  key : Nat
  start : Int
  stop : Int
  status : Status
  fixed : Bool
  deriving DecidableEq, Repr

/-- `PUSH_LIMIT`: the latest a pushed block may end (23:30). -/
def pushLimit : Int := 23 * 60 + 30

/-- `byStart` as the `≤` of a stable sort (`Array.prototype.sort` is stable, as `mergeSort` is). -/
def byStart (a b : Block) : Bool :=
  decide (a.start < b.start) || (decide (a.start = b.start) && decide (a.stop ≤ b.stop))

/-- `moving`'s filter: planned, not fixed, starting at or after `from`. -/
def moves (from_ : Int) (b : Block) : Bool :=
  b.status == .planned && !b.fixed && decide (from_ ≤ b.start)

/-- `anchors`' filter: not moving, not skipped. -/
def isAnchor (from_ : Int) (b : Block) : Bool :=
  !moves from_ b && b.status != .skipped

def isSkipped (b : Block) : Bool := b.status == .skipped

/-- `anchors.find`'s test: `a` overlaps `[start, start + length)`. -/
def hits (start length : Int) (a : Block) : Bool :=
  decide (a.start < start + length) && decide (start < a.stop)

def maxStop : List Block → Int
  | [] => 0
  | a :: l => max a.stop (maxStop l)

theorem le_maxStop {a : Block} : ∀ {l : List Block}, a ∈ l → a.stop ≤ maxStop l
  | [], h => nomatch h
  | b :: l, h => by
    simp only [maxStop]
    cases h with
    | head => omega
    | tail _ h => have := le_maxStop h; omega

/-- The inner `for (;;)`: hop past the first anchor in the way, or shorten to end where it starts
when at least `min(30, length)` minutes remain. Returns `(start, length)`. -/
def fit (anchors : List Block) (start length : Int) : Int × Int :=
  match _h : anchors.find? (hits start length) with
  | none => (start, length)
  | some hit =>
    if min 30 length ≤ hit.start - start then (start, hit.start - start)
    else fit anchors hit.stop length
termination_by (maxStop anchors - start).toNat
decreasing_by
  have h1 := List.find?_some _h
  have h2 := le_maxStop (List.mem_of_find?_eq_some _h)
  simp only [hits, Bool.and_eq_true, decide_eq_true_eq] at h1
  omega

/-- What the outer `for` carries: `placed`, `overflow` and `cursor`. -/
structure Acc where
  placed : List Block
  overflow : List Block
  cursor : Int

/-- One turn of the outer `for (const b of moving)`. -/
def step (anchors : List Block) (delta : Int) (acc : Acc) (b : Block) : Acc :=
  let r := fit anchors (max (b.start + delta) acc.cursor) (b.stop - b.start)
  if r.1 + r.2 > pushLimit then { acc with overflow := acc.overflow ++ [b] }
  else
    { placed := acc.placed ++ [{ b with start := r.1, stop := r.1 + r.2 }]
      overflow := acc.overflow
      cursor := r.1 + r.2 }

/-- `pushRest`'s named parts. -/
structure Plan where
  sorted : List Block
  moving : List Block
  anchors : List Block
  done : Acc

def plan (blocks : List Block) (from_ delta : Int) : Plan :=
  let sorted := blocks.mergeSort byStart
  let moving := sorted.filter (moves from_)
  let anchors := sorted.filter (isAnchor from_)
  { sorted, moving, anchors, done := moving.foldl (step anchors delta) ⟨[], [], from_⟩ }

/-- `pushRest(blocks, from, delta)`: `(blocks, overflow)`. -/
def pushRest (blocks : List Block) (from_ delta : Int) : List Block × List Block :=
  let p := plan blocks from_ delta
  ((p.anchors ++ p.done.placed ++ p.sorted.filter isSkipped).mergeSort byStart, p.done.overflow)

end Lift
