# Changelog Fragments

Never edit `CHANGELOG.md` directly.

For every user-visible change (new feature, behavior change, fix, deprecation,
removal, or security fix), add a fragment file `changelog.d/<branch-name>.md`:

```text
type: added|changed|deprecated|removed|fixed|security
requirements: REQ-EXAMPLE-001

One to three plain sentences written for end users, not developers.
```

Notes:
- The `requirements:` line is optional; omit it if no requirement ID applies.
- Leave one blank line after the header lines before the summary text.
- For a source change with no user-visible effect (refactoring, tooling, CI),
  use `type: internal` with one sentence for maintainers; it is omitted from
  release notes.
- Test-only and docs-only changes do not require a changelog fragment.
