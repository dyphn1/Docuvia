import {
  ARG_LONG_FLAG_PREFIX,
  ARG_SHORT_FLAG_PREFIX,
  ARG_FLAG_VALUE_SEPARATOR,
} from "../constants/arg-syntax.js";
import { CLI_ERROR_MESSAGES, UsageError } from "../constants/cli-errors.js";
import { CLI_FLAGS } from "../constants/cli-flags.js";

/**
 * A simple utility to parse argv flags and positional arguments.
 * Keeps the main CLI switch block clean.
 */
export class ArgParser {
  private args: string[];
  private parsedFlags = new Map<string, string | boolean>();
  private positionals: string[] = [];

  /**
   * @param knownFlags those that end with `=` take a value. The others do not, so what follows
   * them is an argument: `impact --ignore-uncommitted login` asks about `login`.
   */
  constructor(
    args: string[],
    private readonly knownFlags: readonly string[] = [],
  ) {
    this.args = args;
    this.parse();
  }

  private parse() {
    for (let i = 0; i < this.args.length; i++) {
      const arg = this.args[i];
      if (arg.startsWith(ARG_LONG_FLAG_PREFIX)) {
        if (arg.includes(ARG_FLAG_VALUE_SEPARATOR)) {
          const [key, ...valParts] = arg.split(ARG_FLAG_VALUE_SEPARATOR);
          this.parsedFlags.set(key, valParts.join(ARG_FLAG_VALUE_SEPARATOR));
        } else {
          // Check if next arg is a value (not starting with -)
          if (
            !this.knownFlags.includes(arg) &&
            i + 1 < this.args.length &&
            !this.args[i + 1].startsWith(ARG_SHORT_FLAG_PREFIX)
          ) {
            this.parsedFlags.set(arg, this.args[i + 1]);
            i++;
          } else {
            this.parsedFlags.set(arg, true);
          }
        }
      } else if (arg.startsWith(ARG_SHORT_FLAG_PREFIX)) {
        this.parsedFlags.set(arg, true);
      } else {
        this.positionals.push(arg);
      }
    }
  }

  public hasFlag(flag: string): boolean {
    const key = flag.endsWith(ARG_FLAG_VALUE_SEPARATOR)
      ? flag.slice(0, -1)
      : flag;
    return this.parsedFlags.has(key);
  }

  public getFlagValue(flag: string): string | undefined {
    const key = flag.endsWith(ARG_FLAG_VALUE_SEPARATOR)
      ? flag.slice(0, -1)
      : flag;
    const val = this.parsedFlags.get(key);
    return typeof val === "string" ? val : undefined;
  }

  public getPositional(index: number): string | undefined {
    return this.positionals[index];
  }

  public getAllPositionals(): string[] {
    return this.positionals;
  }

  /** `--platform=` is the one flag for which "nothing" is an answer. */
  private checkMissingValues(allowedFlags: string[]): void {
    for (const flag of allowedFlags) {
      if (!flag.endsWith(ARG_FLAG_VALUE_SEPARATOR) || !this.hasFlag(flag)) {
        continue;
      }
      const value = this.getFlagValue(flag);
      const mayBeEmpty = flag === CLI_FLAGS.PLATFORM && value === "";
      if (!value?.trim() && !mayBeEmpty) {
        throw new UsageError(
          CLI_ERROR_MESSAGES.VALUE_REQUIRED(flag.slice(0, -1)),
        );
      }
    }
  }

  /** The value of a flag that counts something, or `undefined` when it is not given. */
  public getNumber(flag: string, min: number): number | undefined {
    const raw = this.getFlagValue(flag);
    if (raw === undefined) return undefined;
    const value = Number(raw);
    if (Number.isSafeInteger(value) && value >= min) return value;
    throw new UsageError(
      CLI_ERROR_MESSAGES.NUMBER_REQUIRED(flag.slice(0, -1), min, raw),
    );
  }

  /** The value of a flag that offers a fixed choice, or `undefined` when it is not given. */
  public getChoice<T extends string>(
    flag: string,
    choices: readonly T[],
  ): T | undefined {
    const raw = this.getFlagValue(flag);
    if (raw === undefined || choices.includes(raw as T)) {
      return raw as T | undefined;
    }
    throw new UsageError(
      CLI_ERROR_MESSAGES.UNKNOWN_CHOICE(
        flag.slice(0, -1),
        raw,
        choices.join(", "),
      ),
    );
  }

  public checkUnknownFlags(allowedFlags: string[]): void {
    const allowedKeys = allowedFlags.map((f) =>
      f.endsWith(ARG_FLAG_VALUE_SEPARATOR) ? f.slice(0, -1) : f,
    );
    const unknown = Array.from(this.parsedFlags.keys()).filter(
      (k) => !allowedKeys.includes(k),
    );
    if (unknown.length > 0) {
      throw new UsageError(
        CLI_ERROR_MESSAGES.UNKNOWN_OPTIONS(unknown.join(", ")),
      );
    }
    this.checkMissingValues(allowedFlags);
  }
}
