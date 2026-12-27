# LLM (LLM) — Provider Abstraction, Tokens, Extraction

**Current Model**:
Docuvia calls no LLM. Decisions are recorded by the agent or the person who made them
(`analyze <file> --agent-authored`). The steps that asked an LLM were removed on 2026-12-27.

## Decisions

| ID                                               | Decision                         | Status     | Notes                                                      |
| ------------------------------------------------ | -------------------------------- | ---------- | ---------------------------------------------------------- |
| [LLM-001](LLM-001-multi-provider-abstraction.md) | Multi-Provider Abstraction Layer | superseded | Carries forward legacy ADR-026; superseded by LLM-002      |
| [LLM-002](LLM-002-cliproxyapi-bridge.md)         | Bridge to CLIProxyAPI            | deprecated | Replaces in-house transport layer (Corresponds to Task #7) |
