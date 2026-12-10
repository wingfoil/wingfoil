Feature: P2.2 (US-3-03) - wingfoil dna show
  As Jordan, I want to query and display project DNA so I understand the team architecture.

  Background:
    Given an initialized WingFoil project with a populated ".wingfoil/dna.yaml"

  Scenario: Display the full DNA
    When I run "wingfoil dna show"
    Then the output includes the sections "modules", "stacks", "team", "paths"
    And the query returns in under 1 second

  Scenario: Display a single DNA subtree
    When I run "wingfoil dna show tech_stack"
    Then only the "tech_stack" subtree is printed

  Scenario: Error - requesting a non-existent key
    When I run "wingfoil dna show nonexistent_section"
    Then the command exits with code 1 and message "no DNA key named 'nonexistent_section'"

  Scenario: Display the value at a dotted path
    Given ".wingfoil/dna.yaml" declares "project.methodology" as "Scrum"
    When I run "wingfoil dna show project.methodology"
    Then the output is "Scrum"
    And the command exits with code 0

  Scenario: Display an entry field through a quoted segment
    Given "stacks.technologies" carries an entry named "Node.js" whose "version" is "22.14+"
    When I run "wingfoil dna show 'stacks.technologies.\"Node.js\".version'"
    Then the output is "22.14+"
    And the command exits with code 0

  Scenario: A quoted segment of digits alone names an entry, a bare one is an index
    Given "stacks.technologies" carries an entry named "0" whose "category" is "probe"
    When I run "wingfoil dna show 'stacks.technologies.\"0\".category'"
    Then the output is "probe"
    When I run "wingfoil dna show stacks.technologies.0.category"
    Then the command exits with code 1 and its message says the entries of "stacks.technologies" are addressed by name, not by index

  Scenario: Error - a dotted path that reaches nothing
    When I run "wingfoil dna show project.methodology.x"
    Then the command exits with code 1 and message "no DNA key named 'project.methodology.x'"
