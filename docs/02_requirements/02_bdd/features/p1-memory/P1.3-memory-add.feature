Feature: P1.3 (US-4-01) - wingfoil memory add
  As Morgan, I want to create/add a document to Memory in draft state so conventions
  are git-backed and discoverable.

  Background:
    Given an initialized WingFoil project
    And the Memory type "decision" is defined in ".wingfoil/memory.yaml" with initial state "draft" and path "docs/memory/decision/{id}.md"

  # task-259 (bug-256): a document is written at the path its type declares, resolved against the project
  # root (task-017, task-172); only the type templates sit in ".wingfoil/memory/templates/".
  Scenario: Add a new Memory document in draft state
    When I run "wingfoil memory add --type decision --title 'Use PostgreSQL'"
    Then a Memory file is created under "docs/memory/decision/"
    And its frontmatter contains "status: draft" and a generated unique id
    And the command exits with code 0 and prints the new document id

  Scenario: Error - adding a document of an undefined type
    When I run "wingfoil memory add --type unicorn --title 'X'"
    Then no file is created
    And the command exits with code 1 and message "unknown memory type 'unicorn' (not defined in memory.yaml)"

  Scenario: Error - missing required title
    When I run "wingfoil memory add --type decision"
    Then no file is created
    And the command exits with code 2 and message "missing required argument: --title"

  # dl-101 §2 (a), Action 3 (task-128; bug-087, bug-162): the number is the highest taken on any
  # local branch, remote-tracking ref or the working tree, plus one — never a count of one checkout.
  Scenario: The generated id skips a number already taken on another ref
    Given the Memory type "decision" has the id pattern "decision-{n}-{slug}"
    And "decision-001" and "decision-003" are committed on the current branch
    And "decision-004" is committed only on another local branch
    And "decision-005" is committed only on a remote-tracking ref
    When I run "wingfoil memory add --type decision --title 'Use Redis'"
    Then the new document's id is "decision-006-use-redis"
    And the command exits with code 0

  # spec-001 placeholder table, {date} and {author} rows (task-163; bug-158): both tokens take the
  # values the add commit itself records, so the id and its commit cannot disagree.
  Scenario: The {date} and {author} tokens come from the add commit's author date and name
    Given the Memory type "decision" has the id pattern "decision-{date}-{author}-{slug}"
    And the git author name is "Ada Lovelace"
    And GIT_AUTHOR_DATE is "2026-09-29T23:30:00-02:00"
    When I run "wingfoil memory add --type decision --title 'Use Redis'"
    Then the new document's id is "decision-20260930-ada-lovelace-use-redis"
    And the add commit's author is "Ada Lovelace" and its author date is that instant
    And the command exits with code 0

  # dl-212 D1, spec-018 §2 (task-334): a commit an agent causes names the agent as its co-author, written by the
  # verb itself in the trailer paragraph, after WingFoil-Version:; outside an agent's session nothing changes.
  Scenario: An add run in an agent's session carries the agent's trailers
    Given the committed dna.yaml declares the team.agents entry "Claude" with email "noreply@anthropic.com" and adapter "claude-code"
    And the session is marked by the variable CLAUDE_CODE_CHILD_SESSION
    When I run "wingfoil memory add --type decision --title 'Use Redis' --ai-model m-1"
    Then the add commit's final paragraph ends with "Co-Authored-By: Claude <noreply@anthropic.com>" and "AI-Model: m-1", after its "WingFoil-Version:" line
    And the command exits with code 0

  Scenario: An add outside an agent's session carries no agent trailer
    Given no agent marker is present
    When I run "wingfoil memory add --type decision --title 'Use Redis'"
    Then the add commit carries no "Co-Authored-By:" and no "AI-Model:" line
    And the command exits with code 0

  Scenario: Error - an add in an agent's session names an unknown team.agents entry
    Given the committed dna.yaml declares the team.agents entry "Claude" only
    And the variable WINGFOIL_AGENT is "Nobody"
    When I run "wingfoil memory add --type decision --title 'Use Redis'"
    Then no file is created
    And the command exits with code 1 and message "unknown team.agents entry 'Nobody' (from WINGFOIL_AGENT): the committed dna.yaml declares Claude"

  # task-395 (bug-215, dl-189): the counter counts only numbers a {n} produced.
  Scenario: The counter ignores an 8-digit date left by an earlier id_pattern
    Given the type "bug" has the id_pattern "bug-{n}-{slug}"
    And the committed file "bug-20261005-dated.md" and no other bug
    When I run "wingfoil memory add --type bug --title 'Numbered one'"
    Then the new document's id is "bug-001-numbered-one"
    And the command exits with code 0

  # task-395 (bug-229): a field the type declares in `references` must name a committed element.
  Scenario: Error - a release-line value that names no release-line is refused
    Given the committed release-line "rl-v1" has the version "v1"
    When I run "wingfoil memory add --type release --title 'A release' --set kind=patch --set version=v0.9.9 --set release-line=v9"
    Then no file is created and no commit is written
    And the command exits with code 1 and message '--set release-line: no committed release-line has version "v9" (known: v1)'

  # task-395 (bug-277, dl-189): the {slug} token holds at most 40 characters.
  Scenario: A long title gives a bounded slug and the whole title stays in the document
    Given the type "bug" has the id_pattern "bug-{n}-{slug}"
    When I run "wingfoil memory add --type bug --title" with a title of 50 words "word"
    Then the new document's id is "bug-001-word-word-word-word-word-word-word-word"
    And the document's title is the whole title
    And the command exits with code 0

  Scenario: Error - a title whose first word cannot fit in the slug is refused
    Given the type "bug" has the id_pattern "bug-{n}-{slug}"
    When I run "wingfoil memory add --type bug" with a title whose first word has 41 letters
    Then no file is created
    And the command exits with code 2 and message "invalid flag value: --title starts with a word of 41 characters once slugged; the {slug} token holds at most 40"
