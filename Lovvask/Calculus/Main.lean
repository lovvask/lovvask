import Lovvask.Calculus.Basic
import Lovvask.Calculus.Shift
import Lovvask.Calculus.Collision

/-!
# Lovvask.Calculus.Main

Executable differential-test oracle (`lake exe lovvask-calculus`).
Reads simple tab-separated commands on stdin and emits deterministic results
computed directly by the formally verified Lean 4 calculus functions.

Protocol (one line per query):
  SHIFT <sec> <leddCount> <opKind:insert|delete|repeal> <opPos> <refLedd>
    -> prints: none | shifted | dangling
  COLLIDE <sec1> <op1:insert|delete|replace|repeal> <pos1> <sec2> <op2:...> <pos2>
    -> prints: true | false
-/

open Lovvask.Calculus

def mkPos (n : Nat) : PosNat :=
  if h : n > 0 then ⟨n, h⟩ else ⟨1, by decide⟩

def mkOp (kind : String) (sec : SecId) (pos : Nat) : Option Op :=
  match kind with
  | "insert" => some (.insertLedd sec (mkPos pos) 999999)
  | "delete" => some (.deleteLedd sec (mkPos pos))
  | "replace" => some (.replaceLedd sec (mkPos pos) 888888)
  | "repeal" => some (.repealSection sec)
  | _ => none

def handleLine (line : String) : String :=
  let parts := line.trimAscii.toString.splitOn "\t"
  match parts with
  | ["SHIFT", sec, countStr, opKind, opPosStr, refLeddStr] =>
      let cnt := countStr.toNat?.getD 0
      let opPos := opPosStr.toNat?.getD 1
      let refLedd := refLeddStr.toNat?.getD 1
      let s : Section := { id := sec, ledds := List.range cnt }
      let r : Ref := { sec := sec, ledd := mkPos refLedd }
      match mkOp opKind sec opPos with
      | none => "error"
      | some op =>
          match emitFaultSection s op r with
          | none => "none"
          | some .shifted => "shifted"
          | some .dangling => "dangling"
  | ["COLLIDE", s1, k1, p1Str, s2, k2, p2Str] =>
      match mkOp k1 s1 (p1Str.toNat?.getD 1), mkOp k2 s2 (p2Str.toNat?.getD 1) with
      | some op1, some op2 => if nonColliding op1 op2 then "true" else "false"
      | _, _ => "error"
  | _ => "error"

def main : IO Unit := do
  let stdin ← IO.getStdin
  let input ← stdin.readToEnd
  for line in input.splitOn "\n" do
    let trimmed := line.trimAscii.toString
    if !trimmed.isEmpty then
      IO.println (handleLine trimmed)
