import Lift
open Lift

/-! Runs the model on days from stdin, one per line, for `agree.test.ts`:
`from delta` then `key start stop status fixed` per block (status 0 planned, 1 done, 2 skipped;
fixed 0 or 1). Prints the blocks (`key:start:stop`) and the overflow's keys, split by ` | `. -/

def status : Int → Option Status
  | 0 => some .planned
  | 1 => some .done
  | 2 => some .skipped
  | _ => none

def blocksOf : List Int → Option (List Block)
  | [] => some []
  | k :: s :: e :: st :: f :: rest => do
    let st ← status st
    let more ← blocksOf rest
    pure ({ key := k.toNat, start := s, stop := e, status := st, fixed := f == 1 } :: more)
  | _ => none

def answer (line : String) : String :=
  let nums := (line.splitOn " ").filter (· ≠ "") |>.filterMap String.toInt?
  match nums with
  | from_ :: delta :: rest =>
    match blocksOf rest with
    | some blocks =>
      let (kept, over) := pushRest blocks from_ delta
      let show1 := kept.map fun b => s!"{b.key}:{b.start}:{b.stop}"
      String.intercalate " " show1 ++ " | " ++ String.intercalate " " (over.map fun b => toString b.key)
    | none => "error"
  | _ => "error"

partial def loop (stdin : IO.FS.Stream) (stdout : IO.FS.Stream) : IO Unit := do
  let line ← stdin.getLine
  if line.isEmpty then return
  let line := line.replace "\n" "" |>.replace "\r" ""
  unless line.isEmpty do stdout.putStrLn (answer line)
  loop stdin stdout

def main : IO Unit := do
  loop (← IO.getStdin) (← IO.getStdout)
