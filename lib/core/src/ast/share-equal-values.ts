import type { ParsedAstFileResult } from "@workspace/contracts";

type Tree = Record<string | number, unknown>;

const LONGEST_SHARED_ARRAY = 8;

/**
 * Every call and declaration repeats its class, its scope and its kind, and a worker message makes a
 * copy of each. Keeps one instead: for TypeScript that is less than half of the memory (#624). Use
 * one instance for one batch of files.
 */
export class EqualValues {
  private readonly strings = new Map<string, string>();

  /** Changes `data` in place. Only the facts for proofs share objects: they are never written to,
   *  and get frozen later. */
  share(data: ParsedAstFileResult["data"]): void {
    const facts = new FactObjects((text) => this.shareString(text));
    for (const [key, value] of Object.entries(data)) {
      if (key === "declaredTypeFacts" || key === "callSiteShapeFacts") {
        facts.visit(value);
      } else {
        this.shareStrings(value);
      }
    }
  }

  private shareStrings(value: unknown): void {
    if (value === null || typeof value !== "object") return;
    if (Object.isFrozen(value)) return;
    const tree = value as Tree;
    for (const key in tree) {
      const child = tree[key];
      if (typeof child === "string") tree[key] = this.shareString(child);
      else this.shareStrings(child);
    }
  }

  private shareString(text: string): string {
    const known = this.strings.get(text);
    if (known !== undefined) return known;
    this.strings.set(text, text);
    return text;
  }
}

/** The equal objects of one file; positions in it rarely repeat in another one. */
class FactObjects {
  private readonly ids = new Map<unknown, number>();
  private readonly objects = new Map<string, unknown>();

  constructor(private readonly shareString: (text: string) => string) {}

  /** Returns the one to keep. The entries of a list stay separate objects. */
  visit(value: unknown): unknown {
    if (typeof value === "string") return this.shareString(value);
    if (value === null || typeof value !== "object") return value;
    // It went through here before, for example when a cache returns it again.
    if (Object.isFrozen(value)) return value;
    const content = Array.isArray(value)
      ? `[${this.visitList(value)}`
      : `{${this.visitFields(value as Tree)}`;
    if (Array.isArray(value) && value.length > LONGEST_SHARED_ARRAY)
      return value;
    const known = this.objects.get(content);
    if (known === undefined) this.objects.set(content, value);
    return known ?? value;
  }

  private visitList(list: unknown[]): string {
    let content = "";
    for (let i = 0; i < list.length; i++) {
      const shared = this.visit(list[i]);
      if (typeof shared === "string") list[i] = shared;
      content += `${this.idOf(list[i])},`;
    }
    return content;
  }

  private visitFields(tree: Tree): string {
    let content = "";
    for (const key in tree) {
      tree[key] = this.visit(tree[key]);
      content += `${key}:${this.idOf(tree[key])},`;
    }
    return content;
  }

  private idOf(value: unknown): number {
    let id = this.ids.get(value);
    if (id === undefined) {
      id = this.ids.size;
      this.ids.set(value, id);
    }
    return id;
  }
}
