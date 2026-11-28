# Design

## Wiring
Forms: the search form on `apps/web/src/app/page.tsx` is a GET form; results show below it.
Navigation: none (same page).

## Data model
None.

## Contracts
`searchNotes(query: string): Note[]`.

## Failure modes
A failed read shows an error message; nothing is stored.

## Alternatives
Filter in the browser: fine for a fixture, slower for real data.

## ADR impact
None.
