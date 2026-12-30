import { SUPPORTED_LANGUAGES } from "@workspace/contracts";
import type { Node } from "web-tree-sitter";

/** A variable whose type cannot be read from this file. */
const UNKNOWN_TYPE = "";
/** `a.b.c` and `x := y.f()` lead from one expression to the next; generated code can go on. */
const MAX_DEPTH = 64;

interface Variable {
  name: string;
  type: string;
  /** Where it is visible in its block. */
  from: number;
  to: number;
}

/** With `result`, the type of that result of a call that returns several. */
type TypeOf = (expression: Node | null, result?: number) => string;

interface Syntax {
  /** Nodes that limit how far a variable is visible. */
  readonly scopes: ReadonlySet<string>;
  readonly fieldAccess: string;
  /** The variables that a node declares; `typeOf` reads the type of an expression. */
  declared(node: Node, typeOf: TypeOf): Array<{ name: string; type: string }>;
  /** The type of an expression that creates a value, such as `T{}` or `T::new()`. */
  created(expression: Node): string;
  typeName(type: Node | null): string;
  /** The name of a struct, and the node that holds its fields. */
  struct(node: Node): { name: string; body: Node } | undefined;
  readonly structType: string;
  /** The nodes that declare any type. */
  readonly typeTypes: string[];
  readonly functionTypes: string[];
  /** The type that a method belongs to; empty for a function. */
  ownerOf(fn: Node): string;
  /** The types that a function returns. */
  results(fn: Node): string[];
}

const CRATE_PREFIX = /^crate::/;

const fieldText = (node: Node, field: string) =>
  node.childForFieldName(field)?.text ?? "";
const named = (node: Node | null): Node[] =>
  (node?.namedChildren ?? []).filter((child): child is Node => child !== null);

const GO: Syntax = {
  scopes: new Set([
    "source_file",
    "function_declaration",
    "method_declaration",
    "func_literal",
    "block",
    "if_statement",
    "for_statement",
    "expression_switch_statement",
    "type_switch_statement",
    "expression_case",
    "type_case",
    "default_case",
    "communication_case",
  ]),
  fieldAccess: "selector_expression",
  declared(node, typeOf) {
    switch (node.type) {
      case "parameter_declaration":
        return namesIn(node, "name").map((name) => ({
          name,
          type: GO.typeName(node.childForFieldName("type")),
        }));
      case "variadic_parameter_declaration":
        return unknown(namesIn(node, "name"));
      case "var_spec": {
        const type = GO.typeName(node.childForFieldName("type"));
        const values = named(node.childForFieldName("value"));
        return namesIn(node, "name").map((name, index) => ({
          name,
          type: type || typeOf(values[index] ?? null),
        }));
      }
      case "short_var_declaration": {
        const values = named(node.childForFieldName("right"));
        return named(node.childForFieldName("left")).map((left, index) => ({
          name: left.text,
          type:
            values.length === 1
              ? typeOf(values[0], index)
              : typeOf(values[index] ?? null),
        }));
      }
      case "range_clause":
      case "receive_statement":
        return unknown(identifiers(node.childForFieldName("left")));
      case "type_switch_statement":
        return unknown(identifiers(node.childForFieldName("alias")));
      default:
        return [];
    }
  },
  created(expression) {
    const value =
      expression.type === "unary_expression"
        ? expression.childForFieldName("operand")
        : expression;
    return value?.type === "composite_literal"
      ? GO.typeName(value.childForFieldName("type"))
      : UNKNOWN_TYPE;
  },
  typeName(type) {
    switch (type?.type) {
      case "pointer_type":
        return GO.typeName(named(type)[0] ?? null);
      case "generic_type":
        return GO.typeName(type.childForFieldName("type"));
      case "type_identifier":
      case "qualified_type":
        return type.text;
      default:
        return UNKNOWN_TYPE;
    }
  },
  structType: "type_spec",
  struct(node) {
    const type = node.childForFieldName("type");
    return type?.type === "struct_type"
      ? { name: fieldText(node, "name"), body: type }
      : undefined;
  },
  typeTypes: ["type_spec", "type_alias"],
  functionTypes: ["function_declaration", "method_declaration"],
  ownerOf(fn) {
    const [receiver] = named(fn.childForFieldName("receiver"));
    return GO.typeName(receiver?.childForFieldName("type") ?? null);
  },
  results(fn) {
    const result = fn.childForFieldName("result");
    if (result?.type !== "parameter_list") return [GO.typeName(result)];
    return named(result).flatMap((each) => {
      const type = GO.typeName(each.childForFieldName("type"));
      return namesIn(each, "name").length > 1
        ? namesIn(each, "name").map(() => type)
        : [type];
    });
  },
};

const RUST: Syntax = {
  scopes: new Set([
    "source_file",
    "function_item",
    "closure_expression",
    "block",
    "if_expression",
    "while_expression",
    "for_expression",
    "match_arm",
    "mod_item",
  ]),
  fieldAccess: "field_expression",
  declared(node, typeOf) {
    switch (node.type) {
      case "parameter":
      case "let_declaration": {
        const type = RUST.typeName(node.childForFieldName("type"));
        return inPattern(
          node.childForFieldName("pattern"),
          type || typeOf(node.childForFieldName("value")),
        );
      }
      case "closure_parameters":
        return unknown(
          named(node)
            .filter(({ type }) => type !== "parameter")
            .flatMap(identifiers),
        );
      case "for_expression":
      case "match_arm":
      case "let_condition":
        return inPattern(node.childForFieldName("pattern"), UNKNOWN_TYPE);
      case "static_item":
      case "const_item":
        return [
          {
            name: fieldText(node, "name"),
            type: RUST.typeName(node.childForFieldName("type")),
          },
        ];
      default:
        return [];
    }
  },
  created(expression) {
    if (expression.type === "reference_expression") {
      const value = expression.childForFieldName("value");
      return value ? RUST.created(value) : UNKNOWN_TYPE;
    }
    if (expression.type === "struct_expression") {
      return RUST.typeName(expression.childForFieldName("name"));
    }
    // By convention these return the type itself; other functions often return a `Result`.
    const created = /^((?:\w+::)*[A-Z]\w*)::(?:new|default)$/.exec(
      expression.type === "call_expression"
        ? fieldText(expression, "function")
        : "",
    );
    return created?.[1] ?? UNKNOWN_TYPE;
  },
  typeName(type) {
    switch (type?.type) {
      case "reference_type":
        return RUST.typeName(type.childForFieldName("type"));
      case "generic_type": {
        const name = RUST.typeName(type.childForFieldName("type"));
        // A method call goes through these to the value inside.
        return ["Box", "Rc", "Arc"].includes(name)
          ? RUST.typeName(named(type.childForFieldName("type_arguments"))[0])
          : name;
      }
      case "type_identifier":
      case "scoped_type_identifier":
        return type.text;
      default:
        return UNKNOWN_TYPE;
    }
  },
  structType: "struct_item",
  struct(node) {
    const body = node.childForFieldName("body");
    return body ? { name: fieldText(node, "name"), body } : undefined;
  },
  typeTypes: ["struct_item", "enum_item", "union_item", "type_item"],
  functionTypes: ["function_item"],
  ownerOf(fn) {
    const block = fn.parent?.parent;
    return block?.type === "impl_item"
      ? RUST.typeName(block.childForFieldName("type"))
      : "";
  },
  results(fn) {
    const type = RUST.typeName(fn.childForFieldName("return_type"));
    return [type === "Self" ? RUST.ownerOf(fn) : type];
  },
};

const SYNTAX_BY_LANGUAGE: ReadonlyMap<string, Syntax> = new Map([
  [SUPPORTED_LANGUAGES.GO, GO],
  [SUPPORTED_LANGUAGES.RUST, RUST],
]);

function unknown(names: string[]): Array<{ name: string; type: string }> {
  return names.map((name) => ({ name, type: UNKNOWN_TYPE }));
}

function namesIn(node: Node, field: string): string[] {
  return node.childrenForFieldName(field).flatMap((child) => child?.text ?? []);
}

function identifiers(node: Node | null): string[] {
  if (!node) return [];
  return node
    .descendantsOfType(["identifier", "shorthand_field_identifier"])
    .flatMap((each) => each?.text ?? []);
}

/** `x`, `mut x` and `ref x` have the type of the value; the names in `Some(x)` do not. */
function inPattern(pattern: Node | null, type: string) {
  const names = identifiers(pattern);
  const isWhole =
    pattern?.type === "identifier" ||
    pattern?.type === "mut_pattern" ||
    pattern?.type === "ref_pattern";
  return isWhole ? names.map((name) => ({ name, type })) : unknown(names);
}

/**
 * Reads the types of variables in one Go or Rust file, so that `builder.add()` leads to the `add`
 * of that type and not to one with the same name (#713, #718).
 */
export class ReceiverTypes {
  private readonly variables = new Map<number, Map<string, Variable[]>>();
  private localTypes: ReadonlySet<string> | undefined;
  private depth = 0;
  private fieldsByStruct: Map<string, Map<string, string>> | undefined;
  private resultsByFunction: Map<string, string[]> | undefined;

  private constructor(
    private readonly root: Node,
    private readonly syntax: Syntax,
  ) {}

  public static for(root: Node, language: string): ReceiverTypes | undefined {
    const syntax = SYNTAX_BY_LANGUAGE.get(language);
    return syntax && new ReceiverTypes(root, syntax);
  }

  /** The type of `a` in the callee `a.f`: empty when `a` is a variable of an unknown type, and
   *  undefined when nothing here declares `a`, so that it can be a package. */
  public receiverTypeOf(callee: Node): string | undefined {
    if (this.syntax === GO && callee.type === "identifier") {
      // A variable that holds a function hides the function of the package.
      const isVariable = this.typeOfVariable(callee) !== undefined;
      return isVariable ? UNKNOWN_TYPE : undefined;
    }
    if (callee.type !== this.syntax.fieldAccess) return undefined;
    const receiver = named(callee)[0];
    if (!receiver) return undefined;
    if (receiver.type === "self") return this.selfTarget(callee);
    const type =
      receiver.type === "identifier"
        ? this.typeOfVariable(receiver)
        : this.typeOf(receiver);
    // A type declared in a function hides one of the file, which the graph knows.
    return type && this.typesInFunctions().has(type) ? UNKNOWN_TYPE : type;
  }

  private selfTargets?: Map<string, string>;
  private readonly traitMethods = new Map<string, string>();

  /** Where `self.f()` leads when the type has no `f` of its own in this file: a default method of a
   *  trait, or the target of an alias or a `Deref`. */
  private selfTarget(callee: Node): string | undefined {
    const owner = this.selfTypeAt(callee);
    if (!owner) return undefined;
    const member = fieldText(callee, "field");
    // Its own method: the graph names it without the path of the module.
    if (this.results().has(owner + "." + member))
      return owner.split("::").pop();
    this.selfTargets ??= this.indexSelfTargets();
    return (
      this.traitMethods.get(owner + "." + member) ?? this.selfTargets.get(owner)
    );
  }

  private indexSelfTargets() {
    const aliases = this.indexAliases();
    const targets = new Map(aliases);
    for (const impl of this.root.descendantsOfType("impl_item")) {
      if (!impl) continue;
      const trait = RUST.typeName(impl.childForFieldName("trait")).replace(
        /^self::/,
        "",
      );
      const type = RUST.typeName(impl.childForFieldName("type"));
      if (!trait || !type) continue;
      if (trait.split("::").pop() !== "Deref") {
        this.indexTraitDefaults(type, trait);
        continue;
      }
      const target = named(impl.childForFieldName("body")).find(
        (item) =>
          item.type === "type_item" && fieldText(item, "name") === "Target",
      );
      if (!target) continue;
      const to = RUST.typeName(target.childForFieldName("type"));
      targets.set(
        type,
        targets.has(type)
          ? UNKNOWN_TYPE
          : (aliases.get(to.replace(CRATE_PREFIX, "")) ?? to),
      );
    }
    return targets;
  }

  private indexAliases() {
    const aliases = new Map<string, string>();
    for (const alias of named(this.root)) {
      if (alias.type !== "type_item") continue;
      const type = RUST.typeName(alias.childForFieldName("type"));
      if (type) aliases.set(fieldText(alias, "name"), type);
    }
    const targets = new Map<string, string>();
    for (const [name, type] of aliases) {
      const seen = new Set([name]);
      let target = type;
      // Only to find the next alias: a type keeps its `crate::`, or it would be looked for in
      // the module of this file.
      let next = target.replace(CRATE_PREFIX, "");
      while (aliases.has(next) && !seen.has(next)) {
        seen.add(next);
        target = aliases.get(next)!;
        next = target.replace(CRATE_PREFIX, "");
      }
      if (!seen.has(next)) targets.set(name, target);
    }
    return targets;
  }

  private indexTraitDefaults(type: string, trait: string) {
    const declaration = named(this.root).find(
      (item) => item.type === "trait_item" && fieldText(item, "name") === trait,
    );
    if (!declaration) return;
    for (const method of named(declaration.childForFieldName("body"))) {
      if (method.type !== "function_item") continue;
      const key = type + "." + fieldText(method, "name");
      this.traitMethods.set(
        key,
        this.traitMethods.has(key) ? UNKNOWN_TYPE : trait,
      );
    }
  }

  private typesInFunctions(): ReadonlySet<string> {
    this.localTypes ??= new Set(
      this.root
        .descendantsOfType(this.syntax.functionTypes)
        .flatMap((fn) => fn?.descendantsOfType(this.syntax.typeTypes) ?? [])
        .flatMap((type) => (type ? fieldText(type, "name") : [])),
    );
    return this.localTypes;
  }

  private typeOf(expression: Node | null, result = 0): string {
    if (!expression || this.depth >= MAX_DEPTH) return UNKNOWN_TYPE;
    this.depth++;
    try {
      return this.readType(expression, result);
    } finally {
      this.depth--;
    }
  }

  private readType(expression: Node, result: number): string {
    switch (expression.type) {
      case "self":
        return "Self";
      case "identifier":
        return this.typeOfVariable(expression) ?? UNKNOWN_TYPE;
      case this.syntax.fieldAccess:
        return this.typeOfField(expression);
      case "call_expression":
        return (
          this.returned(expression.childForFieldName("function"), result) ??
          this.syntax.created(expression)
        );
      default:
        return this.syntax.created(expression);
    }
  }

  /** What a function of this file returns: `f()`, `a.f()` or `Type::f()`. */
  private returned(callee: Node | null, result: number): string | undefined {
    const name = callee && this.functionName(callee);
    const results = name ? this.results().get(name) : undefined;
    return results && (results[result] ?? UNKNOWN_TYPE);
  }

  private functionName(callee: Node): string | undefined {
    if (callee.type === this.syntax.fieldAccess) {
      const [object = null, method] = named(callee);
      return this.memberKey(this.typeOf(object), method?.text, callee);
    }
    return callee.type === "scoped_identifier"
      ? this.memberKey(
          fieldText(callee, "path"),
          fieldText(callee, "name"),
          callee,
        )
      : callee.text;
  }

  private memberKey(type: string, member: string | undefined, at: Node) {
    const owner = type === "Self" ? this.selfTypeAt(at) : type;
    return owner && member ? `${owner}.${member}` : undefined;
  }

  private results(): Map<string, string[]> {
    if (this.resultsByFunction) return this.resultsByFunction;
    this.resultsByFunction = new Map();
    const { functionTypes } = this.syntax;
    for (const fn of this.root.descendantsOfType(functionTypes)) {
      if (!fn) continue;
      const owner = this.syntax.ownerOf(fn);
      const name = fieldText(fn, "name");
      const key = owner ? `${owner}.${name}` : name;
      const results = this.syntax.results(fn);
      // Two functions with the name, for example in two modules: which one is meant is unknown.
      this.resultsByFunction.set(
        key,
        this.resultsByFunction.has(key) ? [] : results,
      );
    }
    return this.resultsByFunction;
  }

  private typeOfField(access: Node): string {
    const [object = null, field] = named(access);
    const type = this.typeOf(object);
    const struct = type === "Self" ? this.selfTypeAt(access) : type;
    return (
      this.fields()
        .get(struct)
        ?.get(field?.text ?? "") ?? UNKNOWN_TYPE
    );
  }

  private selfTypeAt(node: Node): string {
    let current = node.parent;
    while (current && current.type !== "impl_item") current = current.parent;
    return this.syntax.typeName(current?.childForFieldName("type") ?? null);
  }

  private typeOfVariable(identifier: Node): string | undefined {
    const position = identifier.startIndex;
    const name = identifier.text;
    let scope: Node | null = identifier.parent;
    while (scope) {
      if (this.syntax.scopes.has(scope.type)) {
        const isFile = scope.id === this.root.id;
        const found = this.variablesOf(scope)
          .get(name)
          ?.filter(
            ({ from, to }) => isFile || (from <= position && position < to),
          )
          .at(-1);
        if (found) return found.type;
      }
      scope = scope.parent;
    }
    return undefined;
  }

  private variablesOf(scope: Node): Map<string, Variable[]> {
    const known = this.variables.get(scope.id);
    if (known) return known;
    const variables = new Map<string, Variable[]>();
    // Set first: reading the type of `x := x.y` asks for the variables before it.
    this.variables.set(scope.id, variables);
    // What `if let` binds is not visible in `else`.
    const to =
      this.syntax === RUST
        ? (scope.childForFieldName("consequence") ?? scope).endIndex
        : scope.endIndex;
    // The variable of a `for` or a `match` arm is visible in the node itself.
    this.declare(scope, scope.startIndex, to, variables);
    // No recursion: an expression can be nested deeper than the stack allows.
    const nodes = named(scope).reverse();
    for (let node = nodes.pop(); node; node = nodes.pop()) {
      if (this.syntax.scopes.has(node.type)) continue;
      this.declare(node, node.endIndex, to, variables);
      nodes.push(...named(node).reverse());
    }
    return variables;
  }

  private declare(
    node: Node,
    from: number,
    to: number,
    variables: Map<string, Variable[]>,
  ): void {
    const declared = this.syntax.declared(node, (value, result) =>
      this.typeOf(value, result),
    );
    for (const { name, type } of declared) {
      const all = variables.get(name) ?? [];
      all.push({ name, type, from, to });
      variables.set(name, all);
    }
  }

  private fields(): Map<string, Map<string, string>> {
    if (this.fieldsByStruct) return this.fieldsByStruct;
    this.fieldsByStruct = new Map();
    for (const node of this.root.descendantsOfType(this.syntax.structType)) {
      const struct = node && this.syntax.struct(node);
      if (!struct) continue;
      const fields = new Map<string, string>();
      for (const field of struct.body.descendantsOfType("field_declaration")) {
        if (!field) continue;
        const type = this.syntax.typeName(field.childForFieldName("type"));
        for (const name of namesIn(field, "name")) fields.set(name, type);
      }
      this.fieldsByStruct.set(struct.name, fields);
    }
    return this.fieldsByStruct;
  }
}
