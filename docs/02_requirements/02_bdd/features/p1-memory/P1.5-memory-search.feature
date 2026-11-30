Feature: P1.5 (US-1-08) - wingfoil memory search
  As Alex, I want to query Memory by keyword and metadata so I find relevant decisions
  without scanning all documents.

  Background:
    Given an initialized WingFoil project
    And Memory contains a document titled "API design" tagged "architecture"

  Scenario: Find a decision by keyword
    When I run "wingfoil memory search api"
    Then the results include the document titled "API design"
    And the query returns in under 1 second

  Scenario: Filter results by metadata tag
    When I run "wingfoil memory search --tag architecture"
    Then every returned document has the tag "architecture"

  Scenario: Error - query with no matches
    When I run "wingfoil memory search nonexistentkeyword"
    Then zero results are returned
    And the command exits with code 0 and message "no documents matched the query"

  Scenario: Edge - a Memory file that cannot be read
    Given a Memory file "task-002-broken.md" whose frontmatter is not valid YAML
    When I run "wingfoil memory search api"
    Then the results include the document titled "API design"
    And the command exits with code 0
    And a warning "W_MEMORY_UNREADABLE" names the file by its repository-relative path

  Scenario: Edge - a file that is not a Memory element
    Given a Markdown file under a Memory directory with no frontmatter "id" or "type"
    When I run "wingfoil memory search"
    Then that file is not among the results
    And every returned document has an "id" and a "type"

  Scenario: Edge - a typed search warns only about files of that type
    Given a "bug" file "bugs/bug-002-broken.md" whose frontmatter is not valid YAML
    And an "adr" file "design/adrs/adr-001-broken.md" whose frontmatter is not valid YAML
    When I run "wingfoil memory search --type bug"
    Then the command exits with code 0
    And a warning "W_MEMORY_UNREADABLE" names "bugs/bug-002-broken.md"
    And no warning names "design/adrs/adr-001-broken.md", a path the "bug" type's path pattern cannot produce

  Scenario: Mark the matches whose history no check verified
    # spec-008 §12 (bug-496): --verify runs spec-020's checks over each match's history.
    Given "task-1"'s status was changed by a hand commit "docs: tidy" that is no wf() operation
    And "task-2" was moved only by the wingfoil verbs
    When I run "wingfoil memory search --verify --format json"
    Then "task-1"'s match carries "unverified" holding the sha of the "docs: tidy" commit
    And "task-2"'s match carries no "unverified"

  Scenario: Show one Memory document as the Resource serves it
    # spec-008 §12 (dl-200 (a)): memory show prints the wingfoil://memory/{type}/{id} Resource's record.
    Given the document titled "API design" has the id "adr-001-api-design"
    When I run "wingfoil memory show adr-001-api-design --format json"
    Then the command exits with code 0
    And it prints the document's "id", "type", "status" and "title", then its "path", then its "text"
    And that record is what the "wingfoil://memory/adr/adr-001-api-design" Resource serves: its metadata, then the path, then its text
    And "wingfoil memory show adr-999-nothing" exits with code 1 and the error "document not found: adr-999-nothing"
