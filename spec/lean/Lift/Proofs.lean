import Lift.PushRest

/-!
# What `pushRest` does, proved for every day

For any blocks, cutoff `from` and `delta` (blocks may not run backwards: `start ≤ end`, as
`validRange` keeps them):

* `kept_unchanged`: a block that does not move (before the cutoff, fixed, done or skipped) is
  returned exactly as it was.
* `nothing_lost`: every block comes back once, kept or in the overflow; the overflow only holds
  blocks that were to move.
* `moved_spec`: a moved block is its old self at a new time: no earlier than `from` and its old
  start plus `delta`, no longer than before and at least `min(30, length)` long, ending by 23:30.
* `moved_in_order`, `moved_apart`: moved blocks keep their order and do not overlap each other.
* `moved_clear_of_anchors`: a moved block overlaps no block that stays (fixed, done, earlier).
* `shift_exact`: on a day whose blocks do not overlap, with nothing staying past the cutoff and room
  before 23:30, every block after the cutoff moves by exactly `delta`.
-/
namespace Lift

/-! ## The inner loop -/

theorem fit_start_le (A : List Block) (s l : Int) : s ≤ (fit A s l).1 := by
  fun_induction fit A s l with
  | case1 s h => simp
  | case2 s hit h hroom => simp
  | case3 s hit h hroom ih =>
    have h1 := List.find?_some h
    simp only [hits, Bool.and_eq_true, decide_eq_true_eq] at h1
    omega

theorem fit_length (A : List Block) (s l : Int) :
    min 30 l ≤ (fit A s l).2 ∧ (fit A s l).2 ≤ l := by
  fun_induction fit A s l with
  | case1 s h => simp; omega
  | case2 s hit h hroom =>
    have h1 := List.find?_some h
    simp only [hits, Bool.and_eq_true, decide_eq_true_eq] at h1
    simp only
    omega
  | case3 s hit h hroom ih => exact ih

/-- Anchors in `byStart` order, as `sorted.filter` leaves them. -/
def ByStart (A : List Block) : Prop := A.Pairwise (fun x y => x.start ≤ y.start)

theorem fit_clear {A : List Block} (hA : ByStart A) (s l : Int) :
    ∀ a ∈ A, hits (fit A s l).1 (fit A s l).2 a = false := by
  fun_induction fit A s l with
  | case1 s h =>
    intro a ha
    have := (List.find?_eq_none.mp h) a ha
    simpa using this
  | case2 s hit h hroom =>
    intro a ha
    obtain ⟨hhit, pre, post, rfl, hpre⟩ := List.find?_eq_some_iff_append.mp h
    simp only [hits, Bool.and_eq_true, decide_eq_true_eq] at hhit
    simp only [hits, Bool.and_eq_false_iff, decide_eq_false_iff_not]
    by_cases h1 : a.start < hit.start
    · refine Or.inr fun h2 => ?_
      have hal : hits s l a = true := by
        simp only [hits, Bool.and_eq_true, decide_eq_true_eq]; omega
      rcases List.mem_append.mp ha with hin | hin
      · have := hpre a hin; simp [hal] at this
      · rcases List.mem_cons.mp hin with rfl | hin
        · omega
        · unfold ByStart at hA
          rw [List.pairwise_append, List.pairwise_cons] at hA
          have := hA.2.1.1 a hin
          omega
    · exact Or.inl (by omega)
  | case3 s hit h hroom ih => exact ih

/-! ## The outer loop -/

/-- `p` is `b` moved by `step`: the same block at a new time. -/
structure Moved (A : List Block) (from_ delta : Int) (b p : Block) : Prop where
  same : p = { b with start := p.start, stop := p.stop }
  late : b.start + delta ≤ p.start
  after : from_ ≤ p.start
  short : min 30 (b.stop - b.start) ≤ p.stop - p.start
  notLonger : p.stop - p.start ≤ b.stop - b.start
  guard : p.stop ≤ pushLimit
  clear : ∀ a ∈ A, hits p.start (p.stop - p.start) a = false

/-- What holds of `placed`, `overflow` and `cursor` after the loop has seen `seen`. -/
structure Inv (A : List Block) (from_ delta : Int) (seen : List Block) (acc : Acc) : Prop where
  moved : ∀ p ∈ acc.placed, ∃ b ∈ seen, Moved A from_ delta b p
  apart : acc.placed.Pairwise (fun p q => p.stop ≤ q.start)
  behind : ∀ p ∈ acc.placed, p.stop ≤ acc.cursor
  cursor : from_ ≤ acc.cursor
  over : acc.overflow.Sublist seen
  keys : (acc.placed.map Block.key ++ acc.overflow.map Block.key).Perm (seen.map Block.key)
  order : (acc.placed.map Block.key).Sublist (seen.map Block.key)

theorem inv_start (A : List Block) (from_ delta : Int) : Inv A from_ delta [] ⟨[], [], from_⟩ where
  moved := by simp
  apart := by simp
  behind := by simp
  cursor := by simp
  over := by simp
  keys := by simp
  order := by simp

theorem inv_step {A : List Block} (hA : ByStart A) {from_ delta : Int} {seen : List Block}
    {acc : Acc} {b : Block} (hb : b.start ≤ b.stop) (h : Inv A from_ delta seen acc) :
    Inv A from_ delta (seen ++ [b]) (step A delta acc b) := by
  have hs := fit_start_le A (max (b.start + delta) acc.cursor) (b.stop - b.start)
  have hl := fit_length A (max (b.start + delta) acc.cursor) (b.stop - b.start)
  have hc := fit_clear hA (max (b.start + delta) acc.cursor) (b.stop - b.start)
  have hcur := h.cursor
  unfold step
  simp only
  generalize fit A (max (b.start + delta) acc.cursor) (b.stop - b.start) = r at hs hl hc ⊢
  split
  · exact {
      moved := fun p hp => (h.moved p hp).imp fun b' ⟨hb', hm⟩ => ⟨List.mem_append_left _ hb', hm⟩
      apart := h.apart
      behind := h.behind
      cursor := h.cursor
      over := h.over.append (List.Sublist.refl [b])
      keys := by
        simp only [List.map_append, List.map_cons, List.map_nil, ← List.append_assoc]
        exact h.keys.append_right _
      order := by
        simp only [List.map_append]
        exact h.order.trans (List.sublist_append_left _ _) }
  · rename_i hguard
    exact {
      moved := by
        intro p hp
        rcases List.mem_append.mp hp with hp | hp
        · exact (h.moved p hp).imp fun b' ⟨hb', hm⟩ => ⟨List.mem_append_left _ hb', hm⟩
        · simp only [List.mem_singleton] at hp
          subst hp
          refine ⟨b, List.mem_append_right _ (List.mem_singleton_self b), ?_⟩
          exact {
            same := rfl
            late := by simp only; omega
            after := by simp only; omega
            short := by simp only; omega
            notLonger := by simp only; omega
            guard := by simp only; omega
            clear := by
              intro a ha
              have : r.fst + r.snd - r.fst = r.snd := by omega
              rw [this]
              exact hc a ha }
      apart := by
        rw [List.pairwise_append]
        refine ⟨h.apart, List.pairwise_singleton _ _, ?_⟩
        intro x hx y hy
        simp only [List.mem_singleton] at hy
        subst hy
        have := h.behind x hx
        simp only
        omega
      behind := by
        intro p hp
        rcases List.mem_append.mp hp with hp | hp
        · have := h.behind p hp
          simp only
          omega
        · simp only [List.mem_singleton] at hp
          subst hp
          simp
      cursor := by simp only; omega
      over := h.over.trans (List.sublist_append_left _ _)
      keys := by
        simp only [List.map_append, List.map_cons, List.map_nil, List.append_assoc]
        exact (List.perm_append_comm.append_left _).trans
          (by rw [← List.append_assoc]; exact h.keys.append_right _)
      order := by
        simp only [List.map_append, List.map_cons, List.map_nil]
        exact h.order.append (List.Sublist.refl _) }

theorem inv_fold {A : List Block} (hA : ByStart A) {from_ delta : Int} :
    ∀ (bs seen : List Block) (acc : Acc), (∀ b ∈ bs, b.start ≤ b.stop) →
      Inv A from_ delta seen acc → Inv A from_ delta (seen ++ bs) (bs.foldl (step A delta) acc)
  | [], seen, acc, _, h => by simpa using h
  | b :: bs, seen, acc, hbs, h => by
    have := inv_fold hA bs (seen ++ [b]) (step A delta acc b)
      (fun x hx => hbs x (List.mem_cons_of_mem _ hx))
      (inv_step hA (hbs b List.mem_cons_self) h)
    simpa using this

/-! ## The sort and the filters -/

theorem byStart_trans (a b c : Block) : byStart a b = true → byStart b c = true → byStart a c = true := by
  simp only [byStart, Bool.or_eq_true, Bool.and_eq_true, decide_eq_true_eq]
  omega

theorem byStart_total (a b : Block) : (byStart a b || byStart b a) = true := by
  simp only [byStart, Bool.or_eq_true, Bool.and_eq_true, decide_eq_true_eq]
  omega

theorem sorted_byStart (blocks : List Block) :
    (blocks.mergeSort byStart).Pairwise (fun x y => byStart x y = true) :=
  List.pairwise_mergeSort byStart_trans byStart_total blocks

theorem sorted_start (blocks : List Block) : ByStart (blocks.mergeSort byStart) :=
  (sorted_byStart blocks).imp fun {x y} h => by
    simp only [byStart, Bool.or_eq_true, Bool.and_eq_true, decide_eq_true_eq] at h
    omega

theorem anchors_byStart (blocks : List Block) (from_ delta : Int) :
    ByStart (plan blocks from_ delta).anchors :=
  (sorted_start blocks).filter _

theorem mem_moving {blocks : List Block} {from_ delta : Int} {b : Block} :
    b ∈ (plan blocks from_ delta).moving ↔ b ∈ blocks ∧ moves from_ b = true := by
  simp [plan, List.mem_filter, List.mem_mergeSort]

theorem mem_anchors {blocks : List Block} {from_ delta : Int} {a : Block} :
    a ∈ (plan blocks from_ delta).anchors ↔ a ∈ blocks ∧ isAnchor from_ a = true := by
  simp [plan, List.mem_filter, List.mem_mergeSort]

/-- Each block is exactly one of: moving, anchor, skipped. -/
theorem partition (from_ : Int) :
    ∀ l : List Block,
      (l.filter (moves from_)).length + (l.filter (isAnchor from_)).length + (l.filter isSkipped).length
        = l.length
  | [] => rfl
  | b :: l => by
    have ih := partition from_ l
    simp only [List.filter_cons, List.length_cons]
    cases hs : b.status <;> cases hf : b.fixed <;>
      by_cases hle : from_ ≤ b.start <;>
      simp [moves, isAnchor, isSkipped, hs, hf, hle] <;> omega

theorem plan_inv (blocks : List Block) (from_ delta : Int) (wf : ∀ b ∈ blocks, b.start ≤ b.stop) :
    Inv (plan blocks from_ delta).anchors from_ delta (plan blocks from_ delta).moving
      (plan blocks from_ delta).done := by
  have := inv_fold (anchors_byStart blocks from_ delta) (from_ := from_) (delta := delta)
    (plan blocks from_ delta).moving [] ⟨[], [], from_⟩
    (fun b hb => wf b (mem_moving.mp hb).1) (inv_start _ _ _)
  simpa [plan] using this

/-! ## What `pushRest` does -/

variable (blocks : List Block) (from_ delta : Int)

/-- A block that does not move (before the cutoff, fixed, done or skipped) comes back as it was. -/
theorem kept_unchanged : ∀ b ∈ blocks, moves from_ b = false → b ∈ (pushRest blocks from_ delta).1 := by
  intro b hb hm
  simp only [pushRest, List.mem_mergeSort, List.mem_append]
  by_cases hs : b.status = .skipped
  · exact Or.inr (List.mem_filter.mpr ⟨List.mem_mergeSort.mpr hb, by simp [isSkipped, hs]⟩)
  · exact Or.inl (Or.inl (mem_anchors.mpr ⟨hb, by simp [isAnchor, hm, hs]⟩))

/-- In particular everything before the cutoff. -/
theorem before_cutoff_unchanged : ∀ b ∈ blocks, b.start < from_ → b ∈ (pushRest blocks from_ delta).1 :=
  fun b hb hlt => kept_unchanged blocks from_ delta b hb (by simp [moves]; omega)

/-- Every block comes back once: kept, or in the overflow. -/
theorem nothing_lost (wf : ∀ b ∈ blocks, b.start ≤ b.stop) :
    (pushRest blocks from_ delta).1.length + (pushRest blocks from_ delta).2.length = blocks.length := by
  have h := plan_inv blocks from_ delta wf
  have hk := h.keys.length_eq
  simp only [List.length_append, List.length_map] at hk
  have hp := partition from_ (blocks.mergeSort byStart)
  simp only [List.length_mergeSort] at hp
  simp only [pushRest, List.length_mergeSort, List.length_append]
  simp only [plan] at hk ⊢
  omega

/-- The overflow holds only blocks that were to move. -/
theorem overflow_moves (wf : ∀ b ∈ blocks, b.start ≤ b.stop) :
    ∀ b ∈ (pushRest blocks from_ delta).2, b ∈ blocks ∧ moves from_ b = true := by
  intro b hb
  exact mem_moving.mp ((plan_inv blocks from_ delta wf).over.subset hb)

/-- The moved blocks are among the blocks returned. -/
theorem moved_returned : ∀ p ∈ (plan blocks from_ delta).done.placed, p ∈ (pushRest blocks from_ delta).1 := by
  intro p hp
  simp only [pushRest, List.mem_mergeSort, List.mem_append]
  exact Or.inl (Or.inr hp)

/-- A moved block is its old self at a new time: no earlier than `from` and its old start plus
`delta`, no longer than before and at least `min(30, length)` long, ending by 23:30. -/
theorem moved_spec (wf : ∀ b ∈ blocks, b.start ≤ b.stop) :
    ∀ p ∈ (plan blocks from_ delta).done.placed, ∃ b ∈ blocks, moves from_ b = true ∧
      p = { b with start := p.start, stop := p.stop } ∧
      b.start + delta ≤ p.start ∧ from_ ≤ p.start ∧
      min 30 (b.stop - b.start) ≤ p.stop - p.start ∧ p.stop - p.start ≤ b.stop - b.start ∧
      p.stop ≤ pushLimit := by
  intro p hp
  obtain ⟨b, hb, m⟩ := (plan_inv blocks from_ delta wf).moved p hp
  exact ⟨b, (mem_moving.mp hb).1, (mem_moving.mp hb).2, m.same, m.late, m.after, m.short,
    m.notLonger, m.guard⟩

/-- A moved block overlaps no block that stays. -/
theorem moved_clear_of_anchors (wf : ∀ b ∈ blocks, b.start ≤ b.stop) :
    ∀ p ∈ (plan blocks from_ delta).done.placed, ∀ a ∈ blocks, isAnchor from_ a = true →
      ¬(a.start < p.stop ∧ p.start < a.stop) := by
  intro p hp a ha hanchor
  obtain ⟨b, _, m⟩ := (plan_inv blocks from_ delta wf).moved p hp
  have := m.clear a (mem_anchors.mpr ⟨ha, hanchor⟩)
  simp only [hits, Bool.and_eq_false_iff, decide_eq_false_iff_not] at this
  omega

/-- Moved blocks keep their order (the order of `byStart`). -/
theorem moved_in_order (wf : ∀ b ∈ blocks, b.start ≤ b.stop) :
    ((plan blocks from_ delta).done.placed.map Block.key).Sublist
      ((plan blocks from_ delta).moving.map Block.key) :=
  (plan_inv blocks from_ delta wf).order

/-- Each moved block ends before the next one starts. -/
theorem moved_apart (wf : ∀ b ∈ blocks, b.start ≤ b.stop) :
    (plan blocks from_ delta).done.placed.Pairwise (fun p q => p.stop ≤ q.start) :=
  (plan_inv blocks from_ delta wf).apart

/-! ## Exactly `delta` when nothing is in the way -/

def shift (delta : Int) (b : Block) : Block := { b with start := b.start + delta, stop := b.stop + delta }

theorem fit_free {A : List Block} {s l : Int} (h : ∀ a ∈ A, hits s l a = false) : fit A s l = (s, l) := by
  fun_induction fit A s l with
  | case1 s _ => rfl
  | case2 s hit hfind _ => have := h hit (List.mem_of_find?_eq_some hfind); simp [List.find?_some hfind] at this
  | case3 s hit hfind _ _ => have := h hit (List.mem_of_find?_eq_some hfind); simp [List.find?_some hfind] at this

theorem fold_free {A : List Block} {delta : Int} (hdelta : 0 ≤ delta) :
    ∀ (bs : List Block) (acc : Acc),
      bs.Pairwise (fun x y => x.stop ≤ y.start) →
      (∀ b ∈ bs, b.start ≤ b.stop ∧ b.stop + delta ≤ pushLimit ∧ acc.cursor ≤ b.start + delta) →
      (∀ b ∈ bs, ∀ a ∈ A, a.stop ≤ b.start + delta ∨ b.stop + delta ≤ a.start) →
      (bs.foldl (step A delta) acc).placed = acc.placed ++ bs.map (shift delta) ∧
      (bs.foldl (step A delta) acc).overflow = acc.overflow
  | [], acc, _, _, _ => by simp
  | b :: bs, acc, hpw, hb, hclear => by
    rw [List.pairwise_cons] at hpw
    have ⟨hwf, hroom, hcur⟩ := hb b List.mem_cons_self
    have hmax : max (b.start + delta) acc.cursor = b.start + delta := by omega
    have hfit : fit A (b.start + delta) (b.stop - b.start) = (b.start + delta, b.stop - b.start) := by
      apply fit_free
      intro a ha
      have := hclear b List.mem_cons_self a ha
      simp only [hits, Bool.and_eq_false_iff, decide_eq_false_iff_not]
      omega
    have hstep : step A delta acc b =
        { placed := acc.placed ++ [shift delta b], overflow := acc.overflow, cursor := b.stop + delta } := by
      unfold step
      rw [hmax, hfit]
      have hsum : b.start + delta + (b.stop - b.start) = b.stop + delta := by omega
      simp only [hsum, gt_iff_lt, Int.not_lt.mpr hroom, ↓reduceIte, shift]
    have := fold_free hdelta bs (step A delta acc b) hpw.2
      (fun x hx => by
        have ⟨h1, h2, _⟩ := hb x (List.mem_cons_of_mem _ hx)
        have := hpw.1 x hx
        rw [hstep]
        exact ⟨h1, h2, by simp only; omega⟩)
      (fun x hx => hclear x (List.mem_cons_of_mem _ hx))
    rw [List.foldl_cons, this.1, this.2, hstep]
    simp

/-- On a day whose blocks do not overlap, where nothing that stays is in the way of a block moved by
`delta ≥ 0` and every moved block still ends by 23:30, every block after the cutoff moves by
exactly `delta`, and nothing is skipped. -/
theorem shift_exact (hdelta : 0 ≤ delta)
    (wf : ∀ b ∈ blocks, b.start < b.stop)
    (apart : blocks.Pairwise (fun x y => x.stop ≤ y.start ∨ y.stop ≤ x.start))
    (room : ∀ b ∈ blocks, moves from_ b = true → b.stop + delta ≤ pushLimit)
    (free : ∀ b ∈ blocks, moves from_ b = true → ∀ a ∈ blocks, isAnchor from_ a = true →
      a.stop ≤ b.start + delta ∨ b.stop + delta ≤ a.start) :
    (plan blocks from_ delta).done.placed = (plan blocks from_ delta).moving.map (shift delta) ∧
      (pushRest blocks from_ delta).2 = [] := by
  have hsorted : (blocks.mergeSort byStart).Pairwise (fun x y => x.stop ≤ y.start) := by
    have hd := (List.mergeSort_perm blocks byStart).symm.pairwise apart (fun h => h.symm)
    refine ((sorted_start blocks).and hd).imp_of_mem fun {x y} hx hy ⟨h1, h2⟩ => ?_
    have := wf x (List.mem_mergeSort.mp hx)
    have := wf y (List.mem_mergeSort.mp hy)
    omega
  have := fold_free (A := (plan blocks from_ delta).anchors) hdelta (plan blocks from_ delta).moving
    ⟨[], [], from_⟩ (hsorted.filter _)
    (fun b hb => by
      have ⟨hb, hm⟩ := mem_moving.mp hb
      have := wf b hb
      simp only [moves, Bool.and_eq_true, decide_eq_true_eq] at hm
      exact ⟨by omega, room b hb (by simp [moves, hm]), by simp only; omega⟩)
    (fun b hb a ha => by
      have ⟨hb, hm⟩ := mem_moving.mp hb
      have ⟨ha, han⟩ := mem_anchors.mp ha
      exact free b hb hm a ha han)
  simpa [pushRest, plan] using this

end Lift
