# Backgammon

A backgammon game played on one device, against the AI or between two people sharing it, or online between two people,
one of whom hosts it.

## Language

### Who plays

**Player**:
One of the two sides of a game, named by its colour: white or black. On screen a theme may call them by the
colour its checkers are drawn in ("rose" and "bleu" on Carnival); in code and prose they stay white and black.
_Avoid_: side, user, colour (when the participant is meant)

**AI**:
The computer player in a local game.
_Avoid_: bot, CPU, engine

**Shared game**:
A game between two people on one device, both playing from the same seat. On screen its mode is "Local".
_Avoid_: hot seat, pass and play, local game (that one is against the AI)

**Room**:
An online game's meeting place on the relay: its code, its seats, and the game played in it. One device's room is
that room as it takes part in it, from the lobby to the result.
_Avoid_: lobby (only the waiting before a game), session, match

**Seat**:
Where a player plays from: the human's place at a local game, the one place two people
take turns at in a shared game, or a numbered place in an online room, each seat in
play being given a player. A seat sees the game as its player does, knows what that player may do, and acts for them.
_Avoid_: slot, client, controller

**Host**:
The seat whose device runs the authoritative game for an online room and relays it to the other seat.
_Avoid_: server (the relay server is a separate thing), master

### What they do

**Action**:
Something a player asks to do to the game: roll, move a checker, take a move back, double, or answer a double.
_Avoid_: intent, command, move (a move is one kind of action)

**Move**:
One checker moved with one die.
_Avoid_: play, step

**Referee**:
The one authority on what a player may do right now, and on what an action does to the game.
_Avoid_: rules (all of the engine is rules), validator, arbiter

### The cube

**Cube**:
The doubling cube: the stake a game is played for, and which player may double it next.
_Avoid_: doubling die, stake marker

**Double**:
An offer, made by the player on roll before rolling, to play on for twice the stake.
_Avoid_: raise, offer (on its own)

**Take**:
To accept a double, playing on for twice the stake and owning the cube.
_Avoid_: accept

**Drop**:
To refuse a double, conceding the game at the stake as it stood.
_Avoid_: decline, pass, refuse

**Respond**:
To answer a double, with a take or a drop.
_Avoid_: reply
