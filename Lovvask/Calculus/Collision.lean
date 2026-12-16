import Lovvask.Calculus.Basic

/-!
# Lovvask.Calculus.Collision

Formal collision detector and **commutation soundness proof** for sibling-bill amendments.

Crucially, two `insertLedd` operations into the SAME section do NOT commute even when their
positions are distinct, so `nonColliding` conservatively returns `false` whenever either
operation structurally shifts/repeals the same section.
-/

namespace Lovvask.Calculus

/--
Returns `true` when `op1` and `op2` are guaranteed not to collide:
- Different target sections never collide.
- Same target section: only `replaceLedd` at distinct positions do not collide.
-/
def nonColliding (op1 op2 : Op) : Bool :=
  if op1.targetSec != op2.targetSec then
    true
  else
    match op1, op2 with
    | .replaceLedd _ p1 _, .replaceLedd _ p2 _ => p1.val != p2.val
    | _, _ => false

theorem listSetAt_comm (xs : List LeddId) (i j : Nat) (x y : LeddId) (hne : i ≠ j) :
    listSetAt (listSetAt xs i x) j y = listSetAt (listSetAt xs j y) i x := by
  induction xs generalizing i j with
  | nil => simp [listSetAt]
  | cons z zs ih =>
      cases i with
      | zero =>
          cases j with
          | zero => contradiction
          | succ k => simp [listSetAt]
      | succ m =>
          cases j with
          | zero => simp [listSetAt]
          | succ k =>
              simp only [listSetAt]
              rw [ih m k (by omega)]

theorem applyToSection_id (op : Op) (s : Section) : (applyToSection op s).id = s.id := by
  unfold applyToSection
  split
  · cases op <;> rfl
  · rfl

theorem applyToSection_noop (op : Op) (s : Section) (h : s.id ≠ op.targetSec) :
    applyToSection op s = s := by
  have hb : (s.id == op.targetSec) = false := beq_false_of_ne h
  simp [applyToSection, hb]

theorem applyToSection_comm (s : Section) (op1 op2 : Op) (h : nonColliding op1 op2 = true) :
    applyToSection op2 (applyToSection op1 s) = applyToSection op1 (applyToSection op2 s) := by
  unfold nonColliding at h
  by_cases hdiff : op1.targetSec ≠ op2.targetSec
  · by_cases hs1 : s.id = op1.targetSec
    · have hs2 : s.id ≠ op2.targetSec := by rw [hs1]; exact hdiff
      have hs2' : (applyToSection op1 s).id ≠ op2.targetSec := by rw [applyToSection_id]; exact hs2
      rw [applyToSection_noop op2 (applyToSection op1 s) hs2', applyToSection_noop op2 s hs2]
    · by_cases hs2 : s.id = op2.targetSec
      · have hs1' : (applyToSection op2 s).id ≠ op1.targetSec := by rw [applyToSection_id]; exact hs1
        rw [applyToSection_noop op1 s hs1, applyToSection_noop op1 (applyToSection op2 s) hs1']
      · rw [applyToSection_noop op1 s hs1, applyToSection_noop op2 s hs2,
            applyToSection_noop op1 s hs1]
  · have heq : op1.targetSec = op2.targetSec := Classical.not_not.mp hdiff
    have hbne : (op1.targetSec != op2.targetSec) = false := by simp [heq]
    simp only [hbne, Bool.false_eq_true, ↓reduceIte] at h
    cases op1 with
    | replaceLedd s1 p1 v1 =>
        cases op2 with
        | replaceLedd s2 p2 v2 =>
            simp only [bne_iff_ne, ne_eq] at h
            by_cases hs : s.id = s1
            · have hs2 : s.id = s2 := by simp [Op.targetSec] at heq; rw [hs, heq]
              have hb1 : (s.id == s1) = true := beq_iff_eq.mpr hs
              have hb2 : (s.id == s2) = true := beq_iff_eq.mpr hs2
              simp only [applyToSection, Op.targetSec, hb1, hb2, ↓reduceIte]
              congr 1
              have hpne : p1.val - 1 ≠ p2.val - 1 := by
                have := p1.property; have := p2.property; omega
              exact listSetAt_comm s.ledds (p1.val - 1) (p2.val - 1) v1 v2 hpne
            · have hs2 : s.id ≠ s2 := by simp [Op.targetSec] at heq; rw [← heq]; exact hs
              rw [applyToSection_noop (.replaceLedd s1 p1 v1) s hs,
                  applyToSection_noop (.replaceLedd s2 p2 v2) s hs2,
                  applyToSection_noop (.replaceLedd s1 p1 v1) s hs]
        | insertLedd _ _ _ => simp at h
        | deleteLedd _ _ => simp at h
        | repealSection _ => simp at h
    | insertLedd _ _ _ => simp at h
    | deleteLedd _ _ => simp at h
    | repealSection _ => simp at h

/--
**Soundness Theorem for Non-Collision Check:**
If `nonColliding op1 op2 = true`, then applying `op1` then `op2` produces the **exact same document**
as applying `op2` then `op1`.
-/
theorem nonColliding_commutes (doc : Doc) (op1 op2 : Op) (h : nonColliding op1 op2 = true) :
    applyOp (applyOp doc op1) op2 = applyOp (applyOp doc op2) op1 := by
  simp only [applyOp, List.map_map]
  apply List.map_congr_left
  intro s _
  exact applyToSection_comm s op1 op2 h

end Lovvask.Calculus
