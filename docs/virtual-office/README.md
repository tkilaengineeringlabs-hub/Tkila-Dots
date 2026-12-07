# Virtual Office V1

Presentation module in `src/client/virtual-office`. Phaser 3 is loaded lazily. React owns agent bindings, office choice and the side panel; Phaser owns sprites, camera, depth and A* movement. No AI provider or credential is added to the client. No DeskRPG, Hermes or GLB dependency.

## Stages

1. Classic Office, original PNG sprites for YEVRA, LOBO, TESLA, ALBERT, CURIE and EDISON, isometric floor, depth, camera and navigation.
2. Six office cards, distinct furniture distributions, local persistence and room switching.
3. Agent ID binding, existing task composer and conversation navigation, state synchronization and verification.

All assets are original integer-grid raster drawings under the repository MIT license. Rebuild with `python3 scripts/generate-office-assets.py`. Each character sheet is 320×192: four directions, ten 32×48 frames per direction. Frames: standing 0–1, walking 1–4, seated 5, working 6–7, talking 8–9. Furniture blocks occupied tiles; other agents block navigation. Movement is visual only and does not invoke an agent. Room switches reset visual positions, never backend state.

## Existing backend integration

Receives the App's real `/state` and `/workspace` snapshots (existing three-second refresh). Names match automatically; explicit ID bindings persist locally. Unbound characters are decorative and cannot execute tasks. Running tasks animate work, approval waits display a conversation gesture, paused agents stand, idle agents sit. These are presentation mappings, not claims of actual speech or physical activity. All six sprites remain available even if the workspace has fewer agents. Task assignment uses the existing TaskComposer and its original server authorization. Conversations open the existing Chat. Recent activity is based on real task updates, not fabricated events.

## Missing contracts / scope

The public Dot and WorkspaceState types expose no AI model name or live conversational speech event. The panel explicitly reports model as unavailable; no model is guessed. A future sanitized read contract could add `Dot.runtime?: { providerLabel: string; modelLabel: string }` and authenticated events `{ dotId, type: 'speaking' | 'idle', at }`, with no provider credentials. The office must consume those from the existing runtime, never create another runner. The conversation section lists existing threads and opens the existing conversation UI; it does not duplicate message transport.

The owner reference image was not attached in this session. Generated sprites are a V1 original interpretation of the written art direction; art approval against the actual reference remains pending. Office themes currently share a furniture sprite library, with different maps, layouts and floor tints. Science/engineering use lab benches; specialty equipment can be expanded later.

## Manual validation

Open Virtual Office from primary navigation, review all six cards, enter each room, bind characters to existing agents, select from sprites or accessible roster, assign a task and open a conversation. Drag to pan; wheel/buttons zoom; click an empty tile after selecting a character to walk. Check both appearance modes and fullscreen. Local storage failure is tolerated. Screenshots under this folder use clearly labeled isolated fixture data, without real executions.
