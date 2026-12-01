----------------------------- MODULE ScreenLink -----------------------------
(***************************************************************************)
(* The display screen's secret link (convex/screen.ts): createLink makes a *)
(* token in an action and `store` swaps it in (deleting the person's old   *)
(* links, `.take(10)` of them), revokeLink deletes them, and an open       *)
(* screen's `view` and `meta` find the owner by token. Two creates can run *)
(* at once, so a token is made in one step and stored in another. Each     *)
(* mutation and query is one atomic step. spec/README.md maps the actions. *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
    Users,
    MaxTokens,
    Take        \* how many old links store and revokeLink delete (10 in the code)

None == "none"
Tokens == 1..MaxTokens

VARIABLES
    made,       \* tokens made so far
    maker,      \* maker[t]: who asked for token t
    pending,    \* tokens made by a createLink not yet stored
    links,      \* the screenLinks table: a set of [token, user]
    dead,       \* tokens replaced or revoked
    served      \* every answer a screen got: [t, owner, whether t was dead then]

vars == <<made, maker, pending, links, dead, served>>

LinksOf(u) == {l \in links : l.user = u}
(* `.take(Take)`: at most Take of them, whichever the index gives first. *)
Taken(u) == {S \in SUBSET LinksOf(u) : Cardinality(S) = IF Cardinality(LinksOf(u)) < Take
                                                          THEN Cardinality(LinksOf(u)) ELSE Take}
OwnerOf(t) == IF \E l \in links : l.token = t THEN (CHOOSE l \in links : l.token = t).user ELSE None

Init ==
    /\ made = 0
    /\ maker = [t \in Tokens |-> None]
    /\ pending = {}
    /\ links = {}
    /\ dead = {}
    /\ served = {}

(* createLink / create_screen_link: a fresh random token. *)
MakeToken(u) ==
    /\ made < MaxTokens
    /\ made' = made + 1
    /\ maker' = [maker EXCEPT ![made + 1] = u]
    /\ pending' = pending \cup {made + 1}
    /\ UNCHANGED <<links, dead, served>>

(* store: delete the person's old links, insert the new one. *)
Store(t) ==
    /\ t \in pending
    /\ \E S \in Taken(maker[t]) :
        /\ links' = (links \ S) \cup {[token |-> t, user |-> maker[t]]}
        /\ dead' = dead \cup {l.token : l \in S}
    /\ pending' = pending \ {t}
    /\ UNCHANGED <<made, maker, served>>

(* revokeLink / revoke_screen_link. *)
Revoke(u) ==
    /\ \E S \in Taken(u) :
        /\ links' = links \ S
        /\ dead' = dead \cup {l.token : l \in S}
    /\ UNCHANGED <<made, maker, pending, served>>

(* An open screen reads its token's plan (`ownerOf`, behind view and meta). *)
View(t) ==
    /\ t \in 1..made
    /\ served' = served \cup {[t |-> t, owner |-> OwnerOf(t), dead |-> t \in dead]}
    /\ UNCHANGED <<made, maker, pending, links, dead>>

Next ==
    \/ \E u \in Users : MakeToken(u) \/ Revoke(u)
    \/ \E t \in Tokens : Store(t) \/ View(t)

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------

TypeOK ==
    /\ made \in 0..MaxTokens
    /\ pending \subseteq 1..made
    /\ dead \subseteq 1..made

(* Any old link stops working: a person has at most one. *)
OneLinkEach == \A u \in Users : Cardinality(LinksOf(u)) <= 1

(* A replaced or revoked token is gone for good, and no screen is answered with it. *)
DeadStaysDead ==
    /\ \A t \in dead : OwnerOf(t) = None
    /\ \A v \in served : v.dead => v.owner = None

(* A token shows only its own maker's plan. *)
OwnPlanOnly ==
    \A v \in served : v.owner \in {None, maker[v.t]}
=============================================================================
