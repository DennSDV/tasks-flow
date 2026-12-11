# Agent Note: Root README search discovery

Status: implemented

## Problem

The root README introduces the project after image badges and uses a long promotional paragraph. Readers looking for DSH plugins, themes, remote access, or a desktop app need a concise description and direct entry points.

## Decision

The root README puts a factual project summary before the banner, names plugins and themes in the title, and provides a use-case table linking to owning documentation. Image alternative text identifies the product and interface. Existing section anchors and installation commands remain unchanged.

The [feature-focus decision](2026-09-10-root-readme-feature-focus-and-desktop.md) remains in force: this is a presentation refinement, not a change to featured capabilities or asset ownership.

## Alternatives considered

Keyword lists and repeated promotional claims were rejected in favor of readable descriptions of actual features. HTML metadata and structured-data scripts were excluded because repository Markdown does not control GitHub page metadata.

## Consequences

The root README stays a single English document. Root documents are outside the package README gate, so validation must explicitly check their structure, local links and anchors. This improves content clarity; search indexing and ranking remain external outcomes, not verified results.
