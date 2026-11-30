------------------------------ MODULE Pairing ------------------------------
(***************************************************************************)
(* Device pairing (convex/pairing.ts, convex/auth.ts's `device` provider): *)
(* a device starts a pairing and keeps its secret, a signed-in person      *)
(* approves its short code, the device redeems the secret for a session.   *)
(* Codes are drawn from a small set here, so two live pairings can share   *)
(* one. Each Convex mutation is one atomic step. spec/README.md maps each  *)
(* action to the code.                                                     *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets, TLC

CONSTANTS
    Users,
    Codes,
    MaxStarts,   \* how many pairings devices start
    TTL,         \* PAIRING_TTL_MS, in ticks
    MaxTime,
    Mutant       \* "none" is the code; anything else is a deliberate bug (spec/README.md)

None == "none"
Pairings == 1..MaxStarts

VARIABLES
    now,
    started,     \* pairings started so far; pairing p's secret is held by its device only
    live,        \* pairings whose devicePairings row exists
    code,        \* code[p]
    createdAt,   \* createdAt[p]
    approvedBy,  \* approvedBy[p]: a user or None
    approvals,   \* every approval: [p, u, at]
    sessions     \* every session opened by redeem, in order: [p, u, at]

vars == <<now, started, live, code, createdAt, approvedBy, approvals, sessions>>

Fresh(p) == now - createdAt[p] <= TTL
RowsWith(c) == {p \in live : code[p] = c}

Init ==
    /\ now = 0
    /\ started = 0
    /\ live = {}
    /\ code = [p \in Pairings |-> None]
    /\ createdAt = [p \in Pairings |-> 0]
    /\ approvedBy = [p \in Pairings |-> None]
    /\ approvals = {}
    /\ sessions = <<>>

Tick ==
    /\ now < MaxTime
    /\ now' = now + 1
    /\ UNCHANGED <<started, live, code, createdAt, approvedBy, approvals, sessions>>

(* start -> insert: a random code (it may equal a live one), the secret's hash, createdAt. *)
Start(c) ==
    /\ started < MaxStarts
    /\ LET p == started + 1
       IN /\ started' = p
          /\ live' = live \cup {p}
          /\ code' = [code EXCEPT ![p] = c]
          /\ createdAt' = [createdAt EXCEPT ![p] = now]
    /\ UNCHANGED <<now, approvedBy, approvals, sessions>>

(* approveAs: the row by_code must be unique (`.unique()` throws on two), fresh, and not
   approved by someone else. *)
Approve(u, c) ==
    /\ Cardinality(RowsWith(c)) = 1
    /\ LET p == CHOOSE q \in RowsWith(c) : TRUE
       IN /\ Fresh(p) \/ Mutant = "approveIgnoresExpiry"
          /\ approvedBy[p] \in {None, u} \/ Mutant = "approveOverwrites"
          /\ approvedBy' = [approvedBy EXCEPT ![p] = u]
          /\ approvals' = approvals \cup {[p |-> p, u |-> u, at |-> now]}
    /\ UNCHANGED <<now, started, live, code, createdAt, sessions>>

(* redeem, run by the device provider with the secret: approved and fresh, deleted as it is
   redeemed. *)
Redeem(p) ==
    /\ p \in live
    /\ approvedBy[p] # None
    /\ Fresh(p) \/ Mutant = "redeemIgnoresExpiry"
    /\ live' = IF Mutant = "redeemKeepsRow" THEN live ELSE live \ {p}
    /\ sessions' = Append(sessions, [p |-> p, u |-> approvedBy[p], at |-> now])
    /\ UNCHANGED <<now, started, code, createdAt, approvedBy, approvals>>

(* expire, scheduled PAIRING_TTL_MS after insert: the scheduler runs it then or later. *)
Expire(p) ==
    /\ p \in live
    /\ now >= createdAt[p] + TTL
    /\ live' = live \ {p}
    /\ UNCHANGED <<now, started, code, createdAt, approvedBy, approvals, sessions>>

Next ==
    \/ Tick
    \/ \E c \in Codes : Start(c)
    \/ \E u \in Users, c \in Codes : Approve(u, c)
    \/ \E p \in Pairings : Redeem(p) \/ Expire(p)

Spec == Init /\ [][Next]_vars

(* People and codes are interchangeable: TLC checks one of each arrangement. *)
Symmetry == Permutations(Users) \cup Permutations(Codes)

-----------------------------------------------------------------------------

TypeOK ==
    /\ now \in 0..MaxTime
    /\ live \subseteq 1..started
    /\ \A p \in Pairings : approvedBy[p] \in Users \cup {None}

(* A secret signs in at most one session. *)
OneSessionPerPairing ==
    \A i, j \in 1..Len(sessions) : i # j => sessions[i].p # sessions[j].p

(* Only as the person who approved it. *)
SessionIsApproved ==
    \A i \in 1..Len(sessions) : \E a \in approvals : a.p = sessions[i].p /\ a.u = sessions[i].u

(* A pairing ends ten minutes after it started: no approval and no session after that. *)
NothingAfterExpiry ==
    /\ \A a \in approvals : a.at - createdAt[a.p] <= TTL
    /\ \A i \in 1..Len(sessions) : sessions[i].at - createdAt[sessions[i].p] <= TTL

(* Once approved, a pairing stays that person's. *)
OneApprover ==
    \A a, b \in approvals : a.p = b.p => a.u = b.u

(* A code names one device: two live pairings sharing a code are never both approved. *)
CodePairsOne ==
    \A p, q \in live : p # q /\ code[p] = code[q] => approvedBy[p] = None \/ approvedBy[q] = None
=============================================================================
