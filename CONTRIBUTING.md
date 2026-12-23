# Contributing

Thanks for improving `agent-channel-kit`.

## Development

```sh
npm install
npm run check
```

`npm run check` runs the TypeScript check, tests and build.

## Public-content rule

This repository is public. Before adding code, docs, fixtures, screenshots or logs, remove all
non-public information:

- Do not include employer, company or organization names, internal product or project names,
  team names or internal ticket identifiers.
- Do not include customer or user data, real chat transcripts, real screenshots, internal URLs,
  private hostnames, secrets, tokens, credentials, `.env` files or production logs.
- Use only invented fixtures and local, disposable test data.
- Do not copy code, tests or comments from private repositories. Reimplement behavior from
  public specifications and public SDKs.
- Keep the `providerData` escape hatch out of examples and model-visible prompts.

When in doubt, leave it out. Reviewers should reject changes that cannot be explained from
public sources.

## Quality bar

- Keep the core independent of any provider SDK.
- Keep provider-specific fields inside that provider's subpath.
- Add tests for new message shapes, callback handling and renderer behavior.
- Prefer deterministic tests; never require real credentials or network access.
