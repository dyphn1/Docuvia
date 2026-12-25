---
role: reference
status: active
---

# Docuvia Docs

> See what a change needs you to decide, before you merge it.

Docuvia reads a change and tells the person responsible for it what they have to decide, what the change can affect, and what could not be verified. Start with [`docuvia review`](user-guide/cli/review.md).

```mermaid
graph TD
    DIFF[Branch or pull request] --> REVIEW[docuvia review]
    GRAPH[(Local graph: dependents and recorded decisions)] --> REVIEW
    REVIEW --> DECIDE[What you need to decide]
    REVIEW --> AFFECT[What it can affect]
    REVIEW --> GAP[Not verified]
```

It does not detect changed permission or security rules, or changed defaults and behaviour, and it does not infer what the author intended. The brief lists what was not checked.

The same local graph also offers code lookup for AI agents, as an add-on, through [`docuvia query`](user-guide/cli/query.md) and [`docuvia mcp`](user-guide/cli/mcp.md).

## Contents

Explore the documentation by topic:

- [System architecture](architecture/README.md)
- [Coding guidelines](guidelines/README.md)
- [User guide](user-guide/README.md)
- [Architecture decision records](adr/README.md)
- [Workflows](workflows/README.md)
- [Analysis and roadmap](analysis/roadmap-and-open-items.md)

See the [table of contents](SUMMARY.md) for the complete page list.
