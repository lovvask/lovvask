import Lovvask.Calculus.Basic

/-!
# Lovvask.Calculus.Shift

Formal specification and exactness proofs for Lovvask's shift & dangling-reference detector.

For any well-formed section (distinct `LeddId`s) and valid initial reference `r`:
- `emitFaultSection` returns `some .dangling`  iff `r` becomes dangling (`none`) after `op`.
- `emitFaultSection` returns `some .shifted`   iff `r` remains in-bounds AND its destination `LeddId` changed.
- `emitFaultSection` returns `none`            iff `r` remains in-bounds AND points to the exact same `LeddId`.
-/

namespace Lovvask.Calculus

inductive FaultKind where
  | shifted
  | dangling
  deriving DecidableEq, Repr

/-- Exact structural detector on a single section `s` (matching `r.sec = s.id`). -/
def emitFaultSection (s : Section) (op : Op) (r : Ref) : Option FaultKind :=
  if s.id != r.sec || s.id != op.targetSec then
    none
  else if r.ledd.val > s.ledds.length then
    some .dangling
  else
    match op with
    | .insertLedd _ pos _ =>
        if pos.val ≤ s.ledds.length + 1 && r.ledd.val ≥ pos.val then
          some .shifted
        else
          none
    | .deleteLedd _ pos =>
        if pos.val ≤ s.ledds.length then
          if r.ledd.val == s.ledds.length then
            some .dangling
          else if r.ledd.val ≥ pos.val then
            some .shifted
          else
            none
        else
          none
    | .replaceLedd _ pos newId =>
        if r.ledd.val == pos.val then
          match sectionDest s r.ledd with
          | some oldId => if oldId == newId then none else some .shifted
          | none => some .dangling
        else
          none
    | .repealSection _ =>
        some .dangling

theorem listInsertAt_getElem?_lt (xs : List LeddId) (idx i : Nat) (x : LeddId)
    (hi : i < idx) (hlen : idx ≤ xs.length) :
    (listInsertAt xs idx x)[i]? = xs[i]? := by
  induction xs generalizing idx i with
  | nil =>
      cases idx with
      | zero => omega
      | succ k => simp at hlen
  | cons y ys ih =>
      cases idx with
      | zero => omega
      | succ k =>
          cases i with
          | zero => rfl
          | succ j =>
              simp only [listInsertAt, List.getElem?_cons_succ]
              exact ih k j (by omega) (by simp at hlen; omega)

theorem listInsertAt_getElem?_eq (xs : List LeddId) (idx : Nat) (x : LeddId)
    (hlen : idx ≤ xs.length) :
    (listInsertAt xs idx x)[idx]? = some x := by
  induction xs generalizing idx with
  | nil =>
      cases idx with
      | zero => rfl
      | succ k => simp at hlen
  | cons y ys ih =>
      cases idx with
      | zero => rfl
      | succ k =>
          simp only [listInsertAt, List.getElem?_cons_succ]
          exact ih k (by simp at hlen; omega)

theorem listInsertAt_getElem?_gt (xs : List LeddId) (idx i : Nat) (x : LeddId)
    (hi : idx < i) (hlen : idx ≤ xs.length) :
    (listInsertAt xs idx x)[i]? = xs[i - 1]? := by
  induction xs generalizing idx i with
  | nil =>
      cases idx with
      | zero =>
          cases i with
          | zero => omega
          | succ j => simp [listInsertAt]
      | succ k => simp at hlen
  | cons y ys ih =>
      cases idx with
      | zero =>
          cases i with
          | zero => omega
          | succ j => simp [listInsertAt]
      | succ k =>
          cases i with
          | zero => omega
          | succ j =>
              simp only [listInsertAt, List.getElem?_cons_succ]
              cases j with
              | zero => omega
              | succ m =>
                  have h := ih k (m + 1) (by omega) (by simp at hlen; omega)
                  simpa using h

theorem listDeleteAt_getElem?_lt (xs : List LeddId) (idx i : Nat)
    (hi : i < idx) :
    (listDeleteAt xs idx)[i]? = xs[i]? := by
  induction xs generalizing idx i with
  | nil => simp [listDeleteAt]
  | cons y ys ih =>
      cases idx with
      | zero => omega
      | succ k =>
          cases i with
          | zero => rfl
          | succ j =>
              simp only [listDeleteAt, List.getElem?_cons_succ]
              exact ih k j (by omega)

theorem listDeleteAt_getElem?_ge (xs : List LeddId) (idx i : Nat)
    (hi : idx ≤ i) :
    (listDeleteAt xs idx)[i]? = xs[i + 1]? := by
  induction xs generalizing idx i with
  | nil => simp [listDeleteAt]
  | cons y ys ih =>
      cases idx with
      | zero => simp [listDeleteAt]
      | succ k =>
          cases i with
          | zero => omega
          | succ j =>
              simp only [listDeleteAt, List.getElem?_cons_succ]
              exact ih k j (by omega)

theorem listInsertAt_length (xs : List LeddId) (idx : Nat) (x : LeddId) (hlen : idx ≤ xs.length) :
    (listInsertAt xs idx x).length = xs.length + 1 := by
  induction xs generalizing idx with
  | nil =>
      cases idx with
      | zero => rfl
      | succ k => simp at hlen
  | cons y ys ih =>
      cases idx with
      | zero => rfl
      | succ k =>
          simp only [listInsertAt, List.length_cons]
          have := ih k (by simp at hlen; omega)
          omega

theorem listDeleteAt_length (xs : List LeddId) (idx : Nat) (hlen : idx < xs.length) :
    (listDeleteAt xs idx).length = xs.length - 1 := by
  induction xs generalizing idx with
  | nil => simp at hlen
  | cons y ys ih =>
      cases idx with
      | zero => simp [listDeleteAt]
      | succ k =>
          simp only [listDeleteAt, List.length_cons]
          have hys : k < ys.length := by simp at hlen; omega
          have := ih k hys
          omega

/-- In a `Nodup` list, distinct valid indices hold distinct elements. -/
theorem nodup_getElem?_ne {xs : List LeddId} (hnd : xs.Nodup) {i j : Nat}
    (hi : i < xs.length) (hj : j < xs.length) (hne : i ≠ j) :
    xs[i]? ≠ xs[j]? := by
  induction xs generalizing i j with
  | nil => simp at hi
  | cons y ys ih =>
      have ⟨hy_not_mem, hys_nd⟩ := List.nodup_cons.mp hnd
      cases i with
      | zero =>
          cases j with
          | zero => contradiction
          | succ k =>
              simp only [List.getElem?_cons_zero, List.getElem?_cons_succ]
              rw [List.getElem?_eq_getElem (by simp at hj; omega)]
              intro heq
              injection heq with hval
              exact hy_not_mem (hval ▸ List.getElem_mem (by simp at hj; omega))
      | succ m =>
          cases j with
          | zero =>
              simp only [List.getElem?_cons_zero, List.getElem?_cons_succ]
              rw [List.getElem?_eq_getElem (by simp at hi; omega)]
              intro heq
              injection heq with hval
              exact hy_not_mem (hval.symm ▸ List.getElem_mem (by simp at hi; omega))
          | succ k =>
              simp only [List.getElem?_cons_succ]
              exact ih hys_nd (by simp at hi; omega) (by simp at hj; omega) (by omega)

/--
**Exactness Theorem for `insertLedd`:**
When inserting a fresh `LeddId` at `1 ≤ pos ≤ s.ledds.length + 1` into a `Nodup` section `s`,
for every initially valid reference `r` to `s`, `emitFaultSection` emits `some .shifted`
**if and only if** the post-amendment destination changed — and never emits `dangling`.
-/
theorem insertLedd_exact (s : Section) (pos : PosNat) (freshId : LeddId) (r : Ref)
    (hsec : s.id = r.sec)
    (hnd : s.ledds.Nodup)
    (hfresh : freshId ∉ s.ledds)
    (hpos : pos.val ≤ s.ledds.length + 1)
    (hr : r.ledd.val ≤ s.ledds.length) :
    let s' := applyToSection (.insertLedd s.id pos freshId) s
    (emitFaultSection s (.insertLedd s.id pos freshId) r = some .shifted ↔
      sectionDest s' r.ledd ≠ sectionDest s r.ledd) ∧
    (sectionDest s' r.ledd ≠ none) := by
  have hpos_le : pos.val - 1 ≤ s.ledds.length := by
    have := pos.property; omega
  have hr_lt : r.ledd.val - 1 < s.ledds.length := by
    have := r.ledd.property; omega
  have hlen' : (listInsertAt s.ledds (pos.val - 1) freshId).length = s.ledds.length + 1 :=
    listInsertAt_length s.ledds (pos.val - 1) freshId hpos_le
  have hnot_none : sectionDest (applyToSection (.insertLedd s.id pos freshId) s) r.ledd ≠ none := by
    simp only [applyToSection, Op.targetSec, beq_self_eq_true, ↓reduceIte, sectionDest]
    rw [List.getElem?_eq_getElem (by omega)]
    simp
  refine ⟨?_, hnot_none⟩
  simp only [emitFaultSection, hsec, bne_self_eq_false, Bool.false_or, Bool.false_eq_true,
    ↓reduceIte, Nat.not_lt.mpr hr, hpos, decide_true, Bool.true_and,
    applyToSection, Op.targetSec, beq_self_eq_true, sectionDest]
  by_cases hge : pos.val ≤ r.ledd.val
  · simp only [hge, decide_true, ↓reduceIte, true_iff]
    by_cases heq : r.ledd.val = pos.val
    · have hidx : r.ledd.val - 1 = pos.val - 1 := by omega
      rw [hidx, listInsertAt_getElem?_eq s.ledds (pos.val - 1) freshId hpos_le]
      rw [← hidx, List.getElem?_eq_getElem hr_lt]
      intro hc
      injection hc with hmem
      exact hfresh (hmem ▸ List.getElem_mem hr_lt)
    · have hgt : pos.val - 1 < r.ledd.val - 1 := by
        have := pos.property; have := r.ledd.property; omega
      rw [listInsertAt_getElem?_gt s.ledds (pos.val - 1) (r.ledd.val - 1) freshId hgt hpos_le]
      exact nodup_getElem?_ne hnd (by omega) hr_lt (by omega)
  · have hlt : r.ledd.val - 1 < pos.val - 1 := by
      have := pos.property; have := r.ledd.property; omega
    have heq := listInsertAt_getElem?_lt s.ledds (pos.val - 1) (r.ledd.val - 1) freshId hlt hpos_le
    simp [hge, heq]

/--
**Exactness Theorem for `deleteLedd`:**
When deleting an in-bounds ledd `1 ≤ pos ≤ s.ledds.length` from a `Nodup` section `s`,
for every initially valid reference `r` to `s`:
1. `emitFaultSection = some .dangling` **iff** `sectionDest s' r.ledd = none`
2. `emitFaultSection = some .shifted`  **iff** `sectionDest s' r.ledd ≠ none ∧ sectionDest s' r.ledd ≠ sectionDest s r.ledd`
-/
theorem deleteLedd_exact (s : Section) (pos : PosNat) (r : Ref)
    (hsec : s.id = r.sec)
    (hnd : s.ledds.Nodup)
    (hpos : pos.val ≤ s.ledds.length)
    (hr : r.ledd.val ≤ s.ledds.length) :
    let s' := applyToSection (.deleteLedd s.id pos) s
    (emitFaultSection s (.deleteLedd s.id pos) r = some .dangling ↔
      sectionDest s' r.ledd = none) ∧
    (emitFaultSection s (.deleteLedd s.id pos) r = some .shifted ↔
      sectionDest s' r.ledd ≠ none ∧ sectionDest s' r.ledd ≠ sectionDest s r.ledd) := by
  have hpos_pos := pos.property
  have hr_pos := r.ledd.property
  have hpos_lt : pos.val - 1 < s.ledds.length := by omega
  have hr_lt : r.ledd.val - 1 < s.ledds.length := by omega
  have hlen' : (listDeleteAt s.ledds (pos.val - 1)).length = s.ledds.length - 1 :=
    listDeleteAt_length s.ledds (pos.val - 1) hpos_lt
  simp only [emitFaultSection, hsec, bne_self_eq_false, Bool.false_or, Bool.false_eq_true,
    ↓reduceIte, Nat.not_lt.mpr hr, hpos,
    applyToSection, Op.targetSec, beq_self_eq_true, sectionDest]
  constructor
  · by_cases hlast : r.ledd.val = s.ledds.length
    · simp only [hlast, beq_self_eq_true, ↓reduceIte, true_iff]
      exact List.getElem?_eq_none (by omega)
    · have hbeq : (r.ledd.val == s.ledds.length) = false := beq_false_of_ne hlast
      simp only [hbeq, Bool.false_eq_true, ↓reduceIte]
      have hne_none : (listDeleteAt s.ledds (pos.val - 1))[r.ledd.val - 1]? ≠ none := by
        rw [List.getElem?_eq_getElem (by omega)]
        simp
      by_cases hge : pos.val ≤ r.ledd.val
      · simp [hge, hne_none]
      · simp [hge, hne_none]
  · by_cases hlast : r.ledd.val = s.ledds.length
    · simp only [hlast, beq_self_eq_true, ↓reduceIte]
      have hnone : (listDeleteAt s.ledds (pos.val - 1))[s.ledds.length - 1]? = none :=
        List.getElem?_eq_none (by omega)
      simp [hnone]
    · have hbeq : (r.ledd.val == s.ledds.length) = false := beq_false_of_ne hlast
      simp only [hbeq, Bool.false_eq_true, ↓reduceIte]
      have hne_none : (listDeleteAt s.ledds (pos.val - 1))[r.ledd.val - 1]? ≠ none := by
        rw [List.getElem?_eq_getElem (by omega)]
        simp
      by_cases hge : pos.val ≤ r.ledd.val
      · simp only [hge, ↓reduceIte, true_iff]
        refine ⟨hne_none, ?_⟩
        have hge0 : pos.val - 1 ≤ r.ledd.val - 1 := by omega
        rw [listDeleteAt_getElem?_ge s.ledds (pos.val - 1) (r.ledd.val - 1) hge0]
        exact nodup_getElem?_ne hnd (by omega) hr_lt (by omega)
      · have hlt0 : r.ledd.val - 1 < pos.val - 1 := by omega
        have heq := listDeleteAt_getElem?_lt s.ledds (pos.val - 1) (r.ledd.val - 1) hlt0
        simp [hge, heq]

/--
**Exactness Theorem for `repealSection`:**
Repealing section `s` makes every reference to `s` dangling and `emitFaultSection` emits `some .dangling`.
-/
theorem repealSection_exact (s : Section) (r : Ref) (hsec : s.id = r.sec) :
    let s' := applyToSection (.repealSection s.id) s
    emitFaultSection s (.repealSection s.id) r = some .dangling ∧
    sectionDest s' r.ledd = none := by
  simp only [emitFaultSection, hsec, bne_self_eq_false, Bool.false_or, Bool.false_eq_true,
    ↓reduceIte, applyToSection, Op.targetSec, beq_self_eq_true, sectionDest, List.getElem?_nil]
  split <;> simp

end Lovvask.Calculus
