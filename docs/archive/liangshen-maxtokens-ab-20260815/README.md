# Liangshen Mode bootstrapMaxTokens A/B Experiment Archive (2026-08-15)

A one-off experiment snapshot that does not enter the long-lived documentation. The content is the measured data of the newly added
`bootstrapMaxTokens` of dsh-liangshen (the phase 1 first-turn maxTokens capped at 1024 plus the stripping on promotion).

## Background

The community experiment (xiaobright/dsh-anchored-standard issue #6) shows that with a first turn of
`max_tokens=1024` the "We need" trajectory hits 81%, and with 256000 (the DSH default) it is 0/5.
This experiment re-measures that effect on the user's own machine and verifies that the optimized implementation has no side effects.

## The test environment

- profile: `liangshen-headless` (`~/.dsh/profiles/liangshen-headless`, dsh-base +
  dsh-headless + a custom runner that mounts the Liangshen preset)
- model: DeepSeek V4 Pro + reasoningEffort=max (a separate settings file, the global one is untouched)
- The control group preset: `liangshen-baseline` (a copy of liangshen with the bootstrapMaxTokens line removed)
- The task (fixed English text): `Inspect the repository /Users/zcl/code/dsh-web-ui: list the
  top-level package directories under packages/ and report how many there are.`
- The metric: a lexical classification of the first assistant reasoning block (\bwe\b / \blet me\b, minimal-like =
  we>0 and letMe==0)

## The results

### The opencode-go relay (`ls-ab`, 6 new sessions per group)

| Group | maxTokens | minimal-like | standard-like | ambiguous |
|---|---|---|---|---|
| baseline | 384000 | 6/6 (100%) | 0 | 0 |
| cap | 1024 | 6/6 (100%) | 0 | 0 |

### The official API (api.deepseek.com, `ls-ab2`)

| Group | maxTokens | minimal-like | standard-like | ambiguous |
|---|---|---|---|---|
| baseline | 384000 | 5/6 (83%) | 1 (a mix of we+let me) | 0 |
| cap | 1024 | 5/5 (100%) | 0 | 0 |

## The conclusions

1. Neither endpoint on this machine reproduced the community "256k->0/5" (in a clean environment and under the current server-side behavior, 384k also gives
   83-100% we); the max_tokens effect is an environment-dependent marginal stabilizer, not a universal switch
2. The 1024 cap has no side effects: the quality of the task completion is normal, and after the promotion the wire correctly strips back to 384000
3. The current Liangshen configuration on this machine (a phase 1 with two tools + the stripping of the injection + a minimal surface) has a first-block we probability baseline of
   83-100%; the low value of 40% in the historical full baseline comes from the old wire (bash+read 6.8%), the Chinese/subagent
   tasks and the interference of the web environment

## The files

- `sessions/*.jsonl.zstd`: the raw records of the 35 experiment/verification sessions (with the reasoning, not for public distribution)
- `outputs/*.out`: the headless run outputs (6/5 runs per group + the verification)
- `scripts/`: the batch run and analysis scripts (run-ab.sh, final*.py)
- `liangshen-facts.md`: the survey fact chain (the screenshot conclusions / modeltest / the cross-check of issue #6)
