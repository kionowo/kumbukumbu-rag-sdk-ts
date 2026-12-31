# Contributing

Bug reports, documentation fixes and code are welcome. For a large change, open
an issue first.

Node 20 or later. These are the commands CI runs:

```bash
npm ci

npm run lint
npm test
npm run build
```

The tests against a real server are run by hand. They delete what their tenant
holds, so use a server made for that:

```bash
export KUMBUKUMBU_RAG_URL=http://localhost:8000 KUMBUKUMBU_RAG_API_KEY=my-key
npx jest live
```

Contributions are accepted under the [Apache License 2.0](LICENSE).
