# ZombIO product specification

## Current concept

ZombIO is a worldwide, location-based multiplayer mobile game intended to
model the spread of an infectious disease through player movement and contact.

Players create accounts and receive a notification when a round begins. One
participating player is selected at random as the first zombie. Everyone else
begins as a survivor.

When an eligible zombie is within 30 feet of a survivor, the survivor receives
a nearby-zombie alert. While within that radius, the zombie may press an
infect button. The targeted survivor is told that they have been infected and
has 60 seconds to reverse the infection and escape.

If the survivor reverses the infection in time, the infection is cancelled and
that survivor cannot be infected again for 30 minutes. If the survivor does
not reverse it within 60 seconds, they become a zombie permanently for the
remainder of the round.

A newly infected zombie has a one-hour incubation period before they can
infect survivors. The round ends once no survivors remain. The last player to
become a zombie is the winner.

## Initial engineering milestone

The first milestone should be a deterministic, production-shaped playable
vertical slice. It should prove the game rules before relying on real device
location behavior or worldwide infrastructure.

It should cover:

- account, player, and round concepts;
- a server-authoritative game state machine;
- deterministic infection, reversal, immunity, incubation, and victory rules;
- simulated player locations and proximity events;
- notification interfaces with a development implementation;
- the primary mobile player flows;
- automated unit, integration, and end-to-end tests;
- a simulation or load harness for large rounds;
- explicit privacy, abuse-prevention, and anti-cheat boundaries.

## Open decisions

These decisions should be resolved before approving the first implementation
graph when they affect architecture or acceptance criteria:

- Which mobile platforms are included initially?
- Which client and backend technologies should be used?
- Is reversing an infection always available, or does it consume a limited
  resource or require another action?
- Does the 30-minute immunity begin when reversal is pressed or when the
  60-second infection window would have ended?
- Does the one-hour incubation begin at the infection attempt or when the
  survivor becomes a zombie?
- How should 30-foot proximity be verified given ordinary GPS accuracy,
  especially indoors and in dense cities?
- Should Bluetooth or another short-range signal supplement location data?
- What location data is retained, for how long, and who can access it?
- How are stalking, harassment, spoofed locations, unsafe movement, and minors
  handled?
- Are rounds worldwide, regional, private, scheduled, or continuously running?
- What happens when a player loses connectivity or disables location access?
- How are ties, simultaneous infections, and abandoned accounts resolved?
- What scale must the first milestone demonstrate before real-world testing?

## Safety and privacy boundary

The game must not expose another player's precise location. Infection and
proximity decisions should be authoritative and auditable on the server, while
client messages reveal only the minimum information needed to play. Real-world
movement, background location collection, player safety, consent, and abuse
reporting are product requirements rather than later polish.
