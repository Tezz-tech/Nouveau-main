# Environment variables

## Server (`server/.env`, see `server/.env.example`)

| Variable           | Default                             | Notes                               |
| ------------------ | ----------------------------------- | ----------------------------------- |
| `NODE_ENV`         | `development`                       | `development`, `test`, `production` |
| `PORT`             | `4000`                              | API port                            |
| `CLIENT_ORIGINS`   | `http://localhost:5173`             | Comma-separated CORS allowlist      |
| `MONGODB_URI`      | `mongodb://127.0.0.1:27017/nouveau` |                                     |
| `REDIS_URL`        | `redis://127.0.0.1:6379`            |                                     |
| `LOG_LEVEL`        | `info`                              | pino level                          |
| `METAAPI_MODE`     | `mock`                              | `mock` or `live`                    |
| `PAYSTACK_MODE`    | `mock`                              | `mock` or `live`                    |
| `NOWPAYMENTS_MODE` | `mock`                              | `mock` or `live`                    |

Invalid values stop the server at boot with a readable message.
