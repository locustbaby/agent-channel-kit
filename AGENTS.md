# Repository rules

Follow `CONTRIBUTING.md`.

## Public-content rule

This is a public repository. Never add employer or organization names, internal project names,
customer data, internal URLs or hostnames, real credentials, production logs, real screenshots,
or internal ticket references. Use synthetic fixtures only. Do not copy code or tests from
private repositories.

## Architecture rules

- `src/index.ts` and `src/channel.ts` must not import a provider SDK.
- Provider-specific behavior belongs in `src/<provider>/`.
- `Channel` is the provider extension point; application code should depend on it rather than
  provider SDK event types.
- Provider messages are normalized at the adapter boundary.
- Provider-native payloads must remain an explicit escape hatch, not the default API.
- Run `npm run check` after changes.
