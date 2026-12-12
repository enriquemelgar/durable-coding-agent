# Grounded test-case generation

## Goal

Create test cases from Jira requirements without inventing screens, buttons, workflows, or product behavior.

## Procedure

1. Read the Jira issue through `get_jira_requirement`.
2. Require explicit acceptance criteria; stop if none exist.
3. Generate a draft only from the issue and approved repository/UI evidence.
4. Add an exact evidence quote to every step.
5. Never infer that a button, page, field, or login flow exists from generic conventions.
6. Use `publish_zephyr_test_cases` only after the draft is grounded.
7. Ask the coverage judge to classify each case as unit, API, integration, E2E, or manual.
8. Create explicit automation tasks with status and evidence for the selected coverage.
9. Treat validation rejection as a stop condition, not something to work around.
10. Check for an existing external ID before creating a Zephyr test case.

A missing product fact is an explicit unknown. Ask for clarification or report the gap instead of filling it with an assumption.
