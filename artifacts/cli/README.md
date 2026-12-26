# Docuvia

> See what a change needs you to decide, before you merge it.

Docuvia reads a change and tells the person responsible for it what they have to decide, what the change can affect, and what could not be verified. It runs locally and quotes the file and line behind each decision.

You need Node.js 22 or newer and Git 2.30 or newer. Your project can be in any language.

```bash
npm install -g docuvia

docuvia init --platform=claude   # once per repository
docuvia review main              # what your branch needs decided
docuvia impact src/auth.ts       # what depends on a file or symbol
docuvia doctor                   # when something does not work
```

`docuvia --help` lists all commands.

- [What it finds, and what it does not](https://github.com/dyphn1/Docuvia#readme)
- [Guide to every command](https://github.com/dyphn1/Docuvia/blob/main/docs/gitbook/user-guide/cli.md)
- [Report a problem](https://github.com/dyphn1/Docuvia/issues)

MIT license
