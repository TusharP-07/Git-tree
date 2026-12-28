import * as ts from "typescript";

// Only fixed vocabulary, counts and locations leave the parser.
export type Decision = { question: string; yes: string; no: string; line: number };
export type Transfer = { format: string; fields?: number };

export function transfer(arg?: ts.Expression): Transfer | undefined {
  if (!arg) return;
  let value: ts.Expression | undefined = arg;
  let format = "Body";
  if (ts.isCallExpression(arg) && ts.isPropertyAccessExpression(arg.expression)
      && ts.isIdentifier(arg.expression.expression) && arg.expression.expression.text === "JSON"
      && arg.expression.name.text === "stringify") {
    format = "JSON";
    value = arg.arguments[0];
  }
  if (value && ts.isObjectLiteralExpression(value)) {
    if (format === "Body") format = "Object";
    const keys = new Set<string>();
    for (const p of value.properties) {
      if ((!ts.isPropertyAssignment(p) && !ts.isShorthandPropertyAssignment(p)) ||
          (!ts.isIdentifier(p.name) && !ts.isStringLiteral(p.name))) return { format };
      keys.add(p.name.text);
    }
    return { format, fields: keys.size };
  }
  return { format };
}

const checks = new Map([
  ["session", "Is a session present?"], ["user", "Is a user present?"],
  ["isAuthenticated", "Is the user signed in?"], ["authorized", "Is access allowed?"],
  ["isAuthorized", "Is access allowed?"], ["isAdmin", "Is the user an admin?"],
  ["success", "Did the operation succeed?"], ["ok", "Was the response OK?"],
  ["error", "Was an error reported?"], ["valid", "Is the input valid?"],
  ["isValid", "Is the input valid?"], ["paid", "Is payment marked as paid?"],
  ["paymentSuccessful", "Did the payment succeed?"]
]);

function outcome(branch?: ts.Statement): string {
  if (!branch) return "Skip this branch";
  const first = ts.isBlock(branch) ? branch.statements[0] : branch;
  if (!first) return "Empty branch";
  if (ts.isThrowStatement(first)) return "Throw an error";
  if (!ts.isReturnStatement(first)) return "Enter branch";
  const call = first.expression;
  if (!call) return "Return early";
  if (ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression)) {
    const root = call.expression.expression;
    if (ts.isIdentifier(root) && ["NextResponse", "Response"].includes(root.text) &&
        call.expression.name.text === "json") {
      const options = call.arguments[1];
      if (options && ts.isObjectLiteralExpression(options) && options.properties.length === 1) {
        const status = options.properties[0];
        if (ts.isPropertyAssignment(status) && ts.isIdentifier(status.name) && status.name.text === "status"
            && ts.isNumericLiteral(status.initializer) && /^[1-5]\d\d$/.test(status.initializer.text))
          return "Return HTTP " + status.initializer.text;
      }
      return "Return JSON";
    }
  }
  return "Return a result";
}

export function decision(node: ts.IfStatement, line: number): Decision | undefined {
  const expr = node.expression;
  const negative = ts.isPrefixUnaryExpression(expr) && expr.operator === ts.SyntaxKind.ExclamationToken;
  const check = negative ? expr.operand : expr;
  const key = ts.isIdentifier(check) ? check.text : ts.isPropertyAccessExpression(check) ? check.name.text : "";
  const question = checks.get(key);
  if (!question) return;
  const yes = outcome(node.thenStatement), no = outcome(node.elseStatement);
  if (yes === no) return;
  return { question, line, yes: negative ? no : yes, no: negative ? yes : no };
}
