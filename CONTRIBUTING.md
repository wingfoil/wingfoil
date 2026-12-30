# Contributing to WingFoil

WingFoil takes contributions as **Memory elements**, not as an inbox of pull requests: you file the
defect or the decision, and an AI agent carries it through the review gates into delivered work.
The full model, and how you are credited for the work derived from your contribution, is in
**[`COLLABORATION.md`](COLLABORATION.md)** (decision: `dl-020-contribution-model`).

In short:

- **A defect:** open an issue with the **Bug report** form. Its fields are the `bug` element's, so it
  is captured as one without asking you again.
- **A proposal** about the product or the process: open an issue with the **Proposal** form, which is
  captured as a `decision-log` (a feature request, as a `change-proposal`).
- **A question:** ask in [Discussions](https://github.com/wingfoil/wingfoil/discussions/categories/q-a),
  not in the issue tracker.
- **A vulnerability:** never in a public issue. Follow [`SECURITY.md`](SECURITY.md).
- **A pull request:** its template asks for the Memory element the change implements.

## Set up a clone

Once per clone, before your first push: `npm ci`, `npm run build`, then `npm run setup:hooks`. The last one sets
`core.hooksPath` to `.githooks`, so `.githooks/pre-push` runs the governance check (`wingfoil verify` and this
repository's own checks) over the commits you are about to push, and refuses the push when one fails or when `dist/`
is not built. It changes nothing when another hooks path, or a hook of your own, is already set: it names it instead.
The check on CI stays the binding one (`git-conventions` §9).

The Node version the stored coverage baselines are measured on is declared in `.nvmrc`. `npm run check:node` exits `1`
when the running Node is another one, and a run of the whole suite on another version prints one warning line and goes on.

Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
