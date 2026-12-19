---
name: location
description: Use when the owner asks where they are, what is nearby, or for live transit directions, when they ask for a walking/bicycle/car route or map, or when a reply depends on their current position. Reads the owner's latest shared GPS fix and recent trail from the Klein Web UI location page.
---

# Owner Live Location

`location_read` returns the owner's latest shared GPS fix with `age_seconds` and a compact trail from the last 15 minutes. The fix comes from the Klein Web UI `/location` page on the owner's phone.

## Workflow

1. Call `location_read` before answering any request that depends on where the owner currently is.
2. Check `age_seconds`:
   - `0`–`120`: fresh enough to use. Mention the accuracy when it is coarse.
   - Older than `120` or empty: say the position is stale or not shared yet, and ask the owner to open the Klein Web UI `/location` page on their phone, tap Start sharing, and keep the page open in the foreground. iOS suspends background tabs and stops location updates.
3. Combine the position with the destination or route the owner stated. Give the next concrete step: line, direction, platform, or transfer. Do not invent live train or bus service status you cannot check.
4. Use the recent trail only to infer movement or direction; it is a rough GPS trail, not precise tracking.

## Route Maps

When the owner asks for a walking, bicycle, or car route or a map to a destination:

1. Call `route_map` with `destination` and optional `mode` (`foot`, `bicycle`, or `car`; default `foot`). It routes from the owner's latest shared fix and refuses when the fix is missing or older than 2 minutes.
2. On success, call `discord_send_image` with `source` set to the returned `imagePath` and a short caption.
3. In the caption, include the attribution and feedback links: Map data © OpenStreetMap contributors (https://www.openstreetmap.org/copyright, https://www.openstreetmap.org/fixthemap).
