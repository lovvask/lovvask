#!/usr/bin/env bash
# Lean 4 proof & axiom audit script (zero sorry, zero native_decide, zero implemented_by/extern, standard axioms only).
set -euo pipefail
export PATH="$HOME/.elan/bin:$PATH"

echo "=== 1. Checking forbidden constructs (sorry, native_decide, implemented_by, extern, axiom) ==="
if grep -rnE '\b(sorry|native_decide|implemented_by|extern|axiom)\b' Lovvask/; then
  echo "FAIL: Forbidden construct found in Lovvask/"
  exit 1
fi
echo "OK: None found."

echo "=== 2. Building Lean 4 library and executable ==="
lake build

echo "=== 3. Checking #print axioms for all core theorems ==="
AXIOM_OUT=$(lake env lean --stdin <<'EOF'
import Lovvask
#print axioms Lovvask.Calculus.insertLedd_exact
#print axioms Lovvask.Calculus.deleteLedd_exact
#print axioms Lovvask.Calculus.repealSection_exact
#print axioms Lovvask.Calculus.nonColliding_commutes
EOF
)
echo "$AXIOM_OUT"

# Allow ONLY propext, Quot.sound, Classical.choice (reject sorryAx or custom axioms)
if echo "$AXIOM_OUT" | grep -E 'sorryAx|Lean\.ofReduceBool|Lean\.trustCompiler'; then
  echo "FAIL: Disallowed axiom detected!"
  exit 1
fi
echo "PASS: All theorems rely strictly on standard Lean axioms."
