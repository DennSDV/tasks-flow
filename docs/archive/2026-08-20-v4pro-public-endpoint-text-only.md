# Public Endpoint deepseek-v4-pro Image Input Measurement and Catalog Correction (2026-08-20)

A frozen record of the localization and the fix evidence of one failed run. A historical snapshot; it does not modify the long-lived documentation.

## Symptom

A deepseek-v4-pro (Max reasoning tier) session on the web profile failed the whole turn after read_image injected an image: INVALID_REQUEST, the server reported messages[N]: unknown variant `image_url`, expected `text`. Both the retry and "continue" reproduced it.

## Root cause

The rc.8 upgrade acceptance (see [2026-08-19-sdk-rc8-upgrade-validation.md](2026-08-19-sdk-rc8-upgrade-validation.md)) wrote the inputModalities of deepseek-v4-pro in the llm-deepseek catalog as [text,image] and kept it enabled, but back then only "write to the catalog -> the verdict flips" was verified, not the closed loop of a real image request.

On 2026-08-20 a direct probe against the official public endpoint https://api.deepseek.com /chat/completions (a 1x1 PNG data-URL, max_tokens 1) showed that deepseek-v4-pro and deepseek-v4-flash both return the same INVALID_REQUEST (the content part enumeration allows only text), that is, the public deployment currently does not accept image input. The native image request of rc.8 is an adapter-side capability enabled by the catalog declaration (it also covers the $DEEPSEEK_BASE_URL internal endpoint channel and the historical image unloading with maxRequestImageBytes defaulting to 20 MiB), so the catalog declaration must match the reality of the target deployment.

## Handling

- In ~/.dsh/settings.yaml the inputModalities of deepseek-v4-pro were changed back to [text] (settings.yaml.bak-v4pro-textonly-20260820090806 is the backup taken before the change), so the catalog matches the reality of the public endpoint again.
- The behavior after it takes effect: read_image is rejected quickly on the tool side of that model's session (a clear error, no more pollution of the history); the describe_image tool becomes visible to that model again; sending an image reverts to rewriting it as a describe reference.
- When the endpoint opens image input in the future, the settings card's "native image request" switch writes [text,image] back and the image is sent and received natively, with no code change.

## Known residue

- A contaminated session (its history already contains image blocks) fails fast on the adapter side with UNSUPPORTED_CONTENT when retried; that session has to switch to a model that really supports images or open a new one and analyze the image through describe_image.
- The route verdict cache of the describe-image plugin (a 10 minute TTL on success) is invalidated only through the plugin's own switch; after editing settings.yaml directly the verdict probe may keep the old value for up to 10 minutes in the worst case, while the adapter body itself reads the settings per request and is not affected by that cache.
