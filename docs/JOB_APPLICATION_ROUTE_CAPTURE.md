# Job application route capture

Job Capture 1.4.9 reports the exact selected posting and any visible application destination separately from job fields. `identityUrls` remain duplicate matching hints and never authorize a route. Extension observations are audit candidates only; the server decides route identity and keeps destinations unresolved until trusted verification or staff review.

The server controls two independent default-off switches:

- `JOB_APPLICATION_ROUTE_OBSERVATIONS_ENABLED` enables bounded observation writes, route review, and the application-route review queue.
- `JOB_APPLICATION_ROUTES_ENABLED` enables canonical route reads and dispatch. Keep it off until the route data has been backfilled and checked.

Apply migration 189, 191, and the coordinated queue binding migration before enabling either switch. Keep both off for the source-only extension package. Do not enable either switch as part of local checks or packaging.

For local source checks, run `npm test` and `npm run package` from `extensions/talentos-job-capture`. The package script reads the checked-in source and writes `outputs/talentos-job-capture-1.4.9-2026-12-16.zip`. The baseline archive and its SHA-256 are documented in the extension README.

The extension only opens a temporary inactive tab for a unique visible Apply link on the selected full posting, and only for recognized ATS hosts already authorized in the browser. It closes the tab after observing the main-frame URL. It does not fill forms, follow login gates as verified routes, or submit applications. Search cards remain unknown until the full posting is selected. Review actions approve or reject the exact current stored observation; direct destination correction and reassignment are deferred until their audited server operations are available.
