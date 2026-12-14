# 0046: Windows transport: loopback TCP with a per-run token, Unix sockets stay on Mac and Linux

- **Status:** accepted (T-10). Extends 0006 (Unix sockets stay the default); does not reverse it.
- **Context:** belayd must run on Windows (ADR 0045), where the 0600 Unix socket model of 0006 is not available to Bun and the CLI shims.
- **Decision:**
  - macOS and Linux: unchanged, 0600 Unix sockets.
  - Windows (or `BELAY_TRANSPORT=tcp`, used to test it on a Mac): the same path (for example `belayd.sock`) holds a 0600 *endpoint file* `{belay:"tcp",host:"127.0.0.1",port,token}`. belayd listens on 127.0.0.1 only, on a random port, with a random token per listener.
  - Every TCP connection must send `AUTH <token>` as its first line (5 s limit, 512 byte limit, constant-time compare). A wrong or missing token is closed before any handler sees it. After that the protocol is byte-for-byte the same.
  - Covers the shell socket, the hook gateway, the tools socket (MCP shim) and the pty daemon. All servers use `listenAt` and all clients use `dialBun` / `dialNode` in `core/packages/belayd/src/transport.ts`.
- **Consequences:**
  - No fixed ports, no ports in agent configs: the shim reads the endpoint file at call time, as it reads the socket path today.
  - The token's secrecy rests on the endpoint file's permissions. On Windows the file inherits the user's profile ACL, not mode 0600: UNVERIFIED.
  - The automations webhook (HTTP over a Unix socket) is not covered yet.
