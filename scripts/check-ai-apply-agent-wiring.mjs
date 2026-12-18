import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const sourceRoot = path.resolve("src");
const subscriptionsFile = path.resolve("src/server/services/aiApplyAgents/subscriptions.ts");
const dispatcherFile = path.resolve("src/server/services/aiApplyAgents/aiApplyOutboxDispatcher.ts");
const settingsFile = path.resolve("src/server/services/aiApplyAgents/aiApplyAgentSettings.ts");
const requiredFlows = new Map([
  ["ai_apply_posting_screener", ["ticket_routed"]],
  ["ai_apply_answer_drafter", ["agent_answer_matched"]],
  ["ai_apply_review_checker", ["worker_result_stored"]],
  ["ai_apply_receipt_matcher", ["email_triaged"]],
  ["ai_apply_fact_request_writer", ["candidate_question_requested"]],
  ["ai_apply_fact_reply_parser", ["candidate_reply_ingested"]],
]);

const sourceFiles = walk(sourceRoot).filter(file => /\.(?:ts|tsx|js|mjs)$/.test(file) &&
  !file.includes(`${path.sep}test${path.sep}`) && !file.endsWith(".d.ts"));
const parsed = new Map(sourceFiles.map(file => [file, parseFile(file)]));
const subscriptions = readSubscriptions(parsed.get(subscriptionsFile));
const dispatcher = parsed.get(dispatcherFile);
const settings = parsed.get(settingsFile);
const handlers = readRegisteredHandlers(dispatcher);
const expectedEvents = readExpectedEventTypes(dispatcher, handlers);
const producers = readProducedEventTypes(parsed, dispatcherFile);
const failures = new Set();
const agentIds = stringArray(variableArray(settings, "AI_APPLY_AGENT_IDS"));
const requiredDirectCallers = new Map([
  ["ai_apply_form_navigator", ["proposeAiApplyFormNavigation"]],
  ["account_recovery_link_selector", ["runRecoveryLinkSelector"]],
]);
const functionCalls = collectFunctionCalls(parsed);

for (const [eventType, agentIds] of subscriptions) {
  if (!producers.has(eventType)) failures.add(`subscription ${eventType} has no event producer`);
  for (const agentId of agentIds) {
    if (!handlers.has(agentId)) failures.add(`subscription ${eventType} -> ${agentId} has no registered dispatcher handler`);
    const acceptedEvents = expectedEvents.get(agentId) ?? [];
    if (!acceptedEvents.includes(eventType)) {
      failures.add(`subscription ${eventType} -> ${agentId} is absent from expectedEventTypes()`);
    }
  }
}

for (const agentId of agentIds) {
  if (agentId === "ai_apply_lab_digest") continue;
  const subscribed = [...subscriptions.values()].some(ids => ids.includes(agentId));
  const called = (requiredDirectCallers.get(agentId) ?? []).some(symbol => functionCalls.has(symbol));
  if (!subscribed && !called) failures.add(`${agentId} has neither an outbox subscription nor a direct product caller`);
}

for (const [agentId, requiredEvents] of requiredFlows) {
  const subscribedEvents = [...subscriptions]
    .filter(([, agentIds]) => agentIds.includes(agentId))
    .map(([eventType]) => eventType);
  const acceptedEvents = expectedEvents.get(agentId) ?? [];
  if (!subscribedEvents.length) failures.add(`${agentId} has no event subscription`);
  if (!handlers.has(agentId)) failures.add(`${agentId} has no registered dispatcher handler`);
  if (!acceptedEvents.length) failures.add(`${agentId} has no expectedEventTypes() entry`);
  for (const eventType of requiredEvents) {
    if (!acceptedEvents.includes(eventType)) failures.add(`${agentId} expectedEventTypes() does not accept required event ${eventType}`);
    if (!subscribedEvents.includes(eventType)) failures.add(`${agentId} expects ${eventType}, but is not subscribed to it`);
    if (!producers.has(eventType)) failures.add(`${agentId} expects ${eventType}, but no event producer emits it`);
  }
}

if (failures.size) {
  console.error([...failures].sort().map(message => `FAIL: ${message}`).join("\n"));
  process.exit(1);
}
console.log(`PASS: ${requiredFlows.size} required agent flows have subscriptions, dispatcher handlers, expected event types, and event producers.`);

function parseFile(file) {
  if (!file || !fs.existsSync(file)) throw new Error(`Required source file is missing: ${file}`);
  const text = fs.readFileSync(file, "utf8");
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

function readSubscriptions(source) {
  const object = variableObject(source, "AI_APPLY_EVENT_SUBSCRIPTIONS");
  const result = new Map();
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const eventType = propertyName(property.name);
    if (!eventType) continue;
    result.set(eventType, stringArray(property.initializer));
  }
  return result;
}

function variableArray(source, variableName) {
  let found = null;
  visit(source, node => {
    if (!ts.isVariableDeclaration(node) || node.name.getText(source) !== variableName || !node.initializer) return;
    const initializer = ts.isAsExpression(node.initializer) ? node.initializer.expression : node.initializer;
    if (ts.isArrayLiteralExpression(initializer)) found = initializer;
  });
  if (!found) throw new Error(`Array ${variableName} is missing or not an array literal.`);
  return found;
}

function collectFunctionCalls(files) {
  const result = new Set();
  for (const source of files.values()) {
    visit(source, node => {
      if (!ts.isCallExpression(node)) return;
      if (ts.isIdentifier(node.expression)) result.add(node.expression.text);
      else if (ts.isPropertyAccessExpression(node.expression)) result.add(node.expression.name.text);
    });
  }
  return result;
}

function readRegisteredHandlers(source) {
  const object = variableObject(source, "AI_APPLY_OUTBOX_HANDLERS");
  return new Set(object.properties.filter(ts.isPropertyAssignment)
    .map(property => propertyName(property.name)).filter(Boolean));
}

function readExpectedEventTypes(source, handlers) {
  let target = null;
  visit(source, node => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === "expectedEventTypes") target = node;
  });
  if (!target) {
    // Older dispatchers used one ternary: the posting screener gets ticket_routed,
    // every other registered handler gets worker_result_stored. Preserve that
    // contract as data so the checker can report the missing V2-specific flows.
    const legacy = source.getFullText().match(/item\.automation_id\s*===\s*["']ai_apply_posting_screener["']\s*\?\s*["']ticket_routed["']\s*:\s*["']worker_result_stored["']/);
    if (!legacy) return new Map();
    return new Map([...handlers].map(agentId => [agentId,
      [agentId === "ai_apply_posting_screener" ? "ticket_routed" : "worker_result_stored"]]));
  }
  let switchStatement = null;
  visit(target.body, node => { if (ts.isSwitchStatement(node)) switchStatement = node; });
  if (!switchStatement) return new Map();

  const result = new Map();
  let pendingAgentIds = [];
  for (const clause of switchStatement.caseBlock.clauses) {
    if (ts.isCaseClause(clause)) {
      const agentId = stringLiteral(clause.expression);
      if (agentId) pendingAgentIds.push(agentId);
    } else {
      pendingAgentIds = [];
    }
    for (const statement of clause.statements) {
      if (!ts.isReturnStatement(statement) || !statement.expression) continue;
      const events = stringArray(statement.expression);
      for (const agentId of pendingAgentIds) result.set(agentId, events);
      pendingAgentIds = [];
    }
  }
  return result;
}

function readProducedEventTypes(files, dispatcherPath) {
  const result = new Set();
  for (const [file, source] of files) {
    if (file === dispatcherPath) {
      // Dispatcher completions are emitted by finishOutboxWithEvent after the handler resolves.
      visit(source, node => {
        if (ts.isReturnStatement(node) && node.expression && ts.isObjectLiteralExpression(node.expression)) {
          const eventType = propertyString(node.expression, "eventType");
          if (eventType) result.add(eventType);
        }
      });
      continue;
    }
    // Some producers collect typed event inputs before passing them to the
    // transaction helper (so the source row and events commit atomically).
    // Recognize literal eventType fields in those emitter modules as well as
    // inline emitTicketEvent(tx, { ... }) calls below.
    const text = source.getFullText();
    const isTicketEventEmitter = /\bemitTicketEvent\b/.test(text) && /from\s+["'][^"']*ticketEvents["']/.test(text);
    if (isTicketEventEmitter) {
      visit(source, node => {
        if (!ts.isPropertyAssignment(node) || propertyName(node.name) !== "eventType") return;
        const eventType = stringLiteral(node.initializer);
        if (eventType) result.add(eventType);
      });
      continue;
    }
    visit(source, node => {
      if (!ts.isCallExpression(node) || !["emitTicketEvent", "emitTicketEventFromRows"].includes(calleeName(node.expression))) return;
      const input = node.arguments[1];
      if (!input || !ts.isObjectLiteralExpression(input)) return;
      const eventType = propertyString(input, "eventType");
      if (eventType) result.add(eventType);
    });
  }
  return result;
}

function variableObject(source, variableName) {
  let found = null;
  visit(source, node => {
    if (!ts.isVariableDeclaration(node) || node.name.getText(source) !== variableName || !node.initializer ||
        !ts.isObjectLiteralExpression(node.initializer)) return;
    found = node.initializer;
  });
  if (!found) throw new Error(`Object ${variableName} is missing or not an object literal.`);
  return found;
}

function stringArray(node) {
  if (!ts.isArrayLiteralExpression(node)) return [];
  return node.elements.map(stringLiteral).filter(Boolean);
}

function propertyString(object, name) {
  for (const property of object.properties) {
    if (ts.isPropertyAssignment(property) && propertyName(property.name) === name) return stringLiteral(property.initializer);
  }
  return null;
}

function propertyName(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return null;
}

function stringLiteral(node) {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : null;
}

function calleeName(expression) {
  return ts.isIdentifier(expression) ? expression.text : ts.isPropertyAccessExpression(expression) ? expression.name.text : "";
}

function visit(node, callback) {
  callback(node);
  ts.forEachChild(node, child => visit(child, callback));
}

function walk(directory) {
  return fs.readdirSync(directory).flatMap(name => {
    const file = path.join(directory, name);
    return fs.statSync(file).isDirectory() ? walk(file) : [file];
  });
}
