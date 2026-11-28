# API

All endpoints are under `/api`. Errors share one shape:
`{ "error": { "code", "message", "details?", "requestId" } }`.

| Method | Path          | Auth | Description                                         |
| ------ | ------------- | ---- | --------------------------------------------------- |
| GET    | `/api/health` | none | Service states (mongo, redis) and integration modes |
