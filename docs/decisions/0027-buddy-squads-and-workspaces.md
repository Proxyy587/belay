# 0027: Buddies are your named multi-agents, each with its own chat in Base camp; free now, sign-in and paid plans later

- **Status:** accepted (2026-11-30, owner direction)
- **Context:**
  - The owner wants people to create buddies freely, like dusk bot and Grok companions. A buddy is just a name you give to one of your agents. Each buddy has its own thread in Base camp.
  - ADR 0026 caps buddies at 8 with one of each character. The owner is not attached to those numbers and wants them out of the way.
  - Paradev (MIT, `docs/paradev-analysis.md`) shows that parallel agents need a git worktree, branch and terminal per task, shells that outlive the app, and hook-based status.
  - The owner plans paid plans later and wants sign-in for now. Today's docs say "never paid tiers, accounts".
- **Decision:**
  1. **Create as many buddies as you like.** There is no buddy count limit. The 15 characters are the art set: from the 16th buddy on, the character repeats (`roster[(n - 1) mod 15]`) and the buddy gets the next free name from that character's name pool. Memory, chat, window and workspace are never shared.
  2. **Each buddy has its own chat in Base camp** (a thread and, on demand, its own window). Group threads and hand-offs stay as in `docs/crew.md`.
  3. **Limits that protect you stay, but none is about how many buddies exist:** how many *work at once* is a user setting (default 6, because each is a real CLI process on your plan); who may make buddies, reach and freedom, and the six-message no-word chain from ADR 0026 stand.
  4. **A workspace is a git worktree + branch + terminal(s) + sessions.** A code task gets its own workspace by default. `belayd` owns the lifecycle and only deletes inside its managed worktree directory.
  5. **A separate process (`belay-ptyd`) will own shells** so agents survive quitting Belay (spike first).
  6. **Agents start with approvals on.** Belay never launches an agent with a bypass flag by default; risky steps go through the rope (ADR 0005, 0011).
  7. **Money and accounts:** Belay is free today. Sign-in is planned and paid plans may come later. Neither is built, and no feature may depend on an account until a follow-up ADR says how (what is free, what is paid, what data leaves the Mac). Until then the "never paid tiers, accounts" lines in `docs/product-vision.md` no longer apply as a rule, only as the current state.
- **Consequences:**
  - Supersedes ADR 0026's 8-buddy cap and "one of each character". Everything else in 0026 stands. `MAX_BUDDIES` and its tests change when the buddy store is reworked in Base camp.
  - Base camp and mobile speak protocol v1. Any phone pairing is end-to-end encrypted; any relay only moves ciphertext.
  - `paradev` joins `refs.lock` as MIT so files may be vendored through `scripts/vendor.sh`.
