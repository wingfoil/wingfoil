Feature: P3.4 (US-4-04) - wingfoil directives list
  As Morgan, I want to list available directives (custom + built-in) and their role
  assignments so I manage rules with visibility.

  Background:
    Given an initialized WingFoil project
    And built-in directives and 1 custom directive "no-direct-db-access" exist

  Scenario: List all directives with assignments
    When I run "wingfoil directives list"
    Then the output includes the 6 built-in directives and "no-direct-db-access"
    And each directive shows its assigned roles (or "unassigned")

  Scenario: Filter the listing by role
    Given "testing" is assigned to role "developer"
    When I run "wingfoil directives list --role developer"
    Then only directives assigned to "developer" are listed, including "testing"

  Scenario: Edge - listing when only built-ins exist
    Given no custom directives exist
    When I run "wingfoil directives list"
    Then exactly the 6 built-in directives are listed

  Scenario: Edge - a directive entry that cannot be read
    Given a symbolic link "custom/broken.md" whose target does not exist
    When I run "wingfoil directives list"
    Then the other directives are listed
    And a warning names ".wingfoil/directives/custom/broken.md" as skipped

  Scenario: Edge - a directive's scope disagrees with roles.yaml
    Given custom directive "no-direct-db-access" declares "scope: global"
    And ".wingfoil/roles.yaml" does not list "no-direct-db-access" under "global"
    When I run "wingfoil directives list"
    Then "no-direct-db-access" is listed as not global, because roles.yaml decides
    And the listing's warnings name "no-direct-db-access" and the disagreement

  Scenario: Edge - a role binding names a missing directive
    Given ".wingfoil/roles.yaml" binds "ghost-directive" to role "qa"
    And no directive file defines "ghost-directive"
    When I run "wingfoil directives list"
    Then the listing's warnings name "ghost-directive" and role "qa"

  # task-371 (bug-412; dl-042 (A); spec-008 §12's --full row, amended at the design gate): each entry of a duplicated id
  # says, in its "precedence" field, whether it is the file that applies (spec-012 §5 as amended by dl-037 A.1).
  Scenario: Edge - two files share an id: one applies, the other is shadowed
    Given built-in directive "testing" and custom directive "testing" both exist
    When I run "wingfoil directives list --full --format json"
    Then the entry of "directives/custom/testing.md" has precedence "applies"
    And the entry of "directives/built-in/testing.md" has precedence "shadowed"
    And every entry of an id no other file defines has precedence "applies"
    And the listing's warnings name both files and the custom/ file as the one used
    And "wingfoil directives list --format json" prints the same precedence for each entry, in the same order

  # task-371 (dl-200 (a); spec-008 §12's directive show row, amended at the design gate): one id's rule, as context
  # assembly resolves it — the file that applies, its body, and the listing's warnings that name the id.
  Scenario: Show one directive
    Given built-in directive "testing" and custom directive "testing" both exist
    When I run "wingfoil directive show testing --format json"
    Then the output is the whole entry of "directives/custom/testing.md", with precedence "applies"
    And it carries the file's body, the text after its frontmatter block
    And its warnings name both files and the custom/ file as the one used
    And "wingfoil directive show ghost-directive" fails with exit code 1 and "unknown directive: ghost-directive"
