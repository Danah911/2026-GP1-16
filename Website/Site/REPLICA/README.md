# REPLICA website

See ../../README.md for setup, model registration and hosting.

server.mjs handles routes and sessions; store.mjs manages PostgreSQL transactions; clinical.mjs and assessments.mjs handle clinical records; forecast-client.mjs builds model requests; progression.mjs calculates recorded change. Page templates are in views.mjs, clinical-pages.mjs and workspace-pages.mjs. public/ contains browser behavior and styles. admin/ contains administrator-only account tools.

Use npm.cmd ci, npm.cmd start, npm.cmd test and npm.cmd run test:integration from this directory.
