# AGENTS.md — marketing/

This directory holds the dsh-web promo-video project: the video assets, project files and finished cuts used to present the project publicly. They are generated locally and do not enter version control. The film content and the repository code do not affect each other.

## Directory structure

One film per subdirectory, and the directory name is the film's identifier; the design drafts, scripts and assets of a project stay inside its subdirectory and do not scatter elsewhere in the repository.

## Version control

- Each film directory is written into the root [.gitignore](../.gitignore) as its own line, in the form `/marketing/<film>/`; add a line when a new film appears, so the finished cuts and the assets stay out of the repository.
- `marketing/` itself is not ignored, so a directory-level rule file like this one is committed normally.
- The `ignorePatterns` of [.oxlintrc.json](../.oxlintrc.json) already covers `marketing/`; the scripts in this directory do not take part in the repository lint.

## Boundaries

A film change touches neither `packages/`, `market/` nor `docs/`, and does not enter the release artifacts; the repository's interface screenshots belong to `docs/screenshots/`, which is unrelated to this directory.
