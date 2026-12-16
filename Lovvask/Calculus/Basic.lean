/-!
# Lovvask.Calculus.Basic

Core Lean 4 formalization of a Norwegian statutory document tree (`Doc`),
positive 1-based ordinal references (`PosNat`, `Ref`), and the closed
amendment operation grammar (`Op`).

Core Lean 4 only (no external dependencies; audited by scripts/audit.sh).
-/

namespace Lovvask.Calculus

/-- Positive 1-based ordinal (`{ n : Nat // n > 0 }`, core Lean only — no Mathlib `PNat`). -/
abbrev PosNat := { n : Nat // n > 0 }

/-- Unique identifier for a statutory ledd's semantic content (before/after identity). -/
abbrev LeddId := Nat

/-- Section identifier (e.g. "§14-15"). -/
abbrev SecId := String

/-- A statutory section: ordered list of `LeddId`s representing ledd 1, 2, ..., n. -/
structure Section where
  id : SecId
  ledds : List LeddId
  deriving DecidableEq, Repr

/-- A statutory document: list of sections. -/
abbrev Doc := List Section

/-- An ordinal citation targeting `sec` at 1-based ledd `ledd`. -/
structure Ref where
  sec : SecId
  ledd : PosNat
  deriving DecidableEq, Repr

/-- Closed amendment operation grammar (core structural subset). -/
inductive Op where
  | insertLedd (sec : SecId) (pos : PosNat) (freshId : LeddId)
  | deleteLedd (sec : SecId) (pos : PosNat)
  | replaceLedd (sec : SecId) (pos : PosNat) (newId : LeddId)
  | repealSection (sec : SecId)
  deriving DecidableEq, Repr

def Op.targetSec : Op → SecId
  | .insertLedd s _ _ => s
  | .deleteLedd s _ => s
  | .replaceLedd s _ _ => s
  | .repealSection s => s

/-- Insert `x` at 0-based index `idx` in list `xs`. -/
def listInsertAt (xs : List LeddId) (idx : Nat) (x : LeddId) : List LeddId :=
  match idx, xs with
  | 0, xs => x :: xs
  | _ + 1, [] => [x]
  | k + 1, y :: ys => y :: listInsertAt ys k x

/-- Delete element at 0-based index `idx` in list `xs`. -/
def listDeleteAt (xs : List LeddId) (idx : Nat) : List LeddId :=
  match idx, xs with
  | _, [] => []
  | 0, _ :: ys => ys
  | k + 1, y :: ys => y :: listDeleteAt ys k

/-- Replace element at 0-based index `idx` in list `xs` with `x`. -/
def listSetAt (xs : List LeddId) (idx : Nat) (x : LeddId) : List LeddId :=
  match idx, xs with
  | _, [] => []
  | 0, _ :: ys => x :: ys
  | k + 1, y :: ys => y :: listSetAt ys k x

/-- Apply an amendment operation to a single section. -/
def applyToSection (op : Op) (s : Section) : Section :=
  if s.id == op.targetSec then
    match op with
    | .insertLedd _ pos freshId =>
        { s with ledds := listInsertAt s.ledds (pos.val - 1) freshId }
    | .deleteLedd _ pos =>
        { s with ledds := listDeleteAt s.ledds (pos.val - 1) }
    | .replaceLedd _ pos newId =>
        { s with ledds := listSetAt s.ledds (pos.val - 1) newId }
    | .repealSection _ =>
        { s with ledds := [] }
  else
    s

/-- Apply an amendment operation to every matching section in a document. -/
def applyOp (doc : Doc) (op : Op) : Doc :=
  doc.map (applyToSection op)

/-- Look up the semantic `LeddId` at 1-based ordinal `r.ledd` in `s`, if in bounds. -/
def sectionDest (s : Section) (ledd : PosNat) : Option LeddId :=
  s.ledds[ledd.val - 1]?

/-- Look up the first matching section in `doc`. -/
def findSection (doc : Doc) (sec : SecId) : Option Section :=
  doc.find? (fun s => s.id == sec)

/-- Semantic destination of reference `r` in document `doc` (`none` = dangling). -/
def dest (doc : Doc) (r : Ref) : Option LeddId :=
  match findSection doc r.sec with
  | none => none
  | some s => sectionDest s r.ledd

end Lovvask.Calculus
