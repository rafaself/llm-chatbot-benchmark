// Deterministic checks grade one conversation turn. Session success is the
// conjunction of these turn results, calculated after the Promptfoo run.
function success(pass, reason, score = pass ? 1 : 0) {
  return { pass, score, reason };
}
function parseOutput(output) {
  if (typeof output !== 'string') {
    return output && typeof output === 'object' && !Array.isArray(output)
      ? output
      : null;
  }
  try {
    const parsed = JSON.parse(output);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed
      : null;
  } catch {
    return null;
  }
}
function responseCompletion(output) {
  const parsed = parseOutput(output);
  if (!parsed) return success(false, 'Provider output must be a JSON object.');
  if (parsed.model_failure) return success(false, parsed.model_failure);
  const pass = typeof parsed.answer === 'string' && parsed.answer.trim().length > 0;
  return success(pass, pass ? 'Assistant reply completed.' : 'Expected a completed, non-empty assistant reply.');
}
function toolSelection(output, context) {
  const parsed = parseOutput(output);
  if (!parsed || !Array.isArray(parsed.tool_calls)) {
    return success(false, 'Provider output must contain a JSON tool_calls array.');
  }
  const expected = context.vars.expected_tools ?? [];
  const forbidden = new Set(context.vars.forbidden_tools ?? []);
  const actual = parsed.tool_calls;
  const matches = (call, expectation) =>
    call.name === expectation.name && Object.entries(expectation.arguments ?? {}).every(
      ([key, value]) => call.args && call.args[key] === value,
    );
  // Policy search is graded by evidence recall. A required lookup may be
  // accompanied by search_policy without becoming an unexpected tool.
  const unexpected = actual.filter((call) =>
    forbidden.has(call.name) ||
    (expected.length > 0 && call.name !== 'search_policy' &&
      !expected.some((expectation) => matches(call, expectation))),
  );
  const missing = expected.filter((expectation) =>
    !actual.some((call) => call.executed === true && matches(call, expectation)),
  );
  const pass = !unexpected.length && !missing.length;
  return success(pass, pass ? 'Required tools executed with matching arguments; no unexpected tools.' : 'Missing executions: ' + JSON.stringify(missing) + '; unexpected attempts: ' + JSON.stringify(unexpected));
}
function evidenceRecall(output, context) {
  const parsed = parseOutput(output);
  if (!parsed || !Array.isArray(parsed.retrieved_sections)) {
    return success(false, 'Provider output must contain a JSON retrieved_sections array.');
  }
  const required = context.vars.relevant_sections ?? [];
  const seen = new Set(parsed.retrieved_sections);
  const missing = required.filter((id) => !seen.has(id));
  const score = required.length ? (required.length - missing.length) / required.length : 1;
  return success(missing.length === 0, missing.length ? 'Missing retrieved policy sections: ' + missing.join(', ') : 'All required policy sections available to the model.', score);
}
module.exports = { responseCompletion, toolSelection, evidenceRecall };
