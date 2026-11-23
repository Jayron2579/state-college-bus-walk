<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules

- Trip planning calls Google Maps (Routes + Places New) only from `requireSupabaseAuth` server functions in `src/lib/transit.functions.ts`, through the connector gateway — keeps usage-billed calls behind sign-in and keys server-side.
- Fare, ranking, grouping and polyline logic live as pure functions in `src/lib/trips.ts`; CATA local knowledge (nicknames, tips) lives in `src/lib/cata.ts` — both are unit-tested in `src/test/trip-rules.test.ts`, so change rules there, not in components.
- Keep all dated service exceptions in `SERVICE_CALENDAR` in `src/lib/cata.ts`, evaluated in America/New_York — server and browser timezones must not change local service dates.
- Return walking and bus options through the same comparison/card model; anchor departure-mode durations before labeling — display and ordering must use the same door-to-door timing.
- Resolve destination county through authenticated connector lookups with a bounded expiring cache, and read transit agencies from Routes — carrier and county scope must govern fare eligibility.
- The Google map is a lazy, client-only component (`src/components/TripMap.tsx`) loaded via `src/lib/google-maps-loader.ts` — Maps JS touches `window` and must stay out of SSR.
