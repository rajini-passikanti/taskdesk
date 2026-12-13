# PRD: Mac computer channel and a server on the Taskdesk network

Issue: https://github.com/taskdeskdev/taskdesk/issues/1468

## Problem

A Mac can join a self-hosted server on the Taskdesk network with a desktop join link. The desktop app then shows that server, but the computer never appears as connected. The server's `GET /api/mac` stays empty, so Connect your computer, Import from your computer, and Computer use cannot be set up.

The report names two symptoms:

1. The running local service stayed at `state: "off"` and `server: null` even though `server.json` already had a mesh entry and `mesh-live.json` existed. Quitting and reopening the app did not change that. A launchd kickstart made the service read the mesh proxy (`http://127.0.0.1:<port>`).
2. After that, the channel stayed `connecting` with `error: null`, and the server saw no hello and nothing pending. The WebSocket goes through the desktop app's mesh proxy.

Merged pull request #1487 already makes a rejected handshake (HTTP 403) leave `connecting` and retry. That change left the macOS service startup symptom and a full mesh join unverified. Issue #1468 is still open, and no open pull request currently covers the remaining behavior.

## Proposed solution

Keep the change in the Mac service's channel client (`server/macagent.ts`).

- While the channel is running, re-read the saved server. If the service is idle with no server and a server is now saved, connect without a service restart. If the saved address changes, including a new mesh proxy port, move the channel to that address.
- If the channel stays `connecting` for 45 seconds and never hears `pending` or `ready`, record an error, close the attempt, and retry. A handshake that opens and then gets no answer otherwise stays `connecting` with no error, which matches the report.
- Log each connection attempt as `[mac channel] connecting to <address>`. The address is the local proxy or the server URL. The proxy secret is not logged.
- Leave `TASKDESK_MAC_CHANNEL=off` off: a start while the channel is disabled does not keep looking.

The proxy secret is still read on every connect by `meshHeaders`, and it is sent only when `mesh-live.json` names the same proxy URL.

## Alternatives considered

- Restart the local service from the desktop app after a mesh join. That would pick up `server.json`, but it interrupts private sessions and still leaves an unanswered channel in `connecting`.
- Have the app write a signal file that the service watches. The saved server is already in `server.json`, so a second signal can drift from the file the channel already reads.
- Shorten the WebSocket handshake timeout only. A handshake that never completes already times out after 15 seconds. The stuck case is a channel that opened, or that never receives `pending` or `ready`.
- Change the Go mesh proxy. The local reproduction reached a test proxy and sent the secret. A proxy change would be wider than this symptom and needs a Headscale network to verify.

## Risks

- A server that takes longer than 45 seconds to answer `pending` or `ready` would be retried. Pairing and the own-code check normally answer well inside that window. A slow Headscale lookup could be retried once and then succeed.
- Moving the channel when the saved address changes drops the current socket. That is the intended behavior when the person joins or switches servers, and when the app's proxy port changes.
- The watch reads `server.json` about every 2 seconds. That is a local file read, the same file `channelServer` already reads on start and reconnect.
- This environment is Linux and has no Mac, launchd, or Taskdesk network. The unit tests cover the channel behavior against local proxies. They do not replace a Mac join.

## Security review

Network exposure: the channel still connects out from the Mac service. It does not listen. On the Taskdesk network the target remains the app's loopback proxy from `server.json`, not a new port and not a LAN bind. The watch does not open a socket of its own.

Authentication: the server still accepts `/macchannel` only through its private-network socket, and it still identifies the computer with whois. Pairing, the person's own join code, and refusal stay on the server. This change does not relax those checks, and it does not let a page supply the channel address.

Secret handling: the mesh proxy secret stays in `mesh-live.json` (mode 0600) and is sent only as `X-Taskdesk-Net` when the live URL matches the proxy the channel is dialing. The new logs print the proxy address, never the secret. A secret for one proxy port is not sent to another port or to a remote URL. Tests use repeated hex fixtures, not real secrets.

## How maintainers should review

1. Read `followSavedServer` in `server/macagent.ts`: when it reconnects, when it moves, and when it leaves a `waiting-for-ok` or `connected` channel alone.
2. Confirm the 45 second limit applies only while the state is `connecting`.
3. Confirm `TASKDESK_MAC_CHANNEL=off` still does not start the watch.
4. Run `server/macagentmesh.test.ts`, `server/macagentwait.test.ts`, `server/macagentmove.test.ts`, and the other computer-channel tests.
5. On a Mac, join a server on the Taskdesk network with a desktop join link, without kickstarting the service. `GET http://127.0.0.1:5270/api/mac` should leave `off` / `server: null`, and the server's `GET /api/mac` should show the computer as pending or connected. `~/.taskdesk/service.log` should contain `[mac channel]` lines. Then check Connect your computer, Import from your computer, and Computer use.

## Manual verification

Steps a maintainer should run on a Mac:

1. Start the desktop app with its local service, and join a self-hosted server on the Taskdesk network with a desktop join link.
2. Do not run `launchctl kickstart`. Read `GET http://127.0.0.1:5270/api/mac` on the Mac and `GET /api/mac` on the server.
3. Quit and reopen the app, and read both again.
4. Confirm Connect your computer, Import from your computer, and Computer use can see the computer.
5. Restart the app so the mesh proxy may take its saved port again, and confirm the channel returns without a service restart.

Results from this environment (Linux, 13 Dec 2026):

- A local service start with no server, followed by a saved mesh proxy, connected and sent the proxy secret. Covered by `server/macagentmesh.test.ts`.
- A proxy that accepted the channel and never answered was tried again. Covered by the same file.
- A proxy port change while the channel was up moved the channel to the new port and sent the new secret.
- The secret was not returned for a different port or a remote URL.
- `pnpm typecheck` passed.
- A real Mac join, launchd, and the Taskdesk network were not available here, so those steps were not run.

## Questions and suggestions for maintainers

- Is 45 seconds the right limit before an unanswered `connecting` channel is tried again, given the own-code check talks to Headscale?
- Should Settings › Your computer show the local channel state and the last error, so a stuck join is visible without reading `service.log`?
- Should a mesh join ask the local service to re-read the saved server immediately, in addition to the periodic check?
- Please confirm on a Mac that a desktop join reaches the server without `launchctl kickstart`.

## Follow-up

No enhancement issue was filed. Creating issues needs a GitHub account that is not available for this work. If the review wants the local channel state shown in Settings, the proposed text is:

> Show the Mac computer channel state in Settings › Your computer. When a Mac has joined a server and the channel is off, connecting, or failed, the page should show that state and the last error, so a join that never reaches the server is visible without reading the service log.
