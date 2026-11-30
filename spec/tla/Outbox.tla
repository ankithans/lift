------------------------------- MODULE Outbox -------------------------------
(***************************************************************************)
(* The native app's set outbox (mobile/data/workout.ts): set writes are    *)
(* saved to app:/data/workout-outbox.json, sent oldest first one at a time *)
(* by `drain`, and leave once Lift has answered. Around it: Convex's socket *)
(* (mutations run in the order sent; a dropped connection fails what it    *)
(* had not answered), Exact's storage queue (a module's saves complete one *)
(* at a time in the order issued), lost connections and the app being      *)
(* killed and relaunched. spec/README.md maps each action to the code.     *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    Sets,          \* the sets ops write to
    MaxOps,        \* how many set edits the person makes
    MaxCrashes,    \* how many times the app is killed
    MaxDrops,      \* how many times the connection drops
    WriteCanFail   \* whether a save may fail (saveOutbox swallows the error)

VARIABLES
    opSet,      \* opSet[i]: the set op i writes; op i writes the value i (each op sets values)
    mem,        \* `outbox` in memory, oldest first; <<>> while the app is not running
    file,       \* app:/data/workout-outbox.json
    writes,     \* saves issued and not yet complete, oldest first
    done,       \* how many saves have completed (landed or failed)
    saveNo,     \* saveNo[i]: the save that recorded op i; send() returns once it completes
    waiting,    \* ops whose send() still awaits that save
    accepted,   \* ops whose send() returned: the screen shows them kept
    up,         \* the app is running
    pc,         \* drain: "idle", "sending" (awaits Lift's answer) or "saving" (awaits the removal's save)
    cur,        \* the op drain sent
    ticket,     \* the save drain awaits in "saving"
    wire,       \* mutations sent on the socket and not yet run
    answers,    \* ops Lift ran whose answer has not reached the app
    server,     \* each set's value on Lift
    log,        \* every op Lift ran, in order
    crashes,
    drops

vars == <<opSet, mem, file, writes, done, saveNo, waiting, accepted, up, pc, cur, ticket,
          wire, answers, server, log, crashes, drops>>

Ops == 1..MaxOps
Range(s) == {s[k] : k \in DOMAIN s}
Without(s, x) == SelectSeq(s, LAMBDA o : o # x)
Max(S) == CHOOSE m \in S : \A n \in S : n <= m

Init ==
    /\ opSet = <<>>
    /\ mem = <<>>
    /\ file = <<>>
    /\ writes = <<>>
    /\ done = 0
    /\ saveNo = <<>>
    /\ waiting = {}
    /\ accepted = {}
    /\ up = TRUE
    /\ pc = "idle"
    /\ cur = 0
    /\ ticket = 0
    /\ wire = <<>>
    /\ answers = {}
    /\ server = [s \in Sets |-> 0]
    /\ log = <<>>
    /\ crashes = 0
    /\ drops = 0

(* send(): the op is pushed and its save issued in the same turn; send() awaits the save. *)
Make(s) ==
    /\ up
    /\ Len(opSet) < MaxOps
    /\ LET i == Len(opSet) + 1
           m == Append(mem, i)
       IN /\ opSet' = Append(opSet, s)
          /\ mem' = m
          /\ writes' = Append(writes, m)
          /\ saveNo' = Append(saveNo, done + Len(writes) + 1)
          /\ waiting' = waiting \cup {i}
    /\ UNCHANGED <<file, done, accepted, up, pc, cur, ticket, wire, answers, server, log, crashes, drops>>

(* send()'s `await saveOutbox` returns: the save completed, whether it landed or failed. *)
Accept(i) ==
    /\ i \in waiting
    /\ done >= saveNo[i]
    /\ waiting' = waiting \ {i}
    /\ accepted' = accepted \cup {i}
    /\ UNCHANGED <<opSet, mem, file, writes, done, saveNo, up, pc, cur, ticket, wire, answers,
                   server, log, crashes, drops>>

(* Exact's storage queue: the oldest save lands, atomically replacing the file. *)
Land ==
    /\ writes # <<>>
    /\ file' = Head(writes)
    /\ writes' = Tail(writes)
    /\ done' = done + 1
    /\ UNCHANGED <<opSet, mem, saveNo, waiting, accepted, up, pc, cur, ticket, wire, answers,
                   server, log, crashes, drops>>

(* A save fails (a storage timeout, no space): saveOutbox catches it and carries on. *)
FailWrite ==
    /\ WriteCanFail
    /\ writes # <<>>
    /\ writes' = Tail(writes)
    /\ done' = done + 1
    /\ UNCHANGED <<opSet, mem, file, saveNo, waiting, accepted, up, pc, cur, ticket, wire, answers,
                   server, log, crashes, drops>>

(* drain's loop: send the oldest op. Any caller may start a drain (send, workoutFlush, addSet,
   removeSet, finish); `chain` makes drains take turns, so one loop runs at a time. *)
SendHead ==
    /\ up
    /\ pc = "idle"
    /\ mem # <<>>
    /\ cur' = Head(mem)
    /\ wire' = Append(wire, Head(mem))
    /\ pc' = "sending"
    /\ UNCHANGED <<opSet, mem, file, writes, done, saveNo, waiting, accepted, up, ticket, answers,
                   server, log, crashes, drops>>

(* Lift runs the oldest mutation on the socket: updateSet, completeSet and uncompleteSet set values. *)
Run ==
    /\ wire # <<>>
    /\ LET i == Head(wire)
       IN /\ server' = [server EXCEPT ![opSet[i]] = i]
          /\ log' = Append(log, i)
          /\ answers' = answers \cup {i}
    /\ wire' = Tail(wire)
    /\ UNCHANGED <<opSet, mem, file, writes, done, saveNo, waiting, accepted, up, pc, cur, ticket,
                   crashes, drops>>

(* Lift's answer reaches drain: the op leaves the outbox and the removal is saved. *)
Answer ==
    /\ up
    /\ pc = "sending"
    /\ cur \in answers
    /\ answers' = answers \ {cur}
    /\ LET m == Without(mem, cur)
       IN /\ mem' = m
          /\ writes' = Append(writes, m)
          /\ ticket' = done + Len(writes) + 1
    /\ pc' = "saving"
    /\ UNCHANGED <<opSet, file, done, saveNo, waiting, accepted, up, cur, wire, server, log, crashes, drops>>

Saved ==
    /\ pc = "saving"
    /\ done >= ticket
    /\ pc' = "idle"
    /\ UNCHANGED <<opSet, mem, file, writes, done, saveNo, waiting, accepted, up, cur, ticket, wire,
                   answers, server, log, crashes, drops>>

(* The connection ends: what was not run is not run, answers are lost. A send in flight fails
   `offline`: the op is kept and drain stops until the next one. *)
Drop ==
    /\ up
    /\ drops < MaxDrops
    /\ drops' = drops + 1
    /\ wire' = <<>>
    /\ answers' = {}
    /\ pc' = IF pc = "sending" THEN "idle" ELSE pc
    /\ UNCHANGED <<opSet, mem, file, writes, done, saveNo, waiting, accepted, up, cur, ticket, server,
                   log, crashes>>

(* The app is killed: memory, the socket and every save not yet complete are gone. *)
Crash ==
    /\ up
    /\ crashes < MaxCrashes
    /\ crashes' = crashes + 1
    /\ up' = FALSE
    /\ mem' = <<>>
    /\ writes' = <<>>
    /\ waiting' = {}
    /\ pc' = "idle"
    /\ wire' = <<>>
    /\ answers' = {}
    /\ UNCHANGED <<opSet, file, done, saveNo, accepted, cur, ticket, server, log, drops>>

(* Relaunch: loadOutbox reads the file back. *)
Relaunch ==
    /\ ~up
    /\ up' = TRUE
    /\ mem' = file
    /\ UNCHANGED <<opSet, file, writes, done, saveNo, waiting, accepted, pc, cur, ticket, wire, answers,
                   server, log, crashes, drops>>

Next ==
    \/ \E s \in Sets : Make(s)
    \/ \E i \in Ops : Accept(i)
    \/ Land
    \/ FailWrite
    \/ SendHead
    \/ Run
    \/ Answer
    \/ Saved
    \/ Drop
    \/ Crash
    \/ Relaunch

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* What the outbox promises. *)

TypeOK ==
    /\ Len(opSet) <= MaxOps
    /\ pc \in {"idle", "sending", "saving"}
    /\ Range(mem) \subseteq Ops
    /\ Range(file) \subseteq Ops
    /\ accepted \subseteq Ops

(* No change the screen kept is lost: Lift ran it, or the outbox (in memory, or on disk while the
   app is down) still holds it. *)
NoLoss ==
    \A i \in accepted :
        \/ i \in Range(log)
        \/ up /\ i \in Range(mem)
        \/ ~up /\ i \in Range(file)

(* The newest change wins: each set on Lift holds the newest edit Lift has run on it, so a resend
   (an op run again after its answer was lost) never lands after a later edit. *)
NewestWins ==
    \A s \in Sets :
        server[s] = Max({0} \cup {i \in Range(log) : opSet[i] = s})

(* Sent one at a time. *)
OneInFlight == Len(wire) + Cardinality(answers) <= 1

(* The outbox keeps creation order: in memory and on disk, oldest first. *)
Ordered ==
    /\ \A a, b \in 1..Len(mem) : a < b => mem[a] < mem[b]
    /\ \A a, b \in 1..Len(file) : a < b => file[a] < file[b]
=============================================================================
