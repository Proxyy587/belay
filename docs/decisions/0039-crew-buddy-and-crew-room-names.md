# 0039: The user-facing names are "Crew buddy" and "Crew room"

- **Status:** accepted (2026-12-10, owner decision)
- **Context:**
  - ADR 0026 and 0027 call the named agents "buddies" and their group thread a "room". The owner wants the product to say Crew buddy and Crew room, so the Crew and its buddies read as one team.
  - The number 0035 was already taken by the session bus ADR, so this decision is 0039.
- **Decision:**
  1. In text people read, "buddy" becomes **Crew buddy** (plural **Crew buddies**) and the multi-buddy group thread "Room" becomes **Crew room**. Sentence case otherwise: "New Crew buddy", "Create Crew room".
  2. A Crew room is a group chat of Crew buddies. Its copy may also read as a 24/7 team surface. No new behaviour comes with the name.
  3. This is text only. Code identifiers, file names, protocol messages (`room.*`, `crew.buddy.*`), JSON keys and the text of ADR 0026 and 0027 stay as written.
- **Consequences:**
  - Base camp, Settings, notch cards, accessibility labels, the palette and user docs use the new names.
  - Competitor "rooms" and the phrase "clean room" are not renamed.
